/**
 * Responsive breakpoints, navigation chrome and layout metrics.
 * Reuses the shell helpers and v1 LayoutMode so viewport behavior stays consistent.
 */

import { computeSidebarMode, computeSidebarTopPadding, computeTopBarHeight } from "../shell/shell_helpers";
import type { LayoutMode } from "../v1_props";
import { detectPlatformCapabilities } from "./platform_provider";
import type { DeviceIdiom, PlatformSnapshot } from "./platform_types";

export const BREAKPOINTS = {
  phoneMaxWidth: 599,
  tabletMinWidth: 600,
  desktopRailMinWidth: 960,
  desktopExpandedMinWidth: 1200,
} as const;

/**
 * Cross-platform adaptive window size classes aligned with compact phones
 * (360dp), foldables (600dp), navigation rails (840dp), desktop (1280dp), and
 * ultrawide displays (1920dp+).
 */
export const WINDOW_SIZE_CLASSES = {
  compactPhoneMinWidth: 360,
  foldableMinWidth: 600,
  railMinWidth: 840,
  desktopMinWidth: 1280,
  ultrawideMinWidth: 1920,
} as const;

export type WindowSizeClass =
  | "compact-phone"
  | "foldable"
  | "rail"
  | "desktop"
  | "ultrawide";

export type ResponsiveClass =
  | "phone-compact"
  | "tablet-split"
  | "desktop-rail"
  | "desktop-expanded";

export type NavigationChrome = "bottom-tabs" | "compact-bar" | "rail" | "sidebar";

export interface LayoutMetrics {
  readonly responsiveClass: ResponsiveClass;
  readonly layoutMode: LayoutMode;
  readonly chrome: NavigationChrome;
  readonly sidebarTopPadding: number;
  readonly topBarHeight: number;
  readonly gridColumns: number;
  readonly horizontalPadding: number;
  readonly gutter: number;
  readonly maxContentWidth: number | null;
}

export interface AdaptiveLayoutMetrics extends LayoutMetrics {
  readonly windowSizeClass: WindowSizeClass;
  readonly isNarrowPhone: boolean;
  readonly isFoldable: boolean;
  readonly isUltrawide: boolean;
}

/**
 * Classifies a logical viewport width into the 5-tier adaptive window size
 * class. Non-finite or sub-600dp widths always map to `"compact-phone"`.
 */
export function classifyWindowSizeClass(width: number): WindowSizeClass {
  if (!Number.isFinite(width) || width < WINDOW_SIZE_CLASSES.foldableMinWidth) {
    return "compact-phone";
  }
  if (width < WINDOW_SIZE_CLASSES.railMinWidth) return "foldable";
  if (width < WINDOW_SIZE_CLASSES.desktopMinWidth) return "rail";
  if (width < WINDOW_SIZE_CLASSES.ultrawideMinWidth) return "desktop";
  return "ultrawide";
}

/** True when a valid viewport width is narrower than the 360dp compact floor. */
export function isSubCompactWidth(width: number): boolean {
  return (
    Number.isFinite(width) &&
    width > 0 &&
    width < WINDOW_SIZE_CLASSES.compactPhoneMinWidth
  );
}

export function classifyViewport(width: number, idiom: DeviceIdiom): ResponsiveClass {
  if (!Number.isFinite(width) || width < BREAKPOINTS.tabletMinWidth) return "phone-compact";
  if (idiom === "phone") return "phone-compact";
  if (width < BREAKPOINTS.desktopRailMinWidth) return "tablet-split";
  if (width < BREAKPOINTS.desktopExpandedMinWidth) return "desktop-rail";
  return "desktop-expanded";
}

export function mapToLayoutMode(width: number): LayoutMode {
  return computeSidebarMode(width);
}

export function resolveNavigationChrome(
  snapshot: PlatformSnapshot,
  tabBarAvailable?: boolean,
): NavigationChrome {
  const caps = detectPlatformCapabilities(snapshot);
  const responsiveClass = classifyViewport(snapshot.viewport.width, snapshot.idiom);
  switch (responsiveClass) {
    case "phone-compact": {
      const isAppleOrAndroid = snapshot.os === "ios" || snapshot.os === "android";
      return caps.isMobile || (tabBarAvailable === true && isAppleOrAndroid)
        ? "bottom-tabs"
        : "compact-bar";
    }
    case "tablet-split":
      return snapshot.idiom === "pad" && snapshot.viewport.width >= 768 ? "rail" : "compact-bar";
    case "desktop-rail":
      return "rail";
    case "desktop-expanded":
      return "sidebar";
  }
}

/** True when the shell should render mobile bottom tabs for this snapshot. */
export function shouldShowBottomTabs(
  snapshot: PlatformSnapshot,
  tabBarAvailable?: boolean,
): boolean {
  return resolveNavigationChrome(snapshot, tabBarAvailable) === "bottom-tabs";
}

