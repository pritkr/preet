import { describe, expect, it } from "bun:test";
import type { Track } from "../model/player_model";
import {
  activeWordIndex,
  activeWordState,
  computeWordSpans,
  createLyricsApi,
  enrichLyricLines,
  formatLyricQuoteCard,
  formatLyricsLrc,
  getSecondaryLineText,
  safeSeekTargetMs,
  type EnrichedLyricLine,
  type LyricsExportFormat,
  type LyricsSecondaryMode,
  type WordSpan,
} from "./lyrics";
import { clampSyncOffsetMs, formatSyncOffsetLabel } from "../native/player/player_helpers";
import type { LyricLine } from "../model/v1_contracts";
import type { FetchSyncedLyricsParams, LiveLyricLine, LiveLyricsResult } from "../ytmusic_live";

const track = (over: Partial<Track> = {}): Track => ({
  videoId: "vid12345678",
  title: "Song",
  artist: "Artist",
  durationSec: 180.4,
  ...over,
});

describe("lyrics_api", () => {
  it("maps ytmusic to ytm and preserves whole-word Devanagari lines", async () => {
    const seen: FetchSyncedLyricsParams[] = [];
    const raw: LiveLyricsResult = {
      source: "ytmusic",
      synced: true,
      plainText: "",
      lines: [
        {
          startMs: 1000,
          endMs: 2000,
          text: "  प्रेम की धुन  ",
          words: ["प्रेम", "की", "धुन"],
        },
      ],
    };
    const lyrics = createLyricsApi({
      fetchSyncedRaw: async (params) => {
        seen.push(params);
        return raw;
      },
    });
    const controller = new AbortController();
    const result = await lyrics.fetchLyrics(
      track({ videoId: "vid12345678", title: "  Song Title  ", artist: "Singer" }),
      controller.signal
    );
    expect(seen).toEqual([
      {
        videoId: "vid12345678",
        title: "Song Title",
        artist: "Singer",
        durationMs: 180400,
        signal: controller.signal,
      },
    ]);
    expect(result).toEqual({
      source: "ytm",
      synced: true,
      lines: [{ startMs: 1000, endMs: 2000, words: ["प्रेम", "की", "धुन"] }],
    });
  });

  it("maps lrclib and splits whitespace words when provider words are empty", async () => {
    const lyrics = createLyricsApi({
      fetchSyncedRaw: async () => ({
        source: "lrclib",
        synced: true,
        plainText: "",
        lines: [
          { startMs: 500, endMs: 1500, text: "  one   two  ", words: [] },
          { startMs: 1500, endMs: 2500, text: "   ", words: [] },
          { startMs: 2500, endMs: 3500, text: "three", words: ["three", ""] },
        ],
      }),
    });
    const result = await lyrics.fetchLyrics(track());
    expect(result).toEqual({
      source: "lrclib",
      synced: true,
      lines: [
        { startMs: 500, endMs: 1500, words: ["one", "two"] },
        { startMs: 2500, endMs: 3500, words: ["three"] },
      ],
    });
  });

  it("returns none for empty lines, missing titles, abort, or thrown errors", async () => {
    let calls = 0;
    const emptyLines = createLyricsApi({
      fetchSyncedRaw: async () => {
        calls += 1;
        return { source: "ytmusic", synced: true, plainText: "", lines: [] };
      },
    });
    expect(await emptyLines.fetchLyrics(track())).toEqual({ source: "none", synced: false, lines: [] });

    const sourceNone = createLyricsApi({
      fetchSyncedRaw: async () => {
        calls += 1;
        return {
          source: "none",
          synced: false,
          plainText: "ignored",
          lines: [{ startMs: 0, endMs: 1000, text: "hello", words: ["hello"] }],
        };
      },
    });
    expect(await sourceNone.fetchLyrics(track())).toEqual({ source: "none", synced: false, lines: [] });

    const noTitle = createLyricsApi({
      fetchSyncedRaw: async () => {
        calls += 1;
        return { source: "lrclib", synced: true, plainText: "", lines: [] };
      },
    });
    expect(await noTitle.fetchLyrics(track({ title: "   " }))).toEqual({
      source: "none",
      synced: false,
      lines: [],
    });

    const controller = new AbortController();
    controller.abort();
    const aborted = createLyricsApi({
      fetchSyncedRaw: async () => ({
        source: "lrclib",
        synced: true,
        plainText: "",
        lines: [{ startMs: 0, endMs: 1000, text: "hi", words: ["hi"] }],
      }),
    });
    expect(await aborted.fetchLyrics(track(), controller.signal)).toEqual({
      source: "none",
      synced: false,
      lines: [],
    });

    const throws = createLyricsApi({
      fetchSyncedRaw: async () => {
        throw new Error("provider down");
      },
    });
    expect(await throws.fetchLyrics(track())).toEqual({ source: "none", synced: false, lines: [] });

    expect(calls).toBe(2);
  });
});

