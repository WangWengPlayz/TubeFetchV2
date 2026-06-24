# TubeFetch — Replit Agent Living Document

<!--
╔══════════════════════════════════════════════════════════════════════════════╗
║  AGENT INSTRUCTION — READ THIS BEFORE DOING ANY WORK                        ║
║                                                                              ║
║  This file is the single source of truth for every Replit agent working     ║
║  on TubeFetch. You MUST:                                                     ║
║                                                                              ║
║  1. READ this entire file before starting any task.                          ║
║  2. UPDATE the relevant sections below whenever you:                         ║
║       • Add, change, or remove a feature                                     ║
║       • Change a dependency or binary                                        ║
║       • Fix a bug or change behaviour                                        ║
║       • Bump the version                                                     ║
║       • Discover a new gotcha or constraint                                  ║
║  3. INCLUDE [replit.md updated] in your reply so the user knows you kept     ║
║     this file current.                                                       ║
║  4. NEVER leave this file stale. If something you changed is not reflected   ║
║     here, go back and update it before finishing.                            ║
╚══════════════════════════════════════════════════════════════════════════════╝
-->

---

## Project Identity

| | |
|---|---|
| **Name** | TubeFetch |
| **Version** | 1.4.0 |
| **Author** | MJL |
| **Purpose** | Self-hosted YouTube Downloader REST API — URL or title in, MP4/MP3 links out |

---

## Source Repositories (this project combines both)

