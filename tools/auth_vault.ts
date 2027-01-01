import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const MAX_PAYLOAD_BYTES = 1024 * 1024; // 1 MiB
export const ALLOWED_DOMAINS = ["youtube.com", "googlevideo.com", "google.com"] as const;
export const DEFAULT_ORIGIN = "https://music.youtube.com";
export const ACCOUNT_MENU_URL = "https://music.youtube.com/youtubei/v1/account/account_menu";
export const WEB_REMIX_CLIENT_VERSION = "1.20250101.01.00";

const SAPISID_PRECEDENCE = ["__Secure-3PAPISID", "SAPISID", "__Secure-1PAPISID"] as const;
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const NON_DELIM_CONTROL_CHAR_RE = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/;
const COOKIE_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/;
const HOSTNAME_RE = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export type CookieKind = "netscape_file" | "raw_cookie" | "json" | "browser_cookies";

export type AuthMethod = "browser" | "import" | "device_code";

export interface OAuthTokens {
  accessToken: string;
  refreshToken: string;
  tokenType: string;
  scope?: string;
  expiresAtMs: number;
  clientId?: string;
}

export interface DeviceCodeResponse {
  deviceCode: string;
  userCode: string;
  verificationUrl: string;
  expiresAtMs: number;
  intervalSec: number;
}

export type DeviceCodePollResult =
  | { status: "authorized"; tokens: OAuthTokens }
  | { status: "pending"; intervalSec: number }
  | { status: "slow_down"; intervalSec: number }
  | { status: "expired"; error: string }
  | { status: "denied"; error: string }
  | { status: "error"; error: string };

export interface BrowserCookieExtractResult {
  cookies: StoredCookie[];
  hasSapisid: boolean;
  hasSid: boolean;
  sapisidSource?: (typeof SAPISID_PRECEDENCE)[number];
  missingRequired: string[];
}

export interface PersonalizedAuthContext {
  authenticated: boolean;
  authMode: "authenticated" | "anonymous";
  authMethod?: AuthMethod;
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

export interface EncryptedVaultEnvelope {
  version: 2;
  cipher: "aes-256-gcm";
  iv: string;
  tag: string;
  ciphertext: string;
  updatedAtMs: number;
}

export const OAUTH_DEVICE_CODE_URL = "https://oauth2.googleapis.com/device/code";
export const OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const DEFAULT_OAUTH_TV_CLIENT_ID =
  "861556708454-d6dlm3lh05idd8npek18k6be8ba3oc68.apps.googleusercontent.com";
export const DEFAULT_OAUTH_TV_SCOPE = "http://gdata.youtube.com https://www.googleapis.com/auth/youtube";
export const REQUIRED_SESSION_COOKIE_NAMES = ["SAPISID", "__Secure-3PAPISID", "__Secure-1PAPISID"] as const;
export const DEFAULT_PERSONALIZATION_GL = "US";
export const DEFAULT_PERSONALIZATION_HL = "en";
export const DEFAULT_PERSONALIZATION_SCOPES = [
  "home",
  "library",
  "likes",
  "playlists",
  "history",
  "subscriptions",
  "mixes",
] as const;

export interface StoredCookie {
  domain: string;
  includeSubdomains: boolean;
  path: string;
  secure: boolean;
  expires?: number;
  name: string;
  value: string;
}

export interface AuthChannel {
  name: string;
  handle?: string;
  avatarUrl?: string;
  dataSyncId: string;
  active: boolean;
}

export interface SanitizedAuthStatus {
  mode: "authenticated" | "anonymous";
  health: "ok" | "expired" | "anonymous";
  accountName?: string;
  handle?: string;
  avatarUrl?: string;
  lastVerifiedMs?: number;
  channels: AuthChannel[];
}

export interface AuthVaultData {
  version: 1;
  cookies: StoredCookie[];
  oauth?: OAuthTokens;
  authMethod?: AuthMethod;
  activeDataSyncId?: string;
  region?: string;
  language?: string;
  status: SanitizedAuthStatus;
  updatedAtMs: number;
}

export interface ParseCookiesOptions {
  nowSec?: number;
  repoRoot?: string;
}

export interface VerifyAccountMenuOptions {
  fetchImpl?: typeof fetch;
  origin?: string;
  timestampSec?: number;
  timeoutMs?: number;
}

function realpathNearest(targetPath: string, depth = 0): string {
  const abs = resolve(targetPath);
  if (depth > 32) return abs;
  let cursor = abs;
  const suffix: string[] = [];

  while (true) {
    try {
      const st = lstatSync(cursor);
      if (st.isSymbolicLink() && !existsSync(cursor)) {
        const linkTarget = readlinkSync(cursor);
        const resolvedLink = isAbsolute(linkTarget)
          ? resolve(linkTarget)
          : resolve(dirname(cursor), linkTarget);
        const realBase = realpathNearest(resolvedLink, depth + 1);
        return suffix.length === 0 ? realBase : resolve(realBase, ...suffix.reverse());
      }
      const realBase = realpathSync(cursor);
      return suffix.length === 0 ? realBase : resolve(realBase, ...suffix.reverse());
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== "ENOENT") {
        return abs;
      }
    }
    const parent = dirname(cursor);
    if (parent === cursor) {
      return abs;
    }
    suffix.push(relative(parent, cursor));
    cursor = parent;
  }
}

