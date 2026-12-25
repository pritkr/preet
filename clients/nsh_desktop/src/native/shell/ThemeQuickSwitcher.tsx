/**
 * Reusable NSH 0.10.0 quick theme, polarity, and glass toggle strip.
 * Zero raw hex literals, zero N40 tokens, 100% semantic tokens from ResolvedTheme.
 */

import { Text, View } from "nsh";
import { parseColorToRgba } from "../../kawarp_shader";
import { getQuickThemes } from "../../model/theme_model";
import type { ResolvedTheme, ThemeId } from "../../themes";

export interface ThemeQuickSwitcherProps {
  readonly theme: ResolvedTheme;
  readonly activeThemeId: ThemeId;
  readonly allowAmbient: boolean;
  readonly opaqueFallback: boolean;
  readonly onSelectTheme: (id: ThemeId) => void;
  readonly onTogglePolarity: () => void;
  readonly onToggleOpaqueFallback: () => void;
}

export function ThemeQuickSwitcher(props: ThemeQuickSwitcherProps) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const quickThemes = getQuickThemes();
  const glassActive = props.allowAmbient && !props.opaqueFallback;

  const containerBg = parseColorToRgba(t.tokens.elevated, isDark ? 0.56 : 0.72);
  const containerBorder = parseColorToRgba(t.tokens.border, isDark ? 0.78 : 0.9);
  const inactiveBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.06 : 0.05);
  const inactiveBorder = parseColorToRgba(t.tokens.border, isDark ? 0.58 : 0.75);
  const activeBg = parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.24 : 0.16);
  const activeBorder = parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.85 : 0.78);
  const subtleDot = parseColorToRgba(t.tokens.ink_distant, isDark ? 0.5 : 0.45);
  const dividerColor = parseColorToRgba(t.tokens.border, isDark ? 0.8 : 0.9);

  return (
    <View
      testID="theme-quick-switcher"
      accessibilityLabel="Quick theme switcher"
      style={{
        flexDirection: "row",
        alignItems: "center",
        flexWrap: "wrap",
        gap: 6,
        paddingLeft: 6,
        paddingRight: 6,
        paddingTop: 5,
        paddingBottom: 5,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: containerBorder,
        backgroundColor: containerBg,
      }}
    >
      {quickThemes.map((meta) => {
        const isActive = meta.id === props.activeThemeId;
        return (
          <View
            testID={`theme-quick-pill-${meta.id}`}
            role="button"
            accessibilityLabel={`Switch theme to ${meta.name}`}
            accessibilityState={{ selected: isActive }}
            onPress={() => props.onSelectTheme(meta.id)}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              paddingLeft: 10,
              paddingRight: 10,
              paddingTop: 5,
              paddingBottom: 5,
              borderRadius: 8,
              borderWidth: 1,
              borderColor: isActive ? activeBorder : inactiveBorder,
              backgroundColor: isActive ? activeBg : inactiveBg,
            }}
          >
            <View
              style={{
                width: 6,
                height: 6,
                borderRadius: 3,
                backgroundColor: isActive ? t.tokens.accent_vivid : subtleDot,
              }}
            />
            <Text
              style={{
                fontSize: 12,
                fontWeight: isActive ? "600" : "500",
                color: isActive ? t.tokens.ink_active : t.tokens.ink_near,
              }}
            >
              {meta.name}
            </Text>
          </View>
        );
      })}

      <View
        style={{
          width: 1,
          height: 16,
          marginLeft: 2,
          marginRight: 2,
          backgroundColor: dividerColor,
        }}
      />

      <View
        testID="theme-quick-switcher-polarity"
        role="button"
        accessibilityLabel={`Switch to ${isDark ? "light" : "dark"} mode`}
        onPress={props.onTogglePolarity}
        style={{
          flexDirection: "row",
          alignItems: "center",
          paddingLeft: 10,
          paddingRight: 10,
          paddingTop: 5,
          paddingBottom: 5,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: inactiveBorder,
          backgroundColor: inactiveBg,
        }}
      >
        <Text
          style={{
            fontSize: 12,
            fontWeight: "600",
            color: t.tokens.ink_active,
          }}
        >
          {isDark ? "Dark" : "Light"}
        </Text>
      </View>

      <View
        testID="theme-quick-switcher-glass"
        role="button"
        accessibilityLabel={
          props.opaqueFallback
            ? "Turn frosted glass on"
            : "Turn frosted glass off"
        }
        accessibilityState={{ selected: glassActive }}
        onPress={props.onToggleOpaqueFallback}
        style={{
          flexDirection: "row",
          alignItems: "center",
          paddingLeft: 10,
          paddingRight: 10,
          paddingTop: 5,
          paddingBottom: 5,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: glassActive ? activeBorder : inactiveBorder,
          backgroundColor: glassActive ? activeBg : inactiveBg,
        }}
      >
        <Text
          style={{
            fontSize: 12,
            fontWeight: glassActive ? "600" : "500",
            color: glassActive ? t.tokens.ink_active : t.tokens.ink_distant,
          }}
        >
          {props.opaqueFallback ? "Glass Off" : "Glass On"}
        </Text>
      </View>
    </View>
  );
}
