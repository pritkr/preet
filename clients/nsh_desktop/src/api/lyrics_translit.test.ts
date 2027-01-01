import { describe, expect, it } from "bun:test";
import type { LyricLine } from "../model/v1_contracts";
import {
  alignTranslationsByTimestamp,
  containsDevanagari,
  enrichLyricLines,
  getSecondaryLineText,
  transliterateDevanagariLine,
  transliterateDevanagariWord,
  type EnrichedLyricLine,
  type TimedTranslationEntry,
} from "./lyrics_translit";

const line = (startMs: number, endMs: number, words: string[]): LyricLine => ({
  startMs,
  endMs,
  words,
});

describe("containsDevanagari", () => {
  it("detects Devanagari and rejects everything else", () => {
    expect(containsDevanagari("प्रेम")).toBe(true);
    expect(containsDevanagari("मेरा heart beats")).toBe(true);
    expect(containsDevanagari("राम।")).toBe(true);
    expect(containsDevanagari("prem")).toBe(false);
    expect(containsDevanagari("Hello, world!")).toBe(false);
    expect(containsDevanagari("🎵🎶")).toBe(false);
    expect(containsDevanagari("")).toBe(false);
    expect(containsDevanagari(null)).toBe(false);
    expect(containsDevanagari(undefined)).toBe(false);
  });
});

describe("transliterateDevanagariWord", () => {
  it("romanizes common Hindi words with conjuncts, nukta and schwa deletion", () => {
    const cases: Array<[string, string]> = [
      ["प्रेम", "prem"],
      ["दिल", "dil"],
      ["ज़िन्दगी", "zindagee"],
      ["संगीत", "sangeet"],
      ["नमस्ते", "namaste"],
      ["प्यार", "pyaar"],
      ["क्षमा", "kshamaa"],
      ["कमल", "kamal"],
      ["मन", "man"],
      ["राम", "raam"],
      ["संपर्क", "sampark"],
    ];
    for (const [input, expected] of cases) {
      expect(transliterateDevanagariWord(input)).toBe(expected);
    }
  });

  it("romanizes multi-consonant conjunct clusters", () => {
    const cases: Array<[string, string]> = [
      ["ज्ञान", "jnyaan"],
      ["त्रिशूल", "trishool"],
      ["श्री", "shree"],
      ["क्या", "kyaa"],
      ["क्षेत्र", "kshetr"],
      ["संस्कृत", "sanskrit"],
      ["विद्या", "vidyaa"],
    ];
    for (const [input, expected] of cases) {
      expect(transliterateDevanagariWord(input)).toBe(expected);
    }
  });

  it("handles nukta consonants in precomposed and combining forms", () => {
    expect(transliterateDevanagariWord("क़")).toBe("qa");
    expect(transliterateDevanagariWord("क\u093C")).toBe("qa");
    expect(transliterateDevanagariWord("ज़िन्दगी")).toBe("zindagee");
    expect(transliterateDevanagariWord("ज\u093Cिन्दगी")).toBe("zindagee");
    expect(transliterateDevanagariWord("फ़र्ज़")).toBe("farz");
    expect(transliterateDevanagariWord("ख़ुद")).toBe("khud");
    expect(transliterateDevanagariWord("ग़लत")).toBe("ghalat");
  });

  it("maps anusvara by following consonant and other marks", () => {
    expect(transliterateDevanagariWord("संपर्क")).toBe("sampark");
    expect(transliterateDevanagariWord("कंपन")).toBe("kampan");
    expect(transliterateDevanagariWord("संगीत")).toBe("sangeet");
    expect(transliterateDevanagariWord("हूँ")).toBe("hoon");
    expect(transliterateDevanagariWord("अः")).toBe("ah");
    expect(transliterateDevanagariWord("ऽ")).toBe("'");
    expect(transliterateDevanagariWord("राम।")).toBe("raam.");
    expect(transliterateDevanagariWord("राम॥")).toBe("raam..");
    expect(transliterateDevanagariWord("१२३")).toBe("123");
  });

  it("keeps single-consonant inherent vowel and independent vowels", () => {
    expect(transliterateDevanagariWord("क")).toBe("ka");
    expect(transliterateDevanagariWord("अ")).toBe("a");
    expect(transliterateDevanagariWord("आ")).toBe("aa");
    expect(transliterateDevanagariWord("ऊ")).toBe("oo");
    expect(transliterateDevanagariWord("ऋ")).toBe("ri");
    expect(transliterateDevanagariWord("औ")).toBe("au");
    expect(transliterateDevanagariWord("ए")).toBe("e");
    expect(transliterateDevanagariWord("ऐ")).toBe("ai");
  });

  it("leaves Latin, emoji and punctuation untouched", () => {
    expect(transliterateDevanagariWord("hello")).toBe("hello");
    expect(transliterateDevanagariWord("Hello, world!")).toBe("Hello, world!");
    expect(transliterateDevanagariWord("🎵🎶")).toBe("🎵🎶");
    expect(transliterateDevanagariWord("")).toBe("");
    expect(transliterateDevanagariWord("राम!")).toBe("raam!");
  });
});

