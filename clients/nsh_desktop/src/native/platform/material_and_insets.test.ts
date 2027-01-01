import { describe, expect, test } from "bun:test";
import type { GlassLayer } from "../../themes";
import type { DynamicBackgroundMode } from "../materials/dynamic_background_model";
import { buildResolvedTheme, glassProps } from "../materials/glass_policy";
import {
  resolveGlassLayerProps,
  resolveMaterialPolicy,
  resolveOsMaterialProfile,
  type MaterialPolicyInput,
} from "./material_policy";
import {
  TOUCH_TARGET_FLOORS,
  clampFontScale,
  computeKeyboardAvoidance,
  getTouchTargetSpec,
  normalizeEdges,
  resolveSafeAreaLayout,
} from "./insets_and_targets";
import {
  shouldCollapseBottomChromeForKeyboard,
  shouldShowBottomTabs,
} from "./breakpoints";
import { DEFAULT_PLATFORM_SNAPSHOT } from "./platform_provider";
import type { DeviceIdiom, Edges, PlatformSnapshot, TargetOs } from "./platform_types";

const ALL_OSES: readonly TargetOs[] = [
  "ios",
  "android",
  "macos",
  "windows",
  "linux",
  "web",
];

const BASE_INPUT: MaterialPolicyInput = {
  os: "macos",
  version: "26.0",
  frostedGlassEnabled: true,
  reducedMotion: false,
  reducedTransparency: false,
  opaqueFallback: false,
  themeAllowsFrost: true,
  requestedBgMode: "shader",
};

function policy(overrides: Partial<MaterialPolicyInput> = {}) {
  return resolveMaterialPolicy({ ...BASE_INPUT, ...overrides });
}

const TEST_THEME = buildResolvedTheme("studio", "dark", null, false, false);
const TEST_LAYER: GlassLayer = "Dock";

function snapshot(overrides: Partial<PlatformSnapshot> = {}): PlatformSnapshot {
  return { ...DEFAULT_PLATFORM_SNAPSHOT, ...overrides };
}

describe("resolveOsMaterialProfile", () => {
  test("macOS: Liquid Glass at 26+, frosted below", () => {
    expect(resolveOsMaterialProfile("macos", "26.0")).toEqual({
      nativeLiquidGlass: true,
      maxGlassTier: "liquid",
      backdropBlur: true,
      iosBackdrop: false,
      windowsBackdrop: false,
      defaultBgMode: "shader",
    });
    expect(resolveOsMaterialProfile("macos", "25.4")).toEqual({
      nativeLiquidGlass: false,
      maxGlassTier: "frosted",
      backdropBlur: true,
      iosBackdrop: false,
      windowsBackdrop: false,
      defaultBgMode: "shader",
    });
  });

  test("iOS: Liquid Glass at 26+, frosted below, iOS backdrop on both", () => {
    const modern = resolveOsMaterialProfile("ios", "26.0");
    expect(modern.nativeLiquidGlass).toBe(true);
    expect(modern.maxGlassTier).toBe("liquid");
    expect(modern.iosBackdrop).toBe(true);
    expect(modern.windowsBackdrop).toBe(false);
    expect(modern.defaultBgMode).toBe("shader");

    const legacy = resolveOsMaterialProfile("ios", "25.9");
    expect(legacy.nativeLiquidGlass).toBe(false);
    expect(legacy.maxGlassTier).toBe("frosted");
    expect(legacy.backdropBlur).toBe(true);
    expect(legacy.iosBackdrop).toBe(true);
    expect(legacy.defaultBgMode).toBe("shader");
  });

  test("Android: Liquid Glass at 33+, subtle/gradient below", () => {
    for (const version of ["28", "30", "32", "32.1"]) {
      const profile = resolveOsMaterialProfile("android", version);
      expect(profile).toEqual({
        nativeLiquidGlass: false,
        maxGlassTier: "subtle",
        backdropBlur: false,
        iosBackdrop: false,
        windowsBackdrop: false,
        defaultBgMode: "gradient",
      });
    }
    for (const version of ["33", "34.0", "35.1.2"]) {
      expect(resolveOsMaterialProfile("android", version)).toEqual({
        nativeLiquidGlass: true,
        maxGlassTier: "liquid",
        backdropBlur: true,
        iosBackdrop: false,
        windowsBackdrop: false,
        defaultBgMode: "shader",
      });
    }
  });

  test("Windows: 11 gets DWM frosted backdrop, 10 stays subtle", () => {
    expect(resolveOsMaterialProfile("windows", "10.0.22631")).toEqual({
      nativeLiquidGlass: false,
      maxGlassTier: "frosted",
      backdropBlur: true,
      iosBackdrop: false,
      windowsBackdrop: true,
      defaultBgMode: "shader",
    });
    expect(resolveOsMaterialProfile("windows", "11.0.26100")).toEqual({
      nativeLiquidGlass: false,
      maxGlassTier: "frosted",
      backdropBlur: true,
      iosBackdrop: false,
      windowsBackdrop: true,
      defaultBgMode: "shader",
    });
    expect(resolveOsMaterialProfile("windows", "10.0.19045")).toEqual({
      nativeLiquidGlass: false,
      maxGlassTier: "subtle",
      backdropBlur: false,
      iosBackdrop: false,
      windowsBackdrop: false,
      defaultBgMode: "gradient",
    });
  });

  test("Linux and Web profiles", () => {
    expect(resolveOsMaterialProfile("linux", "6.8")).toEqual({
      nativeLiquidGlass: false,
      maxGlassTier: "subtle",
      backdropBlur: false,
      iosBackdrop: false,
      windowsBackdrop: false,
      defaultBgMode: "gradient",
    });
    expect(resolveOsMaterialProfile("web", "0")).toEqual({
      nativeLiquidGlass: false,
      maxGlassTier: "frosted",
      backdropBlur: true,
      iosBackdrop: false,
      windowsBackdrop: false,
      defaultBgMode: "gradient",
    });
  });

  test("never declares native Liquid Glass outside macOS 26+, iOS 26+, Android 33+", () => {
    for (const os of ALL_OSES) {
      const profile = resolveOsMaterialProfile(os, "99.0");
      const expected = os === "macos" || os === "ios" || os === "android";
      expect(profile.nativeLiquidGlass).toBe(expected);
    }
  });

  test("malformed versions fall back to the legacy floor", () => {
    expect(resolveOsMaterialProfile("macos", "invalid").maxGlassTier).toBe("frosted");
    expect(resolveOsMaterialProfile("android", "").maxGlassTier).toBe("subtle");
    expect(resolveOsMaterialProfile("windows", "bad").backdropBlur).toBe(false);
  });
});

