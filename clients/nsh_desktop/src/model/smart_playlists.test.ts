import { describe, expect, it } from "bun:test";

import type { Track } from "./player_model";
import {
  buildAllSmartPlaylists,
  buildSmartPlaylist,
  DEFAULT_SMART_PLAYLIST_LIMIT,
  getSmartPlaylistDefinition,
  LONG_MIX_MIN_DURATION_SEC,
  SMART_PLAYLIST_DEFINITIONS,
  type SmartPlaylistHistoryEntry,
  type SmartPlaylistId,
} from "./smart_playlists";

const MS_PER_HOUR = 3_600_000;
const MS_PER_DAY = 86_400_000;
const NOW_MS = Date.UTC(2026, 5, 15, 12, 0, 0); // 2026-06-15T12:00:00Z

function makeTrack(id: string, overrides: Partial<Track> = {}): Track {
  return {
    videoId: id,
    title: `Track ${id}`,
    artist: `Artist ${id}`,
    durationSec: 210,
    ...overrides,
  };
}

describe("smart_playlists", () => {
  it("exposes all six canonical playlist definitions", () => {
    expect(SMART_PLAYLIST_DEFINITIONS.map((d) => d.id)).toEqual([
      "heavy_rotation",
      "late_night_chill",
      "recent_gems",
      "long_mixes",
      "offline_ready",
      "unheard_favorites",
    ]);

    for (const def of SMART_PLAYLIST_DEFINITIONS) {
      expect(getSmartPlaylistDefinition(def.id)).toEqual(def);
      expect(def.defaultLimit).toBe(DEFAULT_SMART_PLAYLIST_LIMIT);
    }

    expect(() => getSmartPlaylistDefinition("nonexistent" as SmartPlaylistId)).toThrow();
  });

  it("handles empty and malformed inputs cleanly for every rule", () => {
    const emptyAll = buildAllSmartPlaylists();
    expect(emptyAll).toHaveLength(6);
    for (const playlist of emptyAll) {
      expect(playlist.tracks).toEqual([]);
      expect(playlist.totalMatched).toBe(0);
      expect(playlist.limit).toBe(DEFAULT_SMART_PLAYLIST_LIMIT);
    }

    const malformed = buildAllSmartPlaylists({
      likes: [null as unknown as Track, makeTrack("  ")],
      library: [undefined as unknown as Track, {} as unknown as Track],
      history: [
        null as unknown as Track,
        { track: null } as unknown as SmartPlaylistHistoryEntry,
        { track: makeTrack("   "), playedAtMs: Number.NaN, playCount: -5 },
      ],
      offlineVideoIds: ["", "   "],
      nowMs: Number.NaN,
      limit: -10,
    });
    for (const playlist of malformed) {
      expect(playlist.tracks).toEqual([]);
      expect(playlist.totalMatched).toBe(0);
      expect(playlist.limit).toBe(0);
    }
  });

  it("Heavy Rotation ranks tracks with 2+ plays deterministically and breaks ties by like, recency, then videoId", () => {
    const tA = makeTrack("a");
    const tB = makeTrack("b");
    const tC = makeTrack("c");
    const tD = makeTrack("d");
    const tOne = makeTrack("single");

    const result = buildSmartPlaylist("heavy_rotation", {
      likes: [tB],
      history: [
        { track: tA, playCount: 4, playedAtMs: NOW_MS - 1 * MS_PER_HOUR },
        { track: tB, playCount: 4, playedAtMs: NOW_MS - 2 * MS_PER_HOUR },
        { track: tC, playCount: 6, playedAtMs: NOW_MS - 3 * MS_PER_HOUR },
        { track: tD, playCount: 2, playedAtMs: NOW_MS - 1 * MS_PER_DAY },
        { track: tD, playCount: 2, playedAtMs: NOW_MS - 30 * 60_000 },
        { track: tOne, playCount: 1, playedAtMs: NOW_MS },
      ],
    });

    expect(result.totalMatched).toBe(4);
    expect(result.tracks.map((t) => t.track.videoId)).toEqual(["c", "b", "d", "a"]);
    expect(result.tracks[0].score).toBe(6);
    expect(result.tracks[0].reason).toBe("6 plays");
  });

  it("Late Night Chill captures plays in [22:00, 05:00) honoring timezoneOffsetMinutes", () => {
    const tLateUtc = makeTrack("late-utc");
    const tEarlyUtc = makeTrack("early-utc");
    const tDayUtc = makeTrack("day-utc");
    const tIstLate = makeTrack("ist-late");

    const lateNight23Utc = Date.UTC(2026, 5, 14, 23, 30, 0);
    const earlyMorning04Utc = Date.UTC(2026, 5, 15, 4, 59, 0);
    const daytime05Utc = Date.UTC(2026, 5, 15, 5, 0, 0);
    const ist2330InUtc = Date.UTC(2026, 5, 15, 18, 0, 0); // 18:00 UTC = 23:30 IST (+330)

    const utcResult = buildSmartPlaylist("late_night_chill", {
      timezoneOffsetMinutes: 0,
      history: [
        { track: tLateUtc, playCount: 2, playedAtMs: lateNight23Utc },
        { track: tEarlyUtc, playCount: 1, playedAtMs: earlyMorning04Utc },
        { track: tDayUtc, playCount: 5, playedAtMs: daytime05Utc },
        { track: tIstLate, playCount: 3, playedAtMs: ist2330InUtc },
      ],
    });

    expect(utcResult.tracks.map((t) => t.track.videoId)).toEqual(["late-utc", "early-utc"]);
    expect(utcResult.tracks[0].reason).toBe("2 late-night plays");
    expect(utcResult.tracks[1].reason).toBe("1 late-night play");

    const istResult = buildSmartPlaylist("late_night_chill", {
      timezoneOffsetMinutes: 330,
      history: [
        { track: tLateUtc, playCount: 2, playedAtMs: lateNight23Utc }, // 05:00 IST (outside)
        { track: tIstLate, playCount: 3, playedAtMs: ist2330InUtc }, // 23:30 IST (inside)
      ],
    });

    expect(istResult.tracks.map((t) => t.track.videoId)).toEqual(["ist-late"]);
  });

  it("Recent Gems filters to the 14-day window and prefers liked recent tracks", () => {
    const tLikedRecent = makeTrack("liked-recent");
    const tRecent = makeTrack("recent");
    const tOld = makeTrack("old");
    const tFuture = makeTrack("future");

    const result = buildSmartPlaylist("recent_gems", {
      nowMs: NOW_MS,
      likes: [tLikedRecent],
      history: [
        { track: tLikedRecent, playCount: 1, playedAtMs: NOW_MS - 3 * MS_PER_DAY },
        { track: tRecent, playCount: 5, playedAtMs: NOW_MS - 1 * MS_PER_DAY },
        { track: tOld, playCount: 10, playedAtMs: NOW_MS - 15 * MS_PER_DAY },
        { track: tFuture, playCount: 10, playedAtMs: NOW_MS + MS_PER_DAY },
      ],
    });

    expect(result.tracks.map((t) => t.track.videoId)).toEqual(["liked-recent", "recent"]);
    expect(result.tracks[0].reason).toBe("Liked & recently played");
    expect(result.tracks[1].reason).toBe("Recently played");
  });

  it("Long Mixes selects tracks >= 420s across likes, library, and history sorted longest first", () => {
    const tShort = makeTrack("short", { durationSec: LONG_MIX_MIN_DURATION_SEC - 1 });
    const tExact = makeTrack("exact", { durationSec: LONG_MIX_MIN_DURATION_SEC });
    const tLong = makeTrack("long", { durationSec: 1235 });
    const tHour = makeTrack("hour", { durationSec: 3900 });

    const result = buildSmartPlaylist("long_mixes", {
      likes: [tShort, tExact],
      library: [tLong],
      history: [{ track: tHour, playCount: 1 }],
    });

    expect(result.tracks.map((t) => t.track.videoId)).toEqual(["hour", "long", "exact"]);
    expect(result.tracks[0].reason).toBe("1h 5m");
    expect(result.tracks[1].reason).toBe("20m 35s");
    expect(result.tracks[2].reason).toBe("7m");
  });

  it("Offline Ready supports both Set and array inputs and ranks downloaded favorites first", () => {
    const tLiked = makeTrack("off-liked");
    const tPlayed = makeTrack("off-played");
    const tLib = makeTrack("off-lib");
    const tOnline = makeTrack("online");

    const fromSet = buildSmartPlaylist("offline_ready", {
      likes: [tLiked],
      library: [tLib, tOnline],
      history: [{ track: tPlayed, playCount: 3, playedAtMs: NOW_MS }],
      offlineVideoIds: new Set(["off-liked", "off-played", "off-lib", "missing"]),
    });

    const fromArray = buildSmartPlaylist("offline_ready", {
      likes: [tLiked],
      library: [tLib, tOnline],
      history: [{ track: tPlayed, playCount: 3, playedAtMs: NOW_MS }],
      offlineVideoIds: ["off-lib", "off-played", "off-liked"],
    });

    expect(fromSet.tracks.map((t) => t.track.videoId)).toEqual([
      "off-liked",
      "off-played",
      "off-lib",
    ]);
    expect(fromArray.tracks.map((t) => t.track.videoId)).toEqual(
      fromSet.tracks.map((t) => t.track.videoId),
    );
    expect(fromSet.tracks[0].isOffline).toBe(true);
    expect(fromSet.tracks[0].reason).toBe("Downloaded favorite");
    expect(fromSet.tracks[2].reason).toBe("Available offline");
  });

  it("Unheard Favorites includes never-played likes first, then likes stale for 30+ days", () => {
    const tUnheard = makeTrack("unheard");
    const tStale60 = makeTrack("stale-60");
    const tStale30 = makeTrack("stale-30");
    const tFresh = makeTrack("fresh");
    const tUnlikedUnheard = makeTrack("unliked");

    const result = buildSmartPlaylist("unheard_favorites", {
      nowMs: NOW_MS,
      likes: [tUnheard, tStale60, tStale30, tFresh],
      library: [tUnlikedUnheard],
      history: [
        { track: tStale60, playCount: 2, playedAtMs: NOW_MS - 60 * MS_PER_DAY },
        { track: tStale30, playCount: 1, playedAtMs: NOW_MS - 30 * MS_PER_DAY },
        { track: tFresh, playCount: 1, playedAtMs: NOW_MS - 29 * MS_PER_DAY },
      ],
    });

    expect(result.tracks.map((t) => t.track.videoId)).toEqual([
      "unheard",
      "stale-60",
      "stale-30",
    ]);
    expect(result.tracks[0].reason).toBe("Liked, not played yet");
    expect(result.tracks[1].reason).toBe("Liked, 60d since last play");
    expect(result.tracks[2].reason).toBe("Liked, 30d since last play");
  });

  it("caps results cleanly while reporting totalMatched and leaves inputs unmutated", () => {
    const library = Array.from({ length: 10 }, (_, idx) =>
      makeTrack(`mix-${String(idx).padStart(2, "0")}`, { durationSec: 500 + idx * 10 }),
    );
    const snapshot = structuredClone(library);

    const capped = buildSmartPlaylist("long_mixes", { library, limit: 3 });
    expect(capped.totalMatched).toBe(10);
    expect(capped.limit).toBe(3);
    expect(capped.tracks.map((t) => t.track.videoId)).toEqual(["mix-09", "mix-08", "mix-07"]);
    expect(library).toEqual(snapshot);

    const zero = buildSmartPlaylist("long_mixes", { library, limit: 0 });
    expect(zero.totalMatched).toBe(10);
    expect(zero.tracks).toEqual([]);
  });

  it("merges richer metadata across sources without mutating caller tracks", () => {
    const bareLike: Track = { videoId: "m1", title: "Merge Me", artist: "Artist M" };
    const fullLibrary: Track = {
      videoId: "m1",
      title: "Merge Me",
      artist: "Artist M",
      durationSec: 600,
      artworkUrl: "https://example.invalid/art.jpg",
      album: "Long Album",
      artistId: "UC123",
    };

    const result = buildSmartPlaylist("long_mixes", {
      likes: [bareLike],
      library: [fullLibrary],
    });

    expect(result.tracks).toHaveLength(1);
    expect(result.tracks[0].track.durationSec).toBe(600);
    expect(result.tracks[0].track.artworkUrl).toBe("https://example.invalid/art.jpg");
    expect(bareLike.durationSec).toBeUndefined();
  });
});

