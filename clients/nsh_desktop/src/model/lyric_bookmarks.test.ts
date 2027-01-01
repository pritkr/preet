import { describe, expect, test } from "bun:test";
import {
  MAX_LYRIC_BOOKMARKS,
  dedupeLyricBookmarks,
  exportLyricBookmarks,
  formatBookmarkTimestamp,
  isLyricBookmarked,
  lyricBookmarkDedupeKey,
  normalizeLyricQuote,
  removeLyricBookmark,
  saveLyricBookmark,
  type LyricBookmark,
} from "./lyric_bookmarks";

describe("lyric_bookmarks", () => {
  test("MAX_LYRIC_BOOKMARKS is 500", () => {
    expect(MAX_LYRIC_BOOKMARKS).toBe(500);
  });

  test("normalizeLyricQuote preserves Devanagari conjuncts, matras, ZWJ, and ZWNJ", () => {
    const devanagari = "  तुम्हारे\t\nबिना   ज़िंदगी   क्षत्रिय\u200Dया   ";
    const normalized = normalizeLyricQuote(devanagari);
    expect(normalized).toBe("तुम्हारे बिना ज़िंदगी क्षत्रिय\u200Dया".normalize("NFC"));
    expect(normalized).toContain("तुम्हारे");
    expect(normalized).toContain("क्षत्रिय");
    expect(normalized).toContain("\u200D");
  });

  test("saveLyricBookmark adds whole-line bookmark without mutating input", () => {
    const initial: readonly LyricBookmark[] = [];
    const next = saveLyricBookmark(initial, {
      quote: "तुम पास आए यूँ मुस्कुराए",
      timestampMs: 42_340,
      trackTitle: "Kuch Kuch Hota Hai",
      trackArtist: "Udit Narayan",
      videoId: "vid-001",
      album: "KKHH",
      savedAtMs: 1_700_000_000_000,
    });

    expect(initial).toHaveLength(0);
    expect(next).toHaveLength(1);
    expect(next[0]?.quote).toBe("तुम पास आए यूँ मुस्कुराए");
    expect(next[0]?.timestampMs).toBe(42_340);
    expect(next[0]?.videoId).toBe("vid-001");
    expect(next[0]?.album).toBe("KKHH");
    expect(next[0]?.savedAtMs).toBe(1_700_000_000_000);
  });

  test("saveLyricBookmark ignores empty or whitespace-only quotes", () => {
    const seeded = saveLyricBookmark([], {
      quote: "Hold the line",
      timestampMs: 1000,
      trackTitle: "Track",
      trackArtist: "Artist",
      savedAtMs: 10,
    });
    const afterEmpty = saveLyricBookmark(seeded, {
      quote: "   \n\t  ",
      timestampMs: 2000,
      trackTitle: "Track",
      trackArtist: "Artist",
      savedAtMs: 20,
    });
    expect(afterEmpty).toHaveLength(1);
    expect(afterEmpty[0]?.quote).toBe("Hold the line");
  });

  test("saveLyricBookmark deduplicates matching track/timestamp/quote and merges optional metadata", () => {
    const first = saveLyricBookmark([], {
      quote: "We are the dreamers",
      timestampMs: 12_500.4,
      trackTitle: "Dreamers",
      trackArtist: "Preet",
      videoId: "abc123",
      album: "Midnight",
      savedAtMs: 100,
    });
    const second = saveLyricBookmark(first, {
      quote: "  We are the dreamers  ",
      timestampMs: 12_500.1,
      trackTitle: "Other Title",
      trackArtist: "Other Artist",
      videoId: "abc123",
      note: "Chorus drop",
      savedAtMs: 200,
    });

    expect(second).toHaveLength(1);
    expect(second[0]?.album).toBe("Midnight");
    expect(second[0]?.note).toBe("Chorus drop");
    expect(second[0]?.savedAtMs).toBe(200);
  });

  test("saveLyricBookmark enforces bounded cap of 500 evicting oldest entries", () => {
    let list: readonly LyricBookmark[] = [];
    for (let i = 0; i < 520; i += 1) {
      list = saveLyricBookmark(list, {
        quote: `Lyric line ${i}`,
        timestampMs: i * 1000,
        trackTitle: "Marathon",
        trackArtist: "Preet",
        videoId: "vid-cap",
        savedAtMs: 1000 + i,
      });
    }

    expect(list).toHaveLength(500);
    expect(list[0]?.quote).toBe("Lyric line 519");
    expect(list[499]?.quote).toBe("Lyric line 20");
    expect(list.some((item) => item.quote === "Lyric line 0")).toBe(false);
    expect(list.some((item) => item.quote === "Lyric line 19")).toBe(false);
  });

  test("removeLyricBookmark removes only matching id without mutating input", () => {
    const a = saveLyricBookmark([], {
      quote: "First line",
      timestampMs: 1000,
      trackTitle: "Song A",
      trackArtist: "Artist A",
      videoId: "a",
      savedAtMs: 1,
    });
    const b = saveLyricBookmark(a, {
      quote: "Second line",
      timestampMs: 2000,
      trackTitle: "Song B",
      trackArtist: "Artist B",
      videoId: "b",
      savedAtMs: 2,
    });

    const removed = removeLyricBookmark(b, b[0]!.id);
    expect(b).toHaveLength(2);
    expect(removed).toHaveLength(1);
    expect(removed[0]?.quote).toBe("First line");
  });

  test("isLyricBookmarked matches normalized dedupe key", () => {
    const keyInput = {
      quote: "तुम्हारे बिना",
      timestampMs: 15_000,
      trackTitle: "Raag",
      trackArtist: "Artist",
      videoId: "v9",
    };
    const list = saveLyricBookmark([], { ...keyInput, savedAtMs: 50 });
    expect(isLyricBookmarked(list, { ...keyInput, quote: "  तुम्हारे  बिना " })).toBe(true);
    expect(isLyricBookmarked(list, { ...keyInput, timestampMs: 16_000 })).toBe(false);
    expect(lyricBookmarkDedupeKey(keyInput)).toBe(list[0]?.id);
  });

  test("dedupeLyricBookmarks keeps most recently saved entry and sorts newest first", () => {
    const base = saveLyricBookmark([], {
      quote: "Echo line",
      timestampMs: 5000,
      trackTitle: "Echo",
      trackArtist: "Preet",
      videoId: "echo-1",
      savedAtMs: 10,
    })[0]!;
    const newer: LyricBookmark = { ...base, note: "Updated", savedAtMs: 50 };
    const other = saveLyricBookmark([], {
      quote: "Second",
      timestampMs: 8000,
      trackTitle: "Echo",
      trackArtist: "Preet",
      videoId: "echo-1",
      savedAtMs: 30,
    })[0]!;

    const deduped = dedupeLyricBookmarks([base, other, newer]);
    expect(deduped).toHaveLength(2);
    expect(deduped[0]?.note).toBe("Updated");
    expect(deduped[1]?.quote).toBe("Second");
  });

  test("formatBookmarkTimestamp formats mm:ss and h:mm:ss cleanly", () => {
    expect(formatBookmarkTimestamp(-500)).toBe("00:00");
    expect(formatBookmarkTimestamp(Number.NaN)).toBe("00:00");
    expect(formatBookmarkTimestamp(65_000)).toBe("01:05");
    expect(formatBookmarkTimestamp(3_661_000)).toBe("1:01:01");
  });

  test("exportLyricBookmarks exports json, markdown, and txt formats", () => {
    const list = saveLyricBookmark([], {
      quote: "तुम ही हो",
      timestampMs: 75_000,
      trackTitle: "Tum Hi Ho",
      trackArtist: "Arijit Singh",
      videoId: "thh",
      note: "Opening line",
      savedAtMs: 1_700_000_000_123,
    });

    const json = exportLyricBookmarks(list, "json");
    const parsed = JSON.parse(json) as { version: number; count: number; bookmarks: LyricBookmark[] };
    expect(parsed.version).toBe(1);
    expect(parsed.count).toBe(1);
    expect(parsed.bookmarks[0]?.quote).toBe("तुम ही हो");

    const md = exportLyricBookmarks(list, "markdown");
    expect(md).toContain("> तुम ही हो");
    expect(md).toContain("Tum Hi Ho — Arijit Singh");
    expect(md).toContain("`01:15`");
    expect(md).toContain("Opening line");

    const txt = exportLyricBookmarks(list, "txt");
    expect(txt).toContain('"तुम ही हो"');
    expect(txt).toContain("Tum Hi Ho — Arijit Singh [01:15]");
    expect(txt).toContain("Note: Opening line");

    expect(exportLyricBookmarks([], "markdown")).toContain("No bookmarks saved.");
    expect(exportLyricBookmarks([], "txt")).toBe("");
  });

  test("exportLyricBookmarks markdown preserves exact multi-item layout and ordering", () => {
    const first = saveLyricBookmark([], {
      quote: "पहली पंक्ति",
      timestampMs: 61_000,
      trackTitle: "Song One",
      trackArtist: "Artist One",
      videoId: "md-1",
      note: "First note",
      savedAtMs: 200,
    });
    const second = saveLyricBookmark(first, {
      quote: "Second line",
      timestampMs: 3_723_000,
      trackTitle: "Song Two",
      trackArtist: "Artist Two",
      videoId: "md-2",
      savedAtMs: 100,
    });
    const third = saveLyricBookmark(second, {
      quote: "No metadata quote",
      timestampMs: 5_000,
      trackTitle: "",
      trackArtist: "",
      videoId: "md-3",
      savedAtMs: 50,
    });

    const expected = [
      "# Preet Lyric Bookmarks",
      "",
      "> पहली पंक्ति",
      ">",
      "> — Song One — Artist One `01:01`",
      "",
      "_Note: First note_",
      "",
      "> Second line",
      ">",
      "> — Song Two — Artist Two `1:02:03`",
      "",
      "> No metadata quote",
      ">",
      "> — `00:05`",
    ].join("\n");

    expect(exportLyricBookmarks(third, "markdown")).toBe(expected);
  });

  test("exportLyricBookmarks txt preserves exact multi-item layout and note placement", () => {
    const first = saveLyricBookmark([], {
      quote: "First quote",
      timestampMs: 61_000,
      trackTitle: "Song One",
      trackArtist: "Artist One",
      videoId: "txt-1",
      note: "Note one",
      savedAtMs: 200,
    });
    const second = saveLyricBookmark(first, {
      quote: "Second quote",
      timestampMs: 5_000,
      trackTitle: "Song Two",
      trackArtist: "",
      videoId: "txt-2",
      savedAtMs: 100,
    });
    const third = saveLyricBookmark(second, {
      quote: "Third quote",
      timestampMs: 3_723_000,
      trackTitle: "",
      trackArtist: "",
      videoId: "txt-3",
      savedAtMs: 50,
    });

    const expected = [
      '"First quote"',
      "Song One — Artist One [01:01]",
      "Note: Note one",
      "",
      '"Second quote"',
      "Song Two [00:05]",
      "",
      '"Third quote"',
      "[1:02:03]",
    ].join("\n");

    expect(exportLyricBookmarks(third, "txt")).toBe(expected);
  });

  test("exportLyricBookmarks json deduplicates, counts items, and does not mutate input", () => {
    const base = saveLyricBookmark([], {
      quote: "Echo line",
      timestampMs: 5000,
      trackTitle: "Echo",
      trackArtist: "Preet",
      videoId: "json-1",
      note: "Old note",
      savedAtMs: 10,
    })[0]!;
    const duplicate: LyricBookmark = { ...base, note: "New note", savedAtMs: 40 };
    const other = saveLyricBookmark([], {
      quote: "Other line",
      timestampMs: 8000,
      trackTitle: "Other",
      trackArtist: "Preet",
      videoId: "json-2",
      savedAtMs: 20,
    })[0]!;
    const input: readonly LyricBookmark[] = [base, duplicate, other];

    const exported = exportLyricBookmarks(input, "json");
    const parsed = JSON.parse(exported) as { version: number; count: number; bookmarks: LyricBookmark[] };

    expect(parsed.version).toBe(1);
    expect(parsed.count).toBe(2);
    expect(parsed.bookmarks).toHaveLength(2);
    expect(parsed.bookmarks[0]?.note).toBe("New note");
    expect(parsed.bookmarks[1]?.quote).toBe("Other line");
    expect(input).toHaveLength(3);
    expect(base.note).toBe("Old note");
  });

  test("Devanagari quotes with matras, virama conjuncts, ZWJ, and ZWNJ round-trip unchanged through save and export", () => {
    const rawQuote = "  तुम्हारे\tबिना   ज़िंदगी क्षत्रिय\u200Dया प्रेम\u200Cनामा  ";
    const expectedQuote = "तुम्हारे बिना ज़िंदगी क्षत्रिय\u200Dया प्रेम\u200Cनामा".normalize("NFC");
    const saved = saveLyricBookmark([], {
      quote: rawQuote,
      timestampMs: 90_000,
      trackTitle: "Devanagari Song",
      trackArtist: "गायक",
      videoId: "deva-1",
      note: "कोरस",
      savedAtMs: 100,
    });

    expect(saved).toHaveLength(1);
    expect(saved[0]?.quote).toBe(expectedQuote);
    expect(saved[0]?.quote).not.toContain("\n");
    expect(saved[0]?.quote).toContain("\u200D");
    expect(saved[0]?.quote).toContain("\u200C");

    const json = exportLyricBookmarks(saved, "json");
    const parsed = JSON.parse(json) as { bookmarks: LyricBookmark[] };
    expect(parsed.bookmarks[0]?.quote).toBe(expectedQuote);

    const md = exportLyricBookmarks(saved, "markdown");
    expect(md).toContain(`> ${expectedQuote}`);

    const txt = exportLyricBookmarks(saved, "txt");
    expect(txt).toContain(`"${expectedQuote}"`);
    expect(txt).toContain("Note: कोरस");
  });

  test("Devanagari quotes differing only by ZWJ or ZWNJ stay distinct bookmarks without slicing", () => {
    const zwjQuote = "क्षत्रिय\u200Dया";
    const zwnjQuote = "क्षत्रिय\u200Cया";
    const first = saveLyricBookmark([], {
      quote: zwjQuote,
      timestampMs: 15_000,
      trackTitle: "Joiner Test",
      trackArtist: "Preet",
      videoId: "joiner-1",
      savedAtMs: 100,
    });
    const second = saveLyricBookmark(first, {
      quote: zwnjQuote,
      timestampMs: 15_000,
      trackTitle: "Joiner Test",
      trackArtist: "Preet",
      videoId: "joiner-1",
      savedAtMs: 200,
    });

    expect(second).toHaveLength(2);
    expect(second[0]?.quote).toBe(zwnjQuote);
    expect(second[1]?.quote).toBe(zwjQuote);
    expect(second[0]?.id).not.toBe(second[1]?.id);
    expect(second[0]?.quote).toContain("\u200C");
    expect(second[1]?.quote).toContain("\u200D");
    expect(isLyricBookmarked(second, {
      quote: "  क्षत्रिय\u200Dया  ",
      timestampMs: 15_000,
      trackTitle: "Joiner Test",
      trackArtist: "Preet",
      videoId: "joiner-1",
    })).toBe(true);
    expect(isLyricBookmarked(second, {
      quote: "क्षत्रियया",
      timestampMs: 15_000,
      trackTitle: "Joiner Test",
      trackArtist: "Preet",
      videoId: "joiner-1",
    })).toBe(false);
  });

  test("saveLyricBookmark keeps exactly 500 entries and evicts the oldest on the 501st", () => {
    let list: readonly LyricBookmark[] = [];
    for (let i = 0; i < 500; i += 1) {
      list = saveLyricBookmark(list, {
        quote: `Line ${i}`,
        timestampMs: i * 1000,
        trackTitle: "Cap Track",
        trackArtist: "Preet",
        videoId: "cap-boundary",
        savedAtMs: 1000 + i,
      });
    }
    expect(list).toHaveLength(500);
    expect(list[0]?.quote).toBe("Line 499");
    expect(list[499]?.quote).toBe("Line 0");

    const after501 = saveLyricBookmark(list, {
      quote: "Line 500",
      timestampMs: 500_000,
      trackTitle: "Cap Track",
      trackArtist: "Preet",
      videoId: "cap-boundary",
      savedAtMs: 1500,
    });
    expect(after501).toHaveLength(500);
    expect(after501[0]?.quote).toBe("Line 500");
    expect(after501[499]?.quote).toBe("Line 1");
    expect(after501.some((item) => item.quote === "Line 0")).toBe(false);
    expect(new Set(after501.map((item) => item.id)).size).toBe(500);
  });

  test("re-saving an existing bookmark at cap moves it to front without evicting another", () => {
    let list: readonly LyricBookmark[] = [];
    for (let i = 0; i < 500; i += 1) {
      list = saveLyricBookmark(list, {
        quote: `Stable ${i}`,
        timestampMs: i * 1000,
        trackTitle: "Stable Track",
        trackArtist: "Preet",
        videoId: "cap-resave",
        savedAtMs: 1000 + i,
      });
    }
    expect(list).toHaveLength(500);
    const oldest = list[499]!;
    expect(oldest.quote).toBe("Stable 0");

    const resaved = saveLyricBookmark(list, {
      quote: oldest.quote,
      timestampMs: oldest.timestampMs,
      trackTitle: oldest.trackTitle,
      trackArtist: oldest.trackArtist,
      videoId: "cap-resave",
      note: "Updated note",
      savedAtMs: 9999,
    });

    expect(resaved).toHaveLength(500);
    expect(resaved[0]?.quote).toBe("Stable 0");
    expect(resaved[0]?.note).toBe("Updated note");
    expect(resaved[499]?.quote).toBe("Stable 1");
    expect(resaved.some((item) => item.quote === "Stable 1")).toBe(true);
  });

  test("cap is clamped to MAX_LYRIC_BOOKMARKS for save, dedupe, and export", () => {
    let list: readonly LyricBookmark[] = [];
    for (let i = 0; i < 520; i += 1) {
      list = saveLyricBookmark(list, {
        quote: `Clamped ${i}`,
        timestampMs: i * 1000,
        trackTitle: "Clamped Track",
        trackArtist: "Preet",
        videoId: "cap-clamp",
        savedAtMs: 1000 + i,
      }, 10_000);
    }
    expect(list).toHaveLength(MAX_LYRIC_BOOKMARKS);
    expect(list[0]?.quote).toBe("Clamped 519");
    expect(list[499]?.quote).toBe("Clamped 20");

    const deduped = dedupeLyricBookmarks(list, 10_000);
    expect(deduped).toHaveLength(MAX_LYRIC_BOOKMARKS);
    expect(deduped[0]?.quote).toBe("Clamped 519");

    const parsed = JSON.parse(exportLyricBookmarks(list, "json")) as {
      count: number;
      bookmarks: LyricBookmark[];
    };
    expect(parsed.count).toBe(MAX_LYRIC_BOOKMARKS);
    expect(parsed.bookmarks).toHaveLength(MAX_LYRIC_BOOKMARKS);
    expect(parsed.bookmarks[0]?.quote).toBe("Clamped 519");
    expect(parsed.bookmarks[499]?.quote).toBe("Clamped 20");
  });
});

