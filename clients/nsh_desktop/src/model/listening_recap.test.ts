import { describe, expect, it } from "bun:test";
import type { Track } from "./player_model";
import {
  buildListeningRecapCard,
  buildMonthlyRecapCard,
  buildSeasonalRecapCard,
  dayPeriodForRecapHour,
  formatRecapHour,
  formatRecapShareText,
  resolveRecapPeriod,
} from "./listening_recap";

const NOW_MS = Date.UTC(2026, 11, 15, 12, 0, 0); // Dec 15 2026 12:00 UTC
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
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return { track: makeTrack(overrides), playedAtMs, playCount, ...extra };
}

// 14:00 UTC on Dec 14 2026 (inside the current month, before NOW_MS).
function at(hour: number, day = 14): number {
  return Date.UTC(2026, 11, day, hour, 0, 0);
}

function expectNoFakeData(card: ReturnType<typeof buildListeningRecapCard>) {
  expect(card.hasData).toBe(false);
  expect(card.totalPlays).toBe(0);
  expect(card.totalSeconds).toBe(0);
  expect(card.totalMinutes).toBe(0);
  expect(card.uniqueTracks).toBe(0);
  expect(card.uniqueArtists).toBe(0);
  expect(card.activeDays).toBe(0);
  expect(card.persona).toBeNull();
  expect(card.peakHour).toBeNull();
  expect(card.topGenre).toBeNull();
  expect(card.topArtist).toBeNull();
  expect(card.shareText).toBe("");
}

describe("formatRecapHour / dayPeriodForRecapHour", () => {
  it("formats 12-hour labels with AM/PM", () => {
    expect(formatRecapHour(0)).toBe("12 AM");
    expect(formatRecapHour(1)).toBe("1 AM");
    expect(formatRecapHour(11)).toBe("11 AM");
    expect(formatRecapHour(12)).toBe("12 PM");
    expect(formatRecapHour(13)).toBe("1 PM");
    expect(formatRecapHour(23)).toBe("11 PM");
    expect(formatRecapHour(24)).toBe("12 AM");
    expect(formatRecapHour(-1)).toBe("11 PM");
    expect(formatRecapHour(Number.NaN)).toBe("12 AM");
  });

  it("maps day periods consistently across the day", () => {
    expect(dayPeriodForRecapHour(4)).toBe("Late night");
    expect(dayPeriodForRecapHour(5)).toBe("Morning");
    expect(dayPeriodForRecapHour(11)).toBe("Morning");
    expect(dayPeriodForRecapHour(12)).toBe("Afternoon");
    expect(dayPeriodForRecapHour(16)).toBe("Afternoon");
    expect(dayPeriodForRecapHour(17)).toBe("Evening");
    expect(dayPeriodForRecapHour(20)).toBe("Evening");
    expect(dayPeriodForRecapHour(21)).toBe("Late night");
    expect(dayPeriodForRecapHour(0)).toBe("Late night");
  });
});

describe("resolveRecapPeriod", () => {
  it("resolves monthly periods with UTC boundaries", () => {
    const dec = resolveRecapPeriod("monthly", NOW_MS);
    expect(dec.kind).toBe("monthly");
    expect(dec.id).toBe("monthly:2026-12");
    expect(dec.label).toBe("December 2026");
    expect(dec.startMs).toBe(Date.UTC(2026, 11, 1));
    expect(dec.endMs).toBe(Date.UTC(2027, 0, 1));

    const jan = resolveRecapPeriod("monthly", Date.UTC(2027, 0, 1, 0, 30));
    expect(jan.id).toBe("monthly:2027-01");
    expect(jan.label).toBe("January 2027");
    expect(jan.startMs).toBe(Date.UTC(2027, 0, 1));
    expect(jan.endMs).toBe(Date.UTC(2027, 1, 1));
  });

  it("applies timezone offset before slicing the calendar month", () => {
    const janUtc = Date.UTC(2027, 0, 1, 0, 30);
    const plus60 = resolveRecapPeriod("monthly", janUtc, 60);
    expect(plus60.id).toBe("monthly:2027-01");
    expect(plus60.startMs).toBe(Date.UTC(2027, 0, 1) - 60 * 60_000);

    const minus120 = resolveRecapPeriod("monthly", janUtc, -120);
    expect(minus120.id).toBe("monthly:2026-12");
    expect(minus120.startMs).toBe(Date.UTC(2026, 11, 1) + 120 * 60_000);
    expect(minus120.endMs).toBe(Date.UTC(2027, 0, 1) + 120 * 60_000);
  });

  it("resolves meteorological seasons including winter year wrap", () => {
    const dec = resolveRecapPeriod("seasonal", NOW_MS);
    expect(dec.kind).toBe("seasonal");
    expect(dec.id).toBe("seasonal:2026-winter");
    expect(dec.label).toBe("Winter 2026");
    expect(dec.startMs).toBe(Date.UTC(2026, 11, 1));
    expect(dec.endMs).toBe(Date.UTC(2027, 2, 1));

    const jan = resolveRecapPeriod("seasonal", Date.UTC(2026, 0, 10));
    expect(jan.id).toBe("seasonal:2025-winter");
    expect(jan.label).toBe("Winter 2025");
    expect(jan.startMs).toBe(Date.UTC(2025, 11, 1));
    expect(jan.endMs).toBe(Date.UTC(2026, 2, 1));

    const feb = resolveRecapPeriod("seasonal", Date.UTC(2026, 1, 10));
    expect(feb.id).toBe("seasonal:2025-winter");

    const april = resolveRecapPeriod("seasonal", Date.UTC(2026, 3, 10));
    expect(april.id).toBe("seasonal:2026-spring");
    expect(april.label).toBe("Spring 2026");
    expect(april.startMs).toBe(Date.UTC(2026, 2, 1));
    expect(april.endMs).toBe(Date.UTC(2026, 5, 1));

    const july = resolveRecapPeriod("seasonal", Date.UTC(2026, 6, 10));
    expect(july.id).toBe("seasonal:2026-summer");
    expect(july.startMs).toBe(Date.UTC(2026, 5, 1));
    expect(july.endMs).toBe(Date.UTC(2026, 8, 1));

    const oct = resolveRecapPeriod("seasonal", Date.UTC(2026, 9, 10));
    expect(oct.id).toBe("seasonal:2026-autumn");
    expect(oct.startMs).toBe(Date.UTC(2026, 8, 1));
    expect(oct.endMs).toBe(Date.UTC(2026, 11, 1));
  });

  it("falls back safely on invalid inputs", () => {
    const card = buildListeningRecapCard([], {
      period: "bogus" as unknown as "monthly",
      nowMs: Number.NaN,
      timezoneOffsetMinutes: Number.POSITIVE_INFINITY,
    });
    expect(card.periodKind).toBe("monthly");
    expect(Number.isFinite(card.nowMs)).toBe(true);
    expect(card.periodLabel.length).toBeGreaterThan(0);
    expect(card.periodStartMs).toBeLessThanOrEqual(card.nowMs);
    expect(card.periodEndMs).toBeGreaterThan(card.nowMs);
  });
});

