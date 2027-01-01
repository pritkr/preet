// Preet desktop v1 — shared transport bar (dock + Now Playing stage).
// Solid semantic tokens only; geometry stays fixed across playback states.
import { Text, View, signal } from "nsh";
import { Slider } from "nsh/base";
import { parseColorToRgba } from "../../kawarp_shader";
import {
  applyUnityDetent,
  clampVolumePct,
  MAX_VOLUME_PCT,
  MIN_VOLUME_PCT,
  UNITY_DETENT_PCT,
  UNITY_VOLUME_PCT,
  type PlaybackStatus,
} from "../../model/player_model";
import type { ResolvedTheme } from "../../themes";
import type { TransportBarProps } from "../v1_props";
import { PreetIcon, type PreetIconName } from "../icons/PreetIcons";
import { formatTimeMs } from "../materials/glass_policy";
import { didCrossUnityDetent, type HapticsController } from "../platform/haptics";
import { formatBoostLabel } from "./player_helpers";
import { formatVolumeReadout, isVolumeBoosted } from "./stage_media";

const finite = (value: number): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);
const safeDuration = (value: number): number => { const d = finite(value); return d > 0 ? d : 0; };
const sliderNumber = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);
const clampPosition = (positionMs: number, durationMs: number): number => {
  const d = safeDuration(durationMs);
  if (d <= 0) return 0;
  return Math.max(0, Math.min(d, finite(positionMs)));
};
const remainingMs = (durationMs: number, positionMs: number): number => {
  const d = safeDuration(durationMs);
  return d <= 0 ? 0 : Math.max(0, d - clampPosition(positionMs, d));
};
const seekMax = (durationMs: number): number => (safeDuration(durationMs) > 0 ? safeDuration(durationMs) : 1);
const clampSeekEvent = (value: unknown, durationMs: number): number => {
  const max = safeDuration(durationMs);
  if (max <= 0) return 0;
  return Math.max(0, Math.min(max, sliderNumber(value)));
};

function playLabel(status: PlaybackStatus): string {
  if (status === "loading") return "Loading";
  if (status === "buffering") return "Buffering";
  return status === "playing" ? "Pause" : "Play";
}

const MIN_TOUCH_TARGET = 44;
function hitSlopFor(size: number): number {
  return Math.max(0, Math.ceil((MIN_TOUCH_TARGET - size) / 2));
}

function statusWord(status: PlaybackStatus): string {
  if (status === "loading") return "Loading";
  if (status === "buffering") return "Buffering";
  return status === "playing" ? "Playing" : "Paused";
}

function shuffleWord(on: boolean): string {
  return on ? "Shuffle on" : "Shuffle off";
}

function repeatWord(repeat: TransportBarProps["repeat"]): string {
  if (repeat === "one") return "Repeat one";
  if (repeat === "all") return "Repeat all";
  return "Repeat off";
}

export type TransportSponsorCategory = "sponsor" | "music_offtopic" | "intro" | "outro" | "interaction" | "selfpromo";

export interface TransportChapter {
  readonly title: string;
  readonly startMs: number;
  readonly endMs?: number;
}

export interface TransportSponsorSegment {
  readonly startMs: number;
  readonly endMs: number;
  readonly category: TransportSponsorCategory;
  readonly uuid?: string;
}

export interface ExtendedTransportBarProps extends TransportBarProps {
  readonly reducedMotion?: boolean;
  readonly haptics?: HapticsController;
  readonly chapters?: readonly TransportChapter[];
  readonly sponsorSegments?: readonly TransportSponsorSegment[];
  readonly playbackRate?: number;
  readonly preservePitch?: boolean;
  readonly onPlaybackRateChange?: (rate: number) => void;
  readonly onTogglePreservePitch?: () => void;
}

type PercentString = `${number}%`;

const percentString = (pct: number): PercentString => `${Math.round(pct * 1000) / 1000}%` as PercentString;
const clampUnit = (value: number): number => Math.max(0, Math.min(1, finite(value)));

const SEEK_TRACK_HEIGHT = 4;
const SEEK_TRACK_TOP = 20;
const SEEK_CHAPTER_TICK_HEIGHT = 14;
const SEEK_CHAPTER_TICK_TOP = SEEK_TRACK_TOP + SEEK_TRACK_HEIGHT / 2 - SEEK_CHAPTER_TICK_HEIGHT / 2;

