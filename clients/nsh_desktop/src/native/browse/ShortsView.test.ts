import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  clampShortsIndex,
  formatShortsCounter,
  isShortsItem,
  resolveShortsKeyAction,
  stepShortsIndex,
  type ShortsItem,
  type ShortsKeyAction,
} from "./shorts_helpers";

const sample: ShortsItem = {
  videoId: "short-1",
  title: "Monsoon in Mumbai",
  channel: "Preet Music",
  artworkUrl: "https://img.example/short-1.jpg",
  viewCount: 1250,
  isLive: false,
};

describe("clampShortsIndex", () => {
  test("returns 0 for empty or invalid counts", () => {
    expect(clampShortsIndex(0, 0)).toBe(0);
    expect(clampShortsIndex(3, 0)).toBe(0);
    expect(clampShortsIndex(3, -2)).toBe(0);
    expect(clampShortsIndex(3, Number.NaN)).toBe(0);
    expect(clampShortsIndex(3, Number.POSITIVE_INFINITY)).toBe(0);
    expect(clampShortsIndex(3, Number.NEGATIVE_INFINITY)).toBe(0);
  });

  test("clamps negative indexes to 0", () => {
    expect(clampShortsIndex(-1, 5)).toBe(0);
    expect(clampShortsIndex(-99, 5)).toBe(0);
    expect(clampShortsIndex(-0.2, 5)).toBe(0);
  });

  test("clamps overflow to the final index", () => {
    expect(clampShortsIndex(5, 5)).toBe(4);
    expect(clampShortsIndex(500, 5)).toBe(4);
    expect(clampShortsIndex(99, 1)).toBe(0);
  });

  test("returns 0 for NaN and non-finite indexes", () => {
    expect(clampShortsIndex(Number.NaN, 5)).toBe(0);
    expect(clampShortsIndex(Number.POSITIVE_INFINITY, 5)).toBe(0);
    expect(clampShortsIndex(Number.NEGATIVE_INFINITY, 5)).toBe(0);
  });

  test("keeps valid indexes and truncates fractions", () => {
    expect(clampShortsIndex(0, 5)).toBe(0);
    expect(clampShortsIndex(2, 5)).toBe(2);
    expect(clampShortsIndex(4, 5)).toBe(4);
    expect(clampShortsIndex(2.9, 5)).toBe(2);
    expect(clampShortsIndex(1, 4.9)).toBe(1);
  });
});

describe("stepShortsIndex", () => {
  test("moves forward and backward within bounds", () => {
    expect(stepShortsIndex(0, 1, 5)).toBe(1);
    expect(stepShortsIndex(2, 1, 5)).toBe(3);
    expect(stepShortsIndex(4, -1, 5)).toBe(3);
    expect(stepShortsIndex(1, -1, 5)).toBe(0);
  });

  test("clamps at both ends instead of wrapping", () => {
    expect(stepShortsIndex(4, 1, 5)).toBe(4);
    expect(stepShortsIndex(0, -1, 5)).toBe(0);
    expect(stepShortsIndex(99, 1, 5)).toBe(4);
    expect(stepShortsIndex(-5, -1, 5)).toBe(0);
  });

  test("returns 0 for an empty feed", () => {
    expect(stepShortsIndex(0, 1, 0)).toBe(0);
    expect(stepShortsIndex(4, -1, 0)).toBe(0);
    expect(stepShortsIndex(0, 1, -3)).toBe(0);
    expect(stepShortsIndex(0, 1, Number.NaN)).toBe(0);
  });

  test("ignores non-finite deltas and truncates fractional deltas", () => {
    expect(stepShortsIndex(2, Number.NaN, 5)).toBe(2);
    expect(stepShortsIndex(2, Number.POSITIVE_INFINITY, 5)).toBe(2);
    expect(stepShortsIndex(2, 1.8, 5)).toBe(3);
    expect(stepShortsIndex(2, -1.8, 5)).toBe(1);
  });
});

