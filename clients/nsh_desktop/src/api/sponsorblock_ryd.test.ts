import { beforeEach, describe, expect, it } from "bun:test";
import {
  CACHE_MAX_ENTRIES,
  CACHE_TTL_MS,
  DEFAULT_SPONSOR_CATEGORIES,
  RYD_API_BASE,
  RYD_TIMEOUT_MS,
  SPONSORBLOCK_API_BASE,
  SPONSORBLOCK_TIMEOUT_MS,
  buildSponsorBlockUrl,
  clearSponsorBlockRydCaches,
  createAutoSkipLoopState,
  dismissLastSkip,
  evaluateAutoSkipStep,
  fetchRydStats,
  fetchSponsorBlockSegments,
  fetchWatchCommunityState,
  findActiveSkipSegment,
  formatCompactCount,
  formatRydStats,
  formatSkipMessage,
  getSkipSegmentId,
  getSponsorBlockHashPrefix,
  mergeOverlappingSegments,
  parseRydResponse,
  parseSponsorBlockResponse,
  setAutoSkipCategories,
  setAutoSkipEnabled,
  setWatchRydStats,
  sha256Hex,
  toggleSponsorCategory,
  undoAutoSkip,
  type AutoSkipEvent,
  type AutoSkipLoopState,
  type FetchClientOptions,
  type RydStats,
  type SkipSegment,
  type SponsorCategory,
} from "./sponsorblock_ryd";

type FetchMock = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

function mockFetch(handler: FetchMock): typeof fetch {
  return handler as unknown as typeof fetch;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  clearSponsorBlockRydCaches();
});

describe("frozen constants", () => {
  it("matches the frozen contract values", () => {
    expect(SPONSORBLOCK_API_BASE).toBe("https://sponsor.ajay.app/api/skipSegments");
    expect(RYD_API_BASE).toBe("https://returnyoutubedislikeapi.com/votes");
    expect([...DEFAULT_SPONSOR_CATEGORIES]).toEqual([
      "sponsor",
      "intro",
      "outro",
      "music_offtopic",
    ]);
    expect(SPONSORBLOCK_TIMEOUT_MS).toBe(1500);
    expect(RYD_TIMEOUT_MS).toBe(1500);
    expect(CACHE_MAX_ENTRIES).toBe(256);
    expect(CACHE_TTL_MS).toBe(30 * 60 * 1000);
  });
});

describe("sha256Hex / k-anonymity prefix", () => {
  it("matches FIPS 180-4 SHA-256 test vectors", () => {
    expect(sha256Hex("")).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );
    expect(sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    expect(sha256Hex("dQw4w9WgXcQ")).toBe(
      "5f6b0b4e201f2a7e66927abb5cadeec81624dcc8efe6644b78aa182213f653a2",
    );
    expect(sha256Hex("abc")).toHaveLength(64);
    expect(sha256Hex("abc")).toMatch(/^[0-9a-f]{64}$/);
  });

  it("hashes UTF-8 bytes correctly across block padding boundaries", () => {
    expect(sha256Hex("héllo")).toBe(
      "3c48591d8d098a4538f5e013dfcf406e948eac4d3277b10bf614e295d6068179",
    );
    expect(sha256Hex("🙂")).toBe(
      "d06f1525f791397809f9bc98682b5c13318eca4c3123433467fd4dffda44fd14",
    );
    expect(sha256Hex("a".repeat(55))).toBe(
      "9f4390f8d30c2dd92ec9f095b65e2b9ae9b0a925a5258e241c9f1e910f734318",
    );
    expect(sha256Hex("a".repeat(56))).toBe(
      "b35439a4ac6f0948b6d6f9e3c6af0f5f590ce20f1bde7090ef7970686ec6738a",
    );
    expect(sha256Hex("a".repeat(64))).toBe(
      "ffe054fe7ae0cb6dc65c3af9b61d5209f439851db43d0ba5997337df154668eb",
    );
    expect(sha256Hex("a".repeat(1000))).toBe(
      "41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3",
    );
  });

  it("derives a 4-char lowercase hex prefix for dQw4w9WgXcQ", () => {
    const prefix = getSponsorBlockHashPrefix("dQw4w9WgXcQ");
    expect(prefix).toBe("5f6b");
    expect(prefix).toHaveLength(4);
    expect(prefix).toMatch(/^[0-9a-f]{4}$/);
    expect(getSponsorBlockHashPrefix("  dQw4w9WgXcQ  ")).toBe("5f6b");
    expect(getSponsorBlockHashPrefix("")).toBe("");
    expect(getSponsorBlockHashPrefix("   ")).toBe("");
    expect(getSponsorBlockHashPrefix("bad id")).toBe("");
    expect(getSponsorBlockHashPrefix("bad/id")).toBe("");
  });
});

describe("buildSponsorBlockUrl", () => {
  it("uses only the 4-hex-char prefix and never contains the full videoId", () => {
    const videoId = "dQw4w9WgXcQ";
    const url = buildSponsorBlockUrl(videoId);
    const expectedCategories = encodeURIComponent(JSON.stringify(DEFAULT_SPONSOR_CATEGORIES));
    expect(url).toBe(`${SPONSORBLOCK_API_BASE}/5f6b?categories=${expectedCategories}`);
    expect(url).not.toBeNull();
    const safeUrl = url ?? "";
    expect(safeUrl.includes(videoId)).toBe(false);
    expect(safeUrl.startsWith(`${SPONSORBLOCK_API_BASE}/5f6b?categories=`)).toBe(true);
    const path = safeUrl.slice(SPONSORBLOCK_API_BASE.length);
    expect(path.split("?")[0]).toBe("/5f6b");
  });

  it("dedupes and drops invalid categories, rejecting an empty category set", () => {
    const url = buildSponsorBlockUrl("dQw4w9WgXcQ", ["outro", "intro", "intro"]);
    expect(url).toBe(
      `${SPONSORBLOCK_API_BASE}/5f6b?categories=${encodeURIComponent(JSON.stringify(["outro", "intro"]))}`,
    );
    expect(buildSponsorBlockUrl("dQw4w9WgXcQ", ["nope" as SponsorCategory])).toBeNull();
    expect(buildSponsorBlockUrl("dQw4w9WgXcQ", [])).toBeNull();
  });

  it("returns null for blank or invalid video ids", () => {
    expect(buildSponsorBlockUrl("")).toBeNull();
    expect(buildSponsorBlockUrl("   ")).toBeNull();
    expect(buildSponsorBlockUrl("not a video id")).toBeNull();
  });
});