const SPEED_PRESETS: readonly number[] = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3];
const MIN_PLAYBACK_RATE = 0.25;
const MAX_PLAYBACK_RATE = 3;

function clampPlaybackRate(rate: number | undefined): number {
  const value = typeof rate === "number" && Number.isFinite(rate) ? rate : 1;
  return Math.max(MIN_PLAYBACK_RATE, Math.min(MAX_PLAYBACK_RATE, value));
}

function nextPlaybackRate(current: number): number {
  const clamped = clampPlaybackRate(current);
  for (let i = 0; i < SPEED_PRESETS.length; i += 1) {
    const preset = SPEED_PRESETS[i];
    if (preset > clamped + 1e-6) return clampPlaybackRate(preset);
  }
  return clampPlaybackRate(SPEED_PRESETS[0]);
}

function formatPlaybackRate(rate: number | undefined): string {
  const rounded = Math.round(clampPlaybackRate(rate) * 100) / 100;
  return `${rounded}×`;
}

function sponsorCategoryColor(t: ResolvedTheme, category: TransportSponsorCategory): string {
  switch (category) {
    case "sponsor":
      return parseColorToRgba(t.tokens.status_warning, 1);
    case "intro":
      return parseColorToRgba(t.tokens.ambient_primary, 1);
    case "outro":
      return parseColorToRgba(t.tokens.accent_vivid, 1);
    case "music_offtopic":
      return parseColorToRgba(t.tokens.destructive, 1);
    case "selfpromo":
      return parseColorToRgba(t.tokens.status_ok, 1);
    case "interaction":
      return parseColorToRgba(t.tokens.ink_near, 0.92);
    default:
      return parseColorToRgba(t.tokens.ink_middle, 0.92);
  }
}

interface SponsorOverlay {
  readonly key: number;
  readonly left: PercentString;
  readonly width: PercentString;
  readonly color: string;
}

function sponsorOverlays(
  t: ResolvedTheme,
  durationMs: number,
  segments: readonly TransportSponsorSegment[] | undefined,
): SponsorOverlay[] {
  const duration = safeDuration(durationMs);
  if (duration <= 0 || !Array.isArray(segments)) return [];
  const overlays: SponsorOverlay[] = [];
  for (let i = 0; i < segments.length; i += 1) {
    const segment = segments[i];
    if (!segment) continue;
    const start = finite(segment.startMs);
    const end = finite(segment.endMs);
    if (!(end > start)) continue;
    const leftPct = clampUnit(start / duration) * 100;
    const rightPct = clampUnit(end / duration) * 100;
    const widthPct = rightPct - leftPct;
    if (!(widthPct > 0)) continue;
    overlays.push({
      key: i,
      left: percentString(leftPct),
      width: percentString(widthPct),
      color: sponsorCategoryColor(t, segment.category),
    });
  }
  return overlays;
}

interface ChapterTick {
  readonly key: number;
  readonly left: PercentString;
}

function chapterTicks(
  durationMs: number,
  chapters: readonly TransportChapter[] | undefined,
): ChapterTick[] {
  const duration = safeDuration(durationMs);
  if (duration <= 0 || !Array.isArray(chapters)) return [];
  const ticks: ChapterTick[] = [];
  for (let i = 0; i < chapters.length; i += 1) {
    const chapter = chapters[i];
    if (!chapter) continue;
    const start = finite(chapter.startMs);
    if (!(start > 0) || !(start < duration)) continue;
    ticks.push({ key: i, left: percentString((start / duration) * 100) });
  }
  return ticks;
}

function navDiameter(variant: "dock" | "stage"): number {
  return variant === "stage" ? 40 : 36;
}
function playDiameter(variant: "dock" | "stage"): number {
  return variant === "stage" ? 44 : 40;
}
function focusStyle(t: ResolvedTheme) {
  return { outlineWidth: 2, outlineColor: t.tokens.focus, outlineStyle: "solid" as const, outlineOffset: 2 };
}
function hoverFill(t: ResolvedTheme) {
  return { backgroundColor: parseColorToRgba(t.tokens.ink_active, t.polarity === "dark" ? 0.12 : 0.08) };
}
function pressedFill(t: ResolvedTheme) {
  return { backgroundColor: parseColorToRgba(t.tokens.ink_active, t.polarity === "dark" ? 0.18 : 0.12) };
}

