// Preet desktop v1 — sidebar navigation shell (expanded 232 / rail 72 / compact 52 row).
// Uses translucent glass chrome when the active theme enables Sidebar frost; matte otherwise.
// Semantic tokens only; zero raw hex, zero N40 integrations.
import { Image, signal, Text, View } from "nsh";
import { parseColorToRgba } from "../../kawarp_shader";
import { NAV_ITEMS, type SidebarRouteId } from "../../model/player_model";
import { PREET_LAYOUT_METRICS } from "../../shared_tokens";
import type { ResolvedTheme } from "../../themes";
import type { LayoutMode, SidebarNavProps } from "../v1_props";
import { PreetIcon, type PreetIconName } from "../icons/PreetIcons";
import { glassProps } from "../materials/glass_policy";
import { computeSidebarTopPadding } from "./shell_helpers";

const NAV_ICONS: Readonly<Record<SidebarRouteId, PreetIconName>> = {
  home: "home",
  library: "library",
};

export type ExtendedSidebarRoute =
  | SidebarNavProps["activeRoute"]
  | "subscriptions"
  | "downloads"
  | "history"
  | "shorts";

export interface ExtendedSidebarNavProps extends Omit<SidebarNavProps, "activeRoute"> {
  readonly activeRoute: ExtendedSidebarRoute;
  readonly avatarUrl?: string;
  readonly onNavigateSearch?: () => void;
  readonly onNavigateSubscriptions?: () => void;
  readonly onNavigateDownloads?: () => void;
  readonly onNavigateHistory?: () => void;
  readonly onNavigateShorts?: () => void;
}

function isHttpUrl(value: string): boolean {
  return /^https?:\/\//i.test(value);
}

function initialsFor(label: string): string {
  const cleaned = label.trim();
  if (cleaned.length === 0 || cleaned.toLowerCase() === "account") return "";
  const words = cleaned.split(/\s+/).filter((word) => word.length > 0);
  if (words.length === 0) return "";
  if (words.length === 1) return words[0].charAt(0).toUpperCase();
  return `${words[0].charAt(0)}${words[words.length - 1].charAt(0)}`.toUpperCase();
}

function buttonStates(t: ResolvedTheme) {
  const isDark = t.polarity === "dark";
  return {
    hoverStyle: { backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.07 : 0.05) },
    activeStyle: { opacity: 0.84, transform: [{ scale: 0.985 }] },
    focusVisibleStyle: {
      outlineWidth: 2,
      outlineColor: t.tokens.focus,
      outlineStyle: "solid" as const,
      outlineOffset: 2,
    },
  };
}

interface NavButtonProps {
  readonly theme: ResolvedTheme;
  readonly mode: LayoutMode;
  readonly icon: PreetIconName;
  readonly label: string;
  readonly accessibilityLabel: string;
  readonly active: boolean;
  readonly testID: string;
  readonly onPress: () => void;
  readonly statusColor?: string;
  readonly badgeLabel?: string;
}

