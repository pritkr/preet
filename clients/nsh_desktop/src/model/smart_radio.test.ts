import { describe, expect, it } from "bun:test";
import type { Track } from "./player_model";
import {
  normalizePrimaryArtistKey,
  rankSmartRadioCandidates,
  selectNextSmartRadioTrack,
  type RankedRadioCandidate,
  type SmartRadioHistoryItem,
  type SmartRadioOptions,
} from "./smart_radio";

function mkTrack(videoId: string, artist: string, extra: Partial<Track> = {}): Track {
  return { videoId, title: `Title ${videoId}`, artist, ...extra };
}

function byVideoId(ranked: readonly RankedRadioCandidate[]): Map<string, RankedRadioCandidate> {
  return new Map(ranked.map((entry) => [entry.track.videoId, entry]));
}

describe("normalizePrimaryArtistKey", () => {
  it("returns empty string for missing or malformed tracks", () => {
    expect(normalizePrimaryArtistKey(null)).toBe("");
    expect(normalizePrimaryArtistKey(undefined)).toBe("");
    expect(normalizePrimaryArtistKey({} as unknown as Track)).toBe("");
    expect(normalizePrimaryArtistKey({ videoId: "v", title: "t", artist: 42 } as unknown as Track)).toBe("");
    expect(
      normalizePrimaryArtistKey({ videoId: "v", title: "t", artist: "   ", artistId: "   " } as unknown as Track),
    ).toBe("");
  });

  it("prefers a trimmed lowercased artistId when non-empty", () => {
    const track = { videoId: "v", title: "t", artist: "Artist A feat. Artist B", artistId: "  UC123  " };
    expect(normalizePrimaryArtistKey(track)).toBe("uc123");
  });

  it("falls back to the normalized primary artist name", () => {
    const fallback = { videoId: "v", title: "t", artist: "Artist A feat. Artist B", artistId: "   " };
    expect(normalizePrimaryArtistKey(fallback)).toBe("artist a");
    expect(normalizePrimaryArtistKey({ videoId: "v", title: "t", artist: "  Artist   A  " })).toBe("artist a");
  });

  it("splits common featuring separators predictably", () => {
    expect(normalizePrimaryArtistKey(mkTrack("v", "Artist A feat. Artist B"))).toBe("artist a");
    expect(normalizePrimaryArtistKey(mkTrack("v", "Artist A ft. B"))).toBe("artist a");
    expect(normalizePrimaryArtistKey(mkTrack("v", "Artist A, Artist B"))).toBe("artist a");
    expect(normalizePrimaryArtistKey(mkTrack("v", "Artist A & Artist B"))).toBe("artist a");
    expect(normalizePrimaryArtistKey(mkTrack("v", "Artist A x Artist B"))).toBe("artist a");
    expect(normalizePrimaryArtistKey(mkTrack("v", "Artist A X Artist B"))).toBe("artist a");
  });

  it("does not split names where x belongs to the word", () => {
    expect(normalizePrimaryArtistKey(mkTrack("v", "The xx"))).toBe("the xx");
    expect(normalizePrimaryArtistKey(mkTrack("v", "X Ambassadors"))).toBe("x ambassadors");
    expect(normalizePrimaryArtistKey(mkTrack("v", "Maxwell"))).toBe("maxwell");
  });
});

