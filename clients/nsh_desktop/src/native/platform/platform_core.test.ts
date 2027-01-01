import { afterEach, describe, expect, test } from "bun:test";
import {
  BREAKPOINTS,
  classifyViewport,
  computeLayoutMetrics,
  isDesktopChrome,
  isMobileChrome,
  mapToLayoutMode,
  resolveNavigationChrome,
  shouldCollapseBottomChromeForKeyboard,
  shouldShowBottomTabs,
  shouldShowDesktopSidebar,
  type NavigationChrome,
  type ResponsiveClass,
} from "./breakpoints";
import {
  DEFAULT_PLATFORM_SNAPSHOT,
  configurePlatformProvider,
  detectPlatformCapabilities,
  getPlatformSnapshot,
  isWindows11,
  parseOsVersion,
} from "./platform_provider";
import type { PlatformSnapshot, TargetOs } from "./platform_types";
import { computeSidebarMode } from "../shell/shell_helpers";

function snapshot(overrides: Partial<PlatformSnapshot> = {}): PlatformSnapshot {
  return { ...DEFAULT_PLATFORM_SNAPSHOT, ...overrides };
}

afterEach(() => {
  configurePlatformProvider(null);
  delete (globalThis as Record<string, unknown>).__PREET_PLATFORM__;
  delete (globalThis as Record<string, unknown>).nsh;
});

describe("parseOsVersion", () => {
  test("parses windows 3-part version", () => {
    expect(parseOsVersion("10.0.22631")).toEqual({ major: 10, minor: 0, build: 22631 });
    expect(parseOsVersion("10.0.19045")).toEqual({ major: 10, minor: 0, build: 19045 });
    expect(parseOsVersion("11.0.0")).toEqual({ major: 11, minor: 0, build: 0 });
  });

  test("parses single-part versions with zero minor/build", () => {
    expect(parseOsVersion("35")).toEqual({ major: 35, minor: 0, build: 0 });
    expect(parseOsVersion("18")).toEqual({ major: 18, minor: 0, build: 0 });
  });

  test("parses two-part versions with zero build", () => {
    expect(parseOsVersion("14.5")).toEqual({ major: 14, minor: 5, build: 0 });
  });

  test("returns zero for invalid input", () => {
    expect(parseOsVersion("")).toEqual({ major: 0, minor: 0, build: 0 });
    expect(parseOsVersion("not-a-version")).toEqual({ major: 0, minor: 0, build: 0 });
    expect(parseOsVersion("abc.def.ghi")).toEqual({ major: 0, minor: 0, build: 0 });
  });
});

describe("isWindows11", () => {
  test("false for windows 10 pre-22000 build", () => {
    expect(isWindows11("windows", "10.0.19045")).toBe(false);
  });

  test("true for windows 10 build >= 22000", () => {
    expect(isWindows11("windows", "10.0.22000")).toBe(true);
    expect(isWindows11("windows", "10.0.22631")).toBe(true);
  });

  test("true for windows 11 major", () => {
    expect(isWindows11("windows", "11.0.0")).toBe(true);
    expect(isWindows11("windows", "11.0.26100")).toBe(true);
  });

  test("false for non-windows OSes", () => {
    const others: TargetOs[] = ["ios", "android", "macos", "linux", "web"];
    for (const os of others) {
      expect(isWindows11(os, "11.0.0")).toBe(false);
    }
  });

  test("false for invalid windows version strings", () => {
    expect(isWindows11("windows", "")).toBe(false);
    expect(isWindows11("windows", "garbage")).toBe(false);
  });
});

describe("getPlatformSnapshot", () => {
  test("falls back to default snapshot when nothing configured", () => {
    expect(getPlatformSnapshot()).toEqual(DEFAULT_PLATFORM_SNAPSHOT);
    expect(DEFAULT_PLATFORM_SNAPSHOT.os).toBe("web");
    expect(DEFAULT_PLATFORM_SNAPSHOT.viewport).toEqual({ width: 1280, height: 800 });
    expect(DEFAULT_PLATFORM_SNAPSHOT.colorScheme).toBe("dark");
    expect(DEFAULT_PLATFORM_SNAPSHOT.tabBarAvailable).toBe(false);
  });

  test("configured provider takes precedence over globals", () => {
    (globalThis as Record<string, unknown>).__PREET_PLATFORM__ = { os: "macos" };
    (globalThis as Record<string, unknown>).nsh = { platform: { os: "linux" } };
    configurePlatformProvider(() => ({ os: "windows", version: "10.0.22631" }));
    const result = getPlatformSnapshot();
    expect(result.os).toBe("windows");
    expect(result.version).toBe("10.0.22631");
  });

  test("global __PREET_PLATFORM__ takes precedence over nsh.platform", () => {
    (globalThis as Record<string, unknown>).__PREET_PLATFORM__ = { os: "macos" };
    (globalThis as Record<string, unknown>).nsh = { platform: { os: "linux" } };
    expect(getPlatformSnapshot().os).toBe("macos");
  });

  test("uses globalThis.nsh.platform when no explicit platform global", () => {
    (globalThis as Record<string, unknown>).nsh = {
      platform: { os: "android", idiom: "phone", desktop: false, version: "35" },
    };
    const result = getPlatformSnapshot();
    expect(result.os).toBe("android");
    expect(result.idiom).toBe("phone");
    expect(result.desktop).toBe(false);
    expect(result.version).toBe("35");
  });

  test("configurePlatformProvider(null) resets to global/default chain", () => {
    configurePlatformProvider(() => ({ os: "ios" }));
    expect(getPlatformSnapshot().os).toBe("ios");
    configurePlatformProvider(null);
    expect(getPlatformSnapshot().os).toBe("web");
  });

  test("normalizes unknown os to web and derives idiom", () => {
    configurePlatformProvider(() => ({ os: "beos" as TargetOs }));
    expect(getPlatformSnapshot().os).toBe("web");
    expect(getPlatformSnapshot().idiom).toBe("desktop");
  });

  test("normalizes unknown idiom to phone for ios/android and desktop otherwise", () => {
    configurePlatformProvider(() => ({ os: "ios", idiom: "weird" as never }));
    expect(getPlatformSnapshot().idiom).toBe("phone");
    configurePlatformProvider(() => ({ os: "windows", idiom: "weird" as never }));
    expect(getPlatformSnapshot().idiom).toBe("desktop");
  });

  test("clamps non-finite and negative numbers to safe defaults", () => {
    configurePlatformProvider(() => ({
      viewport: { width: Number.NaN, height: -100 },
      safeArea: { top: -1, right: Number.NaN, bottom: Number.POSITIVE_INFINITY, left: 12 },
      keyboard: { height: -5, duration: Number.NaN },
      fontScale: 0,
      pixelRatio: -2,
    }));
    const result = getPlatformSnapshot();
    expect(result.viewport).toEqual({ width: 1280, height: 800 });
    expect(result.safeArea).toEqual({ top: 0, right: 0, bottom: 0, left: 12 });
    expect(result.keyboard).toEqual({ height: 0, duration: 0 });
    expect(result.fontScale).toBe(1);
    expect(result.pixelRatio).toBe(1);
  });

  test("preserves valid partial overrides and defaults the rest", () => {
    configurePlatformProvider(() => ({
      os: "ios",
      version: "17.4",
      idiom: "pad",
      desktop: false,
      viewport: { width: 1024, height: 768 },
      safeArea: { top: 24, right: 0, bottom: 20, left: 0 },
      keyboard: { height: 300, duration: 250 },
      colorScheme: "light",
      fontScale: 1.2,
      pixelRatio: 2,
      reducedMotion: true,
      reducedTransparency: true,
      tabBarAvailable: true,
    }));
    const result = getPlatformSnapshot();
    expect(result).toEqual({
      os: "ios",
      version: "17.4",
      idiom: "pad",
      desktop: false,
      catalyst: false,
      viewport: { width: 1024, height: 768 },
      safeArea: { top: 24, right: 0, bottom: 20, left: 0 },
      keyboard: { height: 300, duration: 250 },
      colorScheme: "light",
      fontScale: 1.2,
      pixelRatio: 2,
      reducedMotion: true,
      reducedTransparency: true,
      tabBarAvailable: true,
    });
  });

  test("derives desktop false when desktop is omitted on mobile os or phone/pad idiom", () => {
    configurePlatformProvider(() => ({ os: "android" }));
    expect(getPlatformSnapshot().desktop).toBe(false);
    configurePlatformProvider(() => ({ os: "ios" }));
    expect(getPlatformSnapshot().desktop).toBe(false);
    configurePlatformProvider(() => ({ os: "web", idiom: "phone" }));
    expect(getPlatformSnapshot().desktop).toBe(false);
    configurePlatformProvider(() => ({ os: "macos", idiom: "pad" }));
    expect(getPlatformSnapshot().desktop).toBe(false);
  });

  test("derives desktop true when desktop is omitted for catalyst or desktop OSes", () => {
    configurePlatformProvider(() => ({ os: "ios", idiom: "phone", catalyst: true }));
    expect(getPlatformSnapshot().desktop).toBe(true);
    configurePlatformProvider(() => ({ os: "macos", idiom: "mac" }));
    expect(getPlatformSnapshot().desktop).toBe(true);
    configurePlatformProvider(() => ({ os: "windows" }));
    expect(getPlatformSnapshot().desktop).toBe(true);
    configurePlatformProvider(() => ({ os: "linux" }));
    expect(getPlatformSnapshot().desktop).toBe(true);
  });

  test("explicit desktop boolean overrides derivation", () => {
    configurePlatformProvider(() => ({ os: "ios", idiom: "phone", desktop: true }));
    expect(getPlatformSnapshot().desktop).toBe(true);
    configurePlatformProvider(() => ({ os: "macos", idiom: "mac", desktop: false }));
    expect(getPlatformSnapshot().desktop).toBe(false);
  });

  test("mac catalyst retains ios os/version with desktop true", () => {
    configurePlatformProvider(() => ({
      os: "ios",
      version: "17.0",
      idiom: "mac",
      desktop: true,
      catalyst: true,
    }));
    const result = getPlatformSnapshot();
    expect(result.os).toBe("ios");
    expect(result.version).toBe("17.0");
    expect(result.desktop).toBe(true);
    expect(result.catalyst).toBe(true);
  });
});

