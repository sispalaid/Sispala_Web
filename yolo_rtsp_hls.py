import argparse
import atexit
import contextlib
import json
import os
import shutil
import signal
import subprocess
import sys
import queue
import re
import threading
import time

import cv2
import numpy as np

_active_encode_proc = None
_active_decode_proc = None


def stop_decode_proc(proc):
    global _active_decode_proc
    if not proc:
        return
    if _active_decode_proc is proc:
        _active_decode_proc = None
    try:
        proc.terminate()
        proc.wait(timeout=2.0)
    except Exception:
        try:
            proc.kill()
            proc.wait(timeout=1.0)
        except Exception:
            pass
    stop_event = getattr(proc, '_inf_stop', None)
    if stop_event:
        stop_event.set()
    thread = getattr(proc, '_inf_thread', None)
    if thread and thread.is_alive():
        thread.join(timeout=1.0)
    stream = getattr(proc, '_inf_stream', None)
    if stream:
        try:
            stream.close()
        except Exception:
            pass
    stdout = getattr(proc, 'stdout', None)
    if stdout:
        try:
            stdout.close()
        except Exception:
            pass


def cleanup_children():
    global _active_encode_proc, _active_decode_proc
    encode = _active_encode_proc
    decode = _active_decode_proc
    _active_encode_proc = None
    _active_decode_proc = None
    if encode:
        stop_ffmpeg_gracefully(encode, timeout=2.0)
    if decode:
        stop_decode_proc(decode)


atexit.register(cleanup_children)


def _handle_shutdown_signal(signum, frame):
    cleanup_children()
    raise SystemExit(0)


def redact_rtsp_url(url):
    return re.sub(r'(rtsps?://)[^/@]+@', r'\1***@', str(url))


def parse_args():
    parser = argparse.ArgumentParser()
    parser.add_argument('--model', required=True, help='Path to YOLO model file')
    parser.add_argument('--source', required=True, help='RTSP URL')
    parser.add_argument('--cam', required=True, help='Camera name, e.g. cam1')
    parser.add_argument('--out-dir', required=True, help='Base output dir for Streams')
    parser.add_argument('--record-dir', required=True, help='Base output dir for Recordings')
    parser.add_argument('--device', required=True, help='Inference device, e.g. cpu or cuda:0')
    parser.add_argument('--thresh', required=True, type=float, help='Confidence threshold')
    parser.add_argument('--resolution', required=True, help='Output resolution WxH or source')
    parser.add_argument('--inference-size', required=True, help='Inference resize WxH or source')
    parser.add_argument('--fps', required=True, help='Output FPS or source')
    parser.add_argument('--hls-time', required=True, type=int, help='HLS segment duration (seconds)')
    parser.add_argument('--hls-list-size', required=True, type=int, help='HLS playlist size')
    parser.add_argument('--segment-time', required=True, type=int, help='Recording segment duration (seconds)')
    parser.add_argument('--encoder', required=True, choices=['vaapi', 'qsv'], help='Hardware encoder to use')
    parser.add_argument('--hw-device', required=True, help='Render device path')
    parser.add_argument('--hw-decode', required=True, choices=['on', 'off'], help='Enable hardware-accelerated decode')
    parser.add_argument('--decode-device', required=True, help='Decode render device path')
    parser.add_argument('--rtsp-transport', required=True, choices=['tcp', 'udp'], help='RTSP transport')
    parser.add_argument('--bitrate', default='1.5M', help='Fallback video encoding bitrate (e.g. 1.5M, 1500k)')
    parser.add_argument('--timeout', type=int, default=15, help='RTSP stream connection/read timeout (seconds)')
    parser.add_argument('--audio', action='store_true', help='Enable RTSP audio stream recording')
    return parser.parse_args()


def ensure_dir(path):
    os.makedirs(path, exist_ok=True)


def parse_size(value):
    if not value:
        return None
    if value.lower() in ['source', 'native']:
        return None
    try:
        w, h = value.lower().split('x')
        return int(w), int(h)
    except ValueError:
        raise ValueError('Invalid size format, use WxH')


def parse_fps(value, fallback_fps):
    if not value or value.lower() == 'source':
        return fallback_fps
    try:
        return float(value)
    except ValueError:
        raise ValueError('Invalid fps format, use a number or source')


def log_startup(args, width, height, fps, out_size, inf_size, encode_fps):
    out_w, out_h = out_size if out_size else (width, height)
    inf_w, inf_h = inf_size if inf_size else (width, height)
    decode_state = 'on' if args.hw_decode == 'on' else 'off'

    print(
        'Startup info: '
        f'source={width}x{height} @ {fps:.2f}fps, '
        f'inference={inf_w}x{inf_h}, '
        f'output={out_w}x{out_h}, '
        f'encode_fps={encode_fps:.2f}, '
        f'encoder={args.encoder}, '
        f'encode_device={args.hw_device}, '
        f'decode={decode_state}, '
        f'decode_device={args.decode_device}, '
        f'rtsp_transport={args.rtsp_transport}, '
        f'timeout={args.timeout}s, '
        f'device={args.device}, '
        f'thresh={args.thresh}'
    )





