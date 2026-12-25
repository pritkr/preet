/**
 * Centered 520pt frosted-glass Sign-In sheet for Preet.
 *
 * - Two-tab switcher ("Browser" | "Import cookies") via native `nsh/base` `<Tabs>`
 * - Renders `BrowserSignInView` or `CookieImportView`
 * - Header with close button (`PreetIcon name="close"`)
 * - Safe Escape and backdrop dismiss preserving underlying route and playback
 *
 * Zero raw hex literals, zero N40 tokens, glassProps on outer sheet only.
 */

import { Text, View, signal } from "nsh";
import { Tab, Tabs } from "nsh/base";
import { parseColorToRgba } from "../../kawarp_shader";
import type { ResolvedTheme } from "../../themes";
import { PreetIcon } from "../icons/PreetIcons";
import { glassProps } from "../materials/glass_policy";
import { BrowserSignInView } from "./BrowserSignInView";
import {
  CookieImportView,
  type CookieImportErrorCode,
  type CookieImportKind,
} from "./CookieImportView";

export type SignInSheetTab = "browser" | "import";

export interface SignInSheetProps {
  readonly open: boolean;
  readonly theme: ResolvedTheme;
  readonly initialTab?: SignInSheetTab;
  readonly activeTab?: SignInSheetTab;
  readonly busy?: boolean;
  readonly browserOpened?: boolean;
  readonly statusText?: string;
  readonly errorCode?: CookieImportErrorCode | null;
  readonly errorMessage?: string | null;
  readonly onTabChange?: (tab: SignInSheetTab) => void;
  readonly onOpenBrowser: () => void | Promise<void>;
  readonly onImportCookies: (kind: CookieImportKind, payload: string) => void | Promise<void>;
  readonly onClose: () => void;
}

export function SignInSheet(props: SignInSheetProps) {
  const localTab = signal<SignInSheetTab>(props.initialTab ?? "browser");
  const closeHovered = signal(false);

  if (!props.open) return null;

  const t = props.theme;
  const isDark = t.polarity === "dark";
  const currentTab = (): SignInSheetTab => props.activeTab ?? localTab();

  const selectTab = (tab: SignInSheetTab) => {
    localTab.set(tab);
    props.onTabChange?.(tab);
  };

  const scrimColor = parseColorToRgba(t.tokens.foundation, isDark ? 0.56 : 0.42);
  const closeBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.06 : 0.04);
  const closeHoverBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.12 : 0.09);
  const tabTrackBg = parseColorToRgba(t.tokens.foundation, isDark ? 0.42 : 0.52);
  const tabIndicatorBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.14 : 0.09);
  const separatorColor = parseColorToRgba(t.tokens.ink_active, isDark ? 0.08 : 0.08);

  return (
    <View
      testID="sign-in-sheet-backdrop"
      focusable={false}
      onPress={props.onClose}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          props.onClose();
        }
      }}
      style={{
        position: "absolute",
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        zIndex: 85,
        backgroundColor: scrimColor,
        alignItems: "center",
        justifyContent: "center",
        padding: 20,
      }}
    >
      <View
        testID="sign-in-sheet"
        accessibilityLabel="Sign in to YouTube Music"
        onPress={() => {
          // Absorb presses inside the sheet so backdrop onPress does not fire.
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            props.onClose();
          }
        }}
        {...glassProps(t, "Sheet", 24, {
          width: 520,
          maxWidth: "100%",
          padding: 24,
          gap: 18,
        })}
      >
        {/* Header */}
        <View
          style={{
            flexDirection: "row",
            alignItems: "flex-start",
            justifyContent: "space-between",
            gap: 12,
          }}
        >
          <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
            <Text
              style={{
                fontSize: 20,
                fontWeight: "700",
                color: t.tokens.ink_active,
                numberOfLines: 1,
                textOverflow: "ellipsis",
              }}
            >
              Sign in to YouTube Music
            </Text>
            <Text
              style={{
                fontSize: 13,
                lineHeight: 18,
                color: t.tokens.ink_middle,
              }}
            >
              Connect your library and playback. Video Watch stays Anonymous.
            </Text>
          </View>

          <View
            testID="sign-in-sheet-close"
            role="button"
            accessibilityLabel="Close sign-in sheet"
            onPress={props.onClose}
            onMouseEnter={() => closeHovered.set(true)}
            onMouseLeave={() => closeHovered.set(false)}
            focusVisibleStyle={{
              borderWidth: 1,
              borderColor: t.tokens.focus,
            }}
            style={{
              width: 32,
              height: 32,
              borderRadius: 16,
              backgroundColor: closeHovered() ? closeHoverBg : closeBg,
              borderWidth: 1,
              borderColor: t.tokens.border,
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
            }}
          >
            <PreetIcon
              name="close"
              size={14}
              color={closeHovered() ? t.tokens.ink_active : t.tokens.ink_middle}
            />
          </View>
        </View>

        {/* Native Tabs switcher */}
        <Tabs
          orientation="horizontal"
          accessibilityLabel="Sign-in method"
          indicatorStyle={{
            top: 3,
            bottom: 3,
            borderRadius: 9,
            backgroundColor: tabIndicatorBg,
            borderWidth: 1,
            borderColor: t.tokens.border,
          }}
          style={{
            flexDirection: "row",
            borderRadius: 12,
            borderWidth: 1,
            borderColor: separatorColor,
            backgroundColor: tabTrackBg,
            padding: 3,
            gap: 2,
          }}
        >
          <Tab
            testID="sign-in-tab-browser"
            selected={currentTab() === "browser"}
            onPress={() => selectTab("browser")}
            style={{
              flex: 1,
              height: 34,
              borderRadius: 9,
              alignItems: "center",
              justifyContent: "center",
              paddingLeft: 12,
              paddingRight: 12,
            }}
          >
            <Text
              style={{
                fontSize: 13,
                fontWeight: currentTab() === "browser" ? "600" : "500",
                color:
                  currentTab() === "browser"
                    ? t.tokens.ink_active
                    : t.tokens.ink_middle,
                numberOfLines: 1,
              }}
            >
              Browser
            </Text>
          </Tab>

          <Tab
            testID="sign-in-tab-import"
            selected={currentTab() === "import"}
            onPress={() => selectTab("import")}
            style={{
              flex: 1,
              height: 34,
              borderRadius: 9,
              alignItems: "center",
              justifyContent: "center",
              paddingLeft: 12,
              paddingRight: 12,
            }}
          >
            <Text
              style={{
                fontSize: 13,
                fontWeight: currentTab() === "import" ? "600" : "500",
                color:
                  currentTab() === "import"
                    ? t.tokens.ink_active
                    : t.tokens.ink_middle,
                numberOfLines: 1,
              }}
            >
              Import cookies
            </Text>
          </Tab>
        </Tabs>

        {/* Tab body */}
        <View style={{ minWidth: 0 }}>
          {currentTab() === "browser" ? (
            <BrowserSignInView
              theme={t}
              busy={props.busy}
              browserOpened={props.browserOpened}
              onOpenBrowser={props.onOpenBrowser}
              onSwitchToCookieImport={() => selectTab("import")}
            />
          ) : (
            <CookieImportView
              theme={t}
              busy={props.busy}
              statusText={props.statusText}
              errorCode={props.errorCode}
              errorMessage={props.errorMessage}
              onImport={props.onImportCookies}
              onCancel={props.onClose}
            />
          )}
        </View>
      </View>
    </View>
  );
}