const SCRUB_TOOLTIP_WIDTH = 64;
const SCRUB_TOOLTIP_HEIGHT = 24;

interface TransportControlProps {
  readonly theme: ResolvedTheme;
  readonly icon: PreetIconName;
  readonly color: string;
  readonly label: string;
  readonly stateLabel?: string;
  readonly diameter: number;
  readonly onPress: () => void;
  readonly testID: string;
  readonly selected?: boolean;
  readonly reducedMotion?: boolean;
}

function TransportControl(props: TransportControlProps) {
  const t = props.theme;
  const pressFeedback = props.reducedMotion === true
    ? { opacity: 0.82 }
    : { opacity: 0.86, transform: [{ scale: 0.94 }] };
  return (
    <View
      testID={props.testID}
      role="button"
      accessibilityLabel={props.stateLabel ?? props.label}
      accessibilityHint={props.stateLabel === undefined ? undefined : props.label}
      accessibilityState={props.selected === undefined ? undefined : { selected: props.selected }}
      onPress={props.onPress}
      hitSlop={hitSlopFor(props.diameter)}
      hoverStyle={hoverFill(t)}
      activeStyle={pressFeedback}
      focusVisibleStyle={focusStyle(t)}
      style={{
        width: props.diameter,
        height: props.diameter,
        borderRadius: props.diameter / 2,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: props.selected === true ? parseColorToRgba(t.tokens.ink_active, t.polarity === "dark" ? 0.12 : 0.08) : "transparent",
      }}
    >
      <PreetIcon name={props.icon} size={Math.round(props.diameter * 0.52)} color={props.color} filled={props.icon === "play" || props.icon === "pause"} />
    </View>
  );
}

interface PlayButtonProps {
  readonly theme: ResolvedTheme;
  readonly status: PlaybackStatus;
  readonly diameter: number;
  readonly onPress: () => void;
  readonly reducedMotion?: boolean;
}