describe("transliterateDevanagariLine", () => {
  it("transliterates whole words and preserves Latin words and punctuation", () => {
    expect(transliterateDevanagariLine("मेरा heart beats")).toBe("meraa heart beats");
    expect(transliterateDevanagariLine("  प्रेम   दिल  ")).toBe("prem dil");
    expect(transliterateDevanagariLine("नमस्ते, दोस्त!")).toBe("namaste, dost!");
    expect(transliterateDevanagariLine("🎵 राम 🎵")).toBe("🎵 raam 🎵");
  });

  it("returns empty string for blank or non-string input", () => {
    expect(transliterateDevanagariLine("")).toBe("");
    expect(transliterateDevanagariLine("   ")).toBe("");
    expect(transliterateDevanagariLine(null)).toBe("");
    expect(transliterateDevanagariLine(undefined)).toBe("");
  });
});

describe("alignTranslationsByTimestamp", () => {
  const lines = [line(1000, 2000, ["a"]), line(5000, 6000, ["b"]), line(10000, 11000, ["c"])];

  it("matches nearest translation within tolerance", () => {
    const translations: TimedTranslationEntry[] = [
      { startMs: 1150, text: "one" },
      { startMs: 5200, text: "two" },
      { startMs: 7000, text: "far" },
    ];
    expect(alignTranslationsByTimestamp(lines, translations)).toEqual(["one", "two", undefined]);
  });

  it("honors the tolerance boundary exactly", () => {
    const boundary: TimedTranslationEntry[] = [{ startMs: 2500, text: "edge" }];
    const oneLine = [line(1000, 2000, ["x"])];
    expect(alignTranslationsByTimestamp(oneLine, boundary)).toEqual(["edge"]);
    expect(alignTranslationsByTimestamp(oneLine, boundary, 1500)).toEqual(["edge"]);
    expect(alignTranslationsByTimestamp(oneLine, boundary, 1499)).toEqual([undefined]);
    expect(alignTranslationsByTimestamp(oneLine, [{ startMs: 2501, text: "edge" }])).toEqual([
      undefined,
    ]);
  });

  it("ignores malformed and non-finite entries without throwing", () => {
    const malformed = [
      null,
      undefined,
      { startMs: Number.NaN, text: "nan" },
      { startMs: Number.POSITIVE_INFINITY, text: "inf" },
      { startMs: 1000, text: 42 },
      { startMs: "1000", text: "string-start" },
      { startMs: 1050, text: "valid" },
    ] as unknown as TimedTranslationEntry[];
    expect(alignTranslationsByTimestamp([line(1000, 2000, ["x"])], malformed)).toEqual(["valid"]);
    expect(alignTranslationsByTimestamp([line(1000, 2000, ["x"])], [{ startMs: Number.NaN, text: "x" }])).toEqual([undefined]);
  });

  it("handles empty and nullish input", () => {
    expect(alignTranslationsByTimestamp([], [])).toEqual([]);
    expect(alignTranslationsByTimestamp(null, [])).toEqual([]);
    expect(alignTranslationsByTimestamp(undefined, undefined)).toEqual([]);
    expect(alignTranslationsByTimestamp([line(0, 100, ["a"])], [])).toEqual([undefined]);
    expect(alignTranslationsByTimestamp([line(0, 100, ["a"])], null)).toEqual([undefined]);
  });

  it("falls back to default tolerance for invalid tolerance values", () => {
    const oneLine = [line(1000, 2000, ["x"])];
    const entry: TimedTranslationEntry[] = [{ startMs: 2500, text: "edge" }];
    expect(alignTranslationsByTimestamp(oneLine, entry, Number.NaN)).toEqual(["edge"]);
    expect(alignTranslationsByTimestamp(oneLine, entry, -5)).toEqual(["edge"]);
  });
});

