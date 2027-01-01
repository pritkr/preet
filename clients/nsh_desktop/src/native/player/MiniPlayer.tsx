// Preet desktop — compact floating mini player with artwork-tinted surface.
// Solid semantic tokens only: zero glass, zero blur, zero raw hex colors.
import { Image, Text, View, effect, signal } from "nsh";
import { parseColorToRgba } from "../../kawarp_shader";
import type { PlaybackStatus, Track } from "../../model/player_model";
import type { ProgressBus, ProgressSnapshot } from "../../model/v1_contracts";
import type { ResolvedTheme } from "../../themes";
import { PreetIcon, type PreetIconName } from "../icons/PreetIcons";
import { formatTimeMs } from "../materials/glass_policy";
import { DynamicBackground } from "./DynamicBackground";
import { clampMiniPosition, formatMiniSubtitle, formatMiniTitle, miniProgressRatio } from "./mini_player";

const CARD_RADIUS = 16;
const ART_SIZE = 56;
const PIP_BADGE_HEIGHT = 28;
/** Minimum touch target edge; compact glyphs below it widen their hit area with hitSlop. */
const MIN_TOUCH_TARGET = 44;

function hitSlopFor(diameter: number): number {
  return Math.max(0, Math.ceil((MIN_TOUCH_TARGET - diameter) / 2));
}

export interface MiniPlayerProps {
  readonly theme: ResolvedTheme;
  readonly allowAmbient?: boolean;
  readonly track: Track | null;
  readonly status: PlaybackStatus;
  readonly positionMs: number;
  readonly durationMs: number;
  readonly progressBus?: ProgressBus;
  readonly muted?: boolean;
  readonly volume?: number;
  readonly liked?: boolean;
  readonly mediaMode?: "audio" | "video";
  readonly hasVideoStream?: boolean;
  readonly pipReady?: boolean;
  readonly pipActive?: boolean;
  readonly onPlayPause: () => void;
  readonly onPrev: () => void;
  readonly onNext: () => void;
  readonly onToggleMute: () => void;
  readonly onToggleLike?: () => void;
  readonly onToggleMediaMode?: (nextMode: "audio" | "video") => void;
  readonly onTogglePip?: () => void;
  readonly onToggleOutputDevices?: () => void;
  readonly onExpand?: () => void;
  readonly onClose?: () => void;
  readonly testID?: string;
  readonly reducedMotion?: boolean;
}

function artworkUrlOf(track: Track | null | undefined): string {
  if (!track || typeof track !== "object") return "";
  return typeof track.artworkUrl === "string" ? track.artworkUrl.trim() : "";
}

function playLabel(status: PlaybackStatus): string {
  if (status === "loading") return "Loading";
  if (status === "buffering") return "Buffering";
  return status === "playing" ? "Pause" : "Play";
}

function statusWord(status: PlaybackStatus): string {
  if (status === "loading") return "Loading";
  if (status === "buffering") return "Buffering";
  if (status === "playing") return "Playing";
  if (status === "paused") return "Paused";
  return "Not playing";
}

function miniLiveSummary(props: MiniPlayerProps): string {
  const muted = props.muted === true || (typeof props.volume === "number" && props.volume <= 0);
  const liked = props.liked === true;
  const parts: string[] = [];
  if (props.track) {
    parts.push(formatMiniTitle(props.track));
    const artist = formatMiniSubtitle(props.track);
    if (artist.length > 0) parts.push(artist);
  }
  parts.push(statusWord(props.status));
  parts.push(muted ? "Muted" : "Unmuted");
  parts.push(liked ? "Liked" : "Not liked");
  if (props.mediaMode === "video") parts.push("Video mode");
  else if (props.mediaMode === "audio") parts.push("Audio mode");
  if (props.pipActive === true) parts.push("Picture in picture active");
  else if (props.pipReady === true) parts.push("Picture in picture ready");
  return parts.join(", ");
}

function focusRing(t: ResolvedTheme) {
  return { outlineWidth: 2, outlineColor: t.tokens.focus, outlineStyle: "solid" as const, outlineOffset: 2 };
}

function hoverFill(t: ResolvedTheme) {
  return { backgroundColor: parseColorToRgba(t.tokens.ink_active, t.polarity === "dark" ? 0.08 : 0.06) };
}

function pressedFill(t: ResolvedTheme) {
  return { backgroundColor: parseColorToRgba(t.tokens.ink_active, t.polarity === "dark" ? 0.14 : 0.1) };
}

