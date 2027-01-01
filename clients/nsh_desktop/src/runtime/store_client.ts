// Authenticated local store bridge client implementing the frozen StoreClient.
// Wire storage shapes are normalized defensively; malformed payloads never trap.

import { clampVolumePct, type QueueEntry, type ThemePreference, type Track } from "../model/player_model";
import {
  DEFAULT_SESSION_SETTINGS,
  type MediaServiceClient,
  type PlaylistRecord,
  type SessionSettings,
  type StoreClient,
  type StoredQueueSnapshot,
} from "../model/v1_contracts";

const HISTORY_LIMIT = 24;
const ALLOWED_URL_RE = /^https?:\/\/[^\s"'<>\x00-\x1f\x7f]+$/i;
const DOWNLOAD_STATUSES: readonly StoredDownloadStatus[] = [
  "queued",
  "downloading",
  "completed",
  "failed",
  "paused",
];

export type StoredDownloadStatus = "queued" | "downloading" | "completed" | "failed" | "paused";

export interface StoredDownloadRecord {
  videoId: string;
  track: Track;
  status: StoredDownloadStatus;
  progressPct: number;
  bytesDownloaded?: number;
  totalBytes?: number;
  error?: string;
  addedAtMs: number;
  updatedAtMs: number;
}

export interface ExtendedStoreClient extends StoreClient {
  renamePlaylist(playlistId: string, name: string): Promise<PlaylistRecord>;
  reorderPlaylist(playlistId: string, orderedVideoIds: readonly string[]): Promise<PlaylistRecord>;
  removeFromPlaylist(playlistId: string, videoId: string): Promise<void>;
  clearHistory(): Promise<void>;
  getDownloads(): Promise<StoredDownloadRecord[]>;
  saveDownload(record: StoredDownloadRecord): Promise<void>;
  removeDownload(videoId: string): Promise<void>;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown, maxLen = 512): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

function asNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function asUrl(value: unknown): string | undefined {
  const raw = asString(value, 2048);
  if (!raw || !ALLOWED_URL_RE.test(raw)) return undefined;
  return raw;
}

function pickArray(raw: unknown, keys: readonly string[]): unknown[] {
  if (Array.isArray(raw)) return raw;
  const rec = asRecord(raw);
  if (!rec) return [];
  for (const key of keys) {
    if (Array.isArray(rec[key])) return rec[key] as unknown[];
  }
  return [];
}

function clampPercent(value: unknown): number {
  const raw = asNumber(value);
  if (raw === undefined) return 0;
  return Math.max(0, Math.min(100, raw));
}

function nonNegativeInt(value: unknown): number | undefined {
  const raw = asNumber(value);
  if (raw === undefined) return undefined;
  return Math.max(0, Math.round(raw));
}

function isDownloadStatus(value: unknown): value is StoredDownloadStatus {
  return typeof value === "string" && (DOWNLOAD_STATUSES as readonly string[]).includes(value);
}

function parseDownloadStatus(value: unknown): StoredDownloadStatus {
  return isDownloadStatus(value) ? value : "queued";
}

function parseDownloadRecord(raw: unknown): StoredDownloadRecord | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const track = rec.track !== undefined ? mapTrack(rec.track) : mapTrack(rec);
  if (!track) return null;
  const recordVideoId = asString(rec.videoId, 128) ?? track.videoId;
  if (!recordVideoId) return null;
  const addedRaw = asNumber(rec.addedAtMs) ?? asNumber(rec.createdAtMs);
  const addedAtMs = addedRaw !== undefined ? Math.max(0, Math.round(addedRaw)) : 0;
  const updatedRaw = asNumber(rec.updatedAtMs) ?? addedRaw;
  const updatedAtMs = updatedRaw !== undefined ? Math.max(0, Math.round(updatedRaw)) : addedAtMs;
  const bytesDownloaded = nonNegativeInt(rec.bytesDownloaded);
  const totalBytes = nonNegativeInt(rec.totalBytes);
  const error = asString(rec.error, 300);
  return {
    videoId: recordVideoId,
    track,
    status: parseDownloadStatus(rec.status),
    progressPct: clampPercent(rec.progressPct),
    ...(bytesDownloaded !== undefined ? { bytesDownloaded } : {}),
    ...(totalBytes !== undefined ? { totalBytes } : {}),
    ...(error ? { error } : {}),
    addedAtMs,
    updatedAtMs,
  };
}

