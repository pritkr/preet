import { describe, expect, it } from "bun:test";
import {
  MAX_SUBSCRIPTIONS_COUNT,
  MAX_SUBSCRIPTIONS_IMPORT_BYTES,
  SUBSCRIPTIONS_EXPORT_SCHEMA,
  SUBSCRIPTIONS_EXPORT_VERSION,
  dedupeSubscriptions,
  escapeXml,
  exportNewPipeSubscriptionsJson,
  exportSubscriptionsJson,
  exportSubscriptionsOpml,
  extractChannelIdFromUrl,
  importSubscriptionsAuto,
  parseSubscriptionsJson,
  parseSubscriptionsOpml,
  unescapeXml,
  type SubscriptionEntry,
} from "./opml_io";

function uc(tag: string): string {
  const body = (tag + "x".repeat(22)).slice(0, 22);
  return `UC${body}`;
}

const CH_ALPHA = uc("alpha");
const CH_BETA = uc("beta");
const CH_GAMMA = uc("gamma");
const CH_DELTA = uc("delta");

function entry(overrides: Partial<SubscriptionEntry> & { channelId: string }): SubscriptionEntry {
  return {
    title: "Channel",
    ...overrides,
  };
}

describe("escapeXml / unescapeXml", () => {
  it("escapes all five XML entities", () => {
    expect(escapeXml(`A & B < C > D "E" 'F'`)).toBe("A &amp; B &lt; C &gt; D &quot;E&quot; &apos;F&apos;");
    expect(escapeXml("plain")).toBe("plain");
    expect(escapeXml("")).toBe("");
  });

  it("strips illegal XML control chars but keeps tab/newline/CR", () => {
    const dirty = `a\x00b\x01c\x08d\x0Be\x0Cf\x0Eg\x1Fh\x7Fi\tj\nk\rl`;
    const escaped = escapeXml(dirty);
    expect(escaped).toBe("abcdefghi\tj\nk\rl");
    expect(escaped).not.toContain("\x00");
    expect(escaped).not.toContain("\x7f");
  });

  it("neutralizes hostile injection payloads", () => {
    const hostile = `"><script>alert('x')</script><outline xmlUrl="evil"/>`;
    const escaped = escapeXml(hostile);
    expect(escaped).not.toContain("<");
    expect(escaped).not.toContain(">");
    expect(escaped).not.toContain('"');
    expect(escaped).not.toContain("'");
    expect(escaped).toContain("&lt;script&gt;");
    expect(escaped).toContain("&quot;");
    expect(escaped).toContain("&apos;");
  });

  it("unescapes named entities", () => {
    expect(unescapeXml("A &amp; B &lt; C &gt; D &quot;E&quot; &apos;F&apos;")).toBe(`A & B < C > D "E" 'F'`);
  });

  it("unescapes decimal and hex numeric references", () => {
    expect(unescapeXml("&#65;&#66;&#67;")).toBe("ABC");
    expect(unescapeXml("&#x41;&#X42;&#x1F600;")).toBe("AB\u{1F600}");
    expect(unescapeXml("&#9;&#10;&#13;")).toBe("\t\n\r");
    expect(unescapeXml("&#x0924;&#x0947;")).toBe("ते");
  });

  it("rejects out-of-range, surrogate and control codepoints", () => {
    expect(unescapeXml("&#0;")).toBe("&#0;");
    expect(unescapeXml("&#1;")).toBe("&#1;");
    expect(unescapeXml("&#x7F;")).toBe("&#x7F;");
    expect(unescapeXml("&#xD800;")).toBe("&#xD800;");
    expect(unescapeXml("&#x110000;")).toBe("&#x110000;");
    expect(unescapeXml("&#99999999;")).toBe("&#99999999;");
  });

  it("leaves unknown entities untouched and decodes single pass", () => {
    expect(unescapeXml("&nbsp;&copy;&unknown;")).toBe("&nbsp;&copy;&unknown;");
    expect(unescapeXml("&amp;lt;script&amp;gt;")).toBe("&lt;script&gt;");
    expect(unescapeXml("no entities")).toBe("no entities");
  });

  it("round-trips escape -> unescape", () => {
    const original = `A & B < C > D "E" 'F'\t\nमेरा दिल`;
    expect(unescapeXml(escapeXml(original))).toBe(original);
  });
});