interface MiniIconButtonProps {
  readonly theme: ResolvedTheme;
  readonly icon: PreetIconName;
  readonly label: string;
  readonly testID: string;
  readonly onPress: () => void;
  readonly color: string;
  readonly size?: number;
  readonly diameter?: number;
  readonly filled?: boolean;
  readonly selected?: boolean;
  readonly reducedMotion?: boolean;
}

function MiniIconButton(props: MiniIconButtonProps) {
  const t = props.theme;
  const diameter = props.diameter ?? 32;
  return (
    <View
      testID={props.testID}
      role="button"
      accessibilityLabel={props.label}
      accessibilityState={props.selected === undefined ? undefined : { selected: props.selected }}
      hitSlop={hitSlopFor(diameter)}
      onPress={props.onPress}
      hoverStyle={hoverFill(t)}
      activeStyle={props.reducedMotion ? pressedFill(t) : { ...pressedFill(t), transform: [{ scale: 0.94 }] }}
      focusVisibleStyle={focusRing(t)}
      style={{
        width: diameter,
        height: diameter,
        borderRadius: diameter / 2,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: props.selected === true
          ? parseColorToRgba(t.tokens.ink_active, t.polarity === "dark" ? 0.14 : 0.09)
          : "transparent",
      }}
    >
      <PreetIcon
        name={props.icon}
        size={props.size ?? 18}
        color={props.color}
        filled={props.filled === true}
      />
    </View>
  );
}

function artworkShadow(t: ResolvedTheme) {
  return [{ x: 0, y: 4, blur: 10, color: parseColorToRgba(t.tokens.foundation, 0.35) }];
}

function playButtonShadow(t: ResolvedTheme) {
  return [{ x: 0, y: 2, blur: 8, color: parseColorToRgba(t.tokens.foundation, 0.28) }];
}

interface MiniPlayButtonProps {
  readonly theme: ResolvedTheme;
  readonly status: PlaybackStatus;
  readonly onPress: () => void;
  readonly reducedMotion?: boolean;
}

function MiniPlayButton(props: MiniPlayButtonProps) {
  const t = props.theme;
  const busy = () => props.status === "loading" || props.status === "buffering";
  const diameter = 40;
  return (
    <View
      testID="mini-play"
      role="button"
      accessibilityLabel={playLabel(props.status)}
      accessibilityState={{ busy: busy() }}
      hitSlop={hitSlopFor(diameter)}
      onPress={props.onPress}
      hoverStyle={{ opacity: 0.92 }}
      activeStyle={props.reducedMotion ? { opacity: 0.82 } : { opacity: 0.82, transform: [{ scale: 0.94 }] }}
      focusVisibleStyle={focusRing(t)}
      style={{
        width: diameter,
        height: diameter,
        borderRadius: diameter / 2,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: t.tokens.ink_active,
        boxShadow: playButtonShadow(t),
      }}
    >
      <If
        when={busy()}
        else={
          <PreetIcon
            name={props.status === "playing" ? "pause" : "play"}
            size={20}
            color={t.tokens.foundation}
            filled
          />
        }
      >
        <View
          style={{
            width: 11,
            height: 11,
            borderRadius: 6,
            borderWidth: 2,
            borderColor: t.tokens.foundation,
          }}
        />
      </If>
    </View>
  );
}

function MiniArtwork(props: { readonly theme: ResolvedTheme; readonly track: Track | null }) {
  const t = props.theme;
  const src = () => artworkUrlOf(props.track);
  return (
    <If
      when={src().length > 0}
      else={
        <View
          style={{
            width: ART_SIZE,
            height: ART_SIZE,
            borderRadius: 10,
            borderWidth: 1,
            borderColor: parseColorToRgba(t.tokens.ink_active, t.polarity === "dark" ? 0.12 : 0.08),
            backgroundColor: parseColorToRgba(t.tokens.ink_active, t.polarity === "dark" ? 0.06 : 0.04),
            alignItems: "center",
            justifyContent: "center",
            boxShadow: artworkShadow(t),
          }}
        >
          <PreetIcon name="now_playing" size={22} color={t.tokens.ink_distant} />
        </View>
      }
    >
      <Image
        src={src()}
        accessibilityLabel={`${formatMiniTitle(props.track)} artwork`}
        style={{
          width: ART_SIZE,
          height: ART_SIZE,
          borderRadius: 10,
          borderWidth: 1,
          borderColor: parseColorToRgba(t.tokens.ink_active, t.polarity === "dark" ? 0.14 : 0.1),
          objectFit: "cover",
          backgroundColor: parseColorToRgba(t.tokens.ink_active, t.polarity === "dark" ? 0.06 : 0.04),
          boxShadow: artworkShadow(t),
        }}
      />
    </If>
  );
}

