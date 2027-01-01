// Preet desktop v1 collection detail — Aeri split hero, action pills, filter/sort, multi-select tracklist.
// ≥44pt touch targets on pills and row actions; matte token surfaces only (zero blur/glass in the track list).
import { Image, Scroll, Text, View, effect, signal, type KeyEvent } from "nsh";
import { parseColorToRgba } from "../../kawarp_shader";
import type { ResolvedTheme } from "../../themes";
import type { CollectionDetail, CollectionRef, Track } from "../../model/v1_contracts";
import type { CollectionDetailViewProps as CollectionDetailViewContract } from "../v1_props";
import { PreetIcon } from "../icons/PreetIcons";
import { canMoveTrack } from "../library/playlist_io";
import { BrowseIcon, BrowseSkeleton, BrowseState, EmptyHint, InlineFilterInput, TrackRow, createBrowseStyles, type BrowseIconName } from "./BrowsePrimitives";
import {
  browseBottomClearance, browseInset, cleanText, collectionCountLabel, collectionSubtitle, computeTotalDurationText,
  filterTracksPure, inferCollectionEyebrow, intersectSelectedIds, isPodcastCollection, isTrack, shuffleTracksPure, sortTracksPure, type CollectionSortMode,
} from "./browse_helpers";
export interface CollectionDetailViewProps extends CollectionDetailViewContract {
  readonly activeTrackId?: string | null; readonly isSaved?: boolean; readonly onToggleSave?: (ref: CollectionRef) => void;
  readonly onStartRadio?: (tracks: readonly Track[]) => void; readonly onDownload?: (detail: CollectionDetail) => void;
  readonly onReorderTrack?: (fromIndex: number, toIndex: number) => void; readonly onExportPlaylist?: (format: "m3u8" | "json") => void;
}
const SORT_CYCLE: readonly CollectionSortMode[] = ["default", "title", "artist", "duration"];
const SORT_LABELS: Readonly<Record<CollectionSortMode, string>> = { default: "Sort", title: "Sort: Title", artist: "Sort: Artist", duration: "Sort: Duration" };
const EMPTY_SET: ReadonlySet<string> = new Set();
const focusRing = (t: ResolvedTheme, offset = 2) => ({ outlineWidth: 2, outlineColor: t.tokens.focus, outlineStyle: "solid" as const, outlineOffset: offset });
const detailTracks = (detail: CollectionDetail | null): Track[] => {
  if (!detail || !Array.isArray(detail.tracks)) return [];
  const seen = new Set<string>();
  const out: Track[] = [];
  for (const tr of detail.tracks) {
    if (!isTrack(tr)) continue;
    const id = cleanText(tr.videoId);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(tr);
  }
  return out;
};
const trackRowKey = (tr: Track | null | undefined, index: number): string => `${cleanText(tr?.videoId) || cleanText(tr?.title) || "track"}-${index}`;
const detailTitle = (detail: CollectionDetail | null): string => cleanText(detail?.ref?.title) || "Untitled";
const detailSubtitle = (detail: CollectionDetail | null): string => detail?.ref ? collectionSubtitle(detail.ref) : "";
const detailDescription = (detail: CollectionDetail | null): string => cleanText(detail?.description);
const detailCover = (detail: CollectionDetail | null): string => cleanText(detail?.ref?.artworkUrl);
const detailBrowseId = (detail: CollectionDetail | null): string => cleanText(detail?.ref?.browseId);
const detailMetaLine = (detail: CollectionDetail | null): string => [detailSubtitle(detail), collectionCountLabel(detail)].filter((part) => part.length > 0).join(" • ");
const trackTitle = (tr: Track | null | undefined): string => cleanText(tr?.title) || "track";
const onActivateKey = (e: KeyEvent | undefined, fn: () => void) => { const m = e?.modifiers; if (!m?.control && !m?.alt && !m?.platform && (e?.key === "Enter" || e?.key === " " || e?.key === "Spacebar")) fn(); };

