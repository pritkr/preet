import { afterEach, describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { scanRepo, scanSecrets } from "./check_secrets_guard";

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });

async function tempRepo(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "secrets-guard-"));
  roots.push(root);
  for (const [name, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, name)), { recursive: true });
    await writeFile(join(root, name), content);
  }
  return root;
}

// Synthetic patterns are assembled at runtime so this test file itself stays clean.
const BEGIN = "-----BEGIN ";
const END = "-----";
const KEY = "PRIVATE KEY";
const RSA_PRIV = BEGIN + "RSA " + KEY + END;
const EC_PRIV = BEGIN + "EC " + KEY + END;
const OPENSSH_PRIV = BEGIN + "OPENSSH " + KEY + END;
const GENERIC_PRIV = BEGIN + KEY + END;
const GOOG_API = "AIza" + "A".repeat(35);
const GH_TOKEN = "ghp_" + "b".repeat(36);
const GH_OAUTH = "gho_" + "C".repeat(36);

describe("secrets guard", () => {
  test("scanSecrets flags all supported patterns by line", () => {
    const text = ["clean line", RSA_PRIV, EC_PRIV, OPENSSH_PRIV, GENERIC_PRIV, GOOG_API, GH_TOKEN, GH_OAUTH, "short AIza123", "ghp_tooshort"].join("\n");
    const hits = scanSecrets(text, "x.ts");
    expect(hits).toEqual([
      { file: "x.ts", line: 2, kind: "private_key" },
      { file: "x.ts", line: 3, kind: "private_key" },
      { file: "x.ts", line: 4, kind: "private_key" },
      { file: "x.ts", line: 5, kind: "private_key" },
      { file: "x.ts", line: 6, kind: "google_api_key" },
      { file: "x.ts", line: 7, kind: "github_token" },
      { file: "x.ts", line: 8, kind: "github_token" },
    ]);
  });

  test("scanSecrets returns nothing for clean text", () => {
    expect(scanSecrets("const key = process.env.API_KEY;\n// no secrets here", "x.blood")).toEqual([]);
  });

  test("scanRepo walks allowed roots/extensions and skips ignored dirs", async () => {
    const root = await tempRepo({
      "apps/preet/src/main.blood": "clean",
      "clients/tui/src/clean.ts": "clean",
      "packages/core/data/config.json": '{"k": "ok"}',
      "platform/android/preet-core/src/host.h": "#define CLEAN 1",
      "config/appearance/theme.json": '{"accent": "blue"}',
      "packages/core/target/gen.rs": GH_TOKEN,
      "packages/core/.git/config.ts": GOOG_API,
      "packages/core/node_modules/x.json": RSA_PRIV,
      "packages/core/.blood/cache.ts": RSA_PRIV,
      "packages/core/notes.txt": GH_TOKEN,
      "packages/core/readme.md": GOOG_API,
      "other/src/skip.ts": GH_TOKEN,
    });
    expect(await scanRepo(root)).toEqual([]);
  });

  test("scanRepo reports hits with file and line", async () => {
    const root = await tempRepo({
      "apps/preet/src/main.blood": "line one\n" + RSA_PRIV,
      "clients/cli/src/run.ts": "const token = \"" + GH_TOKEN + "\";",
      "config/solver_manifest.json": '{ "apiKey": "' + GOOG_API + '" }',
      "platform/android/preet-core/src/host.c": "#include <stdio.h>",
    });
    expect(await scanRepo(root)).toEqual([
      { file: join(root, "apps/preet/src/main.blood"), line: 2, kind: "private_key" },
      { file: join(root, "clients/cli/src/run.ts"), line: 1, kind: "github_token" },
      { file: join(root, "config/solver_manifest.json"), line: 1, kind: "google_api_key" },
    ]);
  });
});

const REPO_ROOT = join(import.meta.dir, "..");

const WIRE_BOUNDARY_FILES = [
  "tools/dev_media_bridge.ts",
  "tools/bridge/stream_proxy.ts",
  "tools/bridge/mpv_engine.ts",
  "tools/bridge/innertube_resolver.ts",
  "tools/bridge/routes_store_auth.ts",
  "clients/nsh_desktop/src/api/catalog.ts",
  "clients/nsh_desktop/src/api/lyrics.ts",
  "clients/nsh_desktop/src/runtime/desktop_runtime.ts",
  "clients/nsh_desktop/src/runtime/media_service.ts",
  "clients/nsh_desktop/src/runtime/auth_client.ts",
  "clients/nsh_desktop/src/ytmusic_live.ts",
] as const;

