import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { HistoryEntry } from "../native/library/library_model";
import {
  computeListeningInsights,
  type ListeningInsightsSummary,
} from "./listening_insights";
import type { Track } from "./player_model";
import {
  MAX_LYRIC_QUOTE_LINES,
  SHARE_CARD_FONT_FAMILY,
  SHARE_CARD_HEIGHT,
  SHARE_CARD_WIDTH,
  buildInsightsRecapShareCard,
  buildLyricQuoteShareCard,
  buildTrackShareCard,
  escapeXml,
  formatShareCardDuration,
  shareCardThemeFromSemanticTokens,
  wrapShareCardText,
  type ShareCardThemeTokens,
} from "./share_card_svg";

const HEX_RE = new RegExp(
  "(?:^|[^0-9a-zA-Z])#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})(?![0-9a-zA-Z])",
  "g",
);

const THEME: ShareCardThemeTokens = {
  foundation: "rgb(12, 10, 9)",
  surface: "rgb(27, 21, 19)",
  elevated: "rgb(31, 24, 20)",
  border: "rgb(255, 249, 241)",
  accent: "rgb(255, 181, 138)",
  onAccent: "rgb(23, 19, 17)",
  inkActive: "rgb(255, 249, 241)",
  inkNear: "rgb(227, 222, 215)",
  inkMiddle: "rgb(203, 199, 194)",
  inkDistant: "rgb(184, 181, 177)",
};

const NOW_MS = Date.UTC(2026, 5, 15, 12, 0, 0);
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

describe("share card XML escaping and source hygiene", () => {
  it("escapes markup and quotes and strips illegal XML control chars", () => {
    const out = escapeXml('<tag attr="v" data-x=\'y\'>&</tag>\u0000\u0007\u007F');
    expect(out).toBe(
      "&lt;tag attr=&quot;v&quot; data-x=&apos;y&apos;&gt;&amp;&lt;/tag&gt;",
    );
    expect(escapeXml(12)).toBe("12");
    expect(escapeXml(null)).toBe("");
    expect(escapeXml({})).toBe("");
  });

  it("module source contains zero raw hex color literals", () => {
    const source = readFileSync(join(import.meta.dir, "share_card_svg.ts"), "utf8");
    expect(source.match(HEX_RE)).toBeNull();
  });

  it("defaults to Preet CSS custom properties with zero raw hex", () => {
    const svg = buildTrackShareCard({
      track: { title: "Song", artist: "Artist", album: "Album" },
    });
    expect(svg).toContain("var(--preet-foundation)");
    expect(svg).toContain("var(--preet-surface)");
    expect(svg).toContain("var(--preet-border)");
    expect(svg).toContain("var(--preet-accent-vivid)");
    expect(svg).toContain("var(--preet-ink-active)");
    expect(svg).toContain("var(--preet-ink-near)");
    expect(svg).toContain("var(--preet-ink-middle)");
    expect(svg).toContain("var(--preet-ink-distant)");
    expect(svg.match(HEX_RE)).toBeNull();

    const recap = buildInsightsRecapShareCard({ summary: {} });
    expect(recap).toContain("var(--preet-elevated)");
    expect(recap.match(HEX_RE)).toBeNull();
  });
});

