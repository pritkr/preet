import { describe, expect, it } from "bun:test";
import type { HistoryEntry } from "../native/library/library_model";
import type { Track } from "./player_model";
import {
  computeListeningInsights,
  formatInsightMinutes,
  type ListeningInsightsSummary,
} from "./listening_insights";

const NOW_MS = Date.UTC(2026, 5, 15, 12, 0, 0);
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

function makeTrack(overrides: Partial<Track> = {}): Track {
  return {
    videoId: "vid-1",
    title: "Song One",
    artist: "Artist One",
    durationSec: 180,
    ...overrides,
  };
}

function makeEntry(
  overrides: Partial<Track> = {},
  playedAtMs: number = NOW_MS - HOUR_MS,
  playCount: number = 1,
): HistoryEntry {
  return { track: makeTrack(overrides), playedAtMs, playCount };
}

function expectCleanZeroSummary(summary: ListeningInsightsSummary, window: "7d" | "30d" | "all") {
  expect(summary.window).toBe(window);
  expect(summary.nowMs).toBe(NOW_MS);
  expect(summary.totalPlays).toBe(0);
  expect(summary.totalSeconds).toBe(0);
  expect(summary.totalMinutes).toBe(0);
  expect(summary.uniqueTracks).toBe(0);
  expect(summary.uniqueArtists).toBe(0);
  expect(summary.discoveryRatio).toBe(0);
  expect(summary.discoveryPct).toBe(0);
  expect(summary.topArtists).toEqual([]);
  expect(summary.topTracks).toEqual([]);
  expect(summary.currentStreakDays).toBe(0);
  expect(summary.longestStreakDays).toBe(0);
  expect(summary.activeDays).toBe(0);
  expect(summary.clock).toHaveLength(24);
  expect(summary.clock.every((b, i) => b.hour === i && b.playCount === 0 && b.totalSeconds === 0 && b.intensity === 0)).toBe(true);
}

describe("computeListeningInsights safety", () => {
  it("returns a clean zeroed summary for empty history", () => {
    expectCleanZeroSummary(computeListeningInsights([], "30d", NOW_MS), "30d");
    expectCleanZeroSummary(computeListeningInsights([], "7d", NOW_MS), "7d");
    expectCleanZeroSummary(computeListeningInsights([], "all", NOW_MS), "all");
  });

  it("never traps on malformed entries and skips them", () => {
    const malformed = [
      null,
      undefined,
      42,
      "nope",
      {},
      { track: null, playedAtMs: NOW_MS, playCount: 1 },
      { track: { title: "No Id", artist: "X" }, playedAtMs: NOW_MS, playCount: 1 },
      { track: { videoId: "", artist: "X" }, playedAtMs: NOW_MS, playCount: 1 },
      { track: { videoId: "bad-time" }, playedAtMs: Number.NaN, playCount: 1 },
      { track: { videoId: "neg-time" }, playedAtMs: -10, playCount: 1 },
      { track: { videoId: "inf-time" }, playedAtMs: Number.POSITIVE_INFINITY, playCount: 1 },
    ] as unknown as HistoryEntry[];
    expectCleanZeroSummary(computeListeningInsights(malformed, "all", NOW_MS), "all");
    expectCleanZeroSummary(computeListeningInsights(null as unknown as HistoryEntry[], "7d", NOW_MS), "7d");
  });

  it("clamps invalid playCount to 1 and falls back to default duration", () => {
    const bad = [
      { track: { videoId: "a", title: "A", artist: "A" }, playedAtMs: NOW_MS - HOUR_MS, playCount: Number.NaN },
      { track: { videoId: "b", title: "B", artist: "B", durationSec: -5 }, playedAtMs: NOW_MS - HOUR_MS, playCount: 0 },
      { track: { videoId: "c", title: "C", artist: "C", durationSec: Number.POSITIVE_INFINITY }, playedAtMs: NOW_MS - HOUR_MS, playCount: 2.8 },
    ] as unknown as HistoryEntry[];
    const summary = computeListeningInsights(bad, "all", NOW_MS, { defaultTrackDurationSec: 100 });
    expect(summary.totalPlays).toBe(1 + 1 + 2);
    expect(summary.totalSeconds).toBe(100 + 100 + 200);
    expect(summary.totalMinutes).toBe(Math.round(400 / 60));
    for (const track of summary.topTracks) {
      expect(track.playCount).toBeGreaterThanOrEqual(1);
      expect(Number.isInteger(track.playCount)).toBe(true);
    }
  });
});