// ---- ≥44pt action pill (same look as BrowsePrimitives.ActionPill, 44pt hit box) ----
interface PillProps {
  readonly theme: ResolvedTheme; readonly allowAmbient: boolean; readonly label: string; readonly icon?: BrowseIconName;
  readonly variant?: "primary" | "secondary" | "active"; readonly onPress: () => void; readonly testID?: string; readonly disabled?: boolean;
}
function Pill(props: PillProps) {
  const t = props.theme; const isDark = t.polarity === "dark"; const variant = props.variant ?? "secondary";
  const disabled = props.disabled === true; const isPrimary = variant === "primary"; const isActive = variant === "active";
  const textColor = isPrimary ? t.tokens.foundation : isActive ? t.tokens.ink_active : t.tokens.ink_near;
  const backgroundColor = isPrimary ? t.tokens.ink_active : isActive ? parseColorToRgba(t.tokens.accent_vivid, props.allowAmbient ? 0.24 : 0.18) : parseColorToRgba(t.tokens.ink_active, isDark ? 0.09 : 0.06);
  const borderColor = isPrimary ? parseColorToRgba(t.tokens.ink_active, 0) : isActive ? t.tokens.accent_vivid : parseColorToRgba(t.tokens.ink_active, isDark ? 0.14 : 0.1);
  const hoverStyle = isPrimary ? { opacity: disabled ? 0.45 : 0.92 } : { backgroundColor: isActive ? parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.3 : 0.22) : parseColorToRgba(t.tokens.ink_active, isDark ? 0.15 : 0.11), opacity: disabled ? 0.45 : 1 };
  return (
    <View role="button" testID={props.testID} accessibilityLabel={props.label} accessibilityState={{ disabled }} onPress={() => { if (!disabled) props.onPress(); }} onKeyDown={(e) => { if (!disabled) onActivateKey(e, () => props.onPress()); }}
      hoverStyle={hoverStyle} activeStyle={{ opacity: disabled ? 0.45 : 0.84 }} focusVisibleStyle={focusRing(t)}
      style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, minHeight: 44, borderRadius: 999, borderWidth: isPrimary ? 0 : 1, borderColor, backgroundColor, opacity: disabled ? 0.45 : 1, paddingLeft: isPrimary ? 18 : 15, paddingRight: isPrimary ? 18 : 15, paddingTop: 6, paddingBottom: 6 }}>
      <If when={Boolean(props.icon)}><BrowseIcon name={props.icon ?? "play"} size={14} color={textColor} /></If>
      <Text style={{ fontSize: 13, fontWeight: isPrimary ? "700" : "600", color: textColor, numberOfLines: 1 }}>{props.label}</Text>
    </View>
  );
}

