/**
 * Reusable NSH 0.10.0 volume-boost safety confirmation modal (>150% gain).
 * Zero raw hex literals, zero N40 tokens, 100% semantic tokens from ResolvedTheme.
 */

import { Text, View } from "nsh";
import { parseColorToRgba } from "../../kawarp_shader";
import type { ResolvedTheme } from "../../themes";
import { glassProps } from "../materials/glass_policy";

export interface BoostSafetyModalProps {
  readonly theme: ResolvedTheme;
  readonly open: boolean;
  readonly pendingBoostPct: number;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}

export function BoostSafetyModal(props: BoostSafetyModalProps) {
  if (!props.open) return null;

  const t = props.theme;
  const isDark = t.polarity === "dark";
  const safePct = Number.isFinite(props.pendingBoostPct)
    ? Math.max(0, Math.min(200, Math.round(props.pendingBoostPct)))
    : 0;

  const scrimColor = parseColorToRgba(t.tokens.foundation, isDark ? 0.56 : 0.42);
  const badgeBg = parseColorToRgba(t.tokens.status_warning, isDark ? 0.18 : 0.14);
  const badgeBorder = parseColorToRgba(t.tokens.status_warning, isDark ? 0.48 : 0.38);
  const noteBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.05 : 0.04);
  const noteBorder = parseColorToRgba(t.tokens.border, isDark ? 0.72 : 0.85);
  const cancelBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.06 : 0.04);
  const cancelHoverBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.12 : 0.08);
  const focusStyle = {
    borderWidth: 1,
    borderColor: t.tokens.focus,
  };

  return (
    <View
      testID="boost-safety-modal-backdrop"
      style={{
        position: "absolute",
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        alignItems: "center",
        justifyContent: "center",
        padding: 20,
        backgroundColor: scrimColor,
      }}
    >
      <View
        testID="boost-safety-modal"
        accessibilityLabel={`Confirm volume boost to ${safePct}%`}
        {...glassProps(t, "Sheet", 24, {
          width: 416,
          maxWidth: "100%",
          borderTopWidth: 1,
          padding: 24,
          gap: 16,
        })}
      >
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <View
            style={{
              borderRadius: 999,
              borderWidth: 1,
              borderColor: badgeBorder,
              backgroundColor: badgeBg,
              paddingLeft: 10,
              paddingRight: 10,
              paddingTop: 4,
              paddingBottom: 4,
            }}
          >
            <Text
              style={{
                fontSize: 11,
                fontWeight: "700",
                color: t.tokens.status_warning,
              }}
            >
              Boost {safePct}%
            </Text>
          </View>
          <Text
            style={{
              fontSize: 11,
              fontWeight: "600",
              color: t.tokens.ink_distant,
            }}
          >
            Peak protection
          </Text>
        </View>

        <View style={{ gap: 8 }}>
          <Text
            style={{
              fontSize: 18,
              fontWeight: "700",
              color: t.tokens.ink_active,
            }}
          >
            Volume boost above 150%
          </Text>
          <Text
            style={{
              fontSize: 13,
              lineHeight: 19,
              color: t.tokens.ink_middle,
            }}
          >
            Preet softens sudden volume spikes to protect your ears and speakers, and automatically resets volume to 100% when you switch audio devices.
          </Text>
        </View>

        <View
          style={{
            borderRadius: 12,
            borderWidth: 1,
            borderColor: noteBorder,
            backgroundColor: noteBg,
            paddingLeft: 12,
            paddingRight: 12,
            paddingTop: 10,
            paddingBottom: 10,
            gap: 4,
          }}
        >
          <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_near }}>
            Safety guardrails active
          </Text>
          <Text style={{ fontSize: 12, lineHeight: 17, color: t.tokens.ink_middle }}>
            Automatic peak protection · Resets to 100% on device switch
          </Text>
        </View>

        <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 10, paddingTop: 2 }}>
          <View
            testID="boost-safety-cancel"
            role="button"
            accessibilityLabel="Cancel volume boost"
            onPress={props.onCancel}
            hoverStyle={{ backgroundColor: cancelHoverBg }}
            activeStyle={{ opacity: 0.84 }}
            focusVisibleStyle={focusStyle}
            style={{
              borderRadius: 12,
              borderWidth: 1,
              borderColor: t.tokens.border,
              backgroundColor: cancelBg,
              paddingLeft: 16,
              paddingRight: 16,
              paddingTop: 9,
              paddingBottom: 9,
            }}
          >
            <Text style={{ fontSize: 13, fontWeight: "600", color: t.tokens.ink_active }}>
              Cancel
            </Text>
          </View>
          <View
            testID="boost-safety-confirm"
            role="button"
            accessibilityLabel={`Allow volume boost to ${safePct}%`}
            onPress={props.onConfirm}
            hoverStyle={{ opacity: 0.92 }}
            activeStyle={{ opacity: 0.82 }}
            focusVisibleStyle={focusStyle}
            style={{
              borderRadius: 12,
              backgroundColor: t.tokens.accent_vivid,
              paddingLeft: 16,
              paddingRight: 16,
              paddingTop: 9,
              paddingBottom: 9,
            }}
          >
            <Text style={{ fontSize: 13, fontWeight: "700", color: t.tokens.on_accent }}>
              Allow {safePct}%
            </Text>
          </View>
        </View>
      </View>
    </View>
  );
}
