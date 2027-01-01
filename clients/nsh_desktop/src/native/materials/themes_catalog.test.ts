import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { scanNoRawHex } from "../../../../../tools/check_no_raw_hex";
import {
  ALL_THEMES,
  findThemeById,
  resolveTheme,
  wcagContrastRatio as canonicalWcagContrastRatio,
  type EditorialPaletteId,
  type EditorialScheme,
  type SemanticTokens,
  type ThemeId,
} from "../../themes";
import { parseColorToRgba } from "../../kawarp_shader";
import { glassProps } from "./glass_policy";
import {
  THEME_CATEGORIES,
  THEMES_CATALOG,
  catalogThemeToResolvedTheme,
  filterCatalogThemes,
  getCatalogThemeById,
  getCatalogThemePreviewSwatch,
  searchCatalogThemes,
  verifyCatalogThemeContrast,
  type CatalogTheme,
  type ThemeCategory,
} from "./themes_catalog";

const CATALOG_SOURCE_PATH = join(import.meta.dir, "themes_catalog.ts");
const HEX_COLOR_VALUE_RE = /^#[0-9A-F]{6}$/;
const RAW_HEX_RE = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3})(?![0-9A-Za-z_])/;
const KEBAB_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const CORE_THEME_IDS: readonly ThemeId[] = [
  "studio",
  "paper",
  "nocturne",
  "sleeve",
  "blood",
  "dynamic-bg",
  "grayspin",
  "annie",
  "frotia",
  "everforest-dark",
  "daylight-paper",
];

const EXPECTED_CATEGORIES: readonly ThemeCategory[] = [
  "dark",
  "light",
  "amoled",
  "warm",
  "cool",
  "pastel",
  "neon",
  "vintage",
  "artwork-adaptive",
];

const EXPECTED_AERI_IDS: readonly string[] = [
  "aeri-dynamic-background",
  "aeri-signature",
  "aeri-classic",
  "aeri-apple-music",
  "aeri-apple-music-v3",
  "aeri-ad-nextgen",
  "aeri-wolfthee-bytm",
  "aeri-burn",
  "aeri-clarity",
  "aeri-colorful-vocals",
  "aeri-darky",
  "aeri-equal-tweaks",
  "aeri-eblp",
  "aeri-expressive",
  "aeri-fluent",
  "aeri-glassy-blur",
  "aeri-lucid",
  "aeri-lyric-glow",
  "aeri-material3",
  "aeri-minimal",
  "aeri-minimalism-music",
  "aeri-modern-player",
  "aeri-opacity-karaoke",
  "aeri-recover",
  "aeri-spicy-for-ytm",
  "aeri-spinning-record",
  "aeri-spotifont",
  "aeri-spotlight",
  "aeri-sustain",
  "aeri-youtube-tv",
];

const EXPECTED_CURATED_IDS: readonly string[] = [
  "linen-morning",
  "ceramic-mist",
  "matcha-paper",
  "cloud-editorial",
  "alabaster-studio",
  "ivory-journal",
  "sakura-bloom",
  "lavender-haze",
  "mint-sorbet",
  "peach-sorbet",
  "sky-cotton",
  "cyber-magenta",
  "electric-cyan",
  "acid-lime",
  "ultraviolet-pulse",
  "synthwave-dusk",
  "oled-obsidian",
  "oled-emerald",
  "oled-crimson",
  "amber-vinyl",
  "copper-ember",
  "honey-chai",
  "nordic-fjord",
  "glacier-slate",
  "midnight-indigo",
  "sepia-cassette",
  "kodak-gold",
  "velvet-gramophone",
  "prism-adaptive",
  "velvet-adaptive",
];

function baseResolveInput(theme: CatalogTheme) {
  return {
    appearanceMode: theme.polarity,
    systemPolarity: theme.polarity,
    customizer: { ...theme.preset, palette_id: "cobalt" as EditorialPaletteId },
    artworkPaletteId: "olive" as EditorialPaletteId,
    preferredRenderTier: "TierA:KawarpMesh" as const,
    opaqueFallback: false,
    reducedMotion: false,
  };
}


type RgbTuple = readonly [number, number, number];

function hexToRgbTuple(hex: string): RgbTuple {
  const parsed = Number.parseInt(hex.slice(1), 16);
  return [(parsed >> 16) & 255, (parsed >> 8) & 255, parsed & 255];
}