// ---- ≥44pt row action button (solid token surface, no blur) ----
interface RowActionProps {
  readonly theme: ResolvedTheme; readonly icon: BrowseIconName; readonly label: string; readonly testID: string;
  readonly iconColor?: string; readonly selected?: boolean; readonly onPress: () => void;
}
function RowAction(props: RowActionProps) {
  const t = props.theme; const isDark = t.polarity === "dark";
  return (
    <View role="button" testID={props.testID} accessibilityLabel={props.label} accessibilityState={{ selected: props.selected === true }} onPress={() => props.onPress()} onKeyDown={(e) => onActivateKey(e, () => props.onPress())}
      hoverStyle={{ backgroundColor: parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.16 : 0.1) }} activeStyle={{ opacity: 0.82 }} focusVisibleStyle={focusRing(t, -2)}
      style={{ width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" }}>
      <BrowseIcon name={props.icon} size={16} color={props.iconColor ?? t.tokens.ink_middle} />
    </View>
  );
}

// ---- ≥44pt reorder button (semantic tokens only, disabled opacity 0.35, zero blur) ----
interface ReorderButtonProps {
  readonly theme: ResolvedTheme; readonly direction: "up" | "down"; readonly label: string; readonly testID: string;
  readonly disabled: boolean; readonly onPress: () => void;
}
function ReorderButton(props: ReorderButtonProps) {
  const t = props.theme; const isDark = t.polarity === "dark"; const disabled = props.disabled;
  return (
    <View role="button" testID={props.testID} accessibilityLabel={props.label} accessibilityState={{ disabled }}
      onPress={() => { if (!disabled) props.onPress(); }} onKeyDown={(e) => { if (!disabled) onActivateKey(e, () => props.onPress()); }}
      hoverStyle={disabled ? { opacity: 0.35 } : { backgroundColor: parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.16 : 0.1) }}
      activeStyle={{ opacity: disabled ? 0.35 : 0.82 }} focusVisibleStyle={focusRing(t, -2)}
      style={{ width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", opacity: disabled ? 0.35 : 1 }}>
      <PreetIcon name={props.direction === "up" ? "chevron_up" : "chevron_down"} size={16} color={disabled ? t.tokens.ink_distant : t.tokens.ink_middle} />
    </View>
  );
}

function RefreshBanner(props: { readonly theme: ResolvedTheme; readonly allowAmbient: boolean; readonly onRetry: () => void; readonly testID: string }) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const s = createBrowseStyles(t, props.allowAmbient);
  return (
    <View testID={props.testID} style={{ flexDirection: "row", alignItems: "center", gap: 10, borderRadius: 12, borderWidth: 1, borderColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.08), backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.06 : 0.05), paddingLeft: 12, paddingRight: 10, paddingTop: 8, paddingBottom: 8 }}>
      <Text style={{ flex: 1, fontSize: 13, color: t.tokens.ink_near }}>Couldn't refresh.</Text>
      <View role="button" accessibilityLabel="Retry" onPress={() => props.onRetry()} onKeyDown={(e) => onActivateKey(e, () => props.onRetry())} {...s.accentButtonStates} focusVisibleStyle={focusRing(t)} style={{ minHeight: 44, justifyContent: "center", borderRadius: 9, backgroundColor: t.tokens.accent_vivid, paddingLeft: 14, paddingRight: 14, paddingTop: 6, paddingBottom: 6 }}>
        <Text style={{ fontSize: 12, fontWeight: "700", color: t.tokens.on_accent }}>Retry</Text>
      </View>
    </View>
  );
}

function SkeletonBar(props: { readonly width: number | `${number}%`; readonly height: number; readonly radius: number; readonly theme: ResolvedTheme }) {
  const isDark = props.theme.polarity === "dark";
  return <View style={{ width: props.width, height: props.height, borderRadius: props.radius, backgroundColor: parseColorToRgba(props.theme.tokens.ink_active, isDark ? 0.08 : 0.06) }} />;
}