describe("computeListeningInsights windowing", () => {
  const history: HistoryEntry[] = [
    makeEntry({ videoId: "d8", artist: "Day8" }, NOW_MS - 8 * DAY_MS, 1),
    makeEntry({ videoId: "d6", artist: "Day6" }, NOW_MS - 6 * DAY_MS, 1),
    makeEntry({ videoId: "d20", artist: "Day20" }, NOW_MS - 20 * DAY_MS, 1),
    makeEntry({ videoId: "future", artist: "Future" }, NOW_MS + HOUR_MS, 1),
  ];

  it("filters strictly to the 7d window and excludes future entries", () => {
    const summary = computeListeningInsights(history, "7d", NOW_MS);
    expect(summary.topTracks.map((t) => t.videoId)).toEqual(["d6"]);
    expect(summary.totalPlays).toBe(1);
    expect(summary.uniqueTracks).toBe(1);
  });

  it("filters to the 30d window and excludes future entries", () => {
    const summary = computeListeningInsights(history, "30d", NOW_MS);
    expect(summary.topTracks.map((t) => t.videoId).sort()).toEqual(["d20", "d6", "d8"]);
    expect(summary.totalPlays).toBe(3);
    expect(summary.uniqueTracks).toBe(3);
    expect(summary.uniqueArtists).toBe(3);
  });

  it("includes all valid non-future entries for the all window", () => {
    const summary = computeListeningInsights(history, "all", NOW_MS);
    expect(summary.topTracks.map((t) => t.videoId).sort()).toEqual(["d20", "d6", "d8"]);
    expect(summary.totalPlays).toBe(3);
    expect(summary.discoveryRatio).toBe(1);
    expect(summary.discoveryPct).toBe(100);
  });
});

describe("computeListeningInsights discovery", () => {
  it("computed fraction of artists never seen before the window cut", () => {
    const history: HistoryEntry[] = [
      // prior to the 7d cutoff (8 days ago)
      makeEntry({ videoId: "prior", artist: "Old Timer", artistId: "old" }, NOW_MS - 8 * DAY_MS, 4),
      // inside the window: old artist plus two brand-new artists
      makeEntry({ videoId: "w1", artist: "Old Timer", artistId: "old" }, NOW_MS - 2 * DAY_MS, 1),
      makeEntry({ videoId: "w2", artist: "Fresh A", artistId: "fa" }, NOW_MS - HOUR_MS, 1),
      makeEntry({ videoId: "w3", artist: "Fresh B", artistId: "fb" }, NOW_MS - 2 * HOUR_MS, 1),
    ];
    const summary = computeListeningInsights(history, "7d", NOW_MS);
    expect(summary.uniqueArtists).toBe(3);
    expect(summary.discoveryRatio).toBeCloseTo(2 / 3, 10);
    expect(summary.discoveryPct).toBe(67);
  });

  it("treats only-window artists as fully new and all-window as 100%", () => {
    const history: HistoryEntry[] = [
      makeEntry({ videoId: "w1", artist: "Fresh A", artistId: "fa" }, NOW_MS - HOUR_MS, 1),
    ];
    const weekly = computeListeningInsights(history, "7d", NOW_MS);
    expect(weekly.discoveryRatio).toBe(1);
    expect(weekly.discoveryPct).toBe(100);

    const all = computeListeningInsights(history, "all", NOW_MS);
    expect(all.discoveryRatio).toBe(1);
  });
});

