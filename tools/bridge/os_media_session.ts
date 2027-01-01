/**
 * OS media session publisher for Preet: macOS Now Playing hooks, Linux MPRIS2
 * property projection (`org.mpris.MediaPlayer2.preet`), and a safe no-op
 * fallback.
 *
 * This module is pure and injectable. It never spawns processes, never imports
 * `child_process`, and never performs IO. Native hosts inject publish hooks;
 * every string and artwork URL is sanitized and secret-redacted before it can
 * reach the OS surface.
 */

import {
  MAX_MEDIA_URL_LEN,
  sanitizeArtworkUrl,
  sanitizeMediaText,
} from "./media_keys";

export const MPRIS_BUS_NAME = "org.mpris.MediaPlayer2.preet";
export const MPRIS_TRACK_PATH_PREFIX = "/org/mpris/MediaPlayer2/Track/";
const DEFAULT_MPRIS_TRACK_ID = "0";
const MAX_TRACK_ID_LEN = 128;

const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const LOCAL_ARTWORK_PATH_RE = /^\/local\/tracks\/[A-Za-z0-9_-]{1,128}\/art$/;
const BLOCKED_ARTWORK_HOSTS = ["googlevideo.com"] as const;
const SENSITIVE_ARTWORK_QUERY_KEYS: ReadonlySet<string> = new Set([
  "po_token",
  "pot",
  "sig",
  "signature",
  "lsig",
  "sparams",
  "token",
  "auth",
  "key",
  "api_key",
  "access_token",
  "cookie",
  "sapisid",
]);

export type OsMediaSessionPlatform = "darwin" | "linux" | "noop";
export type OsMediaPlaybackState = "playing" | "paused" | "stopped";

export type OsMediaRemoteCommand =
  | { type: "play" | "pause" | "toggle" | "next" | "previous" | "stop" }
  | { type: "seek"; positionMs: number };

export interface OsMediaMetadata {
  trackId?: string | null;
  title: string;
  artist: string;
  album?: string;
  artworkUrl?: string | null;
  durationMs?: number;
  canGoNext?: boolean;
  canGoPrevious?: boolean;
  canSeek?: boolean;
}

export interface MprisMetadataMap {
  "mpris:trackid": string;
  "xesam:title": string;
  "xesam:artist": string[];
  "xesam:album": string;
  "mpris:artUrl"?: string;
  "mpris:length"?: number;
}

export interface MprisPropertyMap {
  Metadata: MprisMetadataMap;
  PlaybackStatus: "Playing" | "Paused" | "Stopped";
  Position: number;
  CanGoNext: boolean;
  CanGoPrevious: boolean;
  CanSeek: boolean;
  CanPlay: boolean;
  CanPause: boolean;
  CanControl: boolean;
}

export interface OsMediaSessionAdapter {
  readonly platform: OsMediaSessionPlatform;
  publishMetadata(meta: OsMediaMetadata): boolean;
  publishPlaybackState(state: OsMediaPlaybackState, positionMs?: number): boolean;
  onRemoteCommand(listener: (cmd: OsMediaRemoteCommand) => void): () => void;
  dispose(): void;
}

export type MacOsPublishMetadataHook = (meta: OsMediaMetadata) => void;
export type MacOsPublishPlaybackStateHook = (state: OsMediaPlaybackState, positionMs: number) => void;
export type MprisPropertiesChangedHook = (properties: MprisPropertyMap) => void;

export interface MacOsMediaSessionOptions {
  onPublishMetadata?: MacOsPublishMetadataHook | undefined;
  onPublishPlaybackState?: MacOsPublishPlaybackStateHook | undefined;
}

export interface LinuxMprisAdapterOptions {
  onPropertiesChanged?: MprisPropertiesChangedHook | undefined;
}

export interface MacOsMediaSessionAdapter extends OsMediaSessionAdapter {
  readonly platform: "darwin";
  dispatchRemoteCommand(cmd: unknown): boolean;
}

export interface LinuxMprisAdapter extends OsMediaSessionAdapter {
  readonly platform: "linux";
  dispatchRemoteCommand(cmd: unknown): boolean;
}

