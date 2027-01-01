// Preet desktop v1 — occurrence-safe queue panel (Playing now separated from Up next).
import { Image, Scroll, Text, View, computed, signal } from "nsh";
import type { Track, QueueEntry, QueueUndoToken } from "../../model/player_model";
import type { ResolvedTheme } from "../../themes";
import type { QueuePanelProps } from "../v1_props";
import { PreetIcon, type PreetIconName } from "../icons/PreetIcons";
import { formatTimeMs } from "../materials/glass_policy";
import { parseColorToRgba } from "../../kawarp_shader";
import { formatQueueSummary, partitionQueue } from "./player_helpers";

export interface ExtendedQueuePanelProps extends QueuePanelProps {
  readonly history?: readonly QueueEntry[];
  readonly autoplaySimilar?: boolean;
  readonly onToggleAutoplaySimilar?: (enabled: boolean) => void;
  readonly onClearUpNext?: () => void;
  readonly onPlayNext?: (track: Track) => void;
  readonly onBrowseLibrary?: () => void;
  readonly loading?: boolean;
  readonly reducedMotion?: boolean;
}

const QUEUE_SKELETON_ROWS = ["78%", "64%", "82%", "70%"] as const;

type QueueView = "upNext" | "history";

const MIN_TOUCH_TARGET = 44;
// Hard upper bound on mounted rows for 500+ track queues (sliding window).
const QUEUE_WINDOW_SIZE = 80;
const QUEUE_OVERSCAN_ROWS = 12;
const QUEUE_ESTIMATED_ROW_H = 62;

function clampWindowStart(start: number, total: number): number {
  const maxStart = Math.max(0, total - QUEUE_WINDOW_SIZE);
  if (!Number.isFinite(start) || start <= 0) return 0;
  return Math.min(Math.floor(start), maxStart);
}

function hitSlopFor(size: number): number {
  return Math.max(0, Math.ceil((MIN_TOUCH_TARGET - size) / 2));
}

function pressFeedback(reducedMotion: boolean | undefined, scale: number = 0.94) {
  return reducedMotion === true
    ? { opacity: 0.84 }
    : { opacity: 0.84, transform: [{ scale }] };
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
  if (!track || typeof track.album !== "string") return "";
  return track.album.trim();
}
function artworkUrl(track: Track | null | undefined): string {
  if (!track || typeof track.artworkUrl !== "string") return "";
  return track.artworkUrl.trim();
}
function trackDurationLabel(track: Track | null | undefined): string {
  if (!track || typeof track.durationSec !== "number" || !Number.isFinite(track.durationSec) || track.durationSec <= 0) return "";
  return formatTimeMs(track.durationSec * 1000);
}
function queueUpNext(props: Pick<QueuePanelProps, "queue" | "activeEntryId">): QueueEntry[] {
  return partitionQueue(props.queue, props.activeEntryId).upNext;
}
function queueHistory(props: Pick<ExtendedQueuePanelProps, "history">): readonly QueueEntry[] {
  return Array.isArray(props.history) ? props.history : [];
}
function activeQueueEntryId(props: Pick<QueuePanelProps, "queue" | "activeEntryId">): string {
  const active = partitionQueue(props.queue, props.activeEntryId).active;
  return active && typeof active.entryId === "string" ? active.entryId : "current";
}
function activeNowPlaying(props: Pick<QueuePanelProps, "queue" | "activeEntryId" | "nowPlaying">): Track | null {
  const active = partitionQueue(props.queue, props.activeEntryId).active;
  if (active && active.track) return active.track;
  return props.nowPlaying;
}
function undoRemovedCount(undo: QueueUndoToken | null | undefined): number {
  if (!undo) return 0;
  const raw = undo.removedCount;
  return typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
}
function undoMessage(undo: QueueUndoToken | null | undefined): string {
  if (!undo) return "";
  const label = typeof undo.label === "string" ? undo.label.trim() : "";
  if (label.length > 0) return `Removed "${label}" from Up next`;
  const count = undoRemovedCount(undo);
  if (count === 1) return "Removed 1 track from Up next";
  return `Removed ${count} tracks from Up next`;
}
function queueRemainingLabel(entries: readonly QueueEntry[]): string {
  const summary = formatQueueSummary(entries);
  const parts = summary.split(" · ");
  return parts.length > 1 ? parts[parts.length - 1] : "";
}
interface EmptyQueueCta {
  readonly label: string;
  readonly icon: PreetIconName;
  readonly testID: string;
  readonly onPress: () => void;
}
function emptyQueueCta(props: ExtendedQueuePanelProps): EmptyQueueCta | null {
  const browse = props.onBrowseLibrary;
  if (typeof browse === "function") {
    return { label: "Browse library", icon: "library", testID: "queue-empty-browse", onPress: () => browse() };
  }
  const toggleAutoplay = props.onToggleAutoplaySimilar;
  if (typeof toggleAutoplay === "function" && props.autoplaySimilar !== true) {
    return { label: "Autoplay similar songs", icon: "sparkles", testID: "queue-empty-autoplay", onPress: () => toggleAutoplay(true) };
  }
  const active = activeNowPlaying(props);
  if (active != null) {
    const entryId = activeQueueEntryId(props);
    return { label: `Play ${trackTitle(active)}`, icon: "play", testID: "queue-empty-play", onPress: () => props.onSelectEntry(entryId) };
  }
  return null;
}
function focusRing(t: ResolvedTheme) {
  return { outlineWidth: 2, outlineColor: t.tokens.focus, outlineStyle: "solid" as const, outlineOffset: 2 };
}

