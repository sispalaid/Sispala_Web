# SISPALA Web CCTV Alarm Monitoring & AI Detection System

SISPALA is a real-time, hybrid hardware-accelerated CCTV monitoring dashboard. It combines AI object detection (YOLO) with high-efficiency video decoding and encoding to stream live HLS video feeds and manage continuous recordings for home and community security.

This system is deployed at **Desa Jaten, Kecamatan Karanganyar**, aiming to optimize community security through adaptive technology.

---

## 1. System & Hardware Architecture

The system is designed to run on a hybrid, multi-GPU setup under **Arch Linux** to make the most of older hardware while offloading heavy operations:

*   **CPU:** **Intel Core i5-3470** (4 Cores, 4 Threads, Ivy Bridge architecture). Handles system orchestration, Node.js web server, and optimized in-memory color space conversions.
*   **Integrated GPU (Video Processing):** **Intel HD Graphics 2500** (mapped to `/dev/dri/by-path/pci-0000:00:02.0-render`). Handles **VAAPI hardware video decoding** of RTSP camera inputs and **VAAPI hardware H.264 video encoding** of HLS streams.
*   **Discrete GPU (AI Inference):** **NVIDIA GeForce GT 1030** (2 GB VRAM, Pascal architecture). Dedicated entirely to running real-time YOLO object detection via **CUDA** and **TensorRT** (`yolo26n.engine`).
*   **Storage Devices:** Dynamic storage selection between the primary internal disk (`/home/sispala/archive`) and secondary external mounts (like `/mnt/ext/Recordings` or USB drives).

---

## 2. The Complete Video Pipeline (Step-by-Step)

The video stream goes through an advanced pipeline to maximize hardware acceleration and minimize CPU usage:

```
[Camera RTSP] 
      │ (Compressed H.264 over Network)
      ▼
┌──────────────────────────────────────────────┐
│  FFmpeg Decoder Subprocess (VAAPI GPU)       │
│  - Decodes H.264 to NV12 in Intel GPU VRAM    │
│  - Downloads hardware surface to CPU RAM     │
│  - Pipes raw NV12 bytes (1.38 MB/frame)      │
└──────────────────┬───────────────────────────┘
                   │ (Pipes NV12 bytes, 50% data saving)
                   ▼
┌──────────────────────────────────────────────┐
│  Python Stream Controller (CPU & NVIDIA GPU) │
│  - Reads NV12 bytes, reshapes to array       │
│  - Converts NV12 to BGR24 using OpenCV SIMD  │
│  - Uploads BGR24 to NVIDIA GT 1030 VRAM      │
│  - Runs YOLO AI Inference (TensorRT engine)  │
│  - Draws bounding boxes on BGR24 in CPU RAM  │
│  - Converts BGR24 to YUV420p using OpenCV    │
│  - Pipes raw YUV420p bytes (1.38 MB/frame)   │
└──────────────────┬───────────────────────────┘
                   │ (Pipes YUV420p bytes, 50% data saving)
                   ▼
┌──────────────────────────────────────────────┐
│  FFmpeg Encoder Subprocess (VAAPI GPU)       │
│  - Receives raw YUV420p bytes                │
│  - Rearranges U/V planes to NV12 (0% CPU math)│
│  - Uploads NV12 to Intel HD 2500 GPU VRAM    │
│  - Encodes to H.264 and writes HLS segment   │
│    files (.ts) & recordings (.mp4)           │
└──────────────────┬───────────────────────────┘
                   │ (Writes to Disk)
                   ▼
┌──────────────────────────────────────────────┐
│  Node.js Express Backend & Web Dashboard     │
│  - Serves index.html, server.js, & REST APIs │
│  - Serves live cam streams on Port 8000      │
│  - Logs auto-cleanup details to cleanup.log │
└──────────────────────────────────────────────┘
```

### Detailed Pipeline Stages:

1.  **CCTV Feed Capture:**
    *   Cameras capture H.264 encoded streams and broadcast them over the local network via RTSP (e.g. `rtsp://admin:password@192.168.0.x:554/stream1`).
2.  **Decoder Process (`ffmpeg`):**
    *   Python spawns a background FFmpeg decoder command (`start_ffmpeg_decode`) which logs into the RTSP stream.
    *   Using `-hwaccel vaapi -hwaccel_device /dev/dri/... -hwaccel_output_format vaapi`, it decodes the video directly on the Intel GPU.
    *   The raw decoded frame format is **NV12** (planar Y, interleaved UV). It downloads the frame to system RAM (`hwdownload,format=nv12`) and pipes the raw NV12 bytes to Python's stdout.