const line = (over: Partial<LyricLine> = {}): LyricLine => ({
  startMs: 1000,
  endMs: 3000,
  words: ["one", "two", "three"],
  ...over,
});

const assertMonotonic = (spans: readonly WordSpan[]): void => {
  for (let i = 0; i < spans.length; i++) {
    expect(spans[i].startMs).toBeLessThanOrEqual(spans[i].endMs);
    if (i > 0) expect(spans[i - 1].endMs).toBeLessThanOrEqual(spans[i].startMs);
  }
};

describe("computeWordSpans", () => {
  it("keeps whole Devanagari/Indic words and never splits graphemes", () => {
    const words = ["प्रेम", "की", "धुन", "क्षमा", "नमस्ते"];
    const spans = computeWordSpans(line({ words, startMs: 0, endMs: 5000 }));
    expect(spans.map((span) => span.word)).toEqual(words);
    expect(spans.length).toBe(words.length);
    assertMonotonic(spans);
    expect(spans[0].startMs).toBe(0);
    expect(spans[spans.length - 1].endMs).toBe(5000);
    for (const span of spans) {
      expect(Array.from(span.word).length).toBeGreaterThan(1);
    }
  });

  it("returns empty for null/undefined/blank lines and filters non-string or blank words", () => {
    expect(computeWordSpans(null)).toEqual([]);
    expect(computeWordSpans(undefined)).toEqual([]);
    expect(computeWordSpans(line({ words: [] }))).toEqual([]);
    expect(computeWordSpans(line({ words: ["  ", ""] }))).toEqual([]);
    const dirty = line({ words: ["ok", "", 42 as unknown as string, "  ", "fine"] });
    const spans = computeWordSpans(dirty);
    expect(spans.map((span) => span.word)).toEqual(["ok", "fine"]);
    assertMonotonic(spans);
  });

  it("weights spans by word length with at least weight 1", () => {
    const spans = computeWordSpans(line({ words: ["a", "bbbb"], startMs: 0, endMs: 1000 }));
    expect(spans).toEqual([
      { word: "a", startMs: 0, endMs: 200 },
      { word: "bbbb", startMs: 200, endMs: 1000 },
    ]);
    assertMonotonic(spans);
  });

  it("falls back to nextStartMs when endMs <= startMs", () => {
    const spans = computeWordSpans(line({ startMs: 1000, endMs: 1000, words: ["x", "yyyy"] }), 2000);
    expect(spans[0].startMs).toBe(1000);
    expect(spans[spans.length - 1].endMs).toBe(2000);
    assertMonotonic(spans);

    const inverted = computeWordSpans(line({ startMs: 1000, endMs: 500, words: ["x"] }), 1500);
    expect(inverted).toEqual([{ word: "x", startMs: 1000, endMs: 1500 }]);
  });

  it("falls back to a default duration when endMs and nextStartMs are unusable", () => {
    const spans = computeWordSpans(line({ startMs: 1000, endMs: 900, words: ["a", "b", "c"] }), 800);
    expect(spans[0].startMs).toBe(1000);
    expect(spans[spans.length - 1].endMs).toBe(1000 + 3 * 400);
    assertMonotonic(spans);
  });

  it("treats invalid startMs as 0", () => {
    const spans = computeWordSpans(line({ startMs: Number.NaN, endMs: 800, words: ["hi"] }));
    expect(spans).toEqual([{ word: "hi", startMs: 0, endMs: 800 }]);
    const negative = computeWordSpans(line({ startMs: -500, endMs: 0, words: ["hi"] }));
    expect(negative[0].startMs).toBe(0);
    expect(negative[0].endMs).toBe(400);
  });
});

describe("activeWordIndex", () => {
  const l = line({ startMs: 1000, endMs: 2000, words: ["aa", "bb", "cc"] });
  // cumulative weights 2,2,2 over [1000, 2000): [1000,1333.33), [1333.33,1666.67), [1666.67,2000]

  it("returns -1 for empty lines, non-finite positions, and before the line starts", () => {
    expect(activeWordIndex(null, 1000)).toBe(-1);
    expect(activeWordIndex(undefined, 1000)).toBe(-1);
    expect(activeWordIndex(line({ words: [] }), 1000)).toBe(-1);
    expect(activeWordIndex(l, Number.NaN)).toBe(-1);
    expect(activeWordIndex(l, Number.POSITIVE_INFINITY)).toBe(-1);
    expect(activeWordIndex(l, 999)).toBe(-1);
    expect(activeWordIndex(l, -1)).toBe(-1);
  });

  it("is exact and deterministic at boundary timestamps", () => {
    const spans = computeWordSpans(l);
    expect(activeWordIndex(l, 1000)).toBe(0);
    for (let i = 0; i < spans.length; i++) {
      expect(activeWordIndex(l, spans[i].startMs)).toBe(i);
      expect(activeWordIndex(l, spans[i].endMs)).toBe(i === spans.length - 1 ? spans.length - 1 : i + 1);
    }
    expect(activeWordIndex(l, 1999)).toBe(2);
    expect(activeWordIndex(l, 2000)).toBe(2);
    expect(activeWordIndex(l, 50000)).toBe(2);
  });

  it("uses nextStartMs when the line has no end", () => {
    const open = line({ startMs: 0, endMs: 0, words: ["aa", "bb"] });
    expect(activeWordIndex(open, 0, 2000)).toBe(0);
    expect(activeWordIndex(open, 1000, 2000)).toBe(1);
    expect(activeWordIndex(open, 2000, 2000)).toBe(1);
  });
});

