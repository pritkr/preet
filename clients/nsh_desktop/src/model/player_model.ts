// Pure, framework-free player, queue, volume/boost, and whole-word lyrics model.
// Zero "nsh" imports, zero raw color literals, zero character-level lyric splitting.

export type RouteId =
  | "home"
  | "search"
  | "library"
  | "now_playing"
  | "lyrics"
  | "video_watch"
  | "themes"
  | "account"
  | "settings";

export type RightPanelTab = "up_next" | "lyrics" | "related";
export type RepeatMode = "off" | "all" | "one";

export interface LyricLine {
  readonly id: number;
  readonly timeLabel: string;
  readonly words: readonly string[];
  readonly timeMs?: number;
}

export interface QueueTrack {
  readonly videoId: string;
}

export const NAV_ITEMS: readonly { readonly id: RouteId; readonly label: string }[] = [
  { id: "home", label: "Explore" },
  { id: "search", label: "Search" },
  { id: "library", label: "Library" },
  { id: "now_playing", label: "Now Playing" },
  { id: "lyrics", label: "Lyrics" },
  { id: "video_watch", label: "Video" },
  { id: "themes", label: "Themes" },
  { id: "account", label: "Account" },
  { id: "settings", label: "Settings" },
];

export const SAMPLE_LYRICS: readonly LyricLine[] = [
  { id: 0, timeLabel: "0:12", words: ["साँवरिया", "सुने", "जो", "धुन", "तेरी"] },
  { id: 1, timeLabel: "0:18", words: ["शहर", "सारा", "थम", "जाए", "यहीं"] },
  { id: 2, timeLabel: "0:24", words: ["Every", "quiet", "chord", "stays", "clear"] },
  { id: 3, timeLabel: "0:31", words: ["दिल", "से", "रे", "सुर", "मिले", "नए"] },
  { id: 4, timeLabel: "0:38", words: ["Solid", "ink,", "zero", "blur,", "whole", "words"] },
];

export interface QueueMutationResult<T extends QueueTrack> {
  readonly queue: T[];
  readonly added: boolean;
}

export interface QueueRemoveResult<T extends QueueTrack> {
  readonly queue: T[];
  readonly removed: T | null;
}

export function addToQueueEndPure<T extends QueueTrack>(
  queue: readonly T[],
  track: T,
): QueueMutationResult<T> {
  if (queue.some((item) => item.videoId === track.videoId)) {
    return { queue: [...queue], added: false };
  }
  return { queue: [...queue, track], added: true };
}

export function playNextInQueuePure<T extends QueueTrack>(
  queue: readonly T[],
  track: T,
  activeVideoId?: string | null,
): T[] {
  const withoutTrack = queue.filter((item) => item.videoId !== track.videoId);
  const currentIndex = activeVideoId
    ? withoutTrack.findIndex((item) => item.videoId === activeVideoId)
    : -1;
  const insertAt = currentIndex >= 0 ? currentIndex + 1 : 0;
  return [
    ...withoutTrack.slice(0, insertAt),
    track,
    ...withoutTrack.slice(insertAt),
  ];
}

export function removeFromQueuePure<T extends QueueTrack>(
  queue: readonly T[],
  videoId: string,
): QueueRemoveResult<T> {
  let removed: T | null = null;
  const next: T[] = [];
  for (const item of queue) {
    if (item.videoId === videoId && removed === null) {
      removed = item;
      continue;
    }
    if (item.videoId !== videoId) {
      next.push(item);
    }
  }
  return { queue: next, removed };
}

export function moveQueueItemPure<T>(
  queue: readonly T[],
  index: number,
  delta: -1 | 1,
): T[] {
  const target = index + delta;
  if (index < 0 || index >= queue.length || target < 0 || target >= queue.length) {
    return [...queue];
  }
  const next = [...queue];
  const current = next[index]!;
  next[index] = next[target]!;
  next[target] = current;
  return next;
}

/**
 * Merges freshly fetched Up Next radio items behind the seed track and any
 * user-pinned items while deduplicating strictly by videoId.
 */
export function mergeUpNextRadioPure<T extends QueueTrack>(
  seed: T,
  currentQueue: readonly T[],
  pinnedIds: ReadonlySet<string>,
  radioItems: readonly T[],
): T[] {
  const seen = new Set<string>([seed.videoId]);
  const pinned: T[] = [];
  for (const item of currentQueue) {
    if (seen.has(item.videoId) || !pinnedIds.has(item.videoId)) continue;
    seen.add(item.videoId);
    pinned.push(item);
  }
  const mergedRadio: T[] = [];
  for (const item of radioItems) {
    if (seen.has(item.videoId)) continue;
    seen.add(item.videoId);
    mergedRadio.push(item);
  }
  return [seed, ...pinned, ...mergedRadio];
}

export interface NextQueueIndexOptions {
  readonly currentIndex: number;
  readonly queueLength: number;
  readonly delta: number;
  readonly shuffle: boolean;
  readonly repeat: RepeatMode;
  readonly random?: () => number;
}

/**
 * Computes the next queue index for transport stepping.
 * Returns null when queue is empty or stepping beyond bounds with repeat !== "all".
 */
