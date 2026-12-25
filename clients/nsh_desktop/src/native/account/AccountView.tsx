/**
 * Preet Account View (anonymous & signed-in states).
 *
 * - Max content width 680pt, 32pt padding, 24pt section gaps.
 * - Zero raw hex literals (semantic tokens from `ResolvedTheme` only).
 * - Zero blur inside rows, cards, or buttons; `glassProps` lives on `SignOutSheet` only.
 * - Zero React `key` props, zero `alt=`, zero `contentStyle=`, `numberOfLines` inside `style`.
 */

import { Scroll, Text, View, signal } from "nsh";
import { parseColorToRgba } from "../../kawarp_shader";
import type { ResolvedTheme } from "../../themes";
import { PreetIcon } from "../icons/PreetIcons";
import {
  deriveAccountViewState,
  formatLastVerified,
  sanitizeDisplayHandle,
  type AccountSnapshot,
  type AccountViewState,
} from "./account_model";
import { SessionHealth, type SessionHealthStatus } from "./SessionHealth";
import { SignOutSheet } from "./SignOutSheet";

export interface AccountViewProps {
  readonly theme: ResolvedTheme;
  readonly snapshot: AccountSnapshot;
  readonly busy?: boolean;
  readonly statusMessage?: string | null;
  readonly errorMessage?: string | null;
  readonly signOutOpen?: boolean;
  readonly onSignInGoogle: () => void;
  readonly onImportCookies: () => void;
  readonly onSwitchChannel?: () => void;
  readonly onRefreshSession?: () => void;
  readonly onOpenSignOut?: () => void;
  readonly onCancelSignOut?: () => void;
  readonly onConfirmSignOut: () => void;
}

function getInitial(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return "P";
  return trimmed.slice(0, 1).toUpperCase();
}

function resolveHealthStatus(
  viewState: AccountViewState,
  snapshot: AccountSnapshot,
): SessionHealthStatus {
  if (viewState === "expiring") return "expiring";
  if (viewState === "expired" || snapshot.health === "expired") return "expired";
  return "valid";
}

function PlaybackPrivacyCard(props: { readonly theme: ResolvedTheme }) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const cardBg = parseColorToRgba(t.tokens.elevated, isDark ? 0.86 : 0.94);

  return (
    <View
      testID="account-privacy-section"
      accessibilityLabel="Playback privacy"
      style={{
        borderRadius: 18,
        borderWidth: 1,
        borderColor: t.tokens.border,
        backgroundColor: cardBg,
        padding: 20,
        gap: 14,
      }}
    >
      <Text
        style={{
          fontSize: 13,
          lineHeight: 18,
          fontWeight: "600",
          color: t.tokens.ink_distant,
          letterSpacing: 0.4,
        }}
      >
        PLAYBACK PRIVACY
      </Text>

      <View
        testID="account-video-privacy-row"
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
        }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 12,
            flex: 1,
            minWidth: 0,
          }}
        >
          <View
            style={{
              width: 34,
              height: 34,
              borderRadius: 10,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.08 : 0.05),
              borderWidth: 1,
              borderColor: t.tokens.border,
            }}
          >
            <PreetIcon name="video" size={16} color={t.tokens.ink_near} />
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text
              style={{
                fontSize: 14,
                lineHeight: 20,
                fontWeight: "600",
                color: t.tokens.ink_active,
                numberOfLines: 1,
              }}
            >
              Video playback
            </Text>
            <Text
              style={{
                fontSize: 12,
                lineHeight: 16,
                color: t.tokens.ink_middle,
                numberOfLines: 2,
              }}
            >
              Music videos always play without account cookies or channel history.
            </Text>
          </View>
        </View>

        <View
          testID="account-video-privacy-badge"
          accessibilityLabel="Video playback: Anonymous only"
          style={{
            borderRadius: 999,
            borderWidth: 1,
            borderColor: parseColorToRgba(t.tokens.status_ok, isDark ? 0.42 : 0.34),
            backgroundColor: parseColorToRgba(t.tokens.status_ok, isDark ? 0.14 : 0.1),
            paddingLeft: 10,
            paddingRight: 10,
            paddingTop: 4,
            paddingBottom: 4,
          }}
        >
          <Text
            style={{
              fontSize: 12,
              lineHeight: 16,
              fontWeight: "600",
              color: t.tokens.status_ok,
              numberOfLines: 1,
            }}
          >
            Anonymous only
          </Text>
        </View>
      </View>
    </View>
  );
}

