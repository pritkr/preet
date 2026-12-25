/**
 * NSH 0.10.0 Theme Gallery view.
 *
 * Displays Preet's canonical themes (Studio, Paper, Nocturne, Sleeve) and
 * community themes (including Blood) with live token-derived swatch previews,
 * category/material filter chips, Dark/Light polarity toggle, and a quick
 * Glass On/Off (opaqueFallback) toggle.
 *
 * Design rules:
 * - Zero blur inside cards (no backdropFilter / glassEffect).
 * - Zero raw color literals; semantic tokens only.
 * - Zero React key props; numberOfLines inside style only; accessibilityLabel.
 */

import { Scroll, signal, Text, View } from "nsh";
import { parseColorToRgba } from "../../kawarp_shader";
import { isMatteTheme } from "../../model/theme_model";
import {
  CANONICAL_THEMES,
  COMMUNITY_THEMES,
  type AppearanceMode,
  type EditorialPaletteId,
  type ResolvedTheme,
  type ThemeDefinition,
  type ThemeId,
} from "../../themes";
import { buildResolvedTheme } from "../materials/glass_policy";

export type ThemeGalleryFilter =
  | "all"
  | "canonical"
  | "community"
  | "frosted"
  | "matte";

export interface ThemeGalleryViewProps {
  readonly theme: ResolvedTheme;
  readonly activeThemeId: ThemeId;
  readonly appearanceMode: AppearanceMode;
  readonly opaqueFallback: boolean;
  readonly allowAmbient?: boolean;
  readonly artworkPaletteId?: EditorialPaletteId | null;
  readonly reducedMotion?: boolean;
  readonly filter?: ThemeGalleryFilter;
  readonly onFilterChange?: (filter: ThemeGalleryFilter) => void;
  readonly onSelectTheme: (id: ThemeId) => void;
  readonly onTogglePolarity: () => void;
  readonly onToggleOpaqueFallback: () => void;
}

const FILTER_CHIPS: readonly { readonly id: ThemeGalleryFilter; readonly label: string }[] = [
  { id: "all", label: "All" },
  { id: "canonical", label: "Canonical" },
  { id: "community", label: "Community" },
  { id: "frosted", label: "Frosted" },
  { id: "matte", label: "Matte" },
];

function isCardMatte(def: ThemeDefinition): boolean {
  return isMatteTheme(def.id) || !def.preset.glass.enabled;
}

function matchesFilter(
  def: ThemeDefinition,
  filter: ThemeGalleryFilter,
  group: "canonical" | "community",
): boolean {
  switch (filter) {
    case "all":
      return true;
    case "canonical":
      return group === "canonical";
    case "community":
      return group === "community";
    case "frosted":
      return !isCardMatte(def);
    case "matte":
      return isCardMatte(def);
  }
}

function polaritySupportLabel(def: ThemeDefinition): string {
  if (def.hasDark && def.hasLight) return "Dual";
  if (def.hasDark) return "Dark only";
  return "Light only";
}

function previewPolarityForTheme(
  def: ThemeDefinition,
  currentMode: AppearanceMode,
  fallbackPolarity: "dark" | "light",
): AppearanceMode {
  const desired = currentMode === "system" ? fallbackPolarity : currentMode;
  if (desired === "dark" && !def.hasDark) return "light";
  if (desired === "light" && !def.hasLight) return "dark";
  return desired;
}

