// Music Video Watch View & Song/Video Mode toggle for Preet desktop.
// Zero raw hex literals; semantic tokens only. ZERO blur inside virtual/list rows.
// Clean fallback when video stream is unavailable or errored.

import { effect, Image, Scroll, signal, Text, View, Video, WebView, type KeyEvent } from "nsh";
import { parseColorToRgba } from "../../kawarp_shader";
import { fetchVideoStreamUrl } from "../../ytmusic_live";
import type { SkipSegment } from "../../api/sponsorblock_ryd";
import type { ResolvedTheme } from "../../themes";
import { PreetIcon } from "../icons/PreetIcons";
import type { LayoutMode } from "../v1_props";
import {
  buildPlaybackSpeedOptions,
  cycleVideoQuality,
  DEFAULT_PLAYBACK_RATE,
  formatVideoDuration,
  formatViewCount,
  getSponsorBlockStatusLabel,
  handleChapterJumpKey,
  partitionRelatedVideos,
  resolvePlaybackSpeedState,
  resolveVideoFallback,
  stepPlaybackRate,
  VIDEO_QUALITY_LABELS,
  type MediaPlaybackMode,
  type RelatedVideoItem,
  type VideoMetadata,
  type VideoPrefs,
  type VideoQuality,
  type VideoRailTab,
  type VideoStreamStatus,
  type WatchChapter,
} from "./video_model";
import { ChaptersBar } from "./ChaptersBar";
import { CommentsPanel, type CommentSortMode, type CommentsPanelComment } from "./CommentsPanel";
import { DescriptionSheet } from "./DescriptionSheet";
import {
  acceptNotifiedSponsorBlockSegment,
  createSponsorBlockLoopState,
  dismissSponsorBlockBanner,
  stepSponsorBlockLoop,
  undoSponsorBlockSkip,
  type SponsorBlockLoopResult,
  type SponsorBlockLoopState,
  type SponsorBlockModeMap,
} from "./sponsorblock_loop";

const singleLine = {
  overflow: "hidden",
  textOverflow: "ellipsis",
} as const;

interface RydStatsLike {
  readonly likes: number;
  readonly dislikes: number;
  readonly rating: number;
}

/**
 * Formats a vote count compactly (1234 -> "1.2K", 2500000 -> "2.5M").
 * Local pure helper so this view stays self-contained.
 */
function formatCompactVoteCount(count: number): string {
  if (typeof count !== "number" || !Number.isFinite(count) || count <= 0) return "0";
  if (count >= 1_000_000_000) {
    const value = count / 1_000_000_000;
    return `${value >= 10 ? Math.round(value) : value.toFixed(1).replace(/\.0$/, "")}B`;
  }
  if (count >= 1_000_000) {
    const value = count / 1_000_000;
    return `${value >= 10 ? Math.round(value) : value.toFixed(1).replace(/\.0$/, "")}M`;
  }
  if (count >= 1_000) {
    const value = count / 1_000;
    return `${value >= 10 ? Math.round(value) : value.toFixed(1).replace(/\.0$/, "")}K`;
  }
  return `${Math.floor(count)}`;
}

/**
 * Compact read-only RYD summary, e.g. "12.4K · 340 · 97%".
 * Uses the like share when votes exist, otherwise falls back to the 0..5 rating.
 */
function formatRydSummary(stats: RydStatsLike): string {
  const likes = Number.isFinite(stats.likes) && stats.likes > 0 ? stats.likes : 0;
  const dislikes = Number.isFinite(stats.dislikes) && stats.dislikes > 0 ? stats.dislikes : 0;
  const total = likes + dislikes;
  const rating = Number.isFinite(stats.rating)
    ? Math.min(5, Math.max(0, stats.rating))
    : 0;
  const rawPercent = total > 0 ? (likes / total) * 100 : (rating / 5) * 100;
  const percent = Math.min(100, Math.max(0, Math.round(rawPercent)));
  return `${formatCompactVoteCount(likes)} · ${formatCompactVoteCount(dislikes)} · ${percent}%`;
}

export interface MusicVideoViewProps {
  readonly theme: ResolvedTheme;
  readonly mode: LayoutMode;
  readonly video: VideoMetadata;
  readonly mediaMode: MediaPlaybackMode;
  readonly streamStatus: VideoStreamStatus;
  readonly unavailableReason?: string | null;
  readonly offline?: boolean;
  readonly isPlaying: boolean;
  readonly prefs: VideoPrefs;
  readonly availableQualities?: readonly VideoQuality[];
  readonly relatedVideos: readonly RelatedVideoItem[];
  readonly upNextVideos: readonly RelatedVideoItem[];
  readonly activeVideoId?: string | null;
  readonly onBack: () => void;
  readonly onToggleMediaMode: (nextMode: MediaPlaybackMode) => void;
  readonly onRetryVideo: () => void;
  readonly onPlayPause: () => void;
  readonly onToggleLike: () => void;
  readonly onToggleSubscribe: () => void;
  readonly onToggleSave: () => void;
  readonly onShare: () => void;
  readonly onStartRadio: () => void;
  readonly onOpenArtist: (artist: string, artistId?: string) => void;
  readonly onQualityChange: (quality: VideoQuality) => void;
  readonly onToggleCaptions: () => void;
  readonly onToggleSponsorBlock: () => void;
  readonly onOpenVideoSettings: () => void;
  readonly onSelectVideo: (item: RelatedVideoItem) => void;
  readonly onPlayNextVideo: (item: RelatedVideoItem) => void;
  readonly skipBanner?: {
    readonly message: string;
    readonly undoFromMs: number;
    readonly segmentUuid?: string;
  } | null;
  readonly onUndoSkip?: (undoFromMs: number, segmentUuid?: string) => void;
  readonly onDismissSkipBanner?: () => void;
  readonly sponsorBlockSegments?: readonly SkipSegment[];
  readonly sponsorBlockModes?: SponsorBlockModeMap;
  readonly sponsorBlockHysteresisMs?: number;
  readonly onSponsorBlockSkip?: (result: SponsorBlockLoopResult) => void;
  readonly onSponsorBlockNotify?: (result: SponsorBlockLoopResult) => void;
  readonly onSponsorBlockUndo?: (seekToMs: number, segmentUuid?: string) => void;
  readonly onJumpChapter?: (chapter: WatchChapter) => void;
  readonly rydStats?: {
    readonly likes: number;
    readonly dislikes: number;
    readonly rating: number;
  } | null;
  readonly rydEnabled?: boolean;
  readonly positionMs?: number;
  readonly fallbackNotice?: string | null;
  readonly chapters?: readonly WatchChapter[];
  readonly onSeekTimestamp?: (ms: number) => void;
  readonly onOpenExternalUrl?: (url: string) => void;
  readonly playbackRate?: number;
  readonly preservePitch?: boolean;
  readonly onPlaybackRateChange?: (rate: number) => void;
  readonly onTogglePreservePitch?: () => void;
  readonly comments?: readonly CommentsPanelComment[];
  readonly commentSortMode?: CommentSortMode;
  readonly commentsLoading?: boolean;
  readonly commentsLoadingMore?: boolean;
  readonly commentsError?: string | null;
  readonly commentsHasMore?: boolean;
  readonly commentsTotalCount?: number;
  readonly expandedReplyIds?: readonly string[];
  readonly loadingReplyIds?: readonly string[];
  readonly onCommentSortChange?: (sort: CommentSortMode) => void;
  readonly onLoadMoreComments?: () => void;
  readonly onToggleCommentReplies?: (commentId: string, continuation?: string) => void;
  readonly onRetryComments?: () => void;
}