describe("track share card", () => {
  it("builds a themed track card with escaped metadata and duration", () => {
    const svg = buildTrackShareCard({
      track: {
        videoId: "v1",
        title: "Midnight Raag",
        artist: "Aarti & Co <live>",
        album: 'Monsoon "Tapes"',
        durationSec: 222,
      },
      theme: THEME,
    });
    expect(svg.startsWith("<svg ")).toBe(true);
    expect(svg.endsWith("</svg>")).toBe(true);
    expect(svg).toContain(
      `width="${SHARE_CARD_WIDTH}" height="${SHARE_CARD_HEIGHT}"`,
    );
    expect(svg).toContain(
      `viewBox="0 0 ${SHARE_CARD_WIDTH} ${SHARE_CARD_HEIGHT}"`,
    );
    expect(svg).toContain('role="img"');
    expect(svg).toContain("PREET · TRACK");
    expect(svg).toContain("Midnight Raag");
    expect(svg).toContain("Aarti &amp; Co &lt;live&gt;");
    expect(svg).toContain("Monsoon &quot;Tapes&quot;");
    expect(svg).toContain("3:42");
    expect(svg).toContain(`fill="${THEME.foundation}"`);
    expect(svg).toContain(`fill="${THEME.surface}"`);
    expect(svg).toContain(`fill="${THEME.accent}"`);
    expect(svg).toContain(`fill="${THEME.inkActive}"`);
    expect(svg).not.toContain("<live>");
    expect(svg.match(HEX_RE)).toBeNull();
  });

  it("escapes hostile track metadata so no markup can break out", () => {
    const svg = buildTrackShareCard({
      track: {
        title: '</text><script>alert("x")</script>',
        artist: "' OR 1=1 -- <b>bold</b>",
        album: "A & B > C",
      },
    });
    expect(svg).not.toContain("<script");
    expect(svg).not.toContain("</text><script");
    expect(svg).not.toContain("<b>");
    expect(svg).toContain("&lt;/text&gt;");
    expect(svg).toContain("&lt;script&gt;");
    expect(svg).toContain("&lt;b&gt;bold&lt;/b&gt;");
    expect(svg).toContain("A &amp; B &gt; C");
  });

  it("handles missing or malformed track inputs safely", () => {
    const variants = [
      buildTrackShareCard({}),
      buildTrackShareCard({ track: null }),
      buildTrackShareCard(
        null as unknown as Parameters<typeof buildTrackShareCard>[0],
      ),
      buildTrackShareCard({
        track: {
          title: 42,
          artist: {},
          album: [],
          durationSec: Number.NaN,
        } as unknown as Partial<Track>,
      }),
    ];
    for (const svg of variants) {
      expect(svg.startsWith("<svg ")).toBe(true);
      expect(svg.endsWith("</svg>")).toBe(true);
      expect(svg).toContain("Untitled track");
      expect(svg).toContain("Unknown artist");
      expect(svg).not.toContain("NaN");
      expect(svg).not.toContain("Infinity");
      expect(svg.match(HEX_RE)).toBeNull();
    }
  });

  it("formats share-card durations compactly", () => {
    expect(formatShareCardDuration(222)).toBe("3:42");
    expect(formatShareCardDuration(3725)).toBe("1:02:05");
    expect(formatShareCardDuration(0)).toBe("");
    expect(formatShareCardDuration(-5)).toBe("");
    expect(formatShareCardDuration(Number.NaN)).toBe("");
    expect(formatShareCardDuration(Number.POSITIVE_INFINITY)).toBe("");
    expect(formatShareCardDuration("nope")).toBe("");
  });

  it("is deterministic for identical inputs", () => {
    const input = {
      track: { title: "Same", artist: "Track", durationSec: 61 },
      theme: THEME,
    };
    expect(buildTrackShareCard(input)).toBe(buildTrackShareCard(input));
  });
});

describe("whole-word text wrapping", () => {
  it("wraps whole words and marks truncation with an ellipsis", () => {
    expect(wrapShareCardText("alpha beta gamma delta", 10, 2)).toEqual({
      lines: ["alpha beta", "gamma…"],
      truncated: true,
    });
    expect(wrapShareCardText("one two", 20, 2)).toEqual({
      lines: ["one two"],
      truncated: false,
    });
    expect(wrapShareCardText("supercalifragilistic", 8, 1)).toEqual({
      lines: ["superca…"],
      truncated: true,
    });
    expect(wrapShareCardText("   ", 10, 2)).toEqual({
      lines: [],
      truncated: false,
    });
    expect(wrapShareCardText("hello world", 5, 0)).toEqual({
      lines: [],
      truncated: true,
    });
  });

  it("keeps Devanagari words intact", () => {
    const wrapped = wrapShareCardText("नमस्ते दुनिया", 8, 2);
    expect(wrapped.lines.join(" ")).toContain("नमस्ते दुनिया");
    expect(wrapped.lines.every((line) => !line.startsWith(" "))).toBe(true);
  });
});

