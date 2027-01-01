// Preet desktop v1 — persistent search top bar.
// Uses translucent glass chrome when the active theme enables TopBar frost; matte otherwise.
import { effect, Image, platform, signal, Text, View } from "nsh";
import { Input } from "nsh/base";
import { parseColorToRgba } from "../../kawarp_shader";
import type { ResolvedTheme } from "../../themes";
import type { LayoutMode, TopBarProps } from "../v1_props";
import { PreetIcon } from "../icons/PreetIcons";
import { glassProps } from "../materials/glass_policy";
import { computeTopBarHeight } from "./shell_helpers";

function buttonStates(t: ResolvedTheme, enabled = true) {
  const isDark = t.polarity === "dark";
  return {
    hoverStyle: enabled
      ? { backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.08 : 0.06) }
      : {},
    activeStyle: enabled ? { opacity: 0.84, transform: [{ scale: 0.97 }] } : {},
    focusVisibleStyle: enabled
      ? {
          outlineWidth: 2,
          outlineColor: t.tokens.focus,
          outlineStyle: "solid" as const,
          outlineOffset: 2,
        }
      : {},
  };
}

function searchPillSurface(t: ResolvedTheme) {
  const isDark = t.polarity === "dark";
  return {
    borderWidth: 1,
    borderColor: isDark ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.08)",
    backgroundColor: isDark ? "rgba(255,255,255,0.09)" : "rgba(0,0,0,0.06)",
    backdropFilter: "none" as const,
  };
}

function insetFor(mode: LayoutMode): number {
  if (mode === "compact") return 12;
  if (mode === "rail") return 16;
  return 20;
}

export type TopBarViewProps = TopBarProps & {
  readonly avatarUrl?: string;
  readonly accountLabel?: string;
  readonly accountActive?: boolean;
  readonly accountStatus?: "guest" | "signed_in" | "expired";
  readonly onOpenAccount?: () => void;
};

const ACCOUNT_HIT_TARGET = 44;
const ACCOUNT_AVATAR_SIZE = 32;
const ACCOUNT_DOT_SIZE = 8;