describe("rankSmartRadioCandidates: back-to-back artist guard", () => {
  it("never picks the most recent artist first when another artist exists", () => {
    const history = [mkTrack("h-a", "Artist A")];
    const candidates = [
      mkTrack("a1", "Artist A"),
      mkTrack("b1", "Artist B"),
      mkTrack("c1", "Artist C"),
    ];
    const ranked = rankSmartRadioCandidates(candidates, history);
    expect(ranked).toHaveLength(3);
    expect(ranked[0].primaryArtistKey).not.toBe("artist a");
    expect(ranked[0].track.videoId).not.toBe("a1");
    expect(selectNextSmartRadioTrack(candidates, history)!.artist).not.toBe("Artist A");
  });

  it("skips a whole cluster of recent-artist candidates at the top", () => {
    const history = [mkTrack("h-a", "Artist A")];
    const candidates = [
      mkTrack("a1", "Artist A"),
      mkTrack("a2", "Artist A"),
      mkTrack("b1", "Artist B"),
    ];
    const ranked = rankSmartRadioCandidates(candidates, history);
    expect(ranked[0].primaryArtistKey).toBe("artist b");
    expect(ranked[0].track.videoId).toBe("b1");
  });

  it("prefers the least recently played artist among a closed cooldown set", () => {
    const history = [
      mkTrack("h-a", "Artist A"),
      mkTrack("h-b", "Artist B"),
      mkTrack("h-c", "Artist C"),
    ];
    const candidates = [
      mkTrack("a1", "Artist A"),
      mkTrack("b1", "Artist B"),
      mkTrack("c1", "Artist C"),
    ];
    const ranked = rankSmartRadioCandidates(candidates, history);
    expect(ranked[0].primaryArtistKey).toBe("artist c");
    expect(ranked[0].primaryArtistKey).not.toBe("artist a");
    expect(byVideoId(ranked).get("b1")!.score).toBeGreaterThan(byVideoId(ranked).get("a1")!.score);
  });

  it("promotes a penalized but non-suppressed alternative over the top artist", () => {
    // a1 outranks b-long on raw score (less cooldown + no duration penalty),
    // but the guard must still promote b-long as the only other artist.
    const seedTrack = mkTrack("seed", "Seed Artist", { durationSec: 200 });
    const history = [
      mkTrack("h-a", "Artist A"),
      mkTrack("h-b", "Artist B"),
      mkTrack("h-c", "Artist C"),
    ];
    const candidates = [
      mkTrack("a1", "Artist A", { durationSec: 200 }),
      mkTrack("b-long", "Artist B", { durationSec: 9000 }),
    ];
    const ranked = rankSmartRadioCandidates(candidates, history, { seedTrack });
    expect(ranked[0].track.videoId).toBe("b-long");
    expect(ranked[0].penalizedForDuration).toBe(true);
    expect(ranked[0].penalizedForArtistCooldown).toBe(true);
    expect(ranked[1].track.videoId).toBe("a1");
  });

  it("keeps the same artist only when no other non-suppressed artist exists", () => {
    const history = [mkTrack("h-a", "Artist A"), mkTrack("b1", "Artist B")];
    const candidates = [mkTrack("a1", "Artist A"), mkTrack("b1", "Artist B")];
    // "Artist A" is most recent, but b1 is suppressed by videoId.
    const ranked = rankSmartRadioCandidates(candidates, history);
    expect(ranked[0].track.videoId).toBe("a1");
    expect(ranked[0].suppressedForRecentTrack).toBe(false);
    expect(byVideoId(ranked).get("b1")!.suppressedForRecentTrack).toBe(true);
  });

  it("returns the recent artist when every candidate shares it", () => {
    const history = [mkTrack("h-a", "Artist A")];
    const candidates = [mkTrack("a1", "Artist A"), mkTrack("a2", "Artist A")];
    const ranked = rankSmartRadioCandidates(candidates, history);
    expect(ranked).toHaveLength(2);
    expect(ranked[0].primaryArtistKey).toBe("artist a");
  });
});

