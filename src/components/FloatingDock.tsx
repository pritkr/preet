import {
  ListMusic,
  MicVocal,
  Pause,
  Play,
  Repeat,
  Repeat1,
  ShieldAlert,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from "lucide-react";
import {
  formatTimeMs,
  getActiveTrack,
  type AppAction,
  type AppState,
} from "../../clients/nsh_desktop/src/state";
import type { ResolvedTheme } from "../../clients/nsh_desktop/src/themes";
import { ArtworkTile } from "./ArtworkTile";

interface FloatingDockProps {
  state: AppState;
  theme: ResolvedTheme;
  dispatch: (action: AppAction) => void;
}

export function FloatingDock({ state, theme, dispatch }: FloatingDockProps) {
  const track = getActiveTrack(state);
  const progressPct =
    track.durationMs > 0
      ? Math.min(100, (state.positionMs / track.durationMs) * 100)
      : 0;
  const isBoosted = state.volumePct > 100;
  const isMuted = state.volumePct === 0;

  return (
    <div
      data-testid="floating-dock"
      className="fixed bottom-[72px] md:bottom-3 left-2.5 right-2.5 md:left-[248px] md:right-4 preet-glass-dock rounded-[20px] md:rounded-[22px] overflow-hidden z-30 shadow-lg"
    >
      {/* Top Edge Scrubber */}
      <div className="relative h-1 w-full bg-[var(--preet-border)]">
        <div
          className="h-full bg-[var(--preet-accent)] transition-[width] duration-150"
          style={{ width: `${progressPct}%` }}
        />
        <input
          type="range"
          min={0}
          max={track.durationMs}
          step={500}
          value={state.positionMs}
          aria-label="Seek playback position"
          onChange={(e) =>
            dispatch({ type: "SEEK_MS", positionMs: Number(e.target.value) })
          }
          className="absolute -top-1 left-0 w-full h-3.5 opacity-0 cursor-pointer"
        />
      </div>

      {/* Main Dock Row */}
      <div className="px-3 md:px-5 h-[68px] flex items-center justify-between gap-3">
        {/* Track Info Button -> Now Playing */}
        <button
          type="button"
          onClick={() => dispatch({ type: "NAVIGATE", route: "now_playing" })}
          aria-label={`Open Now Playing for ${track.title}`}
          className="flex items-center gap-3 min-w-0 w-[180px] sm:w-[240px] text-left rounded-xl p-1 -ml-1 hover:bg-[var(--preet-elevated)] transition-colors cursor-pointer"
        >
          <ArtworkTile
            paletteId={track.paletteId}
            polarity={theme.polarity}
            glyph={track.artworkGlyph}
            alt={track.title}
            size="sm"
          />
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold text-[var(--preet-ink-active)] truncate">
              {track.title}
            </div>
            <div className="text-xs text-[var(--preet-ink-middle)] truncate">
              {track.artist}
            </div>
          </div>
        </button>

        {/* Center Transport Controls */}
        <div className="flex items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={() => dispatch({ type: "TOGGLE_SHUFFLE" })}
            aria-label={state.shuffle ? "Disable shuffle" : "Enable shuffle"}
            aria-pressed={state.shuffle}
            className={`hidden sm:flex w-9 h-9 rounded-lg items-center justify-center transition-colors cursor-pointer ${
              state.shuffle
                ? "text-[var(--preet-accent)] bg-[var(--preet-elevated)]"
                : "text-[var(--preet-ink-middle)] hover:text-[var(--preet-ink-active)]"
            }`}
          >
            <Shuffle className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => dispatch({ type: "PREV_TRACK" })}
            aria-label="Previous track"
            className="w-9 h-9 rounded-lg flex items-center justify-center text-[var(--preet-ink-near)] hover:bg-[var(--preet-elevated)] transition-colors cursor-pointer"
          >
            <SkipBack className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => dispatch({ type: "TOGGLE_PLAY" })}
            aria-label={state.playing ? "Pause playback" : "Play track"}
            className="w-10 h-10 rounded-full bg-[var(--preet-accent)] text-[var(--preet-on-accent)] flex items-center justify-center hover:opacity-90 transition-opacity cursor-pointer"
          >
            {state.playing ? (
              <Pause className="w-5 h-5 fill-current" />
            ) : (
              <Play className="w-5 h-5 fill-current ml-0.5" />
            )}
          </button>

          <button
            type="button"
            onClick={() => dispatch({ type: "NEXT_TRACK" })}
            aria-label="Next track"
            className="w-9 h-9 rounded-lg flex items-center justify-center text-[var(--preet-ink-near)] hover:bg-[var(--preet-elevated)] transition-colors cursor-pointer"
          >
            <SkipForward className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => dispatch({ type: "CYCLE_REPEAT" })}
            aria-label={`Repeat mode: ${state.repeat}`}
            className={`hidden sm:flex w-9 h-9 rounded-lg items-center justify-center transition-colors cursor-pointer ${
              state.repeat !== "off"
                ? "text-[var(--preet-accent)] bg-[var(--preet-elevated)]"
                : "text-[var(--preet-ink-middle)] hover:text-[var(--preet-ink-active)]"
            }`}
          >
            {state.repeat === "one" ? (
              <Repeat1 className="w-4 h-4" />
            ) : (
              <Repeat className="w-4 h-4" />
            )}
          </button>

          <span className="hidden lg:inline-block ml-2 text-xs font-mono text-[var(--preet-ink-distant)] tabular-nums">
            {formatTimeMs(state.positionMs)} / {formatTimeMs(track.durationMs)}
          </span>
        </div>

        {/* Right: Lyrics, Queue & 0-200% Safe Boost Volume */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => dispatch({ type: "NAVIGATE", route: "lyrics" })}
            aria-label="Open synced lyrics"
            className={`hidden sm:flex w-9 h-9 rounded-lg items-center justify-center transition-colors cursor-pointer ${
              state.route === "lyrics"
                ? "text-[var(--preet-accent)] bg-[var(--preet-elevated)]"
                : "text-[var(--preet-ink-middle)] hover:text-[var(--preet-ink-active)]"
            }`}
          >
            <MicVocal className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => dispatch({ type: "TOGGLE_QUEUE" })}
            aria-label="Toggle Up Next queue"
            className={`hidden sm:flex w-9 h-9 rounded-lg items-center justify-center transition-colors cursor-pointer ${
              state.queueOpen
                ? "text-[var(--preet-accent)] bg-[var(--preet-elevated)]"
                : "text-[var(--preet-ink-middle)] hover:text-[var(--preet-ink-active)]"
            }`}
          >
            <ListMusic className="w-4 h-4" />
          </button>

          {/* 0-200% Safe Volume Boost Cluster */}
          <div className="hidden md:flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-[var(--preet-surface)] border border-[var(--preet-border)]">
            <button
              type="button"
              onClick={() =>
                dispatch({ type: "SET_VOLUME", pct: isMuted ? 100 : 0 })
              }
              aria-label={isMuted ? "Unmute volume" : "Mute volume"}
              className="text-[var(--preet-ink-middle)] hover:text-[var(--preet-ink-active)] cursor-pointer"
            >
              {isMuted ? (
                <VolumeX className="w-4 h-4" />
              ) : (
                <Volume2 className="w-4 h-4" />
              )}
            </button>

            <div className="relative flex items-center w-24">
              {/* 100% Unity Detent Marker */}
              <span
                aria-hidden="true"
                className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[2px] h-3 bg-[var(--preet-ink-distant)] pointer-events-none"
              />
              <input
                type="range"
                min={0}
                max={200}
                step={5}
                value={state.volumePct}
                aria-label="Volume boost 0 to 200 percent"
                onChange={(e) =>
                  dispatch({ type: "SET_VOLUME", pct: Number(e.target.value) })
                }
                className="preet-slider w-full relative z-10"
              />
            </div>

            <button
              type="button"
              onClick={() => dispatch({ type: "RESET_VOLUME_UNITY" })}
              aria-label={`Volume ${state.volumePct} percent, click to reset to 100 percent`}
              title="Reset to 100% unity gain"
              className={`min-w-[44px] text-right font-mono text-xs font-semibold tabular-nums cursor-pointer ${
                isBoosted
                  ? "text-[var(--preet-status-warning)]"
                  : "text-[var(--preet-ink-near)]"
              }`}
            >
              {state.volumePct}%
            </button>

            {isBoosted ? (
              <span
                title="4x oversampled -1.0 dBTP limiter active"
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--preet-elevated)] text-[10px] font-mono text-[var(--preet-status-warning)] border border-[var(--preet-border)]"
              >
                <ShieldAlert className="w-3 h-3" />
                -{state.limiterGrDb.toFixed(1)}dB
              </span>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
