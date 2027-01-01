import { describe, expect, it } from "bun:test";
import type { LyricLine, LyricsResult } from "../../model/v1_contracts";
import {
  applyScriptModeToLyrics,
  buildExportFilename,
  copyLyricsToClipboard,
  detectDevanagari,
  exportLyricsAsLrc,
  exportLyricsAsTxt,
  formatLrcTimestamp,
  formatLyricDisplayLine,
  formatScriptToggleLabel,
  lyricsContainDevanagari,
  nextLyricScriptMode,
  transformLyricLineWords,
  transliterateDevanagariWord,
  type ClipboardLike,
  type LyricScriptMode,
  type LyricsExportMeta,
} from "./lyrics_export";

function line(
  startMs: number,
  words: readonly string[],
  endMs = startMs + 1000,
): LyricLine {
  return { startMs, endMs, words };
}

function lyrics(
  lines: readonly LyricLine[],
  overrides: Partial<LyricsResult> = {},
): LyricsResult {
  return {
    source: "lrclib",
    synced: true,
    lines,
    ...overrides,
  };
}

const LONE_SURROGATE_RE =
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

describe("formatLrcTimestamp", () => {
  it("formats zero milliseconds", () => {
    expect(formatLrcTimestamp(0)).toBe("[00:00.00]");
  });

  it("formats standard timestamps with centisecond precision", () => {
    expect(formatLrcTimestamp(10)).toBe("[00:00.01]");
    expect(formatLrcTimestamp(1000)).toBe("[00:01.00]");
    expect(formatLrcTimestamp(61230)).toBe("[01:01.23]");
    expect(formatLrcTimestamp(65_120)).toBe("[01:05.12]");
    expect(formatLrcTimestamp(3_599_990)).toBe("[59:59.99]");
  });

  it("rounds to the nearest centisecond before splitting so carries are exact", () => {
    expect(formatLrcTimestamp(999)).toBe("[00:01.00]");
    expect(formatLrcTimestamp(59_999)).toBe("[01:00.00]");
    expect(formatLrcTimestamp(1_999)).toBe("[00:02.00]");
    expect(formatLrcTimestamp(4_994)).toBe("[00:04.99]");
  });

  it("supports durations of 100 minutes and beyond", () => {
    expect(formatLrcTimestamp(6_000_000)).toBe("[100:00.00]");
    expect(formatLrcTimestamp(6_512_000)).toBe("[108:32.00]");
  });

  it("clamps negative, NaN and infinite values to the zero timestamp", () => {
    expect(formatLrcTimestamp(-1)).toBe("[00:00.00]");
    expect(formatLrcTimestamp(-65_120)).toBe("[00:00.00]");
    expect(formatLrcTimestamp(Number.NaN)).toBe("[00:00.00]");
    expect(formatLrcTimestamp(Number.POSITIVE_INFINITY)).toBe("[00:00.00]");
    expect(formatLrcTimestamp(Number.NEGATIVE_INFINITY)).toBe("[00:00.00]");
  });
});