function NavButton(props: NavButtonProps) {
  const t = props.theme;
  const s = buttonStates(t);
  const isDark = t.polarity === "dark";
  const clearColor = parseColorToRgba(t.tokens.foundation, 0);
  const compact = () => props.mode === "compact";
  const iconOnly = () => compact() || props.mode === "rail";
  return (
    <View
      testID={props.testID}
      role="button"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{ selected: props.active }}
      desktop={{ windowDrag: false }}
      onPress={props.onPress}
      {...s}
      style={{
        position: "relative",
        width: iconOnly() ? (compact() ? 44 : 48) : undefined,
        minWidth: iconOnly() ? 44 : undefined,
        minHeight: 44,
        height: 44,
        flexDirection: "row",
        alignItems: "center",
        gap: iconOnly() ? 0 : 12,
        justifyContent: iconOnly() ? "center" : undefined,
        borderRadius: compact() ? 10 : 10,
        borderWidth: props.active ? 1 : 0,
        borderColor: props.active
          ? parseColorToRgba(t.tokens.ink_active, isDark ? 0.08 : 0.06)
          : clearColor,
        paddingLeft: iconOnly() ? 0 : 12,
        paddingRight: iconOnly() ? 0 : 12,
        backgroundColor: props.active
          ? isDark
            ? "rgba(255,255,255,0.12)"
            : parseColorToRgba(t.tokens.ink_active, 0.09)
          : undefined,
      }}
    >
      <View
        style={{
          width: 22,
          height: 22,
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
        }}
      >
        <PreetIcon
          name={props.icon}
          size={19}
          strokeWidth={props.active ? 2.05 : 1.75}
          color={props.active ? t.tokens.ink_active : t.tokens.ink_middle}
        />
      </View>
      <If when={!iconOnly()}>
        <Text
          style={{
            flex: 1,
            color: props.active ? t.tokens.ink_active : t.tokens.ink_near,
            fontSize: 14,
            lineHeight: 18,
            fontWeight: props.active ? "600" : "500",
            letterSpacing: props.active ? -0.1 : 0,
            numberOfLines: 1,
            textOverflow: "ellipsis",
          }}
        >
          {props.label}
        </Text>
      </If>
      <If when={props.statusColor !== undefined && !iconOnly()}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <If when={props.badgeLabel !== undefined}>
            <View
              style={{
                borderRadius: 999,
                paddingLeft: 7,
                paddingRight: 7,
                paddingTop: 2,
                paddingBottom: 2,
                borderWidth: 1,
                borderColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.12 : 0.1),
                backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.08),
              }}
            >
              <Text style={{ fontSize: 10, fontWeight: "600", color: t.tokens.ink_middle }}>
                {props.badgeLabel}
              </Text>
            </View>
          </If>
          <View
            style={{
              width: 7,
              height: 7,
              borderRadius: 999,
              backgroundColor: props.statusColor,
            }}
          />
        </View>
      </If>
      <If when={props.statusColor !== undefined && iconOnly()}>
        <View
          style={{
            position: "absolute",
            top: 6,
            right: 6,
            width: 7,
            height: 7,
            borderRadius: 999,
            backgroundColor: props.statusColor,
          }}
        />
      </If>
    </View>
  );
}

interface SidebarDividerProps {
  readonly theme: ResolvedTheme;
  readonly mode: LayoutMode;
}

function SidebarDivider(props: SidebarDividerProps) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  if (props.mode === "compact") return null;
  const rail = props.mode === "rail";
  return (
    <View
      style={{
        height: 1,
        width: rail ? 28 : undefined,
        marginTop: 6,
        marginBottom: 6,
        marginLeft: rail ? 0 : 12,
        marginRight: rail ? 0 : 12,
        backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.08),
        flexShrink: 0,
      }}
    />
  );
}

interface SidebarSectionLabelProps {
  readonly theme: ResolvedTheme;
  readonly mode: LayoutMode;
  readonly label: string;
}

function SidebarSectionLabel(props: SidebarSectionLabelProps) {
  if (props.mode !== "expanded") return null;
  const t = props.theme;
  return (
    <View
      style={{
        paddingLeft: 12,
        paddingRight: 12,
        paddingTop: 6,
        paddingBottom: 4,
        flexShrink: 0,
      }}
    >
      <Text
        style={{
          color: t.tokens.ink_distant,
          fontSize: 10,
          lineHeight: 13,
          fontWeight: "600",
          letterSpacing: 0.8,
          numberOfLines: 1,
        }}
      >
        {props.label}
      </Text>
    </View>
  );
}

interface AccountNavButtonProps {
  readonly theme: ResolvedTheme;
  readonly mode: LayoutMode;
  readonly label: string;
  readonly accessibilityLabel: string;
  readonly active: boolean;
  readonly avatarUrl?: string;
  readonly statusColor: string;
  readonly badgeLabel?: string;
  readonly onPress: () => void;
}

