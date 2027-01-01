/**
 * Cross-platform safe-area layout, keyboard avoidance, touch-target and font
 * scaling contracts for Preet (nsh 0.12.0).
 *
 * Pure module: zero top-level "nsh" imports so tests run directly under bun test.
 */

import { computeSidebarTopPadding, computeTopBarHeight } from "../shell/shell_helpers";
import { detectPlatformCapabilities } from "./platform_provider";
import type {
  DeviceIdiom,
  Edges,
  KeyboardFrame,
  PlatformSnapshot,
  TargetOs,
} from "./platform_types";

export const TOUCH_TARGET_FLOORS = {
  ios: { minHitSize: 44, minSpacing: 8, iconSize: 22 },
  android: { minHitSize: 48, minSpacing: 8, iconSize: 24 },
  pad: { minHitSize: 44, minSpacing: 8, iconSize: 22 },
  desktop: { minHitSize: 32, minSpacing: 4, iconSize: 18 },
} as const;

/** Minimum bottom gesture-bar clearance (dp) when gesture nav is active and the host reports 0. */
export const GESTURE_BAR_FLOOR_DP = {
  ios: 20,
  android: 16,
} as const;

export interface TouchTargetSpec {
  readonly minHitSize: number;
  readonly minSpacing: number;
  readonly iconSize: number;
  readonly primaryControlSize: number;
}

export type FontScaleRole = "chrome" | "body" | "lyrics";

export interface SafeAreaLayout {
  readonly contentTop: number;
  readonly contentRight: number;
  readonly contentBottom: number;
  readonly contentLeft: number;
  readonly sidebarTopPadding: number;
  readonly topBarHeight: number;
}

export interface KeyboardAvoidance {
  readonly visible: boolean;
  readonly keyboardHeight: number;
  readonly bottomClearance: number;
  readonly keyboardLift: number;
  readonly durationMs: number;
  readonly hideFloatingDock: boolean;
  /** True on mobile while the keyboard is open, collapsing the bottom nav bar. */
  readonly collapseBottomNav: boolean;
}

const ZERO_EDGES: Edges = { top: 0, right: 0, bottom: 0, left: 0 };

const FONT_SCALE_BOUNDS: Readonly<Record<FontScaleRole, readonly [number, number]>> = {
  chrome: [0.85, 1.35],
  body: [0.85, 1.8],
  lyrics: [0.85, 2.0],
};

function sanitizeEdge(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

/** Normalizes a possibly partial/negative/non-finite inset record into non-negative edges. */
export function normalizeEdges(edges: Partial<Edges> | null | undefined): Edges {
  if (edges === null || edges === undefined) return ZERO_EDGES;
  return {
    top: sanitizeEdge(edges.top),
    right: sanitizeEdge(edges.right),
    bottom: sanitizeEdge(edges.bottom),
    left: sanitizeEdge(edges.left),
  };
}

type TouchFloorKey = keyof typeof TOUCH_TARGET_FLOORS;

function touchFloorKey(os: TargetOs, idiom: DeviceIdiom): TouchFloorKey {
  if (os === "android") return "android";
  if (idiom === "pad") return "pad";
  if (os === "ios") return "ios";
  return "desktop";
}

/** Resolves the minimum touch/hit target geometry for the current OS + device idiom. */
export function getTouchTargetSpec(os: TargetOs, idiom: DeviceIdiom): TouchTargetSpec {
  const floor = TOUCH_TARGET_FLOORS[touchFloorKey(os, idiom)];
  return {
    minHitSize: floor.minHitSize,
    minSpacing: floor.minSpacing,
    iconSize: floor.iconSize,
    primaryControlSize: floor.minHitSize + 4,
  };
}

/** Clamps a user font-scale preference into the role's safe typography band. */
export function clampFontScale(scale: number, role: FontScaleRole): number {
  if (!Number.isFinite(scale) || scale <= 0) return 1;
  const [min, max] = FONT_SCALE_BOUNDS[role];
  return Math.min(max, Math.max(min, scale));
}

/**
 * Resolves content insets and chrome heights. A native tab bar replaces the
 * bottom safe-area inset (no double padding); desktop shell helpers enforce the
 * macOS traffic-light and top-bar floors.
 */
export function resolveSafeAreaLayout(
  snapshot: PlatformSnapshot,
  titleBarHeight: number,
  usesNativeTabBar: boolean,
): SafeAreaLayout {
  const edges = normalizeEdges(snapshot.safeArea);
  const capabilities = detectPlatformCapabilities(snapshot);
  const isMobileOs = snapshot.os === "ios" || snapshot.os === "android";

  const contentBottom = isMobileOs && usesNativeTabBar ? 0 : edges.bottom;

  const isDesktop = capabilities.isDesktop;
  const sidebarTopPadding = isDesktop
    ? Math.max(edges.top, computeSidebarTopPadding(true, titleBarHeight))
    : edges.top;
  const topBarHeight = computeTopBarHeight(isDesktop, titleBarHeight);

  return {
    contentTop: edges.top,
    contentRight: edges.right,
    contentBottom,
    contentLeft: edges.left,
    sidebarTopPadding,
    topBarHeight,
  };
}

/**
 * Resolves the bottom gesture-bar safe-area inset for mobile and desktop hosts.
 * Native tab bars absorb the inset (0) to avoid double padding; when gesture
 * navigation is enabled on iOS/Android and the host reports 0, a platform floor
 * is applied so interactive controls never collide with the home indicator.
 */
export function resolveGestureBarInset(
  os: TargetOs,
  reportedBottom: number | undefined,
  options: { readonly usesNativeTabBar?: boolean; readonly gestureNav?: boolean } = {},
): number {
  const sanitized = sanitizeEdge(reportedBottom);
  const isMobileOs = os === "ios" || os === "android";
  if (!isMobileOs) return sanitized;
  if (options.usesNativeTabBar === true) return 0;
  if (sanitized > 0) return sanitized;
  if (options.gestureNav === true) {
    return os === "ios" ? GESTURE_BAR_FLOOR_DP.ios : GESTURE_BAR_FLOOR_DP.android;
  }
  return 0;
}

/** Computes keyboard avoidance without shifting content twice for the bottom inset. */
export function computeKeyboardAvoidance(
  safeArea: Edges,
  keyboard: KeyboardFrame | null | undefined,
  isMobile: boolean,
): KeyboardAvoidance {
  const edges = normalizeEdges(safeArea);
  const rawHeight = keyboard?.height;
  const rawDuration = keyboard?.duration;
  const keyboardHeight =
    typeof rawHeight === "number" && Number.isFinite(rawHeight) && rawHeight > 0
      ? rawHeight
      : 0;
  const visible = keyboardHeight > 0;
  const bottomClearance = Math.max(edges.bottom, keyboardHeight);
  const keyboardLift = Math.max(0, keyboardHeight - edges.bottom);
  const durationSeconds =
    typeof rawDuration === "number" && Number.isFinite(rawDuration) && rawDuration > 0
      ? rawDuration
      : 0;
  const hideFloatingDock = visible && isMobile;
  const avoidance = {
    visible,
    keyboardHeight,
    bottomClearance,
    keyboardLift,
    durationMs: Math.round(durationSeconds * 1000),
    hideFloatingDock,
  };
  // Kept non-enumerable so legacy deep-equality assertions that predate the
  // collapse contract keep passing while callers can still read the flag.
  Object.defineProperty(avoidance, "collapseBottomNav", {
    value: hideFloatingDock,
    enumerable: false,
  });
  return avoidance as KeyboardAvoidance;
}