describe("extractChannelIdFromUrl", () => {
  it("extracts strict UC IDs from youtube channel URLs", () => {
    expect(extractChannelIdFromUrl(`https://www.youtube.com/channel/${CH_ALPHA}`)).toBe(CH_ALPHA);
    expect(extractChannelIdFromUrl(`http://youtube.com/channel/${CH_ALPHA}/videos`)).toBe(CH_ALPHA);
    expect(extractChannelIdFromUrl(`https://m.youtube.com/channel/${CH_ALPHA}?si=abc`)).toBe(CH_ALPHA);
    expect(extractChannelIdFromUrl(`https://music.youtube.com/channel/${CH_ALPHA}`)).toBe(CH_ALPHA);
  });

  it("extracts channel_id from RSS feed URLs", () => {
    expect(extractChannelIdFromUrl(`https://www.youtube.com/feeds/videos.xml?channel_id=${CH_BETA}`)).toBe(CH_BETA);
    expect(extractChannelIdFromUrl(`https://youtube.com/feeds/videos.xml?foo=1&channel_id=${CH_BETA}&bar=2`)).toBe(CH_BETA);
  });

  it("accepts bare strict IDs and safe custom tokens", () => {
    expect(extractChannelIdFromUrl(CH_GAMMA)).toBe(CH_GAMMA);
    expect(extractChannelIdFromUrl("chan-1")).toBe("chan-1");
    expect(extractChannelIdFromUrl("UC_test")).toBe("UC_test");
    expect(extractChannelIdFromUrl(`  ${CH_GAMMA}  `)).toBe(CH_GAMMA);
  });

  it("rejects invalid hosts, schemes, traversal and whitespace", () => {
    for (const bad of [
      "",
      "   ",
      "ab",
      "a".repeat(65),
      "UC",
      `${CH_ALPHA}${"x".repeat(41)}`,
      `https://evil.example/channel/${CH_ALPHA}`,
      `https://www.youtube.com.evil.example/channel/${CH_ALPHA}`,
      `ftp://www.youtube.com/channel/${CH_ALPHA}`,
      `javascript:alert(1)//channel/${CH_ALPHA}`,
      `https://www.youtube.com/channel/${CH_ALPHA}/../secret`,
      `https://www.youtube.com/channel/%2e%2e`,
      `https://www.youtube.com/channel/notaUCchannelid12345678`,
      `https://www.youtube.com/feeds/videos.xml?channel_id=bad`,
      `https://www.youtube.com/watch?v=${CH_ALPHA}`,
      "has whitespace",
      "../../etc/passwd",
      `${CH_ALPHA.slice(0, 12)}\n${CH_ALPHA.slice(12)}`,
      `${CH_ALPHA} x`,
    ]) {
      expect(extractChannelIdFromUrl(bad)).toBeNull();
    }
  });

  it("never throws on non-string input", () => {
    expect(extractChannelIdFromUrl(null as unknown as string)).toBeNull();
    expect(extractChannelIdFromUrl(undefined as unknown as string)).toBeNull();
  });
});

describe("dedupeSubscriptions", () => {
  it("dedupes by lowercased channelId and merges richer data", () => {
    const lower = CH_ALPHA.toLowerCase();
    const raw: SubscriptionEntry[] = [
      { channelId: CH_ALPHA, title: CH_ALPHA, addedAtMs: 2000, source: "opml" },
      { channelId: lower, title: "Alpha Channel", addedAtMs: 1000, source: "newpipe_json" },
    ];
    const out = dedupeSubscriptions(raw);
    expect(out).toHaveLength(1);
    const first = out[0];
    // First-seen channelId casing is kept; dedupe key is lowercased.
    expect(first?.channelId).toBe(CH_ALPHA);
    expect(first?.title).toBe("Alpha Channel");
    expect(first?.addedAtMs).toBe(1000);
    expect(first?.source).toBe("opml");
    expect(first?.url).toBe(`https://www.youtube.com/channel/${CH_ALPHA}`);
    expect(first?.rssUrl).toBe(`https://www.youtube.com/feeds/videos.xml?channel_id=${CH_ALPHA}`);
  });

  it("fills canonical urls and drops entries with invalid ids", () => {
    const out = dedupeSubscriptions([
      entry({ channelId: CH_ALPHA, title: "Alpha", url: "https://evil.example/?sig=secret", rssUrl: "javascript:alert(1)" }),
      entry({ channelId: "bad id", title: "Bad" }),
      entry({ channelId: "", title: "Empty" }),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0]?.url).toBe(`https://www.youtube.com/channel/${CH_ALPHA}`);
    expect(out[0]?.rssUrl).toBe(`https://www.youtube.com/feeds/videos.xml?channel_id=${CH_ALPHA}`);
  });

  it("sorts deterministically by lowercased title then channelId", () => {
    const out = dedupeSubscriptions([
      entry({ channelId: CH_GAMMA, title: "zeta" }),
      entry({ channelId: CH_BETA, title: "beta" }),
      entry({ channelId: CH_ALPHA, title: "Beta" }),
      entry({ channelId: CH_DELTA, title: "alpha" }),
    ]);
    // Equal lowercased titles tie-break by lowercased channelId (CH_ALPHA < CH_BETA).
    expect(out.map((e) => e.title)).toEqual(["alpha", "Beta", "beta", "zeta"]);
    expect(out.map((e) => e.channelId)).toEqual([CH_DELTA, CH_ALPHA, CH_BETA, CH_GAMMA]);
  });

  it("truncates to max after sorting", () => {
    const out = dedupeSubscriptions(
      [
        entry({ channelId: CH_GAMMA, title: "C" }),
        entry({ channelId: CH_ALPHA, title: "A" }),
        entry({ channelId: CH_BETA, title: "B" }),
      ],
      2,
    );
    expect(out.map((e) => e.title)).toEqual(["A", "B"]);
    expect(dedupeSubscriptions([entry({ channelId: CH_ALPHA })], 0)).toEqual([]);
    expect(MAX_SUBSCRIPTIONS_COUNT).toBe(5000);
  });

  it("handles non-array input safely", () => {
    expect(dedupeSubscriptions(null as unknown as SubscriptionEntry[])).toEqual([]);
  });
});

