// Typed loopback bridge client for /watch/* routes on dev_media_bridge.
// Zero node:* imports, zero logging, strict Bearer auth, timeout/abort handling,
// and strict JSON validation. Safe in both Bun and NSH QuickJS.

import type {
  CommentAuthor,
  CommentSortMode,
  CommentsPage,
  VideoChapter,
  VideoComment,
} from "../api/comments";
import type { RydStats, SkipSegment, SponsorCategory } from "../api/sponsorblock_ryd";

export type WatchClientErrorCode =
  | "invalid_config"
  | "invalid_input"
  | "aborted"
  | "timeout"
  | "http_error"
  | "network_error"
  | "malformed_json"
  | "invalid_response";

export class WatchClientError extends Error {
  readonly code: WatchClientErrorCode;
  readonly status?: number;

  constructor(code: WatchClientErrorCode, message: string, status?: number) {
    super(message);
    this.name = "WatchClientError";
    this.code = code;
    if (status !== undefined) this.status = status;
  }
}

export interface WatchClientOptions {
  readonly baseUrl: string;
  readonly token: string;
  readonly fetchImpl?: typeof fetch;
  readonly timeoutMs?: number;
  readonly cacheMaxEntries?: number;
  readonly cacheTtlMs?: number;
  readonly now?: () => number;
}

export interface WatchRequestOptions {
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  readonly supersedeKey?: string;
}

export interface GetCommentsParams {
  readonly videoId: string;
  readonly sort?: CommentSortMode;
  readonly continuation?: string;
}

export interface WatchClient {
  getComments(params: GetCommentsParams, reqOptions?: WatchRequestOptions): Promise<CommentsPage>;
  getReplies(continuation: string, reqOptions?: WatchRequestOptions): Promise<CommentsPage>;
  getChapters(videoId: string, reqOptions?: WatchRequestOptions): Promise<VideoChapter[]>;
  getRydStats(videoId: string, reqOptions?: WatchRequestOptions): Promise<RydStats | null>;
  getSponsorBlockSegments(
    videoId: string,
    categories?: readonly SponsorCategory[],
    reqOptions?: WatchRequestOptions,
  ): Promise<SkipSegment[]>;
  clearCache(): void;
  dispose(): void;
}

export const DEFAULT_WATCH_TIMEOUT_MS = 6000;
export const DEFAULT_WATCH_CACHE_MAX_ENTRIES = 64;
export const DEFAULT_WATCH_CACHE_TTL_MS = 60_000;
const MAX_TIMEOUT_MS = 60_000;
const MAX_CONTINUATION_LENGTH = 2048;
const MAX_TEXT_LEN = 4000;
const MAX_URL_LEN = 2048;
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const TOKEN_INVALID_RE = /[\u0000-\u0020\u007f]/;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

const ALLOWED_SPONSOR_CATEGORIES: ReadonlySet<SponsorCategory> = new Set<SponsorCategory>([
  "sponsor",
  "music_offtopic",
  "intro",
  "outro",
  "interaction",
  "selfpromo",
]);

