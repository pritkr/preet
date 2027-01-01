import { describe, expect, it } from "bun:test";
import type { Track } from "../model/player_model";
import {
  DEFAULT_MAX_CONSECUTIVE_ARTIST,
  DEFAULT_RADIO_LIMIT,
  deriveRadioSeed,
  normalizeArtistKey,
  normalizeMoodKey,
  pickNextAutoplayTrack,
  rankRadioCandidates,
  type RadioCandidate,
  type RadioEngineOptions,
  type RadioPlan,
  type RadioTrackMeta,
} from "./radio_engine";

function candidate(
  videoId: string,
  artist: string,
  overrides: Partial<RadioCandidate> = {},
): RadioCandidate {
  return {
    videoId,
    title: `Title ${videoId}`,
    artist,
    ...overrides,
  };
}

function trackIds(plan: RadioPlan): string[] {
  return plan.tracks.map((track) => track.videoId);
}

function maxConsecutiveNonEmpty(values: readonly string[]): number {
  let best = 0;
  let current = "";
  let run = 0;
  for (const value of values) {
    if (value === "") {
      current = "";
      run = 0;
      continue;
    }
    if (value === current) run += 1;
    else {
      current = value;
      run = 1;
    }
    if (run > best) best = run;
  }
  return best;
}

function artistKeys(tracks: readonly Track[]): string[] {
  return tracks.map((track) => normalizeArtistKey(track));
}

function expectEmptyStats(plan: RadioPlan): void {
  expect(plan.tracks).toEqual([]);
  expect(plan.dedupedCount).toBe(0);
  expect(plan.relaxedArtistRuleCount).toBe(0);
  expect(plan.uniqueArtists).toBe(0);
  expect(plan.uniqueMoods).toBe(0);
  expect(plan.maxArtistRun).toBe(0);
}

