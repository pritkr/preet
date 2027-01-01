import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  HISTORY_DEDUPE_WINDOW_MS,
  HISTORY_MAX_ROWS,
  MAX_SETTING_JSON_BYTES,
  createLocalStore,
  openLocalStore,
  type LocalStore,
} from "./local_store";

let tempDir: string;
let prevEnvDbPath: string | undefined;
const openStores: LocalStore[] = [];

function trackStore(store: LocalStore): LocalStore {
  openStores.push(store);
  return store;
}

beforeEach(() => {
  prevEnvDbPath = process.env.PREET_DB_PATH;
  delete process.env.PREET_DB_PATH;
  tempDir = mkdtempSync(join(tmpdir(), "preet-local-store-"));
});

afterEach(() => {
  while (openStores.length > 0) {
    try {
      openStores.pop()!.close();
    } catch {
      // Already closed in test.
    }
  }
  if (prevEnvDbPath === undefined) {
    delete process.env.PREET_DB_PATH;
  } else {
    process.env.PREET_DB_PATH = prevEnvDbPath;
  }
  rmSync(tempDir, { recursive: true, force: true });
});

describe("local_store initialization & permissions", () => {
  test("creates parent dir with 0700 and DB file with 0600, enables WAL and FK", () => {
    const nestedDir = join(tempDir, "nested", "preet");
    const dbPath = join(nestedDir, "preet.db");
    const store = trackStore(createLocalStore(dbPath));
    expect(store.dbPath).toBe(dbPath);
    expect(statSync(nestedDir).mode & 0o777).toBe(0o700);
    expect(statSync(dbPath).mode & 0o777).toBe(0o600);
    store.close();

    const raw = new Database(dbPath, { readonly: true });
    const journal = raw.query("PRAGMA journal_mode;").get() as { journal_mode: string };
    expect(journal.journal_mode.toLowerCase()).toBe("wal");
    raw.close();
  });

  test("honors PREET_DB_PATH env var and openLocalStore alias", () => {
    const dbPath = join(tempDir, "env-preet.db");
    process.env.PREET_DB_PATH = dbPath;
    const store = trackStore(openLocalStore());
    expect(store.dbPath).toBe(dbPath);
    expect(store.listLikes()).toEqual([]);
  });
});

describe("likes", () => {
  test("toggles likes, lists newest first, and persists across reopen", () => {
    const dbPath = join(tempDir, "likes.db");
    const store = trackStore(createLocalStore(dbPath));

    expect(store.isLiked("vid1")).toBe(false);
    const first = store.toggleLike({
      videoId: "vid1",
      title: "Track One",
      artist: "Artist A",
      album: "Album X",
      thumbnailUrl: "https://example.com/1.jpg",
      durationMs: 180_000,
    });
    expect(first.liked).toBe(true);
    expect(store.isLiked("vid1")).toBe(true);

    const second = store.toggleLike({ videoId: "vid2", title: "Track Two", artist: "Artist B" });
    expect(second.liked).toBe(true);
    expect(store.listLikes().map((t) => t.videoId)).toContain("vid1");
    expect(store.listLikes()).toHaveLength(2);

    const removed = store.toggleLike({ videoId: "vid1" });
    expect(removed.liked).toBe(false);
    expect(store.isLiked("vid1")).toBe(false);
    store.close();

    const reopened = trackStore(createLocalStore(dbPath));
    expect(reopened.listLikes()).toHaveLength(1);
    expect(reopened.listLikes()[0].videoId).toBe("vid2");
  });

  test("rejects invalid videoId", () => {
    const store = trackStore(createLocalStore(join(tempDir, "likes-bad.db")));
    expect(() => store.toggleLike({ videoId: "" })).toThrow();
    expect(() => store.isLiked("bad\nid")).toThrow();
  });
});

describe("playlists", () => {
  test("creates, lists, adds/dedupes, removes with position compaction, and cascades delete", () => {
    const dbPath = join(tempDir, "playlists.db");
    const store = trackStore(createLocalStore(dbPath));

    expect(store.getPlaylist("missing")).toBeNull();
    expect(store.addTrackToPlaylist("missing", { videoId: "v1" })).toBeNull();
    expect(store.deletePlaylist("missing")).toBe(false);

    const pl = store.createPlaylist("Late Night", "Chill songs");
    expect(pl.itemCount).toBe(0);

    const i0 = store.addTrackToPlaylist(pl.id, { videoId: "v1", title: "One" });
    const i1 = store.addTrackToPlaylist(pl.id, { videoId: "v2", title: "Two" });
    const i2 = store.addTrackToPlaylist(pl.id, { videoId: "v3", title: "Three" });
    const dup = store.addTrackToPlaylist(pl.id, { videoId: "v2", title: "Two" });

    expect(i0?.position).toBe(0);
    expect(i1?.position).toBe(1);
    expect(i2?.position).toBe(2);
    expect(dup?.position).toBe(1);

    const detail = store.getPlaylist(pl.id);
    expect(detail?.itemCount).toBe(3);
    expect(detail?.items.map((x) => x.videoId)).toEqual(["v1", "v2", "v3"]);

    expect(store.removeTrackFromPlaylist(pl.id, "v2")).toBe(true);
    expect(store.removeTrackFromPlaylist(pl.id, "nonexistent")).toBe(false);

    const afterRemove = store.getPlaylist(pl.id);
    expect(afterRemove?.items.map((x) => ({ id: x.videoId, pos: x.position }))).toEqual([
      { id: "v1", pos: 0 },
      { id: "v3", pos: 1 },
    ]);

    expect(store.listPlaylists()).toHaveLength(1);
    expect(store.listPlaylists()[0].itemCount).toBe(2);

    expect(store.deletePlaylist(pl.id)).toBe(true);
    expect(store.getPlaylist(pl.id)).toBeNull();
    store.close();

    // Verify ON DELETE CASCADE cleaned up playlist_items.
    const raw = new Database(dbPath, { readonly: true });
    const count = raw.query("SELECT COUNT(*) AS c FROM playlist_items;").get() as { c: number };
    expect(count.c).toBe(0);
    raw.close();
  });

  test("rejects empty playlist name", () => {
    const store = trackStore(createLocalStore(join(tempDir, "playlists-bad.db")));
    expect(() => store.createPlaylist("   ")).toThrow();
  });
});

describe("history", () => {
  test("dedupes consecutive identical plays within 30s and records after window or different track", () => {
    const store = trackStore(createLocalStore(join(tempDir, "history.db")));
    const t0 = 1_700_000_000_000;

    const e1 = store.recordPlay({ videoId: "a", title: "A" }, t0);
    const e2 = store.recordPlay({ videoId: "a", title: "A" }, t0 + HISTORY_DEDUPE_WINDOW_MS - 1_000);
    expect(e2.id).toBe(e1.id);
    expect(store.listHistory()).toHaveLength(1);

    const e3 = store.recordPlay({ videoId: "a", title: "A" }, t0 + HISTORY_DEDUPE_WINDOW_MS + 1_000);
    expect(e3.id).not.toBe(e1.id);
    expect(store.listHistory()).toHaveLength(2);

    store.recordPlay({ videoId: "b", title: "B" }, t0 + HISTORY_DEDUPE_WINDOW_MS + 2_000);
    store.recordPlay({ videoId: "a", title: "A" }, t0 + HISTORY_DEDUPE_WINDOW_MS + 3_000);
    expect(store.listHistory(2).map((x) => x.videoId)).toEqual(["a", "b"]);
  });

  test("caps history table at 500 rows", () => {
    const store = trackStore(createLocalStore(join(tempDir, "history-cap.db")));
    const base = 1_700_000_000_000;
    for (let i = 0; i < HISTORY_MAX_ROWS + 25; i++) {
      store.recordPlay({ videoId: `v${i}`, title: `Track ${i}` }, base + i * 1_000);
    }
    const all = store.listHistory(HISTORY_MAX_ROWS);
    expect(all).toHaveLength(HISTORY_MAX_ROWS);
    expect(all[0].videoId).toBe(`v${HISTORY_MAX_ROWS + 24}`);
    expect(all[all.length - 1].videoId).toBe("v25");
  });
});

describe("queue_state", () => {
  test("returns empty default, saves & restores, and survives malformed JSON", () => {
    const dbPath = join(tempDir, "queue.db");
    const store = trackStore(createLocalStore(dbPath));

    expect(store.getQueueState()).toEqual({
      activeVideoId: null,
      positionMs: 0,
      items: [],
      updatedAtMs: 0,
    });

    const saved = store.saveQueueState({
      activeVideoId: "q2",
      positionMs: 42_500,
      items: [
        { videoId: "q1", title: "First" },
        { videoId: "q2", title: "Second", durationMs: 210_000 },
      ],
    });
    expect(saved.activeVideoId).toBe("q2");
    expect(saved.positionMs).toBe(42_500);
    expect(saved.items).toHaveLength(2);
    expect(store.getQueueState()).toEqual(saved);
    store.close();

    // Corrupt items_json directly in SQLite and verify zero crash.
    const raw = new Database(dbPath);
    raw.query("UPDATE queue_state SET items_json = '{not valid json' WHERE account_id = 'guest';").run();
    raw.close();

    const reopened = trackStore(createLocalStore(dbPath));
    const recovered = reopened.getQueueState();
    expect(recovered.activeVideoId).toBe("q2");
    expect(recovered.items).toEqual([]);
  });
});

