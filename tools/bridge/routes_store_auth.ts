/**
 * `/auth/*` and `/store/*` HTTP route handlers delegating to `tools/auth_vault.ts`
 * and `tools/local_store.ts` with strict secret redaction and auth isolation.
 */

import {
  type AuthMethod,
  type OAuthTokens,
  type SanitizedAuthStatus,
  type StoredCookie,
  buildPersonalizedAuthContext,
  extractBrowserSessionCookies,
  isOAuthTokenExpired,
  parseCookies,
  pollDeviceCodeToken,
  redactAuthError,
  refreshOAuthToken,
  requestDeviceCode,
  saveVault,
  verifyAccountMenu,
} from "../auth_vault";
import {
  type DownloadRecord,
  type LocalStore,
  type TrackInput,
  RESUME_MIN_DURATION_MS,
  isResumePositionComplete,
} from "../local_store";
import { ALLOWED_INNERTUBE_ENDPOINTS, authSession, clearAuthenticatedSession, getSanitizedSessionDiagnostics, persistVault, proxyInnertubeRequest, setOAuthBearerToken, syncFromMacOsWebKitCookies } from "./innertube_resolver";
import { stopChild } from "./mpv_engine";
import { bumpCommittedQueueRev, getBridgeMeta, log, redactErrorText, state } from "./playback_state";
import {
  WATCH_HISTORY_MODE_SETTING_KEY,
  WATCH_HISTORY_PAUSED_SETTING_KEY,
  resolveWatchHistoryMode,
  shouldBlockUpstreamWatchHistory,
} from "./privacy_proxy";
import { validateInnertubeEndpoint } from "./security";

let activeOAuthTokens: OAuthTokens | undefined;
let activeAuthMethod: AuthMethod | undefined;
let activeRegion = "US";
let activeLanguage = "en";
let lastInnertubeQuotaStatus: "ok" | "rate_limited" | "unknown" = "unknown";
let cachedWatchHistorySettings: Record<string, unknown> = {};

function isWatchHistorySettingKey(key: string): boolean {
  return key === WATCH_HISTORY_MODE_SETTING_KEY || key === WATCH_HISTORY_PAUSED_SETTING_KEY;
}

function validateWatchHistorySettingValue(key: string, value: unknown): { ok: true; value: unknown } | { ok: false; error: string } {
  if (key === WATCH_HISTORY_PAUSED_SETTING_KEY) {
    if (typeof value !== "boolean") return { ok: false, error: `${WATCH_HISTORY_PAUSED_SETTING_KEY} must be a boolean` };
    return { ok: true, value };
  }
  if (key === WATCH_HISTORY_MODE_SETTING_KEY) {
    if (value !== "local_only" && value !== "paused" && value !== "upstream") {
      return { ok: false, error: `${WATCH_HISTORY_MODE_SETTING_KEY} must be local_only, paused, or upstream` };
    }
    return { ok: true, value };
  }
  return { ok: true, value };
}

function syncWatchHistorySetting(key: string, value: unknown): void {
  if (isWatchHistorySettingKey(key)) {
    cachedWatchHistorySettings = { ...cachedWatchHistorySettings, [key]: value };
  }
}

function getMergedWatchHistorySettings(store?: LocalStore): Record<string, unknown> {
  return store ? { ...store.getAllSettings(), ...cachedWatchHistorySettings } : cachedWatchHistorySettings;
}

export function resetWatchHistorySettingsCache(): void {
  cachedWatchHistorySettings = {};
}

export function getActiveAuthMethod(): AuthMethod | undefined {
  return activeAuthMethod;
}

export function getServerPersonalizedAuthContext(options?: {
  region?: string;
  language?: string;
  includeSecretHeaders?: boolean;
}) {
  return buildPersonalizedAuthContext(
    {
      cookies: authSession.cookies,
      oauth: activeOAuthTokens,
      authMethod: activeAuthMethod,
      activeDataSyncId: authSession.dataSyncId,
      region: options?.region ?? activeRegion,
      language: options?.language ?? activeLanguage,
      status: authSession.status,
    },
    {
      region: options?.region ?? activeRegion,
      language: options?.language ?? activeLanguage,
      includeSecretHeaders: options?.includeSecretHeaders === true,
    },
  );
}