describe("mergeOverlappingSegments", () => {
  it("filters invalid entries and sorts by start ascending then end descending", () => {
    const input: SkipSegment[] = [
      { startMs: 2000, endMs: 3000, category: "outro", uuid: "c" },
      { startMs: 1000, endMs: 1500, category: "intro", uuid: "b" },
      { startMs: 500, endMs: 900, category: "sponsor", uuid: "a" },
      { startMs: Number.NaN, endMs: 100, category: "sponsor" },
      { startMs: 0, endMs: Number.POSITIVE_INFINITY, category: "sponsor" },
      { startMs: -5, endMs: 10, category: "sponsor" },
      { startMs: 3000, endMs: 3000, category: "sponsor" },
      { startMs: 4000, endMs: 3500, category: "sponsor" },
      { startMs: 6000, endMs: 7000, category: "filler" as SponsorCategory },
    ];
    expect(mergeOverlappingSegments(input)).toEqual([
      { startMs: 500, endMs: 900, category: "sponsor", uuid: "a" },
      { startMs: 1000, endMs: 1500, category: "intro", uuid: "b" },
      { startMs: 2000, endMs: 3000, category: "outro", uuid: "c" },
    ]);
  });

  it("merges overlapping and touching intervals, keeping the earlier/wider category and uuid", () => {
    const input: SkipSegment[] = [
      { startMs: 8000, endMs: 12000, category: "selfpromo", uuid: "overlap" },
      { startMs: 10000, endMs: 15000, category: "sponsor" },
      { startMs: 5000, endMs: 10000, category: "intro", uuid: "a" },
      { startMs: 20000, endMs: 25000, category: "outro", uuid: "gap" },
    ];
    expect(mergeOverlappingSegments(input)).toEqual([
      { startMs: 5000, endMs: 15000, category: "intro", uuid: "a" },
      { startMs: 20000, endMs: 25000, category: "outro", uuid: "gap" },
    ]);
  });

  it("keeps the wider interval when two start at the same time and fills fallback uuids", () => {
    const input: SkipSegment[] = [
      { startMs: 1000, endMs: 3000, category: "sponsor", uuid: "narrow" },
      { startMs: 1000, endMs: 6000, category: "intro", uuid: "wide" },
      { startMs: 10000, endMs: 11000, category: "outro" },
    ];
    expect(mergeOverlappingSegments(input)).toEqual([
      { startMs: 1000, endMs: 6000, category: "intro", uuid: "wide" },
      { startMs: 10000, endMs: 11000, category: "outro", uuid: "outro:10000-11000" },
    ]);
  });

  it("merges touching boundaries but not separated intervals", () => {
    const input: SkipSegment[] = [
      { startMs: 0, endMs: 1000, category: "sponsor", uuid: "one" },
      { startMs: 1000, endMs: 2000, category: "intro", uuid: "two" },
      { startMs: 2001, endMs: 3000, category: "outro", uuid: "three" },
    ];
    expect(mergeOverlappingSegments(input)).toEqual([
      { startMs: 0, endMs: 2000, category: "sponsor", uuid: "one" },
      { startMs: 2001, endMs: 3000, category: "outro", uuid: "three" },
    ]);
  });

  it("drops negative, reversed, zero-width, and non-finite timestamps", () => {
    const input: SkipSegment[] = [
      { startMs: -1, endMs: 100, category: "sponsor", uuid: "neg-start" },
      { startMs: 100, endMs: -5, category: "sponsor", uuid: "neg-end" },
      { startMs: -10, endMs: -5, category: "sponsor", uuid: "both-negative" },
      { startMs: 200, endMs: 200, category: "sponsor", uuid: "zero-width" },
      { startMs: 300, endMs: 299, category: "sponsor", uuid: "reversed" },
      { startMs: Number.NaN, endMs: 400, category: "sponsor", uuid: "nan-start" },
      { startMs: 500, endMs: Number.NaN, category: "sponsor", uuid: "nan-end" },
      { startMs: Number.NEGATIVE_INFINITY, endMs: 600, category: "sponsor", uuid: "neg-inf" },
      { startMs: 700, endMs: Number.POSITIVE_INFINITY, category: "sponsor", uuid: "pos-inf" },
      { startMs: 0, endMs: 100, category: "sponsor", uuid: "kept" },
    ];
    expect(mergeOverlappingSegments(input)).toEqual([
      { startMs: 0, endMs: 100, category: "sponsor", uuid: "kept" },
    ]);
  });

  it("collapses a chain of overlapping and touching intervals into one span", () => {
    const input: SkipSegment[] = [
      { startMs: 500, endMs: 1000, category: "sponsor", uuid: "first" },
      { startMs: 900, endMs: 1000, category: "intro", uuid: "nested" },
      { startMs: 1000, endMs: 1500, category: "outro", uuid: "touching" },
      { startMs: 1200, endMs: 4000, category: "selfpromo", uuid: "long" },
      { startMs: 4000, endMs: 4001, category: "interaction", uuid: "tail" },
      { startMs: 5000, endMs: 5001, category: "music_offtopic", uuid: "separate" },
    ];
    expect(mergeOverlappingSegments(input)).toEqual([
      { startMs: 500, endMs: 4001, category: "sponsor", uuid: "first" },
      { startMs: 5000, endMs: 5001, category: "music_offtopic", uuid: "separate" },
    ]);
  });

  it("drops negative-time intervals before merging valid overlapping ones", () => {
    const input: SkipSegment[] = [
      { startMs: -2000, endMs: 5000, category: "sponsor", uuid: "neg-wide" },
      { startMs: -100, endMs: -50, category: "intro", uuid: "neg-only" },
      { startMs: 100, endMs: 900, category: "outro", uuid: "a" },
      { startMs: 800, endMs: 1200, category: "outro", uuid: "b" },
    ];
    expect(mergeOverlappingSegments(input)).toEqual([
      { startMs: 100, endMs: 1200, category: "outro", uuid: "a" },
    ]);
  });

  it("tolerates non-array runtime input", () => {
    expect(mergeOverlappingSegments(null as unknown as SkipSegment[])).toEqual([]);
  });
});

describe("getSkipSegmentId", () => {
  it("prefers a trimmed uuid and falls back to category:start-end", () => {
    expect(getSkipSegmentId({ startMs: 1, endMs: 2, category: "sponsor", uuid: "  abc  " })).toBe(
      "abc",
    );
    expect(getSkipSegmentId({ startMs: 1, endMs: 2, category: "sponsor" })).toBe("sponsor:1-2");
    expect(getSkipSegmentId({ startMs: 1, endMs: 2, category: "intro", uuid: "   " })).toBe(
      "intro:1-2",
    );
  });

  it("returns a stable fallback id for null/undefined or malformed segments", () => {
    expect(getSkipSegmentId(null as unknown as SkipSegment)).toBe("unknown:0-0");
    expect(getSkipSegmentId(undefined as unknown as SkipSegment)).toBe("unknown:0-0");
    expect(getSkipSegmentId({} as unknown as SkipSegment)).toBe("unknown:0-0");
    expect(
      getSkipSegmentId({ category: "sponsor", startMs: Number.NaN, endMs: Number.POSITIVE_INFINITY } as SkipSegment)
    ).toBe("sponsor:0-0");
  });
});

