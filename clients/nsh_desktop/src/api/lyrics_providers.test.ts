import { describe, expect, it } from "bun:test";
import type { FetchSyncedLyricsParams } from "../ytmusic_live";
import type { LyricsResult } from "../model/v1_contracts";
import {
  LYRICS_CACHE_MAX_ENTRIES,
  LYRICS_CACHE_NEGATIVE_TTL_MS,
  LYRICS_CACHE_POSITIVE_TTL_MS,
  LYRICS_PROVIDER_TIMEOUT_MS,
  LYRICS_WATERFALL_ORDER,
  LyricsLruCache,
  LyricsResolver,
  buildLyricsCacheKey,
  coerceProviderPayload,
  durationBucket,
  normalizeProviderPayload,
  normalizeTimedTextCues,
  parseLrcSidecar,
  parseTimedTextVtt,
  parseTimedTextXml,
  type LyricsProviderFetch,
  type RawLyricsProviderResult,
} from "./lyrics_providers";

const syncedResult = (words: string[] = ["ok"]): LyricsResult => ({
  source: "lrclib",
  synced: true,
  lines: [{ startMs: 1000, endMs: 2000, words }],
});

const emptyResult = (): LyricsResult => ({ source: "none", synced: false, lines: [] });

const baseParams = (over: Partial<FetchSyncedLyricsParams> = {}): FetchSyncedLyricsParams => ({
  videoId: "abcdefghijk",
  title: "Song",
  artist: "Artist",
  durationMs: 180_000,
  ...over,
});

const expectNoLitChars = (value: unknown): void => {
  expect(JSON.stringify(value)).not.toContain("lit_chars");
};

describe("lyrics waterfall constants", () => {
  it("locks the waterfall order, timeout and cache bounds", () => {
    expect(LYRICS_WATERFALL_ORDER).toEqual([
      "local_lrc",
      "lrclib_synced",
      "ytm_timedtext",
      "betterlyrics",
      "plain",
    ]);
    expect(LYRICS_PROVIDER_TIMEOUT_MS).toBe(4000);
    expect(LYRICS_CACHE_MAX_ENTRIES).toBe(256);
    expect(LYRICS_CACHE_POSITIVE_TTL_MS).toBe(6 * 60 * 60 * 1000);
    expect(LYRICS_CACHE_NEGATIVE_TTL_MS).toBe(10 * 60 * 1000);
  });
});