describe("rankSmartRadioCandidates: exact-track suppression", () => {
  const history = Array.from({ length: 16 }, (_, index) => mkTrack(`h${index}`, `Hist Artist ${index}`));

  it("suppresses exact videoIds inside the last 15 history entries only", () => {
    const candidates = [
      mkTrack("h0", "Cand Artist 0"),
      mkTrack("h14", "Cand Artist 14"),
      mkTrack("h15", "Cand Artist 15"),
      mkTrack("fresh1", "Cand Artist F1"),
      mkTrack("fresh2", "Cand Artist F2"),
    ];
    const ranked = rankSmartRadioCandidates(candidates, history);
    const flags = byVideoId(ranked);

    expect(flags.get("h0")!.suppressedForRecentTrack).toBe(true);
    expect(flags.get("h14")!.suppressedForRecentTrack).toBe(true);
    expect(flags.get("h15")!.suppressedForRecentTrack).toBe(false);
    expect(flags.get("fresh1")!.suppressedForRecentTrack).toBe(false);
    expect(flags.get("fresh2")!.suppressedForRecentTrack).toBe(false);

    expect(ranked).toHaveLength(5);
    expect(ranked.slice(0, 3).every((entry) => !entry.suppressedForRecentTrack)).toBe(true);
    expect(ranked.slice(3).every((entry) => entry.suppressedForRecentTrack)).toBe(true);
  });

  it("honors a custom suppression window", () => {
    const shortHistory = Array.from({ length: 5 }, (_, index) => mkTrack(`h${index}`, `Hist ${index}`));
    const candidates = Array.from({ length: 5 }, (_, index) => mkTrack(`h${index}`, `Cand ${index}`));
    const flags = byVideoId(rankSmartRadioCandidates(candidates, shortHistory, { trackSuppressionWindow: 3 }));
    expect(flags.get("h0")!.suppressedForRecentTrack).toBe(true);
    expect(flags.get("h1")!.suppressedForRecentTrack).toBe(true);
    expect(flags.get("h2")!.suppressedForRecentTrack).toBe(true);
    expect(flags.get("h3")!.suppressedForRecentTrack).toBe(false);
    expect(flags.get("h4")!.suppressedForRecentTrack).toBe(false);
  });

  it("falls back to suppressed tracks when the whole pool is suppressed", () => {
    const s1 = mkTrack("s1", "Artist S1");
    const s2 = mkTrack("s2", "Artist S2");
    const s3 = mkTrack("s3", "Artist S3");
    const candidates = [s1, s2, s3];
    const ranked = rankSmartRadioCandidates(candidates, candidates);

    expect(ranked).toHaveLength(3);
    expect(ranked.every((entry) => entry.suppressedForRecentTrack)).toBe(true);
    expect(ranked[0].track.videoId).toBe("s3");
    const next = selectNextSmartRadioTrack(candidates, candidates);
    expect(next).not.toBeNull();
    expect(next).toBe(ranked[0].track);
    expect(["s1", "s2", "s3"]).toContain(next!.videoId);
  });

  it("still returns a suppressed single candidate instead of null", () => {
    const only = mkTrack("only", "Only Artist");
    const ranked = rankSmartRadioCandidates([only], [only]);
    expect(ranked).toHaveLength(1);
    expect(ranked[0].suppressedForRecentTrack).toBe(true);
    expect(selectNextSmartRadioTrack([only], [only])).toBe(only);
  });
});

