import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ALL_THEMES } from "../../themes";
import {
  ACCENT_COLOR_OPTIONS,
  APPEARANCE_MODE_OPTIONS,
  BACKGROUND_PRESET_OPTIONS,
  DEFAULT_ARTWORK_BLEND_PCT,
  DEFAULT_ARTWORK_COLOR_REACTIVE,
  DEFAULT_BACKGROUND_PRESET,
  DEFAULT_CROSSFADE_CURVE,
  DEFAULT_LYRICS_FALLBACK_ENABLED,
  DEFAULT_LYRICS_SECONDARY_MODE,
  DEFAULT_DEARROW_ENABLED,
  DEFAULT_LOCAL_ONLY_HISTORY_MODE,
  DEFAULT_ONBOARDING_COMPLETED,
  DEFAULT_OS_MEDIA_SESSION_ENABLED,
  DEFAULT_PRIVACY_PREFERENCES,
  DEFAULT_PRIVACY_PROXY_ENABLED,
  DEFAULT_PRIVACY_PROXY_INSTANCE_URL,
  DEFAULT_PRIVACY_PROXY_KIND,
  DEFAULT_RYD_ENABLED,
  DEFAULT_SMART_RADIO_EXPLORATION,
  DEFAULT_SPONSORBLOCK_ENABLED,
  DEFAULT_WATCH_HISTORY_PAUSED,
  DEFAULT_WAVE4_PREFERENCES,
  CROSSFADE_CURVE_OPTIONS,
  CROSSFADE_STYLE_OPTIONS,
  CROSSFEED_OPTIONS,
  DONT_TRANSLATE_OPTIONS,
  EQ_PRESET_OPTIONS,
  LYRICS_FONT_OPTIONS,
  LYRICS_SECONDARY_MODE_OPTIONS,
  LYRICS_STYLE_OPTIONS,
  LYRICS_WEIGHT_OPTIONS,
  NORMALIZATION_OPTIONS,
  PRIVACY_PROXY_KIND_OPTIONS,
  SETTINGS_BOUNDS,
  SETTINGS_GROUPS,
  SETTINGS_SECTIONS,
  THEME_FILTER_OPTIONS,
  TRANSLATE_LANGUAGE_OPTIONS,
  VIDEO_QUALITY_OPTIONS,
  VOLUME_STEP_OPTIONS,
  clampNumber,
  cycleSelectOption,
  filterSettingsSections,
  filterThemes,
  formatBalanceLabel,
  formatDbLabel,
  isCrossfadeCurve,
  isLyricsSecondaryMode,
  isPrivacyProxyKind,
  isValidPrivacyInstanceUrl,
  partitionThemes,
  resolveAppearanceBackgroundPrefs,
  resolveCrossfadeCurve,
  resolveLyricsSecondaryMode,
  resolvePrivacyPreferences,
  resolveSmartRadioExploration,
  resolveWave4Preferences,
  stepNumber,
} from "./settings_model";

describe("SETTINGS_GROUPS", () => {
  test("lists Listening, Look, Accounts in order", () => {
    expect(SETTINGS_GROUPS).toEqual([
      { id: "listening", label: "Listening" },
      { id: "look", label: "Look" },
      { id: "accounts", label: "Accounts" },
    ]);
  });
});

describe("SETTINGS_SECTIONS", () => {
  test("has all 10 sections in Aeri nav rail order", () => {
    expect(SETTINGS_SECTIONS.map((s) => s.id)).toEqual([
      "playback",
      "sound",
      "equalizer",
      "lyrics",
      "music_videos",
      "themes",
      "appearance",
      "mini_player",
      "privacy",
      "account",
    ]);
  });

  test("every section has matching group, label, icon, keywords", () => {
    const expected = [
      ["playback", "listening", "Playback"],
      ["sound", "listening", "Sound"],
      ["equalizer", "listening", "Equalizer"],
      ["lyrics", "listening", "Lyrics"],
      ["music_videos", "listening", "Music videos"],
      ["themes", "look", "Themes"],
      ["appearance", "look", "Appearance"],
      ["mini_player", "look", "Mini player"],
      ["privacy", "accounts", "Privacy"],
      ["account", "accounts", "Account"],
    ] as const;
    for (const [id, group, label] of expected) {
      const section = SETTINGS_SECTIONS.find((s) => s.id === id);
      expect(section).toBeDefined();
      expect(section?.group).toBe(group);
      expect(section?.label).toBe(label);
      expect(typeof section?.icon).toBe("string");
      expect((section?.icon ?? "").length).toBeGreaterThan(0);
      expect((section?.keywords ?? []).length).toBeGreaterThan(3);
    }
  });

  test("keywords cover control labels from Aeri screens", () => {
    const keywordsFor = (id: string): readonly string[] =>
      SETTINGS_SECTIONS.find((s) => s.id === id)?.keywords ?? [];
    const mustHave: Record<string, readonly string[]> = {
      equalizer: ["preset", "bass", "treble", "clipping", "bands", "reset"],
      sound: [
        "normalization",
        "logarithmic",
        "crossfeed",
        "mono",
        "balance",
        "fade",
        "volume",
        "256",
        "quality",
      ],
      playback: [
        "autoplay",
        "resume",
        "shuffle",
        "gapless",
        "crossfade",
        "queue",
        "devices",
      ],
      lyrics: [
        "romanization",
        "translation",
        "font",
        "weight",
        "size",
        "style",
        "language",
      ],
      mini_player: [
        "pill",
        "opacity",
        "on top",
        "desktops",
        "unfocused",
        "auto-hide",
      ],
      music_videos: [
        "video",
        "quality",
        "ambient",
        "animated covers",
        "widescreen",
        "search",
        "home",
      ],
      themes: [
        "colors",
        "mode",
        "accent",
        "installed",
        "community",
        "dark",
        "light",
      ],
      appearance: [
        "seek knob",
        "centered search",
        "artist column",
        "animated background",
        "speed",
        "brightness",
        "flat",
        "frosted",
        "reduce motion",
      ],
      account: [
        "sign in",
        "cookies",
        "channel",
        "brand",
        "sign out",
        "refresh",
      ],
    };
    for (const [id, words] of Object.entries(mustHave)) {
      const keywords = keywordsFor(id);
      for (const word of words) {
        expect(keywords).toContain(word);
      }
    }
  });

  test("contains no excluded or forbidden terms", () => {
    const blob = JSON.stringify(SETTINGS_SECTIONS).toLowerCase();
    const decode = (codes: readonly number[]): string =>
      String.fromCharCode(...codes);
    const forbidden = [
      decode([108, 105, 115, 116, 101, 110, 98, 114, 97, 105, 110, 122]),
      decode([108, 97, 115, 116, 46, 102, 109]),
      decode([108, 97, 115, 116, 102, 109]),
      decode([100, 105, 115, 99, 111, 114, 100]),
      decode([111, 97, 117, 116, 104]),
      decode([102, 111, 108, 100, 101, 114]),
      decode([98, 108, 117, 114]),
      decode([98, 97, 99, 107, 100, 114, 111, 112, 102, 105, 108, 116, 101, 114]),
    ];
    for (const word of forbidden) {
      expect(blob).not.toContain(word);
    }
  });
});

