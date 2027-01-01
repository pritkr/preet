import { describe, expect, it } from "bun:test";
import type { LyricLine } from "../model/v1_contracts";
import type { EnrichedLyricLine } from "./lyrics_translit";
import {
  escapeXml,
  exportLyrics,
  formatLrcTimestampMs,
  formatLyricQuoteCard,
  formatLyricsLrc,
  formatLyricsPlain,
} from "./lyrics_export";

const line = (startMs: number, words: readonly string[], extra: Partial<EnrichedLyricLine> = {}): EnrichedLyricLine =>
  ({ startMs, endMs: startMs + 1000, words, ...extra }) as EnrichedLyricLine;

const hexLiteral = /#[0-9a-fA-F]{3,8}\b/;

describe("formatLrcTimestampMs", () => {
  it("handles zero, negatives, NaN and Infinity as [00:00.00]", () => {
    expect(formatLrcTimestampMs(0)).toBe("[00:00.00]");
    expect(formatLrcTimestampMs(-1)).toBe("[00:00.00]");
    expect(formatLrcTimestampMs(-98765)).toBe("[00:00.00]");
    expect(formatLrcTimestampMs(Number.NaN)).toBe("[00:00.00]");
    expect(formatLrcTimestampMs(Number.POSITIVE_INFINITY)).toBe("[00:00.00]");
    expect(formatLrcTimestampMs(Number.NEGATIVE_INFINITY)).toBe("[00:00.00]");
    expect(formatLrcTimestampMs(1e308)).not.toContain("Infinity");
    expect(formatLrcTimestampMs(1e308)).toBe("[150119987579:00.99]");
  });

  it("rounds centiseconds before splitting so carries are exact", () => {
    expect(formatLrcTimestampMs(1234)).toBe("[00:01.23]");
    expect(formatLrcTimestampMs(59999)).toBe("[01:00.00]");
    expect(formatLrcTimestampMs(65432)).toBe("[01:05.43]");
    expect(formatLrcTimestampMs(6000000)).toBe("[100:00.00]");
    expect(formatLrcTimestampMs(90)).toBe("[00:00.09]");
    expect(formatLrcTimestampMs(995)).toBe("[00:01.00]");
  });
});

describe("escapeXml", () => {
  it("strips illegal control chars and escapes markup characters", () => {
    expect(escapeXml("a\u0000b\u0008c\u000Bd\u000Ce\u001Ff")).toBe("abcdef");
    expect(escapeXml(`<script>&"'</script>`)).toBe("&lt;script&gt;&amp;&quot;&apos;&lt;/script&gt;");
  });

  it("replaces unpaired surrogates and non-XML code points with U+FFFD while keeping valid pairs", () => {
    const escaped = escapeXml("a\uD800b\uDFFFc\uFFFEd\uFFFFe\uD83D\uDE0A");
    expect(escaped).toBe("a\uFFFDb\uFFFDc\uFFFDd\uFFFDe\uD83D\uDE0A");
    expect(escapeXml("\uFFFE\uFFFF")).toBe("\uFFFD\uFFFD");
    expect(escapeXml("tab\tline\nreturn\rkept")).toBe("tab\tline\nreturn\rkept");
  });
});

describe("formatLyricsLrc", () => {
  it("emits header tags and timestamped whole-word lines", () => {
    const lines: LyricLine[] = [line(0, ["Hello", "world"]), line(59999, ["प्रेम", "की", "धुन"])];
    const lrc = formatLyricsLrc({ title: "Song", artist: "Artist", album: "Record" }, lines);
    expect(lrc).toBe(
      [
        "[ti:Song]",
        "[ar:Artist]",
        "[al:Record]",
        "[00:00.00] Hello world",
        "[01:00.00] प्रेम की धुन",
      ].join("\n")
    );
  });

  it("omits album when absent and skips empty lyric lines", () => {
    const lrc = formatLyricsLrc({ title: "Song" }, [line(1000, []), line(2000, ["  ", ""]), line(3000, ["Words"])]);
    expect(lrc).toBe(["[ti:Song]", "[00:03.00] Words"].join("\n"));
  });

  it("sanitizes control-char and bracket injection in metadata and lyric words", () => {
    const lrc = formatLyricsLrc(
      { title: "[ti:evil]\n[ar:fake]", artist: "A\r\nB" },
      [line(1000, ["ok\n[00:00.00] inject", "done"])]
    );
    const rows = lrc.split("\n");
    expect(rows[0]).toBe("[ti:ti:evil ar:fake]");
    expect(rows[1]).toBe("[ar:A B]");
    // Brackets in lyric words are preserved; newlines (stripped above) cannot forge a new timing row.
    expect(rows[2]).toBe("[00:01.00] ok [00:00.00] inject done");
    expect(rows.length).toBe(3);
  });

  it("returns empty string when there are no non-empty lyric lines", () => {
    expect(formatLyricsLrc({ title: "Song" }, [])).toBe("");
    expect(formatLyricsLrc({ title: "Song" }, [line(0, [])])).toBe("");
    expect(formatLyricsLrc({ title: "Song" }, null)).toBe("");
    expect(formatLyricsLrc(null, undefined)).toBe("");
  });
});

