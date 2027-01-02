// Preet desktop v1 browse primitives — Aeri-grade solid surfaces, semantic tokens only, zero blur in rows.
import { Canvas, Image, Path2D, Scroll, Text, View, signal } from "nsh";
import { Input } from "nsh/base";
import type { JSX } from "nsh/jsx-runtime";
import { parseColorToRgba } from "../../kawarp_shader";
import type { Track } from "../../model/player_model";
import type { ResolvedTheme } from "../../themes";
import { formatTimeMs } from "../materials/glass_policy";

// ---- Icons ----

export type BrowseIconName =
  | "heart"
  | "heart_filled"
  | "more_vertical"
  | "shuffle"
  | "radio"
  | "select"
  | "sort"
  | "download"
  | "chevron_left"
  | "chevron_right"
  | "bookmark"
  | "bookmark_filled"
  | "back"
  | "play"
  | "plus"
  | "check"
  | "queue"
  | "search"
  | "close";

export interface BrowseIconProps {
  readonly name: BrowseIconName;
  readonly size?: number;
  readonly color: string;
  readonly strokeWidth?: number;
  readonly style?: Record<string, unknown>;
}

type BrowseCanvasContext = Parameters<NonNullable<Parameters<typeof Canvas>[0]["draw"]>>[0];

function drawBrowseIcon(cx: BrowseCanvasContext, name: BrowseIconName, color: string, strokeWidth: number): void {
  cx.fillStyle = color;
  cx.strokeStyle = color;
  cx.lineWidth = strokeWidth;
  cx.lineCap = "round";
  cx.lineJoin = "round";

  switch (name) {
    case "heart":
    case "heart_filled": {
      const heart = new Path2D(
        "M 12 20.4 C 12 20.4 3.6 15.3 3.6 9.2 C 3.6 6.2 5.9 4.1 8.3 4.1 C 9.9 4.1 11.3 5.0 12 6.5 C 12.7 5.0 14.1 4.1 15.7 4.1 C 18.1 4.1 20.4 6.2 20.4 9.2 C 20.4 15.3 12 20.4 12 20.4 Z",
      );
      if (name === "heart_filled") {
        cx.fill(heart);
      } else {
        cx.stroke(heart);
      }
      return;
    }
    case "more_vertical": {
      for (const y of [5.2, 12, 18.8]) {
        const dot = new Path2D();
        dot.arc(12, y, 1.7, 0, Math.PI * 2);
        cx.fill(dot);
      }
      return;
    }
    case "shuffle": {
      const p = new Path2D(
        "M 18 4 L 21 7 L 18 10 " +
          "M 18 14 L 21 17 L 18 20 " +
          "M 3 7 L 7 7 C 9.5 7 11 9.5 12 12 C 13 14.5 14.5 17 17 17 L 21 17 " +
          "M 3 17 L 7 17 C 8.7 17 10 15.6 10.9 14 " +
          "M 13.1 10 C 14 8.4 15.3 7 17 7 L 21 7",
      );
      cx.stroke(p);
      return;
    }
    case "radio": {
      const dot = new Path2D();
      dot.arc(12, 12, 2.1, 0, Math.PI * 2);
      cx.fill(dot);
      cx.stroke(
        new Path2D(
          "M 8.1 8.1 A 5.5 5.5 0 0 0 8.1 15.9 " +
            "M 15.9 8.1 A 5.5 5.5 0 0 1 15.9 15.9 " +
            "M 4.8 4.8 A 10.2 10.2 0 0 0 4.8 19.2 " +
            "M 19.2 4.8 A 10.2 10.2 0 0 1 19.2 19.2",
        ),
      );
      return;
    }
    case "select": {
      const p = new Path2D(
        "M 4 7 L 6.8 9.8 L 11.2 5.2 " +
          "M 13.8 7.4 L 20 7.4 " +
          "M 4 15.4 L 6.8 18.2 L 11.2 13.6 " +
          "M 13.8 15.8 L 20 15.8",
      );
      cx.stroke(p);
      return;
    }
    case "sort": {
      cx.stroke(new Path2D("M 4 6.5 L 20 6.5 M 7.5 12 L 16.5 12 M 10.5 17.5 L 13.5 17.5"));
      return;
    }
    case "download": {
      cx.stroke(new Path2D("M 12 3.8 L 12 14.8 M 7.6 10.4 L 12 14.8 L 16.4 10.4 M 4.5 19.5 L 19.5 19.5"));
      return;
    }
    case "chevron_left": {
      cx.stroke(new Path2D("M 14.6 5.4 L 8 12 L 14.6 18.6"));
      return;
    }
    case "chevron_right": {
      cx.stroke(new Path2D("M 9.4 5.4 L 16 12 L 9.4 18.6"));
      return;
    }
    case "bookmark":
    case "bookmark_filled": {
      const p = new Path2D("M 6.2 4 L 17.8 4 L 17.8 20 L 12 16.2 L 6.2 20 Z");
      if (name === "bookmark_filled") {
        cx.fill(p);
      } else {
        cx.stroke(p);
      }
      return;
    }
    case "back": {
      cx.stroke(new Path2D("M 19.5 12 L 5 12 M 11 5.8 L 4.8 12 L 11 18.2"));
      return;
    }
    case "play": {
      const p = new Path2D(
        "M 8.7 6.2 Q 8.7 4.7 10.0 5.5 L 19.6 11.2 Q 20.9 12 19.6 12.8 L 10.0 18.5 Q 8.7 19.3 8.7 17.8 Z",
      );
      cx.fill(p);
      return;
    }
    case "plus": {
      cx.stroke(new Path2D("M 12 5 L 12 19 M 5 12 L 19 12"));
      return;
    }
    case "check": {
      cx.stroke(new Path2D("M 4.5 12.5 L 9.5 17.5 L 19.5 6.8"));
      return;
    }
    case "queue": {
      cx.stroke(new Path2D("M 4 6.5 L 20 6.5 M 4 12 L 20 12 M 4 17.5 L 12.5 17.5"));
      const tri = new Path2D("M 16.2 15.1 L 20.6 17.5 L 16.2 19.9 Z");
      cx.fill(tri);
      return;
    }
    case "search": {
      const lens = new Path2D();
      lens.arc(10.8, 10.8, 6.8, 0, Math.PI * 2);
      cx.stroke(lens);
      cx.stroke(new Path2D("M 20.5 20.5 L 15.7 15.7"));
      return;
    }
    case "close": {
      cx.stroke(new Path2D("M 6 6 L 18 18 M 18 6 L 6 18"));
      return;
    }
  }
}