describe("exportLyricsAsLrc", () => {
  it("exports synced lines with title, artist and album tags", () => {
    const source = lyrics([
      line(0, ["प्रेम", "है"]),
      line(65_120, ["नमस्ते", "दोस्त"], 68_000),
    ]);
    expect(
      exportLyricsAsLrc(source, {
        title: "Prem",
        artist: "Amit",
        album: "Raag",
      }),
    ).toBe(
      "[ti:Prem]\n[ar:Amit]\n[al:Raag]\n[00:00.00] प्रेम है\n[01:05.12] नमस्ते दोस्त",
    );
  });

  it("emits metadata tags only when the corresponding field is present", () => {
    const source = lyrics([line(1000, ["Line"])]);
    expect(exportLyricsAsLrc(source, { title: "Song" })).toBe(
      "[ti:Song]\n[00:01.00] Line",
    );
    expect(exportLyricsAsLrc(source, { artist: "Artist" })).toBe(
      "[ar:Artist]\n[00:01.00] Line",
    );
    expect(exportLyricsAsLrc(source, { album: "Album" })).toBe(
      "[al:Album]\n[00:01.00] Line",
    );
    expect(exportLyricsAsLrc(source, { title: "   ", artist: "\t" })).toBe(
      "[00:01.00] Line",
    );
    expect(exportLyricsAsLrc(source, {})).toBe("[00:01.00] Line");
    expect(exportLyricsAsLrc(source)).toBe("[00:01.00] Line");
  });

  it("includes non-zero offset after metadata and omits zero or non-finite offsets", () => {
    const source = lyrics([line(1000, ["Line"])]);
    expect(exportLyricsAsLrc(source, { title: "Song", offsetMs: 2500 })).toBe(
      "[ti:Song]\n[offset:2500]\n[00:01.00] Line",
    );
    expect(exportLyricsAsLrc(source, { offsetMs: -2000 })).toBe(
      "[offset:-2000]\n[00:01.00] Line",
    );
    expect(exportLyricsAsLrc(source, { offsetMs: 0 })).toBe("[00:01.00] Line");
    expect(exportLyricsAsLrc(source, { offsetMs: Number.NaN })).toBe(
      "[00:01.00] Line",
    );
    expect(
      exportLyricsAsLrc(source, { offsetMs: Number.POSITIVE_INFINITY }),
    ).toBe("[00:01.00] Line");
  });

  it("clamps offset to the supported sync window", () => {
    const source = lyrics([line(1000, ["Line"])]);
    expect(exportLyricsAsLrc(source, { offsetMs: 999_999 })).toBe(
      "[offset:10000]\n[00:01.00] Line",
    );
    expect(exportLyricsAsLrc(source, { offsetMs: -999_999 })).toBe(
      "[offset:-10000]\n[00:01.00] Line",
    );
    expect(exportLyricsAsLrc(source, { offsetMs: 10_000 })).toBe(
      "[offset:10000]\n[00:01.00] Line",
    );
    expect(exportLyricsAsLrc(source, { offsetMs: -10_000 })).toBe(
      "[offset:-10000]\n[00:01.00] Line",
    );
  });

  it("sanitizes CR, LF and bracket injection inside metadata", () => {
    const source = lyrics([line(1000, ["Line"])]);
    const lrc = exportLyricsAsLrc(source, {
      title: "A\r\n[00:01.00]Injected] [B",
      artist: "Artist\n[00:09.00]Fake]",
      album: "Al]bum",
    });
    const outputLines = lrc.split("\n");
    expect(lrc).not.toContain("\r");
    expect(outputLines).toHaveLength(4);
    expect(outputLines[0]).toBe("[ti:A 00:01.00 Injected B]");
    expect(outputLines[1]).toBe("[ar:Artist 00:09.00 Fake]");
    expect(outputLines[2]).toBe("[al:Al bum]");
    expect(outputLines[3]).toBe("[00:01.00] Line");
    expect(outputLines.filter((entry) => entry.startsWith("[00:"))).toHaveLength(
      1,
    );
  });

  it("skips blank lines and lines with only whitespace words", () => {
    const source = lyrics([
      line(0, ["First"]),
      line(1000, []),
      line(2000, ["   ", "\t"]),
      line(3000, ["Second"]),
    ]);
    expect(exportLyricsAsLrc(source)).toBe(
      "[00:00.00] First\n[00:03.00] Second",
    );
  });

  it("returns an empty string when lyrics are missing, empty or all blank", () => {
    expect(exportLyricsAsLrc(null)).toBe("");
    expect(exportLyricsAsLrc(undefined)).toBe("");
    expect(exportLyricsAsLrc(lyrics([]))).toBe("");
    expect(exportLyricsAsLrc(lyrics([]), { title: "Song" })).toBe("");
    expect(exportLyricsAsLrc(lyrics([line(0, [])]), { title: "Song" })).toBe(
      "",
    );
    expect(
      exportLyricsAsLrc(lyrics([line(0, ["   "])]), { artist: "Amit" }),
    ).toBe("");
  });

  it("preserves Devanagari words verbatim without character splitting", () => {
    const source = lyrics([line(0, ["प्रेम", "है"], 1500)]);
    expect(exportLyricsAsLrc(source)).toBe("[00:00.00] प्रेम है");
    expect(exportLyricsAsLrc(source)).not.toMatch(LONE_SURROGATE_RE);
  });

  it("tolerates malformed line entries defensively", () => {
    const malformed = {
      source: "none",
      synced: false,
      lines: [null, line(0, ["Ok"])],
    } as unknown as LyricsResult;
    expect(exportLyricsAsLrc(malformed)).toBe("[00:00.00] Ok");
    const nonArrayLines = {
      source: "none",
      synced: false,
      lines: null,
    } as unknown as LyricsResult;
    expect(exportLyricsAsLrc(nonArrayLines)).toBe("");
  });
});

