# TubeFetch

A self-hosted YouTube downloader API that returns direct MP4/MP3 download links — no API key required.

Built on Node.js + Express with a Python sidecar (pytubefix + yt-dlp) for bot-detection bypass via PO tokens. Supports up to 1080p with automatic audio merge via FFmpeg.

---

## Features

- **No API key** — fully open, zero auth by default
- **Up to 1080p** — video-only streams are merged with audio via FFmpeg on the fly
- **PO token bypass** — Python sidecar uses `pytubefix` with YouTube PO tokens to avoid bot detection
- **Fallback chain** — pytubefix (PO) → pytubefix (no PO) → yt-dlp; never a blank result if the video is accessible
- **SWR cache** — 5 min fresh, 20 min stale-while-revalidate; cache hits respond in < 5 ms
- **In-flight deduplication** — 100 concurrent requests for the same video = 1 upstream call
- **Rate limiting** — 300 req / 15 min global, 60 req / min per download endpoint
- **Concurrent-safe FFmpeg** — hard cap of 6 simultaneous merge processes (configurable via `MAX_FFMPEG_CONCURRENT`)
- **Admin panel** — live stats, SSE log stream, temporary shutdown toggle at `/admin`
- **Optional auth** — set `API_TOKEN` env var to require a bearer token on all API routes

---

## API Endpoints

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/v1/q?=<query>` | Full metadata + all quality download links |
| `GET` | `/api/v2/q?=<query>` | Lightweight — title + MP4/MP3 links only |
| `GET` | `/api/v3/q?=<query>&?=<limit>` | Search only — returns up to 20 results, no download links |
| `GET` | `/api/healthz` | Health check |
| `GET` | `/api/stats` | Live API call counter |
| `GET` | `/admin` | Admin panel (password protected) |

**Query format:** Pass a YouTube URL or plain search title as the `?=` value.

```
/api/v1/q?=never gonna give you up
/api/v1/q?=https://youtu.be/dQw4w9WgXcQ
```

---

## Quick Start (Local)

### Prerequisites

- Node.js 20+
- Python 3.11+
- FFmpeg

### Install

```bash
# 1. Clone the repo
git clone https://github.com/your-username/tubefetch.git
cd tubefetch

# 2. Install Node.js dependencies
npm install --legacy-peer-deps

# 3. Install Python dependencies
pip install -r requirements.txt

# 4. (Optional) Install the PO token generator for best bot bypass
npm install -g youtube-po-token-generator
```

### Build

```bash
npm run build
```

This compiles the TypeScript source (`src/`) into `dist/`.

### Run

```bash
bash start.sh
```

The script:
1. Starts the Python downloader sidecar on port `8001` (via gunicorn, 4 workers)
2. Waits up to 20 s for the sidecar health check to pass
3. Starts the Node.js server on port `5000`

Open `http://localhost:5000` in your browser.

### Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | `5000` | Port the Node.js server listens on |
| `PY_PORT` | `8001` | Port the Python sidecar listens on (internal) |
| `MONGODB_URI` | *(unset)* | MongoDB connection string — if unset, API count is in-memory only |
| `API_TOKEN` | *(unset)* | When set, all `/api/*` routes require `?token=` or `Authorization: Bearer` |
| `MAX_FFMPEG_CONCURRENT` | `6` | Max simultaneous FFmpeg merge processes |

---

## Deploy to Render.com

### Step 1 — Create a new Web Service

