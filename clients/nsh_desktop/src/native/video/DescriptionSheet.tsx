// Preet desktop v1 — Music Video description sheet.
// Clickable mm:ss timestamps, sanitized HTTPS links, chapter jumps and playback speed.
// Translucent ink_active tints & subtle hairlines over Kawarp backdrop; zero raw hex, zero whiteSpace, zero blur.

import { Scroll, Text, View, type KeyEvent } from "nsh";
import { parseColorToRgba } from "../../kawarp_shader";
import type { ResolvedTheme } from "../../themes";
import { PreetIcon } from "../icons/PreetIcons";
import { sanitizeExternalHttpsUrl, tokenizeDescription } from "../../api/comments";
import {
  clampPlaybackRate,
  DEFAULT_PLAYBACK_RATE,
  formatPlaybackRate,
  formatVideoDuration,
  PLAYBACK_RATE_PRESETS,
  type WatchChapter,
} from "./video_model";

export interface DescriptionSheetProps {
  readonly theme: ResolvedTheme;
  readonly visible: boolean;
  readonly title: string;
  readonly artist: string;
  readonly viewCountLabel?: string;
  readonly publishLabel?: string;
  readonly description: string;
  readonly chapters?: readonly WatchChapter[];
  readonly playbackRate?: number;
  readonly preservePitch?: boolean;
  readonly onClose: () => void;
  readonly onSeekTimestamp: (ms: number) => void;
  readonly onOpenExternalUrl?: (url: string) => void;
  readonly onPlaybackRateChange?: (rate: number) => void;
  readonly onTogglePreservePitch?: () => void;
}

type DescriptionSegment =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "timestamp"; readonly label: string; readonly ms: number }
  | { readonly kind: "link"; readonly label: string; readonly url: string };

interface DescriptionLine {
  readonly key: string;
  readonly segments: readonly DescriptionSegment[];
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

function descriptionSegments(description: string): readonly DescriptionSegment[] {
  if (typeof description !== "string" || description.length === 0) return [];
  const raw = tokenizeDescription(description) as unknown;
  if (Array.isArray(raw)) return raw as readonly DescriptionSegment[];
  if (raw !== null && typeof raw === "object") return [raw as DescriptionSegment];
  return [];
}

function safeHttpsUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length === 0) return null;
  const result = sanitizeExternalHttpsUrl(raw) as unknown;
  return typeof result === "string" && result.trim().length > 0 ? result : null;
}

function buildDescriptionLines(description: string): DescriptionLine[] {
  const segments = descriptionSegments(description);
  const lines: DescriptionSegment[][] = [[]];

  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i];
    if (!segment || typeof segment !== "object") continue;
    if (segment.kind === "text") {
      const text = typeof segment.text === "string" ? segment.text : "";
      const parts = text.split(/\r?\n/);
      for (let p = 0; p < parts.length; p++) {
        if (p > 0) lines.push([]);
        const part = parts[p];
        if (part.length > 0) lines[lines.length - 1].push({ kind: "text", text: part });
      }
    } else if (segment.kind === "timestamp") {
      if (typeof segment.ms === "number" && Number.isFinite(segment.ms) && segment.ms >= 0) {
        lines[lines.length - 1].push({
          kind: "timestamp",
          label: typeof segment.label === "string" ? segment.label : "",
          ms: segment.ms,
        });
      }
    } else if (segment.kind === "link") {
      if (typeof segment.url === "string" && segment.url.length > 0) {
        lines[lines.length - 1].push({
          kind: "link",
          label: typeof segment.label === "string" ? segment.label : "",
          url: segment.url,
        });
      }
    }
  }

  return lines
    .filter((segs) => segs.length > 0)
    .map((segs, index) => ({ key: `desc-line-${index}`, segments: segs }));
}

