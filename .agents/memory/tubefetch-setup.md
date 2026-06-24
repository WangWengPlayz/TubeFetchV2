---
name: TubeFetch setup
description: How the combined project is structured and started
---

Main app is TubeFetch (Node.js/TypeScript Express) from WangWengPlayz/TubeFetch_beta.
- Source in `src/`, built to `dist/` via `node build.mjs` (esbuild, no obfuscation)
- Workflow command: `npm run dev` (builds then starts on PORT=5000)
- yt-dlp binary at `bin/yt-dlp` (39MB, bundled from TubeFetch)
- Python Flask `app.py` kept as a secondary pytubefix/PO-token downloader on port 5000 only when Node is not running
- No MONGODB_URI = counts are in-memory only (graceful fallback)
- Version: 1.4.0 (changelog entry added in src/routes/home.ts)
- build.mjs: obfuscation step removed (not needed for Replit dev)
- health.ts: removed @workspace/api-zod import, inlined simple response
- index.ts: PORT defaults to "5000" if env var not set

**Why:** TubeFetch has a polished frontend (cinematic intro, full API docs, admin panel) and uses yt-dlp as the robust downloader engine.

**How to apply:** Any future server changes go in `src/`, then run `npm run dev` (rebuilds automatically).