function ActionButton(props: {
  readonly theme: ResolvedTheme;
  readonly testID: string;
  readonly label: string;
  readonly variant: "primary" | "secondary" | "critical";
  readonly disabled?: boolean;
  readonly onPress: () => void;
}) {
  const t = props.theme;
  const isDark = t.polarity === "dark";

  const backgroundColor =
    props.variant === "primary"
      ? t.tokens.accent_vivid
      : props.variant === "critical"
        ? parseColorToRgba(t.tokens.destructive, isDark ? 0.16 : 0.1)
        : parseColorToRgba(t.tokens.ink_active, isDark ? 0.08 : 0.05);

  const borderColor =
    props.variant === "primary"
      ? t.tokens.accent_vivid
      : props.variant === "critical"
        ? parseColorToRgba(t.tokens.destructive, isDark ? 0.46 : 0.36)
        : t.tokens.border;

  const textColor =
    props.variant === "primary"
      ? t.tokens.on_accent
      : props.variant === "critical"
        ? t.tokens.destructive
        : t.tokens.ink_active;

  return (
    <View
      testID={props.testID}
      accessibilityLabel={props.label}
      style={{
        borderRadius: 12,
        borderWidth: 1,
        borderColor,
        backgroundColor,
        paddingLeft: 16,
        paddingRight: 16,
        paddingTop: 10,
        paddingBottom: 10,
        minHeight: 40,
        alignItems: "center",
        justifyContent: "center",
        opacity: props.disabled ? 0.55 : 1,
      }}
      onPress={props.disabled ? undefined : props.onPress}
    >
      <Text
        style={{
          fontSize: 14,
          lineHeight: 20,
          fontWeight: "600",
          color: textColor,
          numberOfLines: 1,
        }}
      >
        {props.label}
      </Text>
    </View>
  );
}

