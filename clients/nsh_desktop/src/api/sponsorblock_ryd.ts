// Privacy-preserving SponsorBlock & Return YouTube Dislike (RYD) client.
// Pure TypeScript: zero "nsh" imports, zero node:* imports, runs in Bun and NSH QuickJS.
//
// SponsorBlock uses 4-hex-character SHA-256 prefix k-anonymity: the full video id
// never leaves the device in the request URL, and responses are filtered locally
// for an exact videoID match. All failures (timeout <= 1500 ms, non-2xx, malformed
// JSON, network errors) fall back to [] / null without logging or throwing.

export type SponsorCategory =
  | "sponsor"
  | "music_offtopic"
  | "intro"
  | "outro"
  | "interaction"
  | "selfpromo";

export interface SkipSegment {
  readonly startMs: number;
  readonly endMs: number;
  readonly category: SponsorCategory;
  readonly uuid?: string;
}

export interface RydStats {
  readonly likes: number;
  readonly dislikes: number;
  readonly rating: number;
}

export const SPONSORBLOCK_API_BASE = "https://sponsor.ajay.app/api/skipSegments";
export const RYD_API_BASE = "https://returnyoutubedislikeapi.com/votes";

export const DEFAULT_SPONSOR_CATEGORIES: readonly SponsorCategory[] = [
  "sponsor",
  "intro",
  "outro",
  "music_offtopic",
];

export const SPONSORBLOCK_TIMEOUT_MS = 1500;
export const RYD_TIMEOUT_MS = 1500;
export const CACHE_MAX_ENTRIES = 256;
export const CACHE_TTL_MS = 30 * 60 * 1000;

const ALL_SPONSOR_CATEGORIES: readonly SponsorCategory[] = [
  "sponsor",
  "music_offtopic",
  "intro",
  "outro",
  "interaction",
  "selfpromo",
];

const SPONSOR_CATEGORY_SET: ReadonlySet<SponsorCategory> = new Set<SponsorCategory>(
  ALL_SPONSOR_CATEGORIES,
);

// YouTube video ids are URL-safe tokens. Trimming is allowed; anything blank,
// oversized, or containing whitespace/control characters is rejected.
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

// ---------------------------------------------------------------------------
// Pure-TypeScript SHA-256 (FIPS 180-4) — no node:crypto, no external deps.
// ---------------------------------------------------------------------------

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const SHA256_H = new Uint32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
]);