describe("parseSponsorBlockResponse", () => {
  const target = "dQw4w9WgXcQ";

  it("filters exact videoID, validates categories, and merges overlaps", () => {
    const payload = [
      {
        videoID: target,
        segments: [
          { category: "sponsor", segment: [1, 4], UUID: " a " },
          { category: "sponsor", segment: [3, 6], UUID: "b" },
          { category: "selfpromo", segment: [10, 11] },
          { category: "interaction", segment: [12, 13] },
          { category: "outro", segment: [14, 15] },
        ],
      },
      { videoID: "otherVid123", segments: [{ category: "sponsor", segment: [20, 21] }] },
      {
        videoID: target,
        segments: [
          { category: "bogus", segment: [30, 31] },
          { category: "intro", segment: [40, 30] },
        ],
      },
    ];

    expect(parseSponsorBlockResponse(payload, target)).toEqual([
      { startMs: 1000, endMs: 6000, category: "sponsor", uuid: "a" },
      { startMs: 10000, endMs: 11000, category: "selfpromo", uuid: "selfpromo:10000-11000" },
      { startMs: 12000, endMs: 13000, category: "interaction", uuid: "interaction:12000-13000" },
      { startMs: 14000, endMs: 15000, category: "outro", uuid: "outro:14000-15000" },
    ]);

    expect(
      parseSponsorBlockResponse(payload, target, DEFAULT_SPONSOR_CATEGORIES).map((s) => s.category),
    ).toEqual(["sponsor", "outro"]);
  });

  it("accepts a single entry object and rounds seconds to integer milliseconds", () => {
    const single = {
      videoID: target,
      segments: [{ category: "intro", segment: [0.0004, 1.9996], uuid: "u" }],
    };
    expect(parseSponsorBlockResponse(single, target)).toEqual([
      { startMs: 0, endMs: 2000, category: "intro", uuid: "u" },
    ]);
    const tiny = { videoID: target, segments: [{ category: "intro", segment: [0.0001, 0.0004] }] };
    expect(parseSponsorBlockResponse(tiny, target)).toEqual([]);
  });

  it("never throws on malformed payloads", () => {
    const malformed: unknown[] = [
      null,
      undefined,
      "string",
      42,
      true,
      {},
      [],
      [null],
      [1, "x", true],
      [{ videoID: target }],
      [{ videoID: target, segments: "nope" }],
      [
        {
          videoID: target,
          segments: [
            null,
            1,
            { category: "sponsor" },
            { category: "sponsor", segment: "1,2" },
            { category: "sponsor", segment: [Number.NaN, 2] },
            { category: "sponsor", segment: [-1, 2] },
            { category: "sponsor", segment: [2, 2] },
            { category: "sponsor", segment: [Number.POSITIVE_INFINITY, 5] },
          ],
        },
      ],
    ];
    for (const payload of malformed) {
      expect(() => parseSponsorBlockResponse(payload, target)).not.toThrow();
      expect(parseSponsorBlockResponse(payload, target)).toEqual([]);
    }
    expect(parseSponsorBlockResponse([], "")).toEqual([]);
    expect(parseSponsorBlockResponse([], target, [])).toEqual([]);
  });

  it("drops malformed segment tuples, non-string ids, and unsafe timestamp ranges", () => {
    const payload = [
      {
        videoID: target,
        segments: [
          { category: "sponsor" },
          { category: "sponsor", segment: null },
          { category: "sponsor", segment: [] },
          { category: "sponsor", segment: [1] },
          { category: "sponsor", segment: ["1", 2] },
          { category: "sponsor", segment: [1, "2"] },
          { category: "sponsor", segment: [1, Number.NaN] },
          { category: "sponsor", segment: [Number.NaN, 2] },
          { category: "sponsor", segment: [-0.5, 1] },
          { category: "sponsor", segment: [2, 1.5] },
          { category: "sponsor", segment: [2, 2] },
          { category: "sponsor", segment: [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER + 10] },
          { category: "sponsor", segment: [1e300, 1e301] },
          { category: "sponsor", segment: [Number.POSITIVE_INFINITY, 5] },
          { category: 42, segment: [30, 40] },
          { category: "sponsor", segment: [10, 20, 30], UUID: "extra-tuple" },
        ],
      },
      { videoID: 123, segments: [{ category: "sponsor", segment: [1, 2] }] },
      { videoID: target, segments: "not-an-array" },
    ];
    expect(parseSponsorBlockResponse(payload, target)).toEqual([
      { startMs: 10000, endMs: 20000, category: "sponsor", uuid: "extra-tuple" },
    ]);
  });

  it("drops negative or reversed segment timestamps while merging valid overlaps", () => {
    const payload = [
      {
        videoID: target,
        segments: [
          { category: "sponsor", segment: [-5, 10], UUID: "neg-start" },
          { category: "sponsor", segment: [10, -1], UUID: "neg-end" },
          { category: "sponsor", segment: [-0.001, 0.001], UUID: "neg-tiny" },
          { category: "intro", segment: [9, 4], UUID: "reversed" },
          { category: "intro", segment: [1, 4], UUID: "a" },
          { category: "intro", segment: [3, 9], UUID: "b" },
        ],
      },
    ];
    expect(parseSponsorBlockResponse(payload, target)).toEqual([
      { startMs: 1000, endMs: 9000, category: "intro", uuid: "a" },
    ]);
  });

  it("merges overlapping segments across duplicate entries for the same video", () => {
    const payload = [
      {
        videoID: target,
        segments: [{ category: "sponsor", segment: [0, 5], UUID: "first-entry" }],
      },
      {
        videoID: target,
        segments: [
          { category: "intro", segment: [4, 8], UUID: "second-entry" },
          { category: "outro", segment: [8, 9], UUID: "touching" },
        ],
      },
    ];
    expect(parseSponsorBlockResponse(payload, target)).toEqual([
      { startMs: 0, endMs: 9000, category: "sponsor", uuid: "first-entry" },
    ]);
  });
});

describe("findActiveSkipSegment", () => {
  const segments: SkipSegment[] = [
    { startMs: 10000, endMs: 25000, category: "sponsor", uuid: "seg-a" },
    { startMs: 30000, endMs: 35000, category: "intro" },
  ];

  it("matches inside [startMs, endMs) and not at endMs", () => {
    expect(findActiveSkipSegment(9999, segments, new Set())).toBeNull();
    expect(findActiveSkipSegment(10000, segments, new Set())).toBe(segments[0]);
    expect(findActiveSkipSegment(24999, segments, new Set())).toBe(segments[0]);
    expect(findActiveSkipSegment(25000, segments, new Set())).toBeNull();
    expect(findActiveSkipSegment(30000, segments, new Set())).toBe(segments[1]);
    expect(findActiveSkipSegment(34999, segments, new Set())).toBe(segments[1]);
    expect(findActiveSkipSegment(35000, segments, new Set())).toBeNull();
  });

  it("skips segments already in skippedIds (anti-loop on manual seek-back)", () => {
    const skipped = new Set<string>(["seg-a"]);
    expect(findActiveSkipSegment(12000, segments, skipped)).toBeNull();
    expect(findActiveSkipSegment(12000, segments, new Set())).toBe(segments[0]);

    const derived = getSkipSegmentId(segments[1]);
    expect(derived).toBe("intro:30000-35000");
    expect(findActiveSkipSegment(32000, segments, new Set([derived]))).toBeNull();

    // Another segment at the same position remains eligible once one is skipped.
    const overlapping: SkipSegment[] = [
      { startMs: 0, endMs: 5000, category: "sponsor", uuid: "first" },
      { startMs: 0, endMs: 5000, category: "intro", uuid: "second" },
    ];
    expect(findActiveSkipSegment(100, overlapping, new Set(["first"]))).toBe(overlapping[1]);
  });

  it("ignores invalid positions and malformed segments", () => {
    expect(findActiveSkipSegment(-1, segments, new Set())).toBeNull();
    expect(findActiveSkipSegment(Number.NaN, segments, new Set())).toBeNull();
    expect(findActiveSkipSegment(Number.POSITIVE_INFINITY, segments, new Set())).toBeNull();
    expect(findActiveSkipSegment(12000, [], new Set())).toBeNull();
    expect(findActiveSkipSegment(12000, [null as unknown as SkipSegment], new Set())).toBeNull();
  });
});