export function CollectionDetailView(props: CollectionDetailViewProps) {
  const t = props.theme; const allow = props.allowAmbient; const s = createBrowseStyles(t, allow);
  const isDark = t.polarity === "dark";
  const glassBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.06 : 0.05);
  const glassSubtleBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.04 : 0.03);
  const glassBorder = parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.08);
  const selectMode = signal(false); const selectedIds = signal<string[]>([]); const sortMode = signal<CollectionSortMode>("default");
  const filterQuery = signal(""); const reorderAnnouncement = signal(""); let lastBrowseId = "";
  effect(() => { const id = detailBrowseId(props.detail); if (id === lastBrowseId) return; lastBrowseId = id; selectMode.set(false); selectedIds.set([]); sortMode.set("default"); filterQuery.set(""); });
  let cachedDetailRef: CollectionDetail | null | undefined; let cachedAllTracks: Track[] = [];
  let cachedLikedRef: readonly string[] | null = null; let cachedLikedSet: ReadonlySet<string> = EMPTY_SET;
  let cachedVisKey: { all: Track[]; q: string; m: CollectionSortMode } | null = null; let cachedVis: Track[] = [];
  const allTracks = (): Track[] => { if (props.detail === cachedDetailRef) return cachedAllTracks; cachedDetailRef = props.detail; cachedAllTracks = detailTracks(props.detail); return cachedAllTracks; };
  const likedSet = (): ReadonlySet<string> => { const r = props.likedIds; if (!Array.isArray(r)) return EMPTY_SET; if (r === cachedLikedRef) return cachedLikedSet; cachedLikedRef = r; cachedLikedSet = new Set(r.filter((id): id is string => typeof id === "string" && id.trim().length > 0)); return cachedLikedSet; };
  const visibleTracks = (): Track[] => { const all = allTracks(); const q = filterQuery(); const m = sortMode(); if (cachedVisKey && cachedVisKey.all === all && cachedVisKey.q === q && cachedVisKey.m === m) return cachedVis; cachedVisKey = { all, q, m }; cachedVis = sortTracksPure(filterTracksPure(all, q), m); return cachedVis; };
  const expanded = () => props.mode === "expanded"; const compact = () => props.mode === "compact"; const podcast = () => isPodcastCollection(props.detail); const artSize = () => (expanded() ? 196 : compact() ? 176 : 148);
  const hasTracks = () => allTracks().length > 0; const selected = (): string[] => intersectSelectedIds(selectedIds(), allTracks());
  const selectedSet = (): ReadonlySet<string> => { const ids = selected(); return ids.length === 0 ? EMPTY_SET : new Set(ids); };
  const selectedTracks = (): Track[] => { const set = selectedSet(); return set.size === 0 ? [] : allTracks().filter((tr) => set.has(tr.videoId)); };
  const errorPresent = () => cleanText(props.error).length > 0; const hasDetail = () => Boolean(props.detail) && typeof props.detail === "object";
  const showLoading = () => props.loading && !hasDetail() && !errorPresent(); const blockingError = () => errorPresent() && !hasDetail();
  const inlineError = () => errorPresent() && hasDetail(); const showMissing = () => !props.loading && !errorPresent() && !hasDetail(); const hasSelection = () => selected().length > 0;
  const toggleSelected = (track: Track) => { const id = cleanText(track?.videoId); if (!id) return; const ids = selected(); selectedIds.set(ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]); };
  const toggleSelectMode = () => { const next = !selectMode(); selectMode.set(next); if (!next) selectedIds.set([]); };
  const playAll = () => { const tracks = visibleTracks(); if (tracks.length > 0) props.onPlayAll(tracks, 0); };
  const shufflePlay = () => { const tracks = visibleTracks(); if (tracks.length > 0) props.onPlayAll(shuffleTracksPure(tracks), 0); };
  const playSelected = () => { const tracks = selectedTracks(); if (tracks.length > 0) props.onPlayAll(tracks, 0); };
  const queueSelected = () => { for (const tr of selectedTracks()) props.onAddToQueue(tr); };
  const likeSelected = () => { for (const tr of selectedTracks()) if (!likedSet().has(tr.videoId)) props.onToggleLike(tr); };
  const selectAll = () => selectedIds.set(visibleTracks().map((tr) => tr.videoId));
  const clearSelected = () => selectedIds.set([]);
  const cycleSort = () => { const index = SORT_CYCLE.indexOf(sortMode()); sortMode.set(SORT_CYCLE[(index + 1) % SORT_CYCLE.length] ?? "default"); };
  const startRadio = () => props.onStartRadio?.(allTracks());
  const toggleSave = () => { const ref = props.detail?.ref; if (ref) props.onToggleSave?.(ref); };
  const downloadDetail = () => { if (props.detail) props.onDownload?.(props.detail); };
  const reorderHandlerPresent = (): boolean => typeof props.onReorderTrack === "function";
  const reorderActive = (): boolean => reorderHandlerPresent() && sortMode() === "default" && filterQuery().trim().length === 0;
  const reorderBlocked = (): boolean => reorderHandlerPresent() && (sortMode() !== "default" || filterQuery().trim().length > 0);
  const playTrack = (tr: Track) => { props.onPlayTrack(tr, visibleTracks()); reorderAnnouncement.set(`Playing ${trackTitle(tr)}`); };
  const toggleLike = (tr: Track) => { const liked = likedSet().has(tr.videoId); props.onToggleLike(tr); reorderAnnouncement.set(liked ? `Unliked ${trackTitle(tr)}` : `Liked ${trackTitle(tr)}`); }; const playNext = (tr: Track) => { props.onPlayNext(tr); reorderAnnouncement.set(`Playing ${trackTitle(tr)} next`); };
  const reorderTrack = (from: number, direction: "up" | "down") => {
    const length = visibleTracks().length;
    if (!canMoveTrack(from, length, direction)) return;
    const to = direction === "up" ? from - 1 : from + 1; const moved = visibleTracks()[from];
    props.onReorderTrack?.(from, to);
    if (moved) reorderAnnouncement.set(`Moved ${trackTitle(moved)} to position ${to + 1}`);
  };

  return (
    <Scroll testID="collection-view" style={{ flex: 1, backgroundColor: "transparent" }}>
      <View style={{ paddingLeft: browseInset(props.mode), paddingRight: browseInset(props.mode), paddingTop: 14, paddingBottom: Math.max(browseBottomClearance(props.mode), props.mode === "compact" ? 216 : 188), gap: 14 }}>
        <View role="button" testID="collection-back" accessibilityLabel="Back" onPress={() => props.onBack()} onKeyDown={(e) => onActivateKey(e, () => props.onBack())} {...s.interactiveStates} focusVisibleStyle={focusRing(t)}
          style={{ alignSelf: "flex-start", minHeight: 44, flexDirection: "row", alignItems: "center", gap: 6, borderRadius: 999, borderWidth: 1, borderColor: glassBorder, backgroundColor: glassBg, paddingLeft: 12, paddingRight: 16, paddingTop: 8, paddingBottom: 8 }}>
          <BrowseIcon name="back" size={14} color={t.tokens.ink_middle} />
          <Text style={{ fontSize: 13, fontWeight: "600", color: t.tokens.ink_near, numberOfLines: 1 }}>Back</Text>
        </View>

        <If when={showLoading()}>
          <View testID="collection-skeleton" style={{ gap: 16 }}>
            <View style={{ flexDirection: "row", gap: 24, alignItems: "flex-start" }}>
              <View style={{ width: artSize(), height: artSize(), borderRadius: 16, backgroundColor: glassBg }} />
              <View style={{ flex: 1, gap: 10, paddingTop: 8 }}>
                <SkeletonBar theme={t} width="40%" height={12} radius={6} /><SkeletonBar theme={t} width="70%" height={30} radius={8} />
                <SkeletonBar theme={t} width="40%" height={14} radius={6} /><SkeletonBar theme={t} width="24%" height={12} radius={6} />
              </View>
            </View>
            <BrowseSkeleton theme={t} allowAmbient={allow} rows={5} />
          </View>
        </If>

        <If when={blockingError()}>
          <BrowseState theme={t} allowAmbient={allow} kind="error" title="Couldn't refresh." message="Check your connection and try again." actionLabel="Retry" onAction={props.onRetry} testID="collection-error-state" />
        </If>
        <If when={showMissing()}>
          <BrowseState theme={t} allowAmbient={allow} kind="empty" title="Nothing here yet" message="Go back and choose a collection to open." actionLabel="Back" onAction={props.onBack} testID="collection-empty-state" />
        </If>
        <If when={inlineError()}>
          <RefreshBanner theme={t} allowAmbient={allow} onRetry={props.onRetry} testID="collection-refresh-error" />
        </If>

        <If when={hasDetail()}>
          <View testID="collection-detail" style={{ gap: compact() ? 14 : 16 }}>
            <View style={{ flexDirection: compact() ? "column" : "row", gap: compact() ? 14 : 20, alignItems: compact() ? "center" : "flex-start" }}>
              <If when={Boolean(detailCover(props.detail))} else={
                <View style={{ width: artSize(), height: artSize(), borderRadius: 16, borderWidth: 1, borderColor: glassBorder, backgroundColor: glassBg, alignItems: "center", justifyContent: "center" }}>
                  <PreetIcon name="library" size={expanded() ? 46 : 36} color={t.tokens.ink_distant} />
                </View>
              }>
                <Image src={detailCover(props.detail)} accessibilityLabel={detailTitle(props.detail)}
                  style={{ width: artSize(), height: artSize(), borderRadius: 16, borderWidth: 1, borderColor: glassBorder, objectFit: "cover", backgroundColor: glassSubtleBg }} />
              </If>

              <View style={{ flex: compact() ? undefined : 1, width: compact() ? "100%" : undefined, minWidth: 0, gap: compact() ? 6 : 4, paddingTop: compact() ? 0 : 4, alignItems: compact() ? "center" : "flex-start" }}>
                <Text style={{ fontSize: 11, fontWeight: "700", letterSpacing: 1.2, color: t.tokens.ink_distant, numberOfLines: 1, textAlign: compact() ? "center" : "left" }}>{inferCollectionEyebrow(props.detail)}</Text>
                <Text style={{ fontSize: expanded() ? 32 : compact() ? 22 : 24, lineHeight: expanded() ? 38 : compact() ? 28 : 30, fontWeight: "800", letterSpacing: -0.6, color: t.tokens.ink_active, numberOfLines: 2, textOverflow: "ellipsis", textAlign: compact() ? "center" : "left" }}>{detailTitle(props.detail)}</Text>
                <If when={Boolean(detailMetaLine(props.detail))}><Text style={{ fontSize: 13, color: t.tokens.ink_middle, fontVariant: ["tabular-nums"], numberOfLines: 1, textOverflow: "ellipsis", textAlign: compact() ? "center" : "left" }}>{detailMetaLine(props.detail)}</Text></If>
                <If when={Boolean(computeTotalDurationText(allTracks()))}><Text style={{ fontSize: 12, color: t.tokens.ink_distant, fontVariant: ["tabular-nums"], numberOfLines: 1, textAlign: compact() ? "center" : "left" }}>{computeTotalDurationText(allTracks())}</Text></If>
                <If when={Boolean(detailDescription(props.detail))}><Text style={{ fontSize: 13, color: t.tokens.ink_distant, numberOfLines: 2, textOverflow: "ellipsis", textAlign: compact() ? "center" : "left" }}>{detailDescription(props.detail)}</Text></If>

                <View testID="collection-actions" style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: compact() ? "center" : "flex-start", gap: 8, marginTop: 6, width: compact() ? "100%" : undefined }}>
                  <Pill theme={t} allowAmbient={allow} label="Play" icon="play" variant="primary" testID="collection-play-all" disabled={visibleTracks().length === 0} onPress={playAll} />
                  <Pill theme={t} allowAmbient={allow} label="Shuffle" icon="shuffle" testID="collection-shuffle" disabled={visibleTracks().length === 0} onPress={shufflePlay} />
                  <Pill theme={t} allowAmbient={allow} label={selectMode() ? "Done" : "Select"} icon="select" variant={selectMode() ? "active" : "secondary"} testID="collection-select-toggle" onPress={toggleSelectMode} />
                  <If when={typeof props.onStartRadio === "function"}>
                    <Pill theme={t} allowAmbient={allow} label="Radio" icon="radio" testID="collection-radio" onPress={startRadio} />
                  </If>
                  <If when={typeof props.onToggleSave === "function"}>
                    <Pill theme={t} allowAmbient={allow} label={props.isSaved ? "Remove from library" : "Save to library"} icon={props.isSaved ? "bookmark_filled" : "bookmark"} variant={props.isSaved ? "active" : "secondary"} testID="collection-save-toggle" onPress={toggleSave} />
                  </If>
                  <If when={typeof props.onDownload === "function"}>
                    <Pill theme={t} allowAmbient={allow} label="Download" icon="download" testID="collection-download" onPress={downloadDetail} />
                  </If>
                  <If when={typeof props.onExportPlaylist === "function"}><Pill theme={t} allowAmbient={allow} label="Export M3U8" icon="download" testID="collection-export-m3u8" onPress={() => props.onExportPlaylist?.("m3u8")} />
                    <Pill theme={t} allowAmbient={allow} label="Export JSON" icon="download" testID="collection-export-json" onPress={() => props.onExportPlaylist?.("json")} />
                  </If>
                </View>

                <If when={selectMode()}>
                  <View testID="collection-batch-bar" style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8, borderRadius: 12, borderWidth: 1, borderColor: glassBorder, backgroundColor: glassBg, paddingLeft: 12, paddingRight: 12, paddingTop: 10, paddingBottom: 10, marginTop: 4 }}>
                    <Text style={{ fontSize: 13, fontWeight: "700", color: t.tokens.ink_active, fontVariant: ["tabular-nums"], numberOfLines: 1 }}>{`${selected().length} selected`}</Text>
                    <Pill theme={t} allowAmbient={allow} label="Play selected" icon="play" testID="collection-batch-play" disabled={!hasSelection()} onPress={playSelected} />
                    <Pill theme={t} allowAmbient={allow} label="Add to queue" icon="queue" testID="collection-batch-queue" disabled={!hasSelection()} onPress={queueSelected} />
                    <Pill theme={t} allowAmbient={allow} label="Like selected" icon="heart" testID="collection-batch-like" disabled={!hasSelection()} onPress={likeSelected} />
                    <Pill theme={t} allowAmbient={allow} label="Select all" icon="check" testID="collection-batch-select-all" onPress={selectAll} />
                    <Pill theme={t} allowAmbient={allow} label="Clear" icon="close" testID="collection-batch-clear" onPress={clearSelected} />
                  </View>
                </If>

                <If when={hasTracks()}>
                  <View testID="collection-toolbar" style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: compact() ? "center" : "flex-start", gap: 8, marginTop: 2, width: compact() ? "100%" : undefined }}>
                    <Pill theme={t} allowAmbient={allow} label={SORT_LABELS[sortMode()] ?? "Sort"} icon="sort" testID="collection-sort" onPress={cycleSort} />
                    <InlineFilterInput theme={t} allowAmbient={allow} value={filterQuery()} placeholder="Find in this list" onChange={(value) => filterQuery.set(value)} onClear={() => filterQuery.set("")} testID="collection-filter" />
                  </View>
                </If>
              </View>
            </View>

            <View testID="collection-divider" style={{ height: 1, backgroundColor: glassBorder }} />
            <View testID="collection-tracklist" style={{ gap: 4 }}>
              <If when={hasTracks() && reorderBlocked()}><Text testID="collection-reorder-hint" style={{ fontSize: 12, color: t.tokens.ink_distant, paddingBottom: 4 }}>Clear sort and filter to reorder tracks.</Text></If>
              <If when={reorderAnnouncement().length > 0}><Text testID="collection-reorder-announcement" accessibilityLiveRegion="polite" style={{ fontSize: 12, color: t.tokens.ink_distant }}>{reorderAnnouncement()}</Text></If>
              <If when={hasTracks()} else={<EmptyHint theme={t} text="No tracks here." />}>
                <If when={visibleTracks().length > 0} else={
                  <View testID="collection-no-matches" style={{ alignItems: "flex-start", gap: 10, paddingTop: 8 }}>
                    <Text style={{ fontSize: 13, color: t.tokens.ink_distant }}>No matching tracks</Text>
                    <Pill theme={t} allowAmbient={allow} label="Clear filter" icon="close" testID="collection-clear-filter" onPress={() => filterQuery.set("")} />
                  </View>
                }>
                  <Each of={visibleTracks()} key={trackRowKey}>
                    {(track, index) => {
                      const isCurrentRow = () => Boolean(props.activeTrackId) && props.activeTrackId === track().videoId;
                      const clearBg = parseColorToRgba(t.tokens.foundation, 0);
                      return (
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 2, borderRadius: 12, paddingRight: 4, borderWidth: 1, borderColor: isCurrentRow() ? parseColorToRgba(t.tokens.accent_vivid, s.isDark ? 0.34 : 0.26) : clearBg, borderLeftWidth: 3, borderLeftColor: isCurrentRow() ? t.tokens.accent_vivid : clearBg, backgroundColor: isCurrentRow() ? s.rowCurrentBg : clearBg }}>
                        <If when={reorderActive()}>
                          <View testID={`track-row-reorder-handle-${track().videoId}`} accessibilityLabel={`Reorder ${trackTitle(track())}`}
                            onKeyDown={(e: { key?: string; altKey?: boolean; preventDefault?: () => void }) => { if (!e?.altKey) return; if (e.key === "ArrowUp") { e.preventDefault?.(); reorderTrack(index(), "up"); } else if (e.key === "ArrowDown") { e.preventDefault?.(); reorderTrack(index(), "down"); } }}
                            style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
                            <PreetIcon name="sliders" size={14} color={t.tokens.ink_distant} />
                          </View>
                          <ReorderButton theme={t} direction="up" testID={`track-row-move-up-${track().videoId}`} label={`Move ${trackTitle(track())} up`}
                            disabled={!canMoveTrack(index(), visibleTracks().length, "up")} onPress={() => reorderTrack(index(), "up")} />
                          <ReorderButton theme={t} direction="down" testID={`track-row-move-down-${track().videoId}`} label={`Move ${trackTitle(track())} down`}
                            disabled={!canMoveTrack(index(), visibleTracks().length, "down")} onPress={() => reorderTrack(index(), "down")} />
                        </If>
                        <If when={selectMode()}>
                          <RowAction theme={t} testID={`track-row-select-${track().videoId}`} icon={selectedSet().has(track().videoId) ? "check" : "select"}
                            iconColor={selectedSet().has(track().videoId) ? t.tokens.accent_vivid : t.tokens.ink_middle}
                            label={selectedSet().has(track().videoId) ? `Deselect ${trackTitle(track())}` : `Select ${trackTitle(track())}`}
                            selected={selectedSet().has(track().videoId)} onPress={() => toggleSelected(track())} />
                        </If>
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <TrackRow theme={t} allowAmbient={allow} track={track()} showAlbumColumn={expanded() && !podcast()} showIndex={index() + 1}
                            selected={selectedSet().has(track().videoId)} isCurrent={isCurrentRow()}
                            isLiked={likedSet().has(track().videoId)} onPlay={(picked) => playTrack(picked)} />
                        </View>
                        <RowAction theme={t} testID={`track-row-like-${track().videoId}`} icon={likedSet().has(track().videoId) ? "heart_filled" : "heart"}
                          iconColor={likedSet().has(track().videoId) ? t.tokens.accent_vivid : t.tokens.ink_middle}
                          label={likedSet().has(track().videoId) ? `Unlike ${trackTitle(track())}` : `Like ${trackTitle(track())}`}
                          selected={likedSet().has(track().videoId)} onPress={() => toggleLike(track())} />
                        <RowAction theme={t} testID={`track-row-queue-${track().videoId}`} icon="queue" label={`Add ${trackTitle(track())} to queue`} onPress={() => playNext(track())} />
                      </View>
                      );
                    }}
                  </Each>
                </If>
              </If>
            </View>
          </View>
        </If>
      </View>
    </Scroll>
  );
}
