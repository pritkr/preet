// Embedded native <WebView> Google -> YouTube Music sign-in flow for nsh 0.12.0.
// Strictly uses semantic tokens, zero raw cookie/token logging, and honest HttpOnly reporting.
import { Text, View, WebView, signal, type WebViewNavigation, type WebViewRef } from "nsh";
import { parseColorToRgba } from "../../kawarp_shader";
import type { ResolvedTheme } from "../../themes";
import { PreetIcon } from "../icons/PreetIcons";
import {
  GOOGLE_YTM_SIGN_IN_URL,
  type BrowserCookieCaptureResult,
  type EmbeddedAuthState,
  type ParsedCookieEntry,
  buildWebViewClearSessionScript,
  buildWebViewCookieExtractorScript,
  classifyAuthUrl,
  computeSapisidHash,
  extractBrowserSessionCookies,
  formatEmbeddedAuthPhaseLabel,
  initialEmbeddedAuthState,
  reduceAuthCancel,
  reduceAuthError,
  reduceAuthNavigation,
  reduceAuthRetry,
  reduceCookieExtraction,
} from "./account_model";

export interface EmbeddedAuthWebViewProps {
  readonly theme: ResolvedTheme;
  readonly busy?: boolean;
  /** Optional host-provided native cookie-store reader (`WKHTTPCookieStore` / `CookieManager`). */
  readonly onCaptureNativeCookies?: () => Promise<readonly ParsedCookieEntry[] | string | null>;
  /** Called with validated JSON cookie payload (`browser_cookies`) when ready to verify & encrypt. */
  readonly onCookiesCaptured: (payloadJson: string, capture: BrowserCookieCaptureResult) => void;
  /** Called when user cancels sign-in (after best-effort WebView session cleanup). */
  readonly onCancel: () => void;
  /** Called when user asks to open the manual paste fallback due to HttpOnly gap or error. */
  readonly onRequestManualFallback?: () => void;
  readonly height?: number;
  readonly testID?: string;
}

interface RawAuthProbeMessage {
  readonly type?: unknown;
  readonly onYtm?: unknown;
  readonly loggedIn?: unknown;
  readonly cookies?: unknown;
  readonly error?: unknown;
}

function parseProbeMessage(raw: string): {
  onYtm: boolean;
  loggedInHint: boolean;
  cookies: string;
} | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  let parsed: RawAuthProbeMessage;
  try {
    parsed = JSON.parse(raw) as RawAuthProbeMessage;
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || parsed.type !== "preet_auth_probe") {
    return null;
  }
  if (parsed.error === true) return null;
  return {
    onYtm: parsed.onYtm === true,
    loggedInHint: parsed.loggedIn === true,
    cookies: typeof parsed.cookies === "string" ? parsed.cookies : "",
  };
}