export function BrowseIcon(props: BrowseIconProps) {
  const s = props.size ?? 18;
  const strokeWidth = props.strokeWidth ?? 1.75;
  return (
    <Canvas
      style={{
        width: s,
        height: s,
        ...props.style,
        pointerEvents: "none",
      }}
      draw={(cx, size) => {
        if (size.width <= 0 || size.height <= 0) return;
        cx.save();
        cx.scale(size.width / 24, size.height / 24);
        drawBrowseIcon(cx, props.name, props.color, strokeWidth);
        cx.restore();
      }}
    />
  );
}

// ---- Shared a11y + tactile helpers ----

const MIN_TOUCH_TARGET = 44;

function hitSlopFor(size: number): number {
  return Math.max(0, Math.ceil((MIN_TOUCH_TARGET - size) / 2));
}

function focusRing(t: ResolvedTheme) {
  return {
    outlineWidth: 2,
    outlineColor: t.tokens.focus,
    outlineStyle: "solid" as const,
    outlineOffset: 2,
  };
}

// ---- Styles ----

export function createBrowseStyles(t: ResolvedTheme, allowAmbient: boolean) {
  const isDark = t.polarity === "dark";
  return {
    isDark,
    surfaceBg: parseColorToRgba(t.tokens.surface, allowAmbient ? 0.08 : 0.94),
    elevatedBg: parseColorToRgba(
      t.tokens.ink_active,
      allowAmbient ? (isDark ? 0.06 : 0.04) : isDark ? 0.08 : 0.05,
    ),
    cardBorder: "transparent",
    cardHoverBorder: parseColorToRgba(t.tokens.ink_active, isDark ? 0.12 : 0.08),
    pillBorder: "transparent",
    artBorder: "transparent",
    rowBg: "transparent",
    rowHoverBg: parseColorToRgba(t.tokens.ink_active, isDark ? 0.09 : 0.06),
    rowCurrentBg: parseColorToRgba(t.tokens.ink_active, isDark ? 0.13 : 0.09),
    chipBg: parseColorToRgba(t.tokens.ink_active, isDark ? 0.10 : 0.06),
    pillBg: parseColorToRgba(t.tokens.ink_active, isDark ? 0.10 : 0.06),
    ghostHoverStyle: { backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.08) },
    interactiveStates: {
      hoverStyle: { backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.08) },
      activeStyle: { opacity: 0.86 },
      focusVisibleStyle: focusRing(t),
    },
    accentButtonStates: {
      hoverStyle: { opacity: 0.92 },
      activeStyle: { opacity: 0.82 },
      focusVisibleStyle: focusRing(t),
    },
    dangerButtonStates: {
      hoverStyle: { backgroundColor: parseColorToRgba(t.tokens.destructive, isDark ? 0.22 : 0.14) },
      activeStyle: { opacity: 0.84 },
      focusVisibleStyle: focusRing(t),
    },
  };
}

// ---- Small shared icon button ----

interface GhostIconButtonProps {
  readonly theme: ResolvedTheme;
  readonly icon: BrowseIconName;
  readonly label: string;
  readonly onPress: () => void;
  readonly testID?: string;
  readonly size?: number;
  readonly iconSize?: number;
  readonly iconColor?: string;
  readonly accessibilityState?: { readonly selected?: boolean; readonly disabled?: boolean };
}

function GhostIconButton(props: GhostIconButtonProps) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const size = props.size ?? 28;
  return (
    <View
      role="button"
      testID={props.testID}
      accessibilityLabel={props.label}
      accessibilityState={props.accessibilityState}
      onPress={() => props.onPress()}
      hitSlop={hitSlopFor(size)}
      hoverStyle={{ backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.08) }}
      activeStyle={{ opacity: 0.82, transform: [{ scale: 0.94 }] }}
      focusVisibleStyle={focusRing(t)}
      style={{
        width: size,
        height: size,
        borderRadius: 999,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: "transparent",
      }}
    >
      <BrowseIcon name={props.icon} size={props.iconSize ?? 16} color={props.iconColor ?? t.tokens.ink_middle} />
    </View>
  );
}

// ---- SectionHeader ----

export interface SectionHeaderProps {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;
  readonly title: string;
  readonly eyebrow?: string;
  readonly subtitle?: string;
  readonly showAllLabel?: string;
  readonly onShowAll?: () => void;
  readonly onPrev?: () => void;
  readonly onNext?: () => void;
  readonly onMore?: () => void;
  readonly inlineAction?: JSX.Element;
  readonly testID?: string;
}

