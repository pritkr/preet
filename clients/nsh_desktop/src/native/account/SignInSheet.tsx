// Unified Sign-In sheet with tabs for all 3 methods: Browser, Cookie Import, and Device Code (TV).
import { Text, View, signal } from "nsh";
import { parseColorToRgba } from "../../kawarp_shader";
import type { ResolvedTheme } from "../../themes";
import { PreetIcon, type PreetIconName } from "../icons/PreetIcons";
import {
  type CookieInputKind,
  type DeviceCodeState,
  type ParsedCookieEntry,
  type SignInMethod,
  humanizeAuthError,
  initialDeviceCodeState,
} from "./account_model";
import { BrowserSignInView } from "./BrowserSignInView";
import { CookieImportView } from "./CookieImportView";
import { DeviceCodeSignInView } from "./DeviceCodeSignInView";

export interface SignInSheetProps {
  readonly theme: ResolvedTheme;
  readonly initialMethod?: SignInMethod;
  readonly busy?: boolean;
  readonly error?: string | null;
  readonly deviceCodeState?: DeviceCodeState;
  readonly onOpenBrowser?: () => void;
  readonly onCaptureBrowserSession?: () => void;
  readonly onCaptureNativeCookies?: () => Promise<readonly ParsedCookieEntry[] | string | null>;
  readonly onImportCookies: (kind: CookieInputKind, payload: string) => void;
  readonly onStartDeviceCode: () => void;
  readonly onPollDeviceCode?: () => void;
  readonly onOpenVerificationUrl?: (url: string) => void;
  readonly onCancelDeviceCode?: () => void;
  readonly onClose?: () => void;
  readonly testID?: string;
}

function focusRing(t: ResolvedTheme) {
  return {
    outlineWidth: 2,
    outlineColor: t.tokens.focus,
    outlineStyle: "solid" as const,
    outlineOffset: 2,
  };
}

const METHOD_TABS: readonly {
  readonly id: SignInMethod;
  readonly label: string;
  readonly icon: PreetIconName;
}[] = [
  { id: "browser", label: "Browser", icon: "external_link" },
  { id: "device_code", label: "Device Code", icon: "sparkles" },
  { id: "import", label: "Cookies", icon: "shield" },
];

export function SignInSheet(props: SignInSheetProps) {
  const activeMethod = signal<SignInMethod>(props.initialMethod ?? "browser");
  const t = props.theme;
  const deviceState = props.deviceCodeState ?? initialDeviceCodeState();
  const errorText = props.error ? humanizeAuthError(props.error) : null;

  return (
    <View
      testID={props.testID}
      style={{
        borderRadius: 18,
        borderWidth: 1,
        borderColor: t.tokens.border,
        backgroundColor: t.tokens.surface,
        padding: 18,
        gap: 16,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text role="header" style={{ fontSize: 19, lineHeight: 24, fontWeight: "700", color: t.tokens.ink_active }}>
            Sign in to YouTube Music
          </Text>
          <Text style={{ fontSize: 12, lineHeight: 17, color: t.tokens.ink_distant }}>
            Unlock personalized Home, Library, Likes, Playlists, History, Subscriptions, and Mixes.
          </Text>
        </View>
        {props.onClose ? (
          <View
            testID={props.testID ? `${props.testID}-close` : undefined}
            role="button"
            accessibilityLabel="Close sign-in sheet"
            onPress={props.onClose}
            hoverStyle={{ backgroundColor: parseColorToRgba(t.tokens.ink_active, 0.1) }}
            activeStyle={{ opacity: 0.75 }}
            focusVisibleStyle={focusRing(t)}
            style={{
              minWidth: 44,
              minHeight: 44,
              flexShrink: 0,
              borderRadius: 999,
              alignItems: "center",
              justifyContent: "center",
              borderWidth: 1,
              borderColor: t.tokens.border,
            }}
          >
            <PreetIcon name="close" size={16} color={t.tokens.ink_middle} />
          </View>
        ) : null}
      </View>

      <View
        style={{
          flexDirection: "row",
          padding: 3,
          borderRadius: 12,
          borderWidth: 1,
          borderColor: t.tokens.border,
          backgroundColor: t.tokens.elevated,
          gap: 3,
        }}
      >
        <Each of={METHOD_TABS} key={(tab) => tab.id}>
          {(tab) => {
            const method = tab();
            const active = activeMethod() === method.id;
            return (
              <View
                testID={props.testID ? `${props.testID}-tab-${method.id}` : undefined}
                role="button"
                accessibilityLabel={`Sign in with ${method.label}`}
                accessibilityState={{ selected: active }}
                onPress={() => activeMethod.set(method.id)}
                hoverStyle={{ backgroundColor: parseColorToRgba(t.tokens.accent_vivid, 0.1) }}
                activeStyle={{ opacity: 0.85 }}
                focusVisibleStyle={focusRing(t)}
                style={{
                  flex: 1,
                  minWidth: 44,
                  minHeight: 44,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 6,
                  paddingLeft: 10,
                  paddingRight: 10,
                  paddingTop: 10,
                  paddingBottom: 10,
                  borderRadius: 9,
                  borderWidth: 1,
                  borderColor: active ? parseColorToRgba(t.tokens.accent_vivid, 0.55) : "transparent",
                  backgroundColor: active
                    ? parseColorToRgba(t.tokens.accent_vivid, 0.18)
                    : "transparent",
                }}
              >
                <PreetIcon
                  name={method.icon}
                  size={13}
                  color={active ? t.tokens.accent_vivid : t.tokens.ink_middle}
                />
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: active ? "700" : "600",
                    color: active ? t.tokens.accent_vivid : t.tokens.ink_middle,
                  }}
                >
                  {method.label}
                </Text>
              </View>
            );
          }}
        </Each>
      </View>

      {activeMethod() === "browser" ? (
        <BrowserSignInView
          theme={t}
          busy={props.busy}
          error={errorText}
          onOpenBrowser={props.onOpenBrowser}
          onCaptureSession={props.onCaptureBrowserSession}
          onCaptureNativeCookies={props.onCaptureNativeCookies}
          onSubmitBrowserCookies={(payload) => props.onImportCookies("browser_cookies", payload)}
          testID={props.testID ? `${props.testID}-browser` : undefined}
        />
      ) : activeMethod() === "device_code" ? (
        <DeviceCodeSignInView
          theme={t}
          state={deviceState}
          onStart={props.onStartDeviceCode}
          onPollNow={props.onPollDeviceCode}
          onOpenVerificationUrl={props.onOpenVerificationUrl}
          onCancel={props.onCancelDeviceCode}
          testID={props.testID ? `${props.testID}-device` : undefined}
        />
      ) : (
        <CookieImportView
          theme={t}
          busy={props.busy}
          error={errorText}
          onImport={props.onImportCookies}
          testID={props.testID ? `${props.testID}-import` : undefined}
        />
      )}

      <View
        testID={props.testID ? `${props.testID}-guest-note` : undefined}
        style={{
          flexDirection: "row",
          alignItems: "flex-start",
          gap: 6,
          borderTopWidth: 1,
          borderColor: t.tokens.border,
          paddingTop: 10,
        }}
      >
        <PreetIcon name="shield" size={12} color={t.tokens.ink_distant} />
        <Text style={{ fontSize: 11, lineHeight: 15, color: t.tokens.ink_distant, flex: 1 }}>
          No account? You can browse and play as a guest anytime — sign in only unlocks personalization.
        </Text>
      </View>
    </View>
  );
}