describe("resolveShortsKeyAction", () => {
  test("maps J and ArrowDown to next", () => {
    expect(resolveShortsKeyAction({ key: "j" })).toBe("next");
    expect(resolveShortsKeyAction({ key: "J" })).toBe("next");
    expect(resolveShortsKeyAction({ key: "ArrowDown" })).toBe("next");
    expect(resolveShortsKeyAction({ key: "arrowdown" })).toBe("next");
  });

  test("maps K and ArrowUp to prev", () => {
    expect(resolveShortsKeyAction({ key: "k" })).toBe("prev");
    expect(resolveShortsKeyAction({ key: "K" })).toBe("prev");
    expect(resolveShortsKeyAction({ key: "ArrowUp" })).toBe("prev");
    expect(resolveShortsKeyAction({ key: "arrowup" })).toBe("prev");
  });

  test("maps space variants to toggle_play", () => {
    expect(resolveShortsKeyAction({ key: " " })).toBe("toggle_play");
    expect(resolveShortsKeyAction({ key: "Space" })).toBe("toggle_play");
    expect(resolveShortsKeyAction({ key: "space" })).toBe("toggle_play");
    expect(resolveShortsKeyAction({ key: "Spacebar" })).toBe("toggle_play");
  });

  test("maps M and Enter", () => {
    expect(resolveShortsKeyAction({ key: "m" })).toBe("toggle_mute");
    expect(resolveShortsKeyAction({ key: "M" })).toBe("toggle_mute");
    expect(resolveShortsKeyAction({ key: "Enter" })).toBe("open");
    expect(resolveShortsKeyAction({ key: "enter" })).toBe("open");
  });

  test("allows shift for uppercase shortcuts", () => {
    expect(resolveShortsKeyAction({ key: "J", shift: true })).toBe("next");
    expect(resolveShortsKeyAction({ key: "K", shift: true })).toBe("prev");
    expect(resolveShortsKeyAction({ key: "M", shift: true })).toBe("toggle_mute");
  });

  test("ignores keys when meta, ctrl or alt is held", () => {
    const keys = ["j", "J", "k", "ArrowDown", "ArrowUp", " ", "Space", "m", "Enter"];
    for (const key of keys) {
      expect(resolveShortsKeyAction({ key, meta: true })).toBeNull();
      expect(resolveShortsKeyAction({ key, ctrl: true })).toBeNull();
      expect(resolveShortsKeyAction({ key, alt: true })).toBeNull();
    }
  });

  test("ignores keys while a text input is focused", () => {
    const keys = ["j", "k", " ", "m", "Enter", "ArrowDown", "ArrowUp"];
    for (const key of keys) {
      expect(resolveShortsKeyAction({ key, isTextInputFocused: true })).toBeNull();
    }
  });

  test("returns null for unknown, empty, malformed and prototype keys", () => {
    expect(resolveShortsKeyAction({ key: "" })).toBeNull();
    expect(resolveShortsKeyAction({ key: "x" })).toBeNull();
    expect(resolveShortsKeyAction({ key: " j " })).toBeNull();
    expect(resolveShortsKeyAction({ key: "Tab" })).toBeNull();
    expect(resolveShortsKeyAction({ key: "__proto__" })).toBeNull();
    expect(resolveShortsKeyAction({ key: "constructor" })).toBeNull();
    expect(resolveShortsKeyAction({ key: "toString" })).toBeNull();
    expect(resolveShortsKeyAction({ key: "hasOwnProperty" })).toBeNull();
    expect(resolveShortsKeyAction(null as never)).toBeNull();
    expect(resolveShortsKeyAction({ key: 123 as never })).toBeNull();
  });

  test("covers every exported action", () => {
    const actions = new Set<ShortsKeyAction>([
      resolveShortsKeyAction({ key: "j" })!,
      resolveShortsKeyAction({ key: "k" })!,
      resolveShortsKeyAction({ key: " " })!,
      resolveShortsKeyAction({ key: "m" })!,
      resolveShortsKeyAction({ key: "Enter" })!,
    ]);
    expect(actions).toEqual(
      new Set<ShortsKeyAction>(["next", "prev", "toggle_play", "toggle_mute", "open"]),
    );
  });
});