describe("resolveMaterialPolicy", () => {
  test("macOS 26 with every preference enabled resolves to native Liquid Glass shader", () => {
    expect(policy()).toEqual({
      glassTier: "liquid",
      nativeLiquidGlass: true,
      allowBackdropBlur: true,
      dynamicBgMode: "shader",
      animateBackground: true,
    });
  });

  test("isListItem forces a flat matte solid policy", () => {
    expect(policy({ isListItem: true })).toEqual({
      glassTier: "matte",
      nativeLiquidGlass: false,
      allowBackdropBlur: false,
      dynamicBgMode: "solid",
      animateBackground: false,
    });
  });

  test("theme disallowing frost, opaque fallback and reduced transparency all force matte", () => {
    for (const overrides of [
      { themeAllowsFrost: false },
      { opaqueFallback: true },
      { reducedTransparency: true },
    ] satisfies Partial<MaterialPolicyInput>[]) {
      expect(policy(overrides)).toEqual({
        glassTier: "matte",
        nativeLiquidGlass: false,
        allowBackdropBlur: false,
        dynamicBgMode: "solid",
        animateBackground: false,
      });
    }
  });

  test("frosted glass disabled yields matte with no blur but keeps dynamic background", () => {
    const result = policy({ frostedGlassEnabled: false });
    expect(result.glassTier).toBe("matte");
    expect(result.nativeLiquidGlass).toBe(false);
    expect(result.allowBackdropBlur).toBe(false);
    expect(result.dynamicBgMode).toBe("shader");
    expect(result.animateBackground).toBe(true);
  });

  test("frosted glass disabled plus reduced motion caps shader to gradient and stops motion", () => {
    expect(policy({ frostedGlassEnabled: false, reducedMotion: true })).toEqual({
      glassTier: "matte",
      nativeLiquidGlass: false,
      allowBackdropBlur: false,
      dynamicBgMode: "gradient",
      animateBackground: false,
    });
  });

  test("reduced motion disables native Liquid Glass and caps shader to gradient", () => {
    const result = policy({ reducedMotion: true });
    expect(result.glassTier).toBe("frosted");
    expect(result.nativeLiquidGlass).toBe(false);
    expect(result.allowBackdropBlur).toBe(true);
    expect(result.dynamicBgMode).toBe("gradient");
    expect(result.animateBackground).toBe(false);
  });

  test("reduced motion does not upgrade a solid background", () => {
    expect(policy({ reducedMotion: true, requestedBgMode: "solid" }).dynamicBgMode).toBe(
      "solid",
    );
    expect(policy({ reducedMotion: true, requestedBgMode: "gradient" }).dynamicBgMode).toBe(
      "gradient",
    );
  });

  test("legacy Android 32 caps tier, blur and background to its profile", () => {
    expect(policy({ os: "android", version: "32" })).toEqual({
      glassTier: "subtle",
      nativeLiquidGlass: false,
      allowBackdropBlur: false,
      dynamicBgMode: "gradient",
      animateBackground: true,
    });
  });

  test("Android 33 keeps native Liquid Glass", () => {
    expect(policy({ os: "android", version: "33" })).toEqual({
      glassTier: "liquid",
      nativeLiquidGlass: true,
      allowBackdropBlur: true,
      dynamicBgMode: "shader",
      animateBackground: true,
    });
  });

  test("Windows 11 frosted backdrop, Windows 10 subtle/gradient", () => {
    expect(policy({ os: "windows", version: "10.0.22631" })).toEqual({
      glassTier: "frosted",
      nativeLiquidGlass: false,
      allowBackdropBlur: true,
      dynamicBgMode: "shader",
      animateBackground: true,
    });
    expect(policy({ os: "windows", version: "10.0.19045" })).toEqual({
      glassTier: "subtle",
      nativeLiquidGlass: false,
      allowBackdropBlur: false,
      dynamicBgMode: "gradient",
      animateBackground: true,
    });
  });

  test("Linux stays subtle with no blur and gradient background", () => {
    expect(policy({ os: "linux", version: "6.8" })).toEqual({
      glassTier: "subtle",
      nativeLiquidGlass: false,
      allowBackdropBlur: false,
      dynamicBgMode: "gradient",
      animateBackground: true,
    });
  });

  test("Web caps to frosted with blur and never upgrades shader past gradient", () => {
    expect(policy({ os: "web", version: "0" })).toEqual({
      glassTier: "frosted",
      nativeLiquidGlass: false,
      allowBackdropBlur: true,
      dynamicBgMode: "gradient",
      animateBackground: true,
    });
  });

  test("never upgrades a solid/gradient request", () => {
    expect(policy({ requestedBgMode: "solid" }).dynamicBgMode).toBe("solid");
    expect(policy({ requestedBgMode: "gradient" }).dynamicBgMode).toBe("gradient");
  });

  test("iOS 25 stays frosted with no liquid glass; iOS 26 is liquid", () => {
    expect(policy({ os: "ios", version: "25.9" })).toEqual({
      glassTier: "frosted",
      nativeLiquidGlass: false,
      allowBackdropBlur: true,
      dynamicBgMode: "shader",
      animateBackground: true,
    });
    expect(policy({ os: "ios", version: "26.0" }).nativeLiquidGlass).toBe(true);
  });
});

