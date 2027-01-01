// Bounded LRU stale-while-revalidate cache shared by catalog and browse APIs.
// Pure TypeScript: zero node:* imports, zero secrets/cookies in keys, NSH QuickJS safe.

export type SwrClock = () => number;

export interface SwrCacheOptions {
  readonly maxEntries?: number;
  readonly now?: SwrClock;
}

export interface SwrResult<T> {
  readonly value: T;
  readonly stale: boolean;
}

export interface SwrGetOptions<T> {
  readonly ttlMs: number;
  readonly signal?: AbortSignal;
  /** Skip serving cached entries and force a network load. */
  readonly bypassCache?: boolean;
  /**
   * When true and a stale entry exists, return it immediately and refresh in the
   * background. Defaults to false (blocking revalidate with stale-on-error fallback).
   */
  readonly staleWhileRevalidate?: boolean;
  /** Return false to prevent a failed or abort result from falling back to stale data. */
  readonly shouldServeStale?: (error: unknown) => boolean;
  /** Return false to skip storing a resolved value (e.g. null failures). */
  readonly shouldCache?: (value: T) => boolean;
}

interface CacheNode {
  readonly key: string;
  value: unknown;
  expiresAt: number;
  prev: CacheNode | null;
  next: CacheNode | null;
}

function readClock(now: SwrClock | undefined): number {
  try {
    const value = typeof now === "function" ? now() : Date.now();
    return typeof value === "number" && Number.isFinite(value) ? value : Date.now();
  } catch {
    return Date.now();
  }
}

function createAbortError(): Error {
  const err = new Error("Request cancelled.");
  err.name = "AbortError";
  return err;
}

function isAbortLike(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (error instanceof Error && error.name === "AbortError") return true;
  if (error !== null && typeof error === "object") {
    const rec = error as { name?: unknown; code?: unknown };
    if (rec.name === "AbortError" || rec.code === "aborted") return true;
  }
  return false;
}

function awaitWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(createAbortError());
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const onAbort = (): void => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      reject(createAbortError());
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener("abort", onAbort);
        reject(error);
      }
    );
  });
}

/**
 * Bounded LRU cache with per-request TTLs, in-flight promise deduplication and
 * offline/stale fallback. Backed by a Map + doubly-linked list for strict O(1)
 * recency promotion, eviction, update, and invalidation with zero Map
 * delete/reinsert churn or iterator allocation on eviction.
 */
interface InFlightEntry {
  promise: Promise<unknown>;
  invalidated: boolean;
}

export class SwrCache {
  private readonly maxEntries: number;
  private readonly now: SwrClock | undefined;
  private readonly entries = new Map<string, CacheNode>();
  private readonly inFlight = new Map<string, InFlightEntry>();
  private head: CacheNode | null = null;
  private tail: CacheNode | null = null;
  private generation = 0;

  constructor(options: SwrCacheOptions = {}) {
    const rawMax = options?.maxEntries;
    const max = typeof rawMax === "number" && Number.isFinite(rawMax) ? Math.floor(rawMax) : 256;
    this.maxEntries = Math.max(1, max);
    this.now = options?.now;
  }

  get size(): number {
    return this.entries.size;
  }

  keys(): string[] {
    const result: string[] = [];
    for (let node = this.head; node !== null; node = node.next) {
      result.push(node.key);
    }
    return result;
  }

  has(key: string): boolean {
    return this.entries.has(key);
  }

  invalidate(key: string): boolean {
    const pending = this.inFlight.get(key);
    if (pending) pending.invalidated = true;
    const node = this.entries.get(key);
    if (!node) return false;
    this.unlink(node);
    this.entries.delete(key);
    return true;
  }

  clear(): void {
    this.generation += 1;
    this.entries.clear();
    this.inFlight.clear();
    this.head = null;
    this.tail = null;
  }

  private unlink(node: CacheNode): void {
    const prev = node.prev;
    const next = node.next;
    if (prev !== null) {
      prev.next = next;
    } else {
      this.head = next;
    }
    if (next !== null) {
      next.prev = prev;
    } else {
      this.tail = prev;
    }
    node.prev = null;
    node.next = null;
  }

  private appendTail(node: CacheNode): void {
    node.prev = this.tail;
    node.next = null;
    if (this.tail !== null) {
      this.tail.next = node;
    } else {
      this.head = node;
    }
    this.tail = node;
  }

  private moveToTail(node: CacheNode): void {
    if (node === this.tail) return;
    this.unlink(node);
    this.appendTail(node);
  }

  private touch(key: string): CacheNode | undefined {
    const node = this.entries.get(key);
    if (!node) return undefined;
    this.moveToTail(node);
    return node;
  }