export function EmbeddedAuthWebView(props: EmbeddedAuthWebViewProps) {
  const t = props.theme;
  const state = signal<EmbeddedAuthState>(initialEmbeddedAuthState());
  const pendingCapture = signal<BrowserCookieCaptureResult | null>(null);
  const webViewAvailable = signal<boolean | null>(null);
  const evalAvailable = signal<boolean>(false);
  const submittedOnce = signal<boolean>(false);
  let webRef: WebViewRef | null = null;
  let checkedAvailability = false;
  let probeInFlight = false;

  const ensureAvailabilityChecked = () => {
    if (checkedAvailability) return;
    checkedAvailability = true;
    WebView.available()
      .then((avail) => {
        webViewAvailable.set(avail);
        if (!avail) {
          state.set(
            reduceAuthError(state(), {
              code: "ERR_FEATURE_UNAVAILABLE_ON_PLATFORM",
              message: "WebView unavailable on this platform.",
            }),
          );
        }
      })
      .catch(() => {
        webViewAvailable.set(false);
        state.set(
          reduceAuthError(state(), {
            code: "ERR_FEATURE_UNAVAILABLE_ON_PLATFORM",
            message: "WebView unavailable on this platform.",
          }),
        );
      });

    WebView.evaluateAvailable()
      .then((avail) => evalAvailable.set(avail))
      .catch(() => evalAvailable.set(false));
  };

  ensureAvailabilityChecked();

  const handleCapturedPayload = async (
    jsCookies: string,
    loggedInHint: boolean,
  ): Promise<void> => {
    if (probeInFlight || submittedOnce()) return;
    probeInFlight = true;
    try {
      // 1. Prefer host-provided native cookie store (WKHTTPCookieStore / CookieManager)
      //    so HttpOnly cookies (SID, __Secure-1PSID, __Secure-3PSID, HSID, SSID, LOGIN_INFO)
      //    are captured when the host supports it.
      let nativeSource: readonly ParsedCookieEntry[] | string | null = null;
      if (props.onCaptureNativeCookies) {
        try {
          nativeSource = await props.onCaptureNativeCookies();
        } catch {
          nativeSource = null;
        }
      }

      const capture =
        nativeSource !== null &&
        ((typeof nativeSource === "string" && nativeSource.trim().length > 0) ||
          (Array.isArray(nativeSource) && nativeSource.length > 0))
          ? extractBrowserSessionCookies(nativeSource, { loggedInHint })
          : extractBrowserSessionCookies(jsCookies, { loggedInHint });

      let sapisidHashReady = false;
      if (capture.hasSapisid && capture.sapisidValue) {
        const hash = await computeSapisidHash(capture.sapisidValue);
        sapisidHashReady = typeof hash === "string" && hash.startsWith("SAPISIDHASH ");
      }

      state.set(reduceCookieExtraction(state(), capture, sapisidHashReady, loggedInHint));

      if (capture.ok && capture.reason === "complete" && capture.payloadJson) {
        pendingCapture.set(null);
        submittedOnce.set(true);
        props.onCookiesCaptured(capture.payloadJson, capture);
      } else if (capture.ok && capture.reason === "missing_http_only") {
        // Store locally in closure signal so user can explicitly choose to submit
        // non-HttpOnly SAPISID or switch to manual cookie import.
        pendingCapture.set(capture);
      } else {
        pendingCapture.set(null);
      }
    } finally {
      probeInFlight = false;
    }
  };

  const triggerProbe = () => {
    if (!webRef || !evalAvailable() || submittedOnce()) return;
    webRef
      .evaluate(buildWebViewCookieExtractorScript(), { timeout: 8000 })
      .then((res) => {
        if (typeof res?.value !== "string") return;
        const parsed = parseProbeMessage(res.value);
        if (!parsed || !parsed.onYtm) return;
        void handleCapturedPayload(parsed.cookies, parsed.loggedInHint);
      })
      .catch(() => {
        // Navigation may have aborted evaluation; next onLoad / onMessage retries cleanly.
      });
  };

  const handleNavigation = (nav: WebViewNavigation) => {
    const next = reduceAuthNavigation(state(), {
      url: nav.url,
      title: nav.title,
      loading: nav.loading,
      canGoBack: nav.canGoBack,
      canGoForward: nav.canGoForward,
    });
    state.set(next);

    if (next.phase === "capturing") {
      const cls = classifyAuthUrl(nav.url);
      if (cls.kind === "ytm_app" && !nav.loading) {
        triggerProbe();
      }
    }
  };

  const handleReload = () => {
    const next = reduceAuthRetry(state());
    state.set(next);
    if (next.errorCode !== "MAX_RETRIES") {
      pendingCapture.set(null);
      submittedOnce.set(false);
      webRef?.reload();
    }
  };

  const handleBack = () => {
    if (state().canGoBack) {
      webRef?.goBack();
    }
  };

  const handleCancel = () => {
    try {
      webRef?.stopLoading();
      webRef?.injectJavaScript(buildWebViewClearSessionScript());
    } catch {
      // Ignore cleanup errors if WebView is already tearing down.
    }
    pendingCapture.set(null);
    submittedOnce.set(false);
    state.set(reduceAuthCancel(state()));
    props.onCancel();
  };

  const handleSubmitPartial = () => {
    const capture = pendingCapture();
    if (!capture || !capture.payloadJson || props.busy || submittedOnce()) return;
    submittedOnce.set(true);
    props.onCookiesCaptured(capture.payloadJson, capture);
  };

  const s = () => state();
  const phaseLabel = () => formatEmbeddedAuthPhaseLabel(s().phase);
  const hostLabel = () => s().currentHost || "accounts.google.com";
  const statusTone = () => {
    const phase = s().phase;
    if (phase === "verified") return t.tokens.status_ok;
    if (phase === "partial_cookies") return t.tokens.status_warning;
    if (phase === "error" || phase === "unavailable") return t.tokens.destructive;
    return t.tokens.accent_vivid;
  };
  const viewHeight = props.height ?? 420;

  return (
    <View
      testID={props.testID}
      style={{
        borderRadius: 14,
        borderWidth: 1,
        borderColor: t.tokens.border,
        backgroundColor: t.tokens.elevated,
        overflow: "hidden",
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          paddingLeft: 10,
          paddingRight: 10,
          paddingTop: 8,
          paddingBottom: 8,
          borderBottomWidth: 1,
          borderColor: t.tokens.border,
          backgroundColor: t.tokens.surface,
        }}
      >
        <View
          testID={props.testID ? `${props.testID}-back` : undefined}
          role="button"
          disabled={!s().canGoBack}
          accessibilityLabel="Go back"
          accessibilityState={{ disabled: !s().canGoBack }}
          onPress={handleBack}
          hoverStyle={{ backgroundColor: parseColorToRgba(t.tokens.ink_active, 0.08) }}
          activeStyle={{ opacity: 0.7 }}
          style={{
            width: 28,
            height: 28,
            borderRadius: 8,
            alignItems: "center",
            justifyContent: "center",
            opacity: s().canGoBack ? 1 : 0.35,
          }}
        >
          <PreetIcon name="arrow_left" size={14} color={t.tokens.ink_active} />
        </View>

        <View
          testID={props.testID ? `${props.testID}-reload` : undefined}
          role="button"
          accessibilityLabel="Reload sign-in page"
          onPress={handleReload}
          hoverStyle={{ backgroundColor: parseColorToRgba(t.tokens.ink_active, 0.08) }}
          activeStyle={{ opacity: 0.7 }}
          style={{
            width: 28,
            height: 28,
            borderRadius: 8,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <PreetIcon name="refresh" size={13} color={t.tokens.ink_active} />
        </View>

        <View
          style={{
            flex: 1,
            minWidth: 0,
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            paddingLeft: 10,
            paddingRight: 10,
            paddingTop: 5,
            paddingBottom: 5,
            borderRadius: 8,
            borderWidth: 1,
            borderColor: t.tokens.border,
            backgroundColor: t.tokens.foundation,
          }}
        >
          <PreetIcon name="shield" size={12} color={t.tokens.status_ok} />
          <Text
            style={{
              fontSize: 11,
              fontWeight: "600",
              color: t.tokens.ink_active,
              numberOfLines: 1,
              textOverflow: "ellipsis",
              flex: 1,
            }}
          >
            {hostLabel()}
          </Text>
          <View
            style={{
              paddingLeft: 6,
              paddingRight: 6,
              paddingTop: 1,
              paddingBottom: 1,
              borderRadius: 999,
              backgroundColor: parseColorToRgba(t.tokens.status_ok, 0.14),
            }}
          >
            <Text style={{ fontSize: 10, fontWeight: "700", color: t.tokens.status_ok }}>
              AES-256
            </Text>
          </View>
        </View>

        <View
          testID={props.testID ? `${props.testID}-cancel` : undefined}
          role="button"
          accessibilityLabel="Cancel sign-in"
          onPress={handleCancel}
          hoverStyle={{ backgroundColor: parseColorToRgba(t.tokens.destructive, 0.12) }}
          activeStyle={{ opacity: 0.75 }}
          style={{
            paddingLeft: 10,
            paddingRight: 10,
            paddingTop: 6,
            paddingBottom: 6,
            borderRadius: 8,
            borderWidth: 1,
            borderColor: t.tokens.border,
          }}
        >
          <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_middle }}>
            Cancel
          </Text>
        </View>
      </View>

      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          paddingLeft: 12,
          paddingRight: 12,
          paddingTop: 6,
          paddingBottom: 6,
          borderBottomWidth: 1,
          borderColor: t.tokens.border,
          backgroundColor: parseColorToRgba(statusTone(), 0.08),
        }}
      >
        <View
          style={{
            width: 6,
            height: 6,
            borderRadius: 999,
            backgroundColor: statusTone(),
          }}
        />
        <Text
          testID={props.testID ? `${props.testID}-status` : undefined}
          style={{
            fontSize: 11,
            fontWeight: "600",
            color: t.tokens.ink_middle,
            flex: 1,
            numberOfLines: 1,
            textOverflow: "ellipsis",
          }}
        >
          {phaseLabel()}
        </Text>
        <If when={s().sapisidHashReady}>
          <Text style={{ fontSize: 10, fontWeight: "700", color: t.tokens.status_ok }}>
            SAPISIDHASH ready
          </Text>
        </If>
      </View>

      <If when={s().phase === "partial_cookies"}>
        <View
          testID={props.testID ? `${props.testID}-httponly-banner` : undefined}
          style={{
            padding: 12,
            gap: 8,
            borderBottomWidth: 1,
            borderColor: parseColorToRgba(t.tokens.status_warning, 0.35),
            backgroundColor: parseColorToRgba(t.tokens.status_warning, 0.1),
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
            <PreetIcon name="alert_circle" size={14} color={t.tokens.status_warning} />
            <Text style={{ fontSize: 11, lineHeight: 16, color: t.tokens.ink_active, flex: 1 }}>
              {s().errorMessage ??
                "HttpOnly session cookies aren't readable from JavaScript in nsh 0.12.0."}
            </Text>
          </View>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            <If when={pendingCapture() !== null}>
              <View
                testID={props.testID ? `${props.testID}-submit-partial` : undefined}
                role="button"
                disabled={props.busy}
                accessibilityLabel="Try verifying captured SAPISID cookies"
                onPress={handleSubmitPartial}
                hoverStyle={{ opacity: 0.92 }}
                activeStyle={{ opacity: 0.8 }}
                style={{
                  paddingLeft: 12,
                  paddingRight: 12,
                  paddingTop: 6,
                  paddingBottom: 6,
                  borderRadius: 8,
                  backgroundColor: t.tokens.accent_vivid,
                  opacity: props.busy ? 0.6 : 1,
                }}
              >
                <Text style={{ fontSize: 11, fontWeight: "700", color: t.tokens.on_accent }}>
                  Try verifying captured SAPISID
                </Text>
              </View>
            </If>
            <If when={!!props.onRequestManualFallback}>
              <View
                testID={props.testID ? `${props.testID}-manual-fallback` : undefined}
                role="button"
                accessibilityLabel="Import cookies manually"
                onPress={() => props.onRequestManualFallback?.()}
                hoverStyle={{ backgroundColor: parseColorToRgba(t.tokens.ink_active, 0.08) }}
                activeStyle={{ opacity: 0.8 }}
                style={{
                  paddingLeft: 12,
                  paddingRight: 12,
                  paddingTop: 6,
                  paddingBottom: 6,
                  borderRadius: 8,
                  borderWidth: 1,
                  borderColor: t.tokens.border,
                }}
              >
                <Text style={{ fontSize: 11, fontWeight: "600", color: t.tokens.ink_active }}>
                  Import cookies manually
                </Text>
              </View>
            </If>
          </View>
        </View>
      </If>

      <If when={s().phase === "error" || s().phase === "unavailable"}>
        <View
          testID={props.testID ? `${props.testID}-error` : undefined}
          style={{
            padding: 16,
            gap: 10,
            alignItems: "flex-start",
            backgroundColor: parseColorToRgba(t.tokens.destructive, 0.08),
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
            <PreetIcon name="alert_circle" size={16} color={t.tokens.destructive} />
            <Text style={{ fontSize: 12, lineHeight: 17, color: t.tokens.ink_active, flex: 1 }}>
              {s().errorMessage ?? "Couldn't load the sign-in page."}
            </Text>
          </View>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            <If when={s().phase === "error" && s().retryCount < s().maxRetries}>
              <View
                role="button"
                accessibilityLabel="Retry loading Google sign-in"
                onPress={handleReload}
                style={{
                  paddingLeft: 12,
                  paddingRight: 12,
                  paddingTop: 7,
                  paddingBottom: 7,
                  borderRadius: 8,
                  backgroundColor: t.tokens.accent_vivid,
                }}
              >
                <Text style={{ fontSize: 12, fontWeight: "700", color: t.tokens.on_accent }}>
                  Retry
                </Text>
              </View>
            </If>
            <If when={!!props.onRequestManualFallback}>
              <View
                role="button"
                accessibilityLabel="Import cookies manually"
                onPress={() => props.onRequestManualFallback?.()}
                style={{
                  paddingLeft: 12,
                  paddingRight: 12,
                  paddingTop: 7,
                  paddingBottom: 7,
                  borderRadius: 8,
                  borderWidth: 1,
                  borderColor: t.tokens.border,
                }}
              >
                <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_active }}>
                  Import cookies manually
                </Text>
              </View>
            </If>
          </View>
        </View>
      </If>

      <If when={webViewAvailable() !== false && s().phase !== "unavailable"}>
        <View style={{ height: viewHeight, width: "100%", backgroundColor: t.tokens.foundation }}>
          <WebView
            ref={(node) => {
              webRef = node;
            }}
            src={GOOGLE_YTM_SIGN_IN_URL}
            javaScriptEnabled
            scrollable
            injectedJavaScript={buildWebViewCookieExtractorScript()}
            ios={{ allowsBackForwardNavigationGestures: true }}
            desktop={{ allowsBackForwardNavigationGestures: true }}
            style={{ flex: 1 }}
            onLoadStart={(nav) => handleNavigation(nav)}
            onLoad={(nav) => handleNavigation(nav)}
            onNavigationStateChange={(nav) => handleNavigation(nav)}
            onError={(err) => {
              state.set(
                reduceAuthError(state(), {
                  message: err.message,
                  code: err.code,
                }),
              );
            }}
            onMessage={(e) => {
              const parsed = parseProbeMessage(e.data);
              if (!parsed || !parsed.onYtm) return;
              void handleCapturedPayload(parsed.cookies, parsed.loggedInHint);
            }}
          />
        </View>
      </If>
    </View>
  );
}