3.  **AI Detection & Drawing (`python`):**
    *   Python reads the NV12 byte stream. Since NV12 is chroma-subsampled ($1.5$ bytes per pixel), it only reads `width * height * 1.5` bytes (e.g., $1.38\text{ MB}$ for 720p), reducing pipe bandwidth by 50%.
    *   Python converts the NV12 frame to BGR24 using OpenCV: `cv2.cvtColor(nv12, cv2.COLOR_YUV2BGR_NV12)`.
    *   It passes the BGR24 frame to YOLO (`model.predict()`), which uploads it to the NVIDIA GT 1030 for TensorRT detection.
    *   Bounding boxes are drawn onto the BGR24 frame using OpenCV on the CPU.
4.  **Encoder Process (`ffmpeg`):**
    *   Python converts the annotated BGR24 frame to YUV420p: `cv2.cvtColor(frame, cv2.COLOR_BGR2YUV_I420)`. This cuts the data size back to $1.5$ bytes per pixel.
    *   Python writes these YUV420p bytes to the stdin of the FFmpeg encoder.
    *   The FFmpeg encoder expects `-pix_fmt yuv420p`. Because the incoming video is already in the YUV color space, FFmpeg does **no color space multiplication math**. It simply rearranges the planes into NV12 (a fast, cheap memory copy) and uploads it to the Intel GPU (`hwupload`) to encode H.264 streams (`h264_vaapi`).
5.  **Output Generation:**
    *   FFmpeg writes the stream segments (`seg001.ts`, `seg002.ts`) and updates the HLS index playlist (`index.m3u8`) in `/Streams/cam[1-4]/`.
    *   Simultaneously, FFmpeg saves 1-minute segment recording files (`.mp4`) in `/Recordings/cam[1-4]/` using the local system time.

---

## 3. Key Optimizations Implemented

*   **Dual-Direction Color Space Offloading:** Shifting the color conversions from FFmpeg (which used software `libswscale` on the CPU) to OpenCV (which compiles with AVX/SIMD vector instruction support on Python) reduced the CPU usage of each FFmpeg process from **70%–90% down to less than 15%**.
*   **50% Pipe Bandwidth Reduction:** By piping `nv12` from the decoder to Python, and `yuv420p` from Python to the encoder, we reduced the system pipe copy overhead from $110.6\text{ MB/s}$ to $55.3\text{ MB/s}$ total across 4 streams.
*   **Globally-Aware Storage Rotation:** When disk space on all candidate drives runs low, the system evaluates all directories to locate the globally oldest `.mp4` file and rotates the active writer path to that drive so it can safely purge its old footage first, maintaining a continuous timeline history without loop bounces.
*   **High/Low Watermark Auto-Cleanup:** Prevents constant disk thrashing by using a Lower Limit (`MIN_FREE_GB`, default 10 GB) to trigger cleanup, and an Upper Limit (`TARGET_FREE_GB`, default 20 GB) to stop it. Both thresholds scale up to 3% (lower) and 5% (upper) of larger filesystems. Cleanup and rotation are serialized with a file lock across camera processes, the shared OS archive is protected even when the active writer is on the external disk, and `cleanup.log` rotates at 5 MB. Deletions occur in one batch rather than every minute.
*   **Custom NVR Playback Timeline & Filters:** Native HTML5 player with a scrollable NVR timeline, tick-mark alignment, exact time jumps, and a LightNVR-style collapsible filter sidebar: date range presets/custom range with start/end times, multi-camera selection, with/without detections, detection object labels, page size, sort field/direction, active filter chips, and server-side paginated results.
*   **Detailed Activity Audit:** Every user interaction and mutation (views, playback controls, filters, alarms, audio, accounts, exports, denied access, failed logins, theme/fullscreen) is stored in SQLite with timestamp, ISO time, username, role, action, detail, IP, user agent, path and method. History is never capped or deleted; the UI supports search, action-group filters and incremental loading.
*   **Crash-Resilient fMP4 Recordings:** Configured standard `.mp4` camera recording outputs as Fragmented MP4 files (using `frag_keyframe+empty_moov+default_base_moof` segment format options). This ensures that if a network drop, camera disconnect, or system restart occurs, the video file written up to that second remains completely healthy and playable.

---

## 4. File Structure & Responsibilities

