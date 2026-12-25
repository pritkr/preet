/**
 * Preet — Reusable NSH 0.10.0 NowPlayingStage component.
 *
 * Renders the focal album artwork, track metadata, interactive seek slider
 * with -10s / +10s nudge controls, and dedicated inline transport cluster.
 *
 * - Semantic tokens only (zero raw hex literals, zero N40 tokens)
 * - No React `key` props (NSH 0.10.0 convention)
 * - Truncation via `style.numberOfLines`
 */

import { Image, Text, View } from "nsh";
import { Slider } from "nsh/base";
import { parseColorToRgba } from "../../kawarp_shader";
import type { RepeatMode } from "../../model/player_model";
import type { ResolvedTheme } from "../../themes";
import type { YtMusicTrack } from "../../ytmusic_live";
import { PreetIcon } from "../icons/PreetIcons";
import { formatTimeMs } from "../materials/glass_policy";
import { formatRepeatLabel } from "./player_helpers";

export interface NowPlayingStageProps {
  readonly theme: ResolvedTheme;
  readonly track: YtMusicTrack | null;
  readonly playing: boolean;
  readonly displayPosMs: number;
  readonly shuffleEnabled: boolean;
  readonly repeatMode: RepeatMode;
  readonly onScrubPreview: (ms: number) => void;
  readonly onCommitSeek: (ms: number) => void;
  readonly onSeekBy: (deltaMs: number) => void;
  readonly onToggleShuffle: () => void;
  readonly onPrev: () => void;
  readonly onTogglePlay: () => void;
  readonly onNext: () => void;
  readonly onCycleRepeat: () => void;
}