describe("detectPlatformCapabilities", () => {
  test("macos desktop", () => {
    const caps = detectPlatformCapabilities(
      snapshot({ os: "macos", idiom: "mac", desktop: true }),
    );
    expect(caps).toEqual({
      isMobile: false,
      isDesktop: true,
      isWeb: false,
      hasNativeBack: false,
      hasNativeTabBar: false,
      hasWindowControls: true,
      hasTrafficLights: true,
    });
  });

  test("windows desktop", () => {
    const caps = detectPlatformCapabilities(
      snapshot({ os: "windows", version: "10.0.22631", idiom: "desktop", desktop: true }),
    );
    expect(caps.isDesktop).toBe(true);
    expect(caps.isMobile).toBe(false);
    expect(caps.hasWindowControls).toBe(true);
    expect(caps.hasTrafficLights).toBe(false);
  });

  test("linux desktop", () => {
    const caps = detectPlatformCapabilities(
      snapshot({ os: "linux", idiom: "desktop", desktop: true }),
    );
    expect(caps.isDesktop).toBe(true);
    expect(caps.isWeb).toBe(false);
    expect(caps.hasWindowControls).toBe(true);
    expect(caps.hasTrafficLights).toBe(false);
  });

  test("ios phone", () => {
    const caps = detectPlatformCapabilities(
      snapshot({ os: "ios", idiom: "phone", desktop: false, tabBarAvailable: true }),
    );
    expect(caps).toEqual({
      isMobile: true,
      isDesktop: false,
      isWeb: false,
      hasNativeBack: false,
      hasNativeTabBar: true,
      hasWindowControls: false,
      hasTrafficLights: false,
    });
  });

  test("android phone", () => {
    const caps = detectPlatformCapabilities(
      snapshot({ os: "android", idiom: "phone", desktop: false, tabBarAvailable: true }),
    );
    expect(caps.isMobile).toBe(true);
    expect(caps.hasNativeBack).toBe(true);
    expect(caps.hasNativeTabBar).toBe(true);
    expect(caps.hasWindowControls).toBe(false);
  });

  test("android without tab bar", () => {
    const caps = detectPlatformCapabilities(
      snapshot({ os: "android", idiom: "pad", desktop: false, tabBarAvailable: false }),
    );
    expect(caps.isMobile).toBe(true);
    expect(caps.hasNativeTabBar).toBe(false);
  });

  test("web", () => {
    const caps = detectPlatformCapabilities(snapshot());
    expect(caps).toEqual({
      isMobile: false,
      isDesktop: true,
      isWeb: true,
      hasNativeBack: false,
      hasNativeTabBar: false,
      hasWindowControls: false,
      hasTrafficLights: false,
    });
  });

  test("web mobile browser viewport", () => {
    const caps = detectPlatformCapabilities(
      snapshot({ os: "web", idiom: "phone", desktop: false, viewport: { width: 390, height: 844 } }),
    );
    expect(caps.isWeb).toBe(true);
    expect(caps.isMobile).toBe(true);
    expect(caps.hasNativeBack).toBe(false);
    expect(caps.hasNativeTabBar).toBe(false);
    expect(caps.hasWindowControls).toBe(false);
  });

  test("mac catalyst is desktop, not mobile, no traffic lights", () => {
    const caps = detectPlatformCapabilities(
      snapshot({ os: "ios", version: "17.0", idiom: "mac", desktop: true, catalyst: true }),
    );
    expect(caps.isMobile).toBe(false);
    expect(caps.isDesktop).toBe(true);
    expect(caps.hasTrafficLights).toBe(false);
    expect(caps.hasWindowControls).toBe(true);
    expect(caps.hasNativeBack).toBe(false);
  });

  test("catalyst flag alone forces desktop while mobile follows desktop flag", () => {
    const caps = detectPlatformCapabilities(
      snapshot({ os: "ios", idiom: "phone", desktop: false, catalyst: true }),
    );
    expect(caps.isDesktop).toBe(true);
    expect(caps.isMobile).toBe(true);
    const desktopCatalyst = detectPlatformCapabilities(
      snapshot({ os: "ios", idiom: "mac", desktop: true, catalyst: true }),
    );
    expect(desktopCatalyst.isDesktop).toBe(true);
    expect(desktopCatalyst.isMobile).toBe(false);
  });
});

describe("BREAKPOINTS", () => {
  test("exposes locked breakpoint thresholds", () => {
    expect(BREAKPOINTS).toEqual({
      phoneMaxWidth: 599,
      tabletMinWidth: 600,
      desktopRailMinWidth: 960,
      desktopExpandedMinWidth: 1200,
    });
  });
});

