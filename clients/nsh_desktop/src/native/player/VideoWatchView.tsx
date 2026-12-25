/**
 * Preet — Reusable NSH 0.10.0 exclusive Video Watch lease view.
 *
 * Implements the minimal AnonymousOnly music-video Watch surface:
 * - Honest `AnonymousOnly` `VideoPresentationLease` badge and `queueRev`-guarded
 *   `Return to Audio` CTA button (restores music only when `queueRev` matches).
 * - 16:9 poster/stage placeholder displaying current track artwork (`Image` with
 *   `accessibilityLabel`) and an honest status pill when `libmpv` isn't linked
 *   (`Video backend: audio-only preview`).
 * - Captions toggle with solid-contrast caption line and Chapters list (zero blur
 *   inside rows).
 * - Semantic tokens only (zero raw hex literals, zero N40 tokens).
 * - NSH 0.10.0 rules: no React `key` props, `numberOfLines` inside `style`,
 *   `accessibilityLabel` instead of `alt`.
 */

import { Image, Scroll, Text, View } from "nsh";
import { parseColorToRgba } from "../../kawarp_shader";
import type { ResolvedTheme } from "../../themes";
import type { YtMusicTrack } from "../../ytmusic_live";
import { formatTimeMs } from "../materials/glass_policy";

export interface VideoChapter {
  readonly title: string;
  readonly startMs: number;
  readonly endMs?: number;
}

export interface VideoWatchViewProps {
  readonly theme: ResolvedTheme;
  readonly track: YtMusicTrack | null;
  readonly savedQueueRev: number;
  readonly queueRev: number;
  readonly videoBackendLinked?: boolean;
  readonly videoBackendLabel?: string;
  readonly captionsEnabled: boolean;
  readonly captionText?: string | null;
  readonly chapters?: readonly VideoChapter[];
  readonly activeChapterIndex?: number;
  readonly onToggleCaptions: () => void;
  readonly onSelectChapter?: (chapter: VideoChapter, index: number) => void;
  readonly onReturnToAudio: () => void;
}

function formatChapterRange(chapter: VideoChapter): string {
  const start = Number.isFinite(chapter.startMs) && chapter.startMs >= 0
    ? formatTimeMs(chapter.startMs)
    : "0:00";
  if (
    typeof chapter.endMs === "number" &&
    Number.isFinite(chapter.endMs) &&
    chapter.endMs > chapter.startMs
  ) {
    return `${start} – ${formatTimeMs(chapter.endMs)}`;
  }
  return start;
}