describe("parseLrcSidecar", () => {
  it("parses [mm:ss.xx]/[mm:ss.xxx], metadata tags, multi-timestamps and Devanagari words", () => {
    const lrc = [
      "[ti:Song]",
      "[ar:Artist]",
      "[00:01.00]प्रेम की धुन",
      "[00:03.250]नमस्ते क्षमा",
    ].join("\r\n");
    expect(parseLrcSidecar(lrc)).toEqual([
      { startMs: 1000, endMs: 3250, words: ["प्रेम", "की", "धुन"] },
      { startMs: 3250, endMs: 7250, words: ["नमस्ते", "क्षमा"] },
    ]);

    const multi = parseLrcSidecar("[00:01.50][00:10.250]repeated line");
    expect(multi.map((line) => line.startMs)).toEqual([1500, 10250]);
    expect(multi.map((line) => line.words)).toEqual([
      ["repeated", "line"],
      ["repeated", "line"],
    ]);
    expect(multi[0]?.endMs).toBe(10250);
    expect(multi[1]?.endMs).toBe(14250);
  });

  it("handles three-or-more timestamps per line, metadata prefixes and interleaved ordering", () => {
    const triple = parseLrcSidecar("[00:01.00][00:30.5][01:00]chorus", 70_000);
    expect(triple.map((line) => line.startMs)).toEqual([1000, 30500, 60000]);
    expect(triple.map((line) => line.endMs)).toEqual([30500, 60000, 70_000]);
    expect(triple.every((line) => line.words.join(" ") === "chorus")).toBe(true);

    const prefixed = parseLrcSidecar("[al:x][00:02.00][00:04.00]प्रेम की धुन");
    expect(prefixed).toEqual([
      { startMs: 2000, endMs: 4000, words: ["प्रेम", "की", "धुन"] },
      { startMs: 4000, endMs: 8000, words: ["प्रेम", "की", "धुन"] },
    ]);

    const duplicated = parseLrcSidecar("[00:05.00][00:05.00]same");
    expect(duplicated.map((line) => line.startMs)).toEqual([5000, 5000]);
    expect(duplicated.map((line) => line.words)).toEqual([["same"], ["same"]]);

    const interleaved = parseLrcSidecar("[00:10.00][00:02.00]x\n[00:05.00]y", 12_000);
    expect(interleaved).toEqual([
      { startMs: 2000, endMs: 5000, words: ["x"] },
      { startMs: 5000, endMs: 10_000, words: ["y"] },
      { startMs: 10_000, endMs: 12_000, words: ["x"] },
    ]);
  });

  it("combines multi-timestamps with inline timestamps and skips invalid tags on the same line", () => {
    const inline = parseLrcSidecar("[00:01.00][00:08.00]a <00:02.00>b");
    expect(inline.map((line) => line.startMs)).toEqual([1000, 8000]);
    expect(inline.map((line) => line.words)).toEqual([
      ["a", "b"],
      ["a", "b"],
    ]);

    const mixed = parseLrcSidecar("[00:60.00][00:03:50]ok");
    expect(mixed).toEqual([{ startMs: 3500, endMs: 7500, words: ["ok"] }]);

    expect(parseLrcSidecar("[00:01.00][00:02.00]")).toEqual([]);
  });

  it("applies [offset] with positive values moving lyrics earlier and clamps at zero", () => {
    expect(parseLrcSidecar("[offset:500]\n[00:10.00]hello")[0]?.startMs).toBe(9500);
    expect(parseLrcSidecar("[offset:-500]\n[00:10.00]hello")[0]?.startMs).toBe(10500);
    expect(parseLrcSidecar("[offset:20000]\n[00:05.00]early")[0]?.startMs).toBe(0);
    expect(parseLrcSidecar("[offset:not-a-number]\n[00:10.00]hello")[0]?.startMs).toBe(10000);
  });

  it("tolerates offset-tag whitespace, case, signs, fractional text and clamping", () => {
    expect(parseLrcSidecar("[offset: 250 ]\n[00:02.00]a")[0]?.startMs).toBe(1750);
    expect(parseLrcSidecar("[OFFSET:+750]\n[00:02.00]a")[0]?.startMs).toBe(1250);
    expect(parseLrcSidecar("[offset:-2500]\n[00:02.00]a")[0]?.startMs).toBe(4500);
    expect(parseLrcSidecar("[offset:-0]\n[00:02.00]a")[0]?.startMs).toBe(2000);
    expect(parseLrcSidecar("[offset:12.5]\n[00:10.00]a")[0]?.startMs).toBe(10000);
    expect(parseLrcSidecar("[offset:99999999]\n[00:10.00]a")[0]?.startMs).toBe(0);
    expect(parseLrcSidecar("[offset:-99999999]\n[00:10.00]a")[0]?.startMs).toBe(3_610_000);
    expect(parseLrcSidecar("[offset:500]\n[offset:1000]\n[00:10.00]a")[0]?.startMs).toBe(9500);
    expect(parseLrcSidecar("[00:10.00]hello\n[offset:1000]")[0]?.startMs).toBe(9000);
  });

  it("applies [offset] to every multi-timestamp entry and derived end times", () => {
    const shifted = parseLrcSidecar("[offset:500]\n[00:02.00][00:04.00]x");
    expect(shifted.map((line) => line.startMs)).toEqual([1500, 3500]);
    expect(shifted.map((line) => line.endMs)).toEqual([3500, 7500]);

    const fallback = parseLrcSidecar("[offset:500]\n[00:10.00]a\n[00:12.00]b", 20_000);
    expect(fallback).toEqual([
      { startMs: 9500, endMs: 11500, words: ["a"] },
      { startMs: 11500, endMs: 20_000, words: ["b"] },
    ]);
  });

  it("tolerates timestamp variants, inline timestamps, malformed tags and fallback duration", () => {
    const lrc = "[00:01.5]a <00:02.00>b\n[00:01.05]c\n[01:02]d\n[00:60.00]skip";
    const lines = parseLrcSidecar(lrc, 70_000);
    expect(lines.map((line) => line.startMs)).toEqual([1050, 1500, 62000]);
    expect(lines.map((line) => line.words)).toEqual([["c"], ["a", "b"], ["d"]]);
    expect(lines[2]?.endMs).toBe(70_000);

    expect(parseLrcSidecar("", 1000)).toEqual([]);
    expect(parseLrcSidecar(null)).toEqual([]);
    expect(parseLrcSidecar(undefined)).toEqual([]);
    expect(parseLrcSidecar(42)).toEqual([]);
    expect(parseLrcSidecar("[not:a:timestamp]\nplain lyric")).toEqual([]);
  });

  it("decodes UTF-8 bytes and malformed bytes without throwing", () => {
    const bytes = new TextEncoder().encode("[00:01.00]प्रेम की धुन");
    expect(parseLrcSidecar(bytes)).toEqual([
      { startMs: 1000, endMs: 5000, words: ["प्रेम", "की", "धुन"] },
    ]);

    const malformed = new Uint8Array([0xff, 0xfe, 0x00, 0x5b, 0xc3, 0x28, 0x5d]);
    expect(() => parseLrcSidecar(malformed)).not.toThrow();
    expect(parseLrcSidecar(malformed.buffer)).toEqual([]);

    const bom = new Uint8Array([0xef, 0xbb, 0xbf]);
    expect(parseLrcSidecar(bom)).toEqual([]);
  });

  it("survives truncated, overlong, surrogate and out-of-range UTF-8 sequences", () => {
    const enc = (text: string): Uint8Array => new TextEncoder().encode(text);

    const loneContinuation = new Uint8Array([...enc("[00:01.00]a"), 0x80, 0xbf]);
    expect(() => parseLrcSidecar(loneContinuation)).not.toThrow();
    const lone = parseLrcSidecar(loneContinuation);
    expect(lone).toHaveLength(1);
    expect(lone[0]?.startMs).toBe(1000);
    expect(lone[0]?.words[0]?.startsWith("a")).toBe(true);

    const truncatedDevanagari = new Uint8Array([
      ...enc("[00:01.00]"),
      0xe0,
      0xa4,
      0x0a,
      ...enc("[00:02.00]ok"),
    ]);
    const truncated = parseLrcSidecar(truncatedDevanagari);
    expect(truncated.map((line) => line.startMs)).toEqual([1000, 2000]);
    expect(truncated[1]).toEqual({ startMs: 2000, endMs: 6000, words: ["ok"] });

    const overlongAndSurrogate = new Uint8Array([
      ...enc("[00:01.00]"),
      0xc0,
      0xaf,
      0xed,
      0xa0,
      0x80,
      0xf5,
      0x80,
      0x80,
      0x80,
    ]);
    expect(() => parseLrcSidecar(overlongAndSurrogate)).not.toThrow();
    const weird = parseLrcSidecar(overlongAndSurrogate);
    expect(weird).toHaveLength(1);
    expect(weird[0]?.startMs).toBe(1000);

    const brokenMiddle = new Uint8Array([
      ...enc("[00:01.00]प्रेम "),
      0xe0,
      0xa4,
      ...enc(" धुन"),
    ]);
    const middle = parseLrcSidecar(brokenMiddle);
    expect(middle).toHaveLength(1);
    expect(middle[0]?.startMs).toBe(1000);
    expect(middle[0]?.words).toContain("प्रेम");
    expect(middle[0]?.words).toContain("धुन");

    const brokenTag = new Uint8Array([...enc("[00:"), 0xc3, 0x28, ...enc(".00]bad")]);
    expect(parseLrcSidecar(brokenTag)).toEqual([]);
  });

  it("handles BOM bytes, embedded NUL bytes and offset byte views", () => {
    const enc = (text: string): Uint8Array => new TextEncoder().encode(text);

    const withBom = new Uint8Array([0xef, 0xbb, 0xbf, ...enc("[00:01.00]ok")]);
    expect(parseLrcSidecar(withBom)).toEqual([{ startMs: 1000, endMs: 5000, words: ["ok"] }]);

    const withNul = new Uint8Array([...enc("[00:01.00]a"), 0x00, ...enc("b")]);
    expect(parseLrcSidecar(withNul)).toEqual([{ startMs: 1000, endMs: 5000, words: ["ab"] }]);

    const full = enc("zz[00:02.00]ok");
    const view = full.subarray(2);
    expect(parseLrcSidecar(view)).toEqual([{ startMs: 2000, endMs: 6000, words: ["ok"] }]);
    const dataView = new DataView(full.buffer, full.byteOffset + 2, full.byteLength - 2);
    expect(parseLrcSidecar(dataView)).toEqual([{ startMs: 2000, endMs: 6000, words: ["ok"] }]);

    expect(parseLrcSidecar(new Uint8Array(0))).toEqual([]);
    expect(parseLrcSidecar(new ArrayBuffer(0))).toEqual([]);
  });
});