describe("resolveGlassLayerProps", () => {
  const mac26: { readonly os: TargetOs; readonly version: string } = {
    os: "macos",
    version: "26.0",
  };
  const ios26: { readonly os: TargetOs; readonly version: string } = {
    os: "ios",
    version: "26.0",
  };
  const win11: { readonly os: TargetOs; readonly version: string } = {
    os: "windows",
    version: "10.0.22631",
  };

  test("native Liquid Glass on macOS keeps glassEffect and strips iOS/Windows backdrops", () => {
    const p = policy();
    const result = resolveGlassLayerProps(TEST_THEME, TEST_LAYER, 20, p, undefined, mac26);
    expect(result.style.glassEffect).toBe("clear");
    expect(result.style.glassTintColor).toBeDefined();
    expect(result.style.backdropFilter).toBeDefined();
    expect(result.ios).toBeUndefined();
    expect(result.windows).toBeUndefined();
    expect(result.style.borderRadius).toBe(20);
  });

  test("iOS keeps its native backdrop material and strips Windows", () => {
    const p = policy({ os: "ios", version: "26.0" });
    const result = resolveGlassLayerProps(TEST_THEME, TEST_LAYER, 20, p, undefined, ios26);
    expect(result.ios?.backdropMaterial).toBe("regular");
    expect(result.windows).toBeUndefined();
    expect(result.style.glassEffect).toBe("clear");
  });

  test("Windows 11 keeps the DWM backdrop and strips iOS", () => {
    const p = policy({ os: "windows", version: "10.0.22631" });
    const result = resolveGlassLayerProps(TEST_THEME, TEST_LAYER, 20, p, undefined, win11);
    expect(result.windows).toEqual({ backdrop: { material: "blur" } });
    expect(result.ios).toBeUndefined();
    expect(result.style.backdropFilter).toBeDefined();
  });

  test("no backdrop blur strips backdropFilter, glassEffect, glassTintColor, ios and windows", () => {
    const p = policy({ os: "web", version: "0", frostedGlassEnabled: false });
    const result = resolveGlassLayerProps(TEST_THEME, TEST_LAYER, 20, p, undefined, {
      os: "web",
      version: "0",
    });
    expect("backdropFilter" in result.style).toBe(false);
    expect("glassEffect" in result.style).toBe(false);
    expect("glassTintColor" in result.style).toBe(false);
    expect(result.ios).toBeUndefined();
    expect(result.windows).toBeUndefined();
    expect(result.style.borderRadius).toBe(20);
  });

  test("matte policy strips native glass even when glassProps ran against macOS 26", () => {
    const p = policy({ isListItem: true });
    const result = resolveGlassLayerProps(TEST_THEME, TEST_LAYER, 20, p, undefined, mac26);
    expect("backdropFilter" in result.style).toBe(false);
    expect("glassEffect" in result.style).toBe(false);
    expect("glassTintColor" in result.style).toBe(false);
    expect(result.ios).toBeUndefined();
    expect(result.windows).toBeUndefined();
  });

  test("reduced motion keeps frosted blur but strips native Liquid Glass keys", () => {
    const p = policy({ reducedMotion: true });
    expect(p.allowBackdropBlur).toBe(true);
    expect(p.nativeLiquidGlass).toBe(false);
    const result = resolveGlassLayerProps(TEST_THEME, TEST_LAYER, 20, p, undefined, mac26);
    expect(result.style.backdropFilter).toBeDefined();
    expect("glassEffect" in result.style).toBe(false);
    expect("glassTintColor" in result.style).toBe(false);
    expect(result.ios).toBeUndefined();
    expect(result.windows).toBeUndefined();
  });

  test("matches raw glassProps style keys when native Liquid Glass is allowed, and keeps extra props", () => {
    const p = policy();
    const extra = { opacity: 1 };
    const raw = glassProps(TEST_THEME, TEST_LAYER, 16, extra, mac26);
    const result = resolveGlassLayerProps(TEST_THEME, TEST_LAYER, 16, p, extra, mac26);
    expect(result.style).toEqual(raw.style);
    expect(result.style.opacity).toBe(1);
  });

  test("iOS 25 keeps iOS backdrop without native glass keys", () => {
    const p = policy({ os: "ios", version: "25.9" });
    const result = resolveGlassLayerProps(TEST_THEME, TEST_LAYER, 20, p, undefined, {
      os: "ios",
      version: "25.9",
    });
    expect(result.ios?.backdropMaterial).toBe("regular");
    expect(result.windows).toBeUndefined();
    expect(result.style.backdropFilter).toBeDefined();
    expect("glassEffect" in result.style).toBe(false);
  });

  test("without a platform argument, backdrop material keys are left as glassProps produced them", () => {
    const p = policy({ os: "macos", version: "26.0" });
    const result = resolveGlassLayerProps(TEST_THEME, TEST_LAYER, 20, p);
    expect(result.style.backdropFilter).toBeDefined();
    expect(result.ios).toBeDefined();
    expect(result.windows).toBeDefined();
  });
});

describe("normalizeEdges", () => {
  test("returns zero edges for null/undefined/nullish parts", () => {
    expect(normalizeEdges(null)).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
    expect(normalizeEdges(undefined)).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
    expect(normalizeEdges({})).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
  });

  test("sanitizes negatives, NaN and infinities to zero while preserving valid edges", () => {
    expect(
      normalizeEdges({
        top: 59,
        right: -4,
        bottom: Number.NaN,
        left: Number.POSITIVE_INFINITY,
      }),
    ).toEqual({ top: 59, right: 0, bottom: 0, left: 0 });
    expect(
      normalizeEdges({ top: Number.NEGATIVE_INFINITY, right: 8, bottom: 34 }),
    ).toEqual({ top: 0, right: 8, bottom: 34, left: 0 });
  });
});