export function VideoWatchView(props: VideoWatchViewProps) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const track = props.track;
  const queueUnchanged =
    Number.isFinite(props.queueRev) &&
    Number.isFinite(props.savedQueueRev) &&
    props.queueRev === props.savedQueueRev;
  const backendLinked = props.videoBackendLinked === true;
  const backendPillText = backendLinked
    ? (props.videoBackendLabel?.trim() || "Video playback active")
    : (props.videoBackendLabel?.trim() || "Audio-only preview");

  const chapters = props.chapters ?? [];
  const activeChapterIndex =
    typeof props.activeChapterIndex === "number" ? props.activeChapterIndex : -1;
  const captionText =
    typeof props.captionText === "string" ? props.captionText.trim() : "";

  const leaseBadgeBg = parseColorToRgba(t.tokens.status_ok, isDark ? 0.16 : 0.12);
  const leaseBadgeBorder = parseColorToRgba(t.tokens.status_ok, isDark ? 0.42 : 0.34);
  const guardBadgeColor = queueUnchanged
    ? t.tokens.ink_near
    : t.tokens.status_warning;
  const guardBadgeBg = parseColorToRgba(
    queueUnchanged ? t.tokens.ink_active : t.tokens.status_warning,
    isDark ? (queueUnchanged ? 0.08 : 0.16) : (queueUnchanged ? 0.06 : 0.12),
  );
  const guardBadgeBorder = parseColorToRgba(
    queueUnchanged ? t.tokens.border : t.tokens.status_warning,
    queueUnchanged ? 1 : (isDark ? 0.42 : 0.34),
  );

  const stageFallbackBg = parseColorToRgba(t.tokens.ambient_primary, isDark ? 0.52 : 0.35);
  const stageScrimBg = parseColorToRgba(t.tokens.foundation, isDark ? 0.78 : 0.84);
  const statusPillAccent = backendLinked
    ? t.tokens.status_ok
    : t.tokens.status_warning;
  const statusPillBg = parseColorToRgba(t.tokens.foundation, isDark ? 0.86 : 0.9);
  const statusPillBorder = parseColorToRgba(statusPillAccent, isDark ? 0.52 : 0.42);
  const captionBoxBg = parseColorToRgba(t.tokens.foundation, isDark ? 0.88 : 0.92);

  const controlBg = parseColorToRgba(t.tokens.surface, isDark ? 0.9 : 0.96);
  const controlHoverBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.07);
  const controlPressedBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.16 : 0.12);
  const activeToggleBg = parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.2 : 0.14);
  const rowHoverBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.06 : 0.04);
  const rowActiveBg = parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.16 : 0.11);
  const rowSeparator = parseColorToRgba(t.tokens.ink_active, isDark ? 0.08 : 0.07);
  const posterShadow = parseColorToRgba(t.tokens.foundation, isDark ? 0.56 : 0.18);

  const trackTitle = track?.title ?? "No track selected";
  const trackSubtitle = track
    ? `${track.artist}${track.album ? ` · ${track.album}` : ""}`
    : "Private video session";
  const returnHint = queueUnchanged
    ? "Queue unchanged — resumes audio"
    : "Queue changed — stays paused";

  return (
    <Scroll style={{ flex: 1 }}>
      <View
        testID="video-watch-view"
        style={{
          flexDirection: "column",
          gap: 18,
          paddingLeft: 24,
          paddingRight: 24,
          paddingTop: 18,
          paddingBottom: 28,
          maxWidth: 880,
          width: "100%",
          alignSelf: "center",
        }}
      >
        {/* Lease header & queueRev-guarded Return to Audio CTA */}
        <View
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
          }}
        >
          <View
            style={{
              flexDirection: "row",
              flexWrap: "wrap",
              alignItems: "center",
              gap: 8,
              flex: 1,
              minWidth: 0,
            }}
          >
            <View
              testID="video-watch-lease-badge"
              accessibilityLabel="Private video session active"
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                borderRadius: 999,
                borderWidth: 1,
                borderColor: leaseBadgeBorder,
                backgroundColor: leaseBadgeBg,
                paddingLeft: 10,
                paddingRight: 10,
                paddingTop: 5,
                paddingBottom: 5,
              }}
            >
              <View
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: 3,
                  backgroundColor: t.tokens.status_ok,
                }}
              />
              <Text
                style={{
                  fontSize: 11.5,
                  fontWeight: "600",
                  color: t.tokens.status_ok,
                  numberOfLines: 1,
                }}
              >
                Private video session
              </Text>
            </View>

            <View
              testID="video-watch-queue-rev-badge"
              accessibilityLabel={returnHint}
              style={{
                borderRadius: 999,
                borderWidth: 1,
                borderColor: guardBadgeBorder,
                backgroundColor: guardBadgeBg,
                paddingLeft: 10,
                paddingRight: 10,
                paddingTop: 5,
                paddingBottom: 5,
              }}
            >
              <Text
                style={{
                  fontSize: 11.5,
                  fontWeight: "500",
                  color: guardBadgeColor,
                  numberOfLines: 1,
                }}
              >
                {returnHint}
              </Text>
            </View>
          </View>

          <View
            role="button"
            testID="video-watch-return-cta"
            accessibilityLabel={
              queueUnchanged
                ? "Return to Audio and restore previous playback"
                : "Return to Audio (queue changed, audio remains paused)"
            }
            onPress={props.onReturnToAudio}
            hoverStyle={{ opacity: 0.92 }}
            activeStyle={{ opacity: 0.82 }}
            style={{
              borderRadius: 12,
              borderCurve: "continuous",
              backgroundColor: t.tokens.accent_vivid,
              paddingLeft: 16,
              paddingRight: 16,
              paddingTop: 9,
              paddingBottom: 9,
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
              Return to Audio
            </Text>
          </View>
        </View>

        {/* 16:9 poster / video stage placeholder */}
        <View
          testID="video-watch-stage"
          style={{
            width: "100%",
            aspectRatio: 16 / 9,
            borderRadius: 18,
            borderCurve: "continuous",
            borderWidth: 1,
            borderTopColor: t.tokens.hairline_top,
            borderRightColor: t.tokens.border,
            borderBottomColor: t.tokens.border,
            borderLeftColor: t.tokens.border,
            backgroundColor: stageFallbackBg,
            overflow: "hidden",
            position: "relative",
            alignItems: "center",
            justifyContent: "center",
            boxShadow: `0px 20px 48px ${posterShadow}`,
          }}
        >
          {track?.thumbnailUrl ? (
            <Image
              src={track.thumbnailUrl}
              accessibilityLabel={`${trackTitle} video poster artwork`}
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                width: "100%",
                height: "100%",
                objectFit: "cover",
              }}
            />
          ) : (
            <View
              style={{
                alignItems: "center",
                justifyContent: "center",
                paddingLeft: 24,
                paddingRight: 24,
                gap: 6,
              }}
            >
              <Text
                style={{
                  fontSize: 15,
                  fontWeight: "600",
                  color: t.tokens.ink_active,
                  numberOfLines: 1,
                }}
              >
                {trackTitle}
              </Text>
              <Text
                style={{
                  fontSize: 12.5,
                  color: t.tokens.ink_middle,
                  numberOfLines: 2,
                }}
              >
                No poster artwork available for this stream.
              </Text>
            </View>
          )}

          {/* Top-left honest backend status pill */}
          <View
            testID="video-watch-backend-pill"
            accessibilityLabel={backendPillText}
            style={{
              position: "absolute",
              top: 14,
              left: 14,
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              borderRadius: 999,
              borderWidth: 1,
              borderColor: statusPillBorder,
              backgroundColor: statusPillBg,
              paddingLeft: 10,
              paddingRight: 10,
              paddingTop: 5,
              paddingBottom: 5,
            }}
          >
            <View
              style={{
                width: 6,
                height: 6,
                borderRadius: 3,
                backgroundColor: statusPillAccent,
              }}
            />
            <Text
              style={{
                fontSize: 11.5,
                fontWeight: "600",
                color: t.tokens.ink_active,
                numberOfLines: 1,
              }}
            >
              {backendPillText}
            </Text>
          </View>

          {/* Bottom overlay: captions + track label */}
          <View
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              bottom: 0,
              backgroundColor: stageScrimBg,
              paddingLeft: 16,
              paddingRight: 16,
              paddingTop: 12,
              paddingBottom: 14,
              gap: 8,
            }}
          >
            {props.captionsEnabled ? (
              <View
                testID="video-watch-captions-overlay"
                style={{
                  alignSelf: "flex-start",
                  borderRadius: 8,
                  borderWidth: 1,
                  borderColor: t.tokens.border,
                  backgroundColor: captionBoxBg,
                  paddingLeft: 10,
                  paddingRight: 10,
                  paddingTop: 6,
                  paddingBottom: 6,
                  maxWidth: "92%",
                }}
              >
                <Text
                  style={{
                    fontSize: 13,
                    fontWeight: "600",
                    color: t.tokens.ink_active,
                    numberOfLines: 2,
                  }}
                >
                  {captionText.length > 0
                    ? captionText
                    : "Captions enabled — no active cue yet."}
                </Text>
              </View>
            ) : null}

            <View style={{ gap: 2 }}>
              <Text
                style={{
                  fontSize: 18,
                  fontWeight: "700",
                  color: t.tokens.ink_active,
                  numberOfLines: 1,
                  textOverflow: "ellipsis",
                }}
              >
                {trackTitle}
              </Text>
              <Text
                style={{
                  fontSize: 13,
                  color: t.tokens.ink_near,
                  numberOfLines: 1,
                  textOverflow: "ellipsis",
                }}
              >
                {trackSubtitle}
              </Text>
            </View>
          </View>
        </View>

        {/* Captions toggle bar */}
        <View
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <View
              role="button"
              testID="video-watch-captions-toggle"
              accessibilityLabel={
                props.captionsEnabled ? "Disable captions" : "Enable captions"
              }
              accessibilityState={{ selected: props.captionsEnabled }}
              onPress={props.onToggleCaptions}
              hoverStyle={{
                backgroundColor: props.captionsEnabled
                  ? activeToggleBg
                  : controlHoverBg,
              }}
              activeStyle={{
                backgroundColor: props.captionsEnabled
                  ? activeToggleBg
                  : controlPressedBg,
              }}
              style={{
                borderRadius: 10,
                borderCurve: "continuous",
                borderWidth: 1,
                borderColor: props.captionsEnabled
                  ? t.tokens.accent_vivid
                  : t.tokens.border,
                backgroundColor: props.captionsEnabled
                  ? activeToggleBg
                  : controlBg,
                paddingLeft: 12,
                paddingRight: 12,
                paddingTop: 7,
                paddingBottom: 7,
              }}
            >
              <Text
                style={{
                  fontSize: 12.5,
                  fontWeight: "600",
                  color: props.captionsEnabled
                    ? t.tokens.accent_vivid
                    : t.tokens.ink_active,
                  numberOfLines: 1,
                }}
              >
                {props.captionsEnabled ? "Captions: On" : "Captions: Off"}
              </Text>
            </View>

            <Text
              style={{
                fontSize: 12,
                color: t.tokens.ink_distant,
                numberOfLines: 1,
              }}
            >
              No account cookies · no library changes
            </Text>
          </View>
        </View>

        {/* Chapters list (solid surface, zero blur inside rows) */}
        <View
          testID="video-watch-chapters"
          style={{
            borderRadius: 16,
            borderCurve: "continuous",
            borderWidth: 1,
            borderColor: t.tokens.border,
            backgroundColor: t.tokens.surface,
            overflow: "hidden",
          }}
        >
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              paddingLeft: 16,
              paddingRight: 16,
              paddingTop: 12,
              paddingBottom: 12,
              borderBottomWidth: 1,
              borderBottomColor: rowSeparator,
            }}
          >
            <Text
              style={{
                fontSize: 14,
                fontWeight: "700",
                color: t.tokens.ink_active,
                numberOfLines: 1,
              }}
            >
              Chapters
            </Text>
            <Text
              style={{
                fontSize: 12,
                color: t.tokens.ink_distant,
                numberOfLines: 1,
              }}
            >
              {chapters.length > 0 ? `${chapters.length} markers` : "No chapters"}
            </Text>
          </View>

          {chapters.length === 0 ? (
            <View
              style={{
                paddingLeft: 16,
                paddingRight: 16,
                paddingTop: 16,
                paddingBottom: 16,
              }}
            >
              <Text
                style={{
                  fontSize: 13,
                  color: t.tokens.ink_middle,
                  numberOfLines: 2,
                }}
              >
                No chapters available for this video. Chapters appear here when the
                video includes markers.
              </Text>
            </View>
          ) : (
            <View style={{ flexDirection: "column" }}>
              {chapters.map((chapter, index) => {
                const isActive = index === activeChapterIndex;
                const isLast = index === chapters.length - 1;
                return (
                  <View
                    role={props.onSelectChapter ? "button" : undefined}
                    accessibilityLabel={`Chapter ${index + 1}: ${chapter.title} at ${formatChapterRange(chapter)}`}
                    accessibilityState={{
                      selected: isActive,
                      disabled: !props.onSelectChapter,
                    }}
                    onPress={
                      props.onSelectChapter
                        ? () => {
                            props.onSelectChapter?.(chapter, index);
                          }
                        : undefined
                    }
                    hoverStyle={
                      props.onSelectChapter
                        ? {
                            backgroundColor: isActive ? rowActiveBg : rowHoverBg,
                          }
                        : undefined
                    }
                    activeStyle={
                      props.onSelectChapter
                        ? {
                            backgroundColor: rowActiveBg,
                          }
                        : undefined
                    }
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 12,
                      paddingLeft: 16,
                      paddingRight: 16,
                      paddingTop: 11,
                      paddingBottom: 11,
                      backgroundColor: isActive ? rowActiveBg : "transparent",
                      borderBottomWidth: isLast ? 0 : 1,
                      borderBottomColor: rowSeparator,
                    }}
                  >
                    <View
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 10,
                        flex: 1,
                        minWidth: 0,
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 12,
                          fontWeight: isActive ? "700" : "500",
                          color: isActive
                            ? t.tokens.accent_vivid
                            : t.tokens.ink_distant,
                          width: 24,
                          numberOfLines: 1,
                        }}
                      >
                        {`${index + 1}.`}
                      </Text>
                      <Text
                        style={{
                          fontSize: 13.5,
                          fontWeight: isActive ? "600" : "500",
                          color: isActive
                            ? t.tokens.ink_active
                            : t.tokens.ink_near,
                          flex: 1,
                          minWidth: 0,
                          numberOfLines: 1,
                          textOverflow: "ellipsis",
                        }}
                      >
                        {chapter.title}
                      </Text>
                    </View>
                    <Text
                      style={{
                        fontSize: 12,
                        fontWeight: isActive ? "600" : "500",
                        color: isActive
                          ? t.tokens.accent_vivid
                          : t.tokens.ink_middle,
                        numberOfLines: 1,
                      }}
                    >
                      {formatChapterRange(chapter)}
                    </Text>
                  </View>
                );
              })}
            </View>
          )}
        </View>
      </View>
    </Scroll>
  );
}