describe("safeSeekTargetMs", () => {
  it("returns null when unsynced or line is missing/invalid", () => {
    expect(safeSeekTargetMs(line(), false)).toBeNull();
    expect(safeSeekTargetMs(null, true)).toBeNull();
    expect(safeSeekTargetMs(undefined, true)).toBeNull();
    expect(safeSeekTargetMs(line({ startMs: Number.NaN }), true)).toBeNull();
    expect(safeSeekTargetMs(line({ startMs: Number.POSITIVE_INFINITY }), true)).toBeNull();
    expect(safeSeekTargetMs(line({ startMs: -10 }), true)).toBeNull();
  });

  it("rounds and clamps within a finite positive duration", () => {
    expect(safeSeekTargetMs(line({ startMs: 1234.6 }), true, 60000)).toBe(1235);
    expect(safeSeekTargetMs(line({ startMs: 1000 }), true)).toBe(1000);
    expect(safeSeekTargetMs(line({ startMs: 5000 }), true, 0)).toBe(5000);
    expect(safeSeekTargetMs(line({ startMs: 5000 }), true, Number.NaN)).toBe(5000);
    expect(safeSeekTargetMs(line({ startMs: 99999 }), true, 60000)).toBe(60000);
    expect(safeSeekTargetMs(line({ startMs: 0 }), true, 60000)).toBe(0);
  });
});

// ---- Wave 2 D1: fallback hardening, Indic whole-word safety, sync offset ----

