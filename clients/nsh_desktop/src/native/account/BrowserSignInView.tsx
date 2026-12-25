/**
 * Honest, calm 3-step guided browser sign-in flow for Preet.
 *
 * Security invariants:
 * - Never simulates fake login success.
 * - Explains clearly that Video Watch stays Anonymous only.
 * - Explains macOS/Google HttpOnly embedded WebView restrictions calmly
 *   and offers a direct path to the Import cookies tab.
 *
 * Zero raw hex literals, zero blur, zero N40 tokens.
 */

import { Text, View, signal } from "nsh";
import { parseColorToRgba } from "../../kawarp_shader";
import type { ResolvedTheme } from "../../themes";

export const YOUTUBE_MUSIC_SIGN_IN_URL = "https://music.youtube.com";

export interface BrowserSignInViewProps {
  readonly theme: ResolvedTheme;
  readonly busy?: boolean;
  readonly browserOpened?: boolean;
  readonly onOpenBrowser: () => void | Promise<void>;
  readonly onSwitchToCookieImport: () => void;
}

export function BrowserSignInView(props: BrowserSignInViewProps) {
  const openedLocally = signal(false);
  const opening = signal(false);
  const primaryHovered = signal(false);
  const secondaryHovered = signal(false);

  const t = props.theme;
  const isDark = t.polarity === "dark";
  const isBusy = () => Boolean(props.busy || opening());
  const hasOpened = () => Boolean(props.browserOpened || openedLocally());

  const stepBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.04 : 0.03);
  const stepBorder = parseColorToRgba(t.tokens.border, isDark ? 0.64 : 0.78);
  const badgeBg = parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.16 : 0.12);
  const noteBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.05 : 0.035);
  const secondaryBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.07 : 0.05);
  const secondaryHoverBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.11 : 0.08);
  const openedBg = parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.11 : 0.08);
  const openedBorder = parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.34 : 0.28);

  const handleOpenBrowser = async () => {
    if (isBusy()) return;
    opening.set(true);
    try {
      await props.onOpenBrowser();
      openedLocally.set(true);
    } catch {
      openedLocally.set(false);
    } finally {
      opening.set(false);
    }
  };

  const renderStepBadge = (num: string) => (
    <View
      style={{
        width: 22,
        height: 22,
        borderRadius: 11,
        backgroundColor: badgeBg,
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
        marginTop: 1,
      }}
    >
      <Text
        style={{
          fontSize: 11,
          fontWeight: "700",
          color: t.tokens.accent_vivid,
        }}
      >
        {num}
      </Text>
    </View>
  );

  return (
    <View testID="browser-sign-in-view" style={{ gap: 14 }}>
      {/* Step 1: Secure scope explanation */}
      <View
        style={{
          flexDirection: "row",
          gap: 12,
          padding: 14,
          borderRadius: 14,
          borderWidth: 1,
          borderColor: stepBorder,
          backgroundColor: stepBg,
        }}
      >
        {renderStepBadge("1")}
        <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
          <Text
            style={{
              fontSize: 14,
              fontWeight: "600",
              color: t.tokens.ink_active,
            }}
          >
            Sign in securely
          </Text>
          <Text
            style={{
              fontSize: 13,
              lineHeight: 19,
              color: t.tokens.ink_middle,
            }}
          >
            Preet uses your session strictly for music playback and your library. Video Watch stays Anonymous only and never uses account cookies.
          </Text>
        </View>
      </View>

      {/* Step 2: Open default browser + calm HttpOnly explanation */}
      <View
        style={{
          flexDirection: "row",
          gap: 12,
          padding: 14,
          borderRadius: 14,
          borderWidth: 1,
          borderColor: stepBorder,
          backgroundColor: stepBg,
        }}
      >
        {renderStepBadge("2")}
        <View style={{ flex: 1, minWidth: 0, gap: 10 }}>
          <View style={{ gap: 4 }}>
            <Text
              style={{
                fontSize: 14,
                fontWeight: "600",
                color: t.tokens.ink_active,
              }}
            >
              Open YouTube Music in your browser
            </Text>
            <Text
              style={{
                fontSize: 12,
                lineHeight: 18,
                color: t.tokens.ink_middle,
              }}
            >
              Opens {YOUTUBE_MUSIC_SIGN_IN_URL} in your default browser so you sign in directly with Google.
            </Text>
          </View>

          <View
            testID="browser-sign-in-continue"
            role="button"
            accessibilityLabel="Continue with Google in your default browser"
            accessibilityState={{ disabled: isBusy(), busy: isBusy() }}
            onPress={handleOpenBrowser}
            onMouseEnter={() => primaryHovered.set(true)}
            onMouseLeave={() => primaryHovered.set(false)}
            focusVisibleStyle={{
              borderWidth: 1,
              borderColor: t.tokens.focus,
            }}
            style={{
              alignSelf: "flex-start",
              borderRadius: 12,
              backgroundColor: t.tokens.accent_vivid,
              opacity: isBusy() ? 0.55 : primaryHovered() ? 0.92 : 1,
              paddingLeft: 16,
              paddingRight: 16,
              paddingTop: 10,
              paddingBottom: 10,
            }}
          >
            <Text
              style={{
                fontSize: 13,
                fontWeight: "700",
                color: t.tokens.on_accent,
                numberOfLines: 1,
              }}
            >
              Continue with Google
            </Text>
          </View>

          <View
            style={{
              borderRadius: 10,
              backgroundColor: noteBg,
              paddingLeft: 11,
              paddingRight: 11,
              paddingTop: 8,
              paddingBottom: 8,
            }}
          >
            <Text
              style={{
                fontSize: 12,
                lineHeight: 17,
                color: t.tokens.ink_distant,
              }}
            >
              Because macOS and Google restrict embedded WebView HttpOnly cookies, Preet can't read your sign-in automatically. Finish by clicking Import cookies right below.
            </Text>
          </View>

          {hasOpened() ? (
            <View
              testID="browser-sign-in-opened-note"
              role="status"
              style={{
                borderRadius: 10,
                borderWidth: 1,
                borderColor: openedBorder,
                backgroundColor: openedBg,
                paddingLeft: 11,
                paddingRight: 11,
                paddingTop: 8,
                paddingBottom: 8,
              }}
            >
              <Text
                style={{
                  fontSize: 12,
                  lineHeight: 17,
                  color: t.tokens.ink_near,
                }}
              >
                Browser opened. Once you're signed in, switch to Import cookies to complete setup.
              </Text>
            </View>
          ) : null}
        </View>
      </View>

      {/* Step 3: Secondary CTA to switch to Import cookies tab */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          padding: 14,
          borderRadius: 14,
          borderWidth: 1,
          borderColor: stepBorder,
          backgroundColor: stepBg,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12, flex: 1, minWidth: 0 }}>
          {renderStepBadge("3")}
          <Text
            style={{
              fontSize: 13,
              lineHeight: 18,
              color: t.tokens.ink_middle,
              flex: 1,
              minWidth: 0,
            }}
          >
            Ready with your cookies export?
          </Text>
        </View>

        <View
          testID="browser-sign-in-import-instead"
          role="button"
          accessibilityLabel="Import cookies instead"
          accessibilityState={{ disabled: isBusy() }}
          onPress={() => {
            if (!isBusy()) props.onSwitchToCookieImport();
          }}
          onMouseEnter={() => secondaryHovered.set(true)}
          onMouseLeave={() => secondaryHovered.set(false)}
          focusVisibleStyle={{
            borderWidth: 1,
            borderColor: t.tokens.focus,
          }}
          style={{
            borderRadius: 11,
            borderWidth: 1,
            borderColor: t.tokens.border,
            backgroundColor: secondaryHovered() ? secondaryHoverBg : secondaryBg,
            opacity: isBusy() ? 0.55 : 1,
            paddingLeft: 14,
            paddingRight: 14,
            paddingTop: 8,
            paddingBottom: 8,
            flexShrink: 0,
          }}
        >
          <Text
            style={{
              fontSize: 13,
              fontWeight: "600",
              color: t.tokens.ink_active,
              numberOfLines: 1,
            }}
          >
            Import cookies instead
          </Text>
        </View>
      </View>
    </View>
  );
}
