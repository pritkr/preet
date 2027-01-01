// OAuth / Device Code (TV) sign-in flow: displays user code, verification URL, expiry, and polling status.
import { Clipboard, Text, View, effect, signal } from "nsh";
import { parseColorToRgba } from "../../kawarp_shader";
import type { ResolvedTheme } from "../../themes";
import { PreetIcon } from "../icons/PreetIcons";
import {
  type DeviceCodeState,
  formatDeviceCodeExpiry,
  humanizeAuthError,
} from "./account_model";

export interface DeviceCodeSignInViewProps {
  readonly theme: ResolvedTheme;
  readonly state: DeviceCodeState;
  readonly nowMs?: number;
  readonly onStart: () => void;
  readonly onPollNow?: () => void;
  readonly onOpenVerificationUrl?: (url: string) => void;
  readonly onCancel?: () => void;
  readonly testID?: string;
}

const PAIRING_STEPS: readonly { readonly index: number; readonly label: string }[] = [
  { index: 1, label: "Copy your code" },
  { index: 2, label: "Open the verification page" },
  { index: 3, label: "Approve the sign-in in your browser" },
];

type CopyFeedback = "idle" | "copied" | "failed";

interface NavigatorClipboardLike {
  readonly writeText?: (text: string) => Promise<unknown>;
}

function navigatorClipboard(): NavigatorClipboardLike | null {
  const nav = (globalThis as unknown as { navigator?: { clipboard?: NavigatorClipboardLike } }).navigator;
  return nav?.clipboard ?? null;
}

// Writes the pairing code on demand — nothing is cached in module scope.
async function writeClipboardText(text: string): Promise<boolean> {
  const navClip = navigatorClipboard();
  if (typeof navClip?.writeText === "function") {
    try {
      await navClip.writeText(text);
      return true;
    } catch {
      // Web clipboard permission refused — fall through to the native clipboard module.
    }
  }
  try {
    if (typeof Clipboard?.writeText === "function") {
      const result = await Clipboard.writeText(text);
      return result !== "failed";
    }
  } catch {
    // Clipboard unavailable.
  }
  return false;
}

interface NumberedStepProps {
  readonly theme: ResolvedTheme;
  readonly index: number;
  readonly label: string;
}

function NumberedStep(props: NumberedStepProps) {
  const t = props.theme;
  return (
    <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
      <View
        style={{
          width: 18,
          height: 18,
          borderRadius: 999,
          alignItems: "center",
          justifyContent: "center",
          borderWidth: 1,
          borderColor: parseColorToRgba(t.tokens.accent_vivid, 0.45),
          backgroundColor: parseColorToRgba(t.tokens.accent_vivid, 0.14),
          marginTop: 1,
        }}
      >
        <Text
          style={{
            fontSize: 10,
            fontWeight: "700",
            color: t.tokens.accent_vivid,
            fontVariant: ["tabular-nums"],
          }}
        >
          {props.index}
        </Text>
      </View>
      <Text style={{ fontSize: 12, lineHeight: 17, color: t.tokens.ink_middle, flex: 1 }}>
        {props.label}
      </Text>
    </View>
  );
}

