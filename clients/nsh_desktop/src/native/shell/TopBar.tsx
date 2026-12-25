/**
 * Reusable NSH 0.10.0 floating frosted-glass TopBar with macOS hidden-titlebar dragging.
 * Zero raw hex literals, zero N40 tokens, 100% semantic tokens from ResolvedTheme.
 */

import { signal, Text, View } from "nsh";
import { parseColorToRgba } from "../../kawarp_shader";
import { PREET_LAYOUT_METRICS } from "../../shared_tokens";
import type { ResolvedTheme } from "../../themes";
import { glassProps } from "../materials/glass_policy";
import { PreetIcon } from "../icons/PreetIcons";

export interface TopBarProps {
  readonly theme: ResolvedTheme;
  readonly title: string;
  readonly statusText: string;
  readonly height: number;
  readonly allowAmbient: boolean;
  readonly updateStaged: boolean;
  readonly commandPaletteOpen: boolean;
  readonly queueOpen: boolean;
  readonly queueCount: number;
  readonly connectionLabel?: string;
  readonly connectionActive?: boolean;
  readonly onApplyUpdate: () => void;
  readonly onOpenCommandPalette: () => void;
  readonly onToggleQueue: () => void;
}

export function TopBar(props: TopBarProps) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const allowAmbient = props.allowAmbient;
  const connectionActive = props.connectionActive ?? true;
  const connectionLabel =
    props.connectionLabel ?? (connectionActive ? "Connected" : "Offline");
  const safeQueueCount =
    Number.isFinite(props.queueCount) && props.queueCount > 0
      ? Math.floor(props.queueCount)
      : 0;
  const cmdHovered = signal(false);
  const queueHovered = signal(false);

  const interactiveStates = {
    hoverStyle: {
      backgroundColor: parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.14 : 0.10),
    },
    activeStyle: {
      opacity: 0.86,
    },
    focusVisibleStyle: {
      borderWidth: 1,
      borderColor: t.tokens.accent_vivid,
    },
  };

  const topBarGlass = glassProps(t, "TopBar", 0, {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    height: props.height,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingLeft: 24,
    paddingRight: 20,
    borderTopWidth: 0,
    borderLeftWidth: 0,
    borderRightWidth: 0,
  });

  const controlBg = parseColorToRgba(t.tokens.surface, allowAmbient ? 0.30 : 0.92);
  const updateBg = parseColorToRgba(t.tokens.elevated, allowAmbient ? 0.48 : 0.94);
  const statusAccent = connectionActive
    ? t.tokens.accent_vivid
    : t.tokens.status_warning;
  const statusPillBg = parseColorToRgba(
    statusAccent,
    allowAmbient ? (isDark ? 0.16 : 0.12) : isDark ? 0.22 : 0.14,
  );
  const statusPillBorder = parseColorToRgba(
    statusAccent,
    isDark ? 0.42 : 0.34,
  );

  return (
    <View
      testID="shell-top-bar"
      {...topBarGlass}
      desktop={{ windowDrag: true }}
    >
      <View style={{ flex: 1, minWidth: 0, gap: 1, paddingRight: 12 }}>
        <Text
          style={{
            color: t.tokens.ink_active,
            fontSize: 18,
            fontWeight: "600",
            numberOfLines: 1,
            textOverflow: "ellipsis",
          }}
        >
          {props.title}
        </Text>
        <Text
          style={{
            color: t.tokens.ink_distant,
            fontSize: 11,
            numberOfLines: 1,
            textOverflow: "ellipsis",
          }}
        >
          {props.statusText}
        </Text>
      </View>

      <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
        {/* Quick status / connection pill */}
        <View
          testID="top-bar-status-pill"
          accessibilityLabel={`Connection status: ${connectionLabel}`}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            borderRadius: 999,
            borderWidth: 1,
            borderColor: statusPillBorder,
            backgroundColor: statusPillBg,
            paddingLeft: 10,
            paddingRight: 10,
            paddingTop: 5,
            paddingBottom: 5,
          }}
        >
          <View
            style={{
              width: 6,
              height: 6,
              borderRadius: 3,
              backgroundColor: statusAccent,
            }}
          />
          <Text
            style={{
              fontSize: 11,
              fontWeight: "600",
              color: t.tokens.ink_near,
              numberOfLines: 1,
            }}
          >
            {connectionLabel}
          </Text>
        </View>

        {/* Fixed reserved 160x32 update pill slot — zero CLS */}
        <View
          testID="top-bar-update-slot"
          style={{
            width: PREET_LAYOUT_METRICS.updateSlotWidthDp,
            height: PREET_LAYOUT_METRICS.updateSlotHeightDp,
            alignItems: "flex-end",
            justifyContent: "center",
          }}
        >
          {props.updateStaged ? (
            <View
              testID="top-bar-update-pill"
              role="button"
              accessibilityLabel="Restart to update"
              desktop={{ windowDrag: false }}
              onPress={props.onApplyUpdate}
              {...interactiveStates}
              style={{
                width: PREET_LAYOUT_METRICS.updateSlotWidthDp,
                height: PREET_LAYOUT_METRICS.updateSlotHeightDp,
                borderRadius: 16,
                borderWidth: 1,
                borderColor: t.tokens.border,
                backgroundColor: updateBg,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text
                style={{
                  fontSize: 13,
                  fontWeight: "600",
                  color: t.tokens.ink_active,
                  numberOfLines: 1,
                }}
              >
                Restart to update
              </Text>
            </View>
          ) : null}
        </View>

        <View
          testID="top-bar-command-palette"
          role="button"
          accessibilityLabel="Open command palette"
          accessibilityState={{ expanded: props.commandPaletteOpen }}
          desktop={{ windowDrag: false }}
          onPress={props.onOpenCommandPalette}
          onMouseEnter={() => cmdHovered.set(true)}
          onMouseLeave={() => cmdHovered.set(false)}
          {...interactiveStates}
          style={{
            minWidth: 36,
            height: 36,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            gap: 5,
            borderRadius: 12,
            backgroundColor: controlBg,
            paddingLeft: 10,
            paddingRight: 10,
          }}
        >
          <PreetIcon
            name="command"
            size={13}
            color={
              props.commandPaletteOpen
                ? t.tokens.accent_vivid
                : cmdHovered()
                  ? t.tokens.ink_active
                  : t.tokens.ink_middle
            }
          />
          <Text
            style={{
              fontSize: 12,
              fontWeight: "600",
              color: cmdHovered() ? t.tokens.ink_active : t.tokens.ink_middle,
              numberOfLines: 1,
            }}
          >
            K
          </Text>
        </View>

        <View
          testID="top-bar-queue-toggle"
          role="button"
          accessibilityLabel={`Toggle queue panel (${safeQueueCount} tracks)`}
          accessibilityState={{ selected: props.queueOpen }}
          desktop={{ windowDrag: false }}
          onPress={props.onToggleQueue}
          onMouseEnter={() => queueHovered.set(true)}
          onMouseLeave={() => queueHovered.set(false)}
          {...interactiveStates}
          style={{
            minWidth: 36,
            height: 36,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            gap: 6,
            borderRadius: 12,
            backgroundColor: controlBg,
            paddingLeft: 10,
            paddingRight: 10,
          }}
        >
          <PreetIcon
            name="queue"
            size={14}
            color={
              props.queueOpen
                ? t.tokens.accent_vivid
                : queueHovered()
                  ? t.tokens.ink_active
                  : t.tokens.ink_middle
            }
          />
          <Text
            style={{
              fontSize: 12,
              fontWeight: "600",
              color: queueHovered() ? t.tokens.ink_active : t.tokens.ink_middle,
              numberOfLines: 1,
            }}
          >
            {safeQueueCount}
          </Text>
        </View>
      </View>
    </View>
  );
}