# Category mappings and BGR colors for OpenCV drawing
# Person: Amber/Orange -> BGR (0, 152, 255) | Hex #ff9800
# Vehicle: Emerald Green -> BGR (118, 230, 0) | Hex #00e676
# Animal: Violet/Purple -> BGR (255, 136, 179) | Hex #b388ff
# Other: Pink/Magenta -> BGR (129, 64, 255) | Hex #ff4081
CATEGORY_MAPPING = {
    'person': ('person', (0, 152, 255), '#ff9800'),
    'bicycle': ('vehicle', (118, 230, 0), '#00e676'),
    'car': ('vehicle', (118, 230, 0), '#00e676'),
    'motorcycle': ('vehicle', (118, 230, 0), '#00e676'),
    'bus': ('vehicle', (118, 230, 0), '#00e676'),
    'truck': ('vehicle', (118, 230, 0), '#00e676'),
    'traffic light': ('vehicle', (118, 230, 0), '#00e676'),
    'dog': ('animal', (255, 136, 179), '#b388ff'),
    'cat': ('animal', (255, 136, 179), '#b388ff'),
    'bird': ('animal', (255, 136, 179), '#b388ff'),
    'horse': ('animal', (255, 136, 179), '#b388ff'),
    'sheep': ('animal', (255, 136, 179), '#b388ff'),
    'cow': ('animal', (255, 136, 179), '#b388ff'),
}


def get_category_info(classname):
    cn = (classname or '').lower()
    if cn in CATEGORY_MAPPING:
        return CATEGORY_MAPPING[cn]
    return ('other', (129, 64, 255), '#ff4081')


NV12_COLOR_CACHE = {}


def bgr_to_nv12_yuv(bgr):
    key = tuple(int(v) for v in bgr)
    cached = NV12_COLOR_CACHE.get(key)
    if cached is not None:
        return cached
    b, g, r = key
    y = int(round(16.0 + (65.481 * r + 128.553 * g + 24.966 * b) / 255.0))
    u = int(round(128.0 + (-37.797 * r - 74.203 * g + 112.0 * b) / 255.0))
    v = int(round(128.0 + (112.0 * r - 93.786 * g - 18.214 * b) / 255.0))
    result = (max(0, min(255, y)), max(0, min(255, u)), max(0, min(255, v)))
    NV12_COLOR_CACHE[key] = result
    return result


