/**
 * Defensive media-session bridge for Preet's NSH surface.
 * Zero top-level `"nsh"` imports, zero Node imports, zero external deps:
 * callers pass a host in, so this module runs directly under `bun test` and
 * inside any NSH desktop / Android / web host.
 */

export const DEFAULT_MEDIA_SESSION_MIN_INTERVAL_MS = 250;
export const MAX_MEDIA_SESSION_TEXT_LEN = 256;
export const MAX_MEDIA_SESSION_URL_LEN = 2048;
export const MIN_PLAYBACK_RATE = 0;
export const MAX_PLAYBACK_RATE = 4;

export type MediaPlaybackState = "playing" | "paused" | "stopped";

export type MediaSessionAction = "play" | "pause" | "next" | "prev" | "seek";

export type MediaSessionMetadata = {
  readonly title: string;
  readonly artist: string;
  readonly album: string;
  readonly artworkUrl?: string | null;
  readonly positionMs: number;
  readonly durationMs: number;
  readonly playbackRate: number;
  readonly playbackState: MediaPlaybackState;
};

export type SerializedNowPlayingState = {
  readonly title: string;
  readonly artist: string;
  readonly album: string;
  readonly artworkUrl: string | null;
  readonly positionMs: number;
  readonly durationMs: number;
  readonly playbackRate: number;
  readonly playbackState: MediaPlaybackState;
};

export type MediaSessionHandlers = {
  readonly onPlay?: () => void;
  readonly onPause?: () => void;
  readonly onNext?: () => void;
  readonly onPrev?: () => void;
  readonly onSeek?: (positionMs: number) => void;
};

export type MediaSessionHostLike = {
  readonly setNowPlaying?: (state: SerializedNowPlayingState) => void;
  readonly clear?: () => void;
  readonly setActionHandlers?: (handlers: MediaSessionHandlers) => void;
};

export type MediaSessionOptions = {
  readonly host?: MediaSessionHostLike | null;
  readonly handlers?: MediaSessionHandlers;
  readonly minIntervalMs?: number;
  readonly now?: () => number;
};

export type MediaSessionController = {
  update(state: unknown): boolean;
  flush(): boolean;
  handleAction(
    action: MediaSessionAction,
    payload?: { readonly positionMs?: number },
  ): boolean;
  clear(): void;
  getSnapshot(): SerializedNowPlayingState | null;
  dispose(): void;
};

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const CONTROL_CHARS_GLOBAL = /[\u0000-\u001f\u007f]/g;

const SENSITIVE_QUERY_PARAMS: ReadonlySet<string> = new Set([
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

export function sanitizeMediaSessionText(
  raw: unknown,
  maxLen: number = MAX_MEDIA_SESSION_TEXT_LEN,
): string {
  if (typeof raw !== "string" || raw.length === 0) return "";

  // Strip ASCII control characters (replace with a separator so tokens that
  // were split by a newline/tab do not silently fuse into a new word).
  let text = raw.replace(CONTROL_CHARS_GLOBAL, " ");

  // Redact credential-shaped values before whitespace normalization.
  text = text.replace(/\bauthorization\b\s*[:=]\s*[^,;]*/gi, "[redacted]");
  text = text.replace(/\b(?:set-)?cookie\b\s*[:=]\s*.*$/gi, "[redacted]");
  text = text.replace(/\bbearer\s+[A-Za-z0-9._~+/=-]+/gi, "[redacted]");
  text = text.replace(
    /\bsapisid[a-z0-9_-]*(?:\s*[:=]\s*[^\s,;&]+|\s+[A-Za-z0-9._~+/=-]+)?/gi,
    "[redacted]",
  );
  text = text.replace(
    /\b(token|sig|signature|po_token|api_key|access_token|auth|key|cookie|sapisid)\s*=\s*[^&\s,;]+/gi,
    "$1=[redacted]",
  );

  // Normalize whitespace and trim.
  text = text.replace(/\s+/g, " ").trim();

  const limit =
    typeof maxLen === "number" && Number.isFinite(maxLen) && maxLen > 0
      ? Math.floor(maxLen)
      : MAX_MEDIA_SESSION_TEXT_LEN;
  if (text.length > limit) text = text.slice(0, limit);
  return text;
}

function parseIpv4(host: string): readonly number[] | null {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!match) return null;
  const parts = match.slice(1).map((part) => Number(part));
  if (parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return null;
  }
  return parts;
}

function isUnsafeIpv4(host: string): boolean {
  if (/^(?:0x[0-9a-f]+|0[0-7]+|\d+)$/i.test(host)) return true;
  const parts = parseIpv4(host);
  if (!parts) return false;
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // loopback
  if (a === 169 && b === 254) return true; // link-local
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
  if (a === 192 && b === 168) return true; // RFC1918
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // multicast / reserved / broadcast
  return false;
}

function isUnsafeIpv6(host: string): boolean {
  const h = host.toLowerCase();
  if (h === "::" || h === "::1") return true;
  if (h.startsWith("::ffff:")) return true; // IPv4-mapped
  if (h.startsWith("fc") || h.startsWith("fd")) return true; // fc00::/7 ULA
  if (/^fe[89ab]/.test(h)) return true; // fe80::/10 link-local
  return false;
}

function isUnsafeHostname(rawHostname: string): boolean {
  const hostname = rawHostname.toLowerCase().replace(/\.+$/, "");
  if (hostname.length === 0) return true;
  if (hostname.includes("%")) return true; // zone identifiers
  if (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal")
  ) {
    return true;
  }
  if (hostname.startsWith("[") && hostname.endsWith("]")) {
    return isUnsafeIpv6(hostname.slice(1, -1));
  }
  return isUnsafeIpv4(hostname);
}

export function sanitizeMediaSessionArtworkUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  if (raw.length === 0 || raw.length > MAX_MEDIA_SESSION_URL_LEN) return null;
  if (CONTROL_CHARS.test(raw)) return null;
  if (/\s/.test(raw)) return null;
  if (raw.includes("\\")) return null;

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:") return null;
  if (parsed.username !== "" || parsed.password !== "") return null;
  if (parsed.port !== "" && parsed.port !== "443") return null;
  if (isUnsafeHostname(parsed.hostname)) return null;

  const keys = Array.from(parsed.searchParams.keys());
  for (const key of keys) {
    if (SENSITIVE_QUERY_PARAMS.has(key.toLowerCase())) {
      parsed.searchParams.delete(key);
    }
  }

  return parsed.toString();
}

