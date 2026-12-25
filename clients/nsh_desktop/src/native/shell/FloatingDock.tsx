/**
 * Reusable NSH 0.10.0 FloatingDock bottom player bar.
 *
 * Extracted from `clients/nsh_desktop/NativeApp.tsx`.
 * Uses semantic tokens only (zero raw hex literals, zero N40 tokens) and
 * cross-OS frosted glass via `glassProps(theme, "Dock", 22, ...)`.
 */

import { Image, Text, View, signal } from "nsh";
import { Slider } from "nsh/base";
import { parseColorToRgba } from "../../kawarp_shader";
import type { ResolvedTheme } from "../../themes";
import { PreetIcon } from "../icons/PreetIcons";
import { formatTimeMs, glassProps } from "../materials/glass_policy";
import {
  formatBoostLabel,
  formatRepeatLabel,
  type RepeatMode,
} from "../player/player_helpers";

export interface FloatingDockProps {
  readonly theme: ResolvedTheme;
  readonly allowAmbient?: boolean;
  readonly title: string;
  readonly artist: string;
  readonly thumbnailUrl?: string;
  readonly hasTrack: boolean;
  readonly playing: boolean;
  readonly streamLoading?: boolean;
  readonly displayPosMs: number;
  readonly durationMs: number;
  readonly durationText?: string;
  readonly shuffleEnabled: boolean;
  readonly repeatMode: RepeatMode;
  readonly queueOpen: boolean;
  readonly volumePct: number;
  readonly gainReductionDb?: number;
  readonly onScrubPreview: (positionMs: number) => void;
  readonly onCommitSeek: (positionMs: number) => void;
  readonly onOpenNowPlaying: () => void;
  readonly onTogglePlay: () => void;
  readonly onPrev: () => void;
  readonly onNext: () => void;
  readonly onToggleShuffle: () => void;
  readonly onCycleRepeat: () => void;
  readonly onOpenLyrics: () => void;
  readonly onToggleQueue: () => void;
  readonly onChangeVolume: (volumePct: number) => void;
}