describe("lyric quote share card", () => {
  it("builds a lyric quote card from strings and whole-word lyric lines", () => {
    const svg = buildLyricQuoteShareCard({
      lines: [
        "नमस्ते दुनिया",
        { words: ["Twinkle", "little", "star"] },
        "   ",
        "Last <line>",
      ],
      track: { title: "Raag & Rain", artist: "Aarti <live>" },
      theme: THEME,
    });
    expect(svg.startsWith("<svg ")).toBe(true);
    expect(svg.endsWith("</svg>")).toBe(true);
    expect(svg).toContain("PREET · LYRIC");
    expect(svg).toContain("नमस्ते दुनिया");
    expect(svg).toContain("Twinkle little star");
    expect(svg).toContain("Last &lt;line&gt;");
    expect(svg).toContain("Raag &amp; Rain");
    expect(svg).toContain("Aarti &lt;live&gt;");
    expect(svg).toContain(`fill="${THEME.accent}"`);
    expect(svg).not.toContain("<line>");
    expect(svg.match(HEX_RE)).toBeNull();
  });

  it("limits lyric quote lines and appends an ellipsis when more content exists", () => {
    const lines = [
      "Alpha line",
      "Beta line",
      "Gamma line",
      "Delta line",
      "Epsilon line",
    ];
    const svg = buildLyricQuoteShareCard({ lines });
    expect(MAX_LYRIC_QUOTE_LINES).toBe(4);
    expect(svg).toContain("Alpha line");
    expect(svg).toContain("Delta line…");
    expect(svg).not.toContain("Epsilon");

    const short = buildLyricQuoteShareCard({ lines, maxLines: 2 });
    expect(short).toContain("Beta line…");
    expect(short).not.toContain("Gamma");
  });

  it("escapes hostile lyric content and tolerates empty input", () => {
    const svg = buildLyricQuoteShareCard({
      lines: ['<script>alert(1)</script> & "quoted"'],
    });
    expect(svg).not.toContain("<script");
    expect(svg).toContain("&lt;script&gt;");
    expect(svg).toContain("&amp;");
    expect(svg).toContain("&quot;quoted&quot;");

    const empty = buildLyricQuoteShareCard({ lines: [] });
    expect(empty.startsWith("<svg ")).toBe(true);
    expect(empty.endsWith("</svg>")).toBe(true);

    const bogus = buildLyricQuoteShareCard(
      null as unknown as Parameters<typeof buildLyricQuoteShareCard>[0],
    );
    expect(bogus.startsWith("<svg ")).toBe(true);
    expect(bogus.endsWith("</svg>")).toBe(true);
  });
});