function cleanLabel(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function isHttpAvatar(value: string): boolean {
  return /^https?:\/\//i.test(value);
}

function initialsForLabel(label: string): string {
  const cleaned = cleanLabel(label);
  if (cleaned.length === 0 || cleaned.toLowerCase() === "account") return "";
  const words = cleaned.split(/\s+/).filter((word) => word.length > 0);
  if (words.length === 0) return "";
  if (words.length === 1) return words[0].charAt(0).toUpperCase();
  const first = words[0].charAt(0);
  const last = words[words.length - 1].charAt(0);
  return `${first}${last}`.toUpperCase();
}

interface AccountAvatarProps {
  readonly theme: ResolvedTheme;
  readonly label: string;
  readonly active: boolean;
  readonly status?: "guest" | "signed_in" | "expired";
  readonly avatarUrl?: string;
  readonly onPress: () => void;
}

function AccountAvatar(props: AccountAvatarProps) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const avatarFailedUrl = signal("");
  const avatarUrl = () => cleanLabel(props.avatarUrl);
  const hasAvatarImage = () =>
    avatarUrl().length > 0 && isHttpAvatar(avatarUrl()) && avatarFailedUrl() !== avatarUrl();
  const initials = initialsForLabel(props.label);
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
  const label = cleanLabel(props.label) || "Account";
  return (
    <View
      testID="top-bar-account-avatar"
      role="button"
      accessibilityLabel={`Account: ${label} (${statusWord()})`}
      accessibilityState={{ selected: props.active }}
      desktop={{ windowDrag: false }}
      onPress={() => props.onPress()}
      {...buttonStates(t)}
      style={{
        width: ACCOUNT_HIT_TARGET,
        height: ACCOUNT_HIT_TARGET,
        minWidth: ACCOUNT_HIT_TARGET,
        borderRadius: 999,
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
      }}
    >
      <View
        style={{
          width: ACCOUNT_AVATAR_SIZE,
          height: ACCOUNT_AVATAR_SIZE,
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
                width: ACCOUNT_AVATAR_SIZE,
                height: ACCOUNT_AVATAR_SIZE,
                borderRadius: ACCOUNT_AVATAR_SIZE / 2,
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
                    size={15}
                    strokeWidth={1.75}
                    color={props.active ? t.tokens.accent_vivid : t.tokens.ink_middle}
                  />
                }
              >
                <Text
                  style={{
                    color: t.tokens.accent_vivid,
                    fontSize: 12,
                    lineHeight: 15,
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
              width: ACCOUNT_AVATAR_SIZE,
              height: ACCOUNT_AVATAR_SIZE,
              borderRadius: ACCOUNT_AVATAR_SIZE / 2,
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
            borderColor: t.tokens.foundation,
            backgroundColor: statusColor(),
          }}
        />
      </View>
    </View>
  );
}

interface NavArrowProps {
  readonly theme: ResolvedTheme;
  readonly label: string;
  readonly icon: "arrow_left" | "arrow_right";
  readonly enabled: boolean;
  readonly testID: string;
  readonly onPress: () => void;
}

function NavArrow(props: NavArrowProps) {
  const t = props.theme;
  const enabled = () => props.enabled === true;
  return (
    <View
      testID={props.testID}
      role="button"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: !enabled() }}
      desktop={{ windowDrag: false }}
      onPress={() => {
        if (enabled()) props.onPress();
      }}
      {...buttonStates(t, enabled())}
      style={{
        width: 44,
        height: 44,
        minWidth: 44,
        minHeight: 44,
        borderRadius: 999,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <View
        style={{
          width: 32,
          height: 32,
          borderRadius: 999,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <PreetIcon
          name={props.icon}
          size={16}
          strokeWidth={1.9}
          color={
            enabled()
              ? t.polarity === "dark"
                ? "rgba(255,255,255,0.9)"
                : t.tokens.ink_near
              : t.polarity === "dark"
                ? "rgba(255,255,255,0.34)"
                : parseColorToRgba(t.tokens.ink_middle, 0.38)
          }
        />
      </View>
    </View>
  );
}

export function TopBar(props: TopBarViewProps) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const paletteHint = platform.os === "macos" ? "⌘K" : "Ctrl+K";
  const searchFocused = signal(false);
  const hasQuery = () => typeof props.query === "string" && props.query.trim().length > 0;
  const isCompact = () => props.mode === "compact";
  const paletteAvailable = () => typeof props.onOpenPalette === "function";
  const miniPlayerAvailable = () => typeof props.onToggleMiniPlayer === "function";
  const accountAvailable = () =>
    typeof props.onOpenAccount === "function" || cleanLabel(props.avatarUrl).length > 0;
  let inputRef: { focus(): void } | null = null;
  let lastFocusTick: number | null = null;

  effect(() => {
    const tick = props.focusSearchTick();
    if (lastFocusTick !== null && tick !== lastFocusTick) inputRef?.focus();
    lastFocusTick = tick;
  });

  const submit = (text?: string) => {
    const value = typeof text === "string" ? text : props.query;
    if (typeof value === "string" && value.trim().length > 0) props.onSearchSubmit(value);
  };

  const isDesktopPlatform =
    platform.os === "macos" || platform.os === "windows" || platform.os === "linux";
  const pillSurface = searchPillSurface(t);
  const topBarGlass = glassProps(t, "TopBar", 0, {
    height: computeTopBarHeight(isDesktopPlatform, props.height),
    flexShrink: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: isCompact() ? 6 : 10,
    paddingLeft: platform.os === "macos" ? Math.max(insetFor(props.mode), 78) : insetFor(props.mode),
    paddingRight: insetFor(props.mode),
    borderWidth: 0,
    borderBottomWidth: 0,
    boxShadow: "none",
    backdropFilter: "none",
    backgroundColor: "transparent",
  });

  return (
    <View
      testID="shell-top-bar"
      role="toolbar"
      accessibilityLabel="Top bar"
      desktop={{ windowDrag: true }}
      {...topBarGlass}
    >
      <View
        role="group"
        accessibilityLabel="History navigation"
        style={{ flexDirection: "row", alignItems: "center", gap: 0 }}
        desktop={{ windowDrag: false }}
      >
        <NavArrow
          theme={t}
          label="Back"
          icon="arrow_left"
          enabled={props.canBack}
          testID="top-bar-back"
          onPress={props.onBack}
        />
        <NavArrow
          theme={t}
          label="Forward"
          icon="arrow_right"
          enabled={props.canForward}
          testID="top-bar-forward"
          onPress={props.onForward}
        />
      </View>

      <View
        style={{
          flex: 1,
          minWidth: 0,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: isCompact() ? 0 : 8,
        }}
        desktop={{ windowDrag: true }}
      >
      <View
        role="search"
        accessibilityLabel="Search music"
        desktop={{ windowDrag: false }}
        onPress={() => inputRef?.focus()}
        style={{
          flex: 1,
          minWidth: 0,
          maxWidth: 580,
          minHeight: 44,
          justifyContent: "center",
        }}
      >
        <View
          style={{
            height: 36,
            flexDirection: "row",
            alignItems: "center",
            gap: 9,
            borderRadius: 999,
            ...pillSurface,
            borderColor: searchFocused()
              ? isDark
                ? "rgba(255,255,255,0.2)"
                : "rgba(0,0,0,0.18)"
              : pillSurface.borderColor,
            backgroundColor: searchFocused()
              ? isDark
                ? "rgba(255,255,255,0.13)"
                : "rgba(0,0,0,0.09)"
              : pillSurface.backgroundColor,
            paddingLeft: 14,
            paddingRight: 8,
          }}
        >
        <PreetIcon
          name="search"
          size={14}
          color={
            isDark
              ? searchFocused()
                ? "rgba(255,255,255,0.92)"
                : "rgba(255,255,255,0.56)"
              : searchFocused()
                ? t.tokens.ink_active
                : t.tokens.ink_middle
          }
        />
        <Input
          testID="top-bar-search-input"
          ref={(node) => {
            inputRef = node;
          }}
          value={props.query}
          placeholder="Search songs, albums, artists, podcasts"
          accessibilityLabel={`Search music (${platform.os === "macos" ? "⌘F or /" : "Ctrl+F or /"})`}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          submitBehavior="submit"
          onFocus={() => searchFocused.set(true)}
          onBlur={() => searchFocused.set(false)}
          onChange={(event) => props.onQueryChange(event.value)}
          onSubmit={(event) => submit(event.text)}
          style={{
            flex: 1,
            minWidth: 0,
            height: 34,
            fontSize: 13,
            color: isDark ? "rgba(255,255,255,0.92)" : t.tokens.ink_active,
            placeholderColor: isDark ? "rgba(255,255,255,0.52)" : t.tokens.ink_middle,
          }}
        />
        <If when={hasQuery()}>
          <View
            testID="top-bar-search-clear"
            role="button"
            accessibilityLabel="Clear search"
            desktop={{ windowDrag: false }}
            onPress={() => {
              props.onClearSearch();
              inputRef?.focus();
            }}
            {...buttonStates(t)}
            style={{
              width: 44,
              height: 44,
              marginRight: -8,
              borderRadius: 999,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <View
              style={{
                width: 24,
                height: 24,
                borderRadius: 999,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.14 : 0.1),
              }}
            >
              <PreetIcon name="close" size={12} color={t.tokens.ink_middle} />
            </View>
          </View>
        </If>
        <If when={!hasQuery() && !searchFocused() && paletteAvailable() && !isCompact()}>
          <View
            testID="top-bar-search-palette-hint"
            role="button"
            accessibilityLabel={`Open command palette (${paletteHint})`}
            desktop={{ windowDrag: false }}
            onPress={() => props.onOpenPalette?.()}
            {...buttonStates(t)}
            style={{
              minWidth: 44,
              height: 44,
              marginTop: -3,
              marginBottom: -3,
              marginRight: -8,
              borderRadius: 999,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <View
              style={{
                height: 22,
                borderRadius: 999,
                borderWidth: 1,
                borderColor: isDark
                  ? "rgba(255,255,255,0.06)"
                  : parseColorToRgba(t.tokens.ink_active, 0.08),
                backgroundColor: isDark
                  ? "rgba(255,255,255,0.07)"
                  : parseColorToRgba(t.tokens.ink_active, 0.06),
                paddingLeft: 8,
                paddingRight: 8,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text
                style={{
                  fontSize: 10,
                  fontWeight: "600",
                  letterSpacing: 0.25,
                  color: isDark ? "rgba(255,255,255,0.58)" : t.tokens.ink_middle,
                }}
              >
                {paletteHint}
              </Text>
            </View>
          </View>
        </If>
        </View>
      </View>

      <If when={!isCompact() && hasQuery()}>
        <View
          testID="top-bar-search-submit"
          role="button"
          accessibilityLabel={
            hasQuery() ? `Search for ${props.query.trim()}` : "Search (type a query first)"
          }
          accessibilityState={{ disabled: !hasQuery() }}
          desktop={{ windowDrag: false }}
          onPress={() => submit()}
          {...buttonStates(t, hasQuery())}
          style={{
            minWidth: 44,
            minHeight: 44,
            borderRadius: 999,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
            <View
              style={{
                height: 32,
                borderRadius: 999,
                alignItems: "center",
                justifyContent: "center",
                paddingLeft: 12,
                paddingRight: 12,
                backgroundColor: isDark ? "rgba(255,255,255,0.92)" : t.tokens.ink_active,
                borderWidth: 0,
              }}
            >
              <Text
                style={{
                  fontSize: 12,
                  fontWeight: "600",
                  color: isDark ? "rgba(16,18,20,0.96)" : t.tokens.foundation,
                }}
              >
                Search
              </Text>
            </View>
        </View>
      </If>
      </View>

      <View
        role="group"
        accessibilityLabel="Window actions"
        desktop={{ windowDrag: false }}
        style={{ flexDirection: "row", alignItems: "center", gap: 0, flexShrink: 0 }}
      >
        <If when={paletteAvailable()}>
          <View
            testID="top-bar-palette-trigger"
            role="button"
            accessibilityLabel={`Open command palette (${paletteHint})`}
            desktop={{ windowDrag: false }}
            onPress={() => props.onOpenPalette?.()}
            {...buttonStates(t)}
            style={{
              width: 44,
              height: 44,
              minWidth: 44,
              minHeight: 44,
              borderRadius: 999,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <View
              style={{
                width: 32,
                height: 32,
                alignItems: "center",
                justifyContent: "center",
                borderRadius: 999,
              }}
            >
              <PreetIcon
                name="command"
                size={15}
                color={isDark ? "rgba(255,255,255,0.68)" : t.tokens.ink_middle}
              />
            </View>
          </View>
        </If>

        <If when={miniPlayerAvailable()}>
          <View
            testID="top-bar-mini-player"
            role="button"
            accessibilityLabel={props.miniPlayerOpen ? "Close mini player" : "Open mini player"}
            accessibilityState={{ selected: props.miniPlayerOpen === true }}
            desktop={{ windowDrag: false }}
            onPress={() => props.onToggleMiniPlayer?.()}
            {...buttonStates(t)}
            style={{
              width: 44,
              height: 44,
              minWidth: 44,
              minHeight: 44,
              borderRadius: 999,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <View
              style={{
                width: 32,
                height: 32,
                borderRadius: 999,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: props.miniPlayerOpen
                  ? parseColorToRgba(t.tokens.ink_active, isDark ? 0.14 : 0.1)
                  : undefined,
              }}
            >
              <PreetIcon
                name="now_playing"
                size={15}
                color={
                  props.miniPlayerOpen
                    ? isDark
                      ? "rgba(255,255,255,0.95)"
                      : t.tokens.ink_active
                    : isDark
                      ? "rgba(255,255,255,0.68)"
                      : t.tokens.ink_middle
                }
              />
            </View>
          </View>
        </If>

        <If when={accountAvailable()}>
          <AccountAvatar
            theme={t}
            label={props.accountLabel ?? ""}
            active={props.accountActive === true}
            status={props.accountStatus}
            avatarUrl={props.avatarUrl}
            onPress={() => props.onOpenAccount?.()}
          />
        </If>
      </View>
    </View>
  );
}
