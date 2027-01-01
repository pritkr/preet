// Preet desktop — left Now Playing media pane (artwork / video stage, title, artist).
// Translucent ink_active tints & subtle hairlines over Kawarp backdrop; zero raw hex, zero blur.
import { effect, Image, signal, Text, View, Video } from "nsh";
import { fetchVideoStreamUrl } from "../../ytmusic_live";
import type { Track } from "../../model/player_model";
import type { ResolvedTheme } from "../../themes";
import { parseColorToRgba } from "../../kawarp_shader";
import { PreetIcon } from "../icons/PreetIcons";
import type { PreetIconName } from "../icons/PreetIcons";
import { defaultMediaBadge, normalizeBadgeText } from "./stage_media";
import type { StageMediaMode } from "./stage_media";

export type { StageMediaMode };

export interface StageMediaPaneProps {
  readonly theme: ResolvedTheme;
  readonly track: Track | null;
  readonly compact: boolean;
  readonly mediaMode?: StageMediaMode;
  readonly onMediaModeChange?: (mode: StageMediaMode) => void;
  readonly qualityBadge?: string;
  readonly mediaBadge?: string;
  readonly isLive?: boolean;
  readonly onOpenFullVideo?: () => void;
  readonly isLiked?: boolean;
  readonly onToggleLike?: (track: Track) => void;
  readonly onStartRadio?: () => void;
  readonly onAddToQueue?: (track: Track) => void;
  readonly hasVideoStream?: boolean;
  readonly positionMs?: number;
  readonly onSwitchMediaMode?: (mode: StageMediaMode, positionMs: number) => void;
  readonly skipBanner?: { readonly message: string; readonly undoFromMs: number } | null;
  readonly onUndoSkip?: (undoFromMs: number) => void;
  readonly onDismissSkipBanner?: () => void;
  readonly rydStats?: { readonly likes: number; readonly dislikes: number; readonly rating: number } | null;
  readonly rydEnabled?: boolean;
}

type StageSkipBannerData = NonNullable<StageMediaPaneProps["skipBanner"]>;
type StageRydStatsData = NonNullable<StageMediaPaneProps["rydStats"]>;

/** Compact count text: 340 -> "340", 12400 -> "12.4K", 12000 -> "12K", 2400000 -> "2.4M". */
function formatCompactCount(value: number): string {
  const safe = Number.isFinite(value) ? Math.max(0, value) : 0;
  if (safe >= 1_000_000) return `${oneDecimalText(safe / 1_000_000)}M`;
  if (safe >= 1_000) {
    const roundedThousands = Math.round(safe / 100) / 10;
    if (roundedThousands >= 1_000) return `${oneDecimalText(safe / 1_000_000)}M`;
    return `${oneDecimalText(safe / 1_000)}K`;
  }
  return String(Math.round(safe));
}