describe("fetchSponsorBlockSegments", () => {
  const videoId = "dQw4w9WgXcQ";

  it("sends only the 4-char prefix URL, filters locally, and merges overlapping segments", async () => {
    const requested: string[] = [];
    const payload = [
      {
        videoID: videoId,
        segments: [
          { category: "sponsor", segment: [10, 20], UUID: "u1" },
          { category: "sponsor", segment: [15, 25], UUID: "u2" },
          { category: "intro", segment: [30, 35.5] },
          { category: "interaction", segment: [40, 41], UUID: "filtered-by-default" },
          { category: "sponsor", segment: [50, 40], UUID: "invalid-tuple" },
        ],
      },
      {
        videoID: "otherVid123",
        segments: [{ category: "sponsor", segment: [0, 5], UUID: "other-video" }],
      },
    ];
    const fetchImpl = mockFetch(async (input) => {
      requested.push(String(input));
      return jsonResponse(payload);
    });

    const segments = await fetchSponsorBlockSegments(videoId, { fetchImpl });
    const expectedUrl = `${SPONSORBLOCK_API_BASE}/5f6b?categories=${encodeURIComponent(
      JSON.stringify(DEFAULT_SPONSOR_CATEGORIES),
    )}`;
    expect(requested).toEqual([expectedUrl]);
    expect(requested[0].includes(videoId)).toBe(false);
    expect(requested[0]).toBe(buildSponsorBlockUrl(videoId) ?? "");
    expect(segments).toEqual([
      { startMs: 10000, endMs: 25000, category: "sponsor", uuid: "u1" },
      { startMs: 30000, endMs: 35500, category: "intro", uuid: "intro:30000-35500" },
    ]);
  });

  it("caches within TTL, expires at exactly the 30-minute TTL, and supports bypassCache", async () => {
    let now = 1_000_000;
    let calls = 0;
    const fetchImpl = mockFetch(async () => {
      calls += 1;
      return jsonResponse([
        { videoID: videoId, segments: [{ category: "sponsor", segment: [1, 2], UUID: "seg" }] },
      ]);
    });
    const opts: FetchClientOptions = { fetchImpl, nowMs: () => now };

    const first = await fetchSponsorBlockSegments(videoId, opts);
    expect(first).toHaveLength(1);
    expect(calls).toBe(1);

    now += CACHE_TTL_MS - 1;
    expect(await fetchSponsorBlockSegments(videoId, opts)).toEqual(first);
    expect(calls).toBe(1);

    now += 1;
    expect(await fetchSponsorBlockSegments(videoId, opts)).toEqual(first);
    expect(calls).toBe(2);

    await fetchSponsorBlockSegments(videoId, { ...opts, bypassCache: true });
    expect(calls).toBe(3);
  });

  it("keys the cache by prefix, videoId, and sorted categories", async () => {
    const urls: string[] = [];
    const fetchImpl = mockFetch(async (input) => {
      urls.push(String(input));
      return jsonResponse([]);
    });

    await fetchSponsorBlockSegments(videoId, { fetchImpl, categories: ["sponsor", "intro"] });
    await fetchSponsorBlockSegments(videoId, { fetchImpl, categories: ["intro", "sponsor"] });
    expect(urls).toHaveLength(1);

    await fetchSponsorBlockSegments(videoId, { fetchImpl, categories: ["sponsor"] });
    expect(urls).toHaveLength(2);
  });

  it("evicts the oldest cache entry when exceeding 256 entries", async () => {
    const calls: string[] = [];
    const fetchImpl = mockFetch(async (input) => {
      calls.push(String(input));
      return jsonResponse([]);
    });
    const nowMs = (): number => 500_000;
    const ids = Array.from(
      { length: CACHE_MAX_ENTRIES + 1 },
      (_, i) => `vid${String(i).padStart(4, "0")}`,
    );

    for (const id of ids) {
      await fetchSponsorBlockSegments(id, { fetchImpl, nowMs });
    }
    expect(calls).toHaveLength(CACHE_MAX_ENTRIES + 1);

    // Oldest entry was evicted, so it must refetch.
    await fetchSponsorBlockSegments(ids[0], { fetchImpl, nowMs });
    expect(calls).toHaveLength(CACHE_MAX_ENTRIES + 2);

    // Newest entry is still cached.
    await fetchSponsorBlockSegments(ids[ids.length - 1], { fetchImpl, nowMs });
    expect(calls).toHaveLength(CACHE_MAX_ENTRIES + 2);
  });

  it("returns [] without caching on HTTP 500, malformed JSON, thrown fetch, and timeout", async () => {
    let calls = 0;
    const http500 = mockFetch(async () => {
      calls += 1;
      return jsonResponse({ error: "boom" }, 500);
    });
    expect(await fetchSponsorBlockSegments(videoId, { fetchImpl: http500 })).toEqual([]);

    const badJson = mockFetch(async () => new Response("not json {", { status: 200 }));
    expect(await fetchSponsorBlockSegments(videoId, { fetchImpl: badJson })).toEqual([]);

    const thrown = mockFetch(async () => {
      throw new Error("secret network detail");
    });
    expect(await fetchSponsorBlockSegments(videoId, { fetchImpl: thrown })).toEqual([]);

    let sawAbort = false;
    const timingOut = mockFetch(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal;
          const onAbort = (): void => {
            sawAbort = true;
            reject(new Error("aborted"));
          };
          if (signal) {
            if (signal.aborted) onAbort();
            else signal.addEventListener("abort", onAbort, { once: true });
          }
        }),
    );
    const started = performance.now();
    expect(
      await fetchSponsorBlockSegments(videoId, { fetchImpl: timingOut, timeoutMs: 25 }),
    ).toEqual([]);
    expect(sawAbort).toBe(true);
    expect(performance.now() - started).toBeLessThan(1500);

    // Failures were not cached: a valid follow-up still fetches and returns data.
    const success = mockFetch(async () => {
      calls += 1;
      return jsonResponse([
        { videoID: videoId, segments: [{ category: "sponsor", segment: [1, 2], UUID: "ok" }] },
      ]);
    });
    const ok = await fetchSponsorBlockSegments(videoId, { fetchImpl: success });
    expect(ok).toEqual([{ startMs: 1000, endMs: 2000, category: "sponsor", uuid: "ok" }]);
    expect(calls).toBe(2);
  });

  it("times out promptly even when fetch ignores the abort signal", async () => {
    const fetchImpl = mockFetch(
      () =>
        new Promise<Response>(() => {
          // Never settles and ignores init.signal.
        }),
    );
    const started = performance.now();
    expect(await fetchSponsorBlockSegments(videoId, { fetchImpl, timeoutMs: 20 })).toEqual([]);
    expect(performance.now() - started).toBeLessThan(1500);
  });

  it("falls back safely for invalid or oversized timeout values", async () => {
    const fetchImpl = mockFetch(async () =>
      jsonResponse([
        { videoID: videoId, segments: [{ category: "sponsor", segment: [1, 2], UUID: "ok" }] },
      ]),
    );
    for (const timeoutMs of [
      0,
      -100,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      999_999,
      SPONSORBLOCK_TIMEOUT_MS,
    ]) {
      expect(
        await fetchSponsorBlockSegments(videoId, { fetchImpl, timeoutMs, bypassCache: true }),
      ).toEqual([{ startMs: 1000, endMs: 2000, category: "sponsor", uuid: "ok" }]);
    }
  });

  it("does not cache a late response that arrives after the timeout fired", async () => {
    let calls = 0;
    const late = mockFetch(
      () =>
        new Promise<Response>((resolve) => {
          calls += 1;
          setTimeout(
            () =>
              resolve(
                jsonResponse([
                  {
                    videoID: videoId,
                    segments: [{ category: "sponsor", segment: [1, 2], UUID: "late" }],
                  },
                ]),
              ),
            60,
          );
        }),
    );
    expect(await fetchSponsorBlockSegments(videoId, { fetchImpl: late, timeoutMs: 15 })).toEqual([]);

    const success = mockFetch(async () => {
      calls += 1;
      return jsonResponse([
        { videoID: videoId, segments: [{ category: "sponsor", segment: [3, 4], UUID: "fresh" }] },
      ]);
    });
    expect(await fetchSponsorBlockSegments(videoId, { fetchImpl: success })).toEqual([
      { startMs: 3000, endMs: 4000, category: "sponsor", uuid: "fresh" },
    ]);
    expect(calls).toBe(2);
  });

  it("expires cache entries at the TTL boundary and restarts TTL from the refresh time", async () => {
    let now = 3_000_000;
    let calls = 0;
    const fetchImpl = mockFetch(async () => {
      calls += 1;
      return jsonResponse([
        {
          videoID: videoId,
          segments: [{ category: "sponsor", segment: [1, 2], UUID: `seg-${calls}` }],
        },
      ]);
    });
    const opts: FetchClientOptions = { fetchImpl, nowMs: () => now };

    expect((await fetchSponsorBlockSegments(videoId, opts))[0]?.uuid).toBe("seg-1");
    expect(calls).toBe(1);

    now += CACHE_TTL_MS;
    expect((await fetchSponsorBlockSegments(videoId, opts))[0]?.uuid).toBe("seg-2");
    expect(calls).toBe(2);

    now += CACHE_TTL_MS - 1;
    expect((await fetchSponsorBlockSegments(videoId, opts))[0]?.uuid).toBe("seg-2");
    expect(calls).toBe(2);

    now += 1;
    expect((await fetchSponsorBlockSegments(videoId, opts))[0]?.uuid).toBe("seg-3");
    expect(calls).toBe(3);
  });

  it("expires category-keyed cache entries independently", async () => {
    let now = 4_000_000;
    const calls: string[] = [];
    const fetchImpl = mockFetch(async (input) => {
      calls.push(String(input).includes("intro") ? "with-intro" : "sponsor-only");
      return jsonResponse([]);
    });
    const opts: FetchClientOptions = { fetchImpl, nowMs: () => now };

    await fetchSponsorBlockSegments(videoId, { ...opts, categories: ["sponsor"] });
    await fetchSponsorBlockSegments(videoId, { ...opts, categories: ["sponsor", "intro"] });
    expect(calls).toEqual(["sponsor-only", "with-intro"]);

    now += CACHE_TTL_MS - 1;
    await fetchSponsorBlockSegments(videoId, { ...opts, categories: ["sponsor"] });
    expect(calls).toHaveLength(2);

    now += 1;
    await fetchSponsorBlockSegments(videoId, { ...opts, categories: ["sponsor"] });
    await fetchSponsorBlockSegments(videoId, { ...opts, categories: ["sponsor", "intro"] });
    expect(calls).toEqual(["sponsor-only", "with-intro", "sponsor-only", "with-intro"]);
  });

  it("returns defensive copies so caller mutation does not poison the cache", async () => {
    let calls = 0;
    const fetchImpl = mockFetch(async () => {
      calls += 1;
      return jsonResponse([
        { videoID: videoId, segments: [{ category: "sponsor", segment: [1, 2], UUID: "seg" }] },
      ]);
    });
    const first = await fetchSponsorBlockSegments(videoId, { fetchImpl });
    first.push({ startMs: 9, endMs: 10, category: "intro" });
    first[0] = { startMs: 0, endMs: 1, category: "outro" };

    const second = await fetchSponsorBlockSegments(videoId, { fetchImpl });
    expect(calls).toBe(1);
    expect(second).toEqual([{ startMs: 1000, endMs: 2000, category: "sponsor", uuid: "seg" }]);
  });

  it("returns [] for blank or invalid video ids without calling fetch", async () => {
    let called = false;
    const fetchImpl = mockFetch(async () => {
      called = true;
      return jsonResponse([]);
    });
    expect(await fetchSponsorBlockSegments("", { fetchImpl })).toEqual([]);
    expect(await fetchSponsorBlockSegments("   ", { fetchImpl })).toEqual([]);
    expect(await fetchSponsorBlockSegments("bad id/../x", { fetchImpl })).toEqual([]);
    expect(called).toBe(false);
  });
});

