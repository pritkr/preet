#!/usr/bin/env bun
/**
 * Optional localhost-only macOS dev audio playback bridge for Preet.
 *
 * Binds strictly to 127.0.0.1 (default port 18923) and requires a per-session
 * bearer token (PREET_BRIDGE_TOKEN) on every route except GET /health and CORS
 * preflight OPTIONS. Thin router/entrypoint delegating to `tools/bridge/*`.
 * Zero external dependencies. Zero yt-dlp.
 */

import { redactAuthError } from "./auth_vault";
import { createLocalStore } from "./local_store";
import {
  authSession,
  cachePrefetch,
  getActiveSecretValues,
  initAuthState,
  probeStream,
  resolveUserAgent,
  sampleArtworkPalette,
  syncFromMacOsWebKitCookies,
} from "./bridge/innertube_resolver";
import {
  BACKEND,
  forceKillAndCleanup,
  getStatus,
  isValidYouTubeVideoId,
  pausePlayback,
  queueNextUrl,
  resumePlayback,
  seekToPosition,
  setAudioQuality,
  setCrossfadeMs,
  setEqualizerBands,
  setGapless,
  setMuted,
  setNormalize,
  setSpeed,
  setVolumeLevel,
  shouldUseYtdlpBuffer,
  spawnPlayback,
  stopChild,
} from "./bridge/mpv_engine";
import { clamp, getBridgeMeta, isValidAudioQuality, log, redactErrorText, redactUrl, resolveStreamMode, state } from "./bridge/playback_state";
import { handleAuthRoute, handleStoreRoute } from "./bridge/routes_store_auth";
import { createLocalLibraryRouter } from "./bridge/routes_local";
import { createSubscriptionsRouter } from "./bridge/routes_subscriptions";
import { createWatchRouter } from "./bridge/routes_watch";
import { createDownloadsRouter } from "./bridge/routes_downloads";
import {
  buildCorsHeaders,
  DEFAULT_BRIDGE_HOST,
  evaluateRequestGate,
  parseBridgePort,
  resolveAllowedOrigin,
  validateBridgeToken,
  validateStreamUrl,
} from "./bridge/security";
import { createOfflineDownloadManager, isValidOfflineVideoId } from "./bridge/offline_downloads";
import { createOsMediaSessionAdapter } from "./bridge/os_media_session";
import { handleLocalStreamRequest } from "./bridge/stream_proxy";

const tokenCheck = validateBridgeToken(process.env.PREET_BRIDGE_TOKEN);
if (!tokenCheck.ok) {
  process.stderr.write(`[dev_media_bridge] refusing to start: ${tokenCheck.error}\n`);
  process.exit(1);
}
const BRIDGE_TOKEN: string = tokenCheck.token;

const portCheck = parseBridgePort(process.env.PREET_BRIDGE_PORT);
if (!portCheck.ok) {
  process.stderr.write(`[dev_media_bridge] refusing to start: ${portCheck.error}\n`);
  process.exit(1);
}

const HOST = DEFAULT_BRIDGE_HOST;
const PORT = portCheck.port;
const MAX_BODY_BYTES = 16 * 1024;
const MAX_AUTH_BODY_BYTES = 512 * 1024;

const store = createLocalStore();
const offlineDownloads = createOfflineDownloadManager({ store, onLog: log });
const localLibraryRouter = createLocalLibraryRouter();
const subscriptionsRouter = createSubscriptionsRouter();
const watchRouter = createWatchRouter();
const downloadsRouter = createDownloadsRouter({ manager: offlineDownloads, onLog: log });
const osMediaSession = createOsMediaSessionAdapter();
osMediaSession.onRemoteCommand((cmd) => {
  if (cmd.type === "play") {
    if (state.playing) {
      void resumePlayback().then(() => {
        osMediaSession.publishPlaybackState("playing");
      });
    }
  } else if (cmd.type === "pause") {
    void pausePlayback().then(() => {
      osMediaSession.publishPlaybackState("paused");
    });
  } else if (cmd.type === "toggle") {
    if (!state.playing) return;
    if (state.paused) {
      void resumePlayback().then(() => {
        osMediaSession.publishPlaybackState("playing");
      });
    } else {
      void pausePlayback().then(() => {
        osMediaSession.publishPlaybackState("paused");
      });
    }
  } else if (cmd.type === "seek") {
    void seekToPosition(HOST, PORT, cmd.positionMs).then(() => {
      osMediaSession.publishPlaybackState(state.paused ? "paused" : state.playing ? "playing" : "stopped", cmd.positionMs);
    });
  } else if (cmd.type === "stop") {
    void stopChild().then(() => {
      osMediaSession.publishPlaybackState("stopped", 0);
    });
  }
});
let storeClosed = false;
initAuthState();
if (authSession.cookies.length === 0 && process.platform === "darwin") {
  void syncFromMacOsWebKitCookies().catch(() => {});
}

