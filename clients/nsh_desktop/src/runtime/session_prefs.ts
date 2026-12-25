// Session preferences & queue persistence extracted from NativeApp.tsx over MediaStorePort.
// Zero node:* imports; compatible with both NSH QuickJS and Bun.

import type { MediaStorePort } from "./backend_port";
import type { StoredQueueState, StoredSettings, StoredTrack } from "./store_client";

export type ThemeId = "studio" | "paper" | "nocturne" | "sleeve" | "blood";
export type AppearanceMode = "dark" | "light";
export type RepeatMode = "off" | "all" | "one";

export const DEFAULT_PERSIST_DEBOUNCE_MS = 300;
export const DEFAULT_HISTORY_FETCH_LIMIT = 24;

export const MIN_WINDOW_WIDTH = 480;
export const MAX_WINDOW_WIDTH = 7680;
export const MIN_WINDOW_HEIGHT = 360;
export const MAX_WINDOW_HEIGHT = 4320;
const MIN_WINDOW_POS = -16384;
const MAX_WINDOW_POS = 16384;

const VALID_THEMES = new Set<ThemeId>(["studio", "paper", "nocturne", "sleeve", "blood"]);

export interface WindowDimensions {
  readonly width: number;
  readonly height: number;
  readonly x?: number;
  readonly y?: number;
  readonly maximized?: boolean;
}

export interface ParsedSettings {
  readonly theme?: ThemeId;
  readonly themeMode?: AppearanceMode;
  readonly volume?: number;
  readonly muted?: boolean;
  readonly repeatMode?: RepeatMode;
  readonly shuffle?: boolean;
  readonly sponsorBlockEnabled?: boolean;
  readonly windowState?: WindowDimensions;
}

export interface QueueEntryIdentity {
  readonly videoId: string;
  readonly entryId?: string;
}

export interface QueueSnapshot {
  readonly activeVideoId: string | null;
  readonly activeEntryId?: string | null;
  readonly activeIndex?: number | null;
  readonly positionMs: number;
  readonly items: readonly StoredTrack[];
}

export interface HydratedSessionState {
  readonly likes: StoredTrack[];
  readonly history: StoredTrack[];
  readonly settings: ParsedSettings;
  readonly queue: StoredQueueState | null;
  readonly activeQueueIndex: number;
}

export interface SessionPrefsOptions {
  readonly debounceMs?: number;
  readonly historyLimit?: number;
}

export interface SessionPrefs {
  loadPersistedState(): Promise<HydratedSessionState>;
  persistQueueSoon(snapshot: QueueSnapshot): void;
  flush(): Promise<void>;
  saveTheme(theme: ThemeId, mode?: AppearanceMode): Promise<boolean>;
  saveVolume(volumePct: number): Promise<boolean>;
  saveMuted(muted: boolean): Promise<boolean>;
  saveShuffle(shuffle: boolean): Promise<boolean>;
  saveRepeatMode(mode: RepeatMode): Promise<boolean>;
  saveSponsorBlockEnabled(enabled: boolean): Promise<boolean>;
  saveWindowDimensions(dims: WindowDimensions): Promise<boolean>;
  dispose(): void;
}

function asNonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function validateWindowDimensions(raw: unknown): WindowDimensions | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const width = rec.width;
  const height = rec.height;

  if (typeof width !== "number" || !Number.isFinite(width)) return null;
  if (typeof height !== "number" || !Number.isFinite(height)) return null;
  if (width < MIN_WINDOW_WIDTH || width > MAX_WINDOW_WIDTH) return null;
  if (height < MIN_WINDOW_HEIGHT || height > MAX_WINDOW_HEIGHT) return null;

  const out: {
    width: number;
    height: number;
    x?: number;
    y?: number;
    maximized?: boolean;
  } = {
    width: Math.round(width),
    height: Math.round(height),
  };

  if (
    typeof rec.x === "number" &&
    Number.isFinite(rec.x) &&
    rec.x >= MIN_WINDOW_POS &&
    rec.x <= MAX_WINDOW_POS
  ) {
    out.x = Math.round(rec.x);
  }
  if (
    typeof rec.y === "number" &&
    Number.isFinite(rec.y) &&
    rec.y >= MIN_WINDOW_POS &&
    rec.y <= MAX_WINDOW_POS
  ) {
    out.y = Math.round(rec.y);
  }
  if (typeof rec.maximized === "boolean") {
    out.maximized = rec.maximized;
  }

  return out;
}