describe("settings", () => {
  test("persists valid settings and skips malformed rows", () => {
    const dbPath = join(tempDir, "settings.db");
    const store = trackStore(createLocalStore(dbPath));

    store.setSetting("volume", 85);
    store.setSetting("repeatMode", "all");
    store.setSetting("shuffle", true);
    store.setSetting("equalizerBands", [0, 2, -1, 3, 0]);
    expect(store.getAllSettings()).toEqual({
      volume: 85,
      repeatMode: "all",
      shuffle: true,
      equalizerBands: [0, 2, -1, 3, 0],
    });
    store.close();

    const raw = new Database(dbPath);
    raw.query("INSERT INTO settings (key, value_json, updated_at_ms) VALUES ('corrupt', '{bad', 0);").run();
    raw.close();

    const reopened = trackStore(createLocalStore(dbPath));
    expect(reopened.getAllSettings()).toEqual({
      volume: 85,
      repeatMode: "all",
      shuffle: true,
      equalizerBands: [0, 2, -1, 3, 0],
    });
  });

  test("rejects disallowed keys, secret keys, and invalid JSON values", () => {
    const store = trackStore(createLocalStore(join(tempDir, "settings-guard.db")));

    expect(() => store.setSetting("cookie", "SAPISID=secret")).toThrow();
    expect(() => store.setSetting("authToken", "abc")).toThrow();
    expect(() => store.setSetting("unknownKey", 123)).toThrow();
    expect(() => store.setSetting("", 123)).toThrow();
    expect(() => store.setSetting("a".repeat(65), 123)).toThrow();

    expect(() => store.setSetting("volume", undefined)).toThrow();
    expect(() => store.setSetting("volume", Number.NaN)).toThrow();
    expect(() => store.setSetting("volume", Number.POSITIVE_INFINITY)).toThrow();
    expect(() => store.setSetting("volume", () => 1)).toThrow();

    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(() => store.setSetting("windowState", circular)).toThrow();

    expect(() => store.setSetting("lastRoute", "x".repeat(MAX_SETTING_JSON_BYTES + 1))).toThrow();
  });
});

