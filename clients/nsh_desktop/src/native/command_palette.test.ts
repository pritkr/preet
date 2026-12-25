import { describe, expect, test } from "bun:test";
import {
  BG_MODE_OPTIONS,
  bgModeToCanonical,
  buildPreetCommandItems,
  filterCommandItems,
  type NativeBgMode,
  type PreetCommandContext,
  type PreetCommandItem,
} from "./command_palette";
import { createStore, mapKeyboardShortcut } from "../state";

const baseCtx: PreetCommandContext = {
  activeRoute: "home",
  activeThemeId: "studio",
  appearanceMode: "dark",
  bgMode: "kawarp",
  playing: false,
  reducedMotion: false,
  opaqueFallback: false,
  queueCount: 3,
  rightPanelOpen: true,
};

describe("BG_MODE_OPTIONS", () => {
  test("defines the four background modes with expected copy", () => {
    expect(BG_MODE_OPTIONS).toEqual([
      {
        id: "kawarp",
        label: "Kawarp Mesh",
        description: "Fluid animated aurora reactive to cover art",
      },
      {
        id: "cover_fullbleed",
        label: "Cover Fullbleed",
        description: "Soft blurred album artwork across the stage",
      },
      {
        id: "accent_gradient",
        label: "Accent Gradient",
        description: "Calm directional gradient from active palette",
      },
      {
        id: "solid",
        label: "Solid Surface",
        description: "Minimal distraction-free matte canvas",
      },
    ]);
  });

  test("converts NativeBgMode snake_case IDs to canonical PascalCase BgMode", () => {
    const cases: Array<[NativeBgMode, string]> = [
      ["kawarp", "Kawarp"],
      ["cover_fullbleed", "CoverFullbleed"],
      ["accent_gradient", "AccentGradient"],
      ["solid", "Solid"],
    ];
    for (const [nativeMode, canonical] of cases) {
      expect(bgModeToCanonical(nativeMode)).toBe(canonical);
    }
  });

  test("maps options one-to-one to distinct canonical modes", () => {
    const ids = BG_MODE_OPTIONS.map((option) => option.id);
    expect(new Set(ids).size).toBe(ids.length);

    const canonical = ids.map((id) => bgModeToCanonical(id));
    expect(new Set(canonical).size).toBe(canonical.length);
    for (const mode of canonical) {
      expect(["Solid", "AccentGradient", "CoverStatic", "CoverFullbleed", "Kawarp"]).toContain(
        mode,
      );
    }
  });

  test("falls back to undefined for unknown, legacy, or non-string runtime inputs", () => {
    const unknownInputs: unknown[] = [
      "unknown",
      "Kawarp",
      "cover_static",
      " cover_fullbleed",
      null,
      undefined,
      0,
      {},
    ];
    for (const raw of unknownInputs) {
      expect(() => bgModeToCanonical(raw as NativeBgMode)).not.toThrow();
      expect(bgModeToCanonical(raw as NativeBgMode)).toBeUndefined();
    }
  });
});