describe("smart_playlists adversarial D2 regressions", () => {
  it("aggregates duplicate ids, CRLF/XSS titles, and NaN/Infinity numbers safely", () => {
    const evil = makeTrack("evil", {
      title: "<script>alert(1)</script>\r\nInjected",
      artist: "A",
      durationSec: Number.POSITIVE_INFINITY,
    });
    const result = buildSmartPlaylist("heavy_rotation", {
      history: [
        { track: evil, playCount: 2, playedAtMs: NOW_MS },
        { track: evil, playCount: 3, playedAtMs: NOW_MS - 1 },
        { track: makeTrack("nan", { durationSec: Number.NaN }), playCount: Number.NaN, playedAtMs: Number.NaN },
      ],
      nowMs: Number.NaN,
      timezoneOffsetMinutes: Number.POSITIVE_INFINITY,
      limit: Number.POSITIVE_INFINITY,
    });
    expect(result.tracks).toHaveLength(1);
    expect(result.tracks[0]?.playCount).toBe(5);
    expect(result.limit).toBe(DEFAULT_SMART_PLAYLIST_LIMIT);
    expect(Number.isFinite(result.tracks[0]?.score ?? Number.NaN)).toBe(true);
  });

  it("survives 50k library stress without mutation", () => {
    const library = Array.from({ length: 50000 }, (_, i) =>
      makeTrack("v" + i, { durationSec: 100 + (i % 500) }),
    );
    const snapshot = library.length;
    const all = buildAllSmartPlaylists({ library, nowMs: NOW_MS, limit: 25 });
    expect(all).toHaveLength(6);
    expect(all.find((p) => p.id === "long_mixes")?.totalMatched).toBeGreaterThan(0);
    expect(library.length).toBe(snapshot);
  });
});