describe("radio_engine defaults and helpers", () => {
  it("exports the documented defaults", () => {
    expect(DEFAULT_MAX_CONSECUTIVE_ARTIST).toBe(2);
    expect(DEFAULT_RADIO_LIMIT).toBe(25);
  });

  it("normalizeArtistKey prefers artistId, trims/lowercases, and falls back to artist", () => {
    expect(normalizeArtistKey({ artist: "  The Weeknd ", artistId: "  Uc123ABC " })).toBe(
      "uc123abc",
    );
    expect(normalizeArtistKey({ artist: "  The Weeknd ", artistId: "" })).toBe("the weeknd");
    expect(normalizeArtistKey({ artist: "  The Weeknd ", artistId: "   " })).toBe("the weeknd");
    expect(normalizeArtistKey({ artist: "  ARTIST  " })).toBe("artist");
    expect(normalizeArtistKey({ artist: "  ", artistId: "" })).toBe("");
    expect(normalizeArtistKey({} as Pick<Track, "artist" | "artistId">)).toBe("");
    expect(normalizeArtistKey(null)).toBe("");
    expect(normalizeArtistKey(undefined)).toBe("");
  });

  it("normalizeMoodKey trims/lowercases and maps empty values to an empty key", () => {
    expect(normalizeMoodKey("  Chill Vibes  ")).toBe("chill vibes");
    expect(normalizeMoodKey("ENERGETIC")).toBe("energetic");
    expect(normalizeMoodKey("")).toBe("");
    expect(normalizeMoodKey("   ")).toBe("");
    expect(normalizeMoodKey(null)).toBe("");
    expect(normalizeMoodKey(undefined)).toBe("");
  });

  it("deriveRadioSeed returns explicit string and numeric seeds", () => {
    const pool = [candidate("a", "A"), candidate("b", "B")];
    expect(deriveRadioSeed({ seed: "radio:v1" }, pool)).toBe("radio:v1");
    expect(deriveRadioSeed({ seed: 42 }, pool)).toBe("42");
    expect(deriveRadioSeed({ seed: 0 }, pool)).toBe("0");
  });

  it("deriveRadioSeed ignores blank seeds and derives a deterministic fallback", () => {
    const pool = [candidate("a", "A"), candidate("b", "B"), candidate("c", "C")];
    const fallback = deriveRadioSeed({}, pool);
    expect(typeof fallback).toBe("string");
    expect(fallback.length).toBeGreaterThan(0);
    expect(deriveRadioSeed({ seed: "" }, pool)).toBe(fallback);
    expect(deriveRadioSeed({ seed: "   " }, pool)).toBe(fallback);
    expect(deriveRadioSeed({}, pool)).toBe(fallback);
  });

  it("deriveRadioSeed fallback depends on seedTrack/recentTracks and ignores candidate input ordering", () => {
    const a = candidate("a", "A");
    const b = candidate("b", "B");
    const c = candidate("c", "C");
    const baseOptions: RadioEngineOptions = {
      seedTrack: candidate("seed-one", "Seed"),
      recentTracks: [candidate("r1", "R1"), candidate("r2", "R2")],
    };
    const baseSeed = deriveRadioSeed(baseOptions, [a, b, c]);
    expect(deriveRadioSeed(baseOptions, [c, a, b])).toBe(baseSeed);
    expect(deriveRadioSeed(baseOptions, [b, c, a])).toBe(baseSeed);

    const otherTrackSeed = deriveRadioSeed(
      { ...baseOptions, seedTrack: candidate("seed-two", "Seed") },
      [a, b, c],
    );
    expect(otherTrackSeed).not.toBe(baseSeed);

    const otherRecentSeed = deriveRadioSeed(
      { ...baseOptions, recentTracks: [candidate("r1", "R1"), candidate("r3", "R3")] },
      [a, b, c],
    );
    expect(otherRecentSeed).not.toBe(baseSeed);
  });

  it("deriveRadioSeed only incorporates the last 10 recentTracks", () => {
    const pool = [candidate("a", "A")];
    const recent = Array.from({ length: 11 }, (_, index) => candidate(`r${index}`, "Recent"));
    const baseSeed = deriveRadioSeed({ recentTracks: recent }, pool);
    const changedOldest = recent.map((item, index) =>
      index === 0 ? candidate("r-changed", "Recent") : item,
    );
    const changedLatest = recent.map((item, index) =>
      index === recent.length - 1 ? candidate("r-latest", "Recent") : item,
    );
    expect(deriveRadioSeed({ recentTracks: changedOldest }, pool)).toBe(baseSeed);
    expect(deriveRadioSeed({ recentTracks: changedLatest }, pool)).not.toBe(baseSeed);
  });
});

describe("radio_engine deduplication and exclusions", () => {
  it("removes duplicates, blank ids, seed, recent ids, and recent tracks with accurate dedupedCount", () => {
    const seed = candidate("seed-id", "Seed Artist");
    const candidates = [
      candidate("keep-a", "Artist A"),
      candidate(" keep-a ", "Artist A"),
      candidate("keep-b", "Artist B"),
      candidate("seed-id", "Seed Artist"),
      candidate("recent-id", "Artist C"),
      candidate("recent-track-id", "Artist D"),
      candidate("", "Empty"),
      candidate("   ", "Whitespace"),
    ];
    const plan = rankRadioCandidates(candidates, {
      seedTrack: seed,
      recentVideoIds: [" recent-id "],
      recentTracks: [candidate("recent-track-id", "Artist D")],
      limit: 25,
      seed: "dedupe",
    });
    expect(trackIds(plan).sort()).toEqual(["keep-a", "keep-b"]);
    expect(plan.tracks).toHaveLength(2);
    expect(plan.dedupedCount).toBe(6);
    for (const track of plan.tracks) expect(track.videoId).not.toBe(" keep-a ");
  });

  it("excludes the seed track by default and keeps it when excludeSeed is false", () => {
    const seed = candidate("seed-id", "Seed Artist");
    const candidates = [seed, candidate("a", "Artist A"), candidate("b", "Artist B")];

    const excluded = rankRadioCandidates(candidates, { seedTrack: seed, seed: "seed-rule" });
    expect(trackIds(excluded).sort()).toEqual(["a", "b"]);
    expect(excluded.dedupedCount).toBe(1);

    const included = rankRadioCandidates(candidates, {
      seedTrack: seed,
      excludeSeed: false,
      seed: "seed-rule",
    });
    expect(trackIds(included).sort()).toEqual(["a", "b", "seed-id"]);
    expect(included.dedupedCount).toBe(0);
    expect(included.tracks).toHaveLength(3);
  });

  it("trims recentVideoIds and recentTracks ids before exclusion", () => {
    const candidates = [
      candidate("a", "Artist A"),
      candidate("b", "Artist B"),
      candidate("c", "Artist C"),
      candidate("d", "Artist D"),
    ];
    const plan = rankRadioCandidates(candidates, {
      recentVideoIds: [" a ", "   "],
      recentTracks: [candidate(" b ", "Artist B")],
      limit: 25,
      seed: "trim-recent",
    });
    expect(trackIds(plan).sort()).toEqual(["c", "d"]);
    expect(plan.dedupedCount).toBe(2);
  });

  it("skips only empty/whitespace videoIds and counts them", () => {
    const plan = rankRadioCandidates(
      [candidate("", "A"), candidate("   ", "B"), candidate(" valid ", "C")],
      { seed: "blank-ids" },
    );
    expect(trackIds(plan)).toEqual(["valid"]);
    expect(plan.dedupedCount).toBe(2);
  });

  it("returns an empty plan for an empty candidate array", () => {
    const plan = rankRadioCandidates([], { seed: "empty-pool" });
    expectEmptyStats(plan);
    expect(plan.seedUsed).toBe("empty-pool");
  });
});