describe("rankSmartRadioCandidates: artist cooldown window", () => {
  const history = [
    mkTrack("hA", "Artist A"),
    mkTrack("hB", "Artist B"),
    mkTrack("hC", "Artist C"),
    mkTrack("hD", "Artist D"),
  ];
  const candidates = [
    mkTrack("cA", "Artist A"),
    mkTrack("cB", "Artist B"),
    mkTrack("cC", "Artist C"),
    mkTrack("cD", "Artist D"),
    mkTrack("cE", "Artist E"),
  ];

  it("penalizes artists from the last 3 history entries by default", () => {
    const flags = byVideoId(rankSmartRadioCandidates(candidates, history));
    expect(flags.get("cA")!.penalizedForArtistCooldown).toBe(true);
    expect(flags.get("cB")!.penalizedForArtistCooldown).toBe(true);
    expect(flags.get("cC")!.penalizedForArtistCooldown).toBe(true);
    expect(flags.get("cD")!.penalizedForArtistCooldown).toBe(false);
    expect(flags.get("cE")!.penalizedForArtistCooldown).toBe(false);
  });

  it("honors custom cooldown windows including zero", () => {
    const tight = byVideoId(rankSmartRadioCandidates(candidates, history, { artistCooldownWindow: 1 }));
    expect(tight.get("cA")!.penalizedForArtistCooldown).toBe(true);
    expect(tight.get("cB")!.penalizedForArtistCooldown).toBe(false);
    expect(tight.get("cC")!.penalizedForArtistCooldown).toBe(false);

    const none = rankSmartRadioCandidates(candidates, history, { artistCooldownWindow: 0 });
    expect(none.every((entry) => !entry.penalizedForArtistCooldown)).toBe(true);
  });

  it("penalizes the most recent artist more strongly than older ones", () => {
    const ranked = rankSmartRadioCandidates(
      [mkTrack("a1", "Artist A"), mkTrack("b1", "Artist B")],
      [mkTrack("hA", "Artist A"), mkTrack("hB", "Artist B")],
    );
    const flags = byVideoId(ranked);
    expect(flags.get("a1")!.penalizedForArtistCooldown).toBe(true);
    expect(flags.get("b1")!.penalizedForArtistCooldown).toBe(true);
    expect(flags.get("b1")!.score).toBeGreaterThan(flags.get("a1")!.score);
    expect(ranked[0].track.videoId).toBe("b1");
  });

  it("matches artists case-insensitively and by artistId when present", () => {
    const ranked = rankSmartRadioCandidates(
      [mkTrack("c1", "whatever", { artistId: "uc1" })],
      [{ videoId: "h1", title: "H", artist: "Different Name", artistId: "UC1" }],
    );
    expect(ranked[0].primaryArtistKey).toBe("uc1");
    expect(ranked[0].penalizedForArtistCooldown).toBe(true);

    const byName = rankSmartRadioCandidates(
      [mkTrack("c1", "artist a")],
      [mkTrack("h1", "Artist A")],
    );
    expect(byName[0].primaryArtistKey).toBe("artist a");
    expect(byName[0].penalizedForArtistCooldown).toBe(true);
  });
});

describe("rankSmartRadioCandidates: exploration knob", () => {
  const history = [
    mkTrack("r0", "Recent Artist"),
    mkTrack("r1", "Other B"),
    mkTrack("r2", "Other C"),
    mkTrack("r3", "Familiar Artist"),
  ];
  const candidates = [
    mkTrack("fam", "Familiar Artist", { durationSec: 200 }),
    mkTrack("nov", "Brand New Artist", { durationSec: 200 }),
  ];

  it("favors the familiar top-rank track at exploration 0", () => {
    const ranked = rankSmartRadioCandidates(candidates, history, { exploration: 0 });
    expect(ranked[0].track.videoId).toBe("fam");
    const flags = byVideoId(ranked);
    expect(flags.get("fam")!.novelArtist).toBe(false);
    expect(flags.get("nov")!.novelArtist).toBe(true);
  });

  it("strongly boosts novel artists at exploration 1", () => {
    const ranked = rankSmartRadioCandidates(candidates, history, { exploration: 1 });
    expect(ranked[0].track.videoId).toBe("nov");
    expect(ranked[0].novelArtist).toBe(true);
  });

  it("clamps exploration and defaults malformed values to 0.35", () => {
    const familiar = rankSmartRadioCandidates(candidates, history, { exploration: 0 });
    const discovery = rankSmartRadioCandidates(candidates, history, { exploration: 1 });
    expect(rankSmartRadioCandidates(candidates, history, { exploration: -3 })).toEqual(familiar);
    expect(rankSmartRadioCandidates(candidates, history, { exploration: 4 })).toEqual(discovery);

    const explicitDefault = rankSmartRadioCandidates(candidates, history, { exploration: 0.35 });
    const omitted = rankSmartRadioCandidates(candidates, history);
    expect(omitted).toEqual(explicitDefault);
    expect(rankSmartRadioCandidates(candidates, history, { exploration: Number.NaN })).toEqual(explicitDefault);
  });
});