function oneDecimalText(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

/** Like share of likes + dislikes as a whole percentage; em dash when there are no votes yet. */
function formatRydPercent(likes: number, dislikes: number): string {
  const safeLikes = Number.isFinite(likes) ? Math.max(0, likes) : 0;
  const safeDislikes = Number.isFinite(dislikes) ? Math.max(0, dislikes) : 0;
  const total = safeLikes + safeDislikes;
  if (total <= 0) return "—";
  const percent = Math.min(100, Math.max(0, Math.round((safeLikes / total) * 100)));
  return `${percent}%`;
}

function trackTitle(track: Track | null | undefined): string {
  if (!track || typeof track.title !== "string") return "Untitled track";
  const title = track.title.trim();
  return title.length > 0 ? title : "Untitled track";
}
function trackArtist(track: Track | null | undefined): string {
  if (!track || typeof track.artist !== "string") return "Unknown artist";
  const artist = track.artist.trim();
  return artist.length > 0 ? artist : "Unknown artist";
}
function trackAlbum(track: Track | null | undefined): string {
  return track && typeof track.album === "string" ? track.album.trim() : "";
}
function artistAlbum(track: Track | null | undefined): string {
  const album = trackAlbum(track);
  return album.length > 0 ? `${trackArtist(track)} · ${album}` : trackArtist(track);
}
function artworkUrl(track: Track | null | undefined): string {
  return track && typeof track.artworkUrl === "string" ? track.artworkUrl.trim() : "";
}

/** Subtle depth frame: hairline ink border plus a soft drop shadow, no blur/glass. */
function DepthFrame(props: {
  readonly theme: ResolvedTheme;
  readonly aspectRatio: number;
  readonly testID?: string;
  readonly children?: any;
}) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  return (
    <View
      testID={props.testID}
      style={{
        width: "100%",
        maxWidth: 520,
        aspectRatio: props.aspectRatio,
        borderRadius: 18,
        overflow: "hidden",
        borderWidth: 1,
        borderColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.14 : 0.1),
        backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.05 : 0.04),
        boxShadow: [
          { x: 0, y: 18, blur: 40, color: parseColorToRgba(t.tokens.foundation, isDark ? 0.55 : 0.22) },
          { x: 0, y: 4, blur: 12, color: parseColorToRgba(t.tokens.foundation, isDark ? 0.35 : 0.14) },
        ],
        alignSelf: "flex-start",
      }}
    >
      {props.children}
    </View>
  );
}

function BadgePill(props: {
  readonly theme: ResolvedTheme;
  readonly label: string;
  readonly accent?: boolean;
  readonly live?: boolean;
  readonly testID: string;
}) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const isLive = props.live === true;
  const isAccent = props.accent === true && !isLive;
  return (
    <View
      testID={props.testID}
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 5,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: isLive
          ? parseColorToRgba(t.tokens.destructive, isDark ? 0.48 : 0.36)
          : isAccent
            ? parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.42 : 0.34)
            : parseColorToRgba(t.tokens.ink_active, isDark ? 0.12 : 0.09),
        backgroundColor: isLive
          ? parseColorToRgba(t.tokens.destructive, isDark ? 0.14 : 0.1)
          : isAccent
            ? parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.16 : 0.12)
            : parseColorToRgba(t.tokens.ink_active, isDark ? 0.07 : 0.05),
        paddingLeft: 8,
        paddingRight: 8,
        paddingTop: 3,
        paddingBottom: 3,
      }}
    >
      <If when={isLive}>
        <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: t.tokens.destructive }} />
      </If>
      <Text
        style={{
          fontSize: 10,
          lineHeight: 14,
          fontWeight: "700",
          letterSpacing: 0.6,
          color: isLive ? t.tokens.destructive : isAccent ? t.tokens.accent_vivid : t.tokens.ink_near,
          fontVariant: isAccent ? ["tabular-nums" as const] : undefined,
        }}
      >
        {props.label}
      </Text>
    </View>
  );
}

function StageBadges(props: {
  readonly theme: ResolvedTheme;
  readonly mediaMode: StageMediaMode;
  readonly mediaBadge?: string;
  readonly qualityBadge?: string;
  readonly isLive?: boolean;
}) {
  const mediaText = () => normalizeBadgeText(props.mediaBadge) || defaultMediaBadge(props.mediaMode);
  const qualityText = () => normalizeBadgeText(props.qualityBadge);
  return (
    <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6, alignSelf: "flex-start" }}>
      <If when={props.isLive === true}>
        <BadgePill theme={props.theme} label="LIVE" live testID="stage-live-badge" />
      </If>
      <BadgePill theme={props.theme} label={mediaText()} accent={props.mediaMode === "video"} testID="stage-media-badge" />
      <If when={qualityText().length > 0}>
        <BadgePill theme={props.theme} label={qualityText()} accent testID="stage-quality-badge" />
      </If>
    </View>
  );
}

