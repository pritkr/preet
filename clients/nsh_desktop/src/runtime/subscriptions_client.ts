// Typed loopback bridge client for /subscriptions/* routes on dev_media_bridge.
// Zero node:* imports, zero logging, strict Bearer auth, timeout/abort handling,
// and strict JSON validation. Safe in both Bun and NSH QuickJS.

export type SubscriptionsClientErrorCode =
  | "invalid_config"
  | "invalid_input"
  | "aborted"
  | "timeout"
  | "http_error"
  | "network_error"
  | "malformed_json"
  | "invalid_response";

export class SubscriptionsClientError extends Error {
  readonly code: SubscriptionsClientErrorCode;
  readonly status?: number;

  constructor(code: SubscriptionsClientErrorCode, message: string, status?: number) {
    super(message);
    this.name = "SubscriptionsClientError";
    this.code = code;
    if (status !== undefined) this.status = status;
  }
}

export type ChannelTab = "videos" | "shorts" | "live" | "playlists" | "community";
export type SubscriptionFeedSource = "innertube" | "rss" | "empty";
export type SubscriptionExportFormat = "json" | "opml" | "newpipe";
export type SubscriptionImportFormat = "auto" | "opml" | "json";

export interface SubscribedChannel {
  readonly channelId: string;
  readonly title?: string;
  readonly url?: string;
  readonly addedAtMs: number;
}

export interface ChannelGroup {
  readonly id: string;
  readonly name: string;
  readonly icon?: string;
  readonly channelIds: readonly string[];
  readonly notifyEnabled: boolean;
  readonly sortOrder: number;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
}

export interface SubscriptionFeedItem {
  readonly videoId: string;
  readonly title: string;
  readonly kind: "video" | "short";
  readonly url: string;
  readonly channelId?: string;
  readonly channelTitle?: string;
  readonly publishedText?: string;
  readonly publishedAtMs?: number;
  readonly thumbnailUrl?: string;
  readonly durationText?: string;
  readonly viewCountText?: string;
  readonly isLive?: boolean;
  readonly seen: boolean;
}

export interface SubscriptionFeedResponse {
  readonly ok: true;
  readonly source: SubscriptionFeedSource;
  readonly authenticated: boolean;
  readonly items: readonly SubscriptionFeedItem[];
  readonly continuation?: string;
  readonly unreadCount: number;
  readonly groupUnreadCounts: Readonly<Record<string, number>>;
}

export interface SubscriptionToggleResponse {
  readonly ok: true;
  readonly channelId: string;
  readonly subscribed: boolean;
  readonly syncedRemote: boolean;
  readonly warning?: string;
}

export interface SubscriptionListResponse {
  readonly ok: true;
  readonly channels: readonly SubscribedChannel[];
  readonly count: number;
}

export interface ChannelGroupsResponse {
  readonly ok: true;
  readonly groups: readonly ChannelGroup[];
  readonly count: number;
}

export interface ChannelGroupMutationResponse {
  readonly ok: true;
  readonly group: ChannelGroup;
}

export interface ChannelGroupDeleteResponse {
  readonly ok: true;
  readonly deleted: true;
  readonly id: string;
}

export interface MarkSeenResponse {
  readonly ok: true;
  readonly marked: number;
  readonly seenCount: number;
}

export interface ChannelHeader {
  readonly channelId: string;
  readonly title?: string;
  readonly description?: string;
  readonly avatarUrl?: string;
  readonly subscriberCountText?: string;
  readonly handle?: string;
}

export interface ChannelTabItem {
  readonly kind: "video" | "short" | "playlist" | "post";
  readonly videoId?: string;
  readonly playlistId?: string;
  readonly postId?: string;
  readonly title?: string;
  readonly text?: string;
  readonly url?: string;
  readonly channelId?: string;
  readonly channelTitle?: string;
  readonly thumbnailUrl?: string;
  readonly durationText?: string;
  readonly viewCountText?: string;
  readonly publishedText?: string;
}

export interface ChannelBrowseResponse {
  readonly ok: true;
  readonly channelId: string;
  readonly tab: ChannelTab;
  readonly authenticated: boolean;
  readonly header: ChannelHeader;
  readonly items: readonly ChannelTabItem[];
  readonly continuation?: string;
}

export interface SubscriptionJsonExport {
  readonly ok: true;
  readonly format: "json";
  readonly version: number;
  readonly exportedAtMs: number;
  readonly channels: readonly SubscribedChannel[];
  readonly groups: readonly ChannelGroup[];
}

export interface NewPipeSubscriptionEntry {
  readonly service_id: number;
  readonly url: string;
  readonly name: string;
}

export interface SubscriptionNewPipeExport {
  readonly ok: true;
  readonly format: "newpipe";
  readonly app_version: string;
  readonly app_version_int: number;
  readonly subscriptions: readonly NewPipeSubscriptionEntry[];
}

export interface SubscriptionImportResponse {
  readonly ok: true;
  readonly imported: number;
  readonly skipped: number;
  readonly duplicates: number;
  readonly total: number;
}

export interface SubscriptionsClientOptions {
  readonly baseUrl: string;
  readonly token: string;
  readonly fetchImpl?: typeof fetch;
  readonly timeoutMs?: number;
  readonly cacheMaxEntries?: number;
  readonly cacheTtlMs?: number;
  readonly now?: () => number;
}

