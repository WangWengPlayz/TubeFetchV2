import { Router, type IRouter, type Request, type Response } from "express";
import yts from "yt-search";
import { TtlCache } from "../lib/cache";
import { VERSION } from "../lib/version";
import { increment, recordSuccess, recordError } from "../lib/counter";
import { inferCategory } from "../lib/category";
import { dedup, withTimeout } from "../lib/dedup";
import { validateQuery, sanitizeError } from "../lib/validate";
import { downloadRateLimit } from "../middleware/rate-limit";
import { isShutdown, emitAdminLog, recordApiCall } from "../lib/admin-state";

const router: IRouter = Router();

const LIMIT_MIN     = 1;
const LIMIT_MAX     = 20;
const LIMIT_DEFAULT = 10;

// ── Response shapes ───────────────────────────────────────────────────────────

interface V3Video {
  rank:             number;
  video_id:         string;
  url:              string;
  short_url:        string;
  title:            string;
  description:      string | null;
  channel_name:     string | null;
  channel_url:      string | null;
  published:        string | null;
  duration:         string | null;
  duration_seconds: number | null;
  thumbnail:        string;
  views:            number | null;
  keywords:         string[];
  category:         string;
}

// Cache stores LIMIT_MAX results; limit is sliced at response time.
interface V3Payload {
  version: string;
  status:  "ok";
  credit:  "TubeFetch";
  results: V3Video[];
}

// Fresh 5 min, stale-served up to 20 min (SWR), max 500 entries.
const cache = new TtlCache<V3Payload>(300_000, 1_200_000, 500);

function resolveAuthor(author: yts.VideoAuthor | string | undefined): {
  name: string | null;
  url:  string | null;
} {
  if (!author) return { name: null, url: null };
  if (typeof author === "string") return { name: author, url: null };
  return { name: author.name ?? null, url: author.url ?? null };
}

// ── Payload builder ───────────────────────────────────────────────────────────

async function fetchPayload(input: string): Promise<V3Payload> {
  const searchResult = await dedup(
    `yts-v3:${input}`,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    () => withTimeout((yts as any)({ query: input, pages: 2 }) as Promise<{ videos: yts.VideoResult[] }>, 20_000, "yt-search"),
  );

  const videos = (searchResult as { videos: yts.VideoResult[] }).videos.slice(0, LIMIT_MAX);

  const results: V3Video[] = videos.map((v: yts.VideoResult, i: number) => {
    const { name: channelName, url: channelUrl } = resolveAuthor(v.author);
    const thumbnail = v.thumbnail || v.image || `https://i.ytimg.com/vi/${v.videoId}/hqdefault.jpg`;
    const desc      = v.description ?? "";
    const keywords  = v.keywords ?? [];
    const category  = inferCategory(keywords, v.title ?? "", desc);
    return {
      rank:             i + 1,
      video_id:         v.videoId,
      url:              `https://www.youtube.com/watch?v=${v.videoId}`,
      short_url:        `https://youtu.be/${v.videoId}`,
      title:            v.title ?? "",
      description:      desc || null,
      channel_name:     channelName,
      channel_url:      channelUrl,
      published:        v.ago ?? null,
      duration:         v.duration?.timestamp ?? null,
      duration_seconds: v.duration?.seconds   ?? null,
      thumbnail,
      views:            v.views ?? null,
      keywords,
      category,
    };
  });

  return { version: VERSION, status: "ok", credit: "TubeFetch", results };
}

// ── Route ─────────────────────────────────────────────────────────────────────

