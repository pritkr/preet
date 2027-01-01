// Preet desktop v1 — Music Video chapter strip.
// Horizontal translucent ink_active pills with active chapter highlight and progress.
// Zero raw hex literals, zero blur, zero whiteSpace.

import { Scroll, Text, View, type KeyEvent } from "nsh";
import { parseColorToRgba } from "../../kawarp_shader";
import type { ResolvedTheme } from "../../themes";
import { findActiveChapterIndex, formatVideoDuration, type WatchChapter } from "./video_model";

export interface ChaptersBarProps {
  readonly theme: ResolvedTheme;
  readonly chapters: readonly WatchChapter[];
  readonly positionMs: number;
  readonly durationMs?: number;
  readonly onSeekChapter: (startMs: number) => void;
}

const singleLine = { numberOfLines: 1, textOverflow: "ellipsis" as const };

function focusRing(t: ResolvedTheme) {
  return {
    outlineWidth: 2,
    outlineColor: t.tokens.focus,
    outlineStyle: "solid" as const,
    outlineOffset: 2,
  };
}

function onActivateKey(event: KeyEvent | undefined, action: () => void): void {
  const modifiers = event?.modifiers;
  if (modifiers?.control || modifiers?.alt || modifiers?.platform) return;
  const key = typeof event?.key === "string" ? event.key : "";
  if (key === "Enter" || key === " " || key === "Spacebar") action();
}

function isValidChapter(chapter: WatchChapter | null | undefined): chapter is WatchChapter {
  return (
    !!chapter &&
    typeof chapter === "object" &&
    typeof chapter.startMs === "number" &&
    Number.isFinite(chapter.startMs) &&
    chapter.startMs >= 0
  );
}

function chapterTitle(chapter: WatchChapter, index: number): string {
  return typeof chapter.title === "string" && chapter.title.trim().length > 0
    ? chapter.title.trim()
    : `Chapter ${index + 1}`;
}

function resolveChapterEnd(
  chapter: WatchChapter,
  all: readonly WatchChapter[],
  durationMs: number | undefined,
): number {
  if (
    typeof chapter.endMs === "number" &&
    Number.isFinite(chapter.endMs) &&
    chapter.endMs > chapter.startMs
  ) {
    return chapter.endMs;
  }
  let nextStart = Number.POSITIVE_INFINITY;
  for (let i = 0; i < all.length; i++) {
    const other = all[i];
    if (other.startMs > chapter.startMs && other.startMs < nextStart) {
      nextStart = other.startMs;
    }
  }
  if (Number.isFinite(nextStart)) return nextStart;
  if (
    typeof durationMs === "number" &&
    Number.isFinite(durationMs) &&
    durationMs > chapter.startMs
  ) {
    return durationMs;
  }
  return chapter.startMs;
}

export function ChaptersBar(props: ChaptersBarProps) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const tintBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.06 : 0.05);
  const tintHoverBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.11 : 0.08);
  const tintActiveBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.16 : 0.12);
  const hairline = parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.08);
  const accentBg = parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.2 : 0.14);
  const accentHoverBg = parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.26 : 0.18);
  const accentActiveBg = parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.32 : 0.24);
  const accentBorder = parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.42 : 0.34);
  const chapters = (Array.isArray(props.chapters) ? props.chapters : []).filter(isValidChapter);
  if (chapters.length === 0) return null;

  const positionMs =
    typeof props.positionMs === "number" && Number.isFinite(props.positionMs) && props.positionMs > 0
      ? props.positionMs
      : 0;
  const activeIndex = findActiveChapterIndex(chapters, positionMs);

  const seekTo = (startMs: number) => {
    if (typeof props.onSeekChapter === "function") props.onSeekChapter(startMs);
  };

  return (
    <Scroll
      testID="chapters-bar"
      horizontal
      scrollbar={false}
      style={{ flexGrow: 0, flexShrink: 0 }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          paddingTop: 2,
          paddingBottom: 2,
        }}
      >
        <Each of={chapters} key={(chapter, index) => `${index}-${chapter.startMs}`}>
          {(chapter, index) => {
            const item = chapter();
            const i = index();
            const active = i === activeIndex;
            const title = chapterTitle(item, i);
            const timeLabel = formatVideoDuration(item.startMs);
            const endMs = resolveChapterEnd(item, chapters, props.durationMs);
            const span = endMs > item.startMs ? endMs - item.startMs : 0;
            const progress =
              active && span > 0 ? Math.min(1, Math.max(0, (positionMs - item.startMs) / span)) : 0;
            const progressPct = Math.round(progress * 100);

            return (
              <View
                testID={`chapter-pill-${i}`}
                role="button"
                accessibilityLabel={`Jump to chapter ${title} at ${timeLabel}`}
                accessibilityState={{ selected: active }}
                onPress={() => seekTo(item.startMs)}
                onKeyDown={(event) => onActivateKey(event, () => seekTo(item.startMs))}
                hoverStyle={{ backgroundColor: active ? accentHoverBg : tintHoverBg }}
                activeStyle={{ backgroundColor: active ? accentActiveBg : tintActiveBg }}
                focusVisibleStyle={focusRing(t)}
                style={{
                  position: "relative",
                  overflow: "hidden",
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 8,
                  minHeight: 44,
                  minWidth: 44,
                  flexShrink: 0,
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: active ? accentBorder : hairline,
                  backgroundColor: active ? accentBg : tintBg,
                  paddingLeft: 12,
                  paddingRight: 14,
                  paddingTop: 8,
                  paddingBottom: 8,
                }}
              >
                {active && progressPct > 0 ? (
                  <View
                    style={{
                      position: "absolute",
                      top: 0,
                      bottom: 0,
                      left: 0,
                      width: `${progressPct}%`,
                      pointerEvents: "none",
                      backgroundColor: parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.28 : 0.2),
                    }}
                  />
                ) : null}
                <Text
                  style={{
                    fontSize: 11,
                    lineHeight: 15,
                    fontWeight: "700",
                    color: active ? t.tokens.accent_vivid : t.tokens.ink_middle,
                    fontVariant: ["tabular-nums"],
                  }}
                >
                  {timeLabel}
                </Text>
                <Text
                  style={{
                    fontSize: 12,
                    lineHeight: 17,
                    fontWeight: active ? "700" : "600",
                    color: active ? t.tokens.ink_active : t.tokens.ink_near,
                    maxWidth: 200,
                    ...singleLine,
                  }}
                >
                  {title}
                </Text>
              </View>
            );
          }}
        </Each>
      </View>
    </Scroll>
  );
}