function emptyNowPlaying(): SerializedNowPlayingState {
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

function readField(source: unknown, key: string): unknown {
  if (source === null || typeof source !== "object") return undefined;
  try {
    return (source as Record<string, unknown>)[key];
  } catch {
    return undefined;
  }
}

function normalizeDuration(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.floor(value);
}

function normalizePosition(value: unknown, durationMs: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  let position = Math.floor(value);
  if (durationMs > 0 && position > durationMs) position = durationMs;
  if (position < 0) position = 0;
  return position;
}

function normalizePlaybackRate(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 1;
  if (value < MIN_PLAYBACK_RATE) return MIN_PLAYBACK_RATE;
  if (value > MAX_PLAYBACK_RATE) return MAX_PLAYBACK_RATE;
  return value;
}

function normalizePlaybackState(value: unknown): MediaPlaybackState {
  if (value === "playing" || value === "paused" || value === "stopped") {
    return value;
  }
  return "stopped";
}

export function serializeMediaSession(input: unknown): SerializedNowPlayingState {
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    return emptyNowPlaying();
  }

  const durationMs = normalizeDuration(readField(input, "durationMs"));
  const positionMs = normalizePosition(
    readField(input, "positionMs"),
    durationMs,
  );

  const rawArtwork =
    readField(input, "artworkUrl") ?? readField(input, "artwork_url");

  // Strict allow-listing: only the eight public fields survive, so any
  // secret-bearing keys (cookie, authorization, sapisid, poToken, signedUrl,
  // streamUrl, headers, token, ...) are dropped here.
  return {
    title: sanitizeMediaSessionText(readField(input, "title")),
    artist: sanitizeMediaSessionText(readField(input, "artist")),
    album: sanitizeMediaSessionText(readField(input, "album")),
    artworkUrl: sanitizeMediaSessionArtworkUrl(rawArtwork),
    positionMs,
    durationMs,
    playbackRate: normalizePlaybackRate(readField(input, "playbackRate")),
    playbackState: normalizePlaybackState(readField(input, "playbackState")),
  };
}

function snapshotsEqual(
  a: SerializedNowPlayingState,
  b: SerializedNowPlayingState,
): boolean {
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

function isTrackChange(
  prev: SerializedNowPlayingState,
  next: SerializedNowPlayingState,
): boolean {
  return (
    prev.title !== next.title ||
    prev.artist !== next.artist ||
    prev.album !== next.album ||
    prev.artworkUrl !== next.artworkUrl ||
    prev.durationMs !== next.durationMs
  );
}

function sanitizeMinInterval(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_MEDIA_SESSION_MIN_INTERVAL_MS;
  }
  return value >= 0 ? value : 0;
}

function readFn<T>(source: unknown, key: string): T | undefined {
  if (source === null || typeof source !== "object") return undefined;
  try {
    const value = (source as Record<string, unknown>)[key];
    return typeof value === "function" ? (value as T) : undefined;
  } catch {
    return undefined;
  }
}

export const NOOP_MEDIA_SESSION_CONTROLLER: MediaSessionController = {
  update(_state: unknown): boolean {
    return false;
  },
  flush(): boolean {
    return false;
  },
  handleAction(
    _action: MediaSessionAction,
    _payload?: { readonly positionMs?: number },
  ): boolean {
    return false;
  },
  clear(): void {
    // intentionally empty: unsupported surfaces stay silent
  },
  getSnapshot(): SerializedNowPlayingState | null {
    return null;
  },
  dispose(): void {
    // intentionally empty
  },
};