describe("enrichLyricLines", () => {
  it("adds romanizedText only for Devanagari lines and preserves words verbatim", () => {
    const input: LyricLine[] = [
      line(0, 1000, ["मेरा", "heart", "beats"]),
      line(1000, 2000, ["Hello", "world"]),
    ];
    const snapshot = JSON.parse(JSON.stringify(input)) as LyricLine[];
    const enriched = enrichLyricLines(input);

    expect(input).toEqual(snapshot);
    expect(enriched).toHaveLength(2);
    expect(enriched[0]?.startMs).toBe(0);
    expect(enriched[0]?.endMs).toBe(1000);
    expect(enriched[0]?.words).toEqual(["मेरा", "heart", "beats"]);
    expect(enriched[0]?.words).not.toBe(input[0]?.words);
    expect(enriched[0]?.romanizedText).toBe("meraa heart beats");
    expect(enriched[1]?.romanizedText).toBeUndefined();
    expect("romanizedText" in (enriched[1] ?? {})).toBe(false);
    expect("translatedText" in (enriched[0] ?? {})).toBe(false);
  });

  it("attaches trimmed translations and omits empty ones", () => {
    const input = [line(0, 1000, ["प्रेम"]), line(1000, 2000, ["दिल"]), line(2000, 3000, ["राम"])];
    const translated = ["  love  ", "   ", null];
    const enriched = enrichLyricLines(input, translated);
    expect(enriched[0]?.translatedText).toBe("love");
    expect(enriched[0]?.romanizedText).toBe("prem");
    expect(enriched[1]?.translatedText).toBeUndefined();
    expect("translatedText" in (enriched[1] ?? {})).toBe(false);
    expect(enriched[2]?.translatedText).toBeUndefined();
  });

  it("never emits lit_chars", () => {
    const enriched = enrichLyricLines([line(0, 1000, ["प्रेम", "दिल"])], ["love heart"]);
    const first = enriched[0] as EnrichedLyricLine | undefined;
    expect(first).toBeDefined();
    expect("lit_chars" in (first ?? {})).toBe(false);
    expect((first as unknown as Record<string, unknown>)["lit_chars"]).toBeUndefined();
  });

  it("handles empty and nullish input", () => {
    expect(enrichLyricLines(null)).toEqual([]);
    expect(enrichLyricLines(undefined)).toEqual([]);
    expect(enrichLyricLines([])).toEqual([]);
  });
});

describe("getSecondaryLineText", () => {
  const full: EnrichedLyricLine = {
    startMs: 0,
    endMs: 1000,
    words: ["प्रेम"],
    romanizedText: "prem",
    translatedText: "love",
  };

  it("returns null when mode is off or line is missing", () => {
    expect(getSecondaryLineText(full, "off")).toBeNull();
    expect(getSecondaryLineText(null, "transliterate")).toBeNull();
    expect(getSecondaryLineText(undefined, "translate")).toBeNull();
  });

  it("returns transliteration or translation depending on mode", () => {
    expect(getSecondaryLineText(full, "transliterate")).toBe("prem");
    expect(getSecondaryLineText(full, "translate")).toBe("love");
  });

  it("falls back to computing transliteration from Devanagari words", () => {
    const noRoman: EnrichedLyricLine = {
      startMs: 0,
      endMs: 1000,
      words: ["नमस्ते", "दोस्त"],
    };
    expect(getSecondaryLineText(noRoman, "transliterate")).toBe("namaste dost");
    const latin: EnrichedLyricLine = { startMs: 0, endMs: 1000, words: ["hello", "world"] };
    expect(getSecondaryLineText(latin, "transliterate")).toBeNull();
  });

  it("returns null for empty or whitespace target text", () => {
    const blank: EnrichedLyricLine = {
      startMs: 0,
      endMs: 1000,
      words: ["hello"],
      romanizedText: "   ",
      translatedText: "  ",
    };
    expect(getSecondaryLineText(blank, "transliterate")).toBeNull();
    expect(getSecondaryLineText(blank, "translate")).toBeNull();
    expect(getSecondaryLineText(full, "translate")).toBe("love");
  });
});