function StageModeToggle(props: {
  readonly theme: ResolvedTheme;
  readonly mediaMode: StageMediaMode;
  readonly hasVideoStream?: boolean;
  readonly positionMs?: number;
  readonly onMediaModeChange?: (mode: StageMediaMode) => void;
  readonly onSwitchMediaMode?: (mode: StageMediaMode, positionMs: number) => void;
}) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const tintBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.06 : 0.05);
  const tintHoverBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.11 : 0.08);
  const tintActiveBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.16 : 0.12);
  const hairline = parseColorToRgba(t.tokens.ink_active, isDark ? 0.12 : 0.09);
  const focusRing = { outlineWidth: 2, outlineColor: t.tokens.focus, outlineStyle: "solid" as const, outlineOffset: 2 };
  const videoUnavailable = () => props.hasVideoStream === false;
  const activeMode = (): StageMediaMode =>
    videoUnavailable() ? "song" : props.mediaMode === "video" ? "video" : "song";
  const currentPositionMs = () => {
    const raw = Math.floor(props.positionMs ?? 0);
    return Number.isFinite(raw) && raw > 0 ? raw : 0;
  };
  const choose = (next: StageMediaMode) => {
    const target: StageMediaMode = next === "video" && videoUnavailable() ? "song" : next;
    const positionMs = currentPositionMs();
    props.onSwitchMediaMode?.(target, positionMs);
    props.onMediaModeChange?.(target);
  };
  return (
    <View
      testID="stage-mode-toggle"
      style={{
        flexDirection: "row",
        alignItems: "center",
        alignSelf: "flex-start",
        gap: 2,
        padding: 3,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: hairline,
        backgroundColor: tintBg,
      }}
    >
      <View
        testID="stage-mode-song"
        role="button"
        accessibilityLabel="Switch to Song mode"
        accessibilityState={{ selected: activeMode() === "song", disabled: false }}
        onPress={() => choose("song")}
        hoverStyle={{ backgroundColor: activeMode() === "song" ? t.tokens.accent_vivid : tintHoverBg }}
        activeStyle={{ backgroundColor: activeMode() === "song" ? t.tokens.accent_vivid : tintActiveBg }}
        focusVisibleStyle={focusRing}
        style={{
          minHeight: 44,
          minWidth: 44,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 5,
          borderRadius: 7,
          paddingLeft: 10,
          paddingRight: 10,
          backgroundColor: activeMode() === "song" ? t.tokens.accent_vivid : "transparent",
        }}
      >
        <PreetIcon name="music" size={12} color={activeMode() === "song" ? t.tokens.on_accent : t.tokens.ink_middle} />
        <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: "700", color: activeMode() === "song" ? t.tokens.on_accent : t.tokens.ink_middle }}>Song</Text>
      </View>
      <View
        testID="stage-mode-video"
        role="button"
        accessibilityLabel={videoUnavailable() ? "Video unavailable, Audio Only" : "Switch to Video mode"}
        accessibilityState={videoUnavailable() ? { selected: false, disabled: true } : { selected: activeMode() === "video", disabled: false }}
        onPress={() => {
          if (!videoUnavailable()) choose("video");
        }}
        hoverStyle={videoUnavailable() ? undefined : { backgroundColor: activeMode() === "video" ? t.tokens.accent_vivid : tintHoverBg }}
        activeStyle={videoUnavailable() ? undefined : { backgroundColor: activeMode() === "video" ? t.tokens.accent_vivid : tintActiveBg }}
        focusVisibleStyle={focusRing}
        style={{
          minHeight: 44,
          minWidth: 44,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 5,
          borderRadius: 7,
          paddingLeft: 10,
          paddingRight: 10,
          backgroundColor: activeMode() === "video" ? t.tokens.accent_vivid : "transparent",
        }}
      >
        <PreetIcon
          name={videoUnavailable() ? "music" : "video"}
          size={12}
          color={videoUnavailable() ? t.tokens.ink_distant : activeMode() === "video" ? t.tokens.on_accent : t.tokens.ink_middle}
        />
        <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: "700", color: videoUnavailable() ? t.tokens.ink_distant : activeMode() === "video" ? t.tokens.on_accent : t.tokens.ink_middle }}>{videoUnavailable() ? "Audio Only" : "Video"}</Text>
      </View>
    </View>
  );
}