export interface SubscriptionsRequestOptions {
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  readonly supersedeKey?: string;
}

export interface GetFeedParams {
  readonly continuation?: string;
  readonly groupId?: string;
  readonly channelIds?: readonly string[];
  readonly unreadOnly?: boolean;
  readonly maxItems?: number;
}

export interface SubscribeParams {
  readonly channelId: string;
  readonly title?: string;
  readonly url?: string;
}

export interface CreateGroupParams {
  readonly name: string;
  readonly icon?: string;
  readonly notifyEnabled?: boolean;
  readonly channelIds?: readonly string[];
}

export interface UpdateGroupParams {
  readonly name?: string;
  readonly icon?: string | null;
  readonly notifyEnabled?: boolean;
  readonly sortOrder?: number;
  readonly channelIds?: readonly string[];
  readonly addChannelId?: string;
  readonly removeChannelId?: string;
}

export interface MarkSeenParams {
  readonly videoIds?: readonly string[];
  readonly channelId?: string;
  readonly all?: boolean;
}

export interface BrowseChannelParams {
  readonly channelId: string;
  readonly tab?: ChannelTab;
  readonly continuation?: string;
}

export interface ImportSubscriptionsParams {
  readonly content: string;
  readonly format?: SubscriptionImportFormat;
}

export interface SubscriptionsClient {
  getFeed(
    params?: GetFeedParams,
    reqOptions?: SubscriptionsRequestOptions,
  ): Promise<SubscriptionFeedResponse>;
  subscribe(
    params: SubscribeParams,
    reqOptions?: SubscriptionsRequestOptions,
  ): Promise<SubscriptionToggleResponse>;
  unsubscribe(
    channelId: string,
    reqOptions?: SubscriptionsRequestOptions,
  ): Promise<SubscriptionToggleResponse>;
  listSubscriptions(reqOptions?: SubscriptionsRequestOptions): Promise<SubscriptionListResponse>;
  listGroups(reqOptions?: SubscriptionsRequestOptions): Promise<ChannelGroupsResponse>;
  createGroup(
    params: CreateGroupParams,
    reqOptions?: SubscriptionsRequestOptions,
  ): Promise<ChannelGroupMutationResponse>;
  updateGroup(
    groupId: string,
    patch: UpdateGroupParams,
    reqOptions?: SubscriptionsRequestOptions,
  ): Promise<ChannelGroupMutationResponse>;
  deleteGroup(
    groupId: string,
    reqOptions?: SubscriptionsRequestOptions,
  ): Promise<ChannelGroupDeleteResponse>;
  markSeen(
    params: MarkSeenParams,
    reqOptions?: SubscriptionsRequestOptions,
  ): Promise<MarkSeenResponse>;
  browseChannel(
    params: BrowseChannelParams,
    reqOptions?: SubscriptionsRequestOptions,
  ): Promise<ChannelBrowseResponse>;
  exportJson(reqOptions?: SubscriptionsRequestOptions): Promise<SubscriptionJsonExport>;
  exportNewPipe(reqOptions?: SubscriptionsRequestOptions): Promise<SubscriptionNewPipeExport>;
  exportOpml(reqOptions?: SubscriptionsRequestOptions): Promise<string>;
  importSubscriptions(
    params: ImportSubscriptionsParams,
    reqOptions?: SubscriptionsRequestOptions,
  ): Promise<SubscriptionImportResponse>;
  clearCache(): void;
  dispose(): void;
}

export const DEFAULT_SUBSCRIPTIONS_TIMEOUT_MS = 10_000;
export const DEFAULT_SUBSCRIPTIONS_CACHE_MAX_ENTRIES = 64;
export const DEFAULT_SUBSCRIPTIONS_CACHE_TTL_MS = 30_000;
const MAX_TIMEOUT_MS = 60_000;
const MAX_CONTINUATION_LEN = 512;
const MAX_TEXT_LEN = 2000;
const MAX_URL_LEN = 2048;
const MAX_FEED_ITEMS_LIMIT = 200;
const MAX_GROUP_CHANNELS = 500;
const MAX_SEEN_REQUEST_IDS = 1000;
const CHANNEL_ID_RE = /^[A-Za-z0-9_-]{4,64}$/;
const GROUP_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{4,64}$/;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const TOKEN_INVALID_RE = /[\u0000-\u0020\u007f]/;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);
const CHANNEL_TABS: ReadonlySet<ChannelTab> = new Set<ChannelTab>([
  "videos",
  "shorts",
  "live",
  "playlists",
  "community",
]);
const FEED_SOURCES: ReadonlySet<SubscriptionFeedSource> = new Set<SubscriptionFeedSource>([
  "innertube",
  "rss",
  "empty",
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
    throw new SubscriptionsClientError("invalid_config", "Loopback bridge baseUrl is required.");
  }
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed || CONTROL_CHAR_RE.test(trimmed)) {
    throw new SubscriptionsClientError("invalid_config", "Invalid loopback bridge baseUrl.");
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new SubscriptionsClientError("invalid_config", "Invalid loopback bridge baseUrl.");
  }
  if (parsed.protocol !== "http:") {
    throw new SubscriptionsClientError("invalid_config", "Loopback bridge baseUrl must use http://.");
  }
  if (!LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new SubscriptionsClientError(
      "invalid_config",
      "Bridge baseUrl must point to a loopback host.",
    );
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new SubscriptionsClientError(
      "invalid_config",
      "Loopback bridge baseUrl must not contain credentials, query, or hash.",
    );
  }
  return trimmed;
}