export function SectionHeader(props: SectionHeaderProps) {
  const t = props.theme;
  const s = createBrowseStyles(t, props.allowAmbient);
  return (
    <View
      testID={props.testID}
      style={{
        flexDirection: "row",
        alignItems: "flex-end",
        justifyContent: "space-between",
        gap: 12,
        paddingBottom: 2,
      }}
    >
      <View style={{ flex: 1, gap: 3, minWidth: 0 }}>
        <If when={Boolean(props.eyebrow)}>
          <Text
            style={{
              fontSize: 10,
              fontWeight: "700",
              letterSpacing: 1.15,
              color: t.tokens.ink_distant,
              numberOfLines: 1,
              textOverflow: "ellipsis",
            }}
          >
            {props.eyebrow}
          </Text>
        </If>
        <Text
          style={{
            fontSize: 24,
            lineHeight: 30,
            fontWeight: "700",
            letterSpacing: -0.4,
            color: t.tokens.ink_active,
            numberOfLines: 1,
            textOverflow: "ellipsis",
          }}
        >
          {props.title}
        </Text>
        <If when={Boolean(props.subtitle)}>
          <Text
            style={{
              fontSize: 13,
              lineHeight: 18,
              color: t.tokens.ink_middle,
              numberOfLines: 1,
              textOverflow: "ellipsis",
            }}
          >
            {props.subtitle}
          </Text>
        </If>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        {props.inlineAction}
        <If when={Boolean(props.showAllLabel) && typeof props.onShowAll === "function"}>
          <View
            role="button"
            accessibilityLabel={props.showAllLabel ?? "Show all"}
            onPress={() => props.onShowAll?.()}
            hitSlop={hitSlopFor(34)}
            hoverStyle={{
              backgroundColor: parseColorToRgba(t.tokens.ink_active, s.isDark ? 0.16 : 0.10),
            }}
            activeStyle={{ opacity: 0.84, transform: [{ scale: 0.97 }] }}
            focusVisibleStyle={focusRing(t)}
            style={{
              borderRadius: 999,
              borderWidth: 0,
              borderColor: "transparent",
              backgroundColor: s.pillBg,
              paddingLeft: 14,
              paddingRight: 14,
              paddingTop: 7,
              paddingBottom: 7,
            }}
          >
            <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_active, fontVariant: ["tabular-nums"], numberOfLines: 1 }}>
              {props.showAllLabel ?? "Show all"}
            </Text>
          </View>
        </If>
        <If when={typeof props.onPrev === "function"}>
          <GhostIconButton theme={t} icon="chevron_left" label="Scroll back" onPress={() => props.onPrev?.()} />
        </If>
        <If when={typeof props.onNext === "function"}>
          <GhostIconButton theme={t} icon="chevron_right" label="Scroll forward" onPress={() => props.onNext?.()} />
        </If>
        <If when={typeof props.onMore === "function"}>
          <GhostIconButton theme={t} icon="more_vertical" label="More options" onPress={() => props.onMore?.()} />
        </If>
      </View>
    </View>
  );
}

// ---- MoodChipRow ----

export interface MoodChipRowProps {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;
  readonly moods: readonly string[];
  readonly activeMood: string | null;
  readonly onSelectMood: (mood: string) => void;
  readonly testID?: string;
}

export function MoodChipRow(props: MoodChipRowProps) {
  const t = props.theme;
  const s = createBrowseStyles(t, props.allowAmbient);
  const moods = () => (Array.isArray(props.moods) ? props.moods : []);
  return (
    <Scroll
      horizontal
      scrollbar={false}
      testID={props.testID ?? "mood-chip-row"}
      style={{ flexGrow: 0, flexShrink: 0, width: "100%", minWidth: 0, overflow: "hidden" }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingTop: 2, paddingBottom: 2 }}>
        <Each of={moods()} key={(mood) => mood}>
          {(mood) => (
            <View
              role="button"
              testID={`mood-chip-${mood()}`}
              accessibilityLabel={`Filter by ${mood()}`}
              accessibilityState={{ selected: props.activeMood === mood() }}
              onPress={() => props.onSelectMood(mood())}
              hitSlop={hitSlopFor(34)}
              hoverStyle={{
                backgroundColor:
                  props.activeMood === mood()
                    ? t.tokens.ink_active
                    : parseColorToRgba(t.tokens.ink_active, s.isDark ? 0.16 : 0.10),
              }}
              activeStyle={{ opacity: 0.84, transform: [{ scale: 0.97 }] }}
              focusVisibleStyle={focusRing(t)}
              style={{
                borderRadius: 10,
                borderWidth: 0,
                borderColor: "transparent",
                paddingLeft: 14,
                paddingRight: 14,
                paddingTop: 8,
                paddingBottom: 8,
                backgroundColor: props.activeMood === mood() ? t.tokens.ink_active : s.chipBg,
              }}
            >
              <Text
                style={{
                  fontSize: 13,
                  fontWeight: props.activeMood === mood() ? "700" : "600",
                  color: props.activeMood === mood() ? t.tokens.foundation : t.tokens.ink_active,
                  numberOfLines: 1,
                }}
              >
                {mood()}
              </Text>
            </View>
          )}
        </Each>
      </View>
    </Scroll>
  );
}

// ---- HorizontalShelf ----

export interface HorizontalShelfProps {
  readonly children?: JSX.Element;
  readonly gap?: number;
  readonly testID?: string;
  readonly index?: number;
  readonly reducedMotion?: boolean;
}