export function AccountView(props: AccountViewProps) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const busy = Boolean(
    props.busy || props.snapshot.busy || props.snapshot.pendingChannelId !== null,
  );
  const internalSignOutOpen = signal(false);

  const isSignOutOpen = props.signOutOpen ?? internalSignOutOpen();
  const openSignOut = () => {
    if (props.onOpenSignOut) {
      props.onOpenSignOut();
    } else {
      internalSignOutOpen.set(true);
    }
  };
  const closeSignOut = () => {
    if (props.onCancelSignOut) {
      props.onCancelSignOut();
    } else {
      internalSignOutOpen.set(false);
    }
  };
  const confirmSignOut = () => {
    props.onConfirmSignOut();
    if (props.signOutOpen === undefined) {
      internalSignOutOpen.set(false);
    }
  };

  const viewState = deriveAccountViewState(props.snapshot);
  const isSignedIn = props.snapshot.mode === "authenticated";
  const activeChannel = props.snapshot.channels.find((ch) => ch.active) ?? null;

  const channelName =
    props.snapshot.accountName && props.snapshot.accountName.trim().length > 0
      ? props.snapshot.accountName.trim()
      : activeChannel?.name ?? "YouTube Music";
  const rawHandle = props.snapshot.handle ?? activeChannel?.handle ?? null;
  const displayHandle = rawHandle ? sanitizeDisplayHandle(rawHandle) : null;
  const lastVerifiedMs = props.snapshot.lastVerifiedMs ?? null;
  const lastVerifiedText = formatLastVerified(lastVerifiedMs ?? undefined);
  const healthStatus = resolveHealthStatus(viewState, props.snapshot);
  const cardBg = parseColorToRgba(t.tokens.elevated, isDark ? 0.86 : 0.94);

  return (
    <View
      testID="account-view-root"
      style={{
        flex: 1,
        width: "100%",
        height: "100%",
        position: "relative",
      }}
    >
      <Scroll
        style={{
          flex: 1,
          width: "100%",
        }}
      >
        <View
          style={{
            width: "100%",
            alignItems: "center",
          }}
        >
          <View
            testID="account-view-content"
            style={{
              width: "100%",
              maxWidth: 680,
              padding: 32,
              gap: 24,
            }}
          >
            <View style={{ gap: 6 }}>
              <Text
                style={{
                  fontSize: 30,
                  lineHeight: 36,
                  fontWeight: "600",
                  color: t.tokens.ink_active,
                  letterSpacing: -0.4,
                }}
              >
                Account
              </Text>
              <Text
                style={{
                  fontSize: 14,
                  lineHeight: 20,
                  color: t.tokens.ink_middle,
                }}
              >
                Manage your local YouTube Music session and playback privacy.
              </Text>
            </View>

            {props.statusMessage ? (
              <View
                testID="account-status-banner"
                accessibilityLabel={props.statusMessage}
                style={{
                  borderRadius: 14,
                  borderWidth: 1,
                  borderColor: t.tokens.border,
                  backgroundColor: parseColorToRgba(t.tokens.surface, isDark ? 0.72 : 0.88),
                  paddingLeft: 14,
                  paddingRight: 14,
                  paddingTop: 10,
                  paddingBottom: 10,
                }}
              >
                <Text
                  style={{
                    fontSize: 13,
                    lineHeight: 18,
                    color: t.tokens.ink_near,
                  }}
                >
                  {props.statusMessage}
                </Text>
              </View>
            ) : null}

            {!isSignedIn ? (
              <View
                testID="account-anonymous-card"
                style={{
                  borderRadius: 18,
                  borderWidth: 1,
                  borderColor: t.tokens.border,
                  backgroundColor: cardBg,
                  padding: 24,
                  gap: 20,
                }}
              >
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 16,
                  }}
                >
                  <View
                    testID="account-anonymous-avatar"
                    accessibilityLabel="Anonymous listener avatar"
                    style={{
                      width: 44,
                      height: 44,
                      borderRadius: 22,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: parseColorToRgba(
                        t.tokens.ink_active,
                        isDark ? 0.08 : 0.06,
                      ),
                      borderWidth: 1,
                      borderColor: t.tokens.border,
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 16,
                        lineHeight: 20,
                        fontWeight: "600",
                        color: t.tokens.ink_middle,
                      }}
                    >
                      A
                    </Text>
                  </View>

                  <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                    <Text
                      style={{
                        fontSize: 20,
                        lineHeight: 26,
                        fontWeight: "600",
                        color: t.tokens.ink_active,
                      }}
                    >
                      Listening anonymously
                    </Text>
                    <Text
                      style={{
                        fontSize: 14,
                        lineHeight: 20,
                        color: t.tokens.ink_middle,
                      }}
                    >
                      You can listen without signing in.
                    </Text>
                  </View>
                </View>

                <View
                  style={{
                    flexDirection: "row",
                    flexWrap: "wrap",
                    alignItems: "center",
                    gap: 10,
                  }}
                >
                  <ActionButton
                    theme={t}
                    testID="account-sign-in-google"
                    label="Sign in with Google"
                    variant="primary"
                    disabled={busy}
                    onPress={props.onSignInGoogle}
                  />
                  <ActionButton
                    theme={t}
                    testID="account-import-cookies"
                    label="Import cookies"
                    variant="secondary"
                    disabled={busy}
                    onPress={props.onImportCookies}
                  />
                </View>
              </View>
            ) : (
              <>
                <View
                  testID="account-signed-in-card"
                  style={{
                    borderRadius: 18,
                    borderWidth: 1,
                    borderColor: t.tokens.border,
                    backgroundColor: cardBg,
                    padding: 24,
                    gap: 18,
                  }}
                >
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      flexWrap: "wrap",
                      gap: 16,
                    }}
                  >
                    <View
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 16,
                        flex: 1,
                        minWidth: 0,
                      }}
                    >
                      <View
                        testID="account-channel-avatar"
                        accessibilityLabel={`${channelName} avatar`}
                        style={{
                          width: 48,
                          height: 48,
                          borderRadius: 24,
                          alignItems: "center",
                          justifyContent: "center",
                          backgroundColor: parseColorToRgba(
                            t.tokens.accent_vivid,
                            isDark ? 0.2 : 0.14,
                          ),
                          borderWidth: 1,
                          borderColor: parseColorToRgba(
                            t.tokens.accent_vivid,
                            isDark ? 0.44 : 0.32,
                          ),
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 18,
                            lineHeight: 22,
                            fontWeight: "600",
                            color: t.tokens.accent_vivid,
                          }}
                        >
                          {getInitial(channelName)}
                        </Text>
                      </View>

                      <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                        <Text
                          style={{
                            fontSize: 20,
                            lineHeight: 26,
                            fontWeight: "600",
                            color: t.tokens.ink_active,
                            numberOfLines: 1,
                          }}
                        >
                          {channelName}
                        </Text>
                        {displayHandle ? (
                          <Text
                            style={{
                              fontSize: 13,
                              lineHeight: 18,
                              color: t.tokens.ink_middle,
                              numberOfLines: 1,
                            }}
                          >
                            {displayHandle}
                          </Text>
                        ) : null}
                      </View>
                    </View>

                    <SessionHealth theme={t} status={healthStatus} />
                  </View>

                  {props.onSwitchChannel ? (
                    <View
                      testID="account-switch-channel"
                      accessibilityLabel="Switch channel"
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "space-between",
                        borderRadius: 12,
                        borderWidth: 1,
                        borderColor: t.tokens.border,
                        backgroundColor: parseColorToRgba(
                          t.tokens.ink_active,
                          isDark ? 0.05 : 0.03,
                        ),
                        paddingLeft: 14,
                        paddingRight: 14,
                        paddingTop: 10,
                        paddingBottom: 10,
                        opacity: busy ? 0.55 : 1,
                      }}
                      onPress={busy ? undefined : props.onSwitchChannel}
                    >
                      <Text
                        style={{
                          fontSize: 14,
                          lineHeight: 20,
                          fontWeight: "500",
                          color: t.tokens.ink_active,
                        }}
                      >
                        Switch channel
                      </Text>
                      <Text
                        style={{
                          fontSize: 18,
                          lineHeight: 20,
                          color: t.tokens.ink_distant,
                        }}
                      >
                        ›
                      </Text>
                    </View>
                  ) : null}
                </View>

                <View
                  testID="account-session-section"
                  accessibilityLabel="Session"
                  style={{
                    borderRadius: 18,
                    borderWidth: 1,
                    borderColor: t.tokens.border,
                    backgroundColor: cardBg,
                    padding: 20,
                    gap: 16,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 13,
                      lineHeight: 18,
                      fontWeight: "600",
                      color: t.tokens.ink_distant,
                      letterSpacing: 0.4,
                    }}
                  >
                    SESSION
                  </Text>

                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 12,
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 14,
                        lineHeight: 20,
                        color: t.tokens.ink_near,
                      }}
                    >
                      Last verified
                    </Text>
                    <Text
                      testID="account-last-verified"
                      style={{
                        fontSize: 13,
                        lineHeight: 18,
                        color: t.tokens.ink_middle,
                        numberOfLines: 1,
                      }}
                    >
                      {lastVerifiedText}
                    </Text>
                  </View>

                  <View
                    style={{
                      height: 1,
                      backgroundColor: t.tokens.border,
                    }}
                  />

                  <View
                    style={{
                      flexDirection: "row",
                      flexWrap: "wrap",
                      alignItems: "center",
                      gap: 10,
                    }}
                  >
                    {props.onRefreshSession ? (
                      <ActionButton
                        theme={t}
                        testID="account-refresh-session"
                        label="Refresh session"
                        variant="secondary"
                        disabled={busy}
                        onPress={props.onRefreshSession}
                      />
                    ) : null}
                    <ActionButton
                      theme={t}
                      testID="account-import-cookies"
                      label="Import cookies"
                      variant="secondary"
                      disabled={busy}
                      onPress={props.onImportCookies}
                    />
                  </View>
                </View>
              </>
            )}

            <PlaybackPrivacyCard theme={t} />

            {isSignedIn ? (
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "flex-start",
                }}
              >
                <ActionButton
                  theme={t}
                  testID="account-sign-out-button"
                  label="Sign out"
                  variant="critical"
                  disabled={busy}
                  onPress={openSignOut}
                />
              </View>
            ) : null}
          </View>
        </View>
      </Scroll>

      <SignOutSheet
        open={isSignOutOpen}
        theme={t}
        channelName={isSignedIn ? channelName : null}
        busy={busy}
        errorMessage={props.errorMessage}
        onCancel={closeSignOut}
        onConfirmSignOut={confirmSignOut}
      />
    </View>
  );
}
