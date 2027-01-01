import { describe, expect, test } from "bun:test";
import type { Track } from "../../model/player_model";
import type { HistoryEntry } from "../library/library_model";
import {
  INSIGHTS_TIME_RANGES,
  filterEventsByRange,
  computeListeningStreak,
  computeTimeOfDayHistogram,
  computeTopArtists,
  computeTopTracks,
  computeCategoryBreakdown,
  computeListeningInsights,
  formatDurationSummary,
  formatDurationCompact,
  formatHourLabel,
  formatRangeLabel,
  formatDayPeriodLabel,
  totalDurationFromHistory,
  type InsightsTimeRange,
  type ListeningEvent,
} from "./insights_model";

const MS_PER_DAY = 86_400_000;

function localMs(
  year: number,
  monthIndex: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
): number {
  return new Date(year, monthIndex, day, hour, minute, second, 0).getTime();
}

// Fixed "now": December 31, 2026 at 14:00 local time. Never relies on Date.now().
const NOW = localMs(2026, 11, 31, 14, 0, 0);

function makeTrack(overrides: Partial<Track> & { videoId: string }): Track {
  return {
    title: overrides.videoId,
    artist: "Test Artist",
    ...overrides,
  };
}

function withTag(track: Track, tag: { genre?: string; mood?: string }): Track {
  return { ...track, ...tag };
}

type EventExtras = {
  readonly playCount?: number;
  readonly listenedSec?: number;
  readonly genre?: string;
  readonly mood?: string;
};

function ev(
  track: Track,
  playedAtMs: number,
  extras: EventExtras = {},
): ListeningEvent {
  return { track, playedAtMs, ...extras };
}

const trackA: Track = {
  videoId: "v-a",
  title: "Alpha",
  artist: "Aarav",
  artistId: "artist-aarav",
  durationSec: 200,
  artworkUrl: "https://example.invalid/a.png",
};
const trackB: Track = {
  videoId: "v-b",
  title: "Beta",
  artist: "Bhavna",
  durationSec: 120,
};
const trackC: Track = {
  videoId: "v-c",
  title: "Gamma",
  artist: "Aarav",
  artistId: "artist-aarav",
  durationSec: 180,
};

// ---- 0. Range catalogue ----

describe("INSIGHTS_TIME_RANGES", () => {
  test("lists 7d, 30d, 90d, and all with matching day spans", () => {
    expect(INSIGHTS_TIME_RANGES.map((option) => option.id)).toEqual([
      "7d",
      "30d",
      "90d",
      "all",
    ]);
    expect(INSIGHTS_TIME_RANGES.map((option) => option.days)).toEqual([
      7,
      30,
      90,
      null,
    ]);
    for (const option of INSIGHTS_TIME_RANGES) {
      expect(option.label.trim().length).toBeGreaterThan(0);
      expect(option.shortLabel.trim().length).toBeGreaterThan(0);
    }
  });
});

// ---- 1. Empty history ----

describe("empty history", () => {
  test("returns hasData false, zeros, 24 empty hour buckets, and no peak", () => {
    const summary = computeListeningInsights([], { nowMs: NOW });

    expect(summary.range).toBe("30d");
    expect(summary.hasData).toBe(false);
    expect(summary.totalPlays).toBe(0);
    expect(summary.totalSeconds).toBe(0);
    expect(summary.uniqueTracks).toBe(0);
    expect(summary.uniqueArtists).toBe(0);
    expect(summary.averageDailySeconds).toBe(0);
    expect(summary.topArtists).toEqual([]);
    expect(summary.topTracks).toEqual([]);
    expect(summary.genres).toEqual([]);
    expect(summary.moods).toEqual([]);
    expect(summary.peakHour).toBeNull();
    expect(summary.peakHourLabel).toBeNull();
    expect(summary.streak).toEqual({
      currentDays: 0,
      longestDays: 0,
      activeToday: false,
      activeDaysTotal: 0,
      lastActiveDayKey: null,
    });
    expect(summary.timeOfDay).toHaveLength(24);
    summary.timeOfDay.forEach((bucket, hour) => {
      expect(bucket).toEqual({
        hour,
        label: formatHourLabel(hour),
        playCount: 0,
        totalSeconds: 0,
        pctOfPeak: 0,
      });
    });
    expect(summary.windowStartMs).toBe(NOW - 30 * MS_PER_DAY);
    expect(summary.windowEndMs).toBe(NOW);
  });

  test("all-time empty summary has a null window start", () => {
    const summary = computeListeningInsights([], { nowMs: NOW, range: "all" });
    expect(summary.range).toBe("all");
    expect(summary.hasData).toBe(false);
    expect(summary.averageDailySeconds).toBe(0);
    expect(summary.windowStartMs).toBeNull();
    expect(summary.windowEndMs).toBe(NOW);
    expect(summary.timeOfDay).toHaveLength(24);
  });

  test("undefined / non-array history is treated as empty without throwing", () => {
    const summary = computeListeningInsights(
      undefined as unknown as ListeningEvent[],
      { nowMs: NOW, range: "7d" },
    );
    expect(summary.hasData).toBe(false);
    expect(summary.totalSeconds).toBe(0);

    const histogram = computeTimeOfDayHistogram(
      undefined as unknown as ListeningEvent[],
    );
    expect(histogram).toHaveLength(24);
    expect(
      histogram.every(
        (bucket) =>
          bucket.playCount === 0 &&
          bucket.totalSeconds === 0 &&
          bucket.pctOfPeak === 0,
      ),
    ).toBe(true);

    expect(computeTopArtists(undefined as unknown as ListeningEvent[])).toEqual(
      [],
    );
    expect(computeTopTracks(undefined as unknown as ListeningEvent[])).toEqual(
      [],
    );
    expect(
      computeCategoryBreakdown(undefined as unknown as ListeningEvent[], "genre"),
    ).toEqual([]);
    expect(
      totalDurationFromHistory(undefined as unknown as HistoryEntry[]),
    ).toBe(0);
  });
});

// ---- 2. Malformed / invalid events ----

