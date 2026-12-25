import { Text, View } from "nsh";
import { Input } from "nsh/base";
import { parseColorToRgba } from "../../kawarp_shader";
import type { YtMusicTrack } from "../../live_media";
import type { ResolvedTheme } from "../../themes";
import { selectBrowseViewState } from "../browse/browse_helpers";
import { BrowseSkeleton, BrowseState, createBrowseStyles, TrackRow } from "../browse/BrowsePrimitives";

export type LibraryOwnership = "local" | "remote";
export type LibraryTab = "likes" | "playlists" | "history";

export interface LibraryPlaylistItem {
  readonly id: string;
  readonly name: string;
  readonly trackCount: number;
  readonly ownership: LibraryOwnership;
  readonly description?: string;
}

export interface LibraryViewProps {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;
  readonly likes: readonly YtMusicTrack[];
  readonly playlists: readonly LibraryPlaylistItem[];
  readonly history: readonly YtMusicTrack[];
  readonly activeTab?: LibraryTab;
  readonly newPlaylistName?: string;
  readonly activeTrackId?: string | null;
  readonly likedIds?: readonly string[];
  readonly loading?: boolean;
  readonly error?: string | null;
  readonly onTabChange?: (tab: LibraryTab) => void;
  readonly onNewPlaylistNameChange?: (name: string) => void;
  readonly onCreatePlaylist?: (name: string) => void;
  readonly onDeletePlaylist?: (id: string) => void;
  readonly onOpenPlaylist?: (id: string, name: string) => void;
  readonly onRetry?: () => void;
  readonly onPlayTrack?: (track: YtMusicTrack) => void;
  readonly onQueueNext?: (track: YtMusicTrack) => void;
  readonly onAddToQueue?: (track: YtMusicTrack) => void;
  readonly onToggleLike?: (track: YtMusicTrack) => void;
  readonly onOpenLyrics?: (track: YtMusicTrack) => void;
}

const LIBRARY_TABS: readonly { id: LibraryTab; label: string }[] = [
  { id: "likes", label: "Liked" },
  { id: "playlists", label: "Playlists" },
  { id: "history", label: "History" },
];

