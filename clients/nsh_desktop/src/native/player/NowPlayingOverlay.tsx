/**
 * Preet — Responsive NSH 0.10.0 NowPlayingOverlay.
 * Switchable Lyrics / Up Next / Related tabs at all widths; semantic tokens only.
 */

import { Image, Scroll, Text, View, signal } from "nsh";
import type { JSX } from "nsh/jsx-runtime";
import { parseColorToRgba } from "../../kawarp_shader";
import type { QueueEntry } from "../../runtime/playback_controller";
import type { ProgressBus } from "../../runtime/progress_bus";
import type { ResolvedTheme } from "../../themes";
import type { LiveLyricsResult, YtMusicTrack } from "../../ytmusic_live";
import { PreetIcon } from "../icons/PreetIcons";
import { formatTimeMs } from "../materials/glass_policy";
import { LyricsPanel } from "./LyricsPanel";
import { QueuePanel } from "./QueuePanel";

export type NowPlayingTab = "art" | "lyrics" | "upNext" | "related";

export interface NowPlayingOverlayProps {
  readonly isOpen: boolean;
  readonly onClose: () => void;
  readonly theme: ResolvedTheme;
  readonly track: YtMusicTrack | null;
  readonly isPlaying: boolean;
  readonly durationMs: number;
  readonly progressBus: ProgressBus | null;
  readonly lyrics: LiveLyricsResult | null;
  readonly lyricsLoading?: boolean;
  readonly lyricsSourceBadge?: string;
  readonly activeLine?: number;
  readonly activeWord?: number;
  readonly onSelectLyricLine?: (index: number) => void;
  readonly queueEntries: readonly QueueEntry[];
  readonly pinnedIds?: ReadonlySet<string>;
  readonly activeEntryId: string | null;
  readonly activeIndex: number;
  readonly onSelectEntry: (entry: QueueEntry, index: number) => void;
  readonly onMoveItem: (index: number, delta: -1 | 1) => void;
  readonly onRemoveItem: (videoId: string, entryId?: string, index?: number) => void;
  readonly onUndoRemove?: () => void;
  readonly onTogglePlay: () => void;
  readonly onPrev: () => void;
  readonly onNext: () => void;
  readonly onSeek: (positionMs: number) => void;
  readonly liked: boolean;
  readonly onToggleLike: () => void;
  readonly relatedTracks?: readonly YtMusicTrack[];
  readonly onLoadRelated?: () => void;
  readonly onPlayRelated?: (track: YtMusicTrack) => void;
  readonly onOpenCollection?: (id: string, kind: "album" | "artist" | "playlist") => void;
  readonly activeTab?: NowPlayingTab;
  readonly onTabChange?: (tab: NowPlayingTab) => void;
  readonly viewportWidth?: number;
  readonly allowAmbient?: boolean;
}

function getLayout(w: number) {
  if (w >= 1200) return { mode: "wide" as const, pad: 72, gap: 72, leftFlex: 44, rightFlex: 56 };
  if (w >= 960) return { mode: "medium" as const, pad: 40, gap: 36, leftFlex: 42, rightFlex: 58 };
  if (w >= 720) return { mode: "tablet" as const, pad: 28, gap: 24, leftFlex: 0, rightFlex: 1 };
  return { mode: "narrow" as const, pad: 16, gap: 16, leftFlex: 0, rightFlex: 1 };
}

