// Pure theme-selection model helpers wrapping ../themes.
// Zero "nsh" imports, zero raw color literals, zero presentational tokens.

import {
  CANONICAL_THEMES,
  COMMUNITY_THEMES,
  type AppearanceMode,
  type ThemeDefinition,
  type ThemeId,
  type ThemeSource,
} from "../themes";

/** Ordered quick-pick themes: the 4 canonical shells plus the signature Blood theme. */
export const QUICK_THEME_IDS: readonly ThemeId[] = [
  "studio",
  "paper",
  "nocturne",
  "sleeve",
  "blood",
];

/** Matte themes use opaque reading surfaces with zero glass blur. */
const MATTE_THEME_IDS: ReadonlySet<ThemeId> = new Set<ThemeId>([
  "paper",
  "daylight-paper",
]);

const QUICK_SOURCE_DEFS: readonly ThemeDefinition[] = [
  ...CANONICAL_THEMES,
  ...COMMUNITY_THEMES,
];

export interface QuickThemeMeta {
  readonly id: ThemeId;
  readonly name: string;
  readonly description: string;
  readonly appearance: AppearanceMode;
  readonly source: ThemeSource;
  readonly hasDark: boolean;
  readonly hasLight: boolean;
  readonly artworkReactive: boolean;
  readonly matte: boolean;
}

function findDefinition(id: ThemeId): ThemeDefinition {
  const definition = QUICK_SOURCE_DEFS.find((theme) => theme.id === id);
  if (!definition) {
    throw new Error(`Missing theme definition for id: ${id}`);
  }
  return definition;
}

function toQuickThemeMeta(definition: ThemeDefinition): QuickThemeMeta {
  return {
    id: definition.id,
    name: definition.name,
    description: definition.description,
    appearance: definition.appearance,
    source: definition.source,
    hasDark: definition.hasDark,
    hasLight: definition.hasLight,
    artworkReactive: definition.artworkReactive,
    matte: isMatteTheme(definition.id),
  };
}

const QUICK_THEMES: readonly QuickThemeMeta[] = QUICK_THEME_IDS.map((id) =>
  toQuickThemeMeta(findDefinition(id)),
);

/** Flips explicit appearance polarity; system resolves to dark on first toggle. */
export function toggleAppearanceMode(mode: AppearanceMode): AppearanceMode {
  return mode === "dark" ? "light" : "dark";
}

/** Returns metadata for the quick-pick themes in QUICK_THEME_IDS order. */
export function getQuickThemes(): readonly QuickThemeMeta[] {
  return QUICK_THEMES;
}

/** Paper and Daylight Paper are matte (no glass blur, opaque surfaces). */
export function isMatteTheme(themeId: ThemeId): boolean {
  return MATTE_THEME_IDS.has(themeId);
}
