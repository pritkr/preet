// Preet desktop v1 TrackCard — Aeri-grade artwork tile: crisp solid matte surface, no glass, blur or backdrop.
import { Image, Text, View, signal, type KeyEvent } from "nsh";
import { parseColorToRgba } from "../../kawarp_shader";
import type { TrackCardProps as TrackCardContract } from "../v1_props";
import { PreetIcon } from "../icons/PreetIcons";
import { BrowseIcon } from "./BrowsePrimitives";
import { cleanText } from "./browse_helpers";

export interface TrackCardProps extends TrackCardContract {
  readonly size?: number;
  readonly circular?: boolean;
  readonly isActive?: boolean;
  readonly onMorePress?: () => void;
  readonly onPlayPress?: () => void;
  readonly onPlayNext?: () => void;
  readonly reducedMotion?: boolean;
}

const MIN_TOUCH_TARGET = 44;

function hitSlopFor(size: number): number {
  return Math.max(0, Math.ceil((MIN_TOUCH_TARGET - size) / 2));
}

const HIT_SLOP_PLAY = hitSlopFor(44);
const HIT_SLOP_MORE = hitSlopFor(26);

function cardTitle(title: string): string {
  return cleanText(title) || "Untitled";
}

function onActivateKey(event: KeyEvent | undefined, action: () => void): void {
  const modifiers = event?.modifiers;
  if (modifiers?.control || modifiers?.alt || modifiers?.platform) return;
  const key = typeof event?.key === "string" ? event.key : "";
  if (key === "Enter" || key === " " || key === "Spacebar") {
    action();
  }
}

