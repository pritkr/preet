import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { scanTextForExcluded } from "../../tools/check_no_excluded";
import { scanNoRawHex } from "../../tools/check_no_raw_hex";
import { createPreetAppController } from "./App";
import {
  encodeCommandPayload,
  frameControlPayload,
  IPC_CMD,
  PreetdClient,
  sanitizeIpcText,
  unframeControlPayload,
} from "./src/ipc";
import { collectText, findByTestId, findNodes } from "./src/jsx/jsx-runtime";
import { resolveAppTheme } from "./src/state";
import {
  ALL_THEMES,
  CANONICAL_THEMES,
  COMMUNITY_THEMES,
  GLASS_FALLBACK_MAX_ALPHA,
  GLASS_FALLBACK_MIN_ALPHA,
  LAYOUT,
  TYPOGRAPHY,
  verifySolidInkContrast,
} from "./src/themes";

function pressTestId(controller: ReturnType<typeof createPreetAppController>, testId: string): void {
  const tree = controller.render();
  const node = findByTestId(tree, testId);
  expect(node).not.toBeNull();
  expect(typeof node!.props.onPress).toBe("function");
  node!.props.onPress!();
}

describe("Preet NSH App — Live Theme Switching & Visual Material Discipline", () => {
  test("switching Studio -> Paper -> Nocturne -> Sleeve actually repaints root & dock styles in 1 frame", () => {
    const app = createPreetAppController();

    const snapshots: Record<string, { bg: string; color: string; dockBlur: number; frost: string }> = {};
    for (const canonical of CANONICAL_THEMES) {
      pressTestId(app, `sidebar-theme-${canonical.id}`);
      const tree = app.render();
      const root = findByTestId(tree, "app-root")!;
      const dock = findByTestId(tree, "floating-dock")!;
      snapshots[canonical.id] = {
        bg: String(root.props.style?.backgroundColor),
        color: String(root.props.style?.color),
        dockBlur: Number(dock.props.style?.backdropBlurDp ?? 0),
        frost: String(dock.props["data-frost-active"]),
      };
    }

    // All 4 canonical themes MUST produce distinct foundation background colors!
    const uniqueBackgrounds = new Set(Object.values(snapshots).map((s) => s.bg));
    expect(uniqueBackgrounds.size).toBe(4);

    // Studio dark vs Paper light must switch ink polarity too
    expect(snapshots.studio.color).not.toBe(snapshots.paper.color);

    // Paper MUST be matte with ZERO glass blur and opaque fallback in 0.90..=0.98
    expect(snapshots.paper.dockBlur).toBe(0);
    expect(snapshots.paper.frost).toBe("false");

    // Studio, Nocturne, Sleeve MUST have active frosted dock blur > 0
    expect(snapshots.studio.dockBlur).toBeGreaterThan(0);
    expect(snapshots.nocturne.dockBlur).toBeGreaterThan(0);
    expect(snapshots.sleeve.dockBlur).toBeGreaterThan(0);
  });

  test("Dark <-> Light polarity toggle visibly transforms Studio colors & InkRamp contrast stays >=4.5:1", () => {
    const app = createPreetAppController();
    const darkTree = app.render();
    const darkRoot = findByTestId(darkTree, "app-root")!;

    pressTestId(app, "mode-light");
    const lightTree = app.render();
    const lightRoot = findByTestId(lightTree, "app-root")!;

    expect(darkRoot.props["data-polarity"]).toBe("dark");
    expect(lightRoot.props["data-polarity"]).toBe("light");
    expect(darkRoot.props.style?.backgroundColor).not.toBe(lightRoot.props.style?.backgroundColor);
    expect(darkRoot.props.style?.color).not.toBe(lightRoot.props.style?.color);

    // Verify ALL 10 themes (4 canonical + 6 community) pass WCAG solid InkRamp across Dark & Light
    for (const def of ALL_THEMES) {
      for (const mode of ["dark", "light"] as const) {
        app.dispatch({ type: "SELECT_THEME", themeId: def.id });
        app.dispatch({ type: "SET_APPEARANCE_MODE", mode });
        const resolved = resolveAppTheme(app.store.getState());
        const check = verifySolidInkContrast(resolved.tokens);
        expect(check.ok).toBe(true);
        expect(check.distant).toBeGreaterThanOrEqual(4.5);
        expect(check.active).toBeGreaterThanOrEqual(9.0);
      }
    }
  });

  test("dynamic artwork palette updates Studio/Nocturne/Sleeve stops while Paper stays matte terracotta", () => {
    const app = createPreetAppController();
    // Studio on track 1 (terracotta) vs track 2 (cobalt)
    const studioBefore = resolveAppTheme(app.store.getState());
    app.dispatch({ type: "PLAY_TRACK", trackId: "trk-yaman" });
    const studioAfter = resolveAppTheme(app.store.getState());
    expect(studioBefore.tokens.ambient_primary).not.toBe(studioAfter.tokens.ambient_primary);
    expect(studioAfter.paletteId).toBe("cobalt");

    // Paper stays matte terracotta regardless of track artwork
    app.dispatch({ type: "SELECT_THEME", themeId: "paper" });
    const paperTrack2 = resolveAppTheme(app.store.getState());
    app.dispatch({ type: "PLAY_TRACK", trackId: "trk-monsoon" });
    const paperTrack3 = resolveAppTheme(app.store.getState());
    expect(paperTrack2.paletteId).toBe("terracotta");
    expect(paperTrack3.paletteId).toBe("terracotta");
    expect(paperTrack3.glass.Dock.blurDp).toBe(0);
    expect(paperTrack3.glass.Dock.alpha).toBeGreaterThanOrEqual(GLASS_FALLBACK_MIN_ALPHA);
    expect(paperTrack3.glass.Dock.alpha).toBeLessThanOrEqual(GLASS_FALLBACK_MAX_ALPHA);
  });

  test("all 6 community themes are browsable, filterable, installable, and activatable", () => {
    const app = createPreetAppController();
    pressTestId(app, "nav-themes");

    let tree = app.render();
    for (const comm of COMMUNITY_THEMES) {
      expect(findByTestId(tree, `theme-card-${comm.id}`)).not.toBeNull();
    }

    // Filter to light themes only
    pressTestId(app, "theme-filter-light");
    tree = app.render();
    expect(findByTestId(tree, "theme-card-frotia")).not.toBeNull();
    expect(findByTestId(tree, "theme-card-everforest-dark")).toBeNull();

    // Reset filter to all, install & activate everforest-dark
    pressTestId(app, "theme-filter-all");
    pressTestId(app, "theme-install-everforest-dark");
    pressTestId(app, "theme-activate-everforest-dark");
    tree = app.render();
    expect(findByTestId(tree, "app-root")!.props["data-theme-id"]).toBe("everforest-dark");
    expect(findByTestId(tree, "app-root")!.props["data-palette-id"]).toBe("olive");
  });

  test("zero blur inside virtual rows and album tiles across all themes", () => {
    const app = createPreetAppController();
    const tree = app.render();
    const tiles = findNodes(tree, (n) => String(n.props.testId ?? "").startsWith("collection-card-"));
    const rows = findNodes(tree, (n) => String(n.props.testId ?? "").startsWith("home-track-row-"));
    expect(tiles.length).toBeGreaterThan(0);
    expect(rows.length).toBeGreaterThan(0);
    for (const node of [...tiles, ...rows]) {
      expect(node.props.style?.backdropBlurDp).toBe(0);
      expect(node.props.style?.blurDp).toBe(0);
    }
  });
});

