/**
 * Pure, testable security helpers for the local dev media bridge.
 *
 * No server is started on import: bearer-token validation, loopback Origin
 * validation, route gating, stream URL allowlisting, and health-body
 * validation live here so unit tests never need to spawn a listener.
 */

import { createHash, timingSafeEqual } from "node:crypto";

export const DEFAULT_BRIDGE_HOST = "127.0.0.1";
export const DEFAULT_BRIDGE_PORT = 18923;
export const MIN_BRIDGE_TOKEN_LEN = 32;

const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const HOST_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const ALLOWED_STREAM_DOMAINS = ["youtube.com", "googlevideo.com"] as const;
const INNERTUBE_ENDPOINT_RE = /^[a-z][a-z0-9_]*(?:\/[a-z][a-z0-9_]*)*$/;
const STREAM_PROXY_PATH_RE = /^\/_stream\/[0-9a-f]{32}$/;
const SENSITIVE_HEADER_NAMES = new Set([
  "authorization",
  "cookie",
  "set-cookie",
  "proxy-authorization",
  "x-api-key",
  "x-goog-api-key",
  "x-goog-delegated-session-id",
  "x-goog-pageid",
  "x-goog-visitor-id",
  "x-goog-authuser",
  "x-youtube-identity-token",
]);

const MAX_BEARER_HEADER_LEN = 4096;

export type TokenValidation = { ok: true; token: string } | { ok: false; error: string };

export function validateBridgeToken(raw: unknown): TokenValidation {
  if (typeof raw !== "string" || raw.length === 0) {
    return { ok: false, error: "PREET_BRIDGE_TOKEN is required" };
  }
  if (raw !== raw.trim()) {
    return { ok: false, error: "PREET_BRIDGE_TOKEN must not contain surrounding whitespace" };
  }
  if (CONTROL_CHAR_RE.test(raw) || /\s/.test(raw)) {
    return { ok: false, error: "PREET_BRIDGE_TOKEN must not contain whitespace or control characters" };
  }
  if (raw.length < MIN_BRIDGE_TOKEN_LEN) {
    return { ok: false, error: `PREET_BRIDGE_TOKEN must be at least ${MIN_BRIDGE_TOKEN_LEN} characters` };
  }
  return { ok: true, token: raw };
}

export function parseBridgePort(raw: unknown): { ok: true; port: number } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, port: DEFAULT_BRIDGE_PORT };
  if (typeof raw === "string" && CONTROL_CHAR_RE.test(raw)) {
    return { ok: false, error: "PREET_BRIDGE_PORT must be an integer between 1 and 65535" };
  }
  const text = typeof raw === "number" ? String(raw) : typeof raw === "string" ? raw.trim() : "";
  if (text === "") return { ok: true, port: DEFAULT_BRIDGE_PORT };
  if (!/^\d+$/.test(text)) {
    return { ok: false, error: "PREET_BRIDGE_PORT must be an integer between 1 and 65535" };
  }
  const port = Number(text);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { ok: false, error: "PREET_BRIDGE_PORT must be an integer between 1 and 65535" };
  }
  return { ok: true, port };
}

/** Constant-time comparison over SHA-256 digests so length leaks nothing. */
export function timingSafeEqualString(a: string, b: string): boolean {
  if (typeof a !== "string" || typeof b !== "string" || !a || !b) return false;
  const digestA = createHash("sha256").update(a, "utf8").digest();
  const digestB = createHash("sha256").update(b, "utf8").digest();
  return timingSafeEqual(digestA, digestB);
}

export function extractBearerToken(authorization: string | null | undefined): string | null {
  if (typeof authorization !== "string" || authorization.length > MAX_BEARER_HEADER_LEN) return null;
  if (/[\x00-\x08\x0a-\x1f\x7f]/.test(authorization)) return null;
  const match = /^Bearer[ \t]+(\S+)$/i.exec(authorization.replace(/^ +| +$/g, ""));
  return match ? match[1] : null;
}

/**
 * Allows only loopback http/https origins (any port for local dev). Returns
 * the canonical normalized origin, never the raw input; null means reject.
 * Rejects `Origin: null`, credentials, paths, and malformed values.
 */
export function resolveAllowedOrigin(origin: string | null | undefined): string | null {
  if (typeof origin !== "string" || origin.length === 0 || origin.length > 256) return null;
  if (origin !== origin.trim() || CONTROL_CHAR_RE.test(origin)) return null;
  if (origin.includes("\\") || origin.endsWith("/") || origin.includes("?") || origin.includes("#")) return null;
  if (origin.toLowerCase() === "null") return null;
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.pathname !== "/" || parsed.search || parsed.hash) return null;
  const host = parsed.hostname.toLowerCase();
  if (host !== "127.0.0.1" && host !== "localhost" && host !== "[::1]" && host !== "::1") return null;
  return parsed.origin;
}