function srgbChannelToLinear(channel: number): number {
  const s = channel / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function relativeLuminanceFromRgb(rgb: RgbTuple): number {
  return (
    0.2126 * srgbChannelToLinear(rgb[0]) +
    0.7152 * srgbChannelToLinear(rgb[1]) +
    0.0722 * srgbChannelToLinear(rgb[2])
  );
}

function mixRgbTuple(a: RgbTuple, b: RgbTuple, t: number): RgbTuple {
  const k = Math.max(0, Math.min(1, t));
  return [
    Math.round(a[0] + (b[0] - a[0]) * k),
    Math.round(a[1] + (b[1] - a[1]) * k),
    Math.round(a[2] + (b[2] - a[2]) * k),
  ];
}

function wcagContrastRatio(lumaA: number, lumaB: number): number {
  const lighter = Math.max(lumaA, lumaB);
  const darker = Math.min(lumaA, lumaB);
  return (lighter + 0.05) / (darker + 0.05);
}



describe("catalog composition", () => {
  test("contains exactly 60 themes: 30 aeri-reference and 30 preet-curated", () => {
    expect(THEMES_CATALOG.length).toBe(60);
    const aeri = THEMES_CATALOG.filter((t) => t.origin === "aeri-reference");
    const curated = THEMES_CATALOG.filter((t) => t.origin === "preet-curated");
    expect(aeri.length).toBe(30);
    expect(curated.length).toBe(30);
    expect(aeri.map((t) => t.id).sort()).toEqual([...EXPECTED_AERI_IDS].sort());
    expect(curated.map((t) => t.id).sort()).toEqual([...EXPECTED_CURATED_IDS].sort());
  });

  test("catalog and every entry are frozen", () => {
    expect(Object.isFrozen(THEMES_CATALOG)).toBe(true);
    for (const theme of THEMES_CATALOG) {
      expect(Object.isFrozen(theme), theme.id).toBe(true);
      expect(Object.isFrozen(theme.tags), theme.id).toBe(true);
      expect(Object.isFrozen(theme.scheme), theme.id).toBe(true);
      expect(Object.isFrozen(theme.scheme.kawarp_seeds), theme.id).toBe(true);
    }
  });

  test("all ids are unique kebab-case and disjoint from the 11 core ThemeIds", () => {
    const ids = THEMES_CATALOG.map((t) => t.id);
    expect(new Set(ids).size).toBe(60);
    for (const id of ids) {
      expect(id, id).toMatch(KEBAB_RE);
      expect(CORE_THEME_IDS).not.toContain(id as ThemeId);
    }
    const all = new Set<string>(ALL_THEMES.map((t) => t.id));
    for (const id of ids) {
      expect(all.has(id), id).toBe(false);
    }
  });

  test("THEME_CATEGORIES exposes all 9 locked categories in order", () => {
    expect([...THEME_CATEGORIES]).toEqual([...EXPECTED_CATEGORIES]);
    expect(THEME_CATEGORIES.length).toBe(9);
  });

  test("every category has at least one theme", () => {
    for (const category of EXPECTED_CATEGORIES) {
      const matches = THEMES_CATALOG.filter((t) => t.category === category);
      expect(matches.length, category).toBeGreaterThanOrEqual(1);
    }
    const seen = new Set(THEMES_CATALOG.map((t) => t.category));
    expect([...seen].sort()).toEqual([...EXPECTED_CATEGORIES].sort());
  });

  test("polarity-matched fallback themes exist and support the catalog polarity", () => {
    for (const theme of THEMES_CATALOG) {
      if (theme.polarity === "dark") {
        expect(["nocturne", "studio"]).toContain(theme.fallbackThemeId);
      } else {
        expect(theme.fallbackThemeId).toBe("paper");
      }
      const fallback = findThemeById(theme.fallbackThemeId);
      expect(fallback.id).toBe(theme.fallbackThemeId);
      if (theme.polarity === "dark") {
        expect(fallback.hasDark).toBe(true);
      } else {
        expect(fallback.hasLight).toBe(true);
      }
    }
  });

  test("scheme colors are 6-digit uppercase hex and never contain raw literals", () => {
    for (const theme of THEMES_CATALOG) {
      const scheme = theme.scheme;
      const colors: string[] = [
        scheme.foundation,
        scheme.surface,
        scheme.elevated,
        scheme.ambient_primary,
        scheme.ambient_secondary,
        scheme.active_ink,
        scheme.ink_active,
        scheme.ink_near,
        scheme.ink_middle,
        scheme.ink_distant,
        scheme.accent_vivid,
        scheme.on_accent,
        scheme.focus,
        scheme.kawarp_seeds.top_left,
        scheme.kawarp_seeds.top_right,
        scheme.kawarp_seeds.bottom_left,
        scheme.kawarp_seeds.bottom_right,
      ];
      for (const color of colors) {
        expect(color, theme.id).toMatch(HEX_COLOR_VALUE_RE);
        expect(color).not.toMatch(/NaN/);
      }
      expect(scheme.active_ink).toBe(scheme.ink_active);
      expect(scheme.dim_factor).toBeGreaterThan(0);
      expect(scheme.dim_factor).toBeLessThanOrEqual(1);
    }
  });
});

describe("WCAG 2.1 contrast derivation", () => {
  test("every catalog theme satisfies all solid ink and accent thresholds", () => {
    for (const theme of THEMES_CATALOG) {
      const report = verifyCatalogThemeContrast(theme);
      const label = theme.id;
      expect(report.ok, label).toBe(true);
      expect(report.active, label).toBeGreaterThanOrEqual(9.0);
      expect(report.near, label).toBeGreaterThanOrEqual(7.0);
      expect(report.middle, label).toBeGreaterThanOrEqual(5.5);
      expect(report.distant, label).toBeGreaterThanOrEqual(4.5);
      expect(report.accentOnAccent, label).toBeGreaterThanOrEqual(4.5);
      expect(theme.scheme.active_ink, label).toBe(theme.scheme.ink_active);
      expect(report.worstBgLuma, label).toBeGreaterThanOrEqual(0);
      expect(report.worstBgLuma, label).toBeLessThanOrEqual(1);
    }
  });

  test("worst-case background luminance stays on the correct polarity side", () => {
    for (const theme of THEMES_CATALOG) {
      const { worstBgLuma } = verifyCatalogThemeContrast(theme);
      if (theme.polarity === "dark") {
        expect(worstBgLuma, theme.id).toBeLessThan(0.06);
      } else {
        expect(worstBgLuma, theme.id).toBeGreaterThan(0.4);
      }
    }
  });

  test("ink ramp descends in contrast from active to distant", () => {
    for (const theme of THEMES_CATALOG) {
      const report = verifyCatalogThemeContrast(theme);
      expect(report.active, theme.id).toBeGreaterThanOrEqual(report.near);
      expect(report.near, theme.id).toBeGreaterThanOrEqual(report.middle);
      expect(report.middle, theme.id).toBeGreaterThanOrEqual(report.distant);
    }
  });

  test("solid opaque InkRamp tokens clear 4.5:1 against independently computed worst-case backgrounds", () => {
    for (const theme of THEMES_CATALOG) {
      const scheme = theme.scheme;
      const foundation = hexToRgbTuple(scheme.foundation);
      const surface = hexToRgbTuple(scheme.surface);
      const elevated = hexToRgbTuple(scheme.elevated);
      const seeds = [
        scheme.kawarp_seeds.top_left,
        scheme.kawarp_seeds.top_right,
        scheme.kawarp_seeds.bottom_left,
        scheme.kawarp_seeds.bottom_right,
      ].map(hexToRgbTuple);
      const dimmedSeeds = seeds.map((seed) =>
        mixRgbTuple(foundation, seed, 1 - scheme.dim_factor),
      );
      const backgroundLumas = [foundation, surface, elevated, ...dimmedSeeds].map(
        relativeLuminanceFromRgb,
      );
      const worstBgLuma =
        theme.polarity === "dark"
          ? Math.max(...backgroundLumas)
          : Math.min(...backgroundLumas);

      const inkRamp = [
        ["active_ink", scheme.active_ink],
        ["ink_active", scheme.ink_active],
        ["ink_near", scheme.ink_near],
        ["ink_middle", scheme.ink_middle],
        ["ink_distant", scheme.ink_distant],
      ] as const;

      for (const [token, hex] of inkRamp) {
        // 100%-opacity solid ink: exactly six uppercase hex digits, never #RRGGBBAA or rgba().
        expect(hex, `${theme.id}:${token}`).toMatch(HEX_COLOR_VALUE_RE);
        expect(hex, `${theme.id}:${token}`).not.toMatch(/^#[0-9A-F]{8}$/);
        const ratio = wcagContrastRatio(relativeLuminanceFromRgb(hexToRgbTuple(hex)), worstBgLuma);
        expect(Number.isFinite(ratio), `${theme.id}:${token}`).toBe(true);
        expect(ratio, `${theme.id}:${token}`).toBeGreaterThanOrEqual(4.5);
      }

      const contrastOf = (hex: string): number =>
        wcagContrastRatio(relativeLuminanceFromRgb(hexToRgbTuple(hex)), worstBgLuma);
      expect(contrastOf(scheme.active_ink), theme.id).toBeGreaterThanOrEqual(9.0);
      expect(contrastOf(scheme.ink_near), theme.id).toBeGreaterThanOrEqual(7.0);
      expect(contrastOf(scheme.ink_middle), theme.id).toBeGreaterThanOrEqual(5.5);
      expect(contrastOf(scheme.ink_distant), theme.id).toBeGreaterThanOrEqual(4.5);

      // The catalog verifier must not disagree with the independent WCAG calculation.
      const report = verifyCatalogThemeContrast(theme);
      expect(report.ok, theme.id).toBe(true);
      expect(Math.abs(worstBgLuma - report.worstBgLuma), theme.id).toBeLessThan(1e-12);
      expect(Math.abs(contrastOf(scheme.ink_active) - report.active), theme.id).toBeLessThan(1e-9);
      expect(Math.abs(contrastOf(scheme.ink_near) - report.near), theme.id).toBeLessThan(1e-9);
      expect(Math.abs(contrastOf(scheme.ink_middle) - report.middle), theme.id).toBeLessThan(1e-9);
      expect(Math.abs(contrastOf(scheme.ink_distant) - report.distant), theme.id).toBeLessThan(1e-9);
    }
  });
});

describe("lookup, filtering and search", () => {
  test("getCatalogThemeById resolves known ids and returns null for unknown ids", () => {
    const aeri = getCatalogThemeById("aeri-signature");
    expect(aeri).not.toBeNull();
    expect(aeri?.name).toBe("Aeri");
    expect(aeri?.origin).toBe("aeri-reference");
    const curated = getCatalogThemeById("linen-morning");
    expect(curated?.name).toBe("Linen Morning");
    expect(curated?.category).toBe("light");
    expect(getCatalogThemeById("  LINEN-MORNING  ")?.id).toBe("linen-morning");
    expect(getCatalogThemeById("not-a-real-theme")).toBeNull();
    expect(getCatalogThemeById("")).toBeNull();
  });

  test("filterCatalogThemes filters by category and query", () => {
    expect(filterCatalogThemes("all").length).toBe(60);
    for (const category of EXPECTED_CATEGORIES) {
      const list = filterCatalogThemes(category);
      expect(list.length, category).toBeGreaterThanOrEqual(1);
      for (const theme of list) {
        expect(theme.category).toBe(category);
      }
    }
    const light = filterCatalogThemes("light");
    expect(light.length).toBe(6);
    const filtered = filterCatalogThemes("light", "linen");
    expect(filtered.map((t) => t.id)).toEqual(["linen-morning"]);
    expect(filterCatalogThemes("pastel", "linen").length).toBe(0);
    expect(filterCatalogThemes("neon", "neon").length).toBe(
      THEMES_CATALOG.filter((t) => t.category === "neon").length,
    );
    expect(filterCatalogThemes("all", "   ").length).toBe(60);
  });

  test("searchCatalogThemes searches id, name, description, tags and category", () => {
    expect(searchCatalogThemes("").length).toBe(60);
    expect(searchCatalogThemes("   ").length).toBe(60);
    expect(searchCatalogThemes("amoled").length).toBe(
      THEMES_CATALOG.filter((t) => t.category === "amoled").length,
    );
    expect(searchCatalogThemes("sakura").map((t) => t.id)).toContain("sakura-bloom");
    expect(searchCatalogThemes("aurora").map((t) => t.id)).toContain("aeri-spotlight");
    expect(searchCatalogThemes("artwork").length).toBeGreaterThanOrEqual(8);
    expect(searchCatalogThemes("zzzz-no-match").length).toBe(0);
  });
});

describe("catalogThemeToResolvedTheme", () => {
  test("clears palette_id overrides, overlays the catalog scheme, and matches polarity", () => {
    for (const theme of THEMES_CATALOG) {
      const input = baseResolveInput(theme);
      const resolved = catalogThemeToResolvedTheme(theme, input);
      const scheme: EditorialScheme = theme.scheme;
      expect(resolved.customizer.palette_id, theme.id).toBeNull();
      expect(resolved.polarity, theme.id).toBe(theme.polarity);
      expect(resolved.paletteId, theme.id).toBe(theme.defaultPaletteId);
      expect(resolved.tokens.foundation, theme.id).toBe(scheme.foundation);
      expect(resolved.tokens.surface, theme.id).toBe(scheme.surface);
      expect(resolved.tokens.elevated, theme.id).toBe(scheme.elevated);
      expect(resolved.tokens.accent_vivid, theme.id).toBe(scheme.accent_vivid);
      expect(resolved.tokens.on_accent, theme.id).toBe(scheme.on_accent);
      expect(resolved.tokens.focus, theme.id).toBe(scheme.focus);
      expect(resolved.tokens.active_ink, theme.id).toBe(scheme.active_ink);
      expect(resolved.tokens.ink_active, theme.id).toBe(scheme.ink_active);
      expect(resolved.tokens.ink_near, theme.id).toBe(scheme.ink_near);
      expect(resolved.tokens.ink_middle, theme.id).toBe(scheme.ink_middle);
      expect(resolved.tokens.ink_distant, theme.id).toBe(scheme.ink_distant);
      expect(resolved.tokens.ambient_primary, theme.id).toBe(scheme.ambient_primary);
      expect(resolved.tokens.ambient_secondary, theme.id).toBe(scheme.ambient_secondary);
      expect(resolved.tokens.kawarp_seeds, theme.id).toEqual(scheme.kawarp_seeds);
      expect(resolved.tokens.reading_luma_bound, theme.id).toBe(scheme.reading_luma_bound);
      expect(resolved.theme.name, theme.id).toBe(theme.name);
      expect(resolved.theme.id, theme.id).toBe(theme.fallbackThemeId);
      expect(resolved.theme.artworkReactive, theme.id).toBe(theme.artworkReactive);
      expect(resolved.theme.defaultPaletteId, theme.id).toBe(theme.defaultPaletteId);
      expect(resolved.ambientBackdrop.length, theme.id).toBeGreaterThan(0);
      expect(resolved.immersiveBackdrop.length, theme.id).toBeGreaterThan(0);
    }
  });

  test("catalog polarity wins even when input appearance conflicts", () => {
    const light = getCatalogThemeById("linen-morning");
    expect(light).not.toBeNull();
    if (!light) return;
    const resolvedLight = catalogThemeToResolvedTheme(light, {
      ...baseResolveInput(light),
      appearanceMode: "dark",
      systemPolarity: "dark",
    });
    expect(resolvedLight.polarity).toBe("light");
    expect(resolvedLight.tokens.foundation).toBe(light.scheme.foundation);

    const dark = getCatalogThemeById("aeri-signature");
    expect(dark).not.toBeNull();
    if (!dark) return;
    const resolvedDark = catalogThemeToResolvedTheme(dark, {
      ...baseResolveInput(dark),
      appearanceMode: "light",
      systemPolarity: "light",
    });
    expect(resolvedDark.polarity).toBe("dark");
    expect(resolvedDark.tokens.foundation).toBe(dark.scheme.foundation);
  });

  test("prior palette_id never silences the catalog scheme", () => {
    const theme = getCatalogThemeById("midnight-indigo");
    expect(theme).not.toBeNull();
    if (!theme) return;
    const resolved = catalogThemeToResolvedTheme(theme, {
      ...baseResolveInput(theme),
      customizer: { ...theme.preset, palette_id: "terracotta" },
    });
    expect(resolved.customizer.palette_id).toBeNull();
    expect(resolved.tokens.foundation).toBe(theme.scheme.foundation);
    expect(resolved.tokens.ambient_primary).toBe(theme.scheme.ambient_primary);
    expect(resolved.tokens.accent_vivid).toBe(theme.scheme.accent_vivid);
    expect(resolved.paletteId).toBe(theme.defaultPaletteId);
  });
});

describe("getCatalogThemePreviewSwatch", () => {
  test("returns scheme colors, polarity, and matte flag for every theme", () => {
    for (const theme of THEMES_CATALOG) {
      const swatch = getCatalogThemePreviewSwatch(theme);
      expect(swatch.foundation, theme.id).toBe(theme.scheme.foundation);
      expect(swatch.surface, theme.id).toBe(theme.scheme.surface);
      expect(swatch.elevated, theme.id).toBe(theme.scheme.elevated);
      expect(swatch.accent, theme.id).toBe(theme.scheme.accent_vivid);
      expect(swatch.ink, theme.id).toBe(theme.scheme.ink_active);
      expect(swatch.inkSecondary, theme.id).toBe(theme.scheme.ink_near);
      expect(swatch.ambientPrimary, theme.id).toBe(theme.scheme.ambient_primary);
      expect(swatch.ambientSecondary, theme.id).toBe(theme.scheme.ambient_secondary);
      expect(swatch.polarity, theme.id).toBe(theme.polarity);
      expect(typeof swatch.isMatte, theme.id).toBe("boolean");
      if (theme.animatedPreset === "static") {
        expect(swatch.isMatte, theme.id).toBe(true);
      }
    }
  });
});

describe("matte-theme zero-blur invariant", () => {
  test("every matte catalog theme resolves to blur-free glass with no native backdrop or glass effect", () => {
    const matteThemes = THEMES_CATALOG.filter(
      (theme) => getCatalogThemePreviewSwatch(theme).isMatte,
    );
    expect(matteThemes.length).toBeGreaterThan(0);

    for (const theme of matteThemes) {
      expect(theme.animatedPreset, theme.id).toBe("static");
      expect(theme.preset.glass.enabled, theme.id).toBe(false);
      expect(theme.preset.glass.strength, theme.id).toBe(0);

      const resolved = catalogThemeToResolvedTheme(theme, baseResolveInput(theme));
      const layers = Object.values(resolved.glass);
      expect(layers.length, theme.id).toBeGreaterThan(0);

      for (const material of layers) {
        const label = `${theme.id}:${material.layer}`;
        expect(material.frostActive, label).toBe(false);
        expect(material.blurDp, label).toBe(0);

        const props = glassProps(resolved, material.layer, 12, undefined, {
          os: "macos",
          version: "26.0",
        });
        expect(props.ios, label).toBeUndefined();
        expect(props.windows, label).toBeUndefined();
        expect(props.style.backdropFilter, label).toBeUndefined();
        expect(props.style.glassEffect, label).toBeUndefined();
        expect(props.style.glassTintColor, label).toBeUndefined();
        expect(props.style.backgroundColor, label).toBe(
          parseColorToRgba(resolved.tokens.surface, 0.95),
        );
      }
    }
  });

  test("static themes are the only matte themes and non-matte themes keep frost blur active", () => {
    for (const theme of THEMES_CATALOG) {
      const swatch = getCatalogThemePreviewSwatch(theme);
      if (theme.animatedPreset === "static") {
        expect(swatch.isMatte, theme.id).toBe(true);
      } else {
        expect(swatch.isMatte, theme.id).toBe(false);
        const resolved = catalogThemeToResolvedTheme(theme, baseResolveInput(theme));
        expect(resolved.glass.Dock.frostActive, theme.id).toBe(true);
        expect(resolved.glass.Dock.blurDp, theme.id).toBeGreaterThan(0);
      }
    }
  });
});

describe("static hygiene", () => {
  const source = readFileSync(CATALOG_SOURCE_PATH, "utf8");

  test("themes_catalog.ts contains zero raw hex color literals anywhere", () => {
    expect(source.length).toBeGreaterThan(1000);
    expect(source.match(new RegExp(RAW_HEX_RE.source, "g")) ?? []).toEqual([]);
    expect(scanNoRawHex(source, CATALOG_SOURCE_PATH)).toEqual([]);
  });

  test("themes_catalog.ts has zero nsh imports", () => {
    expect(source).not.toMatch(/from\s+["']nsh["']/);
    expect(source).not.toMatch(/from\s+["']nsh\//);
    expect(source).not.toMatch(/import\s*\(\s*["']nsh["']\s*\)/);
  });
});


describe("resolved theme contrast across all core and catalog themes", () => {
  const INK_TOKENS = ["ink_active", "ink_near", "ink_middle", "ink_distant"] as const;

  function contrastOf(hexA: string, hexB: string): number {
    return wcagContrastRatio(
      relativeLuminanceFromRgb(hexToRgbTuple(hexA)),
      relativeLuminanceFromRgb(hexToRgbTuple(hexB)),
    );
  }

  test("every core theme's resolved tokens clear 4.5:1 on all opaque surfaces", () => {
    for (const theme of ALL_THEMES) {
      const modes: readonly ("dark" | "light")[] = [];
      if (theme.hasDark) modes.push("dark");
      if (theme.hasLight) modes.push("light");
      for (const mode of modes) {
        const resolved = resolveTheme({
          themeId: theme.id,
          appearanceMode: mode,
          systemPolarity: mode,
          customizer: { ...theme.preset, appearance: mode },
          artworkPaletteId: null,
          preferredRenderTier: "TierA:KawarpMesh",
          opaqueFallback: false,
          reducedMotion: false,
        });
        const tokens = resolved.tokens;
        const surfaces = {
          foundation: tokens.foundation,
          surface: tokens.surface,
          elevated: tokens.elevated,
          card: tokens.card,
          popover: tokens.popover,
        };
        for (const [surfaceName, bg] of Object.entries(surfaces)) {
          expect(bg, `${theme.id}:${mode}:${surfaceName}`).toMatch(HEX_COLOR_VALUE_RE);
          for (const ink of INK_TOKENS) {
            expect(
              contrastOf(tokens[ink], bg),
              `${theme.id}:${mode}:${surfaceName}:${ink}`,
            ).toBeGreaterThanOrEqual(4.5);
          }
        }
        expect(
          contrastOf(tokens.accent_vivid, tokens.on_accent),
          `${theme.id}:${mode}:accent`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  test("Wave 8 beauty gate: preview swatch ink clears 4.5:1 on every catalog theme surface", () => {
    for (const theme of THEMES_CATALOG) {
      const swatch = getCatalogThemePreviewSwatch(theme);
      const surfaces = [swatch.foundation, swatch.surface, swatch.elevated];
      for (const bg of surfaces) {
        expect(bg, theme.id).toMatch(HEX_COLOR_VALUE_RE);
        expect(contrastOf(swatch.ink, bg), `${theme.id}:swatch-ink`).toBeGreaterThanOrEqual(4.5);
        expect(contrastOf(swatch.inkSecondary, bg), `${theme.id}:swatch-ink-secondary`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  test("Wave 8 beauty gate: every core and catalog theme clears 4.5:1 for all solid ink tokens", () => {
    let coreModesChecked = 0;
    let minCoreRatio = Number.POSITIVE_INFINITY;
    for (const theme of ALL_THEMES) {
      const modes: readonly ("dark" | "light")[] = [];
      if (theme.hasDark) modes.push("dark");
      if (theme.hasLight) modes.push("light");
      for (const mode of modes) {
        coreModesChecked += 1;
        const resolved = resolveTheme({
          themeId: theme.id,
          appearanceMode: mode,
          systemPolarity: mode,
          customizer: { ...theme.preset, appearance: mode },
          artworkPaletteId: null,
          preferredRenderTier: "TierA:KawarpMesh",
          opaqueFallback: false,
          reducedMotion: false,
        });
        const tokens = resolved.tokens;
        for (const bg of [tokens.foundation, tokens.surface, tokens.elevated, tokens.card, tokens.popover]) {
          for (const ink of INK_TOKENS) {
            const ratio = contrastOf(tokens[ink], bg);
            minCoreRatio = Math.min(minCoreRatio, ratio);
            expect(ratio, `${theme.id}:${mode}:${ink}`).toBeGreaterThanOrEqual(4.5);
          }
        }
      }
    }
    expect(coreModesChecked).toBeGreaterThanOrEqual(ALL_THEMES.length);

    let minCatalogRatio = Number.POSITIVE_INFINITY;
    for (const theme of THEMES_CATALOG) {
      const resolved = catalogThemeToResolvedTheme(theme, baseResolveInput(theme));
      const tokens = resolved.tokens;
      for (const bg of [tokens.foundation, tokens.surface, tokens.elevated]) {
        for (const ink of INK_TOKENS) {
          const ratio = contrastOf(tokens[ink], bg);
          minCatalogRatio = Math.min(minCatalogRatio, ratio);
          expect(ratio, `${theme.id}:${ink}`).toBeGreaterThanOrEqual(4.5);
        }
      }
      const accentRatio = contrastOf(tokens.accent_vivid, tokens.on_accent);
      minCatalogRatio = Math.min(minCatalogRatio, accentRatio);
      expect(accentRatio, `${theme.id}:accent`).toBeGreaterThanOrEqual(4.5);
    }
    expect(minCoreRatio).toBeGreaterThanOrEqual(4.5);
    expect(minCatalogRatio).toBeGreaterThanOrEqual(4.5);
  });

  test("every catalog theme's resolved tokens clear 4.5:1 on foundation, surface, and elevated", () => {
    for (const theme of THEMES_CATALOG) {
      const resolved = catalogThemeToResolvedTheme(theme, baseResolveInput(theme));
      const tokens = resolved.tokens;
      const surfaces = {
        foundation: tokens.foundation,
        surface: tokens.surface,
        elevated: tokens.elevated,
      };
      for (const [surfaceName, bg] of Object.entries(surfaces)) {
        expect(bg, `${theme.id}:${surfaceName}`).toMatch(HEX_COLOR_VALUE_RE);
        for (const ink of INK_TOKENS) {
          expect(
            contrastOf(tokens[ink], bg),
            `${theme.id}:${surfaceName}:${ink}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
      expect(
        contrastOf(tokens.accent_vivid, tokens.on_accent),
        `${theme.id}:accent`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("catalog lookup O(1) consistency and benchmark across all 60 themes", () => {
  const catalogById = new Map(THEMES_CATALOG.map((theme) => [theme.id, theme]));

  test("the catalog ids match the canonical 30 aeri + 30 curated order exactly", () => {
    expect(THEMES_CATALOG.map((t) => t.id)).toEqual([
      ...EXPECTED_AERI_IDS,
      ...EXPECTED_CURATED_IDS,
    ]);
    expect(catalogById.size).toBe(60);
  });

  test("every catalog theme resolves through the O(1) index oracle by exact reference", () => {
    expect(THEMES_CATALOG.length).toBe(60);
    for (const theme of THEMES_CATALOG) {
      const resolved = getCatalogThemeById(theme.id);
      expect(resolved, theme.id).toBe(catalogById.get(theme.id));
      expect(resolved, theme.id).toBe(theme);
      expect(resolved?.id, theme.id).toBe(theme.id);
      expect(resolved?.origin, theme.id).toBe(theme.origin);
      expect(resolved?.category, theme.id).toBe(theme.category);
      expect(resolved?.polarity, theme.id).toBe(theme.polarity);
    }
  });

  test("normalized lookups for every theme are collision-free and resolve identically", () => {
    const normalizedKeys = new Set<string>();
    for (const theme of THEMES_CATALOG) {
      const key = theme.id.trim().toLowerCase();
      expect(normalizedKeys.has(key), theme.id).toBe(false);
      normalizedKeys.add(key);
      for (const variant of [theme.id, theme.id.toUpperCase(), `  ${theme.id}  `, `\t${theme.id.toUpperCase()}\n`]) {
        const resolved = getCatalogThemeById(variant);
        expect(resolved, `${theme.id}:${JSON.stringify(variant)}`).toBe(theme);
      }
    }
    expect(normalizedKeys.size).toBe(60);
    expect(getCatalogThemeById("   ")).toBeNull();
    expect(getCatalogThemeById(`${THEMES_CATALOG[0].id}-unknown`)).toBeNull();
    expect(getCatalogThemeById(`unknown-${THEMES_CATALOG[59].id}`)).toBeNull();
  });

  test("catalog integrity invariants hold for all 60 themes", () => {
    const categorySet = new Set<string>(THEME_CATEGORIES);
    for (const theme of THEMES_CATALOG) {
      const label = theme.id;
      expect(theme.id, label).toMatch(KEBAB_RE);
      expect(theme.name.trim().length, label).toBeGreaterThan(0);
      expect(theme.author.trim().length, label).toBeGreaterThan(0);
      expect(theme.description.trim().length, label).toBeGreaterThan(0);
      expect(categorySet.has(theme.category), label).toBe(true);
      expect(theme.tags.length, label).toBeGreaterThan(0);
      expect(new Set(theme.tags).size, label).toBe(theme.tags.length);
      for (const tag of theme.tags) {
        expect(tag, `${label}:${tag}`).toBe(tag.toLowerCase().trim());
        expect(tag.length, `${label}:${tag}`).toBeGreaterThan(0);
      }
      expect(typeof theme.artworkReactive, label).toBe("boolean");
      if (theme.category === "artwork-adaptive") {
        expect(theme.artworkReactive, label).toBe(true);
      }
      expect(theme.preset.appearance, label).toBe(theme.polarity);
      expect(verifyCatalogThemeContrast(theme).ok, label).toBe(true);
    }
  });

  test("per-theme lookup latency stays inside the O(1) budget for every catalog entry", () => {
    const LOOKUPS_PER_THEME = 1_000;
    const BUDGET_MS_PER_THEME = 100;
    // Warm up the JIT and verify every id before measuring.
    for (const theme of THEMES_CATALOG) {
      expect(getCatalogThemeById(theme.id)).toBe(theme);
    }
    let slowestTheme = "";
    let slowestMs = 0;
    for (const theme of THEMES_CATALOG) {
      const started = performance.now();
      let hits = 0;
      for (let i = 0; i < LOOKUPS_PER_THEME; i += 1) {
        if (getCatalogThemeById(theme.id) === theme) hits += 1;
      }
      const elapsedMs = performance.now() - started;
      expect(hits, theme.id).toBe(LOOKUPS_PER_THEME);
      expect(elapsedMs, theme.id).toBeLessThan(BUDGET_MS_PER_THEME);
      if (elapsedMs > slowestMs) {
        slowestMs = elapsedMs;
        slowestTheme = theme.id;
      }
    }
    expect(slowestTheme.length).toBeGreaterThan(0);
    expect(slowestMs).toBeGreaterThanOrEqual(0);
  });

  test("full-catalog lookup sweep benchmark finishes within budget", () => {
    const SWEEPS = 5_000;
    const TOTAL_LOOKUPS = SWEEPS * THEMES_CATALOG.length;
    const BUDGET_MS = 1_500;
    const ids = THEMES_CATALOG.map((t) => t.id);
    const started = performance.now();
    let hits = 0;
    for (let sweep = 0; sweep < SWEEPS; sweep += 1) {
      for (const id of ids) {
        if (getCatalogThemeById(id) !== null) hits += 1;
      }
    }
    const elapsedMs = performance.now() - started;
    expect(hits).toBe(TOTAL_LOOKUPS);
    expect(elapsedMs).toBeLessThan(BUDGET_MS);
    const perLookupMicros = (elapsedMs * 1_000) / TOTAL_LOOKUPS;
    expect(Number.isFinite(perLookupMicros)).toBe(true);
    expect(perLookupMicros).toBeLessThan(25);
  });
});

describe("Wave 14 a11y: primary/secondary ink across every dark & light theme", () => {
  const PRIMARY_INK = "ink_active" as const;
  const SECONDARY_INK = "ink_near" as const;
  const OPAQUE_SURFACES = ["foundation", "surface", "elevated", "card", "popover"] as const;
  const SOLID_INK_KEYS = ["ink_active", "ink_near", "ink_middle", "ink_distant"] as const;

  type ThemedEntry = {
    readonly label: string;
    readonly polarity: "dark" | "light";
    readonly tokens: SemanticTokens;
  };

  function localContrast(ink: string, bg: string): number {
    return wcagContrastRatio(
      relativeLuminanceFromRgb(hexToRgbTuple(ink)),
      relativeLuminanceFromRgb(hexToRgbTuple(bg)),
    );
  }

  function collectThemeEntries(): ThemedEntry[] {
    const entries: ThemedEntry[] = [];
    for (const theme of ALL_THEMES) {
      const modes: ("dark" | "light")[] = [];
      if (theme.hasDark) modes.push("dark");
      if (theme.hasLight) modes.push("light");
      for (const mode of modes) {
        const resolved = resolveTheme({
          themeId: theme.id,
          appearanceMode: mode,
          systemPolarity: mode,
          customizer: { ...theme.preset, appearance: mode },
          artworkPaletteId: null,
          preferredRenderTier: "TierA:KawarpMesh",
          opaqueFallback: false,
          reducedMotion: false,
        });
        expect(resolved.polarity, `${theme.id}:${mode}`).toBe(mode);
        entries.push({
          label: `core:${theme.id}:${mode}`,
          polarity: resolved.polarity,
          tokens: resolved.tokens,
        });
      }
    }
    for (const theme of THEMES_CATALOG) {
      const resolved = catalogThemeToResolvedTheme(theme, baseResolveInput(theme));
      expect(resolved.polarity, `catalog:${theme.id}`).toBe(theme.polarity);
      entries.push({
        label: `catalog:${theme.id}`,
        polarity: resolved.polarity,
        tokens: resolved.tokens,
      });
    }
    return entries;
  }

  test("every dark and light theme keeps primary and secondary ink >= 4.5:1 on all opaque surfaces", () => {
    const entries = collectThemeEntries();
    const darkEntries = entries.filter((entry) => entry.polarity === "dark");
    const lightEntries = entries.filter((entry) => entry.polarity === "light");
    // Both polarities must be represented across core themes and the catalog.
    expect(darkEntries.length).toBeGreaterThanOrEqual(
      ALL_THEMES.filter((theme) => theme.hasDark).length +
        THEMES_CATALOG.filter((theme) => theme.polarity === "dark").length,
    );
    expect(lightEntries.length).toBeGreaterThanOrEqual(
      ALL_THEMES.filter((theme) => theme.hasLight).length +
        THEMES_CATALOG.filter((theme) => theme.polarity === "light").length,
    );
    expect(darkEntries.some((entry) => entry.label.startsWith("core:"))).toBe(true);
    expect(lightEntries.some((entry) => entry.label.startsWith("core:"))).toBe(true);
    expect(darkEntries.some((entry) => entry.label.startsWith("catalog:"))).toBe(true);
    expect(lightEntries.some((entry) => entry.label.startsWith("catalog:"))).toBe(true);

    for (const entry of entries) {
      const inks = [
        ["primary", entry.tokens[PRIMARY_INK]],
        ["secondary", entry.tokens[SECONDARY_INK]],
      ] as const;
      for (const [role, ink] of inks) {
        // 100%-opacity solid ink: six uppercase hex digits, never alpha/translucent.
        expect(ink, `${entry.label}:${role}`).toMatch(HEX_COLOR_VALUE_RE);
        expect(ink, `${entry.label}:${role}`).not.toMatch(/^#[0-9A-F]{8}$/);
        for (const surface of OPAQUE_SURFACES) {
          const bg = entry.tokens[surface];
          const locator = `${entry.label}:${surface}:${role}`;
          expect(bg, `${entry.label}:${surface}`).toMatch(HEX_COLOR_VALUE_RE);
          const ratio = localContrast(ink, bg);
          expect(Number.isFinite(ratio), locator).toBe(true);
          expect(ratio, locator).toBeGreaterThanOrEqual(4.5);
          // The canonical themes.ts WCAG engine must agree with the independent test math.
          expect(
            Math.abs(ratio - canonicalWcagContrastRatio(ink, bg)),
            locator,
          ).toBeLessThan(1e-9);
        }
      }
    }
  });

  test("high-contrast check: primary ink clears WCAG AAA 7:1 and secondary ink clears AA 4.5:1 everywhere", () => {
    const entries = collectThemeEntries();
    let minimumPrimary = Number.POSITIVE_INFINITY;
    let minimumSecondary = Number.POSITIVE_INFINITY;
    for (const entry of entries) {
      for (const surface of OPAQUE_SURFACES) {
        const bg = entry.tokens[surface];
        const primaryRatio = localContrast(entry.tokens[PRIMARY_INK], bg);
        const secondaryRatio = localContrast(entry.tokens[SECONDARY_INK], bg);
        minimumPrimary = Math.min(minimumPrimary, primaryRatio);
        minimumSecondary = Math.min(minimumSecondary, secondaryRatio);
        expect(
          primaryRatio,
          `${entry.label}:${surface}:primary-AAA`,
        ).toBeGreaterThanOrEqual(7.0);
        expect(
          secondaryRatio,
          `${entry.label}:${surface}:secondary-AA`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
    expect(Number.isFinite(minimumPrimary)).toBe(true);
    expect(Number.isFinite(minimumSecondary)).toBe(true);
    expect(minimumPrimary).toBeGreaterThanOrEqual(7.0);
    expect(minimumSecondary).toBeGreaterThanOrEqual(4.5);
  });

  test("high-contrast Blood theme clears 7:1 for primary and secondary ink in both dark and light", () => {
    const blood = ALL_THEMES.find((theme) => theme.id === "blood");
    expect(blood).toBeDefined();
    if (!blood) return;
    expect(blood.hasDark).toBe(true);
    expect(blood.hasLight).toBe(true);

    for (const mode of ["dark", "light"] as const) {
      const resolved = resolveTheme({
        themeId: "blood",
        appearanceMode: mode,
        systemPolarity: mode,
        customizer: { ...blood.preset, appearance: mode },
        artworkPaletteId: null,
        preferredRenderTier: "TierA:KawarpMesh",
        opaqueFallback: false,
        reducedMotion: false,
      });
      expect(resolved.polarity, `blood:${mode}`).toBe(mode);
      const tokens = resolved.tokens;
      for (const surface of OPAQUE_SURFACES) {
        const bg = tokens[surface];
        expect(bg, `blood:${mode}:${surface}`).toMatch(HEX_COLOR_VALUE_RE);
        expect(
          localContrast(tokens[PRIMARY_INK], bg),
          `blood:${mode}:${surface}:primary`,
        ).toBeGreaterThanOrEqual(7.0);
        expect(
          localContrast(tokens[SECONDARY_INK], bg),
          `blood:${mode}:${surface}:secondary`,
        ).toBeGreaterThanOrEqual(7.0);
        for (const inkKey of SOLID_INK_KEYS) {
          expect(
            localContrast(tokens[inkKey], bg),
            `blood:${mode}:${surface}:${inkKey}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });
});

describe("Wave 9 beauty gate: matte zero-blur and solid InkRamp sweep", () => {
  test("all 60 catalog themes keep 100%-opacity InkRamp >= 4.5:1 across opaque fallback and reduced motion", () => {
    for (const theme of THEMES_CATALOG) {
      for (const flag of [
        { opaqueFallback: false, reducedMotion: false },
        { opaqueFallback: true, reducedMotion: false },
        { opaqueFallback: false, reducedMotion: true },
        { opaqueFallback: true, reducedMotion: true },
      ] as const) {
        const resolved = catalogThemeToResolvedTheme(theme, {
          ...baseResolveInput(theme),
          opaqueFallback: flag.opaqueFallback,
          reducedMotion: flag.reducedMotion,
        });
        const tokens = resolved.tokens;
        const label = `${theme.id}:opaque=${flag.opaqueFallback}:rm=${flag.reducedMotion}`;

        // Matte or opaque-fallback themes must never emit blur or glass effects.
        if (
          getCatalogThemePreviewSwatch(theme).isMatte ||
          flag.opaqueFallback
        ) {
          for (const material of Object.values(resolved.glass)) {
            expect(material.frostActive, `${label}:${material.layer}`).toBe(false);
            expect(material.blurDp, `${label}:${material.layer}`).toBe(0);
            const props = glassProps(resolved, material.layer, 12, undefined, {
              os: "macos",
              version: "26.0",
            });
            expect(props.style.backdropFilter, `${label}:${material.layer}`).toBeUndefined();
            expect(props.style.glassEffect, `${label}:${material.layer}`).toBeUndefined();
            expect(props.style.glassTintColor, `${label}:${material.layer}`).toBeUndefined();
          }
        }

        // Solid 100%-opacity InkRamp >= 4.5:1 on foundation, surface, and elevated.
        for (const inkKey of ["active_ink", "ink_active", "ink_near", "ink_middle", "ink_distant"] as const) {
          const ink = tokens[inkKey];
          expect(ink, `${label}:${inkKey}`).toMatch(HEX_COLOR_VALUE_RE);
          for (const bgKey of ["foundation", "surface", "elevated"] as const) {
            const bg = tokens[bgKey];
            const ratio = wcagContrastRatio(
              relativeLuminanceFromRgb(hexToRgbTuple(ink)),
              relativeLuminanceFromRgb(hexToRgbTuple(bg)),
            );
            expect(ratio, `${label}:${inkKey}-on-${bgKey}`).toBeGreaterThanOrEqual(4.5);
          }
        }
      }
    }
  });
});
