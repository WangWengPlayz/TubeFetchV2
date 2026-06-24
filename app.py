import os
import subprocess
import threading
import json
import re
from flask import Flask, render_template, request, jsonify, send_file
from pytubefix import YouTube
from pytubefix.cli import on_progress

app = Flask(__name__)

DOWNLOAD_DIR = os.path.join(os.path.dirname(__file__), "downloads")
os.makedirs(DOWNLOAD_DIR, exist_ok=True)

def generate_po_token():
    try:
        result = subprocess.run(
            ["youtube-po-token-generator"],
            capture_output=True, text=True, timeout=30
        )
        output = result.stdout + result.stderr
        visitor_data = ""
        po_token = ""
        for line in output.splitlines():
            if "visitorData" in line or "visitor_data" in line:
                match = re.search(r'["\']?([\w%+-]{20,})["\']?', line.split(":")[-1])
                if match:
                    visitor_data = match.group(1)
            if "poToken" in line or "po_token" in line:
                match = re.search(r'["\']?([\w%+-]{20,})["\']?', line.split(":")[-1])
                if match:
                    po_token = match.group(1)
        try:
            data = json.loads(output)
            visitor_data = data.get("visitorData", visitor_data)
            po_token = data.get("poToken", po_token)
        except Exception:
            pass
        return visitor_data, po_token, output
    except Exception as e:
        return "", "", str(e)


@app.route("/")
def index():
    return render_template("index.html")


@app.route("/api/info", methods=["POST"])
def get_info():
    data = request.get_json()
    url = data.get("url", "").strip()
    use_po_token = data.get("use_po_token", False)

    if not url:
        return jsonify({"error": "No URL provided"}), 400

    try:
        if use_po_token:
            visitor_data, po_token, raw = generate_po_token()
            yt = YouTube(url, use_po_token=True)
        else:
            yt = YouTube(url, on_progress_callback=on_progress)

        streams = []
        for i, s in enumerate(yt.streams):
            streams.append({
                "index": i,
                "itag": s.itag,
                "mime_type": s.mime_type,
                "resolution": getattr(s, "resolution", None),
                "abr": getattr(s, "abr", None),
                "fps": getattr(s, "fps", None),
                "type": "video+audio" if s.includes_audio_track and s.includes_video_track
                        else ("video" if s.includes_video_track else "audio"),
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
    use_po_token = data.get("use_po_token", False)

    if not url or stream_index is None:
        return jsonify({"error": "Missing url or stream_index"}), 400

    try:
        if use_po_token:
            yt = YouTube(url, use_po_token=True)
        else:
            yt = YouTube(url)

        stream = yt.streams[stream_index]
        filepath = stream.download(output_path=DOWNLOAD_DIR)
        filename = os.path.basename(filepath)
        return jsonify({"success": True, "filename": filename, "path": filepath})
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