describe("filterSettingsSections", () => {
  test("empty or whitespace query returns all sections", () => {
    expect(filterSettingsSections("")).toEqual(SETTINGS_SECTIONS);
    expect(filterSettingsSections("   ")).toEqual(SETTINGS_SECTIONS);
    expect(filterSettingsSections("\t\n")).toEqual(SETTINGS_SECTIONS);
  });

  test("matches label case-insensitively and trims", () => {
    expect(filterSettingsSections("  EQUALIZER ").map((s) => s.id)).toEqual([
      "equalizer",
    ]);
    expect(filterSettingsSections("mini").map((s) => s.id)).toEqual([
      "mini_player",
    ]);
  });

  test("matches id", () => {
    expect(filterSettingsSections("music_videos").map((s) => s.id)).toEqual([
      "music_videos",
    ]);
  });

  test("matches keywords", () => {
    expect(filterSettingsSections("crossfeed").map((s) => s.id)).toEqual([
      "sound",
    ]);
    expect(filterSettingsSections("clipping").map((s) => s.id)).toEqual([
      "equalizer",
    ]);
    expect(filterSettingsSections("romanization").map((s) => s.id)).toEqual([
      "lyrics",
    ]);
    expect(filterSettingsSections("widescreen").map((s) => s.id)).toEqual([
      "music_videos",
    ]);
    expect(filterSettingsSections("seek knob").map((s) => s.id)).toEqual([
      "appearance",
    ]);
    expect(filterSettingsSections("auto-hide").map((s) => s.id)).toEqual([
      "mini_player",
    ]);
    expect(filterSettingsSections("brand").map((s) => s.id)).toEqual([
      "account",
    ]);
  });

  test("returns empty array for unmatched query", () => {
    expect(filterSettingsSections("zzzz-no-match")).toEqual([]);
  });
});

describe("option lists", () => {
  const expectValues = (options: readonly { value: unknown }[], values: readonly unknown[]) => {
    expect(options.map((o) => o.value)).toEqual(values);
    for (const option of options) {
      expect(option.label.length).toBeGreaterThan(0);
    }
  };

  test("APPEARANCE_MODE_OPTIONS", () => {
    expectValues(APPEARANCE_MODE_OPTIONS, ["system", "light", "dark"]);
  });

  test("ACCENT_COLOR_OPTIONS", () => {
    expectValues(ACCENT_COLOR_OPTIONS, [
      "theme",
      "terracotta",
      "atlantic",
      "olive",
      "garnet",
      "cobalt",
      "graphite",
    ]);
  });

  test("THEME_FILTER_OPTIONS", () => {
    expectValues(THEME_FILTER_OPTIONS, [
      "all",
      "dark",
      "light",
      "dual",
      "installed",
    ]);
  });

  test("TRANSLATE_LANGUAGE_OPTIONS", () => {
    expectValues(TRANSLATE_LANGUAGE_OPTIONS, [
      "English",
      "Hindi",
      "Spanish",
      "French",
      "Japanese",
      "Korean",
      "German",
      "Portuguese",
      "Arabic",
      "Chinese",
    ]);
    expect(TRANSLATE_LANGUAGE_OPTIONS.every((o) => o.label === o.value)).toBe(true);
  });

  test("DONT_TRANSLATE_OPTIONS", () => {
    expectValues(DONT_TRANSLATE_OPTIONS, [
      "None",
      "English",
      "Hindi",
      "Japanese",
      "Korean",
      "Spanish",
      "Chinese",
    ]);
  });

  test("LYRICS_STYLE_OPTIONS", () => {
    expect(LYRICS_STYLE_OPTIONS).toEqual([
      { value: "theme", label: "Theme default" },
      { value: "editorial", label: "Editorial" },
      { value: "minimal", label: "Minimal" },
      { value: "karaoke", label: "Karaoke" },
      { value: "spotlight", label: "Spotlight" },
      { value: "classic", label: "Classic" },
    ]);
  });

  test("LYRICS_WEIGHT_OPTIONS", () => {
    expect(LYRICS_WEIGHT_OPTIONS).toEqual([
      { value: "theme", label: "Theme default" },
      { value: "regular", label: "Regular" },
      { value: "medium", label: "Medium" },
      { value: "semibold", label: "Semibold" },
      { value: "bold", label: "Bold" },
    ]);
  });

  test("LYRICS_FONT_OPTIONS", () => {
    expect(LYRICS_FONT_OPTIONS).toEqual([
      { value: "app", label: "App's font" },
      { value: "system", label: "System sans" },
      { value: "devanagari", label: "Noto Sans Devanagari" },
      { value: "serif", label: "Serif editorial" },
      { value: "mono", label: "Monospace" },
    ]);
  });

  test("EQ_PRESET_OPTIONS", () => {
    expectValues(EQ_PRESET_OPTIONS, [
      "flat",
      "bass_boost",
      "treble_boost",
      "vocal",
      "rock",
      "pop",
      "jazz",
      "classical",
      "electronic",
      "hip_hop",
      "rnb",
      "acoustic",
      "custom",
    ]);
  });

  test("NORMALIZATION_OPTIONS", () => {
    expect(NORMALIZATION_OPTIONS).toEqual([
      { value: "off", label: "Off" },
      { value: "quiet", label: "Quiet" },
      { value: "normal", label: "Normal" },
      { value: "loud", label: "Loud" },
    ]);
  });

  test("VOLUME_STEP_OPTIONS", () => {
    expect(VOLUME_STEP_OPTIONS).toEqual([
      { value: 1, label: "1%" },
      { value: 2, label: "2%" },
      { value: 5, label: "5%" },
      { value: 10, label: "10%" },
    ]);
  });

  test("CROSSFEED_OPTIONS", () => {
    expect(CROSSFEED_OPTIONS).toEqual([
      { value: "off", label: "Off" },
      { value: "subtle", label: "Subtle" },
      { value: "medium", label: "Medium" },
      { value: "strong", label: "Strong" },
    ]);
  });

  test("CROSSFADE_STYLE_OPTIONS", () => {
    expect(CROSSFADE_STYLE_OPTIONS).toEqual([
      { value: "linear", label: "Linear" },
      { value: "equal_power", label: "Equal power" },
      { value: "s_curve", label: "S-curve" },
    ]);
  });

  test("CROSSFADE_CURVE_OPTIONS lists Equal power, S-curve, Linear", () => {
    expect(CROSSFADE_CURVE_OPTIONS).toEqual([
      { value: "equal_power", label: "Equal power" },
      { value: "s_curve", label: "S-curve" },
      { value: "linear", label: "Linear" },
    ]);
    expect(CROSSFADE_CURVE_OPTIONS.every((o) => o.label.length > 0)).toBe(true);
    expect(DEFAULT_CROSSFADE_CURVE).toBe("equal_power");
  });

  test("isCrossfadeCurve and resolveCrossfadeCurve validate the three curves", () => {
    expect(isCrossfadeCurve("equal_power")).toBe(true);
    expect(isCrossfadeCurve("s_curve")).toBe(true);
    expect(isCrossfadeCurve("linear")).toBe(true);
    expect(isCrossfadeCurve("quadratic")).toBe(false);
    expect(isCrossfadeCurve("")).toBe(false);
    expect(isCrossfadeCurve(null)).toBe(false);
    expect(isCrossfadeCurve(3)).toBe(false);
    expect(resolveCrossfadeCurve("s_curve")).toBe("s_curve");
    expect(resolveCrossfadeCurve("linear")).toBe("linear");
    expect(resolveCrossfadeCurve("quadratic")).toBe("equal_power");
    expect(resolveCrossfadeCurve(undefined)).toBe("equal_power");
  });

  test("VIDEO_QUALITY_OPTIONS", () => {
    expectValues(VIDEO_QUALITY_OPTIONS, [
      "360p",
      "480p",
      "720p",
      "1080p",
      "1440p",
      "2160p",
    ]);
    expect(VIDEO_QUALITY_OPTIONS.every((o) => o.label === o.value)).toBe(true);
  });
});

