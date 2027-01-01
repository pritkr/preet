/**
 * InnerTube proxy, auth session state, upstream header builder, and stream
 * probe/prefetch helpers for the dev media bridge.
 *
 * Cookies and SAPISIDHASH are sent strictly over HTTPS in-process via fetch
 * and never passed on subprocess argv or logged.
 */

import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";

import {
  type AuthVaultData,
  type SanitizedAuthStatus,
  type StoredCookie,
  buildCookieHeader as buildVaultCookieHeader,
  buildSapisidHashHeader,
  loadVault,
  parseCookies,
  redactAuthError,
  saveVault,
  verifyAccountMenu,
  wipeVault,
} from "../auth_vault";
import { readMacOsWebKitYouTubeCookies } from "./macos_webkit_cookies";
import { type AudioQuality, IOS_USER_AGENT, log, redactErrorText, redactUrl } from "./playback_state";
import { isPrivateOrLoopbackIp, validateInnertubeEndpoint, validateStreamUrl } from "./security";

export const WEB_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
export const YTM_ORIGIN = "https://music.youtube.com";
export const ALLOWED_INNERTUBE_ENDPOINTS = new Set([
  "account/account_menu",
  "browse",
  "browse/edit_playlist",
  "comment/create_comment",
  "comment/perform_comment_action",
  "feedback",
  "history",
  "like/dislike",
  "like/like",
  "like/removelike",
  "music/get_search_suggestions",
  "next",
  "player",
  "playlist/create",
  "playlist/delete",
  "search",
  "subscription/subscribe",
  "subscription/unsubscribe",
]);
export const MAX_USER_AGENT_LEN = 512;
export const PREFETCH_TTL_MS = 5 * 60 * 1000;

const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const REPO_ROOT = resolve(import.meta.dir, "..", "..");
export const ANONYMOUS_AUTH_STATUS: SanitizedAuthStatus = { mode: "anonymous", health: "anonymous", channels: [] };

const NETSCAPE_COOKIE_HEADER = "# Netscape HTTP Cookie File\n";
const COOKIE_FIELD_INVALID_RE = /[\r\n\t\x00]/;

function isValidNetscapeCookieField(value: unknown): value is string {
  return typeof value === "string" && !COOKIE_FIELD_INVALID_RE.test(value);
}

/**
 * Formats stored cookies as a Netscape HTTP Cookie File (legacy serializer;
 * native streaming sends cookies strictly over HTTPS in-process via fetch).
 * Enforces Python MozillaCookieJar's invariant that `includeSubdomains` is
 * `"TRUE"` if and only if the domain starts with `"."`.
 * Malformed entries are skipped rather than sanitized so a cookie value can
 * never escape its tab-delimited column.
 */
export function formatNetscapeCookies(cookies: readonly StoredCookie[]): string {
  const lines: string[] = [NETSCAPE_COOKIE_HEADER];
  if (!Array.isArray(cookies)) return NETSCAPE_COOKIE_HEADER;
  for (const cookie of cookies) {
    if (!cookie || typeof cookie !== "object") continue;
    const { domain, path, name, value } = cookie;
    if (!isValidNetscapeCookieField(domain)) continue;
    const trimmedDomain = domain.trim();
    if (trimmedDomain.length === 0) continue;
    if (!isValidNetscapeCookieField(name) || name.length === 0) continue;
    if (!isValidNetscapeCookieField(value)) continue;
    if (!isValidNetscapeCookieField(path)) continue;
    const normalizedDomain =
      cookie.includeSubdomains && !trimmedDomain.startsWith(".") ? `.${trimmedDomain}` : trimmedDomain;
    const includeSubdomains = normalizedDomain.startsWith(".") ? "TRUE" : "FALSE";
    const secure = cookie.secure ? "TRUE" : "FALSE";
    const expires =
      typeof cookie.expires === "number" && Number.isFinite(cookie.expires) && cookie.expires > 0
        ? Math.floor(cookie.expires)
        : 0;
    const cookiePath = path || "/";
    lines.push(`${normalizedDomain}\t${includeSubdomains}\t${cookiePath}\t${secure}\t${expires}\t${name}\t${value}\n`);
  }
  return lines.join("");
}

/**
 * Writes an owner-only (0600) ephemeral Netscape cookie file (legacy helper).
 * Returns null when no valid cookies exist or writing fails. Never logs
 * cookie names, values, or file contents.
 */
export function writeEphemeralCookieFile(cookies: readonly StoredCookie[]): string | null {
  const content = formatNetscapeCookies(cookies);
  if (content === NETSCAPE_COOKIE_HEADER) return null;
  const filePath = join(tmpdir(), `preet-cookies-${process.pid}-${randomBytes(8).toString("hex")}.txt`);
  try {
    writeFileSync(filePath, content, { mode: 0o600, encoding: "utf8" });
    try {
      chmodSync(filePath, 0o600);
    } catch {
      // best-effort permission hardening; file was created with mode 0600
    }
    return filePath;
  } catch {
    try {
      unlinkSync(filePath);
    } catch {
      // ignore cleanup failures
    }
    return null;
  }
}

/** Removes an ephemeral cookie file if present, ignoring all errors. */
export function removeEphemeralCookieFile(filePath: string | null | undefined): void {
  if (typeof filePath !== "string" || filePath.length === 0) return;
  try {
    unlinkSync(filePath);
  } catch {
    // already gone or inaccessible
  }
}

export interface AuthSession {
  cookies: StoredCookie[];
  dataSyncId: string | undefined;
  authUser?: string;
  oauthBearer?: string;
  status: SanitizedAuthStatus;
  generation: number;
}

