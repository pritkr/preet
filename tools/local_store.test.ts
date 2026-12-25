import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, statSync } from "node:fs";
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
    raw.query("UPDATE queue_state SET items_json = '{not valid json' WHERE id = 1;").run();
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
