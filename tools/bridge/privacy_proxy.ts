/**
 * Opt-in privacy proxy (Piped / Invidious) instance validation + DeArrow
 * k-anonymous branding client for the local dev media bridge.
 *
 * Privacy / safety invariants:
 * - Proxy instance URLs are strict HTTPS origins only; SSRF hosts (loopback,
 *   RFC1918, link-local, metadata, CGNAT, numeric/hex IPv4, IPv6 literals,
 *   internal suffixes, non-443 ports) are rejected before any network call.
 * - DeArrow requests send ONLY the 4-hex-character SHA-256 prefix of the video
 *   id. The full video id never appears in a URL or log line.
 * - All network failures (timeout, redirect, non-2xx, malformed JSON, network
 *   errors) degrade gracefully to null / ok:false and never throw.
 */

import { createHash } from "node:crypto";

import { isPrivateOrLoopbackIp } from "./security";

export type PrivacyProxyKind = "none" | "piped" | "invidious";

export type PrivacyProxyInstance = {
  id: string;
  kind: "piped" | "invidious";
  name: string;
  baseUrl: string;
  region?: string;
  official?: boolean;
};

export type PrivacyProxyHealthResult = {
  ok: boolean;
  kind: "piped" | "invidious";
  baseUrl: string;
  latencyMs: number;
  status?: number;
  version?: string;
  error?: string;
  checkedAtMs: number;
};

export const DEFAULT_PRIVACY_PROXY_TIMEOUT_MS = 3000;
export const DEFAULT_PRIVACY_PROXY_MAX_URL_LEN = 512;
export const DEFAULT_HEALTH_CACHE_TTL_MS = 60_000;
export const DEFAULT_HEALTH_CACHE_MAX_ENTRIES = 64;

export type HealthProbeCache = {
  get(key: string, nowMs?: number): PrivacyProxyHealthResult | undefined;
  set(key: string, value: PrivacyProxyHealthResult, nowMs?: number): void;
  delete(key: string): void;
  clear(): void;
  readonly size: number;
};

export interface CreateHealthProbeCacheOptions {
  maxEntries?: number;
  ttlMs?: number;
}

/** In-memory LRU cache with fixed TTL for proxy instance health-probe results. */
export function createHealthProbeCache(opts: CreateHealthProbeCacheOptions = {}): HealthProbeCache {
  const maxEntries =
    Number.isInteger(opts.maxEntries) && (opts.maxEntries as number) > 0
      ? (opts.maxEntries as number)
      : DEFAULT_HEALTH_CACHE_MAX_ENTRIES;
  const ttlMs =
    typeof opts.ttlMs === "number" && Number.isFinite(opts.ttlMs) && opts.ttlMs >= 0
      ? opts.ttlMs
      : DEFAULT_HEALTH_CACHE_TTL_MS;
  const store = new Map<string, { value: PrivacyProxyHealthResult; expiresAtMs: number }>();
  return {
    get(key, nowMs = Date.now()) {
      const entry = store.get(key);
      if (!entry) return undefined;
      if (entry.expiresAtMs <= nowMs) {
        store.delete(key);
        return undefined;
      }
      store.delete(key);
      store.set(key, entry);
      return entry.value;
    },
    set(key, value, nowMs = Date.now()) {
      if (store.has(key)) store.delete(key);
      store.set(key, { value, expiresAtMs: nowMs + ttlMs });
      while (store.size > maxEntries) {
        const oldest = store.keys().next();
        if (oldest.done) break;
        store.delete(oldest.value);
      }
    },
    delete(key) {
      store.delete(key);
    },
    clear() {
      store.clear();
    },
    get size() {
      return store.size;
    },
  };
}

