// Preet desktop v1 Shorts — opt-in vertical Shorts feed with J/K navigation.
// Zero raw hex literals; semantic tokens only. Zero blur inside cards or rails.

import { Image, Scroll, Text, View, signal, type KeyEvent } from "nsh";
import { parseColorToRgba } from "../../kawarp_shader";
import type { ResolvedTheme } from "../../themes";
import { PreetIcon } from "../icons/PreetIcons";
import type { PreetIconName } from "../icons/PreetIcons";
import type { LayoutMode } from "../v1_props";
import { formatViewCount } from "../video/video_model";
import {
  parseShortsResponse,
  type DiscoveryItem,
} from "../../api/discovery";
import { browseBottomClearance, browseInset } from "./browse_helpers";
import {
  clampShortsIndex,
  formatShortsCounter,
  isShortsItem,
  resolveShortsKeyAction,
  stepShortsIndex,
  type ShortsItem,
  type ShortsKeyAction,
  type ShortsKeyInput,
} from "./shorts_helpers";

export { clampShortsIndex, formatShortsCounter, resolveShortsKeyAction, stepShortsIndex };
export type { ShortsItem, ShortsKeyAction, ShortsKeyInput };

/** Maps an InnerTube Shorts discovery response into renderable ShortsItems. */
export function shortsItemsFromDiscovery(items: readonly DiscoveryItem[]): ShortsItem[] {
  if (!Array.isArray(items)) return [];
  const out: ShortsItem[] = [];
  for (const item of items) {
    if (!item || typeof item.videoId !== "string" || item.videoId.trim().length === 0) continue;
    const isLive = item.kind === "live" || item.live?.isLive === true;
    const entry: ShortsItem = {
      videoId: item.videoId,
      title: typeof item.title === "string" ? item.title : "",
      channel: item.channelName,
      artworkUrl: item.thumbnailUrl,
      viewCountText: item.live?.viewerCountText ?? item.viewCountText,
      isLive,
    };
    if (isShortsItem(entry)) out.push(entry);
  }
  return out;
}

/** Parses a raw InnerTube Shorts payload via api/discovery.ts into ShortsItems. */
export function shortsItemsFromPayload(payload: unknown): ShortsItem[] {
  return shortsItemsFromDiscovery(parseShortsResponse(payload));
}

export interface ShortsViewProps {
  readonly theme: ResolvedTheme;
  readonly mode: LayoutMode;
  readonly items: readonly ShortsItem[];
  readonly loading?: boolean;
  readonly error?: string | null;
  readonly enabled?: boolean;
  readonly onToggleEnabled?: (enabled: boolean) => void;
  readonly onRetry?: () => void;
  readonly activeIndex?: number;
  readonly onIndexChange?: (index: number) => void;
  readonly likedIds?: readonly string[];
  readonly onToggleLike?: (item: ShortsItem) => void;
  readonly onOpen?: (item: ShortsItem) => void;
  readonly onShare?: (item: ShortsItem) => void;
  readonly onAddToQueue?: (item: ShortsItem) => void;
  readonly onPlayPause?: () => void;
  readonly onToggleMute?: () => void;
  readonly isPlaying?: boolean;
  readonly muted?: boolean;
  readonly testID?: string;
}

function focusRing(t: ResolvedTheme) {
  return {
    outlineWidth: 2,
    outlineColor: t.tokens.focus,
    outlineStyle: "solid" as const,
    outlineOffset: 2,
  };
}

