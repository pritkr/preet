export type AccountViewState =
  | "anonymous"
  | "verifying"
  | "valid"
  | "expiring"
  | "expired";

export type SignInMethod = "browser" | "import" | "device_code";

export type CookieInputKind = "netscape_file" | "raw_cookie" | "json" | "browser_cookies";

export type CookieValidationCode =
  | "empty"
  | "oversized"
  | "unrecognized_format"
  | "malformed_json"
  | "missing_auth_cookies";

export interface CookieValidationResult {
  readonly ok: boolean;
  readonly kind: CookieInputKind | null;
  readonly code?: CookieValidationCode;
  readonly message?: string;
}

export const MAX_COOKIE_PAYLOAD_LEN = 256_000;

export type DeviceCodePhase =
  | "idle"
  | "requesting"
  | "awaiting_user"
  | "polling"
  | "authorized"
  | "expired"
  | "denied"
  | "error";

export interface DeviceCodeState {
  phase: DeviceCodePhase;
  deviceCode: string | null;
  userCode: string | null;
  verificationUrl: string | null;
  expiresAtMs: number | null;
  intervalSec: number;
  errorMessage: string | null;
}

export interface PersonalizedAuthSummary {
  authenticated: boolean;
  authMode: "authenticated" | "anonymous";
  authMethod?: SignInMethod;
  onBehalfOfUser?: string;
  pageId?: string;
  region: string;
  language: string;
  scopes: readonly string[];
  health: "ok" | "expired" | "anonymous";
  accountName?: string;
  handle?: string;
  avatarUrl?: string;
  lastVerifiedMs?: number;
}

export const PERSONALIZATION_SCOPES = [
  "home",
  "library",
  "likes",
  "playlists",
  "history",
  "subscriptions",
  "mixes",
] as const;

export type ImportErrorKind =
  | "malformed"
  | "expired"
  | "missing_cookies"
  | "network"
  | "offline"
  | "none";

export interface AccountChannel {
  name: string;
  handle?: string;
  avatarUrl?: string;
  dataSyncId: string;
  active: boolean;
}

export interface AccountSnapshot {
  mode: "authenticated" | "anonymous";
  health: "ok" | "expired" | "anonymous";
  accountName?: string;
  handle?: string;
  avatarUrl?: string;
  lastVerifiedMs?: number;
  channels: AccountChannel[];
  pendingChannelId: string | null;
  busy: boolean;
  errorKind: ImportErrorKind;
  errorMessage: string | null;
}

export interface AccountStatusInput {
  mode?: "authenticated" | "anonymous";
  health?: "ok" | "expired" | "anonymous";
  accountName?: string;
  handle?: string;
  avatarUrl?: string;
  lastVerifiedMs?: number;
  channels?: readonly AccountChannel[];
}

export const EXPIRING_AFTER_MS = 14 * 24 * 60 * 60 * 1000;

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const MAX_DISPLAY_HANDLE_LEN = 64;
const MAX_SAFE_MESSAGE_LEN = 160;

const HANDLE_SECRET_PATTERN =
  /(?:sapisid(?:hash)?|__secure-\w*|login_info|po_token|\b(?:hsid|ssid|apisid|sid)\s*=|authorization\s*:|set-cookie\s*:|cookie\s*:|bearer\s+\S+|https?:\/\/)/i;

const SECRET_PATTERN =
  /(?:sapisid(?:hash)?|__secure-\w*|login_info|po_token|\b(?:hsid|ssid|apisid|sid)\s*=|authorization\s*:|set-cookie\s*:|cookie\s*:|bearer\s+\S+|https?:\/\/|[a-z0-9_+/=-]{32,})/i;

const CONTROL_CHAR_PATTERN = /[\u0000-\u001F\u007F\u202A-\u202E\u2066-\u2069]/g;

const IMPORT_ERROR_MESSAGES: Record<ImportErrorKind, string> = {
  malformed:
    "That cookie file couldn't be read. Export a Netscape cookies.txt or JSON file and try again.",
  expired:
    "That session has expired. Sign in again to refresh your YouTube Music access.",
  missing_cookies:
    "Required YouTube sign-in cookies weren't found in that file. Make sure you're signed in when exporting.",
  network:
    "Couldn't reach YouTube to verify your account. Check your connection and try again.",
  offline:
    "You appear to be offline. Reconnect and try verifying your account again.",
  none: "",
};

const DEFAULT_CHANNEL_SWITCH_ERROR =
  "Couldn't switch channel. Your previous channel is still active.";

function cloneChannels(channels: readonly AccountChannel[]): AccountChannel[] {
  return channels.map((channel) => ({ ...channel }));
}

function sanitizeOptionalString(value: string | undefined): string | undefined {
  if (typeof value !== "string") return undefined;
  const cleaned = value.replace(CONTROL_CHAR_PATTERN, "").trim();
  return cleaned.length > 0 ? cleaned : undefined;
}

function hasSensitiveMaterial(text: string): boolean {
  return SECRET_PATTERN.test(text);
}

export function sanitizeSafeMessage(
  message: string | undefined,
  fallback: string,
): string {
  if (typeof message !== "string") return fallback;
  const cleaned = message.replace(CONTROL_CHAR_PATTERN, " ").trim();
  if (
    cleaned.length === 0 ||
    cleaned.length > MAX_SAFE_MESSAGE_LEN ||
    hasSensitiveMaterial(cleaned)
  ) {
    return fallback;
  }
  return cleaned;
}

export function initialAccountSnapshot(): AccountSnapshot {
  return {
    mode: "anonymous",
    health: "anonymous",
    channels: [],
    pendingChannelId: null,
    busy: false,
    errorKind: "none",
    errorMessage: null,
  };
}

export function deriveAccountViewState(
  snapshot: AccountSnapshot,
  nowMs?: number,
): AccountViewState {
  if (snapshot.busy) return "verifying";
  if (snapshot.mode === "anonymous" || snapshot.health === "anonymous") {
    return "anonymous";
  }
  if (snapshot.health === "expired") return "expired";
  if (
    nowMs !== undefined &&
    Number.isFinite(nowMs) &&
    snapshot.lastVerifiedMs !== undefined &&
    Number.isFinite(snapshot.lastVerifiedMs) &&
    nowMs - snapshot.lastVerifiedMs >= EXPIRING_AFTER_MS
  ) {
    return "expiring";
  }
  return "valid";
}