function SkipBanner(props: {
  readonly theme: ResolvedTheme;
  readonly banner: StageSkipBannerData;
  readonly onUndoSkip?: (undoFromMs: number) => void;
  readonly onDismissSkipBanner?: () => void;
}) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const bannerBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.08 : 0.06);
  const tintBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.06 : 0.05);
  const tintHoverBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.12 : 0.09);
  const tintActiveBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.18 : 0.14);
  const hairline = parseColorToRgba(t.tokens.ink_active, isDark ? 0.14 : 0.1);
  const focusRing = { outlineWidth: 2, outlineColor: t.tokens.focus, outlineStyle: "solid" as const, outlineOffset: 2 };
  const message = () => {
    const raw = typeof props.banner.message === "string" ? props.banner.message.trim() : "";
    return raw.length > 0 ? raw : "Skipped";
  };
  return (
    <View
      testID="stage-skip-banner"
      accessibilityLiveRegion="polite"
      style={{
        flexDirection: "row",
        alignItems: "center",
        flexWrap: "wrap",
        gap: 8,
        alignSelf: "flex-start",
        maxWidth: "100%",
        borderRadius: 12,
        borderWidth: 1,
        borderColor: hairline,
        backgroundColor: bannerBg,
        paddingLeft: 12,
        paddingRight: 8,
        paddingTop: 4,
        paddingBottom: 4,
      }}
    >
      <PreetIcon name="shield" size={16} color={t.tokens.accent_vivid} />
      <Text style={{ flexShrink: 1, fontSize: 12, lineHeight: 16, fontWeight: "600", color: t.tokens.ink_near, numberOfLines: 2, textOverflow: "ellipsis" }}>{message()}</Text>
      <View
        testID="stage-skip-undo-btn"
        role="button"
        accessibilityLabel="Undo skip"
        onPress={() => props.onUndoSkip?.(props.banner.undoFromMs)}
        hoverStyle={{ backgroundColor: tintHoverBg }}
        activeStyle={{ backgroundColor: tintActiveBg }}
        focusVisibleStyle={focusRing}
        style={{
          minHeight: 44,
          minWidth: 44,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          borderRadius: 999,
          borderWidth: 1,
          borderColor: hairline,
          backgroundColor: tintBg,
          paddingLeft: 12,
          paddingRight: 12,
        }}
      >
        <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: "700", color: t.tokens.ink_active }}>Undo</Text>
      </View>
      <If when={props.onDismissSkipBanner != null}>
        <View
          testID="stage-skip-dismiss-btn"
          role="button"
          accessibilityLabel="Dismiss skip notice"
          onPress={() => props.onDismissSkipBanner?.()}
          hoverStyle={{ backgroundColor: tintHoverBg }}
          activeStyle={{ backgroundColor: tintActiveBg }}
          focusVisibleStyle={focusRing}
          style={{
            width: 44,
            height: 44,
            borderRadius: 999,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: "transparent",
          }}
        >
          <PreetIcon name="close" size={16} color={t.tokens.ink_middle} />
        </View>
      </If>
    </View>
  );
}