export const authSession: AuthSession = {
  cookies: [],
  dataSyncId: undefined,
  authUser: "0",
  oauthBearer: undefined,
  status: { ...ANONYMOUS_AUTH_STATUS },
  generation: 0,
};

export interface InnertubeRequestOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  authUser?: string;
  onBehalfOfUser?: string;
  oauthBearer?: string;
  maxRetries?: number;
  retryDelayMs?: number;
}

export interface AdaptiveAudioFormat {
  itag?: number;
  url?: string;
  mimeType?: string;
  bitrate?: number;
  averageBitrate?: number;
  audioQuality?: string;
  contentLength?: string | number;
  approxDurationMs?: string | number;
}

export interface ResolvedAudioStream {
  url: string;
  itag: number | null;
  mimeType: string;
  bitrate: number;
  quality: AudioQuality;
  contentLength: number | null;
  approxDurationMs: number | null;
}

export interface PrefetchedProbe {
  url: string;
  userAgent: string;
  anonymousOnly: boolean;
  totalSize: number | null;
  contentType: string;
  supportsRange: boolean;
  cachedAtMs: number;
}

let prefetchCache: PrefetchedProbe | null = null;

export interface SanitizedSessionDiagnostics {
  mode: SanitizedAuthStatus["mode"];
  health: SanitizedAuthStatus["health"];
  cookieCount: number;
  hasSapisid: boolean;
  hasOAuth: boolean;
  activeDataSyncId: string | null;
  lastVerifiedMs?: number;
}

/**
 * Returns non-secret auth/cookie health metadata for UI diagnostics.
 * Never returns cookie names, values, SAPISID, or bearer tokens.
 */
export function getSanitizedSessionDiagnostics(): SanitizedSessionDiagnostics {
  const hasSapisid = authSession.cookies.some(
    (c) => c.name === "SAPISID" || c.name === "__Secure-3PAPISID",
  );
  return {
    mode: authSession.status.mode,
    health: authSession.status.health,
    cookieCount: authSession.cookies.length,
    hasSapisid,
    hasOAuth: Boolean(authSession.oauthBearer),
    activeDataSyncId: authSession.dataSyncId ?? null,
    ...(typeof authSession.status.lastVerifiedMs === "number"
      ? { lastVerifiedMs: authSession.status.lastVerifiedMs }
      : {}),
  };
}

export const getActiveSecretValues = (): string[] => {
  const secrets = authSession.cookies.map((c) => c.value);
  if (authSession.oauthBearer) secrets.push(authSession.oauthBearer);
  return secrets;
};

export function setOAuthBearerToken(token: string | null): void {
  if (token === null) {
    authSession.oauthBearer = undefined;
    return;
  }
  const cleaned = token.trim();
  if (!cleaned || CONTROL_CHAR_RE.test(cleaned) || /\s/.test(cleaned)) {
    throw new Error("Invalid OAuth bearer token");
  }
  authSession.oauthBearer = cleaned;
}

export function persistVault(
  cookies: StoredCookie[],
  dataSyncId: string | undefined,
  status: SanitizedAuthStatus,
): { ok: true } | { ok: false; error: string } {
  const data: AuthVaultData = {
    version: 1,
    cookies,
    ...(dataSyncId ? { activeDataSyncId: dataSyncId } : {}),
    status,
    updatedAtMs: Date.now(),
  };
  try {
    saveVault(data);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: redactAuthError(err instanceof Error ? err.message : String(err)) };
  }
}

function isInsideRepoRoot(targetPath: string, repoRoot: string): boolean {
  const normalizedRoot = repoRoot.endsWith(sep) ? repoRoot : `${repoRoot}${sep}`;
  return targetPath === repoRoot || targetPath.startsWith(normalizedRoot);
}

export function isYouTubeHttpsUrl(targetUrl: string): boolean {
  return validateStreamUrl(targetUrl).ok;
}

function loadExternalCookies(): StoredCookie[] {
  const rawPath = process.env.PREET_COOKIES_PATH?.trim();
  if (!rawPath) {
    log("cookies=none");
    return [];
  }
  let resolvedRepo = REPO_ROOT;
  try { resolvedRepo = realpathSync(REPO_ROOT); } catch { /* keep logical REPO_ROOT */ }
  const resolvedPath = resolve(rawPath);
  if (isInsideRepoRoot(resolvedPath, REPO_ROOT) || isInsideRepoRoot(resolvedPath, resolvedRepo)) {
    log("warning: cookies=refused (path inside repo root)");
    return [];
  }
  if (!existsSync(resolvedPath)) {
    log("cookies=none");
    return [];
  }
  try {
    const realTarget = realpathSync(resolvedPath);
    if (isInsideRepoRoot(realTarget, REPO_ROOT) || isInsideRepoRoot(realTarget, resolvedRepo)) {
      log("warning: cookies=refused (path inside repo root)");
      return [];
    }
  } catch {
    log("cookies=none");
    return [];
  }
  let content: string;
  try { content = readFileSync(resolvedPath, "utf8"); } catch {
    log("cookies=none");
    return [];
  }
  try {
    const parsed = parseCookies("netscape_file", content);
    if (parsed.length === 0) { log("cookies=none"); return []; }
    log(`cookies=loaded (${parsed.length} entries)`);
    return parsed;
  } catch {
    log("cookies=none");
    return [];
  }
}

export function initAuthState(): void {
  try {
    const vault = loadVault();
    if (vault && Array.isArray(vault.cookies) && vault.cookies.length > 0) {
      authSession.cookies = vault.cookies;
      authSession.dataSyncId = vault.activeDataSyncId;
      authSession.status = vault.status;
      log(`auth=vault (${authSession.cookies.length} cookies, health=${authSession.status.health})`);
      return;
    }
  } catch (err) {
    log(`warning: vault load skipped (${redactAuthError(err instanceof Error ? err.message : String(err))})`);
  }
  const fallback = loadExternalCookies();
  if (fallback.length > 0) {
    authSession.cookies = fallback;
    authSession.dataSyncId = undefined;
    authSession.status = { mode: "authenticated", health: "ok", channels: [] };
  }
}