export function canSubmitAction(snapshot: AccountSnapshot): boolean {
  return !snapshot.busy && snapshot.pendingChannelId === null;
}

export function beginImportVerification(
  snapshot: AccountSnapshot,
): AccountSnapshot {
  return {
    ...snapshot,
    channels: cloneChannels(snapshot.channels),
    busy: true,
    errorKind: "none",
    errorMessage: null,
  };
}

export function applyImportSuccess(
  _snapshot: AccountSnapshot,
  status: AccountStatusInput,
): AccountSnapshot {
  const mode = status.mode ?? "authenticated";
  const health = status.health ?? (mode === "anonymous" ? "anonymous" : "ok");

  if (mode === "anonymous" || health === "anonymous") {
    return initialAccountSnapshot();
  }

  return {
    mode,
    health,
    accountName: sanitizeOptionalString(status.accountName),
    handle: sanitizeOptionalString(status.handle),
    avatarUrl: sanitizeOptionalString(status.avatarUrl),
    lastVerifiedMs:
      status.lastVerifiedMs !== undefined && Number.isFinite(status.lastVerifiedMs)
        ? status.lastVerifiedMs
        : undefined,
    channels: status.channels ? cloneChannels(status.channels) : [],
    pendingChannelId: null,
    busy: false,
    errorKind: "none",
    errorMessage: null,
  };
}

export function applyImportFailure(
  snapshot: AccountSnapshot,
  kind: ImportErrorKind,
  message?: string,
): AccountSnapshot {
  const errorMessage =
    kind === "none" ? null : formatImportErrorMessage(kind, message);

  return {
    ...snapshot,
    channels: cloneChannels(snapshot.channels),
    busy: false,
    errorKind: kind,
    errorMessage,
  };
}

export function beginChannelSwitch(
  snapshot: AccountSnapshot,
  dataSyncId: string,
): AccountSnapshot {
  if (!canSubmitAction(snapshot)) return snapshot;

  const targetId = dataSyncId.trim();
  if (targetId.length === 0) return snapshot;

  const target = snapshot.channels.find(
    (channel) => channel.dataSyncId === targetId,
  );
  if (!target || target.active) return snapshot;

  return {
    ...snapshot,
    channels: cloneChannels(snapshot.channels),
    pendingChannelId: targetId,
    errorKind: "none",
    errorMessage: null,
  };
}

export function applyChannelSwitchSuccess(
  snapshot: AccountSnapshot,
  status: AccountStatusInput,
): AccountSnapshot {
  const mode = status.mode ?? snapshot.mode;
  const health = status.health ?? snapshot.health;

  if (mode === "anonymous" || health === "anonymous") {
    return initialAccountSnapshot();
  }

  const nextChannels = status.channels
    ? cloneChannels(status.channels)
    : snapshot.channels.map((channel) => ({
        ...channel,
        active:
          snapshot.pendingChannelId !== null
            ? channel.dataSyncId === snapshot.pendingChannelId
            : channel.active,
      }));

  return {
    mode,
    health,
    accountName:
      status.accountName !== undefined
        ? sanitizeOptionalString(status.accountName)
        : snapshot.accountName,
    handle:
      status.handle !== undefined
        ? sanitizeOptionalString(status.handle)
        : snapshot.handle,
    avatarUrl:
      status.avatarUrl !== undefined
        ? sanitizeOptionalString(status.avatarUrl)
        : snapshot.avatarUrl,
    lastVerifiedMs:
      status.lastVerifiedMs !== undefined && Number.isFinite(status.lastVerifiedMs)
        ? status.lastVerifiedMs
        : snapshot.lastVerifiedMs,
    channels: nextChannels,
    pendingChannelId: null,
    busy: false,
    errorKind: "none",
    errorMessage: null,
  };
}

export function applyChannelSwitchFailure(
  snapshot: AccountSnapshot,
  message?: string,
): AccountSnapshot {
  return {
    ...snapshot,
    channels: cloneChannels(snapshot.channels),
    pendingChannelId: null,
    busy: false,
    errorKind: "network",
    errorMessage: sanitizeSafeMessage(message, DEFAULT_CHANNEL_SWITCH_ERROR),
  };
}

export function applySignOut(): AccountSnapshot {
  return initialAccountSnapshot();
}

export function formatLastVerified(
  lastVerifiedMs: number | undefined,
  nowMs?: number,
): string {
  if (
    lastVerifiedMs === undefined ||
    !Number.isFinite(lastVerifiedMs) ||
    lastVerifiedMs <= 0
  ) {
    return "Never";
  }

  const now = nowMs ?? Date.now();
  const elapsedMs = Math.max(0, now - lastVerifiedMs);

  if (elapsedMs < MINUTE_MS) return "Just now";
  if (elapsedMs < HOUR_MS) return `${Math.floor(elapsedMs / MINUTE_MS)}m ago`;
  if (elapsedMs < DAY_MS) return `${Math.floor(elapsedMs / HOUR_MS)}h ago`;
  return `${Math.floor(elapsedMs / DAY_MS)}d ago`;
}

export function formatImportErrorMessage(
  kind: ImportErrorKind,
  fallback?: string,
): string {
  if (kind === "none") return "";
  const curated = IMPORT_ERROR_MESSAGES[kind];
  if (curated) return curated;
  return sanitizeSafeMessage(
    fallback,
    "Couldn't verify your account. Please try again.",
  );
}

export function sanitizeDisplayHandle(handle?: string): string {
  if (typeof handle !== "string") return "";
  const cleaned = handle.replace(CONTROL_CHAR_PATTERN, "").trim();
  if (cleaned.length === 0) return "";
  if (/[=;]/.test(cleaned) || HANDLE_SECRET_PATTERN.test(cleaned)) return "";

  const normalized = cleaned.replace(/^@+/, "").trim();
  if (normalized.length === 0) return "";

  const withAt = `@${normalized}`;
  return withAt.length > MAX_DISPLAY_HANDLE_LEN
    ? withAt.slice(0, MAX_DISPLAY_HANDLE_LEN)
    : withAt;
}