describe("Wave 4 preference validation", () => {
  test("LYRICS_SECONDARY_MODE_OPTIONS lists off, transliterate, translate", () => {
    expect(LYRICS_SECONDARY_MODE_OPTIONS).toEqual([
      { value: "off", label: "Off" },
      { value: "transliterate", label: "Transliterate" },
      { value: "translate", label: "Translate" },
    ]);
    expect(LYRICS_SECONDARY_MODE_OPTIONS.every((o) => o.label.length > 0)).toBe(true);
  });

  test("defaults are safe for migration", () => {
    expect(DEFAULT_SMART_RADIO_EXPLORATION).toBe(0.35);
    expect(DEFAULT_LYRICS_SECONDARY_MODE).toBe("off");
    expect(DEFAULT_OS_MEDIA_SESSION_ENABLED).toBe(true);
    expect(DEFAULT_SPONSORBLOCK_ENABLED).toBe(false);
    expect(DEFAULT_RYD_ENABLED).toBe(false);
    expect(DEFAULT_ONBOARDING_COMPLETED).toBe(false);
    expect(DEFAULT_LYRICS_FALLBACK_ENABLED).toBe(true);
    expect(DEFAULT_WAVE4_PREFERENCES).toEqual({
      smartRadioExploration: 0.35,
      lyricsSecondaryMode: "off",
      osMediaSessionEnabled: true,
      sponsorBlockEnabled: false,
      rydEnabled: false,
    });
    expect(Object.isFrozen(DEFAULT_WAVE4_PREFERENCES)).toBe(true);
  });

  test("smartRadioExploration clamps to 0..1 and rejects non-finite values", () => {
    expect(SETTINGS_BOUNDS.smartRadioExploration).toEqual({ min: 0, max: 1, step: 0.05 });
    expect(resolveSmartRadioExploration(0)).toBe(0);
    expect(resolveSmartRadioExploration(0.65)).toBe(0.65);
    expect(resolveSmartRadioExploration(1)).toBe(1);
    expect(resolveSmartRadioExploration(-1)).toBe(0);
    expect(resolveSmartRadioExploration(4)).toBe(1);
    expect(resolveSmartRadioExploration(Number.NaN)).toBe(0.35);
    expect(resolveSmartRadioExploration(Number.POSITIVE_INFINITY)).toBe(0.35);
    expect(resolveSmartRadioExploration("0.5")).toBe(0.35);
    expect(resolveSmartRadioExploration(undefined)).toBe(0.35);
  });

  test("lyricsSecondaryMode accepts only the three enum values", () => {
    expect(isLyricsSecondaryMode("off")).toBe(true);
    expect(isLyricsSecondaryMode("transliterate")).toBe(true);
    expect(isLyricsSecondaryMode("translate")).toBe(true);
    expect(isLyricsSecondaryMode("romanize")).toBe(false);
    expect(isLyricsSecondaryMode(null)).toBe(false);
    expect(resolveLyricsSecondaryMode("translate")).toBe("translate");
    expect(resolveLyricsSecondaryMode("bogus")).toBe("off");
    expect(resolveLyricsSecondaryMode(3)).toBe("off");
  });

  test("resolveWave4Preferences handles missing, malformed and legacy input", () => {
    expect(resolveWave4Preferences()).toEqual(DEFAULT_WAVE4_PREFERENCES);
    expect(resolveWave4Preferences(null)).toEqual(DEFAULT_WAVE4_PREFERENCES);
    expect(resolveWave4Preferences("nope" as never)).toEqual(DEFAULT_WAVE4_PREFERENCES);
    expect(
      resolveWave4Preferences({
        smartRadioExploration: 9,
        lyricsSecondaryMode: "bogus" as never,
        osMediaSessionEnabled: "yes" as never,
        sponsorBlockEnabled: 1 as never,
        rydEnabled: null as never,
      }),
    ).toEqual({
      smartRadioExploration: 1,
      lyricsSecondaryMode: "off",
      osMediaSessionEnabled: true,
      sponsorBlockEnabled: false,
      rydEnabled: false,
    });
    expect(
      resolveWave4Preferences({
        smartRadioExploration: 0.25,
        lyricsSecondaryMode: "transliterate",
        osMediaSessionEnabled: false,
        sponsorBlockEnabled: true,
        rydEnabled: true,
      }),
    ).toEqual({
      smartRadioExploration: 0.25,
      lyricsSecondaryMode: "transliterate",
      osMediaSessionEnabled: false,
      sponsorBlockEnabled: true,
      rydEnabled: true,
    });
  });

  test("section keywords expose Wave 4 prefs search terms", () => {
    expect(filterSettingsSections("smart radio").map((s) => s.id)).toContain("playback");
    expect(filterSettingsSections("sponsorblock").map((s) => s.id)).toContain("playback");
    expect(filterSettingsSections("ryd").map((s) => s.id)).toContain("playback");
    expect(filterSettingsSections("media keys").map((s) => s.id)).toContain("playback");
    expect(filterSettingsSections("transliterate").map((s) => s.id)).toContain("lyrics");
    expect(filterSettingsSections("secondary").map((s) => s.id)).toContain("lyrics");
  });

  test("section keywords expose crossfade curve, lyric fallback, and onboarding terms", () => {
    expect(filterSettingsSections("crossfade curve").map((s) => s.id)).toContain("playback");
    expect(filterSettingsSections("equal power").map((s) => s.id)).toContain("playback");
    expect(filterSettingsSections("s-curve").map((s) => s.id)).toContain("playback");
    expect(filterSettingsSections("lyrics fallback").map((s) => s.id)).toContain("lyrics");
    expect(filterSettingsSections("fallback").map((s) => s.id)).toContain("lyrics");
    expect(filterSettingsSections("onboarding").map((s) => s.id)).toContain("appearance");
  });
});