describe("TOUCH_TARGET_FLOORS and getTouchTargetSpec", () => {
  test("floors expose the platform constants", () => {
    expect(TOUCH_TARGET_FLOORS.ios.minHitSize).toBe(44);
    expect(TOUCH_TARGET_FLOORS.android.minHitSize).toBe(48);
    expect(TOUCH_TARGET_FLOORS.pad.minHitSize).toBe(44);
    expect(TOUCH_TARGET_FLOORS.desktop.minHitSize).toBe(32);
  });

  test("iOS phone and pad use 44pt", () => {
    expect(getTouchTargetSpec("ios", "phone").minHitSize).toBe(44);
    expect(getTouchTargetSpec("ios", "pad").minHitSize).toBe(44);
    expect(getTouchTargetSpec("ios", "pad").minSpacing).toBe(8);
    expect(getTouchTargetSpec("ios", "phone").iconSize).toBe(22);
  });

  test("Android phone and pad use 48dp", () => {
    expect(getTouchTargetSpec("android", "phone").minHitSize).toBe(48);
    expect(getTouchTargetSpec("android", "pad").minHitSize).toBe(48);
    expect(getTouchTargetSpec("android", "phone").iconSize).toBe(24);
  });

  test("desktop idioms use 32px hit targets with 36px primary controls", () => {
    for (const os of ["macos", "windows", "linux", "web"] as const) {
      for (const idiom of ["desktop", "mac", "terminal"] as const) {
        const spec = getTouchTargetSpec(os, idiom);
        expect(spec.minHitSize).toBe(32);
        expect(spec.minSpacing).toBe(4);
        expect(spec.iconSize).toBe(18);
        expect(spec.primaryControlSize).toBe(36);
      }
    }
  });

  test("primary controls are larger than the base hit target on touch platforms", () => {
    expect(getTouchTargetSpec("ios", "phone").primaryControlSize).toBeGreaterThan(44);
    expect(getTouchTargetSpec("android", "phone").primaryControlSize).toBeGreaterThan(48);
  });
});

describe("clampFontScale", () => {
  test("invalid or non-positive scales fall back to 1", () => {
    for (const role of ["chrome", "body", "lyrics"] as const) {
      expect(clampFontScale(Number.NaN, role)).toBe(1);
      expect(clampFontScale(Number.POSITIVE_INFINITY, role)).toBe(1);
      expect(clampFontScale(0, role)).toBe(1);
      expect(clampFontScale(-2, role)).toBe(1);
    }
  });

  test("clamps to role-specific bands", () => {
    expect(clampFontScale(0.1, "chrome")).toBe(0.85);
    expect(clampFontScale(5, "chrome")).toBe(1.35);
    expect(clampFontScale(0.1, "body")).toBe(0.85);
    expect(clampFontScale(5, "body")).toBe(1.8);
    expect(clampFontScale(0.1, "lyrics")).toBe(0.85);
    expect(clampFontScale(5, "lyrics")).toBe(2.0);
  });

  test("preserves in-range values", () => {
    expect(clampFontScale(1.2, "chrome")).toBe(1.2);
    expect(clampFontScale(1.5, "body")).toBe(1.5);
    expect(clampFontScale(1.9, "lyrics")).toBe(1.9);
  });
});

describe("resolveSafeAreaLayout", () => {
  test("iPhone with native tab bar removes bottom inset to avoid double padding", () => {
    const snap = snapshot({
      os: "ios",
      version: "26.0",
      idiom: "phone",
      desktop: false,
      safeArea: { top: 59, right: 0, bottom: 34, left: 0 },
    });
    const layout = resolveSafeAreaLayout(snap, 0, true);
    expect(layout.contentTop).toBe(59);
    expect(layout.contentBottom).toBe(0);
    expect(layout.contentRight).toBe(0);
    expect(layout.contentLeft).toBe(0);
  });

  test("iPhone without native tab bar keeps the bottom inset", () => {
    const snap = snapshot({
      os: "ios",
      version: "26.0",
      idiom: "phone",
      desktop: false,
      safeArea: { top: 59, right: 0, bottom: 34, left: 0 },
    });
    expect(resolveSafeAreaLayout(snap, 0, false).contentBottom).toBe(34);
  });

  test("Android behaves the same for native tab bars", () => {
    const snap = snapshot({
      os: "android",
      version: "33",
      idiom: "phone",
      desktop: false,
      safeArea: { top: 24, right: 0, bottom: 24, left: 0 },
    });
    expect(resolveSafeAreaLayout(snap, 0, true).contentBottom).toBe(0);
    expect(resolveSafeAreaLayout(snap, 0, false).contentBottom).toBe(24);
    expect(resolveSafeAreaLayout(snap, 0, true).contentTop).toBe(24);
  });

  test("macOS desktop enforces the traffic-light sidebar floor and top-bar floor", () => {
    const snap = snapshot({
      os: "macos",
      version: "26.0",
      idiom: "mac",
      desktop: true,
      safeArea: { top: 0, right: 0, bottom: 0, left: 0 },
    });
    const small = resolveSafeAreaLayout(snap, 0, false);
    expect(small.sidebarTopPadding).toBe(48);
    expect(small.topBarHeight).toBe(54);

    const tall = resolveSafeAreaLayout(snap, 72, false);
    expect(tall.sidebarTopPadding).toBe(72);
    expect(tall.topBarHeight).toBe(72);
  });

  test("macOS honors a larger safe-area top edge over the traffic-light floor", () => {
    const snap = snapshot({
      os: "macos",
      version: "26.0",
      idiom: "mac",
      desktop: true,
      safeArea: { top: 64, right: 0, bottom: 0, left: 0 },
    });
    const layout = resolveSafeAreaLayout(snap, 0, false);
    expect(layout.sidebarTopPadding).toBe(64);
    expect(layout.contentTop).toBe(64);
  });

  test("normalizes malformed safe-area fields", () => {
    const snap = snapshot({
      os: "ios",
      version: "25.0",
      idiom: "phone",
      desktop: false,
      safeArea: { top: Number.NaN, right: -2, bottom: 34, left: 4 },
    });
    const layout = resolveSafeAreaLayout(snap, 0, false);
    expect(layout.contentTop).toBe(0);
    expect(layout.contentRight).toBe(0);
    expect(layout.contentBottom).toBe(34);
    expect(layout.contentLeft).toBe(4);
  });

  test("non-desktop shells use the stable 56dp top bar", () => {
    const snap = snapshot({ os: "ios", version: "26.0", idiom: "phone", desktop: false });
    expect(resolveSafeAreaLayout(snap, 0, false).topBarHeight).toBe(56);
  });
});

