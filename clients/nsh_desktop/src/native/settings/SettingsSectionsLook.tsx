// Aeri-parity Look & Accounts settings sections: Themes, Appearance, Mini player, Account.
// Semantic tokens only; zero raw hex literals.
import { Image, Text, View, signal } from "nsh";
import { Input } from "nsh/base";
import { parseColorToRgba } from "../../kawarp_shader";
import {
  ALL_THEMES,
  type ResolvedTheme,
  type ThemeDefinition,
  type ThemeFilter,
  type ThemeId,
} from "../../themes";
import type { AuthStatus } from "../../model/v1_contracts";
import type { AppearanceChoice } from "../v1_props";
import { PreetIcon } from "../icons/PreetIcons";
import { getThemePreviewSwatch } from "../materials/glass_policy";
import {
  THEME_CATEGORIES,
  THEMES_CATALOG,
  filterCatalogThemes,
  getCatalogThemePreviewSwatch,
  type CatalogTheme,
  type ThemeCategory,
} from "../materials/themes_catalog";
import {
  DEFAULT_EXTENDED_PREFERENCES,
  type AppearancePreferences,
  type MiniPlayerPreferences,
  type ThemesPreferences,
} from "../../runtime/session_prefs";
import {
  contrastRatio,
  type AnimatedBackgroundPreset,
} from "../materials/dynamic_background_model";
import {
  ACCENT_COLOR_OPTIONS,
  APPEARANCE_MODE_OPTIONS,
  BACKGROUND_PRESET_OPTIONS,
  DEFAULT_ARTWORK_BLEND_PCT,
  DEFAULT_ARTWORK_COLOR_REACTIVE,
  DEFAULT_BACKGROUND_PRESET,
  SETTINGS_BOUNDS,
  THEME_FILTER_OPTIONS,
  filterThemes,
  partitionThemes,
  resolveAppearanceBackgroundPrefs,
  type AppearanceBackgroundPrefs,
} from "./settings_model";
import {
  SettingCard,
  SettingSegmentedRow,
  SettingSelectRow,
  SettingSliderRow,
} from "./SettingsPrimitives";
import {
  AeriStepperRow,
  SettingToggleFeedbackRow,
  ResetAction,
  sectionDiffersFromDefaults,
} from "./SettingsSectionsAudio";

const clean = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

function SwatchDot(props: {
  readonly color: string;
  readonly ringColor: string;
  readonly size?: number;
}) {
  const size = props.size ?? 10;
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: props.color,
        borderWidth: 1,
        borderColor: props.ringColor,
      }}
    />
  );
}

function formatContrastBadge(ink: string, foundation: string): string {
  const ratio = contrastRatio(ink, foundation);
  return `${ratio.toFixed(ratio >= 10 ? 0 : 1)}:1`;
}

function ThemePreviewCard(props: {
  readonly uiTheme: ResolvedTheme;
  readonly definition: ThemeDefinition;
  readonly active: boolean;
  readonly installed: boolean;
  readonly onSelect: (id: ThemeId) => void;
}) {
  const t = props.uiTheme;
  const def = props.definition;
  const swatch = getThemePreviewSwatch(def.id, t.polarity);
  const swatchSecondary = parseColorToRgba(swatch.ink, 0.58);
  const ringColor = parseColorToRgba(t.tokens.ink_active, t.polarity === "dark" ? 0.2 : 0.16);
  const contrastLabel = formatContrastBadge(swatch.ink, swatch.foundation);
  const stateLabel = props.active ? "Active" : props.installed ? "Installed" : "Install";
  return (
    <View
      role="button"
      testID={`theme-card-${def.id}`}
      accessibilityLabel={`${def.name} theme (${stateLabel.toLowerCase()}, ${contrastLabel} contrast)`}
      accessibilityState={{ selected: props.active }}
      onPress={() => props.onSelect(def.id)}
      hoverStyle={{ borderColor: t.tokens.accent_vivid }}
      activeStyle={{ opacity: 0.94 }}
      focusVisibleStyle={{ borderWidth: 1, borderColor: t.tokens.focus }}
      style={{
        width: "31%",
        minWidth: 148,
        minHeight: 44,
        borderRadius: 14,
        borderWidth: props.active ? 2 : 1,
        borderColor: props.active ? t.tokens.accent_vivid : t.tokens.border,
        borderTopColor: props.active
          ? t.tokens.accent_vivid
          : swatch.isMatte
            ? t.tokens.border
            : t.tokens.hairline_top,
        backgroundColor: t.tokens.elevated,
        overflow: "hidden",
        ...(props.active
          ? {
              boxShadow: `0px 4px 16px ${parseColorToRgba(t.tokens.accent_vivid, t.polarity === "dark" ? 0.26 : 0.16)}`,
            }
          : {}),
      }}
    >
      <View
        style={{
          height: 86,
          padding: 10,
          justifyContent: "space-between",
          backgroundColor: swatch.foundation,
          backgroundImage: swatch.isMatte
            ? undefined
            : `linear-gradient(135deg, ${parseColorToRgba(swatch.ambientPrimary, 0.72)} 0%, ${swatch.foundation} 58%, ${parseColorToRgba(swatch.ambientSecondary, 0.68)} 100%)`,
          borderBottomWidth: 1,
          borderBottomColor: parseColorToRgba(swatch.ink, 0.1),
        }}
      >
        <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <View
              style={{
                width: 26,
                height: 26,
                borderRadius: 7,
                backgroundColor: swatch.elevated,
                borderWidth: 1,
                borderColor: parseColorToRgba(swatch.ink, 0.18),
                borderTopColor: swatch.isMatte
                  ? parseColorToRgba(swatch.ink, 0.18)
                  : parseColorToRgba(swatch.ink, 0.28),
              }}
            />
            <View
              style={{
                width: 20,
                height: 20,
                borderRadius: 6,
                backgroundColor: swatch.surface,
                borderWidth: 1,
                borderColor: parseColorToRgba(swatch.ink, 0.14),
              }}
            />
          </View>
          <View
            style={{
              width: 16,
              height: 16,
              borderRadius: 999,
              backgroundColor: swatch.accent,
              borderWidth: 1,
              borderColor: parseColorToRgba(swatch.ink, 0.18),
            }}
          />
        </View>
        <View style={{ gap: 4 }}>
          <View style={{ height: 5, width: "68%", borderRadius: 999, backgroundColor: swatch.ink }} />
          <View style={{ height: 4, width: "44%", borderRadius: 999, backgroundColor: swatchSecondary }} />
        </View>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingTop: 2,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <SwatchDot color={swatch.foundation} ringColor={parseColorToRgba(swatch.ink, 0.3)} size={9} />
            <SwatchDot color={swatch.accent} ringColor={parseColorToRgba(swatch.ink, 0.24)} size={9} />
            <SwatchDot color={swatch.ink} ringColor={parseColorToRgba(swatch.foundation, 0.38)} size={9} />
          </View>
          <Text
            style={{
              fontSize: 10,
              lineHeight: 12,
              fontWeight: "700",
              color: swatch.ink,
              fontVariant: ["tabular-nums"],
            }}
          >
            {swatch.isMatte ? `${contrastLabel} · Matte` : contrastLabel}
          </Text>
        </View>
      </View>
      <View
        style={{
          padding: 10,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          backgroundColor: props.active
            ? parseColorToRgba(t.tokens.accent_vivid, t.polarity === "dark" ? 0.1 : 0.06)
            : "transparent",
        }}
      >
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text
            style={{
              fontSize: 12,
              lineHeight: 16,
              fontWeight: "700",
              color: t.tokens.ink_active,
              numberOfLines: 1,
              textOverflow: "ellipsis",
            }}
          >
            {def.name}
          </Text>
          <Text
            style={{
              fontSize: 11,
              lineHeight: 14,
              color: t.tokens.ink_distant,
              numberOfLines: 1,
              textOverflow: "ellipsis",
            }}
          >
            {stateLabel} · by {def.author}
          </Text>
        </View>
        <If when={props.active}>
          <View
            style={{
              width: 22,
              height: 22,
              borderRadius: 11,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: parseColorToRgba(t.tokens.accent_vivid, 0.18),
              borderWidth: 1,
              borderColor: parseColorToRgba(t.tokens.accent_vivid, 0.4),
            }}
          >
            <PreetIcon name="check" size={12} color={t.tokens.accent_vivid} />
          </View>
        </If>
        <If when={!props.active}>
          <SwatchDot color={swatch.accent} ringColor={ringColor} size={8} />
        </If>
      </View>
    </View>
  );
}

