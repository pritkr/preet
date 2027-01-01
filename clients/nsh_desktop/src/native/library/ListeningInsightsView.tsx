// Preet desktop — Local-only Listening Insights editorial view.
// Semantic tokens only; zero raw color literals, zero blur, zero network/telemetry.
// KPIs, play counts, minutes, percentages, streaks, and hour ticks all use tabular figures.

import { Image, Scroll, Text, View, signal } from "nsh";
import { parseColorToRgba } from "../../kawarp_shader";
import type { Track } from "../../model/player_model";
import type { ResolvedTheme } from "../../themes";
import {
  computeListeningInsights,
  formatInsightMinutes,
  type InsightsWindow,
  type ListeningClockBucket,
  type ListeningInsightsSummary,
  type TopArtistInsight,
  type TopTrackInsight,
} from "../../model/listening_insights";
import { PreetIcon } from "../icons/PreetIcons";
import type { HistoryEntry } from "./library_model";

export interface ListeningInsightsViewProps {
  readonly theme: ResolvedTheme;
  readonly history: readonly HistoryEntry[];
  readonly window?: InsightsWindow;
  readonly onWindowChange?: (window: InsightsWindow) => void;
  readonly nowMs?: number;
  readonly timezoneOffsetMinutes?: number;
  readonly reducedMotion?: boolean;
  readonly compact?: boolean;
  readonly onPlayTrack?: (track: Track) => void;
  readonly onSelectArtist?: (artist: TopArtistInsight) => void;
}

const DEFAULT_WINDOW: InsightsWindow = "30d";
const WINDOWS: readonly { readonly id: InsightsWindow; readonly label: string; readonly description: string }[] = [
  { id: "7d", label: "7D", description: "Last 7 days" },
  { id: "30d", label: "30D", description: "Last 30 days" },
  { id: "all", label: "All", description: "All time" },
];
const CLOCK_TICKS: readonly number[] = [0, 6, 12, 18, 23];
const CLOCK_HEIGHT = 64;
const CLOCK_MIN_HEIGHT = 4;
const singleLine = { numberOfLines: 1, textOverflow: "ellipsis" as const };

function focusStyle(t: ResolvedTheme) {
  return { outlineWidth: 2, outlineColor: t.tokens.focus, outlineStyle: "solid" as const, outlineOffset: 2 };
}

function clean(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function artistInitial(name: string): string {
  const trimmed = name.trim();
  return trimmed.length > 0 ? trimmed.slice(0, 1).toUpperCase() : "?";
}

function playLabel(count: number): string {
  return count === 1 ? "1 play" : `${count} plays`;
}

function surfaceTint(t: ResolvedTheme): string {
  return parseColorToRgba(t.tokens.ink_active, t.polarity === "dark" ? 0.05 : 0.04);
}

function elevatedTint(t: ResolvedTheme): string {
  return parseColorToRgba(t.tokens.ink_active, t.polarity === "dark" ? 0.07 : 0.05);
}

function hoverTint(t: ResolvedTheme): string {
  return parseColorToRgba(t.tokens.ink_active, t.polarity === "dark" ? 0.1 : 0.08);
}

function pressedTint(t: ResolvedTheme): string {
  return parseColorToRgba(t.tokens.ink_active, t.polarity === "dark" ? 0.14 : 0.11);
}

function KpiTile(props: { readonly theme: ResolvedTheme; readonly label: string; readonly value: string; readonly testID: string; readonly compact?: boolean }) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const box = {
    flexGrow: 1, flexBasis: 108, minWidth: 108, gap: 4, borderRadius: 14, borderWidth: 1,
    borderColor: t.tokens.border, backgroundColor: elevatedTint(t),
    paddingLeft: 14, paddingRight: 14, paddingTop: 12, paddingBottom: 12,
  };
  return (
    <View
      testID={props.testID}
      hoverStyle={{ borderColor: parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.42 : 0.3) }}
      style={box}
    >
      <Text style={{ fontSize: 10, fontWeight: "700", letterSpacing: 0.6, color: t.tokens.ink_distant, ...singleLine }}>
        {props.label.toUpperCase()}
      </Text>
      <Text style={{ fontSize: props.compact ? 20 : 24, lineHeight: props.compact ? 26 : 30, fontWeight: "700", letterSpacing: -0.4, color: t.tokens.ink_active, fontVariant: ["tabular-nums"], ...singleLine }}>
        {props.value}
      </Text>
    </View>
  );
}