function TrackThumb(props: { readonly theme: ResolvedTheme; readonly track: Track | null; readonly size: number; readonly activeOverlay?: boolean }) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const size = props.size;
  const radius = Math.max(6, Math.round(size * 0.2));
  return (
    <View style={{ width: size, height: size, position: "relative", borderRadius: radius, overflow: "hidden" }}>
      <If
        when={artworkUrl(props.track).length > 0}
        else={
          <View style={{ width: size, height: size, borderRadius: radius, borderWidth: 1, borderColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.08), backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.06 : 0.05), alignItems: "center", justifyContent: "center" }}>
            <PreetIcon name="now_playing" size={Math.round(size * 0.42)} color={t.tokens.ink_distant} />
          </View>
        }
      >
        <Image
          src={artworkUrl(props.track)}
          accessibilityLabel={`${trackTitle(props.track)} artwork`}
          style={{ width: size, height: size, borderRadius: radius, objectFit: "cover", backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.06 : 0.05) }}
        />
      </If>
      <If when={props.activeOverlay === true}>
        <View
          accessibilityElementsHidden={true}
          style={{
            position: "absolute",
            top: 0,
            right: 0,
            bottom: 0,
            left: 0,
            borderRadius: radius,
            backgroundColor: parseColorToRgba(t.tokens.foundation, 0.42),
            alignItems: "center",
            justifyContent: "center",
            pointerEvents: "none",
          }}
        >
          <PreetIcon name="now_playing" size={Math.round(size * 0.44)} color={t.tokens.ink_active} />
        </View>
      </If>
    </View>
  );
}

interface IconActionProps {
  readonly theme: ResolvedTheme;
  readonly icon: PreetIconName;
  readonly label: string;
  readonly onPress: () => void;
  readonly testID: string;
  readonly disabled?: boolean;
  readonly tone?: string;
  readonly destructive?: boolean;
  readonly reducedMotion?: boolean;
}
function IconAction(props: IconActionProps) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  return (
    <View
      testID={props.testID}
      role="button"
      accessibilityLabel={props.label}
      accessibilityState={props.disabled ? { disabled: true } : undefined}
      disabled={props.disabled}
      onPress={props.onPress}
      hitSlop={hitSlopFor(30)}
      hoverStyle={{ backgroundColor: props.destructive ? parseColorToRgba(t.tokens.destructive, 0.16) : parseColorToRgba(t.tokens.ink_active, isDark ? 0.12 : 0.08) }}
      activeStyle={{ backgroundColor: props.destructive ? parseColorToRgba(t.tokens.destructive, 0.24) : parseColorToRgba(t.tokens.ink_active, isDark ? 0.18 : 0.12), ...pressFeedback(props.reducedMotion) }}
      focusVisibleStyle={focusRing(t)}
      disabledStyle={{ opacity: 0.24 }}
      style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: "transparent", alignItems: "center", justifyContent: "center" }}
    >
      <PreetIcon name={props.icon} size={14} color={props.tone ?? t.tokens.ink_middle} />
    </View>
  );
}