export async function syncFromMacOsWebKitCookies(): Promise<
  | { ok: true; status: SanitizedAuthStatus; cookieCount: number }
  | { ok: false; error: string; code: "unsupported" | "missing_cookies" | "expired" | "conflict" | "vault_write_failed" | "error" }
> {
  if (process.platform !== "darwin") {
    return { ok: false, error: "macOS WebKit cookie sync is only available on macOS", code: "unsupported" };
  }
  const found = readMacOsWebKitYouTubeCookies();
  if (found.cookies.length === 0) {
    return { ok: false, error: "No signed-in YouTube Music WebView cookies found yet.", code: "missing_cookies" };
  }
  const myGen = ++authSession.generation;
  let verified: SanitizedAuthStatus;
  try {
    verified = await verifyAccountMenu(found.cookies, undefined);
  } catch (err) {
    return {
      ok: false,
      error: redactAuthError(err instanceof Error ? err.message : String(err), found.cookies.map((c) => c.value)),
      code: "error",
    };
  }
  if (myGen !== authSession.generation) {
    return { ok: false, error: "auth state changed concurrently", code: "conflict" };
  }
  if (verified.mode !== "authenticated" || verified.health !== "ok") {
    return { ok: false, error: "WebView session expired or not signed in to YouTube Music.", code: "expired" };
  }
  const nextSyncId = verified.channels.find((c) => c.active)?.dataSyncId;
  const saved = persistVault(found.cookies, nextSyncId, verified);
  if (!saved.ok) {
    return { ok: false, error: saved.error, code: "vault_write_failed" };
  }
  authSession.cookies = found.cookies;
  authSession.dataSyncId = nextSyncId;
  authSession.status = verified;
  log(`auth=webview-sync ok (${found.cookies.length} cookies, account=${verified.accountName ?? "unknown"})`);
  return { ok: true, status: verified, cookieCount: found.cookies.length };
}

export function clearAuthenticatedSession(): void {
  authSession.generation += 1;
  wipeVault();
  authSession.cookies = [];
  authSession.dataSyncId = undefined;
  authSession.authUser = "0";
  authSession.oauthBearer = undefined;
  authSession.status = { ...ANONYMOUS_AUTH_STATUS };
  if (prefetchCache && !prefetchCache.anonymousOnly) prefetchCache = null;
}

export function buildCookieHeader(targetUrl: string): string | null {
  if (authSession.cookies.length === 0) return null;
  const header = buildVaultCookieHeader(authSession.cookies, targetUrl);
  return header.length > 0 ? header : null;
}

export function resolveUserAgent(raw: unknown): string {
  if (typeof raw !== "string") return IOS_USER_AGENT;
  const cleaned = raw.replace(/[\x00-\x1f\x7f]/g, "").trim();
  if (!cleaned) return IOS_USER_AGENT;
  return cleaned.length > MAX_USER_AGENT_LEN ? cleaned.slice(0, MAX_USER_AGENT_LEN) : cleaned;
}

export function buildUpstreamHeaders(
  url: string,
  range?: string,
  userAgent?: string,
  anonymousOnly = false,
): Record<string, string> {
  const headers: Record<string, string> = { "User-Agent": resolveUserAgent(userAgent) };
  if (range) headers["Range"] = range;
  if (!anonymousOnly && authSession.cookies.length > 0 && isYouTubeHttpsUrl(url)) {
    const cookieHeader = buildCookieHeader(url);
    if (cookieHeader) headers["Cookie"] = cookieHeader;
    const authHeader = buildSapisidHashHeader(authSession.cookies, YTM_ORIGIN);
    if (authHeader) {
      headers["Authorization"] = authHeader.Authorization;
      headers["Origin"] = YTM_ORIGIN;
      headers["X-Origin"] = YTM_ORIGIN;
    }
  }
  return headers;
}

function parseContentRangeTotal(header: string | null): number | null {
  if (!header) return null;
  const match = /\/(\d+)$/.exec(header.trim());
  const total = match ? Number(match[1]) : NaN;
  return Number.isFinite(total) && total > 0 ? total : null;
}

export type ProbeFailureCode =
  | "invalid_url"
  | "redirect_rejected"
  | "auth_required"
  | "range_not_satisfiable"
  | "rate_limited"
  | "upstream_unavailable"
  | "upstream_error"
  | "empty_response"
  | "timeout"
  | "network_error";

export type ProbeStreamResult =
  | { ok: true; totalSize: number | null; contentType: string; supportsRange: boolean }
  | { ok: false; error: string; code: ProbeFailureCode; upstreamStatus?: number };

async function discardResponseBody(res: Response): Promise<void> {
  try {
    await res.body?.cancel();
  } catch {
    // ignore cancel errors
  }
}

function probeFailure(
  code: ProbeFailureCode,
  error: string,
  upstreamStatus?: number,
): { ok: false; error: string; code: ProbeFailureCode; upstreamStatus?: number } {
  return upstreamStatus === undefined ? { ok: false, error, code } : { ok: false, error, code, upstreamStatus };
}