function clean(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function onActivateKey(event: KeyEvent | undefined, action: () => void): void {
  const modifiers = event?.modifiers;
  if (modifiers?.control || modifiers?.alt || modifiers?.platform) return;
  const key = typeof event?.key === "string" ? event.key : "";
  if (key === "Enter" || key === " " || key === "Spacebar") action();
}

function safeItems(raw: unknown): ShortsItem[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(isShortsItem);
}

function shortTitle(item: ShortsItem): string {
  return clean(item?.title) || "Untitled Short";
}

function shortChannel(item: ShortsItem): string {
  return clean(item?.channel) || clean(item?.artist) || "Unknown channel";
}

function shortViews(item: ShortsItem): string {
  const text = clean(item?.viewCountText);
  if (text) return text;
  const count = item?.viewCount;
  if (typeof count === "number" && Number.isFinite(count) && count > 0) {
    return formatViewCount(count);
  }
  return "";
}

interface RailButtonProps {
  readonly theme: ResolvedTheme;
  readonly icon: PreetIconName;
  readonly label: string;
  readonly onPress: () => void;
  readonly iconColor: string;
  readonly filled?: boolean;
  readonly accessibilityState?: {
    readonly selected?: boolean;
    readonly pressed?: boolean;
  };
  readonly testID?: string;
}

function RailButton(props: RailButtonProps) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  return (
    <View
      role="button"
      testID={props.testID}
      accessibilityLabel={props.label}
      accessibilityState={props.accessibilityState}
      onPress={() => props.onPress()}
      onKeyDown={(event) => onActivateKey(event, props.onPress)}
      hoverStyle={{
        backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.22 : 0.14),
        borderColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.34 : 0.26),
      }}
      activeStyle={{ opacity: 0.84, transform: [{ scale: 0.96 }] }}
      focusVisibleStyle={focusRing(t)}
      style={{
        minWidth: 44,
        minHeight: 44,
        width: 48,
        height: 48,
        borderRadius: 24,
        alignItems: "center",
        justifyContent: "center",
        borderWidth: 1,
        borderColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.18 : 0.14),
        backgroundColor: parseColorToRgba(t.tokens.foundation, isDark ? 0.42 : 0.62),
      }}
    >
      <PreetIcon
        name={props.icon}
        size={20}
        color={props.iconColor}
        filled={props.filled === true}
      />
    </View>
  );
}

interface NavButtonProps {
  readonly theme: ResolvedTheme;
  readonly direction: "prev" | "next";
  readonly disabled: boolean;
  readonly onPress: () => void;
}

function NavButton(props: NavButtonProps) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const isPrev = props.direction === "prev";
  const keyHint = isPrev ? "K" : "J";
  const label = isPrev ? "Previous short (K or Arrow Up)" : "Next short (J or Arrow Down)";
  return (
    <View
      role="button"
      testID={`shorts-nav-${props.direction}`}
      accessibilityLabel={label}
      accessibilityState={{ disabled: props.disabled }}
      disabled={props.disabled}
      onPress={() => {
        if (!props.disabled) props.onPress();
      }}
      onKeyDown={(event) => {
        if (!props.disabled) onActivateKey(event, props.onPress);
      }}
      hoverStyle={{
        backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.18 : 0.12),
        borderColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.26 : 0.2),
      }}
      activeStyle={{ opacity: 0.84 }}
      focusVisibleStyle={focusRing(t)}
      style={{
        minWidth: 44,
        minHeight: 44,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 6,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.14 : 0.1),
        backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.06),
        paddingLeft: 12,
        paddingRight: 12,
        paddingTop: 8,
        paddingBottom: 8,
        opacity: props.disabled ? 0.45 : 1,
      }}
    >
      <PreetIcon
        name={isPrev ? "chevron_up" : "chevron_down"}
        size={15}
        color={t.tokens.ink_near}
      />
      <Text
        style={{
          fontSize: 12,
          fontWeight: "600",
          color: t.tokens.ink_near,
          numberOfLines: 1,
        }}
      >
        {isPrev ? "Prev" : "Next"}
      </Text>
      <View
        accessible={false}
        style={{
          minWidth: 20,
          height: 20,
          paddingLeft: 5,
          paddingRight: 5,
          borderRadius: 5,
          borderWidth: 1,
          borderColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.16 : 0.14),
          backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.08),
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Text
          style={{
            fontSize: 11,
            lineHeight: 14,
            fontWeight: "700",
            color: t.tokens.ink_middle,
          }}
        >
          {keyHint}
        </Text>
      </View>
    </View>
  );
}

