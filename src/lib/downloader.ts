import { createRequire } from "module";
import { fileURLToPath } from "url";
import { dirname, resolve } from "path";
import { withTimeout } from "./dedup";
import { storeUrl } from "./url-store";

const _require = createRequire(import.meta.url);

interface YtFormat {
  url?: string;
  ext?: string;
  vcodec?: string;
  acodec?: string;
  format_note?: string;
  height?: number;
  tbr?: number;
  abr?: number;
}

interface YtMetadata {
  title?: string;
  thumbnail?: string;
  duration?: number;
  formats?: YtFormat[];
}

interface YtDlpInstance {
  getInfoAsync(url: string): Promise<YtMetadata>;
}

interface YtDlpConstructor {
  new (options?: { binaryPath?: string }): YtDlpInstance;
}

const QUALITIES = ["1080p", "720p", "480p", "360p"] as const;
type QualityKey = (typeof QUALITIES)[number];
export type QualityMap = Partial<Record<QualityKey | "mp3", string>>;

export interface StreamInfo {
  quality: string;
  ext: string;
  has_video: boolean;
  has_audio: boolean;
  is_combined: boolean;
  url: string;
}

export interface DownloadLinks {
  mp4: string | null;
  mp3: string | null;
  thumbnail: string | null;
  title: string | null;
  duration_seconds: number | null;
  qualities: QualityMap;
  /** Preview-safe URL — a combined (video+audio) proxy stream, suitable for
   *  an HTML5 <video> element. Null when no combined stream is available. */
  preview_url: string | null;
  streams: StreamInfo[];
  server: 1;
}

// ── Paths ──────────────────────────────────────────────────────────────────────
const _distDir = dirname(fileURLToPath(import.meta.url));
const YTDLP_BIN = resolve(_distDir, "..", "bin", "yt-dlp");

// ── Python downloader sidecar ─────────────────────────────────────────────────
const PY_PORT = process.env.PY_PORT ?? "8001";
const PY_BASE = `http://127.0.0.1:${PY_PORT}`;

async function fetchFromPython(youtubeUrl: string): Promise<YtMetadata | null> {
  try {
    const resp = await fetch(
      `${PY_BASE}/api/py/info?url=${encodeURIComponent(youtubeUrl)}`,
      { signal: AbortSignal.timeout(50_000) },
    );
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      ok: boolean;
      title?: string;
      thumbnail?: string;
      duration?: number;
      formats?: YtFormat[];
    };
    if (!data.ok || !data.formats?.length) return null;
    return {
      title: data.title,
      thumbnail: data.thumbnail,
      duration: data.duration,
      formats: data.formats,
    };
  } catch {
    return null;
  }
}

// ── youtube-dl-exec with mweb/tv_embedded client (bot-detection bypass) ───────
// Uses our existing yt-dlp binary via youtube-dl-exec's create() API.
// player_client=mweb and tv_embedded bypass YouTube bot detection because:
//   • Mobile/TV clients receive far less bot-detection scrutiny than desktop web
//   • No PO token required — these clients don't trigger the token challenge
//   • Streams returned are the same CDN URLs, just with a different auth path
let _ytdlExec: ((url: string, opts: Record<string, unknown>) => Promise<unknown>) | null = null;

function getYtdlExec() {
  if (!_ytdlExec) {
    const { create } = _require("youtube-dl-exec") as {
      create: (bin: string) => (url: string, opts: Record<string, unknown>) => Promise<unknown>;
    };
    _ytdlExec = create(YTDLP_BIN);
  }
  return _ytdlExec;
}

async function fetchWithClient(youtubeUrl: string, playerClient: "android" | "tv_embedded"): Promise<YtMetadata | null> {
  try {
    const exec = getYtdlExec();
    const data = (await exec(youtubeUrl, {
      dumpSingleJson: true,
      noPlaylist: true,
      quiet: true,
      noWarnings: true,
      extractorArgs: `youtube:player_client=${playerClient}`,
    })) as YtMetadata & { formats?: YtFormat[] };

    if (!data?.formats?.length) return null;
    return {
      title: data.title,
      thumbnail: data.thumbnail,
      duration: data.duration,
      formats: data.formats,
    };
  } catch {
    return null;
  }
}