describe("rankSmartRadioCandidates: duration sanity guard", () => {
  const live = mkTrack("live", "Live Band", { durationSec: 7200 });
  const short = mkTrack("short", "Short Artist", { durationSec: 210 });

  it("avoids two-hour live sets for a three-minute song seed", () => {
    const seedTrack = mkTrack("seed", "Seed Artist", { durationSec: 180 });
    const ranked = rankSmartRadioCandidates([live, short], [], { seedTrack });
    const flags = byVideoId(ranked);
    expect(flags.get("live")!.penalizedForDuration).toBe(true);
    expect(flags.get("short")!.penalizedForDuration).toBe(false);
    expect(ranked[0].track.videoId).toBe("short");
  });

  it("allows long-form tracks when the seed is long-form", () => {
    const seedTrack = mkTrack("seed-long", "Seed Artist", { durationSec: 3600 });
    const ranked = rankSmartRadioCandidates([live, short], [], { seedTrack });
    const flags = byVideoId(ranked);
    expect(flags.get("live")!.penalizedForDuration).toBe(false);
    expect(flags.get("short")!.penalizedForDuration).toBe(false);
    expect(ranked[0].track.videoId).toBe("live");
  });

  it("treats missing, non-finite, or boundary seed durations as standard (not long-form)", () => {
    const expectPenalized = (seedTrack: Track | null | undefined) => {
      const flags = byVideoId(rankSmartRadioCandidates([live], [], { seedTrack }));
      expect(flags.get("live")!.penalizedForDuration).toBe(true);
    };
    expectPenalized(null);
    expectPenalized(undefined);
    expectPenalized(mkTrack("seed-no-duration", "Seed Artist"));
    expectPenalized(mkTrack("seed-nan", "Seed Artist", { durationSec: Number.NaN }));
    expectPenalized(mkTrack("seed-edge", "Seed Artist", { durationSec: 720 }));

    const longFlags = byVideoId(
      rankSmartRadioCandidates([live], [], { seedTrack: mkTrack("seed-over", "Seed Artist", { durationSec: 720.5 }) }),
    );
    expect(longFlags.get("live")!.penalizedForDuration).toBe(false);
  });

  it("applies the strict > boundary and ignores malformed candidate durations", () => {
    const atBoundary = mkTrack("at-720", "Artist 720", { durationSec: 720 });
    const overBoundary = mkTrack("over-720", "Artist Over", { durationSec: 720.5 });
    const missing = mkTrack("missing-dur", "Artist Missing");
    const nanDur = mkTrack("nan-dur", "Artist NaN", { durationSec: Number.NaN });
    const seedTrack = mkTrack("seed", "Seed Artist", { durationSec: 180 });
    const flags = byVideoId(
      rankSmartRadioCandidates([atBoundary, overBoundary, missing, nanDur], [], { seedTrack }),
    );
    expect(flags.get("at-720")!.penalizedForDuration).toBe(false);
    expect(flags.get("over-720")!.penalizedForDuration).toBe(true);
    expect(flags.get("missing-dur")!.penalizedForDuration).toBe(false);
    expect(flags.get("nan-dur")!.penalizedForDuration).toBe(false);
  });

  it("honors a custom maxStandardDurationSec threshold", () => {
    const generous = byVideoId(
      rankSmartRadioCandidates([live], [], {
        seedTrack: mkTrack("seed", "Seed Artist", { durationSec: 200 }),
        maxStandardDurationSec: 10000,
      }),
    );
    expect(generous.get("live")!.penalizedForDuration).toBe(false);

    const strict = byVideoId(
      rankSmartRadioCandidates([live], [], {
        seedTrack: mkTrack("seed", "Seed Artist", { durationSec: 30 }),
        maxStandardDurationSec: 60,
      }),
    );
    expect(strict.get("live")!.penalizedForDuration).toBe(true);
  });
});

