/**
 * Calm centered confirmation modal for signing out of Preet.
 *
 * - Max width 440pt, radius 22, frosted outer surface via `glassProps("Sheet")`.
 * - Zero blur inside buttons/rows.
 * - Cancel is the safe primary default; Sign out uses semantic critical tint.
 * - Zero raw hex literals; zero React `key` props; `numberOfLines` inside `style`.
 */

import { Text, View } from "nsh";
import { parseColorToRgba } from "../../kawarp_shader";
import type { ResolvedTheme } from "../../themes";
import { PreetIcon } from "../icons/PreetIcons";
import { glassProps } from "../materials/glass_policy";
import { sanitizeSafeMessage } from "./account_model";

export interface SignOutSheetProps {
  readonly open: boolean;
  readonly theme: ResolvedTheme;
  readonly channelName?: string | null;
  readonly busy?: boolean;
  readonly errorMessage?: string | null;
  readonly onCancel: () => void;
  readonly onConfirmSignOut: () => void;
}

export function SignOutSheet(props: SignOutSheetProps) {
  if (!props.open) return null;

  const t = props.theme;
  const isDark = t.polarity === "dark";
  const busy = props.busy ?? false;
  const scrimColor = parseColorToRgba(t.tokens.foundation, isDark ? 0.56 : 0.36);
  const sheetGlass = glassProps(t, "Sheet", 22, {
    width: "100%",
    maxWidth: 440,
    padding: 24,
    gap: 18,
  });

  const criticalBg = parseColorToRgba(t.tokens.destructive, isDark ? 0.18 : 0.12);
  const criticalBorder = parseColorToRgba(t.tokens.destructive, isDark ? 0.48 : 0.38);
  const closeBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.08 : 0.06);

  const channelSuffix =
    props.channelName && props.channelName.trim().length > 0
      ? ` for ${props.channelName.trim()}`
      : "";
  const safeErrorMessage = props.errorMessage
    ? sanitizeSafeMessage(
        props.errorMessage,
        "Couldn't sign out right now. Please try again.",
      )
    : null;

  return (
    <View
      testID="sign-out-sheet-backdrop"
      accessibilityLabel="Sign out confirmation dialog"
      style={{
        position: "absolute",
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        zIndex: 95,
        backgroundColor: scrimColor,
        alignItems: "center",
        justifyContent: "center",
        padding: 24,
      }}
      onPress={busy ? undefined : props.onCancel}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !busy) {
          props.onCancel();
        }
      }}
    >
      <View
        testID="sign-out-sheet-card"
        {...(sheetGlass.ios ? { ios: sheetGlass.ios } : {})}
        {...(sheetGlass.windows ? { windows: sheetGlass.windows } : {})}
        style={sheetGlass.style}
        onPress={() => {
          // Absorb presses inside the modal card so backdrop dismissal does not fire.
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape" && !busy) {
            props.onCancel();
          }
        }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "flex-start",
            justifyContent: "space-between",
            gap: 12,
          }}
        >
          <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
            <Text
              style={{
                fontSize: 20,
                lineHeight: 26,
                fontWeight: "600",
                color: t.tokens.ink_active,
              }}
            >
              Sign out of Preet?
            </Text>
            <Text
              style={{
                fontSize: 14,
                lineHeight: 20,
                color: t.tokens.ink_near,
              }}
            >
              {`This removes your local session cookies and saved account details${channelSuffix} from this device.`}
            </Text>
          </View>

          <View
            testID="sign-out-sheet-close"
            accessibilityLabel="Close sign out dialog"
            style={{
              width: 32,
              height: 32,
              borderRadius: 16,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: closeBg,
              opacity: busy ? 0.5 : 1,
            }}
            onPress={busy ? undefined : props.onCancel}
          >
            <PreetIcon name="close" size={16} color={t.tokens.ink_middle} />
          </View>
        </View>

        <View
          style={{
            borderRadius: 14,
            borderWidth: 1,
            borderColor: t.tokens.border,
            backgroundColor: parseColorToRgba(t.tokens.surface, isDark ? 0.55 : 0.72),
            padding: 14,
            gap: 4,
          }}
        >
          <Text
            style={{
              fontSize: 13,
              lineHeight: 18,
              fontWeight: "600",
              color: t.tokens.ink_active,
            }}
          >
            You can keep listening anonymously
          </Text>
          <Text
            style={{
              fontSize: 13,
              lineHeight: 18,
              color: t.tokens.ink_middle,
            }}
          >
            Local preferences, themes, and downloaded files stay on this device. You can sign in again or import cookies at any time.
          </Text>
        </View>

        {safeErrorMessage ? (
          <View
            testID="sign-out-sheet-error"
            accessibilityLabel={safeErrorMessage}
            style={{
              borderRadius: 12,
              borderWidth: 1,
              borderColor: criticalBorder,
              backgroundColor: criticalBg,
              paddingLeft: 12,
              paddingRight: 12,
              paddingTop: 10,
              paddingBottom: 10,
            }}
          >
            <Text
              style={{
                fontSize: 13,
                lineHeight: 18,
                color: t.tokens.destructive,
              }}
            >
              {safeErrorMessage}
            </Text>
          </View>
        ) : null}

        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "flex-end",
            gap: 10,
            paddingTop: 4,
          }}
        >
          <View
            testID="sign-out-sheet-cancel"
            accessibilityLabel="Cancel sign out"
            style={{
              borderRadius: 12,
              backgroundColor: t.tokens.accent_vivid,
              paddingLeft: 18,
              paddingRight: 18,
              paddingTop: 10,
              paddingBottom: 10,
              minHeight: 40,
              alignItems: "center",
              justifyContent: "center",
              opacity: busy ? 0.6 : 1,
            }}
            onPress={busy ? undefined : props.onCancel}
          >
            <Text
              style={{
                fontSize: 14,
                lineHeight: 20,
                fontWeight: "600",
                color: t.tokens.on_accent,
                numberOfLines: 1,
              }}
            >
              Cancel
            </Text>
          </View>

          <View
            testID="sign-out-sheet-confirm"
            accessibilityLabel={busy ? "Signing out" : "Confirm sign out"}
            style={{
              borderRadius: 12,
              borderWidth: 1,
              borderColor: criticalBorder,
              backgroundColor: criticalBg,
              paddingLeft: 18,
              paddingRight: 18,
              paddingTop: 10,
              paddingBottom: 10,
              minHeight: 40,
              alignItems: "center",
              justifyContent: "center",
              opacity: busy ? 0.6 : 1,
            }}
            onPress={busy ? undefined : props.onConfirmSignOut}
          >
            <Text
              style={{
                fontSize: 14,
                lineHeight: 20,
                fontWeight: "600",
                color: t.tokens.destructive,
                numberOfLines: 1,
              }}
            >
              {busy ? "Signing out..." : "Sign out"}
            </Text>
          </View>
        </View>
      </View>
    </View>
  );
}
