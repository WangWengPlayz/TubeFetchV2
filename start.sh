#!/usr/bin/env bash
# start.sh — launches the Python downloader sidecar then the Node.js server.
# Used by the Replit workflow and Render.com start command.
set -e

PORT="${PORT:-5000}"
PY_PORT="${PY_PORT:-8001}"

echo "[start] Python downloader on port $PY_PORT ..."

# Use gunicorn with multiple sync workers so the Python sidecar can handle
# concurrent requests. Each worker is an independent process, so blocking
# subprocess calls (yt-dlp, pytubefix) in one worker don't stall others.
# --workers 4        → 4 concurrent requests to the sidecar
# --timeout 90       → yt-dlp can take up to 60 s; give 30 s headroom
# --graceful-timeout 30 → clean shutdown on SIGTERM
PY_PORT=$PY_PORT gunicorn \
  --bind "127.0.0.1:$PY_PORT" \
  --workers 4 \
  --timeout 90 \
  --graceful-timeout 30 \
  --log-level warning \
  --access-logfile - \
  downloader_service:app &
PY_PID=$!

# Wait up to 20 s for the Python service to be ready
for i in $(seq 1 20); do
    if curl -sf "http://127.0.0.1:$PY_PORT/api/py/healthz" > /dev/null 2>&1; then
        echo "[start] Python service ready (${i}s)"
        break
    fi
    sleep 1
done

echo "[start] Node.js server on port $PORT ..."
PORT=$PORT node --enable-source-maps ./dist/index.mjs

# If Node exits, kill Python too
kill $PY_PID 2>/dev/null || true