describe("timedtext / caption normalizer", () => {
  it("maps JSON3 events into whole-word Devanagari-safe lines", () => {
    const json3 = {
      events: [
        {
          tStartMs: 0,
          dDurationMs: 1500,
          segs: [{ utf8: "नमस्ते" }, { utf8: " " }, { utf8: "प्रेम" }],
        },
        {
          tStartMs: 1500,
          dDurationMs: 2000,
          segs: [{ utf8: "क्षमा\nसे" }],
        },
        { tStartMs: 4000, dDurationMs: 500, segs: [{ utf8: "\n" }] },
      ],
    };
    const lines = normalizeTimedTextCues(json3);
    expect(lines).toEqual([
      { startMs: 0, endMs: 1500, words: ["नमस्ते", "प्रेम"] },
      { startMs: 1500, endMs: 3500, words: ["क्षमा", "से"] },
    ]);
    expectNoLitChars(lines);
    for (const line of lines) {
      expect(Object.keys(line).sort()).toEqual(["endMs", "startMs", "words"]);
    }
  });

  it("parses timedtext XML with entities, tags and Devanagari conjuncts", () => {
    const xml =
      '<transcript><text start="1.5" dur="2">प्रेम &amp; धुन<timestamp t="2"/> है</text>' +
      '<text start="4" dur="1.5">नमस्ते क्षमा</text></transcript>';
    const lines = parseTimedTextXml(xml);
    expect(lines).toEqual([
      { startMs: 1500, endMs: 3500, words: ["प्रेम", "&", "धुन", "है"] },
      { startMs: 4000, endMs: 5500, words: ["नमस्ते", "क्षमा"] },
    ]);
    expect(normalizeTimedTextCues(xml)).toEqual(lines);
  });

  it("parses WebVTT cues and flexible cue objects", () => {
    const vtt = [
      "WEBVTT",
      "",
      "00:00:01.000 --> 00:00:03.000",
      "प्रेम की धुन",
      "",
      "00:00:03.000 --> 00:00:05.000",
      "नमस्ते <c>दुनिया</c>",
    ].join("\n");
    const lines = parseTimedTextVtt(vtt);
    expect(lines).toEqual([
      { startMs: 1000, endMs: 3000, words: ["प्रेम", "की", "धुन"] },
      { startMs: 3000, endMs: 5000, words: ["नमस्ते", "दुनिया"] },
    ]);
    expect(normalizeTimedTextCues(vtt)).toEqual(lines);

    const cues = normalizeTimedTextCues([
      { start: 1, end: 3, text: "one two" },
      { startMs: 3000, words: ["three", "four"] },
      { startMs: 6000, text: "   " },
    ]);
    expect(cues).toEqual([
      { startMs: 1000, endMs: 3000, words: ["one", "two"] },
      { startMs: 3000, endMs: 7000, words: ["three", "four"] },
    ]);
  });

  it("never throws on malformed timedtext input", () => {
    expect(normalizeTimedTextCues(null)).toEqual([]);
    expect(normalizeTimedTextCues(undefined)).toEqual([]);
    expect(normalizeTimedTextCues("")).toEqual([]);
    expect(normalizeTimedTextCues("not json or captions")).toEqual([]);
    expect(normalizeTimedTextCues("{broken json")).toEqual([]);
    expect(normalizeTimedTextCues("<transcript></transcript>")).toEqual([]);
    expect(normalizeTimedTextCues([null, 42, "bad", { startMs: "x" }])).toEqual([]);
    expect(parseTimedTextXml(null)).toEqual([]);
    expect(parseTimedTextVtt(null)).toEqual([]);
  });
});