function redactMessage(raw: string, token: string): string {
  let out = typeof raw === "string" ? raw : "";
  if (token) {
    out = out.split(token).join("[redacted]");
  }
  return out
    .replace(/https?:\/\/\S+/gi, "[redacted]")
    .replace(/\b(?:set-)?cookie["']?\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\r\n]+)/gi, "[redacted]")
    .replace(/\b(bearer|basic)\s+[^\s,;"'\]]+/gi, "$1 [redacted]")
    .replace(/\b(sapisidhash|sapisid|po_?token|pot|access_token|refresh_token|auth_token|token|authorization|secret|api_?key)["']?\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;\]}]+)/gi, "$1=[redacted]")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function validateBaseUrl(raw: string): string {
  if (typeof raw !== "string") {
    throw new WatchClientError("invalid_config", "Loopback bridge baseUrl is required.");
  }
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed || CONTROL_CHAR_RE.test(trimmed)) {
    throw new WatchClientError("invalid_config", "Invalid loopback bridge baseUrl.");
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new WatchClientError("invalid_config", "Invalid loopback bridge baseUrl.");
  }
  if (parsed.protocol !== "http:") {
    throw new WatchClientError("invalid_config", "Loopback bridge baseUrl must use http://.");
  }
  if (!LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new WatchClientError("invalid_config", "Bridge baseUrl must point to a loopback host.");
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new WatchClientError(
      "invalid_config",
      "Loopback bridge baseUrl must not contain credentials, query, or hash.",
    );
  }
  return trimmed;
}

function validateToken(raw: string): string {
  if (typeof raw !== "string") {
    throw new WatchClientError("invalid_config", "Bridge auth token is required.");
  }
  const trimmed = raw.trim();
  if (!trimmed || TOKEN_INVALID_RE.test(trimmed)) {
    throw new WatchClientError("invalid_config", "Bridge auth token must be a non-empty token without whitespace or control characters.");
  }
  return trimmed;
}

function resolveTimeoutMs(raw: number | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) {
    throw new WatchClientError("invalid_config", "timeoutMs must be a positive finite number.");
  }
  return Math.min(Math.floor(raw), MAX_TIMEOUT_MS);
}

function normalizeVideoId(raw: string): string {
  if (typeof raw !== "string") {
    throw new WatchClientError("invalid_input", "videoId must be a string.");
  }
  const trimmed = raw.trim();
  if (!VIDEO_ID_RE.test(trimmed)) {
    throw new WatchClientError("invalid_input", "videoId is invalid.");
  }
  return trimmed;
}

function normalizeContinuation(raw: string): string {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_CONTINUATION_LENGTH) {
    throw new WatchClientError("invalid_input", "continuation is invalid.");
  }
  if (CONTROL_CHAR_RE.test(raw)) {
    throw new WatchClientError("invalid_input", "continuation is invalid.");
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new WatchClientError("invalid_input", "continuation is invalid.");
  }
  return trimmed;
}

function normalizeCategories(categories: readonly SponsorCategory[] | undefined): SponsorCategory[] | undefined {
  if (categories === undefined) return undefined;
  if (!Array.isArray(categories) || categories.length === 0) {
    throw new WatchClientError("invalid_input", "categories must be a non-empty array.");
  }
  const out: SponsorCategory[] = [];
  const seen = new Set<SponsorCategory>();
  for (const cat of categories) {
    if (!ALLOWED_SPONSOR_CATEGORIES.has(cat)) {
      throw new WatchClientError("invalid_input", "categories contains an unsupported category.");
    }
    if (seen.has(cat)) continue;
    seen.add(cat);
    out.push(cat);
  }
  return out;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown, maxLen = MAX_TEXT_LEN): string | undefined {
  if (typeof value !== "string") return undefined;
  return value.length > maxLen ? value.slice(0, maxLen) : value;
}

function asSafeHttpsUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_URL_LEN) return undefined;
  if (CONTROL_CHAR_RE.test(value)) return undefined;
  return value.startsWith("https://") ? value : undefined;
}

function asFiniteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function parseCommentAuthor(raw: unknown): CommentAuthor | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const name = asString(rec.name, 300);
  if (name === undefined) return null;
  const channelId = asString(rec.channelId, 128);
  const avatarUrl = asSafeHttpsUrl(rec.avatarUrl);
  return {
    name,
    ...(channelId ? { channelId } : {}),
    ...(avatarUrl ? { avatarUrl } : {}),
    ...(rec.isVerified === true ? { isVerified: true } : {}),
    ...(rec.isCreator === true ? { isCreator: true } : {}),
  };
}

function parseComment(raw: unknown): VideoComment | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const id = asString(rec.id, 256);
  const author = parseCommentAuthor(rec.author);
  const text = asString(rec.text, MAX_TEXT_LEN);
  if (!id || !author || text === undefined) return null;
  const publishedText = asString(rec.publishedText, 128) ?? "";
  const likeCount = asFiniteNumber(rec.likeCount);
  const likeLabel = asString(rec.likeLabel, 64) ?? "";
  const replyCount = asFiniteNumber(rec.replyCount);
  const replyContinuation = asString(rec.replyContinuation, MAX_CONTINUATION_LENGTH);
  let replies: VideoComment[] | undefined;
  if (Array.isArray(rec.replies)) {
    replies = [];
    for (const r of rec.replies) {
      const mapped = parseComment(r);
      if (mapped) replies.push(mapped);
    }
  }
  return {
    id,
    author,
    text,
    publishedText,
    likeCount: likeCount !== undefined && likeCount >= 0 ? Math.floor(likeCount) : 0,
    likeLabel,
    isPinned: rec.isPinned === true,
    isCreatorHearted: rec.isCreatorHearted === true,
    replyCount: replyCount !== undefined && replyCount >= 0 ? Math.floor(replyCount) : 0,
    ...(replyContinuation ? { replyContinuation } : {}),
    ...(replies ? { replies } : {}),
  };
}