describe("OPML export", () => {
  it("emits valid OPML 2.0 with NewPipe-compatible outlines", () => {
    const xml = exportSubscriptionsOpml(
      [
        entry({ channelId: CH_BETA, title: "Beta" }),
        entry({ channelId: CH_ALPHA, title: "Alpha" }),
      ],
      { title: "My Subs", exportedAtMs: 0 },
    );
    expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(xml).toContain('<opml version="2.0">');
    expect(xml).toContain("<title>My Subs</title>");
    expect(xml).toContain("<dateCreated>Thu, 01 Jan 1970 00:00:00 GMT</dateCreated>");
    expect(xml).toContain(
      `<outline text="Alpha" title="Alpha" type="rss" xmlUrl="https://www.youtube.com/feeds/videos.xml?channel_id=${CH_ALPHA}" htmlUrl="https://www.youtube.com/channel/${CH_ALPHA}"/>`,
    );
    // Deterministic order: Alpha before Beta.
    expect(xml.indexOf("Alpha")).toBeLessThan(xml.indexOf("Beta"));
    expect(xml.endsWith("</opml>\n")).toBe(true);
  });

  it("escapes hostile titles and option titles", () => {
    const xml = exportSubscriptionsOpml(
      [entry({ channelId: CH_ALPHA, title: `"><script>alert('x')</script>&` })],
      { title: `<Bad & "Title">`, exportedAtMs: 0 },
    );
    expect(xml).not.toContain("<script>");
    expect(xml).not.toContain("<Bad");
    expect(xml).toContain("&lt;Bad &amp; &quot;Title&quot;&gt;");
    expect(xml).toContain("&lt;script&gt;");
    expect(xml).toContain("&amp;");
  });

  it("dedupes and skips invalid entries on export", () => {
    const xml = exportSubscriptionsOpml(
      [
        entry({ channelId: CH_ALPHA, title: "Alpha" }),
        entry({ channelId: CH_ALPHA, title: "Alpha Duplicate" }),
        entry({ channelId: "bad", title: "Bad" }),
      ],
      { exportedAtMs: 0 },
    );
    expect(xml.match(/<outline /g)?.length).toBe(1);
  });
});