describe("rankSmartRadioCandidates: recency, determinism, and purity", () => {
  it("orders history by playedAtMs (newest first) when timestamps are present", () => {
    const older = mkTrack("older", "Older Artist");
    const middle = mkTrack("middle", "Middle Artist");
    const newest = mkTrack("newest", "Newest Artist");
    const history: SmartRadioHistoryItem[] = [
      { track: older, playedAtMs: 1000 },
      { track: newest, playedAtMs: 3000 },
      { track: middle, playedAtMs: 2000 },
    ];
    const candidates = [
      mkTrack("newest", "Newest Artist"),
      mkTrack("older", "Older Artist"),
      mkTrack("fresh", "Fresh Artist"),
    ];
    const ranked = rankSmartRadioCandidates(candidates, history, {
      artistCooldownWindow: 1,
      trackSuppressionWindow: 1,
    });
    const flags = byVideoId(ranked);
    expect(flags.get("newest")!.suppressedForRecentTrack).toBe(true);
    expect(flags.get("newest")!.penalizedForArtistCooldown).toBe(true);
    expect(flags.get("older")!.suppressedForRecentTrack).toBe(false);
    expect(flags.get("older")!.penalizedForArtistCooldown).toBe(false);
    expect(ranked[0].track.videoId).toBe("fresh");
  });

  it("treats index 0 as most recent when no playedAtMs is provided", () => {
    const history = [mkTrack("h0", "First Artist"), mkTrack("h1", "Second Artist")];
    const flags = byVideoId(
      rankSmartRadioCandidates([mkTrack("c0", "First Artist"), mkTrack("c1", "Second Artist")], history, {
        artistCooldownWindow: 1,
        trackSuppressionWindow: 1,
      }),
    );
    expect(flags.get("c0")!.penalizedForArtistCooldown).toBe(true);
    expect(flags.get("c1")!.penalizedForArtistCooldown).toBe(false);
  });

  it("is deterministic under a fixed seed and never mutates inputs", () => {
    const t0 = Object.freeze(mkTrack("d0", "Artist A", { durationSec: 200 }));
    const t1 = Object.freeze(mkTrack("d1", "Artist B", { durationSec: 200 }));
    const t2 = Object.freeze(mkTrack("d2", "Artist C", { durationSec: 200 }));
    const t3 = Object.freeze(mkTrack("d3", "Artist D", { durationSec: 7200 }));
    const t4 = Object.freeze(mkTrack("d4", "Artist E", { durationSec: 200 }));
    const t5 = Object.freeze(mkTrack("d5", "Artist F", { durationSec: 200 }));
    const candidates = Object.freeze([t0, t1, t2, t3, t4, t5]);
    const history = Object.freeze([
      Object.freeze({ track: t4, playedAtMs: 5000, playCount: 1 }),
      Object.freeze({ track: t3, playedAtMs: 1000 }),
      t2,
    ]);
    const beforeCandidates = JSON.stringify(candidates);
    const beforeHistory = JSON.stringify(history);
    const opts: SmartRadioOptions = { seed: "stable-seed", seedTrack: t0 };

    const runA = rankSmartRadioCandidates(candidates, history, opts);
    const runB = rankSmartRadioCandidates(candidates, history, opts);

    expect(runA).toEqual(runB);
    expect(runA.map((entry) => entry.track.videoId)).toEqual(runB.map((entry) => entry.track.videoId));
    expect(JSON.stringify(candidates)).toBe(beforeCandidates);
    expect(JSON.stringify(history)).toBe(beforeHistory);
    expect(runA.find((entry) => entry.track.videoId === "d0")!.track).toBe(t0);
    expect(selectNextSmartRadioTrack(candidates, history, opts)).toBe(runA[0].track);
    // A returned ranking is a fresh array.
    expect(runA).not.toBe(runB);
  });

  it("uses the seed only for bounded deterministic jitter", () => {
    const solo = mkTrack("solo", "Solo Artist", { durationSec: 200 });
    const familiarity = 1 - 0.35 * 0.9;
    const baseScore = familiarity * 1 + 0.35;
    const scoreFor = (seed: number | string): number =>
      rankSmartRadioCandidates([solo], [], { seed })[0].score;

    const seeds: Array<number | string> = ["alpha", "beta", "gamma", 0, 42];
    const scores = seeds.map(scoreFor);
    for (const score of scores) {
      expect(score).toBeGreaterThanOrEqual(baseScore);
      expect(score).toBeLessThanOrEqual(baseScore + 0.05 + 1e-9);
    }
    expect(new Set(scores).size).toBeGreaterThan(1);
    expect(scoreFor(0)).toBe(scoreFor("0"));
    expect(scoreFor("alpha")).toBe(scoreFor("alpha"));
  });
});

