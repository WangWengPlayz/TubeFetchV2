/**
 * Global FFmpeg concurrency limiter.
 *
 * Each /api/merge or /api/dl (merge type) request spawns an ffmpeg child
 * process that fetches two YouTube CDN streams and muxes them. Without a cap,
 * a burst of simultaneous merge requests will spawn dozens of processes and
 * exhaust CPU, RAM, and network bandwidth, taking down the server.
 *
 * Strategy: simple counter + 503 back-pressure.
 * When MAX_CONCURRENT slots are busy the new request gets a 503 immediately
 * with a Retry-After header. This is safe and transparent — callers can retry.
 */

const MAX_CONCURRENT = parseInt(process.env["MAX_FFMPEG_CONCURRENT"] ?? "6", 10);

let _active = 0;

export function ffmpegSlotAvailable(): boolean {
  return _active < MAX_CONCURRENT;
}

export function ffmpegAcquire(): void {
  _active++;
}

export function ffmpegRelease(): void {
  if (_active > 0) _active--;
}

export function ffmpegActiveCount(): number {
  return _active;
}