describe("account scoping, isolation & legacy migration", () => {
  test("isolates all personalized data across guest, primary, and brand accounts", () => {
    const dbPath = join(tempDir, "multi-account.db");
    const store = trackStore(createLocalStore({ dbPath }));
    expect(store.getActiveAccount()).toBe("guest");

    // Guest data
    store.toggleLike({ videoId: "guest_vid", title: "Guest Song" });
    const guestPl = store.createPlaylist("Guest Mix");
    store.addTrackToPlaylist(guestPl.id, { videoId: "guest_vid", title: "Guest Song" });
    store.recordSearch("guest query", 100);
    store.recordPlay({ videoId: "guest_vid", title: "Guest Song" }, 1000, {
      scrobbledAtMs: 1030,
      resumePositionMs: 12_000,
    });
    store.saveResumePosition("guest_vid", 15_000, 200_000, 2000);
    store.upsertDownload({ videoId: "guest_vid", title: "Guest Song", status: "queued" });
    store.setSetting("volume", 55);
    store.saveQueueState({ activeVideoId: "guest_vid", positionMs: 500, items: [{ videoId: "guest_vid" }] });

    // Switch to brand account A
    expect(store.setActiveAccount("channel_a")).toBe("channel_a");
    expect(store.listLikes()).toEqual([]);
    expect(store.listPlaylists()).toEqual([]);
    expect(store.listSearchHistory()).toEqual([]);
    expect(store.listHistory()).toEqual([]);
    expect(store.getResumePosition("guest_vid")).toBeNull();
    expect(store.listDownloads()).toEqual([]);
    expect(store.getAllSettings()).toEqual({});
    expect(store.getQueueState().items).toEqual([]);

    store.toggleLike({ videoId: "a_vid", title: "Account A Song" });
    const aPl = store.createPlaylist("Account A Mix");
    expect(store.getPlaylist(guestPl.id)).toBeNull();
    expect(store.renamePlaylist(guestPl.id, "Hijack")).toBeNull();
    expect(store.deletePlaylist(guestPl.id)).toBe(false);
    expect(store.listPlaylists().map((p) => p.id)).toEqual([aPl.id]);

    // Switch to brand account B
    store.setActiveAccount("channel_b");
    expect(store.listLikes()).toEqual([]);
    store.toggleLike({ videoId: "b_vid", title: "Account B Song" });

    // Sign out returns to guest with guest data intact
    store.signOut();
    expect(store.getActiveAccount()).toBe("guest");
    expect(store.listLikes().map((t) => t.videoId)).toEqual(["guest_vid"]);
    expect(store.listAccounts()).toEqual(["channel_a", "channel_b", "guest"]);

    // Clear only channel_b without touching others
    store.clearAccountData("channel_b");
    store.setActiveAccount("channel_b");
    expect(store.listLikes()).toEqual([]);
    store.setActiveAccount("channel_a");
    expect(store.listLikes().map((t) => t.videoId)).toEqual(["a_vid"]);
  });

  test("merges guest data into signed-in account optionally clearing guest", () => {
    const store = trackStore(createLocalStore(join(tempDir, "merge.db")));
    store.toggleLike({ videoId: "shared", title: "Shared Track" });
    store.toggleLike({ videoId: "guest_only", title: "Guest Only" });
    const gPl = store.createPlaylist("Roadtrip");
    store.addTrackToPlaylist(gPl.id, { videoId: "guest_only", title: "Guest Only" });
    store.saveItem({ itemType: "album", itemId: "alb_1", title: "Album 1" });
    store.recordSearch("lofi", 1000);
    store.recordPlay({ videoId: "guest_only", title: "Guest Only" }, 2000);
    store.saveResumePosition("guest_only", 30_000, 180_000, 2000);
    store.upsertDownload({ videoId: "guest_only", title: "Guest Only", status: "completed", progressPct: 100 });
    store.setSetting("theme", "dark");
    store.setSetting("volume", 40);
    store.saveQueueState({ activeVideoId: "guest_only", positionMs: 3000, items: [{ videoId: "guest_only" }] });

    store.setActiveAccount("user_1");
    store.toggleLike({ videoId: "shared", title: "User Shared Track" });
    store.setSetting("volume", 90);

    const summary = store.mergeGuestIntoAccount("user_1", { clearGuest: true });
    expect(summary.likesMerged).toBe(1);
    expect(summary.savedItemsMerged).toBe(1);
    expect(summary.playlistsMerged).toBe(1);
    expect(summary.historyMerged).toBe(1);
    expect(summary.searchHistoryMerged).toBe(1);
    expect(summary.positionsMerged).toBe(1);
    expect(summary.downloadsMerged).toBe(1);
    expect(summary.settingsMerged).toBe(1);
    expect(summary.queueMerged).toBe(true);

    expect(store.listLikes().map((t) => t.videoId).sort()).toEqual(["guest_only", "shared"]);
    // Target settings take precedence over guest settings
    expect(store.getAllSettings()).toEqual({ theme: "dark", volume: 90 });

    store.signOut();
    expect(store.listLikes()).toEqual([]);
    expect(store.listPlaylists()).toEqual([]);
  });

  test("migrates legacy single-account schema into guest scope without losing data", () => {
    const dbPath = join(tempDir, "legacy.db");
    const raw = new Database(dbPath, { create: true });
    raw.exec(`
      CREATE TABLE likes (video_id TEXT PRIMARY KEY, title TEXT, artist TEXT, album TEXT, thumbnail_url TEXT, duration_ms INTEGER, liked_at_ms INTEGER);
      INSERT INTO likes VALUES ('old1', 'Old Song', 'Old Artist', NULL, NULL, 120000, 1000);
      CREATE TABLE playlists (id TEXT PRIMARY KEY, name TEXT, description TEXT, artwork_url TEXT, created_at_ms INTEGER, updated_at_ms INTEGER);
      INSERT INTO playlists VALUES ('pl_old', 'Legacy Mix', NULL, NULL, 1000, 1000);
      CREATE TABLE playlist_items (playlist_id TEXT, position INTEGER, video_id TEXT, title TEXT, artist TEXT, thumbnail_url TEXT, duration_ms INTEGER, added_at_ms INTEGER, PRIMARY KEY(playlist_id, position));
      INSERT INTO playlist_items VALUES ('pl_old', 0, 'old1', 'Old Song', 'Old Artist', NULL, 120000, 1000);
      CREATE TABLE history (id INTEGER PRIMARY KEY AUTOINCREMENT, video_id TEXT, title TEXT, artist TEXT, thumbnail_url TEXT, duration_ms INTEGER, played_at_ms INTEGER);
      INSERT INTO history (video_id, title, artist, played_at_ms) VALUES ('old1', 'Old Song', 'Old Artist', 2000);
      CREATE TABLE queue_state (id INTEGER PRIMARY KEY CHECK (id = 1), active_video_id TEXT, position_ms INTEGER, items_json TEXT, updated_at_ms INTEGER);
      INSERT INTO queue_state VALUES (1, 'old1', 5000, '[{"videoId":"old1","title":"Old Song"}]', 3000);
      CREATE TABLE settings (key TEXT PRIMARY KEY, value_json TEXT, updated_at_ms INTEGER);
      INSERT INTO settings VALUES ('volume', '66', 4000);
    `);
    raw.close();

    const store = trackStore(createLocalStore(dbPath));
    expect(store.listLikes().map((t) => t.videoId)).toEqual(["old1"]);
    expect(store.getPlaylist("pl_old")?.items.map((i) => i.videoId)).toEqual(["old1"]);
    expect(store.listHistory().map((h) => h.videoId)).toEqual(["old1"]);
    expect(store.getQueueState().activeVideoId).toBe("old1");
    expect(store.getAllSettings()).toEqual({ volume: 66 });
  });

  test("repairs dangling _legacy_playlists FK in playlist_items without data loss", () => {
    const dbPath = join(tempDir, "broken-legacy-fk.db");
    const raw = new Database(dbPath, { create: true });
    raw.exec(`
      PRAGMA foreign_keys = OFF;
      CREATE TABLE playlists (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL DEFAULT 'guest',
        name TEXT,
        description TEXT,
        artwork_url TEXT,
        created_at_ms INTEGER,
        updated_at_ms INTEGER
      );
      INSERT INTO playlists VALUES ('pl_keep', 'guest', 'Keep Me', NULL, NULL, 1000, 1000);
      CREATE TABLE playlist_items (
        playlist_id TEXT,
        position INTEGER,
        video_id TEXT,
        title TEXT,
        artist TEXT,
        thumbnail_url TEXT,
        duration_ms INTEGER,
        added_at_ms INTEGER,
        PRIMARY KEY(playlist_id, position),
        FOREIGN KEY(playlist_id) REFERENCES "_legacy_playlists"(id) ON DELETE CASCADE
      );
      INSERT INTO playlist_items VALUES ('pl_keep', 0, 'v_keep', 'Kept Song', 'Artist', NULL, 180000, 1000);
    `);
    raw.close();

    const store = trackStore(createLocalStore(dbPath));
    expect(store.getPlaylist("pl_keep")?.items.map((i) => i.videoId)).toEqual(["v_keep"]);
    expect(store.removeTrackFromPlaylist("pl_keep", "v_keep")).toBe(true);
    expect(store.getPlaylist("pl_keep")?.items).toEqual([]);
    store.close();

    const verify = new Database(dbPath, { readonly: true });
    const tbl = verify
      .query<{ sql: string }, []>(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'playlist_items'`)
      .get();
    verify.close();
    expect(tbl?.sql).not.toContain("_legacy_playlists");
    expect(tbl?.sql).toContain("REFERENCES playlists(id)");
  });

  test("legacy playlists migration with existing FK does not rewrite FK to _legacy_playlists", () => {
    const dbPath = join(tempDir, "legacy-with-fk.db");
    const raw = new Database(dbPath, { create: true });
    raw.exec(`
      CREATE TABLE playlists (id TEXT PRIMARY KEY, name TEXT, description TEXT, artwork_url TEXT, created_at_ms INTEGER, updated_at_ms INTEGER);
      INSERT INTO playlists VALUES ('pl_fk', 'FK Mix', NULL, NULL, 1000, 1000);
      CREATE TABLE playlist_items (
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
      INSERT INTO playlist_items VALUES ('pl_fk', 0, 'v_fk', 'FK Song', 'Artist', NULL, 150000, 1000);
    `);
    raw.close();

    const store = trackStore(createLocalStore(dbPath));
    expect(store.getPlaylist("pl_fk")?.items.map((i) => i.videoId)).toEqual(["v_fk"]);
    expect(store.deletePlaylist("pl_fk")).toBe(true);
    store.close();

    const verify = new Database(dbPath, { readonly: true });
    const tbl = verify
      .query<{ sql: string }, []>(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'playlist_items'`)
      .get();
    const remaining = verify.query<{ c: number }, []>(`SELECT COUNT(*) AS c FROM playlist_items`).get();
    verify.close();
    expect(tbl?.sql).not.toContain("_legacy_playlists");
    expect(remaining?.c).toBe(0);
  });
});

describe("saved items, playlist rename/reorder, search history, resume positions & downloads", () => {
  test("manages saved albums, artists, and podcasts", () => {
    const store = trackStore(createLocalStore(join(tempDir, "saved.db")));
    const alb = store.saveItem({
      itemType: "album",
      itemId: "alb1",
      title: "Midnight",
      subtitle: "Artist X",
      metadata: { year: 2025 },
    });
    expect(alb.metadata).toEqual({ year: 2025 });
    expect(store.isItemSaved("album", "alb1")).toBe(true);

    store.saveItem({ itemType: "artist", itemId: "art1", title: "Artist X" });
    store.toggleSavedItem({ itemType: "podcast", itemId: "pod1", title: "Tech Pod" });
    expect(store.listSavedItems()).toHaveLength(3);
    expect(store.listSavedItems("album")).toHaveLength(1);
    expect(store.listSavedItems("podcast")).toHaveLength(1);

    const toggledOff = store.toggleSavedItem({ itemType: "podcast", itemId: "pod1" });
    expect(toggledOff.saved).toBe(false);
    expect(store.isItemSaved("podcast", "pod1")).toBe(false);
    expect(store.removeSavedItem("artist", "art1")).toBe(true);
    expect(store.removeSavedItem("artist", "missing")).toBe(false);
  });

  test("renames playlists and reorders tracks cleanly", () => {
    const store = trackStore(createLocalStore(join(tempDir, "pl-ops.db")));
    const pl = store.createPlaylist("Initial", "Desc");
    store.addTrackToPlaylist(pl.id, { videoId: "v1", title: "One" });
    store.addTrackToPlaylist(pl.id, { videoId: "v2", title: "Two" });
    store.addTrackToPlaylist(pl.id, { videoId: "v3", title: "Three" });

    const renamed = store.renamePlaylist(pl.id, "Renamed", "New desc");
    expect(renamed?.name).toBe("Renamed");
    expect(renamed?.description).toBe("New desc");

    const reordered = store.reorderPlaylistTracks(pl.id, ["v3", "v1"]);
    expect(reordered?.items.map((i) => ({ id: i.videoId, pos: i.position }))).toEqual([
      { id: "v3", pos: 0 },
      { id: "v1", pos: 1 },
      { id: "v2", pos: 2 },
    ]);
  });

  test("manages search history and playback resume positions", () => {
    const store = trackStore(createLocalStore(join(tempDir, "search-resume.db")));
    store.recordSearch("lofi", 100);
    store.recordSearch("synthwave", 200);
    store.recordSearch("lofi", 300);
    expect(store.listSearchHistory().map((s) => s.query)).toEqual(["lofi", "synthwave"]);
    expect(store.removeSearchHistoryItem("synthwave")).toBe(true);
    expect(store.listSearchHistory()).toHaveLength(1);
    expect(store.clearSearchHistory()).toBe(1);
    expect(store.listSearchHistory()).toEqual([]);

    store.saveResumePosition("pod_ep1", 95_000, 3_600_000, 5000);
    expect(store.getResumePosition("pod_ep1")?.positionMs).toBe(95_000);
    expect(store.clearResumePosition("pod_ep1")).toBe(true);
    expect(store.getResumePosition("pod_ep1")).toBeNull();
  });

  test("tracks offline download queue and status updates", () => {
    const store = trackStore(createLocalStore(join(tempDir, "downloads.db")));
    const dl = store.upsertDownload({
      videoId: "d1",
      title: "Offline Track",
      status: "queued",
      totalBytes: 5_000_000,
    });
    expect(dl.status).toBe("queued");
    expect(dl.progressPct).toBe(0);

    const updated = store.updateDownloadStatus("d1", {
      status: "downloading",
      progressPct: 45,
      bytesDownloaded: 2_250_000,
    });
    expect(updated?.status).toBe("downloading");
    expect(updated?.progressPct).toBe(45);
    expect(store.listDownloads("downloading")).toHaveLength(1);
    expect(store.listDownloads("completed")).toHaveLength(0);

    store.updateDownloadStatus("d1", {
      status: "completed",
      progressPct: 100,
      bytesDownloaded: 5_000_000,
      localPath: "/tmp/d1.opus",
    });
    expect(store.getDownload("d1")?.localPath).toBe("/tmp/d1.opus");
    expect(store.removeDownload("d1")).toBe(true);
    expect(store.getDownload("d1")).toBeNull();
  });
});

describe("playlist, history, and download persistence across reopen", () => {
  test("playlist items, reorder, rename, and metadata survive close/reopen", () => {
    const dbPath = join(tempDir, "playlists-persist.db");
    const store = trackStore(createLocalStore(dbPath));
    const pl = store.createPlaylist("Persisted", "Survives restart", "https://example.com/art.jpg");
    const other = store.createPlaylist("Second");
    store.addTrackToPlaylist(pl.id, {
      videoId: "p1",
      title: "First",
      artist: "A",
      album: "Alb",
      thumbnailUrl: "https://example.com/t1.jpg",
      durationMs: 180_000,
    });
    store.addTrackToPlaylist(pl.id, { videoId: "p2", title: "Second Track", durationMs: 200_000 });
    store.addTrackToPlaylist(pl.id, { videoId: "p3", title: "Third Track" });
    store.addTrackToPlaylist(other.id, { videoId: "o1", title: "Other" });
    store.reorderPlaylistTracks(pl.id, ["p3", "p1"]);
    store.renamePlaylist(pl.id, "Renamed Persisted", "Still here");
    store.close();

    const reopened = trackStore(createLocalStore(dbPath));
    const detail = reopened.getPlaylist(pl.id);
    expect(detail?.name).toBe("Renamed Persisted");
    expect(detail?.description).toBe("Still here");
    expect(detail?.artworkUrl).toBe("https://example.com/art.jpg");
    expect(detail?.itemCount).toBe(3);
    expect(detail?.items.map((i) => ({ id: i.videoId, pos: i.position }))).toEqual([
      { id: "p3", pos: 0 },
      { id: "p1", pos: 1 },
      { id: "p2", pos: 2 },
    ]);
    const p1 = detail?.items.find((i) => i.videoId === "p1");
    expect(p1?.title).toBe("First");
    expect(p1?.artist).toBe("A");
    expect(p1?.thumbnailUrl).toBe("https://example.com/t1.jpg");
    expect(p1?.durationMs).toBe(180_000);
    expect(reopened.getPlaylist(other.id)?.items.map((i) => i.videoId)).toEqual(["o1"]);
    expect(reopened.listPlaylists().map((p) => p.name).sort()).toEqual(["Renamed Persisted", "Second"]);

    // Writes after reopen continue with compact positions and dedupe.
    expect(reopened.addTrackToPlaylist(pl.id, { videoId: "p2", title: "Dup" })?.position).toBe(2);
    expect(reopened.addTrackToPlaylist(pl.id, { videoId: "p4", title: "Fourth" })?.position).toBe(3);
    expect(reopened.removeTrackFromPlaylist(pl.id, "p3")).toBe(true);
    expect(reopened.getPlaylist(pl.id)?.items.map((i) => ({ id: i.videoId, pos: i.position }))).toEqual([
      { id: "p1", pos: 0 },
      { id: "p2", pos: 1 },
      { id: "p4", pos: 2 },
    ]);
  });

  test("history entries with scrobble/resume metadata survive reopen and clear cleanly", () => {
    const dbPath = join(tempDir, "history-persist.db");
    const store = trackStore(createLocalStore(dbPath));
    store.recordPlay(
      {
        videoId: "h1",
        title: "History One",
        artist: "Artist A",
        album: "Album A",
        thumbnailUrl: "https://example.com/h1.jpg",
        durationMs: 240_000,
      },
      10_000,
      { scrobbledAtMs: 11_000, resumePositionMs: 90_000 },
    );
    store.recordPlay({ videoId: "h2", title: "History Two" }, 20_000);
    store.recordPlay({ videoId: "h1", title: "History One" }, 30_000);
    store.close();

    const reopened = trackStore(createLocalStore(dbPath));
    const entries = reopened.listHistory();
    expect(entries.map((e) => e.videoId)).toEqual(["h1", "h2", "h1"]);
    const scrobbled = entries.find((e) => e.scrobbledAtMs === 11_000);
    expect(scrobbled?.resumePositionMs).toBe(90_000);
    expect(scrobbled?.title).toBe("History One");
    expect(scrobbled?.artist).toBe("Artist A");
    expect(scrobbled?.thumbnailUrl).toBe("https://example.com/h1.jpg");
    expect(scrobbled?.durationMs).toBe(240_000);
    expect(reopened.listHistory(2).map((e) => e.videoId)).toEqual(["h1", "h2"]);

    expect(reopened.clearHistory()).toBe(3);
    reopened.close();

    const afterClear = trackStore(createLocalStore(dbPath));
    expect(afterClear.listHistory()).toEqual([]);
  });

  test("download lifecycle persists status, progress, paths, and errors across reopen", () => {
    const dbPath = join(tempDir, "downloads-persist.db");
    const store = trackStore(createLocalStore(dbPath));
    const created = store.upsertDownload({
      videoId: "dl1",
      title: "Offline One",
      artist: "Artist D",
      album: "Album D",
      thumbnailUrl: "https://example.com/dl1.jpg",
      durationMs: 210_000,
      status: "queued",
      totalBytes: 4_000_000,
      addedAtMs: 1_000,
      updatedAtMs: 1_000,
    });
    expect(created.progressPct).toBe(0);
    expect(created.addedAtMs).toBe(1_000);

    const failed = store.updateDownloadStatus("dl1", {
      status: "failed",
      progressPct: 150,
      bytesDownloaded: 4_000_000,
      error: "network reset",
      updatedAtMs: 2_000,
    });
    expect(failed?.progressPct).toBe(100);
    expect(failed?.addedAtMs).toBe(1_000);
    expect(store.updateDownloadStatus("missing", { status: "completed" })).toBeNull();

    const partial = store.upsertDownload({
      videoId: "dl2",
      title: "Offline Two",
      status: "paused",
      progressPct: -5,
      updatedAtMs: 3_000,
    });
    expect(partial.progressPct).toBe(0);
    store.close();

    const reopened = trackStore(createLocalStore(dbPath));
    const dl1 = reopened.getDownload("dl1");
    expect(dl1).not.toBeNull();
    expect(dl1).toMatchObject({
      videoId: "dl1",
      title: "Offline One",
      artist: "Artist D",
      album: "Album D",
      thumbnailUrl: "https://example.com/dl1.jpg",
      durationMs: 210_000,
      status: "failed",
      progressPct: 100,
      bytesDownloaded: 4_000_000,
      totalBytes: 4_000_000,
      localPath: null,
      error: "network reset",
      addedAtMs: 1_000,
      updatedAtMs: 2_000,
    });
    expect(reopened.listDownloads().map((d) => d.videoId)).toEqual(["dl2", "dl1"]);
    expect(reopened.listDownloads("failed").map((d) => d.videoId)).toEqual(["dl1"]);
    expect(reopened.listDownloads("paused").map((d) => d.videoId)).toEqual(["dl2"]);

    expect(reopened.clearDownloads("failed")).toBe(1);
    expect(reopened.getDownload("dl1")).toBeNull();
    expect(reopened.clearDownloads()).toBe(1);
    expect(reopened.listDownloads()).toEqual([]);
    expect(reopened.removeDownload("missing")).toBe(false);
    reopened.close();

    const after = trackStore(createLocalStore(dbPath));
    expect(after.listDownloads()).toEqual([]);
  });

  test("completed downloads persist localPath and resume positions stay scoped per account", () => {
    const dbPath = join(tempDir, "scoped-persist.db");
    const store = trackStore(createLocalStore(dbPath));
    store.setActiveAccount("channel_a");
    const pl = store.createPlaylist("A playlist");
    store.addTrackToPlaylist(pl.id, { videoId: "a_track" });
    store.upsertDownload({
      videoId: "a_dl",
      title: "A download",
      status: "completed",
      localPath: "/music/a_dl.opus",
    });
    store.recordPlay({ videoId: "a_hist", title: "A history" }, 5000);
    store.close();

    const reopened = trackStore(createLocalStore(dbPath));
    expect(reopened.getActiveAccount()).toBe("guest");
    expect(reopened.listDownloads()).toEqual([]);
    expect(reopened.listHistory()).toEqual([]);
    expect(reopened.getPlaylist(pl.id)).toBeNull();

    reopened.setActiveAccount("channel_a");
    expect(reopened.getPlaylist(pl.id)?.items.map((i) => i.videoId)).toEqual(["a_track"]);
    expect(reopened.getDownload("a_dl")?.localPath).toBe("/music/a_dl.opus");
    expect(reopened.getDownload("a_dl")?.progressPct).toBe(100);
    expect(reopened.listHistory().map((h) => h.videoId)).toEqual(["a_hist"]);
  });

  test("guest merge persists cloned playlists, history, and downloads after reopen", () => {
    const dbPath = join(tempDir, "merge-persist.db");
    const store = trackStore(createLocalStore(dbPath));
    const gpl = store.createPlaylist("Guest Roadtrip");
    store.addTrackToPlaylist(gpl.id, { videoId: "g1", title: "Guest Track" });
    store.recordPlay({ videoId: "g1", title: "Guest Track" }, 1000);
    store.upsertDownload({
      videoId: "g1",
      title: "Guest Track",
      status: "completed",
      progressPct: 100,
      localPath: "/music/g1.opus",
    });
    store.setActiveAccount("user_persist");
    const summary = store.mergeGuestIntoAccount("user_persist", { clearGuest: true });
    expect(summary.playlistsMerged).toBe(1);
    expect(summary.historyMerged).toBe(1);
    expect(summary.downloadsMerged).toBe(1);
    const merged = store.listPlaylists()[0];
    expect(merged.id).not.toBe(gpl.id);
    store.close();

    const reopened = trackStore(createLocalStore(dbPath));
    reopened.setActiveAccount("user_persist");
    expect(reopened.getPlaylist(merged.id)?.items.map((i) => i.videoId)).toEqual(["g1"]);
    expect(reopened.listHistory().map((h) => h.videoId)).toEqual(["g1"]);
    expect(reopened.getDownload("g1")?.localPath).toBe("/music/g1.opus");
    expect(reopened.clearDownloads()).toBe(1);
    reopened.signOut();
    expect(reopened.listPlaylists()).toEqual([]);
    expect(reopened.listHistory()).toEqual([]);
    expect(reopened.listDownloads()).toEqual([]);
  });
});

describe("schema migration idempotency", () => {
  test("legacy migration is idempotent across repeated opens and keeps new writes", () => {
    const dbPath = join(tempDir, "legacy-idempotent.db");
    const raw = new Database(dbPath, { create: true });
    raw.exec(`
      CREATE TABLE likes (video_id TEXT PRIMARY KEY, title TEXT, artist TEXT, album TEXT, thumbnail_url TEXT, duration_ms INTEGER, liked_at_ms INTEGER);
      INSERT INTO likes VALUES ('old1', 'Old Song', 'Old Artist', NULL, NULL, 120000, 1000);
      CREATE TABLE playlists (id TEXT PRIMARY KEY, name TEXT, description TEXT, artwork_url TEXT, created_at_ms INTEGER, updated_at_ms INTEGER);
      INSERT INTO playlists VALUES ('pl_old', 'Legacy Mix', NULL, NULL, 1000, 1000);
      CREATE TABLE playlist_items (playlist_id TEXT, position INTEGER, video_id TEXT, title TEXT, artist TEXT, thumbnail_url TEXT, duration_ms INTEGER, added_at_ms INTEGER, PRIMARY KEY(playlist_id, position));
      INSERT INTO playlist_items VALUES ('pl_old', 0, 'old1', 'Old Song', 'Old Artist', NULL, 120000, 1000);
      CREATE TABLE history (id INTEGER PRIMARY KEY AUTOINCREMENT, video_id TEXT, title TEXT, artist TEXT, thumbnail_url TEXT, duration_ms INTEGER, played_at_ms INTEGER);
      INSERT INTO history (video_id, title, artist, played_at_ms) VALUES ('old1', 'Old Song', 'Old Artist', 2000);
      CREATE TABLE queue_state (id INTEGER PRIMARY KEY CHECK (id = 1), active_video_id TEXT, position_ms INTEGER, items_json TEXT, updated_at_ms INTEGER);
      INSERT INTO queue_state VALUES (1, 'old1', 5000, '[{"videoId":"old1","title":"Old Song"}]', 3000);
      CREATE TABLE settings (key TEXT PRIMARY KEY, value_json TEXT, updated_at_ms INTEGER);
      INSERT INTO settings VALUES ('volume', '66', 4000);
    `);
    raw.close();

    const first = trackStore(createLocalStore(dbPath));
    const addedPl = first.createPlaylist("Post-migration");
    first.addTrackToPlaylist(addedPl.id, { videoId: "new_track", title: "New" });
    first.toggleLike({ videoId: "new_like", title: "New Like" });
    first.recordPlay({ videoId: "new_hist", title: "New History" }, 9000);
    first.upsertDownload({ videoId: "new_dl", title: "New Download", status: "queued" });
    first.setSetting("volume", 77);
    first.close();

    for (let i = 0; i < 3; i++) {
      const reopened = trackStore(createLocalStore(dbPath));
      expect(reopened.listLikes().map((l) => l.videoId).sort()).toEqual(["new_like", "old1"]);
      expect(reopened.getPlaylist("pl_old")?.items.map((x) => x.videoId)).toEqual(["old1"]);
      expect(reopened.getPlaylist(addedPl.id)?.items.map((x) => x.videoId)).toEqual(["new_track"]);
      expect(reopened.listHistory().map((h) => h.videoId)).toEqual(["new_hist", "old1"]);
      expect(reopened.getAllSettings()).toEqual({ volume: 77 });
      expect(reopened.getQueueState().activeVideoId).toBe("old1");
      expect(reopened.listDownloads().map((d) => d.videoId)).toEqual(["new_dl"]);
      expect(reopened.listAccounts()).toEqual(["guest"]);
      reopened.close();
    }

    const verify = new Database(dbPath, { readonly: true });
    const tables = verify
      .query<{ name: string }, []>(`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`)
      .all()
      .map((r) => r.name);
    verify.close();
    expect(tables.filter((n) => n.startsWith("_legacy"))).toEqual([]);
    expect(tables.filter((n) => n.endsWith("_repaired"))).toEqual([]);
    expect(tables).toContain("downloads");
    expect(tables).toContain("saved_items");
  });

  test("adds missing history columns and is idempotent on already-migrated DBs", () => {
    const dbPath = join(tempDir, "additive-columns.db");
    const raw = new Database(dbPath, { create: true });
    raw.exec(`
      CREATE TABLE history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        account_id TEXT NOT NULL DEFAULT 'guest',
        video_id TEXT,
        title TEXT,
        artist TEXT,
        thumbnail_url TEXT,
        duration_ms INTEGER,
        played_at_ms INTEGER
      );
      CREATE INDEX idx_history_account ON history(account_id, played_at_ms DESC, id DESC);
      INSERT INTO history (account_id, video_id, title, played_at_ms)
      VALUES ('guest', 'pre_col', 'Pre Column', 1234),
             ('channel_x', 'other_col', 'Other Account', 2345);
    `);
    raw.close();

    const first = trackStore(createLocalStore(dbPath));
    expect(first.listHistory().map((h) => h.videoId)).toEqual(["pre_col"]);
    expect(first.listHistory()[0].scrobbledAtMs ?? null).toBeNull();
    expect(first.listHistory()[0].resumePositionMs ?? null).toBeNull();
    first.recordPlay({ videoId: "post_col", title: "Post Column" }, 5_000, {
      scrobbledAtMs: 5_500,
      resumePositionMs: 1_200,
    });
    first.close();

    for (let i = 0; i < 2; i++) {
      const reopened = trackStore(createLocalStore(dbPath));
      expect(reopened.listHistory().map((h) => h.videoId)).toEqual(["post_col", "pre_col"]);
      const post = reopened.listHistory().find((h) => h.videoId === "post_col");
      expect(post?.scrobbledAtMs).toBe(5_500);
      expect(post?.resumePositionMs).toBe(1_200);
      reopened.close();
    }

    const verify = new Database(dbPath, { readonly: true });
    const cols = verify
      .query<{ name: string }, []>(`PRAGMA table_info(history);`)
      .all()
      .map((c) => c.name);
    verify.close();
    expect(cols).toContain("scrobbled_at_ms");
    expect(cols).toContain("resume_position_ms");
    expect(cols.filter((n) => n === "scrobbled_at_ms")).toHaveLength(1);
    expect(cols.filter((n) => n === "resume_position_ms")).toHaveLength(1);
  });

  test("repairs a dangling _legacy_playlists FK once and preserves writes across reopen", () => {
    const dbPath = join(tempDir, "fk-repair-idempotent.db");
    const raw = new Database(dbPath, { create: true });
    raw.exec(`
      CREATE TABLE playlists (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL DEFAULT 'guest',
        name TEXT,
        description TEXT,
        artwork_url TEXT,
        created_at_ms INTEGER,
        updated_at_ms INTEGER
      );
      INSERT INTO playlists VALUES ('pl_keep', 'guest', 'Keep Me', NULL, NULL, 1000, 1000);
      CREATE TABLE playlist_items (
        playlist_id TEXT,
        position INTEGER,
        video_id TEXT,
        title TEXT,
        artist TEXT,
        thumbnail_url TEXT,
        duration_ms INTEGER,
        added_at_ms INTEGER,
        PRIMARY KEY(playlist_id, position),
        FOREIGN KEY(playlist_id) REFERENCES "_legacy_playlists"(id) ON DELETE CASCADE
      );
      INSERT INTO playlist_items VALUES ('pl_keep', 0, 'v_keep', 'Kept Song', 'Artist', NULL, 180000, 1000);
    `);
    raw.close();

    const first = trackStore(createLocalStore(dbPath));
    expect(first.getPlaylist("pl_keep")?.items.map((i) => i.videoId)).toEqual(["v_keep"]);
    first.addTrackToPlaylist("pl_keep", { videoId: "v_added", title: "Added" });
    first.close();

    for (let i = 0; i < 2; i++) {
      const reopened = trackStore(createLocalStore(dbPath));
      expect(
        reopened.getPlaylist("pl_keep")?.items.map((x) => ({ id: x.videoId, pos: x.position })),
      ).toEqual([
        { id: "v_keep", pos: 0 },
        { id: "v_added", pos: 1 },
      ]);
      reopened.close();
    }

    const verify = new Database(dbPath, { readonly: true });
    const sql =
      verify
        .query<{ sql: string }, []>(
          `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'playlist_items'`,
        )
        .get()?.sql ?? "";
    const tables = verify
      .query<{ name: string }, []>(`SELECT name FROM sqlite_master WHERE type = 'table'`)
      .all()
      .map((r) => r.name);
    verify.close();
    expect(sql).not.toContain("_legacy_playlists");
    expect(sql).toContain("REFERENCES playlists(id)");
    expect(tables.filter((n) => n.includes("repaired"))).toEqual([]);
  });

  test("repeated opens of a fresh DB are idempotent and do not duplicate rows", () => {
    const dbPath = join(tempDir, "fresh-idempotent.db");
    const first = trackStore(createLocalStore(dbPath));
    first.setSetting("shuffle", true);
    first.recordPlay({ videoId: "only_once", title: "Once" }, 1000);
    first.close();

    for (let i = 0; i < 3; i++) {
      const reopened = trackStore(createLocalStore(dbPath));
      expect(reopened.getAllSettings()).toEqual({ shuffle: true });
      expect(reopened.listHistory().map((h) => h.videoId)).toEqual(["only_once"]);
      expect(reopened.getQueueState().items).toEqual([]);
      reopened.close();
    }

    const raw = new Database(dbPath, { readonly: true });
    const historyCount = raw
      .query<{ c: number }, []>(`SELECT COUNT(*) AS c FROM history`)
      .get()?.c;
    const idxCount = raw
      .query<{ c: number }, []>(
        `SELECT COUNT(*) AS c FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_%'`,
      )
      .get()?.c;
    raw.close();
    expect(historyCount).toBe(1);
    expect(idxCount).toBe(11);
  });

  test("creates downloads and playback_positions when migrating legacy DBs and stays idempotent", () => {
    const dbPath = join(tempDir, "downloads-positions-legacy.db");
    const raw = new Database(dbPath, { create: true });
    raw.exec(`
      CREATE TABLE likes (video_id TEXT PRIMARY KEY, title TEXT, artist TEXT, album TEXT, thumbnail_url TEXT, duration_ms INTEGER, liked_at_ms INTEGER);
      INSERT INTO likes VALUES ('legacy_like', 'Legacy Like', 'Artist', NULL, NULL, 1000, 1);
    `);
    raw.close();

    const first = trackStore(createLocalStore(dbPath));
    expect(first.listLikes().map((l) => l.videoId)).toEqual(["legacy_like"]);
    first.saveResumePosition("vid_pos", 42_000, 180_000, 1000);
    first.upsertDownload({
      videoId: "vid_dl",
      title: "Downloaded",
      status: "completed",
      progressPct: 100,
      localPath: "/music/vid_dl.opus",
      addedAtMs: 1000,
      updatedAtMs: 2000,
    });
    first.close();

    for (let i = 0; i < 3; i++) {
      const reopened = trackStore(createLocalStore(dbPath));
      expect(reopened.listLikes().map((l) => l.videoId)).toEqual(["legacy_like"]);
      expect(reopened.getResumePosition("vid_pos")).toMatchObject({
        videoId: "vid_pos",
        positionMs: i === 0 ? 42_000 : 43_000 + (i - 1),
        durationMs: 180_000,
        updatedAtMs: i === 0 ? 1000 : 3000 + (i - 1),
      });
      expect(reopened.getDownload("vid_dl")).toMatchObject({
        videoId: "vid_dl",
        title: "Downloaded",
        status: "completed",
        progressPct: 100,
        localPath: "/music/vid_dl.opus",
        addedAtMs: 1000,
        updatedAtMs: i === 0 ? 2000 : 5000 + (i - 1),
      });

      // Conflict updates must overwrite in place rather than duplicating rows.
      reopened.saveResumePosition("vid_pos", 43_000 + i, 180_000, 3000 + i);
      reopened.upsertDownload({
        videoId: "vid_dl",
        title: "Downloaded",
        status: "completed",
        progressPct: 100,
        localPath: "/music/vid_dl.opus",
        updatedAtMs: 5000 + i,
      });
      expect(reopened.listResumePositions()).toHaveLength(1);
      expect(reopened.listDownloads()).toHaveLength(1);
      reopened.close();
    }

    const verify = new Database(dbPath, { readonly: true });
    const tables = verify
      .query<{ name: string }, []>(`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`)
      .all()
      .map((r) => r.name);
    const dlCols = verify
      .query<{ name: string }, []>(`PRAGMA table_info(downloads);`)
      .all()
      .map((c) => c.name);
    const posCols = verify
      .query<{ name: string }, []>(`PRAGMA table_info(playback_positions);`)
      .all()
      .map((c) => c.name);
    const indexes = verify
      .query<{ name: string; tbl_name: string }, []>(
        `SELECT name, tbl_name FROM sqlite_master WHERE type = 'index' AND name = 'idx_downloads_account'`,
      )
      .all();
    const dlCount = verify.query<{ c: number }, []>(`SELECT COUNT(*) AS c FROM downloads`).get()?.c;
    const posCount = verify
      .query<{ c: number }, []>(`SELECT COUNT(*) AS c FROM playback_positions`)
      .get()?.c;
    const integrity = verify.query<{ integrity_check: string }, []>(`PRAGMA integrity_check;`).get();
    const fkViolations = verify.query<Record<string, unknown>, []>(`PRAGMA foreign_key_check;`).all();
    verify.close();

    expect(tables).toContain("downloads");
    expect(tables).toContain("playback_positions");
    expect(tables.filter((n) => n.startsWith("_legacy"))).toEqual([]);
    expect(dlCols).toEqual(
      expect.arrayContaining([
        "account_id",
        "video_id",
        "title",
        "artist",
        "album",
        "thumbnail_url",
        "duration_ms",
        "status",
        "progress_pct",
        "bytes_downloaded",
        "total_bytes",
        "local_path",
        "error",
        "added_at_ms",
        "updated_at_ms",
      ]),
    );
    expect(posCols).toEqual(
      expect.arrayContaining([
        "account_id",
        "video_id",
        "position_ms",
        "duration_ms",
        "updated_at_ms",
      ]),
    );
    expect(indexes).toEqual([{ name: "idx_downloads_account", tbl_name: "downloads" }]);
    expect(dlCount).toBe(1);
    expect(posCount).toBe(1);
    expect(integrity?.integrity_check).toBe("ok");
    expect(fkViolations).toEqual([]);
  });

  test("preserves existing downloads/playback_positions rows through legacy migration and missing-index repair", () => {
    const dbPath = join(tempDir, "downloads-positions-preserve.db");
    const raw = new Database(dbPath, { create: true });
    raw.exec(`
      CREATE TABLE likes (video_id TEXT PRIMARY KEY, title TEXT, artist TEXT, album TEXT, thumbnail_url TEXT, duration_ms INTEGER, liked_at_ms INTEGER);
      INSERT INTO likes VALUES ('old_like', 'Old Like', 'Artist', NULL, NULL, 1000, 1);

      CREATE TABLE downloads (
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
      INSERT INTO downloads (account_id, video_id, title, artist, status, progress_pct, local_path, added_at_ms, updated_at_ms)
      VALUES ('guest', 'legacy_dl', 'Legacy Download', 'Old Artist', 'completed', 100, '/legacy/file.opus', 111, 222);

      CREATE TABLE playback_positions (
        account_id TEXT NOT NULL DEFAULT 'guest',
        video_id TEXT NOT NULL,
        position_ms INTEGER NOT NULL,
        duration_ms INTEGER,
        updated_at_ms INTEGER NOT NULL,
        PRIMARY KEY(account_id, video_id)
      );
      INSERT INTO playback_positions VALUES ('guest', 'legacy_pos', 12345, 60000, 333);
      INSERT INTO playback_positions VALUES ('channel_b', 'channel_pos', 5000, 10000, 444);
    `);
    raw.close();

    const first = trackStore(createLocalStore(dbPath));
    expect(first.getDownload("legacy_dl")).toMatchObject({
      videoId: "legacy_dl",
      title: "Legacy Download",
      artist: "Old Artist",
      status: "completed",
      progressPct: 100,
      localPath: "/legacy/file.opus",
      addedAtMs: 111,
      updatedAtMs: 222,
    });
    expect(first.getResumePosition("legacy_pos")).toMatchObject({
      videoId: "legacy_pos",
      positionMs: 12345,
      durationMs: 60000,
      updatedAtMs: 333,
    });
    first.setActiveAccount("channel_b");
    expect(first.getResumePosition("channel_pos")).toMatchObject({
      videoId: "channel_pos",
      positionMs: 5000,
      durationMs: 10000,
      updatedAtMs: 444,
    });
    first.setActiveAccount("guest");

    // Updating existing rows must keep original added_at_ms and not duplicate PK rows.
    first.upsertDownload({
      videoId: "legacy_dl",
      title: "Updated Download",
      artist: "New Artist",
      status: "failed",
      progressPct: 120,
      error: "network reset",
      updatedAtMs: 999,
    });
    first.saveResumePosition("legacy_pos", 13_579, 60_000, 888);
    first.close();

    for (let i = 0; i < 2; i++) {
      const reopened = trackStore(createLocalStore(dbPath));
      expect(reopened.getDownload("legacy_dl")).toMatchObject({
        videoId: "legacy_dl",
        title: "Updated Download",
        artist: "New Artist",
        status: "failed",
        progressPct: 100,
        error: "network reset",
        addedAtMs: 111,
        updatedAtMs: 999,
      });
      expect(reopened.listDownloads()).toHaveLength(1);
      expect(reopened.getResumePosition("legacy_pos")).toMatchObject({
        videoId: "legacy_pos",
        positionMs: 13_579,
        durationMs: 60_000,
        updatedAtMs: 888,
      });
      expect(reopened.listResumePositions()).toHaveLength(1);
      reopened.setActiveAccount("channel_b");
      expect(reopened.listResumePositions().map((p) => p.videoId)).toEqual(["channel_pos"]);
      reopened.close();
    }

    const verify = new Database(dbPath, { readonly: true });
    const indexes = verify
      .query<{ name: string }, []>(
        `SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_downloads_account'`,
      )
      .all();
    const tables = verify
      .query<{ name: string }, []>(`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`)
      .all()
      .map((r) => r.name);
    verify.close();

    expect(indexes).toEqual([{ name: "idx_downloads_account" }]);
    expect(tables.filter((n) => n.startsWith("_legacy"))).toEqual([]);
    expect(tables).toContain("downloads");
    expect(tables).toContain("playback_positions");
  });
});

describe("FK and WAL self-heal", () => {
  test("reopens a DB switched to DELETE journal_mode back into WAL with foreign_keys enabled", () => {
    const dbPath = join(tempDir, "wal-self-heal.db");
    const initial = trackStore(createLocalStore(dbPath));
    initial.toggleLike({ videoId: "wal1", title: "WAL Song" });
    initial.close();

    const raw = new Database(dbPath);
    raw.exec("PRAGMA journal_mode = DELETE;");
    const modeBefore = raw.query<{ journal_mode: string }, []>("PRAGMA journal_mode;").get();
    expect(modeBefore?.journal_mode.toLowerCase()).toBe("delete");
    raw.close();

    const healed = trackStore(createLocalStore(dbPath));
    expect(healed.listLikes().map((l) => l.videoId)).toEqual(["wal1"]);
    healed.close();

    const verify = new Database(dbPath, { readonly: true });
    const modeAfter = verify.query<{ journal_mode: string }, []>("PRAGMA journal_mode;").get();
    const integrity = verify.query<{ integrity_check: string }, []>("PRAGMA integrity_check;").get();
    verify.close();
    expect(modeAfter?.journal_mode.toLowerCase()).toBe("wal");
    expect(integrity?.integrity_check).toBe("ok");
  });

  test("recovers committed writes left in an uncheckpointed WAL file", () => {
    const dbPath = join(tempDir, "wal-recovery.db");
    const first = trackStore(createLocalStore(dbPath));
    first.toggleLike({ videoId: "base_vid", title: "Base" });
    first.close();

    // Open a raw WAL handle and commit a row without checkpointing/closing gracefully before reopening.
    const writer = new Database(dbPath);
    writer.exec("PRAGMA journal_mode = WAL;");
    writer.exec("PRAGMA synchronous = NORMAL;");
    writer.query(
      "INSERT INTO likes (account_id, video_id, title, artist, liked_at_ms) VALUES ('guest', 'wal_unckpt', 'Uncheckpointed', 'Artist', 2000)",
    ).run();

    const recovered = trackStore(createLocalStore(dbPath));
    expect(recovered.listLikes().map((l) => l.videoId).sort()).toEqual(["base_vid", "wal_unckpt"]);
    recovered.close();
    writer.close();

    const verify = new Database(dbPath, { readonly: true });
    const integrity = verify.query<{ integrity_check: string }, []>("PRAGMA integrity_check;").get();
    const fkViolations = verify.query<Record<string, unknown>, []>("PRAGMA foreign_key_check;").all();
    verify.close();
    expect(integrity?.integrity_check).toBe("ok");
    expect(fkViolations).toEqual([]);
  });

  test("repairs dangling _legacy_playlists FK and prunes orphan playlist_items rows", () => {
    const dbPath = join(tempDir, "fk-orphan-self-heal.db");
    const raw = new Database(dbPath, { create: true });
    raw.exec(`
      PRAGMA foreign_keys = OFF;
      CREATE TABLE playlists (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL DEFAULT 'guest',
        name TEXT,
        description TEXT,
        artwork_url TEXT,
        created_at_ms INTEGER,
        updated_at_ms INTEGER
      );
      INSERT INTO playlists VALUES ('pl_valid', 'guest', 'Valid Mix', NULL, NULL, 1000, 1000);
      CREATE TABLE playlist_items (
        playlist_id TEXT,
        position INTEGER,
        video_id TEXT,
        title TEXT,
        artist TEXT,
        thumbnail_url TEXT,
        duration_ms INTEGER,
        added_at_ms INTEGER,
        PRIMARY KEY(playlist_id, position),
        FOREIGN KEY(playlist_id) REFERENCES "_legacy_playlists"(id) ON DELETE CASCADE
      );
      INSERT INTO playlist_items VALUES ('pl_valid', 0, 'v_ok', 'Valid Song', 'Artist', NULL, 180000, 1000);
      INSERT INTO playlist_items VALUES ('pl_deleted', 0, 'v_orphan', 'Orphan Song', 'Ghost', NULL, 180000, 1000);
    `);
    raw.close();

    const healed = trackStore(createLocalStore(dbPath));
    expect(healed.getPlaylist("pl_valid")?.items.map((i) => i.videoId)).toEqual(["v_ok"]);
    expect(healed.deletePlaylist("pl_valid")).toBe(true);
    healed.close();

    const verify = new Database(dbPath, { readonly: true });
    const tbl = verify
      .query<{ sql: string }, []>(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'playlist_items'`)
      .get();
    const count = verify.query<{ c: number }, []>(`SELECT COUNT(*) AS c FROM playlist_items`).get();
    const fkViolations = verify.query<Record<string, unknown>, []>(`PRAGMA foreign_key_check;`).all();
    const integrity = verify.query<{ integrity_check: string }, []>(`PRAGMA integrity_check;`).get();
    verify.close();

    expect(tbl?.sql).not.toContain("_legacy_playlists");
    expect(tbl?.sql).toContain("REFERENCES playlists(id) ON DELETE CASCADE");
    expect(count?.c).toBe(0);
    expect(fkViolations).toEqual([]);
    expect(integrity?.integrity_check).toBe("ok");
  });

  test("dual concurrent LocalStore handles on the same WAL DB stay healthy without SQLITE_BUSY", () => {
    const dbPath = join(tempDir, "wal-dual-handles.db");
    const storeA = trackStore(createLocalStore(dbPath));
    const storeB = trackStore(createLocalStore(dbPath));

    storeA.toggleLike({ videoId: "from_a", title: "From A" });
    storeB.toggleLike({ videoId: "from_b", title: "From B" });

    expect(storeA.listLikes().map((l) => l.videoId).sort()).toEqual(["from_a", "from_b"]);
    expect(storeB.listLikes().map((l) => l.videoId).sort()).toEqual(["from_a", "from_b"]);

    const pl = storeA.createPlaylist("Shared WAL Mix");
    storeB.addTrackToPlaylist(pl.id, { videoId: "from_b", title: "From B" });
    expect(storeA.getPlaylist(pl.id)?.items.map((i) => i.videoId)).toEqual(["from_b"]);
  });
});

describe("D4 deep QA store hardening", () => {
  test("tightens WAL and SHM sidecar permissions to 0600 alongside the DB", () => {
    const dbPath = join(tempDir, "perm-sidecars", "preet.db");
    const store = trackStore(createLocalStore(dbPath));
    store.toggleLike({ videoId: "perm_sidecar", title: "Sidecar Perm" });

    for (const sidecar of [`${dbPath}-wal`, `${dbPath}-shm`]) {
      expect(existsSync(sidecar)).toBe(true);
      expect(statSync(sidecar).mode & 0o777).toBe(0o600);
    }
    expect(statSync(dbPath).mode & 0o777).toBe(0o600);
  });

  test("adds missing queue_state active_entry_id/active_index columns to already-scoped DBs", () => {
    const dbPath = join(tempDir, "queue-additive.db");
    const raw = new Database(dbPath, { create: true });
    raw.exec(`
      CREATE TABLE queue_state (
        account_id TEXT PRIMARY KEY,
        active_video_id TEXT,
        position_ms INTEGER,
        items_json TEXT,
        updated_at_ms INTEGER
      );
    `);
    raw.close();

    const store = trackStore(createLocalStore(dbPath));
    expect(store.getQueueState().items).toEqual([]);
    const saved = store.saveQueueState({
      activeVideoId: "q1",
      activeEntryId: "entry_1",
      activeIndex: 2,
      positionMs: 1234,
      items: [{ videoId: "q1", title: "Queue Song" }],
    });
    expect(saved.activeEntryId).toBe("entry_1");

    const restored = store.getQueueState();
    expect(restored.activeVideoId).toBe("q1");
    expect(restored.activeEntryId).toBe("entry_1");
    expect(restored.activeIndex).toBe(2);
    store.close();

    const verify = new Database(dbPath, { readonly: true });
    const cols = verify
      .query<{ name: string }, []>("PRAGMA table_info(queue_state);")
      .all()
      .map((r) => r.name);
    verify.close();
    expect(cols).toContain("active_entry_id");
    expect(cols).toContain("active_index");
  });

  test("prunes dangling playlist_items rows even when the FK already references playlists", () => {
    const dbPath = join(tempDir, "orphan-correct-fk.db");
    const raw = new Database(dbPath, { create: true });
    raw.exec(`
      PRAGMA foreign_keys = OFF;
      CREATE TABLE playlists (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL DEFAULT 'guest',
        name TEXT,
        description TEXT,
        artwork_url TEXT,
        created_at_ms INTEGER,
        updated_at_ms INTEGER
      );
      INSERT INTO playlists VALUES ('pl_keep', 'guest', 'Keep', NULL, NULL, 1000, 1000);
      CREATE TABLE playlist_items (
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
      INSERT INTO playlist_items VALUES ('pl_keep', 0, 'v_keep', 'Keep Song', 'Artist', NULL, 1000, 1000);
      INSERT INTO playlist_items VALUES ('ghost', 0, 'v_ghost', 'Ghost Song', 'Ghost', NULL, 1000, 1000);
    `);
    raw.close();

    const store = trackStore(createLocalStore(dbPath));
    expect(store.getPlaylist("pl_keep")?.items.map((i) => i.videoId)).toEqual(["v_keep"]);
    store.close();

    const verify = new Database(dbPath, { readonly: true });
    const fkViolations = verify.query<Record<string, unknown>, []>("PRAGMA foreign_key_check;").all();
    const count = verify.query<{ c: number }, []>("SELECT COUNT(*) AS c FROM playlist_items;").get();
    const integrity = verify.query<{ integrity_check: string }, []>("PRAGMA integrity_check;").get();
    verify.close();
    expect(fkViolations).toEqual([]);
    expect(count?.c).toBe(1);
    expect(integrity?.integrity_check).toBe("ok");
  });

  test("self-heals a _legacy_playlists FK even when the playlists table is absent", () => {
    const dbPath = join(tempDir, "legacy-fk-no-playlists-table.db");
    const raw = new Database(dbPath, { create: true });
    raw.exec(`
      PRAGMA foreign_keys = OFF;
      CREATE TABLE playlist_items (
        playlist_id TEXT,
        position INTEGER,
        video_id TEXT,
        title TEXT,
        artist TEXT,
        thumbnail_url TEXT,
        duration_ms INTEGER,
        added_at_ms INTEGER,
        PRIMARY KEY(playlist_id, position),
        FOREIGN KEY(playlist_id) REFERENCES "_legacy_playlists"(id) ON DELETE CASCADE
      );
      INSERT INTO playlist_items VALUES ('orphan', 0, 'v_orphan', 'Orphan', 'Ghost', NULL, 1000, 1000);
    `);
    raw.close();

    const store = trackStore(createLocalStore(dbPath));
    expect(store.listPlaylists()).toEqual([]);
    store.close();

    const verify = new Database(dbPath, { readonly: true });
    const tbl = verify
      .query<{ sql: string }, []>(
        "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'playlist_items';",
      )
      .get();
    const fkViolations = verify.query<Record<string, unknown>, []>("PRAGMA foreign_key_check;").all();
    verify.close();
    expect(tbl?.sql).not.toContain("_legacy_playlists");
    expect(tbl?.sql).toContain("REFERENCES playlists(id) ON DELETE CASCADE");
    expect(fkViolations).toEqual([]);
  });

  test("write transactions wait out an external write lock instead of failing fast with SQLITE_BUSY", async () => {
    const dbPath = join(tempDir, "busy-immediate.db");
    const store = trackStore(createLocalStore(dbPath));
    store.toggleLike({ videoId: "base", title: "Base" });

    const childScript = [
      "import { Database } from 'bun:sqlite';",
      "const db = new Database(process.env.QA_LOCK_DB);",
      "db.exec('PRAGMA busy_timeout = 5000;');",
      "db.exec('BEGIN IMMEDIATE;');",
      "db.query(\"INSERT INTO likes (account_id, video_id, title, artist, liked_at_ms) VALUES ('guest','child_lock','Lock','Child',1)\").run();",
      "console.log('LOCKED');",
      "await Bun.sleep(250);",
      "db.exec('COMMIT;');",
      "db.close();",
    ].join("\n");

    const proc = Bun.spawn(["bun", "-e", childScript], {
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env, QA_LOCK_DB: dbPath },
    });
    try {
      const reader = proc.stdout.getReader();
      let buf = "";
      while (!buf.includes("LOCKED")) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += new TextDecoder().decode(value);
      }
      expect(buf).toContain("LOCKED");
      const started = Date.now();
      const result = store.toggleLike({ videoId: "parent_write", title: "Parent" });
      const elapsedMs = Date.now() - started;
      expect(result.liked).toBe(true);
      expect(elapsedMs).toBeGreaterThanOrEqual(100);
      await proc.exited;
      expect(proc.exitCode).toBe(0);
    } finally {
      if (proc.exitCode === null) proc.kill();
    }
    expect(store.listLikes().map((l) => l.videoId).sort()).toEqual(["base", "child_lock", "parent_write"]);
  });

  test("strips every control character from recorded search queries", () => {
    const store = trackStore(createLocalStore(join(tempDir, "search-controls.db")));
    const entry = store.recordSearch("  lo\x00fi\x07 \t mix  ", 100);
    expect(entry.query).toBe("lo fi mix");
    expect(store.listSearchHistory().map((h) => h.query)).toEqual(["lo fi mix"]);
  });

  test("creates idempotent account-scoped hot-query indexes and preserves them after _legacy_playlists repair", () => {
    const dbPath = join(tempDir, "indexes-legacy-repair.db");
    const raw = new Database(dbPath, { create: true });
    raw.exec(`
      PRAGMA foreign_keys = OFF;
      CREATE TABLE playlists (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL DEFAULT 'guest',
        name TEXT,
        description TEXT,
        artwork_url TEXT,
        created_at_ms INTEGER,
        updated_at_ms INTEGER
      );
      CREATE TABLE playlist_items (
        playlist_id TEXT,
        position INTEGER,
        video_id TEXT,
        title TEXT,
        artist TEXT,
        thumbnail_url TEXT,
        duration_ms INTEGER,
        added_at_ms INTEGER,
        PRIMARY KEY(playlist_id, position),
        FOREIGN KEY(playlist_id) REFERENCES "_legacy_playlists"(id) ON DELETE CASCADE
      );
    `);
    raw.close();

    const store = trackStore(createLocalStore(dbPath));
    store.close();
    // Reopen to confirm 100% idempotency.
    const reopened = trackStore(createLocalStore(dbPath));
    reopened.close();

    const verify = new Database(dbPath, { readonly: true });
    const indexNames = verify
      .query<{ name: string }, []>(`SELECT name FROM sqlite_master WHERE type = 'index' ORDER BY name ASC;`)
      .all()
      .map((r) => r.name);

    const expectedIndexes = [
      "idx_downloads_account",
      "idx_downloads_account_status",
      "idx_history_account",
      "idx_history_account_id",
      "idx_likes_account_liked",
      "idx_playback_positions_account_updated",
      "idx_playlist_items_video",
      "idx_playlists_account",
      "idx_saved_items_account",
      "idx_saved_items_account_type",
      "idx_search_history_account",
    ];
    for (const idx of expectedIndexes) {
      expect(indexNames).toContain(idx);
    }

    const planOf = (sql: string): string =>
      verify
        .query<{ detail: string }, []>(`EXPLAIN QUERY PLAN ${sql}`)
        .all()
        .map((r) => r.detail)
        .join(" | ");

    expect(planOf(`SELECT id FROM history WHERE account_id = 'guest' ORDER BY id DESC LIMIT 1`)).toContain(
      "idx_history_account_id",
    );
    expect(
      planOf(`SELECT video_id FROM downloads WHERE account_id = 'guest' AND status = 'queued' ORDER BY updated_at_ms DESC, video_id ASC`),
    ).toContain("idx_downloads_account_status");
    expect(
      planOf(`SELECT video_id FROM likes WHERE account_id = 'guest' ORDER BY liked_at_ms DESC, video_id ASC`),
    ).toContain("idx_likes_account_liked");
    expect(
      planOf(`SELECT item_id FROM saved_items WHERE account_id = 'guest' AND item_type = 'album' ORDER BY saved_at_ms DESC, item_id ASC`),
    ).toContain("idx_saved_items_account_type");
    expect(
      planOf(`SELECT position FROM playlist_items WHERE playlist_id = 'p1' AND video_id = 'v1' ORDER BY position ASC LIMIT 1`),
    ).toContain("idx_playlist_items_video");
    expect(
      planOf(`SELECT video_id FROM playback_positions WHERE account_id = 'guest' ORDER BY updated_at_ms DESC LIMIT 50`),
    ).toContain("idx_playback_positions_account_updated");

    verify.close();
  });
});
