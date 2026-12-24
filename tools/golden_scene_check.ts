#!/usr/bin/env bun
/**
 * Golden theme / contrast / layout / accessibility static & contract checker.
 *
 * HONEST SCOPE:
 *   Mode: static/contract verification (NOT live GPU screenshot capture).
 *   Verifies all 4 canonical themes (Studio/Paper/Nocturne/Sleeve), 6 community themes,
 *   6 editorial palettes (dark + light), solid 100%-opacity InkRamp >= 4.5:1 worst-case
 *   contrast, zero raw hex in UI/NSH screen sources, Devanagari whole-word lyric safety
 *   (zero `lit_chars`), and viewport layout bounds at 1440x900, 1024x700, and 800x600.
 */

import { readdir, readFile } from "node:fs/promises";
import { extname, join } from "node:path";

export const VIEWPORTS = [
  { name: "desktop_wide", width: 1440, height: 900 },
  { name: "desktop_medium", width: 1024, height: 700 },
  { name: "desktop_compact", width: 800, height: 600 },
] as const;

export const UPDATE_PILL_WIDTH_DP = 160;
export const UPDATE_PILL_HEIGHT_DP = 32;

export interface GoldenCheckReport {
  schema_version: 1;
  mode: "static/contract verification (not live GPU screenshot capture)";
  canonical_themes_checked: number;
  community_themes_checked: number;
  editorial_palettes_checked: number;
  viewports_checked: number;
  violations: string[];
  ok: boolean;
}

export function hexToRelativeLuminance(hex: string): number {
  const m = /^#([0-9a-fA-F]{6})$/.exec(hex.trim());
  if (!m) {
    throw new Error(`invalid 6-digit hex color: ${hex}`);
  }
  const n = parseInt(m[1], 16);
  const channels = [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

export function wcagContrast(lumaA: number, lumaB: number): number {
  const lighter = Math.max(lumaA, lumaB);
  const darker = Math.min(lumaA, lumaB);
  return (lighter + 0.05) / (darker + 0.05);
}

export function checkInkRampContrast(
  label: string,
  mode: "dark" | "light",
  ink: { active: string; near: string; middle: string; distant: string },
  readingLumaBound: number,
): string[] {
  const violations: string[] = [];
  for (const [tier, hex] of Object.entries(ink)) {
    const luma = hexToRelativeLuminance(hex);
    const ratio = wcagContrast(luma, readingLumaBound);
    if (ratio < 4.5) {
      violations.push(
        `${label} (${mode}) ink.${tier} ${hex} contrast ${ratio.toFixed(2)}:1 < 4.5:1 against luma bound ${readingLumaBound}`,
      );
    }
  }
  return violations;
}

export function scanForLitChars(text: string, filePath: string): string[] {
  const violations: string[] = [];
  for (const [idx, line] of text.split(/\r?\n/).entries()) {
    const trimmed = line.trim();
    if (trimmed.startsWith("//") || trimmed.startsWith("/*") || trimmed.startsWith("*")) {
      continue;
    }
    if (/\blit_chars\b/.test(line)) {
      violations.push(`${filePath}:${idx + 1}: forbidden lit_chars identifier (breaks Devanagari shaping)`);
    }
  }
  return violations;
}

export function scanForRawHex(text: string, filePath: string): string[] {
  const violations: string[] = [];
  for (const [idx, line] of text.split(/\r?\n/).entries()) {
    if (/#[0-9a-fA-F]{6}\b/.test(line) || /0x[0-9a-fA-F]{6,8}\b/.test(line)) {
      violations.push(`${filePath}:${idx + 1}: raw hex color literal forbidden in UI screen`);
    }
  }
  return violations;
}

export function checkDesktopViewportBounds(
  viewport: { name: string; width: number; height: number },
  spacing: {
    sidebar_width_dp: number;
    sidebar_rail_width_dp: number;
    top_bar_height_dp: number;
    dock_height_dp: number;
  },
): string[] {
  const violations: string[] = [];
  const navWidth = viewport.width >= 1024 ? spacing.sidebar_width_dp : spacing.sidebar_rail_width_dp;
  const contentWidth = viewport.width - navWidth;
  const contentHeight = viewport.height - spacing.top_bar_height_dp - spacing.dock_height_dp;

  if (contentWidth < 500) {
    violations.push(`${viewport.name}: content width ${contentWidth}dp < 500dp minimum`);
  }
  if (contentHeight < 400) {
    violations.push(`${viewport.name}: content height ${contentHeight}dp < 400dp minimum`);
  }
  if (UPDATE_PILL_HEIGHT_DP > spacing.top_bar_height_dp) {
    violations.push(
      `${viewport.name}: reserved ${UPDATE_PILL_WIDTH_DP}x${UPDATE_PILL_HEIGHT_DP} update pill exceeds top bar height ${spacing.top_bar_height_dp}dp`,
    );
  }
  if (UPDATE_PILL_WIDTH_DP > contentWidth) {
    violations.push(`${viewport.name}: reserved update pill overflows content width ${contentWidth}dp`);
  }
  return violations;
}

async function listSourceFiles(dir: string, exts: Set<string>, out: string[]): Promise<void> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      await listSourceFiles(full, exts, out);
    } else if (entry.isFile() && exts.has(extname(entry.name))) {
      out.push(full);
    }
  }
}

