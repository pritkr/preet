import { describe, expect, test } from "bun:test";
import {
  isHardwareMediaKey,
  resolveShortcut,
  SHORTCUT_REFERENCE,
  type ShortcutAction,
} from "./shortcuts";

describe("resolveShortcut", () => {
  test("maps Cmd/Ctrl+F to focus_search even while typing", () => {
    expect(resolveShortcut({ key: "f", meta: true })).toBe("focus_search");
    expect(resolveShortcut({ key: "F", ctrl: true })).toBe("focus_search");
    expect(resolveShortcut({ key: "f", meta: true, isTextInputFocused: true })).toBe("focus_search");
    expect(resolveShortcut({ key: "f", ctrl: true, shift: true })).toBe("focus_search");
    expect(resolveShortcut({ key: "f" })).toBe("toggle_stage");
  });

  test("maps Cmd/Ctrl+K to open_palette even while typing and case-insensitively", () => {
    expect(resolveShortcut({ key: "k", meta: true })).toBe("open_palette");
    expect(resolveShortcut({ key: "K", ctrl: true })).toBe("open_palette");
    expect(resolveShortcut({ key: "k", meta: true, isTextInputFocused: true })).toBe("open_palette");
    expect(resolveShortcut({ key: "K", ctrl: true, isTextInputFocused: true })).toBe("open_palette");
    expect(resolveShortcut({ key: "k", meta: true, shift: true })).toBe("open_palette");
    expect(resolveShortcut({ key: "k" })).toBe("toggle_play");
    expect(resolveShortcut({ key: "K" })).toBe("toggle_play");
    expect(resolveShortcut({ key: "k", isTextInputFocused: true })).toBeNull();
    expect(resolveShortcut({ key: "k", alt: true })).toBeNull();
  });

  test("maps bare K to toggle_play (YouTube J/K/L transport) without meta/ctrl/alt", () => {
    expect(resolveShortcut({ key: "k" })).toBe("toggle_play");
    expect(resolveShortcut({ key: "K" })).toBe("toggle_play");
    expect(resolveShortcut({ key: "k", shift: true })).toBe("toggle_play");
    expect(resolveShortcut({ key: "k", meta: true })).toBe("open_palette");
    expect(resolveShortcut({ key: "k", ctrl: true })).toBe("open_palette");
    expect(resolveShortcut({ key: "k", alt: true })).toBeNull();
    expect(resolveShortcut({ key: "k", isTextInputFocused: true })).toBeNull();
    expect(resolveShortcut({ key: "K", isTextInputFocused: true })).toBeNull();
  });

  test("maps C to toggle_captions outside text inputs", () => {
    expect(resolveShortcut({ key: "c" })).toBe("toggle_captions");
    expect(resolveShortcut({ key: "C" })).toBe("toggle_captions");
    expect(resolveShortcut({ key: "c", shift: true })).toBe("toggle_captions");
    expect(resolveShortcut({ key: "c", isTextInputFocused: true })).toBeNull();
    expect(resolveShortcut({ key: "c", meta: true })).toBeNull();
    expect(resolveShortcut({ key: "c", ctrl: true })).toBeNull();
    expect(resolveShortcut({ key: "c", alt: true })).toBeNull();
  });

  test("maps < and > plus Shift+, / Shift+. to speed_down and speed_up", () => {
    expect(resolveShortcut({ key: "<" })).toBe("speed_down");
    expect(resolveShortcut({ key: "<", shift: true })).toBe("speed_down");
    expect(resolveShortcut({ key: ">" })).toBe("speed_up");
    expect(resolveShortcut({ key: ">", shift: true })).toBe("speed_up");
    expect(resolveShortcut({ key: ",", shift: true })).toBe("speed_down");
    expect(resolveShortcut({ key: ".", shift: true })).toBe("speed_up");
    expect(resolveShortcut({ key: "," })).toBeNull();
    expect(resolveShortcut({ key: "." })).toBeNull();
    expect(resolveShortcut({ key: "<", isTextInputFocused: true })).toBeNull();
    expect(resolveShortcut({ key: ">", isTextInputFocused: true })).toBeNull();
    expect(resolveShortcut({ key: ",", shift: true, isTextInputFocused: true })).toBeNull();
    expect(resolveShortcut({ key: ".", shift: true, isTextInputFocused: true })).toBeNull();
    expect(resolveShortcut({ key: "<", meta: true })).toBeNull();
    expect(resolveShortcut({ key: ">", ctrl: true })).toBeNull();
    expect(resolveShortcut({ key: ">", alt: true })).toBeNull();
    expect(resolveShortcut({ key: ",", shift: true, meta: true })).toBe("settings");
  });

  test("maps Cmd/Ctrl+, to settings even while typing", () => {
    expect(resolveShortcut({ key: ",", meta: true })).toBe("settings");
    expect(resolveShortcut({ key: ",", ctrl: true })).toBe("settings");
    expect(resolveShortcut({ key: ",", meta: true, isTextInputFocused: true })).toBe("settings");
    expect(resolveShortcut({ key: "," })).toBeNull();
  });

  test("maps / to focus_search only outside text inputs and without meta/ctrl/alt", () => {
    expect(resolveShortcut({ key: "/" })).toBe("focus_search");
    expect(resolveShortcut({ key: "/", shift: true })).toBe("focus_search");
    expect(resolveShortcut({ key: "/", isTextInputFocused: true })).toBeNull();
    expect(resolveShortcut({ key: "/", meta: true })).toBeNull();
    expect(resolveShortcut({ key: "/", ctrl: true })).toBeNull();
    expect(resolveShortcut({ key: "/", alt: true })).toBeNull();
  });

  test("maps Escape to dismiss_overlay even while typing and ignores modifiers", () => {
    expect(resolveShortcut({ key: "Escape" })).toBe("dismiss_overlay");
    expect(resolveShortcut({ key: "esc" })).toBe("dismiss_overlay");
    expect(resolveShortcut({ key: "ESCAPE", isTextInputFocused: true })).toBe("dismiss_overlay");
    expect(resolveShortcut({ key: "Escape", meta: true, alt: true })).toBe("dismiss_overlay");
    expect(resolveShortcut({ key: "Escape", ctrl: true, isTextInputFocused: true })).toBe("dismiss_overlay");
  });

  test("maps every single-key action case-insensitively", () => {
    expect(resolveShortcut({ key: " " })).toBe("toggle_play");
    expect(resolveShortcut({ key: "space" })).toBe("toggle_play");
    expect(resolveShortcut({ key: "Space" })).toBe("toggle_play");
    expect(resolveShortcut({ key: "SPACEBAR" })).toBe("toggle_play");
    expect(resolveShortcut({ key: "j" })).toBe("seek_back");
    expect(resolveShortcut({ key: "J" })).toBe("seek_back");
    expect(resolveShortcut({ key: "l" })).toBe("seek_forward");
    expect(resolveShortcut({ key: "L" })).toBe("seek_forward");
    expect(resolveShortcut({ key: "m" })).toBe("toggle_mute");
    expect(resolveShortcut({ key: "M" })).toBe("toggle_mute");
    expect(resolveShortcut({ key: "q" })).toBe("toggle_queue");
    expect(resolveShortcut({ key: "Q" })).toBe("toggle_queue");
    expect(resolveShortcut({ key: "n" })).toBe("next_track");
    expect(resolveShortcut({ key: "N" })).toBe("next_track");
    expect(resolveShortcut({ key: "p" })).toBe("prev_track");
    expect(resolveShortcut({ key: "P" })).toBe("prev_track");
    expect(resolveShortcut({ key: "y" })).toBe("toggle_lyrics");
    expect(resolveShortcut({ key: "Y" })).toBe("toggle_lyrics");
    expect(resolveShortcut({ key: "f" })).toBe("toggle_stage");
    expect(resolveShortcut({ key: "F" })).toBe("toggle_stage");
    expect(resolveShortcut({ key: "h" })).toBe("toggle_like");
    expect(resolveShortcut({ key: "H" })).toBe("toggle_like");
    expect(resolveShortcut({ key: "k" })).toBe("toggle_play");
    expect(resolveShortcut({ key: "K" })).toBe("toggle_play");
    expect(resolveShortcut({ key: "c" })).toBe("toggle_captions");
    expect(resolveShortcut({ key: "C" })).toBe("toggle_captions");
    expect(resolveShortcut({ key: "<" })).toBe("speed_down");
    expect(resolveShortcut({ key: ">" })).toBe("speed_up");
  });

  test("locks the global shortcut map for Cmd+K, lyrics, stage and like", () => {
    const expected: ReadonlyArray<[ShortcutAction, { key: string; meta?: boolean; ctrl?: boolean }]> = [
      ["open_palette", { key: "k", meta: true }],
      ["open_palette", { key: "k", ctrl: true }],
      ["toggle_lyrics", { key: "y" }],
      ["toggle_stage", { key: "f" }],
      ["toggle_like", { key: "h" }],
    ];
    for (const [action, input] of expected) {
      expect(resolveShortcut(input)).toBe(action);
      expect(resolveShortcut({ ...input, key: input.key.toUpperCase() })).toBe(action);
    }
  });

  test("maps [ and ] to prev_chapter and next_chapter outside text inputs", () => {
    expect(resolveShortcut({ key: "[" })).toBe("prev_chapter");
    expect(resolveShortcut({ key: "]" })).toBe("next_chapter");
    expect(resolveShortcut({ key: "[", shift: true })).toBe("prev_chapter");
    expect(resolveShortcut({ key: "]", shift: true })).toBe("next_chapter");
    expect(resolveShortcut({ key: "[", isTextInputFocused: true })).toBeNull();
    expect(resolveShortcut({ key: "]", isTextInputFocused: true })).toBeNull();
    expect(resolveShortcut({ key: "[", meta: true })).toBeNull();
    expect(resolveShortcut({ key: "]", ctrl: true })).toBeNull();
    expect(resolveShortcut({ key: "[", alt: true })).toBeNull();
    expect(resolveShortcut({ key: "]", alt: true })).toBeNull();
  });

  test("core media navigation map (/, Space, J/K/L, M, F, C, </>, [/]) has zero collisions", () => {
    const coreBindings: ReadonlyArray<[string, ShortcutAction]> = [
      ["/", "focus_search"],
      [" ", "toggle_play"],
      ["j", "seek_back"],
      ["k", "toggle_play"],
      ["l", "seek_forward"],
      ["m", "toggle_mute"],
      ["f", "toggle_stage"],
      ["c", "toggle_captions"],
      ["<", "speed_down"],
      [">", "speed_up"],
      ["[", "prev_chapter"],
      ["]", "next_chapter"],
    ];
    const seenKeys = new Set<string>();
    for (const [key, expectedAction] of coreBindings) {
      expect(seenKeys.has(key)).toBe(false);
      seenKeys.add(key);
      expect(resolveShortcut({ key })).toBe(expectedAction);
      expect(resolveShortcut({ key, isTextInputFocused: true })).toBeNull();
    }
    expect(seenKeys.size).toBe(12);
    // Modified forms never collide with bare playback keys.
    expect(resolveShortcut({ key: "f", meta: true })).toBe("focus_search");
    expect(resolveShortcut({ key: "k", meta: true })).toBe("open_palette");
    expect(resolveShortcut({ key: ",", meta: true })).toBe("settings");
  });

  test("all 28 actions are reachable and unique", () => {
    const actions = new Set<ShortcutAction>([
      resolveShortcut({ key: "f", meta: true })!,
      resolveShortcut({ key: ",", ctrl: true })!,
      resolveShortcut({ key: " " })!,
      resolveShortcut({ key: "k" })!,
      resolveShortcut({ key: "j" })!,
      resolveShortcut({ key: "l" })!,
      resolveShortcut({ key: "m" })!,
      resolveShortcut({ key: "q" })!,
      resolveShortcut({ key: "c" })!,
      resolveShortcut({ key: "<" })!,
      resolveShortcut({ key: ">" })!,
      resolveShortcut({ key: "[" })!,
      resolveShortcut({ key: "]" })!,
      resolveShortcut({ key: "Escape" })!,
      resolveShortcut({ key: "k", meta: true })!,
      resolveShortcut({ key: "n" })!,
      resolveShortcut({ key: "p" })!,
      resolveShortcut({ key: "y" })!,
      resolveShortcut({ key: "f" })!,
      resolveShortcut({ key: "h" })!,
      resolveShortcut({ key: "MediaPlayPause" })!,
      resolveShortcut({ key: "MediaTrackNext" })!,
      resolveShortcut({ key: "MediaTrackPrevious" })!,
      resolveShortcut({ key: "MediaStop" })!,
      resolveShortcut({ key: "AudioVolumeUp" })!,
      resolveShortcut({ key: "AudioVolumeDown" })!,
      resolveShortcut({ key: "AudioVolumeMute" })!,
      resolveShortcut({ key: "ArrowUp", alt: true })!,
      resolveShortcut({ key: "ArrowDown", alt: true })!,
    ]);
    expect(actions.size).toBe(28);
    expect(resolveShortcut({ key: "/" })).toBe("focus_search");
    const expected = new Set<ShortcutAction>([
      "focus_search",
      "settings",
      "toggle_play",
      "seek_back",
      "seek_forward",
      "toggle_mute",
      "toggle_queue",
      "dismiss_overlay",
      "open_palette",
      "next_track",
      "prev_track",
      "toggle_lyrics",
      "toggle_stage",
      "toggle_like",
      "toggle_captions",
      "speed_down",
      "speed_up",
      "prev_chapter",
      "next_chapter",
      "media_play_pause",
      "media_next",
      "media_prev",
      "media_stop",
      "volume_up",
      "volume_down",
      "volume_mute",
      "reorder_up",
      "reorder_down",
    ]);
    expect(actions).toEqual(expected);
    expect(SHORTCUT_REFERENCE).toHaveLength(28);
    expect(new Set(SHORTCUT_REFERENCE.map((entry) => entry.action))).toEqual(expected);
    for (const entry of SHORTCUT_REFERENCE) {
      expect(entry.keys.trim().length).toBeGreaterThan(0);
      expect(entry.description.trim().length).toBeGreaterThan(0);
    }
  });

  test("blocks single keys and / while a text input is focused", () => {
    for (const key of [" ", "space", "j", "k", "l", "m", "q", "n", "p", "y", "f", "h", "c", "<", ">", "[", "]", "/"]) {
      expect(resolveShortcut({ key, isTextInputFocused: true })).toBeNull();
    }
    expect(resolveShortcut({ key: ",", shift: true, isTextInputFocused: true })).toBeNull();
    expect(resolveShortcut({ key: ".", shift: true, isTextInputFocused: true })).toBeNull();
  });

  test("blocks single keys and / when meta, ctrl or alt is held", () => {
    for (const key of [" ", "j", "l", "m", "q", "n", "p", "y", "h", "c", "<", ">", "[", "]", "/"]) {
      expect(resolveShortcut({ key, meta: true })).toBeNull();
      expect(resolveShortcut({ key, ctrl: true })).toBeNull();
      expect(resolveShortcut({ key, alt: true })).toBeNull();
    }
    expect(resolveShortcut({ key: "f", alt: true })).toBeNull();
  });

  test("allows shift on single-key shortcuts", () => {
    expect(resolveShortcut({ key: "J", shift: true })).toBe("seek_back");
    expect(resolveShortcut({ key: "K", shift: true })).toBe("toggle_play");
    expect(resolveShortcut({ key: "C", shift: true })).toBe("toggle_captions");
  });

  test("removed keys no longer resolve (no theme hotkeys, no 3/4/5 themes)", () => {
    expect(resolveShortcut({ key: "1" })).toBeNull();
    expect(resolveShortcut({ key: "2" })).toBeNull();
    expect(resolveShortcut({ key: "3" })).toBeNull();
    expect(resolveShortcut({ key: "4" })).toBeNull();
    expect(resolveShortcut({ key: "5" })).toBeNull();
  });

  test("returns null for unknown, empty, padded and non-finite-modifier inputs", () => {
    expect(resolveShortcut({ key: "" })).toBeNull();
    expect(resolveShortcut({ key: "x" })).toBeNull();
    expect(resolveShortcut({ key: "6" })).toBeNull();
    expect(resolveShortcut({ key: " j " })).toBeNull();
    expect(resolveShortcut({ key: "\t" })).toBeNull();
    expect(resolveShortcut({ key: " " , alt: true })).toBeNull();
  });

  test("prototype property names never leak through the lookup", () => {
    expect(resolveShortcut({ key: "__proto__" })).toBeNull();
    expect(resolveShortcut({ key: "constructor" })).toBeNull();
    expect(resolveShortcut({ key: "toString" })).toBeNull();
    expect(resolveShortcut({ key: "hasOwnProperty" })).toBeNull();
    expect(resolveShortcut({ key: "valueOf" })).toBeNull();
    expect(resolveShortcut({ key: "__proto__", meta: true })).toBeNull();
    expect(resolveShortcut({ key: "prototype", ctrl: true })).toBeNull();
  });

  test("hardware media keys fire while typing, with mixed case and with modifiers held", () => {
    const mediaBindings: ReadonlyArray<[string, ShortcutAction]> = [
      ["MediaPlayPause", "media_play_pause"],
      ["MediaTrackNext", "media_next"],
      ["MediaTrackPrevious", "media_prev"],
      ["MediaStop", "media_stop"],
      ["AudioVolumeUp", "volume_up"],
      ["AudioVolumeDown", "volume_down"],
      ["AudioVolumeMute", "volume_mute"],
    ];
    const variants = [
      (key: string) => key,
      (key: string) => key.toLowerCase(),
      (key: string) => key.toUpperCase(),
      (key: string) => key.split("").map((c, i) => (i % 2 === 0 ? c.toUpperCase() : c.toLowerCase())).join(""),
    ];
    for (const [canonical, action] of mediaBindings) {
      for (const variant of variants) {
        const key = variant(canonical);
        expect(resolveShortcut({ key })).toBe(action);
        expect(resolveShortcut({ key, isTextInputFocused: true })).toBe(action);
        expect(resolveShortcut({ key, isTextInputFocused: false })).toBe(action);
        expect(resolveShortcut({ key, meta: true })).toBe(action);
        expect(resolveShortcut({ key, ctrl: true })).toBe(action);
        expect(resolveShortcut({ key, alt: true })).toBe(action);
        expect(resolveShortcut({ key, shift: true })).toBe(action);
        expect(resolveShortcut({ key, meta: true, ctrl: true, alt: true, shift: true, isTextInputFocused: true })).toBe(action);
      }
    }
  });

  test("isHardwareMediaKey identifies hardware media keys case-insensitively", () => {
    for (const key of [
      "MediaPlayPause",
      "mediatracknext",
      "MEDIATRACKPREVIOUS",
      "MediaStop",
      "AudioVolumeUp",
      "audiovolumedown",
      "AUDIOVOLUMEMUTE",
    ]) {
      expect(isHardwareMediaKey(key)).toBe(true);
    }
    for (const key of [
      "",
      " ",
      "j",
      "ArrowUp",
      "ArrowDown",
      "Enter",
      "__proto__",
      "constructor",
      "toString",
      "hasOwnProperty",
      "media_play_pause",
      "AudioVolume",
    ]) {
      expect(isHardwareMediaKey(key)).toBe(false);
    }
  });

  test("maps Alt+ArrowUp/Down to reorder shortcuts outside text inputs", () => {
    expect(resolveShortcut({ key: "ArrowUp", alt: true })).toBe("reorder_up");
    expect(resolveShortcut({ key: "ArrowDown", alt: true })).toBe("reorder_down");
    expect(resolveShortcut({ key: "arrowup", alt: true })).toBe("reorder_up");
    expect(resolveShortcut({ key: "ARROWDOWN", alt: true })).toBe("reorder_down");
    expect(resolveShortcut({ key: "ArrowUp", alt: true, isTextInputFocused: false })).toBe("reorder_up");
    expect(resolveShortcut({ key: "ArrowDown", alt: true, shift: true })).toBe("reorder_down");
  });

  test("blocks Alt+ArrowUp/Down reorder while typing or without exact Alt modifier", () => {
    for (const key of ["ArrowUp", "ArrowDown", "arrowup", "arrowdown"]) {
      expect(resolveShortcut({ key, alt: true, isTextInputFocused: true })).toBeNull();
      expect(resolveShortcut({ key })).toBeNull();
      expect(resolveShortcut({ key, meta: true })).toBeNull();
      expect(resolveShortcut({ key, ctrl: true })).toBeNull();
      expect(resolveShortcut({ key, alt: true, meta: true })).toBeNull();
      expect(resolveShortcut({ key, alt: true, ctrl: true })).toBeNull();
      expect(resolveShortcut({ key, alt: true, meta: true, ctrl: true, isTextInputFocused: false })).toBeNull();
    }
  });
});