export interface RouteHelpers {
  json: (req: Request, status: number, body: unknown) => Response;
  readJson: (req: Request, maxBytes?: number) => Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; error: string }>;
  maxAuthBodyBytes: number;
}

const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const REGION_CODE_RE = /^[A-Za-z]{2}$/;
const LANGUAGE_CODE_RE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})?$/;
const decodeId = (raw: string): string | null => {
  try {
    const decoded = decodeURIComponent(raw);
    return CONTROL_CHAR_RE.test(decoded) ? null : decoded;
  } catch {
    return null;
  }
};
const isTrackObj = (v: unknown): v is TrackInput => Boolean(v && typeof v === "object" && !Array.isArray(v));
const errText = (err: unknown): string => (err instanceof Error ? err.message : String(err));
const POSITION_VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

function mapDownloadRecordForWire(row: DownloadRecord) {
  const durationSec =
    typeof row.durationMs === "number" && Number.isFinite(row.durationMs) && row.durationMs > 0
      ? Math.round(row.durationMs / 10) / 100
      : undefined;
  return {
    videoId: row.videoId,
    track: {
      videoId: row.videoId,
      title: row.title,
      artist: row.artist,
      ...(row.album ? { album: row.album } : {}),
      ...(row.thumbnailUrl ? { artworkUrl: row.thumbnailUrl } : {}),
      ...(durationSec !== undefined ? { durationSec } : {}),
    },
    status: row.status,
    progressPct: row.progressPct,
    ...(typeof row.bytesDownloaded === "number" ? { bytesDownloaded: row.bytesDownloaded } : {}),
    ...(typeof row.totalBytes === "number" ? { totalBytes: row.totalBytes } : {}),
    ...(row.error ? { error: row.error } : {}),
    addedAtMs: row.addedAtMs,
    updatedAtMs: row.updatedAtMs,
  };
}