  private store(key: string, value: unknown, ttlMs: number): void {
    const ttl = typeof ttlMs === "number" && Number.isFinite(ttlMs) && ttlMs > 0 ? ttlMs : 0;
    if (ttl <= 0) return;
    const expiresAt = readClock(this.now) + ttl;
    const existing = this.entries.get(key);
    if (existing !== undefined) {
      existing.value = value;
      existing.expiresAt = expiresAt;
      this.moveToTail(existing);
      return;
    }
    while (this.entries.size >= this.maxEntries && this.head !== null) {
      const oldest = this.head;
      this.unlink(oldest);
      this.entries.delete(oldest.key);
    }
    const node: CacheNode = { key, value, expiresAt, prev: null, next: null };
    this.entries.set(key, node);
    this.appendTail(node);
  }

  private startLoad<T>(
    key: string,
    loader: () => Promise<T>,
    ttlMs: number,
    shouldCache: (value: T) => boolean
  ): Promise<T> {
    const existing = this.inFlight.get(key);
    if (existing && !existing.invalidated) return existing.promise as Promise<T>;
    const generation = this.generation;
    const entry: InFlightEntry = { promise: Promise.resolve(), invalidated: false };
    const promise = (async () => {
      const value = await loader();
      if (this.generation === generation && !entry.invalidated && shouldCache(value)) {
        this.store(key, value, ttlMs);
      }
      return value;
    })();
    entry.promise = promise;
    this.inFlight.set(key, entry);
    const settle = (): void => {
      if (this.inFlight.get(key) === entry) this.inFlight.delete(key);
    };
    promise.then(settle, settle);
    // Background revalidation must never surface as an unhandled rejection;
    // callers awaiting this promise still receive its rejection.
    promise.catch(() => {});
    return promise;
  }

  async getOrLoad<T>(
    key: string,
    loader: () => Promise<T>,
    options: SwrGetOptions<T>
  ): Promise<SwrResult<T>> {
    const cacheKey = typeof key === "string" ? key : "";
    const ttlMs = options.ttlMs;
    const bypass = options.bypassCache === true;
    const signal = options.signal;
    const shouldCacheOption = options.shouldCache;
    const shouldServeStaleOption = options.shouldServeStale;
    const shouldCache = (value: T): boolean => {
      if (typeof shouldCacheOption === "function") {
        try {
          return Boolean(shouldCacheOption(value));
        } catch {
          return false;
        }
      }
      return value !== null && value !== undefined;
    };

    if (signal?.aborted) throw createAbortError();

    if (!bypass) {
      const entry = this.touch(cacheKey);
      if (entry) {
        const now = readClock(this.now);
        if (now < entry.expiresAt) {
          return { value: entry.value as T, stale: false };
        }
        if (options.staleWhileRevalidate === true) {
          try {
            this.startLoad<T>(cacheKey, loader, ttlMs, shouldCache);
          } catch {
            // Background refresh failures leave the stale entry in place.
          }
          return { value: entry.value as T, stale: true };
        }
      }
    }

    try {
      const promise = this.startLoad<T>(cacheKey, loader, ttlMs, shouldCache);
      const value = await awaitWithAbort(promise, signal);
      if (signal?.aborted) throw createAbortError();
      if (!shouldCache(value) && !bypass) {
        const fallback = this.entries.get(cacheKey);
        if (fallback) return { value: fallback.value as T, stale: true };
      }
      return { value, stale: false };
    } catch (error) {
      if (isAbortLike(error, signal)) throw error;
      if (!bypass) {
        const fallback = this.touch(cacheKey);
        if (fallback) {
          let serve = true;
          if (typeof shouldServeStaleOption === "function") {
            try {
              serve = shouldServeStaleOption(error);
            } catch {
              serve = false;
            }
          }
          if (serve) return { value: fallback.value as T, stale: true };
        }
      }
      throw error;
    }
  }
}

function fnv1a(input: string, seed: number): string {
  let hash = seed >>> 0;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

function normalizeKeyPart(value: unknown): string {
  if (typeof value === "string") return value.trim().replace(/\s+/g, " ");
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

function safeNamespace(value: string): string {
  const trimmed = value.trim().toLowerCase();
  return /^[a-z0-9_-]{1,32}$/.test(trimmed) ? trimmed : "default";
}

/**
 * Builds an opaque, account-isolated cache key. Every variable part (account
 * id, query, browseId) is hashed so raw cookies, tokens or search text never
 * appear in cache keys or diagnostic key dumps.
 */
export function buildSwrKey(
  namespace: string,
  accountKey: string | null | undefined,
  ...parts: ReadonlyArray<string | number | null | undefined>
): string {
  const ns = safeNamespace(typeof namespace === "string" ? namespace : "");
  const account = normalizeKeyPart(accountKey ?? "") || "anonymous";
  const partList = parts.map((part) => normalizeKeyPart(part));
  const canonical = [ns, account, ...partList].join("\u0000");
  const digest = `${fnv1a(canonical, 0x811c9dc5)}${fnv1a(canonical, 0x9e3779b9)}`;
  return `swr:${ns}:${digest}`;
}