function validateToken(raw: string): string {
  if (typeof raw !== "string") {
    throw new SubscriptionsClientError("invalid_config", "Bridge auth token is required.");
  }
  const trimmed = raw.trim();
  if (!trimmed || TOKEN_INVALID_RE.test(trimmed)) {
    throw new SubscriptionsClientError(
      "invalid_config",
      "Bridge auth token must be a non-empty token without whitespace or control characters.",
    );
  }
  return trimmed;
}

function resolveTimeoutMs(raw: number | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) {
    throw new SubscriptionsClientError("invalid_config", "timeoutMs must be a positive finite number.");
  }
  return Math.min(Math.floor(raw), MAX_TIMEOUT_MS);
}

function assertChannelId(raw: string): string {
  if (typeof raw !== "string" || !CHANNEL_ID_RE.test(raw)) {
    throw new SubscriptionsClientError("invalid_input", "channelId is invalid.");
  }
  return raw;
}

function assertGroupId(raw: string): string {
  if (typeof raw !== "string" || !GROUP_ID_RE.test(raw)) {
    throw new SubscriptionsClientError("invalid_input", "groupId is invalid.");
  }
  return raw;
}

function assertVideoId(raw: string): string {
  if (typeof raw !== "string" || !VIDEO_ID_RE.test(raw)) {
    throw new SubscriptionsClientError("invalid_input", "videoId is invalid.");
  }
  return raw;
}

function assertContinuation(raw: string): string {
  if (
    typeof raw !== "string" ||
    raw.length === 0 ||
    raw.length > MAX_CONTINUATION_LEN ||
    CONTROL_CHAR_RE.test(raw)
  ) {
    throw new SubscriptionsClientError("invalid_input", "continuation is invalid.");
  }
  return raw;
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

function parseSubscribedChannel(raw: unknown): SubscribedChannel | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const channelId = asString(rec.channelId, 64);
  if (!channelId || !CHANNEL_ID_RE.test(channelId)) return null;
  const title = asString(rec.title, 300);
  const url = asSafeHttpsUrl(rec.url);
  const addedAtMs = asFiniteNumber(rec.addedAtMs) ?? 0;
  return {
    channelId,
    ...(title !== undefined ? { title } : {}),
    ...(url ? { url } : {}),
    addedAtMs,
  };
}

function parseChannelGroup(raw: unknown): ChannelGroup | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const id = asString(rec.id, 64);
  const name = asString(rec.name, 200);
  if (!id || !name || !Array.isArray(rec.channelIds)) return null;
  const channelIds: string[] = [];
  for (const cid of rec.channelIds) {
    if (typeof cid === "string" && CHANNEL_ID_RE.test(cid)) channelIds.push(cid);
  }
  const icon = asString(rec.icon, 64);
  return {
    id,
    name,
    ...(icon !== undefined ? { icon } : {}),
    channelIds,
    notifyEnabled: rec.notifyEnabled === true,
    sortOrder: asFiniteNumber(rec.sortOrder) ?? 0,
    createdAtMs: asFiniteNumber(rec.createdAtMs) ?? 0,
    updatedAtMs: asFiniteNumber(rec.updatedAtMs) ?? 0,
  };
}

function parseFeedItem(raw: unknown): SubscriptionFeedItem | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const videoId = asString(rec.videoId, 64);
  const title = asString(rec.title, 300);
  const url = asSafeHttpsUrl(rec.url);
  if (!videoId || title === undefined || !url) return null;
  const kind: "video" | "short" = rec.kind === "short" ? "short" : "video";
  const channelId = asString(rec.channelId, 64);
  const channelTitle = asString(rec.channelTitle, 200);
  const publishedText = asString(rec.publishedText, 120);
  const publishedAtMs = asFiniteNumber(rec.publishedAtMs);
  const thumbnailUrl = asSafeHttpsUrl(rec.thumbnailUrl);
  const durationText = asString(rec.durationText, 40);
  const viewCountText = asString(rec.viewCountText, 80);
  return {
    videoId,
    title,
    kind,
    url,
    ...(channelId ? { channelId } : {}),
    ...(channelTitle !== undefined ? { channelTitle } : {}),
    ...(publishedText !== undefined ? { publishedText } : {}),
    ...(publishedAtMs !== undefined ? { publishedAtMs } : {}),
    ...(thumbnailUrl ? { thumbnailUrl } : {}),
    ...(durationText !== undefined ? { durationText } : {}),
    ...(viewCountText !== undefined ? { viewCountText } : {}),
    ...(rec.isLive === true ? { isLive: true } : {}),
    seen: rec.seen === true,
  };
}