export function parseSettings(raw: StoredSettings | null | undefined): ParsedSettings {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};

  const out: {
    theme?: ThemeId;
    themeMode?: AppearanceMode;
    volume?: number;
    muted?: boolean;
    repeatMode?: RepeatMode;
    shuffle?: boolean;
    sponsorBlockEnabled?: boolean;
    windowState?: WindowDimensions;
  } = {};

  if (typeof raw.theme === "string" && VALID_THEMES.has(raw.theme as ThemeId)) {
    out.theme = raw.theme as ThemeId;
  }
  if (raw.themeMode === "dark" || raw.themeMode === "light") {
    out.themeMode = raw.themeMode;
  }
  if (typeof raw.volume === "number" && Number.isFinite(raw.volume)) {
    out.volume = Math.max(0, Math.min(200, Math.round(raw.volume)));
  }
  if (typeof raw.muted === "boolean") {
    out.muted = raw.muted;
  }
  if (raw.repeatMode === "off" || raw.repeatMode === "all" || raw.repeatMode === "one") {
    out.repeatMode = raw.repeatMode;
  }
  if (typeof raw.shuffle === "boolean") {
    out.shuffle = raw.shuffle;
  }
  if (typeof raw.sponsorBlockEnabled === "boolean") {
    out.sponsorBlockEnabled = raw.sponsorBlockEnabled;
  }
  const windowState = validateWindowDimensions(raw.windowState);
  if (windowState) {
    out.windowState = windowState;
  }

  return out;
}

/**
 * Resolves the active queue entry index with duplicate-track occurrence safety:
 *   1. Exact `activeEntryId` match
 *   2. Valid `activeIndex` whose `videoId === activeVideoId` (or if `activeVideoId` absent)
 *   3. First matching `activeVideoId` (legacy fallback)
 *   4. `0` if non-empty, else `-1`
 */
export function restoreQueueSelection<T extends QueueEntryIdentity>(
  saved: Pick<StoredQueueState, "activeEntryId" | "activeIndex" | "activeVideoId"> | null | undefined,
  entries: readonly T[]
): number {
  if (!entries || entries.length === 0) return -1;
  if (!saved) return 0;

  const targetEntryId = asNonEmptyString(saved.activeEntryId);
  if (targetEntryId !== null) {
    for (let i = 0; i < entries.length; i++) {
      if (entries[i].entryId === targetEntryId) {
        return i;
      }
    }
  }

  const targetVideoId = asNonEmptyString(saved.activeVideoId);
  const rawIndex = saved.activeIndex;
  if (
    typeof rawIndex === "number" &&
    Number.isFinite(rawIndex) &&
    Number.isInteger(rawIndex) &&
    rawIndex >= 0 &&
    rawIndex < entries.length
  ) {
    if (targetVideoId === null || entries[rawIndex].videoId === targetVideoId) {
      return rawIndex;
    }
  }

  if (targetVideoId !== null) {
    for (let i = 0; i < entries.length; i++) {
      if (entries[i].videoId === targetVideoId) {
        return i;
      }
    }
  }

  return 0;
}

export function normalizeQueueSnapshot(snapshot: QueueSnapshot): StoredQueueState {
  const items: StoredTrack[] = [];
  for (let i = 0; i < snapshot.items.length; i++) {
    const item = snapshot.items[i];
    const entryId = asNonEmptyString(item.entryId);
    items.push({
      videoId: item.videoId,
      title: item.title,
      artist: item.artist,
      ...(item.album !== undefined ? { album: item.album } : {}),
      ...(item.thumbnailUrl !== undefined ? { thumbnailUrl: item.thumbnailUrl } : {}),
      ...(item.durationMs !== undefined ? { durationMs: item.durationMs } : {}),
      ...(entryId !== null ? { entryId } : {}),
    });
  }

  const activeVideoId = asNonEmptyString(snapshot.activeVideoId);
  const positionMs =
    typeof snapshot.positionMs === "number" && Number.isFinite(snapshot.positionMs)
      ? Math.max(0, Math.round(snapshot.positionMs))
      : 0;

  let activeEntryId: string | null | undefined;
  if (snapshot.activeEntryId === null) {
    activeEntryId = null;
  } else if (typeof snapshot.activeEntryId === "string") {
    activeEntryId = asNonEmptyString(snapshot.activeEntryId);
  }

  let activeIndex: number | null | undefined;
  if (snapshot.activeIndex === null) {
    activeIndex = null;
  } else if (
    typeof snapshot.activeIndex === "number" &&
    Number.isFinite(snapshot.activeIndex) &&
    Number.isInteger(snapshot.activeIndex) &&
    snapshot.activeIndex >= 0 &&
    snapshot.activeIndex < items.length
  ) {
    activeIndex = snapshot.activeIndex;
  }

  return {
    activeVideoId,
    ...(activeEntryId !== undefined ? { activeEntryId } : {}),
    ...(activeIndex !== undefined ? { activeIndex } : {}),
    positionMs,
    items,
  };
}

