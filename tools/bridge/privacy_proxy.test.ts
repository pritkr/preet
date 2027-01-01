import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";

import {
  checkInstanceHealth,
  createDeArrowCache,
  createHealthProbeCache,
  DEARROW_API_BASE,
  DEFAULT_PRIVACY_PROXY_INSTANCES,
  fetchDeArrowBranding,
  isWatchHistoryEndpoint,
  redactProxyErrorText,
  resolveWatchHistoryMode,
  selectProxyInstance,
  sha256HexPrefix4,
  shouldBlockUpstreamWatchHistory,
  validateProxyInstanceUrl,
  WATCH_HISTORY_MODE_SETTING_KEY,
  WATCH_HISTORY_PAUSED_SETTING_KEY,
} from "./privacy_proxy";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const VIDEO_ID = "dQw4w9WgXcQ";

describe("validateProxyInstanceUrl", () => {
  test("curated defaults are all valid HTTPS origins", () => {
    expect(DEFAULT_PRIVACY_PROXY_INSTANCES.length).toBeGreaterThan(2);
    for (const instance of DEFAULT_PRIVACY_PROXY_INSTANCES) {
      const result = validateProxyInstanceUrl(instance.baseUrl);
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.url).toBe(instance.baseUrl);
        expect(result.url.startsWith("https://")).toBe(true);
        expect(result.url.endsWith("/")).toBe(false);
      }
      expect(instance.kind === "piped" || instance.kind === "invidious").toBe(true);
    }
  });

  test("normalizes trailing slash and path to an origin", () => {
    const withSlash = validateProxyInstanceUrl("https://pipedapi.kavin.rocks/");
    expect(withSlash).toEqual({
      ok: true,
      url: "https://pipedapi.kavin.rocks",
      hostname: "pipedapi.kavin.rocks",
    });
    const withPath = validateProxyInstanceUrl("https://yewtu.be/api/v1");
    expect(withPath.ok).toBe(true);
    if (withPath.ok) expect(withPath.url).toBe("https://yewtu.be");
  });

  test("rejects non-HTTPS protocols and malformed input", () => {
    for (const raw of [
      "",
      "   ",
      "not a url",
      "http://pipedapi.kavin.rocks",
      "file:///etc/passwd",
      "ftp://example.com",
      "javascript:alert(1)",
      "data:text/plain,hi",
      " https://example.com",
      "https://example.com ",
      "https://exa\tmple.com",
      "https://example.com\x00.evil.com",
      "https://example.com\\evil",
      "https://example.com/?x=1",
      "https://example.com/#frag",
      "https://example.com?a=b",
      "https://user:pass@example.com",
      "https://user@example.com",
      "https://example.com:8443",
      "https://example.com:80",
      null,
      undefined,
      42,
      {},
    ]) {
      const result = validateProxyInstanceUrl(raw);
      expect(result.ok).toBe(false);
    }
  });

  test("blocks SSRF hosts and IP literals (v4, v6, numeric/hex/octal)", () => {
    for (const host of [
      "localhost",
      "foo.localhost",
      "127.0.0.1",
      "10.0.0.1",
      "172.16.0.5",
      "192.168.1.1",
      "169.254.169.254",
      "0.0.0.0",
      "100.64.0.1",
      "224.0.0.1",
      "8.8.8.8",
      "2130706433",
      "0x7f000001",
      "0177.0.0.1",
      "[::1]",
      "[fe80::1]",
      "[::ffff:127.0.0.1]",
      "printer.local",
      "metadata.internal",
      "router.home.arpa",
      "singlelabel",
    ]) {
      const result = validateProxyInstanceUrl(`https://${host}`);
      expect(result.ok).toBe(false);
    }
    expect(validateProxyInstanceUrl("https://[::1]").ok).toBe(false);
    expect(validateProxyInstanceUrl("https://[fe80::1]").ok).toBe(false);
  });
});