function ClockStrip(props: { readonly theme: ResolvedTheme; readonly clock: readonly ListeningClockBucket[] }) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const clampIntensity = (bucket: ListeningClockBucket): number =>
    typeof bucket.intensity === "number" && Number.isFinite(bucket.intensity)
      ? Math.max(0, Math.min(1, bucket.intensity))
      : 0;
  const heightFor = (bucket: ListeningClockBucket): number =>
    CLOCK_MIN_HEIGHT + Math.round(clampIntensity(bucket) * (CLOCK_HEIGHT - CLOCK_MIN_HEIGHT));
  const barColorFor = (bucket: ListeningClockBucket): string => {
    const intensity = clampIntensity(bucket);
    if (bucket.playCount <= 0 && intensity <= 0) {
      return parseColorToRgba(t.tokens.border, isDark ? 0.7 : 0.85);
    }
    if (intensity >= 0.75) return t.tokens.accent_vivid;
    return parseColorToRgba(t.tokens.accent_vivid, 0.42 + intensity * 0.52);
  };
  const card = {
    gap: 10, borderRadius: 14, borderWidth: 1, borderColor: t.tokens.border,
    backgroundColor: elevatedTint(t), paddingLeft: 16, paddingRight: 16, paddingTop: 14, paddingBottom: 12,
  };
  return (
    <View testID="insights-clock" style={card}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
        <Text style={{ fontSize: 12, fontWeight: "700", letterSpacing: 0.2, color: t.tokens.ink_middle }}>
          Listening clock
        </Text>
        <Text style={{ fontSize: 10, fontWeight: "600", color: t.tokens.ink_distant, fontVariant: ["tabular-nums"] }}>
          24h activity
        </Text>
      </View>
      <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 3, height: CLOCK_HEIGHT }}>
        {props.clock.map((bucket) => (
          <View
            testID={`insights-clock-bar-${bucket.hour}`}
            style={{
              flex: 1, height: heightFor(bucket), borderRadius: 3,
              backgroundColor: barColorFor(bucket),
            }}
          />
        ))}
      </View>
      <View style={{ flexDirection: "row", gap: 3 }}>
        {props.clock.map((bucket) => (
          <View style={{ flex: 1, alignItems: "center" }}>
            {CLOCK_TICKS.includes(bucket.hour) ? (
              <Text style={{ fontSize: 10, fontWeight: "500", color: t.tokens.ink_distant, fontVariant: ["tabular-nums"] }}>{String(bucket.hour).padStart(2, "0")}</Text>
            ) : null}
          </View>
        ))}
      </View>
    </View>
  );
}

function RankText(props: { readonly theme: ResolvedTheme; readonly rank: number }) {
  const highlight = props.rank === 1;
  return (
    <Text
      style={{
        width: 18,
        fontSize: 12,
        fontWeight: highlight ? "700" : "600",
        color: highlight ? props.theme.tokens.accent_vivid : props.theme.tokens.ink_distant,
        textAlign: "right",
        fontVariant: ["tabular-nums"],
      }}
    >
      {props.rank}
    </Text>
  );
}

function MetricColumn(props: { readonly theme: ResolvedTheme; readonly plays: number; readonly seconds: number }) {
  const t = props.theme;
  return (
    <View style={{ alignItems: "flex-end", gap: 2 }}>
      <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_middle, fontVariant: ["tabular-nums"] }}>{playLabel(props.plays)}</Text>
      <Text style={{ fontSize: 11, color: t.tokens.ink_distant, fontVariant: ["tabular-nums"] }}>{formatInsightMinutes(props.seconds)}</Text>
    </View>
  );
}

function rowStyle(t: ResolvedTheme, last: boolean) {
  return {
    flexDirection: "row" as const, alignItems: "center" as const, gap: 12,
    paddingLeft: 14, paddingRight: 14, paddingTop: 10, paddingBottom: 10,
    borderBottomWidth: last ? 0 : 1, borderBottomColor: t.tokens.border,
  };
}

