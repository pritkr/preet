/**
 * Watch-experience HTTP route handlers (/watch/*) for Preet's localhost dev
 * media bridge.
 *
 * Serves InnerTube-backed comments, replies, and chapters plus k-anonymous
 * SponsorBlock segments and Return YouTube Dislike stats. All routes are GET,
 * validate their inputs strictly, never log cookies or secrets, and bound
 * every upstream request with an AbortController timeout (<= 1500 ms for
 * SponsorBlock/RYD, <= 5000 ms for InnerTube).
 */

import {
  buildSponsorBlockUrl,
  fetchRydStats,
  fetchSponsorBlockSegments,
  DEFAULT_SPONSOR_CATEGORIES,
  type SponsorCategory,
} from "../../clients/nsh_desktop/src/api/sponsorblock_ryd";
import {
  parseChaptersFromNextResponse,
  parseCommentsFromNextResponse,
  parseRepliesContinuation,
  type CommentSortMode,
} from "../../clients/nsh_desktop/src/api/comments";

export const INNERTUBE_NEXT_URL = "https://www.youtube.com/youtubei/v1/next";
export const INNERTUBE_TIMEOUT_MAX_MS = 5000;
export const SPONSORBLOCK_TIMEOUT_MAX_MS = 1500;
export const MAX_CONTINUATION_LENGTH = 2048;
export const MAX_CATEGORIES_PARAM_LENGTH = 512;

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;

const WEB_CLIENT_CONTEXT = {
  client: {
    clientName: "WEB",
    clientVersion: "2.20250101.00.00",
    hl: "en",
    gl: "US",
  },
} as const;

const ALLOWED_SPONSOR_CATEGORIES: ReadonlySet<SponsorCategory> = new Set<SponsorCategory>([
  "sponsor",
  "music_offtopic",
  "intro",
  "outro",
  "interaction",
  "selfpromo",
]);

export interface WatchRouteHelpers {
  json: (
    req: Request,
    status: number,
    body: unknown,
    extraHeaders?: Record<string, string>,
  ) => Response;
  readJson: (
    req: Request,
    maxBytes?: number,
  ) => Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; error: string }>;
  corsHeaders?: (req: Request) => Record<string, string>;
}

export interface WatchRouterOptions {
  /** Injectable fetch implementation (tests supply a network-free mock). */
  readonly fetchImpl?: typeof fetch;
  /** Upstream timeout request; clamped to <= 1500 ms for SB/RYD and <= 5000 ms for InnerTube. */
  readonly timeoutMs?: number;
}

export interface WatchRouter {
  handleWatchRoute(
    req: Request,
    path: string,
    helpers: WatchRouteHelpers,
  ): Promise<Response | null>;
}

// ---------------------------------------------------------------------------
// Validation & response helpers
// ---------------------------------------------------------------------------

function clampTimeout(timeoutMs: number | undefined, maxMs: number): number {
  if (typeof timeoutMs !== "number" || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return maxMs;
  }
  return Math.min(timeoutMs, maxMs);
}

function resolveInjectFetch(fetchImpl: typeof fetch | undefined): typeof fetch | null {
  return typeof fetchImpl === "function" ? fetchImpl : null;
}

function resolveCallFetch(injected: typeof fetch | null): typeof fetch | null {
  if (injected !== null) return injected;
  const candidate = (globalThis as { fetch?: unknown }).fetch;
  return typeof candidate === "function" ? (candidate as typeof fetch) : null;
}

function extraCors(req: Request, helpers: WatchRouteHelpers): Record<string, string> {
  return helpers.corsHeaders ? helpers.corsHeaders(req) : {};
}

function respond(
  req: Request,
  helpers: WatchRouteHelpers,
  status: number,
  body: unknown,
  extraHeaders: Record<string, string> = {},
): Response {
  return helpers.json(req, status, body, {
    ...extraCors(req, helpers),
    ...extraHeaders,
  });
}

function requireGet(req: Request, helpers: WatchRouteHelpers): Response | null {
  if (req.method === "GET") return null;
  return respond(
    req,
    helpers,
    405,
    { ok: false, error: "method not allowed" },
    { Allow: "GET" },
  );
}

function normalizeVideoId(raw: string | null): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  return VIDEO_ID_RE.test(trimmed) ? trimmed : null;
}

function normalizeContinuation(raw: string | null): string | null {
  if (typeof raw !== "string") return null;
  if (raw.length === 0 || raw.length > MAX_CONTINUATION_LENGTH) return null;
  if (CONTROL_CHAR_RE.test(raw)) return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  return trimmed;
}