describe("selectProxyInstance", () => {
  test("kind none returns disabled state", () => {
    const result = selectProxyInstance({ kind: "none" });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.disabled).toBe(true);
  });

  test("selects curated instance by id and by kind default", () => {
    const byId = selectProxyInstance({ kind: "invidious", instanceId: "invidious-yewtu" });
    expect(byId.ok).toBe(true);
    if (byId.ok) {
      expect(byId.kind).toBe("invidious");
      expect(byId.url).toBe("https://yewtu.be");
      expect(byId.instance.id).toBe("invidious-yewtu");
    }
    const byKind = selectProxyInstance({ kind: "piped" });
    expect(byKind.ok).toBe(true);
    if (byKind.ok) expect(byKind.instance.kind).toBe("piped");
  });

  test("rejects kind/id mismatch and unknown id", () => {
    const mismatch = selectProxyInstance({ kind: "piped", instanceId: "invidious-yewtu" });
    expect(mismatch.ok).toBe(false);
    const unknown = selectProxyInstance({ kind: "piped", instanceId: "nope" });
    expect(unknown.ok).toBe(false);
  });

  test("accepts valid custom URL and rejects invalid custom URL", () => {
    const ok = selectProxyInstance({ kind: "invidious", customUrl: "https://custom.example.org/" });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.url).toBe("https://custom.example.org");
      expect(ok.instance.id).toBe("custom");
      expect(ok.instance.kind).toBe("invidious");
    }
    const bad = selectProxyInstance({ kind: "piped", customUrl: "http://127.0.0.1" });
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.disabled).toBe(false);
      expect(bad.error.length).toBeGreaterThan(0);
    }
  });

  test("rejects SSRF-unsafe custom instance URLs via selectProxyInstance", () => {
    const blocked = [
      "http://pipedapi.kavin.rocks",
      "HTTP://inv.nadeko.net",
      "https://localhost",
      "https://LOCALHOST",
      "https://api.localhost",
      "https://127.0.0.1",
      "https://127.255.255.254",
      "https://127.1",
      "https://169.254.169.254",
      "https://169.254.0.1",
      "https://169.254.255.254",
      "https://10.0.0.1",
      "https://10.255.255.254",
      "https://172.16.0.1",
      "https://172.31.255.254",
      "https://192.168.0.1",
      "https://192.168.255.254",
      "file:///etc/passwd",
      "file://localhost/etc/hosts",
      "https://user:pass@proxy.example.org",
      "https://user@proxy.example.org",
      "https://:pass@proxy.example.org",
    ];
    for (const customUrl of blocked) {
      const result = selectProxyInstance({ kind: "piped", customUrl });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.disabled).toBe(false);
        expect(result.error.length).toBeGreaterThan(0);
      }
    }
  });
});