function isUsableChapter(chapter: WatchChapter | null | undefined): chapter is WatchChapter {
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

export function DescriptionSheet(props: DescriptionSheetProps) {
  if (!props.visible) return null;

  const t = props.theme;
  const isDark = t.polarity === "dark";
  const description = typeof props.description === "string" ? props.description : "";
  const lines = buildDescriptionLines(description);
  const chapters: readonly WatchChapter[] = (Array.isArray(props.chapters) ? props.chapters : []).filter(
    isUsableChapter,
  );
  const currentRate = clampPlaybackRate(
    typeof props.playbackRate === "number" ? props.playbackRate : DEFAULT_PLAYBACK_RATE,
  );
  const pitchOn = props.preservePitch !== false;
  const viewCountLabel = typeof props.viewCountLabel === "string" ? props.viewCountLabel.trim() : "";
  const publishLabel = typeof props.publishLabel === "string" ? props.publishLabel.trim() : "";
  const title = typeof props.title === "string" ? props.title.trim() : "";
  const artist = typeof props.artist === "string" ? props.artist.trim() : "";

  const sheetBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.06 : 0.05);
  const tintBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.05 : 0.04);
  const tintHoverBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.11 : 0.08);
  const tintActiveBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.16 : 0.12);
  const hairline = parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.08);
  const hairlineStrong = parseColorToRgba(t.tokens.ink_active, isDark ? 0.14 : 0.12);
  const accentBg = parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.2 : 0.14);
  const accentHoverBg = parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.26 : 0.18);
  const accentActiveBg = parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.32 : 0.24);
  const accentBorder = parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.42 : 0.34);

  const pillHover = { backgroundColor: tintHoverBg };
  const pillActive = { backgroundColor: tintActiveBg };
  const accentPillHover = { backgroundColor: accentHoverBg };
  const accentPillActive = { backgroundColor: accentActiveBg };

  const seekTo = (ms: number) => {
    if (typeof props.onSeekTimestamp === "function") props.onSeekTimestamp(ms);
  };

  const chipStyle = (active: boolean) => ({
    flexDirection: "row" as const,
    alignItems: "center" as const,
    justifyContent: "center" as const,
    gap: 6,
    minHeight: 44,
    minWidth: 44,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: active ? accentBorder : hairline,
    backgroundColor: active ? accentBg : tintBg,
    paddingLeft: 10,
    paddingRight: 10,
    paddingTop: 6,
    paddingBottom: 6,
  });

  const sectionHeaderStyle = {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: "700" as const,
    letterSpacing: 0.4,
    color: t.tokens.ink_distant,
  };

  const renderSegment = (segment: DescriptionSegment) => {
    if (segment.kind === "text") {
      return (
        <Text style={{ fontSize: 13, lineHeight: 20, color: t.tokens.ink_near }}>
          {segment.text}
        </Text>
      );
    }

    if (segment.kind === "timestamp") {
      const timeLabel = segment.label.trim().length > 0 ? segment.label.trim() : formatVideoDuration(segment.ms);
      return (
        <View
          testID={`description-timestamp-${segment.ms}`}
          role="button"
          accessibilityLabel={`Seek to ${timeLabel}`}
          onPress={() => seekTo(segment.ms)}
          onKeyDown={(event) => onActivateKey(event, () => seekTo(segment.ms))}
          hoverStyle={pillHover}
          activeStyle={pillActive}
          focusVisibleStyle={focusRing(t)}
          style={chipStyle(false)}
        >
          <PreetIcon name="play" size={10} color={t.tokens.accent_vivid} filled={true} />
          <Text
            style={{
              fontSize: 12,
              lineHeight: 16,
              fontWeight: "700",
              color: t.tokens.accent_vivid,
              fontVariant: ["tabular-nums"],
            }}
          >
            {timeLabel}
          </Text>
        </View>
      );
    }

    // Do not render a label for the fallback path (segment.url) when the label is empty.
    const safeUrl = safeHttpsUrl(segment.url);
    const label = segment.label.trim().length > 0 ? segment.label.trim() : (safeUrl ?? segment.url);
    if (safeUrl === null || typeof props.onOpenExternalUrl !== "function") {
      return (
        <Text style={{ fontSize: 13, lineHeight: 20, color: t.tokens.ink_near }}>{label}</Text>
      );
    }

    const openLink = () => {
      const verified = safeHttpsUrl(segment.url);
      if (verified === null) return;
      props.onOpenExternalUrl?.(verified);
    };

    return (
      <View
        testID={`description-link-${segment.url}`}
        role="link"
        accessibilityLabel={`Open link ${label}`}
        onPress={openLink}
        onKeyDown={(event) => onActivateKey(event, openLink)}
        hoverStyle={pillHover}
        activeStyle={pillActive}
        focusVisibleStyle={focusRing(t)}
        style={chipStyle(false)}
      >
        <PreetIcon name="external_link" size={12} color={t.tokens.accent_vivid} />
        <Text
          style={{
            fontSize: 12,
            lineHeight: 16,
            fontWeight: "600",
            color: t.tokens.accent_vivid,
            maxWidth: 240,
            ...singleLine,
          }}
        >
          {label}
        </Text>
      </View>
    );
  };

  return (
    <View
      testID="video-description-sheet"
      style={{
        gap: 14,
        borderRadius: 18,
        borderWidth: 1,
        borderColor: hairlineStrong,
        backgroundColor: sheetBg,
        padding: 16,
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "flex-start",
          justifyContent: "space-between",
          gap: 10,
        }}
      >
        <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
          <Text
            role="header"
            style={{ fontSize: 16, lineHeight: 22, fontWeight: "700", color: t.tokens.ink_active }}
          >
            Description
          </Text>
          {title.length > 0 ? (
            <Text
              style={{
                fontSize: 14,
                lineHeight: 19,
                fontWeight: "700",
                color: t.tokens.ink_active,
                ...singleLine,
              }}
            >
              {title}
            </Text>
          ) : null}
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            {artist.length > 0 ? (
              <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: "600", color: t.tokens.accent_vivid }}>
                {artist}
              </Text>
            ) : null}
            {viewCountLabel.length > 0 ? (
              <Text
                style={{
                  fontSize: 11,
                  lineHeight: 15,
                  color: t.tokens.ink_distant,
                  fontVariant: ["tabular-nums"],
                }}
              >
                · {viewCountLabel}
              </Text>
            ) : null}
            {publishLabel.length > 0 ? (
              <Text style={{ fontSize: 11, lineHeight: 15, color: t.tokens.ink_distant }}>
                · {publishLabel}
              </Text>
            ) : null}
          </View>
        </View>

        <View
          testID="description-close"
          role="button"
          accessibilityLabel="Close description"
          onPress={() => props.onClose()}
          onKeyDown={(event) => onActivateKey(event, () => props.onClose())}
          hoverStyle={pillHover}
          activeStyle={pillActive}
          focusVisibleStyle={focusRing(t)}
          style={{
            minWidth: 44,
            minHeight: 44,
            alignItems: "center",
            justifyContent: "center",
            borderRadius: 12,
            borderWidth: 1,
            borderColor: hairline,
            backgroundColor: tintBg,
            flexShrink: 0,
          }}
        >
          <PreetIcon name="close" size={16} color={t.tokens.ink_active} />
        </View>
      </View>

      <View testID="description-body" style={{ gap: 4 }}>
        {lines.length > 0 ? (
          <Each of={lines} key={(line) => line.key}>
            {(line) => (
              <View
                style={{
                  flexDirection: "row",
                  flexWrap: "wrap",
                  alignItems: "center",
                  gap: 4,
                }}
              >
                <Each of={line().segments} key={(segment, index) => `${index}-${segment.kind}`}>
                  {(segment) => renderSegment(segment())}
                </Each>
              </View>
            )}
          </Each>
        ) : (
          <Text style={{ fontSize: 13, lineHeight: 20, color: t.tokens.ink_distant }}>
            No description
          </Text>
        )}
      </View>

      {chapters.length > 0 ? (
        <View testID="description-chapters" style={{ gap: 6 }}>
          <Text role="header" style={sectionHeaderStyle}>
            Chapters
          </Text>
          <Each of={chapters} key={(chapter, index) => `${index}-${chapter.startMs}`}>
            {(chapter, index) => {
              const item = chapter();
              const i = index();
              const name = chapterTitle(item, i);
              const timeLabel = formatVideoDuration(item.startMs);
              return (
                <View
                  testID={`description-chapter-${i}`}
                  role="button"
                  accessibilityLabel={`Jump to chapter ${name} at ${timeLabel}`}
                  onPress={() => seekTo(item.startMs)}
                  onKeyDown={(event) => onActivateKey(event, () => seekTo(item.startMs))}
                  hoverStyle={pillHover}
                  activeStyle={pillActive}
                  focusVisibleStyle={focusRing(t)}
                  style={{
                    minHeight: 44,
                    minWidth: 44,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 10,
                    borderRadius: 10,
                    borderWidth: 1,
                    borderColor: hairline,
                    backgroundColor: tintBg,
                    paddingLeft: 12,
                    paddingRight: 12,
                    paddingTop: 8,
                    paddingBottom: 8,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 11,
                      lineHeight: 15,
                      fontWeight: "700",
                      color: t.tokens.accent_vivid,
                      fontVariant: ["tabular-nums"],
                      minWidth: 44,
                    }}
                  >
                    {timeLabel}
                  </Text>
                  <Text
                    style={{
                      flex: 1,
                      minWidth: 0,
                      fontSize: 12,
                      lineHeight: 17,
                      fontWeight: "600",
                      color: t.tokens.ink_active,
                      ...singleLine,
                    }}
                  >
                    {name}
                  </Text>
                  <PreetIcon name="play" size={11} color={t.tokens.ink_middle} filled={true} />
                </View>
              );
            }}
          </Each>
        </View>
      ) : null}

      {typeof props.onPlaybackRateChange === "function" ||
      typeof props.onTogglePreservePitch === "function" ? (
        <View testID="description-playback-controls" style={{ gap: 8 }}>
          <Text role="header" style={sectionHeaderStyle}>
            Playback
          </Text>

          {typeof props.onPlaybackRateChange === "function" ? (
            <Scroll horizontal scrollbar={false} style={{ flexGrow: 0, flexShrink: 0 }}>
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                  paddingTop: 2,
                  paddingBottom: 2,
                }}
              >
                <Each of={PLAYBACK_RATE_PRESETS} key={(rate) => rate}>
                  {(rate) => {
                    const value = rate();
                    const active = currentRate === value;
                    const select = () => props.onPlaybackRateChange?.(value);
                    const label = formatPlaybackRate(value);
                    return (
                      <View
                        testID={`description-rate-${value}`}
                        role="button"
                        accessibilityLabel={`Set playback speed to ${label}`}
                        accessibilityState={{ selected: active }}
                        onPress={select}
                        onKeyDown={(event) => onActivateKey(event, select)}
                        hoverStyle={active ? accentPillHover : pillHover}
                        activeStyle={active ? accentPillActive : pillActive}
                        focusVisibleStyle={focusRing(t)}
                        style={{
                          ...chipStyle(active),
                          borderRadius: 999,
                          flexShrink: 0,
                          paddingLeft: 12,
                          paddingRight: 12,
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 12,
                            lineHeight: 16,
                            fontWeight: active ? "700" : "600",
                            color: active ? t.tokens.accent_vivid : t.tokens.ink_near,
                            fontVariant: ["tabular-nums"],
                          }}
                        >
                          {label}
                        </Text>
                      </View>
                    );
                  }}
                </Each>
              </View>
            </Scroll>
          ) : null}

          {typeof props.onTogglePreservePitch === "function" ? (
            <View
              testID="description-preserve-pitch"
              role="button"
              accessibilityLabel={`Preserve pitch ${pitchOn ? "on" : "off"}`}
              accessibilityState={{ checked: pitchOn }}
              onPress={() => props.onTogglePreservePitch?.()}
              onKeyDown={(event) =>
                onActivateKey(event, () => props.onTogglePreservePitch?.())
              }
              hoverStyle={pitchOn ? accentPillHover : pillHover}
              activeStyle={pitchOn ? accentPillActive : pillActive}
              focusVisibleStyle={focusRing(t)}
              style={{
                minHeight: 44,
                minWidth: 44,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: pitchOn ? accentBorder : hairline,
                backgroundColor: pitchOn ? accentBg : tintBg,
                paddingLeft: 12,
                paddingRight: 12,
                paddingTop: 8,
                paddingBottom: 8,
              }}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1, minWidth: 0 }}>
                <PreetIcon name="music" size={14} color={t.tokens.ink_middle} />
                <Text
                  style={{
                    fontSize: 12,
                    lineHeight: 17,
                    fontWeight: "600",
                    color: t.tokens.ink_active,
                    ...singleLine,
                  }}
                >
                  Preserve pitch
                </Text>
              </View>
              <Text
                style={{
                  fontSize: 12,
                  lineHeight: 16,
                  fontWeight: "700",
                  color: pitchOn ? t.tokens.accent_vivid : t.tokens.ink_distant,
                }}
              >
                {pitchOn ? "On" : "Off"}
              </Text>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
