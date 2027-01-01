// Navigation history store for Preet desktop.
// Keeps the frozen v1 `createNavStore` contract intact AND adds `createExtendedNavStore`
// for deep routes (Explore, Listen Together, Playlist/Album/Artist/Podcast/Video detail,
// extended Library tabs, Settings sub-pages, Account/Channel Switcher, and Command Palette).
// Pure, zero timers, zero node:* imports; immutable snapshots.

import type {
  CollectionRef,
  NavEntry,
  NavSnapshot,
  NavStore,
  OverlayLayer,
  RouteId,
} from "../model/v1_contracts";

export const NAV_MAX_DEPTH = 50;

const VALID_ROUTES: Readonly<Record<string, RouteId>> = {
  home: "home",
  search: "search",
  library: "library",
  collection: "collection",
};

const VALID_LIBRARY_TABS: Readonly<Record<string, NavEntry["libraryTab"] & string>> = {
  songs: "songs",
  albums: "albums",
  playlists: "playlists",
};

const VALID_OVERLAYS: Readonly<Record<string, Exclude<OverlayLayer, null>>> = {
  now_playing: "now_playing",
  queue: "queue",
  settings: "settings",
};

type NewEntryInput = Omit<NavEntry, "id" | "scrollY"> & { scrollY?: number };
type InitialNav = Partial<Pick<NavEntry, "route" | "query" | "collection" | "libraryTab">>;

function normalizeScrollY(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return 0;
  return Math.round(value);
}

function normalizeRoute(value: unknown): RouteId {
  return typeof value === "string" && value in VALID_ROUTES ? VALID_ROUTES[value] : "home";
}

function normalizeLibraryTab(value: unknown): NavEntry["libraryTab"] | undefined {
  if (typeof value !== "string") return undefined;
  return value in VALID_LIBRARY_TABS ? VALID_LIBRARY_TABS[value] : undefined;
}

function buildEntry(id: string, input: NewEntryInput): NavEntry {
  const route = normalizeRoute(input.route);
  const libraryTab = normalizeLibraryTab(input.libraryTab);
  return {
    id,
    route,
    ...(typeof input.query === "string" ? { query: input.query } : {}),
    ...(input.collection !== undefined ? { collection: input.collection } : {}),
    ...(libraryTab !== undefined ? { libraryTab } : {}),
    scrollY: normalizeScrollY(input.scrollY),
  };
}