export function mapStoredDownloads(raw: unknown): StoredDownloadRecord[] {
  const out: StoredDownloadRecord[] = [];
  for (const item of pickArray(raw, ["downloads", "items"])) {
    const mapped = parseDownloadRecord(item);
    if (mapped) out.push(mapped);
  }
  return out;
}

function mapTrack(raw: unknown): Track | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const videoId = asString(rec.videoId, 128);
  if (!videoId) return null;
  const title = asString(rec.title, 300) ?? "Untitled";
  const artist = asString(rec.artist, 300) ?? "Unknown Artist";
  const album = asString(rec.album, 300);
  const artworkUrl = asUrl(rec.artworkUrl) ?? asUrl(rec.thumbnailUrl);
  const durationMs = asNumber(rec.durationMs);
  const durationSecField = asNumber(rec.durationSec);
  const durationSec =
    durationMs !== undefined && durationMs > 0
      ? Math.round(durationMs / 10) / 100
      : durationSecField !== undefined && durationSecField > 0
        ? Math.round(durationSecField * 100) / 100
        : undefined;
  return {
    videoId,
    title,
    artist,
    ...(album ? { album } : {}),
    ...(durationSec !== undefined ? { durationSec } : {}),
    ...(artworkUrl ? { artworkUrl } : {}),
  };
}

function mapTrackList(raw: unknown): Track[] {
  const out: Track[] = [];
  if (!Array.isArray(raw)) return out;
  for (const item of raw) {
    const mapped = mapTrack(item);
    if (mapped) out.push(mapped);
  }
  return out;
}

function toWireTrack(track: Track): Record<string, unknown> {
  return {
    videoId: track.videoId,
    title: track.title,
    artist: track.artist,
    ...(track.album ? { album: track.album } : {}),
    ...(track.artworkUrl ? { thumbnailUrl: track.artworkUrl } : {}),
    ...(track.durationSec !== undefined && Number.isFinite(track.durationSec)
      ? { durationMs: Math.max(0, Math.round(track.durationSec * 1000)) }
      : {}),
  };
}

function mapTracksWire(raw: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(raw)) return [];
  const out: Array<Record<string, unknown>> = [];
  for (const item of raw) {
    const rec = asRecord(item);
    if (!rec) continue;
    const mapped = mapTrack(rec);
    if (!mapped) continue;
    const entryId = asString(rec.entryId, 128);
    out.push({ ...toWireTrack(mapped), ...(entryId ? { entryId } : {}) });
  }
  return out;
}

function parseTheme(value: unknown): ThemePreference {
  return value === "studio_dark" || value === "paper_light" || value === "system"
    ? value
    : DEFAULT_SESSION_SETTINGS.theme;
}

function parseSettings(raw: unknown): SessionSettings {
  const rec = asRecord(raw) ?? {};
  const volume = asNumber(rec.volume);
  return {
    theme: parseTheme(rec.theme),
    reduceMotion: typeof rec.reduceMotion === "boolean" ? rec.reduceMotion : DEFAULT_SESSION_SETTINGS.reduceMotion,
    boostEnabled: typeof rec.boostEnabled === "boolean" ? rec.boostEnabled : DEFAULT_SESSION_SETTINGS.boostEnabled,
    volume: volume !== undefined ? clampVolumePct(volume) : DEFAULT_SESSION_SETTINGS.volume,
  };
}

function parsePlaylistSummary(raw: unknown): { id: string; name: string; updatedAtMs: number } | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const id = asString(rec.id, 128);
  const name = asString(rec.name, 200);
  if (!id || !name) return null;
  const updated = asNumber(rec.updatedAtMs) ?? asNumber(rec.createdAtMs) ?? 0;
  return { id, name, updatedAtMs: Math.max(0, Math.round(updated)) };
}

