import { Text, View } from "nsh";
import { Input } from "nsh/base";
import { parseColorToRgba } from "../../kawarp_shader";
import type { YtMusicTrack } from "../../live_media";
import type { NavAbortSignal } from "../../runtime/nav_store";
import type { ResolvedTheme } from "../../themes";
import { selectBrowseViewState } from "./browse_helpers";
import {
  ArtworkGrid,
  BrowseSkeleton,
  BrowseState,
  createBrowseStyles,
  SectionHeader,
  TrackRow,
} from "./BrowsePrimitives";
import { TrackCard } from "./TrackCard";

export type SearchFilter = "all" | "songs" | "albums" | "artists" | "playlists";

export interface SearchCollectionResult {
  readonly browseId: string;
  readonly title: string;
  readonly subtitle: string;
  readonly kind: "album" | "artist" | "playlist";
  readonly thumbnailUrl?: string;
}

export interface SearchViewProps {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;
  readonly query: string;
  readonly filter?: SearchFilter;
  readonly scrollY?: number;
  readonly signal?: NavAbortSignal | AbortSignal;
  readonly results: readonly YtMusicTrack[];
  readonly collections?: readonly SearchCollectionResult[];
  readonly activeTrackId?: string | null;
  readonly likedIds?: readonly string[];
  readonly loading: boolean;
  readonly error?: string | null;
  readonly onQueryChange: (value: string) => void;
  readonly onFilterChange?: (filter: SearchFilter) => void;
  readonly onScrollYChange?: (scrollY: number) => void;
  readonly onSubmit: (text?: string, signal?: NavAbortSignal | AbortSignal) => void;
  readonly onPlayTrack: (track: YtMusicTrack) => void;
  readonly onOpenCollection?: (browseId: string, title: string) => void;
  readonly onQueueNext?: (track: YtMusicTrack) => void;
  readonly onPlayNext?: (track: YtMusicTrack) => void;
  readonly onAddToQueue?: (track: YtMusicTrack) => void;
  readonly onToggleLike?: (track: YtMusicTrack) => void;
  readonly onOpenLyrics?: (track: YtMusicTrack) => void;
}

const FILTER_CHIPS: readonly { id: SearchFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "songs", label: "Songs" },
  { id: "albums", label: "Albums" },
  { id: "artists", label: "Artists" },
  { id: "playlists", label: "Playlists" },
];

