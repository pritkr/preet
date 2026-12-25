import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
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

export type CookieKind = "netscape_file" | "raw_cookie" | "json";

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
  activeDataSyncId?: string;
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

function isCookieExpired(cookie: Pick<StoredCookie, "expires">, nowSec: number): boolean {
  return (
    cookie.expires !== undefined &&
    Number.isFinite(cookie.expires) &&
    cookie.expires !== 0 &&
    cookie.expires <= nowSec
  );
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
  if (kind === "json") {
    return parseJsonCookies(payload, nowSec);
  }
  throw new Error(`Unsupported cookie kind: ${String(kind)}`);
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

  const cookiePath = cookie.path || "/";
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
        c.name === key &&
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

export function saveVault(
  data: AuthVaultData,
  overridePath?: string,
  repoRoot = REPO_ROOT,
): string {
  const vaultPath = resolveVaultPath(overridePath, repoRoot);
  const dir = dirname(vaultPath);
  mkdirSync(dir, { recursive: true, mode: 0o700 });

  const tmpPath = join(dir, `.auth.vault.${process.pid}.${randomBytes(8).toString("hex")}.tmp`);
  const serialized = JSON.stringify(data, null, 2);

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
    throw new Error(
      redactAuthError(
        err instanceof Error ? err.message : String(err),
        data.cookies.map((c) => c.value),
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
  if (st.size > MAX_PAYLOAD_BYTES * 2) {
    throw new Error("Auth vault file exceeds maximum allowed size");
  }

  try {
    const parsed = JSON.parse(readFileSync(vaultPath, "utf8")) as Partial<AuthVaultData>;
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

export function wipeVault(overridePath?: string, repoRoot = REPO_ROOT): void {
  try {
    const vaultPath = resolveVaultPath(overridePath, repoRoot);
    unlinkSync(vaultPath);
  } catch {
    // Never throw from wipeVault
  }
}

export function redactAuthError(msg: string, secrets: readonly string[] = []): string {
  let out = String(msg ?? "");

  const orderedSecrets = [...secrets]
    .filter((s) => typeof s === "string" && s.length >= 4)
    .sort((a, b) => b.length - a.length);

  for (const secret of orderedSecrets) {
    out = out.split(secret).join("[REDACTED]");
  }

  out = out.replace(/SAPISID(?:1P|3P)?HASH\s+[0-9]+_[a-fA-F0-9]{16,64}/gi, "SAPISIDHASH [REDACTED]");
  out = out.replace(/(authorization\s*[:=]\s*)(?:bearer\s+)?[^\s,;]+(?:\s+[^\s,;]+)?/gi, "$1[REDACTED]");
  out = out.replace(/((?:set-)?cookie\s*[:=]\s*)[^\r\n]+/gi, "$1[REDACTED]");
  out = out.replace(
    /\b(__Secure-(?:1|3)P(?:API)?SID(?:TS|CC|RTS)?|__Host-(?:1|3)PLSID|SAPISID|APISID|HSID|SSID|SID|SIDCC|LOGIN_INFO|VISITOR_INFO1_LIVE|PO_TOKEN|po_token)=([^;\s&"']+)/gi,
    "$1=[REDACTED]",
  );
  out = out.replace(/([?&](?:sig|signature|lsig|pot|po_token|key)=)([^&\s"']+)/gi, "$1[REDACTED]");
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
