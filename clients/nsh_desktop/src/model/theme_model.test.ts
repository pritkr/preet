import { describe, expect, it } from "bun:test";
import { CANONICAL_THEMES, COMMUNITY_THEMES, type ThemeId } from "../themes";
import {
  QUICK_THEME_IDS,
  getQuickThemes,
  isMatteTheme,
  toggleAppearanceMode,
} from "./theme_model";

describe("quick theme ids", () => {
  it("lists the 4 canonical themes followed by signature blood", () => {
    expect(QUICK_THEME_IDS).toEqual([
      "studio",
      "paper",
      "nocturne",
      "sleeve",
      "blood",
    ]);
  });

  it("has a definition for every quick theme id", () => {
    const known = new Set<string>([
      ...CANONICAL_THEMES.map((theme) => theme.id),
      ...COMMUNITY_THEMES.map((theme) => theme.id),
    ]);
    for (const id of QUICK_THEME_IDS) {
      expect(known.has(id)).toBe(true);
    }
  });
});

describe("getQuickThemes", () => {
  it("returns metadata for all 5 quick themes in order", () => {
    const themes = getQuickThemes();
    expect(themes).toHaveLength(5);
    expect(themes.map((theme) => theme.id)).toEqual([...QUICK_THEME_IDS]);
    expect(themes.map((theme) => theme.name)).toEqual([
      "Studio",
      "Paper",
      "Nocturne",
      "Sleeve",
      "Blood",
    ]);
  });

  it("marks studio, paper, nocturne and sleeve as builtin", () => {
    const themes = getQuickThemes();
    const builtin = themes.slice(0, 4);
    expect(builtin.every((theme) => theme.source === "builtin")).toBe(true);
    expect(builtin.map((theme) => theme.id)).toEqual([
      "studio",
      "paper",
      "nocturne",
      "sleeve",
    ]);
  });

  it("includes the signature blood community theme with full metadata", () => {
    const blood = getQuickThemes().find((theme) => theme.id === "blood");
    expect(blood).toBeDefined();
    expect(blood?.source).toBe("community");
    expect(blood?.name).toBe("Blood");
    expect(blood?.description.length).toBeGreaterThan(0);
    expect(blood?.appearance).toBe("system");
    expect(blood?.hasDark).toBe(true);
    expect(blood?.hasLight).toBe(true);
    expect(blood?.artworkReactive).toBe(true);
    expect(blood?.matte).toBe(false);
  });

  it("exposes complete, non-empty metadata for every quick theme", () => {
    for (const theme of getQuickThemes()) {
      expect(theme.name.length).toBeGreaterThan(0);
      expect(theme.description.length).toBeGreaterThan(0);
      expect(["system", "dark", "light"]).toContain(theme.appearance);
      expect(["builtin", "installed", "community"]).toContain(theme.source);
      expect(theme.hasDark || theme.hasLight).toBe(true);
      expect(typeof theme.artworkReactive).toBe("boolean");
      expect(typeof theme.matte).toBe("boolean");
    }
  });

  it("is pure across calls", () => {
    const first = getQuickThemes();
    const second = getQuickThemes();
    expect(second).toEqual(first);
    expect(second).toBe(first);
  });
});

describe("isMatteTheme", () => {
  it("treats paper and daylight-paper as matte", () => {
    expect(isMatteTheme("paper")).toBe(true);
    expect(isMatteTheme("daylight-paper")).toBe(true);
  });

  it("keeps studio, nocturne, sleeve and blood non-matte", () => {
    expect(isMatteTheme("studio")).toBe(false);
    expect(isMatteTheme("nocturne")).toBe(false);
    expect(isMatteTheme("sleeve")).toBe(false);
    expect(isMatteTheme("blood")).toBe(false);
  });

  it("matches quick theme matte metadata", () => {
    for (const theme of getQuickThemes()) {
      expect(theme.matte).toBe(isMatteTheme(theme.id));
    }
    const matteQuick = getQuickThemes()
      .filter((theme) => theme.matte)
      .map((theme) => theme.id);
    expect(matteQuick).toEqual(["paper"]);
  });

  it("is false for every other known theme id", () => {
    const allIds: ThemeId[] = [
      ...CANONICAL_THEMES.map((theme) => theme.id),
      ...COMMUNITY_THEMES.map((theme) => theme.id),
    ];
    const matte = allIds.filter((id) => isMatteTheme(id));
    expect(matte.sort()).toEqual(["daylight-paper", "paper"]);
  });
});

describe("toggleAppearanceMode", () => {
  it("toggles light and dark both ways", () => {
    expect(toggleAppearanceMode("light")).toBe("dark");
    expect(toggleAppearanceMode("dark")).toBe("light");
  });

  it("resolves system to dark on first toggle", () => {
    expect(toggleAppearanceMode("system")).toBe("dark");
  });

  it("is an involution on explicit polarities", () => {
    expect(toggleAppearanceMode(toggleAppearanceMode("dark"))).toBe("dark");
    expect(toggleAppearanceMode(toggleAppearanceMode("light"))).toBe("light");
  });

  it("never returns system", () => {
    for (const mode of ["system", "dark", "light"] as const) {
      expect(toggleAppearanceMode(mode)).not.toBe("system");
    }
  });
});