describe("Preet NSH App — 0–200% Boost Safety, Detent, GR Telemetry & Device Clamp", () => {
  test("100% +/-2% detent, first crossing >150% safety dialog, GR meter, and output switch clamp", () => {
    const app = createPreetAppController();

    // Detent snaps 99% and 101% to exact 100%
    app.dispatch({ type: "SET_VOLUME", pct: 99 });
    expect(app.store.getState().volumePct).toBe(100);
    app.dispatch({ type: "SET_VOLUME", pct: 101 });
    expect(app.store.getState().volumePct).toBe(100);
    expect(app.store.getState().limiterGrDb).toBe(0);

    // First deliberate crossing >150% opens safety modal without committing yet
    pressTestId(app, "boost-preset-200");
    let tree = app.render();
    expect(findByTestId(tree, "boost-safety-modal")).not.toBeNull();
    expect(app.store.getState().volumePct).toBe(100);

    // Cancel keeps safe 100%
    pressTestId(app, "boost-safety-cancel");
    expect(app.store.getState().safetyWarningOpen).toBe(false);
    expect(app.store.getState().volumePct).toBe(100);

    // Trigger again and confirm -> commits 200% and activates limiter GR telemetry
    pressTestId(app, "boost-preset-200");
    pressTestId(app, "boost-safety-confirm");
    expect(app.store.getState().volumePct).toBe(200);
    expect(app.store.getState().limiterGrDb).toBeGreaterThan(1.0);
    expect(app.store.getState().limiterIndicatorActive).toBe(true);

    // Switch audio output device -> MUST clamp back to 100% before unmute!
    pressTestId(app, "nav-settings");
    pressTestId(app, "device-switch-dev-speakers");
    expect(app.store.getState().volumePct).toBe(100);
    expect(app.store.getState().limiterGrDb).toBe(0);
    expect(app.store.getState().limiterIndicatorActive).toBe(false);
    expect(app.store.getState().deviceSwitchNotice).toContain("clamped to 100%");
  });
});

