import type { QueueEntry, Track } from "../../model/player_model";
import {
  rankSmartRadioCandidates,
  selectNextSmartRadioTrack,
  type RankedRadioCandidate,
  type SmartRadioHistoryItem,
  type SmartRadioOptions,
} from "../../model/smart_radio";
import type { LyricLine, LyricsResult } from "../../model/v1_contracts";

export {
  rankSmartRadioCandidates,
  selectNextSmartRadioTrack,
  type RankedRadioCandidate,
  type SmartRadioHistoryItem,
  type SmartRadioOptions,
};

export type RepeatMode = "off" | "all" | "one";
export type PlaybackBackend = "mpv" | "ffplay" | "none";

export interface PlaybackStatusState {
  loading: boolean;
  playing: boolean;
  backend: PlaybackBackend;
  positionMs: number;
  lastError?: string | null;
}

export interface QueuePartition {
  readonly active: QueueEntry | null;
  readonly upNext: QueueEntry[];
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
 * Splits the queue around the active entry (occurrence identity by entryId,
 * never by videoId). The active entry is shown once and excluded from upNext;
 * upNext holds only entries after it. If activeEntryId is null or absent from
 * the queue, active is null and every queue entry is up next.
 */
export function partitionQueue(
  queue: readonly QueueEntry[],
  activeEntryId: string | null,
): QueuePartition {
  const entries = Array.isArray(queue) ? queue : [];
  if (activeEntryId === null || activeEntryId === undefined) {
    return { active: null, upNext: entries.slice() };
  }
  const activeIndex = entries.findIndex(
    (entry) =>
      entry != null &&
      typeof entry.entryId === "string" &&
      entry.entryId === activeEntryId,
  );
  if (activeIndex < 0) {
    return { active: null, upNext: entries.slice() };
  }
  return {
    active: entries[activeIndex] ?? null,
    upNext: entries.slice(activeIndex + 1),
  };
}

/**
 * Index of the active lyric line: the last line whose startMs is at or before
 * positionMs, or 0 before the first timed line. Returns -1 for no lines.
 */
export function activeLineIndex(
  lines: readonly LyricLine[] | null | undefined,
  positionMs: number,
): number {
  if (!Array.isArray(lines) || lines.length === 0) {
    return -1;
  }
  const position = Number.isFinite(positionMs) ? positionMs : 0;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i];
    if (!line) continue;
    const start = line.startMs;
    if (typeof start === "number" && Number.isFinite(start) && start <= position) {
      return i;
    }
  }
  return 0;
}

/** Active timed line for a lyrics result, or -1 when unsynced/empty. */
export function activeLyricIndex(
  lyrics: LyricsResult | null | undefined,
  positionMs: number,
): number {
  if (!lyrics || lyrics.synced !== true) return -1;
  const lines = Array.isArray(lyrics.lines) ? lyrics.lines : [];
  if (lines.length === 0) return -1;
  return activeLineIndex(lines, positionMs);
}

export type LyricInkRole = "ink_active" | "ink_near" | "ink_middle" | "ink_distant";

export interface LyricLineStyleSpec {
  readonly tier: 0 | 1 | 2 | 3;
  readonly inkRole: LyricInkRole;
  readonly weight: 700 | 600 | 500 | 400;
}

/**
 * Maps a lyric line's distance from the active line to a 4-step InkRamp tier.
 * Unknown active state (-1 or negative) falls back to the near tier.
 */
export function lyricDistanceTier(index: number, activeIndex: number): 0 | 1 | 2 | 3 {
  if (!Number.isFinite(activeIndex) || activeIndex < 0) return 1;
  const distance = Math.abs(index - activeIndex);
  if (distance === 0) return 0;
  if (distance === 1) return 1;
  if (distance === 2) return 2;
  return 3;
}

/**
 * Derives the full InkRamp style spec (tier, semantic ink role, numeric weight)
 * for a lyric line relative to the active line.
 */