router.get("/v3/q", downloadRateLimit, async (req: Request, res: Response) => {
  const t0 = Date.now();

  if (isShutdown()) {
    emitAdminLog("warn", "[v3] Request blocked — server in shutdown mode");
    res.status(503).json({
      version: VERSION,
      status:  "shutdown",
      credit:  "TubeFetch",
      message: "Temporary shutdown — admins are fixing or improving things. Please try again shortly.",
    });
    return;
  }

  const validation = validateQuery(req.query[""]);
  if (!validation.ok) {
    const api_count = increment();
    res.on("finish", () => {
      if (res.statusCode >= 200 && res.statusCode < 400) recordSuccess();
      else recordError();
    });
    res.status(400).json({
      version:     VERSION,
      status:      "error",
      credit:      "TubeFetch",
      api_count,
      response_ms: Date.now() - t0,
      error:       validation.reason,
      usage:       "/api/v3/q?=QUERY  or  /api/v3/q?=QUERY&?=LIMIT",
      examples: [
        "/api/v3/q?=top hits 2025",
        "/api/v3/q?=relaxing music&?=20",
        "/api/v3/q?=taylor swift&?=5",
      ],
    });
    return;
  }

  const input = validation.value;

  if (/^https?:\/\//i.test(input)) {
    res.status(400).json({
      version:     VERSION,
      status:      "error",
      credit:      "TubeFetch",
      response_ms: Date.now() - t0,
      error:       "v3 only accepts search titles or keywords, not URLs. Use /api/v1/q or /api/v2/q for URL-based lookups.",
      usage:       "/api/v3/q?=QUERY  or  /api/v3/q?=QUERY&?=LIMIT",
      examples:    ["/api/v3/q?=top hits 2025", "/api/v3/q?=relaxing music&?=20"],
    });
    return;
  }

  let limit = LIMIT_DEFAULT;
  const rawLimit = req.query["?"];
  if (rawLimit !== undefined) {
    const parsed = parseInt(String(rawLimit), 10);
    if (!Number.isNaN(parsed) && parsed > LIMIT_MAX) {
      res.status(400).json({
        version:     VERSION,
        status:      "error",
        credit:      "TubeFetch",
        response_ms: Date.now() - t0,
        error:       `Search limit exceeded — maximum is ${LIMIT_MAX} results per request.`,
        tip:         `Set limit to ${LIMIT_MAX} or lower, e.g. /api/v3/q?=QUERY&?=${LIMIT_MAX}`,
      });
      return;
    }
    if (Number.isNaN(parsed) || parsed < LIMIT_MIN) {
      res.status(400).json({
        version:     VERSION,
        status:      "error",
        credit:      "TubeFetch",
        response_ms: Date.now() - t0,
        error:       `Limit must be a whole number between ${LIMIT_MIN} and ${LIMIT_MAX}.`,
        usage:       "/api/v3/q?=QUERY&?=LIMIT",
        examples:    ["/api/v3/q?=lofi hip hop&?=5", "/api/v3/q?=lofi hip hop&?=20"],
      });
      return;
    }
    limit = parsed;
  }

  const api_count = increment();
  recordApiCall();
  emitAdminLog("info", `[v3] search: ${input.slice(0, 60)} limit:${limit}`);
  res.on("finish", () => {
    if (res.statusCode >= 200 && res.statusCode < 400) recordSuccess();
    else recordError();
  });

  const hit = cache.getWithMeta(input);
  if (hit) {
    const sliced = hit.value.results.slice(0, limit);
    res.setHeader("Cache-Control", "private, no-store");
    res.json({
      ...hit.value,
      query:         input,
      limit,
      total_results: sliced.length,
      results:       sliced,
      api_count,
      cached:        true,
      response_ms:   Date.now() - t0,
    });
    if (hit.stale) {
      setImmediate(() => {
        dedup(`swr-v3:${input}`, () => fetchPayload(input))
          .then(payload => cache.set(input, payload))
          .catch(() => {});
      });
    }
    return;
  }

  try {
    const payload = await dedup(`fetch-v3:${input}`, () => fetchPayload(input));
    cache.set(input, payload);
    const sliced = payload.results.slice(0, limit);
    res.setHeader("Cache-Control", "private, no-store");
    emitAdminLog("success", `[v3] ✓ ${sliced.length} results "${input.slice(0, 40)}" ${Date.now() - t0}ms`);
    res.json({
      ...payload,
      query:         input,
      limit,
      total_results: sliced.length,
      results:       sliced,
      api_count,
      cached:        false,
      response_ms:   Date.now() - t0,
    });
  } catch (err: unknown) {
    req.log.error({ err, input }, "v3 search error");
    emitAdminLog("error", `[v3] ✗ ${sanitizeError(err)}`);
    res.status(500).json({
      version:     VERSION,
      status:      "error",
      credit:      "TubeFetch",
      api_count,
      response_ms: Date.now() - t0,
      error:       sanitizeError(err),
    });
  }
});

export default router;
