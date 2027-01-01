// Full AccountView combining profile, session health, Brand Account channel switcher,
// personalization summary, SignInSheet (all 3 methods), and SignOutSheet.
import { Image, Scroll, Text, View, signal } from "nsh";
import { parseColorToRgba } from "../../kawarp_shader";
import type { ResolvedTheme } from "../../themes";
import { PreetIcon } from "../icons/PreetIcons";
import {
  type AccountSnapshot,
  type CookieInputKind,
  type DeviceCodeState,
  type SignInMethod,
  deriveAccountViewState,
  derivePersonalizedAuthContext,
  getInitials,
  humanizeAuthError,
  initialDeviceCodeState,
  sanitizeDisplayHandle,
} from "./account_model";
import { ChannelSwitcher } from "./ChannelSwitcher";
import { PersonalizationStatusCard } from "./PersonalizationStatusCard";
import { SessionHealth } from "./SessionHealth";
import type { PersonalizedSyncSnapshot } from "../../ytmusic_live";
import { SignInSheet } from "./SignInSheet";
import { SignOutSheet } from "./SignOutSheet";

export interface AccountViewProps {
  readonly theme: ResolvedTheme;
  readonly snapshot: AccountSnapshot;
  readonly authMethod?: SignInMethod;
  readonly sessionSource?: string;
  readonly region?: string;
  readonly language?: string;
  readonly deviceCodeState?: DeviceCodeState;
  readonly onRefreshHealth: () => void;
  readonly onSwitchChannel: (dataSyncId: string) => void;
  readonly onImportCookies: (kind: CookieInputKind, payload: string) => void;
  readonly onOpenBrowserSignIn?: () => void;
  readonly onCaptureBrowserSession?: () => void;
  readonly onStartDeviceCode: () => void;
  readonly onPollDeviceCode?: () => void;
  readonly onOpenVerificationUrl?: (url: string) => void;
  readonly onCancelDeviceCode?: () => void;
  readonly onSignOut: () => void;
  readonly onClose?: () => void;
  readonly cookieCount?: number;
  readonly hasOAuth?: boolean;
  readonly quotaStatus?: "ok" | "rate_limited" | "unknown";
  readonly personalizationSync?: PersonalizedSyncSnapshot;
  readonly onRefreshPersonalizedFeeds?: () => void;
  readonly onRefreshPersonalization?: () => void;
  readonly testID?: string;
}

const AVATAR_SIZE = 52;
const AVATAR_RING_SIZE = AVATAR_SIZE + 8;

function isHttpAvatarUrl(value: string): boolean {
  return /^https?:\/\//i.test(value.trim());
}

function focusRing(t: ResolvedTheme) {
  return {
    outlineWidth: 2,
    outlineColor: t.tokens.focus,
    outlineStyle: "solid" as const,
    outlineOffset: 2,
  };
}

function normalizeSessionSourceLabel(raw: string): string {
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length === 0) return "";
  const key = cleaned.toLowerCase();
  if (key === "browser" || key === "webkit" || key === "browser_cookies") {
    return "macOS WebKit Auto-Sync";
  }
  if (key === "import" || key === "cookies" || key === "cookie_import") {
    return "Cookie Import";
  }
  if (key === "device_code" || key === "oauth" || key === "oauth_device_code") {
    return "OAuth Device Code";
  }
  return cleaned;
}

function resolveSessionSourceLabel(
  sessionSource: string | undefined,
  authMethod: SignInMethod | undefined,
  isSignedIn: boolean,
): string | null {
  const explicit = normalizeSessionSourceLabel(sessionSource ?? "");
  if (explicit) return explicit;
  if (authMethod === "browser") return "macOS WebKit Auto-Sync";
  if (authMethod === "import") return "Cookie Import";
  if (authMethod === "device_code") return "OAuth Device Code";
  if (isSignedIn) return "Active Session";
  return null;
}