describe("rankSmartRadioCandidates: empty and malformed inputs", () => {
  it("handles empty pools and nullish arrays", () => {
    expect(rankSmartRadioCandidates([], [])).toEqual([]);
    expect(selectNextSmartRadioTrack([])).toBeNull();
    expect(
      rankSmartRadioCandidates(
        null as unknown as Track[],
        null as unknown as SmartRadioHistoryItem[],
        null as unknown as SmartRadioOptions,
      ),
    ).toEqual([]);
    expect(selectNextSmartRadioTrack(undefined as unknown as Track[])).toBeNull();
  });

  it("skips malformed candidates without trapping", () => {
    const garbage = [
      null,
      undefined,
      5,
      "x",
      [],
      {},
      { videoId: "" },
      { videoId: "   " },
      { videoId: 42 },
    ] as unknown as Track[];
    expect(rankSmartRadioCandidates(garbage)).toEqual([]);
    expect(selectNextSmartRadioTrack(garbage)).toBeNull();

    const malformedTrack = { videoId: "m1", title: 123, artist: null } as unknown as Track;
    const ranked = rankSmartRadioCandidates([malformedTrack], []);
    expect(ranked).toHaveLength(1);
    expect(ranked[0].primaryArtistKey).toBe("");
    expect(ranked[0].novelArtist).toBe(false);
    expect(Number.isFinite(ranked[0].score)).toBe(true);
  });

  it("deduplicates candidates by videoId keeping the first valid entry", () => {
    const first = mkTrack("dup", "First Artist");
    const second = mkTrack("dup", "Second Artist");
    const third = mkTrack("other", "Other Artist");
    const raw = [
      { videoId: "  " },
      null,
      first,
      second,
      third,
      { videoId: " dup ", title: "Trimmed duplicate", artist: "Third Artist" },
    ] as unknown as Track[];
    const ranked = rankSmartRadioCandidates(raw);
    expect(ranked).toHaveLength(2);
    const flags = byVideoId(ranked);
    expect(flags.get("dup")!.track).toBe(first);
    expect(flags.get("dup")!.baseIndex).toBe(2);
    expect(flags.get("other")!.track).toBe(third);
    expect(flags.get("other")!.baseIndex).toBe(4);
  });

  it("tolerates malformed history items and malformed options", () => {
    const garbageHistory = [
      null,
      undefined,
      7,
      "bad",
      [],
      {},
      { track: null },
      { track: {} },
      { track: { videoId: "ok", title: "T", artist: "Wrapped Artist" } },
    ] as unknown as SmartRadioHistoryItem[];
    const ranked = rankSmartRadioCandidates([mkTrack("cand1", "Wrapped Artist")], garbageHistory);
    expect(ranked).toHaveLength(1);
    expect(ranked[0].primaryArtistKey).toBe("wrapped artist");
    expect(ranked[0].penalizedForArtistCooldown).toBe(true);
    expect(ranked[0].novelArtist).toBe(false);

    const safe = rankSmartRadioCandidates([mkTrack("v1", "Artist A")], garbageHistory.slice(0, 5), {
      exploration: Number.NaN,
      artistCooldownWindow: -5,
      trackSuppressionWindow: Number.NEGATIVE_INFINITY,
      seed: Number.NaN,
      seedTrack: null,
      maxStandardDurationSec: -1,
      nowMs: Number.NaN,
    });
    expect(safe).toHaveLength(1);
    expect(safe[0].track.videoId).toBe("v1");
    expect(Number.isFinite(safe[0].score)).toBe(true);
  });
});


