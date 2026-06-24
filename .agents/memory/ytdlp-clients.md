---
name: yt-dlp working player clients
description: Which yt-dlp player_client values bypass YouTube bot detection on yt-dlp v2026.06.09 in this environment.
---

Tested on yt-dlp v2026.06.09 with `--dump-json --no-playlist --quiet --no-warnings`.

**Working (bot-detection bypass, no PO token needed):**
- `tv_embedded` → 31 formats (best — adaptive streams available)
- `android`     → 5 formats (reliable fallback)

**Broken (fail with "Requested format is not available"):**
- `mweb`         → only combined (progressive) streams; default `bestvideo+bestaudio` selector fails
- `ios`          → same issue as mweb
- `web_embedded` → same issue

**Why mweb/ios fail:** These clients return only progressive (combined) streams, so yt-dlp's default format selector `bestvideo+bestaudio` finds no match and errors out even with `--dump-json`. Adding `--format "b"` would fix the selector issue but returns only 1 format instead of the full `formats` array needed for quality selection.

**How to apply:** Always use `tv_embedded` as the first yt-dlp client attempt (no PO token), `android` as second. Do not use mweb, ios, or web_embedded.