export function TrackCard(props: TrackCardProps) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const queuedNext = signal(false);
  let queuedTimer: ReturnType<typeof setTimeout> | null = null;
  const triggerPlayNext = () => {
    if (typeof props.onPlayNext !== "function") return;
    props.onPlayNext();
    queuedNext.set(true);
    if (queuedTimer !== null) clearTimeout(queuedTimer);
    queuedTimer = setTimeout(() => {
      queuedNext.set(false);
      queuedTimer = null;
    }, 1200);
  };
  const artSize =
    typeof props.size === "number" && Number.isFinite(props.size) && props.size > 0
      ? Math.min(480, Math.max(64, Math.floor(props.size)))
      : 164;
  const circular = props.circular === true;
  const isActive = props.isActive === true;
  const artRadius = circular ? artSize / 2 : 12;
  const title = () => cardTitle(props.title);
  const subtitle = () => cleanText(props.subtitle);
  const describedTitle = () => (subtitle() ? `${title()}, ${subtitle()}` : title());
  const artwork = () => cleanText(props.artworkUrl);
  const hasMore = () => typeof props.onMorePress === "function";
  const hasPlay = () => typeof props.onPlayPress === "function";
  const hasPlayNext = () => typeof props.onPlayNext === "function";
  const baseTestID = cleanText(props.testID) || "track-card";
  const artBorder = isActive
    ? t.tokens.accent_vivid
    : parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.08);
  const hoverBorder = parseColorToRgba(t.tokens.ink_active, isDark ? 0.14 : 0.1);
  const clearBg = "transparent";
  const activeBg = isActive
    ? parseColorToRgba(t.tokens.ink_active, isDark ? 0.12 : 0.08)
    : clearBg;
  const reduced = props.reducedMotion === true;
  const press985 = reduced ? { opacity: 0.86 } : { opacity: 0.86, transform: [{ scale: 0.985 }] };
  const press98 = reduced ? { opacity: 0.86 } : { opacity: 0.86, transform: [{ scale: 0.98 }] };
  const press94 = reduced ? { opacity: 0.86 } : { opacity: 0.86, transform: [{ scale: 0.94 }] };
  const cardHover = reduced
    ? {
        backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.08),
        borderColor: hoverBorder,
      }
    : {
        backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.08),
        borderColor: hoverBorder,
        transform: [{ translateY: -2 }],
      };
  const playHover = reduced
    ? { opacity: 0.94 }
    : { opacity: 0.96, transform: [{ scale: 1.06 }] };
  const ghostHover = {
    backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.12 : 0.08),
  };
  const focusOutline = {
    outlineWidth: 2,
    outlineColor: t.tokens.focus,
    outlineStyle: "solid" as const,
    outlineOffset: 2,
  };

  return (
    <View
      testID={`${baseTestID}-container`}
      hoverStyle={cardHover}
      activeStyle={press985}
      style={{
        width: artSize + 14,
        gap: 10,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: isActive ? t.tokens.accent_vivid : "transparent",
        backgroundColor: activeBg,
        padding: 6,
      }}
    >
      <View style={{ position: "relative", width: artSize, height: artSize }}>
        <View
          role="button"
          testID={baseTestID}
          accessibilityLabel={
            isActive ? `${describedTitle()}, currently playing` : describedTitle()
          }
          accessibilityState={{ selected: isActive }}
          onPress={() => props.onPress()}
          onKeyDown={(event) => onActivateKey(event, () => props.onPress())}
          activeStyle={press98}
          focusVisibleStyle={focusOutline}
          style={{ width: artSize, height: artSize, borderRadius: artRadius }}
        >
          <If
            when={Boolean(artwork())}
            else={
              <View
                style={{
                  width: artSize,
                  height: artSize,
                  borderRadius: artRadius,
                  borderWidth: isActive ? 2 : 1,
                  borderColor: artBorder,
                  backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.08 : 0.05),
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <PreetIcon
                  name="now_playing"
                  size={Math.max(22, Math.round(artSize * 0.18))}
                  color={isActive ? t.tokens.accent_vivid : t.tokens.ink_distant}
                />
              </View>
            }
          >
            <Image
              src={artwork()}
              accessibilityLabel={title()}
              style={{
                width: artSize,
                height: artSize,
                borderRadius: artRadius,
                borderWidth: isActive ? 2 : 1,
                borderColor: artBorder,
                objectFit: "cover",
                backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.06 : 0.04),
              }}
            />
          </If>
        </View>
        <If when={isActive}>
          <View
            testID={`${baseTestID}-active-badge`}
            accessibilityLabel="Currently playing"
            style={{
              position: "absolute",
              left: 8,
              top: 8,
              flexDirection: "row",
              alignItems: "center",
              gap: 4,
              borderRadius: 999,
              borderWidth: 1,
              borderColor: parseColorToRgba(t.tokens.foundation, 0.2),
              backgroundColor: t.tokens.accent_vivid,
              paddingLeft: 8,
              paddingRight: 9,
              paddingTop: 4,
              paddingBottom: 4,
              pointerEvents: "none",
            }}
          >
            <PreetIcon name="now_playing" size={11} color={t.tokens.on_accent} />
            <Text
              style={{
                fontSize: 10,
                lineHeight: 12,
                fontWeight: "700",
                letterSpacing: 0.4,
                color: t.tokens.on_accent,
                numberOfLines: 1,
              }}
            >
              Playing
            </Text>
          </View>
        </If>
        <If when={hasPlay()}>
          <View
            role="button"
            testID={`${baseTestID}-play`}
            accessibilityLabel={`Play ${describedTitle()}`}
            onPress={() => props.onPlayPress?.()}
            onKeyDown={(event) => onActivateKey(event, () => props.onPlayPress?.())}
            hitSlop={HIT_SLOP_PLAY}
            hoverStyle={playHover}
            activeStyle={press94}
            focusVisibleStyle={focusOutline}
            style={{
              position: "absolute",
              right: 8,
              bottom: 8,
              width: 44,
              height: 44,
              borderRadius: 22,
              borderWidth: 1,
              borderColor: parseColorToRgba(t.tokens.foundation, 0.24),
              backgroundColor: isActive ? t.tokens.accent_vivid : t.tokens.ink_active,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <BrowseIcon
              name="play"
              size={18}
              color={isActive ? t.tokens.on_accent : t.tokens.foundation}
            />
          </View>
        </If>
      </View>
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 4 }}>
        <View
          role="button"
          testID={`${baseTestID}-open`}
          accessibilityLabel={`Open ${describedTitle()}`}
          onPress={() => props.onPress()}
          onKeyDown={(event) => onActivateKey(event, () => props.onPress())}
          activeStyle={{ opacity: 0.88 }}
          focusVisibleStyle={focusOutline}
          style={{ flex: 1, minWidth: 0, minHeight: 44, gap: 3, borderRadius: 8 }}
        >
          <Text
            style={{
              fontSize: 14,
              lineHeight: 19,
              fontWeight: "600",
              letterSpacing: -0.1,
              color: isActive ? t.tokens.accent_vivid : t.tokens.ink_active,
              numberOfLines: 2,
              textOverflow: "ellipsis",
            }}
          >
            {title()}
          </Text>
          <If when={subtitle().length > 0}>
            <Text
              style={{
                fontSize: 12,
                lineHeight: 16,
                color: t.tokens.ink_middle,
                fontVariant: ["tabular-nums"],
                numberOfLines: 1,
                textOverflow: "ellipsis",
              }}
            >
              {subtitle()}
            </Text>
          </If>
        </View>
        <If when={hasPlayNext() || hasMore()}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 0 }}>
            <If when={hasPlayNext()}>
              <View
                role="button"
                testID={`${baseTestID}-play-next`}
                accessibilityLabel={
                  queuedNext()
                    ? `Queued ${describedTitle()} next`
                    : `Play ${describedTitle()} next`
                }
                accessibilityState={{ selected: queuedNext() }}
                onPress={triggerPlayNext}
                onKeyDown={(event) => onActivateKey(event, triggerPlayNext)}
                hoverStyle={ghostHover}
                activeStyle={press94}
                focusVisibleStyle={focusOutline}
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: 22,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: queuedNext()
                    ? parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.18 : 0.12)
                    : clearBg,
                }}
              >
                <BrowseIcon
                  name={queuedNext() ? "check" : "queue"}
                  size={16}
                  color={queuedNext() ? t.tokens.accent_vivid : t.tokens.ink_distant}
                />
              </View>
            </If>
            <If when={hasMore()}>
              <View
                role="button"
                testID={`${baseTestID}-more`}
                accessibilityLabel={`More options for ${describedTitle()}`}
                onPress={() => props.onMorePress?.()}
                onKeyDown={(event) => onActivateKey(event, () => props.onMorePress?.())}
                hitSlop={HIT_SLOP_MORE}
                hoverStyle={ghostHover}
                activeStyle={press94}
                focusVisibleStyle={focusOutline}
                style={{
                  width: 26,
                  height: 26,
                  borderRadius: 13,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: clearBg,
                }}
              >
                <BrowseIcon name="more_vertical" size={16} color={t.tokens.ink_distant} />
              </View>
            </If>
          </View>
        </If>
      </View>
    </View>
  );
}