describe("rankSmartRadioCandidates: performance bounds", () => {
  it("ranks 1,000 candidates with history in under 25ms", () => {
    const artists = 40;
    const candidates: Track[] = Array.from({ length: 1000 }, (_, i) =>
      mkTrack(`perf-${i}`, `Artist ${i % artists}`, { durationSec: 180 + (i % 60) }),
    );
    const history: Track[] = Array.from({ length: 200 }, (_, i) =>
      mkTrack(`perf-hist-${i}`, `Artist ${i % artists}`, { durationSec: 200 }),
    );
    const options = { seedTrack: mkTrack("perf-seed", "Seed Artist", { durationSec: 190 }) };

    // Warm up the JIT so the timed run measures steady-state work.
    rankSmartRadioCandidates(candidates, history, options);

    let bestMs = Number.POSITIVE_INFINITY;
    let ranked: RankedRadioCandidate[] = [];
    for (let run = 0; run < 3; run++) {
      const start = performance.now();
      ranked = rankSmartRadioCandidates(candidates, history, options);
      const elapsed = performance.now() - start;
      if (elapsed < bestMs) bestMs = elapsed;
    }

    expect(ranked).toHaveLength(1000);
    expect(Number.isFinite(ranked[0].score)).toBe(true);
    expect(bestMs).toBeLessThan(25);
  });
});

describe("smart_radio adversarial D2 regressions", () => {
  it("handles empty, duplicate, malformed, and 50k inputs deterministically", () => {
    expect(rankSmartRadioCandidates(null as never)).toEqual([]);
    expect(rankSmartRadioCandidates([])).toEqual([]);
    const dup = rankSmartRadioCandidates([
      mkTrack("a", "Artist A"),
      mkTrack("a", "Artist B"),
    ]);
    expect(dup).toHaveLength(1);
    expect(dup[0]?.track.artist).toBe("Artist A");

    const big = Array.from({ length: 50000 }, (_, i) =>
      mkTrack("v" + i, "Artist " + (i % 1000), { durationSec: i % 2 === 0 ? 200 : Number.NaN }),
    );
    const ranked = rankSmartRadioCandidates(
      big,
      Array.from({ length: 5000 }, (_, i) => mkTrack("h" + i, "Recent " + i)),
      { exploration: Number.NaN, artistCooldownWindow: Number.POSITIVE_INFINITY, seed: Number.NaN },
    );
    expect(ranked).toHaveLength(50000);
    expect(Number.isFinite(ranked[0].score)).toBe(true);

    const weird = rankSmartRadioCandidates(
      [mkTrack("x", "B")],
      [
        null as never,
        { track: null } as never,
        { track: mkTrack("h", "A"), playedAtMs: Number.NaN } as never,
        { track: mkTrack("h2", "A"), playedAtMs: Number.POSITIVE_INFINITY } as never,
      ],
      { seedTrack: { videoId: "s", title: "S", artist: "S", durationSec: Number.POSITIVE_INFINITY } as Track },
    );
    expect(weird).toHaveLength(1);
    expect(normalizePrimaryArtistKey({ videoId: "v", title: "t", artist: "A & B" } as Track)).toBe("a");
  });
});