function rotr32(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

function sha256Bytes(input: Uint8Array): Uint8Array {
  const bitLength = input.length * 8;
  const paddedLength = Math.ceil((input.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLength);
  padded.set(input);
  padded[input.length] = 0x80;

  const view = new DataView(padded.buffer, padded.byteOffset, padded.byteLength);
  const bitLengthHigh = Math.floor(bitLength / 0x100000000);
  const bitLengthLow = bitLength >>> 0;
  view.setUint32(paddedLength - 8, bitLengthHigh, false);
  view.setUint32(paddedLength - 4, bitLengthLow, false);

  const w = new Uint32Array(64);
  const hash = new Uint32Array(SHA256_H);

  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr32(w[i - 15], 7) ^ rotr32(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr32(w[i - 2], 17) ^ rotr32(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = hash[0];
    let b = hash[1];
    let c = hash[2];
    let d = hash[3];
    let e = hash[4];
    let f = hash[5];
    let g = hash[6];
    let h = hash[7];

    for (let i = 0; i < 64; i++) {
      const sigma1 = rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25);
      const choose = (e & f) ^ (~e & g);
      const temp1 = (h + sigma1 + choose + SHA256_K[i] + w[i]) >>> 0;
      const sigma0 = rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22);
      const majority = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (sigma0 + majority) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    hash[0] = (hash[0] + a) >>> 0;
    hash[1] = (hash[1] + b) >>> 0;
    hash[2] = (hash[2] + c) >>> 0;
    hash[3] = (hash[3] + d) >>> 0;
    hash[4] = (hash[4] + e) >>> 0;
    hash[5] = (hash[5] + f) >>> 0;
    hash[6] = (hash[6] + g) >>> 0;
    hash[7] = (hash[7] + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer, out.byteOffset, out.byteLength);
  for (let i = 0; i < 8; i++) {
    outView.setUint32(i * 4, hash[i], false);
  }
  return out;
}

/** FIPS 180-4 SHA-256 of the UTF-8 encoding of `input`, as 64 lowercase hex chars. */
export function sha256Hex(input: string): string {
  try {
    const bytes = new TextEncoder().encode(String(input));
    const digest = sha256Bytes(bytes);
    let hex = "";
    for (let i = 0; i < digest.length; i++) {
      hex += digest[i].toString(16).padStart(2, "0");
    }
    return hex;
  } catch {
    return "";
  }
}

function normalizeVideoId(videoId: unknown): string | null {
  if (typeof videoId !== "string") return null;
  const trimmed = videoId.trim();
  if (trimmed.length === 0) return null;
  return VIDEO_ID_RE.test(trimmed) ? trimmed : null;
}

/** First 4 lowercase hex chars of SHA-256(trim(videoId)), or "" when invalid. */
export function getSponsorBlockHashPrefix(videoId: string): string {
  const normalized = normalizeVideoId(videoId);
  if (normalized === null) return "";
  return sha256Hex(normalized).slice(0, 4);
}

function isSponsorCategory(value: unknown): value is SponsorCategory {
  return typeof value === "string" && SPONSOR_CATEGORY_SET.has(value as SponsorCategory);
}

function normalizeCategories(categories: unknown): SponsorCategory[] {
  if (!Array.isArray(categories)) return [];
  const out: SponsorCategory[] = [];
  const seen = new Set<SponsorCategory>();
  for (const raw of categories) {
    if (!isSponsorCategory(raw)) continue;
    if (seen.has(raw)) continue;
    seen.add(raw);
    out.push(raw);
  }
  return out;
}

/**
 * Builds the k-anonymity SponsorBlock URL using only the 4-hex-char prefix.
 * The full video id never appears in the returned URL. Returns null for an
 * invalid video id or when no valid categories remain.
 */
export function buildSponsorBlockUrl(
  videoId: string,
  categories: readonly SponsorCategory[] = DEFAULT_SPONSOR_CATEGORIES,
): string | null {
  try {
    const prefix = getSponsorBlockHashPrefix(videoId);
    if (prefix.length !== 4) return null;
    const validCategories = normalizeCategories(categories);
    if (validCategories.length === 0) return null;
    return `${SPONSORBLOCK_API_BASE}/${prefix}?categories=${encodeURIComponent(
      JSON.stringify(validCategories),
    )}`;
  } catch {
    return null;
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

/** Deterministic skip-segment identity: trimmed uuid, else category:start-end. */
export function getSkipSegmentId(segment: SkipSegment): string {
  const rec = asRecord(segment);
  if (rec === null) return "unknown:0-0";
  const rawUuid = rec.uuid;
  if (typeof rawUuid === "string") {
    const trimmed = rawUuid.trim();
    if (trimmed.length > 0) return trimmed;
  }
  const category =
    typeof rec.category === "string" && rec.category.trim().length > 0
      ? rec.category
      : "unknown";
  const startMs =
    typeof rec.startMs === "number" && Number.isFinite(rec.startMs) ? rec.startMs : 0;
  const endMs = typeof rec.endMs === "number" && Number.isFinite(rec.endMs) ? rec.endMs : 0;
  return `${category}:${startMs}-${endMs}`;
}

/**
 * Drops invalid intervals and merges overlapping or touching ones, keeping
 * the earlier/wider segment's category and uuid (deterministic fallback uuid
 * when absent). Output is sorted by startMs ascending.
 */
export function mergeOverlappingSegments(segments: readonly SkipSegment[]): SkipSegment[] {
  try {
    if (!Array.isArray(segments)) return [];
    const normalized: SkipSegment[] = [];
    for (const raw of segments) {
      const rec = asRecord(raw);
      if (rec === null) continue;
      const startMs = rec.startMs;
      const endMs = rec.endMs;
      const category = rec.category;
      if (typeof startMs !== "number" || typeof endMs !== "number") continue;
      if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) continue;
      if (startMs < 0 || endMs <= startMs) continue;
      if (!isSponsorCategory(category)) continue;
      const rawUuid = rec.uuid;
      const uuid =
        typeof rawUuid === "string" && rawUuid.trim().length > 0
          ? rawUuid.trim()
          : `${category}:${startMs}-${endMs}`;
      normalized.push({ startMs, endMs, category, uuid });
    }

    normalized.sort((a, b) => a.startMs - b.startMs || b.endMs - a.endMs);

    const merged: SkipSegment[] = [];
    for (const segment of normalized) {
      const prev = merged[merged.length - 1];
      if (prev !== undefined && segment.startMs <= prev.endMs) {
        if (segment.endMs > prev.endMs) {
          merged[merged.length - 1] = {
            startMs: prev.startMs,
            endMs: segment.endMs,
            category: prev.category,
            uuid: prev.uuid,
          };
        }
        continue;
      }
      merged.push(segment);
    }
    return merged;
  } catch {
    return [];
  }
}

/**
 * Pure anti-loop guard: returns the first non-skipped segment containing
 * positionMs in [startMs, endMs), or null.
 */
export function findActiveSkipSegment(
  positionMs: number,
  segments: readonly SkipSegment[],
  skippedIds: ReadonlySet<string>,
): SkipSegment | null {
  try {
    if (typeof positionMs !== "number" || !Number.isFinite(positionMs) || positionMs < 0) {
      return null;
    }
    if (!Array.isArray(segments)) return null;
    for (const segment of segments) {
      const rec = asRecord(segment);
      if (rec === null) continue;
      const startMs = rec.startMs;
      const endMs = rec.endMs;
      if (typeof startMs !== "number" || typeof endMs !== "number") continue;
      if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) continue;
      if (positionMs >= startMs && positionMs < endMs) {
        const id = getSkipSegmentId(segment);
        if (skippedIds !== null && skippedIds !== undefined && skippedIds.has(id)) continue;
        return segment;
      }
    }
    return null;
  } catch {
    return null;
  }
}

function parseCategory(value: unknown): SponsorCategory | null {
  return isSponsorCategory(value) ? value : null;
}

/**
 * Parses an untrusted SponsorBlock skipSegments response. Filters locally for
 * exact entry.videoID === targetVideoId, validates category + [startSec, endSec]
 * tuples into integer milliseconds, and merges overlapping intervals.
 * Never throws; returns [] on anything malformed.
 */
export function parseSponsorBlockResponse(
  payload: unknown,
  targetVideoId: string,
  allowedCategories?: readonly SponsorCategory[],
): SkipSegment[] {
  try {
    if (typeof targetVideoId !== "string" || targetVideoId.length === 0) return [];
    const allowedSource =
      allowedCategories === undefined ? ALL_SPONSOR_CATEGORIES : allowedCategories;
    const allowed = new Set<SponsorCategory>(normalizeCategories(allowedSource));
    if (allowed.size === 0) return [];

    const entries: unknown[] = Array.isArray(payload)
      ? payload
      : payload !== null && typeof payload === "object"
        ? [payload]
        : [];
    const collected: SkipSegment[] = [];

    for (const entry of entries) {
      const rec = asRecord(entry);
      if (rec === null) continue;
      if (rec.videoID !== targetVideoId) continue;
      const rawSegments = rec.segments;
      if (!Array.isArray(rawSegments)) continue;

      for (const rawSegment of rawSegments) {
        const segRec = asRecord(rawSegment);
        if (segRec === null) continue;
        const category = parseCategory(segRec.category);
        if (category === null || !allowed.has(category)) continue;

        const tuple = segRec.segment;
        if (!Array.isArray(tuple) || tuple.length < 2) continue;
        const startSec = tuple[0];
        const endSec = tuple[1];
        if (typeof startSec !== "number" || typeof endSec !== "number") continue;
        if (!Number.isFinite(startSec) || !Number.isFinite(endSec)) continue;
        if (startSec < 0 || endSec <= startSec) continue;

        const startMs = Math.round(startSec * 1000);
        const endMs = Math.round(endSec * 1000);
        if (!Number.isSafeInteger(startMs) || !Number.isSafeInteger(endMs)) continue;
        if (startMs < 0 || endMs <= startMs) continue;

        const rawUuid = segRec.UUID !== undefined ? segRec.UUID : segRec.uuid;
        if (typeof rawUuid === "string" && rawUuid.trim().length > 0) {
          collected.push({ startMs, endMs, category, uuid: rawUuid.trim() });
        } else {
          collected.push({ startMs, endMs, category });
        }
      }
    }

    return mergeOverlappingSegments(collected);
  } catch {
    return [];
  }
}

/**
 * Validates an untrusted RYD votes payload: finite non-negative likes/dislikes
 * and a finite rating in [0, 5]. Returns null on anything invalid. Never throws.
 */
export function parseRydResponse(payload: unknown): RydStats | null {
  try {
    const rec = asRecord(payload);
    if (rec === null) return null;
    const likes = rec.likes;
    const dislikes = rec.dislikes;
    const rating = rec.rating;
    if (typeof likes !== "number" || !Number.isFinite(likes) || likes < 0) return null;
    if (typeof dislikes !== "number" || !Number.isFinite(dislikes) || dislikes < 0) return null;
    if (typeof rating !== "number" || !Number.isFinite(rating)) return null;
    if (rating < 0 || rating > 5) return null;
    return { likes, dislikes, rating };
  } catch {
    return null;
  }
}

const COMPACT_UNITS = [
  { divisor: 1000, suffix: "K" },
  { divisor: 1000000, suffix: "M" },
  { divisor: 1000000000, suffix: "B" },
] as const;

/** Compact vote count: 950 -> "950", 1250 -> "1.3K", 15000 -> "15K", 2500000 -> "2.5M". */
export function formatCompactCount(count: number): string {
  if (typeof count !== "number" || !Number.isFinite(count) || count <= 0) return "0";
  if (count < 999.5) return String(Math.round(count));

  let unitIndex = 0;
  let scaled = count / COMPACT_UNITS[0].divisor;
  while (unitIndex < COMPACT_UNITS.length - 1) {
    const rounded = Math.round(scaled * 10) / 10;
    if (rounded < 1000) break;
    unitIndex += 1;
    scaled = count / COMPACT_UNITS[unitIndex].divisor;
  }

  const rounded = Math.round(scaled * 10) / 10;
  let text = rounded.toFixed(1);
  if (text.endsWith(".0")) text = text.slice(0, -2);
  return `${text}${COMPACT_UNITS[unitIndex].suffix}`;
}

function sanitizeVoteCount(value: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

function roundOneDecimal(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * Formats RYD stats for UI labels. Zero votes -> 100% like / 0% dislike and
 * ratioLabel "—". Otherwise like/dislike percentages are complementary
 * one-decimal values and ratioLabel is "like% / dislike%".
 */
export function formatRydStats(stats: RydStats | null): {
  readonly likesLabel: string;
  readonly dislikesLabel: string;
  readonly ratioLabel: string;
  readonly likePercent: number;
  readonly dislikePercent: number;
} | null {
  try {
    if (stats === null || typeof stats !== "object") return null;
    const likes = sanitizeVoteCount(stats.likes);
    const dislikes = sanitizeVoteCount(stats.dislikes);
    const likesLabel = formatCompactCount(likes);
    const dislikesLabel = formatCompactCount(dislikes);
    const total = likes + dislikes;
    if (total === 0) {
      return {
        likesLabel,
        dislikesLabel,
        ratioLabel: "—",
        likePercent: 100,
        dislikePercent: 0,
      };
    }
    let rawLikePercent: number;
    if (Number.isFinite(total)) {
      rawLikePercent = roundOneDecimal((likes / total) * 100);
    } else {
      // Both counts are huge finite values; scale before dividing so the sum
      // cannot overflow to Infinity and collapse the ratio to 0%/100%.
      const maxVotes = Math.max(likes, dislikes);
      const scaledLikes = likes / maxVotes;
      const scaledDislikes = dislikes / maxVotes;
      const scaledTotal = scaledLikes + scaledDislikes;
      rawLikePercent =
        scaledTotal > 0 ? roundOneDecimal((scaledLikes / scaledTotal) * 100) : 100;
    }
    const likePercent = Math.min(100, Math.max(0, rawLikePercent));
    const dislikePercent = roundOneDecimal(100 - likePercent);
    return {
      likesLabel,
      dislikesLabel,
      ratioLabel: `${likePercent}% / ${dislikePercent}%`,
      likePercent,
      dislikePercent,
    };
  } catch {
    return null;
  }
}

export interface FetchClientOptions {
  readonly fetchImpl?: typeof fetch;
  readonly timeoutMs?: number;
  readonly nowMs?: () => number;
  readonly categories?: readonly SponsorCategory[];
  readonly bypassCache?: boolean;
}

// ---------------------------------------------------------------------------
// Bounded TTL caches
// ---------------------------------------------------------------------------

interface CacheEntry<T> {
  readonly value: T;
  readonly expiresAt: number;
}

const sponsorBlockCache = new Map<string, CacheEntry<SkipSegment[]>>();
const rydCache = new Map<string, CacheEntry<RydStats>>();

function cacheGet<T>(cache: Map<string, CacheEntry<T>>, key: string, nowMs: number): T | undefined {
  const entry = cache.get(key);
  if (entry === undefined) return undefined;
  if (nowMs >= entry.expiresAt) {
    cache.delete(key);
    return undefined;
  }
  return entry.value;
}

function cacheSet<T>(
  cache: Map<string, CacheEntry<T>>,
  key: string,
  value: T,
  nowMs: number,
): void {
  if (cache.has(key)) cache.delete(key);
  cache.set(key, { value, expiresAt: nowMs + CACHE_TTL_MS });
  if (cache.size > CACHE_MAX_ENTRIES) {
    for (const oldestKey of cache.keys()) {
      if (cache.size <= CACHE_MAX_ENTRIES) break;
      cache.delete(oldestKey);
    }
  }
}

function readNowMs(nowMs?: () => number): number {
  if (typeof nowMs !== "function") return Date.now();
  try {
    const value = nowMs();
    return typeof value === "number" && Number.isFinite(value) ? value : Date.now();
  } catch {
    return Date.now();
  }
}

function clampTimeout(timeoutMs: number | undefined, maxTimeoutMs: number): number {
  if (typeof timeoutMs !== "number" || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    return maxTimeoutMs;
  }
  return Math.min(timeoutMs, maxTimeoutMs);
}

function resolveFetchImpl(fetchImpl?: typeof fetch): typeof fetch | null {
  if (typeof fetchImpl === "function") return fetchImpl;
  const candidate = (globalThis as { fetch?: unknown }).fetch;
  return typeof candidate === "function" ? (candidate as typeof fetch) : null;
}

type JsonFetchResult =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false };

/**
 * GETs JSON with a hard AbortController + Promise.race timeout. Never throws,
 * never logs responses or errors.
 */
async function fetchJsonWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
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
      const response = await fetchImpl(url, {
        method: "GET",
        headers: { Accept: "application/json" },
        credentials: "omit",
        cache: "no-store",
        referrerPolicy: "no-referrer",
        signal: controller.signal,
      });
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

function cloneSegments(segments: readonly SkipSegment[]): SkipSegment[] {
  return segments.map((segment) =>
    segment.uuid !== undefined
      ? {
          startMs: segment.startMs,
          endMs: segment.endMs,
          category: segment.category,
          uuid: segment.uuid,
        }
      : { startMs: segment.startMs, endMs: segment.endMs, category: segment.category },
  );
}

/**
 * Fetches SponsorBlock segments for videoId using k-anonymity (4-hex-char
 * SHA-256 prefix), local exact-videoID filtering, interval merging, and a
 * bounded 30-minute TTL cache. Returns [] on any failure.
 */
export async function fetchSponsorBlockSegments(
  videoId: string,
  opts: FetchClientOptions = {},
): Promise<SkipSegment[]> {
  try {
    const normalizedId = normalizeVideoId(videoId);
    if (normalizedId === null) return [];
    const prefix = getSponsorBlockHashPrefix(normalizedId);
    if (prefix.length !== 4) return [];

    const rawCategories = opts.categories === undefined ? DEFAULT_SPONSOR_CATEGORIES : opts.categories;
    const categories = normalizeCategories(rawCategories);
    if (categories.length === 0) return [];

    const url = buildSponsorBlockUrl(normalizedId, categories);
    if (url === null) return [];

    const sortedCategories = [...categories].sort().join(",");
    const cacheKey = `${prefix}:${normalizedId}:${sortedCategories}`;

    if (opts.bypassCache !== true) {
      const cached = cacheGet(sponsorBlockCache, cacheKey, readNowMs(opts.nowMs));
      if (cached !== undefined) return cloneSegments(cached);
    }

    const fetchImpl = resolveFetchImpl(opts.fetchImpl);
    if (fetchImpl === null) return [];

    const timeoutMs = clampTimeout(opts.timeoutMs, SPONSORBLOCK_TIMEOUT_MS);
    const result = await fetchJsonWithTimeout(fetchImpl, url, timeoutMs);
    if (!result.ok) return [];

    const parsed = parseSponsorBlockResponse(result.value, normalizedId, categories);
    const stored = cloneSegments(parsed);
    cacheSet(sponsorBlockCache, cacheKey, stored, readNowMs(opts.nowMs));
    return cloneSegments(stored);
  } catch {
    return [];
  }
}

/**
 * Fetches Return YouTube Dislike stats with a strict <= 1500 ms timeout and a
 * bounded 30-minute TTL cache. Returns null on any failure.
 */
export async function fetchRydStats(
  videoId: string,
  opts: FetchClientOptions = {},
): Promise<RydStats | null> {
  try {
    const normalizedId = normalizeVideoId(videoId);
    if (normalizedId === null) return null;

    const cacheKey = normalizedId;
    if (opts.bypassCache !== true) {
      const cached = cacheGet(rydCache, cacheKey, readNowMs(opts.nowMs));
      if (cached !== undefined) return cached;
    }

    const fetchImpl = resolveFetchImpl(opts.fetchImpl);
    if (fetchImpl === null) return null;

    const url = `${RYD_API_BASE}?videoId=${encodeURIComponent(normalizedId)}`;
    const timeoutMs = clampTimeout(opts.timeoutMs, RYD_TIMEOUT_MS);
    const result = await fetchJsonWithTimeout(fetchImpl, url, timeoutMs);
    if (!result.ok) return null;

    const stats = parseRydResponse(result.value);
    if (stats === null) return null;
    cacheSet(rydCache, cacheKey, stats, readNowMs(opts.nowMs));
    return stats;
  } catch {
    return null;
  }
}

/** Clears both SponsorBlock and RYD caches (for tests). */
export function clearSponsorBlockRydCaches(): void {
  sponsorBlockCache.clear();
  rydCache.clear();
}

// ---------------------------------------------------------------------------
// Live SponsorBlock auto-skip loop, undo state, category toggles, and
// combined watch community fetch.
// ---------------------------------------------------------------------------

export interface AutoSkipEvent {
  readonly segment: SkipSegment;
  readonly segmentId: string;
  readonly fromMs: number;
  readonly toMs: number;
  readonly category: SponsorCategory;
  readonly message: string;
}

export interface AutoSkipLoopState {
  readonly enabled: boolean;
  readonly categories: readonly SponsorCategory[];
  readonly skippedIds: ReadonlySet<string>;
  readonly lastSkip: AutoSkipEvent | null;
  readonly rydStats: RydStats | null;
}

export interface AutoSkipEvaluation {
  readonly state: AutoSkipLoopState;
  readonly skipEvent: AutoSkipEvent | null;
  readonly seekToMs: number | null;
}

export interface WatchCommunityState {
  readonly segments: SkipSegment[];
  readonly rydStats: RydStats | null;
}

/** Concise user-facing label shown after an auto-skip. */
export function formatSkipMessage(category: SponsorCategory): string {
  switch (category) {
    case "sponsor":
      return "Skipped sponsor";
    case "intro":
      return "Skipped intro";
    case "outro":
      return "Skipped outro";
    case "selfpromo":
      return "Skipped self-promo";
    case "interaction":
      return "Skipped reminder";
    case "music_offtopic":
      return "Skipped non-music segment";
    default:
      return "Skipped segment";
  }
}

function toReadonlyStringSet(value: unknown): ReadonlySet<string> {
  if (value instanceof Set) return value as ReadonlySet<string>;
  return new Set<string>();
}

export function createAutoSkipLoopState(init?: {
  enabled?: boolean;
  categories?: readonly SponsorCategory[];
  rydStats?: RydStats | null;
}): AutoSkipLoopState {
  try {
    const enabled = init?.enabled === undefined ? true : Boolean(init.enabled);
    const categories =
      init?.categories === undefined
        ? [...DEFAULT_SPONSOR_CATEGORIES]
        : normalizeCategories(init.categories);
    const rydStats = init?.rydStats === undefined ? null : init.rydStats;
    return {
      enabled,
      categories,
      skippedIds: new Set<string>(),
      lastSkip: null,
      rydStats,
    };
  } catch {
    return {
      enabled: true,
      categories: [...DEFAULT_SPONSOR_CATEGORIES],
      skippedIds: new Set<string>(),
      lastSkip: null,
      rydStats: null,
    };
  }
}

export function setAutoSkipEnabled(state: AutoSkipLoopState, enabled: boolean): AutoSkipLoopState {
  return { ...state, enabled: Boolean(enabled) };
}

/** Immutable category setter: dedupes and drops invalid categories. */
export function setAutoSkipCategories(
  state: AutoSkipLoopState,
  categories: readonly SponsorCategory[],
): AutoSkipLoopState {
  try {
    return { ...state, categories: normalizeCategories(categories) };
  } catch {
    return { ...state, categories: [] };
  }
}

/** Immutable toggle of a single category; invalid categories are ignored. */
export function toggleSponsorCategory(
  categories: readonly SponsorCategory[],
  category: SponsorCategory,
): SponsorCategory[] {
  try {
    const current = normalizeCategories(categories);
    if (!isSponsorCategory(category)) return current;
    if (current.includes(category)) {
      return current.filter((item) => item !== category);
    }
    return [...current, category];
  } catch {
    return [];
  }
}

/**
 * Pure auto-skip step. Returns the next state plus an optional skip event and
 * seek target. Honors enabled flag, category filter and the anti-loop skipped
 * id set. Never mutates the input state or set, and never throws.
 */
export function evaluateAutoSkipStep(
  state: AutoSkipLoopState,
  positionMs: number,
  segments: readonly SkipSegment[],
): AutoSkipEvaluation {
  try {
    if (!state.enabled) {
      return { state, skipEvent: null, seekToMs: null };
    }

    const categories = normalizeCategories(state.categories);
    if (categories.length === 0) {
      return { state, skipEvent: null, seekToMs: null };
    }
    const allowed = new Set<SponsorCategory>(categories);

    if (!Array.isArray(segments)) {
      return { state, skipEvent: null, seekToMs: null };
    }
    const filtered: SkipSegment[] = [];
    for (const segment of segments) {
      const rec = asRecord(segment);
      if (rec === null) continue;
      const category = rec.category;
      if (!isSponsorCategory(category)) continue;
      if (!allowed.has(category)) continue;
      filtered.push(segment);
    }

    const skippedIds = toReadonlyStringSet(state.skippedIds);
    const active = findActiveSkipSegment(positionMs, filtered, skippedIds);
    if (active === null) {
      return { state, skipEvent: null, seekToMs: null };
    }

    const segmentId = getSkipSegmentId(active);
    const nextSkippedIds = new Set<string>(skippedIds);
    nextSkippedIds.add(segmentId);

    const category = active.category;
    const fromMs = Math.max(0, Math.floor(positionMs));
    const toMs = active.endMs;
    const skipEvent: AutoSkipEvent = {
      segment: active,
      segmentId,
      fromMs,
      toMs,
      category,
      message: formatSkipMessage(category),
    };
    const nextState: AutoSkipLoopState = {
      ...state,
      categories,
      skippedIds: nextSkippedIds,
      lastSkip: skipEvent,
    };
    return { state: nextState, skipEvent, seekToMs: active.endMs };
  } catch {
    return { state, skipEvent: null, seekToMs: null };
  }
}

/**
 * Reverts the last auto-skip seek target while keeping the segment id in
 * skippedIds so seeking back does not immediately trigger the same skip again.
 */
export function undoAutoSkip(state: AutoSkipLoopState): {
  readonly state: AutoSkipLoopState;
  readonly seekToMs: number | null;
} {
  try {
    const lastSkip = state.lastSkip;
    if (lastSkip === null || lastSkip === undefined) {
      return { state, seekToMs: null };
    }
    const nextSkippedIds = new Set<string>(toReadonlyStringSet(state.skippedIds));
    nextSkippedIds.add(lastSkip.segmentId);
    const nextState: AutoSkipLoopState = {
      ...state,
      skippedIds: nextSkippedIds,
      lastSkip: null,
    };
    return { state: nextState, seekToMs: lastSkip.fromMs };
  } catch {
    return { state, seekToMs: null };
  }
}

export function dismissLastSkip(state: AutoSkipLoopState): AutoSkipLoopState {
  if (state.lastSkip === null || state.lastSkip === undefined) return state;
  return { ...state, lastSkip: null };
}

export function setWatchRydStats(state: AutoSkipLoopState, stats: RydStats | null): AutoSkipLoopState {
  return { ...state, rydStats: stats === null || stats === undefined ? null : stats };
}

/**
 * Fetches SponsorBlock segments and RYD stats concurrently. Never throws;
 * each source falls back independently to [] / null.
 */
export async function fetchWatchCommunityState(
  videoId: string,
  opts: FetchClientOptions = {},
): Promise<WatchCommunityState> {
  try {
    const [segmentsResult, rydResult] = await Promise.allSettled([
      fetchSponsorBlockSegments(videoId, opts),
      fetchRydStats(videoId, opts),
    ]);
    const segments =
      segmentsResult.status === "fulfilled" && Array.isArray(segmentsResult.value)
        ? segmentsResult.value
        : [];
    const rydStats =
      rydResult.status === "fulfilled" && rydResult.value !== null && rydResult.value !== undefined
        ? rydResult.value
        : null;
    return { segments, rydStats };
  } catch {
    return { segments: [], rydStats: null };
  }
}