describe("buildListeningRecapCard zero fake data", () => {
  it("returns an empty truthful card for empty history", () => {
    const card = buildListeningRecapCard([], { period: "monthly", nowMs: NOW_MS });
    expect(card.periodLabel).toBe("December 2026");
    expectNoFakeData(card);
    expect(card.streak).toEqual({
      currentDays: 0,
      longestDays: 0,
      activeToday: false,
      activeDays: 0,
      earned: false,
      label: "No active streak",
      detail: "No plays yet",
    });
  });

  it("never traps on malformed entries and skips them", () => {
    const malformed = [
      null,
      undefined,
      42,
      "nope",
      [],
      {},
      { track: null, playedAtMs: at(14), playCount: 1 },
      { track: { title: "No Id", artist: "X" }, playedAtMs: at(14), playCount: 1 },
      { track: { videoId: "  ", artist: "X" }, playedAtMs: at(14), playCount: 1 },
      { track: { videoId: "a" }, playedAtMs: Number.NaN },
      { track: { videoId: "b" }, playedAtMs: Number.POSITIVE_INFINITY },
      { track: { videoId: "c" }, playedAtMs: -1 },
      { track: { videoId: "d" }, playedAtMs: "yesterday" },
    ];
    const card = buildListeningRecapCard(malformed, { period: "all" as unknown as "monthly", nowMs: NOW_MS });
    expectNoFakeData(card);
    expect(card.periodKind).toBe("monthly");

    const nullHistory = buildListeningRecapCard(null as unknown as unknown[], { nowMs: NOW_MS });
    expectNoFakeData(nullHistory);
  });

  it("does not invent a genre or artist when data is missing", () => {
    const history = [
      makeEntry({ videoId: "a", title: "A", artist: "", durationSec: 120 }, at(14), 1),
    ];
    const card = buildListeningRecapCard(history, { nowMs: NOW_MS });
    expect(card.hasData).toBe(true);
    expect(card.totalPlays).toBe(1);
    expect(card.totalSeconds).toBe(120);
    expect(card.topArtist).toBeNull();
    expect(card.topGenre).toBeNull();
    expect(card.shareText).not.toContain("Top artist");
    expect(card.shareText).not.toContain("Top genre");
    expect(card.shareText).not.toContain("Unknown");
    expect(card.shareText).not.toContain("undefined");
  });

  it("excludes previous-period and future plays from the card totals", () => {
    const history = [
      makeEntry({ videoId: "in", durationSec: 100 }, Date.UTC(2026, 11, 10, 12, 0, 0), 1),
      makeEntry({ videoId: "prev", durationSec: 100 }, Date.UTC(2026, 10, 20, 12, 0, 0), 1),
      makeEntry({ videoId: "future", durationSec: 100 }, Date.UTC(2026, 11, 20, 12, 0, 0), 1),
    ];
    const monthly = buildMonthlyRecapCard(history, { nowMs: NOW_MS });
    expect(monthly.totalPlays).toBe(1);
    expect(monthly.uniqueTracks).toBe(1);
    expect(monthly.periodId).toBe("monthly:2026-12");

    const seasonal = buildSeasonalRecapCard(history, { nowMs: NOW_MS });
    expect(seasonal.totalPlays).toBe(1);
    expect(seasonal.periodId).toBe("seasonal:2026-winter");
  });

  it("aggregates monthly vs seasonal windows correctly", () => {
    const nowFeb = Date.UTC(2026, 1, 10, 12, 0, 0); // Feb 10 2026
    const history = [
      makeEntry({ videoId: "dec", durationSec: 100 }, Date.UTC(2025, 11, 20, 12, 0, 0), 1),
      makeEntry({ videoId: "jan", durationSec: 100 }, Date.UTC(2026, 0, 15, 12, 0, 0), 1),
      makeEntry({ videoId: "feb", durationSec: 100 }, Date.UTC(2026, 1, 5, 12, 0, 0), 1),
      makeEntry({ videoId: "nov", durationSec: 100 }, Date.UTC(2025, 10, 30, 12, 0, 0), 1),
      makeEntry({ videoId: "future", durationSec: 100 }, Date.UTC(2026, 1, 11, 12, 0, 0), 1),
    ];
    const monthly = buildMonthlyRecapCard(history, { nowMs: nowFeb });
    expect(monthly.periodId).toBe("monthly:2026-02");
    expect(monthly.totalPlays).toBe(1);
    expect(monthly.uniqueTracks).toBe(1);

    const seasonal = buildSeasonalRecapCard(history, { nowMs: nowFeb });
    expect(seasonal.periodId).toBe("seasonal:2025-winter");
    expect(seasonal.totalPlays).toBe(3);
    expect(seasonal.uniqueTracks).toBe(3);
    expect(seasonal.activeDays).toBe(3);
  });

  it("derives play counts and durations defensively without fake minutes", () => {
    const history = [
      { track: { videoId: "a", title: "A", artist: "A" }, playedAtMs: at(14), playCount: Number.NaN },
      { track: { videoId: "b", title: "B", artist: "B", durationSec: -5 }, playedAtMs: at(14), playCount: 0 },
      { track: { videoId: "c", title: "C", artist: "C", durationSec: Number.POSITIVE_INFINITY }, playedAtMs: at(14), playCount: 2.8 },
      { track: { videoId: "d", title: "D", artist: "D", durationSec: 100 }, playedAtMs: at(14), playCount: 2, listenedSec: 250 },
      { track: { videoId: "e", title: "E", artist: "E", durationSec: 100 }, playedAtMs: at(14), playCount: 2, listenedSec: Number.NaN },
      { track: { videoId: "f", title: "F", artist: "F", durationSec: 100 }, playedAtMs: at(14), playCount: 1, listenedSec: -20 },
    ];
    const card = buildListeningRecapCard(history, { nowMs: NOW_MS });
    expect(card.totalPlays).toBe(1 + 1 + 2 + 2 + 2 + 1);
    expect(card.totalSeconds).toBe(250 + 200 + 100);
    expect(card.totalMinutes).toBe(Math.round(550 / 60));
    expect(card.uniqueTracks).toBe(6);
  });
});