describe("formatLyricsPlain", () => {
  it("emits Title — Artist header, blank line, and body", () => {
    const plain = formatLyricsPlain({ title: "Song", artist: "Artist" }, [line(0, ["One"]), line(0, ["Two"])]);
    expect(plain).toBe("Song — Artist\n\nOne\nTwo");
  });

  it("handles title-only and artist-only header variants", () => {
    expect(formatLyricsPlain({ title: "Song" }, [line(0, ["One"])])).toBe("Song\n\nOne");
    expect(formatLyricsPlain({ artist: "Artist" }, [line(0, ["One"])])).toBe("Artist\n\nOne");
  });

  it("emits no header when metadata is absent", () => {
    expect(formatLyricsPlain(null, [line(0, ["One"])])).toBe("One");
    expect(formatLyricsPlain({ title: "  ", artist: "" }, [line(0, ["One"])])).toBe("One");
  });

  it("does not add secondary lines when mode is off or absent", () => {
    const lines = [line(0, ["Namaste"], { romanizedText: "Namaste", translatedText: "Hello" })];
    expect(formatLyricsPlain(null, lines, "off")).toBe("Namaste");
    expect(formatLyricsPlain(null, lines)).toBe("Namaste");
  });

  it("inlines romanizedText for transliterate and translatedText for translate", () => {
    const lines = [
      line(0, ["प्रेम"], { romanizedText: "Prem", translatedText: "Love" }),
      line(1000, ["धुन"], { romanizedText: "", translatedText: "" }),
    ];
    expect(formatLyricsPlain(null, lines, "transliterate")).toBe("प्रेम\nPrem\nधुन");
    expect(formatLyricsPlain(null, lines, "translate")).toBe("प्रेम\nLove\nधुन");
  });

  it("returns empty string when no non-empty lines", () => {
    expect(formatLyricsPlain({ title: "Song" }, [])).toBe("");
    expect(formatLyricsPlain({ title: "Song" }, [line(0, ["   "])])).toBe("");
    expect(formatLyricsPlain({ title: "Song" }, null)).toBe("");
  });
});

