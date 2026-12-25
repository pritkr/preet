import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  CANONICAL_THEME_IDS,
  POLARITY_MODES,
  PREET_LAYOUT_METRICS,
  compareBloodAndNshTokens,
  hexToRgbTupleString,
  parseBloodTokenSnapshot,
  type BloodTokenSnapshot,
} from "../clients/nsh_desktop/src/shared_tokens";
import { findThemeById, resolveTheme } from "../clients/nsh_desktop/src/themes";

describe("PREET_LAYOUT_METRICS", () => {
  test("exports expected positive finite layout metrics", () => {
    const entries = Object.entries(PREET_LAYOUT_METRICS);
    expect(entries.length).toBe(8);

    for (const [, value] of entries) {
      expect(typeof value).toBe("number");
      expect(Number.isFinite(value)).toBe(true);
      expect(value).toBeGreaterThan(0);
    }

    expect(PREET_LAYOUT_METRICS).toEqual({
      sidebarExpandedDp: 232,
      sidebarRailDp: 72,
      dockHeightDp: 84,
      dockRadiusDp: 22,
      updateSlotWidthDp: 160,
      updateSlotHeightDp: 32,
      nowPlayingSplitLeft: 44,
      nowPlayingSplitRight: 56,
    });
    expect(PREET_LAYOUT_METRICS.nowPlayingSplitLeft + PREET_LAYOUT_METRICS.nowPlayingSplitRight).toBe(100);
  });

  test("exports canonical theme and polarity lists", () => {
    expect(CANONICAL_THEME_IDS).toEqual(["studio", "paper", "nocturne", "sleeve"]);
    expect(POLARITY_MODES).toEqual(["dark", "light"]);
  });
});

