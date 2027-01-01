// Pure deterministic SponsorBlock live auto-skip loop with boundary hysteresis.
// Zero "nsh" imports, zero node:* imports, zero timers, zero side effects.

import {
  getSkipSegmentId,
  mergeOverlappingSegments,
  type SkipSegment,
} from "../../api/sponsorblock_ryd";
import {
  createSkipBanner,
  formatSkipBannerMessage,
  type SkipBannerState,
  type SponsorBlockCategory,
} from "./video_model";

export type SponsorBlockCategoryMode = "skip" | "notify" | "off";

export type SponsorBlockModeMap = Readonly<
  Partial<Record<SponsorBlockCategory, SponsorBlockCategoryMode>>
>;

export const DEFAULT_SPONSORBLOCK_MODES: Readonly<
  Record<SponsorBlockCategory, SponsorBlockCategoryMode>
> = {
  sponsor: "skip",
  intro: "skip",
  outro: "skip",
  music_offtopic: "skip",
  selfpromo: "notify",
  interaction: "off",
};

export const DEFAULT_SKIP_HYSTERESIS_MS = 250;

export interface SponsorBlockLoopConfig {
  readonly enabled: boolean;
  readonly modes?: SponsorBlockModeMap;
  readonly hysteresisMs?: number;
}

export interface SponsorBlockLoopState {
  readonly skippedIds: ReadonlySet<string>;
  readonly notifiedIds: ReadonlySet<string>;
  readonly lastSkippedSegmentId: string | null;
  readonly lastSkippedEndMs: number | null;
  readonly lastPositionMs: number | null;
  readonly activeBanner: SkipBannerState | null;
}

export interface SponsorBlockLoopResult {
  readonly action: "none" | "skip" | "notify";
  readonly state: SponsorBlockLoopState;
  readonly seekToMs: number | null;
  readonly segment: SkipSegment | null;
  readonly message: string | null;
  readonly banner: SkipBannerState | null;
}

const VALID_MODES: Readonly<Record<string, SponsorBlockCategoryMode>> = {
  skip: "skip",
  notify: "notify",
  off: "off",
};

function sanitizeHysteresisMs(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return DEFAULT_SKIP_HYSTERESIS_MS;
  }
  return Math.floor(value);
}

function sanitizePositionMs(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  return Math.floor(value);
}

export function resolveCategoryMode(
  category: SponsorBlockCategory,
  modes?: SponsorBlockModeMap,
): SponsorBlockCategoryMode {
  if (modes && Object.prototype.hasOwnProperty.call(modes, category)) {
    const candidate = modes[category];
    if (
      typeof candidate === "string" &&
      Object.prototype.hasOwnProperty.call(VALID_MODES, candidate)
    ) {
      return VALID_MODES[candidate];
    }
  }
  return Object.prototype.hasOwnProperty.call(DEFAULT_SPONSORBLOCK_MODES, category)
    ? DEFAULT_SPONSORBLOCK_MODES[category]
    : "off";
}

export function createSponsorBlockLoopState(
  init?: Partial<SponsorBlockLoopState>,
): SponsorBlockLoopState {
  return {
    skippedIds: new Set<string>(init?.skippedIds ?? []),
    notifiedIds: new Set<string>(init?.notifiedIds ?? []),
    lastSkippedSegmentId:
      typeof init?.lastSkippedSegmentId === "string" ? init.lastSkippedSegmentId : null,
    lastSkippedEndMs:
      typeof init?.lastSkippedEndMs === "number" && Number.isFinite(init.lastSkippedEndMs)
        ? Math.floor(init.lastSkippedEndMs)
        : null,
    lastPositionMs: sanitizePositionMs(init?.lastPositionMs),
    activeBanner: init?.activeBanner ?? null,
  };
}

export function formatNotifySegmentMessage(category: SponsorBlockCategory): string {
  switch (category) {
    case "sponsor":
      return "Sponsor segment ahead";
    case "intro":
      return "Intro segment ahead";
    case "outro":
      return "Outro segment ahead";
    case "selfpromo":
      return "Self-promo segment ahead";
    case "interaction":
      return "Reminder segment ahead";
    case "music_offtopic":
      return "Non-music segment ahead";
    default:
      return "Skippable segment ahead";
  }
}

/**
 * Steps the deterministic SponsorBlock loop forward for the current playback position.
 *
 * Guarantees:
 * - Never triggers on `off` categories or when `config.enabled` is false.
 * - Never loops on a segment boundary: skipped segments are recorded in `skippedIds`,
 *   and positions within `hysteresisMs` of a segment's exit edge (or the last skip's
 *   destination) are ignored.
 * - `notify` segments emit once per segment without seeking.
 * - `skip` segments jump to `segment.endMs` and set `activeBanner` with `undoFromMs`
 *   pointing to `segment.startMs` so Undo returns to the segment start cleanly.
 */