describe("peak listening hour", () => {
  it("buckets the peak hour in the requested timezone and labels it", () => {
    const history = [
      makeEntry({ videoId: "late1", durationSec: 180 }, at(23), 1),
      makeEntry({ videoId: "late2", durationSec: 180 }, at(23) + 20 * 60_000, 1),
      makeEntry({ videoId: "early", durationSec: 180 }, at(5), 1),
    ];
    const utc = buildListeningRecapCard(history, { nowMs: NOW_MS, timezoneOffsetMinutes: 0 });
    expect(utc.peakHour).toEqual({
      hour: 23,
      label: "11 PM",
      dayPeriod: "Late night",
      playCount: 2,
      totalSeconds: 360,
    });

    const plus60 = buildListeningRecapCard(history, { nowMs: NOW_MS, timezoneOffsetMinutes: 60 });
    expect(plus60.peakHour?.hour).toBe(0);
    expect(plus60.peakHour?.label).toBe("12 AM");
    expect(plus60.peakHour?.dayPeriod).toBe("Late night");
    expect(plus60.peakHour?.playCount).toBe(2);
  });

  it("breaks peak-hour ties by total seconds then earliest hour", () => {
    const longer = [
      makeEntry({ videoId: "eight", durationSec: 300 }, at(8), 1),
      makeEntry({ videoId: "ten", durationSec: 100 }, at(10), 1),
    ];
    const bySeconds = buildListeningRecapCard(longer, { nowMs: NOW_MS });
    expect(bySeconds.peakHour?.hour).toBe(8);
    expect(bySeconds.peakHour?.totalSeconds).toBe(300);

    const equal = [
      makeEntry({ videoId: "ten", durationSec: 100 }, at(10), 1),
      makeEntry({ videoId: "eight", durationSec: 100 }, at(8), 1),
    ];
    const byHour = buildListeningRecapCard(equal, { nowMs: NOW_MS });
    expect(byHour.peakHour?.hour).toBe(8);
    expect(byHour.peakHour?.label).toBe("8 AM");
  });

  it("returns null when no period plays exist even if history has prior plays", () => {
    const history = [makeEntry({ videoId: "old", durationSec: 100 }, Date.UTC(2026, 9, 1, 12, 0, 0), 1)];
    const card = buildListeningRecapCard(history, { nowMs: NOW_MS });
    expect(card.hasData).toBe(false);
    expect(card.peakHour).toBeNull();
  });
});

