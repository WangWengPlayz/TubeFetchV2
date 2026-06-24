"""
Internal Python downloader microservice — port 8001 (never exposed publicly).

Call chain for each request:
  1. pytubefix + cached PO token  (best bot-detection bypass)
  2. yt-dlp  player_client=mweb   (mobile web — no PO token, low bot-detection)
  3. yt-dlp  player_client=tv_embedded (TV client — another clean bypass)
  4. pytubefix without PO token   (faster, works for non-restricted videos)
  5. yt-dlp  player_client=web + PO token (explicit token injection)
  6. yt-dlp bare                  (last resort)

The Node.js TubeFetch server calls /api/py/info and gets back stream metadata
in the same JSON shape that yt-dlp --dump-json returns, so the existing
quality-selection and proxy/merge logic in downloader.ts works unchanged.
"""

import os
import subprocess
import json
import time
import warnings
import logging

warnings.filterwarnings("ignore", category=DeprecationWarning)

from flask import Flask, request, jsonify

try:
    from pytubefix import YouTube
    PYTUBEFIX_OK = True
except ImportError:
    PYTUBEFIX_OK = False

app = Flask(__name__)
logging.basicConfig(level=logging.INFO, format="[PyDL] %(levelname)s %(message)s")
log = logging.getLogger(__name__)

# Silence pytubefix's own deprecation messages that come through logging
for _noisy in ("pytubefix", "pytube"):
    logging.getLogger(_noisy).setLevel(logging.ERROR)

# ── Paths ──────────────────────────────────────────────────────────────────────
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
YTDLP_BIN = os.path.join(BASE_DIR, "bin", "yt-dlp")
if not os.path.isfile(YTDLP_BIN):
    YTDLP_BIN = "yt-dlp"   # fall back to system yt-dlp

# ── PO token cache (1-hour TTL) ────────────────────────────────────────────────
_po_cache: dict = {"visitor_data": "", "po_token": "", "ts": 0.0}
PO_TOKEN_TTL = 3600


def _refresh_po_token() -> tuple[str, str]:
    """Run youtube-po-token-generator and update the in-process cache."""
    try:
        result = subprocess.run(
            ["youtube-po-token-generator"],
            capture_output=True, text=True, timeout=60
        )
        raw = (result.stdout or "").strip()
        data = json.loads(raw)
        vd = data.get("visitorData", "")
        pt = data.get("poToken", "")
        if vd and pt:
            _po_cache.update({"visitor_data": vd, "po_token": pt, "ts": time.time()})
            log.info("PO token refreshed OK")
        return vd, pt
    except Exception as exc:
        log.warning("PO token refresh failed: %s", exc)
        return "", ""


def get_po_token() -> tuple[str, str]:
    """Return cached PO token, regenerating if stale."""
    if time.time() - _po_cache["ts"] < PO_TOKEN_TTL and _po_cache["po_token"]:
        return _po_cache["visitor_data"], _po_cache["po_token"]
    return _refresh_po_token()


def _po_verifier_callback():
    """po_token_verifier callback for pytubefix — returns (visitor_data, po_token)."""
    return get_po_token()


# ── Stream → yt-dlp format ────────────────────────────────────────────────────
def _stream_to_fmt(stream) -> dict | None:
    """Map a pytubefix Stream to the yt-dlp format dict shape."""
    try:
        url = stream.url
        if not url:
            return None

        ext = "mp4"
        mt = getattr(stream, "mime_type", "") or ""
        if "webm" in mt:
            ext = "webm"

        height: int | None = None
        res = getattr(stream, "resolution", None)
        if res:
            try:
                height = int(res.replace("p", ""))
            except ValueError:
                pass

        abr: int | None = None
        abr_str = getattr(stream, "abr", None)
        if abr_str:
            try:
                abr = int(str(abr_str).replace("kbps", "").strip())
            except ValueError:
                pass

        has_video = bool(getattr(stream, "includes_video_track", False))
        has_audio = bool(getattr(stream, "includes_audio_track", False))

        return {
            "url": url,
            "ext": ext,
            "height": height,
            "vcodec": "avc1" if has_video else "none",
            "acodec": "mp4a" if has_audio else "none",
            "tbr": None,
            "abr": abr,
            "format_note": res or (f"{abr}kbps" if abr else "audio"),
        }
    except Exception:
        return None