describe("formatLyricQuoteCard", () => {
  it("returns an empty payload for zero non-empty lines", () => {
    expect(formatLyricQuoteCard({ title: "Song" }, [])).toEqual({ text: "", svg: "", lineCount: 0, truncated: false });
    expect(formatLyricQuoteCard({ title: "Song" }, [line(0, [])])).toEqual({
      text: "",
      svg: "",
      lineCount: 0,
      truncated: false,
    });
    expect(formatLyricQuoteCard(null, null)).toEqual({ text: "", svg: "", lineCount: 0, truncated: false });
  });

  it("renders 1 to 4 lines without truncation", () => {
    for (let count = 1; count <= 4; count += 1) {
      const lines = Array.from({ length: count }, (_, i) => line(i * 1000, [`Line ${i + 1}`]));
      const card = formatLyricQuoteCard({ title: "Song", artist: "Artist" }, lines);
      expect(card.lineCount).toBe(count);
      expect(card.truncated).toBe(false);
      expect(card.text).toBe(`${lines.map((_, i) => `Line ${i + 1}`).join("\n")}\n\n— Song · Artist`);
      expect(card.svg).toContain("Line 1");
      expect(card.svg).toContain(`Line ${count}`);
    }
  });

  it("caps to 4 non-empty lines and flags truncated", () => {
    const lines = ["One", "Two", "Three", "Four", "Five", "Six"].map((w) => line(0, [w]));
    const card = formatLyricQuoteCard({ title: "Song" }, lines);
    expect(card.lineCount).toBe(4);
    expect(card.truncated).toBe(true);
    expect(card.text).toBe("One\nTwo\nThree\nFour\n\n— Song");
    expect(card.svg).not.toContain("Five");
    expect(card.svg).not.toContain("Six");
  });

  it("ignores empty lines when counting the 4-line cap", () => {
    const lines = [line(0, ["One"]), line(0, []), line(0, ["Two"]), line(0, ["  "]), line(0, ["Three"]), line(0, ["Four"])];
    const card = formatLyricQuoteCard({ title: "Song" }, lines);
    expect(card.lineCount).toBe(4);
    expect(card.truncated).toBe(false);
  });

  it("escapes script and markup characters in track and lyric text", () => {
    const card = formatLyricQuoteCard(
      { title: `<script>alert("x")</script>`, artist: `A & B 'C'` },
      [line(0, [`<script>&"'</script>`], { romanizedText: `<b>x</b>` })],
      { secondaryMode: "transliterate" }
    );
    expect(card.svg).not.toContain("<script>");
    expect(card.svg).not.toContain("</script>");
    expect(card.svg).toContain("&lt;script&gt;");
    expect(card.svg).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(card.svg).toContain("&amp;");
    expect(card.svg).toContain("&quot;");
    expect(card.svg).toContain("&apos;");
    expect(card.text).toContain(`<script>&"'</script>`);
  });

  it("contains zero raw hex color literals and uses CSS theme token defaults", () => {
    const card = formatLyricQuoteCard({ title: "Song", artist: "Artist" }, [line(0, ["Hello"])]);
    expect(card.svg).toContain(`xmlns="http://www.w3.org/2000/svg"`);
    expect(card.svg).toContain("var(--preet-surface)");
    expect(card.svg).toContain("var(--preet-border)");
    expect(card.svg).toContain("var(--preet-ink-active)");
    expect(card.svg).toContain("var(--preet-ink-middle)");
    expect(card.svg).toContain("var(--preet-accent-vivid)");
    expect(hexLiteral.test(card.svg)).toBe(false);
  });

  it("accepts custom theme token overrides and escapes them", () => {
    const card = formatLyricQuoteCard({ title: "Song" }, [line(0, ["Hello"])], {
      themeTokens: {
        background: "var(--custom-bg)",
        border: "var(--custom-border)",
        inkPrimary: "var(--custom-ink)",
        inkSecondary: "var(--custom-ink-2)",
        accent: `var(--custom-accent)" onload="x`,
      },
    });
    expect(card.svg).toContain("var(--custom-bg)");
    expect(card.svg).toContain("var(--custom-border)");
    expect(card.svg).toContain("var(--custom-ink)");
    expect(card.svg).toContain("var(--custom-ink-2)");
    expect(card.svg).toContain("&quot; onload=&quot;x");
    expect(card.svg).not.toContain('" onload="x');
    expect(hexLiteral.test(card.svg)).toBe(false);
  });

  it("renders secondary lines when secondaryMode is transliterate or translate", () => {
    const lines = [line(0, ["प्रेम"], { romanizedText: "Prem", translatedText: "Love" })];
    const translit = formatLyricQuoteCard({ title: "Song", artist: "Artist" }, lines, { secondaryMode: "transliterate" });
    expect(translit.text).toBe("प्रेम\nPrem\n\n— Song · Artist");
    expect(translit.svg).toContain("Prem");
    const translated = formatLyricQuoteCard({ title: "Song", artist: "Artist" }, lines, { secondaryMode: "translate" });
    expect(translated.text).toBe("प्रेम\nLove\n\n— Song · Artist");
    expect(translated.svg).toContain("Love");
    const off = formatLyricQuoteCard({ title: "Song" }, lines, { secondaryMode: "off" });
    expect(off.text).toBe("प्रेम\n\n— Song");
    expect(off.svg).not.toContain("Prem");
    expect(off.svg).not.toContain("Love");
  });

  it("counts kept entries (not raw lines) and keeps Devanagari intact", () => {
    const card = formatLyricQuoteCard({ title: "गीत" }, [line(0, ["प्रेम", "की", "धुन"])]);
    expect(card.lineCount).toBe(1);
    expect(card.svg).toContain("प्रेम की धुन");
    expect(card.svg).toContain("— गीत");
  });
});

describe("exportLyrics", () => {
  const track = { title: "Song", artist: "Artist" };
  const lines = [line(1234, ["Hello", "world"], { romanizedText: "Hello world", translatedText: "Hola mundo" })];

  it("dispatches lrc", () => {
    expect(exportLyrics(track, lines, "lrc")).toBe(formatLyricsLrc(track, lines));
    expect(exportLyrics(track, lines, "lrc")).toContain("[00:01.23] Hello world");
  });

  it("dispatches txt", () => {
    expect(exportLyrics(track, lines, "txt")).toBe(formatLyricsPlain(track, lines, undefined));
    expect(exportLyrics(track, lines, "txt", "translate")).toContain("Hola mundo");
  });

  it("dispatches quote to the card text", () => {
    const result = exportLyrics(track, lines, "quote", "transliterate");
    expect(result).toBe(formatLyricQuoteCard(track, lines, { secondaryMode: "transliterate" }).text);
    expect(result).toBe("Hello world\nHello world\n\n— Song · Artist");
  });
});