describe("malformed input resilience", () => {
  test("ignores non-object events, missing tracks, and invalid timestamps", () => {
    const malformed = [
      null,
      undefined,
      "garbage",
      42,
      {},
      { playedAtMs: NOW },
      { track: null, playedAtMs: NOW },
      { track: "not-a-track", playedAtMs: NOW },
      { track: trackA, playedAtMs: Number.NaN },
      { track: trackA, playedAtMs: Number.POSITIVE_INFINITY },
      { track: trackA, playedAtMs: Number.NEGATIVE_INFINITY },
      { track: trackA, playedAtMs: -1 },
      { track: trackA, playedAtMs: String(NOW) },
      { track: trackA },
    ] as unknown as ListeningEvent[];

    expect(filterEventsByRange(malformed, "7d", NOW)).toEqual([]);
    expect(filterEventsByRange(malformed, "all", NOW)).toEqual([]);

    const histogram = computeTimeOfDayHistogram(malformed);
    expect(histogram).toHaveLength(24);
    expect(
      histogram.every(
        (bucket) =>
          bucket.playCount === 0 &&
          bucket.totalSeconds === 0 &&
          bucket.pctOfPeak === 0,
      ),
    ).toBe(true);

    expect(computeTopArtists(malformed)).toEqual([]);
    expect(computeTopTracks(malformed)).toEqual([]);
    expect(computeCategoryBreakdown(malformed, "genre")).toEqual([]);
    expect(computeCategoryBreakdown(malformed, "mood")).toEqual([]);

    const zeroStreak = {
      currentDays: 0,
      longestDays: 0,
      activeToday: false,
      activeDaysTotal: 0,
      lastActiveDayKey: null,
    };
    // computeListeningStreak inspects timestamps only, so exercise it with
    // timestamp-invalid entries; the summary validates full events first.
    const timestampInvalid = [
      null,
      undefined,
      "garbage",
      42,
      {},
      { playedAtMs: Number.NaN },
      { playedAtMs: Number.POSITIVE_INFINITY },
      { playedAtMs: -1 },
    ] as unknown as ListeningEvent[];
    expect(computeListeningStreak(timestampInvalid, NOW)).toEqual(zeroStreak);

    const summary = computeListeningInsights(malformed, { nowMs: NOW });
    expect(summary.hasData).toBe(false);
    expect(summary.totalPlays).toBe(0);
    expect(summary.totalSeconds).toBe(0);
    expect(summary.peakHour).toBeNull();
    expect(summary.peakHourLabel).toBeNull();
    expect(summary.topArtists).toEqual([]);
    expect(summary.topTracks).toEqual([]);
    expect(summary.streak).toEqual(zeroStreak);
  });

  test("NaN, negative, and missing durations clamp to zero seconds", () => {
    const anomalies: ListeningEvent[] = [
      ev(
        makeTrack({ videoId: "bad-nan", durationSec: Number.NaN }),
        NOW - 1000,
      ),
      ev(makeTrack({ videoId: "bad-neg", durationSec: -120 }), NOW - 2000),
      ev(
        makeTrack({
          videoId: "bad-inf",
          durationSec: Number.POSITIVE_INFINITY,
        }),
        NOW - 3000,
      ),
      ev(makeTrack({ videoId: "no-duration" }), NOW - 4000),
    ];

    const histogram = computeTimeOfDayHistogram(anomalies);
    expect(histogram).toHaveLength(24);
    for (const bucket of histogram) {
      expect(Number.isFinite(bucket.totalSeconds)).toBe(true);
      expect(bucket.totalSeconds).toBe(0);
    }

    const summary = computeListeningInsights(anomalies, {
      nowMs: NOW,
      range: "7d",
    });
    // Invalid durations contribute zero seconds (never NaN/negative); the play
    // itself is still a valid play event.
    expect(summary.totalSeconds).toBe(0);
    expect(Number.isFinite(summary.totalSeconds)).toBe(true);
    expect(summary.totalPlays).toBe(4);
    expect(summary.hasData).toBe(true);
    for (const stat of summary.topTracks) {
      expect(stat.totalSeconds).toBe(0);
    }
    for (const stat of summary.topArtists) {
      expect(stat.totalSeconds).toBe(0);
    }
    expect(computeTopTracks(anomalies).map((stat) => stat.videoId).sort()).toEqual(
      ["bad-inf", "bad-nan", "bad-neg", "no-duration"],
    );
  });

  test("never throws on exotic junk entries", () => {
    const junk = [
      { track: [], playedAtMs: NOW },
      { track: {}, playedAtMs: NOW },
      { track: { videoId: 42 }, playedAtMs: NOW },
      { track: trackA, playedAtMs: NOW, playCount: "many" },
      { track: trackA, playedAtMs: NOW, listenedSec: "long" },
      { track: trackA, playedAtMs: NOW, genre: 7, mood: {} },
    ] as unknown as ListeningEvent[];

    expect(() => computeListeningInsights(junk, { nowMs: NOW })).not.toThrow();
    expect(() => computeTopArtists(junk)).not.toThrow();
    expect(() => computeTopTracks(junk)).not.toThrow();
    expect(() => computeCategoryBreakdown(junk, "genre")).not.toThrow();
    expect(() => computeCategoryBreakdown(junk, "mood")).not.toThrow();
    expect(() => computeTimeOfDayHistogram(junk)).not.toThrow();
    expect(() => computeListeningStreak(junk, NOW)).not.toThrow();

    const summary = computeListeningInsights(junk, { nowMs: NOW });
    expect(Number.isFinite(summary.totalSeconds)).toBe(true);
    expect(Number.isFinite(summary.totalPlays)).toBe(true);
    expect(summary.genres).toEqual([]);
    expect(summary.moods).toEqual([]);
  });
});

// ---- 3. Time range filtering ----

describe("filterEventsByRange", () => {
  const event = (videoId: string, playedAtMs: number): ListeningEvent =>
    ev(makeTrack({ videoId }), playedAtMs);

  const events: ListeningEvent[] = [
    event("now", NOW),
    event("recent", NOW - 1),
    event("d-1", NOW - 1 * MS_PER_DAY),
    event("d-6", NOW - 6 * MS_PER_DAY),
    event("boundary-7d", NOW - 7 * MS_PER_DAY),
    event("just-outside-7d", NOW - 7 * MS_PER_DAY - 1),
    event("d-8", NOW - 8 * MS_PER_DAY),
    event("d-20", NOW - 20 * MS_PER_DAY),
    event("boundary-30d", NOW - 30 * MS_PER_DAY),
    event("d-45", NOW - 45 * MS_PER_DAY),
    event("boundary-90d", NOW - 90 * MS_PER_DAY),
    event("d-100", NOW - 100 * MS_PER_DAY),
    event("old", localMs(2025, 0, 1, 12, 0, 0)),
    event("future-1ms", NOW + 1),
    event("future-far", NOW + 3 * MS_PER_DAY),
  ];

  const ids = (list: readonly ListeningEvent[]): string[] =>
    list.map((item) => item.track.videoId);

  const within7d = ["now", "recent", "d-1", "d-6", "boundary-7d"];
  const within30d = [
    ...within7d,
    "just-outside-7d",
    "d-8",
    "d-20",
    "boundary-30d",
  ];
  const within90d = [...within30d, "d-45", "boundary-90d"];
  const withinAll = [...within90d, "d-100", "old"];

  test("7d keeps only events inside the last 7 rolling days", () => {
    expect(ids(filterEventsByRange(events, "7d", NOW))).toEqual(within7d);
  });

  test("30d keeps only events inside the last 30 rolling days", () => {
    expect(ids(filterEventsByRange(events, "30d", NOW))).toEqual(within30d);
  });

  test("90d keeps only events inside the last 90 rolling days", () => {
    expect(ids(filterEventsByRange(events, "90d", NOW))).toEqual(within90d);
  });

  test("all keeps every valid event regardless of age", () => {
    expect(ids(filterEventsByRange(events, "all", NOW))).toEqual(withinAll);
  });

  test("excludes future timestamps from every range", () => {
    for (const range of ["7d", "30d", "90d", "all"] as const) {
      const futureIds = ids(filterEventsByRange(events, range, NOW)).filter(
        (id) => id.startsWith("future"),
      );
      expect(futureIds).toEqual([]);
    }
  });

  test("exact window boundaries are inclusive on both ends", () => {
    expect(ids(filterEventsByRange(events, "7d", NOW))).toContain(
      "boundary-7d",
    );
    expect(ids(filterEventsByRange(events, "7d", NOW))).toContain("now");
    expect(ids(filterEventsByRange(events, "7d", NOW))).not.toContain(
      "just-outside-7d",
    );
    expect(ids(filterEventsByRange(events, "30d", NOW))).toContain(
      "boundary-30d",
    );
    expect(ids(filterEventsByRange(events, "90d", NOW))).toContain(
      "boundary-90d",
    );
    expect(ids(filterEventsByRange(events, "90d", NOW))).not.toContain(
      "d-100",
    );
  });

  test("a nearer range is always a subset of a wider range", () => {
    const seven = new Set(ids(filterEventsByRange(events, "7d", NOW)));
    const thirty = new Set(ids(filterEventsByRange(events, "30d", NOW)));
    const ninety = new Set(ids(filterEventsByRange(events, "90d", NOW)));
    const all = new Set(ids(filterEventsByRange(events, "all", NOW)));
    for (const id of seven) expect(thirty.has(id)).toBe(true);
    for (const id of thirty) expect(ninety.has(id)).toBe(true);
    for (const id of ninety) expect(all.has(id)).toBe(true);
  });
});