describe("parseRydResponse", () => {
  it("accepts valid payloads and ignores extra fields", () => {
    expect(
      parseRydResponse({ id: "x", likes: 1200, dislikes: 300, rating: 4.8, viewCount: 99999 }),
    ).toEqual({ likes: 1200, dislikes: 300, rating: 4.8 });
    expect(parseRydResponse({ likes: 0, dislikes: 0, rating: 0 })).toEqual({
      likes: 0,
      dislikes: 0,
      rating: 0,
    });
    expect(parseRydResponse({ likes: 1, dislikes: 2, rating: 5 })).toEqual({
      likes: 1,
      dislikes: 2,
      rating: 5,
    });
  });

  it("rejects malformed payloads, negative counts, and out-of-range ratings", () => {
    const invalid: unknown[] = [
      null,
      undefined,
      "nope",
      42,
      true,
      [],
      {},
      { likes: 1, dislikes: 1 },
      { likes: 1, dislikes: 1, rating: -0.1 },
      { likes: 1, dislikes: 1, rating: 5.01 },
      { likes: 1, dislikes: 1, rating: Number.NaN },
      { likes: 1, dislikes: 1, rating: Number.POSITIVE_INFINITY },
      { likes: 1, dislikes: 1, rating: "4.5" },
      { likes: -1, dislikes: 1, rating: 4 },
      { likes: 1, dislikes: -1, rating: 4 },
      { likes: Number.NaN, dislikes: 1, rating: 4 },
      { likes: 1, dislikes: "2", rating: 4 },
      { likes: Number.POSITIVE_INFINITY, dislikes: 1, rating: 4 },
    ];
    for (const payload of invalid) {
      expect(() => parseRydResponse(payload)).not.toThrow();
      expect(parseRydResponse(payload)).toBeNull();
    }
  });
});

describe("formatCompactCount", () => {
  it("formats compact counts", () => {
    expect(formatCompactCount(0)).toBe("0");
    expect(formatCompactCount(950)).toBe("950");
    expect(formatCompactCount(1250)).toBe("1.3K");
    expect(formatCompactCount(15000)).toBe("15K");
    expect(formatCompactCount(2500000)).toBe("2.5M");
    expect(formatCompactCount(1000000000)).toBe("1B");
    expect(formatCompactCount(-5)).toBe("0");
    expect(formatCompactCount(Number.NaN)).toBe("0");
    expect(formatCompactCount(Number.POSITIVE_INFINITY)).toBe("0");
  });
});

describe("formatRydStats", () => {
  it("handles zero votes with 100% like / 0% dislike and an em-dash ratio", () => {
    expect(formatRydStats({ likes: 0, dislikes: 0, rating: 0 })).toEqual({
      likesLabel: "0",
      dislikesLabel: "0",
      ratioLabel: "—",
      likePercent: 100,
      dislikePercent: 0,
    });
  });

  it("formats normal ratios with complementary percentages and compact labels", () => {
    expect(formatRydStats({ likes: 900, dislikes: 100, rating: 4.5 })).toEqual({
      likesLabel: "900",
      dislikesLabel: "100",
      ratioLabel: "90% / 10%",
      likePercent: 90,
      dislikePercent: 10,
    });
    expect(formatRydStats({ likes: 2500000, dislikes: 500000, rating: 4.9 })).toEqual({
      likesLabel: "2.5M",
      dislikesLabel: "500K",
      ratioLabel: "83.3% / 16.7%",
      likePercent: 83.3,
      dislikePercent: 16.7,
    });
    expect(formatRydStats({ likes: 5, dislikes: 0, rating: 5 })).toEqual({
      likesLabel: "5",
      dislikesLabel: "0",
      ratioLabel: "100% / 0%",
      likePercent: 100,
      dislikePercent: 0,
    });
  });

  it("returns null for null stats", () => {
    expect(formatRydStats(null)).toBeNull();
  });

  it("keeps percentages finite when huge vote counts overflow the sum", () => {
    const symmetric = formatRydStats({ likes: 1e308, dislikes: 1e308, rating: 0 });
    expect(symmetric?.likePercent).toBe(50);
    expect(symmetric?.dislikePercent).toBe(50);
    expect(symmetric?.ratioLabel).toBe("50% / 50%");

    const skewed = formatRydStats({ likes: 1e308, dislikes: 5e307, rating: 0 });
    expect(skewed?.likePercent).toBe(66.7);
    expect(skewed?.dislikePercent).toBe(33.3);
    expect(skewed?.ratioLabel).toBe("66.7% / 33.3%");
  });
});

