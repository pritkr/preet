#!/usr/bin/env bun
import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  NATIVE_UI_DIR,
  RAW_HEX_FILES,
  listNativeUiFiles,
  scanNoRawHex,
  scanRepo,
  stripComments,
  stripTestSections,
} from "./check_no_raw_hex";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function tempRepo(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "raw-hex-"));
  roots.push(root);
  for (const [name, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, name)), { recursive: true });
    await writeFile(join(root, name), content);
  }
  return root;
}

describe("raw hex color guard", () => {
  test("accepts semantic tokens and non-color syntax", () => {
    const rust = [
      'pub const TOKEN_ROW_BG: &str = "surface";',
      "#[derive(Clone, Copy, Debug, PartialEq)]",
      "pub struct Row { pub bg: Rgb, pub ink: Rgb }",
      "let color = palette.ink.active;",
    ].join("\n");
    expect(scanNoRawHex(rust, "ui_shell.rs")).toEqual([]);
    const blood = [
      "namespace preet_blood_ui;",
      "pub fn build() -> TrackRowModel {",
      "  TrackRowModel { title_color: palette.ink.active, accent_color: palette.accent_vivid }",
      "}",
    ].join("\n");
    expect(scanNoRawHex(blood, "components.blood")).toEqual([]);
  });

  test("detects #RGB, #RRGGBB and #RRGGBBAA literals with line numbers", () => {
    const text = [
      'let a = "#fff";',
      'let b = "#1a2b3c"; // trailing',
      'let c = "#112233aa";',
      'let d = ("#FFF", "#A1b2C3")',
    ].join("\n");
    const hits = scanNoRawHex(text, "x.rs");
    expect(hits).toEqual([
      { file: "x.rs", line: 1, literal: "#fff" },
      { file: "x.rs", line: 2, literal: "#1a2b3c" },
      { file: "x.rs", line: 3, literal: "#112233aa" },
      { file: "x.rs", line: 4, literal: "#FFF" },
      { file: "x.rs", line: 4, literal: "#A1b2C3" },
    ]);
  });

  test("ignores hex-like text in line, doc, and block comments while preserving lines", () => {
    const text = [
      "// #fff",
      "/// #1a2b3c",
      "//! #112233aa",
      "/* #fff",
      "   #1a2b3c */",
      'let clean = "surface"; // #abcdef',
      "/* outer /* nested #fff */ still #123456 */",
      'let raw = "#00ff00";',
    ].join("\n");
    expect(scanNoRawHex(text, "x.rs")).toEqual([
      { file: "x.rs", line: 8, literal: "#00ff00" },
    ]);
    expect(stripComments(text).split("\n")).toHaveLength(8);
  });

  test("ignores hex-like runs inside non-color identifiers and malformed lengths", () => {
    const text = [
      "#define COLOR 1",
      "#fade",
      "#12345",
      "#1234567",
      "#fffZ",
      "prefix#fff",
      "#ggg",
      'url = "page#add"',
    ].join("\n");
    expect(scanNoRawHex(text, "x.blood")).toEqual([]);
  });

  test("preserves strings containing comment-like sequences and escaped quotes", () => {
    const text = [
      'const url = "https://example.com/#fff";',
      'const escaped = "\\"not a comment #112233";',
      'const trailingSlash = "dir\\\\"; // #abcdef',
      'const afterSlash = "#0f0";',
    ].join("\n");
    expect(scanNoRawHex(text, "x.ts")).toEqual([
      { file: "x.ts", line: 1, literal: "#fff" },
      { file: "x.ts", line: 2, literal: "#112233" },
      { file: "x.ts", line: 4, literal: "#0f0" },
    ]);
  });

  test("handles empty input, unterminated comments, and CRLF line numbers", () => {
    expect(scanNoRawHex("", "empty.ts")).toEqual([]);
    expect(scanNoRawHex('let ok = "surface";\r\n// #fff\r\nlet bad = "#abc";', "crlf.ts")).toEqual([
      { file: "crlf.ts", line: 3, literal: "#abc" },
    ]);
    expect(scanNoRawHex('let a = "#fff"; /* unterminated #112233', "unterm.ts")).toEqual([
      { file: "unterm.ts", line: 1, literal: "#fff" },
    ]);
  });

  test("skips Rust cfg(test) and mod tests sections only", () => {
    const text = [
      'pub const TOKEN: &str = "surface";',
      "#[cfg(test)]",
      "mod tests {",
      "    #[test]",
      "    fn raw() {",
      '        assert_eq!("#fff", "#1a2b3c");',
      "    }",
      "}",
      'mod tests { fn nested() { let _ = "#112233aa"; } }',
      'pub fn after() { let bad = "#abc"; }',
    ].join("\n");
    expect(scanNoRawHex(text, "ui_shell.rs")).toEqual([
      { file: "ui_shell.rs", line: 10, literal: "#abc" },
    ]);
    // Non-Rust files must not have test-section skipping applied.
    expect(scanNoRawHex(text, "ui.blood")).toHaveLength(4);
    expect(stripTestSections('#[cfg(test)]\nmod tests {\n let _ = "#fff";\n}', "x.rs")).not.toContain("#fff");
  });

  test("stripTestSections handles custom cfg(test) mod names and braces inside strings", () => {
    const text = [
      "#[cfg(test)]",
      "mod custom_checks {",
      '    let brace = "}";',
      '    let ignored = "#fff";',
      "}",
      'pub const AFTER: &str = "#123456";',
    ].join("\n");
    expect(scanNoRawHex(text, "x.rs")).toEqual([
      { file: "x.rs", line: 6, literal: "#123456" },
    ]);
    // Non-mod #[cfg(test)] item is not blanked out.
    const cfgConst = '#[cfg(test)]\nconst RAW: &str = "#abc";\n';
    expect(scanNoRawHex(cfgConst, "x.rs")).toEqual([
      { file: "x.rs", line: 2, literal: "#abc" },
    ]);
  });

  test("detects multiple adjacent hex literals on one line and at EOF without newline", () => {
    const text = '"#fff":"#000","#123456aa"';
    expect(scanNoRawHex(text, "adj.tsx")).toEqual([
      { file: "adj.tsx", line: 1, literal: "#fff" },
      { file: "adj.tsx", line: 1, literal: "#000" },
      { file: "adj.tsx", line: 1, literal: "#123456aa" },
    ]);
  });

  test("listNativeUiFiles returns empty array when native UI dir does not exist", async () => {
    const root = await tempRepo({});
    expect(await listNativeUiFiles(root)).toEqual([]);
  });

  test("scanRepo reports clean real repo UI files", async () => {
    const repoRoot = join(import.meta.dir, "..");
    expect(RAW_HEX_FILES).toHaveLength(4);
    expect(await scanRepo(repoRoot)).toEqual([]);
  });

  test("scanRepo reports violations in owned UI files under a root", async () => {
    const root = await tempRepo({
      [RAW_HEX_FILES[0]]: 'pub const TOKEN: &str = "surface";\nlet raw = "#fff";\n',
      [RAW_HEX_FILES[1]]: "// clean\npub const X: u8 = 1;\n",
      [RAW_HEX_FILES[2]]: "namespace preet_blood_ui;\n// #1a2b3c\n",
      [RAW_HEX_FILES[3]]: 'let raw = "#112233aa";\n',
    });
    expect(await scanRepo(root)).toEqual([
      { file: join(root, RAW_HEX_FILES[0]), line: 2, literal: "#fff" },
      { file: join(root, RAW_HEX_FILES[3]), line: 1, literal: "#112233aa" },
    ]);
  });

  test("native dir discovery scans .ts/.tsx files and skips .nsh/ and *.test.*", async () => {
    const root = await tempRepo({
      [RAW_HEX_FILES[0]]: "// clean\n",
      [RAW_HEX_FILES[1]]: "// clean\n",
      [RAW_HEX_FILES[2]]: "// clean\n",
      [RAW_HEX_FILES[3]]: "// clean\n",
      [`${NATIVE_UI_DIR}/library/LibraryView.tsx`]: 'export const c = "#112233";\n',
      [`${NATIVE_UI_DIR}/icons/PreetIcons.tsx`]: 'export const ok = "token.ink";\n',
      [`${NATIVE_UI_DIR}/shell/helpers.ts`]: 'export const h = "#abc";\n',
      [`${NATIVE_UI_DIR}/shell/.nsh/types/os.d.ts`]: 'export const ignored = "#fff";\n',
      [`${NATIVE_UI_DIR}/shell/helpers.test.ts`]: 'export const ignored = "#deadbe";\n',
      [`${NATIVE_UI_DIR}/library/LibraryView.test.tsx`]: 'export const ignored = "#000000ff";\n',
      [`${NATIVE_UI_DIR}/notes.md`]: "#fff\n",
    });
    expect(await listNativeUiFiles(root)).toEqual([
      join(NATIVE_UI_DIR, "icons/PreetIcons.tsx"),
      join(NATIVE_UI_DIR, "library/LibraryView.tsx"),
      join(NATIVE_UI_DIR, "shell/helpers.ts"),
    ]);
    expect(await scanRepo(root)).toEqual([
      { file: join(root, NATIVE_UI_DIR, "library/LibraryView.tsx"), line: 1, literal: "#112233" },
      { file: join(root, NATIVE_UI_DIR, "shell/helpers.ts"), line: 1, literal: "#abc" },
    ]);
  });
});