describe("normalizeProviderPayload", () => {
  it("maps all provider ids onto the frozen source union and rejects unknown sources", () => {
    const lines = [{ startMs: 0, endMs: 1000, text: "प्रेम", words: ["प्रेम"] }];
    expect(normalizeProviderPayload({ source: "local_lrc", synced: true, lines })?.source).toBe("lrclib");
    expect(normalizeProviderPayload({ source: "lrclib_synced", synced: true, lines })?.source).toBe("lrclib");
    expect(normalizeProviderPayload({ source: "ytm_timedtext", synced: true, lines })?.source).toBe("ytm");
    expect(normalizeProviderPayload({ source: "ytmusic", synced: true, lines })?.source).toBe("ytm");
    expect(normalizeProviderPayload({ source: "betterlyrics", synced: true, lines })?.source).toBe("lrclib");
    expect(normalizeProviderPayload({ source: "plain", synced: false, lines })?.source).toBe("lrclib");
    expect(normalizeProviderPayload({ source: "some-random-scraper", synced: true, lines })).toBeNull();
    expect(normalizeProviderPayload({ source: "lrclib", lines: "not-an-array" })).toBeNull();
    expect(normalizeProviderPayload(null)).toBeNull();
  });

  it("falls back to plainText as unsynced whole-word lines and clamps timestamps", () => {
    const plain = normalizeProviderPayload({ source: "lrclib", plainText: "प्रेम की धुन\n\nनमस्ते" });
    expect(plain).toEqual({
      source: "lrclib",
      synced: false,
      lines: [
        { startMs: 0, endMs: 0, words: ["प्रेम", "की", "धुन"] },
        { startMs: 0, endMs: 0, words: ["नमस्ते"] },
      ],
    });
    const clamped = normalizeProviderPayload({
      source: "lrclib",
      synced: true,
      lines: [{ startMs: -5, endMs: -10, text: "ok", words: [] }],
    });
    expect(clamped?.lines).toEqual([{ startMs: 0, endMs: 0, words: ["ok"] }]);
    expectNoLitChars(plain);
    expectNoLitChars(clamped);
  });
});