function AccountNavButton(props: AccountNavButtonProps) {
  const t = props.theme;
  const s = buttonStates(t);
  const isDark = t.polarity === "dark";
  const clearColor = parseColorToRgba(t.tokens.foundation, 0);
  const compact = () => props.mode === "compact";
  const iconOnly = () => compact() || props.mode === "rail";
  const avatarFailedUrl = signal("");
  const avatarUrl = () => (typeof props.avatarUrl === "string" ? props.avatarUrl.trim() : "");
  const hasAvatarImage = () =>
    avatarUrl().length > 0 && isHttpUrl(avatarUrl()) && avatarFailedUrl() !== avatarUrl();
  const initials = () => initialsFor(props.label);

  return (
    <View
      testID="sidebar-foot-user"
      role="button"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{ selected: props.active }}
      desktop={{ windowDrag: false }}
      onPress={props.onPress}
      {...s}
      style={{
        position: "relative",
        width: iconOnly() ? (compact() ? 44 : 48) : undefined,
        minWidth: iconOnly() ? 44 : undefined,
        minHeight: 44,
        height: 44,
        flexDirection: "row",
        alignItems: "center",
        gap: iconOnly() ? 0 : 10,
        justifyContent: iconOnly() ? "center" : undefined,
        borderRadius: 10,
        borderWidth: props.active ? 1 : 0,
        borderColor: props.active
          ? parseColorToRgba(t.tokens.ink_active, isDark ? 0.08 : 0.06)
          : clearColor,
        paddingLeft: iconOnly() ? 0 : 9,
        paddingRight: iconOnly() ? 0 : 12,
        backgroundColor: props.active
          ? isDark
            ? "rgba(255,255,255,0.12)"
            : parseColorToRgba(t.tokens.ink_active, 0.09)
          : undefined,
      }}
    >
      <View
        style={{
          position: "relative",
          width: 28,
          height: 28,
          borderRadius: 14,
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
          overflow: "visible",
        }}
      >
        <If
          when={hasAvatarImage()}
          else={
            <View
              style={{
                width: 28,
                height: 28,
                borderRadius: 14,
                alignItems: "center",
                justifyContent: "center",
                borderWidth: 1,
                borderColor: props.active
                  ? parseColorToRgba(t.tokens.ink_active, isDark ? 0.24 : 0.18)
                  : parseColorToRgba(t.tokens.ink_active, isDark ? 0.12 : 0.09),
                backgroundColor:
                  initials().length > 0
                    ? parseColorToRgba(t.tokens.ink_active, isDark ? 0.14 : 0.09)
                    : parseColorToRgba(t.tokens.ink_active, isDark ? 0.08 : 0.06),
              }}
            >
              <If
                when={initials().length > 0}
                else={
                  <PreetIcon
                    name="user"
                    size={14}
                    strokeWidth={1.75}
                    color={props.active ? t.tokens.ink_active : t.tokens.ink_middle}
                  />
                }
              >
                <Text
                  style={{
                    color: t.tokens.ink_active,
                    fontSize: 11,
                    fontWeight: "700",
                    numberOfLines: 1,
                  }}
                >
                  {initials()}
                </Text>
              </If>
            </View>
          }
        >
          <Image
            testID="sidebar-account-avatar"
            src={avatarUrl()}
            accessibilityLabel={`${props.label} avatar`}
            onError={() => avatarFailedUrl.set(avatarUrl())}
            style={{
              width: 28,
              height: 28,
              borderRadius: 14,
              borderWidth: 1,
              borderColor: props.active ? t.tokens.accent_vivid : t.tokens.border,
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
            width: 9,
            height: 9,
            borderRadius: 999,
            borderWidth: 2,
            borderColor: t.tokens.surface,
            backgroundColor: props.statusColor,
          }}
        />
      </View>
      <If when={!iconOnly()}>
        <Text
          style={{
            flex: 1,
            color: props.active ? t.tokens.ink_active : t.tokens.ink_middle,
            fontSize: 13,
            lineHeight: 17,
            fontWeight: props.active ? "600" : "500",
            numberOfLines: 1,
            textOverflow: "ellipsis",
          }}
        >
          {props.label}
        </Text>
      </If>
      <If when={!iconOnly() && props.badgeLabel !== undefined}>
        <View
          style={{
            borderRadius: 999,
            paddingLeft: 7,
            paddingRight: 7,
            paddingTop: 2,
            paddingBottom: 2,
            borderWidth: 1,
            borderColor: parseColorToRgba(props.statusColor, isDark ? 0.38 : 0.32),
            backgroundColor: parseColorToRgba(props.statusColor, isDark ? 0.14 : 0.1),
          }}
        >
          <Text
            style={{
              fontSize: 10,
              fontWeight: "600",
              color: t.tokens.ink_near,
            }}
          >
            {props.badgeLabel}
          </Text>
        </View>
      </If>
    </View>
  );
}