describe("OPML parse", () => {
  it("round-trips exported OPML including escaped titles", () => {
    const subs = [
      entry({ channelId: CH_ALPHA, title: `Alpha & "Beta" <'Gamma'>` }),
      entry({ channelId: CH_BETA, title: "Beta" }),
    ];
    const xml = exportSubscriptionsOpml(subs, { exportedAtMs: 0 });
    const parsed = parseSubscriptionsOpml(xml);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.format).toBe("opml");
    expect(parsed.subscriptions).toHaveLength(2);
    expect(parsed.skipped).toBe(0);
    expect(parsed.duplicates).toBe(0);
    expect(parsed.truncated).toBe(false);
    expect(parsed.subscriptions[0]?.channelId).toBe(CH_ALPHA);
    expect(parsed.subscriptions[0]?.title).toBe(`Alpha & "Beta" <'Gamma'>`);
    expect(parsed.subscriptions[0]?.source).toBe("opml");
  });

  it("parses attribute order variants with single and double quotes", () => {
    const xml = `<?xml version="1.0"?>
<opml version="2.0">
  <body>
    <outline type='rss' htmlUrl='https://www.youtube.com/channel/${CH_ALPHA}' xmlUrl='https://www.youtube.com/feeds/videos.xml?channel_id=${CH_ALPHA}' title='Single &amp; Quoted' text='ignored'/>
    <outline title="Double Quoted" type="rss" xmlUrl="https://www.youtube.com/feeds/videos.xml?channel_id=${CH_BETA}"></outline>
  </body>
</opml>`;
    const parsed = parseSubscriptionsOpml(xml);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.subscriptions).toHaveLength(2);
    const byId = new Map(parsed.subscriptions.map((s) => [s.channelId, s]));
    expect(byId.get(CH_ALPHA)?.title).toBe("Single & Quoted");
    expect(byId.get(CH_BETA)?.title).toBe("Double Quoted");
  });

  it("handles nested folder outlines and non-self-closing tags", () => {
    const xml = `<opml version="2.0"><body>
      <outline text="Folder">
        <outline text="Nested" xmlUrl="https://www.youtube.com/feeds/videos.xml?channel_id=${CH_GAMMA}">
          <outline text="Deep" xmlUrl="https://www.youtube.com/feeds/videos.xml?channel_id=${CH_DELTA}"/>
        </outline>
      </outline>
    </body></opml>`;
    const parsed = parseSubscriptionsOpml(xml);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.subscriptions.map((s) => s.channelId).sort()).toEqual([CH_GAMMA, CH_DELTA].sort());
    expect(parsed.skipped).toBe(1); // folder outline has no channel url
  });

  it("counts duplicates and malformed outlines without throwing", () => {
    const xml = `<opml version="2.0"><body>
      <outline text="One" xmlUrl="https://www.youtube.com/feeds/videos.xml?channel_id=${CH_ALPHA}"/>
      <outline text="One again" xmlUrl="https://www.youtube.com/channel/${CH_ALPHA}"/>
      <outline text="Broken" xmlUrl="https://example.com/not-a-channel"/>
      <outline text="Missing url"/>
      <outline
    </body></opml>`;
    const parsed = parseSubscriptionsOpml(xml);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.subscriptions).toHaveLength(1);
    expect(parsed.duplicates).toBe(1);
    expect(parsed.skipped).toBe(3);
  });

  it("ignores unknown attributes and rejects __proto__ pollution", () => {
    const xml = `<opml version="2.0"><body>
      <outline __proto__="polluted" constructor="x" text="A &amp; B" xmlUrl="https://www.youtube.com/feeds/videos.xml?channel_id=${CH_ALPHA}"/>
    </body></opml>`;
    const parsed = parseSubscriptionsOpml(xml);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.subscriptions[0]?.title).toBe("A & B");
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("rejects DOCTYPE and ENTITY declarations (XXE guard)", () => {
    const xxe = `<?xml version="1.0"?>
<!DOCTYPE opml [<!ENTITY xxe SYSTEM "file:///etc/passwd">]>
<opml version="2.0"><body><outline text="&xxe;" xmlUrl="https://www.youtube.com/feeds/videos.xml?channel_id=${CH_ALPHA}"/></body></opml>`;
    const doctype = parseSubscriptionsOpml(xxe);
    expect(doctype.ok).toBe(false);
    if (!doctype.ok) expect(doctype.error.toLowerCase()).toContain("doctype");

    const lowerCase = parseSubscriptionsOpml(`<!doctype opml><opml/>`);
    expect(lowerCase.ok).toBe(false);

    const entity = parseSubscriptionsOpml(`<opml><!ENTITY x "y"><outline/></opml>`);
    expect(entity.ok).toBe(false);
  });

  it("rejects oversized, empty and non-OPML input", () => {
    const big = "a".repeat(MAX_SUBSCRIPTIONS_IMPORT_BYTES + 1);
    const bigRes = parseSubscriptionsOpml(big);
    expect(bigRes.ok).toBe(false);
    if (!bigRes.ok) expect(bigRes.error).toContain("maximum size");

    // Multi-byte input can exceed byte cap while under char cap.
    const multibyte = "é".repeat(Math.ceil(MAX_SUBSCRIPTIONS_IMPORT_BYTES / 2) + 16);
    const mbRes = parseSubscriptionsOpml(multibyte);
    expect(mbRes.ok).toBe(false);

    expect(parseSubscriptionsOpml("").ok).toBe(false);
    expect(parseSubscriptionsOpml("not xml at all").ok).toBe(false);
    expect(parseSubscriptionsOpml("<html><body><outline/></body></html>").ok).toBe(true);
  });

  it("handles BOM, empty OPML and truncation cap", () => {
    const withBom = `\ufeff<opml version="2.0"><body><outline text="A" xmlUrl="https://www.youtube.com/feeds/videos.xml?channel_id=${CH_ALPHA}"/></body></opml>`;
    const parsedBom = parseSubscriptionsOpml(withBom);
    expect(parsedBom.ok).toBe(true);
    if (parsedBom.ok) expect(parsedBom.subscriptions).toHaveLength(1);

    const empty = parseSubscriptionsOpml(`<opml version="2.0"><head/><body/></opml>`);
    expect(empty.ok).toBe(true);
    if (empty.ok) {
      expect(empty.subscriptions).toEqual([]);
      expect(empty.skipped).toBe(0);
    }
  });

  it("never throws on non-string input", () => {
    expect(parseSubscriptionsOpml(null as unknown as string).ok).toBe(false);
    expect(parseSubscriptionsOpml(undefined as unknown as string).ok).toBe(false);
    expect(parseSubscriptionsOpml(42 as unknown as string).ok).toBe(false);
  });
});

