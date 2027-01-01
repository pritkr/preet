// Preet desktop v1 — bottom navigation bar.
// Desktop/rail: centered floating glass pill (BottomNav layer, radius 24).
// Compact: edge-to-edge bottom tab bar honoring the safe-area inset.
// Matte/opaque themes fall back to a solid surface with zero blur.
// Semantic tokens only; zero raw color literals.
import { Image, platform, signal, Text, View } from "nsh";
import { parseColorToRgba } from "../../kawarp_shader";
import type { RouteId } from "../../model/v1_contracts";
import type { ResolvedTheme } from "../../themes";
import type { LayoutMode } from "../v1_props";
import { PreetIcon, type PreetIconName } from "../icons/PreetIcons";
import type { HapticsController } from "../platform/haptics";
import { glassProps } from "../materials/glass_policy";
import {
  computeBottomChromeMetrics,
  type BottomChromeMetrics,
} from "./shell_helpers";

export const BOTTOM_NAV_HEIGHT = 64;

const AVATAR_SIZE = 30;
const ACCOUNT_DOT_SIZE = 9;
const TOUCH_TARGET = 44;

export interface BottomNavBarProps {
  readonly theme: ResolvedTheme;
  readonly mode: LayoutMode;
  readonly activeRoute:
    | RouteId
    | "explore"
    | "rooms"
    | "video"
    | "subscriptions"
    | "downloads"
    | "history"
    | "shorts";
  readonly accountLabel: string;
  readonly accountActive: boolean;
  readonly accountStatus?: "guest" | "signed_in" | "expired";
  readonly settingsActive?: boolean;
  readonly avatarUrl?: string;
  readonly onNavigate: (route: "home" | "library" | "search") => void;
  readonly onNavigateExplore: () => void;
  readonly onNavigateRooms: () => void;
  readonly onNavigateSubscriptions?: () => void;
  readonly onNavigateDownloads?: () => void;
  readonly onNavigateHistory?: () => void;
  readonly onNavigateShorts?: () => void;
  readonly onOpenSettings: () => void;
  readonly onOpenAccount: () => void;
  readonly bottomChrome?: BottomChromeMetrics;
  readonly bottomInset?: number;
  readonly haptics?: HapticsController;
  readonly keyboardVisible?: boolean;
}

function clean(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function isHttpUrl(value: string): boolean {
  return /^https?:\/\//i.test(value);
}

function initialsFor(label: string): string {
  const cleaned = clean(label);
  if (cleaned.length === 0 || cleaned.toLowerCase() === "account") return "";
  const words = cleaned.split(/\s+/).filter((word) => word.length > 0);
  if (words.length === 0) return "";
  if (words.length === 1) return words[0].charAt(0).toUpperCase();
  const first = words[0].charAt(0);
  const last = words[words.length - 1].charAt(0);
  return `${first}${last}`.toUpperCase();
}

function buttonStates(t: ResolvedTheme) {
  const isDark = t.polarity === "dark";
  return {
    hoverStyle: { backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.08 : 0.05) },
    activeStyle: { opacity: 0.86, transform: [{ scale: 0.965 }] },
    focusVisibleStyle: {
      outlineWidth: 2,
      outlineColor: t.tokens.focus,
      outlineStyle: "solid" as const,
      outlineOffset: 2,
    },
  };
}

interface NavPillProps {
  readonly theme: ResolvedTheme;
  readonly mode: LayoutMode;
  readonly icon: PreetIconName;
  readonly label: string;
  readonly active: boolean;
  readonly testID: string;
  readonly onPress: () => void;
}