describe("exportLyricsAsTxt", () => {
  it("joins plain lines with newlines when no metadata is supplied", () => {
    const source = lyrics([
      line(0, ["First", "line"]),
      line(1000, ["Second", "line"]),
    ]);
    expect(exportLyricsAsTxt(source)).toBe("First line\nSecond line");
  });

  it("prefixes a Title — Artist header with a blank line separator", () => {
    const source = lyrics([line(0, ["First"]), line(1000, ["Second"])]);
    expect(
      exportLyricsAsTxt(source, { title: "Prem", artist: "Amit" }),
    ).toBe("Prem — Amit\n\nFirst\nSecond");
  });

  it("supports title-only and artist-only headers", () => {
    const source = lyrics([line(0, ["First"])]);
    expect(exportLyricsAsTxt(source, { title: "Prem" })).toBe(
      "Prem\n\nFirst",
    );
    expect(exportLyricsAsTxt(source, { artist: "Amit" })).toBe(
      "Amit\n\nFirst",
    );
    expect(exportLyricsAsTxt(source, { title: "   ", artist: "Amit" })).toBe(
      "Amit\n\nFirst",
    );
    expect(exportLyricsAsTxt(source, { title: "Prem", artist: "   " })).toBe(
      "Prem\n\nFirst",
    );
  });

  it("strips newlines and control characters from metadata", () => {
    const source = lyrics([line(0, ["First"])]);
    const text = exportLyricsAsTxt(source, {
      title: "Song\nInjected",
      artist: "Art\r\nist",
    });
    expect(text).toBe("Song Injected — Art ist\n\nFirst");
    expect(text).not.toContain("\r");
    expect(text.split("\n")[0]).toBe("Song Injected — Art ist");
  });

  it("skips blank lines and whitespace-only words", () => {
    const source = lyrics([
      line(0, ["First"]),
      line(1000, []),
      line(2000, ["  ", "\t"]),
      line(3000, ["Second"]),
    ]);
    expect(exportLyricsAsTxt(source, { title: "Prem" })).toBe(
      "Prem\n\nFirst\nSecond",
    );
  });

  it("preserves Devanagari content cleanly", () => {
    const source = lyrics([line(0, ["प्रेम", "है"]), line(1000, ["नमस्ते"])]);
    expect(exportLyricsAsTxt(source, { title: "गीत", artist: "अमित" })).toBe(
      "गीत — अमित\n\nप्रेम है\nनमस्ते",
    );
  });

  it("returns an empty string when lyrics are missing, empty or all blank", () => {
    expect(exportLyricsAsTxt(null)).toBe("");
    expect(exportLyricsAsTxt(undefined)).toBe("");
    expect(exportLyricsAsTxt(lyrics([]))).toBe("");
    expect(exportLyricsAsTxt(lyrics([]), { title: "Prem" })).toBe("");
    expect(
      exportLyricsAsTxt(lyrics([line(0, ["   "])]), { title: "Prem" }),
    ).toBe("");
    const nonArrayLines = {
      source: "none",
      synced: false,
      lines: null,
    } as unknown as LyricsResult;
    expect(exportLyricsAsTxt(nonArrayLines)).toBe("");
  });
});

