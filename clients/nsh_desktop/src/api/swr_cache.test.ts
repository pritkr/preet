import { describe, expect, it } from "bun:test";
import { buildSwrKey, SwrCache } from "./swr_cache";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function captureError(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run();
  } catch (err) {
    return err;
  }
  throw new Error("expected rejection");
}

describe("SwrCache", () => {
  it("serves fresh entries within TTL, refetches at the expiry boundary, and dedupes keys by value", async () => {
    let now = 1_000;
    const cache = new SwrCache({ maxEntries: 8, now: () => now });
    let loads = 0;
    const loader = async (): Promise<{ version: number }> => {
      loads += 1;
      return { version: loads };
    };

    const first = await cache.getOrLoad("a", loader, { ttlMs: 5_000 });
    expect(first).toEqual({ value: { version: 1 }, stale: false });
    expect(cache.size).toBe(1);

    now = 5_999;
    const fresh = await cache.getOrLoad("a", loader, { ttlMs: 5_000 });
    expect(fresh).toEqual({ value: { version: 1 }, stale: false });
    expect(loads).toBe(1);

    now = 6_000; // exactly expiresAt => expired
    const refreshed = await cache.getOrLoad("a", loader, { ttlMs: 5_000 });
    expect(refreshed).toEqual({ value: { version: 2 }, stale: false });
    expect(loads).toBe(2);
  });

  it("bounds entries with LRU eviction and refreshes recency on reads", async () => {
    const cache = new SwrCache({ maxEntries: 2 });
    let loads = 0;
    const loaderFor = (tag: string) => async (): Promise<string> => {
      loads += 1;
      return tag;
    };

    await cache.getOrLoad("a", loaderFor("a"), { ttlMs: 60_000 });
    await cache.getOrLoad("b", loaderFor("b"), { ttlMs: 60_000 });
    // Reading "a" makes it the most recently used; "b" becomes the LRU victim.
    await cache.getOrLoad("a", loaderFor("a2"), { ttlMs: 60_000 });
    await cache.getOrLoad("c", loaderFor("c"), { ttlMs: 60_000 });
    expect(cache.size).toBe(2);
    expect(cache.has("a")).toBe(true);
    expect(cache.has("b")).toBe(false);
    expect(cache.has("c")).toBe(true);
    expect(loads).toBe(3);

    await cache.getOrLoad("b", loaderFor("b2"), { ttlMs: 60_000 });
    expect(cache.has("b")).toBe(true);
    expect(cache.has("a")).toBe(false);
    expect(cache.size).toBe(2);
  });

  it("falls back to the stale entry when revalidation fails and refuses stale on abort", async () => {
    let now = 0;
    const cache = new SwrCache({ now: () => now });
    await cache.getOrLoad("home", async () => "v1", { ttlMs: 300_000 });

    now = 300_000;
    const stale = await cache.getOrLoad(
      "home",
      async () => {
        throw new Error("offline");
      },
      { ttlMs: 300_000 }
    );
    expect(stale).toEqual({ value: "v1", stale: true });

    const controller = new AbortController();
    controller.abort();
    const abortErr = await captureError(() =>
      cache.getOrLoad("home", async () => "v2", { ttlMs: 300_000, signal: controller.signal })
    );
    expect(abortErr).toBeInstanceOf(Error);
    expect((abortErr as Error).name).toBe("AbortError");
  });

  it("honors shouldServeStale and does not cache failures", async () => {
    let now = 0;
    const cache = new SwrCache({ now: () => now });
    await expect(
      cache.getOrLoad("bad", async () => {
        throw new Error("network down");
      }, { ttlMs: 1_000 })
    ).rejects.toThrow("network down");
    expect(cache.size).toBe(0);

    await cache.getOrLoad("item", async () => "cached", { ttlMs: 1_000 });
    now = 1_000;
    await expect(
      cache.getOrLoad(
        "item",
        async () => {
          throw new Error("server error");
        },
        { ttlMs: 1_000, shouldServeStale: () => false }
      )
    ).rejects.toThrow("server error");
  });

  it("dedupes concurrent in-flight loads for the same key", async () => {
    const cache = new SwrCache();
    const gate = deferred<string>();
    let loads = 0;
    const loader = async (): Promise<string> => {
      loads += 1;
      return gate.promise;
    };

    const p1 = cache.getOrLoad("k", loader, { ttlMs: 1_000 });
    const p2 = cache.getOrLoad("k", loader, { ttlMs: 1_000 });
    const p3 = cache.getOrLoad("k", loader, { ttlMs: 1_000 });
    expect(loads).toBe(1);

    gate.resolve("shared");
    const results = await Promise.all([p1, p2, p3]);
    expect(results.every((r) => r.value === "shared" && r.stale === false)).toBe(true);
    expect(loads).toBe(1);
    expect(cache.size).toBe(1);
  });

  it("returns stale immediately and revalidates in the background when staleWhileRevalidate is enabled", async () => {
    let now = 0;
    const cache = new SwrCache({ now: () => now });
    await cache.getOrLoad("feed", async () => "v1", { ttlMs: 100 });

    now = 150;
    const gate = deferred<string>();
    let loads = 0;
    const background = await cache.getOrLoad(
      "feed",
      async () => {
        loads += 1;
        return gate.promise;
      },
      { ttlMs: 100, staleWhileRevalidate: true }
    );
    expect(background).toEqual({ value: "v1", stale: true });
    expect(loads).toBe(1);

    gate.resolve("v2");
    await gate.promise;
    await new Promise((resolve) => setTimeout(resolve, 0));

    const fresh = await cache.getOrLoad("feed", async () => "v3", { ttlMs: 100 });
    expect(fresh).toEqual({ value: "v2", stale: false });
  });

  it("supports non-cacheable values and falls back to a previous stale value", async () => {
    let now = 0;
    const cache = new SwrCache({ now: () => now });
    await cache.getOrLoad<string | null>("maybe", async () => "ok", {
      ttlMs: 100,
      shouldCache: (value) => value !== null,
    });
    expect(cache.size).toBe(1);

    now = 150;
    const stale = await cache.getOrLoad<string | null>("maybe", async () => null, {
      ttlMs: 100,
      shouldCache: (value) => value !== null,
    });
    expect(stale).toEqual({ value: "ok", stale: true });

    const empty = await cache.getOrLoad<string | null>("never", async () => null, {
      ttlMs: 100,
      shouldCache: (value) => value !== null,
    });
    expect(empty).toEqual({ value: null, stale: false });
    expect(cache.has("never")).toBe(false);
  });

  it("rejects waiters when their signal aborts and does not poison the cache", async () => {
    const cache = new SwrCache();
    const gate = deferred<string>();
    const controller = new AbortController();
    const pending = cache.getOrLoad("slow", () => gate.promise, {
      ttlMs: 1_000,
      signal: controller.signal,
    });
    controller.abort();
    const err = await captureError(() => pending);
    expect((err as Error).name).toBe("AbortError");

    gate.resolve("late");
    await gate.promise;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(cache.size).toBe(1);
    expect(await cache.getOrLoad("slow", async () => "fresh", { ttlMs: 1_000 })).toEqual({
      value: "late",
      stale: false,
    });
  });

  it("bypassCache skips cached entries, and clear invalidates in-flight writes", async () => {
    let loads = 0;
    const cache = new SwrCache();
    await cache.getOrLoad("x", async () => {
      loads += 1;
      return "one";
    }, { ttlMs: 60_000 });
    const bypassed = await cache.getOrLoad("x", async () => {
      loads += 1;
      return "two";
    }, { ttlMs: 60_000, bypassCache: true });
    expect(bypassed).toEqual({ value: "two", stale: false });
    expect(loads).toBe(2);

    cache.clear();
    expect(cache.size).toBe(0);
    const gate = deferred<string>();
    const inflight = cache.getOrLoad("y", () => gate.promise, { ttlMs: 60_000 });
    cache.clear();
    gate.resolve("ignored");
    await inflight;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(cache.size).toBe(0);

    expect(cache.invalidate("missing")).toBe(false);
  });

  it("maintains O(1) doubly-linked LRU order across head/middle/tail invalidation, updates, and maxEntries=1", async () => {
    const cache = new SwrCache({ maxEntries: 3 });
    await cache.getOrLoad("a", async () => 1, { ttlMs: 60_000 });
    await cache.getOrLoad("b", async () => 2, { ttlMs: 60_000 });
    await cache.getOrLoad("c", async () => 3, { ttlMs: 60_000 });
    expect(cache.keys()).toEqual(["a", "b", "c"]);

    // Promote head ("a") to tail via read; reading tail ("c") stays at tail.
    await cache.getOrLoad("a", async () => 10, { ttlMs: 60_000 });
    await cache.getOrLoad("a", async () => 11, { ttlMs: 60_000 });
    expect(cache.keys()).toEqual(["b", "c", "a"]);

    // In-place update via bypassCache promotes "b" (head) to tail without duplicating.
    await cache.getOrLoad("b", async () => 20, { ttlMs: 60_000, bypassCache: true });
    expect(cache.keys()).toEqual(["c", "a", "b"]);
    expect(cache.size).toBe(3);

    // Invalidate middle, then tail, then head.
    expect(cache.invalidate("a")).toBe(true);
    expect(cache.keys()).toEqual(["c", "b"]);
    expect(cache.invalidate("b")).toBe(true);
    expect(cache.keys()).toEqual(["c"]);
    expect(cache.invalidate("c")).toBe(true);
    expect(cache.keys()).toEqual([]);
    expect(cache.size).toBe(0);

    // High-volume eviction with maxEntries=1.
    const single = new SwrCache({ maxEntries: 1 });
    for (let i = 0; i < 50; i += 1) {
      await single.getOrLoad(`k${i}`, async () => i, { ttlMs: 60_000 });
    }
    expect(single.size).toBe(1);
    expect(single.keys()).toEqual(["k49"]);
    expect(single.has("k0")).toBe(false);
    expect(single.has("k49")).toBe(true);
  });

  it("invalidate prevents an in-flight load from writing a stale value back", async () => {
    const cache = new SwrCache();
    const oldGate = deferred<string>();
    const newGate = deferred<string>();
    let loads = 0;
    const first = cache.getOrLoad(
      "k",
      () => {
        loads += 1;
        return oldGate.promise;
      },
      { ttlMs: 60_000 }
    );
    expect(cache.invalidate("k")).toBe(false);
    const second = cache.getOrLoad(
      "k",
      () => {
        loads += 1;
        return newGate.promise;
      },
      { ttlMs: 60_000 }
    );
    expect(loads).toBe(2);

    oldGate.resolve("old");
    expect(await first).toEqual({ value: "old", stale: false });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(cache.has("k")).toBe(false);
    expect(cache.size).toBe(0);

    newGate.resolve("fresh");
    expect(await second).toEqual({ value: "fresh", stale: false });
    expect(cache.has("k")).toBe(true);
    expect(await cache.getOrLoad("k", async () => "third", { ttlMs: 60_000 })).toEqual({
      value: "fresh",
      stale: false,
    });
  });
});