function isContainedIn(target: string, root: string): boolean {
  const rel = relative(root, target);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

export function isPathInsideRepo(targetPath: string, repoRoot = REPO_ROOT): boolean {
  const absTarget = resolve(targetPath);
  const absRoot = resolve(repoRoot);
  if (isContainedIn(absTarget, absRoot)) return true;

  const realTarget = realpathNearest(absTarget);
  const realRoot = realpathNearest(absRoot);
  return isContainedIn(realTarget, realRoot);
}

function expandHome(inputPath: string): string {
  if (inputPath === "~") return homedir();
  if (inputPath.startsWith("~/")) return join(homedir(), inputPath.slice(2));
  return inputPath;
}

function assertOutsideRepo(targetPath: string, label: string, repoRoot = REPO_ROOT): string {
  if (targetPath.includes("\0")) {
    throw new Error(`Invalid ${label}: contains NUL byte`);
  }
  const resolved = resolve(expandHome(targetPath));
  if (isPathInsideRepo(resolved, repoRoot)) {
    throw new Error(`Refusing ${label} inside repository root`);
  }
  return resolved;
}

export function getDefaultVaultPath(): string {
  return join(homedir(), "Library", "Application Support", "Preet", "auth.vault");
}

export function resolveVaultPath(overridePath?: string, repoRoot = REPO_ROOT): string {
  const raw = overridePath ?? process.env.PREET_AUTH_VAULT_PATH ?? getDefaultVaultPath();
  if (!raw || typeof raw !== "string" || !raw.trim() || CONTROL_CHAR_RE.test(raw)) {
    throw new Error("Invalid auth vault path");
  }
  const resolved = assertOutsideRepo(raw, "auth vault path", repoRoot);
  try {
    const st = lstatSync(resolved);
    if (st.isSymbolicLink()) {
      throw new Error("Refusing symlink auth vault path");
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== "ENOENT") {
      throw err;
    }
  }
  return resolved;
}

function normalizeDomain(raw: string): { domain: string; includeSubdomains: boolean } | null {
  if (typeof raw !== "string") return null;
  if (CONTROL_CHAR_RE.test(raw)) return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;

  const includeSubdomains = trimmed.startsWith(".");
  const domain = includeSubdomains ? trimmed.slice(1) : trimmed;
  if (!domain || domain.endsWith(".") || !HOSTNAME_RE.test(domain)) {
    return null;
  }
  return { domain, includeSubdomains };
}

export function isAllowedCookieDomain(domain: string): boolean {
  const normalized = normalizeDomain(domain);
  if (!normalized) return false;
  const host = normalized.domain;
  return ALLOWED_DOMAINS.some((allowed) => host === allowed || host.endsWith(`.${allowed}`));
}

function isCookieExpired(
  cookie: Pick<StoredCookie, "expires"> | null | undefined,
  nowSec: number,
): boolean {
  if (!cookie || typeof cookie !== "object") return true;
  const expires = cookie.expires;
  if (expires === undefined) return false;
  if (typeof expires !== "number" || !Number.isFinite(expires)) return true;
  if (expires === 0) return false;
  return expires <= nowSec;
}

function validateCookieFields(
  cookie: StoredCookie,
  nowSec: number,
): StoredCookie | null {
  const normalized = normalizeDomain(cookie.domain);
  if (!normalized || !isAllowedCookieDomain(normalized.domain)) {
    throw new Error("Disallowed cookie domain");
  }

  const name = cookie.name;
  const value = cookie.value;
  const path = cookie.path || "/";

  if (
    typeof name !== "string" ||
    !name ||
    !COOKIE_NAME_RE.test(name) ||
    CONTROL_CHAR_RE.test(name)
  ) {
    throw new Error("Invalid cookie name");
  }

  if (typeof value !== "string" || CONTROL_CHAR_RE.test(value) || value.includes(";")) {
    throw new Error("Invalid cookie value");
  }

  if (typeof path !== "string" || !path.startsWith("/") || CONTROL_CHAR_RE.test(path)) {
    throw new Error("Invalid cookie path");
  }

  const expires =
    cookie.expires !== undefined && Number.isFinite(cookie.expires) && cookie.expires > 0
      ? Math.floor(cookie.expires)
      : undefined;

  const clean: StoredCookie = {
    domain: normalized.domain,
    includeSubdomains: Boolean(cookie.includeSubdomains || normalized.includeSubdomains),
    path,
    secure: Boolean(cookie.secure),
    ...(expires !== undefined ? { expires } : {}),
    name,
    value,
  };

  if (isCookieExpired(clean, nowSec)) {
    return null;
  }
  return clean;
}

function parseNetscapeContent(content: string, nowSec: number): StoredCookie[] {
  if (NON_DELIM_CONTROL_CHAR_RE.test(content)) {
    throw new Error("Cookie payload contains control characters");
  }

  const map = new Map<string, StoredCookie>();
  const lines = content.split(/\r?\n/);

  for (const rawLine of lines) {
    const trimmedLine = rawLine.trim();
    if (!trimmedLine) continue;

    let normalizedLine = rawLine.replace(/\r$/, "");
    if (trimmedLine.startsWith("#HttpOnly_")) {
      normalizedLine = normalizedLine.trimStart().slice("#HttpOnly_".length);
    } else if (trimmedLine.startsWith("#")) {
      continue;
    }

    const parts = normalizedLine.split("\t");
    if (parts.length !== 7) {
      throw new Error("Invalid Netscape cookie line format");
    }

    const [rawDomain, rawSubdomains, rawPath, rawSecure, rawExpires, name, value] = parts;
    if (
      CONTROL_CHAR_RE.test(rawDomain) ||
      CONTROL_CHAR_RE.test(rawSubdomains) ||
      CONTROL_CHAR_RE.test(rawPath) ||
      CONTROL_CHAR_RE.test(rawSecure) ||
      CONTROL_CHAR_RE.test(name) ||
      CONTROL_CHAR_RE.test(value)
    ) {
      throw new Error("Cookie field contains control characters");
    }

    const expiresText = rawExpires.trim();
    if (!/^\d+(?:\.\d+)?$/.test(expiresText)) {
      throw new Error("Invalid Netscape cookie expiration");
    }
    const expiresNum = Number(expiresText);
    if (!Number.isFinite(expiresNum) || expiresNum < 0) {
      throw new Error("Invalid Netscape cookie expiration");
    }

    const cleaned = validateCookieFields(
      {
        domain: rawDomain,
        includeSubdomains: rawSubdomains.toUpperCase() === "TRUE" || rawDomain.trim().startsWith("."),
        path: rawPath || "/",
        secure: rawSecure.toUpperCase() === "TRUE",
        expires: expiresNum > 0 ? expiresNum : undefined,
        name,
        value,
      },
      nowSec,
    );
    if (cleaned) {
      map.set(`${cleaned.domain}\0${cleaned.path}\0${cleaned.name}`, cleaned);
    }
  }

  return [...map.values()];
}

function looksLikeFilePath(payload: string): boolean {
  const trimmed = payload.trim();
  if (!trimmed || trimmed.length > 4096) return false;
  if (trimmed.includes("\n") || trimmed.includes("\r") || trimmed.includes("\t")) return false;
  return (
    trimmed.startsWith("/") ||
    trimmed.startsWith("~/") ||
    trimmed.startsWith("./") ||
    trimmed.startsWith("../") ||
    existsSync(resolve(expandHome(trimmed)))
  );
}

function readNetscapeInput(payload: string, repoRoot: string): string {
  if (!looksLikeFilePath(payload)) {
    return payload;
  }

  const rawPath = payload.trim();
  const resolved = assertOutsideRepo(rawPath, "netscape cookie file", repoRoot);
  const st = lstatSync(resolved);
  if (st.isSymbolicLink()) {
    throw new Error("Refusing symlink cookie file");
  }
  if (!st.isFile()) {
    throw new Error("Cookie file path is not a regular file");
  }
  if (st.size > MAX_PAYLOAD_BYTES) {
    throw new Error("Cookie payload exceeds maximum size (1 MiB)");
  }
  return readFileSync(resolved, "utf8");
}

function parseRawCookieHeader(payload: string, nowSec: number): StoredCookie[] {
  if (CONTROL_CHAR_RE.test(payload)) {
    throw new Error("Raw cookie payload contains control characters");
  }

  let header = payload.trim();
  if (/^cookie\s*:/i.test(header)) {
    header = header.replace(/^cookie\s*:/i, "").trim();
  }
  if (!header) return [];

  const map = new Map<string, StoredCookie>();
  for (const part of header.split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex <= 0) {
      throw new Error("Invalid raw cookie pair");
    }
    const name = trimmed.slice(0, eqIndex).trim();
    const value = trimmed.slice(eqIndex + 1).trim();

    const cleaned = validateCookieFields(
      {
        domain: "youtube.com",
        includeSubdomains: true,
        path: "/",
        secure: true,
        name,
        value,
      },
      nowSec,
    );
    if (cleaned) {
      map.set(`${cleaned.domain}\0${cleaned.path}\0${cleaned.name}`, cleaned);
    }
  }

  return [...map.values()];
}