const WAVE2_VIEW_FILES = [
  `${NATIVE_UI_DIR}/shell/BottomNavBar.tsx`,
  `${NATIVE_UI_DIR}/browse/BrowseExploreView.tsx`,
  `${NATIVE_UI_DIR}/video/MusicVideoView.tsx`,
  `${NATIVE_UI_DIR}/rooms/ListenTogetherView.tsx`,
  `${NATIVE_UI_DIR}/palette/CommandPalette.tsx`,
  `${NATIVE_UI_DIR}/player/NowPlayingStage.tsx`,
  `${NATIVE_UI_DIR}/player/StageMediaPane.tsx`,
  `${NATIVE_UI_DIR}/player/MiniPlayer.tsx`,
  `${NATIVE_UI_DIR}/player/TransportBar.tsx`,
  `${NATIVE_UI_DIR}/player/OutputDevicesPopup.tsx`,
  `${NATIVE_UI_DIR}/settings/SettingsSectionsLook.tsx`,
  `${NATIVE_UI_DIR}/settings/SettingsSectionsAudio.tsx`,
  `${NATIVE_UI_DIR}/account/DeviceCodeSignInView.tsx`,
  `${NATIVE_UI_DIR}/account/EmbeddedAuthWebView.tsx`,
] as const;

describe("Wave 2 native UI coverage", () => {
  test("native dir discovery includes BottomNavBar and Wave 2 views and repo stays clean", async () => {
    const repoRoot = join(import.meta.dir, "..");
    const discovered = new Set(await listNativeUiFiles(repoRoot));
    for (const file of WAVE2_VIEW_FILES) {
      expect(discovered.has(file)).toBe(true);
    }
    expect(await scanRepo(repoRoot)).toEqual([]);
  });

  test("scanRepo flags raw hex in BottomNavBar and Wave 2 views", async () => {
    const root = await tempRepo({
      [RAW_HEX_FILES[0]]: "// clean\n",
      [RAW_HEX_FILES[1]]: "// clean\n",
      [RAW_HEX_FILES[2]]: "// clean\n",
      [RAW_HEX_FILES[3]]: "// clean\n",
      [`${NATIVE_UI_DIR}/palette/CommandPalette.tsx`]: 'export const token = "ink.active";\n',
      [`${NATIVE_UI_DIR}/rooms/ListenTogetherView.tsx`]: 'export const z = "#abc";\n',
      [`${NATIVE_UI_DIR}/shell/BottomNavBar.tsx`]: 'export const x = "#112233";\n',
      [`${NATIVE_UI_DIR}/video/MusicVideoView.tsx`]: 'export const y = "rgba(0,0,0,0.5)";\n',
    });
    expect(await scanRepo(root)).toEqual([
      { file: join(root, NATIVE_UI_DIR, "rooms/ListenTogetherView.tsx"), line: 1, literal: "#abc" },
      { file: join(root, NATIVE_UI_DIR, "shell/BottomNavBar.tsx"), line: 1, literal: "#112233" },
    ]);
  });
});