1. Go to [render.com](https://render.com) → **New → Web Service**
2. Connect your GitHub/GitLab repo

### Step 2 — Configure the service

| Setting | Value |
|---------|-------|
| **Runtime** | `Node` |
| **Build Command** | `npm install --legacy-peer-deps && pip install -r requirements.txt && npm run build` |
| **Start Command** | `bash start.sh` |
| **Instance Type** | Starter or higher (512 MB RAM minimum; Standard recommended for FFmpeg merges) |

### Step 3 — Set environment variables

In the Render dashboard → **Environment** tab, add:

| Key | Value | Notes |
|-----|-------|-------|
| `NODE_ENV` | `production` | Enables 24h auto-restart |
| `PORT` | `5000` | Must match Render's exposed port |
| `MONGODB_URI` | `mongodb+srv://...` | Optional — from MongoDB Atlas free tier |
| `API_TOKEN` | *(your secret)* | Optional — leave blank for a public API |
| `MAX_FFMPEG_CONCURRENT` | `4` | Lower on Starter instances to avoid OOM |

### Step 4 — Deploy

Click **Deploy**. Render will run the build command, then start `bash start.sh`.

**Health check:** Render can ping `/api/healthz` — set it in the service settings under **Health Check Path**.

### Render.com Tips

- **Free tier** spins down after inactivity. Use Starter ($7/mo) for always-on service.
- **FFmpeg** is pre-installed on all Render instances — no extra setup needed.
- **Python** is available on Node runtimes via the system Python. If `pip` is not found, add `pip install -r requirements.txt` explicitly to the build command.
- **MongoDB Atlas** free tier (512 MB) is sufficient for the API counter. Create a cluster at [mongodb.com/atlas](https://www.mongodb.com/atlas), get the connection string, and paste it as `MONGODB_URI`.
- For **custom domains**, go to Settings → Custom Domains in your Render service.

---

## Project Structure

```
tubefetch/
├── src/
│   ├── app.ts              # Express app setup (CORS, Helmet, middleware)
│   ├── index.ts            # Server entry point
│   ├── routes/
│   │   ├── download.ts     # /api/v1/q
│   │   ├── download-v2.ts  # /api/v2/q
│   │   ├── download-v3.ts  # /api/v3/q
│   │   ├── dl.ts           # /api/dl/:token (proxy + merge handler)
│   │   ├── proxy.ts        # /api/proxy (direct YouTube CDN proxy)
│   │   ├── merge.ts        # /api/merge (raw FFmpeg merge endpoint)
│   │   ├── home.ts         # Landing page HTML
│   │   ├── admin.ts        # Admin panel UI
│   │   └── admin-api.ts    # Admin panel API (SSE, controls)
│   ├── lib/
│   │   ├── downloader.ts   # Core downloader — Python sidecar + yt-dlp fallback
│   │   ├── cache.ts        # SWR TtlCache
│   │   ├── dedup.ts        # In-flight request deduplication
│   │   ├── counter.ts      # MongoDB-backed API counter
│   │   ├── url-store.ts    # Signed short-lived download tokens
│   │   ├── ffmpeg-semaphore.ts  # Global FFmpeg concurrency limiter
│   │   └── admin-state.ts  # Admin log ring buffer + shutdown flag
│   └── middleware/
│       ├── rate-limit.ts   # express-rate-limit config
│       └── token-auth.ts   # Optional API_TOKEN auth
├── downloader_service.py   # Python sidecar (Flask + pytubefix + yt-dlp)
├── start.sh                # Orchestration script (Python sidecar → Node server)
├── build.mjs               # esbuild bundler config
├── bin/yt-dlp              # yt-dlp binary (bundled)
└── dist/                   # Compiled output (generated by npm run build)
```

---

## Concurrency Model

```
Incoming request
      │
      ▼
  Node.js Express (async, non-blocking)
      │
      ├── Cache hit? ──→ Return instantly (< 5 ms)
      │
      ├── In-flight dedup ──→ Attach to existing Promise
      │
      └── New request ──→ Python sidecar (gunicorn, 4 workers)
                               │
                               ├── pytubefix + PO token   (primary)
                               ├── pytubefix (no PO)      (fallback 1)
                               ├── yt-dlp + PO token      (fallback 2)
                               └── yt-dlp (bare)          (fallback 3)

FFmpeg merge requests: max 6 concurrent processes
                       → 503 with Retry-After: 5 when at capacity
```

---

## Legal Disclaimer

This tool is for personal and educational use only. Respect YouTube's Terms of Service and applicable copyright laws. The authors are not responsible for any misuse.