function parseJsonCookies(payload: string, nowSec: number): StoredCookie[] {
  if (NON_DELIM_CONTROL_CHAR_RE.test(payload)) {
    throw new Error("JSON cookie payload contains control characters");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    throw new Error("Invalid JSON cookie payload");
  }

  if (!Array.isArray(parsed)) {
    throw new Error("JSON cookie payload must be an array");
  }

  const map = new Map<string, StoredCookie>();
  for (const entry of parsed) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new Error("Invalid cookie entry in JSON payload");
    }
    const rec = entry as Record<string, unknown>;
    if (typeof rec.domain !== "string" || typeof rec.name !== "string" || typeof rec.value !== "string") {
      throw new Error("Cookie entry missing required string fields (domain, name, value)");
    }

    const rawExp = rec.expirationDate ?? rec.expires;
    let expires: number | undefined;
    if (rawExp !== undefined && rawExp !== null) {
      if (typeof rawExp !== "number" || !Number.isFinite(rawExp)) {
        throw new Error("Invalid cookie expiration in JSON payload");
      }
      if (rawExp < 0) {
        continue;
      }
      expires = rawExp > 0 ? rawExp : undefined;
    }

    const rawDomain = rec.domain;
    const rawPath = rec.path === undefined ? "/" : rec.path;
    const rawSecure = rec.secure === undefined ? true : rec.secure;
    if (typeof rawPath !== "string") {
      throw new Error("Invalid cookie path in JSON payload");
    }
    if (typeof rawSecure !== "boolean") {
      throw new Error("Invalid cookie secure flag in JSON payload");
    }

    const cleaned = validateCookieFields(
      {
        domain: rawDomain,
        includeSubdomains: rawDomain.trim().startsWith(".") || !rec.hostOnly,
        path: rawPath,
        secure: rawSecure,
        expires,
        name: rec.name,
        value: rec.value,
      },
      nowSec,
    );
    if (cleaned) {
      map.set(`${cleaned.domain}\0${cleaned.path}\0${cleaned.name}`, cleaned);
    }
  }

  return [...map.values()];
}

export function parseCookies(
  kind: CookieKind,
  payload: string,
  options: ParseCookiesOptions = {},
): StoredCookie[] {
  if (typeof payload !== "string") {
    throw new Error("Cookie payload must be a string");
  }
  if (Buffer.byteLength(payload, "utf8") > MAX_PAYLOAD_BYTES) {
    throw new Error("Cookie payload exceeds maximum size (1 MiB)");
  }

  const nowSec = options.nowSec ?? Math.floor(Date.now() / 1000);
  const repoRoot = options.repoRoot ?? REPO_ROOT;

  if (kind === "netscape_file") {
    const content = readNetscapeInput(payload, repoRoot);
    if (Buffer.byteLength(content, "utf8") > MAX_PAYLOAD_BYTES) {
      throw new Error("Cookie payload exceeds maximum size (1 MiB)");
    }
    return parseNetscapeContent(content, nowSec);
  }
  if (kind === "raw_cookie") {
    return parseRawCookieHeader(payload, nowSec);
  }
  if (kind === "json" || kind === "browser_cookies") {
    return parseJsonCookies(payload, nowSec);
  }
  throw new Error(`Unsupported cookie kind: ${String(kind)}`);
}

/**
 * Inspects parsed or raw browser/WebView cookies and verifies required YouTube
 * Music sign-in tokens (`SAPISID` / `__Secure-3PAPISID` / `__Secure-1PAPISID`, `SID`).
 * Never includes raw cookie values in the returned metadata.
 */
function normalizeCookieForExtraction(
  cookie: StoredCookie,
  nowSec: number,
): StoredCookie | null {
  if (!cookie || typeof cookie !== "object") return null;
  try {
    if (
      cookie.expires !== undefined &&
      (typeof cookie.expires !== "number" || !Number.isFinite(cookie.expires) || cookie.expires < 0)
    ) {
      return null;
    }
    return validateCookieFields(cookie, nowSec);
  } catch {
    return null;
  }
}

export function extractBrowserSessionCookies(
  input: string | readonly StoredCookie[],
  options: ParseCookiesOptions = {},
): BrowserCookieExtractResult {
  const nowSec = options.nowSec ?? Math.floor(Date.now() / 1000);
  const cookies =
    typeof input === "string"
      ? parseCookies("browser_cookies", input, options)
      : Array.isArray(input)
        ? input
            .map((cookie) => normalizeCookieForExtraction(cookie, nowSec))
            .filter((cookie): cookie is StoredCookie => cookie !== null)
        : [];

  let sapisidSource: (typeof SAPISID_PRECEDENCE)[number] | undefined;
  for (const name of SAPISID_PRECEDENCE) {
    if (cookies.some((c) => c.name === name && c.value.length > 0)) {
      sapisidSource = name;
      break;
    }
  }
  const hasSapisid = sapisidSource !== undefined;
  const hasSid = cookies.some(
    (c) => (c.name === "SID" || c.name === "__Secure-3PSID" || c.name === "__Secure-1PSID") && c.value.length > 0,
  );

  const missingRequired: string[] = [];
  if (!hasSapisid) missingRequired.push("SAPISID");
  if (!hasSid) missingRequired.push("SID");

  return {
    cookies,
    hasSapisid,
    hasSid,
    ...(sapisidSource ? { sapisidSource } : {}),
    missingRequired,
  };
}

function pathMatches(requestPath: string, cookiePath: string): boolean {
  if (requestPath === cookiePath) return true;
  if (!requestPath.startsWith(cookiePath)) return false;
  if (cookiePath.endsWith("/")) return true;
  return requestPath[cookiePath.length] === "/";
}

function matchCookieForUrl(
  cookie: StoredCookie,
  host: string,
  isHttps: boolean,
  requestPath: string,
  nowSec: number,
): boolean {
  if (!cookie || typeof cookie !== "object") return false;
  if (isCookieExpired(cookie, nowSec)) return false;
  if (cookie.secure && !isHttps) return false;

  const normalized = normalizeDomain(cookie.domain);
  if (!normalized || !isAllowedCookieDomain(normalized.domain)) return false;

  const cookieDomain = normalized.domain;
  const includeSubdomains = Boolean(cookie.includeSubdomains || normalized.includeSubdomains);
  const domainOk = includeSubdomains
    ? host === cookieDomain || host.endsWith(`.${cookieDomain}`)
    : host === cookieDomain;
  if (!domainOk) return false;

  const rawPath = cookie.path;
  const cookiePath = rawPath === undefined || rawPath === "" ? "/" : rawPath;
  if (typeof cookiePath !== "string") return false;
  if (!cookiePath.startsWith("/") || CONTROL_CHAR_RE.test(cookiePath)) return false;
  if (!pathMatches(requestPath, cookiePath)) return false;

  if (
    typeof cookie.name !== "string" ||
    typeof cookie.value !== "string" ||
    !COOKIE_NAME_RE.test(cookie.name) ||
    CONTROL_CHAR_RE.test(cookie.name) ||
    CONTROL_CHAR_RE.test(cookie.value) ||
    cookie.value.includes(";")
  ) {
    return false;
  }

  if (cookie.name.startsWith("__Secure-") && !isHttps) return false;
  if (
    cookie.name.startsWith("__Host-") &&
    (!isHttps || cookiePath !== "/" || includeSubdomains)
  ) {
    return false;
  }

  return true;
}

export function buildCookieHeader(
  cookies: readonly StoredCookie[],
  targetUrl: string,
  nowSec = Math.floor(Date.now() / 1000),
): string {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(targetUrl);
  } catch {
    return "";
  }

  if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
    return "";
  }

  const host = parsedUrl.hostname.toLowerCase().replace(/\.$/, "");
  if (!isAllowedCookieDomain(host)) {
    return "";
  }

  const isHttps = parsedUrl.protocol === "https:";
  const requestPath = parsedUrl.pathname || "/";

  const matched = cookies.filter((cookie) =>
    matchCookieForUrl(cookie, host, isHttps, requestPath, nowSec),
  );

  matched.sort((a, b) => {
    const pathDiff = (b.path || "/").length - (a.path || "/").length;
    if (pathDiff !== 0) return pathDiff;
    return a.name.localeCompare(b.name);
  });

  return matched.map((c) => `${c.name}=${c.value}`).join("; ");
}