| Repo | Contribution |
|------|-------------|
| [WangWengPlayz/TubeFetch_beta](https://github.com/WangWengPlayz/TubeFetch_beta) | The Node.js/Express REST API shell — routes, UI, admin, caching, rate limiting |
| [Ali-Kazzazi/youtube_Po_Token_download_ffmpeg_merge_AV](https://github.com/Ali-Kazzazi/youtube_Po_Token_download_ffmpeg_merge_AV) | The download technique — `youtube-po-token-generator` + `pytubefix` PO token bypass + `ffmpeg` A/V merge |

**Do NOT use [Dr-Drake/yt-download](https://github.com/Dr-Drake/yt-download).** That repo was referenced by mistake. The `youtube-dl-exec` npm package from that repo was added and then removed. It must not be re-introduced.

---

## Architecture

```
User / External Client
        │
        ▼  HTTP (port 5000)
┌─────────────────────────────────────────┐
│  Node.js 20 + Express  (src/index.ts)   │
│                                         │
│  Routes:                                │
│    /api/v1/q   → download.ts            │
│    /api/v2/q   → download-v2.ts         │
│    /api/v3/q   → download-v3.ts         │
│    /api/dl/:token → dl.ts               │
│    /admin      → admin.ts               │
│                                         │
│  src/lib/downloader.ts                  │
│    1. calls Python sidecar (primary)    │
│    2. ytdlp-nodejs (last resort)        │
└──────────────┬──────────────────────────┘
               │  HTTP (port 8001, internal only)
               ▼
┌─────────────────────────────────────────┐
│  Python Flask sidecar                   │
│  downloader_service.py (Gunicorn x4)    │
│                                         │
│  Fallback chain:                        │
│    1. yt-dlp  tv_embedded  (31 fmts)    │
│    2. yt-dlp  android      (5 fmts)     │
│    3. pytubefix + PO token              │
│    4. pytubefix (bare)                  │
│    5. yt-dlp  web + PO token            │
│    6. yt-dlp  bare                      │
└──────────────┬──────────────────────────┘
               │
               ▼
       YouTube CDN (stream URLs)
               │
               ▼  /api/dl/:token
       Proxy stream  OR  FFmpeg merge → MP4
```

---

## Stack

| Layer | Tech | Notes |
|-------|------|-------|
| API server | Node.js 20, TypeScript 5, Express | Compiled by esbuild → `dist/index.mjs` |
| Python sidecar | Python 3.11, Flask, Gunicorn | 4 workers, 90 s timeout, port 8001 |
| Download engine | `pytubefix` + `yt-dlp` binary | Binary at `bin/yt-dlp` v2026.06.09 |
| PO token | `youtube-po-token-generator` (npm, global) | Installed globally; sidecar spawns it |
| A/V merge | `ffmpeg` | System ffmpeg; semaphore caps at 6 concurrent |
| Search | `yt-search` npm | Resolves titles to video IDs |
| Node.js fallback | `ytdlp-nodejs` | Only used if Python sidecar is down |
| Cache | `TtlCache` (in-memory SWR) | 5 min fresh, 20 min stale-while-revalidate |
| Counter | MongoDB optional | Falls back to in-memory if `MONGODB_URI` unset |
| Startup | `bash start.sh` | Launches sidecar, health-gates, starts Node |

---

## Key Files

| File | What it does — update this row when you change the file |
|------|---------------------------------------------------------|
| `start.sh` | Launches Gunicorn sidecar → waits for healthz → starts Node |
| `downloader_service.py` | Python sidecar — full 6-step fallback chain |
| `src/lib/downloader.ts` | Node orchestrator — calls sidecar, falls back to ytdlp-nodejs |
| `src/lib/ffmpeg-semaphore.ts` | Global FFmpeg concurrency cap (default 6) |
| `src/routes/download.ts` | `/api/v1/q` — full metadata + links |
| `src/routes/download-v2.ts` | `/api/v2/q` — fast title + links |
| `src/routes/download-v3.ts` | `/api/v3/q` — search only, no download |
| `src/routes/dl.ts` | `/api/dl/:token` — resolves token → proxy or merge |
| `src/routes/home.ts` | Server-rendered landing page (cinematic intro) |
| `src/routes/admin.ts` | Admin panel HTML |
| `src/routes/admin-api.ts` | Admin SSE stream + controls |
| `src/lib/url-store.ts` | Short-lived signed tokens for proxy/merge URLs |
| `src/lib/cache.ts` | SWR TtlCache implementation |
| `src/lib/dedup.ts` | In-flight promise deduplication + withTimeout |
| `src/lib/counter.ts` | MongoDB-backed API call counter |
| `build.mjs` | esbuild config — externals list must be kept accurate |
| `bin/yt-dlp` | yt-dlp binary v2026.06.09 — do not replace without testing |
| `requirements.txt` | Python deps — flask, gunicorn, pytubefix |
| `package.json` | Node deps — `npm install --legacy-peer-deps` always |

---

## API Endpoints Reference

| Endpoint | Query format | Returns |
|----------|-------------|---------|
| `GET /api/v1/q?=VALUE` | URL or title | Full metadata + 1080p/720p/480p/360p/mp3 links |
| `GET /api/v2/q?=VALUE` | URL or title | title + mp4 + mp3 + qualities |
| `GET /api/v3/q?=VALUE&?=N` | Search title (no URLs) + optional limit 1-20 | Ranked search results |
| `GET /api/dl/:token` | — | Proxy stream or FFmpeg-merged MP4 |
| `GET /api/healthz` | — | `{ status: "ok", version }` |
| `GET /api/uptime` | — | Uptime seconds + version |
| `GET /api/stats` | — | SSE stream of API counters |
| `GET /admin` | — | Admin dashboard |

**Critical:** query param key is empty string — `?=VALUE` not `?url=VALUE` or `?q=VALUE`.

---

## Environment Variables

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `PORT` | No | `5000` | Node.js listen port |
| `PY_PORT` | No | `8001` | Python sidecar port (internal) |
| `NODE_ENV` | No | — | Set `production` for 24 h auto-restart |
| `MONGODB_URI` | No | — | MongoDB connection string |
| `API_TOKEN` | No | — | Bearer token to lock down `/api/*` |
| `MAX_FFMPEG_CONCURRENT` | No | `6` | FFmpeg concurrency cap |
| `SESSION_SECRET` | No | — | Express session secret |
| `ADMIN_PASSWORD` | No | — | Admin panel password |

---

## Development Workflow

```bash
# Node deps — always use --legacy-peer-deps
npm install --legacy-peer-deps

# Python deps
pip install -r requirements.txt

# Build TypeScript → dist/
npm run build

# Start both services
bash start.sh
```

After **any** change to `src/`:
```bash
npm run build   # recompile
# then restart the workflow in Replit
```

After changes to `downloader_service.py`: restart the workflow (Gunicorn reloads automatically on SIGTERM).

---

## Render.com Deployment

| Setting | Value |
|---------|-------|
| Language | Node |
| Build command | `npm install --legacy-peer-deps && pip install -r requirements.txt && npm run build` |
| Start command | `bash start.sh` |
| Health check path | `/api/healthz` |
| Minimum instance | Starter ($7/mo) — FFmpeg needs ≥ 512 MB RAM |

Environment variables to set on Render:
- `NODE_ENV=production`
- `PORT=5000`
- `MONGODB_URI=mongodb+srv://...` (optional)
- `API_TOKEN=...` (optional)
- `MAX_FFMPEG_CONCURRENT=4` (lower on Starter)

---

## Known Constraints & Gotchas

| # | Constraint | Why it matters |
|---|-----------|----------------|
| 1 | `npm install` requires `--legacy-peer-deps` | esbuild-plugin-pino has a peer dep conflict — omitting this flag causes install failure |
| 2 | `youtube-dl-exec` npm package must NOT be used | Was added by mistake (wrong reference repo: Dr-Drake). Removed June 2026. |
| 3 | `mweb` and `ios` yt-dlp clients are broken | They return only combined streams; the default `bestvideo+bestaudio` selector fails with "format not available" on yt-dlp ≥ 2026 |
| 4 | `tv_embedded` is the best yt-dlp client | Returns 31 formats, strong bypass, no PO token needed — always try this first |
| 5 | `bin/yt-dlp` is the canonical binary | Always use this path. System `yt-dlp` may differ. Current version: v2026.06.09 |
| 6 | Python sidecar uses gunicorn, NOT Flask dev server | Dev server is single-threaded; gunicorn 4 workers handles concurrent requests |
| 7 | `downloader_service.py` uses `warnings.filterwarnings("ignore")` | pytubefix v10.x deprecated `use_po_token` and `po_token_verifier` — suppress to avoid log spam |
| 8 | `build.mjs` externals must list `ytdlp-nodejs` | It uses native `.node` bindings; bundling it breaks esbuild |
| 9 | The API query param is an empty-string key `?=VALUE` | This is intentional design from WangWengPlayz — do not change it |
| 10 | `dedup()` + `withTimeout()` wrap all async calls | This prevents thundering herd and enforces per-engine timeouts |

---

## Changelog (most recent first)

| Date | Change |
|------|--------|
| 2026-06-24 | Removed `youtube-dl-exec` (Dr-Drake pattern). Node.js layer is now: Python sidecar → ytdlp-nodejs only. |
| 2026-06-24 | Created `replit.md` as living agent document. |
| 2026-06-24 | Python sidecar fallback chain reordered: `tv_embedded` first (31 fmts), then `android`, then pytubefix+PO, etc. |
| 2026-06-24 | Added `src/lib/ffmpeg-semaphore.ts` — max 6 concurrent FFmpeg processes. |
| 2026-06-24 | Python sidecar switched from Flask dev server to Gunicorn 4 workers in `start.sh`. |
| 2026-06-24 | Project migrated to Replit; workflow configured as `bash start.sh`. |

---

## User Preferences

- Always use `--legacy-peer-deps` for npm installs
- Never replace `bin/yt-dlp` without testing `tv_embedded` client still works
- Never re-add `youtube-dl-exec` or Dr-Drake patterns
- Python sidecar owns all download logic — Node.js just orchestrates
- Keep this file updated on every task — include `[replit.md updated]` in your reply