export function HorizontalShelf(props: HorizontalShelfProps) {
  const gap =
    typeof props.gap === "number" && Number.isFinite(props.gap) ? props.gap : 16;
  const reduced = props.reducedMotion === true;
  const delayMs = Math.min(Math.max(0, props.index ?? 0) * 36, 144);
  const revealed = signal(reduced || typeof requestAnimationFrame !== "function");
  if (!revealed()) {
    requestAnimationFrame(() => revealed.set(true));
  }
  return (
    <View
      style={{
        flexGrow: 0,
        flexShrink: 0,
        width: "100%",
        minWidth: 0,
        opacity: revealed() ? 1 : 0,
        transform: revealed() ? "translateY(0px)" : "translateY(12px)",
        ...(reduced
          ? {}
          : {
              transitionProperty: "opacity, transform",
              transitionDuration: 260,
              transitionDelay: delayMs,
              transitionTimingFunction: "cubic-bezier(0.22, 1, 0.36, 1)",
            }),
      }}
    >
      <Scroll
        horizontal
        scrollbar={false}
        testID={props.testID ?? "horizontal-shelf"}
        style={{ flexGrow: 0, flexShrink: 0, width: "100%", minWidth: 0, overflow: "hidden" }}
      >
        <View style={{ flexDirection: "row", alignItems: "flex-start", gap, paddingTop: 2, paddingBottom: 2 }}>
          {props.children}
        </View>
      </Scroll>
    </View>
  );
}

// ---- Track field helpers ----

function trackTitle(tr: Track): string {
  return typeof tr.title === "string" && tr.title.trim() ? tr.title.trim() : "Untitled track";
}

function trackArtist(tr: Track): string {
  return typeof tr.artist === "string" && tr.artist.trim() ? tr.artist.trim() : "Unknown artist";
}

function trackAlbum(tr: Track): string {
  return typeof tr.album === "string" ? tr.album.trim() : "";
}

function trackArtwork(tr: Track): string {
  return typeof tr.artworkUrl === "string" ? tr.artworkUrl.trim() : "";
}

function trackDurationMs(tr: Track): number {
  return typeof tr.durationSec === "number" && Number.isFinite(tr.durationSec) && tr.durationSec > 0
    ? tr.durationSec * 1000
    : 0;
}

function chunkColumns<T>(items: readonly T[], perColumn: number): T[][] {
  const list = Array.isArray(items) ? items : [];
  const columns: T[][] = [];
  for (let i = 0; i < list.length; i += perColumn) {
    columns.push(list.slice(i, i + perColumn));
  }
  return columns;
}

// ---- QuickPicksGrid ----

export interface QuickPicksGridProps {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;
  readonly tracks: readonly Track[];
  readonly likedIds: readonly string[];
  readonly activeTrackId?: string | null;
  readonly onPlay: (track: Track) => void;
  readonly onQueueNext?: (track: Track) => void;
  readonly onAddToQueue?: (track: Track) => void;
  readonly onToggleLike?: (track: Track) => void;
  readonly testID?: string;
}