const WAVE3_WAVE4_NATIVE_FILES = [
  `${NATIVE_UI_DIR}/app_controller.ts`,
  `${NATIVE_UI_DIR}/app_overlays.tsx`,
  `${NATIVE_UI_DIR}/library/library_model.ts`,
  `${NATIVE_UI_DIR}/library/playlist_io.ts`,
  `${NATIVE_UI_DIR}/materials/DynamicBackground.tsx`,
  `${NATIVE_UI_DIR}/materials/dynamic_background_model.ts`,
  `${NATIVE_UI_DIR}/materials/glass_policy.ts`,
  `${NATIVE_UI_DIR}/materials/themes_catalog.ts`,
  `${NATIVE_UI_DIR}/palette/palette_model.ts`,
  `${NATIVE_UI_DIR}/platform/back_handler.ts`,
  `${NATIVE_UI_DIR}/platform/back_stack.ts`,
  `${NATIVE_UI_DIR}/platform/breakpoints.ts`,
  `${NATIVE_UI_DIR}/platform/haptics.ts`,
  `${NATIVE_UI_DIR}/platform/insets_and_targets.ts`,
  `${NATIVE_UI_DIR}/platform/material_policy.ts`,
  `${NATIVE_UI_DIR}/platform/media_session.ts`,
  `${NATIVE_UI_DIR}/platform/nsh_adapter.ts`,
  `${NATIVE_UI_DIR}/platform/platform_provider.ts`,
  `${NATIVE_UI_DIR}/platform/platform_types.ts`,
  `${NATIVE_UI_DIR}/player/DynamicBackground.tsx`,
  `${NATIVE_UI_DIR}/player/mini_player.ts`,
  `${NATIVE_UI_DIR}/player/output_devices.ts`,
  `${NATIVE_UI_DIR}/player/stage_media.ts`,
  `${NATIVE_UI_DIR}/rooms/rooms_model.ts`,
  `${NATIVE_UI_DIR}/settings/settings_model.ts`,
  `${NATIVE_UI_DIR}/v1_props.ts`,
  `${NATIVE_UI_DIR}/video/video_model.ts`,
] as const;