describe("Devanagari conjunct shaping safety", () => {
  it("romanizes common two- and three-consonant virama clusters as whole units", () => {
    const cases: Array<[string, string]> = [
      ["कृष्ण", "krishn"],
      ["क्षत्रिय", "kshatriy"],
      ["प्रज्ञा", "prajnyaa"],
      ["विश्व", "vishv"],
      ["विद्यालय", "vidyaalay"],
      ["स्नेह", "sneh"],
      ["स्मृति", "smriti"],
      ["स्त्री", "stree"],
      ["त्रिनेत्र", "trinetr"],
      ["पुनर्जन्म", "punarjanm"],
      ["उज्ज्वल", "ujjval"],
      ["स्वप्न", "svapn"],
      ["संकल्प", "sankalp"],
      ["लक्ष्मी", "lakshmee"],
      ["ब्रह्म", "brahm"],
      ["श्रेय", "shrey"],
      ["श्रेष्ठ", "shreshth"],
      ["ज्येष्ठ", "jyeshth"],
      ["कनिष्ठ", "kanishth"],
      ["वृद्ध", "vriddh"],
    ];
    for (const [input, expected] of cases) {
      expect(transliterateDevanagariWord(input)).toBe(expected);
    }
  });

  it("handles jña, kṣa, tra and sha conjunct families consistently", () => {
    const cases: Array<[string, string]> = [
      ["ज्ञानी", "jnyaanee"],
      ["अज्ञात", "ajnyaat"],
      ["विज्ञान", "vijnyaan"],
      ["यज्ञ", "yajny"],
      ["क्षमा", "kshamaa"],
      ["रक्षा", "rakshaa"],
      ["दक्षिण", "dakshin"],
      ["तक्षशिला", "takshashilaa"],
      ["धृतराष्ट्र", "dhritaraashtr"],
      ["राष्ट्र", "raashtr"],
      ["भ्रष्ट", "bhrasht"],
      ["मित्र", "mitr"],
      ["पत्र", "patr"],
      ["वस्त्र", "vastr"],
      ["शस्त्र", "shastr"],
      ["अस्त्र", "astr"],
      ["सत्य", "saty"],
      ["चित्र", "chitr"],
      ["तंत्र", "tantr"],
      ["मंत्र", "mantr"],
      ["यंत्र", "yantr"],
    ];
    for (const [input, expected] of cases) {
      expect(transliterateDevanagariWord(input)).toBe(expected);
    }
  });

  it("keeps virama-only syllables vocalization-free and never emits virama marks", () => {
    const cases: Array<[string, string]> = [
      ["क्", "k"],
      ["कृ", "kri"],
      ["तृप्ति", "tripti"],
      ["पृथ्वी", "prithvee"],
      ["दृष्टि", "drishti"],
      ["सृष्टि", "srishti"],
      ["वृक्ष", "vriksh"],
      ["कृत", "krit"],
      ["स्मित", "smit"],
      ["मृत्यु", "mrityu"],
      ["हृदय", "hriday"],
    ];
    for (const [input, expected] of cases) {
      const out = transliterateDevanagariWord(input);
      expect(out).toBe(expected);
      expect(out.includes("\u094D")).toBe(false);
      expect(containsDevanagari(out)).toBe(false);
    }
  });

  it("maps every virama conjunct inside a line without splitting the word", () => {
    const input = "कृष्ण का क्षत्रिय विज्ञान";
    const expected = "krishn kaa kshatriy vijnyaan";
    expect(transliterateDevanagariLine(input)).toBe(expected);
    const words = input.split(/\s+/);
    expect(words.map((word) => transliterateDevanagariWord(word)).join(" ")).toBe(expected);
  });
});

