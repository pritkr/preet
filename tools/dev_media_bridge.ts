#!/usr/bin/env bun
/**
 * Optional localhost-only macOS dev audio playback bridge for Preet.
 *
 * Binds strictly to 127.0.0.1:18923. Thin router/entrypoint delegating to
 * `tools/bridge/*`. Zero external dependencies. Zero yt-dlp.
 */

import { redactAuthError } from "./auth_vault";
import { createLocalStore } from "./local_store";
import { cachePrefetch, getActiveSecretValues, initAuthState, probeStream, resolveUserAgent } from "./bridge/innertube_resolver";
import { BACKEND, forceKillAndCleanup, getStatus, pausePlayback, resumePlayback, seekToPosition, setVolumeLevel, spawnPlayback, stopChild } from "./bridge/mpv_engine";
import { clamp, getBridgeMeta, log, redactErrorText, redactUrl, state } from "./bridge/playback_state";
import { handleAuthRoute, handleStoreRoute } from "./bridge/routes_store_auth";
import { handleLocalStreamRequest } from "./bridge/stream_proxy";

const HOST = "127.0.0.1";
const PORT = 18923;
const MAX_BODY_BYTES = 16 * 1024;
const MAX_AUTH_BODY_BYTES = 512 * 1024;
const LOOPBACK_HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`, `[::1]:${PORT}`, "127.0.0.1", "localhost", "[::1]"]);

const store = createLocalStore();
let storeClosed = false;
initAuthState();

function resolveAllowedOrigin(origin: string | null): string | null {
  if (!origin || origin === "null") return null;
  try {
    const u = new URL(origin);
    const host = u.hostname.toLowerCase();
    return (u.protocol === "http:" || u.protocol === "https:") &&
      (host === "127.0.0.1" || host === "localhost" || host === "[::1]" || host === "::1")
      ? origin
      : null;
  } catch {
    return null;
  }
}

function corsHeaders(req: Request): Record<string, string> {
  const allowed = resolveAllowedOrigin(req.headers.get("origin"));
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Cache-Control": "no-store",
  };
  if (allowed) { headers["Access-Control-Allow-Origin"] = allowed; headers["Vary"] = "Origin"; }
  return headers;
}

const jsonResponse = (req: Request, status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", ...corsHeaders(req) } });

function isBlockedStreamHost(rawHost: string): boolean {
  let host = rawHost.toLowerCase();
  if (host.endsWith(".")) host = host.replace(/\.+$/, "");
  if (host === "localhost" || host.endsWith(".localhost")) return true;
  if (host.startsWith("[") && host.endsWith("]")) {
    const inner = host.slice(1, -1);
    if (inner === "::" || inner === "::1") return true;
    const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(inner);
    if (mapped) {
      const firstOctet = parseInt(mapped[1], 16) >> 8;
      if (firstOctet === 0 || firstOctet === 127) return true;
    }
    return false;
  }
  const octets = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!octets) return false;
  const parts = [Number(octets[1]), Number(octets[2]), Number(octets[3]), Number(octets[4])];
  if (parts.some((n) => n > 255)) return false;
  return parts[0] === 0 || parts[0] === 127;
}

function validateStreamUrl(raw: unknown): { ok: true; url: string } | { ok: false; error: string } {
  if (typeof raw !== "string" || raw.trim().length === 0) return { ok: false, error: "url must be a non-empty string" };
  if (/[\r\n\0]/.test(raw)) return { ok: false, error: "url contains invalid control characters" };
  let parsed: URL;
  try { parsed = new URL(raw); } catch { return { ok: false, error: "url is malformed" }; }
  if (parsed.protocol !== "https:") return { ok: false, error: "only https:// stream urls are allowed" };
  if (parsed.username || parsed.password) return { ok: false, error: "embedded credentials in url are not allowed" };
  if (isBlockedStreamHost(parsed.hostname)) {
    return { ok: false, error: "loopback stream urls are not allowed" };
  }
  return { ok: true, url: parsed.toString() };
}

async function readJsonBody(
  req: Request,
  maxBytes = MAX_BODY_BYTES,
): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; error: string }> {
  const lenHeader = req.headers.get("content-length");
  if (lenHeader && Number.isFinite(Number(lenHeader)) && Number(lenHeader) > maxBytes) {
    return { ok: false, error: "request body too large" };
  }
  const text = await req.text();
  if (Buffer.byteLength(text, "utf8") > maxBytes) return { ok: false, error: "request body too large" };
  if (text.trim().length === 0) return { ok: true, data: {} };
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { ok: false, error: "json body must be an object" };
    return { ok: true, data: parsed as Record<string, unknown> };
  } catch {
    return { ok: false, error: "invalid json body" };
  }
}

const routeHelpers = { json: jsonResponse, readJson: readJsonBody, maxAuthBodyBytes: MAX_AUTH_BODY_BYTES };

async function handleRoute(req: Request, url: URL, path: string): Promise<Response> {
  if (req.method === "GET" && path.startsWith("/_stream/")) {
    return handleLocalStreamRequest(req, path.slice("/_stream/".length), (p) => {
      void spawnPlayback(HOST, PORT, p.fallbackUrl, p.volumePct, p.positionMs, p.paused, {
        hlsManifestUrl: p.fallbackUrl, isHls: true, hlsFallbackAttempted: true, userAgent: p.userAgent, anonymousOnly: p.anonymousOnly,
      }).catch(() => {});
    });
  }
  if (req.method === "GET" && path === "/health") return jsonResponse(req, 200, { ok: true, backend: BACKEND, ...getBridgeMeta() });
  if (path.startsWith("/auth/")) {
    const res = await handleAuthRoute(req, path, routeHelpers);
    if (res) return res;
  }
  if (path.startsWith("/store/")) {
    const res = await handleStoreRoute(req, url, path, store, routeHelpers);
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
    if (!probe.ok) return jsonResponse(req, 502, { ok: false, error: probe.error });
    cachePrefetch({ url: validated.url, userAgent, anonymousOnly, ...probe, cachedAtMs: Date.now() });
    log(`prefetch cached url=${redactUrl(validated.url)} supportsRange=${probe.supportsRange}`);
    return jsonResponse(req, 200, { ok: true, cached: true, supportsRange: probe.supportsRange, totalSize: probe.totalSize, contentType: probe.contentType });
  }
  if (req.method === "GET" && path === "/status") return jsonResponse(req, 200, await getStatus());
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
    const rawUrl = body.data.url;
    const urlOmitted = rawUrl === undefined || rawUrl === null || (typeof rawUrl === "string" && rawUrl.trim().length === 0);
    let targetUrl: string;
    let isHls = false;
    let hlsFallbackAttempted = false;
    if (urlOmitted) {
      if (!hlsManifestUrl) return jsonResponse(req, 400, { ok: false, error: "url must be a non-empty string" });
      targetUrl = hlsManifestUrl; isHls = true; hlsFallbackAttempted = true;
    } else {
      const validated = validateStreamUrl(rawUrl);
      if (!validated.ok) return jsonResponse(req, 400, { ok: false, error: validated.error });
      targetUrl = validated.url;
    }
    const volumePct = typeof body.data.volumePct === "number" && Number.isFinite(body.data.volumePct) ? clamp(body.data.volumePct, 0, 200) : state.volumePct;
    const startMs = typeof body.data.startMs === "number" && Number.isFinite(body.data.startMs) ? Math.max(0, body.data.startMs) : 0;
    const started = await spawnPlayback(HOST, PORT, targetUrl, volumePct, startMs, false, {
      hlsManifestUrl, isHls, hlsFallbackAttempted, userAgent: resolveUserAgent(body.data.userAgent), anonymousOnly: body.data.anonymousOnly === true,
    });
    if (!started.ok) return jsonResponse(req, 502, { ok: false, error: started.error, ...(await getStatus()) });
    return jsonResponse(req, 200, { ok: true, ...(await getStatus()) });
  }
  if (req.method === "POST" && path === "/pause") { await pausePlayback(); return jsonResponse(req, 200, { ok: true, ...(await getStatus()) }); }
  if (req.method === "POST" && path === "/resume") {
    if (!state.playing) return jsonResponse(req, 409, { ok: false, error: state.lastError || "No active stream", ...(await getStatus()) });
    await resumePlayback();
    return jsonResponse(req, 200, { ok: true, ...(await getStatus()) });
  }
  if (req.method === "POST" && path === "/stop") { await stopChild(); log("stop"); return jsonResponse(req, 200, { ok: true, ...(await getStatus()) }); }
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
    await seekToPosition(HOST, PORT, Math.max(0, Math.round(body.data.positionMs)));
    return jsonResponse(req, 200, { ok: true, ...(await getStatus()) });
  }
  return jsonResponse(req, 404, { ok: false, error: "not found" });
}

const server = Bun.serve({
  hostname: HOST,
  port: PORT,
  idleTimeout: 255,
  async fetch(req: Request): Promise<Response> {
    if (!LOOPBACK_HOSTS.has((req.headers.get("host") || "").trim().toLowerCase())) {
      return new Response(JSON.stringify({ ok: false, error: "forbidden host" }), { status: 403, headers: { "Content-Type": "application/json; charset=utf-8" } });
    }
    const origin = req.headers.get("origin");
    if (origin && !resolveAllowedOrigin(origin)) {
      return new Response(JSON.stringify({ ok: false, error: "forbidden origin" }), { status: 403, headers: { "Content-Type": "application/json; charset=utf-8" } });
    }
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(req) });
    const url = new URL(req.url);
    try {
      return await handleRoute(req, url, url.pathname);
    } catch (err) {
      const redacted = redactAuthError(err instanceof Error ? err.message : String(err), getActiveSecretValues());
      log(`unhandled request error path=${url.pathname} reason=${redactErrorText(redacted) || "internal error"}`);
      return jsonResponse(req, 500, { ok: false, error: "internal error" });
    }
  },
});

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  log(`shutting down on ${signal}`);
  server.stop(true);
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