describe("buildExportFilename", () => {
  it("builds title-artist filenames for both .lrc and .txt", () => {
    expect(
      buildExportFilename(
        { title: "Ishq Bulaava", artist: "Vishal & Shekhar" },
        "lrc",
      ),
    ).toBe("Ishq-Bulaava-Vishal-&-Shekhar.lrc");
    expect(
      buildExportFilename(
        { title: "Ishq Bulaava", artist: "Vishal & Shekhar" },
        "txt",
      ),
    ).toBe("Ishq-Bulaava-Vishal-&-Shekhar.txt");
    expect(buildExportFilename({ title: "Kesariya" }, "lrc")).toBe(
      "Kesariya.lrc",
    );
    expect(
      buildExportFilename({ title: "Kesariya", artist: "Arijit Singh" }, "txt"),
    ).toBe("Kesariya-Arijit-Singh.txt");
  });

  it("strips path traversal and illegal filename characters", () => {
    expect(buildExportFilename({ title: "../foo/bar:baz*?." }, "lrc")).toBe(
      "foo-bar-baz.lrc",
    );
    const nasty = buildExportFilename(
      { title: "../foo/bar:baz*?.", artist: 'a\\b<c>d:e"f|g?h*i' },
      "txt",
    );
    expect(nasty).not.toMatch(/[/\\<>:"|?*]/);
    expect(nasty).not.toContain("..");
    expect(nasty.endsWith(".txt")).toBe(true);
    expect(buildExportFilename({ title: "../../etc/passwd" }, "lrc")).toBe(
      "etc-passwd.lrc",
    );
  });

  it("preserves Devanagari and Unicode letters", () => {
    expect(
      buildExportFilename(
        { title: "काली रात", artist: "अमित त्रिवेदी" },
        "txt",
      ),
    ).toBe("काली-रात-अमित-त्रिवेदी.txt");
  });

  it("falls back to lyrics.lrc / lyrics.txt when metadata is missing or blank", () => {
    expect(buildExportFilename(undefined, "lrc")).toBe("lyrics.lrc");
    expect(buildExportFilename(undefined, "txt")).toBe("lyrics.txt");
    expect(buildExportFilename({}, "lrc")).toBe("lyrics.lrc");
    expect(buildExportFilename({}, "txt")).toBe("lyrics.txt");
    expect(buildExportFilename({ title: "   ", artist: "" }, "lrc")).toBe(
      "lyrics.lrc",
    );
    expect(buildExportFilename({ title: "///***" }, "txt")).toBe("lyrics.txt");
  });

  it("truncates very long titles safely without breaking surrogate pairs", () => {
    const longAscii = buildExportFilename({ title: "a".repeat(120) }, "lrc");
    expect(longAscii).toBe(`${"a".repeat(64)}.lrc`);

    const longCombo = buildExportFilename(
      { title: "x".repeat(50), artist: "y".repeat(50) },
      "lrc",
    );
    expect(Array.from(longCombo.replace(/\.lrc$/, ""))).toHaveLength(64);

    const emojiName = buildExportFilename({ title: "🎵".repeat(80) }, "txt");
    expect(emojiName.endsWith(".txt")).toBe(true);
    expect(emojiName).not.toMatch(LONE_SURROGATE_RE);
    const emojiStem = emojiName.replace(/\.txt$/, "");
    expect(Array.from(emojiStem)).toHaveLength(64);
    expect(Array.from(emojiStem).every((ch) => ch === "🎵")).toBe(true);
  });
});

describe("copyLyricsToClipboard", () => {
  it("writes the exact text to an injected clipboard and returns true", async () => {
    const writes: string[] = [];
    const clipboard: ClipboardLike = {
      writeText: async (text: string) => {
        writes.push(text);
        return undefined;
      },
    };
    const payload = "प्रेम है\nनमस्ते दोस्त\n";
    await expect(copyLyricsToClipboard(payload, clipboard)).resolves.toBe(
      true,
    );
    expect(writes).toEqual([payload]);
  });

  it("returns false for empty text without calling writeText", async () => {
    let calls = 0;
    const clipboard: ClipboardLike = {
      writeText: async () => {
        calls += 1;
      },
    };
    expect(await copyLyricsToClipboard("", clipboard)).toBe(false);
    expect(await copyLyricsToClipboard(null as unknown as string, clipboard)).toBe(
      false,
    );
    expect(calls).toBe(0);
  });

  it("returns false when writeText rejects", async () => {
    const clipboard: ClipboardLike = {
      writeText: () => Promise.reject(new Error("clipboard denied")),
    };
    expect(await copyLyricsToClipboard("lyrics", clipboard)).toBe(false);
  });

  it("returns false when writeText throws synchronously", async () => {
    const clipboard: ClipboardLike = {
      writeText: () => {
        throw new Error("sync failure");
      },
    };
    expect(await copyLyricsToClipboard("lyrics", clipboard)).toBe(false);
  });

  it("returns false when writeText is missing or not a function", async () => {
    expect(await copyLyricsToClipboard("lyrics", {})).toBe(false);
    expect(
      await copyLyricsToClipboard("lyrics", { writeText: undefined }),
    ).toBe(false);
    expect(
      await copyLyricsToClipboard("lyrics", {
        writeText: "nope" as unknown as (text: string) => Promise<unknown>,
      }),
    ).toBe(false);
  });

  it("returns false for a null or undefined clipboard target", async () => {
    expect(await copyLyricsToClipboard("lyrics", null)).toBe(false);
    expect(await copyLyricsToClipboard("lyrics", undefined)).toBe(false);
  });
});

describe("detectDevanagari", () => {
  it("returns false for ASCII and non-Devanagari text", () => {
    expect(detectDevanagari("Prem")).toBe(false);
    expect(detectDevanagari("hello, world! 123")).toBe(false);
    expect(detectDevanagari("café")).toBe(false);
    expect(detectDevanagari("")).toBe(false);
  });

  it("returns false for null or undefined input", () => {
    expect(detectDevanagari(null as unknown as string)).toBe(false);
    expect(detectDevanagari(undefined as unknown as string)).toBe(false);
  });

  it("returns true for Devanagari words and mixed text", () => {
    expect(detectDevanagari("प्रेम")).toBe(true);
    expect(detectDevanagari("क्षमा")).toBe(true);
    expect(detectDevanagari("hello प्रेम")).toBe(true);
    expect(detectDevanagari("१२३")).toBe(true);
    expect(detectDevanagari("।")).toBe(true);
  });
});

describe("lyricsContainDevanagari", () => {
  it("returns false for missing, empty or Latin-only lyrics", () => {
    expect(lyricsContainDevanagari(null)).toBe(false);
    expect(lyricsContainDevanagari(undefined)).toBe(false);
    expect(lyricsContainDevanagari(lyrics([]))).toBe(false);
    expect(
      lyricsContainDevanagari(lyrics([line(0, ["Prem", "hai"])])),
    ).toBe(false);
    expect(
      lyricsContainDevanagari(
        lyrics([line(0, [42 as unknown as string, "ok"])]),
      ),
    ).toBe(false);
    expect(
      lyricsContainDevanagari({
        source: "none",
        synced: false,
        lines: [null, line(0, ["ok"])],
      } as unknown as LyricsResult),
    ).toBe(false);
  });

  it("returns true when any lyric word contains Devanagari", () => {
    expect(
      lyricsContainDevanagari(lyrics([line(0, ["Prem"]), line(1000, ["प्रेम", "है"])])),
    ).toBe(true);
    expect(
      lyricsContainDevanagari(lyrics([line(0, ["hello प्रेम"])])),
    ).toBe(true);
  });
});

describe("transliterateDevanagariWord", () => {
  it("transliterates independent vowels", () => {
    const cases: ReadonlyArray<readonly [string, string]> = [
      ["अ", "a"],
      ["आ", "aa"],
      ["इ", "i"],
      ["ई", "ee"],
      ["उ", "u"],
      ["ऊ", "oo"],
      ["ए", "e"],
      ["ऐ", "ai"],
      ["ओ", "o"],
      ["औ", "au"],
    ];
    for (const [input, expected] of cases) {
      expect(transliterateDevanagariWord(input)).toBe(expected);
    }
  });

  it("transliterates consonants with matras and virama conjuncts", () => {
    expect(transliterateDevanagariWord("प्रेम")).toBe("prem");
    expect(transliterateDevanagariWord("नमस्ते")).toBe("namaste");
    expect(transliterateDevanagariWord("क्षमा")).toBe("kshamaa");
    expect(transliterateDevanagariWord("कृष्णा")).toBe("krishnaa");
    expect(transliterateDevanagariWord("की")).toBe("kee");
    expect(transliterateDevanagariWord("धुन")).toBe("dhun");
    expect(transliterateDevanagariWord("दिल")).toBe("dil");
    expect(transliterateDevanagariWord("संगीत")).toBe("sangeet");
  });

  it("handles nukta consonant pairs in precomposed and decomposed forms", () => {
    expect(transliterateDevanagariWord("क़")).toBe("qa");
    expect(transliterateDevanagariWord("ज़")).toBe("za");
    expect(transliterateDevanagariWord("फ़")).toBe("fa");
    expect(transliterateDevanagariWord("क\u093C")).toBe("qa");
    expect(transliterateDevanagariWord("ज\u093C")).toBe("za");
    expect(transliterateDevanagariWord("फ\u093C")).toBe("fa");
    expect(transliterateDevanagariWord("क़दम")).toBe("qadam");
    expect(transliterateDevanagariWord("ज़िन्दगी")).toBe("zindagee");
  });

  it("handles anusvara, chandrabindu and visarga", () => {
    expect(transliterateDevanagariWord("संगीत")).toBe("sangeet");
    expect(transliterateDevanagariWord("कंप")).toBe("kamp");
    expect(transliterateDevanagariWord("हँ")).toBe("han");
    expect(transliterateDevanagariWord("रामः")).toBe("raamah");
  });

  it("converts Devanagari digits and danda punctuation", () => {
    expect(transliterateDevanagariWord("१२३")).toBe("123");
    expect(transliterateDevanagariWord("०९")).toBe("09");
    expect(transliterateDevanagariWord("।")).toBe(".");
    expect(transliterateDevanagariWord("॥")).toBe("..");
    expect(transliterateDevanagariWord("प्रेम।")).toBe("prem.");
  });

  it("returns non-Devanagari ASCII and punctuation untouched", () => {
    const words = ["hello", "Hello, world!", "123", "", "café", "🎵"];
    for (const word of words) {
      expect(transliterateDevanagariWord(word)).toBe(word);
    }
  });

  it("preserves ASCII and punctuation inside mixed words", () => {
    expect(transliterateDevanagariWord("प्रेम!")).toBe("prem!");
    expect(transliterateDevanagariWord("(नमस्ते)")).toBe("(namaste)");
    expect(transliterateDevanagariWord("DJ-नमस्ते")).toBe("DJ-namaste");
    expect(transliterateDevanagariWord("नमस्ते, दोस्त")).toBe(
      "namaste, dost",
    );
  });
});

describe("transformLyricLineWords and formatLyricDisplayLine", () => {
  it("returns original whole words untouched in original mode", () => {
    const words = ["प्रेम", "hai", "!"];
    expect(transformLyricLineWords(words, "original")).toBe(words);
    expect(transformLyricLineWords(words, "original")).toEqual([
      "प्रेम",
      "hai",
      "!",
    ]);
  });

  it("romanizes words while preserving an exact 1:1 word count", () => {
    const words = ["प्रेम", "है", "!", "DJ-नमस्ते"];
    const result = transformLyricLineWords(words, "romanized");
    expect(result).toEqual(["prem", "hai", "!", "DJ-namaste"]);
    expect(result).toHaveLength(words.length);
    expect(result).not.toBe(words);
    expect(words).toEqual(["प्रेम", "है", "!", "DJ-नमस्ते"]);
  });

  it("never splits a Devanagari word into characters", () => {
    const result = transformLyricLineWords(["प्रेम", "क्षमा"], "romanized");
    expect(result).toEqual(["prem", "kshamaa"]);
    expect(result).toHaveLength(2);
    expect(result.some((word) => /[\u0900-\u097F]/.test(word))).toBe(false);
  });

  it("is safe for empty, null and blank inputs", () => {
    expect(transformLyricLineWords([], "original")).toEqual([]);
    expect(transformLyricLineWords([], "romanized")).toEqual([]);
    expect(
      transformLyricLineWords(null as unknown as readonly string[], "romanized"),
    ).toEqual([]);
    expect(formatLyricDisplayLine(null, "original")).toBe("");
    expect(formatLyricDisplayLine(undefined, "romanized")).toBe("");
    expect(formatLyricDisplayLine(line(0, []), "romanized")).toBe("");
    expect(formatLyricDisplayLine(line(0, [" ", "\t"]), "original")).toBe("");
  });

  it("joins display words in original mode and romanized mode", () => {
    const devanagariLine = line(0, ["प्रेम", "है"]);
    expect(formatLyricDisplayLine(devanagariLine, "original")).toBe(
      "प्रेम है",
    );
    expect(formatLyricDisplayLine(devanagariLine, "romanized")).toBe(
      "prem hai",
    );

    const mixedLine = line(0, [" नमस्ते ", " ", "दोस्त", "!"]);
    expect(formatLyricDisplayLine(mixedLine, "original")).toBe(
      "नमस्ते दोस्त !",
    );
    expect(formatLyricDisplayLine(mixedLine, "romanized")).toBe(
      "namaste dost !",
    );
  });
});

describe("nextLyricScriptMode and formatScriptToggleLabel", () => {
  it("toggles between original and romanized", () => {
    expect(nextLyricScriptMode("original")).toBe("romanized");
    expect(nextLyricScriptMode("romanized")).toBe("original");
    const modes: readonly LyricScriptMode[] = ["original", "romanized"];
    for (const mode of modes) {
      const next = nextLyricScriptMode(mode);
      expect(next).not.toBe(mode);
      expect(nextLyricScriptMode(next)).toBe(mode);
    }
  });

  it("labels the toggle with the target mode", () => {
    expect(formatScriptToggleLabel("original")).toBe("Roman");
    expect(formatScriptToggleLabel("romanized")).toBe("Original");
  });
});

describe("applyScriptModeToLyrics", () => {
  const devanagariLyrics: LyricsResult = {
    source: "ytm",
    synced: false,
    lines: [
      { startMs: 0, endMs: 1500, words: ["प्रेम", "है"] },
      { startMs: 65_120, endMs: 68_000, words: ["नमस्ते", "दोस्त", "!"] },
    ],
  };

  it("returns null for null or undefined lyrics", () => {
    expect(applyScriptModeToLyrics(null, "original")).toBeNull();
    expect(applyScriptModeToLyrics(null, "romanized")).toBeNull();
    expect(applyScriptModeToLyrics(undefined, "original")).toBeNull();
    expect(applyScriptModeToLyrics(undefined, "romanized")).toBeNull();
  });

  it("returns the unchanged result reference in original mode", () => {
    const result = applyScriptModeToLyrics(devanagariLyrics, "original");
    expect(result).toBe(devanagariLyrics);
    expect(result?.lines[0]?.words).toEqual(["प्रेम", "है"]);
  });

  it("romanizes words while preserving source, synced and timings without mutation", () => {
    const snapshot = JSON.parse(JSON.stringify(devanagariLyrics));
    const result = applyScriptModeToLyrics(devanagariLyrics, "romanized");
    expect(result).not.toBeNull();
    expect(result).not.toBe(devanagariLyrics);
    expect(result?.source).toBe("ytm");
    expect(result?.synced).toBe(false);
    expect(result?.lines).not.toBe(devanagariLyrics.lines);
    expect(result?.lines[0]).toEqual({
      startMs: 0,
      endMs: 1500,
      words: ["prem", "hai"],
    });
    expect(result?.lines[1]).toEqual({
      startMs: 65_120,
      endMs: 68_000,
      words: ["namaste", "dost", "!"],
    });
    expect(result?.lines[0]).not.toBe(devanagariLyrics.lines[0]);
    expect(result?.lines[0]?.words).not.toBe(devanagariLyrics.lines[0]?.words);
    expect(devanagariLyrics).toEqual(snapshot);
  });

  it("preserves empty lines and metadata fields for romanized lyrics", () => {
    const emptySource: LyricsResult = {
      source: "lrclib",
      synced: true,
      lines: [],
    };
    const result = applyScriptModeToLyrics(emptySource, "romanized");
    expect(result).toEqual({ source: "lrclib", synced: true, lines: [] });
    expect(result?.lines).not.toBe(emptySource.lines);
  });

  it("produces a valid romanized LRC end-to-end", () => {
    const syncedDevanagari: LyricsResult = {
      source: "lrclib",
      synced: true,
      lines: [
        { startMs: 0, endMs: 2000, words: ["प्रेम", "है"] },
        { startMs: 65_120, endMs: 68_000, words: ["नमस्ते", "दोस्त"] },
      ],
    };
    const meta: LyricsExportMeta = { title: "Prem Geet", artist: "Amit" };
    const romanized = applyScriptModeToLyrics(syncedDevanagari, "romanized");
    const lrc = exportLyricsAsLrc(romanized, meta);
    expect(lrc).toBe(
      "[ti:Prem Geet]\n[ar:Amit]\n[00:00.00] prem hai\n[01:05.12] namaste dost",
    );
    expect(lrc).not.toMatch(/[\u0900-\u097F]/);
    const bodyLines = lrc.split("\n").slice(2);
    expect(bodyLines).toHaveLength(2);
    for (const entry of bodyLines) {
      expect(entry).toMatch(/^\[\d{2,}:\d{2}\.\d{2}\] .+$/);
    }
    expect(syncedDevanagari.lines[0]?.words).toEqual(["प्रेम", "है"]);
  });
});
