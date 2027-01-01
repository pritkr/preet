import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  MAX_VISIBLE_TOASTS,
  appendToastPure,
  computeBottomChromeMetrics,
  computeSidebarMode,
  computeSidebarTopPadding,
  computeTopBarHeight,
  dismissToastPure,
  type ToastItem,
} from "./shell_helpers";

describe("computeSidebarTopPadding", () => {
  test("desktop reserves at least 48dp for macOS traffic lights", () => {
    expect(computeSidebarTopPadding(true, 0)).toBe(48);
    expect(computeSidebarTopPadding(true, 28)).toBe(48);
    expect(computeSidebarTopPadding(true, 48)).toBe(48);
    expect(computeSidebarTopPadding(true, 60)).toBe(60);
  });

  test("desktop sanitizes negative and non-finite titleBarHeight", () => {
    expect(computeSidebarTopPadding(true, -24)).toBe(48);
    expect(computeSidebarTopPadding(true, -0)).toBe(48);
    expect(computeSidebarTopPadding(true, Number.NaN)).toBe(48);
    expect(computeSidebarTopPadding(true, Number.POSITIVE_INFINITY)).toBe(48);
    expect(computeSidebarTopPadding(true, Number.NEGATIVE_INFINITY)).toBe(48);
  });

  test("desktop clamps fractional and tiny positive titleBarHeight", () => {
    expect(computeSidebarTopPadding(true, 47.999)).toBe(48);
    expect(computeSidebarTopPadding(true, 48.5)).toBe(48.5);
    expect(computeSidebarTopPadding(true, Number.MIN_VALUE)).toBe(48);
  });

  test("non-desktop always returns 18dp regardless of titleBarHeight", () => {
    expect(computeSidebarTopPadding(false, 0)).toBe(18);
    expect(computeSidebarTopPadding(false, 64)).toBe(18);
    expect(computeSidebarTopPadding(false, -10)).toBe(18);
    expect(computeSidebarTopPadding(false, Number.NaN)).toBe(18);
    expect(computeSidebarTopPadding(false, Number.POSITIVE_INFINITY)).toBe(18);
    expect(computeSidebarTopPadding(false, Number.NEGATIVE_INFINITY)).toBe(18);
  });
});

describe("computeTopBarHeight", () => {
  test("desktop enforces a 54dp minimum", () => {
    expect(computeTopBarHeight(true, 0)).toBe(54);
    expect(computeTopBarHeight(true, 28)).toBe(54);
    expect(computeTopBarHeight(true, 54)).toBe(54);
    expect(computeTopBarHeight(true, 64)).toBe(64);
  });

  test("desktop handles negative and non-finite values", () => {
    expect(computeTopBarHeight(true, -40)).toBe(54);
    expect(computeTopBarHeight(true, -0)).toBe(54);
    expect(computeTopBarHeight(true, Number.NaN)).toBe(54);
    expect(computeTopBarHeight(true, Number.POSITIVE_INFINITY)).toBe(54);
    expect(computeTopBarHeight(true, Number.NEGATIVE_INFINITY)).toBe(54);
  });

  test("desktop clamps fractional and tiny positive values", () => {
    expect(computeTopBarHeight(true, 53.999)).toBe(54);
    expect(computeTopBarHeight(true, 54.5)).toBe(54.5);
    expect(computeTopBarHeight(true, Number.MIN_VALUE)).toBe(54);
  });

  test("non-desktop is always 56dp", () => {
    expect(computeTopBarHeight(false, 0)).toBe(56);
    expect(computeTopBarHeight(false, 100)).toBe(56);
    expect(computeTopBarHeight(false, -5)).toBe(56);
    expect(computeTopBarHeight(false, Number.NaN)).toBe(56);
  });
});

