/** @jsxImportSource ../jsx */
/**
 * Theme Gallery & Customizer Screen:
 * - Interactive live cards for all 4 canonical themes (Studio, Paper, Nocturne, Sleeve)
 *   + all 6 community themes from config/appearance/community_themes.json
 * - Dark / Light / Dual / Installed filters, Install / Activate / Reset
 * - System / Dark / Light mode switcher
 * - Browse & Immersive BgMode controls, Kawarp Tier A-E, frosted chrome toggle,
 *   reduced-motion & high-contrast opaque fallback toggle, live WCAG InkRamp readout
 */

import { ArtworkSwatch, Badge, Box, Button, HStack, Text, VStack } from "../primitives";
import {
  type AppAction,
  type AppState,
  type ViewportMetrics,
} from "../state";
import {
  ALL_THEMES,
  TYPOGRAPHY,
  verifySolidInkContrast,
  type AppearanceMode,
  type BgMode,
  type RenderTier,
  type ResolvedTheme,
  type ThemeFilter,
} from "../themes";

const FILTERS: ThemeFilter[] = ["all", "dark", "light", "dual", "installed"];
const MODES: AppearanceMode[] = ["system", "dark", "light"];
const BG_MODES: BgMode[] = [
  "Solid",
  "AccentGradient",
  "CoverStatic",
  "CoverFullbleed",
  "Kawarp",
];
const TIERS: RenderTier[] = [
  "TierA:KawarpMesh",
  "TierB:FieldTexture",
  "TierC:StaticArtwork",
  "TierD:AnalyticalGradient",
  "TierE:SolidFoundation",
];