def fill_nv12_rect(y_plane, uv_plane, x1, y1, x2, y2, y_val, u_val, v_val):
    height, width = y_plane.shape
    x1 = max(0, min(width, int(x1)))
    x2 = max(0, min(width, int(x2)))
    y1 = max(0, min(height, int(y1)))
    y2 = max(0, min(height, int(y2)))
    if x2 <= x1 or y2 <= y1:
        return
    y_plane[y1:y2, x1:x2] = y_val
    chroma_w = width // 2
    chroma_h = height // 2
    cx1 = max(0, min(chroma_w, x1 // 2))
    cx2 = max(0, min(chroma_w, (x2 + 1) // 2))
    cy1 = max(0, min(chroma_h, y1 // 2))
    cy2 = max(0, min(chroma_h, (y2 + 1) // 2))
    if cx2 <= cx1 or cy2 <= cy1:
        return
    row = np.empty((cx2 - cx1) * 2, dtype=np.uint8)
    row[0::2] = u_val
    row[1::2] = v_val
    uv_plane[cy1:cy2, cx1 * 2:cx2 * 2] = row


def draw_nv12_detection(y_plane, uv_plane, x1, y1, x2, y2, label, box_color):
    height, width = y_plane.shape
    x1 = max(0, min(width - 1, int(x1)))
    y1 = max(0, min(height - 1, int(y1)))
    x2 = max(x1, min(width - 1, int(x2)))
    y2 = max(y1, min(height - 1, int(y2)))
    y_val, u_val, v_val = bgr_to_nv12_yuv(box_color)
    left = x1
    top = y1
    right = x2 + 1
    bottom = y2 + 1
    thickness = 2
    fill_nv12_rect(y_plane, uv_plane, left, top, right, min(bottom, top + thickness), y_val, u_val, v_val)
    fill_nv12_rect(y_plane, uv_plane, left, max(top, bottom - thickness), right, bottom, y_val, u_val, v_val)
    fill_nv12_rect(y_plane, uv_plane, left, top, min(right, left + thickness), bottom, y_val, u_val, v_val)
    fill_nv12_rect(y_plane, uv_plane, max(left, right - thickness), top, right, bottom, y_val, u_val, v_val)

    (text_w, text_h), baseline = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, 0.5, 1)
    y_label = max(y1, text_h + 10)
    bg_x1 = x1
    bg_y1 = y_label - text_h - 10
    bg_x2 = x1 + text_w
    bg_y2 = y_label + baseline - 10
    fill_nv12_rect(y_plane, uv_plane, bg_x1, bg_y1, bg_x2 + 1, bg_y2 + 1, y_val, u_val, v_val)
    cv2.putText(y_plane, label, (x1, y_label - 7), cv2.FONT_HERSHEY_SIMPLEX, 0.5, 16, 1)


class DetectionEventTracker:
    def __init__(self, cam, record_dir_getter):
        self.cam = cam
        self.record_dir_getter = record_dir_getter
        self.current_minute_str = None  # e.g. "2026-09-21_14-23"
        self.current_events = {}        # sec (int 0..59) -> { 'categories': set(), 'classes': dict(cls -> max_conf), 'max_conf': float }
        self.last_flush_time = 0

    def add_detection(self, timestamp_epoch, detected_items):
        """
        detected_items: list of (classname, confidence)
        """
        if not detected_items:
            return

        t_struct = time.localtime(timestamp_epoch)
        minute_str = time.strftime('%Y-%m-%d_%H-%M', t_struct)
        sec = t_struct.tm_sec

        if self.current_minute_str is not None and minute_str != self.current_minute_str:
            # New minute started -> flush the previous minute completely
            self.flush(force=True)
            self.current_minute_str = minute_str
            self.current_events = {}
        elif self.current_minute_str is None:
            self.current_minute_str = minute_str
            self.current_events = {}

        if sec not in self.current_events:
            self.current_events[sec] = {
                'categories': set(),
                'classes': {},
                'max_conf': 0.0
            }

        entry = self.current_events[sec]
        for classname, conf in detected_items:
            cat_name, _, _ = get_category_info(classname)
            entry['categories'].add(cat_name)
            if classname not in entry['classes'] or conf > entry['classes'][classname]:
                entry['classes'][classname] = round(float(conf), 2)
            if conf > entry['max_conf']:
                entry['max_conf'] = round(float(conf), 2)

        # Periodically flush every 5 seconds so live segment info is saved without delay
        now = time.time()
        if now - self.last_flush_time >= 5:
            self.flush(force=False)

    def flush(self, force=False):
        if not self.current_minute_str or not self.current_events:
            return

        record_dir = self.record_dir_getter()
        if not record_dir or not os.path.exists(record_dir):
            return

        json_filename = f"{self.current_minute_str}.json"
        json_path = os.path.join(record_dir, json_filename)
        temp_path = json_path + ".tmp"

        events_list = []
        category_summary = {}

        for sec in sorted(self.current_events.keys()):
            e = self.current_events[sec]
            cats = sorted(list(e['categories']))
            events_list.append({
                'sec': sec,
                'categories': cats,
                'classes': e['classes'],
                'conf': e['max_conf']
            })
            for c in cats:
                category_summary[c] = category_summary.get(c, 0) + 1

        payload = {
            'cam': self.cam,
            'video': f"{self.current_minute_str}.mp4",
            'eventCount': len(events_list),
            'summary': category_summary,
            'events': events_list
        }

        try:
            with open(temp_path, 'w', encoding='utf-8') as f:
                json.dump(payload, f, indent=2)
            os.replace(temp_path, json_path)
            self.last_flush_time = time.time()
        except Exception as err:
            print(f"[{self.cam}] Error writing event sidecar {json_path}: {err}", flush=True)


CLEANUP_LOG_MAX_BYTES = 5 * 1024 * 1024
STORAGE_LOCK_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'storage.lock')


def append_cleanup_log(text):
    if not text:
        return
    log_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'cleanup.log')
    try:
        if os.path.exists(log_path) and os.path.getsize(log_path) > CLEANUP_LOG_MAX_BYTES:
            os.replace(log_path, log_path + '.1')
    except Exception:
        pass
    try:
        with open(log_path, 'a', encoding='utf-8') as f:
            f.write(text)
    except Exception as e:
        print(f"Error writing to cleanup.log: {e}", flush=True)


@contextlib.contextmanager
def storage_lock():
    # Serialize cleanup/rotation across the four camera processes.
    try:
        import fcntl
    except ImportError:
        yield
        return
    lock_file = open(STORAGE_LOCK_PATH, 'w')
    try:
        fcntl.flock(lock_file.fileno(), fcntl.LOCK_EX)
        yield
    finally:
        try:
            fcntl.flock(lock_file.fileno(), fcntl.LOCK_UN)
        finally:
            lock_file.close()


def get_effective_thresholds(record_dir, min_free_bytes, target_free_bytes):
    try:
        total, used, free = shutil.disk_usage(record_dir)
    except Exception:
        return min_free_bytes, target_free_bytes
    # Keep at least 3% free before cleanup and 5% free as the target for large drives.
    effective_min = max(min_free_bytes, int(total * 0.03))
    effective_target = max(target_free_bytes, int(total * 0.05))
    return effective_min, effective_target


def cleanup_old_recordings(record_dir, min_free_bytes, target_free_bytes):
    try:
        total, used, free = shutil.disk_usage(record_dir)
    except Exception:
        return

    if free >= min_free_bytes:
        return

    log_buffer = []
    msg = f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] Storage Alert: Free space on '{record_dir}' ({free / (1024**3):.2f} GB) is below lower limit ({min_free_bytes / (1024**3):.1f} GB). Cleaning up to reach target upper limit ({target_free_bytes / (1024**3):.1f} GB)...\n"
    print(msg.strip(), flush=True)
    log_buffer.append(msg)

    mp4_files = []
    for root, dirs, files in os.walk(record_dir):
        for file in files:
            if file.endswith('.mp4'):
                full_path = os.path.join(root, file)
                mp4_files.append((file, full_path))

    # Sort by filename (timestamp YYYY-MM-DD_HH-MM.mp4)
    mp4_files.sort(key=lambda x: x[0])

    deleted_count = 0
    freed_bytes = 0
    for file_name, file_path in mp4_files:
        try:
            total, used, free = shutil.disk_usage(record_dir)
            if free >= target_free_bytes:
                break
            # Never delete a segment that is still being written.
            if time.time() - os.path.getmtime(file_path) < 120:
                continue
            file_size = os.path.getsize(file_path)
            os.remove(file_path)
            # Also clean up matching .json sidecar if present
            sidecar_path = os.path.splitext(file_path)[0] + '.json'
            if os.path.exists(sidecar_path):
                try:
                    os.remove(sidecar_path)
                except Exception:
                    pass
            deleted_count += 1
            freed_bytes += file_size
            del_msg = f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] Deleted old recording: {file_name} ({file_size / (1024**2):.1f} MB freed)\n"
            log_buffer.append(del_msg)
        except Exception as e:
            print(f"Error deleting file {file_path}: {e}", flush=True)

    if deleted_count > 0:
        done_msg = f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] Cleanup complete. Freed {freed_bytes / (1024**3):.2f} GB by deleting {deleted_count} file(s). Current free space: {shutil.disk_usage(record_dir).free / (1024**3):.2f} GB.\n"
        print(done_msg.strip(), flush=True)
        log_buffer.append(done_msg)
    append_cleanup_log("".join(log_buffer))


def get_available_candidates(script_dir):
    candidates = []
    
    # 1. Primary candidate
    candidates.append("/home/sispala/archive")
    
    # 2. Secondary candidate
    candidates.append("/mnt/ext/Recordings")
    
    # 3. Dynamically read other mount points under /mnt, /media, /run/media
    if os.path.exists('/proc/mounts'):
        try:
            with open('/proc/mounts', 'r') as f:
                for line in f:
                    parts = line.split()
                    if len(parts) >= 2:
                        mnt = parts[1]
                        if mnt.startswith(('/mnt/', '/media/', '/run/media/')):
                            if mnt != "/mnt/ext":
                                candidates.append(os.path.join(mnt, "Recordings"))
        except Exception:
            pass
            
    # 4. Fallback candidate (local Recordings)
    candidates.append(os.path.join(script_dir, "Recordings"))
    
    # Filter candidates to keep only those that exist (or can be created) and are writeable
    valid_candidates = []
    seen = set()
    for c in candidates:
        abs_c = os.path.abspath(c)
        if abs_c in seen:
            continue
        seen.add(abs_c)
        
        try:
            os.makedirs(abs_c, exist_ok=True)
            if os.access(abs_c, os.W_OK):
                valid_candidates.append(abs_c)
        except Exception:
            pass
            
    return valid_candidates


def get_oldest_recording_file(directory):
    first_file = None
    for root, dirs, files in os.walk(directory):
        mp4s = [f for f in files if f.endswith('.mp4')]
        if mp4s:
            mp4s.sort()
            candidate = mp4s[0]
            if first_file is None or candidate < first_file:
                first_file = candidate
    return first_file


def check_and_rotate_storage(current_record_dir, min_free_bytes, target_free_bytes):
    with storage_lock():
        return _check_and_rotate_storage_locked(current_record_dir, min_free_bytes, target_free_bytes)


def _check_and_rotate_storage_locked(current_record_dir, min_free_bytes, target_free_bytes):
    script_dir = os.path.dirname(os.path.abspath(__file__))
    state_file = os.path.join(script_dir, 'active_storage.txt')
    min_free_bytes, target_free_bytes = get_effective_thresholds(current_record_dir, min_free_bytes, target_free_bytes)

    # The shared OS filesystem (/home/sispala/archive) must stay healthy even when
    # the active recording directory is on the external disk.
    shared_archive = '/home/sispala/archive'
    if os.path.isdir(shared_archive) and os.path.abspath(shared_archive) != os.path.abspath(current_record_dir):
        try:
            _, _, root_free = shutil.disk_usage(shared_archive)
            root_min, root_target = get_effective_thresholds(shared_archive, min_free_bytes, target_free_bytes)
            if root_free < root_min:
                cleanup_old_recordings(shared_archive, root_min, root_target)
        except Exception as e:
            print(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] Error checking shared archive space: {e}", flush=True)
    
    # 1. Read state file to see if another process already switched the active directory
    active_path = None
    if os.path.exists(state_file):
        try:
            with open(state_file, 'r') as f:
                active_path = f.read().strip()
        except Exception:
            pass
            
    if active_path:
        if os.path.abspath(current_record_dir) != os.path.abspath(active_path):
            print(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] Active storage changed to {active_path}. Restarting process to switch directory...")
            sys.exit(0)
            
    # 2. Check space on our current record dir
    try:
        total, used, free = shutil.disk_usage(current_record_dir)
    except Exception as e:
        print(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] Error checking disk usage: {e}")
        return
        
    if free >= min_free_bytes:
        return # Plenty of space left
        
    # Active disk is full! Find all writeable candidates
    candidates = get_available_candidates(script_dir)
    
    # Try to find a candidate that has enough free space (greater than lower limit)
    candidates_with_space = []
    for c in candidates:
        try:
            c_min, _ = get_effective_thresholds(c, min_free_bytes, target_free_bytes)
            if shutil.disk_usage(c).free >= c_min:
                candidates_with_space.append(c)
        except Exception:
            continue
            
    if candidates_with_space:
        other_candidates_with_space = [c for c in candidates_with_space if os.path.abspath(c) != os.path.abspath(current_record_dir)]
        if other_candidates_with_space:
            best_candidate = max(other_candidates_with_space, key=lambda c: shutil.disk_usage(c).free)
            msg = f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] Active disk ({current_record_dir}) is full. Rotating writing path to ({best_candidate}) which has available space...\n"
            print(msg.strip(), flush=True)
            append_cleanup_log(msg)
            try:
                with open(state_file, 'w') as f:
                    f.write(best_candidate)
            except Exception as e:
                print(f"Failed to update state file: {e}")
            sys.exit(0)
            
    # If ALL candidates are full, find the candidate with the globally oldest recording
    best_candidate = None
    oldest_file_time = None
    
    for c in candidates:
        oldest_file = get_oldest_recording_file(c)
        if oldest_file:
            if oldest_file_time is None or oldest_file < oldest_file_time:
                oldest_file_time = oldest_file
                best_candidate = c
                
    if not best_candidate:
        best_candidate = candidates[0]
        
    if os.path.abspath(best_candidate) == os.path.abspath(current_record_dir):
        # Current directory contains the globally oldest files. Stay here and run local cleanup.
        print(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] Active disk is full, but it holds the oldest recordings. Running local cleanup on current disk...", flush=True)
        cleanup_old_recordings(current_record_dir, min_free_bytes, target_free_bytes)
        return
    else:
        # Another directory contains the globally oldest files. Rotate to it so it can trigger its cleanup!
        msg = f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] Active disk ({current_record_dir}) is full. Rotating writing path to ({best_candidate}) which contains the oldest global footage...\n"
        print(msg.strip(), flush=True)
        append_cleanup_log(msg)
        try:
            with open(state_file, 'w') as f:
                f.write(best_candidate)
        except Exception as e:
            print(f"Failed to update state file: {e}")
        sys.exit(0)