export function initialDeviceCodeState(): DeviceCodeState {
  return {
    phase: "idle",
    deviceCode: null,
    userCode: null,
    verificationUrl: null,
    expiresAtMs: null,
    intervalSec: 5,
    errorMessage: null,
  };
}

export function detectCookiePayloadKind(input: string): CookieInputKind | null {
  const trimmed = typeof input === "string" ? input.trim() : "";
  if (!trimmed) return null;
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    return "json";
  }
  if (
    trimmed.startsWith("# Netscape HTTP Cookie File") ||
    trimmed.startsWith("#HttpOnly_") ||
    /^[a-z0-9.-]+\t(?:TRUE|FALSE)\t\//im.test(trimmed)
  ) {
    return "netscape_file";
  }
  if (/^(?:cookie\s*:\s*)?[a-z0-9_.-]+=[^;\r\n]+/i.test(trimmed)) {
    return "raw_cookie";
  }
  return null;
}

export function maskSecretForPreview(input: string): string {
  const trimmed = typeof input === "string" ? input.trim() : "";
  if (!trimmed) return "";
  const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0).length;
  const bytes = trimmed.length;
  const kind = detectCookiePayloadKind(trimmed);
  const label =
    kind === "netscape_file"
      ? "Netscape cookies.txt"
      : kind === "json"
        ? "JSON cookies"
        : kind === "raw_cookie"
          ? "Cookie header"
          : "Credential payload";
  return `${label} · ${bytes} chars · ${lines} line${lines === 1 ? "" : "s"} (masked)`;
}

export function formatDeviceCodeExpiry(expiresAtMs: number | null, nowMs?: number): string {
  if (expiresAtMs === null || !Number.isFinite(expiresAtMs)) return "";
  const remainingSec = Math.max(0, Math.floor((expiresAtMs - (nowMs ?? Date.now())) / 1000));
  if (remainingSec <= 0) return "Expired";
  const mins = Math.floor(remainingSec / 60);
  const secs = remainingSec % 60;
  return `${mins}:${secs < 10 ? "0" : ""}${secs}`;
}

export function derivePersonalizedAuthContext(
  snapshot: AccountSnapshot,
  options?: { region?: string; language?: string; authMethod?: SignInMethod },
): PersonalizedAuthSummary {
  const authenticated = snapshot.mode === "authenticated" && snapshot.health === "ok";
  const activeChannel = snapshot.channels.find((c) => c.active);
  const region = (options?.region ?? "US").trim().toUpperCase() || "US";
  const language = (options?.language ?? "en").trim().toLowerCase() || "en";
  return {
    authenticated,
    authMode: authenticated ? "authenticated" : "anonymous",
    ...(authenticated && options?.authMethod ? { authMethod: options.authMethod } : {}),
    ...(authenticated && activeChannel ? { onBehalfOfUser: activeChannel.dataSyncId, pageId: activeChannel.dataSyncId } : {}),
    region,
    language,
    scopes: authenticated ? [...PERSONALIZATION_SCOPES] : [],
    health: authenticated ? "ok" : snapshot.health === "expired" ? "expired" : "anonymous",
    ...(snapshot.accountName ? { accountName: snapshot.accountName } : {}),
    ...(snapshot.handle ? { handle: snapshot.handle } : {}),
    ...(snapshot.avatarUrl ? { avatarUrl: snapshot.avatarUrl } : {}),
    ...(snapshot.lastVerifiedMs !== undefined ? { lastVerifiedMs: snapshot.lastVerifiedMs } : {}),
  };
}

const REQUIRED_AUTH_COOKIE_NAMES = new Set([
  "sapisid",
  "__secure-1papisid",
  "__secure-3papisid",
  "sid",
  "__secure-1psid",
  "__secure-3psid",
]);

const DEFAULT_AUTH_ERROR_FALLBACK =
  "Something went wrong while verifying your account. Please try again.";

export function validateCookiePayload(input: string): CookieValidationResult {
  if (typeof input !== "string") {
    return {
      ok: false,
      kind: null,
      code: "empty",
      message: "Paste your YouTube Music cookies before verifying.",
    };
  }
  if (input.length > MAX_COOKIE_PAYLOAD_LEN) {
    return {
      ok: false,
      kind: null,
      code: "oversized",
      message: "That paste is too large. Export only cookies for youtube.com and try again.",
    };
  }
  const trimmed = input.trim();
  if (!trimmed) {
    return {
      ok: false,
      kind: null,
      code: "empty",
      message: "Paste your YouTube Music cookies before verifying.",
    };
  }
  const kind = detectCookiePayloadKind(trimmed);
  if (!kind) {
    return {
      ok: false,
      kind: null,
      code: "unrecognized_format",
      message: "Paste a Cookie header, Netscape cookies.txt file, or browser JSON export.",
    };
  }

  let hasAuthCookie = false;
  if (kind === "json") {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return {
        ok: false,
        kind,
        code: "malformed_json",
        message: "That JSON cookie export couldn't be parsed. Re-export it and try again.",
      };
    }
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return {
        ok: false,
        kind,
        code: "malformed_json",
        message: "Expected a non-empty JSON array of cookies from your browser.",
      };
    }
    hasAuthCookie = parsed.some((item) => {
      if (!item || typeof item !== "object") return false;
      const name = (item as { name?: unknown }).name;
      return typeof name === "string" && REQUIRED_AUTH_COOKIE_NAMES.has(name.trim().toLowerCase());
    });
  } else if (kind === "netscape_file") {
    const lines = trimmed.split(/\r?\n/);
    hasAuthCookie = lines.some((line) => {
      const clean = line.trim();
      if (!clean || (clean.startsWith("#") && !clean.startsWith("#HttpOnly_"))) return false;
      const cols = clean.split("\t");
      const name = cols.length >= 7 ? cols[5] : undefined;
      return typeof name === "string" && REQUIRED_AUTH_COOKIE_NAMES.has(name.trim().toLowerCase());
    });
  } else {
    const header = trimmed.replace(/^cookie\s*:\s*/i, "");
    hasAuthCookie = header.split(";").some((pair) => {
      const eqIdx = pair.indexOf("=");
      if (eqIdx <= 0) return false;
      const name = pair.slice(0, eqIdx).trim().toLowerCase();
      return REQUIRED_AUTH_COOKIE_NAMES.has(name);
    });
  }

  if (!hasAuthCookie) {
    return {
      ok: false,
      kind,
      code: "missing_auth_cookies",
      message: "Required YouTube sign-in cookies (SAPISID or __Secure-3PAPISID) weren't found.",
    };
  }
  return { ok: true, kind };
}