describe("computeListeningInsights clock", () => {
  it("buckets hours with timezone offset and normalizes intensity to 0..1", () => {
    const utcLate = Date.UTC(2026, 5, 14, 23, 30, 0); // 23:30 UTC
    const history: HistoryEntry[] = [
      makeEntry({ videoId: "late" }, utcLate, 1),
      makeEntry({ videoId: "late2" }, utcLate + 60_000, 1),
      makeEntry({ videoId: "late3" }, utcLate + 120_000, 1),
      makeEntry({ videoId: "mid" }, Date.UTC(2026, 5, 15, 5, 0, 0), 1),
    ];

    const utcSummary = computeListeningInsights(history, "all", NOW_MS, { timezoneOffsetMinutes: 0 });
    expect(utcSummary.clock[23].playCount).toBe(3);
    expect(utcSummary.clock[23].totalSeconds).toBe(3 * 180);
    expect(utcSummary.clock[5].playCount).toBe(1);
    expect(utcSummary.clock[23].intensity).toBe(1);
    expect(utcSummary.clock[5].intensity).toBeCloseTo(1 / 3, 10);
    expect(utcSummary.clock.every((b) => b.intensity >= 0 && b.intensity <= 1)).toBe(true);
  });

  it("shifted timezone bucketing is deterministic and offset-safe", () => {
    const at2330 = Date.UTC(2026, 5, 14, 23, 30, 0);
    const history: HistoryEntry[] = [makeEntry({ videoId: "late" }, at2330, 1)];

    const plus60 = computeListeningInsights(history, "all", NOW_MS, { timezoneOffsetMinutes: 60 });
    expect(plus60.clock[0].playCount).toBe(1);
    expect(plus60.clock[0].intensity).toBe(1);
    expect(plus60.clock[23].playCount).toBe(0);

    const minus120 = computeListeningInsights(history, "all", NOW_MS, { timezoneOffsetMinutes: -120 });
    expect(minus120.clock[21].playCount).toBe(1);
    expect(minus120.clock[21].intensity).toBe(1);
  });
});

describe("computeListeningInsights streaks", () => {
  it("counts a streak active today", () => {
    const history: HistoryEntry[] = [
      makeEntry({ videoId: "t" }, NOW_MS - HOUR_MS, 1),
      makeEntry({ videoId: "y" }, NOW_MS - DAY_MS - HOUR_MS, 1),
    ];
    const summary = computeListeningInsights(history, "all", NOW_MS);
    expect(summary.currentStreakDays).toBe(2);
    expect(summary.longestStreakDays).toBe(2);
    expect(summary.activeDays).toBe(2);
  });

  it("counts a streak ending yesterday", () => {
    const history: HistoryEntry[] = [
      makeEntry({ videoId: "y" }, NOW_MS - DAY_MS - HOUR_MS, 1),
      makeEntry({ videoId: "y2" }, NOW_MS - 2 * DAY_MS - HOUR_MS, 1),
    ];
    const summary = computeListeningInsights(history, "all", NOW_MS);
    expect(summary.currentStreakDays).toBe(2);
    expect(summary.longestStreakDays).toBe(2);
    expect(summary.activeDays).toBe(2);
  });

  it("breaks current streak when the most recent play is older than yesterday", () => {
    const history: HistoryEntry[] = [
      makeEntry({ videoId: "d3" }, NOW_MS - 3 * DAY_MS - HOUR_MS, 1),
      makeEntry({ videoId: "d4" }, NOW_MS - 4 * DAY_MS - HOUR_MS, 1),
    ];
    const summary = computeListeningInsights(history, "all", NOW_MS);
    expect(summary.currentStreakDays).toBe(0);
    expect(summary.longestStreakDays).toBe(2);
    expect(summary.activeDays).toBe(2);
  });

  it("reports longest streak across a gap and current streak separately", () => {
    const history: HistoryEntry[] = [
      makeEntry({ videoId: "t" }, NOW_MS - HOUR_MS, 1),
      makeEntry({ videoId: "t1" }, NOW_MS - DAY_MS - HOUR_MS, 1),
      makeEntry({ videoId: "g3" }, NOW_MS - 3 * DAY_MS - HOUR_MS, 1),
      makeEntry({ videoId: "g4" }, NOW_MS - 4 * DAY_MS - HOUR_MS, 1),
      makeEntry({ videoId: "g5" }, NOW_MS - 5 * DAY_MS - HOUR_MS, 1),
    ];
    const summary = computeListeningInsights(history, "all", NOW_MS);
    expect(summary.currentStreakDays).toBe(2);
    expect(summary.longestStreakDays).toBe(3);
    expect(summary.activeDays).toBe(5);
  });

  it("collapses multiple plays on the same day into one active day", () => {
    const history: HistoryEntry[] = [
      makeEntry({ videoId: "a" }, NOW_MS - HOUR_MS, 1),
      makeEntry({ videoId: "b" }, NOW_MS - 2 * HOUR_MS, 1),
      makeEntry({ videoId: "c" }, NOW_MS - 3 * HOUR_MS, 1),
    ];
    const summary = computeListeningInsights(history, "all", NOW_MS);
    expect(summary.currentStreakDays).toBe(1);
    expect(summary.longestStreakDays).toBe(1);
    expect(summary.activeDays).toBe(1);
  });
});

