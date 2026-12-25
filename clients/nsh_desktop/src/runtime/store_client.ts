// Local persistence store bridge client (127.0.0.1:18923/store/*) for Preet desktop/NSH runtime.
// Zero node:* imports; compatible with both NSH QuickJS and Bun.
// All requests use a bounded 4000ms AbortController timeout and never throw on offline/malformed responses.

const STORE_BRIDGE_URL = "http://127.0.0.1:18923";
const STORE_TIMEOUT_MS = 4000;

export interface StoredTrack {
  videoId: string;
  title: string;
  artist: string;
  album?: string;
  thumbnailUrl?: string;
  durationMs?: number;
  entryId?: string;
}

export interface StoredPlaylistSummary {
  id: string;
  name: string;
  description?: string;
  trackCount: number;
  updatedAtMs?: number;
}

export interface StoredPlaylistDetail extends StoredPlaylistSummary {
  tracks: StoredTrack[];
}

export interface StoredQueueState {
  activeVideoId: string | null;
  activeEntryId?: string | null;
  activeIndex?: number | null;
  items: StoredTrack[];
  positionMs: number;
  currentIndex?: number;
  updatedAtMs?: number;
}

export type StoredSettings = Record<string, unknown>;

const ALLOWED_URL_RE = /^https?:\/\/[^\s"'<>\x00-\x1f\x7f]+$/i;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asNonEmptyString(value: unknown, maxLen = 512): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

function asOptionalUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed || !ALLOWED_URL_RE.test(trimmed)) return undefined;
  return trimmed;
}

function asNonNegativeInt(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return undefined;
  return Math.round(value);
}

function sanitizeTrack(value: unknown): StoredTrack | null {
  const rec = asRecord(value);
  if (!rec) return null;

  const videoId = asNonEmptyString(rec.videoId, 128);
  const title = asNonEmptyString(rec.title, 300);
  const artist = asNonEmptyString(rec.artist, 300);
  if (!videoId || !title || !artist) return null;

  const album = asNonEmptyString(rec.album, 300);
  const thumbnailUrl = asOptionalUrl(rec.thumbnailUrl);
  const durationMs = asNonNegativeInt(rec.durationMs);
  const entryId = asNonEmptyString(rec.entryId, 128);

  return {
    videoId,
    title,
    artist,
    ...(album !== undefined ? { album } : {}),
    ...(thumbnailUrl !== undefined ? { thumbnailUrl } : {}),
    ...(durationMs !== undefined ? { durationMs } : {}),
    ...(entryId !== undefined ? { entryId } : {}),
  };
}

function sanitizeTrackList(value: unknown): StoredTrack[] {
  if (!Array.isArray(value)) return [];
  const out: StoredTrack[] = [];
  for (let i = 0; i < value.length; i++) {
    const track = sanitizeTrack(value[i]);
    if (track) out.push(track);
  }
  return out;
}

function sanitizePlaylistSummary(value: unknown): StoredPlaylistSummary | null {
  const rec = asRecord(value);
  if (!rec) return null;

  const id = asNonEmptyString(rec.id, 128);
  const name = asNonEmptyString(rec.name, 200);
  if (!id || !name) return null;

  const description = asNonEmptyString(rec.description, 1000);
  const rawList = Array.isArray(rec.items) ? rec.items : Array.isArray(rec.tracks) ? rec.tracks : null;
  const trackCount =
    asNonNegativeInt(rec.itemCount) ??
    asNonNegativeInt(rec.trackCount) ??
    (rawList ? rawList.length : 0);
  const updatedAtMs = asNonNegativeInt(rec.updatedAtMs);

  return {
    id,
    name,
    trackCount,
    ...(description !== undefined ? { description } : {}),
    ...(updatedAtMs !== undefined ? { updatedAtMs } : {}),
  };
}