function PlayButton(props: PlayButtonProps) {
  const t = props.theme;
  const pressFeedback = props.reducedMotion === true
    ? { opacity: 0.82 }
    : { opacity: 0.84, transform: [{ scale: 0.95 }] };
  return (
    <View
      testID="transport-play"
      role="button"
      accessibilityLabel={playLabel(props.status)}
      accessibilityState={{ busy: props.status === "loading" || props.status === "buffering" }}
      onPress={props.onPress}
      hitSlop={hitSlopFor(props.diameter)}
      hoverStyle={{ opacity: 0.92 }}
      activeStyle={pressFeedback}
      focusVisibleStyle={focusStyle(t)}
      style={{
        width: props.diameter,
        height: props.diameter,
        borderRadius: props.diameter / 2,
        backgroundColor: t.tokens.ink_active,
        boxShadow: [{ x: 0, y: 2, blur: 10, color: parseColorToRgba(t.tokens.foundation, 0.24) }],
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <If
        when={props.status === "loading" || props.status === "buffering"}
        else={<PreetIcon name={props.status === "playing" ? "pause" : "play"} size={Math.round(props.diameter * 0.5)} color={t.tokens.foundation} filled />}
      >
        <View style={{ width: Math.round(props.diameter * 0.28), height: Math.round(props.diameter * 0.28), borderRadius: Math.round(props.diameter * 0.14), borderWidth: 2, borderColor: t.tokens.foundation }} />
      </If>
    </View>
  );
}

export function TransportBar(props: ExtendedTransportBarProps) {
  const t = props.theme;
  const isStage = () => props.variant === "stage";
  const reducedMotion = () => props.reducedMotion ?? t.reducedMotion === true;
  const showTotal = signal(false);
  const scrubMs = signal<number | null>(null);
  const seekWidth = signal(0);
  const volumePct = () => clampVolumePct(props.volume);
  const boosted = () => isVolumeBoosted(volumePct(), props.muted);
  const atUnity = () => !props.muted && volumePct() === UNITY_VOLUME_PCT;
  const displayMs = () => {
    const scrub = scrubMs();
    return clampPosition(scrub === null ? props.positionMs : scrub, props.durationMs);
  };
  const scrubbing = () => scrubMs() !== null;
  const timeBase = { fontSize: 12, lineHeight: 16, fontVariant: ["tabular-nums" as const], color: t.tokens.ink_middle, minWidth: 48 };
  const liveSummary = () => {
    const base = statusWord(props.status);
    if (!isStage()) return base;
    return `${base}, ${shuffleWord(props.shuffle)}, ${repeatWord(props.repeat)}`;
  };
  const rightTimeText = () => showTotal()
    ? formatTimeMs(safeDuration(props.durationMs))
    : `-${formatTimeMs(remainingMs(props.durationMs, displayMs()))}`;
  const scrubTooltipLeft = () => {
    const width = seekWidth();
    const duration = safeDuration(props.durationMs);
    const ratio = duration > 0 ? displayMs() / duration : 0;
    const maxLeft = Math.max(0, width - SCRUB_TOOLTIP_WIDTH);
    return Math.max(0, Math.min(maxLeft, ratio * width - SCRUB_TOOLTIP_WIDTH / 2));
  };
  const previewSeek = (raw: unknown) => {
    const next = clampSeekEvent(raw, props.durationMs);
    scrubMs.set(next);
    props.onSeekPreview(next);
  };
  const commitSeek = (raw: unknown) => {
    const next = clampSeekEvent(raw, props.durationMs);
    scrubMs.set(null);
    props.onSeekCommit(next);
  };
  const changeVolume = (raw: unknown) => {
    const previous = volumePct();
    const next = applyUnityDetent(clampVolumePct(sliderNumber(raw)), UNITY_DETENT_PCT);
    if (didCrossUnityDetent(previous, next, UNITY_VOLUME_PCT)) {
      props.haptics?.trigger("detent");
    }
    props.onSetVolume(next);
  };
  const resetVolume = () => {
    props.haptics?.trigger(atUnity() ? "selection" : "detent");
    props.onSetVolume(UNITY_VOLUME_PCT);
  };
  const volumeStateText = () => {
    if (props.muted) return "Muted";
    if (boosted()) return `${volumePct()}%, ${formatBoostLabel(volumePct())}`;
    if (atUnity()) return "100%, unity";
    return `${volumePct()}%`;
  };
  const seekOverlays = () => sponsorOverlays(t, props.durationMs, props.sponsorSegments);
  const seekChapters = () => chapterTicks(props.durationMs, props.chapters);
  const showSeekOverlays = () => safeDuration(props.durationMs) > 0 && (seekOverlays().length > 0 || seekChapters().length > 0);
  const hasSpeedControl = () => typeof props.onPlaybackRateChange === "function";
  const hasPitchControl = () => typeof props.onTogglePreservePitch === "function";
  const showPlaybackControls = () => isStage() && (hasSpeedControl() || hasPitchControl());
  const currentRate = () => clampPlaybackRate(props.playbackRate);
  const speedActive = () => Math.abs(currentRate() - 1) > 1e-6;
  const pitchLocked = () => props.preservePitch ?? true;
  const cyclePlaybackRate = () => {
    if (typeof props.onPlaybackRateChange === "function") props.onPlaybackRateChange(nextPlaybackRate(currentRate()));
  };
  const togglePreservePitch = () => {
    if (typeof props.onTogglePreservePitch === "function") props.onTogglePreservePitch();
  };
  const pillStyle = (selected: boolean) => ({
    minWidth: 44,
    minHeight: 44,
    paddingLeft: 12,
    paddingRight: 12,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: selected
      ? parseColorToRgba(t.tokens.ink_active, t.polarity === "dark" ? 0.28 : 0.22)
      : parseColorToRgba(t.tokens.ink_active, t.polarity === "dark" ? 0.12 : 0.1),
    backgroundColor: selected
      ? parseColorToRgba(t.tokens.ink_active, t.polarity === "dark" ? 0.14 : 0.09)
      : parseColorToRgba(t.tokens.ink_active, t.polarity === "dark" ? 0.05 : 0.04),
    alignItems: "center" as const,
    justifyContent: "center" as const,
  });

  return (
    <View testID="transport-bar" style={{ width: "100%", gap: 6, alignItems: "stretch" }}>
      <View
        testID="transport-live-region"
        accessibilityLiveRegion="polite"
        style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", opacity: 0 }}
      >
        <Text>{liveSummary()}</Text>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10 }}>
        <If when={isStage()}>
          <TransportControl
            theme={t}
            icon="shuffle"
            color={props.shuffle ? t.tokens.ink_active : t.tokens.ink_middle}
            label={props.shuffle ? "Turn shuffle off" : "Turn shuffle on"}
            stateLabel={shuffleWord(props.shuffle)}
            selected={props.shuffle}
            diameter={44}
            onPress={props.onToggleShuffle}
            testID="transport-shuffle"
            reducedMotion={reducedMotion()}
          />
        </If>
        <TransportControl theme={t} icon="prev" color={t.tokens.ink_active} label="Previous track" diameter={navDiameter(props.variant)} onPress={props.onPrev} testID="transport-prev" reducedMotion={reducedMotion()} />
        <PlayButton theme={t} status={props.status} diameter={playDiameter(props.variant)} onPress={props.onPlayPause} reducedMotion={reducedMotion()} />
        <TransportControl theme={t} icon="next" color={t.tokens.ink_active} label="Next track" diameter={navDiameter(props.variant)} onPress={props.onNext} testID="transport-next" reducedMotion={reducedMotion()} />
        <If when={isStage()}>
          <TransportControl
            theme={t}
            icon={props.repeat === "one" ? "repeat_one" : "repeat"}
            color={props.repeat !== "off" ? t.tokens.ink_active : t.tokens.ink_middle}
            label={props.repeat === "one" ? "Repeat 1" : props.repeat === "all" ? "Repeat All" : "Repeat"}
            stateLabel={repeatWord(props.repeat)}
            selected={props.repeat !== "off"}
            diameter={44}
            onPress={props.onCycleRepeat}
            testID="transport-repeat"
            reducedMotion={reducedMotion()}
          />
        </If>
      </View>

      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Text
          testID="transport-elapsed"
          accessibilityLabel={`Elapsed time ${formatTimeMs(displayMs())}`}
          style={[timeBase, { textAlign: "left", color: scrubbing() ? t.tokens.ink_active : t.tokens.ink_middle }]}
        >
          {formatTimeMs(displayMs())}
        </Text>
        <View
          style={{ flex: 1, minWidth: 0, position: "relative" }}
          onLayout={(e) => {
            const width = e.bounds.size.width;
            if (typeof width === "number" && Number.isFinite(width) && width > 0) seekWidth.set(width);
          }}
        >
          <If when={scrubbing()}>
            <View
              testID="transport-seek-tooltip"
              accessibilityElementsHidden={true}
              style={{
                position: "absolute",
                top: -28,
                left: scrubTooltipLeft(),
                pointerEvents: "none",
                width: SCRUB_TOOLTIP_WIDTH,
                height: SCRUB_TOOLTIP_HEIGHT,
                zIndex: 10,
                borderRadius: 8,
                borderWidth: 1,
                borderColor: parseColorToRgba(t.tokens.ink_active, t.polarity === "dark" ? 0.16 : 0.12),
                backgroundColor: parseColorToRgba(t.tokens.foundation, t.polarity === "dark" ? 0.88 : 0.94),
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text style={{ fontSize: 11, lineHeight: 16, fontWeight: "700", fontVariant: ["tabular-nums" as const], color: t.tokens.ink_active }}>
                {formatTimeMs(displayMs())}
              </Text>
            </View>
          </If>
          <Slider
            testID="transport-seek"
            min={0}
            max={seekMax(props.durationMs)}
            step={0}
            value={displayMs()}
            disabled={!(safeDuration(props.durationMs) > 0)}
            accessibilityLabel="Seek playback position"
            accessibilityState={{ disabled: !(safeDuration(props.durationMs) > 0) }}
            accessibilityValue={{ min: 0, max: safeDuration(props.durationMs), now: displayMs(), text: formatTimeMs(displayMs()) }}
            onChange={(e) => previewSeek(e.value)}
            onChangeEnd={(e) => commitSeek(e.value)}
            style={{ width: "100%", borderRadius: 8 }}
            focusVisibleStyle={focusStyle(t)}
            disabledStyle={{ opacity: 0.5 }}
            trackStyle={{ height: 44, justifyContent: "center" }}
            indicatorStyle={{ height: 4, borderRadius: 2, backgroundColor: parseColorToRgba(t.tokens.ink_active, t.polarity === "dark" ? 0.2 : 0.16) }}
            rangeStyle={{ height: 4, borderRadius: 2, backgroundColor: t.tokens.ink_active }}
            thumbStyle={{ width: 12, height: 12, borderRadius: 6, backgroundColor: t.tokens.ink_active, borderWidth: 1, borderColor: parseColorToRgba(t.tokens.foundation, 0.55) }}
          />
          <If when={showSeekOverlays()}>
            <View
              testID="transport-seek-overlay"
              accessibilityElementsHidden={true}
              style={{
                position: "absolute",
                left: 0,
                right: 0,
                top: SEEK_TRACK_TOP,
                height: SEEK_TRACK_HEIGHT,
                pointerEvents: "none",
              }}
            >
              <Each of={seekOverlays()} key={(segment) => String(segment.key)}>
                {(segment) => (
                  <View
                    testID={`transport-sponsor-segment-${segment().key}`}
                    style={{
                      position: "absolute",
                      left: segment().left,
                      width: segment().width,
                      minWidth: 3,
                      top: -1,
                      bottom: -1,
                      borderRadius: 3,
                      zIndex: 1,
                      backgroundColor: segment().color,
                    }}
                  />
                )}
              </Each>
              <Each of={seekChapters()} key={(tick) => String(tick.key)}>
                {(tick) => (
                  <View
                    testID={`transport-chapter-tick-${tick().key}`}
                    style={{
                      position: "absolute",
                      left: tick().left,
                      top: SEEK_CHAPTER_TICK_TOP - SEEK_TRACK_TOP,
                      width: 2,
                      height: SEEK_CHAPTER_TICK_HEIGHT,
                      marginLeft: -1,
                      borderRadius: 1,
                      zIndex: 2,
                      backgroundColor: t.tokens.foundation,
                      boxShadow: `0px 0px 0px 1px ${parseColorToRgba(t.tokens.ink_active, 0.55)}`,
                    }}
                  />
                )}
              </Each>
            </View>
          </If>
        </View>
        <View
          testID="transport-duration-toggle"
          role="button"
          accessibilityLabel={showTotal() ? "Show remaining time" : "Show total duration"}
          accessibilityState={{ selected: showTotal() }}
          accessibilityValue={{ text: rightTimeText() }}
          onPress={() => showTotal.set(!showTotal())}
          hoverStyle={hoverFill(t)}
          activeStyle={pressedFill(t)}
          focusVisibleStyle={focusStyle(t)}
          style={{ minWidth: 44, minHeight: 44, borderRadius: 10, alignItems: "center", justifyContent: "center" }}
        >
          <Text testID="transport-time-readout" style={[timeBase, { textAlign: "right" }]}>
            {rightTimeText()}
          </Text>
        </View>
      </View>

      <If when={isStage()}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10 }}>
          <View
            testID="transport-mute"
            role="button"
            accessibilityLabel={props.muted ? "Unmute" : "Mute"}
            accessibilityState={{ selected: props.muted }}
            onPress={props.onToggleMute}
            hoverStyle={hoverFill(t)}
            activeStyle={pressedFill(t)}
            focusVisibleStyle={focusStyle(t)}
            style={{ width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" }}
          >
            <PreetIcon name={props.muted ? "volume_muted" : "volume"} size={18} color={props.muted ? t.tokens.ink_distant : t.tokens.ink_near} />
          </View>
          <View style={{ width: 160, position: "relative" }}>
            <View
              testID="transport-volume-unity-tick"
              accessibilityElementsHidden={true}
              style={{
                position: "absolute",
                left: 79,
                pointerEvents: "none",
                top: 14,
                width: 2,
                height: 16,
                borderRadius: 1,
                zIndex: 2,
                backgroundColor: atUnity() ? t.tokens.ink_active : parseColorToRgba(t.tokens.ink_middle, 0.55),
              }}
            />
            <Slider
              testID="transport-volume"
              min={MIN_VOLUME_PCT}
              max={MAX_VOLUME_PCT}
              step={5}
              value={volumePct()}
              accessibilityLabel="Volume"
              accessibilityHint="Zero to 200 percent. Snaps to 100 percent unity."
              accessibilityValue={{ min: MIN_VOLUME_PCT, max: MAX_VOLUME_PCT, now: volumePct(), text: volumeStateText() }}
              onChange={(e) => changeVolume(e.value)}
              style={{ borderRadius: 8 }}
              focusVisibleStyle={focusStyle(t)}
              trackStyle={{ height: 44, justifyContent: "center" }}
              indicatorStyle={{ height: 4, borderRadius: 2, backgroundColor: parseColorToRgba(t.tokens.ink_active, t.polarity === "dark" ? 0.2 : 0.16) }}
              rangeStyle={{ height: 4, borderRadius: 2, backgroundColor: boosted() ? t.tokens.status_warning : props.muted ? t.tokens.ink_distant : t.tokens.ink_active }}
              thumbStyle={{ width: 12, height: 12, borderRadius: 6, backgroundColor: boosted() ? t.tokens.status_warning : props.muted ? t.tokens.ink_middle : t.tokens.ink_active, borderWidth: 1, borderColor: parseColorToRgba(t.tokens.foundation, 0.55) }}
            />
          </View>
          <View
            testID="transport-volume-readout"
            role="button"
            accessibilityLabel="Reset volume to 100%"
            accessibilityValue={{ text: volumeStateText() }}
            accessibilityHint={atUnity() ? "Volume is at unity" : "Snaps volume back to unity"}
            onPress={resetVolume}
            hoverStyle={hoverFill(t)}
            activeStyle={pressedFill(t)}
            focusVisibleStyle={focusStyle(t)}
            style={{ minWidth: 56, minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: 10 }}
          >
            <Text
              style={{
                fontSize: 11,
                lineHeight: 14,
                fontWeight: "600",
                fontVariant: ["tabular-nums" as const],
                textAlign: "center",
                color: boosted() ? t.tokens.status_warning : atUnity() ? t.tokens.ink_active : t.tokens.ink_middle,
              }}
            >
              {formatVolumeReadout(volumePct(), props.muted)}
            </Text>
            <If when={boosted()}>
              <Text
                testID="transport-volume-boost"
                style={{
                  fontSize: 9,
                  lineHeight: 12,
                  fontWeight: "700",
                  fontVariant: ["tabular-nums" as const],
                  textAlign: "center",
                  color: t.tokens.status_warning,
                }}
              >
                {formatBoostLabel(volumePct())}
              </Text>
            </If>
            <If when={atUnity()}>
              <Text
                testID="transport-volume-unity"
                style={{
                  fontSize: 9,
                  lineHeight: 12,
                  fontWeight: "700",
                  textAlign: "center",
                  color: t.tokens.ink_active,
                }}
              >
                Unity
              </Text>
            </If>
          </View>
        </View>
      </If>

      <If when={showPlaybackControls()}>
        <View
          testID="transport-playback-controls"
          style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10 }}
        >
          <If when={hasSpeedControl()}>
            <View
              testID="transport-speed"
              role="button"
              accessibilityLabel={`Playback speed ${formatPlaybackRate(currentRate())}`}
              accessibilityHint="Cycles playback speed"
              accessibilityValue={{ text: formatPlaybackRate(currentRate()) }}
              onPress={cyclePlaybackRate}
              hoverStyle={hoverFill(t)}
              activeStyle={pressedFill(t)}
              focusVisibleStyle={focusStyle(t)}
              style={pillStyle(speedActive())}
            >
              <Text
                style={{
                  fontSize: 12,
                  lineHeight: 16,
                  fontWeight: "700",
                  fontVariant: ["tabular-nums" as const],
                  color: speedActive() ? t.tokens.ink_active : t.tokens.ink_near,
                }}
              >
                {formatPlaybackRate(currentRate())}
              </Text>
            </View>
          </If>
          <If when={hasPitchControl()}>
            <View
              testID="transport-pitch-lock"
              role="button"
              accessibilityLabel={pitchLocked() ? "Pitch lock" : "Pitch free"}
              accessibilityState={{ selected: pitchLocked() }}
              onPress={togglePreservePitch}
              hoverStyle={hoverFill(t)}
              activeStyle={pressedFill(t)}
              focusVisibleStyle={focusStyle(t)}
              style={pillStyle(pitchLocked())}
            >
              <Text
                style={{
                  fontSize: 12,
                  lineHeight: 16,
                  fontWeight: "600",
                  color: pitchLocked() ? t.tokens.ink_active : t.tokens.ink_middle,
                }}
              >
                {pitchLocked() ? "Pitch lock" : "Pitch free"}
              </Text>
            </View>
          </If>
        </View>
      </If>
    </View>
  );
}