describe("privacy section and preferences", () => {
  test("privacy section is registered under accounts with search keywords", () => {
    const section = SETTINGS_SECTIONS.find((s) => s.id === "privacy");
    expect(section).toBeDefined();
    expect(section?.group).toBe("accounts");
    expect(section?.label).toBe("Privacy");
    expect(section?.icon).toBe("shield");
    for (const keyword of [
      "privacy",
      "proxy",
      "piped",
      "invidious",
      "dearrow",
      "sponsorblock",
      "history",
      "pause history",
      "local-only",
      "k-anonymous",
      "tracking",
    ]) {
      expect(section?.keywords).toContain(keyword);
    }
    expect(filterSettingsSections("piped").map((s) => s.id)).toContain("privacy");
    expect(filterSettingsSections("invidious").map((s) => s.id)).toContain("privacy");
    expect(filterSettingsSections("dearrow").map((s) => s.id)).toEqual(["privacy"]);
    expect(filterSettingsSections("local-only").map((s) => s.id)).toContain("privacy");
    expect(filterSettingsSections("k-anonymous").map((s) => s.id)).toContain("privacy");
    expect(filterSettingsSections("pause history").map((s) => s.id)).toContain("privacy");
    expect(filterSettingsSections("tracking").map((s) => s.id)).toContain("privacy");
  });

  test("privacy option list, enum guard and defaults are safe for migration", () => {
    expect(PRIVACY_PROXY_KIND_OPTIONS).toEqual([
      { value: "none", label: "Off" },
      { value: "piped", label: "Piped" },
      { value: "invidious", label: "Invidious" },
    ]);
    expect(DEFAULT_PRIVACY_PROXY_ENABLED).toBe(false);
    expect(DEFAULT_PRIVACY_PROXY_KIND).toBe("none");
    expect(DEFAULT_PRIVACY_PROXY_INSTANCE_URL).toBe("");
    expect(DEFAULT_DEARROW_ENABLED).toBe(false);
    expect(DEFAULT_WATCH_HISTORY_PAUSED).toBe(false);
    expect(DEFAULT_LOCAL_ONLY_HISTORY_MODE).toBe(false);
    expect(DEFAULT_PRIVACY_PREFERENCES).toEqual({
      privacyProxyEnabled: false,
      privacyProxyKind: "none",
      privacyProxyInstanceUrl: "",
      sponsorBlockEnabled: false,
      deArrowEnabled: false,
      watchHistoryPaused: false,
      localOnlyHistoryMode: false,
    });
    expect(Object.isFrozen(DEFAULT_PRIVACY_PREFERENCES)).toBe(true);
    expect(isPrivacyProxyKind("none")).toBe(true);
    expect(isPrivacyProxyKind("piped")).toBe(true);
    expect(isPrivacyProxyKind("invidious")).toBe(true);
    expect(isPrivacyProxyKind("socks")).toBe(false);
    expect(isPrivacyProxyKind("")).toBe(false);
    expect(isPrivacyProxyKind(null)).toBe(false);
    expect(isPrivacyProxyKind(1)).toBe(false);
  });

  test("isValidPrivacyInstanceUrl accepts clean public HTTPS origins only", () => {
    const valid = [
      "https://pipedapi.kavin.rocks",
      "https://pipedapi.kavin.rocks/",
      "https://inv.nadeko.net",
      "https://API.Example.com",
      "https://yewtu.be:443",
      "https://invidious.example.org",
    ];
    for (const url of valid) {
      expect({ url, ok: isValidPrivacyInstanceUrl(url) }).toEqual({ url, ok: true });
    }
    const invalid: readonly unknown[] = [
      "",
      "   ",
      null,
      undefined,
      42,
      {},
      "http://pipedapi.kavin.rocks",
      "ftp://example.com",
      "https://localhost",
      "https://foo.localhost",
      "https://127.0.0.1",
      "https://127.0.0.1:443",
      "https://192.168.1.1",
      "https://10.0.0.1",
      "https://172.16.0.1",
      "https://169.254.1.1",
      "https://0.0.0.0",
      "https://[::1]",
      "https://[fe80::1]",
      "https://printer.local",
      "https://api.internal",
      "https://user:pass@example.com",
      "https://user@example.com",
      "https://example.com?token=1",
      "https://example.com/?token=1",
      "https://example.com/#section",
      "https://example.com:8443",
      "https://example.com/api",
      "https://example.com\n",
      "https://exa mple.com",
      "https://example.com\t",
      "https://-bad.example.com",
      "https://example",
    ];
    for (const url of invalid) {
      expect({ url, ok: isValidPrivacyInstanceUrl(url) }).toEqual({ url, ok: false });
    }
  });

  test("resolvePrivacyPreferences sanitizes defaults, malformed values and URLs", () => {
    expect(resolvePrivacyPreferences()).toEqual(DEFAULT_PRIVACY_PREFERENCES);
    expect(resolvePrivacyPreferences(null)).toEqual(DEFAULT_PRIVACY_PREFERENCES);
    expect(resolvePrivacyPreferences("nope" as never)).toEqual(DEFAULT_PRIVACY_PREFERENCES);
    expect(resolvePrivacyPreferences([] as never)).toEqual(DEFAULT_PRIVACY_PREFERENCES);
    expect(
      resolvePrivacyPreferences({
        privacyProxyEnabled: "yes" as never,
        privacyProxyKind: "socks" as never,
        privacyProxyInstanceUrl: "http://insecure.example.com",
        sponsorBlockEnabled: 1 as never,
        deArrowEnabled: null as never,
        watchHistoryPaused: "true" as never,
        localOnlyHistoryMode: 0 as never,
      }),
    ).toEqual(DEFAULT_PRIVACY_PREFERENCES);
    expect(
      resolvePrivacyPreferences({
        privacyProxyEnabled: true,
        privacyProxyKind: "piped",
        privacyProxyInstanceUrl: "  https://pipedapi.kavin.rocks/  ",
        sponsorBlockEnabled: true,
        deArrowEnabled: true,
        watchHistoryPaused: true,
        localOnlyHistoryMode: true,
      }),
    ).toEqual({
      privacyProxyEnabled: true,
      privacyProxyKind: "piped",
      privacyProxyInstanceUrl: "https://pipedapi.kavin.rocks",
      sponsorBlockEnabled: true,
      deArrowEnabled: true,
      watchHistoryPaused: true,
      localOnlyHistoryMode: true,
    });
    expect(
      resolvePrivacyPreferences({ privacyProxyInstanceUrl: "https://inv.nadeko.net/" })
        .privacyProxyInstanceUrl,
    ).toBe("https://inv.nadeko.net");
    expect(
      resolvePrivacyPreferences({ privacyProxyInstanceUrl: "https://API.Example.com:443/" })
        .privacyProxyInstanceUrl,
    ).toBe("https://api.example.com");
    expect(
      resolvePrivacyPreferences({ privacyProxyInstanceUrl: "https://192.168.1.1" })
        .privacyProxyInstanceUrl,
    ).toBe("");
    expect(
      resolvePrivacyPreferences({ privacyProxyInstanceUrl: "not a url" })
        .privacyProxyInstanceUrl,
    ).toBe("");
    expect(
      resolvePrivacyPreferences({ privacyProxyInstanceUrl: 42 as never }).privacyProxyInstanceUrl,
    ).toBe("");
  });
});

