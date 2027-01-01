// Preet desktop v1 — Listening Insights (local-only recap dashboard).
// Aeri airy translucent surfaces, semantic tokens only; zero raw hex, zero blur, zero fake data.

import { Image, Scroll, Text, View, computed, signal } from "nsh";
import type { TextStyle, ViewStyle } from "nsh";
import { parseColorToRgba } from "../../kawarp_shader";
import type { Track } from "../../model/player_model";
import type { ResolvedTheme } from "../../themes";
import type { LayoutMode } from "../v1_props";
import { browseBottomClearance } from "../browse/browse_helpers";
import { PreetIcon } from "../icons/PreetIcons";
import {
  INSIGHTS_TIME_RANGES,
  computeListeningInsights,
  formatDayPeriodLabel,
  formatDurationCompact,
  formatDurationSummary,
  formatHourLabel,
  type CategoryBreakdownItem,
  type HourBucket,
  type InsightsTimeRange,
  type ListeningEvent,
  type TopArtistStat,
  type TopTrackStat,
} from "./insights_model";

export interface ListeningInsightsViewProps {
  readonly theme: ResolvedTheme;
  readonly allowAmbient?: boolean;
  readonly mode: LayoutMode;
  readonly entries: readonly ListeningEvent[];
  readonly initialRange?: InsightsTimeRange;
  readonly nowMs?: number;
  readonly onPlayTrack?: (track: Track) => void;
  readonly onOpenArtist?: (artist: TopArtistStat) => void;
  readonly onStartListening?: () => void;
  readonly onBack?: () => void;
}

const singleLine = { numberOfLines: 1, textOverflow: "ellipsis" as const };
const HISTOGRAM_HEIGHT = 84;
const AXIS_HOURS: readonly number[] = [0, 6, 12, 18, 23];
const FALLBACK_RANGE: InsightsTimeRange = "30d";

const horizontalPadding = (mode: LayoutMode): number =>
  mode === "expanded" ? 32 : mode === "rail" ? 24 : 16;

function focusRing(t: ResolvedTheme) {
  return {
    outlineWidth: 2,
    outlineColor: t.tokens.focus,
    outlineStyle: "solid" as const,
    outlineOffset: 2,
  };
}

function cleanUrl(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function initialOf(name: string): string {
  const trimmed = typeof name === "string" ? name.trim() : "";
  return trimmed.length > 0 ? trimmed.charAt(0).toUpperCase() : "?";
}

function clampPct(value: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, value));
}

function shareWidth(pct: number): `${number}%` {
  return `${Math.round(clampPct(pct) * 10) / 10}%`;
}

function formatShare(pct: number): string {
  const safe = clampPct(pct);
  return Number.isInteger(safe) ? String(safe) : safe.toFixed(1);
}

function barHeight(bucket: HourBucket): number {
  if (bucket.playCount <= 0) return 0;
  const scaled = Math.round((clampPct(bucket.pctOfPeak) / 100) * HISTOGRAM_HEIGHT);
  return Math.max(4, Math.min(HISTOGRAM_HEIGHT, scaled));
}

function artistArtworkUrl(artist: TopArtistStat): string {
  return cleanUrl(artist.artworkUrl);
}

function trackArtworkUrl(stat: TopTrackStat): string {
  return cleanUrl(stat.track?.artworkUrl);
}

function trackTitle(stat: TopTrackStat): string {
  const title = typeof stat.track?.title === "string" ? stat.track.title.trim() : "";
  return title.length > 0 ? title : "Untitled track";
}

function trackArtist(stat: TopTrackStat): string {
  const artist = typeof stat.track?.artist === "string" ? stat.track.artist.trim() : "";
  return artist.length > 0 ? artist : "Unknown artist";
}

function categoryKey(item: CategoryBreakdownItem): string {
  return item.label;
}