export function QuickPicksGrid(props: QuickPicksGridProps) {
  const t = props.theme;
  const s = createBrowseStyles(t, props.allowAmbient);
  const reduced = t.reducedMotion === true;
  const revealed = signal(reduced || typeof requestAnimationFrame !== "function");
  if (!revealed()) {
    requestAnimationFrame(() => revealed.set(true));
  }
  const columns = () => chunkColumns(props.tracks, 3);
  const liked = (tr: Track) => Array.isArray(props.likedIds) && props.likedIds.includes(tr.videoId);
  const canQueue = () =>
    typeof props.onQueueNext === "function" || typeof props.onAddToQueue === "function";
  return (
    <Scroll
      horizontal
      scrollbar={false}
      testID={props.testID ?? "quick-picks-grid"}
      style={{ flexGrow: 0, flexShrink: 0, width: "100%", minWidth: 0, overflow: "hidden" }}
    >
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 24, paddingTop: 2, paddingBottom: 2, paddingRight: 8 }}>
        <Each of={columns()} key="index">
          {(column, colIdx) => {
            const delayMs = Math.min((colIdx() ?? 0) * 22, 132);
            const animateCol = !reduced && (colIdx() ?? 0) < 12;
            return (
              <View
                style={{
                  width: 320,
                  flexShrink: 0,
                  gap: 4,
                  opacity: animateCol ? (revealed() ? 1 : 0) : 1,
                  transform: animateCol ? (revealed() ? "translateY(0px)" : "translateY(8px)") : "translateY(0px)",
                  ...(animateCol
                    ? {
                        transitionProperty: "opacity, transform",
                        transitionDuration: 220,
                        transitionDelay: delayMs,
                        transitionTimingFunction: "cubic-bezier(0.22, 1, 0.36, 1)",
                      }
                    : {}),
                }}
              >
                <Each of={column()} key="index">
                {(track) => (
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 2,
                      borderRadius: 10,
                      borderLeftWidth: props.activeTrackId === track().videoId ? 3 : 0,
                      borderLeftColor:
                        props.activeTrackId === track().videoId ? t.tokens.accent_vivid : "transparent",
                      paddingRight: 6,
                      backgroundColor:
                        props.activeTrackId === track().videoId ? s.rowCurrentBg : "transparent",
                    }}
                    hoverStyle={{ backgroundColor: s.rowHoverBg }}
                  >
                    <View
                      role="button"
                      accessibilityLabel={`Play ${trackTitle(track())} by ${trackArtist(track())}`}
                      onPress={() => props.onPlay(track())}
                      activeStyle={{ opacity: 0.86 }}
                      focusVisibleStyle={{ outlineWidth: 2, outlineColor: t.tokens.focus, outlineStyle: "solid", outlineOffset: -2 }}
                      style={{
                        flex: 1,
                        minWidth: 0,
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 12,
                        borderRadius: 8,
                        paddingLeft: 8,
                        paddingTop: 5,
                        paddingBottom: 5,
                      }}
                    >
                      <If
                        when={Boolean(trackArtwork(track()))}
                        else={
                          <View
                            style={{
                              width: 48,
                              height: 48,
                              borderRadius: 8,
                              borderWidth: props.activeTrackId === track().videoId ? 1 : 0,
                              borderColor:
                                props.activeTrackId === track().videoId
                                  ? t.tokens.accent_vivid
                                  : "transparent",
                              backgroundColor: parseColorToRgba(t.tokens.ink_active, s.isDark ? 0.08 : 0.05),
                              alignItems: "center",
                              justifyContent: "center",
                            }}
                          >
                            <BrowseIcon name="play" size={15} color={t.tokens.ink_distant} />
                          </View>
                        }
                      >
                        <Image
                          src={trackArtwork(track())}
                          accessibilityLabel={trackTitle(track())}
                          style={{
                            width: 48,
                            height: 48,
                            borderRadius: 8,
                            borderWidth: props.activeTrackId === track().videoId ? 1 : 0,
                            borderColor:
                              props.activeTrackId === track().videoId
                                ? t.tokens.accent_vivid
                                : "transparent",
                            objectFit: "cover",
                            backgroundColor: parseColorToRgba(t.tokens.ink_active, s.isDark ? 0.06 : 0.04),
                          }}
                        />
                      </If>
                      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                        <Text
                          style={{
                            fontSize: 14,
                            lineHeight: 19,
                            fontWeight: "600",
                            color:
                              props.activeTrackId === track().videoId
                                ? t.tokens.accent_vivid
                                : t.tokens.ink_active,
                            numberOfLines: 1,
                            textOverflow: "ellipsis",
                          }}
                        >
                          {trackTitle(track())}
                        </Text>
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
                          {trackArtist(track())}
                        </Text>
                      </View>
                    </View>
                    <If when={typeof props.onToggleLike === "function"}>
                      <GhostIconButton
                        theme={t}
                        testID={`quick-pick-like-${track().videoId}`}
                        icon={liked(track()) ? "heart_filled" : "heart"}
                        iconColor={liked(track()) ? t.tokens.accent_vivid : t.tokens.ink_middle}
                        iconSize={15}
                        label={liked(track()) ? `Unlike ${trackTitle(track())}` : `Like ${trackTitle(track())}`}
                        accessibilityState={{ selected: liked(track()) }}
                        onPress={() => props.onToggleLike?.(track())}
                      />
                    </If>
                    <If when={canQueue()}>
                      <GhostIconButton
                        theme={t}
                        testID={`quick-pick-queue-${track().videoId}`}
                        icon="queue"
                        iconSize={15}
                        label={`Add ${trackTitle(track())} to queue`}
                        onPress={() => (props.onQueueNext ?? props.onAddToQueue)?.(track())}
                      />
                    </If>
                    <If when={Boolean(trackDurationMs(track()))}>
                      <Text
                        style={{
                          minWidth: 40,
                          fontSize: 12,
                          fontWeight: "500",
                          color: t.tokens.ink_distant,
                          textAlign: "right",
                          fontVariant: ["tabular-nums"],
                          numberOfLines: 1,
                        }}
                      >
                        {formatTimeMs(trackDurationMs(track()))}
                      </Text>
                    </If>
                  </View>
                )}
              </Each>
              </View>
            );
          }}
        </Each>
      </View>
    </Scroll>
  );
}

// ---- ActionPill ----

export interface ActionPillProps {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;
  readonly label: string;
  readonly icon?: BrowseIconName;
  readonly variant?: "primary" | "secondary" | "active";
  readonly onPress: () => void;
  readonly testID?: string;
  readonly accessibilityLabel?: string;
  readonly disabled?: boolean;
}

export function ActionPill(props: ActionPillProps) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const variant = props.variant ?? "secondary";
  const disabled = props.disabled === true;
  const isPrimary = variant === "primary";
  const isActive = variant === "active";
  const textColor = isPrimary
    ? t.tokens.foundation
    : isActive
      ? t.tokens.ink_active
      : t.tokens.ink_near;
  const backgroundColor = isPrimary
    ? t.tokens.ink_active
    : isActive
      ? parseColorToRgba(t.tokens.ink_active, props.allowAmbient ? 0.22 : 0.16)
      : parseColorToRgba(t.tokens.ink_active, isDark ? 0.10 : 0.06);
  const borderColor = "transparent";
  const hoverStyle = isPrimary
    ? { opacity: disabled ? 0.45 : 0.92 }
    : {
        backgroundColor: parseColorToRgba(
          t.tokens.ink_active,
          isActive ? (isDark ? 0.28 : 0.2) : (isDark ? 0.16 : 0.10),
        ),
        opacity: disabled ? 0.45 : 1,
      };
  return (
    <View
      role="button"
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      accessibilityState={{ disabled }}
      onPress={() => {
        if (!disabled) props.onPress();
      }}
      hoverStyle={hoverStyle}
      hitSlop={hitSlopFor(32)}
      activeStyle={{ opacity: disabled ? 0.45 : 0.84, transform: [{ scale: 0.97 }] }}
      focusVisibleStyle={focusRing(t)}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        borderRadius: 999,
        borderWidth: 0,
        borderColor,
        backgroundColor,
        opacity: disabled ? 0.45 : 1,
        paddingLeft: 16,
        paddingRight: 16,
        paddingTop: 8,
        paddingBottom: 8,
      }}
    >
      <If when={Boolean(props.icon)}>
        <BrowseIcon name={props.icon ?? "play"} size={14} color={textColor} />
      </If>
      <Text style={{ fontSize: 13, fontWeight: isPrimary ? "700" : "600", color: textColor, numberOfLines: 1 }}>
        {props.label}
      </Text>
    </View>
  );
}

