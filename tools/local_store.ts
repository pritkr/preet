import { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

export const DEFAULT_DB_DIR = join(homedir(), ".local", "share", "preet");
export const DEFAULT_DB_PATH = join(DEFAULT_DB_DIR, "preet.db");
export const HISTORY_MAX_ROWS = 500;
export const HISTORY_DEDUPE_WINDOW_MS = 30_000;
export const DEFAULT_HISTORY_LIMIT = 50;
export const MAX_SETTING_KEY_LENGTH = 64;
export const MAX_SETTING_JSON_BYTES = 16 * 1024;
export const MAX_QUEUE_JSON_BYTES = 512 * 1024;

const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const SETTING_KEY_RE = /^[a-zA-Z][a-zA-Z0-9._-]{0,63}$/;

export const ALLOWED_SETTING_KEYS = new Set<string>([
  "volume",
  "muted",
  "repeatMode",
  "shuffle",
  "theme",
  "themeMode",
  "accentColor",
  "audioQuality",
  "autoplay",
  "crossfadeMs",
  "loudnessNormalization",
  "lyricsEnabled",
  "lyricsFontSize",
  "sponsorBlockEnabled",
  "sidebarCollapsed",
  "locale",
  "preampDb",
  "equalizerEnabled",
  "equalizerBands",
  "lastRoute",
  "windowState",
]);

export interface TrackInput {
  videoId: string;
  title?: string | null;
  artist?: string | null;
  album?: string | null;
  thumbnailUrl?: string | null;
  durationMs?: number | null;
  entryId?: string | null;
}

export interface LikedTrack {
  videoId: string;
  title: string;
  artist: string;
  album: string | null;
  thumbnailUrl: string | null;
  durationMs: number | null;
  likedAtMs: number;
}

export interface PlaylistSummary {
  id: string;
  name: string;
  description: string | null;
  artworkUrl: string | null;
  itemCount: number;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface PlaylistItem {
  playlistId: string;
  position: number;
  videoId: string;
  title: string;
  artist: string;
  thumbnailUrl: string | null;
  durationMs: number | null;
  addedAtMs: number;
}

export interface PlaylistDetail extends PlaylistSummary {
  items: PlaylistItem[];
}

export interface HistoryEntry {
  id: number;
  videoId: string;
  title: string;
  artist: string;
  thumbnailUrl: string | null;
  durationMs: number | null;
  playedAtMs: number;
}

export interface QueueTrack {
  videoId: string;
  title: string;
  artist: string;
  album: string | null;
  thumbnailUrl: string | null;
  durationMs: number | null;
  entryId?: string;
}

export interface QueueState {
  activeVideoId: string | null;
  activeEntryId?: string | null;
  activeIndex?: number | null;
  positionMs: number;
  items: QueueTrack[];
  updatedAtMs: number;
}

export interface SaveQueueStateInput {
  activeVideoId?: string | null;
  activeEntryId?: string | null;
  activeIndex?: number | null;
  positionMs?: number | null;
  items: TrackInput[];
}

export interface LocalStore {
  readonly dbPath: string;
  listLikes(): LikedTrack[];
  toggleLike(track: TrackInput): { liked: boolean; track: LikedTrack };
  isLiked(videoId: string): boolean;
  listPlaylists(): PlaylistSummary[];
  getPlaylist(id: string): PlaylistDetail | null;
  createPlaylist(name: string, description?: string | null, artworkUrl?: string | null): PlaylistSummary;
  deletePlaylist(id: string): boolean;
  addTrackToPlaylist(id: string, track: TrackInput): PlaylistItem | null;
  removeTrackFromPlaylist(id: string, videoId: string): boolean;
  listHistory(limit?: number): HistoryEntry[];
  recordPlay(track: TrackInput, playedAtMs?: number): HistoryEntry;
  getQueueState(): QueueState;
  saveQueueState(input: SaveQueueStateInput): QueueState;
  getAllSettings(): Record<string, unknown>;
  setSetting(key: string, value: unknown): void;
  close(): void;
}

function resolveDbPath(explicitPath?: string): string {
  const raw = explicitPath?.trim() || process.env.PREET_DB_PATH?.trim() || DEFAULT_DB_PATH;
  if (raw === ":memory:") return ":memory:";
  return resolve(raw);
}

function ensureDbDirectoryAndPermissions(dbPath: string): void {
  if (dbPath === ":memory:") return;
  const parent = dirname(dbPath);
  const parentExisted = existsSync(parent);
  if (!parentExisted) {
    mkdirSync(parent, { recursive: true, mode: 0o700 });
  }
  if (!parentExisted || resolve(parent) === resolve(DEFAULT_DB_DIR)) {
    try {
      chmodSync(parent, 0o700);
    } catch {
      // Best-effort on filesystems that do not support POSIX modes.
    }
  }
}

function tightenDbFileMode(dbPath: string): void {
  if (dbPath === ":memory:") return;
  try {
    if (existsSync(dbPath)) chmodSync(dbPath, 0o600);
  } catch {
    // Best-effort on filesystems that do not support POSIX modes.
  }
}

function normalizeVideoId(value: unknown): string {
  if (typeof value !== "string") {
    throw new Error("Invalid videoId: expected non-empty string");
  }
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 128 || CONTROL_CHAR_RE.test(trimmed)) {
    throw new Error("Invalid videoId");
  }
  return trimmed;
}

function normalizeOptionalText(value: unknown, maxLen: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, maxLen);
}

