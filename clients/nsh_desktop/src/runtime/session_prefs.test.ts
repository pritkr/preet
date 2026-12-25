import { describe, expect, it } from "bun:test";
import type { MediaStorePort } from "./backend_port";
import {
  createSessionPrefs,
  parseSettings,
  restoreQueueSelection,
  validateWindowDimensions,
} from "./session_prefs";
import type { StoredQueueState, StoredSettings, StoredTrack } from "./store_client";

function createFakeStore(initial?: {
  likes?: StoredTrack[];
  history?: StoredTrack[];
  queue?: StoredQueueState | null;
  settings?: StoredSettings | null;
}) {
  const savedQueues: StoredQueueState[] = [];
  const savedSettings: Array<{ key: string; value: unknown }> = [];
  let queueState: StoredQueueState | null = initial?.queue ?? null;
  const settingsMap: StoredSettings = { ...(initial?.settings ?? {}) };

  const port: MediaStorePort = {
    async fetchLikes() {
      return initial?.likes ?? [];
    },
    async toggleLike() {
      return { ok: true, liked: true };
    },
    async fetchPlaylists() {
      return [];
    },
    async fetchPlaylistDetail() {
      return null;
    },
    async createPlaylist() {
      return null;
    },
    async deletePlaylist() {
      return true;
    },
    async addTrackToPlaylist() {
      return true;
    },
    async removeTrackFromPlaylist() {
      return true;
    },
    async fetchHistory() {
      return initial?.history ?? [];
    },
    async recordHistoryPlay() {},
    async fetchQueue() {
      return queueState;
    },
    async saveQueue(state: StoredQueueState) {
      queueState = state;
      savedQueues.push(state);
    },
    async fetchSettings() {
      return Object.keys(settingsMap).length > 0 ? { ...settingsMap } : null;
    },
    async saveSetting(key: string, value: unknown) {
      settingsMap[key] = value;
      savedSettings.push({ key, value });
      return true;
    },
  };

  return { port, savedQueues, savedSettings, getQueue: () => queueState };
}

const trackA1: StoredTrack = { videoId: "A", title: "Alpha", artist: "Artist 1", entryId: "e1" };
const trackB: StoredTrack = { videoId: "B", title: "Beta", artist: "Artist 2", entryId: "e2" };
const trackA2: StoredTrack = { videoId: "A", title: "Alpha", artist: "Artist 1", entryId: "e3" };
const trackC: StoredTrack = { videoId: "C", title: "Gamma", artist: "Artist 3", entryId: "e4" };

describe("restoreQueueSelection (duplicate occurrence identity)", () => {
  const queue = [trackA1, trackB, trackA2, trackC];

  it("restores second occurrence of A via exact activeEntryId", () => {
    const idx = restoreQueueSelection(
      { activeEntryId: "e3", activeIndex: 0, activeVideoId: "A" },
      queue
    );
    expect(idx).toBe(2);
  });

  it("falls back to valid activeIndex matching activeVideoId when activeEntryId is missing", () => {
    const idx = restoreQueueSelection({ activeIndex: 2, activeVideoId: "A" }, queue);
    expect(idx).toBe(2);
  });

  it("ignores activeIndex whose videoId does not match activeVideoId", () => {
    const idx = restoreQueueSelection({ activeIndex: 1, activeVideoId: "A" }, queue);
    expect(idx).toBe(0);
  });

  it("falls back to first matching activeVideoId for legacy records", () => {
    const idx = restoreQueueSelection({ activeVideoId: "A" }, queue);
    expect(idx).toBe(0);
  });

  it("uses valid activeIndex when activeVideoId is absent", () => {
    const idx = restoreQueueSelection({ activeIndex: 3, activeVideoId: null }, queue);
    expect(idx).toBe(3);
  });

  it("returns 0 when non-empty with no match and -1 when empty", () => {
    expect(restoreQueueSelection({ activeVideoId: "MISSING" }, queue)).toBe(0);
    expect(restoreQueueSelection({ activeVideoId: "A" }, [])).toBe(-1);
  });
});