function RydPill(props: { readonly theme: ResolvedTheme; readonly stats: StageRydStatsData }) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const likesText = () => formatCompactCount(props.stats.likes);
  const dislikesText = () => formatCompactCount(props.stats.dislikes);
  const percentText = () => formatRydPercent(props.stats.likes, props.stats.dislikes);
  return (
    <View
      testID="stage-ryd-pill"
      accessibilityLabel={`Return YouTube Dislike: ${likesText()} likes, ${dislikesText()} dislikes, ${percentText()}`}
      style={{
        flexDirection: "row",
        alignItems: "center",
        flexWrap: "wrap",
        gap: 4,
        alignSelf: "flex-start",
        borderRadius: 999,
        borderWidth: 1,
        borderColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.12 : 0.09),
        backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.06 : 0.05),
        paddingLeft: 10,
        paddingRight: 10,
        paddingTop: 4,
        paddingBottom: 4,
      }}
    >
      <Text style={{ fontSize: 11, lineHeight: 15, fontWeight: "700", color: t.tokens.ink_near, fontVariant: ["tabular-nums" as const], numberOfLines: 1 }}>{`${likesText()} likes`}</Text>
      <Text style={{ fontSize: 11, lineHeight: 15, fontWeight: "700", color: t.tokens.ink_middle, fontVariant: ["tabular-nums" as const], numberOfLines: 1 }}>{`· ${dislikesText()} dislikes ·`}</Text>
      <Text style={{ fontSize: 11, lineHeight: 15, fontWeight: "700", color: t.tokens.ink_near, fontVariant: ["tabular-nums" as const], numberOfLines: 1 }}>{percentText()}</Text>
    </View>
  );
}

function LargeArtwork(props: { readonly theme: ResolvedTheme; readonly track: Track | null }) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const placeholderBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.05 : 0.04);
  const url = () => artworkUrl(props.track);
  return (
    <DepthFrame theme={t} aspectRatio={1} testID="stage-media-frame">
      <If
        when={url().length > 0}
        else={
          <View style={{ width: "100%", height: "100%", borderRadius: 18, backgroundColor: placeholderBg, alignItems: "center", justifyContent: "center" }}>
            <PreetIcon name="now_playing" size={72} color={t.tokens.ink_distant} />
          </View>
        }
      >
        <Image
          src={url()}
          accessibilityLabel={`${trackTitle(props.track)} artwork`}
          style={{ width: "100%", height: "100%", borderRadius: 18, objectFit: "cover", backgroundColor: placeholderBg }}
        />
      </If>
    </DepthFrame>
  );
}