export function lyricLineStyleSpec(index: number, activeIndex: number): LyricLineStyleSpec {
  const tier = lyricDistanceTier(index, activeIndex);
  switch (tier) {
    case 0:
      return { tier, inkRole: "ink_active", weight: 700 };
    case 1:
      // Distance 1 uses the near tier at weight 600; the no-active-line state
      // also lands in the near tier but uses a calmer weight 500.
      return { tier, inkRole: "ink_near", weight: activeIndex < 0 ? 500 : 600 };
    case 2:
      return { tier, inkRole: "ink_middle", weight: 500 };
    case 3:
    default:
      return { tier, inkRole: "ink_distant", weight: 400 };
  }
}

/** Joins a lyric line's whole words with single spaces; preserves script shaping. */
export function lineText(line: LyricLine | null | undefined): string {
  if (!line || !Array.isArray(line.words)) return "";
  const words: string[] = [];
  for (const word of line.words) {
    if (typeof word !== "string") continue;
    const trimmed = word.trim();
    if (trimmed.length > 0) words.push(trimmed);
  }
  return words.join(" ");
}

export interface LyricLineMeasure {
  readonly y: number;
  readonly h: number;
}

const MAX_SYNC_OFFSET_MS = 10_000;

/** Clamps manual lyric sync offset to [-10s, +10s] and normalizes -0 to 0. */
export function clampSyncOffsetMs(offsetMs: number): number {
  if (!Number.isFinite(offsetMs)) return 0;
  const clamped = Math.max(-MAX_SYNC_OFFSET_MS, Math.min(MAX_SYNC_OFFSET_MS, Math.round(offsetMs)));
  return clamped === 0 ? 0 : clamped;
}

/** Formats a manual lyric sync offset pill label (e.g. "-0.25s", "0s", "+0.5s"). */
export function formatSyncOffsetLabel(offsetMs: number): string {
  const safe = clampSyncOffsetMs(offsetMs);
  if (safe === 0) return "0s";
  const sec = safe / 1000;
  const formatted = Number.isInteger(sec)
    ? String(sec)
    : sec.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
  return `${safe > 0 ? "+" : ""}${formatted}s`;
}

/**
 * Resolves the scroll offset for the active lyric line using measured layout
 * geometry when available, falling back to `index * (compact ? 58 : 78)`.
 */
export function resolveLyricScrollY(
  index: number,
  viewportHeight: number,
  compact: boolean,
  measured: ReadonlyMap<number, LyricLineMeasure>,
): number {
  if (!Number.isFinite(index) || index < 0) return 0;
  const vh = Number.isFinite(viewportHeight) && viewportHeight > 0 ? viewportHeight : 0;
  const layout = measured.get(index);
  if (layout && Number.isFinite(layout.y) && Number.isFinite(layout.h) && layout.h >= 0) {
    return Math.max(0, layout.y - vh * 0.38 + layout.h * 0.5);
  }
  const fallbackHeight = compact ? 58 : 78;
  return Math.max(0, index * fallbackHeight - vh * 0.38);
}

/** Formats Up Next track count and remaining duration (e.g. "12 tracks · 44m left"). */
export function formatQueueSummary(entries: readonly QueueEntry[]): string {
  const list = Array.isArray(entries) ? entries : [];
  const count = list.length;
  const trackLabel = count === 1 ? "1 track" : `${count} tracks`;
  let totalSec = 0;
  for (const entry of list) {
    const sec = entry?.track?.durationSec;
    if (typeof sec === "number" && Number.isFinite(sec) && sec > 0) {
      totalSec += sec;
    }
  }
  if (totalSec <= 0) return trackLabel;
  const roundedSec = Math.round(totalSec);
  if (roundedSec < 60) {
    return `${trackLabel} · ${roundedSec}s left`;
  }
  const totalMinutes = Math.round(roundedSec / 60);
  if (totalMinutes < 60) {
    return `${trackLabel} · ${totalMinutes}m left`;
  }
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return minutes > 0
    ? `${trackLabel} · ${hours}h ${minutes}m left`
    : `${trackLabel} · ${hours}h left`;
}

/**
 * Selects the next autoplay/radio track using the Smart Radio diversity engine,
 * enforcing exact-track suppression, artist cooldowns, and exploration weighting.
 */
export function pickNextAutoplayTrack(
  candidates: readonly Track[],
  recentHistory: readonly SmartRadioHistoryItem[] = [],
  opts: SmartRadioOptions = {},
): Track | null {
  return selectNextSmartRadioTrack(candidates, recentHistory, opts);
}