export function SidebarNav(props: ExtendedSidebarNavProps) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const compact = () => props.mode === "compact";
  const rail = () => props.mode === "rail";
  const topPad = () =>
    compact() ? 0 : computeSidebarTopPadding(props.isDesktop, props.titleBarHeight);
  const accountLabel = () => {
    const value = props.accountLabel;
    return typeof value === "string" && value.trim().length > 0 ? value.trim() : "Account";
  };
  const isSignedIn = () =>
    props.accountStatus === "signed_in" ||
    (props.accountStatus === undefined && props.accountActive);
  const isExpired = () => props.accountStatus === "expired";
  const accountDotColor = () =>
    isSignedIn()
      ? t.tokens.status_ok
      : isExpired()
        ? t.tokens.status_warning
        : t.tokens.ink_distant;
  const accountBadge = () =>
    isSignedIn() ? undefined : isExpired() ? "Expired" : "Guest";

  const sidebarGlass = () => {
    const scrimColor = isDark
      ? "rgba(12,10,14,0.28)"
      : parseColorToRgba(t.tokens.foundation, 0.22);
    const hairlineBorder = isDark
      ? "rgba(255,255,255,0.08)"
      : parseColorToRgba(t.tokens.ink_active, 0.08);
    return glassProps(t, "Sidebar", 0, {
      width: compact()
        ? "100%"
        : rail()
          ? PREET_LAYOUT_METRICS.sidebarRailDp
          : PREET_LAYOUT_METRICS.sidebarExpandedDp,
      height: compact() ? 52 : undefined,
      flexShrink: 0,
      flexDirection: compact() ? "row" : "column",
      alignItems: compact() ? "center" : rail() ? "center" : undefined,
      gap: compact() ? 4 : 4,
      paddingTop: topPad(),
      paddingBottom: compact() ? 0 : 88,
      paddingLeft: compact() ? 12 : rail() ? 8 : 12,
      paddingRight: compact() ? 12 : rail() ? 8 : 12,
      borderWidth: 0,
      borderRightWidth: compact() ? 0 : 1,
      borderBottomWidth: compact() ? 1 : 0,
      borderColor: hairlineBorder,
      boxShadow: "none",
      backdropFilter: "none",
      backgroundColor: scrimColor,
    });
  };
  const homeItem = NAV_ITEMS.find((item) => item.id === "home");
  const libraryItem = NAV_ITEMS.find((item) => item.id === "library");

  return (
    <View
      testID="shell-sidebar"
      desktop={{ windowDrag: true }}
      {...sidebarGlass()}
    >
      <If when={!compact()}>
        <If
          when={!rail()}
          else={
            <View
              style={{
                width: 36,
                height: 36,
                borderRadius: 10,
                alignItems: "center",
                justifyContent: "center",
                marginBottom: 6,
                borderWidth: 1,
                borderColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.12 : 0.1),
                backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.08),
              }}
            >
              <Text style={{ color: t.tokens.ink_active, fontSize: 16, fontWeight: "700", numberOfLines: 1 }}>
                P
              </Text>
            </View>
          }
        >
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 10,
              paddingLeft: 10,
              paddingRight: 10,
              paddingBottom: 10,
            }}
          >
            <View
              style={{
                width: 26,
                height: 26,
                borderRadius: 8,
                alignItems: "center",
                justifyContent: "center",
                borderWidth: 1,
                borderColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.12 : 0.1),
                backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.08),
                flexShrink: 0,
              }}
            >
              <Text style={{ color: t.tokens.ink_active, fontSize: 13, fontWeight: "700", numberOfLines: 1 }}>
                P
              </Text>
            </View>
            <Text
              style={{
                color: t.tokens.ink_active,
                fontSize: 19,
                lineHeight: 22,
                fontWeight: "700",
                letterSpacing: -0.35,
                numberOfLines: 1,
              }}
            >
              Preet
            </Text>
          </View>
        </If>
      </If>
      <If when={compact()}>
        <Text style={{ color: t.tokens.ink_active, fontSize: 17, fontWeight: "700", numberOfLines: 1 }}>
          Preet
        </Text>
      </If>

      <If when={homeItem !== undefined}>
        <NavButton
          theme={t}
          mode={props.mode}
          icon={NAV_ICONS.home}
          label={homeItem?.label ?? "Home"}
          accessibilityLabel={homeItem?.label ?? "Home"}
          active={props.activeRoute === "home"}
          testID="sidebar-nav-home"
          onPress={() => props.onNavigate("home")}
        />
      </If>

      <If when={props.onNavigateExplore !== undefined}>
        <NavButton
          theme={t}
          mode={props.mode}
          icon="explore"
          label="Explore"
          accessibilityLabel="Explore"
          active={props.activeRoute === "explore"}
          testID="sidebar-nav-explore"
          onPress={() => props.onNavigateExplore?.()}
        />
      </If>

      <If when={props.onNavigateSearch !== undefined}>
        <NavButton
          theme={t}
          mode={props.mode}
          icon="search"
          label="Search"
          accessibilityLabel="Search"
          active={props.activeRoute === "search"}
          testID="sidebar-nav-search"
          onPress={() => props.onNavigateSearch?.()}
        />
      </If>

      <If when={props.onNavigateSubscriptions !== undefined || props.onNavigateShorts !== undefined}>
        <SidebarDivider theme={t} mode={props.mode} />
        <SidebarSectionLabel theme={t} mode={props.mode} label="YOUTUBE" />
      </If>

      <If when={props.onNavigateSubscriptions !== undefined}>
        <NavButton
          theme={t}
          mode={props.mode}
          icon="radio"
          label="Subscriptions"
          accessibilityLabel="Subscriptions"
          active={props.activeRoute === "subscriptions"}
          testID="sidebar-nav-subscriptions"
          onPress={() => props.onNavigateSubscriptions?.()}
        />
      </If>

      <If when={props.onNavigateShorts !== undefined}>
        <NavButton
          theme={t}
          mode={props.mode}
          icon="video"
          label="Shorts"
          accessibilityLabel="Shorts"
          active={props.activeRoute === "shorts"}
          testID="sidebar-nav-shorts"
          onPress={() => props.onNavigateShorts?.()}
        />
      </If>

      <SidebarDivider theme={t} mode={props.mode} />
      <SidebarSectionLabel theme={t} mode={props.mode} label="PLAYLISTS" />

      <If when={libraryItem !== undefined}>
        <NavButton
          theme={t}
          mode={props.mode}
          icon={NAV_ICONS.library}
          label={libraryItem?.label ?? "Library"}
          accessibilityLabel={libraryItem?.label ?? "Library"}
          active={props.activeRoute === "library"}
          testID="sidebar-nav-library"
          onPress={() => props.onNavigate("library")}
        />
      </If>

      <If when={props.onNavigateDownloads !== undefined}>
        <NavButton
          theme={t}
          mode={props.mode}
          icon="bookmark"
          label="Downloads"
          accessibilityLabel="Downloads"
          active={props.activeRoute === "downloads"}
          testID="sidebar-nav-downloads"
          onPress={() => props.onNavigateDownloads?.()}
        />
      </If>

      <If when={props.onNavigateHistory !== undefined}>
        <NavButton
          theme={t}
          mode={props.mode}
          icon="clock"
          label="History"
          accessibilityLabel="History"
          active={props.activeRoute === "history"}
          testID="sidebar-nav-history"
          onPress={() => props.onNavigateHistory?.()}
        />
      </If>

      <If when={props.onNavigateRooms !== undefined}>
        <NavButton
          theme={t}
          mode={props.mode}
          icon="users"
          label="Rooms"
          accessibilityLabel="Listen Together"
          active={props.activeRoute === "rooms"}
          testID="sidebar-nav-rooms"
          onPress={() => props.onNavigateRooms?.()}
        />
      </If>

      <View style={{ flex: 1 }} />

      <SidebarDivider theme={t} mode={props.mode} />

      <View style={{ flexDirection: compact() ? "row" : "column", gap: 4 }}>
        <NavButton
          theme={t}
          mode={props.mode}
          icon="settings"
          label="Settings"
          accessibilityLabel="Settings"
          active={false}
          testID="sidebar-foot-settings"
          onPress={props.onOpenSettings}
        />
        <AccountNavButton
          theme={t}
          mode={props.mode}
          label={accountLabel()}
          accessibilityLabel={`Account: ${accountLabel()}${accountBadge() ? ` (${accountBadge()})` : ""}`}
          active={props.accountActive}
          avatarUrl={props.avatarUrl}
          statusColor={accountDotColor()}
          badgeLabel={accountBadge()}
          onPress={props.onOpenAccount}
        />
      </View>
    </View>
  );
}
