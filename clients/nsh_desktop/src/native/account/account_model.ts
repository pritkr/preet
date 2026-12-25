export type AccountViewState =
  | "anonymous"
  | "verifying"
  | "valid"
  | "expiring"
  | "expired";

export type SignInMethod = "browser" | "import";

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