// ---- 4. Duration weighting ----

describe("total listening seconds weighting", () => {
  test("respects playCount weighting on durationSec", () => {
    const events: ListeningEvent[] = [
      ev(trackA, NOW - 1000, { playCount: 3 }), // 200 * 3 = 600
      ev(trackB, NOW - 2000, { playCount: 1 }), // 120
      ev(trackC, NOW - 3000), // 180 (implicit single play)
    ];
    const summary = computeListeningInsights(events, {
      nowMs: NOW,
      range: "7d",
    });
    expect(summary.totalPlays).toBe(5);
    expect(summary.totalSeconds).toBe(600 + 120 + 180);
    expect(summary.averageDailySeconds).toBeCloseTo((600 + 120 + 180) / 7, 6);
  });

  test("listenedSec overrides durationSec while playCount still counts plays", () => {
    const events: ListeningEvent[] = [
      ev(trackA, NOW - 1000, { playCount: 2, listenedSec: 250 }),
      ev(trackB, NOW - 2000, { listenedSec: 30 }),
      ev(trackC, NOW - 3000, { listenedSec: 0 }),
    ];
    const summary = computeListeningInsights(events, {
      nowMs: NOW,
      range: "7d",
    });
    expect(summary.totalPlays).toBe(4);
    expect(summary.totalSeconds).toBe(280);

    const tracks = new Map(
      computeTopTracks(events).map((stat) => [stat.videoId, stat]),
    );
    expect(tracks.get("v-a")?.totalSeconds).toBe(250);
    expect(tracks.get("v-a")?.playCount).toBe(2);
    expect(tracks.get("v-b")?.totalSeconds).toBe(30);
    expect(tracks.get("v-c")?.totalSeconds).toBe(0);

    const histogram = computeTimeOfDayHistogram(events);
    expect(histogram.reduce((sum, bucket) => sum + bucket.totalSeconds, 0)).toBe(
      280,
    );
    expect(histogram.reduce((sum, bucket) => sum + bucket.playCount, 0)).toBe(4);
  });

  test("untrusted listenedSec values fall back to durationSec weighting", () => {
    const events: ListeningEvent[] = [
      ev(trackA, NOW - 1000, { listenedSec: Number.NaN }),
      ev(trackB, NOW - 2000, {
        listenedSec: Number.POSITIVE_INFINITY,
        playCount: 2,
      }),
      ev(trackC, NOW - 3000, { listenedSec: -50 }),
    ];
    const summary = computeListeningInsights(events, {
      nowMs: NOW,
      range: "7d",
    });
    expect(summary.totalSeconds).toBe(200 + 240 + 180);
  });
});

// ---- 5. Top artists ----

describe("computeTopArtists", () => {
  const trackA2: Track = {
    ...trackA,
    videoId: "v-a2",
    title: "Alpha (Live)",
    artist: "AARAV",
    durationSec: 200,
  };
  const trackB2: Track = {
    ...trackB,
    videoId: "v-b2",
    title: "Beta (Reprise)",
    artist: "BHAVNA",
  };
  const events: ListeningEvent[] = [
    ev(trackA, NOW - 1 * MS_PER_DAY), // Aarav 200s, 1 play
    ev(trackC, NOW - 1 * MS_PER_DAY + 5000), // Aarav 180s, 1 play
    ev(trackA2, NOW - 2 * MS_PER_DAY), // Aarav 200s, 1 play
    ev(trackA, NOW - 3 * MS_PER_DAY, { playCount: 2 }), // Aarav 400s, 2 plays
    ev(trackB, NOW - 4 * MS_PER_DAY), // Bhavna 120s, 1 play
    ev(trackB2, NOW - 5 * MS_PER_DAY), // Bhavna 120s, 1 play
  ];

  test("groups by artistId (case-insensitive name fallback), ranks by total seconds, and computes sharePct/uniqueTracks", () => {
    const top = computeTopArtists(events);
    expect(top.map((stat) => stat.name)).toEqual(["Aarav", "Bhavna"]);

    const [aarav, bhavna] = top;
    expect(aarav.key).toBe("artist:artist-aarav");
    expect(aarav.name).toBe("Aarav");
    expect(aarav.artistId).toBe("artist-aarav");
    expect(aarav.artworkUrl).toBe("https://example.invalid/a.png");
    expect(aarav.playCount).toBe(5);
    expect(aarav.totalSeconds).toBe(980);
    expect(aarav.sharePct).toBe(80.3);
    expect(aarav.uniqueTracks).toBe(3);
    expect(aarav.tracks.map((item) => item.videoId)).toEqual([
      "v-a",
      "v-c",
      "v-a2",
    ]);

    expect(bhavna.key).toBe("artist:bhavna");
    expect(bhavna.name).toBe("Bhavna");
    expect(bhavna.artistId).toBeUndefined();
    expect(bhavna.artworkUrl).toBeUndefined();
    expect(bhavna.playCount).toBe(2);
    expect(bhavna.totalSeconds).toBe(240);
    expect(bhavna.sharePct).toBe(19.7);
    expect(bhavna.uniqueTracks).toBe(2);
    expect(bhavna.tracks.map((item) => item.videoId)).toEqual(["v-b", "v-b2"]);
  });

  test("respects limit and clamps non-positive limits to empty", () => {
    expect(computeTopArtists(events, 1).map((stat) => stat.name)).toEqual([
      "Aarav",
    ]);
    expect(computeTopArtists(events, 2)).toHaveLength(2);
    expect(computeTopArtists(events, 0)).toEqual([]);
    expect(computeTopArtists(events, -3)).toEqual([]);
  });

  test("ranks by total seconds before play count", () => {
    const longTrack = makeTrack({
      videoId: "v-long",
      title: "Long One",
      artist: "Long Listener",
      durationSec: 500,
    });
    const shortTrack = makeTrack({
      videoId: "v-short",
      title: "Short One",
      artist: "Frequent Player",
      durationSec: 60,
    });
    const top = computeTopArtists([
      ev(longTrack, NOW - 1000), // 500s, 1 play
      ev(shortTrack, NOW - 2000, { playCount: 3 }), // 180s, 3 plays
    ]);
    expect(top.map((stat) => stat.name)).toEqual([
      "Long Listener",
      "Frequent Player",
    ]);
    expect(top[0].totalSeconds).toBe(500);
    expect(top[0].playCount).toBe(1);
    expect(top[0].sharePct).toBe(73.5);
    expect(top[1].totalSeconds).toBe(180);
    expect(top[1].playCount).toBe(3);
    expect(top[1].sharePct).toBe(26.5);
  });

  test("skips blank artist names", () => {
    const blankOne = makeTrack({
      videoId: "v-blank-1",
      title: "Blank One",
      artist: "   ",
      durationSec: 100,
    });
    const blankTwo = makeTrack({
      videoId: "v-blank-2",
      title: "Blank Two",
      artist: "",
      durationSec: 100,
    });
    const top = computeTopArtists([
      ev(blankOne, NOW - 1000),
      ev(blankTwo, NOW - 2000),
      ev(trackB, NOW - 3000),
    ]);
    expect(top.map((stat) => stat.name)).toEqual(["Bhavna"]);
    expect(top).toHaveLength(1);
    expect(top[0].totalSeconds).toBe(120);
    // Blank-artist events never create a fake artist row, but their seconds
    // remain part of the overall listening denominator.
    expect(top[0].sharePct).toBe(37.5);
    expect(
      computeTopArtists([ev(blankOne, NOW - 1000), ev(blankTwo, NOW - 2000)]),
    ).toEqual([]);
  });
});

// ---- 6. Top tracks ----