function parseCommentsPage(raw: Record<string, unknown>): CommentsPage {
  if (!Array.isArray(raw.comments)) {
    throw new WatchClientError("invalid_response", "Comments response is missing comments array.");
  }
  const comments: VideoComment[] = [];
  for (const item of raw.comments) {
    const mapped = parseComment(item);
    if (mapped) comments.push(mapped);
  }
  const totalCount = asFiniteNumber(raw.totalCount);
  const continuation = asString(raw.continuation, MAX_CONTINUATION_LENGTH);
  const sortTokensRec = asRecord(raw.sortTokens);
  let sortTokens: { top?: string; newest?: string } | undefined;
  if (sortTokensRec) {
    const top = asString(sortTokensRec.top, MAX_CONTINUATION_LENGTH);
    const newest = asString(sortTokensRec.newest, MAX_CONTINUATION_LENGTH);
    if (top || newest) {
      sortTokens = {
        ...(top ? { top } : {}),
        ...(newest ? { newest } : {}),
      };
    }
  }
  return {
    comments,
    ...(totalCount !== undefined && totalCount >= 0 ? { totalCount: Math.floor(totalCount) } : {}),
    ...(continuation ? { continuation } : {}),
    ...(sortTokens ? { sortTokens } : {}),
  };
}

function parseChapter(raw: unknown): VideoChapter | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const title = asString(rec.title, 300);
  const startMs = asFiniteNumber(rec.startMs);
  if (title === undefined || startMs === undefined || startMs < 0) return null;
  const endMs = asFiniteNumber(rec.endMs);
  const thumbnailUrl = asSafeHttpsUrl(rec.thumbnailUrl);
  return {
    title,
    startMs: Math.floor(startMs),
    ...(endMs !== undefined && endMs >= startMs ? { endMs: Math.floor(endMs) } : {}),
    ...(thumbnailUrl ? { thumbnailUrl } : {}),
  };
}

function parseRydStats(raw: unknown): RydStats | null {
  if (raw === null) return null;
  const rec = asRecord(raw);
  if (!rec) {
    throw new WatchClientError("invalid_response", "RYD stats payload must be an object or null.");
  }
  const likes = asFiniteNumber(rec.likes);
  const dislikes = asFiniteNumber(rec.dislikes);
  const rating = asFiniteNumber(rec.rating);
  if (likes === undefined || dislikes === undefined || rating === undefined) {
    throw new WatchClientError("invalid_response", "RYD stats payload is missing numeric fields.");
  }
  return { likes, dislikes, rating };
}

function parseSkipSegment(raw: unknown): SkipSegment | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const startMs = asFiniteNumber(rec.startMs);
  const endMs = asFiniteNumber(rec.endMs);
  const category = rec.category;
  if (
    startMs === undefined ||
    endMs === undefined ||
    startMs < 0 ||
    endMs <= startMs ||
    typeof category !== "string" ||
    !ALLOWED_SPONSOR_CATEGORIES.has(category as SponsorCategory)
  ) {
    return null;
  }
  const uuid = asString(rec.uuid, 128);
  return {
    startMs: Math.floor(startMs),
    endMs: Math.floor(endMs),
    category: category as SponsorCategory,
    ...(uuid ? { uuid } : {}),
  };
}

function resolveCacheMaxEntries(raw: number | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 0) {
    throw new WatchClientError("invalid_config", "cacheMaxEntries must be a non-negative integer.");
  }
  return raw;
}

function resolveCacheTtlMs(raw: number | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) {
    throw new WatchClientError("invalid_config", "cacheTtlMs must be a positive finite number.");
  }
  return Math.floor(raw);
}

interface CacheEntry<T> {
  readonly value: T;
  readonly expiresAt: number;
}