const CATALOG_CATEGORY_LABELS: Readonly<Record<ThemeCategory | "all", string>> = {
  all: "All",
  dark: "Dark",
  light: "Light",
  amoled: "AMOLED",
  warm: "Warm",
  cool: "Cool",
  pastel: "Pastel",
  neon: "Neon",
  vintage: "Vintage",
  "artwork-adaptive": "Artwork-Adaptive",
};

const CATALOG_FILTER_OPTIONS: readonly { readonly value: ThemeCategory | "all"; readonly label: string }[] = [
  { value: "all", label: CATALOG_CATEGORY_LABELS.all },
  ...THEME_CATEGORIES.map((category) => ({
    value: category,
    label: CATALOG_CATEGORY_LABELS[category],
  })),
];

function CatalogThemePreviewCard(props: {
  readonly uiTheme: ResolvedTheme;
  readonly catalogTheme: CatalogTheme;
  readonly active: boolean;
  readonly installed?: boolean;
  readonly onSelect: (theme: CatalogTheme) => void;
}) {
  const t = props.uiTheme;
  const item = props.catalogTheme;
  const swatch = getCatalogThemePreviewSwatch(item);
  const contrastLabel = formatContrastBadge(swatch.ink, swatch.foundation);
  return (
    <View
      role="button"
      testID={`catalog-theme-card-${item.id}`}
      accessibilityLabel={`${item.name} theme (${CATALOG_CATEGORY_LABELS[item.category]}, ${contrastLabel} contrast)${props.installed ? ", installed" : ""}`}
      accessibilityState={{ selected: props.active }}
      onPress={() => props.onSelect(item)}
      hoverStyle={{ borderColor: t.tokens.accent_vivid }}
      activeStyle={{ opacity: 0.94 }}
      focusVisibleStyle={{ borderWidth: 1, borderColor: t.tokens.focus }}
      style={{
        width: "31%",
        minWidth: 156,
        minHeight: 44,
        borderRadius: 14,
        borderWidth: props.active ? 2 : 1,
        borderColor: props.active ? t.tokens.accent_vivid : t.tokens.border,
        borderTopColor: props.active
          ? t.tokens.accent_vivid
          : swatch.isMatte
            ? t.tokens.border
            : t.tokens.hairline_top,
        backgroundColor: t.tokens.elevated,
        overflow: "hidden",
        ...(props.active
          ? {
              boxShadow: `0px 4px 16px ${parseColorToRgba(t.tokens.accent_vivid, t.polarity === "dark" ? 0.26 : 0.16)}`,
            }
          : {}),
      }}
    >
      <View
        style={{
          height: 88,
          padding: 9,
          flexDirection: "row",
          justifyContent: "space-between",
          gap: 8,
          backgroundColor: swatch.foundation,
          backgroundImage: swatch.isMatte
            ? undefined
            : `linear-gradient(135deg, ${parseColorToRgba(swatch.ambientPrimary, 0.78)} 0%, ${swatch.foundation} 56%, ${parseColorToRgba(swatch.ambientSecondary, 0.7)} 100%)`,
          borderBottomWidth: 1,
          borderBottomColor: parseColorToRgba(swatch.ink, 0.1),
        }}
      >
        <View style={{ flex: 1, justifyContent: "space-between" }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <View
              style={{
                width: 18,
                height: 18,
                borderRadius: 5,
                backgroundColor: swatch.elevated,
                borderWidth: 1,
                borderColor: parseColorToRgba(swatch.ink, 0.16),
                borderTopColor: swatch.isMatte
                  ? parseColorToRgba(swatch.ink, 0.16)
                  : parseColorToRgba(swatch.ink, 0.26),
              }}
            />
            <View
              style={{
                width: 18,
                height: 18,
                borderRadius: 5,
                backgroundColor: swatch.surface,
                borderWidth: 1,
                borderColor: parseColorToRgba(swatch.ink, 0.12),
              }}
            />
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <SwatchDot color={swatch.foundation} ringColor={parseColorToRgba(swatch.ink, 0.3)} size={9} />
            <SwatchDot color={swatch.accent} ringColor={parseColorToRgba(swatch.ink, 0.24)} size={9} />
            <SwatchDot color={swatch.ink} ringColor={parseColorToRgba(swatch.foundation, 0.38)} size={9} />
          </View>
        </View>
        <View style={{ width: "44%", justifyContent: "space-between", alignItems: "flex-end" }}>
          <View style={{ width: "100%", gap: 5, paddingTop: 4 }}>
            <View style={{ height: 5, width: "92%", borderRadius: 999, backgroundColor: swatch.ink }} />
            <View style={{ height: 4, width: "76%", borderRadius: 999, backgroundColor: swatch.inkSecondary }} />
            <View style={{ height: 4, width: "58%", borderRadius: 999, backgroundColor: swatch.accent }} />
          </View>
          <Text
            style={{
              fontSize: 10,
              lineHeight: 12,
              fontWeight: "700",
              color: swatch.ink,
              fontVariant: ["tabular-nums"],
            }}
          >
            {swatch.isMatte ? `${contrastLabel} · Matte` : contrastLabel}
          </Text>
        </View>
      </View>
      <View
        style={{
          padding: 10,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          backgroundColor: props.active
            ? parseColorToRgba(t.tokens.accent_vivid, t.polarity === "dark" ? 0.1 : 0.06)
            : "transparent",
        }}
      >
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text
            style={{
              fontSize: 12,
              lineHeight: 16,
              fontWeight: "700",
              color: t.tokens.ink_active,
              numberOfLines: 1,
              textOverflow: "ellipsis",
            }}
          >
            {item.name}
          </Text>
          <Text
            style={{
              fontSize: 11,
              lineHeight: 14,
              color: t.tokens.ink_distant,
              numberOfLines: 1,
              textOverflow: "ellipsis",
            }}
          >
            {item.origin === "aeri-reference" ? "Aeri" : "Preet"} · {CATALOG_CATEGORY_LABELS[item.category]}
            {props.installed ? " · Installed" : ""}
          </Text>
        </View>
        <If when={props.active}>
          <View
            style={{
              width: 22,
              height: 22,
              borderRadius: 11,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: parseColorToRgba(t.tokens.accent_vivid, 0.18),
              borderWidth: 1,
              borderColor: parseColorToRgba(t.tokens.accent_vivid, 0.4),
            }}
          >
            <PreetIcon name="check" size={12} color={t.tokens.accent_vivid} />
          </View>
        </If>
        <If when={!props.active}>
          <SwatchDot
            color={swatch.accent}
            ringColor={parseColorToRgba(t.tokens.ink_active, t.polarity === "dark" ? 0.2 : 0.16)}
            size={8}
          />
        </If>
      </View>
    </View>
  );
}

export interface ThemesSectionProps {
  readonly theme: ResolvedTheme;
  readonly appearance: AppearanceChoice;
  readonly value: ThemesPreferences;
  readonly activeCatalogThemeId?: string | null;
  readonly onAppearanceChange: (choice: AppearanceChoice) => void;
  readonly onChange: (patch: Partial<ThemesPreferences>) => void;
  readonly onSelectTheme: (themeId: ThemeId) => void;
  readonly onSelectCatalogTheme?: (theme: CatalogTheme) => void;
}

export function ThemesSection(props: ThemesSectionProps) {
  const t = props.theme;
  const filter = signal<ThemeFilter>("all");
  const chipStates = {
    hoverStyle: { opacity: 0.9 },
    activeStyle: { opacity: 0.84 },
    focusVisibleStyle: { borderWidth: 1, borderColor: t.tokens.focus },
  };
  const catalogCategory = signal<ThemeCategory | "all">("all");
  const catalogQuery = signal("");
  const localCatalogId = signal<string | null>(null);
  const installedIds = () => props.value.installedThemeIds;
  const partitioned = () => partitionThemes(ALL_THEMES, installedIds());
  const filteredGallery = () => filterThemes(ALL_THEMES, filter(), installedIds());
  const filteredCatalog = () => filterCatalogThemes(catalogCategory(), catalogQuery());
  const activeCatalogId = () =>
    props.activeCatalogThemeId !== undefined ? props.activeCatalogThemeId : localCatalogId();
  const handleSelectCoreTheme = (themeId: ThemeId) => {
    localCatalogId.set(null);
    props.onSelectTheme(themeId);
  };
  const handleSelectCatalog = (catalogTheme: CatalogTheme) => {
    localCatalogId.set(catalogTheme.id);
    if (props.onSelectCatalogTheme) {
      props.onSelectCatalogTheme(catalogTheme);
    } else {
      props.onSelectTheme(catalogTheme.fallbackThemeId);
    }
  };

  return (
    <View testID="settings-section-themes" style={{ gap: 22 }}>
      <SettingCard theme={t} title="Colors">
        <SettingSegmentedRow
          theme={t}
          title="Mode"
          description="Light or dark pages in any theme. System follows your device setting."
          value={props.appearance}
          options={APPEARANCE_MODE_OPTIONS}
          testIDPrefix="appearance"
          onChange={(choice) => props.onAppearanceChange(choice)}
        />
        <SettingSelectRow
          theme={t}
          testID="pref-accent-color"
          title="Accent color"
          description="Use the theme's accent or pick an editorial palette."
          value={props.value.accentColor}
          options={ACCENT_COLOR_OPTIONS}
          onChange={(accentColor) => props.onChange({ accentColor })}
        />
        <SettingToggleFeedbackRow
          theme={t}
          testID="pref-accent-colored-controls"
          title="Accent-colored controls"
          description="Draw the play button and volume slider in the accent color."
          checked={props.value.accentColoredControls}
          last={true}
          onChange={(accentColoredControls) => props.onChange({ accentColoredControls })}
        />
      </SettingCard>

      <View style={{ gap: 12 }}>
        <Text
          role="header"
          style={{ fontSize: 15, lineHeight: 20, fontWeight: "700", color: t.tokens.ink_active }}
        >
          Installed
        </Text>
        <If
          when={partitioned().installed.length > 0}
          else={
            <View
              testID="settings-themes-installed-empty"
              style={{
                borderRadius: 12,
                borderWidth: 1,
                borderColor: t.tokens.border,
                backgroundColor: t.tokens.elevated,
                padding: 18,
              }}
            >
              <Text style={{ fontSize: 12, lineHeight: 16, color: t.tokens.ink_distant }}>
                No installed themes yet. Pick one below to install it.
              </Text>
            </View>
          }
        >
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
            <Each of={partitioned().installed} key={(item) => item.id}>
              {(item) => (
                <ThemePreviewCard
                  uiTheme={t}
                  definition={item()}
                  active={props.value.activeThemeId === item().id}
                  installed={true}
                  onSelect={handleSelectCoreTheme}
                />
              )}
            </Each>
          </View>
        </If>
      </View>

      <View style={{ gap: 12 }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text
              role="header"
              style={{ fontSize: 15, lineHeight: 20, fontWeight: "700", color: t.tokens.ink_active }}
            >
              Themes
            </Text>
            <Text style={{ fontSize: 12, lineHeight: 16, color: t.tokens.ink_distant }}>
              Pick a community theme. Each restyles background, lyrics, and surfaces.
            </Text>
          </View>
        </View>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <Each of={THEME_FILTER_OPTIONS} key={(opt) => opt.value}>
            {(opt) => {
              const selected = () => filter() === opt().value;
              return (
                <View
                  role="button"
                  testID={`theme-filter-${opt().value}`}
                  accessibilityLabel={opt().label}
                  accessibilityState={{ selected: selected() }}
                  onPress={() => filter.set(opt().value)}
                  {...chipStates}
                  style={{
                    minHeight: 44,
                    minWidth: 44,
                    alignItems: "center",
                    justifyContent: "center",
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: selected() ? t.tokens.accent_vivid : t.tokens.border,
                    backgroundColor: selected() ? t.tokens.accent_vivid : t.tokens.elevated,
                    paddingLeft: 14,
                    paddingRight: 14,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: "600",
                      color: selected() ? t.tokens.on_accent : t.tokens.ink_near,
                    }}
                  >
                    {opt().label}
                  </Text>
                </View>
              );
            }}
          </Each>
        </View>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
          <Each of={filteredGallery()} key={(item) => item.id}>
            {(item) => (
              <ThemePreviewCard
                uiTheme={t}
                definition={item()}
                active={props.value.activeThemeId === item().id}
                installed={installedIds().includes(item().id)}
                onSelect={handleSelectCoreTheme}
              />
            )}
          </Each>
        </View>
      </View>

      <View testID="settings-themes-catalog" style={{ gap: 12 }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text
              role="header"
              style={{ fontSize: 15, lineHeight: 20, fontWeight: "700", color: t.tokens.ink_active }}
            >
              Aeri &amp; Curated Library ({THEMES_CATALOG.length})
            </Text>
            <Text style={{ fontSize: 12, lineHeight: 16, color: t.tokens.ink_distant }}>
              30 Aeri reference themes and 30 curated Preet variants — all contrast-checked.
            </Text>
          </View>
          <Text
            testID="catalog-theme-count"
            style={{
              fontSize: 12,
              lineHeight: 16,
              fontWeight: "600",
              color: t.tokens.ink_middle,
              fontVariant: ["tabular-nums"],
            }}
          >
            {filteredCatalog().length} shown
          </Text>
        </View>

        <Input
          testID="catalog-theme-search"
          value={catalogQuery()}
          placeholder="Search 60 themes by name, mood, or tag…"
          accessibilityLabel="Search themes"
          autoCapitalize="none"
          autoCorrect={false}
          onChange={(e) => catalogQuery.set(e.value)}
          style={{
            height: 44,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: t.tokens.border,
            backgroundColor: t.tokens.popover,
            color: t.tokens.ink_active,
            placeholderColor: t.tokens.ink_distant,
            paddingLeft: 12,
            paddingRight: 12,
            fontSize: 13,
          }}
        />

        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          <Each of={CATALOG_FILTER_OPTIONS} key={(opt) => opt.value}>
            {(opt) => {
              const selected = () => catalogCategory() === opt().value;
              return (
                <View
                  role="button"
                  testID={`catalog-filter-${opt().value}`}
                  accessibilityLabel={opt().label}
                  accessibilityState={{ selected: selected() }}
                  onPress={() => catalogCategory.set(opt().value)}
                  {...chipStates}
                  style={{
                    minHeight: 44,
                    minWidth: 44,
                    alignItems: "center",
                    justifyContent: "center",
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: selected() ? t.tokens.accent_vivid : t.tokens.border,
                    backgroundColor: selected() ? t.tokens.accent_vivid : t.tokens.elevated,
                    paddingLeft: 14,
                    paddingRight: 14,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: "600",
                      color: selected() ? t.tokens.on_accent : t.tokens.ink_near,
                    }}
                  >
                    {opt().label}
                  </Text>
                </View>
              );
            }}
          </Each>
        </View>

        <If
          when={filteredCatalog().length > 0}
          else={
            <View
              testID="catalog-theme-empty"
              style={{
                borderRadius: 12,
                borderWidth: 1,
                borderColor: t.tokens.border,
                backgroundColor: t.tokens.elevated,
                padding: 18,
                alignItems: "center",
                gap: 4,
              }}
            >
              <Text style={{ fontSize: 13, fontWeight: "600", color: t.tokens.ink_near }}>
                No themes match your filter
              </Text>
              <Text style={{ fontSize: 12, color: t.tokens.ink_distant }}>
                Try clearing the search or choosing All categories.
              </Text>
            </View>
          }
        >
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
            <Each of={filteredCatalog()} key={(item) => item.id}>
              {(item) => (
                <CatalogThemePreviewCard
                  uiTheme={t}
                  catalogTheme={item()}
                  active={activeCatalogId() === item().id}
                  installed={installedIds().includes(item().fallbackThemeId)}
                  onSelect={handleSelectCatalog}
                />
              )}
            </Each>
          </View>
        </If>
      </View>
    </View>
  );
}

export interface AppearanceSectionValue
  extends Omit<AppearancePreferences, keyof AppearanceBackgroundPrefs>,
    AppearanceBackgroundPrefs {}

export interface AppearanceSectionProps {
  readonly theme: ResolvedTheme;
  readonly value: AppearanceSectionValue;
  readonly reduceMotion: boolean;
  readonly reduceMotionTestID?: string;
  readonly onChange: (patch: Partial<AppearanceSectionValue>) => void;
  readonly onToggleReduceMotion: (value: boolean) => void;
}

export function AppearanceSection(props: AppearanceSectionProps) {
  const v = () => props.value;
  const bgPrefs = () => resolveAppearanceBackgroundPrefs(v());
  const differsFromDefaults = () => {
    const bg = bgPrefs();
    return (
      sectionDiffersFromDefaults(v(), DEFAULT_EXTENDED_PREFERENCES.appearance) ||
      bg.backgroundPreset !== DEFAULT_BACKGROUND_PRESET ||
      bg.artworkColorReactive !== DEFAULT_ARTWORK_COLOR_REACTIVE ||
      bg.artworkBlendPct !== DEFAULT_ARTWORK_BLEND_PCT
    );
  };
  return (
    <SettingCard
      theme={props.theme}
      testID="settings-section-appearance"
      title="Background & motion"
      headerRight={
        differsFromDefaults() ? (
          <ResetAction
            theme={props.theme}
            testID="settings-reset-appearance"
            onPress={() =>
              props.onChange({
                ...DEFAULT_EXTENDED_PREFERENCES.appearance,
                backgroundPreset: DEFAULT_BACKGROUND_PRESET,
                artworkColorReactive: DEFAULT_ARTWORK_COLOR_REACTIVE,
                artworkBlendPct: DEFAULT_ARTWORK_BLEND_PCT,
              })
            }
          />
        ) : null
      }
    >
      <SettingToggleFeedbackRow
        theme={props.theme}
        testID="pref-always-show-seek-knob"
        title="Always show the seek knob"
        description="The knob on the progress line stays up, not only when you point at it, in themes that have one."
        checked={v().alwaysShowSeekKnob}
        onChange={(alwaysShowSeekKnob) => props.onChange({ alwaysShowSeekKnob })}
      />
      <SettingToggleFeedbackRow
        theme={props.theme}
        testID="pref-centered-search-bar"
        title="Centered search bar"
        description="Put the search box in the middle of the top bar, instead of beside the navigation buttons."
        checked={v().centeredSearchBar}
        onChange={(centeredSearchBar) => props.onChange({ centeredSearchBar })}
      />
      <SettingToggleFeedbackRow
        theme={props.theme}
        testID="pref-artist-column"
        title="Artist column in song lists"
        description="Show artists in their own column on wide song lists instead of under the title."
        checked={v().artistColumnInSongLists}
        onChange={(artistColumnInSongLists) => props.onChange({ artistColumnInSongLists })}
      />
      <SettingToggleFeedbackRow
        theme={props.theme}
        testID="pref-animated-background"
        title="Animated background"
        description="The album art slowly drifts behind everything, in themes whose background moves."
        checked={v().animatedBackground}
        disabled={v().flatBackground || props.reduceMotion}
        onChange={(animatedBackground) => props.onChange({ animatedBackground })}
      />
      <AeriStepperRow
        theme={props.theme}
        testID="pref-bg-speed"
        title="Background speed"
        description="How fast the background drifts, in themes whose background moves. 100% is the theme's own."
        value={v().backgroundSpeedPct}
        min={SETTINGS_BOUNDS.backgroundSpeedPct.min}
        max={SETTINGS_BOUNDS.backgroundSpeedPct.max}
        step={SETTINGS_BOUNDS.backgroundSpeedPct.step}
        disabled={!v().animatedBackground || v().flatBackground || props.reduceMotion}
        onChange={(backgroundSpeedPct) => props.onChange({ backgroundSpeedPct })}
      />
      <AeriStepperRow
        theme={props.theme}
        testID="pref-bg-brightness"
        title="Background brightness"
        description="Make the album art behind Now playing and the pages brighter or darker. 100% is the theme's own."
        value={v().backgroundBrightnessPct}
        min={SETTINGS_BOUNDS.backgroundBrightnessPct.min}
        max={SETTINGS_BOUNDS.backgroundBrightnessPct.max}
        step={SETTINGS_BOUNDS.backgroundBrightnessPct.step}
        disabled={v().flatBackground}
        onChange={(backgroundBrightnessPct) => props.onChange({ backgroundBrightnessPct })}
      />
      <SettingToggleFeedbackRow
        theme={props.theme}
        testID="pref-flat-background"
        title="Flat background"
        description="One color behind the pages and Now playing, with no album art and no gradient."
        checked={v().flatBackground}
        onChange={(flatBackground) => props.onChange({ flatBackground })}
      />
      <SettingToggleFeedbackRow
        theme={props.theme}
        testID="pref-frosted-glass"
        title="Frosted glass"
        description={
          props.reduceMotion
            ? "Paused while Reduce motion is on so surfaces stay matte."
            : "Menus and floating bars blur what's behind them, in themes that use it. Off, they're a little more solid."
        }
        checked={v().frostedGlass}
        disabled={props.reduceMotion}
        onChange={(frostedGlass) => props.onChange({ frostedGlass })}
      />
      <SettingSelectRow
        theme={props.theme}
        testID="pref-background-preset"
        title="Background preset"
        description="Pick the motion style behind pages."
        value={bgPrefs().backgroundPreset}
        options={BACKGROUND_PRESET_OPTIONS}
        disabled={v().flatBackground || props.reduceMotion}
        onChange={(backgroundPreset) => props.onChange({ backgroundPreset })}
      />
      <SettingToggleFeedbackRow
        theme={props.theme}
        testID="pref-pause-when-idle"
        title="Pause background when idle"
        description="Freeze the dynamic shader when playback is paused or unfocused."
        checked={v().pauseWhenIdle}
        disabled={!v().animatedBackground || v().flatBackground || props.reduceMotion}
        onChange={(pauseWhenIdle) => props.onChange({ pauseWhenIdle })}
      />
      <AeriStepperRow
        theme={props.theme}
        testID="pref-bg-intensity"
        title="Background intensity"
        description="How vivid the dynamic aurora glow appears behind content."
        value={v().backgroundIntensityPct}
        min={SETTINGS_BOUNDS.backgroundIntensityPct.min}
        max={SETTINGS_BOUNDS.backgroundIntensityPct.max}
        step={SETTINGS_BOUNDS.backgroundIntensityPct.step}
        disabled={v().flatBackground}
        onChange={(backgroundIntensityPct) => props.onChange({ backgroundIntensityPct })}
      />
      <SettingToggleFeedbackRow
        theme={props.theme}
        testID="pref-artwork-color-reactive"
        title="Artwork color reactive"
        description="Tint the backdrop with colors from the current artwork."
        checked={bgPrefs().artworkColorReactive}
        disabled={v().flatBackground || bgPrefs().backgroundPreset === "static"}
        onChange={(artworkColorReactive) => props.onChange({ artworkColorReactive })}
      />
      <SettingSliderRow
        theme={props.theme}
        testID="pref-artwork-blend-pct"
        title="Artwork blend"
        description="How strongly artwork colors mix into the background."
        value={bgPrefs().artworkBlendPct}
        min={SETTINGS_BOUNDS.artworkBlendPct.min}
        max={SETTINGS_BOUNDS.artworkBlendPct.max}
        step={SETTINGS_BOUNDS.artworkBlendPct.step}
        minLabel="0%"
        maxLabel="100%"
        valueLabel={`${Math.round(bgPrefs().artworkBlendPct)}%`}
        disabled={
          v().flatBackground ||
          !bgPrefs().artworkColorReactive ||
          bgPrefs().backgroundPreset === "static"
        }
        onChange={(artworkBlendPct) => props.onChange({ artworkBlendPct })}
      />
      <SettingToggleFeedbackRow
        theme={props.theme}
        testID={props.reduceMotionTestID ?? "reduce-motion-switch"}
        title="Reduce motion"
        description="Skip transitions, pause the background, and keep glass matte."
        checked={props.reduceMotion}
        last={true}
        onChange={(checked) => props.onToggleReduceMotion(checked)}
      />
    </SettingCard>
  );
}

export interface MiniPlayerSectionProps {
  readonly theme: ResolvedTheme;
  readonly value: MiniPlayerPreferences;
  readonly onChange: (patch: Partial<MiniPlayerPreferences>) => void;
}

export function MiniPlayerSection(props: MiniPlayerSectionProps) {
  const v = () => props.value;
  return (
    <SettingCard
      theme={props.theme}
      testID="settings-section-mini-player"
      title="Mini player"
      headerRight={
        sectionDiffersFromDefaults(v(), DEFAULT_EXTENDED_PREFERENCES.miniPlayer) ? (
          <ResetAction
            theme={props.theme}
            testID="settings-reset-mini-player"
            onPress={() => props.onChange({ ...DEFAULT_EXTENDED_PREFERENCES.miniPlayer })}
          />
        ) : null
      }
    >
      <SettingToggleFeedbackRow
        theme={props.theme}
        testID="pref-mini-unfocused"
        title="Switch to mini player when unfocused"
        description="Switch to the compact window when moving to another app."
        checked={v().switchWhenUnfocused}
        onChange={(switchWhenUnfocused) => props.onChange({ switchWhenUnfocused })}
      />
      <SettingToggleFeedbackRow
        theme={props.theme}
        testID="pref-mini-pill-mode"
        title="Pill mini player"
        description="A compact pill that reveals controls on hover."
        checked={v().pillMode}
        onChange={(pillMode) => props.onChange({ pillMode })}
      />
      <SettingToggleFeedbackRow
        theme={props.theme}
        testID="pref-mini-auto-hide"
        title="Auto-hide controls"
        description="Tuck the bar and buttons away in lyrics mode until you hover."
        checked={v().autoHideControls}
        onChange={(autoHideControls) => props.onChange({ autoHideControls })}
      />
      <SettingToggleFeedbackRow
        theme={props.theme}
        testID="pref-mini-translations"
        title="Show lyric translations"
        description="Display translated lines below each lyric line in the mini player."
        checked={v().showLyricTranslations}
        onChange={(showLyricTranslations) => props.onChange({ showLyricTranslations })}
      />
      <SettingToggleFeedbackRow
        theme={props.theme}
        testID="pref-mini-extended-lyrics"
        title="Keep the pill extended in lyrics mode"
        description="Stay at wider width while lyrics are visible."
        checked={v().keepPillExtendedInLyrics}
        onChange={(keepPillExtendedInLyrics) => props.onChange({ keepPillExtendedInLyrics })}
      />
      <SettingSliderRow
        theme={props.theme}
        testID="pref-mini-pill-opacity"
        title="Pill opacity"
        description="How solid the pill background appears. Text and buttons stay solid."
        value={v().pillOpacityPct}
        min={SETTINGS_BOUNDS.pillOpacityPct.min}
        max={SETTINGS_BOUNDS.pillOpacityPct.max}
        step={SETTINGS_BOUNDS.pillOpacityPct.step}
        minLabel="10%"
        maxLabel="100%"
        valueLabel={`${Math.round(v().pillOpacityPct)}%`}
        onChange={(pillOpacityPct) => props.onChange({ pillOpacityPct })}
      />
      <SettingToggleFeedbackRow
        theme={props.theme}
        testID="pref-mini-keep-on-top"
        title="Keep on top"
        description="Keep the mini player window above other windows."
        checked={v().keepOnTop}
        onChange={(keepOnTop) => props.onChange({ keepOnTop })}
      />
      <SettingToggleFeedbackRow
        theme={props.theme}
        testID="pref-mini-all-desktops"
        title="Show on all desktops"
        description="Turn off to pin the mini player to a single desktop space."
        checked={v().showOnAllDesktops}
        last={true}
        onChange={(showOnAllDesktops) => props.onChange({ showOnAllDesktops })}
      />
    </SettingCard>
  );
}

export interface AccountSectionProps {
  readonly theme: ResolvedTheme;
  readonly authStatus: AuthStatus | null;
  readonly authLoading: boolean;
  readonly authError: string | null;
  readonly bridgeOnline: boolean;
  readonly cookieInputTestID?: string;
  readonly maskedCookieInput?: boolean;
  readonly onRefreshAuth: () => void;
  readonly onImportCookies: (cookieHeader: string) => void;
  readonly onSwitchChannel: (channelId: string) => void;
  readonly onSignOut: () => void;
}

export function AccountSection(props: AccountSectionProps) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const cookieText = signal("");
  const avatarFailedUrl = signal<string | null>(null);

  const press = {
    hoverStyle: { backgroundColor: parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.14 : 0.1) },
    activeStyle: { opacity: 0.86 },
    focusVisibleStyle: { borderWidth: 1, borderColor: t.tokens.focus },
  };

  const statusLine = (): string => {
    const a = props.authStatus;
    if (!a) return "Checking account…";
    if (a.health === "expired") return "Sign in again to access your saved music.";
    if (a.health === "error") return "Couldn't restore your session. Sign in again.";
    if (a.mode === "authenticated") return clean(a.activeChannel?.name) || "Signed in";
    return "Not signed in. Sign in to access your saved music.";
  };
  const statusIsActive = (): boolean => {
    const a = props.authStatus;
    return !!a && a.mode === "authenticated" && a.health === "ok";
  };
  const statusColor = (): string => {
    const a = props.authStatus;
    if (!a) return t.tokens.ink_middle;
    if (a.health === "expired" || a.health === "error") return t.tokens.status_warning;
    return statusIsActive() ? t.tokens.ink_active : t.tokens.ink_middle;
  };
  const activeHandle = (): string => {
    const a = props.authStatus;
    if (!a || a.mode !== "authenticated" || a.health !== "ok") return "";
    return clean(a.activeChannel?.handle);
  };
  const signInVisible = (): boolean => {
    const a = props.authStatus;
    return !a || a.mode !== "authenticated" || a.health !== "ok";
  };
  const channels = () => {
    const list = props.authStatus?.channels;
    return Array.isArray(list) ? list : [];
  };
  const channelActive = (id: string): boolean => props.authStatus?.activeChannel?.id === id;
  const authErrorText = (): string => clean(props.authError);
  const submitCookies = () => {
    if (props.authLoading) return;
    const header = cookieText().trim();
    if (!header) return;
    props.onImportCookies(header);
    cookieText.set("");
  };

  const avatarUrl = (): string => {
    const raw = props.authStatus?.activeChannel?.avatarUrl;
    return typeof raw === "string" ? raw.trim() : "";
  };
  const avatarVisible = (): boolean =>
    avatarUrl().length > 0 && avatarFailedUrl() !== avatarUrl();
  const accountName = (): string => clean(props.authStatus?.activeChannel?.name);
  const accountInitials = (): string => {
    const parts = accountName().split(/\s+/).filter((part) => part.length > 0);
    if (parts.length === 0) return "";
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return `${parts[0][0] ?? ""}${parts[1][0] ?? ""}`.toUpperCase();
  };

  const fieldStyle = {
    flex: 1,
    height: 44,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: t.tokens.border,
    backgroundColor: t.tokens.popover,
    color: t.tokens.ink_active,
    placeholderColor: t.tokens.ink_distant,
    paddingLeft: 12,
    paddingRight: 12,
    fontSize: 13,
  };
  const actionBase = {
    height: 44,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  } as const;

  return (
    <SettingCard theme={t} title="Account" testID="settings-section-account">
      <View style={{ padding: 16, gap: 12 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <If
            when={avatarVisible()}
            else={
              <View
                testID="auth-avatar-fallback"
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 999,
                  alignItems: "center",
                  justifyContent: "center",
                  overflow: "hidden",
                  borderWidth: 1,
                  borderColor: parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.32 : 0.24),
                  backgroundColor: parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.2 : 0.12),
                }}
              >
                <If
                  when={accountInitials().length > 0}
                  else={<PreetIcon name="user" size={16} color={t.tokens.accent_vivid} />}
                >
                  <Text style={{ fontSize: 13, fontWeight: "700", color: t.tokens.accent_vivid }}>
                    {accountInitials()}
                  </Text>
                </If>
              </View>
            }
          >
            <Image
              testID="auth-avatar"
              src={avatarUrl()}
              accessibilityLabel={`${accountName() || "Account"} avatar`}
              onError={() => avatarFailedUrl.set(avatarUrl())}
              style={{
                width: 40,
                height: 40,
                borderRadius: 999,
                borderWidth: 1,
                borderColor: t.tokens.border,
                objectFit: "cover",
                backgroundColor: t.tokens.elevated,
              }}
            />
          </If>
          <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
            <Text
              testID="auth-status"
              accessibilityLiveRegion="polite"
              style={{
                fontSize: 14,
                lineHeight: 20,
                fontWeight: statusIsActive() ? "700" : "500",
                color: statusColor(),
              }}
            >
              {statusLine()}
            </Text>
            <View style={{ minHeight: 16, justifyContent: "center" }}>
              <If when={props.authLoading && props.authStatus != null}>
                <Text testID="auth-loading" style={{ fontSize: 12, lineHeight: 16, color: t.tokens.ink_middle }}>
                  Signing in…
                </Text>
              </If>
              <If when={!props.authLoading && activeHandle().length > 0}>
                <Text testID="auth-handle" style={{ fontSize: 12, lineHeight: 16, color: t.tokens.ink_distant }}>
                  {activeHandle()}
                </Text>
              </If>
            </View>
            <If when={authErrorText().length > 0}>
              <Text testID="auth-error" accessibilityLiveRegion="polite" style={{ fontSize: 12, lineHeight: 17, color: t.tokens.destructive }}>
                {authErrorText()}
              </Text>
            </If>
          </View>
        </View>

        <If when={channels().length > 1}>
          <View testID="channel-list" style={{ gap: 6 }}>
            <Each of={channels()} key={(channel) => channel.id}>
              {(channel) => (
                <View
                  testID={`channel-row-${channel().id}`}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                    borderRadius: 10,
                    borderWidth: 1,
                    borderColor: t.tokens.border,
                    backgroundColor: t.tokens.popover,
                    paddingLeft: 12,
                    paddingRight: 10,
                    paddingTop: 8,
                    paddingBottom: 8,
                  }}
                >
                  <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                    <Text style={{ fontSize: 13, lineHeight: 18, fontWeight: "600", color: t.tokens.ink_active }}>
                      {clean(channel().name) || "Channel"}
                    </Text>
                    <If when={clean(channel().handle).length > 0}>
                      <Text style={{ fontSize: 11, lineHeight: 15, color: t.tokens.ink_distant }}>
                        {clean(channel().handle)}
                      </Text>
                    </If>
                  </View>
                  <If
                    when={channelActive(channel().id)}
                    else={
                      <View
                        role="button"
                        testID={`channel-switch-${channel().id}`}
                        accessibilityLabel={`Switch to ${clean(channel().name) || "channel"}`}
                        onPress={() => props.onSwitchChannel(channel().id)}
                        {...press}
                        style={{
                          minHeight: 44,
                          minWidth: 44,
                          alignItems: "center",
                          justifyContent: "center",
                          borderRadius: 10,
                          borderWidth: 1,
                          borderColor: t.tokens.border,
                          backgroundColor: t.tokens.elevated,
                          paddingLeft: 12,
                          paddingRight: 12,
                        }}
                      >
                        <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.accent_vivid }}>
                          Switch
                        </Text>
                      </View>
                    }
                  >
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                      <PreetIcon name="check" size={14} color={t.tokens.accent_vivid} />
                      <Text style={{ fontSize: 12, fontWeight: "700", color: t.tokens.accent_vivid }}>
                        Active
                      </Text>
                    </View>
                  </If>
                </View>
              )}
            </Each>
          </View>
        </If>

        <If when={signInVisible()}>
          <View style={{ gap: 8, paddingTop: 4 }}>
            <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: "600", color: t.tokens.ink_middle }}>
              Sign in with cookies
            </Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Input
                testID={props.cookieInputTestID ?? "cookie-import-input"}
                masked={props.maskedCookieInput ?? true}
                value={cookieText()}
                placeholder="Paste cookie header"
                accessibilityLabel="Cookie header"
                autoCapitalize="none"
                autoCorrect={false}
                onChange={(e) => cookieText.set(e.value)}
                style={fieldStyle}
              />
              <View
                role="button"
                testID="cookie-sign-in"
                accessibilityLabel={props.authLoading ? "Signing in" : "Sign in"}
                accessibilityState={{ disabled: props.authLoading }}
                onPress={submitCookies}
                {...press}
                style={{
                  height: 44,
                  minWidth: 108,
                  borderRadius: 10,
                  backgroundColor: t.tokens.accent_vivid,
                  paddingLeft: 16,
                  paddingRight: 16,
                  alignItems: "center",
                  justifyContent: "center",
                  opacity: props.authLoading ? 0.7 : 1,
                }}
              >
                <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: "700", color: t.tokens.on_accent }}>
                  {props.authLoading ? "Signing in…" : "Sign in"}
                </Text>
              </View>
            </View>
          </View>
        </If>

        <If when={statusIsActive()}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingTop: 4 }}>
            <View
              role="button"
              testID="auth-refresh"
              accessibilityLabel="Refresh session"
              onPress={() => { if (!props.authLoading) props.onRefreshAuth(); }}
              {...press}
              style={{ ...actionBase, flex: 1, borderColor: t.tokens.border, backgroundColor: t.tokens.popover }}
            >
              <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: "600", color: t.tokens.ink_near }}>
                Refresh session
              </Text>
            </View>
            <View
              role="button"
              testID="auth-signout"
              accessibilityLabel="Sign out"
              onPress={() => props.onSignOut()}
              {...press}
              style={{
                ...actionBase,
                flex: 1,
                borderColor: t.tokens.destructive,
                backgroundColor: parseColorToRgba(t.tokens.destructive, isDark ? 0.16 : 0.1),
              }}
            >
              <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: "700", color: t.tokens.destructive }}>
                Sign out
              </Text>
            </View>
          </View>
        </If>

        <If when={!props.bridgeOnline}>
          <Text testID="bridge-offline" style={{ fontSize: 12, lineHeight: 16, color: t.tokens.status_warning }}>
            Audio service unavailable.
          </Text>
        </If>
      </View>
    </SettingCard>
  );
}
