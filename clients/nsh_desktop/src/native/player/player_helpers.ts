export type RepeatMode = "off" | "all" | "one";
export type PlaybackBackend = "mpv" | "ffplay" | "none";

export interface PlaybackStatusState {
  loading: boolean;
  playing: boolean;
  backend: PlaybackBackend;
  positionMs: number;
  lastError?: string | null;
}

const UNITY_VOLUME_PCT = 100;
const DB_PER_VOLUME_PCT = 0.06;

/**
 * Formats the volume boost label for the range 0-200%.
 * At or below 100% the output is always "Unity"; above 100% each percent
 * adds 0.06 dB, rendered to one decimal place (e.g. 150 -> "+3.0 dB").
 * Non-finite input and boosts that round down to 0.0 dB render as "Unity".
 */
export function formatBoostLabel(volumePct: number): string {
  if (!Number.isFinite(volumePct) || volumePct <= UNITY_VOLUME_PCT) {
    return "Unity";
  }

  const rawDb = (volumePct - UNITY_VOLUME_PCT) * DB_PER_VOLUME_PCT;
  const roundedDb = Math.round(rawDb * 10) / 10;
  if (!(roundedDb > 0)) {
    return "Unity";
  }

  return `+${roundedDb.toFixed(1)} dB`;
}

/** Maps a repeat mode to its short UI label. Unknown runtime values fall back to "Repeat". */
export function formatRepeatLabel(mode: RepeatMode): string {
  switch (mode) {
    case "all":
      return "Repeat All";
    case "one":
      return "Repeat 1";
    case "off":
    default:
      return "Repeat";
  }
}

/** Cycles the repeat mode: off -> all -> one -> off. Unknown runtime values reset to "off". */
export function nextRepeatMode(mode: RepeatMode): RepeatMode {
  switch (mode) {
    case "off":
      return "all";
    case "all":
      return "one";
    case "one":
      return "off";
    default:
      return "off";
  }
}

/**
 * Derives a status label from player state.
 * Precedence: non-empty error > missing backend > loading > playing > paused > stopped.
 * A non-empty lastError or a "none" (or unknown) backend can never report "Playing".
 */
export function formatPlaybackStatus(state: PlaybackStatusState): string {
  const errorText =
    typeof state.lastError === "string" ? state.lastError.trim() : "";
  if (errorText.length > 0) {
    return "Playback error";
  }

  const backend = state.backend;
  if (backend !== "mpv" && backend !== "ffplay") {
    return "No audio backend";
  }

  if (state.loading) {
    return "Loading";
  }

  if (state.playing) {
    return "Playing";
  }

  if (Number.isFinite(state.positionMs) && state.positionMs > 0) {
    return "Paused";
  }

  return "Stopped";
}

/**
 * Computes a seek target in milliseconds, clamped to [0, durationMs].
 * Non-finite position or delta values are treated as 0 so a single NaN
 * never poisons the target. A non-finite, zero or negative duration is
 * treated as unknown: only the lower bound 0 is enforced.
 */
export function clampSeekTargetMs(
  positionMs: number,
  deltaMs: number,
  durationMs: number,
): number {
  const base = Number.isFinite(positionMs) ? positionMs : 0;
  const delta = Number.isFinite(deltaMs) ? deltaMs : 0;
  const target = base + delta;

  if (!(target > 0)) {
    return 0;
  }

  const hasUpperBound = Number.isFinite(durationMs) && durationMs > 0;
  if (hasUpperBound) {
    return Math.min(target, durationMs);
  }

  return Number.isFinite(target) ? target : 0;
}

/**
 * Whether the queue entry at `index` can move by `delta` (-1 up, 1 down).
 * QueuePanel renders pinned ("Up Next") and autoplay-radio entries as separate
 * sections, so a move across the pinned/non-pinned boundary would leave the
 * filtered lists in the same visual order; disable it. Out-of-range indices
 * or missing neighbours are not movable.
 */
export function canMoveQueueEntry(
  queue: readonly { readonly videoId: string }[],
  index: number,
  delta: -1 | 1,
  pinnedIds: ReadonlySet<string>,
): boolean {
  const target = index + delta;
  if (index < 0 || index >= queue.length || target < 0 || target >= queue.length) {
    return false;
  }
  const from = queue[index];
  const to = queue[target];
  if (!from || !to) return false;
  return pinnedIds.has(from.videoId) === pinnedIds.has(to.videoId);
}