describe("radio_engine artist consecutive rule", () => {
  it("prevents more than 2 consecutive tracks from the same artist when alternatives exist", () => {
    const candidates: RadioCandidate[] = [];
    for (const artist of ["Artist A", "Artist B", "Artist C", "Artist D"]) {
      for (let index = 0; index < 3; index += 1) {
        candidates.push(candidate(`${artist}-${index}`, artist));
      }
    }
    const plan = rankRadioCandidates(candidates, {
      seed: "artist-balance",
      limit: 10,
    });
    expect(plan.tracks).toHaveLength(10);
    const keys = artistKeys(plan.tracks);
    const observedMaxRun = maxConsecutiveNonEmpty(keys);
    expect(observedMaxRun).toBeLessThanOrEqual(2);
    expect(plan.maxArtistRun).toBe(observedMaxRun);
    expect(plan.relaxedArtistRuleCount).toBe(0);
    expect(plan.uniqueArtists).toBe(new Set(keys.filter((key) => key !== "")).size);
  });

  it("enforces the rule across the tail of recentTracks", () => {
    const recentTracks = [
      candidate("recent-b", "Artist B"),
      candidate("recent-a-1", "Artist A"),
      candidate("recent-a-2", "Artist A"),
    ];
    const candidates = [
      candidate("next-a", "Artist A"),
      candidate("next-b", "Artist B"),
    ];
    const plan = rankRadioCandidates(candidates, {
      recentTracks,
      seed: "tail-rule",
      limit: 1,
    });
    expect(plan.tracks).toHaveLength(1);
    expect(normalizeArtistKey(plan.tracks[0])).not.toBe("artist a");
    expect(normalizeArtistKey(plan.tracks[0])).toBe("artist b");
    expect(plan.maxArtistRun).toBe(1);
  });

  it("respects a custom maxConsecutiveArtist of 1", () => {
    const candidates = [
      candidate("a1", "Artist A"),
      candidate("a2", "Artist A"),
      candidate("a3", "Artist A"),
      candidate("b1", "Artist B"),
      candidate("b2", "Artist B"),
      candidate("b3", "Artist B"),
    ];
    const plan = rankRadioCandidates(candidates, {
      maxConsecutiveArtist: 1,
      seed: "strict-artist",
      limit: 6,
    });
    expect(plan.tracks).toHaveLength(6);
    const keys = artistKeys(plan.tracks);
    expect(maxConsecutiveNonEmpty(keys)).toBe(1);
    expect(plan.maxArtistRun).toBe(1);
    expect(plan.relaxedArtistRuleCount).toBe(0);
    expect(plan.uniqueArtists).toBe(2);
    for (let index = 1; index < keys.length; index += 1) {
      expect(keys[index]).not.toBe(keys[index - 1]);
    }
  });

  it("does not treat empty artist keys as streaks", () => {
    const candidates = [
      candidate("e1", "   "),
      candidate("e2", ""),
      candidate("e3", "   "),
      candidate("e4", "", { artistId: "   " }),
    ];
    const plan = rankRadioCandidates(candidates, { seed: "empty-artists", limit: 4 });
    expect(plan.tracks).toHaveLength(4);
    expect(plan.maxArtistRun).toBe(0);
    expect(plan.uniqueArtists).toBe(0);
    expect(plan.relaxedArtistRuleCount).toBe(0);
  });

  it("groups artists by normalized artistId and reports accurate uniqueArtists/maxArtistRun", () => {
    const candidates = [
      candidate("id1", "Display Name One", { artistId: " UC-SAME " }),
      candidate("id2", "Different Display Name", { artistId: "uc-same" }),
      candidate("id3", "Other Artist", { artistId: "UC-OTHER" }),
    ];
    const plan = rankRadioCandidates(candidates, { seed: "artist-ids", limit: 3 });
    expect(plan.tracks).toHaveLength(3);
    const keys = artistKeys(plan.tracks);
    expect(keys).toEqual(keys.map((key) => key.toLowerCase()));
    expect(plan.uniqueArtists).toBe(2);
    expect(plan.maxArtistRun).toBe(maxConsecutiveNonEmpty(keys));
  });

  it("relaxes cleanly and counts relaxations when only one artist remains", () => {
    const candidates = Array.from({ length: 4 }, (_, index) =>
      candidate(`solo-${index}`, "Solo Artist"),
    );
    const plan = rankRadioCandidates(candidates, { seed: "solo-artist", limit: 4 });
    expect(trackIds(plan).sort()).toEqual(["solo-0", "solo-1", "solo-2", "solo-3"]);
    expect(plan.maxArtistRun).toBe(4);
    expect(plan.uniqueArtists).toBe(1);
    expect(plan.relaxedArtistRuleCount).toBe(2);
  });
});