function corsHeaders(req: Request): Record<string, string> {
  return buildCorsHeaders(resolveAllowedOrigin(req.headers.get("origin")));
}

const jsonResponse = (
  req: Request,
  status: number,
  body: unknown,
  extraHeaders: Record<string, string> = {},
): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...corsHeaders(req),
      ...extraHeaders,
    },
  });

function isAcceptableJsonContentType(raw: string | null): boolean {
  if (raw === null || raw.trim() === "") return true;
  const mediaType = raw.split(";")[0]!.trim().toLowerCase();
  return mediaType === "application/json" || mediaType.endsWith("+json");
}

async function readJsonBody(
  req: Request,
  maxBytes = MAX_BODY_BYTES,
): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; error: string }> {
  const lenHeader = req.headers.get("content-length");
  if (lenHeader && Number.isFinite(Number(lenHeader)) && Number(lenHeader) > maxBytes) {
    return { ok: false, error: "request body too large" };
  }
  if (!req.body) return { ok: true, data: {} };

  // Read with a hard byte cap so chunked or mis-sized bodies cannot exhaust memory.
  const reader = req.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let totalBytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        try {
          await reader.cancel();
        } catch {
          // ignore cancel errors
        }
        return { ok: false, error: "request body too large" };
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
  } catch {
    return { ok: false, error: "unable to read request body" };
  }

  if (text.trim().length === 0) return { ok: true, data: {} };
  if (!isAcceptableJsonContentType(req.headers.get("content-type"))) {
    return { ok: false, error: "unsupported content-type; expected application/json" };
  }
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { ok: false, error: "json body must be an object" };
    return { ok: true, data: parsed as Record<string, unknown> };
  } catch {
    return { ok: false, error: "invalid json body" };
  }
}

const routeHelpers = { json: jsonResponse, readJson: readJsonBody, maxAuthBodyBytes: MAX_AUTH_BODY_BYTES };
const localRouteHelpers = { json: jsonResponse, readJson: readJsonBody, corsHeaders };

function probeFailureStatus(probe: { code?: string; upstreamStatus?: number }): number {
  if (probe.upstreamStatus === 416) return 416;
  if (probe.code === "rate_limited") return 503;
  if (probe.code === "timeout") return 504;
  return 502;
}