describe("formatShortsCounter", () => {
  test("formats one-based counters", () => {
    expect(formatShortsCounter(0, 5)).toBe("1 / 5");
    expect(formatShortsCounter(2, 5)).toBe("3 / 5");
    expect(formatShortsCounter(4, 5)).toBe("5 / 5");
    expect(formatShortsCounter(0, 1)).toBe("1 / 1");
  });

  test("handles empty, negative and non-finite values", () => {
    expect(formatShortsCounter(0, 0)).toBe("0 / 0");
    expect(formatShortsCounter(3, 0)).toBe("0 / 0");
    expect(formatShortsCounter(3, -5)).toBe("0 / 0");
    expect(formatShortsCounter(3, Number.NaN)).toBe("0 / 0");
    expect(formatShortsCounter(3, Number.POSITIVE_INFINITY)).toBe("0 / 0");
  });

  test("clamps out-of-range indexes and sanitizes counts", () => {
    expect(formatShortsCounter(-1, 5)).toBe("1 / 5");
    expect(formatShortsCounter(99, 5)).toBe("5 / 5");
    expect(formatShortsCounter(Number.NaN, 5)).toBe("1 / 5");
    expect(formatShortsCounter(1, 3.9)).toBe("2 / 3");
  });
});

describe("isShortsItem", () => {
  test("accepts valid items and optional channel/artist", () => {
    expect(isShortsItem(sample)).toBe(true);
    expect(isShortsItem({ videoId: "v1", title: "T", artist: "A" })).toBe(true);
    expect(isShortsItem({ videoId: "v1", title: "" })).toBe(true);
  });

  test("rejects malformed runtime input", () => {
    expect(isShortsItem(null)).toBe(false);
    expect(isShortsItem(undefined)).toBe(false);
    expect(isShortsItem("short")).toBe(false);
    expect(isShortsItem({})).toBe(false);
    expect(isShortsItem({ videoId: "  ", title: "T" })).toBe(false);
    expect(isShortsItem({ videoId: 42, title: "T" })).toBe(false);
    expect(isShortsItem({ videoId: "v1" })).toBe(false);
  });
});

describe("ShortsView source contract", () => {
  const source = readFileSync(join(import.meta.dir, "ShortsView.tsx"), "utf8");

  test("contains zero raw hex literals", () => {
    expect(source).not.toMatch(/['"]#[0-9a-fA-F]{3,8}['"]/);
    expect(source).not.toMatch(/parseColorToRgba\(\s*['"]#/);
  });

  test("contains zero blur styles", () => {
    expect(source).not.toMatch(/\b(?:backdropBlur|blurRadius|blurDp)\s*[:=]/);
    expect(source).not.toMatch(/\bblur\s*:/);
  });

  test("interactive controls declare 44pt minimum hit targets", () => {
    expect(source).toContain("minWidth: 44");
    expect(source).toContain("minHeight: 44");
    expect((source.match(/minWidth: 44/g) ?? []).length).toBeGreaterThanOrEqual(4);
  });

  test("declares focus rings from the semantic focus token and accessibility labels", () => {
    expect(source).toContain("t.tokens.focus");
    expect(source).toContain("focusVisibleStyle");
    expect(source).toContain("accessibilityLabel");
    expect(source).toContain("accessibilityState");
    expect(source).not.toMatch(/\blit_chars\b/);
  });

  test("re-exports pure helpers for consumers", () => {
    expect(source).toContain("export { clampShortsIndex, formatShortsCounter, resolveShortsKeyAction, stepShortsIndex }");
  });

  test("enforces opt-in toggle contract when Shorts are disabled or enabled", () => {
    expect(source).toContain("readonly enabled?: boolean;");
    expect(source).toContain("readonly onToggleEnabled?: (enabled: boolean) => void;");
    expect(source).toContain("const enabled = (): boolean => props.enabled !== false;");
    expect(source).toContain('testID="shorts-opt-in"');
    expect(source).toContain('actionLabel="Enable Shorts"');
    expect(source).toContain("onAction={() => props.onToggleEnabled?.(true)}");
    expect(source).toContain('testID="shorts-hide-toggle"');
    expect(source).toContain('label="Hide Shorts"');
    expect(source).toContain("onPress={() => props.onToggleEnabled?.(false)}");
    expect(source).toContain("if (!enabled()) return;");
    expect(source).toContain("when={enabled() && !showError() && !isLoading() && !isEmpty() && currentItem() !== null}");
  });
});
