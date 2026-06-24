---
name: Project origins
description: TubeFetch is a deliberate combination of two specific repos — governs which patterns are allowed and which are banned.
---

This project is the combination of:

1. **Ali-Kazzazi/youtube_Po_Token_download_ffmpeg_merge_AV** — provides the download technique implemented in `downloader_service.py`:
   - `youtube-po-token-generator` (npm) generates PO tokens to bypass bot detection
   - `pytubefix` (Python) with `po_token_verifier` callback to authenticate and extract stream URLs
   - `ffmpeg` to merge separate video-only + audio-only streams into a single MP4

2. **WangWengPlayz/TubeFetch_beta** — provides the REST API shell: Node.js 20 + TypeScript + Express, three versioned endpoints (v1/v2/v3), proxy/merge routes, admin dashboard, rate limiting, SWR cache.

**Why:** The user explicitly stated these are the two source repos. Future work must stay consistent with this architecture.

**How to apply:**
- The Node.js layer (`src/lib/downloader.ts`) calls the Python sidecar as primary, then `ytdlp-nodejs` as last resort. Nothing else.
- Do NOT add `youtube-dl-exec` back — it was added by mistake (wrong reference repo: Dr-Drake/yt-download) and has been removed.
- The Python sidecar (`downloader_service.py`) owns all download logic and fallbacks.
- `replit.md` documents this combination and must be kept up to date.