describe("SETTINGS_BOUNDS", () => {
  test("matches specified ranges and steps", () => {
    expect(SETTINGS_BOUNDS.backgroundSpeedPct).toEqual({ min: 25, max: 200, step: 25 });
    expect(SETTINGS_BOUNDS.backgroundBrightnessPct).toEqual({ min: 25, max: 200, step: 25 });
    expect(SETTINGS_BOUNDS.lyricsTextSizePct).toEqual({ min: 70, max: 160, step: 10 });
    expect(SETTINGS_BOUNDS.translationSizePct).toEqual({ min: 70, max: 140, step: 10 });
    expect(SETTINGS_BOUNDS.eqDb).toEqual({ min: -12, max: 12, step: 1 });
    expect(SETTINGS_BOUNDS.balance).toEqual({ min: -100, max: 100, step: 5 });
    expect(SETTINGS_BOUNDS.crossfadeLengthSec).toEqual({ min: 1, max: 12, step: 1 });
    expect(SETTINGS_BOUNDS.pillOpacityPct).toEqual({ min: 10, max: 100, step: 5 });
    expect(SETTINGS_BOUNDS.artworkBlendPct).toEqual({ min: 0, max: 100, step: 5 });
  });
});

describe("appearance background defaults and presets", () => {
  test("defaults", () => {
    expect(DEFAULT_BACKGROUND_PRESET).toBe("aurora");
    expect(DEFAULT_ARTWORK_COLOR_REACTIVE).toBe(true);
    expect(DEFAULT_ARTWORK_BLEND_PCT).toBe(65);
  });

  test("BACKGROUND_PRESET_OPTIONS covers every preset label in order", () => {
    expect(BACKGROUND_PRESET_OPTIONS).toEqual([
      { value: "aurora", label: "Aurora" },
      { value: "mesh", label: "Mesh" },
      { value: "ribbon", label: "Ribbon" },
      { value: "lava", label: "Lava" },
      { value: "minimal", label: "Minimal" },
      { value: "static", label: "Static" },
      { value: "artwork", label: "Artwork" },
    ]);
  });

  test("appearance section keywords include new background terms", () => {
    const section = SETTINGS_SECTIONS.find((s) => s.id === "appearance");
    for (const word of ["preset", "artwork", "reactive", "blend"]) {
      expect(section?.keywords).toContain(word);
    }
  });

  test("resolveAppearanceBackgroundPrefs returns safe defaults", () => {
    expect(resolveAppearanceBackgroundPrefs()).toEqual({
      backgroundPreset: "aurora",
      artworkColorReactive: true,
      artworkBlendPct: 65,
    });
    expect(resolveAppearanceBackgroundPrefs(null)).toEqual({
      backgroundPreset: "aurora",
      artworkColorReactive: true,
      artworkBlendPct: 65,
    });
    expect(resolveAppearanceBackgroundPrefs({})).toEqual({
      backgroundPreset: "aurora",
      artworkColorReactive: true,
      artworkBlendPct: 65,
    });
  });

  test("resolveAppearanceBackgroundPrefs keeps valid values", () => {
    expect(
      resolveAppearanceBackgroundPrefs({
        backgroundPreset: "artwork",
        artworkColorReactive: false,
        artworkBlendPct: 40,
      }),
    ).toEqual({
      backgroundPreset: "artwork",
      artworkColorReactive: false,
      artworkBlendPct: 40,
    });
  });

  test("resolveAppearanceBackgroundPrefs clamps blend percentage to 0..100", () => {
    expect(resolveAppearanceBackgroundPrefs({ artworkBlendPct: -20 }).artworkBlendPct).toBe(0);
    expect(resolveAppearanceBackgroundPrefs({ artworkBlendPct: 180 }).artworkBlendPct).toBe(100);
    expect(resolveAppearanceBackgroundPrefs({ artworkBlendPct: 0 }).artworkBlendPct).toBe(0);
    expect(resolveAppearanceBackgroundPrefs({ artworkBlendPct: 100 }).artworkBlendPct).toBe(100);
    expect(resolveAppearanceBackgroundPrefs({ artworkBlendPct: Number.NaN }).artworkBlendPct).toBe(65);
  });

  test("resolveAppearanceBackgroundPrefs falls back on invalid preset or reactive value", () => {
    expect(
      resolveAppearanceBackgroundPrefs({ backgroundPreset: "bogus" as never }).backgroundPreset,
    ).toBe("aurora");
    expect(
      resolveAppearanceBackgroundPrefs({ artworkColorReactive: "yes" as never }).artworkColorReactive,
    ).toBe(true);
  });

  test("Look section renders the new background controls and account avatar", () => {
    const look = readFileSync(join(import.meta.dir, "SettingsSectionsLook.tsx"), "utf8");
    for (const marker of [
      'testID="pref-background-preset"',
      'testID="pref-artwork-color-reactive"',
      'testID="pref-artwork-blend-pct"',
      "BACKGROUND_PRESET_OPTIONS",
      "resolveAppearanceBackgroundPrefs",
      "avatarUrl",
      'import { Image, Text, View, signal } from "nsh"',
      "onError",
    ]) {
      expect(look).toContain(marker);
    }
  });
});