describe("checkInstanceHealth", () => {
  test("probes Invidious /api/v1/stats and parses version", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    let now = 1000;
    const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(input), init: init ?? {} });
      now = 1042;
      return jsonResponse({ version: "2.0.1" });
    }) as unknown as typeof fetch;

    const result = await checkInstanceHealth(
      { kind: "invidious", baseUrl: "https://yewtu.be/" },
      { fetchFn, nowMs: () => now },
    );
    expect(calls.length).toBe(1);
    expect(calls[0]!.url).toBe("https://yewtu.be/api/v1/stats");
    expect(calls[0]!.init.redirect).toBe("manual");
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers.Accept).toBe("application/json");
    expect(result.ok).toBe(true);
    expect(result.baseUrl).toBe("https://yewtu.be");
    expect(result.version).toBe("2.0.1");
    expect(result.latencyMs).toBe(42);
    expect(result.status).toBe(200);
    expect(result.checkedAtMs).toBe(1000);
  });

  test("probes Piped /healthcheck", async () => {
    const urls: string[] = [];
    const fetchFn = (async (input: string | URL | Request) => {
      urls.push(String(input));
      return jsonResponse({ status: "ok" });
    }) as unknown as typeof fetch;
    const result = await checkInstanceHealth(
      { kind: "piped", baseUrl: "https://pipedapi.kavin.rocks" },
      { fetchFn },
    );
    expect(urls).toEqual(["https://pipedapi.kavin.rocks/healthcheck"]);
    expect(result.ok).toBe(true);
  });

  test("rejects redirects (3xx and opaqueredirect)", async () => {
    const redirecting = (async () => new Response("", { status: 302 })) as unknown as typeof fetch;
    const r1 = await checkInstanceHealth(
      { kind: "invidious", baseUrl: "https://yewtu.be" },
      { fetchFn: redirecting },
    );
    expect(r1.ok).toBe(false);
    expect(r1.error).toContain("redirect");

    const opaque = (async () =>
      ({ type: "opaqueredirect", status: 0, ok: false, redirected: false }) as unknown as Response) as unknown as typeof fetch;
    const r2 = await checkInstanceHealth(
      { kind: "piped", baseUrl: "https://pipedapi.kavin.rocks" },
      { fetchFn: opaque },
    );
    expect(r2.ok).toBe(false);
    expect(r2.error).toContain("redirect");
  });

  test("blocks Piped and Invidious 302 redirects to loopback, metadata, and private IPs without following or leaking Location", async () => {
    const ssrfTargets = [
      "http://127.0.0.1/secret",
      "http://169.254.169.254/latest/meta-data/iam/security-credentials/",
      "http://10.0.0.1/internal",
      "http://172.16.0.1/admin",
      "http://192.168.1.1/router",
      "https://[::1]/loopback",
    ];
    for (const kind of ["piped", "invidious"] as const) {
      const baseUrl = kind === "piped" ? "https://pipedapi.kavin.rocks" : "https://yewtu.be";
      for (const status of [301, 302, 307, 308]) {
        for (const location of ssrfTargets) {
          let calls = 0;
          const fetchFn = (async (_input: string | URL | Request, init?: RequestInit) => {
            calls++;
            expect(init?.redirect).toBe("manual");
            return new Response("", { status, headers: { Location: location } });
          }) as unknown as typeof fetch;
          const res = await checkInstanceHealth({ kind, baseUrl }, { fetchFn });
          expect(calls).toBe(1);
          expect(res.ok).toBe(false);
          expect(res.status).toBe(status);
          expect(res.error).toBe("redirect rejected");
          expect(res.error ?? "").not.toContain("127.0.0.1");
          expect(res.error ?? "").not.toContain("169.254.169.254");
          expect(res.error ?? "").not.toContain("10.0.0.1");
          expect(res.error ?? "").not.toContain("172.16.0.1");
          expect(res.error ?? "").not.toContain("192.168.1.1");
          expect(res.error ?? "").not.toContain("meta-data");
        }
      }
    }
  });

  test("reports HTTP error status", async () => {
    const fetchFn = (async () => new Response("nope", { status: 503 })) as unknown as typeof fetch;
    const result = await checkInstanceHealth(
      { kind: "invidious", baseUrl: "https://yewtu.be" },
      { fetchFn },
    );
    expect(result.ok).toBe(false);
    expect(result.status).toBe(503);
    expect(result.error).toContain("503");
  });

  test("times out and aborts the signal", async () => {
    let aborted = false;
    const fetchFn = ((_input: string | URL | Request, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          aborted = true;
          reject(new Error("aborted"));
        });
      })) as unknown as typeof fetch;
    const result = await checkInstanceHealth(
      { kind: "piped", baseUrl: "https://pipedapi.kavin.rocks" },
      { fetchFn, timeoutMs: 15 },
    );
    expect(result.ok).toBe(false);
    expect(result.error).toBe("request timed out");
    expect(aborted).toBe(true);
  });

  test("rejects SSRF URL before any fetch", async () => {
    let called = false;
    const fetchFn = (async () => {
      called = true;
      return jsonResponse({});
    }) as unknown as typeof fetch;
    for (const baseUrl of [
      "http://localhost:8080",
      "https://127.0.0.1",
      "https://169.254.169.254",
      "https://[::1]",
      "https://2130706433",
    ]) {
      const result = await checkInstanceHealth({ kind: "invidious", baseUrl }, { fetchFn });
      expect(result.ok).toBe(false);
      expect(result.baseUrl).toBe("");
    }
    expect(called).toBe(false);
  });

  test("redacts URLs and tokens from network errors", async () => {
    const fetchFn = (async () => {
      throw new Error("connect failed to https://user:secret@evil.example/path?token=supersecrettokenvalue1234567890");
    }) as unknown as typeof fetch;
    const result = await checkInstanceHealth(
      { kind: "piped", baseUrl: "https://pipedapi.kavin.rocks" },
      { fetchFn },
    );
    expect(result.ok).toBe(false);
    expect(result.error).toBeDefined();
    expect(result.error).not.toContain("secret");
    expect(result.error).not.toContain("evil.example");
    expect(result.error).not.toContain("supersecrettokenvalue");
  });

  test("health-probe cache returns hits, expires on TTL, supports forceRefresh and LRU eviction", async () => {
    let calls = 0;
    let now = 1000;
    const fetchFn = (async (input: string | URL | Request) => {
      calls++;
      return jsonResponse({ version: `v${calls}`, url: String(input) });
    }) as unknown as typeof fetch;

    const cache = createHealthProbeCache({ maxEntries: 2, ttlMs: 5000 });
    const first = await checkInstanceHealth(
      { kind: "invidious", baseUrl: "https://yewtu.be/" },
      { fetchFn, cache, nowMs: () => now },
    );
    expect(first.ok).toBe(true);
    expect(first.version).toBe("v1");
    expect(calls).toBe(1);
    expect(cache.size).toBe(1);

    // Cache hit within TTL does not call fetch again.
    now = 3000;
    const hit = await checkInstanceHealth(
      { kind: "invidious", baseUrl: "https://yewtu.be" },
      { fetchFn, cache, nowMs: () => now },
    );
    expect(hit).toEqual(first);
    expect(calls).toBe(1);

    // Different kind on the same origin uses a separate cache key.
    const piped = await checkInstanceHealth(
      { kind: "piped", baseUrl: "https://yewtu.be" },
      { fetchFn, cache, nowMs: () => now },
    );
    expect(piped.version).toBe("v2");
    expect(calls).toBe(2);
    expect(cache.size).toBe(2);

    // forceRefresh bypasses the cached entry and updates it.
    const forced = await checkInstanceHealth(
      { kind: "invidious", baseUrl: "https://yewtu.be" },
      { fetchFn, cache, nowMs: () => now, forceRefresh: true },
    );
    expect(forced.version).toBe("v3");
    expect(calls).toBe(3);

    // TTL expiry triggers a fresh probe.
    now = 8000;
    const expired = await checkInstanceHealth(
      { kind: "invidious", baseUrl: "https://yewtu.be" },
      { fetchFn, cache, nowMs: () => now },
    );
    expect(expired.version).toBe("v4");
    expect(calls).toBe(4);

    // LRU eviction: invidious:yewtu.be is MRU, piped:yewtu.be is LRU, adding a 3rd evicts piped.
    await checkInstanceHealth(
      { kind: "piped", baseUrl: "https://pipedapi.kavin.rocks" },
      { fetchFn, cache, nowMs: () => now },
    );
    expect(cache.size).toBe(2);
    expect(calls).toBe(5);
    expect(cache.get("invidious:https://yewtu.be", now)?.version).toBe("v4");
    expect(cache.get("piped:https://yewtu.be", now)).toBeUndefined();

    // SSRF URLs are never cached and never trigger fetch.
    const beforeSsrf = calls;
    const ssrf = await checkInstanceHealth(
      { kind: "piped", baseUrl: "https://127.0.0.1" },
      { fetchFn, cache, nowMs: () => now },
    );
    expect(ssrf.ok).toBe(false);
    expect(calls).toBe(beforeSsrf);
    expect(cache.size).toBe(2);
  });
});