// ---- InlineFilterInput ----

export interface InlineFilterInputProps {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;
  readonly value: string;
  readonly placeholder: string;
  readonly onChange: (value: string) => void;
  readonly onClear?: () => void;
  readonly testID?: string;
}

export function InlineFilterInput(props: InlineFilterInputProps) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const value = () => (typeof props.value === "string" ? props.value : "");
  const baseTestID = props.testID ?? "inline-filter-input";
  const clear = () => {
    if (typeof props.onClear === "function") {
      props.onClear();
    } else {
      props.onChange("");
    }
  };
  return (
    <View
      testID={baseTestID}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: parseColorToRgba(t.tokens.border, 0.9),
        backgroundColor: parseColorToRgba(t.tokens.elevated, props.allowAmbient ? 0.55 : 0.94),
        paddingLeft: 12,
        paddingRight: 4,
        height: 36,
        minWidth: 200,
        flexShrink: 1,
      }}
    >
      <BrowseIcon name="search" size={14} color={t.tokens.ink_distant} />
      <Input
        testID={`${baseTestID}-field`}
        value={value()}
        placeholder={props.placeholder}
        accessibilityLabel={props.placeholder}
        focusVisibleStyle={focusRing(t)}
        autoCapitalize="none"
        autoCorrect={false}
        onChange={(event) => props.onChange(event.value)}
        style={{
          flex: 1,
          minWidth: 0,
          height: 34,
          fontSize: 13,
          color: t.tokens.ink_active,
          placeholderColor: t.tokens.ink_distant,
          paddingLeft: 0,
          paddingRight: 0,
        }}
      />
      <If when={value().length > 0}>
        <GhostIconButton
          theme={t}
          testID={`${baseTestID}-clear`}
          icon="close"
          iconSize={12}
          size={26}
          iconColor={t.tokens.ink_middle}
          label="Clear filter"
          onPress={clear}
        />
      </If>
    </View>
  );
}

// ---- TrackRow ----

export interface TrackRowProps {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;
  readonly track: Track;
  readonly index?: number;
  readonly showIndex?: number;
  readonly isCurrent?: boolean;
  readonly isLiked?: boolean;
  readonly showAlbumColumn?: boolean;
  readonly selectable?: boolean;
  readonly selected?: boolean;
  readonly onPlay: (track: Track) => void;
  readonly onQueueNext?: (track: Track) => void;
  readonly onAddToQueue?: (track: Track) => void;
  readonly onToggleLike?: (track: Track) => void;
  readonly onToggleSelect?: (track: Track) => void;
  readonly onOpenLyrics?: (track: Track) => void;
}