describe("computeListeningInsights ranking", () => {
  it("caps top artists and top tracks at 5", () => {
    const history: HistoryEntry[] = [];
    for (let i = 0; i < 7; i += 1) {
      history.push(
        makeEntry(
          { videoId: `v${i}`, artist: `Artist ${i}`, artistId: `a${i}`, durationSec: 100 + i },
          NOW_MS - (i + 1) * HOUR_MS,
          i + 1,
        ),
      );
    }
    const summary = computeListeningInsights(history, "all", NOW_MS);
    expect(summary.topArtists).toHaveLength(5);
    expect(summary.topTracks).toHaveLength(5);
    expect(summary.topArtists.map((a) => a.name)).toEqual(["Artist 6", "Artist 5", "Artist 4", "Artist 3", "Artist 2"]);
    expect(summary.topTracks.map((t) => t.videoId)).toEqual(["v6", "v5", "v4", "v3", "v2"]);
    expect(summary.topTracks[0].playCount).toBe(7);
    expect(summary.topTracks[0].totalSeconds).toBe(7 * 106);
    expect(summary.topTracks[0].minutes).toBe(Math.round((7 * 106) / 60));
  });

  it("ranks artists by playCount then totalSeconds", () => {
    const history: HistoryEntry[] = [
      { track: { videoId: "a", title: "A", artist: "Beta", artistId: "beta", durationSec: 100 }, playedAtMs: NOW_MS - HOUR_MS, playCount: 2 },
      { track: { videoId: "b", title: "B", artist: "Alpha", artistId: "alpha", durationSec: 100 }, playedAtMs: NOW_MS - HOUR_MS, playCount: 2 },
      { track: { videoId: "c", title: "C", artist: "Gamma", artistId: "gamma", durationSec: 300 }, playedAtMs: NOW_MS - HOUR_MS, playCount: 1 },
      { track: { videoId: "d", title: "D", artist: "Delta", artistId: "delta", durationSec: 600 }, playedAtMs: NOW_MS - HOUR_MS, playCount: 1 },
    ];
    const summary = computeListeningInsights(history, "all", NOW_MS);
    // Alpha and Beta tie on 2 plays / 200s -> name asc; Delta beats Gamma on 600s > 300s despite tie on 1 play.
    expect(summary.topArtists.map((a) => a.name)).toEqual(["Alpha", "Beta", "Delta", "Gamma"]);
  });

  it("breaks artist ties on equal seconds by name ascending", () => {
    const history: HistoryEntry[] = [
      { track: { videoId: "b", title: "B", artist: "Beta", artistId: "beta", durationSec: 100 }, playedAtMs: NOW_MS - HOUR_MS, playCount: 2 },
      { track: { videoId: "a", title: "A", artist: "Alpha", artistId: "alpha", durationSec: 100 }, playedAtMs: NOW_MS - HOUR_MS, playCount: 2 },
    ];
    const summary = computeListeningInsights(history, "all", NOW_MS);
    expect(summary.topArtists.map((a) => a.name)).toEqual(["Alpha", "Beta"]);
  });

  it("breaks track ties by lastPlayedAtMs desc then videoId asc", () => {
    const history: HistoryEntry[] = [
      { track: { videoId: "z", title: "Z", artist: "A", durationSec: 100 }, playedAtMs: NOW_MS - 5 * HOUR_MS, playCount: 1 },
      { track: { videoId: "y", title: "Y", artist: "A", durationSec: 100 }, playedAtMs: NOW_MS - 4 * HOUR_MS, playCount: 1 },
      { track: { videoId: "x", title: "X", artist: "A", durationSec: 100 }, playedAtMs: NOW_MS - 4 * HOUR_MS, playCount: 1 },
    ];
    const summary = computeListeningInsights(history, "all", NOW_MS);
    expect(summary.topTracks.map((t) => t.videoId)).toEqual(["x", "y", "z"]);
  });

  it("aggregates cumulative play count and lastPlayedAtMs per track and artist", () => {
    const history: HistoryEntry[] = [
      { track: { videoId: "v", title: "V", artist: "A", artistId: "a", durationSec: 200, artworkUrl: "https://img/1" }, playedAtMs: NOW_MS - 5 * HOUR_MS, playCount: 2 },
      { track: { videoId: "v", title: "V", artist: "A", artistId: "a", durationSec: 200 }, playedAtMs: NOW_MS - HOUR_MS, playCount: 3 },
    ];
    const summary = computeListeningInsights(history, "all", NOW_MS);
    expect(summary.uniqueTracks).toBe(1);
    expect(summary.uniqueArtists).toBe(1);
    expect(summary.totalPlays).toBe(5);
    expect(summary.totalSeconds).toBe(1000);
    expect(summary.topTracks[0].playCount).toBe(5);
    expect(summary.topTracks[0].totalSeconds).toBe(1000);
    expect(summary.topTracks[0].lastPlayedAtMs).toBe(NOW_MS - HOUR_MS);
    expect(summary.topArtists[0].playCount).toBe(5);
    expect(summary.topArtists[0].artworkUrl).toBe("https://img/1");
    expect(summary.topArtists[0].artistId).toBe("a");
  });

  it("separates same-name artists by artistId when present", () => {
    const history: HistoryEntry[] = [
      { track: { videoId: "v1", title: "One", artist: "Same", artistId: "s1", durationSec: 60 }, playedAtMs: NOW_MS - 2 * HOUR_MS, playCount: 1 },
      { track: { videoId: "v2", title: "Two", artist: "Same", artistId: "s2", durationSec: 60 }, playedAtMs: NOW_MS - HOUR_MS, playCount: 1 },
    ];
    const summary = computeListeningInsights(history, "all", NOW_MS);
    expect(summary.uniqueArtists).toBe(2);
    expect(summary.topArtists).toHaveLength(2);
  });
});