describe("LRCLIB / Better Lyrics fallback hardening", () => {
  const emptyResult = { source: "none", synced: false, lines: [] } as const;

  it("queries Better Lyrics only when the primary provider yields no usable lines", async () => {
    const primaryCalls: FetchSyncedLyricsParams[] = [];
    const fallbackCalls: FetchSyncedLyricsParams[] = [];
    const lyrics = createLyricsApi({
      fetchSyncedRaw: async (params) => {
        primaryCalls.push(params);
        return { source: "lrclib", synced: true, plainText: "", lines: [] };
      },
      fetchBetterLyricsRaw: async (params) => {
        fallbackCalls.push(params);
        return {
          source: "betterlyrics",
          synced: true,
          plainText: "",
          lines: [{ startMs: 500, endMs: 1500, text: "प्रेम की धुन", words: [] }],
        };
      },
    });
    const result = await lyrics.fetchLyrics(track({ title: "  Song  ", artist: "Artist" }));
    expect(primaryCalls).toHaveLength(1);
    expect(fallbackCalls).toHaveLength(1);
    expect(fallbackCalls[0]).toEqual(primaryCalls[0]);
    expect(result).toEqual({
      source: "lrclib",
      synced: true,
      lines: [{ startMs: 500, endMs: 1500, words: ["प्रेम", "की", "धुन"] }],
    });
  });

  it("does not touch the fallback when the primary provider succeeds", async () => {
    let fallbackCalls = 0;
    const lyrics = createLyricsApi({
      fetchSyncedRaw: async () => ({
        source: "ytmusic",
        synced: false,
        plainText: "ok",
        lines: [{ startMs: 0, endMs: 400, text: "ok", words: ["ok"] }],
      }),
      fetchBetterLyricsRaw: async () => {
        fallbackCalls += 1;
        return {
          source: "betterlyrics",
          synced: true,
          plainText: "",
          lines: [{ startMs: 0, endMs: 400, text: "nope", words: ["nope"] }],
        };
      },
    });
    const result = await lyrics.fetchLyrics(track());
    expect(fallbackCalls).toBe(0);
    expect(result).toEqual({
      source: "ytm",
      synced: false,
      lines: [{ startMs: 0, endMs: 400, words: ["ok"] }],
    });
  });

  it("falls back when the primary throws, is source none, or carries no lines", async () => {
    const rawFallback = {
      source: "betterlyrics",
      synced: false,
      plainText: "fallback line",
      lines: [{ startMs: 0, endMs: 1000, text: "fallback line", words: [] }],
    };
    const make = (primary: () => Promise<LiveLyricsResult>) =>
      createLyricsApi({
        fetchSyncedRaw: primary,
        fetchBetterLyricsRaw: async () => rawFallback,
      });
    const expected = {
      source: "lrclib",
      synced: false,
      lines: [{ startMs: 0, endMs: 1000, words: ["fallback", "line"] }],
    };

    expect(
      await make(async () => {
        throw new Error("provider down");
      }).fetchLyrics(track())
    ).toEqual(expected);

    expect(
      await make(async () => ({
        source: "none",
        synced: false,
        plainText: "",
        lines: [{ startMs: 0, endMs: 1000, text: "ignored", words: ["ignored"] }],
      })).fetchLyrics(track())
    ).toEqual(expected);

    expect(
      await make(async () => ({ source: "lrclib", synced: false, plainText: "", lines: [] })).fetchLyrics(track())
    ).toEqual(expected);
  });

  it("returns none when the fallback also misses, throws, or is malformed", async () => {
    const primary = async (): Promise<LiveLyricsResult> => ({
      source: "none",
      synced: false,
      plainText: "",
      lines: [],
    });

    const throwing = createLyricsApi({
      fetchSyncedRaw: primary,
      fetchBetterLyricsRaw: async () => {
        throw new Error("better lyrics down");
      },
    });
    expect(await throwing.fetchLyrics(track())).toEqual(emptyResult);

    const nullFallback = createLyricsApi({
      fetchSyncedRaw: primary,
      fetchBetterLyricsRaw: async () => null,
    });
    expect(await nullFallback.fetchLyrics(track())).toEqual(emptyResult);

    const malformed = createLyricsApi({
      fetchSyncedRaw: primary,
      fetchBetterLyricsRaw: async () =>
        ({ source: "betterlyrics", synced: true, lines: "not-an-array" }) as unknown as LiveLyricsResult,
    });
    expect(await malformed.fetchLyrics(track())).toEqual(emptyResult);

    const unknownSource = createLyricsApi({
      fetchSyncedRaw: primary,
      fetchBetterLyricsRaw: async () => ({
        source: "some-random-scraper",
        synced: true,
        plainText: "",
        lines: [{ startMs: 0, endMs: 500, text: "hi", words: ["hi"] }],
      }),
    });
    expect(await unknownSource.fetchLyrics(track())).toEqual(emptyResult);
  });

  it("never calls the fallback or returns data after abort", async () => {
    let fallbackCalls = 0;
    const controller = new AbortController();
    const abortedDuringPrimary = createLyricsApi({
      fetchSyncedRaw: async () => {
        controller.abort();
        return { source: "none", synced: false, plainText: "", lines: [] };
      },
      fetchBetterLyricsRaw: async () => {
        fallbackCalls += 1;
        return {
          source: "betterlyrics",
          synced: true,
          plainText: "",
          lines: [{ startMs: 0, endMs: 500, text: "hi", words: ["hi"] }],
        };
      },
    });
    expect(await abortedDuringPrimary.fetchLyrics(track(), controller.signal)).toEqual(emptyResult);
    expect(fallbackCalls).toBe(0);

    const late = new AbortController();
    const abortedDuringFallback = createLyricsApi({
      fetchSyncedRaw: async () => ({ source: "lrclib", synced: true, plainText: "", lines: [] }),
      fetchBetterLyricsRaw: async () => {
        late.abort();
        return {
          source: "betterlyrics",
          synced: true,
          plainText: "",
          lines: [{ startMs: 0, endMs: 500, text: "late", words: ["late"] }],
        };
      },
    });
    expect(await abortedDuringFallback.fetchLyrics(track(), late.signal)).toEqual(emptyResult);
  });

  it("sanitizes untrusted provider payloads without throwing", async () => {
    const lyrics = createLyricsApi({
      fetchSyncedRaw: async () =>
        ({
          source: " LRCLIB ",
          synced: true,
          plainText: "",
          lines: [
            null,
            { startMs: -50, endMs: -100, text: "  क्षमा   से  ", words: [] },
            { startMs: 2000, endMs: 1000, text: "", words: ["  ", "", "प्रेम"] },
            { startMs: Number.NaN, endMs: Number.POSITIVE_INFINITY, text: "ok", words: [] },
            { startMs: Number.MAX_VALUE, endMs: Number.MAX_VALUE, text: "huge", words: ["huge"] },
            { startMs: 500, endMs: 900, text: "", words: [] },
          ],
        }) as unknown as LiveLyricsResult,
    });
    const result = await lyrics.fetchLyrics(track());
    expect(result).toEqual({
      source: "lrclib",
      synced: true,
      lines: [
        { startMs: 0, endMs: 0, words: ["क्षमा", "से"] },
        { startMs: 2000, endMs: 2000, words: ["प्रेम"] },
        { startMs: 0, endMs: 0, words: ["ok"] },
        { startMs: Number.MAX_SAFE_INTEGER, endMs: Number.MAX_SAFE_INTEGER, words: ["huge"] },
      ],
    });
  });

  it("maps whitespace-separated Devanagari text into whole words (conjuncts/matras intact)", async () => {
    const lyrics = createLyricsApi({
      fetchSyncedRaw: async () => ({
        source: "lrclib",
        synced: true,
        plainText: "",
        lines: [
          {
            startMs: 0,
            endMs: 2000,
            text: "  किताबें प्यार क्षमता\nश्री कृष्णा ",
            words: [] as LiveLyricLine["words"],
          },
        ],
      }),
    });
    expect(await lyrics.fetchLyrics(track())).toEqual({
      source: "lrclib",
      synced: true,
      lines: [
        {
          startMs: 0,
          endMs: 2000,
          words: ["किताबें", "प्यार", "क्षमता", "श्री", "कृष्णा"],
        },
      ],
    });
  });
});