describe("Preet JSON export/import", () => {
  it("exports deterministic envelope with schema and canonical urls", () => {
    const json = exportSubscriptionsJson(
      [
        entry({ channelId: CH_BETA, title: "Beta", addedAtMs: 123 }),
        entry({ channelId: CH_ALPHA, title: "Alpha", url: "https://www.youtube.com/channel/x?sig=SECRET" }),
      ],
      1_700_000_000_000,
    );
    const payload = JSON.parse(json) as {
      schema: string;
      version: number;
      exportedAtMs: number;
      subscriptions: Array<Record<string, unknown>>;
    };
    expect(payload.schema).toBe(SUBSCRIPTIONS_EXPORT_SCHEMA);
    expect(SUBSCRIPTIONS_EXPORT_SCHEMA).toBe("preet.subscriptions.v1");
    expect(payload.version).toBe(SUBSCRIPTIONS_EXPORT_VERSION);
    expect(SUBSCRIPTIONS_EXPORT_VERSION).toBe(1);
    expect(payload.exportedAtMs).toBe(1_700_000_000_000);
    expect(payload.subscriptions.map((s) => s.channelId)).toEqual([CH_ALPHA, CH_BETA]);
    expect(json).not.toContain("SECRET");
    expect(json).not.toContain("sig=");
    expect(payload.subscriptions[0]?.url).toBe(`https://www.youtube.com/channel/${CH_ALPHA}`);
    expect(payload.subscriptions[1]?.addedAtMs).toBe(123);
  });

  it("round-trips Preet JSON", () => {
    const subs = [
      entry({ channelId: CH_ALPHA, title: `Alpha "Quoted" & <Tagged>` }),
      entry({ channelId: CH_BETA, title: "Beta" }),
    ];
    const json = exportSubscriptionsJson(subs, 0);
    const parsed = parseSubscriptionsJson(json);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.format).toBe("preet_json");
    expect(parsed.subscriptions.map((s) => s.channelId)).toEqual([CH_ALPHA, CH_BETA]);
    expect(parsed.subscriptions.map((s) => s.title)).toEqual(subs.map((s) => s.title));
    expect(parsed.subscriptions[0]?.source).toBe("preet_json");
    expect(parsed.skipped).toBe(0);
    expect(parsed.duplicates).toBe(0);
  });
});

describe("NewPipe JSON export/import", () => {
  it("exports NewPipe backup shape", () => {
    const json = exportNewPipeSubscriptionsJson(
      [entry({ channelId: CH_ALPHA, title: "Alpha" })],
      "0.27.2",
    );
    const payload = JSON.parse(json) as {
      app_version: string;
      app_version_int: number;
      subscriptions: Array<{ service_id: number; url: string; name: string }>;
    };
    expect(payload.app_version).toBe("0.27.2");
    expect(payload.app_version_int).toBe(2702);
    expect(payload.subscriptions).toEqual([
      {
        service_id: 0,
        url: `https://www.youtube.com/channel/${CH_ALPHA}`,
        name: "Alpha",
      },
    ]);
  });

  it("round-trips NewPipe JSON and skips non-YouTube services", () => {
    const json = exportNewPipeSubscriptionsJson([
      entry({ channelId: CH_ALPHA, title: "Alpha" }),
      entry({ channelId: CH_BETA, title: "Beta" }),
    ]);
    const parsed = parseSubscriptionsJson(json);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.format).toBe("newpipe_json");
    expect(parsed.subscriptions.map((s) => s.channelId)).toEqual([CH_ALPHA, CH_BETA]);
    expect(parsed.subscriptions[0]?.source).toBe("newpipe_json");

    const withOtherService = JSON.stringify({
      app_version: "0.27.0",
      app_version_int: 2700,
      subscriptions: [
        { service_id: 0, url: `https://www.youtube.com/channel/${CH_GAMMA}`, name: "Gamma" },
        { service_id: 1, url: "https://soundcloud.com/artist", name: "SoundCloud" },
        { service_id: "0", url: `https://www.youtube.com/channel/${CH_DELTA}`, name: "String Service" },
      ],
    });
    const parsedTwo = parseSubscriptionsJson(withOtherService);
    expect(parsedTwo.ok).toBe(true);
    if (!parsedTwo.ok) return;
    expect(parsedTwo.subscriptions).toHaveLength(1);
    expect(parsedTwo.subscriptions[0]?.channelId).toBe(CH_GAMMA);
    expect(parsedTwo.skipped).toBe(2);
  });

  it("handles empty NewPipe backup", () => {
    const parsed = parseSubscriptionsJson(
      JSON.stringify({ app_version: "0.27.0", app_version_int: 2700, subscriptions: [] }),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.format).toBe("newpipe_json");
    expect(parsed.subscriptions).toEqual([]);
  });
});

