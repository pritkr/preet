// Authenticated auth bridge client implementing the frozen AuthClient.
// Never returns raw cookies/SAPISID/PO tokens; errors are sanitized.

import type {
  AuthClient,
  AuthStatus,
  BrandChannel,
  MediaServiceClient,
} from "../model/v1_contracts";
import { clearBrowseCache } from "../api/browse";
import { clearPersonalizedCaches, setActiveOnBehalfOfUser } from "../ytmusic_live";

export const PERSONALIZATION_CACHE_TTL_MS = 60 * 1000;
export const PERSONALIZATION_CACHE_MAX_ENTRIES = 16;

const SECRET_KEY_PATTERN =
  "sapisidhash|__secure-[0-9a-z_-]*|sapisid|apisid|hsid|ssid|sidcc|sid|login_info|cookie|po_?token|pot|access_token|auth_token|refresh_token|id_token|token|authorization|api_?key|apikey|client_secret|secret|lsig|signature|sig|key";

const SECRET_KV_RE = new RegExp(
  `\\b(${SECRET_KEY_PATTERN})["']?\\s*[:=]\\s*(?:(?:bearer|basic)\\s+)?(?:"[^"]*"|'[^']*'|\\[redacted\\]|[^\\s,;\\]}]+)`,
  "gi",
);