describe("computeTopTracks", () => {
  const t1 = localMs(2026, 11, 28, 10, 0, 0);
  const t2 = localMs(2026, 11, 30, 11, 0, 0);
  const t3 = localMs(2026, 11, 29, 9, 0, 0);
  const t4 = localMs(2026, 11, 31, 8, 0, 0);
  const t5 = localMs(2026, 11, 31, 9, 0, 0);
  const trackD = makeTrack({
    videoId: "v-d",
    title: "Delta",
    artist: "Charan",
  });
  const events: ListeningEvent[] = [
    ev(trackA, t1),
    ev(trackA, t2),
    ev(trackA, t3, { playCount: 2 }),
    ev(trackB, t4),
    ev(trackC, t5, { playCount: 2 }),
    ev(trackD, t5 + 1000),
  ];

  test("groups by videoId, accumulates playCount/seconds, tracks latest play, and ranks by playCount", () => {
    const top = computeTopTracks(events);
    expect(top.map((stat) => stat.videoId)).toEqual(["v-a", "v-c", "v-b", "v-d"]);

    expect(top[0]).toMatchObject({
      videoId: "v-a",
      playCount: 4,
      totalSeconds: 800,
      sharePct: 50,
      lastPlayedAtMs: t2,
    });
    expect(top[0].track).toEqual(trackA);

    expect(top[1]).toMatchObject({
      videoId: "v-c",
      playCount: 2,
      totalSeconds: 360,
      sharePct: 25,
      lastPlayedAtMs: t5,
    });
    expect(top[2]).toMatchObject({
      videoId: "v-b",
      playCount: 1,
      totalSeconds: 120,
      sharePct: 12.5,
      lastPlayedAtMs: t4,
    });
    expect(top[3]).toMatchObject({
      videoId: "v-d",
      playCount: 1,
      totalSeconds: 0,
      sharePct: 12.5,
      lastPlayedAtMs: t5 + 1000,
    });
  });

  test("respects limit and clamps non-positive limits to empty", () => {
    expect(computeTopTracks(events, 2).map((stat) => stat.videoId)).toEqual([
      "v-a",
      "v-c",
    ]);
    expect(computeTopTracks(events, 1)).toHaveLength(1);
    expect(computeTopTracks(events, 0)).toEqual([]);
    expect(computeTopTracks(events, -2)).toEqual([]);
  });

  test("breaks play-count ties by total seconds then most recent play", () => {
    const early = makeTrack({
      videoId: "v-early",
      title: "Early",
      artist: "X",
      durationSec: 100,
    });
    const late = makeTrack({
      videoId: "v-late",
      title: "Late",
      artist: "X",
      durationSec: 100,
    });
    const top = computeTopTracks([
      ev(early, NOW - 10_000),
      ev(late, NOW - 5_000),
    ]);
    expect(top.map((stat) => stat.videoId)).toEqual(["v-late", "v-early"]);

    const longer = makeTrack({
      videoId: "v-longer",
      title: "Longer",
      artist: "X",
      durationSec: 300,
    });
    const bySeconds = computeTopTracks([
      ev(early, NOW - 2000),
      ev(longer, NOW - 1000),
    ]);
    expect(bySeconds.map((stat) => stat.videoId)).toEqual([
      "v-longer",
      "v-early",
    ]);
  });

  test("fills missing metadata from later events without mutating the first track", () => {
    const blankTrack: Track = {
      videoId: "v-fill",
      title: "",
      artist: "",
      durationSec: 150,
    };
    const richTrack: Track = {
      videoId: "v-fill",
      title: "Filled Title",
      artist: "Filled Artist",
      artworkUrl: "https://example.invalid/fill.png",
      durationSec: 150,
    };
    const top = computeTopTracks([
      ev(blankTrack, NOW - 2000),
      ev(richTrack, NOW - 1000),
    ]);
    expect(top).toHaveLength(1);
    expect(top[0].playCount).toBe(2);
    expect(top[0].totalSeconds).toBe(300);
    expect(top[0].lastPlayedAtMs).toBe(NOW - 1000);
    expect(top[0].track.title).toBe("Filled Title");
    expect(top[0].track.artist).toBe("Filled Artist");
    expect(top[0].track.artworkUrl).toBe("https://example.invalid/fill.png");

    expect(blankTrack.title).toBe("");
    expect(blankTrack.artist).toBe("");
    expect(blankTrack.artworkUrl).toBeUndefined();
  });

  test("skips events with a blank videoId", () => {
    const noId = makeTrack({
      videoId: "   ",
      title: "No Id",
      artist: "X",
      durationSec: 100,
    });
    const top = computeTopTracks([ev(noId, NOW - 1000), ev(trackB, NOW - 500)]);
    expect(top.map((stat) => stat.videoId)).toEqual(["v-b"]);
  });
});

// ---- 7. Time of day histogram ----

describe("computeTimeOfDayHistogram", () => {
  const events: ListeningEvent[] = [
    ev(trackA, localMs(2026, 11, 30, 14, 0, 0)), // hour 14: 1 play, 200s
    ev(trackC, localMs(2026, 11, 30, 14, 45, 0), { playCount: 2 }), // hour 14: 2 plays, 360s
    ev(trackB, localMs(2026, 11, 30, 9, 15, 0)), // hour 9: 1 play, 120s
    ev(trackA, localMs(2026, 11, 31, 0, 5, 0)), // hour 0: 1 play, 200s
    ev(trackB, localMs(2026, 11, 31, 23, 59, 0)), // hour 23: 1 play, 120s
  ];

  test("always produces 24 buckets mapped to local hours with pctOfPeak", () => {
    const buckets = computeTimeOfDayHistogram(events);
    expect(buckets).toHaveLength(24);
    expect(buckets.map((bucket) => bucket.hour)).toEqual(
      Array.from({ length: 24 }, (_, hour) => hour),
    );
    buckets.forEach((bucket, index) => {
      expect(bucket.hour).toBe(index);
      expect(bucket.label).toBe(formatHourLabel(index));
    });

    const byHour = (hour: number) => buckets[hour];
    expect(byHour(14)).toEqual({
      hour: 14,
      label: "2p",
      playCount: 3,
      totalSeconds: 560,
      pctOfPeak: 100,
    });
    expect(byHour(9)).toEqual({
      hour: 9,
      label: "9a",
      playCount: 1,
      totalSeconds: 120,
      pctOfPeak: 33,
    });
    expect(byHour(0)).toEqual({
      hour: 0,
      label: "12a",
      playCount: 1,
      totalSeconds: 200,
      pctOfPeak: 33,
    });
    expect(byHour(23)).toEqual({
      hour: 23,
      label: "11p",
      playCount: 1,
      totalSeconds: 120,
      pctOfPeak: 33,
    });

    const expectedEmptyHours = [
      1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 15, 16, 17, 18, 19, 20, 21, 22,
    ];
    for (const hour of expectedEmptyHours) {
      expect(byHour(hour)).toEqual({
        hour,
        label: formatHourLabel(hour),
        playCount: 0,
        totalSeconds: 0,
        pctOfPeak: 0,
      });
    }

    expect(buckets.reduce((sum, bucket) => sum + bucket.playCount, 0)).toBe(6);
    expect(buckets.reduce((sum, bucket) => sum + bucket.totalSeconds, 0)).toBe(
      1000,
    );
  });

  test("summary peakHour and peakHourLabel match the busiest local hour", () => {
    const localEvents: ListeningEvent[] = [
      ev(trackA, localMs(2026, 11, 30, 14, 0, 0)),
      ev(trackB, localMs(2026, 11, 30, 20, 0, 0)),
      ev(trackC, localMs(2026, 11, 30, 20, 30, 0)),
    ];
    const summary = computeListeningInsights(localEvents, {
      nowMs: NOW,
      range: "7d",
    });
    expect(summary.peakHour).toBe(20);
    expect(summary.peakHourLabel).toBe("8p");
    expect(summary.timeOfDay[20].playCount).toBe(2);
    expect(summary.timeOfDay[20].pctOfPeak).toBe(100);
    expect(summary.timeOfDay[14].pctOfPeak).toBe(50);
    expect(summary.timeOfDay).toEqual(
      computeTimeOfDayHistogram(filterEventsByRange(localEvents, "7d", NOW)),
    );
  });
});