export function TrackRow(props: TrackRowProps) {
  const t = props.theme;
  const s = createBrowseStyles(t, props.allowAmbient);
  const tr = props.track;
  const title = trackTitle(tr);
  const artist = trackArtist(tr);
  const album = trackAlbum(tr);
  const artwork = trackArtwork(tr);
  const durationMs = trackDurationMs(tr);
  const isCurrent = props.isCurrent === true;
  const isSelected = props.selected === true;
  const showAlbum = props.showAlbumColumn === true;
  const showCheckbox = props.selectable === true || typeof props.onToggleSelect === "function";
  const showIndexNumber = props.showIndex !== undefined && Number.isFinite(props.showIndex);
  const showCurrentGlyph = isCurrent && showIndexNumber && !showCheckbox;
  const showCurrentMark = isCurrent && !showIndexNumber;
  const thumbBorder = showCurrentMark
    ? t.tokens.accent_vivid
    : s.artBorder;
  const rowBg = isCurrent || isSelected ? s.rowCurrentBg : "transparent";
  const rowHoverBg =
    isCurrent || isSelected
      ? parseColorToRgba(t.tokens.accent_vivid, s.isDark ? 0.18 : 0.13)
      : s.rowHoverBg;
  return (
    <View
      testID={`track-row-${tr.videoId}`}
      hoverStyle={{ backgroundColor: rowHoverBg }}
      activeStyle={{ opacity: 0.94 }}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        borderRadius: 10,
        borderLeftWidth: 3,
        borderLeftColor: showCurrentMark ? t.tokens.accent_vivid : "transparent",
        backgroundColor: rowBg,
        paddingLeft: 5,
        paddingRight: 6,
        paddingTop: 7,
        paddingBottom: 7,
      }}
    >
      <If when={showCheckbox}>
        <View
          role="button"
          testID={`track-row-select-${tr.videoId}`}
          accessibilityLabel={isSelected ? `Deselect ${title}` : `Select ${title}`}
          accessibilityState={{ selected: isSelected }}
          onPress={() => props.onToggleSelect?.(tr)}
          hitSlop={hitSlopFor(22)}
          hoverStyle={s.ghostHoverStyle}
          activeStyle={{ opacity: 0.84 }}
          focusVisibleStyle={focusRing(t)}
          style={{
            width: 22,
            height: 22,
            borderRadius: 6,
            borderWidth: 1,
            borderColor: isSelected ? t.tokens.accent_vivid : t.tokens.border,
            backgroundColor: isSelected ? t.tokens.accent_vivid : "transparent",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <If when={isSelected}>
            <BrowseIcon name="check" size={11} color={t.tokens.on_accent} strokeWidth={2.2} />
          </If>
        </View>
      </If>
      <If when={showCurrentGlyph}>
        <View style={{ width: 24, alignItems: "center", justifyContent: "center" }}>
          <BrowseIcon name="play" size={12} color={t.tokens.accent_vivid} />
        </View>
      </If>
      <If when={showIndexNumber && !showCheckbox && !showCurrentGlyph}>
        <Text
          style={{
            width: 24,
            fontSize: 12,
            color: isCurrent ? t.tokens.accent_vivid : t.tokens.ink_distant,
            textAlign: "right",
            fontVariant: ["tabular-nums"],
            numberOfLines: 1,
          }}
        >
          {props.showIndex}
        </Text>
      </If>
      <View
        role="button"
        accessibilityLabel={`Play ${title} by ${artist}`}
        onPress={() => props.onPlay(tr)}
        activeStyle={{ opacity: 0.86 }}
        focusVisibleStyle={{ outlineWidth: 2, outlineColor: t.tokens.focus, outlineStyle: "solid", outlineOffset: -2 }}
        style={{
          flex: showAlbum ? 1.2 : 1,
          minWidth: 0,
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
          borderRadius: 8,
        }}
      >
        <If
          when={Boolean(artwork)}
          else={
            <View
              style={{
                width: 44,
                height: 44,
                borderRadius: 8,
                borderWidth: showCurrentMark ? 1 : 0,
                borderColor: showCurrentMark ? thumbBorder : "transparent",
                backgroundColor: parseColorToRgba(t.tokens.ink_active, s.isDark ? 0.08 : 0.05),
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <BrowseIcon name="play" size={14} color={t.tokens.ink_distant} />
            </View>
          }
        >
          <Image
            src={artwork}
            accessibilityLabel={title}
            style={{
              width: 44,
              height: 44,
              borderRadius: 8,
              borderWidth: showCurrentMark ? 1 : 0,
              borderColor: showCurrentMark ? thumbBorder : "transparent",
              objectFit: "cover",
              backgroundColor: parseColorToRgba(t.tokens.ink_active, s.isDark ? 0.06 : 0.04),
            }}
          />
        </If>
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Text
            style={{
              fontSize: 14,
              lineHeight: 19,
              fontWeight: "600",
              color: isCurrent ? t.tokens.accent_vivid : t.tokens.ink_active,
              numberOfLines: 1,
              textOverflow: "ellipsis",
            }}
          >
            {title}
          </Text>
          <Text
            style={{
              fontSize: 12,
              lineHeight: 16,
              color: t.tokens.ink_middle,
              numberOfLines: 1,
              textOverflow: "ellipsis",
            }}
          >
            {artist}
          </Text>
        </View>
      </View>
      <If when={showAlbum}>
        <Text
          style={{
            flex: 0.85,
            minWidth: 0,
            fontSize: 12,
            lineHeight: 16,
            color: t.tokens.ink_middle,
            numberOfLines: 1,
            textOverflow: "ellipsis",
          }}
        >
          {album}
        </Text>
      </If>
      <If when={durationMs > 0}>
        <Text
          style={{
            minWidth: 40,
            fontSize: 12,
            fontWeight: "500",
            color: t.tokens.ink_distant,
            textAlign: "right",
            fontVariant: ["tabular-nums"],
            numberOfLines: 1,
          }}
        >
          {formatTimeMs(durationMs)}
        </Text>
      </If>
      <If when={typeof props.onToggleLike === "function"}>
        <GhostIconButton
          theme={t}
          testID={`track-row-like-${tr.videoId}`}
          icon={props.isLiked === true ? "heart_filled" : "heart"}
          iconColor={props.isLiked === true ? t.tokens.accent_vivid : t.tokens.ink_middle}
          iconSize={16}
          label={props.isLiked === true ? `Unlike ${title}` : `Like ${title}`}
          accessibilityState={{ selected: props.isLiked === true }}
          onPress={() => props.onToggleLike?.(tr)}
        />
      </If>
      <If when={typeof props.onQueueNext === "function" || typeof props.onAddToQueue === "function"}>
        <GhostIconButton
          theme={t}
          testID={`track-row-queue-${tr.videoId}`}
          icon="queue"
          iconSize={16}
          label={`Add ${title} to queue`}
          onPress={() => (props.onQueueNext ?? props.onAddToQueue)?.(tr)}
        />
      </If>
    </View>
  );
}

// ---- ArtworkGrid ----

export interface ArtworkGridProps {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;
  readonly items?: readonly unknown[];
  readonly children?: JSX.Element;
}

export function ArtworkGrid(props: ArtworkGridProps) {
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "flex-start", gap: 16 }}>
      {props.children}
    </View>
  );
}

// ---- BrowseState ----

export interface BrowseStateAction {
  readonly label: string;
  readonly onAction: () => void;
  readonly testID?: string;
}

export interface BrowseStateProps {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;
  readonly kind: "empty" | "error";
  readonly title: string;
  readonly message: string;
  readonly actionLabel?: string;
  readonly onAction?: () => void;
  readonly secondaryActions?: readonly BrowseStateAction[];
  readonly testID?: string;
}