describe("computeSidebarMode", () => {
  test("expanded at >= 1200", () => {
    expect(computeSidebarMode(1200)).toBe("expanded");
    expect(computeSidebarMode(1440)).toBe("expanded");
    expect(computeSidebarMode(4096)).toBe("expanded");
  });

  test("rail in [960, 1200)", () => {
    expect(computeSidebarMode(960)).toBe("rail");
    expect(computeSidebarMode(1024)).toBe("rail");
    expect(computeSidebarMode(1199)).toBe("rail");
    expect(computeSidebarMode(1199.9)).toBe("rail");
  });

  test("compact below 960 and on invalid widths", () => {
    expect(computeSidebarMode(959)).toBe("compact");
    expect(computeSidebarMode(959.999)).toBe("compact");
    expect(computeSidebarMode(640)).toBe("compact");
    expect(computeSidebarMode(0)).toBe("compact");
    expect(computeSidebarMode(-0)).toBe("compact");
    expect(computeSidebarMode(-100)).toBe("compact");
    expect(computeSidebarMode(Number.MIN_VALUE)).toBe("compact");
    expect(computeSidebarMode(Number.NaN)).toBe("compact");
    expect(computeSidebarMode(Number.POSITIVE_INFINITY)).toBe("compact");
    expect(computeSidebarMode(Number.NEGATIVE_INFINITY)).toBe("compact");
  });

  test("finite extreme widths map to the expected desktop modes", () => {
    expect(computeSidebarMode(1199.999)).toBe("rail");
    expect(computeSidebarMode(Number.MAX_VALUE)).toBe("expanded");
  });
});

describe("toast helpers", () => {
  const makeList = (n: number): ToastItem[] =>
    Array.from({ length: n }, (_, i) => ({ id: "t" + i, message: "msg " + i }));

  test("MAX_VISIBLE_TOASTS is 3", () => {
    expect(MAX_VISIBLE_TOASTS).toBe(3);
  });

  test("appendToastPure adds without mutating input", () => {
    const input: ToastItem[] = [];
    const out = appendToastPure(input, "a", "hello");
    expect(out).toEqual([{ id: "a", message: "hello" }]);
    expect(input).toEqual([]);
    expect(out).not.toBe(input);
  });

  test("appendToastPure caps to the last 3 toasts", () => {
    let list: ToastItem[] = [];
    list = appendToastPure(list, "t1", "one");
    list = appendToastPure(list, "t2", "two");
    list = appendToastPure(list, "t3", "three");
    expect(list.map((t) => t.id)).toEqual(["t1", "t2", "t3"]);

    list = appendToastPure(list, "t4", "four");
    expect(list.map((t) => t.id)).toEqual(["t2", "t3", "t4"]);
    expect(list).toHaveLength(MAX_VISIBLE_TOASTS);

    list = appendToastPure(list, "t5", "five");
    expect(list.map((t) => t.id)).toEqual(["t3", "t4", "t5"]);

    const many = makeList(10);
    const appended = appendToastPure(many, "new", "newest");
    expect(appended.map((t) => t.id)).toEqual(["t8", "t9", "new"]);
    expect(many).toHaveLength(10);
  });

  test("appendToastPure replaces an existing id and moves it to the end", () => {
    const list: ToastItem[] = [
      { id: "a", message: "old" },
      { id: "b", message: "b" },
      { id: "c", message: "c" },
    ];
    const out = appendToastPure(list, "a", "updated");
    expect(out).toEqual([
      { id: "b", message: "b" },
      { id: "c", message: "c" },
      { id: "a", message: "updated" },
    ]);
    expect(list[0].message).toBe("old");
  });

  test("dismissToastPure removes by id without mutating input", () => {
    const list = makeList(4);
    const out = dismissToastPure(list, "t2");
    expect(out.map((t) => t.id)).toEqual(["t0", "t1", "t3"]);
    expect(list).toHaveLength(4);
    expect(out).not.toBe(list);
  });

  test("dismissToastPure is a no-op for unknown or empty input", () => {
    const list = makeList(2);
    expect(dismissToastPure(list, "missing").map((t) => t.id)).toEqual(["t0", "t1"]);
    expect(dismissToastPure([], "x")).toEqual([]);
  });

  test("appendToastPure keeps the cap isolated from input and output mutation", () => {
    const list = makeList(5);
    const snapshot = list.map((toast) => ({ ...toast }));
    const out = appendToastPure(list, "t4", "updated");

    expect(out.map((t) => t.id)).toEqual(["t2", "t3", "t4"]);
    expect(list).toEqual(snapshot);
    expect(MAX_VISIBLE_TOASTS).toBe(3);

    out.push({ id: "extra", message: "extra" });
    out.pop();
    expect(appendToastPure(list, "t5", "five").map((t) => t.id)).toEqual([
      "t3",
      "t4",
      "t5",
    ]);
    expect(MAX_VISIBLE_TOASTS).toBe(3);
  });

  test("appendToastPure handles frozen lists, duplicate ids, and replacement at cap", () => {
    const frozen = Object.freeze(makeList(4));
    const appendOut = appendToastPure(frozen, "t1", "replaced");
    expect(appendOut.map((t) => t.id)).toEqual(["t2", "t3", "t1"]);
    expect(frozen).toHaveLength(4);

    const duplicated: readonly ToastItem[] = [
      { id: "a", message: "first" },
      { id: "b", message: "b" },
      { id: "a", message: "second" },
      { id: "c", message: "c" },
    ];
    expect(appendToastPure(duplicated, "a", "new").map((t) => t.id)).toEqual([
      "b",
      "c",
      "a",
    ]);
    expect(dismissToastPure(frozen, "t2").map((t) => t.id)).toEqual([
      "t0",
      "t1",
      "t3",
    ]);
  });
});