describe("Wave 3/4 native UI coverage", () => {
  test("native dir discovery includes Wave 3/4 files and repo stays clean", async () => {
    const repoRoot = join(import.meta.dir, "..");
    const discovered = new Set(await listNativeUiFiles(repoRoot));
    for (const file of WAVE3_WAVE4_NATIVE_FILES) {
      expect(discovered.has(file)).toBe(true);
    }
    expect(await scanRepo(repoRoot)).toEqual([]);
  });

  test("scanRepo flags raw hex in Wave 3/4 files", async () => {
    const root = await tempRepo({
      [RAW_HEX_FILES[0]]: "// clean\n",
      [RAW_HEX_FILES[1]]: "// clean\n",
      [RAW_HEX_FILES[2]]: "// clean\n",
      [RAW_HEX_FILES[3]]: "// clean\n",
      [`${NATIVE_UI_DIR}/app_overlays.tsx`]: 'export const a = "#fff";\n',
      [`${NATIVE_UI_DIR}/library/playlist_io.ts`]: 'export const b = "token.ink";\n',
      [`${NATIVE_UI_DIR}/materials/DynamicBackground.tsx`]: 'export const c = "#112233";\n',
      [`${NATIVE_UI_DIR}/player/DynamicBackground.tsx`]: 'export const d = "#00ff00";\n',
      [`${NATIVE_UI_DIR}/platform/material_policy.ts`]: 'export const e = "#abc";\n',
    });
    expect(await scanRepo(root)).toEqual([
      { file: join(root, NATIVE_UI_DIR, "app_overlays.tsx"), line: 1, literal: "#fff" },
      { file: join(root, NATIVE_UI_DIR, "materials/DynamicBackground.tsx"), line: 1, literal: "#112233" },
      { file: join(root, NATIVE_UI_DIR, "platform/material_policy.ts"), line: 1, literal: "#abc" },
      { file: join(root, NATIVE_UI_DIR, "player/DynamicBackground.tsx"), line: 1, literal: "#00ff00" },
    ]);
  });
});