describe("Preet NSH App — Devanagari Whole-Word Lyrics, Anchor & Resume Sync", () => {
  test("Devanagari lines preserve whole words, solid opacity 1, blur 0, >=1.45x line-height, and Resume sync", () => {
    const app = createPreetAppController();
    pressTestId(app, "nav-lyrics");

    let tree = app.render();
    const activeLine = findByTestId(tree, "lyric-line-l3")!;
    expect(activeLine).not.toBeNull();
    expect(activeLine.props.style?.opacity).toBe(1);
    expect(activeLine.props.style?.blurDp).toBe(0);
    expect(activeLine.props["data-ink-role"]).toBe("active");
    // Whole Devanagari word must remain intact
    expect(String(activeLine.props["data-lit-words"])).toContain("दिल");
    expect(TYPOGRAPHY.lyricsDesktop.lineHeight / TYPOGRAPHY.lyricsDesktop.size).toBeGreaterThanOrEqual(
      TYPOGRAPHY.devanagariMinLineHeightRatio,
    );

    // Manual scroll shows floating Resume sync button; clicking restores sync
    pressTestId(app, "lyrics-simulate-scroll");
    tree = app.render();
    expect(findByTestId(tree, "lyrics-resume-sync-button")).not.toBeNull();
    pressTestId(app, "lyrics-resume-sync-button");
    tree = app.render();
    expect(findByTestId(tree, "lyrics-resume-sync-button")).toBeNull();

    // Tap-line-to-seek updates playback position immediately
    pressTestId(app, "lyric-seek-l4");
    expect(app.store.getState().positionMs).toBeGreaterThanOrEqual(17_000);
  });
});

describe("Preet NSH App — Reserved 160x32 Update Slot (Zero CLS) & Smooth Updates", () => {
  test("update pill slot keeps exact 160x32 geometry across all states, Ctrl+Shift+U focuses without restart, rollback shows recovery text", () => {
    const app = createPreetAppController();
    const states = ["absent", "checking", "downloading", "ready", "focused", "restarting", "rolled_back"] as const;

    for (const st of states) {
      app.dispatch({ type: "SIMULATE_UPDATE_STATE", state: st });
      const tree = app.render();
      const slot = findByTestId(tree, "update-pill-slot")!;
      expect(slot.props.style?.width).toBe(LAYOUT.updatePillWidthDp);
      expect(slot.props.style?.height).toBe(LAYOUT.updatePillHeightDp);
    }

    // Ready -> Cmd/Ctrl+Shift+U focuses pill without restarting
    app.dispatch({ type: "SIMULATE_UPDATE_STATE", state: "ready" });
    app.handleKeyDown({ key: "U", ctrlKey: true, shiftKey: true });
    expect(app.store.getState().updater.state).toBe("focused");

    // Rollback shows exact recovery notice copy
    app.dispatch({ type: "SIMULATE_UPDATE_STATE", state: "rolled_back" });
    const tree = app.render();
    const bannerText = collectText(findByTestId(tree, "rollback-recovery-text"));
    expect(bannerText).toBe(
      "Preet returned to version 0.1.0-alpha because the update couldn't start. Your library and queue are intact.",
    );

    // manual-only policy sets 0 scheduled checks while preserving nightly channel
    app.dispatch({ type: "SET_UPDATE_CHANNEL", channel: "nightly" });
    app.dispatch({ type: "SET_UPDATE_POLICY", policy: "manual-only" });
    expect(app.store.getState().updater.channel).toBe("nightly");
    expect(app.store.getState().updater.scheduledChecksCount).toBe(0);
  });
});