export function redactClientAuthError(msg: string): string {
  if (typeof msg !== "string") return "";
  return msg
    .replace(/https?:\/\/\S+/gi, "[redacted]")
    .replace(/\b(?:set-)?cookie["']?\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\r\n]+)/gi, "[redacted]")
    .replace(/\bsapisidhash\s+(?:\[redacted\]|[^\s,;"'\]]+)/gi, "SAPISIDHASH [redacted]")
    .replace(/\b(bearer|basic)\s+(?:\[redacted\]|[^\s,;"'\]]+)/gi, "$1 [redacted]")
    .replace(SECRET_KV_RE, "$1=[redacted]")
    .replace(/\bsapisid\b(?!\s*=)/gi, "[redacted]")
    .replace(/["']/g, "")
    .replace(/(?:\[redacted\]\s*){2,}/gi, "[redacted] ")
    .replace(/\s+/g, " ")
    .trim();
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function safeText(value: unknown, maxLen = 160): string | undefined {
  if (typeof value !== "string") return undefined;
  let out = "";
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code >= 0x20 && code !== 0x7f) out += value[i];
  }
  const trimmed = out.trim();
  if (!trimmed) return undefined;
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

function safeAvatarUrl(value: unknown): string | undefined {
  const url = safeText(value, 1024);
  if (!url) return undefined;
  return url.startsWith("https://") ? url : undefined;
}

function mapChannel(raw: unknown): BrandChannel | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const name = safeText(rec.name ?? rec.accountName, 160);
  const id = safeText(rec.dataSyncId ?? rec.id, 256);
  if (!name || !id) return null;
  const handle = safeText(rec.handle, 128);
  const avatarUrl = safeAvatarUrl(rec.avatarUrl);
  return {
    id,
    name,
    ...(handle ? { handle } : {}),
    ...(avatarUrl ? { avatarUrl } : {}),
  };
}

function mapWireStatus(raw: unknown): AuthStatus | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const candidate = asRecord(rec.status) ?? rec;
  const mode = candidate.mode === "authenticated" ? "authenticated" : "anonymous";
  const rawHealth = typeof candidate.health === "string" ? candidate.health : "";
  const health = rawHealth === "expired" ? "expired" : rawHealth === "error" ? "error" : "ok";
  const topAvatarUrl = safeAvatarUrl(candidate.avatarUrl);
  const channels: BrandChannel[] = [];
  if (Array.isArray(candidate.channels)) {
    for (const item of candidate.channels) {
      const ch = mapChannel(item);
      if (ch) channels.push(ch);
    }
  }
  let activeChannel: BrandChannel | undefined;
  if (Array.isArray(candidate.channels)) {
    for (const item of candidate.channels) {
      const recCh = asRecord(item);
      if (recCh && recCh.active === true) {
        const ch = mapChannel(recCh);
        if (ch) {
          activeChannel = ch;
          break;
        }
      }
    }
  }
  if (!activeChannel && channels.length > 0 && mode === "authenticated") {
    const first = channels[0];
    if (first) activeChannel = first;
  }
  if (!activeChannel && mode === "authenticated") {
    const name = safeText(candidate.accountName, 160);
    const id = safeText(candidate.dataSyncId, 256);
    if (name && id) {
      activeChannel = { id, name, ...(topAvatarUrl ? { avatarUrl: topAvatarUrl } : {}) };
    }
  }
  if (activeChannel && !activeChannel.avatarUrl && topAvatarUrl) {
    activeChannel = { ...activeChannel, avatarUrl: topAvatarUrl };
  }
  return {
    mode,
    health,
    ...(activeChannel ? { activeChannel } : {}),
    ...(topAvatarUrl ? { avatarUrl: topAvatarUrl } : {}),
    channels,
  };
}

const OFFLINE_STATUS: AuthStatus = { mode: "anonymous", health: "error", channels: [] };

function authErrorFor(err: unknown): Error {
  const rec = asRecord(err);
  const status = rec && typeof rec.status === "number" ? rec.status : 0;
  const code = rec && typeof rec.code === "string" ? rec.code : "";
  if (code === "auth_required" || status === 401 || status === 403) {
    return new Error("Sign-in failed or session expired.");
  }
  if (code === "bad_request" || status === 400 || status === 422) {
    return new Error("Cookie payload is invalid.");
  }
  if (code === "unavailable" || code === "timeout") {
    return new Error("Auth service unavailable.");
  }
  return new Error("Auth request failed.");
}

export type CookieImportKind = "netscape_file" | "raw_cookie" | "json" | "browser_cookies";

export interface DeviceCodeChallenge {
  deviceCode: string;
  userCode: string;
  verificationUrl: string;
  expiresAtMs: number;
  intervalSec: number;
}

export type DeviceCodePollStatus =
  | { status: "authorized"; expiresAtMs: number; authStatus: AuthStatus }
  | { status: "pending"; intervalSec: number }
  | { status: "slow_down"; intervalSec: number }
  | { status: "expired"; error: string }
  | { status: "denied"; error: string }
  | { status: "error"; error: string };

export interface PersonalizedAuthContext {
  authenticated: boolean;
  authMode: "authenticated" | "anonymous";
  authMethod?: "browser" | "import" | "device_code";
  headers: Record<string, string>;
  onBehalfOfUser?: string;
  pageId?: string;
  gl: string;
  hl: string;
  region: string;
  language: string;
  scopes: string[];
  accountName?: string;
  handle?: string;
  avatarUrl?: string;
  health: "ok" | "expired" | "anonymous";
  lastVerifiedMs?: number;
  expiresAtMs?: number;
}

export interface OptimisticHooks {
  readonly apply?: () => void;
  readonly rollback?: () => void;
}

export type MutationResult<T> =
  | { ok: true; data: T; rolledBack: false }
  | { ok: false; error: string; rolledBack: boolean };

export type RemoteLikeRating = "like" | "dislike" | "none";

export interface SessionHealthDiagnostics {
  status: AuthStatus;
  cookieCount?: number;
  hasSapisid?: boolean;
  hasOAuth?: boolean;
  quotaStatus?: "ok" | "rate_limited" | "unknown";
  activeDataSyncId?: string | null;
}

export interface RemotePlaylistCreateResult {
  playlistId?: string;
  raw: Record<string, unknown>;
}

export interface ExtendedAuthClient extends AuthClient {
  importCookiesWithKind(kind: CookieImportKind, payload: string): Promise<AuthStatus>;
  startDeviceCode(): Promise<DeviceCodeChallenge>;
  pollDeviceCode(deviceCode: string, intervalSec?: number): Promise<DeviceCodePollStatus>;
  refreshOAuth(): Promise<AuthStatus>;
  getPersonalizationContext(options?: { region?: string; language?: string }): Promise<PersonalizedAuthContext>;
  setActiveChannelId(dataSyncId: string | null): void;
  getActiveChannelId(): string | null;
  invokeSignedInnertube(
    endpoint: string,
    body: Record<string, unknown>,
    options?: { onBehalfOfUser?: string }
  ): Promise<Record<string, unknown>>;
  createRemotePlaylist(
    title: string,
    description?: string,
    privacyStatus?: "PRIVATE" | "UNLISTED" | "PUBLIC"
  ): Promise<RemotePlaylistCreateResult>;
  deleteRemotePlaylist(playlistId: string): Promise<boolean>;
  renameRemotePlaylist(playlistId: string, title: string, description?: string): Promise<boolean>;
  addTrackToRemotePlaylist(playlistId: string, videoId: string): Promise<boolean>;
  removeTrackFromRemotePlaylist(playlistId: string, videoId: string, setVideoId?: string): Promise<boolean>;
  setRemoteLikeWithRollback(
    videoId: string,
    rating: RemoteLikeRating,
    optimistic?: OptimisticHooks
  ): Promise<MutationResult<{ videoId: string; rating: RemoteLikeRating }>>;
  createRemoteComment(
    createCommentParams: string,
    commentText: string,
    optimistic?: OptimisticHooks
  ): Promise<MutationResult<Record<string, unknown>>>;
  performRemoteCommentAction(
    action: string,
    optimistic?: OptimisticHooks
  ): Promise<MutationResult<Record<string, unknown>>>;
  getSessionHealth(): Promise<SessionHealthDiagnostics>;
  invalidatePersonalizationCache(): void;
}

export interface CreateAuthClientOptions {
  readonly onChannelChange?: (nextChannelId: string | null, previousChannelId: string | null) => void;
  /** Clock override for personalization cache TTL tests. */
  readonly now?: () => number;
}

const ANONYMOUS_PERSONALIZATION: PersonalizedAuthContext = {
  authenticated: false,
  authMode: "anonymous",
  headers: {},
  gl: "US",
  hl: "en",
  region: "US",
  language: "en",
  scopes: [],
  health: "anonymous",
};

const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const MAX_CHANNEL_ID_LENGTH = 256;
const MAX_TITLE_LENGTH = 512;
const MAX_DESCRIPTION_LENGTH = 5000;
const MAX_COMMENT_TEXT_LENGTH = 10000;
const MAX_COMMENT_PARAMS_LENGTH = 16384;
const MAX_ACTION_LENGTH = 4096;
const MAX_SET_VIDEO_ID_LENGTH = 256;
const PLAYLIST_PRIVACY_VALUES = new Set(["PRIVATE", "UNLISTED", "PUBLIC"]);

function cleanUpdateId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  if (CONTROL_CHAR_RE.test(value)) return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_CHANNEL_ID_LENGTH) return null;
  return trimmed;
}

function requireText(value: unknown, label: string, maxLen: number): string {
  if (typeof value !== "string") throw new Error(`${label} is required.`);
  if (CONTROL_CHAR_RE.test(value)) throw new Error(`${label} is invalid.`);
  const trimmed = value.trim();
  if (!trimmed) throw new Error(`${label} is required.`);
  if (trimmed.length > maxLen) throw new Error(`${label} is invalid.`);
  return trimmed;
}

function optionalText(value: unknown, label: string, maxLen: number): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw new Error(`${label} is invalid.`);
  if (CONTROL_CHAR_RE.test(value)) throw new Error(`${label} is invalid.`);
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > maxLen) throw new Error(`${label} is invalid.`);
  return trimmed;
}

function requireVideoId(value: unknown): string {
  if (typeof value !== "string") throw new Error("Invalid video ID.");
  if (CONTROL_CHAR_RE.test(value)) throw new Error("Invalid video ID.");
  const clean = value.trim();
  if (!VIDEO_ID_RE.test(clean)) throw new Error("Invalid video ID.");
  return clean;
}

function errorMessageFor(err: unknown): string {
  const rec = asRecord(err);
  if (rec) {
    if (typeof rec.error === "string" && rec.error.trim()) return rec.error;
    if (typeof rec.message === "string" && rec.message.trim()) return rec.message;
  }
  if (err instanceof Error && err.message.trim()) return err.message;
  if (typeof err === "string" && err.trim()) return err;
  return "";
}

function safeMutationError(err: unknown, fallback: string): string {
  const cleaned = redactClientAuthError(errorMessageFor(err));
  return cleaned || fallback;
}

function clonePersonalizationContext(ctx: PersonalizedAuthContext): PersonalizedAuthContext {
  return {
    ...ctx,
    headers: { ...ctx.headers },
    scopes: [...ctx.scopes],
  };
}

function readAuthClock(now?: () => number): number {
  try {
    const value = typeof now === "function" ? now() : Date.now();
    return typeof value === "number" && Number.isFinite(value) ? value : Date.now();
  } catch {
    return Date.now();
  }
}

export function createAuthClient(
  media: MediaServiceClient,
  options?: CreateAuthClientOptions
): ExtendedAuthClient {
  let activeChannelId: string | null = null;
  let personalizationGeneration = 0;
  const personalizationCache = new Map<
    string,
    { context: PersonalizedAuthContext; expiresAtMs: number }
  >();
  const personalizationInFlight = new Map<string, Promise<PersonalizedAuthContext | null>>();

  const clearAllCaches = (): void => {
    personalizationGeneration += 1;
    personalizationCache.clear();
    personalizationInFlight.clear();
    clearPersonalizedCaches();
    clearBrowseCache();
  };

  const commitActiveChannelId = (next: string | null): void => {
    const prev = activeChannelId;
    if (prev === next) return;
    activeChannelId = next;
    setActiveOnBehalfOfUser(next);
    clearAllCaches();
    options?.onChannelChange?.(next, prev);
  };

  const trackStatus = (status: AuthStatus): AuthStatus => {
    if (status.mode === "authenticated") {
      const id = cleanUpdateId(status.activeChannel?.id);
      if (id) commitActiveChannelId(id);
    } else {
      commitActiveChannelId(null);
    }
    return status;
  };

  const statusFromResponse = (raw: unknown): AuthStatus | null => {
    const rec = asRecord(raw);
    if (!rec) return null;
    if (rec.ok === false) return null;
    return mapWireStatus(rec);
  };

  const getStatus = async (): Promise<AuthStatus> => {
    try {
      const raw = await media.request<unknown>("/auth/status", { method: "GET" });
      return trackStatus(statusFromResponse(raw) ?? OFFLINE_STATUS);
    } catch {
      return trackStatus(OFFLINE_STATUS);
    }
  };

  const postAction = async (path: string, body?: Record<string, unknown>): Promise<AuthStatus> => {
    let raw: unknown;
    try {
      raw = await media.request<unknown>(path, {
        method: "POST",
        ...(body !== undefined
          ? {
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body),
            }
          : {}),
      });
    } catch (err) {
      throw authErrorFor(err);
    }
    const mapped = statusFromResponse(raw);
    if (!mapped) {
      const fallback = await getStatus();
      if (fallback.health !== "error") return fallback;
      throw new Error("Malformed auth response.");
    }
    return trackStatus(mapped);
  };

  const setActiveChannelId = (dataSyncId: string | null): void => {
    if (dataSyncId === null) {
      commitActiveChannelId(null);
      return;
    }
    if (typeof dataSyncId !== "string") throw new Error("Channel identifier is required.");
    if (CONTROL_CHAR_RE.test(dataSyncId)) throw new Error("Channel identifier is invalid.");
    const trimmed = dataSyncId.trim();
    if (!trimmed) throw new Error("Channel identifier is required.");
    if (trimmed.length > MAX_CHANNEL_ID_LENGTH) throw new Error("Channel identifier is invalid.");
    commitActiveChannelId(trimmed);
  };

  const getActiveChannelId = (): string | null => activeChannelId;

  const resolveEffectivePageId = (override?: unknown): string | null => {
    if (override !== undefined) {
      if (typeof override !== "string") throw new Error("Invalid on-behalf-of user identifier.");
      const trimmed = override.trim();
      if (trimmed) {
        if (trimmed.length > MAX_CHANNEL_ID_LENGTH || CONTROL_CHAR_RE.test(override)) {
          throw new Error("Invalid on-behalf-of user identifier.");
        }
        return trimmed;
      }
    }
    return activeChannelId;
  };

  const invokeSignedInnertube = async (
    endpoint: string,
    body: Record<string, unknown>,
    options?: { onBehalfOfUser?: string }
  ): Promise<Record<string, unknown>> => {
    const cleanEndpoint = requireText(endpoint, "InnerTube endpoint", 256);
    const bodyRec = asRecord(body);
    if (!bodyRec) throw new Error("InnerTube body must be an object.");
    const effectivePageId = resolveEffectivePageId(options?.onBehalfOfUser);
    const payload: Record<string, unknown> = {
      endpoint: cleanEndpoint,
      body: bodyRec,
      anonymousOnly: false,
      ...(effectivePageId ? { onBehalfOfUser: effectivePageId } : {}),
    };
    let raw: unknown;
    try {
      raw = await media.request<unknown>("/auth/innertube", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    } catch (err) {
      throw new Error(safeMutationError(err, "InnerTube request failed."));
    }
    const rec = asRecord(raw);
    if (!rec || rec.ok === false) {
      const msg = rec ? safeMutationError({ error: rec.error }, "InnerTube request failed.") : "InnerTube request failed.";
      throw new Error(msg);
    }
    if (typeof rec.status === "number" && Number.isFinite(rec.status) && (rec.status < 200 || rec.status >= 300)) {
      const msg = safeMutationError(
        { error: rec.error },
        `InnerTube request failed (HTTP ${Math.floor(rec.status)}).`
      );
      throw new Error(msg);
    }
    const data = asRecord(rec.data);
    if (data) return data;
    const { ok: _ok, status: _status, data: _data, error: _error, code: _code, ...rest } = rec;
    return rest;
  };

  const importCookiesWithKind = async (kind: CookieImportKind, payload: string): Promise<AuthStatus> => {
    const clean = typeof payload === "string" ? payload.trim() : "";
    if (!clean) throw new Error("Cookie payload is empty.");
    return postAction("/auth/import", { kind, payload: clean });
  };

  return {
    getStatus,
    async importCookies(cookieHeader) {
      return importCookiesWithKind("raw_cookie", cookieHeader);
    },
    importCookiesWithKind,
    async startDeviceCode() {
      let raw: unknown;
      try {
        raw = await media.request<unknown>("/auth/device-code", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        });
      } catch (err) {
        throw authErrorFor(err);
      }
      const rec = asRecord(raw);
      if (!rec || rec.ok === false) {
        throw new Error(redactClientAuthError(String(rec?.error ?? "Couldn't start device sign-in.")));
      }
      const deviceCode = typeof rec.deviceCode === "string" ? rec.deviceCode.trim() : "";
      const userCode = typeof rec.userCode === "string" ? rec.userCode.trim() : "";
      const verificationUrl =
        typeof rec.verificationUrl === "string" && rec.verificationUrl.startsWith("https://")
          ? rec.verificationUrl.trim()
          : "";
      const expiresAtMs = typeof rec.expiresAtMs === "number" && Number.isFinite(rec.expiresAtMs) ? rec.expiresAtMs : 0;
      const intervalSec =
        typeof rec.intervalSec === "number" && Number.isFinite(rec.intervalSec) && rec.intervalSec >= 1
          ? Math.floor(rec.intervalSec)
          : 5;
      if (!deviceCode || !userCode || !verificationUrl) {
        throw new Error("Malformed device code response.");
      }
      return { deviceCode, userCode, verificationUrl, expiresAtMs, intervalSec };
    },
    async pollDeviceCode(deviceCode, intervalSec) {
      const clean = typeof deviceCode === "string" ? deviceCode.trim() : "";
      if (!clean) return { status: "error", error: "Device code is missing." };
      let raw: unknown;
      try {
        raw = await media.request<unknown>("/auth/device-code/poll", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ deviceCode: clean, ...(intervalSec !== undefined ? { intervalSec } : {}) }),
        });
      } catch (err) {
        return { status: "error", error: authErrorFor(err).message };
      }
      const rec = asRecord(raw);
      if (!rec || rec.ok === false) {
        return { status: "error", error: redactClientAuthError(String(rec?.error ?? "Polling failed.")) };
      }
      const status = typeof rec.status === "string" ? rec.status : "error";
      if (status === "pending") {
        return { status: "pending", intervalSec: typeof rec.intervalSec === "number" ? rec.intervalSec : 5 };
      }
      if (status === "slow_down") {
        return { status: "slow_down", intervalSec: typeof rec.intervalSec === "number" ? rec.intervalSec : 10 };
      }
      if (status === "expired") {
        return { status: "expired", error: safeText(rec.error, 160) ?? "Device code expired." };
      }
      if (status === "denied") {
        return { status: "denied", error: safeText(rec.error, 160) ?? "Sign-in was denied." };
      }
      if (status === "authorized") {
        const mapped = trackStatus(
          mapWireStatus(rec.authStatus ?? rec) ?? { mode: "authenticated" as const, health: "ok" as const, channels: [] }
        );
        const expiresAtMs = typeof rec.expiresAtMs === "number" && Number.isFinite(rec.expiresAtMs) ? rec.expiresAtMs : 0;
        return { status: "authorized", expiresAtMs, authStatus: mapped };
      }
      return { status: "error", error: redactClientAuthError(String(rec.error ?? "Polling failed.")) };
    },
    async refreshOAuth() {
      return postAction("/auth/oauth/refresh", {});
    },
    async getPersonalizationContext(reqOptions) {
      const regionKey = safeText(reqOptions?.region, 8)?.toUpperCase() ?? "";
      const langKey = safeText(reqOptions?.language, 16)?.toLowerCase() ?? "";
      const cacheKey = `${regionKey}|${langKey}`;

      const cached = personalizationCache.get(cacheKey);
      if (cached) {
        const now = readAuthClock(options?.now);
        if (now < cached.expiresAtMs) {
          // Promote recency for LRU eviction.
          personalizationCache.delete(cacheKey);
          personalizationCache.set(cacheKey, cached);
          return clonePersonalizationContext(cached.context);
        }
        personalizationCache.delete(cacheKey);
      }

      const existing = personalizationInFlight.get(cacheKey);
      if (existing) {
        const resolved = await existing;
        return resolved ? clonePersonalizationContext(resolved) : clonePersonalizationContext(ANONYMOUS_PERSONALIZATION);
      }

      const params = new URLSearchParams();
      if (reqOptions?.region) params.set("gl", reqOptions.region);
      if (reqOptions?.language) params.set("hl", reqOptions.language);
      const qs = params.toString();
      const generation = personalizationGeneration;

      const load = (async (): Promise<PersonalizedAuthContext | null> => {
        try {
          const raw = await media.request<unknown>(`/auth/personalization${qs ? `?${qs}` : ""}`, { method: "GET" });
          const rec = asRecord(raw);
          const ctx = asRecord(rec?.context ?? rec);
          if (!ctx || rec?.ok === false) return null;
          const authenticated = ctx.authenticated === true;
          const headers: Record<string, string> = {};
          const rawHeaders = asRecord(ctx.headers);
          if (rawHeaders) {
            for (const [k, v] of Object.entries(rawHeaders)) {
              if (typeof v === "string" && !/^(cookie|authorization)$/i.test(k)) {
                headers[k] = v;
              }
            }
          }
          const mapped: PersonalizedAuthContext = {
            authenticated,
            authMode: authenticated ? "authenticated" : "anonymous",
            ...(ctx.authMethod === "browser" || ctx.authMethod === "import" || ctx.authMethod === "device_code"
              ? { authMethod: ctx.authMethod }
              : {}),
            headers,
            ...(safeText(ctx.onBehalfOfUser, 256) ? { onBehalfOfUser: safeText(ctx.onBehalfOfUser, 256) } : {}),
            ...(safeText(ctx.pageId, 256) ? { pageId: safeText(ctx.pageId, 256) } : {}),
            gl: safeText(ctx.gl ?? ctx.region, 8)?.toUpperCase() ?? "US",
            hl: safeText(ctx.hl ?? ctx.language, 16)?.toLowerCase() ?? "en",
            region: safeText(ctx.region ?? ctx.gl, 8)?.toUpperCase() ?? "US",
            language: safeText(ctx.language ?? ctx.hl, 16)?.toLowerCase() ?? "en",
            scopes: Array.isArray(ctx.scopes)
              ? ctx.scopes.filter((s): s is string => typeof s === "string")
              : [],
            ...(safeText(ctx.accountName, 160) ? { accountName: safeText(ctx.accountName, 160) } : {}),
            ...(safeText(ctx.handle, 128) ? { handle: safeText(ctx.handle, 128) } : {}),
            ...(safeText(ctx.avatarUrl, 512) ? { avatarUrl: safeText(ctx.avatarUrl, 512) } : {}),
            health: ctx.health === "ok" ? "ok" : ctx.health === "expired" ? "expired" : "anonymous",
            ...(typeof ctx.lastVerifiedMs === "number" && Number.isFinite(ctx.lastVerifiedMs)
              ? { lastVerifiedMs: ctx.lastVerifiedMs }
              : {}),
            ...(typeof ctx.expiresAtMs === "number" && Number.isFinite(ctx.expiresAtMs)
              ? { expiresAtMs: ctx.expiresAtMs }
              : {}),
          };
          if (generation === personalizationGeneration) {
            personalizationCache.delete(cacheKey);
            personalizationCache.set(cacheKey, {
              context: clonePersonalizationContext(mapped),
              expiresAtMs: readAuthClock(options?.now) + PERSONALIZATION_CACHE_TTL_MS,
            });
            while (personalizationCache.size > PERSONALIZATION_CACHE_MAX_ENTRIES) {
              const oldest = personalizationCache.keys().next().value;
              if (oldest === undefined) break;
              personalizationCache.delete(oldest);
            }
          }
          return mapped;
        } catch {
          return null;
        }
      })();

      personalizationInFlight.set(cacheKey, load);
      const settle = (): void => {
        if (personalizationInFlight.get(cacheKey) === load) {
          personalizationInFlight.delete(cacheKey);
        }
      };
      load.then(settle, settle);

      const resolved = await load;
      return resolved ? clonePersonalizationContext(resolved) : clonePersonalizationContext(ANONYMOUS_PERSONALIZATION);
    },
    async refresh() {
      try {
        return await postAction("/auth/refresh", {});
      } catch (err) {
        const fallback = await getStatus();
        if (fallback.health === "error") throw authErrorFor(err);
        return fallback;
      }
    },
    async switchChannel(channelId) {
      const clean = typeof channelId === "string" ? channelId.trim() : "";
      if (!clean) throw new Error("Channel identifier is required.");
      return postAction("/auth/switch-channel", { dataSyncId: clean });
    },
    async signOut() {
      try {
        const status = await postAction("/auth/signout", {});
        commitActiveChannelId(null);
        clearAllCaches();
        return status;
      } catch (err) {
        commitActiveChannelId(null);
        clearAllCaches();
        throw err;
      }
    },
    setActiveChannelId,
    getActiveChannelId,
    invokeSignedInnertube,
    async createRemotePlaylist(title, description, privacyStatus) {
      const cleanTitle = requireText(title, "Playlist title", MAX_TITLE_LENGTH);
      const cleanDescription = optionalText(description, "Playlist description", MAX_DESCRIPTION_LENGTH);
      const privacy = privacyStatus === undefined ? "PRIVATE" : privacyStatus;
      if (typeof privacy !== "string" || !PLAYLIST_PRIVACY_VALUES.has(privacy)) {
        throw new Error("Invalid playlist privacy status.");
      }
      const data = await invokeSignedInnertube("playlist/create", {
        title: cleanTitle,
        ...(cleanDescription !== undefined ? { description: cleanDescription } : {}),
        privacyStatus: privacy,
      });
      const nested = asRecord(data.playlist);
      const rawId =
        typeof data.playlistId === "string"
          ? data.playlistId
          : typeof nested?.playlistId === "string"
            ? nested.playlistId
            : "";
      const playlistId = cleanUpdateId(rawId) ?? undefined;
      return {
        ...(playlistId ? { playlistId } : {}),
        raw: data,
      };
    },
    async deleteRemotePlaylist(playlistId) {
      const cleanId = requireText(playlistId, "Playlist identifier", MAX_CHANNEL_ID_LENGTH);
      await invokeSignedInnertube("playlist/delete", { playlistId: cleanId });
      return true;
    },
    async renameRemotePlaylist(playlistId, title, description) {
      const cleanId = requireText(playlistId, "Playlist identifier", MAX_CHANNEL_ID_LENGTH);
      const cleanTitle = requireText(title, "Playlist title", MAX_TITLE_LENGTH);
      const cleanDescription = optionalText(description, "Playlist description", MAX_DESCRIPTION_LENGTH);
      const actions: Array<Record<string, unknown>> = [
        { action: "ACTION_SET_PLAYLIST_NAME", playlistName: cleanTitle },
        ...(cleanDescription !== undefined
          ? [{ action: "ACTION_SET_PLAYLIST_DESCRIPTION", playlistDescription: cleanDescription }]
          : []),
      ];
      await invokeSignedInnertube("browse/edit_playlist", { playlistId: cleanId, actions });
      return true;
    },
    async addTrackToRemotePlaylist(playlistId, videoId) {
      const cleanId = requireText(playlistId, "Playlist identifier", MAX_CHANNEL_ID_LENGTH);
      const cleanVideoId = requireVideoId(videoId);
      await invokeSignedInnertube("browse/edit_playlist", {
        playlistId: cleanId,
        actions: [{ action: "ACTION_ADD_VIDEO", addedVideoId: cleanVideoId }],
      });
      return true;
    },
    async removeTrackFromRemotePlaylist(playlistId, videoId, setVideoId) {
      const cleanId = requireText(playlistId, "Playlist identifier", MAX_CHANNEL_ID_LENGTH);
      const cleanVideoId = requireVideoId(videoId);
      let cleanSetVideoId: string | undefined;
      if (setVideoId !== undefined) {
        cleanSetVideoId = requireText(setVideoId, "Playlist item identifier", MAX_SET_VIDEO_ID_LENGTH);
      }
      await invokeSignedInnertube("browse/edit_playlist", {
        playlistId: cleanId,
        actions: [
          {
            action: "ACTION_REMOVE_VIDEO",
            ...(cleanSetVideoId !== undefined ? { setVideoId: cleanSetVideoId } : {}),
            removedVideoId: cleanVideoId,
          },
        ],
      });
      return true;
    },
    async setRemoteLikeWithRollback(videoId, rating, optimistic) {
      const cleanVideoId = requireVideoId(videoId);
      if (rating !== "like" && rating !== "dislike" && rating !== "none") {
        throw new Error("Invalid like rating.");
      }
      try {
        optimistic?.apply?.();
      } catch (err) {
        try {
          optimistic?.rollback?.();
        } catch {
          // Rollback failures never mask the original error.
        }
        return {
          ok: false,
          error: safeMutationError(err, "Like update failed."),
          rolledBack: Boolean(optimistic?.rollback),
        };
      }
      const endpoint = rating === "like" ? "like/like" : rating === "dislike" ? "like/dislike" : "like/removelike";
      try {
        await invokeSignedInnertube(endpoint, { target: { videoId: cleanVideoId } });
        return { ok: true, data: { videoId: cleanVideoId, rating }, rolledBack: false };
      } catch (err) {
        try {
          optimistic?.rollback?.();
        } catch {
          // Rollback failures never mask the original error.
        }
        return {
          ok: false,
          error: safeMutationError(err, "Like update failed."),
          rolledBack: Boolean(optimistic?.rollback),
        };
      }
    },
    async createRemoteComment(createCommentParams, commentText, optimistic) {
      const cleanParams = requireText(
        createCommentParams,
        "Comment parameters",
        MAX_COMMENT_PARAMS_LENGTH
      );
      const cleanText = requireText(commentText, "Comment text", MAX_COMMENT_TEXT_LENGTH);
      try {
        optimistic?.apply?.();
      } catch (err) {
        try {
          optimistic?.rollback?.();
        } catch {
          // Rollback failures never mask the original error.
        }
        return {
          ok: false,
          error: safeMutationError(err, "Comment creation failed."),
          rolledBack: Boolean(optimistic?.rollback),
        };
      }
      try {
        const data = await invokeSignedInnertube("comment/create_comment", {
          createCommentParams: cleanParams,
          commentText: cleanText,
        });
        return { ok: true, data, rolledBack: false };
      } catch (err) {
        try {
          optimistic?.rollback?.();
        } catch {
          // Rollback failures never mask the original error.
        }
        return {
          ok: false,
          error: safeMutationError(err, "Comment creation failed."),
          rolledBack: Boolean(optimistic?.rollback),
        };
      }
    },
    async performRemoteCommentAction(action, optimistic) {
      const cleanAction = requireText(action, "Comment action", MAX_ACTION_LENGTH);
      try {
        optimistic?.apply?.();
      } catch (err) {
        try {
          optimistic?.rollback?.();
        } catch {
          // Rollback failures never mask the original error.
        }
        return {
          ok: false,
          error: safeMutationError(err, "Comment action failed."),
          rolledBack: Boolean(optimistic?.rollback),
        };
      }
      try {
        const data = await invokeSignedInnertube("comment/perform_comment_action", { action: cleanAction });
        return { ok: true, data, rolledBack: false };
      } catch (err) {
        try {
          optimistic?.rollback?.();
        } catch {
          // Rollback failures never mask the original error.
        }
        return {
          ok: false,
          error: safeMutationError(err, "Comment action failed."),
          rolledBack: Boolean(optimistic?.rollback),
        };
      }
    },
    async getSessionHealth() {
      try {
        const raw = await media.request<unknown>("/auth/health", { method: "GET" });
        const rec = asRecord(raw);
        if (!rec || rec.ok === false) return { status: await getStatus() };
        const statusRec = asRecord(rec.status);
        const hasStatusShape =
          (statusRec !== null && typeof statusRec.mode === "string") || typeof rec.mode === "string";
        if (!hasStatusShape) return { status: await getStatus() };
        const mapped = mapWireStatus(rec);
        if (!mapped) return { status: await getStatus() };
        let activeDataSyncId: string | null | undefined;
        if (rec.activeDataSyncId === null) {
          activeDataSyncId = null;
        } else {
          const cleanId = cleanUpdateId(rec.activeDataSyncId);
          if (cleanId) activeDataSyncId = cleanId;
        }
        trackStatus(mapped);
        if (mapped.mode === "authenticated" && typeof activeDataSyncId === "string") {
          commitActiveChannelId(activeDataSyncId);
        }
        const out: SessionHealthDiagnostics = { status: mapped };
        if (typeof rec.cookieCount === "number" && Number.isFinite(rec.cookieCount) && rec.cookieCount >= 0) {
          out.cookieCount = Math.floor(rec.cookieCount);
        }
        if (typeof rec.hasSapisid === "boolean") out.hasSapisid = rec.hasSapisid;
        if (typeof rec.hasOAuth === "boolean") out.hasOAuth = rec.hasOAuth;
        if (rec.quotaStatus === "ok" || rec.quotaStatus === "rate_limited" || rec.quotaStatus === "unknown") {
          out.quotaStatus = rec.quotaStatus;
        }
        if (activeDataSyncId !== undefined) out.activeDataSyncId = activeDataSyncId;
        return out;
      } catch {
        return { status: await getStatus() };
      }
    },
    invalidatePersonalizationCache() {
      clearAllCaches();
    },
  };
}

// Exported for focused tests.
export function parseAuthStatus(raw: unknown): AuthStatus | null {
  return mapWireStatus(raw);
}