describe("Devanagari / Indic grapheme-safe whole-word cursor", () => {
  it("weights spans by grapheme clusters, not UTF-16 code points", () => {
    // "क्ष" is 1 grapheme (3 code points); "मा" is 1 grapheme (2 code points).
    const words = ["क्ष", "मा"];
    const spans = computeWordSpans(line({ words, startMs: 0, endMs: 1000 }));
    expect(spans).toEqual([
      { word: "क्ष", startMs: 0, endMs: 500 },
      { word: "मा", startMs: 500, endMs: 1000 },
    ]);
    assertMonotonic(spans);
    for (const span of spans) expect(words).toContain(span.word);
  });

  it("keeps all Devanagari conjunct words whole across spans", () => {
    const words = ["किताबें", "प्यार", "क्षमता", "श्री", "कृष्णा", "प्रेम", "धुन"];
    const spans = computeWordSpans(line({ words, startMs: 0, endMs: 7000 }));
    expect(spans.map((span) => span.word)).toEqual(words);
    expect(spans).toHaveLength(words.length);
    assertMonotonic(spans);
    expect(spans[0].startMs).toBe(0);
    expect(spans[spans.length - 1].endMs).toBe(7000);
    for (let i = 1; i < spans.length; i++) {
      expect(spans[i].startMs).toBeGreaterThan(spans[i - 1].startMs);
    }
  });

  it("exposes active_word / lit_words only (zero lit_chars)", () => {
    const l = line({ startMs: 0, endMs: 4000, words: ["श्री", "कृष्णा", "प्रेम"] });
    const spans = computeWordSpans(l);
    for (let i = 0; i < spans.length; i++) {
      const state = activeWordState(l, spans[i].startMs);
      expect(state).toEqual({ active_word: i, lit_words: i + 1 });
      expect(Object.keys(state).sort()).toEqual(["active_word", "lit_words"]);
      expect((state as unknown as Record<string, unknown>)["lit_chars"]).toBeUndefined();
      expect(state.lit_words).toBeLessThanOrEqual(l.words.length);
    }
    expect(activeWordState(l, 4000)).toEqual({ active_word: 2, lit_words: 3 });
    expect(activeWordState(l, -1)).toEqual({ active_word: -1, lit_words: 0 });
    expect(activeWordState(l, Number.NaN)).toEqual({ active_word: -1, lit_words: 0 });
    expect(activeWordState(line({ words: [] }), 1000)).toEqual({ active_word: -1, lit_words: 0 });
    expect(activeWordState(null, 1000)).toEqual({ active_word: -1, lit_words: 0 });
  });

  it("keeps spans finite and monotonic for huge timestamps and positions", () => {
    const start = Number.MAX_SAFE_INTEGER - 3000;
    const spans = computeWordSpans(line({ startMs: start, endMs: Number.MAX_SAFE_INTEGER, words: ["a", "bb"] }));
    expect(spans[0].startMs).toBe(start);
    expect(spans[spans.length - 1].endMs).toBe(Number.MAX_SAFE_INTEGER);
    assertMonotonic(spans);
    for (const span of spans) {
      expect(Number.isFinite(span.startMs)).toBe(true);
      expect(Number.isFinite(span.endMs)).toBe(true);
    }
    expect(
      activeWordIndex(line({ startMs: start, endMs: Number.MAX_SAFE_INTEGER, words: ["a", "bb"] }), Number.MAX_SAFE_INTEGER)
    ).toBe(1);

    const huge = computeWordSpans(line({ startMs: 0, endMs: Number.MAX_VALUE, words: ["x", "y"] }));
    expect(huge[huge.length - 1].endMs).toBe(Number.MAX_SAFE_INTEGER);
    assertMonotonic(huge);
  });
});