describe("Listening Insights recap share card", () => {
  function sampleSummary(): ListeningInsightsSummary {
    const history: HistoryEntry[] = [
      {
        track: makeTrack({
          videoId: "t1",
          title: 'Track "One"',
          artist: "<Artist & Co>",
          durationSec: 180,
        }),
        playedAtMs: NOW_MS - 2 * HOUR_MS,
        playCount: 3,
      },
      {
        track: makeTrack({
          videoId: "t2",
          title: "Track Two",
          artist: "Second",
          durationSec: 240,
        }),
        playedAtMs: NOW_MS - 2 * DAY_MS,
        playCount: 1,
      },
    ];
    return computeListeningInsights(history, "30d", NOW_MS);
  }

  it("renders summary stats, escaped top lists and a 24-hour clock", () => {
    const summary = sampleSummary();
    const svg = buildInsightsRecapShareCard({ summary, theme: THEME });

    expect(svg.startsWith("<svg ")).toBe(true);
    expect(svg.endsWith("</svg>")).toBe(true);
    expect(svg).toContain("LISTENING INSIGHTS");
    expect(svg).toContain("Last 30 days");
    expect(svg).toContain("13m");
    expect(svg).toContain("4 plays");
    expect(svg).toContain("TRACKS");
    expect(svg).toContain("ARTISTS");
    expect(svg).toContain("DISCOVERY");
    expect(svg).toContain("STREAK");
    expect(svg).toContain("100%");
    expect(svg).toContain("LISTENING CLOCK");
    expect(svg).toContain("TOP ARTISTS");
    expect(svg).toContain("TOP TRACKS");
    expect(svg).toContain("&lt;Artist &amp; Co&gt;");
    expect(svg).toContain("Track &quot;One&quot;");
    expect(svg).toContain("3 plays");
    expect(svg).toContain("1 play");
    expect(svg).toContain("PREET");
    expect(svg).not.toContain("<Artist");
    expect((svg.match(/<rect[^>]*width="24"/g) ?? []).length).toBe(24);
    expect(svg).toContain(">0</text>");
    expect(svg).toContain(">6</text>");
    expect(svg).toContain(">12</text>");
    expect(svg).toContain(">18</text>");
    expect(svg).toContain(`fill="${THEME.foundation}"`);
    expect(svg).toContain(`fill="${THEME.accent}"`);
    expect(svg.match(HEX_RE)).toBeNull();
  });

  it("maps window labels and caps top lists at three entries", () => {
    const base = sampleSummary();
    const many = {
      ...base,
      window: "7d" as const,
      topArtists: [
        { key: "a1", name: "One", playCount: 5, totalSeconds: 500, minutes: 8 },
        { key: "a2", name: "Two", playCount: 4, totalSeconds: 400, minutes: 7 },
        { key: "a3", name: "Three", playCount: 3, totalSeconds: 300, minutes: 5 },
        { key: "a4", name: "Four", playCount: 2, totalSeconds: 200, minutes: 3 },
        { key: "a5", name: "Five", playCount: 1, totalSeconds: 100, minutes: 2 },
      ],
    };
    const svg = buildInsightsRecapShareCard({ summary: many });
    expect(svg).toContain("Last 7 days");
    expect(svg).toContain("One");
    expect(svg).toContain("Three");
    expect(svg).not.toContain("Four");
    expect(svg).not.toContain("Five");

    const allTime = buildInsightsRecapShareCard({
      summary: { ...base, window: "all" },
    });
    expect(allTime).toContain("All time");
  });

  it("handles malformed or empty insights summaries without traps or NaN", () => {
    const malformed = {
      window: "bogus",
      totalSeconds: Number.NaN,
      totalPlays: -4,
      uniqueTracks: Number.POSITIVE_INFINITY,
      uniqueArtists: "many",
      discoveryPct: 999,
      currentStreakDays: -2,
      topArtists: [
        null,
        7,
        { name: 5 },
        { name: "<Bad>", playCount: Number.NaN },
      ],
      topTracks: [
        { track: null, playCount: -1 },
        { track: { title: "<Track>" }, playCount: 2 },
      ],
      clock: [
        null,
        { hour: 99, intensity: 2 },
        { hour: 5, intensity: Number.POSITIVE_INFINITY },
        { hour: 6, intensity: 0.5 },
      ],
      activeDays: 3,
    };
    const svg = buildInsightsRecapShareCard({
      summary: malformed as unknown as Partial<ListeningInsightsSummary>,
    });
    expect(svg.startsWith("<svg ")).toBe(true);
    expect(svg.endsWith("</svg>")).toBe(true);
    expect(svg).toContain("0m");
    expect(svg).not.toContain("NaN");
    expect(svg).not.toContain("Infinity");
    expect(svg).toContain("&lt;Bad&gt;");
    expect(svg).toContain("&lt;Track&gt;");
    expect(svg).toContain("3 active days");
    expect((svg.match(/<rect[^>]*width="24"/g) ?? []).length).toBe(24);

    const empty = buildInsightsRecapShareCard(
      null as unknown as Parameters<typeof buildInsightsRecapShareCard>[0],
    );
    expect(empty.startsWith("<svg ")).toBe(true);
    expect(empty.endsWith("</svg>")).toBe(true);
    expect(empty).toContain("Listening recap");
    expect(empty).not.toContain("NaN");
  });
});