/** Curated HTTPS-only public Piped & Invidious instances. */
export const DEFAULT_PRIVACY_PROXY_INSTANCES: readonly PrivacyProxyInstance[] = [
  {
    id: "piped-kavin",
    kind: "piped",
    name: "Piped (Kavin)",
    baseUrl: "https://pipedapi.kavin.rocks",
    region: "US",
    official: true,
  },
  {
    id: "piped-adminforge",
    kind: "piped",
    name: "Piped (AdminForge)",
    baseUrl: "https://pipedapi.adminforge.de",
    region: "DE",
  },
  {
    id: "piped-reallyaweso",
    kind: "piped",
    name: "Piped (reallyaweso.me)",
    baseUrl: "https://pipedapi.reallyaweso.me",
    region: "US",
  },
  {
    id: "invidious-yewtu",
    kind: "invidious",
    name: "Invidious (yewtu.be)",
    baseUrl: "https://yewtu.be",
    region: "NL",
    official: true,
  },
  {
    id: "invidious-nadeko",
    kind: "invidious",
    name: "Invidious (nadeko.net)",
    baseUrl: "https://inv.nadeko.net",
    region: "US",
  },
  {
    id: "invidious-nerdvpn",
    kind: "invidious",
    name: "Invidious (nerdvpn.de)",
    baseUrl: "https://invidious.nerdvpn.de",
    region: "DE",
  },
];

const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const WHITESPACE_RE = /\s/;
const HOSTNAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const NUMERIC_LABEL_RE = /^(?:0x[0-9a-f]+|0[0-7]*|[1-9]\d*)$/i;
const BLOCKED_SUFFIXES = [".localhost", ".local", ".internal", ".home.arpa"] as const;

export type ProxyUrlValidation =
  | { ok: true; url: string; hostname: string }
  | { ok: false; error: string };

function isIpLiteralHost(host: string): boolean {
  if (host.includes(":") || host.startsWith("[") || host.endsWith("]")) return true;
  const labels = host.split(".");
  // A hostname whose every label is numeric (decimal/octal/hex) is an IPv4
  // literal in some encoding (8.8.8.8, 127.1, 0x7f.0.0.1, ...).
  if (labels.length > 0 && labels.every((label) => NUMERIC_LABEL_RE.test(label))) return true;
  return isPrivateOrLoopbackIp(host);
}

/**
 * Validates a proxy instance URL: strict HTTPS origin, no credentials, no
 * query/fragment, no backslash/whitespace/control chars, default port 443
 * only, and no SSRF-able host. Normalizes to an origin with no trailing slash.
 */
export function validateProxyInstanceUrl(raw: unknown): ProxyUrlValidation {
  if (typeof raw !== "string" || raw.length === 0) {
    return { ok: false, error: "proxy url must be a non-empty string" };
  }
  if (raw.length > DEFAULT_PRIVACY_PROXY_MAX_URL_LEN) {
    return { ok: false, error: "proxy url is too long" };
  }
  if (raw !== raw.trim()) {
    return { ok: false, error: "proxy url must not contain surrounding whitespace" };
  }
  if (CONTROL_CHAR_RE.test(raw) || WHITESPACE_RE.test(raw)) {
    return { ok: false, error: "proxy url must not contain whitespace or control characters" };
  }
  if (raw.includes("\\")) {
    return { ok: false, error: "proxy url must not contain backslashes" };
  }
  if (raw.includes("?")) {
    return { ok: false, error: "proxy url must not contain a query string" };
  }
  if (raw.includes("#")) {
    return { ok: false, error: "proxy url must not contain a fragment" };
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw) && !/^https:/i.test(raw)) {
    return { ok: false, error: "proxy url must use https://" };
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return { ok: false, error: "proxy url is malformed" };
  }
  if (parsed.protocol !== "https:") {
    return { ok: false, error: "proxy url must use https://" };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "proxy url must not contain credentials" };
  }
  if (parsed.search || parsed.hash) {
    return { ok: false, error: "proxy url must not contain a query string or fragment" };
  }
  if (parsed.port !== "") {
    return { ok: false, error: "proxy url must use the default https port (443)" };
  }
  let hostname = parsed.hostname.toLowerCase();
  if (hostname.startsWith("[") || hostname.includes(":") || hostname.includes("%")) {
    return { ok: false, error: "proxy url host must not be an IPv6 literal" };
  }
  if (hostname.endsWith(".") || hostname.startsWith(".") || hostname.includes("..")) {
    return { ok: false, error: "proxy url host is malformed" };
  }
  if (hostname === "localhost" || BLOCKED_SUFFIXES.some((suffix) => hostname.endsWith(suffix))) {
    return { ok: false, error: "proxy url host is blocked (internal/loopback host)" };
  }
  const labels = hostname.split(".");
  if (labels.length < 2) {
    return { ok: false, error: "proxy url host must be a fully qualified domain name" };
  }
  if (!HOSTNAME_RE.test(hostname)) {
    return { ok: false, error: "proxy url host is not a valid domain name" };
  }
  if (isIpLiteralHost(hostname)) {
    return { ok: false, error: "proxy url host must not be an IP literal or private address" };
  }
  return { ok: true, url: `https://${hostname}`, hostname };
}

