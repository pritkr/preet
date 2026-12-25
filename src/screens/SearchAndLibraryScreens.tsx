import {
  ArrowLeft,
  FolderPlus,
  ListPlus,
  Play,
  RefreshCw,
  Search,
  ShieldAlert,
  Shuffle,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import {
  formatTimeMs,
  type AppAction,
  type AppState,
  type LibraryTab,
  type SearchScope,
} from "../../clients/nsh_desktop/src/state";
import type { ResolvedTheme } from "../../clients/nsh_desktop/src/themes";
import type { YtMusicTrack } from "../../clients/nsh_desktop/src/ytmusic_live";
import { ArtworkTile } from "../components/ArtworkTile";
import { filterLocalLibrary } from "../lib/web_bridge";

interface ScreenProps {
  state: AppState;
  theme: ResolvedTheme;
  dispatch: (action: AppAction) => void;
}

const SEARCH_SCOPES: ReadonlyArray<{ id: SearchScope; label: string }> = [
  { id: "all", label: "All" },
  { id: "tracks", label: "Tracks" },
  { id: "albums", label: "Albums" },
  { id: "artists", label: "Artists" },
  { id: "lyrics", label: "Lyrics" },
];

export function SearchScreen({ state, theme, dispatch }: ScreenProps) {
  const [liveResults, setLiveResults] = useState<YtMusicTrack[]>([]);
  const [liveLoading, setLiveLoading] = useState(false);
  const [liveSearchedFor, setLiveSearchedFor] = useState<string | null>(null);

  const local = filterLocalLibrary(state, state.searchQuery, state.searchScope);

  const handleLiveSearch = async () => {
    const q = state.searchQuery.trim();
    if (!q) return;
    setLiveLoading(true);
    setLiveSearchedFor(q);
    try {
      const res = await fetch(`/api/ytmusic/search?q=${encodeURIComponent(q)}`);
      const data = (await res.json()) as { ok?: boolean; tracks?: YtMusicTrack[] };
      setLiveResults(data.ok && Array.isArray(data.tracks) ? data.tracks : []);
    } catch {
      setLiveResults([]);
    } finally {
      setLiveLoading(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto px-4 md:px-8 py-6 pb-36 md:pb-28 flex flex-col gap-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-[var(--preet-ink-active)]">
            Search
          </h1>
          <p className="text-sm text-[var(--preet-ink-middle)] mt-0.5">
            Instant local library, Devanagari lyrics, and live YouTube Music lookup
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handleLiveSearch()}
          disabled={!state.searchQuery.trim() || liveLoading}
          className="h-9 px-4 rounded-xl bg-[var(--preet-accent)] text-[var(--preet-on-accent)] text-xs font-semibold disabled:opacity-40 flex items-center gap-2 self-start cursor-pointer"
        >
          <Search className="w-3.5 h-3.5" />
          <span>{liveLoading ? "Searching YTM..." : "Search YouTube Music"}</span>
        </button>
      </div>

      {/* Scope Tabs */}
      <div role="tablist" className="flex flex-wrap items-center gap-2">
        {SEARCH_SCOPES.map((sc) => {
          const active = state.searchScope === sc.id;
          return (
            <button
              key={sc.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() =>
                dispatch({ type: "SET_SEARCH_SCOPE", scope: sc.id })
              }
              className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                active
                  ? "bg-[var(--preet-accent)] text-[var(--preet-on-accent)] border-transparent"
                  : "bg-[var(--preet-surface)] text-[var(--preet-ink-near)] border-[var(--preet-border)] hover:bg-[var(--preet-elevated)]"
              }`}
            >
              {sc.label}
            </button>
          );
        })}
      </div>

      {/* Track Results */}
      {local.tracks.length > 0 ? (
        <section className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold text-[var(--preet-ink-active)]">
            Tracks ({local.tracks.length})
          </h2>
          <div className="preet-tile-solid rounded-2xl divide-y divide-[var(--preet-border)] overflow-hidden">
            {local.tracks.map((track) => (
              <div
                key={track.id}
                className="preet-row-solid px-4 py-3 flex items-center justify-between gap-3"
              >
                <button
                  type="button"
                  onClick={() =>
                    dispatch({ type: "PLAY_TRACK", trackId: track.id })
                  }
                  className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
                >
                  <ArtworkTile
                    paletteId={track.paletteId}
                    polarity={theme.polarity}
                    glyph={track.artworkGlyph}
                    alt={track.title}
                    size="xs"
                  />
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[var(--preet-ink-active)] truncate">
                      {track.title}
                    </div>
                    <div className="text-xs text-[var(--preet-ink-middle)] truncate">
                      {track.artist} · {track.albumTitle}
                    </div>
                  </div>
                </button>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-mono text-[var(--preet-ink-distant)]">
                    {formatTimeMs(track.durationMs)}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      dispatch({ type: "QUEUE_ADD", trackId: track.id })
                    }
                    aria-label={`Add ${track.title} to queue`}
                    className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--preet-ink-middle)] hover:bg-[var(--preet-elevated)] cursor-pointer"
                  >
                    <ListPlus className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {/* Lyric Matches */}
      {local.lyricHits.length > 0 ? (
        <section className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold text-[var(--preet-ink-active)]">
            Matching Synced Lyrics ({local.lyricHits.length})
          </h2>
          <div className="preet-tile-solid rounded-2xl divide-y divide-[var(--preet-border)] overflow-hidden">
            {local.lyricHits.map((hit, i) => (
              <button
                key={`${hit.track.id}-${hit.startMs}-${i}`}
                type="button"
                onClick={() => {
                  dispatch({ type: "PLAY_TRACK", trackId: hit.track.id });
                  dispatch({ type: "SEEK_MS", positionMs: hit.startMs });
                  dispatch({ type: "NAVIGATE", route: "lyrics" });
                }}
                className="w-full preet-row-solid px-4 py-3 text-left flex items-center justify-between gap-3 cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-[var(--preet-ink-active)] leading-[1.5]">
                    “{hit.lineText}”
                  </div>
                  <div className="text-xs text-[var(--preet-ink-middle)] mt-0.5">
                    {hit.track.title} · {hit.track.artist}
                  </div>
                </div>
                <span className="text-xs font-mono text-[var(--preet-accent)] shrink-0">
                  {formatTimeMs(hit.startMs)}
                </span>
              </button>
            ))}
          </div>
        </section>
      ) : null}

      {/* Live YTM Search Results */}
      {liveSearchedFor ? (
        <section className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold text-[var(--preet-ink-active)]">
            YouTube Music Live Results for “{liveSearchedFor}”
          </h2>
          {liveResults.length === 0 && !liveLoading ? (
            <div className="preet-tile-solid rounded-2xl p-5 text-sm text-[var(--preet-ink-middle)]">
              No live YouTube Music tracks returned right now. Local search results above
              remain fully playable.
            </div>
          ) : (
            <div className="preet-tile-solid rounded-2xl divide-y divide-[var(--preet-border)] overflow-hidden">
              {liveResults.slice(0, 8).map((tr) => (
                <div
                  key={tr.videoId}
                  className="preet-row-solid px-4 py-3 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <ArtworkTile
                      paletteId="atlantic"
                      polarity={theme.polarity}
                      glyph={tr.title.slice(0, 2)}
                      thumbnailUrl={tr.thumbnailUrl}
                      alt={tr.title}
                      size="xs"
                    />
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-[var(--preet-ink-active)] truncate">
                        {tr.title}
                      </div>
                      <div className="text-xs text-[var(--preet-ink-middle)] truncate">
                        {tr.artist} {tr.album ? `· ${tr.album}` : ""}
                      </div>
                    </div>
                  </div>
                  <span className="text-xs font-mono text-[var(--preet-ink-distant)] shrink-0">
                    {tr.durationText || formatTimeMs(tr.durationMs)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      ) : null}

      {local.tracks.length === 0 &&
      local.collections.length === 0 &&
      local.lyricHits.length === 0 &&
      !liveSearchedFor ? (
        <div className="preet-tile-solid rounded-2xl p-8 text-center text-sm text-[var(--preet-ink-middle)]">
          No local matches for “{state.searchQuery}”. Try searching in YouTube Music Live
          or switching scopes.
        </div>
      ) : null}
    </div>
  );
}

const LIBRARY_TABS: ReadonlyArray<{ id: LibraryTab; label: string }> = [
  { id: "albums", label: "Albums" },
  { id: "playlists", label: "Playlists" },
  { id: "tracks", label: "Tracks" },
  { id: "artists", label: "Artists" },
  { id: "folders", label: "Local Folders" },
];

export function LibraryScreen({ state, theme, dispatch }: ScreenProps) {
  const [folderName, setFolderName] = useState("");
  const [folderPath, setFolderPath] = useState("");

  const albums = state.collections.filter((c) => c.kind === "album");
  const playlists = state.collections.filter((c) => c.kind === "playlist");
  const artists = Array.from(new Set(state.tracks.map((t) => t.artist)));

  return (
    <div className="max-w-6xl mx-auto px-4 md:px-8 py-6 pb-36 md:pb-28 flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-[var(--preet-ink-active)]">
            Library
          </h1>
          <p className="text-sm text-[var(--preet-ink-middle)] mt-0.5">
            Local FLAC/Opus folders, curated albums, playlists, and sibling .lrc lyrics
          </p>
        </div>

        <div role="tablist" className="flex flex-wrap items-center gap-1.5">
          {LIBRARY_TABS.map((t) => {
            const active = state.libraryTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => dispatch({ type: "SET_LIBRARY_TAB", tab: t.id })}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer transition-colors ${
                  active
                    ? "bg-[var(--preet-accent)] text-[var(--preet-on-accent)] border-transparent"
                    : "bg-[var(--preet-surface)] text-[var(--preet-ink-near)] border-[var(--preet-border)] hover:bg-[var(--preet-elevated)]"
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {state.libraryTab === "albums" || state.libraryTab === "playlists" ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
          {(state.libraryTab === "albums" ? albums : playlists).map((col) => (
            <button
              key={col.id}
              type="button"
              onClick={() =>
                dispatch({ type: "OPEN_COLLECTION", collectionId: col.id })
              }
              className="preet-tile-solid rounded-2xl p-3 text-left flex flex-col gap-3 hover:bg-[var(--preet-elevated)] transition-colors cursor-pointer"
            >
              <ArtworkTile
                paletteId={col.paletteId}
                polarity={theme.polarity}
                glyph={col.title.slice(0, 2)}
                alt={col.title}
                size="lg"
              />
              <div className="min-w-0">
                <div className="text-sm font-semibold text-[var(--preet-ink-active)] truncate">
                  {col.title}
                </div>
                <div className="text-xs text-[var(--preet-ink-middle)] truncate mt-0.5">
                  {col.subtitle}
                </div>
              </div>
            </button>
          ))}
        </div>
      ) : null}

      {state.libraryTab === "tracks" ? (
        <div className="preet-tile-solid rounded-2xl divide-y divide-[var(--preet-border)] overflow-hidden">
          {state.tracks.map((track) => (
            <div
              key={track.id}
              className="preet-row-solid px-4 py-3 flex items-center justify-between gap-3"
            >
              <button
                type="button"
                onClick={() =>
                  dispatch({ type: "PLAY_TRACK", trackId: track.id })
                }
                className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
              >
                <ArtworkTile
                  paletteId={track.paletteId}
                  polarity={theme.polarity}
                  glyph={track.artworkGlyph}
                  alt={track.title}
                  size="xs"
                />
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-[var(--preet-ink-active)] truncate">
                    {track.title}
                  </div>
                  <div className="text-xs text-[var(--preet-ink-middle)] truncate">
                    {track.artist} · {track.filePath}
                  </div>
                </div>
              </button>
              <span className="text-xs font-mono text-[var(--preet-ink-distant)]">
                {formatTimeMs(track.durationMs)}
              </span>
            </div>
          ))}
        </div>
      ) : null}

      {state.libraryTab === "artists" ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {artists.map((artist) => {
            const artistTracks = state.tracks.filter((t) => t.artist === artist);
            return (
              <div
                key={artist}
                className="preet-tile-solid rounded-2xl p-4 flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <ArtworkTile
                    paletteId={artistTracks[0]?.paletteId ?? "graphite"}
                    polarity={theme.polarity}
                    glyph={artist.slice(0, 2)}
                    alt={artist}
                    size="sm"
                  />
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[var(--preet-ink-active)] truncate">
                      {artist}
                    </div>
                    <div className="text-xs text-[var(--preet-ink-middle)]">
                      {artistTracks.length} track
                      {artistTracks.length === 1 ? "" : "s"}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    dispatch({
                      type: "PLAY_TRACK",
                      trackId: artistTracks[0].id,
                    })
                  }
                  aria-label={`Play tracks by ${artist}`}
                  className="w-9 h-9 rounded-xl bg-[var(--preet-accent)] text-[var(--preet-on-accent)] flex items-center justify-center cursor-pointer"
                >
                  <Play className="w-4 h-4 fill-current ml-0.5" />
                </button>
              </div>
            );
          })}
        </div>
      ) : null}

      {state.libraryTab === "folders" ? (
        <div className="flex flex-col gap-5">
          {/* Add Local Folder Form */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!folderName.trim() || !folderPath.trim()) return;
              dispatch({
                type: "ADD_LOCAL_FOLDER",
                displayName: folderName.trim(),
                location: folderPath.trim(),
              });
              setFolderName("");
              setFolderPath("");
            }}
            className="preet-tile-solid rounded-2xl p-4 flex flex-col sm:flex-row items-stretch sm:items-end gap-3"
          >
            <div className="flex-1 flex flex-col gap-1">
              <label
                htmlFor="folder-name-input"
                className="text-xs font-medium text-[var(--preet-ink-middle)]"
              >
                Folder Name
              </label>
              <input
                id="folder-name-input"
                type="text"
                required
                placeholder="e.g. Classical Vinyl Rips"
                value={folderName}
                onChange={(e) => setFolderName(e.target.value)}
                className="h-9 px-3 rounded-xl bg-[var(--preet-elevated)] border border-[var(--preet-border)] text-sm text-[var(--preet-ink-active)]"
              />
            </div>
            <div className="flex-1 flex flex-col gap-1">
              <label
                htmlFor="folder-path-input"
                className="text-xs font-medium text-[var(--preet-ink-middle)]"
              >
                Folder Path
              </label>
              <input
                id="folder-path-input"
                type="text"
                required
                placeholder="/Music/VinylRips"
                value={folderPath}
                onChange={(e) => setFolderPath(e.target.value)}
                className="h-9 px-3 rounded-xl bg-[var(--preet-elevated)] border border-[var(--preet-border)] text-sm text-[var(--preet-ink-active)] font-mono"
              />
            </div>
            <button
              type="submit"
              className="h-9 px-4 rounded-xl bg-[var(--preet-accent)] text-[var(--preet-on-accent)] text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer"
            >
              <FolderPlus className="w-4 h-4" />
              <span>Add Folder</span>
            </button>
          </form>

          {/* Indexed Folders List */}
          <div className="flex flex-col gap-3">
            {state.folders.map((folder) => {
              const revoked = folder.state === "PermissionRevoked";
              return (
                <div
                  key={folder.id}
                  className="preet-tile-solid rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-[var(--preet-ink-active)]">
                        {folder.displayName}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border border-[var(--preet-border)] ${
                          revoked
                            ? "text-[var(--preet-destructive)]"
                            : "text-[var(--preet-status-ok)]"
                        }`}
                      >
                        {folder.state}
                      </span>
                    </div>
                    <div className="text-xs font-mono text-[var(--preet-ink-distant)] mt-1">
                      {folder.location} · {folder.trackCount} tracks · {folder.lrcCount}{" "}
                      sibling .lrc files
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    {revoked ? (
                      <button
                        type="button"
                        onClick={() =>
                          dispatch({
                            type: "REGRANT_SAF_FOLDER",
                            folderId: folder.id,
                          })
                        }
                        className="h-8 px-3 rounded-lg bg-[var(--preet-accent)] text-[var(--preet-on-accent)] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Re-grant Access</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          dispatch({
                            type: "SIMULATE_SAF_REVOKE",
                            folderId: folder.id,
                          })
                        }
                        className="h-8 px-3 rounded-lg bg-[var(--preet-elevated)] border border-[var(--preet-border)] text-xs font-medium text-[var(--preet-ink-middle)] flex items-center gap-1.5 cursor-pointer"
                      >
                        <ShieldAlert className="w-3.5 h-3.5" />
                        <span>Simulate SAF Revoke</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() =>
                        dispatch({
                          type: "PROMPT_REMOVE_FOLDER",
                          folderId: folder.id,
                        })
                      }
                      aria-label={`Remove folder ${folder.displayName}`}
                      className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--preet-ink-distant)] hover:text-[var(--preet-destructive)] hover:bg-[var(--preet-elevated)] cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function CollectionDetailScreen({ state, theme, dispatch }: ScreenProps) {
  const collection =
    state.collections.find((c) => c.id === state.selectedCollectionId) ??
    state.collections[0];
  const tracks = collection.trackIds
    .map((id) => state.tracks.find((t) => t.id === id))
    .filter((t): t is NonNullable<typeof t> => Boolean(t));

  return (
    <div className="max-w-5xl mx-auto px-4 md:px-8 py-6 pb-36 md:pb-28 flex flex-col gap-6">
      <button
        type="button"
        onClick={() => dispatch({ type: "NAVIGATE", route: "library" })}
        className="self-start flex items-center gap-2 text-xs font-semibold text-[var(--preet-ink-middle)] hover:text-[var(--preet-ink-active)] cursor-pointer"
      >
        <ArrowLeft className="w-4 h-4" />
        <span>Back to Library</span>
      </button>

      <div className="preet-tile-solid rounded-2xl p-6 flex flex-col sm:flex-row items-start sm:items-end gap-6">
        <div className="w-40 shrink-0">
          <ArtworkTile
            paletteId={collection.paletteId}
            polarity={theme.polarity}
            glyph={collection.title.slice(0, 2)}
            alt={collection.title}
            size="lg"
          />
        </div>
        <div className="flex-1 min-w-0 flex flex-col gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-[var(--preet-accent)]">
            {collection.kind} · {collection.year}
          </span>
          <h1 className="text-3xl font-bold text-[var(--preet-ink-active)] leading-tight">
            {collection.title}
          </h1>
          <p className="text-sm text-[var(--preet-ink-middle)]">
            {collection.subtitle} · {tracks.length} tracks
          </p>
          <div className="flex flex-wrap items-center gap-2 pt-2">
            <button
              type="button"
              onClick={() =>
                dispatch({
                  type: "PLAY_COLLECTION",
                  collectionId: collection.id,
                })
              }
              className="h-10 px-5 rounded-xl bg-[var(--preet-accent)] text-[var(--preet-on-accent)] text-sm font-semibold flex items-center gap-2 cursor-pointer"
            >
              <Play className="w-4 h-4 fill-current" />
              <span>Play All</span>
            </button>
            <button
              type="button"
              onClick={() =>
                dispatch({
                  type: "PLAY_COLLECTION",
                  collectionId: collection.id,
                  shuffle: true,
                })
              }
              className="h-10 px-4 rounded-xl bg-[var(--preet-elevated)] border border-[var(--preet-border)] text-sm font-medium text-[var(--preet-ink-active)] flex items-center gap-2 cursor-pointer"
            >
              <Shuffle className="w-4 h-4" />
              <span>Shuffle</span>
            </button>
          </div>
        </div>
      </div>

      <div className="preet-tile-solid rounded-2xl divide-y divide-[var(--preet-border)] overflow-hidden">
        {tracks.map((track, idx) => (
          <div
            key={track.id}
            className="preet-row-solid px-4 py-3 flex items-center justify-between gap-3"
          >
            <button
              type="button"
              onClick={() =>
                dispatch({ type: "PLAY_TRACK", trackId: track.id })
              }
              className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
            >
              <span className="w-6 text-xs font-mono text-[var(--preet-ink-distant)] text-center">
                {idx + 1}
              </span>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-[var(--preet-ink-active)] truncate">
                  {track.title}
                </div>
                <div className="text-xs text-[var(--preet-ink-middle)] truncate">
                  {track.artist}
                </div>
              </div>
            </button>
            <div className="flex items-center gap-2">
              <span className="text-xs font-mono text-[var(--preet-ink-distant)]">
                {formatTimeMs(track.durationMs)}
              </span>
              <button
                type="button"
                onClick={() =>
                  dispatch({ type: "QUEUE_ADD", trackId: track.id })
                }
                aria-label={`Add ${track.title} to queue`}
                className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--preet-ink-middle)] hover:bg-[var(--preet-elevated)] cursor-pointer"
              >
                <ListPlus className="w-4 h-4" />
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