def start_ffmpeg(
    width,
    height,
    fps,
    encode_fps,
    streams_dir,
    record_dir,
    hls_time,
    hls_list_size,
    segment_time,
    encoder,
    hw_device,
    bitrate,
    has_audio,
    source,
    rtsp_transport,
    input_pix_fmt='yuv420p'
):
    hls_path = os.path.join(streams_dir, 'index.m3u8')
    segment_pattern = os.path.join(streams_dir, 'seg%03d.ts')
    record_pattern = os.path.join(record_dir, '%Y-%m-%d_%H-%M.mp4')

    gop = max(int(encode_fps), 10)

    cmd = ['ffmpeg', '-nostdin', '-hide_banner', '-loglevel', 'error']

    if encoder == 'qsv':
        cmd += [
            '-init_hw_device', f'qsv=hw:{hw_device}',
            '-filter_hw_device', 'hw'
        ]
    else:
        cmd += ['-vaapi_device', hw_device]

    # Input 0: Raw video frame input from stdin
    cmd += [
        '-f', 'rawvideo',
        '-pix_fmt', input_pix_fmt,
        '-s', f'{width}x{height}',
        '-r', str(fps),
        '-i', '-',
    ]

    # Input 1: RTSP input stream for audio (only if available)
    if has_audio:
        cmd += [
            '-thread_queue_size', '1024',
            '-rtsp_transport', rtsp_transport,
            '-timeout', '15000000',
            '-i', source
        ]

    # --- Output 1: Live HLS Stream (Hardware Encoding) ---
    cmd += ['-map', '0:v']
    if has_audio:
        cmd += ['-map', '1:a']

    if encoder == 'qsv':
        cmd += [
            '-vf', f'fps={encode_fps},format=nv12,hwupload=extra_hw_frames=64',
            '-c:v', 'h264_qsv',
        ]
    else:
        cmd += [
            '-vf', f'fps={encode_fps},format=nv12,hwupload',
            '-c:v', 'h264_vaapi',
        ]

    # Apply target video bitrate
    cmd += ['-b:v', bitrate]

    if has_audio:
        cmd += [
            '-af', 'aresample=async=1',
            '-c:a', 'aac',
        ]

    cmd += [
        '-g', str(gop),
        '-keyint_min', str(gop),
        '-sc_threshold', '0',
        '-f', 'hls',
        '-hls_time', str(hls_time),
        '-hls_list_size', str(hls_list_size),
        '-hls_flags', 'delete_segments+independent_segments',
        '-hls_segment_filename', segment_pattern,
        hls_path,
    ]

    # --- Output 2: MP4 recordings (Hardware Encoding) ---
    cmd += ['-map', '0:v']
    if has_audio:
        cmd += ['-map', '1:a']

    if encoder == 'qsv':
        cmd += [
            '-vf', f'fps={encode_fps},format=nv12,hwupload=extra_hw_frames=64',
            '-c:v', 'h264_qsv',
        ]
    else:
        cmd += [
            '-vf', f'fps={encode_fps},format=nv12,hwupload',
            '-c:v', 'h264_vaapi',
        ]

    # Apply target video bitrate
    cmd += ['-b:v', bitrate]

    if has_audio:
        cmd += [
            '-af', 'aresample=async=1',
            '-c:a', 'aac',
        ]

    cmd += [
        '-g', str(gop),
        '-keyint_min', str(gop),
        '-sc_threshold', '0',
        '-f', 'segment',
        '-segment_time', str(segment_time),
        '-segment_atclocktime', '1',
        '-segment_clocktime_offset', '0',
        '-segment_format_options', 'movflags=faststart',
        '-strftime', '1',
        '-reset_timestamps', '1',
        record_pattern
    ]

    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    global _active_encode_proc
    _active_encode_proc = proc
    return proc


