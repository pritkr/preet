import { Image, Text, View } from "nsh";
import type { YtMusicExploreItem, YtMusicExploreSection, YtMusicTrack } from "../../live_media";
import type { ResolvedTheme } from "../../themes";
import { exploreItemToTrack, selectBrowseViewState } from "./browse_helpers";
import {
  ArtworkGrid,
  BrowseSkeleton,
  BrowseState,
  createBrowseStyles,
  SectionHeader,
  TrackRow,
} from "./BrowsePrimitives";
import { TrackCard } from "./TrackCard";

export interface HomePlaylistItem {
  readonly id: string;
  readonly name: string;
  readonly trackCount: number;
  readonly ownership?: "local" | "remote";
  readonly thumbnailUrl?: string;
}

export interface HomeViewProps {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;
  readonly quickPicks: readonly YtMusicTrack[];
  readonly recentHistory: readonly YtMusicTrack[];
  readonly exploreSections: readonly YtMusicExploreSection[];
  readonly savedPlaylists: readonly HomePlaylistItem[];
  readonly activeTrackId?: string | null;
  readonly likedIds?: readonly string[];
  readonly loading: boolean;
  readonly error?: string | null;
  readonly onRetry?: () => void;
  readonly onPlayTrack: (track: YtMusicTrack) => void;
  readonly onQueueNext?: (track: YtMusicTrack) => void;
  readonly onAddToQueue?: (track: YtMusicTrack) => void;
  readonly onToggleLike?: (track: YtMusicTrack) => void;
  readonly onOpenLyrics?: (track: YtMusicTrack) => void;
  readonly onOpenCollection: (browseId: string, title: string) => void;
  readonly onOpenPlaylist?: (playlistId: string, name: string) => void;
  readonly onShowAll?: (section: "quick-picks" | "history" | "explore" | "playlists") => void;
}

