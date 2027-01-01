import { describe, expect, test } from "bun:test";
import {
  DEFAULT_DURATION_TOLERANCE_SEC,
  buildDedupeKey,
  dedupeTracks,
  findDuplicateGroups,
  fromLocalTrack,
  fromPlaybackTrack,
  isDuplicatePair,
  normalizeArtistName,
  normalizeFormat,
  normalizeTrackTitle,
  rankDuplicateCandidates,
  scoreCandidate,
  type DedupeCandidate,
} from "./local_dedupe";
import type { LocalTrack } from "./local_track";
import type { Track } from "./player_model";

describe("normalizeTrackTitle", () => {
  test("strips common YouTube noise tags", () => {
    expect(normalizeTrackTitle("Tum Hi Ho (Official Video)")).toBe("tum hi ho");
    expect(normalizeTrackTitle("Tum Hi Ho [Official Music Video]")).toBe("tum hi ho");
    expect(normalizeTrackTitle("Tum Hi Ho (Lyrics)")).toBe("tum hi ho");
    expect(normalizeTrackTitle("Tum Hi Ho (Lyric Video) (HD)")).toBe("tum hi ho");
    expect(normalizeTrackTitle("Tum Hi Ho (Official Audio) [4K]")).toBe("tum hi ho");
    expect(normalizeTrackTitle("Tum Hi Ho | Official Video")).toBe("tum hi ho");
    expect(normalizeTrackTitle("Tum Hi Ho - Official Audio")).toBe("tum hi ho");
    expect(normalizeTrackTitle("Tum Hi Ho (Full Video Song)")).toBe("tum hi ho");
    expect(normalizeTrackTitle("Song Name (Official Visualizer) (Explicit)")).toBe("song name");
  });

  test("preserves meaningful version qualifiers", () => {
    expect(normalizeTrackTitle("Nadaan Parindey (Live)")).toBe("nadaan parindey live");
    expect(normalizeTrackTitle("Nadaan Parindey (Acoustic)")).toBe("nadaan parindey acoustic");
    expect(normalizeTrackTitle("Nadaan Parindey (Remix)")).toBe("nadaan parindey remix");
    expect(normalizeTrackTitle("Nadaan Parindey (Instrumental)")).toBe("nadaan parindey instrumental");
    expect(normalizeTrackTitle("Nadaan Parindey (Slowed)")).toBe("nadaan parindey slowed");
    expect(normalizeTrackTitle("Nadaan Parindey (Unplugged)")).toBe("nadaan parindey unplugged");
  });

  test("handles feat tags and Unicode/Devanagari safely", () => {
    expect(normalizeTrackTitle("Kesariya (feat. Arijit Singh) (Official Video)")).toBe("kesariya");
    expect(normalizeTrackTitle("तुम ही हो (Official Video)")).toBe("तुम ही हो");
    expect(normalizeTrackTitle("तुम ही हो (Lyrics)")).toBe("तुम ही हो");
    expect(normalizeTrackTitle("Café del Mar (Official Audio)")).toBe("café del mar");
  });
});

describe("normalizeArtistName", () => {
  test("strips YouTube - Topic suffix and extracts primary artist", () => {
    expect(normalizeArtistName("Arijit Singh - Topic")).toBe("arijit singh");
    expect(normalizeArtistName("Arijit Singh & Shreya Ghoshal")).toBe("arijit singh");
    expect(normalizeArtistName("Arijit Singh feat. Mithoon")).toBe("arijit singh");
    expect(normalizeArtistName("Unknown Artist")).toBe("");
    expect(normalizeArtistName("  Daft Punk  ")).toBe("daft punk");
  });
});

describe("normalizeFormat", () => {
  test("normalizes extensions and MIME types", () => {
    expect(normalizeFormat(".FLAC")).toBe("flac");
    expect(normalizeFormat("audio/flac")).toBe("flac");
    expect(normalizeFormat("audio/x-flac")).toBe("flac");
    expect(normalizeFormat("audio/webm; codecs=opus")).toBe("opus");
    expect(normalizeFormat("audio/mpeg")).toBe("mp3");
    expect(normalizeFormat(undefined)).toBe("");
  });
});