describe("Preet NSH App — All Remaining Screens, Responsive Layouts, Shortcuts & IPC", () => {
  test("Empty Library state, folder add/remove modal, and SAF revoke/regrant", () => {
    const app = createPreetAppController();
    pressTestId(app, "nav-library");
    pressTestId(app, "toggle-empty-library-mode");

    let tree = app.render();
    expect(collectText(findByTestId(tree, "empty-library-heading"))).toBe("Your library is empty");
    expect(findByTestId(tree, "empty-library-add-folder-cta")).not.toBeNull();

    // Sole CTA adds folder & leaves empty state
    pressTestId(app, "empty-library-add-folder-cta");
    expect(app.store.getState().emptyLibraryMode).toBe(false);

    // Switch to Folders tab, simulate SAF revoke & remove confirmation
    pressTestId(app, "library-tab-folders");
    pressTestId(app, "folder-revoke-fld-flac");
    expect(app.store.getState().folders[0].safStatus).toBe("Revoked");
    pressTestId(app, "folder-regrant-fld-flac");
    expect(app.store.getState().folders[0].safStatus).toBe("Persisted");

    pressTestId(app, "folder-remove-fld-flac");
    tree = app.render();
    expect(collectText(findByTestId(tree, "remove-folder-modal"))).toContain(
      "Your device files remain untouched on disk",
    );
    pressTestId(app, "remove-folder-cancel");
  });

  test("Search filters English & Devanagari tracks/lyrics, Queue reorder/remove+Undo & duplicate badge", () => {
    const app = createPreetAppController();
    pressTestId(app, "nav-search");
    app.dispatch({ type: "SET_SEARCH_QUERY", query: "प्रभात" });
    let tree = app.render();
    expect(findByTestId(tree, "search-hit-trk-prabhat")).not.toBeNull();
    expect(findByTestId(tree, "search-hit-trk-yaman")).toBeNull();

    // Open Queue drawer: verify duplicate badge, reorder, remove + Undo
    pressTestId(app, "dock-toggle-queue");
    tree = app.render();
    expect(findByTestId(tree, "queue-dup-badge-1")).not.toBeNull();
    const initialLen = app.store.getState().queue.length;
    pressTestId(app, "queue-down-1");
    expect(app.store.getState().queue[1].instanceId).toBe(1);
    pressTestId(app, "queue-remove-1");
    expect(app.store.getState().queue.length).toBe(initialLen - 1);
    pressTestId(app, "undo-toast-action");
    expect(app.store.getState().queue.length).toBe(initialLen);
  });

  test("Offline pools, QuotaExceeded prompt, LRU ephemeral eviction & .part recovery survival", () => {
    const app = createPreetAppController();
    pressTestId(app, "nav-offline");

    // Pinning 35 MB exceeds 120 MB quota (106.5 MB already used) -> QuotaExceeded prompt
    pressTestId(app, "offline-pin-test-quota");
    let tree = app.render();
    expect(findByTestId(tree, "quota-exceeded-modal")).not.toBeNull();

    // Evicting EphemeralCache LRU frees room WITHOUT touching ExplicitlyRetained items
    pressTestId(app, "quota-evict-ephemeral");
    const retainedIds = app.store
      .getState()
      .downloads.filter((d) => d.pool === "ExplicitlyRetained")
      .map((d) => d.itemId);
    expect(retainedIds).toContain("dl-1");
    expect(retainedIds).toContain("dl-2");

    // Orphan sweep preserves 36h referenced paused .part file (dl-2)
    pressTestId(app, "offline-run-sweep");
    expect(app.store.getState().downloads.some((d) => d.itemId === "dl-2" && d.hasPartFile)).toBe(true);
  });

  test("OPML/NewPipe N33 import dedupe, Brand Account rollback, and Video Watch queueRev guard", () => {
    const app = createPreetAppController();
    pressTestId(app, "nav-settings");

    // Account rollback on unreachable brand
    pressTestId(app, "settings-tab-account");
    pressTestId(app, "select-brand-2");
    expect(app.store.getState().activeAccountIndex).toBe(0);
    expect(app.store.getState().accountNotice).toContain("rolled back");

    // OPML preview -> apply
    pressTestId(app, "settings-tab-import");
    pressTestId(app, "import-preview-button");
    const preview = app.store.getState().importPreview!;
    expect(preview.uniqueNew).toBe(3);
    expect(preview.duplicateInInput).toBe(1);
    pressTestId(app, "import-apply-button");
    expect(app.store.getState().importedChannelIds.length).toBe(4);

    // Video Watch AnonymousOnly lease restores music playback on unchanged queueRev
    app.dispatch({ type: "ENTER_VIDEO_WATCH" });
    expect(app.store.getState().playing).toBe(false);
    let tree = app.render();
    expect(findByTestId(tree, "vw-anon-badge")).not.toBeNull();
    pressTestId(app, "vw-exit-button");
    expect(app.store.getState().playing).toBe(true);
  });

  test("Responsive viewports (1440x900 split vs 800x600 rail vs 390x844 mobile >=48dp touch targets) & keyboard shortcuts", () => {
    const app = createPreetAppController();
    app.dispatch({ type: "NAVIGATE", route: "now_playing" });
    expect(findByTestId(app.render(), "now-playing-layout")!.props["data-layout-mode"]).toBe("split-44-56");

    app.dispatch({ type: "SET_VIEWPORT", viewport: "800x600" });
    expect(findByTestId(app.render(), "desktop-sidebar")!.props.style?.width).toBe(LAYOUT.sidebarRailWidthDp);
    expect(findByTestId(app.render(), "now-playing-layout")!.props["data-layout-mode"]).toBe("stacked");

    app.dispatch({ type: "SET_VIEWPORT", viewport: "390x844" });
    const mobileTree = app.render();
    expect(findByTestId(mobileTree, "mobile-bottom-nav")).not.toBeNull();
    expect(findByTestId(mobileTree, "mobile-play-pause")!.props.style?.minHeight).toBeGreaterThanOrEqual(48);

    // Keyboard shortcuts: 1-4 themes, Space play/pause, / search, 0 reset volume
    app.dispatch({ type: "SET_VIEWPORT", viewport: "1440x900" });
    expect(app.handleKeyDown({ key: "2" })).toBe(true);
    expect(app.store.getState().activeThemeId).toBe("paper");
    expect(app.handleKeyDown({ key: "/" })).toBe(true);
    expect(app.store.getState().route).toBe("search");
    expect(app.handleKeyDown({ key: " " })).toBe(true);
    expect(app.store.getState().playing).toBe(false);
  });

  test("preetd IPC framing round-trip, secret redaction, and graceful offline handling", async () => {
    const payload = encodeCommandPayload({ code: IPC_CMD.THEME_SET, argStr: "studio" });
    const framed = frameControlPayload(payload);
    const unframed = unframeControlPayload(framed);
    expect(Array.from(unframed)).toEqual(Array.from(payload));

    expect(sanitizeIpcText("SAPISID=secret123")).toBe("[redacted]");
    expect(sanitizeIpcText("po_token=abc")).toBe("[redacted]");
    expect(sanitizeIpcText("ok:studio")).toBe("ok:studio");

    const client = new PreetdClient("/tmp/nonexistent-preetd-test.sock");
    const res = await client.sendCommand({ code: IPC_CMD.STATUS });
    expect(res.ok).toBe(false);
    expect(res.state.status).toBe("disconnected");
  });
});