function VideoStage(props: {
  readonly theme: ResolvedTheme;
  readonly track: Track | null;
  readonly isLive?: boolean;
  readonly onOpenFullVideo?: () => void;
}) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const tintBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.08 : 0.06);
  const hairline = parseColorToRgba(t.tokens.ink_active, isDark ? 0.16 : 0.12);
  const url = () => artworkUrl(props.track);
  const videoSrc = signal<string | null>(null);
  const videoFailed = signal(false);

  effect(() => {
    const vid = props.track?.videoId?.trim() || "";
    videoFailed.set(false);
    if (!vid) {
      videoSrc.set(null);
      return;
    }
    let cancelled = false;
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    videoSrc.set(null);
    void fetchVideoStreamUrl(vid, ctrl?.signal)
      .then((resolved) => {
        if (!cancelled) videoSrc.set(resolved);
      })
      .catch(() => {
        if (!cancelled) videoFailed.set(true);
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

  const focusRing = { outlineWidth: 2, outlineColor: t.tokens.focus, outlineStyle: "solid" as const, outlineOffset: 2 };
  return (
    <DepthFrame theme={t} aspectRatio={16 / 9} testID="stage-media-frame">
      <View
        testID="stage-media-video"
        style={{ width: "100%", height: "100%", borderRadius: 18, overflow: "hidden", backgroundColor: parseColorToRgba(t.tokens.foundation, isDark ? 0.72 : 0.12) }}
      >
        <If
          when={!videoFailed() && videoSrc() !== null}
          else={
            <If
              when={url().length > 0}
              else={
                <View style={{ width: "100%", height: "100%", backgroundColor: "transparent", alignItems: "center", justifyContent: "center" }}>
                  <View style={{ width: 64, height: 64, borderRadius: 32, borderWidth: 1, borderColor: hairline, backgroundColor: tintBg, alignItems: "center", justifyContent: "center" }}>
                    <PreetIcon name="video" size={28} color={t.tokens.ink_distant} />
                  </View>
                </View>
              }
            >
              <Image
                src={url()}
                accessibilityLabel={`${trackTitle(props.track)} video preview`}
                style={{ width: "100%", height: "100%", objectFit: "cover", backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.05 : 0.04) }}
              />
            </If>
          }
        >
          <Video
            src={videoSrc() as string}
            poster={url() || undefined}
            paused={false}
            muted={true}
            controls={true}
            onError={() => videoFailed.set(true)}
            style={{ width: "100%", height: "100%" }}
          />
        </If>
        <View
          testID="stage-video-mode-badge"
          style={{
            position: "absolute",
            top: 12,
            left: 12,
            zIndex: 2,
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            borderRadius: 6,
            borderWidth: 1,
            borderColor: props.isLive === true ? parseColorToRgba(t.tokens.destructive, isDark ? 0.48 : 0.36) : parseColorToRgba(t.tokens.ink_active, isDark ? 0.18 : 0.14),
            backgroundColor: parseColorToRgba(t.tokens.foundation, isDark ? 0.72 : 0.82),
            paddingLeft: 8,
            paddingRight: 8,
            paddingTop: 3,
            paddingBottom: 3,
          }}
        >
          <If when={props.isLive === true}>
            <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: t.tokens.destructive }} />
          </If>
          <Text style={{ fontSize: 10, lineHeight: 14, fontWeight: "700", letterSpacing: 0.6, color: props.isLive === true ? t.tokens.destructive : t.tokens.ink_active }}>{props.isLive === true ? "LIVE" : "VIDEO"}</Text>
        </View>
        <If when={videoFailed() || videoSrc() === null}>
          <View
            style={{
              position: "absolute",
              top: 0,
              right: 0,
              bottom: 0,
              left: 0,
              backgroundColor: parseColorToRgba(t.tokens.foundation, isDark ? 0.28 : 0.18),
              alignItems: "center",
              justifyContent: "center",
              padding: 12,
            }}
          >
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 10,
                borderRadius: 999,
                borderWidth: 1,
                borderColor: hairline,
                backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.12 : 0.1),
                paddingLeft: 10,
                paddingRight: 10,
                paddingTop: 8,
                paddingBottom: 8,
              }}
            >
              <View style={{ width: 40, height: 40, borderRadius: 20, borderWidth: 1, borderColor: hairline, backgroundColor: tintBg, alignItems: "center", justifyContent: "center" }}>
                <PreetIcon name="video" size={20} color={t.tokens.accent_vivid} />
              </View>
              <View
                testID="stage-open-full-video"
                role="button"
                accessibilityLabel="Open Full Video"
                onPress={() => props.onOpenFullVideo?.()}
                hoverStyle={{ opacity: 0.92 }}
                activeStyle={{ opacity: 0.82 }}
                focusVisibleStyle={focusRing}
                style={{
                  minHeight: 44,
                  minWidth: 44,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 8,
                  borderRadius: 999,
                  backgroundColor: t.tokens.accent_vivid,
                  paddingLeft: 16,
                  paddingRight: 16,
                }}
              >
                <Text style={{ fontSize: 13, fontWeight: "700", color: t.tokens.on_accent }}>Open Full Video</Text>
              </View>
            </View>
          </View>
        </If>
      </View>
    </DepthFrame>
  );
}