describe("classifyViewport", () => {
  test("phone-compact below 600px and for non-finite widths", () => {
    expect(classifyViewport(390, "phone")).toBe("phone-compact");
    expect(classifyViewport(599, "desktop")).toBe("phone-compact");
    expect(classifyViewport(Number.NaN, "pad")).toBe("phone-compact");
    expect(classifyViewport(Number.POSITIVE_INFINITY, "desktop")).toBe("phone-compact");
    expect(classifyViewport(Number.NEGATIVE_INFINITY, "pad")).toBe("phone-compact");
  });

  test("tablet-split in 600-959px range", () => {
    expect(classifyViewport(600, "pad")).toBe("tablet-split");
    expect(classifyViewport(768, "pad")).toBe("tablet-split");
    expect(classifyViewport(959, "desktop")).toBe("tablet-split");
  });

  test("desktop-rail in 960-1199px range", () => {
    expect(classifyViewport(960, "desktop")).toBe("desktop-rail");
    expect(classifyViewport(1199, "mac")).toBe("desktop-rail");
  });

  test("desktop-expanded at 1200px and above", () => {
    expect(classifyViewport(1200, "desktop")).toBe("desktop-expanded");
    expect(classifyViewport(1920, "mac")).toBe("desktop-expanded");
  });

  test("phone idiom stays phone-compact even in landscape or wide widths", () => {
    expect(classifyViewport(844, "phone")).toBe("phone-compact");
    expect(classifyViewport(1000, "phone")).toBe("phone-compact");
  });

  test("landscape phone 844x390 resolves phone-compact", () => {
    expect(classifyViewport(844, "phone")).toBe("phone-compact");
    expect(
      classifyViewport(844, "phone") === "phone-compact" ? "phone-compact" : "wrong",
    ).toBe("phone-compact");
  });
});

describe("mapToLayoutMode", () => {
  test("matches computeSidebarMode across breakpoints", () => {
    const widths = [0, 320, 599, 600, 768, 959, 960, 1024, 1199, 1200, 1440, 1920];
    for (const width of widths) {
      expect(mapToLayoutMode(width)).toBe(computeSidebarMode(width));
    }
    expect(mapToLayoutMode(Number.NaN)).toBe(computeSidebarMode(Number.NaN));
  });
});

describe("resolveNavigationChrome", () => {
  test("phone mobile uses bottom-tabs", () => {
    const iphone = snapshot({ os: "ios", idiom: "phone", desktop: false, viewport: { width: 390, height: 844 } });
    expect(resolveNavigationChrome(iphone)).toBe("bottom-tabs");
    const android = snapshot({ os: "android", idiom: "phone", desktop: false, viewport: { width: 412, height: 915 } });
    expect(resolveNavigationChrome(android)).toBe("bottom-tabs");
  });

  test("web desktop at phone-compact width uses compact-bar", () => {
    const webNarrow = snapshot({ os: "web", idiom: "desktop", desktop: true, viewport: { width: 390, height: 844 } });
    expect(resolveNavigationChrome(webNarrow)).toBe("compact-bar");
    const webPhoneIdiom = snapshot({ os: "web", idiom: "phone", desktop: false, viewport: { width: 390, height: 844 } });
    expect(resolveNavigationChrome(webPhoneIdiom)).toBe("bottom-tabs");
  });

  test("landscape phone uses bottom-tabs on mobile", () => {
    const landscape = snapshot({ os: "android", idiom: "phone", desktop: false, viewport: { width: 844, height: 390 } });
    expect(resolveNavigationChrome(landscape)).toBe("bottom-tabs");
  });

  test("tablet-split uses rail for wide pad and compact-bar otherwise", () => {
    const iPad = snapshot({ os: "ios", idiom: "pad", desktop: false, viewport: { width: 768, height: 1024 } });
    expect(resolveNavigationChrome(iPad)).toBe("rail");
    const narrowPad = snapshot({ os: "ios", idiom: "pad", desktop: false, viewport: { width: 650, height: 900 } });
    expect(resolveNavigationChrome(narrowPad)).toBe("compact-bar");
    const desktopTabletWidth = snapshot({ os: "macos", idiom: "mac", desktop: true, viewport: { width: 800, height: 600 } });
    expect(resolveNavigationChrome(desktopTabletWidth)).toBe("compact-bar");
  });

  test("desktop-rail uses rail", () => {
    const mac = snapshot({ os: "macos", idiom: "mac", desktop: true, viewport: { width: 1000, height: 800 } });
    expect(resolveNavigationChrome(mac)).toBe("rail");
  });

  test("desktop-expanded uses sidebar", () => {
    const mac = snapshot({ os: "macos", idiom: "mac", desktop: true, viewport: { width: 1440, height: 900 } });
    expect(resolveNavigationChrome(mac)).toBe("sidebar");
    const windows = snapshot({ os: "windows", idiom: "desktop", desktop: true, viewport: { width: 1920, height: 1080 } });
    expect(resolveNavigationChrome(windows)).toBe("sidebar");
  });

  test("phone-compact on non-mobile with explicit tabBarAvailable override", () => {
    const tabletPhoneIdiom = snapshot({ os: "ios", idiom: "phone", desktop: true, viewport: { width: 390, height: 844 } });
    expect(resolveNavigationChrome(tabletPhoneIdiom, true)).toBe("bottom-tabs");
    expect(resolveNavigationChrome(tabletPhoneIdiom, false)).toBe("compact-bar");
    const webNarrow = snapshot({ os: "web", idiom: "desktop", desktop: true, viewport: { width: 390, height: 844 } });
    expect(resolveNavigationChrome(webNarrow, true)).toBe("compact-bar");
    const androidDesktop = snapshot({ os: "android", idiom: "desktop", desktop: true, viewport: { width: 390, height: 844 } });
    expect(resolveNavigationChrome(androidDesktop, true)).toBe("bottom-tabs");
    expect(resolveNavigationChrome(androidDesktop, false)).toBe("compact-bar");
  });
});

describe("computeLayoutMetrics", () => {
  test("phone-compact metrics on mobile", () => {
    const iphone = snapshot({ os: "ios", idiom: "phone", desktop: false, viewport: { width: 390, height: 844 } });
    const metrics = computeLayoutMetrics(iphone, 0);
    expect(metrics.responsiveClass).toBe("phone-compact");
    expect(metrics.layoutMode).toBe("compact");
    expect(metrics.chrome).toBe("bottom-tabs");
    expect(metrics.sidebarTopPadding).toBe(18);
    expect(metrics.topBarHeight).toBe(56);
    expect(metrics.gridColumns).toBe(2);
    expect(metrics.horizontalPadding).toBe(16);
    expect(metrics.gutter).toBe(12);
    expect(metrics.maxContentWidth).toBeNull();
  });

  test("tablet-split metrics", () => {
    const iPad = snapshot({ os: "ios", idiom: "pad", desktop: false, viewport: { width: 768, height: 1024 } });
    const metrics = computeLayoutMetrics(iPad, 0);
    expect(metrics.responsiveClass).toBe("tablet-split");
    expect(metrics.layoutMode).toBe("compact");
    expect(metrics.chrome).toBe("rail");
    expect(metrics.gridColumns).toBe(3);
    expect(metrics.horizontalPadding).toBe(24);
    expect(metrics.gutter).toBe(16);
    expect(metrics.maxContentWidth).toBeNull();
  });

  test("desktop-rail metrics", () => {
    const mac = snapshot({ os: "macos", idiom: "mac", desktop: true, viewport: { width: 1000, height: 800 } });
    const metrics = computeLayoutMetrics(mac, 28);
    expect(metrics.responsiveClass).toBe("desktop-rail");
    expect(metrics.layoutMode).toBe("rail");
    expect(metrics.chrome).toBe("rail");
    expect(metrics.sidebarTopPadding).toBe(48);
    expect(metrics.topBarHeight).toBe(54);
    expect(metrics.gridColumns).toBe(4);
    expect(metrics.horizontalPadding).toBe(28);
    expect(metrics.gutter).toBe(16);
    expect(metrics.maxContentWidth).toBe(1120);
  });

  test("desktop-expanded metrics and 6-column wide override", () => {
    const mac = snapshot({ os: "macos", idiom: "mac", desktop: true, viewport: { width: 1280, height: 800 } });
    const metrics = computeLayoutMetrics(mac, 28);
    expect(metrics.responsiveClass).toBe("desktop-expanded");
    expect(metrics.layoutMode).toBe("expanded");
    expect(metrics.chrome).toBe("sidebar");
    expect(metrics.sidebarTopPadding).toBe(48);
    expect(metrics.topBarHeight).toBe(54);
    expect(metrics.gridColumns).toBe(5);
    expect(metrics.horizontalPadding).toBe(32);
    expect(metrics.gutter).toBe(20);
    expect(metrics.maxContentWidth).toBe(1440);

    const wide = snapshot({ os: "macos", idiom: "mac", desktop: true, viewport: { width: 1536, height: 960 } });
    expect(computeLayoutMetrics(wide, 28).gridColumns).toBe(6);
  });

  test("honors taller title bar on desktop only", () => {
    const mac = snapshot({ os: "macos", idiom: "mac", desktop: true, viewport: { width: 1440, height: 900 } });
    const metrics = computeLayoutMetrics(mac, 72);
    expect(metrics.sidebarTopPadding).toBe(72);
    expect(metrics.topBarHeight).toBe(72);
    const iphone = snapshot({ os: "ios", idiom: "phone", desktop: false, viewport: { width: 390, height: 844 } });
    const phoneMetrics = computeLayoutMetrics(iphone, 72);
    expect(phoneMetrics.sidebarTopPadding).toBe(18);
    expect(phoneMetrics.topBarHeight).toBe(56);
  });

  test("tablet-split on web desktop uses desktop chrome and 48dp sidebar padding", () => {
    const webTablet = snapshot({ os: "web", idiom: "desktop", desktop: true, viewport: { width: 800, height: 600 } });
    const metrics = computeLayoutMetrics(webTablet, 0);
    expect(metrics.responsiveClass).toBe("tablet-split");
    expect(metrics.chrome).toBe("compact-bar");
    expect(metrics.sidebarTopPadding).toBe(48);
    expect(metrics.topBarHeight).toBe(54);
  });
});