function NavPill(props: NavPillProps) {
  const t = props.theme;
  const s = buttonStates(t);
  const isDark = t.polarity === "dark";
  const clearColor = parseColorToRgba(t.tokens.foundation, 0);
  const compact = () => props.mode === "compact";
  return (
    <View
      testID={props.testID}
      role="tab"
      accessibilityLabel={props.active ? `${props.label}, current tab` : props.label}
      accessibilityState={{ selected: props.active }}
      desktop={{ windowDrag: false }}
      onPress={props.onPress}
      {...s}
      style={{
        position: "relative",
        height: TOUCH_TARGET,
        minWidth: TOUCH_TARGET,
        maxWidth: compact() ? 68 : undefined,
        flex: compact() ? 1 : undefined,
        flexDirection: compact() ? "column" : "row",
        alignItems: "center",
        justifyContent: "center",
        gap: compact() ? 2 : 7,
        borderRadius: compact() ? 12 : 999,
        borderWidth: props.active ? 1 : 0,
        borderColor: props.active
          ? parseColorToRgba(t.tokens.ink_active, isDark ? 0.08 : 0.06)
          : clearColor,
        paddingTop: compact() ? 4 : 0,
        paddingBottom: compact() ? 2 : 0,
        paddingLeft: compact() ? 4 : 14,
        paddingRight: compact() ? 4 : 14,
        flexShrink: 1,
        backgroundColor: props.active
          ? parseColorToRgba(t.tokens.ink_active, isDark ? 0.13 : 0.09)
          : undefined,
      }}
    >
      <If when={props.active && compact()}>
        <View
          style={{
            position: "absolute",
            top: 2,
            width: 18,
            height: 2,
            borderRadius: 999,
            backgroundColor: t.tokens.ink_active,
          }}
        />
      </If>
      <PreetIcon
        name={props.icon}
        size={compact() ? 18 : 19}
        strokeWidth={props.active ? 2.05 : 1.75}
        color={props.active ? t.tokens.ink_active : t.tokens.ink_middle}
      />
      <Text
        style={{
          color: props.active ? t.tokens.ink_active : t.tokens.ink_middle,
          fontSize: compact() ? 10 : 13,
          lineHeight: compact() ? 13 : 17,
          fontWeight: props.active ? "600" : "500",
          letterSpacing: compact() ? 0.1 : -0.1,
          numberOfLines: 1,
          textOverflow: "ellipsis",
        }}
      >
        {props.label}
      </Text>
    </View>
  );
}

interface NavTooltipProps {
  readonly theme: ResolvedTheme;
  readonly text: string;
}

function NavTooltip(props: NavTooltipProps) {
  const t = props.theme;
  return (
    <View
      style={{
        position: "absolute",
        bottom: TOUCH_TARGET + 8,
        paddingLeft: 9,
        paddingRight: 9,
        paddingTop: 4,
        paddingBottom: 4,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: t.tokens.border,
        backgroundColor: t.tokens.popover,
        pointerEvents: "none",
      }}
    >
      <Text
        style={{
          fontSize: 11,
          lineHeight: 14,
          fontWeight: "600",
          color: t.tokens.ink_active,
          numberOfLines: 1,
        }}
      >
        {props.text}
      </Text>
    </View>
  );
}

interface AccountButtonProps {
  readonly theme: ResolvedTheme;
  readonly mode: LayoutMode;
  readonly label: string;
  readonly active: boolean;
  readonly status?: "guest" | "signed_in" | "expired";
  readonly avatarUrl?: string;
  readonly onPress: () => void;
}

function AccountButton(props: AccountButtonProps) {
  const t = props.theme;
  const s = buttonStates(t);
  const isDark = t.polarity === "dark";
  const hovered = signal(false);
  const avatarFailedUrl = signal("");
  const label = clean(props.label) || "Account";
  const avatarUrl = () => clean(props.avatarUrl);
  const hasAvatarImage = () =>
    avatarUrl().length > 0 && isHttpUrl(avatarUrl()) && avatarFailedUrl() !== avatarUrl();
  const initials = initialsFor(props.label);
  const signedIn = () =>
    props.status === "signed_in" || (props.status === undefined && props.active);
  const expired = () => props.status === "expired";
  const statusColor = () =>
    signedIn()
      ? t.tokens.status_ok
      : expired()
        ? t.tokens.status_warning
        : t.tokens.ink_distant;
  const statusWord = () => (signedIn() ? "Signed in" : expired() ? "Expired" : "Guest");
  const ringColor = () =>
    props.active
      ? parseColorToRgba(t.tokens.ink_active, isDark ? 0.36 : 0.28)
      : parseColorToRgba(t.tokens.ink_active, isDark ? 0.14 : 0.1);
  return (
    <View
      testID="bottom-nav-account"
      role="button"
      accessibilityLabel={`Account: ${label} (${statusWord()})${props.active ? ", open" : ""}`}
      accessibilityState={{ selected: props.active }}
      desktop={{ windowDrag: false }}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      onPress={props.onPress}
      {...s}
      style={{
        position: "relative",
        width: TOUCH_TARGET,
        height: TOUCH_TARGET,
        minWidth: TOUCH_TARGET,
        borderRadius: 999,
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
      }}
    >
      <If when={hovered() && props.mode !== "compact"}>
        <NavTooltip theme={t} text={`${label} · ${statusWord()}`} />
      </If>
      <View
        style={{
          width: AVATAR_SIZE,
          height: AVATAR_SIZE,
          borderRadius: AVATAR_SIZE / 2,
          alignItems: "center",
          justifyContent: "center",
          overflow: "visible",
        }}
      >
        <If
          when={hasAvatarImage()}
          else={
            <View
              style={{
                width: AVATAR_SIZE,
                height: AVATAR_SIZE,
                borderRadius: AVATAR_SIZE / 2,
                alignItems: "center",
                justifyContent: "center",
                borderWidth: 1,
                borderColor: ringColor(),
                backgroundColor:
                  initials.length > 0
                    ? parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.22 : 0.14)
                    : t.tokens.elevated,
              }}
            >
              <If
                when={initials.length > 0}
                else={
                  <PreetIcon
                    name="user"
                    size={16}
                    strokeWidth={1.75}
                    color={props.active ? t.tokens.accent_vivid : t.tokens.ink_middle}
                  />
                }
              >
                <Text
                  style={{
                    color: t.tokens.accent_vivid,
                    fontSize: 12,
                    fontWeight: "700",
                    numberOfLines: 1,
                  }}
                >
                  {initials}
                </Text>
              </If>
            </View>
          }
        >
          <Image
            src={avatarUrl()}
            accessibilityLabel={`${label} avatar`}
            onError={() => avatarFailedUrl.set(avatarUrl())}
            style={{
              width: AVATAR_SIZE,
              height: AVATAR_SIZE,
              borderRadius: AVATAR_SIZE / 2,
              borderWidth: 1,
              borderColor: ringColor(),
              objectFit: "cover",
              backgroundColor: t.tokens.elevated,
            }}
          />
        </If>
        <View
          style={{
            position: "absolute",
            right: -1,
            bottom: -1,
            width: ACCOUNT_DOT_SIZE,
            height: ACCOUNT_DOT_SIZE,
            borderRadius: 999,
            borderWidth: 2,
            borderColor: t.tokens.surface,
            backgroundColor: statusColor(),
          }}
        />
      </View>
    </View>
  );
}