export function humanizeAuthError(raw?: string | null, fallback?: string): string {
  const safeFallback = sanitizeSafeMessage(fallback, DEFAULT_AUTH_ERROR_FALLBACK);
  if (typeof raw !== "string") return safeFallback;
  const cleaned = raw.replace(CONTROL_CHAR_PATTERN, " ").trim();
  if (!cleaned) return safeFallback;

  if (/\b(?:offline|no internet|enotfound|econnrefused|networkerror)\b/i.test(cleaned)) {
    return "You appear to be offline. Check your connection and try again.";
  }
  if (/\b(?:timeout|timed out|etimedout|aborted)\b/i.test(cleaned)) {
    return "Verification timed out. Check your connection and try again.";
  }
  if (/\b(?:429|rate[- ]?limit|too many requests)\b/i.test(cleaned)) {
    return "Too many attempts right now. Wait a moment and try again.";
  }
  if (/\b(?:401|403|unauthorized|forbidden|expired|invalid_grant)\b/i.test(cleaned)) {
    return "Your session has expired or was declined. Sign in again to continue.";
  }
  if (/\bcancel(?:led|ed)?\b/i.test(cleaned)) {
    return "Sign-in was canceled before it finished.";
  }
  if (/\b(?:missing[_ ]?cookies?|sapisid)\b/i.test(cleaned)) {
    return "Required YouTube sign-in cookies weren't found. Export cookies while signed in.";
  }
  if (/\b(?:malformed|invalid json|unexpected token|json\.parse)\b/i.test(cleaned)) {
    return "That cookie export couldn't be read. Try exporting as Netscape cookies.txt or JSON again.";
  }

  if (
    /\n\s*at\s+/.test(raw) ||
    /\b(?:TypeError|ReferenceError|SyntaxError|RangeError|Error):/i.test(cleaned) ||
    cleaned.startsWith("{") ||
    cleaned.startsWith("[")
  ) {
    return safeFallback;
  }

  return sanitizeSafeMessage(cleaned, safeFallback);
}

export function getInitials(name?: string | null, handle?: string | null): string {
  const pick = (value: string | null | undefined): string =>
    typeof value === "string" ? value.replace(CONTROL_CHAR_PATTERN, "").trim() : "";

  const source = pick(name) || pick(handle).replace(/^@+/, "");
  if (!source) return "?";
  const parts = source.split(/[\s._-]+/).filter((p) => p.length > 0);
  if (parts.length >= 2) {
    const first = Array.from(parts[0] ?? "")[0] ?? "";
    const last = Array.from(parts[parts.length - 1] ?? "")[0] ?? "";
    const combined = `${first}${last}`.toUpperCase();
    return combined || "?";
  }
  const chars = Array.from(parts[0] ?? source);
  return chars.slice(0, 2).join("").toUpperCase() || "?";
}

export function formatAuthMethodLabel(method?: SignInMethod): string {
  switch (method) {
    case "browser":
      return "Browser";
    case "import":
      return "Cookies";
    case "device_code":
      return "Device Code";
    default:
      return "";
  }
}

// ---------------------------------------------------------------------------
// Embedded WebView Google -> YouTube Music Auth State Machine & Cookie Guard
// ---------------------------------------------------------------------------

export const GOOGLE_YTM_SIGN_IN_URL =
  "https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fmusic.youtube.com%2F";

export const YTM_ORIGIN = "https://music.youtube.com";

/**
 * Exact allowlist matching `capabilities.webview.hosts` in `nsh.json`.
 * Covers Google login, 2FA/passkey/account-chooser, consent walls, and YouTube Music.
 */
export const EMBEDDED_AUTH_ALLOWED_HOSTS: readonly string[] = [
  "accounts.google.com",
  "accounts.youtube.com",
  "consent.google.com",
  "consent.youtube.com",
  "myaccount.google.com",
  "gds.google.com",
  "music.youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "www.google.com",
];

/**
 * Non-HttpOnly cookies required to compute `Authorization: SAPISIDHASH ...`.
 * Google intentionally leaves these readable via `document.cookie` on `music.youtube.com`.
 */
export const SAPISID_COOKIE_NAMES: readonly string[] = [
  "SAPISID",
  "__Secure-1PAPISID",
  "__Secure-3PAPISID",
];

/**
 * Session cookies that Google marks `HttpOnly`.
 * Standard `document.cookie` CANNOT read these in `nsh 0.12.0`; a native cookie-store
 * bridge (`WKHTTPCookieStore.getAllCookies` on macOS/iOS or `CookieManager.getCookie`
 * on Android) or manual cookie import is required to capture them.
 */
export const HTTP_ONLY_SESSION_COOKIE_NAMES: readonly string[] = [
  "SID",
  "__Secure-1PSID",
  "__Secure-3PSID",
  "HSID",
  "SSID",
  "LOGIN_INFO",
];

const ALL_AUTH_COOKIE_ALLOWLIST = new Set([
  ...SAPISID_COOKIE_NAMES.map((n) => n.toLowerCase()),
  ...HTTP_ONLY_SESSION_COOKIE_NAMES.map((n) => n.toLowerCase()),
  "apisid",
  "sidcc",
  "__secure-1psidcc",
  "__secure-3psidcc",
  "__secure-1psidts",
  "__secure-3psidts",
]);

const ALLOWED_HOST_SET = new Set(EMBEDDED_AUTH_ALLOWED_HOSTS.map((h) => h.toLowerCase()));