export async function probeStream(
  url: string,
  userAgent: string,
  anonymousOnly = false,
): Promise<ProbeStreamResult> {
  // Reject non-allowlisted/non-https URLs before any network request is made.
  const validation = validateStreamUrl(url);
  if (!validation.ok) return probeFailure("invalid_url", validation.error);
  const targetUrl = validation.url;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(targetUrl, {
      method: "GET",
      headers: buildUpstreamHeaders(targetUrl, "bytes=0-1023", userAgent, anonymousOnly),
      redirect: "manual",
      signal: controller.signal,
    });
    if (res.status >= 300 && res.status < 400) {
      await discardResponseBody(res);
      return probeFailure("redirect_rejected", `Upstream redirect rejected (HTTP ${res.status})`, res.status);
    }
    if (!res.ok) {
      await discardResponseBody(res);
      const statusText = res.statusText || "error";
      if (res.status === 416) {
        return probeFailure("range_not_satisfiable", "Upstream HTTP 416 Range Not Satisfiable", 416);
      }
      if (res.status === 401 || res.status === 403) {
        return probeFailure(
          "auth_required",
          `Upstream HTTP ${res.status} ${statusText} (sign-in required or stream expired)`,
          res.status,
        );
      }
      if (res.status === 429) {
        return probeFailure("rate_limited", "Upstream HTTP 429 Too Many Requests", 429);
      }
      if (res.status >= 500) {
        return probeFailure("upstream_unavailable", `Upstream HTTP ${res.status} ${statusText}`.trim(), res.status);
      }
      return probeFailure("upstream_error", `Upstream HTTP ${res.status} ${statusText}`.trim(), res.status);
    }
    await discardResponseBody(res);
    const contentType = res.headers.get("content-type") || "audio/mp4";
    const contentLengthHeader = res.headers.get("content-length");
    if ((res.status === 204 || res.status === 205) || (contentLengthHeader !== null && Number(contentLengthHeader) === 0)) {
      return probeFailure("empty_response", "Upstream returned an empty response", res.status);
    }
    const supportsRange = res.status === 206;
    let totalSize = parseContentRangeTotal(res.headers.get("content-range"));
    if (totalSize === null && !supportsRange && contentLengthHeader !== null) {
      const len = Number(contentLengthHeader);
      if (Number.isFinite(len) && len > 0) totalSize = len;
    }
    if (totalSize === null) {
      try {
        const clen = Number(new URL(targetUrl).searchParams.get("clen") || "0");
        if (Number.isFinite(clen) && clen > 0) totalSize = clen;
      } catch { /* ignore */ }
    }
    return { ok: true, totalSize, contentType, supportsRange };
  } catch (err) {
    if (controller.signal.aborted) {
      return probeFailure("timeout", "Stream probe timed out");
    }
    const msg = err instanceof Error ? err.message : String(err);
    return probeFailure("network_error", redactErrorText(`Stream probe failed: ${msg}`) || "Stream probe failed");
  } finally {
    clearTimeout(timer);
  }
}

export function consumePrefetch(url: string, userAgent: string, anonymousOnly: boolean): PrefetchedProbe | null {
  if (
    prefetchCache &&
    prefetchCache.url === url &&
    prefetchCache.userAgent === userAgent &&
    prefetchCache.anonymousOnly === anonymousOnly &&
    Date.now() - prefetchCache.cachedAtMs <= PREFETCH_TTL_MS
  ) {
    const hit = prefetchCache;
    prefetchCache = null;
    log(`probe cache hit url=${redactUrl(url)}`);
    return hit;
  }
  if (prefetchCache && Date.now() - prefetchCache.cachedAtMs > PREFETCH_TTL_MS) prefetchCache = null;
  return null;
}

export function cachePrefetch(probe: PrefetchedProbe): void {
  prefetchCache = probe;
}

function cleanAuthHeaderValue(raw: string | undefined): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed || CONTROL_CHAR_RE.test(trimmed)) return undefined;
  return trimmed;
}

/**
 * Pure helper that builds auth-aware InnerTube request headers.
 * Precedence:
 * 1. anonymousOnly === true -> no auth/cookie headers at all.
 * 2. OAuth bearer token (options.oauthBearer or authSession.oauthBearer).
 * 3. Cookies + SAPISIDHASH (+ X-Goog-AuthUser + optional X-Goog-PageId).
 * 4. Signed out -> graceful anonymous headers.
 */
export function buildInnertubeHeaders(
  targetUrl: string,
  anonymousOnly: boolean,
  options: Pick<InnertubeRequestOptions, "authUser" | "onBehalfOfUser" | "oauthBearer"> = {},
): Record<string, string> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "User-Agent": WEB_USER_AGENT,
    Origin: YTM_ORIGIN,
    Referer: `${YTM_ORIGIN}/`,
    "X-Origin": YTM_ORIGIN,
  };
  if (anonymousOnly) return headers;

  const authUser = cleanAuthHeaderValue(options.authUser ?? authSession.authUser) ?? "0";
  const bearer = cleanAuthHeaderValue(options.oauthBearer ?? authSession.oauthBearer);
  if (bearer) {
    headers["Authorization"] = `Bearer ${bearer}`;
    if (/^\d+$/.test(authUser)) headers["X-Goog-AuthUser"] = authUser;
    const pageId = cleanAuthHeaderValue(options.onBehalfOfUser ?? authSession.dataSyncId);
    if (pageId) headers["X-Goog-PageId"] = pageId;
    return headers;
  }

  if (authSession.cookies.length > 0) {
    const cookieHeader = buildCookieHeader(targetUrl);
    if (cookieHeader) headers["Cookie"] = cookieHeader;
    const sapisidHeader = buildSapisidHashHeader(authSession.cookies, YTM_ORIGIN);
    if (sapisidHeader) {
      headers["Authorization"] = sapisidHeader.Authorization;
      headers["X-Goog-AuthUser"] = /^\d+$/.test(authUser) ? authUser : "0";
    }
    const pageId = cleanAuthHeaderValue(options.onBehalfOfUser ?? authSession.dataSyncId);
    if (pageId) headers["X-Goog-PageId"] = pageId;
  }
  return headers;
}