export function isAllowedHostHeader(hostHeader: string | null | undefined, port: number): boolean {
  if (typeof hostHeader !== "string") return false;
  if (!Number.isInteger(port) || port < 1 || port > 65535) return false;
  const host = hostHeader.trim().toLowerCase();
  if (!host || CONTROL_CHAR_RE.test(host)) return false;
  const withPort = `:${port}`;
  if (host === `127.0.0.1${withPort}` || host === `localhost${withPort}` || host === `[::1]${withPort}`) return true;
  return host === "127.0.0.1" || host === "localhost" || host === "[::1]";
}

export function isAllowedStreamHostname(hostname: string): boolean {
  if (typeof hostname !== "string" || hostname.length === 0 || hostname.length > 253) return false;
  const host = hostname.toLowerCase();
  if (CONTROL_CHAR_RE.test(host) || /\s/.test(host)) return false;
  // Reject trailing dots, empty labels, IP literals, and non-hostname characters.
  if (host.endsWith(".") || host.startsWith(".") || host.startsWith("[") || host.includes(":")) return false;
  if (/^\d+$/.test(host) || /^\d+(?:\.\d+){3}$/.test(host)) return false;
  const labels = host.split(".");
  if (labels.length < 2 || labels.some((label) => !HOST_LABEL_RE.test(label))) return false;
  return ALLOWED_STREAM_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

export function validateStreamUrl(raw: unknown): { ok: true; url: string } | { ok: false; error: string } {
  if (typeof raw !== "string" || raw.trim().length === 0) {
    return { ok: false, error: "url must be a non-empty string" };
  }
  if (raw.length > 8192) return { ok: false, error: "url is too long" };
  if (CONTROL_CHAR_RE.test(raw)) return { ok: false, error: "url contains invalid control characters" };
  if (/\s/.test(raw)) return { ok: false, error: "url contains whitespace" };
  if (raw.includes("\\")) return { ok: false, error: "url contains invalid backslash characters" };
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return { ok: false, error: "url is malformed" };
  }
  if (parsed.protocol !== "https:") {
    return { ok: false, error: "only https:// stream urls are allowed" };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "embedded credentials in url are not allowed" };
  }
  if (parsed.port !== "") {
    return { ok: false, error: "non-default ports are not allowed in stream urls" };
  }
  if (!isAllowedStreamHostname(parsed.hostname)) {
    return { ok: false, error: "stream host is not allowed (only youtube.com and googlevideo.com over https)" };
  }
  return { ok: true, url: parsed.toString() };
}

export interface RequestGateInput {
  method: string;
  pathname: string;
  origin: string | null;
  authorization: string | null;
  host: string | null;
}

export type RequestGateDecision =
  | { ok: true; allowedOrigin: string | null; publicRoute: boolean }
  | { ok: false; status: 401 | 403; error: string; wwwAuthenticate?: string };

/**
 * Route-aware request gate:
 * 1. Loopback Host header only (DNS-rebinding guard).
 * 2. Any Origin header must be a loopback http/https origin; `null`/cross-origin => 403.
 * 3. OPTIONS preflight, GET /health, and capability-tokenized GET/HEAD /_stream/<32-hex>
 *    (fetched directly by mpv/ffplay without Bearer headers) are allowed; every other
 *    route (including unknown paths) requires a valid Bearer token => 401 otherwise.
 */
export function evaluateRequestGate(
  input: RequestGateInput,
  expectedToken: string,
  port = DEFAULT_BRIDGE_PORT,
): RequestGateDecision {
  if (!isAllowedHostHeader(input.host, port)) {
    return { ok: false, status: 403, error: "forbidden host" };
  }
  let allowedOrigin: string | null = null;
  if (input.origin !== null && input.origin !== undefined) {
    allowedOrigin = resolveAllowedOrigin(input.origin);
    if (allowedOrigin === null) {
      return { ok: false, status: 403, error: "forbidden origin" };
    }
  }
  const method = typeof input.method === "string" ? input.method.toUpperCase() : "";
  const pathname = typeof input.pathname === "string" ? input.pathname : "";
  if (method === "OPTIONS") return { ok: true, allowedOrigin, publicRoute: true };
  if (method === "GET" && pathname === "/health") {
    return { ok: true, allowedOrigin, publicRoute: true };
  }
  if ((method === "GET" || method === "HEAD") && STREAM_PROXY_PATH_RE.test(pathname)) {
    return { ok: true, allowedOrigin, publicRoute: true };
  }
  const token = extractBearerToken(input.authorization);
  if (!token || typeof expectedToken !== "string" || !expectedToken || !timingSafeEqualString(token, expectedToken)) {
    return { ok: false, status: 401, error: "unauthorized", wwwAuthenticate: "Bearer" };
  }
  return { ok: true, allowedOrigin, publicRoute: false };
}

