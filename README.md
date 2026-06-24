# TubeFetch

A self-hosted YouTube Downloader REST API. Pass any YouTube URL or plain search title and get direct MP4 / MP3 download links, full video metadata, and search results — no API key required.

Built by combining:
- **[WangWengPlayz/TubeFetch_beta](https://github.com/WangWengPlayz/TubeFetch_beta)** — Node.js/Express REST API shell
- **[Ali-Kazzazi/youtube_Po_Token_download_ffmpeg_merge_AV](https://github.com/Ali-Kazzazi/youtube_Po_Token_download_ffmpeg_merge_AV)** — PO token + pytubefix + FFmpeg merge technique

---

## Features

- **No API key** — fully open, zero auth by default (optional `API_TOKEN` to lock it down)
- **Up to 1080p** — video-only + audio-only streams merged in real time via FFmpeg
- **Bot-detection bypass** — Python sidecar uses `yt-dlp tv_embedded` / `android` clients + PO token as deep fallback
- **6-step fallback chain** — never returns blank if the video is publicly accessible
- **SWR cache** — 5 min fresh, 20 min stale-while-revalidate; cache hits respond in < 5 ms
- **In-flight deduplication** — 100 simultaneous requests for the same video = 1 upstream call
- **Rate limiting** — 300 req / 15 min global; 60 req / min per download endpoint
- **Concurrent-safe FFmpeg** — hard cap of 6 simultaneous merge processes (configurable)
- **Admin panel** — live stats, SSE log stream, temporary shutdown toggle at `/admin`

---

## API Endpoints

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/v1/q?=<query>` | Full metadata + all quality download links (1080p → 360p + MP3) |
| `GET` | `/api/v2/q?=<query>` | Lightweight — title + MP4/MP3 links only |
| `GET` | `/api/v3/q?=<search>&?=<limit>` | Search only — ranked results, no download links |
| `GET` | `/api/dl/:token` | Resolves token → proxy stream or FFmpeg-merged MP4 |
| `GET` | `/api/healthz` | Liveness probe |
| `GET` | `/api/uptime` | Server uptime + version |
| `GET` | `/api/stats` | Live API call counter (SSE) |
| `GET` | `/admin` | Admin dashboard (password protected) |

> **Important:** The query parameter uses an empty key — `?=VALUE`, not `?url=` or `?q=`.

```
/api/v1/q?=never gonna give you up
/api/v1/q?=https://youtu.be/dQw4w9WgXcQ
/api/v3/q?=lofi hip hop&?=5
```

---

## Quick Start (Local)

### Prerequisites

- Node.js 20+
- Python 3.11+
- FFmpeg installed and on `PATH`

### Install & Run

```bash
# 1. Clone
git clone https://github.com/your-username/tubefetch.git
cd tubefetch

# 2. Node dependencies  (--legacy-peer-deps required — esbuild-plugin-pino peer conflict)
npm install --legacy-peer-deps

# 3. Python dependencies
pip install -r requirements.txt

# 4. (Recommended) PO token generator — improves bot-bypass success rate
npm install -g youtube-po-token-generator

# 5. Build TypeScript → dist/
npm run build

# 6. Start both services
bash start.sh
```

Open `http://localhost:5000` in your browser.

`start.sh` handles everything:
1. Starts the Python sidecar (Gunicorn, 4 workers) on port 8001
2. Waits up to 20 s for its `/api/py/healthz` to pass
3. Starts the Node.js server on port 5000

### Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | `5000` | Node.js server port |
| `PY_PORT` | `8001` | Python sidecar port (internal, never exposed) |
| `MONGODB_URI` | *(unset)* | MongoDB connection string — API counter is in-memory if unset |
| `API_TOKEN` | *(unset)* | When set, all `/api/*` routes require `Authorization: Bearer <token>` |
| `MAX_FFMPEG_CONCURRENT` | `6` | Max simultaneous FFmpeg merge processes |
| `SESSION_SECRET` | *(unset)* | Express session secret |
| `ADMIN_PASSWORD` | *(unset)* | Admin dashboard password |

---

## Deploy to Render.com

### Step 1 — Create a Web Service

1. Go to [render.com](https://render.com) → **New → Web Service**
2. Connect your GitHub repo (fork or push this repo to your account first)
3. Select the repo

### Step 2 — Service Settings

| Setting | Value |
|---------|-------|
| **Language / Runtime** | `Node` |
| **Build Command** | `npm install --legacy-peer-deps && pip install -r requirements.txt && npm run build` |
| **Start Command** | `bash start.sh` |
| **Instance Type** | **Starter** ($7/mo) minimum — FFmpeg merges need ≥ 512 MB RAM |
| **Health Check Path** | `/api/healthz` |

> **Free tier warning:** Render free instances spin down after 15 min of inactivity. Use Starter or higher for a responsive always-on API.

### Step 3 — Environment Variables

In the Render dashboard → your service → **Environment** tab:

| Key | Value | Notes |
|-----|-------|-------|
| `NODE_ENV` | `production` | Enables 24 h auto-restart memory hygiene |
| `PORT` | `5000` | Must match what Render exposes |
| `MONGODB_URI` | `mongodb+srv://...` | Optional — MongoDB Atlas free tier works |
| `API_TOKEN` | *(your secret)* | Optional — leave blank for a public API |
| `MAX_FFMPEG_CONCURRENT` | `4` | Reduce to 4 on Starter to avoid OOM during heavy merge load |

### Step 4 — Deploy

Click **Manual Deploy → Deploy latest commit**. Render runs the build command then launches `bash start.sh`.

First deploy takes ~3 min (pip + npm install). Subsequent deploys are faster.

### Step 5 — Verify

Once deployed, hit your Render URL:

```
https://your-app.onrender.com/api/healthz
https://your-app.onrender.com/api/v1/q?=https://youtu.be/dQw4w9WgXcQ
```

### Render.com Tips

| Tip | Detail |
|-----|--------|
| **FFmpeg** | Pre-installed on all Render Node instances — no extra setup |
| **Python** | Available on Node runtimes via system Python 3 |
| **yt-dlp binary** | Bundled at `bin/yt-dlp` — no download needed on deploy |
| **PO token generator** | Install globally with `npm install -g youtube-po-token-generator` in the build command if you want the PO token fallback |
| **MongoDB Atlas** | Free M0 cluster (512 MB) is enough for the API counter. Get the connection string from Atlas → connect → drivers |
| **Custom domain** | Render dashboard → Settings → Custom Domains |
| **Logs** | Render dashboard → Logs tab streams stdout/stderr in real time |

---

## Download Fallback Chain

The Python sidecar tries these in order until one succeeds:

```
1. yt-dlp  player_client=tv_embedded   → 31 formats, no PO token needed  (fastest bypass)
2. yt-dlp  player_client=android       → 5 formats,  no PO token needed  (reliable bypass)
3. pytubefix + PO token                → Ali-Kazzazi technique
4. pytubefix (no PO token)             → works for most public videos
5. yt-dlp  web client + PO token       → explicit token injection
6. yt-dlp  bare                        → absolute last resort
```

If the Python sidecar is unavailable, Node.js falls back to `ytdlp-nodejs` directly.

---

## Project Structure

```
tubefetch/
├── src/
│   ├── app.ts                    # Express setup (CORS, Helmet, middleware)
│   ├── index.ts                  # Server entry + 24h auto-restart
│   ├── routes/
│   │   ├── download.ts           # /api/v1/q  — full metadata + links
│   │   ├── download-v2.ts        # /api/v2/q  — fast, links only
│   │   ├── download-v3.ts        # /api/v3/q  — search results
│   │   ├── dl.ts                 # /api/dl/:token  — proxy or merge
│   │   ├── proxy.ts              # /api/proxy  — YouTube CDN proxy
│   │   ├── merge.ts              # /api/merge  — raw FFmpeg endpoint
│   │   ├── home.ts               # Landing page (server-rendered HTML)
│   │   ├── admin.ts              # Admin panel UI
│   │   └── admin-api.ts          # Admin SSE + controls
│   ├── lib/
│   │   ├── downloader.ts         # Download orchestrator (Python sidecar → ytdlp-nodejs)
│   │   ├── ffmpeg-semaphore.ts   # Global FFmpeg concurrency limiter
│   │   ├── cache.ts              # SWR TtlCache
│   │   ├── dedup.ts              # In-flight deduplication
│   │   ├── counter.ts            # MongoDB-backed API counter
│   │   ├── url-store.ts          # Short-lived signed download tokens
│   │   └── admin-state.ts        # Admin ring buffer + shutdown flag
│   └── middleware/
│       ├── rate-limit.ts         # express-rate-limit config
│       └── token-auth.ts         # Optional API_TOKEN bearer auth
├── downloader_service.py         # Python sidecar (Flask + Gunicorn)
├── start.sh                      # Orchestration: sidecar → Node
├── build.mjs                     # esbuild config
├── bin/yt-dlp                    # yt-dlp binary v2026.06.09 (bundled)
├── requirements.txt              # Python dependencies
└── dist/                         # Compiled output (git-ignored)
```

---

## Legal

For personal and educational use only. Respect YouTube's Terms of Service and applicable copyright laws. The authors are not responsible for any misuse.