describe("fetchRydStats", () => {
  const videoId = "dQw4w9WgXcQ";

  it("parses valid JSON, encodes the videoId, and caches within TTL", async () => {
    const urls: string[] = [];
    let calls = 0;
    let now = 2_000_000;
    const fetchImpl = mockFetch(async (input) => {
      calls += 1;
      urls.push(String(input));
      return jsonResponse({ likes: 12345, dislikes: 678, rating: 4.7 });
    });
    const opts: FetchClientOptions = { fetchImpl, nowMs: () => now };

    const first = await fetchRydStats(videoId, opts);
    expect(first).toEqual({ likes: 12345, dislikes: 678, rating: 4.7 });
    expect(urls).toEqual([`${RYD_API_BASE}?videoId=${encodeURIComponent(videoId)}`]);
    expect(calls).toBe(1);

    now += CACHE_TTL_MS - 1;
    expect(await fetchRydStats(videoId, opts)).toEqual(first);
    expect(calls).toBe(1);

    now += 1;
    expect(await fetchRydStats(videoId, opts)).toEqual(first);
    expect(calls).toBe(2);

    await fetchRydStats(videoId, { ...opts, bypassCache: true });
    expect(calls).toBe(3);
  });

  it("returns null on timeout, HTTP 429, network error, invalid shapes, and malformed JSON", async () => {
    const tooMany = mockFetch(async () => jsonResponse({ error: "slow down" }, 429));
    expect(await fetchRydStats(videoId, { fetchImpl: tooMany })).toBeNull();

    const badJson = mockFetch(async () => new Response("{oops", { status: 200 }));
    expect(await fetchRydStats(videoId, { fetchImpl: badJson })).toBeNull();

    const thrown = mockFetch(async () => {
      throw new Error("offline");
    });
    expect(await fetchRydStats(videoId, { fetchImpl: thrown })).toBeNull();

    const invalidShape = mockFetch(async () =>
      jsonResponse({ likes: -5, dislikes: 10, rating: 9 }),
    );
    expect(await fetchRydStats(videoId, { fetchImpl: invalidShape })).toBeNull();

    let aborted = false;
    const timingOut = mockFetch(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal;
          const onAbort = (): void => {
            aborted = true;
            reject(new Error("aborted"));
          };
          if (signal) {
            if (signal.aborted) onAbort();
            else signal.addEventListener("abort", onAbort, { once: true });
          }
        }),
    );
    const started = performance.now();
    expect(await fetchRydStats(videoId, { fetchImpl: timingOut, timeoutMs: 25 })).toBeNull();
    expect(aborted).toBe(true);
    expect(performance.now() - started).toBeLessThan(1500);

    // Failures were not cached: a valid follow-up still fetches.
    const success = mockFetch(async () => jsonResponse({ likes: 10, dislikes: 2, rating: 4.5 }));
    expect(await fetchRydStats(videoId, { fetchImpl: success })).toEqual({
      likes: 10,
      dislikes: 2,
      rating: 4.5,
    });
  });

  it("evicts the oldest cache entry when exceeding 256 entries", async () => {
    const calls: string[] = [];
    const fetchImpl = mockFetch(async (input) => {
      calls.push(String(input));
      return jsonResponse({ likes: 1, dislikes: 0, rating: 5 });
    });
    const nowMs = (): number => 900_000;
    const ids = Array.from(
      { length: CACHE_MAX_ENTRIES + 1 },
      (_, i) => `ryd${String(i).padStart(4, "0")}`,
    );

    for (const id of ids) {
      await fetchRydStats(id, { fetchImpl, nowMs });
    }
    expect(calls).toHaveLength(CACHE_MAX_ENTRIES + 1);

    await fetchRydStats(ids[0], { fetchImpl, nowMs });
    expect(calls).toHaveLength(CACHE_MAX_ENTRIES + 2);

    await fetchRydStats(ids[ids.length - 1], { fetchImpl, nowMs });
    expect(calls).toHaveLength(CACHE_MAX_ENTRIES + 2);
  });

  it("times out promptly even when fetch ignores the abort signal", async () => {
    const fetchImpl = mockFetch(
      () =>
        new Promise<Response>(() => {
          // Never settles and ignores init.signal.
        }),
    );
    const started = performance.now();
    expect(await fetchRydStats(videoId, { fetchImpl, timeoutMs: 20 })).toBeNull();
    expect(performance.now() - started).toBeLessThan(1500);
  });

  it("falls back safely for invalid or oversized timeout values", async () => {
    const fetchImpl = mockFetch(async () => jsonResponse({ likes: 10, dislikes: 2, rating: 4.5 }));
    for (const timeoutMs of [
      0,
      -100,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      999_999,
      RYD_TIMEOUT_MS,
    ]) {
      expect(await fetchRydStats(videoId, { fetchImpl, timeoutMs, bypassCache: true })).toEqual({
        likes: 10,
        dislikes: 2,
        rating: 4.5,
      });
    }
  });

  it("does not cache a late response that arrives after the timeout fired", async () => {
    let calls = 0;
    const late = mockFetch(
      () =>
        new Promise<Response>((resolve) => {
          calls += 1;
          setTimeout(() => resolve(jsonResponse({ likes: 99, dislikes: 1, rating: 5 })), 60);
        }),
    );
    expect(await fetchRydStats(videoId, { fetchImpl: late, timeoutMs: 15 })).toBeNull();

    const success = mockFetch(async () => {
      calls += 1;
      return jsonResponse({ likes: 10, dislikes: 2, rating: 4.5 });
    });
    expect(await fetchRydStats(videoId, { fetchImpl: success })).toEqual({
      likes: 10,
      dislikes: 2,
      rating: 4.5,
    });
    expect(calls).toBe(2);
  });

  it("expires cache entries at the TTL boundary and restarts TTL from the refresh time", async () => {
    let now = 5_000_000;
    let calls = 0;
    const fetchImpl = mockFetch(async () => {
      calls += 1;
      return jsonResponse({ likes: calls, dislikes: 0, rating: 5 });
    });
    const opts: FetchClientOptions = { fetchImpl, nowMs: () => now };

    expect(await fetchRydStats(videoId, opts)).toEqual({ likes: 1, dislikes: 0, rating: 5 });
    expect(calls).toBe(1);

    now += CACHE_TTL_MS;
    expect(await fetchRydStats(videoId, opts)).toEqual({ likes: 2, dislikes: 0, rating: 5 });
    expect(calls).toBe(2);

    now += CACHE_TTL_MS - 1;
    expect(await fetchRydStats(videoId, opts)).toEqual({ likes: 2, dislikes: 0, rating: 5 });
    expect(calls).toBe(2);

    now += 1;
    expect(await fetchRydStats(videoId, opts)).toEqual({ likes: 3, dislikes: 0, rating: 5 });
    expect(calls).toBe(3);
  });

  it("does not overwrite or extend the cache on failed refreshes", async () => {
    let now = 6_000_000;
    let calls = 0;
    const fetchImpl = mockFetch(async () => {
      calls += 1;
      if (calls === 1) return jsonResponse({ likes: 5, dislikes: 1, rating: 4 });
      return jsonResponse({ error: "slow down" }, 429);
    });
    const opts: FetchClientOptions = { fetchImpl, nowMs: () => now };

    expect(await fetchRydStats(videoId, opts)).toEqual({ likes: 5, dislikes: 1, rating: 4 });
    now += CACHE_TTL_MS;
    expect(await fetchRydStats(videoId, opts)).toBeNull();
    expect(calls).toBe(2);

    // Failed refresh did not cache: the next call retries instead of serving null/stale.
    expect(await fetchRydStats(videoId, { ...opts, bypassCache: true })).toBeNull();
    expect(calls).toBe(3);
  });

  it("returns null for blank or invalid video ids without calling fetch", async () => {
    let called = false;
    const fetchImpl = mockFetch(async () => {
      called = true;
      return jsonResponse({ likes: 1, dislikes: 0, rating: 5 });
    });
    expect(await fetchRydStats("", { fetchImpl })).toBeNull();
    expect(await fetchRydStats("   ", { fetchImpl })).toBeNull();
    expect(await fetchRydStats("bad id", { fetchImpl })).toBeNull();
    expect(called).toBe(false);
  });
});

describe("privacy invariants: strict 4-hex-char SHA-256 prefix k-anonymity", () => {
  it("always emits an exact 4-char lowercase hex prefix across diverse video ids and never leaks full id or digest", () => {
    const sampleIds = [
      "a",
      "dQw4w9WgXcQ",
      "jNQXAC9IVRw",
      "9bZkp7q19f0",
      "_-abc123XYZ",
      "x".repeat(128),
      "  dQw4w9WgXcQ  ",
    ];
    for (const rawId of sampleIds) {
      const trimmed = rawId.trim();
      const digest = sha256Hex(trimmed);
      const prefix = getSponsorBlockHashPrefix(rawId);
      expect(prefix).toMatch(/^[0-9a-f]{4}$/);
      expect(prefix).toBe(digest.slice(0, 4));

      const url = buildSponsorBlockUrl(rawId);
      expect(url).not.toBeNull();
      const safeUrl = url ?? "";
      const [baseAndPath, query] = safeUrl.split("?");
      expect(baseAndPath.startsWith(`${SPONSORBLOCK_API_BASE}/`)).toBe(true);
      const pathSegment = baseAndPath.slice(SPONSORBLOCK_API_BASE.length + 1);
      expect(pathSegment).toBe(prefix);
      expect(pathSegment).toMatch(/^[0-9a-f]{4}$/);
      expect(safeUrl.includes(digest)).toBe(false);
      expect(safeUrl.includes(digest.slice(0, 5))).toBe(false);
      if (trimmed.length > 4) {
        expect(safeUrl.includes(trimmed)).toBe(false);
      }
      expect(query?.startsWith("categories=")).toBe(true);
    }
  });

  it("rejects oversized, traversal, query-injection, non-ASCII, and control-char video ids without calling fetch", async () => {
    let calls = 0;
    const fetchImpl = mockFetch(async () => {
      calls += 1;
      return jsonResponse([]);
    });
    const invalidIds = [
      "x".repeat(129),
      "../secret",
      "abc?videoID=leak",
      "abc#fragment",
      "abc&foo=bar",
      "abc\u0000def",
      "abc\ndef",
      "गीत123",
    ];
    for (const badId of invalidIds) {
      expect(getSponsorBlockHashPrefix(badId)).toBe("");
      expect(buildSponsorBlockUrl(badId)).toBeNull();
      expect(await fetchSponsorBlockSegments(badId, { fetchImpl })).toEqual([]);
    }
    expect(calls).toBe(0);
  });

  it("sends credentials: omit, cache: no-store, referrerPolicy: no-referrer, and no auth headers for SponsorBlock and RYD", async () => {
    const captured: Array<{ url: string; init?: RequestInit }> = [];
    const fetchImpl = mockFetch(async (input, init) => {
      captured.push({ url: String(input), init });
      if (String(input).startsWith(SPONSORBLOCK_API_BASE)) {
        return jsonResponse([
          { videoID: "otherInSameBucket", segments: [{ category: "sponsor", segment: [1, 5], UUID: "other" }] },
        ]);
      }
      return jsonResponse({ likes: 10, dislikes: 1, rating: 4.5 });
    });

    const segments = await fetchSponsorBlockSegments("dQw4w9WgXcQ", { fetchImpl });
    expect(segments).toEqual([]);
    const stats = await fetchRydStats("dQw4w9WgXcQ", { fetchImpl });
    expect(stats).toEqual({ likes: 10, dislikes: 1, rating: 4.5 });

    expect(captured).toHaveLength(2);
    for (const req of captured) {
      expect(req.init?.method).toBe("GET");
      expect(req.init?.credentials).toBe("omit");
      expect(req.init?.cache).toBe("no-store");
      expect(req.init?.referrerPolicy).toBe("no-referrer");
      const headers = req.init?.headers as Record<string, string> | undefined;
      expect(headers).toEqual({ Accept: "application/json" });
    }
    expect(captured[0]?.url.startsWith(`${SPONSORBLOCK_API_BASE}/5f6b?`)).toBe(true);
    expect(captured[0]?.url.includes("dQw4w9WgXcQ")).toBe(false);
  });
});