describe("top genre", () => {
  it("groups genres case-insensitively, ranks by seconds, and uses total listening as denominator", () => {
    const history = [
      makeEntry({ videoId: "a", artist: "A", durationSec: 200 }, at(14), 1, { genre: "Pop" }),
      makeEntry({ videoId: "b", artist: "B", durationSec: 180 }, at(13), 1, { genre: "pop" }),
      makeEntry({ videoId: "c", artist: "C", durationSec: 100 }, at(12), 2, { genre: "  Rock  " }),
      makeEntry({ videoId: "d", artist: "D", durationSec: 100 }, at(11), 1, { genre: "   " }),
    ];
    const card = buildListeningRecapCard(history, { nowMs: NOW_MS });
    expect(card.topGenre).not.toBeNull();
    expect(card.topGenre?.label).toBe("Pop");
    expect(card.topGenre?.playCount).toBe(2);
    expect(card.topGenre?.totalSeconds).toBe(380);
    // 380 of 680 total seconds (untagged plays still count in the denominator).
    expect(card.topGenre?.sharePct).toBe(55.9);
  });

  it("reads genre from the event first, then from the track, and ignores untagged plays", () => {
    const history = [
      {
        track: { ...makeTrack({ videoId: "x", artist: "A", durationSec: 100 }), genre: "Jazz" },
        playedAtMs: at(14),
        playCount: 1,
      },
      {
        track: { ...makeTrack({ videoId: "y", artist: "A", durationSec: 100 }), genre: "Jazz" },
        playedAtMs: at(14),
        playCount: 1,
        genre: "Classical",
      },
    ];
    const card = buildListeningRecapCard(history, { nowMs: NOW_MS });
    expect(card.topGenre?.label).toBe("Classical");
    expect(card.topGenre?.totalSeconds).toBe(100);
    expect(card.topGenre?.sharePct).toBe(50);

    const untagged = buildListeningRecapCard(
      [makeEntry({ videoId: "u", artist: "A", durationSec: 100 }, at(14), 1, { genre: "  ", mood: "Chill" })],
      { nowMs: NOW_MS },
    );
    expect(untagged.topGenre).toBeNull();
  });
});

describe("top artist", () => {
  it("aggregates by artistId or normalized name, preserves artwork, and computes truthful share", () => {
    const history = [
      makeEntry({ videoId: "a1", artist: "Alpha", artistId: "alpha", durationSec: 100, artworkUrl: "https://img/a" }, at(14), 2),
      makeEntry({ videoId: "a2", artist: "Alpha", artistId: "alpha", durationSec: 100 }, at(13), 1),
      makeEntry({ videoId: "b1", artist: "Beta", artistId: "beta", durationSec: 200 }, at(12), 1),
      makeEntry({ videoId: "c1", artist: "", durationSec: 500 }, at(11), 5),
    ];
    const card = buildListeningRecapCard(history, { nowMs: NOW_MS });
    expect(card.uniqueArtists).toBe(2);
    expect(card.topArtist).toEqual({
      key: "artist:alpha",
      name: "Alpha",
      artistId: "alpha",
      artworkUrl: "https://img/a",
      playCount: 3,
      totalSeconds: 300,
      minutes: 5,
      sharePct: 10,
      uniqueTracks: 2,
    });
  });

  it("separates same-name artists by id and breaks ties by name", () => {
    const history = [
      makeEntry({ videoId: "v1", artist: "Same", artistId: "s1", durationSec: 100 }, at(14), 1),
      makeEntry({ videoId: "v2", artist: "Same", artistId: "s2", durationSec: 100 }, at(13), 1),
      makeEntry({ videoId: "v3", artist: "alpha", durationSec: 100 }, at(12), 1),
      makeEntry({ videoId: "v4", artist: "beta", durationSec: 100 }, at(11), 1),
    ];
    const card = buildListeningRecapCard(history, { nowMs: NOW_MS });
    expect(card.uniqueArtists).toBe(4);
    // All tie on 100s / 1 play; deterministic name ascending picks "alpha".
    expect(card.topArtist?.name).toBe("alpha");
  });
});

