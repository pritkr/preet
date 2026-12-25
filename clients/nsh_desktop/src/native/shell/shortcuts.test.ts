import { describe, expect, test } from "bun:test";
import { resolveShortcut, type ShortcutAction } from "./shortcuts";

describe("resolveShortcut", () => {
  test("maps Cmd+K and Ctrl+K to open_palette regardless of case", () => {
    expect(resolveShortcut({ key: "k", meta: true })).toBe("open_palette");
    expect(resolveShortcut({ key: "K", ctrl: true })).toBe("open_palette");
    expect(resolveShortcut({ key: "k", meta: true, isTextInputFocused: true })).toBe("open_palette");
    expect(resolveShortcut({ key: "k", meta: true, shift: true })).toBe("open_palette");
  });

  test("maps Escape to dismiss_overlay even while typing", () => {
    expect(resolveShortcut({ key: "Escape" })).toBe("dismiss_overlay");
    expect(resolveShortcut({ key: "esc" })).toBe("dismiss_overlay");
    expect(resolveShortcut({ key: "Escape", isTextInputFocused: true })).toBe("dismiss_overlay");
    expect(resolveShortcut({ key: "Escape", meta: true, alt: true })).toBe("dismiss_overlay");
  });

  test("maps all single-key actions case-insensitively", () => {
    expect(resolveShortcut({ key: " " })).toBe("toggle_play");
    expect(resolveShortcut({ key: "Space" })).toBe("toggle_play");
    expect(resolveShortcut({ key: "j" })).toBe("seek_back");
    expect(resolveShortcut({ key: "J" })).toBe("seek_back");
    expect(resolveShortcut({ key: "l" })).toBe("seek_forward");
    expect(resolveShortcut({ key: "L" })).toBe("seek_forward");
    expect(resolveShortcut({ key: "m" })).toBe("toggle_mute");
    expect(resolveShortcut({ key: "M" })).toBe("toggle_mute");
    expect(resolveShortcut({ key: "q" })).toBe("toggle_queue");
    expect(resolveShortcut({ key: "Q" })).toBe("toggle_queue");
  });

  test("maps number keys 1-5 to themes", () => {
    expect(resolveShortcut({ key: "1" })).toBe("theme_studio");
    expect(resolveShortcut({ key: "2" })).toBe("theme_paper");
    expect(resolveShortcut({ key: "3" })).toBe("theme_nocturne");
    expect(resolveShortcut({ key: "4" })).toBe("theme_sleeve");
    expect(resolveShortcut({ key: "5" })).toBe("theme_blood");
  });

  test("all 12 actions are reachable and unique", () => {
    const actions = new Set<ShortcutAction>([
      resolveShortcut({ key: "k", meta: true })!,
      resolveShortcut({ key: " " })!,
      resolveShortcut({ key: "j" })!,
      resolveShortcut({ key: "l" })!,
      resolveShortcut({ key: "m" })!,
      resolveShortcut({ key: "q" })!,
      resolveShortcut({ key: "Escape" })!,
      resolveShortcut({ key: "1" })!,
      resolveShortcut({ key: "2" })!,
      resolveShortcut({ key: "3" })!,
      resolveShortcut({ key: "4" })!,
      resolveShortcut({ key: "5" })!,
    ]);
    expect(actions.size).toBe(12);
  });

  test("blocks single-key shortcuts while a text input is focused", () => {
    for (const key of [" ", "j", "l", "m", "q", "1", "2", "3", "4", "5"]) {
      expect(resolveShortcut({ key, isTextInputFocused: true })).toBeNull();
    }
  });

  test("blocks all single-key shortcuts when meta, ctrl or alt is held", () => {
    for (const key of [" ", "j", "l", "m", "q", "1", "2", "3", "4", "5"]) {
      expect(resolveShortcut({ key, meta: true })).toBeNull();
      expect(resolveShortcut({ key, ctrl: true })).toBeNull();
      expect(resolveShortcut({ key, alt: true })).toBeNull();
    }
  });

  test("edge: modifier and whitespace handling (current behavior)", () => {
    // Alt+K is not gated on alt in the palette branch, unlike single-key actions.
    expect(resolveShortcut({ key: "k", meta: true, alt: true })).toBe("open_palette");
    expect(resolveShortcut({ key: "k", ctrl: true, alt: true, shift: true })).toBe("open_palette");
    // Alt+Space is still blocked; space aliases are case-insensitive via normalizeKey.
    expect(resolveShortcut({ key: " ", alt: true })).toBeNull();
    expect(resolveShortcut({ key: "SPACEBAR" })).toBe("toggle_play");
    // No trimming: padded/whitespace-tab keys do not resolve.
    expect(resolveShortcut({ key: " j " })).toBeNull();
    expect(resolveShortcut({ key: "\t" })).toBeNull();
    // Typing guard blocks single keys but not Escape; Escape ignores modifiers.
    expect(resolveShortcut({ key: "Escape", ctrl: true, isTextInputFocused: true })).toBe("dismiss_overlay");
    expect(resolveShortcut({ key: "k", ctrl: true, isTextInputFocused: true })).toBe("open_palette");
    expect(resolveShortcut({ key: "k", alt: true })).toBeNull();
  });

  test("prototype property names never leak through the lookup", () => {
    // Single-key lookup guards own properties, so inherited Object.prototype
    // keys resolve to null instead of objects/functions.
    expect(resolveShortcut({ key: "__proto__" })).toBeNull();
    expect(resolveShortcut({ key: "constructor" })).toBeNull();
    expect(resolveShortcut({ key: "toString" })).toBeNull();
    expect(resolveShortcut({ key: "hasOwnProperty" })).toBeNull();
    expect(resolveShortcut({ key: "valueOf" })).toBeNull();
  });

  test("allows shift on single-key shortcuts and returns null for unknown keys", () => {
    expect(resolveShortcut({ key: "J", shift: true })).toBe("seek_back");
    expect(resolveShortcut({ key: "x" })).toBeNull();
    expect(resolveShortcut({ key: "6" })).toBeNull();
    expect(resolveShortcut({ key: "k" })).toBeNull();
    expect(resolveShortcut({ key: "" })).toBeNull();
  });
});