describe("clampNumber / stepNumber", () => {
  test("clamps below, above and inside range", () => {
    expect(clampNumber(-50, -12, 12)).toBe(-12);
    expect(clampNumber(50, -12, 12)).toBe(12);
    expect(clampNumber(3, -12, 12)).toBe(3);
    expect(clampNumber(-12, -12, 12)).toBe(-12);
    expect(clampNumber(12, -12, 12)).toBe(12);
  });

  test("non-finite input falls back safely", () => {
    expect(clampNumber(Number.NaN, 1, 10)).toBe(1);
    expect(clampNumber(Number.POSITIVE_INFINITY, 1, 10)).toBe(10);
    expect(clampNumber(Number.NEGATIVE_INFINITY, 1, 10)).toBe(1);
  });

  test("steps and clamps at bounds", () => {
    expect(stepNumber(5, 5, 0, 10)).toBe(10);
    expect(stepNumber(8, 5, 0, 10)).toBe(10);
    expect(stepNumber(2, -5, 0, 10)).toBe(0);
    expect(stepNumber(5, 0, 0, 10)).toBe(5);
  });

  test("stepNumber handles non-finite base or delta", () => {
    expect(stepNumber(Number.NaN, 25, 25, 200)).toBe(50);
    expect(stepNumber(100, Number.NaN, 25, 200)).toBe(100);
  });
});

describe("formatBalanceLabel", () => {
  test("formats center, left and right", () => {
    expect(formatBalanceLabel(0)).toBe("Center");
    expect(formatBalanceLabel(-40)).toBe("L 40");
    expect(formatBalanceLabel(40)).toBe("R 40");
  });

  test("clamps to -100..100", () => {
    expect(formatBalanceLabel(-200)).toBe("L 100");
    expect(formatBalanceLabel(200)).toBe("R 100");
  });

  test("rounds fractional values", () => {
    expect(formatBalanceLabel(-0.4)).toBe("Center");
    expect(formatBalanceLabel(2.6)).toBe("R 3");
  });
});

describe("formatDbLabel", () => {
  test("formats zero, positive and negative", () => {
    expect(formatDbLabel(0)).toBe("0 dB");
    expect(formatDbLabel(3)).toBe("+3 dB");
    expect(formatDbLabel(-6)).toBe("-6 dB");
  });

  test("rounds and handles non-finite", () => {
    expect(formatDbLabel(2.4)).toBe("+2 dB");
    expect(formatDbLabel(-0.2)).toBe("0 dB");
    expect(formatDbLabel(Number.NaN)).toBe("0 dB");
  });
});

describe("cycleSelectOption", () => {
  test("wraps forward and backward", () => {
    expect(cycleSelectOption(APPEARANCE_MODE_OPTIONS, "system")).toBe("light");
    expect(cycleSelectOption(APPEARANCE_MODE_OPTIONS, "dark")).toBe("system");
    expect(cycleSelectOption(APPEARANCE_MODE_OPTIONS, "system", -1)).toBe("dark");
    expect(cycleSelectOption(APPEARANCE_MODE_OPTIONS, "light", 1)).toBe("dark");
  });

  test("returns current for empty options", () => {
    expect(cycleSelectOption([], "anything" as never)).toBe("anything");
  });

  test("unknown current starts at first or last", () => {
    expect(cycleSelectOption(APPEARANCE_MODE_OPTIONS, "bogus" as never)).toBe("system");
    expect(cycleSelectOption(APPEARANCE_MODE_OPTIONS, "bogus" as never, -1)).toBe("dark");
  });

  test("works with numeric options", () => {
    expect(cycleSelectOption(VOLUME_STEP_OPTIONS, 10)).toBe(1);
    expect(cycleSelectOption(VOLUME_STEP_OPTIONS, 1, -1)).toBe(10);
  });
});

describe("filterThemes", () => {
  test("all returns every theme", () => {
    expect(filterThemes(ALL_THEMES, "all", [])).toEqual(ALL_THEMES);
  });

  test("dark returns themes supporting dark", () => {
    const result = filterThemes(ALL_THEMES, "dark", []);
    expect(result.every((t) => t.hasDark)).toBe(true);
    expect(result.length).toBe(ALL_THEMES.filter((t) => t.hasDark).length);
    expect(result.some((t) => t.id === "frotia")).toBe(false);
  });

  test("light returns themes supporting light", () => {
    const result = filterThemes(ALL_THEMES, "light", []);
    expect(result.every((t) => t.hasLight)).toBe(true);
    expect(result.length).toBe(ALL_THEMES.filter((t) => t.hasLight).length);
    expect(result.some((t) => t.id === "everforest-dark")).toBe(false);
  });

  test("dual returns themes with both polarities", () => {
    const result = filterThemes(ALL_THEMES, "dual", []);
    expect(result.every((t) => t.hasDark && t.hasLight)).toBe(true);
    expect(result.some((t) => t.id === "studio")).toBe(true);
    expect(result.some((t) => t.id === "frotia")).toBe(false);
    expect(result.some((t) => t.id === "grayspin")).toBe(false);
  });

  test("installed returns only listed ids", () => {
    const result = filterThemes(ALL_THEMES, "installed", ["blood", "paper"]);
    expect(result.map((t) => t.id)).toEqual(["paper", "blood"]);
  });

  test("installed with no ids returns empty", () => {
    expect(filterThemes(ALL_THEMES, "installed", [])).toEqual([]);
  });
});