function ArtThumb(props: { readonly theme: ResolvedTheme; readonly url: string; readonly label: string; readonly round: boolean }) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const radius = props.round ? 19 : 8;
  const ring = parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.06);
  if (props.url.length > 0) {
    return (
      <Image
        src={props.url}
        accessibilityLabel={props.label}
        style={{ width: 38, height: 38, borderRadius: radius, borderWidth: 1, borderColor: ring, backgroundColor: surfaceTint(t), objectFit: "cover" }}
      />
    );
  }
  const badge = {
    width: 38, height: 38, borderRadius: radius,
    alignItems: "center" as const, justifyContent: "center" as const,
    borderWidth: 1, borderColor: t.tokens.border, backgroundColor: surfaceTint(t),
  };
  return (
    <View style={badge}>
      {props.round ? (
        <Text style={{ fontSize: 13, fontWeight: "700", color: t.tokens.ink_middle }}>{artistInitial(props.label)}</Text>
      ) : (
        <PreetIcon name="music" size={15} color={t.tokens.ink_middle} />
      )}
    </View>
  );
}

function ArtistRow(props: {
  readonly theme: ResolvedTheme;
  readonly artist: TopArtistInsight;
  readonly rank: number;
  readonly last: boolean;
  readonly reducedMotion: boolean;
  readonly onSelect?: () => void;
}) {
  const t = props.theme;
  const name = clean(props.artist.name) || "Unknown artist";
  return (
    <View
      testID={`insights-artist-row-${props.artist.key}`}
      role="button"
      accessibilityLabel={`${name}, ${playLabel(props.artist.playCount)}, ${formatInsightMinutes(props.artist.totalSeconds)}`}
      onPress={() => props.onSelect?.()}
      hoverStyle={{ backgroundColor: hoverTint(t) }}
      activeStyle={
        props.reducedMotion
          ? { backgroundColor: pressedTint(t) }
          : { backgroundColor: pressedTint(t), transform: [{ scale: 0.98 }] }
      }
      focusVisibleStyle={focusStyle(t)}
      style={rowStyle(t, props.last)}
    >
      <RankText theme={t} rank={props.rank} />
      <ArtThumb theme={t} url={clean(props.artist.artworkUrl)} label={name} round />
      <Text style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: "600", color: t.tokens.ink_active, ...singleLine }}>{name}</Text>
      <MetricColumn theme={t} plays={props.artist.playCount} seconds={props.artist.totalSeconds} />
    </View>
  );
}

function TrackRow(props: {
  readonly theme: ResolvedTheme;
  readonly item: TopTrackInsight;
  readonly rank: number;
  readonly last: boolean;
  readonly reducedMotion: boolean;
  readonly onPlay?: () => void;
}) {
  const t = props.theme;
  const track = props.item.track;
  const title = clean(track.title) || "Untitled";
  const artist = clean(track.artist) || "Unknown artist";
  const playButton = {
    width: 36, height: 36, borderRadius: 18,
    alignItems: "center" as const, justifyContent: "center" as const,
    borderWidth: 1, borderColor: t.tokens.border, backgroundColor: surfaceTint(t),
  };
  return (
    <View testID={`insights-track-row-${props.item.videoId}`} style={rowStyle(t, props.last)}>
      <RankText theme={t} rank={props.rank} />
      <ArtThumb theme={t} url={clean(track.artworkUrl)} label={title} round={false} />
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <Text style={{ fontSize: 13, fontWeight: "600", color: t.tokens.ink_active, ...singleLine }}>{title}</Text>
        <Text style={{ fontSize: 11, color: t.tokens.ink_distant, ...singleLine }}>{artist}</Text>
      </View>
      <MetricColumn theme={t} plays={props.item.playCount} seconds={props.item.totalSeconds} />
      <View
        testID={`insights-track-play-${props.item.videoId}`}
        role="button"
        accessibilityLabel={`Play ${title}`}
        onPress={() => props.onPlay?.()}
        hoverStyle={{ backgroundColor: hoverTint(t), borderColor: t.tokens.accent_vivid }}
        activeStyle={
          props.reducedMotion
            ? { backgroundColor: pressedTint(t) }
            : { backgroundColor: pressedTint(t), transform: [{ scale: 0.94 }] }
        }
        focusVisibleStyle={focusStyle(t)}
        hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
        style={playButton}
      >
        <PreetIcon name="play" size={14} color={t.tokens.ink_active} filled />
      </View>
    </View>
  );
}