describe("persona title", () => {
  it("is null when the period has no data", () => {
    const card = buildListeningRecapCard([], { nowMs: NOW_MS });
    expect(card.persona).toBeNull();
  });

  it("uses the real peak hour for Night Owl and Early Bird", () => {
    const night = buildListeningRecapCard(
      [makeEntry({ videoId: "n", artist: "A", durationSec: 100 }, at(23), 1)],
      { nowMs: NOW_MS },
    );
    expect(night.persona).toEqual({
      id: "night_owl",
      title: "Night Owl",
      subtitle: "Peak listening around 11 PM",
    });

    const morning = buildListeningRecapCard(
      [makeEntry({ videoId: "m", artist: "A", durationSec: 100 }, at(7), 1)],
      { nowMs: NOW_MS },
    );
    expect(morning.persona).toEqual({
      id: "early_bird",
      title: "Early Bird",
      subtitle: "Peak listening around 7 AM",
    });
  });

  it("uses a dominant real genre for Genre Devotee", () => {
    const history = [
      makeEntry({ videoId: "j1", artist: "A", durationSec: 300 }, at(14), 1, { genre: "Jazz" }),
      makeEntry({ videoId: "j2", artist: "B", durationSec: 300 }, at(14), 1, { genre: "Jazz" }),
      makeEntry({ videoId: "r1", artist: "C", durationSec: 100 }, at(14), 1, { genre: "Rock" }),
    ];
    const card = buildListeningRecapCard(history, { nowMs: NOW_MS });
    expect(card.persona).toEqual({
      id: "genre_devotee",
      title: "Jazz Devotee",
      subtitle: "85.7% of your listening",
    });
  });

  it("uses real artist breadth for Artist Explorer", () => {
    const history: Array<Record<string, unknown>> = [];
    for (let i = 0; i < 10; i += 1) {
      history.push(
        makeEntry({ videoId: `v${i}`, artist: `Artist ${i}`, artistId: `a${i}`, durationSec: 100 }, at(14), 1),
      );
    }
    const card = buildListeningRecapCard(history, { nowMs: NOW_MS });
    expect(card.uniqueArtists).toBe(10);
    expect(card.persona).toEqual({
      id: "artist_explorer",
      title: "Artist Explorer",
      subtitle: "10 artists in December 2026",
    });
  });

  it("uses a dominant real artist for Loyal Listener", () => {
    const history = [
      makeEntry({ videoId: "s", artist: "Solo Star", artistId: "solo", durationSec: 100 }, at(14), 3),
      makeEntry({ videoId: "o", artist: "Other", artistId: "other", durationSec: 100 }, at(14), 1),
    ];
    const card = buildListeningRecapCard(history, { nowMs: NOW_MS });
    expect(card.persona).toEqual({
      id: "loyal_listener",
      title: "Loyal Listener",
      subtitle: "75% of listening to Solo Star",
    });
  });

  it("falls back to truthful day-period personas for mixed listening", () => {
    const history: Array<Record<string, unknown>> = [];
    for (let i = 0; i < 4; i += 1) {
      history.push(
        makeEntry({ videoId: `m${i}`, artist: `Artist ${i}`, artistId: `a${i}`, durationSec: 100 }, at(14), 1),
      );
    }
    const afternoon = buildListeningRecapCard(history, { nowMs: NOW_MS });
    expect(afternoon.persona).toEqual({
      id: "afternoon_drifter",
      title: "Afternoon Drifter",
      subtitle: "Peak listening around 2 PM",
    });

    const eveningHistory = history.map((entry) => ({ ...entry, playedAtMs: at(18) }));
    const evening = buildListeningRecapCard(eveningHistory, { nowMs: NOW_MS });
    expect(evening.persona).toEqual({
      id: "evening_regular",
      title: "Evening Regular",
      subtitle: "Peak listening around 6 PM",
    });
  });
});

describe("streak badge", () => {
  it("earns a badge for a real active streak including today", () => {
    const history = [
      makeEntry({ videoId: "today", durationSec: 100 }, NOW_MS - HOUR_MS, 1),
      makeEntry({ videoId: "yesterday", durationSec: 100 }, NOW_MS - DAY_MS - HOUR_MS, 1),
    ];
    const card = buildListeningRecapCard(history, { nowMs: NOW_MS });
    expect(card.streak).toEqual({
      currentDays: 2,
      longestDays: 2,
      activeToday: true,
      activeDays: 2,
      earned: true,
      label: "2-day streak",
      detail: "Best: 2 days",
    });
    expect(card.shareText).toContain("Streak: 2-day streak (best 2d)");
  });

  it("keeps a streak alive through yesterday without marking active today", () => {
    const history = [
      makeEntry({ videoId: "y", durationSec: 100 }, NOW_MS - DAY_MS - HOUR_MS, 1),
      makeEntry({ videoId: "y2", durationSec: 100 }, NOW_MS - 2 * DAY_MS - HOUR_MS, 1),
    ];
    const card = buildListeningRecapCard(history, { nowMs: NOW_MS });
    expect(card.streak.currentDays).toBe(2);
    expect(card.streak.longestDays).toBe(2);
    expect(card.streak.activeToday).toBe(false);
    expect(card.streak.earned).toBe(true);
    expect(card.streak.label).toBe("2-day streak");
  });

  it("reports a broken current streak honestly with the real longest streak", () => {
    const history = [
      makeEntry({ videoId: "d3", durationSec: 100 }, NOW_MS - 3 * DAY_MS - HOUR_MS, 1),
      makeEntry({ videoId: "d4", durationSec: 100 }, NOW_MS - 4 * DAY_MS - HOUR_MS, 1),
    ];
    const card = buildListeningRecapCard(history, { nowMs: NOW_MS });
    expect(card.streak).toEqual({
      currentDays: 0,
      longestDays: 2,
      activeToday: false,
      activeDays: 2,
      earned: false,
      label: "No active streak",
      detail: "Best: 2 days",
    });
    expect(card.shareText).not.toContain("Streak:");
  });

  it("uses timezone offset when deciding local active days", () => {
    const nowUtc = Date.UTC(2026, 11, 15, 0, 30, 0);
    const lateEntry = Date.UTC(2026, 11, 13, 23, 30, 0);
    const history = [makeEntry({ videoId: "late", durationSec: 100 }, lateEntry, 1)];

    const utc = buildListeningRecapCard(history, { nowMs: nowUtc, timezoneOffsetMinutes: 0 });
    expect(utc.streak.currentDays).toBe(0);
    expect(utc.streak.longestDays).toBe(1);

    const shifted = buildListeningRecapCard(history, { nowMs: nowUtc, timezoneOffsetMinutes: 60 });
    expect(shifted.streak.currentDays).toBe(1);
    expect(shifted.streak.longestDays).toBe(1);
    expect(shifted.streak.activeToday).toBe(false);
  });

  it("keeps the streak truthful when the recap period itself has no data", () => {
    // Dec 1 2026: the December period has no plays, but yesterday (Nov 30) keeps a 1-day streak alive.
    const nowDec1 = Date.UTC(2026, 11, 1, 12, 0, 0);
    const history = [
      makeEntry({ videoId: "yesterday", durationSec: 100 }, Date.UTC(2026, 10, 30, 12, 0, 0), 1),
    ];
    const card = buildListeningRecapCard(history, { period: "monthly", nowMs: nowDec1 });
    expect(card.hasData).toBe(false);
    expect(card.shareText).toBe("");
    expect(card.streak.currentDays).toBe(1);
    expect(card.streak.earned).toBe(true);
    expect(card.streak.activeToday).toBe(false);
  });
});