describe("isDuplicatePair", () => {
  const localFlac: DedupeCandidate = {
    id: "local:1",
    source: "local",
    title: "Tum Hi Ho",
    artist: "Arijit Singh",
    durationSec: 262,
    format: ".flac",
  };

  const ytVideo: DedupeCandidate = {
    id: "yt:abc",
    source: "youtube",
    title: "Tum Hi Ho (Official Video)",
    artist: "Arijit Singh - Topic",
    durationSec: 265,
    format: "opus",
    bitrateKbps: 160,
  };

  test("matches local + YouTube with noise stripped and exact +3s boundary", () => {
    expect(DEFAULT_DURATION_TOLERANCE_SEC).toBe(3);
    const match = isDuplicatePair(localFlac, ytVideo);
    expect(match.matched).toBe(true);
    expect(match.durationStatus).toBe("within_tolerance");
    expect(match.durationDeltaSec).toBe(3);
    expect(buildDedupeKey(localFlac)).toBe(buildDedupeKey(ytVideo));
  });

  test("rejects pairs outside ±3s duration tolerance", () => {
    const tooLong: DedupeCandidate = { ...ytVideo, durationSec: 265.1 };
    const match = isDuplicatePair(localFlac, tooLong);
    expect(match.matched).toBe(false);
    expect(match.durationStatus).toBe("within_tolerance");
    expect(match.durationDeltaSec).toBeCloseTo(3.1, 5);
  });

  test("rejects studio vs live/remix versions even with identical duration", () => {
    const live: DedupeCandidate = {
      ...ytVideo,
      title: "Tum Hi Ho (Live)",
      durationSec: 262,
    };
    expect(isDuplicatePair(localFlac, live).matched).toBe(false);
  });

  test("handles embedded 'Artist - Title' in YouTube titles", () => {
    const ytEmbedded: DedupeCandidate = {
      id: "yt:emb",
      source: "youtube",
      title: "Arijit Singh - Tum Hi Ho (Lyrics)",
      artist: "",
      durationSec: 261,
    };
    expect(isDuplicatePair(localFlac, ytEmbedded).matched).toBe(true);
  });

  test("supports requireDurationMatch option", () => {
    const noDuration: DedupeCandidate = { ...ytVideo, durationSec: undefined };
    expect(isDuplicatePair(localFlac, noDuration).matched).toBe(true);
    expect(isDuplicatePair(localFlac, noDuration).durationStatus).toBe("unknown");
    expect(isDuplicatePair(localFlac, noDuration, { requireDurationMatch: true }).matched).toBe(false);
  });

  test("respects includeSameSource: false", () => {
    const anotherYt: DedupeCandidate = { ...ytVideo, id: "yt:def" };
    expect(isDuplicatePair(ytVideo, anotherYt).matched).toBe(true);
    expect(isDuplicatePair(ytVideo, anotherYt, { includeSameSource: false }).matched).toBe(false);
  });
});

describe("quality scoring & safe keep-best ranking", () => {
  test("ranks local FLAC > lossless stream > local lossy > high-bitrate stream > low-bitrate stream", () => {
    const localFlac: DedupeCandidate = {
      id: "1",
      source: "local",
      title: "Track",
      artist: "Artist",
      format: ".flac",
      bitDepth: 24,
      sampleRateHz: 96000,
    };
    const streamLossless: DedupeCandidate = {
      id: "2",
      source: "youtube",
      title: "Track",
      artist: "Artist",
      format: "flac",
      lossless: true,
    };
    const localMp3: DedupeCandidate = {
      id: "3",
      source: "local",
      title: "Track",
      artist: "Artist",
      format: ".mp3",
      bitrateKbps: 128,
    };
    const streamHighOpus: DedupeCandidate = {
      id: "4",
      source: "youtube",
      title: "Track",
      artist: "Artist",
      format: "opus",
      bitrateKbps: 256,
    };
    const streamLow: DedupeCandidate = {
      id: "5",
      source: "youtube",
      title: "Track",
      artist: "Artist",
      format: "mp3",
      bitrateKbps: 64,
    };

    const ranked = rankDuplicateCandidates([streamLow, streamHighOpus, localMp3, streamLossless, localFlac]);
    expect(ranked.map((c) => c.id)).toEqual(["1", "2", "3", "4", "5"]);

    expect(scoreCandidate(localFlac).tier).toBe("local_lossless");
    expect(scoreCandidate(streamLossless).tier).toBe("stream_lossless");
    expect(scoreCandidate(localMp3).tier).toBe("local_lossy");
    expect(scoreCandidate(streamHighOpus).tier).toBe("stream_high");
    expect(scoreCandidate(streamLow).tier).toBe("stream_low");
  });

  test("prefers higher bitrate and bit depth within the same tier", () => {
    const flac16: DedupeCandidate = {
      id: "flac16",
      source: "local",
      title: "A",
      artist: "B",
      format: ".flac",
      bitDepth: 16,
      sampleRateHz: 44100,
    };
    const flac24: DedupeCandidate = {
      id: "flac24",
      source: "local",
      title: "A",
      artist: "B",
      format: ".flac",
      bitDepth: 24,
      sampleRateHz: 96000,
    };
    expect(rankDuplicateCandidates([flac16, flac24])[0].id).toBe("flac24");
  });
});