export type PrivacyProxySelection =
  | { ok: true; kind: "piped" | "invidious"; instance: PrivacyProxyInstance; url: string; hostname: string }
  | { ok: false; disabled: boolean; error: string };

export interface SelectProxyInstanceOptions {
  kind: PrivacyProxyKind;
  customUrl?: string;
  instanceId?: string;
  instances?: readonly PrivacyProxyInstance[];
}

/** Resolves an opt-in proxy selection to a validated instance origin. */
export function selectProxyInstance(opts: SelectProxyInstanceOptions): PrivacyProxySelection {
  const kind = opts?.kind;
  if (kind === "none" || kind === undefined || kind === null) {
    return { ok: false, disabled: true, error: "privacy proxy is disabled" };
  }
  if (kind !== "piped" && kind !== "invidious") {
    return { ok: false, disabled: false, error: "unknown privacy proxy kind" };
  }
  if (opts.customUrl !== undefined && opts.customUrl !== null && opts.customUrl !== "") {
    const validated = validateProxyInstanceUrl(opts.customUrl);
    if (!validated.ok) {
      return { ok: false, disabled: false, error: validated.error };
    }
    const instance: PrivacyProxyInstance = {
      id: "custom",
      kind,
      name: validated.hostname,
      baseUrl: validated.url,
    };
    return { ok: true, kind, instance, url: validated.url, hostname: validated.hostname };
  }
  const pool = opts.instances ?? DEFAULT_PRIVACY_PROXY_INSTANCES;
  let selected: PrivacyProxyInstance | undefined;
  if (opts.instanceId !== undefined && opts.instanceId !== null && opts.instanceId !== "") {
    selected = pool.find((candidate) => candidate.id === opts.instanceId);
    if (!selected) {
      return { ok: false, disabled: false, error: `unknown proxy instance id: ${opts.instanceId}` };
    }
    if (selected.kind !== kind) {
      return { ok: false, disabled: false, error: "proxy instance does not match the requested kind" };
    }
  } else {
    selected = pool.find((candidate) => candidate.kind === kind);
    if (!selected) {
      return { ok: false, disabled: false, error: `no curated ${kind} instance available` };
    }
  }
  const validated = validateProxyInstanceUrl(selected.baseUrl);
  if (!validated.ok) {
    return { ok: false, disabled: false, error: `invalid instance url: ${validated.error}` };
  }
  return {
    ok: true,
    kind,
    instance: { ...selected, baseUrl: validated.url },
    url: validated.url,
    hostname: validated.hostname,
  };
}

const MAX_ERROR_LEN = 160;