def stop_ffmpeg_gracefully(proc, timeout=2.0):
    global _active_encode_proc
    if not proc:
        return
    if _active_encode_proc is proc:
        _active_encode_proc = None
    try:
        if proc.stdin:
            try:
                proc.stdin.close()
            except Exception:
                pass
        proc.terminate()
        proc.wait(timeout=timeout)
    except Exception:
        try:
            proc.kill()
            proc.wait(timeout=1.0)
        except Exception:
            pass


def decode_inference_reader(stream, frame_bytes, out_queue, stop_event):
    try:
        while not stop_event.is_set():
            data = stream.read(frame_bytes)
            if len(data) != frame_bytes:
                break
            while not stop_event.is_set():
                try:
                    out_queue.put(data, timeout=0.5)
                    break
                except queue.Full:
                    continue
    except Exception:
        pass


def start_ffmpeg_decode(source, width, height, fps, decode_device, rtsp_transport, timeout_seconds,
                        out_width, out_height, inf_width, inf_height):
    read_fd, write_fd = os.pipe()

    if out_width == width and out_height == height:
        full_chain = f'[full]hwdownload,format=nv12,fps={fps}[fullout]'
    else:
        full_chain = f'[full]scale_vaapi=w={out_width}:h={out_height},hwdownload,format=nv12,fps={fps}[fullout]'
    if inf_width == width and inf_height == height:
        small_chain = f'[small]hwdownload,format=nv12,fps={fps}[smallout]'
    else:
        small_chain = f'[small]scale_vaapi=w={inf_width}:h={inf_height},hwdownload,format=nv12,fps={fps}[smallout]'
    filter_complex = f'[0:v]split=2[full][small];{full_chain};{small_chain}'

    cmd = [
        'ffmpeg',
        '-nostdin',
        '-hide_banner',
        '-loglevel', 'error',
        '-rtsp_transport', rtsp_transport,
        '-timeout', str(timeout_seconds * 1000000),
        '-hwaccel', 'vaapi',
        '-hwaccel_device', decode_device,
        '-hwaccel_output_format', 'vaapi',
        '-i', source,
        '-filter_complex', filter_complex,
        '-map', '[fullout]',
        '-f', 'rawvideo',
        '-pix_fmt', 'nv12',
        '-s', f'{out_width}x{out_height}',
        '-r', str(fps),
        'pipe:1',
        '-map', '[smallout]',
        '-f', 'rawvideo',
        '-pix_fmt', 'nv12',
        '-s', f'{inf_width}x{inf_height}',
        '-r', str(fps),
        f'pipe:{write_fd}'
    ]

    try:
        proc = subprocess.Popen(
            cmd,
            stdout=subprocess.PIPE,
            stdin=subprocess.DEVNULL,
            pass_fds=(write_fd,)
        )
    except Exception:
        os.close(read_fd)
        os.close(write_fd)
        raise
    os.close(write_fd)

    inf_frame_bytes = int(inf_width * inf_height * 1.5)
    inf_stream = os.fdopen(read_fd, 'rb')
    inf_queue = queue.Queue(maxsize=4)
    inf_stop = threading.Event()
    inf_thread = threading.Thread(
        target=decode_inference_reader,
        args=(inf_stream, inf_frame_bytes, inf_queue, inf_stop),
        daemon=True,
        name='decode-inference-reader'
    )
    inf_thread.start()
    proc._inf_stream = inf_stream
    proc._inf_queue = inf_queue
    proc._inf_stop = inf_stop
    proc._inf_thread = inf_thread

    global _active_decode_proc
    _active_decode_proc = proc
    return proc

