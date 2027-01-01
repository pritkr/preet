// Sign-out confirmation sheet that explains encrypted vault wiping clearly.
import { Text, View } from "nsh";
import { parseColorToRgba } from "../../kawarp_shader";
import type { ResolvedTheme } from "../../themes";
import { PreetIcon } from "../icons/PreetIcons";

function focusRing(t: ResolvedTheme) {
  return {
    outlineWidth: 2,
    outlineColor: t.tokens.focus,
    outlineStyle: "solid" as const,
    outlineOffset: 2,
  };
}

export interface SignOutSheetProps {
  readonly theme: ResolvedTheme;
  readonly accountName?: string;
  readonly busy?: boolean;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
  readonly testID?: string;
}

export function SignOutSheet(props: SignOutSheetProps) {
  const t = props.theme;
  const label = props.accountName?.trim() || "your YouTube Music account";

  return (
    <View
      testID={props.testID}
      style={{
        borderRadius: 18,
        borderWidth: 1,
        borderColor: t.tokens.border,
        backgroundColor: t.tokens.elevated,
        padding: 18,
        gap: 14,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <View
          style={{
            width: 40,
            height: 40,
            flexShrink: 0,
            borderRadius: 999,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: parseColorToRgba(t.tokens.destructive, 0.14),
          }}
        >
          <PreetIcon name="log_out" size={18} color={t.tokens.destructive} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text role="header" style={{ fontSize: 17, lineHeight: 22, fontWeight: "700", color: t.tokens.ink_active }}>
            Sign out of Preet?
          </Text>
          <Text style={{ fontSize: 12, lineHeight: 17, color: t.tokens.ink_distant }}>
            This signs out of {label} and wipes the encrypted local vault.
          </Text>
        </View>
      </View>

      <View
        style={{
          borderRadius: 12,
          borderWidth: 1,
          borderColor: t.tokens.border,
          backgroundColor: t.tokens.foundation,
          padding: 12,
          gap: 10,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 9 }}>
          <View
            style={{
              width: 8,
              height: 8,
              borderRadius: 999,
              marginTop: 4,
              backgroundColor: t.tokens.destructive,
            }}
          />
          <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
            <Text style={{ fontSize: 12, fontWeight: "700", color: t.tokens.ink_active }}>
              Removed on this device
            </Text>
            <Text style={{ fontSize: 12, color: t.tokens.ink_middle }}>
              Cookies, OAuth tokens, and your local vault key.
            </Text>
          </View>
        </View>

        <View style={{ height: 1, backgroundColor: t.tokens.border }} />

        <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 9 }}>
          <View
            style={{
              width: 8,
              height: 8,
              borderRadius: 999,
              marginTop: 4,
              backgroundColor: t.tokens.status_ok,
            }}
          />
          <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
            <Text style={{ fontSize: 12, fontWeight: "700", color: t.tokens.ink_active }}>
              Kept safe
            </Text>
            <Text style={{ fontSize: 12, color: t.tokens.ink_middle }}>
              Local downloads and playlists.
            </Text>
          </View>
        </View>
      </View>

      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 10 }}>
        <View
          testID={props.testID ? `${props.testID}-cancel` : undefined}
          role="button"
          disabled={props.busy}
          accessibilityLabel="Cancel sign out"
          onPress={() => {
            if (!props.busy) props.onCancel();
          }}
          hoverStyle={{ backgroundColor: parseColorToRgba(t.tokens.ink_active, 0.08) }}
          activeStyle={{ opacity: 0.8 }}
          focusVisibleStyle={focusRing(t)}
          style={{
            minWidth: 44,
            minHeight: 44,
            alignItems: "center",
            justifyContent: "center",
            paddingLeft: 16,
            paddingRight: 16,
            paddingTop: 10,
            paddingBottom: 10,
            borderRadius: 10,
            borderWidth: 1,
            borderColor: t.tokens.border,
            opacity: props.busy ? 0.6 : 1,
          }}
        >
          <Text style={{ fontSize: 13, fontWeight: "600", color: t.tokens.ink_active }}>
            Cancel
          </Text>
        </View>

        <View
          testID={props.testID ? `${props.testID}-confirm` : undefined}
          role="button"
          disabled={props.busy}
          accessibilityLabel="Confirm sign out and wipe vault"
          onPress={() => {
            if (!props.busy) props.onConfirm();
          }}
          hoverStyle={{ opacity: 0.9 }}
          activeStyle={{ opacity: 0.8 }}
          focusVisibleStyle={focusRing(t)}
          style={{
            minWidth: 44,
            minHeight: 44,
            alignItems: "center",
            justifyContent: "center",
            paddingLeft: 16,
            paddingRight: 16,
            paddingTop: 10,
            paddingBottom: 10,
            borderRadius: 10,
            backgroundColor: t.tokens.destructive,
            opacity: props.busy ? 0.6 : 1,
          }}
        >
          <Text style={{ fontSize: 13, fontWeight: "700", color: t.tokens.on_accent }}>
            {props.busy ? "Signing out…" : "Sign out & wipe vault"}
          </Text>
        </View>
      </View>
    </View>
  );
}