describe("YouTube Takeout JSON import", () => {
  const takeout = [
    { snippet: { resourceId: { channelId: CH_ALPHA }, title: "Alpha" } },
    { snippet: { resourceId: { channelId: CH_BETA }, title: "Beta & Co" } },
  ];

  it("parses a top-level Takeout array", () => {
    const parsed = parseSubscriptionsJson(JSON.stringify(takeout));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.format).toBe("takeout_json");
    expect(parsed.subscriptions.map((s) => s.channelId)).toEqual([CH_ALPHA, CH_BETA]);
    expect(parsed.subscriptions.map((s) => s.title)).toEqual(["Alpha", "Beta & Co"]);
    expect(parsed.subscriptions[0]?.source).toBe("takeout_json");
  });

  it("parses Takeout wrapped in { subscriptions: [...] }", () => {
    const parsed = parseSubscriptionsJson(JSON.stringify({ subscriptions: takeout }));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.format).toBe("takeout_json");
    expect(parsed.subscriptions).toHaveLength(2);
  });

  it("counts duplicates and skips malformed Takeout entries", () => {
    const parsed = parseSubscriptionsJson(
      JSON.stringify([
        { snippet: { resourceId: { channelId: CH_ALPHA }, title: "Alpha" } },
        { snippet: { resourceId: { channelId: CH_ALPHA }, title: "Alpha Dup" } },
        { snippet: { resourceId: {}, title: "Missing id" } },
        { snippet: {} },
        { notSnippet: true },
        { snippet: { resourceId: { channelId: "bad id" }, title: "Bad id" } },
      ]),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.subscriptions).toHaveLength(1);
    expect(parsed.duplicates).toBe(1);
    expect(parsed.skipped).toBe(4);
  });

  it("uses channelId as title fallback when Takeout title is missing", () => {
    const parsed = parseSubscriptionsJson(
      JSON.stringify([{ snippet: { resourceId: { channelId: CH_GAMMA } } }]),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.subscriptions[0]?.title).toBe(CH_GAMMA);
  });

  it("handles empty array", () => {
    const parsed = parseSubscriptionsJson("[]");
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.subscriptions).toEqual([]);
    expect(parsed.truncated).toBe(false);
  });
});

describe("parseSubscriptionsJson safety", () => {
  it("handles UTF-8 BOM", () => {
    const json = `\ufeff${exportSubscriptionsJson([entry({ channelId: CH_ALPHA, title: "Alpha" })], 0)}`;
    const parsed = parseSubscriptionsJson(json);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.subscriptions).toHaveLength(1);
  });

  it("rejects invalid, empty, oversized and unknown payloads", () => {
    expect(parseSubscriptionsJson("").ok).toBe(false);
    expect(parseSubscriptionsJson("   ").ok).toBe(false);
    expect(parseSubscriptionsJson("{not json").ok).toBe(false);
    expect(parseSubscriptionsJson("null").ok).toBe(false);
    expect(parseSubscriptionsJson("42").ok).toBe(false);
    expect(parseSubscriptionsJson('"string"').ok).toBe(false);
    expect(parseSubscriptionsJson('{"foo": 1}').ok).toBe(false);
    expect(parseSubscriptionsJson('{"subscriptions": "nope"}').ok).toBe(false);

    const big = `{"subscriptions":[${" ".repeat(MAX_SUBSCRIPTIONS_IMPORT_BYTES)}]}`;
    const bigRes = parseSubscriptionsJson(big);
    expect(bigRes.ok).toBe(false);
    if (!bigRes.ok) expect(bigRes.error).toContain("maximum size");
  });

  it("is prototype-pollution safe", () => {
    const payload = JSON.stringify({
      ["__proto__"]: { polluted: true },
      constructor: { prototype: { polluted2: true } },
      subscriptions: [
        {
          ["__proto__"]: { evil: true },
          channelId: CH_ALPHA,
          title: "Safe",
        },
      ],
    });
    const parsed = parseSubscriptionsJson(payload);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.subscriptions[0]?.channelId).toBe(CH_ALPHA);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(({} as Record<string, unknown>).polluted2).toBeUndefined();
    expect(({} as Record<string, unknown>).evil).toBeUndefined();
  });

  it("never throws on non-string input", () => {
    expect(parseSubscriptionsJson(null as unknown as string).ok).toBe(false);
    expect(parseSubscriptionsJson({} as unknown as string).ok).toBe(false);
    expect(parseSubscriptionsJson([] as unknown as string).ok).toBe(false);
  });
});