describe("Wave 2 secrets-on-wire coverage", () => {
  test("real repo scan stays clean across all Wave 2 sources", async () => {
    expect(await scanRepo(REPO_ROOT)).toEqual([]);
  });

  test("wire-boundary modules contain no secret literals and no console logging", () => {
    for (const rel of WIRE_BOUNDARY_FILES) {
      const source = readFileSync(join(REPO_ROOT, rel), "utf8");
      expect(scanSecrets(source, rel)).toEqual([]);
      expect(source).not.toMatch(/\bconsole\.(?:log|error|warn|debug|info)\s*\(/);
    }
  });

  test("scanRepo covers new nsh_desktop views and api modules", async () => {
    const root = await tempRepo({
      "clients/nsh_desktop/src/native/rooms/rooms_model.ts": 'const token = "' + GOOG_API + '";',
      "clients/nsh_desktop/src/native/video/video_model.ts": 'const leaked = "' + GH_TOKEN + '";',
      "clients/nsh_desktop/src/native/shell/BottomNavBar.tsx": '<Text label="' + GOOG_API + '" />',
      "clients/nsh_desktop/src/api/catalog.ts": "export const safe = 2;",
    });
    expect(await scanRepo(root)).toEqual([
      { file: join(root, "clients/nsh_desktop/src/native/rooms/rooms_model.ts"), line: 1, kind: "google_api_key" },
      { file: join(root, "clients/nsh_desktop/src/native/shell/BottomNavBar.tsx"), line: 1, kind: "google_api_key" },
      { file: join(root, "clients/nsh_desktop/src/native/video/video_model.ts"), line: 1, kind: "github_token" },
    ]);
  });

  test("scanSecrets covers Wave 2 tsx view source when inspected", () => {
    const leakedView = '<Text label="' + GOOG_API + '" />';
    expect(scanSecrets(leakedView, "clients/nsh_desktop/src/native/shell/BottomNavBar.tsx")).toEqual([
      {
        file: "clients/nsh_desktop/src/native/shell/BottomNavBar.tsx",
        line: 1,
        kind: "google_api_key",
      },
    ]);
  });
});

const WAVE45_BOUNDARY_FILES = [
  "tools/bridge/local_folder_scanner.ts",
  "tools/bridge/local_library.ts",
  "tools/bridge/media_keys.ts",
  "tools/bridge/os_media_session.ts",
  "clients/nsh_desktop/src/api/lyrics_export.ts",
  "clients/nsh_desktop/src/api/lyrics_translit.ts",
  "clients/nsh_desktop/src/api/sponsorblock_ryd.ts",
  "clients/nsh_desktop/src/model/listening_insights.ts",
  "clients/nsh_desktop/src/model/local_track.ts",
  "clients/nsh_desktop/src/model/smart_radio.ts",
  "clients/nsh_desktop/src/runtime/local_library_client.ts",
  "clients/nsh_desktop/src/runtime/radio_engine.ts",
  "clients/nsh_desktop/src/native/insights/insights_model.ts",
  "clients/nsh_desktop/src/native/library/playlist_io.ts",
  "clients/nsh_desktop/src/native/platform/media_session.ts",
  "clients/nsh_desktop/src/native/player/lyrics_export.ts",
] as const;

describe("Wave 4/5 secrets-on-wire coverage", () => {
  test("Wave 4/5 policy sources contain no secret literals and no console logging", () => {
    for (const rel of WAVE45_BOUNDARY_FILES) {
      const source = readFileSync(join(REPO_ROOT, rel), "utf8");
      expect(scanSecrets(source, rel)).toEqual([]);
      expect(source).not.toMatch(/\bconsole\.(?:log|error|warn|debug|info)\s*\(/);
    }
  });

  test("Wave 4/5 bridge modules flag leaked secrets when scanned directly", () => {
    const leaked = "export const key = \"" + GOOG_API + "\";\nconst gh = \"" + GH_TOKEN + "\";";
    expect(scanSecrets(leaked, "tools/bridge/os_media_session.ts")).toEqual([
      { file: "tools/bridge/os_media_session.ts", line: 1, kind: "google_api_key" },
      { file: "tools/bridge/os_media_session.ts", line: 2, kind: "github_token" },
    ]);
    expect(scanSecrets(leaked, "clients/nsh_desktop/src/api/sponsorblock_ryd.ts")).toEqual([
      { file: "clients/nsh_desktop/src/api/sponsorblock_ryd.ts", line: 1, kind: "google_api_key" },
      { file: "clients/nsh_desktop/src/api/sponsorblock_ryd.ts", line: 2, kind: "github_token" },
    ]);
  });

  test("scanRepo covers new Wave 4/5 API, model, native, and runtime paths", async () => {
    const root = await tempRepo({
      "clients/nsh_desktop/src/api/sponsorblock_ryd.ts": 'const k = "' + GOOG_API + '";',
      "clients/nsh_desktop/src/api/lyrics_export.ts": "export const safe = 1;",
      "clients/nsh_desktop/src/model/listening_insights.ts": 'const t = "' + GH_TOKEN + '";',
      "clients/nsh_desktop/src/runtime/local_library_client.ts": 'const x = "' + RSA_PRIV + '";',
      "clients/nsh_desktop/src/native/insights/insights_model.ts": 'export const leak = "' + GOOG_API + '";',
      "clients/nsh_desktop/src/native/library/ListeningInsightsView.tsx": 'export const ok = "ink";',
    });
    expect(await scanRepo(root)).toEqual([
      { file: join(root, "clients/nsh_desktop/src/api/sponsorblock_ryd.ts"), line: 1, kind: "google_api_key" },
      { file: join(root, "clients/nsh_desktop/src/model/listening_insights.ts"), line: 1, kind: "github_token" },
      { file: join(root, "clients/nsh_desktop/src/native/insights/insights_model.ts"), line: 1, kind: "google_api_key" },
      { file: join(root, "clients/nsh_desktop/src/runtime/local_library_client.ts"), line: 1, kind: "private_key" },
    ]);
  });
});

const WAVE6_BOUNDARY_FILES = [
  "clients/nsh_desktop/src/api/browse.ts",
  "clients/nsh_desktop/src/api/catalog.ts",
  "clients/nsh_desktop/src/api/lyrics.ts",
  "clients/nsh_desktop/src/runtime/desktop_runtime.ts",
  "clients/nsh_desktop/src/runtime/media_service.ts",
  "clients/nsh_desktop/src/runtime/playback_controller.ts",
  "clients/nsh_desktop/src/runtime/session_prefs.ts",
  "clients/nsh_desktop/src/native/app_overlays.tsx",
  "clients/nsh_desktop/src/native/app_controller.ts",
] as const;

describe("Wave 6 secrets-on-wire coverage", () => {
  test("real repo scan stays clean across all Wave 6 sources", async () => {
    expect(await scanRepo(REPO_ROOT)).toEqual([]);
  });

  test("Wave 6 boundary modules contain no secret literals and no console logging", () => {
    for (const rel of WAVE6_BOUNDARY_FILES) {
      const source = readFileSync(join(REPO_ROOT, rel), "utf8");
      expect(scanSecrets(source, rel)).toEqual([]);
      expect(source).not.toMatch(/\bconsole\.(?:log|error|warn|debug|info)\s*\(/);
    }
  });

  test("scanRepo covers Wave 6 native, runtime, and API paths", async () => {
    const root = await tempRepo({
      "clients/nsh_desktop/src/native/app_overlays.tsx": 'export const key = "' + GOOG_API + '";',
      "clients/nsh_desktop/src/runtime/session_prefs.ts": 'const gh = "' + GH_TOKEN + '";',
      "clients/nsh_desktop/src/api/catalog.ts": 'const k = "' + RSA_PRIV + '";',
      "clients/nsh_desktop/src/runtime/playback_controller.ts": "export const safe = 1;",
    });
    expect(await scanRepo(root)).toEqual([
      { file: join(root, "clients/nsh_desktop/src/api/catalog.ts"), line: 1, kind: "private_key" },
      { file: join(root, "clients/nsh_desktop/src/native/app_overlays.tsx"), line: 1, kind: "google_api_key" },
      { file: join(root, "clients/nsh_desktop/src/runtime/session_prefs.ts"), line: 1, kind: "github_token" },
    ]);
  });
});

const WAVE7_15_BOUNDARY_FILES = [
  "tools/bridge/macos_webkit_cookies.ts",
  "tools/bridge/offline_downloads.ts",
  "tools/bridge/playback_state.ts",
  "tools/bridge/routes_local.ts",
  "tools/bridge/routes_local_folders.ts",
  "tools/bridge/security.ts",
  "clients/nsh_desktop/src/api/lyrics_providers.ts",
  "clients/nsh_desktop/src/api/swr_cache.ts",
  "clients/nsh_desktop/src/model/ab_loop.ts",
  "clients/nsh_desktop/src/model/artist_follow.ts",
  "clients/nsh_desktop/src/model/buffer_tuner.ts",
  "clients/nsh_desktop/src/model/eq_presets.ts",
  "clients/nsh_desktop/src/model/i18n.ts",
  "clients/nsh_desktop/src/model/listening_recap.ts",
  "clients/nsh_desktop/src/model/lufs_normalize.ts",
  "clients/nsh_desktop/src/model/lyric_bookmarks.ts",
  "clients/nsh_desktop/src/model/mood_mix.ts",
  "clients/nsh_desktop/src/model/player_model.ts",
  "clients/nsh_desktop/src/model/queue_snapshot_io.ts",
  "clients/nsh_desktop/src/model/share_card_svg.ts",
  "clients/nsh_desktop/src/model/sleep_timer_model.ts",
  "clients/nsh_desktop/src/model/smart_playlists.ts",
  "clients/nsh_desktop/src/model/v1_contracts.ts",
  "clients/nsh_desktop/src/model/waveform_scrubber.ts",
  "clients/nsh_desktop/src/runtime/nav_store.ts",
  "clients/nsh_desktop/src/runtime/progress_bus.ts",
  "clients/nsh_desktop/src/runtime/store_client.ts",
] as const;

describe("Wave 1–15 comprehensive secrets-on-wire coverage", () => {
  test("real repo scan stays clean across all Wave 1–15 sources", async () => {
    expect(await scanRepo(REPO_ROOT)).toEqual([]);
  });

  test("Wave 7–15 bridge, api, model, and runtime modules contain no secret literals and no console logging", () => {
    for (const rel of WAVE7_15_BOUNDARY_FILES) {
      const source = readFileSync(join(REPO_ROOT, rel), "utf8");
      expect(scanSecrets(source, rel)).toEqual([]);
      expect(source).not.toMatch(/\bconsole\.(?:log|error|warn|debug|info)\s*\(/);
    }
  });

  test("packaging/platform Wave 15 contract files contain no secret literals", () => {
    const wave15PlatformFiles = [
      "packaging/mobile_release_matrix.json",
      "platform/android/preet-core/src/main/kotlin/dev/preet/music/core/PreetPackagingContract.kt",
    ];
    for (const rel of wave15PlatformFiles) {
      const source = readFileSync(join(REPO_ROOT, rel), "utf8");
      expect(scanSecrets(source, rel)).toEqual([]);
    }
  });

  test("scanRepo covers Wave 7–15 api, model, runtime, and platform paths", async () => {
    const root = await tempRepo({
      "clients/nsh_desktop/src/api/lyrics_providers.ts": 'export const k = "' + GOOG_API + '";',
      "clients/nsh_desktop/src/api/swr_cache.ts": "export const ok = true;",
      "clients/nsh_desktop/src/model/queue_snapshot_io.ts": 'const t = "' + GH_TOKEN + '";',
      "clients/nsh_desktop/src/model/share_card_svg.ts": "export const clean = true;",
      "clients/nsh_desktop/src/runtime/store_client.ts": 'const pem = "' + EC_PRIV + '";',
      "platform/android/preet-core/src/main/kotlin/dev/preet/music/core/PreetPackagingContract.kt": 'val a = "' + OPENSSH_PRIV + '"',
    });
    expect(await scanRepo(root)).toEqual([
      { file: join(root, "clients/nsh_desktop/src/api/lyrics_providers.ts"), line: 1, kind: "google_api_key" },
      { file: join(root, "clients/nsh_desktop/src/model/queue_snapshot_io.ts"), line: 1, kind: "github_token" },
      { file: join(root, "clients/nsh_desktop/src/runtime/store_client.ts"), line: 1, kind: "private_key" },
      {
        file: join(root, "platform/android/preet-core/src/main/kotlin/dev/preet/music/core/PreetPackagingContract.kt"),
        line: 1,
        kind: "private_key",
      },
    ]);
  });

  test("all non-test Wave 1–15 modules under clients/nsh_desktop/src/native are free of console logging", async () => {
    const { readdirSync } = await import("node:fs");
    const stack = [join(REPO_ROOT, "clients/nsh_desktop/src/native")];
    const checked: string[] = [];
    while (stack.length > 0) {
      const dir = stack.pop()!;
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name === ".nsh" || entry.name === "node_modules") continue;
          stack.push(full);
        } else if (entry.isFile() && /\.(?:ts|tsx)$/.test(entry.name) && !entry.name.includes(".test.")) {
          const source = readFileSync(full, "utf8");
          expect(scanSecrets(source, full)).toEqual([]);
          expect(source).not.toMatch(/\bconsole\.(?:log|error|warn|debug|info)\s*\(/);
          checked.push(full);
        }
      }
    }
    expect(checked.length).toBeGreaterThan(20);
  });
});

const WAVE16_20_BOUNDARY_FILES = [
  "clients/nsh_desktop/src/model/collab_playlist.ts",
  "clients/nsh_desktop/src/model/local_dedupe.ts",
  "clients/nsh_desktop/src/model/offline_queue_model.ts",
  "clients/nsh_desktop/src/model/share_links.ts",
  "clients/nsh_desktop/src/model/storage_manager.ts",
  "clients/nsh_desktop/src/native/account/DeviceCodeSignInView.tsx",
  "clients/nsh_desktop/src/native/account/EmbeddedAuthWebView.tsx",
  "clients/nsh_desktop/src/native/account/account_model.ts",
  "clients/nsh_desktop/src/native/browse/BrowseExploreView.tsx",
  "clients/nsh_desktop/src/native/library/LibraryImportSheet.tsx",
  "clients/nsh_desktop/src/native/library/LibraryPlaylistsTab.tsx",
  "clients/nsh_desktop/src/native/library/library_model.ts",
  "clients/nsh_desktop/src/native/library/library_shared.ts",
  "clients/nsh_desktop/src/native/materials/dynamic_background_model.ts",
  "clients/nsh_desktop/src/native/materials/themes_catalog.ts",
  "clients/nsh_desktop/src/native/onboarding/OnboardingTour.tsx",
  "clients/nsh_desktop/src/native/onboarding/onboarding_model.ts",
  "clients/nsh_desktop/src/native/palette/CommandPalette.tsx",
  "clients/nsh_desktop/src/native/palette/palette_model.ts",
  "clients/nsh_desktop/src/native/platform/back_handler.ts",
  "clients/nsh_desktop/src/native/platform/back_stack.ts",
  "clients/nsh_desktop/src/native/platform/breakpoints.ts",
  "clients/nsh_desktop/src/native/platform/haptics.ts",
  "clients/nsh_desktop/src/native/platform/insets_and_targets.ts",
  "clients/nsh_desktop/src/native/platform/material_policy.ts",
  "clients/nsh_desktop/src/native/platform/nsh_adapter.ts",
  "clients/nsh_desktop/src/native/platform/platform_provider.ts",
  "clients/nsh_desktop/src/native/platform/platform_types.ts",
  "clients/nsh_desktop/src/native/player/MiniPlayer.tsx",
  "clients/nsh_desktop/src/native/player/NowPlayingStage.tsx",
  "clients/nsh_desktop/src/native/player/OutputDevicesPopup.tsx",
  "clients/nsh_desktop/src/native/player/StageLyricsControls.tsx",
  "clients/nsh_desktop/src/native/player/StageMediaPane.tsx",
  "clients/nsh_desktop/src/native/player/TransportBar.tsx",
  "clients/nsh_desktop/src/native/player/mini_player.ts",
  "clients/nsh_desktop/src/native/player/output_devices.ts",
  "clients/nsh_desktop/src/native/player/player_helpers.ts",
  "clients/nsh_desktop/src/native/player/stage_media.ts",
  "clients/nsh_desktop/src/native/rooms/ListenTogetherView.tsx",
  "clients/nsh_desktop/src/native/rooms/rooms_model.ts",
  "clients/nsh_desktop/src/native/settings/SettingsSectionsAudio.tsx",
  "clients/nsh_desktop/src/native/settings/SettingsSectionsLook.tsx",
  "clients/nsh_desktop/src/native/settings/settings_model.ts",
  "clients/nsh_desktop/src/native/shell/BottomNavBar.tsx",
  "clients/nsh_desktop/src/native/shell/shell_helpers.ts",
  "clients/nsh_desktop/src/native/shell/shortcuts.ts",
  "clients/nsh_desktop/src/native/video/MusicVideoView.tsx",
  "clients/nsh_desktop/src/native/video/video_model.ts",
] as const;

describe("Wave 16–20 comprehensive secrets-on-wire coverage", () => {
  test("real repo scan stays clean across all Wave 1–20 sources", async () => {
    expect(await scanRepo(REPO_ROOT)).toEqual([]);
  });

  test("Wave 16–20 boundary modules contain no secret literals and no console logging", () => {
    for (const rel of WAVE16_20_BOUNDARY_FILES) {
      const source = readFileSync(join(REPO_ROOT, rel), "utf8");
      expect(scanSecrets(source, rel)).toEqual([]);
      expect(source).not.toMatch(/\bconsole\.(?:log|error|warn|debug|info)\s*\(/);
    }
  });

  test("scanRepo covers new Wave 16–20 model, native, and shared paths", async () => {
    const root = await tempRepo({
      "clients/nsh_desktop/src/model/share_links.ts": 'export const k = "' + GOOG_API + '";',
      "clients/nsh_desktop/src/model/storage_manager.ts": "export const clean = true;",
      "clients/nsh_desktop/src/native/rooms/rooms_model.ts": 'const t = "' + GH_TOKEN + '";',
      "clients/nsh_desktop/src/native/onboarding/onboarding_model.ts": 'export const ok = 1;',
      "clients/nsh_desktop/src/native/platform/haptics.ts": 'const pem = "' + GENERIC_PRIV + '";',
      "clients/nsh_desktop/src/native/video/video_model.ts": 'const e = "' + EC_PRIV + '";',
      "clients/nsh_desktop/src/native/palette/CommandPalette.tsx": "export const clean = true;",
    });
    expect(await scanRepo(root)).toEqual([
      { file: join(root, "clients/nsh_desktop/src/model/share_links.ts"), line: 1, kind: "google_api_key" },
      { file: join(root, "clients/nsh_desktop/src/native/platform/haptics.ts"), line: 1, kind: "private_key" },
      { file: join(root, "clients/nsh_desktop/src/native/rooms/rooms_model.ts"), line: 1, kind: "github_token" },
      { file: join(root, "clients/nsh_desktop/src/native/video/video_model.ts"), line: 1, kind: "private_key" },
    ]);
  });

  test("all non-test Wave 1–20 modules under api, model, runtime, and native stay console-free", () => {
    const roots = ["api", "model", "runtime", "native"].map((dir) => join(REPO_ROOT, "clients/nsh_desktop/src", dir));
    const stack = [...roots];
    const checked: string[] = [];
    while (stack.length > 0) {
      const dir = stack.pop()!;
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name === ".nsh" || entry.name === "node_modules") continue;
          stack.push(full);
        } else if (entry.isFile() && /\.(?:ts|tsx)$/.test(entry.name) && !entry.name.includes(".test.")) {
          const source = readFileSync(full, "utf8");
          expect(scanSecrets(source, full)).toEqual([]);
          expect(source).not.toMatch(/\bconsole\.(?:log|error|warn|debug|info)\s*\(/);
          checked.push(full);
        }
      }
    }
    expect(checked.length).toBeGreaterThan(110);
  });

  test("tooling, packaging, and platform templates outside scanRepo roots contain no secret literals", () => {
    const roots = ["tools", "packaging", "platform"].map((dir) => join(REPO_ROOT, dir));
    const stack = [...roots];
    while (stack.length > 0) {
      const dir = stack.pop()!;
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name === "node_modules" || entry.name === "target" || entry.name === ".git") continue;
          stack.push(full);
        } else if (
          entry.isFile() &&
          /\.(?:ts|tsx|blood|rs|kt|c|h|json|template)$/.test(entry.name) &&
          !entry.name.includes(".test.")
        ) {
          expect(scanSecrets(readFileSync(full, "utf8"), full)).toEqual([]);
        }
      }
    }
  });
});