export function nextQueueIndexPure(options: NextQueueIndexOptions): number | null {
  const { currentIndex, queueLength, delta, shuffle, repeat } = options;
  if (!Number.isFinite(queueLength) || queueLength <= 0) return null;
  if (!Number.isFinite(delta)) return null;

  const hasValidCurrent =
    Number.isInteger(currentIndex) && currentIndex >= 0 && currentIndex < queueLength;

  if (delta === 0) {
    return hasValidCurrent ? currentIndex : 0;
  }

  if (repeat === "one" && delta > 0) {
    return hasValidCurrent ? currentIndex : 0;
  }

  if (shuffle && queueLength > 1) {
    const rng = options.random ?? Math.random;
    const rawRand = rng();
    const bounded = Number.isFinite(rawRand) ? Math.max(0, Math.min(0.999999999, rawRand)) : 0;
    let nextIndex = Math.floor(bounded * queueLength);
    if (hasValidCurrent && nextIndex === currentIndex) {
      nextIndex = (currentIndex + 1) % queueLength;
    }
    return nextIndex;
  }

  if (!hasValidCurrent) {
    return delta > 0 ? 0 : repeat === "all" ? queueLength - 1 : 0;
  }

  const raw = currentIndex + delta;
  if (repeat === "all") {
    return ((raw % queueLength) + queueLength) % queueLength;
  }
  if (raw < 0 || raw >= queueLength) {
    return null;
  }
  return raw;
}

export const MIN_VOLUME_PCT = 0;
export const MAX_VOLUME_PCT = 200;
export const UNITY_VOLUME_PCT = 100;
export const BOOST_SAFETY_THRESHOLD_PCT = 150;
export const UNITY_DETENT_PCT = 2;

export function clampVolumePct(volumePct: number): number {
  if (!Number.isFinite(volumePct)) return UNITY_VOLUME_PCT;
  if (volumePct < MIN_VOLUME_PCT) return MIN_VOLUME_PCT;
  if (volumePct > MAX_VOLUME_PCT) return MAX_VOLUME_PCT;
  return Math.round(volumePct);
}

export function applyUnityDetent(
  volumePct: number,
  detentPct: number = UNITY_DETENT_PCT,
): number {
  const clamped = clampVolumePct(volumePct);
  const windowPct = Number.isFinite(detentPct) && detentPct >= 0 ? detentPct : UNITY_DETENT_PCT;
  if (Math.abs(clamped - UNITY_VOLUME_PCT) <= windowPct) {
    return UNITY_VOLUME_PCT;
  }
  return clamped;
}

export function requiresBoostSafetyWarning(
  prevVolumePct: number,
  nextVolumePct: number,
  alreadyAcknowledged: boolean,
): boolean {
  if (alreadyAcknowledged) return false;
  const prev = clampVolumePct(prevVolumePct);
  const next = clampVolumePct(nextVolumePct);
  return prev <= BOOST_SAFETY_THRESHOLD_PCT && next > BOOST_SAFETY_THRESHOLD_PCT;
}

const DEFAULT_LYRIC_LINE_DURATION_MS = 4000;

export function parseTimeLabelToMs(label: string): number {
  const trimmed = label.trim();
  if (!trimmed) return 0;
  const parts = trimmed.split(":");
  if (parts.length < 2 || parts.length > 3) return 0;
  let totalSeconds = 0;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!.trim();
    const value = Number(part);
    if (!Number.isFinite(value) || value < 0) return 0;
    totalSeconds = totalSeconds * 60 + value;
  }
  return Math.round(totalSeconds * 1000);
}

function lyricStartMs(line: LyricLine): number {
  if (typeof line.timeMs === "number" && Number.isFinite(line.timeMs) && line.timeMs >= 0) {
    return Math.round(line.timeMs);
  }
  return parseTimeLabelToMs(line.timeLabel);
}

export interface ActiveLyricPosition {
  readonly lineIndex: number;
  readonly activeWordIndex: number;
  readonly litWordCount: number;
}

/**
 * Resolves the active lyric line and whole-word progress for a playback timestamp.
 * Operates strictly on whole word tokens so Devanagari/Indic grapheme clusters remain intact.
 */
export function findActiveLyricPosition(
  lines: readonly LyricLine[],
  positionMs: number,
): ActiveLyricPosition {
  if (lines.length === 0 || !Number.isFinite(positionMs)) {
    return { lineIndex: -1, activeWordIndex: -1, litWordCount: 0 };
  }

  const pos = Math.max(0, positionMs);
  const firstStart = lyricStartMs(lines[0]!);
  if (pos < firstStart) {
    return { lineIndex: -1, activeWordIndex: -1, litWordCount: 0 };
  }

  let lineIndex = 0;
  for (let i = 1; i < lines.length; i++) {
    if (lyricStartMs(lines[i]!) <= pos) {
      lineIndex = i;
    } else {
      break;
    }
  }

  const activeLine = lines[lineIndex]!;
  const wordCount = activeLine.words.length;
  if (wordCount === 0) {
    return { lineIndex, activeWordIndex: -1, litWordCount: 0 };
  }

  const startMs = lyricStartMs(activeLine);
  const nextStartMs = lineIndex + 1 < lines.length ? lyricStartMs(lines[lineIndex + 1]!) : -1;
  const durationMs =
    nextStartMs > startMs ? nextStartMs - startMs : DEFAULT_LYRIC_LINE_DURATION_MS;
  const progress = Math.max(0, Math.min(0.999999, (pos - startMs) / durationMs));
  const activeWordIndex = Math.min(wordCount - 1, Math.floor(progress * wordCount));

  return {
    lineIndex,
    activeWordIndex,
    litWordCount: activeWordIndex + 1,
  };
}
