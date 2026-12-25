// Local auth bridge client (127.0.0.1:18923) for Preet desktop/NSH runtime.
// Zero node:* imports; compatible with both NSH QuickJS and Bun.
// Zero raw hex literals, zero secrets in returned errors or sanitized state.

const AUTH_BRIDGE_URL = "http://127.0.0.1:18923";
const AUTH_BRIDGE_TIMEOUT_MS = 10_000;
const AUTH_STATUS_TIMEOUT_MS = 5_000;

export type AuthHealth = "ok" | "expired" | "anonymous";
export type AuthMode = "authenticated" | "anonymous";
export type CookieImportKind = "netscape_file" | "raw_cookie" | "json";
export type AuthErrorCode = "malformed" | "expired" | "missing_cookies" | "network" | "offline";

export interface ChannelSummary {
  name: string;
  handle?: string;
  avatarUrl?: string;
  dataSyncId: string;
  active: boolean;
}

export interface SanitizedAuthStatus {
  mode: AuthMode;
  health: AuthHealth;
  accountName?: string;
  handle?: string;
  avatarUrl?: string;
  lastVerifiedMs?: number;
  channels: ChannelSummary[];
}

export type AuthActionResult =
  | { ok: true; status: SanitizedAuthStatus }
  | { ok: false; error: string; code?: AuthErrorCode };

const VALID_IMPORT_KINDS: Readonly<Record<string, CookieImportKind>> = {
  netscape_file: "netscape_file",
  raw_cookie: "raw_cookie",
  json: "json",
};

const VALID_MODES: Readonly<Record<string, AuthMode>> = {
  authenticated: "authenticated",
  anonymous: "anonymous",
};

const VALID_HEALTHS: Readonly<Record<string, AuthHealth>> = {
  ok: "ok",
  expired: "expired",
  anonymous: "anonymous",
};

const VALID_ERROR_CODES: Readonly<Record<string, AuthErrorCode>> = {
  malformed: "malformed",
  expired: "expired",
  missing_cookies: "missing_cookies",
  network: "network",
  offline: "offline",
};

const SECRET_KEY_PATTERN =
  "sapisidhash|__secure-[0-9a-z_-]*|sapisid|apisid|hsid|ssid|sidcc|sid|login_info|cookie|po_?token|pot|access_token|auth_token|refresh_token|id_token|token|authorization|api_?key|apikey|client_secret|secret|lsig|signature|sig|key";

const SECRET_KV_RE = new RegExp(
  `\\b(${SECRET_KEY_PATTERN})["']?\\s*[:=]\\s*(?:(?:bearer|basic)\\s+)?(?:"[^"]*"|'[^']*'|\\[redacted\\]|[^\\s,;\\]}]+)`,
  "gi"
);

const SENSITIVE_AVATAR_URL_RE =
  /(?:sapisid|cookie|po_?token|pot|token|api_?key|apikey|client_secret|sig=|lsig=|signature=|key=)/i;
const ALLOWED_URL_RE = /^https?:\/\/[^\s"'<>]+$/i;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function stripControlChars(value: string): string {
  let out = "";
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code >= 0x20 && code !== 0x7f) {
      out += value[i];
    }
  }
  return out;
}

function sanitizeText(value: unknown, maxLen = 256): string | undefined {
  if (typeof value !== "string") return undefined;
  const cleaned = stripControlChars(value).trim();
  if (!cleaned) return undefined;
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
}

function sanitizeAvatarUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = stripControlChars(value).trim();
  if (!trimmed || !ALLOWED_URL_RE.test(trimmed)) return undefined;
  if (SENSITIVE_AVATAR_URL_RE.test(trimmed)) return undefined;
  return trimmed;
}

function sanitizeChannel(value: unknown): ChannelSummary | null {
  const rec = asRecord(value);
  if (!rec) return null;

  const name = sanitizeText(rec.name, 160);
  const dataSyncId = sanitizeText(rec.dataSyncId, 256);
  if (!name || !dataSyncId) return null;

  const handle = sanitizeText(rec.handle, 128);
  const avatarUrl = sanitizeAvatarUrl(rec.avatarUrl);

  return {
    name,
    dataSyncId,
    active: Boolean(rec.active),
    ...(handle ? { handle } : {}),
    ...(avatarUrl ? { avatarUrl } : {}),
  };
}

function sanitizeAuthStatus(value: unknown): SanitizedAuthStatus | null {
  const rec = asRecord(value);
  if (!rec) return null;

  const mode = typeof rec.mode === "string" ? VALID_MODES[rec.mode] : undefined;
  const health = typeof rec.health === "string" ? VALID_HEALTHS[rec.health] : undefined;
  if (!mode || !health) return null;

  const accountName = sanitizeText(rec.accountName, 160);
  const handle = sanitizeText(rec.handle, 128);
  const avatarUrl = sanitizeAvatarUrl(rec.avatarUrl);
  const lastVerifiedMs =
    typeof rec.lastVerifiedMs === "number" && Number.isFinite(rec.lastVerifiedMs) && rec.lastVerifiedMs >= 0
      ? Math.round(rec.lastVerifiedMs)
      : undefined;

  const channels: ChannelSummary[] = [];
  if (Array.isArray(rec.channels)) {
    for (let i = 0; i < rec.channels.length; i++) {
      const ch = sanitizeChannel(rec.channels[i]);
      if (ch) channels.push(ch);
    }
  }

  return {
    mode,
    health,
    ...(accountName ? { accountName } : {}),
    ...(handle ? { handle } : {}),
    ...(avatarUrl ? { avatarUrl } : {}),
    ...(lastVerifiedMs !== undefined ? { lastVerifiedMs } : {}),
    channels,
  };
}

