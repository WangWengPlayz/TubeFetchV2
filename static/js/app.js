let currentUrl = "";
let currentStreams = [];

function fmt(bytes) {
    if (!bytes) return "?";
    if (bytes > 1e9) return (bytes / 1e9).toFixed(1) + " GB";
    if (bytes > 1e6) return (bytes / 1e6).toFixed(1) + " MB";
    return (bytes / 1e3).toFixed(0) + " KB";
}

function fmtTime(s) {
    if (!s) return "?";
    const m = Math.floor(s / 60), sec = s % 60;
    return `${m}:${sec.toString().padStart(2, "0")}`;
}

function setStatus(id, msg, type) {
    const el = document.getElementById(id);
    el.textContent = msg;
    el.className = "status " + (type || "");
}

async function fetchInfo() {
    const url = document.getElementById("url-input").value.trim();
    const usePoToken = document.getElementById("use-po-token").checked;
    if (!url) return setStatus("fetch-status", "Please enter a YouTube URL.", "error");

    const btn = document.getElementById("fetch-btn");
    btn.disabled = true;
    setStatus("fetch-status", "Fetching video info...", "loading");
    document.getElementById("video-info").classList.add("hidden");
    document.getElementById("streams-section").classList.add("hidden");
    document.getElementById("merge-section").classList.add("hidden");

    try {
        const res = await fetch("/api/info", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ url, use_po_token: usePoToken })
        });
        const data = await res.json();

        if (data.error) {
            setStatus("fetch-status", "Error: " + data.error, "error");
            return;
        }

        currentUrl = url;
        currentStreams = data.streams;

        document.getElementById("thumbnail").src = data.thumbnail;
        document.getElementById("video-title").textContent = data.title;
        document.getElementById("video-author").textContent = "by " + data.author;
        document.getElementById("video-length").textContent = "Duration: " + fmtTime(data.length);

        document.getElementById("video-info").classList.remove("hidden");
        document.getElementById("streams-section").classList.remove("hidden");
        document.getElementById("merge-section").classList.remove("hidden");

        renderStreams(data.streams);
        setStatus("fetch-status", "Loaded: " + data.title, "success");
    } catch (e) {
        setStatus("fetch-status", "Request failed: " + e.message, "error");
    } finally {
        btn.disabled = false;
    }
}

function renderStreams(streams) {
    const videoEl = document.getElementById("video-streams");
    const audioEl = document.getElementById("audio-streams");
    const combinedEl = document.getElementById("combined-streams");
    videoEl.innerHTML = "";
    audioEl.innerHTML = "";
    combinedEl.innerHTML = "";

    streams.forEach((s, i) => {
        const label = s.type === "video" ? (s.resolution || "?") + " " + (s.fps ? s.fps + "fps" : "") :
                      s.type === "audio" ? (s.abr || "?") :
                      (s.resolution || "?") + " (av)";
        const size = fmt(s.filesize);
        const codec = (s.codecs || []).join(", ");

        const div = document.createElement("div");
        div.className = "stream-item";
        div.innerHTML = `
            <div class="stream-info">
                <strong>${label}</strong>
                <span>${s.mime_type} &bull; ${size} &bull; ${codec}</span>
            </div>
            <button class="small" onclick="downloadStream(${i})">Download</button>
        `;
        if (s.type === "video") videoEl.appendChild(div);
        else if (s.type === "audio") audioEl.appendChild(div);
        else combinedEl.appendChild(div);
    });

    if (!videoEl.children.length) videoEl.innerHTML = '<div class="empty-msg">None</div>';
    if (!audioEl.children.length) audioEl.innerHTML = '<div class="empty-msg">None</div>';
    if (!combinedEl.children.length) combinedEl.innerHTML = '<div class="empty-msg">None</div>';
}

async function downloadStream(index) {
    const usePoToken = document.getElementById("use-po-token").checked;
    const stream = currentStreams[index];
    setStatus("download-status", `Downloading stream ${index}...`, "loading");

    try {
        const res = await fetch("/api/download", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ url: currentUrl, stream_index: index, use_po_token: usePoToken })
        });
        const data = await res.json();
        if (data.error) {
            setStatus("download-status", "Error: " + data.error, "error");
        } else {
            setStatus("download-status", "Downloaded: " + data.filename, "success");
            loadFiles();
        }
    } catch (e) {
        setStatus("download-status", "Request failed: " + e.message, "error");
    }
}

async function mergeFiles() {
    const videoFile = document.getElementById("video-file").value.trim();
    const audioFile = document.getElementById("audio-file").value.trim();
    const outputFile = document.getElementById("output-file").value.trim() || "merged_output.mp4";

    if (!videoFile || !audioFile) {
        setStatus("merge-status", "Please enter both video and audio filenames.", "error");
        return;
    }

    setStatus("merge-status", "Merging with FFmpeg...", "loading");
    try {
        const res = await fetch("/api/merge", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ video_file: videoFile, audio_file: audioFile, output_name: outputFile })
        });
        const data = await res.json();
        if (data.error) {
            setStatus("merge-status", "Error: " + data.error, "error");
        } else {
            setStatus("merge-status", "Merged successfully: " + data.filename, "success");
            loadFiles();
        }
    } catch (e) {
        setStatus("merge-status", "Request failed: " + e.message, "error");
    }
}

async function loadFiles() {
    try {
        const res = await fetch("/api/files");
        const files = await res.json();
        const el = document.getElementById("files-list");
        if (!files.length) {
            el.innerHTML = '<div class="empty-msg">No files downloaded yet.</div>';
            return;
        }
        el.innerHTML = "";
        files.forEach(f => {
            const div = document.createElement("div");
            div.className = "file-item";
            div.innerHTML = `
                <span>${f.name}</span>
                <span class="size">${fmt(f.size)}</span>
                <div class="file-actions">
                    <button class="small" onclick="window.location='/api/files/${encodeURIComponent(f.name)}'">Download</button>
                    <button class="small secondary" onclick="deleteFile('${f.name}', this)">Delete</button>
                </div>
            `;
            el.appendChild(div);
        });
    } catch (e) {
        document.getElementById("files-list").innerHTML = '<div class="empty-msg">Could not load files.</div>';
    }
}

async function deleteFile(name, btn) {
    btn.disabled = true;
    await fetch("/api/files/" + encodeURIComponent(name), { method: "DELETE" });
    loadFiles();
}

document.getElementById("url-input").addEventListener("keydown", e => {
    if (e.key === "Enter") fetchInfo();
});

loadFiles();