describe("lyric_bookmarks adversarial D2 regressions", () => {
  test("null/malformed inputs are safe and CRLF quotes normalize to one line", () => {
    expect(saveLyricBookmark([], null as never)).toEqual([]);
    expect(isLyricBookmarked([{ id: "x" } as LyricBookmark], null as never)).toBe(false);
    expect(lyricBookmarkDedupeKey(null as never)).toBe("meta:\u0000|0|");
    const list = saveLyricBookmark([], {
      quote: "line1\r\nline2\rline3",
      timestampMs: 1000,
      trackTitle: "T",
      trackArtist: "A",
      savedAtMs: 1,
    });
    expect(list[0]?.quote).toBe("line1 line2 line3");
    expect(list[0]?.quote).not.toContain("\n");
  });

  test("markdown export neutralizes HTML and markdown injection", () => {
    const list = saveLyricBookmark([], {
      quote: "> [click](javascript:alert(1)) <img src=x onerror=alert(1)>",
      timestampMs: 1000,
      trackTitle: "<script>alert(1)</script>",
      trackArtist: "[x](javascript:alert(1))",
      note: "<img src=x onerror=alert(1)>",
      savedAtMs: 5,
    });
    const md = exportLyricBookmarks(list, "markdown");
    expect(md).not.toContain("<script>");
    expect(md).not.toContain("<img");
    expect(md).not.toContain("[click](javascript:");
    expect(md).toContain("&lt;script&gt;");
    expect(md).toContain("\\[click\\]");
    const json = JSON.parse(exportLyricBookmarks(list, "json"));
    expect(json.bookmarks[0].quote).toContain("<img src=x");
    expect(exportLyricBookmarks(null as never, "markdown")).toContain("No bookmarks saved.");
  });

  test("handles 50k dedupe stress with deterministic cap", () => {
    const raw = Array.from({ length: 50000 }, (_, i) => ({
      id: "k" + i,
      quote: "q" + i,
      timestampMs: i * 1000,
      trackTitle: "t",
      trackArtist: "a",
      savedAtMs: i,
    }));
    const deduped = dedupeLyricBookmarks(raw as never, 50000);
    expect(deduped.length).toBe(500);
    expect(deduped[0]?.quote).toBe("q49999");
  });
});
