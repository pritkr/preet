import { describe, expect, test } from "bun:test";
import {
  classifyWindowSizeClass,
  computeAdaptiveLayoutMetrics,
  isSubCompactWidth,
  shouldCollapseBottomChromeForKeyboard,
  WINDOW_SIZE_CLASSES,
} from "./breakpoints";
import { DEFAULT_PLATFORM_SNAPSHOT } from "./platform_provider";
import type { PlatformSnapshot } from "./platform_types";

function snap(overrides: Partial<PlatformSnapshot> = {}): PlatformSnapshot {
  return { ...DEFAULT_PLATFORM_SNAPSHOT, ...overrides };
}

describe("WINDOW_SIZE_CLASSES and classifyWindowSizeClass", () => {
  test("exposes locked 5-tier adaptive thresholds", () => {
    expect(WINDOW_SIZE_CLASSES).toEqual({
      compactPhoneMinWidth: 360,
      foldableMinWidth: 600,
      railMinWidth: 840,
      desktopMinWidth: 1280,
      ultrawideMinWidth: 1920,
    });
  });

  test("classifies compact phone, foldable, rail, desktop, and ultrawide boundaries", () => {
    expect(classifyWindowSizeClass(320)).toBe("compact-phone");
    expect(classifyWindowSizeClass(360)).toBe("compact-phone");
    expect(classifyWindowSizeClass(599)).toBe("compact-phone");

    expect(classifyWindowSizeClass(600)).toBe("foldable");
    expect(classifyWindowSizeClass(839)).toBe("foldable");

    expect(classifyWindowSizeClass(840)).toBe("rail");
    expect(classifyWindowSizeClass(1279)).toBe("rail");

    expect(classifyWindowSizeClass(1280)).toBe("desktop");
    expect(classifyWindowSizeClass(1919)).toBe("desktop");

    expect(classifyWindowSizeClass(1920)).toBe("ultrawide");
    expect(classifyWindowSizeClass(3440)).toBe("ultrawide");
  });

  test("maps non-finite and negative widths safely to compact-phone", () => {
    for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(classifyWindowSizeClass(bad)).toBe("compact-phone");
    }
  });
});

describe("isSubCompactWidth", () => {
  test("flags only positive widths below 360dp", () => {
    expect(isSubCompactWidth(320)).toBe(true);
    expect(isSubCompactWidth(359)).toBe(true);
    expect(isSubCompactWidth(360)).toBe(false);
    expect(isSubCompactWidth(0)).toBe(false);
    expect(isSubCompactWidth(-100)).toBe(false);
    expect(isSubCompactWidth(Number.NaN)).toBe(false);
  });
});

describe("computeAdaptiveLayoutMetrics", () => {
  test("marks narrow compact phones and preserves mobile bottom-tabs chrome", () => {
    const metrics = computeAdaptiveLayoutMetrics(
      snap({ os: "android", idiom: "phone", desktop: false, viewport: { width: 320, height: 700 } }),
      0,
    );
    expect(metrics.windowSizeClass).toBe("compact-phone");
    expect(metrics.isNarrowPhone).toBe(true);
    expect(metrics.isFoldable).toBe(false);
    expect(metrics.isUltrawide).toBe(false);
    expect(metrics.chrome).toBe("bottom-tabs");
  });

  test("recognizes unfolded foldable width (600dp) and rail width (840dp)", () => {
    const foldable = computeAdaptiveLayoutMetrics(
      snap({ os: "android", idiom: "pad", desktop: false, viewport: { width: 600, height: 800 } }),
      0,
    );
    expect(foldable.windowSizeClass).toBe("foldable");
    expect(foldable.isFoldable).toBe(true);
    expect(foldable.isUltrawide).toBe(false);

    const rail = computeAdaptiveLayoutMetrics(
      snap({ os: "android", idiom: "pad", desktop: false, viewport: { width: 840, height: 900 } }),
      0,
    );
    expect(rail.windowSizeClass).toBe("rail");
    expect(rail.chrome).toBe("rail");
  });

  test("caps ultrawide (1920dp+) content width at 1680dp and expands grid to 7 columns", () => {
    const ultrawide = computeAdaptiveLayoutMetrics(
      snap({ os: "macos", idiom: "mac", desktop: true, viewport: { width: 1920, height: 1080 } }),
      28,
    );
    expect(ultrawide.windowSizeClass).toBe("ultrawide");
    expect(ultrawide.isUltrawide).toBe(true);
    expect(ultrawide.gridColumns).toBe(7);
    expect(ultrawide.maxContentWidth).toBe(1680);

    const desktop = computeAdaptiveLayoutMetrics(
      snap({ os: "macos", idiom: "mac", desktop: true, viewport: { width: 1280, height: 800 } }),
      28,
    );
    expect(desktop.windowSizeClass).toBe("desktop");
    expect(desktop.isUltrawide).toBe(false);
    expect(desktop.gridColumns).toBe(5);
    expect(desktop.maxContentWidth).toBe(1440);
  });
});

describe("shouldCollapseBottomChromeForKeyboard", () => {
  test("collapses mobile bottom chrome only for positive finite keyboard heights", () => {
    const androidPhone = snap({
      os: "android",
      idiom: "phone",
      desktop: false,
      viewport: { width: 360, height: 800 },
    });
    expect(shouldCollapseBottomChromeForKeyboard(androidPhone, 280)).toBe(true);
    expect(shouldCollapseBottomChromeForKeyboard(androidPhone, 0)).toBe(false);
    expect(shouldCollapseBottomChromeForKeyboard(androidPhone, -10)).toBe(false);
    expect(shouldCollapseBottomChromeForKeyboard(androidPhone, Number.NaN)).toBe(false);
    expect(shouldCollapseBottomChromeForKeyboard(androidPhone, Number.POSITIVE_INFINITY)).toBe(false);
  });

  test("never collapses desktop sidebar or rail chrome", () => {
    const desktop = snap({
      os: "macos",
      idiom: "mac",
      desktop: true,
      viewport: { width: 1280, height: 800 },
    });
    expect(shouldCollapseBottomChromeForKeyboard(desktop, 320)).toBe(false);
  });
});
