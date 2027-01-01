// Primary embedded <WebView> Google -> YouTube Music sign-in flow with collapsed manual fallback.
import { Text, View, signal } from "nsh";
import { parseColorToRgba } from "../../kawarp_shader";
import type { ResolvedTheme } from "../../themes";
import { PreetIcon } from "../icons/PreetIcons";
import {
  type BrowserCookieCaptureResult,
  type ParsedCookieEntry,
  humanizeAuthError,
  validateCookiePayload,
} from "./account_model";
import { EmbeddedAuthWebView } from "./EmbeddedAuthWebView";
import { SecurePasteField } from "./SecurePasteField";

export interface BrowserSignInViewProps {
  readonly theme: ResolvedTheme;
  readonly busy?: boolean;
  readonly error?: string | null;
  readonly onOpenBrowser?: () => void;
  readonly onCaptureSession?: () => void;
  readonly onCaptureNativeCookies?: () => Promise<readonly ParsedCookieEntry[] | string | null>;
  readonly onSubmitBrowserCookies: (payload: string) => void;
  readonly onBack?: () => void;
  readonly testID?: string;
}

export function BrowserSignInView(props: BrowserSignInViewProps) {
  const showEmbedded = signal(true);
  const manualPayload = signal("");
  const showFallbackPaste = signal(false);
  const captureNote = signal<string | null>(null);
  const t = props.theme;
  const errorText = props.error ? humanizeAuthError(props.error) : null;
  const manualValidation = validateCookiePayload(manualPayload());
  const hasManual = manualPayload().trim().length > 0;
  const canSubmitManual = hasManual && manualValidation.ok && !props.busy;

  const submitFallback = () => {
    const clean = manualPayload().trim();
    if (!clean || props.busy) return;
    if (!validateCookiePayload(clean).ok) return;
    props.onSubmitBrowserCookies(clean);
  };

  const handleWebViewCookies = (payloadJson: string, capture: BrowserCookieCaptureResult) => {
    if (capture.reason === "missing_http_only") {
      captureNote.set(capture.message);
      showFallbackPaste.set(true);
    } else {
      captureNote.set(null);
    }
    props.onSubmitBrowserCookies(payloadJson);
  };

  return (
    <View testID={props.testID} style={{ gap: 12 }}>
      <If
        when={showEmbedded()}
        else={
          <View
            style={{
              borderRadius: 14,
              borderWidth: 1,
              borderColor: t.tokens.border,
              backgroundColor: t.tokens.elevated,
              padding: 16,
              gap: 12,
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
                <PreetIcon name="shield" size={18} color={t.tokens.accent_vivid} />
              </View>
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={{ fontSize: 15, fontWeight: "700", color: t.tokens.ink_active }}>
                  Sign in with Google
                </Text>
                <Text style={{ fontSize: 12, color: t.tokens.ink_distant }}>
                  Embedded YouTube Music login encrypted locally with AES-256-GCM.
                </Text>
              </View>
            </View>

            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              <View
                testID={props.testID ? `${props.testID}-open-embedded` : undefined}
                role="button"
                disabled={props.busy}
                accessibilityLabel="Sign in with embedded YouTube Music browser"
                onPress={() => {
                  if (!props.busy) showEmbedded.set(true);
                }}
                hoverStyle={{ opacity: 0.92 }}
                activeStyle={{ opacity: 0.8 }}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                  paddingLeft: 14,
                  paddingRight: 14,
                  paddingTop: 9,
                  paddingBottom: 9,
                  borderRadius: 10,
                  backgroundColor: t.tokens.accent_vivid,
                  opacity: props.busy ? 0.6 : 1,
                }}
              >
                <PreetIcon name="log_in" size={14} color={t.tokens.on_accent} />
                <Text style={{ fontSize: 13, fontWeight: "700", color: t.tokens.on_accent }}>
                  Sign in with Google
                </Text>
              </View>

              <If when={!!props.onOpenBrowser}>
                <View
                  testID={props.testID ? `${props.testID}-open` : undefined}
                  role="button"
                  disabled={props.busy}
                  accessibilityLabel="Open YouTube Music in external browser"
                  onPress={() => {
                    if (!props.busy) props.onOpenBrowser?.();
                  }}
                  hoverStyle={{ backgroundColor: parseColorToRgba(t.tokens.ink_active, 0.08) }}
                  activeStyle={{ opacity: 0.8 }}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 6,
                    paddingLeft: 12,
                    paddingRight: 12,
                    paddingTop: 9,
                    paddingBottom: 9,
                    borderRadius: 10,
                    borderWidth: 1,
                    borderColor: t.tokens.border,
                    opacity: props.busy ? 0.6 : 1,
                  }}
                >
                  <PreetIcon name="external_link" size={14} color={t.tokens.ink_active} />
                  <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_active }}>
                    External browser
                  </Text>
                </View>
              </If>

              <If when={!!props.onCaptureSession}>
                <View
                  testID={props.testID ? `${props.testID}-capture` : undefined}
                  role="button"
                  disabled={props.busy}
                  accessibilityLabel="Detect browser session cookies"
                  onPress={() => {
                    if (!props.busy) props.onCaptureSession?.();
                  }}
                  hoverStyle={{ backgroundColor: parseColorToRgba(t.tokens.accent_vivid, 0.14) }}
                  activeStyle={{ opacity: 0.8 }}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 6,
                    paddingLeft: 12,
                    paddingRight: 12,
                    paddingTop: 9,
                    paddingBottom: 9,
                    borderRadius: 10,
                    borderWidth: 1,
                    borderColor: t.tokens.border,
                    opacity: props.busy ? 0.6 : 1,
                  }}
                >
                  <PreetIcon name="refresh" size={14} color={t.tokens.ink_active} />
                  <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_active }}>
                    {props.busy ? "Verifying…" : "Detect session"}
                  </Text>
                </View>
              </If>
            </View>
          </View>
        }
      >
        <EmbeddedAuthWebView
          theme={t}
          busy={props.busy}
          onCaptureNativeCookies={props.onCaptureNativeCookies}
          onCookiesCaptured={handleWebViewCookies}
          onCancel={() => showEmbedded.set(false)}
          onRequestManualFallback={() => {
            showFallbackPaste.set(true);
            showEmbedded.set(false);
          }}
          testID={props.testID ? `${props.testID}-webview` : undefined}
        />
      </If>

      <If when={!!captureNote()}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "flex-start",
            gap: 6,
            paddingLeft: 10,
            paddingRight: 10,
            paddingTop: 8,
            paddingBottom: 8,
            borderRadius: 10,
            borderWidth: 1,
            borderColor: parseColorToRgba(t.tokens.status_warning, 0.35),
            backgroundColor: parseColorToRgba(t.tokens.status_warning, 0.08),
          }}
        >
          <PreetIcon name="alert_circle" size={14} color={t.tokens.status_warning} />
          <Text style={{ fontSize: 11, lineHeight: 16, color: t.tokens.ink_middle, flex: 1 }}>
            {captureNote()}
          </Text>
        </View>
      </If>

      <If when={!!errorText}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <PreetIcon name="alert_circle" size={14} color={t.tokens.destructive} />
          <Text style={{ fontSize: 12, color: t.tokens.destructive, flex: 1 }}>
            {errorText}
          </Text>
        </View>
      </If>

      <View
        style={{
          borderRadius: 12,
          borderWidth: 1,
          borderColor: t.tokens.border,
          backgroundColor: t.tokens.elevated,
          overflow: "hidden",
        }}
      >
        <View
          testID={props.testID ? `${props.testID}-toggle-paste` : undefined}
          role="button"
          accessibilityLabel={
            showFallbackPaste()
              ? "Hide manual cookie import"
              : "Trouble signing in? Import cookies manually"
          }
          onPress={() => showFallbackPaste.set(!showFallbackPaste())}
          hoverStyle={{ backgroundColor: parseColorToRgba(t.tokens.ink_active, 0.06) }}
          activeStyle={{ opacity: 0.8 }}
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingLeft: 12,
            paddingRight: 12,
            paddingTop: 10,
            paddingBottom: 10,
          }}
        >
          <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_middle }}>
            Trouble signing in? Import cookies manually
          </Text>
          <PreetIcon
            name={showFallbackPaste() ? "chevron_up" : "chevron_down"}
            size={14}
            color={t.tokens.ink_distant}
          />
        </View>

        <If when={showFallbackPaste()}>
          <View
            style={{
              padding: 12,
              paddingTop: 4,
              gap: 10,
              borderTopWidth: 1,
              borderColor: t.tokens.border,
            }}
          >
            <SecurePasteField
              theme={t}
              value={manualPayload()}
              onChange={(val) => manualPayload.set(val)}
              onSubmit={submitFallback}
              placeholder="Paste Netscape cookies.txt, Cookie header, or JSON array"
              disabled={props.busy}
              testID={props.testID ? `${props.testID}-paste` : undefined}
            />
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 8 }}>
              <View
                testID={props.testID ? `${props.testID}-paste-submit` : undefined}
                role="button"
                disabled={!canSubmitManual}
                accessibilityLabel="Verify pasted cookies and sign in"
                accessibilityState={{ disabled: !canSubmitManual }}
                onPress={() => {
                  if (canSubmitManual) submitFallback();
                }}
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
                  opacity: canSubmitManual ? 1 : 0.5,
                }}
              >
                <PreetIcon name="log_in" size={14} color={t.tokens.on_accent} />
                <Text style={{ fontSize: 13, fontWeight: "700", color: t.tokens.on_accent }}>
                  {props.busy ? "Verifying…" : "Verify & Sign In"}
                </Text>
              </View>
            </View>
          </View>
        </If>
      </View>
    </View>
  );
}
