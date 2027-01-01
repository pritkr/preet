import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const NATIVE_DIR = import.meta.dir;
const APP_DIR = join(NATIVE_DIR, "..", "..");

const CHROME_COMPONENTS = [
  { relPath: "shell/SidebarNav.tsx", name: "SidebarNav" },
  { relPath: "shell/TopBar.tsx", name: "TopBar" },
  { relPath: "shell/FloatingDock.tsx", name: "FloatingDock" },
  { relPath: "browse/HomeView.tsx", name: "HomeView" },
  { relPath: "browse/SearchView.tsx", name: "SearchView" },
  { relPath: "browse/CollectionDetailView.tsx", name: "CollectionDetailView" },
  { relPath: "browse/TrackCard.tsx", name: "TrackCard" },
  { relPath: "library/LibraryView.tsx", name: "LibraryView" },
  { relPath: "settings/SettingsView.tsx", name: "SettingsView" },
  { relPath: "player/TransportBar.tsx", name: "TransportBar" },
  { relPath: "player/NowPlayingStage.tsx", name: "NowPlayingStage" },
  { relPath: "player/LyricsPanel.tsx", name: "LyricsPanel" },
  { relPath: "player/QueuePanel.tsx", name: "QueuePanel" },
] as const;

const N40_EXCLUDED_TOKENS = ["listenbrainz", "last.fm", "lastfm", "discord"] as const;
const HEX_COLOR_RE = /#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/g;

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
}

/** Removes the opening tag of global `<Each ...>` primitives (whose `key` prop is NSH syntax), so remaining React-style key props are caught. */
function stripEachKeys(code: string): string {
  let out = "";
  let i = 0;
  while (i < code.length) {
    const start = code.indexOf("<Each", i);
    if (start === -1) {
      out += code.slice(i);
      break;
    }
    out += code.slice(i, start) + "<Each";
    let j = start + 5;
    let depth = 0;
    let quote = "";
    while (j < code.length) {
      const ch = code[j]!;
      if (quote) {
        if (ch === "\\" && code[j - 1] !== "\\") {
          j += 2;
          continue;
        }
        if (ch === quote) quote = "";
        j++;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === "`") {
        quote = ch;
        j++;
        continue;
      }
      if (ch === "{") depth++;
      else if (ch === "}") depth--;
      else if (ch === ">" && depth === 0) {
        j++;
        break;
      }
      j++;
    }
    i = j;
  }
  return out;
}

function loadComponent(relPath: string): { raw: string; code: string } {
  const raw = readFileSync(join(NATIVE_DIR, relPath), "utf8");
  return { raw, code: stripComments(raw) };
}

function collectSourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === ".nsh" || name === "node_modules" || name === "dist" || name === ".git") continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) {
      collectSourceFiles(full, out);
    } else if (
      /\.(ts|tsx)$/.test(name) &&
      !name.endsWith(".d.ts") &&
      !name.endsWith(".test.ts") &&
      !name.endsWith(".test.tsx")
    ) {
      out.push(resolve(full));
    }
  }
  return out;
}

