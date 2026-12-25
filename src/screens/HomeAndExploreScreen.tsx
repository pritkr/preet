import { Disc3, Download, ListPlus, MicVocal, Play, Shuffle } from "lucide-react";
import { useEffect, useState } from "react";
import {
  formatTimeMs,
  getActiveTrack,
  type AppAction,
  type AppState,
} from "../../clients/nsh_desktop/src/state";
import type { ResolvedTheme } from "../../clients/nsh_desktop/src/themes";
import type { YtMusicExploreSection } from "../../clients/nsh_desktop/src/ytmusic_live";
import { ArtworkTile } from "../components/ArtworkTile";

interface HomeAndExploreScreenProps {
  state: AppState;
  theme: ResolvedTheme;
  dispatch: (action: AppAction) => void;
}

export function HomeAndExploreScreen({
  state,
  theme,
  dispatch,
}: HomeAndExploreScreenProps) {
  const activeTrack = getActiveTrack(state);
  const [liveSections, setLiveSections] = useState<YtMusicExploreSection[]>([]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/ytmusic/explore")
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { ok?: boolean; sections?: YtMusicExploreSection[] } | null) => {
        if (!cancelled && data?.ok && Array.isArray(data.sections)) {
          setLiveSections(data.sections.slice(0, 2));
        }
      })
      .catch(() => {
        // Offline / rate-limited — local library stays front and center cleanly.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="max-w-6xl mx-auto px-4 md:px-8 py-6 pb-36 md:pb-28 flex flex-col gap-8">
      {/* Editorial Hero Banner */}
      <section className="preet-tile-solid rounded-2xl p-4 sm:p-5 md:p-6 flex flex-col md:flex-row items-start md:items-center justify-between gap-4 md:gap-5 overflow-hidden">
        <div className="flex items-center gap-3.5 sm:gap-4 min-w-0 w-full flex-1">
          <ArtworkTile
            paletteId={activeTrack.paletteId}
            polarity={theme.polarity}
            glyph={activeTrack.artworkGlyph}
            alt={activeTrack.title}
            size="md"
          />
          <div className="min-w-0 flex-1">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--preet-accent)]">
              Continue Listening
            </div>
            <h1 className="text-lg sm:text-2xl md:text-[28px] font-bold tracking-tight text-[var(--preet-ink-active)] leading-tight truncate mt-0.5">
              {activeTrack.title}
            </h1>
            <p className="text-xs sm:text-sm text-[var(--preet-ink-middle)] truncate mt-0.5">
              {activeTrack.artist} · {activeTrack.albumTitle}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => dispatch({ type: "NAVIGATE", route: "now_playing" })}
            className="h-10 px-4 rounded-xl bg-[var(--preet-accent)] text-[var(--preet-on-accent)] text-sm font-semibold flex items-center gap-2 hover:opacity-90 cursor-pointer"
          >
            <Disc3 className="w-4 h-4" />
            <span>Open Theater</span>
          </button>
          <button
            type="button"
            onClick={() => dispatch({ type: "NAVIGATE", route: "lyrics" })}
            className="h-10 px-4 rounded-xl bg-[var(--preet-elevated)] border border-[var(--preet-border)] text-sm font-medium text-[var(--preet-ink-active)] hover:opacity-90 flex items-center gap-2 cursor-pointer"
          >
            <MicVocal className="w-4 h-4 text-[var(--preet-accent)]" />
            <span>Synced Lyrics</span>
          </button>
        </div>
      </section>

      {/* Curated Collections Grid (Album Tiles: Zero Blur) */}
      <section className="flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-bold text-[var(--preet-ink-active)] tracking-tight">
            Albums &amp; Playlists
          </h2>
          <button
            type="button"
            onClick={() => dispatch({ type: "NAVIGATE", route: "library" })}
            className="text-xs font-semibold text-[var(--preet-accent)] hover:underline cursor-pointer"
          >
            View Library
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
          {state.collections.map((col) => (
            <div
              key={col.id}
              className="preet-tile-solid rounded-2xl p-3 flex flex-col gap-3 transition-colors hover:bg-[var(--preet-elevated)]"
            >
              <button
                type="button"
                onClick={() =>
                  dispatch({ type: "OPEN_COLLECTION", collectionId: col.id })
                }
                aria-label={`Open ${col.title}`}
                className="text-left flex flex-col gap-3 cursor-pointer"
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

              <div className="flex items-center justify-between pt-1 border-t border-[var(--preet-border)]">
                <span className="text-[11px] font-medium text-[var(--preet-ink-distant)]">
                  {col.year}
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() =>
                      dispatch({
                        type: "PLAY_COLLECTION",
                        collectionId: col.id,
                        shuffle: true,
                      })
                    }
                    aria-label={`Shuffle ${col.title}`}
                    className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--preet-ink-middle)] hover:text-[var(--preet-ink-active)] hover:bg-[var(--preet-surface)] cursor-pointer"
                  >
                    <Shuffle className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      dispatch({
                        type: "PLAY_COLLECTION",
                        collectionId: col.id,
                      })
                    }
                    aria-label={`Play ${col.title}`}
                    className="w-8 h-8 rounded-lg bg-[var(--preet-accent)] text-[var(--preet-on-accent)] flex items-center justify-center hover:opacity-90 cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Quick Picks Track List (Virtual Rows: Zero Blur) */}
      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h2 className="text-xl font-bold text-[var(--preet-ink-active)] tracking-tight">
            Quick Picks · Local &amp; Synced Lyrics
          </h2>
          <span className="text-xs text-[var(--preet-ink-distant)]">
            {state.tracks.length} tracks
          </span>
        </div>

        <div className="preet-tile-solid rounded-2xl divide-y divide-[var(--preet-border)] overflow-hidden">
          {state.tracks.map((track) => {
            const isCurrent = track.id === state.currentTrackId;
            return (
              <div
                key={track.id}
                className="preet-row-solid px-4 py-3 flex items-center justify-between gap-3"
              >
                <button
                  type="button"
                  onClick={() =>
                    dispatch({ type: "PLAY_TRACK", trackId: track.id })
                  }
                  aria-label={`Play ${track.title} by ${track.artist}`}
                  className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
                >
                  <ArtworkTile
                    paletteId={track.paletteId}
                    polarity={theme.polarity}
                    glyph={track.artworkGlyph}
                    alt={track.title}
                    size="xs"
                  />
                  <div className="min-w-0 flex-1">
                    <div
                      className={`text-sm font-semibold truncate ${
                        isCurrent
                          ? "text-[var(--preet-accent)]"
                          : "text-[var(--preet-ink-active)]"
                      }`}
                    >
                      {track.title}
                    </div>
                    <div className="text-xs text-[var(--preet-ink-middle)] truncate">
                      {track.artist} · {track.albumTitle}
                    </div>
                  </div>
                </button>

                <div className="flex items-center gap-2 shrink-0">
                  {track.hasSidecarLrc ? (
                    <span className="hidden sm:inline-block px-2 py-0.5 rounded-md bg-[var(--preet-elevated)] border border-[var(--preet-border)] text-[11px] font-medium text-[var(--preet-ink-near)]">
                      LRC
                    </span>
                  ) : null}
                  <span className="text-xs font-mono text-[var(--preet-ink-distant)] tabular-nums w-11 text-right">
                    {formatTimeMs(track.durationMs)}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      dispatch({ type: "QUEUE_ADD", trackId: track.id })
                    }
                    aria-label={`Add ${track.title} to queue`}
                    className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--preet-ink-middle)] hover:text-[var(--preet-ink-active)] hover:bg-[var(--preet-elevated)] cursor-pointer"
                  >
                    <ListPlus className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      dispatch({ type: "PIN_OFFLINE_TRACK", trackId: track.id })
                    }
                    aria-label={`Pin ${track.title} offline`}
                    className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--preet-ink-middle)] hover:text-[var(--preet-ink-active)] hover:bg-[var(--preet-elevated)] cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Live YouTube Music Explore Shelves (when reachable via server proxy) */}
      {liveSections.map((section) => (
        <section key={section.title} className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-bold text-[var(--preet-ink-active)] tracking-tight">
              {section.title}
            </h2>
            <span className="text-xs text-[var(--preet-ink-distant)]">
              YouTube Music Live
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
            {section.items.slice(0, 4).map((item) => (
              <div
                key={item.id}
                className="preet-tile-solid rounded-2xl p-3 flex flex-col gap-2.5"
              >
                <ArtworkTile
                  paletteId="cobalt"
                  polarity={theme.polarity}
                  glyph={item.title.slice(0, 2)}
                  thumbnailUrl={item.thumbnailUrl}
                  alt={item.title}
                  size="lg"
                />
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-[var(--preet-ink-active)] truncate">
                    {item.title}
                  </div>
                  <div className="text-xs text-[var(--preet-ink-middle)] truncate mt-0.5">
                    {item.subtitle || item.kind}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