describe("chandrabindu, anusvara and nasal marks", () => {
  it("romanizes chandrabindu words without leaking combining marks", () => {
    const cases: Array<[string, string]> = [
      ["हँसना", "hansanaa"],
      ["हँसी", "hansee"],
      ["हँस", "hans"],
      ["गाँव", "gaanv"],
      ["आँख", "aankh"],
      ["चाँद", "chaand"],
      ["चाँदनी", "chaandanee"],
      ["आँसू", "aansoo"],
      ["काँपना", "kaanpanaa"],
      ["माँ", "maan"],
      ["साँसें", "saansen"],
    ];
    for (const [input, expected] of cases) {
      const out = transliterateDevanagariWord(input);
      expect(out).toBe(expected);
      expect(out.includes("\u0901")).toBe(false);
      expect(containsDevanagari(out)).toBe(false);
    }
  });

  it("distinguishes nasal vowels and final hūn/yahān-type words", () => {
    const cases: Array<[string, string]> = [
      ["हूँ", "hoon"],
      ["हूं", "hoon"],
      ["नहीं", "naheen"],
      ["कहीं", "kaheen"],
      ["कहाँ", "kahaan"],
      ["यहाँ", "yahaan"],
      ["वहाँ", "vahaan"],
      ["में", "men"],
      ["मैं", "main"],
      ["तुम्हें", "tumhen"],
      ["क्यों", "kyon"],
      ["साँसें", "saansen"],
      ["सांसें", "saansen"],
    ];
    for (const [input, expected] of cases) {
      expect(transliterateDevanagariWord(input)).toBe(expected);
    }
    expect(transliterateDevanagariWord("साँसें")).toBe(transliterateDevanagariWord("सांसें"));
    expect(transliterateDevanagariWord("हँसना")).toBe(transliterateDevanagariWord("हंसना"));
  });

  it("maps anusvara to m before labials and n elsewhere", () => {
    const labial: Array<[string, string]> = [
      ["कंपन", "kampan"],
      ["संपर्क", "sampark"],
      ["कुंभ", "kumbh"],
    ];
    for (const [input, expected] of labial) {
      expect(transliterateDevanagariWord(input)).toBe(expected);
    }
    const nonLabial: Array<[string, string]> = [
      ["संगीत", "sangeet"],
      ["सिंह", "sinh"],
      ["गुंजन", "gunjan"],
      ["पंखा", "pankhaa"],
      ["रंग", "rang"],
      ["संग", "sang"],
      ["रंगीन", "rangeen"],
      ["चंदा", "chandaa"],
      ["बंद", "band"],
      ["कंधा", "kandhaa"],
      ["आनंद", "aanand"],
      ["सुंदर", "sundar"],
      ["अंगूर", "angoor"],
    ];
    for (const [input, expected] of nonLabial) {
      const out = transliterateDevanagariWord(input);
      expect(out).toBe(expected);
      expect(out.includes("\u0902")).toBe(false);
    }
  });

  it("handles visarga and avagraha marks as whole-word signs", () => {
    expect(transliterateDevanagariWord("अः")).toBe("ah");
    expect(transliterateDevanagariWord("कः")).toBe("kah");
    expect(transliterateDevanagariWord("कऽ")).toBe("ka'");
    expect(transliterateDevanagariWord("ऽ")).toBe("'");
  });
});