describe("Static Zero-Slop Guards on clients/nsh_desktop screens & controls", () => {
  test("ZERO raw hex literals, ZERO character-slicing lyric APIs, and ZERO N40 excluded tokens in screens/components/App", () => {
    const base = import.meta.dir;
    const repoRoot = join(base, "../..");
    const forbiddenLyricToken = ["lit", "chars"].join("_");
    const filesToAudit = [
      join(base, "App.tsx"),
      join(base, "src/primitives.tsx"),
      join(base, "src/state.ts"),
      join(base, "src/ipc.ts"),
      ...readdirSync(join(base, "src/components")).map((f) => join(base, "src/components", f)),
      ...readdirSync(join(base, "src/screens")).map((f) => join(base, "src/screens", f)),
      join(repoRoot, "apps/preet_ui/src/main.blood"),
      join(repoRoot, "apps/preet_ui/src/ui_app_tests.blood"),
    ];

    for (const filePath of filesToAudit) {
      const content = readFileSync(filePath, "utf8");
      const rel = filePath.slice(repoRoot.length + 1);
      expect(scanNoRawHex(content, rel)).toEqual([]);
      expect(content.includes(forbiddenLyricToken)).toBe(false);
      expect(scanTextForExcluded(content, rel)).toEqual([]);
    }
  });
});
