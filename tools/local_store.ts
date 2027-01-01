import { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

export const DEFAULT_DB_DIR = join(homedir(), ".local", "share", "preet");
export const DEFAULT_DB_PATH = join(DEFAULT_DB_DIR, "preet.db");
export const GUEST_ACCOUNT_ID = "guest";
export const HISTORY_MAX_ROWS = 500;
export const HISTORY_DEDUPE_WINDOW_MS = 30_000;
export const DEFAULT_HISTORY_LIMIT = 50;
export const SEARCH_HISTORY_MAX_ROWS = 100;
export const DEFAULT_SEARCH_HISTORY_LIMIT = 20;
export const MAX_ACCOUNT_ID_LENGTH = 128;
export const MAX_SETTING_KEY_LENGTH = 64;
export const MAX_SETTING_JSON_BYTES = 16 * 1024;
export const MAX_QUEUE_JSON_BYTES = 512 * 1024;
export const MAX_METADATA_JSON_BYTES = 16 * 1024;
export const RESUME_MIN_DURATION_MS = 600_000;
export const RESUME_COMPLETE_RATIO = 0.95;

export function isResumePositionComplete(positionMs: number, durationMs: number | null): boolean {
  if (durationMs === null || !Number.isFinite(durationMs) || durationMs <= 0) return false;
  if (!Number.isFinite(positionMs) || positionMs < 0) return false;
  return positionMs >= durationMs * RESUME_COMPLETE_RATIO;
}

const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const CONTROL_CHAR_GLOBAL_RE = /[\x00-\x1f\x7f]/g;
const SETTING_KEY_RE = /^[a-zA-Z][a-zA-Z0-9._-]{0,63}$/;
const SAVED_ITEM_TYPES = new Set<SavedItemType>(["album", "artist", "podcast"]);
const DOWNLOAD_STATUSES = new Set<DownloadStatus>([
  "queued",
  "downloading",
  "completed",
  "failed",
  "paused",
]);

export const ALLOWED_SETTING_KEYS = new Set<string>([
  "volume",
  "muted",
  "repeatMode",
  "shuffle",
  "theme",
  "themeMode",
  "reduceMotion",
  "boostEnabled",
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

export type SavedItemType = "album" | "artist" | "podcast";
export type DownloadStatus = "queued" | "downloading" | "completed" | "failed" | "paused";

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

export interface SavedItemInput {
  itemType: SavedItemType;
  itemId: string;
  title?: string | null;
  subtitle?: string | null;
  artworkUrl?: string | null;
  metadata?: Record<string, unknown> | null;
}

export interface SavedItem {
  itemType: SavedItemType;
  itemId: string;
  title: string;
  subtitle: string | null;
  artworkUrl: string | null;
  metadata: Record<string, unknown> | null;
  savedAtMs: number;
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
  scrobbledAtMs?: number | null;
  resumePositionMs?: number | null;
}

export interface RecordPlayOptions {
  scrobbledAtMs?: number | null;
  resumePositionMs?: number | null;
}

export interface SearchHistoryEntry {
  query: string;
  searchedAtMs: number;
}

export interface PlaybackPosition {
  videoId: string;
  positionMs: number;
  durationMs: number | null;
  updatedAtMs: number;
}

export interface DownloadRecord {
  videoId: string;
  title: string;
  artist: string;
  album: string | null;
  thumbnailUrl: string | null;
  durationMs: number | null;
  status: DownloadStatus;
  progressPct: number;
  bytesDownloaded: number | null;
  totalBytes: number | null;
  localPath: string | null;
  error: string | null;
  addedAtMs: number;
  updatedAtMs: number;
}

export interface DownloadRecordInput {
  videoId: string;
  title?: string | null;
  artist?: string | null;
  album?: string | null;
  thumbnailUrl?: string | null;
  durationMs?: number | null;
  status?: DownloadStatus;
  progressPct?: number | null;
  bytesDownloaded?: number | null;
  totalBytes?: number | null;
  localPath?: string | null;
  error?: string | null;
  addedAtMs?: number | null;
  updatedAtMs?: number | null;
}

export interface DownloadStatusUpdate {
  status?: DownloadStatus;
  progressPct?: number | null;
  bytesDownloaded?: number | null;
  totalBytes?: number | null;
  localPath?: string | null;
  error?: string | null;
  updatedAtMs?: number | null;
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

export interface GuestMergeOptions {
  clearGuest?: boolean;
}

export interface GuestMergeResult {
  likesMerged: number;
  savedItemsMerged: number;
  playlistsMerged: number;
  historyMerged: number;
  searchHistoryMerged: number;
  positionsMerged: number;
  downloadsMerged: number;
  settingsMerged: number;
  queueMerged: boolean;
}

export interface LocalStoreOptions {
  dbPath?: string;
  accountId?: string | null;
}

export interface LocalStore {
  readonly dbPath: string;
  // Account scope & isolation
  getActiveAccount(): string;
  setActiveAccount(accountId: string | null): string;
  signOut(): void;
  listAccounts(): string[];
  mergeGuestIntoAccount(targetAccountId: string, options?: GuestMergeOptions): GuestMergeResult;
  clearAccountData(accountId?: string): void;
  // Likes
  listLikes(): LikedTrack[];
  toggleLike(track: TrackInput): { liked: boolean; track: LikedTrack };
  isLiked(videoId: string): boolean;
  // Saved albums / artists / podcasts
  listSavedItems(itemType?: SavedItemType): SavedItem[];
  saveItem(input: SavedItemInput): SavedItem;
  removeSavedItem(itemType: SavedItemType, itemId: string): boolean;
  isItemSaved(itemType: SavedItemType, itemId: string): boolean;
  toggleSavedItem(input: SavedItemInput): { saved: boolean; item: SavedItem };
  // Custom playlists
  listPlaylists(): PlaylistSummary[];
  getPlaylist(id: string): PlaylistDetail | null;
  createPlaylist(name: string, description?: string | null, artworkUrl?: string | null): PlaylistSummary;
  renamePlaylist(id: string, name: string, description?: string | null): PlaylistSummary | null;
  deletePlaylist(id: string): boolean;
  addTrackToPlaylist(id: string, track: TrackInput): PlaylistItem | null;
  removeTrackFromPlaylist(id: string, videoId: string): boolean;
  reorderPlaylistTracks(id: string, orderedVideoIds: string[]): PlaylistDetail | null;
  // Search history
  listSearchHistory(limit?: number): SearchHistoryEntry[];
  recordSearch(query: string, searchedAtMs?: number): SearchHistoryEntry;
  removeSearchHistoryItem(query: string): boolean;
  clearSearchHistory(): number;
  // Playback history & resume positions
  listHistory(limit?: number): HistoryEntry[];
  recordPlay(track: TrackInput, playedAtMs?: number, options?: RecordPlayOptions): HistoryEntry;
  clearHistory(): number;
  getResumePosition(videoId: string): PlaybackPosition | null;
  saveResumePosition(
    videoId: string,
    positionMs: number,
    durationMs?: number | null,
    updatedAtMs?: number,
  ): PlaybackPosition;
  clearResumePosition(videoId: string): boolean;
  listResumePositions(limit?: number): PlaybackPosition[];
  // Offline downloads
  listDownloads(status?: DownloadStatus): DownloadRecord[];
  getDownload(videoId: string): DownloadRecord | null;
  upsertDownload(input: DownloadRecordInput): DownloadRecord;
  updateDownloadStatus(videoId: string, update: DownloadStatusUpdate): DownloadRecord | null;
  removeDownload(videoId: string): boolean;
  clearDownloads(status?: DownloadStatus): number;
  // Queue & settings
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
  for (const filePath of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`, `${dbPath}-journal`]) {
    try {
      if (existsSync(filePath)) chmodSync(filePath, 0o600);
    } catch {
      // Best-effort on filesystems that do not support POSIX modes.
    }
  }
}

function normalizeAccountId(value: unknown): string {
  if (value === null || value === undefined) return GUEST_ACCOUNT_ID;
  if (typeof value !== "string") {
    throw new Error("Invalid accountId: expected string");
  }
  const trimmed = value.trim();
  if (!trimmed) return GUEST_ACCOUNT_ID;
  if (trimmed.length > MAX_ACCOUNT_ID_LENGTH || CONTROL_CHAR_RE.test(trimmed)) {
    throw new Error("Invalid accountId");
  }
  return trimmed;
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

function normalizeEntityId(value: unknown, label: string): string {
  if (typeof value !== "string") {
    throw new Error(`Invalid ${label}: expected non-empty string`);
  }
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 256 || CONTROL_CHAR_RE.test(trimmed)) {
    throw new Error(`Invalid ${label}`);
  }
  return trimmed;
}

function normalizeSavedItemType(value: unknown): SavedItemType {
  if (typeof value !== "string" || !SAVED_ITEM_TYPES.has(value as SavedItemType)) {
    throw new Error(`Invalid saved item type: ${String(value)}`);
  }
  return value as SavedItemType;
}

function normalizeDownloadStatus(value: unknown, fallback: DownloadStatus = "queued"): DownloadStatus {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "string" || !DOWNLOAD_STATUSES.has(value as DownloadStatus)) {
    throw new Error(`Invalid download status: ${String(value)}`);
  }
  return value as DownloadStatus;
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

function normalizeOptionalPath(value: unknown): string | null {
  const text = normalizeOptionalText(value, 1024);
  if (!text) return null;
  if (CONTROL_CHAR_RE.test(text)) return null;
  return text;
}

function normalizeDurationMs(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  return Math.floor(value);
}

function normalizeNonNegativeIntOrNull(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  return Math.floor(value);
}

function normalizePositionMs(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return 0;
  return Math.floor(value);
}

function normalizeProgressPct(value: unknown, fallback = 0): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  if (value < 0) return 0;
  if (value > 100) return 100;
  return value;
}

function normalizeTimestampMs(value: unknown, fallback = Date.now()): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return fallback;
  return Math.floor(value);
}

function normalizeSearchQuery(value: unknown): string {
  if (typeof value !== "string") {
    throw new Error("Search query must be a non-empty string");
  }
  const cleaned = value.replace(CONTROL_CHAR_GLOBAL_RE, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) {
    throw new Error("Search query cannot be empty");
  }
  return cleaned.slice(0, 256);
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

function serializeOptionalMetadata(metadata: unknown): string | null {
  if (metadata === null || metadata === undefined) return null;
  if (typeof metadata !== "object" || Array.isArray(metadata)) {
    throw new Error("Metadata must be a plain object");
  }
  const serialized = JSON.stringify(metadata);
  if (Buffer.byteLength(serialized, "utf8") > MAX_METADATA_JSON_BYTES) {
    throw new Error(`Metadata exceeds ${MAX_METADATA_JSON_BYTES} bytes`);
  }
  return serialized;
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

function getTableColumns(db: Database, table: string): Set<string> {
  const rows = db.query<{ name: string }, []>(`PRAGMA table_info(${table});`).all();
  return new Set(rows.map((r) => r.name));
}

function initSchema(db: Database): void {
  db.exec("PRAGMA busy_timeout = 5000;");
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");

  // Detect and migrate legacy single-account tables into account-scoped schema.
  const likesCols = getTableColumns(db, "likes");
  const isLegacyLikes = likesCols.size > 0 && !likesCols.has("account_id");

  const playlistsCols = getTableColumns(db, "playlists");
  const isLegacyPlaylists = playlistsCols.size > 0 && !playlistsCols.has("account_id");

  const historyCols = getTableColumns(db, "history");
  const isLegacyHistory = historyCols.size > 0 && !historyCols.has("account_id");

  const queueCols = getTableColumns(db, "queue_state");
  const isLegacyQueue = queueCols.size > 0 && !queueCols.has("account_id");

  const settingsCols = getTableColumns(db, "settings");
  const isLegacySettings = settingsCols.size > 0 && !settingsCols.has("account_id");

  const migrateLegacy = db.transaction(() => {
    db.exec("PRAGMA foreign_keys = OFF;");

    if (isLegacyLikes) {
      db.exec(`ALTER TABLE likes RENAME TO _legacy_likes;`);
      db.exec(`
        CREATE TABLE likes (
          account_id TEXT NOT NULL DEFAULT 'guest',
          video_id TEXT NOT NULL,
          title TEXT,
          artist TEXT,
          album TEXT,
          thumbnail_url TEXT,
          duration_ms INTEGER,
          liked_at_ms INTEGER,
          PRIMARY KEY(account_id, video_id)
        );
        INSERT INTO likes (account_id, video_id, title, artist, album, thumbnail_url, duration_ms, liked_at_ms)
        SELECT 'guest', video_id, title, artist, album, thumbnail_url, duration_ms, liked_at_ms
        FROM _legacy_likes;
        DROP TABLE _legacy_likes;
      `);
    }

    if (isLegacyPlaylists) {
      db.exec(`ALTER TABLE playlists RENAME TO _legacy_playlists;`);
      db.exec(`
        CREATE TABLE playlists (
          id TEXT PRIMARY KEY,
          account_id TEXT NOT NULL DEFAULT 'guest',
          name TEXT,
          description TEXT,
          artwork_url TEXT,
          created_at_ms INTEGER,
          updated_at_ms INTEGER
        );
        INSERT INTO playlists (id, account_id, name, description, artwork_url, created_at_ms, updated_at_ms)
        SELECT id, 'guest', name, description, artwork_url, created_at_ms, updated_at_ms
        FROM _legacy_playlists;
        DROP TABLE _legacy_playlists;
      `);
    }

    if (isLegacyHistory) {
      db.exec(`ALTER TABLE history RENAME TO _legacy_history;`);
      db.exec(`
        CREATE TABLE history (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          account_id TEXT NOT NULL DEFAULT 'guest',
          video_id TEXT,
          title TEXT,
          artist TEXT,
          thumbnail_url TEXT,
          duration_ms INTEGER,
          played_at_ms INTEGER,
          scrobbled_at_ms INTEGER,
          resume_position_ms INTEGER
        );
        INSERT INTO history (id, account_id, video_id, title, artist, thumbnail_url, duration_ms, played_at_ms)
        SELECT id, 'guest', video_id, title, artist, thumbnail_url, duration_ms, played_at_ms
        FROM _legacy_history;
        DROP TABLE _legacy_history;
      `);
    }

    if (isLegacyQueue) {
      const hasEntryId = queueCols.has("active_entry_id");
      const hasActiveIndex = queueCols.has("active_index");
      db.exec(`ALTER TABLE queue_state RENAME TO _legacy_queue_state;`);
      db.exec(`
        CREATE TABLE queue_state (
          account_id TEXT PRIMARY KEY,
          active_video_id TEXT,
          active_entry_id TEXT,
          active_index INTEGER,
          position_ms INTEGER,
          items_json TEXT,
          updated_at_ms INTEGER
        );
        INSERT INTO queue_state (account_id, active_video_id, active_entry_id, active_index, position_ms, items_json, updated_at_ms)
        SELECT 'guest', active_video_id, ${hasEntryId ? "active_entry_id" : "NULL"}, ${hasActiveIndex ? "active_index" : "NULL"}, position_ms, items_json, updated_at_ms
        FROM _legacy_queue_state
        WHERE id = 1;
        DROP TABLE _legacy_queue_state;
      `);
    }

    if (isLegacySettings) {
      db.exec(`ALTER TABLE settings RENAME TO _legacy_settings;`);
      db.exec(`
        CREATE TABLE settings (
          account_id TEXT NOT NULL DEFAULT 'guest',
          key TEXT NOT NULL,
          value_json TEXT,
          updated_at_ms INTEGER,
          PRIMARY KEY(account_id, key)
        );
        INSERT INTO settings (account_id, key, value_json, updated_at_ms)
        SELECT 'guest', key, value_json, updated_at_ms
        FROM _legacy_settings;
        DROP TABLE _legacy_settings;
      `);
    }

    db.exec("PRAGMA foreign_keys = ON;");
  });

  if (isLegacyLikes || isLegacyPlaylists || isLegacyHistory || isLegacyQueue || isLegacySettings) {
    // SQLite ignores PRAGMA foreign_keys changes inside an active transaction,
    // and legacy_alter_table=ON stops ALTER TABLE ... RENAME TO from rewriting
    // foreign key references in dependent tables (e.g. playlist_items).
    db.exec("PRAGMA foreign_keys = OFF;");
    db.exec("PRAGMA legacy_alter_table = ON;");
    try {
      migrateLegacy.immediate();
    } finally {
      db.exec("PRAGMA legacy_alter_table = OFF;");
      db.exec("PRAGMA foreign_keys = ON;");
    }
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS likes (
      account_id TEXT NOT NULL DEFAULT 'guest',
      video_id TEXT NOT NULL,
      title TEXT,
      artist TEXT,
      album TEXT,
      thumbnail_url TEXT,
      duration_ms INTEGER,
      liked_at_ms INTEGER,
      PRIMARY KEY(account_id, video_id)
    );

    CREATE TABLE IF NOT EXISTS saved_items (
      account_id TEXT NOT NULL DEFAULT 'guest',
      item_type TEXT NOT NULL,
      item_id TEXT NOT NULL,
      title TEXT,
      subtitle TEXT,
      artwork_url TEXT,
      metadata_json TEXT,
      saved_at_ms INTEGER NOT NULL,
      PRIMARY KEY(account_id, item_type, item_id)
    );

    CREATE TABLE IF NOT EXISTS playlists (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL DEFAULT 'guest',
      name TEXT,
      description TEXT,
      artwork_url TEXT,
      created_at_ms INTEGER,
      updated_at_ms INTEGER
    );

    CREATE INDEX IF NOT EXISTS idx_playlists_account ON playlists(account_id, updated_at_ms DESC);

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
      account_id TEXT NOT NULL DEFAULT 'guest',
      video_id TEXT,
      title TEXT,
      artist TEXT,
      thumbnail_url TEXT,
      duration_ms INTEGER,
      played_at_ms INTEGER,
      scrobbled_at_ms INTEGER,
      resume_position_ms INTEGER
    );

    CREATE INDEX IF NOT EXISTS idx_history_account ON history(account_id, played_at_ms DESC, id DESC);

    CREATE TABLE IF NOT EXISTS search_history (
      account_id TEXT NOT NULL DEFAULT 'guest',
      query TEXT NOT NULL,
      searched_at_ms INTEGER NOT NULL,
      PRIMARY KEY(account_id, query)
    );

    CREATE INDEX IF NOT EXISTS idx_search_history_account ON search_history(account_id, searched_at_ms DESC);

    CREATE TABLE IF NOT EXISTS playback_positions (
      account_id TEXT NOT NULL DEFAULT 'guest',
      video_id TEXT NOT NULL,
      position_ms INTEGER NOT NULL,
      duration_ms INTEGER,
      updated_at_ms INTEGER NOT NULL,
      PRIMARY KEY(account_id, video_id)
    );

    CREATE TABLE IF NOT EXISTS downloads (
      account_id TEXT NOT NULL DEFAULT 'guest',
      video_id TEXT NOT NULL,
      title TEXT,
      artist TEXT,
      album TEXT,
      thumbnail_url TEXT,
      duration_ms INTEGER,
      status TEXT NOT NULL,
      progress_pct REAL NOT NULL DEFAULT 0,
      bytes_downloaded INTEGER,
      total_bytes INTEGER,
      local_path TEXT,
      error TEXT,
      added_at_ms INTEGER NOT NULL,
      updated_at_ms INTEGER NOT NULL,
      PRIMARY KEY(account_id, video_id)
    );

    CREATE INDEX IF NOT EXISTS idx_downloads_account ON downloads(account_id, updated_at_ms DESC);

    CREATE TABLE IF NOT EXISTS queue_state (
      account_id TEXT PRIMARY KEY,
      active_video_id TEXT,
      active_entry_id TEXT,
      active_index INTEGER,
      position_ms INTEGER,
      items_json TEXT,
      updated_at_ms INTEGER
    );

    CREATE TABLE IF NOT EXISTS settings (
      account_id TEXT NOT NULL DEFAULT 'guest',
      key TEXT NOT NULL,
      value_json TEXT,
      updated_at_ms INTEGER,
      PRIMARY KEY(account_id, key)
    );
  `);

  // Additive columns for already-migrated DBs.
  const histNow = getTableColumns(db, "history");
  if (!histNow.has("scrobbled_at_ms")) {
    db.exec(`ALTER TABLE history ADD COLUMN scrobbled_at_ms INTEGER;`);
  }
  if (!histNow.has("resume_position_ms")) {
    db.exec(`ALTER TABLE history ADD COLUMN resume_position_ms INTEGER;`);
  }
  const queueNow = getTableColumns(db, "queue_state");
  if (!queueNow.has("active_entry_id")) {
    db.exec(`ALTER TABLE queue_state ADD COLUMN active_entry_id TEXT;`);
  }
  if (!queueNow.has("active_index")) {
    db.exec(`ALTER TABLE queue_state ADD COLUMN active_index INTEGER;`);
  }

  // Self-heal databases affected by the earlier legacy_alter_table=OFF migration bug
  // where playlist_items.playlist_id FK was rewritten to REFERENCES "_legacy_playlists"(id).
  // Runs after base tables exist so the rebuilt FK can reference a real playlists table.
  const playlistItemsRow = db
    .query<{ sql: string | null }, []>(
      `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'playlist_items'`,
    )
    .get();
  if (playlistItemsRow?.sql && playlistItemsRow.sql.includes("_legacy_playlists")) {
    const repairPlaylistItemsFk = db.transaction(() => {
      db.exec(`
        CREATE TABLE playlist_items_repaired (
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
        INSERT INTO playlist_items_repaired (playlist_id, position, video_id, title, artist, thumbnail_url, duration_ms, added_at_ms)
        SELECT playlist_id, position, video_id, title, artist, thumbnail_url, duration_ms, added_at_ms
        FROM playlist_items
        WHERE EXISTS (SELECT 1 FROM playlists p WHERE p.id = playlist_items.playlist_id);
        DROP TABLE playlist_items;
        ALTER TABLE playlist_items_repaired RENAME TO playlist_items;
      `);
    });
    db.exec("PRAGMA foreign_keys = OFF;");
    try {
      repairPlaylistItemsFk.immediate();
    } finally {
      db.exec("PRAGMA foreign_keys = ON;");
    }
  }

  // Prune any remaining orphan playlist_items rows (e.g. written while foreign_keys was OFF).
  const orphanRow = db
    .query<{ c: number }, []>(
      `SELECT COUNT(*) AS c FROM playlist_items
       WHERE NOT EXISTS (SELECT 1 FROM playlists p WHERE p.id = playlist_items.playlist_id)`,
    )
    .get();
  if ((orphanRow?.c ?? 0) > 0) {
    const pruneOrphanPlaylistItems = db.transaction(() => {
      db.query(
        `DELETE FROM playlist_items
         WHERE NOT EXISTS (SELECT 1 FROM playlists p WHERE p.id = playlist_items.playlist_id)`,
      ).run();
    });
    pruneOrphanPlaylistItems.immediate();
  }

  // Idempotent hot-query indexes (created after legacy migrations & _legacy_playlists repair
  // so rebuilt tables like playlist_items always keep their indexes).
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_likes_account_liked ON likes(account_id, liked_at_ms DESC, video_id ASC);
    CREATE INDEX IF NOT EXISTS idx_saved_items_account ON saved_items(account_id, saved_at_ms DESC, item_id ASC);
    CREATE INDEX IF NOT EXISTS idx_saved_items_account_type ON saved_items(account_id, item_type, saved_at_ms DESC, item_id ASC);
    CREATE INDEX IF NOT EXISTS idx_playlist_items_video ON playlist_items(playlist_id, video_id, position ASC);
    CREATE INDEX IF NOT EXISTS idx_history_account_id ON history(account_id, id DESC);
    CREATE INDEX IF NOT EXISTS idx_playback_positions_account_updated ON playback_positions(account_id, updated_at_ms DESC);
    CREATE INDEX IF NOT EXISTS idx_downloads_account_status ON downloads(account_id, status, updated_at_ms DESC, video_id ASC);
  `);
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

interface SavedItemRow {
  item_type: SavedItemType;
  item_id: string;
  title: string | null;
  subtitle: string | null;
  artwork_url: string | null;
  metadata_json: string | null;
  saved_at_ms: number;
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
  scrobbled_at_ms: number | null;
  resume_position_ms: number | null;
}

interface SearchHistoryRow {
  query: string;
  searched_at_ms: number;
}

interface PlaybackPositionRow {
  video_id: string;
  position_ms: number;
  duration_ms: number | null;
  updated_at_ms: number;
}

interface DownloadRow {
  video_id: string;
  title: string | null;
  artist: string | null;
  album: string | null;
  thumbnail_url: string | null;
  duration_ms: number | null;
  status: DownloadStatus;
  progress_pct: number;
  bytes_downloaded: number | null;
  total_bytes: number | null;
  local_path: string | null;
  error: string | null;
  added_at_ms: number;
  updated_at_ms: number;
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

function mapSavedItemRow(row: SavedItemRow): SavedItem {
  const parsed = safeParseJson<unknown>(row.metadata_json, null);
  const metadata =
    parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  return {
    itemType: row.item_type,
    itemId: row.item_id,
    title: row.title ?? "Untitled",
    subtitle: row.subtitle ?? null,
    artworkUrl: row.artwork_url ?? null,
    metadata,
    savedAtMs: row.saved_at_ms ?? 0,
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
  const entry: HistoryEntry = {
    id: row.id,
    videoId: row.video_id,
    title: row.title ?? "Untitled",
    artist: row.artist ?? "Unknown Artist",
    thumbnailUrl: row.thumbnail_url ?? null,
    durationMs: row.duration_ms ?? null,
    playedAtMs: row.played_at_ms ?? 0,
  };
  if (typeof row.scrobbled_at_ms === "number") entry.scrobbledAtMs = row.scrobbled_at_ms;
  if (typeof row.resume_position_ms === "number") entry.resumePositionMs = row.resume_position_ms;
  return entry;
}

function mapDownloadRow(row: DownloadRow): DownloadRecord {
  const status = DOWNLOAD_STATUSES.has(row.status) ? row.status : "queued";
  return {
    videoId: row.video_id,
    title: row.title ?? "Untitled",
    artist: row.artist ?? "Unknown Artist",
    album: row.album ?? null,
    thumbnailUrl: row.thumbnail_url ?? null,
    durationMs: row.duration_ms ?? null,
    status,
    progressPct: normalizeProgressPct(row.progress_pct, 0),
    bytesDownloaded: row.bytes_downloaded ?? null,
    totalBytes: row.total_bytes ?? null,
    localPath: row.local_path ?? null,
    error: row.error ?? null,
    addedAtMs: row.added_at_ms ?? 0,
    updatedAtMs: row.updated_at_ms ?? 0,
  };
}

export function createLocalStore(pathOrOptions?: string | LocalStoreOptions): LocalStore {
  const explicitDbPath =
    typeof pathOrOptions === "string" ? pathOrOptions : pathOrOptions?.dbPath;
  const initialAccount =
    typeof pathOrOptions === "object" && pathOrOptions !== null
      ? normalizeAccountId(pathOrOptions.accountId)
      : GUEST_ACCOUNT_ID;

  const dbPath = resolveDbPath(explicitDbPath);
  ensureDbDirectoryAndPermissions(dbPath);
  const db = new Database(dbPath, { create: true });
  initSchema(db);
  tightenDbFileMode(dbPath);

  let activeAccountId = initialAccount;

  // ---- Prepared statements: likes ----
  const selectLikesStmt = db.query<LikeRow, [string]>(
    `SELECT video_id, title, artist, album, thumbnail_url, duration_ms, liked_at_ms
     FROM likes WHERE account_id = ? ORDER BY liked_at_ms DESC, video_id ASC`,
  );
  const selectLikeByIdStmt = db.query<LikeRow, [string, string]>(
    `SELECT video_id, title, artist, album, thumbnail_url, duration_ms, liked_at_ms
     FROM likes WHERE account_id = ? AND video_id = ?`,
  );
  const insertLikeStmt = db.query<
    void,
    [string, string, string, string, string | null, string | null, number | null, number]
  >(
    `INSERT INTO likes (account_id, video_id, title, artist, album, thumbnail_url, duration_ms, liked_at_ms)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const deleteLikeStmt = db.query<void, [string, string]>(
    `DELETE FROM likes WHERE account_id = ? AND video_id = ?`,
  );

  // ---- Prepared statements: saved items ----
  const selectSavedItemsAllStmt = db.query<SavedItemRow, [string]>(
    `SELECT item_type, item_id, title, subtitle, artwork_url, metadata_json, saved_at_ms
     FROM saved_items WHERE account_id = ? ORDER BY saved_at_ms DESC, item_id ASC`,
  );
  const selectSavedItemsByTypeStmt = db.query<SavedItemRow, [string, SavedItemType]>(
    `SELECT item_type, item_id, title, subtitle, artwork_url, metadata_json, saved_at_ms
     FROM saved_items WHERE account_id = ? AND item_type = ? ORDER BY saved_at_ms DESC, item_id ASC`,
  );
  const selectSavedItemByIdStmt = db.query<SavedItemRow, [string, SavedItemType, string]>(
    `SELECT item_type, item_id, title, subtitle, artwork_url, metadata_json, saved_at_ms
     FROM saved_items WHERE account_id = ? AND item_type = ? AND item_id = ?`,
  );
  const upsertSavedItemStmt = db.query<
    void,
    [string, SavedItemType, string, string, string | null, string | null, string | null, number]
  >(
    `INSERT INTO saved_items (account_id, item_type, item_id, title, subtitle, artwork_url, metadata_json, saved_at_ms)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(account_id, item_type, item_id) DO UPDATE SET
       title = excluded.title,
       subtitle = excluded.subtitle,
       artwork_url = excluded.artwork_url,
       metadata_json = excluded.metadata_json,
       saved_at_ms = excluded.saved_at_ms`,
  );
  const deleteSavedItemStmt = db.query<void, [string, SavedItemType, string]>(
    `DELETE FROM saved_items WHERE account_id = ? AND item_type = ? AND item_id = ?`,
  );

  // ---- Prepared statements: playlists ----
  const selectPlaylistsStmt = db.query<PlaylistRow, [string]>(
    `SELECT p.id, p.name, p.description, p.artwork_url, p.created_at_ms, p.updated_at_ms,
            COUNT(i.video_id) AS item_count
     FROM playlists p
     LEFT JOIN playlist_items i ON i.playlist_id = p.id
     WHERE p.account_id = ?
     GROUP BY p.id
     ORDER BY p.updated_at_ms DESC, p.created_at_ms DESC`,
  );
  const selectPlaylistByIdStmt = db.query<PlaylistRow, [string, string]>(
    `SELECT p.id, p.name, p.description, p.artwork_url, p.created_at_ms, p.updated_at_ms,
            COUNT(i.video_id) AS item_count
     FROM playlists p
     LEFT JOIN playlist_items i ON i.playlist_id = p.id
     WHERE p.account_id = ? AND p.id = ?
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
  const insertPlaylistStmt = db.query<
    void,
    [string, string, string, string | null, string | null, number, number]
  >(
    `INSERT INTO playlists (id, account_id, name, description, artwork_url, created_at_ms, updated_at_ms)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  const updatePlaylistMetaStmt = db.query<void, [string, string | null, number, string, string]>(
    `UPDATE playlists SET name = ?, description = ?, updated_at_ms = ? WHERE account_id = ? AND id = ?`,
  );
  const updatePlaylistNameStmt = db.query<void, [string, number, string, string]>(
    `UPDATE playlists SET name = ?, updated_at_ms = ? WHERE account_id = ? AND id = ?`,
  );
  const deletePlaylistStmt = db.query<void, [string, string]>(
    `DELETE FROM playlists WHERE account_id = ? AND id = ?`,
  );
  const updatePlaylistUpdatedAtStmt = db.query<void, [number, string, string]>(
    `UPDATE playlists SET updated_at_ms = ? WHERE account_id = ? AND id = ?`,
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

  // ---- Prepared statements: search history ----
  const selectSearchHistoryStmt = db.query<SearchHistoryRow, [string, number]>(
    `SELECT query, searched_at_ms
     FROM search_history WHERE account_id = ? ORDER BY searched_at_ms DESC, query ASC LIMIT ?`,
  );
  const upsertSearchHistoryStmt = db.query<void, [string, string, number]>(
    `INSERT INTO search_history (account_id, query, searched_at_ms)
     VALUES (?, ?, ?)
     ON CONFLICT(account_id, query) DO UPDATE SET searched_at_ms = excluded.searched_at_ms`,
  );
  const pruneSearchHistoryStmt = db.query<void, [string, string, number]>(
    `DELETE FROM search_history
     WHERE account_id = ? AND query NOT IN (
       SELECT query FROM search_history WHERE account_id = ? ORDER BY searched_at_ms DESC, query ASC LIMIT ?
     )`,
  );
  const deleteSearchHistoryItemStmt = db.query<void, [string, string]>(
    `DELETE FROM search_history WHERE account_id = ? AND query = ?`,
  );
  const clearSearchHistoryStmt = db.query<void, [string]>(
    `DELETE FROM search_history WHERE account_id = ?`,
  );

  // ---- Prepared statements: playback history & resume positions ----
  const selectHistoryStmt = db.query<HistoryRow, [string, number]>(
    `SELECT id, video_id, title, artist, thumbnail_url, duration_ms, played_at_ms, scrobbled_at_ms, resume_position_ms
     FROM history WHERE account_id = ? ORDER BY played_at_ms DESC, id DESC LIMIT ?`,
  );
  const selectLastHistoryStmt = db.query<HistoryRow, [string]>(
    `SELECT id, video_id, title, artist, thumbnail_url, duration_ms, played_at_ms, scrobbled_at_ms, resume_position_ms
     FROM history WHERE account_id = ? ORDER BY id DESC LIMIT 1`,
  );
  const insertHistoryStmt = db.query<
    void,
    [string, string, string, string, string | null, number | null, number, number | null, number | null]
  >(
    `INSERT INTO history (account_id, video_id, title, artist, thumbnail_url, duration_ms, played_at_ms, scrobbled_at_ms, resume_position_ms)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const pruneHistoryStmt = db.query<void, [string, string, number]>(
    `DELETE FROM history
     WHERE account_id = ? AND id NOT IN (
       SELECT id FROM history WHERE account_id = ? ORDER BY id DESC LIMIT ?
     )`,
  );
  const clearHistoryStmt = db.query<void, [string]>(
    `DELETE FROM history WHERE account_id = ?`,
  );

  const selectResumePosStmt = db.query<PlaybackPositionRow, [string, string]>(
    `SELECT video_id, position_ms, duration_ms, updated_at_ms
     FROM playback_positions WHERE account_id = ? AND video_id = ?`,
  );
  const upsertResumePosStmt = db.query<void, [string, string, number, number | null, number]>(
    `INSERT INTO playback_positions (account_id, video_id, position_ms, duration_ms, updated_at_ms)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(account_id, video_id) DO UPDATE SET
       position_ms = excluded.position_ms,
       duration_ms = excluded.duration_ms,
       updated_at_ms = excluded.updated_at_ms`,
  );
  const deleteResumePosStmt = db.query<void, [string, string]>(
    `DELETE FROM playback_positions WHERE account_id = ? AND video_id = ?`,
  );
  const listResumePosStmt = db.query<PlaybackPositionRow, [string, number]>(
    `SELECT video_id, position_ms, duration_ms, updated_at_ms
     FROM playback_positions WHERE account_id = ? ORDER BY updated_at_ms DESC LIMIT ?`,
  );

  // ---- Prepared statements: downloads ----
  const selectDownloadsAllStmt = db.query<DownloadRow, [string]>(
    `SELECT video_id, title, artist, album, thumbnail_url, duration_ms, status, progress_pct,
            bytes_downloaded, total_bytes, local_path, error, added_at_ms, updated_at_ms
     FROM downloads WHERE account_id = ? ORDER BY updated_at_ms DESC, video_id ASC`,
  );
  const selectDownloadsByStatusStmt = db.query<DownloadRow, [string, DownloadStatus]>(
    `SELECT video_id, title, artist, album, thumbnail_url, duration_ms, status, progress_pct,
            bytes_downloaded, total_bytes, local_path, error, added_at_ms, updated_at_ms
     FROM downloads WHERE account_id = ? AND status = ? ORDER BY updated_at_ms DESC, video_id ASC`,
  );
  const selectDownloadByIdStmt = db.query<DownloadRow, [string, string]>(
    `SELECT video_id, title, artist, album, thumbnail_url, duration_ms, status, progress_pct,
            bytes_downloaded, total_bytes, local_path, error, added_at_ms, updated_at_ms
     FROM downloads WHERE account_id = ? AND video_id = ?`,
  );
  const upsertDownloadStmt = db.query<
    void,
    [
      string,
      string,
      string,
      string,
      string | null,
      string | null,
      number | null,
      DownloadStatus,
      number,
      number | null,
      number | null,
      string | null,
      string | null,
      number,
      number,
    ]
  >(
    `INSERT INTO downloads (
       account_id, video_id, title, artist, album, thumbnail_url, duration_ms,
       status, progress_pct, bytes_downloaded, total_bytes, local_path, error,
       added_at_ms, updated_at_ms
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(account_id, video_id) DO UPDATE SET
       title = excluded.title,
       artist = excluded.artist,
       album = excluded.album,
       thumbnail_url = excluded.thumbnail_url,
       duration_ms = excluded.duration_ms,
       status = excluded.status,
       progress_pct = excluded.progress_pct,
       bytes_downloaded = excluded.bytes_downloaded,
       total_bytes = excluded.total_bytes,
       local_path = excluded.local_path,
       error = excluded.error,
       updated_at_ms = excluded.updated_at_ms`,
  );
  const deleteDownloadStmt = db.query<void, [string, string]>(
    `DELETE FROM downloads WHERE account_id = ? AND video_id = ?`,
  );
  const clearDownloadsAllStmt = db.query<void, [string]>(
    `DELETE FROM downloads WHERE account_id = ?`,
  );
  const clearDownloadsByStatusStmt = db.query<void, [string, DownloadStatus]>(
    `DELETE FROM downloads WHERE account_id = ? AND status = ?`,
  );

  // ---- Prepared statements: queue & settings ----
  const selectQueueStateStmt = db.query<QueueStateRow, [string]>(
    `SELECT active_video_id, active_entry_id, active_index, position_ms, items_json, updated_at_ms
     FROM queue_state WHERE account_id = ?`,
  );
  const upsertQueueStateStmt = db.query<
    void,
    [string, string | null, string | null, number | null, number, string, number]
  >(
    `INSERT INTO queue_state (account_id, active_video_id, active_entry_id, active_index, position_ms, items_json, updated_at_ms)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(account_id) DO UPDATE SET
       active_video_id = excluded.active_video_id,
       active_entry_id = excluded.active_entry_id,
       active_index = excluded.active_index,
       position_ms = excluded.position_ms,
       items_json = excluded.items_json,
       updated_at_ms = excluded.updated_at_ms`,
  );

  const selectSettingsStmt = db.query<SettingRow, [string]>(
    `SELECT key, value_json FROM settings WHERE account_id = ? ORDER BY key ASC`,
  );
  const upsertSettingStmt = db.query<void, [string, string, string, number]>(
    `INSERT INTO settings (account_id, key, value_json, updated_at_ms)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(account_id, key) DO UPDATE SET
       value_json = excluded.value_json,
       updated_at_ms = excluded.updated_at_ms`,
  );

  // ---- Transactions ----
  const toggleLikeTx = db.transaction(
    (accountId: string, track: QueueTrack): { liked: boolean; track: LikedTrack } => {
      const existing = selectLikeByIdStmt.get(accountId, track.videoId);
      if (existing) {
        deleteLikeStmt.run(accountId, track.videoId);
        return { liked: false, track: mapLikeRow(existing) };
      }
      const likedAtMs = Date.now();
      insertLikeStmt.run(
        accountId,
        track.videoId,
        track.title,
        track.artist,
        track.album,
        track.thumbnailUrl,
        track.durationMs,
        likedAtMs,
      );
      return { liked: true, track: { ...track, likedAtMs } };
    },
  );

  const toggleSavedItemTx = db.transaction(
    (accountId: string, input: SavedItemInput): { saved: boolean; item: SavedItem } => {
      const itemType = normalizeSavedItemType(input.itemType);
      const itemId = normalizeEntityId(input.itemId, "itemId");
      const existing = selectSavedItemByIdStmt.get(accountId, itemType, itemId);
      if (existing) {
        deleteSavedItemStmt.run(accountId, itemType, itemId);
        return { saved: false, item: mapSavedItemRow(existing) };
      }
      const title = normalizeRequiredText(input.title, "Untitled", 512);
      const subtitle = normalizeOptionalText(input.subtitle, 512);
      const artworkUrl = normalizeOptionalUrl(input.artworkUrl);
      const metadataJson = serializeOptionalMetadata(input.metadata);
      const savedAtMs = Date.now();
      upsertSavedItemStmt.run(
        accountId,
        itemType,
        itemId,
        title,
        subtitle,
        artworkUrl,
        metadataJson,
        savedAtMs,
      );
      return {
        saved: true,
        item: {
          itemType,
          itemId,
          title,
          subtitle,
          artworkUrl,
          metadata: input.metadata ?? null,
          savedAtMs,
        },
      };
    },
  );

  const addTrackToPlaylistTx = db.transaction(
    (accountId: string, playlistId: string, track: QueueTrack): PlaylistItem | null => {
      const playlist = selectPlaylistByIdStmt.get(accountId, playlistId);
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
      updatePlaylistUpdatedAtStmt.run(addedAtMs, accountId, playlistId);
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
    },
  );

  const removeTrackFromPlaylistTx = db.transaction(
    (accountId: string, playlistId: string, videoId: string): boolean => {
      const playlist = selectPlaylistByIdStmt.get(accountId, playlistId);
      if (!playlist) return false;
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
      updatePlaylistUpdatedAtStmt.run(Date.now(), accountId, playlistId);
      return true;
    },
  );

  const reorderPlaylistTracksTx = db.transaction(
    (accountId: string, playlistId: string, orderedVideoIds: string[]): PlaylistDetail | null => {
      const playlist = selectPlaylistByIdStmt.get(accountId, playlistId);
      if (!playlist) return null;
      const existing = selectPlaylistItemsStmt.all(playlistId);
      if (existing.length === 0) {
        return { ...mapPlaylistRow(playlist), itemCount: 0, items: [] };
      }

      const byVideoId = new Map<string, PlaylistItemRow>();
      for (const row of existing) {
        if (!byVideoId.has(row.video_id)) byVideoId.set(row.video_id, row);
      }

      const reordered: PlaylistItemRow[] = [];
      const placed = new Set<string>();
      for (const rawId of orderedVideoIds) {
        if (typeof rawId !== "string") continue;
        const vid = rawId.trim();
        if (!vid || placed.has(vid)) continue;
        const row = byVideoId.get(vid);
        if (row) {
          reordered.push(row);
          placed.add(vid);
        }
      }
      // Preserve any existing items not listed in orderedVideoIds at the end.
      for (const row of existing) {
        if (!placed.has(row.video_id)) {
          reordered.push(row);
          placed.add(row.video_id);
        }
      }

      deleteAllPlaylistItemsStmt.run(playlistId);
      const nowMs = Date.now();
      const mappedItems: PlaylistItem[] = [];
      for (let i = 0; i < reordered.length; i++) {
        const row = reordered[i];
        const addedAtMs = row.added_at_ms ?? nowMs;
        insertPlaylistItemStmt.run(
          playlistId,
          i,
          row.video_id,
          row.title ?? "Untitled",
          row.artist ?? "Unknown Artist",
          row.thumbnail_url,
          row.duration_ms,
          addedAtMs,
        );
        mappedItems.push({
          playlistId,
          position: i,
          videoId: row.video_id,
          title: row.title ?? "Untitled",
          artist: row.artist ?? "Unknown Artist",
          thumbnailUrl: row.thumbnail_url ?? null,
          durationMs: row.duration_ms ?? null,
          addedAtMs,
        });
      }
      updatePlaylistUpdatedAtStmt.run(nowMs, accountId, playlistId);
      return {
        ...mapPlaylistRow(playlist),
        updatedAtMs: nowMs,
        itemCount: mappedItems.length,
        items: mappedItems,
      };
    },
  );

  const recordPlayTx = db.transaction(
    (
      accountId: string,
      track: QueueTrack,
      nowMs: number,
      scrobbledAtMs: number | null,
      resumePositionMs: number | null,
    ): HistoryEntry => {
      const last = selectLastHistoryStmt.get(accountId);
      if (
        last &&
        last.video_id === track.videoId &&
        typeof last.played_at_ms === "number" &&
        Math.abs(nowMs - last.played_at_ms) <= HISTORY_DEDUPE_WINDOW_MS
      ) {
        return mapHistoryRow(last);
      }
      const res = insertHistoryStmt.run(
        accountId,
        track.videoId,
        track.title,
        track.artist,
        track.thumbnailUrl,
        track.durationMs,
        nowMs,
        scrobbledAtMs,
        resumePositionMs,
      );
      pruneHistoryStmt.run(accountId, accountId, HISTORY_MAX_ROWS);
      const entry: HistoryEntry = {
        id: Number(res.lastInsertRowid),
        videoId: track.videoId,
        title: track.title,
        artist: track.artist,
        thumbnailUrl: track.thumbnailUrl,
        durationMs: track.durationMs,
        playedAtMs: nowMs,
      };
      if (scrobbledAtMs !== null) entry.scrobbledAtMs = scrobbledAtMs;
      if (resumePositionMs !== null) entry.resumePositionMs = resumePositionMs;
      return entry;
    },
  );

  const clearAccountDataTx = db.transaction((accountId: string): void => {
    db.query("DELETE FROM likes WHERE account_id = ?").run(accountId);
    db.query("DELETE FROM saved_items WHERE account_id = ?").run(accountId);
    db.query("DELETE FROM playlists WHERE account_id = ?").run(accountId);
    db.query("DELETE FROM history WHERE account_id = ?").run(accountId);
    db.query("DELETE FROM search_history WHERE account_id = ?").run(accountId);
    db.query("DELETE FROM playback_positions WHERE account_id = ?").run(accountId);
    db.query("DELETE FROM downloads WHERE account_id = ?").run(accountId);
    db.query("DELETE FROM queue_state WHERE account_id = ?").run(accountId);
    db.query("DELETE FROM settings WHERE account_id = ?").run(accountId);
  });

  const mergeGuestTx = db.transaction(
    (targetAccountId: string, clearGuest: boolean): GuestMergeResult => {
      const result: GuestMergeResult = {
        likesMerged: 0,
        savedItemsMerged: 0,
        playlistsMerged: 0,
        historyMerged: 0,
        searchHistoryMerged: 0,
        positionsMerged: 0,
        downloadsMerged: 0,
        settingsMerged: 0,
        queueMerged: false,
      };

      // Likes
      const likesRes = db
        .query(
          `INSERT OR IGNORE INTO likes (account_id, video_id, title, artist, album, thumbnail_url, duration_ms, liked_at_ms)
           SELECT ?, video_id, title, artist, album, thumbnail_url, duration_ms, liked_at_ms
           FROM likes WHERE account_id = ?`,
        )
        .run(targetAccountId, GUEST_ACCOUNT_ID);
      result.likesMerged = likesRes.changes;

      // Saved items
      const savedRes = db
        .query(
          `INSERT OR IGNORE INTO saved_items (account_id, item_type, item_id, title, subtitle, artwork_url, metadata_json, saved_at_ms)
           SELECT ?, item_type, item_id, title, subtitle, artwork_url, metadata_json, saved_at_ms
           FROM saved_items WHERE account_id = ?`,
        )
        .run(targetAccountId, GUEST_ACCOUNT_ID);
      result.savedItemsMerged = savedRes.changes;

      // Playlists + items (cloned with fresh IDs so guest stays untouched if clearGuest=false)
      const guestPlaylists = selectPlaylistsStmt.all(GUEST_ACCOUNT_ID);
      for (const pl of guestPlaylists) {
        const newId = `pl_${randomUUID()}`;
        const nowMs = Date.now();
        insertPlaylistStmt.run(
          newId,
          targetAccountId,
          pl.name ?? "Untitled Playlist",
          pl.description,
          pl.artwork_url,
          pl.created_at_ms ?? nowMs,
          pl.updated_at_ms ?? nowMs,
        );
        const items = selectPlaylistItemsStmt.all(pl.id);
        for (const item of items) {
          insertPlaylistItemStmt.run(
            newId,
            item.position,
            item.video_id,
            item.title ?? "Untitled",
            item.artist ?? "Unknown Artist",
            item.thumbnail_url,
            item.duration_ms,
            item.added_at_ms ?? nowMs,
          );
        }
        result.playlistsMerged += 1;
      }

      // History
      const historyRes = db
        .query(
          `INSERT INTO history (account_id, video_id, title, artist, thumbnail_url, duration_ms, played_at_ms, scrobbled_at_ms, resume_position_ms)
           SELECT ?, video_id, title, artist, thumbnail_url, duration_ms, played_at_ms, scrobbled_at_ms, resume_position_ms
           FROM history WHERE account_id = ? ORDER BY played_at_ms ASC, id ASC`,
        )
        .run(targetAccountId, GUEST_ACCOUNT_ID);
      result.historyMerged = historyRes.changes;
      if (result.historyMerged > 0) {
        pruneHistoryStmt.run(targetAccountId, targetAccountId, HISTORY_MAX_ROWS);
      }

      // Search history
      const guestSearches = selectSearchHistoryStmt.all(GUEST_ACCOUNT_ID, SEARCH_HISTORY_MAX_ROWS);
      for (const s of guestSearches) {
        const existing = db
          .query<{ searched_at_ms: number }, [string, string]>(
            `SELECT searched_at_ms FROM search_history WHERE account_id = ? AND query = ?`,
          )
          .get(targetAccountId, s.query);
        if (!existing || s.searched_at_ms > existing.searched_at_ms) {
          upsertSearchHistoryStmt.run(targetAccountId, s.query, s.searched_at_ms);
          result.searchHistoryMerged += 1;
        }
      }
      if (result.searchHistoryMerged > 0) {
        pruneSearchHistoryStmt.run(targetAccountId, targetAccountId, SEARCH_HISTORY_MAX_ROWS);
      }

      // Playback resume positions
      const guestPositions = listResumePosStmt.all(GUEST_ACCOUNT_ID, 500);
      for (const pos of guestPositions) {
        const existing = selectResumePosStmt.get(targetAccountId, pos.video_id);
        if (!existing || pos.updated_at_ms > existing.updated_at_ms) {
          upsertResumePosStmt.run(
            targetAccountId,
            pos.video_id,
            pos.position_ms,
            pos.duration_ms,
            pos.updated_at_ms,
          );
          result.positionsMerged += 1;
        }
      }

      // Downloads
      const dlRes = db
        .query(
          `INSERT OR IGNORE INTO downloads (
             account_id, video_id, title, artist, album, thumbnail_url, duration_ms,
             status, progress_pct, bytes_downloaded, total_bytes, local_path, error,
             added_at_ms, updated_at_ms
           )
           SELECT ?, video_id, title, artist, album, thumbnail_url, duration_ms,
                  status, progress_pct, bytes_downloaded, total_bytes, local_path, error,
                  added_at_ms, updated_at_ms
           FROM downloads WHERE account_id = ?`,
        )
        .run(targetAccountId, GUEST_ACCOUNT_ID);
      result.downloadsMerged = dlRes.changes;

      // Queue state (only if target has none)
      const targetQueue = selectQueueStateStmt.get(targetAccountId);
      const guestQueue = selectQueueStateStmt.get(GUEST_ACCOUNT_ID);
      if (!targetQueue && guestQueue) {
        upsertQueueStateStmt.run(
          targetAccountId,
          guestQueue.active_video_id,
          guestQueue.active_entry_id,
          guestQueue.active_index,
          guestQueue.position_ms ?? 0,
          guestQueue.items_json ?? "[]",
          guestQueue.updated_at_ms ?? Date.now(),
        );
        result.queueMerged = true;
      }

      // Settings (only missing keys)
      const settingsRes = db
        .query(
          `INSERT OR IGNORE INTO settings (account_id, key, value_json, updated_at_ms)
           SELECT ?, key, value_json, updated_at_ms
           FROM settings WHERE account_id = ?`,
        )
        .run(targetAccountId, GUEST_ACCOUNT_ID);
      result.settingsMerged = settingsRes.changes;

      if (clearGuest) {
        clearAccountDataTx.immediate(GUEST_ACCOUNT_ID);
      }

      return result;
    },
  );

  return {
    dbPath,

    // ---- Account scope & isolation ----
    getActiveAccount(): string {
      return activeAccountId;
    },

    setActiveAccount(accountId: string | null): string {
      activeAccountId = normalizeAccountId(accountId);
      return activeAccountId;
    },

    signOut(): void {
      activeAccountId = GUEST_ACCOUNT_ID;
    },

    listAccounts(): string[] {
      const rows = db
        .query<{ account_id: string }, []>(
          `SELECT DISTINCT account_id FROM (
             SELECT account_id FROM likes
             UNION SELECT account_id FROM saved_items
             UNION SELECT account_id FROM playlists
             UNION SELECT account_id FROM history
             UNION SELECT account_id FROM search_history
             UNION SELECT account_id FROM playback_positions
             UNION SELECT account_id FROM downloads
             UNION SELECT account_id FROM queue_state
             UNION SELECT account_id FROM settings
           ) ORDER BY account_id ASC`,
        )
        .all();
      return rows.map((r) => r.account_id);
    },

    mergeGuestIntoAccount(targetAccountId: string, options?: GuestMergeOptions): GuestMergeResult {
      const cleanTarget = normalizeAccountId(targetAccountId);
      if (cleanTarget === GUEST_ACCOUNT_ID) {
        throw new Error("Cannot merge guest account into itself");
      }
      return mergeGuestTx.immediate(cleanTarget, options?.clearGuest === true);
    },

    clearAccountData(accountId?: string): void {
      const cleanId = accountId !== undefined ? normalizeAccountId(accountId) : activeAccountId;
      clearAccountDataTx.immediate(cleanId);
    },

    // ---- Likes ----
    listLikes(): LikedTrack[] {
      return selectLikesStmt.all(activeAccountId).map(mapLikeRow);
    },

    toggleLike(track: TrackInput): { liked: boolean; track: LikedTrack } {
      return toggleLikeTx.immediate(activeAccountId, normalizeTrack(track));
    },

    isLiked(videoId: string): boolean {
      const id = normalizeVideoId(videoId);
      return selectLikeByIdStmt.get(activeAccountId, id) !== null;
    },

    // ---- Saved albums / artists / podcasts ----
    listSavedItems(itemType?: SavedItemType): SavedItem[] {
      if (itemType !== undefined) {
        return selectSavedItemsByTypeStmt
          .all(activeAccountId, normalizeSavedItemType(itemType))
          .map(mapSavedItemRow);
      }
      return selectSavedItemsAllStmt.all(activeAccountId).map(mapSavedItemRow);
    },

    saveItem(input: SavedItemInput): SavedItem {
      const itemType = normalizeSavedItemType(input?.itemType);
      const itemId = normalizeEntityId(input?.itemId, "itemId");
      const title = normalizeRequiredText(input?.title, "Untitled", 512);
      const subtitle = normalizeOptionalText(input?.subtitle, 512);
      const artworkUrl = normalizeOptionalUrl(input?.artworkUrl);
      const metadataJson = serializeOptionalMetadata(input?.metadata);
      const savedAtMs = Date.now();
      upsertSavedItemStmt.run(
        activeAccountId,
        itemType,
        itemId,
        title,
        subtitle,
        artworkUrl,
        metadataJson,
        savedAtMs,
      );
      return {
        itemType,
        itemId,
        title,
        subtitle,
        artworkUrl,
        metadata: input?.metadata ?? null,
        savedAtMs,
      };
    },

    removeSavedItem(itemType: SavedItemType, itemId: string): boolean {
      const cleanType = normalizeSavedItemType(itemType);
      let cleanId: string;
      try {
        cleanId = normalizeEntityId(itemId, "itemId");
      } catch {
        return false;
      }
      return deleteSavedItemStmt.run(activeAccountId, cleanType, cleanId).changes > 0;
    },

    isItemSaved(itemType: SavedItemType, itemId: string): boolean {
      const cleanType = normalizeSavedItemType(itemType);
      const cleanId = normalizeEntityId(itemId, "itemId");
      return selectSavedItemByIdStmt.get(activeAccountId, cleanType, cleanId) !== null;
    },

    toggleSavedItem(input: SavedItemInput): { saved: boolean; item: SavedItem } {
      return toggleSavedItemTx.immediate(activeAccountId, input);
    },

    // ---- Custom playlists ----
    listPlaylists(): PlaylistSummary[] {
      return selectPlaylistsStmt.all(activeAccountId).map(mapPlaylistRow);
    },

    getPlaylist(id: string): PlaylistDetail | null {
      const trimmed = typeof id === "string" ? id.trim() : "";
      if (!trimmed) return null;
      const row = selectPlaylistByIdStmt.get(activeAccountId, trimmed);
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
      insertPlaylistStmt.run(
        id,
        activeAccountId,
        cleanName,
        cleanDescription,
        cleanArtwork,
        nowMs,
        nowMs,
      );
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

    renamePlaylist(id: string, name: string, description?: string | null): PlaylistSummary | null {
      const trimmedId = typeof id === "string" ? id.trim() : "";
      if (!trimmedId) return null;
      const cleanName = normalizeOptionalText(name, 256);
      if (!cleanName) {
        throw new Error("Playlist name is required");
      }
      const existing = selectPlaylistByIdStmt.get(activeAccountId, trimmedId);
      if (!existing) return null;
      const nowMs = Date.now();
      if (description !== undefined) {
        const cleanDesc = normalizeOptionalText(description, 1024);
        updatePlaylistMetaStmt.run(cleanName, cleanDesc, nowMs, activeAccountId, trimmedId);
        return {
          ...mapPlaylistRow(existing),
          name: cleanName,
          description: cleanDesc,
          updatedAtMs: nowMs,
        };
      }
      updatePlaylistNameStmt.run(cleanName, nowMs, activeAccountId, trimmedId);
      return {
        ...mapPlaylistRow(existing),
        name: cleanName,
        updatedAtMs: nowMs,
      };
    },

    deletePlaylist(id: string): boolean {
      const trimmed = typeof id === "string" ? id.trim() : "";
      if (!trimmed) return false;
      const res = deletePlaylistStmt.run(activeAccountId, trimmed);
      return res.changes > 0;
    },

    addTrackToPlaylist(id: string, track: TrackInput): PlaylistItem | null {
      const trimmed = typeof id === "string" ? id.trim() : "";
      if (!trimmed) return null;
      return addTrackToPlaylistTx.immediate(activeAccountId, trimmed, normalizeTrack(track));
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
      return removeTrackFromPlaylistTx.immediate(activeAccountId, trimmedId, cleanVideoId);
    },

    reorderPlaylistTracks(id: string, orderedVideoIds: string[]): PlaylistDetail | null {
      const trimmedId = typeof id === "string" ? id.trim() : "";
      if (!trimmedId || !Array.isArray(orderedVideoIds)) return null;
      return reorderPlaylistTracksTx.immediate(activeAccountId, trimmedId, orderedVideoIds);
    },

    // ---- Search history ----
    listSearchHistory(limit = DEFAULT_SEARCH_HISTORY_LIMIT): SearchHistoryEntry[] {
      const numeric =
        typeof limit === "number" && Number.isFinite(limit)
          ? Math.floor(limit)
          : DEFAULT_SEARCH_HISTORY_LIMIT;
      const clamped = Math.max(1, Math.min(SEARCH_HISTORY_MAX_ROWS, numeric));
      return selectSearchHistoryStmt.all(activeAccountId, clamped).map((row) => ({
        query: row.query,
        searchedAtMs: row.searched_at_ms,
      }));
    },

    recordSearch(query: string, searchedAtMs?: number): SearchHistoryEntry {
      const cleanQuery = normalizeSearchQuery(query);
      const ts = normalizeTimestampMs(searchedAtMs);
      upsertSearchHistoryStmt.run(activeAccountId, cleanQuery, ts);
      pruneSearchHistoryStmt.run(activeAccountId, activeAccountId, SEARCH_HISTORY_MAX_ROWS);
      return { query: cleanQuery, searchedAtMs: ts };
    },

    removeSearchHistoryItem(query: string): boolean {
      let cleanQuery: string;
      try {
        cleanQuery = normalizeSearchQuery(query);
      } catch {
        return false;
      }
      return deleteSearchHistoryItemStmt.run(activeAccountId, cleanQuery).changes > 0;
    },

    clearSearchHistory(): number {
      return clearSearchHistoryStmt.run(activeAccountId).changes;
    },

    // ---- Playback history & resume positions ----
    listHistory(limit = DEFAULT_HISTORY_LIMIT): HistoryEntry[] {
      const numeric =
        typeof limit === "number" && Number.isFinite(limit)
          ? Math.floor(limit)
          : DEFAULT_HISTORY_LIMIT;
      const clamped = Math.max(1, Math.min(HISTORY_MAX_ROWS, numeric));
      return selectHistoryStmt.all(activeAccountId, clamped).map(mapHistoryRow);
    },

    recordPlay(track: TrackInput, playedAtMs?: number, options?: RecordPlayOptions): HistoryEntry {
      const normalized = normalizeTrack(track);
      const nowMs =
        typeof playedAtMs === "number" && Number.isFinite(playedAtMs)
          ? Math.floor(playedAtMs)
          : Date.now();
      const scrobbledAtMs =
        options?.scrobbledAtMs !== undefined && options.scrobbledAtMs !== null
          ? normalizeTimestampMs(options.scrobbledAtMs, nowMs)
          : null;
      const resumePositionMs =
        options?.resumePositionMs !== undefined && options.resumePositionMs !== null
          ? normalizePositionMs(options.resumePositionMs)
          : null;
      return recordPlayTx.immediate(activeAccountId, normalized, nowMs, scrobbledAtMs, resumePositionMs);
    },

    clearHistory(): number {
      return clearHistoryStmt.run(activeAccountId).changes;
    },

    getResumePosition(videoId: string): PlaybackPosition | null {
      const id = normalizeVideoId(videoId);
      const row = selectResumePosStmt.get(activeAccountId, id);
      if (!row) return null;
      return {
        videoId: row.video_id,
        positionMs: normalizePositionMs(row.position_ms),
        durationMs: row.duration_ms ?? null,
        updatedAtMs: row.updated_at_ms ?? 0,
      };
    },

    saveResumePosition(
      videoId: string,
      positionMs: number,
      durationMs?: number | null,
      updatedAtMs?: number,
    ): PlaybackPosition {
      const id = normalizeVideoId(videoId);
      const pos = normalizePositionMs(positionMs);
      const dur = normalizeDurationMs(durationMs);
      const ts = normalizeTimestampMs(updatedAtMs);
      upsertResumePosStmt.run(activeAccountId, id, pos, dur, ts);
      return { videoId: id, positionMs: pos, durationMs: dur, updatedAtMs: ts };
    },

    clearResumePosition(videoId: string): boolean {
      let id: string;
      try {
        id = normalizeVideoId(videoId);
      } catch {
        return false;
      }
      return deleteResumePosStmt.run(activeAccountId, id).changes > 0;
    },

    listResumePositions(limit = DEFAULT_HISTORY_LIMIT): PlaybackPosition[] {
      const numeric =
        typeof limit === "number" && Number.isFinite(limit)
          ? Math.floor(limit)
          : DEFAULT_HISTORY_LIMIT;
      const clamped = Math.max(1, Math.min(HISTORY_MAX_ROWS, numeric));
      return listResumePosStmt.all(activeAccountId, clamped).map((row) => ({
        videoId: row.video_id,
        positionMs: normalizePositionMs(row.position_ms),
        durationMs: row.duration_ms ?? null,
        updatedAtMs: row.updated_at_ms ?? 0,
      }));
    },

    // ---- Offline downloads ----
    listDownloads(status?: DownloadStatus): DownloadRecord[] {
      if (status !== undefined) {
        return selectDownloadsByStatusStmt
          .all(activeAccountId, normalizeDownloadStatus(status))
          .map(mapDownloadRow);
      }
      return selectDownloadsAllStmt.all(activeAccountId).map(mapDownloadRow);
    },

    getDownload(videoId: string): DownloadRecord | null {
      const id = normalizeVideoId(videoId);
      const row = selectDownloadByIdStmt.get(activeAccountId, id);
      return row ? mapDownloadRow(row) : null;
    },

    upsertDownload(input: DownloadRecordInput): DownloadRecord {
      const track = normalizeTrack(input);
      const status = normalizeDownloadStatus(input?.status, "queued");
      const progressPct = normalizeProgressPct(input?.progressPct, status === "completed" ? 100 : 0);
      const bytesDownloaded = normalizeNonNegativeIntOrNull(input?.bytesDownloaded);
      const totalBytes = normalizeNonNegativeIntOrNull(input?.totalBytes);
      const localPath = normalizeOptionalPath(input?.localPath);
      const error = normalizeOptionalText(input?.error, 512);
      const nowMs = Date.now();
      const existing = selectDownloadByIdStmt.get(activeAccountId, track.videoId);
      const addedAtMs =
        existing?.added_at_ms ?? normalizeTimestampMs(input?.addedAtMs, nowMs);
      const updatedAtMs = normalizeTimestampMs(input?.updatedAtMs, nowMs);

      upsertDownloadStmt.run(
        activeAccountId,
        track.videoId,
        track.title,
        track.artist,
        track.album,
        track.thumbnailUrl,
        track.durationMs,
        status,
        progressPct,
        bytesDownloaded,
        totalBytes,
        localPath,
        error,
        addedAtMs,
        updatedAtMs,
      );
      return {
        videoId: track.videoId,
        title: track.title,
        artist: track.artist,
        album: track.album,
        thumbnailUrl: track.thumbnailUrl,
        durationMs: track.durationMs,
        status,
        progressPct,
        bytesDownloaded,
        totalBytes,
        localPath,
        error,
        addedAtMs,
        updatedAtMs,
      };
    },

    updateDownloadStatus(videoId: string, update: DownloadStatusUpdate): DownloadRecord | null {
      const id = normalizeVideoId(videoId);
      const existing = selectDownloadByIdStmt.get(activeAccountId, id);
      if (!existing) return null;
      const status =
        update.status !== undefined
          ? normalizeDownloadStatus(update.status)
          : (existing.status as DownloadStatus);
      const progressPct =
        update.progressPct !== undefined
          ? normalizeProgressPct(update.progressPct, existing.progress_pct)
          : existing.progress_pct;
      const bytesDownloaded =
        update.bytesDownloaded !== undefined
          ? normalizeNonNegativeIntOrNull(update.bytesDownloaded)
          : existing.bytes_downloaded;
      const totalBytes =
        update.totalBytes !== undefined
          ? normalizeNonNegativeIntOrNull(update.totalBytes)
          : existing.total_bytes;
      const localPath =
        update.localPath !== undefined
          ? normalizeOptionalPath(update.localPath)
          : existing.local_path;
      const error =
        update.error !== undefined ? normalizeOptionalText(update.error, 512) : existing.error;
      const updatedAtMs = normalizeTimestampMs(update.updatedAtMs, Date.now());

      upsertDownloadStmt.run(
        activeAccountId,
        existing.video_id,
        existing.title ?? "Untitled",
        existing.artist ?? "Unknown Artist",
        existing.album,
        existing.thumbnail_url,
        existing.duration_ms,
        status,
        progressPct,
        bytesDownloaded,
        totalBytes,
        localPath,
        error,
        existing.added_at_ms,
        updatedAtMs,
      );
      return {
        videoId: existing.video_id,
        title: existing.title ?? "Untitled",
        artist: existing.artist ?? "Unknown Artist",
        album: existing.album ?? null,
        thumbnailUrl: existing.thumbnail_url ?? null,
        durationMs: existing.duration_ms ?? null,
        status,
        progressPct,
        bytesDownloaded,
        totalBytes,
        localPath,
        error,
        addedAtMs: existing.added_at_ms,
        updatedAtMs,
      };
    },

    removeDownload(videoId: string): boolean {
      let id: string;
      try {
        id = normalizeVideoId(videoId);
      } catch {
        return false;
      }
      return deleteDownloadStmt.run(activeAccountId, id).changes > 0;
    },

    clearDownloads(status?: DownloadStatus): number {
      if (status !== undefined) {
        return clearDownloadsByStatusStmt.run(activeAccountId, normalizeDownloadStatus(status))
          .changes;
      }
      return clearDownloadsAllStmt.run(activeAccountId).changes;
    },

    // ---- Queue & settings ----
    getQueueState(): QueueState {
      const row = selectQueueStateStmt.get(activeAccountId);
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
      upsertQueueStateStmt.run(
        activeAccountId,
        activeVideoId,
        activeEntryId,
        activeIndex,
        positionMs,
        itemsJson,
        updatedAtMs,
      );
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
      for (const row of selectSettingsStmt.all(activeAccountId)) {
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
      upsertSettingStmt.run(activeAccountId, cleanKey, valueJson, Date.now());
    },

    close(): void {
      db.close();
    },
  };
}

export const openLocalStore = createLocalStore;