describe("radio_engine tempo, mood, energy, and duration balance", () => {
  it("avoids clustering more than 2 consecutive identical moods when alternatives exist", () => {
    const moods = ["chill", "chill", "chill", "chill", "energetic", "energetic", "energetic", "energetic"];
    const candidates = moods.map((mood, index) =>
      candidate(`mood-${index}`, `Artist ${index}`, { mood }),
    );
    const moodById = new Map(candidates.map((item) => [item.videoId, normalizeMoodKey(item.mood)]));
    const plan = rankRadioCandidates(candidates, { seed: "mood-balance", limit: 8 });
    expect(plan.tracks).toHaveLength(8);
    const outputMoods = plan.tracks.map((track) => moodById.get(track.videoId) ?? "");
    expect(maxConsecutiveNonEmpty(outputMoods)).toBeLessThanOrEqual(2);
    expect(plan.uniqueMoods).toBe(2);
  });

  it("favors smoother BPM transitions from seedTrack when tempo metadata is present", () => {
    const seed = candidate("seed", "Seed Artist", { tempoBpm: 120 });
    const near = candidate("near", "Near Artist", { tempoBpm: 124 });
    const far = candidate("far", "Far Artist", { tempoBpm: 220 });
    const plan = rankRadioCandidates([far, near], {
      seedTrack: seed,
      seed: "tempo-seed",
      limit: 1,
    });
    expect(plan.tracks[0]?.videoId).toBe("near");
  });

  it("favors smoother BPM transitions from the previous recent track", () => {
    const previous = candidate("previous", "Prev Artist", { tempoBpm: 120 });
    const near = candidate("near", "Near Artist", { tempoBpm: 125 });
    const far = candidate("far", "Far Artist", { tempoBpm: 210 });
    const plan = rankRadioCandidates([far, near], {
      recentTracks: [previous],
      seed: "tempo-recent",
      limit: 1,
    });
    expect(plan.tracks[0]?.videoId).toBe("near");
  });

  it("supports metadataByVideoId and lets it override inline metadata fields", () => {
    const seed = candidate("seed", "Seed Artist", { tempoBpm: 120 });
    const candidates = [
      candidate("mapped-near", "Artist One", { tempoBpm: 240 }),
      candidate("mapped-far", "Artist Two", { tempoBpm: 230 }),
    ];
    const metadataByVideoId: Readonly<Record<string, RadioTrackMeta>> = {
      "mapped-near": { tempoBpm: 121 },
      "mapped-far": { tempoBpm: 228 },
    };
    const plan = rankRadioCandidates(candidates, {
      seedTrack: seed,
      metadataByVideoId,
      seed: "meta-map",
      limit: 1,
    });
    expect(plan.tracks[0]?.videoId).toBe("mapped-near");
  });

  it("counts normalized moods supplied through metadataByVideoId", () => {
    const candidates = [
      candidate("u1", "Artist 1"),
      candidate("u2", "Artist 2"),
      candidate("u3", "Artist 3"),
    ];
    const metadataByVideoId: Readonly<Record<string, RadioTrackMeta>> = {
      u1: { mood: "Chill" },
      u2: { mood: "  CHILL  " },
      u3: { mood: "Energetic" },
    };
    const plan = rankRadioCandidates(candidates, {
      metadataByVideoId,
      seed: "unique-moods",
      limit: 3,
    });
    expect(plan.tracks).toHaveLength(3);
    expect(plan.uniqueMoods).toBe(2);
  });

  it("favors smoother energy transitions and uses duration-band fallback when tempo is absent", () => {
    const energySeed = candidate("seed", "Seed Artist", { energy: 0.85 });
    const energyNear = candidate("energy-near", "Energy Near", { energy: 0.9 });
    const energyFar = candidate("energy-far", "Energy Far", { energy: 0.2 });
    const energyPlan = rankRadioCandidates([energyFar, energyNear], {
      seedTrack: energySeed,
      seed: "energy",
      limit: 1,
    });
    expect(energyPlan.tracks[0]?.videoId).toBe("energy-near");

    const durationSeed = candidate("seed", "Seed Artist", { durationSec: 230 });
    const medium = candidate("dur-medium", "Medium Artist", { durationSec: 240 });
    const short = candidate("dur-short", "Short Artist", { durationSec: 120 });
    const durationPlan = rankRadioCandidates([short, medium], {
      seedTrack: durationSeed,
      seed: "duration",
      limit: 1,
    });
    expect(durationPlan.tracks[0]?.videoId).toBe("dur-medium");
  });

  it("handles plain Tracks without metadata gracefully", () => {
    const plainTracks: readonly Track[] = [
      { videoId: "p1", title: "Plain One", artist: "Plain Artist A", durationSec: 200 },
      { videoId: "p2", title: "Plain Two", artist: "Plain Artist B" },
    ];
    const plan = rankRadioCandidates(plainTracks, { seed: "plain-tracks", limit: 2 });
    expect(trackIds(plan).sort()).toEqual(["p1", "p2"]);
    expect(plan.uniqueMoods).toBe(0);
    expect(plan.uniqueArtists).toBe(2);
    expect(plan.maxArtistRun).toBe(1);
    expect(plan.relaxedArtistRuleCount).toBe(0);
    expect(plan.tracks[0]).toEqual(
      expect.objectContaining({ title: expect.any(String), artist: expect.any(String) }),
    );
  });
});