export async function handleAuthRoute(req: Request, path: string, h: RouteHelpers, store?: LocalStore): Promise<Response | null> {
  if (req.method === "GET" && path === "/auth/status") return h.json(req, 200, { ok: true, ...authSession.status });

  if (req.method === "GET" && path === "/auth/health") {
    const diagnostics = getSanitizedSessionDiagnostics();
    return h.json(req, 200, {
      ok: true,
      status: authSession.status,
      ...diagnostics,
      quotaStatus: lastInnertubeQuotaStatus,
    });
  }

  if (req.method === "GET" && path === "/auth/personalization") {
    const url = new URL(req.url);
    const rawRegion = url.searchParams.get("gl") ?? url.searchParams.get("region") ?? undefined;
    const rawLanguage = url.searchParams.get("hl") ?? url.searchParams.get("language") ?? undefined;
    const region = rawRegion ? rawRegion.trim().toUpperCase() : undefined;
    const language = rawLanguage ? rawLanguage.trim().toLowerCase() : undefined;
    if (region && REGION_CODE_RE.test(region)) activeRegion = region;
    if (language && LANGUAGE_CODE_RE.test(language)) activeLanguage = language;
    return h.json(req, 200, {
      ok: true,
      context: getServerPersonalizedAuthContext({
        region: region && REGION_CODE_RE.test(region) ? region : undefined,
        language: language && LANGUAGE_CODE_RE.test(language) ? language : undefined,
        includeSecretHeaders: false,
      }),
    });
  }

  if (req.method === "POST" && path === "/auth/import") {
    const body = await h.readJson(req, h.maxAuthBodyBytes);
    if (!body.ok) return h.json(req, 400, { ok: false, error: body.error, code: "bad_request" });
    const { kind, payload } = body.data;
    if (kind !== "netscape_file" && kind !== "raw_cookie" && kind !== "json" && kind !== "browser_cookies") {
      return h.json(req, 400, { ok: false, error: "kind must be netscape_file, raw_cookie, json, or browser_cookies", code: "invalid_kind" });
    }
    if (typeof payload !== "string" || payload.trim().length === 0) {
      return h.json(req, 400, { ok: false, error: "payload must be a non-empty string", code: "invalid_payload" });
    }
    let parsedCookies: StoredCookie[];
    try { parsedCookies = parseCookies(kind, payload); } catch (err) {
      return h.json(req, 400, { ok: false, error: redactAuthError(errText(err)), code: "malformed" });
    }
    if (parsedCookies.length === 0) return h.json(req, 400, { ok: false, error: "no valid cookies found", code: "missing_cookies" });
    const check = extractBrowserSessionCookies(parsedCookies);
    if (!check.hasSapisid) {
      return h.json(req, 400, {
        ok: false,
        error: "Required YouTube sign-in cookie (SAPISID) was not found.",
        code: "missing_cookies",
        missingRequired: check.missingRequired,
      });
    }
    const myGen = ++authSession.generation;
    let verified: SanitizedAuthStatus;
    try { verified = await verifyAccountMenu(parsedCookies, undefined); } catch (err) {
      return h.json(req, 502, { ok: false, error: redactAuthError(errText(err), parsedCookies.map((c) => c.value)), code: "error" });
    }
    if (myGen !== authSession.generation) return h.json(req, 409, { ok: false, error: "auth state changed concurrently", code: "conflict" });
    if (verified.mode !== "authenticated" || verified.health !== "ok") {
      return h.json(req, 401, { ok: false, error: "cookie verification failed or session expired", code: "expired" });
    }
    const nextSyncId = verified.channels.find((c) => c.active)?.dataSyncId;
    const saved = persistVault(parsedCookies, nextSyncId, verified);
    if (!saved.ok) {
      return h.json(req, 500, {
        ok: false,
        error: redactAuthError(saved.error, parsedCookies.map((c) => c.value)),
        code: "vault_write_failed",
      });
    }
    activeAuthMethod = kind === "browser_cookies" ? "browser" : "import";
    activeOAuthTokens = undefined;
    setOAuthBearerToken(null);
    Object.assign(authSession, { cookies: parsedCookies, dataSyncId: nextSyncId, status: verified });
    log(`auth import ok (method=${activeAuthMethod}, cookies=${authSession.cookies.length})`);
    return h.json(req, 200, { ok: true, ...authSession.status });
  }

  if (req.method === "POST" && path === "/auth/device-code") {
    try {
      const challenge = await requestDeviceCode();
      log("auth device-code issued");
      return h.json(req, 200, { ok: true, ...challenge });
    } catch (err) {
      return h.json(req, 502, { ok: false, error: redactAuthError(errText(err)), code: "device_code_failed" });
    }
  }

  if (req.method === "POST" && path === "/auth/device-code/poll") {
    const body = await h.readJson(req);
    if (!body.ok) return h.json(req, 400, { ok: false, error: body.error, code: "bad_request" });
    const deviceCode = typeof body.data.deviceCode === "string" ? body.data.deviceCode.trim() : "";
    if (!deviceCode || deviceCode.length > 512 || CONTROL_CHAR_RE.test(deviceCode)) {
      return h.json(req, 400, { ok: false, error: "deviceCode is required", code: "bad_request" });
    }
    const intervalSec = typeof body.data.intervalSec === "number" && Number.isFinite(body.data.intervalSec)
      ? body.data.intervalSec
      : undefined;
    let result: Awaited<ReturnType<typeof pollDeviceCodeToken>>;
    try {
      result = await pollDeviceCodeToken(deviceCode, { currentIntervalSec: intervalSec });
    } catch (err) {
      return h.json(req, 502, {
        ok: false,
        error: redactAuthError(errText(err), [deviceCode]),
        code: "device_code_poll_failed",
      });
    }
    if (result.status !== "authorized") {
      return h.json(req, 200, { ok: true, ...result });
    }
    activeOAuthTokens = result.tokens;
    activeAuthMethod = "device_code";
    setOAuthBearerToken(result.tokens.accessToken);
    const verifiedStatus: SanitizedAuthStatus = {
      mode: "authenticated",
      health: "ok",
      accountName: authSession.status.accountName ?? "YouTube Music Account",
      lastVerifiedMs: Date.now(),
      channels: authSession.status.channels,
    };
    try {
      saveVault({
        version: 1,
        cookies: authSession.cookies,
        oauth: activeOAuthTokens,
        authMethod: "device_code",
        ...(authSession.dataSyncId ? { activeDataSyncId: authSession.dataSyncId } : {}),
        region: activeRegion,
        language: activeLanguage,
        status: verifiedStatus,
        updatedAtMs: Date.now(),
      });
    } catch (err) {
      const secrets = [deviceCode, result.tokens.accessToken, result.tokens.refreshToken].filter(
        (s): s is string => typeof s === "string" && s.length > 0,
      );
      return h.json(req, 500, { ok: false, error: redactAuthError(errText(err), secrets), code: "vault_write_failed" });
    }
    authSession.status = verifiedStatus;
    log("auth device-code authorized");
    return h.json(req, 200, {
      ok: true,
      status: "authorized",
      expiresAtMs: result.tokens.expiresAtMs,
      authStatus: verifiedStatus,
    });
  }

  if (req.method === "POST" && path === "/auth/oauth/refresh") {
    if (!activeOAuthTokens) {
      return h.json(req, 401, { ok: false, error: "no oauth session active", code: "unauthenticated" });
    }
    try {
      if (isOAuthTokenExpired(activeOAuthTokens)) {
        activeOAuthTokens = await refreshOAuthToken(activeOAuthTokens);
      }
      setOAuthBearerToken(activeOAuthTokens.accessToken);
      const refreshedStatus: SanitizedAuthStatus = {
        ...authSession.status,
        mode: "authenticated",
        health: "ok",
        lastVerifiedMs: Date.now(),
      };
      saveVault({
        version: 1,
        cookies: authSession.cookies,
        oauth: activeOAuthTokens,
        authMethod: activeAuthMethod ?? "device_code",
        ...(authSession.dataSyncId ? { activeDataSyncId: authSession.dataSyncId } : {}),
        region: activeRegion,
        language: activeLanguage,
        status: refreshedStatus,
        updatedAtMs: Date.now(),
      });
      authSession.status = refreshedStatus;
      log("auth oauth refresh ok");
      return h.json(req, 200, { ok: true, expiresAtMs: activeOAuthTokens.expiresAtMs, ...authSession.status });
    } catch (err) {
      const secrets = [activeOAuthTokens?.accessToken, activeOAuthTokens?.refreshToken].filter(
        (s): s is string => typeof s === "string" && s.length > 0,
      );
      authSession.status = { ...authSession.status, health: "expired" };
      log("auth oauth refresh failed health=expired");
      return h.json(req, 401, { ok: false, error: redactAuthError(errText(err), secrets), code: "expired", ...authSession.status });
    }
  }

  if (req.method === "POST" && path === "/auth/import-webview") {
    const synced = await syncFromMacOsWebKitCookies();
    if (!synced.ok) {
      const httpStatus =
        synced.code === "conflict" ? 409 :
        synced.code === "expired" ? 401 :
        synced.code === "vault_write_failed" ? 500 :
        synced.code === "error" ? 502 : 400;
      return h.json(req, httpStatus, { ok: false, error: synced.error, code: synced.code });
    }
    activeAuthMethod = "browser";
    activeOAuthTokens = undefined;
    setOAuthBearerToken(null);
    return h.json(req, 200, { ok: true, ...synced.status });
  }

  if (req.method === "POST" && path === "/auth/refresh") {
    if (authSession.cookies.length === 0) {
      const synced = await syncFromMacOsWebKitCookies();
      if (synced.ok) {
        activeAuthMethod = "browser";
        activeOAuthTokens = undefined;
        setOAuthBearerToken(null);
        return h.json(req, 200, { ok: true, ...synced.status });
      }
      return h.json(req, 200, { ok: true, ...authSession.status });
    }
    const { generation: myGen, cookies, dataSyncId: syncId } = authSession;
    let verified: SanitizedAuthStatus;
    try { verified = await verifyAccountMenu(cookies, syncId); } catch (err) {
      log("auth refresh failed health=error");
      return h.json(req, 502, { ok: false, error: redactAuthError(errText(err), cookies.map((c) => c.value)), code: "error", ...authSession.status });
    }
    if (myGen !== authSession.generation) return h.json(req, 409, { ok: false, error: "auth state changed concurrently", code: "conflict" });
    if (verified.health === "expired" || verified.mode !== "authenticated") {
      authSession.status = { ...authSession.status, health: "expired" };
      persistVault(cookies, syncId, authSession.status);
      log("auth refresh failed health=expired");
      return h.json(req, 401, { ok: false, error: "session expired", code: "expired", ...authSession.status });
    }
    authSession.status = verified;
    persistVault(cookies, syncId, authSession.status);
    log("auth refresh ok");
    return h.json(req, 200, { ok: true, ...authSession.status });
  }

  if (req.method === "POST" && path === "/auth/switch-channel") {
    const body = await h.readJson(req);
    if (!body.ok) return h.json(req, 400, { ok: false, error: body.error, code: "bad_request" });
    if (authSession.cookies.length === 0) return h.json(req, 401, { ok: false, error: "not signed in", code: "unauthenticated" });
    const rawSyncId = body.data.dataSyncId;
    let nextSyncId: string | undefined;
    if (rawSyncId !== undefined && rawSyncId !== null) {
      if (typeof rawSyncId !== "string") return h.json(req, 400, { ok: false, error: "dataSyncId must be a string or null", code: "invalid_channel" });
      const trimmed = rawSyncId.trim();
      if (trimmed.length > 256 || CONTROL_CHAR_RE.test(trimmed)) {
        return h.json(req, 400, { ok: false, error: "invalid dataSyncId", code: "invalid_channel" });
      }
      nextSyncId = trimmed.length > 0 ? trimmed : undefined;
    }
    const myGen = ++authSession.generation;
    const cookies = authSession.cookies;
    let verified: SanitizedAuthStatus;
    try { verified = await verifyAccountMenu(cookies, nextSyncId); } catch (err) {
      log("auth switch-channel failed health=error");
      return h.json(req, 502, { ok: false, error: redactAuthError(errText(err), cookies.map((c) => c.value)), code: "error" });
    }
    if (myGen !== authSession.generation) return h.json(req, 409, { ok: false, error: "auth state changed concurrently", code: "conflict" });
    if (verified.mode !== "authenticated" || verified.health !== "ok") {
      log("auth switch-channel failed health=expired");
      return h.json(req, 401, { ok: false, error: "channel switch rejected or session expired", code: "expired" });
    }
    const saved = persistVault(cookies, nextSyncId, verified);
    if (!saved.ok) {
      return h.json(req, 500, {
        ok: false,
        error: redactAuthError(saved.error, cookies.map((c) => c.value)),
        code: "vault_write_failed",
      });
    }
    authSession.dataSyncId = nextSyncId;
    authSession.status = verified;
    log("auth switch-channel ok");
    return h.json(req, 200, { ok: true, ...authSession.status });
  }

  if (req.method === "POST" && path === "/auth/signout") {
    activeOAuthTokens = undefined;
    activeAuthMethod = undefined;
    setOAuthBearerToken(null);
    clearAuthenticatedSession();
    if (!state.anonymousOnly) await stopChild();
    log("auth signout");
    return h.json(req, 200, { ok: true, ...authSession.status });
  }

  if (req.method === "POST" && path === "/auth/innertube") {
    const body = await h.readJson(req, h.maxAuthBodyBytes);
    if (!body.ok) return h.json(req, 400, { ok: false, error: body.error, code: "bad_request" });
    const { endpoint, body: payload } = body.data;
    const validEndpoint = validateInnertubeEndpoint(endpoint);
    if (!validEndpoint.ok || !ALLOWED_INNERTUBE_ENDPOINTS.has(validEndpoint.endpoint)) {
      return h.json(req, 400, { ok: false, error: "endpoint not allowed", code: "invalid_endpoint" });
    }
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      return h.json(req, 400, { ok: false, error: "body must be a json object", code: "invalid_body" });
    }
    const effectiveSettings = getMergedWatchHistorySettings(store);
    if (shouldBlockUpstreamWatchHistory(validEndpoint.endpoint, effectiveSettings)) {
      const mode = resolveWatchHistoryMode(effectiveSettings);
      return h.json(req, 403, {
        ok: false,
        error: "upstream watch history ping blocked in local-only/paused mode",
        code: "watch_history_local_only",
        mode,
      });
    }
    const rawOnBehalf = body.data.onBehalfOfUser;
    let onBehalfOfUser: string | undefined;
    if (typeof rawOnBehalf === "string") {
      const trimmed = rawOnBehalf.trim();
      if (trimmed.length > 0 && trimmed.length <= 256 && !CONTROL_CHAR_RE.test(trimmed)) {
        onBehalfOfUser = trimmed;
      }
    }
    const result = await proxyInnertubeRequest(
      validEndpoint.endpoint,
      payload as Record<string, unknown>,
      body.data.anonymousOnly === true,
      onBehalfOfUser ? { onBehalfOfUser } : undefined,
    );
    if (result.status === 429) {
      lastInnertubeQuotaStatus = "rate_limited";
    } else if (result.status >= 200 && result.status < 300) {
      lastInnertubeQuotaStatus = "ok";
    }
    return h.json(req, result.status, result.body);
  }
  return null;
}