export function ThemeGalleryView(props: ThemeGalleryViewProps) {
  const internalFilter = signal<ThemeGalleryFilter>("all");
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const allowAmbient = props.allowAmbient ?? true;
  const glassActive = allowAmbient && !props.opaqueFallback;

  const currentFilter = (): ThemeGalleryFilter =>
    props.filter ?? internalFilter();

  const setFilter = (next: ThemeGalleryFilter) => {
    if (props.onFilterChange) {
      props.onFilterChange(next);
    } else {
      internalFilter.set(next);
    }
  };

  const controlBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.06 : 0.05);
  const controlBorder = parseColorToRgba(t.tokens.border, isDark ? 0.72 : 0.86);
  const activeBg = parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.22 : 0.14);
  const activeBorder = parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.86 : 0.78);
  const cardSurfaceBg = parseColorToRgba(t.tokens.surface, isDark ? 0.92 : 0.96);
  const cardHoverBg = parseColorToRgba(t.tokens.elevated, isDark ? 0.96 : 0.99);
  const badgeBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.08 : 0.06);

  const countForFilter = (filter: ThemeGalleryFilter): number => {
    const canonicalCount = CANONICAL_THEMES.filter((def) =>
      matchesFilter(def, filter, "canonical"),
    ).length;
    const communityCount = COMMUNITY_THEMES.filter((def) =>
      matchesFilter(def, filter, "community"),
    ).length;
    return canonicalCount + communityCount;
  };

  const renderThemeCard = (
    def: ThemeDefinition,
    group: "canonical" | "community",
  ) => {
    const isActive = def.id === props.activeThemeId;
    const matte = isCardMatte(def);
    const previewMode = previewPolarityForTheme(
      def,
      props.appearanceMode,
      t.polarity,
    );
    const previewTheme = buildResolvedTheme(
      def.id,
      previewMode,
      props.artworkPaletteId ?? def.defaultPaletteId,
      props.opaqueFallback,
      props.reducedMotion ?? false,
    );
    const pt = previewTheme.tokens;

    const swatchColors = [
      { label: "Foundation", color: pt.foundation },
      { label: "Surface", color: pt.surface },
      { label: "Ambient", color: pt.ambient_primary },
      { label: "Accent", color: pt.accent_vivid },
      { label: "Ink", color: pt.ink_active },
    ];

    const isSignatureBlood = def.id === "blood";

    return (
      <View
        testID={`theme-gallery-card-${def.id}`}
        role="button"
        accessibilityLabel={`Select ${def.name} theme (${matte ? "matte" : "frosted"})${isActive ? ", active" : ""}`}
        accessibilityState={{ selected: isActive }}
        onPress={() => props.onSelectTheme(def.id)}
        hoverStyle={{
          backgroundColor: cardHoverBg,
          borderColor: isActive ? t.tokens.accent_vivid : t.tokens.focus,
        }}
        activeStyle={{
          opacity: 0.9,
        }}
        focusVisibleStyle={{
          borderWidth: 2,
          borderColor: t.tokens.focus,
        }}
        style={{
          width: 268,
          flexGrow: 1,
          minWidth: 236,
          maxWidth: 360,
          borderRadius: 16,
          borderWidth: isActive ? 2 : 1,
          borderColor: isActive ? t.tokens.accent_vivid : t.tokens.border,
          backgroundColor: cardSurfaceBg,
          padding: 14,
          gap: 12,
        }}
      >
        {/* Live swatch preview strip built strictly from this theme's resolved tokens */}
        <View
          accessibilityLabel={`${def.name} live color palette preview`}
          style={{
            borderRadius: 12,
            borderWidth: 1,
            borderColor: pt.border,
            backgroundColor: pt.foundation,
            padding: 12,
            gap: 10,
          }}
        >
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
            }}
          >
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
              }}
            >
              {swatchColors.map((swatch) => (
                <View
                  accessibilityLabel={`${def.name} ${swatch.label} swatch`}
                  style={{
                    width: 16,
                    height: 16,
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: pt.border,
                    backgroundColor: swatch.color,
                  }}
                />
              ))}
            </View>
            <View
              style={{
                paddingLeft: 7,
                paddingRight: 7,
                paddingTop: 2,
                paddingBottom: 2,
                borderRadius: 999,
                backgroundColor: pt.surface,
                borderWidth: 1,
                borderColor: pt.border,
              }}
            >
              <Text
                style={{
                  fontSize: 10,
                  fontWeight: "600",
                  color: pt.ink_near,
                  numberOfLines: 1,
                }}
              >
                {polaritySupportLabel(def)}
              </Text>
            </View>
          </View>

          <View
            style={{
              borderRadius: 8,
              backgroundColor: pt.surface,
              borderWidth: 1,
              borderColor: pt.border,
              paddingLeft: 10,
              paddingRight: 10,
              paddingTop: 7,
              paddingBottom: 7,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1, minWidth: 0 }}>
              <View
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: 4,
                  backgroundColor: pt.accent_vivid,
                }}
              />
              <Text
                style={{
                  fontSize: 11,
                  fontWeight: "600",
                  color: pt.ink_active,
                  numberOfLines: 1,
                }}
              >
                {def.name}
              </Text>
            </View>
            <Text
              style={{
                fontSize: 10,
                fontWeight: "500",
                color: pt.ink_distant,
                numberOfLines: 1,
              }}
            >
              {def.preset.immersive.bg_mode}
            </Text>
          </View>
        </View>

        {/* Card title + badges */}
        <View style={{ gap: 6 }}>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
            }}
          >
            <Text
              style={{
                flex: 1,
                fontSize: 15,
                fontWeight: "700",
                color: t.tokens.ink_active,
                numberOfLines: 1,
              }}
            >
              {def.name}
            </Text>

            {isActive ? (
              <View
                testID={`theme-gallery-active-${def.id}`}
                style={{
                  paddingLeft: 8,
                  paddingRight: 8,
                  paddingTop: 2,
                  paddingBottom: 2,
                  borderRadius: 999,
                  backgroundColor: activeBg,
                  borderWidth: 1,
                  borderColor: activeBorder,
                }}
              >
                <Text
                  style={{
                    fontSize: 10,
                    fontWeight: "700",
                    color: t.tokens.accent_vivid,
                    numberOfLines: 1,
                  }}
                >
                  Active
                </Text>
              </View>
            ) : null}
          </View>

          <Text
            style={{
              fontSize: 12,
              lineHeight: 17,
              color: t.tokens.ink_near,
              numberOfLines: 2,
            }}
          >
            {def.description}
          </Text>
        </View>

        {/* Material & source metadata row */}
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 6,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <View
              testID={`theme-gallery-material-${def.id}`}
              style={{
                paddingLeft: 8,
                paddingRight: 8,
                paddingTop: 3,
                paddingBottom: 3,
                borderRadius: 999,
                backgroundColor: matte
                  ? badgeBg
                  : parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.16 : 0.10),
                borderWidth: 1,
                borderColor: matte ? controlBorder : activeBorder,
              }}
            >
              <Text
                style={{
                  fontSize: 10,
                  fontWeight: "600",
                  color: matte ? t.tokens.ink_near : t.tokens.accent_vivid,
                  numberOfLines: 1,
                }}
              >
                {matte ? "Matte" : "Frosted"}
              </Text>
            </View>

            <View
              style={{
                paddingLeft: 8,
                paddingRight: 8,
                paddingTop: 3,
                paddingBottom: 3,
                borderRadius: 999,
                backgroundColor: badgeBg,
                borderWidth: 1,
                borderColor: controlBorder,
              }}
            >
              <Text
                style={{
                  fontSize: 10,
                  fontWeight: "600",
                  color: t.tokens.ink_distant,
                  numberOfLines: 1,
                }}
              >
                {isSignatureBlood
                  ? "Signature"
                  : group === "canonical"
                    ? "Canonical"
                    : "Community"}
              </Text>
            </View>
          </View>

          <Text
            style={{
              fontSize: 11,
              color: t.tokens.ink_distant,
              numberOfLines: 1,
            }}
          >
            {def.author}
          </Text>
        </View>
      </View>
    );
  };

  const renderSection = (
    title: string,
    subtitle: string,
    defs: readonly ThemeDefinition[],
    group: "canonical" | "community",
  ) => {
    const visible = defs.filter((def) => matchesFilter(def, currentFilter(), group));
    if (visible.length === 0) return null;

    return (
      <View
        testID={`theme-gallery-section-${group}`}
        style={{ gap: 12 }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "baseline",
            justifyContent: "space-between",
            gap: 12,
            flexWrap: "wrap",
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "baseline", gap: 8 }}>
            <Text
              style={{
                fontSize: 16,
                fontWeight: "700",
                color: t.tokens.ink_active,
                numberOfLines: 1,
              }}
            >
              {title}
            </Text>
            <Text
              style={{
                fontSize: 12,
                color: t.tokens.ink_distant,
                numberOfLines: 1,
              }}
            >
              {visible.length}
            </Text>
          </View>
          <Text
            style={{
              fontSize: 12,
              color: t.tokens.ink_distant,
              numberOfLines: 1,
            }}
          >
            {subtitle}
          </Text>
        </View>

        <View
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            gap: 14,
          }}
        >
          {visible.map((def) => renderThemeCard(def, group))}
        </View>
      </View>
    );
  };

  const totalVisible = countForFilter(currentFilter());

  return (
    <Scroll
      testID="theme-gallery-view"
      accessibilityLabel="Theme Gallery"
      style={{ flex: 1 }}
    >
      <View
        style={{
          padding: 20,
          gap: 20,
          paddingBottom: 36,
        }}
      >
      {/* Header & global appearance toggles */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "flex-start",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 14,
        }}
      >
        <View style={{ gap: 4, flex: 1, minWidth: 220 }}>
          <Text
            style={{
              fontSize: 24,
              fontWeight: "700",
              color: t.tokens.ink_active,
              letterSpacing: -0.3,
              numberOfLines: 1,
            }}
          >
            Theme Gallery
          </Text>
          <Text
            style={{
              fontSize: 13,
              color: t.tokens.ink_near,
              numberOfLines: 2,
            }}
          >
            {totalVisible} themes available · Active: {t.theme.name} ({isDark ? "Dark" : "Light"}
            {props.opaqueFallback ? ", Glass Off" : ", Glass On"})
          </Text>
        </View>

        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 8,
          }}
        >
          <View
            testID="theme-gallery-polarity-toggle"
            role="button"
            accessibilityLabel={`Switch appearance polarity to ${isDark ? "light" : "dark"} mode`}
            accessibilityState={{ selected: isDark }}
            onPress={props.onTogglePolarity}
            hoverStyle={{ borderColor: t.tokens.focus }}
            activeStyle={{ opacity: 0.86 }}
            focusVisibleStyle={{ borderWidth: 2, borderColor: t.tokens.focus }}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              paddingLeft: 12,
              paddingRight: 12,
              paddingTop: 8,
              paddingBottom: 8,
              borderRadius: 10,
              borderWidth: 1,
              borderColor: controlBorder,
              backgroundColor: controlBg,
            }}
          >
            <View
              style={{
                width: 8,
                height: 8,
                borderRadius: 4,
                backgroundColor: isDark ? t.tokens.accent_vivid : t.tokens.ink_active,
              }}
            />
            <Text
              style={{
                fontSize: 12,
                fontWeight: "600",
                color: t.tokens.ink_active,
                numberOfLines: 1,
              }}
            >
              {isDark ? "Dark Mode" : "Light Mode"}
            </Text>
          </View>

          <View
            testID="theme-gallery-glass-toggle"
            role="button"
            accessibilityLabel={
              props.opaqueFallback
                ? "Turn frosted glass on"
                : "Turn frosted glass off"
            }
            accessibilityState={{ selected: glassActive }}
            onPress={props.onToggleOpaqueFallback}
            hoverStyle={{ borderColor: t.tokens.focus }}
            activeStyle={{ opacity: 0.86 }}
            focusVisibleStyle={{ borderWidth: 2, borderColor: t.tokens.focus }}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              paddingLeft: 12,
              paddingRight: 12,
              paddingTop: 8,
              paddingBottom: 8,
              borderRadius: 10,
              borderWidth: 1,
              borderColor: glassActive ? activeBorder : controlBorder,
              backgroundColor: glassActive ? activeBg : controlBg,
            }}
          >
            <Text
              style={{
                fontSize: 12,
                fontWeight: "600",
                color: glassActive ? t.tokens.accent_vivid : t.tokens.ink_near,
                numberOfLines: 1,
              }}
            >
              {props.opaqueFallback ? "Glass Off" : "Glass On"}
            </Text>
          </View>
        </View>
      </View>

      {/* Filter chips */}
      <View
        testID="theme-gallery-filters"
        accessibilityLabel="Filter themes"
        style={{
          flexDirection: "row",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 8,
        }}
      >
        {FILTER_CHIPS.map((chip) => {
          const selected = currentFilter() === chip.id;
          const chipCount = countForFilter(chip.id);
          return (
            <View
              testID={`theme-gallery-filter-${chip.id}`}
              role="button"
              accessibilityLabel={`Filter by ${chip.label} (${chipCount})`}
              accessibilityState={{ selected }}
              onPress={() => setFilter(chip.id)}
              hoverStyle={{
                borderColor: selected ? t.tokens.accent_vivid : t.tokens.focus,
              }}
              activeStyle={{ opacity: 0.86 }}
              focusVisibleStyle={{ borderWidth: 2, borderColor: t.tokens.focus }}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                paddingLeft: 12,
                paddingRight: 12,
                paddingTop: 7,
                paddingBottom: 7,
                borderRadius: 999,
                borderWidth: 1,
                borderColor: selected ? activeBorder : controlBorder,
                backgroundColor: selected ? activeBg : controlBg,
              }}
            >
              <Text
                style={{
                  fontSize: 12,
                  fontWeight: selected ? "700" : "500",
                  color: selected ? t.tokens.accent_vivid : t.tokens.ink_near,
                  numberOfLines: 1,
                }}
              >
                {chip.label}
              </Text>
              <Text
                style={{
                  fontSize: 11,
                  fontWeight: "600",
                  color: selected ? t.tokens.accent_vivid : t.tokens.ink_distant,
                  numberOfLines: 1,
                }}
              >
                {chipCount}
              </Text>
            </View>
          );
        })}
      </View>

      {/* Sections */}
      {renderSection(
        "Canonical Themes",
        "Built-in Preet shells tuned for editorial contrast",
        CANONICAL_THEMES,
        "canonical",
      )}

      {renderSection(
        "Community Themes",
        "Includes signature Blood and community presets",
        COMMUNITY_THEMES,
        "community",
      )}

      {totalVisible === 0 ? (
        <View
          testID="theme-gallery-empty"
          style={{
            borderRadius: 14,
            borderWidth: 1,
            borderColor: t.tokens.border,
            backgroundColor: cardSurfaceBg,
            padding: 24,
            alignItems: "center",
            gap: 6,
          }}
        >
          <Text
            style={{
              fontSize: 14,
              fontWeight: "600",
              color: t.tokens.ink_active,
            }}
          >
            No themes match this filter
          </Text>
          <Text
            style={{
              fontSize: 12,
              color: t.tokens.ink_distant,
            }}
          >
            Try switching back to All to browse every canonical and community theme.
          </Text>
        </View>
      ) : null}
      </View>
    </Scroll>
  );
}