export function BrowseState(props: BrowseStateProps) {
  const t = props.theme;
  const s = createBrowseStyles(t, props.allowAmbient);
  const isError = props.kind === "error";
  const isDark = t.polarity === "dark";
  const badgeColor = isError ? t.tokens.destructive : t.tokens.accent_vivid;
  const badgeBg = parseColorToRgba(badgeColor, isError ? (isDark ? 0.2 : 0.14) : (isDark ? 0.18 : 0.12));
  const borderColor = isError
    ? parseColorToRgba(t.tokens.destructive, isDark ? 0.36 : 0.28)
    : t.tokens.border;
  return (
    <View
      testID={props.testID ?? "browse-state"}
      style={{
        alignItems: "center",
        justifyContent: "center",
        gap: 8,
        paddingTop: 36,
        paddingBottom: 36,
        paddingLeft: 20,
        paddingRight: 20,
        borderRadius: 16,
        borderWidth: isError ? 1 : 0,
        borderColor: isError ? borderColor : "transparent",
        backgroundColor: s.elevatedBg,
      }}
    >
      <View
        accessible={false}
        style={{
          width: 40,
          height: 40,
          borderRadius: 20,
          alignItems: "center",
          justifyContent: "center",
          marginBottom: 4,
          backgroundColor: badgeBg,
        }}
      >
        <BrowseIcon name={isError ? "close" : "search"} size={18} color={badgeColor} />
      </View>
      <Text style={{ fontSize: 16, lineHeight: 22, fontWeight: "700", letterSpacing: -0.15, color: t.tokens.ink_active, textAlign: "center" }}>{props.title}</Text>
      <Text style={{ fontSize: 13, lineHeight: 19, color: t.tokens.ink_middle, textAlign: "center", maxWidth: 420 }}>{props.message}</Text>
      <If when={Boolean(props.actionLabel) && typeof props.onAction === "function"}>
        <View
          role="button"
          accessibilityLabel={props.actionLabel}
          onPress={() => props.onAction?.()}
          hitSlop={4}
          {...s.accentButtonStates}
          style={{
            marginTop: 4,
            borderRadius: 999,
            backgroundColor: t.tokens.accent_vivid,
            paddingLeft: 18,
            paddingRight: 18,
            paddingTop: 8,
            paddingBottom: 8,
          }}
        >
          <Text style={{ fontSize: 12, fontWeight: "700", color: t.tokens.on_accent }}>{props.actionLabel}</Text>
        </View>
      </If>
      <If when={Array.isArray(props.secondaryActions) && props.secondaryActions!.length > 0}>
        <View
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            justifyContent: "center",
            gap: 8,
            marginTop: 4,
          }}
        >
          <Each of={props.secondaryActions ?? []} key={(action) => action.label}>
            {(action) => (
              <View
                role="button"
                testID={action().testID}
                accessibilityLabel={action().label}
                onPress={() => action().onAction()}
                hitSlop={4}
                hoverStyle={{ opacity: 0.92 }}
                activeStyle={{ opacity: 0.84, transform: [{ scale: 0.97 }] }}
                focusVisibleStyle={focusRing(t)}
                style={{
                  minHeight: 44,
                  justifyContent: "center",
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: parseColorToRgba(t.tokens.border, 0.9),
                  backgroundColor: s.pillBg,
                  paddingLeft: 16,
                  paddingRight: 16,
                  paddingTop: 8,
                  paddingBottom: 8,
                }}
              >
                <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_near, numberOfLines: 1 }}>
                  {action().label}
                </Text>
              </View>
            )}
          </Each>
        </View>
      </If>
    </View>
  );
}

// ---- BrowseSkeleton ----

export interface BrowseSkeletonProps {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;
  readonly cards?: number;
  readonly rows?: number;
  readonly testID?: string;
}

export function BrowseSkeleton(props: BrowseSkeletonProps) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const rows = Math.max(0, Math.min(12, props.rows ?? 4));
  const cards = Math.max(0, Math.min(12, props.cards ?? 0));
  const tileSize = 152;
  const blockColor = parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.08);
  const barColor = parseColorToRgba(t.tokens.ink_active, isDark ? 0.14 : 0.1);
  return (
    <View testID={props.testID ?? "browse-skeleton"} style={{ gap: 20 }}>
      <If when={cards > 0}>
        <Scroll horizontal scrollbar={false} style={{ flexGrow: 0, flexShrink: 0 }}>
          <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 16, paddingTop: 2, paddingBottom: 2 }}>
            {Array.from({ length: cards }).map(() => (
              <View style={{ width: tileSize, gap: 10 }}>
                <View
                  style={{
                    width: tileSize,
                    height: tileSize,
                    borderRadius: 12,
                    backgroundColor: blockColor,
                  }}
                />
                <View style={{ width: tileSize * 0.74, height: 12, borderRadius: 4, backgroundColor: barColor }} />
                <View style={{ width: tileSize * 0.46, height: 10, borderRadius: 4, backgroundColor: barColor }} />
              </View>
            ))}
          </View>
        </Scroll>
      </If>
      <If when={rows > 0}>
        <View style={{ gap: 8 }}>
          {Array.from({ length: rows }).map(() => (
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 12,
                borderRadius: 10,
                paddingLeft: 7,
                paddingRight: 7,
                paddingTop: 5,
                paddingBottom: 5,
              }}
            >
              <View style={{ width: 44, height: 44, borderRadius: 8, backgroundColor: blockColor }} />
              <View style={{ flex: 1, minWidth: 0, gap: 7 }}>
                <View style={{ width: "58%", height: 12, borderRadius: 4, backgroundColor: barColor }} />
                <View style={{ width: "34%", height: 10, borderRadius: 4, backgroundColor: barColor }} />
              </View>
              <View style={{ width: 36, height: 10, borderRadius: 4, backgroundColor: barColor }} />
            </View>
          ))}
        </View>
      </If>
    </View>
  );
}

export function EmptyHint(props: { readonly theme: ResolvedTheme; readonly text: string }): JSX.Element {
  return <Text style={{ fontSize: 13, color: props.theme.tokens.ink_distant, paddingTop: 10 }}>{props.text}</Text>;
}

export { Scroll };