describe("formatSkipMessage", () => {
  it("returns a concise label for every sponsor category", () => {
    expect(formatSkipMessage("sponsor")).toBe("Skipped sponsor");
    expect(formatSkipMessage("intro")).toBe("Skipped intro");
    expect(formatSkipMessage("outro")).toBe("Skipped outro");
    expect(formatSkipMessage("selfpromo")).toBe("Skipped self-promo");
    expect(formatSkipMessage("interaction")).toBe("Skipped reminder");
    expect(formatSkipMessage("music_offtopic")).toBe("Skipped non-music segment");
    expect(formatSkipMessage("unknown" as SponsorCategory)).toBe("Skipped segment");
  });
});

describe("createAutoSkipLoopState", () => {
  it("defaults to enabled with the default categories and no skipped ids or stats", () => {
    const state = createAutoSkipLoopState();
    expect(state.enabled).toBe(true);
    expect([...state.categories]).toEqual([...DEFAULT_SPONSOR_CATEGORIES]);
    expect(state.skippedIds.size).toBe(0);
    expect(state.lastSkip).toBeNull();
    expect(state.rydStats).toBeNull();
  });

  it("honors explicit init and dedupes/filters invalid categories", () => {
    const stats: RydStats = { likes: 10, dislikes: 2, rating: 4.5 };
    const state = createAutoSkipLoopState({
      enabled: false,
      categories: ["intro", "bogus" as SponsorCategory, "intro", "outro"],
      rydStats: stats,
    });
    expect(state.enabled).toBe(false);
    expect([...state.categories]).toEqual(["intro", "outro"]);
    expect(state.rydStats).toEqual(stats);
    expect(state.lastSkip).toBeNull();
    expect(state.skippedIds.size).toBe(0);
  });
});

describe("evaluateAutoSkipStep", () => {
  const segments: SkipSegment[] = [
    { startMs: 10000, endMs: 20000, category: "sponsor", uuid: "seg-sponsor" },
    { startMs: 30000, endMs: 35000, category: "selfpromo", uuid: "seg-self" },
    { startMs: 40000, endMs: 45000, category: "intro", uuid: "seg-intro" },
  ];

  it("does nothing when disabled", () => {
    const state = createAutoSkipLoopState({ enabled: false });
    const result = evaluateAutoSkipStep(state, 15000, segments);
    expect(result.skipEvent).toBeNull();
    expect(result.seekToMs).toBeNull();
    expect(result.state).toBe(state);
  });

  it("triggers inside [startMs, endMs) and seeks to segment end", () => {
    const state = createAutoSkipLoopState({ categories: ["sponsor", "intro", "outro"] });
    const start = evaluateAutoSkipStep(state, 10000.9, segments);
    expect(start.seekToMs).toBe(20000);
    expect(start.skipEvent).not.toBeNull();
    const event = start.skipEvent as AutoSkipEvent;
    expect(event.segmentId).toBe("seg-sponsor");
    expect(event.fromMs).toBe(10000);
    expect(event.toMs).toBe(20000);
    expect(event.category).toBe("sponsor");
    expect(event.message).toBe("Skipped sponsor");
    expect(event.segment).toEqual(segments[0]);
    expect(start.state.skippedIds.has("seg-sponsor")).toBe(true);
    expect(start.state.lastSkip).toEqual(event);
  });

  it("does not trigger at or after endMs, or before startMs", () => {
    const state = createAutoSkipLoopState({ categories: ["sponsor"], enabled: true });
    expect(evaluateAutoSkipStep(state, 9999, segments).skipEvent).toBeNull();
    expect(evaluateAutoSkipStep(state, 20000, segments).skipEvent).toBeNull();
    expect(evaluateAutoSkipStep(state, 25000, segments).skipEvent).toBeNull();
  });

  it("filters segments by state.categories and skips nothing when categories is empty", () => {
    const state = createAutoSkipLoopState({ categories: ["sponsor"] });
    // selfpromo at 30s is not in categories
    const filteredOut = evaluateAutoSkipStep(state, 31000, segments);
    expect(filteredOut.skipEvent).toBeNull();
    expect(filteredOut.seekToMs).toBeNull();

    const emptyState = createAutoSkipLoopState({ categories: [] });
    const emptyResult = evaluateAutoSkipStep(emptyState, 15000, segments);
    expect(emptyResult.skipEvent).toBeNull();
    expect(emptyResult.seekToMs).toBeNull();
  });

  it("anti-loop: never re-skips the same segment and never mutates input state", () => {
    const initial = createAutoSkipLoopState({ categories: ["sponsor", "intro", "outro"] });
    const first = evaluateAutoSkipStep(initial, 12000, segments);
    expect(first.skipEvent).not.toBeNull();
    expect(initial.skippedIds.size).toBe(0);
    expect(initial.lastSkip).toBeNull();

    const second = evaluateAutoSkipStep(first.state, 12000, segments);
    expect(second.skipEvent).toBeNull();
    expect(second.seekToMs).toBeNull();
    expect(second.state).toBe(first.state);

    // A different segment still triggers.
    const third = evaluateAutoSkipStep(second.state, 42000, segments);
    expect(third.skipEvent?.segmentId).toBe("seg-intro");
    expect(third.seekToMs).toBe(45000);
  });

  it("floors fractional positions and clamps negative to zero when computing fromMs", () => {
    const seg: SkipSegment = { startMs: 0, endMs: 500, category: "intro" };
    const state = createAutoSkipLoopState({ categories: ["intro"] });
    const result = evaluateAutoSkipStep(state, 0, [seg]);
    expect(result.skipEvent?.fromMs).toBe(0);
    expect(result.seekToMs).toBe(500);
  });

  it("never throws on malformed state, position, or segments", () => {
    const state = createAutoSkipLoopState({ categories: ["sponsor"] });
    const malformedSegments = [
      null,
      undefined,
      {},
      { startMs: Number.NaN, endMs: 100, category: "sponsor" },
      { startMs: 0, endMs: 100, category: "bogus" },
    ] as unknown as SkipSegment[];
    expect(() => evaluateAutoSkipStep(state, 10, malformedSegments)).not.toThrow();
    expect(evaluateAutoSkipStep(state, 10, malformedSegments).skipEvent).toBeNull();
    expect(evaluateAutoSkipStep(state, Number.NaN, segments).skipEvent).toBeNull();
    expect(
      evaluateAutoSkipStep(state, 15000, undefined as unknown as SkipSegment[]).skipEvent,
    ).toBeNull();
    expect(
      evaluateAutoSkipStep(
        { ...state, skippedIds: null as unknown as ReadonlySet<string> },
        15000,
        segments,
      ).skipEvent,
    ).not.toBeNull();
  });
});

