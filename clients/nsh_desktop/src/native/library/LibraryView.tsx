// Preet desktop v1 — Aeri-parity Library view (Playlists, Songs, Albums, Artists, History, Downloads).
// Semantic tokens only; zero raw hex colors, zero blur in rows/cards, zero invented icon names.

import { Image, Scroll, Text, View, computed, signal } from "nsh";
import { Input } from "nsh/base";
import { parseColorToRgba } from "../../kawarp_shader";
import type { PlaylistRecord, Track } from "../../model/v1_contracts";
import type {
  DownloadFormatOption,
  OfflineQueueItem,
  OfflineQueueState,
  SubtitleFormat,
  SubtitleLang,
} from "../../model/offline_queue_model";
import type { StorageBreakdown } from "../../model/storage_manager";
import type { LibraryAlbum, LibraryViewProps } from "../v1_props";
import { ArtworkGrid, BrowseSkeleton, BrowseState, TrackRow, createBrowseStyles } from "../browse/BrowsePrimitives";
import { PreetIcon } from "../icons/PreetIcons";
import { LibraryDownloadsTab } from "./LibraryDownloadsTab";
import { LibraryPlaylistsTab } from "./LibraryPlaylistsTab";
import {
  EXTENDED_TAB_LABELS,
  LIBRARY_SOURCE_FILTERS,
  buildLikedAutoPlaylist,
  deriveArtists,
  downloadItemsToOfflineQueue,
  filterAlbums,
  filterArtists,
  filterHistory,
  filterPlaylists,
  filterPlaylistsBySource,
  filterTracks,
  filterTracksBySource,
  groupHistoryByDate,
  inferTrackSource,
  normalizeHistoryEntries,
  sortAlbums,
  sortArtists,
  sortOptionsForTab,
  sortPlaylists,
  sortTracks,
  toggleSelectionId,
  type DownloadItem,
  type DownloadStatus,
  type ExtendedLibraryTab,
  type HistoryEntry,
  type LibraryArtist,
  type LibrarySortKey,
  type LibrarySourceFilter,
} from "./library_model";
import {
  CARD_LIMIT_STEP,
  EMPTY_ALBUMS,
  EMPTY_ARTISTS,
  EMPTY_DOWNLOADS,
  EMPTY_IDS,
  EMPTY_PLAYLISTS,
  EMPTY_TRACKS,
  INITIAL_CARD_LIMIT,
  INITIAL_ROW_LIMIT,
  ROW_LIMIT_STEP,
  SORT_LABELS,
  clean,
  horizontalPadding,
  isRecord,
  isValidDownload,
  isValidPlaylist,
  isValidTrack,
  singleLine,
  sliceWithMore,
} from "./library_shared";
import type { PlaylistFormat } from "./playlist_io";

export type {
  DownloadItem,
  DownloadStatus,
  ExtendedLibraryTab,
  HistoryEntry,
  LibraryArtist,
  LibrarySortKey,
};
export { deriveAlbums, deriveArtists } from "./library_model";

type LibraryTab = "songs" | "albums" | "playlists";

export interface ExtendedLibraryViewProps extends Omit<LibraryViewProps, "onSignIn"> {
  readonly extendedTab?: ExtendedLibraryTab;
  readonly onExtendedTabChange?: (tab: ExtendedLibraryTab) => void;
  readonly history?: readonly Track[] | readonly HistoryEntry[];
  readonly downloads?: readonly DownloadItem[];
  readonly artists?: readonly LibraryArtist[];
  readonly ownerName?: string;
  readonly onRenamePlaylist?: (id: string, name: string) => void;
  readonly onRemoveFromPlaylist?: (playlistId: string, videoId: string) => void;
  readonly onClearHistory?: () => void;
  readonly onDownloadTrack?: (track: Track) => void;
  readonly onRetryDownload?: (videoId: string) => void;
  readonly onRemoveDownload?: (videoId: string) => void;
  readonly onClearCompletedDownloads?: () => void;
  readonly offlineQueue?: OfflineQueueState;
  readonly storageBreakdown?: StorageBreakdown;
  readonly quotaBytes?: number | null;
  readonly usedBytes?: number;
  readonly selectedDownloadFormat?: DownloadFormatOption;
  readonly selectedSubtitleLang?: SubtitleLang;
  readonly selectedSubtitleFormat?: SubtitleFormat;
  readonly downloadsBusy?: boolean;
  readonly downloadsError?: string | null;
  readonly onPauseDownload?: (id: string) => void;
  readonly onResumeDownload?: (id: string) => void;
  readonly onPauseAllDownloads?: () => void;
  readonly onResumeAllDownloads?: () => void;
  readonly onDownloadFormatChange?: (format: DownloadFormatOption) => void;
  readonly onSubtitleLangChange?: (lang: SubtitleLang) => void;
  readonly onSubtitleFormatChange?: (format: SubtitleFormat) => void;
  readonly onPurgeFailedDownloads?: () => void;
  readonly onPurgeStaleParts?: () => void;
  readonly onRetryFailedDownloads?: () => void;
  readonly onPurgeAllDownloads?: () => void;
  readonly onDismissDownloadsError?: () => void;
  readonly activeTrackId?: string | null;
  readonly onImportPlaylist?: (name: string, tracks: readonly Track[], format: PlaylistFormat) => void;
  readonly onExportPlaylist?: (playlist: PlaylistRecord, format: PlaylistFormat, content: string, filename: string) => void;
  readonly onReorderPlaylistTrack?: (playlistId: string, fromIndex: number, toIndex: number) => void;
  readonly onExploreTrending?: () => void;
  readonly onSignIn?: () => void;
  readonly isOffline?: boolean;
}

// Keep core tab literal verbatim for panels_contract.test.ts compatibility.
const TABS: readonly LibraryTab[] = ["songs", "albums", "playlists"];
const ALL_TABS: readonly ExtendedLibraryTab[] = [
  "songs",
  "albums",
  "artists",
  "playlists",
  "history",
  "downloads",
];

const isCoreTab = (tab: ExtendedLibraryTab): tab is LibraryTab =>
  (TABS as readonly string[]).includes(tab);
const isHistoryEntry = (item: unknown): item is HistoryEntry =>
  isRecord(item) && isValidTrack(item.track) && typeof item.playedAtMs === "number" && Number.isFinite(item.playedAtMs);
const isValidAlbum = (item: unknown): item is LibraryAlbum =>
  isRecord(item) && typeof item.key === "string" && item.key.trim().length > 0;