describe("buildSwrKey", () => {
  it("builds opaque, deterministic, account-isolated keys with zero secrets", () => {
    const a = buildSwrKey("search", "SAPISID=COOKIE_SECRET_123", "private query text");
    const b = buildSwrKey("search", "SAPISID=COOKIE_SECRET_123", "private query text");
    const c = buildSwrKey("search", "other-account-token", "private query text");
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a.startsWith("swr:search:")).toBe(true);
    for (const secret of ["SAPISID", "COOKIE_SECRET_123", "private query", "other-account-token"]) {
      expect(a.includes(secret)).toBe(false);
      expect(c.includes(secret)).toBe(false);
    }
    expect(a).toMatch(/^swr:search:[0-9a-f]{16}$/);
  });

  it("normalizes whitespace and numbers, treats missing account as anonymous, and sanitizes namespaces", () => {
    expect(buildSwrKey("catalog-home", undefined, "home")).toBe(
      buildSwrKey("catalog-home", "", "  home  ")
    );
    expect(buildSwrKey("catalog-home", null, "home")).toBe(
      buildSwrKey("catalog-home", undefined, "home")
    );
    expect(buildSwrKey("catalog-collection", "acct", 42)).toBe(
      buildSwrKey("catalog-collection", "acct", "42")
    );
    expect(buildSwrKey("catalog-collection", "acct", 42)).not.toBe(
      buildSwrKey("catalog-collection", "acct", "43")
    );
    const oddNamespace = buildSwrKey("secret cookie: value", "acct", "x");
    expect(oddNamespace.startsWith("swr:default:")).toBe(true);
    expect(oddNamespace.includes("secret")).toBe(false);
  });
});
