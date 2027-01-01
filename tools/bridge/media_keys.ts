/**
 * Pure, testable media-key / MPRIS2 projection helpers for the local media bridge.
 *
 * No server is started on import and no native media-session library is touched:
 * metadata sanitization, strict MPRIS metadata shaping, media-key command
 * dispatch, and a rate-limited state emitter live here so unit tests run without
 * spawning a listener or an OS media session.
 */

import { isPrivateOrLoopbackIp } from "./security";

export const DEFAULT_MEDIA_KEY_MIN_INTERVAL_MS = 250;
export const MAX_MEDIA_TEXT_LEN = 256;
export const MAX_MEDIA_URL_LEN = 2048;
export const MIN_PLAYBACK_RATE = 0;
export const MAX_PLAYBACK_RATE = 4;

export type MediaKeyAction = "play" | "pause" | "toggle" | "next" | "previous" | "stop" | "seek";
export type MediaKeyPlaybackState = "playing" | "paused" | "stopped";

export type MediaKeyCommand =
  | { action: Exclude<MediaKeyAction, "seek"> }
  | { action: "seek"; positionMs: number };

export interface MediaKeyTrackMetadata {
  title: string;
  artist: string;
  album: string;
  artworkUrl?: string | null;
  positionMs: number;
  durationMs: number;
  playbackRate: number;
  playbackState: MediaKeyPlaybackState;
}

export interface SerializedMediaSessionState {
  title: string;
  artist: string;
  album: string;
  artworkUrl: string | null;
  positionMs: number;
  durationMs: number;
  playbackRate: number;
  playbackState: MediaKeyPlaybackState;
}

export interface MediaKeyHandlers {
  onPlay?: () => void;
  onPause?: () => void;
  onToggle?: () => void;
  onNext?: () => void;
  onPrevious?: () => void;
  onStop?: () => void;
  onSeek?: (positionMs: number) => void;
}

export type MediaKeyDispatchResult =
  | { ok: true; action: MediaKeyAction; positionMs?: number }
  | { ok: false; error: string };

export interface MediaKeyEmitterOptions {
  minIntervalMs?: number;
  now?: () => number;
  emit: (snapshot: SerializedMediaSessionState) => void;
}

export interface MediaKeyEmitter {
  push(input: unknown): boolean;
  flush(): boolean;
  getLastSnapshot(): SerializedMediaSessionState | null;
  dispose(): void;
}

const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const CONTROL_CHARS_RE = /[\x00-\x1f\x7f]/g;
const WHITESPACE_RE = /\s+/g;
const BEARER_SECRET_RE = /\bBearer\s+\S+/gi;
const HEADER_SECRET_RE = /\b(?:set-cookie|cookie|authorization)\s*:\s*.*$/i;
const SAPISID_SECRET_RE = /\bSAPISID[A-Za-z0-9_-]*(?:\s*[=:]\s*[A-Za-z0-9._~+/%=-]+)?/gi;
const SENSITIVE_QUERY_PARAM_RE =
  /(^|[?&;\s])((?:po_token|access_token|api_key|signature|sapisid|token|sig|auth|key|cookie)=)[^&\s#]*/gi;

const ARTWORK_STRIPPED_QUERY_PARAMS = new Set([
  "token",
  "sig",
  "signature",
  "auth",
  "key",
  "api_key",
  "access_token",
  "po_token",
  "pot",
  "cookie",
  "sapisid",
  "lsig",
  "sparams",
  "id",
]);

const MEDIA_KEY_ACTIONS = new Set<MediaKeyAction>([
  "play",
  "pause",
  "toggle",
  "next",
  "previous",
  "stop",
  "seek",
]);

function isRecord(raw: unknown): raw is Record<string, unknown> {
  return typeof raw === "object" && raw !== null && !Array.isArray(raw);
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function normalizeNonNegativeInt(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0) return 0;
  return Math.floor(raw);
}

function normalizePlaybackState(raw: unknown): MediaKeyPlaybackState {
  return raw === "playing" || raw === "paused" || raw === "stopped" ? raw : "stopped";
}

/**
 * Sanitizes free-text metadata (title, artist, album): drops control chars,
 * collapses whitespace, redacts auth/cookie/query secrets, and truncates.
 */
export function sanitizeMediaText(raw: unknown, maxLen = MAX_MEDIA_TEXT_LEN): string {
  if (typeof raw !== "string") return "";
  const limit = typeof maxLen === "number" && Number.isFinite(maxLen) && maxLen >= 0 ? Math.floor(maxLen) : MAX_MEDIA_TEXT_LEN;
  if (limit === 0) return "";
  const cleaned = raw
    .replace(CONTROL_CHARS_RE, " ")
    .replace(WHITESPACE_RE, " ")
    .trim()
    .replace(HEADER_SECRET_RE, "[redacted]")
    .replace(BEARER_SECRET_RE, "[redacted]")
    .replace(SAPISID_SECRET_RE, "[redacted]")
    .replace(SENSITIVE_QUERY_PARAM_RE, "$1$2[redacted]")
    .replace(WHITESPACE_RE, " ")
    .trim();
  return cleaned.length > limit ? cleaned.slice(0, limit) : cleaned;
}

/**
 * Validates and normalizes an artwork URL for the media session. HTTPS-only,
 * no credentials, no non-default ports, no private/loopback hosts, no control
 * characters/whitespace/backslashes, and sensitive query params stripped.
 */
export function sanitizeArtworkUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_MEDIA_URL_LEN) return null;
  if (CONTROL_CHAR_RE.test(raw) || /\s/.test(raw) || raw.includes("\\")) return null;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.port !== "") return null;
  if (isPrivateOrLoopbackIp(parsed.hostname)) return null;

  const keysToDelete: string[] = [];
  for (const key of parsed.searchParams.keys()) {
    if (ARTWORK_STRIPPED_QUERY_PARAMS.has(key.toLowerCase())) keysToDelete.push(key);
  }
  for (const key of keysToDelete) parsed.searchParams.delete(key);
  return parsed.toString();
}