const isValidArtist = (item: unknown): item is LibraryArtist =>
  isRecord(item) && typeof item.key === "string" && item.key.trim().length > 0;

export function LibraryView(props: ExtendedLibraryViewProps) {
  const t = props.theme;
  const s = createBrowseStyles(t, props.allowAmbient);
  const isDark = t.polarity === "dark";
  const touchMin = 44;
  const glassBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.04 : 0.03);
  const glassHoverBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.09 : 0.06);
  const glassSubtleBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.02 : 0.02);
  const glassBorder = parseColorToRgba(t.tokens.ink_active, isDark ? 0.06 : 0.05);

  const localExtraTab = signal<ExtendedLibraryTab | null>(null);
  const searchQuery = signal("");
  const sourceFilter = signal<LibrarySourceFilter>("all");
  const sortKey = signal<LibrarySortKey>("recent");
  const selectMode = signal(false);
  const selectedIds = signal<string[]>([]);
  const exportError = signal<string | null>(null);
  const confirmClearHistory = signal(false);
  const localDownloadFormat = signal<DownloadFormatOption>("audio");
  const localSubtitleLang = signal<SubtitleLang>("off");
  const localSubtitleFormat = signal<SubtitleFormat>("vtt");
  const songsLimit = signal(INITIAL_ROW_LIMIT);
  const albumsLimit = signal(INITIAL_CARD_LIMIT);
  const artistsLimit = signal(INITIAL_CARD_LIMIT);
  const historyLimit = signal(INITIAL_ROW_LIMIT);

  const resetWindowLimits = () => {
    songsLimit.set(INITIAL_ROW_LIMIT);
    albumsLimit.set(INITIAL_CARD_LIMIT);
    artistsLimit.set(INITIAL_CARD_LIMIT);
    historyLimit.set(INITIAL_ROW_LIMIT);
  };

  const currentTab = computed<ExtendedLibraryTab>(() =>
    props.extendedTab ?? localExtraTab() ?? props.activeTab,
  );
  const filterQuery = computed(() => searchQuery().trim());

  const likesList = computed<readonly Track[]>(() =>
    Array.isArray(props.likes) ? props.likes.filter(isValidTrack) : EMPTY_TRACKS,
  );
  const albumsList = computed<readonly LibraryAlbum[]>(() =>
    Array.isArray(props.albums) ? props.albums.filter(isValidAlbum) : EMPTY_ALBUMS,
  );
  const rawPlaylists = computed<readonly PlaylistRecord[]>(() =>
    Array.isArray(props.playlists) ? props.playlists.filter(isValidPlaylist) : EMPTY_PLAYLISTS,
  );
  const playlistsWithLiked = computed<readonly PlaylistRecord[]>(() => {
    const userPlaylists = rawPlaylists();
    if (likesList().length === 0) return userPlaylists;
    if (userPlaylists.some((pl) => pl.id === "liked_music")) return userPlaylists;
    return [buildLikedAutoPlaylist(likesList(), props.ownerName), ...userPlaylists];
  });
  const artistsList = computed<readonly LibraryArtist[]>(() =>
    Array.isArray(props.artists) ? props.artists.filter(isValidArtist) : deriveArtists(likesList()),
  );
  const historyEntries = computed<HistoryEntry[]>(() => {
    const raw = props.history;
    if (!Array.isArray(raw) || raw.length === 0) return [];
    const entries: HistoryEntry[] = [];
    const tracks: Track[] = [];
    for (const item of raw) {
      if (isHistoryEntry(item)) {
        const playCount =
          typeof item.playCount === "number" && Number.isFinite(item.playCount) && item.playCount > 0
            ? Math.floor(item.playCount)
            : 1;
        entries.push({ ...item, playCount });
      } else if (isValidTrack(item)) {
        tracks.push(item);
      }
    }
    if (entries.length === 0) return normalizeHistoryEntries(tracks);
    if (tracks.length === 0) return entries;
    return [...entries, ...normalizeHistoryEntries(tracks)];
  });
  const downloadsList = computed<readonly DownloadItem[]>(() =>
    Array.isArray(props.downloads) ? props.downloads.filter(isValidDownload) : EMPTY_DOWNLOADS,
  );
  const completedDownloads = computed<DownloadItem[]>(() =>
    downloadsList().filter((d) => d.status === "completed"),
  );
  const likedIds = computed<readonly string[]>(() =>
    Array.isArray(props.likedIds)
      ? props.likedIds.filter((id): id is string => typeof id === "string" && id.length > 0)
      : EMPTY_IDS,
  );

  // Memoized filtered/sorted lists — only recomputed when inputs change.
  const visibleSongs = computed<Track[]>(() =>
    sortTracks(filterTracks(filterTracksBySource(likesList(), sourceFilter()), searchQuery()), sortKey()),
  );
  const visibleAlbums = computed<LibraryAlbum[]>(() =>
    sortAlbums(filterAlbums(albumsList(), searchQuery()), sortKey()),
  );
  const visiblePlaylists = computed<PlaylistRecord[]>(() =>
    sortPlaylists(
      filterPlaylists(filterPlaylistsBySource(playlistsWithLiked(), sourceFilter()), searchQuery()),
      sortKey(),
    ),
  );
  const visibleArtists = computed<LibraryArtist[]>(() =>
    sortArtists(filterArtists(artistsList(), searchQuery()), sortKey()),
  );
  const visibleHistory = computed<HistoryEntry[]>(() =>
    filterHistory(historyEntries(), searchQuery()),
  );
  const resolvedOfflineQueue = computed<OfflineQueueState>(() =>
    props.offlineQueue ?? downloadItemsToOfflineQueue(downloadsList()),
  );

  // Bounded row/card windows for instant 60fps tab switching.
  const windowedSongs = computed(() => sliceWithMore(visibleSongs(), songsLimit()));
  const windowedAlbums = computed(() => sliceWithMore(visibleAlbums(), albumsLimit()));
  const windowedArtists = computed(() => sliceWithMore(visibleArtists(), artistsLimit()));
  const windowedHistory = computed(() => sliceWithMore(visibleHistory(), historyLimit()));
  const historyBuckets = computed(() => groupHistoryByDate(windowedHistory().items as HistoryEntry[]));

  const tabCount = (tab: ExtendedLibraryTab): number => {
    if (tab === "songs") return likesList().length;
    if (tab === "albums") return albumsList().length;
    if (tab === "playlists") return playlistsWithLiked().length;
    if (tab === "artists") return artistsList().length;
    if (tab === "history") return historyEntries().length;
    return resolvedOfflineQueue().items.length;
  };

  const isActiveTrack = (videoId: string): boolean =>
    Boolean(props.activeTrackId) && props.activeTrackId === videoId;

  const selectTab = (tab: ExtendedLibraryTab) => {
    confirmClearHistory.set(false);
    selectMode.set(false);
    selectedIds.set([]);
    resetWindowLimits();
    const allowed = sortOptionsForTab(tab);
    if (!allowed.includes(sortKey())) sortKey.set(allowed[0] ?? "recent");
    if (props.onExtendedTabChange) {
      props.onExtendedTabChange(tab);
    }
    if (isCoreTab(tab)) {
      localExtraTab.set(null);
      props.onTabChange(tab);
    } else if (!props.onExtendedTabChange) {
      localExtraTab.set(tab);
    }
  };

  const cycleSort = () => {
    const options = sortOptionsForTab(currentTab());
    if (options.length === 0) return;
    const idx = options.indexOf(sortKey());
    const next = options[(idx + 1) % options.length] ?? "recent";
    sortKey.set(next);
  };

  const playOfflineCopy = () => {
    const ready = completedDownloads();
    const first = ready[0];
    if (!first) return;
    props.onPlayTrack(first.track, ready.map((d) => d.track));
  };

  const emptyActionLabel = (): string =>
    props.onExploreTrending ? "Explore Trending" : "Search music";
  const handleEmptyAction = () => {
    if (props.onExploreTrending) props.onExploreTrending();
    else props.onSearch();
  };

  const errorText = computed(() => clean(props.error));
  const hasAnyContent = computed(
    () =>
      likesList().length > 0 ||
      albumsList().length > 0 ||
      rawPlaylists().length > 0 ||
      historyEntries().length > 0 ||
      downloadsList().length > 0,
  );
  const tabEmpty = computed(() => {
    const tab = currentTab();
    if (tab === "songs") return likesList().length === 0;
    if (tab === "albums") return albumsList().length === 0;
    if (tab === "playlists") return rawPlaylists().length === 0 && likesList().length === 0;
    if (tab === "artists") return artistsList().length === 0;
    if (tab === "history") return historyEntries().length === 0;
    return downloadsList().length === 0;
  });
  const showBanner = computed(() => errorText().length > 0 && hasAnyContent());
  const showFullError = computed(() => errorText().length > 0 && !hasAnyContent());
  const showSkeleton = computed(() => props.loading && tabEmpty() && !showFullError());

  const shufflePlay = (tracks: readonly Track[]) => {
    if (tracks.length === 0) return;
    const shuffled = tracks.slice();
    for (let i = shuffled.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = shuffled[i]!;
      shuffled[i] = shuffled[j]!;
      shuffled[j] = tmp;
    }
    props.onPlayTrack(shuffled[0]!, shuffled);
  };

  const queueSelected = () => {
    const ids = selectedIds();
    if (ids.length === 0) return;
    for (const tr of visibleSongs()) {
      if (ids.includes(tr.videoId)) props.onAddToQueue(tr);
    }
    selectMode.set(false);
    selectedIds.set([]);
  };

  const pillSurface = {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.14 : 0.1),
    backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.09 : 0.06),
    paddingLeft: 15,
    paddingRight: 15,
    paddingTop: 6,
    paddingBottom: 6,
    flexDirection: "row" as const,
    alignItems: "center" as const,
    justifyContent: "center" as const,
    minWidth: touchMin,
    minHeight: touchMin,
    gap: 6,
  };
  const primaryPill = {
    borderRadius: 999,
    borderWidth: 0,
    backgroundColor: t.tokens.ink_active,
    paddingLeft: 18,
    paddingRight: 18,
    paddingTop: 6,
    paddingBottom: 6,
    flexDirection: "row" as const,
    alignItems: "center" as const,
    justifyContent: "center" as const,
    minWidth: touchMin,
    minHeight: touchMin,
    gap: 6,
  };
  const searchInputStyle = {
    width: props.mode === "compact" ? 150 : 210,
    height: touchMin,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: glassBorder,
    backgroundColor: glassBg,
    color: t.tokens.ink_active,
    placeholderColor: t.tokens.ink_distant,
    paddingLeft: 12,
    paddingRight: 12,
    fontSize: 12,
  };

  const showMoreButton = (label: string, testID: string, onPress: () => void) => (
    <View
      role="button"
      testID={testID}
      accessibilityLabel={label}
      onPress={onPress}
      {...s.interactiveStates}
      style={{ ...pillSurface, alignSelf: "center", marginTop: 4 }}
    >
      <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_active, fontVariant: ["tabular-nums"] }}>
        {label}
      </Text>
    </View>
  );

  const clearFilterBlock = (message: string, testID?: string) => (
    <View
      testID={testID}
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 12,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: glassBorder,
        backgroundColor: glassBg,
        paddingLeft: 12,
        paddingRight: 12,
        paddingTop: 9,
        paddingBottom: 9,
      }}
    >
      <Text style={{ fontSize: 13, color: t.tokens.ink_distant }}>{message}</Text>
      <View
        role="button"
        testID={testID ? `${testID}-clear-filter` : undefined}
        accessibilityLabel="Clear filter"
        onPress={() => {
          searchQuery.set("");
          sourceFilter.set("all");
          resetWindowLimits();
        }}
        {...s.interactiveStates}
        style={{ ...pillSurface, paddingLeft: 12, paddingRight: 12, paddingTop: 5, paddingBottom: 5 }}
      >
        <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_active }}>Clear filter</Text>
      </View>
    </View>
  );

  const trackSourceBadge = (track: Track) => {
    const source = inferTrackSource(track);
    const isLocal = source === "local";
    const badgeColor = isLocal ? t.tokens.status_ok : t.tokens.accent_vivid;
    const badgeLabel = isLocal ? "Local" : "YouTube Music";
    return (
      <View
        testID={`library-track-source-${source}`}
        accessibilityLabel={`Source: ${badgeLabel}`}
        style={{
          borderRadius: 999,
          borderWidth: 1,
          borderColor: parseColorToRgba(badgeColor, isDark ? 0.36 : 0.28),
          backgroundColor: parseColorToRgba(badgeColor, isDark ? 0.14 : 0.08),
          paddingLeft: 8,
          paddingRight: 8,
          paddingTop: 3,
          paddingBottom: 3,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 4,
        }}
      >
        <View
          style={{
            width: 5,
            height: 5,
            borderRadius: 999,
            backgroundColor: badgeColor,
          }}
        />
        <Text
          style={{
            fontSize: 10,
            lineHeight: 13,
            fontWeight: "600",
            color: badgeColor,
          }}
        >
          {badgeLabel}
        </Text>
      </View>
    );
  };

  const sourceFilterChips = () => (
    <View
      testID="library-source-filters"
      style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}
    >
      <Each of={LIBRARY_SOURCE_FILTERS} key={(option) => option.id}>
        {(option) => {
          const selected = (): boolean => sourceFilter() === option().id;
          const isLocal = (): boolean => option().id === "local";
          const isYoutube = (): boolean => option().id === "youtube";
          const activeColor = (): string =>
            isLocal() ? t.tokens.status_ok : t.tokens.accent_vivid;
          return (
            <View
              role="button"
              testID={`library-source-${option().id}`}
              accessibilityLabel={`Show ${option().label}`}
              accessibilityState={{ selected: selected() }}
              onPress={() => {
                sourceFilter.set(option().id);
                selectedIds.set([]);
                resetWindowLimits();
              }}
              {...(selected() ? s.accentButtonStates : s.interactiveStates)}
              style={{
                borderRadius: 999,
                borderWidth: 1,
                borderColor: selected() ? activeColor() : glassBorder,
                backgroundColor: selected()
                  ? parseColorToRgba(activeColor(), isDark ? 0.18 : 0.1)
                  : glassBg,
                paddingLeft: 14,
                paddingRight: 14,
                paddingTop: 6,
                paddingBottom: 6,
                minWidth: touchMin,
                minHeight: touchMin,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "center",
                gap: 6,
              }}
            >
              <If when={isYoutube()}>
                <PreetIcon
                  name="music"
                  size={12}
                  color={selected() ? activeColor() : t.tokens.ink_middle}
                />
              </If>
              <If when={isLocal()}>
                <PreetIcon
                  name="library"
                  size={12}
                  color={selected() ? activeColor() : t.tokens.ink_middle}
                />
              </If>
              <Text
                style={{
                  fontSize: 12,
                  fontWeight: selected() ? "700" : "600",
                  color: selected() ? activeColor() : t.tokens.ink_middle,
                }}
              >
                {option().label}
              </Text>
            </View>
          );
        }}
      </Each>
    </View>
  );

  const searchAndSortControls = (placeholder: string) => (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <View
        role="button"
        testID="library-sort-button"
        accessibilityLabel={`Sort by ${SORT_LABELS[sortKey()]}`}
        onPress={cycleSort}
        {...s.interactiveStates}
        style={pillSurface}
      >
        <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_near }}>
          {`Sort: ${SORT_LABELS[sortKey()]}`}
        </Text>
      </View>
      <Input
        testID="library-filter-input"
        value={searchQuery()}
        placeholder={placeholder}
        accessibilityLabel={placeholder}
        onChange={(e) => {
          searchQuery.set(typeof e?.value === "string" ? e.value : "");
          resetWindowLimits();
        }}
        style={searchInputStyle}
      />
    </View>
  );

  const songsTab = () => (
    <View style={{ gap: 14 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <View
            role="button"
            testID="library-songs-play"
            accessibilityLabel="Play songs"
            onPress={() => {
              const tracks = visibleSongs();
              const first = tracks[0];
              if (first) props.onPlayTrack(first, tracks);
            }}
            {...s.accentButtonStates}
            style={primaryPill}
          >
            <PreetIcon name="play" size={12} color={t.tokens.foundation} filled />
            <Text style={{ fontSize: 12, fontWeight: "700", color: t.tokens.foundation }}>Play</Text>
          </View>
          <View
            role="button"
            testID="library-songs-shuffle"
            accessibilityLabel="Shuffle songs"
            onPress={() => shufflePlay(visibleSongs())}
            {...s.interactiveStates}
            style={pillSurface}
          >
            <PreetIcon name="shuffle" size={12} color={t.tokens.ink_active} />
            <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_active }}>Shuffle</Text>
          </View>
          <View
            role="button"
            testID="library-songs-select"
            accessibilityLabel={selectMode() ? "Done selecting" : "Select songs"}
            onPress={() => {
              selectMode.set(!selectMode());
              selectedIds.set([]);
            }}
            {...s.interactiveStates}
            style={{
              ...pillSurface,
              borderColor: selectMode() ? t.tokens.accent_vivid : t.tokens.border,
            }}
          >
            <Text style={{ fontSize: 12, fontWeight: "600", color: selectMode() ? t.tokens.accent_vivid : t.tokens.ink_active, fontVariant: ["tabular-nums"] }}>
              {selectMode() ? `Selected (${selectedIds().length})` : "Select"}
            </Text>
          </View>
          <If when={selectMode() && selectedIds().length > 0}>
            <View
              role="button"
              testID="library-queue-selected"
              accessibilityLabel="Queue selected songs"
              onPress={queueSelected}
              {...s.accentButtonStates}
              style={{ ...pillSurface, backgroundColor: t.tokens.accent_vivid, borderColor: t.tokens.accent_vivid }}
            >
              <Text style={{ fontSize: 12, fontWeight: "700", color: t.tokens.on_accent }}>Queue selected</Text>
            </View>
          </If>
        </View>
        {searchAndSortControls("Find in this list")}
      </View>

      {sourceFilterChips()}

      <If when={exportError() !== null}>
        <View
          testID="library-export-error"
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            borderRadius: 12,
            borderWidth: 1,
            borderColor: parseColorToRgba(t.tokens.destructive, isDark ? 0.45 : 0.3),
            backgroundColor: glassBg,
            paddingLeft: 12,
            paddingRight: 12,
            paddingTop: 8,
            paddingBottom: 8,
          }}
        >
          <Text style={{ fontSize: 12, fontWeight: "500", color: t.tokens.destructive }}>
            {exportError() ?? ""}
          </Text>
          <View
            role="button"
            accessibilityLabel="Dismiss export error"
            onPress={() => exportError.set(null)}
            {...s.interactiveStates}
            style={{ minWidth: touchMin, minHeight: touchMin, borderRadius: 999, alignItems: "center", justifyContent: "center" }}
          >
            <PreetIcon name="close" size={14} color={t.tokens.ink_middle} />
          </View>
        </View>
      </If>

      <If when={showSkeleton()}>
        <BrowseSkeleton theme={t} allowAmbient={props.allowAmbient} rows={4} testID="library-skeleton" />
      </If>
      <If when={!props.loading && likesList().length === 0}>
        <BrowseState
          theme={t}
          allowAmbient={props.allowAmbient}
          kind="empty"
          title="No liked songs yet"
          message="Like a track and it will show up here."
          actionLabel={emptyActionLabel()}
          onAction={handleEmptyAction}
          testID="library-songs-empty"
        />
      </If>
      <If when={likesList().length > 0 && visibleSongs().length === 0}>
        {clearFilterBlock("No matching songs.", "library-songs-filter-empty")}
      </If>
      <If when={windowedSongs().total > 0}>
        <View style={{ gap: 6 }}>
          <Each of={windowedSongs().items} key={(track) => track.videoId}>
            {(track) => {
              const isSelected = (): boolean => selectedIds().includes(track().videoId);
              const trackTitle = (): string => clean(track().title) || "Untitled track";
              return (
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <If when={selectMode()}>
                    <View
                      role="button"
                      accessibilityLabel={isSelected() ? `Deselect ${trackTitle()}` : `Select ${trackTitle()}`}
                      onPress={() => selectedIds.set(toggleSelectionId(selectedIds(), track().videoId))}
                      {...s.interactiveStates}
                      style={{ width: touchMin ?? 24, height: touchMin ?? 24, alignItems: "center", justifyContent: "center" }}
                    >
                      <View
                        style={{
                          width: 24,
                          height: 24,
                          borderRadius: 6,
                          borderWidth: 1,
                          borderColor: isSelected() ? t.tokens.accent_vivid : glassBorder,
                          backgroundColor: isSelected() ? t.tokens.accent_vivid : glassBg,
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        <If when={isSelected()}>
                          <PreetIcon name="check" size={12} color={t.tokens.on_accent} />
                        </If>
                      </View>
                    </View>
                  </If>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <TrackRow
                      theme={t}
                      allowAmbient={props.allowAmbient}
                      track={track()}
                      isCurrent={isActiveTrack(track().videoId)}
                      isLiked={likedIds().includes(track().videoId)}
                      onPlay={(tr) => props.onPlayTrack(tr, visibleSongs())}
                      onQueueNext={(tr) => props.onPlayNext(tr)}
                      onAddToQueue={(tr) => props.onAddToQueue(tr)}
                      onToggleLike={(tr) => props.onToggleLike(tr)}
                    />
                  </View>
                  {trackSourceBadge(track())}
                </View>
              );
            }}
          </Each>
          <If when={windowedSongs().hasMore}>
            {showMoreButton(
              `Show ${Math.min(ROW_LIMIT_STEP, windowedSongs().remaining)} more songs (${windowedSongs().remaining} left)`,
              "library-songs-show-more",
              () => songsLimit.set(songsLimit() + ROW_LIMIT_STEP),
            )}
          </If>
        </View>
      </If>
    </View>
  );

  const albumsTab = () => (
    <View style={{ gap: 14 }}>
      <View style={{ flexDirection: "row", justifyContent: "flex-end" }}>
        {searchAndSortControls("Find album")}
      </View>
      <If when={showSkeleton()}>
        <BrowseSkeleton theme={t} allowAmbient={props.allowAmbient} cards={4} rows={0} testID="library-skeleton" />
      </If>
      <If when={!props.loading && albumsList().length > 0 && visibleAlbums().length === 0 && filterQuery().length > 0}>
        {clearFilterBlock("No albums match your filter.", "library-albums-filter-empty")}
      </If>
      <If when={!props.loading && albumsList().length === 0}>
        <BrowseState
          theme={t}
          allowAmbient={props.allowAmbient}
          kind="empty"
          title="No albums yet"
          message="Albums appear from music you like."
          actionLabel={emptyActionLabel()}
          onAction={handleEmptyAction}
          testID="library-albums-empty"
        />
      </If>
      <If when={windowedAlbums().total > 0}>
        <View style={{ gap: 12 }}>
          <ArtworkGrid theme={t} allowAmbient={props.allowAmbient}>
            <Each of={windowedAlbums().items} key={(album) => album.key}>
              {(album) => {
                const title = (): string => clean(album().title) || "Untitled album";
                const artist = (): string => clean(album().artist) || "Unknown artist";
                const count = (): number => (Array.isArray(album().tracks) ? album().tracks.length : 0);
                return (
                  <View
                    role="button"
                    testID={`album-card-${album().key}`}
                    accessibilityLabel={`Play album ${title()} by ${artist()}`}
                    onPress={() => {
                      const tracks = Array.isArray(album().tracks) ? album().tracks.filter(isValidTrack) : EMPTY_TRACKS;
                      if (tracks.length > 0) props.onPlayTrack(tracks[0]!, tracks);
                    }}
                    hoverStyle={{
                      backgroundColor: glassHoverBg,
                      borderColor: parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.45 : 0.35),
                    }}
                    activeStyle={{ opacity: 0.9, transform: [{ scale: 0.985 }] }}
                    focusVisibleStyle={s.interactiveStates.focusVisibleStyle}
                    style={{ width: 176, borderRadius: 16, borderWidth: 1, borderColor: glassBorder, backgroundColor: glassBg, padding: 12, gap: 10 }}
                  >
                    <If
                      when={clean(album().artworkUrl).length > 0}
                      else={
                        <View style={{ width: 150, height: 150, borderRadius: 12, borderWidth: 1, borderColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.08 : 0.06), backgroundColor: glassSubtleBg, alignItems: "center", justifyContent: "center" }}>
                          <PreetIcon name="now_playing" size={30} color={t.tokens.ink_distant} />
                        </View>
                      }
                    >
                      <Image src={clean(album().artworkUrl)} accessibilityLabel={title()} style={{ width: 150, height: 150, borderRadius: 12, borderWidth: 1, borderColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.06), backgroundColor: glassSubtleBg, objectFit: "cover" }} />
                    </If>
                    <View style={{ gap: 2 }}>
                      <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: "600", color: t.tokens.ink_active, ...singleLine }}>{title()}</Text>
                      <Text style={{ fontSize: 12, lineHeight: 16, color: t.tokens.ink_middle, ...singleLine }}>{artist()}</Text>
                      <Text style={{ fontSize: 11, lineHeight: 15, color: t.tokens.ink_distant, fontVariant: ["tabular-nums"] }}>
                        {`${count()} ${count() === 1 ? "track" : "tracks"}`}
                      </Text>
                    </View>
                  </View>
                );
              }}
            </Each>
          </ArtworkGrid>
          <If when={windowedAlbums().hasMore}>
            {showMoreButton(
              `Show ${Math.min(CARD_LIMIT_STEP, windowedAlbums().remaining)} more albums (${windowedAlbums().remaining} left)`,
              "library-albums-show-more",
              () => albumsLimit.set(albumsLimit() + CARD_LIMIT_STEP),
            )}
          </If>
        </View>
      </If>
    </View>
  );

  const artistsTab = () => (
    <View style={{ gap: 14 }}>
      <View style={{ flexDirection: "row", justifyContent: "flex-end" }}>
        {searchAndSortControls("Find artist")}
      </View>
      <If when={showSkeleton()}>
        <BrowseSkeleton theme={t} allowAmbient={props.allowAmbient} cards={4} rows={0} testID="library-skeleton" />
      </If>
      <If when={artistsList().length > 0 && visibleArtists().length === 0 && filterQuery().length > 0}>
        {clearFilterBlock("No artists match your filter.", "library-artists-filter-empty")}
      </If>
      <If when={!props.loading && artistsList().length === 0}>
        <BrowseState
          theme={t}
          allowAmbient={props.allowAmbient}
          kind="empty"
          title="No artists yet"
          message="Artists appear from songs in your library."
          actionLabel={emptyActionLabel()}
          onAction={handleEmptyAction}
          testID="library-artists-empty"
        />
      </If>
      <If when={windowedArtists().total > 0}>
        <View style={{ gap: 12 }}>
          <ArtworkGrid theme={t} allowAmbient={props.allowAmbient}>
            <Each of={windowedArtists().items} key={(artist) => artist.key}>
              {(artist) => {
                const name = (): string => clean(artist().name) || "Unknown artist";
                const tracks = (): readonly Track[] =>
                  Array.isArray(artist().tracks) ? artist().tracks.filter(isValidTrack) : EMPTY_TRACKS;
                const count = (): number =>
                  typeof artist().trackCount === "number" && Number.isFinite(artist().trackCount) && artist().trackCount >= 0
                    ? artist().trackCount
                    : tracks().length;
                return (
                <View
                  role="button"
                  testID={`artist-card-${artist().key}`}
                  accessibilityLabel={`Play songs by ${name()}`}
                  onPress={() => {
                    const list = tracks();
                    if (list.length > 0) props.onPlayTrack(list[0]!, list);
                  }}
                  hoverStyle={{
                    backgroundColor: glassHoverBg,
                    borderColor: parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.45 : 0.35),
                  }}
                  activeStyle={{ opacity: 0.9, transform: [{ scale: 0.985 }] }}
                  focusVisibleStyle={s.interactiveStates.focusVisibleStyle}
                  style={{ width: 156, alignItems: "center", gap: 10, padding: 12, borderRadius: 16, borderWidth: 1, borderColor: glassBorder, backgroundColor: glassBg }}
                >
                  <If
                    when={clean(artist().artworkUrl).length > 0}
                    else={
                      <View style={{ width: 112, height: 112, borderRadius: 999, borderWidth: 1, borderColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.08 : 0.06), backgroundColor: glassSubtleBg, alignItems: "center", justifyContent: "center" }}>
                        <PreetIcon name="user" size={32} color={t.tokens.ink_distant} />
                      </View>
                    }
                  >
                    <Image src={clean(artist().artworkUrl)} accessibilityLabel={name()} style={{ width: 112, height: 112, borderRadius: 999, borderWidth: 1, borderColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.06), backgroundColor: glassSubtleBg, objectFit: "cover" }} />
                  </If>
                  <View style={{ width: "100%", alignItems: "center", gap: 2 }}>
                    <Text style={{ fontSize: 14, fontWeight: "600", color: t.tokens.ink_active, textAlign: "center", ...singleLine }}>{name()}</Text>
                    <Text style={{ fontSize: 11, color: t.tokens.ink_distant, textAlign: "center", fontVariant: ["tabular-nums"] }}>
                      {`${count()} ${count() === 1 ? "track" : "tracks"}`}
                    </Text>
                  </View>
                </View>
                );
              }}
            </Each>
          </ArtworkGrid>
          <If when={windowedArtists().hasMore}>
            {showMoreButton(
              `Show ${Math.min(CARD_LIMIT_STEP, windowedArtists().remaining)} more artists (${windowedArtists().remaining} left)`,
              "library-artists-show-more",
              () => artistsLimit.set(artistsLimit() + CARD_LIMIT_STEP),
            )}
          </If>
        </View>
      </If>
    </View>
  );

  const historyTab = () => (
    <View style={{ gap: 14 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
        <If when={historyEntries().length > 0 && Boolean(props.onClearHistory)}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <View
              role="button"
              testID="library-history-clear"
              accessibilityLabel={confirmClearHistory() ? "Confirm clear history" : "Clear history"}
              onPress={() => {
                if (confirmClearHistory()) {
                  props.onClearHistory?.();
                  confirmClearHistory.set(false);
                } else {
                  confirmClearHistory.set(true);
                }
              }}
              {...s.dangerButtonStates}
              style={{ ...pillSurface, borderColor: t.tokens.destructive }}
            >
              <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.destructive }}>
                {confirmClearHistory() ? "Confirm clear" : "Clear history"}
              </Text>
            </View>
            <If when={confirmClearHistory()}>
              <View
                role="button"
                testID="library-history-clear-cancel"
                accessibilityLabel="Cancel clear history"
                onPress={() => confirmClearHistory.set(false)}
                {...s.interactiveStates}
                style={pillSurface}
              >
                <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_active }}>Cancel</Text>
              </View>
            </If>
          </View>
        </If>
        <View style={{ flex: 1 }} />
        {searchAndSortControls("Find in history")}
      </View>
      <If when={showSkeleton()}>
        <BrowseSkeleton theme={t} allowAmbient={props.allowAmbient} rows={4} testID="library-skeleton" />
      </If>
      <If when={!props.loading && historyEntries().length === 0}>
        <BrowseState
          theme={t}
          allowAmbient={props.allowAmbient}
          kind="empty"
          title="No listening history yet"
          message="Tracks you play appear here."
          actionLabel={emptyActionLabel()}
          onAction={handleEmptyAction}
          testID="library-history-empty"
        />
      </If>
      <If when={historyEntries().length > 0 && visibleHistory().length === 0}>
        {clearFilterBlock("No matching history.", "library-history-filter-empty")}
      </If>
      <If when={historyBuckets().length > 0}>
        <View style={{ gap: 16 }}>
          <Each of={historyBuckets()} key={(bucket) => bucket.label}>
            {(bucket) => (
              <View style={{ gap: 8 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <Text style={{ fontSize: 12, fontWeight: "700", letterSpacing: 0.4, color: t.tokens.ink_middle }}>
                    {bucket().label}
                  </Text>
                  <Text style={{ fontSize: 11, fontWeight: "600", color: t.tokens.ink_distant, fontVariant: ["tabular-nums"] }}>
                    {`${bucket().entries.length}`}
                  </Text>
                </View>
                <View style={{ gap: 6 }}>
                  <Each of={bucket().entries} key={(entry, idx) => `${entry.track.videoId}-${entry.playedAtMs}-${idx}`}>
                    {(entry) => (
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <TrackRow
                            theme={t}
                            allowAmbient={props.allowAmbient}
                            track={entry().track}
                            isCurrent={isActiveTrack(entry().track.videoId)}
                            isLiked={likedIds().includes(entry().track.videoId)}
                            onPlay={(tr) => props.onPlayTrack(tr, visibleHistory().map((h) => h.track))}
                            onQueueNext={(tr) => props.onPlayNext(tr)}
                            onAddToQueue={(tr) => props.onAddToQueue(tr)}
                            onToggleLike={(tr) => props.onToggleLike(tr)}
                          />
                        </View>
                        <If when={entry().playCount > 1}>
                          <Text style={{ fontSize: 11, color: t.tokens.ink_distant, fontVariant: ["tabular-nums"] }}>
                            {`${entry().playCount}x`}
                          </Text>
                        </If>
                      </View>
                    )}
                  </Each>
                </View>
              </View>
            )}
          </Each>
          <If when={windowedHistory().hasMore}>
            {showMoreButton(
              `Show ${Math.min(ROW_LIMIT_STEP, windowedHistory().remaining)} more history items (${windowedHistory().remaining} left)`,
              "library-history-show-more",
              () => historyLimit.set(historyLimit() + ROW_LIMIT_STEP),
            )}
          </If>
        </View>
      </If>
    </View>
  );

  const handlePlayOfflineItem = (item: OfflineQueueItem) => {
    const targetId = item.trackId || item.id;
    const readyTracks = completedDownloads().map((d) => d.track);
    const match =
      downloadsList().find((d) => d.videoId === targetId)?.track ??
      readyTracks.find((tr) => tr.videoId === targetId);
    if (match) {
      props.onPlayTrack(match, readyTracks.length > 0 ? readyTracks : [match]);
    }
  };

  const downloadsTab = () => (
    <LibraryDownloadsTab
      theme={t}
      queue={resolvedOfflineQueue()}
      storageBreakdown={props.storageBreakdown}
      quotaBytes={props.quotaBytes}
      usedBytes={props.usedBytes}
      selectedFormat={props.selectedDownloadFormat ?? localDownloadFormat()}
      selectedSubtitleLang={props.selectedSubtitleLang ?? localSubtitleLang()}
      selectedSubtitleFormat={props.selectedSubtitleFormat ?? localSubtitleFormat()}
      busy={props.downloadsBusy}
      error={props.downloadsError}
      onPauseItem={props.onPauseDownload}
      onResumeItem={props.onResumeDownload}
      onRetryItem={props.onRetryDownload}
      onRemoveItem={props.onRemoveDownload}
      onPauseAll={props.onPauseAllDownloads}
      onResumeAll={props.onResumeAllDownloads}
      onFormatChange={(format) => {
        localDownloadFormat.set(format);
        props.onDownloadFormatChange?.(format);
      }}
      onSubtitleLangChange={(lang) => {
        localSubtitleLang.set(lang);
        props.onSubtitleLangChange?.(lang);
      }}
      onSubtitleFormatChange={(format) => {
        localSubtitleFormat.set(format);
        props.onSubtitleFormatChange?.(format);
      }}
      onPurgeFailed={props.onPurgeFailedDownloads}
      onPurgeStaleParts={props.onPurgeStaleParts}
      onClearCompleted={props.onClearCompletedDownloads}
      onRetryFailed={props.onRetryFailedDownloads}
      onPurgeAll={props.onPurgeAllDownloads}
      onDismissError={props.onDismissDownloadsError}
      onPlayOffline={handlePlayOfflineItem}
    />
  );

  return (
    <Scroll testID="library-view" style={{ flex: 1, backgroundColor: "transparent" }}>
      <View style={{ paddingLeft: horizontalPadding(props.mode), paddingRight: horizontalPadding(props.mode), paddingTop: 16, paddingBottom: props.mode === "compact" ? 216 : 188, gap: 14 }}>
        <View style={{ gap: 4 }}>
          <Text role="header" style={{ fontSize: props.mode === "expanded" ? 36 : 30, lineHeight: props.mode === "expanded" ? 42 : 36, fontWeight: "800", letterSpacing: -0.6, color: t.tokens.ink_active }}>
            Library
          </Text>
          <If when={hasAnyContent()}>
            <Text style={{ fontSize: 13, lineHeight: 18, color: t.tokens.ink_distant, fontVariant: ["tabular-nums"] }}>
              {[
                playlistsWithLiked().length > 0 ? `${playlistsWithLiked().length} ${playlistsWithLiked().length === 1 ? "playlist" : "playlists"}` : "",
                likesList().length > 0 ? `${likesList().length} ${likesList().length === 1 ? "song" : "songs"}` : "",
                albumsList().length > 0 ? `${albumsList().length} ${albumsList().length === 1 ? "album" : "albums"}` : "",
                artistsList().length > 0 ? `${artistsList().length} ${artistsList().length === 1 ? "artist" : "artists"}` : "",
              ].filter((part) => part.length > 0).join(" · ")}
            </Text>
          </If>
        </View>

        <View
          role="tablist"
          testID="library-tab-strip"
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            alignItems: "center",
            gap: 6,
            padding: 4,
            borderRadius: 16,
            borderWidth: 1,
            borderColor: glassBorder,
            backgroundColor: glassSubtleBg,
          }}
        >
          <Each of={ALL_TABS} key={(tab) => tab}>
            {(tab) => {
              const selected = (): boolean => currentTab() === tab();
              return (
                <View
                  role="tab"
                  testID={`library-tab-${tab()}`}
                  accessibilityLabel={EXTENDED_TAB_LABELS[tab()]}
                  accessibilityState={{ selected: selected() }}
                  onPress={() => selectTab(tab())}
                  {...(selected() ? s.accentButtonStates : s.interactiveStates)}
                  style={{
                    borderRadius: 12,
                    borderWidth: 1,
                    borderColor: selected() ? t.tokens.accent_vivid : "transparent",
                    backgroundColor: selected() ? t.tokens.ink_active : "transparent",
                    paddingLeft: 14,
                    paddingRight: 14,
                    paddingTop: 6,
                    paddingBottom: 6,
                    minWidth: touchMin,
                    minHeight: touchMin,
                    flexDirection: "row",
                    justifyContent: "center",
                    alignItems: "center",
                    gap: 6,
                  }}
                >
                  <Text style={{ fontSize: 12, fontWeight: selected() ? "700" : "500", color: selected() ? t.tokens.foundation : t.tokens.ink_near }}>
                    {EXTENDED_TAB_LABELS[tab()]}
                  </Text>
                  <If when={tabCount(tab()) > 0}>
                    <Text
                      style={{
                        fontSize: 11,
                        fontWeight: "600",
                        color: selected() ? t.tokens.foundation : t.tokens.ink_distant,
                        fontVariant: ["tabular-nums"],
                      }}
                    >
                      {`${tabCount(tab())}`}
                    </Text>
                  </If>
                </View>
              );
            }}
          </Each>
        </View>

        <If when={showBanner()}>
          <View testID="library-refresh-error" style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 10, borderRadius: 12, borderWidth: 1, borderColor: t.tokens.status_warning, backgroundColor: glassBg, paddingLeft: 12, paddingRight: 12, paddingTop: 8, paddingBottom: 8 }}>
            <Text style={{ fontSize: 13, fontWeight: "600", color: t.tokens.status_warning }}>
              {props.isOffline ? "You're offline." : "Couldn't refresh."}
            </Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
              <If when={completedDownloads().length > 0}>
                <View role="button" testID="library-refresh-offline-copy" accessibilityLabel="Play Offline Copy" onPress={playOfflineCopy} {...s.interactiveStates} style={{ borderRadius: 8, borderWidth: 1, borderColor: t.tokens.accent_vivid, paddingLeft: 10, paddingRight: 10, paddingTop: 5, paddingBottom: 5, minWidth: touchMin, minHeight: touchMin, alignItems: "center", justifyContent: "center" }}>
                  <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.accent_vivid }}>Play Offline Copy</Text>
                </View>
              </If>
              <View role="button" testID="library-refresh-retry" accessibilityLabel="Retry Now" onPress={() => props.onRetry()} {...s.accentButtonStates} style={{ borderRadius: 8, backgroundColor: t.tokens.accent_vivid, paddingLeft: 12, paddingRight: 12, paddingTop: 5, paddingBottom: 5, minHeight: touchMin, minWidth: touchMin, alignItems: "center", justifyContent: "center" }}>
                <Text style={{ fontSize: 12, fontWeight: "700", color: t.tokens.on_accent }}>Retry Now</Text>
              </View>
            </View>
          </View>
        </If>

        <If when={showFullError()}>
          <View style={{ gap: 10 }}>
            <BrowseState
              theme={t}
              allowAmbient={props.allowAmbient}
              kind="error"
              title={props.isOffline ? "You're offline." : "Couldn't refresh."}
              message={
                props.isOffline
                  ? "Play a downloaded track or reconnect to load your library."
                  : "Check your connection and try again."
              }
              actionLabel="Retry Now"
              onAction={() => props.onRetry()}
              testID="library-error-state"
            />
            <If when={completedDownloads().length > 0 || Boolean(props.onExploreTrending) || Boolean(props.onSignIn)}>
              <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "center", gap: 8 }}>
                <If when={completedDownloads().length > 0}>
                  <View role="button" testID="library-error-offline-copy" accessibilityLabel="Play Offline Copy" onPress={playOfflineCopy} {...s.accentButtonStates} style={{ ...pillSurface, borderColor: t.tokens.accent_vivid }}>
                    <Text style={{ fontSize: 12, fontWeight: "700", color: t.tokens.accent_vivid }}>Play Offline Copy</Text>
                  </View>
                </If>
                <If when={Boolean(props.onSignIn)}>
                  <View role="button" testID="library-error-signin" accessibilityLabel="Sign In" onPress={() => props.onSignIn?.()} {...s.interactiveStates} style={pillSurface}>
                    <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_active }}>Sign In</Text>
                  </View>
                </If>
                <If when={Boolean(props.onExploreTrending)}>
                  <View role="button" testID="library-error-explore" accessibilityLabel="Explore Trending" onPress={() => props.onExploreTrending?.()} {...s.interactiveStates} style={pillSurface}>
                    <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_active }}>Explore Trending</Text>
                  </View>
                </If>
              </View>
            </If>
          </View>
        </If>

        <If when={!showFullError()}>
          <If when={currentTab() === "playlists"}>
            <LibraryPlaylistsTab
              theme={t}
              allowAmbient={props.allowAmbient}
              styles={s}
              mode={props.mode}
              touchMin={touchMin}
              loading={props.loading}
              showSkeleton={showSkeleton()}
              ownerName={props.ownerName}
              emptyText="No playlists yet."
              visiblePlaylists={visiblePlaylists}
              totalPlaylistsCount={() => playlistsWithLiked().length}
              filterQuery={filterQuery}
              sourceFilter={sourceFilter}
              likedIds={likedIds}
              isActiveTrack={isActiveTrack}
              searchAndSortControls={() => searchAndSortControls("Find playlist")}
              sourceFilterChips={sourceFilterChips}
              clearFilterBlock={clearFilterBlock}
              onCreatePlaylist={props.onCreatePlaylist}
              onDeletePlaylist={props.onDeletePlaylist}
              onPlayPlaylist={props.onPlayPlaylist}
              onPlayTrack={props.onPlayTrack}
              onPlayNext={props.onPlayNext}
              onAddToQueue={props.onAddToQueue}
              onToggleLike={props.onToggleLike}
              onRenamePlaylist={props.onRenamePlaylist}
              onRemoveFromPlaylist={props.onRemoveFromPlaylist}
              onReorderPlaylistTrack={props.onReorderPlaylistTrack}
              onImportPlaylist={props.onImportPlaylist}
              onExportPlaylist={props.onExportPlaylist}
              onExploreTrending={props.onExploreTrending}
              onExploreAction={handleEmptyAction}
              onSignIn={props.onSignIn}
              exportError={exportError}
              onExportError={(message) => exportError.set(message)}
            />
          </If>
          <If when={currentTab() === "songs"}>{songsTab()}</If>
          <If when={currentTab() === "albums"}>{albumsTab()}</If>
          <If when={currentTab() === "artists"}>{artistsTab()}</If>
          <If when={currentTab() === "history"}>{historyTab()}</If>
          <If when={currentTab() === "downloads"}>{downloadsTab()}</If>
        </If>
      </View>
    </Scroll>
  );
}
