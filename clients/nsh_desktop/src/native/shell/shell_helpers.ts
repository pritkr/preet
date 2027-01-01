/**
 * Pure layout and toast helpers for the NSH desktop shell.
 * Zero runtime dependencies, zero design-token imports, zero side effects.
 */

export type SidebarMode = "expanded" | "rail" | "compact";

export interface ToastItem {
  readonly id: string;
  readonly message: string;
}

/** Maximum number of toasts rendered concurrently. */
export const MAX_VISIBLE_TOASTS = 3;

const MACOS_TRAFFIC_LIGHTS_MIN_DP = 48;
const TOP_BAR_MIN_DESKTOP_DP = 54;
const TOP_BAR_NON_DESKTOP_DP = 56;
const SIDEBAR_EXPANDED_MIN_WIDTH = 1200;
const SIDEBAR_RAIL_MIN_WIDTH = 960;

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
 * Responsive v1 sidebar mode: >=1200px expanded, 960-1199px rail, below 960px
 * (including invalid/non-finite widths) compact horizontal row.
 */
export function computeSidebarMode(viewportWidth: number): SidebarMode {
  if (!Number.isFinite(viewportWidth) || viewportWidth < SIDEBAR_RAIL_MIN_WIDTH) {
    return "compact";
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


/**
 * Bottom chrome metrics for the persistent nav pill and now-playing dock.
 * Pure math so desktop, compact, and tests share the exact same z/order.
 */
export interface BottomChromeMetrics {
  readonly navHeight: number;
  readonly navBottom: number;
  readonly dockHeight: number;
  readonly dockBottom: number;
  readonly overlayBottom: number;
  readonly scrollClearance: number;
  readonly zIndex: {
    readonly nav: number;
    readonly dock: number;
    readonly popup: number;
    readonly toast: number;
  };
}

/**
 * Computes bottom chrome geometry. Desktop floating pill is 64dp tall with a
 * 12dp bottom gap; compact shells sit edge-to-edge at 60dp + safe-area inset.
 * The dock adds 76dp when a track is active and always clears the nav pill.
 */
export function computeBottomChromeMetrics(input: {
  mode: string | null | undefined;
  hasActiveTrack: boolean;
  bottomInset?: number;
}): BottomChromeMetrics {
  const isDesktop = input.mode === "expanded" || input.mode === "rail";
  const inset = finiteNonNegative(input.bottomInset ?? 0);
  const navHeight = isDesktop ? 64 : 60 + inset;
  const navBottom = isDesktop ? 12 : 0;
  const dockHeight = input.hasActiveTrack ? 76 : 0;
  const dockBottom = navBottom + navHeight + 8;
  const overlayBottom =
    (input.hasActiveTrack ? dockBottom + dockHeight : navBottom + navHeight) + 12;
  const scrollClearance = overlayBottom + 16;
  return {
    navHeight,
    navBottom,
    dockHeight,
    dockBottom,
    overlayBottom,
    scrollClearance,
    zIndex: { nav: 35, dock: 30, popup: 38, toast: 45 },
  };
}

/** Returns a new toast list without the toast matching `id`. */
export function dismissToastPure(
  list: readonly ToastItem[],
  id: string,
): ToastItem[] {
  return list.filter((toast) => toast.id !== id);
}