describe("semantic theme token mapping", () => {
  it("maps snake_case semantic tokens and escapes hostile token values", () => {
    const mapped = shareCardThemeFromSemanticTokens({
      foundation: 'rgb(1, 2, 3)" onload="x',
      surface: "var(--preet-surface)",
      elevated: "rgb(4, 5, 6)",
      border: "rgb(7, 8, 9)",
      accent_vivid: "rgb(10, 11, 12)",
      on_accent: "rgb(13, 14, 15)",
      ink_active: "rgb(16, 17, 18)",
      ink_near: "rgb(19, 20, 21)",
      ink_middle: "rgb(22, 23, 24)",
      ink_distant: "rgb(25, 26, 27)",
    });
    expect(mapped.accent).toBe("rgb(10, 11, 12)");
    expect(mapped.inkActive).toBe("rgb(16, 17, 18)");
    expect(shareCardThemeFromSemanticTokens(null)).toEqual({});

    const svg = buildTrackShareCard({
      track: { title: "X", artist: "Y" },
      theme: mapped,
    });
    expect(svg).not.toContain('onload="x');
    expect(svg).toContain("&quot;");
    expect(svg).toContain('fill="rgb(10, 11, 12)"');
    expect(svg.match(HEX_RE)).toBeNull();
  });
});

const SHARE_CARD_ALLOWED_TAGS = new Set([
  "svg",
  "title",
  "rect",
  "circle",
  "text",
  "line",
]);

const SHARE_CARD_TAG_RE = /<\/?[a-zA-Z][^>]*>/g;
const SHARE_CARD_WELL_FORMED_TAG_RE =
  /^<\/?[a-zA-Z]+(?:\s+[a-zA-Z_:][-a-zA-Z0-9_:.]*="[^"<>]*")*\s*\/?>$/;
const SHARE_CARD_ATTR_RE = /\s([a-zA-Z_:][-a-zA-Z0-9_:.]*)="/g;

function expectScriptSafeSvg(svg: string): void {
  expect(svg.startsWith("<svg ")).toBe(true);
  expect(svg.endsWith("</svg>")).toBe(true);
  expect(svg).not.toMatch(/<script/i);
  expect(svg).not.toMatch(/<foreignObject/i);
  expect(svg).not.toMatch(/<iframe/i);
  const tags = svg.match(SHARE_CARD_TAG_RE) ?? [];
  expect(tags.length).toBeGreaterThan(0);
  for (const tag of tags) {
    expect(tag).toMatch(SHARE_CARD_WELL_FORMED_TAG_RE);
    const name = (tag.match(/^<\/?([a-zA-Z]+)/)?.[1] ?? "").toLowerCase();
    expect(SHARE_CARD_ALLOWED_TAGS.has(name)).toBe(true);
    for (const attr of tag.matchAll(SHARE_CARD_ATTR_RE)) {
      expect(attr[1].toLowerCase().startsWith("on")).toBe(false);
    }
  }
}