export function NowPlayingStage(props: NowPlayingStageProps) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const track = props.track;
  const rawDurationMs = track?.durationMs;
  const safeDurationMs =
    typeof rawDurationMs === "number" &&
    Number.isFinite(rawDurationMs) &&
    rawDurationMs > 0
      ? rawDurationMs
      : 0;
  const maxDurationMs = Math.max(1000, safeDurationMs);
  const clampedPosMs = Number.isFinite(props.displayPosMs)
    ? Math.max(0, Math.min(maxDurationMs, props.displayPosMs))
    : 0;
  const clampSeekMs = (value: number): number =>
    Math.max(0, Math.min(maxDurationMs, value));
  const repeatActive = props.repeatMode !== "off";
  const repeatLabel = formatRepeatLabel(props.repeatMode);

  const hoverBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.07);
  const pressedBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.16 : 0.12);
  const nudgeHoverBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.08 : 0.06);
  const nudgePressedBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.14 : 0.1);
  const artworkShadow = parseColorToRgba(t.tokens.foundation, isDark ? 0.62 : 0.24);

  const durationLabel =
    safeDurationMs > 0
      ? formatTimeMs(safeDurationMs)
      : track?.durationText || "0:00";

  return (
    <View
      style={{
        alignItems: "center",
        justifyContent: "center",
        gap: 18,
      }}
    >
      {/* Album Artwork */}
      {track?.thumbnailUrl ? (
        <Image
          src={track.thumbnailUrl}
          style={{
            width: 360,
            height: 360,
            borderRadius: 22,
            borderCurve: "continuous",
            borderWidth: 1,
            borderColor: t.tokens.hairline_top,
            objectFit: "cover",
            boxShadow: `0px 16px 40px ${artworkShadow}`,
          }}
        />
      ) : (
        <View
          style={{
            width: 360,
            height: 360,
            borderRadius: 22,
            borderCurve: "continuous",
            borderWidth: 1,
            borderColor: t.tokens.border,
            backgroundColor: parseColorToRgba(t.tokens.ambient_primary, 0.55),
            alignItems: "center",
            justifyContent: "center",
            paddingLeft: 24,
            paddingRight: 24,
          }}
        >
          <Text
            style={{
              color: t.tokens.ink_middle,
              fontSize: 14,
              numberOfLines: 2,
            }}
          >
            Pick a track from Explore or Search
          </Text>
        </View>
      )}

      {/* Track Metadata */}
      <View style={{ width: 380, alignItems: "center", gap: 4 }}>
        <Text
          style={{
            fontSize: 28,
            fontWeight: "700",
            color: t.tokens.ink_active,
            numberOfLines: 1,
            textOverflow: "ellipsis",
          }}
        >
          {track?.title ?? "Nothing playing"}
        </Text>
        <Text
          style={{
            fontSize: 15,
            color: t.tokens.ink_middle,
            numberOfLines: 1,
            textOverflow: "ellipsis",
          }}
        >
          {track
            ? `${track.artist}${track.album ? ` · ${track.album}` : ""}`
            : "Live YouTube Music"}
        </Text>
      </View>

      {/* Interactive Seek Slider */}
      <View style={{ width: 380, gap: 6 }}>
        <Slider
          min={0}
          max={maxDurationMs}
          step={250}
          value={clampedPosMs}
          disabled={!track}
          accessibilityLabel="Seek playback position"
          onChange={(e) => {
            if (typeof e.value === "number" && Number.isFinite(e.value)) {
              props.onScrubPreview(clampSeekMs(e.value));
            }
          }}
          onChangeEnd={(e) => {
            if (typeof e.value === "number" && Number.isFinite(e.value)) {
              props.onCommitSeek(clampSeekMs(e.value));
            }
          }}
          trackStyle={{
            height: 18,
            justifyContent: "center",
          }}
          indicatorStyle={{
            height: 6,
            borderRadius: 3,
            backgroundColor: parseColorToRgba(t.tokens.ink_distant, 0.28),
          }}
          rangeStyle={{
            height: 6,
            borderRadius: 3,
            backgroundColor: t.tokens.accent_vivid,
          }}
          thumbStyle={{
            width: 14,
            height: 14,
            borderRadius: 7,
            backgroundColor: t.tokens.ink_active,
            borderWidth: 2,
            borderColor: t.tokens.accent_vivid,
          }}
        />
        <View
          style={{
            flexDirection: "row",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <Text style={{ fontSize: 11, color: t.tokens.ink_distant }}>
            {formatTimeMs(clampedPosMs)}
          </Text>
          <View style={{ flexDirection: "row", gap: 10 }}>
            <View
              role="button"
              accessibilityLabel="Seek back 10 seconds"
              accessibilityState={{ disabled: !track }}
              onPress={
                track
                  ? () => {
                      props.onSeekBy(-10000);
                    }
                  : undefined
              }
              hoverStyle={track ? { backgroundColor: nudgeHoverBg } : undefined}
              activeStyle={track ? { backgroundColor: nudgePressedBg } : undefined}
              style={{
                borderRadius: 6,
                paddingLeft: 6,
                paddingRight: 6,
                paddingTop: 2,
                paddingBottom: 2,
                opacity: track ? 1 : 0.4,
              }}
            >
              <Text style={{ fontSize: 11, color: t.tokens.ink_middle }}>
                −10s
              </Text>
            </View>
            <View
              role="button"
              accessibilityLabel="Seek forward 10 seconds"
              accessibilityState={{ disabled: !track }}
              onPress={
                track
                  ? () => {
                      props.onSeekBy(10000);
                    }
                  : undefined
              }
              hoverStyle={track ? { backgroundColor: nudgeHoverBg } : undefined}
              activeStyle={track ? { backgroundColor: nudgePressedBg } : undefined}
              style={{
                borderRadius: 6,
                paddingLeft: 6,
                paddingRight: 6,
                paddingTop: 2,
                paddingBottom: 2,
                opacity: track ? 1 : 0.4,
              }}
            >
              <Text style={{ fontSize: 11, color: t.tokens.ink_middle }}>
                +10s
              </Text>
            </View>
          </View>
          <Text style={{ fontSize: 11, color: t.tokens.ink_distant }}>
            {durationLabel}
          </Text>
        </View>
      </View>

      {/* Dedicated Inline Transport Cluster */}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 16 }}>
        <View
          role="button"
          accessibilityLabel={
            props.shuffleEnabled ? "Disable shuffle" : "Enable shuffle"
          }
          accessibilityState={{ selected: props.shuffleEnabled }}
          onPress={props.onToggleShuffle}
          hoverStyle={{ backgroundColor: hoverBg, transform: "scale(1.04)" }}
          activeStyle={{
            backgroundColor: pressedBg,
            transform: "scale(0.94)",
            opacity: 0.82,
          }}
          style={{
            position: "relative",
            width: 40,
            height: 40,
            borderRadius: 20,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <PreetIcon
            name="shuffle"
            size={18}
            strokeWidth={1.7}
            color={
              props.shuffleEnabled ? t.tokens.accent_vivid : t.tokens.ink_middle
            }
          />
          {props.shuffleEnabled ? (
            <View
              style={{
                position: "absolute",
                bottom: 4,
                width: 4,
                height: 4,
                borderRadius: 2,
                backgroundColor: t.tokens.accent_vivid,
                pointerEvents: "none",
              }}
            />
          ) : null}
        </View>

        <View
          role="button"
          accessibilityLabel="Previous track"
          onPress={props.onPrev}
          hoverStyle={{ backgroundColor: hoverBg, transform: "scale(1.04)" }}
          activeStyle={{
            backgroundColor: pressedBg,
            transform: "scale(0.94)",
            opacity: 0.82,
          }}
          style={{
            width: 48,
            height: 48,
            borderRadius: 24,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <PreetIcon
            name="prev"
            size={26}
            filled
            color={t.tokens.ink_active}
          />
        </View>

        <View
          role="button"
          accessibilityLabel={props.playing ? "Pause" : "Play"}
          onPress={props.onTogglePlay}
          hoverStyle={{ transform: "scale(1.04)" }}
          activeStyle={{ transform: "scale(0.94)", opacity: 0.82 }}
          style={{
            width: 64,
            height: 64,
            borderRadius: 32,
            backgroundColor: t.tokens.ink_active,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <PreetIcon
            name={props.playing ? "pause" : "play"}
            size={30}
            color={t.tokens.foundation}
          />
        </View>

        <View
          role="button"
          accessibilityLabel="Next track"
          onPress={props.onNext}
          hoverStyle={{ backgroundColor: hoverBg, transform: "scale(1.04)" }}
          activeStyle={{
            backgroundColor: pressedBg,
            transform: "scale(0.94)",
            opacity: 0.82,
          }}
          style={{
            width: 48,
            height: 48,
            borderRadius: 24,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <PreetIcon
            name="next"
            size={26}
            filled
            color={t.tokens.ink_active}
          />
        </View>

        <View
          role="button"
          accessibilityLabel={repeatLabel}
          onPress={props.onCycleRepeat}
          hoverStyle={{ backgroundColor: hoverBg, transform: "scale(1.04)" }}
          activeStyle={{
            backgroundColor: pressedBg,
            transform: "scale(0.94)",
            opacity: 0.82,
          }}
          style={{
            position: "relative",
            width: 40,
            height: 40,
            borderRadius: 20,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <PreetIcon
            name={props.repeatMode === "one" ? "repeat_one" : "repeat"}
            size={18}
            strokeWidth={1.7}
            color={repeatActive ? t.tokens.accent_vivid : t.tokens.ink_middle}
          />
          {repeatActive ? (
            <View
              style={{
                position: "absolute",
                bottom: 4,
                width: 4,
                height: 4,
                borderRadius: 2,
                backgroundColor: t.tokens.accent_vivid,
                pointerEvents: "none",
              }}
            />
          ) : null}
        </View>
      </View>
    </View>
  );
}