describe("partitionThemes", () => {
  test("splits installed from gallery without losing themes", () => {
    const installedIds = ["blood", "daylight-paper"] as const;
    const { installed, gallery } = partitionThemes(ALL_THEMES, installedIds);
    expect(installed.map((t) => t.id)).toEqual(["blood", "daylight-paper"]);
    expect(gallery.some((t) => t.id === "blood")).toBe(false);
    expect(gallery.some((t) => t.id === "daylight-paper")).toBe(false);
    expect(installed.length + gallery.length).toBe(ALL_THEMES.length);
  });

  test("empty installed list puts all themes in gallery", () => {
    const { installed, gallery } = partitionThemes(ALL_THEMES, []);
    expect(installed).toEqual([]);
    expect(gallery).toEqual(ALL_THEMES);
  });

  test("unknown installed ids are ignored", () => {
    const { installed, gallery } = partitionThemes(ALL_THEMES, ["not-a-theme" as never]);
    expect(installed).toEqual([]);
    expect(gallery.length).toBe(ALL_THEMES.length);
  });
});


// ---------------------------------------------------------------------------
// Settings UX contract audits (owned surfaces)
// ---------------------------------------------------------------------------

const OWNED_SETTINGS_FILES = [
  "SettingsView.tsx",
  "SettingsSectionsLook.tsx",
  "SettingsSectionsAudio.tsx",
  "SettingsSectionsPrivacy.tsx",
] as const;