describe("buildPreetCommandItems", () => {
  test("includes all required groups and command IDs with unique IDs", () => {
    const items = buildPreetCommandItems(baseCtx);
    const ids = items.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);

    const groups = new Set(items.map((item) => item.group));
    expect(groups).toEqual(
      new Set([
        "Navigation",
        "Playback",
        "Themes",
        "Appearance",
        "Background Mode",
      ]),
    );

    const expectedIds = [
      "nav:home",
      "nav:search",
      "nav:library",
      "nav:now_playing",
      "nav:lyrics",
      "nav:themes",
      "nav:settings",
      "playback:toggle",
      "playback:next",
      "playback:prev",
      "playback:reset_volume",
      "playback:clear_queue",
      "playback:toggle_rail",
      "theme:studio",
      "theme:paper",
      "theme:nocturne",
      "theme:sleeve",
      "theme:blood",
      "mode:dark",
      "mode:light",
      "toggle:reduced_motion",
      "toggle:opaque_fallback",
      "bg:kawarp",
      "bg:cover_fullbleed",
      "bg:accent_gradient",
      "bg:solid",
    ];
    expect(ids).toEqual(expectedIds);
  });

  test("reflects checked state accurately across all sections", () => {
    const ctx: PreetCommandContext = {
      activeRoute: "lyrics",
      activeThemeId: "nocturne",
      appearanceMode: "light",
      bgMode: "accent_gradient",
      playing: true,
      reducedMotion: true,
      opaqueFallback: true,
      queueCount: 5,
      rightPanelOpen: false,
    };
    const items = buildPreetCommandItems(ctx);
    const checkedIds = items.filter((item) => item.checked).map((item) => item.id);

    expect(checkedIds).toEqual([
      "nav:lyrics",
      "playback:toggle",
      "theme:nocturne",
      "mode:light",
      "toggle:reduced_motion",
      "toggle:opaque_fallback",
      "bg:accent_gradient",
    ]);

    const toggleItem = items.find((item) => item.id === "playback:toggle");
    expect(toggleItem?.label).toBe("Pause Playback");

    const railItem = items.find((item) => item.id === "playback:toggle_rail");
    expect(railItem?.label).toBe("Show Queue Panel");
    expect(railItem?.checked).toBe(false);
  });

  test("disables playback:clear_queue only when queueCount is 0", () => {
    const emptyItems = buildPreetCommandItems({ ...baseCtx, queueCount: 0 });
    expect(
      emptyItems.find((item) => item.id === "playback:clear_queue")?.disabled,
    ).toBe(true);

    const nonEmptyItems = buildPreetCommandItems({ ...baseCtx, queueCount: 1 });
    expect(
      nonEmptyItems.find((item) => item.id === "playback:clear_queue")?.disabled,
    ).toBe(false);
  });

  test("uses accurate lowercase NSH keymap shortcuts matching NativeApp.tsx", () => {
    const items = buildPreetCommandItems(baseCtx);
    const shortcuts = Object.fromEntries(
      items.map((item) => [item.id, item.shortcut ?? null]),
    );

    expect(shortcuts).toEqual({
      "nav:home": null,
      "nav:search": null,
      "nav:library": null,
      "nav:now_playing": null,
      "nav:lyrics": "l",
      "nav:themes": null,
      "nav:settings": null,
      "playback:toggle": "space",
      "playback:next": null,
      "playback:prev": null,
      "playback:reset_volume": "0",
      "playback:clear_queue": null,
      "playback:toggle_rail": "q",
      "theme:studio": "1",
      "theme:paper": "2",
      "theme:nocturne": "3",
      "theme:sleeve": "4",
      "theme:blood": "5",
      "mode:dark": null,
      "mode:light": null,
      "toggle:reduced_motion": null,
      "toggle:opaque_fallback": null,
      "bg:kawarp": null,
      "bg:cover_fullbleed": null,
      "bg:accent_gradient": null,
      "bg:solid": null,
    });

    for (const item of items) {
      if (item.shortcut !== null && item.shortcut !== undefined) {
        expect(item.shortcut).toBe(item.shortcut.toLowerCase());
      }
    }
  });

  test("keeps non-null shortcuts unique, non-empty, trimmed, and whitespace-free", () => {
    const items = buildPreetCommandItems(baseCtx);
    const shortcuts = items
      .map((item) => item.shortcut)
      .filter((shortcut): shortcut is string => typeof shortcut === "string");

    expect(shortcuts.length).toBeGreaterThan(0);
    expect(new Set(shortcuts).size).toBe(shortcuts.length);
    for (const shortcut of shortcuts) {
      expect(shortcut.length).toBeGreaterThan(0);
      expect(shortcut).toBe(shortcut.trim());
      expect(shortcut).toBe(shortcut.toLowerCase());
      expect(shortcut).not.toMatch(/\s/);
    }
  });

  test("includes 'mode' keyword on all background-mode items", () => {
    const items = buildPreetCommandItems(baseCtx);
    const bgItems = items.filter((item) => item.id.startsWith("bg:"));
    expect(bgItems.length).toBe(BG_MODE_OPTIONS.length);
    for (const item of bgItems) {
      expect(item.keywords).toContain("mode");
    }
  });
});