export function DeviceCodeSignInView(props: DeviceCodeSignInViewProps) {
  const t = props.theme;
  const s = props.state;
  const expiryText = formatDeviceCodeExpiry(s.expiresAtMs, props.nowMs);
  const isWaiting = s.phase === "awaiting_user" || s.phase === "polling";
  const errorText = s.errorMessage ? humanizeAuthError(s.errorMessage) : null;
  const copyFeedback = signal<CopyFeedback>("idle");

  let copyResetTimer: number | undefined;
  const stopCopyTimer = () => {
    if (copyResetTimer !== undefined) {
      clearTimeout(copyResetTimer);
      copyResetTimer = undefined;
    }
  };
  const resetCopyFeedbackLater = (delayMs: number) => {
    stopCopyTimer();
    copyResetTimer = setTimeout(() => {
      copyResetTimer = undefined;
      copyFeedback.set("idle");
    }, delayMs);
  };
  effect(() => {
    return () => {
      stopCopyTimer();
    };
  });

  const handleCopyCode = async () => {
    const code = props.state.userCode;
    if (!code) return;
    stopCopyTimer();
    const ok = await writeClipboardText(code);
    copyFeedback.set(ok ? "copied" : "failed");
    resetCopyFeedbackLater(ok ? 2200 : 4200);
  };

  const copied = copyFeedback() === "copied";

  return (
    <View testID={props.testID} style={{ gap: 14 }}>
      <View
        style={{
          borderRadius: 14,
          borderWidth: 1,
          borderColor: t.tokens.border,
          backgroundColor: t.tokens.elevated,
          padding: 16,
          gap: 14,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <View
            style={{
              width: 36,
              height: 36,
              borderRadius: 999,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: parseColorToRgba(t.tokens.accent_vivid, 0.16),
            }}
          >
            <PreetIcon name="sparkles" size={18} color={t.tokens.accent_vivid} />
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ fontSize: 15, fontWeight: "700", color: t.tokens.ink_active }}>
              Device Code (TV) sign-in
            </Text>
            <Text style={{ fontSize: 12, color: t.tokens.ink_distant }}>
              Link Preet via Google OAuth using a short pairing code. Tokens refresh automatically.
            </Text>
          </View>
        </View>

        {s.phase === "idle" || s.phase === "expired" || s.phase === "denied" || s.phase === "error" ? (
          <View style={{ gap: 10 }}>
            {errorText ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <PreetIcon name="alert_circle" size={14} color={t.tokens.destructive} />
                <Text style={{ fontSize: 12, color: t.tokens.destructive, flex: 1 }}>
                  {errorText}
                </Text>
              </View>
            ) : null}

            <View style={{ flexDirection: "row", justifyContent: "flex-start" }}>
              <View
                testID={props.testID ? `${props.testID}-start` : undefined}
                role="button"
                accessibilityLabel="Get device pairing code"
                onPress={props.onStart}
                hoverStyle={{ opacity: 0.92 }}
                activeStyle={{ opacity: 0.8 }}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                  paddingLeft: 16,
                  paddingRight: 16,
                  paddingTop: 9,
                  paddingBottom: 9,
                  borderRadius: 10,
                  backgroundColor: t.tokens.accent_vivid,
                }}
              >
                <PreetIcon name="log_in" size={14} color={t.tokens.on_accent} />
                <Text style={{ fontSize: 13, fontWeight: "700", color: t.tokens.on_accent }}>
                  {s.phase === "idle" ? "Generate pairing code" : "Try again with new code"}
                </Text>
              </View>
            </View>
          </View>
        ) : null}

        {s.phase === "requesting" ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <PreetIcon name="clock" size={16} color={t.tokens.accent_vivid} />
            <Text style={{ fontSize: 13, color: t.tokens.ink_middle }}>
              Requesting pairing code from Google…
            </Text>
          </View>
        ) : null}

        {isWaiting && s.userCode ? (
          <View style={{ gap: 12 }}>
            <View
              style={{
                borderRadius: 12,
                borderWidth: 1,
                borderColor: t.tokens.accent_vivid,
                backgroundColor: parseColorToRgba(t.tokens.accent_vivid, 0.1),
                padding: 16,
                alignItems: "center",
                gap: 8,
              }}
            >
              <Text style={{ fontSize: 11, fontWeight: "600", color: t.tokens.ink_middle }}>
                Enter this code at {s.verificationUrl ?? "google.com/device"}
              </Text>
              <Text
                testID={props.testID ? `${props.testID}-code` : undefined}
                style={{
                  fontSize: 28,
                  fontWeight: "800",
                  letterSpacing: 3,
                  color: t.tokens.ink_active,
                  fontVariant: ["tabular-nums"],
                }}
              >
                {s.userCode}
              </Text>
              <View
                testID={props.testID ? `${props.testID}-copy` : undefined}
                role="button"
                accessibilityLabel="Copy pairing code"
                onPress={() => {
                  void handleCopyCode();
                }}
                hoverStyle={{ backgroundColor: parseColorToRgba(t.tokens.accent_vivid, 0.14) }}
                activeStyle={{ opacity: 0.8 }}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 5,
                  paddingLeft: 10,
                  paddingRight: 10,
                  paddingTop: 5,
                  paddingBottom: 5,
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: copied ? parseColorToRgba(t.tokens.status_ok, 0.6) : t.tokens.border,
                  backgroundColor: copied
                    ? parseColorToRgba(t.tokens.status_ok, 0.14)
                    : t.tokens.surface,
                }}
              >
                <PreetIcon
                  name={copied ? "check" : "corner_down_left"}
                  size={12}
                  color={copied ? t.tokens.status_ok : t.tokens.accent_vivid}
                />
                <Text
                  style={{
                    fontSize: 11,
                    fontWeight: "700",
                    color: copied ? t.tokens.status_ok : t.tokens.ink_active,
                  }}
                >
                  {copied ? "Copied ✓" : "Copy code"}
                </Text>
              </View>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <Text style={{ fontSize: 11, color: t.tokens.ink_distant }}>
                  {s.phase === "polling" ? "Checking authorization…" : "Waiting for approval…"}
                </Text>
                {expiryText ? (
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: "600",
                      color: t.tokens.accent_vivid,
                      fontVariant: ["tabular-nums"],
                    }}
                  >
                    Expires in {expiryText}
                  </Text>
                ) : null}
              </View>
            </View>

            {copyFeedback() === "failed" ? (
              <Text
                testID={props.testID ? `${props.testID}-copy-hint` : undefined}
                style={{ fontSize: 11, color: t.tokens.ink_distant, textAlign: "center" }}
              >
                Couldn't copy automatically — select the code above and press ⌘C.
              </Text>
            ) : null}

            <View style={{ gap: 8 }}>
              <Each of={PAIRING_STEPS} key={(step) => step.index}>
                {(step) => <NumberedStep theme={t} index={step().index} label={step().label} />}
              </Each>
            </View>

            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {s.verificationUrl && props.onOpenVerificationUrl ? (
                <View
                  testID={props.testID ? `${props.testID}-open-url` : undefined}
                  role="button"
                  accessibilityLabel="Open Google verification page"
                  onPress={() => props.onOpenVerificationUrl?.(s.verificationUrl!)}
                  hoverStyle={{ opacity: 0.92 }}
                  activeStyle={{ opacity: 0.8 }}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 6,
                    paddingLeft: 14,
                    paddingRight: 14,
                    paddingTop: 8,
                    paddingBottom: 8,
                    borderRadius: 10,
                    backgroundColor: t.tokens.accent_vivid,
                  }}
                >
                  <PreetIcon name="external_link" size={14} color={t.tokens.on_accent} />
                  <Text style={{ fontSize: 12, fontWeight: "700", color: t.tokens.on_accent }}>
                    Open verification page
                  </Text>
                </View>
              ) : null}

              {props.onPollNow ? (
                <View
                  testID={props.testID ? `${props.testID}-poll` : undefined}
                  role="button"
                  accessibilityLabel="Check sign-in status now"
                  onPress={props.onPollNow}
                  hoverStyle={{ backgroundColor: parseColorToRgba(t.tokens.accent_vivid, 0.14) }}
                  activeStyle={{ opacity: 0.8 }}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 6,
                    paddingLeft: 12,
                    paddingRight: 12,
                    paddingTop: 8,
                    paddingBottom: 8,
                    borderRadius: 10,
                    borderWidth: 1,
                    borderColor: t.tokens.border,
                  }}
                >
                  <PreetIcon name="refresh" size={14} color={t.tokens.ink_active} />
                  <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_active }}>
                    I&apos;ve approved it
                  </Text>
                </View>
              ) : null}

              {props.onCancel ? (
                <View
                  testID={props.testID ? `${props.testID}-cancel` : undefined}
                  role="button"
                  accessibilityLabel="Cancel sign-in"
                  onPress={props.onCancel}
                  hoverStyle={{ backgroundColor: parseColorToRgba(t.tokens.accent_vivid, 0.14) }}
                  activeStyle={{ opacity: 0.8 }}
                  focusVisibleStyle={{ borderColor: t.tokens.focus }}
                  style={{
                    paddingLeft: 12,
                    paddingRight: 12,
                    paddingTop: 8,
                    paddingBottom: 8,
                    borderRadius: 10,
                    borderWidth: 1,
                    borderColor: t.tokens.border,
                  }}
                >
                  <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_middle }}>
                    Cancel
                  </Text>
                </View>
              ) : null}
            </View>
          </View>
        ) : null}

        {s.phase === "authorized" ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <PreetIcon name="check" size={16} color={t.tokens.accent_vivid} />
            <Text style={{ fontSize: 13, fontWeight: "700", color: t.tokens.ink_active }}>
              Signed in! Your YouTube Music library is now personalized.
            </Text>
          </View>
        ) : null}
      </View>
    </View>
  );
}
