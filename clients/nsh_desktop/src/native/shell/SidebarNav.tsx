/**
 * Reusable NSH 0.10.0 desktop sidebar navigation shell.
 * Supports expanded (232dp) and compact rail (72dp) widths with hidden-titlebar drag zone.
 * Zero raw hex literals, zero N40 tokens, 100% semantic tokens from ResolvedTheme.
 */

import { Text, View } from "nsh";
import { parseColorToRgba } from "../../kawarp_shader";
import { NAV_ITEMS, type RouteId } from "../../model/player_model";
import { PREET_LAYOUT_METRICS } from "../../shared_tokens";
import type { ResolvedTheme, ThemeId } from "../../themes";
import { glassProps } from "../materials/glass_policy";
import { PreetIcon, type PreetIconName } from "../icons/PreetIcons";
import { ThemeQuickSwitcher } from "./ThemeQuickSwitcher";
import { computeSidebarTopPadding } from "./shell_helpers";

export interface SidebarNavProps {
  readonly theme: ResolvedTheme;
  readonly activeRoute: RouteId;
  readonly activeThemeId: ThemeId;
  readonly allowAmbient: boolean;
  readonly opaqueFallback: boolean;
  readonly isDesktop: boolean;
  readonly titleBarHeight: number;
  readonly compact?: boolean;
  readonly bridgeBackend: "mpv" | "ffplay" | "none";
  readonly onSelectRoute: (route: RouteId) => void;
  readonly onSelectTheme: (id: ThemeId) => void;
  readonly onTogglePolarity: () => void;
  readonly onToggleOpaqueFallback: () => void;
  readonly interactiveStates?: Record<string, unknown>;
}

const NAV_ICON_NAMES: Readonly<Record<RouteId, PreetIconName>> = {
  home: "explore",
  search: "search",
  library: "library",
  now_playing: "now_playing",
  lyrics: "lyrics",
  video_watch: "video",
  themes: "themes",
  account: "user",
  settings: "settings",
};

