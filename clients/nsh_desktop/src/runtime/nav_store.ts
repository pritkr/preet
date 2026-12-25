// Typed navigation history store for Preet NSH desktop.
// Zero node:* imports; compatible with both NSH QuickJS and Bun.
//
// Design notes:
// - Every navigation entry receives a unique monotonic `entryId` so history
//   truncation or max-depth eviction can never alias stale async results.
// - A single active AbortController backs the current entry. Navigating forward,
//   going back, replacing, truncating, or disposing aborts the previous entry's
//   signal and allocates a fresh signal for the newly active entry.
// - Theater overlay is intentionally orthogonal to browse history: opening or
//   closing it does NOT push/pop/truncate entries or abort browse requests.

export const NAV_MAX_DEPTH = 50;

export type NavRoute =
  | "home"
  | "explore"
  | "search"
  | "library"
  | "collection"
  | "watch"
  | "downloads"
  | "themes"
  | "settings"
  | "account";

export interface NavEntryState {
  readonly entryId: string;
  readonly route: NavRoute;
  readonly params?: Readonly<Record<string, string>>;
  readonly query?: string;
  readonly filter?: string;
  readonly libraryTab?: string;
  readonly sort?: string;
  readonly scrollY?: number;
  readonly focusedItemId?: string;
  readonly sidecarTab?: string;
}

export type NavEntryPatch = Partial<Omit<NavEntryState, "entryId" | "route">>;

export interface NavAbortSignal {
  readonly aborted: boolean;
  addEventListener?(type: "abort", listener: () => void, options?: { once?: boolean }): void;
  removeEventListener?(type: "abort", listener: () => void): void;
}

export interface NavSnapshot {
  readonly current: NavEntryState;
  readonly canBack: boolean;
  readonly canForward: boolean;
  readonly index: number;
  readonly depth: number;
  readonly theaterOpen: boolean;
}

export type NavListener = (snapshot: NavSnapshot) => void;

export interface NavStoreOptions {
  readonly initialRoute?: NavRoute;
  readonly initialState?: NavEntryPatch;
  readonly maxDepth?: number;
}

export interface NavStore {
  push(route: NavRoute, init?: NavEntryPatch): NavEntryState;
  replace(route: NavRoute, init?: NavEntryPatch): NavEntryState;
  back(): NavEntryState | null;
  forward(): NavEntryState | null;
  canBack(): boolean;
  canForward(): boolean;
  updateCurrentState(patch: NavEntryPatch): NavEntryState;
  getCurrent(): NavEntryState;
  getSignal(): NavAbortSignal;
  getDepth(): number;
  getIndex(): number;
  getHistory(): readonly NavEntryState[];
  openTheater(): void;
  closeTheater(): void;
  isTheaterOpen(): boolean;
  subscribe(listener: NavListener): () => void;
  dispose(): void;
}

interface InternalAbortController {
  readonly signal: NavAbortSignal;
  abort(): void;
}

function createAbortControllerSafe(): InternalAbortController {
  if (typeof AbortController !== "undefined") {
    const controller = new AbortController();
    return {
      signal: controller.signal,
      abort: () => {
        if (!controller.signal.aborted) {
          controller.abort();
        }
      },
    };
  }

  let aborted = false;
  const listeners: Array<{ fn: () => void; once: boolean }> = [];
  const signal: NavAbortSignal = {
    get aborted() {
      return aborted;
    },
    addEventListener(type: "abort", listener: () => void, options?: { once?: boolean }) {
      if (type !== "abort") return;
      if (aborted) {
        listener();
        return;
      }
      listeners.push({ fn: listener, once: Boolean(options?.once) });
    },
    removeEventListener(type: "abort", listener: () => void) {
      if (type !== "abort") return;
      for (let i = listeners.length - 1; i >= 0; i--) {
        if (listeners[i].fn === listener) {
          listeners.splice(i, 1);
        }
      }
    },
  };

  return {
    signal,
    abort() {
      if (aborted) return;
      aborted = true;
      const snapshot = listeners.slice();
      listeners.length = 0;
      for (let i = 0; i < snapshot.length; i++) {
        try {
          snapshot[i].fn();
        } catch {
          // Ignore listener exceptions during abort propagation.
        }
      }
    },
  };
}

