import { ArrowDown, ArrowUp, Trash2, X } from "lucide-react";
import { useState } from "react";
import {
  computeLyricView,
  formatTimeMs,
  getActiveTrack,
  type AppAction,
  type AppState,
} from "../../clients/nsh_desktop/src/state";
import type { ResolvedTheme } from "../../clients/nsh_desktop/src/themes";
import { ArtworkTile } from "./ArtworkTile";

interface RightRailProps {
  state: AppState;
  theme: ResolvedTheme;
  dispatch: (action: AppAction) => void;
}

export function RightRail({ state, theme, dispatch }: RightRailProps) {
  const [tab, setTab] = useState<"queue" | "lyrics">("queue");
  const activeTrack = getActiveTrack(state);
  const lyricView = computeLyricView(
    activeTrack,
    state.positionMs,
    state.lyricsManualScrollOffsetRatio,
    state.lyricsManualScrollMsRemaining,
  );

  if (!state.queueOpen) return null;

  return (
    <aside
      aria-label="Up Next and Synced Lyrics rail"
      className="hidden lg:flex flex-col w-[340px] shrink-0 h-full preet-glass-queue pb-[96px] z-20"
    >
      {/* Header Tabs */}
      <div className="px-4 h-14 border-b border-[var(--preet-border)] flex items-center justify-between gap-2 shrink-0">
        <div role="tablist" className="flex items-center gap-1">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "queue"}
            onClick={() => setTab("queue")}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
              tab === "queue"
                ? "bg-[var(--preet-accent)] text-[var(--preet-on-accent)]"
                : "text-[var(--preet-ink-middle)] hover:text-[var(--preet-ink-active)]"
            }`}
          >
            Up Next ({state.queue.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "lyrics"}
            onClick={() => setTab("lyrics")}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
              tab === "lyrics"
                ? "bg-[var(--preet-accent)] text-[var(--preet-on-accent)]"
                : "text-[var(--preet-ink-middle)] hover:text-[var(--preet-ink-active)]"
            }`}
          >
            Lyrics
          </button>
        </div>

        <button
          type="button"
          onClick={() => dispatch({ type: "TOGGLE_QUEUE", open: false })}
          aria-label="Close right rail"
          className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--preet-ink-distant)] hover:text-[var(--preet-ink-active)] hover:bg-[var(--preet-elevated)] cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Content */}
      {tab === "queue" ? (
        <div className="flex-1 overflow-y-auto px-3 py-3 flex flex-col gap-3">
          {/* Now Playing Item */}
          <div>
            <div className="px-2 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--preet-ink-distant)]">
              Now Playing
            </div>
            <div className="preet-tile-solid rounded-xl p-2.5 flex items-center gap-3">
              <ArtworkTile
                paletteId={activeTrack.paletteId}
                polarity={theme.polarity}
                glyph={activeTrack.artworkGlyph}
                alt={activeTrack.title}
                size="xs"
              />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-[var(--preet-accent)] truncate">
                  {activeTrack.title}
                </div>
                <div className="text-xs text-[var(--preet-ink-middle)] truncate">
                  {activeTrack.artist}
                </div>
              </div>
              <span className="text-xs font-mono text-[var(--preet-ink-distant)]">
                {formatTimeMs(activeTrack.durationMs)}
              </span>
            </div>
          </div>

          {/* Up Next Queue List */}
          <div className="flex-1">
            <div className="px-2 pb-1.5 flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--preet-ink-distant)]">
                Next in Queue
              </span>
              {state.queue.length > 0 ? (
                <button
                  type="button"
                  onClick={() => dispatch({ type: "QUEUE_CLEAR" })}
                  className="text-xs text-[var(--preet-ink-distant)] hover:text-[var(--preet-destructive)] cursor-pointer"
                >
                  Clear
                </button>
              ) : null}
            </div>

            {state.queue.length === 0 ? (
              <div className="px-3 py-6 text-center text-xs text-[var(--preet-ink-distant)]">
                Queue is empty. Add any track from Home, Search, or Library.
              </div>
            ) : (
              <div className="flex flex-col gap-1">
                {state.queue.map((entry, idx) => {
                  const track = state.tracks.find((t) => t.id === entry.trackId);
                  if (!track) return null;
                  return (
                    <div
                      key={entry.instanceId}
                      className="preet-row-solid rounded-xl px-2 py-2 flex items-center gap-2.5 group"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          dispatch({ type: "PLAY_TRACK", trackId: track.id })
                        }
                        className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <ArtworkTile
                          paletteId={track.paletteId}
                          polarity={theme.polarity}
                          glyph={track.artworkGlyph}
                          alt={track.title}
                          size="xs"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-medium text-[var(--preet-ink-active)] truncate">
                            {track.title}
                          </div>
                          <div className="text-xs text-[var(--preet-ink-middle)] truncate">
                            {track.artist}
                          </div>
                        </div>
                      </button>

                      <div className="flex items-center gap-0.5">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() =>
                            dispatch({
                              type: "QUEUE_MOVE",
                              instanceId: entry.instanceId,
                              direction: "up",
                            })
                          }
                          aria-label={`Move ${track.title} up`}
                          className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--preet-ink-distant)] hover:text-[var(--preet-ink-active)] disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === state.queue.length - 1}
                          onClick={() =>
                            dispatch({
                              type: "QUEUE_MOVE",
                              instanceId: entry.instanceId,
                              direction: "down",
                            })
                          }
                          aria-label={`Move ${track.title} down`}
                          className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--preet-ink-distant)] hover:text-[var(--preet-ink-active)] disabled:opacity-30 cursor-pointer"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            dispatch({
                              type: "QUEUE_REMOVE",
                              instanceId: entry.instanceId,
                            })
                          }
                          aria-label={`Remove ${track.title} from queue`}
                          className="w-7 h-7 rounded-md flex items-center justify-center text-[var(--preet-ink-distant)] hover:text-[var(--preet-destructive)] cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      ) : (
        /* Sidecar Whole-Word Devanagari-Safe Solid InkRamp Lyrics */
        <div className="flex-1 overflow-y-auto px-5 py-4 flex flex-col gap-4">
          {lyricView.lines.map((item) => {
            const inkClass =
              item.inkRole === "active"
                ? "text-[var(--preet-ink-active)] font-bold"
                : item.inkRole === "near"
                  ? "text-[var(--preet-ink-near)] font-semibold"
                  : item.inkRole === "middle"
                    ? "text-[var(--preet-ink-middle)] font-medium"
                    : "text-[var(--preet-ink-distant)] font-medium";

            return (
              <button
                key={item.line.id}
                type="button"
                onClick={() =>
                  dispatch({ type: "SEEK_MS", positionMs: item.line.startMs })
                }
                className="text-left rounded-lg p-1.5 -mx-1.5 hover:bg-[var(--preet-elevated)] transition-colors cursor-pointer"
              >
                <div className={`text-[18px] leading-[1.55] ${inkClass}`}>
                  {item.inkRole === "active"
                    ? item.line.words.map((word, wIdx) => {
                        const isLit =
                          item.activeWordIndex !== null &&
                          wIdx <= item.activeWordIndex;
                        return (
                          <span
                            key={`${item.line.id}-w-${wIdx}`}
                            className={
                              isLit
                                ? "text-[var(--preet-accent)]"
                                : "text-[var(--preet-ink-active)]"
                            }
                          >
                            {word.text}
                            {wIdx < item.line.words.length - 1 ? " " : ""}
                          </span>
                        );
                      })
                    : item.line.text}
                </div>
                {state.lyricsShowTranslation && item.line.translation ? (
                  <div className="text-xs leading-[1.45] text-[var(--preet-ink-distant)] mt-1">
                    {item.line.translation}
                  </div>
                ) : null}
              </button>
            );
          })}
        </div>
      )}
    </aside>
  );
}