export interface CreateOsMediaSessionAdapterOptions {
  enabled?: boolean | undefined;
  platform?: string | undefined;
  onPublishMetadata?: MacOsPublishMetadataHook | undefined;
  onPublishPlaybackState?: MacOsPublishPlaybackStateHook | undefined;
  onPropertiesChanged?: MprisPropertiesChangedHook | undefined;
}

function isRecord(raw: unknown): raw is Record<string, unknown> {
  return typeof raw === "object" && raw !== null && !Array.isArray(raw);
}

function normalizeNonNegativeInt(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) return 0;
  return Math.min(Math.floor(raw), Number.MAX_SAFE_INTEGER);
}

function msToMicros(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) return 0;
  return Math.min(Math.max(0, Math.round(raw * 1000)), Number.MAX_SAFE_INTEGER);
}

function normalizePlaybackState(raw: unknown): OsMediaPlaybackState {
  return raw === "playing" || raw === "paused" || raw === "stopped" ? raw : "stopped";
}

function toMprisPlaybackStatus(state: OsMediaPlaybackState): "Playing" | "Paused" | "Stopped" {
  if (state === "playing") return "Playing";
  if (state === "paused") return "Paused";
  return "Stopped";
}

function sanitizeOsTrackId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = sanitizeMediaText(raw, MAX_TRACK_ID_LEN).replace(/[^A-Za-z0-9_-]/g, "");
  return cleaned.length > 0 ? cleaned : null;
}

function isBlockedArtworkHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return BLOCKED_ARTWORK_HOSTS.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

function sanitizeOsArtworkUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_MEDIA_URL_LEN) return null;
  if (CONTROL_CHAR_RE.test(raw) || /\s/.test(raw) || raw.includes("\\")) return null;
  if (raw.startsWith("/")) {
    if (raw.includes("?") || raw.includes("#") || raw.includes("..")) return null;
    return LOCAL_ARTWORK_PATH_RE.test(raw) ? raw : null;
  }
  const safe = sanitizeArtworkUrl(raw);
  if (safe === null) return null;
  let parsed: URL;
  try {
    parsed = new URL(safe);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:") return null;
  if (isBlockedArtworkHost(parsed.hostname)) return null;
  for (const key of parsed.searchParams.keys()) {
    if (SENSITIVE_ARTWORK_QUERY_KEYS.has(key.toLowerCase())) return null;
  }
  return parsed.toString();
}

/**
 * Sanitizes untrusted metadata destined for an OS media-session surface.
 * Drops control characters, collapses whitespace, caps lengths, redacts
 * auth/cookie/query secrets, and strips signed stream artwork URLs.
 */
export function sanitizeOsMediaMetadata(meta: unknown): OsMediaMetadata {
  const rec = isRecord(meta) ? meta : {};
  return {
    trackId: sanitizeOsTrackId(rec.trackId),
    title: sanitizeMediaText(rec.title),
    artist: sanitizeMediaText(rec.artist),
    album: sanitizeMediaText(rec.album),
    artworkUrl: sanitizeOsArtworkUrl(rec.artworkUrl),
    durationMs: normalizeNonNegativeInt(rec.durationMs),
    canGoNext: rec.canGoNext === true,
    canGoPrevious: rec.canGoPrevious === true,
    canSeek: rec.canSeek === true,
  };
}

function buildMprisMetadataMap(meta: OsMediaMetadata): MprisMetadataMap {
  const trackId =
    typeof meta.trackId === "string" && meta.trackId.length > 0 ? meta.trackId : DEFAULT_MPRIS_TRACK_ID;
  const map: MprisMetadataMap = {
    "mpris:trackid": `${MPRIS_TRACK_PATH_PREFIX}${trackId}`,
    "xesam:title": typeof meta.title === "string" ? meta.title : "",
    "xesam:artist": typeof meta.artist === "string" && meta.artist.length > 0 ? [meta.artist] : [],
    "xesam:album": typeof meta.album === "string" ? meta.album : "",
  };
  if (typeof meta.artworkUrl === "string" && meta.artworkUrl.length > 0) {
    map["mpris:artUrl"] = meta.artworkUrl;
  }
  const lengthUs = msToMicros(meta.durationMs);
  if (lengthUs > 0) map["mpris:length"] = lengthUs;
  return map;
}