async function handleRoute(req: Request, url: URL, path: string): Promise<Response> {
  if ((req.method === "GET" || req.method === "HEAD") && path.startsWith("/_stream/")) {
    return handleLocalStreamRequest(req, path.slice("/_stream/".length), (p) => {
      void spawnPlayback(HOST, PORT, p.fallbackUrl, p.volumePct, p.positionMs, p.paused, {
        hlsManifestUrl: p.fallbackUrl, isHls: true, hlsFallbackAttempted: true, userAgent: p.userAgent, anonymousOnly: p.anonymousOnly,
      }).catch(() => {});
    });
  }
  if (req.method === "GET" && path === "/health") {
    const meta = getBridgeMeta();
    return jsonResponse(req, 200, {
      ok: true,
      backend: BACKEND,
      bridgeEpochId: meta.bridgeEpochId,
      committedQueueRev: meta.committedQueueRev,
    });
  }
  if (path.startsWith("/auth/")) {
    const res = await handleAuthRoute(req, path, routeHelpers);
    if (res) return res;
  }
  if (path.startsWith("/store/")) {
    const res = await handleStoreRoute(req, url, path, store, routeHelpers);
    if (res) return res;
  }
  if (path.startsWith("/local/")) {
    const res = await localLibraryRouter.handleLocalRoute(req, path, localRouteHelpers);
    if (res) return res;
  }
  if (path === "/subscriptions" || path.startsWith("/subscriptions/")) {
    const res = await subscriptionsRouter.handleSubscriptionsRoute(req, path, routeHelpers);
    if (res) {
      const headers = new Headers(res.headers);
      for (const [k, v] of Object.entries(corsHeaders(req))) {
        if (!headers.has(k)) headers.set(k, v);
      }
      return new Response(res.body, { status: res.status, headers });
    }
  }
  if (path.startsWith("/watch/")) {
    const res = await watchRouter.handleWatchRoute(req, path, localRouteHelpers);
    if (res) return res;
  }
  if (req.method === "POST" && path === "/downloads/start") {
    const body = await readJsonBody(req);
    if (!body.ok) return jsonResponse(req, 400, { ok: false, error: body.error });
    const rawTrack = body.data.track;
    if (!rawTrack || typeof rawTrack !== "object" || Array.isArray(rawTrack)) {
      return jsonResponse(req, 400, { ok: false, error: "track must be an object" });
    }
    const t = rawTrack as Record<string, unknown>;
    if (!isValidOfflineVideoId(t.videoId)) {
      return jsonResponse(req, 400, { ok: false, error: "invalid videoId" });
    }
    const quality = body.data.quality === undefined ? undefined : isValidAudioQuality(body.data.quality) ? body.data.quality : null;
    if (quality === null) {
      return jsonResponse(req, 400, { ok: false, error: "quality must be low, medium, high, or opus" });
    }
    const rawStreamUrl = body.data.streamUrl;
    let streamUrl: string | undefined;
    if (rawStreamUrl !== undefined && rawStreamUrl !== null && rawStreamUrl !== "") {
      const validated = validateStreamUrl(rawStreamUrl);
      if (!validated.ok) return jsonResponse(req, 400, { ok: false, error: validated.error });
      streamUrl = validated.url;
    }
    const durationMs =
      typeof t.durationMs === "number" && Number.isFinite(t.durationMs) && t.durationMs >= 0
        ? Math.floor(t.durationMs)
        : typeof t.durationSec === "number" && Number.isFinite(t.durationSec) && t.durationSec > 0
          ? Math.floor(t.durationSec * 1000)
          : null;
    const result = offlineDownloads.startDownload(
      {
        videoId: t.videoId,
        title: typeof t.title === "string" ? t.title : null,
        artist: typeof t.artist === "string" ? t.artist : null,
        album: typeof t.album === "string" ? t.album : null,
        thumbnailUrl: typeof t.thumbnailUrl === "string" ? t.thumbnailUrl : typeof t.artworkUrl === "string" ? t.artworkUrl : null,
        durationMs,
      },
      { quality, streamUrl },
    );
    if (!result.ok) {
      return jsonResponse(req, result.status, { ok: false, error: result.error });
    }
    return jsonResponse(req, 202, { ok: true, record: result.record });
  }
  if (path === "/downloads" || path.startsWith("/downloads/")) {
    const res = await downloadsRouter.handleDownloadsRoute(req, path, localRouteHelpers);
    if (res) return res;
  }
  if (req.method === "POST" && path === "/prefetch") {
    const body = await readJsonBody(req);
    if (!body.ok) return jsonResponse(req, 400, { ok: false, error: body.error });
    const validated = validateStreamUrl(body.data.url);
    if (!validated.ok) return jsonResponse(req, 400, { ok: false, error: validated.error });
    const userAgent = resolveUserAgent(body.data.userAgent);
    const anonymousOnly = body.data.anonymousOnly === true;
    const probe = await probeStream(validated.url, userAgent, anonymousOnly);
    if (!probe.ok) {
      return jsonResponse(req, probeFailureStatus(probe), {
        ok: false,
        error: probe.error,
        code: probe.code,
        ...(probe.upstreamStatus !== undefined ? { upstreamStatus: probe.upstreamStatus } : {}),
      });
    }
    cachePrefetch({ url: validated.url, userAgent, anonymousOnly, ...probe, cachedAtMs: Date.now() });
    log(`prefetch cached url=${redactUrl(validated.url)} supportsRange=${probe.supportsRange}`);
    return jsonResponse(req, 200, { ok: true, cached: true, supportsRange: probe.supportsRange, totalSize: probe.totalSize, contentType: probe.contentType });
  }
  if (req.method === "GET" && path === "/artwork/palette") {
    const rawArtUrl = url.searchParams.get("url") ?? "";
    const result = await sampleArtworkPalette(rawArtUrl);
    if (!result.ok) {
      return jsonResponse(req, result.status, { ok: false, error: result.error });
    }
    return jsonResponse(req, 200, { ok: true, seeds: result.seeds, cached: result.cached });
  }
  if (req.method === "GET" && path === "/status") return jsonResponse(req, 200, await getStatus());
  if (req.method === "POST" && path === "/queue-next") {
    const body = await readJsonBody(req);
    if (!body.ok) return jsonResponse(req, 400, { ok: false, error: body.error });
    const rawVideoId = body.data.videoId;
    const videoId = isValidYouTubeVideoId(rawVideoId) ? rawVideoId.trim() : null;
    const offlineFilePath = videoId ? offlineDownloads.getCompletedFilePath(videoId) : null;
    if (offlineFilePath) {
      const result = await queueNextUrl(offlineFilePath, {
        videoId: null,
        userAgent: resolveUserAgent(body.data.userAgent),
        anonymousOnly: true,
        host: HOST,
        port: PORT,
      });
      return jsonResponse(req, 200, { ok: true, source: "offline", ...result });
    }
    const rawUrl = body.data.url;
    if (rawUrl === null && !videoId) {
      await queueNextUrl(null);
      return jsonResponse(req, 200, { ok: true, queued: false });
    }
    let nextUrl: string | null = null;
    if (videoId && shouldUseYtdlpBuffer(videoId, resolveStreamMode())) {
      nextUrl = `https://www.youtube.com/watch?v=${videoId}`;
    } else if (typeof rawUrl === "string" && rawUrl.trim().length > 0) {
      const validated = validateStreamUrl(rawUrl);
      if (!validated.ok) return jsonResponse(req, 400, { ok: false, error: validated.error });
      nextUrl = validated.url;
    }
    if (!nextUrl) {
      return jsonResponse(req, 400, { ok: false, error: "url must be a non-empty string" });
    }
    const result = await queueNextUrl(nextUrl, {
      videoId,
      userAgent: resolveUserAgent(body.data.userAgent),
      anonymousOnly: body.data.anonymousOnly === true,
      host: HOST,
      port: PORT,
    });
    return jsonResponse(req, 200, { ok: true, ...result });
  }
  if (req.method === "POST" && path === "/play") {
    const body = await readJsonBody(req);
    if (!body.ok) return jsonResponse(req, 400, { ok: false, error: body.error });
    let hlsManifestUrl: string | null = null;
    const rawHls = body.data.hlsManifestUrl;
    if (rawHls !== undefined && rawHls !== null && !(typeof rawHls === "string" && rawHls.trim().length === 0)) {
      const validatedHls = validateStreamUrl(rawHls);
      if (!validatedHls.ok) return jsonResponse(req, 400, { ok: false, error: `hlsManifestUrl: ${validatedHls.error}` });
      hlsManifestUrl = validatedHls.url;
    }
    const rawVideoId = body.data.videoId;
    const videoId = isValidYouTubeVideoId(rawVideoId) ? rawVideoId.trim() : null;
    const volumePct = typeof body.data.volumePct === "number" && Number.isFinite(body.data.volumePct) ? clamp(body.data.volumePct, 0, 200) : state.volumePct;
    const startMs = typeof body.data.startMs === "number" && Number.isFinite(body.data.startMs) ? Math.max(0, body.data.startMs) : 0;
    const offlineFilePath = videoId ? offlineDownloads.getCompletedFilePath(videoId) : null;
    if (offlineFilePath) {
      // Pass isHls=true, hlsFallbackAttempted=true, videoId=null so mpv_engine skips
      // remote probeStream and plays the local .m4a directly.
      const started = await spawnPlayback(HOST, PORT, offlineFilePath, volumePct, startMs, false, {
        hlsManifestUrl: null, videoId: null, isHls: true, hlsFallbackAttempted: true, userAgent: resolveUserAgent(body.data.userAgent), anonymousOnly: true,
      });
      if (!started.ok) return jsonResponse(req, 502, { ok: false, error: started.error, ...(await getStatus()) });
      osMediaSession.publishMetadata({ trackId: videoId, title: "", artist: "", artworkUrl: null, canSeek: true });
      osMediaSession.publishPlaybackState("playing", startMs);
      return jsonResponse(req, 200, { ok: true, source: "offline", ...(await getStatus()) });
    }
    const rawUrl = body.data.url;
    const urlOmitted = rawUrl === undefined || rawUrl === null || (typeof rawUrl === "string" && rawUrl.trim().length === 0);
    const streamMode = resolveStreamMode();
    let targetUrl: string;
    let isHls = false;
    let hlsFallbackAttempted = false;
    if (videoId && shouldUseYtdlpBuffer(videoId, streamMode)) {
      targetUrl = `https://www.youtube.com/watch?v=${videoId}`;
    } else if (hlsManifestUrl) {
      // Prefer HLS manifest when available: googlevideo.com enforces HTTP 403 at
      // 1 MiB (1048576 bytes) on direct progressive Range requests for many tracks,
      // while IOS HLS manifests stream full audio cleanly in mpv.
      targetUrl = hlsManifestUrl; isHls = true; hlsFallbackAttempted = true;
    } else if (urlOmitted) {
      return jsonResponse(req, 400, { ok: false, error: "url must be a non-empty string" });
    } else {
      const validated = validateStreamUrl(rawUrl);
      if (!validated.ok) return jsonResponse(req, 400, { ok: false, error: validated.error });
      targetUrl = validated.url;
    }
    const started = await spawnPlayback(HOST, PORT, targetUrl, volumePct, startMs, false, {
      hlsManifestUrl, videoId, isHls, hlsFallbackAttempted, userAgent: resolveUserAgent(body.data.userAgent), anonymousOnly: body.data.anonymousOnly === true,
    });
    if (!started.ok) return jsonResponse(req, 502, { ok: false, error: started.error, ...(await getStatus()) });
    osMediaSession.publishMetadata({ trackId: videoId, title: "", artist: "", artworkUrl: null, canSeek: true });
    osMediaSession.publishPlaybackState("playing", startMs);
    return jsonResponse(req, 200, { ok: true, ...(await getStatus()) });
  }
  if (req.method === "POST" && path === "/pause") {
    await pausePlayback();
    osMediaSession.publishPlaybackState("paused");
    return jsonResponse(req, 200, { ok: true, ...(await getStatus()) });
  }
  if (req.method === "POST" && path === "/resume") {
    if (!state.playing) return jsonResponse(req, 409, { ok: false, error: state.lastError || "No active stream", ...(await getStatus()) });
    await resumePlayback();
    osMediaSession.publishPlaybackState("playing");
    return jsonResponse(req, 200, { ok: true, ...(await getStatus()) });
  }
  if (req.method === "POST" && path === "/stop") {
    await stopChild();
    osMediaSession.publishPlaybackState("stopped", 0);
    log("stop");
    return jsonResponse(req, 200, { ok: true, ...(await getStatus()) });
  }
  if (req.method === "POST" && path === "/volume") {
    const body = await readJsonBody(req);
    if (!body.ok) return jsonResponse(req, 400, { ok: false, error: body.error });
    if (typeof body.data.volumePct !== "number" || !Number.isFinite(body.data.volumePct)) return jsonResponse(req, 400, { ok: false, error: "volumePct must be a finite number" });
    await setVolumeLevel(HOST, PORT, clamp(body.data.volumePct, 0, 200));
    return jsonResponse(req, 200, { ok: true, ...(await getStatus()) });
  }
  if (req.method === "POST" && path === "/seek") {
    const body = await readJsonBody(req);
    if (!body.ok) return jsonResponse(req, 400, { ok: false, error: body.error });
    if (typeof body.data.positionMs !== "number" || !Number.isFinite(body.data.positionMs)) return jsonResponse(req, 400, { ok: false, error: "positionMs must be a finite number" });
    const seekPosMs = Math.max(0, Math.round(body.data.positionMs));
    await seekToPosition(HOST, PORT, seekPosMs);
    osMediaSession.publishPlaybackState(state.paused ? "paused" : state.playing ? "playing" : "stopped", seekPosMs);
    return jsonResponse(req, 200, { ok: true, ...(await getStatus()) });
  }
  if (req.method === "POST" && path === "/mute") {
    const body = await readJsonBody(req);
    if (!body.ok) return jsonResponse(req, 400, { ok: false, error: body.error });
    if (typeof body.data.muted !== "boolean") return jsonResponse(req, 400, { ok: false, error: "muted must be a boolean" });
    await setMuted(HOST, PORT, body.data.muted);
    return jsonResponse(req, 200, { ok: true, ...(await getStatus()) });
  }
  if (req.method === "POST" && path === "/speed") {
    const body = await readJsonBody(req);
    if (!body.ok) return jsonResponse(req, 400, { ok: false, error: body.error });
    if (typeof body.data.speed !== "number" || !Number.isFinite(body.data.speed)) return jsonResponse(req, 400, { ok: false, error: "speed must be a finite number" });
    await setSpeed(HOST, PORT, body.data.speed);
    return jsonResponse(req, 200, { ok: true, ...(await getStatus()) });
  }
  if (req.method === "POST" && path === "/eq") {
    const body = await readJsonBody(req);
    if (!body.ok) return jsonResponse(req, 400, { ok: false, error: body.error });
    if (!Array.isArray(body.data.bands)) return jsonResponse(req, 400, { ok: false, error: "bands must be an array" });
    await setEqualizerBands(HOST, PORT, body.data.bands);
    return jsonResponse(req, 200, { ok: true, ...(await getStatus()) });
  }
  if (req.method === "POST" && path === "/normalize") {
    const body = await readJsonBody(req);
    if (!body.ok) return jsonResponse(req, 400, { ok: false, error: body.error });
    if (typeof body.data.enabled !== "boolean") return jsonResponse(req, 400, { ok: false, error: "enabled must be a boolean" });
    await setNormalize(HOST, PORT, body.data.enabled);
    return jsonResponse(req, 200, { ok: true, ...(await getStatus()) });
  }
  if (req.method === "POST" && path === "/gapless") {
    const body = await readJsonBody(req);
    if (!body.ok) return jsonResponse(req, 400, { ok: false, error: body.error });
    if (typeof body.data.enabled !== "boolean") return jsonResponse(req, 400, { ok: false, error: "enabled must be a boolean" });
    await setGapless(body.data.enabled);
    return jsonResponse(req, 200, { ok: true, ...(await getStatus()) });
  }
  if (req.method === "POST" && path === "/crossfade") {
    const body = await readJsonBody(req);
    if (!body.ok) return jsonResponse(req, 400, { ok: false, error: body.error });
    if (typeof body.data.crossfadeMs !== "number" || !Number.isFinite(body.data.crossfadeMs)) return jsonResponse(req, 400, { ok: false, error: "crossfadeMs must be a finite number" });
    setCrossfadeMs(body.data.crossfadeMs);
    return jsonResponse(req, 200, { ok: true, ...(await getStatus()) });
  }
  if (req.method === "POST" && path === "/quality") {
    const body = await readJsonBody(req);
    if (!body.ok) return jsonResponse(req, 400, { ok: false, error: body.error });
    if (!isValidAudioQuality(body.data.quality)) return jsonResponse(req, 400, { ok: false, error: "quality must be low, medium, high, or opus" });
    setAudioQuality(body.data.quality);
    return jsonResponse(req, 200, { ok: true, ...(await getStatus()) });
  }
  const allowedMethods: Record<string, string> = {
    "/health": "GET",
    "/status": "GET",
    "/artwork/palette": "GET",
    "/downloads/start": "POST",
    "/prefetch": "POST",
    "/queue-next": "POST",
    "/play": "POST",
    "/pause": "POST",
    "/resume": "POST",
    "/stop": "POST",
    "/volume": "POST",
    "/seek": "POST",
    "/mute": "POST",
    "/speed": "POST",
    "/eq": "POST",
    "/normalize": "POST",
    "/gapless": "POST",
    "/crossfade": "POST",
    "/quality": "POST",
    "/auth/status": "GET",
    "/auth/personalization": "GET",
    "/auth/import": "POST",
    "/auth/device-code": "POST",
    "/auth/device-code/poll": "POST",
    "/auth/oauth/refresh": "POST",
    "/auth/import-webview": "POST",
    "/auth/refresh": "POST",
    "/auth/switch-channel": "POST",
    "/auth/signout": "POST",
    "/auth/innertube": "POST",
    "/store/likes": "GET",
    "/store/likes/toggle": "POST",
    "/store/playlists": "GET, POST",
    "/store/history": "GET, POST, DELETE",
    "/store/queue": "GET, POST, PUT",
    "/store/downloads": "GET",
    "/store/settings": "GET, POST",
  };
  const allow = Object.prototype.hasOwnProperty.call(allowedMethods, path) ? allowedMethods[path] : undefined;
  if (allow) {
    return jsonResponse(req, 405, { ok: false, error: "method not allowed" }, { Allow: allow });
  }
  return jsonResponse(req, 404, { ok: false, error: "not found" });
}