describe("sha256HexPrefix4", () => {
  test("matches node:crypto SHA-256 first 4 lowercase hex chars", () => {
    const expected = createHash("sha256").update(VIDEO_ID, "utf8").digest("hex").slice(0, 4);
    const prefix = sha256HexPrefix4(VIDEO_ID);
    expect(prefix).toBe(expected);
    expect(prefix).toMatch(/^[0-9a-f]{4}$/);
  });
});

describe("fetchDeArrowBranding", () => {
  test("sends only 4-hex SHA-256 prefix and never the full videoId", async () => {
    const urls: string[] = [];
    const prefix = sha256HexPrefix4(VIDEO_ID);
    const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
      urls.push(String(input));
      expect(init?.redirect).toBe("manual");
      return jsonResponse({
        branding: { [VIDEO_ID]: { titles: [{ title: "Clean Title", original: false, locked: false, votes: 3 }] } },
      });
    }) as unknown as typeof fetch;

    const result = await fetchDeArrowBranding(VIDEO_ID, { fetchFn });
    expect(urls.length).toBe(1);
    expect(urls[0]).toBe(`${DEARROW_API_BASE}/${prefix}`);
    expect(urls[0]!.includes(VIDEO_ID)).toBe(false);
    expect(urls[0]!.endsWith(`/${prefix}`)).toBe(true);
    expect(new URL(urls[0]!).search).toBe("");
    expect(result).toEqual({
      title: "Clean Title",
      thumbnailTimestampSec: null,
      locked: false,
      casual: false,
      original: false,
      votes: 3,
    });
  });

  test("matches exact videoId locally and ignores sibling entries", async () => {
    const fetchFn = (async () =>
      jsonResponse({
        branding: {
          OTHERVIDEO1: { titles: [{ title: "Wrong One", original: false, locked: true, votes: 99 }] },
          [VIDEO_ID]: { titles: [{ title: "Right One", original: false, locked: false, votes: 1 }] },
        },
      })) as unknown as typeof fetch;
    const result = await fetchDeArrowBranding(VIDEO_ID, { fetchFn });
    expect(result?.title).toBe("Right One");

    const miss = (async () =>
      jsonResponse({
        branding: { OTHERVIDEO1: { titles: [{ title: "Wrong One", original: false, locked: false, votes: 1 }] } },
      })) as unknown as typeof fetch;
    expect(await fetchDeArrowBranding(VIDEO_ID, { fetchFn: miss })).toBeNull();
  });

  test("selects best non-casual/non-original title: locked first, then votes, stripping > prefix", async () => {
    const fetchFn = (async () =>
      jsonResponse({
        branding: {
          [VIDEO_ID]: {
            titles: [
              { title: ">Original", original: true, locked: true, votes: 100 },
              { title: "Casual Title", casual: true, original: false, locked: true, votes: 90 },
              { title: ">Low Votes", original: false, locked: false, votes: 2 },
              { title: ">High Votes", original: false, locked: false, votes: 10 },
              { title: ">Locked Pick", original: false, locked: true, votes: 1 },
            ],
          },
        },
      })) as unknown as typeof fetch;
    const result = await fetchDeArrowBranding(VIDEO_ID, { fetchFn });
    expect(result).toEqual({
      title: "Locked Pick",
      thumbnailTimestampSec: null,
      locked: true,
      casual: false,
      original: false,
      votes: 1,
    });

    const votesOnly = (async () =>
      jsonResponse({
        branding: {
          [VIDEO_ID]: {
            titles: [
              { title: "Low Votes", original: false, locked: false, votes: 2 },
              { title: ">High Votes", original: false, locked: false, votes: 10 },
            ],
          },
        },
      })) as unknown as typeof fetch;
    const r2 = await fetchDeArrowBranding(VIDEO_ID, { fetchFn: votesOnly });
    expect(r2?.title).toBe("High Votes");
    expect(r2?.votes).toBe(10);
    expect(r2?.locked).toBe(false);
  });

  test("selects best thumbnail timestamp, ignoring original/casual", async () => {
    const fetchFn = (async () =>
      jsonResponse({
        branding: {
          [VIDEO_ID]: {
            thumbnails: [
              { timestamp: 1, original: true, locked: true, votes: 100 },
              { timestamp: 2, casual: true, original: false, locked: true, votes: 100 },
              { timestamp: 12.5, original: false, locked: false, votes: 5 },
              { timestamp: 30, original: false, locked: false, votes: 20 },
              { timestamp: 45, original: false, locked: true, votes: 1 },
            ],
          },
        },
      })) as unknown as typeof fetch;
    const result = await fetchDeArrowBranding(VIDEO_ID, { fetchFn });
    expect(result).toEqual({
      title: null,
      thumbnailTimestampSec: 45,
      locked: true,
      casual: false,
      original: false,
      votes: 1,
    });
  });

  test("returns null when only original/casual entries exist", async () => {
    const fetchFn = (async () =>
      jsonResponse({
        branding: {
          [VIDEO_ID]: {
            titles: [{ title: "Orig", original: true, locked: false, votes: 5 }],
            thumbnails: [{ timestamp: 5, original: true, locked: false, votes: 5 }],
          },
        },
      })) as unknown as typeof fetch;
    expect(await fetchDeArrowBranding(VIDEO_ID, { fetchFn })).toBeNull();
  });

  test("cache hit, TTL expiry, and LRU eviction", async () => {
    let calls = 0;
    const fetchFn = (async () => {
      calls++;
      return jsonResponse({
        branding: { [VIDEO_ID]: { titles: [{ title: `Title ${calls}`, original: false, locked: false, votes: 1 }] } },
      });
    }) as unknown as typeof fetch;
    const cache = createDeArrowCache({ maxEntries: 2, ttlMs: 1000 });
    const first = await fetchDeArrowBranding(VIDEO_ID, { fetchFn, cache, nowMs: 0 });
    const second = await fetchDeArrowBranding(VIDEO_ID, { fetchFn, cache, nowMs: 500 });
    expect(calls).toBe(1);
    expect(second).toEqual(first);

    const expired = await fetchDeArrowBranding(VIDEO_ID, { fetchFn, cache, nowMs: 1000 });
    expect(calls).toBe(2);
    expect(expired?.title).toBe("Title 2");

    // LRU eviction: insert two other ids, then first id should be evicted.
    cache.clear();
    const idA = "AAAAAAAAAAA";
    const idB = "BBBBBBBBBBB";
    const idC = "CCCCCCCCCCC";
    const multiFetch = (async (input: string | URL | Request) => {
      calls++;
      const prefixFromUrl = String(input).split("/").pop() ?? "";
      for (const id of [VIDEO_ID, idA, idB, idC]) {
        if (sha256HexPrefix4(id) === prefixFromUrl) {
          return jsonResponse({
            branding: { [id]: { titles: [{ title: id, original: false, locked: false, votes: 1 }] } },
          });
        }
      }
      return jsonResponse({ branding: {} });
    }) as unknown as typeof fetch;
    const c2 = createDeArrowCache({ maxEntries: 2, ttlMs: 10_000 });
    const before = calls;
    await fetchDeArrowBranding(idA, { fetchFn: multiFetch, cache: c2, nowMs: 0 });
    await fetchDeArrowBranding(idB, { fetchFn: multiFetch, cache: c2, nowMs: 0 });
    // touch idA so idB becomes LRU
    await fetchDeArrowBranding(idA, { fetchFn: multiFetch, cache: c2, nowMs: 1 });
    expect(calls - before).toBe(2);
    await fetchDeArrowBranding(idC, { fetchFn: multiFetch, cache: c2, nowMs: 2 });
    expect(calls - before).toBe(3);
    await fetchDeArrowBranding(idA, { fetchFn: multiFetch, cache: c2, nowMs: 3 });
    expect(calls - before).toBe(3); // still cached
    await fetchDeArrowBranding(idB, { fetchFn: multiFetch, cache: c2, nowMs: 4 });
    expect(calls - before).toBe(4); // evicted, refetched
  });

  test("degrades to null on malformed JSON, HTTP errors, redirects, network errors, timeout", async () => {
    const cases: Array<typeof fetch> = [
      (async () => new Response("not json", { status: 200 })) as unknown as typeof fetch,
      (async () => new Response("missing", { status: 404 })) as unknown as typeof fetch,
      (async () => new Response("boom", { status: 500 })) as unknown as typeof fetch,
      (async () => new Response("", { status: 302 })) as unknown as typeof fetch,
      (async () =>
        ({ type: "opaqueredirect", status: 0, ok: false, redirected: false }) as unknown as Response) as unknown as typeof fetch,
      (async () => {
        throw new Error("network down");
      }) as unknown as typeof fetch,
      (async () => jsonResponse({ branding: "not-an-object" })) as unknown as typeof fetch,
      (async () => jsonResponse({ branding: { [VIDEO_ID]: "bad-entry" } })) as unknown as typeof fetch,
      (async () => jsonResponse({ branding: {} })) as unknown as typeof fetch,
    ];
    for (const fetchFn of cases) {
      await expect(fetchDeArrowBranding(VIDEO_ID, { fetchFn })).resolves.toBeNull();
    }

    let aborted = false;
    const hanging = ((_input: string | URL | Request, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          aborted = true;
          reject(new Error("aborted"));
        });
      })) as unknown as typeof fetch;
    await expect(fetchDeArrowBranding(VIDEO_ID, { fetchFn: hanging, timeoutMs: 10 })).resolves.toBeNull();
    expect(aborted).toBe(true);
  });

  test("rejects invalid video ids without calling fetch", async () => {
    let called = false;
    const fetchFn = (async () => {
      called = true;
      return jsonResponse({ branding: {} });
    }) as unknown as typeof fetch;
    for (const bad of ["", "short", "too-long-video-id", "dQw4w9WgXc!", "dQw4w9WgXc/", "dQw4w9WgXc Q"]) {
      await expect(fetchDeArrowBranding(bad, { fetchFn })).resolves.toBeNull();
    }
    expect(called).toBe(false);
  });

  test("supports custom apiBase without trailing slash duplication", async () => {
    const urls: string[] = [];
    const fetchFn = (async (input: string | URL | Request) => {
      urls.push(String(input));
      return jsonResponse({ branding: {} });
    }) as unknown as typeof fetch;
    await fetchDeArrowBranding(VIDEO_ID, { fetchFn, apiBase: "https://mirror.example/api/branding/" });
    expect(urls[0]).toBe(`https://mirror.example/api/branding/${sha256HexPrefix4(VIDEO_ID)}`);
  });

  test("DeArrow k-anonymity never leaks full videoId in URL, query, or headers and blocks 302 SSRF redirects", async () => {
    const ids = ["dQw4w9WgXcQ", "M7lc1UVf-VE", "jNQXAC9IVRw", "aqz-KE-bpKQ"];
    for (const id of ids) {
      const prefix = sha256HexPrefix4(id);
      const seenRequests: Array<{ url: string; init: RequestInit }> = [];
      const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
        seenRequests.push({ url: String(input), init: init ?? {} });
        return jsonResponse({ branding: {} });
      }) as unknown as typeof fetch;
      await fetchDeArrowBranding(id, { fetchFn });
      expect(seenRequests.length).toBe(1);
      const { url, init } = seenRequests[0]!;
      expect(url).toBe(`${DEARROW_API_BASE}/${prefix}`);
      expect(prefix).toMatch(/^[0-9a-f]{4}$/);
      expect(url).not.toContain(id);
      expect(new URL(url).search).toBe("");
      expect(JSON.stringify(init.headers ?? {})).not.toContain(id);
      expect(init.redirect).toBe("manual");
    }

    // Reject 302 redirect to loopback/metadata without following.
    for (const location of ["http://127.0.0.1/x", "http://169.254.169.254/latest/meta-data/"]) {
      let calls = 0;
      const redirectFetch = (async () => {
        calls++;
        return new Response("", { status: 302, headers: { Location: location } });
      }) as unknown as typeof fetch;
      await expect(fetchDeArrowBranding(VIDEO_ID, { fetchFn: redirectFetch })).resolves.toBeNull();
      expect(calls).toBe(1);
    }
  });
});