export function MusicVideoView(props: MusicVideoViewProps) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const railTab = signal<VideoRailTab>("related");
  const descriptionOpen = signal(false);
  const speedMenuOpen = signal(false);
  const resolvedVideoUrl = signal<string | null>(null);
  const videoError = signal(false);
  const sponsorLoopState = signal<SponsorBlockLoopState>(createSponsorBlockLoopState());
  const notifyToast = signal<{ readonly message: string; readonly segment: SkipSegment } | null>(
    null,
  );
  let lastLoopVideoId = props.video.videoId;

  effect(() => {
    const vid = props.video.videoId;
    const wantVideo = props.mediaMode === "video";
    videoError.set(false);
    if (!wantVideo || !vid) {
      resolvedVideoUrl.set(null);
      return;
    }
    let cancelled = false;
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    resolvedVideoUrl.set(null);
    void fetchVideoStreamUrl(vid, ctrl?.signal)
      .then((url) => {
        if (!cancelled) resolvedVideoUrl.set(url);
      })
      .catch(() => {
        if (!cancelled) videoError.set(true);
      });
    return () => {
      cancelled = true;
      try {
        ctrl?.abort();
      } catch {
        // Ignore.
      }
    };
  });

  effect(() => {
    const currentVideoId = props.video.videoId;
    if (currentVideoId !== lastLoopVideoId) {
      lastLoopVideoId = currentVideoId;
      sponsorLoopState.set(createSponsorBlockLoopState());
      notifyToast.set(null);
      return;
    }

    const segments = props.sponsorBlockSegments;
    if (!Array.isArray(segments) || segments.length === 0) return;

    const currentState = sponsorLoopState();
    const result = stepSponsorBlockLoop(currentState, props.positionMs ?? 0, segments, {
      enabled: props.prefs.sponsorBlockEnabled,
      modes: props.sponsorBlockModes,
      hysteresisMs: props.sponsorBlockHysteresisMs,
    });

    if (result.state !== currentState) {
      sponsorLoopState.set(result.state);
    }

    if (result.action === "skip" && result.seekToMs !== null) {
      notifyToast.set(null);
      props.onSponsorBlockSkip?.(result);
      props.onSeekTimestamp?.(result.seekToMs);
    } else if (result.action === "notify" && result.segment !== null && result.message !== null) {
      notifyToast.set({ message: result.message, segment: result.segment });
      props.onSponsorBlockNotify?.(result);
    }
  });

  const isCompact = props.mode === "compact";
  const fallback = resolveVideoFallback({
    requestedMode: props.mediaMode,
    streamStatus: props.streamStatus,
    unavailableReason: props.unavailableReason,
    offline: props.offline,
  });

  const partitioned = partitionRelatedVideos(
    props.relatedVideos,
    props.upNextVideos,
    props.video.videoId,
  );

  const viewsLabel = formatViewCount(props.video.viewCount);
  const qualityLabel = VIDEO_QUALITY_LABELS[props.prefs.quality] ?? "Auto";
  const sponsorLabel = getSponsorBlockStatusLabel(props.prefs);
  const speedState = resolvePlaybackSpeedState(
    props.playbackRate ?? props.prefs.playbackRate,
    props.preservePitch ?? props.prefs.preservePitch,
  );
  const speedOptions = buildPlaybackSpeedOptions(speedState.rate);
  const hasControlledSkipBanner = props.skipBanner != null;
  const activeSkipBanner = hasControlledSkipBanner
    ? props.skipBanner
    : sponsorLoopState().activeBanner;
  const activeNotifyToast = activeSkipBanner == null ? notifyToast() : null;
  const fallbackNotice =
    typeof props.fallbackNotice === "string" && props.fallbackNotice.trim().length > 0
      ? props.fallbackNotice.trim()
      : null;
  const hasDescription =
    typeof props.video.description === "string" && props.video.description.trim().length > 0;
  const hasChapters = Array.isArray(props.chapters) && props.chapters.length > 0;
  const rydStats = props.rydEnabled !== false ? (props.rydStats ?? null) : null;
  const rydSummary = rydStats != null ? formatRydSummary(rydStats) : "";

  const handleUndoSkip = () => {
    const banner = activeSkipBanner;
    if (banner == null) return;
    if (hasControlledSkipBanner) {
      props.onUndoSkip?.(banner.undoFromMs, banner.segmentUuid);
      props.onSponsorBlockUndo?.(banner.undoFromMs, banner.segmentUuid);
      return;
    }
    const undone = undoSponsorBlockSkip(sponsorLoopState());
    sponsorLoopState.set(undone.state);
    if (undone.seekToMs !== null) {
      props.onSeekTimestamp?.(undone.seekToMs);
      props.onUndoSkip?.(undone.seekToMs, banner.segmentUuid);
      props.onSponsorBlockUndo?.(undone.seekToMs, banner.segmentUuid);
    }
  };

  const handleDismissSkipBanner = () => {
    if (!hasControlledSkipBanner) {
      sponsorLoopState.set(dismissSponsorBlockBanner(sponsorLoopState()));
    }
    props.onDismissSkipBanner?.();
  };

  const handleAcceptNotify = () => {
    const toast = notifyToast();
    if (toast === null) return;
    notifyToast.set(null);
    const result = acceptNotifiedSponsorBlockSegment(sponsorLoopState(), toast.segment);
    sponsorLoopState.set(result.state);
    if (result.seekToMs !== null) {
      props.onSponsorBlockSkip?.(result);
      props.onSeekTimestamp?.(result.seekToMs);
    }
  };

  const handleDismissNotify = () => {
    notifyToast.set(null);
  };

  const handleWatchKeyDown = (event: KeyEvent) => {
    const key = typeof event?.key === "string" ? event.key : "";
    const modifiers = event?.modifiers;
    if (
      key === "Escape" &&
      !modifiers?.control &&
      !modifiers?.alt &&
      !modifiers?.platform
    ) {
      if (descriptionOpen()) {
        (event as { preventDefault?: () => void })?.preventDefault?.();
        descriptionOpen.set(false);
        return;
      }
      if (speedMenuOpen()) {
        (event as { preventDefault?: () => void })?.preventDefault?.();
        speedMenuOpen.set(false);
        return;
      }
    }

    const targetChapter = handleChapterJumpKey(
      key,
      props.chapters ?? [],
      props.positionMs ?? 0,
      modifiers,
    );
    if (targetChapter !== null) {
      (event as { preventDefault?: () => void })?.preventDefault?.();
      props.onSeekTimestamp?.(targetChapter.startMs);
      props.onJumpChapter?.(targetChapter);
    }
  };

  const focusRing = () => ({
    outlineWidth: 2,
    outlineColor: t.tokens.focus,
    outlineStyle: "solid" as const,
    outlineOffset: 2,
  });
  const glassBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.06 : 0.05);
  const glassHoverBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.11 : 0.08);
  const glassBorder = parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.08);
  const pillHoverStyle = { opacity: 0.94 };
  const pillActiveStyle = { opacity: 0.84 };

  const actionButtonStyle = (active: boolean) => ({
    flexDirection: "row" as const,
    alignItems: "center" as const,
    justifyContent: "center" as const,
    minHeight: 44,
    minWidth: 44,
    gap: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: active ? t.tokens.accent_vivid : glassBorder,
    backgroundColor: active
      ? parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.2 : 0.14)
      : glassBg,
    paddingLeft: 14,
    paddingRight: 14,
    paddingTop: 8,
    paddingBottom: 8,
  });
  const prefPillStyle = (active: boolean) => ({
    flexDirection: "row" as const,
    alignItems: "center" as const,
    justifyContent: "center" as const,
    minHeight: 44,
    minWidth: 44,
    gap: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: active ? t.tokens.accent_vivid : glassBorder,
    backgroundColor: active
      ? parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.2 : 0.14)
      : glassBg,
    paddingLeft: 12,
    paddingRight: 12,
    paddingTop: 7,
    paddingBottom: 7,
  });

  const renderMediaStage = () => {
    const showVideoSurface =
      props.mediaMode === "video" &&
      !videoError() &&
      resolvedVideoUrl() !== null;
    const showFallback = fallback.showFallbackBanner;

    return (
      <View
        testID="music-video-stage"
        style={{
          width: "100%",
          aspectRatio: 16 / 9,
          borderRadius: isCompact ? 14 : 18,
          overflow: "hidden",
          borderWidth: 1,
          borderColor: t.tokens.border,
          backgroundColor: t.tokens.foundation,
          alignItems: "center",
          justifyContent: "center",
          position: "relative",
        }}
      >
        {/* Artwork poster / backing surface */}
        <If when={!showVideoSurface && typeof props.video.artworkUrl === "string" && props.video.artworkUrl.length > 0}>
          <Image
            src={props.video.artworkUrl as string}
            accessibilityLabel={`${props.video.title} artwork`}
            style={{
              position: "absolute",
              top: 0,
              right: 0,
              bottom: 0,
              left: 0,
              width: "100%",
              height: "100%",
              objectFit: "cover",
              opacity: showFallback ? 0.25 : props.mediaMode === "audio" ? 0.92 : 0.72,
            }}
          />
        </If>

        {/* Native cross-platform video surface (direct MP4 or YouTube embed fallback) */}
        <If when={showVideoSurface}>
          <Video
            src={resolvedVideoUrl() as string}
            poster={typeof props.video.artworkUrl === "string" ? props.video.artworkUrl : undefined}
            paused={false}
            controls={true}
            volume={1}
            rate={speedState.rate}
            onError={() => videoError.set(true)}
            style={{
              position: "absolute",
              top: 0,
              right: 0,
              bottom: 0,
              left: 0,
              width: "100%",
              height: "100%",
            }}
          />
        </If>
        <If when={props.mediaMode === "video" && !showVideoSurface && Boolean(props.video.videoId)}>
          <WebView
            src={`https://www.youtube.com/embed/${encodeURIComponent(props.video.videoId)}?autoplay=1&playsinline=1&rel=0&modestbranding=1`}
            javaScriptEnabled={true}
            scrollable={false}
            style={{
              position: "absolute",
              top: 0,
              right: 0,
              bottom: 0,
              left: 0,
              width: "100%",
              height: "100%",
            }}
          />
        </If>

        {/* Subtle foundation scrim for crisp badge/CTA readability */}
        <If when={!showVideoSurface}>
          <View
            style={{
              position: "absolute",
              top: 0,
              right: 0,
              bottom: 0,
              left: 0,
              backgroundColor: parseColorToRgba(
                t.tokens.foundation,
                showFallback ? 0.78 : 0.34,
              ),
              pointerEvents: "none",
            }}
          />
        </If>

        {/* Top-left mode badge */}
        <View
          style={{
            position: "absolute",
            top: 12,
            left: 12,
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            borderRadius: 9,
            borderWidth: 1,
            borderColor: t.tokens.border,
            backgroundColor: parseColorToRgba(t.tokens.foundation, isDark ? 0.84 : 0.92),
            paddingLeft: 10,
            paddingRight: 10,
            paddingTop: 5,
            paddingBottom: 5,
          }}
        >
          <PreetIcon
            name={props.mediaMode === "video" && !showFallback ? "video" : "music"}
            size={12}
            color={t.tokens.accent_vivid}
          />
          <Text style={{ fontSize: 11, fontWeight: "700", color: t.tokens.ink_active }}>
            {fallback.badge}
          </Text>
        </View>

        {/* Top-right captions / SponsorBlock indicators */}
        <View
          style={{
            position: "absolute",
            top: 12,
            right: 12,
            flexDirection: "row",
            alignItems: "center",
            gap: 5,
          }}
        >
          <If when={props.prefs.captionsEnabled}>
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 5,
                borderRadius: 8,
                backgroundColor: parseColorToRgba(t.tokens.foundation, isDark ? 0.84 : 0.92),
                borderWidth: 1,
                borderColor: t.tokens.border,
                paddingLeft: 8,
                paddingRight: 8,
                paddingTop: 4,
                paddingBottom: 4,
              }}
            >
              <PreetIcon name="captions" size={11} color={t.tokens.ink_active} />
              <Text style={{ fontSize: 10, fontWeight: "700", color: t.tokens.ink_active }}>
                {props.prefs.captionsLang.toUpperCase()}
              </Text>
            </View>
          </If>
          <If when={props.prefs.sponsorBlockEnabled}>
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 5,
                borderRadius: 8,
                backgroundColor: parseColorToRgba(t.tokens.foundation, isDark ? 0.84 : 0.92),
                borderWidth: 1,
                borderColor: t.tokens.border,
                paddingLeft: 8,
                paddingRight: 8,
                paddingTop: 4,
                paddingBottom: 4,
              }}
            >
              <PreetIcon name="shield" size={11} color={t.tokens.accent_vivid} />
              <Text style={{ fontSize: 10, fontWeight: "700", color: t.tokens.ink_active }}>
                SB
              </Text>
            </View>
          </If>
        </View>

        {/* Center state: fallback card vs play/pause control */}
        {showFallback ? (
          <View
            testID="music-video-fallback"
            style={{
              maxWidth: 420,
              padding: 20,
              alignItems: "center",
              gap: 10,
            }}
          >
            <PreetIcon name="alert_circle" size={28} color={t.tokens.accent_vivid} />
            <Text
              style={{
                fontSize: 15,
                fontWeight: "700",
                color: t.tokens.ink_active,
                textAlign: "center",
              }}
            >
              {fallback.badge}
            </Text>
            <Text
              style={{
                fontSize: 12,
                color: t.tokens.ink_near,
                textAlign: "center",
              }}
            >
              {fallback.reason}
            </Text>
            <View style={{ flexDirection: "row", gap: 8, marginTop: 4 }}>
              <View
                testID="music-video-fallback-audio"
                role="button"
                accessibilityLabel="Switch to Song mode"
                onPress={() => props.onToggleMediaMode("audio")}
                hoverStyle={pillHoverStyle}
                activeStyle={pillActiveStyle}
                focusVisibleStyle={focusRing()}
                style={{
                  minHeight: 44,
                  minWidth: 44,
                  borderRadius: 999,
                  backgroundColor: t.tokens.accent_vivid,
                  paddingLeft: 14,
                  paddingRight: 14,
                  paddingTop: 8,
                  paddingBottom: 8,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Text style={{ fontSize: 12, fontWeight: "700", color: t.tokens.on_accent }}>
                  Switch to Song
                </Text>
              </View>
              <If when={fallback.canRetry}>
                <View
                  testID="music-video-fallback-retry"
                  role="button"
                  accessibilityLabel="Retry video stream"
                  onPress={() => props.onRetryVideo()}
                  hoverStyle={pillHoverStyle}
                  activeStyle={pillActiveStyle}
                  focusVisibleStyle={focusRing()}
                  style={{
                    minHeight: 44,
                    minWidth: 44,
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: glassBorder,
                    backgroundColor: glassBg,
                    paddingLeft: 14,
                    paddingRight: 14,
                    paddingTop: 8,
                    paddingBottom: 8,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_active }}>
                    Retry Video
                  </Text>
                </View>
              </If>
            </View>
          </View>
        ) : props.streamStatus === "loading" && props.mediaMode === "video" ? (
          <View
            testID="music-video-loading-pill"
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 10,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: t.tokens.border,
              backgroundColor: parseColorToRgba(t.tokens.foundation, isDark ? 0.82 : 0.92),
              paddingLeft: 14,
              paddingRight: 14,
              paddingTop: 10,
              paddingBottom: 10,
            }}
          >
            <PreetIcon name="video" size={16} color={t.tokens.accent_vivid} />
            <View style={{ gap: 2 }}>
              <Text style={{ fontSize: 13, fontWeight: "700", color: t.tokens.ink_active }}>
                Preparing video stream…
              </Text>
              <Text style={{ fontSize: 11, color: t.tokens.ink_middle }}>
                Pulling the best available quality
              </Text>
            </View>
            <View
              testID="music-video-loading-audio-escape"
              role="button"
              accessibilityLabel="Switch to Song mode"
              onPress={() => props.onToggleMediaMode("audio")}
              hoverStyle={pillHoverStyle}
              activeStyle={pillActiveStyle}
              focusVisibleStyle={focusRing()}
              style={{
                minHeight: 44,
                minWidth: 44,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: glassBorder,
                backgroundColor: glassBg,
                paddingLeft: 12,
                paddingRight: 12,
                paddingTop: 5,
                paddingBottom: 5,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text style={{ fontSize: 11, fontWeight: "700", color: t.tokens.accent_vivid }}>
                Switch to Song
              </Text>
            </View>
          </View>
        ) : (
          <View
            testID="music-video-play-toggle"
            role="button"
            accessibilityLabel={props.isPlaying ? "Pause" : "Play"}
            onPress={() => props.onPlayPause()}
            hoverStyle={{ opacity: 0.92 }}
            activeStyle={pillActiveStyle}
            focusVisibleStyle={focusRing()}
            style={{
              width: 64,
              height: 64,
              borderRadius: 32,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: parseColorToRgba(t.tokens.foundation, isDark ? 0.78 : 0.88),
              borderWidth: 1,
              borderColor: parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.45 : 0.35),
            }}
          >
            <PreetIcon
              name={props.isPlaying ? "pause" : "play"}
              size={24}
              color={t.tokens.ink_active}
              filled={true}
            />
          </View>
        )}

        {/* Bottom-right duration chip */}
        <If when={typeof props.video.durationMs === "number" && props.video.durationMs > 0}>
          <View
            style={{
              position: "absolute",
              right: 12,
              bottom: 12,
              borderRadius: 7,
              backgroundColor: parseColorToRgba(t.tokens.foundation, isDark ? 0.86 : 0.92),
              paddingLeft: 8,
              paddingRight: 8,
              paddingTop: 4,
              paddingBottom: 4,
            }}
          >
            <Text
              style={{
                fontSize: 11,
                fontWeight: "600",
                color: t.tokens.ink_active,
                fontVariant: ["tabular-nums"],
              }}
            >
              {formatVideoDuration(props.video.durationMs)}
            </Text>
          </View>
        </If>

        {/* Non-intrusive SponsorBlock skip-undo / notify pill, anchored bottom-left */}
        {activeSkipBanner != null ? (
          <View
            testID="music-video-skip-banner"
            style={{
              position: "absolute",
              left: 12,
              bottom: 12,
              maxWidth: "68%",
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: glassBorder,
              backgroundColor: parseColorToRgba(t.tokens.foundation, isDark ? 0.86 : 0.92),
              paddingLeft: 10,
              paddingRight: 8,
              paddingTop: 3,
              paddingBottom: 3,
            }}
          >
            <PreetIcon name="shield" size={12} color={t.tokens.accent_vivid} />
            <Text
              style={{
                flexShrink: 1,
                fontSize: 11,
                fontWeight: "700",
                color: t.tokens.ink_active,
                ...singleLine,
              }}
            >
              {activeSkipBanner.message}
            </Text>
            <View
              testID="music-video-skip-undo-btn"
              role="button"
              accessibilityLabel="Undo skip"
              onPress={handleUndoSkip}
              hoverStyle={pillHoverStyle}
              activeStyle={pillActiveStyle}
              focusVisibleStyle={focusRing()}
              style={{
                minHeight: 44,
                minWidth: 44,
                alignItems: "center",
                justifyContent: "center",
                borderRadius: 999,
                borderWidth: 1,
                borderColor: glassBorder,
                backgroundColor: glassBg,
                paddingLeft: 12,
                paddingRight: 12,
              }}
            >
              <Text style={{ fontSize: 11, fontWeight: "700", color: t.tokens.accent_vivid }}>
                Undo
              </Text>
            </View>
            <View
              testID="music-video-skip-dismiss-btn"
              role="button"
              accessibilityLabel="Dismiss skip notice"
              onPress={handleDismissSkipBanner}
              hoverStyle={pillHoverStyle}
              activeStyle={pillActiveStyle}
              focusVisibleStyle={focusRing()}
              style={{
                minHeight: 44,
                minWidth: 44,
                alignItems: "center",
                justifyContent: "center",
                borderRadius: 12,
              }}
            >
              <PreetIcon name="close" size={12} color={t.tokens.ink_near} />
            </View>
          </View>
        ) : activeNotifyToast != null ? (
          <View
            testID="music-video-notify-banner"
            style={{
              position: "absolute",
              left: 12,
              bottom: 12,
              maxWidth: "68%",
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: glassBorder,
              backgroundColor: parseColorToRgba(t.tokens.foundation, isDark ? 0.86 : 0.92),
              paddingLeft: 10,
              paddingRight: 8,
              paddingTop: 3,
              paddingBottom: 3,
            }}
          >
            <PreetIcon name="shield" size={12} color={t.tokens.accent_vivid} />
            <Text
              style={{
                flexShrink: 1,
                fontSize: 11,
                fontWeight: "700",
                color: t.tokens.ink_active,
                ...singleLine,
              }}
            >
              {activeNotifyToast.message}
            </Text>
            <View
              testID="music-video-notify-skip-btn"
              role="button"
              accessibilityLabel="Skip notified segment"
              onPress={handleAcceptNotify}
              hoverStyle={pillHoverStyle}
              activeStyle={pillActiveStyle}
              focusVisibleStyle={focusRing()}
              style={{
                minHeight: 44,
                minWidth: 44,
                alignItems: "center",
                justifyContent: "center",
                borderRadius: 999,
                borderWidth: 1,
                borderColor: glassBorder,
                backgroundColor: glassBg,
                paddingLeft: 12,
                paddingRight: 12,
              }}
            >
              <Text style={{ fontSize: 11, fontWeight: "700", color: t.tokens.accent_vivid }}>
                Skip
              </Text>
            </View>
            <View
              testID="music-video-notify-dismiss-btn"
              role="button"
              accessibilityLabel="Dismiss segment notice"
              onPress={handleDismissNotify}
              hoverStyle={pillHoverStyle}
              activeStyle={pillActiveStyle}
              focusVisibleStyle={focusRing()}
              style={{
                minHeight: 44,
                minWidth: 44,
                alignItems: "center",
                justifyContent: "center",
                borderRadius: 12,
              }}
            >
              <PreetIcon name="close" size={12} color={t.tokens.ink_near} />
            </View>
          </View>
        ) : null}
      </View>
    );
  };

  const renderRailRow = (item: RelatedVideoItem, isUpNext: boolean) => {
    const isActive = props.activeVideoId === item.videoId;
    const itemViews = formatViewCount(item.viewCount);
    return (
      <View
        testID={`video-rail-item-${item.videoId}`}
        role="button"
        accessibilityLabel={`Play ${item.title} by ${item.artist}`}
        onPress={() => props.onSelectVideo(item)}
        hoverStyle={{ backgroundColor: parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.12 : 0.08) }}
        activeStyle={pillActiveStyle}
        focusVisibleStyle={focusRing()}
        style={{
          flexDirection: "row",
          alignItems: "center",
          minHeight: 44,
          gap: 10,
          borderRadius: 12,
          padding: 8,
          borderWidth: 1,
          borderColor: isActive
            ? parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.5 : 0.35)
            : "transparent",
          backgroundColor: isActive
            ? parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.14 : 0.09)
            : glassBg,
        }}
      >
        <View
          style={{
            width: 80,
            height: 45,
            borderRadius: 8,
            overflow: "hidden",
            backgroundColor: glassBg,
            borderWidth: 1,
            borderColor: glassBorder,
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
            position: "relative",
          }}
        >
          {item.artworkUrl ? (
            <Image
              src={item.artworkUrl}
              accessibilityLabel={`${item.title} thumbnail`}
              style={{ width: 80, height: 45, objectFit: "cover" }}
            />
          ) : (
            <PreetIcon name="video" size={16} color={t.tokens.ink_distant} />
          )}
          <If when={typeof item.durationMs === "number" && item.durationMs > 0}>
            <View
              style={{
                position: "absolute",
                right: 3,
                bottom: 3,
                borderRadius: 4,
                backgroundColor: parseColorToRgba(t.tokens.foundation, 0.86),
                paddingLeft: 4,
                paddingRight: 4,
                paddingTop: 1,
                paddingBottom: 1,
              }}
            >
              <Text
                style={{
                  fontSize: 9,
                  fontWeight: "700",
                  color: t.tokens.ink_active,
                  fontVariant: ["tabular-nums"],
                }}
              >
                {formatVideoDuration(item.durationMs)}
              </Text>
            </View>
          </If>
        </View>

        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <If when={isActive}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
              <PreetIcon name="play" size={9} color={t.tokens.accent_vivid} filled={true} />
              <Text
                style={{
                  fontSize: 9,
                  fontWeight: "800",
                  color: t.tokens.accent_vivid,
                }}
              >
                NOW PLAYING
              </Text>
            </View>
          </If>
          <Text
            style={{
              fontSize: 13,
              fontWeight: isActive ? "700" : "600",
              color: t.tokens.ink_active,
              ...singleLine,
            }}
          >
            {item.title}
          </Text>
          <Text
            style={{
              fontSize: 11,
              color: t.tokens.ink_middle,
              fontVariant: ["tabular-nums"],
              ...singleLine,
            }}
          >
            {item.artist}
            {itemViews ? ` · ${itemViews}` : ""}
          </Text>
        </View>

        <If when={!isUpNext}>
          <View
            testID={`video-play-next-${item.videoId}`}
            role="button"
            accessibilityLabel={`Play ${item.title} next`}
            onPress={(event) => {
              const stop = (event as { stopPropagation?: () => void })?.stopPropagation;
              if (typeof stop === "function") stop();
              props.onPlayNextVideo(item);
            }}
            hoverStyle={{ backgroundColor: parseColorToRgba(t.tokens.accent_vivid, 0.16) }}
            activeStyle={pillActiveStyle}
            focusVisibleStyle={focusRing()}
            style={{
              minWidth: 44,
              minHeight: 44,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: glassBorder,
              backgroundColor: glassBg,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <PreetIcon name="plus" size={13} color={t.tokens.ink_near} />
          </View>
        </If>
      </View>
    );
  };

  const renderRail = () => {
    const activeTab = railTab();
    const list = activeTab === "related" ? partitioned.related : partitioned.upNext;
    const railTabs: Array<{ id: VideoRailTab; label: string }> = [
      { id: "related", label: `Related (${partitioned.related.length})` },
      { id: "up_next", label: `Up Next (${partitioned.upNext.length})` },
      { id: "details", label: "Details" },
    ];

    return (
      <View
        testID="music-video-rail"
        style={{
          width: isCompact ? "100%" : 340,
          flexShrink: 0,
          gap: 10,
        }}
      >
        {/* Tab selector */}
        <View
          style={{
            flexDirection: "row",
            gap: 4,
            padding: 4,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: glassBorder,
            backgroundColor: glassBg,
          }}
        >
          <Each of={railTabs} key={(tab) => tab.id}>
            {(tab) => {
              const active = activeTab === tab().id;
              return (
                <View
                  testID={`video-rail-tab-${tab().id}`}
                  role="tab"
                  accessibilityLabel={tab().label}
                  accessibilityState={{ selected: active }}
                  onPress={() => railTab.set(tab().id)}
                  hoverStyle={{ backgroundColor: glassHoverBg }}
                  activeStyle={pillActiveStyle}
                  focusVisibleStyle={focusRing()}
                  style={{
                    flex: 1,
                    minHeight: 44,
                    minWidth: 44,
                    borderRadius: 9,
                    paddingTop: 6,
                    paddingBottom: 6,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: active ? glassHoverBg : "transparent",
                    borderWidth: 1,
                    borderColor: active ? glassBorder : "transparent",
                  }}
                >
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: active ? "700" : "600",
                      color: active ? t.tokens.ink_active : t.tokens.ink_distant,
                      ...singleLine,
                    }}
                  >
                    {tab().label}
                  </Text>
                </View>
              );
            }}
          </Each>
        </View>

        {activeTab === "details" ? (
          <View
            testID="music-video-details"
            style={{
              borderRadius: 14,
              borderWidth: 1,
              borderColor: glassBorder,
              backgroundColor: glassBg,
              padding: 16,
              gap: 12,
            }}
          >
            <Text style={{ fontSize: 13, fontWeight: "700", color: t.tokens.ink_active }}>
              About this video
            </Text>
            <Text style={{ fontSize: 12, color: t.tokens.ink_near, lineHeight: 18 }}>
              {props.video.description && props.video.description.trim().length > 0
                ? props.video.description
                : `${props.video.title} by ${props.video.artist}.`}
            </Text>
            <View
              style={{
                borderTopWidth: 1,
                borderTopColor: t.tokens.border,
                paddingTop: 10,
                gap: 6,
              }}
            >
              <Text style={{ fontSize: 11, color: t.tokens.ink_middle }}>
                Quality: {qualityLabel}
              </Text>
              <Text style={{ fontSize: 11, color: t.tokens.ink_middle }}>
                Captions: {props.prefs.captionsEnabled ? `On (${props.prefs.captionsLang.toUpperCase()})` : "Off"}
              </Text>
              <Text style={{ fontSize: 11, color: t.tokens.ink_middle }}>
                {sponsorLabel}
              </Text>
            </View>
            <View
              testID="music-video-open-settings"
              role="button"
              accessibilityLabel="Open video settings"
              onPress={() => props.onOpenVideoSettings()}
              hoverStyle={pillHoverStyle}
              activeStyle={pillActiveStyle}
              focusVisibleStyle={focusRing()}
              style={{
                minHeight: 44,
                minWidth: 44,
                borderRadius: 999,
                borderWidth: 1,
                borderColor: glassBorder,
                backgroundColor: glassBg,
                paddingLeft: 14,
                paddingRight: 14,
                paddingTop: 8,
                paddingBottom: 8,
                alignItems: "center",
                flexDirection: "row",
                justifyContent: "center",
                gap: 6,
              }}
            >
              <PreetIcon name="settings" size={13} color={t.tokens.ink_near} />
              <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_active }}>
                Video & SponsorBlock Settings
              </Text>
            </View>
          </View>
        ) : (
          <View style={{ gap: 6 }}>
            <If when={list.length === 0}>
              <View
                style={{
                  borderRadius: 14,
                  borderWidth: 1,
                  borderColor: glassBorder,
                  backgroundColor: glassBg,
                  padding: 22,
                  alignItems: "center",
                  gap: 6,
                }}
              >
                <PreetIcon
                  name={activeTab === "related" ? "video" : "queue"}
                  size={18}
                  color={t.tokens.ink_distant}
                />
                <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_middle }}>
                  {activeTab === "related" ? "No related videos yet" : "Up Next queue is empty"}
                </Text>
                <Text
                  style={{
                    fontSize: 11,
                    color: t.tokens.ink_distant,
                    textAlign: "center",
                  }}
                >
                  {activeTab === "related"
                    ? "Start the radio to keep the music going."
                    : "Videos you queue play right after this one."}
                </Text>
                <If when={activeTab === "up_next" && props.relatedVideos.length > 0}>
                  <View
                    testID="music-video-empty-related-btn"
                    role="button"
                    accessibilityLabel="Browse related videos"
                    onPress={() => railTab.set("related")}
                    hoverStyle={pillHoverStyle}
                    activeStyle={pillActiveStyle}
                    focusVisibleStyle={focusRing()}
                    style={{
                      marginTop: 6,
                      minHeight: 44,
                      minWidth: 44,
                      alignItems: "center",
                      justifyContent: "center",
                      borderRadius: 999,
                      borderWidth: 1,
                      borderColor: parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.52 : 0.4),
                      backgroundColor: parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.2 : 0.14),
                      paddingLeft: 14,
                      paddingRight: 14,
                      paddingTop: 8,
                      paddingBottom: 8,
                    }}
                  >
                    <Text style={{ fontSize: 12, fontWeight: "700", color: t.tokens.accent_vivid }}>
                      Browse Related
                    </Text>
                  </View>
                </If>
              </View>
            </If>
            <Each of={list} key={(item) => item.videoId}>
              {(item) => renderRailRow(item(), activeTab === "up_next")}
            </Each>
          </View>
        )}
      </View>
    );
  };

  return (
    <Scroll
      testID="music-video-view"
      style={{
        flex: 1,
        backgroundColor: "transparent",
        padding: isCompact ? 14 : 22,
        paddingBottom: isCompact ? 188 : 148,
      }}
    >
      <View
        testID="music-video-view-content"
        focusable
        role="region"
        accessibilityLabel="Music Video Player"
        onKeyDown={handleWatchKeyDown}
        focusVisibleStyle={focusRing()}
        style={{ gap: 16 }}
      >
      {/* Header bar with Back + Song/Video switch + Video Settings */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          flexWrap: "wrap",
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12, flex: 1, minWidth: 0 }}>
          <View
            testID="music-video-back"
            role="button"
            accessibilityLabel="Back"
            onPress={() => props.onBack()}
            hoverStyle={pillHoverStyle}
            activeStyle={pillActiveStyle}
            focusVisibleStyle={focusRing()}
            style={{
              minWidth: 44,
              minHeight: 44,
              flexShrink: 0,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
              paddingLeft: 12,
              paddingRight: 14,
              paddingTop: 8,
              paddingBottom: 8,
              borderRadius: 999,
              borderWidth: 1,
              borderColor: glassBorder,
              backgroundColor: glassBg,
            }}
          >
            <PreetIcon name="arrow_left" size={15} color={t.tokens.ink_active} />
            <Text style={{ fontSize: 13, lineHeight: 18, fontWeight: "600", color: t.tokens.ink_active }}>
              Back
            </Text>
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
            <Text style={{ fontSize: 10, lineHeight: 13, fontWeight: "700", letterSpacing: 1, color: t.tokens.ink_distant }}>
              {props.video.isOfficialVideo ? "OFFICIAL MUSIC VIDEO" : "WATCH"}
            </Text>
            <Text style={{ fontSize: 15, lineHeight: 20, fontWeight: "700", color: t.tokens.ink_active, ...singleLine }}>
              {props.video.title}
            </Text>
          </View>
        </View>

        {/* Song ↔ Video segmented switch */}
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <View
            testID="media-mode-toggle"
            style={{
              flexDirection: "row",
              borderRadius: 12,
              borderWidth: 1,
              borderColor: glassBorder,
              backgroundColor: glassBg,
              padding: 3,
              gap: 2,
            }}
          >
            <Each of={["audio", "video"] as MediaPlaybackMode[]} key={(m) => m}>
              {(m) => {
                const active = props.mediaMode === m();
                return (
                  <View
                    testID={`media-mode-${m()}`}
                    role="button"
                    accessibilityLabel={m() === "audio" ? "Switch to Song mode" : "Switch to Video mode"}
                    accessibilityState={{ selected: active }}
                    onPress={() => props.onToggleMediaMode(m())}
                    hoverStyle={pillHoverStyle}
                    activeStyle={pillActiveStyle}
                    focusVisibleStyle={focusRing()}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "center",
                      minHeight: 44,
                      minWidth: 44,
                      gap: 6,
                      borderRadius: 9,
                      paddingLeft: 12,
                      paddingRight: 12,
                      paddingTop: 6,
                      paddingBottom: 6,
                      backgroundColor: active ? t.tokens.accent_vivid : "transparent",
                    }}
                  >
                    <PreetIcon
                      name={m() === "audio" ? "music" : "video"}
                      size={12}
                      color={active ? t.tokens.on_accent : t.tokens.ink_middle}
                    />
                    <Text
                      style={{
                        fontSize: 12,
                        fontWeight: "700",
                        color: active ? t.tokens.on_accent : t.tokens.ink_middle,
                      }}
                    >
                      {m() === "audio" ? "Song" : "Video"}
                    </Text>
                  </View>
                );
              }}
            </Each>
          </View>

          <View
            testID="music-video-settings-btn"
            role="button"
            accessibilityLabel="Video preferences"
            onPress={() => props.onOpenVideoSettings()}
            hoverStyle={pillHoverStyle}
            activeStyle={pillActiveStyle}
            focusVisibleStyle={focusRing()}
            style={{
              minWidth: 44,
              minHeight: 44,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: glassBorder,
              backgroundColor: glassBg,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <PreetIcon name="sliders" size={15} color={t.tokens.ink_near} />
          </View>
        </View>
      </View>

      {/* Main content split: player + metadata on left, related/up-next rail on right */}
      <View
        style={{
          flexDirection: isCompact ? "column" : "row",
          alignItems: "flex-start",
          gap: 18,
        }}
      >
        <View style={{ flex: 1, minWidth: 0, width: "100%", gap: 16 }}>
          {renderMediaStage()}

          {/* Subtle fallback notice strip */}
          {fallbackNotice != null ? (
            <View
              testID="music-video-fallback-notice"
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
                borderRadius: 10,
                borderWidth: 1,
                borderColor: glassBorder,
                backgroundColor: glassBg,
                paddingLeft: 10,
                paddingRight: 10,
                paddingTop: 8,
                paddingBottom: 8,
              }}
            >
              <PreetIcon name="alert_circle" size={13} color={t.tokens.ink_middle} />
              <Text
                style={{
                  flex: 1,
                  minWidth: 0,
                  fontSize: 11,
                  lineHeight: 16,
                  fontWeight: "600",
                  color: t.tokens.ink_near,
                }}
              >
                {fallbackNotice}
              </Text>
            </View>
          ) : null}

          {/* Video metadata & action bar */}
          <View style={{ gap: 12 }}>
            <View style={{ gap: 4 }}>
              <Text
                style={{
                  fontSize: 20,
                  lineHeight: 26,
                  fontWeight: "800",
                  color: t.tokens.ink_active,
                }}
              >
                {props.video.title}
              </Text>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <View
                  testID="music-video-artist-btn"
                  role="button"
                  accessibilityLabel={`Open artist ${props.video.artist}`}
                  onPress={() => props.onOpenArtist(props.video.artist, props.video.artistId)}
                  hoverStyle={pillHoverStyle}
                  activeStyle={pillActiveStyle}
                  focusVisibleStyle={focusRing()}
                  style={{
                    minHeight: 44,
                    minWidth: 44,
                    justifyContent: "center",
                    borderRadius: 8,
                  }}
                >
                  <Text style={{ fontSize: 13, fontWeight: "700", color: t.tokens.accent_vivid }}>
                    {props.video.artist}
                  </Text>
                </View>
                <If when={viewsLabel.length > 0}>
                  <Text
                    style={{
                      fontSize: 12,
                      color: t.tokens.ink_distant,
                      fontVariant: ["tabular-nums"],
                    }}
                  >
                    · {viewsLabel}
                  </Text>
                </If>
                <If when={typeof props.video.publishLabel === "string" && props.video.publishLabel.length > 0}>
                  <Text style={{ fontSize: 12, color: t.tokens.ink_distant }}>
                    · {props.video.publishLabel}
                  </Text>
                </If>
              </View>
            </View>

            {/* Primary social/library actions */}
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <View
                testID="music-video-like-btn"
                role="button"
                accessibilityLabel={props.video.liked ? "Unlike video" : "Like video"}
                accessibilityState={{ pressed: props.video.liked === true }}
                onPress={() => props.onToggleLike()}
                hoverStyle={pillHoverStyle}
                activeStyle={pillActiveStyle}
                focusVisibleStyle={focusRing()}
                style={actionButtonStyle(props.video.liked === true)}
              >
                <PreetIcon
                  name="heart"
                  size={14}
                  filled={props.video.liked === true}
                  color={props.video.liked ? t.tokens.accent_vivid : t.tokens.ink_near}
                />
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: "600",
                    color: props.video.liked ? t.tokens.accent_vivid : t.tokens.ink_active,
                  }}
                >
                  {props.video.liked ? "Liked" : "Like"}
                </Text>
              </View>

              {rydStats != null ? (
                <View
                  testID="music-video-ryd-pill"
                  accessibilityLabel={`Rating ${rydSummary}`}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 6,
                    minHeight: 32,
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: glassBorder,
                    backgroundColor: glassBg,
                    paddingLeft: 12,
                    paddingRight: 12,
                    paddingTop: 6,
                    paddingBottom: 6,
                  }}
                >
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: "600",
                      color: t.tokens.ink_near,
                      fontVariant: ["tabular-nums"],
                    }}
                  >
                    {rydSummary}
                  </Text>
                </View>
              ) : null}

              <View
                testID="music-video-subscribe-btn"
                role="button"
                accessibilityLabel={props.video.subscribed ? "Subscribed" : "Subscribe"}
                accessibilityState={{ pressed: props.video.subscribed === true }}
                onPress={() => props.onToggleSubscribe()}
                hoverStyle={pillHoverStyle}
                activeStyle={pillActiveStyle}
                focusVisibleStyle={focusRing()}
                style={actionButtonStyle(props.video.subscribed === true)}
              >
                <PreetIcon
                  name={props.video.subscribed ? "check" : "user"}
                  size={14}
                  color={props.video.subscribed ? t.tokens.accent_vivid : t.tokens.ink_near}
                />
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: "600",
                    color: props.video.subscribed ? t.tokens.accent_vivid : t.tokens.ink_active,
                  }}
                >
                  {props.video.subscribed ? "Subscribed" : "Subscribe"}
                </Text>
              </View>

              <View
                testID="music-video-save-btn"
                role="button"
                accessibilityLabel={props.video.saved ? "Saved to library" : "Save to library"}
                accessibilityState={{ pressed: props.video.saved === true }}
                onPress={() => props.onToggleSave()}
                hoverStyle={pillHoverStyle}
                activeStyle={pillActiveStyle}
                focusVisibleStyle={focusRing()}
                style={actionButtonStyle(props.video.saved === true)}
              >
                <PreetIcon
                  name="bookmark"
                  size={14}
                  filled={props.video.saved === true}
                  color={props.video.saved ? t.tokens.accent_vivid : t.tokens.ink_near}
                />
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: "600",
                    color: props.video.saved ? t.tokens.accent_vivid : t.tokens.ink_active,
                  }}
                >
                  {props.video.saved ? "Saved" : "Save"}
                </Text>
              </View>

              <View
                testID="music-video-share-btn"
                role="button"
                accessibilityLabel="Share video"
                onPress={() => props.onShare()}
                hoverStyle={pillHoverStyle}
                activeStyle={pillActiveStyle}
                focusVisibleStyle={focusRing()}
                style={actionButtonStyle(false)}
              >
                <PreetIcon name="share" size={14} color={t.tokens.ink_near} />
                <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_active }}>
                  Share
                </Text>
              </View>

              <View
                testID="music-video-radio-btn"
                role="button"
                accessibilityLabel="Start radio"
                onPress={() => props.onStartRadio()}
                hoverStyle={pillHoverStyle}
                activeStyle={pillActiveStyle}
                focusVisibleStyle={focusRing()}
                style={actionButtonStyle(false)}
              >
                <PreetIcon name="radio" size={14} color={t.tokens.ink_near} />
                <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_active }}>
                  Radio
                </Text>
              </View>
            </View>

            {/* Compact preferences strip: Quality / Captions / SponsorBlock */}
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
                flexWrap: "wrap",
                paddingTop: 4,
              }}
            >
              <View
                testID="music-video-quality-btn"
                role="button"
                accessibilityLabel={`Video quality ${qualityLabel}`}
                onPress={() =>
                  props.onQualityChange(
                    cycleVideoQuality(props.prefs.quality, props.availableQualities),
                  )
                }
                hoverStyle={pillHoverStyle}
                activeStyle={pillActiveStyle}
                focusVisibleStyle={focusRing()}
                style={prefPillStyle(false)}
              >
                <PreetIcon name="sliders" size={12} color={t.tokens.ink_middle} />
                <Text style={{ fontSize: 11, fontWeight: "600", color: t.tokens.ink_active }}>
                  Quality: {qualityLabel}
                </Text>
              </View>

              <View
                testID="music-video-captions-btn"
                role="button"
                accessibilityLabel={props.prefs.captionsEnabled ? "Disable captions" : "Enable captions"}
                accessibilityState={{ pressed: props.prefs.captionsEnabled }}
                onPress={() => props.onToggleCaptions()}
                hoverStyle={pillHoverStyle}
                activeStyle={pillActiveStyle}
                focusVisibleStyle={focusRing()}
                style={prefPillStyle(props.prefs.captionsEnabled)}
              >
                <PreetIcon
                  name="captions"
                  size={12}
                  color={props.prefs.captionsEnabled ? t.tokens.accent_vivid : t.tokens.ink_middle}
                />
                <Text
                  style={{
                    fontSize: 11,
                    fontWeight: "600",
                    color: props.prefs.captionsEnabled ? t.tokens.accent_vivid : t.tokens.ink_active,
                  }}
                >
                  Captions: {props.prefs.captionsEnabled ? "On" : "Off"}
                </Text>
              </View>

              <View
                testID="music-video-sponsorblock-btn"
                role="button"
                accessibilityLabel={
                  props.prefs.sponsorBlockEnabled ? "Disable SponsorBlock" : "Enable SponsorBlock"
                }
                accessibilityState={{ pressed: props.prefs.sponsorBlockEnabled }}
                onPress={() => props.onToggleSponsorBlock()}
                hoverStyle={pillHoverStyle}
                activeStyle={pillActiveStyle}
                focusVisibleStyle={focusRing()}
                style={prefPillStyle(props.prefs.sponsorBlockEnabled)}
              >
                <PreetIcon
                  name="shield"
                  size={12}
                  color={props.prefs.sponsorBlockEnabled ? t.tokens.accent_vivid : t.tokens.ink_middle}
                />
                <Text
                  style={{
                    fontSize: 11,
                    fontWeight: "600",
                    color: props.prefs.sponsorBlockEnabled ? t.tokens.accent_vivid : t.tokens.ink_active,
                  }}
                >
                  {sponsorLabel}
                </Text>
              </View>

              <If when={typeof props.onPlaybackRateChange === "function"}>
                <View
                  testID="music-video-speed-btn"
                  role="button"
                  accessibilityLabel={`Playback speed ${speedState.label}`}
                  accessibilityState={{
                    expanded: speedMenuOpen(),
                    selected: !speedState.isDefault,
                  }}
                  onPress={() => speedMenuOpen.set(!speedMenuOpen())}
                  hoverStyle={pillHoverStyle}
                  activeStyle={pillActiveStyle}
                  focusVisibleStyle={focusRing()}
                  style={prefPillStyle(speedMenuOpen() || !speedState.isDefault)}
                >
                  <PreetIcon
                    name="clock"
                    size={12}
                    color={
                      speedMenuOpen() || !speedState.isDefault
                        ? t.tokens.accent_vivid
                        : t.tokens.ink_middle
                    }
                  />
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: "600",
                      fontVariant: ["tabular-nums"],
                      color:
                        speedMenuOpen() || !speedState.isDefault
                          ? t.tokens.accent_vivid
                          : t.tokens.ink_active,
                    }}
                  >
                    {speedState.label}
                  </Text>
                </View>
              </If>

              <If when={typeof props.onTogglePreservePitch === "function"}>
                <View
                  testID="music-video-pitch-btn"
                  role="button"
                  accessibilityLabel={
                    speedState.preservePitch ? "Pitch preserve on" : "Pitch preserve off"
                  }
                  accessibilityState={{ selected: speedState.preservePitch }}
                  onPress={() => props.onTogglePreservePitch?.()}
                  hoverStyle={pillHoverStyle}
                  activeStyle={pillActiveStyle}
                  focusVisibleStyle={focusRing()}
                  style={prefPillStyle(speedState.preservePitch)}
                >
                  <PreetIcon
                    name="music"
                    size={12}
                    color={speedState.preservePitch ? t.tokens.accent_vivid : t.tokens.ink_middle}
                  />
                  <Text
                    style={{
                      fontSize: 11,
                      fontWeight: "600",
                      color: speedState.preservePitch ? t.tokens.accent_vivid : t.tokens.ink_active,
                    }}
                  >
                    {speedState.preservePitchLabel}
                  </Text>
                </View>
              </If>

              <If when={hasDescription || hasChapters}>
                <View
                  testID="music-video-description-btn"
                  role="button"
                  accessibilityLabel="Open video description"
                  onPress={() => descriptionOpen.set(true)}
                  hoverStyle={pillHoverStyle}
                  activeStyle={pillActiveStyle}
                  focusVisibleStyle={focusRing()}
                  style={prefPillStyle(descriptionOpen())}
                >
                  <PreetIcon name="chevron_down" size={12} color={t.tokens.ink_middle} />
                  <Text style={{ fontSize: 11, fontWeight: "600", color: t.tokens.ink_active }}>
                    Description
                  </Text>
                </View>
              </If>
            </View>

            <If when={speedMenuOpen() && typeof props.onPlaybackRateChange === "function"}>
              <View
                testID="music-video-speed-panel"
                role="region"
                accessibilityLabel="Playback speed selector"
                style={{
                  gap: 10,
                  borderRadius: 14,
                  borderWidth: 1,
                  borderColor: glassBorder,
                  backgroundColor: glassBg,
                  padding: 12,
                }}
              >
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    flexWrap: "wrap",
                  }}
                >
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    <View
                      testID="music-video-speed-slower"
                      role="button"
                      accessibilityLabel="Decrease playback speed"
                      accessibilityState={{ disabled: !speedState.canStepDown }}
                      onPress={() => {
                        if (!speedState.canStepDown) return;
                        props.onPlaybackRateChange?.(stepPlaybackRate(speedState.rate, -1));
                      }}
                      hoverStyle={speedState.canStepDown ? pillHoverStyle : undefined}
                      activeStyle={speedState.canStepDown ? pillActiveStyle : undefined}
                      focusVisibleStyle={focusRing()}
                      style={{
                        minWidth: 44,
                        minHeight: 44,
                        borderRadius: 10,
                        borderWidth: 1,
                        borderColor: glassBorder,
                        backgroundColor: glassBg,
                        alignItems: "center",
                        justifyContent: "center",
                        opacity: speedState.canStepDown ? 1 : 0.45,
                      }}
                    >
                      <PreetIcon name="minus" size={14} color={t.tokens.ink_active} />
                    </View>
                    <Text
                      testID="music-video-speed-readout"
                      style={{
                        minWidth: 52,
                        textAlign: "center",
                        fontSize: 13,
                        fontWeight: "700",
                        fontVariant: ["tabular-nums"],
                        color: t.tokens.ink_active,
                      }}
                    >
                      {speedState.label}
                    </Text>
                    <View
                      testID="music-video-speed-faster"
                      role="button"
                      accessibilityLabel="Increase playback speed"
                      accessibilityState={{ disabled: !speedState.canStepUp }}
                      onPress={() => {
                        if (!speedState.canStepUp) return;
                        props.onPlaybackRateChange?.(stepPlaybackRate(speedState.rate, 1));
                      }}
                      hoverStyle={speedState.canStepUp ? pillHoverStyle : undefined}
                      activeStyle={speedState.canStepUp ? pillActiveStyle : undefined}
                      focusVisibleStyle={focusRing()}
                      style={{
                        minWidth: 44,
                        minHeight: 44,
                        borderRadius: 10,
                        borderWidth: 1,
                        borderColor: glassBorder,
                        backgroundColor: glassBg,
                        alignItems: "center",
                        justifyContent: "center",
                        opacity: speedState.canStepUp ? 1 : 0.45,
                      }}
                    >
                      <PreetIcon name="plus" size={14} color={t.tokens.ink_active} />
                    </View>
                  </View>

                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                    <If when={!speedState.isDefault}>
                      <View
                        testID="music-video-speed-reset"
                        role="button"
                        accessibilityLabel="Reset playback speed to 1×"
                        onPress={() => props.onPlaybackRateChange?.(DEFAULT_PLAYBACK_RATE)}
                        hoverStyle={pillHoverStyle}
                        activeStyle={pillActiveStyle}
                        focusVisibleStyle={focusRing()}
                        style={prefPillStyle(false)}
                      >
                        <Text style={{ fontSize: 11, fontWeight: "600", color: t.tokens.ink_active }}>
                          Reset 1×
                        </Text>
                      </View>
                    </If>
                    <If when={typeof props.onTogglePreservePitch === "function"}>
                      <View
                        testID="music-video-speed-pitch-toggle"
                        role="button"
                        accessibilityLabel={
                          speedState.preservePitch ? "Disable pitch preserve" : "Enable pitch preserve"
                        }
                        accessibilityState={{ selected: speedState.preservePitch }}
                        onPress={() => props.onTogglePreservePitch?.()}
                        hoverStyle={pillHoverStyle}
                        activeStyle={pillActiveStyle}
                        focusVisibleStyle={focusRing()}
                        style={prefPillStyle(speedState.preservePitch)}
                      >
                        <PreetIcon
                          name="music"
                          size={12}
                          color={speedState.preservePitch ? t.tokens.accent_vivid : t.tokens.ink_middle}
                        />
                        <Text
                          style={{
                            fontSize: 11,
                            fontWeight: "600",
                            color: speedState.preservePitch ? t.tokens.accent_vivid : t.tokens.ink_active,
                          }}
                        >
                          {speedState.preservePitchLabel}
                        </Text>
                      </View>
                    </If>
                    <View
                      testID="music-video-speed-close"
                      role="button"
                      accessibilityLabel="Close speed selector"
                      onPress={() => speedMenuOpen.set(false)}
                      hoverStyle={pillHoverStyle}
                      activeStyle={pillActiveStyle}
                      focusVisibleStyle={focusRing()}
                      style={{
                        minWidth: 44,
                        minHeight: 44,
                        borderRadius: 10,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <PreetIcon name="close" size={13} color={t.tokens.ink_middle} />
                    </View>
                  </View>
                </View>

                <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  <Each of={speedOptions} key={(opt) => String(opt.rate)}>
                    {(opt) => {
                      const active = opt().selected;
                      return (
                        <View
                          testID={`music-video-speed-preset-${opt().rate}`}
                          role="button"
                          accessibilityLabel={`Set playback speed to ${opt().label}`}
                          accessibilityState={{ selected: active }}
                          onPress={() => props.onPlaybackRateChange?.(opt().rate)}
                          hoverStyle={pillHoverStyle}
                          activeStyle={pillActiveStyle}
                          focusVisibleStyle={focusRing()}
                          style={{
                            minWidth: 44,
                            minHeight: 44,
                            borderRadius: 999,
                            borderWidth: 1,
                            borderColor: active ? t.tokens.accent_vivid : glassBorder,
                            backgroundColor: active ? t.tokens.accent_vivid : glassBg,
                            paddingLeft: 12,
                            paddingRight: 12,
                            alignItems: "center",
                            justifyContent: "center",
                          }}
                        >
                          <Text
                            style={{
                              fontSize: 11,
                              fontWeight: active ? "700" : "600",
                              fontVariant: ["tabular-nums"],
                              color: active ? t.tokens.on_accent : t.tokens.ink_active,
                            }}
                          >
                            {opt().label}
                          </Text>
                        </View>
                      );
                    }}
                  </Each>
                </View>
              </View>
            </If>
          </View>

          <If when={hasChapters}>
            <ChaptersBar
              theme={t}
              chapters={props.chapters ?? []}
              positionMs={props.positionMs ?? 0}
              durationMs={props.video.durationMs}
              onSeekChapter={(ms) => props.onSeekTimestamp?.(ms)}
            />
          </If>

          <If when={props.comments !== undefined || typeof props.onCommentSortChange === "function"}>
            <CommentsPanel
              theme={t}
              comments={props.comments ?? []}
              sortMode={props.commentSortMode ?? "top"}
              loading={props.commentsLoading}
              loadingMore={props.commentsLoadingMore}
              error={props.commentsError}
              hasMore={props.commentsHasMore}
              totalCount={props.commentsTotalCount}
              expandedReplyIds={props.expandedReplyIds}
              loadingReplyIds={props.loadingReplyIds}
              onSortChange={(sort) => props.onCommentSortChange?.(sort)}
              onLoadMore={props.onLoadMoreComments}
              onToggleReplies={props.onToggleCommentReplies}
              onRetry={props.onRetryComments}
            />
          </If>
        </View>

        {renderRail()}
      </View>

      <DescriptionSheet
        theme={t}
        visible={descriptionOpen()}
        title={props.video.title}
        artist={props.video.artist}
        viewCountLabel={viewsLabel}
        publishLabel={props.video.publishLabel}
        description={props.video.description ?? ""}
        chapters={props.chapters}
        playbackRate={props.playbackRate ?? props.prefs.playbackRate ?? DEFAULT_PLAYBACK_RATE}
        preservePitch={props.preservePitch ?? props.prefs.preservePitch ?? true}
        onClose={() => descriptionOpen.set(false)}
        onSeekTimestamp={(ms) => props.onSeekTimestamp?.(ms)}
        onOpenExternalUrl={props.onOpenExternalUrl}
        onPlaybackRateChange={props.onPlaybackRateChange}
        onTogglePreservePitch={props.onTogglePreservePitch}
      />
      </View>
    </Scroll>
  );
}