function parseChannelHeader(raw: unknown, fallbackChannelId: string): ChannelHeader {
  const rec = asRecord(raw);
  if (!rec) {
    throw new SubscriptionsClientError("invalid_response", "Channel header must be an object.");
  }
  const channelId = asString(rec.channelId, 64) ?? fallbackChannelId;
  const title = asString(rec.title, 200);
  const description = asString(rec.description, 1000);
  const avatarUrl = asSafeHttpsUrl(rec.avatarUrl);
  const subscriberCountText = asString(rec.subscriberCountText, 80);
  const handle = asString(rec.handle, 128);
  return {
    channelId,
    ...(title !== undefined ? { title } : {}),
    ...(description !== undefined ? { description } : {}),
    ...(avatarUrl ? { avatarUrl } : {}),
    ...(subscriberCountText !== undefined ? { subscriberCountText } : {}),
    ...(handle !== undefined ? { handle } : {}),
  };
}

function parseChannelTabItem(raw: unknown): ChannelTabItem | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const kind = rec.kind;
  if (kind !== "video" && kind !== "short" && kind !== "playlist" && kind !== "post") {
    return null;
  }
  const videoId = asString(rec.videoId, 64);
  const playlistId = asString(rec.playlistId, 64);
  const postId = asString(rec.postId, 64);
  const title = asString(rec.title, 300);
  const text = asString(rec.text, MAX_TEXT_LEN);
  const url = asSafeHttpsUrl(rec.url);
  const channelId = asString(rec.channelId, 64);
  const channelTitle = asString(rec.channelTitle, 200);
  const thumbnailUrl = asSafeHttpsUrl(rec.thumbnailUrl);
  const durationText = asString(rec.durationText, 40);
  const viewCountText = asString(rec.viewCountText, 80);
  const publishedText = asString(rec.publishedText, 120);
  return {
    kind,
    ...(videoId ? { videoId } : {}),
    ...(playlistId ? { playlistId } : {}),
    ...(postId ? { postId } : {}),
    ...(title !== undefined ? { title } : {}),
    ...(text !== undefined ? { text } : {}),
    ...(url ? { url } : {}),
    ...(channelId ? { channelId } : {}),
    ...(channelTitle !== undefined ? { channelTitle } : {}),
    ...(thumbnailUrl ? { thumbnailUrl } : {}),
    ...(durationText !== undefined ? { durationText } : {}),
    ...(viewCountText !== undefined ? { viewCountText } : {}),
    ...(publishedText !== undefined ? { publishedText } : {}),
  };
}

function resolveCacheMaxEntries(raw: number | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 0) {
    throw new SubscriptionsClientError(
      "invalid_config",
      "cacheMaxEntries must be a non-negative integer.",
    );
  }
  return raw;
}