describe("share text", () => {
  it("contains only real data lines and matches formatRecapShareText", () => {
    const history = [
      makeEntry({ videoId: "a", artist: "Alpha", artistId: "a", durationSec: 300, artworkUrl: "https://img/a" }, NOW_MS - HOUR_MS, 2, { genre: "Pop" }),
      makeEntry({ videoId: "b", artist: "Beta", artistId: "b", durationSec: 180 }, NOW_MS - 2 * HOUR_MS, 1, { genre: "Rock" }),
    ];
    const card = buildListeningRecapCard(history, { period: "monthly", nowMs: NOW_MS });
    expect(card.hasData).toBe(true);
    expect(card.persona?.id).toBe("early_bird");
    expect(formatRecapShareText(card)).toBe(card.shareText);
    expect(card.shareText).toContain("December 2026 listening recap");
    expect(card.shareText).toContain("Early Bird");
    expect(card.shareText).toContain("Top artist: Alpha · 2 plays");
    expect(card.shareText).toContain("Top genre: Pop ·");
    expect(card.shareText).toContain("Peak hour: 11 AM · Morning");
    expect(card.shareText).toContain("Streak: 1-day streak (best 1d)");
    expect(card.shareText).toContain("across 3 plays");
    expect(card.shareText).not.toContain("undefined");
    expect(card.shareText).not.toContain("0 plays");
  });

  it("returns an empty share string when there is no period data", () => {
    const card = buildListeningRecapCard([], { nowMs: NOW_MS });
    expect(card.shareText).toBe("");
    expect(formatRecapShareText(card)).toBe("");
    expect(formatRecapShareText(null as unknown as ReturnType<typeof buildListeningRecapCard>)).toBe("");
  });
});

describe("shareable monthly recap personas", () => {
  it("qualifies Genre Devotee at exactly 50% and shares the persona title first", () => {
    const history = [
      makeEntry({ videoId: "g1", artist: "A1", artistId: "a1", durationSec: 100 }, at(14), 1, { genre: "Jazz" }),
      makeEntry({ videoId: "g2", artist: "A2", artistId: "a2", durationSec: 100 }, at(15), 1),
    ];
    const card = buildMonthlyRecapCard(history, { nowMs: NOW_MS });
    expect(card.persona).toEqual({
      id: "genre_devotee",
      title: "Jazz Devotee",
      subtitle: "50% of your listening",
    });
    const lines = card.shareText.split("\n");
    expect(lines[0]).toBe("December 2026 listening recap");
    expect(lines[1]).toBe("Jazz Devotee");
    expect(card.shareText).toContain("Top genre: Jazz · 50%");
    expect(formatRecapShareText(card)).toBe(card.shareText);
  });

  it("falls through to Loyal Listener when the top genre is under 50% and one artist dominates", () => {
    const history = [
      makeEntry({ videoId: "a1", artist: "Solo", artistId: "solo", durationSec: 100 }, at(14), 1, { genre: "Jazz" }),
      makeEntry({ videoId: "a2", artist: "Solo", artistId: "solo", durationSec: 100 }, at(14), 1, { genre: "Rock" }),
      makeEntry({ videoId: "a3", artist: "Solo", artistId: "solo", durationSec: 100 }, at(14), 1, { genre: "Pop" }),
    ];
    const card = buildMonthlyRecapCard(history, { nowMs: NOW_MS });
    expect(card.topGenre?.label).toBe("Jazz");
    expect(card.topGenre?.sharePct).toBe(33.3);
    expect(card.persona).toEqual({
      id: "loyal_listener",
      title: "Loyal Listener",
      subtitle: "100% of listening to Solo",
    });
    expect(card.shareText).toContain("Top genre: Jazz · 33.3%");
    expect(card.shareText).toContain("Loyal Listener");
  });

  it("prefers the real peak-hour persona over genre and artist dominance", () => {
    const history = [
      makeEntry({ videoId: "n1", artist: "Solo", artistId: "solo", durationSec: 100 }, at(23), 1, { genre: "Jazz" }),
      makeEntry({ videoId: "n2", artist: "Solo", artistId: "solo", durationSec: 100 }, at(23), 1, { genre: "Jazz" }),
    ];
    const card = buildMonthlyRecapCard(history, { nowMs: NOW_MS });
    expect(card.persona).toEqual({
      id: "night_owl",
      title: "Night Owl",
      subtitle: "Peak listening around 11 PM",
    });
    expect(card.shareText.split("\n")[1]).toBe("Night Owl");
    expect(card.shareText).toContain("Peak hour: 11 PM · Late night");
  });

  it("maps every hour of the day to a deterministic truthful persona", () => {
    for (let hour = 0; hour < 24; hour += 1) {
      const history = [0, 1, 2, 3].map((i) =>
        makeEntry(
          { videoId: `h${hour}-${i}`, artist: `Artist ${i}`, artistId: `a${i}`, durationSec: 100 },
          at(hour),
          1,
        ),
      );
      const card = buildMonthlyRecapCard(history, { nowMs: NOW_MS });
      const expected =
        hour >= 21 || hour <= 4
          ? "night_owl"
          : hour >= 5 && hour <= 11
            ? "early_bird"
            : hour >= 12 && hour <= 16
              ? "afternoon_drifter"
              : "evening_regular";
      expect(card.peakHour?.hour).toBe(hour);
      expect(card.persona?.id).toBe(expected);
      expect(card.persona?.subtitle).toBe(`Peak listening around ${card.peakHour?.label}`);
      expect(card.shareText.split("\n")[1]).toBe(card.persona?.title);
    }
  });
});