interface TogglePillProps {
  readonly theme: ResolvedTheme;
  readonly label: string;
  readonly icon: PreetIconName;
  readonly pressed: boolean;
  readonly onPress: () => void;
  readonly testID?: string;
}

function TogglePill(props: TogglePillProps) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const borderColor = props.pressed
    ? parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.56 : 0.46)
    : parseColorToRgba(t.tokens.ink_active, isDark ? 0.14 : 0.1);
  const bgColor = props.pressed
    ? parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.16 : 0.1)
    : parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.06);
  const dotColor = props.pressed ? t.tokens.accent_vivid : t.tokens.ink_distant;
  return (
    <View
      role="button"
      testID={props.testID}
      accessibilityLabel={props.label}
      accessibilityState={{ pressed: props.pressed }}
      onPress={() => props.onPress()}
      onKeyDown={(event) => onActivateKey(event, props.onPress)}
      hoverStyle={{
        backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.18 : 0.12),
        borderColor: props.pressed
          ? parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.66 : 0.54)
          : parseColorToRgba(t.tokens.ink_active, isDark ? 0.24 : 0.18),
      }}
      activeStyle={{ opacity: 0.84 }}
      focusVisibleStyle={focusRing(t)}
      style={{
        minWidth: 44,
        minHeight: 44,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 8,
        borderRadius: 999,
        borderWidth: 1,
        borderColor,
        backgroundColor: bgColor,
        paddingLeft: 14,
        paddingRight: 14,
        paddingTop: 8,
        paddingBottom: 8,
      }}
    >
      <View
        accessible={false}
        style={{
          width: 7,
          height: 7,
          borderRadius: 999,
          backgroundColor: dotColor,
        }}
      />
      <PreetIcon name={props.icon} size={14} color={t.tokens.ink_near} />
      <Text
        style={{
          fontSize: 12,
          fontWeight: "600",
          color: t.tokens.ink_near,
          numberOfLines: 1,
        }}
      >
        {props.label}
      </Text>
    </View>
  );
}

interface MessagePanelProps {
  readonly theme: ResolvedTheme;
  readonly testID: string;
  readonly icon: PreetIconName;
  readonly tone?: "accent" | "danger";
  readonly badgeText?: string;
  readonly title: string;
  readonly message: string;
  readonly actionLabel?: string;
  readonly onAction?: () => void;
}

function MessagePanel(props: MessagePanelProps) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const isDanger = props.tone === "danger";
  const toneColor = isDanger ? t.tokens.destructive : t.tokens.accent_vivid;
  const badgeBg = parseColorToRgba(toneColor, isDark ? 0.2 : 0.14);
  const panelBorder = isDanger
    ? parseColorToRgba(t.tokens.destructive, isDark ? 0.36 : 0.28)
    : parseColorToRgba(t.tokens.ink_active, isDark ? 0.12 : 0.08);
  const badgeText = clean(props.badgeText);
  const actionLabel = clean(props.actionLabel);
  return (
    <View
      testID={props.testID}
      role={isDanger ? "alert" : "status"}
      accessibilityLiveRegion="polite"
      style={{
        width: "100%",
        maxWidth: 520,
        alignSelf: "center",
        alignItems: "center",
        justifyContent: "center",
        gap: 8,
        paddingTop: 32,
        paddingBottom: 32,
        paddingLeft: 20,
        paddingRight: 20,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: panelBorder,
        backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.08 : 0.05),
      }}
    >
      <View
        accessible={false}
        style={{
          width: 44,
          height: 44,
          borderRadius: 22,
          alignItems: "center",
          justifyContent: "center",
          marginBottom: 4,
          backgroundColor: badgeBg,
        }}
      >
        <PreetIcon name={props.icon} size={20} color={toneColor} />
      </View>
      <If when={badgeText.length > 0}>
        <View
          style={{
            minHeight: 22,
            paddingLeft: 10,
            paddingRight: 10,
            borderRadius: 999,
            borderWidth: 1,
            borderColor: panelBorder,
            backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.08 : 0.05),
            alignItems: "center",
            justifyContent: "center",
            marginBottom: 2,
          }}
        >
          <Text
            style={{
              fontSize: 11,
              lineHeight: 14,
              fontWeight: "700",
              letterSpacing: 0.4,
              color: toneColor,
              numberOfLines: 1,
            }}
          >
            {badgeText}
          </Text>
        </View>
      </If>
      <Text
        style={{
          fontSize: 16,
          lineHeight: 22,
          fontWeight: "700",
          letterSpacing: -0.15,
          color: t.tokens.ink_active,
          textAlign: "center",
        }}
      >
        {props.title}
      </Text>
      <Text
        style={{
          fontSize: 13,
          lineHeight: 19,
          color: t.tokens.ink_middle,
          textAlign: "center",
          maxWidth: 420,
        }}
      >
        {props.message}
      </Text>
      <If when={actionLabel.length > 0}>
        <View
          role="button"
          testID={`${props.testID}-action`}
          accessibilityLabel={actionLabel}
          onPress={() => props.onAction?.()}
          onKeyDown={(event) => onActivateKey(event, () => props.onAction?.())}
          hoverStyle={{ opacity: 0.92 }}
          activeStyle={{ opacity: 0.82 }}
          focusVisibleStyle={focusRing(t)}
          style={{
            minWidth: 44,
            minHeight: 44,
            marginTop: 6,
            alignItems: "center",
            justifyContent: "center",
            borderRadius: 999,
            backgroundColor: t.tokens.accent_vivid,
            paddingLeft: 18,
            paddingRight: 18,
            paddingTop: 10,
            paddingBottom: 10,
          }}
        >
          <Text style={{ fontSize: 12, fontWeight: "700", color: t.tokens.on_accent }}>
            {actionLabel}
          </Text>
        </View>
      </If>
    </View>
  );
}