describe("chrome convenience helpers", () => {
  test("shouldShowBottomTabs and shouldShowDesktopSidebar match resolveNavigationChrome", () => {
    const iphone = snapshot({ os: "ios", idiom: "phone", desktop: false, viewport: { width: 390, height: 844 } });
    expect(shouldShowBottomTabs(iphone)).toBe(true);
    expect(shouldShowDesktopSidebar(iphone)).toBe(false);

    const mac = snapshot({ os: "macos", idiom: "mac", desktop: true, viewport: { width: 1280, height: 800 } });
    expect(shouldShowBottomTabs(mac)).toBe(false);
    expect(shouldShowDesktopSidebar(mac)).toBe(true);

    const macRail = snapshot({ os: "macos", idiom: "mac", desktop: true, viewport: { width: 1000, height: 800 } });
    expect(shouldShowBottomTabs(macRail)).toBe(false);
    expect(shouldShowDesktopSidebar(macRail)).toBe(true);
  });

  test("isMobileChrome and isDesktopChrome partition all NavigationChrome values", () => {
    expect(isMobileChrome("bottom-tabs")).toBe(true);
    expect(isMobileChrome("compact-bar")).toBe(true);
    expect(isMobileChrome("rail")).toBe(false);
    expect(isMobileChrome("sidebar")).toBe(false);

    expect(isDesktopChrome("rail")).toBe(true);
    expect(isDesktopChrome("sidebar")).toBe(true);
    expect(isDesktopChrome("bottom-tabs")).toBe(false);
    expect(isDesktopChrome("compact-bar")).toBe(false);
  });
});

interface BreakpointProfile {
  readonly label: string;
  readonly os: TargetOs;
  readonly idiom: PlatformSnapshot["idiom"];
  readonly desktop: boolean;
  readonly width: number;
  readonly height: number;
  readonly tabBarAvailable?: boolean;
  readonly responsiveClass: ResponsiveClass;
  readonly layoutMode: "compact" | "rail" | "expanded";
  readonly chrome: NavigationChrome;
  readonly gridColumns: number;
  readonly horizontalPadding: number;
  readonly gutter: number;
  readonly maxContentWidth: number | null;
  readonly sidebarTopPadding: number;
  readonly topBarHeight: number;
}