describe("nukta consonants", () => {
  const NUKTA = "\u093C";
  const pairs: Array<[string, string, string]> = [
    ["क़", "क", "qa"],
    ["ख़", "ख", "kha"],
    ["ग़", "ग", "gha"],
    ["ज़", "ज", "za"],
    ["ड़", "ड", "ra"],
    ["ढ़", "ढ", "rha"],
    ["फ़", "फ", "fa"],
    ["य़", "य", "ya"],
  ];

  it("treats precomposed and combining nukta forms identically", () => {
    for (const [precomposed, base, expected] of pairs) {
      expect(transliterateDevanagariWord(precomposed)).toBe(expected);
      expect(transliterateDevanagariWord(base + NUKTA)).toBe(expected);
      expect(transliterateDevanagariWord(base + NUKTA)).toBe(
        transliterateDevanagariWord(precomposed)
      );
    }
  });

  it("romanizes common nukta words in precomposed form", () => {
    const cases: Array<[string, string]> = [
      ["ज़िन्दगी", "zindagee"],
      ["ज़िंदगी", "zindagee"],
      ["ज़िंदा", "zindaa"],
      ["ज़रूरत", "zaroorat"],
      ["ज़ुबान", "zubaan"],
      ["फ़िरोज़", "firoz"],
      ["ख़ुशी", "khushee"],
      ["ख़्वाब", "khvaab"],
      ["ग़म", "gham"],
      ["ग़रीब", "ghareeb"],
      ["पढ़ना", "parhanaa"],
      ["बढ़ना", "barhanaa"],
      ["साड़ी", "saaree"],
      ["गाड़ी", "gaaree"],
      ["बड़ा", "baraa"],
      ["बुरा", "buraa"],
    ];
    for (const [input, expected] of cases) {
      expect(transliterateDevanagariWord(input)).toBe(expected);
    }
  });

  it("romanizes common nukta words in combining form exactly like precomposed", () => {
    const cases: Array<[string, string]> = [
      ["ज़िन्दगी", "zindagee"],
      ["ज़िंदगी", "zindagee"],
      ["फ़र्ज़", "farz"],
      ["ख़ुद", "khud"],
      ["ग़लत", "ghalat"],
      ["पढ़ना", "parhanaa"],
      ["लड़का", "larakaa"],
      ["लड़की", "larakee"],
      ["सड़क", "sarak"],
      ["कढ़ी", "karhee"],
      ["पकड़", "pakar"],
      ["दृढ़", "drirh"],
    ];
    for (const [input, expected] of cases) {
      const decomposed = input.normalize("NFD");
      expect(transliterateDevanagariWord(decomposed)).toBe(expected);
      const out = transliterateDevanagariWord(input);
      expect(out).toBe(expected);
      expect(out.includes(NUKTA)).toBe(false);
      expect(containsDevanagari(out)).toBe(false);
    }
  });

  it("handles a stray leading nukta-containing word without mixing scripts", () => {
    const out = transliterateDevanagariWord("ड़र");
    expect(out).toBe("rar");
    expect(containsDevanagari(out)).toBe(false);
  });
});

describe("matra coverage and vowel signs", () => {
  it("maps every common vowel sign attached to a consonant", () => {
    const cases: Array<[string, string]> = [
      ["का", "kaa"],
      ["कि", "ki"],
      ["की", "kee"],
      ["कु", "ku"],
      ["कू", "koo"],
      ["कृ", "kri"],
      ["कॄ", "krii"],
      ["के", "ke"],
      ["कॅ", "ke"],
      ["कै", "kai"],
      ["कॉ", "ko"],
      ["को", "ko"],
      ["कौ", "kau"],
    ];
    for (const [input, expected] of cases) {
      const out = transliterateDevanagariWord(input);
      expect(out).toBe(expected);
      expect(/[\u0900-\u097F]/.test(out)).toBe(false);
    }
  });

  it("romanizes standalone and stray matras without dropping or crashing", () => {
    const cases: Array<[string, string]> = [
      ["ा", "aa"],
      ["ि", "i"],
      ["ी", "ee"],
      ["ु", "u"],
      ["ू", "oo"],
      ["े", "e"],
      ["ै", "ai"],
      ["ो", "o"],
      ["ौ", "au"],
    ];
    for (const [input, expected] of cases) {
      expect(transliterateDevanagariWord(input)).toBe(expected);
    }
  });

  it("aligns independent vowels alongside matras", () => {
    const cases: Array<[string, string]> = [
      ["अ", "a"],
      ["आ", "aa"],
      ["इ", "i"],
      ["ई", "ee"],
      ["उ", "u"],
      ["ऊ", "oo"],
      ["ऋ", "ri"],
      ["ॠ", "rii"],
      ["ऌ", "li"],
      ["ॡ", "lii"],
      ["ऍ", "e"],
      ["ऎ", "e"],
      ["ए", "e"],
      ["ऐ", "ai"],
      ["ऑ", "o"],
      ["ऒ", "o"],
      ["ओ", "o"],
      ["औ", "au"],
    ];
    for (const [input, expected] of cases) {
      expect(transliterateDevanagariWord(input)).toBe(expected);
    }
  });

  it("keeps matra-bearing words intact in mixed lines", () => {
    const input = "मेरी बातें रातें तुम्हें";
    const expected = "meree baaten raaten tumhen";
    expect(transliterateDevanagariLine(input)).toBe(expected);
  });

  it("maps Devanagari punctuation and digits to ASCII equivalents", () => {
    expect(transliterateDevanagariWord("राम।")).toBe("raam.");
    expect(transliterateDevanagariWord("राम॥")).toBe("raam..");
    expect(transliterateDevanagariWord("०१२३४५६७८९")).toBe("0123456789");
    expect(transliterateDevanagariWord("कहाँ?")).toBe("kahaan?");
  });
});