function ShortsLoading(props: { readonly theme: ResolvedTheme }) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const block = parseColorToRgba(t.tokens.ink_active, isDark ? 0.08 : 0.05);
  const bar = parseColorToRgba(t.tokens.ink_active, isDark ? 0.14 : 0.1);
  const border = parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.08);
  return (
    <View
      role="status"
      testID="shorts-loading"
      accessibilityLabel="Loading Shorts"
      style={{
        width: "100%",
        maxWidth: 380,
        alignSelf: "center",
        gap: 12,
      }}
    >
      <View
        style={{
          width: "100%",
          aspectRatio: 9 / 16,
          borderRadius: 18,
          borderWidth: 1,
          borderColor: border,
          backgroundColor: block,
          position: "relative",
          overflow: "hidden",
        }}
      >
        <View
          style={{
            position: "absolute",
            left: 16,
            right: 76,
            bottom: 18,
            gap: 8,
          }}
        >
          <View style={{ width: "78%", height: 16, borderRadius: 4, backgroundColor: bar }} />
          <View style={{ width: "48%", height: 12, borderRadius: 4, backgroundColor: bar }} />
          <View style={{ width: "58%", height: 11, borderRadius: 4, backgroundColor: bar }} />
        </View>
        <View
          style={{
            position: "absolute",
            right: 12,
            bottom: 16,
            gap: 10,
          }}
        >
          <View style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: bar }} />
          <View style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: bar }} />
        </View>
      </View>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
        }}
      >
        <View style={{ width: 88, height: 44, borderRadius: 999, backgroundColor: block }} />
        <View style={{ width: 52, height: 12, borderRadius: 4, backgroundColor: bar }} />
        <View style={{ width: 88, height: 44, borderRadius: 999, backgroundColor: block }} />
      </View>
    </View>
  );
}

function shortAudioAttribution(item: ShortsItem): string {
  const artist = clean(item?.artist);
  const channel = shortChannel(item);
  if (artist.length > 0 && artist !== channel) {
    return `${artist} · Original audio`;
  }
  if (channel !== "Unknown channel") {
    return `Original audio · ${channel}`;
  }
  return "Original audio";
}