*   `starts_all.sh` - Master startup script. Kills stale processes, cleans up temporary `Streams/` segments, pre-creates necessary folders, and starts the Node.js server.
*   `cam[1-4].sh` - Individual camera loops. They query `storage_select.sh` for the emptiest disk path, and launch `yolo_rtsp_hls.py` with camera-specific RTSP URLs and GPU devices.
*   `storage_select.sh` - Capacity-comparing shell script. Scans mounts in `/proc/mounts`, tests write permissions, and outputs the writeable path containing the most free bytes.
*   `yolo_rtsp_hls.py` - Core Python script. Handles subprocess pipes (`decode_proc` & `ffmpeg`), runs YOLO inference, draws bounding boxes, handles frame conversions, and contains the auto-cleanup/rotation logic.
*   `server.js` - Express/Node backend. Scrypt password hashing with automatic migration, whitelisted static files (runtime data, logs, configs, and sessions are never served), bounded and pruned session storage with throttled disk writes, login rate limiting, validated recording/audio paths, tail-based log APIs, cached recording listings, direct `mpv` process control without a shell, and POST-only alarm/sirine actions.
*   `data_store.js` - SQLite store (`sispala.db`, WAL mode) for the append-only detailed activity log (legacy `login_logs.json` imported once, never truncated) and the indexed recordings metadata used by the LightNVR-style filter sidebar and pagination.
*   `index.html` - LightNVR-style sectioned web dashboard with hash-routed views (Live View, Playback, Storage, System Logs, Users, Activity Logs, Audio Library, About), role-based navigation, lazy per-view loading, and HLS streams that stop when leaving Live View or when the tab is hidden.

---

## 5. Setup & Installation Tutorial

### Step 1: Install System Dependencies (Arch Linux)
Ensure your user belongs to the `video` and `render` groups to access VAAPI acceleration:
```bash
sudo usermod -aG video,render $USER
```
Install necessary packages:
```bash
sudo pacman -Syu
sudo pacman -S ffmpeg nodejs npm python python-pip python-virtualenv intel-media-driver libva-utils
```
Verify VAAPI is working on the Intel iGPU:
```bash
vainfo
```

### Step 2: Set Up Python Virtual Environment
Create and activate a virtual environment in the project directory:
```bash
python -m venv venv
source venv/bin/activate
```
Install requirements:
```bash
pip install -r requirements.txt
```
*(Requirements should include: `opencv-python-headless`, `numpy`, `ultralytics`, `tensorrt`, and `pycuda` or `onnxruntime` depending on engine compilation)*.

### Step 3: Install Node.js Dependencies
Install backend dependencies:
```bash
npm install
```
*(Installs packages like `express`, `socket.io`, `body-parser`, `express-session`, etc.)*

### Step 4: Systemd Service Setup
To configure the system to run on startup, create a service file:
`/etc/systemd/system/sispala-stack.service`:
```ini
[Unit]
Description=SISPALA CCTV Stream & AI Monitor Service
After=network.target

[Service]
Type=simple
User=sispala
WorkingDirectory=/home/sispala/myversion/Sispala_Web
ExecStart=/bin/bash systemd/run_all.sh
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```
Enable and start the service:
```bash
sudo systemctl daemon-reload
sudo systemctl enable sispala-stack.service
sudo systemctl start sispala-stack.service
```

---

## 6. How to Run & Maintain

### Starting manually (without systemd):
If you want to run the stack manually in the terminal:
```bash
./starts_all.sh
```

### Monitoring Logs:
To check live service outputs and crashes:
```bash
journalctl -u sispala-stack.service -f
```

### Managing storage:
*   The python script checks the active disk partition every 60 seconds.
*   If the available space falls below the **Lower Limit (10 GB)** (configurable via the `MIN_FREE_GB` environment variable), it triggers the **Auto-Cleanup** routine, which deletes the oldest `.mp4` files until the **Upper Limit (20 GB)** (configurable via the `TARGET_FREE_GB` environment variable) of free space is restored. Larger drives use 3% (lower) and 5% (upper) as minimum thresholds.

### Activity and recording index storage:

*   `sispala.db` stores `activity_logs` and the indexed `recordings`/`recording_labels` metadata. Activity history is append-only and never pruned; existing `login_logs.json` records are migrated once into the database and the original file is left untouched.
*   The recordings index is rebuilt incrementally every 60 seconds; only newly completed `.mp4` files and their `.json` sidecars are parsed, and rows for temporarily unmounted storage roots are kept so history survives an offline external disk.
*   Check the dashboard panel or read `cleanup.log` directly to inspect cleanup actions:
    ```bash
    cat cleanup.log
    ```