function cloneParams(
  params?: Readonly<Record<string, string>>
): Readonly<Record<string, string>> | undefined {
  if (!params || typeof params !== "object") return undefined;
  const out: Record<string, string> = {};
  const keys = Object.keys(params);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    const value = params[key];
    if (typeof value === "string") {
      out[key] = value;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function normalizeScrollY(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
  return value < 0 ? 0 : value;
}

function applyPatch(base: NavEntryState, patch?: NavEntryPatch): NavEntryState {
  if (!patch) return base;
  const next: {
    entryId: string;
    route: NavRoute;
    params?: Readonly<Record<string, string>>;
    query?: string;
    filter?: string;
    libraryTab?: string;
    sort?: string;
    scrollY?: number;
    focusedItemId?: string;
    sidecarTab?: string;
  } = {
    entryId: base.entryId,
    route: base.route,
    ...(base.params !== undefined ? { params: cloneParams(base.params) } : {}),
    ...(base.query !== undefined ? { query: base.query } : {}),
    ...(base.filter !== undefined ? { filter: base.filter } : {}),
    ...(base.libraryTab !== undefined ? { libraryTab: base.libraryTab } : {}),
    ...(base.sort !== undefined ? { sort: base.sort } : {}),
    ...(base.scrollY !== undefined ? { scrollY: base.scrollY } : {}),
    ...(base.focusedItemId !== undefined ? { focusedItemId: base.focusedItemId } : {}),
    ...(base.sidecarTab !== undefined ? { sidecarTab: base.sidecarTab } : {}),
  };

  if ("params" in patch) {
    const cloned = cloneParams(patch.params);
    if (cloned !== undefined) next.params = cloned;
    else delete next.params;
  }
  if ("query" in patch) {
    if (typeof patch.query === "string") next.query = patch.query;
    else delete next.query;
  }
  if ("filter" in patch) {
    if (typeof patch.filter === "string") next.filter = patch.filter;
    else delete next.filter;
  }
  if ("libraryTab" in patch) {
    if (typeof patch.libraryTab === "string") next.libraryTab = patch.libraryTab;
    else delete next.libraryTab;
  }
  if ("sort" in patch) {
    if (typeof patch.sort === "string") next.sort = patch.sort;
    else delete next.sort;
  }
  if ("scrollY" in patch) {
    const norm = normalizeScrollY(patch.scrollY);
    if (norm !== undefined) next.scrollY = norm;
    else delete next.scrollY;
  }
  if ("focusedItemId" in patch) {
    if (typeof patch.focusedItemId === "string") next.focusedItemId = patch.focusedItemId;
    else delete next.focusedItemId;
  }
  if ("sidecarTab" in patch) {
    if (typeof patch.sidecarTab === "string") next.sidecarTab = patch.sidecarTab;
    else delete next.sidecarTab;
  }

  return next;
}

function cloneEntry(entry: NavEntryState): NavEntryState {
  return entry.params !== undefined ? { ...entry, params: cloneParams(entry.params) } : { ...entry };
}

export function createNavStore(options: NavStoreOptions = {}): NavStore {
  const rawMax = options.maxDepth;
  const maxDepth =
    typeof rawMax === "number" && Number.isFinite(rawMax) && rawMax >= 1
      ? Math.floor(rawMax)
      : NAV_MAX_DEPTH;

  let nextEntrySeq = 0;
  const allocateEntryId = (): string => {
    nextEntrySeq += 1;
    return `nav_${nextEntrySeq}`;
  };

  const makeEntry = (route: NavRoute, init?: NavEntryPatch): NavEntryState =>
    applyPatch({ entryId: allocateEntryId(), route }, init);

  const stack: NavEntryState[] = [makeEntry(options.initialRoute ?? "home", options.initialState)];
  let index = 0;
  let theaterOpen = false;
  let disposed = false;
  let activeController: InternalAbortController = createAbortControllerSafe();
  const listeners = new Set<NavListener>();

  const snapshot = (): NavSnapshot => ({
    current: cloneEntry(stack[index]),
    canBack: index > 0,
    canForward: index < stack.length - 1,
    index,
    depth: stack.length,
    theaterOpen,
  });

  const emit = (): void => {
    if (disposed || listeners.size === 0) return;
    const snap = snapshot();
    const list = Array.from(listeners);
    for (let i = 0; i < list.length; i++) {
      try {
        list[i](snap);
      } catch {
        // Isolate listener failures so navigation remains consistent.
      }
    }
  };

  const rotateController = (): void => {
    const prev = activeController;
    activeController = createAbortControllerSafe();
    prev.abort();
  };

  return {
    push(route: NavRoute, init?: NavEntryPatch): NavEntryState {
      if (disposed) return cloneEntry(stack[index]);

      if (index < stack.length - 1) {
        stack.splice(index + 1);
      }

      const entry = makeEntry(route, init);
      stack.push(entry);

      if (stack.length > maxDepth) {
        const overflow = stack.length - maxDepth;
        stack.splice(0, overflow);
      }

      index = stack.length - 1;
      rotateController();
      emit();
      return cloneEntry(stack[index]);
    },

    replace(route: NavRoute, init?: NavEntryPatch): NavEntryState {
      if (disposed) return cloneEntry(stack[index]);

      const entry = makeEntry(route, init);
      stack[index] = entry;
      rotateController();
      emit();
      return cloneEntry(stack[index]);
    },

    back(): NavEntryState | null {
      if (disposed || index <= 0) return null;
      index -= 1;
      rotateController();
      emit();
      return cloneEntry(stack[index]);
    },

    forward(): NavEntryState | null {
      if (disposed || index >= stack.length - 1) return null;
      index += 1;
      rotateController();
      emit();
      return cloneEntry(stack[index]);
    },

    canBack(): boolean {
      return index > 0;
    },

    canForward(): boolean {
      return index < stack.length - 1;
    },

    updateCurrentState(patch: NavEntryPatch): NavEntryState {
      if (disposed) return cloneEntry(stack[index]);
      stack[index] = applyPatch(stack[index], patch);
      emit();
      return cloneEntry(stack[index]);
    },

    getCurrent(): NavEntryState {
      return cloneEntry(stack[index]);
    },

    getSignal(): NavAbortSignal {
      return activeController.signal;
    },

    getDepth(): number {
      return stack.length;
    },

    getIndex(): number {
      return index;
    },

    getHistory(): readonly NavEntryState[] {
      return stack.map(cloneEntry);
    },

    openTheater(): void {
      if (disposed || theaterOpen) return;
      theaterOpen = true;
      emit();
    },

    closeTheater(): void {
      if (disposed || !theaterOpen) return;
      theaterOpen = false;
      emit();
    },

    isTheaterOpen(): boolean {
      return theaterOpen;
    },

    subscribe(listener: NavListener): () => void {
      if (disposed) return () => {};
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    dispose(): void {
      if (disposed) return;
      disposed = true;
      activeController.abort();
      listeners.clear();
    },
  };
}