interface ShortCardProps {
  readonly theme: ResolvedTheme;
  readonly item: ShortsItem;
  readonly liked: boolean;
  readonly position: number;
  readonly total: number;
  readonly canPrev: boolean;
  readonly canNext: boolean;
  readonly onPrev: () => void;
  readonly onNext: () => void;
  readonly onToggleLike?: (item: ShortsItem) => void;
  readonly onOpen?: (item: ShortsItem) => void;
  readonly onShare?: (item: ShortsItem) => void;
  readonly onAddToQueue?: (item: ShortsItem) => void;
}

function ShortCard(props: ShortCardProps) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const item = props.item;
  const title = shortTitle(item);
  const channel = shortChannel(item);
  const audioAttribution = shortAudioAttribution(item);
  const views = shortViews(item);
  const artwork = clean(item?.artworkUrl);
  const isLive = item?.isLive === true;
  const progressRatio =
    props.total > 0 ? Math.min(1, Math.max(0, props.position / props.total)) : 0;
  return (
    <View
      testID="shorts-card"
      style={{
        width: "100%",
        maxWidth: 380,
        alignSelf: "center",
        gap: 12,
      }}
    >
      <View
        testID="shorts-stage"
        style={{
          width: "100%",
          aspectRatio: 9 / 16,
          borderRadius: 18,
          overflow: "hidden",
          borderWidth: 1,
          borderColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.14 : 0.12),
          backgroundColor: parseColorToRgba(t.tokens.foundation, isDark ? 0.48 : 0.65),
          position: "relative",
        }}
      >
        <If when={artwork.length > 0}>
          <Image
            src={artwork}
            accessibilityLabel={`${title} artwork`}
            style={{
              position: "absolute",
              top: 0,
              right: 0,
              bottom: 0,
              left: 0,
              width: "100%",
              height: "100%",
              objectFit: "cover",
            }}
          />
        </If>
        <If when={artwork.length === 0}>
          <View
            accessible={false}
            style={{
              position: "absolute",
              top: 0,
              right: 0,
              bottom: 0,
              left: 0,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.07 : 0.05),
            }}
          >
            <PreetIcon name="video" size={42} color={t.tokens.ink_distant} />
          </View>
        </If>
        <View
          accessible={false}
          style={{
            position: "absolute",
            top: 0,
            right: 0,
            bottom: 0,
            left: 0,
            pointerEvents: "none",
            backgroundColor: parseColorToRgba(t.tokens.foundation, isDark ? 0.16 : 0.1),
          }}
        />
        <If when={isLive}>
          <View
            testID="shorts-live-badge"
            accessibilityLabel={views.length > 0 ? `${title} is live, ${views}` : `${title} is live`}
            style={{
              position: "absolute",
              top: 12,
              left: 12,
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              borderRadius: 999,
              paddingLeft: 10,
              paddingRight: 10,
              paddingTop: 5,
              paddingBottom: 5,
              backgroundColor: parseColorToRgba(t.tokens.destructive, isDark ? 0.92 : 0.95),
            }}
          >
            <View
              accessible={false}
              style={{
                width: 6,
                height: 6,
                borderRadius: 3,
                backgroundColor: t.tokens.on_accent,
              }}
            />
            <Text
              style={{
                fontSize: 11,
                fontWeight: "700",
                letterSpacing: 0.8,
                color: t.tokens.on_accent,
              }}
            >
              {views.length > 0 ? `LIVE · ${views}` : "LIVE"}
            </Text>
          </View>
        </If>
        <If when={props.total > 1}>
          <View
            testID="shorts-vertical-nav"
            accessibilityLabel={`Position ${props.position} of ${props.total}`}
            style={{
              position: "absolute",
              top: 12,
              right: 12,
              alignItems: "center",
              gap: 6,
              paddingTop: 8,
              paddingBottom: 8,
              paddingLeft: 6,
              paddingRight: 6,
              borderRadius: 999,
              borderWidth: 1,
              borderColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.16 : 0.14),
              backgroundColor: parseColorToRgba(t.tokens.foundation, isDark ? 0.42 : 0.62),
            }}
          >
            <Text
              style={{
                fontSize: 10,
                lineHeight: 12,
                fontWeight: "700",
                color: props.canPrev ? t.tokens.ink_near : t.tokens.ink_distant,
              }}
            >
              K
            </Text>
            <View
              accessible={false}
              style={{
                width: 4,
                height: 52,
                borderRadius: 999,
                overflow: "hidden",
                backgroundColor: parseColorToRgba(t.tokens.ink_distant, isDark ? 0.28 : 0.22),
              }}
            >
              <View
                style={{
                  width: 4,
                  height: Math.max(8, Math.round(52 * progressRatio)),
                  borderRadius: 999,
                  backgroundColor: t.tokens.accent_vivid,
                }}
              />
            </View>
            <Text
              style={{
                fontSize: 10,
                lineHeight: 12,
                fontWeight: "700",
                color: props.canNext ? t.tokens.ink_near : t.tokens.ink_distant,
              }}
            >
              J
            </Text>
          </View>
        </If>
        <View
          testID="shorts-meta"
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            bottom: 0,
            paddingLeft: 16,
            paddingRight: 76,
            paddingTop: 14,
            paddingBottom: 16,
            gap: 6,
            borderTopWidth: 1,
            borderTopColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.12 : 0.1),
            backgroundColor: parseColorToRgba(t.tokens.foundation, isDark ? 0.66 : 0.78),
          }}
        >
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
              minWidth: 0,
            }}
          >
            <View
              accessible={false}
              style={{
                width: 24,
                height: 24,
                borderRadius: 999,
                borderWidth: 1,
                borderColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.18 : 0.14),
                backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.14 : 0.1),
                alignItems: "center",
                justifyContent: "center",
                flexShrink: 0,
              }}
            >
              <PreetIcon name="user" size={12} color={t.tokens.ink_near} />
            </View>
            <Text
              testID="shorts-channel"
              style={{
                flex: 1,
                minWidth: 0,
                fontSize: 13,
                lineHeight: 18,
                fontWeight: "600",
                color: t.tokens.ink_near,
                numberOfLines: 1,
                textOverflow: "ellipsis",
              }}
            >
              {channel}
            </Text>
          </View>
          <Text
            testID="shorts-title"
            style={{
              fontSize: 17,
              lineHeight: 22,
              fontWeight: "700",
              color: t.tokens.ink_active,
              numberOfLines: 2,
              textOverflow: "ellipsis",
            }}
          >
            {title}
          </Text>
          <View
            testID="shorts-audio-attribution"
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              minWidth: 0,
            }}
          >
            <PreetIcon name="music" size={12} color={t.tokens.accent_vivid} />
            <Text
              style={{
                flex: 1,
                minWidth: 0,
                fontSize: 12,
                lineHeight: 16,
                fontWeight: "500",
                color: t.tokens.ink_middle,
                numberOfLines: 1,
                textOverflow: "ellipsis",
              }}
            >
              {audioAttribution}
            </Text>
          </View>
          <If when={views.length > 0}>
            <Text
              testID="shorts-views"
              style={{
                fontSize: 12,
                lineHeight: 16,
                color: t.tokens.ink_distant,
                fontVariant: ["tabular-nums"],
                numberOfLines: 1,
                textOverflow: "ellipsis",
              }}
            >
              {views}
            </Text>
          </If>
        </View>
        <View
          testID="shorts-action-rail"
          style={{
            position: "absolute",
            right: 12,
            bottom: 16,
            flexDirection: "column",
            alignItems: "center",
            gap: 10,
          }}
        >
          <RailButton
            theme={t}
            testID="shorts-like"
            icon="heart"
            filled={props.liked}
            iconColor={props.liked ? t.tokens.accent_vivid : t.tokens.ink_active}
            label={props.liked ? `Unlike ${title}` : `Like ${title}`}
            accessibilityState={{ selected: props.liked, pressed: props.liked }}
            onPress={() => props.onToggleLike?.(item)}
          />
          <RailButton
            theme={t}
            testID="shorts-open-video"
            icon="video"
            iconColor={t.tokens.ink_active}
            label={`Open ${title} as full video`}
            onPress={() => props.onOpen?.(item)}
          />
          <If when={typeof props.onShare === "function"}>
            <RailButton
              theme={t}
              testID="shorts-share"
              icon="share"
              iconColor={t.tokens.ink_active}
              label={`Share ${title}`}
              onPress={() => props.onShare?.(item)}
            />
          </If>
          <If when={typeof props.onAddToQueue === "function"}>
            <RailButton
              theme={t}
              testID="shorts-queue"
              icon="queue"
              iconColor={t.tokens.ink_active}
              label={`Add ${title} to queue`}
              onPress={() => props.onAddToQueue?.(item)}
            />
          </If>
        </View>
      </View>
      <View
        testID="shorts-nav-row"
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
        }}
      >
        <NavButton theme={t} direction="prev" disabled={!props.canPrev} onPress={props.onPrev} />
        <Text
          testID="shorts-counter"
          accessibilityLabel={`Short ${props.position} of ${props.total}`}
          style={{
            flex: 1,
            textAlign: "center",
            fontSize: 12,
            fontWeight: "600",
            fontVariant: ["tabular-nums"],
            color: t.tokens.ink_middle,
          }}
        >
          {formatShortsCounter(props.position - 1, props.total)}
        </Text>
        <NavButton theme={t} direction="next" disabled={!props.canNext} onPress={props.onNext} />
      </View>
      <View
        testID="shorts-jk-indicator"
        accessibilityLabel="Keyboard shortcuts: J next, K previous, Space play or pause, M mute, Enter open"
        style={{
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "center",
          gap: 8,
          paddingTop: 2,
        }}
      >
        <Text style={{ fontSize: 11, lineHeight: 15, fontWeight: "500", color: t.tokens.ink_distant }}>
          J next · K prev · Space play/pause · M mute · Enter open
        </Text>
      </View>
    </View>
  );
}