function sanitizeErrorCode(value: unknown): AuthErrorCode | undefined {
  return typeof value === "string" ? VALID_ERROR_CODES[value] : undefined;
}

function inferErrorCode(httpStatus: number, message: string): AuthErrorCode {
  if (httpStatus === 401 || httpStatus === 403) return "expired";
  if (httpStatus === 400 || httpStatus === 422) return "malformed";
  if (/expired/i.test(message)) return "expired";
  if (/missing.?cookie|no.?cookie/i.test(message)) return "missing_cookies";
  if (/malformed|invalid|parse/i.test(message)) return "malformed";
  return "network";
}

function scrubPayloadFromError(message: string, payload?: string): string {
  if (!payload) return message;
  const trimmed = payload.trim();
  if (!trimmed) return message;
  let out = message.split(trimmed).join("[redacted]");
  const lines = trimmed.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line.length >= 6) {
      out = out.split(line).join("[redacted]");
    }
  }
  return out;
}

/**
 * Redacts URLs, cookies, SAPISID, SAPISIDHASH, tokens, and quotes from error strings.
 * Idempotent: redactClientAuthError(redactClientAuthError(s)) === redactClientAuthError(s).
 */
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

type BridgeJsonResult =
  | { kind: "offline" }
  | { kind: "malformed" }
  | { kind: "ok"; res: Response; raw: unknown };

async function fetchBridgeJson(
  path: string,
  init: RequestInit,
  timeoutMs = AUTH_BRIDGE_TIMEOUT_MS
): Promise<BridgeJsonResult> {
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const timer =
    controller !== null
      ? setTimeout(() => {
          controller.abort();
        }, timeoutMs)
      : null;

  try {
    const requestInit: RequestInit = controller ? { ...init, signal: controller.signal } : init;
    const res = await fetch(`${AUTH_BRIDGE_URL}${path}`, requestInit);
    let raw: unknown;
    try {
      raw = await res.json();
    } catch {
      if (controller?.signal.aborted) {
        return { kind: "offline" };
      }
      return { kind: "malformed" };
    }
    return { kind: "ok", res, raw };
  } catch {
    return { kind: "offline" };
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
  }
}

function parseActionResponse(
  result: BridgeJsonResult,
  fallbackError: string,
  sensitivePayload?: string
): AuthActionResult {
  if (result.kind === "offline") {
    return { ok: false, error: "Auth bridge offline", code: "offline" };
  }
  if (result.kind === "malformed") {
    return { ok: false, error: "Malformed auth bridge response", code: "malformed" };
  }

  const { res, raw } = result;
  const rec = asRecord(raw);
  if (!rec) {
    return { ok: false, error: "Malformed auth bridge response", code: "malformed" };
  }

  if (!res.ok || rec.ok === false) {
    const rawMsg =
      typeof rec.error === "string" && rec.error.trim()
        ? rec.error.trim()
        : fallbackError || `Auth bridge error (HTTP ${res.status})`;
    const scrubbed = scrubPayloadFromError(rawMsg, sensitivePayload);
    const error = redactClientAuthError(scrubbed) || fallbackError;
    const code = sanitizeErrorCode(rec.code) ?? inferErrorCode(res.status, error);
    return { ok: false, error, code };
  }

  const statusCandidate = rec.status !== undefined ? rec.status : rec;
  const status = sanitizeAuthStatus(statusCandidate);
  if (!status) {
    return { ok: false, error: "Malformed auth bridge response", code: "malformed" };
  }

  return { ok: true, status };
}

export async function fetchAuthStatus(): Promise<SanitizedAuthStatus | null> {
  const result = await fetchBridgeJson("/auth/status", { method: "GET" }, AUTH_STATUS_TIMEOUT_MS);
  if (result.kind !== "ok" || !result.res.ok) return null;

  const rec = asRecord(result.raw);
  if (!rec) return null;

  const statusCandidate = rec.status !== undefined ? rec.status : rec;
  return sanitizeAuthStatus(statusCandidate);
}

export async function importAuthCookies(
  kind: CookieImportKind,
  payload: string
): Promise<AuthActionResult> {
  const validKind = typeof kind === "string" ? VALID_IMPORT_KINDS[kind] : undefined;
  if (!validKind) {
    return { ok: false, error: "Invalid cookie import kind", code: "malformed" };
  }

  let localPayload = typeof payload === "string" ? payload : "";
  if (!localPayload.trim()) {
    return { ok: false, error: "Cookie payload is empty", code: "missing_cookies" };
  }

  const fetched = await fetchBridgeJson("/auth/import", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: validKind, payload: localPayload }),
  });

  const result = parseActionResponse(fetched, "Cookie import failed", localPayload);
  localPayload = "";
  return result;
}

export async function refreshAuthSession(): Promise<AuthActionResult> {
  const fetched = await fetchBridgeJson("/auth/refresh", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  return parseActionResponse(fetched, "Auth refresh failed");
}

export async function switchAuthChannel(dataSyncId: string): Promise<AuthActionResult> {
  const cleanId = typeof dataSyncId === "string" ? dataSyncId.trim() : "";
  if (!cleanId) {
    return { ok: false, error: "Missing channel identifier", code: "malformed" };
  }

  const fetched = await fetchBridgeJson("/auth/switch-channel", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ dataSyncId: cleanId }),
  });
  return parseActionResponse(fetched, "Channel switch failed");
}

export async function signOutAuth(): Promise<AuthActionResult> {
  const fetched = await fetchBridgeJson("/auth/signout", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  return parseActionResponse(fetched, "Sign out failed");
}
