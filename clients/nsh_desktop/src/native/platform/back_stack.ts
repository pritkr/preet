/**
 * Back-navigation arbitration for Preet across Android predictive back, desktop
 * Escape/back, iOS edge swipe, and web history — pure logic with zero `"nsh"`
 * imports so it runs directly under `bun test`.
 */

import type { TargetOs } from "./platform_types";

/** Highest priority first; `"exit-app"` always resolves last as the root fallthrough. */
export const BACK_LAYER_PRIORITY = [
  "modal-dialog",
  "popover",
  "bottom-sheet",
  "now-playing-overlay",
  "search-active",
  "nav-stack",
  "non-home-tab",
  "exit-app",
] as const;

export type BackLayer = (typeof BACK_LAYER_PRIORITY)[number];

export interface BackProgressEvent {
  readonly phase: "start" | "move" | "end" | "cancel";
  readonly progress: number;
  readonly edge?: "left" | "right";
}

export interface BackActionResult {
  readonly layer: BackLayer;
  readonly handled: boolean;
}

export interface BackLayerRegistration {
  readonly isActive: () => boolean;
  readonly onBack: () => boolean | void;
  readonly onProgress?: (event: BackProgressEvent) => void;
}

export interface BackDispatcher {
  register(layer: Exclude<BackLayer, "exit-app">, reg: BackLayerRegistration): () => void;
  dispatchPress(): BackActionResult;
  dispatchProgress(event: BackProgressEvent): BackLayer | null;
  activeLayers(): BackLayer[];
}

export interface NshBackHandlerLike {
  on(event: "press", listener: () => boolean | void): () => void;
  on(event: "progress", listener: (event: BackProgressEvent) => void): () => void;
}

type DismissibleLayer = "bottom-sheet" | "now-playing-overlay" | "nav-stack";

/** Layers whose gesture progress can be claimed; ordered by `BACK_LAYER_PRIORITY`. */
const GESTURE_DISMISSIBLE_LAYERS: readonly DismissibleLayer[] = [
  "bottom-sheet",
  "now-playing-overlay",
  "nav-stack",
];

const REGISTERABLE_LAYERS: readonly Exclude<BackLayer, "exit-app">[] = BACK_LAYER_PRIORITY.filter(
  (layer): layer is Exclude<BackLayer, "exit-app"> => layer !== "exit-app",
);

function clampProgress(progress: number): number {
  if (!Number.isFinite(progress)) return 0;
  if (progress <= 0) return 0;
  if (progress >= 1) return 1;
  return progress;
}

function normalizeProgressEvent(event: BackProgressEvent): BackProgressEvent {
  const progress = event.phase === "cancel" ? 0 : clampProgress(event.progress);
  return { ...event, progress };
}

/** Picks the highest-priority active layer; an empty or exit-only stack resolves to an unhandled exit. */
export function resolveBackAction(activeLayers: readonly BackLayer[]): BackActionResult {
  for (const layer of BACK_LAYER_PRIORITY) {
    if (layer === "exit-app") break;
    if (activeLayers.includes(layer)) return { layer, handled: true };
  }
  return { layer: "exit-app", handled: false };
}

export function createBackDispatcher(): BackDispatcher {
  const registry = new Map<Exclude<BackLayer, "exit-app">, BackLayerRegistration[]>();

  const activeRegistrations = (
    layer: Exclude<BackLayer, "exit-app">,
  ): BackLayerRegistration[] => {
    const regs = registry.get(layer);
    if (!regs || regs.length === 0) return [];
    return regs.filter((reg) => reg.isActive());
  };

  return {
    register(layer, reg) {
      const regs = registry.get(layer) ?? [];
      regs.push(reg);
      registry.set(layer, regs);
      return () => {
        const current = registry.get(layer);
        if (!current) return;
        const index = current.indexOf(reg);
        if (index === -1) return;
        current.splice(index, 1);
        if (current.length === 0) registry.delete(layer);
      };
    },

    dispatchPress() {
      for (const layer of REGISTERABLE_LAYERS) {
        const active = activeRegistrations(layer);
        for (let i = active.length - 1; i >= 0; i -= 1) {
          const result = active[i]!.onBack();
          if (result !== false) return { layer, handled: true };
        }
      }
      return { layer: "exit-app", handled: false };
    },

    dispatchProgress(event) {
      const normalized = normalizeProgressEvent(event);
      for (const layer of GESTURE_DISMISSIBLE_LAYERS) {
        const active = activeRegistrations(layer);
        if (active.length === 0) continue;
        for (let i = active.length - 1; i >= 0; i -= 1) {
          const onProgress = active[i]!.onProgress;
          if (onProgress) {
            onProgress(normalized);
            break;
          }
        }
        return layer;
      }
      return null;
    },

    activeLayers() {
      const layers: BackLayer[] = [];
      for (const layer of REGISTERABLE_LAYERS) {
        if (activeRegistrations(layer).length > 0) layers.push(layer);
      }
      return layers;
    },
  };
}

/**
 * Binds platform back events to a dispatcher. Only Android exposes predictive
 * back; every other OS (or a missing handler) gets a safe no-op unsubscribe.
 */
export function bindNshBackHandler(
  backHandler: NshBackHandlerLike | null | undefined,
  dispatcher: BackDispatcher,
  os: TargetOs,
): () => void {
  if (!backHandler || os !== "android") return () => {};
  const offPress = backHandler.on("press", () => dispatcher.dispatchPress().handled);
  const offProgress = backHandler.on("progress", (event) => {
    dispatcher.dispatchProgress(event);
  });
  return () => {
    offPress();
    offProgress();
  };
}