/**
 * Injects `context.user.onBehalfOfUser` into a cloned InnerTube payload when
 * delegated Brand Account access is active and the caller has not overridden it.
 */
export function injectOnBehalfOfUser(
  payload: Record<string, unknown>,
  onBehalfOfUser: string | undefined,
): Record<string, unknown> {
  const cleanPageId = cleanAuthHeaderValue(onBehalfOfUser);
  if (!cleanPageId) return payload;
  const ctx = payload.context;
  if (!ctx || typeof ctx !== "object" || Array.isArray(ctx)) {
    return { ...payload, context: { user: { onBehalfOfUser: cleanPageId } } };
  }
  const ctxRec = ctx as Record<string, unknown>;
  const existingUser = ctxRec.user;
  if (existingUser && typeof existingUser === "object" && !Array.isArray(existingUser)) {
    const userRec = existingUser as Record<string, unknown>;
    if (typeof userRec.onBehalfOfUser === "string" && userRec.onBehalfOfUser.trim().length > 0) {
      return payload;
    }
    return { ...payload, context: { ...ctxRec, user: { ...userRec, onBehalfOfUser: cleanPageId } } };
  }
  return { ...payload, context: { ...ctxRec, user: { onBehalfOfUser: cleanPageId } } };
}

function isAudioMime(mimeType: string): boolean {
  return mimeType.toLowerCase().startsWith("audio/");
}

function isOpusFormat(fmt: AdaptiveAudioFormat): boolean {
  const mime = (fmt.mimeType ?? "").toLowerCase();
  return mime.includes("opus") || mime.includes("webm");
}

function formatBitrate(fmt: AdaptiveAudioFormat): number {
  const raw = fmt.averageBitrate ?? fmt.bitrate ?? 0;
  return typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? raw : 0;
}

/**
 * Selects the best audio-only adaptive format for the requested quality tier:
 * - "low": smallest bitrate >= 32kbps (or smallest available)
 * - "medium": closest to ~96-128kbps
 * - "high": highest bitrate across all audio codecs
 * - "opus": highest bitrate opus/webm format (falls back to highest audio)
 */
const AUDIO_ITAG_PREFERENCES: Record<AudioQuality, readonly number[]> = {
  high: [141, 251, 140],
  opus: [251, 250, 249],
  medium: [140, 250],
  low: [249, 139],
};

function audioItagPreferenceRank(fmt: AdaptiveAudioFormat, quality: AudioQuality): number {
  if (typeof fmt.itag !== "number" || !Number.isFinite(fmt.itag)) return Number.MAX_SAFE_INTEGER;
  const rank = AUDIO_ITAG_PREFERENCES[quality].indexOf(fmt.itag);
  return rank === -1 ? Number.MAX_SAFE_INTEGER : rank;
}

function isPreferredOnBitrateTie(
  candidate: AdaptiveAudioFormat,
  current: AdaptiveAudioFormat,
  quality: AudioQuality,
): boolean {
  return audioItagPreferenceRank(candidate, quality) < audioItagPreferenceRank(current, quality);
}

export function selectBestAudioFormat(
  formats: unknown,
  quality: AudioQuality = "high",
): ResolvedAudioStream | null {
  if (!Array.isArray(formats)) return null;
  const candidates: Array<{ fmt: AdaptiveAudioFormat; url: string; mimeType: string; bitrate: number }> = [];
  for (const item of formats) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const fmt = item as AdaptiveAudioFormat;
    if (typeof fmt.mimeType !== "string" || !isAudioMime(fmt.mimeType)) continue;
    const validated = validateStreamUrl(fmt.url);
    if (!validated.ok) continue;
    candidates.push({
      fmt,
      url: validated.url,
      mimeType: fmt.mimeType.split(";")[0].trim() || "audio/mp4",
      bitrate: formatBitrate(fmt),
    });
  }
  if (candidates.length === 0) return null;

  type Candidate = (typeof candidates)[number];
  const pickHigherBitrate = (pool: Candidate[]): Candidate =>
    pool.reduce((best, cur) => {
      if (cur.bitrate > best.bitrate) return cur;
      if (cur.bitrate === best.bitrate && isPreferredOnBitrateTie(cur.fmt, best.fmt, quality)) return cur;
      return best;
    });

  let chosen = candidates[0];
  if (quality === "opus") {
    const opusPool = candidates.filter((c) => isOpusFormat(c.fmt));
    const pool = opusPool.length > 0 ? opusPool : candidates;
    chosen = pickHigherBitrate(pool);
  } else if (quality === "low") {
    const sorted = [...candidates].sort((a, b) => {
      if (a.bitrate !== b.bitrate) return a.bitrate - b.bitrate;
      return audioItagPreferenceRank(a.fmt, quality) - audioItagPreferenceRank(b.fmt, quality);
    });
    chosen = sorted.find((c) => c.bitrate >= 32_000) ?? sorted[0];
  } else if (quality === "medium") {
    const TARGET_BPS = 112_000;
    chosen = candidates.reduce((best, cur) => {
      const curDistance = Math.abs(cur.bitrate - TARGET_BPS);
      const bestDistance = Math.abs(best.bitrate - TARGET_BPS);
      if (curDistance < bestDistance) return cur;
      if (
        curDistance === bestDistance &&
        cur.bitrate === best.bitrate &&
        isPreferredOnBitrateTie(cur.fmt, best.fmt, quality)
      ) {
        return cur;
      }
      return best;
    });
  } else {
    chosen = pickHigherBitrate(candidates);
  }

  const contentLengthNum = Number(chosen.fmt.contentLength);
  const durationNum = Number(chosen.fmt.approxDurationMs);
  return {
    url: chosen.url,
    itag: typeof chosen.fmt.itag === "number" && Number.isFinite(chosen.fmt.itag) ? chosen.fmt.itag : null,
    mimeType: chosen.mimeType,
    bitrate: chosen.bitrate,
    quality,
    contentLength: Number.isFinite(contentLengthNum) && contentLengthNum > 0 ? contentLengthNum : null,
    approxDurationMs: Number.isFinite(durationNum) && durationNum > 0 ? durationNum : null,
  };
}