describe("radio_engine deterministic ordering", () => {
  it("produces identical track order for the same seed", () => {
    const candidates = Array.from({ length: 10 }, (_, index) =>
      candidate(`det-${index}`, `Artist ${index % 5}`, {
        tempoBpm: 110 + index * 7,
        mood: index % 2 === 0 ? "calm" : "bright",
        energy: 0.3 + (index % 4) * 0.15,
      }),
    );
    const first = rankRadioCandidates(candidates, { seed: "stable-seed", limit: 8 });
    const second = rankRadioCandidates(candidates, { seed: "stable-seed", limit: 8 });
    expect(trackIds(first)).toEqual(trackIds(second));
    expect(first).toEqual(second);
  });

  it("can produce different orders for different seeds on an equal/unranked pool", () => {
    const candidates = Array.from({ length: 8 }, (_, index) =>
      candidate(`s${index}`, `Artist ${index % 4}`),
    );
    const first = rankRadioCandidates(candidates, { seed: "s1", limit: 8 });
    const second = rankRadioCandidates(candidates, { seed: "s2", limit: 8 });
    expect(trackIds(first)).not.toEqual(trackIds(second));
    expect(trackIds(first).sort()).toEqual(trackIds(second).sort());
  });

  it("is deterministic with no explicit seed", () => {
    const candidates = Array.from({ length: 8 }, (_, index) =>
      candidate(`auto-${index}`, `Artist ${index}`),
    );
    const first = rankRadioCandidates(candidates, { limit: 6 });
    const second = rankRadioCandidates(candidates, { limit: 6 });
    expect(trackIds(first)).toEqual(trackIds(second));
    expect(first.seedUsed).toBe(deriveRadioSeed({}, candidates));
    expect(first.seedUsed.length).toBeGreaterThan(0);
  });
});