describe("shared_tokens pure helpers", () => {
  test("hexToRgbTupleString converts 6-digit hex colors and preserves invalid input", () => {
    expect(hexToRgbTupleString("#000000")).toBe("rgb(0,0,0)");
    expect(hexToRgbTupleString("#FFFFFF")).toBe("rgb(255,255,255)");
    expect(hexToRgbTupleString("#0f172a")).toBe("rgb(15,23,42)");
    expect(hexToRgbTupleString("1a2b3c")).toBe("rgb(26,43,60)");
    expect(hexToRgbTupleString("#0f172aff")).toBe("rgb(15,23,42)");
    expect(hexToRgbTupleString("not-hex")).toBe("not-hex");
  });

  function makeAlignedSnapshot(): { snapshot: BloodTokenSnapshot; nsh: ReturnType<typeof resolveTheme> } {
    const def = findThemeById("studio");
    const nsh = resolveTheme({
      themeId: "studio",
      appearanceMode: "dark",
      systemPolarity: "dark",
      customizer: def.preset,
      artworkPaletteId: null,
      preferredRenderTier: "TierA:KawarpMesh",
      opaqueFallback: false,
      reducedMotion: false,
    });
    const snapshot: BloodTokenSnapshot = {
      app: "preet_ui",
      theme: "studio",
      mode: "dark",
      palette: "studio",
      viewport: "1280x800",
      screen: "now_playing",
      render_tier: nsh.renderTier,
      tokens: {
        foundation: hexToRgbTupleString(nsh.tokens.foundation),
        surface: hexToRgbTupleString(nsh.tokens.surface),
        elevated: hexToRgbTupleString(nsh.tokens.elevated),
        ink_active: hexToRgbTupleString(nsh.tokens.ink_active),
        ink_distant: hexToRgbTupleString(nsh.tokens.ink_distant),
        accent_vivid: hexToRgbTupleString(nsh.tokens.accent_vivid),
      },
      glass: {
        dock_frost: nsh.glass.Dock.frostActive,
        dock_blur_dp: nsh.glass.Dock.blurDp,
        dock_alpha: nsh.glass.Dock.alpha,
        queue_blur_dp: nsh.glass.Queue.blurDp,
      },
      layout: {
        sidebar_dp: PREET_LAYOUT_METRICS.sidebarExpandedDp,
        grid_cols: 4,
        now_playing_split: `${PREET_LAYOUT_METRICS.nowPlayingSplitLeft}/${PREET_LAYOUT_METRICS.nowPlayingSplitRight}`,
        update_pill_slot: `${PREET_LAYOUT_METRICS.updateSlotWidthDp}x${PREET_LAYOUT_METRICS.updateSlotHeightDp}`,
      },
      lyrics: {
        active_line: "hello world",
        lit_words: 1,
        solid_and_sharp: true,
      },
      guards: {
        dark_ink_ok: true,
        light_ink_ok: true,
        virtual_lists_blur_free: true,
        paper_disables_frost: true,
        kawarp_tier_b_ok: true,
      },
    };
    return { snapshot, nsh };
  }

  test("parseBloodTokenSnapshot parses valid snapshots and returns null on invalid input", () => {
    const { snapshot } = makeAlignedSnapshot();
    const parsed = parseBloodTokenSnapshot(JSON.stringify(snapshot));
    expect(parsed).toEqual(snapshot);

    expect(parseBloodTokenSnapshot("")).toBeNull();
    expect(parseBloodTokenSnapshot("   ")).toBeNull();
    expect(parseBloodTokenSnapshot("{not json")).toBeNull();
    expect(parseBloodTokenSnapshot("[]")).toBeNull();
    expect(parseBloodTokenSnapshot(JSON.stringify({ ...snapshot, theme: "unknown" }))).toBeNull();
    expect(parseBloodTokenSnapshot(JSON.stringify({ ...snapshot, mode: "system" }))).toBeNull();
    expect(parseBloodTokenSnapshot(JSON.stringify({ ...snapshot, glass: { ...snapshot.glass, dock_blur_dp: "bad" } }))).toBeNull();
  });

  test("compareBloodAndNshTokens returns empty diffs when aligned and reports drifts", () => {
    const { snapshot, nsh } = makeAlignedSnapshot();
    expect(compareBloodAndNshTokens(snapshot, nsh)).toEqual([]);

    const drifted: BloodTokenSnapshot = {
      ...snapshot,
      tokens: { ...snapshot.tokens, foundation: "rgb(1,2,3)" },
      layout: { ...snapshot.layout, sidebar_dp: 999 },
    };
    const diffs = compareBloodAndNshTokens(drifted, nsh);
    expect(diffs.map((d) => d.field)).toEqual(["tokens.foundation", "layout.sidebar_dp"]);
  });
});

describe("tools/check_shared_tokens.ts", () => {
  test("exits 0 with 8/8 pairs exact match and zero drifts/errors", () => {
    const proc = Bun.spawnSync(["bun", "run", "tools/check_shared_tokens.ts"], {
      cwd: `${import.meta.dir}/..`,
    });
    const stdout = new TextDecoder().decode(proc.stdout);
    const stderr = new TextDecoder().decode(proc.stderr);

    expect(proc.exitCode).toBe(0);
    expect(stderr).toBe("");
    expect(stdout).toContain("8/8 pairs exact match");
    expect(stdout).toContain("0 drift(s), 0 error(s)");
  }, 60_000);
});

function resolveStudio(): ReturnType<typeof resolveTheme> {
  const def = findThemeById("studio");
  return resolveTheme({
    themeId: "studio",
    appearanceMode: "dark",
    systemPolarity: "dark",
    customizer: def.preset,
    artworkPaletteId: null,
    preferredRenderTier: "TierA:KawarpMesh",
    opaqueFallback: false,
    reducedMotion: false,
  });
}