/** Produces the exact 8-field media-session projection; never throws. */
export function serializeMediaSessionState(input: unknown): SerializedMediaSessionState {
  if (!isRecord(input)) {
    return {
      title: "",
      artist: "",
      album: "",
      artworkUrl: null,
      positionMs: 0,
      durationMs: 0,
      playbackRate: 1,
      playbackState: "stopped",
    };
  }
  const durationMs = normalizeNonNegativeInt(input.durationMs);
  let positionMs = normalizeNonNegativeInt(input.positionMs);
  if (durationMs > 0) positionMs = Math.min(positionMs, durationMs);
  const rateRaw = input.playbackRate;
  const playbackRate =
    typeof rateRaw === "number" && Number.isFinite(rateRaw)
      ? clamp(rateRaw, MIN_PLAYBACK_RATE, MAX_PLAYBACK_RATE)
      : 1;
  return {
    title: sanitizeMediaText(input.title),
    artist: sanitizeMediaText(input.artist),
    album: sanitizeMediaText(input.album),
    artworkUrl: sanitizeArtworkUrl(input.artworkUrl),
    positionMs,
    durationMs,
    playbackRate,
    playbackState: normalizePlaybackState(input.playbackState),
  };
}

/** Builds a clean MPRIS2-compatible metadata map from a serialized state. */
export function formatMprisMetadata(state: SerializedMediaSessionState): Record<string, unknown> {
  const playbackStatus =
    state.playbackState === "playing"
      ? "Playing"
      : state.playbackState === "paused"
        ? "Paused"
        : "Stopped";
  const metadata: Record<string, unknown> = {
    "xesam:title": state.title,
    "xesam:artist": state.artist.length > 0 ? [state.artist] : [],
    "xesam:album": state.album,
    "mpris:length": Math.max(0, Math.round(state.durationMs * 1000)),
  };
  if (state.artworkUrl !== null) metadata["mpris:artUrl"] = state.artworkUrl;
  metadata["preet:positionUs"] = Math.max(0, Math.round(state.positionMs * 1000));
  metadata["preet:playbackRate"] = state.playbackRate;
  metadata["preet:playbackStatus"] = playbackStatus;
  return metadata;
}

/** Strictly validates an untrusted media-key command payload. */
export function parseMediaKeyCommand(raw: unknown): { ok: true; command: MediaKeyCommand } | { ok: false; error: string } {
  if (!isRecord(raw)) return { ok: false, error: "media key command must be an object" };
  const action = raw.action;
  if (typeof action !== "string" || !MEDIA_KEY_ACTIONS.has(action as MediaKeyAction)) {
    return { ok: false, error: "unsupported media key action" };
  }
  if (action === "seek") {
    const positionMs = raw.positionMs;
    if (typeof positionMs !== "number" || !Number.isFinite(positionMs) || positionMs < 0) {
      return { ok: false, error: "seek positionMs must be a finite non-negative number" };
    }
    return { ok: true, command: { action: "seek", positionMs } };
  }
  return { ok: true, command: { action: action as Exclude<MediaKeyAction, "seek"> } };
}