describe("mixed Hindi + English whole-word shaping safety", () => {
  const mixedLines: Array<[string, string]> = [
    ["मेरा heart beats fast", "meraa heart beats fast"],
    ["baby girl मेरी जान", "baby girl meree jaan"],
    ["I love you मेरा प्यार", "I love you meraa pyaar"],
    ["नमस्ते, दोस्त! Hello friend", "namaste, dost! Hello friend"],
    ["चाँद-तारे", "chaanda-taare"],
    ["प्रेम-कहानी", "prema-kahaanee"],
    ["राम/सीता", "raama/seetaa"],
    [
      "आँखों में तेरी बातें, साँसों में तेरी यादें",
      "aankhon men teree baaten, saanson men teree yaaden",
    ],
  ];

  it("preserves Latin tokens verbatim while transliterating Devanagari tokens", () => {
    for (const [input, expected] of mixedLines) {
      const out = transliterateDevanagariLine(input);
      expect(out).toBe(expected);
      expect(containsDevanagari(out)).toBe(false);
      const inputTokens = input.trim().split(/\s+/);
      expect(out.split(" ")).toHaveLength(inputTokens.length);
    }
  });

  it("never re-segments a whole word across spaces", () => {
    const input = "🎵 राम 🎵";
    expect(transliterateDevanagariLine(input)).toBe("🎵 raam 🎵");
    expect(transliterateDevanagariLine("I love you")).toBe("I love you");
    expect(transliterateDevanagariLine("Hello, world!")).toBe("Hello, world!");
  });

  it("keeps mixed-script enrichLyricLines words verbatim and adds whole-line romanization", () => {
    const input: LyricLine[] = [
      line(0, 1000, ["मेरा", "heart", "beats"]),
      line(1000, 2000, ["Let", "it", "go"]),
      line(2000, 3000, ["हूँ", "में", "मैं"]),
    ];
    const snapshot = JSON.parse(JSON.stringify(input)) as LyricLine[];
    const enriched = enrichLyricLines(input, ["  my heart  ", "", null]);

    expect(input).toEqual(snapshot);
    expect(enriched[0]?.romanizedText).toBe("meraa heart beats");
    expect(enriched[0]?.translatedText).toBe("my heart");
    expect(enriched[1]?.romanizedText).toBeUndefined();
    expect("romanizedText" in (enriched[1] ?? {})).toBe(false);
    expect(enriched[2]?.romanizedText).toBe("hoon men main");
    expect(enriched[2]?.translatedText).toBeUndefined();
    expect(enriched.every((entry) => !containsDevanagari(entry.romanizedText))).toBe(true);
    expect(enriched.every((entry) => !("lit_chars" in entry))).toBe(true);
  });

  it("computes secondary transliteration for Devanagari-only fallback lines", () => {
    const noRoman: EnrichedLyricLine = {
      startMs: 0,
      endMs: 1000,
      words: ["चाँद", "और", "तारे"],
    };
    expect(getSecondaryLineText(noRoman, "transliterate")).toBe("chaand aur taare");
    const mixedFallback: EnrichedLyricLine = {
      startMs: 0,
      endMs: 1000,
      words: ["ज़िन्दगी", "hai", "beautiful"],
    };
    expect(getSecondaryLineText(mixedFallback, "transliterate")).toBe("zindagee hai beautiful");
    expect(getSecondaryLineText(mixedFallback, "translate")).toBeNull();
    expect(getSecondaryLineText(noRoman, "off")).toBeNull();
  });
});

