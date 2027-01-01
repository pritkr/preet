// Preet desktop v1 — floating dock player bar. The single glass surface (Dock, radius 22).
// Rows, tiles and text stay solid; semantic tokens only, zero raw hex.
import { Image, Text, View, signal } from "nsh";
import { Slider } from "nsh/base";
import { parseColorToRgba } from "../../kawarp_shader";
import type { ResolvedTheme } from "../../themes";
import type { FloatingDockProps, LayoutMode } from "../v1_props";
import {
  applyUnityDetent,
  BOOST_SAFETY_THRESHOLD_PCT,
  clampVolumePct,
  MAX_VOLUME_PCT,
  requiresBoostSafetyWarning,
  UNITY_DETENT_PCT,
  UNITY_VOLUME_PCT,
  type RepeatMode,
} from "../../model/player_model";
import { PreetIcon, type PreetIconName } from "../icons/PreetIcons";
import { formatTimeMs, glassProps } from "../materials/glass_policy";
import { didCrossUnityDetent, type HapticsController } from "../platform/haptics";

function clean(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function sliderNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function repeatText(mode: RepeatMode): string {
  if (mode === "one") return "One";
  if (mode === "all") return "All";
  return "Off";
}

function dockButtonStates(t: ResolvedTheme) {
  const isDark = t.polarity === "dark";
  return {
    hoverStyle: {
      backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.08),
    },
    activeStyle: t.reducedMotion
      ? { opacity: 0.84 }
      : { opacity: 0.82, transform: [{ scale: 0.95 }] },
    focusVisibleStyle: {
      outlineWidth: 2,
      outlineColor: t.tokens.focus,
      outlineStyle: "solid" as const,
      outlineOffset: 2,
    },
  };
}

interface DockSpacing {
  readonly inset: number;
  readonly paddingX: number;
  readonly gap: number;
  readonly trackWidth: number;
  readonly volumeWidth: number;
}

function dockSpacing(mode: LayoutMode): DockSpacing {
  if (mode === "compact") {
    return { inset: 8, paddingX: 8, gap: 4, trackWidth: 112, volumeWidth: 52 };
  }
  if (mode === "rail") {
    return { inset: 12, paddingX: 14, gap: 10, trackWidth: 184, volumeWidth: 72 };
  }
  return { inset: 16, paddingX: 16, gap: 14, trackWidth: 228, volumeWidth: 88 };
}

interface DockButtonProps {
  readonly theme: ResolvedTheme;
  readonly icon: PreetIconName;
  readonly label: string;
  readonly testID: string;
  readonly active?: boolean;
  readonly disabled?: boolean;
  readonly filled?: boolean;
  readonly primary?: boolean;
  readonly onPress: () => void;
}

function DockButton(props: DockButtonProps) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const active = () => props.active === true;
  const disabled = () => props.disabled === true;
  const primary = () => props.primary === true;
  const iconColor = () =>
    primary()
      ? isDark
        ? "rgba(16,18,20,0.96)"
        : t.tokens.foundation
      : disabled()
        ? parseColorToRgba(t.tokens.ink_middle, 0.38)
        : active()
          ? t.tokens.ink_active
          : props.filled
            ? isDark
              ? "rgba(255,255,255,0.9)"
              : t.tokens.ink_active
            : isDark
              ? "rgba(255,255,255,0.68)"
              : t.tokens.ink_middle;
  return (
    <View
      testID={props.testID}
      role="button"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: disabled(), selected: active() }}
      onPress={() => {
        if (!disabled()) props.onPress();
      }}
      {...dockButtonStates(t)}
      style={{
        width: 44,
        height: 44,
        borderRadius: 22,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: primary()
          ? isDark
            ? "rgba(255,255,255,0.96)"
            : t.tokens.ink_active
          : active()
            ? isDark
              ? "rgba(255,255,255,0.12)"
              : parseColorToRgba(t.tokens.ink_active, 0.08)
            : undefined,
      }}
    >
      <PreetIcon
        name={props.icon}
        size={primary() ? 20 : 18}
        filled={props.filled === true}
        color={iconColor()}
      />
    </View>
  );
}

export type FloatingDockViewProps = FloatingDockProps & {
  readonly bottomOffset?: number;
  readonly zIndex?: number;
  readonly haptics?: HapticsController;
  readonly keyboardVisible?: boolean;
};