const WAVE2_5_AUDIT_BOUNDARY_FILES = [
  "clients/nsh_desktop/src/native/app_routes.tsx",
  "clients/nsh_desktop/src/native/browse/ShortsView.tsx",
  "clients/nsh_desktop/src/native/browse/shorts_helpers.ts",
  "clients/nsh_desktop/src/native/library/LibraryDownloadsTab.tsx",
  "clients/nsh_desktop/src/native/settings/SettingsSectionsPrivacy.tsx",
  "clients/nsh_desktop/src/native/subscriptions/ChannelView.tsx",
  "clients/nsh_desktop/src/native/subscriptions/FeedGroupsBar.tsx",
  "clients/nsh_desktop/src/native/subscriptions/SubscriptionsView.tsx",
  "clients/nsh_desktop/src/native/subscriptions/opml_io.ts",
  "clients/nsh_desktop/src/native/subscriptions/subscriptions_controller.ts",
  "clients/nsh_desktop/src/native/video/ChaptersBar.tsx",
  "clients/nsh_desktop/src/native/video/CommentsPanel.tsx",
  "clients/nsh_desktop/src/native/video/DescriptionSheet.tsx",
  "clients/nsh_desktop/src/native/video/MusicVideoView.tsx",
  "clients/nsh_desktop/src/native/video/index.ts",
  "clients/nsh_desktop/src/native/video/sponsorblock_loop.ts",
  "clients/nsh_desktop/src/native/video/video_model.ts",
  "clients/nsh_desktop/src/runtime/auth_client.ts",
  "clients/nsh_desktop/src/runtime/downloads_client.ts",
  "clients/nsh_desktop/src/runtime/local_library_client.ts",
  "clients/nsh_desktop/src/runtime/store_client.ts",
  "clients/nsh_desktop/src/runtime/subscriptions_client.ts",
  "clients/nsh_desktop/src/runtime/watch_client.ts",
] as const;