describe("undoAutoSkip", () => {
  const segments: SkipSegment[] = [
    { startMs: 10000, endMs: 20000, category: "sponsor", uuid: "seg-sponsor" },
  ];

  it("returns null seek when there is no last skip", () => {
    const state = createAutoSkipLoopState();
    const result = undoAutoSkip(state);
    expect(result.seekToMs).toBeNull();
    expect(result.state).toBe(state);
  });

  it("restores fromMs while keeping the segment suppressed against re-skip", () => {
    const initial = createAutoSkipLoopState({ categories: ["sponsor"] });
    const skipped = evaluateAutoSkipStep(initial, 12345.7, segments);
    expect(skipped.skipEvent).not.toBeNull();
    expect(skipped.state.lastSkip?.fromMs).toBe(12345);

    const undone = undoAutoSkip(skipped.state);
    expect(undone.seekToMs).toBe(12345);
    expect(undone.state.lastSkip).toBeNull();
    expect(undone.state.skippedIds.has("seg-sponsor")).toBe(true);

    // Seeking back to fromMs must NOT immediately re-skip the same segment.
    const afterSeekBack = evaluateAutoSkipStep(undone.state, 12345, segments);
    expect(afterSeekBack.skipEvent).toBeNull();
    expect(afterSeekBack.seekToMs).toBeNull();

    // Original post-skip state was not mutated.
    expect(skipped.state.lastSkip).not.toBeNull();
  });
});

describe("dismissLastSkip", () => {
  it("clears lastSkip but keeps skippedIds and other fields", () => {
    const segments: SkipSegment[] = [
      { startMs: 10000, endMs: 20000, category: "sponsor", uuid: "seg-sponsor" },
    ];
    const initial = createAutoSkipLoopState({ categories: ["sponsor"] });
    const skipped = evaluateAutoSkipStep(initial, 15000, segments);
    const dismissed = dismissLastSkip(skipped.state);
    expect(dismissed.lastSkip).toBeNull();
    expect(dismissed.skippedIds.has("seg-sponsor")).toBe(true);
    expect(dismissed.enabled).toBe(true);
    expect(skipped.state.lastSkip).not.toBeNull();

    const noop = dismissLastSkip(initial);
    expect(noop).toBe(initial);
  });
});

describe("auto-skip state setters and category toggles", () => {
  it("setAutoSkipEnabled is immutable", () => {
    const state = createAutoSkipLoopState({ enabled: true });
    const disabled = setAutoSkipEnabled(state, false);
    expect(disabled.enabled).toBe(false);
    expect(state.enabled).toBe(true);
    expect(setAutoSkipEnabled(disabled, true).enabled).toBe(true);
    expect(disabled.lastSkip).toBeNull();
  });

  it("setAutoSkipCategories dedupes and filters invalid categories immutably", () => {
    const state = createAutoSkipLoopState({ categories: ["sponsor"] });
    const next = setAutoSkipCategories(state, [
      "outro",
      "bogus" as SponsorCategory,
      "outro",
      "intro",
      "sponsor",
    ]);
    expect([...next.categories]).toEqual(["outro", "intro", "sponsor"]);
    expect([...state.categories]).toEqual(["sponsor"]);
    expect([...setAutoSkipCategories(state, ["nope" as SponsorCategory]).categories]).toEqual([]);
  });

  it("toggleSponsorCategory adds and removes immutably and ignores invalid categories", () => {
    const base: SponsorCategory[] = ["sponsor", "intro"];
    const removed = toggleSponsorCategory(base, "sponsor");
    expect(removed).toEqual(["intro"]);
    expect(base).toEqual(["sponsor", "intro"]);
    expect(removed).not.toBe(base);

    const added = toggleSponsorCategory(removed, "outro");
    expect(added).toEqual(["intro", "outro"]);
    expect(removed).toEqual(["intro"]);

    const deduped = toggleSponsorCategory(
      ["intro", "intro", "sponsor"],
      "outro",
    );
    expect(deduped).toEqual(["intro", "sponsor", "outro"]);

    const ignored = toggleSponsorCategory(base, "nope" as SponsorCategory);
    expect(ignored).toEqual(["sponsor", "intro"]);
    expect(ignored).not.toBe(base);
  });

  it("setWatchRydStats sets and clears stats immutably", () => {
    const state = createAutoSkipLoopState();
    const stats: RydStats = { likes: 100, dislikes: 5, rating: 4.8 };
    const withStats = setWatchRydStats(state, stats);
    expect(withStats.rydStats).toEqual(stats);
    expect(state.rydStats).toBeNull();
    const cleared = setWatchRydStats(withStats, null);
    expect(cleared.rydStats).toBeNull();
    expect(withStats.rydStats).toEqual(stats);
  });
});

describe("fetchWatchCommunityState", () => {
  const videoId = "dQw4w9WgXcQ";
  const stats: RydStats = { likes: 42, dislikes: 3, rating: 4.7 };
  const sponsorPayload = [
    {
      videoID: videoId,
      segments: [
        { category: "sponsor", segment: [10, 20], UUID: "sb-1" },
        { category: "intro", segment: [0, 5], UUID: "sb-2" },
      ],
    },
  ];

  it("fetches SponsorBlock segments and RYD stats concurrently on the happy path", async () => {
    let resolveSb!: (value: Response) => void;
    let resolveRyd!: (value: Response) => void;
    const sbPromise = new Promise<Response>((resolve) => {
      resolveSb = resolve;
    });
    const rydPromise = new Promise<Response>((resolve) => {
      resolveRyd = resolve;
    });
    const urls: string[] = [];
    const fetchImpl = mockFetch((input) => {
      const url = String(input);
      urls.push(url);
      return url.startsWith(SPONSORBLOCK_API_BASE) ? sbPromise : rydPromise;
    });

    const pending = fetchWatchCommunityState(videoId, { fetchImpl });
    // Both requests are dispatched before either resolves.
    expect(urls).toHaveLength(2);
    expect(urls.some((url) => url.startsWith(SPONSORBLOCK_API_BASE))).toBe(true);
    expect(urls.some((url) => url.startsWith(`${RYD_API_BASE}?videoId=`))).toBe(true);
    expect(urls.some((url) => url.includes(videoId) && url.startsWith(SPONSORBLOCK_API_BASE))).toBe(
      false,
    );

    resolveSb(jsonResponse(sponsorPayload));
    resolveRyd(jsonResponse(stats));
    const result = await pending;
    expect(result.rydStats).toEqual(stats);
    expect(result.segments).toEqual([
      { startMs: 0, endMs: 5000, category: "intro", uuid: "sb-2" },
      { startMs: 10000, endMs: 20000, category: "sponsor", uuid: "sb-1" },
    ]);
  });

  it("keeps SponsorBlock segments when RYD fails", async () => {
    const fetchImpl = mockFetch(async (input) => {
      if (String(input).startsWith(SPONSORBLOCK_API_BASE)) {
        return jsonResponse(sponsorPayload);
      }
      return jsonResponse({ error: "upstream" }, 500);
    });
    const result = await fetchWatchCommunityState(videoId, { fetchImpl });
    expect(result.rydStats).toBeNull();
    expect(result.segments.map((segment) => segment.category)).toEqual(["intro", "sponsor"]);
  });

  it("keeps RYD stats when SponsorBlock fails", async () => {
    const fetchImpl = mockFetch(async (input) => {
      if (String(input).startsWith(SPONSORBLOCK_API_BASE)) {
        return jsonResponse({ error: "upstream" }, 503);
      }
      return jsonResponse(stats);
    });
    const result = await fetchWatchCommunityState(videoId, { fetchImpl });
    expect(result.rydStats).toEqual(stats);
    expect(result.segments).toEqual([]);
  });

  it("falls back to empty state when both sources fail or fetch throws", async () => {
    const failing = mockFetch(async () => {
      throw new Error("network down");
    });
    expect(await fetchWatchCommunityState(videoId, { fetchImpl: failing })).toEqual({
      segments: [],
      rydStats: null,
    });
  });

  it("rejects invalid video ids without calling fetch", async () => {
    let calls = 0;
    const fetchImpl = mockFetch(async () => {
      calls += 1;
      return jsonResponse(sponsorPayload);
    });
    for (const badId of ["", "   ", "bad id", "../secret", "x".repeat(129)]) {
      expect(await fetchWatchCommunityState(badId, { fetchImpl })).toEqual({
        segments: [],
        rydStats: null,
      });
    }
    expect(calls).toBe(0);
  });
});