function parseQueueSnapshot(raw: unknown): StoredQueueSnapshot | null {
  const root = asRecord(raw);
  if (!root) return null;
  const queueRec = asRecord(root.queue) ?? asRecord(root.state) ?? root;
  const rawItems = Array.isArray(queueRec.items) ? queueRec.items : [];
  const used = new Set<string>();
  const entries: QueueEntry[] = [];
  let seq = 0;
  for (const item of rawItems) {
    const rec = asRecord(item);
    if (!rec) continue;
    const track = mapTrack(rec);
    if (!track) continue;
    let entryId = asString(rec.entryId, 128) ?? `restored-${++seq}`;
    while (used.has(entryId)) entryId = `restored-${++seq}`;
    used.add(entryId);
    entries.push({ entryId, track, source: "user" });
  }
  let activeEntryId: string | null = null;
  const wanted = asString(queueRec.activeEntryId, 128);
  if (wanted && entries.some((entry) => entry.entryId === wanted)) activeEntryId = wanted;
  const rawIndex = asNumber(queueRec.activeIndex);
  if (!activeEntryId && entries.length > 0 && rawIndex !== undefined && rawIndex >= 0) {
    const idx = Math.max(0, Math.min(entries.length - 1, Math.trunc(rawIndex)));
    activeEntryId = entries[idx]?.entryId ?? null;
  }
  if (!activeEntryId && entries.length > 0) {
    const activeVideoId = asString(queueRec.activeVideoId, 128);
    if (activeVideoId) {
      const match = entries.find((entry) => entry.track.videoId === activeVideoId);
      if (match) activeEntryId = match.entryId;
    }
  }
  const pos = asNumber(queueRec.positionMs);
  const activeIdx = activeEntryId ? entries.findIndex((entry) => entry.entryId === activeEntryId) : -1;
  return {
    entries,
    activeEntryId,
    activeIndex: activeIdx >= 0 ? activeIdx : 0,
    positionMs: pos !== undefined && pos > 0 ? Math.round(pos) : 0,
  };
}