/** True when the shell should render a desktop sidebar or rail for this snapshot. */
export function shouldShowDesktopSidebar(
  snapshot: PlatformSnapshot,
  tabBarAvailable?: boolean,
): boolean {
  const chrome = resolveNavigationChrome(snapshot, tabBarAvailable);
  return chrome === "sidebar" || chrome === "rail";
}

/** True for mobile-oriented navigation chrome (bottom tabs or compact bar). */
export function isMobileChrome(chrome: NavigationChrome): boolean {
  return chrome === "bottom-tabs" || chrome === "compact-bar";
}

/** True for desktop-oriented navigation chrome (sidebar or rail). */
export function isDesktopChrome(chrome: NavigationChrome): boolean {
  return chrome === "sidebar" || chrome === "rail";
}

/**
 * True when mobile navigation chrome is active and a soft keyboard is open, so
 * bottom chrome (BottomNavBar / FloatingDock) should collapse out of the way.
 */
export function shouldCollapseBottomChromeForKeyboard(
  snapshot: PlatformSnapshot,
  keyboardHeight: number,
  tabBarAvailable?: boolean,
): boolean {
  return (
    isMobileChrome(resolveNavigationChrome(snapshot, tabBarAvailable)) &&
    Number.isFinite(keyboardHeight) &&
    keyboardHeight > 0
  );
}

const GRID_COLUMNS: Record<ResponsiveClass, number> = {
  "phone-compact": 2,
  "tablet-split": 3,
  "desktop-rail": 4,
  "desktop-expanded": 5,
};

const HORIZONTAL_PADDING: Record<ResponsiveClass, number> = {
  "phone-compact": 16,
  "tablet-split": 24,
  "desktop-rail": 28,
  "desktop-expanded": 32,
};

const GUTTER: Record<ResponsiveClass, number> = {
  "phone-compact": 12,
  "tablet-split": 16,
  "desktop-rail": 16,
  "desktop-expanded": 20,
};

const MAX_CONTENT_WIDTH: Record<ResponsiveClass, number | null> = {
  "phone-compact": null,
  "tablet-split": null,
  "desktop-rail": 1120,
  "desktop-expanded": 1440,
};

const WIDE_EXPANDED_MIN_WIDTH = 1536;
const ULTRAWIDE_MAX_CONTENT_WIDTH = 1680;

export function computeLayoutMetrics(
  snapshot: PlatformSnapshot,
  titleBarHeight: number,
  tabBarAvailable?: boolean,
): LayoutMetrics {
  const caps = detectPlatformCapabilities(snapshot);
  const responsiveClass = classifyViewport(snapshot.viewport.width, snapshot.idiom);
  const gridColumns =
    responsiveClass === "desktop-expanded" && snapshot.viewport.width >= WIDE_EXPANDED_MIN_WIDTH
      ? 6
      : GRID_COLUMNS[responsiveClass];
  return {
    responsiveClass,
    layoutMode: mapToLayoutMode(snapshot.viewport.width),
    chrome: resolveNavigationChrome(snapshot, tabBarAvailable),
    sidebarTopPadding: computeSidebarTopPadding(caps.isDesktop, titleBarHeight),
    topBarHeight: computeTopBarHeight(caps.isDesktop, titleBarHeight),
    gridColumns,
    horizontalPadding: HORIZONTAL_PADDING[responsiveClass],
    gutter: GUTTER[responsiveClass],
    maxContentWidth: MAX_CONTENT_WIDTH[responsiveClass],
  };
}

/**
 * Computes layout metrics enriched with the 5-tier adaptive window size class.
 * On ultrawide displays (>= 1920dp), content caps at 1680dp and expands the
 * grid to 7 columns without changing the legacy `computeLayoutMetrics` output.
 */
export function computeAdaptiveLayoutMetrics(
  snapshot: PlatformSnapshot,
  titleBarHeight: number,
  tabBarAvailable?: boolean,
): AdaptiveLayoutMetrics {
  const base = computeLayoutMetrics(snapshot, titleBarHeight, tabBarAvailable);
  const width = snapshot.viewport.width;
  const windowSizeClass = classifyWindowSizeClass(width);
  const isUltrawide = windowSizeClass === "ultrawide";
  const isFoldable = windowSizeClass === "foldable";
  const isNarrowPhone = isSubCompactWidth(width);
  return {
    ...base,
    windowSizeClass,
    isNarrowPhone,
    isFoldable,
    isUltrawide,
    gridColumns:
      isUltrawide && base.responsiveClass === "desktop-expanded" ? 7 : base.gridColumns,
    maxContentWidth:
      isUltrawide && base.responsiveClass === "desktop-expanded"
        ? ULTRAWIDE_MAX_CONTENT_WIDTH
        : base.maxContentWidth,
  };
}
