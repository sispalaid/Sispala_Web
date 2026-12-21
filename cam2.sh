#!/bin/bash
echo -ne "\033]0;Cam2 - RC2\007"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR" || exit
export PYTHONUNBUFFERED=1
source ~/sispala-ai/bin/activate

# Load environment variables dynamically
set -a
[ -f "$SCRIPT_DIR/.env" ] && . "$SCRIPT_DIR/.env"
set +a

MODEL_PATH="${CAM2_MODEL_PATH:-/home/sispala/yolo26n.engine}"
INFERENCE_SIZE="${CAM2_INFERENCE_SIZE:-640x360}"
DEVICE="${CAM2_DEVICE:-cuda:0}"
BITRATE="${CAM2_BITRATE:-1.5M}"
TIMEOUT="${CAM2_TIMEOUT:-15}"
RTSP_TRANSPORT="${CAM2_RTSP_TRANSPORT:-tcp}"
OUT_RES=""

# Detect local RTSP proxy (MediaMTX) or fallback to direct URL
if (timeout 1 bash -c '</dev/tcp/127.0.0.1/8554' 2>/dev/null); then
	RTSP_URL="rtsp://127.0.0.1:8554/cam2"
	echo "[cam2] Local RTSP proxy detected. Routing via proxy: $RTSP_URL"
else
	RTSP_URL="${CAM2_RTSP_URL:-rtsp://admin:password@192.168.0.x:554/stream1}"
	echo "[cam2] Local RTSP proxy not running. Routing directly: $RTSP_URL"
fi

AUDIO_FLAG=""
if [ "${CAM2_AUDIO:-off}" = "on" ]; then
	AUDIO_FLAG="--audio"
fi

CHILD_PID=""
cleanup() {
	if [ -n "$CHILD_PID" ]; then
		kill "$CHILD_PID" 2>/dev/null || true
		wait "$CHILD_PID" 2>/dev/null || true
		CHILD_PID=""
	fi
}
on_signal() {
	cleanup
	exit 0
}
trap on_signal TERM INT
trap cleanup EXIT

while true; do
	RECORD_DIR=$("$SCRIPT_DIR/storage_select.sh")
	python "$SCRIPT_DIR/yolo_rtsp_hls.py" \
		--model "$MODEL_PATH" \
		--source "$RTSP_URL" \
		--cam "cam2" \
		--out-dir "$SCRIPT_DIR/Streams" \
		--record-dir "$RECORD_DIR" \
		--device "$DEVICE" \
		--thresh "0.5" \
		--resolution "${OUT_RES:-source}" \
		--inference-size "$INFERENCE_SIZE" \
		--fps "source" \
		--hls-time "2" \
		--hls-list-size "4" \
		--segment-time "60" \
		--encoder "vaapi" \
		--hw-device "/dev/dri/by-path/pci-0000:00:02.0-render" \
		--hw-decode "on" \
		--decode-device "/dev/dri/by-path/pci-0000:00:02.0-render" \
		--rtsp-transport "$RTSP_TRANSPORT" \
		--bitrate "$BITRATE" \
		--timeout "$TIMEOUT" \
		$AUDIO_FLAG &
	CHILD_PID=$!
	wait "$CHILD_PID" || true
	CHILD_PID=""
	sleep 2
done