export function extractAudioStreamUrl(
  playerResponse: unknown,
  quality: AudioQuality = "high",
): ResolvedAudioStream | null {
  if (!playerResponse || typeof playerResponse !== "object" || Array.isArray(playerResponse)) return null;
  const streamingData = (playerResponse as Record<string, unknown>).streamingData;
  if (!streamingData || typeof streamingData !== "object" || Array.isArray(streamingData)) return null;
  const adaptiveFormats = (streamingData as Record<string, unknown>).adaptiveFormats;
  const selected = selectBestAudioFormat(adaptiveFormats, quality);
  if (selected) return selected;
  const formats = (streamingData as Record<string, unknown>).formats;
  return selectBestAudioFormat(formats, quality);
}

export async function proxyInnertubeRequest(
  endpoint: string,
  payload: Record<string, unknown>,
  anonymousOnly: boolean,
  options: InnertubeRequestOptions = {},
): Promise<{ status: number; body: Record<string, unknown> }> {
  const endpointCheck = validateInnertubeEndpoint(endpoint);
  if (!endpointCheck.ok || !ALLOWED_INNERTUBE_ENDPOINTS.has(endpointCheck.endpoint)) {
    return { status: 400, body: { ok: false, error: "endpoint not allowed", code: "invalid_endpoint" } };
  }
  const targetUrl = `${YTM_ORIGIN}/youtubei/v1/${endpointCheck.endpoint}`;
  const parsedTarget = new URL(targetUrl);
  if (parsedTarget.protocol !== "https:" || parsedTarget.hostname !== "music.youtube.com") {
    return { status: 400, body: { ok: false, error: "invalid upstream host", code: "invalid_endpoint" } };
  }

  const headers = buildInnertubeHeaders(targetUrl, anonymousOnly, options);
  const effectivePageId = !anonymousOnly ? (options.onBehalfOfUser ?? authSession.dataSyncId) : undefined;
  const finalPayload = injectOnBehalfOfUser(payload, effectivePageId);
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 15_000;
  const maxRetries = Math.max(0, Math.min(3, Math.floor(options.maxRetries ?? 0)));
  const retryDelayMs = Math.max(0, Math.min(5000, options.retryDelayMs ?? 200));

  const secretValues = getActiveSecretValues();
  if (options.oauthBearer) secretValues.push(options.oauthBearer);

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const upstream = await fetchImpl(targetUrl, {
        method: "POST",
        headers,
        body: JSON.stringify(finalPayload),
        redirect: "manual",
        signal: controller.signal,
      });
      if (upstream.status >= 300 && upstream.status < 400) {
        await discardResponseBody(upstream);
        return { status: 502, body: { ok: false, error: "upstream redirect rejected", code: "upstream_redirect" } };
      }
      if (!upstream.ok) {
        await discardResponseBody(upstream);
        const transient = upstream.status === 429 || upstream.status >= 500;
        if (transient && attempt < maxRetries) {
          if (retryDelayMs > 0) await new Promise((r) => setTimeout(r, retryDelayMs * (attempt + 1)));
          continue;
        }
        const status = upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502;
        return {
          status,
          body: {
            ok: false,
            error: redactAuthError(`innertube HTTP ${upstream.status}`, secretValues),
            code:
              upstream.status === 401 || upstream.status === 403
                ? "expired"
                : upstream.status === 429
                  ? "rate_limited"
                  : "upstream_error",
          },
        };
      }
      let text: string;
      try {
        text = await upstream.text();
      } catch (readErr) {
        const msg = readErr instanceof Error ? readErr.message : String(readErr);
        return { status: 502, body: { ok: false, error: redactAuthError(`innertube body read failed: ${msg}`, secretValues), code: "upstream_error" } };
      }
      if (!text.trim()) {
        return { status: 502, body: { ok: false, error: "upstream returned empty response", code: "upstream_empty" } };
      }
      let data: unknown;
      try {
        data = JSON.parse(text);
      } catch {
        return { status: 502, body: { ok: false, error: "upstream returned non-json response", code: "upstream_invalid_json" } };
      }
      if (!data || typeof data !== "object" || Array.isArray(data)) {
        return { status: 502, body: { ok: false, error: "upstream returned non-object json response", code: "upstream_invalid_json" } };
      }
      return { status: 200, body: { ok: true, status: upstream.status, data: data as Record<string, unknown> } };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (controller.signal.aborted) {
        return { status: 502, body: { ok: false, error: "innertube request timed out", code: "upstream_timeout" } };
      }
      if (attempt < maxRetries) {
        if (retryDelayMs > 0) await new Promise((r) => setTimeout(r, retryDelayMs * (attempt + 1)));
        continue;
      }
      return {
        status: 502,
        body: { ok: false, error: redactAuthError(`innertube request failed: ${msg}`, secretValues), code: "upstream_error" },
      };
    } finally {
      clearTimeout(timer);
    }
  }
  return { status: 502, body: { ok: false, error: "innertube request exhausted retries", code: "upstream_error" } };
}

export interface KawarpSeeds {
  top_left: string;
  top_right: string;
  bottom_left: string;
  bottom_right: string;
}

export const MAX_ARTWORK_BYTES = 2 * 1024 * 1024;
export const ARTWORK_CACHE_MAX = 128;