export function LibraryView(props: LibraryViewProps) {
  const {
    theme: t, allowAmbient, likes, playlists, history,
    activeTab = "likes", newPlaylistName = "", activeTrackId, likedIds = [],
    loading = false, error, onTabChange, onNewPlaylistNameChange,
    onCreatePlaylist, onDeletePlaylist, onOpenPlaylist, onRetry,
    onPlayTrack, onQueueNext, onAddToQueue, onToggleLike, onOpenLyrics,
  } = props;

  const s = createBrowseStyles(t, allowAmbient);
  const likedSet = new Set(likedIds.length > 0 ? likedIds : likes.map((tr) => tr.videoId));
  const counts: Record<LibraryTab, number> = { likes: likes.length, playlists: playlists.length, history: history.length };
  const viewState = selectBrowseViewState({ loading, error, count: counts[activeTab] });

  const handleCreate = () => {
    const trimmed = newPlaylistName.trim();
    if (trimmed && onCreatePlaylist) onCreatePlaylist(trimmed);
  };

  const renderTracks = (tracks: readonly YtMusicTrack[]) => (
    <View style={{ gap: 6 }}>
      {tracks.map((tr) => (
        <TrackRow
          theme={t} allowAmbient={allowAmbient} track={tr}
          isCurrent={Boolean(activeTrackId && activeTrackId === tr.videoId)}
          isLiked={likedSet.has(tr.videoId)}
          onPlay={(track) => onPlayTrack?.(track)} onQueueNext={onQueueNext}
          onAddToQueue={onAddToQueue} onToggleLike={onToggleLike} onOpenLyrics={onOpenLyrics}
        />
      ))}
    </View>
  );

  const emptyTitle = activeTab === "likes" ? "No liked tracks yet" : activeTab === "playlists" ? "No playlists yet" : "No listening history yet";
  const emptyMessage =
    activeTab === "likes"
      ? "Like songs from Home, Explore, or Search to save them here."
      : activeTab === "playlists"
        ? "Create a playlist above to organize your music."
        : "Tracks you play will appear here.";

  return (
    <View testID="library-view" style={{ gap: 20 }}>
      <View style={{ gap: 4 }}>
        <Text style={{ fontSize: 26, fontWeight: "700", color: t.tokens.ink_active }}>Library</Text>
        <Text style={{ fontSize: 13, color: t.tokens.ink_distant }}>
          Your saved likes, playlists, and listening history
        </Text>
      </View>

      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        {LIBRARY_TABS.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <View
              role="button"
              testID={`library-tab-${tab.id}`}
              onPress={() => onTabChange?.(tab.id)}
              {...s.interactiveStates}
              style={{
                borderRadius: 999, borderWidth: 1,
                borderColor: active ? t.tokens.accent_vivid : t.tokens.border,
                backgroundColor: active ? parseColorToRgba(t.tokens.accent_vivid, 0.16) : s.elevatedBg,
                paddingLeft: 14, paddingRight: 14, paddingTop: 6, paddingBottom: 6,
              }}
            >
              <Text style={{ fontSize: 12, fontWeight: active ? "700" : "500", color: active ? t.tokens.accent_vivid : t.tokens.ink_near }}>
                {tab.label} ({counts[tab.id]})
              </Text>
            </View>
          );
        })}
      </View>

      {activeTab === "playlists" && onCreatePlaylist ? (
        <View style={{ flexDirection: "row", gap: 10 }}>
          <Input
            value={newPlaylistName}
            placeholder="New playlist name…"
            onChange={(e) => onNewPlaylistNameChange?.(e.value)}
            onSubmit={handleCreate}
            style={{
              flex: 1, height: 40, borderRadius: 12, borderWidth: 1,
              borderColor: t.tokens.border, backgroundColor: s.elevatedBg,
              color: t.tokens.ink_active, paddingLeft: 12, paddingRight: 12, fontSize: 13,
            }}
          />
          <View
            role="button"
            testID="library-create-playlist-button"
            onPress={handleCreate}
            {...s.accentButtonStates}
            style={{
              height: 40, borderRadius: 12, backgroundColor: t.tokens.accent_vivid,
              paddingLeft: 16, paddingRight: 16, alignItems: "center", justifyContent: "center",
            }}
          >
            <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.on_accent }}>Create</Text>
          </View>
        </View>
      ) : null}

      {viewState === "loading" ? (
        <BrowseSkeleton theme={t} allowAmbient={allowAmbient} cards={0} rows={4} testID="library-skeleton" />
      ) : null}
      {viewState === "error" ? (
        <BrowseState theme={t} allowAmbient={allowAmbient} kind="error" title="Couldn't load your library" message={error ?? "Try again in a moment."} actionLabel={onRetry ? "Retry" : undefined} onAction={onRetry} testID="library-error-state" />
      ) : null}
      {viewState === "empty" ? (
        <BrowseState theme={t} allowAmbient={allowAmbient} kind="empty" title={emptyTitle} message={emptyMessage} testID="library-empty-state" />
      ) : null}

      {viewState === "ready" && activeTab === "likes" ? renderTracks(likes) : null}
      {viewState === "ready" && activeTab === "history" ? renderTracks(history) : null}
      {viewState === "ready" && activeTab === "playlists" ? (
        <View testID="library-playlists-list" style={{ gap: 8 }}>
          {playlists.map((pl) => (
            <View
              testID={`library-playlist-row-${pl.id}`}
              style={{
                flexDirection: "row", alignItems: "center", justifyContent: "space-between",
                gap: 12, borderRadius: 12, borderWidth: 1, borderColor: t.tokens.border,
                backgroundColor: s.surfaceBg, padding: 12,
              }}
            >
              <View
                role="button"
                onPress={() => onOpenPlaylist?.(pl.id, pl.name)}
                {...s.interactiveStates}
                style={{ flex: 1, gap: 2, borderRadius: 8 }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  <Text style={{ fontSize: 14, fontWeight: "600", color: t.tokens.ink_active }}>{pl.name}</Text>
                  <View style={{ borderRadius: 6, borderWidth: 1, borderColor: t.tokens.border, backgroundColor: s.elevatedBg, paddingLeft: 6, paddingRight: 6, paddingTop: 2, paddingBottom: 2 }}>
                    <Text style={{ fontSize: 10, fontWeight: "600", color: t.tokens.ink_distant }}>
                      {pl.ownership === "local" ? "Local" : "Remote"}
                    </Text>
                  </View>
                </View>
                <Text style={{ fontSize: 12, color: t.tokens.ink_distant }}>
                  {pl.trackCount} {pl.trackCount === 1 ? "track" : "tracks"}
                  {pl.description ? ` · ${pl.description}` : ""}
                </Text>
              </View>
              {onDeletePlaylist && pl.ownership === "local" ? (
                <View
                  role="button"
                  testID={`library-playlist-delete-${pl.id}`}
                  onPress={() => onDeletePlaylist(pl.id)}
                  {...s.dangerButtonStates}
                  style={{
                    borderRadius: 8, borderWidth: 1,
                    borderColor: parseColorToRgba(t.tokens.destructive, 0.45),
                    paddingLeft: 10, paddingRight: 10, paddingTop: 5, paddingBottom: 5,
                  }}
                >
                  <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.destructive }}>Delete</Text>
                </View>
              ) : null}
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}