export function buildCorsHeaders(allowedOrigin: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Cache-Control": "no-store",
    Vary: "Origin",
  };
  if (allowedOrigin) headers["Access-Control-Allow-Origin"] = allowedOrigin;
  return headers;
}

export function isHealthyBridgeBody(body: unknown): boolean {
  if (!body || typeof body !== "object" || Array.isArray(body)) return false;
  const rec = body as Record<string, unknown>;
  if (rec.ok !== true) return false;
  if (rec.backend !== "mpv" && rec.backend !== "ffplay") return false;
  if (typeof rec.bridgeEpochId !== "string" || rec.bridgeEpochId.length === 0) return false;
  if (typeof rec.committedQueueRev !== "number" || !Number.isFinite(rec.committedQueueRev)) return false;
  return true;
}

function parseIpv4Part(part: string): number | null {
  if (!part) return null;
  if (/^0x[0-9a-f]+$/i.test(part)) {
    const val = Number.parseInt(part.slice(2), 16);
    return Number.isSafeInteger(val) && val >= 0 ? val : null;
  }
  if (/^0[0-7]+$/.test(part)) {
    const val = Number.parseInt(part, 8);
    return Number.isSafeInteger(val) && val >= 0 ? val : null;
  }
  if (/^(?:0|[1-9]\d*)$/.test(part)) {
    const val = Number.parseInt(part, 10);
    return Number.isSafeInteger(val) && val >= 0 ? val : null;
  }
  return null;
}

/**
 * Parses POSIX inet_aton-style IPv4 literals (1–4 parts; decimal, octal, hex)
 * into 4 octets, or returns null if `raw` is not an IPv4 literal.
 */
function parseIpv4Octets(raw: string): [number, number, number, number] | null {
  const parts = raw.split(".");
  if (parts.length < 1 || parts.length > 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    const parsed = parseIpv4Part(part);
    if (parsed === null) return null;
    nums.push(parsed);
  }
  if (nums.length === 1) {
    const v = nums[0]!;
    if (v > 0xffffffff) return null;
    return [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];
  }
  if (nums.length === 2) {
    if (nums[0]! > 0xff || nums[1]! > 0xffffff) return null;
    return [nums[0]!, (nums[1]! >>> 16) & 0xff, (nums[1]! >>> 8) & 0xff, nums[1]! & 0xff];
  }
  if (nums.length === 3) {
    if (nums[0]! > 0xff || nums[1]! > 0xff || nums[2]! > 0xffff) return null;
    return [nums[0]!, nums[1]!, (nums[2]! >>> 8) & 0xff, nums[2]! & 0xff];
  }
  if (nums.some((n) => n > 0xff)) return null;
  return [nums[0]!, nums[1]!, nums[2]!, nums[3]!];
}

function isPrivateIpv4Octets(octets: readonly [number, number, number, number]): boolean {
  const [a, b] = octets;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a >= 224) return true; // Multicast, reserved, and broadcast (224.0.0.0/4+)
  return false;
}

function expandIpv6Hextets(raw: string): number[] | null {
  const zoneStripped = raw.split("%")[0] ?? "";
  if (!zoneStripped || zoneStripped.includes(":::")) return null;
  const halves = zoneStripped.split("::");
  if (halves.length > 2) return null;

  const parseSide = (side: string): number[] | null => {
    if (!side) return [];
    const tokens = side.split(":");
    const out: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i]!;
      if (tok.includes(".")) {
        if (i !== tokens.length - 1) return null;
        const v4 = parseIpv4Octets(tok);
        if (!v4) return null;
        out.push((v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(tok)) return null;
        out.push(Number.parseInt(tok, 16));
      }
    }
    return out;
  };

  const left = parseSide(halves[0] ?? "");
  if (!left) return null;
  if (halves.length === 1) {
    return left.length === 8 ? left : null;
  }
  const right = parseSide(halves[1] ?? "");
  if (!right) return null;
  const missing = 8 - left.length - right.length;
  if (missing < 1) return null;
  return [...left, ...Array<number>(missing).fill(0), ...right];
}