function makeAlignedSnapshotGlobal(): { snapshot: BloodTokenSnapshot } {
  const nsh = resolveStudio();
  return {
    snapshot: {
      app: "preet_ui",
      theme: "studio",
      mode: "dark",
      palette: "studio",
      viewport: "1280x800",
      screen: "now_playing",
      render_tier: nsh.renderTier,
      tokens: {
        foundation: hexToRgbTupleString(nsh.tokens.foundation),
        surface: hexToRgbTupleString(nsh.tokens.surface),
        elevated: hexToRgbTupleString(nsh.tokens.elevated),
        ink_active: hexToRgbTupleString(nsh.tokens.ink_active),
        ink_distant: hexToRgbTupleString(nsh.tokens.ink_distant),
        accent_vivid: hexToRgbTupleString(nsh.tokens.accent_vivid),
      },
      glass: {
        dock_frost: nsh.glass.Dock.frostActive,
        dock_blur_dp: nsh.glass.Dock.blurDp,
        dock_alpha: nsh.glass.Dock.alpha,
        queue_blur_dp: nsh.glass.Queue.blurDp,
      },
      layout: {
        sidebar_dp: PREET_LAYOUT_METRICS.sidebarExpandedDp,
        grid_cols: 4,
        now_playing_split: `${PREET_LAYOUT_METRICS.nowPlayingSplitLeft}/${PREET_LAYOUT_METRICS.nowPlayingSplitRight}`,
        update_pill_slot: `${PREET_LAYOUT_METRICS.updateSlotWidthDp}x${PREET_LAYOUT_METRICS.updateSlotHeightDp}`,
      },
      lyrics: { active_line: "hello world", lit_words: 1, solid_and_sharp: true },
      guards: {
        dark_ink_ok: true,
        light_ink_ok: true,
        virtual_lists_blur_free: true,
        paper_disables_frost: true,
        kawarp_tier_b_ok: true,
      },
    },
  };
}

describe("shared_tokens drift guards (non-failing contracts)", () => {
  const source = readFileSync(new URL("../clients/nsh_desktop/src/shared_tokens.ts", import.meta.url), "utf8");
  const { snapshot: alignedSnapshot } = makeAlignedSnapshotGlobal();

  test("bridge source carries zero N40 excluded tokens", () => {
    const lower = source.toLowerCase();
    for (const token of ["listenbrainz", "last.fm", "lastfm", "discord_rpc", "discord-rpc", "lit_chars"]) {
      expect(lower.includes(token)).toBe(false);
    }
  });

  test("CANONICAL_THEME_IDS stays in lockstep with themes.ts CANONICAL_THEMES", async () => {
    const themes = await import("../clients/nsh_desktop/src/themes");
    expect(CANONICAL_THEME_IDS).toEqual(themes.CANONICAL_THEMES.map((t) => t.id));
  });

  test("every PREET_LAYOUT_METRICS value is wired into themes.ts LAYOUT", async () => {
    const { LAYOUT } = await import("../clients/nsh_desktop/src/themes");
    const layoutValues = new Set<number>(Object.values(LAYOUT));
    for (const [, value] of Object.entries(PREET_LAYOUT_METRICS)) {
      expect(layoutValues.has(value)).toBe(true);
    }
  });

  test("parser silently drops unknown snapshot fields (forward-compat drift risk)", () => {
    const withNewField = { ...alignedSnapshot, new_token_field: "x" } as Record<string, unknown>;
    const parsed = parseBloodTokenSnapshot(JSON.stringify(withNewField));
    expect(parsed).not.toBeNull();
    expect("new_token_field" in (parsed as object)).toBe(false);
  });

  test("compare ignores grid_cols, lyrics and guards by design (unvalidated surface)", () => {
    const drifted: BloodTokenSnapshot = {
      ...alignedSnapshot,
      layout: { ...alignedSnapshot.layout, grid_cols: 99 },
      lyrics: { active_line: "", lit_words: 0, solid_and_sharp: false },
      guards: { ...alignedSnapshot.guards, dark_ink_ok: false, kawarp_tier_b_ok: false },
    };
    const nsh = resolveStudio();
    expect(compareBloodAndNshTokens(drifted, nsh)).toEqual([]);
  });

  test("hexToRgbTupleString limitation: 3-digit shorthand is misparsed as 0x0fff", () => {
    expect(hexToRgbTupleString("#fff")).toBe("rgb(0,15,255)");
  });
});