describe("computeKeyboardAvoidance", () => {
  test("computes lift without double-shifting over the bottom safe area", () => {
    const result = computeKeyboardAvoidance(
      { top: 59, right: 0, bottom: 34, left: 0 },
      { height: 300, duration: 0.25 },
      true,
    );
    expect(result).toEqual({
      visible: true,
      keyboardHeight: 300,
      bottomClearance: 300,
      keyboardLift: 266,
      durationMs: 250,
      hideFloatingDock: true,
    });
  });

  test("hidden keyboard reports no visibility and no lift", () => {
    const result = computeKeyboardAvoidance(
      { top: 59, right: 0, bottom: 34, left: 0 },
      { height: 0, duration: 0 },
      true,
    );
    expect(result).toEqual({
      visible: false,
      keyboardHeight: 0,
      bottomClearance: 34,
      keyboardLift: 0,
      durationMs: 0,
      hideFloatingDock: false,
    });
  });

  test("keyboard shorter than the bottom inset produces zero lift", () => {
    const result = computeKeyboardAvoidance(
      { top: 0, right: 0, bottom: 34, left: 0 },
      { height: 20, duration: 0.3 },
      true,
    );
    expect(result.visible).toBe(true);
    expect(result.bottomClearance).toBe(34);
    expect(result.keyboardLift).toBe(0);
    expect(result.durationMs).toBe(300);
    expect(result.hideFloatingDock).toBe(true);
  });

  test("desktop never hides the floating dock for a keyboard frame", () => {
    const result = computeKeyboardAvoidance(
      { top: 0, right: 0, bottom: 0, left: 0 },
      { height: 240, duration: 0.2 },
      false,
    );
    expect(result.visible).toBe(true);
    expect(result.keyboardLift).toBe(240);
    expect(result.hideFloatingDock).toBe(false);
  });

  test("sanitizes invalid heights, durations and edges", () => {
    const result = computeKeyboardAvoidance(
      { top: -1, right: Number.NaN, bottom: Number.POSITIVE_INFINITY, left: 0 },
      { height: Number.NaN, duration: -0.5 },
      true,
    );
    expect(result).toEqual({
      visible: false,
      keyboardHeight: 0,
      bottomClearance: 0,
      keyboardLift: 0,
      durationMs: 0,
      hideFloatingDock: false,
    });
  });

  test("rounds fractional millisecond durations", () => {
    const result = computeKeyboardAvoidance(
      { top: 0, right: 0, bottom: 0, left: 0 },
      { height: 100, duration: 0.1234 },
      true,
    );
    expect(result.durationMs).toBe(123);
  });
});

describe("dynamic background mode typing", () => {
  test("policy outputs stay within the DynamicBackgroundMode union", () => {
    const modes: readonly DynamicBackgroundMode[] = ["shader", "gradient", "solid"];
    for (const os of ALL_OSES) {
      for (const requested of modes) {
        const result = policy({ os, version: "99.0", requestedBgMode: requested });
        expect(modes).toContain(result.dynamicBgMode);
      }
    }
  });
});

interface BottomNavDeviceCase {
  readonly label: string;
  readonly os: TargetOs;
  readonly idiom: DeviceIdiom;
  readonly desktop: boolean;
  readonly viewport: { readonly width: number; readonly height: number };
  readonly safeArea: Edges;
}

const BOTTOM_NAV_DEVICE_CASES: readonly BottomNavDeviceCase[] = [
  {
    label: "iPhone SE without home indicator",
    os: "ios",
    idiom: "phone",
    desktop: false,
    viewport: { width: 375, height: 667 },
    safeArea: { top: 20, right: 0, bottom: 0, left: 0 },
  },
  {
    label: "iPhone 15 portrait with 34pt home indicator",
    os: "ios",
    idiom: "phone",
    desktop: false,
    viewport: { width: 393, height: 852 },
    safeArea: { top: 59, right: 0, bottom: 34, left: 0 },
  },
  {
    label: "iPhone 15 Pro Max landscape with side insets",
    os: "ios",
    idiom: "phone",
    desktop: false,
    viewport: { width: 932, height: 430 },
    safeArea: { top: 0, right: 59, bottom: 21, left: 59 },
  },
  {
    label: "iPad portrait with home indicator",
    os: "ios",
    idiom: "pad",
    desktop: false,
    viewport: { width: 744, height: 1133 },
    safeArea: { top: 24, right: 0, bottom: 20, left: 0 },
  },
  {
    label: "Android gesture bar 24dp",
    os: "android",
    idiom: "phone",
    desktop: false,
    viewport: { width: 412, height: 915 },
    safeArea: { top: 24, right: 0, bottom: 24, left: 0 },
  },
  {
    label: "Android 3-button nav 48dp",
    os: "android",
    idiom: "phone",
    desktop: false,
    viewport: { width: 360, height: 800 },
    safeArea: { top: 24, right: 0, bottom: 48, left: 0 },
  },
  {
    label: "Android landscape with cutout",
    os: "android",
    idiom: "phone",
    desktop: false,
    viewport: { width: 915, height: 412 },
    safeArea: { top: 24, right: 32, bottom: 16, left: 32 },
  },
];

function deviceSnapshot(device: BottomNavDeviceCase, tabBarAvailable = true): PlatformSnapshot {
  return snapshot({
    os: device.os,
    version: "26.0",
    idiom: device.idiom,
    desktop: device.desktop,
    viewport: device.viewport,
    safeArea: device.safeArea,
    tabBarAvailable,
  });
}