describe("computeListeningInsights immutability", () => {
  it("never mutates the input history, entries or tracks", () => {
    const history: HistoryEntry[] = [
      makeEntry({ videoId: "b", artist: "B", artistId: "b" }, NOW_MS - HOUR_MS, 2),
      makeEntry({ videoId: "a", artist: "A", artistId: "a", durationSec: 120 }, NOW_MS - 2 * HOUR_MS, 1),
    ];
    const snapshot = JSON.parse(JSON.stringify(history));
    const historyRef = history.slice();
    computeListeningInsights(history, "7d", NOW_MS, { timezoneOffsetMinutes: 330 });
    computeListeningInsights(history, "all", NOW_MS);
    expect(history).toEqual(snapshot);
    expect(history).toHaveLength(historyRef.length);
    expect(history[0]).toBe(historyRef[0]);
  });
});

describe("formatInsightMinutes", () => {
  it("formats minutes, hours and guards invalid input", () => {
    expect(formatInsightMinutes(0)).toBe("0m");
    expect(formatInsightMinutes(-100)).toBe("0m");
    expect(formatInsightMinutes(Number.NaN)).toBe("0m");
    expect(formatInsightMinutes(Number.POSITIVE_INFINITY)).toBe("0m");
    expect(formatInsightMinutes(42 * 60)).toBe("42m");
    expect(formatInsightMinutes(65 * 60)).toBe("1h 5m");
    expect(formatInsightMinutes(60 * 60)).toBe("1h");
    expect(formatInsightMinutes(10)).toBe("0m");
  });
});