function sanitizePlaylistDetail(value: unknown): StoredPlaylistDetail | null {
  const rec = asRecord(value);
  if (!rec) return null;

  const summary = sanitizePlaylistSummary(rec);
  if (!summary) return null;

  const rawItems = Array.isArray(rec.items) ? rec.items : Array.isArray(rec.tracks) ? rec.tracks : [];
  const tracks = sanitizeTrackList(rawItems);
  return {
    ...summary,
    trackCount: asNonNegativeInt(rec.itemCount) ?? asNonNegativeInt(rec.trackCount) ?? tracks.length,
    tracks,
  };
}

function sanitizeQueueState(value: unknown): StoredQueueState | null {
  const rec = asRecord(value);
  if (!rec) return null;

  if (!Array.isArray(rec.items)) return null;
  const items = sanitizeTrackList(rec.items);

  let activeEntryId: string | null | undefined;
  if (rec.activeEntryId === null) {
    activeEntryId = null;
  } else if (typeof rec.activeEntryId === "string") {
    activeEntryId = asNonEmptyString(rec.activeEntryId, 128) ?? null;
  }

  let activeIndex: number | null | undefined;
  if (rec.activeIndex === null) {
    activeIndex = null;
  } else if (typeof rec.activeIndex === "number" && Number.isFinite(rec.activeIndex)) {
    const truncated = Math.trunc(rec.activeIndex);
    if (truncated >= 0) {
      activeIndex = truncated;
    }
  }

  let activeVideoId: string | null = null;
  if (typeof rec.activeVideoId === "string") {
    activeVideoId = asNonEmptyString(rec.activeVideoId, 128) ?? null;
  } else if (rec.activeVideoId === undefined) {
    if (typeof rec.currentIndex === "number" && Number.isFinite(rec.currentIndex) && items.length > 0) {
      const clampedIndex = Math.min(Math.max(Math.trunc(rec.currentIndex), 0), items.length - 1);
      activeVideoId = items[clampedIndex]?.videoId ?? null;
    }
  }

  let currentIndex: number | undefined;
  if (typeof activeEntryId === "string") {
    const entryMatch = items.findIndex((item) => item.entryId === activeEntryId);
    if (entryMatch >= 0) {
      currentIndex = entryMatch;
    }
  }
  if (
    currentIndex === undefined &&
    typeof activeIndex === "number" &&
    activeIndex >= 0 &&
    activeIndex < items.length &&
    (activeVideoId === null || items[activeIndex]?.videoId === activeVideoId)
  ) {
    currentIndex = activeIndex;
  }
  if (currentIndex === undefined && activeVideoId !== null) {
    const foundIndex = items.findIndex((item) => item.videoId === activeVideoId);
    if (foundIndex >= 0) {
      currentIndex = foundIndex;
    }
  }

  const positionMs = asNonNegativeInt(rec.positionMs) ?? 0;
  const updatedAtMs = asNonNegativeInt(rec.updatedAtMs);

  return {
    activeVideoId,
    ...(activeEntryId !== undefined ? { activeEntryId } : {}),
    ...(activeIndex !== undefined ? { activeIndex } : {}),
    items,
    positionMs,
    ...(currentIndex !== undefined ? { currentIndex } : {}),
    ...(updatedAtMs !== undefined ? { updatedAtMs } : {}),
  };
}

function extractArrayField(raw: unknown, keys: readonly string[]): unknown[] | null {
  if (Array.isArray(raw)) return raw;
  const rec = asRecord(raw);
  if (!rec) return null;
  for (let i = 0; i < keys.length; i++) {
    const candidate = rec[keys[i]];
    if (Array.isArray(candidate)) return candidate;
  }
  return null;
}

interface StoreResponse {
  ok: boolean;
  empty: boolean;
  json: unknown;
  validJson: boolean;
}