def _fetch_pytubefix(url: str, use_po: bool) -> dict | None:
    """Try pytubefix and return normalised metadata, or None on failure."""
    if not PYTUBEFIX_OK:
        return None
    try:
        if use_po:
            yt = YouTube(url, po_token_verifier=_po_verifier_callback)
        else:
            yt = YouTube(url)

        title = yt.title
        thumbnail = yt.thumbnail_url
        duration = yt.length
        streams = yt.streams

        formats = [f for f in (_stream_to_fmt(s) for s in streams) if f]
        if not formats:
            return None

        log.info("pytubefix OK: %s (%s formats)", title, len(formats))
        return {
            "title": title,
            "thumbnail": thumbnail,
            "duration": duration,
            "formats": formats,
            "_source": "pytubefix+po" if use_po else "pytubefix",
        }
    except Exception as exc:
        log.warning("pytubefix %s failed: %s", "with PO" if use_po else "no PO", exc)
        return None


def _fetch_ytdlp(url: str, player_client: str = "", visitor_data: str = "", po_token: str = "") -> dict | None:
    """
    Run yt-dlp with a specific player client and optional PO token.

    player_client options:
      "mweb"        — mobile web, bypasses bot detection without a PO token
      "tv_embedded" — TV embedded player, another clean bypass
      "web"         — desktop web (use with PO token for best results)
      ""            — let yt-dlp pick its default
    """
    cmd = [YTDLP_BIN, "--dump-json", "--no-playlist", "--quiet", "--no-warnings"]

    if player_client:
        extractor_args = f"youtube:player_client={player_client}"
        # Only inject PO token args when explicitly using the web client
        if player_client == "web" and visitor_data and po_token:
            extractor_args += f";po_token=web+{po_token};visitor_data={visitor_data}"
        cmd.extend(["--extractor-args", extractor_args])
    elif visitor_data and po_token:
        # Legacy: no client specified but PO token provided
        cmd.extend([
            "--extractor-args",
            f"youtube:player_client=web;po_token=web+{po_token};visitor_data={visitor_data}",
        ])

    cmd.append(url)

    source_label = player_client if player_client else "default"
    if po_token and player_client == "web":
        source_label += "+po"

    try:
        result = subprocess.run(cmd, capture_output=True, text=True, timeout=60)
        if result.returncode != 0:
            log.warning("yt-dlp [%s] exited %d: %s", source_label, result.returncode, result.stderr[:200])
            return None
        data = json.loads(result.stdout.strip())
        log.info("yt-dlp [%s] OK: %s (%s formats)", source_label, data.get("title"), len(data.get("formats", [])))
        data["_source"] = f"ytdlp_{source_label}"
        return data
    except Exception as exc:
        log.warning("yt-dlp [%s] failed: %s", source_label, exc)
        return None


# ── Routes ─────────────────────────────────────────────────────────────────────
@app.route("/api/py/info")
def py_info():
    """
    GET /api/py/info?url=<youtube_url>
    Returns stream metadata in yt-dlp dump-json shape.
    """
    url = request.args.get("url", "").strip()
    if not url:
        return jsonify({"ok": False, "error": "Missing url"}), 400

    # 1. yt-dlp tv_embedded client — 31 formats, strong bot bypass, no PO token needed
    meta = _fetch_ytdlp(url, player_client="tv_embedded")

    # 2. yt-dlp android client — 5 formats, reliable bypass, no PO token needed
    if not meta:
        meta = _fetch_ytdlp(url, player_client="android")

    # 3. pytubefix + PO token
    if not meta:
        meta = _fetch_pytubefix(url, use_po=True)

    # 4. pytubefix without PO token
    if not meta:
        meta = _fetch_pytubefix(url, use_po=False)

    # 5. yt-dlp web client + PO token
    if not meta:
        vd, pt = get_po_token()
        meta = _fetch_ytdlp(url, player_client="web", visitor_data=vd, po_token=pt)

    # 6. yt-dlp bare (absolute last resort)
    if not meta:
        meta = _fetch_ytdlp(url)

    if not meta:
        return jsonify({"ok": False, "error": "All download methods failed"}), 500

    return jsonify({"ok": True, **meta})


@app.route("/api/py/healthz")
def healthz():
    return jsonify({
        "ok": True,
        "service": "python-downloader",
        "pytubefix": PYTUBEFIX_OK,
        "ytdlp_bin": os.path.isfile(YTDLP_BIN),
    })


if __name__ == "__main__":
    port = int(os.environ.get("PY_PORT", "8001"))
    log.info("Python downloader service starting on port %d", port)
    # Pre-warm PO token in background
    import threading
    threading.Thread(target=_refresh_po_token, daemon=True).start()
    app.run(host="127.0.0.1", port=port, debug=False, threaded=True)