describe("computeListeningInsights: performance bounds", () => {
  it("aggregates 5,000 history entries in under 25ms", () => {
    const history: HistoryEntry[] = Array.from({ length: 5000 }, (_, i) =>
      makeEntry(
        { videoId: `perf-${i % 800}`, artist: `Artist ${i % 120}`, artistId: `a${i % 120}`, durationSec: 180 },
        NOW_MS - (i % 90) * DAY_MS - (i % 24) * HOUR_MS,
        1,
      ),
    );

    // Warm up the JIT so the timed run measures steady-state work.
    computeListeningInsights(history, "all", NOW_MS);

    let bestMs = Number.POSITIVE_INFINITY;
    let summary: ListeningInsightsSummary | undefined;
    for (let run = 0; run < 3; run++) {
      const start = performance.now();
      summary = computeListeningInsights(history, "all", NOW_MS);
      const elapsed = performance.now() - start;
      if (elapsed < bestMs) bestMs = elapsed;
    }

    expect(summary!.totalPlays).toBe(5000);
    expect(summary!.uniqueTracks).toBe(800);
    expect(bestMs).toBeLessThan(25);
  });
});

describe("listening_insights zero-telemetry privacy invariant", () => {
  it("performs zero fetch, sendBeacon, or console calls across all windows and formatting", () => {
    const origFetch = globalThis.fetch;
    const origLog = console.log;
    const origInfo = console.info;
    const origWarn = console.warn;
    const origError = console.error;
    const origDebug = console.debug;
    const origSendBeacon =
      typeof globalThis.navigator === "object" && globalThis.navigator !== null
        ? globalThis.navigator.sendBeacon
        : undefined;

    let networkCalls = 0;
    let consoleCalls = 0;
    let beaconCalls = 0;

    globalThis.fetch = (async () => {
      networkCalls += 1;
      throw new Error("Unexpected network call in listening_insights");
    }) as unknown as typeof fetch;
    console.log = () => { consoleCalls += 1; };
    console.info = () => { consoleCalls += 1; };
    console.warn = () => { consoleCalls += 1; };
    console.error = () => { consoleCalls += 1; };
    console.debug = () => { consoleCalls += 1; };
    if (typeof globalThis.navigator === "object" && globalThis.navigator !== null && "sendBeacon" in globalThis.navigator) {
      globalThis.navigator.sendBeacon = () => {
        beaconCalls += 1;
        return true;
      };
    }

    try {
      const history: HistoryEntry[] = [
        makeEntry({ videoId: "v1", artist: "A", artistId: "a1" }, NOW_MS - HOUR_MS, 2),
        makeEntry({ videoId: "v2", artist: "B", artistId: "b1" }, NOW_MS - 10 * DAY_MS, 1),
      ];
      const s7 = computeListeningInsights(history, "7d", NOW_MS);
      const s30 = computeListeningInsights(history, "30d", NOW_MS);
      const sAll = computeListeningInsights(history, "all", NOW_MS);
      expect(formatInsightMinutes(sAll.totalSeconds)).toBe("9m");
      expect(s7.totalPlays).toBe(2);
      expect(s30.totalPlays).toBe(3);
      expect(networkCalls).toBe(0);
      expect(beaconCalls).toBe(0);
      expect(consoleCalls).toBe(0);
    } finally {
      globalThis.fetch = origFetch;
      console.log = origLog;
      console.info = origInfo;
      console.warn = origWarn;
      console.error = origError;
      console.debug = origDebug;
      if (
        origSendBeacon !== undefined &&
        typeof globalThis.navigator === "object" &&
        globalThis.navigator !== null
      ) {
        globalThis.navigator.sendBeacon = origSendBeacon;
      }
    }
  });

  it("emits only local aggregate keys and does not propagate secret entry-level fields or ambient state", () => {
    const history = [
      {
        track: { videoId: "v1", title: "Track", artist: "Artist", durationSec: 120 },
        playedAtMs: NOW_MS - HOUR_MS,
        playCount: 1,
        cookie: "SAPISID=should-not-propagate",
        telemetryId: "track-me",
        userEmail: "user@example.com",
      },
    ] as unknown as HistoryEntry[];

    const first = computeListeningInsights(history, "30d", NOW_MS);
    const second = computeListeningInsights(history, "30d", NOW_MS);
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));

    const expectedKeys = [
      "activeDays",
      "clock",
      "currentStreakDays",
      "discoveryPct",
      "discoveryRatio",
      "longestStreakDays",
      "nowMs",
      "topArtists",
      "topTracks",
      "totalMinutes",
      "totalPlays",
      "totalSeconds",
      "uniqueArtists",
      "uniqueTracks",
      "window",
    ];
    expect(Object.keys(first).sort()).toEqual(expectedKeys);

    const serialized = JSON.stringify(first);
    expect(serialized).not.toContain("SAPISID");
    expect(serialized).not.toContain("should-not-propagate");
    expect(serialized).not.toContain("track-me");
    expect(serialized).not.toContain("user@example.com");
  });
});