function HistoryRow(props: { readonly theme: ResolvedTheme; readonly entry: QueueEntry; readonly onPlayNext?: (track: Track) => void; readonly reducedMotion?: boolean }) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const entry = () => props.entry;
  const canPlayNext = () => typeof props.onPlayNext === "function";
  return (
    <View
      testID={`queue-history-${entry().entryId}`}
      role={canPlayNext() ? "button" : undefined}
      accessibilityLabel={canPlayNext() ? `Play ${trackTitle(entry().track)} next` : undefined}
      onPress={canPlayNext() ? () => {
        const playNext = props.onPlayNext;
        if (playNext) playNext(entry().track);
      } : undefined}
      hoverStyle={canPlayNext() ? { backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.08 : 0.06) } : undefined}
      activeStyle={canPlayNext() ? { backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.12 : 0.08), ...pressFeedback(props.reducedMotion) } : undefined}
      focusVisibleStyle={canPlayNext() ? focusRing(t) : undefined}
      style={{ flexDirection: "row", alignItems: "center", gap: 10, borderRadius: 10, backgroundColor: "transparent", paddingLeft: 8, paddingRight: 10, paddingTop: 6, paddingBottom: 6 }}
    >
      <TrackThumb theme={t} track={entry().track} size={40} />
      <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
        <Text style={{ fontSize: 13, fontWeight: "600", color: t.tokens.ink_active, numberOfLines: 1, textOverflow: "ellipsis" }}>{trackTitle(entry().track)}</Text>
        <Text style={{ fontSize: 12, color: t.tokens.ink_middle, numberOfLines: 1, textOverflow: "ellipsis" }}>
          {trackArtist(entry().track)}{trackAlbum(entry().track) ? ` · ${trackAlbum(entry().track)}` : ""}
        </Text>
      </View>
      <If when={trackDurationLabel(entry().track).length > 0}>
        <Text style={{ fontSize: 12, color: t.tokens.ink_middle, minWidth: 36, textAlign: "right", fontVariant: ["tabular-nums"] }}>{trackDurationLabel(entry().track)}</Text>
      </If>
    </View>
  );
}

function FilterPill(props: { readonly theme: ResolvedTheme; readonly label: string; readonly selected: boolean; readonly testID: string; readonly onPress: () => void; readonly reducedMotion?: boolean }) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  return (
    <View
      testID={props.testID}
      role="tab"
      accessibilityLabel={props.label}
      accessibilityState={{ selected: props.selected }}
      onPress={props.onPress}
      hitSlop={hitSlopFor(28)}
      hoverStyle={{ backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.08 : 0.06) }}
      activeStyle={{ backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.14 : 0.1), ...pressFeedback(props.reducedMotion) }}
      focusVisibleStyle={focusRing(t)}
      style={{ minHeight: 28, alignItems: "center", justifyContent: "center", borderRadius: 999, backgroundColor: props.selected ? parseColorToRgba(t.tokens.ink_active, isDark ? 0.16 : 0.1) : "transparent", paddingLeft: 10, paddingRight: 10, paddingTop: 4, paddingBottom: 4 }}
    >
      <Text style={{ fontSize: 11, lineHeight: 14, fontWeight: "700", color: props.selected ? t.tokens.ink_active : t.tokens.ink_middle, fontVariant: ["tabular-nums"] }}>{props.label}</Text>
    </View>
  );
}