export function HomeView(props: HomeViewProps) {
  const {
    theme: t,
    allowAmbient,
    quickPicks,
    recentHistory,
    exploreSections,
    savedPlaylists,
    activeTrackId,
    likedIds = [],
    loading,
    error,
    onRetry,
    onPlayTrack,
    onQueueNext,
    onAddToQueue,
    onToggleLike,
    onOpenLyrics,
    onOpenCollection,
    onOpenPlaylist,
    onShowAll,
  } = props;

  const s = createBrowseStyles(t, allowAmbient);
  const likedSet = new Set(likedIds);
  const totalItems =
    quickPicks.length + recentHistory.length + exploreSections.length + savedPlaylists.length;
  const viewState = selectBrowseViewState({ loading, error, count: totalItems });

  const openExploreItem = (item: YtMusicExploreItem, sectionTitle: string) => {
    const track = exploreItemToTrack(item, sectionTitle);
    if (track) return onPlayTrack(track);
    const browseId = (item.browseId ?? "").trim();
    if (browseId) onOpenCollection(browseId, item.title);
  };

  const singleLine = { numberOfLines: 1, textOverflow: "ellipsis" as const };

  return (
    <View testID="home-view" style={{ gap: 24 }}>
      <View style={{ gap: 4 }}>
        <Text style={{ fontSize: 26, fontWeight: "700", color: t.tokens.ink_active }}>Home</Text>
        <Text style={{ fontSize: 13, color: t.tokens.ink_distant }}>
          Jump back into listening or pick something new
        </Text>
      </View>

      {error && totalItems > 0 ? (
        <BrowseState theme={t} allowAmbient={allowAmbient} kind="error" title="Could not refresh Home" message={error} actionLabel={onRetry ? "Retry" : undefined} onAction={onRetry} testID="home-refresh-error" />
      ) : null}

      {viewState === "loading" ? (
        <BrowseSkeleton theme={t} allowAmbient={allowAmbient} cards={4} rows={3} testID="home-skeleton" />
      ) : null}

      {viewState === "error" ? (
        <BrowseState theme={t} allowAmbient={allowAmbient} kind="error" title="Couldn't load Home" message={error ?? "Check your connection and try again."} actionLabel={onRetry ? "Retry" : undefined} onAction={onRetry} testID="home-error-state" />
      ) : null}

      {viewState === "empty" ? (
        <BrowseState theme={t} allowAmbient={allowAmbient} kind="empty" title="Nothing on Home yet" message="Search for a song or play something from Explore to build your shelves." actionLabel={onRetry ? "Refresh" : undefined} onAction={onRetry} testID="home-empty-state" />
      ) : null}

      {quickPicks.length > 0 ? (
        <View testID="home-quick-picks" style={{ gap: 12 }}>
          <SectionHeader
            theme={t}
            allowAmbient={allowAmbient}
            title="Quick Picks"
            subtitle="Ready to play"
            onShowAll={onShowAll ? () => onShowAll("quick-picks") : undefined}
          />
          <ArtworkGrid horizontal>
            {quickPicks.slice(0, 12).map((tr) => (
              <TrackCard
                theme={t}
                allowAmbient={allowAmbient}
                title={tr.title}
                subtitle={tr.album ? `${tr.artist} · ${tr.album}` : tr.artist}
                thumbnailUrl={tr.thumbnailUrl}
                track={tr}
                onPress={() => onPlayTrack(tr)}
                onPlayNow={onPlayTrack}
                onPlayNext={onQueueNext}
                onAddToQueue={onAddToQueue}
                onOpenLyrics={onOpenLyrics}
              />
            ))}
          </ArtworkGrid>
        </View>
      ) : null}

      {recentHistory.length > 0 ? (
        <View testID="home-recent-history" style={{ gap: 10 }}>
          <SectionHeader
            theme={t}
            allowAmbient={allowAmbient}
            title="Recent History"
            subtitle="Recently played tracks"
            onShowAll={onShowAll ? () => onShowAll("history") : undefined}
          />
          <View style={{ gap: 6 }}>
            {recentHistory.slice(0, 5).map((tr) => (
              <TrackRow
                theme={t}
                allowAmbient={allowAmbient}
                track={tr}
                isCurrent={Boolean(activeTrackId && activeTrackId === tr.videoId)}
                isLiked={likedSet.has(tr.videoId)}
                onPlay={onPlayTrack}
                onQueueNext={onQueueNext}
                onAddToQueue={onAddToQueue}
                onToggleLike={onToggleLike}
                onOpenLyrics={onOpenLyrics}
              />
            ))}
          </View>
        </View>
      ) : null}

      {savedPlaylists.length > 0 ? (
        <View testID="home-saved-playlists" style={{ gap: 12 }}>
          <SectionHeader
            theme={t}
            allowAmbient={allowAmbient}
            title="Saved Playlists"
            subtitle={`${savedPlaylists.length} ${savedPlaylists.length === 1 ? "playlist" : "playlists"}`}
            onShowAll={onShowAll ? () => onShowAll("playlists") : undefined}
          />
          <ArtworkGrid>
            {savedPlaylists.slice(0, 8).map((pl) => (
              <View
                role="button"
                accessibilityLabel={pl.name}
                onPress={() => (onOpenPlaylist ? onOpenPlaylist(pl.id, pl.name) : onOpenCollection(pl.id, pl.name))}
                {...s.interactiveStates}
                style={{ width: 176, borderRadius: 16, borderWidth: 1, borderColor: t.tokens.border, backgroundColor: s.elevatedBg, padding: 10, gap: 8 }}
              >
                {pl.thumbnailUrl ? (
                  <Image src={pl.thumbnailUrl} accessibilityLabel={pl.name} style={{ width: 154, height: 154, borderRadius: 11, objectFit: "cover" }} />
                ) : (
                  <View style={{ width: 154, height: 154, borderRadius: 11, backgroundColor: t.tokens.ambient_primary, alignItems: "center", justifyContent: "center" }}>
                    <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_near }}>
                      {pl.ownership === "local" ? "Local" : "Playlist"}
                    </Text>
                  </View>
                )}
                <Text style={{ fontSize: 13, fontWeight: "600", color: t.tokens.ink_active, ...singleLine }}>{pl.name}</Text>
                <Text style={{ fontSize: 11, color: t.tokens.ink_distant }}>
                  {pl.trackCount} {pl.trackCount === 1 ? "track" : "tracks"}
                  {pl.ownership ? ` · ${pl.ownership === "local" ? "Local" : "Remote"}` : ""}
                </Text>
              </View>
            ))}
          </ArtworkGrid>
        </View>
      ) : null}

      {exploreSections.slice(0, 3).map((section) => (
        <View testID={`home-explore-${section.title}`} style={{ gap: 12 }}>
          <SectionHeader
            theme={t}
            allowAmbient={allowAmbient}
            title={section.title}
            onShowAll={onShowAll ? () => onShowAll("explore") : undefined}
          />
          <ArtworkGrid horizontal>
            {section.items.slice(0, 10).map((item) => (
              <TrackCard
                theme={t}
                allowAmbient={allowAmbient}
                title={item.title}
                subtitle={item.subtitle}
                thumbnailUrl={item.thumbnailUrl}
                track={exploreItemToTrack(item, section.title)}
                onPress={() => openExploreItem(item, section.title)}
                onPlayNow={onPlayTrack}
                onPlayNext={onQueueNext}
                onAddToQueue={onAddToQueue}
                onOpenLyrics={onOpenLyrics}
              />
            ))}
          </ArtworkGrid>
        </View>
      ))}
    </View>
  );
}