def main():
    args = parse_args()
    signal.signal(signal.SIGTERM, _handle_shutdown_signal)
    signal.signal(signal.SIGINT, _handle_shutdown_signal)

    if not (args.source.startswith('rtsp://') or args.source.startswith('rtsps://')):
        raise SystemExit('RTSP source must start with rtsp:// or rtsps://')

    streams_dir = os.path.join(args.out_dir, args.cam)
    record_dir = os.path.join(args.record_dir, args.cam)
    ensure_dir(streams_dir)
    ensure_dir(record_dir)

    # Clear stale HLS files from a previous run so an offline camera cannot serve old footage.
    for stale_name in os.listdir(streams_dir):
        if stale_name == 'index.m3u8' or (stale_name.startswith('seg') and stale_name.endswith('.ts')):
            try:
                os.remove(os.path.join(streams_dir, stale_name))
            except Exception:
                pass

    tracker = DetectionEventTracker(args.cam, lambda: record_dir)

    out_size = parse_size(args.resolution)
    inf_size = parse_size(args.inference_size)

    min_free_gb = int(os.environ.get('MIN_FREE_GB', 10))
    target_free_gb = int(os.environ.get('TARGET_FREE_GB', min_free_gb + 10))
    min_free_bytes = min_free_gb * 1024 * 1024 * 1024
    target_free_bytes = target_free_gb * 1024 * 1024 * 1024

    # Ensure our startup directory matches the active storage state before we capture
    check_and_rotate_storage(args.record_dir, min_free_bytes, target_free_bytes)

    # Wait for the camera before loading the YOLO model so offline cameras do not hold GPU/RAM.
    failures = 0
    last_warn_time = 0.0
    safe_source = redact_rtsp_url(args.source)
    while True:
        cap = cv2.VideoCapture(args.source)
        if cap.isOpened():
            if hasattr(cv2, 'CAP_PROP_TIMEOUT_MS'):
                cap.set(cv2.CAP_PROP_TIMEOUT_MS, args.timeout * 1000)  # Convert seconds to milliseconds
            cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
            fps = parse_fps(args.fps, cap.get(cv2.CAP_PROP_FPS) or 15)
            if fps <= 0:
                fps = 15
            width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
            height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
            if width > 0 and height > 0:
                break
            
            ret, frame = cap.read()
            if ret and frame is not None:
                height, width = frame.shape[:2]
                if width > 0 and height > 0:
                    break

        cap.release()
        failures += 1
        wait_seconds = min(10 * (1.5 ** min(failures - 1, 5)), 60)
        now = time.time()
        if failures <= 2 or now - last_warn_time >= 300:
            print(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] Warning: Could not open RTSP stream {safe_source}. Camera offline; next retry in {wait_seconds:.0f}s.", flush=True)
            last_warn_time = now
        time.sleep(wait_seconds)

    print(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] Stream {safe_source} opened. Loading YOLO model...", flush=True)
    # Import ultralytics lazily so offline cameras do not hold the PyTorch/CUDA runtime in RAM.
    from ultralytics import YOLO
    model = YOLO(args.model, task='detect')
    labels = model.names


    inf_w, inf_h = inf_size if inf_size else (width, height)
    out_w, out_h = out_size if out_size else (width, height)

    decode_proc = None
    if args.hw_decode == 'on':
        cap.release()
        decode_proc = start_ffmpeg_decode(
            args.source,
            width,
            height,
            fps,
            args.decode_device,
            args.rtsp_transport,
            args.timeout,
            out_w,
            out_h,
            inf_w,
            inf_h
        )

    ffmpeg = None
    output_size = None
    encode_fps = min(fps, 15)

    log_startup(args, width, height, fps, out_size, inf_size, encode_fps)

    target_bitrate = args.bitrate
    print(f'[{args.cam}] Using target encoding video bitrate: {target_bitrate}', flush=True)

    consecutive_ffmpeg_crashes = 0
    last_cleanup_time = 0
    cleanup_interval = 60

    while True:
        now_time = time.time()
        if now_time - last_cleanup_time > cleanup_interval:
            last_cleanup_time = now_time
            check_and_rotate_storage(args.record_dir, min_free_bytes, target_free_bytes)
        nv12_buffer = None
        nv12_frame = None
        if decode_proc:
            frame_bytes = int(out_w * out_h * 1.5)
            data = decode_proc.stdout.read(frame_bytes)
            inf_data = None
            if len(data) == frame_bytes:
                inf_queue = getattr(decode_proc, '_inf_queue', None)
                if inf_queue is not None:
                    try:
                        inf_data = inf_queue.get(timeout=5.0)
                    except queue.Empty:
                        inf_data = None
            if len(data) != frame_bytes or inf_data is None:
                stop_decode_proc(decode_proc)
                if ffmpeg:
                    stop_ffmpeg_gracefully(ffmpeg, timeout=2.0)
                    ffmpeg = None
                print(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] [RECONNECT] cam={args.cam} reason=decoder_EOF trigger=decode_ffmpeg_pipe_broke action=killed_both_ffmpegs", flush=True)
                print(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] [RECONNECT] cam={args.cam} reason=decoder_EOF trigger=decode_ffmpeg_pipe_broke action=restarting_decode_ffmpeg delay=5s", flush=True)
                time.sleep(5.0)
                decode_proc = start_ffmpeg_decode(
                    args.source,
                    width,
                    height,
                    fps,
                    args.decode_device,
                    args.rtsp_transport,
                    args.timeout,
                    out_w,
                    out_h,
                    inf_w,
                    inf_h
                )
                print(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] [RECONNECT] cam={args.cam} reason=decoder_EOF action=decode_ffmpeg_restarted", flush=True)
                continue
            nv12_buffer = bytearray(data)
            nv12_frame = np.frombuffer(nv12_buffer, dtype=np.uint8).reshape((out_h * 3 // 2, out_w))
            inf_nv12 = np.frombuffer(inf_data, dtype=np.uint8).reshape((inf_h * 3 // 2, inf_w))
            inference_frame = cv2.cvtColor(inf_nv12, cv2.COLOR_YUV2BGR_NV12)
            scale_x = out_w / inf_w
            scale_y = out_h / inf_h
        else:
            ret, frame = cap.read()
            if not ret or frame is None:
                cap.release()
                if ffmpeg:
                    stop_ffmpeg_gracefully(ffmpeg, timeout=2.0)
                    ffmpeg = None
                print(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] [RECONNECT] cam={args.cam} reason=capture_failed trigger=opencv_read_returned_false action=killed_encode_ffmpeg", flush=True)
                print(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] [RECONNECT] cam={args.cam} reason=capture_failed trigger=opencv_read_returned_false action=reopening_cv2_capture delay=5s", flush=True)
                time.sleep(5.0)
                cap = cv2.VideoCapture(args.source)
                if hasattr(cv2, 'CAP_PROP_TIMEOUT_MS'):
                    cap.set(cv2.CAP_PROP_TIMEOUT_MS, 5000)
                cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
                print(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] [RECONNECT] cam={args.cam} reason=capture_failed action=cv2_capture_reopened", flush=True)
                continue
            if inf_size:
                inference_frame = cv2.resize(frame, (inf_w, inf_h))
                scale_x = frame.shape[1] / inf_w
                scale_y = frame.shape[0] / inf_h
            else:
                inference_frame = frame
                scale_x = scale_y = 1.0

        results = model.predict(inference_frame, verbose=False, device=args.device)
        detections = results[0].boxes

        y_plane = nv12_frame[:out_h] if nv12_frame is not None else None
        uv_plane = nv12_frame[out_h:out_h + out_h // 2] if nv12_frame is not None else None
        frame_detected_items = []
        for i in range(len(detections)):
            xyxy = detections[i].xyxy.cpu().numpy().squeeze().astype(int)
            xmin, ymin, xmax, ymax = xyxy

            if inf_size:
                xmin = int(xmin * scale_x)
                ymin = int(ymin * scale_y)
                xmax = int(xmax * scale_x)
                ymax = int(ymax * scale_y)

            conf = float(detections[i].conf.item())
            if conf < args.thresh:
                continue

            classidx = int(detections[i].cls.item())
            classname = labels[classidx]
            label = f'{classname}: {int(conf * 100)}%'

            cat_name, box_color, _ = get_category_info(classname)
            frame_detected_items.append((classname, conf))

            if nv12_frame is not None:
                draw_nv12_detection(y_plane, uv_plane, xmin, ymin, xmax, ymax, label, box_color)
            else:
                cv2.rectangle(frame, (xmin, ymin), (xmax, ymax), box_color, 2)
                (text_w, text_h), base = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, 0.5, 1)
                y_label = max(ymin, text_h + 10)
                cv2.rectangle(
                    frame,
                    (xmin, y_label - text_h - 10),
                    (xmin + text_w, y_label + base - 10),
                    box_color,
                    cv2.FILLED
                )
                cv2.putText(frame, label, (xmin, y_label - 7), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (0, 0, 0), 1)

        if frame_detected_items:
            tracker.add_detection(time.time(), frame_detected_items)

        if nv12_frame is not None:
            if output_size is None:
                output_size = (out_w, out_h)
                ffmpeg = start_ffmpeg(
                    output_size[0],
                    output_size[1],
                    fps,
                    encode_fps,
                    streams_dir,
                    record_dir,
                    args.hls_time,
                    args.hls_list_size,
                    args.segment_time,
                    args.encoder,
                    args.hw_device,
                    target_bitrate,
                    args.audio,
                    args.source,
                    args.rtsp_transport,
                    input_pix_fmt='nv12'
                )
        else:
            if out_size:
                frame = cv2.resize(frame, (out_w, out_h))

            if output_size is None:
                output_size = (frame.shape[1], frame.shape[0])
                ffmpeg = start_ffmpeg(
                    output_size[0],
                    output_size[1],
                    fps,
                    encode_fps,
                    streams_dir,
                    record_dir,
                    args.hls_time,
                    args.hls_list_size,
                    args.segment_time,
                    args.encoder,
                    args.hw_device,
                    target_bitrate,
                    args.audio,
                    args.source,
                    args.rtsp_transport,
                    input_pix_fmt='yuv420p'
                )

        try:
            if ffmpeg is None:
                # Encoder was killed by a prior decode-side recovery — restart cleanly
                ffmpeg = start_ffmpeg(
                    output_size[0],
                    output_size[1],
                    fps,
                    encode_fps,
                    streams_dir,
                    record_dir,
                    args.hls_time,
                    args.hls_list_size,
                    args.segment_time,
                    args.encoder,
                    args.hw_device,
                    target_bitrate,
                    args.audio,
                    args.source,
                    args.rtsp_transport,
                    input_pix_fmt='nv12' if nv12_frame is not None else 'yuv420p'
                )
                consecutive_ffmpeg_crashes = 0
                print(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] [RECONNECT] cam={args.cam} reason=decode_side_recovery action=encode_ffmpeg_lazily_restarted", flush=True)
            if nv12_frame is not None:
                # Frames remain in NV12 end-to-end; the encoder uploads them directly to VAAPI.
                ffmpeg.stdin.write(nv12_buffer)
            else:
                # Convert BGR to YUV420p (I420) only on the software-decode fallback path.
                yuv_frame = cv2.cvtColor(frame, cv2.COLOR_BGR2YUV_I420)
                ffmpeg.stdin.write(yuv_frame.tobytes())
            consecutive_ffmpeg_crashes = 0
        except (BrokenPipeError, AttributeError, OSError):
            consecutive_ffmpeg_crashes += 1
            print(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] [RECONNECT] cam={args.cam} reason=encode_pipe_broken trigger=stdin_write_failed consecutive={consecutive_ffmpeg_crashes}/3", flush=True)
            if consecutive_ffmpeg_crashes >= 3:
                if ffmpeg:
                    stop_ffmpeg_gracefully(ffmpeg, timeout=2.0)
                print(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] [RECONNECT] cam={args.cam} reason=encode_pipe_broken action=giving_up_after_3_attempts exit=full_process_restart", flush=True)
                raise SystemExit(f"FFmpeg crashed repeatedly for {args.cam}. Exiting to allow storage re-selection.")
            
            if ffmpeg:
                stop_ffmpeg_gracefully(ffmpeg, timeout=2.0)

            ffmpeg = start_ffmpeg(
                output_size[0],
                output_size[1],
                fps,
                encode_fps,
                streams_dir,
                record_dir,
                args.hls_time,
                args.hls_list_size,
                args.segment_time,
                args.encoder,
                args.hw_device,
                target_bitrate,
                args.audio,
                args.source,
                args.rtsp_transport,
                input_pix_fmt='nv12' if nv12_frame is not None else 'yuv420p'
            )
            print(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] [RECONNECT] cam={args.cam} reason=encode_pipe_broken action=encode_ffmpeg_restarted", flush=True)


if __name__ == '__main__':
    main()