interface BoundedCache<T> {
  get(key: string): { hit: true; value: T } | { hit: false };
  set(key: string, value: T): void;
  clear(): void;
}

function createBoundedCache<T>(
  maxEntries: number,
  ttlMs: number,
  now: () => number,
): BoundedCache<T> {
  const entries = new Map<string, CacheEntry<T>>();

  function pruneExpired(ts: number): void {
    for (const [key, entry] of entries) {
      if (entry.expiresAt <= ts) {
        entries.delete(key);
      }
    }
  }

  return {
    get(key: string): { hit: true; value: T } | { hit: false } {
      if (maxEntries === 0) return { hit: false };
      const entry = entries.get(key);
      if (!entry) return { hit: false };
      if (entry.expiresAt <= now()) {
        entries.delete(key);
        return { hit: false };
      }
      entries.delete(key);
      entries.set(key, entry);
      return { hit: true, value: entry.value };
    },

    set(key: string, value: T): void {
      if (maxEntries === 0) return;
      const ts = now();
      if (entries.has(key)) {
        entries.delete(key);
      } else if (entries.size >= maxEntries) {
        pruneExpired(ts);
        while (entries.size >= maxEntries) {
          const oldest = entries.keys().next();
          if (oldest.done) break;
          entries.delete(oldest.value);
        }
      }
      entries.set(key, { value, expiresAt: ts + ttlMs });
    },

    clear(): void {
      entries.clear();
    },
  };
}

interface ActiveWatchRequest {
  readonly controller: AbortController;
  readonly supersedeKey?: string;
  timedOut: boolean;
  abortedByCaller: boolean;
  abortedByDispose: boolean;
  abortedBySupersede: boolean;
  cleanup: () => void;
}