export function NowPlayingOverlay(props: NowPlayingOverlayProps) {
  const userTab = signal<NowPlayingTab | null>(null);
  if (!props.isOpen) return null;

  const t = props.theme;
  const isDark = t.polarity === "dark";
  const allowAmbient = props.allowAmbient ?? (t.theme.id !== "paper" && t.glass.Queue.frostActive);
  const layout = getLayout(props.viewportWidth ?? 1280);
  const isNarrow = layout.mode === "narrow";
  const isSplit = layout.mode === "wide" || layout.mode === "medium";
  const hasLyrics = Boolean(props.lyrics && props.lyrics.lines.length > 0);
  const showRelated = Boolean(props.relatedTracks || props.onLoadRelated);
  const defaultTab: NowPlayingTab = hasLyrics ? "lyrics" : isNarrow ? "art" : "upNext";
  const rawTab = props.activeTab ?? userTab() ?? defaultTab;
  const activeTab: NowPlayingTab =
    (rawTab === "related" && !showRelated) || (rawTab === "art" && !isNarrow) ? defaultTab : rawTab;

  const selectTab = (next: NowPlayingTab) => {
    userTab.set(next);
    props.onTabChange?.(next);
    if (next === "related" && !props.relatedTracks && props.onLoadRelated) props.onLoadRelated();
  };

  const track = props.track;
  const posMs = props.progressBus ? props.progressBus.getSnapshot().positionMs : 0;
  const maxMs = Math.max(1, Number.isFinite(props.durationMs) && props.durationMs > 0 ? props.durationMs : track?.durationMs ?? 0);
  const pct = `${Math.max(0, Math.min(100, (posMs / maxMs) * 100)).toFixed(1)}%` as `${number}%`;
  const hoverBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.09 : 0.06);
  const activePillBg = parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.2 : 0.14);
  const artShadow = `0px 18px 44px ${parseColorToRgba(t.tokens.foundation, isDark ? 0.56 : 0.2)}`;
  const tabs: { id: NowPlayingTab; label: string }[] = isNarrow
    ? [{ id: "art", label: "Art" }, { id: "lyrics", label: "Lyrics" }, { id: "upNext", label: "Up Next" }]
    : [{ id: "lyrics", label: "Lyrics" }, { id: "upNext", label: "Up Next" }];
  if (showRelated) tabs.push({ id: "related", label: "Related" });

  const iconBtn = (label: string, onPress: () => void, size: number, bg: string, child: JSX.Element) => (
    <View role="button" accessibilityLabel={label} onPress={onPress} hoverStyle={{ backgroundColor: bg === "transparent" ? hoverBg : bg }} focusVisibleStyle={{ borderColor: t.tokens.focus }} style={{ width: size, height: size, borderRadius: size / 2, borderWidth: 1, borderColor: "transparent", backgroundColor: bg, alignItems: "center", justifyContent: "center" }}>
      {child}
    </View>
  );

  const renderArtwork = (size: number) =>
    track?.thumbnailUrl ? (
      <Image src={track.thumbnailUrl} accessibilityLabel={track.title} style={{ width: size, height: size, borderRadius: 20, borderCurve: "continuous", borderWidth: 1, borderColor: t.tokens.hairline_top, objectFit: "cover", boxShadow: artShadow }} />
    ) : (
      <View style={{ width: size, height: size, borderRadius: 20, borderCurve: "continuous", borderWidth: 1, borderColor: t.tokens.border, backgroundColor: parseColorToRgba(t.tokens.surface, 0.9), alignItems: "center", justifyContent: "center" }}>
        <Text style={{ fontSize: 14, color: t.tokens.ink_distant }}>Nothing playing</Text>
      </View>
    );

  const renderMeta = (centered: boolean) => (
    <View style={{ alignItems: centered ? "center" : "flex-start", gap: 4, minWidth: 0, flexShrink: 1 }}>
      <Text style={{ fontSize: isSplit ? 24 : 18, fontWeight: "700", color: t.tokens.ink_active, numberOfLines: 1, textOverflow: "ellipsis" }}>
        {track?.title ?? "Nothing playing"}
      </Text>
      <View role={props.onOpenCollection && track?.artist ? "button" : undefined} onPress={props.onOpenCollection && track?.artist ? () => props.onOpenCollection?.(track.artist, "artist") : undefined}>
        <Text style={{ fontSize: isSplit ? 15 : 13, color: t.tokens.ink_middle, numberOfLines: 1, textOverflow: "ellipsis" }}>
          {track ? `${track.artist}${track.album ? ` · ${track.album}` : ""}` : "Live YouTube Music"}
        </Text>
      </View>
    </View>
  );

  const renderTransport = () => (
    <View testID="now-playing-transport" style={{ gap: 10, width: "100%" }}>
      <View role="button" accessibilityLabel="Seek playback position" onPress={() => props.onSeek(Math.min(maxMs, posMs + 15000))} style={{ height: 6, borderRadius: 3, backgroundColor: parseColorToRgba(t.tokens.ink_distant, 0.28), overflow: "hidden" }}>
        <View style={{ width: pct, height: 6, borderRadius: 3, backgroundColor: t.tokens.accent_vivid }} />
      </View>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        <Text style={{ fontSize: 11, color: t.tokens.ink_distant }}>{formatTimeMs(posMs)}</Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          {iconBtn(props.liked ? "Unlike track" : "Like track", props.onToggleLike, 34, "transparent", <PreetIcon name={props.liked ? "check" : "plus"} size={16} color={props.liked ? t.tokens.accent_vivid : t.tokens.ink_middle} />)}
          {iconBtn("Previous track", props.onPrev, 38, "transparent", <PreetIcon name="prev" size={20} filled color={t.tokens.ink_active} />)}
          {iconBtn(props.isPlaying ? "Pause" : "Play", props.onTogglePlay, 48, t.tokens.ink_active, <PreetIcon name={props.isPlaying ? "pause" : "play"} size={22} color={t.tokens.foundation} />)}
          {iconBtn("Next track", props.onNext, 38, "transparent", <PreetIcon name="next" size={20} filled color={t.tokens.ink_active} />)}
        </View>
        <Text style={{ fontSize: 11, color: t.tokens.ink_distant }}>{props.durationMs > 0 ? formatTimeMs(props.durationMs) : track?.durationText || "0:00"}</Text>
      </View>
    </View>
  );

  const renderContent = () => {
    if (activeTab === "art") {
      return (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 18 }}>
          {renderArtwork(260)}
          {renderMeta(true)}
        </View>
      );
    }
    if (activeTab === "lyrics") {
      return <LyricsPanel theme={t} density={isSplit ? "immersive" : "sidecar"} progressBus={props.progressBus} liveLyrics={props.lyrics} activeLine={props.activeLine ?? -1} activeWord={props.activeWord ?? -1} loading={props.lyricsLoading ?? false} sourceBadge={props.lyricsSourceBadge ?? ""} onSelectLine={props.onSelectLyricLine} />;
    }
    if (activeTab === "upNext") {
      const queue = props.queueEntries.map((e) => e.track);
      const entryIds = props.queueEntries.map((e) => e.entryId);
      const activeTrack = props.activeIndex >= 0 ? props.queueEntries[props.activeIndex]?.track.videoId ?? null : null;
      return (
        <QueuePanel
          theme={t}
          allowAmbient={allowAmbient}
          queue={queue}
          entryIds={entryIds}
          activeEntryId={props.activeEntryId}
          pinnedIds={props.pinnedIds ?? new Set<string>()}
          activeVideoId={activeTrack}
          onPlay={(tr) => { let idx = props.queueEntries.findIndex((e) => e.track === tr); if (idx < 0) idx = props.queueEntries.findIndex((e) => e.track.videoId === tr.videoId); if (idx >= 0) props.onSelectEntry(props.queueEntries[idx], idx); }}
          onMove={props.onMoveItem}
          onRemove={(vid) => props.onRemoveItem(vid)}
          onRemoveEntry={(entryId, index) => props.onRemoveItem(props.queueEntries[index]?.track.videoId ?? entryId, entryId, index)}
          onUndoRemove={props.onUndoRemove}
          onOpenLyrics={() => selectTab("lyrics")}
        />
      );
    }
    const related = props.relatedTracks ?? [];
    return (
      <Scroll style={{ flex: 1 }}>
        <View testID="now-playing-related-list" style={{ gap: 6, paddingBottom: 20 }}>
          {related.length === 0 ? (
            <Text style={{ fontSize: 13, color: t.tokens.ink_distant, paddingTop: 12 }}>No related tracks loaded.</Text>
          ) : (
            related.map((item) => (
              <View role="button" accessibilityLabel={`Play ${item.title} by ${item.artist}`} onPress={() => props.onPlayRelated?.(item)} hoverStyle={{ backgroundColor: hoverBg }} focusVisibleStyle={{ borderColor: t.tokens.focus }} style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingLeft: 10, paddingRight: 10, paddingTop: 8, paddingBottom: 8, borderRadius: 10, borderWidth: 1, borderColor: "transparent" }}>
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <Text style={{ fontSize: 13.5, fontWeight: "600", color: t.tokens.ink_active, numberOfLines: 1, textOverflow: "ellipsis" }}>{item.title}</Text>
                  <Text style={{ fontSize: 12, color: t.tokens.ink_middle, numberOfLines: 1, textOverflow: "ellipsis" }}>{item.artist}</Text>
                </View>
                <Text style={{ fontSize: 11, color: t.tokens.ink_distant }}>{item.durationText || ""}</Text>
              </View>
            ))
          )}
        </View>
      </Scroll>
    );
  };

  return (
    <View testID="now-playing-overlay" style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, backgroundColor: t.tokens.foundation, paddingLeft: layout.pad, paddingRight: layout.pad, paddingTop: 24, paddingBottom: 24, gap: 20 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <View role="button" testID="now-playing-close" accessibilityLabel="Close Now Playing" onPress={props.onClose} hoverStyle={{ backgroundColor: hoverBg }} focusVisibleStyle={{ borderColor: t.tokens.focus }} style={{ paddingLeft: 12, paddingRight: 14, paddingTop: 7, paddingBottom: 7, borderRadius: 999, borderWidth: 1, borderColor: t.tokens.border }}>
          <Text style={{ fontSize: 13, fontWeight: "600", color: t.tokens.ink_active }}>Close</Text>
        </View>
        <View testID="now-playing-tabs" style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 0 }}>
          {tabs.map((tab) => {
            const selected = activeTab === tab.id;
            return (
              <View testID={`now-playing-tab-${tab.id}`} role="button" accessibilityLabel={tab.label} accessibilityState={{ selected }} onPress={() => selectTab(tab.id)} hoverStyle={{ backgroundColor: selected ? activePillBg : hoverBg }} focusVisibleStyle={{ borderColor: t.tokens.focus }} style={{ paddingLeft: 14, paddingRight: 14, paddingTop: 7, paddingBottom: 7, borderRadius: 999, borderWidth: 1, borderColor: selected ? t.tokens.accent_vivid : "transparent", backgroundColor: selected ? activePillBg : "transparent" }}>
                <Text style={{ fontSize: 13, fontWeight: selected ? "700" : "500", color: selected ? t.tokens.accent_vivid : t.tokens.ink_middle }}>{tab.label}</Text>
              </View>
            );
          })}
        </View>
      </View>

      {isSplit ? (
        <View style={{ flex: 1, minHeight: 0, flexDirection: "row", gap: layout.gap, alignItems: "center" }}>
          <View style={{ flex: layout.leftFlex, minWidth: 0, alignItems: "center", gap: 20 }}>
            {renderArtwork(layout.mode === "wide" ? 360 : 300)}
            {renderMeta(true)}
            {renderTransport()}
          </View>
          <View style={{ flex: layout.rightFlex, minWidth: 0, height: "100%", minHeight: 0 }}>{renderContent()}</View>
        </View>
      ) : (
        <View style={{ flex: 1, minHeight: 0, gap: layout.gap }}>
          {!isNarrow ? <View style={{ flexDirection: "row", alignItems: "center", gap: 18 }}>{renderArtwork(84)}{renderMeta(false)}</View> : null}
          <View style={{ flex: 1, minHeight: 0 }}>{renderContent()}</View>
          {renderTransport()}
        </View>
      )}
    </View>
  );
}
