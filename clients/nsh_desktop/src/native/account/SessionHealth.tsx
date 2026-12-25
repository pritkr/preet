/**
 * Semantic session health & privacy pill badges for Preet Account views.
 *
 * - Zero raw hex literals (semantic tokens from `ResolvedTheme` only).
 * - Zero blur inside pills/badges.
 * - Zero React `key` props; `numberOfLines` inside `style`.
 */

import { Text, View } from "nsh";
import { parseColorToRgba } from "../../kawarp_shader";
import type { ResolvedTheme } from "../../themes";
import { PreetIcon } from "../icons/PreetIcons";

export type SessionHealthStatus = "valid" | "expiring" | "expired";

export interface SessionHealthProps {
  readonly theme: ResolvedTheme;
  readonly status: SessionHealthStatus;
  readonly showAnonymousBadge?: boolean;
  readonly labelOverride?: string;
  readonly testID?: string;
}

function labelForStatus(status: SessionHealthStatus): string {
  switch (status) {
    case "valid":
      return "Valid";
    case "expiring":
      return "Expiring";
    case "expired":
      return "Expired";
  }
}

function accessibilityLabelForStatus(status: SessionHealthStatus): string {
  switch (status) {
    case "valid":
      return "Session status: Valid";
    case "expiring":
      return "Session status: Expiring soon";
    case "expired":
      return "Session status: Expired";
  }
}

function AnonymousOnlyBadge(props: { readonly theme: ResolvedTheme }) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const tone = t.tokens.ink_middle;

  return (
    <View
      testID="session-health-anonymous-badge"
      accessibilityLabel="Playback privacy: Anonymous only"
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: parseColorToRgba(t.tokens.border, isDark ? 0.9 : 0.95),
        backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.08 : 0.05),
        paddingLeft: 10,
        paddingRight: 10,
        paddingTop: 3,
        paddingBottom: 3,
      }}
    >
      <Text
        style={{
          fontSize: 12,
          lineHeight: 16,
          fontWeight: "600",
          color: tone,
          numberOfLines: 1,
        }}
      >
        Anonymous only
      </Text>
    </View>
  );
}

export function SessionHealth(props: SessionHealthProps) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const toneColor =
    props.status === "valid"
      ? t.tokens.status_ok
      : props.status === "expiring"
        ? t.tokens.status_warning
        : t.tokens.destructive;
  const bg = parseColorToRgba(toneColor, isDark ? 0.16 : 0.12);
  const border = parseColorToRgba(toneColor, isDark ? 0.44 : 0.34);
  const label = props.labelOverride ?? labelForStatus(props.status);

  return (
    <View
      testID={props.testID ?? "session-health"}
      style={{
        flexDirection: "row",
        alignItems: "center",
        flexWrap: "wrap",
        gap: 8,
      }}
    >
      <View
        testID={`session-health-pill-${props.status}`}
        accessibilityLabel={accessibilityLabelForStatus(props.status)}
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          borderRadius: 999,
          borderWidth: 1,
          borderColor: border,
          backgroundColor: bg,
          paddingLeft: 10,
          paddingRight: 10,
          paddingTop: 3,
          paddingBottom: 3,
        }}
      >
        {props.status === "valid" ? (
          <PreetIcon name="check" size={12} color={toneColor} strokeWidth={2.2} />
        ) : (
          <View
            style={{
              width: 6,
              height: 6,
              borderRadius: 3,
              backgroundColor: toneColor,
            }}
          />
        )}
        <Text
          style={{
            fontSize: 12,
            lineHeight: 16,
            fontWeight: "600",
            color: toneColor,
            numberOfLines: 1,
          }}
        >
          {label}
        </Text>
      </View>

      {props.showAnonymousBadge ? <AnonymousOnlyBadge theme={t} /> : null}
    </View>
  );
}
