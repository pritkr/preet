// Session health indicator showing valid, expiring, expired, verifying, or anonymous state.
import { Text, View } from "nsh";
import { parseColorToRgba } from "../../kawarp_shader";
import type { ResolvedTheme } from "../../themes";
import { PreetIcon } from "../icons/PreetIcons";
import {
  type AccountSnapshot,
  deriveAccountViewState,
  formatLastVerified,
} from "./account_model";

export interface SessionHealthProps {
  readonly theme: ResolvedTheme;
  readonly snapshot: AccountSnapshot;
  readonly nowMs?: number;
  readonly onVerify: () => void;
  readonly onReauthenticate?: () => void;
  readonly cookieCount?: number;
  readonly hasOAuth?: boolean;
  readonly quotaStatus?: "ok" | "rate_limited" | "unknown";
  readonly testID?: string;
}

export function SessionHealth(props: SessionHealthProps) {
  const t = props.theme;
  const viewState = deriveAccountViewState(props.snapshot, props.nowMs);
  const lastVerified = formatLastVerified(props.snapshot.lastVerifiedMs, props.nowMs);

  const badge = (() => {
    switch (viewState) {
      case "valid":
        return {
          label: "Session healthy",
          pill: "Healthy",
          detail: "Personalization is active.",
          showTimestamp: true,
          color: t.tokens.status_ok,
          icon: "check" as const,
        };
      case "verifying":
        return {
          label: "Verifying session…",
          pill: "Verifying",
          detail: "Checking your YouTube Music credentials securely.",
          showTimestamp: false,
          color: t.tokens.accent_vivid,
          icon: "clock" as const,
        };
      case "expiring":
        return {
          label: "Refresh recommended",
          pill: "Expiring",
          detail: "Refresh to keep Home and Library synced.",
          showTimestamp: true,
          color: t.tokens.status_warning,
          icon: "alert_circle" as const,
        };
      case "expired":
        return {
          label: "Session expired",
          pill: "Needs Re-auth",
          detail: "Sign in again to restore likes, playlists, history, and mixes.",
          showTimestamp: false,
          color: t.tokens.destructive,
          icon: "alert_circle" as const,
        };
      default:
        return {
          label: "Not signed in",
          pill: "Guest",
          detail: "Anonymous mode active. Sign in for personalized recommendations.",
          showTimestamp: false,
          color: t.tokens.ink_distant,
          icon: "user" as const,
        };
    }
  })();

  const canReauth = (viewState === "expired" || viewState === "expiring") && Boolean(props.onReauthenticate);

  const safeCookieCount =
    typeof props.cookieCount === "number" &&
    Number.isFinite(props.cookieCount) &&
    props.cookieCount >= 0
      ? Math.floor(props.cookieCount)
      : null;
  const hasOAuthProp = typeof props.hasOAuth === "boolean";
  const hasQuotaProp = props.quotaStatus !== undefined;
  const showDiagnostics =
    viewState !== "anonymous" && (safeCookieCount !== null || hasOAuthProp || hasQuotaProp);
  const cookieColor = safeCookieCount !== null && safeCookieCount > 0
    ? t.tokens.status_ok
    : t.tokens.status_warning;

  return (
    <View
      testID={props.testID}
      style={{
        borderRadius: 14,
        borderWidth: 1,
        borderColor: t.tokens.border,
        backgroundColor: t.tokens.elevated,
        padding: 14,
        gap: 10,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flex: 1, minWidth: 0 }}>
          <View
            style={{
              width: 32,
              height: 32,
              borderRadius: 999,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: parseColorToRgba(badge.color, 0.16),
            }}
          >
            <PreetIcon name={badge.icon} size={16} color={badge.color} />
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <Text style={{ fontSize: 13, fontWeight: "700", color: t.tokens.ink_active }}>
                {badge.label}
              </Text>
              <View
                testID={props.testID ? `${props.testID}-pill` : undefined}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 5,
                  paddingLeft: 8,
                  paddingRight: 8,
                  paddingTop: 2,
                  paddingBottom: 2,
                  borderRadius: 999,
                  backgroundColor: parseColorToRgba(badge.color, 0.16),
                }}
              >
                <View
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: 999,
                    backgroundColor: badge.color,
                  }}
                />
                <Text style={{ fontSize: 10, fontWeight: "700", color: badge.color }}>
                  {badge.pill}
                </Text>
              </View>
            </View>
            <Text style={{ fontSize: 12, color: t.tokens.ink_distant }}>
              {badge.detail}
            </Text>
            {badge.showTimestamp ? (
              <Text
                style={{
                  fontSize: 11,
                  color: t.tokens.ink_middle,
                  fontVariant: ["tabular-nums"],
                }}
              >
                Last verified {lastVerified}
              </Text>
            ) : null}
          </View>
        </View>

        {viewState !== "anonymous" ? (
          <View
            testID={props.testID ? `${props.testID}-verify` : undefined}
            role="button"
            disabled={props.snapshot.busy}
            accessibilityLabel="Verify session health"
            onPress={() => {
              if (!props.snapshot.busy) props.onVerify();
            }}
            hoverStyle={{ backgroundColor: parseColorToRgba(t.tokens.accent_vivid, 0.14) }}
            activeStyle={{ opacity: 0.8 }}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              paddingLeft: 10,
              paddingRight: 10,
              paddingTop: 6,
              paddingBottom: 6,
              borderRadius: 8,
              borderWidth: 1,
              borderColor: t.tokens.border,
              opacity: props.snapshot.busy ? 0.55 : 1,
            }}
          >
            <PreetIcon name="refresh" size={14} color={t.tokens.ink_active} />
            <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_active }}>
              Check
            </Text>
          </View>
        ) : null}
      </View>

      {canReauth && props.onReauthenticate ? (
        <View
          testID={props.testID ? `${props.testID}-reauth` : undefined}
          role="button"
          disabled={props.snapshot.busy}
          accessibilityLabel="Sign in again"
          onPress={() => {
            if (!props.snapshot.busy) props.onReauthenticate?.();
          }}
          hoverStyle={{ opacity: 0.9 }}
          activeStyle={{ opacity: 0.8 }}
          style={
            viewState === "expired"
              ? {
                  alignItems: "center",
                  justifyContent: "center",
                  paddingTop: 9,
                  paddingBottom: 9,
                  borderRadius: 10,
                  backgroundColor: t.tokens.accent_vivid,
                  opacity: props.snapshot.busy ? 0.6 : 1,
                }
              : {
                  alignItems: "center",
                  justifyContent: "center",
                  paddingTop: 8,
                  paddingBottom: 8,
                  borderRadius: 10,
                  borderWidth: 1,
                  borderColor: t.tokens.status_warning,
                  backgroundColor: parseColorToRgba(t.tokens.status_warning, 0.1),
                  opacity: props.snapshot.busy ? 0.6 : 1,
                }
          }
        >
          <Text
            style={{
              fontSize: 13,
              fontWeight: "700",
              color: viewState === "expired" ? t.tokens.on_accent : t.tokens.ink_active,
            }}
          >
            {viewState === "expired" ? "Sign in again" : "Re-auth now"}
          </Text>
        </View>
      ) : null}

      {showDiagnostics ? (
        <View
          testID={props.testID ? `${props.testID}-diagnostics` : undefined}
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            alignItems: "center",
            gap: 8,
            borderTopWidth: 1,
            borderColor: t.tokens.border,
            paddingTop: 8,
          }}
        >
          {safeCookieCount !== null ? (
            <View
              testID={props.testID ? `${props.testID}-diagnostics-cookies` : undefined}
              accessibilityLabel={
                safeCookieCount > 0
                  ? `${safeCookieCount} cookies stored`
                  : "No cookies stored"
              }
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 5,
                paddingLeft: 8,
                paddingRight: 8,
                paddingTop: 2,
                paddingBottom: 2,
                borderRadius: 999,
                backgroundColor: parseColorToRgba(cookieColor, 0.14),
              }}
            >
              <View
                style={{ width: 6, height: 6, borderRadius: 999, backgroundColor: cookieColor }}
              />
              <Text
                style={{
                  fontSize: 11,
                  fontWeight: "600",
                  color: cookieColor,
                  fontVariant: ["tabular-nums"],
                }}
              >
                {safeCookieCount > 0 ? `${safeCookieCount} cookies stored` : "No cookies"}
              </Text>
            </View>
          ) : null}
          {props.hasOAuth === true ? (
            <Text
              testID={props.testID ? `${props.testID}-diagnostics-oauth` : undefined}
              style={{
                fontSize: 11,
                fontWeight: "600",
                color: t.tokens.status_ok,
                fontVariant: ["tabular-nums"],
              }}
            >
              OAuth active
            </Text>
          ) : null}
          {props.quotaStatus === "ok" ? (
            <Text
              testID={props.testID ? `${props.testID}-diagnostics-quota` : undefined}
              style={{
                fontSize: 11,
                fontWeight: "600",
                color: t.tokens.status_ok,
                fontVariant: ["tabular-nums"],
              }}
            >
              Quota OK
            </Text>
          ) : null}
          {props.quotaStatus === "rate_limited" ? (
            <Text
              testID={props.testID ? `${props.testID}-diagnostics-quota` : undefined}
              style={{
                fontSize: 11,
                fontWeight: "600",
                color: t.tokens.status_warning,
                fontVariant: ["tabular-nums"],
              }}
            >
              Rate limited
            </Text>
          ) : null}
          {props.quotaStatus === "unknown" ? (
            <Text
              testID={props.testID ? `${props.testID}-diagnostics-quota` : undefined}
              style={{
                fontSize: 11,
                fontWeight: "600",
                color: t.tokens.ink_middle,
                fontVariant: ["tabular-nums"],
              }}
            >
              Quota unknown
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