export async function handleStoreRoute(req: Request, url: URL, path: string, store: LocalStore, h: RouteHelpers): Promise<Response | null> {
  const err400 = (err: unknown, fallback: string) => h.json(req, 400, { ok: false, error: redactErrorText(errText(err)) || fallback });

  if (req.method === "GET" && path === "/store/likes") return h.json(req, 200, { ok: true, likes: store.listLikes() });
  if (req.method === "POST" && path === "/store/likes/toggle") {
    const body = await h.readJson(req);
    if (!body.ok) return h.json(req, 400, { ok: false, error: body.error });
    if (!isTrackObj(body.data.track)) return h.json(req, 400, { ok: false, error: "track must be an object" });
    try { return h.json(req, 200, { ok: true, ...store.toggleLike(body.data.track) }); } catch (err) { return err400(err, "invalid track"); }
  }
  if (req.method === "GET" && path === "/store/playlists") return h.json(req, 200, { ok: true, playlists: store.listPlaylists() });
  if (req.method === "POST" && path === "/store/playlists") {
    const body = await h.readJson(req);
    if (!body.ok) return h.json(req, 400, { ok: false, error: body.error });
    const { name, description, artworkUrl } = body.data;
    if (typeof name !== "string" || name.trim().length === 0) return h.json(req, 400, { ok: false, error: "name must be a non-empty string" });
    try {
      return h.json(req, 201, { ok: true, playlist: store.createPlaylist(name, typeof description === "string" ? description : null, typeof artworkUrl === "string" ? artworkUrl : null) });
    } catch (err) { return err400(err, "invalid playlist"); }
  }
  if (path.startsWith("/store/playlists/")) {
    const parts = path.slice("/store/playlists/".length).split("/");
    if (parts.length === 1 && parts[0]) {
      const playlistId = decodeId(parts[0]);
      if (!playlistId) return h.json(req, 400, { ok: false, error: "invalid playlist id" });
      if (req.method === "GET") {
        const playlist = store.getPlaylist(playlistId);
        return playlist ? h.json(req, 200, { ok: true, playlist }) : h.json(req, 404, { ok: false, error: "playlist not found" });
      }
      if (req.method === "DELETE") {
        return store.deletePlaylist(playlistId) ? h.json(req, 200, { ok: true, deleted: true }) : h.json(req, 404, { ok: false, error: "playlist not found" });
      }
      if (req.method === "PATCH") {
        const body = await h.readJson(req);
        if (!body.ok) return h.json(req, 400, { ok: false, error: body.error });
        if (typeof body.data.name !== "string" || body.data.name.trim().length === 0) {
          return h.json(req, 400, { ok: false, error: "name must be a non-empty string" });
        }
        const description = typeof body.data.description === "string" ? body.data.description : undefined;
        try {
          const playlist = store.renamePlaylist(playlistId, body.data.name, description);
          return playlist ? h.json(req, 200, { ok: true, playlist }) : h.json(req, 404, { ok: false, error: "playlist not found" });
        } catch (err) { return err400(err, "invalid playlist"); }
      }
    } else if (parts.length === 2 && parts[0] && parts[1] === "tracks" && req.method === "POST") {
      const playlistId = decodeId(parts[0]);
      if (!playlistId) return h.json(req, 400, { ok: false, error: "invalid playlist id" });
      const body = await h.readJson(req);
      if (!body.ok) return h.json(req, 400, { ok: false, error: body.error });
      if (!isTrackObj(body.data.track)) return h.json(req, 400, { ok: false, error: "track must be an object" });
      try {
        const item = store.addTrackToPlaylist(playlistId, body.data.track);
        return item ? h.json(req, 201, { ok: true, item }) : h.json(req, 404, { ok: false, error: "playlist not found" });
      } catch (err) { return err400(err, "invalid track"); }
    } else if (parts.length === 3 && parts[0] && parts[1] === "tracks" && parts[2] && req.method === "DELETE") {
      const playlistId = decodeId(parts[0]);
      const videoId = decodeId(parts[2]);
      if (!playlistId || !videoId) return h.json(req, 400, { ok: false, error: "invalid playlist id or videoId" });
      return store.removeTrackFromPlaylist(playlistId, videoId) ? h.json(req, 200, { ok: true, deleted: true }) : h.json(req, 404, { ok: false, error: "track or playlist not found" });
    }
  }
  if (req.method === "DELETE" && path === "/store/history") {
    const deleted = store.clearHistory();
    return h.json(req, 200, { ok: true, deleted });
  }
  if (req.method === "GET" && path === "/store/history") {
    const rawLimit = url.searchParams.get("limit");
    const parsed = rawLimit !== null ? Number(rawLimit) : 50;
    return h.json(req, 200, { ok: true, history: store.listHistory(Number.isFinite(parsed) ? Math.max(1, Math.min(500, Math.floor(parsed))) : 50) });
  }
  if (req.method === "POST" && path === "/store/history") {
    const body = await h.readJson(req);
    if (!body.ok) return h.json(req, 400, { ok: false, error: body.error });
    if (!isTrackObj(body.data.track)) return h.json(req, 400, { ok: false, error: "track must be an object" });
    const mode = resolveWatchHistoryMode(getMergedWatchHistorySettings(store));
    if (mode === "paused") {
      return h.json(req, 200, { ok: true, entry: null, paused: true, mode });
    }
    try { return h.json(req, 201, { ok: true, entry: store.recordPlay(body.data.track), mode }); } catch (err) { return err400(err, "invalid track"); }
  }
  if (req.method === "GET" && path === "/store/queue") return h.json(req, 200, { ok: true, queue: store.getQueueState(), ...getBridgeMeta() });
  if ((req.method === "POST" || req.method === "PUT") && path === "/store/queue") {
    const body = await h.readJson(req, h.maxAuthBodyBytes);
    if (!body.ok) return h.json(req, 400, { ok: false, error: body.error });
    const { activeVideoId, activeEntryId, activeIndex, positionMs, items } = body.data;
    if (!Array.isArray(items)) return h.json(req, 400, { ok: false, error: "items must be an array" });
    if (activeVideoId !== null && activeVideoId !== undefined && typeof activeVideoId !== "string") return h.json(req, 400, { ok: false, error: "activeVideoId must be a string or null" });
    if (activeEntryId !== null && activeEntryId !== undefined && typeof activeEntryId !== "string") return h.json(req, 400, { ok: false, error: "activeEntryId must be a string or null" });
    if (activeIndex !== null && activeIndex !== undefined && (typeof activeIndex !== "number" || !Number.isFinite(activeIndex) || activeIndex < 0)) return h.json(req, 400, { ok: false, error: "activeIndex must be a non-negative finite number or null" });
    if (positionMs !== null && positionMs !== undefined && (typeof positionMs !== "number" || !Number.isFinite(positionMs))) return h.json(req, 400, { ok: false, error: "positionMs must be a finite number" });
    try {
      const queue = store.saveQueueState({
        activeVideoId: typeof activeVideoId === "string" ? activeVideoId : null,
        activeEntryId: typeof activeEntryId === "string" ? activeEntryId : null,
        activeIndex: typeof activeIndex === "number" ? activeIndex : null,
        positionMs: typeof positionMs === "number" ? positionMs : 0,
        items: items as TrackInput[],
      });
      return h.json(req, 200, { ok: true, queue, bridgeEpochId: state.bridgeEpochId, committedQueueRev: bumpCommittedQueueRev() });
    } catch (err) { return err400(err, "invalid queue state"); }
  }
  if (req.method === "GET" && path === "/store/downloads") {
    return h.json(req, 200, { ok: true, downloads: store.listDownloads().map(mapDownloadRecordForWire) });
  }
  if (path.startsWith("/store/positions/")) {
    const rawId = path.slice("/store/positions/".length);
    const videoId = decodeId(rawId);
    if (!videoId || !POSITION_VIDEO_ID_RE.test(videoId)) {
      return h.json(req, 400, { ok: false, error: "invalid videoId" });
    }
    if (req.method === "GET") {
      return h.json(req, 200, { ok: true, position: store.getResumePosition(videoId) });
    }
    if (req.method === "PUT") {
      const body = await h.readJson(req);
      if (!body.ok) return h.json(req, 400, { ok: false, error: body.error });
      const { positionMs, durationMs } = body.data;
      if (typeof positionMs !== "number" || !Number.isFinite(positionMs) || positionMs < 0) {
        return h.json(req, 400, { ok: false, error: "positionMs must be a non-negative finite number" });
      }
      if (durationMs !== undefined && durationMs !== null && (typeof durationMs !== "number" || !Number.isFinite(durationMs) || durationMs < 0)) {
        return h.json(req, 400, { ok: false, error: "durationMs must be a non-negative finite number or null" });
      }
      const normDurationMs = typeof durationMs === "number" && durationMs > 0 ? Math.floor(durationMs) : null;
      const normPositionMs = Math.floor(positionMs);
      if (normDurationMs !== null && isResumePositionComplete(normPositionMs, normDurationMs)) {
        store.clearResumePosition(videoId);
        return h.json(req, 200, { ok: true, position: null, cleared: true });
      }
      if (normDurationMs !== null && normDurationMs < RESUME_MIN_DURATION_MS) {
        return h.json(req, 200, { ok: true, position: null, cleared: false, skipped: true });
      }
      try {
        const saved = store.saveResumePosition(videoId, normPositionMs, normDurationMs);
        return h.json(req, 200, { ok: true, position: saved, cleared: false });
      } catch (err) {
        return err400(err, "invalid resume position");
      }
    }
  }
  if (req.method === "GET" && path === "/store/settings") {
    const settings = getMergedWatchHistorySettings(store);
    return h.json(req, 200, { ok: true, settings });
  }
  if (req.method === "PUT" && path.startsWith("/store/settings/")) {
    const key = decodeId(path.slice("/store/settings/".length));
    if (!key || key.trim().length === 0) return h.json(req, 400, { ok: false, error: "invalid setting key" });
    const body = await h.readJson(req);
    if (!body.ok) return h.json(req, 400, { ok: false, error: body.error });
    if (body.data.value === undefined) return h.json(req, 400, { ok: false, error: "value is required" });
    if (isWatchHistorySettingKey(key)) {
      const checked = validateWatchHistorySettingValue(key, body.data.value);
      if (!checked.ok) return h.json(req, 400, { ok: false, error: checked.error });
      syncWatchHistorySetting(key, checked.value);
      return h.json(req, 200, { ok: true, key, value: checked.value });
    }
    try {
      store.setSetting(key, body.data.value);
      return h.json(req, 200, { ok: true, key, value: body.data.value });
    } catch (err) { return err400(err, "invalid setting"); }
  }
  if (req.method === "POST" && path === "/store/settings") {
    const body = await h.readJson(req);
    if (!body.ok) return h.json(req, 400, { ok: false, error: body.error });
    const { key, value } = body.data;
    if (typeof key !== "string" || key.trim().length === 0) return h.json(req, 400, { ok: false, error: "key must be a non-empty string" });
    if (value === undefined) return h.json(req, 400, { ok: false, error: "value is required" });
    if (isWatchHistorySettingKey(key)) {
      const checked = validateWatchHistorySettingValue(key, value);
      if (!checked.ok) return h.json(req, 400, { ok: false, error: checked.error });
      syncWatchHistorySetting(key, checked.value);
      return h.json(req, 200, { ok: true, key, value: checked.value });
    }
    try {
      store.setSetting(key, value);
      return h.json(req, 200, { ok: true, key, value });
    } catch (err) { return err400(err, "invalid setting"); }
  }
  return null;
}