const WAVE5_NATIVE_FILES = [
  `${NATIVE_UI_DIR}/insights/index.ts`,
  `${NATIVE_UI_DIR}/insights/insights_model.ts`,
  `${NATIVE_UI_DIR}/insights/ListeningInsightsView.tsx`,
  `${NATIVE_UI_DIR}/library/ListeningInsightsView.tsx`,
  `${NATIVE_UI_DIR}/library/library_model.ts`,
  `${NATIVE_UI_DIR}/library/playlist_io.ts`,
  `${NATIVE_UI_DIR}/platform/media_session.ts`,
  `${NATIVE_UI_DIR}/player/lyrics_export.ts`,
  `${NATIVE_UI_DIR}/player/StageLyricsControls.tsx`,
  `${NATIVE_UI_DIR}/rooms/rooms_model.ts`,
  `${NATIVE_UI_DIR}/settings/settings_model.ts`,
] as const;

const WAVE5_POLICY_SOURCE_FILES = [
  "clients/nsh_desktop/src/api/lyrics.ts",
  "clients/nsh_desktop/src/api/lyrics_export.ts",
  "clients/nsh_desktop/src/api/lyrics_translit.ts",
  "clients/nsh_desktop/src/api/sponsorblock_ryd.ts",
  "clients/nsh_desktop/src/model/listening_insights.ts",
  "clients/nsh_desktop/src/model/local_track.ts",
  "clients/nsh_desktop/src/model/smart_radio.ts",
  "clients/nsh_desktop/src/runtime/local_library_client.ts",
  "clients/nsh_desktop/src/runtime/radio_engine.ts",
  "tools/bridge/local_folder_scanner.ts",
  "tools/bridge/local_library.ts",
  "tools/bridge/media_keys.ts",
  "tools/bridge/os_media_session.ts",
] as const;

describe("Wave 5 native UI and policy source coverage", () => {
  test("native dir discovery includes Wave 4/5 files and repo stays clean", async () => {
    const repoRoot = join(import.meta.dir, "..");
    const discovered = new Set(await listNativeUiFiles(repoRoot));
    for (const file of WAVE5_NATIVE_FILES) {
      expect(discovered.has(file)).toBe(true);
    }
    expect(await scanRepo(repoRoot)).toEqual([]);
  });

  test("Wave 4/5 policy source modules contain zero raw hex literals", () => {
    const repoRoot = join(import.meta.dir, "..");
    for (const rel of WAVE5_POLICY_SOURCE_FILES) {
      const source = readFileSync(join(repoRoot, rel), "utf8");
      expect(scanNoRawHex(source, rel)).toEqual([]);
    }
  });

  test("scanRepo flags raw hex in Wave 4/5 native files", async () => {
    const root = await tempRepo({
      [RAW_HEX_FILES[0]]: "// clean\n",
      [RAW_HEX_FILES[1]]: "// clean\n",
      [RAW_HEX_FILES[2]]: "// clean\n",
      [RAW_HEX_FILES[3]]: "// clean\n",
      [`${NATIVE_UI_DIR}/insights/insights_model.ts`]: 'export const a = "#fff";\n',
      [`${NATIVE_UI_DIR}/library/ListeningInsightsView.tsx`]: 'export const b = "ink.active";\n',
      [`${NATIVE_UI_DIR}/player/lyrics_export.ts`]: 'export const c = "var(--preet-surface)";\n',
      [`${NATIVE_UI_DIR}/platform/media_session.ts`]: 'export const d = "#112233";\n',
    });
    expect(await scanRepo(root)).toEqual([
      { file: join(root, NATIVE_UI_DIR, "insights/insights_model.ts"), line: 1, literal: "#fff" },
      { file: join(root, NATIVE_UI_DIR, "platform/media_session.ts"), line: 1, literal: "#112233" },
    ]);
  });
});