const DEVICE_BREAKPOINT_MATRIX: readonly BreakpointProfile[] = [
  {
    label: "iPhone 15 portrait",
    os: "ios",
    idiom: "phone",
    desktop: false,
    width: 393,
    height: 852,
    tabBarAvailable: true,
    responsiveClass: "phone-compact",
    layoutMode: "compact",
    chrome: "bottom-tabs",
    gridColumns: 2,
    horizontalPadding: 16,
    gutter: 12,
    maxContentWidth: null,
    sidebarTopPadding: 18,
    topBarHeight: 56,
  },
  {
    label: "iPhone 15 landscape",
    os: "ios",
    idiom: "phone",
    desktop: false,
    width: 852,
    height: 393,
    tabBarAvailable: true,
    responsiveClass: "phone-compact",
    layoutMode: "compact",
    chrome: "bottom-tabs",
    gridColumns: 2,
    horizontalPadding: 16,
    gutter: 12,
    maxContentWidth: null,
    sidebarTopPadding: 18,
    topBarHeight: 56,
  },
  {
    label: "Android phone portrait",
    os: "android",
    idiom: "phone",
    desktop: false,
    width: 412,
    height: 915,
    tabBarAvailable: true,
    responsiveClass: "phone-compact",
    layoutMode: "compact",
    chrome: "bottom-tabs",
    gridColumns: 2,
    horizontalPadding: 16,
    gutter: 12,
    maxContentWidth: null,
    sidebarTopPadding: 18,
    topBarHeight: 56,
  },
  {
    label: "Android phone landscape",
    os: "android",
    idiom: "phone",
    desktop: false,
    width: 915,
    height: 412,
    tabBarAvailable: true,
    responsiveClass: "phone-compact",
    layoutMode: "compact",
    chrome: "bottom-tabs",
    gridColumns: 2,
    horizontalPadding: 16,
    gutter: 12,
    maxContentWidth: null,
    sidebarTopPadding: 18,
    topBarHeight: 56,
  },
  {
    label: "iPad Mini portrait (744 < 768 pad rail threshold)",
    os: "ios",
    idiom: "pad",
    desktop: false,
    width: 744,
    height: 1133,
    tabBarAvailable: true,
    responsiveClass: "tablet-split",
    layoutMode: "compact",
    chrome: "compact-bar",
    gridColumns: 3,
    horizontalPadding: 24,
    gutter: 16,
    maxContentWidth: null,
    sidebarTopPadding: 18,
    topBarHeight: 56,
  },
  {
    label: "iPad Pro 11 portrait (834 >= 768 pad rail threshold)",
    os: "ios",
    idiom: "pad",
    desktop: false,
    width: 834,
    height: 1194,
    tabBarAvailable: true,
    responsiveClass: "tablet-split",
    layoutMode: "compact",
    chrome: "rail",
    gridColumns: 3,
    horizontalPadding: 24,
    gutter: 16,
    maxContentWidth: null,
    sidebarTopPadding: 18,
    topBarHeight: 56,
  },
  {
    label: "Android tablet portrait",
    os: "android",
    idiom: "pad",
    desktop: false,
    width: 800,
    height: 1280,
    tabBarAvailable: true,
    responsiveClass: "tablet-split",
    layoutMode: "compact",
    chrome: "rail",
    gridColumns: 3,
    horizontalPadding: 24,
    gutter: 16,
    maxContentWidth: null,
    sidebarTopPadding: 18,
    topBarHeight: 56,
  },
  {
    label: "iPad Pro 13 landscape crosses into desktop-rail width",
    os: "ios",
    idiom: "pad",
    desktop: false,
    width: 1024,
    height: 1366,
    tabBarAvailable: true,
    responsiveClass: "desktop-rail",
    layoutMode: "rail",
    chrome: "rail",
    gridColumns: 4,
    horizontalPadding: 28,
    gutter: 16,
    maxContentWidth: 1120,
    sidebarTopPadding: 18,
    topBarHeight: 56,
  },
  {
    label: "Mac compact desktop just under rail threshold",
    os: "macos",
    idiom: "mac",
    desktop: true,
    width: 959,
    height: 800,
    responsiveClass: "tablet-split",
    layoutMode: "compact",
    chrome: "compact-bar",
    gridColumns: 3,
    horizontalPadding: 24,
    gutter: 16,
    maxContentWidth: null,
    sidebarTopPadding: 48,
    topBarHeight: 54,
  },
  {
    label: "Mac at rail threshold 960",
    os: "macos",
    idiom: "mac",
    desktop: true,
    width: 960,
    height: 800,
    responsiveClass: "desktop-rail",
    layoutMode: "rail",
    chrome: "rail",
    gridColumns: 4,
    horizontalPadding: 28,
    gutter: 16,
    maxContentWidth: 1120,
    sidebarTopPadding: 48,
    topBarHeight: 54,
  },
  {
    label: "MacBook Air 1280 expanded",
    os: "macos",
    idiom: "mac",
    desktop: true,
    width: 1280,
    height: 800,
    responsiveClass: "desktop-expanded",
    layoutMode: "expanded",
    chrome: "sidebar",
    gridColumns: 5,
    horizontalPadding: 32,
    gutter: 20,
    maxContentWidth: 1440,
    sidebarTopPadding: 48,
    topBarHeight: 54,
  },
  {
    label: "Windows 1366 expanded",
    os: "windows",
    idiom: "desktop",
    desktop: true,
    width: 1366,
    height: 768,
    responsiveClass: "desktop-expanded",
    layoutMode: "expanded",
    chrome: "sidebar",
    gridColumns: 5,
    horizontalPadding: 32,
    gutter: 20,
    maxContentWidth: 1440,
    sidebarTopPadding: 48,
    topBarHeight: 54,
  },
  {
    label: "Windows 1920 engages the 6-column wide override",
    os: "windows",
    idiom: "desktop",
    desktop: true,
    width: 1920,
    height: 1080,
    responsiveClass: "desktop-expanded",
    layoutMode: "expanded",
    chrome: "sidebar",
    gridColumns: 6,
    horizontalPadding: 32,
    gutter: 20,
    maxContentWidth: 1440,
    sidebarTopPadding: 48,
    topBarHeight: 54,
  },
  {
    label: "Linux 800 is a compact desktop window",
    os: "linux",
    idiom: "desktop",
    desktop: true,
    width: 800,
    height: 600,
    responsiveClass: "tablet-split",
    layoutMode: "compact",
    chrome: "compact-bar",
    gridColumns: 3,
    horizontalPadding: 24,
    gutter: 16,
    maxContentWidth: null,
    sidebarTopPadding: 48,
    topBarHeight: 54,
  },
  {
    label: "Web desktop expanded",
    os: "web",
    idiom: "desktop",
    desktop: true,
    width: 1440,
    height: 900,
    responsiveClass: "desktop-expanded",
    layoutMode: "expanded",
    chrome: "sidebar",
    gridColumns: 5,
    horizontalPadding: 32,
    gutter: 20,
    maxContentWidth: 1440,
    sidebarTopPadding: 48,
    topBarHeight: 54,
  },
  {
    label: "Web narrow desktop window (compact-bar, no bottom tabs)",
    os: "web",
    idiom: "desktop",
    desktop: true,
    width: 390,
    height: 844,
    responsiveClass: "phone-compact",
    layoutMode: "compact",
    chrome: "compact-bar",
    gridColumns: 2,
    horizontalPadding: 16,
    gutter: 12,
    maxContentWidth: null,
    sidebarTopPadding: 48,
    topBarHeight: 54,
  },
  {
    label: "Web mobile browser with phone idiom",
    os: "web",
    idiom: "phone",
    desktop: false,
    width: 390,
    height: 844,
    responsiveClass: "phone-compact",
    layoutMode: "compact",
    chrome: "bottom-tabs",
    gridColumns: 2,
    horizontalPadding: 16,
    gutter: 12,
    maxContentWidth: null,
    sidebarTopPadding: 18,
    topBarHeight: 56,
  },
];

function profileSnapshot(profile: BreakpointProfile): PlatformSnapshot {
  return snapshot({
    os: profile.os,
    version: "26.0",
    idiom: profile.idiom,
    desktop: profile.desktop,
    viewport: { width: profile.width, height: profile.height },
    tabBarAvailable: profile.tabBarAvailable === true,
  });
}