interface SettingsButtonProps {
  readonly theme: ResolvedTheme;
  readonly mode: LayoutMode;
  readonly active?: boolean;
  readonly onPress: () => void;
}

function SettingsButton(props: SettingsButtonProps) {
  const t = props.theme;
  const s = buttonStates(t);
  const isDark = t.polarity === "dark";
  const hovered = signal(false);
  const active = () => props.active === true;
  const shortcut = platform.os === "macos" ? "⌘," : "Ctrl+,";
  const clearColor = parseColorToRgba(t.tokens.foundation, 0);
  return (
    <View
      testID="bottom-nav-settings"
      role="button"
      accessibilityLabel={active() ? "Settings, current view" : `Settings (${shortcut})`}
      accessibilityState={{ selected: active() }}
      desktop={{ windowDrag: false }}
      onMouseEnter={() => hovered.set(true)}
      onMouseLeave={() => hovered.set(false)}
      onPress={props.onPress}
      {...s}
      style={{
        position: "relative",
        width: TOUCH_TARGET,
        height: TOUCH_TARGET,
        minWidth: TOUCH_TARGET,
        borderRadius: 999,
        borderWidth: active() ? 1 : 0,
        borderColor: active()
          ? parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.07)
          : clearColor,
        backgroundColor: active()
          ? parseColorToRgba(t.tokens.ink_active, isDark ? 0.14 : 0.09)
          : undefined,
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
      }}
    >
      <If when={hovered() && props.mode !== "compact"}>
        <NavTooltip theme={t} text={`Settings ${shortcut}`} />
      </If>
      <PreetIcon
        name="settings"
        size={18}
        strokeWidth={active() ? 2 : 1.75}
        color={active() ? t.tokens.ink_active : t.tokens.ink_middle}
      />
    </View>
  );
}

function safeInset(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;
}