export function createStoreClient(media: MediaServiceClient): ExtendedStoreClient {
  const tryGet = async <T>(path: string): Promise<T | null> => {
    try {
      return await media.request<T>(path, { method: "GET" });
    } catch {
      return null;
    }
  };

  const fetchLikes = async (): Promise<Track[]> => {
    const raw = await tryGet<unknown>("/store/likes");
    if (!raw) throw new Error("Store unavailable.");
    const rec = asRecord(raw);
    if (rec && rec.ok === false) throw new Error("Store unavailable.");
    return mapTrackList(pickArray(raw, ["likes", "tracks", "items"]));
  };

  const getPlaylistDetail = async (id: string): Promise<Track[]> => {
    const raw = await tryGet<unknown>(`/store/playlists/${encodeURIComponent(id)}`);
    const rec = asRecord(raw);
    if (!rec || rec.ok === false) return [];
    const playlist = asRecord(rec.playlist) ?? rec;
    return mapTrackList(pickArray(playlist.items ?? playlist.tracks, ["items", "tracks"]));
  };

  return {
    async getLikes() {
      try {
        const raw = await tryGet<unknown>("/store/likes");
        const rec = asRecord(raw);
        if (!rec || rec.ok === false) return [];
        return mapTrackList(pickArray(raw, ["likes", "tracks", "items"]));
      } catch {
        return [];
      }
    },

    async like(track) {
      const wire = toWireTrack(track);
      if (!wire.videoId || !wire.title || !wire.artist) return;
      const likes = await fetchLikes();
      if (likes.some((liked) => liked.videoId === track.videoId)) return;
      try {
        const res = await media.request<unknown>("/store/likes/toggle", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ track: wire }),
        });
        const rec = asRecord(res);
        if (rec && rec.ok === false) throw new Error("Store rejected like.");
      } catch {
        throw new Error("Couldn't update liked songs.");
      }
    },

    async unlike(videoId) {
      const cleanId = asString(videoId, 128);
      if (!cleanId) return;
      const likes = await fetchLikes();
      const existing = likes.find((liked) => liked.videoId === cleanId);
      if (!existing) return;
      try {
        const res = await media.request<unknown>("/store/likes/toggle", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ track: toWireTrack(existing) }),
        });
        const rec = asRecord(res);
        if (rec && rec.ok === false) throw new Error("Store rejected unlike.");
      } catch {
        throw new Error("Couldn't update liked songs.");
      }
    },

    async getHistory() {
      try {
        const raw = await tryGet<unknown>(`/store/history?limit=${HISTORY_LIMIT}`);
        const rec = asRecord(raw);
        if (!rec || rec.ok === false) return [];
        return mapTrackList(pickArray(raw, ["history", "tracks", "items"]));
      } catch {
        return [];
      }
    },

    async recordHistory(track) {
      try {
        const wire = toWireTrack(track);
        if (!wire.videoId || !wire.title || !wire.artist) return;
        await media.request<unknown>("/store/history", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ track: wire }),
        });
      } catch {
        // History recording is best effort.
      }
    },

    async getPlaylists() {
      const raw = await tryGet<unknown>("/store/playlists");
      const rec = asRecord(raw);
      if (!rec || rec.ok === false) return [];
      const summaries = pickArray(raw, ["playlists", "items"]);
      const records: PlaylistRecord[] = [];
      for (const summaryRaw of summaries) {
        const summary = parsePlaylistSummary(summaryRaw);
        if (!summary) continue;
        const tracks = await getPlaylistDetail(summary.id);
        records.push({
          id: summary.id,
          name: summary.name,
          tracks,
          updatedAtMs: summary.updatedAtMs,
        });
      }
      return records;
    },

    async createPlaylist(name) {
      const clean = asString(name, 200);
      if (!clean) throw new Error("Playlist name is required.");
      try {
        const raw = await media.request<unknown>("/store/playlists", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: clean }),
        });
        const rec = asRecord(raw);
        if (!rec || rec.ok === false) throw new Error("Invalid playlist response.");
        const summary = parsePlaylistSummary(rec.playlist ?? rec);
        if (!summary) throw new Error("Invalid playlist response.");
        return { id: summary.id, name: summary.name, tracks: [], updatedAtMs: summary.updatedAtMs };
      } catch {
        throw new Error("Couldn't create playlist.");
      }
    },

    async addToPlaylist(playlistId, track) {
      const id = asString(playlistId, 128);
      if (!id) throw new Error("Invalid playlist.");
      try {
        const res = await media.request<unknown>(`/store/playlists/${encodeURIComponent(id)}/tracks`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ track: toWireTrack(track) }),
        });
        const rec = asRecord(res);
        if (rec && rec.ok === false) throw new Error("Store rejected track.");
      } catch {
        throw new Error("Couldn't add track to playlist.");
      }
    },

    async deletePlaylist(playlistId) {
      const id = asString(playlistId, 128);
      if (!id) throw new Error("Invalid playlist.");
      try {
        const res = await media.request<unknown>(`/store/playlists/${encodeURIComponent(id)}`, {
          method: "DELETE",
        });
        const rec = asRecord(res);
        if (rec && rec.ok === false) throw new Error("Store rejected delete.");
      } catch {
        throw new Error("Couldn't delete playlist.");
      }
    },

    async getSettings() {
      try {
        const raw = await tryGet<unknown>("/store/settings");
        const rec = asRecord(raw);
        if (!rec || rec.ok === false) return { ...DEFAULT_SESSION_SETTINGS };
        const settings = asRecord(rec.settings) ?? rec;
        return parseSettings(settings);
      } catch {
        return { ...DEFAULT_SESSION_SETTINGS };
      }
    },

    async saveSettings(patch) {
      if (!patch || typeof patch !== "object") {
        throw new Error("Invalid settings.");
      }
      const current = await (async () => {
        try {
          const raw = await tryGet<unknown>("/store/settings");
          const rec = asRecord(raw);
          if (!rec || rec.ok === false) return { ...DEFAULT_SESSION_SETTINGS };
          return parseSettings(asRecord(rec.settings) ?? rec);
        } catch {
          return { ...DEFAULT_SESSION_SETTINGS };
        }
      })();
      const merged = parseSettings({
        ...current,
        ...(patch.theme !== undefined ? { theme: patch.theme } : {}),
        ...(patch.reduceMotion !== undefined ? { reduceMotion: patch.reduceMotion } : {}),
        ...(patch.boostEnabled !== undefined ? { boostEnabled: patch.boostEnabled } : {}),
        ...(patch.volume !== undefined ? { volume: patch.volume } : {}),
      });
      for (const key of ["theme", "reduceMotion", "boostEnabled", "volume"] as const) {
        try {
          const res = await media.request<unknown>(`/store/settings/${key}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ key, value: merged[key] }),
          });
          const rec = asRecord(res);
          if (rec && rec.ok === false) throw new Error("Store rejected setting.");
        } catch {
          throw new Error("Couldn't save settings.");
        }
      }
      return merged;
    },

    async getQueue() {
      try {
        const raw = await tryGet<unknown>("/store/queue");
        const rec = asRecord(raw);
        if (!rec || rec.ok === false) return null;
        const snapshot = parseQueueSnapshot(rec);
        return snapshot;
      } catch {
        return null;
      }
    },

    async renamePlaylist(playlistId, name) {
      const id = asString(playlistId, 128);
      if (!id) throw new Error("Invalid playlist.");
      const cleanName = asString(name, 200);
      if (!cleanName) throw new Error("Playlist name is required.");
      try {
        const raw = await media.request<unknown>(`/store/playlists/${encodeURIComponent(id)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: cleanName }),
        });
        const rec = asRecord(raw);
        if (!rec || rec.ok === false) throw new Error("Invalid playlist response.");
        const playlist = asRecord(rec.playlist) ?? rec;
        const summary = parsePlaylistSummary(playlist);
        if (!summary) throw new Error("Invalid playlist response.");
        const tracks = mapTrackList(pickArray(playlist.items ?? playlist.tracks, ["items", "tracks"]));
        return { id: summary.id, name: summary.name, tracks, updatedAtMs: summary.updatedAtMs };
      } catch {
        throw new Error("Couldn't rename playlist.");
      }
    },

    async reorderPlaylist(playlistId, orderedVideoIds) {
      const id = asString(playlistId, 128);
      if (!id) throw new Error("Invalid playlist.");
      if (!Array.isArray(orderedVideoIds)) throw new Error("Invalid track order.");
      const cleanIds: string[] = [];
      for (const item of orderedVideoIds) {
        const clean = asString(item, 128);
        if (clean) cleanIds.push(clean);
      }
      try {
        const raw = await media.request<unknown>(`/store/playlists/${encodeURIComponent(id)}/order`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ orderedVideoIds: cleanIds }),
        });
        const rec = asRecord(raw);
        if (!rec || rec.ok === false) throw new Error("Invalid playlist response.");
        const playlist = asRecord(rec.playlist) ?? rec;
        const summary = parsePlaylistSummary(playlist);
        if (!summary) throw new Error("Invalid playlist response.");
        const tracks = mapTrackList(pickArray(playlist.items ?? playlist.tracks, ["items", "tracks"]));
        return { id: summary.id, name: summary.name, tracks, updatedAtMs: summary.updatedAtMs };
      } catch {
        throw new Error("Couldn't reorder playlist.");
      }
    },

    async removeFromPlaylist(playlistId, videoId) {
      const id = asString(playlistId, 128);
      if (!id) throw new Error("Invalid playlist.");
      const cleanVideoId = asString(videoId, 128);
      if (!cleanVideoId) throw new Error("Invalid track.");
      try {
        const res = await media.request<unknown>(
          `/store/playlists/${encodeURIComponent(id)}/tracks/${encodeURIComponent(cleanVideoId)}`,
          { method: "DELETE" },
        );
        const rec = asRecord(res);
        if (rec && rec.ok === false) throw new Error("Store rejected removal.");
      } catch {
        throw new Error("Couldn't remove track from playlist.");
      }
    },

    async clearHistory() {
      try {
        const res = await media.request<unknown>("/store/history", { method: "DELETE" });
        const rec = asRecord(res);
        if (rec && rec.ok === false) throw new Error("Store rejected clear.");
      } catch {
        throw new Error("Couldn't clear history.");
      }
    },

    async getDownloads() {
      try {
        const raw = await tryGet<unknown>("/store/downloads");
        if (!raw) return [];
        const rec = asRecord(raw);
        if (rec && rec.ok === false) return [];
        return mapStoredDownloads(raw);
      } catch {
        return [];
      }
    },

    async saveDownload(record) {
      const rec = asRecord(record);
      if (!rec) throw new Error("Invalid download.");
      const cleanVideoId = asString(rec.videoId, 128);
      if (!cleanVideoId) throw new Error("Invalid download.");
      const mappedTrack = mapTrack(rec.track);
      if (!mappedTrack) throw new Error("Invalid download track.");
      if (!isDownloadStatus(rec.status)) throw new Error("Invalid download status.");
      const status = rec.status;
      const progressRaw = asNumber(rec.progressPct);
      const progressPct = progressRaw !== undefined ? Math.max(0, Math.min(100, progressRaw)) : 0;
      const addedRaw = asNumber(rec.addedAtMs);
      const addedAtMs = addedRaw !== undefined ? Math.max(0, Math.round(addedRaw)) : 0;
      const updatedRaw = asNumber(rec.updatedAtMs) ?? addedRaw;
      const updatedAtMs = updatedRaw !== undefined ? Math.max(0, Math.round(updatedRaw)) : addedAtMs;
      const bytesDownloaded = nonNegativeInt(rec.bytesDownloaded);
      const totalBytes = nonNegativeInt(rec.totalBytes);
      const error = asString(rec.error, 300);
      const body = {
        track: toWireTrack(mappedTrack),
        status,
        progressPct,
        ...(bytesDownloaded !== undefined ? { bytesDownloaded } : {}),
        ...(totalBytes !== undefined ? { totalBytes } : {}),
        ...(error ? { error } : {}),
        addedAtMs,
        updatedAtMs,
      };
      try {
        const res = await media.request<unknown>(`/store/downloads/${encodeURIComponent(cleanVideoId)}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const result = asRecord(res);
        if (result && result.ok === false) throw new Error("Store rejected download.");
      } catch {
        throw new Error("Couldn't save download.");
      }
    },

    async removeDownload(videoId) {
      const cleanVideoId = asString(videoId, 128);
      if (!cleanVideoId) throw new Error("Invalid download.");
      try {
        const res = await media.request<unknown>(`/store/downloads/${encodeURIComponent(cleanVideoId)}`, {
          method: "DELETE",
        });
        const rec = asRecord(res);
        if (rec && rec.ok === false) throw new Error("Store rejected download delete.");
      } catch {
        throw new Error("Couldn't remove download.");
      }
    },

    async saveQueue(snapshot) {
      const entries = Array.isArray(snapshot.entries) ? snapshot.entries : [];
      const activeEntry = entries.find((entry) => entry.entryId === snapshot.activeEntryId) ?? null;
      const items = entries.map((entry) => ({ ...toWireTrack(entry.track), entryId: entry.entryId }));
      const body = {
        activeVideoId: activeEntry?.track.videoId ?? null,
        activeEntryId: snapshot.activeEntryId,
        activeIndex: Math.max(0, Math.round(snapshot.activeIndex)),
        positionMs: Math.max(0, Math.round(snapshot.positionMs)),
        items,
      };
      const raw = await media.request<unknown>("/store/queue", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const rec = asRecord(raw);
      if (rec && rec.ok === false) throw new Error("Store rejected queue.");
      const result: { bridgeEpochId?: string; committedQueueRev?: number } = {};
      if (rec && typeof rec.bridgeEpochId === "string") result.bridgeEpochId = rec.bridgeEpochId;
      if (rec && typeof rec.committedQueueRev === "number") result.committedQueueRev = rec.committedQueueRev;
      return result;
    },
  };
}

// Exported for focused regression tests / callers that need wire conversion.
export function storedTrackToWire(track: Track): Record<string, unknown> {
  return toWireTrack(track);
}

export function mapStoredQueueSnapshot(raw: unknown): StoredQueueSnapshot | null {
  return parseQueueSnapshot(raw);
}

export function mapStoredTracks(raw: unknown): Track[] {
  return mapTrackList(raw);
}

// Keep mapTracksWire referenced for helpers that need entryId preservation.
export function mapWireQueueItems(raw: unknown): Array<Record<string, unknown>> {
  return mapTracksWire(raw);
}