/** Builds a strict MPRIS2 metadata map from untrusted metadata; never throws. */
export function formatMprisMetadata(meta: unknown): MprisMetadataMap {
  return buildMprisMetadataMap(sanitizeOsMediaMetadata(meta));
}

/** Builds the full org.mpris.MediaPlayer2.Player property map; never throws. */
export function buildMprisPropertyMap(meta: unknown, state: unknown, positionMs?: number): MprisPropertyMap {
  const sanitized = sanitizeOsMediaMetadata(meta);
  const playbackState = normalizePlaybackState(state);
  return {
    Metadata: buildMprisMetadataMap(sanitized),
    PlaybackStatus: toMprisPlaybackStatus(playbackState),
    Position: msToMicros(positionMs),
    CanGoNext: sanitized.canGoNext === true,
    CanGoPrevious: sanitized.canGoPrevious === true,
    CanSeek: sanitized.canSeek === true,
    CanPlay: true,
    CanPause: true,
    CanControl: true,
  };
}

function invokeHook<Args extends unknown[]>(
  hook: ((...args: Args) => void) | undefined,
  ...args: Args
): boolean {
  if (typeof hook !== "function") return false;
  try {
    hook(...args);
    return true;
  } catch {
    return false;
  }
}

type RemoteCommandListener = (cmd: OsMediaRemoteCommand) => void;

interface RemoteCommandHub {
  subscribe(listener: RemoteCommandListener): () => void;
  dispatch(raw: unknown): boolean;
  dispose(): void;
}

function normalizeRemoteCommand(raw: unknown): OsMediaRemoteCommand | null {
  if (!isRecord(raw)) return null;
  const type = raw.type;
  if (typeof type !== "string") return null;
  if (type === "seek") {
    const positionMs = raw.positionMs;
    if (typeof positionMs !== "number" || !Number.isFinite(positionMs) || positionMs < 0) return null;
    return { type: "seek", positionMs: Math.min(Math.floor(positionMs), Number.MAX_SAFE_INTEGER) };
  }
  if (
    type === "play" ||
    type === "pause" ||
    type === "toggle" ||
    type === "next" ||
    type === "previous" ||
    type === "stop"
  ) {
    return { type };
  }
  return null;
}

function createRemoteCommandHub(): RemoteCommandHub {
  const listeners = new Set<RemoteCommandListener>();
  let disposed = false;
  return {
    subscribe(listener) {
      if (disposed || typeof listener !== "function") return () => {};
      const entry: RemoteCommandListener = (cmd) => listener(cmd);
      listeners.add(entry);
      let active = true;
      return () => {
        if (!active) return;
        active = false;
        listeners.delete(entry);
      };
    },
    dispatch(raw) {
      if (disposed) return false;
      const command = normalizeRemoteCommand(raw);
      if (command === null) return false;
      let delivered = false;
      for (const listener of Array.from(listeners)) {
        try {
          listener(command);
          delivered = true;
        } catch {
          // Listener failures must never break media-key or bridge handling.
        }
      }
      return delivered;
    },
    dispose() {
      disposed = true;
      listeners.clear();
    },
  };
}

/**
 * macOS adapter. Native hosts inject non-blocking publish hooks (e.g. a
 * MPNowPlayingInfoCenter/MPRemoteCommandCenter bridge) and forward remote
 * commands through `dispatchRemoteCommand`. Zero process spawning.
 */
export function createMacOsMediaSessionAdapter(
  options?: MacOsMediaSessionOptions,
): MacOsMediaSessionAdapter {
  const opts = isRecord(options) ? options : {};
  const onPublishMetadata: MacOsPublishMetadataHook | undefined =
    typeof opts.onPublishMetadata === "function"
      ? (opts.onPublishMetadata as MacOsPublishMetadataHook)
      : undefined;
  const onPublishPlaybackState: MacOsPublishPlaybackStateHook | undefined =
    typeof opts.onPublishPlaybackState === "function"
      ? (opts.onPublishPlaybackState as MacOsPublishPlaybackStateHook)
      : undefined;
  const hub = createRemoteCommandHub();
  let disposed = false;
  return {
    platform: "darwin",
    publishMetadata(meta) {
      if (disposed) return false;
      return invokeHook(onPublishMetadata, sanitizeOsMediaMetadata(meta));
    },
    publishPlaybackState(state, positionMs) {
      if (disposed) return false;
      return invokeHook(
        onPublishPlaybackState,
        normalizePlaybackState(state),
        normalizeNonNegativeInt(positionMs),
      );
    },
    onRemoteCommand(listener) {
      return hub.subscribe(listener);
    },
    dispatchRemoteCommand(cmd) {
      return hub.dispatch(cmd);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      hub.dispose();
    },
  };
}

