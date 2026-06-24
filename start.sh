#!/usr/bin/env bash
# start.sh — launches the Python downloader sidecar then the Node.js server.
# Used by the Replit workflow and Render.com start command.
set -e

PORT="${PORT:-5000}"
PY_PORT="${PY_PORT:-8001}"

echo "[start] Python downloader on port $PY_PORT ..."
PY_PORT=$PY_PORT python downloader_service.py &
PY_PID=$!

# Wait up to 15 s for the Python service to be ready
for i in $(seq 1 15); do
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