describe("share card script, attribute-breakout and XML entity hardening", () => {
  it("escapes XML entities without double-decoding or CDATA breakouts", () => {
    expect(escapeXml("&")).toBe("&amp;");
    expect(escapeXml("&amp;")).toBe("&amp;amp;");
    expect(escapeXml("&lt;script&gt;")).toBe("&amp;lt;script&amp;gt;");
    expect(escapeXml("&#x3C;script&#x3E;")).toBe("&amp;#x3C;script&amp;#x3E;");
    expect(escapeXml("<![CDATA[<script>]]>")).toBe(
      "&lt;![CDATA[&lt;script&gt;]]&gt;",
    );
    expect(escapeXml("'\"&")).toBe("&apos;&quot;&amp;");
  });

  it("escapes script and attribute-breakout payloads in track cards", () => {
    const svg = buildTrackShareCard({
      track: {
        title: '"><script>',
        artist: "' onload='x",
        album: '" onmouseover="x',
        durationSec: 90,
      },
      theme: {
        ...THEME,
        accent: 'rgb(1, 2, 3)" onload="alert(1)',
        foundation: "rgb(4, 5, 6)'><script>alert(1)</script>",
        inkActive: '" onmouseover="alert(1)',
      },
    });
    expectScriptSafeSvg(svg);
    expect(svg).not.toContain("<script");
    expect(svg).toContain("&quot;&gt;&lt;script&gt;");
    expect(svg).toContain("&apos; onload=&apos;x");
    expect(svg).toContain("&quot; onmouseover=&quot;x");
    expect(svg).toContain('fill="rgb(1, 2, 3)&quot; onload=&quot;alert(1)"');
    expect(svg).toContain(
      "fill=\"rgb(4, 5, 6)&apos;&gt;&lt;script&gt;alert(1)&lt;/script&gt;\"",
    );
    expect(svg).toContain('fill="&quot; onmouseover=&quot;alert(1)"');
  });

  it("escapes script, attribute and entity payloads in lyric quote cards", () => {
    const svg = buildLyricQuoteShareCard({
      lines: ["<script>", "]]>", "&lt;x&gt;", '"><text>'],
      track: {
        title: '"><script>alert(2)</script>',
        artist: "' onload='alert(3)",
      },
      theme: {
        ...THEME,
        accent: 'rgb(1, 2, 3)" onload="alert(9)',
        border: "rgb(4, 5, 6)'><script>alert(8)</script>",
      },
    });
    expectScriptSafeSvg(svg);
    expect(svg).not.toContain("<script");
    expect(svg).toContain("&lt;script&gt;");
    expect(svg).toContain("&quot;&gt;&lt;text&gt;");
    expect(svg).toContain("]]&gt;");
    expect(svg).toContain("&amp;lt;x&amp;gt;");
    expect(svg).toContain("&apos; onload=&apos;alert(3)");
    expect(svg).not.toContain("onload=\"alert(3)");
    expect(svg).toContain('fill="rgb(1, 2, 3)&quot; onload=&quot;alert(9)"');
    expect(svg).toContain(
      "stroke=\"rgb(4, 5, 6)&apos;&gt;&lt;script&gt;alert(8)&lt;/script&gt;\"",
    );
  });

  it("escapes script and attribute-breakout payloads in insights recap cards", () => {
    const svg = buildInsightsRecapShareCard({
      title: '"><script>alert(1)</script>',
      theme: {
        ...THEME,
        accent: 'rgb(1, 2, 3)" onload="alert(2)',
      },
      summary: {
        window: "7d",
        totalSeconds: 3600,
        totalPlays: 2,
        topArtists: [
          { name: '"><script>alert(3)</script>', playCount: 2 },
        ],
        topTracks: [
          {
            track: { title: "A & B <img src=x onerror=alert(4)>" },
            playCount: 1,
          },
        ],
      },
    });
    expectScriptSafeSvg(svg);
    expect(svg).not.toContain("<script");
    expect(svg).not.toContain("<img");
    expect(svg).toContain(
      "&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;",
    );
    expect(svg).toContain("&quot;&gt;&lt;script&gt;alert…");
    expect(svg).toContain("A &amp; B &lt;img src=x");
    expect(svg).toContain("&lt;img");
    expect(svg).toContain('fill="rgb(1, 2, 3)&quot; onload=&quot;alert(2)"');
    expect(svg).not.toContain("onload=\"alert(2)");
  });
});
describe("share card aspect ratio and Devanagari text", () => {
  const DEVANAGARI_TITLE = "पिया हो कहीं";
  const DEVANAGARI_ARTIST = "अरिजीत सिंह";

  function expect1080x1350Aspect(svg: string): void {
    expect(svg).toContain(
      `width="${SHARE_CARD_WIDTH}" height="${SHARE_CARD_HEIGHT}"`,
    );
    expect(svg).toContain(
      `viewBox="0 0 ${SHARE_CARD_WIDTH} ${SHARE_CARD_HEIGHT}"`,
    );
    expect(SHARE_CARD_WIDTH / SHARE_CARD_HEIGHT).toBeCloseTo(4 / 5, 10);
    const width = Number(svg.match(/width="(\d+)"/)?.[1]);
    const height = Number(svg.match(/height="(\d+)"/)?.[1]);
    expect(width).toBe(1080);
    expect(height).toBe(1350);
    expect(width / height).toBeCloseTo(4 / 5, 10);
  }

  it("uses a 4:5 portrait 1080x1350 canvas for track, quote and recap cards", () => {
    const track = buildTrackShareCard({
      track: { title: DEVANAGARI_TITLE, artist: DEVANAGARI_ARTIST },
      theme: THEME,
    });
    const quote = buildLyricQuoteShareCard({
      lines: [DEVANAGARI_TITLE],
      track: { title: DEVANAGARI_TITLE, artist: DEVANAGARI_ARTIST },
      theme: THEME,
    });
    const recap = buildInsightsRecapShareCard({
      summary: { window: "30d", totalSeconds: 600, totalPlays: 1 },
      theme: THEME,
    });
    for (const svg of [track, quote, recap]) {
      expect1080x1350Aspect(svg);
      expect(svg.startsWith("<svg ")).toBe(true);
      expect(svg.endsWith("</svg>")).toBe(true);
    }
  });

  it("declares a Devanagari-capable font family on every card", () => {
    const cards = [
      buildTrackShareCard({ track: { title: DEVANAGARI_TITLE } }),
      buildLyricQuoteShareCard({ lines: [DEVANAGARI_TITLE] }),
      buildInsightsRecapShareCard({ title: DEVANAGARI_TITLE }),
    ];
    for (const svg of cards) {
      expect(SHARE_CARD_FONT_FAMILY).toContain("Noto Sans Devanagari");
      expect(svg).toContain(`font-family="${escapeXml(SHARE_CARD_FONT_FAMILY)}"`);
    }
  });

  it("keeps Devanagari track metadata intact as whole words inside the svg", () => {
    const svg = buildTrackShareCard({
      track: {
        title: DEVANAGARI_TITLE,
        artist: DEVANAGARI_ARTIST,
        album: "बॉलीवुड हिट्स",
        durationSec: 205,
      },
      theme: THEME,
    });
    expect(svg).toContain(DEVANAGARI_TITLE);
    expect(svg).toContain(DEVANAGARI_ARTIST);
    expect(svg).toContain("बॉलीवुड हिट्स");
    expect(svg).toContain("3:25");
    expect(svg).not.toContain("\uFFFD");
    expect(svg.match(HEX_RE)).toBeNull();

    const wrapped = wrapShareCardText(DEVANAGARI_TITLE, 10, 2);
    expect(wrapped.truncated).toBe(false);
    expect(wrapped.lines).toEqual(["पिया हो", "कहीं"]);
    for (const line of wrapped.lines) {
      expect(Array.from(line).length).toBeLessThanOrEqual(10);
    }
  });

  it("renders Devanagari lyric quote lines and attribution without splitting words", () => {
    const svg = buildLyricQuoteShareCard({
      lines: [
        "पिया हो कहीं",
        { words: ["तेरे", "बिना", "जिया"] },
      ],
      track: { title: DEVANAGARI_TITLE, artist: DEVANAGARI_ARTIST },
      theme: THEME,
    });
    expect(svg).toContain("पिया हो कहीं");
    expect(svg).toContain("तेरे बिना जिया");
    expect(svg).toContain(DEVANAGARI_ARTIST);
    expect(svg).not.toContain("\uFFFD");
    expect(svg.match(HEX_RE)).toBeNull();
  });

  it("renders Devanagari insights entries and escapes markup inside them", () => {
    const svg = buildInsightsRecapShareCard({
      title: 'पीया <कहीं> & "दिल"',
      summary: {
        window: "7d",
        totalSeconds: 1800,
        totalPlays: 1,
        topArtists: [{ name: DEVANAGARI_ARTIST, playCount: 1 }],
        topTracks: [
          { track: { title: DEVANAGARI_TITLE }, playCount: 1 },
        ],
      },
      theme: THEME,
    });
    expect(svg).toContain(DEVANAGARI_TITLE);
    expect(svg).toContain(DEVANAGARI_ARTIST);
    expect(svg).toContain("पीया &lt;कहीं&gt; &amp; &quot;दिल&quot;");
    expect(svg).not.toContain("<कहीं>");
    expect(svg).not.toContain("\uFFFD");
    expect(svg.match(HEX_RE)).toBeNull();
  });
});