describe("desktop/compact breakpoint matrix", () => {
  test("device and window profiles resolve the expected layout class, chrome and metrics", () => {
    for (const profile of DEVICE_BREAKPOINT_MATRIX) {
      const snap = profileSnapshot(profile);
      const metrics = computeLayoutMetrics(snap, 0);
      expect({ label: profile.label, responsiveClass: metrics.responsiveClass }).toEqual({
        label: profile.label,
        responsiveClass: profile.responsiveClass,
      });
      expect(metrics.layoutMode).toBe(profile.layoutMode);
      expect(metrics.chrome).toBe(profile.chrome);
      expect(metrics.gridColumns).toBe(profile.gridColumns);
      expect(metrics.horizontalPadding).toBe(profile.horizontalPadding);
      expect(metrics.gutter).toBe(profile.gutter);
      expect(metrics.maxContentWidth).toBe(profile.maxContentWidth);
      expect(metrics.sidebarTopPadding).toBe(profile.sidebarTopPadding);
      expect(metrics.topBarHeight).toBe(profile.topBarHeight);
      expect(resolveNavigationChrome(snap)).toBe(profile.chrome);
      expect(shouldShowBottomTabs(snap)).toBe(profile.chrome === "bottom-tabs");
      expect(shouldShowDesktopSidebar(snap)).toBe(
        profile.chrome === "rail" || profile.chrome === "sidebar",
      );
    }
  });

  test("exact breakpoint boundaries stay on the documented side", () => {
    const expectClass = (width: number, idiom: PlatformSnapshot["idiom"], expected: ResponsiveClass) => {
      expect(classifyViewport(width, idiom)).toBe(expected);
    };

    for (const width of [0, 1, 320, 599]) expectClass(width, "desktop", "phone-compact");
    for (const width of [600, 640, 741, 767, 768, 820, 899, 959]) {
      expectClass(width, "desktop", "tablet-split");
    }
    for (const width of [960, 1024, 1100, 1199]) expectClass(width, "desktop", "desktop-rail");
    for (const width of [1200, 1366, 1535, 1536, 1920, 3840]) {
      expectClass(width, "desktop", "desktop-expanded");
    }

    // Phone idiom never leaves phone-compact regardless of logical width.
    for (const width of [0, 390, 599, 600, 852, 915, 1200, 2560]) {
      expectClass(width, "phone", "phone-compact");
    }
    // Pad idiom uses the width bands but resolves nav chrome differently.
    expectClass(599, "pad", "phone-compact");
    expectClass(600, "pad", "tablet-split");
    expectClass(959, "pad", "tablet-split");
    expectClass(960, "pad", "desktop-rail");
    expectClass(1200, "pad", "desktop-expanded");
  });

  test("chrome transitions at each threshold for desktop and pad profiles", () => {
    const macChrome = (width: number): NavigationChrome =>
      resolveNavigationChrome(
        snapshot({
          os: "macos",
          idiom: "mac",
          desktop: true,
          viewport: { width, height: 800 },
        }),
      );
    expect(macChrome(599)).toBe("compact-bar");
    expect(macChrome(600)).toBe("compact-bar");
    expect(macChrome(767)).toBe("compact-bar");
    expect(macChrome(768)).toBe("compact-bar");
    expect(macChrome(959)).toBe("compact-bar");
    expect(macChrome(960)).toBe("rail");
    expect(macChrome(1199)).toBe("rail");
    expect(macChrome(1200)).toBe("sidebar");

    const padChrome = (width: number): NavigationChrome =>
      resolveNavigationChrome(
        snapshot({
          os: "ios",
          idiom: "pad",
          desktop: false,
          viewport: { width, height: 1024 },
          tabBarAvailable: true,
        }),
      );
    expect(padChrome(599)).toBe("bottom-tabs");
    expect(padChrome(600)).toBe("compact-bar");
    expect(padChrome(767)).toBe("compact-bar");
    expect(padChrome(768)).toBe("rail");
    expect(padChrome(799)).toBe("rail");
    expect(padChrome(800)).toBe("rail");
    expect(padChrome(959)).toBe("rail");
    expect(padChrome(960)).toBe("rail");
    expect(padChrome(1199)).toBe("rail");
    expect(padChrome(1200)).toBe("sidebar");
  });

  test("pad rail threshold at 768 is independent of OS for pad idiom", () => {
    for (const os of ["ios", "android"] as const) {
      const under = snapshot({
        os,
        idiom: "pad",
        desktop: false,
        viewport: { width: 767, height: 1000 },
        tabBarAvailable: true,
      });
      const at = snapshot({
        os,
        idiom: "pad",
        desktop: false,
        viewport: { width: 768, height: 1000 },
        tabBarAvailable: true,
      });
      expect(resolveNavigationChrome(under)).toBe("compact-bar");
      expect(resolveNavigationChrome(at)).toBe("rail");
    }
  });

  test("tabBarAvailable toggles bottom tabs only for mobile-capable phone-compact profiles", () => {
    const androidDesktop = (tabBarAvailable: boolean) =>
      snapshot({
        os: "android",
        idiom: "phone",
        desktop: true,
        viewport: { width: 390, height: 844 },
        tabBarAvailable,
      });
    expect(resolveNavigationChrome(androidDesktop(false), false)).toBe("compact-bar");
    expect(resolveNavigationChrome(androidDesktop(true), true)).toBe("bottom-tabs");

    const iosDesktop = (tabBarAvailable: boolean) =>
      snapshot({
        os: "ios",
        idiom: "phone",
        desktop: true,
        viewport: { width: 390, height: 844 },
        tabBarAvailable,
      });
    expect(resolveNavigationChrome(iosDesktop(false), false)).toBe("compact-bar");
    expect(resolveNavigationChrome(iosDesktop(true), true)).toBe("bottom-tabs");

    const webDesktop = (tabBarAvailable: boolean) =>
      snapshot({
        os: "web",
        idiom: "desktop",
        desktop: true,
        viewport: { width: 390, height: 844 },
        tabBarAvailable,
      });
    expect(resolveNavigationChrome(webDesktop(true), true)).toBe("compact-bar");
    expect(resolveNavigationChrome(webDesktop(false), false)).toBe("compact-bar");
  });

  test("chrome partition invariants hold across the full width x OS grid", () => {
    const widths = [0, 320, 599, 600, 767, 768, 959, 960, 1024, 1199, 1200, 1440, 1536, 1920];
    const oses: readonly TargetOs[] = ["ios", "android", "macos", "windows", "linux", "web"];

    for (const os of oses) {
      const mobileOs = os === "ios" || os === "android";
      const desktop = !mobileOs;
      const idiom = mobileOs ? "phone" : "desktop";

      for (const width of widths) {
        const snap = snapshot({
          os,
          version: "26.0",
          idiom,
          desktop,
          viewport: { width, height: 900 },
          tabBarAvailable: mobileOs,
        });
        const chrome = resolveNavigationChrome(snap);
        expect(isMobileChrome(chrome)).toBe(!isDesktopChrome(chrome));
        expect(shouldShowDesktopSidebar(snap)).toBe(
          chrome === "rail" || chrome === "sidebar",
        );
        if (shouldShowBottomTabs(snap)) {
          expect(mobileOs).toBe(true);
          expect(chrome).toBe("bottom-tabs");
          expect(width < BREAKPOINTS.tabletMinWidth || idiom === "phone").toBe(
            classifyViewport(width, idiom) === "phone-compact",
          );
        }
        if (desktop && width >= BREAKPOINTS.desktopExpandedMinWidth) {
          expect(chrome).toBe("sidebar");
        }
        if (desktop && width >= BREAKPOINTS.desktopRailMinWidth && width < BREAKPOINTS.desktopExpandedMinWidth) {
          expect(chrome).toBe("rail");
        }
      }
    }
  });

  test("layout metrics stay monotonic across responsive classes", () => {
    const ordered: readonly ResponsiveClass[] = [
      "phone-compact",
      "tablet-split",
      "desktop-rail",
      "desktop-expanded",
    ];
    const samples: Record<ResponsiveClass, PlatformSnapshot> = {
      "phone-compact": snapshot({
        os: "ios",
        idiom: "phone",
        desktop: false,
        viewport: { width: 390, height: 844 },
      }),
      "tablet-split": snapshot({
        os: "ios",
        idiom: "pad",
        desktop: false,
        viewport: { width: 700, height: 1000 },
      }),
      "desktop-rail": snapshot({
        os: "macos",
        idiom: "mac",
        desktop: true,
        viewport: { width: 1000, height: 800 },
      }),
      "desktop-expanded": snapshot({
        os: "macos",
        idiom: "mac",
        desktop: true,
        viewport: { width: 1280, height: 800 },
      }),
    };
    const metrics = ordered.map((klass) => ({
      klass,
      metrics: computeLayoutMetrics(samples[klass], 0),
    }));
    for (const entry of metrics) expect(entry.metrics.responsiveClass).toBe(entry.klass);
    for (let i = 1; i < metrics.length; i += 1) {
      const prev = metrics[i - 1]!.metrics;
      const next = metrics[i]!.metrics;
      expect(next.gridColumns).toBeGreaterThanOrEqual(prev.gridColumns);
      expect(next.horizontalPadding).toBeGreaterThanOrEqual(prev.horizontalPadding);
      expect(next.gutter).toBeGreaterThanOrEqual(prev.gutter);
    }
    expect(metrics[0]!.metrics.maxContentWidth).toBeNull();
    expect(metrics[1]!.metrics.maxContentWidth).toBeNull();
    expect(metrics[2]!.metrics.maxContentWidth).toBe(1120);
    expect(metrics[3]!.metrics.maxContentWidth).toBe(1440);
  });

  test("wide 6-column override applies only at >=1536 in desktop-expanded", () => {
    const at = (width: number) =>
      computeLayoutMetrics(
        snapshot({ os: "macos", idiom: "mac", desktop: true, viewport: { width, height: 900 } }),
        0,
      );
    expect(at(1199).gridColumns).toBe(4);
    expect(at(1200).gridColumns).toBe(5);
    expect(at(1535).gridColumns).toBe(5);
    expect(at(1536).gridColumns).toBe(6);
    expect(at(3840).gridColumns).toBe(6);
  });
});