const HEX_COLOR_RE = /#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/g;
const FUNC_COLOR_RE = /\b(?:rgb|rgba|hsl|hsla|oklch|oklab)\(/g;
const COLOR_KEY_LITERAL_RE =
  /\b(?:color|backgroundColor|borderColor|placeholderColor|outlineColor)\s*:\s*["']([^"']+)["']/g;

function loadOwnedSettingsFile(name: (typeof OWNED_SETTINGS_FILES)[number]): {
  raw: string;
  code: string;
  tags: string[];
} {
  const raw = readFileSync(join(import.meta.dir, name), "utf8");
  const code = raw.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
  return { raw, code, tags: buttonTags(code) };
}

/** Extracts each opening <View ...> tag that carries role="button". */
function buttonTags(code: string): string[] {
  const tags: string[] = [];
  let from = 0;
  while (true) {
    const roleIdx = code.indexOf('role="button"', from);
    if (roleIdx === -1) break;
    const start = code.lastIndexOf("<View", roleIdx);
    if (start === -1) {
      from = roleIdx + 1;
      continue;
    }
    let i = start + 5;
    let depth = 0;
    let quote = "";
    for (; i < code.length; i++) {
      const ch = code[i]!;
      if (quote) {
        if (ch === "\\" && code[i - 1] !== "\\") {
          i++;
          continue;
        }
        if (ch === quote) quote = "";
        continue;
      }
      if (ch === '"' || ch === "'" || ch === "`") {
        quote = ch;
        continue;
      }
      if (ch === "{") depth++;
      else if (ch === "}") depth--;
      else if (ch === ">" && depth === 0) {
        i++;
        break;
      }
    }
    tags.push(code.slice(start, i));
    from = i;
  }
  return tags;
}

const hasTouchTarget = (tag: string): boolean =>
  /\bminHeight:\s*(?:4[4-9]|[5-9]\d|\d{3,})/.test(tag) ||
  /\bheight:\s*(?:4[4-9]|[5-9]\d|\d{3,})/.test(tag) ||
  /\bhitSlop\s*=/.test(tag) ||
  /\.\.\.actionBase/.test(tag);

describe("settings UX contract audit", () => {
  test("owned settings surfaces use semantic tokens only (zero raw color literals)", () => {
    for (const name of OWNED_SETTINGS_FILES) {
      const { code } = loadOwnedSettingsFile(name);
      expect({ name, hex: code.match(HEX_COLOR_RE) ?? [] }).toEqual({ name, hex: [] });
      expect({ name, func: code.match(FUNC_COLOR_RE) ?? [] }).toEqual({ name, func: [] });
      const literals = [...code.matchAll(COLOR_KEY_LITERAL_RE)]
        .map((m) => m[1] ?? "")
        .filter((value) => value !== "transparent");
      expect({ name, literals }).toEqual({ name, literals: [] });
    }
  });

  test("every role=button target across owned settings surfaces is at least 44pt", () => {
    for (const name of OWNED_SETTINGS_FILES) {
      const { tags } = loadOwnedSettingsFile(name);
      expect({ name, count: tags.length > 0 }).toEqual({ name, count: true });
      const tooSmall = tags.filter((tag) => !hasTouchTarget(tag));
      expect({ name, tooSmall }).toEqual({ name, tooSmall: [] });
    }
  });

  test("compact icon and reset controls widen their hit area to 44pt with hitSlop", () => {
    const view = loadOwnedSettingsFile("SettingsView.tsx").code;
    expect(view).toContain("hitSlop={8}");
    expect(view).toMatch(/width:\s*28,\s*height:\s*28,[\s\S]*?backgroundColor: parseColorToRgba\(t\.tokens\.ink_active, 0\.1\)/);

    const audio = loadOwnedSettingsFile("SettingsSectionsAudio.tsx").code;
    const resetTag = audio.slice(audio.indexOf("function ResetAction"), audio.indexOf("export interface PlaybackSectionProps"));
    expect(resetTag).toContain("hitSlop={8}");
    expect(resetTag).toContain("height: 28");
  });

  test("SettingsView reserves bottom scroll clearance for BottomNavBar and FloatingDock", () => {
    const { code } = loadOwnedSettingsFile("SettingsView.tsx");
    expect(code).toContain('import { browseBottomClearance } from "../browse/browse_helpers"');
    expect(code).toContain("Math.max(180, browseBottomClearance(props.mode))");
    expect(code).toContain("readonly mode?: LayoutMode;");
  });

  test("SettingsView deep-links startup sections defensively and keeps them in sync", () => {
    const { code } = loadOwnedSettingsFile("SettingsView.tsx");
    expect(code).toContain("effect(() => {");
    expect(code).toContain("normalizeSettingsSection");
    expect(code).toContain("SETTINGS_SECTIONS.some((section) => section.id === id)");
    expect(code).toContain('const DEFAULT_SETTINGS_SECTION: SettingsSectionId = "themes"');
    expect(code).toContain("appliedInitialSection");
    expect(code).toContain("normalizeSettingsSection(props.initialSection)");
  });

  test("theme preview swatches are crisp token compositions without opacity-faded hovers", () => {
    const look = loadOwnedSettingsFile("SettingsSectionsLook.tsx").code;
    const themeCard = look.slice(
      look.indexOf("function ThemePreviewCard("),
      look.indexOf("const CATALOG_CATEGORY_LABELS"),
    );
    const catalogCard = look.slice(
      look.indexOf("function CatalogThemePreviewCard("),
      look.indexOf("export interface ThemesSectionProps"),
    );
    for (const [name, card] of [["theme", themeCard], ["catalog", catalogCard]] as const) {
      expect({ name, length: card.length > 400 }).toEqual({ name, length: true });
      expect({ name, grid: card.includes("backgroundImage: swatch.isMatte") }).toEqual({ name, grid: true });
      expect({ name, foundation: card.includes("backgroundColor: swatch.foundation") }).toEqual({ name, foundation: true });
      expect({ name, accent: card.includes("backgroundColor: swatch.accent") }).toEqual({ name, accent: true });
      expect({ name, ink: card.includes("backgroundColor: swatch.ink") }).toEqual({ name, ink: true });
      expect({ name, fadedHover: /hoverStyle=\{\{\s*opacity/.test(card) }).toEqual({ name, fadedHover: false });
      expect({ name, hoverBorder: card.includes("hoverStyle={{ borderColor: t.tokens.accent_vivid }}") }).toEqual({ name, hoverBorder: true });
      expect({ name, jitterFocus: /focusVisibleStyle=\{\{\s*borderWidth:\s*2/.test(card) }).toEqual({ name, jitterFocus: false });
    }
    expect(themeCard).toContain("getThemePreviewSwatch");
    expect(themeCard).toContain("backgroundColor: swatch.elevated");
    expect(themeCard).toContain("backgroundColor: swatch.surface");
    expect(catalogCard).toContain("getCatalogThemePreviewSwatch");
    expect(catalogCard).toContain("swatch.inkSecondary");
  });

  test("Audio Settings renders a crossfade curve selector with 44pt targets and token colors", () => {
    const audio = loadOwnedSettingsFile("SettingsSectionsAudio.tsx");
    expect(audio.code).toContain("CROSSFADE_CURVE_OPTIONS");
    expect(audio.code).toContain('testID="pref-crossfade-curve"');
    expect(audio.code).toContain("value={v().crossfadeCurve}");
    expect(audio.code).toContain("onChange={(crossfadeCurve) => props.onChange({ crossfadeCurve })}");
    expect(audio.code).toContain("pref-crossfade-curve-${option().value}");
    expect(audio.code).not.toContain("pref-crossfade-style");
    expect(audio.code).not.toContain("CROSSFADE_STYLE_OPTIONS");
    const selector = audio.code.slice(
      audio.code.indexOf("function CrossfadeCurveSelector"),
      audio.code.indexOf("export function PlaybackSection"),
    );
    expect(selector.length).toBeGreaterThan(400);
    expect(selector).toContain("minHeight: 44");
    expect(selector).toContain("minWidth: 44");
    for (const tag of buttonTags(selector)) {
      expect(hasTouchTarget(tag)).toBe(true);
    }
    expect(audio.code).toContain('testID="pref-lyrics-fallback"');
    expect(audio.code).toContain("lyricsFallbackEnabled");
  });

  test("Themes section handles an empty installed list and labels installed catalog themes", () => {
    const look = loadOwnedSettingsFile("SettingsSectionsLook.tsx").code;
    expect(look).toContain('testID="settings-themes-installed-empty"');
    expect(look).toContain("No installed themes yet. Pick one below to install it.");
    expect(look).toContain("installed={installedIds().includes(item().fallbackThemeId)}");
    expect(look).toContain("Installed");
  });

  test("Privacy Settings uses token colors, zero blur, HTTPS-only proxy controls and 44pt targets", () => {
    const privacy = loadOwnedSettingsFile("SettingsSectionsPrivacy.tsx");
    expect(privacy.code).toContain("settings-section-privacy");
    for (const marker of [
      'testID="pref-privacy-proxy-enabled"',
      'testID="pref-privacy-proxy-kind"',
      'testID="pref-privacy-proxy-url"',
      'testID="pref-privacy-proxy-test"',
      'testID="pref-sponsorblock"',
      'testID="pref-dearrow"',
      'testID="pref-watch-history-paused"',
      'testID="pref-local-only-history"',
      "PRIVACY_PROXY_KIND_OPTIONS",
      "isValidPrivacyInstanceUrl",
      "Test connection",
      "4-character SHA-256 prefix",
      "never leaves this device",
      "k-anonymous",
      "Pause watch history",
      "Local-only history mode",
      "SettingCard",
      "SettingRow",
      "SettingToggleRow",
    ]) {
      expect(privacy.code).toContain(marker);
    }
    expect(privacy.raw).toContain('placeholder="https://pipedapi.kavin.rocks"');
    expect(privacy.raw.toLowerCase()).not.toContain("blur");
    expect(privacy.code).not.toMatch(/backdropFilter|filter\s*:\s*["'][^"']*blur/);
    for (const tag of privacy.tags) {
      expect(hasTouchTarget(tag)).toBe(true);
    }
    // Interactive controls stay at or above 44pt: toggles use SettingToggleRow
    // (44pt switch), the URL input is height 44, and buttons declare 44pt.
    expect(privacy.code).toContain("SettingToggleRow");
    expect(privacy.code).toContain("minHeight: 44");
    expect(privacy.code).toContain("minWidth: 44");
    const inputStart = privacy.code.indexOf("<Input");
    expect(inputStart).toBeGreaterThan(-1);
    const inputTag = privacy.code.slice(inputStart, privacy.code.indexOf("/>", inputStart) + 2);
    expect(inputTag).toContain("height: 44");
    // Kind selector renders the three proxy modes from the shared option list.
    expect(privacy.code).toContain("pref-privacy-proxy-kind-");
    expect(privacy.code).toContain("option().label");
    expect(privacy.code).toContain("privacyProxyKind");
    expect(privacy.code).toContain("sponsorBlockEnabled");
    expect(privacy.code).toContain("deArrowEnabled");
    expect(privacy.code).toContain("watchHistoryPaused");
    expect(privacy.code).toContain("localOnlyHistoryMode");
  });
});