const ARTWORK_URL_MAX_LEN = 2048;
const ARTWORK_HOST_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const ALLOWED_ARTWORK_HOSTS = new Set([
  "lh3.googleusercontent.com",
  "i.ytimg.com",
  "yt3.googleusercontent.com",
]);
const DEFAULT_KAWARP_SEEDS: KawarpSeeds = {
  top_left: "rgba(38, 46, 62, 1)",
  top_right: "rgba(44, 52, 70, 1)",
  bottom_left: "rgba(28, 34, 48, 1)",
  bottom_right: "rgba(32, 38, 54, 1)",
};
const ARTWORK_SEED_KEYS: readonly (keyof KawarpSeeds)[] = [
  "top_left",
  "top_right",
  "bottom_left",
  "bottom_right",
];

/** Strict allowlist for artwork hosts (YouTube/Google image CDNs only). */
export function isAllowedArtworkHostname(hostname: string): boolean {
  if (typeof hostname !== "string" || hostname.length === 0 || hostname.length > 253) return false;
  const host = hostname.toLowerCase();
  if (CONTROL_CHAR_RE.test(host) || /\s/.test(host)) return false;
  if (host.endsWith(".") || host.startsWith(".") || host.startsWith("[") || host.includes(":")) return false;
  if (/^\d+$/.test(host) || /^\d+(?:\.\d+){3}$/.test(host)) return false;
  if (isPrivateOrLoopbackIp(host)) return false;
  const labels = host.split(".");
  if (labels.length < 2 || labels.some((label) => !ARTWORK_HOST_LABEL_RE.test(label))) return false;
  if (ALLOWED_ARTWORK_HOSTS.has(host)) return true;
  return host.endsWith(".ggpht.com");
}

export function validateArtworkUrl(raw: unknown): { ok: true; url: string } | { ok: false; error: string } {
  if (typeof raw !== "string" || raw.trim().length === 0) {
    return { ok: false, error: "artwork url must be a non-empty string" };
  }
  if (raw.length > ARTWORK_URL_MAX_LEN) return { ok: false, error: "artwork url is too long" };
  if (CONTROL_CHAR_RE.test(raw)) return { ok: false, error: "artwork url contains invalid control characters" };
  if (/\s/.test(raw)) return { ok: false, error: "artwork url contains whitespace" };
  if (raw.includes("\\")) return { ok: false, error: "artwork url contains invalid backslash characters" };
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return { ok: false, error: "artwork url is malformed" };
  }
  if (parsed.protocol !== "https:") {
    return { ok: false, error: "only https:// artwork urls are allowed" };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "embedded credentials in artwork url are not allowed" };
  }
  if (parsed.port !== "") {
    return { ok: false, error: "non-default ports are not allowed in artwork urls" };
  }
  if (!isAllowedArtworkHostname(parsed.hostname)) {
    return { ok: false, error: "artwork host is not allowed" };
  }
  return { ok: true, url: parsed.toString() };
}

function rgbToHue(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  if (delta <= 0) return 0;
  let hue: number;
  if (max === r) hue = ((g - b) / delta) % 6;
  else if (max === g) hue = (b - r) / delta + 2;
  else hue = (r - g) / delta + 4;
  const degrees = hue * 60;
  return degrees < 0 ? degrees + 360 : degrees;
}

function formatRgbSeed(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return `rgba(${clamp(r)}, ${clamp(g)}, ${clamp(b)}, 1)`;
}

/**
 * Buckets RGB samples into four hue quadrants, averages each bucket, and
 * applies a soft 1.15 jewel enrichment around Rec.709 luma. Empty buckets
 * fall back to the supplied (or default) seed color.
 */
export function extractKawarpSeedsFromRgb(
  samples: readonly (readonly [number, number, number])[],
  fallback: KawarpSeeds = DEFAULT_KAWARP_SEEDS,
): KawarpSeeds {
  const fallbackCopy = {} as KawarpSeeds;
  for (const key of ARTWORK_SEED_KEYS) {
    const candidate = fallback && typeof fallback === "object" ? (fallback as unknown as Record<string, unknown>)[key] : undefined;
    fallbackCopy[key] = typeof candidate === "string" && candidate.length > 0 ? candidate : DEFAULT_KAWARP_SEEDS[key];
  }
  if (!Array.isArray(samples) || samples.length === 0) return fallbackCopy;

  const buckets: Array<{ r: number; g: number; b: number; n: number }> = [
    { r: 0, g: 0, b: 0, n: 0 },
    { r: 0, g: 0, b: 0, n: 0 },
    { r: 0, g: 0, b: 0, n: 0 },
    { r: 0, g: 0, b: 0, n: 0 },
  ];
  for (const sample of samples) {
    if (!sample || sample.length < 3) continue;
    const [rawR, rawG, rawB] = sample;
    if (
      typeof rawR !== "number" || !Number.isFinite(rawR) ||
      typeof rawG !== "number" || !Number.isFinite(rawG) ||
      typeof rawB !== "number" || !Number.isFinite(rawB)
    ) {
      continue;
    }
    const r = Math.max(0, Math.min(255, rawR));
    const g = Math.max(0, Math.min(255, rawG));
    const b = Math.max(0, Math.min(255, rawB));
    const quadrant = Math.min(3, Math.floor(rgbToHue(r, g, b) / 90));
    const bucket = buckets[quadrant]!;
    bucket.r += r;
    bucket.g += g;
    bucket.b += b;
    bucket.n += 1;
  }

  const out = {} as KawarpSeeds;
  ARTWORK_SEED_KEYS.forEach((key, index) => {
    const bucket = buckets[index]!;
    if (bucket.n === 0) {
      out[key] = fallbackCopy[key];
      return;
    }
    const r = bucket.r / bucket.n;
    const g = bucket.g / bucket.n;
    const b = bucket.b / bucket.n;
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    out[key] = formatRgbSeed(
      luma + (r - luma) * 1.15,
      luma + (g - luma) * 1.15,
      luma + (b - luma) * 1.15,
    );
  });
  return out;
}