describe("findDuplicateGroups & dedupeTracks", () => {
  test("groups duplicates, picks best copy, and sets safe action labels", () => {
    const candidates: DedupeCandidate[] = [
      {
        id: "yt:1",
        source: "youtube",
        title: "Channa Mereya (Official Video)",
        artist: "Arijit Singh - Topic",
        durationSec: 290,
        format: "opus",
        bitrateKbps: 160,
      },
      {
        id: "local:flac",
        source: "local",
        title: "Channa Mereya",
        artist: "Arijit Singh",
        durationSec: 289,
        format: ".flac",
        sizeBytes: 28_000_000,
      },
      {
        id: "local:mp3",
        source: "local",
        title: "Channa Mereya (Lyrics)",
        artist: "Arijit Singh",
        durationSec: 291,
        format: ".mp3",
        bitrateKbps: 192,
      },
      {
        id: "yt:unique",
        source: "youtube",
        title: "Agar Tum Saath Ho",
        artist: "Alka Yagnik",
        durationSec: 341,
        format: "opus",
        bitrateKbps: 160,
      },
    ];

    const result = dedupeTracks(candidates);
    expect(result.groups).toHaveLength(1);
    const group = result.groups[0];
    expect(group.keep.id).toBe("local:flac");
    expect(group.durationStatus).toBe("within_tolerance");
    expect(group.duplicates.map((d) => d.candidate.id)).toEqual(["local:mp3", "yt:1"]);
    expect(group.duplicates[0].action).toBe("review_local");
    expect(group.duplicates[1].action).toBe("hide_stream");

    expect(result.kept.map((c) => c.id)).toEqual(["local:flac", "yt:unique"]);
    expect(result.duplicateIds.sort()).toEqual(["local:mp3", "yt:1"]);
    expect(result.totalInput).toBe(4);
  });

  test("does not chain distant durations into one group", () => {
    const candidates: DedupeCandidate[] = [
      { id: "a", source: "local", title: "Song", artist: "Art", durationSec: 180, format: ".flac" },
      { id: "b", source: "youtube", title: "Song", artist: "Art", durationSec: 183, format: "opus" },
      { id: "c", source: "youtube", title: "Song", artist: "Art", durationSec: 186, format: "opus" },
    ];
    const groups = findDuplicateGroups(candidates);
    expect(groups).toHaveLength(1);
    expect(groups[0].keep.id).toBe("a");
    expect(groups[0].duplicates.map((d) => d.candidate.id)).toEqual(["b"]);
  });

  test("ignores candidates with empty titles", () => {
    const groups = findDuplicateGroups([
      { id: "1", source: "local", title: "(Official Video)", artist: "Artist" },
      { id: "2", source: "youtube", title: "(Lyrics)", artist: "Artist" },
    ]);
    expect(groups).toHaveLength(0);
  });
});

describe("adapters", () => {
  test("fromLocalTrack and fromPlaybackTrack produce compatible candidates", () => {
    const local: LocalTrack = {
      id: "local:/music/song.flac",
      path: "/music/song.flac",
      extension: ".flac",
      title: "Midnight City",
      artist: "M83",
      album: "Hurry Up, We're Dreaming",
      sizeBytes: 30_000_000,
      mtimeMs: 1000,
      metadataSource: "id3v1",
    };
    const track: Track = {
      videoId: "yt:dX3k_QDnzHE",
      title: "Midnight City (Official Video)",
      artist: "M83",
    };

    const result = dedupeTracks([
      fromPlaybackTrack(track, "youtube", { durationSec: 244, format: "opus", bitrateKbps: 160 }),
      fromLocalTrack(local, { durationSec: 243 }),
    ]);

    expect(result.groups).toHaveLength(1);
    expect(result.groups[0].keep.id).toBe("local:/music/song.flac");
    expect(result.groups[0].duplicates[0].candidate.id).toBe("yt:dX3k_QDnzHE");
    expect(result.groups[0].duplicates[0].action).toBe("hide_stream");
  });
});

describe("local_dedupe adversarial D2 regressions", () => {
  test("duplicate candidate ids do not evict unrelated kept tracks", () => {
    const a: DedupeCandidate = { id: "x", source: "local", title: "Song", artist: "A", durationSec: 180, format: "flac" };
    const b: DedupeCandidate = { id: "x", source: "youtube", title: "Song", artist: "A", durationSec: 180, format: "mp3" };
    const c: DedupeCandidate = { id: "x", source: "local", title: "Other", artist: "B", durationSec: 100 };
    const result = dedupeTracks([a, b, c]);
    expect(result.kept.map((k) => k.title).sort()).toEqual(["Other", "Song"]);
    expect(result.duplicateIds).toEqual(["x"]);
  });

  test("malformed titles/candidates never throw and identity guards types", () => {
    expect(buildDedupeKey({ title: 123 as never, artist: "A" })).toBe("a\u0000");
    expect(findDuplicateGroups([null as never, undefined as never])).toEqual([]);
    expect(isDuplicatePair(null as never, null as never).matched).toBe(false);
    expect(dedupeTracks([]).kept).toEqual([]);
    expect(normalizeTrackTitle("(".repeat(25000))).toBe("");
  });

  test("handles 50k stress candidates deterministically", () => {
    const items: DedupeCandidate[] = Array.from({ length: 50000 }, (_, i) => ({
      id: "i" + i,
      source: i % 2 === 0 ? "local" : "youtube",
      title: "Song " + (i % 500),
      artist: "Artist",
      durationSec: 180,
      format: i % 2 === 0 ? "flac" : "opus",
    }));
    const result = dedupeTracks(items);
    expect(result.groups.length).toBe(500);
    expect(result.duplicateIds.length).toBe(49500);
    expect(result.kept.length).toBe(500);
  });
});