const WAVE6_NATIVE_FILES = [
  `${NATIVE_UI_DIR}/insights/ListeningInsightsView.tsx`,
  `${NATIVE_UI_DIR}/library/ListeningInsightsView.tsx`,
  `${NATIVE_UI_DIR}/player/StageLyricsControls.tsx`,
  `${NATIVE_UI_DIR}/app_overlays.tsx`,
  `${NATIVE_UI_DIR}/app_controller.ts`,
] as const;

const WAVE6_POLICY_SOURCE_FILES = [
  "clients/nsh_desktop/src/api/browse.ts",
  "clients/nsh_desktop/src/api/catalog.ts",
  "clients/nsh_desktop/src/api/lyrics.ts",
  "clients/nsh_desktop/src/runtime/playback_controller.ts",
  "clients/nsh_desktop/src/runtime/session_prefs.ts",
] as const;

const WAVE8_BEAUTY_VIEW_FILES = [
  `${NATIVE_UI_DIR}/account/AccountView.tsx`,
  `${NATIVE_UI_DIR}/account/SignInSheet.tsx`,
  `${NATIVE_UI_DIR}/account/SignOutSheet.tsx`,
  `${NATIVE_UI_DIR}/app_overlays.tsx`,
  `${NATIVE_UI_DIR}/browse/BrowseExploreView.tsx`,
  `${NATIVE_UI_DIR}/browse/BrowsePrimitives.tsx`,
  `${NATIVE_UI_DIR}/browse/CollectionDetailView.tsx`,
  `${NATIVE_UI_DIR}/browse/HomeView.tsx`,
  `${NATIVE_UI_DIR}/browse/SearchView.tsx`,
  `${NATIVE_UI_DIR}/browse/TrackCard.tsx`,
  `${NATIVE_UI_DIR}/insights/ListeningInsightsView.tsx`,
  `${NATIVE_UI_DIR}/library/LibraryImportSheet.tsx`,
  `${NATIVE_UI_DIR}/library/LibraryPlaylistsTab.tsx`,
  `${NATIVE_UI_DIR}/library/LibraryView.tsx`,
  `${NATIVE_UI_DIR}/onboarding/OnboardingTour.tsx`,
  `${NATIVE_UI_DIR}/palette/CommandPalette.tsx`,
  `${NATIVE_UI_DIR}/player/LyricsPanel.tsx`,
  `${NATIVE_UI_DIR}/player/MiniPlayer.tsx`,
  `${NATIVE_UI_DIR}/player/OutputDevicesPopup.tsx`,
  `${NATIVE_UI_DIR}/player/QueuePanel.tsx`,
  `${NATIVE_UI_DIR}/rooms/ListenTogetherView.tsx`,
  `${NATIVE_UI_DIR}/settings/SettingsPrimitives.tsx`,
  `${NATIVE_UI_DIR}/settings/SettingsSectionsAudio.tsx`,
  `${NATIVE_UI_DIR}/settings/SettingsSectionsLook.tsx`,
  `${NATIVE_UI_DIR}/settings/SettingsView.tsx`,
  `${NATIVE_UI_DIR}/shell/BottomNavBar.tsx`,
  `${NATIVE_UI_DIR}/shell/TopBar.tsx`,
  `${NATIVE_UI_DIR}/video/MusicVideoView.tsx`,
] as const;

