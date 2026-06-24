import os
import subprocess
import json
import warnings
warnings.filterwarnings("ignore", category=DeprecationWarning)
from flask import Flask, render_template, request, jsonify, send_file
from pytubefix import YouTube
from pytubefix.cli import on_progress

app = Flask(__name__)

DOWNLOAD_DIR = os.path.join(os.path.dirname(__file__), "downloads")
os.makedirs(DOWNLOAD_DIR, exist_ok=True)


def po_token_verifier():
    """Callback for pytubefix po_token_verifier — runs the generator and returns (visitor_data, po_token)."""
    try:
        result = subprocess.run(
            ["youtube-po-token-generator"],
            capture_output=True, text=True, timeout=30
        )
        output = (result.stdout or "").strip()
        data = json.loads(output)
        return data.get("visitorData", ""), data.get("poToken", "")
    except Exception:
        return "", ""


def build_yt(url, use_po_token=False):
    if use_po_token:
        return YouTube(url, po_token_verifier=po_token_verifier)
    return YouTube(url)


@app.route("/")
def index():
    return render_template("index.html")


@app.route("/api/info", methods=["POST"])
def get_info():
    data = request.get_json()
    url = data.get("url", "").strip()
    use_po = data.get("use_po_token", False)

    if not url:
        return jsonify({"error": "No URL provided"}), 400

    try:
        yt = build_yt(url, use_po)

        streams = []
        for i, s in enumerate(yt.streams):
            streams.append({
                "index": i,
                "itag": s.itag,
                "mime_type": s.mime_type,
                "resolution": getattr(s, "resolution", None),
                "abr": getattr(s, "abr", None),
                "fps": getattr(s, "fps", None),
                "type": (
                    "video+audio" if s.includes_audio_track and s.includes_video_track
                    else ("video" if s.includes_video_track else "audio")
                ),
                "filesize": s.filesize_approx,
                "codecs": s.codecs,
            })

        return jsonify({
            "title": yt.title,
            "author": yt.author,
            "length": yt.length,
            "thumbnail": yt.thumbnail_url,
            "streams": streams,
        })
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@app.route("/api/download", methods=["POST"])
def download_stream():
    data = request.get_json()
    url = data.get("url", "").strip()
    stream_index = data.get("stream_index")
    use_po = data.get("use_po_token", False)

    if not url or stream_index is None:
        return jsonify({"error": "Missing url or stream_index"}), 400

    try:
        yt = build_yt(url, use_po)
        stream = yt.streams[stream_index]
        filepath = stream.download(output_path=DOWNLOAD_DIR)
        filename = os.path.basename(filepath)
        return jsonify({"success": True, "filename": filename})
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@app.route("/api/merge", methods=["POST"])
def merge_streams():
    data = request.get_json()
    video_file = data.get("video_file", "")
    audio_file = data.get("audio_file", "")
    output_name = data.get("output_name", "output.mp4")

    video_path = os.path.join(DOWNLOAD_DIR, video_file)
    audio_path = os.path.join(DOWNLOAD_DIR, audio_file)
    output_path = os.path.join(DOWNLOAD_DIR, output_name)

    for p in [video_path, audio_path]:
        if not os.path.exists(p):
            return jsonify({"error": f"File not found: {os.path.basename(p)}"}), 400

    try:
        result = subprocess.run(
            ["ffmpeg", "-y", "-i", video_path, "-i", audio_path,
             "-c:v", "copy", "-c:a", "aac", output_path],
            capture_output=True, text=True, timeout=300
        )
        if result.returncode != 0:
            return jsonify({"error": result.stderr[-500:]}), 500
        return jsonify({"success": True, "filename": output_name})
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@app.route("/api/files", methods=["GET"])
def list_files():
    files = []
    for f in os.listdir(DOWNLOAD_DIR):
        fp = os.path.join(DOWNLOAD_DIR, f)
        files.append({"name": f, "size": os.path.getsize(fp)})
    return jsonify(files)


@app.route("/api/files/<filename>", methods=["GET"])
def download_file(filename):
    filepath = os.path.join(DOWNLOAD_DIR, filename)
    if not os.path.exists(filepath):
        return jsonify({"error": "File not found"}), 404
    return send_file(filepath, as_attachment=True)


@app.route("/api/files/<filename>", methods=["DELETE"])
def delete_file(filename):
    filepath = os.path.join(DOWNLOAD_DIR, filename)
    if os.path.exists(filepath):
        os.remove(filepath)
    return jsonify({"success": True})


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5000, debug=True)