describe("importSubscriptionsAuto", () => {
  it("detects OPML/XML", () => {
    const xml = exportSubscriptionsOpml([entry({ channelId: CH_ALPHA, title: "Alpha" })], {
      exportedAtMs: 0,
    });
    const parsed = importSubscriptionsAuto(xml);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.format).toBe("opml");

    const bomXml = `\ufeff  ${xml}`;
    const parsedBom = importSubscriptionsAuto(bomXml);
    expect(parsedBom.ok).toBe(true);
    if (parsedBom.ok) expect(parsedBom.subscriptions).toHaveLength(1);
  });

  it("detects JSON formats", () => {
    const preetJson = exportSubscriptionsJson([entry({ channelId: CH_ALPHA, title: "Alpha" })], 0);
    const preet = importSubscriptionsAuto(`\ufeff${preetJson}`);
    expect(preet.ok).toBe(true);
    if (preet.ok) expect(preet.format).toBe("preet_json");

    const newpipe = importSubscriptionsAuto(
      exportNewPipeSubscriptionsJson([entry({ channelId: CH_BETA, title: "Beta" })]),
    );
    expect(newpipe.ok).toBe(true);
    if (newpipe.ok) expect(newpipe.format).toBe("newpipe_json");

    const takeout = importSubscriptionsAuto(
      JSON.stringify([{ snippet: { resourceId: { channelId: CH_GAMMA }, title: "Gamma" } }]),
    );
    expect(takeout.ok).toBe(true);
    if (takeout.ok) expect(takeout.format).toBe("takeout_json");
  });

  it("rejects empty, oversized and unsupported input", () => {
    expect(importSubscriptionsAuto("").ok).toBe(false);
    expect(importSubscriptionsAuto("   \n ").ok).toBe(false);
    expect(importSubscriptionsAuto("just some text").ok).toBe(false);
    expect(importSubscriptionsAuto("a".repeat(MAX_SUBSCRIPTIONS_IMPORT_BYTES + 1)).ok).toBe(false);
    expect(importSubscriptionsAuto(null as unknown as string).ok).toBe(false);
  });

  it("truncates large but valid imports beyond count cap", () => {
    const entries = Array.from({ length: MAX_SUBSCRIPTIONS_COUNT + 5 }, (_, i) =>
      entry({
        channelId: `UC${String(i).padStart(22, "0")}`,
        title: `Channel ${String(i).padStart(4, "0")}`,
      }),
    );
    const xml = exportSubscriptionsOpml(entries, { exportedAtMs: 0 });
    // Export itself caps at MAX_SUBSCRIPTIONS_COUNT.
    expect(xml.match(/<outline /g)?.length).toBe(MAX_SUBSCRIPTIONS_COUNT);
    const parsed = parseSubscriptionsOpml(xml);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.subscriptions).toHaveLength(MAX_SUBSCRIPTIONS_COUNT);
  });
});

