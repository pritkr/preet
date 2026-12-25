/**
 * Pure layout and toast helpers for the NSH desktop shell.
 * Zero runtime dependencies, zero design-token imports, zero side effects.
 */

export type SidebarMode = "expanded" | "rail" | "mobile";

export interface ToastItem {
  readonly id: string;
  readonly message: string;
}

/** Maximum number of toasts rendered concurrently. */
export const MAX_VISIBLE_TOASTS = 3;

/** Fixed reserved geometry for the non-blocking update slot (prevents CLS). */
export const UPDATE_SLOT_GEOMETRY = Object.freeze({
  widthDp: 160,
  heightDp: 32,
} as const);

const MACOS_TRAFFIC_LIGHTS_MIN_DP = 48;
const TOP_BAR_MIN_DESKTOP_DP = 54;
const TOP_BAR_NON_DESKTOP_DP = 56;
const SIDEBAR_EXPANDED_MIN_WIDTH = 1024;
const SIDEBAR_RAIL_MIN_WIDTH = 640;

function finiteNonNegative(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * Top padding reserved inside the sidebar so macOS traffic lights never overlap
 * navigation controls. Desktop reserves at least 48dp; other shells use 18dp.
 */
export function computeSidebarTopPadding(
  isDesktop: boolean,
  titleBarHeight: number,
): number {
  if (!isDesktop) return 18;
  return Math.max(
    MACOS_TRAFFIC_LIGHTS_MIN_DP,
    finiteNonNegative(titleBarHeight),
  );
}

/**
 * Computes top bar height. Desktop honors a taller title bar but never drops
 * below 54dp; non-desktop shells use a stable 56dp bar.
 */
export function computeTopBarHeight(
  isDesktop: boolean,
  titleBarHeight: number,
): number {
  if (!isDesktop) return TOP_BAR_NON_DESKTOP_DP;
  return Math.max(TOP_BAR_MIN_DESKTOP_DP, finiteNonNegative(titleBarHeight));
}

/**
 * Responsive sidebar mode: >=1024px expanded, >=640px rail, below 640px
 * (including invalid/non-finite widths) mobile.
 */
export function computeSidebarMode(viewportWidth: number): SidebarMode {
  if (!Number.isFinite(viewportWidth) || viewportWidth < SIDEBAR_RAIL_MIN_WIDTH) {
    return "mobile";
  }
  if (viewportWidth >= SIDEBAR_EXPANDED_MIN_WIDTH) return "expanded";
  return "rail";
}

/**
 * Returns a new toast list with the entry appended; re-using an id replaces the
 * prior entry, and at most the last MAX_VISIBLE_TOASTS entries are kept.
 */
export function appendToastPure(
  list: readonly ToastItem[],
  id: string,
  message: string,
): ToastItem[] {
  const next = list.filter((toast) => toast.id !== id);
  next.push({ id, message });
  return next.slice(-MAX_VISIBLE_TOASTS);
}

/** Returns a new toast list without the toast matching `id`. */
export function dismissToastPure(
  list: readonly ToastItem[],
  id: string,
): ToastItem[] {
  return list.filter((toast) => toast.id !== id);
}