/**
 * Linux adapter for the `org.mpris.MediaPlayer2.preet` bus name. Projects the
 * latest metadata/state into a D-Bus property map and hands it to the injected
 * `onPropertiesChanged` hook (the native MPRIS service owns the bus).
 */
export function createLinuxMprisAdapter(options?: LinuxMprisAdapterOptions): LinuxMprisAdapter {
  const opts = isRecord(options) ? options : {};
  const onPropertiesChanged: MprisPropertiesChangedHook | undefined =
    typeof opts.onPropertiesChanged === "function"
      ? (opts.onPropertiesChanged as MprisPropertiesChangedHook)
      : undefined;
  const hub = createRemoteCommandHub();
  let disposed = false;
  let metadata: OsMediaMetadata = sanitizeOsMediaMetadata(null);
  let playbackState: OsMediaPlaybackState = "stopped";
  let positionMs = 0;

  const emitProperties = (): boolean => {
    if (disposed) return false;
    return invokeHook(onPropertiesChanged, buildMprisPropertyMap(metadata, playbackState, positionMs));
  };

  return {
    platform: "linux",
    publishMetadata(meta) {
      if (disposed) return false;
      metadata = sanitizeOsMediaMetadata(meta);
      return emitProperties();
    },
    publishPlaybackState(state, nextPositionMs) {
      if (disposed) return false;
      playbackState = normalizePlaybackState(state);
      if (nextPositionMs !== undefined) positionMs = normalizeNonNegativeInt(nextPositionMs);
      return emitProperties();
    },
    onRemoteCommand(listener) {
      return hub.subscribe(listener);
    },
    dispatchRemoteCommand(cmd) {
      return hub.dispatch(cmd);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      hub.dispose();
    },
  };
}

/** Safe inert adapter for headless/CI runs or when the feature is disabled. */
export function createNoopOsMediaSessionAdapter(): OsMediaSessionAdapter {
  const unsubscribe = (): void => {};
  return {
    platform: "noop",
    publishMetadata() {
      return false;
    },
    publishPlaybackState() {
      return false;
    },
    onRemoteCommand() {
      return unsubscribe;
    },
    dispose() {},
  };
}

/** Selects the OS media-session adapter for the current host; defaults on. */
export function createOsMediaSessionAdapter(
  options?: CreateOsMediaSessionAdapterOptions,
): OsMediaSessionAdapter {
  const opts = isRecord(options) ? options : {};
  if (opts.enabled === false) return createNoopOsMediaSessionAdapter();
  const configuredPlatform = opts.platform === undefined ? process.platform : opts.platform;
  if (configuredPlatform === "darwin") {
    const onPublishMetadata: MacOsPublishMetadataHook | undefined =
      typeof opts.onPublishMetadata === "function"
        ? (opts.onPublishMetadata as MacOsPublishMetadataHook)
        : undefined;
    const onPublishPlaybackState: MacOsPublishPlaybackStateHook | undefined =
      typeof opts.onPublishPlaybackState === "function"
        ? (opts.onPublishPlaybackState as MacOsPublishPlaybackStateHook)
        : undefined;
    return createMacOsMediaSessionAdapter({ onPublishMetadata, onPublishPlaybackState });
  }
  if (configuredPlatform === "linux") {
    const onPropertiesChanged: MprisPropertiesChangedHook | undefined =
      typeof opts.onPropertiesChanged === "function"
        ? (opts.onPropertiesChanged as MprisPropertiesChangedHook)
        : undefined;
    return createLinuxMprisAdapter({ onPropertiesChanged });
  }
  return createNoopOsMediaSessionAdapter();
}