export function createWatchClient(options: WatchClientOptions): WatchClient {
  const baseUrl = validateBaseUrl(options.baseUrl);
  const token = validateToken(options.token);
  const defaultTimeoutMs = resolveTimeoutMs(options.timeoutMs, DEFAULT_WATCH_TIMEOUT_MS);
  const cacheMaxEntries = resolveCacheMaxEntries(
    options.cacheMaxEntries,
    DEFAULT_WATCH_CACHE_MAX_ENTRIES,
  );
  const cacheTtlMs = resolveCacheTtlMs(options.cacheTtlMs, DEFAULT_WATCH_CACHE_TTL_MS);
  const now = options.now ?? Date.now;
  const fetchImpl: typeof fetch = options.fetchImpl ?? fetch;

  const responseCache = createBoundedCache<Record<string, unknown>>(
    cacheMaxEntries,
    cacheTtlMs,
    now,
  );
  const activeRequests = new Set<ActiveWatchRequest>();
  const inFlightBySupersedeKey = new Map<string, ActiveWatchRequest>();
  let disposed = false;

  function abortActiveRequest(
    active: ActiveWatchRequest,
    reason: "dispose" | "supersede",
  ): void {
    if (reason === "dispose") {
      active.abortedByDispose = true;
    } else {
      active.abortedBySupersede = true;
    }
    active.cleanup();
    try {
      active.controller.abort();
    } catch {
      // Ignore abort races.
    }
  }

  function toAbortError(active: ActiveWatchRequest, callerSignal: AbortSignal | undefined, timeoutMs: number): WatchClientError | null {
    if (active.timedOut) {
      return new WatchClientError("timeout", `Watch request timed out after ${timeoutMs}ms.`);
    }
    if (active.abortedByDispose) {
      return new WatchClientError("aborted", "Watch client has been disposed.");
    }
    if (active.abortedBySupersede) {
      return new WatchClientError("aborted", "Watch request was superseded.");
    }
    if (active.abortedByCaller || callerSignal?.aborted) {
      return new WatchClientError("aborted", "Watch request was aborted.");
    }
    return null;
  }

  async function requestJsonObject(
    path: string,
    reqOptions?: WatchRequestOptions,
  ): Promise<Record<string, unknown>> {
    if (disposed) {
      throw new WatchClientError("aborted", "Watch client has been disposed.");
    }
    const timeoutMs = resolveTimeoutMs(reqOptions?.timeoutMs, defaultTimeoutMs);
    const callerSignal = reqOptions?.signal;
    if (callerSignal?.aborted) {
      throw new WatchClientError("aborted", "Watch request was aborted.");
    }
    const supersedeKey =
      typeof reqOptions?.supersedeKey === "string" && reqOptions.supersedeKey.length > 0
        ? reqOptions.supersedeKey
        : undefined;

    if (supersedeKey === undefined) {
      const cached = responseCache.get(path);
      if (cached.hit) return cached.value;
    } else {
      const prev = inFlightBySupersedeKey.get(supersedeKey);
      if (prev) {
        abortActiveRequest(prev, "supersede");
      }
      const cached = responseCache.get(path);
      if (cached.hit) return cached.value;
    }

    const controller = new AbortController();
    let cleanedUp = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const onCallerAbort = (): void => {
      active.abortedByCaller = true;
      try {
        controller.abort();
      } catch {
        // Ignore abort races.
      }
    };

    const active: ActiveWatchRequest = {
      controller,
      ...(supersedeKey !== undefined ? { supersedeKey } : {}),
      timedOut: false,
      abortedByCaller: false,
      abortedByDispose: false,
      abortedBySupersede: false,
      cleanup: () => {
        if (cleanedUp) return;
        cleanedUp = true;
        if (timer !== undefined) {
          clearTimeout(timer);
          timer = undefined;
        }
        if (callerSignal) {
          callerSignal.removeEventListener("abort", onCallerAbort);
        }
        activeRequests.delete(active);
        if (supersedeKey !== undefined && inFlightBySupersedeKey.get(supersedeKey) === active) {
          inFlightBySupersedeKey.delete(supersedeKey);
        }
      },
    };

    activeRequests.add(active);
    if (supersedeKey !== undefined) {
      inFlightBySupersedeKey.set(supersedeKey, active);
    }
    if (callerSignal) {
      callerSignal.addEventListener("abort", onCallerAbort, { once: true });
    }
    timer = setTimeout(() => {
      active.timedOut = true;
      try {
        controller.abort();
      } catch {
        // Ignore abort races.
      }
    }, timeoutMs);

    try {
      let res: Response;
      try {
        res = await fetchImpl(`${baseUrl}${path}`, {
          method: "GET",
          headers: {
            Accept: "application/json",
            Authorization: `Bearer ${token}`,
          },
          signal: controller.signal,
        });
      } catch (err) {
        const abortErr = toAbortError(active, callerSignal, timeoutMs);
        if (abortErr) throw abortErr;
        const detail = redactMessage(err instanceof Error ? err.message : String(err), token);
        throw new WatchClientError(
          "network_error",
          detail ? `Watch request failed: ${detail}` : "Watch request failed.",
        );
      }

      const preReadAbort = toAbortError(active, callerSignal, timeoutMs);
      if (preReadAbort) throw preReadAbort;

      const status = typeof res.status === "number" ? res.status : 0;
      const ok = typeof res.ok === "boolean" ? res.ok : status >= 200 && status < 300;
      let text = "";
      try {
        text = await res.text();
      } catch (err) {
        const abortErr = toAbortError(active, callerSignal, timeoutMs);
        if (abortErr) throw abortErr;
        const detail = redactMessage(err instanceof Error ? err.message : String(err), token);
        throw new WatchClientError(
          "network_error",
          detail ? `Unable to read watch response: ${detail}` : "Unable to read watch response.",
        );
      }

      const postReadAbort = toAbortError(active, callerSignal, timeoutMs);
      if (postReadAbort) throw postReadAbort;

      if (!ok) {
        let serverError = "";
        if (text) {
          try {
            const parsed: unknown = JSON.parse(text);
            const rec = asRecord(parsed);
            if (rec && typeof rec.error === "string") {
              serverError = redactMessage(rec.error, token);
            }
          } catch {
            // Non-JSON error body; do not echo raw body.
          }
        }
        throw new WatchClientError(
          "http_error",
          serverError
            ? `Watch request failed (${status}): ${serverError}`
            : `Watch request failed (${status}).`,
          status,
        );
      }

      if (!text.trim()) {
        throw new WatchClientError("malformed_json", "Watch response body was empty.");
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(text) as unknown;
      } catch {
        throw new WatchClientError("malformed_json", "Watch response contained invalid JSON.");
      }

      const rec = asRecord(parsed);
      if (!rec) {
        throw new WatchClientError("malformed_json", "Watch response JSON must be an object.");
      }
      if (rec.ok === false) {
        const msg = typeof rec.error === "string" ? redactMessage(rec.error, token) : "";
        throw new WatchClientError(
          "http_error",
          msg ? `Watch request failed: ${msg}` : "Watch request failed.",
          status,
        );
      }
      if (!disposed && !active.abortedBySupersede) {
        responseCache.set(path, rec);
      }
      return rec;
    } finally {
      active.cleanup();
    }
  }

  return {
    async getComments(
      params: GetCommentsParams,
      reqOptions?: WatchRequestOptions,
    ): Promise<CommentsPage> {
      const videoId = normalizeVideoId(params.videoId);
      const query = new URLSearchParams({ videoId });
      if (params.sort !== undefined) {
        if (params.sort !== "top" && params.sort !== "newest") {
          throw new WatchClientError("invalid_input", "sort must be 'top' or 'newest'.");
        }
        query.set("sort", params.sort);
      }
      if (params.continuation !== undefined) {
        query.set("continuation", normalizeContinuation(params.continuation));
      }
      const rec = await requestJsonObject(`/watch/comments?${query.toString()}`, reqOptions);
      return parseCommentsPage(rec);
    },

    async getReplies(
      continuation: string,
      reqOptions?: WatchRequestOptions,
    ): Promise<CommentsPage> {
      const clean = normalizeContinuation(continuation);
      const query = new URLSearchParams({ continuation: clean });
      const rec = await requestJsonObject(`/watch/replies?${query.toString()}`, reqOptions);
      return parseCommentsPage(rec);
    },

    async getChapters(videoId: string, reqOptions?: WatchRequestOptions): Promise<VideoChapter[]> {
      const clean = normalizeVideoId(videoId);
      const query = new URLSearchParams({ videoId: clean });
      const rec = await requestJsonObject(`/watch/chapters?${query.toString()}`, reqOptions);
      if (!Array.isArray(rec.chapters)) {
        throw new WatchClientError("invalid_response", "Chapters response is missing chapters array.");
      }
      const chapters: VideoChapter[] = [];
      for (const item of rec.chapters) {
        const mapped = parseChapter(item);
        if (mapped) chapters.push(mapped);
      }
      return chapters;
    },

    async getRydStats(videoId: string, reqOptions?: WatchRequestOptions): Promise<RydStats | null> {
      const clean = normalizeVideoId(videoId);
      const query = new URLSearchParams({ videoId: clean });
      const rec = await requestJsonObject(`/watch/ryd?${query.toString()}`, reqOptions);
      if (!Object.prototype.hasOwnProperty.call(rec, "stats")) {
        throw new WatchClientError("invalid_response", "RYD response is missing stats field.");
      }
      return parseRydStats(rec.stats);
    },

    async getSponsorBlockSegments(
      videoId: string,
      categories?: readonly SponsorCategory[],
      reqOptions?: WatchRequestOptions,
    ): Promise<SkipSegment[]> {
      const clean = normalizeVideoId(videoId);
      const query = new URLSearchParams({ videoId: clean });
      const cleanCategories = normalizeCategories(categories);
      if (cleanCategories) {
        query.set("categories", cleanCategories.join(","));
      }
      const rec = await requestJsonObject(`/watch/sponsorblock?${query.toString()}`, reqOptions);
      if (!Array.isArray(rec.segments)) {
        throw new WatchClientError(
          "invalid_response",
          "SponsorBlock response is missing segments array.",
        );
      }
      const segments: SkipSegment[] = [];
      for (const item of rec.segments) {
        const mapped = parseSkipSegment(item);
        if (mapped) segments.push(mapped);
      }
      return segments;
    },

    clearCache(): void {
      responseCache.clear();
    },

    dispose(): void {
      if (disposed) return;
      disposed = true;
      const pending = Array.from(activeRequests);
      for (const active of pending) {
        abortActiveRequest(active, "dispose");
      }
      activeRequests.clear();
      inFlightBySupersedeKey.clear();
      responseCache.clear();
    },
  };
}