describe("edge: immutability and shared references", () => {
  it("returns the same live cached array and meta object identities across calls", () => {
    const a = getQuickThemes();
    const b = getQuickThemes();
    expect(b).toBe(a);
    expect(b[0]).toBe(a[0]);
    // Latent hazard (documented, not asserted as desired): QUICK_THEME_IDS and
    // QUICK_THEMES are plain (unfrozen) module arrays, so a consumer can push/pop
    // or mutate a field and silently poison every later getQuickThemes() call.
    expect(Object.isFrozen(a)).toBe(false);
    expect(Object.isFrozen(QUICK_THEME_IDS)).toBe(false);
  });

  it("keeps the cached list structurally intact when copies are edited", () => {
    const snapshot = getQuickThemes().map((theme) => ({ ...theme }));
    const copy = [...getQuickThemes()];
    copy.pop();
    copy[0] = { ...copy[0], name: "Tampered" };
    expect(getQuickThemes()).toHaveLength(5);
    expect(getQuickThemes()).toEqual(snapshot);
  });

  it("surfaces immutable primitives for ids and enum fields of every quick theme", () => {
    for (const theme of getQuickThemes()) {
      expect(Object.values(theme).every((value) => typeof value !== "object" || value === null)).toBe(true);
    }
  });
});

describe("edge: blood metadata", () => {
  it("appears exactly once, is the only community quick theme, and is dual-polarity", () => {
    const ids = QUICK_THEME_IDS.filter((id) => id === "blood");
    expect(ids).toHaveLength(1);
    const themes = getQuickThemes();
    const blood = themes.filter((theme) => theme.id === "blood");
    expect(blood).toHaveLength(1);
    expect(themes.filter((theme) => theme.source === "community")).toHaveLength(1);
    expect(blood[0].hasDark && blood[0].hasLight).toBe(true);
    expect(blood[0].appearance).toBe("system");
    expect(blood[0].artworkReactive).toBe(true);
    expect(blood[0].matte).toBe(false);
  });

  it("is contributed by the community source yet keeps palette-neutral quick metadata", () => {
    const blood = getQuickThemes().find((theme) => theme.id === "blood");
    expect(blood?.source).toBe("community");
    // QuickThemeMeta deliberately omits schemeOverride / defaultPaletteId; pin the
    // exact shape so adding fields is a conscious choice.
    expect(Object.keys(blood ?? {}).sort()).toEqual([
      "appearance",
      "artworkReactive",
      "description",
      "hasDark",
      "hasLight",
      "id",
      "matte",
      "name",
      "source",
    ]);
  });

  it("matches blood scheme-override polarity coverage in themes.ts", () => {
    const blood = COMMUNITY_THEMES.find((theme) => theme.id === "blood");
    expect(blood?.schemeOverride).toBeDefined();
    expect(Object.keys(blood?.schemeOverride ?? {}).sort()).toEqual(["dark", "light"]);
    const quickBlood = getQuickThemes().find((theme) => theme.id === "blood");
    expect(quickBlood?.hasDark).toBe(blood?.hasDark);
    expect(quickBlood?.hasLight).toBe(blood?.hasLight);
  });
});

describe("edge: matte check and daylight-paper", () => {
  it("treats daylight-paper as matte even though it is not a quick theme", () => {
    expect(QUICK_THEME_IDS).not.toContain("daylight-paper");
    const quickIds = getQuickThemes().map((theme) => theme.id as string);
    expect(quickIds).not.toContain("daylight-paper");
    expect(isMatteTheme("daylight-paper")).toBe(true);
    // Non-failing pin: daylight-paper's definition disables glass, consistent with matte.
    const def = COMMUNITY_THEMES.find((theme) => theme.id === "daylight-paper");
    expect(def?.preset.glass.enabled).toBe(false);
  });

  it("returns false rather than throwing for unknown runtime ids", () => {
    expect(isMatteTheme("no-such-theme" as ThemeId)).toBe(false);
    expect(isMatteTheme("" as ThemeId)).toBe(false);
    expect(isMatteTheme(undefined as unknown as ThemeId)).toBe(false);
  });

  it("is constant across repeated calls", () => {
    for (let i = 0; i < 3; i += 1) {
      expect(isMatteTheme("paper")).toBe(true);
      expect(isMatteTheme("daylight-paper")).toBe(true);
      expect(isMatteTheme("studio")).toBe(false);
    }
  });
});

describe("edge: toggleAppearanceMode extras", () => {
  it("leaves system after one toggle and enters the explicit involution cycle", () => {
    const first = toggleAppearanceMode("system");
    expect(first).toBe("dark");
    expect(toggleAppearanceMode(first)).toBe("light");
    expect(toggleAppearanceMode(toggleAppearanceMode(first))).toBe(first);
  });

  it("coerces unknown runtime values to dark instead of throwing", () => {
    expect(toggleAppearanceMode("auto" as never)).toBe("dark");
    expect(toggleAppearanceMode(undefined as never)).toBe("dark");
    expect(toggleAppearanceMode("DARK" as never)).toBe("dark");
  });
});