export function QueuePanel(props: ExtendedQueuePanelProps) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const view = signal<QueueView>("upNext");
  const sectionTitle = { fontSize: 12, fontWeight: "700" as const, color: t.tokens.ink_middle, letterSpacing: 0.2 };
  const metaText = { fontSize: 12, color: t.tokens.ink_middle, numberOfLines: 1, textOverflow: "ellipsis" as const };
  const rowTitle = { fontSize: 13, fontWeight: "600" as const, color: t.tokens.ink_active, numberOfLines: 1, textOverflow: "ellipsis" as const };

  const hasHistory = computed(() => props.history != null);
  const historyEntries = computed(() => queueHistory(props));
  const currentView = computed(() => (hasHistory() ? view() : "upNext"));
  // Partition once per queue/active change instead of 3 separate scans.
  const partitioned = computed(() => partitionQueue(props.queue, props.activeEntryId));
  const activeEntry = computed(() => partitioned().active);
  const activeEntryKey = computed(() => {
    const active = activeEntry();
    return active && typeof active.entryId === "string" ? active.entryId : "current";
  });
  const activeTrack = computed(() => {
    const active = activeEntry();
    return active && active.track ? active.track : props.nowPlaying;
  });
  const upNextEntries = computed(() => partitioned().upNext);
  const queueSummary = computed(() => formatQueueSummary(upNextEntries()));

  // Bounded sliding-window state keeps DOM/view tree capped at QUEUE_WINDOW_SIZE
  // even for 500+ track queues.
  const upNextStartRaw = signal(0);
  const historyStartRaw = signal(0);
  const upNextStart = computed(() => clampWindowStart(upNextStartRaw(), upNextEntries().length));
  const historyStart = computed(() => clampWindowStart(historyStartRaw(), historyEntries().length));
  const upNextEnd = computed(() => Math.min(upNextEntries().length, upNextStart() + QUEUE_WINDOW_SIZE));
  const historyEnd = computed(() => Math.min(historyEntries().length, historyStart() + QUEUE_WINDOW_SIZE));
  const visibleUpNext = computed(() => upNextEntries().slice(upNextStart(), upNextEnd()));
  const visibleHistory = computed(() => historyEntries().slice(historyStart(), historyEnd()));
  const hiddenUpNextBefore = computed(() => upNextStart());
  const hiddenUpNextAfter = computed(() => Math.max(0, upNextEntries().length - upNextEnd()));
  const hiddenHistoryBefore = computed(() => historyStart());
  const hiddenHistoryAfter = computed(() => Math.max(0, historyEntries().length - historyEnd()));

  const handleWindowScroll = (offsetY: number) => {
    if (typeof offsetY !== "number" || !Number.isFinite(offsetY) || offsetY < 0) return;
    const targetStart = Math.max(0, Math.floor(offsetY / QUEUE_ESTIMATED_ROW_H) - QUEUE_OVERSCAN_ROWS);
    if (currentView() === "history") {
      const clamped = clampWindowStart(targetStart, historyEntries().length);
      if (Math.abs(clamped - historyStart()) >= Math.floor(QUEUE_OVERSCAN_ROWS / 2)) {
        historyStartRaw.set(clamped);
      }
      return;
    }
    const clamped = clampWindowStart(targetStart, upNextEntries().length);
    if (Math.abs(clamped - upNextStart()) >= Math.floor(QUEUE_OVERSCAN_ROWS / 2)) {
      upNextStartRaw.set(clamped);
    }
  };

  const liveAnnouncement = computed(() => {
    const viewLabel = currentView() === "history" ? "History" : "Up next";
    const active = activeTrack();
    if (active == null) return viewLabel;
    return `${viewLabel}. Now playing ${trackTitle(active)} by ${trackArtist(active)}`;
  });
  const canToggleAutoplay = () => typeof props.onToggleAutoplaySimilar === "function";
  const autoplayOn = () => props.autoplaySimilar === true;
  const canClear = () => typeof props.onClearUpNext === "function" && upNextEntries().length > 0;
  const emptyCta = computed(() => emptyQueueCta(props));
  const remainingUpNext = computed(() => queueRemainingLabel(upNextEntries()));
  const hasTopBar = () => canToggleAutoplay() || hasHistory() || canClear() || upNextEntries().length > 0;

  return (
    <View testID={props.testID ?? "queue-panel"} style={{ flex: 1, minHeight: 0, gap: 10 }}>
      <View
        testID="queue-live-region"
        accessibilityLiveRegion="polite"
        style={{ position: "absolute", top: 0, left: 0, width: 1, height: 1, overflow: "hidden", pointerEvents: "none" }}
      >
        <Text style={{ fontSize: 1, color: t.tokens.ink_distant }}>{liveAnnouncement()}</Text>
      </View>
      <If when={hasTopBar()}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap", paddingTop: 2, paddingBottom: 4 }}>
          <If when={canToggleAutoplay()}>
            <View
              testID="queue-autoplay-toggle"
              role="switch"
              accessibilityLabel="Autoplay similar songs"
              accessibilityState={{ checked: autoplayOn() }}
              onPress={() => {
                const toggle = props.onToggleAutoplaySimilar;
                if (toggle) toggle(!autoplayOn());
              }}
              hitSlop={hitSlopFor(32)}
              hoverStyle={{ backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.08 : 0.06) }}
              activeStyle={{ backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.12 : 0.08), ...pressFeedback(props.reducedMotion) }}
              focusVisibleStyle={focusRing(t)}
              style={{ minHeight: 32, flexDirection: "row", alignItems: "center", gap: 10, borderRadius: 999, backgroundColor: "transparent", paddingLeft: 2, paddingRight: 10, paddingTop: 4, paddingBottom: 4 }}
            >
              <View style={{ width: 20, height: 20, borderRadius: 10, borderWidth: autoplayOn() ? 0 : 1, borderColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.36 : 0.3), backgroundColor: autoplayOn() ? t.tokens.ink_active : "transparent", alignItems: "center", justifyContent: "center" }}>
                <If when={autoplayOn()}>
                  <PreetIcon name="check" size={12} color={t.tokens.foundation} />
                </If>
              </View>
              <Text style={{ fontSize: 13, lineHeight: 18, fontWeight: "500", color: parseColorToRgba(t.tokens.ink_active, 0.88), numberOfLines: 1 }}>Autoplay similar songs</Text>
            </View>
          </If>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <If when={upNextEntries().length > 0}>
              <View
                testID="queue-summary"
                accessibilityLabel={`Queue summary: ${queueSummary()}`}
                style={{ flexDirection: "row", alignItems: "center", gap: 4 }}
              >
                <PreetIcon name="clock" size={11} color={parseColorToRgba(t.tokens.ink_active, 0.48)} />
                <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: "500", color: parseColorToRgba(t.tokens.ink_active, 0.56), fontVariant: ["tabular-nums"] }}>{queueSummary()}</Text>
              </View>
            </If>
            <If when={hasHistory()}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
                <FilterPill theme={t} label={`Up next · ${upNextEntries().length}`} selected={currentView() === "upNext"} testID="queue-view-up-next" reducedMotion={props.reducedMotion} onPress={() => view.set("upNext")} />
                <FilterPill theme={t} label={`History · ${historyEntries().length}`} selected={currentView() === "history"} testID="queue-view-history" reducedMotion={props.reducedMotion} onPress={() => view.set("history")} />
              </View>
            </If>
            <If when={canClear()}>
              <View
                testID="queue-clear-up-next"
                role="button"
                accessibilityLabel="Clear up next"
                onPress={() => {
                  const clear = props.onClearUpNext;
                  if (clear) clear();
                }}
                hitSlop={hitSlopFor(32)}
                hoverStyle={{ backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.12 : 0.08) }}
                activeStyle={{ backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.16 : 0.12), ...pressFeedback(props.reducedMotion) }}
                focusVisibleStyle={focusRing(t)}
                style={{ minHeight: 32, flexDirection: "row", alignItems: "center", gap: 5, borderRadius: 999, backgroundColor: "transparent", paddingLeft: 8, paddingRight: 10, paddingTop: 4, paddingBottom: 4 }}
              >
                <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: "500", color: parseColorToRgba(t.tokens.ink_active, 0.68) }}>Clear</Text>
              </View>
            </If>
          </View>
        </View>
      </If>

      <Scroll
        style={{ flexGrow: 1, flexShrink: 1, minHeight: 0 }}
        scrollEventThrottle={48}
        onScroll={(e) => {
          handleWindowScroll(e.offset.y);
        }}
      >
        <View style={{ gap: 14, paddingBottom: 12, paddingRight: 4 }}>
          <If
            when={currentView() === "history"}
            else={
              <View style={{ gap: 14 }}>
                <If when={activeTrack() != null}>
                  <View
                    testID={`queue-playing-${activeEntryKey()}`}
                    accessibilityLabel={`Now playing: ${trackTitle(activeTrack())} by ${trackArtist(activeTrack())}, ${props.isPlaying ? "Playing" : "Paused"}`}
                    style={{ flexDirection: "row", alignItems: "center", gap: 12, borderRadius: 10, backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.12 : 0.08), paddingLeft: 10, paddingRight: 16, paddingTop: 8, paddingBottom: 8 }}
                  >
                    <TrackThumb theme={t} track={activeTrack()} size={40} activeOverlay={props.isPlaying} />
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <Text style={rowTitle}>{trackTitle(activeTrack())}</Text>
                      <Text style={metaText}>{trackArtist(activeTrack())}</Text>
                    </View>
                    <If when={trackDurationLabel(activeTrack()).length > 0}>
                      <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: "500", color: parseColorToRgba(t.tokens.ink_active, 0.72), minWidth: 36, textAlign: "right", fontVariant: ["tabular-nums"] }}>{trackDurationLabel(activeTrack())}</Text>
                    </If>
                  </View>
                </If>

                <View style={{ gap: 6 }}>
                  <If when={upNextEntries().length > 0}>
                    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8, paddingTop: 4, paddingLeft: 4 }}>
                      <Text style={{ ...sectionTitle, fontVariant: ["tabular-nums"] }}>{`Up next`}</Text>
                      <If when={remainingUpNext().length > 0}>
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                          <Text testID="queue-remaining" style={{ fontSize: 11, lineHeight: 16, fontWeight: "500", color: parseColorToRgba(t.tokens.ink_active, 0.5), fontVariant: ["tabular-nums"] }}>{remainingUpNext()}</Text>
                        </View>
                      </If>
                    </View>
                  </If>
                  <If
                    when={upNextEntries().length > 0}
                    else={
                      <If
                        when={props.loading === true}
                        else={
                          <View testID="queue-empty-state" style={{ alignItems: "center", justifyContent: "center", gap: 10, paddingTop: 40, paddingBottom: 32, paddingLeft: 16, paddingRight: 16 }}>
                            <Text style={{ fontSize: 14, lineHeight: 18, fontWeight: "500", color: parseColorToRgba(t.tokens.ink_active, 0.52), textAlign: "center" }}>Nothing up next</Text>
                            <If when={emptyCta() != null}>
                              <View
                                testID={emptyCta()?.testID ?? "queue-empty-cta"}
                                role="button"
                                accessibilityLabel={emptyCta()?.label ?? "Play something"}
                                onPress={() => {
                                  const cta = emptyCta();
                                  if (cta) cta.onPress();
                                }}
                                hitSlop={hitSlopFor(44)}
                                hoverStyle={{ backgroundColor: parseColorToRgba(t.tokens.ink_active, 0.18) }}
                                activeStyle={{ ...pressFeedback(props.reducedMotion) }}
                                focusVisibleStyle={focusRing(t)}
                                style={{ minHeight: 44, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, borderRadius: 999, backgroundColor: parseColorToRgba(t.tokens.ink_active, 0.12), paddingLeft: 18, paddingRight: 18, paddingTop: 8, paddingBottom: 8 }}
                              >
                                <PreetIcon name={emptyCta()?.icon ?? "play"} size={14} color={t.tokens.ink_active} />
                                <Text style={{ fontSize: 13, lineHeight: 18, fontWeight: "600", color: t.tokens.ink_active, numberOfLines: 1, textOverflow: "ellipsis" }}>{emptyCta()?.label ?? "Play something"}</Text>
                              </View>
                            </If>
                          </View>
                        }
                      >
                        <View testID="queue-loading-state" accessibilityLabel="Loading queue" style={{ gap: 6 }}>
                          <Each of={QUEUE_SKELETON_ROWS} key="index">
                            {(width) => (
                              <View style={{ flexDirection: "row", alignItems: "center", gap: 10, borderRadius: 10, backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.05 : 0.04), paddingLeft: 10, paddingRight: 10, paddingTop: 8, paddingBottom: 8 }}>
                                <View style={{ width: 24, height: 10, borderRadius: 4, backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.08) }} />
                                <View style={{ width: 40, height: 40, borderRadius: 8, backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.08) }} />
                                <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
                                  <View style={{ height: 12, width: width(), borderRadius: 6, backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.12 : 0.09) }} />
                                  <View style={{ height: 10, width: "44%", borderRadius: 5, backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.08 : 0.06) }} />
                                </View>
                              </View>
                            )}
                          </Each>
                        </View>
                      </If>
                    }
                  >
                    <View style={{ gap: 2 }}>
                      <If when={hiddenUpNextBefore() > 0}>
                        <View
                          style={{ height: Math.max(44, hiddenUpNextBefore() * QUEUE_ESTIMATED_ROW_H), alignItems: "center", justifyContent: "flex-end", paddingBottom: 6 }}
                        >
                          <View
                            testID="queue-show-previous"
                            role="button"
                            accessibilityLabel={`Show previous up next tracks (${hiddenUpNextBefore()} earlier)`}
                            onPress={() => upNextStartRaw.set(Math.max(0, upNextStart() - QUEUE_WINDOW_SIZE))}
                            hitSlop={6}
                            hoverStyle={{ backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.12 : 0.08) }}
                            activeStyle={{ backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.16 : 0.12), ...pressFeedback(props.reducedMotion) }}
                            focusVisibleStyle={focusRing(t)}
                            style={{ alignSelf: "center", alignItems: "center", justifyContent: "center", minHeight: 44, borderRadius: 999, borderWidth: 1, borderColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.12 : 0.08), backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.06 : 0.04), paddingLeft: 16, paddingRight: 16, paddingTop: 6, paddingBottom: 6 }}
                          >
                            <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: "600", color: t.tokens.ink_near, fontVariant: ["tabular-nums"] }}>{`Show previous (${hiddenUpNextBefore()})`}</Text>
                          </View>
                        </View>
                      </If>
                      <Each of={visibleUpNext()} key={(entry) => entry.entryId}>
                        {(entry, index) => {
                          const absIndex = () => upNextStart() + index();
                          return (
                            <View
                              testID={`queue-entry-${entry().entryId}`}
                              hoverStyle={{ backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.06 : 0.04) }}
                              style={{ flexDirection: "row", alignItems: "center", gap: 8, borderRadius: 10, backgroundColor: "transparent", paddingLeft: 6, paddingRight: 6, paddingTop: 5, paddingBottom: 5 }}
                            >
                              <Text style={{ width: 26, fontSize: 11, lineHeight: 16, fontWeight: "600", color: t.tokens.ink_distant, textAlign: "right", fontVariant: ["tabular-nums"] }}>{absIndex() + 1}</Text>
                              <View
                                role="button"
                                accessibilityLabel={`Play ${trackTitle(entry().track)} by ${trackArtist(entry().track)}`}
                                onPress={() => props.onSelectEntry(entry().entryId)}
                                activeStyle={{ backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.07), ...pressFeedback(props.reducedMotion) }}
                                focusVisibleStyle={focusRing(t)}
                                style={{ flex: 1, minWidth: 0, minHeight: 44, flexDirection: "row", alignItems: "center", gap: 10, borderRadius: 8, paddingLeft: 2, paddingRight: 2, paddingTop: 2, paddingBottom: 2 }}
                              >
                                <TrackThumb theme={t} track={entry().track} size={40} />
                                <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
                                  <Text style={rowTitle}>{trackTitle(entry().track)}</Text>
                                  <Text style={metaText}>
                                    {trackArtist(entry().track)}{trackAlbum(entry().track) ? ` · ${trackAlbum(entry().track)}` : ""}
                                  </Text>
                                </View>
                              </View>
                              <If when={trackDurationLabel(entry().track).length > 0}>
                                <Text style={{ fontSize: 12, lineHeight: 16, color: t.tokens.ink_middle, minWidth: 36, textAlign: "right", fontVariant: ["tabular-nums"] }}>{trackDurationLabel(entry().track)}</Text>
                              </If>
                              <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
                                <IconAction
                                  theme={t}
                                  icon="chevron_up"
                                  label={`Move ${trackTitle(entry().track)} up`}
                                  disabled={absIndex() === 0}
                                  onPress={() => props.onMoveEntry(entry().entryId, "up")}
                                  reducedMotion={props.reducedMotion}
                                  testID={`queue-move-up-${entry().entryId}`}
                                />
                                <IconAction
                                  theme={t}
                                  icon="chevron_down"
                                  label={`Move ${trackTitle(entry().track)} down`}
                                  disabled={absIndex() >= upNextEntries().length - 1}
                                  onPress={() => props.onMoveEntry(entry().entryId, "down")}
                                  reducedMotion={props.reducedMotion}
                                  testID={`queue-move-down-${entry().entryId}`}
                                />
                                <IconAction
                                  theme={t}
                                  icon="close"
                                  label={`Remove ${trackTitle(entry().track)} from queue`}
                                  tone={t.tokens.ink_middle}
                                  destructive
                                  onPress={() => props.onRemoveEntry(entry().entryId)}
                                  reducedMotion={props.reducedMotion}
                                  testID={`queue-remove-${entry().entryId}`}
                                />
                              </View>
                            </View>
                          );
                        }}
                      </Each>
                      <If when={hiddenUpNextAfter() > 0}>
                        <View
                          style={{ minHeight: Math.max(44, hiddenUpNextAfter() * QUEUE_ESTIMATED_ROW_H), alignItems: "center", justifyContent: "flex-start", paddingTop: 6 }}
                        >
                          <View
                            testID="queue-show-more"
                            role="button"
                            accessibilityLabel={`Show more up next tracks (${hiddenUpNextAfter()} remaining)`}
                            onPress={() => upNextStartRaw.set(clampWindowStart(upNextStart() + QUEUE_WINDOW_SIZE, upNextEntries().length))}
                            hitSlop={6}
                            hoverStyle={{ backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.12 : 0.08) }}
                            activeStyle={{ backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.16 : 0.12), ...pressFeedback(props.reducedMotion) }}
                            focusVisibleStyle={focusRing(t)}
                            style={{ alignSelf: "center", alignItems: "center", justifyContent: "center", minHeight: 44, borderRadius: 999, borderWidth: 1, borderColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.12 : 0.08), backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.06 : 0.04), paddingLeft: 16, paddingRight: 16, paddingTop: 6, paddingBottom: 6 }}
                          >
                            <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: "600", color: t.tokens.ink_near, fontVariant: ["tabular-nums"] }}>{`Show more (${hiddenUpNextAfter()})`}</Text>
                          </View>
                        </View>
                      </If>
                    </View>
                  </If>
                </View>
              </View>
            }
          >
            <View style={{ gap: 8 }}>
              <Text style={{ ...sectionTitle, fontVariant: ["tabular-nums"] }}>{`History · ${historyEntries().length}`}</Text>
              <If
                when={historyEntries().length > 0}
                else={
                  <View style={{ alignItems: "center", justifyContent: "center", borderRadius: 12, borderWidth: 1, borderColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.08), backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.05 : 0.04), paddingTop: 20, paddingBottom: 20, paddingLeft: 16, paddingRight: 16 }}>
                    <Text style={{ fontSize: 13, color: t.tokens.ink_middle, textAlign: "center" }}>No playback history yet</Text>
                  </View>
                }
              >
                <View style={{ gap: 2 }}>
                  <If when={hiddenHistoryBefore() > 0}>
                    <View
                      style={{ height: Math.max(44, hiddenHistoryBefore() * QUEUE_ESTIMATED_ROW_H), alignItems: "center", justifyContent: "flex-end", paddingBottom: 6 }}
                    >
                      <View
                        testID="queue-history-show-previous"
                        role="button"
                        accessibilityLabel={`Show previous history tracks (${hiddenHistoryBefore()} earlier)`}
                        onPress={() => historyStartRaw.set(Math.max(0, historyStart() - QUEUE_WINDOW_SIZE))}
                        hitSlop={6}
                        hoverStyle={{ backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.12 : 0.08) }}
                        activeStyle={{ backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.16 : 0.12), ...pressFeedback(props.reducedMotion) }}
                        focusVisibleStyle={focusRing(t)}
                        style={{ alignSelf: "center", alignItems: "center", justifyContent: "center", minHeight: 44, borderRadius: 999, borderWidth: 1, borderColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.12 : 0.08), backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.06 : 0.04), paddingLeft: 16, paddingRight: 16, paddingTop: 6, paddingBottom: 6 }}
                      >
                        <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: "600", color: t.tokens.ink_near, fontVariant: ["tabular-nums"] }}>{`Show previous (${hiddenHistoryBefore()})`}</Text>
                      </View>
                    </View>
                  </If>
                  <Each of={visibleHistory()} key={(entry) => entry.entryId}>
                    {(entry) => <HistoryRow theme={t} entry={entry()} onPlayNext={props.onPlayNext} reducedMotion={props.reducedMotion} />}
                  </Each>
                  <If when={hiddenHistoryAfter() > 0}>
                    <View
                      style={{ minHeight: Math.max(44, hiddenHistoryAfter() * QUEUE_ESTIMATED_ROW_H), alignItems: "center", justifyContent: "flex-start", paddingTop: 6 }}
                    >
                      <View
                        testID="queue-history-show-more"
                        role="button"
                        accessibilityLabel={`Show more history tracks (${hiddenHistoryAfter()} remaining)`}
                        onPress={() => historyStartRaw.set(clampWindowStart(historyStart() + QUEUE_WINDOW_SIZE, historyEntries().length))}
                        hitSlop={6}
                        hoverStyle={{ backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.12 : 0.08) }}
                        activeStyle={{ backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.16 : 0.12), ...pressFeedback(props.reducedMotion) }}
                        focusVisibleStyle={focusRing(t)}
                        style={{ alignSelf: "center", alignItems: "center", justifyContent: "center", minHeight: 44, borderRadius: 999, borderWidth: 1, borderColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.12 : 0.08), backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.06 : 0.04), paddingLeft: 16, paddingRight: 16, paddingTop: 6, paddingBottom: 6 }}
                      >
                        <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: "600", color: t.tokens.ink_near, fontVariant: ["tabular-nums"] }}>{`Show more (${hiddenHistoryAfter()})`}</Text>
                      </View>
                    </View>
                  </If>
                </View>
              </If>
            </View>
          </If>
        </View>
      </Scroll>

      <If when={props.lastUndo != null}>
        <View
          testID="queue-undo"
          accessibilityLiveRegion="polite"
          style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, borderRadius: 12, borderWidth: 1, borderColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.14 : 0.1), backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.08 : 0.06), paddingLeft: 12, paddingRight: 8, paddingTop: 8, paddingBottom: 8 }}
        >
          <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
            <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: "600", color: t.tokens.ink_active, fontVariant: ["tabular-nums"], numberOfLines: 1, textOverflow: "ellipsis" }}>{undoMessage(props.lastUndo)}</Text>
            <Text style={{ fontSize: 11, lineHeight: 14, color: t.tokens.ink_middle }}>Tap Undo to put it back in the queue.</Text>
          </View>
          <View
            testID="queue-undo-button"
            role="button"
            accessibilityLabel="Undo queue removal"
            onPress={props.onUndoRemove}
            hitSlop={hitSlopFor(44)}
            hoverStyle={{ opacity: 0.9 }}
            activeStyle={{ ...pressFeedback(props.reducedMotion) }}
            focusVisibleStyle={focusRing(t)}
            style={{ minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: 999, backgroundColor: t.tokens.ink_active, paddingLeft: 16, paddingRight: 16, paddingTop: 8, paddingBottom: 8 }}
          >
            <Text style={{ fontSize: 13, lineHeight: 18, fontWeight: "700", color: t.tokens.foundation }}>Undo</Text>
          </View>
        </View>
      </If>
    </View>
  );
}
