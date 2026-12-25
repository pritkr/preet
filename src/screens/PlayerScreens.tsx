import {
  ArrowLeft,
  Captions,
  FastForward,
  Languages,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Rewind,
  RotateCcw,
  Shuffle,
  SkipBack,
  SkipForward,
  Tv,
} from "lucide-react";
import { useState } from "react";
import { SAMPLE_VIDEO_WATCH } from "../../clients/nsh_desktop/src/fixtures";
import {
  computeLyricView,
  formatTimeMs,
  getActiveTrack,
  type AppAction,
  type AppState,
} from "../../clients/nsh_desktop/src/state";
import type { ResolvedTheme } from "../../clients/nsh_desktop/src/themes";
import { ArtworkTile } from "../components/ArtworkTile";

interface PlayerScreenProps {
  state: AppState;
  theme: ResolvedTheme;
  dispatch: (action: AppAction) => void;
}

export function NowPlayingScreen({ state, theme, dispatch }: PlayerScreenProps) {
  const [rightTab, setRightTab] = useState<"lyrics" | "up_next">("lyrics");
  const track = getActiveTrack(state);
  const lyricView = computeLyricView(
    track,
    state.positionMs,
    state.lyricsManualScrollOffsetRatio,
    state.lyricsManualScrollMsRemaining,
  );

  return (
    <div className="relative min-h-full overflow-hidden">
      {/* Immersive Artwork-Reactive Kawarp Backdrop */}
      <div
        aria-hidden="true"
        className={`absolute inset-0 pointer-events-none ${
          !state.reducedMotion && theme.customizer.immersive.bg_mode === "Kawarp"
            ? "preet-kawarp-animated"
            : ""
        }`}
        style={{ background: theme.immersiveBackdrop }}
      />

      <div className="relative z-10 max-w-6xl mx-auto px-4 md:px-8 py-8 pb-36 md:pb-28 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left Stage: Artwork + Transport */}
        <section className="lg:col-span-5 flex flex-col items-center text-center gap-5">
          <ArtworkTile
            paletteId={track.paletteId}
            polarity={theme.polarity}
            glyph={track.artworkGlyph}
            alt={track.title}
            size="stage"
            className="shadow-2xl"
          />

          <div className="w-full max-w-sm">
            <h1 className="text-2xl font-bold text-[var(--preet-ink-active)] leading-snug">
              {track.title}
            </h1>
            <p className="text-sm text-[var(--preet-ink-near)] mt-1">
              {track.artist} · {track.albumTitle}
            </p>
          </div>

          {/* Seek Slider + -10s/+10s */}
          <div className="w-full max-w-sm flex flex-col gap-2">
            <input
              type="range"
              min={0}
              max={track.durationMs}
              step={500}
              value={state.positionMs}
              aria-label="Now Playing seek scrubber"
              onChange={(e) =>
                dispatch({
                  type: "SEEK_MS",
                  positionMs: Number(e.target.value),
                })
              }
              className="preet-slider w-full"
            />
            <div className="flex items-center justify-between text-xs font-mono text-[var(--preet-ink-near)]">
              <span>{formatTimeMs(state.positionMs)}</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    dispatch({
                      type: "SEEK_MS",
                      positionMs: state.positionMs - 10_000,
                    })
                  }
                  aria-label="Rewind 10 seconds"
                  className="px-2 py-0.5 rounded-md bg-[var(--preet-surface)] border border-[var(--preet-border)] text-[11px] flex items-center gap-1 cursor-pointer"
                >
                  <Rewind className="w-3 h-3" />
                  -10s
                </button>
                <button
                  type="button"
                  onClick={() =>
                    dispatch({
                      type: "SEEK_MS",
                      positionMs: state.positionMs + 10_000,
                    })
                  }
                  aria-label="Forward 10 seconds"
                  className="px-2 py-0.5 rounded-md bg-[var(--preet-surface)] border border-[var(--preet-border)] text-[11px] flex items-center gap-1 cursor-pointer"
                >
                  +10s
                  <FastForward className="w-3 h-3" />
                </button>
              </div>
              <span>{formatTimeMs(track.durationMs)}</span>
            </div>
          </div>

          {/* Transport Cluster */}
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => dispatch({ type: "TOGGLE_SHUFFLE" })}
              aria-label="Toggle shuffle"
              className={`w-10 h-10 rounded-xl flex items-center justify-center cursor-pointer ${
                state.shuffle
                  ? "bg-[var(--preet-elevated)] text-[var(--preet-accent)]"
                  : "text-[var(--preet-ink-near)] hover:bg-[var(--preet-surface)]"
              }`}
            >
              <Shuffle className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => dispatch({ type: "PREV_TRACK" })}
              aria-label="Previous track"
              className="w-11 h-11 rounded-xl flex items-center justify-center text-[var(--preet-ink-active)] hover:bg-[var(--preet-surface)] cursor-pointer"
            >
              <SkipBack className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => dispatch({ type: "TOGGLE_PLAY" })}
              aria-label={state.playing ? "Pause" : "Play"}
              className="w-14 h-14 rounded-full bg-[var(--preet-accent)] text-[var(--preet-on-accent)] flex items-center justify-center shadow-lg hover:opacity-90 cursor-pointer"
            >
              {state.playing ? (
                <Pause className="w-6 h-6 fill-current" />
              ) : (
                <Play className="w-6 h-6 fill-current ml-0.5" />
              )}
            </button>
            <button
              type="button"
              onClick={() => dispatch({ type: "NEXT_TRACK" })}
              aria-label="Next track"
              className="w-11 h-11 rounded-xl flex items-center justify-center text-[var(--preet-ink-active)] hover:bg-[var(--preet-surface)] cursor-pointer"
            >
              <SkipForward className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => dispatch({ type: "CYCLE_REPEAT" })}
              aria-label={`Cycle repeat mode (${state.repeat})`}
              className={`w-10 h-10 rounded-xl flex items-center justify-center cursor-pointer ${
                state.repeat !== "off"
                  ? "bg-[var(--preet-elevated)] text-[var(--preet-accent)]"
                  : "text-[var(--preet-ink-near)] hover:bg-[var(--preet-surface)]"
              }`}
            >
              {state.repeat === "one" ? (
                <Repeat1 className="w-4 h-4" />
              ) : (
                <Repeat className="w-4 h-4" />
              )}
            </button>
          </div>

          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() =>
                dispatch({
                  type: "TRIGGER_SPONSORBLOCK_SKIP",
                  skipToMs: Math.min(track.durationMs, state.positionMs + 15_000),
                })
              }
              className="px-3 py-1.5 rounded-xl bg-[var(--preet-surface)] border border-[var(--preet-border)] text-xs font-medium text-[var(--preet-ink-near)] cursor-pointer"
            >
              Skip Non-Music Intro
            </button>
            <button
              type="button"
              onClick={() => dispatch({ type: "ENTER_VIDEO_WATCH" })}
              className="px-3 py-1.5 rounded-xl bg-[var(--preet-surface)] border border-[var(--preet-border)] text-xs font-medium text-[var(--preet-ink-near)] flex items-center gap-1.5 cursor-pointer"
            >
              <Tv className="w-3.5 h-3.5" />
              <span>Watch Video</span>
            </button>
          </div>
        </section>

        {/* Right Split Panel: Solid 100%-Opacity Synced Lyrics or Up Next */}
        <section className="lg:col-span-7 flex flex-col gap-4">
          <div className="flex items-center justify-between gap-2">
            <div role="tablist" className="flex items-center gap-1.5">
              <button
                type="button"
                role="tab"
                aria-selected={rightTab === "lyrics"}
                onClick={() => setRightTab("lyrics")}
                className={`px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer ${
                  rightTab === "lyrics"
                    ? "bg-[var(--preet-accent)] text-[var(--preet-on-accent)]"
                    : "bg-[var(--preet-surface)] text-[var(--preet-ink-near)] border border-[var(--preet-border)]"
                }`}
              >
                Synced Lyrics
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={rightTab === "up_next"}
                onClick={() => setRightTab("up_next")}
                className={`px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer ${
                  rightTab === "up_next"
                    ? "bg-[var(--preet-accent)] text-[var(--preet-on-accent)]"
                    : "bg-[var(--preet-surface)] text-[var(--preet-ink-near)] border border-[var(--preet-border)]"
                }`}
              >
                Up Next ({state.queue.length})
              </button>
            </div>

            {rightTab === "lyrics" ? (
              <button
                type="button"
                onClick={() => dispatch({ type: "LYRICS_TOGGLE_TRANSLATION" })}
                className="h-8 px-3 rounded-xl bg-[var(--preet-surface)] border border-[var(--preet-border)] text-xs font-medium text-[var(--preet-ink-near)] flex items-center gap-1.5 cursor-pointer"
              >
                <Languages className="w-3.5 h-3.5" />
                <span>
                  {state.lyricsShowTranslation ? "Hide Translation" : "Show Translation"}
                </span>
              </button>
            ) : null}
          </div>

          {rightTab === "lyrics" ? (
            <div className="flex flex-col gap-5 py-2">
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
                      dispatch({
                        type: "SEEK_MS",
                        positionMs: item.line.startMs,
                      })
                    }
                    className="text-left rounded-xl p-2 -mx-2 hover:bg-[var(--preet-surface)] transition-colors cursor-pointer"
                  >
                    <div className={`text-2xl sm:text-[28px] leading-[1.52] ${inkClass}`}>
                      {item.inkRole === "active"
                        ? item.line.words.map((word, wIdx) => {
                            const lit =
                              item.activeWordIndex !== null &&
                              wIdx <= item.activeWordIndex;
                            return (
                              <span
                                key={`${item.line.id}-${wIdx}`}
                                className={
                                  lit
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
                      <div className="text-sm leading-[1.5] text-[var(--preet-ink-middle)] mt-1">
                        {item.line.translation}
                      </div>
                    ) : null}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="preet-tile-solid rounded-2xl divide-y divide-[var(--preet-border)] overflow-hidden">
              {state.queue.length === 0 ? (
                <div className="p-6 text-center text-sm text-[var(--preet-ink-middle)]">
                  Queue is empty.
                </div>
              ) : (
                state.queue.map((entry) => {
                  const tr = state.tracks.find((t) => t.id === entry.trackId);
                  if (!tr) return null;
                  return (
                    <button
                      key={entry.instanceId}
                      type="button"
                      onClick={() =>
                        dispatch({ type: "PLAY_TRACK", trackId: tr.id })
                      }
                      className="w-full preet-row-solid px-4 py-3 flex items-center justify-between gap-3 text-left cursor-pointer"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <ArtworkTile
                          paletteId={tr.paletteId}
                          polarity={theme.polarity}
                          glyph={tr.artworkGlyph}
                          alt={tr.title}
                          size="xs"
                        />
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-[var(--preet-ink-active)] truncate">
                            {tr.title}
                          </div>
                          <div className="text-xs text-[var(--preet-ink-middle)] truncate">
                            {tr.artist}
                          </div>
                        </div>
                      </div>
                      <span className="text-xs font-mono text-[var(--preet-ink-distant)]">
                        {formatTimeMs(tr.durationMs)}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

export function LyricsScreen({ state, theme, dispatch }: PlayerScreenProps) {
  const track = getActiveTrack(state);
  const lyricView = computeLyricView(
    track,
    state.positionMs,
    state.lyricsManualScrollOffsetRatio,
    state.lyricsManualScrollMsRemaining,
  );

  return (
    <div className="relative min-h-full overflow-hidden">
      <div
        aria-hidden="true"
        className="absolute inset-0 pointer-events-none"
        style={{ background: theme.immersiveBackdrop }}
      />

      <div className="relative z-10 max-w-4xl mx-auto px-5 md:px-10 py-8 pb-40 md:pb-32 flex flex-col gap-6">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[var(--preet-border)]">
          <div>
            <h1 className="text-2xl font-bold text-[var(--preet-ink-active)]">
              {track.title}
            </h1>
            <p className="text-sm text-[var(--preet-ink-near)] mt-0.5">
              {track.artist} · Whole-word Devanagari-safe synced lyrics (100% solid ink)
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => dispatch({ type: "LYRICS_TOGGLE_TRANSLATION" })}
              className="h-9 px-3.5 rounded-xl bg-[var(--preet-surface)] border border-[var(--preet-border)] text-xs font-semibold text-[var(--preet-ink-active)] flex items-center gap-1.5 cursor-pointer"
            >
              <Languages className="w-3.5 h-3.5" />
              <span>
                {state.lyricsShowTranslation ? "Translations On" : "Translations Off"}
              </span>
            </button>
            {lyricView.showResumeSync ? (
              <button
                type="button"
                onClick={() => dispatch({ type: "LYRICS_RESUME_SYNC" })}
                className="h-9 px-3.5 rounded-xl bg-[var(--preet-accent)] text-[var(--preet-on-accent)] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Resume Sync</span>
              </button>
            ) : null}
          </div>
        </div>

        <div
          onWheel={() =>
            dispatch({ type: "LYRICS_MANUAL_SCROLL", offsetRatio: 0.25 })
          }
          className="flex flex-col gap-6"
        >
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
                aria-current={item.inkRole === "active" ? "true" : undefined}
                onClick={() =>
                  dispatch({ type: "SEEK_MS", positionMs: item.line.startMs })
                }
                className="text-left rounded-2xl p-3 -mx-3 hover:bg-[var(--preet-surface)] transition-colors cursor-pointer"
              >
                <div className={`text-2xl md:text-[34px] leading-[1.5] ${inkClass}`}>
                  {item.inkRole === "active"
                    ? item.line.words.map((word, wIdx) => {
                        const lit =
                          item.activeWordIndex !== null &&
                          wIdx <= item.activeWordIndex;
                        return (
                          <span
                            key={`${item.line.id}-full-${wIdx}`}
                            className={
                              lit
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
                  <div className="text-base leading-[1.5] text-[var(--preet-ink-near)] mt-1.5">
                    {item.line.translation}
                  </div>
                ) : null}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function VideoWatchScreen({ state, dispatch }: PlayerScreenProps) {
  const vw = state.videoWatch;
  const activeChapter =
    SAMPLE_VIDEO_WATCH.chapters[vw.activeChapterIndex] ??
    SAMPLE_VIDEO_WATCH.chapters[0];

  return (
    <div className="max-w-5xl mx-auto px-4 md:px-8 py-6 pb-36 md:pb-28 flex flex-col gap-6">
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => dispatch({ type: "EXIT_VIDEO_WATCH" })}
          className="h-9 px-3.5 rounded-xl bg-[var(--preet-surface)] border border-[var(--preet-border)] text-xs font-semibold text-[var(--preet-ink-active)] flex items-center gap-2 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Exit Video &amp; Restore Music Queue</span>
        </button>

        <span className="px-3 py-1 rounded-lg bg-[var(--preet-elevated)] border border-[var(--preet-border)] text-xs font-mono text-[var(--preet-ink-near)]">
          AnonymousOnly Lease · Queue Rev #{vw.savedQueueRev} preserved
        </span>
      </div>

      {/* Video Stage */}
      <div className="preet-tile-solid rounded-2xl overflow-hidden">
        <div
          className="aspect-video w-full flex flex-col items-center justify-center p-6 text-center relative"
          style={{ background: "var(--preet-backdrop-immersive)" }}
        >
          <Tv className="w-12 h-12 text-[var(--preet-accent)] mb-3" />
          <div className="text-lg font-bold text-[var(--preet-ink-active)] max-w-xl">
            {vw.title}
          </div>
          <div className="text-sm text-[var(--preet-ink-near)] mt-1">
            Chapter: {activeChapter.title} ({formatTimeMs(vw.positionMs)} /{" "}
            {formatTimeMs(vw.durationMs)})
          </div>

          {vw.captionsEnabled ? (
            <div className="mt-6 px-4 py-2 rounded-xl bg-[var(--preet-foundation)]/90 border border-[var(--preet-border)] text-sm text-[var(--preet-ink-active)]">
              {SAMPLE_VIDEO_WATCH.captions[
                Math.min(
                  vw.activeChapterIndex,
                  SAMPLE_VIDEO_WATCH.captions.length - 1,
                )
              ]}
            </div>
          ) : null}
        </div>

        <div className="p-4 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--preet-border)]">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => dispatch({ type: "VIDEO_WATCH_TOGGLE_PLAY" })}
              className="h-9 px-4 rounded-xl bg-[var(--preet-accent)] text-[var(--preet-on-accent)] text-xs font-semibold flex items-center gap-2 cursor-pointer"
            >
              {vw.playing ? (
                <Pause className="w-4 h-4 fill-current" />
              ) : (
                <Play className="w-4 h-4 fill-current" />
              )}
              <span>{vw.playing ? "Pause Video" : "Play Video"}</span>
            </button>

            <button
              type="button"
              onClick={() => dispatch({ type: "VIDEO_WATCH_TOGGLE_CAPTIONS" })}
              className={`h-9 px-3.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                vw.captionsEnabled
                  ? "bg-[var(--preet-elevated)] text-[var(--preet-accent)] border-[var(--preet-accent)]"
                  : "bg-[var(--preet-surface)] text-[var(--preet-ink-middle)] border-[var(--preet-border)]"
              }`}
            >
              <Captions className="w-4 h-4" />
              <span>Captions {vw.captionsEnabled ? "On" : "Off"}</span>
            </button>
          </div>

          <span className="text-xs text-[var(--preet-ink-distant)]">
            {vw.channel}
          </span>
        </div>
      </div>

      {/* Chapters */}
      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold text-[var(--preet-ink-active)]">
          Chapters
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {SAMPLE_VIDEO_WATCH.chapters.map((ch, idx) => {
            const active = vw.activeChapterIndex === idx;
            return (
              <button
                key={ch.title}
                type="button"
                onClick={() =>
                  dispatch({ type: "VIDEO_WATCH_SELECT_CHAPTER", index: idx })
                }
                className={`preet-tile-solid rounded-xl p-3.5 text-left flex items-center justify-between gap-3 cursor-pointer ${
                  active ? "border-[var(--preet-accent)] bg-[var(--preet-elevated)]" : ""
                }`}
              >
                <span className="text-sm font-semibold text-[var(--preet-ink-active)]">
                  {ch.title}
                </span>
                <span className="text-xs font-mono text-[var(--preet-accent)]">
                  {formatTimeMs(ch.startMs)}
                </span>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