describe("Wave 8 beauty views — zero raw hex coverage", () => {
  test("native dir discovery includes every Wave 8 beauty view and repo stays clean", async () => {
    const repoRoot = join(import.meta.dir, "..");
    const discovered = new Set(await listNativeUiFiles(repoRoot));
    for (const file of WAVE8_BEAUTY_VIEW_FILES) {
      expect(discovered.has(file), file).toBe(true);
      const source = readFileSync(join(repoRoot, file), "utf8");
      expect(source.length, file).toBeGreaterThan(200);
      expect(scanNoRawHex(source, file), file).toEqual([]);
    }
    expect(await scanRepo(repoRoot)).toEqual([]);
  });

  test("scanRepo flags raw hex in Wave 8 beauty views", async () => {
    const root = await tempRepo({
      [RAW_HEX_FILES[0]]: "// clean\n",
      [RAW_HEX_FILES[1]]: "// clean\n",
      [RAW_HEX_FILES[2]]: "// clean\n",
      [RAW_HEX_FILES[3]]: "// clean\n",
      [`${NATIVE_UI_DIR}/browse/BrowsePrimitives.tsx`]: 'export const a = "var(--preet-surface)";\n',
      [`${NATIVE_UI_DIR}/library/LibraryPlaylistsTab.tsx`]: 'export const b = "#0f0f0f";\n',
      [`${NATIVE_UI_DIR}/onboarding/OnboardingTour.tsx`]: 'export const c = "#fff";\n',
      [`${NATIVE_UI_DIR}/settings/SettingsSectionsAudio.tsx`]: 'export const d = "ink.active";\n',
      [`${NATIVE_UI_DIR}/shell/TopBar.tsx`]: 'export const e = "#112233aa";\n',
    });
    expect(await scanRepo(root)).toEqual([
      { file: join(root, NATIVE_UI_DIR, "library/LibraryPlaylistsTab.tsx"), line: 1, literal: "#0f0f0f" },
      { file: join(root, NATIVE_UI_DIR, "onboarding/OnboardingTour.tsx"), line: 1, literal: "#fff" },
      { file: join(root, NATIVE_UI_DIR, "shell/TopBar.tsx"), line: 1, literal: "#112233aa" },
    ]);
  });
});

describe("Wave 6 native UI and policy source coverage", () => {
  test("every discovered Wave 1–6 native UI file is scanned and the repo stays clean", async () => {
    const repoRoot = join(import.meta.dir, "..");
    const discovered = await listNativeUiFiles(repoRoot);
    expect(discovered.length).toBeGreaterThan(60);
    for (const file of WAVE6_NATIVE_FILES) {
      expect(discovered).toContain(file);
    }
    for (const file of discovered) {
      expect(scanNoRawHex(readFileSync(join(repoRoot, file), "utf8"), file)).toEqual([]);
    }
    expect(await scanRepo(repoRoot)).toEqual([]);
  });

  test("Wave 6 policy source modules contain zero raw hex literals", () => {
    const repoRoot = join(import.meta.dir, "..");
    for (const rel of WAVE6_POLICY_SOURCE_FILES) {
      const source = readFileSync(join(repoRoot, rel), "utf8");
      expect(scanNoRawHex(source, rel)).toEqual([]);
    }
  });

  test("scanRepo flags raw hex in Wave 6 native files", async () => {
    const root = await tempRepo({
      [RAW_HEX_FILES[0]]: "// clean\n",
      [RAW_HEX_FILES[1]]: "// clean\n",
      [RAW_HEX_FILES[2]]: "// clean\n",
      [RAW_HEX_FILES[3]]: "// clean\n",
      [`${NATIVE_UI_DIR}/insights/ListeningInsightsView.tsx`]: 'export const a = "#fff";\n',
      [`${NATIVE_UI_DIR}/player/StageLyricsControls.tsx`]: 'export const b = "ink.active";\n',
      [`${NATIVE_UI_DIR}/app_overlays.tsx`]: 'export const c = "#112233";\n',
    });
    expect(await scanRepo(root)).toEqual([
      { file: join(root, NATIVE_UI_DIR, "app_overlays.tsx"), line: 1, literal: "#112233" },
      { file: join(root, NATIVE_UI_DIR, "insights/ListeningInsightsView.tsx"), line: 1, literal: "#fff" },
    ]);
  });
});

const WAVE2_5_NATIVE_AUDIT_FILES = [
  `${NATIVE_UI_DIR}/app_routes.tsx`,
  `${NATIVE_UI_DIR}/browse/ShortsView.tsx`,
  `${NATIVE_UI_DIR}/browse/shorts_helpers.ts`,
  `${NATIVE_UI_DIR}/library/LibraryDownloadsTab.tsx`,
  `${NATIVE_UI_DIR}/settings/SettingsSectionsPrivacy.tsx`,
  `${NATIVE_UI_DIR}/subscriptions/ChannelView.tsx`,
  `${NATIVE_UI_DIR}/subscriptions/FeedGroupsBar.tsx`,
  `${NATIVE_UI_DIR}/subscriptions/SubscriptionsView.tsx`,
  `${NATIVE_UI_DIR}/subscriptions/opml_io.ts`,
  `${NATIVE_UI_DIR}/subscriptions/subscriptions_controller.ts`,
  `${NATIVE_UI_DIR}/video/ChaptersBar.tsx`,
  `${NATIVE_UI_DIR}/video/CommentsPanel.tsx`,
  `${NATIVE_UI_DIR}/video/DescriptionSheet.tsx`,
  `${NATIVE_UI_DIR}/video/MusicVideoView.tsx`,
  `${NATIVE_UI_DIR}/video/index.ts`,
  `${NATIVE_UI_DIR}/video/sponsorblock_loop.ts`,
  `${NATIVE_UI_DIR}/video/video_model.ts`,
] as const;