export function ListeningInsightsView(props: ListeningInsightsViewProps) {
  const t = props.theme;
  const reducedMotion = props.reducedMotion ?? t.reducedMotion === true;
  const compact = props.compact === true;
  const localWindow = signal<InsightsWindow>(DEFAULT_WINDOW);

  const activeWindow = (): InsightsWindow => props.window ?? localWindow();
  const selectWindow = (next: InsightsWindow): void => {
    if (props.window === undefined) localWindow.set(next);
    props.onWindowChange?.(next);
  };
  const resolvedNow = (): number =>
    typeof props.nowMs === "number" && Number.isFinite(props.nowMs) ? props.nowMs : Date.now();
  const offset = typeof props.timezoneOffsetMinutes === "number" && Number.isFinite(props.timezoneOffsetMinutes)
    ? props.timezoneOffsetMinutes
    : 0;
  const summary = (): ListeningInsightsSummary =>
    computeListeningInsights(props.history, activeWindow(), resolvedNow(), { timezoneOffsetMinutes: offset });

  const pad = compact ? 16 : 24;
  const windowPills = () => WINDOWS.map((option) => {
    const selected = activeWindow() === option.id;
    return (
      <View
        testID={`insights-window-${option.id}`}
        role="tab"
        accessibilityLabel={option.description}
        accessibilityState={{ selected }}
        onPress={() => selectWindow(option.id)}
        hoverStyle={{ backgroundColor: selected ? t.tokens.accent_vivid : hoverTint(t) }}
        activeStyle={
          reducedMotion
            ? { backgroundColor: selected ? t.tokens.accent_vivid : pressedTint(t) }
            : {
                backgroundColor: selected ? t.tokens.accent_vivid : pressedTint(t),
                transform: [{ scale: 0.96 }],
              }
        }
        focusVisibleStyle={focusStyle(t)}
        style={{
          borderRadius: 999,
          borderWidth: 1,
          borderColor: selected ? t.tokens.accent_vivid : "transparent",
          backgroundColor: selected ? t.tokens.accent_vivid : "transparent",
          paddingLeft: 12, paddingRight: 12, paddingTop: 5, paddingBottom: 5,
        }}
      >
        <Text style={{ fontSize: 12, fontWeight: "700", fontVariant: ["tabular-nums"], color: selected ? t.tokens.on_accent : t.tokens.ink_middle }}>
          {option.label}
        </Text>
      </View>
    );
  });

  return (
    <Scroll testID="listening-insights-view" style={{ flex: 1, backgroundColor: "transparent" }}>
      <View style={{ paddingLeft: pad, paddingRight: pad, paddingTop: compact ? 18 : 26, paddingBottom: 96, gap: 18, maxWidth: 960 }}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10, minWidth: 0 }}>
            <Text role="header" style={{ fontSize: compact ? 22 : 28, lineHeight: compact ? 28 : 34, fontWeight: "700", letterSpacing: -0.4, color: t.tokens.ink_active }}>
              Listening Insights
            </Text>
            <View
              testID="insights-local-badge"
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 5,
                borderRadius: 999,
                borderWidth: 1,
                borderColor: t.tokens.border,
                backgroundColor: elevatedTint(t),
                paddingLeft: 9,
                paddingRight: 9,
                paddingTop: 3,
                paddingBottom: 3,
              }}
            >
              <View style={{ width: 6, height: 6, borderRadius: 999, backgroundColor: t.tokens.status_ok }} />
              <Text style={{ fontSize: 10, fontWeight: "600", color: t.tokens.ink_distant }}>Local only</Text>
            </View>
          </View>
          <View
            testID="insights-window-pills"
            role="tablist"
            accessibilityLabel="Insights window"
            style={{
              flexDirection: "row", alignItems: "center", gap: 2, borderRadius: 999, borderWidth: 1,
              borderColor: t.tokens.border, backgroundColor: surfaceTint(t), padding: 3,
            }}
          >
            {windowPills()}
          </View>
        </View>

        {summary().totalPlays === 0 ? (
          <View
            testID="insights-empty"
            style={{
              alignItems: "center", justifyContent: "center", gap: 10,
              paddingTop: 48, paddingBottom: 48, paddingLeft: 16, paddingRight: 16,
              borderRadius: 16, borderWidth: 1, borderColor: t.tokens.border, backgroundColor: elevatedTint(t),
            }}
          >
            <PreetIcon name="clock" size={22} color={t.tokens.ink_distant} />
            <Text style={{ fontSize: 13, color: t.tokens.ink_middle, textAlign: "center" }}>
              No listening history in this window yet.
            </Text>
          </View>
        ) : (
          <View style={{ gap: 18 }}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>
              <KpiTile theme={t} compact={compact} testID="insights-kpi-minutes" label="Minutes" value={formatInsightMinutes(summary().totalSeconds)} />
              <KpiTile theme={t} compact={compact} testID="insights-kpi-plays" label="Plays" value={String(summary().totalPlays)} />
              <KpiTile theme={t} compact={compact} testID="insights-kpi-tracks" label="Tracks" value={String(summary().uniqueTracks)} />
              <KpiTile theme={t} compact={compact} testID="insights-kpi-discovery" label="Discovery" value={`${summary().discoveryPct}%`} />
              <KpiTile theme={t} compact={compact} testID="insights-kpi-streak" label="Streak" value={`${summary().currentStreakDays}d`} />
            </View>

            <ClockStrip theme={t} clock={summary().clock} />

            <View style={{ flexDirection: compact ? "column" : "row", alignItems: "flex-start", gap: 16 }}>
              <View style={{ flex: 1, minWidth: 0, alignSelf: "stretch", gap: 8 }}>
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                  <Text style={{ fontSize: 12, fontWeight: "700", letterSpacing: 0.2, color: t.tokens.ink_middle }}>Top Artists</Text>
                  <Text style={{ fontSize: 10, fontWeight: "600", color: t.tokens.ink_distant, fontVariant: ["tabular-nums"] }}>
                    {`${Math.min(5, summary().topArtists.length)}`}
                  </Text>
                </View>
                <View style={{ borderRadius: 14, borderWidth: 1, borderColor: t.tokens.border, backgroundColor: elevatedTint(t), overflow: "hidden" }}>
                  {summary().topArtists.slice(0, 5).map((artist, index, rows) => (
                    <ArtistRow
                      theme={t}
                      artist={artist}
                      rank={index + 1}
                      last={index === rows.length - 1}
                      reducedMotion={reducedMotion}
                      onSelect={props.onSelectArtist ? () => props.onSelectArtist?.(artist) : undefined}
                    />
                  ))}
                </View>
              </View>

              <View style={{ flex: 1, minWidth: 0, alignSelf: "stretch", gap: 8 }}>
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                  <Text style={{ fontSize: 12, fontWeight: "700", letterSpacing: 0.2, color: t.tokens.ink_middle }}>Top Tracks</Text>
                  <Text style={{ fontSize: 10, fontWeight: "600", color: t.tokens.ink_distant, fontVariant: ["tabular-nums"] }}>
                    {`${Math.min(5, summary().topTracks.length)}`}
                  </Text>
                </View>
                <View style={{ borderRadius: 14, borderWidth: 1, borderColor: t.tokens.border, backgroundColor: elevatedTint(t), overflow: "hidden" }}>
                  {summary().topTracks.slice(0, 5).map((item, index, rows) => (
                    <TrackRow
                      theme={t}
                      item={item}
                      rank={index + 1}
                      last={index === rows.length - 1}
                      reducedMotion={reducedMotion}
                      onPlay={props.onPlayTrack ? () => props.onPlayTrack?.(item.track) : undefined}
                    />
                  ))}
                </View>
              </View>
            </View>
          </View>
        )}
      </View>
    </Scroll>
  );
}