describe("LyricsLruCache", () => {
  it("defaults to 256 entries, 6h positive TTL and 10m negative TTL", () => {
    const cache = new LyricsLruCache();
    expect(cache.maxEntries).toBe(256);
    expect(cache.positiveTtlMs).toBe(LYRICS_CACHE_POSITIVE_TTL_MS);
    expect(cache.negativeTtlMs).toBe(LYRICS_CACHE_NEGATIVE_TTL_MS);
  });

  it("honors positive and negative TTL expiry", () => {
    let now = 0;
    const cache = new LyricsLruCache({ now: () => now });
    cache.set("pos", syncedResult(), "lrclib_synced");
    cache.set("neg", emptyResult(), "none");

    now = LYRICS_CACHE_NEGATIVE_TTL_MS - 1;
    expect(cache.get("pos")?.result.source).toBe("lrclib");
    expect(cache.get("pos")?.cached).toBe(true);
    expect(cache.get("neg")?.result.source).toBe("none");

    now = LYRICS_CACHE_NEGATIVE_TTL_MS;
    expect(cache.get("neg")).toBeUndefined();
    expect(cache.get("pos")?.provider).toBe("lrclib_synced");

    now = LYRICS_CACHE_POSITIVE_TTL_MS - 1;
    expect(cache.get("pos")?.result.lines).toHaveLength(1);

    now = LYRICS_CACHE_POSITIVE_TTL_MS;
    expect(cache.get("pos")).toBeUndefined();
    expect(cache.size).toBe(0);
  });

  it("evicts least-recently-used entries and never grows past maxEntries", () => {
    const cache = new LyricsLruCache({ maxEntries: 3, now: () => 0 });
    cache.set("a", syncedResult(["a"]), "lrclib_synced");
    cache.set("b", syncedResult(["b"]), "lrclib_synced");
    cache.set("c", syncedResult(["c"]), "lrclib_synced");
    expect(cache.get("a")?.result.lines[0]?.words).toEqual(["a"]);
    cache.set("d", syncedResult(["d"]), "lrclib_synced");
    expect(cache.get("b")).toBeUndefined();
    expect(cache.get("a")?.result.lines[0]?.words).toEqual(["a"]);
    expect(cache.get("c")?.result.lines[0]?.words).toEqual(["c"]);
    expect(cache.get("d")?.result.lines[0]?.words).toEqual(["d"]);
    expect(cache.size).toBe(3);

    const bounded = new LyricsLruCache({ now: () => 0 });
    for (let i = 0; i < 300; i += 1) {
      bounded.set(`k${i}`, syncedResult([`w${i}`]), "lrclib_synced");
    }
    expect(bounded.size).toBe(LYRICS_CACHE_MAX_ENTRIES);
    expect(bounded.get("k0")).toBeUndefined();
    expect(bounded.get("k43")).toBeUndefined();
    expect(bounded.get("k44")?.result.lines[0]?.words).toEqual(["w44"]);
    expect(bounded.get("k299")?.result.lines[0]?.words).toEqual(["w299"]);
  });

  it("returns cloned results so callers cannot mutate cached data", () => {
    const cache = new LyricsLruCache({ now: () => 0 });
    const original = syncedResult(["safe"]);
    cache.set("k", original, "lrclib_synced");
    (original.lines[0]?.words as string[]).push("mutated");
    expect(cache.get("k")?.result.lines[0]?.words).toEqual(["safe"]);
  });

  it("builds normalized duration-bucketed cache keys", () => {
    const keyA = buildLyricsCacheKey({
      videoId: " abcdefghijk ",
      title: "  Song   Title ",
      artist: "Artist",
      durationMs: 180_400,
    });
    const keyB = buildLyricsCacheKey({
      videoId: "abcdefghijk",
      title: "song title",
      artist: "ARTIST",
      durationMs: 181_000,
    });
    expect(keyA).toBe(keyB);
    expect(keyA).toBe("abcdefghijk|song title|artist|36");
    expect(buildLyricsCacheKey({ title: "song title", durationMs: 200_000 })).not.toBe(keyA);
    expect(durationBucket(0)).toBe(0);
    expect(durationBucket(-100)).toBe(0);
    expect(durationBucket(5000)).toBe(1);
  });
});