export function buildSapisidHashHeader(
  cookies: readonly StoredCookie[],
  origin = DEFAULT_ORIGIN,
  timestampSec = Math.floor(Date.now() / 1000),
): { Authorization: string } | null {
  if (typeof origin !== "string" || CONTROL_CHAR_RE.test(origin)) {
    throw new Error("Invalid origin header");
  }
  let parsedOrigin: URL;
  try {
    parsedOrigin = new URL(origin);
  } catch {
    throw new Error("Invalid origin header");
  }
  if (parsedOrigin.protocol !== "https:" && parsedOrigin.protocol !== "http:") {
    throw new Error("Invalid origin header");
  }
  if (!Number.isFinite(timestampSec) || timestampSec < 0) {
    throw new Error("Invalid timestamp for SAPISIDHASH");
  }

  const host = parsedOrigin.hostname.toLowerCase().replace(/\.$/, "");
  if (!isAllowedCookieDomain(host)) {
    return null;
  }

  const isHttps = parsedOrigin.protocol === "https:";
  const nowSec = Math.floor(Date.now() / 1000);
  let sapisid: string | undefined;

  for (const key of SAPISID_PRECEDENCE) {
    const found = cookies.find(
      (c) =>
        c !== null &&
        typeof c === "object" &&
        c.name === key &&
        typeof c.value === "string" &&
        c.value.length > 0 &&
        matchCookieForUrl(c, host, isHttps, "/", nowSec),
    );
    if (found) {
      sapisid = found.value;
      break;
    }
  }

  if (!sapisid) return null;

  const ts = Math.floor(timestampSec);
  const digest = createHash("sha1")
    .update(`${ts} ${sapisid} ${origin}`, "utf8")
    .digest("hex");

  return { Authorization: `SAPISIDHASH ${ts}_${digest}` };
}

function resolveVaultKeyPath(vaultPath: string): string {
  return `${vaultPath}.key`;
}

function parseVaultKeyHex(raw: string): Buffer | null {
  const trimmed = raw.trim();
  if (!/^[0-9a-fA-F]{64}$/.test(trimmed)) return null;
  return Buffer.from(trimmed, "hex");
}

function readKeyFileStrict(keyPath: string): Buffer {
  const st = lstatSync(keyPath);
  if (st.isSymbolicLink() || !st.isFile()) {
    throw new Error("Refusing non-regular auth vault key file");
  }
  const existing = parseVaultKeyHex(readFileSync(keyPath, "utf8"));
  if (!existing) {
    throw new Error("Invalid auth vault key file");
  }
  return existing;
}

function getOrCreateVaultKey(vaultPath: string): Buffer {
  const envKey = process.env.PREET_AUTH_VAULT_KEY?.trim();
  if (envKey) {
    return createHash("sha256").update(envKey, "utf8").digest();
  }
  const keyPath = resolveVaultKeyPath(vaultPath);
  let keyExists = true;
  try {
    lstatSync(keyPath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== "ENOENT") {
      throw err;
    }
    keyExists = false;
  }
  if (keyExists) {
    // Never silently rotate a present-but-corrupt keyfile: fail closed instead
    // of overwriting the only key that could decrypt an existing vault.
    return readKeyFileStrict(keyPath);
  }
  const key = randomBytes(32);
  const tmpKeyPath = join(
    dirname(keyPath),
    `.auth.vault.key.${process.pid}.${randomBytes(6).toString("hex")}.tmp`,
  );
  try {
    writeFileSync(tmpKeyPath, key.toString("hex"), { encoding: "utf8", mode: 0o600, flag: "wx" });
    chmodSync(tmpKeyPath, 0o600);
    try {
      // Atomic no-clobber publish: concurrent first-time savers must share one key.
      linkSync(tmpKeyPath, keyPath);
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === "EEXIST") {
        return readKeyFileStrict(keyPath);
      }
      throw err;
    }
    chmodSync(keyPath, 0o600);
  } finally {
    try { unlinkSync(tmpKeyPath); } catch { /* ignore */ }
  }
  return key;
}

function readExistingVaultKey(vaultPath: string): Buffer | null {
  const envKey = process.env.PREET_AUTH_VAULT_KEY?.trim();
  if (envKey) {
    return createHash("sha256").update(envKey, "utf8").digest();
  }
  const keyPath = resolveVaultKeyPath(vaultPath);
  try {
    const st = lstatSync(keyPath);
    if (st.isSymbolicLink() || !st.isFile()) return null;
    return parseVaultKeyHex(readFileSync(keyPath, "utf8"));
  } catch {
    return null;
  }
}

function encryptVaultData(data: AuthVaultData, key: Buffer): EncryptedVaultEnvelope {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const plaintext = Buffer.from(JSON.stringify(data), "utf8");
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    version: 2,
    cipher: "aes-256-gcm",
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    ciphertext: encrypted.toString("base64"),
    updatedAtMs: data.updatedAtMs,
  };
}

function decryptVaultEnvelope(envelope: EncryptedVaultEnvelope, key: Buffer): AuthVaultData | null {
  try {
    const iv = Buffer.from(envelope.iv, "base64");
    const tag = Buffer.from(envelope.tag, "base64");
    const ciphertext = Buffer.from(envelope.ciphertext, "base64");
    if (iv.length !== 12 || tag.length !== 16) return null;
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
    const parsed = JSON.parse(decrypted) as Partial<AuthVaultData>;
    if (
      !parsed ||
      parsed.version !== 1 ||
      !Array.isArray(parsed.cookies) ||
      !parsed.status ||
      typeof parsed.status !== "object" ||
      Array.isArray(parsed.status)
    ) {
      return null;
    }
    return parsed as AuthVaultData;
  } catch {
    return null;
  }
}

export function saveVault(
  data: AuthVaultData,
  overridePath?: string,
  repoRoot = REPO_ROOT,
): string {
  const vaultPath = resolveVaultPath(overridePath, repoRoot);
  const dir = dirname(vaultPath);
  mkdirSync(dir, { recursive: true, mode: 0o700 });

  const key = getOrCreateVaultKey(vaultPath);
  const envelope = encryptVaultData(data, key);
  const tmpPath = join(dir, `.auth.vault.${process.pid}.${randomBytes(8).toString("hex")}.tmp`);
  const serialized = JSON.stringify(envelope, null, 2);

  try {
    writeFileSync(tmpPath, serialized, { encoding: "utf8", mode: 0o600, flag: "wx" });
    chmodSync(tmpPath, 0o600);
    renameSync(tmpPath, vaultPath);
    chmodSync(vaultPath, 0o600);
    return vaultPath;
  } catch (err) {
    try {
      unlinkSync(tmpPath);
    } catch {
      // ignore cleanup failure
    }
    const secrets = [
      ...data.cookies.map((c) => c.value),
      ...(data.oauth ? [data.oauth.accessToken, data.oauth.refreshToken] : []),
    ];
    throw new Error(
      redactAuthError(
        err instanceof Error ? err.message : String(err),
        secrets,
      ),
    );
  }
}

export function loadVault(
  overridePath?: string,
  repoRoot = REPO_ROOT,
): AuthVaultData | null {
  const vaultPath = resolveVaultPath(overridePath, repoRoot);
  let st;
  try {
    st = lstatSync(vaultPath);
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === "ENOENT") {
      return null;
    }
    throw err;
  }

  if (st.isSymbolicLink() || !st.isFile()) {
    throw new Error("Refusing non-regular auth vault file");
  }
  if (st.size > MAX_PAYLOAD_BYTES * 4) {
    throw new Error("Auth vault file exceeds maximum allowed size");
  }

  try {
    const raw = JSON.parse(readFileSync(vaultPath, "utf8")) as Record<string, unknown>;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;

    if (raw.version === 2 && raw.cipher === "aes-256-gcm") {
      const key = readExistingVaultKey(vaultPath);
      if (!key) return null;
      return decryptVaultEnvelope(raw as unknown as EncryptedVaultEnvelope, key);
    }

    const parsed = raw as Partial<AuthVaultData>;
    if (
      parsed.version !== 1 ||
      !Array.isArray(parsed.cookies) ||
      !parsed.status ||
      typeof parsed.status !== "object" ||
      Array.isArray(parsed.status)
    ) {
      return null;
    }
    return parsed as AuthVaultData;
  } catch {
    return null;
  }
}