describe("NSH native v1 component static contract", () => {
  for (const { relPath, name } of CHROME_COMPONENTS) {
    describe(relPath, () => {
      const { raw, code } = loadComponent(relPath);

      test("source is present and non-trivial", () => {
        expect(raw.length).toBeGreaterThan(400);
      });

      test(`exports ${name} component consuming the shared v1 props`, () => {
        expect(code).toMatch(new RegExp(`\\bexport\\s+function\\s+${name}\\s*\\(`));
        expect(code).toMatch(/from\s+["']\.\.\/v1_props["']/);
      });

      test("contains zero raw hex color literals (#rgb, #rrggbb, #rrggbbaa)", () => {
        expect(code.match(HEX_COLOR_RE) ?? []).toEqual([]);
      });

      test("contains zero N40 excluded tokens", () => {
        const lower = raw.toLowerCase();
        for (const token of N40_EXCLUDED_TOKENS) expect(lower).not.toContain(token);
      });

      test("contains zero React key/alt/contentStyle/numberOfLines JSX props and zero testId typos", () => {
        expect(stripEachKeys(code)).not.toMatch(/\bkey\s*=\s*\{/);
        expect(code).not.toMatch(/\balt\s*=/);
        expect(code).not.toMatch(/\bcontentStyle\s*=/);
        expect(code).not.toMatch(/\bnumberOfLines\s*=/);
        expect(code).not.toMatch(/\btestId\b/);
      });
    });
  }

  test("SidebarNav declares desktop windowDrag true/false zones", () => {
    const { code } = loadComponent("shell/SidebarNav.tsx");
    expect(code).toContain("desktop={{ windowDrag: true }}");
    expect(code).toContain("desktop={{ windowDrag: false }}");
  });

  test("TopBar declares desktop windowDrag zones and uses the nsh/base Input for search", () => {
    const { code } = loadComponent("shell/TopBar.tsx");
    expect(code).toContain("desktop={{ windowDrag: true }}");
    expect(code).toContain("desktop={{ windowDrag: false }}");
    expect(code).toMatch(/import\s*\{[^}]*\bInput\b[^}]*\}\s*from\s*["']nsh\/base["']/);
  });

  test("shell chrome uses glassProps for Sidebar, TopBar, and Dock (flush radius 0)", () => {
    const sidebar = loadComponent("shell/SidebarNav.tsx").code;
    expect(sidebar.match(/\bglassProps\s*\(/g) ?? []).toHaveLength(1);
    expect(sidebar).toMatch(/glassProps\(\s*(?:theme|t)\s*,\s*"Sidebar"\s*,\s*0\b/);

    const topBar = loadComponent("shell/TopBar.tsx").code;
    expect(topBar.match(/\bglassProps\s*\(/g) ?? []).toHaveLength(1);
    expect(topBar).toMatch(/glassProps\(\s*(?:theme|t)\s*,\s*"TopBar"\s*,\s*0\b/);
    expect(topBar).toContain("top-bar-account-avatar");

    const dock = loadComponent("shell/FloatingDock.tsx").code;
    expect(dock.match(/\bglassProps\s*\(/g) ?? []).toHaveLength(1);
    expect(dock).toContain("const t = props.theme;");
    expect(dock).toMatch(/glassProps\(\s*(?:theme|t)\s*,\s*"Dock"\s*,\s*0\b/);

    const bottomNav = loadComponent("shell/BottomNavBar.tsx").code;
    expect(bottomNav.match(/\bglassProps\s*\(/g) ?? []).toHaveLength(1);
    expect(bottomNav).toMatch(/glassProps\(\s*(?:theme|t)\s*,\s*"BottomNav"\s*,/);
    expect(bottomNav.match(HEX_COLOR_RE) ?? []).toEqual([]);
    expect(bottomNav).toContain("computeBottomChromeMetrics");
    expect(bottomNav).not.toMatch(/\blit_chars\b/);
    expect(bottomNav).not.toMatch(/\btestId\b/);
    expect(bottomNav).not.toMatch(/\bcontentStyle\s*=/);
    const bottomNavRaw = loadComponent("shell/BottomNavBar.tsx").raw.toLowerCase();
    for (const token of N40_EXCLUDED_TOKENS) expect(bottomNavRaw).not.toContain(token);
  });

  test("bottom chrome geometry prevents overlap across BottomNavBar, FloatingDock, overlays, and browse clearance", async () => {
    const { computeBottomChromeMetrics } = await import("./shell/shell_helpers");
    const { browseBottomClearance } = await import("./browse/browse_helpers");
    for (const mode of ["expanded", "rail", "compact"] as const) {
      const m = computeBottomChromeMetrics({ mode, hasActiveTrack: true });
      expect(m.dockBottom).toBeGreaterThanOrEqual(m.navBottom + m.navHeight + 8);
      expect(m.overlayBottom).toBeGreaterThanOrEqual(m.dockBottom + m.dockHeight + 12);
      expect(m.scrollClearance).toBeGreaterThanOrEqual(m.overlayBottom + 16);
      expect(m.zIndex.dock).toBeLessThan(m.zIndex.nav);
      expect(m.zIndex.nav).toBeLessThan(m.zIndex.popup);
      expect(m.zIndex.popup).toBeLessThan(m.zIndex.toast);
      expect(browseBottomClearance(mode)).toBeGreaterThanOrEqual(m.scrollClearance);
    }
    const overlays = loadComponent("app_overlays.tsx");
    expect(overlays.code).toContain("computeBottomChromeMetrics");
    expect(overlays.code.match(HEX_COLOR_RE) ?? []).toEqual([]);
    expect(overlays.code).not.toMatch(/bottom:\s*116\b/);
    expect(overlays.code).not.toMatch(/bottom:\s*104\b/);
    expect(overlays.code).not.toMatch(/\blit_chars\b/);
    expect(overlays.code).not.toMatch(/\btestId\b/);
    expect(overlays.code).not.toMatch(/\bcontentStyle\s*=/);
    expect(stripEachKeys(overlays.code)).not.toMatch(/\bkey\s*=\s*\{/);
    const overlaysRaw = overlays.raw.toLowerCase();
    for (const token of N40_EXCLUDED_TOKENS) expect(overlaysRaw).not.toContain(token);
  });

  test("bottom-chrome contract invariants lock geometry, z-order, compact floor, and consumer wiring", async () => {
    const { computeBottomChromeMetrics } = await import("./shell/shell_helpers");
    const { browseBottomClearance } = await import("./browse/browse_helpers");
    const modes = ["expanded", "rail", "compact", null, undefined] as const;
    const insets = [undefined, 0, 34, -12, Number.NaN, Number.POSITIVE_INFINITY];

    for (const mode of modes) {
      const desktop = mode === "expanded" || mode === "rail";
      for (const hasActiveTrack of [false, true]) {
        for (const bottomInset of insets) {
          const m = computeBottomChromeMetrics({ mode, hasActiveTrack, bottomInset });
          const safeInset =
            typeof bottomInset === "number" && Number.isFinite(bottomInset) && bottomInset > 0
              ? bottomInset
              : 0;
          expect(m.navHeight).toBe(desktop ? 64 : 60 + safeInset);
          expect(m.navBottom).toBe(desktop ? 12 : 0);
          expect(m.dockHeight).toBe(hasActiveTrack ? 76 : 0);
          expect(m.dockBottom).toBe(m.navBottom + m.navHeight + 8);
          expect(m.overlayBottom).toBe(
            (hasActiveTrack ? m.dockBottom + m.dockHeight : m.navBottom + m.navHeight) + 12,
          );
          expect(m.scrollClearance).toBe(m.overlayBottom + 16);
          for (const value of [
            m.navHeight,
            m.navBottom,
            m.dockHeight,
            m.dockBottom,
            m.overlayBottom,
            m.scrollClearance,
          ]) {
            expect(Number.isFinite(value)).toBe(true);
            expect(value).toBeGreaterThanOrEqual(0);
          }
          expect(m.dockBottom).toBeGreaterThanOrEqual(m.navBottom + m.navHeight + 8);
          expect(m.overlayBottom).toBeGreaterThanOrEqual(
            (hasActiveTrack ? m.dockBottom + m.dockHeight : m.navBottom + m.navHeight) + 12,
          );
          expect(m.scrollClearance).toBeGreaterThanOrEqual(m.overlayBottom + 16);
          expect(m.zIndex).toEqual({ dock: 30, nav: 35, popup: 38, toast: 45 });
          expect(m.zIndex.dock).toBeLessThan(m.zIndex.nav);
          expect(m.zIndex.nav).toBeLessThan(m.zIndex.popup);
          expect(m.zIndex.popup).toBeLessThan(m.zIndex.toast);
        }
      }

      const withoutTrack = computeBottomChromeMetrics({ mode, hasActiveTrack: false });
      const withTrack = computeBottomChromeMetrics({ mode, hasActiveTrack: true });
      expect(withTrack.dockHeight).toBeGreaterThan(withoutTrack.dockHeight);
      expect(withTrack.overlayBottom).toBeGreaterThan(withoutTrack.overlayBottom);
      expect(withTrack.scrollClearance).toBeGreaterThan(withoutTrack.scrollClearance);

      const clearance = browseBottomClearance(mode);
      expect(clearance).toBeGreaterThanOrEqual(withTrack.scrollClearance);
      expect(Number.isFinite(clearance)).toBe(true);
      if (desktop) {
        expect(clearance).toBe(withTrack.scrollClearance);
      } else {
        expect(clearance).toBe(Math.max(200, withTrack.scrollClearance));
      }
    }

    const bottomNav = loadComponent("shell/BottomNavBar.tsx").code;
    expect(bottomNav).toContain("bottom: metrics().navBottom");
    expect(bottomNav).toContain("height: metrics().navHeight");
    expect(bottomNav).toContain("zIndex: metrics().zIndex.nav");

    const overlays = loadComponent("app_overlays.tsx").code;
    expect(overlays).toContain("bottom: chrome().overlayBottom");
    expect(overlays).toContain("zIndex: chrome().zIndex.toast");
    expect(overlays).toContain("zIndex: chrome().zIndex.popup");

    const dock = loadComponent("shell/FloatingDock.tsx").code;
    expect(dock).toContain("height: 76");
    expect(dock).toContain("props.bottomOffset ?? 0");
  });


  test("matte surfaces never invoke glassProps or blur", () => {
    for (const relPath of [
      "browse/HomeView.tsx",
      "browse/SearchView.tsx",
      "browse/CollectionDetailView.tsx",
      "browse/TrackCard.tsx",
      "library/LibraryView.tsx",
      "settings/SettingsView.tsx",
      "player/TransportBar.tsx",
      "player/NowPlayingStage.tsx",
      "player/LyricsPanel.tsx",
      "player/QueuePanel.tsx",
    ]) {
      const { code } = loadComponent(relPath);
      expect(code.match(/\bglassProps\s*\(/g) ?? []).toEqual([]);
      expect(code).not.toMatch(/\bbackdropFilter\s*:/);
      expect(code).not.toMatch(/\bbackdrop-filter\s*:/);
      expect(code).not.toMatch(/\bglassEffect\s*:/);
    }
  });

  test("NativeApp stays a thin shell (<=200 LOC), wires SidebarNav/BottomNavBar & optional nav callbacks, and has zero React keys or whiteSpace", () => {
    const raw = readFileSync(join(APP_DIR, "NativeApp.tsx"), "utf8");
    const lineCount = raw.split(/\r?\n/).length;
    expect(lineCount).toBeLessThanOrEqual(200);
    const code = stripComments(raw);
    expect(code).toContain("createDesktopRuntime");
    expect(code).toContain("AppRoutes");
    expect(code).toContain("SidebarNav");
    expect(code).toContain("BottomNavBar");
    expect(code).toMatch(/<If\s+when=\{\s*!isCompact\s*\}\s*>[\s\S]*?<SidebarNav\b/);
    expect(code).toMatch(/<If\s+when=\{\s*isCompact\s*\}\s*>[\s\S]*?<BottomNavBar\b/);
    expect(code).toContain("onNavigateSubscriptions");
    expect(code).toContain("onNavigateShorts");
    expect(code).toContain("c.navigateSubscriptions?.()");
    expect(code).toContain("c.navigateShorts?.()");
    expect(stripEachKeys(code)).not.toMatch(/\bkey\s*=\s*\{/);
    expect(code).not.toMatch(/\bwhiteSpace\b/);
    expect(code).not.toMatch(/\bfetch\s*\(/);
    expect(code).not.toMatch(/\blocalStorage\b/);
    expect(code).not.toMatch(/Simulate|simulate/);
    expect(code).not.toMatch(/\bcontentStyle\s*=/);
  });

  test("app_routes hosts all routes with zero raw hex, React keys, whiteSpace, or N40 tokens", () => {
    const { raw, code } = loadComponent("app_routes.tsx");
    expect(code).toMatch(/\bexport\s+function\s+AppRoutes\s*\(/);
    for (const view of [
      "HomeView",
      "BrowseExploreView",
      "SearchView",
      "LibraryView",
      "CollectionDetailView",
      "ListenTogetherView",
      "MusicVideoView",
      "SubscriptionsView",
      "ChannelView",
      "ShortsView",
    ]) {
      expect(code).toContain(`<${view}`);
    }
    expect(code.match(HEX_COLOR_RE) ?? []).toEqual([]);
    expect(stripEachKeys(code)).not.toMatch(/\bkey\s*=\s*\{/);
    expect(code).not.toMatch(/\bwhiteSpace\b/);
    expect(code).not.toMatch(/\bcontentStyle\s*=/);
    expect(code).not.toMatch(/\bnumberOfLines\s*=/);
    expect(code).not.toMatch(/\btestId\b/);
    const lower = raw.toLowerCase();
    for (const token of N40_EXCLUDED_TOKENS) expect(lower).not.toContain(token);
  });

  test("parity shell/browse/materials surfaces stay token-clean and N40-safe", () => {
    const paritySurfaces = [
      { relPath: "materials/DynamicBackground.tsx", symbol: "DynamicBackground", matte: false },
      { relPath: "browse/BrowsePrimitives.tsx", symbol: "BrowseIcon", matte: true },
      { relPath: "browse/BrowseExploreView.tsx", symbol: "BrowseExploreView", matte: true },
      { relPath: "shell/shortcuts.ts", symbol: "resolveShortcut", matte: true },
    ] as const;

    for (const { relPath, symbol, matte } of paritySurfaces) {
      const { raw, code } = loadComponent(relPath);
      expect(raw.length).toBeGreaterThan(200);
      expect(code).toContain(`export function ${symbol}`);
      expect(code.match(HEX_COLOR_RE) ?? []).toEqual([]);
      const lower = raw.toLowerCase();
      for (const token of N40_EXCLUDED_TOKENS) expect(lower).not.toContain(token);
      expect(code).not.toMatch(/\blit_chars\b/);
      expect(code).not.toMatch(/\btestId\b/);
      expect(code).not.toMatch(/\bcontentStyle\s*=/);
      expect(stripEachKeys(code)).not.toMatch(/\bkey\s*=\s*\{/);
      if (matte) {
        expect(code.match(/\bglassProps\s*\(/g) ?? []).toEqual([]);
        expect(code).not.toMatch(/\bbackdropFilter\s*:/);
      }
    }

    const dynamicBg = loadComponent("materials/DynamicBackground.tsx").code;
    expect(dynamicBg).toContain("DYNAMIC_BACKGROUND_WGSL");
    expect(dynamicBg).toContain("resolveDynamicBackground");
  });

  test("newly wired shell surfaces: CommandPalette, responsive helpers, and theme engine", async () => {
    // CommandPalette + model stay token-clean and N40-safe.
    for (const { relPath, symbol } of [
      { relPath: "palette/CommandPalette.tsx", symbol: "export function CommandPalette" },
      { relPath: "palette/palette_model.ts", symbol: "export function filterPaletteItems" },
      { relPath: "shell/shell_helpers.ts", symbol: "export function computeSidebarMode" },
    ]) {
      const { raw, code } = loadComponent(relPath);
      expect(raw.length).toBeGreaterThan(200);
      expect(code).toContain(symbol);
      expect(code.match(HEX_COLOR_RE) ?? []).toEqual([]);
      const lower = raw.toLowerCase();
      for (const token of N40_EXCLUDED_TOKENS) expect(lower).not.toContain(token);
      expect(code).not.toMatch(/\blit_chars\b/);
      expect(code).not.toMatch(/\btestId\b/);
      expect(code).not.toMatch(/\bcontentStyle\s*=/);
    }

    // Cross-platform responsive helpers cover expanded, rail, and compact breakpoints.
    const { computeSidebarMode, computeSidebarTopPadding, computeTopBarHeight } = await import(
      "./shell/shell_helpers"
    );
    expect(computeSidebarMode(1440)).toBe("expanded");
    expect(computeSidebarMode(1024)).toBe("rail");
    expect(computeSidebarMode(800)).toBe("compact");
    expect(computeSidebarTopPadding(true, 52)).toBeGreaterThanOrEqual(48);
    expect(computeSidebarTopPadding(false, 52)).toBe(18);
    expect(computeTopBarHeight(true, 52)).toBeGreaterThanOrEqual(54);
    expect(computeTopBarHeight(false, 52)).toBe(56);

    // Theme engine exposes canonical/community/editorial palettes with valid resolution.
    const themesMod = await import("../themes");
    expect(themesMod.CANONICAL_THEMES.length).toBeGreaterThanOrEqual(4);
    expect(themesMod.COMMUNITY_THEMES.length).toBeGreaterThanOrEqual(7);
    expect(themesMod.ALL_THEMES.length).toBe(
      themesMod.CANONICAL_THEMES.length + themesMod.COMMUNITY_THEMES.length,
    );
    expect(Object.keys(themesMod.EDITORIAL_PALETTES).length).toBeGreaterThanOrEqual(6);
    for (const def of themesMod.ALL_THEMES) {
      const resolved = themesMod.resolveTheme({
        themeId: def.id,
        appearanceMode: def.appearance === "light" ? "light" : "dark",
        systemPolarity: "dark",
        customizer: def.preset,
        artworkPaletteId: null,
        preferredRenderTier: "TierA:KawarpMesh",
        opaqueFallback: false,
        reducedMotion: false,
      });
      expect(resolved.tokens.foundation.length).toBeGreaterThan(0);
      expect(resolved.tokens.ink_active.length).toBeGreaterThan(0);
      expect(resolved.tokens.destructive.length).toBeGreaterThan(0);
    }
  });

  test("all src/native modules contain zero whiteSpace and zero React key props outside <Each>", () => {
    const files = collectSourceFiles(NATIVE_DIR);
    expect(files.length).toBeGreaterThan(0);
    const whiteSpaceHits: string[] = [];
    const reactKeyHits: string[] = [];

    for (const abs of files) {
      const code = stripComments(readFileSync(abs, "utf8"));
      const rel = relative(NATIVE_DIR, abs);
      if (/\bwhiteSpace\b/.test(code)) whiteSpaceHits.push(rel);
      if (/\bkey\s*=\s*\{/.test(stripEachKeys(code))) reactKeyHits.push(rel);
    }

    expect(whiteSpaceHits).toEqual([]);
    expect(reactKeyHits).toEqual([]);
  });

  test("fast module boundaries: NativeApp avoids heavy direct imports, shell/materials stay decoupled, zero runtime cycles", () => {
    const nativeAppRaw = readFileSync(join(APP_DIR, "NativeApp.tsx"), "utf8");
    expect(nativeAppRaw.split(/\r?\n/).length).toBeLessThanOrEqual(200);
    const nativeAppCode = stripComments(nativeAppRaw);
    expect(nativeAppCode).not.toMatch(
      /from\s+["'][^"']*(?:SearchView|MusicVideoView|LibraryView|SettingsView|ChannelView|SubscriptionsView|ListenTogetherView|CollectionDetailView|ShortsView|HomeView|ytmusic_live|themes_catalog)["']/,
    );

    const nativeFiles = collectSourceFiles(NATIVE_DIR);
    const upwardImports: string[] = [];
    for (const abs of nativeFiles) {
      const rel = relative(NATIVE_DIR, abs);
      if (!rel.startsWith("shell/") && !rel.startsWith("materials/")) continue;
      const code = stripComments(readFileSync(abs, "utf8"));
      if (/from\s+["'][^"']*(?:app_controller|app_routes|app_overlays|ytmusic_live)["']/.test(code)) {
        upwardImports.push(rel);
      }
    }
    expect(upwardImports).toEqual([]);

    // Runtime import cycle check across clients/nsh_desktop/src (type-only imports excluded).
    const srcFiles = collectSourceFiles(join(APP_DIR, "src"));
    const srcSet = new Set(srcFiles);
    const graph = new Map<string, string[]>();
    const importRe = /(?:import|export)\s+(?!type\b)(?:[^"']*?from\s+)?["'](\.[^"']+)["']/g;

    for (const abs of srcFiles) {
      const code = stripComments(readFileSync(abs, "utf8"));
      const targets: string[] = [];
      let match: RegExpExecArray | null;
      importRe.lastIndex = 0;
      while ((match = importRe.exec(code)) !== null) {
        const base = resolve(dirname(abs), match[1]!);
        const hit = [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")].find(
          (candidate) => srcSet.has(candidate),
        );
        if (hit) targets.push(hit);
      }
      graph.set(abs, targets);
    }

    const state = new Map<string, number>();
    const stack: string[] = [];
    const runtimeCycles: string[] = [];
    const dfs = (node: string): void => {
      state.set(node, 1);
      stack.push(node);
      for (const next of graph.get(node) ?? []) {
        const s = state.get(next) ?? 0;
        if (s === 0) dfs(next);
        else if (s === 1) {
          const idx = stack.indexOf(next);
          runtimeCycles.push([...stack.slice(idx), next].map((p) => relative(APP_DIR, p)).join(" -> "));
        }
      }
      stack.pop();
      state.set(node, 2);
    };
    for (const node of graph.keys()) {
      if ((state.get(node) ?? 0) === 0) dfs(node);
    }
    expect(runtimeCycles).toEqual([]);
  });
});