describe("sync-offset clamp integration", () => {
  it("clamps manual offsets to [-10000, +10000] and normalizes non-finite/-0", () => {
    expect(clampSyncOffsetMs(0)).toBe(0);
    expect(Object.is(clampSyncOffsetMs(-0), -0)).toBe(false);
    expect(clampSyncOffsetMs(9999)).toBe(9999);
    expect(clampSyncOffsetMs(10_000)).toBe(10_000);
    expect(clampSyncOffsetMs(10_001)).toBe(10_000);
    expect(clampSyncOffsetMs(-10_001)).toBe(-10_000);
    expect(clampSyncOffsetMs(1_000_000)).toBe(10_000);
    expect(clampSyncOffsetMs(-1_000_000)).toBe(-10_000);
    expect(clampSyncOffsetMs(Number.MAX_SAFE_INTEGER)).toBe(10_000);
    expect(clampSyncOffsetMs(Number.NaN)).toBe(0);
    expect(clampSyncOffsetMs(Number.POSITIVE_INFINITY)).toBe(0);
    expect(clampSyncOffsetMs(Number.NEGATIVE_INFINITY)).toBe(0);
    expect(clampSyncOffsetMs(250.4)).toBe(250);
    expect(clampSyncOffsetMs(250.5)).toBe(251);
  });

  it("formats clamped extreme offsets as ±10s", () => {
    expect(formatSyncOffsetLabel(99_000)).toBe("+10s");
    expect(formatSyncOffsetLabel(-99_000)).toBe("-10s");
    expect(formatSyncOffsetLabel(Number.NaN)).toBe("0s");
  });

  it("keeps active_word/lit_words deterministic under clamped offsets", () => {
    const l = line({ startMs: 1000, endMs: 3000, words: ["aa", "bb", "cc"] });
    // Raw +60s would run the line far past its end; clamp keeps it at +10s.
    const up = clampSyncOffsetMs(60_000);
    expect(up).toBe(10_000);
    expect(activeWordIndex(l, 1000 + up)).toBe(2);
    expect(activeWordState(l, 1000 + up)).toEqual({ active_word: 2, lit_words: 3 });

    // Raw -60s would go negative; clamp keeps it at -10s (before the first word).
    const down = clampSyncOffsetMs(-60_000);
    expect(down).toBe(-10_000);
    expect(activeWordIndex(l, 1000 + down)).toBe(-1);
    expect(activeWordState(l, 1000 + down)).toEqual({ active_word: -1, lit_words: 0 });

    // In-range negative offset shifts the active word back across a boundary.
    expect(activeWordIndex(l, 1667)).toBe(1);
    expect(activeWordIndex(l, 1667 + clampSyncOffsetMs(-500))).toBe(0);
  });

  it("clamps oversized seek targets to the finite track duration", () => {
    expect(safeSeekTargetMs(line({ startMs: Number.MAX_VALUE }), true, 60_000)).toBe(60_000);
    expect(safeSeekTargetMs(line({ startMs: Number.MAX_VALUE }), true)).toBe(Number.MAX_SAFE_INTEGER);
    expect(safeSeekTargetMs(line({ startMs: 59_999.6 }), true, 60_000)).toBe(60_000);
    expect(safeSeekTargetMs(line({ startMs: 500 }), true, Number.MAX_VALUE)).toBe(500);
  });
});

