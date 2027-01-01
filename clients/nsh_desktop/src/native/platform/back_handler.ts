/**
 * Wave 3 gesture-back handler for Preet mobile navigation.
 *
 * Re-exports the existing layer arbitration stack so dispatcher callers can
 * import from either module, and adds deterministic Wave 3 step precedence:
 * CommandPalette / Modal / Popup -> NowPlayingStage -> CollectionDetail ->
 * Explore/Library/Search -> Home -> delegate to OS.
 *
 * Pure module: zero top-level "nsh" imports so tests run directly under bun test.
 */

import type { BackLayer } from "./back_stack";

export {
  BACK_LAYER_PRIORITY,
  resolveBackAction,
  createBackDispatcher,
  bindNshBackHandler,
} from "./back_stack";
export type {
  BackActionResult,
  BackDispatcher,
  BackLayer,
  BackLayerRegistration,
  BackProgressEvent,
  NshBackHandlerLike,
} from "./back_stack";

/** Wave 3 deterministic mobile gesture-back precedence, highest priority first. */
export const WAVE3_BACK_PRECEDENCE = [
  "overlay-sheet",
  "now-playing-stage",
  "collection-detail",
  "secondary-tab",
  "home",
  "os-exit",
] as const;

export type Wave3BackStep = (typeof WAVE3_BACK_PRECEDENCE)[number];

export interface Wave3BackState {
  /** CommandPalette / Modal / Popup / BottomSheet is open. */
  readonly overlayOpen?: boolean;
  readonly nowPlayingOpen?: boolean;
  readonly collectionDetailOpen?: boolean;
  /** Current tab id: "home" | "explore" | "library" | "search" | "rooms" | ... */
  readonly activeTab?: string;
}

export type Wave3BackStepHandler = () => boolean | void;

/** Back handlers keyed by the resolved Wave 3 step; returning `false` declines the press. */
export type Wave3BackHandlers = Partial<Record<Wave3BackStep, Wave3BackStepHandler>>;

export interface Wave3BackResult {
  readonly step: Wave3BackStep;
  readonly handled: boolean;
}

export type Wave3BackController = () => Wave3BackResult;

function isSecondaryTab(activeTab: unknown): boolean {
  if (typeof activeTab !== "string") return false;
  const normalized = activeTab.trim().toLowerCase();
  return normalized.length > 0 && normalized !== "home";
}

/**
 * Returns the deterministic unwind chain of active Wave 3 back steps from
 * highest priority down to `"os-exit"`. Home with nothing layered above yields
 * `["os-exit"]` so the user is never trapped on the root tab.
 */
export function resolveWave3BackChain(state: Wave3BackState): Wave3BackStep[] {
  const chain: Wave3BackStep[] = [];
  if (state.overlayOpen) chain.push("overlay-sheet");
  if (state.nowPlayingOpen) chain.push("now-playing-stage");
  if (state.collectionDetailOpen) chain.push("collection-detail");
  if (isSecondaryTab(state.activeTab)) chain.push("secondary-tab");
  chain.push("os-exit");
  return chain;
}

/**
 * Resolves the highest-priority Wave 3 back step for the current UI state.
 * Home with nothing layered above delegates to the OS so the user is never
 * trapped on the root tab.
 */
export function resolveWave3BackStep(state: Wave3BackState): Wave3BackStep {
  return resolveWave3BackChain(state)[0]!;
}

/** Maps a Wave 3 step onto the shared back-layer vocabulary. */
export function mapWave3StepToBackLayer(step: Wave3BackStep): BackLayer {
  switch (step) {
    case "overlay-sheet":
      return "bottom-sheet";
    case "now-playing-stage":
      return "now-playing-overlay";
    case "collection-detail":
      return "nav-stack";
    case "secondary-tab":
      return "non-home-tab";
    case "home":
    case "os-exit":
      return "exit-app";
  }
}

/**
 * Creates a controller that deterministically unwinds the active Wave 3 back
 * chain in strict precedence order. If a step has no handler or its handler
 * explicitly returns `false`, unwinding continues to the next active step
 * until a handler consumes the press or `"os-exit"` delegates to the OS.
 */
export function createWave3BackController(
  getState: () => Wave3BackState,
  handlers: Wave3BackHandlers,
): Wave3BackController {
  return () => {
    const chain = resolveWave3BackChain(getState());
    for (let i = 0; i < chain.length; i++) {
      const step = chain[i]!;
      const handler = handlers[step];
      if (!handler) continue;
      if (handler() !== false) return { step, handled: true };
    }
    return { step: "os-exit", handled: false };
  };
}