export function SidebarNav(props: SidebarNavProps) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const compact = Boolean(props.compact);
  const sidebarWidth = compact
    ? PREET_LAYOUT_METRICS.sidebarRailDp
    : PREET_LAYOUT_METRICS.sidebarExpandedDp;
  const sidebarTopPad = computeSidebarTopPadding(props.isDesktop, props.titleBarHeight);
  const interactiveProps = props.interactiveStates ?? {};
  const bridgeOnline = props.bridgeBackend !== "none";

  const sidebarGlass = glassProps(t, "Sidebar", 0, {
    width: sidebarWidth,
    flexShrink: 0,
    borderTopWidth: 0,
    borderBottomWidth: 0,
    borderLeftWidth: 0,
    paddingTop: sidebarTopPad,
    paddingRight: compact ? 10 : 18,
    paddingBottom: 18,
    paddingLeft: compact ? 10 : 18,
    justifyContent: "space-between",
    alignItems: compact ? "center" : undefined,
  });

  const dragZoneHeight = Math.max(44, props.titleBarHeight || 52);

  return (
    <View testID="sidebar-nav" {...sidebarGlass}>
      {/* Invisible native drag strip behind floating macOS traffic lights */}
      {props.isDesktop ? (
        <View
          testID="sidebar-drag-zone"
          desktop={{ windowDrag: true }}
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            height: dragZoneHeight,
          }}
        />
      ) : null}

      <View
        style={{
          width: "100%",
          gap: compact ? 18 : 22,
          alignItems: compact ? "center" : undefined,
        }}
      >
        {compact ? (
          <View
            accessibilityLabel="Preet"
            style={{
              width: 36,
              height: 36,
              borderRadius: 10,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.18 : 0.14),
            }}
          >
            <Text
              style={{
                color: t.tokens.ink_active,
                fontSize: 16,
                fontWeight: "700",
                numberOfLines: 1,
              }}
            >
              P
            </Text>
          </View>
        ) : (
          <View style={{ gap: 3, paddingLeft: 6 }}>
            <Text
              style={{
                color: t.tokens.ink_active,
                fontSize: 22,
                fontWeight: "700",
                numberOfLines: 1,
                textOverflow: "ellipsis",
              }}
            >
              Preet
            </Text>
            <Text
              style={{
                color: t.tokens.ink_distant,
                fontSize: 12,
                numberOfLines: 1,
                textOverflow: "ellipsis",
              }}
            >
              {t.theme.name} · {t.polarity}
            </Text>
          </View>
        )}

        <View
          style={{
            width: "100%",
            gap: 4,
            alignItems: compact ? "center" : undefined,
          }}
        >
          {NAV_ITEMS.map((item) => {
            const active = props.activeRoute === item.id;
            const iconColor = active ? t.tokens.accent_vivid : t.tokens.ink_middle;
            return (
              <View
                testID={`sidebar-nav-${item.id}`}
                role="button"
                accessibilityLabel={item.label}
                accessibilityState={{ selected: active }}
                desktop={{ windowDrag: false }}
                onPress={() => props.onSelectRoute(item.id)}
                {...interactiveProps}
                style={{
                  width: compact ? 44 : undefined,
                  height: 40,
                  flexDirection: compact ? undefined : "row",
                  alignItems: "center",
                  justifyContent: compact ? "center" : undefined,
                  gap: compact ? 0 : 12,
                  borderRadius: 12,
                  paddingLeft: compact ? 0 : 12,
                  paddingRight: compact ? 0 : 12,
                  paddingTop: 0,
                  paddingBottom: 0,
                  backgroundColor: active
                    ? parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.22 : 0.16)
                    : undefined,
                }}
              >
                <PreetIcon
                  name={NAV_ICON_NAMES[item.id]}
                  size={20}
                  strokeWidth={1.75}
                  color={iconColor}
                />
                {compact ? null : (
                  <Text
                    style={{
                      color: active ? t.tokens.ink_active : t.tokens.ink_middle,
                      fontSize: 14,
                      fontWeight: active ? "600" : "500",
                      numberOfLines: 1,
                      textOverflow: "ellipsis",
                    }}
                  >
                    {item.label}
                  </Text>
                )}
              </View>
            );
          })}
        </View>

        {compact ? null : (
          <ThemeQuickSwitcher
            theme={t}
            activeThemeId={props.activeThemeId}
            allowAmbient={props.allowAmbient}
            opaqueFallback={props.opaqueFallback}
            onSelectTheme={props.onSelectTheme}
            onTogglePolarity={props.onTogglePolarity}
            onToggleOpaqueFallback={props.onToggleOpaqueFallback}
          />
        )}
      </View>

      {bridgeOnline ? null : compact ? (
        <View
          testID="sidebar-bridge-status"
          accessibilityLabel="Offline"
          style={{
            width: 44,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: t.tokens.border,
            backgroundColor: parseColorToRgba(
              t.tokens.surface,
              props.allowAmbient ? 0.26 : 0.92,
            ),
            paddingTop: 8,
            paddingBottom: 8,
            alignItems: "center",
            justifyContent: "center",
            gap: 4,
          }}
        >
          <View
            style={{
              width: 6,
              height: 6,
              borderRadius: 3,
              backgroundColor: t.tokens.ink_distant,
            }}
          />
          <Text
            style={{
              color: t.tokens.ink_distant,
              fontSize: 10,
              fontWeight: "600",
              numberOfLines: 1,
            }}
          >
            Off
          </Text>
        </View>
      ) : (
        <View
          testID="sidebar-bridge-status"
          accessibilityLabel="Offline"
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: t.tokens.border,
            backgroundColor: parseColorToRgba(
              t.tokens.surface,
              props.allowAmbient ? 0.26 : 0.92,
            ),
            paddingTop: 9,
            paddingBottom: 9,
            paddingLeft: 12,
            paddingRight: 12,
          }}
        >
          <View
            style={{
              width: 6,
              height: 6,
              borderRadius: 3,
              backgroundColor: t.tokens.ink_distant,
            }}
          />
          <Text
            style={{
              color: t.tokens.ink_distant,
              fontSize: 12,
              fontWeight: "500",
              numberOfLines: 1,
              textOverflow: "ellipsis",
            }}
          >
            Offline
          </Text>
        </View>
      )}
    </View>
  );
}