let server: ReturnType<typeof Bun.serve> | null = null;
try {
  server = Bun.serve({
    hostname: HOST,
    port: PORT,
    idleTimeout: 255,
    async fetch(req: Request): Promise<Response> {
      let url: URL;
      try {
        url = new URL(req.url);
      } catch {
        return jsonResponse(req, 400, { ok: false, error: "invalid request url" });
      }
      const gate = evaluateRequestGate(
        {
          method: req.method,
          pathname: url.pathname,
          origin: req.headers.get("origin"),
          authorization: req.headers.get("authorization"),
          host: req.headers.get("host"),
        },
        BRIDGE_TOKEN,
        PORT,
      );
      if (!gate.ok) {
        const extra: Record<string, string> = gate.wwwAuthenticate
          ? { "WWW-Authenticate": gate.wwwAuthenticate }
          : {};
        return jsonResponse(req, gate.status, { ok: false, error: gate.error }, extra);
      }
      if (req.method === "OPTIONS") {
        return new Response(null, { status: 204, headers: corsHeaders(req) });
      }
      try {
        return await handleRoute(req, url, url.pathname);
      } catch (err) {
        const redacted = redactAuthError(err instanceof Error ? err.message : String(err), getActiveSecretValues());
        log(`unhandled request error path=${url.pathname} reason=${redactErrorText(redacted) || "internal error"}`);
        return jsonResponse(req, 500, { ok: false, error: "internal error" });
      }
    },
  });
} catch (err) {
  const reason = redactErrorText(err instanceof Error ? err.message : String(err)) || "bind failed";
  process.stderr.write(`[dev_media_bridge] failed to bind ${HOST}:${PORT}: ${reason}\n`);
  process.exit(1);
}

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  log(`shutting down on ${signal}`);
  try { server?.stop(true); } catch { /* ignore */ }
  osMediaSession.dispose();
  await offlineDownloads.shutdown();
  await stopChild();
  if (!storeClosed) { storeClosed = true; try { store.close(); } catch { /* ignore */ } }
  process.exit(0);
}

process.on("unhandledRejection", (reason) => {
  const redacted = redactAuthError(reason instanceof Error ? reason.message : String(reason), getActiveSecretValues());
  log(`unhandledRejection: ${redactErrorText(redacted) || "unknown"}`);
});
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("exit", forceKillAndCleanup);

log(`listening on http://${HOST}:${PORT} (backend=${BACKEND})`);
