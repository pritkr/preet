/**
 * `/auth/*` and `/store/*` HTTP route handlers delegating to `tools/auth_vault.ts`
 * and `tools/local_store.ts` with strict secret redaction and auth isolation.
 */

import { type SanitizedAuthStatus, type StoredCookie, parseCookies, redactAuthError, verifyAccountMenu } from "../auth_vault";
import { type LocalStore, type TrackInput } from "../local_store";
import { ALLOWED_INNERTUBE_ENDPOINTS, authSession, clearAuthenticatedSession, persistVault, proxyInnertubeRequest } from "./innertube_resolver";
import { stopChild } from "./mpv_engine";
import { bumpCommittedQueueRev, getBridgeMeta, log, redactErrorText, state } from "./playback_state";

export interface RouteHelpers {
  json: (req: Request, status: number, body: unknown) => Response;
  readJson: (req: Request, maxBytes?: number) => Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; error: string }>;
  maxAuthBodyBytes: number;
}

const decodeId = (raw: string): string | null => { try { return decodeURIComponent(raw); } catch { return null; } };
const isTrackObj = (v: unknown): v is TrackInput => Boolean(v && typeof v === "object" && !Array.isArray(v));
const errText = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export async function handleAuthRoute(req: Request, path: string, h: RouteHelpers): Promise<Response | null> {
  if (req.method === "GET" && path === "/auth/status") return h.json(req, 200, { ok: true, ...authSession.status });

  if (req.method === "POST" && path === "/auth/import") {
    const body = await h.readJson(req, h.maxAuthBodyBytes);
    if (!body.ok) return h.json(req, 400, { ok: false, error: body.error, code: "bad_request" });
    const { kind, payload } = body.data;
    if (kind !== "netscape_file" && kind !== "raw_cookie" && kind !== "json") {
      return h.json(req, 400, { ok: false, error: "kind must be netscape_file, raw_cookie, or json", code: "invalid_kind" });
    }
    if (typeof payload !== "string" || payload.trim().length === 0) {
      return h.json(req, 400, { ok: false, error: "payload must be a non-empty string", code: "invalid_payload" });
    }
    let parsedCookies: StoredCookie[];
    try { parsedCookies = parseCookies(kind, payload); } catch (err) {
      return h.json(req, 400, { ok: false, error: redactAuthError(errText(err)), code: "invalid_cookies" });
    }
    if (parsedCookies.length === 0) return h.json(req, 400, { ok: false, error: "no valid cookies found", code: "invalid_cookies" });
    const myGen = ++authSession.generation;
    let verified: SanitizedAuthStatus;
    try { verified = await verifyAccountMenu(parsedCookies, undefined); } catch (err) {
      return h.json(req, 502, { ok: false, error: redactAuthError(errText(err), parsedCookies.map((c) => c.value)), code: "error" });
    }
    if (myGen !== authSession.generation) return h.json(req, 409, { ok: false, error: "auth state changed concurrently", code: "conflict" });
    if (verified.mode !== "authenticated" || verified.health !== "ok") {
      return h.json(req, 401, { ok: false, error: "cookie verification failed or session expired", code: "expired" });
    }
    const nextSyncId = verified.channels.find((c) => c.active)?.dataSyncId;
    const saved = persistVault(parsedCookies, nextSyncId, verified);
    if (!saved.ok) return h.json(req, 500, { ok: false, error: saved.error, code: "vault_write_failed" });
    Object.assign(authSession, { cookies: parsedCookies, dataSyncId: nextSyncId, status: verified });
    log(`auth import ok (cookies=${authSession.cookies.length})`);
    return h.json(req, 200, { ok: true, ...authSession.status });
  }

  if (req.method === "POST" && path === "/auth/refresh") {
    if (authSession.cookies.length === 0) return h.json(req, 200, { ok: true, ...authSession.status });
    const { generation: myGen, cookies, dataSyncId: syncId } = authSession;
    let verified: SanitizedAuthStatus;
    try { verified = await verifyAccountMenu(cookies, syncId); } catch (err) {
      log("auth refresh failed health=error");
      return h.json(req, 502, { ok: false, error: redactAuthError(errText(err), cookies.map((c) => c.value)), code: "error", ...authSession.status });
    }
    if (myGen !== authSession.generation) return h.json(req, 409, { ok: false, error: "auth state changed concurrently", code: "conflict" });
    if (verified.health === "expired" || verified.mode !== "authenticated") {
      authSession.status = { ...authSession.status, health: "expired" };
      persistVault(cookies, syncId, authSession.status);
      log("auth refresh failed health=expired");
      return h.json(req, 401, { ok: false, error: "session expired", code: "expired", ...authSession.status });
    }
    authSession.status = verified;
    persistVault(cookies, syncId, authSession.status);
    log("auth refresh ok");
    return h.json(req, 200, { ok: true, ...authSession.status });
  }

  if (req.method === "POST" && path === "/auth/switch-channel") {
    const body = await h.readJson(req);
    if (!body.ok) return h.json(req, 400, { ok: false, error: body.error, code: "bad_request" });
    if (authSession.cookies.length === 0) return h.json(req, 401, { ok: false, error: "not signed in", code: "unauthenticated" });
    const rawSyncId = body.data.dataSyncId;
    let nextSyncId: string | undefined;
    if (rawSyncId !== undefined && rawSyncId !== null) {
      if (typeof rawSyncId !== "string") return h.json(req, 400, { ok: false, error: "dataSyncId must be a string or null", code: "invalid_channel" });
      nextSyncId = rawSyncId.trim().length > 0 ? rawSyncId.trim() : undefined;
    }
    const myGen = ++authSession.generation;
    const cookies = authSession.cookies;
    let verified: SanitizedAuthStatus;
    try { verified = await verifyAccountMenu(cookies, nextSyncId); } catch (err) {
      log("auth switch-channel failed health=error");
      return h.json(req, 502, { ok: false, error: redactAuthError(errText(err), cookies.map((c) => c.value)), code: "error" });
    }
    if (myGen !== authSession.generation) return h.json(req, 409, { ok: false, error: "auth state changed concurrently", code: "conflict" });
    if (verified.mode !== "authenticated" || verified.health !== "ok") {
      log("auth switch-channel failed health=expired");
      return h.json(req, 401, { ok: false, error: "channel switch rejected or session expired", code: "expired" });
    }
    const saved = persistVault(cookies, nextSyncId, verified);
    if (!saved.ok) return h.json(req, 500, { ok: false, error: saved.error, code: "vault_write_failed" });
    authSession.dataSyncId = nextSyncId;
    authSession.status = verified;
    log("auth switch-channel ok");
    return h.json(req, 200, { ok: true, ...authSession.status });
  }

  if (req.method === "POST" && path === "/auth/signout") {
    clearAuthenticatedSession();
    if (!state.anonymousOnly) await stopChild();
    log("auth signout");
    return h.json(req, 200, { ok: true, ...authSession.status });
  }

  if (req.method === "POST" && path === "/auth/innertube") {
    const body = await h.readJson(req, h.maxAuthBodyBytes);
    if (!body.ok) return h.json(req, 400, { ok: false, error: body.error, code: "bad_request" });
    const { endpoint, body: payload } = body.data;
    if (typeof endpoint !== "string" || !ALLOWED_INNERTUBE_ENDPOINTS.has(endpoint)) {
      return h.json(req, 400, { ok: false, error: "endpoint not allowed", code: "invalid_endpoint" });
    }
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      return h.json(req, 400, { ok: false, error: "body must be a json object", code: "invalid_body" });
    }
    const result = await proxyInnertubeRequest(endpoint, payload as Record<string, unknown>, body.data.anonymousOnly === true);
    return h.json(req, result.status, result.body);
  }
  return null;
}