describe("adversarial OPML & Takeout edge cases", () => {
  it("handles malformed/unclosed XML tags and dangling quotes without throwing", () => {
    const truncated = `<opml version="2.0"><body>
      <outline text="Valid" xmlUrl="https://www.youtube.com/feeds/videos.xml?channel_id=${CH_ALPHA}"/>
      <outline text="Unclosed quote xmlUrl="https://www.youtube.com/feeds/videos.xml?channel_id=${CH_BETA}
      <outline text="Cut off`;
    const parsed = parseSubscriptionsOpml(truncated);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.subscriptions.map((s) => s.channelId)).toEqual([CH_ALPHA]);
    expect(parsed.skipped).toBeGreaterThanOrEqual(1);

    const garbage = `<opml><body><outline====/><outline /><outline text="not-a-channel"/></body></opml>`;
    const parsedGarbage = parseSubscriptionsOpml(garbage);
    expect(parsedGarbage.ok).toBe(true);
    if (!parsedGarbage.ok) return;
    expect(parsedGarbage.subscriptions).toEqual([]);
    expect(parsedGarbage.skipped).toBeGreaterThanOrEqual(2);
  });

  it("survives double-escaped and mixed XML entity escaping without double-decoding", () => {
    const opml = `<opml version="2.0"><body>
      <outline text="&amp;lt;script&amp;gt; &amp;amp; &#x2764; &#65;" xmlUrl="https://www.youtube.com/feeds/videos.xml?channel_id=${CH_ALPHA}"/>
      <outline text="&lt;img src=x onerror=alert(1)&gt;" htmlUrl="https://www.youtube.com/channel/${CH_BETA}"/>
    </body></opml>`;
    const parsed = parseSubscriptionsOpml(opml);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const byId = new Map(parsed.subscriptions.map((s) => [s.channelId, s.title]));
    expect(byId.get(CH_ALPHA)).toBe("&lt;script&gt; &amp; \u2764 A");
    expect(byId.get(CH_BETA)).toBe("<img src=x onerror=alert(1)>");

    const reexported = exportSubscriptionsOpml(parsed.subscriptions, { exportedAtMs: 0 });
    expect(reexported).not.toContain("<img");
    expect(reexported).toContain("&lt;img src=x onerror=alert(1)&gt;");
  });

  it("deduplicates case-variant duplicate channel IDs and preserves richer title", () => {
    const lowerId = CH_ALPHA.toLowerCase();
    const opml = `<opml version="2.0"><body>
      <outline text="" xmlUrl="https://www.youtube.com/feeds/videos.xml?channel_id=${CH_ALPHA}"/>
      <outline text="Alpha Rich Title" xmlUrl="https://www.youtube.com/feeds/videos.xml?channel_id=${CH_ALPHA}"/>
      <outline text="Duplicate Variant" xmlUrl="https://www.youtube.com/channel/${lowerId}"/>
    </body></opml>`;
    const parsed = parseSubscriptionsOpml(opml);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.subscriptions).toHaveLength(1);
    expect(parsed.duplicates).toBeGreaterThanOrEqual(1);
    expect(parsed.subscriptions[0]?.title).toBe("Alpha Rich Title");
  });

  it("handles empty or whitespace-only titles by falling back to channelId", () => {
    const opml = `<opml version="2.0"><body>
      <outline text="   \t\n  " title="" xmlUrl="https://www.youtube.com/feeds/videos.xml?channel_id=${CH_ALPHA}"/>
      <outline xmlUrl="https://www.youtube.com/feeds/videos.xml?channel_id=${CH_BETA}"/>
    </body></opml>`;
    const parsed = parseSubscriptionsOpml(opml);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.subscriptions.map((s) => ({ id: s.channelId, title: s.title }))).toEqual([
      { id: CH_ALPHA, title: CH_ALPHA },
      { id: CH_BETA, title: CH_BETA },
    ]);
  });

  it("truncates huge Takeout JSON exports beyond MAX_SUBSCRIPTIONS_COUNT without throwing", () => {
    const total = MAX_SUBSCRIPTIONS_COUNT + 25;
    const hugeTakeout = Array.from({ length: total }, (_, i) => ({
      snippet: {
        resourceId: { channelId: `UC${String(i).padStart(22, "0")}` },
        title: i % 10 === 0 ? "" : `Takeout Channel ${i}`,
      },
    }));
    const payload = JSON.stringify(hugeTakeout);
    expect(payload.length).toBeLessThan(MAX_SUBSCRIPTIONS_IMPORT_BYTES);
    const parsed = importSubscriptionsAuto(payload);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.format).toBe("takeout_json");
    expect(parsed.subscriptions).toHaveLength(MAX_SUBSCRIPTIONS_COUNT);
    expect(parsed.truncated).toBe(true);
    expect(parsed.skipped).toBe(0);
  });

  it("rejects Takeout JSON payload exceeding MAX_SUBSCRIPTIONS_IMPORT_BYTES", () => {
    const oversized = JSON.stringify([
      {
        snippet: {
          resourceId: { channelId: CH_ALPHA },
          title: "x".repeat(MAX_SUBSCRIPTIONS_IMPORT_BYTES + 100),
        },
      },
    ]);
    const parsed = parseSubscriptionsJson(oversized);
    expect(parsed.ok).toBe(false);
  });
});