/** Creates a strict media-key dispatcher; handler failures never leak messages. */
export function createMediaKeyDispatcher(handlers: MediaKeyHandlers): (raw: unknown) => MediaKeyDispatchResult {
  const safeHandlers: Partial<MediaKeyHandlers> = isRecord(handlers) ? handlers : {};
  return (raw: unknown): MediaKeyDispatchResult => {
    const parsed = parseMediaKeyCommand(raw);
    if (!parsed.ok) return { ok: false, error: parsed.error };
    const command = parsed.command;
    const handlerMap: Record<MediaKeyAction, unknown> = {
      play: safeHandlers.onPlay,
      pause: safeHandlers.onPause,
      toggle: safeHandlers.onToggle,
      next: safeHandlers.onNext,
      previous: safeHandlers.onPrevious,
      stop: safeHandlers.onStop,
      seek: safeHandlers.onSeek,
    };
    const handler = handlerMap[command.action];
    if (typeof handler !== "function") {
      return { ok: false, error: "no handler for media key action" };
    }
    try {
      if (command.action === "seek") {
        (handler as (positionMs: number) => void)(command.positionMs);
        return { ok: true, action: "seek", positionMs: command.positionMs };
      }
      (handler as () => void)();
      return { ok: true, action: command.action };
    } catch {
      return { ok: false, error: "media key handler failed" };
    }
  };
}

function snapshotsEqual(a: SerializedMediaSessionState, b: SerializedMediaSessionState): boolean {
  return (
    a.title === b.title &&
    a.artist === b.artist &&
    a.album === b.album &&
    a.artworkUrl === b.artworkUrl &&
    a.positionMs === b.positionMs &&
    a.durationMs === b.durationMs &&
    a.playbackRate === b.playbackRate &&
    a.playbackState === b.playbackState
  );
}

function trackIdentityChanged(a: SerializedMediaSessionState, b: SerializedMediaSessionState): boolean {
  return (
    a.title !== b.title ||
    a.artist !== b.artist ||
    a.album !== b.album ||
    a.artworkUrl !== b.artworkUrl ||
    a.durationMs !== b.durationMs
  );
}

/**
 * Rate-limited media-session emitter: dedupes identical snapshots, emits
 * immediately on first push, track change, or playback-state change, and
 * coalesces position ticks into a pending snapshot flushed on demand.
 */
export function createMediaKeyEmitter(options: MediaKeyEmitterOptions): MediaKeyEmitter {
  const opts = isRecord(options) ? options : ({} as MediaKeyEmitterOptions);
  const rawMin = opts.minIntervalMs;
  const minIntervalMs =
    typeof rawMin === "number" && Number.isFinite(rawMin) && rawMin >= 0 ? rawMin : DEFAULT_MEDIA_KEY_MIN_INTERVAL_MS;
  const now = typeof opts.now === "function" ? opts.now : () => Date.now();
  const emit = typeof opts.emit === "function" ? opts.emit : null;

  let lastSnapshot: SerializedMediaSessionState | null = null;
  let lastEmitAt = 0;
  let pending: SerializedMediaSessionState | null = null;
  let disposed = false;

  const safeEmit = (snapshot: SerializedMediaSessionState): void => {
    if (!emit) return;
    try {
      emit(snapshot);
    } catch {
      // Emitter callbacks must never break playback or media-key handling.
    }
  };

  return {
    push(input: unknown): boolean {
      if (disposed) return false;
      const snapshot = serializeMediaSessionState(input);
      if (lastSnapshot !== null && snapshotsEqual(snapshot, lastSnapshot)) {
        pending = null;
        return false;
      }
      const force =
        lastSnapshot === null ||
        snapshot.playbackState !== lastSnapshot.playbackState ||
        trackIdentityChanged(snapshot, lastSnapshot);
      const timestamp = now();
      if (force || timestamp - lastEmitAt >= minIntervalMs) {
        lastSnapshot = snapshot;
        lastEmitAt = timestamp;
        pending = null;
        safeEmit(snapshot);
        return true;
      }
      pending = snapshot;
      return false;
    },
    flush(): boolean {
      if (disposed || pending === null) return false;
      const snapshot = pending;
      pending = null;
      if (lastSnapshot !== null && snapshotsEqual(snapshot, lastSnapshot)) return false;
      lastSnapshot = snapshot;
      lastEmitAt = now();
      safeEmit(snapshot);
      return true;
    },
    getLastSnapshot(): SerializedMediaSessionState | null {
      return lastSnapshot === null ? null : { ...lastSnapshot };
    },
    dispose(): void {
      disposed = true;
      pending = null;
    },
  };
}