describe("shaping-safety invariants across a Devanagari corpus", () => {
  const corpus = [
    "प्रेम",
    "दिल",
    "ज़िन्दगी",
    "संगीत",
    "नमस्ते",
    "प्यार",
    "क्षमा",
    "ज्ञान",
    "त्रिशूल",
    "श्री",
    "क्या",
    "क्षेत्र",
    "संस्कृत",
    "विद्या",
    "कृष्ण",
    "क्षत्रिय",
    "विश्व",
    "विद्यालय",
    "सूर्य",
    "धर्म",
    "कर्म",
    "स्नेह",
    "स्त्री",
    "स्वप्न",
    "लक्ष्मी",
    "ब्रह्म",
    "हिन्दी",
    "हँसना",
    "गाँव",
    "आँख",
    "चाँद",
    "माँ",
    "नहीं",
    "कहाँ",
    "यहाँ",
    "वहाँ",
    "ज़िंदगी",
    "फ़िरोज़",
    "ख़ुशी",
    "ख़्वाब",
    "ग़रीब",
    "पढ़ना",
    "बढ़ना",
    "मिट्टी",
    "लड़का",
    "सड़क",
    "कुमार",
    "मोहब्बत",
    "चाँदनी",
    "आँसू",
    "ज्ञानी",
    "रक्षा",
    "दक्षिण",
    "राष्ट्र",
    "मित्र",
    "वस्त्र",
    "सत्य",
    "तंत्र",
    "मंत्र",
    "कुंभ",
    "सिंह",
    "गुंजन",
    "पंखा",
    "अंगूर",
    "रंगीन",
    "आनंद",
    "सुंदर",
    "हृदय",
    "दृष्टि",
    "वृक्ष",
    "पृथ्वी",
    "मृत्यु",
    "हूँ",
    "क्यों",
    "श्रेय",
    "श्रेष्ठ",
    "ज्येष्ठ",
    "वृद्ध",
    "विद्वान",
    "धैर्य",
    "साहित्य",
    "गुरु",
    "साड़ी",
    "गाड़ी",
    "बड़ा",
    "पानी",
    "ज्यादा",
  ];

  it("never leaves Devanagari or combining marks in romanized output", () => {
    for (const word of corpus) {
      const out = transliterateDevanagariWord(word);
      expect(out.length).toBeGreaterThan(0);
      expect(containsDevanagari(out)).toBe(false);
      expect(/[\u0900-\u097F]/.test(out)).toBe(false);
      expect(/[\u0300-\u036F]/.test(out)).toBe(false);
      expect(/^[\s\u0900-\u097F]/.test(out)).toBe(false);
    }
  });

  it("produces ASCII-only romanization for every corpus word", () => {
    for (const word of corpus) {
      const out = transliterateDevanagariWord(word);
      expect(/^[\x20-\x7E]+$/.test(out)).toBe(true);
    }
  });

  it("line transliteration equals joined whole-word transliterations for every corpus window", () => {
    for (let index = 0; index < corpus.length; index += 4) {
      const window = corpus.slice(index, index + 4);
      const lineText = window.join(" ");
      const joined = window.map((word) => transliterateDevanagariWord(word)).join(" ");
      expect(transliterateDevanagariLine(lineText)).toBe(joined);
    }
  });

  it("is idempotent on already-Latin output for every corpus word", () => {
    for (const word of corpus) {
      const once = transliterateDevanagariWord(word);
      expect(transliterateDevanagariWord(once)).toBe(once);
    }
  });

  it("does not mutate or split mixed-script lyric word arrays", () => {
    const input: LyricLine[] = [
      line(0, 2500, ["चाँद", "ke", "saath", "ज़िंदगी"]),
      line(2500, 5000, ["Every", "रात", "I", "think", "of", "you"]),
    ];
    const enriched = enrichLyricLines(input);
    expect(enriched[0]?.words).toEqual(["चाँद", "ke", "saath", "ज़िंदगी"]);
    expect(enriched[0]?.romanizedText).toBe("chaand ke saath zindagee");
    expect(enriched[1]?.romanizedText).toBe("Every raat I think of you");
    expect(enriched.every((entry) => !containsDevanagari(entry.romanizedText))).toBe(true);
    expect(enriched.every((entry) => !("lit_chars" in entry))).toBe(true);
  });
});

describe("non-string lyric words hardening", () => {
  it("filters non-string words in enrichLyricLines and getSecondaryLineText", () => {
    const dirty = [
      { startMs: 0, endMs: 1000, words: [null, 5, "क", undefined, "ष"] },
    ] as unknown as LyricLine[];
    const enriched = enrichLyricLines(dirty);
    expect(enriched).toHaveLength(1);
    expect(enriched[0]?.words).toEqual(["क", "ष"]);
    expect(enriched[0]?.romanizedText).toBe("ka sha");

    const direct = getSecondaryLineText(
      { startMs: 0, endMs: 1000, words: [null, 5, "क"] } as unknown as EnrichedLyricLine,
      "transliterate"
    );
    expect(direct).toBe("ka");
  });
});