describe("computeBottomChromeMetrics", () => {
  const modes: Array<{ mode: string | null | undefined; desktop: boolean }> = [
    { mode: "expanded", desktop: true },
    { mode: "rail", desktop: true },
    { mode: "compact", desktop: false },
    { mode: null, desktop: false },
    { mode: undefined, desktop: false },
  ];

  test("desktop modes use 64dp nav with 12dp bottom offset", () => {
    for (const { mode } of modes.filter((m) => m.desktop)) {
      const out = computeBottomChromeMetrics({ mode, hasActiveTrack: false });
      expect(out.navHeight).toBe(64);
      expect(out.navBottom).toBe(12);
      expect(out.dockHeight).toBe(0);
      expect(out.dockBottom).toBe(84);
      expect(out.overlayBottom).toBe(88);
      expect(out.scrollClearance).toBe(104);
    }
  });

  test("non-desktop modes use 60dp + inset nav at the bottom edge", () => {
    for (const { mode } of modes.filter((m) => !m.desktop)) {
      const out = computeBottomChromeMetrics({ mode, hasActiveTrack: false });
      expect(out.navHeight).toBe(60);
      expect(out.navBottom).toBe(0);
      expect(out.dockHeight).toBe(0);
      expect(out.dockBottom).toBe(68);
      expect(out.overlayBottom).toBe(72);
      expect(out.scrollClearance).toBe(88);
    }
  });

  test("hasActiveTrack adds the 76dp dock and lifts overlay/clearance", () => {
    const desktop = computeBottomChromeMetrics({
      mode: "expanded",
      hasActiveTrack: true,
    });
    expect(desktop.dockHeight).toBe(76);
    expect(desktop.dockBottom).toBe(84);
    expect(desktop.overlayBottom).toBe(84 + 76 + 12);
    expect(desktop.scrollClearance).toBe(desktop.overlayBottom + 16);

    const compact = computeBottomChromeMetrics({
      mode: "compact",
      hasActiveTrack: true,
    });
    expect(compact.dockHeight).toBe(76);
    expect(compact.dockBottom).toBe(68);
    expect(compact.overlayBottom).toBe(68 + 76 + 12);
    expect(compact.scrollClearance).toBe(compact.overlayBottom + 16);
  });

  test("bottomInset only affects non-desktop nav height and sanitizes bad values", () => {
    expect(
      computeBottomChromeMetrics({
        mode: "compact",
        hasActiveTrack: false,
        bottomInset: 0,
      }).navHeight,
    ).toBe(60);
    expect(
      computeBottomChromeMetrics({
        mode: "compact",
        hasActiveTrack: false,
        bottomInset: 34,
      }).navHeight,
    ).toBe(94);

    for (const bad of [-24, -0, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const out = computeBottomChromeMetrics({
        mode: "compact",
        hasActiveTrack: false,
        bottomInset: bad,
      });
      expect(out.navHeight).toBe(60);
      expect(out.navBottom).toBe(0);
    }

    // Desktop ignores bottomInset entirely.
    const desktopInset = computeBottomChromeMetrics({
      mode: "expanded",
      hasActiveTrack: true,
      bottomInset: 34,
    });
    expect(desktopInset.navHeight).toBe(64);
    expect(desktopInset.navBottom).toBe(12);
  });

  test("zIndex ordering is dock < nav < popup < toast", () => {
    for (const { mode } of modes) {
      const { zIndex } = computeBottomChromeMetrics({
        mode,
        hasActiveTrack: true,
      });
      expect(zIndex).toEqual({ nav: 35, dock: 30, popup: 38, toast: 45 });
      expect(zIndex.dock).toBeLessThan(zIndex.nav);
      expect(zIndex.nav).toBeLessThan(zIndex.popup);
      expect(zIndex.popup).toBeLessThan(zIndex.toast);
    }
  });

  test("zero-overlap invariants hold across modes, track states, and insets", () => {
    const insets: Array<number | undefined> = [
      undefined,
      0,
      34,
      -24,
      Number.NaN,
      Number.POSITIVE_INFINITY,
    ];
    for (const { mode } of modes) {
      for (const hasActiveTrack of [false, true]) {
        for (const bottomInset of insets) {
          const out = computeBottomChromeMetrics({
            mode,
            hasActiveTrack,
            bottomInset,
          });
          expect(out.dockBottom).toBeGreaterThanOrEqual(
            out.navBottom + out.navHeight + 8,
          );
          expect(out.overlayBottom).toBeGreaterThanOrEqual(
            (hasActiveTrack
              ? out.dockBottom + out.dockHeight
              : out.navBottom + out.navHeight) + 12,
          );
          expect(out.scrollClearance).toBeGreaterThanOrEqual(
            out.overlayBottom + 16,
          );
          expect(Number.isFinite(out.scrollClearance)).toBe(true);
          expect(out.zIndex.dock).toBeLessThan(out.zIndex.nav);
          expect(out.zIndex.nav).toBeLessThan(out.zIndex.popup);
          expect(out.zIndex.popup).toBeLessThan(out.zIndex.toast);
        }
      }
    }
  });

  test("phone -> tablet -> desktop sweep transitions cleanly with zero overlap", () => {
    const widths = [320, 360, 390, 599, 600, 768, 959, 960, 1024, 1199, 1200, 1440, 1920];
    for (const width of widths) {
      const mode = computeSidebarMode(width);
      const isDesktop = mode === "expanded" || mode === "rail";
      const withoutTrack = computeBottomChromeMetrics({ mode, hasActiveTrack: false });
      const withTrack = computeBottomChromeMetrics({ mode, hasActiveTrack: true });

      // Floating pill on desktop (navBottom 12, navHeight 64); edge-to-edge on compact (navBottom 0, navHeight 60).
      expect(withoutTrack.navBottom).toBe(isDesktop ? 12 : 0);
      expect(withoutTrack.navHeight).toBe(isDesktop ? 64 : 60);
      expect(withTrack.navBottom).toBe(isDesktop ? 12 : 0);
      expect(withTrack.navHeight).toBe(isDesktop ? 64 : 60);

      // Zero overlap between nav, dock, overlays, and scroll clearance.
      expect(withTrack.dockBottom).toBeGreaterThanOrEqual(
        withTrack.navBottom + withTrack.navHeight + 8,
      );
      expect(withTrack.overlayBottom).toBeGreaterThanOrEqual(
        withTrack.dockBottom + withTrack.dockHeight + 12,
      );
      expect(withTrack.scrollClearance).toBeGreaterThanOrEqual(
        withTrack.overlayBottom + 16,
      );
      expect(withTrack.scrollClearance).toBeGreaterThan(withoutTrack.scrollClearance);
    }

    // Exact boundary flip from compact (edge-to-edge) to rail (floating pill).
    expect(computeSidebarMode(959)).toBe("compact");
    expect(computeSidebarMode(960)).toBe("rail");
    expect(computeSidebarMode(1199)).toBe("rail");
    expect(computeSidebarMode(1200)).toBe("expanded");
  });
});

describe("nav components route & hygiene contract", () => {
  const sidebarSource = readFileSync(join(import.meta.dir, "SidebarNav.tsx"), "utf8");
  const topBarSource = readFileSync(join(import.meta.dir, "TopBar.tsx"), "utf8");
  const floatingDockSource = readFileSync(join(import.meta.dir, "FloatingDock.tsx"), "utf8");
  const bottomNavSource = readFileSync(join(import.meta.dir, "BottomNavBar.tsx"), "utf8");

  test("SidebarNav supports Explore, Search, Subscriptions, Shorts, Downloads, History, and live avatarUrl via optional props", () => {
    expect(sidebarSource).toContain("props.onNavigateExplore !== undefined");
    expect(sidebarSource).toContain("readonly onNavigateSearch?: () => void;");
    expect(sidebarSource).toContain("readonly onNavigateSubscriptions?: () => void;");
    expect(sidebarSource).toContain("readonly onNavigateShorts?: () => void;");
    expect(sidebarSource).toContain("readonly onNavigateDownloads?: () => void;");
    expect(sidebarSource).toContain("readonly onNavigateHistory?: () => void;");
    expect(sidebarSource).toContain("readonly avatarUrl?: string;");
    expect(sidebarSource).toContain('testID="sidebar-nav-explore"');
    expect(sidebarSource).toContain('testID="sidebar-nav-search"');
    expect(sidebarSource).toContain('testID="sidebar-nav-subscriptions"');
    expect(sidebarSource).toContain('testID="sidebar-nav-shorts"');
    expect(sidebarSource).toContain('testID="sidebar-nav-downloads"');
    expect(sidebarSource).toContain('testID="sidebar-nav-history"');
    expect(sidebarSource).toContain('testID="sidebar-account-avatar"');
    expect(sidebarSource).toContain("avatarFailedUrl.set(avatarUrl())");
  });

  test("BottomNavBar supports Explore, Subscriptions, Downloads, and History without breaking compact layout", () => {
    expect(bottomNavSource).toContain("readonly onNavigateExplore: () => void;");
    expect(bottomNavSource).toContain("readonly onNavigateSubscriptions?: () => void;");
    expect(bottomNavSource).toContain("readonly onNavigateDownloads?: () => void;");
    expect(bottomNavSource).toContain("readonly onNavigateHistory?: () => void;");
    expect(bottomNavSource).toContain('testID="bottom-nav-explore"');
    expect(bottomNavSource).toContain('testID="bottom-nav-subscriptions"');
    expect(bottomNavSource).toContain('testID="bottom-nav-downloads"');
    expect(bottomNavSource).toContain('testID="bottom-nav-history"');
    expect(bottomNavSource).toContain("!compact() && props.onNavigateSubscriptions !== undefined");
    expect(bottomNavSource).toContain("paddingBottom: safeInset(props.bottomInset)");
  });

  test("SidebarNav and BottomNavBar have zero raw hex literals and >=44pt hit targets", () => {
    for (const src of [sidebarSource, bottomNavSource]) {
      expect(src).not.toMatch(/['"]#[0-9a-fA-F]{3,8}['"]/);
      expect(src).not.toMatch(/parseColorToRgba\(\s*['"]#/);
    }
    expect(sidebarSource).toContain("minHeight: 44");
    expect(sidebarSource).toContain("height: 44");
    expect(bottomNavSource).toContain("const TOUCH_TARGET = 44;");
    expect(bottomNavSource).toContain("height: TOUCH_TARGET");
    expect(bottomNavSource).toContain("minWidth: TOUCH_TARGET");
  });

  test("SidebarNav, TopBar, and FloatingDock obey Aeri symmetry and hygiene constraints", () => {
    for (const src of [sidebarSource, topBarSource, floatingDockSource]) {
      expect(src).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(src).not.toContain("whiteSpace");
      expect(src).not.toMatch(/\bkey=/);
    }

    // SidebarNav Playlists section + active pill + hairline divider
    expect(sidebarSource).toContain('label="PLAYLISTS"');
    expect(sidebarSource).toContain("borderRightWidth: compact() ? 0 : 1");
    expect(sidebarSource).toContain("paddingLeft: iconOnly() ? 0 : 9");

    // TopBar centered search wrapper + dark translucent pill + >=44pt hit targets
    expect(topBarSource).toContain('justifyContent: "center"');
    expect(topBarSource).toContain('role="search"');
    expect(topBarSource).toContain("minHeight: 44");
    expect(topBarSource).toContain("const ACCOUNT_HIT_TARGET = 44;");
    expect(topBarSource).toContain('"rgba(255,255,255,0.09)"');

    // FloatingDock >=44pt controls + flush full-width Aeri bottom bar
    expect(floatingDockSource).toContain("width: 44");
    expect(floatingDockSource).toContain("height: 44");
    expect(floatingDockSource).toContain("minHeight: 44");
    expect(floatingDockSource).toContain('glassProps(t, "Dock", 0');
  });
});