describe("share_card_svg adversarial D2 regressions", () => {
  it("escapes XML/XSS payloads and rejects url()/javascript: theme tokens", () => {
    const svg = buildTrackShareCard({
      track: { title: '"><script>alert(1)</script>&\r\n', artist: "A & B <x>" } as Partial<Track>,
      theme: {
        accent: 'url(javascript:alert(1))" onload="x',
        surface: "javascript:alert(1)",
        border: "rgb(1, 2, 3)",
      },
    });
    expect(svg).not.toContain("<script>");
    expect(svg).not.toContain("url(javascript");
    expect(svg).not.toContain("javascript:alert");
    expect(svg).toContain("rgb(1, 2, 3)");
    expect(escapeXml("<&>\"'")).toBe("&lt;&amp;&gt;&quot;&apos;");
    expect(escapeXml(Number.NaN)).toBe("");
    expect(escapeXml(Symbol("x"))).toBe("");
  });

  it("handles null/50k inputs and hostile lyric word payloads without crashing", () => {
    expect(buildTrackShareCard(null as never)).toContain("<svg");
    expect(buildLyricQuoteShareCard({ lines: Array.from({ length: 50000 }, () => "x") })).toContain("</svg>");
    const wrapped = wrapShareCardText("word ".repeat(10000), 20, 3);
    expect(wrapped.truncated).toBe(true);
    expect(wrapped.lines.length).toBeLessThanOrEqual(3);
    const lyric = buildLyricQuoteShareCard({
      lines: [{ words: [null, 42, { bad: true }, "<img src=x onerror=alert(1)>"] }],
      track: { title: "<script>", artist: "A" } as Partial<Track>,
    });
    expect(lyric).not.toContain("<img");
    expect(lyric).not.toContain("<script>");
    const recap = buildInsightsRecapShareCard({
      summary: {
        totalSeconds: Number.NaN,
        totalPlays: Number.POSITIVE_INFINITY,
        topArtists: [null as never, { name: "<svg>", playCount: -5 }],
        topTracks: [{ track: null as never, playCount: Number.NaN }],
        clock: [{ hour: Number.NaN, intensity: 2 }],
      } as never,
    });
    expect(recap).toContain("</svg>");
    expect(recap).not.toContain("<svg>");
    expect(formatShareCardDuration(-5)).toBe("");
    expect(formatShareCardDuration(Number.POSITIVE_INFINITY)).toBe("");
  });
});