export function createMediaSessionController(
  options: MediaSessionOptions = {},
): MediaSessionController {
  const opts: MediaSessionOptions =
    options !== null && typeof options === "object" ? options : {};
  const host = opts.host ?? null;
  const minIntervalMs = sanitizeMinInterval(opts.minIntervalMs);

  const rawHandlers = opts.handlers;
  const onPlay = readFn<() => void>(rawHandlers, "onPlay");
  const onPause = readFn<() => void>(rawHandlers, "onPause");
  const onNext = readFn<() => void>(rawHandlers, "onNext");
  const onPrev = readFn<() => void>(rawHandlers, "onPrev");
  const onSeek = readFn<(positionMs: number) => void>(rawHandlers, "onSeek");

  const nowFn = readFn<() => number>(opts, "now");
  const clock = (): number => {
    if (nowFn) {
      try {
        const value = nowFn();
        if (typeof value === "number" && Number.isFinite(value)) return value;
      } catch {
        // fall through to wall clock
      }
    }
    return Date.now();
  };

  let lastSnapshot: SerializedNowPlayingState | null = null;
  let lastEmitAt: number | undefined;
  let pending: SerializedNowPlayingState | null = null;
  let disposed = false;

  const emit = (snapshot: SerializedNowPlayingState): void => {
    lastSnapshot = snapshot;
    lastEmitAt = clock();
    pending = null;
    if (!host) return;
    const setNowPlaying = readFn<
      (state: SerializedNowPlayingState) => void
    >(host, "setNowPlaying");
    if (!setNowPlaying) return;
    try {
      setNowPlaying.call(host, snapshot);
    } catch {
      // Throwing native bridges must never escape into playback/render paths.
    }
  };

  const invokeHandler = (fn: (() => void) | undefined): boolean => {
    if (!fn) return false;
    try {
      fn();
      return true;
    } catch {
      return true;
    }
  };

  const handleAction = (
    action: MediaSessionAction,
    payload?: { readonly positionMs?: number },
  ): boolean => {
    if (disposed) return false;
    switch (action) {
      case "play":
        return invokeHandler(onPlay);
      case "pause":
        return invokeHandler(onPause);
      case "next":
        return invokeHandler(onNext);
      case "prev":
        return invokeHandler(onPrev);
      case "seek": {
        if (!onSeek) return false;
        const rawPosition = readField(payload, "positionMs");
        if (
          typeof rawPosition !== "number" ||
          !Number.isFinite(rawPosition) ||
          rawPosition < 0
        ) {
          return false;
        }
        let positionMs = rawPosition;
        if (lastSnapshot && lastSnapshot.durationMs > 0) {
          if (positionMs > lastSnapshot.durationMs) {
            positionMs = lastSnapshot.durationMs;
          }
        }
        try {
          onSeek(positionMs);
        } catch {
          // swallow throwing handlers
        }
        return true;
      }
      default:
        return false;
    }
  };

  // Register safe wrapped handlers on the host when supported.
  if (host) {
    const setActionHandlers = readFn<
      (handlers: MediaSessionHandlers) => void
    >(host, "setActionHandlers");
    if (setActionHandlers) {
      const wrapped: MediaSessionHandlers = {
        onPlay: () => {
          handleAction("play");
        },
        onPause: () => {
          handleAction("pause");
        },
        onNext: () => {
          handleAction("next");
        },
        onPrev: () => {
          handleAction("prev");
        },
        onSeek: (positionMs: number) => {
          handleAction("seek", { positionMs });
        },
      };
      try {
        setActionHandlers.call(host, wrapped);
      } catch {
        // ignore registration failure
      }
    }
  }

  const update = (state: unknown): boolean => {
    if (disposed) return false;
    const next = serializeMediaSession(state);

    if (lastSnapshot && snapshotsEqual(lastSnapshot, next)) return false;
    if (pending && snapshotsEqual(pending, next)) return false;

    const immediate =
      lastSnapshot === null ||
      isTrackChange(lastSnapshot, next) ||
      lastSnapshot.playbackState !== next.playbackState;

    if (immediate) {
      emit(next);
      return true;
    }

    const timestamp = clock();
    if (
      lastEmitAt === undefined ||
      timestamp - lastEmitAt >= minIntervalMs
    ) {
      emit(next);
      return true;
    }

    pending = next;
    return false;
  };

  const flush = (): boolean => {
    if (disposed) return false;
    if (pending === null) return false;
    const snapshot = pending;
    emit(snapshot);
    return true;
  };

  const clear = (): void => {
    lastSnapshot = null;
    pending = null;
    lastEmitAt = undefined;
    if (!host) return;
    const clearFn = readFn<() => void>(host, "clear");
    if (!clearFn) return;
    try {
      clearFn.call(host);
    } catch {
      // swallow throwing bridge
    }
  };

  const getSnapshot = (): SerializedNowPlayingState | null => lastSnapshot;

  const dispose = (): void => {
    disposed = true;
    pending = null;
  };

  return { update, flush, handleAction, clear, getSnapshot, dispose };
}