describe("bottom-nav safe-area matrix (iOS/Android gesture bar)", () => {
  test("native bottom nav absorbs the home indicator/gesture bar without double padding", () => {
    for (const device of BOTTOM_NAV_DEVICE_CASES) {
      const snap = deviceSnapshot(device);
      const withTabs = resolveSafeAreaLayout(snap, 0, true);
      expect(withTabs.contentBottom).toBe(0);
      expect(withTabs.contentTop).toBe(device.safeArea.top);
      expect(withTabs.contentLeft).toBe(device.safeArea.left);
      expect(withTabs.contentRight).toBe(device.safeArea.right);
    }
  });

  test("without a native bottom nav the gesture bar inset is preserved verbatim", () => {
    for (const device of BOTTOM_NAV_DEVICE_CASES) {
      const snap = deviceSnapshot(device, false);
      const withoutTabs = resolveSafeAreaLayout(snap, 0, false);
      expect(withoutTabs.contentBottom).toBe(device.safeArea.bottom);
      expect(withoutTabs.contentTop).toBe(device.safeArea.top);
      expect(withoutTabs.contentLeft).toBe(device.safeArea.left);
      expect(withoutTabs.contentRight).toBe(device.safeArea.right);
    }
  });

  test("bottom safe area is either fully absorbed or fully preserved, never partially padded", () => {
    for (const device of BOTTOM_NAV_DEVICE_CASES) {
      const snap = deviceSnapshot(device);
      for (const usesNativeTabBar of [false, true]) {
        const layout = resolveSafeAreaLayout(snap, 0, usesNativeTabBar);
        expect([0, device.safeArea.bottom]).toContain(layout.contentBottom);
        if (usesNativeTabBar) expect(layout.contentBottom).toBe(0);
        else expect(layout.contentBottom).toBe(device.safeArea.bottom);
      }
    }
  });

  test("phone bottom tabs chrome drives the native tab bar absorption on iOS and Android", () => {
    for (const device of BOTTOM_NAV_DEVICE_CASES) {
      if (device.idiom !== "phone") continue;
      const snap = deviceSnapshot(device, true);
      expect(shouldShowBottomTabs(snap)).toBe(true);
      const layout = resolveSafeAreaLayout(snap, 0, shouldShowBottomTabs(snap));
      expect(layout.contentBottom).toBe(0);
      expect(layout.topBarHeight).toBe(56);
      expect(layout.sidebarTopPadding).toBe(device.safeArea.top);
    }
  });

  test("phone with no native tab bar available falls back to compact-bar and keeps the inset", () => {
    const android = deviceSnapshot(
      BOTTOM_NAV_DEVICE_CASES.find((device) => device.os === "android")!,
      false,
    );
    // Force non-mobile capability so the compact-bar fallback is reachable.
    const androidDesktop = snapshot({ ...android, desktop: true });
    expect(shouldShowBottomTabs(androidDesktop)).toBe(false);
    const layout = resolveSafeAreaLayout(androidDesktop, 0, shouldShowBottomTabs(androidDesktop));
    expect(layout.contentBottom).toBe(android.safeArea.bottom);
  });

  test("desktop and web shells never absorb a bottom inset even if passed a native tab bar", () => {
    for (const os of ["macos", "windows", "linux", "web"] as const) {
      const snap = snapshot({
        os,
        version: "26.0",
        idiom: "desktop",
        desktop: true,
        safeArea: { top: 0, right: 0, bottom: 34, left: 0 },
      });
      expect(resolveSafeAreaLayout(snap, 0, true).contentBottom).toBe(34);
      expect(resolveSafeAreaLayout(snap, 0, false).contentBottom).toBe(34);
    }
  });

  test("tab bar absorption does not disturb malformed top/left/right insets", () => {
    const snap = snapshot({
      os: "ios",
      idiom: "phone",
      desktop: false,
      safeArea: { top: Number.NaN, right: -12, bottom: 34, left: 8 },
    });
    const layout = resolveSafeAreaLayout(snap, 0, true);
    expect(layout.contentTop).toBe(0);
    expect(layout.contentRight).toBe(0);
    expect(layout.contentLeft).toBe(8);
    expect(layout.contentBottom).toBe(0);
  });
});

const BOTTOM_INSETS = [0, 16, 24, 34, 48] as const;
const KEYBOARD_HEIGHTS = [0, 120, 216, 291, 336, 420] as const;

describe("keyboard avoidance matrix", () => {
  test("mobile: clearance is max(inset, keyboard) and lift never double-shifts", () => {
    for (const bottom of BOTTOM_INSETS) {
      for (const height of KEYBOARD_HEIGHTS) {
        const result = computeKeyboardAvoidance(
          { top: 59, right: 0, bottom, left: 0 },
          { height, duration: 0.25 },
          true,
        );
        expect(result.keyboardHeight).toBe(height);
        expect(result.visible).toBe(height > 0);
        expect(result.bottomClearance).toBe(Math.max(bottom, height));
        expect(result.keyboardLift).toBe(Math.max(0, height - bottom));
        // Invariant: clearance is exactly the inset plus the incremental lift.
        expect(result.bottomClearance).toBe(bottom + result.keyboardLift);
        expect(result.hideFloatingDock).toBe(height > 0);
      }
    }
  });

  test("desktop: identical geometry but the floating dock is never hidden", () => {
    for (const bottom of BOTTOM_INSETS) {
      for (const height of KEYBOARD_HEIGHTS) {
        const result = computeKeyboardAvoidance(
          { top: 0, right: 0, bottom, left: 0 },
          { height, duration: 0.2 },
          false,
        );
        expect(result.bottomClearance).toBe(Math.max(bottom, height));
        expect(result.keyboardLift).toBe(Math.max(0, height - bottom));
        expect(result.visible).toBe(height > 0);
        expect(result.hideFloatingDock).toBe(false);
      }
    }
  });

  test("keyboard equal to the bottom inset is visible with zero lift", () => {
    for (const bottom of [16, 24, 34, 48]) {
      for (const isMobile of [true, false]) {
        const result = computeKeyboardAvoidance(
          { top: 0, right: 0, bottom, left: 0 },
          { height: bottom, duration: 0.25 },
          isMobile,
        );
        expect(result.visible).toBe(true);
        expect(result.keyboardHeight).toBe(bottom);
        expect(result.bottomClearance).toBe(bottom);
        expect(result.keyboardLift).toBe(0);
        expect(result.hideFloatingDock).toBe(isMobile);
      }
    }
  });

  test("transition durations convert seconds to rounded whole milliseconds", () => {
    const cases: ReadonlyArray<readonly [number, number]> = [
      [0.25, 250],
      [0.3, 300],
      [0.15, 150],
      [0.0, 0],
      [0.3333, 333],
      [1, 1000],
    ];
    for (const [duration, expectedMs] of cases) {
      const result = computeKeyboardAvoidance(
        { top: 0, right: 0, bottom: 34, left: 0 },
        { height: 300, duration },
        true,
      );
      expect(result.durationMs).toBe(expectedMs);
    }
  });

  test("negative bottom inset never masks a real keyboard height", () => {
    const result = computeKeyboardAvoidance(
      { top: 0, right: 0, bottom: -34, left: 0 },
      { height: 300, duration: 0.25 },
      true,
    );
    expect(result.bottomClearance).toBe(300);
    expect(result.keyboardLift).toBe(300);
    expect(result.visible).toBe(true);
  });

  test("non-finite or negative keyboard frames are treated as hidden", () => {
    for (const height of [Number.NaN, Number.POSITIVE_INFINITY, -100]) {
      const result = computeKeyboardAvoidance(
        { top: 59, right: 0, bottom: 34, left: 0 },
        { height, duration: 0.25 },
        true,
      );
      expect(result.visible).toBe(false);
      expect(result.keyboardHeight).toBe(0);
      expect(result.bottomClearance).toBe(34);
      expect(result.keyboardLift).toBe(0);
      expect(result.hideFloatingDock).toBe(false);
    }
  });
});