// ---- 8. Listening streak ----

describe("computeListeningStreak", () => {
  const dayEvent = (day: number, hour = 10, minute = 0): ListeningEvent =>
    ev(trackA, localMs(2026, 11, day, hour, minute, 0));

  test("counts an active-today consecutive streak", () => {
    const events = [
      dayEvent(29, 10),
      dayEvent(30, 22, 30),
      dayEvent(31, 0, 5),
      dayEvent(31, 9),
    ];
    expect(computeListeningStreak(events, NOW)).toEqual({
      currentDays: 3,
      longestDays: 3,
      activeToday: true,
      activeDaysTotal: 3,
      lastActiveDayKey: "2026-12-31",
    });
  });

  test("keeps the streak alive when the last active day is yesterday", () => {
    const events = [dayEvent(28), dayEvent(29), dayEvent(30)];
    expect(computeListeningStreak(events, NOW)).toEqual({
      currentDays: 3,
      longestDays: 3,
      activeToday: false,
      activeDaysTotal: 3,
      lastActiveDayKey: "2026-12-30",
    });
  });

  test("breaks the current streak after two inactive days while preserving longestDays", () => {
    const events = [dayEvent(20), dayEvent(21), dayEvent(22), dayEvent(29)];
    expect(computeListeningStreak(events, NOW)).toEqual({
      currentDays: 0,
      longestDays: 3,
      activeToday: false,
      activeDaysTotal: 4,
      lastActiveDayKey: "2026-12-29",
    });
  });

  test("duplicate plays on the same local day count as one active day", () => {
    const events = [
      dayEvent(31, 0, 1),
      dayEvent(31, 8, 30),
      dayEvent(31, 12, 0),
      dayEvent(31, 13, 59),
    ];
    expect(computeListeningStreak(events, NOW)).toEqual({
      currentDays: 1,
      longestDays: 1,
      activeToday: true,
      activeDaysTotal: 1,
      lastActiveDayKey: "2026-12-31",
    });
  });

  test("reports the longest historical run even when today has a shorter run", () => {
    const events = [
      dayEvent(10),
      dayEvent(11),
      dayEvent(12),
      dayEvent(13),
      dayEvent(14),
      dayEvent(30),
      dayEvent(31),
    ];
    expect(computeListeningStreak(events, NOW)).toEqual({
      currentDays: 2,
      longestDays: 5,
      activeToday: true,
      activeDaysTotal: 7,
      lastActiveDayKey: "2026-12-31",
    });
  });

  test("pads month and day in lastActiveDayKey", () => {
    const events = [dayEvent(3), dayEvent(4), dayEvent(5)];
    const streak = computeListeningStreak(events, NOW);
    expect(streak.currentDays).toBe(0);
    expect(streak.longestDays).toBe(3);
    expect(streak.activeDaysTotal).toBe(3);
    expect(streak.lastActiveDayKey).toBe("2026-12-05");
  });

  test("empty and timestamp-invalid input yields a zeroed streak", () => {
    const zero = {
      currentDays: 0,
      longestDays: 0,
      activeToday: false,
      activeDaysTotal: 0,
      lastActiveDayKey: null,
    };
    expect(computeListeningStreak([], NOW)).toEqual(zero);

    const invalid = [
      null,
      undefined,
      "garbage",
      42,
      {},
      { playedAtMs: Number.NaN },
      { playedAtMs: -1 },
      { playedAtMs: Number.POSITIVE_INFINITY },
    ] as unknown as ListeningEvent[];
    expect(computeListeningStreak(invalid, NOW)).toEqual(zero);
  });
});

// ---- 9. Category breakdown ----

describe("computeCategoryBreakdown", () => {
  const at = (index: number): number => NOW - index * 1000;

  test("groups genres case-insensitively, ranks by seconds, and ignores untagged plays", () => {
    const events: ListeningEvent[] = [
      ev(trackA, at(1), { genre: "Pop" }), // 200s, 1 play
      ev(trackC, at(2), { genre: "pop" }), // 180s, 1 play
      ev(trackB, at(3), { genre: "Rock", playCount: 2 }), // 240s, 2 plays
      ev(trackA, at(4), { genre: "  ROCK  " }), // 200s, 1 play
      ev(trackB, at(5)), // untagged
      ev(trackA, at(6), { genre: "   " }), // blank
      ev(withTag(trackC, { genre: "Jazz" }), at(7)), // 180s, tag on track
      ev(trackA, at(8), { genre: "Ambient" }), // 200s
      ev(trackB, at(9), { genre: "Classical" }), // 120s
      ev(trackA, at(10), { genre: "Devotional" }), // 200s
    ];

    expect(computeCategoryBreakdown(events, "genre")).toEqual([
      { label: "Rock", count: 3, totalSeconds: 440, sharePct: 28.9 },
      { label: "Pop", count: 2, totalSeconds: 380, sharePct: 25 },
      { label: "Ambient", count: 1, totalSeconds: 200, sharePct: 13.2 },
      { label: "Devotional", count: 1, totalSeconds: 200, sharePct: 13.2 },
      { label: "Jazz", count: 1, totalSeconds: 180, sharePct: 11.8 },
      { label: "Classical", count: 1, totalSeconds: 120, sharePct: 7.9 },
    ]);

    expect(
      computeCategoryBreakdown(events, "genre", 2).map((item) => item.label),
    ).toEqual(["Rock", "Pop"]);
    expect(computeCategoryBreakdown(events, "genre", 0)).toEqual([]);
    expect(computeCategoryBreakdown(events, "genre", -1)).toEqual([]);
    // None of the genre-tagged events carry a mood tag.
    expect(computeCategoryBreakdown(events, "mood")).toEqual([]);
  });

  test("groups moods case-insensitively and reads tags from event or track", () => {
    const events: ListeningEvent[] = [
      ev(trackA, at(1), { mood: "Chill" }), // 200s, 1 play
      ev(trackB, at(2), { mood: "chill", playCount: 2 }), // 240s, 2 plays
      ev(trackC, at(3), { mood: "Energetic" }), // 180s, 1 play
      ev(withTag(trackA, { mood: "Focus" }), at(4)), // 200s, tag on track
    ];

    expect(computeCategoryBreakdown(events, "mood")).toEqual([
      { label: "Chill", count: 3, totalSeconds: 440, sharePct: 53.7 },
      { label: "Focus", count: 1, totalSeconds: 200, sharePct: 24.4 },
      { label: "Energetic", count: 1, totalSeconds: 180, sharePct: 22 },
    ]);
    expect(
      computeCategoryBreakdown(events, "mood", 1).map((item) => item.label),
    ).toEqual(["Chill"]);
  });

  test("omits missing and blank tags without fabricating categories", () => {
    const untagged: ListeningEvent[] = [
      ev(trackA, at(1)),
      ev(trackB, at(2), { genre: "   " }),
      ev(trackC, at(3), { genre: "", mood: "" }),
      ev(withTag(trackA, { genre: "  ", mood: "   " }), at(4)),
    ];
    expect(computeCategoryBreakdown(untagged, "genre")).toEqual([]);
    expect(computeCategoryBreakdown(untagged, "mood")).toEqual([]);
    expect(computeCategoryBreakdown([], "genre")).toEqual([]);
  });

  test("prefers the event tag over a tag on the track object", () => {
    const taggedTrack = withTag(trackA, {
      genre: "TrackGenre",
      mood: "TrackMood",
    });
    const events = [
      ev(taggedTrack, at(1), { genre: "EventGenre", mood: "EventMood" }),
    ];
    expect(
      computeCategoryBreakdown(events, "genre").map((item) => item.label),
    ).toEqual(["EventGenre"]);
    expect(
      computeCategoryBreakdown(events, "mood").map((item) => item.label),
    ).toEqual(["EventMood"]);
  });
});

