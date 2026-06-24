# TubeFetch — Project Overview

## What this project is

**TubeFetch** is a self-hosted YouTube Downloader REST API. Pass any YouTube URL or search title and get direct MP4/MP3 download links, full video metadata, and search results — no YouTube API key required.

This project is a **combination of two open-source projects**:

### 1. [Ali-Kazzazi/youtube_Po_Token_download_ffmpeg_merge_AV](https://github.com/Ali-Kazzazi/youtube_Po_Token_download_ffmpeg_merge_AV)
Provides the **core download technique**:
- Use `youtube-po-token-generator` (npm) to generate YouTube PO tokens that bypass bot detection
- Use `pytubefix` (Python) with `use_po_token=True` to authenticate and extract stream URLs
- Use `ffmpeg` to merge separate video-only and audio-only streams into a single MP4

This is implemented as `downloader_service.py` — a Python Flask microservice (port 8001, internal only) with a full fallback chain:
1. `yt-dlp` with `player_client=tv_embedded` — 31 formats, strong bypass, no PO token needed
2. `yt-dlp` with `player_client=android` — reliable bypass, no PO token needed
3. `pytubefix` + PO token (Ali-Kazzazi technique)
4. `pytubefix` without PO token
5. `yt-dlp` web client + PO token
6. `yt-dlp` bare (last resort)

### 2. [WangWengPlayz/TubeFetch_beta](https://github.com/WangWengPlayz/TubeFetch_beta)
Provides the **REST API shell**:
- Node.js 20 + TypeScript + Express server (port 5000, public-facing)
- Three versioned endpoints: v1 (full metadata), v2 (fast/minimal), v3 (search)
- Proxy and real-time ffmpeg merge routes (`/api/dl/:token`)
- Admin dashboard, rate limiting, SWR cache, MongoDB counter
- Beautiful server-rendered home page UI

---

## Architecture

```
User/Client
    │
    ▼
Node.js Express (port 5000)   ← src/index.ts, src/app.ts
    │  src/lib/downloader.ts calls Python sidecar
    ▼
Python Flask sidecar (port 8001, internal)   ← downloader_service.py
    │  Ali-Kazzazi technique: PO token + pytubefix + yt-dlp fallbacks
    ▼
YouTube CDN (stream URLs)
    │
    ▼
/api/dl/:token  →  proxy stream  OR  ffmpeg merge (video + audio → MP4)
```

---

## Stack

| Layer | Tech |
|---|---|
| API server | Node.js 20, TypeScript, Express |
| Build | esbuild (`build.mjs`) → `dist/index.mjs` |
| Python sidecar | Python 3.11, Flask, Gunicorn (4 workers) |
| Download engine | `pytubefix` + `yt-dlp` binary (`bin/yt-dlp`) |
| PO token | `youtube-po-token-generator` (npm) |
| Audio/video merge | `ffmpeg` |
| Search | `yt-search` npm package |
| Node.js fallback | `ytdlp-nodejs` |
| Cache | In-memory SWR (`TtlCache`) |
| Counter storage | MongoDB (optional; in-memory fallback) |
| Startup | `bash start.sh` (starts gunicorn sidecar, waits for healthz, starts Node) |

---

## Key Files

| File | Purpose |
|---|---|
| `start.sh` | Startup script — launches Python sidecar then Node server |
| `downloader_service.py` | Python microservice — Ali-Kazzazi download technique |
| `src/lib/downloader.ts` | Node.js download orchestrator — calls Python sidecar, falls back to ytdlp-nodejs |
| `src/routes/download.ts` | `/api/v1/q` — full metadata + links |
| `src/routes/download-v2.ts` | `/api/v2/q` — fast links |
| `src/routes/download-v3.ts` | `/api/v3/q` — search results |
| `src/routes/dl.ts` | `/api/dl/:token` — proxy stream or ffmpeg merge |
| `src/routes/home.ts` | Server-rendered web UI |
| `src/lib/ffmpeg-semaphore.ts` | Concurrency limiter (max 6 simultaneous ffmpeg processes) |
| `build.mjs` | esbuild config |
| `bin/yt-dlp` | yt-dlp binary (v2026.06.09) |

---

## API Endpoints

| Endpoint | Usage | Description |
|---|---|---|
| `GET /api/v1/q?=URL_OR_TITLE` | `/api/v1/q?=https://youtu.be/dQw4w9WgXcQ` | Full metadata + MP4/MP3 links |
| `GET /api/v2/q?=URL_OR_TITLE` | `/api/v2/q?=never gonna give you up` | Fast — title + links only |
| `GET /api/v3/q?=SEARCH_QUERY` | `/api/v3/q?=lofi hip hop` | Top 10 search results |
| `GET /api/dl/:token` | (generated internally) | Proxy stream or ffmpeg-merged MP4 |
| `GET /api/healthz` | — | Liveness probe |
| `GET /api/uptime` | — | Uptime + version |
| `GET /api/stats` | — | API call counts (SSE) |
| `GET /admin` | — | Admin dashboard |

**Important**: the query parameter uses an empty key — `?=VALUE` not `?url=VALUE` or `?q=VALUE`.

---

## Environment Variables

| Variable | Required | Default | Description |
|---|---|---|---|
| `PORT` | No | `5000` | Node.js server port |
| `PY_PORT` | No | `8001` | Python sidecar port |
| `MONGODB_URI` | No | — | MongoDB connection string (optional; in-memory fallback) |
| `API_TOKEN` | No | — | Bearer token for auth (optional; open if unset) |
| `SESSION_SECRET` | No | — | Express session secret |
| `ADMIN_PASSWORD` | No | — | Admin dashboard password |

---

## Development

```bash
# Install Node dependencies
npm install --legacy-peer-deps

# Install Python dependencies
pip install -r requirements.txt

# Build TypeScript
npm run build

# Start (Python sidecar + Node)
bash start.sh
```

The `npm install` requires `--legacy-peer-deps` due to an esbuild-plugin-pino peer dependency conflict.

---

## User Preferences

- Keep `--legacy-peer-deps` for all npm installs
- Python sidecar uses gunicorn with 4 workers for concurrency
- The `yt-dlp` binary lives at `bin/yt-dlp` — always use this path, never rely on system yt-dlp
- `youtube-dl-exec` is **not** used in this project — the Node.js layer only calls the Python sidecar or `ytdlp-nodejs` directly
- Do not add Dr-Drake/yt-download patterns (youtube-dl-exec wrapper) back into the code