interface NotchProfileCase {
  readonly label: string;
  readonly os: TargetOs;
  readonly safeArea: Edges;
  readonly viewport: { readonly width: number; readonly height: number };
}

const NOTCH_AND_ISLAND_CASES: readonly NotchProfileCase[] = [
  {
    label: "iPhone SE flat status bar (20pt)",
    os: "ios",
    safeArea: { top: 20, right: 0, bottom: 0, left: 0 },
    viewport: { width: 375, height: 667 },
  },
  {
    label: "iPhone X/11/12 notch (44pt)",
    os: "ios",
    safeArea: { top: 44, right: 0, bottom: 34, left: 0 },
    viewport: { width: 390, height: 844 },
  },
  {
    label: "iPhone 13 notch (47pt)",
    os: "ios",
    safeArea: { top: 47, right: 0, bottom: 34, left: 0 },
    viewport: { width: 390, height: 844 },
  },
  {
    label: "iPhone 14 Pro/15 Dynamic Island (59pt)",
    os: "ios",
    safeArea: { top: 59, right: 0, bottom: 34, left: 0 },
    viewport: { width: 393, height: 852 },
  },
  {
    label: "iPhone 16 Pro Dynamic Island (62pt)",
    os: "ios",
    safeArea: { top: 62, right: 0, bottom: 34, left: 0 },
    viewport: { width: 402, height: 874 },
  },
  {
    label: "iPad status bar (24pt)",
    os: "ios",
    safeArea: { top: 24, right: 0, bottom: 20, left: 0 },
    viewport: { width: 744, height: 1133 },
  },
  {
    label: "Android punch-hole (32dp)",
    os: "android",
    safeArea: { top: 32, right: 0, bottom: 24, left: 0 },
    viewport: { width: 412, height: 915 },
  },
];

function notchSnapshot(device: NotchProfileCase): PlatformSnapshot {
  return snapshot({
    os: device.os,
    version: "26.0",
    idiom: "phone",
    desktop: false,
    viewport: device.viewport,
    safeArea: device.safeArea,
  });
}

describe("notch and Dynamic Island top insets", () => {
  test("portrait notch/island top inset is preserved verbatim in contentTop and sidebar padding", () => {
    for (const device of NOTCH_AND_ISLAND_CASES) {
      const snap = notchSnapshot(device);
      for (const usesNativeTabBar of [false, true]) {
        const layout = resolveSafeAreaLayout(snap, 0, usesNativeTabBar);
        expect(layout.contentTop).toBe(device.safeArea.top);
        expect(layout.sidebarTopPadding).toBe(device.safeArea.top);
        expect(layout.topBarHeight).toBe(56);
      }
    }
  });

  test("the notch never borrows the 48dp macOS traffic-light floor", () => {
    const notch = NOTCH_AND_ISLAND_CASES.find((device) => device.safeArea.top === 44)!;
    const layout = resolveSafeAreaLayout(notchSnapshot(notch), 0, true);
    expect(layout.sidebarTopPadding).toBe(44);
    expect(layout.sidebarTopPadding).not.toBe(48);
  });

  test("a native tab bar only absorbs the bottom gesture bar, never the notch", () => {
    for (const device of NOTCH_AND_ISLAND_CASES) {
      const snap = notchSnapshot(device);
      const withTabs = resolveSafeAreaLayout(snap, 0, true);
      expect(withTabs.contentTop).toBe(device.safeArea.top);
      expect(withTabs.contentBottom).toBe(0);
    }
  });

  test("Dynamic Island and notch landscape insets move to the leading/trailing edges", () => {
    const landscape: readonly NotchProfileCase[] = [
      {
        label: "iPhone X/11/12 notch landscape (44pt sides)",
        os: "ios",
        safeArea: { top: 0, right: 44, bottom: 21, left: 44 },
        viewport: { width: 844, height: 390 },
      },
      {
        label: "iPhone 15 Dynamic Island landscape (59pt sides)",
        os: "ios",
        safeArea: { top: 0, right: 59, bottom: 21, left: 59 },
        viewport: { width: 852, height: 393 },
      },
      {
        label: "Android cutout landscape (32dp sides)",
        os: "android",
        safeArea: { top: 0, right: 32, bottom: 16, left: 32 },
        viewport: { width: 915, height: 412 },
      },
    ];
    for (const device of landscape) {
      const snap = notchSnapshot(device);
      for (const usesNativeTabBar of [false, true]) {
        const layout = resolveSafeAreaLayout(snap, 0, usesNativeTabBar);
        expect(layout.contentLeft).toBe(device.safeArea.left);
        expect(layout.contentRight).toBe(device.safeArea.right);
        expect(layout.contentTop).toBe(0);
        expect(layout.contentBottom).toBe(usesNativeTabBar ? 0 : device.safeArea.bottom);
        expect(layout.topBarHeight).toBe(56);
      }
    }
  });

  test("side insets are never absorbed by the bottom tab bar", () => {
    const snap = snapshot({
      os: "ios",
      version: "26.0",
      idiom: "phone",
      desktop: false,
      viewport: { width: 852, height: 393 },
      safeArea: { top: 0, right: 59, bottom: 21, left: 59 },
    });
    const layout = resolveSafeAreaLayout(snap, 0, true);
    expect([layout.contentLeft, layout.contentRight]).toEqual([59, 59]);
  });

  test("topBarHeight stays 56 regardless of how deep the notch/island is", () => {
    for (const top of [0, 20, 44, 47, 54, 62, 88]) {
      const snap = snapshot({
        os: "ios",
        version: "26.0",
        idiom: "phone",
        desktop: false,
        safeArea: { top, right: 0, bottom: 34, left: 0 },
      });
      expect(resolveSafeAreaLayout(snap, 0, false).topBarHeight).toBe(56);
    }
  });
});