function resolveCacheTtlMs(raw: number | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) {
    throw new SubscriptionsClientError(
      "invalid_config",
      "cacheTtlMs must be a positive finite number.",
    );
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

interface ActiveSubscriptionsRequest {
  readonly controller: AbortController;
  readonly supersedeKey?: string;
  timedOut: boolean;
  abortedByCaller: boolean;
  abortedByDispose: boolean;
  abortedBySupersede: boolean;
  cleanup: () => void;
}

export function createSubscriptionsClient(
  options: SubscriptionsClientOptions,
): SubscriptionsClient {
  const baseUrl = validateBaseUrl(options.baseUrl);
  const token = validateToken(options.token);
  const defaultTimeoutMs = resolveTimeoutMs(options.timeoutMs, DEFAULT_SUBSCRIPTIONS_TIMEOUT_MS);
  const cacheMaxEntries = resolveCacheMaxEntries(
    options.cacheMaxEntries,
    DEFAULT_SUBSCRIPTIONS_CACHE_MAX_ENTRIES,
  );
  const cacheTtlMs = resolveCacheTtlMs(options.cacheTtlMs, DEFAULT_SUBSCRIPTIONS_CACHE_TTL_MS);
  const now = options.now ?? Date.now;
  const fetchImpl: typeof fetch = options.fetchImpl ?? fetch;

  const responseCache = createBoundedCache<Record<string, unknown>>(
    cacheMaxEntries,
    cacheTtlMs,
    now,
  );
  const activeRequests = new Set<ActiveSubscriptionsRequest>();
  const inFlightBySupersedeKey = new Map<string, ActiveSubscriptionsRequest>();
  let disposed = false;

  function abortActiveRequest(
    active: ActiveSubscriptionsRequest,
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

  function toAbortError(
    active: ActiveSubscriptionsRequest,
    callerSignal: AbortSignal | undefined,
    timeoutMs: number,
  ): SubscriptionsClientError | null {
    if (active.timedOut) {
      return new SubscriptionsClientError(
        "timeout",
        `Subscriptions request timed out after ${timeoutMs}ms.`,
      );
    }
    if (active.abortedByDispose) {
      return new SubscriptionsClientError("aborted", "Subscriptions client has been disposed.");
    }
    if (active.abortedBySupersede) {
      return new SubscriptionsClientError("aborted", "Subscriptions request was superseded.");
    }
    if (active.abortedByCaller || callerSignal?.aborted) {
      return new SubscriptionsClientError("aborted", "Subscriptions request was aborted.");
    }
    return null;
  }

  async function requestText(
    method: string,
    path: string,
    accept: string,
    body?: unknown,
    reqOptions?: SubscriptionsRequestOptions,
  ): Promise<{ status: number; text: string; superseded: boolean }> {
    if (disposed) {
      throw new SubscriptionsClientError("aborted", "Subscriptions client has been disposed.");
    }
    const timeoutMs = resolveTimeoutMs(reqOptions?.timeoutMs, defaultTimeoutMs);
    const callerSignal = reqOptions?.signal;
    if (callerSignal?.aborted) {
      throw new SubscriptionsClientError("aborted", "Subscriptions request was aborted.");
    }
    const supersedeKey =
      typeof reqOptions?.supersedeKey === "string" && reqOptions.supersedeKey.length > 0
        ? reqOptions.supersedeKey
        : undefined;
    if (supersedeKey !== undefined) {
      const prev = inFlightBySupersedeKey.get(supersedeKey);
      if (prev) {
        abortActiveRequest(prev, "supersede");
      }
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

    const active: ActiveSubscriptionsRequest = {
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

    const headers: Record<string, string> = {
      Accept: accept,
      Authorization: `Bearer ${token}`,
    };
    const init: RequestInit = { method, headers, signal: controller.signal };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(body);
    }

    try {
      let res: Response;
      try {
        res = await fetchImpl(`${baseUrl}${path}`, init);
      } catch (err) {
        const abortErr = toAbortError(active, callerSignal, timeoutMs);
        if (abortErr) throw abortErr;
        const detail = redactMessage(err instanceof Error ? err.message : String(err), token);
        throw new SubscriptionsClientError(
          "network_error",
          detail ? `Subscriptions request failed: ${detail}` : "Subscriptions request failed.",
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
        throw new SubscriptionsClientError(
          "network_error",
          detail
            ? `Unable to read subscriptions response: ${detail}`
            : "Unable to read subscriptions response.",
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
        throw new SubscriptionsClientError(
          "http_error",
          serverError
            ? `Subscriptions request failed (${status}): ${serverError}`
            : `Subscriptions request failed (${status}).`,
          status,
        );
      }

      return { status, text, superseded: active.abortedBySupersede };
    } finally {
      active.cleanup();
    }
  }

  async function requestJsonObject(
    method: string,
    path: string,
    body?: unknown,
    reqOptions?: SubscriptionsRequestOptions,
    cacheable = false,
  ): Promise<Record<string, unknown>> {
    if (disposed) {
      throw new SubscriptionsClientError("aborted", "Subscriptions client has been disposed.");
    }
    if (cacheable && method === "GET") {
      const supersedeKey =
        typeof reqOptions?.supersedeKey === "string" && reqOptions.supersedeKey.length > 0
          ? reqOptions.supersedeKey
          : undefined;
      if (supersedeKey !== undefined) {
        const prev = inFlightBySupersedeKey.get(supersedeKey);
        if (prev) {
          abortActiveRequest(prev, "supersede");
        }
      }
      const cached = responseCache.get(path);
      if (cached.hit) return cached.value;
    }
    const { status, text, superseded } = await requestText(
      method,
      path,
      "application/json",
      body,
      reqOptions,
    );
    if (!text.trim()) {
      throw new SubscriptionsClientError(
        "malformed_json",
        "Subscriptions response body was empty.",
      );
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      throw new SubscriptionsClientError(
        "malformed_json",
        "Subscriptions response contained invalid JSON.",
      );
    }
    const rec = asRecord(parsed);
    if (!rec) {
      throw new SubscriptionsClientError(
        "malformed_json",
        "Subscriptions response JSON must be an object.",
      );
    }
    if (rec.ok === false) {
      const msg = typeof rec.error === "string" ? redactMessage(rec.error, token) : "";
      throw new SubscriptionsClientError(
        "http_error",
        msg ? `Subscriptions request failed: ${msg}` : "Subscriptions request failed.",
        status,
      );
    }
    if (cacheable && method === "GET" && !disposed && !superseded) {
      responseCache.set(path, rec);
    }
    return rec;
  }

  return {
    async getFeed(
      params: GetFeedParams = {},
      reqOptions?: SubscriptionsRequestOptions,
    ): Promise<SubscriptionFeedResponse> {
      const query = new URLSearchParams();
      if (params.continuation !== undefined) {
        query.set("continuation", assertContinuation(params.continuation));
      }
      if (params.groupId !== undefined) {
        query.set("groupId", assertGroupId(params.groupId));
      }
      if (params.channelIds !== undefined) {
        if (!Array.isArray(params.channelIds)) {
          throw new SubscriptionsClientError("invalid_input", "channelIds must be an array.");
        }
        const ids = params.channelIds.map((id) => assertChannelId(id));
        if (ids.length > 0) query.set("channelIds", ids.join(","));
      }
      if (params.unreadOnly === true) {
        query.set("unreadOnly", "1");
      }
      if (params.maxItems !== undefined) {
        if (
          typeof params.maxItems !== "number" ||
          !Number.isInteger(params.maxItems) ||
          params.maxItems < 1 ||
          params.maxItems > MAX_FEED_ITEMS_LIMIT
        ) {
          throw new SubscriptionsClientError(
            "invalid_input",
            `maxItems must be an integer between 1 and ${MAX_FEED_ITEMS_LIMIT}.`,
          );
        }
        query.set("maxItems", String(params.maxItems));
      }
      const qs = query.toString();
      const rec = await requestJsonObject(
        "GET",
        qs ? `/subscriptions/feed?${qs}` : "/subscriptions/feed",
        undefined,
        reqOptions,
        true,
      );
      const source = rec.source;
      if (typeof source !== "string" || !FEED_SOURCES.has(source as SubscriptionFeedSource)) {
        throw new SubscriptionsClientError("invalid_response", "Feed response has invalid source.");
      }
      if (!Array.isArray(rec.items)) {
        throw new SubscriptionsClientError("invalid_response", "Feed response is missing items array.");
      }
      const items: SubscriptionFeedItem[] = [];
      for (const raw of rec.items) {
        const mapped = parseFeedItem(raw);
        if (mapped) items.push(mapped);
      }
      const groupUnreadCounts: Record<string, number> = {};
      const countsRec = asRecord(rec.groupUnreadCounts);
      if (countsRec) {
        for (const [k, v] of Object.entries(countsRec)) {
          if (typeof v === "number" && Number.isFinite(v) && v >= 0) {
            groupUnreadCounts[k] = Math.floor(v);
          }
        }
      }
      const continuation = asString(rec.continuation, MAX_CONTINUATION_LEN);
      return {
        ok: true,
        source: source as SubscriptionFeedSource,
        authenticated: rec.authenticated === true,
        items,
        ...(continuation ? { continuation } : {}),
        unreadCount: Math.max(0, Math.floor(asFiniteNumber(rec.unreadCount) ?? 0)),
        groupUnreadCounts,
      };
    },

    async subscribe(
      params: SubscribeParams,
      reqOptions?: SubscriptionsRequestOptions,
    ): Promise<SubscriptionToggleResponse> {
      const channelId = assertChannelId(params.channelId);
      const body: Record<string, unknown> = { channelId };
      if (params.title !== undefined) body.title = params.title;
      if (params.url !== undefined) body.url = params.url;
      const rec = await requestJsonObject("POST", "/subscriptions/subscribe", body, reqOptions);
      if (typeof rec.subscribed !== "boolean" || typeof rec.syncedRemote !== "boolean") {
        throw new SubscriptionsClientError("invalid_response", "Subscribe response is invalid.");
      }
      responseCache.clear();
      const warning = asString(rec.warning, 300);
      return {
        ok: true,
        channelId: asString(rec.channelId, 64) ?? channelId,
        subscribed: rec.subscribed,
        syncedRemote: rec.syncedRemote,
        ...(warning !== undefined ? { warning } : {}),
      };
    },

    async unsubscribe(
      channelId: string,
      reqOptions?: SubscriptionsRequestOptions,
    ): Promise<SubscriptionToggleResponse> {
      const cleanId = assertChannelId(channelId);
      const rec = await requestJsonObject(
        "POST",
        "/subscriptions/unsubscribe",
        { channelId: cleanId },
        reqOptions,
      );
      if (typeof rec.subscribed !== "boolean" || typeof rec.syncedRemote !== "boolean") {
        throw new SubscriptionsClientError("invalid_response", "Unsubscribe response is invalid.");
      }
      responseCache.clear();
      const warning = asString(rec.warning, 300);
      return {
        ok: true,
        channelId: asString(rec.channelId, 64) ?? cleanId,
        subscribed: rec.subscribed,
        syncedRemote: rec.syncedRemote,
        ...(warning !== undefined ? { warning } : {}),
      };
    },

    async listSubscriptions(
      reqOptions?: SubscriptionsRequestOptions,
    ): Promise<SubscriptionListResponse> {
      const rec = await requestJsonObject("GET", "/subscriptions/list", undefined, reqOptions, true);
      if (!Array.isArray(rec.channels)) {
        throw new SubscriptionsClientError(
          "invalid_response",
          "Subscriptions list response is missing channels array.",
        );
      }
      const channels: SubscribedChannel[] = [];
      for (const raw of rec.channels) {
        const mapped = parseSubscribedChannel(raw);
        if (mapped) channels.push(mapped);
      }
      return {
        ok: true,
        channels,
        count: Math.max(0, Math.floor(asFiniteNumber(rec.count) ?? channels.length)),
      };
    },

    async listGroups(reqOptions?: SubscriptionsRequestOptions): Promise<ChannelGroupsResponse> {
      const rec = await requestJsonObject("GET", "/subscriptions/groups", undefined, reqOptions, true);
      if (!Array.isArray(rec.groups)) {
        throw new SubscriptionsClientError(
          "invalid_response",
          "Groups response is missing groups array.",
        );
      }
      const groups: ChannelGroup[] = [];
      for (const raw of rec.groups) {
        const mapped = parseChannelGroup(raw);
        if (mapped) groups.push(mapped);
      }
      return {
        ok: true,
        groups,
        count: Math.max(0, Math.floor(asFiniteNumber(rec.count) ?? groups.length)),
      };
    },

    async createGroup(
      params: CreateGroupParams,
      reqOptions?: SubscriptionsRequestOptions,
    ): Promise<ChannelGroupMutationResponse> {
      if (typeof params.name !== "string" || !params.name.trim() || CONTROL_CHAR_RE.test(params.name)) {
        throw new SubscriptionsClientError("invalid_input", "Group name is invalid.");
      }
      const body: Record<string, unknown> = { name: params.name.trim() };
      if (params.icon !== undefined) body.icon = params.icon;
      if (params.notifyEnabled !== undefined) body.notifyEnabled = params.notifyEnabled;
      if (params.channelIds !== undefined) {
        if (!Array.isArray(params.channelIds) || params.channelIds.length > MAX_GROUP_CHANNELS) {
          throw new SubscriptionsClientError("invalid_input", "channelIds is invalid.");
        }
        body.channelIds = params.channelIds.map((id) => assertChannelId(id));
      }
      const rec = await requestJsonObject("POST", "/subscriptions/groups", body, reqOptions);
      const group = parseChannelGroup(rec.group);
      if (!group) {
        throw new SubscriptionsClientError("invalid_response", "Create group response is invalid.");
      }
      responseCache.clear();
      return { ok: true, group };
    },

    async updateGroup(
      groupId: string,
      patch: UpdateGroupParams,
      reqOptions?: SubscriptionsRequestOptions,
    ): Promise<ChannelGroupMutationResponse> {
      const cleanId = assertGroupId(groupId);
      const body: Record<string, unknown> = {};
      if (patch.name !== undefined) {
        if (typeof patch.name !== "string" || !patch.name.trim() || CONTROL_CHAR_RE.test(patch.name)) {
          throw new SubscriptionsClientError("invalid_input", "Group name is invalid.");
        }
        body.name = patch.name.trim();
      }
      if (patch.icon !== undefined) body.icon = patch.icon;
      if (patch.notifyEnabled !== undefined) body.notifyEnabled = patch.notifyEnabled;
      if (patch.sortOrder !== undefined) body.sortOrder = patch.sortOrder;
      if (patch.channelIds !== undefined) {
        if (!Array.isArray(patch.channelIds) || patch.channelIds.length > MAX_GROUP_CHANNELS) {
          throw new SubscriptionsClientError("invalid_input", "channelIds is invalid.");
        }
        body.channelIds = patch.channelIds.map((id) => assertChannelId(id));
      }
      if (patch.addChannelId !== undefined) body.addChannelId = assertChannelId(patch.addChannelId);
      if (patch.removeChannelId !== undefined) {
        body.removeChannelId = assertChannelId(patch.removeChannelId);
      }
      const rec = await requestJsonObject(
        "PATCH",
        `/subscriptions/groups/${encodeURIComponent(cleanId)}`,
        body,
        reqOptions,
      );
      const group = parseChannelGroup(rec.group);
      if (!group) {
        throw new SubscriptionsClientError("invalid_response", "Update group response is invalid.");
      }
      responseCache.clear();
      return { ok: true, group };
    },

    async deleteGroup(
      groupId: string,
      reqOptions?: SubscriptionsRequestOptions,
    ): Promise<ChannelGroupDeleteResponse> {
      const cleanId = assertGroupId(groupId);
      const rec = await requestJsonObject(
        "DELETE",
        `/subscriptions/groups/${encodeURIComponent(cleanId)}`,
        undefined,
        reqOptions,
      );
      if (rec.deleted !== true) {
        throw new SubscriptionsClientError("invalid_response", "Delete group response is invalid.");
      }
      responseCache.clear();
      return {
        ok: true,
        deleted: true,
        id: asString(rec.id, 64) ?? cleanId,
      };
    },

    async markSeen(
      params: MarkSeenParams,
      reqOptions?: SubscriptionsRequestOptions,
    ): Promise<MarkSeenResponse> {
      const body: Record<string, unknown> = {};
      if (params.videoIds !== undefined) {
        if (!Array.isArray(params.videoIds) || params.videoIds.length > MAX_SEEN_REQUEST_IDS) {
          throw new SubscriptionsClientError("invalid_input", "videoIds is invalid.");
        }
        body.videoIds = params.videoIds.map((id) => assertVideoId(id));
      }
      if (params.channelId !== undefined) {
        body.channelId = assertChannelId(params.channelId);
      }
      if (params.all !== undefined) {
        body.all = params.all;
      }
      if (Object.keys(body).length === 0) {
        throw new SubscriptionsClientError(
          "invalid_input",
          "videoIds, channelId, or all is required.",
        );
      }
      const rec = await requestJsonObject("POST", "/subscriptions/seen", body, reqOptions);
      const marked = asFiniteNumber(rec.marked);
      const seenCount = asFiniteNumber(rec.seenCount);
      if (marked === undefined || seenCount === undefined) {
        throw new SubscriptionsClientError("invalid_response", "Mark seen response is invalid.");
      }
      responseCache.clear();
      return {
        ok: true,
        marked: Math.max(0, Math.floor(marked)),
        seenCount: Math.max(0, Math.floor(seenCount)),
      };
    },

    async browseChannel(
      params: BrowseChannelParams,
      reqOptions?: SubscriptionsRequestOptions,
    ): Promise<ChannelBrowseResponse> {
      const channelId = assertChannelId(params.channelId);
      const tab: ChannelTab = params.tab ?? "videos";
      if (!CHANNEL_TABS.has(tab)) {
        throw new SubscriptionsClientError("invalid_input", "tab is invalid.");
      }
      const query = new URLSearchParams({ tab });
      if (params.continuation !== undefined) {
        query.set("continuation", assertContinuation(params.continuation));
      }
      const rec = await requestJsonObject(
        "GET",
        `/subscriptions/channel/${encodeURIComponent(channelId)}?${query.toString()}`,
        undefined,
        reqOptions,
        true,
      );
      if (!Array.isArray(rec.items)) {
        throw new SubscriptionsClientError(
          "invalid_response",
          "Channel browse response is missing items array.",
        );
      }
      const header = parseChannelHeader(rec.header, channelId);
      const items: ChannelTabItem[] = [];
      for (const raw of rec.items) {
        const mapped = parseChannelTabItem(raw);
        if (mapped) items.push(mapped);
      }
      const continuation = asString(rec.continuation, MAX_CONTINUATION_LEN);
      return {
        ok: true,
        channelId: asString(rec.channelId, 64) ?? channelId,
        tab: typeof rec.tab === "string" && CHANNEL_TABS.has(rec.tab as ChannelTab) ? (rec.tab as ChannelTab) : tab,
        authenticated: rec.authenticated === true,
        header,
        items,
        ...(continuation ? { continuation } : {}),
      };
    },

    async exportJson(
      reqOptions?: SubscriptionsRequestOptions,
    ): Promise<SubscriptionJsonExport> {
      const rec = await requestJsonObject(
        "GET",
        "/subscriptions/export?format=json",
        undefined,
        reqOptions,
      );
      if (rec.format !== "json" || !Array.isArray(rec.channels) || !Array.isArray(rec.groups)) {
        throw new SubscriptionsClientError("invalid_response", "Export JSON response is invalid.");
      }
      const channels: SubscribedChannel[] = [];
      for (const raw of rec.channels) {
        const mapped = parseSubscribedChannel(raw);
        if (mapped) channels.push(mapped);
      }
      const groups: ChannelGroup[] = [];
      for (const raw of rec.groups) {
        const mapped = parseChannelGroup(raw);
        if (mapped) groups.push(mapped);
      }
      return {
        ok: true,
        format: "json",
        version: asFiniteNumber(rec.version) ?? 1,
        exportedAtMs: asFiniteNumber(rec.exportedAtMs) ?? 0,
        channels,
        groups,
      };
    },

    async exportNewPipe(
      reqOptions?: SubscriptionsRequestOptions,
    ): Promise<SubscriptionNewPipeExport> {
      const rec = await requestJsonObject(
        "GET",
        "/subscriptions/export?format=newpipe",
        undefined,
        reqOptions,
      );
      if (rec.format !== "newpipe" || !Array.isArray(rec.subscriptions)) {
        throw new SubscriptionsClientError(
          "invalid_response",
          "Export NewPipe response is invalid.",
        );
      }
      const subscriptions: NewPipeSubscriptionEntry[] = [];
      for (const raw of rec.subscriptions) {
        const item = asRecord(raw);
        if (!item) continue;
        const url = asSafeHttpsUrl(item.url);
        const name = asString(item.name, 300);
        const serviceId = asFiniteNumber(item.service_id) ?? 0;
        if (url && name !== undefined) {
          subscriptions.push({ service_id: serviceId, url, name });
        }
      }
      return {
        ok: true,
        format: "newpipe",
        app_version: asString(rec.app_version, 64) ?? "",
        app_version_int: asFiniteNumber(rec.app_version_int) ?? 0,
        subscriptions,
      };
    },

    async exportOpml(reqOptions?: SubscriptionsRequestOptions): Promise<string> {
      const { text } = await requestText(
        "GET",
        "/subscriptions/export?format=opml",
        "application/xml, text/xml;q=0.9",
        undefined,
        reqOptions,
      );
      if (!text.trim() || !/<\s*opml\b/i.test(text)) {
        throw new SubscriptionsClientError("invalid_response", "Export OPML response is invalid.");
      }
      return text;
    },

    async importSubscriptions(
      params: ImportSubscriptionsParams,
      reqOptions?: SubscriptionsRequestOptions,
    ): Promise<SubscriptionImportResponse> {
      if (typeof params.content !== "string" || !params.content.trim()) {
        throw new SubscriptionsClientError("invalid_input", "import content is required.");
      }
      const body: Record<string, unknown> = { content: params.content };
      if (params.format !== undefined) {
        if (params.format !== "auto" && params.format !== "opml" && params.format !== "json") {
          throw new SubscriptionsClientError("invalid_input", "import format is invalid.");
        }
        body.format = params.format;
      }
      const rec = await requestJsonObject("POST", "/subscriptions/import", body, reqOptions);
      const imported = asFiniteNumber(rec.imported);
      const skipped = asFiniteNumber(rec.skipped);
      const duplicates = asFiniteNumber(rec.duplicates);
      const total = asFiniteNumber(rec.total);
      if (
        imported === undefined ||
        skipped === undefined ||
        duplicates === undefined ||
        total === undefined
      ) {
        throw new SubscriptionsClientError("invalid_response", "Import response is invalid.");
      }
      responseCache.clear();
      return {
        ok: true,
        imported: Math.max(0, Math.floor(imported)),
        skipped: Math.max(0, Math.floor(skipped)),
        duplicates: Math.max(0, Math.floor(duplicates)),
        total: Math.max(0, Math.floor(total)),
      };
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