export function SearchView(props: SearchViewProps) {
  const {
    theme: t,
    allowAmbient,
    query,
    filter = "all",
    signal,
    results,
    collections = [],
    activeTrackId,
    likedIds = [],
    loading,
    error,
    onQueryChange,
    onFilterChange,
    onSubmit,
    onPlayTrack,
    onOpenCollection,
    onQueueNext,
    onPlayNext,
    onAddToQueue,
    onToggleLike,
    onOpenLyrics,
  } = props;

  const s = createBrowseStyles(t, allowAmbient);
  const likedSet = new Set(likedIds);
  const queueNextHandler = onQueueNext ?? onPlayNext;
  const trimmedQuery = query.trim();

  const visibleCollections = collections.filter((c) => {
    if (filter === "all") return true;
    return filter === `${c.kind}s`;
  });
  const visibleTracks = filter === "all" || filter === "songs" ? results : [];
  const totalCount = visibleTracks.length + visibleCollections.length;
  const viewState = selectBrowseViewState({ loading, error, count: totalCount });

  const handleSubmit = (text?: string) => {
    if (signal?.aborted) return;
    onSubmit(text ?? query, signal);
  };

  return (
    <View testID="search-view" style={{ gap: 16 }}>
      <View style={{ flexDirection: "row", gap: 10 }}>
        <Input
          value={query}
          placeholder="Search songs, artists, albums, Hindi/Devanagari…"
          onChange={(e) => onQueryChange(e.value)}
          onSubmit={(e) => handleSubmit(e.text)}
          style={{
            flex: 1, height: 44, borderRadius: 14, borderWidth: 1,
            borderColor: t.tokens.border, backgroundColor: s.elevatedBg,
            color: t.tokens.ink_active, paddingLeft: 14, paddingRight: 14, fontSize: 14,
          }}
        />
        <View
          role="button"
          testID="search-submit-button"
          onPress={() => handleSubmit(query)}
          {...s.accentButtonStates}
          style={{
            height: 44, borderRadius: 14, backgroundColor: t.tokens.accent_vivid,
            paddingLeft: 20, paddingRight: 20, alignItems: "center", justifyContent: "center",
          }}
        >
          <Text style={{ fontSize: 13, fontWeight: "600", color: t.tokens.on_accent }}>
            {loading ? "Searching…" : "Search"}
          </Text>
        </View>
      </View>

      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {FILTER_CHIPS.map((chip) => {
          const active = filter === chip.id;
          return (
            <View
              role="button"
              testID={`search-filter-${chip.id}`}
              onPress={() => onFilterChange?.(chip.id)}
              {...s.interactiveStates}
              style={{
                borderRadius: 999, borderWidth: 1,
                borderColor: active ? t.tokens.accent_vivid : t.tokens.border,
                backgroundColor: active ? parseColorToRgba(t.tokens.accent_vivid, 0.16) : s.elevatedBg,
                paddingLeft: 14, paddingRight: 14, paddingTop: 6, paddingBottom: 6,
              }}
            >
              <Text style={{ fontSize: 12, fontWeight: active ? "700" : "500", color: active ? t.tokens.accent_vivid : t.tokens.ink_near }}>
                {chip.label}
              </Text>
            </View>
          );
        })}
      </View>

      {viewState === "loading" ? (
        <BrowseSkeleton theme={t} allowAmbient={allowAmbient} cards={4} rows={4} testID="search-skeleton" />
      ) : null}

      {viewState === "error" ? (
        <BrowseState
          theme={t} allowAmbient={allowAmbient} kind="error"
          title="Search failed"
          message={error ?? "Could not fetch results. Check your connection."}
          actionLabel="Retry" onAction={() => handleSubmit(query)}
          testID="search-error-state"
        />
      ) : null}

      {viewState === "empty" ? (
        <BrowseState
          theme={t} allowAmbient={allowAmbient} kind="empty"
          title={trimmedQuery ? `No results for "${trimmedQuery}"` : "Search YouTube Music"}
          message="Try a song title, artist, album, or Hindi/Devanagari query."
          testID="search-empty-state"
        />
      ) : null}

      {viewState === "ready" ? (
        <View style={{ gap: 18 }}>
          {visibleCollections.length > 0 ? (
            <View style={{ gap: 10 }}>
              <SectionHeader theme={t} allowAmbient={allowAmbient} title="Collections" />
              <ArtworkGrid horizontal>
                {visibleCollections.map((col) => (
                  <TrackCard
                    theme={t} allowAmbient={allowAmbient}
                    title={col.title} subtitle={col.subtitle} thumbnailUrl={col.thumbnailUrl}
                    track={null} onPress={() => onOpenCollection?.(col.browseId, col.title)}
                  />
                ))}
              </ArtworkGrid>
            </View>
          ) : null}

          {visibleTracks.length > 0 ? (
            <View style={{ gap: 10 }}>
              <SectionHeader theme={t} allowAmbient={allowAmbient} title="Top matches" />
              <ArtworkGrid horizontal>
                {visibleTracks.slice(0, 4).map((tr) => (
                  <TrackCard
                    theme={t} allowAmbient={allowAmbient}
                    title={tr.title} subtitle={tr.album ? `${tr.artist} · ${tr.album}` : tr.artist}
                    thumbnailUrl={tr.thumbnailUrl} track={tr}
                    onPress={() => onPlayTrack(tr)} onPlayNow={onPlayTrack}
                    onPlayNext={queueNextHandler} onAddToQueue={onAddToQueue} onOpenLyrics={onOpenLyrics}
                  />
                ))}
              </ArtworkGrid>
            </View>
          ) : null}

          {visibleTracks.length > 0 ? (
            <View style={{ gap: 6 }}>
              {visibleTracks.map((tr) => (
                <TrackRow
                  theme={t} allowAmbient={allowAmbient} track={tr}
                  isCurrent={Boolean(activeTrackId && activeTrackId === tr.videoId)}
                  isLiked={likedSet.has(tr.videoId)}
                  onPlay={onPlayTrack} onQueueNext={queueNextHandler}
                  onAddToQueue={onAddToQueue} onToggleLike={onToggleLike} onOpenLyrics={onOpenLyrics}
                />
              ))}
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