describe("Wave 2–5 audit secrets-on-wire coverage", () => {
  test("Wave 2–5 native and runtime *_client.ts modules have zero secrets and zero console logging", () => {
    for (const rel of WAVE2_5_AUDIT_BOUNDARY_FILES) {
      const source = readFileSync(join(REPO_ROOT, rel), "utf8");
      expect(scanSecrets(source, rel), rel).toEqual([]);
      expect(source, rel).not.toMatch(/\bconsole\.(?:log|error|warn|debug|info)\s*\(/);
    }
  });

  test("scanRepo flags leaked secrets in Wave 2–5 native and runtime client paths", async () => {
    const root = await tempRepo({
      "clients/nsh_desktop/src/native/subscriptions/SubscriptionsView.tsx": 'const k = "' + GOOG_API + '";',
      "clients/nsh_desktop/src/native/video/CommentsPanel.tsx": 'const t = "' + GH_TOKEN + '";',
      "clients/nsh_desktop/src/native/library/LibraryDownloadsTab.tsx": 'export const ok = true;',
      "clients/nsh_desktop/src/native/settings/SettingsSectionsPrivacy.tsx": 'const p = "' + EC_PRIV + '";',
      "clients/nsh_desktop/src/native/browse/ShortsView.tsx": 'export const ok = true;',
      "clients/nsh_desktop/src/native/app_routes.tsx": 'export const ok = true;',
      "clients/nsh_desktop/src/runtime/downloads_client.ts": 'const k = "' + GOOG_API + '";',
      "clients/nsh_desktop/src/runtime/subscriptions_client.ts": 'const t = "' + GH_TOKEN + '";',
      "clients/nsh_desktop/src/runtime/watch_client.ts": 'const p = "' + RSA_PRIV + '";',
    });
    expect(await scanRepo(root)).toEqual([
      { file: join(root, "clients/nsh_desktop/src/native/settings/SettingsSectionsPrivacy.tsx"), line: 1, kind: "private_key" },
      { file: join(root, "clients/nsh_desktop/src/native/subscriptions/SubscriptionsView.tsx"), line: 1, kind: "google_api_key" },
      { file: join(root, "clients/nsh_desktop/src/native/video/CommentsPanel.tsx"), line: 1, kind: "github_token" },
      { file: join(root, "clients/nsh_desktop/src/runtime/downloads_client.ts"), line: 1, kind: "google_api_key" },
      { file: join(root, "clients/nsh_desktop/src/runtime/subscriptions_client.ts"), line: 1, kind: "github_token" },
      { file: join(root, "clients/nsh_desktop/src/runtime/watch_client.ts"), line: 1, kind: "private_key" },
    ]);
  });
});