describe("gesture-bar inset and soft-keyboard collapse contract", () => {
  test("collapseBottomNav mirrors hideFloatingDock for every mobile gesture-bar device", () => {
    const devices: readonly {
      readonly label: string;
      readonly os: TargetOs;
      readonly bottom: number;
    }[] = [
      { label: "iOS home indicator 34pt", os: "ios", bottom: 34 },
      { label: "iPad home indicator 20pt", os: "ios", bottom: 20 },
      { label: "Android gesture bar 24dp", os: "android", bottom: 24 },
      { label: "Android large gesture bar 40dp", os: "android", bottom: 40 },
      { label: "Android 3-button nav 48dp", os: "android", bottom: 48 },
      { label: "iPhone SE no indicator", os: "ios", bottom: 0 },
    ];
    for (const device of devices) {
      const shown = computeKeyboardAvoidance(
        { top: device.os === "ios" ? 59 : 24, right: 0, bottom: device.bottom, left: 0 },
        { height: 336, duration: 0.25 },
        true,
      );
      expect(shown.collapseBottomNav).toBe(true);
      expect(shown.collapseBottomNav).toBe(shown.hideFloatingDock);
      expect(shown.keyboardLift).toBe(336 - device.bottom);

      const hidden = computeKeyboardAvoidance(
        { top: 24, right: 0, bottom: device.bottom, left: 0 },
        { height: 0, duration: 0 },
        true,
      );
      expect(hidden.collapseBottomNav).toBe(false);
      expect(hidden.collapseBottomNav).toBe(hidden.hideFloatingDock);
    }
  });

  test("collapseBottomNav stays non-enumerable so legacy deep-equality shapes hold", () => {
    const result = computeKeyboardAvoidance(
      { top: 59, right: 0, bottom: 34, left: 0 },
      { height: 291, duration: 0.25 },
      true,
    );
    expect(Object.keys(result)).toEqual([
      "visible",
      "keyboardHeight",
      "bottomClearance",
      "keyboardLift",
      "durationMs",
      "hideFloatingDock",
    ]);
    expect(result.collapseBottomNav).toBe(true);
  });

  test("desktop never collapses the bottom nav for a soft keyboard", () => {
    const result = computeKeyboardAvoidance(
      { top: 0, right: 0, bottom: 0, left: 0 },
      { height: 291, duration: 0.25 },
      false,
    );
    expect(result.hideFloatingDock).toBe(false);
    expect(result.collapseBottomNav).toBe(false);
  });

  test("notch/side insets do not contribute to keyboard clearance or lift", () => {
    for (const device of NOTCH_AND_ISLAND_CASES) {
      for (const height of KEYBOARD_HEIGHTS) {
        const result = computeKeyboardAvoidance(
          device.safeArea,
          { height, duration: 0.25 },
          true,
        );
        expect(result.bottomClearance).toBe(Math.max(device.safeArea.bottom, height));
        expect(result.keyboardLift).toBe(Math.max(0, height - device.safeArea.bottom));
      }
    }
  });

  test("notch plus soft keyboard never overflows a phone viewport", () => {
    for (const device of NOTCH_AND_ISLAND_CASES) {
      const snap = notchSnapshot(device);
      const layout = resolveSafeAreaLayout(snap, 0, false);
      for (const height of KEYBOARD_HEIGHTS) {
        const result = computeKeyboardAvoidance(
          snap.safeArea,
          { height, duration: 0.25 },
          true,
        );
        expect(layout.contentTop + result.bottomClearance).toBeLessThanOrEqual(
          device.viewport.height,
        );
      }
    }
  });

  test("landscape side insets survive a soft keyboard unchanged", () => {
    const safeArea: Edges = { top: 0, right: 59, bottom: 21, left: 59 };
    const result = computeKeyboardAvoidance(safeArea, { height: 216, duration: 0.25 }, true);
    expect(result.bottomClearance).toBe(216);
    expect(result.keyboardLift).toBe(195);
    expect(safeArea.left).toBe(59);
    expect(safeArea.right).toBe(59);
  });

  test("shouldCollapseBottomChromeForKeyboard follows mobile chrome and positive keyboard height", () => {
    for (const device of NOTCH_AND_ISLAND_CASES) {
      const snap = notchSnapshot(device);
      expect(shouldCollapseBottomChromeForKeyboard(snap, 291)).toBe(true);
      expect(shouldCollapseBottomChromeForKeyboard(snap, 1)).toBe(true);
      expect(shouldCollapseBottomChromeForKeyboard(snap, 0)).toBe(false);
      expect(shouldCollapseBottomChromeForKeyboard(snap, -10)).toBe(false);
      expect(shouldCollapseBottomChromeForKeyboard(snap, Number.NaN)).toBe(false);
      expect(shouldCollapseBottomChromeForKeyboard(snap, Number.POSITIVE_INFINITY)).toBe(false);
    }
    const desktop = snapshot({
      os: "macos",
      version: "26.0",
      idiom: "mac",
      desktop: true,
      safeArea: { top: 0, right: 0, bottom: 0, left: 0 },
    });
    expect(shouldCollapseBottomChromeForKeyboard(desktop, 291)).toBe(false);
  });
});