export function createSessionPrefs(
  store: MediaStorePort,
  options: SessionPrefsOptions = {}
): SessionPrefs {
  const debounceMs =
    typeof options.debounceMs === "number" && Number.isFinite(options.debounceMs) && options.debounceMs >= 0
      ? Math.round(options.debounceMs)
      : DEFAULT_PERSIST_DEBOUNCE_MS;
  const historyLimit =
    typeof options.historyLimit === "number" && Number.isFinite(options.historyLimit) && options.historyLimit > 0
      ? Math.floor(options.historyLimit)
      : DEFAULT_HISTORY_FETCH_LIMIT;

  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pendingSnapshot: StoredQueueState | null = null;
  let saveTail: Promise<void> = Promise.resolve();

  const clearTimer = (): void => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const commitPending = (): Promise<void> => {
    clearTimer();
    const toSave = pendingSnapshot;
    pendingSnapshot = null;
    if (!toSave) return saveTail;
    const save = saveTail.then(() => store.saveQueue(toSave));
    saveTail = save.then(
      () => undefined,
      () => undefined
    );
    return save;
  };

  return {
    async loadPersistedState(): Promise<HydratedSessionState> {
      const [likes, history, savedQueue, rawSettings] = await Promise.all([
        store.fetchLikes(),
        store.fetchHistory(historyLimit),
        store.fetchQueue(),
        store.fetchSettings(),
      ]);

      const settings = parseSettings(rawSettings);
      const queue = savedQueue && savedQueue.items.length > 0 ? savedQueue : null;
      const activeQueueIndex = queue ? restoreQueueSelection(queue, queue.items) : -1;

      return {
        likes,
        history,
        settings,
        queue,
        activeQueueIndex,
      };
    },

    persistQueueSoon(snapshot: QueueSnapshot): void {
      if (disposed) return;
      pendingSnapshot = normalizeQueueSnapshot(snapshot);
      clearTimer();
      timer = setTimeout(() => {
        timer = null;
        void commitPending().catch(() => undefined);
      }, debounceMs);
    },

    async flush(): Promise<void> {
      if (disposed) return;
      await commitPending();
    },

    async saveTheme(theme: ThemeId, mode?: AppearanceMode): Promise<boolean> {
      if (disposed || !VALID_THEMES.has(theme)) return false;
      const okTheme = await store.saveSetting("theme", theme);
      if (mode === "dark" || mode === "light") {
        const okMode = await store.saveSetting("themeMode", mode);
        return okTheme && okMode;
      }
      return okTheme;
    },

    async saveVolume(volumePct: number): Promise<boolean> {
      if (disposed || typeof volumePct !== "number" || !Number.isFinite(volumePct)) return false;
      const clamped = Math.max(0, Math.min(200, Math.round(volumePct)));
      return store.saveSetting("volume", clamped);
    },

    async saveMuted(muted: boolean): Promise<boolean> {
      if (disposed || typeof muted !== "boolean") return false;
      return store.saveSetting("muted", muted);
    },

    async saveShuffle(shuffle: boolean): Promise<boolean> {
      if (disposed || typeof shuffle !== "boolean") return false;
      return store.saveSetting("shuffle", shuffle);
    },

    async saveRepeatMode(mode: RepeatMode): Promise<boolean> {
      if (disposed || (mode !== "off" && mode !== "all" && mode !== "one")) return false;
      return store.saveSetting("repeatMode", mode);
    },

    async saveSponsorBlockEnabled(enabled: boolean): Promise<boolean> {
      if (disposed || typeof enabled !== "boolean") return false;
      return store.saveSetting("sponsorBlockEnabled", enabled);
    },

    async saveWindowDimensions(dims: WindowDimensions): Promise<boolean> {
      if (disposed) return false;
      const validated = validateWindowDimensions(dims);
      if (!validated) return false;
      return store.saveSetting("windowState", validated);
    },

    dispose(): void {
      if (disposed) return;
      disposed = true;
      clearTimer();
      pendingSnapshot = null;
    },
  };
}