describe("filterCommandItems", () => {
  test("returns a shallow copy when query is empty or whitespace", () => {
    const items = buildPreetCommandItems(baseCtx);
    for (const query of ["", " ", "   ", "\t", "\n\t "]) {
      const filtered = filterCommandItems(items, query);
      expect(filtered).toEqual(items);
      expect(filtered).not.toBe(items);
    }
  });

  test("trims surrounding whitespace before matching", () => {
    const items = buildPreetCommandItems(baseCtx);
    for (const query of ["  kAwArP  ", "\tkawarp\n", " kawarp\t"]) {
      expect(filterCommandItems(items, query).map((item) => item.id)).toEqual([
        "bg:kawarp",
      ]);
    }
  });

  test("matches case-insensitively on label, group, and keywords", () => {
    const items = buildPreetCommandItems(baseCtx);

    const byLabel = filterCommandItems(items, "kAWaRp");
    expect(byLabel.map((item) => item.id)).toEqual(["bg:kawarp"]);

    const byGroup = filterCommandItems(items, "THEMES");
    expect(byGroup.map((item) => item.id)).toEqual([
      "nav:themes",
      "theme:studio",
      "theme:paper",
      "theme:nocturne",
      "theme:sleeve",
      "theme:blood",
    ]);

    const byKeyword = filterCommandItems(items, "A11Y");
    expect(byKeyword.map((item) => item.id)).toEqual([
      "toggle:reduced_motion",
      "toggle:opaque_fallback",
    ]);

    expect(filterCommandItems(items, "no-such-command")).toEqual([]);
  });

  test("preserves source order instead of ranking exact/prefix matches first", () => {
    const items = buildPreetCommandItems(baseCtx);
    const solid = filterCommandItems(items, "solid");
    // bg:solid matches "solid" in its label, id, and keywords, but appears after the
    // earlier partial keyword match toggle:opaque_fallback in source order.
    expect(solid.map((item) => item.id)).toEqual([
      "toggle:opaque_fallback",
      "bg:solid",
    ]);
    const indices = solid.map((item) => items.indexOf(item));
    expect(indices).toEqual([...indices].sort((a, b) => a - b));
  });

  test("returns no matches for Devanagari queries against English command metadata", () => {
    const items = buildPreetCommandItems(baseCtx);
    for (const query of ["गीत", "संगीत", "सेटिंग्स", "  गीत  ", "क्", "\u200d"]) {
      expect(filterCommandItems(items, query)).toEqual([]);
    }
  });

  test("matches Devanagari labels, groups, and keywords when present", () => {
    const items = buildPreetCommandItems(baseCtx);
    const hindiItem: PreetCommandItem = {
      id: "test:lyrics-hi",
      label: "गीत दिखाएँ",
      group: "नेविगेशन",
      keywords: ["बोल", "गीत"],
      shortcut: null,
      checked: false,
      disabled: false,
    };
    const withHindi = [...items, hindiItem];

    expect(filterCommandItems(withHindi, "गीत").map((item) => item.id)).toEqual([
      "test:lyrics-hi",
    ]);
    expect(filterCommandItems(withHindi, "गीत दिखाएँ").map((item) => item.id)).toEqual([
      "test:lyrics-hi",
    ]);
    expect(filterCommandItems(withHindi, "  बोल ").map((item) => item.id)).toEqual([
      "test:lyrics-hi",
    ]);
    expect(filterCommandItems(withHindi, "नेवि").map((item) => item.id)).toEqual([
      "test:lyrics-hi",
    ]);
  });

  test("treats regex metacharacters and symbol queries literally", () => {
    const items = buildPreetCommandItems(baseCtx);
    for (const query of [".*", "^", "(", "[", "\\", "??"]) {
      expect(() => filterCommandItems(items, query)).not.toThrow();
      expect(filterCommandItems(items, query)).toEqual([]);
    }
    expect(filterCommandItems(items, "100%").map((item) => item.id)).toEqual([
      "playback:reset_volume",
    ]);
  });

  test("handles empty items list and does not mutate input array", () => {
    expect(filterCommandItems([], "")).toEqual([]);
    expect(filterCommandItems([], "home")).toEqual([]);

    const items = buildPreetCommandItems(baseCtx);
    const originalLength = items.length;
    const copy = filterCommandItems(items, "");
    copy.pop();
    expect(items.length).toBe(originalLength);
  });

  test("returns each item at most once even when label, group, and keywords all match", () => {
    const items = buildPreetCommandItems(baseCtx);
    const matches = filterCommandItems(items, "themes");
    const ids = matches.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test("does not match against command id (label, group, keywords only)", () => {
    const items = buildPreetCommandItems(baseCtx);
    expect(filterCommandItems(items, "nav:home")).toEqual([]);
    expect(filterCommandItems(items, "playback:toggle")).toEqual([]);
    expect(filterCommandItems(items, "bg:kawarp")).toEqual([]);
  });

  test("treats Unicode whitespace (NBSP, ideographic space, BOM) as empty query", () => {
    const items = buildPreetCommandItems(baseCtx);
    for (const query of ["\u00a0", "\u3000", "\ufeff"]) {
      const filtered = filterCommandItems(items, query);
      expect(filtered).toEqual(items);
      expect(filtered).not.toBe(items);
    }
  });

  test("does not Unicode-normalize Devanagari nukta characters (NFC vs NFD)", () => {
    const nfcItem: PreetCommandItem = {
      id: "test:nukta-nfc",
      label: "\u0958\u0932\u092e", // precomposed QA (\u0958) + LA + MA
      group: "परीक्षण",
      keywords: ["\u0958"],
      shortcut: null,
      checked: false,
      disabled: false,
    };
    const nfcQuery = "\u0958";
    const nfdQuery = "\u0915\u093c"; // KA + NUKTA
    expect(filterCommandItems([nfcItem], nfcQuery).map((i) => i.id)).toEqual([
      "test:nukta-nfc",
    ]);
    expect(filterCommandItems([nfcItem], nfdQuery)).toEqual([]);
  });
});

describe("edge-bug characterization (passing tests that pin current defects; flip when fixed)", () => {
  // Fixed: bgModeToCanonical guards own properties so inherited Object.prototype
  // keys ("constructor", "toString", "__proto__", etc.) return undefined.
  test("bgModeToCanonical returns undefined for Object.prototype key inputs", () => {
    for (const key of ["constructor", "toString", "__proto__", "valueOf", "hasOwnProperty"]) {
      expect(bgModeToCanonical(key as NativeBgMode)).toBeUndefined();
    }
  });

  // BUG 2: unknown / canonical-cased / legacy native IDs return undefined despite the
  // non-nullable CanonicalBgMode return type (runtime trap downstream, not a typed fails row).
  test("bgModeToCanonical returns undefined for unknown and legacy cover_static IDs", () => {
    for (const raw of ["cover_static", "CoverStatic", "Kawarp", "kawarp ", "solid\n", ""]) {
      expect(bgModeToCanonical(raw as NativeBgMode)).toBeUndefined();
    }
  });

  // BUG 3: canonical BgMode includes "CoverStatic" but the native table has no entry for it,
  // so the mapping is not surjective and cover_static native state cannot round-trip.
  test("native map cannot reach canonical CoverStatic", () => {
    const reachable = new Set<string>();
    for (const opt of BG_MODE_OPTIONS) {
      reachable.add(bgModeToCanonical(opt.id));
    }
    expect(reachable.has("CoverStatic")).toBe(false);
    expect([...reachable].sort()).toEqual(["AccentGradient", "CoverFullbleed", "Kawarp", "Solid"]);
  });

  // Fixed: advertised shortcut "5" on theme:blood is now bound in mapKeyboardShortcut.
  test("every advertised shortcut is bound in the real global keymap (including theme:blood's \"5\")", () => {
    const items = buildPreetCommandItems(baseCtx);
    const store = createStore();
    const unbound: string[] = [];
    for (const item of items) {
      if (!item.shortcut) continue;
      const key = item.shortcut === "space" ? " " : item.shortcut;
      if (mapKeyboardShortcut(store.getState(), { key }) === null) {
        unbound.push(`${item.id}:${item.shortcut}`);
      }
    }
    expect(unbound).toEqual([]);
    expect(mapKeyboardShortcut(store.getState(), { key: "5" })).toEqual({
      type: "SELECT_THEME",
      themeId: "blood",
    });
  });

  // BUG 5 (secondary): shortcut metadata is display-only for search; filterCommandItems
  // matches label/group/keywords only, so "space" finds nothing and internal double
  // spaces in a query are not collapsed.
  test("filterCommandItems ignores shortcut text and internal whitespace runs", () => {
    const items = buildPreetCommandItems(baseCtx);
    expect(filterCommandItems(items, "space")).toEqual([]);
    expect(filterCommandItems(items, "go  to home")).toEqual([]);
    expect(filterCommandItems(items, "go to home").map((i) => i.id)).toEqual(["nav:home"]);
  });
});