/**
 * Returns true if the hostname is a loopback, link-local, RFC1918 private,
 * metadata, or single-label/internal address that must be blocked for SSRF.
 */
export function isPrivateOrLoopbackIp(hostname: string): boolean {
  if (typeof hostname !== "string" || hostname.length === 0) return true;
  if (CONTROL_CHAR_RE.test(hostname) || /\s/.test(hostname) || hostname.includes("\\")) return true;
  const raw = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  if (!raw || raw === "localhost" || raw.endsWith(".localhost") || raw.endsWith(".local") || raw.endsWith(".internal")) {
    return true;
  }

  // IPv6 loopback, unspecified, ULA (fc00::/7), link-local (fe80::/10), multicast (ff00::/8),
  // IPv4-compatible (::/96), IPv4-mapped (::ffff:0:0/96), and NAT64 (64:ff9b::/96).
  if (raw.includes(":")) {
    const hextets = expandIpv6Hextets(raw);
    if (!hextets) return true;
    const allZeroPrefix = hextets[0] === 0 && hextets[1] === 0 && hextets[2] === 0 && hextets[3] === 0 && hextets[4] === 0;
    if (allZeroPrefix && hextets[5] === 0 && hextets[6] === 0 && (hextets[7] === 0 || hextets[7] === 1)) return true;
    if ((hextets[0]! & 0xfe00) === 0xfc00) return true; // fc00::/7
    if ((hextets[0]! & 0xffc0) === 0xfe80) return true; // fe80::/10
    if ((hextets[0]! & 0xff00) === 0xff00) return true; // ff00::/8
    // Embedded IPv4 in low 32 bits (::ffff:0:0/96, ::/96, 64:ff9b::/96)
    const isMapped = allZeroPrefix && hextets[5] === 0xffff;
    const isCompat = allZeroPrefix && hextets[5] === 0;
    const isNat64 =
      hextets[0] === 0x0064 &&
      hextets[1] === 0xff9b &&
      hextets[2] === 0 &&
      hextets[3] === 0 &&
      hextets[4] === 0 &&
      hextets[5] === 0;
    if (isMapped || isCompat || isNat64) {
      return isPrivateIpv4Octets([
        (hextets[6]! >>> 8) & 0xff,
        hextets[6]! & 0xff,
        (hextets[7]! >>> 8) & 0xff,
        hextets[7]! & 0xff,
      ]);
    }
    return false;
  }

  // Numeric integer / hex / octal / shorthand dotted IPv4 forms (e.g. 2130706433, 0x7f000001, 0177.0.0.1, 127.1)
  if (/^(?:\d+|0x[0-9a-f]+)$/.test(raw)) return true;
  const octets = parseIpv4Octets(raw);
  if (octets) return isPrivateIpv4Octets(octets);
  return false;
}

export function isBlockedSsrfHost(hostname: string): boolean {
  if (isPrivateOrLoopbackIp(hostname)) return true;
  return !isAllowedStreamHostname(hostname);
}

export function validateInnertubeEndpoint(endpoint: unknown): { ok: true; endpoint: string } | { ok: false; error: string } {
  if (typeof endpoint !== "string" || endpoint.length === 0 || endpoint.length > 128) {
    return { ok: false, error: "endpoint must be a non-empty string" };
  }
  if (CONTROL_CHAR_RE.test(endpoint) || /\s/.test(endpoint)) {
    return { ok: false, error: "endpoint contains invalid characters" };
  }
  if (endpoint.includes("..") || endpoint.includes("?") || endpoint.includes("#") || endpoint.includes("%") || endpoint.includes("\\")) {
    return { ok: false, error: "endpoint contains disallowed path syntax" };
  }
  if (!INNERTUBE_ENDPOINT_RE.test(endpoint)) {
    return { ok: false, error: "endpoint format is invalid" };
  }
  return { ok: true, endpoint };
}

/** Redacts sensitive auth/cookie headers so logs and diagnostics never leak secrets. */
export function redactSensitiveHeaders(headers: Record<string, string> | Headers): Record<string, string> {
  const out: Record<string, string> = {};
  const entries = headers instanceof Headers ? Array.from(headers.entries()) : Object.entries(headers);
  for (const [k, v] of entries) {
    out[k] = SENSITIVE_HEADER_NAMES.has(k.toLowerCase()) ? "[redacted]" : String(v);
  }
  return out;
}