function normalizeRequiredText(value: unknown, fallback: string, maxLen: number): string {
  return normalizeOptionalText(value, maxLen) ?? fallback;
}

function normalizeOptionalUrl(value: unknown): string | null {
  const text = normalizeOptionalText(value, 2048);
  if (!text) return null;
  if (CONTROL_CHAR_RE.test(text)) return null;
  return text;
}

function normalizeDurationMs(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  return Math.floor(value);
}

function normalizePositionMs(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return 0;
  return Math.floor(value);
}

function normalizeTrack(input: TrackInput): QueueTrack {
  const entryId = normalizeOptionalText(input?.entryId, 128);
  return {
    videoId: normalizeVideoId(input?.videoId),
    title: normalizeRequiredText(input?.title, "Untitled", 512),
    artist: normalizeRequiredText(input?.artist, "Unknown Artist", 512),
    album: normalizeOptionalText(input?.album, 512),
    thumbnailUrl: normalizeOptionalUrl(input?.thumbnailUrl),
    durationMs: normalizeDurationMs(input?.durationMs),
    ...(entryId ? { entryId } : {}),
  };
}

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (typeof raw !== "string" || !raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function serializeSettingValue(value: unknown): string {
  if (value === undefined) {
    throw new Error("Setting value cannot be undefined");
  }
  if (typeof value === "number" && !Number.isFinite(value)) {
    throw new Error("Setting value must be finite JSON");
  }
  if (typeof value === "function" || typeof value === "symbol" || typeof value === "bigint") {
    throw new Error("Setting value must be JSON-serializable");
  }
  let serialized: string;
  try {
    serialized = JSON.stringify(value, (_k, v) => {
      if (typeof v === "number" && !Number.isFinite(v)) {
        throw new Error("Setting value must not contain NaN or Infinity");
      }
      if (typeof v === "function" || typeof v === "symbol" || typeof v === "bigint") {
        throw new Error("Setting value must be JSON-serializable");
      }
      return v;
    });
  } catch (err) {
    throw new Error(`Invalid JSON setting value: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (typeof serialized !== "string") {
    throw new Error("Setting value must be JSON-serializable");
  }
  if (Buffer.byteLength(serialized, "utf8") > MAX_SETTING_JSON_BYTES) {
    throw new Error(`Setting value exceeds ${MAX_SETTING_JSON_BYTES} bytes`);
  }
  // Confirm strict round-trip parse.
  JSON.parse(serialized);
  return serialized;
}

function validateSettingKey(key: unknown): string {
  if (typeof key !== "string") {
    throw new Error("Setting key must be a string");
  }
  if (key.length === 0 || key.length > MAX_SETTING_KEY_LENGTH || !SETTING_KEY_RE.test(key)) {
    throw new Error(`Invalid setting key: ${String(key)}`);
  }
  if (!ALLOWED_SETTING_KEYS.has(key)) {
    throw new Error(`Setting key not allowed: ${key}`);
  }
  return key;
}

function coerceQueueTrack(raw: unknown): QueueTrack | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  try {
    const entryId = normalizeOptionalText(obj.entryId, 128);
    return {
      videoId: normalizeVideoId(obj.videoId),
      title: normalizeRequiredText(obj.title, "Untitled", 512),
      artist: normalizeRequiredText(obj.artist, "Unknown Artist", 512),
      album: normalizeOptionalText(obj.album, 512),
      thumbnailUrl: normalizeOptionalUrl(obj.thumbnailUrl),
      durationMs: normalizeDurationMs(obj.durationMs),
      ...(entryId ? { entryId } : {}),
    };
  } catch {
    return null;
  }
}

function initSchema(db: Database): void {
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(`
    CREATE TABLE IF NOT EXISTS likes (
      video_id TEXT PRIMARY KEY,
      title TEXT,
      artist TEXT,
      album TEXT,
      thumbnail_url TEXT,
      duration_ms INTEGER,
      liked_at_ms INTEGER
    );

    CREATE TABLE IF NOT EXISTS playlists (
      id TEXT PRIMARY KEY,
      name TEXT,
      description TEXT,
      artwork_url TEXT,
      created_at_ms INTEGER,
      updated_at_ms INTEGER
    );

    CREATE TABLE IF NOT EXISTS playlist_items (
      playlist_id TEXT,
      position INTEGER,
      video_id TEXT,
      title TEXT,
      artist TEXT,
      thumbnail_url TEXT,
      duration_ms INTEGER,
      added_at_ms INTEGER,
      PRIMARY KEY(playlist_id, position),
      FOREIGN KEY(playlist_id) REFERENCES playlists(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      video_id TEXT,
      title TEXT,
      artist TEXT,
      thumbnail_url TEXT,
      duration_ms INTEGER,
      played_at_ms INTEGER
    );

    CREATE TABLE IF NOT EXISTS queue_state (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      active_video_id TEXT,
      active_entry_id TEXT,
      active_index INTEGER,
      position_ms INTEGER,
      items_json TEXT,
      updated_at_ms INTEGER
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value_json TEXT,
      updated_at_ms INTEGER
    );
  `);

  // Additive migration for existing databases created before active_entry_id / active_index.
  const queueCols = db.query<{ name: string }, []>(`PRAGMA table_info(queue_state);`).all();
  const queueColNames = new Set(queueCols.map((c) => c.name));
  if (!queueColNames.has("active_entry_id")) {
    db.exec(`ALTER TABLE queue_state ADD COLUMN active_entry_id TEXT;`);
  }
  if (!queueColNames.has("active_index")) {
    db.exec(`ALTER TABLE queue_state ADD COLUMN active_index INTEGER;`);
  }
}

interface LikeRow {
  video_id: string;
  title: string | null;
  artist: string | null;
  album: string | null;
  thumbnail_url: string | null;
  duration_ms: number | null;
  liked_at_ms: number | null;
}

interface PlaylistRow {
  id: string;
  name: string | null;
  description: string | null;
  artwork_url: string | null;
  created_at_ms: number | null;
  updated_at_ms: number | null;
  item_count?: number | null;
}

interface PlaylistItemRow {
  playlist_id: string;
  position: number;
  video_id: string;
  title: string | null;
  artist: string | null;
  thumbnail_url: string | null;
  duration_ms: number | null;
  added_at_ms: number | null;
}

interface HistoryRow {
  id: number;
  video_id: string;
  title: string | null;
  artist: string | null;
  thumbnail_url: string | null;
  duration_ms: number | null;
  played_at_ms: number | null;
}

interface QueueStateRow {
  active_video_id: string | null;
  active_entry_id: string | null;
  active_index: number | null;
  position_ms: number | null;
  items_json: string | null;
  updated_at_ms: number | null;
}

interface SettingRow {
  key: string;
  value_json: string | null;
}

function mapLikeRow(row: LikeRow): LikedTrack {
  return {
    videoId: row.video_id,
    title: row.title ?? "Untitled",
    artist: row.artist ?? "Unknown Artist",
    album: row.album ?? null,
    thumbnailUrl: row.thumbnail_url ?? null,
    durationMs: row.duration_ms ?? null,
    likedAtMs: row.liked_at_ms ?? 0,
  };
}

function mapPlaylistRow(row: PlaylistRow): PlaylistSummary {
  return {
    id: row.id,
    name: row.name ?? "Untitled Playlist",
    description: row.description ?? null,
    artworkUrl: row.artwork_url ?? null,
    itemCount: typeof row.item_count === "number" ? row.item_count : 0,
    createdAtMs: row.created_at_ms ?? 0,
    updatedAtMs: row.updated_at_ms ?? 0,
  };
}

function mapPlaylistItemRow(row: PlaylistItemRow): PlaylistItem {
  return {
    playlistId: row.playlist_id,
    position: row.position,
    videoId: row.video_id,
    title: row.title ?? "Untitled",
    artist: row.artist ?? "Unknown Artist",
    thumbnailUrl: row.thumbnail_url ?? null,
    durationMs: row.duration_ms ?? null,
    addedAtMs: row.added_at_ms ?? 0,
  };
}

function mapHistoryRow(row: HistoryRow): HistoryEntry {
  return {
    id: row.id,
    videoId: row.video_id,
    title: row.title ?? "Untitled",
    artist: row.artist ?? "Unknown Artist",
    thumbnailUrl: row.thumbnail_url ?? null,
    durationMs: row.duration_ms ?? null,
    playedAtMs: row.played_at_ms ?? 0,
  };
}

export function createLocalStore(explicitDbPath?: string): LocalStore {
  const dbPath = resolveDbPath(explicitDbPath);
  ensureDbDirectoryAndPermissions(dbPath);
  const db = new Database(dbPath, { create: true });
  initSchema(db);
  tightenDbFileMode(dbPath);

  const selectLikesStmt = db.query<LikeRow, []>(
    `SELECT video_id, title, artist, album, thumbnail_url, duration_ms, liked_at_ms
     FROM likes ORDER BY liked_at_ms DESC, video_id ASC`,
  );
  const selectLikeByIdStmt = db.query<LikeRow, [string]>(
    `SELECT video_id, title, artist, album, thumbnail_url, duration_ms, liked_at_ms
     FROM likes WHERE video_id = ?`,
  );
  const insertLikeStmt = db.query<void, [string, string, string, string | null, string | null, number | null, number]>(
    `INSERT INTO likes (video_id, title, artist, album, thumbnail_url, duration_ms, liked_at_ms)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  const deleteLikeStmt = db.query<void, [string]>(`DELETE FROM likes WHERE video_id = ?`);

  const selectPlaylistsStmt = db.query<PlaylistRow, []>(
    `SELECT p.id, p.name, p.description, p.artwork_url, p.created_at_ms, p.updated_at_ms,
            COUNT(i.video_id) AS item_count
     FROM playlists p
     LEFT JOIN playlist_items i ON i.playlist_id = p.id
     GROUP BY p.id
     ORDER BY p.updated_at_ms DESC, p.created_at_ms DESC`,
  );
  const selectPlaylistByIdStmt = db.query<PlaylistRow, [string]>(
    `SELECT p.id, p.name, p.description, p.artwork_url, p.created_at_ms, p.updated_at_ms,
            COUNT(i.video_id) AS item_count
     FROM playlists p
     LEFT JOIN playlist_items i ON i.playlist_id = p.id
     WHERE p.id = ?
     GROUP BY p.id`,
  );
  const selectPlaylistItemsStmt = db.query<PlaylistItemRow, [string]>(
    `SELECT playlist_id, position, video_id, title, artist, thumbnail_url, duration_ms, added_at_ms
     FROM playlist_items WHERE playlist_id = ? ORDER BY position ASC`,
  );
  const selectPlaylistItemByVideoStmt = db.query<PlaylistItemRow, [string, string]>(
    `SELECT playlist_id, position, video_id, title, artist, thumbnail_url, duration_ms, added_at_ms
     FROM playlist_items WHERE playlist_id = ? AND video_id = ? ORDER BY position ASC LIMIT 1`,
  );
  const insertPlaylistStmt = db.query<void, [string, string, string | null, string | null, number, number]>(
    `INSERT INTO playlists (id, name, description, artwork_url, created_at_ms, updated_at_ms)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );
  const deletePlaylistStmt = db.query<void, [string]>(`DELETE FROM playlists WHERE id = ?`);
  const updatePlaylistUpdatedAtStmt = db.query<void, [number, string]>(
    `UPDATE playlists SET updated_at_ms = ? WHERE id = ?`,
  );
  const selectMaxPositionStmt = db.query<{ max_pos: number | null }, [string]>(
    `SELECT MAX(position) AS max_pos FROM playlist_items WHERE playlist_id = ?`,
  );
  const insertPlaylistItemStmt = db.query<
    void,
    [string, number, string, string, string, string | null, number | null, number]
  >(
    `INSERT INTO playlist_items (playlist_id, position, video_id, title, artist, thumbnail_url, duration_ms, added_at_ms)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const deletePlaylistItemStmt = db.query<void, [string, string]>(
    `DELETE FROM playlist_items WHERE playlist_id = ? AND video_id = ?`,
  );
  const deleteAllPlaylistItemsStmt = db.query<void, [string]>(
    `DELETE FROM playlist_items WHERE playlist_id = ?`,
  );

  const selectHistoryStmt = db.query<HistoryRow, [number]>(
    `SELECT id, video_id, title, artist, thumbnail_url, duration_ms, played_at_ms
     FROM history ORDER BY played_at_ms DESC, id DESC LIMIT ?`,
  );
  const selectLastHistoryStmt = db.query<HistoryRow, []>(
    `SELECT id, video_id, title, artist, thumbnail_url, duration_ms, played_at_ms
     FROM history ORDER BY id DESC LIMIT 1`,
  );
  const insertHistoryStmt = db.query<void, [string, string, string, string | null, number | null, number]>(
    `INSERT INTO history (video_id, title, artist, thumbnail_url, duration_ms, played_at_ms)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );
  const pruneHistoryStmt = db.query<void, [number]>(
    `DELETE FROM history
     WHERE id NOT IN (SELECT id FROM history ORDER BY id DESC LIMIT ?)`,
  );

  const selectQueueStateStmt = db.query<QueueStateRow, []>(
    `SELECT active_video_id, active_entry_id, active_index, position_ms, items_json, updated_at_ms
     FROM queue_state WHERE id = 1`,
  );
  const upsertQueueStateStmt = db.query<void, [string | null, string | null, number | null, number, string, number]>(
    `INSERT INTO queue_state (id, active_video_id, active_entry_id, active_index, position_ms, items_json, updated_at_ms)
     VALUES (1, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       active_video_id = excluded.active_video_id,
       active_entry_id = excluded.active_entry_id,
       active_index = excluded.active_index,
       position_ms = excluded.position_ms,
       items_json = excluded.items_json,
       updated_at_ms = excluded.updated_at_ms`,
  );

  const selectSettingsStmt = db.query<SettingRow, []>(
    `SELECT key, value_json FROM settings ORDER BY key ASC`,
  );
  const upsertSettingStmt = db.query<void, [string, string, number]>(
    `INSERT INTO settings (key, value_json, updated_at_ms)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET
       value_json = excluded.value_json,
       updated_at_ms = excluded.updated_at_ms`,
  );

  const toggleLikeTx = db.transaction((track: QueueTrack): { liked: boolean; track: LikedTrack } => {
    const existing = selectLikeByIdStmt.get(track.videoId);
    if (existing) {
      deleteLikeStmt.run(track.videoId);
      return { liked: false, track: mapLikeRow(existing) };
    }
    const likedAtMs = Date.now();
    insertLikeStmt.run(
      track.videoId,
      track.title,
      track.artist,
      track.album,
      track.thumbnailUrl,
      track.durationMs,
      likedAtMs,
    );
    return {
      liked: true,
      track: {
        ...track,
        likedAtMs,
      },
    };
  });

  const addTrackToPlaylistTx = db.transaction((playlistId: string, track: QueueTrack): PlaylistItem | null => {
    const playlist = selectPlaylistByIdStmt.get(playlistId);
    if (!playlist) return null;
    const existing = selectPlaylistItemByVideoStmt.get(playlistId, track.videoId);
    if (existing) return mapPlaylistItemRow(existing);
    const maxRow = selectMaxPositionStmt.get(playlistId);
    const position = typeof maxRow?.max_pos === "number" ? maxRow.max_pos + 1 : 0;
    const addedAtMs = Date.now();
    insertPlaylistItemStmt.run(
      playlistId,
      position,
      track.videoId,
      track.title,
      track.artist,
      track.thumbnailUrl,
      track.durationMs,
      addedAtMs,
    );
    updatePlaylistUpdatedAtStmt.run(addedAtMs, playlistId);
    return {
      playlistId,
      position,
      videoId: track.videoId,
      title: track.title,
      artist: track.artist,
      thumbnailUrl: track.thumbnailUrl,
      durationMs: track.durationMs,
      addedAtMs,
    };
  });

  const removeTrackFromPlaylistTx = db.transaction((playlistId: string, videoId: string): boolean => {
    const res = deletePlaylistItemStmt.run(playlistId, videoId);
    if (res.changes === 0) return false;
    const remaining = selectPlaylistItemsStmt.all(playlistId);
    deleteAllPlaylistItemsStmt.run(playlistId);
    for (let i = 0; i < remaining.length; i++) {
      const row = remaining[i];
      insertPlaylistItemStmt.run(
        playlistId,
        i,
        row.video_id,
        row.title ?? "Untitled",
        row.artist ?? "Unknown Artist",
        row.thumbnail_url,
        row.duration_ms,
        row.added_at_ms ?? Date.now(),
      );
    }
    updatePlaylistUpdatedAtStmt.run(Date.now(), playlistId);
    return true;
  });

  const recordPlayTx = db.transaction((track: QueueTrack, nowMs: number): HistoryEntry => {
    const last = selectLastHistoryStmt.get();
    if (
      last &&
      last.video_id === track.videoId &&
      typeof last.played_at_ms === "number" &&
      Math.abs(nowMs - last.played_at_ms) <= HISTORY_DEDUPE_WINDOW_MS
    ) {
      return mapHistoryRow(last);
    }
    const res = insertHistoryStmt.run(
      track.videoId,
      track.title,
      track.artist,
      track.thumbnailUrl,
      track.durationMs,
      nowMs,
    );
    pruneHistoryStmt.run(HISTORY_MAX_ROWS);
    return {
      id: Number(res.lastInsertRowid),
      videoId: track.videoId,
      title: track.title,
      artist: track.artist,
      thumbnailUrl: track.thumbnailUrl,
      durationMs: track.durationMs,
      playedAtMs: nowMs,
    };
  });

  return {
    dbPath,

    listLikes(): LikedTrack[] {
      return selectLikesStmt.all().map(mapLikeRow);
    },

    toggleLike(track: TrackInput): { liked: boolean; track: LikedTrack } {
      return toggleLikeTx(normalizeTrack(track));
    },

    isLiked(videoId: string): boolean {
      const id = normalizeVideoId(videoId);
      return selectLikeByIdStmt.get(id) !== null;
    },

    listPlaylists(): PlaylistSummary[] {
      return selectPlaylistsStmt.all().map(mapPlaylistRow);
    },

    getPlaylist(id: string): PlaylistDetail | null {
      const trimmed = typeof id === "string" ? id.trim() : "";
      if (!trimmed) return null;
      const row = selectPlaylistByIdStmt.get(trimmed);
      if (!row) return null;
      const items = selectPlaylistItemsStmt.all(trimmed).map(mapPlaylistItemRow);
      return {
        ...mapPlaylistRow(row),
        itemCount: items.length,
        items,
      };
    },

    createPlaylist(name: string, description?: string | null, artworkUrl?: string | null): PlaylistSummary {
      const cleanName = normalizeOptionalText(name, 256);
      if (!cleanName) {
        throw new Error("Playlist name is required");
      }
      const cleanDescription = normalizeOptionalText(description, 1024);
      const cleanArtwork = normalizeOptionalUrl(artworkUrl);
      const nowMs = Date.now();
      const id = `pl_${randomUUID()}`;
      insertPlaylistStmt.run(id, cleanName, cleanDescription, cleanArtwork, nowMs, nowMs);
      return {
        id,
        name: cleanName,
        description: cleanDescription,
        artworkUrl: cleanArtwork,
        itemCount: 0,
        createdAtMs: nowMs,
        updatedAtMs: nowMs,
      };
    },

    deletePlaylist(id: string): boolean {
      const trimmed = typeof id === "string" ? id.trim() : "";
      if (!trimmed) return false;
      const res = deletePlaylistStmt.run(trimmed);
      return res.changes > 0;
    },

    addTrackToPlaylist(id: string, track: TrackInput): PlaylistItem | null {
      const trimmed = typeof id === "string" ? id.trim() : "";
      if (!trimmed) return null;
      return addTrackToPlaylistTx(trimmed, normalizeTrack(track));
    },

    removeTrackFromPlaylist(id: string, videoId: string): boolean {
      const trimmedId = typeof id === "string" ? id.trim() : "";
      if (!trimmedId) return false;
      let cleanVideoId: string;
      try {
        cleanVideoId = normalizeVideoId(videoId);
      } catch {
        return false;
      }
      return removeTrackFromPlaylistTx(trimmedId, cleanVideoId);
    },

    listHistory(limit = DEFAULT_HISTORY_LIMIT): HistoryEntry[] {
      const numeric = typeof limit === "number" && Number.isFinite(limit) ? Math.floor(limit) : DEFAULT_HISTORY_LIMIT;
      const clamped = Math.max(1, Math.min(HISTORY_MAX_ROWS, numeric));
      return selectHistoryStmt.all(clamped).map(mapHistoryRow);
    },

    recordPlay(track: TrackInput, playedAtMs?: number): HistoryEntry {
      const normalized = normalizeTrack(track);
      const nowMs = typeof playedAtMs === "number" && Number.isFinite(playedAtMs) ? Math.floor(playedAtMs) : Date.now();
      return recordPlayTx(normalized, nowMs);
    },

    getQueueState(): QueueState {
      const row = selectQueueStateStmt.get();
      if (!row) {
        return {
          activeVideoId: null,
          positionMs: 0,
          items: [],
          updatedAtMs: 0,
        };
      }
      const parsed = safeParseJson<unknown>(row.items_json, []);
      const items = Array.isArray(parsed)
        ? parsed.map(coerceQueueTrack).filter((t): t is QueueTrack => t !== null)
        : [];
      const activeEntryId =
        typeof row.active_entry_id === "string" && row.active_entry_id.trim().length > 0
          ? row.active_entry_id.trim()
          : undefined;
      const activeIndex =
        typeof row.active_index === "number" && Number.isFinite(row.active_index) && row.active_index >= 0
          ? Math.trunc(row.active_index)
          : undefined;
      return {
        activeVideoId: row.active_video_id ?? null,
        ...(activeEntryId !== undefined ? { activeEntryId } : {}),
        ...(activeIndex !== undefined ? { activeIndex } : {}),
        positionMs: normalizePositionMs(row.position_ms),
        items,
        updatedAtMs: row.updated_at_ms ?? 0,
      };
    },

    saveQueueState(input: SaveQueueStateInput): QueueState {
      const items = Array.isArray(input?.items) ? input.items.map(normalizeTrack) : [];
      const activeVideoId =
        input?.activeVideoId === null || input?.activeVideoId === undefined || input?.activeVideoId === ""
          ? null
          : normalizeVideoId(input.activeVideoId);
      const activeEntryId =
        input?.activeEntryId === null || input?.activeEntryId === undefined
          ? null
          : normalizeOptionalText(input.activeEntryId, 128);
      const activeIndex =
        typeof input?.activeIndex === "number" && Number.isFinite(input.activeIndex) && input.activeIndex >= 0
          ? Math.trunc(input.activeIndex)
          : null;
      const positionMs = normalizePositionMs(input?.positionMs);
      const itemsJson = JSON.stringify(items);
      if (Buffer.byteLength(itemsJson, "utf8") > MAX_QUEUE_JSON_BYTES) {
        throw new Error(`Queue items exceed ${MAX_QUEUE_JSON_BYTES} bytes`);
      }
      const updatedAtMs = Date.now();
      upsertQueueStateStmt.run(activeVideoId, activeEntryId, activeIndex, positionMs, itemsJson, updatedAtMs);
      return {
        activeVideoId,
        ...(activeEntryId !== null ? { activeEntryId } : {}),
        ...(activeIndex !== null ? { activeIndex } : {}),
        positionMs,
        items,
        updatedAtMs,
      };
    },

    getAllSettings(): Record<string, unknown> {
      const out: Record<string, unknown> = {};
      for (const row of selectSettingsStmt.all()) {
        if (!row.value_json) continue;
        try {
          out[row.key] = JSON.parse(row.value_json);
        } catch {
          // Skip corrupted JSON rows instead of crashing.
        }
      }
      return out;
    },

    setSetting(key: string, value: unknown): void {
      const cleanKey = validateSettingKey(key);
      const valueJson = serializeSettingValue(value);
      upsertSettingStmt.run(cleanKey, valueJson, Date.now());
    },

    close(): void {
      db.close();
    },
  };
}

export const openLocalStore = createLocalStore;
