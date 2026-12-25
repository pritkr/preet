// Local desktop media bridge client (127.0.0.1:18923) + live YouTube Music re-exports.
// Zero node:* imports; compatible with both NSH QuickJS and Bun.

export {
  searchYouTubeMusic,
  fetchExploreYouTubeMusic,
  fetchStreamInfo,
  fetchUpNextQueue,
  fetchSyncedLyrics,
  parseLrcToLines,
} from "./ytmusic_live";

export type {
  YtMusicTrack,
  YtMusicExploreKind,
  YtMusicExploreItem,
  YtMusicExploreSection,
  YtMusicStreamInfo,
  FetchStreamInfoOptions,
  LiveLyricLine,
  LiveLyricsResult,
  FetchSyncedLyricsParams,
} from "./ytmusic_live";

const MEDIA_BRIDGE_URL = "http://127.0.0.1:18923";
const MEDIA_BRIDGE_TIMEOUT_MS = 8_000;
const MEDIA_BRIDGE_POLL_TIMEOUT_MS = 4_000;

export interface LiveBridgeActionResult {
  ok: boolean;
  error?: string;
}

export interface LivePlaybackStatus {
  playing: boolean;
  paused: boolean;
  positionMs: number;
  volumePct: number;
  backend: "mpv" | "ffplay" | "nsh" | "none";
  ended?: boolean;
  lastError?: string | null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function clampVolumePct(volumePct: number): number {
  if (!Number.isFinite(volumePct)) return 100;
  if (volumePct < 0) return 0;
  if (volumePct > 200) return 200;
  return Math.round(volumePct);
}

function clampPositionMs(positionMs: number): number {
  if (!Number.isFinite(positionMs) || positionMs < 0) return 0;
  return Math.round(positionMs);
}

function normalizeBridgeBackend(value: unknown): "mpv" | "ffplay" | "none" {
  return value === "mpv" || value === "ffplay" ? value : "none";
}

function normalizeStatusBackend(value: unknown): "mpv" | "ffplay" | "nsh" | "none" {
  return value === "mpv" || value === "ffplay" || value === "nsh" ? value : "none";
}

const SECRET_KEYS =
  "po_?token|pot|lsig|sig(?:nature)?|sapisidhash|__secure-[0-9a-z_-]*|sapisid|apisid|hsid|ssid|sidcc|sid|login_info|access_token|auth_token|refresh_token|id_token|token|api_?key|apikey|client_secret|key|secret|authorization";

function formatRedactedValue(prefix: string, value: string): string {
  if (value.startsWith('"') && value.endsWith('"')) return `${prefix}"[redacted]"`;
  if (value.startsWith("'") && value.endsWith("'")) return `${prefix}'[redacted]'`;
  return `${prefix}[redacted]`;
}

function redactErrorText(message: string): string {
  return message
    .replace(/https?:\/\/\S+/gi, "[redacted-url]")
    .replace(
      /\b(cookie["']?\s*[:=]\s*)("[^"]*"|'[^']*'|\[redacted(?:-url)?\]|[^\r\n]+)/gi,
      (_match, prefix: string, value: string) => formatRedactedValue(prefix, value)
    )
    .replace(
      new RegExp(
        `\\b((?:${SECRET_KEYS})["']?\\s*[:=]\\s*)(?:(?:bearer|basic)\\s+)?("[^"]*"|'[^']*'|\\[redacted(?:-url)?\\]|[^\\s,;\\]}]+)`,
        "gi"
      ),
      (_match, prefix: string, value: string) => formatRedactedValue(prefix, value)
    )
    .replace(/\b(sapisidhash\s+)(?:\[redacted(?:-url)?\]|[^\s,;"'\]]+)/gi, "$1[redacted]")
    .replace(/\b((?:bearer|basic)\s+)\S+/gi, "$1[redacted]")
    .replace(/\s+/g, " ")
    .trim();
}

async function fetchBridgeJson(
  path: string,
  init: RequestInit,
  timeoutMs: number
): Promise<{ res: Response; data: Record<string, unknown> | null; parseError: boolean } | null> {
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const timer =
    controller !== null
      ? setTimeout(() => {
          controller.abort();
        }, timeoutMs)
      : null;

  try {
    const requestInit: RequestInit = controller ? { ...init, signal: controller.signal } : init;
    const res = await fetch(`${MEDIA_BRIDGE_URL}${path}`, requestInit);
    let data: Record<string, unknown> | null = null;
    let parseError = false;
    try {
      data = asRecord(await res.json());
    } catch {
      if (controller?.signal.aborted) {
        return null;
      }
      parseError = true;
    }
    return { res, data, parseError };
  } catch {
    return null;
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
  }
}

async function postBridgeJson(
  path: string,
  body?: Record<string, unknown>,
  timeoutMs = MEDIA_BRIDGE_TIMEOUT_MS
): Promise<{ res: Response; data: Record<string, unknown> | null; parseError: boolean } | null> {
  return await fetchBridgeJson(
    path,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : "{}",
    },
    timeoutMs
  );
}

async function postBridgeAction(
  path: string,
  body?: Record<string, unknown>
): Promise<LiveBridgeActionResult> {
  const fetched = await postBridgeJson(path, body);
  if (!fetched) {
    return { ok: false, error: "Media bridge offline" };
  }

  const { res, data } = fetched;
  if (!res.ok || data?.ok === false) {
    const rawMsg =
      typeof data?.error === "string" && data.error.trim()
        ? data.error.trim()
        : `Media bridge error (HTTP ${res.status})`;
    const error = redactErrorText(rawMsg) || `Media bridge error (HTTP ${res.status})`;
    return { ok: false, error };
  }

  return { ok: true };
}

export async function checkMediaBridge(): Promise<{ ok: boolean; backend: "mpv" | "ffplay" | "none" }> {
  const fetched = await fetchBridgeJson("/health", { method: "GET" }, MEDIA_BRIDGE_POLL_TIMEOUT_MS);
  if (!fetched || !fetched.res.ok) return { ok: false, backend: "none" };
  if (fetched.parseError) return { ok: false, backend: "none" };
  const { data } = fetched;
  if (!data) return { ok: true, backend: "none" };
  const backend = normalizeBridgeBackend(data.backend);
  const ok = typeof data.ok === "boolean" ? data.ok : true;
  return { ok, backend };
}

export async function playStreamLive(
  url: string,
  volumePct: number,
  startMs?: number,
  hlsManifestUrl?: string,
  userAgent?: string,
  anonymousOnly?: boolean
): Promise<{ ok: boolean; backend: string; error?: string }> {
  const cleanUrl = typeof url === "string" ? url.trim() : "";
  const cleanHlsManifestUrl = typeof hlsManifestUrl === "string" ? hlsManifestUrl.trim() : "";
  if (!cleanUrl && !cleanHlsManifestUrl) {
    return { ok: false, backend: "none", error: "Missing stream URL" };
  }

  const payload: Record<string, unknown> = {
    url: cleanUrl,
    volumePct: clampVolumePct(volumePct),
  };
  if (typeof startMs === "number" && Number.isFinite(startMs) && startMs > 0) {
    payload.startMs = clampPositionMs(startMs);
  }
  if (cleanHlsManifestUrl) {
    payload.hlsManifestUrl = cleanHlsManifestUrl;
  }
  const cleanUserAgent = typeof userAgent === "string" ? userAgent.trim() : "";
  if (cleanUserAgent) {
    payload.userAgent = cleanUserAgent;
  }
  if (anonymousOnly === true) {
    payload.anonymousOnly = true;
  }

  const fetched = await postBridgeJson("/play", payload);
  if (!fetched) {
    return { ok: false, backend: "none", error: "Media bridge offline" };
  }

  const { res, data, parseError } = fetched;
  if (parseError) {
    return res.ok
      ? { ok: true, backend: "none" }
      : { ok: false, backend: "none", error: `Media bridge error (HTTP ${res.status})` };
  }

  if (!res.ok || data?.ok === false) {
    const rawMsg =
      typeof data?.error === "string" && data.error.trim()
        ? data.error.trim()
        : `Media bridge error (HTTP ${res.status})`;
    const error = redactErrorText(rawMsg) || `Media bridge error (HTTP ${res.status})`;
    return { ok: false, backend: "none", error };
  }
  const backend =
    typeof data?.backend === "string" && data.backend.trim() ? data.backend.trim() : "none";
  return { ok: true, backend };
}

export async function pauseLive(): Promise<LiveBridgeActionResult> {
  return await postBridgeAction("/pause");
}

export async function resumeLive(): Promise<LiveBridgeActionResult> {
  return await postBridgeAction("/resume");
}

export async function stopLive(): Promise<void> {
  await postBridgeJson("/stop");
}

export async function setVolumeLive(volumePct: number): Promise<LiveBridgeActionResult> {
  return await postBridgeAction("/volume", { volumePct: clampVolumePct(volumePct) });
}

export async function seekLive(positionMs: number): Promise<LiveBridgeActionResult> {
  return await postBridgeAction("/seek", { positionMs: clampPositionMs(positionMs) });
}

export async function getStatusLive(): Promise<LivePlaybackStatus | null> {
  const fetched = await fetchBridgeJson("/status", { method: "GET" }, MEDIA_BRIDGE_POLL_TIMEOUT_MS);
  if (!fetched || !fetched.res.ok || fetched.parseError || !fetched.data) return null;
  const { data } = fetched;
  return {
    playing: Boolean(data.playing),
    paused: Boolean(data.paused),
    positionMs: clampPositionMs(typeof data.positionMs === "number" ? data.positionMs : 0),
    volumePct: clampVolumePct(typeof data.volumePct === "number" ? data.volumePct : 100),
    backend: normalizeStatusBackend(data.backend),
    ended: Boolean(data.ended),
    lastError: typeof data.lastError === "string" ? redactErrorText(data.lastError) || null : null,
  };
}