export function FloatingDock(props: FloatingDockProps) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const allowAmbient = props.allowAmbient ?? t.glass.Dock.frostActive;
  const volumeDrag = signal<number | null>(null);
  const effectiveVolume = volumeDrag() ?? props.volumePct;
  const safeVolume = Number.isFinite(effectiveVolume)
    ? Math.max(0, Math.min(200, Math.round(effectiveVolume)))
    : 100;
  const isBoosted = safeVolume > 100;
  const isMuted = safeVolume === 0;
  const boostLabel = formatBoostLabel(safeVolume);
  const grDb = Number.isFinite(props.gainReductionDb ?? 0)
    ? Math.min(0, props.gainReductionDb ?? 0)
    : 0;
  const isLimiting = grDb < -0.1;
  const safeDurationMs =
    typeof props.durationMs === "number" &&
    Number.isFinite(props.durationMs) &&
    props.durationMs > 0
      ? props.durationMs
      : 0;
  const maxDurationMs = Math.max(1000, safeDurationMs);
  const safePosMs = Number.isFinite(props.displayPosMs)
    ? Math.max(0, Math.min(maxDurationMs, props.displayPosMs))
    : 0;
  const clampSeekMs = (value: number): number =>
    Math.max(0, Math.min(maxDurationMs, value));

  const interactiveStates = {
    hoverStyle: {
      backgroundColor: parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.14 : 0.10),
    },
    activeStyle: {
      opacity: 0.86,
    },
    focusVisibleStyle: {
      borderWidth: 1,
      borderColor: t.tokens.focus,
    },
  };

  const ghostButtonStates = {
    hoverStyle: {
      backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.10 : 0.08),
    },
    activeStyle: {
      backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.16 : 0.12),
    },
    focusVisibleStyle: {
      borderWidth: 1,
      borderColor: t.tokens.focus,
    },
  };

  const accentButtonStates = {
    hoverStyle: {
      opacity: 0.92,
    },
    activeStyle: {
      opacity: 0.82,
    },
    focusVisibleStyle: {
      borderWidth: 2,
      borderColor: t.tokens.focus,
    },
  };

  const dockGlass = glassProps(t, "Dock", 22, {
    position: "absolute",
    left: 16,
    right: 16,
    bottom: 12,
    height: 76,
    overflow: "hidden",
    borderTopWidth: 1,
    paddingLeft: 16,
    paddingRight: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 14,
  });

  const repeatIconName = props.repeatMode === "one" ? "repeat_one" : "repeat";
  const repeatActive = props.repeatMode !== "off";
  const volumePillBg = parseColorToRgba(t.tokens.surface, allowAmbient ? 0.34 : 0.92);
  const unityTickColor = parseColorToRgba(t.tokens.ink_active, isDark ? 0.42 : 0.32);

  return (
    <View testID="floating-dock" {...dockGlass}>
      {/* Interactive seek scrubber along the top edge of the Dock */}
      <View
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          height: 14,
        }}
      >
        <Slider
          min={0}
          max={maxDurationMs}
          step={250}
          value={safePosMs}
          disabled={!props.hasTrack}
          accessibilityLabel="Seek playback position"
          onChange={(e) => {
            if (props.hasTrack && typeof e.value === "number" && Number.isFinite(e.value)) {
              props.onScrubPreview(clampSeekMs(e.value));
            }
          }}
          onChangeEnd={(e) => {
            if (props.hasTrack && typeof e.value === "number" && Number.isFinite(e.value)) {
              props.onCommitSeek(clampSeekMs(e.value));
            }
          }}
          trackStyle={{
            height: 14,
            justifyContent: "flex-start",
          }}
          indicatorStyle={{
            height: 3,
            backgroundColor: parseColorToRgba(t.tokens.ink_distant, 0.22),
          }}
          rangeStyle={{
            height: 3,
            backgroundColor: t.tokens.accent_vivid,
          }}
          thumbStyle={{
            width: 10,
            height: 10,
            borderRadius: 5,
            backgroundColor: t.tokens.accent_vivid,
          }}
        />
      </View>

      {/* Artwork + Title/Artist -> jump straight to Now Playing */}
      <View
        testID="floating-dock-track"
        role="button"
        accessibilityLabel={`Open Now Playing for ${props.title}`}
        onPress={props.onOpenNowPlaying}
        {...interactiveStates}
        style={{
          width: 240,
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
          borderRadius: 12,
          padding: 4,
        }}
      >
        {props.thumbnailUrl ? (
          <Image
            src={props.thumbnailUrl}
            accessibilityLabel={`${props.title} album artwork`}
            style={{ width: 48, height: 48, borderRadius: 10, objectFit: "cover" }}
          />
        ) : (
          <View
            style={{
              width: 48,
              height: 48,
              borderRadius: 10,
              backgroundColor: t.tokens.ambient_primary,
            }}
          />
        )}
        <View style={{ flex: 1, gap: 2 }}>
          <Text
            style={{
              fontSize: 13,
              fontWeight: "600",
              color: t.tokens.ink_active,
              numberOfLines: 1,
              textOverflow: "ellipsis",
            }}
          >
            {props.title}
          </Text>
          <Text
            style={{
              fontSize: 11,
              color: t.tokens.ink_distant,
              numberOfLines: 1,
              textOverflow: "ellipsis",
            }}
          >
            {props.streamLoading ? "Loading…" : props.artist}
          </Text>
        </View>
      </View>

      {/* Centered Transport (36 / 40 / 48 / 40 / 36 pt, 4 pt gaps) + Elapsed/Total Time */}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Text style={{ fontSize: 11, color: t.tokens.ink_distant, minWidth: 34, textAlign: "right" }}>
          {formatTimeMs(safePosMs)}
        </Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          <View
            role="button"
            accessibilityLabel={props.shuffleEnabled ? "Disable shuffle" : "Enable shuffle"}
            accessibilityState={{ selected: props.shuffleEnabled }}
            onPress={props.onToggleShuffle}
            {...ghostButtonStates}
            style={{
              width: 36,
              height: 36,
              borderRadius: 18,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <PreetIcon
              name="shuffle"
              size={18}
              strokeWidth={1.7}
              color={props.shuffleEnabled ? t.tokens.accent_vivid : t.tokens.ink_middle}
            />
            {props.shuffleEnabled ? (
              <View
                style={{
                  position: "absolute",
                  bottom: 1,
                  width: 4,
                  height: 4,
                  borderRadius: 2,
                  backgroundColor: t.tokens.accent_vivid,
                }}
              />
            ) : null}
          </View>
          <View
            testID="floating-dock-prev"
            role="button"
            accessibilityLabel="Previous track"
            onPress={props.onPrev}
            {...ghostButtonStates}
            style={{
              width: 40,
              height: 40,
              borderRadius: 20,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <PreetIcon name="prev" size={22} filled={true} color={t.tokens.ink_active} />
          </View>
          <View
            testID="floating-dock-play"
            role="button"
            accessibilityLabel={props.playing ? "Pause" : "Play"}
            onPress={props.onTogglePlay}
            {...accentButtonStates}
            style={{
              width: 48,
              height: 48,
              borderRadius: 24,
              backgroundColor: t.tokens.accent_vivid,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <PreetIcon
              name={props.playing ? "pause" : "play"}
              size={26}
              filled={true}
              color={t.tokens.on_accent}
            />
          </View>
          <View
            testID="floating-dock-next"
            role="button"
            accessibilityLabel="Next track"
            onPress={props.onNext}
            {...ghostButtonStates}
            style={{
              width: 40,
              height: 40,
              borderRadius: 20,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <PreetIcon name="next" size={22} filled={true} color={t.tokens.ink_active} />
          </View>
          <View
            role="button"
            accessibilityLabel={`Cycle repeat mode (current: ${formatRepeatLabel(props.repeatMode)})`}
            onPress={props.onCycleRepeat}
            {...ghostButtonStates}
            style={{
              width: 36,
              height: 36,
              borderRadius: 18,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <PreetIcon
              name={repeatIconName}
              size={18}
              strokeWidth={1.7}
              color={repeatActive ? t.tokens.accent_vivid : t.tokens.ink_middle}
            />
            {repeatActive ? (
              <View
                style={{
                  position: "absolute",
                  bottom: 1,
                  width: 4,
                  height: 4,
                  borderRadius: 2,
                  backgroundColor: t.tokens.accent_vivid,
                }}
              />
            ) : null}
          </View>
        </View>
        <Text style={{ fontSize: 11, color: t.tokens.ink_distant, minWidth: 34 }}>
          {safeDurationMs > 0
            ? formatTimeMs(safeDurationMs)
            : props.durationText || "0:00"}
        </Text>
      </View>

      {/* Right: Lyrics, Queue, Sleek 148x36 Volume Pill (0-200% with unity tick) */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "flex-end",
          gap: 6,
        }}
      >
        <View
          role="button"
          accessibilityLabel="Open lyrics"
          onPress={props.onOpenLyrics}
          {...ghostButtonStates}
          style={{
            width: 34,
            height: 34,
            borderRadius: 17,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <PreetIcon name="lyrics" size={16} color={t.tokens.ink_near} />
        </View>
        <View
          role="button"
          accessibilityLabel={props.queueOpen ? "Close queue" : "Open queue"}
          accessibilityState={{ selected: props.queueOpen }}
          onPress={props.onToggleQueue}
          {...ghostButtonStates}
          style={{
            width: 34,
            height: 34,
            borderRadius: 17,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: props.queueOpen
              ? parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.16 : 0.12)
              : undefined,
          }}
        >
          <PreetIcon
            name="queue"
            size={16}
            filled={props.queueOpen}
            color={props.queueOpen ? t.tokens.accent_vivid : t.tokens.ink_near}
          />
        </View>

        <View
          style={{
            width: 148,
            height: 36,
            borderRadius: 18,
            flexDirection: "row",
            alignItems: "center",
            paddingLeft: 10,
            paddingRight: 16,
            gap: 6,
            backgroundColor: volumePillBg,
          }}
        >
          <View
            testID="floating-dock-volume-mute"
            role="button"
            accessibilityLabel={isMuted ? "Unmute volume to 100%" : "Mute volume"}
            onPress={() => {
              volumeDrag.set(null);
              props.onChangeVolume(isMuted ? 100 : 0);
            }}
            {...ghostButtonStates}
            style={{
              width: 28,
              height: 28,
              borderRadius: 14,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <PreetIcon
              name={isMuted ? "volume_muted" : "volume"}
              size={16}
              color={isMuted ? t.tokens.ink_distant : isBoosted ? t.tokens.status_warning : t.tokens.ink_near}
            />
          </View>

          <View
            style={{
              width: 88,
              height: 16,
              position: "relative",
              justifyContent: "center",
            }}
          >
            <Slider
              min={0}
              max={200}
              step={1}
              value={safeVolume}
              accessibilityLabel="Volume boost from 0 to 200 percent"
              onChange={(e) => {
                if (typeof e.value === "number" && Number.isFinite(e.value)) {
                  volumeDrag.set(Math.max(0, Math.min(200, Math.round(e.value))));
                }
              }}
              onChangeEnd={(e) => {
                const raw =
                  typeof e.value === "number" && Number.isFinite(e.value)
                    ? e.value
                    : (volumeDrag() ?? props.volumePct);
                volumeDrag.set(null);
                const next = Number.isFinite(raw)
                  ? Math.max(0, Math.min(200, Math.round(raw)))
                  : 100;
                props.onChangeVolume(next);
              }}
              trackStyle={{
                height: 16,
                justifyContent: "center",
              }}
              indicatorStyle={{
                height: 4,
                borderRadius: 2,
                backgroundColor: parseColorToRgba(t.tokens.ink_distant, 0.28),
              }}
              rangeStyle={{
                height: 4,
                borderRadius: 2,
                backgroundColor: isBoosted ? t.tokens.status_warning : t.tokens.accent_vivid,
              }}
              thumbStyle={{
                width: 10,
                height: 10,
                borderRadius: 5,
                backgroundColor: isBoosted ? t.tokens.status_warning : t.tokens.accent_vivid,
              }}
            />
            <View
              style={{
                position: "absolute",
                left: 44,
                top: 3,
                width: 1,
                height: 10,
                borderRadius: 0.5,
                backgroundColor: unityTickColor,
                pointerEvents: "none",
              }}
            />
          </View>
        </View>

        {isBoosted ? (
          <View
            testID="floating-dock-boost-reset"
            role="button"
            accessibilityLabel={`Reset volume to 100% (current: ${safeVolume}% ${boostLabel})`}
            onPress={() => {
              volumeDrag.set(null);
              props.onChangeVolume(100);
            }}
            {...interactiveStates}
            style={{
              alignItems: "center",
              justifyContent: "center",
              paddingLeft: 8,
              paddingRight: 8,
              height: 36,
              borderRadius: 18,
              backgroundColor: parseColorToRgba(t.tokens.status_warning, isDark ? 0.14 : 0.10),
            }}
          >
            <Text
              style={{
                fontSize: 10,
                fontWeight: "700",
                color: t.tokens.status_warning,
                numberOfLines: 1,
              }}
            >
              Boost · {safeVolume}%
            </Text>
            <Text
              testID="floating-dock-gr-readout"
              style={{
                fontSize: 9,
                fontWeight: isLimiting ? "700" : "500",
                color: isLimiting ? t.tokens.status_warning : t.tokens.ink_distant,
                numberOfLines: 1,
              }}
            >
              {isLimiting ? `${boostLabel} · Limited ${grDb.toFixed(1)} dB` : boostLabel}
            </Text>
          </View>
        ) : null}
      </View>
    </View>
  );
}