describe("platform detection and capability fallbacks (Android/iOS/macOS/Linux)", () => {
  test("capability matrix for mobile targets", () => {
    const cases: readonly {
      readonly label: string;
      readonly snap: PlatformSnapshot;
      readonly isMobile: boolean;
      readonly isDesktop: boolean;
      readonly hasNativeBack: boolean;
      readonly hasNativeTabBar: boolean;
      readonly hasWindowControls: boolean;
      readonly hasTrafficLights: boolean;
    }[] = [
      {
        label: "iOS phone with tab bar",
        snap: snapshot({ os: "ios", idiom: "phone", desktop: false, tabBarAvailable: true }),
        isMobile: true,
        isDesktop: false,
        hasNativeBack: false,
        hasNativeTabBar: true,
        hasWindowControls: false,
        hasTrafficLights: false,
      },
      {
        label: "iOS TV idiom without desktop still mobile",
        snap: snapshot({ os: "ios", idiom: "tv", desktop: false, tabBarAvailable: true }),
        isMobile: true,
        isDesktop: false,
        hasNativeBack: false,
        hasNativeTabBar: true,
        hasWindowControls: false,
        hasTrafficLights: false,
      },
      {
        label: "iOS phone forced desktop drops mobile",
        snap: snapshot({ os: "ios", idiom: "phone", desktop: true, tabBarAvailable: true }),
        isMobile: false,
        isDesktop: true,
        hasNativeBack: false,
        hasNativeTabBar: true,
        hasWindowControls: true,
        hasTrafficLights: false,
      },
      {
        label: "Android phone with tab bar",
        snap: snapshot({ os: "android", idiom: "phone", desktop: false, tabBarAvailable: true }),
        isMobile: true,
        isDesktop: false,
        hasNativeBack: true,
        hasNativeTabBar: true,
        hasWindowControls: false,
        hasTrafficLights: false,
      },
      {
        label: "Android tablet forced desktop",
        snap: snapshot({ os: "android", idiom: "pad", desktop: true, tabBarAvailable: true }),
        isMobile: false,
        isDesktop: true,
        hasNativeBack: true,
        hasNativeTabBar: true,
        hasWindowControls: true,
        hasTrafficLights: false,
      },
      {
        label: "Android without tab bar",
        snap: snapshot({ os: "android", idiom: "phone", desktop: false, tabBarAvailable: false }),
        isMobile: true,
        isDesktop: false,
        hasNativeBack: true,
        hasNativeTabBar: false,
        hasWindowControls: false,
        hasTrafficLights: false,
      },
    ];
    for (const entry of cases) {
      const caps = detectPlatformCapabilities(entry.snap);
      expect({ label: entry.label, ...caps }).toEqual({
        label: entry.label,
        isMobile: entry.isMobile,
        isDesktop: entry.isDesktop,
        isWeb: false,
        hasNativeBack: entry.hasNativeBack,
        hasNativeTabBar: entry.hasNativeTabBar,
        hasWindowControls: entry.hasWindowControls,
        hasTrafficLights: entry.hasTrafficLights,
      });
    }
  });

  test("capability matrix for desktop targets and explicit desktop:false fallback", () => {
    const macos = detectPlatformCapabilities(
      snapshot({ os: "macos", idiom: "mac", desktop: true }),
    );
    expect(macos).toEqual({
      isMobile: false,
      isDesktop: true,
      isWeb: false,
      hasNativeBack: false,
      hasNativeTabBar: false,
      hasWindowControls: true,
      hasTrafficLights: true,
    });

    const linux = detectPlatformCapabilities(
      snapshot({ os: "linux", idiom: "desktop", desktop: true }),
    );
    expect(linux).toEqual({
      isMobile: false,
      isDesktop: true,
      isWeb: false,
      hasNativeBack: false,
      hasNativeTabBar: false,
      hasWindowControls: true,
      hasTrafficLights: false,
    });

    // desktop:false never makes a desktop OS mobile, and OS still implies desktop chrome.
    for (const os of ["macos", "linux", "windows"] as const) {
      const caps = detectPlatformCapabilities(
        snapshot({ os, idiom: "desktop", desktop: false }),
      );
      expect(caps.isMobile).toBe(false);
      expect(caps.isDesktop).toBe(true);
      expect(caps.hasWindowControls).toBe(true);
      expect(caps.hasTrafficLights).toBe(os === "macos");
    }

    // Web with desktop:false is neither desktop nor mobile.
    const webNoDesktop = detectPlatformCapabilities(
      snapshot({ os: "web", idiom: "desktop", desktop: false }),
    );
    expect(webNoDesktop.isWeb).toBe(true);
    expect(webNoDesktop.isMobile).toBe(false);
    expect(webNoDesktop.isDesktop).toBe(false);
    expect(webNoDesktop.hasWindowControls).toBe(false);
    expect(webNoDesktop.hasTrafficLights).toBe(false);
  });

  test("native tab bar requires tabBarAvailable on iOS or Android only", () => {
    for (const os of ["macos", "windows", "linux", "web"] as const) {
      const caps = detectPlatformCapabilities(
        snapshot({ os, idiom: "desktop", desktop: true, tabBarAvailable: true }),
      );
      expect(caps.hasNativeTabBar).toBe(false);
    }
    for (const os of ["ios", "android"] as const) {
      expect(
        detectPlatformCapabilities(snapshot({ os, idiom: "phone", desktop: false, tabBarAvailable: true }))
          .hasNativeTabBar,
      ).toBe(true);
      expect(
        detectPlatformCapabilities(snapshot({ os, idiom: "phone", desktop: false, tabBarAvailable: false }))
          .hasNativeTabBar,
      ).toBe(false);
    }
  });

  test("native back is Android-only across every OS", () => {
    for (const os of ["ios", "macos", "windows", "linux", "web"] as const) {
      expect(
        detectPlatformCapabilities(snapshot({ os, idiom: "phone", desktop: false })).hasNativeBack,
      ).toBe(false);
    }
    expect(
      detectPlatformCapabilities(snapshot({ os: "android", idiom: "desktop", desktop: true }))
        .hasNativeBack,
    ).toBe(true);
  });

  test("macOS catalyst suppresses traffic lights but keeps window controls", () => {
    const caps = detectPlatformCapabilities(
      snapshot({ os: "macos", idiom: "mac", desktop: true, catalyst: true }),
    );
    expect(caps.isDesktop).toBe(true);
    expect(caps.isMobile).toBe(false);
    expect(caps.hasTrafficLights).toBe(false);
    expect(caps.hasWindowControls).toBe(true);
  });

  test("terminal idiom on Linux stays desktop and web stays non-mobile", () => {
    const terminal = detectPlatformCapabilities(
      snapshot({ os: "linux", idiom: "terminal", desktop: false }),
    );
    expect(terminal.isMobile).toBe(false);
    expect(terminal.isDesktop).toBe(true);
    expect(terminal.hasWindowControls).toBe(true);

    const webTerminal = detectPlatformCapabilities(
      snapshot({ os: "web", idiom: "terminal", desktop: false }),
    );
    expect(webTerminal.isWeb).toBe(true);
    expect(webTerminal.isDesktop).toBe(false);
    expect(webTerminal.isMobile).toBe(false);
  });

  test("global detection derives mobile/desktop capabilities per OS", () => {
    const scope = globalThis as Record<string, unknown>;

    scope.nsh = { platform: { os: "android", version: "35", idiom: "phone" } };
    let snap = getPlatformSnapshot();
    expect(snap.os).toBe("android");
    expect(snap.desktop).toBe(false);
    let caps = detectPlatformCapabilities(snap);
    expect(caps.isMobile).toBe(true);
    expect(caps.isDesktop).toBe(false);
    expect(caps.hasNativeBack).toBe(true);
    expect(caps.hasNativeTabBar).toBe(false);

    scope.__PREET_PLATFORM__ = { os: "ios", version: "18.2", idiom: "phone" };
    snap = getPlatformSnapshot();
    expect(snap.os).toBe("ios");
    expect(snap.desktop).toBe(false);
    expect(detectPlatformCapabilities(snap).isMobile).toBe(true);
    delete scope.__PREET_PLATFORM__;

    scope.nsh = { platform: { os: "macos", version: "15.1", idiom: "mac" } };
    snap = getPlatformSnapshot();
    expect(snap.os).toBe("macos");
    expect(snap.desktop).toBe(true);
    caps = detectPlatformCapabilities(snap);
    expect(caps.isDesktop).toBe(true);
    expect(caps.hasTrafficLights).toBe(true);
    expect(caps.hasWindowControls).toBe(true);

    scope.nsh = { platform: { os: "linux", version: "6.8", idiom: "desktop" } };
    snap = getPlatformSnapshot();
    expect(snap.os).toBe("linux");
    expect(snap.desktop).toBe(true);
    caps = detectPlatformCapabilities(snap);
    expect(caps.isDesktop).toBe(true);
    expect(caps.isMobile).toBe(false);
    expect(caps.isWeb).toBe(false);
    expect(caps.hasTrafficLights).toBe(false);
  });

  test("invalid global sources fall back to defaults instead of crashing", () => {
    const scope = globalThis as Record<string, unknown>;

    scope.nsh = { platform: { os: "Android", version: "35" } };
    let snap = getPlatformSnapshot();
    expect(snap.os).toBe("web");
    expect(snap.idiom).toBe("desktop");
    expect(snap.desktop).toBe(true);
    expect(detectPlatformCapabilities(snap).isWeb).toBe(true);

    scope.__PREET_PLATFORM__ = null;
    scope.nsh = { platform: { os: "android", idiom: "phone" } };
    snap = getPlatformSnapshot();
    expect(snap.os).toBe("web");

    delete scope.__PREET_PLATFORM__;
    scope.nsh = { platform: null };
    expect(getPlatformSnapshot().os).toBe("web");

    scope.nsh = {};
    expect(getPlatformSnapshot()).toEqual(DEFAULT_PLATFORM_SNAPSHOT);

    scope.nsh = { platform: { os: "ios", idiom: "watch", catalyst: "yes" } };
    snap = getPlatformSnapshot();
    expect(snap.idiom).toBe("phone");
    expect(snap.catalyst).toBe(false);
    expect(snap.desktop).toBe(false);
    expect(detectPlatformCapabilities(snap).isMobile).toBe(true);

    scope.nsh = { platform: { os: "linux", desktop: false } };
    snap = getPlatformSnapshot();
    expect(snap.desktop).toBe(false);
    expect(snap.idiom).toBe("desktop");
    expect(detectPlatformCapabilities(snap).isDesktop).toBe(true);
    expect(detectPlatformCapabilities(snap).isMobile).toBe(false);

    scope.nsh = { platform: { os: "android", version: 35 } };
    expect(getPlatformSnapshot().version).toBe("0");
  });

  test("provider returning null or undefined falls back to globals", () => {
    const scope = globalThis as Record<string, unknown>;
    scope.nsh = { platform: { os: "linux", idiom: "desktop" } };
    configurePlatformProvider(() => null as never);
    expect(getPlatformSnapshot().os).toBe("linux");
    configurePlatformProvider(() => undefined as never);
    expect(getPlatformSnapshot().os).toBe("linux");
  });
});