export function AccountView(props: AccountViewProps) {
  const showSignIn = signal(false);
  const showSignOut = signal(false);
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const cardBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.055 : 0.045);
  const cardBorder = parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.08);
  const controlBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.07 : 0.05);
  const controlBorder = parseColorToRgba(t.tokens.ink_active, isDark ? 0.12 : 0.09);
  const avatarRingCutout = parseColorToRgba(t.tokens.foundation, isDark ? 0.45 : 0.65);
  const s = props.snapshot;
  const isSignedIn = s.mode === "authenticated" && s.health !== "anonymous";
  const handle = sanitizeDisplayHandle(s.handle);
  const accountDisplayName = (s.accountName ?? "").trim() || "YouTube Music account";
  const avatarLabel = `Profile picture for ${accountDisplayName}`;
  const initials = getInitials(s.accountName, s.handle);
  const hasAvatarInitials = initials.length > 0 && initials !== "?";
  const avatarUrl = (s.avatarUrl ?? "").trim();
  const avatarFailedUrl = signal<string | null>(null);
  const avatarVisible = (): boolean =>
    avatarUrl.length > 0 && isHttpAvatarUrl(avatarUrl) && avatarFailedUrl() !== avatarUrl;
  const viewState = deriveAccountViewState(s, Date.now());
  const sessionSourceLabel = resolveSessionSourceLabel(props.sessionSource, props.authMethod, isSignedIn);
  const errorMessage = s.errorMessage ? humanizeAuthError(s.errorMessage) : null;
  const personalization = derivePersonalizedAuthContext(s, {
    region: props.region,
    language: props.language,
    authMethod: props.authMethod,
  });

  const statusPill = (() => {
    if (s.pendingChannelId !== null && viewState !== "expired") {
      return { label: "Switching", color: t.tokens.accent_vivid };
    }
    switch (viewState) {
      case "expired":
        return { label: "Needs Re-auth", color: t.tokens.destructive };
      case "expiring":
        return { label: "Expiring", color: t.tokens.status_warning };
      case "verifying":
        return { label: "Verifying", color: t.tokens.accent_vivid };
      default:
        return { label: "Healthy", color: t.tokens.status_ok };
    }
  })();

  return (
    <Scroll testID={props.testID} style={{ flex: 1, backgroundColor: "transparent" }}>
      <View style={{ paddingLeft: 24, paddingRight: 24, paddingTop: 24, paddingBottom: 192, gap: 20, maxWidth: 680 }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <View style={{ gap: 2 }}>
            <Text role="header" style={{ fontSize: 22, fontWeight: "700", color: t.tokens.ink_active }}>
              Account
            </Text>
            <Text style={{ fontSize: 12, color: t.tokens.ink_distant }}>
              Sign in, switch channels, and check your session.
            </Text>
          </View>
          {props.onClose ? (
            <View
              role="button"
              accessibilityLabel="Close account view"
              onPress={props.onClose}
              hoverStyle={{ backgroundColor: parseColorToRgba(t.tokens.ink_active, 0.1) }}
              activeStyle={{ opacity: 0.75 }}
              focusVisibleStyle={focusRing(t)}
              style={{
                minWidth: 44,
                minHeight: 44,
                borderRadius: 999,
                alignItems: "center",
                justifyContent: "center",
                borderWidth: 1,
                borderColor: controlBorder,
                backgroundColor: controlBg,
              }}
            >
              <PreetIcon name="close" size={16} color={t.tokens.ink_middle} />
            </View>
          ) : null}
        </View>

        {isSignedIn ? (
          <View style={{ gap: 14 }}>
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 14,
                borderRadius: 18,
                borderWidth: 1,
                borderColor: cardBorder,
                backgroundColor: cardBg,
                padding: 18,
              }}
            >
              <View
                style={{
                  width: AVATAR_RING_SIZE,
                  height: AVATAR_RING_SIZE,
                  borderRadius: 999,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: parseColorToRgba(t.tokens.accent_vivid, 0.12),
                  borderWidth: 1,
                  borderColor: parseColorToRgba(t.tokens.accent_vivid, 0.45),
                }}
              >
                <If
                  when={avatarVisible()}
                  else={
                    <View
                      testID={props.testID ? `${props.testID}-avatar-fallback` : undefined}
                      role="image"
                      accessibilityLabel={avatarLabel}
                      style={{
                        width: AVATAR_SIZE,
                        height: AVATAR_SIZE,
                        borderRadius: 999,
                        overflow: "hidden",
                        alignItems: "center",
                        justifyContent: "center",
                        backgroundColor: parseColorToRgba(t.tokens.accent_vivid, 0.18),
                        borderWidth: 2,
                        borderColor: avatarRingCutout,
                      }}
                    >
                      <If
                        when={hasAvatarInitials}
                        else={<PreetIcon name="user" size={22} color={t.tokens.accent_vivid} />}
                      >
                        <Text style={{ fontSize: 18, fontWeight: "700", color: t.tokens.accent_vivid }}>
                          {initials}
                        </Text>
                      </If>
                    </View>
                  }
                >
                  <Image
                    testID={props.testID ? `${props.testID}-avatar` : undefined}
                    src={avatarUrl}
                    role="image"
                    accessibilityLabel={avatarLabel}
                    onError={() => avatarFailedUrl.set(avatarUrl)}
                    style={{
                      width: AVATAR_SIZE,
                      height: AVATAR_SIZE,
                      borderRadius: 999,
                      objectFit: "cover",
                      overflow: "hidden",
                      borderWidth: 2,
                      borderColor: avatarRingCutout,
                      backgroundColor: controlBg,
                    }}
                  />
                </If>
              </View>

              <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <Text
                    style={{
                      fontSize: 17,
                      lineHeight: 22,
                      fontWeight: "700",
                      color: t.tokens.ink_active,
                      numberOfLines: 1,
                      textOverflow: "ellipsis",
                    }}
                  >
                    {s.accountName ?? "YouTube Music Account"}
                  </Text>
                  <View
                    testID={props.testID ? `${props.testID}-status-pill` : undefined}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 5,
                      paddingLeft: 8,
                      paddingRight: 8,
                      paddingTop: 2,
                      paddingBottom: 2,
                      borderRadius: 999,
                      backgroundColor: parseColorToRgba(statusPill.color, 0.16),
                    }}
                  >
                    <View
                      style={{
                        width: 6,
                        height: 6,
                        borderRadius: 999,
                        backgroundColor: statusPill.color,
                      }}
                    />
                    <Text style={{ fontSize: 11, fontWeight: "700", color: statusPill.color }}>
                      {statusPill.label}
                    </Text>
                  </View>
                </View>
                {handle ? (
                  <Text
                    style={{
                      fontSize: 13,
                      lineHeight: 18,
                      fontWeight: "600",
                      color: t.tokens.ink_near,
                      numberOfLines: 1,
                      textOverflow: "ellipsis",
                    }}
                  >
                    {handle}
                  </Text>
                ) : null}
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  {sessionSourceLabel ? (
                    <View
                      testID={props.testID ? `${props.testID}-session-source` : undefined}
                      accessibilityLabel={`Session source: ${sessionSourceLabel}`}
                      accessibilityLiveRegion="polite"
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 5,
                        maxWidth: "100%",
                        paddingLeft: 8,
                        paddingRight: 8,
                        paddingTop: 3,
                        paddingBottom: 3,
                        borderRadius: 999,
                        borderWidth: 1,
                        borderColor: parseColorToRgba(t.tokens.accent_vivid, 0.32),
                        backgroundColor: parseColorToRgba(t.tokens.accent_vivid, 0.14),
                      }}
                    >
                      <PreetIcon name="shield" size={12} color={t.tokens.accent_vivid} />
                      <Text
                        style={{
                          fontSize: 11,
                          lineHeight: 15,
                          fontWeight: "700",
                          color: t.tokens.ink_active,
                          flexShrink: 1,
                          numberOfLines: 1,
                          textOverflow: "ellipsis",
                        }}
                      >
                        {sessionSourceLabel}
                      </Text>
                    </View>
                  ) : null}
                  <Text style={{ fontSize: 11, lineHeight: 15, color: t.tokens.ink_middle }}>
                    Recommendations {personalization.authenticated ? "on" : "off"} · {personalization.region}/{personalization.language}
                  </Text>
                </View>
              </View>

              <View
                testID={props.testID ? `${props.testID}-signout-btn` : undefined}
                role="button"
                accessibilityLabel={`Sign out of ${accountDisplayName}`}
                onPress={() => showSignOut.set(true)}
                hoverStyle={{ backgroundColor: parseColorToRgba(t.tokens.destructive, 0.12) }}
                activeStyle={{ opacity: 0.8 }}
                focusVisibleStyle={focusRing(t)}
                style={{
                  minWidth: 44,
                  minHeight: 44,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 6,
                  paddingLeft: 12,
                  paddingRight: 12,
                  borderRadius: 10,
                  borderWidth: 1,
                  borderColor: parseColorToRgba(t.tokens.destructive, 0.3),
                }}
              >
                <PreetIcon name="log_out" size={14} color={t.tokens.destructive} />
                <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.destructive }}>
                  Sign out
                </Text>
              </View>
            </View>

            <View
              testID={props.testID ? `${props.testID}-actions` : undefined}
              style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}
            >
              <View
                testID={props.testID ? `${props.testID}-refresh-btn` : undefined}
                role="button"
                disabled={s.busy}
                accessibilityLabel="Refresh profile and feeds"
                accessibilityState={{ disabled: s.busy, busy: s.busy }}
                onPress={() => {
                  if (!s.busy) props.onRefreshHealth();
                }}
                hoverStyle={
                  s.busy ? undefined : { backgroundColor: parseColorToRgba(t.tokens.accent_vivid, 0.12) }
                }
                activeStyle={s.busy ? undefined : { opacity: 0.8 }}
                focusVisibleStyle={focusRing(t)}
                style={{
                  minWidth: 44,
                  minHeight: 44,
                  flex: 1,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 8,
                  paddingLeft: 14,
                  paddingRight: 14,
                  borderRadius: 12,
                  borderWidth: 1,
                  borderColor: controlBorder,
                  backgroundColor: controlBg,
                  opacity: s.busy ? 0.6 : 1,
                }}
              >
                <PreetIcon name="refresh" size={16} color={t.tokens.ink_middle} />
                <Text style={{ fontSize: 13, fontWeight: "600", color: t.tokens.ink_active, numberOfLines: 1 }}>
                  Refresh Profile & Feeds
                </Text>
              </View>

              <View
                testID={props.testID ? `${props.testID}-sync-session-btn` : undefined}
                role="button"
                disabled={s.busy}
                accessibilityLabel="Re-sync session"
                accessibilityState={{ disabled: s.busy, busy: s.busy }}
                onPress={() => {
                  if (s.busy) return;
                  if (props.onCaptureBrowserSession) props.onCaptureBrowserSession();
                  else props.onRefreshHealth();
                }}
                hoverStyle={
                  s.busy ? undefined : { backgroundColor: parseColorToRgba(t.tokens.accent_vivid, 0.18) }
                }
                activeStyle={s.busy ? undefined : { opacity: 0.8 }}
                focusVisibleStyle={focusRing(t)}
                style={{
                  minWidth: 44,
                  minHeight: 44,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 8,
                  paddingLeft: 14,
                  paddingRight: 14,
                  borderRadius: 12,
                  borderWidth: 1,
                  borderColor: parseColorToRgba(t.tokens.accent_vivid, 0.45),
                  backgroundColor: parseColorToRgba(t.tokens.accent_vivid, 0.14),
                  opacity: s.busy ? 0.6 : 1,
                }}
              >
                <PreetIcon name="refresh" size={16} color={t.tokens.accent_vivid} />
                <Text style={{ fontSize: 13, fontWeight: "700", color: t.tokens.accent_vivid, numberOfLines: 1 }}>
                  Re-sync Session
                </Text>
              </View>
            </View>

            <SessionHealth
              theme={t}
              snapshot={s}
              onVerify={props.onRefreshHealth}
              onReauthenticate={() => showSignIn.set(true)}
              cookieCount={props.cookieCount}
              hasOAuth={props.hasOAuth}
              quotaStatus={props.quotaStatus}
              testID={props.testID ? `${props.testID}-health` : undefined}
            />

            <ChannelSwitcher
              theme={t}
              channels={s.channels}
              pendingChannelId={s.pendingChannelId}
              disabled={s.busy}
              onSelectChannel={props.onSwitchChannel}
              testID={props.testID ? `${props.testID}-channels` : undefined}
            />

            {personalization.authenticated ? (
              <PersonalizationStatusCard
                theme={t}
                syncSnapshot={s.pendingChannelId !== null ? undefined : props.personalizationSync}
                busy={s.busy || s.pendingChannelId !== null}
                onRefresh={
                  props.onRefreshPersonalization ??
                  props.onRefreshPersonalizedFeeds ??
                  props.onRefreshHealth
                }
                testID={props.testID ? `${props.testID}-personalization` : undefined}
              />
            ) : null}

            {errorMessage ? (
              <View
                role="alert"
                style={{
                  flexDirection: "row",
                  flexWrap: "wrap",
                  alignItems: "center",
                  gap: 8,
                  borderRadius: 12,
                  borderWidth: 1,
                  borderColor: parseColorToRgba(t.tokens.destructive, 0.4),
                  backgroundColor: parseColorToRgba(t.tokens.destructive, 0.1),
                  paddingLeft: 12,
                  paddingRight: 12,
                  paddingTop: 9,
                  paddingBottom: 9,
                }}
              >
                <PreetIcon name="alert_circle" size={14} color={t.tokens.destructive} />
                <Text style={{ fontSize: 12, color: t.tokens.destructive, flex: 1, minWidth: 160 }}>
                  {errorMessage}
                </Text>
                <View
                  role="button"
                  testID={props.testID ? `${props.testID}-error-retry-btn` : undefined}
                  accessibilityLabel="Retry Now"
                  onPress={() => props.onRefreshHealth()}
                  hoverStyle={{ backgroundColor: parseColorToRgba(t.tokens.destructive, 0.16) }}
                  activeStyle={{ opacity: 0.8 }}
                  focusVisibleStyle={focusRing(t)}
                  style={{
                    minWidth: 44,
                    minHeight: 44,
                    paddingLeft: 12,
                    paddingRight: 12,
                    borderRadius: 10,
                    borderWidth: 1,
                    borderColor: parseColorToRgba(t.tokens.destructive, 0.45),
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text style={{ fontSize: 12, fontWeight: "700", color: t.tokens.destructive }}>
                    Retry Now
                  </Text>
                </View>
                {viewState === "expired" ? (
                  <View
                    role="button"
                    testID={props.testID ? `${props.testID}-error-signin-btn` : undefined}
                    accessibilityLabel="Sign in again to restore your session"
                    onPress={() => showSignIn.set(true)}
                    hoverStyle={{ opacity: 0.92 }}
                    activeStyle={{ opacity: 0.8 }}
                    focusVisibleStyle={focusRing(t)}
                    style={{
                      minWidth: 44,
                      minHeight: 44,
                      paddingLeft: 12,
                      paddingRight: 12,
                      borderRadius: 10,
                      backgroundColor: t.tokens.accent_vivid,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Text style={{ fontSize: 12, fontWeight: "700", color: t.tokens.on_accent }}>
                      Sign In
                    </Text>
                  </View>
                ) : null}
              </View>
            ) : null}

            {showSignOut() ? (
              <SignOutSheet
                theme={t}
                accountName={s.accountName}
                busy={s.busy}
                onConfirm={() => {
                  showSignOut.set(false);
                  props.onSignOut();
                }}
                onCancel={() => showSignOut.set(false)}
                testID={props.testID ? `${props.testID}-signout-sheet` : undefined}
              />
            ) : null}

            {showSignIn() ? (
              <SignInSheet
                theme={t}
                busy={s.busy}
                error={errorMessage}
                deviceCodeState={props.deviceCodeState ?? initialDeviceCodeState()}
                onOpenBrowser={props.onOpenBrowserSignIn}
                onCaptureBrowserSession={props.onCaptureBrowserSession}
                onImportCookies={props.onImportCookies}
                onStartDeviceCode={props.onStartDeviceCode}
                onPollDeviceCode={props.onPollDeviceCode}
                onOpenVerificationUrl={props.onOpenVerificationUrl}
                onCancelDeviceCode={props.onCancelDeviceCode}
                onClose={() => showSignIn.set(false)}
                testID={props.testID ? `${props.testID}-signin-sheet` : undefined}
              />
            ) : null}
          </View>
        ) : (
          <View style={{ gap: 14 }}>
            <View
              testID={props.testID ? `${props.testID}-guest-banner` : undefined}
              style={{
                borderRadius: 18,
                borderWidth: 1,
                borderColor: cardBorder,
                backgroundColor: cardBg,
                padding: 18,
                gap: 14,
              }}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                <View
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 999,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: parseColorToRgba(t.tokens.accent_vivid, 0.16),
                  }}
                >
                  <PreetIcon name="user" size={16} color={t.tokens.accent_vivid} />
                </View>
                <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                  <Text style={{ fontSize: 14, fontWeight: "700", color: t.tokens.ink_active }}>
                    Guest mode
                  </Text>
                  <Text style={{ fontSize: 12, color: t.tokens.ink_distant }}>
                    You're signed out on this device.
                  </Text>
                </View>
              </View>

              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
                <View
                  style={{
                    flex: 1,
                    minWidth: 220,
                    flexDirection: "row",
                    alignItems: "flex-start",
                    gap: 8,
                    borderRadius: 12,
                    borderWidth: 1,
                    borderColor: controlBorder,
                    backgroundColor: controlBg,
                    padding: 12,
                  }}
                >
                  <View
                    style={{
                      width: 20,
                      height: 20,
                      borderRadius: 999,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: parseColorToRgba(t.tokens.status_ok, 0.16),
                    }}
                  >
                    <PreetIcon name="check" size={12} color={t.tokens.status_ok} />
                  </View>
                  <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                    <Text style={{ fontSize: 12, fontWeight: "700", color: t.tokens.ink_active }}>
                      Works right now
                    </Text>
                    <Text style={{ fontSize: 12, color: t.tokens.ink_middle }}>
                      Browse, search, and play music.
                    </Text>
                  </View>
                </View>

                <View
                  style={{
                    flex: 1,
                    minWidth: 220,
                    flexDirection: "row",
                    alignItems: "flex-start",
                    gap: 8,
                    borderRadius: 12,
                    borderWidth: 1,
                    borderColor: controlBorder,
                    backgroundColor: controlBg,
                    padding: 12,
                  }}
                >
                  <View
                    style={{
                      width: 20,
                      height: 20,
                      borderRadius: 999,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: parseColorToRgba(t.tokens.accent_vivid, 0.16),
                    }}
                  >
                    <PreetIcon name="sparkles" size={12} color={t.tokens.accent_vivid} />
                  </View>
                  <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                    <Text style={{ fontSize: 12, fontWeight: "700", color: t.tokens.ink_active }}>
                      Sign in to unlock
                    </Text>
                    <Text style={{ fontSize: 12, color: t.tokens.ink_middle }}>
                      Likes, playlists, history, and mixes.
                    </Text>
                  </View>
                </View>
              </View>

              <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
                {props.onOpenBrowserSignIn ? (
                  <View
                    testID={props.testID ? `${props.testID}-guest-signin-btn` : undefined}
                    role="button"
                    disabled={s.busy}
                    accessibilityLabel="Sign in to YouTube Music"
                    accessibilityHint="Opens Google sign-in in your browser"
                    accessibilityState={{ disabled: s.busy, busy: s.busy }}
                    onPress={() => {
                      if (!s.busy) props.onOpenBrowserSignIn?.();
                    }}
                    hoverStyle={s.busy ? undefined : { opacity: 0.92 }}
                    activeStyle={s.busy ? undefined : { opacity: 0.8 }}
                    focusVisibleStyle={focusRing(t)}
                    style={{
                      minWidth: 44,
                      minHeight: 44,
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 8,
                      paddingLeft: 16,
                      paddingRight: 16,
                      borderRadius: 12,
                      backgroundColor: t.tokens.accent_vivid,
                      opacity: s.busy ? 0.6 : 1,
                    }}
                  >
                    <Text style={{ fontSize: 13, fontWeight: "700", color: t.tokens.on_accent, numberOfLines: 1 }}>
                      Sign In
                    </Text>
                  </View>
                ) : null}
                {props.onCaptureBrowserSession ? (
                  <View
                    testID={props.testID ? `${props.testID}-guest-sync-session-btn` : undefined}
                    role="button"
                    disabled={s.busy}
                    accessibilityLabel="Re-sync session"
                    accessibilityState={{ disabled: s.busy, busy: s.busy }}
                    onPress={() => {
                      if (!s.busy) props.onCaptureBrowserSession?.();
                    }}
                    hoverStyle={
                      s.busy ? undefined : { backgroundColor: parseColorToRgba(t.tokens.accent_vivid, 0.18) }
                    }
                    activeStyle={s.busy ? undefined : { opacity: 0.8 }}
                    focusVisibleStyle={focusRing(t)}
                    style={{
                      minWidth: 44,
                      minHeight: 44,
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "center",
                      gap: 8,
                      paddingLeft: 14,
                      paddingRight: 14,
                      borderRadius: 12,
                      borderWidth: 1,
                      borderColor: parseColorToRgba(t.tokens.accent_vivid, 0.45),
                      backgroundColor: parseColorToRgba(t.tokens.accent_vivid, 0.14),
                      opacity: s.busy ? 0.6 : 1,
                    }}
                  >
                    <PreetIcon name="sparkles" size={16} color={t.tokens.accent_vivid} />
                    <Text style={{ fontSize: 13, fontWeight: "700", color: t.tokens.accent_vivid, numberOfLines: 1 }}>
                      Re-sync Session
                    </Text>
                  </View>
                ) : null}
              </View>
            </View>

            <SessionHealth
              theme={t}
              snapshot={s}
              onVerify={props.onRefreshHealth}
              testID={props.testID ? `${props.testID}-health` : undefined}
            />
            <SignInSheet
              theme={t}
              busy={s.busy}
              error={errorMessage}
              deviceCodeState={props.deviceCodeState ?? initialDeviceCodeState()}
              onOpenBrowser={props.onOpenBrowserSignIn}
              onCaptureBrowserSession={props.onCaptureBrowserSession}
              onImportCookies={props.onImportCookies}
              onStartDeviceCode={props.onStartDeviceCode}
              onPollDeviceCode={props.onPollDeviceCode}
              onOpenVerificationUrl={props.onOpenVerificationUrl}
              onCancelDeviceCode={props.onCancelDeviceCode}
              testID={props.testID ? `${props.testID}-signin-sheet` : undefined}
            />
          </View>
        )}
      </View>
    </Scroll>
  );
}