async function requestStore(path: string, init: RequestInit | null): Promise<StoreResponse | null> {
  if (!init) return null;
  const hasAbortController = typeof AbortController !== "undefined";
  const controller = hasAbortController ? new AbortController() : null;
  const timer = controller
    ? setTimeout(() => {
        try {
          controller.abort();
        } catch {
          // Ignore abort errors on already-settled requests.
        }
      }, STORE_TIMEOUT_MS)
    : null;

  try {
    const res = await fetch(`${STORE_BRIDGE_URL}${path}`, {
      ...init,
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (!res || !res.ok) return { ok: false, empty: true, json: undefined, validJson: false };

    let text = "";
    try {
      text = await res.text();
    } catch {
      return { ok: true, empty: true, json: undefined, validJson: false };
    }

    const trimmed = text.trim();
    if (!trimmed) {
      return { ok: true, empty: true, json: undefined, validJson: true };
    }

    try {
      return { ok: true, empty: false, json: JSON.parse(trimmed) as unknown, validJson: true };
    } catch {
      return { ok: true, empty: false, json: undefined, validJson: false };
    }
  } catch {
    return null;
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
  }
}

function isOkResponse(res: StoreResponse | null): boolean {
  if (!res || !res.ok) return false;
  if (res.empty) return true;
  if (!res.validJson) return false;
  const rec = asRecord(res.json);
  if (rec && rec.ok === false) return false;
  return true;
}

function toJsonInit(method: "POST" | "PUT" | "DELETE", body?: unknown): RequestInit | null {
  if (body === undefined) {
    return { method };
  }
  try {
    return {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    };
  } catch {
    return null;
  }
}

export async function fetchLikes(): Promise<StoredTrack[]> {
  const res = await requestStore("/store/likes", { method: "GET" });
  if (!res || !res.ok || !res.validJson) return [];
  const arr = extractArrayField(res.json, ["tracks", "likes", "items"]);
  return arr ? sanitizeTrackList(arr) : [];
}

export async function toggleLikeTrack(track: StoredTrack): Promise<{ ok: boolean; liked: boolean }> {
  const clean = sanitizeTrack(track);
  if (!clean) return { ok: false, liked: false };

  const res = await requestStore("/store/likes/toggle", toJsonInit("POST", { track: clean }));
  if (!res || !res.ok || !res.validJson) return { ok: false, liked: false };

  const rec = asRecord(res.json);
  if (!rec || rec.ok === false || typeof rec.liked !== "boolean") {
    return { ok: false, liked: false };
  }

  return { ok: true, liked: rec.liked };
}

export async function fetchPlaylists(): Promise<StoredPlaylistSummary[]> {
  const res = await requestStore("/store/playlists", { method: "GET" });
  if (!res || !res.ok || !res.validJson) return [];
  const arr = extractArrayField(res.json, ["playlists", "items"]);
  if (!arr) return [];

  const out: StoredPlaylistSummary[] = [];
  for (let i = 0; i < arr.length; i++) {
    const summary = sanitizePlaylistSummary(arr[i]);
    if (summary) out.push(summary);
  }
  return out;
}

export async function fetchPlaylistDetail(id: string): Promise<StoredPlaylistDetail | null> {
  const cleanId = asNonEmptyString(id, 128);
  if (!cleanId) return null;

  const res = await requestStore(`/store/playlists/${encodeURIComponent(cleanId)}`, { method: "GET" });
  if (!res || !res.ok || !res.validJson) return null;

  const rec = asRecord(res.json);
  if (!rec || rec.ok === false) return null;

  const candidate = rec.playlist !== undefined ? rec.playlist : rec;
  return sanitizePlaylistDetail(candidate);
}

export async function createPlaylist(
  name: string,
  description?: string
): Promise<StoredPlaylistSummary | null> {
  const cleanName = asNonEmptyString(name, 200);
  if (!cleanName) return null;

  const cleanDesc = asNonEmptyString(description, 1000);
  const payload = cleanDesc !== undefined ? { name: cleanName, description: cleanDesc } : { name: cleanName };

  const res = await requestStore("/store/playlists", toJsonInit("POST", payload));
  if (!res || !res.ok || !res.validJson) return null;

  const rec = asRecord(res.json);
  if (!rec || rec.ok === false) return null;

  const candidate = rec.playlist !== undefined ? rec.playlist : rec;
  return sanitizePlaylistSummary(candidate);
}

export async function deletePlaylist(id: string): Promise<boolean> {
  const cleanId = asNonEmptyString(id, 128);
  if (!cleanId) return false;

  const res = await requestStore(`/store/playlists/${encodeURIComponent(cleanId)}`, toJsonInit("DELETE"));
  return isOkResponse(res);
}

export async function addTrackToPlaylist(playlistId: string, track: StoredTrack): Promise<boolean> {
  const cleanId = asNonEmptyString(playlistId, 128);
  const cleanTrack = sanitizeTrack(track);
  if (!cleanId || !cleanTrack) return false;

  const res = await requestStore(
    `/store/playlists/${encodeURIComponent(cleanId)}/tracks`,
    toJsonInit("POST", { track: cleanTrack })
  );
  return isOkResponse(res);
}

export async function removeTrackFromPlaylist(playlistId: string, videoId: string): Promise<boolean> {
  const cleanPlaylistId = asNonEmptyString(playlistId, 128);
  const cleanVideoId = asNonEmptyString(videoId, 128);
  if (!cleanPlaylistId || !cleanVideoId) return false;

  const res = await requestStore(
    `/store/playlists/${encodeURIComponent(cleanPlaylistId)}/tracks/${encodeURIComponent(cleanVideoId)}`,
    toJsonInit("DELETE")
  );
  return isOkResponse(res);
}

export async function fetchHistory(limit?: number): Promise<StoredTrack[]> {
  let query = "";
  if (typeof limit === "number" && Number.isFinite(limit) && limit > 0) {
    const intLimit = Math.floor(limit);
    if (intLimit > 0) query = `?limit=${intLimit}`;
  }

  const res = await requestStore(`/store/history${query}`, { method: "GET" });
  if (!res || !res.ok || !res.validJson) return [];
  const arr = extractArrayField(res.json, ["history", "tracks", "items"]);
  return arr ? sanitizeTrackList(arr) : [];
}

export async function recordHistoryPlay(track: StoredTrack): Promise<void> {
  const cleanTrack = sanitizeTrack(track);
  if (!cleanTrack) return;

  await requestStore("/store/history", toJsonInit("POST", { track: cleanTrack }));
}

export async function fetchQueueState(): Promise<StoredQueueState | null> {
  const res = await requestStore("/store/queue", { method: "GET" });
  if (!res || !res.ok || !res.validJson) return null;

  const rec = asRecord(res.json);
  if (!rec || rec.ok === false) return null;

  const candidate = rec.queue !== undefined ? rec.queue : rec.state !== undefined ? rec.state : rec;
  return sanitizeQueueState(candidate);
}

export async function saveQueueState(state: StoredQueueState): Promise<void> {
  const cleanState = sanitizeQueueState(state);
  if (!cleanState) return;

  await requestStore(
    "/store/queue",
    toJsonInit("PUT", {
      activeVideoId: cleanState.activeVideoId,
      positionMs: cleanState.positionMs,
      items: cleanState.items,
      ...(cleanState.activeEntryId !== undefined ? { activeEntryId: cleanState.activeEntryId } : {}),
      ...(cleanState.activeIndex !== undefined ? { activeIndex: cleanState.activeIndex } : {}),
    })
  );
}

export async function fetchSettings(): Promise<StoredSettings | null> {
  const res = await requestStore("/store/settings", { method: "GET" });
  if (!res || !res.ok || !res.validJson) return null;

  const rec = asRecord(res.json);
  if (!rec || rec.ok === false) return null;

  const candidate = rec.settings !== undefined ? rec.settings : rec;
  const settings = asRecord(candidate);
  if (!settings) return null;

  return { ...settings };
}

export async function saveSetting(key: string, value: unknown): Promise<boolean> {
  const cleanKey = asNonEmptyString(key, 128);
  if (!cleanKey || value === undefined) return false;

  const res = await requestStore(
    `/store/settings/${encodeURIComponent(cleanKey)}`,
    toJsonInit("PUT", { key: cleanKey, value })
  );
  return isOkResponse(res);
}