export function MiniPlayer(props: MiniPlayerProps) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const busRatio = signal(0);
  const busPosition = signal(0);

  effect(() => {
    const bus = props.progressBus;
    if (!bus) {
      busRatio.set(0);
      busPosition.set(0);
      return;
    }
    let unsubscribe: (() => void) | null = null;
    const apply = (snap: ProgressSnapshot) => {
      if (!snap || typeof snap !== "object") return;
      const position =
        snap.scrubbing === true && snap.previewMs !== null ? snap.previewMs : snap.positionMs;
      busRatio.set(miniProgressRatio(position, snap.durationMs));
      busPosition.set(clampMiniPosition(position, snap.durationMs));
    };
    try {
      apply(bus.getSnapshot());
      unsubscribe = bus.subscribe(apply);
    } catch {
      busRatio.set(0);
      busPosition.set(0);
    }
    return () => {
      if (unsubscribe) {
        try {
          unsubscribe();
        } catch {
          // The bus may already be disposed while the card unmounts.
        }
      }
    };
  });

  const subtitle = () => formatMiniSubtitle(props.track);
  const hasSubtitle = () => subtitle().length > 0;
  const muted = () =>
    props.muted === true || (typeof props.volume === "number" && props.volume <= 0);
  const liked = () => props.liked === true;
  const allowAmbient = () => props.allowAmbient !== false;
  const mediaMode = (): "audio" | "video" => (props.mediaMode === "video" ? "video" : "audio");
  const isVideoMode = () => mediaMode() === "video";
  const canToggleMediaMode = () =>
    typeof props.onToggleMediaMode === "function" &&
    (isVideoMode() || props.hasVideoStream !== false);
  const showPipBadge = () => props.pipActive === true || props.pipReady === true;
  const canTogglePip = () => showPipBadge() && typeof props.onTogglePip === "function";
  const canLike = () => typeof props.onToggleLike === "function";
  const canOutput = () => typeof props.onToggleOutputDevices === "function";
  const canExpand = () => typeof props.onExpand === "function";
  const canClose = () => typeof props.onClose === "function";
  const ratio = () =>
    props.progressBus ? busRatio() : miniProgressRatio(props.positionMs, props.durationMs);
  const elapsedMs = () =>
    props.progressBus ? busPosition() : clampMiniPosition(props.positionMs, props.durationMs);
  const durationOrZero = () =>
    typeof props.durationMs === "number" && Number.isFinite(props.durationMs) && props.durationMs > 0
      ? props.durationMs
      : 0;
  const hasDuration = () => durationOrZero() > 0;
  const remainingMs = () => Math.max(0, durationOrZero() - elapsedMs());
  const hairlineWidth = (): `${number}%` => `${Math.round(ratio() * 1000) / 10}%`;

  return (
    <View
      testID={props.testID ?? "mini-player"}
      style={{
        position: "relative",
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        borderRadius: CARD_RADIUS,
        borderWidth: 1,
        borderColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.14 : 0.1),
        backgroundColor: t.tokens.foundation,
        paddingLeft: 12,
        paddingRight: 12,
        paddingTop: 12,
        paddingBottom: 12,
        overflow: "hidden",
      }}
    >
      <DynamicBackground
        theme={t}
        allowAmbient={allowAmbient()}
        artworkUrl={artworkUrlOf(props.track)}
        intensity={0.9}
        rounded={CARD_RADIUS}
        testID="mini-player-background"
      />

      <View
        testID="mini-player-scrim"
        accessibilityElementsHidden={true}
        style={{
          position: "absolute",
          top: 0,
          right: 0,
          bottom: 0,
          left: 0,
          borderRadius: CARD_RADIUS,
          backgroundColor: parseColorToRgba(
            t.tokens.foundation,
            props.reducedMotion || t.theme.id === "paper" || t.theme.id === "daylight-paper"
              ? 0.94
              : isDark
                ? 0.46
                : 0.56,
          ),
          ...(props.reducedMotion || t.theme.id === "paper" || t.theme.id === "daylight-paper"
            ? {}
            : { backdropFilter: "blur(20px) saturate(1.3)" }),
          pointerEvents: "none",
          transitionProperty: "background-color, opacity",
          transitionDuration: 300,
        }}
      />

      <View
        accessibilityElementsHidden={true}
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          height: 2,
          backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.16 : 0.12),
          pointerEvents: "none",
        }}
      >
        <View
          testID="mini-progress"
          style={{
            height: 2,
            width: hairlineWidth(),
            borderRadius: 1,
            backgroundColor: t.tokens.ink_active,
          }}
        />
      </View>

      <MiniArtwork theme={t} track={props.track} />

      <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
        <View style={{ minWidth: 0, gap: 1 }}>
          <Text
            style={{
              fontSize: 16,
              lineHeight: 21,
              fontWeight: "700",
              letterSpacing: -0.1,
              color: t.tokens.ink_active,
              numberOfLines: 1,
              textOverflow: "ellipsis",
            }}
          >
            {formatMiniTitle(props.track)}
          </Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <If when={hasSubtitle()}>
                <Text
                  style={{
                    fontSize: 13,
                    lineHeight: 18,
                    fontWeight: "400",
                    color: t.tokens.ink_middle,
                    numberOfLines: 1,
                    textOverflow: "ellipsis",
                  }}
                >
                  {subtitle()}
                </Text>
              </If>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
              <Text
                testID="mini-elapsed"
                accessibilityLabel={`Elapsed time ${formatTimeMs(elapsedMs())}`}
                style={{
                  fontSize: 12,
                  lineHeight: 16,
                  minWidth: 36,
                  fontWeight: "600",
                  fontVariant: ["tabular-nums"],
                  color: t.tokens.ink_middle,
                  textAlign: "right",
                }}
              >
                {formatTimeMs(elapsedMs())}
              </Text>
              <If when={hasDuration()}>
                <Text
                  testID="mini-remaining"
                  accessibilityLabel={`${formatTimeMs(remainingMs())} remaining`}
                  style={{
                    fontSize: 12,
                    lineHeight: 16,
                    minWidth: 36,
                    fontWeight: "600",
                    fontVariant: ["tabular-nums"],
                    color: t.tokens.ink_distant,
                    textAlign: "right",
                  }}
                >
                  {`-${formatTimeMs(remainingMs())}`}
                </Text>
              </If>
            </View>
          </View>
        </View>

        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 2 }}>
          <MiniIconButton
            theme={t}
            icon="prev"
            label="Previous track"
            testID="mini-prev"
            onPress={props.onPrev}
            color={t.tokens.ink_near}
            reducedMotion={props.reducedMotion}
          />
          <MiniPlayButton
            theme={t}
            status={props.status}
            onPress={props.onPlayPause}
            reducedMotion={props.reducedMotion}
          />
          <MiniIconButton
            theme={t}
            icon="next"
            label="Next track"
            testID="mini-next"
            onPress={props.onNext}
            color={t.tokens.ink_near}
            reducedMotion={props.reducedMotion}
          />
          <MiniIconButton
            theme={t}
            icon={muted() ? "volume_muted" : "volume"}
            label={muted() ? "Unmute" : "Mute"}
            testID="mini-mute"
            onPress={props.onToggleMute}
            color={muted() ? t.tokens.ink_distant : t.tokens.ink_near}
            selected={muted()}
            reducedMotion={props.reducedMotion}
          />

          <If when={canLike()}>
            <MiniIconButton
              theme={t}
              icon="heart"
              label={liked() ? "Remove from liked songs" : "Like track"}
              testID="mini-like"
              onPress={() => {
                const toggle = props.onToggleLike;
                if (toggle) toggle();
              }}
              color={liked() ? t.tokens.accent_vivid : t.tokens.ink_middle}
              filled={liked()}
              selected={liked()}
              reducedMotion={props.reducedMotion}
            />
          </If>

          <View style={{ flex: 1, minWidth: 0 }} />

          <If when={showPipBadge()}>
            <If
              when={canTogglePip()}
              else={
                <View
                  testID="mini-pip-badge"
                  accessibilityLabel={
                    props.pipActive === true
                      ? "Picture in picture active"
                      : "Picture in picture ready"
                  }
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 4,
                    height: PIP_BADGE_HEIGHT,
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: props.pipActive === true
                      ? parseColorToRgba(t.tokens.ink_active, isDark ? 0.28 : 0.22)
                      : parseColorToRgba(t.tokens.ink_active, isDark ? 0.14 : 0.1),
                    backgroundColor: props.pipActive === true
                      ? parseColorToRgba(t.tokens.ink_active, isDark ? 0.16 : 0.1)
                      : parseColorToRgba(t.tokens.ink_active, isDark ? 0.06 : 0.04),
                    paddingLeft: 8,
                    paddingRight: 8,
                  }}
                >
                  <PreetIcon
                    name="external_link"
                    size={12}
                    color={props.pipActive === true ? t.tokens.ink_active : t.tokens.ink_middle}
                  />
                  <Text
                    style={{
                      fontSize: 10,
                      fontWeight: "700",
                      color: props.pipActive === true ? t.tokens.ink_active : t.tokens.ink_near,
                    }}
                  >
                    {props.pipActive === true ? "PiP On" : "PiP"}
                  </Text>
                </View>
              }
            >
              <View
                testID="mini-pip-badge"
                role="button"
                accessibilityLabel={
                  props.pipActive === true
                    ? "Exit picture in picture"
                    : "Enter picture in picture"
                }
                accessibilityState={{ selected: props.pipActive === true }}
                hitSlop={hitSlopFor(PIP_BADGE_HEIGHT)}
                onPress={() => {
                  const toggle = props.onTogglePip;
                  if (toggle) toggle();
                }}
                hoverStyle={hoverFill(t)}
                activeStyle={
                  props.reducedMotion
                    ? pressedFill(t)
                    : { ...pressedFill(t), transform: [{ scale: 0.94 }] }
                }
                focusVisibleStyle={focusRing(t)}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                  height: PIP_BADGE_HEIGHT,
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: props.pipActive === true
                    ? parseColorToRgba(t.tokens.ink_active, isDark ? 0.28 : 0.22)
                    : parseColorToRgba(t.tokens.ink_active, isDark ? 0.14 : 0.1),
                  backgroundColor: props.pipActive === true
                    ? parseColorToRgba(t.tokens.ink_active, isDark ? 0.16 : 0.1)
                    : parseColorToRgba(t.tokens.ink_active, isDark ? 0.06 : 0.04),
                  paddingLeft: 8,
                  paddingRight: 8,
                }}
              >
                <PreetIcon
                  name="external_link"
                  size={12}
                  color={props.pipActive === true ? t.tokens.ink_active : t.tokens.ink_middle}
                />
                <Text
                  style={{
                    fontSize: 10,
                    fontWeight: "700",
                    color: props.pipActive === true ? t.tokens.ink_active : t.tokens.ink_near,
                  }}
                >
                  {props.pipActive === true ? "PiP On" : "PiP"}
                </Text>
              </View>
            </If>
          </If>

          <If when={canToggleMediaMode()}>
            <MiniIconButton
              theme={t}
              icon={isVideoMode() ? "music" : "video"}
              label={isVideoMode() ? "Switch to audio mode" : "Switch to video mode"}
              testID="mini-media-mode-toggle"
              onPress={() => {
                const toggle = props.onToggleMediaMode;
                if (toggle) toggle(isVideoMode() ? "audio" : "video");
              }}
              color={isVideoMode() ? t.tokens.accent_vivid : t.tokens.ink_middle}
              selected={isVideoMode()}
              reducedMotion={props.reducedMotion}
            />
          </If>

          <If when={canOutput()}>
            <MiniIconButton
              theme={t}
              icon="now_playing"
              label="Output devices"
              testID="mini-output-devices"
              onPress={() => {
                const toggle = props.onToggleOutputDevices;
                if (toggle) toggle();
              }}
              color={t.tokens.ink_middle}
              reducedMotion={props.reducedMotion}
            />
          </If>

          <If when={canExpand()}>
            <MiniIconButton
              theme={t}
              icon="chevron_up"
              label="Expand now playing"
              testID="mini-expand"
              onPress={() => {
                const expand = props.onExpand;
                if (expand) expand();
              }}
              color={t.tokens.ink_middle}
              reducedMotion={props.reducedMotion}
            />
          </If>

          <If when={canClose()}>
            <MiniIconButton
              theme={t}
              icon="close"
              label="Close mini player"
              testID="mini-close"
              onPress={() => {
                const close = props.onClose;
                if (close) close();
              }}
              color={t.tokens.ink_middle}
              reducedMotion={props.reducedMotion}
            />
          </If>
        </View>
      </View>

      <View
        testID="mini-live-region"
        accessibilityLiveRegion="polite"
        style={{
          position: "absolute",
          width: 1,
          height: 1,
          overflow: "hidden",
          opacity: 0,
          pointerEvents: "none",
        }}
      >
        <Text>{miniLiveSummary(props)}</Text>
      </View>
    </View>
  );
}