export function createNavStore(initial?: InitialNav): NavStore {
  let entrySeq = 0;
  const nextId = (): string => {
    entrySeq += 1;
    return `nav_${entrySeq}`;
  };

  const initialInput: NewEntryInput = {
    route: normalizeRoute(initial?.route),
    ...(initial?.query !== undefined ? { query: initial.query } : {}),
    ...(initial?.collection !== undefined ? { collection: initial.collection } : {}),
    ...(initial?.libraryTab !== undefined ? { libraryTab: initial.libraryTab } : {}),
  };
  const first = buildEntry(nextId(), initialInput);

  let stack: NavEntry[] = [first];
  let index = 0;
  let overlay: OverlayLayer = null;
  let nowPlayingTab: "lyrics" | "queue" = "lyrics";

  let cached: NavSnapshot | null = null;

  const buildSnapshot = (): NavSnapshot => {
    const active = stack[index] ?? stack[stack.length - 1];
    return {
      stack: stack.slice(),
      index,
      active,
      canBack: index > 0,
      canForward: index < stack.length - 1,
      overlay,
      nowPlayingTab,
    };
  };

  const getSnapshot = (): NavSnapshot => {
    if (cached === null) cached = buildSnapshot();
    return cached;
  };

  const listeners = new Set<(snap: NavSnapshot) => void>();

  const emit = (): void => {
    cached = null;
    if (listeners.size === 0) return;
    const snap = getSnapshot();
    const list = Array.from(listeners);
    for (let i = 0; i < list.length; i++) {
      try {
        list[i](snap);
      } catch {
        // Listener failures must never corrupt navigation state.
      }
    }
  };

  const truncateForward = (): void => {
    if (index < stack.length - 1) {
      stack = stack.slice(0, index + 1);
    }
  };

  return {
    getSnapshot,

    subscribe(listener: (snap: NavSnapshot) => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    push(entry: NewEntryInput): void {
      truncateForward();
      const built = buildEntry(nextId(), entry);
      stack = [...stack, built];
      if (stack.length > NAV_MAX_DEPTH) {
        stack = stack.slice(stack.length - NAV_MAX_DEPTH);
      }
      index = stack.length - 1;
      emit();
    },

    replace(entry: NewEntryInput): void {
      const built = buildEntry(nextId(), entry);
      const nextStack = stack.slice();
      nextStack[index] = built;
      stack = nextStack;
      emit();
    },

    patchActive(patch: Partial<Pick<NavEntry, "query" | "scrollY" | "libraryTab">>): void {
      const current = stack[index];
      if (!current) return;
      const next: {
        -readonly [K in keyof NavEntry]: NavEntry[K];
      } = { ...current };
      let changed = false;

      if ("query" in patch) {
        if (typeof patch.query === "string") {
          if (next.query !== patch.query) {
            next.query = patch.query;
            changed = true;
          }
        } else if (next.query !== undefined) {
          delete next.query;
          changed = true;
        }
      }
      if ("libraryTab" in patch) {
        const tab = patch.libraryTab;
        if (tab === "songs" || tab === "albums" || tab === "playlists") {
          if (next.libraryTab !== tab) {
            next.libraryTab = tab;
            changed = true;
          }
        } else if (next.libraryTab !== undefined) {
          delete next.libraryTab;
          changed = true;
        }
      }
      if ("scrollY" in patch && typeof patch.scrollY === "number") {
        const scrollY = normalizeScrollY(patch.scrollY);
        if (next.scrollY !== scrollY) {
          next.scrollY = scrollY;
          changed = true;
        }
      }

      if (!changed) return;
      const nextStack = stack.slice();
      nextStack[index] = next;
      stack = nextStack;
      emit();
    },

    back(): boolean {
      if (index <= 0) return false;
      index -= 1;
      emit();
      return true;
    },

    forward(): boolean {
      if (index >= stack.length - 1) return false;
      index += 1;
      emit();
      return true;
    },

    setOverlay(layer: OverlayLayer): void {
      const normalized: OverlayLayer =
        layer === null
          ? null
          : typeof layer === "string" && layer in VALID_OVERLAYS
            ? VALID_OVERLAYS[layer]
            : overlay;
      if (normalized === overlay) return;
      overlay = normalized;
      emit();
    },

    toggleOverlay(layer: Exclude<OverlayLayer, null>): void {
      const normalized = layer in VALID_OVERLAYS ? VALID_OVERLAYS[layer] : null;
      if (normalized === null) return;
      overlay = overlay === normalized ? null : normalized;
      emit();
    },

    setNowPlayingTab(tab: "lyrics" | "queue"): void {
      if (tab !== "lyrics" && tab !== "queue") return;
      if (nowPlayingTab === tab) return;
      nowPlayingTab = tab;
      emit();
    },

    closeTopLayer(): boolean {
      if (overlay === null) return false;
      overlay = null;
      emit();
      return true;
    },
  };
}

// ===========================================================================
// Extended Navigation Store — deep routes, settings sub-pages, account
// switcher, and Command Palette state.
// ===========================================================================

export type ExtendedRouteId =
  | "home"
  | "explore"
  | "search"
  | "library"
  | "listen_together"
  | "collection"
  | "video";

export type ExtendedCollectionKind = "album" | "playlist" | "artist" | "podcast";

export type ExtendedLibraryTab =
  | "songs"
  | "albums"
  | "playlists"
  | "artists"
  | "podcasts"
  | "downloads"
  | "history";

export type SettingsSubPageId =
  | "playback"
  | "sound"
  | "equalizer"
  | "lyrics"
  | "music_videos"
  | "themes"
  | "appearance"
  | "mini_player"
  | "account";

export type ExtendedOverlayLayer =
  | "now_playing"
  | "queue"
  | "settings"
  | "account_switcher"
  | "command_palette"
  | null;

export interface ExtendedCollectionRef {
  readonly browseId: string;
  readonly kind: ExtendedCollectionKind;
  readonly title: string;
  readonly subtitle?: string;
  readonly artworkUrl?: string;
}

export interface VideoRouteRef {
  readonly videoId: string;
  readonly title?: string;
  readonly artist?: string;
  readonly artworkUrl?: string;
}

export interface ExtendedNavEntry {
  readonly id: string;
  readonly route: ExtendedRouteId;
  readonly query?: string;
  readonly collection?: ExtendedCollectionRef;
  readonly video?: VideoRouteRef;
  readonly libraryTab?: ExtendedLibraryTab;
  readonly roomCode?: string;
  readonly scrollY: number;
}

export type NewExtendedNavEntryInput = Omit<ExtendedNavEntry, "id" | "scrollY"> & {
  scrollY?: number;
};

export interface ExtendedNavSnapshot {
  readonly stack: readonly ExtendedNavEntry[];
  readonly index: number;
  readonly active: ExtendedNavEntry;
  readonly canBack: boolean;
  readonly canForward: boolean;
  readonly overlay: ExtendedOverlayLayer;
  readonly nowPlayingTab: "lyrics" | "queue";
  readonly settingsSection: SettingsSubPageId;
  readonly paletteOpen: boolean;
  readonly paletteQuery: string;
  readonly accountSwitcherOpen: boolean;
}

export interface ExtendedNavStore {
  getSnapshot(): ExtendedNavSnapshot;
  subscribe(listener: (snap: ExtendedNavSnapshot) => void): () => void;
  push(entry: NewExtendedNavEntryInput): void;
  replace(entry: NewExtendedNavEntryInput): void;
  patchActive(
    patch: Partial<
      Pick<ExtendedNavEntry, "query" | "scrollY" | "libraryTab" | "roomCode">
    >,
  ): void;
  back(): boolean;
  forward(): boolean;
  setOverlay(layer: ExtendedOverlayLayer): void;
  toggleOverlay(layer: Exclude<ExtendedOverlayLayer, null>): void;
  setNowPlayingTab(tab: "lyrics" | "queue"): void;
  setSettingsSection(section: SettingsSubPageId): void;
  openSettings(section?: SettingsSubPageId): void;
  openPalette(initialQuery?: string): void;
  closePalette(): void;
  togglePalette(): void;
  setPaletteQuery(query: string): void;
  openAccountSwitcher(): void;
  closeAccountSwitcher(): void;
  toggleAccountSwitcher(): void;
  navigateHome(): void;
  navigateExplore(): void;
  navigateSearch(query?: string): void;
  navigateLibrary(tab?: ExtendedLibraryTab): void;
  navigateListenTogether(roomCode?: string): void;
  openCollection(ref: ExtendedCollectionRef | CollectionRef): void;
  openVideo(video: VideoRouteRef): void;
  closeTopLayer(): boolean;
}

const VALID_EXTENDED_ROUTES: Readonly<Record<string, ExtendedRouteId>> = {
  home: "home",
  explore: "explore",
  search: "search",
  library: "library",
  listen_together: "listen_together",
  collection: "collection",
  video: "video",
};

const VALID_EXTENDED_LIBRARY_TABS: Readonly<Record<string, ExtendedLibraryTab>> = {
  songs: "songs",
  albums: "albums",
  playlists: "playlists",
  artists: "artists",
  podcasts: "podcasts",
  downloads: "downloads",
  history: "history",
};

const VALID_SETTINGS_SECTIONS: Readonly<Record<string, SettingsSubPageId>> = {
  playback: "playback",
  sound: "sound",
  equalizer: "equalizer",
  lyrics: "lyrics",
  music_videos: "music_videos",
  themes: "themes",
  appearance: "appearance",
  mini_player: "mini_player",
  account: "account",
};

const VALID_EXTENDED_OVERLAYS: Readonly<
  Record<string, Exclude<ExtendedOverlayLayer, null>>
> = {
  now_playing: "now_playing",
  queue: "queue",
  settings: "settings",
  account_switcher: "account_switcher",
  command_palette: "command_palette",
};

function normalizeExtendedRoute(value: unknown): ExtendedRouteId {
  return typeof value === "string" && value in VALID_EXTENDED_ROUTES
    ? VALID_EXTENDED_ROUTES[value]
    : "home";
}

function normalizeExtendedLibraryTab(value: unknown): ExtendedLibraryTab | undefined {
  if (typeof value !== "string") return undefined;
  return value in VALID_EXTENDED_LIBRARY_TABS
    ? VALID_EXTENDED_LIBRARY_TABS[value]
    : undefined;
}

function normalizeSettingsSection(
  value: unknown,
  fallback: SettingsSubPageId = "playback",
): SettingsSubPageId {
  if (typeof value !== "string") return fallback;
  return value in VALID_SETTINGS_SECTIONS ? VALID_SETTINGS_SECTIONS[value] : fallback;
}

function sanitizeVideoRef(ref: VideoRouteRef | undefined): VideoRouteRef | undefined {
  if (!ref || typeof ref.videoId !== "string") return undefined;
  const videoId = ref.videoId.trim();
  if (!videoId) return undefined;
  return {
    videoId,
    ...(typeof ref.title === "string" && ref.title.length > 0 ? { title: ref.title } : {}),
    ...(typeof ref.artist === "string" && ref.artist.length > 0 ? { artist: ref.artist } : {}),
    ...(typeof ref.artworkUrl === "string" && ref.artworkUrl.length > 0
      ? { artworkUrl: ref.artworkUrl }
      : {}),
  };
}

function sanitizeCollectionRef(
  ref: ExtendedCollectionRef | CollectionRef | undefined,
): ExtendedCollectionRef | undefined {
  if (!ref || typeof ref.browseId !== "string") return undefined;
  const browseId = ref.browseId.trim();
  if (!browseId) return undefined;
  const kind: ExtendedCollectionKind =
    ref.kind === "album" ||
    ref.kind === "playlist" ||
    ref.kind === "artist" ||
    ref.kind === "podcast"
      ? ref.kind
      : "playlist";
  return {
    browseId,
    kind,
    title: typeof ref.title === "string" ? ref.title : "",
    ...(typeof ref.subtitle === "string" && ref.subtitle.length > 0
      ? { subtitle: ref.subtitle }
      : {}),
    ...(typeof ref.artworkUrl === "string" && ref.artworkUrl.length > 0
      ? { artworkUrl: ref.artworkUrl }
      : {}),
  };
}

function buildExtendedEntry(id: string, input: NewExtendedNavEntryInput): ExtendedNavEntry {
  const route = normalizeExtendedRoute(input.route);
  const libraryTab = normalizeExtendedLibraryTab(input.libraryTab);
  const collection = sanitizeCollectionRef(input.collection);
  const video = sanitizeVideoRef(input.video);
  const roomCode =
    typeof input.roomCode === "string" && input.roomCode.trim().length > 0
      ? input.roomCode.trim().toUpperCase()
      : undefined;
  return {
    id,
    route,
    ...(typeof input.query === "string" ? { query: input.query } : {}),
    ...(collection !== undefined ? { collection } : {}),
    ...(video !== undefined ? { video } : {}),
    ...(libraryTab !== undefined ? { libraryTab } : {}),
    ...(roomCode !== undefined ? { roomCode } : {}),
    scrollY: normalizeScrollY(input.scrollY),
  };
}

function computePrimaryOverlay(
  baseOverlay: Exclude<ExtendedOverlayLayer, "command_palette" | "account_switcher" | null> | null,
  accountSwitcherOpen: boolean,
  paletteOpen: boolean,
): ExtendedOverlayLayer {
  if (paletteOpen) return "command_palette";
  if (accountSwitcherOpen) return "account_switcher";
  return baseOverlay;
}

export interface InitialExtendedNav
  extends Partial<
    Pick<ExtendedNavEntry, "route" | "query" | "collection" | "video" | "libraryTab" | "roomCode">
  > {
  settingsSection?: SettingsSubPageId;
}

export function createExtendedNavStore(initial?: InitialExtendedNav): ExtendedNavStore {
  let entrySeq = 0;
  const nextId = (): string => {
    entrySeq += 1;
    return `nav_${entrySeq}`;
  };

  const first = buildExtendedEntry(nextId(), {
    route: normalizeExtendedRoute(initial?.route),
    ...(initial?.query !== undefined ? { query: initial.query } : {}),
    ...(initial?.collection !== undefined ? { collection: initial.collection } : {}),
    ...(initial?.video !== undefined ? { video: initial.video } : {}),
    ...(initial?.libraryTab !== undefined ? { libraryTab: initial.libraryTab } : {}),
    ...(initial?.roomCode !== undefined ? { roomCode: initial.roomCode } : {}),
  });

  let stack: ExtendedNavEntry[] = [first];
  let index = 0;
  let baseOverlay: "now_playing" | "queue" | "settings" | null = null;
  let accountSwitcherOpen = false;
  let paletteOpen = false;
  let paletteQuery = "";
  let nowPlayingTab: "lyrics" | "queue" = "lyrics";
  let settingsSection: SettingsSubPageId = normalizeSettingsSection(
    initial?.settingsSection,
    "playback",
  );
  let cached: ExtendedNavSnapshot | null = null;

  const buildSnapshot = (): ExtendedNavSnapshot => {
    const active = stack[index] ?? stack[stack.length - 1];
    return {
      stack: stack.slice(),
      index,
      active,
      canBack: index > 0,
      canForward: index < stack.length - 1,
      overlay: computePrimaryOverlay(baseOverlay, accountSwitcherOpen, paletteOpen),
      nowPlayingTab,
      settingsSection,
      paletteOpen,
      paletteQuery,
      accountSwitcherOpen,
    };
  };

  const getSnapshot = (): ExtendedNavSnapshot => {
    if (cached === null) cached = buildSnapshot();
    return cached;
  };

  const listeners = new Set<(snap: ExtendedNavSnapshot) => void>();

  const emit = (): void => {
    cached = null;
    if (listeners.size === 0) return;
    const snap = getSnapshot();
    const list = Array.from(listeners);
    for (let i = 0; i < list.length; i++) {
      try {
        list[i](snap);
      } catch {
        // Listener failures must never corrupt navigation state.
      }
    }
  };

  const truncateForward = (): void => {
    if (index < stack.length - 1) {
      stack = stack.slice(0, index + 1);
    }
  };

  const pushEntry = (entry: NewExtendedNavEntryInput): void => {
    truncateForward();
    const built = buildExtendedEntry(nextId(), entry);
    stack = [...stack, built];
    if (stack.length > NAV_MAX_DEPTH) {
      stack = stack.slice(stack.length - NAV_MAX_DEPTH);
    }
    index = stack.length - 1;
    // Close transient top layers when navigating to a new route so destination is visible.
    paletteOpen = false;
    paletteQuery = "";
    accountSwitcherOpen = false;
    emit();
  };

  return {
    getSnapshot,

    subscribe(listener: (snap: ExtendedNavSnapshot) => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    push: pushEntry,

    replace(entry: NewExtendedNavEntryInput): void {
      const built = buildExtendedEntry(nextId(), entry);
      const nextStack = stack.slice();
      nextStack[index] = built;
      stack = nextStack;
      emit();
    },

    patchActive(patch): void {
      const current = stack[index];
      if (!current) return;
      const next: {
        -readonly [K in keyof ExtendedNavEntry]: ExtendedNavEntry[K];
      } = { ...current };
      let changed = false;

      if ("query" in patch) {
        if (typeof patch.query === "string") {
          if (next.query !== patch.query) {
            next.query = patch.query;
            changed = true;
          }
        } else if (next.query !== undefined) {
          delete next.query;
          changed = true;
        }
      }
      if ("libraryTab" in patch) {
        const tab = normalizeExtendedLibraryTab(patch.libraryTab);
        if (tab !== undefined) {
          if (next.libraryTab !== tab) {
            next.libraryTab = tab;
            changed = true;
          }
        } else if (next.libraryTab !== undefined) {
          delete next.libraryTab;
          changed = true;
        }
      }
      if ("roomCode" in patch) {
        if (typeof patch.roomCode === "string" && patch.roomCode.trim().length > 0) {
          const code = patch.roomCode.trim().toUpperCase();
          if (next.roomCode !== code) {
            next.roomCode = code;
            changed = true;
          }
        } else if (next.roomCode !== undefined) {
          delete next.roomCode;
          changed = true;
        }
      }
      if ("scrollY" in patch && typeof patch.scrollY === "number") {
        const scrollY = normalizeScrollY(patch.scrollY);
        if (next.scrollY !== scrollY) {
          next.scrollY = scrollY;
          changed = true;
        }
      }

      if (!changed) return;
      const nextStack = stack.slice();
      nextStack[index] = next;
      stack = nextStack;
      emit();
    },

    back(): boolean {
      if (index <= 0) return false;
      index -= 1;
      emit();
      return true;
    },

    forward(): boolean {
      if (index >= stack.length - 1) return false;
      index += 1;
      emit();
      return true;
    },

    setOverlay(layer: ExtendedOverlayLayer): void {
      if (layer === null) {
        if (!paletteOpen && !accountSwitcherOpen && baseOverlay === null) return;
        paletteOpen = false;
        paletteQuery = "";
        accountSwitcherOpen = false;
        baseOverlay = null;
        emit();
        return;
      }
      if (typeof layer !== "string" || !(layer in VALID_EXTENDED_OVERLAYS)) return;
      const normalized = VALID_EXTENDED_OVERLAYS[layer];
      if (normalized === "command_palette") {
        if (paletteOpen) return;
        paletteOpen = true;
        emit();
        return;
      }
      if (normalized === "account_switcher") {
        if (accountSwitcherOpen && !paletteOpen) return;
        paletteOpen = false;
        accountSwitcherOpen = true;
        emit();
        return;
      }
      if (baseOverlay === normalized && !paletteOpen && !accountSwitcherOpen) return;
      paletteOpen = false;
      paletteQuery = "";
      accountSwitcherOpen = false;
      baseOverlay = normalized;
      emit();
    },

    toggleOverlay(layer: Exclude<ExtendedOverlayLayer, null>): void {
      if (typeof layer !== "string" || !(layer in VALID_EXTENDED_OVERLAYS)) return;
      const normalized = VALID_EXTENDED_OVERLAYS[layer];
      if (normalized === "command_palette") {
        paletteOpen = !paletteOpen;
        if (!paletteOpen) paletteQuery = "";
        emit();
        return;
      }
      if (normalized === "account_switcher") {
        accountSwitcherOpen = !accountSwitcherOpen;
        paletteOpen = false;
        emit();
        return;
      }
      paletteOpen = false;
      accountSwitcherOpen = false;
      baseOverlay = baseOverlay === normalized ? null : normalized;
      emit();
    },

    setNowPlayingTab(tab: "lyrics" | "queue"): void {
      if (tab !== "lyrics" && tab !== "queue") return;
      if (nowPlayingTab === tab) return;
      nowPlayingTab = tab;
      emit();
    },

    setSettingsSection(section: SettingsSubPageId): void {
      const next = normalizeSettingsSection(section, settingsSection);
      if (next === settingsSection) return;
      settingsSection = next;
      emit();
    },

    openSettings(section?: SettingsSubPageId): void {
      const nextSection =
        section !== undefined
          ? normalizeSettingsSection(section, settingsSection)
          : settingsSection;
      const unchanged =
        baseOverlay === "settings" &&
        !paletteOpen &&
        !accountSwitcherOpen &&
        settingsSection === nextSection;
      if (unchanged) return;
      settingsSection = nextSection;
      paletteOpen = false;
      paletteQuery = "";
      accountSwitcherOpen = false;
      baseOverlay = "settings";
      emit();
    },

    openPalette(initialQuery?: string): void {
      const q = typeof initialQuery === "string" ? initialQuery : "";
      if (paletteOpen && paletteQuery === q) return;
      paletteOpen = true;
      paletteQuery = q;
      emit();
    },

    closePalette(): void {
      if (!paletteOpen && paletteQuery === "") return;
      paletteOpen = false;
      paletteQuery = "";
      emit();
    },

    togglePalette(): void {
      paletteOpen = !paletteOpen;
      if (!paletteOpen) paletteQuery = "";
      emit();
    },

    setPaletteQuery(query: string): void {
      const safe = typeof query === "string" ? query : "";
      if (safe === paletteQuery) return;
      paletteQuery = safe;
      emit();
    },

    openAccountSwitcher(): void {
      if (accountSwitcherOpen && !paletteOpen) return;
      paletteOpen = false;
      paletteQuery = "";
      accountSwitcherOpen = true;
      emit();
    },

    closeAccountSwitcher(): void {
      if (!accountSwitcherOpen) return;
      accountSwitcherOpen = false;
      emit();
    },

    toggleAccountSwitcher(): void {
      accountSwitcherOpen = !accountSwitcherOpen;
      if (accountSwitcherOpen) {
        paletteOpen = false;
        paletteQuery = "";
      }
      emit();
    },

    navigateHome(): void {
      pushEntry({ route: "home" });
    },

    navigateExplore(): void {
      pushEntry({ route: "explore" });
    },

    navigateSearch(query?: string): void {
      pushEntry({
        route: "search",
        ...(typeof query === "string" ? { query } : {}),
      });
    },

    navigateLibrary(tab?: ExtendedLibraryTab): void {
      pushEntry({
        route: "library",
        libraryTab: normalizeExtendedLibraryTab(tab) ?? "songs",
      });
    },

    navigateListenTogether(roomCode?: string): void {
      pushEntry({
        route: "listen_together",
        ...(typeof roomCode === "string" && roomCode.trim().length > 0
          ? { roomCode: roomCode.trim().toUpperCase() }
          : {}),
      });
    },

    openCollection(ref: ExtendedCollectionRef | CollectionRef): void {
      const clean = sanitizeCollectionRef(ref);
      if (!clean) return;
      pushEntry({
        route: "collection",
        collection: clean,
      });
    },

    openVideo(video: VideoRouteRef): void {
      const clean = sanitizeVideoRef(video);
      if (!clean) return;
      pushEntry({
        route: "video",
        video: clean,
      });
    },

    closeTopLayer(): boolean {
      // Deterministic LIFO dismiss priority: palette -> account switcher -> base overlay.
      if (paletteOpen) {
        paletteOpen = false;
        paletteQuery = "";
        emit();
        return true;
      }
      if (accountSwitcherOpen) {
        accountSwitcherOpen = false;
        emit();
        return true;
      }
      if (baseOverlay !== null) {
        baseOverlay = null;
        emit();
        return true;
      }
      return false;
    },
  };
}

/**
 * Formats an extended route entry into a concise human-readable breadcrumb label.
 */
export function formatExtendedRouteLabel(entry: ExtendedNavEntry): string {
  switch (entry.route) {
    case "home":
      return "Home";
    case "explore":
      return "Explore";
    case "search":
      return entry.query && entry.query.trim().length > 0
        ? `Search: ${entry.query.trim()}`
        : "Search";
    case "library": {
      const tab = entry.libraryTab ?? "songs";
      const label = tab.charAt(0).toUpperCase() + tab.slice(1);
      return `Library · ${label}`;
    }
    case "listen_together":
      return entry.roomCode ? `Listen Together · ${entry.roomCode}` : "Listen Together";
    case "collection": {
      if (entry.collection?.title) return entry.collection.title;
      const kind = entry.collection?.kind ?? "playlist";
      return kind.charAt(0).toUpperCase() + kind.slice(1);
    }
    case "video":
      return entry.video?.title ? entry.video.title : "Music Video";
  }
}

/**
 * Maps an ExtendedRouteId back to the frozen v1 RouteId for legacy callers.
 */
export function toLegacyRouteId(route: ExtendedRouteId): RouteId {
  switch (route) {
    case "home":
    case "explore":
    case "listen_together":
      return "home";
    case "search":
      return "search";
    case "library":
      return "library";
    case "collection":
    case "video":
      return "collection";
  }
}