// ── ytdlp-nodejs last-resort fallback ─────────────────────────────────────────
let _ytDlp: YtDlpInstance | null = null;
function getYtDlp(): YtDlpInstance {
  if (!_ytDlp) {
    const { YtDlp } = _require("ytdlp-nodejs") as { YtDlp: YtDlpConstructor };
    _ytDlp = new YtDlp({ binaryPath: YTDLP_BIN });
  }
  return _ytDlp;
}

// ── Quality helpers ───────────────────────────────────────────────────────────
const QUALITY_HEIGHTS: Record<QualityKey, number> = {
  "1080p": 1080,
  "720p": 720,
  "480p": 480,
  "360p": 360,
};

function proxyUrl(
  baseUrl: string,
  rawUrl: string,
  ext: string,
  title: string | null,
): string {
  const token = storeUrl({ type: "proxy", url: rawUrl, ext, title });
  return `${baseUrl}/api/dl/${token}`;
}

function mergeUrl(
  baseUrl: string,
  videoRaw: string,
  audioRaw: string,
  title: string | null,
  durationSeconds: number | null,
): string {
  const token = storeUrl({
    type: "merge",
    v: videoRaw,
    a: audioRaw,
    title,
    dur: durationSeconds != null && durationSeconds > 0 ? Math.ceil(durationSeconds) : null,
  });
  return `${baseUrl}/api/dl/${token}`;
}