export async function runGoldenSceneCheck(rootDir = "."): Promise<GoldenCheckReport> {
  const violations: string[] = [];

  const tokens = JSON.parse(await readFile(join(rootDir, "config/appearance/tokens.json"), "utf8"));
  const themesJson = JSON.parse(await readFile(join(rootDir, "config/appearance/themes.json"), "utf8"));
  const communityJson = JSON.parse(
    await readFile(join(rootDir, "config/appearance/community_themes.json"), "utf8"),
  );
  const palettesJson = JSON.parse(
    await readFile(join(rootDir, "config/appearance/editorial_palettes.json"), "utf8"),
  );

  // 1. Token-level anti-slop invariants
  if (tokens.contrast.ink_opacity !== 1.0) {
    violations.push(`tokens.contrast.ink_opacity must be 1.0, got ${tokens.contrast.ink_opacity}`);
  }
  if (tokens.semantic.lyrics_opacity !== 1.0) {
    violations.push(`tokens.semantic.lyrics_opacity must be 1.0, got ${tokens.semantic.lyrics_opacity}`);
  }
  if (tokens.semantic.lyrics_blur_dp !== 0) {
    violations.push(`tokens.semantic.lyrics_blur_dp must be 0, got ${tokens.semantic.lyrics_blur_dp}`);
  }
  if (tokens.glass.blur_in_virtual_lists !== false) {
    violations.push("tokens.glass.blur_in_virtual_lists must be false");
  }
  if (tokens.typography.devanagari_min_line_height_ratio < 1.45) {
    violations.push("tokens.typography.devanagari_min_line_height_ratio must be >= 1.45");
  }

  // 2. Canonical themes (Studio, Paper, Nocturne, Sleeve)
  const expectedCanonical = ["studio", "paper", "nocturne", "sleeve"];
  const canonicalIds = new Set<string>(themesJson.themes.map((t: { id: string }) => t.id));
  for (const id of expectedCanonical) {
    if (!canonicalIds.has(id)) {
      violations.push(`missing canonical theme: ${id}`);
    }
  }
  for (const theme of themesJson.themes) {
    if (theme.id === "paper" && theme.glass?.enabled !== false) {
      violations.push("canonical Paper theme must disable glass");
    }
    const modes: Array<"dark" | "light"> =
      theme.appearance === "dark" ? ["dark"] : theme.appearance === "light" ? ["light"] : ["dark", "light"];
    for (const mode of modes) {
      const bound =
        mode === "dark"
          ? tokens.contrast.reading_luma_bounds.dark.max
          : tokens.contrast.reading_luma_bounds.light.min;
      const ramp = tokens.contrast.ink_ramps[mode];
      violations.push(
        ...checkInkRampContrast(
          `canonical:${theme.id}`,
          mode,
          {
            active: ramp.active.hex,
            near: ramp.near.hex,
            middle: ramp.middle.hex,
            distant: ramp.distant.hex,
          },
          bound,
        ),
      );
    }
  }

  // 3. Community themes + editorial palettes
  const paletteMap = new Map<string, any>();
  for (const pal of palettesJson.palettes) {
    paletteMap.set(pal.id, pal);
    for (const mode of ["dark", "light"] as const) {
      const variant = pal[mode];
      violations.push(
        ...checkInkRampContrast(`palette:${pal.id}`, mode, variant.ink, variant.reading_luma_bound),
      );
      if (variant.ramp.active_ink !== variant.ink.active) {
        violations.push(`palette:${pal.id} (${mode}): ramp.active_ink != ink.active`);
      }
      const accentContrast = wcagContrast(
        hexToRelativeLuminance(variant.accent_vivid),
        hexToRelativeLuminance(variant.on_accent),
      );
      if (accentContrast < 4.5) {
        violations.push(
          `palette:${pal.id} (${mode}): accent/on_accent contrast ${accentContrast.toFixed(2)}:1 < 4.5:1`,
        );
      }
    }
  }

  for (const cTheme of communityJson.themes) {
    const pal = paletteMap.get(cTheme.palette_id);
    if (!pal) {
      violations.push(`community:${cTheme.id} references unknown palette_id "${cTheme.palette_id}"`);
      continue;
    }
    const modes: Array<"dark" | "light"> = [];
    if (cTheme.has_dark) modes.push("dark");
    if (cTheme.has_light) modes.push("light");
    if (modes.length === 0) {
      violations.push(`community:${cTheme.id} supports neither dark nor light mode`);
    }
    for (const mode of modes) {
      const variant = pal[mode];
      violations.push(
        ...checkInkRampContrast(`community:${cTheme.id}`, mode, variant.ink, variant.reading_luma_bound),
      );
    }
  }

  // 4. Zero raw hex in UI screen sources
  const rawHexTargets = [
    "clients/blood_ui/ui/src/components.blood",
    "clients/blood_ui/ui/src/p3_screens.blood",
    "clients/nsh_bridge/src/ui_shell.rs",
    "clients/nsh_bridge/src/p3_screens.rs",
  ];
  for (const rel of rawHexTargets) {
    const full = join(rootDir, rel);
    const content = await readFile(full, "utf8");
    violations.push(...scanForRawHex(content, rel));
  }

  // 5. Devanagari whole-word lyric safety (zero lit_chars in UI / NSH / TUI)
  const uiFiles: string[] = [];
  for (const dir of ["clients/blood_ui/ui/src", "clients/nsh_bridge/src", "clients/tui/src"]) {
    await listSourceFiles(join(rootDir, dir), new Set([".blood", ".rs"]), uiFiles);
  }
  uiFiles.sort();
  for (const file of uiFiles) {
    const content = await readFile(file, "utf8");
    violations.push(...scanForLitChars(content, file));
  }

  // 6. Desktop viewport layout bounds (1440x900, 1024x700, 800x600)
  for (const vp of VIEWPORTS) {
    violations.push(...checkDesktopViewportBounds(vp, tokens.spacing.desktop));
  }

  return {
    schema_version: 1,
    mode: "static/contract verification (not live GPU screenshot capture)",
    canonical_themes_checked: themesJson.themes.length,
    community_themes_checked: communityJson.themes.length,
    editorial_palettes_checked: palettesJson.palettes.length,
    viewports_checked: VIEWPORTS.length,
    violations,
    ok: violations.length === 0,
  };
}

if (import.meta.main) {
  const report = await runGoldenSceneCheck(process.argv[2] ?? ".");
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) {
    process.exit(1);
  }
}