// Strict regional Google ccTLD patterns (e.g. accounts.google.co.in, accounts.google.de,
// consent.google.co.uk, www.google.com.br). Never matches spoofed domains like
// accounts.google.co.in.evil.com or evil.accounts.google.com.
const REGIONAL_GOOGLE_ACCOUNTS_RE = /^accounts\.google\.(?:com|[a-z]{2}|co\.[a-z]{2}|com\.[a-z]{2})$/;
const REGIONAL_GOOGLE_CONSENT_RE = /^consent\.google\.(?:com|[a-z]{2}|co\.[a-z]{2}|com\.[a-z]{2})$/;
const REGIONAL_GOOGLE_WWW_RE = /^www\.google\.(?:com|[a-z]{2}|co\.[a-z]{2}|com\.[a-z]{2})$/;

export function isRegionalGoogleAuthHost(host: string): boolean {
  if (typeof host !== "string") return false;
  const h = host.trim().toLowerCase();
  return (
    REGIONAL_GOOGLE_ACCOUNTS_RE.test(h) ||
    REGIONAL_GOOGLE_CONSENT_RE.test(h) ||
    REGIONAL_GOOGLE_WWW_RE.test(h)
  );
}

export type AuthUrlKind =
  | "ytm_app"
  | "google_login"
  | "google_account_chooser"
  | "google_2fa"
  | "consent"
  | "youtube_intermediate"
  | "blank"
  | "blocked_host"
  | "invalid";

export interface AuthUrlClassification {
  readonly kind: AuthUrlKind;
  readonly host: string;
  readonly pathname: string;
  readonly allowed: boolean;
}

export type EmbeddedAuthPhase =
  | "idle"
  | "loading"
  | "sign_in"
  | "account_chooser"
  | "challenge_2fa"
  | "consent"
  | "redirecting"
  | "capturing"
  | "verifying"
  | "verified"
  | "partial_cookies"
  | "error"
  | "unavailable"
  | "canceled";

export interface EmbeddedAuthNavEvent {
  readonly url: string;
  readonly title?: string;
  readonly loading: boolean;
  readonly canGoBack?: boolean;
  readonly canGoForward?: boolean;
}

export interface EmbeddedAuthErrorEvent {
  readonly message: string;
  readonly code?: string;
}

export interface EmbeddedAuthState {
  readonly phase: EmbeddedAuthPhase;
  readonly currentUrl: string;
  readonly currentHost: string;
  readonly loading: boolean;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  readonly retryCount: number;
  readonly maxRetries: number;
  readonly errorCode: string | null;
  readonly errorMessage: string | null;
  readonly capturedCookieNames: readonly string[];
  readonly missingHttpOnlyCookies: readonly string[];
  readonly sapisidHashReady: boolean;
  readonly loggedInHint: boolean;
}

export interface ParsedCookieEntry {
  readonly name: string;
  readonly value: string;
  readonly domain?: string;
  readonly httpOnly?: boolean;
}

export interface BrowserCookieCaptureResult {
  readonly ok: boolean;
  readonly reason:
    | "complete"
    | "missing_http_only"
    | "missing_sapisid"
    | "empty"
    | "not_signed_in";
  readonly entries: readonly ParsedCookieEntry[];
  readonly capturedNames: readonly string[];
  readonly hasSapisid: boolean;
  readonly sapisidValue: string | null;
  readonly missingHttpOnlyCookies: readonly string[];
  readonly payloadJson: string | null;
  readonly message: string;
}

export const DEFAULT_MAX_AUTH_RETRIES = 3;