export async function handleStoreRoute(req: Request, url: URL, path: string, store: LocalStore, h: RouteHelpers): Promise<Response | null> {
  const err400 = (err: unknown, fallback: string) => h.json(req, 400, { ok: false, error: redactErrorText(errText(err)) || fallback });

  if (req.method === "GET" && path === "/store/likes") return h.json(req, 200, { ok: true, likes: store.listLikes() });
  if (req.method === "POST" && path === "/store/likes/toggle") {
    const body = await h.readJson(req);
    if (!body.ok) return h.json(req, 400, { ok: false, error: body.error });
    if (!isTrackObj(body.data.track)) return h.json(req, 400, { ok: false, error: "track must be an object" });
    try { return h.json(req, 200, { ok: true, ...store.toggleLike(body.data.track) }); } catch (err) { return err400(err, "invalid track"); }
  }
  if (req.method === "GET" && path === "/store/playlists") return h.json(req, 200, { ok: true, playlists: store.listPlaylists() });
  if (req.method === "POST" && path === "/store/playlists") {
    const body = await h.readJson(req);
    if (!body.ok) return h.json(req, 400, { ok: false, error: body.error });
    const { name, description, artworkUrl } = body.data;
    if (typeof name !== "string" || name.trim().length === 0) return h.json(req, 400, { ok: false, error: "name must be a non-empty string" });
    try {
      return h.json(req, 201, { ok: true, playlist: store.createPlaylist(name, typeof description === "string" ? description : null, typeof artworkUrl === "string" ? artworkUrl : null) });
    } catch (err) { return err400(err, "invalid playlist"); }
  }
  if (path.startsWith("/store/playlists/")) {
    const parts = path.slice("/store/playlists/".length).split("/");
    if (parts.length === 1 && parts[0]) {
      const playlistId = decodeId(parts[0]);
      if (!playlistId) return h.json(req, 400, { ok: false, error: "invalid playlist id" });
      if (req.method === "GET") {
        const playlist = store.getPlaylist(playlistId);
        return playlist ? h.json(req, 200, { ok: true, playlist }) : h.json(req, 404, { ok: false, error: "playlist not found" });
      }
      if (req.method === "DELETE") {
        return store.deletePlaylist(playlistId) ? h.json(req, 200, { ok: true, deleted: true }) : h.json(req, 404, { ok: false, error: "playlist not found" });
      }
    } else if (parts.length === 2 && parts[0] && parts[1] === "tracks" && req.method === "POST") {
      const playlistId = decodeId(parts[0]);
      if (!playlistId) return h.json(req, 400, { ok: false, error: "invalid playlist id" });
      const body = await h.readJson(req);
      if (!body.ok) return h.json(req, 400, { ok: false, error: body.error });
      if (!isTrackObj(body.data.track)) return h.json(req, 400, { ok: false, error: "track must be an object" });
      try {
        const item = store.addTrackToPlaylist(playlistId, body.data.track);
        return item ? h.json(req, 201, { ok: true, item }) : h.json(req, 404, { ok: false, error: "playlist not found" });
      } catch (err) { return err400(err, "invalid track"); }
    } else if (parts.length === 3 && parts[0] && parts[1] === "tracks" && parts[2] && req.method === "DELETE") {
      const playlistId = decodeId(parts[0]);
      const videoId = decodeId(parts[2]);
      if (!playlistId || !videoId) return h.json(req, 400, { ok: false, error: "invalid playlist id or videoId" });
      return store.removeTrackFromPlaylist(playlistId, videoId) ? h.json(req, 200, { ok: true, deleted: true }) : h.json(req, 404, { ok: false, error: "track or playlist not found" });
    }
  }
  if (req.method === "GET" && path === "/store/history") {
    const rawLimit = url.searchParams.get("limit");
    const parsed = rawLimit !== null ? Number(rawLimit) : 50;
    return h.json(req, 200, { ok: true, history: store.listHistory(Number.isFinite(parsed) ? Math.max(1, Math.min(500, Math.floor(parsed))) : 50) });
  }
  if (req.method === "POST" && path === "/store/history") {
    const body = await h.readJson(req);
    if (!body.ok) return h.json(req, 400, { ok: false, error: body.error });
    if (!isTrackObj(body.data.track)) return h.json(req, 400, { ok: false, error: "track must be an object" });
    try { return h.json(req, 201, { ok: true, entry: store.recordPlay(body.data.track) }); } catch (err) { return err400(err, "invalid track"); }
  }
  if (req.method === "GET" && path === "/store/queue") return h.json(req, 200, { ok: true, queue: store.getQueueState(), ...getBridgeMeta() });
  if ((req.method === "POST" || req.method === "PUT") && path === "/store/queue") {
    const body = await h.readJson(req, h.maxAuthBodyBytes);
    if (!body.ok) return h.json(req, 400, { ok: false, error: body.error });
    const { activeVideoId, activeEntryId, activeIndex, positionMs, items } = body.data;
    if (!Array.isArray(items)) return h.json(req, 400, { ok: false, error: "items must be an array" });
    if (activeVideoId !== null && activeVideoId !== undefined && typeof activeVideoId !== "string") return h.json(req, 400, { ok: false, error: "activeVideoId must be a string or null" });
    if (activeEntryId !== null && activeEntryId !== undefined && typeof activeEntryId !== "string") return h.json(req, 400, { ok: false, error: "activeEntryId must be a string or null" });
    if (activeIndex !== null && activeIndex !== undefined && (typeof activeIndex !== "number" || !Number.isFinite(activeIndex) || activeIndex < 0)) return h.json(req, 400, { ok: false, error: "activeIndex must be a non-negative finite number or null" });
    if (positionMs !== null && positionMs !== undefined && (typeof positionMs !== "number" || !Number.isFinite(positionMs))) return h.json(req, 400, { ok: false, error: "positionMs must be a finite number" });
    try {
      const queue = store.saveQueueState({
        activeVideoId: typeof activeVideoId === "string" ? activeVideoId : null,
        activeEntryId: typeof activeEntryId === "string" ? activeEntryId : null,
        activeIndex: typeof activeIndex === "number" ? activeIndex : null,
        positionMs: typeof positionMs === "number" ? positionMs : 0,
        items: items as TrackInput[],
      });
      return h.json(req, 200, { ok: true, queue, bridgeEpochId: state.bridgeEpochId, committedQueueRev: bumpCommittedQueueRev() });
    } catch (err) { return err400(err, "invalid queue state"); }
  }
  if (req.method === "GET" && path === "/store/settings") return h.json(req, 200, { ok: true, settings: store.getAllSettings() });
  if (req.method === "PUT" && path.startsWith("/store/settings/")) {
    const key = decodeId(path.slice("/store/settings/".length));
    if (!key || key.trim().length === 0) return h.json(req, 400, { ok: false, error: "invalid setting key" });
    const body = await h.readJson(req);
    if (!body.ok) return h.json(req, 400, { ok: false, error: body.error });
    if (body.data.value === undefined) return h.json(req, 400, { ok: false, error: "value is required" });
    try { store.setSetting(key, body.data.value); return h.json(req, 200, { ok: true, key, value: body.data.value }); } catch (err) { return err400(err, "invalid setting"); }
  }
  if (req.method === "POST" && path === "/store/settings") {
    const body = await h.readJson(req);
    if (!body.ok) return h.json(req, 400, { ok: false, error: body.error });
    const { key, value } = body.data;
    if (typeof key !== "string" || key.trim().length === 0) return h.json(req, 400, { ok: false, error: "key must be a non-empty string" });
    if (value === undefined) return h.json(req, 400, { ok: false, error: "value is required" });
    try { store.setSetting(key, value); return h.json(req, 200, { ok: true, key, value }); } catch (err) { return err400(err, "invalid setting"); }
  }
  return null;
}