// ── Main export ───────────────────────────────────────────────────────────────
export async function fetchDownloadLinks(
  youtubeUrl: string,
  baseUrl: string,
): Promise<DownloadLinks> {
  try {
    // 1. Primary: Python sidecar
    //    Internal chain: pytubefix+PO → yt-dlp mweb → yt-dlp tv_embedded
    //                  → pytubefix bare → yt-dlp web+PO → yt-dlp bare
    let metadata: YtMetadata | null = await withTimeout(
      fetchFromPython(youtubeUrl),
      55_000,
      "python-downloader",
    ).catch(() => null);

    // 2. youtube-dl-exec + mweb client
    //    Mobile web client bypasses bot detection without a PO token.
    //    Uses our existing yt-dlp binary via the youtube-dl-exec create() API.
    if (!metadata?.formats?.length) {
      metadata = await withTimeout(
        fetchWithClient(youtubeUrl, "mweb"),
        30_000,
        "ytdlp-mweb",
      ).catch(() => null);
    }

    // 3. youtube-dl-exec + tv_embedded client (second clean bypass)
    if (!metadata?.formats?.length) {
      metadata = await withTimeout(
        fetchWithClient(youtubeUrl, "tv_embedded"),
        30_000,
        "ytdlp-tv_embedded",
      ).catch(() => null);
    }

    // 4. ytdlp-nodejs — plain binary call, absolute last resort
    if (!metadata?.formats?.length) {
      const ytDlp = getYtDlp();
      metadata = await withTimeout(
        ytDlp.getInfoAsync(youtubeUrl),
        30_000,
        "ytdlp-getInfo",
      ).catch(() => null);
    }

    if (!metadata) throw new Error("All download engines failed");

    const title = metadata.title ?? null;
    const durationSeconds = metadata.duration ?? null;

    const formats: YtFormat[] = (metadata.formats ?? []).filter(
      (f) => f.url && f.url.length > 0,
    );

    // ── Best audio-only stream ────────────────────────────────────────────────
    const audioOnly = formats.filter(
      (f) => f.acodec !== "none" && (f.vcodec === "none" || !f.vcodec),
    );
    const bestAudio =
      audioOnly.find((f) => f.ext === "m4a") ??
      [...audioOnly].sort((a, b) => (b.abr ?? b.tbr ?? 0) - (a.abr ?? a.tbr ?? 0))[0] ??
      null;

    const qualities: QualityMap = {};
    const combinedFlags: Partial<Record<QualityKey | "mp3", boolean>> = {};

    for (const qualityLabel of QUALITIES) {
      const targetHeight = QUALITY_HEIGHTS[qualityLabel];

      // Combined stream (video + audio together)
      const combined =
        formats.find(
          (f) =>
            f.vcodec !== "none" &&
            f.acodec !== "none" &&
            f.height === targetHeight &&
            f.ext === "mp4",
        ) ??
        formats.find(
          (f) =>
            f.vcodec !== "none" &&
            f.acodec !== "none" &&
            (f.format_note === qualityLabel || f.height === targetHeight),
        );

      if (combined?.url) {
        qualities[qualityLabel] = proxyUrl(baseUrl, combined.url, combined.ext ?? "mp4", title);
        combinedFlags[qualityLabel] = true;
        continue;
      }

      // Video-only + merge with best audio
      const videoOnly =
        formats.find(
          (f) =>
            f.vcodec !== "none" &&
            (f.acodec === "none" || !f.acodec) &&
            f.height === targetHeight &&
            f.ext === "mp4",
        ) ??
        formats.find(
          (f) =>
            f.vcodec !== "none" &&
            (f.acodec === "none" || !f.acodec) &&
            (f.format_note === qualityLabel || f.height === targetHeight),
        );

      if (videoOnly?.url && bestAudio?.url) {
        qualities[qualityLabel] = mergeUrl(
          baseUrl,
          videoOnly.url,
          bestAudio.url,
          title,
          durationSeconds,
        );
        combinedFlags[qualityLabel] = false;
      }
    }

    // ── MP3 ───────────────────────────────────────────────────────────────────
    if (bestAudio?.url) {
      qualities["mp3"] = proxyUrl(baseUrl, bestAudio.url, bestAudio.ext ?? "m4a", title);
      combinedFlags["mp3"] = true;
    }

    // ── Best mp4 / mp3 ────────────────────────────────────────────────────────
    const bestMp4 =
      qualities["1080p"] ?? qualities["720p"] ?? qualities["480p"] ?? qualities["360p"] ?? null;
    const bestMp3 = qualities["mp3"] ?? null;

    // ── Preview URL (combined stream, lowest quality for speed) ───────────────
    const previewUrl =
      (combinedFlags["360p"] ? qualities["360p"] : null) ??
      (combinedFlags["480p"] ? qualities["480p"] : null) ??
      (combinedFlags["720p"] ? qualities["720p"] : null) ??
      (combinedFlags["1080p"] ? qualities["1080p"] : null) ??
      null;

    // ── Streams array ─────────────────────────────────────────────────────────
    const streams: StreamInfo[] = [];
    for (const q of QUALITIES) {
      if (qualities[q]) {
        streams.push({
          quality: q,
          ext: "mp4",
          has_video: true,
          has_audio: combinedFlags[q] ?? false,
          is_combined: combinedFlags[q] ?? false,
          url: qualities[q]!,
        });
      }
    }
    if (qualities["mp3"]) {
      streams.push({
        quality: "audio",
        ext: bestAudio?.ext ?? "m4a",
        has_video: false,
        has_audio: true,
        is_combined: true,
        url: qualities["mp3"]!,
      });
    }

    return {
      mp4: bestMp4,
      mp3: bestMp3,
      thumbnail: metadata.thumbnail ?? null,
      title,
      duration_seconds: durationSeconds,
      qualities,
      preview_url: previewUrl,
      streams,
      server: 1,
    };
  } catch {
    return {
      mp4: null,
      mp3: null,
      thumbnail: null,
      title: null,
      duration_seconds: null,
      qualities: {},
      preview_url: null,
      streams: [],
      server: 1,
    };
  }
}