function parseSafeHttpsUrl(rawUrl: string): {
  protocol: string;
  host: string;
  pathname: string;
} | null {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (trimmed === "about:blank") {
    return { protocol: "about:", host: "", pathname: "blank" };
  }
  const match = trimmed.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):\/\/([^/?#]*)([^?#]*)/);
  if (!match) return null;
  const protocol = `${match[1]!.toLowerCase()}:`;
  const authority = match[2] ?? "";
  // Strip userinfo (take host after last '@') and port.
  const afterAt = authority.includes("@") ? authority.slice(authority.lastIndexOf("@") + 1) : authority;
  const host = afterAt.replace(/:\d+$/, "").toLowerCase();
  const pathname = match[3] || "/";
  return { protocol, host, pathname };
}

export function isAllowedAuthHost(host: string): boolean {
  if (typeof host !== "string") return false;
  const h = host.trim().toLowerCase();
  return ALLOWED_HOST_SET.has(h) || isRegionalGoogleAuthHost(h);
}

/**
 * Returns a sanitized hostname for UI status bars (never query params, paths, or tokens).
 */
export function getSafeHostLabel(rawUrl: string): string {
  const parsed = parseSafeHttpsUrl(rawUrl);
  if (!parsed || !parsed.host) return "";
  if (parsed.protocol !== "https:") return "";
  return parsed.host;
}

/**
 * Classifies every navigation URL in the Google -> YouTube Music sign-in flow.
 * Never treats `accounts.google.com`, consent walls, 2FA challenges, account choosers,
 * or intermediate `www.youtube.com` hops as authenticated arrival.
 */
export function classifyAuthUrl(rawUrl: string): AuthUrlClassification {
  const parsed = parseSafeHttpsUrl(rawUrl);
  if (!parsed) {
    return { kind: "invalid", host: "", pathname: "", allowed: false };
  }
  if (parsed.protocol === "about:" && parsed.pathname === "blank") {
    return { kind: "blank", host: "", pathname: "blank", allowed: true };
  }
  if (parsed.protocol !== "https:" || !parsed.host) {
    return { kind: "invalid", host: parsed.host, pathname: parsed.pathname, allowed: false };
  }

  const { host, pathname } = parsed;
  const lowerPath = pathname.toLowerCase();

  if (!isAllowedAuthHost(host)) {
    return { kind: "blocked_host", host, pathname, allowed: false };
  }

  if (
    host === "consent.google.com" ||
    host === "consent.youtube.com" ||
    REGIONAL_GOOGLE_CONSENT_RE.test(host)
  ) {
    return { kind: "consent", host, pathname, allowed: true };
  }

  if (host === "music.youtube.com") {
    // Only treat the actual Music app as arrival — not login/redirect endpoints.
    if (
      lowerPath.startsWith("/signin") ||
      lowerPath.startsWith("/servicelogin") ||
      lowerPath.startsWith("/checkcookie") ||
      lowerPath.startsWith("/setsid")
    ) {
      return { kind: "youtube_intermediate", host, pathname, allowed: true };
    }
    return { kind: "ytm_app", host, pathname, allowed: true };
  }

  if (host === "www.youtube.com" || host === "m.youtube.com") {
    if (lowerPath.includes("/consent")) {
      return { kind: "consent", host, pathname, allowed: true };
    }
    return { kind: "youtube_intermediate", host, pathname, allowed: true };
  }

  if (
    host === "accounts.google.com" ||
    host === "accounts.youtube.com" ||
    host === "gds.google.com" ||
    host === "myaccount.google.com" ||
    REGIONAL_GOOGLE_ACCOUNTS_RE.test(host)
  ) {
    if (
      lowerPath.includes("/setsid") ||
      lowerPath.includes("/checkcookie") ||
      lowerPath.includes("/accounts/setsid")
    ) {
      return { kind: "youtube_intermediate", host, pathname, allowed: true };
    }
    if (lowerPath.includes("/consent") || lowerPath.includes("signinconsent")) {
      return { kind: "consent", host, pathname, allowed: true };
    }
    if (
      lowerPath.includes("/challenge") ||
      lowerPath.includes("totp") ||
      lowerPath.includes("webauthn") ||
      lowerPath.includes("passkey") ||
      lowerPath.includes("/ipp") ||
      lowerPath.includes("/dp") ||
      lowerPath.includes("/sk/")
    ) {
      return { kind: "google_2fa", host, pathname, allowed: true };
    }
    if (
      lowerPath.includes("accountchooser") ||
      lowerPath.includes("selectaccount") ||
      lowerPath.includes("chooseaccount")
    ) {
      return { kind: "google_account_chooser", host, pathname, allowed: true };
    }
    return { kind: "google_login", host, pathname, allowed: true };
  }

  // www.google.* fallback (consent or redirect)
  if (lowerPath.includes("/consent")) {
    return { kind: "consent", host, pathname, allowed: true };
  }
  return { kind: "google_login", host, pathname, allowed: true };
}

export function initialEmbeddedAuthState(maxRetries = DEFAULT_MAX_AUTH_RETRIES): EmbeddedAuthState {
  return {
    phase: "loading",
    currentUrl: GOOGLE_YTM_SIGN_IN_URL,
    currentHost: "accounts.google.com",
    loading: true,
    canGoBack: false,
    canGoForward: false,
    retryCount: 0,
    maxRetries,
    errorCode: null,
    errorMessage: null,
    capturedCookieNames: [],
    missingHttpOnlyCookies: [],
    sapisidHashReady: false,
    loggedInHint: false,
  };
}

export function reduceAuthNavigation(
  state: EmbeddedAuthState,
  nav: EmbeddedAuthNavEvent,
): EmbeddedAuthState {
  if (state.phase === "verified" || state.phase === "canceled" || state.phase === "unavailable") {
    return state;
  }

  const cls = classifyAuthUrl(nav.url);
  const canGoBack = nav.canGoBack ?? state.canGoBack;
  const canGoForward = nav.canGoForward ?? state.canGoForward;

  if (cls.kind === "blank") {
    return { ...state, loading: nav.loading, canGoBack, canGoForward };
  }

  if (cls.kind === "blocked_host" || cls.kind === "invalid") {
    return {
      ...state,
      phase: "error",
      loading: false,
      canGoBack,
      canGoForward,
      errorCode: "ERR_ACCESS_DENIED",
      errorMessage: "Navigation to an untrusted sign-in host was blocked for your security.",
    };
  }

  const base: EmbeddedAuthState = {
    ...state,
    currentUrl: nav.url,
    currentHost: cls.host,
    loading: nav.loading,
    canGoBack,
    canGoForward,
    errorCode: null,
    errorMessage: null,
  };

  switch (cls.kind) {
    case "google_2fa":
      return { ...base, phase: "challenge_2fa" };
    case "google_account_chooser":
      return { ...base, phase: "account_chooser" };
    case "consent":
      return { ...base, phase: "consent" };
    case "youtube_intermediate":
      return { ...base, phase: "redirecting" };
    case "google_login":
      return { ...base, phase: nav.loading ? "loading" : "sign_in" };
    case "ytm_app":
      return { ...base, phase: nav.loading ? "redirecting" : "capturing" };
  }
}

export function reduceAuthError(
  state: EmbeddedAuthState,
  error: EmbeddedAuthErrorEvent,
): EmbeddedAuthState {
  if (state.phase === "canceled" || state.phase === "verified") {
    return state;
  }
  const code = typeof error.code === "string" ? error.code : null;
  if (code === "ERR_FEATURE_UNAVAILABLE_ON_PLATFORM") {
    return {
      ...state,
      phase: "unavailable",
      loading: false,
      errorCode: code,
      errorMessage:
        "Embedded WebView isn't available on this platform. Import cookies manually or use Device Code.",
    };
  }
  if (code === "ERR_ACCESS_DENIED") {
    return {
      ...state,
      phase: "error",
      loading: false,
      errorCode: code,
      errorMessage:
        "A sign-in page was blocked by host security rules. Retry or import cookies manually.",
    };
  }
  if (code === "ERR_NSH_WEBVIEW_TERMINATED") {
    return {
      ...state,
      phase: "error",
      loading: false,
      errorCode: code,
      errorMessage: "The sign-in web process stopped unexpectedly. Tap Reload to continue.",
    };
  }
  return {
    ...state,
    phase: "error",
    loading: false,
    errorCode: code,
    errorMessage: humanizeAuthError(
      error.message,
      "Couldn't load Google sign-in. Check your connection and tap Reload.",
    ),
  };
}

export function reduceAuthRetry(state: EmbeddedAuthState): EmbeddedAuthState {
  if (state.retryCount >= state.maxRetries) {
    return {
      ...state,
      phase: "error",
      loading: false,
      errorCode: "MAX_RETRIES",
      errorMessage:
        "Google sign-in failed after several retries. Try importing cookies manually or Device Code.",
    };
  }
  return {
    ...state,
    phase: "loading",
    loading: true,
    retryCount: state.retryCount + 1,
    errorCode: null,
    errorMessage: null,
  };
}

export function reduceAuthCancel(state: EmbeddedAuthState): EmbeddedAuthState {
  return {
    ...state,
    phase: "canceled",
    loading: false,
    errorCode: null,
    errorMessage: null,
    capturedCookieNames: [],
    missingHttpOnlyCookies: [],
    sapisidHashReady: false,
    loggedInHint: false,
  };
}

/**
 * Parses a `document.cookie` or `Cookie:` header string into `{ name, value }` entries.
 */
export function parseCookieHeaderToEntries(raw: string): ParsedCookieEntry[] {
  if (typeof raw !== "string") return [];
  const cleaned = raw.trim().replace(/^cookie\s*:\s*/i, "");
  if (!cleaned) return [];
  const out: ParsedCookieEntry[] = [];
  const seen = new Set<string>();
  for (const part of cleaned.split(";")) {
    const eqIdx = part.indexOf("=");
    if (eqIdx <= 0) continue;
    const name = part.slice(0, eqIdx).trim();
    const value = part.slice(eqIdx + 1).trim();
    if (!name || !value) continue;
    const lower = name.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    out.push({ name, value, domain: ".youtube.com", httpOnly: false });
  }
  return out;
}

/**
 * Formats extracted entries as the JSON array format accepted by `auth_vault` (`browser_cookies`).
 * Never logs values.
 */
export function buildBrowserCookieJsonPayload(
  entries: readonly ParsedCookieEntry[],
  domain = ".youtube.com",
): string {
  const normalized = entries
    .filter((e) => e.name.trim().length > 0 && e.value.trim().length > 0)
    .map((e) => ({
      name: e.name.trim(),
      value: e.value.trim(),
      domain: e.domain ?? domain,
      path: "/",
      secure: true,
      httpOnly: e.httpOnly === true,
    }));
  return JSON.stringify(normalized);
}

/**
 * Evaluates captured cookies from either JS `document.cookie` or a native cookie store
 * (`WKHTTPCookieStore` / `CookieManager`).
 *
 * Strictly distinguishes:
 * - Non-HttpOnly SAPISID cookies (`SAPISID`, `__Secure-1PAPISID`, `__Secure-3PAPISID`)
 * - HttpOnly session cookies (`SID`, `__Secure-1PSID`, `__Secure-3PSID`, `HSID`, `SSID`, `LOGIN_INFO`)
 *
 * NEVER pretends `document.cookie` returned `HttpOnly` cookies.
 */
export function extractBrowserSessionCookies(
  input: string | readonly ParsedCookieEntry[],
  options?: { loggedInHint?: boolean },
): BrowserCookieCaptureResult {
  const rawEntries = typeof input === "string" ? parseCookieHeaderToEntries(input) : input;
  const authEntries = rawEntries.filter(
    (e) =>
      e.name.trim().length > 0 &&
      e.value.trim().length > 0 &&
      ALL_AUTH_COOKIE_ALLOWLIST.has(e.name.trim().toLowerCase()),
  );

  if (authEntries.length === 0) {
    if (options?.loggedInHint === false) {
      return {
        ok: false,
        reason: "not_signed_in",
        entries: [],
        capturedNames: [],
        hasSapisid: false,
        sapisidValue: null,
        missingHttpOnlyCookies: [...HTTP_ONLY_SESSION_COOKIE_NAMES],
        payloadJson: null,
        message: "YouTube Music hasn't confirmed a signed-in session yet. Complete sign-in and retry.",
      };
    }
    return {
      ok: false,
      reason: "empty",
      entries: [],
      capturedNames: [],
      hasSapisid: false,
      sapisidValue: null,
      missingHttpOnlyCookies: [...HTTP_ONLY_SESSION_COOKIE_NAMES],
      payloadJson: null,
      message: "No YouTube Music session cookies were detected yet.",
    };
  }

  const byLower = new Map<string, ParsedCookieEntry>();
  for (const e of authEntries) {
    byLower.set(e.name.trim().toLowerCase(), e);
  }
  const capturedNames = authEntries.map((e) => e.name.trim());

  const sapisidEntry =
    byLower.get("sapisid") ??
    byLower.get("__secure-3papisid") ??
    byLower.get("__secure-1papisid") ??
    null;

  const missingHttpOnlyCookies = HTTP_ONLY_SESSION_COOKIE_NAMES.filter(
    (name) => !byLower.has(name.toLowerCase()),
  );

  if (!sapisidEntry) {
    return {
      ok: false,
      reason: "missing_sapisid",
      entries: authEntries,
      capturedNames,
      hasSapisid: false,
      sapisidValue: null,
      missingHttpOnlyCookies,
      payloadJson: null,
      message:
        "Signed-in SAPISID cookie is missing. Finish signing in on music.youtube.com or import cookies manually.",
    };
  }

  const payloadJson = buildBrowserCookieJsonPayload(authEntries);

  // If all core HttpOnly session cookies are missing (e.g. only document.cookie was available),
  // surface an honest partial-cookie status instead of pretending HttpOnly cookies were captured.
  const hasAnyHttpOnlySession =
    byLower.has("sid") || byLower.has("__secure-1psid") || byLower.has("__secure-3psid");

  if (!hasAnyHttpOnlySession) {
    return {
      ok: true,
      reason: "missing_http_only",
      entries: authEntries,
      capturedNames,
      hasSapisid: true,
      sapisidValue: sapisidEntry.value,
      missingHttpOnlyCookies,
      payloadJson,
      message: formatHttpOnlyGapMessage(missingHttpOnlyCookies),
    };
  }

  return {
    ok: true,
    reason: "complete",
    entries: authEntries,
    capturedNames,
    hasSapisid: true,
    sapisidValue: sapisidEntry.value,
    missingHttpOnlyCookies,
    payloadJson,
    message: "Session cookies captured. Verifying account…",
  };
}

export function formatHttpOnlyGapMessage(missing: readonly string[]): string {
  const core = missing.filter(
    (name) =>
      name === "SID" ||
      name === "__Secure-1PSID" ||
      name === "__Secure-3PSID" ||
      name === "LOGIN_INFO",
  );
  const list = core.length > 0 ? core.join(", ") : missing.slice(0, 3).join(", ");
  if (!list) return "HttpOnly session cookies weren't readable from the embedded WebView.";
  return `SAPISID captured, but HttpOnly cookies (${list}) cannot be read by JavaScript in nsh 0.12.0 WebView. Use manual cookie import or a native WKHTTPCookieStore / CookieManager bridge for full session persistence.`;
}

export function reduceCookieExtraction(
  state: EmbeddedAuthState,
  capture: BrowserCookieCaptureResult,
  sapisidHashReady: boolean,
  loggedInHint: boolean,
): EmbeddedAuthState {
  if (!capture.ok) {
    return {
      ...state,
      phase: capture.reason === "missing_sapisid" ? "partial_cookies" : "sign_in",
      loading: false,
      capturedCookieNames: capture.capturedNames,
      missingHttpOnlyCookies: capture.missingHttpOnlyCookies,
      sapisidHashReady: false,
      loggedInHint,
      errorCode: capture.reason,
      errorMessage: capture.message,
    };
  }

  if (capture.reason === "missing_http_only") {
    return {
      ...state,
      phase: "partial_cookies",
      loading: false,
      capturedCookieNames: capture.capturedNames,
      missingHttpOnlyCookies: capture.missingHttpOnlyCookies,
      sapisidHashReady,
      loggedInHint,
      errorCode: "HTTP_ONLY_UNAVAILABLE",
      errorMessage: capture.message,
    };
  }

  return {
    ...state,
    phase: "verifying",
    loading: false,
    capturedCookieNames: capture.capturedNames,
    missingHttpOnlyCookies: capture.missingHttpOnlyCookies,
    sapisidHashReady,
    loggedInHint,
    errorCode: null,
    errorMessage: null,
  };
}

/**
 * Generates a real `SAPISIDHASH <ts>_<sha1>` header value using WebCrypto (`crypto.subtle`)
 * to prove cryptographic readiness before declaring a session verified.
 * Returns `null` safely if `sapisid` is empty or `crypto.subtle` is unavailable.
 */
export async function computeSapisidHash(
  sapisid: string,
  origin = YTM_ORIGIN,
  timestampSec = Math.floor(Date.now() / 1000),
): Promise<string | null> {
  if (typeof sapisid !== "string" || !sapisid.trim()) return null;
  const subtle = globalThis.crypto?.subtle;
  if (!subtle || typeof subtle.digest !== "function") return null;
  try {
    const data = new TextEncoder().encode(`${timestampSec} ${sapisid.trim()} ${origin}`);
    const digest = await subtle.digest("SHA-1", data);
    const bytes = new Uint8Array(digest);
    let hex = "";
    for (let i = 0; i < bytes.length; i++) {
      hex += bytes[i]!.toString(16).padStart(2, "0");
    }
    return `SAPISIDHASH ${timestampSec}_${hex}`;
  } catch {
    return null;
  }
}

/**
 * JavaScript injected/evaluated on `music.youtube.com` inside the NSH `<WebView>`.
 * Only reads non-HttpOnly `document.cookie` and the boolean `ytcfg.LOGGED_IN` hint.
 * Never logs secrets to `console`.
 */
export function buildWebViewCookieExtractorScript(): string {
  return `(function(){
  try {
    var host = (window.location && window.location.hostname || '').toLowerCase();
    if (host !== 'music.youtube.com') return JSON.stringify({ type: 'preet_auth_probe', onYtm: false });
    var loggedIn = null;
    if (window.ytcfg && typeof window.ytcfg.get === 'function') {
      var v = window.ytcfg.get('LOGGED_IN');
      if (typeof v === 'boolean') loggedIn = v;
    } else if (window.ytcfg && window.ytcfg.data_ && typeof window.ytcfg.data_.LOGGED_IN === 'boolean') {
      loggedIn = window.ytcfg.data_.LOGGED_IN;
    }
    var cookieStr = typeof document.cookie === 'string' ? document.cookie : '';
    var payload = JSON.stringify({ type: 'preet_auth_probe', onYtm: true, loggedIn: loggedIn, cookies: cookieStr });
    if (window.nsh && typeof window.nsh.postMessage === 'function') {
      window.nsh.postMessage(payload);
    }
    return payload;
  } catch (_) {
    return JSON.stringify({ type: 'preet_auth_probe', onYtm: false, error: true });
  }
})();`;
}

/**
 * Best-effort JS cleanup executed in the WebView on sign-out or canceled auth.
 * Note: HttpOnly cookies also require native `WKWebsiteDataStore` / `CookieManager` wipe.
 */
export function buildWebViewClearSessionScript(): string {
  return `(function(){
  try {
    try { window.localStorage.clear(); } catch (_) {}
    try { window.sessionStorage.clear(); } catch (_) {}
    var names = (document.cookie || '').split(';').map(function(c){ return c.split('=')[0].trim(); }).filter(Boolean);
    for (var i = 0; i < names.length; i++) {
      var n = names[i];
      document.cookie = n + '=; Max-Age=0; path=/';
      document.cookie = n + '=; Max-Age=0; path=/; domain=.youtube.com';
      document.cookie = n + '=; Max-Age=0; path=/; domain=music.youtube.com';
    }
    return true;
  } catch (_) {
    return false;
  }
})();`;
}

export function formatEmbeddedAuthPhaseLabel(phase: EmbeddedAuthPhase): string {
  switch (phase) {
    case "loading":
      return "Loading Google sign-in…";
    case "sign_in":
      return "Sign in with your Google account";
    case "account_chooser":
      return "Choose a Google account";
    case "challenge_2fa":
      return "Complete verification (2FA / Passkey)";
    case "consent":
      return "Accept Google consent to continue";
    case "redirecting":
      return "Redirecting to YouTube Music…";
    case "capturing":
      return "Checking signed-in session…";
    case "verifying":
      return "Verifying session & SAPISIDHASH…";
    case "verified":
      return "Signed in and verified";
    case "partial_cookies":
      return "Partial cookies — HttpOnly gap";
    case "unavailable":
      return "WebView unavailable on this platform";
    case "canceled":
      return "Sign-in canceled";
    case "error":
      return "Couldn't load sign-in page";
    default:
      return "Ready to sign in";
  }
}