function QuickAction(props: {
  readonly theme: ResolvedTheme;
  readonly testID: string;
  readonly label: string;
  readonly icon: PreetIconName;
  readonly active?: boolean;
  readonly onPress: () => void;
}) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const active = props.active === true;
  const tintBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.06 : 0.05);
  const tintHoverBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.11 : 0.08);
  const tintActiveBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.16 : 0.12);
  const hairline = parseColorToRgba(t.tokens.ink_active, isDark ? 0.12 : 0.09);
  const accentBg = parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.18 : 0.14);
  const accentHoverBg = parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.24 : 0.18);
  const accentActiveBg = parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.3 : 0.24);
  const accentBorder = parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.42 : 0.34);
  return (
    <View
      testID={props.testID}
      role="button"
      accessibilityLabel={props.label}
      accessibilityState={props.active === undefined ? undefined : { selected: active }}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: active ? accentHoverBg : tintHoverBg }}
      activeStyle={{ backgroundColor: active ? accentActiveBg : tintActiveBg }}
      focusVisibleStyle={{ outlineWidth: 2, outlineColor: t.tokens.focus, outlineStyle: "solid" as const, outlineOffset: 2 }}
      style={{
        minHeight: 44,
        minWidth: 44,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 8,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: active ? accentBorder : hairline,
        backgroundColor: active ? accentBg : tintBg,
        paddingLeft: 14,
        paddingRight: 14,
        paddingTop: 8,
        paddingBottom: 8,
      }}
    >
      <PreetIcon name={props.icon} size={16} color={active ? t.tokens.accent_vivid : t.tokens.ink_middle} filled={active} />
      <Text style={{ fontSize: 12, fontWeight: "700", color: active ? t.tokens.accent_vivid : t.tokens.ink_active, numberOfLines: 1 }}>{props.label}</Text>
    </View>
  );
}

function StageQuickActions(props: {
  readonly theme: ResolvedTheme;
  readonly track: Track;
  readonly isLiked?: boolean;
  readonly onToggleLike?: (track: Track) => void;
  readonly onStartRadio?: () => void;
  readonly onAddToQueue?: (track: Track) => void;
}) {
  const track = () => props.track;
  return (
    <View
      testID="stage-quick-actions"
      style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}
    >
      <QuickAction
        theme={props.theme}
        testID="stage-action-like"
        label="Like"
        icon="heart"
        active={props.isLiked}
        onPress={() => props.onToggleLike?.(track())}
      />
      <QuickAction
        theme={props.theme}
        testID="stage-action-radio"
        label="Start Radio"
        icon="radio"
        onPress={() => props.onStartRadio?.()}
      />
      <QuickAction
        theme={props.theme}
        testID="stage-action-queue"
        label="Add to Queue"
        icon="queue"
        onPress={() => props.onAddToQueue?.(track())}
      />
    </View>
  );
}

function CompactMedia(props: {
  readonly theme: ResolvedTheme;
  readonly track: Track | null;
  readonly mediaMode: StageMediaMode;
  readonly mediaBadge?: string;
  readonly qualityBadge?: string;
  readonly isLive?: boolean;
}) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const tileBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.06 : 0.05);
  const hairline = parseColorToRgba(t.tokens.ink_active, isDark ? 0.12 : 0.09);
  const url = () => artworkUrl(props.track);
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
      <If
        when={url().length > 0}
        else={
          <View style={{ width: 64, height: 64, borderRadius: 12, borderWidth: 1, borderColor: hairline, backgroundColor: tileBg, alignItems: "center", justifyContent: "center" }}>
            <PreetIcon name={props.mediaMode === "video" ? "video" : "now_playing"} size={24} color={t.tokens.ink_distant} />
          </View>
        }
      >
        <Image src={url()} accessibilityLabel={`${trackTitle(props.track)} artwork`} style={{ width: 64, height: 64, borderRadius: 12, objectFit: "cover", backgroundColor: tileBg }} />
      </If>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text style={{ fontSize: 16, lineHeight: 22, fontWeight: "600", color: t.tokens.ink_active, numberOfLines: 1, textOverflow: "ellipsis" }}>{trackTitle(props.track)}</Text>
        <Text style={{ fontSize: 12, lineHeight: 16, color: t.tokens.ink_middle, numberOfLines: 1, textOverflow: "ellipsis" }}>{artistAlbum(props.track)}</Text>
        <StageBadges theme={t} mediaMode={props.mediaMode} mediaBadge={props.mediaBadge} qualityBadge={props.qualityBadge} isLive={props.isLive} />
      </View>
    </View>
  );
}