function parseCategoriesParam(raw: string | null): SponsorCategory[] | null {
  if (raw === null) return [...DEFAULT_SPONSOR_CATEGORIES];
  if (raw.length === 0 || raw.length > MAX_CATEGORIES_PARAM_LENGTH) return null;
  if (CONTROL_CHAR_RE.test(raw)) return null;
  const out: SponsorCategory[] = [];
  const seen = new Set<SponsorCategory>();
  for (const part of raw.split(",")) {
    const candidate = part.trim();
    if (candidate.length === 0) return null;
    if (!ALLOWED_SPONSOR_CATEGORIES.has(candidate as SponsorCategory)) return null;
    const category = candidate as SponsorCategory;
    if (seen.has(category)) continue;
    seen.add(category);
    out.push(category);
  }
  if (out.length === 0) return null;
  return out;
}

// ---------------------------------------------------------------------------
// Bounded JSON fetch
// ---------------------------------------------------------------------------

type JsonFetchResult =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false };

async function fetchJsonWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<JsonFetchResult> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const timeoutPromise = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => {
        try {
          controller.abort();
        } catch {
          // Ignore abort races.
        }
        resolve("timeout");
      }, timeoutMs);
    });

    const requestPromise = (async (): Promise<JsonFetchResult> => {
      const response = await fetchImpl(url, { ...init, signal: controller.signal });
      if (response === null || typeof response !== "object") return { ok: false };
      const status = response.status;
      if (typeof status !== "number" || status < 200 || status >= 300) return { ok: false };
      const text = await response.text();
      if (typeof text !== "string" || text.length === 0) return { ok: false };
      return { ok: true, value: JSON.parse(text) as unknown };
    })().catch((): JsonFetchResult => ({ ok: false }));

    const result = await Promise.race([requestPromise, timeoutPromise]);
    if (result === "timeout") return { ok: false };
    return result;
  } catch {
    return { ok: false };
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

async function postInnertubeNext(
  body: Record<string, unknown>,
  fetchImpl: typeof fetch | null,
  timeoutMs: number,
): Promise<JsonFetchResult> {
  if (fetchImpl === null) return { ok: false };
  const init: RequestInit = {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      "X-Youtube-Client-Name": "1",
      "X-Youtube-Client-Version": WEB_CLIENT_CONTEXT.client.clientVersion,
      Origin: "https://www.youtube.com",
      Referer: "https://www.youtube.com/",
      "Cache-Control": "no-store",
    },
    body: JSON.stringify({ context: WEB_CLIENT_CONTEXT, ...body }),
    credentials: "omit",
    cache: "no-store",
    redirect: "error",
  };
  return fetchJsonWithTimeout(fetchImpl, INNERTUBE_NEXT_URL, init, timeoutMs);
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

export function createWatchRouter(options: WatchRouterOptions = {}): WatchRouter {
  const injectedFetch = resolveInjectFetch(options.fetchImpl);
  const innertubeTimeoutMs = clampTimeout(options.timeoutMs, INNERTUBE_TIMEOUT_MAX_MS);
  const sponsorBlockRydTimeoutMs = clampTimeout(options.timeoutMs, SPONSORBLOCK_TIMEOUT_MAX_MS);

  async function handleComments(
    req: Request,
    helpers: WatchRouteHelpers,
  ): Promise<Response> {
    const url = new URL(req.url);
    const videoId = normalizeVideoId(url.searchParams.get("videoId"));
    if (videoId === null) {
      return respond(req, helpers, 400, { ok: false, error: "invalid videoId" });
    }
    const rawSort = url.searchParams.get("sort");
    let sort: CommentSortMode = "top";
    if (rawSort !== null) {
      if (rawSort !== "top" && rawSort !== "newest") {
        return respond(req, helpers, 400, { ok: false, error: "invalid sort" });
      }
      sort = rawSort;
    }
    const rawContinuation = url.searchParams.get("continuation");
    let continuation: string | null = null;
    if (rawContinuation !== null) {
      continuation = normalizeContinuation(rawContinuation);
      if (continuation === null) {
        return respond(req, helpers, 400, { ok: false, error: "invalid continuation" });
      }
    }

    const fetchImpl = resolveCallFetch(injectedFetch);

    if (continuation !== null) {
      const result = await postInnertubeNext({ continuation }, fetchImpl, innertubeTimeoutMs);
      if (!result.ok) {
        return respond(req, helpers, 502, { ok: false, error: "upstream unavailable" });
      }
      return respond(req, helpers, 200, parseCommentsFromNextResponse(result.value));
    }

    const initial = await postInnertubeNext({ videoId }, fetchImpl, innertubeTimeoutMs);
    if (!initial.ok) {
      return respond(req, helpers, 502, { ok: false, error: "upstream unavailable" });
    }
    let page = parseCommentsFromNextResponse(initial.value);
    if (sort === "newest") {
      const newestToken = page.sortTokens?.newest;
      if (newestToken !== undefined) {
        const sorted = await postInnertubeNext(
          { continuation: newestToken },
          fetchImpl,
          innertubeTimeoutMs,
        );
        if (sorted.ok) {
          page = parseCommentsFromNextResponse(sorted.value);
        }
      }
    }
    return respond(req, helpers, 200, page);
  }

  async function handleReplies(
    req: Request,
    helpers: WatchRouteHelpers,
  ): Promise<Response> {
    const url = new URL(req.url);
    const continuation = normalizeContinuation(url.searchParams.get("continuation"));
    if (continuation === null) {
      return respond(req, helpers, 400, { ok: false, error: "invalid continuation" });
    }
    const fetchImpl = resolveCallFetch(injectedFetch);
    const result = await postInnertubeNext({ continuation }, fetchImpl, innertubeTimeoutMs);
    if (!result.ok) {
      return respond(req, helpers, 502, { ok: false, error: "upstream unavailable" });
    }
    return respond(req, helpers, 200, parseRepliesContinuation(result.value));
  }

  async function handleChapters(
    req: Request,
    helpers: WatchRouteHelpers,
  ): Promise<Response> {
    const url = new URL(req.url);
    const videoId = normalizeVideoId(url.searchParams.get("videoId"));
    if (videoId === null) {
      return respond(req, helpers, 400, { ok: false, error: "invalid videoId" });
    }
    const fetchImpl = resolveCallFetch(injectedFetch);
    const result = await postInnertubeNext({ videoId }, fetchImpl, innertubeTimeoutMs);
    if (!result.ok) {
      return respond(req, helpers, 502, { ok: false, error: "upstream unavailable" });
    }
    return respond(req, helpers, 200, {
      chapters: parseChaptersFromNextResponse(result.value),
    });
  }

  async function handleRyd(
    req: Request,
    helpers: WatchRouteHelpers,
  ): Promise<Response> {
    const url = new URL(req.url);
    const videoId = normalizeVideoId(url.searchParams.get("videoId"));
    if (videoId === null) {
      return respond(req, helpers, 400, { ok: false, error: "invalid videoId" });
    }
    const stats = await fetchRydStats(videoId, {
      fetchImpl: injectedFetch ?? undefined,
      timeoutMs: sponsorBlockRydTimeoutMs,
    });
    return respond(req, helpers, 200, { stats });
  }

  async function handleSponsorBlock(
    req: Request,
    helpers: WatchRouteHelpers,
  ): Promise<Response> {
    const url = new URL(req.url);
    const videoId = normalizeVideoId(url.searchParams.get("videoId"));
    if (videoId === null) {
      return respond(req, helpers, 400, { ok: false, error: "invalid videoId" });
    }
    const categories = parseCategoriesParam(url.searchParams.get("categories"));
    if (categories === null) {
      return respond(req, helpers, 400, { ok: false, error: "invalid categories" });
    }
    if (buildSponsorBlockUrl(videoId, categories) === null) {
      return respond(req, helpers, 400, { ok: false, error: "invalid videoId or categories" });
    }
    const segments = await fetchSponsorBlockSegments(videoId, {
      fetchImpl: injectedFetch ?? undefined,
      timeoutMs: sponsorBlockRydTimeoutMs,
      categories,
    });
    return respond(req, helpers, 200, { segments });
  }

  async function handleWatchRoute(
    req: Request,
    path: string,
    helpers: WatchRouteHelpers,
  ): Promise<Response | null> {
    if (typeof path !== "string" || !path.startsWith("/watch/")) return null;
    try {
      if (path === "/watch/comments") {
        const methodError = requireGet(req, helpers);
        if (methodError !== null) return methodError;
        return await handleComments(req, helpers);
      }
      if (path === "/watch/replies") {
        const methodError = requireGet(req, helpers);
        if (methodError !== null) return methodError;
        return await handleReplies(req, helpers);
      }
      if (path === "/watch/chapters") {
        const methodError = requireGet(req, helpers);
        if (methodError !== null) return methodError;
        return await handleChapters(req, helpers);
      }
      if (path === "/watch/ryd") {
        const methodError = requireGet(req, helpers);
        if (methodError !== null) return methodError;
        return await handleRyd(req, helpers);
      }
      if (path === "/watch/sponsorblock") {
        const methodError = requireGet(req, helpers);
        if (methodError !== null) return methodError;
        return await handleSponsorBlock(req, helpers);
      }
      return respond(req, helpers, 404, { ok: false, error: "not found" });
    } catch {
      return respond(req, helpers, 500, { ok: false, error: "internal error" });
    }
  }

  return { handleWatchRoute };
}