// ---- 10. Full summary end-to-end ----

describe("computeListeningInsights end-to-end", () => {
  const at = (day: number, hour: number, minute = 0): number =>
    localMs(2026, 11, day, hour, minute, 0);
  const trackD: Track = {
    videoId: "v-d",
    title: "Delta",
    artist: "Charan",
    durationSec: 60,
  };
  const events: ListeningEvent[] = [
    ev(trackA, at(21, 9, 30), { genre: "Pop", mood: "Chill" }), // 200s, 1 play
    ev(trackB, at(22, 21, 15), { genre: "Rock" }), // 120s, 1 play
    ev(trackA, at(23, 21, 45), {
      playCount: 2,
      genre: "Pop",
      mood: "Chill",
    }), // 400s, 2 plays
    ev(trackC, at(28, 14, 0), { genre: "Rock", mood: "Focus" }), // 180s, 1 play
    ev(trackC, at(29, 14, 30), { playCount: 2, genre: "Pop" }), // 360s, 2 plays
    ev(trackA, at(30, 14, 0), { genre: "Pop", mood: "Chill" }), // 200s, 1 play
    ev(trackB, at(30, 22, 0), {
      genre: "Rock",
      mood: "Energetic",
      listenedSec: 90,
    }), // 90s, 1 play
    ev(trackC, at(31, 9, 0), { genre: "Jazz", mood: "Focus" }), // 180s, 1 play
    ev(trackA, at(31, 11, 0), {
      playCount: 3,
      genre: "Pop",
      mood: "Chill",
    }), // 600s, 3 plays
    ev(trackD, localMs(2026, 10, 10, 10, 0, 0), { genre: "Oldies" }), // Nov 10: 60s, 1 play
  ];

  test("30-day summary aggregates plays, seconds, artists, tracks, clock, streak, and tags", () => {
    const summary = computeListeningInsights(events, { nowMs: NOW });

    expect(summary.range).toBe("30d");
    expect(summary.hasData).toBe(true);
    expect(summary.totalPlays).toBe(13);
    expect(summary.totalSeconds).toBe(2330);
    expect(summary.uniqueTracks).toBe(3);
    expect(summary.uniqueArtists).toBe(2);
    expect(summary.averageDailySeconds).toBeCloseTo(2330 / 30, 6);
    expect(summary.windowStartMs).toBe(NOW - 30 * MS_PER_DAY);
    expect(summary.windowEndMs).toBe(NOW);

    expect(summary.topArtists.map((stat) => stat.name)).toEqual([
      "Aarav",
      "Bhavna",
    ]);
    expect(summary.topArtists[0]).toMatchObject({
      key: "artist:artist-aarav",
      artistId: "artist-aarav",
      playCount: 11,
      totalSeconds: 2120,
      sharePct: 91,
      uniqueTracks: 2,
    });
    expect(summary.topArtists[1]).toMatchObject({
      key: "artist:bhavna",
      playCount: 2,
      totalSeconds: 210,
      sharePct: 9,
      uniqueTracks: 1,
    });

    expect(summary.topTracks.map((stat) => stat.videoId)).toEqual([
      "v-a",
      "v-c",
      "v-b",
    ]);
    expect(summary.topTracks[0]).toMatchObject({
      videoId: "v-a",
      playCount: 7,
      totalSeconds: 1400,
      sharePct: 53.8,
      lastPlayedAtMs: at(31, 11, 0),
    });
    expect(summary.topTracks[1]).toMatchObject({
      videoId: "v-c",
      playCount: 4,
      totalSeconds: 720,
      sharePct: 30.8,
      lastPlayedAtMs: at(31, 9, 0),
    });
    expect(summary.topTracks[2]).toMatchObject({
      videoId: "v-b",
      playCount: 2,
      totalSeconds: 210,
      sharePct: 15.4,
      lastPlayedAtMs: at(30, 22, 0),
    });

    expect(summary.genres).toEqual([
      { label: "Pop", count: 9, totalSeconds: 1760, sharePct: 75.5 },
      { label: "Rock", count: 3, totalSeconds: 390, sharePct: 16.7 },
      { label: "Jazz", count: 1, totalSeconds: 180, sharePct: 7.7 },
    ]);
    expect(summary.moods).toEqual([
      { label: "Chill", count: 7, totalSeconds: 1400, sharePct: 75.7 },
      { label: "Focus", count: 2, totalSeconds: 360, sharePct: 19.5 },
      { label: "Energetic", count: 1, totalSeconds: 90, sharePct: 4.9 },
    ]);

    expect(summary.timeOfDay).toHaveLength(24);
    expect(summary.timeOfDay[14]).toMatchObject({
      hour: 14,
      label: "2p",
      playCount: 4,
      totalSeconds: 740,
      pctOfPeak: 100,
    });
    expect(summary.timeOfDay[21]).toMatchObject({
      playCount: 3,
      totalSeconds: 520,
      pctOfPeak: 75,
    });
    expect(summary.timeOfDay[11]).toMatchObject({
      playCount: 3,
      totalSeconds: 600,
      pctOfPeak: 75,
    });
    expect(summary.timeOfDay[9]).toMatchObject({
      playCount: 2,
      totalSeconds: 380,
      pctOfPeak: 50,
    });
    expect(summary.timeOfDay[22]).toMatchObject({
      playCount: 1,
      totalSeconds: 90,
      pctOfPeak: 25,
    });
    expect(summary.peakHour).toBe(14);
    expect(summary.peakHourLabel).toBe("2p");

    expect(summary.streak).toEqual({
      currentDays: 4,
      longestDays: 4,
      activeToday: true,
      activeDaysTotal: 8,
      lastActiveDayKey: "2026-12-31",
    });
  });

  test("7-day window excludes older plays while the streak still reflects all history", () => {
    const summary = computeListeningInsights(events, {
      nowMs: NOW,
      range: "7d",
    });
    expect(summary.range).toBe("7d");
    expect(summary.hasData).toBe(true);
    expect(summary.totalPlays).toBe(9);
    expect(summary.totalSeconds).toBe(1610);
    expect(summary.uniqueTracks).toBe(3);
    expect(summary.uniqueArtists).toBe(2);
    expect(summary.averageDailySeconds).toBeCloseTo(1610 / 7, 6);
    expect(summary.windowStartMs).toBe(NOW - 7 * MS_PER_DAY);
    expect(summary.windowEndMs).toBe(NOW);

    expect(
      summary.topArtists.map((stat) => [
        stat.name,
        stat.playCount,
        stat.totalSeconds,
        stat.sharePct,
      ]),
    ).toEqual([
      ["Aarav", 8, 1520, 94.4],
      ["Bhavna", 1, 90, 5.6],
    ]);
    expect(
      summary.topTracks.map((stat) => [
        stat.videoId,
        stat.playCount,
        stat.totalSeconds,
        stat.sharePct,
      ]),
    ).toEqual([
      ["v-a", 4, 800, 44.4],
      ["v-c", 4, 720, 44.4],
      ["v-b", 1, 90, 11.1],
    ]);
    expect(summary.genres).toEqual([
      { label: "Pop", count: 6, totalSeconds: 1160, sharePct: 72 },
      { label: "Rock", count: 2, totalSeconds: 270, sharePct: 16.8 },
      { label: "Jazz", count: 1, totalSeconds: 180, sharePct: 11.2 },
    ]);
    expect(summary.moods).toEqual([
      { label: "Chill", count: 4, totalSeconds: 800, sharePct: 64 },
      { label: "Focus", count: 2, totalSeconds: 360, sharePct: 28.8 },
      { label: "Energetic", count: 1, totalSeconds: 90, sharePct: 7.2 },
    ]);
    expect(summary.streak.currentDays).toBe(4);
    expect(summary.streak.longestDays).toBe(4);
  });

  test("90-day and all-time windows include the older November play", () => {
    const ninety = computeListeningInsights(events, {
      nowMs: NOW,
      range: "90d",
    });
    expect(ninety.range).toBe("90d");
    expect(ninety.totalPlays).toBe(14);
    expect(ninety.totalSeconds).toBe(2390);
    expect(ninety.uniqueTracks).toBe(4);
    expect(ninety.uniqueArtists).toBe(3);
    expect(ninety.averageDailySeconds).toBeCloseTo(2390 / 90, 6);
    expect(ninety.windowStartMs).toBe(NOW - 90 * MS_PER_DAY);
    expect(ninety.topArtists.map((stat) => stat.name)).toEqual([
      "Aarav",
      "Bhavna",
      "Charan",
    ]);
    expect(ninety.genres).toEqual([
      { label: "Pop", count: 9, totalSeconds: 1760, sharePct: 73.6 },
      { label: "Rock", count: 3, totalSeconds: 390, sharePct: 16.3 },
      { label: "Jazz", count: 1, totalSeconds: 180, sharePct: 7.5 },
      { label: "Oldies", count: 1, totalSeconds: 60, sharePct: 2.5 },
    ]);

    const all = computeListeningInsights(events, {
      nowMs: NOW,
      range: "all",
    });
    expect(all.range).toBe("all");
    expect(all.totalPlays).toBe(14);
    expect(all.totalSeconds).toBe(2390);
    expect(all.uniqueTracks).toBe(4);
    expect(all.uniqueArtists).toBe(3);
    expect(all.windowStartMs).toBeNull();
    expect(all.windowEndMs).toBe(NOW);
    // Span is Nov 10 through Dec 31 inclusive = 52 local days.
    expect(all.averageDailySeconds).toBeCloseTo(2390 / 52, 6);
    expect(all.genres).toEqual(ninety.genres);
    expect(all.topArtists).toEqual(ninety.topArtists);
  });

  test("hasData is false when the selected window excludes every play, while streak still sees history", () => {
    const oldEvents = [
      ev(trackA, localMs(2025, 0, 15, 10, 0, 0), { genre: "Pop" }),
    ];
    const summary = computeListeningInsights(oldEvents, {
      nowMs: NOW,
      range: "7d",
    });
    expect(summary.hasData).toBe(false);
    expect(summary.totalPlays).toBe(0);
    expect(summary.totalSeconds).toBe(0);
    expect(summary.uniqueTracks).toBe(0);
    expect(summary.uniqueArtists).toBe(0);
    expect(summary.averageDailySeconds).toBe(0);
    expect(summary.topArtists).toEqual([]);
    expect(summary.topTracks).toEqual([]);
    expect(summary.genres).toEqual([]);
    expect(summary.moods).toEqual([]);
    expect(summary.peakHour).toBeNull();
    expect(summary.peakHourLabel).toBeNull();
    expect(summary.timeOfDay.every((bucket) => bucket.playCount === 0)).toBe(
      true,
    );
    expect(summary.streak.activeDaysTotal).toBe(1);
    expect(summary.streak.currentDays).toBe(0);
    expect(summary.streak.longestDays).toBe(1);
    expect(summary.streak.lastActiveDayKey).toBe("2025-01-15");
  });

  test("respects options limits for artists, tracks, and breakdowns", () => {
    const summary = computeListeningInsights(events, {
      nowMs: NOW,
      range: "30d",
      topArtistLimit: 1,
      topTrackLimit: 2,
      breakdownLimit: 1,
    });
    expect(summary.topArtists.map((stat) => stat.name)).toEqual(["Aarav"]);
    expect(summary.topTracks.map((stat) => stat.videoId)).toEqual([
      "v-a",
      "v-c",
    ]);
    expect(summary.genres).toEqual([
      { label: "Pop", count: 9, totalSeconds: 1760, sharePct: 75.5 },
    ]);
    expect(summary.moods).toEqual([
      { label: "Chill", count: 7, totalSeconds: 1400, sharePct: 75.7 },
    ]);
  });

  test("accepts HistoryEntry[] from library_model structurally", () => {
    const history: HistoryEntry[] = [
      { track: trackA, playedAtMs: at(30, 20, 0), playCount: 2 },
      { track: trackB, playedAtMs: at(31, 10, 0), playCount: 1 },
    ];

    const summary = computeListeningInsights(history, {
      nowMs: NOW,
      range: "7d",
    });
    expect(summary.hasData).toBe(true);
    expect(summary.totalPlays).toBe(3);
    expect(summary.totalSeconds).toBe(520);
    expect(summary.uniqueTracks).toBe(2);
    expect(summary.uniqueArtists).toBe(2);
    expect(summary.topTracks.map((stat) => stat.videoId)).toEqual([
      "v-a",
      "v-b",
    ]);
    expect(summary.peakHour).toBe(20);
    expect(summary.streak.currentDays).toBe(2);
    expect(summary.streak.longestDays).toBe(2);

    expect(filterEventsByRange(history, "7d", NOW)).toHaveLength(2);
    expect(computeTopArtists(history).map((stat) => stat.name)).toEqual([
      "Aarav",
      "Bhavna",
    ]);
    expect(computeTopTracks(history)[0]).toMatchObject({
      videoId: "v-a",
      playCount: 2,
      totalSeconds: 400,
    });
    expect(
      computeTimeOfDayHistogram(history).reduce(
        (sum, bucket) => sum + bucket.playCount,
        0,
      ),
    ).toBe(3);
    expect(totalDurationFromHistory(history)).toBe(520);
  });
});