describe("Wave 4 transliteration & export re-exports", () => {
  it("enriches fetched Devanagari lines whole-word only and exports LRC / quote card", async () => {
    const api = createLyricsApi({
      fetchSyncedRaw: async () => ({
        source: "lrclib",
        synced: true,
        plainText: "",
        lines: [
          { startMs: 1000, endMs: 3000, text: "प्रेम की धुन", words: [] },
          { startMs: 3000, endMs: 5000, text: "दिल की बात", words: [] },
        ],
      }),
    });
    const fetched = await api.fetchLyrics(track({ title: "Prem", artist: "Arijit" }));
    const enriched: readonly EnrichedLyricLine[] = enrichLyricLines(fetched.lines, [
      "Melody of love",
      "Words of the heart",
    ]);
    const modes: readonly LyricsSecondaryMode[] = ["off", "transliterate", "translate"];
    expect(getSecondaryLineText(enriched[0], modes[0])).toBeNull();
    expect(getSecondaryLineText(enriched[0], modes[1])).toContain("prem");
    expect(getSecondaryLineText(enriched[0], modes[2])).toBe("Melody of love");
    expect((enriched[0] as unknown as Record<string, unknown>)["lit_chars"]).toBeUndefined();

    const formats: readonly LyricsExportFormat[] = ["lrc", "txt", "quote"];
    expect(formats).toHaveLength(3);
    const lrc = formatLyricsLrc({ title: "Prem", artist: "Arijit" }, enriched);
    expect(lrc).toContain("[ti:Prem]");
    expect(lrc).toContain("[00:01.00] प्रेम की धुन");

    const card = formatLyricQuoteCard({ title: "Prem", artist: "Arijit" }, enriched, {
      secondaryMode: "translate",
    });
    expect(card.lineCount).toBe(2);
    expect(card.truncated).toBe(false);
    expect(card.svg).toContain("<svg");
    expect(card.svg).toContain("Melody of love");
    expect(/#[0-9a-fA-F]{3,8}\b/.test(card.svg)).toBe(false);
  });
});


// ---- Wave 7 D3: multi-provider waterfall, bounded LRU cache, provenance ----

describe("Wave 7 multi-provider lyrics waterfall", () => {
  it("executes local_lrc -> lrclib_synced -> ytm_timedtext -> betterlyrics -> plain and tags provenance", async () => {
    const order: string[] = [];
    const observed: string[] = [];
    const api = createLyricsApi({
      fetchLocalLrcRaw: (_params, seenTrack) => {
        order.push("local_lrc");
        expect(seenTrack.title).toBe("Song");
        return null;
      },
      fetchLrclibSyncedRaw: async () => {
        order.push("lrclib_synced");
        return { source: "lrclib", synced: true, lines: [] };
      },
      fetchYtTimedTextRaw: async () => {
        order.push("ytm_timedtext");
        return { source: "ytm", synced: true, lines: "not-an-array" } as unknown as LiveLyricsResult;
      },
      fetchBetterLyricsRaw: async () => {
        order.push("betterlyrics");
        return null;
      },
      fetchPlainRaw: async () => {
        order.push("plain");
        return {
          source: "lrclib",
          synced: false,
          lines: [{ startMs: 0, endMs: 0, text: "प्यार की धुन", words: [] }],
        };
      },
      onProvider: (info) => observed.push(`${info.provider}:${info.cached}`),
    });
    const outcome = await api.fetchLyricsWithProvenance(track());
    expect(order).toEqual([
      "local_lrc",
      "lrclib_synced",
      "ytm_timedtext",
      "betterlyrics",
      "plain",
    ]);
    expect(outcome.provider).toBe("plain");
    expect(outcome.cached).toBe(false);
    expect(outcome.result).toEqual({
      source: "lrclib",
      synced: false,
      lines: [{ startMs: 0, endMs: 0, words: ["प्यार", "की", "धुन"] }],
    });
    expect(observed).toEqual(["plain:false"]);
    expect(JSON.stringify(outcome.result)).not.toContain("lit_chars");
  });

  it("short-circuits on local_lrc and advances past a timed-out provider", async () => {
    const localApi = createLyricsApi({
      fetchLocalLrcRaw: async () => "[00:01.00][00:05.50]स्थानीय गीत",
      fetchLrclibSyncedRaw: async () => {
        throw new Error("should not run after local lrc");
      },
    });
    const local = await localApi.fetchLyricsWithProvenance(track({ title: "Local Song" }));
    expect(local.provider).toBe("local_lrc");
    expect(local.result).toEqual({
      source: "lrclib",
      synced: true,
      lines: [
        { startMs: 1000, endMs: 5500, words: ["स्थानीय", "गीत"] },
        { startMs: 5500, endMs: 9500, words: ["स्थानीय", "गीत"] },
      ],
    });

    const slowApi = createLyricsApi({
      fetchLrclibSyncedRaw: () => new Promise(() => {}),
      fetchYtTimedTextRaw: async () => ({
        source: "ytm",
        synced: true,
        lines: [{ startMs: 0, endMs: 1000, text: "तेज़ पंक्ति", words: [] }],
      }),
      providerTimeoutMs: 20,
    });
    const started = Date.now();
    const timed = await slowApi.fetchLyricsWithProvenance(track());
    expect(Date.now() - started).toBeLessThan(1000);
    expect(timed.provider).toBe("ytm_timedtext");
    expect(timed.result).toEqual({
      source: "ytm",
      synced: true,
      lines: [{ startMs: 0, endMs: 1000, words: ["तेज़", "पंक्ति"] }],
    });
  });

  it("caches per API instance and isolates sessions and tracks", async () => {
    let calls = 0;
    const api = createLyricsApi({
      fetchLrclibSyncedRaw: async () => {
        calls += 1;
        return {
          source: "lrclib",
          synced: true,
          lines: [{ startMs: 0, endMs: 1000, text: "ok", words: ["ok"] }],
        };
      },
      now: () => 0,
    });
    const first = await api.fetchLyricsWithProvenance(
      track({ title: "Song", artist: "Artist", videoId: "vid12345678" })
    );
    const second = await api.fetchLyricsWithProvenance(
      track({ title: "  song  ", artist: "artist", videoId: "vid12345678" })
    );
    expect(first.cached).toBe(false);
    expect(second.cached).toBe(true);
    expect(second.provider).toBe("lrclib_synced");
    expect(second.result.lines[0]?.words).toEqual(["ok"]);
    expect(calls).toBe(1);

    let otherCalls = 0;
    const otherApi = createLyricsApi({
      fetchLrclibSyncedRaw: async () => {
        otherCalls += 1;
        return {
          source: "lrclib",
          synced: true,
          lines: [{ startMs: 0, endMs: 1000, text: "ok", words: ["ok"] }],
        };
      },
      now: () => 0,
    });
    await otherApi.fetchLyrics(track({ title: "Song", artist: "Artist", videoId: "vid12345678" }));
    expect(otherCalls).toBe(1);

    await api.fetchLyricsWithProvenance(
      track({ title: "Other Song", artist: "Artist", videoId: "vid12345678" })
    );
    expect(calls).toBe(2);

    const aborted = new AbortController();
    aborted.abort();
    const third = await api.fetchLyricsWithProvenance(
      track({ title: "Other Song", artist: "Artist", videoId: "vid12345678" }),
      aborted.signal
    );
    expect(third.result).toEqual({ source: "none", synced: false, lines: [] });
  });

  it("negative-caches empty results and serves cached hits without provider calls", async () => {
    let calls = 0;
    const api = createLyricsApi({
      fetchLrclibSyncedRaw: async () => {
        calls += 1;
        return null;
      },
    });
    expect((await api.fetchLyricsWithProvenance(track({ title: "Missing" }))).provider).toBe("none");
    const second = await api.fetchLyricsWithProvenance(track({ title: "Missing" }));
    expect(second.cached).toBe(true);
    expect(second.provider).toBe("none");
    expect(second.result).toEqual({ source: "none", synced: false, lines: [] });
    expect(calls).toBe(1);
  });

  it("caps absurd track durations to a finite safe durationMs", async () => {
    const seen: FetchSyncedLyricsParams[] = [];
    const api = createLyricsApi({
      cache: false,
      fetchLrclibSyncedRaw: async (params) => {
        seen.push(params);
        return null;
      },
    });
    await api.fetchLyricsWithProvenance(track({ durationSec: 1e308 }));
    expect(seen).toHaveLength(1);
    expect(seen[0]?.durationMs).toBe(Number.MAX_SAFE_INTEGER);
    expect(Number.isFinite(seen[0]?.durationMs)).toBe(true);
  });

  it("enforces bounded LRU eviction, positive/negative TTL expiry, in-flight dedup, and clearCache()", async () => {
    let now = 0;
    const counts = new Map<string, number>();
    const bump = (title: string): number => {
      const next = (counts.get(title) ?? 0) + 1;
      counts.set(title, next);
      return next;
    };

    const api = createLyricsApi({
      now: () => now,
      cacheOptions: {
        maxEntries: 2,
        positiveTtlMs: 10_000,
        negativeTtlMs: 3_000,
      },
      fetchLrclibSyncedRaw: async (params) => {
        const title = params.title ?? "";
        bump(title);
        if (title === "Missing") return null;
        return {
          source: "lrclib",
          synced: true,
          lines: [{ startMs: 0, endMs: 1000, text: `${title} v${counts.get(title)}`, words: [] }],
        };
      },
    });

    // Populate A and B; access A so B becomes least-recently-used.
    await api.fetchLyricsWithProvenance(track({ title: "A", videoId: "vidA" }));
    await api.fetchLyricsWithProvenance(track({ title: "B", videoId: "vidB" }));
    expect((await api.fetchLyricsWithProvenance(track({ title: "A", videoId: "vidA" }))).cached).toBe(true);

    // Inserting C evicts B, keeping A cached.
    await api.fetchLyricsWithProvenance(track({ title: "C", videoId: "vidC" }));
    expect((await api.fetchLyricsWithProvenance(track({ title: "A", videoId: "vidA" }))).cached).toBe(true);
    expect((await api.fetchLyricsWithProvenance(track({ title: "B", videoId: "vidB" }))).cached).toBe(false);
    expect(counts.get("A")).toBe(1);
    expect(counts.get("B")).toBe(2);

    // Positive TTL expiry.
    now = 9_999;
    expect((await api.fetchLyricsWithProvenance(track({ title: "B", videoId: "vidB" }))).cached).toBe(true);
    now = 10_000;
    expect((await api.fetchLyricsWithProvenance(track({ title: "B", videoId: "vidB" }))).cached).toBe(false);
    expect(counts.get("B")).toBe(3);

    // Negative TTL expiry.
    expect((await api.fetchLyricsWithProvenance(track({ title: "Missing", videoId: "vidM" }))).cached).toBe(false);
    now = 12_999;
    expect((await api.fetchLyricsWithProvenance(track({ title: "Missing", videoId: "vidM" }))).cached).toBe(true);
    now = 13_000;
    expect((await api.fetchLyricsWithProvenance(track({ title: "Missing", videoId: "vidM" }))).cached).toBe(false);
    expect(counts.get("Missing")).toBe(2);

    // clearCache wipes cached entries.
    api.clearCache();
    expect((await api.fetchLyricsWithProvenance(track({ title: "Missing", videoId: "vidM" }))).cached).toBe(false);
    expect(counts.get("Missing")).toBe(3);

    // Concurrent in-flight deduplication.
    let release!: () => void;
    const gate = new Promise<void>((res) => {
      release = res;
    });
    let inflightCalls = 0;
    const dedupApi = createLyricsApi({
      fetchLrclibSyncedRaw: async () => {
        inflightCalls += 1;
        await gate;
        return {
          source: "lrclib",
          synced: true,
          lines: [{ startMs: 0, endMs: 1000, text: "shared", words: ["shared"] }],
        };
      },
    });
    const p1 = dedupApi.fetchLyricsWithProvenance(track({ title: "Dedup", videoId: "vidD" }));
    const p2 = dedupApi.fetchLyricsWithProvenance(track({ title: "Dedup", videoId: "vidD" }));
    release();
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(inflightCalls).toBe(1);
    expect(r1.result.lines[0]?.words).toEqual(["shared"]);
    expect(r2.result.lines[0]?.words).toEqual(["shared"]);
  });
});