export function ShortsView(props: ShortsViewProps) {
  const t = props.theme;
  const outline = focusRing(t);
  const list = (): ShortsItem[] => safeItems(props.items);
  const count = (): number => list().length;
  const enabled = (): boolean => props.enabled !== false;
  const index = signal(clampShortsIndex(props.activeIndex ?? 0, count()));
  const currentIndex = (): number => clampShortsIndex(index(), count());
  const currentItem = (): ShortsItem | null => {
    const items = list();
    if (items.length === 0) return null;
    return items[currentIndex()] ?? null;
  };
  const errorText = (): string => clean(props.error);
  const showError = (): boolean => errorText().length > 0;
  const isLoading = (): boolean =>
    props.loading === true && count() === 0 && errorText().length === 0;
  const isEmpty = (): boolean =>
    props.loading !== true && count() === 0 && errorText().length === 0;
  const canPrev = (): boolean => currentIndex() > 0;
  const canNext = (): boolean => currentIndex() < count() - 1;

  const goTo = (next: number) => {
    const target = clampShortsIndex(next, count());
    if (target === currentIndex()) return;
    index.set(target);
    props.onIndexChange?.(target);
  };

  const likedFor = (item: ShortsItem): boolean => {
    const ids = props.likedIds;
    if (Array.isArray(ids)) return ids.includes(item.videoId);
    return item.liked === true;
  };

  const handleKeyDown = (event: KeyEvent) => {
    if (!enabled()) return;
    const modifiers = event?.modifiers;
    const action = resolveShortsKeyAction({
      key: typeof event?.key === "string" ? event.key : "",
      meta: modifiers?.platform === true,
      ctrl: modifiers?.control === true,
      alt: modifiers?.alt === true,
      shift: modifiers?.shift === true,
      isTextInputFocused: false,
    });
    if (action === null) return;
    if (action === "next") {
      goTo(stepShortsIndex(currentIndex(), 1, count()));
    } else if (action === "prev") {
      goTo(stepShortsIndex(currentIndex(), -1, count()));
    } else if (action === "open") {
      const item = currentItem();
      if (item) props.onOpen?.(item);
    } else if (action === "toggle_play") {
      props.onPlayPause?.();
    } else if (action === "toggle_mute") {
      props.onToggleMute?.();
    }
  };

  return (
    <Scroll
      testID={props.testID ?? "shorts-view"}
      style={{ flex: 1, backgroundColor: "transparent" }}
    >
      <View
        testID="shorts-view-content"
        focusable
        role="region"
        accessibilityLabel="Shorts"
        onKeyDown={handleKeyDown}
        focusVisibleStyle={outline}
        style={{
          flex: 1,
          alignItems: "center",
          paddingLeft: browseInset(props.mode),
          paddingRight: browseInset(props.mode),
          paddingTop: 16,
          paddingBottom: browseBottomClearance(props.mode),
          gap: 16,
        }}
      >
        <View
          testID="shorts-header"
          style={{
            width: "100%",
            maxWidth: 760,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
          }}
        >
          <View
            style={{
              flex: 1,
              minWidth: 0,
              flexDirection: "row",
              alignItems: "baseline",
              gap: 10,
            }}
          >
            <Text
              style={{
                fontSize: 26,
                lineHeight: 32,
                fontWeight: "700",
                letterSpacing: -0.4,
                color: t.tokens.ink_active,
                numberOfLines: 1,
              }}
            >
              Shorts
            </Text>
            <If when={enabled() && count() > 0}>
              <Text
                testID="shorts-header-counter"
                accessibilityLabel={`Short ${currentIndex() + 1} of ${count()}`}
                style={{
                  fontSize: 12,
                  fontWeight: "600",
                  color: t.tokens.ink_middle,
                }}
              >
                {formatShortsCounter(currentIndex(), count())}
              </Text>
            </If>
          </View>
          <If when={enabled() && typeof props.onToggleEnabled === "function"}>
            <TogglePill
              theme={t}
              testID="shorts-hide-toggle"
              label="Hide Shorts"
              icon="video"
              pressed={true}
              onPress={() => props.onToggleEnabled?.(false)}
            />
          </If>
        </View>

        <If when={!enabled()}>
          <MessagePanel
            theme={t}
            testID="shorts-opt-in"
            icon="video"
            badgeText="OPT-IN · OFF"
            title="Shorts are off"
            message="Shorts are opt-in to keep your main feed focused on full-length music and videos. Turn them on to browse the vertical feed."
            actionLabel="Enable Shorts"
            onAction={() => props.onToggleEnabled?.(true)}
          />
        </If>

        <If when={enabled() && showError()}>
          <MessagePanel
            theme={t}
            testID="shorts-error-state"
            icon="alert_circle"
            tone="danger"
            badgeText="FEED ERROR"
            title="Couldn't load Shorts."
            message={errorText()}
            actionLabel="Retry"
            onAction={() => props.onRetry?.()}
          />
        </If>

        <If when={enabled() && !showError() && isLoading()}>
          <ShortsLoading theme={t} />
        </If>

        <If when={enabled() && !showError() && isEmpty()}>
          <MessagePanel
            theme={t}
            testID="shorts-empty-state"
            icon="video"
            title="No Shorts right now"
            message="Check back later for fresh Shorts, or refresh to try again."
            actionLabel={typeof props.onRetry === "function" ? "Refresh" : undefined}
            onAction={() => props.onRetry?.()}
          />
        </If>

        <If
          when={enabled() && !showError() && !isLoading() && !isEmpty() && currentItem() !== null}
        >
          <ShortCard
            theme={t}
            item={currentItem() as ShortsItem}
            liked={likedFor(currentItem() as ShortsItem)}
            position={currentIndex() + 1}
            total={count()}
            canPrev={canPrev()}
            canNext={canNext()}
            onPrev={() => goTo(stepShortsIndex(currentIndex(), -1, count()))}
            onNext={() => goTo(stepShortsIndex(currentIndex(), 1, count()))}
            onToggleLike={props.onToggleLike}
            onOpen={props.onOpen}
            onShare={props.onShare}
            onAddToQueue={props.onAddToQueue}
          />
        </If>
      </View>
    </Scroll>
  );
}