export function StageMediaPane(props: StageMediaPaneProps) {
  const t = props.theme;
  const isCompact = () => props.compact === true;
  const mode = (): StageMediaMode =>
    props.hasVideoStream === false ? "song" : props.mediaMode === "video" ? "video" : "song";
  const showModeToggle = () => props.onMediaModeChange != null || props.onSwitchMediaMode != null;
  const showRyd = () => props.rydEnabled !== false && props.rydStats != null;
  const showSkipBanner = () => props.skipBanner != null;
  const modeToggle = () => (
    <StageModeToggle
      theme={t}
      mediaMode={mode()}
      hasVideoStream={props.hasVideoStream}
      positionMs={props.positionMs}
      onMediaModeChange={props.onMediaModeChange}
      onSwitchMediaMode={props.onSwitchMediaMode}
    />
  );
  const skipBanner = () => (
    <SkipBanner
      theme={t}
      banner={props.skipBanner as StageSkipBannerData}
      onUndoSkip={props.onUndoSkip}
      onDismissSkipBanner={props.onDismissSkipBanner}
    />
  );
  const rydPill = () => <RydPill theme={t} stats={props.rydStats as StageRydStatsData} />;
  return (
    <If when={isCompact()} else={
      <View style={{ gap: 18 }}>
        <If when={mode() === "video"} else={<LargeArtwork theme={t} track={props.track} />}>
          <VideoStage theme={t} track={props.track} isLive={props.isLive} onOpenFullVideo={props.onOpenFullVideo} />
        </If>
        <If when={showSkipBanner()}>
          {skipBanner()}
        </If>
        <View style={{ gap: 10 }}>
          <View style={{ gap: 4 }}>
            <Text style={{ fontSize: 28, lineHeight: 34, fontWeight: "700", letterSpacing: -0.4, color: t.tokens.ink_active, numberOfLines: 2, textOverflow: "ellipsis" }}>{trackTitle(props.track)}</Text>
            <Text style={{ fontSize: 15, lineHeight: 21, fontWeight: "500", color: t.tokens.ink_near, numberOfLines: 1, textOverflow: "ellipsis" }}>{artistAlbum(props.track)}</Text>
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
            <StageBadges theme={t} mediaMode={mode()} mediaBadge={props.mediaBadge} qualityBadge={props.qualityBadge} isLive={props.isLive} />
            <If when={showModeToggle()}>
              {modeToggle()}
            </If>
          </View>
          <If when={showRyd()}>
            {rydPill()}
          </If>
          <If when={props.track != null}>
            <StageQuickActions
              theme={t}
              track={props.track as Track}
              isLiked={props.isLiked}
              onToggleLike={props.onToggleLike}
              onStartRadio={props.onStartRadio}
              onAddToQueue={props.onAddToQueue}
            />
          </If>
        </View>
      </View>
    }>
      <View style={{ gap: 10 }}>
        <CompactMedia theme={t} track={props.track} mediaMode={mode()} mediaBadge={props.mediaBadge} qualityBadge={props.qualityBadge} isLive={props.isLive} />
        <If when={showSkipBanner()}>
          {skipBanner()}
        </If>
        <If when={showModeToggle() || showRyd()}>
          <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
            <If when={showModeToggle()}>
              {modeToggle()}
            </If>
            <If when={showRyd()}>
              {rydPill()}
            </If>
          </View>
        </If>
      </View>
    </If>
  );
}
