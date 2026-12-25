/**
 * InnerTube proxy, auth session state, upstream header builder, and stream
 * probe/prefetch helpers for the dev media bridge.
 *
 * Cookies and SAPISIDHASH are sent strictly over HTTPS in-process via fetch
 * and never passed on subprocess argv or logged.
 */

import { existsSync, readFileSync, realpathSync } from "node:fs";
import { resolve, sep } from "node:path";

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
  wipeVault,
} from "../auth_vault";
import { IOS_USER_AGENT, log, redactErrorText, redactUrl } from "./playback_state";

export const WEB_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
export const YTM_ORIGIN = "https://music.youtube.com";
export const ALLOWED_INNERTUBE_ENDPOINTS = new Set(["account/account_menu", "browse", "player", "next", "search"]);
export const MAX_USER_AGENT_LEN = 512;
export const PREFETCH_TTL_MS = 5 * 60 * 1000;

const REPO_ROOT = resolve(import.meta.dir, "..", "..");
export const ANONYMOUS_AUTH_STATUS: SanitizedAuthStatus = { mode: "anonymous", health: "anonymous", channels: [] };

export interface AuthSession {
  cookies: StoredCookie[];
  dataSyncId: string | undefined;
  status: SanitizedAuthStatus;
  generation: number;
}

export const authSession: AuthSession = {
  cookies: [],
  dataSyncId: undefined,
  status: { ...ANONYMOUS_AUTH_STATUS },
  generation: 0,
};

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

export const getActiveSecretValues = (): string[] => authSession.cookies.map((c) => c.value);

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
  try {
    const parsed = new URL(targetUrl);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === "youtube.com" ||
      host.endsWith(".youtube.com") ||
      host === "googlevideo.com" ||
      host.endsWith(".googlevideo.com")
    );
  } catch {
    return false;
  }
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

export function clearAuthenticatedSession(): void {
  authSession.generation += 1;
  wipeVault();
  authSession.cookies = [];
  authSession.dataSyncId = undefined;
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

export async function probeStream(
  url: string,
  userAgent: string,
  anonymousOnly = false,
): Promise<
  | { ok: true; totalSize: number | null; contentType: string; supportsRange: boolean }
  | { ok: false; error: string }
> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(url, {
      method: "GET",
      headers: buildUpstreamHeaders(url, "bytes=0-1023", userAgent, anonymousOnly),
      redirect: "error",
      signal: controller.signal,
    });
    try { await res.body?.cancel(); } catch { /* ignore */ }
    if (!res.ok) return { ok: false, error: `Upstream HTTP ${res.status} ${res.statusText || "error"}`.trim() };
    const contentType = res.headers.get("content-type") || "audio/mp4";
    const supportsRange = res.status === 206;
    let totalSize = parseContentRangeTotal(res.headers.get("content-range"));
    if (totalSize === null && !supportsRange) {
      const len = Number(res.headers.get("content-length") || "0");
      if (Number.isFinite(len) && len > 0) totalSize = len;
    }
    if (totalSize === null) {
      try {
        const clen = Number(new URL(url).searchParams.get("clen") || "0");
        if (Number.isFinite(clen) && clen > 0) totalSize = clen;
      } catch { /* ignore */ }
    }
    return { ok: true, totalSize, contentType, supportsRange };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, error: redactErrorText(`Stream probe failed: ${msg}`) || "Stream probe failed" };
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

export async function proxyInnertubeRequest(
  endpoint: string,
  payload: Record<string, unknown>,
  anonymousOnly: boolean,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const targetUrl = `${YTM_ORIGIN}/youtubei/v1/${endpoint}`;
  const parsedTarget = new URL(targetUrl);
  if (parsedTarget.protocol !== "https:" || parsedTarget.hostname !== "music.youtube.com") {
    return { status: 400, body: { ok: false, error: "invalid upstream host", code: "invalid_endpoint" } };
  }
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "User-Agent": WEB_USER_AGENT,
    Origin: YTM_ORIGIN,
    Referer: `${YTM_ORIGIN}/`,
    "X-Origin": YTM_ORIGIN,
  };
  if (!anonymousOnly && authSession.cookies.length > 0) {
    const cookieHeader = buildCookieHeader(targetUrl);
    if (cookieHeader) headers["Cookie"] = cookieHeader;
    const sapisidHeader = buildSapisidHashHeader(authSession.cookies, YTM_ORIGIN);
    if (sapisidHeader) {
      headers["Authorization"] = sapisidHeader.Authorization;
      headers["X-Goog-AuthUser"] = "0";
    }
  }
  const secretValues = getActiveSecretValues();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const upstream = await fetch(targetUrl, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      redirect: "error",
      signal: controller.signal,
    });
    const text = await upstream.text();
    let data: unknown = null;
    try { data = text ? JSON.parse(text) : null; } catch {
      return { status: 502, body: { ok: false, error: "upstream returned non-json response", code: "upstream_invalid_json" } };
    }
    if (!upstream.ok) {
      return {
        status: upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502,
        body: {
          ok: false,
          error: redactAuthError(`innertube HTTP ${upstream.status}`, secretValues),
          code: upstream.status === 401 || upstream.status === 403 ? "expired" : "upstream_error",
        },
      };
    }
    return { status: 200, body: { ok: true, status: upstream.status, data } };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { status: 502, body: { ok: false, error: redactAuthError(`innertube request failed: ${msg}`, secretValues), code: "upstream_error" } };
  } finally {
    clearTimeout(timer);
  }
}