export function ThemeGalleryScreen(props: {
  state: AppState;
  theme: ResolvedTheme;
  metrics: ViewportMetrics;
  dispatch: (action: AppAction) => void;
}) {
  const { state, theme, metrics, dispatch } = props;
  const t = theme.tokens;
  const contrast = verifySolidInkContrast(t);

  const visibleThemes = ALL_THEMES.filter((def) => {
    if (state.themeFilter === "dark") return def.hasDark;
    if (state.themeFilter === "light") return def.hasLight;
    if (state.themeFilter === "dual") return def.hasDark && def.hasLight;
    if (state.themeFilter === "installed") return state.installedThemeIds.includes(def.id);
    return true;
  });

  return (
    <VStack gap={20} testId="screen-themes">
      <HStack style={{ justifyContent: "space-between", flexWrap: "wrap" }} gap={10}>
        <VStack gap={4}>
          <Text theme={theme} role="active" size={TYPOGRAPHY.page.size} weight={700}>
            Themes & Appearance
          </Text>
          <Text theme={theme} role="middle" size={13}>
            4 canonical + 6 community themes · Live semantic repaint · Solid 100%-opacity InkRamp
          </Text>
        </VStack>
        <Button
          theme={theme}
          label="Reset to Preset"
          variant="subtle"
          testId="theme-reset-preset"
          onPress={() => dispatch({ type: "RESET_THEME_CUSTOMIZER" })}
        />
      </HStack>

      {state.themeStatusMessage && (
        <Badge
          theme={theme}
          label={state.themeStatusMessage}
          tone="accent"
          testId="theme-status-message"
        />
      )}

      {/* Active Theme Live Telemetry & Accessibility Controls */}
      <Box
        testId="theme-customizer-panel"
        style={{
          backgroundColor: t.surface,
          borderColor: t.border,
          borderWidth: 1,
          borderStyle: "solid",
          borderRadius: 16,
          padding: 18,
          gap: 14,
        }}
      >
        <HStack style={{ justifyContent: "space-between", flexWrap: "wrap" }} gap={8}>
          <VStack gap={2}>
            <Text theme={theme} role="active" size={16} weight={700}>
              Active: {theme.theme.name} ({theme.polarity}) · Palette: {theme.paletteId}
            </Text>
            <Text theme={theme} role="middle" size={12} mono testId="theme-wcag-readout">
              InkRamp WCAG: active {contrast.active}:1 · near {contrast.near}:1 · middle{" "}
              {contrast.middle}:1 · distant {contrast.distant}:1 (min ≥4.5:1)
            </Text>
          </VStack>
          <HStack gap={6}>
            {MODES.map((m) => (
              <Button
                key={m}
                theme={theme}
                label={m[0].toUpperCase() + m.slice(1)}
                variant={state.appearanceMode === m ? "primary" : "subtle"}
                testId={`gallery-mode-${m}`}
                onPress={() => dispatch({ type: "SET_APPEARANCE_MODE", mode: m })}
              />
            ))}
          </HStack>
        </HStack>

        <HStack gap={8} style={{ flexWrap: "wrap" }}>
          <Button
            theme={theme}
            label={
              state.customizer.glass.enabled
                ? `Frosted Chrome: ON (${theme.glass.Dock.blurDp}dp)`
                : "Frosted Chrome: OFF (Matte)"
            }
            variant={state.customizer.glass.enabled ? "primary" : "subtle"}
            testId="toggle-frosted-chrome"
            onPress={() =>
              dispatch({
                type: "SET_GLASS_CONFIG",
                enabled: !state.customizer.glass.enabled,
              })
            }
          />
          <Button
            theme={theme}
            label={
              state.opaqueFallback
                ? "Opaque Fallback: ON (90–98%)"
                : "Opaque Fallback: OFF"
            }
            variant={state.opaqueFallback ? "primary" : "subtle"}
            testId="toggle-opaque-fallback"
            onPress={() => dispatch({ type: "TOGGLE_OPAQUE_FALLBACK" })}
          />
          <Button
            theme={theme}
            label={state.reducedMotion ? "Reduced Motion: ON" : "Reduced Motion: OFF"}
            variant={state.reducedMotion ? "primary" : "subtle"}
            testId="toggle-reduced-motion"
            onPress={() => dispatch({ type: "TOGGLE_REDUCED_MOTION" })}
          />
        </HStack>

        <VStack gap={8}>
          <Text theme={theme} role="near" size={13} weight={600}>
            Immersive Background Mode ({state.customizer.immersive.bg_mode} · pulse{" "}
            {state.customizer.immersive.pulse.toFixed(3)} ≤ 0.030)
          </Text>
          <HStack gap={6} style={{ flexWrap: "wrap" }}>
            {BG_MODES.map((mode) => (
              <Button
                key={mode}
                theme={theme}
                label={mode}
                variant={state.customizer.immersive.bg_mode === mode ? "primary" : "ghost"}
                testId={`immersive-bg-${mode}`}
                onPress={() => dispatch({ type: "SET_IMMERSIVE_BG_MODE", mode })}
              />
            ))}
          </HStack>
        </VStack>

        <VStack gap={8}>
          <Text theme={theme} role="near" size={13} weight={600}>
            Ambient Render Tier ({theme.renderTier})
          </Text>
          <HStack gap={6} style={{ flexWrap: "wrap" }}>
            {TIERS.map((tier) => (
              <Button
                key={tier}
                theme={theme}
                label={tier}
                variant={state.preferredRenderTier === tier ? "primary" : "ghost"}
                testId={`gallery-tier-${tier.split(":")[0]}`}
                onPress={() => dispatch({ type: "SET_RENDER_TIER", tier })}
              />
            ))}
          </HStack>
        </VStack>
      </Box>

      {/* Filter Bar */}
      <HStack gap={6} style={{ flexWrap: "wrap" }} testId="theme-filter-bar">
        {FILTERS.map((f) => (
          <Button
            key={f}
            theme={theme}
            label={f[0].toUpperCase() + f.slice(1)}
            variant={state.themeFilter === f ? "primary" : "subtle"}
            active={state.themeFilter === f}
            testId={`theme-filter-${f}`}
            onPress={() => dispatch({ type: "SET_THEME_FILTER", filter: f })}
          />
        ))}
      </HStack>

      {/* Theme Cards Grid (4 Canonical + 6 Community) */}
      <Box
        testId="theme-cards-grid"
        style={{
          display: "grid",
          gridTemplateColumns: `repeat(${metrics.isMobile ? 1 : 2}, minmax(0, 1fr))`,
          gap: 14,
        }}
      >
        {visibleThemes.map((def) => {
          const isActive = state.activeThemeId === def.id;
          const isInstalled = state.installedThemeIds.includes(def.id);
          return (
            <Box
              key={def.id}
              testId={`theme-card-${def.id}`}
              style={{
                backgroundColor: isActive ? t.elevated : t.surface,
                borderColor: isActive ? t.accent_vivid : t.border,
                borderWidth: isActive ? 2 : 1,
                borderStyle: "solid",
                borderRadius: 16,
                padding: 16,
                gap: 10,
                backdropBlurDp: 0,
                blurDp: 0,
              }}
            >
              <HStack style={{ justifyContent: "space-between", alignItems: "flex-start" }} gap={10}>
                <HStack gap={12}>
                  <ArtworkSwatch
                    theme={theme}
                    paletteId={def.defaultPaletteId}
                    glyph={def.name.slice(0, 2).toUpperCase()}
                    sizeDp={48}
                    radiusDp={12}
                  />
                  <VStack gap={2}>
                    <HStack gap={6}>
                      <Text theme={theme} role="active" size={16} weight={700}>
                        {def.name}
                      </Text>
                      <Badge
                        theme={theme}
                        label={def.source === "builtin" ? "Canonical" : "Community"}
                        tone={def.source === "builtin" ? "accent" : "neutral"}
                      />
                    </HStack>
                    <Text theme={theme} role="middle" size={12}>
                      by {def.author} · v{def.version} ·{" "}
                      {def.hasDark && def.hasLight
                        ? "Dark + Light"
                        : def.hasDark
                          ? "Dark only"
                          : "Light only"}
                    </Text>
                  </VStack>
                </HStack>
                {isActive && <Badge theme={theme} label="Active" tone="ok" />}
              </HStack>

              <Text theme={theme} role="near" size={13}>
                {def.description}
              </Text>

              <HStack gap={8}>
                {!isInstalled && (
                  <Button
                    theme={theme}
                    label="Install"
                    variant="secondary"
                    testId={`theme-install-${def.id}`}
                    onPress={() => dispatch({ type: "INSTALL_THEME", themeId: def.id })}
                  />
                )}
                <Button
                  theme={theme}
                  label={isActive ? "Active Theme" : "Activate"}
                  variant={isActive ? "primary" : "subtle"}
                  testId={`theme-activate-${def.id}`}
                  onPress={() => dispatch({ type: "SELECT_THEME", themeId: def.id })}
                />
              </HStack>
            </Box>
          );
        })}
      </Box>
    </VStack>
  );
}