// ---- 11. Formatting helpers ----

describe("formatDurationSummary", () => {
  test("formats minutes and hours, defaulting invalid or non-positive input to 0m", () => {
    expect(formatDurationSummary(0)).toBe("0m");
    expect(formatDurationSummary(-5)).toBe("0m");
    expect(formatDurationSummary(Number.NaN)).toBe("0m");
    expect(formatDurationSummary(Number.POSITIVE_INFINITY)).toBe("0m");
    expect(formatDurationSummary(undefined as unknown as number)).toBe("0m");
    expect(formatDurationSummary(1)).toBe("<1m");
    expect(formatDurationSummary(59)).toBe("<1m");
    expect(formatDurationSummary(59.9)).toBe("<1m");
    expect(formatDurationSummary(60)).toBe("1m");
    expect(formatDurationSummary(90)).toBe("1m");
    expect(formatDurationSummary(3599)).toBe("59m");
    expect(formatDurationSummary(3600)).toBe("1h");
    expect(formatDurationSummary(3660)).toBe("1h 01m");
    expect(formatDurationSummary(7200)).toBe("2h");
    expect(formatDurationSummary(7500)).toBe("2h 05m");
    expect(formatDurationSummary(86400)).toBe("24h");
  });
});

describe("formatDurationCompact", () => {
  test("formats compact seconds, minutes, and one-decimal hours", () => {
    expect(formatDurationCompact(0)).toBe("0m");
    expect(formatDurationCompact(-10)).toBe("0m");
    expect(formatDurationCompact(Number.NaN)).toBe("0m");
    expect(formatDurationCompact(Number.POSITIVE_INFINITY)).toBe("0m");
    expect(formatDurationCompact(undefined as unknown as number)).toBe("0m");
    expect(formatDurationCompact(1)).toBe("1s");
    expect(formatDurationCompact(45)).toBe("45s");
    expect(formatDurationCompact(59)).toBe("59s");
    expect(formatDurationCompact(60)).toBe("1m");
    expect(formatDurationCompact(120)).toBe("2m");
    expect(formatDurationCompact(1800)).toBe("30m");
    expect(formatDurationCompact(3600)).toBe("1h");
    expect(formatDurationCompact(5400)).toBe("1.5h");
    expect(formatDurationCompact(7200)).toBe("2h");
    expect(formatDurationCompact(9000)).toBe("2.5h");
    expect(formatDurationCompact(10800)).toBe("3h");
    expect(formatDurationCompact(360000)).toBe("100h");
  });
});