describe("validateWindowDimensions & parseSettings", () => {
  it("accepts valid window dimensions and rejects NaN, tiny, or huge sizes", () => {
    expect(validateWindowDimensions({ width: 1280, height: 800, x: 40, y: 60, maximized: false })).toEqual({
      width: 1280,
      height: 800,
      x: 40,
      y: 60,
      maximized: false,
    });

    expect(validateWindowDimensions({ width: Number.NaN, height: 800 })).toBeNull();
    expect(validateWindowDimensions({ width: 100, height: 800 })).toBeNull();
    expect(validateWindowDimensions({ width: 1280, height: 100 })).toBeNull();
    expect(validateWindowDimensions({ width: 99999, height: 800 })).toBeNull();
    expect(validateWindowDimensions({ width: 1280, height: 99999 })).toBeNull();
    expect(validateWindowDimensions(null)).toBeNull();
  });

  it("parses theme, mode, volume, muted, shuffle, repeat, sponsorBlock, and windowState", () => {
    const parsed = parseSettings({
      theme: "sleeve",
      themeMode: "light",
      volume: 175.4,
      muted: true,
      repeatMode: "one",
      shuffle: true,
      sponsorBlockEnabled: false,
      windowState: { width: 1440, height: 900 },
    });
    expect(parsed).toEqual({
      theme: "sleeve",
      themeMode: "light",
      volume: 175,
      muted: true,
      repeatMode: "one",
      shuffle: true,
      sponsorBlockEnabled: false,
      windowState: { width: 1440, height: 900 },
    });

    const clamped = parseSettings({ theme: "invalid", volume: 999, windowState: { width: 50, height: 50 } });
    expect(clamped).toEqual({ volume: 200 });
  });
});

describe("createSessionPrefs", () => {
  it("hydrates A -> B -> A -> C with second A selected and round-trips through persistQueueSoon + flush", async () => {
    const fake = createFakeStore({
      likes: [trackB],
      history: [trackC],
      queue: {
        activeVideoId: "A",
        activeEntryId: "e3",
        activeIndex: 2,
        positionMs: 42_000,
        items: [trackA1, trackB, trackA2, trackC],
      },
      settings: {
        theme: "nocturne",
        themeMode: "dark",
        volume: 120,
        muted: false,
        repeatMode: "all",
        shuffle: true,
        sponsorBlockEnabled: true,
        windowState: { width: 1200, height: 760 },
      },
    });

    const prefs = createSessionPrefs(fake.port, { debounceMs: 50 });
    const hydrated = await prefs.loadPersistedState();

    expect(hydrated.likes).toEqual([trackB]);
    expect(hydrated.history).toEqual([trackC]);
    expect(hydrated.activeQueueIndex).toBe(2);
    expect(hydrated.queue?.items[hydrated.activeQueueIndex]?.entryId).toBe("e3");
    expect(hydrated.queue?.positionMs).toBe(42_000);
    expect(hydrated.settings).toEqual({
      theme: "nocturne",
      themeMode: "dark",
      volume: 120,
      muted: false,
      repeatMode: "all",
      shuffle: true,
      sponsorBlockEnabled: true,
      windowState: { width: 1200, height: 760 },
    });

    // Debounced persist coalesces rapid updates and flush() writes immediately.
    prefs.persistQueueSoon({
      activeVideoId: "A",
      activeEntryId: "e1",
      activeIndex: 0,
      positionMs: 1000,
      items: [trackA1, trackB, trackA2, trackC],
    });
    prefs.persistQueueSoon({
      activeVideoId: "A",
      activeEntryId: "e3",
      activeIndex: 2,
      positionMs: 65_432.6,
      items: [trackA1, trackB, trackA2, trackC],
    });

    expect(fake.savedQueues).toHaveLength(0);
    await prefs.flush();
    expect(fake.savedQueues).toHaveLength(1);
    expect(fake.savedQueues[0]).toEqual({
      activeVideoId: "A",
      activeEntryId: "e3",
      activeIndex: 2,
      positionMs: 65_433,
      items: [trackA1, trackB, trackA2, trackC],
    });

    prefs.dispose();
  });

  it("fires debounced queue save after delay and supports settings helpers", async () => {
    const fake = createFakeStore();
    const prefs = createSessionPrefs(fake.port, { debounceMs: 25 });

    prefs.persistQueueSoon({
      activeVideoId: "B",
      activeEntryId: "e2",
      activeIndex: 1,
      positionMs: 9000,
      items: [trackA1, trackB],
    });
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(fake.savedQueues).toHaveLength(1);
    expect(fake.savedQueues[0]?.activeEntryId).toBe("e2");

    expect(await prefs.saveTheme("paper", "light")).toBe(true);
    expect(await prefs.saveVolume(250)).toBe(true);
    expect(await prefs.saveMuted(true)).toBe(true);
    expect(await prefs.saveShuffle(true)).toBe(true);
    expect(await prefs.saveRepeatMode("one")).toBe(true);
    expect(await prefs.saveSponsorBlockEnabled(false)).toBe(true);
    expect(await prefs.saveWindowDimensions({ width: 100, height: 100 })).toBe(false);
    expect(await prefs.saveWindowDimensions({ width: 1366, height: 768 })).toBe(true);

    expect(fake.savedSettings).toEqual([
      { key: "theme", value: "paper" },
      { key: "themeMode", value: "light" },
      { key: "volume", value: 200 },
      { key: "muted", value: true },
      { key: "shuffle", value: true },
      { key: "repeatMode", value: "one" },
      { key: "sponsorBlockEnabled", value: false },
      { key: "windowState", value: { width: 1366, height: 768 } },
    ]);

    prefs.dispose();
  });
});