export function FloatingDock(props: FloatingDockViewProps) {
  const t = props.theme;
  const mode = props.mode;
  const artworkHovered = signal(false);
  if (mode === "compact" && props.keyboardVisible === true) return null;

  const hasTrack = () => props.track !== null;
  const title = () => clean(props.track?.title) || "Not playing";
  const artist = () => clean(props.track?.artist) || "Preet";
  const artworkUrl = () => clean(props.track?.artworkUrl);
  const durationMs = () =>
    typeof props.durationMs === "number" && Number.isFinite(props.durationMs)
      ? Math.max(0, props.durationMs)
      : 0;
  const maxDurationMs = () => Math.max(1000, durationMs());
  const positionMs = () => {
    const raw = typeof props.positionMs === "number" && Number.isFinite(props.positionMs) ? props.positionMs : 0;
    return Math.max(0, Math.min(maxDurationMs(), raw));
  };
  const canSeek = () => hasTrack() && durationMs() > 0;
  const playing = () => props.status === "playing";
  const busy = () => props.status === "loading" || props.status === "buffering";
  const playLabel = () => (busy() ? "Loading" : playing() ? "Pause" : "Play");
  const volumePct = () => clampVolumePct(props.volume);
  const muted = () => props.muted === true || volumePct() === 0;
  const shownVolume = () => (muted() ? 0 : volumePct());
  const boosted = () => volumePct() > UNITY_VOLUME_PCT;
  const boostWarning = () =>
    requiresBoostSafetyWarning(UNITY_VOLUME_PCT, volumePct(), false);

  const previewSeek = (raw: number) => {
    if (!canSeek()) return;
    props.onSeekPreview(Math.max(0, Math.min(maxDurationMs(), raw)));
  };
  const commitSeek = (raw: number) => {
    if (!canSeek()) return;
    props.onSeekCommit(Math.max(0, Math.min(maxDurationMs(), raw)));
  };
  const changeVolume = (raw: number) => {
    const next = applyUnityDetent(clampVolumePct(raw), UNITY_DETENT_PCT);
    if (didCrossUnityDetent(volumePct(), next, UNITY_VOLUME_PCT)) {
      props.haptics?.trigger("detent");
    }
    props.onSetVolume(next);
  };
  const hapticPress = (
    event: "selection" | "impact_light",
    action: () => void,
  ) => () => {
    props.haptics?.trigger(event);
    action();
  };

  const isDark = t.polarity === "dark";
  const spacing = dockSpacing(mode);

  // Flush full-width Aeri bottom player bar on desktop; compact clears <BottomNavBar>.
  const dockGlass = glassProps(t, "Dock", 0, {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: mode === "compact" ? props.bottomOffset ?? 0 : 0,
    zIndex: props.zIndex ?? 30,
    height: 76,
    overflow: "hidden",
    borderRadius: 0,
    borderWidth: 0,
    borderTopWidth: 1,
    borderTopColor: isDark
      ? "rgba(255,255,255,0.08)"
      : parseColorToRgba(t.tokens.ink_active, 0.1),
    backdropFilter: "none",
    backgroundColor: isDark
      ? "rgba(14,14,18,0.90)"
      : parseColorToRgba(t.tokens.foundation, 0.90),
    boxShadow: "none",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: spacing.gap,
    paddingLeft: spacing.paddingX,
    paddingRight: spacing.paddingX,
  });

  const buttonStates = dockButtonStates(t);

  return (
    <View
      testID="floating-dock"
      role="region"
      accessibilityLabel="Playback controls"
      {...dockGlass}
    >
      <View style={{ position: "absolute", top: 0, left: 0, right: 0, height: 16 }}>
        <Slider
          testID="floating-dock-seek"
          min={0}
          max={maxDurationMs()}
          step={250}
          value={positionMs()}
          disabled={!canSeek()}
          accessibilityLabel="Seek playback position"
          onChange={(event) => {
            const next = sliderNumber(event.value);
            if (next !== null) previewSeek(next);
          }}
          onChangeEnd={(event) => {
            const next = sliderNumber(event.value);
            if (next !== null) commitSeek(next);
          }}
          trackStyle={{ height: 16, justifyContent: "flex-start" }}
          indicatorStyle={{ height: 2.5, backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.16 : 0.14) }}
          rangeStyle={{ height: 2.5, backgroundColor: t.tokens.ink_active }}
          thumbStyle={{ width: 10, height: 10, borderRadius: 5, backgroundColor: t.tokens.ink_active }}
        />
      </View>

      <View
        testID="floating-dock-track"
        role="button"
        accessibilityLabel={hasTrack() ? `Open Now Playing for ${title()}` : "Open Now Playing"}
        accessibilityState={{ expanded: props.nowPlayingOpen }}
        onPress={props.onOpenNowPlaying}
        onMouseEnter={() => artworkHovered.set(true)}
        onMouseLeave={() => artworkHovered.set(false)}
        {...buttonStates}
        style={{
          ...(mode === "compact" ? { flex: 1 } : { width: spacing.trackWidth }),
          minWidth: 0,
          minHeight: 44,
          flexDirection: "row",
          alignItems: "center",
          gap: mode === "compact" ? 8 : 10,
          borderRadius: 12,
          paddingLeft: 2,
          paddingRight: mode === "compact" ? 4 : 6,
          paddingTop: 4,
          paddingBottom: 4,
        }}
      >
        <View style={{ position: "relative", width: 44, height: 44 }}>
          <If
            when={artworkUrl().length > 0}
            else={
              <View
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: 10,
                  backgroundColor: t.tokens.surface,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <PreetIcon name="now_playing" size={18} color={t.tokens.ink_distant} />
              </View>
            }
          >
            <Image
              src={artworkUrl()}
              accessibilityLabel={`${title()} album artwork`}
              style={{
                width: 44,
                height: 44,
                borderRadius: 10,
                objectFit: "cover",
                backgroundColor: t.tokens.surface,
                borderWidth: 1,
                borderColor: parseColorToRgba(t.tokens.hairline_top, isDark ? 0.48 : 0.68),
                boxShadow: `0px 2px 10px ${parseColorToRgba(t.tokens.foundation, isDark ? 0.45 : 0.14)}`,
              }}
            />
          </If>
          <If when={artworkHovered()}>
            <View
              testID="floating-dock-artwork-badge"
              style={{
                position: "absolute",
                top: 2,
                right: 2,
                width: 20,
                height: 20,
                borderRadius: 10,
                backgroundColor: parseColorToRgba(t.tokens.foundation, isDark ? 0.72 : 0.82),
                borderWidth: 1,
                borderColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.18 : 0.14),
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <PreetIcon name="chevron_up" size={14} color={t.tokens.ink_active} />
            </View>
          </If>
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
          <Text
            style={{
              fontSize: 13.5,
              lineHeight: 17,
              fontWeight: "600",
              color: isDark ? "rgba(255,255,255,0.95)" : t.tokens.ink_active,
              numberOfLines: 1,
              textOverflow: "ellipsis",
            }}
          >
            {title()}
          </Text>
          <Text
            style={{
              fontSize: 12,
              lineHeight: 15,
              color: isDark ? "rgba(255,255,255,0.66)" : t.tokens.ink_middle,
              numberOfLines: 1,
              textOverflow: "ellipsis",
            }}
          >
            {artist()}
          </Text>
          <If when={mode === "compact"}>
            <Text
              style={{
                fontSize: 10,
                lineHeight: 13,
                color: t.tokens.ink_distant,
                fontVariant: ["tabular-nums"],
              }}
            >
              {hasTrack() ? `${formatTimeMs(positionMs())} / ${formatTimeMs(durationMs())}` : "No track"}
            </Text>
          </If>
        </View>
      </View>

      <View
        role="group"
        accessibilityLabel="Transport controls"
        style={{ flexDirection: "row", alignItems: "center", gap: 2 }}
      >
        <If when={mode !== "compact"}>
          <DockButton
            theme={t}
            icon="shuffle"
            label={props.shuffle ? "Disable shuffle" : "Enable shuffle"}
            testID="floating-dock-shuffle"
            active={props.shuffle}
            onPress={hapticPress("selection", props.onToggleShuffle)}
          />
        </If>
        <DockButton
          theme={t}
          icon="prev"
          label="Previous track"
          testID="floating-dock-prev"
          disabled={!hasTrack()}
          filled
          onPress={hapticPress("impact_light", props.onPrev)}
        />
        <DockButton
          theme={t}
          icon={playing() ? "pause" : "play"}
          label={playLabel()}
          testID="floating-dock-play"
          primary
          disabled={!hasTrack()}
          filled
          onPress={hapticPress("impact_light", props.onPlayPause)}
        />
        <DockButton
          theme={t}
          icon="next"
          label="Next track"
          testID="floating-dock-next"
          disabled={!hasTrack()}
          filled
          onPress={hapticPress("impact_light", props.onNext)}
        />
        <If when={mode !== "compact"}>
          <DockButton
            theme={t}
            icon={props.repeat === "one" ? "repeat_one" : "repeat"}
            label={`Cycle repeat mode (current: ${repeatText(props.repeat)})`}
            testID="floating-dock-repeat"
            active={props.repeat !== "off"}
            onPress={hapticPress("selection", props.onCycleRepeat)}
          />
        </If>
      </View>

      <View
        role="group"
        accessibilityLabel="Playback options and volume"
        style={{ flexDirection: "row", alignItems: "center", gap: 4 }}
      >
        <If when={mode !== "compact"}>
          <Text
            testID="floating-dock-timecode"
            style={{
              fontSize: 12,
              lineHeight: 15,
              color: isDark ? "rgba(255,255,255,0.68)" : t.tokens.ink_middle,
              fontVariant: ["tabular-nums"],
              paddingRight: 4,
            }}
          >
            {hasTrack() ? `${formatTimeMs(positionMs())} / ${formatTimeMs(durationMs())}` : "0:00 / 0:00"}
          </Text>
        </If>
        <DockButton
          theme={t}
          icon="lyrics"
          label="Open lyrics"
          testID="floating-dock-lyrics"
          onPress={hapticPress("selection", props.onToggleLyrics)}
        />
        <DockButton
          theme={t}
          icon="queue"
          label="Open queue"
          testID="floating-dock-queue"
          onPress={hapticPress("selection", props.onToggleQueue)}
        />
        <If when={mode !== "compact" && typeof props.onToggleMediaMode === "function"}>
          <DockButton
            theme={t}
            icon="video"
            label={props.mediaMode === "video" ? "Switch to audio mode" : "Switch to music video"}
            testID="floating-dock-video"
            active={props.mediaMode === "video"}
            onPress={hapticPress("selection", () => props.onToggleMediaMode?.())}
          />
        </If>
        <If when={mode !== "compact" && typeof props.onToggleOutputDevices === "function"}>
          <DockButton
            theme={t}
            icon="radio"
            label="Output devices"
            testID="floating-dock-output-devices"
            active={props.outputDevicesOpen === true}
            onPress={hapticPress("selection", () => props.onToggleOutputDevices?.())}
          />
        </If>
        <If when={mode === "expanded" && typeof props.onToggleMiniPlayer === "function"}>
          <DockButton
            theme={t}
            icon="now_playing"
            label={props.miniPlayerOpen ? "Hide mini player" : "Show mini player"}
            testID="floating-dock-mini-player"
            active={props.miniPlayerOpen === true}
            onPress={hapticPress("selection", () => props.onToggleMiniPlayer?.())}
          />
        </If>

        <If when={mode !== "compact"}>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 2,
              paddingLeft: 2,
              paddingRight: 4,
            }}
          >
            <DockButton
              theme={t}
              icon={muted() ? "volume_muted" : "volume"}
              label={muted() ? "Unmute volume" : "Mute volume"}
              testID="floating-dock-volume-mute"
              onPress={hapticPress("selection", props.onToggleMute)}
            />
            <Slider
              testID="floating-dock-volume"
              min={0}
              max={MAX_VOLUME_PCT}
              step={5}
              value={shownVolume()}
              accessibilityLabel="Volume, 0 to 200 percent"
              onChange={(event) => {
                const next = sliderNumber(event.value);
                if (next !== null) changeVolume(next);
              }}
              style={{ width: spacing.volumeWidth }}
              trackStyle={{ height: 44, justifyContent: "center" }}
              indicatorStyle={{ height: 3, backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.18 : 0.15) }}
              rangeStyle={{ height: 3, backgroundColor: t.tokens.ink_active }}
              thumbStyle={{ width: 10, height: 10, borderRadius: 5, backgroundColor: t.tokens.ink_active }}
            />
            <Text
              testID="floating-dock-volume-value"
              style={{
                fontSize: 11,
                fontWeight: "600",
                color: t.tokens.ink_middle,
                minWidth: 30,
                textAlign: "right",
                fontVariant: ["tabular-nums"],
              }}
            >
              {`${shownVolume()}%`}
            </Text>
            <If when={boostWarning()}>
              <Text
                testID="floating-dock-boost-warning"
                accessibilityLabel={`Boost above ${BOOST_SAFETY_THRESHOLD_PCT} percent`}
                style={{ fontSize: 10, fontWeight: "700", color: t.tokens.status_warning }}
              >
                Boost
              </Text>
            </If>
            <If when={boosted()}>
              <View
                testID="floating-dock-boost-reset"
                role="button"
                accessibilityLabel="Reset volume to 100%"
                onPress={() => {
                  props.haptics?.trigger("detent");
                  props.onSetVolume(UNITY_VOLUME_PCT);
                }}
                {...buttonStates}
                style={{
                  minWidth: 44,
                  minHeight: 44,
                  alignItems: "center",
                  justifyContent: "center",
                  borderRadius: 7,
                  borderWidth: 1,
                  borderColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.14 : 0.1),
                  backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.08 : 0.06),
                  paddingLeft: 6,
                  paddingRight: 6,
                  paddingTop: 3,
                  paddingBottom: 3,
                }}
              >
                <Text style={{ fontSize: 10, fontWeight: "600", color: t.tokens.ink_near }}>
                  100%
                </Text>
              </View>
            </If>
          </View>
        </If>
        <If when={mode !== "compact"}>
          <DockButton
            theme={t}
            icon="chevron_up"
            label="Expand Now Playing"
            testID="floating-dock-expand"
            onPress={hapticPress("selection", props.onOpenNowPlaying)}
          />
        </If>
      </View>
    </View>
  );
}