describe("LyricsResolver waterfall", () => {
  const makeProviders = (
    overrides: Partial<Record<string, LyricsProviderFetch>> = {}
  ): { providers: Partial<Record<string, LyricsProviderFetch>>; calls: string[] } => {
    const calls: string[] = [];
    const payloads: Record<string, RawLyricsProviderResult> = {
      lrclib_synced: null,
      ytm_timedtext: null,
      betterlyrics: null,
      plain: null,
    };
    const providers: Partial<Record<string, LyricsProviderFetch>> = {};
    for (const id of LYRICS_WATERFALL_ORDER) {
      if (overrides[id]) {
        providers[id] = overrides[id];
        continue;
      }
      if (id === "local_lrc") {
        providers[id] = async () => {
          calls.push(id);
          return null;
        };
        continue;
      }
      providers[id] = async () => {
        calls.push(id);
        return payloads[id] ?? null;
      };
    }
    return { providers, calls };
  };

  it("stops at the first provider that yields usable lines in the locked order", async () => {
    const { providers, calls } = makeProviders({
      betterlyrics: async () => {
        calls.push("betterlyrics");
        return {
          source: "betterlyrics",
          synced: true,
          lines: [{ startMs: 500, endMs: 1500, text: "प्रेम की धुन", words: [] }],
        };
      },
    });
    const resolver = new LyricsResolver({
      providers,
      cache: new LyricsLruCache({ now: () => 0 }),
    });
    const outcome = await resolver.resolve({ params: baseParams(), cacheKey: "key-1" });
    expect(calls).toEqual(["local_lrc", "lrclib_synced", "ytm_timedtext", "betterlyrics"]);
    expect(outcome.provider).toBe("betterlyrics");
    expect(outcome.cached).toBe(false);
    expect(outcome.result).toEqual({
      source: "lrclib",
      synced: true,
      lines: [{ startMs: 500, endMs: 1500, words: ["प्रेम", "की", "धुन"] }],
    });
    expectNoLitChars(outcome.result);
  });

  it("lets local_lrc win without touching downstream providers", async () => {
    const { providers, calls } = makeProviders({
      local_lrc: async (_params, context) => {
        calls.push(`local:${String(context.track)}:${context.provider}`);
        return "[00:01.00]स्थानीय गीत";
      },
    });
    const resolver = new LyricsResolver({ providers, cache: null });
    const outcome = await resolver.resolve({
      params: baseParams(),
      cacheKey: "local-key",
      track: { videoId: "local-1" },
    });
    expect(calls).toEqual(["local:[object Object]:local_lrc"]);
    expect(outcome.provider).toBe("local_lrc");
    expect(outcome.result).toEqual({
      source: "lrclib",
      synced: true,
      lines: [{ startMs: 1000, endMs: 5000, words: ["स्थानीय", "गीत"] }],
    });
  });

  it("advances cleanly past throws, malformed payloads and timeouts", async () => {
    const started = Date.now();
    const providers: Partial<Record<string, LyricsProviderFetch>> = {
      local_lrc: async () => {
        throw new Error("sidecar read failed");
      },
      lrclib_synced: async () => "not lrc or json",
      ytm_timedtext: async () => new Promise<RawLyricsProviderResult>(() => {}),
      betterlyrics: async () => ({ source: "betterlyrics", synced: true, lines: "bad" }),
      plain: async () => "plain line नमस्ते",
    };
    const resolver = new LyricsResolver({ providers, cache: null, providerTimeoutMs: 20 });
    const outcome = await resolver.resolve({ params: baseParams(), cacheKey: "fallback-key" });
    expect(Date.now() - started).toBeLessThan(1000);
    expect(outcome.provider).toBe("plain");
    expect(outcome.result).toEqual({
      source: "lrclib",
      synced: false,
      lines: [{ startMs: 0, endMs: 0, words: ["plain", "line", "नमस्ते"] }],
    });
  });

  it("caches positive hits for 6h and negative misses for 10m", async () => {
    let now = 0;
    let calls = 0;
    const cache = new LyricsLruCache({ now: () => now });
    const resolver = new LyricsResolver({
      providers: {
        lrclib_synced: async () => {
          calls += 1;
          return { source: "lrclib", synced: true, lines: [{ startMs: 0, endMs: 500, text: "hi", words: ["hi"] }] };
        },
      },
      cache,
    });
    const query = { params: baseParams(), cacheKey: "cache-key" };
    const first = await resolver.resolve(query);
    expect(first.cached).toBe(false);
    expect(calls).toBe(1);
    const second = await resolver.resolve(query);
    expect(second.cached).toBe(true);
    expect(second.provider).toBe("lrclib_synced");
    expect(calls).toBe(1);

    now = LYRICS_CACHE_POSITIVE_TTL_MS;
    const third = await resolver.resolve(query);
    expect(third.cached).toBe(false);
    expect(calls).toBe(2);

    let missNow = 0;
    let missCalls = 0;
    const missCache = new LyricsLruCache({ now: () => missNow });
    const missResolver = new LyricsResolver({
      providers: {
        lrclib_synced: async () => {
          missCalls += 1;
          return null;
        },
      },
      cache: missCache,
    });
    const missQuery = { params: baseParams(), cacheKey: "miss-key" };
    expect((await missResolver.resolve(missQuery)).result.source).toBe("none");
    expect((await missResolver.resolve(missQuery)).cached).toBe(true);
    expect(missCalls).toBe(1);
    missNow = LYRICS_CACHE_NEGATIVE_TTL_MS - 1;
    expect((await missResolver.resolve(missQuery)).cached).toBe(true);
    missNow = LYRICS_CACHE_NEGATIVE_TTL_MS;
    expect((await missResolver.resolve(missQuery)).cached).toBe(false);
    expect(missCalls).toBe(2);
  });

  it("deduplicates concurrent identical queries and survives one caller aborting", async () => {
    let calls = 0;
    let release: (() => void) | undefined;
    let providerSignal: AbortSignal | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const cache = new LyricsLruCache({ now: () => 0 });
    const resolver = new LyricsResolver({
      providers: {
        lrclib_synced: async (_params, context) => {
          calls += 1;
          providerSignal = context.signal;
          await gate;
          return {
            source: "lrclib",
            synced: true,
            lines: [{ startMs: 0, endMs: 1000, text: "shared", words: ["shared"] }],
          };
        },
      },
      cache,
    });
    const firstAbort = new AbortController();
    const secondAbort = new AbortController();
    const firstPromise = resolver.resolve({
      params: baseParams({ signal: firstAbort.signal }),
      cacheKey: "shared-key",
    });
    const secondPromise = resolver.resolve({
      params: baseParams({ signal: secondAbort.signal }),
      cacheKey: "shared-key",
    });
    await Promise.resolve();
    expect(calls).toBe(1);

    firstAbort.abort();
    const firstOutcome = await firstPromise;
    expect(firstOutcome.result.source).toBe("none");
    expect(firstOutcome.provider).toBe("none");
    expect(providerSignal?.aborted).toBe(false);

    release?.();
    const secondOutcome = await secondPromise;
    expect(secondOutcome.result.lines[0]?.words).toEqual(["shared"]);
    expect(providerSignal?.aborted).toBe(false);
    expect(calls).toBe(1);

    const cached = await resolver.resolve({ params: baseParams(), cacheKey: "shared-key" });
    expect(cached.cached).toBe(true);
    expect(cached.result.lines[0]?.words).toEqual(["shared"]);
  });

  it("aborts shared work and skips caching when the only caller aborts", async () => {
    let release: (() => void) | undefined;
    let providerSignal: AbortSignal | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const cache = new LyricsLruCache({ now: () => 0 });
    const resolver = new LyricsResolver({
      providers: {
        lrclib_synced: async (_params, context) => {
          providerSignal = context.signal;
          await gate;
          return {
            source: "lrclib",
            synced: true,
            lines: [{ startMs: 0, endMs: 1000, text: "late", words: ["late"] }],
          };
        },
      },
      cache,
    });
    const controller = new AbortController();
    const promise = resolver.resolve({
      params: baseParams({ signal: controller.signal }),
      cacheKey: "solo-abort-key",
    });
    await Promise.resolve();
    controller.abort();
    const outcome = await promise;
    expect(outcome.result.source).toBe("none");
    expect(providerSignal?.aborted).toBe(true);
    release?.();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(cache.get("solo-abort-key")).toBeUndefined();
    expect(cache.size).toBe(0);
  });

  it("starts a fresh job when a later caller arrives after the only waiter aborted", async () => {
    let calls = 0;
    let releaseFirst: (() => void) | undefined;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const resolver = new LyricsResolver({
      providers: {
        lrclib_synced: async () => {
          calls += 1;
          if (calls === 1) await firstGate;
          return {
            source: "lrclib",
            synced: true,
            lines: [{ startMs: 0, endMs: 1000, text: "fresh", words: ["fresh"] }],
          };
        },
      },
      cache: new LyricsLruCache({ now: () => 0 }),
    });
    const controller = new AbortController();
    const firstPromise = resolver.resolve({
      params: baseParams({ signal: controller.signal }),
      cacheKey: "after-abort-key",
    });
    await Promise.resolve();
    controller.abort();
    const firstOutcome = await firstPromise;
    expect(firstOutcome.result.source).toBe("none");
    expect(firstOutcome.provider).toBe("none");

    const secondOutcome = await resolver.resolve({
      params: baseParams(),
      cacheKey: "after-abort-key",
    });
    expect(calls).toBe(2);
    expect(secondOutcome.provider).toBe("lrclib_synced");
    expect(secondOutcome.result.lines[0]?.words).toEqual(["fresh"]);
    releaseFirst?.();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
});

describe("adversarial timedtext and LRC parsing", () => {
  it("rejects illegal XML code points in numeric entities but keeps legal whitespace", () => {
    expect(parseTimedTextXml('<text start="0">a&#0;b&#x1;c&#9;d</text>')).toEqual([
      { startMs: 0, endMs: 4000, words: ["a\uFFFDb\uFFFDc", "d"] },
    ]);
  });

  it("does not confuse data-start with the start attribute", () => {
    expect(parseTimedTextXml('<text data-start="5" start="1">hi</text>')).toEqual([
      { startMs: 1000, endMs: 5000, words: ["hi"] },
    ]);
  });

  it("rejects out-of-range VTT minutes/seconds", () => {
    expect(parseTimedTextVtt("WEBVTT\n\n99:99:99.000 --> 99:99:98.000\nbad")).toEqual([]);
    expect(parseTimedTextVtt("WEBVTT\n\n00:60:00.000 --> 00:61:00.000\nbad")).toEqual([]);
    expect(
      parseTimedTextVtt("WEBVTT\n\n00:59:59.000 --> 01:00:00.000\nok")
    ).toEqual([{ startMs: 3_599_000, endMs: 3_600_000, words: ["ok"] }]);
  });

  it("applies a standalone LRC offset line but not inline bracket text", () => {
    expect(parseLrcSidecar("[offset:500]\n[00:05.00]hello")[0]?.startMs).toBe(4500);
    expect(parseLrcSidecar("[00:05.00]hello [offset:500] world")).toEqual([
      { startMs: 5000, endMs: 9000, words: ["hello", "[offset:500]", "world"] },
    ]);
  });

  it("coerces ytm_timedtext captions objects and raw cue arrays", () => {
    const fromCaptions = coerceProviderPayload("ytm_timedtext", {
      captions: [{ start: 1, dur: 2, text: "hi" }],
    });
    expect(fromCaptions).toEqual({
      source: "ytm",
      synced: true,
      lines: [{ startMs: 1000, endMs: 3000, words: ["hi"] }],
    });
    const fromArray = coerceProviderPayload("ytm_timedtext", [
      { startMs: 1000, endMs: 2000, text: "hi" },
    ]);
    expect(fromArray).toEqual({
      source: "ytm",
      synced: true,
      lines: [{ startMs: 1000, endMs: 2000, words: ["hi"] }],
    });
  });

  it("handles 100KB of unclosed text tags in linear time", () => {
    const huge = '<transcript>' + '<text start="0">'.repeat(5000);
    const started = Date.now();
    expect(parseTimedTextXml(huge)).toEqual([]);
    expect(Date.now() - started).toBeLessThan(1000);
  });
});