describe("local-only watch history mode and secret redaction", () => {
  test("resolveWatchHistoryMode defaults fail-closed to local_only", () => {
    expect(resolveWatchHistoryMode()).toBe("local_only");
    expect(resolveWatchHistoryMode(null)).toBe("local_only");
    expect(resolveWatchHistoryMode({})).toBe("local_only");
    expect(resolveWatchHistoryMode({ [WATCH_HISTORY_MODE_SETTING_KEY]: "unknown" })).toBe("local_only");
    expect(resolveWatchHistoryMode({ [WATCH_HISTORY_MODE_SETTING_KEY]: "local_only" })).toBe("local_only");
  });

  test("resolveWatchHistoryMode honors paused flag and mode over upstream", () => {
    expect(resolveWatchHistoryMode({ [WATCH_HISTORY_PAUSED_SETTING_KEY]: true })).toBe("paused");
    expect(resolveWatchHistoryMode({ [WATCH_HISTORY_MODE_SETTING_KEY]: "paused" })).toBe("paused");
    expect(
      resolveWatchHistoryMode({
        [WATCH_HISTORY_MODE_SETTING_KEY]: "upstream",
        [WATCH_HISTORY_PAUSED_SETTING_KEY]: true,
      }),
    ).toBe("paused");
    expect(resolveWatchHistoryMode({ [WATCH_HISTORY_MODE_SETTING_KEY]: "upstream" })).toBe("upstream");
  });

  test("isWatchHistoryEndpoint and shouldBlockUpstreamWatchHistory block watch-history pings in local-only/paused mode", () => {
    for (const endpoint of ["history", "HISTORY", "/history", "history/delete", "stats/watchtime", "stats/playback", "ptracking"]) {
      expect(isWatchHistoryEndpoint(endpoint)).toBe(true);
      expect(shouldBlockUpstreamWatchHistory(endpoint)).toBe(true);
      expect(shouldBlockUpstreamWatchHistory(endpoint, { [WATCH_HISTORY_MODE_SETTING_KEY]: "local_only" })).toBe(true);
      expect(shouldBlockUpstreamWatchHistory(endpoint, { [WATCH_HISTORY_PAUSED_SETTING_KEY]: true })).toBe(true);
      expect(shouldBlockUpstreamWatchHistory(endpoint, { [WATCH_HISTORY_MODE_SETTING_KEY]: "upstream" })).toBe(false);
    }

    for (const safe of ["browse", "search", "player", "next", "subscription/subscribe", "", null]) {
      expect(isWatchHistoryEndpoint(safe)).toBe(false);
      expect(shouldBlockUpstreamWatchHistory(safe, { [WATCH_HISTORY_PAUSED_SETTING_KEY]: true })).toBe(false);
    }
  });

  test("redactProxyErrorText strips short cookies, SAPISID, SAPISIDHASH, bearer tokens, and URLs", () => {
    const raw =
      "Cookie: SID=short1; SAPISID=short2 | Set-Cookie: __Secure-3PSID=abc | SAPISIDHASH 123_def | Authorization: Bearer tok123 | https://rr1.googlevideo.com/videoplayback?sig=secret";
    const out = redactProxyErrorText(raw);
    for (const leak of ["short1", "short2", "abc", "123_def", "tok123", "rr1.googlevideo.com", "secret"]) {
      expect(out).not.toContain(leak);
    }
  });
});