describe("radio_engine limits, pickNextAutoplayTrack, and input safety", () => {
  it("handles limit 0, negative limits, partial limits, and limits above pool size", () => {
    const candidates = Array.from({ length: 5 }, (_, index) =>
      candidate(`c${index}`, `Artist ${index}`),
    );

    const zero = rankRadioCandidates(candidates, { limit: 0, seed: "limits" });
    expectEmptyStats(zero);
    expect(zero.seedUsed).toBe("limits");

    const negative = rankRadioCandidates(candidates, { limit: -3, seed: "limits" });
    expectEmptyStats(negative);

    const full = rankRadioCandidates(candidates, { limit: 10, seed: "limits" });
    expect(full.tracks).toHaveLength(5);

    const partial = rankRadioCandidates(candidates, { limit: 3, seed: "limits" });
    expect(partial.tracks).toHaveLength(3);
    expect(trackIds(partial)).toEqual(trackIds(full).slice(0, 3));
  });

  it("uses DEFAULT_RADIO_LIMIT when limit is omitted", () => {
    const candidates = Array.from({ length: 40 }, (_, index) =>
      candidate(`d${index}`, `Artist ${index}`),
    );
    const plan = rankRadioCandidates(candidates, { seed: "default-limit" });
    expect(plan.tracks).toHaveLength(DEFAULT_RADIO_LIMIT);
  });

  it("pickNextAutoplayTrack returns the top ranked track and null for empty or fully filtered pools", () => {
    const candidates = [
      candidate("pick-a", "Artist A", { tempoBpm: 120 }),
      candidate("pick-b", "Artist B", { tempoBpm: 125 }),
      candidate("pick-c", "Artist C", { tempoBpm: 128 }),
    ];
    const options: RadioEngineOptions = { seed: "pick-one", limit: 5 };
    const expectedPlan = rankRadioCandidates(candidates, { ...options, limit: 1 });
    const picked = pickNextAutoplayTrack(candidates, options);
    expect(picked).not.toBeNull();
    expect(picked).toEqual(expectedPlan.tracks[0]);
    expect(picked?.videoId).toBe(expectedPlan.tracks[0]?.videoId);

    expect(pickNextAutoplayTrack([], options)).toBeNull();
    expect(
      pickNextAutoplayTrack(candidates, {
        recentVideoIds: candidates.map((item) => item.videoId),
        seed: "pick-one",
      }),
    ).toBeNull();
    expect(pickNextAutoplayTrack(undefined as unknown as RadioCandidate[])).toBeNull();
  });

  it("does not mutate inputs and returns cloned base Track objects", () => {
    const seed = candidate("seed", "Seed Artist", {
      tempoBpm: 120,
      mood: "calm",
      energy: 0.5,
      sourceRank: 1,
    });
    const candidates = [
      candidate("x1", "Artist One", {
        album: "Album One",
        durationSec: 210,
        tempoBpm: 121,
        mood: "calm",
        energy: 0.55,
        sourceRank: 0,
      }),
      candidate("x2", "Artist Two", {
        artistId: "UC2",
        artworkUrl: "https://example.test/art.jpg",
        isExplicit: true,
        durationSec: 240,
      }),
    ];
    const recentTracks = [candidate("r1", "Recent Artist", { mood: "noise" })];
    const recentVideoIds = ["stale"];
    const metadataByVideoId: Readonly<Record<string, RadioTrackMeta>> = {
      x1: { mood: "focus" },
      x2: { tempoBpm: 140 },
    };
    const options: RadioEngineOptions = {
      seedTrack: seed,
      recentTracks,
      recentVideoIds,
      metadataByVideoId,
      seed: "immutability",
      limit: 2,
    };

    const candidatesSnapshot = structuredClone(candidates);
    const recentSnapshot = structuredClone(recentTracks);
    const optionsSnapshot = structuredClone({ ...options });

    const plan = rankRadioCandidates(candidates, options);
    const picked = pickNextAutoplayTrack(candidates, options);

    expect(candidates).toEqual(candidatesSnapshot);
    expect(recentTracks).toEqual(recentSnapshot);
    expect(recentVideoIds).toEqual(["stale"]);
    expect(metadataByVideoId).toEqual({ x1: { mood: "focus" }, x2: { tempoBpm: 140 } });
    expect(options).toEqual(optionsSnapshot);

    expect(plan.tracks).toHaveLength(2);
    expect(plan.tracks[0]).not.toBe(candidates[0]);
    expect(plan.tracks[1]).not.toBe(candidates[1]);
    expect(picked).not.toBe(candidates[0]);
    expect(picked).not.toBe(candidates[1]);

    const clonedTracks = [...plan.tracks, ...(picked ? [picked] : [])];
    for (const track of clonedTracks) {
      expect(Object.prototype.hasOwnProperty.call(track, "tempoBpm")).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(track, "mood")).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(track, "energy")).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(track, "sourceRank")).toBe(false);
    }

    const x1 = plan.tracks.find((track) => track.videoId === "x1");
    expect(x1).toMatchObject({
      videoId: "x1",
      title: "Title x1",
      artist: "Artist One",
      album: "Album One",
      durationSec: 210,
    });
    const x2 = plan.tracks.find((track) => track.videoId === "x2");
    expect(x2).toMatchObject({
      videoId: "x2",
      title: "Title x2",
      artist: "Artist Two",
      artistId: "UC2",
      artworkUrl: "https://example.test/art.jpg",
      isExplicit: true,
      durationSec: 240,
    });
  });

  it("handles empty, null, undefined, and malformed inputs without throwing", () => {
    const malformed = [
      null,
      undefined,
      "not-a-track",
      42,
      {},
      { videoId: "   " },
      candidate("valid", "Artist Valid"),
    ] as unknown as RadioCandidate[];
    const malformedPlan = rankRadioCandidates(malformed, { seed: "malformed", limit: 5 });
    expect(trackIds(malformedPlan)).toEqual(["valid"]);
    expect(malformedPlan.dedupedCount).toBe(6);
    expect(malformedPlan.uniqueArtists).toBe(1);
    expect(malformedPlan.maxArtistRun).toBe(1);

    const nullCandidates = rankRadioCandidates(
      null as unknown as RadioCandidate[],
      undefined,
    );
    expectEmptyStats(nullCandidates);
    expect(typeof nullCandidates.seedUsed).toBe("string");
    expect(nullCandidates.seedUsed.length).toBeGreaterThan(0);

    const undefinedOptions = rankRadioCandidates([candidate("z", "Z")], undefined);
    expect(trackIds(undefinedOptions)).toEqual(["z"]);

    const nullOptions = rankRadioCandidates(
      [candidate("z", "Z")],
      null as unknown as RadioEngineOptions,
    );
    expect(trackIds(nullOptions)).toEqual(["z"]);

    const seedFromMalformed = deriveRadioSeed(
      undefined as unknown as RadioEngineOptions,
      undefined as unknown as RadioCandidate[],
    );
    expect(typeof seedFromMalformed).toBe("string");
    expect(seedFromMalformed.length).toBeGreaterThan(0);
  });
});
