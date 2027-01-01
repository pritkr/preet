/**
 * Pure Shorts feed helpers for Preet desktop.
 * Zero "nsh" imports, zero side effects, zero raw color literals.
 */

export interface ShortsItem {
  readonly videoId: string;
  readonly title: string;
  readonly channel?: string;
  readonly artist?: string;
  readonly artworkUrl?: string;
  readonly viewCountText?: string;
  readonly viewCount?: number;
  readonly durationSec?: number;
  readonly isLive?: boolean;
  readonly liked?: boolean;
}

export type ShortsKeyAction = "next" | "prev" | "toggle_play" | "toggle_mute" | "open";

export interface ShortsKeyInput {
  readonly key: string;
  readonly meta?: boolean;
  readonly ctrl?: boolean;
  readonly shift?: boolean;
  readonly alt?: boolean;
  readonly isTextInputFocused?: boolean;
}

function normalizedCount(count: number): number {
  if (typeof count !== "number" || !Number.isFinite(count) || count <= 0) return 0;
  return Math.floor(count);
}

/** Clamps a Shorts index into [0, count - 1]; empty or invalid inputs resolve to 0. */
export function clampShortsIndex(index: number, count: number): number {
  const total = normalizedCount(count);
  if (total <= 0) return 0;
  if (typeof index !== "number" || !Number.isFinite(index)) return 0;
  const floored = Math.floor(index);
  if (floored <= 0) return 0;
  if (floored >= total) return total - 1;
  return floored;
}

/** Moves a Shorts index by delta (next = +1, prev = -1) and clamps at both ends. */
export function stepShortsIndex(index: number, delta: number, count: number): number {
  const total = normalizedCount(count);
  if (total <= 0) return 0;
  const current = clampShortsIndex(index, total);
  if (typeof delta !== "number" || !Number.isFinite(delta)) return current;
  return clampShortsIndex(current + Math.trunc(delta), total);
}

function normalizeKey(key: string): string {
  const lowered = key.toLowerCase();
  if (lowered === "space" || lowered === "spacebar") return " ";
  return lowered;
}

/**
 * Resolves keyboard input for the Shorts feed:
 * J / ArrowDown -> next, K / ArrowUp -> prev, Space -> toggle_play,
 * M -> toggle_mute, Enter -> open. Modifiers (meta/ctrl/alt) and text
 * inputs always swallow the shortcut. Shift is allowed (uppercase letters).
 */
export function resolveShortsKeyAction(input: ShortsKeyInput): ShortsKeyAction | null {
  if (!input || typeof input.key !== "string" || input.key.length === 0) return null;
  if (input.isTextInputFocused === true) return null;
  if (input.meta === true || input.ctrl === true || input.alt === true) return null;
  const key = normalizeKey(input.key);
  switch (key) {
    case "j":
    case "arrowdown":
      return "next";
    case "k":
    case "arrowup":
      return "prev";
    case " ":
      return "toggle_play";
    case "m":
      return "toggle_mute";
    case "enter":
      return "open";
    default:
      return null;
  }
}

/** Formats the Shorts position counter, e.g. "1 / 5" (or "0 / 0" when empty). */
export function formatShortsCounter(index: number, count: number): string {
  const total = normalizedCount(count);
  if (total <= 0) return "0 / 0";
  return `${clampShortsIndex(index, total) + 1} / ${total}`;
}

/** Structural guard for runtime Shorts items. */
export function isShortsItem(item: unknown): item is ShortsItem {
  if (typeof item !== "object" || item === null) return false;
  const record = item as Record<string, unknown>;
  return (
    typeof record.videoId === "string" &&
    record.videoId.trim().length > 0 &&
    typeof record.title === "string"
  );
}