describe("listening insights adversarial regressions", () => {
  it("keeps huge play counts, durations and offsets finite and deterministic", () => {
    const summary = computeListeningInsights(
      [{
        track: { videoId: "a", title: "A", artist: "A", durationSec: 1e308 },
        playedAtMs: NOW_MS - HOUR_MS,
        playCount: 1e308,
      }],
      "all",
      NOW_MS,
    );
    expect(Number.isFinite(summary.totalPlays)).toBe(true);
    expect(Number.isFinite(summary.totalSeconds)).toBe(true);
    expect(Number.isFinite(summary.totalMinutes)).toBe(true);
    expect(summary.topTracks.every((t) => Number.isFinite(t.totalSeconds) && Number.isFinite(t.minutes))).toBe(true);
    expect(summary.topArtists.every((a) => Number.isFinite(a.totalSeconds) && Number.isFinite(a.minutes))).toBe(true);
    expect(summary.clock.every((b) => Number.isFinite(b.playCount) && Number.isFinite(b.totalSeconds) && Number.isFinite(b.intensity))).toBe(true);

    const shifted = computeListeningInsights(
      [{ track: { videoId: "a", title: "A", artist: "A", durationSec: 60 }, playedAtMs: NOW_MS - HOUR_MS, playCount: 1 }],
      "all",
      NOW_MS,
      { timezoneOffsetMinutes: 1e308 },
    );
    expect(shifted.clock.filter((b) => b.playCount > 0)).toHaveLength(1);
  });

  it("rejects out-of-range timestamps without hanging streak walks", () => {
    const summary = computeListeningInsights(
      [{ track: { videoId: "a", title: "A", artist: "A" }, playedAtMs: 1e308, playCount: 1 }],
      "all",
      1e308,
      { timezoneOffsetMinutes: 1e308 },
    );
    expect(summary.totalPlays).toBe(0);
    expect(summary.activeDays).toBe(0);

    const maxNow = computeListeningInsights(
      [{ track: { videoId: "a", title: "A", artist: "A" }, playedAtMs: 8_640_000_000_000_000, playCount: 1 }],
      "all",
      8_640_000_000_000_000,
    );
    expect(maxNow.totalPlays).toBe(1);
    expect(Number.isFinite(maxNow.currentStreakDays)).toBe(true);
  });
});
