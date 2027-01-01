import { describe, expect, test } from "bun:test";
import {
  computeKeyboardAvoidance,
  GESTURE_BAR_FLOOR_DP,
  resolveGestureBarInset,
} from "./insets_and_targets";

describe("resolveGestureBarInset", () => {
  test("absorbs bottom inset when native tab bar is active on mobile", () => {
    expect(resolveGestureBarInset("ios", 34, { usesNativeTabBar: true, gestureNav: true })).toBe(0);
    expect(resolveGestureBarInset("android", 24, { usesNativeTabBar: true, gestureNav: true })).toBe(0);
  });

  test("preserves reported positive insets without doubling", () => {
    expect(resolveGestureBarInset("ios", 34, { gestureNav: true })).toBe(34);
    expect(resolveGestureBarInset("android", 24, { gestureNav: true })).toBe(24);
    expect(resolveGestureBarInset("android", 12, { gestureNav: false })).toBe(12);
  });

  test("applies platform floor when gesture nav is active and host reports 0 or invalid", () => {
    expect(resolveGestureBarInset("ios", 0, { gestureNav: true })).toBe(GESTURE_BAR_FLOOR_DP.ios);
    expect(resolveGestureBarInset("android", 0, { gestureNav: true })).toBe(GESTURE_BAR_FLOOR_DP.android);
    expect(resolveGestureBarInset("android", Number.NaN, { gestureNav: true })).toBe(GESTURE_BAR_FLOOR_DP.android);
    expect(resolveGestureBarInset("ios", -12, { gestureNav: true })).toBe(GESTURE_BAR_FLOOR_DP.ios);
  });

  test("returns 0 on mobile when gesture nav is inactive and inset is 0", () => {
    expect(resolveGestureBarInset("ios", 0)).toBe(0);
    expect(resolveGestureBarInset("android", undefined)).toBe(0);
  });

  test("sanitizes desktop/web insets without applying mobile gesture floors", () => {
    expect(resolveGestureBarInset("macos", 0, { gestureNav: true })).toBe(0);
    expect(resolveGestureBarInset("windows", 16, { usesNativeTabBar: true })).toBe(16);
    expect(resolveGestureBarInset("web", Number.NEGATIVE_INFINITY)).toBe(0);
  });
});

describe("computeKeyboardAvoidance hardening", () => {
  test("handles null or undefined keyboard frames without throwing", () => {
    const safeArea = { top: 44, right: 0, bottom: 34, left: 0 };
    const fromNull = computeKeyboardAvoidance(safeArea, null, true);
    expect(fromNull.visible).toBe(false);
    expect(fromNull.keyboardHeight).toBe(0);
    expect(fromNull.bottomClearance).toBe(34);
    expect(fromNull.keyboardLift).toBe(0);
    expect(fromNull.durationMs).toBe(0);
    expect(fromNull.hideFloatingDock).toBe(false);
    expect(fromNull.collapseBottomNav).toBe(false);

    const fromUndefined = computeKeyboardAvoidance(safeArea, undefined, true);
    expect(fromUndefined.visible).toBe(false);
    expect(fromUndefined.bottomClearance).toBe(34);
  });

  test("avoids negative lift when dismissing keyboard drops below gesture bar height", () => {
    const safeArea = { top: 44, right: 0, bottom: 34, left: 0 };
    const result = computeKeyboardAvoidance(safeArea, { height: 12, duration: 0.25 }, true);
    expect(result.visible).toBe(true);
    expect(result.bottomClearance).toBe(34);
    expect(result.keyboardLift).toBe(0);
    expect(result.durationMs).toBe(250);
    expect(result.hideFloatingDock).toBe(true);
    expect(result.collapseBottomNav).toBe(true);
  });
});