/** Map-backed LRU cache of computed artwork palettes keyed by validated URL. */
export class ArtworkPaletteCache {
  private readonly entries = new Map<string, KawarpSeeds>();
  private readonly maxEntries: number;

  constructor(maxEntries: number = ARTWORK_CACHE_MAX) {
    this.maxEntries = Number.isFinite(maxEntries) && maxEntries >= 1 ? Math.floor(maxEntries) : ARTWORK_CACHE_MAX;
  }

  get(key: string): KawarpSeeds | undefined {
    const value = this.entries.get(key);
    if (value === undefined) return undefined;
    this.entries.delete(key);
    this.entries.set(key, value);
    return value;
  }

  set(key: string, seeds: KawarpSeeds): void {
    if (this.entries.has(key)) this.entries.delete(key);
    this.entries.set(key, seeds);
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  get size(): number {
    return this.entries.size;
  }

  clear(): void {
    this.entries.clear();
  }
}

const defaultArtworkPaletteCache = new ArtworkPaletteCache();

function decodeArtworkRgbWithFfmpeg(imageBytes: Uint8Array): Uint8Array | null {
  const ffmpegPath = Bun.which("ffmpeg");
  if (!ffmpegPath) return null;
  try {
    const result = Bun.spawnSync({
      cmd: [
        ffmpegPath,
        "-loglevel", "error",
        "-i", "pipe:0",
        "-vf", "scale=32:32",
        "-frames:v", "1",
        "-f", "rawvideo",
        "-pix_fmt", "rgb24",
        "pipe:1",
      ],
      stdin: imageBytes,
      stdout: "pipe",
      stderr: "pipe",
      timeout: 4000,
    });
    if (result.exitCode !== 0) return null;
    const stdout = result.stdout;
    if (!stdout || stdout.byteLength < 3) return null;
    return stdout instanceof Uint8Array ? stdout : new Uint8Array(stdout);
  } catch {
    return null;
  }
}

const ARTWORK_DECODE_ERROR = "failed to decode artwork";

/**
 * SSRF-safe artwork palette sampler: validates the URL, serves LRU hits,
 * fetches with redirects rejected and a hard 2 MiB byte cap, then downsamples
 * a single 32x32 rgb24 frame with ffmpeg. Never logs or returns the raw URL.
 */
export async function sampleArtworkPalette(
  rawUrl: string,
  options: { fetchImpl?: typeof fetch; timeoutMs?: number; cache?: ArtworkPaletteCache } = {},
): Promise<
  | { ok: true; seeds: KawarpSeeds; cached: boolean }
  | { ok: false; status: number; error: string }
> {
  const validation = validateArtworkUrl(rawUrl);
  if (!validation.ok) return { ok: false, status: 400, error: validation.error };
  const targetUrl = validation.url;
  const cache = options.cache ?? defaultArtworkPaletteCache;
  const cached = cache.get(targetUrl);
  if (cached) return { ok: true, seeds: cached, cached: true };

  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 5000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(targetUrl, {
      method: "GET",
      headers: { Accept: "image/*" },
      redirect: "manual",
      signal: controller.signal,
    });
    if (res.status >= 300 && res.status < 400) {
      await discardResponseBody(res);
      return { ok: false, status: 502, error: "artwork redirect rejected" };
    }
    if (!res.ok) {
      await discardResponseBody(res);
      return { ok: false, status: 502, error: `artwork fetch failed (HTTP ${res.status})` };
    }
    const contentLengthHeader = res.headers.get("content-length");
    if (contentLengthHeader !== null) {
      const contentLength = Number(contentLengthHeader);
      if (Number.isFinite(contentLength) && contentLength > MAX_ARTWORK_BYTES) {
        await discardResponseBody(res);
        return { ok: false, status: 413, error: "artwork exceeds maximum size" };
      }
    }
    const body = res.body;
    if (!body) {
      await discardResponseBody(res);
      return { ok: false, status: 502, error: ARTWORK_DECODE_ERROR };
    }
    const reader = body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > MAX_ARTWORK_BYTES) {
        try {
          await reader.cancel();
        } catch {
          // ignore cancel errors
        }
        return { ok: false, status: 413, error: "artwork exceeds maximum size" };
      }
      chunks.push(value);
    }
    if (total === 0) return { ok: false, status: 502, error: ARTWORK_DECODE_ERROR };
    const imageBytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      imageBytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const decoded = decodeArtworkRgbWithFfmpeg(imageBytes);
    if (!decoded || decoded.byteLength < 3) {
      return { ok: false, status: 502, error: ARTWORK_DECODE_ERROR };
    }
    const samples: Array<[number, number, number]> = [];
    for (let i = 0; i + 2 < decoded.byteLength; i += 3) {
      samples.push([decoded[i]!, decoded[i + 1]!, decoded[i + 2]!]);
    }
    if (samples.length === 0) return { ok: false, status: 502, error: ARTWORK_DECODE_ERROR };
    const seeds = extractKawarpSeedsFromRgb(samples);
    cache.set(targetUrl, seeds);
    return { ok: true, seeds, cached: false };
  } catch {
    if (controller.signal.aborted) {
      return { ok: false, status: 502, error: "artwork fetch timed out" };
    }
    return { ok: false, status: 502, error: "artwork fetch failed" };
  } finally {
    clearTimeout(timer);
  }
}