export function wipeVault(overridePath?: string, repoRoot = REPO_ROOT): void {
  try {
    const vaultPath = resolveVaultPath(overridePath, repoRoot);
    try { unlinkSync(vaultPath); } catch { /* ignore */ }
    try { unlinkSync(resolveVaultKeyPath(vaultPath)); } catch { /* ignore */ }
  } catch {
    // Never throw from wipeVault
  }
}

const REDACTION_SENSITIVE_KEY_SUFFIXES = [
  "po_token",
  "potoken",
  "token",
  "signature",
  "sig",
  "pot",
  "lsig",
  "sparams",
  "sapisid",
  "sapisidhash",
  "apisid",
  "sid",
  "sidcc",
  "hsid",
  "ssid",
  "cookie",
  "authorization",
  "apikey",
  "api_key",
  "key",
  "client_secret",
  "secret",
  "password",
  "passwd",
  "session",
  "login_info",
] as const;

function escapeRegExpLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isSensitiveRedactionKey(rawKey: string): boolean {
  const key = rawKey
    .replace(/\\/g, "")
    .replace(/^["']|["']$/g, "")
    .toLowerCase();
  if (!key) return false;
  if (key.startsWith("x-goog-") || key.startsWith("__secure-") || key.startsWith("__host-")) {
    return true;
  }
  return REDACTION_SENSITIVE_KEY_SUFFIXES.some((suffix) => key === suffix || key.endsWith(suffix));
}

// Key/value pairs with optional quotes (including JSON-escaped \" quotes).
// Groups: 1 prefix, 2 raw key, 3 separator, 4 escape prefix, 5 quote, 6 quoted value, 7 unquoted value.
const SENSITIVE_KV_REDACTION_RE =
  /(^|[\s"'{,(\[;&/\\])((?:\\?["'])?[A-Za-z0-9_.-]+(?:\\?["'])?)(\s*[:=]\s*)(?:(\\?)(["'])((?:\\.|(?!\5).)*?)\4\5|((?:(?:bearer|basic|token|digest|sapisidhash)\s+)?[^\s,;&"')\]\[}|]+))/gi;

function redactKeyValue(match: string, prefix: string, rawKey: string, sep: string, esc: string | undefined, quote: string | undefined, quotedValue: string | undefined, unquotedValue: string | undefined): string {
  if (!isSensitiveRedactionKey(rawKey)) return match;
  const current = quotedValue ?? unquotedValue ?? "";
  if (current === "[REDACTED]" || current === "[redacted]") return match;
  if (quote !== undefined) {
    const backslash = esc ?? "";
    return `${prefix}${rawKey}${sep}${backslash}${quote}[REDACTED]${backslash}${quote}`;
  }
  return `${prefix}${rawKey}${sep}[REDACTED]`;
}

function isSensitiveUrlPath(pathname: string): boolean {
  if (!pathname || pathname === "/") return false;
  const segments = pathname.split("/").filter(Boolean);
  return segments.some((segment) => {
    if (segment.length >= 20 && /^[A-Za-z0-9_~+=-]+$/.test(segment)) return true;
    return /(?:token|sig|key|cookie|sapisid|secret)/i.test(segment) && segment.length >= 8;
  });
}

/**
 * Redacts auth material from error/log text. Accepts non-string input without
 * throwing, never prints explicit secret values (case-insensitively), and keeps
 * surrounding human-readable text where possible.
 */
export function redactAuthError(msg: unknown, secrets: readonly string[] = []): string {
  let out: string;
  if (typeof msg === "string") {
    out = msg;
  } else if (msg === null || msg === undefined) {
    return "";
  } else {
    try {
      out = String(msg);
    } catch {
      return "[REDACTED]";
    }
  }

  const secretList = Array.isArray(secrets) ? secrets : [];
  const orderedSecrets = [...new Set(secretList.filter((s): s is string => typeof s === "string" && s.length >= 4))]
    .sort((a, b) => b.length - a.length);
  for (const secret of orderedSecrets) {
    const variants = new Set<string>([secret]);
    try {
      const encoded = encodeURIComponent(secret);
      if (encoded && encoded !== secret) {
        variants.add(encoded);
        const formEncoded = encoded.replace(/%20/g, "+");
        if (formEncoded !== secret) variants.add(formEncoded);
      }
    } catch {
      // ignore encoding failures on odd secret strings
    }
    try {
      const jsonQuoted = JSON.stringify(secret);
      if (typeof jsonQuoted === "string" && jsonQuoted.length >= 2) {
        const jsonEscaped = jsonQuoted.slice(1, -1);
        if (jsonEscaped && jsonEscaped !== secret) variants.add(jsonEscaped);
      }
    } catch {
      // ignore JSON escaping failures on odd secret strings
    }
    for (const variant of variants) {
      if (variant.length < 4) continue;
      try {
        out = out.replace(new RegExp(escapeRegExpLiteral(variant), "gi"), "[REDACTED]");
      } catch {
        out = out.split(variant).join("[REDACTED]");
      }
    }
  }

  // Authorization headers (Bearer/Basic/SAPISIDHASH and arbitrary schemes).
  out = out.replace(
    /(\bauthorization\s*[:=]\s*)(?:(?:bearer|basic|digest|token|sapisidhash|sapisid)\s+)?[^\s,;|"'<>]+(?:\s+[0-9]+_[0-9a-fA-F]+)?/gi,
    "$1[REDACTED]",
  );
  // Cookie / Set-Cookie headers up to end of line or "|" separator.
  out = out.replace(/((?:\bset-)?\bcookie\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\r\n|]+)/gi, "$1[REDACTED]");
  // x-goog-* headers.
  out = out.replace(/(\bx-goog-[a-z0-9-]+\s*:\s*)[^;\r\n|]+/gi, "$1[REDACTED]");
  // SAPISIDHASH tokens (timestamp_hash).
  out = out.replace(/\bSAPISIDHASH\s+[0-9]+_[a-fA-F0-9]{8,64}/gi, "SAPISIDHASH [REDACTED]");

  // JSON-quoted and key=value secrets (cookies, tokens, PO tokens, keys, ...).
  out = out.replace(SENSITIVE_KV_REDACTION_RE, redactKeyValue as (...args: string[]) => string);

  // Cookie names that may appear path-delimited or unquoted without separators.
  out = out.replace(
    /\b(__Secure-[A-Za-z0-9_-]+|__Host-[A-Za-z0-9_-]+)(\s*[=:]\s*)(\\)?(["']?)([^"'\s;&,|/\\]+)/gi,
    (_m, name: string, sep: string, esc: string | undefined, quote: string | undefined) =>
      `${name}${sep}${esc ?? ""}${quote ?? ""}[REDACTED]${quote ?? ""}`,
  );

  // Standalone Bearer/Basic credentials.
  out = out.replace(/\b(bearer|basic)\s+(?!\[REDACTED\])[A-Za-z0-9._~+/=-]{6,}/gi, "$1 [REDACTED]");

  // Query parameters outside full URLs (e.g. "?sig=...").
  out = out.replace(
    /([?&](?:sig|lsig|signature|token|pot|po_token|cookie|sapisid|key|api_key|apikey|sparams|expire|expire_at)=)([^&#\s"']+)/gi,
    "$1[REDACTED]",
  );

  // Path-delimited tokens (e.g. "/token/secret/" or "/SAPISID/secret").
  out = out.replace(
    /(\/(?:sig|signature|lsig|token|pot|po_token|cookie|sapisid|key|api_key|apikey|__secure-[a-z0-9_-]+)\/(?!\[REDACTED\]))([^/?#\s"'<>]+)/gi,
    "$1[REDACTED]",
  );

  // Full URLs: redact queries, fragments, credentials, and token-like paths.
  out = out.replace(/https?:\/\/[^\s"'<>`]+/gi, (match) => {
    const trailing = /[).,;:!?]+$/.exec(match)?.[0] ?? "";
    const core = trailing ? match.slice(0, -trailing.length) : match;
    try {
      const parsed = new URL(core);
      if (parsed.username || parsed.password) {
        return `${parsed.protocol}//${parsed.host}/[REDACTED]${trailing}`;
      }
      if (parsed.search || parsed.hash || isSensitiveUrlPath(parsed.pathname)) {
        return `${parsed.protocol}//${parsed.host}/[REDACTED]${trailing}`;
      }
    } catch {
      return `[REDACTED_URL]${trailing}`;
    }
    return match;
  });

  // Google API keys.
  out = out.replace(/AIza[0-9A-Za-z_-]{35}/g, "[REDACTED_KEY]");

  return out;
}

function extractText(node: unknown): string | undefined {
  if (!node || typeof node !== "object") return undefined;
  const rec = node as Record<string, unknown>;
  if (typeof rec.simpleText === "string" && rec.simpleText.trim()) {
    return rec.simpleText.trim();
  }
  if (Array.isArray(rec.runs)) {
    const joined = rec.runs
      .map((run) => (run && typeof run === "object" && typeof (run as Record<string, unknown>).text === "string"
        ? ((run as Record<string, unknown>).text as string)
        : ""))
      .join("")
      .trim();
    if (joined) return joined;
  }
  return undefined;
}

function extractBestThumbnailUrl(node: unknown): string | undefined {
  if (!node || typeof node !== "object") return undefined;
  const thumbs = (node as Record<string, unknown>).thumbnails;
  if (!Array.isArray(thumbs) || thumbs.length === 0) return undefined;
  for (let i = thumbs.length - 1; i >= 0; i -= 1) {
    const url = (thumbs[i] as Record<string, unknown> | undefined)?.url;
    if (typeof url === "string" && url.startsWith("https://")) {
      return url;
    }
  }
  return undefined;
}

function extractDataSyncIdFromAccountItem(item: Record<string, unknown>): string | undefined {
  if (typeof item.dataSyncId === "string" && item.dataSyncId.trim()) {
    return item.dataSyncId.trim();
  }
  if (typeof item.pageId === "string" && item.pageId.trim()) {
    return item.pageId.trim();
  }
  const ep = item.serviceEndpoint as Record<string, unknown> | undefined;
  const select = ep?.selectActiveIdentityEndpoint as Record<string, unknown> | undefined;
  const tokens = select?.supportedTokens;
  if (Array.isArray(tokens)) {
    for (const token of tokens) {
      if (!token || typeof token !== "object") continue;
      const ds = (token as Record<string, unknown>).datasyncIdToken as Record<string, unknown> | undefined;
      if (typeof ds?.datasyncIdToken === "string" && ds.datasyncIdToken.trim()) {
        return ds.datasyncIdToken.trim();
      }
      const page = (token as Record<string, unknown>).pageIdToken as Record<string, unknown> | undefined;
      if (typeof page?.pageId === "string" && page.pageId.trim()) {
        return page.pageId.trim();
      }
    }
  }
  return undefined;
}

function collectAccountItems(node: unknown, out: Record<string, unknown>[], depth = 0): void {
  if (depth > 16 || !node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const entry of node) collectAccountItems(entry, out, depth + 1);
    return;
  }
  const rec = node as Record<string, unknown>;
  if (rec.accountItem && typeof rec.accountItem === "object" && !Array.isArray(rec.accountItem)) {
    out.push(rec.accountItem as Record<string, unknown>);
  }
  for (const value of Object.values(rec)) {
    if (value && typeof value === "object") {
      collectAccountItems(value, out, depth + 1);
    }
  }
}

function parseAccountMenuPayload(
  payload: unknown,
  activeDataSyncId?: string,
  lastVerifiedMs = Date.now(),
): SanitizedAuthStatus {
  if (!payload || typeof payload !== "object") {
    return { mode: "authenticated", health: "expired", lastVerifiedMs, channels: [] };
  }

  const root = payload as Record<string, unknown>;
  const responseContext = root.responseContext as Record<string, unknown> | undefined;
  const serviceTracking = root.actions as unknown[] | undefined;

  let headerRenderer: Record<string, unknown> | undefined;
  if (Array.isArray(serviceTracking)) {
    for (const action of serviceTracking) {
      const popup = (action as Record<string, unknown> | undefined)?.openPopupAction as Record<string, unknown> | undefined;
      const menu = (popup?.popup as Record<string, unknown> | undefined)?.multiPageMenuRenderer as Record<string, unknown> | undefined;
      const header = menu?.header as Record<string, unknown> | undefined;
      const activeHeader = header?.activeAccountHeaderRenderer as Record<string, unknown> | undefined;
      if (activeHeader) {
        headerRenderer = activeHeader;
        break;
      }
    }
  }

  const accountName = headerRenderer ? extractText(headerRenderer.accountName) : undefined;
  const handle = headerRenderer ? extractText(headerRenderer.channelHandle) : undefined;
  const avatarUrl = headerRenderer ? extractBestThumbnailUrl(headerRenderer.accountPhoto) : undefined;

  const rawItems: Record<string, unknown>[] = [];
  collectAccountItems(root, rawItems);

  const seenIds = new Set<string>();
  const channels: AuthChannel[] = [];
  for (const item of rawItems) {
    const dataSyncId = extractDataSyncIdFromAccountItem(item);
    const name = extractText(item.accountName);
    if (!dataSyncId || !name || seenIds.has(dataSyncId)) continue;
    seenIds.add(dataSyncId);

    const chHandle = extractText(item.channelHandle);
    const chAvatar = extractBestThumbnailUrl(item.accountPhoto);
    const active = activeDataSyncId ? dataSyncId === activeDataSyncId : Boolean(item.isSelected);

    channels.push({
      name,
      ...(chHandle ? { handle: chHandle } : {}),
      ...(chAvatar ? { avatarUrl: chAvatar } : {}),
      dataSyncId,
      active,
    });
  }

  const loggedOut =
    responseContext?.mainAppWebResponseContext &&
    (responseContext.mainAppWebResponseContext as Record<string, unknown>).loggedOut === true;

  if (loggedOut || (!accountName && channels.length === 0)) {
    return {
      mode: "authenticated",
      health: "expired",
      lastVerifiedMs,
      channels: [],
    };
  }

  return {
    mode: "authenticated",
    health: "ok",
    ...(accountName ? { accountName } : {}),
    ...(handle ? { handle } : {}),
    ...(avatarUrl ? { avatarUrl } : {}),
    lastVerifiedMs,
    channels,
  };
}

export async function verifyAccountMenu(
  cookies: readonly StoredCookie[],
  dataSyncId?: string,
  options: VerifyAccountMenuOptions = {},
): Promise<SanitizedAuthStatus> {
  const origin = options.origin ?? DEFAULT_ORIGIN;
  const fetchImpl = options.fetchImpl ?? fetch;
  const cookieHeader = buildCookieHeader(cookies, ACCOUNT_MENU_URL);
  const authHeader = buildSapisidHashHeader(cookies, origin, options.timestampSec);

  if (!cookieHeader || !authHeader) {
    return {
      mode: "anonymous",
      health: "anonymous",
      channels: [],
    };
  }

  const secretValues = [
    ...cookies.map((c) => c.value),
    authHeader.Authorization,
    cookieHeader,
  ];

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Cookie: cookieHeader,
    Authorization: authHeader.Authorization,
    Origin: origin,
    Referer: `${origin}/`,
    "X-Origin": origin,
    "X-Goog-AuthUser": "0",
  };

  if (dataSyncId !== undefined && dataSyncId !== "") {
    if (CONTROL_CHAR_RE.test(dataSyncId)) {
      throw new Error("Invalid dataSyncId");
    }
    headers["X-Goog-PageId"] = dataSyncId;
  }

  const body = JSON.stringify({
    context: {
      client: {
        clientName: "WEB_REMIX",
        clientVersion: WEB_REMIX_CLIENT_VERSION,
        hl: "en",
        gl: "US",
      },
      ...(dataSyncId ? { user: { onBehalfOfUser: dataSyncId } } : {}),
    },
  });

  const controller = new AbortController();
  const timeoutMs = options.timeoutMs ?? 15_000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetchImpl(ACCOUNT_MENU_URL, {
      method: "POST",
      headers,
      body,
      redirect: "manual",
      signal: controller.signal,
    });

    const lastVerifiedMs = Date.now();
    if (res.status === 401 || res.status === 403 || (res.status >= 300 && res.status < 400)) {
      return {
        mode: "authenticated",
        health: "expired",
        lastVerifiedMs,
        channels: [],
      };
    }

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(
        redactAuthError(
          `account_menu failed with HTTP ${res.status}${text ? `: ${text.slice(0, 200)}` : ""}`,
          secretValues,
        ),
      );
    }

    const json = await res.json();
    return parseAccountMenuPayload(json, dataSyncId, lastVerifiedMs);
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    throw new Error(redactAuthError(rawMsg, secretValues));
  } finally {
    clearTimeout(timer);
  }
}


export interface DeviceCodeRequestOptions {
  fetchImpl?: typeof fetch;
  clientId?: string;
  scope?: string;
  timeoutMs?: number;
  nowMs?: number;
}

export interface DeviceCodePollOptions {
  fetchImpl?: typeof fetch;
  clientId?: string;
  clientSecret?: string;
  timeoutMs?: number;
  nowMs?: number;
  currentIntervalSec?: number;
}

export interface RefreshOAuthOptions {
  fetchImpl?: typeof fetch;
  clientId?: string;
  clientSecret?: string;
  timeoutMs?: number;
  nowMs?: number;
}

export interface PersonalizedContextOptions {
  origin?: string;
  targetUrl?: string;
  region?: string;
  language?: string;
  timestampSec?: number;
  nowMs?: number;
  includeSecretHeaders?: boolean;
}

export async function requestDeviceCode(
  options: DeviceCodeRequestOptions = {},
): Promise<DeviceCodeResponse> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const clientId = (options.clientId ?? process.env.PREET_OAUTH_CLIENT_ID ?? DEFAULT_OAUTH_TV_CLIENT_ID).trim();
  const scope = (options.scope ?? DEFAULT_OAUTH_TV_SCOPE).trim();
  const nowMs = options.nowMs ?? Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 15_000);

  try {
    const body = new URLSearchParams({ client_id: clientId, scope }).toString();
    const res = await fetchImpl(OAUTH_DEVICE_CODE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      redirect: "manual",
      signal: controller.signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(redactAuthError(`device_code request failed (HTTP ${res.status}): ${text.slice(0, 160)}`));
    }
    const json = (await res.json()) as Record<string, unknown>;
    const deviceCode = typeof json.device_code === "string" ? json.device_code.trim() : "";
    const userCode = typeof json.user_code === "string" ? json.user_code.trim() : "";
    const verificationUrl =
      typeof json.verification_url === "string" && json.verification_url.startsWith("https://")
        ? json.verification_url.trim()
        : typeof json.verification_uri === "string" && json.verification_uri.startsWith("https://")
          ? json.verification_uri.trim()
          : "";
    const expiresIn = typeof json.expires_in === "number" && Number.isFinite(json.expires_in) ? json.expires_in : 1800;
    const intervalSec =
      typeof json.interval === "number" && Number.isFinite(json.interval) && json.interval >= 1
        ? Math.floor(json.interval)
        : 5;

    if (!deviceCode || !userCode || !verificationUrl) {
      throw new Error("OAuth device code response is missing required fields");
    }
    return {
      deviceCode,
      userCode,
      verificationUrl,
      expiresAtMs: nowMs + Math.max(30, Math.floor(expiresIn)) * 1000,
      intervalSec,
    };
  } catch (err) {
    throw new Error(redactAuthError(err instanceof Error ? err.message : String(err)));
  } finally {
    clearTimeout(timer);
  }
}

export async function pollDeviceCodeToken(
  deviceCode: string,
  options: DeviceCodePollOptions = {},
): Promise<DeviceCodePollResult> {
  const cleanCode = deviceCode.trim();
  if (!cleanCode || CONTROL_CHAR_RE.test(cleanCode)) {
    return { status: "error", error: "Invalid device code" };
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  const clientId = (options.clientId ?? process.env.PREET_OAUTH_CLIENT_ID ?? DEFAULT_OAUTH_TV_CLIENT_ID).trim();
  const clientSecret = (options.clientSecret ?? process.env.PREET_OAUTH_CLIENT_SECRET ?? "").trim();
  const nowMs = options.nowMs ?? Date.now();
  const baseInterval = Math.max(1, Math.floor(options.currentIntervalSec ?? 5));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 15_000);

  try {
    const params = new URLSearchParams({
      client_id: clientId,
      device_code: cleanCode,
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
    });
    if (clientSecret) params.set("client_secret", clientSecret);

    const res = await fetchImpl(OAUTH_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: params.toString(),
      redirect: "manual",
      signal: controller.signal,
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;

    if (!res.ok) {
      const errCode = typeof json.error === "string" ? json.error : "";
      if (errCode === "authorization_pending") {
        return { status: "pending", intervalSec: baseInterval };
      }
      if (errCode === "slow_down") {
        return { status: "slow_down", intervalSec: baseInterval + 5 };
      }
      if (errCode === "expired_token") {
        return { status: "expired", error: "Device code expired. Start a new sign-in to get a fresh code." };
      }
      if (errCode === "access_denied") {
        return { status: "denied", error: "Sign-in was denied in the browser." };
      }
      return {
        status: "error",
        error: redactAuthError(
          typeof json.error_description === "string"
            ? json.error_description
            : `OAuth token polling failed (HTTP ${res.status})`,
          [cleanCode, clientSecret].filter(Boolean),
        ),
      };
    }

    const accessToken = typeof json.access_token === "string" ? json.access_token.trim() : "";
    const refreshToken = typeof json.refresh_token === "string" ? json.refresh_token.trim() : "";
    const tokenType = typeof json.token_type === "string" && json.token_type.trim() ? json.token_type.trim() : "Bearer";
    const expiresIn = typeof json.expires_in === "number" && Number.isFinite(json.expires_in) ? json.expires_in : 3600;
    const scope = typeof json.scope === "string" ? json.scope.trim() : undefined;

    if (!accessToken || !refreshToken) {
      return { status: "error", error: "OAuth token response is missing access or refresh token" };
    }

    return {
      status: "authorized",
      tokens: {
        accessToken,
        refreshToken,
        tokenType,
        ...(scope ? { scope } : {}),
        expiresAtMs: nowMs + Math.max(60, Math.floor(expiresIn)) * 1000,
        clientId,
      },
    };
  } catch (err) {
    return {
      status: "error",
      error: redactAuthError(err instanceof Error ? err.message : String(err), [cleanCode, clientSecret].filter(Boolean)),
    };
  } finally {
    clearTimeout(timer);
  }
}

export function isOAuthTokenExpired(
  tokens: Pick<OAuthTokens, "expiresAtMs"> | undefined,
  nowMs = Date.now(),
  skewMs = 60_000,
): boolean {
  if (!tokens || !Number.isFinite(tokens.expiresAtMs)) return true;
  return nowMs + skewMs >= tokens.expiresAtMs;
}

export async function refreshOAuthToken(
  tokens: OAuthTokens,
  options: RefreshOAuthOptions = {},
): Promise<OAuthTokens> {
  const cleanRefresh = tokens.refreshToken?.trim();
  if (!cleanRefresh || CONTROL_CHAR_RE.test(cleanRefresh)) {
    throw new Error("Missing or invalid OAuth refresh token");
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  const clientId = (
    options.clientId ??
    tokens.clientId ??
    process.env.PREET_OAUTH_CLIENT_ID ??
    DEFAULT_OAUTH_TV_CLIENT_ID
  ).trim();
  const clientSecret = (options.clientSecret ?? process.env.PREET_OAUTH_CLIENT_SECRET ?? "").trim();
  const nowMs = options.nowMs ?? Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 15_000);
  const secrets = [tokens.accessToken, cleanRefresh, clientSecret].filter(Boolean);

  try {
    const params = new URLSearchParams({
      client_id: clientId,
      refresh_token: cleanRefresh,
      grant_type: "refresh_token",
    });
    if (clientSecret) params.set("client_secret", clientSecret);

    const res = await fetchImpl(OAUTH_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: params.toString(),
      redirect: "manual",
      signal: controller.signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(redactAuthError(`OAuth refresh failed (HTTP ${res.status}): ${text.slice(0, 160)}`, secrets));
    }
    const json = (await res.json()) as Record<string, unknown>;
    const accessToken = typeof json.access_token === "string" ? json.access_token.trim() : "";
    const expiresIn = typeof json.expires_in === "number" && Number.isFinite(json.expires_in) ? json.expires_in : 3600;
    const tokenType = typeof json.token_type === "string" && json.token_type.trim() ? json.token_type.trim() : tokens.tokenType || "Bearer";
    const nextRefresh = typeof json.refresh_token === "string" && json.refresh_token.trim()
      ? json.refresh_token.trim()
      : cleanRefresh;

    if (!accessToken) {
      throw new Error("OAuth refresh response is missing access_token");
    }
    return {
      accessToken,
      refreshToken: nextRefresh,
      tokenType,
      ...(typeof json.scope === "string" && json.scope.trim() ? { scope: json.scope.trim() } : tokens.scope ? { scope: tokens.scope } : {}),
      expiresAtMs: nowMs + Math.max(60, Math.floor(expiresIn)) * 1000,
      clientId,
    };
  } catch (err) {
    throw new Error(redactAuthError(err instanceof Error ? err.message : String(err), secrets));
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Builds the canonical post-login personalization context used by Home, Library,
 * Likes, Playlists, History, Subscriptions, and Mixes.
 *
 * By default (`includeSecretHeaders: false`), sensitive headers (Cookie, Authorization)
 * are omitted so this object is safe to serialize over HTTP/IPC to the UI.
 * Pass `includeSecretHeaders: true` only inside the trusted server-side resolver.
 */
export function buildPersonalizedAuthContext(
  vault: Pick<AuthVaultData, "cookies" | "oauth" | "authMethod" | "activeDataSyncId" | "region" | "language" | "status">,
  options: PersonalizedContextOptions = {},
): PersonalizedAuthContext {
  const origin = options.origin ?? DEFAULT_ORIGIN;
  const targetUrl = options.targetUrl ?? ACCOUNT_MENU_URL;
  const nowMs = options.nowMs ?? Date.now();
  const gl = (options.region ?? vault.region ?? DEFAULT_PERSONALIZATION_GL).trim().toUpperCase() || DEFAULT_PERSONALIZATION_GL;
  const hl = (options.language ?? vault.language ?? DEFAULT_PERSONALIZATION_HL).trim().toLowerCase() || DEFAULT_PERSONALIZATION_HL;

  const hasValidOAuth = Boolean(vault.oauth && vault.oauth.accessToken && !isOAuthTokenExpired(vault.oauth, nowMs, 0));
  const nowSec = Math.floor(nowMs / 1000);
  const freshCookies = vault.cookies.filter((cookie) => !isCookieExpired(cookie, nowSec));
  const cookieHeader = freshCookies.length > 0 ? buildCookieHeader(freshCookies, targetUrl, nowSec) : "";
  const sapisidHeader = freshCookies.length > 0 ? buildSapisidHashHeader(freshCookies, origin, options.timestampSec) : null;
  const hasValidCookies = Boolean(cookieHeader && sapisidHeader);
  const statusAuthenticated = vault.status.mode === "authenticated" && vault.status.health === "ok";
  const authenticated = statusAuthenticated && (hasValidCookies || hasValidOAuth);

  const activeChannel =
    vault.status.channels.find((ch) => ch.active) ??
    (vault.activeDataSyncId
      ? vault.status.channels.find((ch) => ch.dataSyncId === vault.activeDataSyncId)
      : undefined);
  const channelId = vault.activeDataSyncId ?? activeChannel?.dataSyncId;

  const headers: Record<string, string> = {
    Origin: origin,
    "X-Origin": origin,
  };
  if (authenticated && channelId && !CONTROL_CHAR_RE.test(channelId)) {
    headers["X-Goog-PageId"] = channelId;
    headers["X-Goog-AuthUser"] = "0";
  }
  if (authenticated && options.includeSecretHeaders) {
    if (hasValidCookies) {
      headers.Cookie = cookieHeader;
      headers.Authorization = sapisidHeader!.Authorization;
    } else if (hasValidOAuth && vault.oauth) {
      headers.Authorization = `${vault.oauth.tokenType || "Bearer"} ${vault.oauth.accessToken}`;
    }
  }

  return {
    authenticated,
    authMode: authenticated ? "authenticated" : "anonymous",
    ...(vault.authMethod ? { authMethod: vault.authMethod } : hasValidOAuth ? { authMethod: "device_code" as const } : hasValidCookies ? { authMethod: "import" as const } : {}),
    headers,
    ...(authenticated && channelId ? { onBehalfOfUser: channelId, pageId: channelId } : {}),
    gl,
    hl,
    region: gl,
    language: hl,
    scopes: authenticated ? [...DEFAULT_PERSONALIZATION_SCOPES] : [],
    ...(vault.status.accountName ? { accountName: vault.status.accountName } : {}),
    ...(vault.status.handle ? { handle: vault.status.handle } : {}),
    ...(vault.status.avatarUrl ? { avatarUrl: vault.status.avatarUrl } : {}),
    health: authenticated ? "ok" : vault.status.health === "expired" ? "expired" : "anonymous",
    ...(vault.status.lastVerifiedMs !== undefined ? { lastVerifiedMs: vault.status.lastVerifiedMs } : {}),
    ...(vault.oauth ? { expiresAtMs: vault.oauth.expiresAtMs } : {}),
  };
}