export function BottomNavBar(props: BottomNavBarProps) {
  if (props.mode === "compact" && props.keyboardVisible === true) return null;
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const compact = () => props.mode === "compact";
  const dockFrostActive = t.glass.Dock.frostActive && !t.reducedMotion;
  const metrics = () =>
    props.bottomChrome ??
    computeBottomChromeMetrics({
      mode: props.mode,
      hasActiveTrack: false,
      bottomInset: props.bottomInset,
    });

  const bottomNavGlass = () =>
    glassProps(t, "BottomNav", compact() ? 0 : 24, {
      height: metrics().navHeight,
      flexShrink: 0,
      flexDirection: "row",
      alignItems: "center",
      width: "100%",
      ...(compact()
        ? {
            borderRadius: 0,
            borderWidth: 0,
            borderTopWidth: 1,
            borderTopColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.08),
            paddingTop: 4,
            paddingBottom: safeInset(props.bottomInset),
            paddingLeft: 8,
            paddingRight: 8,
            gap: 4,
            ...(dockFrostActive
              ? { backgroundColor: parseColorToRgba(t.tokens.foundation, isDark ? 0.28 : 0.38) }
              : {}),
          }
        : {
            maxWidth: 580,
            borderRadius: 24,
            borderWidth: 1,
            borderColor: dockFrostActive
              ? parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.07)
              : parseColorToRgba(t.tokens.ink_active, isDark ? 0.09 : 0.07),
            ...(dockFrostActive
              ? {
                  backgroundColor: parseColorToRgba(t.tokens.foundation, isDark ? 0.24 : 0.32),
                  glassTintColor: parseColorToRgba(t.tokens.foundation, isDark ? 0.24 : 0.3),
                }
              : {}),
            paddingLeft: 12,
            paddingRight: 12,
            gap: 6,
          }),
      ...(!dockFrostActive ? { backgroundColor: t.tokens.surface } : {}),
    });

  return (
    <View
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: metrics().navBottom,
        zIndex: metrics().zIndex.nav,
        pointerEvents: "box-none",
        alignItems: "center",
      }}
    >
      <View
        testID="bottom-nav-bar"
        role="navigation"
        accessibilityLabel="Bottom navigation"
        {...bottomNavGlass()}
      >
        <View
          testID="bottom-nav-items"
          role="tablist"
          accessibilityLabel="Primary navigation"
          style={{
            flex: 1,
            minWidth: 0,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: compact() ? "space-around" : "center",
            gap: compact() ? 2 : 4,
          }}
        >
          <NavPill
            theme={t}
            mode={props.mode}
            icon="home"
            label="Home"
            testID="bottom-nav-home"
            active={props.activeRoute === "home"}
            onPress={() => {
              props.haptics?.trigger("selection");
              props.onNavigate("home");
            }}
          />
          <NavPill
            theme={t}
            mode={props.mode}
            icon="explore"
            label="Explore"
            testID="bottom-nav-explore"
            active={props.activeRoute === "explore"}
            onPress={() => {
              props.haptics?.trigger("selection");
              props.onNavigateExplore();
            }}
          />
          <NavPill
            theme={t}
            mode={props.mode}
            icon="search"
            label="Search"
            testID="bottom-nav-search"
            active={props.activeRoute === "search"}
            onPress={() => {
              props.haptics?.trigger("selection");
              props.onNavigate("search");
            }}
          />
          <NavPill
            theme={t}
            mode={props.mode}
            icon="library"
            label="Library"
            testID="bottom-nav-library"
            active={props.activeRoute === "library"}
            onPress={() => {
              props.haptics?.trigger("selection");
              props.onNavigate("library");
            }}
          />
          <NavPill
            theme={t}
            mode={props.mode}
            icon="users"
            label="Rooms"
            testID="bottom-nav-rooms"
            active={props.activeRoute === "rooms"}
            onPress={() => {
              props.haptics?.trigger("selection");
              props.onNavigateRooms();
            }}
          />
          {/* Extended library tabs stay off the compact phone bar so it never overflows. */}
          <If when={!compact() && props.onNavigateSubscriptions !== undefined}>
            <NavPill
              theme={t}
              mode={props.mode}
              icon="radio"
              label="Subscriptions"
              testID="bottom-nav-subscriptions"
              active={props.activeRoute === "subscriptions"}
              onPress={() => {
                props.haptics?.trigger("selection");
                props.onNavigateSubscriptions?.();
              }}
            />
          </If>
          <If when={!compact() && props.onNavigateDownloads !== undefined}>
            <NavPill
              theme={t}
              mode={props.mode}
              icon="bookmark"
              label="Downloads"
              testID="bottom-nav-downloads"
              active={props.activeRoute === "downloads"}
              onPress={() => {
                props.haptics?.trigger("selection");
                props.onNavigateDownloads?.();
              }}
            />
          </If>
          <If when={!compact() && props.onNavigateHistory !== undefined}>
            <NavPill
              theme={t}
              mode={props.mode}
              icon="clock"
              label="History"
              testID="bottom-nav-history"
              active={props.activeRoute === "history"}
              onPress={() => {
                props.haptics?.trigger("selection");
                props.onNavigateHistory?.();
              }}
            />
          </If>
        </View>

        <If when={!compact()}>
          <View
            style={{
              width: 1,
              height: 20,
              backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.12 : 0.08),
              flexShrink: 0,
            }}
          />
        </If>

        <View
          role="group"
          accessibilityLabel="Account and settings"
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "flex-end",
            gap: compact() ? 2 : 4,
            flexShrink: 0,
          }}
        >
          <AccountButton
            theme={t}
            mode={props.mode}
            label={props.accountLabel}
            active={props.accountActive}
            status={props.accountStatus}
            avatarUrl={props.avatarUrl}
            onPress={() => {
              props.haptics?.trigger("impact_light");
              props.onOpenAccount();
            }}
          />
          <SettingsButton
            theme={t}
            mode={props.mode}
            active={props.settingsActive}
            onPress={() => {
              props.haptics?.trigger("impact_light");
              props.onOpenSettings();
            }}
          />
        </View>
      </View>
    </View>
  );
}