describe("formatHourLabel", () => {
  test("maps every hour to a 12-hour clock label and wraps out-of-range hours", () => {
    expect(formatHourLabel(0)).toBe("12a");
    expect(formatHourLabel(1)).toBe("1a");
    expect(formatHourLabel(11)).toBe("11a");
    expect(formatHourLabel(12)).toBe("12p");
    expect(formatHourLabel(13)).toBe("1p");
    expect(formatHourLabel(14)).toBe("2p");
    expect(formatHourLabel(23)).toBe("11p");
    expect(formatHourLabel(24)).toBe("12a");
    expect(formatHourLabel(25)).toBe("1a");
    expect(formatHourLabel(-1)).toBe("11p");
    expect(formatHourLabel(14.9)).toBe("2p");
    expect(formatHourLabel(Number.NaN)).toBe("12a");
  });
});

describe("formatRangeLabel", () => {
  test("matches the range catalogue labels and falls back sanely", () => {
    expect(formatRangeLabel("7d")).toBe("Last 7 days");
    expect(formatRangeLabel("30d")).toBe("Last 30 days");
    expect(formatRangeLabel("90d")).toBe("Last 90 days");
    expect(formatRangeLabel("all")).toBe("All time");
    for (const option of INSIGHTS_TIME_RANGES) {
      expect(formatRangeLabel(option.id)).toBe(option.label);
    }
    expect(
      formatRangeLabel("bogus" as unknown as InsightsTimeRange),
    ).toBe("Last 30 days");
  });
});

describe("formatDayPeriodLabel", () => {
  test("maps hours into morning/afternoon/evening/late night periods", () => {
    expect(formatDayPeriodLabel(5)).toBe("Morning");
    expect(formatDayPeriodLabel(8)).toBe("Morning");
    expect(formatDayPeriodLabel(11)).toBe("Morning");
    expect(formatDayPeriodLabel(12)).toBe("Afternoon");
    expect(formatDayPeriodLabel(16)).toBe("Afternoon");
    expect(formatDayPeriodLabel(17)).toBe("Evening");
    expect(formatDayPeriodLabel(20)).toBe("Evening");
    expect(formatDayPeriodLabel(21)).toBe("Late night");
    expect(formatDayPeriodLabel(4)).toBe("Late night");
    expect(formatDayPeriodLabel(0)).toBe("Late night");
    expect(formatDayPeriodLabel(23)).toBe("Late night");
    expect(formatDayPeriodLabel(29)).toBe("Morning");
    expect(formatDayPeriodLabel(-1)).toBe("Late night");
    expect(formatDayPeriodLabel(null)).toBe("—");
    expect(formatDayPeriodLabel(Number.NaN)).toBe("—");
    expect(formatDayPeriodLabel(undefined as unknown as number)).toBe("—");
  });
});

describe("totalDurationFromHistory", () => {
  test("sums durationSec weighted by playCount and ignores malformed entries", () => {
    const entries = [
      {
        track: makeTrack({ videoId: "h1", durationSec: 210 }),
        playedAtMs: 1,
        playCount: 3,
      }, // 630
      {
        track: makeTrack({ videoId: "h2", durationSec: 95 }),
        playedAtMs: 2,
        playCount: 1,
      }, // 95
      {
        track: makeTrack({ videoId: "h3", durationSec: 100 }),
        playedAtMs: 3,
        playCount: 0,
      }, // invalid count -> 1 play -> 100
      {
        track: makeTrack({ videoId: "h4" }),
        playedAtMs: 4,
        playCount: 2,
      }, // missing duration -> 0
      {
        track: makeTrack({ videoId: "h5", durationSec: -30 }),
        playedAtMs: 5,
        playCount: 2,
      }, // negative duration -> 0
      {
        track: makeTrack({ videoId: "h6", durationSec: 50 }),
        playedAtMs: 6,
        playCount: Number.NaN,
      }, // invalid count -> 1 play -> 50
      null as unknown as HistoryEntry,
    ] as HistoryEntry[];

    expect(totalDurationFromHistory(entries)).toBe(630 + 95 + 100 + 50);
    expect(totalDurationFromHistory([])).toBe(0);
    expect(
      totalDurationFromHistory(undefined as unknown as HistoryEntry[]),
    ).toBe(0);
  });
});

// ---- 12. Immutability ----

describe("immutability", () => {
  test("no function mutates input arrays, event objects, or track objects", () => {
    const events: ListeningEvent[] = [
      ev(trackA, localMs(2026, 11, 30, 8, 0, 0), {
        playCount: 2,
        genre: "Pop",
        mood: "Chill",
      }),
      ev(trackB, localMs(2026, 11, 31, 9, 0, 0), { genre: "Rock" }),
      ev(trackC, localMs(2026, 11, 29, 22, 0, 0), { mood: "Focus" }),
    ];
    const orderBefore = events.map((item) => item.track.videoId);
    const snapshotBefore = JSON.stringify(events);
    const trackARef = events[0].track;
    const trackBRef = events[1].track;
    const trackCRef = events[2].track;

    filterEventsByRange(events, "7d", NOW);
    filterEventsByRange(events, "30d", NOW);
    filterEventsByRange(events, "90d", NOW);
    filterEventsByRange(events, "all", NOW);
    computeListeningStreak(events, NOW);
    computeTimeOfDayHistogram(events);
    computeTopArtists(events);
    computeTopTracks(events);
    computeCategoryBreakdown(events, "genre");
    computeCategoryBreakdown(events, "mood");
    computeListeningInsights(events, { nowMs: NOW, range: "7d" });
    computeListeningInsights(events, { nowMs: NOW, range: "30d" });
    computeListeningInsights(events, { nowMs: NOW, range: "all" });

    expect(JSON.stringify(events)).toBe(snapshotBefore);
    expect(events.map((item) => item.track.videoId)).toEqual(orderBefore);
    expect(events).toHaveLength(3);
    expect(events[0].track).toBe(trackARef);
    expect(events[1].track).toBe(trackBRef);
    expect(events[2].track).toBe(trackCRef);
    expect(events[0].track).toEqual({ ...trackA });
    expect(events[1].track).toEqual({ ...trackB });
    expect(events[2].track).toEqual({ ...trackC });
    expect(events[0].genre).toBe("Pop");
    expect(events[1].genre).toBe("Rock");
    expect(events[2].mood).toBe("Focus");
    expect(events[0].playCount).toBe(2);
  });

  test("filterEventsByRange returns a fresh array without mutating the input", () => {
    const events: ListeningEvent[] = [
      ev(trackA, NOW - 1000),
      ev(trackB, NOW - 2000),
      ev(trackC, NOW - 3000),
    ];
    const filtered = filterEventsByRange(events, "7d", NOW);
    expect(filtered).not.toBe(events);
    expect(filtered).toHaveLength(3);
    expect(events).toHaveLength(3);
  });
});