const WAVE2_5_RUNTIME_CLIENT_FILES = [
  "clients/nsh_desktop/src/runtime/auth_client.ts",
  "clients/nsh_desktop/src/runtime/downloads_client.ts",
  "clients/nsh_desktop/src/runtime/local_library_client.ts",
  "clients/nsh_desktop/src/runtime/store_client.ts",
  "clients/nsh_desktop/src/runtime/subscriptions_client.ts",
  "clients/nsh_desktop/src/runtime/watch_client.ts",
] as const;

describe("Wave 2–5 audit — subscriptions, video, downloads, privacy, shorts, routes, runtime clients", () => {
  test("all Wave 2–5 native files are discovered and clean", async () => {
    const repoRoot = join(import.meta.dir, "..");
    const discovered = new Set(await listNativeUiFiles(repoRoot));
    for (const rel of WAVE2_5_NATIVE_AUDIT_FILES) {
      expect(discovered.has(rel), rel).toBe(true);
      expect(scanNoRawHex(readFileSync(join(repoRoot, rel), "utf8"), rel), rel).toEqual([]);
    }
  });

  test("all Wave 2–5 runtime *_client.ts modules contain zero raw hex literals", () => {
    const repoRoot = join(import.meta.dir, "..");
    for (const rel of WAVE2_5_RUNTIME_CLIENT_FILES) {
      expect(scanNoRawHex(readFileSync(join(repoRoot, rel), "utf8"), rel), rel).toEqual([]);
    }
  });

  test("scanRepo flags raw hex in Wave 2–5 native files", async () => {
    const root = await tempRepo({
      [RAW_HEX_FILES[0]]: "// clean\n",
      [RAW_HEX_FILES[1]]: "// clean\n",
      [RAW_HEX_FILES[2]]: "// clean\n",
      [RAW_HEX_FILES[3]]: "// clean\n",
      [`${NATIVE_UI_DIR}/subscriptions/ChannelView.tsx`]: 'export const a = "#ff0000";\n',
      [`${NATIVE_UI_DIR}/video/ChaptersBar.tsx`]: 'export const b = "ink.active";\n',
      [`${NATIVE_UI_DIR}/library/LibraryDownloadsTab.tsx`]: 'export const c = "#112233";\n',
      [`${NATIVE_UI_DIR}/settings/SettingsSectionsPrivacy.tsx`]: 'export const d = "#abc";\n',
      [`${NATIVE_UI_DIR}/browse/ShortsView.tsx`]: 'export const e = "#00ff00aa";\n',
      [`${NATIVE_UI_DIR}/app_routes.tsx`]: 'export const f = "#deadbe";\n',
    });
    expect(await scanRepo(root)).toEqual([
      { file: join(root, NATIVE_UI_DIR, "app_routes.tsx"), line: 1, literal: "#deadbe" },
      { file: join(root, NATIVE_UI_DIR, "browse/ShortsView.tsx"), line: 1, literal: "#00ff00aa" },
      { file: join(root, NATIVE_UI_DIR, "library/LibraryDownloadsTab.tsx"), line: 1, literal: "#112233" },
      { file: join(root, NATIVE_UI_DIR, "settings/SettingsSectionsPrivacy.tsx"), line: 1, literal: "#abc" },
      { file: join(root, NATIVE_UI_DIR, "subscriptions/ChannelView.tsx"), line: 1, literal: "#ff0000" },
    ]);
  });
});