/** Removes URLs, credentials, cookies, and raw tokens from error text before surfacing. */
export function redactProxyErrorText(raw: unknown): string {
  if (typeof raw !== "string" || raw.length === 0) return "";
  const sanitized = raw
    .replace(/https?:\/\/\S+/gi, "[url]")
    .replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, "[url]")
    .replace(/\b(?:Bearer|Basic|SAPISIDHASH)\s+\S+/gi, "[redacted]")
    .replace(/\b(?:Set-Cookie|Cookie)\s*:\s*[^|\r\n]+/gi, "[cookie-redacted]")
    .replace(/\b(?:SAPISID|__Secure-[A-Za-z0-9_-]+|__Host-[A-Za-z0-9_-]+|SID|HSID|SSID|APISID|LOGIN_INFO)=[^;\s"'&]+/gi, "[cookie-redacted]")
    .replace(/[A-Za-z0-9._~+/=-]{32,}/g, "[redacted]")
    .replace(/\s+/g, " ")
    .trim();
  if (!sanitized) return "";
  return sanitized.length > MAX_ERROR_LEN ? `${sanitized.slice(0, MAX_ERROR_LEN - 3)}...` : sanitized;
}

// ---------------------------------------------------------------------------
// Local-only watch history guard
// ---------------------------------------------------------------------------

export const WATCH_HISTORY_MODE_SETTING_KEY = "watchHistoryMode";
export const WATCH_HISTORY_PAUSED_SETTING_KEY = "watchHistoryPaused";

export type WatchHistoryMode = "local_only" | "paused" | "upstream";

const WATCH_HISTORY_EXACT_ENDPOINTS = new Set([
  "history",
  "stats/watchtime",
  "stats/playback",
  "ptracking",
]);

/**
 * Resolves the effective watch-history mode from persisted settings.
 * Fail-closed default is "local_only" so watch-history pings never go upstream
 * unless explicitly opted in.
 */
export function resolveWatchHistoryMode(settings?: Record<string, unknown> | null): WatchHistoryMode {
  if (!settings || typeof settings !== "object") return "local_only";
  if (settings[WATCH_HISTORY_PAUSED_SETTING_KEY] === true) return "paused";
  const rawMode = settings[WATCH_HISTORY_MODE_SETTING_KEY];
  if (rawMode === "paused") return "paused";
  if (rawMode === "upstream") return "upstream";
  return "local_only";
}

/** True when an InnerTube endpoint would send watch-history/playback pings upstream. */
export function isWatchHistoryEndpoint(endpoint: unknown): boolean {
  if (typeof endpoint !== "string") return false;
  const normalized = endpoint.trim().toLowerCase().replace(/^\/+/, "");
  if (WATCH_HISTORY_EXACT_ENDPOINTS.has(normalized)) return true;
  return normalized.startsWith("history/") || normalized.startsWith("stats/watchtime");
}

/**
 * Returns true when an upstream watch-history request must be blocked because
 * watch history is in local-only or paused mode.
 */
export function shouldBlockUpstreamWatchHistory(
  endpoint: unknown,
  settings?: Record<string, unknown> | null,
): boolean {
  if (!isWatchHistoryEndpoint(endpoint)) return false;
  return resolveWatchHistoryMode(settings) !== "upstream";
}

class TimeoutError extends Error {
  constructor() {
    super("request timed out");
    this.name = "TimeoutError";
  }
}

async function fetchWithBoundedTimeout(
  fetchFn: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const effectiveTimeout = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_PRIVACY_PROXY_TIMEOUT_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      try {
        controller.abort();
      } catch {
        // ignore abort errors
      }
      reject(new TimeoutError());
    }, effectiveTimeout);
  });
  try {
    const fetchPromise = Promise.resolve().then(() =>
      fetchFn(url, { ...init, signal: controller.signal }),
    );
    return await Promise.race([fetchPromise, timeoutPromise]);
  } catch (err) {
    if (timedOut) throw new TimeoutError();
    throw err;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export interface CheckInstanceHealthOptions {
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  nowMs?: () => number;
  cache?: HealthProbeCache;
  forceRefresh?: boolean;
}

/** Probes a Piped or Invidious instance health endpoint. Invalid URLs never fetch. */
export async function checkInstanceHealth(
  instance: { kind: "piped" | "invidious"; baseUrl: string },
  opts: CheckInstanceHealthOptions = {},
): Promise<PrivacyProxyHealthResult> {
  const nowFn = opts.nowMs ?? Date.now;
  const checkedAtMs = nowFn();
  const kind = instance?.kind;
  const kindValid = kind === "piped" || kind === "invidious";
  const validated = validateProxyInstanceUrl(instance?.baseUrl);
  if (!kindValid || !validated.ok) {
    return {
      ok: false,
      kind: kind === "piped" || kind === "invidious" ? kind : "piped",
      baseUrl: "",
      latencyMs: 0,
      error: !kindValid ? "invalid proxy kind" : (validated as { ok: false; error: string }).error,
      checkedAtMs,
    };
  }
  const baseUrl = validated.url;
  const cacheKey = `${kind}:${baseUrl}`;
  if (opts.cache && !opts.forceRefresh) {
    const cached = opts.cache.get(cacheKey, checkedAtMs);
    if (cached !== undefined) return cached;
  }
  const probeUrl = kind === "invidious" ? `${baseUrl}/api/v1/stats` : `${baseUrl}/healthcheck`;
  const fetchFn = opts.fetchFn ?? fetch;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_PRIVACY_PROXY_TIMEOUT_MS;
  const startedAt = nowFn();
  const storeResult = (result: PrivacyProxyHealthResult): PrivacyProxyHealthResult => {
    if (opts.cache) opts.cache.set(cacheKey, result, result.checkedAtMs);
    return result;
  };
  try {
    const response = await fetchWithBoundedTimeout(
      fetchFn,
      probeUrl,
      {
        method: "GET",
        redirect: "manual",
        headers: { Accept: "application/json" },
      },
      timeoutMs,
    );
    const latencyMs = Math.max(0, nowFn() - startedAt);
    if (response.type === "opaqueredirect" || response.redirected) {
      return storeResult({
        ok: false,
        kind,
        baseUrl,
        latencyMs,
        status: response.status,
        error: "redirect rejected",
        checkedAtMs,
      });
    }
    if (response.status >= 300 && response.status < 400) {
      return storeResult({
        ok: false,
        kind,
        baseUrl,
        latencyMs,
        status: response.status,
        error: "redirect rejected",
        checkedAtMs,
      });
    }
    if (!response.ok) {
      return storeResult({
        ok: false,
        kind,
        baseUrl,
        latencyMs,
        status: response.status,
        error: `http status ${response.status}`,
        checkedAtMs,
      });
    }
    let version: string | undefined;
    try {
      const body = (await response.json()) as unknown;
      if (body && typeof body === "object" && !Array.isArray(body)) {
        const rec = body as Record<string, unknown>;
        if (typeof rec.version === "string") version = rec.version.slice(0, 64);
        else if (rec.version && typeof rec.version === "object") {
          const nested = (rec.version as Record<string, unknown>).version;
          if (typeof nested === "string") version = nested.slice(0, 64);
        }
      }
    } catch {
      // A 2xx with non-JSON body still counts as reachable.
    }
    return storeResult({
      ok: true,
      kind,
      baseUrl,
      latencyMs,
      status: response.status,
      version,
      checkedAtMs,
    });
  } catch (err) {
    const latencyMs = Math.max(0, nowFn() - startedAt);
    const message = err instanceof TimeoutError
      ? "request timed out"
      : redactProxyErrorText(err instanceof Error ? err.message : String(err)) || "network error";
    return storeResult({
      ok: false,
      kind,
      baseUrl,
      latencyMs,
      error: message,
      checkedAtMs,
    });
  }
}

// ---------------------------------------------------------------------------
// DeArrow k-anonymous branding client
// ---------------------------------------------------------------------------

export const DEARROW_API_BASE = "https://sponsor.ajay.app/api/branding";
export const DEARROW_TIMEOUT_MS = 1500;
export const DEARROW_CACHE_MAX_ENTRIES = 256;
export const DEARROW_CACHE_TTL_MS = 30 * 60 * 1000;

export type DeArrowBranding = {
  title: string | null;
  thumbnailTimestampSec: number | null;
  locked: boolean;
  casual: boolean;
  original: boolean;
  votes: number;
};

export type DeArrowCache = {
  get(videoId: string, nowMs?: number): DeArrowBranding | undefined;
  set(videoId: string, value: DeArrowBranding, nowMs?: number): void;
  delete(videoId: string): void;
  clear(): void;
  readonly size: number;
};

export interface CreateDeArrowCacheOptions {
  maxEntries?: number;
  ttlMs?: number;
}

/** Small in-memory LRU cache with a fixed TTL for DeArrow branding. */
export function createDeArrowCache(opts: CreateDeArrowCacheOptions = {}): DeArrowCache {
  const maxEntries =
    Number.isInteger(opts.maxEntries) && (opts.maxEntries as number) > 0
      ? (opts.maxEntries as number)
      : DEARROW_CACHE_MAX_ENTRIES;
  const ttlMs =
    typeof opts.ttlMs === "number" && Number.isFinite(opts.ttlMs) && opts.ttlMs >= 0
      ? opts.ttlMs
      : DEARROW_CACHE_TTL_MS;
  const store = new Map<string, { value: DeArrowBranding; expiresAtMs: number }>();
  return {
    get(videoId, nowMs = Date.now()) {
      const entry = store.get(videoId);
      if (!entry) return undefined;
      if (entry.expiresAtMs <= nowMs) {
        store.delete(videoId);
        return undefined;
      }
      // Refresh LRU order.
      store.delete(videoId);
      store.set(videoId, entry);
      return entry.value;
    },
    set(videoId, value, nowMs = Date.now()) {
      if (store.has(videoId)) store.delete(videoId);
      store.set(videoId, { value, expiresAtMs: nowMs + ttlMs });
      while (store.size > maxEntries) {
        const oldest = store.keys().next();
        if (oldest.done) break;
        store.delete(oldest.value);
      }
    },
    delete(videoId) {
      store.delete(videoId);
    },
    clear() {
      store.clear();
    },
    get size() {
      return store.size;
    },
  };
}

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const TITLE_FORMAT_PREFIX_RE = /^>+\s?/;

/** First 4 lowercase hex chars of the SHA-256 of the video id (k-anonymity). */
export function sha256HexPrefix4(videoId: string): string {
  return createHash("sha256").update(String(videoId), "utf8").digest("hex").slice(0, 4).toLowerCase();
}

type RawTitle = {
  title?: unknown;
  original?: unknown;
  locked?: unknown;
  votes?: unknown;
  casual?: unknown;
};

type RawThumbnail = {
  timestamp?: unknown;
  original?: unknown;
  locked?: unknown;
  votes?: unknown;
  casual?: unknown;
};

function asArray<T>(value: unknown): T[] {
  if (Array.isArray(value)) return value as T[];
  if (value && typeof value === "object") return [value as T];
  return [];
}

function cleanTitle(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const stripped = raw.replace(TITLE_FORMAT_PREFIX_RE, "").replace(/\s+/g, " ").trim();
  if (stripped.length === 0 || stripped.length > 300) return null;
  return stripped;
}

function toVotes(raw: unknown): number {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  return 0;
}

function isFlagSet(raw: unknown): boolean {
  return raw === true;
}

function selectBestTitle(entry: Record<string, unknown>): {
  title: string | null;
  locked: boolean;
  votes: number;
} {
  const candidates: Array<{ title: string; locked: boolean; votes: number; order: number }> = [];
  const rawTitles = asArray<RawTitle>(entry.titles);
  for (let i = 0; i < rawTitles.length; i++) {
    const item = rawTitles[i]!;
    if (!item || typeof item !== "object") continue;
    if (isFlagSet(item.original) || isFlagSet(item.casual)) continue;
    const clean = cleanTitle(item.title);
    if (clean === null) continue;
    candidates.push({
      title: clean,
      locked: isFlagSet(item.locked),
      votes: toVotes(item.votes),
      order: i,
    });
  }
  if (candidates.length === 0) return { title: null, locked: false, votes: 0 };
  candidates.sort((a, b) => {
    if (a.locked !== b.locked) return a.locked ? -1 : 1;
    if (b.votes !== a.votes) return b.votes - a.votes;
    return a.order - b.order;
  });
  const best = candidates[0]!;
  return { title: best.title, locked: best.locked, votes: best.votes };
}

function selectBestThumbnail(entry: Record<string, unknown>): {
  timestampSec: number | null;
  locked: boolean;
  votes: number;
} {
  const candidates: Array<{ timestampSec: number; locked: boolean; votes: number; order: number }> = [];
  const rawThumbs = asArray<RawThumbnail>(entry.thumbnails);
  for (let i = 0; i < rawThumbs.length; i++) {
    const item = rawThumbs[i]!;
    if (!item || typeof item !== "object") continue;
    if (isFlagSet(item.original) || isFlagSet(item.casual)) continue;
    if (typeof item.timestamp !== "number" || !Number.isFinite(item.timestamp) || item.timestamp < 0) continue;
    candidates.push({
      timestampSec: item.timestamp,
      locked: isFlagSet(item.locked),
      votes: toVotes(item.votes),
      order: i,
    });
  }
  if (candidates.length === 0) return { timestampSec: null, locked: false, votes: 0 };
  candidates.sort((a, b) => {
    if (a.locked !== b.locked) return a.locked ? -1 : 1;
    if (b.votes !== a.votes) return b.votes - a.votes;
    return a.order - b.order;
  });
  const best = candidates[0]!;
  return { timestampSec: best.timestampSec, locked: best.locked, votes: best.votes };
}

export interface FetchDeArrowOptions {
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  apiBase?: string;
  cache?: DeArrowCache;
  nowMs?: number;
}

function resolveDeArrowApiBase(raw: string | undefined): string {
  const base = typeof raw === "string" && raw.trim().length > 0 ? raw.trim() : DEARROW_API_BASE;
  return base.replace(/\/+$/, "");
}

/**
 * Fetches DeArrow branding for a video using only the 4-hex-char SHA-256
 * prefix. The full video id never leaves the device. Returns null on any
 * failure instead of throwing or logging.
 */
export async function fetchDeArrowBranding(
  videoId: string,
  opts: FetchDeArrowOptions = {},
): Promise<DeArrowBranding | null> {
  if (typeof videoId !== "string" || !VIDEO_ID_RE.test(videoId)) return null;
  const nowMs = opts.nowMs ?? Date.now();
  if (opts.cache) {
    const cached = opts.cache.get(videoId, nowMs);
    if (cached !== undefined) return cached;
  }
  const prefix = sha256HexPrefix4(videoId);
  const apiBase = resolveDeArrowApiBase(opts.apiBase);
  const url = `${apiBase}/${prefix}`;
  const fetchFn = opts.fetchFn ?? fetch;
  const timeoutMs = opts.timeoutMs ?? DEARROW_TIMEOUT_MS;
  try {
    const response = await fetchWithBoundedTimeout(
      fetchFn,
      url,
      {
        method: "GET",
        redirect: "manual",
        headers: { Accept: "application/json" },
      },
      timeoutMs,
    );
    if (response.type === "opaqueredirect" || response.redirected) return null;
    if (response.status >= 300 && response.status < 400) return null;
    if (!response.ok) return null;
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      return null;
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) return null;
    const branding = (body as Record<string, unknown>).branding;
    if (!branding || typeof branding !== "object" || Array.isArray(branding)) return null;
    const map = branding as Record<string, unknown>;
    // Local exact-key match: the response covers all ids sharing the prefix.
    if (!Object.prototype.hasOwnProperty.call(map, videoId)) return null;
    const rawEntry = map[videoId];
    if (!rawEntry || typeof rawEntry !== "object" || Array.isArray(rawEntry)) return null;
    const entry = rawEntry as Record<string, unknown>;
    const bestTitle = selectBestTitle(entry);
    const bestThumb = selectBestThumbnail(entry);
    if (bestTitle.title === null && bestThumb.timestampSec === null) return null;
    const result: DeArrowBranding = {
      title: bestTitle.title,
      thumbnailTimestampSec: bestThumb.timestampSec,
      locked: bestTitle.title !== null ? bestTitle.locked : bestThumb.locked,
      casual: false,
      original: false,
      votes: bestTitle.title !== null ? bestTitle.votes : bestThumb.votes,
    };
    if (opts.cache) opts.cache.set(videoId, result, nowMs);
    return result;
  } catch {
    return null;
  }
}