describe("parseOsVersion and mobile/desktop version edge cases", () => {
  test("trims whitespace and ignores extra version segments", () => {
    expect(parseOsVersion(" 14.5 ")).toEqual({ major: 14, minor: 5, build: 0 });
    expect(parseOsVersion("35.0.1.2")).toEqual({ major: 35, minor: 0, build: 1 });
  });

  test("partial garbage yields zero for the bad segment only", () => {
    expect(parseOsVersion("14.x")).toEqual({ major: 14, minor: 0, build: 0 });
    expect(parseOsVersion("1.2.x")).toEqual({ major: 1, minor: 2, build: 0 });
    expect(parseOsVersion("-1")).toEqual({ major: 0, minor: 0, build: 0 });
  });

  test("android and ios version strings never register as windows 11", () => {
    expect(isWindows11("android", "15.0.22000")).toBe(false);
    expect(isWindows11("ios", "18.2.22000")).toBe(false);
    expect(isWindows11("linux", "6.8.22000")).toBe(false);
    expect(isWindows11("macos", "15.1.22000")).toBe(false);
  });
});

describe("mobile/desktop chrome and keyboard fallbacks", () => {
  test("android desktop:false with desktop idiom still uses bottom tabs", () => {
    const snap = snapshot({
      os: "android",
      idiom: "desktop",
      desktop: false,
      viewport: { width: 390, height: 844 },
    });
    expect(resolveNavigationChrome(snap)).toBe("bottom-tabs");
    expect(shouldShowBottomTabs(snap)).toBe(true);
    expect(shouldShowDesktopSidebar(snap)).toBe(false);
  });

  test("macOS and Linux narrow windows stay on compact-bar", () => {
    for (const os of ["macos", "linux"] as const) {
      const snap = snapshot({
        os,
        idiom: "desktop",
        desktop: true,
        viewport: { width: 390, height: 844 },
      });
      expect(resolveNavigationChrome(snap)).toBe("compact-bar");
      expect(shouldShowBottomTabs(snap)).toBe(false);
      expect(shouldShowDesktopSidebar(snap)).toBe(false);
    }

    const macNoDesktop = snapshot({
      os: "macos",
      idiom: "mac",
      desktop: false,
      viewport: { width: 390, height: 844 },
    });
    expect(resolveNavigationChrome(macNoDesktop)).toBe("compact-bar");
  });

  test("iPad pad at 700 never gets bottom tabs even with tab bar available", () => {
    const snap = snapshot({
      os: "ios",
      idiom: "pad",
      desktop: false,
      viewport: { width: 700, height: 1000 },
      tabBarAvailable: true,
    });
    expect(resolveNavigationChrome(snap)).toBe("compact-bar");
    expect(shouldShowBottomTabs(snap)).toBe(false);
  });

  test("iOS catalyst desktop metrics use desktop padding and rail chrome", () => {
    const metrics = computeLayoutMetrics(
      snapshot({
        os: "ios",
        version: "17.0",
        idiom: "mac",
        desktop: true,
        catalyst: true,
        viewport: { width: 1000, height: 800 },
      }),
      28,
    );
    expect(metrics.responsiveClass).toBe("desktop-rail");
    expect(metrics.chrome).toBe("rail");
    expect(metrics.sidebarTopPadding).toBe(48);
    expect(metrics.topBarHeight).toBe(54);
  });

  test("shouldCollapseBottomChromeForKeyboard only collapses mobile chrome with finite positive height", () => {
    const iphone = snapshot({
      os: "ios",
      idiom: "phone",
      desktop: false,
      viewport: { width: 390, height: 844 },
      tabBarAvailable: true,
    });
    expect(shouldCollapseBottomChromeForKeyboard(iphone, 300)).toBe(true);
    expect(shouldCollapseBottomChromeForKeyboard(iphone, 0)).toBe(false);
    expect(shouldCollapseBottomChromeForKeyboard(iphone, -1)).toBe(false);
    expect(shouldCollapseBottomChromeForKeyboard(iphone, Number.NaN)).toBe(false);
    expect(shouldCollapseBottomChromeForKeyboard(iphone, Number.POSITIVE_INFINITY)).toBe(false);

    const mac = snapshot({
      os: "macos",
      idiom: "mac",
      desktop: true,
      viewport: { width: 1440, height: 900 },
    });
    expect(shouldCollapseBottomChromeForKeyboard(mac, 300)).toBe(false);

    const androidDesktop = snapshot({
      os: "android",
      idiom: "phone",
      desktop: true,
      viewport: { width: 390, height: 844 },
      tabBarAvailable: false,
    });
    // Compact-bar is still mobile chrome, so a phone-sized Android window collapses.
    expect(shouldCollapseBottomChromeForKeyboard(androidDesktop, 300)).toBe(true);
    expect(shouldCollapseBottomChromeForKeyboard(androidDesktop, 0)).toBe(false);
    expect(shouldCollapseBottomChromeForKeyboard(androidDesktop, 300, false)).toBe(true);

    const androidWide = snapshot({
      os: "android",
      idiom: "desktop",
      desktop: true,
      viewport: { width: 1440, height: 900 },
    });
    expect(shouldCollapseBottomChromeForKeyboard(androidWide, 300)).toBe(false);
  });
});