describe("year-boundary monthly and seasonal personas", () => {
  it("keeps December and January monthly recaps isolated across the calendar year", () => {
    const history = [
      makeEntry({ videoId: "dec", artist: "DecArtist", artistId: "d", durationSec: 100 }, Date.UTC(2025, 11, 31, 23, 30), 1),
      makeEntry({ videoId: "jan", artist: "JanArtist", artistId: "j", durationSec: 200 }, Date.UTC(2026, 0, 1, 0, 30), 1),
    ];

    const jan = buildMonthlyRecapCard(history, { nowMs: Date.UTC(2026, 0, 10, 12) });
    expect(jan.periodId).toBe("monthly:2026-01");
    expect(jan.periodLabel).toBe("January 2026");
    expect(jan.totalPlays).toBe(1);
    expect(jan.uniqueTracks).toBe(1);
    expect(jan.topArtist?.name).toBe("JanArtist");
    expect(jan.persona?.id).toBe("night_owl");
    expect(jan.shareText).toContain("January 2026 listening recap");
    expect(jan.shareText).not.toContain("December 2025");

    const dec = buildMonthlyRecapCard(history, { nowMs: Date.UTC(2025, 11, 31, 23, 59) });
    expect(dec.periodId).toBe("monthly:2025-12");
    expect(dec.periodLabel).toBe("December 2025");
    expect(dec.totalPlays).toBe(1);
    expect(dec.uniqueTracks).toBe(1);
    expect(dec.topArtist?.name).toBe("DecArtist");
    expect(dec.persona?.id).toBe("night_owl");
    expect(dec.shareText).toContain("December 2025 listening recap");
    expect(dec.shareText).not.toContain("January 2026");
  });

  it("shares a seasonal persona labelled with the cross-year anchor year", () => {
    const nowFeb = Date.UTC(2026, 1, 10, 12);
    const history: Array<Record<string, unknown>> = [];
    for (let i = 0; i < 5; i += 1) {
      history.push(
        makeEntry(
          { videoId: `dec-${i}`, artist: `Artist ${i}`, artistId: `a${i}`, durationSec: 100 },
          Date.UTC(2025, 11, 20, 14),
          1,
        ),
      );
    }
    for (let i = 5; i < 10; i += 1) {
      history.push(
        makeEntry(
          { videoId: `feb-${i}`, artist: `Artist ${i}`, artistId: `a${i}`, durationSec: 100 },
          Date.UTC(2026, 1, 5, 14),
          1,
        ),
      );
    }
    const card = buildSeasonalRecapCard(history, { nowMs: nowFeb });
    expect(card.periodId).toBe("seasonal:2025-winter");
    expect(card.periodLabel).toBe("Winter 2025");
    expect(card.totalPlays).toBe(10);
    expect(card.uniqueArtists).toBe(10);
    expect(card.persona).toEqual({
      id: "artist_explorer",
      title: "Artist Explorer",
      subtitle: "10 artists in Winter 2025",
    });
    expect(card.shareText).toContain("Winter 2025 listening recap");
    expect(card.shareText).toContain("Artist Explorer");
    expect(card.shareText).toContain("across 10 plays");
  });
});