export function stepSponsorBlockLoop(
  state: SponsorBlockLoopState,
  positionMs: number,
  segments: readonly SkipSegment[],
  config: SponsorBlockLoopConfig,
): SponsorBlockLoopResult {
  const safePos = sanitizePositionMs(positionMs);
  const noop = (nextState: SponsorBlockLoopState = state): SponsorBlockLoopResult => ({
    action: "none",
    state: nextState,
    seekToMs: null,
    segment: null,
    message: null,
    banner: nextState.activeBanner,
  });

  if (safePos === null || !config?.enabled || !Array.isArray(segments) || segments.length === 0) {
    if (safePos !== null && safePos !== state.lastPositionMs) {
      return noop({ ...state, lastPositionMs: safePos });
    }
    return noop();
  }

  const hysteresisMs = sanitizeHysteresisMs(config.hysteresisMs);
  const merged = mergeOverlappingSegments(segments);
  if (merged.length === 0) {
    return noop({ ...state, lastPositionMs: safePos });
  }

  // Filter out `off` categories before checking containment so an `off` segment
  // never shadows a `skip` or `notify` segment.
  const activeSegments = merged.filter((seg) => resolveCategoryMode(seg.category, config.modes) !== "off");
  if (activeSegments.length === 0) {
    return noop({ ...state, lastPositionMs: safePos });
  }

  let matched: SkipSegment | null = null;
  for (let i = 0; i < activeSegments.length; i++) {
    const seg = activeSegments[i];
    if (safePos >= seg.startMs && safePos < seg.endMs) {
      matched = seg;
      break;
    }
  }

  if (matched === null) {
    return noop({ ...state, lastPositionMs: safePos });
  }

  const id = getSkipSegmentId(matched);
  if (state.skippedIds.has(id)) {
    return noop({ ...state, lastPositionMs: safePos });
  }

  // Boundary hysteresis: never fire on decoder overshoot/jitter near the exit edge
  // or when landing near the previous skip target.
  const nearExitEdge = safePos > matched.startMs && matched.endMs - safePos <= hysteresisMs;
  const nearLastSkipTarget =
    state.lastSkippedEndMs !== null && Math.abs(safePos - state.lastSkippedEndMs) <= hysteresisMs;
  if (nearExitEdge || nearLastSkipTarget) {
    return noop({ ...state, lastPositionMs: safePos });
  }

  const mode = resolveCategoryMode(matched.category, config.modes);
  if (mode === "notify") {
    if (state.notifiedIds.has(id)) {
      return noop({ ...state, lastPositionMs: safePos });
    }
    const nextNotified = new Set<string>(state.notifiedIds);
    nextNotified.add(id);
    const message = formatNotifySegmentMessage(matched.category);
    const nextState: SponsorBlockLoopState = {
      ...state,
      notifiedIds: nextNotified,
      lastPositionMs: safePos,
    };
    return {
      action: "notify",
      state: nextState,
      seekToMs: null,
      segment: matched,
      message,
      banner: nextState.activeBanner,
    };
  }

  // mode === "skip"
  const nextSkipped = new Set<string>(state.skippedIds);
  nextSkipped.add(id);
  const banner = createSkipBanner(id, matched.category, matched.startMs, matched.endMs);
  const nextState: SponsorBlockLoopState = {
    ...state,
    skippedIds: nextSkipped,
    lastSkippedSegmentId: id,
    lastSkippedEndMs: matched.endMs,
    lastPositionMs: matched.endMs,
    activeBanner: banner,
  };
  return {
    action: "skip",
    state: nextState,
    seekToMs: matched.endMs,
    segment: matched,
    message: formatSkipBannerMessage(matched.category),
    banner,
  };
}

/**
 * Undoes the active auto-skip banner, returning the caller to `segment.startMs`
 * while keeping the segment id in `skippedIds` so playback will not immediately re-skip.
 */
export function undoSponsorBlockSkip(state: SponsorBlockLoopState): {
  readonly state: SponsorBlockLoopState;
  readonly seekToMs: number | null;
} {
  const banner = state.activeBanner;
  if (banner === null) {
    return { state, seekToMs: null };
  }
  const nextSkipped = new Set<string>(state.skippedIds);
  if (banner.segmentUuid.trim().length > 0) {
    nextSkipped.add(banner.segmentUuid);
  }
  return {
    seekToMs: banner.undoFromMs,
    state: {
      ...state,
      skippedIds: nextSkipped,
      lastSkippedSegmentId: null,
      lastSkippedEndMs: null,
      lastPositionMs: banner.undoFromMs,
      activeBanner: null,
    },
  };
}

/**
 * Dismisses the active skip banner without seeking or re-enabling the skipped segment.
 */
export function dismissSponsorBlockBanner(state: SponsorBlockLoopState): SponsorBlockLoopState {
  if (state.activeBanner === null) return state;
  return { ...state, activeBanner: null };
}

/**
 * Manually accepts a notified segment, skipping to `segment.endMs` and suppressing re-skips.
 */
export function acceptNotifiedSponsorBlockSegment(
  state: SponsorBlockLoopState,
  segment: SkipSegment,
): SponsorBlockLoopResult {
  const id = getSkipSegmentId(segment);
  const nextSkipped = new Set<string>(state.skippedIds);
  nextSkipped.add(id);
  const nextNotified = new Set<string>(state.notifiedIds);
  nextNotified.add(id);
  const banner = createSkipBanner(id, segment.category, segment.startMs, segment.endMs);
  const nextState: SponsorBlockLoopState = {
    ...state,
    skippedIds: nextSkipped,
    notifiedIds: nextNotified,
    lastSkippedSegmentId: id,
    lastSkippedEndMs: segment.endMs,
    lastPositionMs: segment.endMs,
    activeBanner: banner,
  };
  return {
    action: "skip",
    state: nextState,
    seekToMs: segment.endMs,
    segment,
    message: formatSkipBannerMessage(segment.category),
    banner,
  };
}