export function ListeningInsightsView(props: ListeningInsightsViewProps) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const compact = props.mode === "compact";
  const hp = horizontalPadding(props.mode);
  const bottomPad = Math.max(browseBottomClearance(props.mode), compact ? 216 : 188);

  const localRange = signal<InsightsTimeRange | null>(null);
  const selectedRange = (): InsightsTimeRange =>
    localRange() ?? props.initialRange ?? FALLBACK_RANGE;

  const summary = computed(() =>
    computeListeningInsights(props.entries, {
      range: selectedRange(),
      nowMs: props.nowMs,
    }),
  );

  const rangeLabel = (): string => {
    const option = INSIGHTS_TIME_RANGES.find((entry) => entry.id === selectedRange());
    return option ? option.label : "Last 30 days";
  };

  const headerSubtitle = (): string => {
    const current = summary();
    if (!current.hasData) return "Your listening recap";
    return `${rangeLabel()} · ${current.totalPlays} ${current.totalPlays === 1 ? "play" : "plays"}`;
  };

  const streakSubtitle = (): string => {
    const streak = summary().streak;
    if (streak.currentDays > 0 && streak.activeToday) {
      return `Active today · Best ${streak.longestDays}d`;
    }
    if (streak.longestDays > 0) return `Best ${streak.longestDays}d`;
    return "No active streak";
  };

  const cardBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.055 : 0.045);
  const cardBorder = parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.08);
  const subtleBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.04 : 0.03);
  const controlBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.07 : 0.05);
  const controlBorder = parseColorToRgba(t.tokens.ink_active, isDark ? 0.12 : 0.09);
  const hoverBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.11 : 0.08);
  const trackBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.08 : 0.07);

  const cardStyle = {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: cardBorder,
    backgroundColor: cardBg,
    padding: compact ? 16 : 20,
    gap: compact ? 14 : 16,
  };
  const kpiCardStyle: ViewStyle = {
    flexGrow: 1,
    flexBasis: compact ? "46%" : 0,
    minWidth: compact ? 136 : 150,
    minHeight: compact ? 100 : 108,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: cardBorder,
    backgroundColor: subtleBg,
    paddingLeft: 16,
    paddingRight: 16,
    paddingTop: 14,
    paddingBottom: 14,
    gap: 4,
    justifyContent: "space-between",
  };
  const kpiLabelStyle: TextStyle = {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: "700",
    color: t.tokens.ink_distant,
    letterSpacing: 0.8,
    ...singleLine,
  };
  const kpiValueStyle: TextStyle = {
    fontSize: compact ? 24 : 28,
    lineHeight: compact ? 28 : 32,
    fontWeight: "700",
    letterSpacing: -0.4,
    color: t.tokens.ink_active,
    fontVariant: ["tabular-nums"],
    ...singleLine,
  };
  const kpiDetailStyle: TextStyle = {
    fontSize: 11,
    lineHeight: 15,
    fontWeight: "500",
    color: t.tokens.ink_distant,
    fontVariant: ["tabular-nums"],
    ...singleLine,
  };
  const rowStates = {
    hoverStyle: { backgroundColor: hoverBg },
    activeStyle: { opacity: 0.86 },
    focusVisibleStyle: focusRing(t),
  };
  const pillStates = {
    hoverStyle: { opacity: 0.9 },
    activeStyle: { opacity: 0.8 },
    focusVisibleStyle: focusRing(t),
  };
  const accentButtonStates = {
    hoverStyle: { opacity: 0.92 },
    activeStyle: { opacity: 0.82 },
    focusVisibleStyle: focusRing(t),
  };

  return (
    <Scroll testID="listening-insights-view" style={{ flex: 1, backgroundColor: "transparent" }}>
      <View
        style={{
          paddingLeft: hp,
          paddingRight: hp,
          paddingTop: 20,
          paddingBottom: bottomPad,
          alignItems: "center",
        }}
      >
        <View style={{ width: "100%", maxWidth: 1040, gap: 20 }}>
          <View style={{ gap: 12 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
              <If when={Boolean(props.onBack)}>
                <View
                  role="button"
                  testID="insights-back-button"
                  accessibilityLabel="Back"
                  onPress={() => props.onBack?.()}
                  {...rowStates}
                  style={{
                    width: 44,
                    height: 44,
                    minWidth: 44,
                    minHeight: 44,
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: controlBorder,
                    backgroundColor: controlBg,
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                  }}
                >
                  <PreetIcon name="arrow_left" size={16} color={t.tokens.ink_active} />
                </View>
              </If>
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Text
                  role="header"
                  style={{
                    fontSize: compact ? 22 : 26,
                    lineHeight: compact ? 28 : 32,
                    fontWeight: "700",
                    color: t.tokens.ink_active,
                    ...singleLine,
                  }}
                >
                  Listening Insights
                </Text>
                <Text
                  style={{
                    fontSize: 12,
                    color: t.tokens.ink_distant,
                    fontVariant: ["tabular-nums"] as ["tabular-nums"],
                    ...singleLine,
                  }}
                >
                  {headerSubtitle()}
                </Text>
              </View>
            </View>

            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <Each of={INSIGHTS_TIME_RANGES} key={(option) => option.id}>
                {(option) => {
                  const active = (): boolean => option().id === selectedRange();
                  return (
                    <View
                      role="button"
                      testID={`insights-range-${option().id}`}
                      accessibilityLabel={`Show ${option().label}`}
                      accessibilityState={{ selected: active() }}
                      onPress={() => localRange.set(option().id)}
                      {...pillStates}
                      style={{
                        minHeight: 44,
                        minWidth: 60,
                        paddingLeft: 14,
                        paddingRight: 14,
                        borderRadius: 999,
                        borderWidth: 1,
                        borderColor: active() ? t.tokens.accent_vivid : controlBorder,
                        backgroundColor: active() ? t.tokens.accent_vivid : controlBg,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 12,
                          fontWeight: "700",
                          letterSpacing: 0.2,
                          color: active() ? t.tokens.on_accent : t.tokens.ink_middle,
                          fontVariant: ["tabular-nums"] as ["tabular-nums"],
                        }}
                      >
                        {option().shortLabel}
                      </Text>
                    </View>
                  );
                }}
              </Each>
            </View>
          </View>

          <If when={!summary().hasData}>
            <View
              testID="insights-empty-state"
              style={{
                ...cardStyle,
                alignItems: "center",
                justifyContent: "center",
                paddingTop: 36,
                paddingBottom: 36,
              }}
            >
              <View
                style={{
                  width: 48,
                  height: 48,
                  borderRadius: 24,
                  borderWidth: 1,
                  borderColor: cardBorder,
                  backgroundColor: controlBg,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <PreetIcon name="clock" size={22} color={t.tokens.ink_middle} />
              </View>
              <Text style={{ fontSize: 16, fontWeight: "700", color: t.tokens.ink_active, textAlign: "center" }}>
                No listening history yet
              </Text>
              <Text
                style={{
                  fontSize: 13,
                  lineHeight: 19,
                  color: t.tokens.ink_distant,
                  textAlign: "center",
                  maxWidth: 360,
                }}
              >
                Play a few tracks and your recap will appear here automatically.
              </Text>
              <If when={Boolean(props.onStartListening)}>
                <View
                  role="button"
                  testID="insights-start-listening"
                  accessibilityLabel="Start listening"
                  onPress={() => props.onStartListening?.()}
                  {...accentButtonStates}
                  style={{
                    minHeight: 44,
                    marginTop: 6,
                    borderRadius: 999,
                    backgroundColor: t.tokens.accent_vivid,
                    paddingLeft: 20,
                    paddingRight: 20,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 8,
                  }}
                >
                  <PreetIcon name="play" size={13} color={t.tokens.on_accent} filled />
                  <Text style={{ fontSize: 13, fontWeight: "700", color: t.tokens.on_accent }}>
                    Start listening
                  </Text>
                </View>
              </If>
            </View>
          </If>

          <If when={summary().hasData}>
            <View style={{ gap: 20 }}>
              <View
                testID="insights-kpis"
                style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "stretch", gap: 12 }}
              >
                <View testID="insights-kpi-total" style={kpiCardStyle}>
                  <Text style={kpiLabelStyle}>TOTAL LISTENING</Text>
                  <Text style={kpiValueStyle}>{formatDurationSummary(summary().totalSeconds)}</Text>
                  <Text style={kpiDetailStyle}>
                    {`${formatDurationCompact(summary().averageDailySeconds)} avg/day`}
                  </Text>
                </View>

                <View testID="insights-kpi-plays" style={kpiCardStyle}>
                  <Text style={kpiLabelStyle}>PLAYS</Text>
                  <Text style={kpiValueStyle}>{`${summary().totalPlays}`}</Text>
                  <Text style={kpiDetailStyle}>
                    {`${summary().uniqueTracks} ${summary().uniqueTracks === 1 ? "unique track" : "unique tracks"}`}
                  </Text>
                </View>

                <View testID="insights-kpi-streak" style={kpiCardStyle}>
                  <Text style={kpiLabelStyle}>STREAK</Text>
                  <Text style={kpiValueStyle}>{`${summary().streak.currentDays}d`}</Text>
                  <Text style={kpiDetailStyle}>{streakSubtitle()}</Text>
                </View>

                <View testID="insights-kpi-peak" style={kpiCardStyle}>
                  <Text style={kpiLabelStyle}>PEAK TIME</Text>
                  <Text style={kpiValueStyle}>{summary().peakHourLabel ?? "—"}</Text>
                  <Text style={kpiDetailStyle}>{formatDayPeriodLabel(summary().peakHour)}</Text>
                </View>
              </View>

              <View testID="insights-time-of-day" style={cardStyle}>
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 12,
                  }}
                >
                  <Text style={{ fontSize: 15, fontWeight: "700", color: t.tokens.ink_active }}>
                    Time of day
                  </Text>
                  <Text
                    style={{
                      fontSize: 12,
                      color: t.tokens.ink_distant,
                      fontVariant: ["tabular-nums"] as ["tabular-nums"],
                      ...singleLine,
                    }}
                  >
                    {summary().peakHourLabel === null
                      ? "No plays in range"
                      : `Peak ${summary().peakHourLabel} · ${formatDayPeriodLabel(summary().peakHour)}`}
                  </Text>
                </View>

                <View testID="insights-histogram" style={{ gap: 8 }}>
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "flex-end",
                      gap: compact ? 3 : 5,
                      height: HISTOGRAM_HEIGHT,
                    }}
                  >
                    <Each of={summary().timeOfDay} key={(bucket) => String(bucket.hour)}>
                      {(bucket) => {
                        const isPeak = (): boolean =>
                          summary().peakHour === bucket().hour && bucket().playCount > 0;
                        const barColor = (): string => {
                          if (bucket().playCount <= 0) return "transparent";
                          if (isPeak()) return t.tokens.accent_vivid;
                          return parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.5 : 0.42);
                        };
                        return (
                          <View
                            testID={`insights-hour-${bucket().hour}`}
                            accessibilityLabel={`${bucket().label}: ${bucket().playCount} ${bucket().playCount === 1 ? "play" : "plays"}`}
                            style={{
                              flex: 1,
                              minWidth: 0,
                              height: HISTOGRAM_HEIGHT,
                              borderRadius: 4,
                              backgroundColor: subtleBg,
                              justifyContent: "flex-end",
                              overflow: "hidden",
                            }}
                          >
                            <View
                              style={{
                                width: "100%",
                                height: barHeight(bucket()),
                                borderRadius: 4,
                                backgroundColor: barColor(),
                              }}
                            />
                          </View>
                        );
                      }}
                    </Each>
                  </View>
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 4,
                    }}
                  >
                    <Each of={AXIS_HOURS} key={(hour) => String(hour)}>
                      {(hour) => (
                        <Text
                          style={{
                            fontSize: 10,
                            color: t.tokens.ink_distant,
                            fontVariant: ["tabular-nums"] as ["tabular-nums"],
                          }}
                        >
                          {formatHourLabel(hour())}
                        </Text>
                      )}
                    </Each>
                  </View>
                </View>
              </View>

              <View
                style={{
                  flexDirection: compact ? "column" : "row",
                  alignItems: "stretch",
                  gap: 16,
                }}
              >
                <View testID="insights-top-artists" style={{ ...cardStyle, flex: 1, minWidth: 0 }}>
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                    }}
                  >
                    <Text style={{ fontSize: 15, fontWeight: "700", color: t.tokens.ink_active }}>
                      Top artists
                    </Text>
                    <Text
                      style={{
                        fontSize: 12,
                        color: t.tokens.ink_distant,
                        fontVariant: ["tabular-nums"] as ["tabular-nums"],
                      }}
                    >
                      {`${summary().uniqueArtists} ${summary().uniqueArtists === 1 ? "artist" : "artists"}`}
                    </Text>
                  </View>

                  <If
                    when={summary().topArtists.length > 0}
                    else={
                      <Text style={{ fontSize: 12, color: t.tokens.ink_distant }}>
                        No artist plays in this range yet
                      </Text>
                    }
                  >
                    <View style={{ gap: 4 }}>
                      <Each of={summary().topArtists} key={(artist) => artist.key}>
                        {(artist, index) => (
                          <View
                            role={props.onOpenArtist ? "button" : undefined}
                            testID={`insights-artist-${artist().key}`}
                            accessibilityLabel={`${artist().name}, ${artist().playCount} ${artist().playCount === 1 ? "play" : "plays"}`}
                            onPress={() => props.onOpenArtist?.(artist())}
                            {...(props.onOpenArtist ? rowStates : {})}
                            style={{
                              minHeight: 48,
                              flexDirection: "row",
                              alignItems: "center",
                              gap: 10,
                              paddingLeft: 8,
                              paddingRight: 8,
                              paddingTop: 6,
                              paddingBottom: 6,
                              borderRadius: 12,
                              backgroundColor: "transparent",
                            }}
                          >
                            <Text
                              style={{
                                width: 18,
                                fontSize: 12,
                                fontWeight: "700",
                                color: index() === 0 ? t.tokens.accent_vivid : t.tokens.ink_distant,
                                fontVariant: ["tabular-nums"] as ["tabular-nums"],
                              }}
                            >
                              {`${index() + 1}`}
                            </Text>
                            <View
                              style={{
                                width: 36,
                                height: 36,
                                borderRadius: 18,
                                borderWidth: 1,
                                borderColor: cardBorder,
                                backgroundColor: subtleBg,
                                overflow: "hidden",
                                alignItems: "center",
                                justifyContent: "center",
                                flexShrink: 0,
                              }}
                            >
                              <If
                                when={artistArtworkUrl(artist()).length > 0}
                                else={
                                  <Text style={{ fontSize: 13, fontWeight: "700", color: t.tokens.ink_middle }}>
                                    {initialOf(artist().name)}
                                  </Text>
                                }
                              >
                                <Image
                                  src={artistArtworkUrl(artist())}
                                  accessibilityLabel={artist().name}
                                  style={{ width: 36, height: 36, objectFit: "cover" }}
                                />
                              </If>
                            </View>
                            <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
                              <View
                                style={{
                                  flexDirection: "row",
                                  alignItems: "center",
                                  justifyContent: "space-between",
                                  gap: 8,
                                }}
                              >
                                <Text
                                  style={{
                                    flexShrink: 1,
                                    minWidth: 0,
                                    fontSize: 13,
                                    fontWeight: "600",
                                    color: t.tokens.ink_active,
                                    ...singleLine,
                                  }}
                                >
                                  {artist().name}
                                </Text>
                                <Text
                                  style={{
                                    fontSize: 12,
                                    color: t.tokens.ink_middle,
                                    fontVariant: ["tabular-nums"] as ["tabular-nums"],
                                  }}
                                >
                                  {`${artist().playCount} ${artist().playCount === 1 ? "play" : "plays"} · ${formatShare(artist().sharePct)}%`}
                                </Text>
                              </View>
                              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                                <View
                                  style={{
                                    flex: 1,
                                    height: 4,
                                    borderRadius: 999,
                                    backgroundColor: trackBg,
                                    overflow: "hidden",
                                  }}
                                >
                                  <View
                                    style={{
                                      width: shareWidth(artist().sharePct),
                                      height: 4,
                                      borderRadius: 999,
                                      backgroundColor: t.tokens.accent_vivid,
                                    }}
                                  />
                                </View>
                                <Text
                                  style={{
                                    fontSize: 11,
                                    color: t.tokens.ink_distant,
                                    fontVariant: ["tabular-nums"] as ["tabular-nums"],
                                  }}
                                >
                                  {`${artist().uniqueTracks} ${artist().uniqueTracks === 1 ? "track" : "tracks"}`}
                                </Text>
                              </View>
                            </View>
                          </View>
                        )}
                      </Each>
                    </View>
                  </If>
                </View>

                <View testID="insights-top-tracks" style={{ ...cardStyle, flex: 1, minWidth: 0 }}>
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                    }}
                  >
                    <Text style={{ fontSize: 15, fontWeight: "700", color: t.tokens.ink_active }}>
                      Top tracks
                    </Text>
                    <Text
                      style={{
                        fontSize: 12,
                        color: t.tokens.ink_distant,
                        fontVariant: ["tabular-nums"] as ["tabular-nums"],
                      }}
                    >
                      {`${summary().uniqueTracks} ${summary().uniqueTracks === 1 ? "track" : "tracks"}`}
                    </Text>
                  </View>

                  <If
                    when={summary().topTracks.length > 0}
                    else={
                      <Text style={{ fontSize: 12, color: t.tokens.ink_distant }}>
                        No track plays in this range yet
                      </Text>
                    }
                  >
                    <View style={{ gap: 4 }}>
                      <Each of={summary().topTracks} key={(stat) => stat.videoId}>
                        {(stat, index) => (
                          <View
                            role={props.onPlayTrack ? "button" : undefined}
                            testID={`insights-track-${stat().videoId}`}
                            accessibilityLabel={`Play ${trackTitle(stat())} by ${trackArtist(stat())}`}
                            onPress={() => props.onPlayTrack?.(stat().track)}
                            {...(props.onPlayTrack ? rowStates : {})}
                            style={{
                              minHeight: 52,
                              flexDirection: "row",
                              alignItems: "center",
                              gap: 10,
                              paddingLeft: 8,
                              paddingRight: 8,
                              paddingTop: 6,
                              paddingBottom: 6,
                              borderRadius: 12,
                              backgroundColor: "transparent",
                            }}
                          >
                            <Text
                              style={{
                                width: 18,
                                fontSize: 12,
                                fontWeight: "700",
                                color: index() === 0 ? t.tokens.accent_vivid : t.tokens.ink_distant,
                                fontVariant: ["tabular-nums"] as ["tabular-nums"],
                              }}
                            >
                              {`${index() + 1}`}
                            </Text>
                            <View
                              style={{
                                width: 40,
                                height: 40,
                                borderRadius: 8,
                                borderWidth: 1,
                                borderColor: cardBorder,
                                backgroundColor: subtleBg,
                                overflow: "hidden",
                                alignItems: "center",
                                justifyContent: "center",
                                flexShrink: 0,
                              }}
                            >
                              <If
                                when={trackArtworkUrl(stat()).length > 0}
                                else={<PreetIcon name="music" size={16} color={t.tokens.ink_distant} />}
                              >
                                <Image
                                  src={trackArtworkUrl(stat())}
                                  accessibilityLabel={trackTitle(stat())}
                                  style={{ width: 40, height: 40, objectFit: "cover" }}
                                />
                              </If>
                            </View>
                            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                              <Text
                                style={{
                                  fontSize: 13,
                                  fontWeight: "600",
                                  color: t.tokens.ink_active,
                                  ...singleLine,
                                }}
                              >
                                {trackTitle(stat())}
                              </Text>
                              <Text
                                style={{
                                  fontSize: 11,
                                  color: t.tokens.ink_middle,
                                  ...singleLine,
                                }}
                              >
                                {trackArtist(stat())}
                              </Text>
                            </View>
                            <View style={{ alignItems: "flex-end", gap: 2, flexShrink: 0 }}>
                              <Text
                                style={{
                                  fontSize: 12,
                                  fontWeight: "600",
                                  color: t.tokens.ink_near,
                                  fontVariant: ["tabular-nums"] as ["tabular-nums"],
                                }}
                              >
                                {`${stat().playCount} ${stat().playCount === 1 ? "play" : "plays"}`}
                              </Text>
                              <Text
                                style={{
                                  fontSize: 11,
                                  color: t.tokens.ink_distant,
                                  fontVariant: ["tabular-nums"] as ["tabular-nums"],
                                }}
                              >
                                {formatDurationCompact(stat().totalSeconds)}
                              </Text>
                            </View>
                          </View>
                        )}
                      </Each>
                    </View>
                  </If>
                </View>
              </View>

              <View testID="insights-breakdown" style={cardStyle}>
                <Text style={{ fontSize: 15, fontWeight: "700", color: t.tokens.ink_active }}>
                  Genres & moods
                </Text>
                <View style={{ flexDirection: compact ? "column" : "row", gap: compact ? 16 : 24 }}>
                  <View testID="insights-genres" style={{ flex: 1, minWidth: 0, gap: 10 }}>
                    <Text
                      style={{
                        fontSize: 11,
                        fontWeight: "700",
                        color: t.tokens.ink_distant,
                        letterSpacing: 0.6,
                      }}
                    >
                      GENRES
                    </Text>
                    <If
                      when={summary().genres.length > 0}
                      else={
                        <Text style={{ fontSize: 12, color: t.tokens.ink_distant }}>
                          No genre tags recorded yet
                        </Text>
                      }
                    >
                      <View style={{ gap: 10 }}>
                        <Each of={summary().genres} key={categoryKey}>
                          {(item) => (
                            <View style={{ gap: 5 }}>
                              <View
                                style={{
                                  flexDirection: "row",
                                  alignItems: "center",
                                  justifyContent: "space-between",
                                  gap: 8,
                                }}
                              >
                                <Text
                                  style={{
                                    flexShrink: 1,
                                    minWidth: 0,
                                    fontSize: 13,
                                    fontWeight: "600",
                                    color: t.tokens.ink_active,
                                    ...singleLine,
                                  }}
                                >
                                  {item().label}
                                </Text>
                                <Text
                                  style={{
                                    fontSize: 12,
                                    color: t.tokens.ink_distant,
                                    fontVariant: ["tabular-nums"] as ["tabular-nums"],
                                  }}
                                >
                                  {`${formatShare(item().sharePct)}%`}
                                </Text>
                              </View>
                              <View
                                style={{
                                  height: 5,
                                  borderRadius: 999,
                                  backgroundColor: trackBg,
                                  overflow: "hidden",
                                }}
                              >
                                <View
                                  style={{
                                    width: shareWidth(item().sharePct),
                                    height: 5,
                                    borderRadius: 999,
                                    backgroundColor: t.tokens.accent_vivid,
                                  }}
                                />
                              </View>
                            </View>
                          )}
                        </Each>
                      </View>
                    </If>
                  </View>

                  <View testID="insights-moods" style={{ flex: 1, minWidth: 0, gap: 10 }}>
                    <Text
                      style={{
                        fontSize: 11,
                        fontWeight: "700",
                        color: t.tokens.ink_distant,
                        letterSpacing: 0.6,
                      }}
                    >
                      MOODS
                    </Text>
                    <If
                      when={summary().moods.length > 0}
                      else={
                        <Text style={{ fontSize: 12, color: t.tokens.ink_distant }}>
                          No mood tags recorded yet
                        </Text>
                      }
                    >
                      <View style={{ gap: 10 }}>
                        <Each of={summary().moods} key={categoryKey}>
                          {(item) => (
                            <View style={{ gap: 5 }}>
                              <View
                                style={{
                                  flexDirection: "row",
                                  alignItems: "center",
                                  justifyContent: "space-between",
                                  gap: 8,
                                }}
                              >
                                <Text
                                  style={{
                                    flexShrink: 1,
                                    minWidth: 0,
                                    fontSize: 13,
                                    fontWeight: "600",
                                    color: t.tokens.ink_active,
                                    ...singleLine,
                                  }}
                                >
                                  {item().label}
                                </Text>
                                <Text
                                  style={{
                                    fontSize: 12,
                                    color: t.tokens.ink_distant,
                                    fontVariant: ["tabular-nums"] as ["tabular-nums"],
                                  }}
                                >
                                  {`${formatShare(item().sharePct)}%`}
                                </Text>
                              </View>
                              <View
                                style={{
                                  height: 5,
                                  borderRadius: 999,
                                  backgroundColor: trackBg,
                                  overflow: "hidden",
                                }}
                              >
                                <View
                                  style={{
                                    width: shareWidth(item().sharePct),
                                    height: 5,
                                    borderRadius: 999,
                                    backgroundColor: t.tokens.accent_vivid,
                                  }}
                                />
                              </View>
                            </View>
                          )}
                        </Each>
                      </View>
                    </If>
                  </View>
                </View>
              </View>
            </View>
          </If>
        </View>
      </View>
    </Scroll>
  );
}