describe("zero-history and degenerate input edge cases", () => {
  it("returns the same truthful empty card for undefined, null and non-array history", () => {
    for (const value of [undefined, null, 0, "history", {}, { length: 2 }]) {
      const card = buildListeningRecapCard(value as unknown as unknown[], { nowMs: NOW_MS });
      expectNoFakeData(card);
      expect(card.periodId).toBe("monthly:2026-12");
      expect(formatRecapShareText(card)).toBe("");
    }
  });

  it("returns an empty seasonal card for empty history", () => {
    const card = buildSeasonalRecapCard([], { nowMs: NOW_MS });
    expect(card.periodKind).toBe("seasonal");
    expect(card.periodId).toBe("seasonal:2026-winter");
    expect(card.periodLabel).toBe("Winter 2026");
    expectNoFakeData(card);
  });

  it("treats future-only plays as zero history for the recap card", () => {
    const future = [
      makeEntry({ videoId: "f1", durationSec: 100 }, NOW_MS + HOUR_MS, 2, { genre: "Pop" }),
      makeEntry({ videoId: "f2", durationSec: 100 }, Date.UTC(2027, 0, 1, 0, 0), 1),
    ];
    const card = buildListeningRecapCard(future, { nowMs: NOW_MS });
    expectNoFakeData(card);
    expect(card.streak).toEqual({
      currentDays: 0,
      longestDays: 0,
      activeToday: false,
      activeDays: 0,
      earned: false,
      label: "No active streak",
      detail: "No plays yet",
    });
  });

  it("accepts missing or malformed options without throwing", () => {
    for (const opts of [undefined, null, "bogus", 42, { nowMs: "today" }]) {
      const card = buildMonthlyRecapCard([], opts as never);
      expectNoFakeData(card);
      expect(card.periodKind).toBe("monthly");
      expect(Number.isFinite(card.nowMs)).toBe(true);
      expect(card.periodLabel.length).toBeGreaterThan(0);
    }
  });

  it("keeps zero-length plays truthful without inventing minutes", () => {
    const history = [
      makeEntry({ videoId: "z", artist: "Solo", artistId: "solo", durationSec: 0 }, at(14), 1),
    ];
    const card = buildListeningRecapCard(history, { nowMs: NOW_MS });
    expect(card.hasData).toBe(true);
    expect(card.totalPlays).toBe(1);
    expect(card.totalSeconds).toBe(0);
    expect(card.totalMinutes).toBe(0);
    expect(card.peakHour).toEqual({
      hour: 14,
      label: "2 PM",
      dayPeriod: "Afternoon",
      playCount: 1,
      totalSeconds: 0,
    });
    expect(card.topArtist?.minutes).toBe(0);
    expect(card.topArtist?.sharePct).toBe(100);
    expect(card.shareText).toContain("0m across 1 play");
    expect(card.shareText).not.toContain("NaN");
    expect(card.shareText).not.toContain("undefined");
  });
});

describe("immutability", () => {
  it("never mutates the input history, entries or tracks", () => {
    const history = [
      {
        track: { ...makeTrack({ videoId: "b", artist: "B", artistId: "b", durationSec: 120 }), genre: "Pop" },
        playedAtMs: NOW_MS - HOUR_MS,
        playCount: 2,
        genre: "Pop",
      },
      makeEntry({ videoId: "a", artist: "A", artistId: "a", durationSec: 100 }, NOW_MS - 2 * HOUR_MS, 1),
    ];
    const snapshot = JSON.parse(JSON.stringify(history));
    const refs = history.slice();
    buildListeningRecapCard(history, { period: "monthly", nowMs: NOW_MS, timezoneOffsetMinutes: 330 });
    buildListeningRecapCard(history, { period: "seasonal", nowMs: NOW_MS });
    expect(history).toEqual(snapshot);
    expect(history[0]).toBe(refs[0]);
    expect(history[1]).toBe(refs[1]);
  });
});

describe("listening recap adversarial regressions", () => {
  it("keeps period boundaries finite for extreme now and timezone offsets", () => {
    const hugeNow = resolveRecapPeriod("monthly", 1e308, 0);
    expect(Number.isFinite(hugeNow.startMs)).toBe(true);
    expect(Number.isFinite(hugeNow.endMs)).toBe(true);
    expect(hugeNow.label).not.toContain("NaN");
    expect(hugeNow.label).not.toContain("undefined");

    const hugeOffset = resolveRecapPeriod("seasonal", NOW_MS, 1e308);
    expect(Number.isFinite(hugeOffset.startMs)).toBe(true);
    expect(Number.isFinite(hugeOffset.endMs)).toBe(true);
    expect(hugeOffset.label).not.toContain("NaN");

    const card = buildListeningRecapCard(
      [{ track: { videoId: "a", title: "A", artist: "B" }, playedAtMs: Date.UTC(2020, 0, 1), playCount: 2 }],
      { nowMs: 1e308, timezoneOffsetMinutes: 1e308 },
    );
    expect(Number.isFinite(card.periodStartMs)).toBe(true);
    expect(Number.isFinite(card.periodEndMs)).toBe(true);
    expect(card.periodLabel).not.toContain("NaN");
    expect(card.periodLabel).not.toContain("undefined");
    expect(card.hasData).toBe(false);
  });

  it("caps huge playCount and durations to finite values and rejects invalid timestamps", () => {
    const card = buildListeningRecapCard(
      [{
        track: { videoId: "a", title: "A", artist: "B", durationSec: 1e308 },
        playedAtMs: NOW_MS - HOUR_MS,
        playCount: 1e308,
      }],
      { nowMs: NOW_MS },
    );
    expect(card.hasData).toBe(true);
    expect(Number.isFinite(card.totalPlays)).toBe(true);
    expect(Number.isFinite(card.totalSeconds)).toBe(true);
    expect(Number.isFinite(card.totalMinutes)).toBe(true);
    expect(card.shareText).not.toContain("Infinity");
    expect(card.shareText).not.toContain("NaN");

    const future = buildListeningRecapCard(
      [{ track: { videoId: "b", title: "B", artist: "C" }, playedAtMs: 1e308, playCount: 1 }],
      { nowMs: NOW_MS },
    );
    expect(future.hasData).toBe(false);
  });
});
