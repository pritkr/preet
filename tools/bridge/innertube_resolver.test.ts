import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, statSync } from "node:fs";

import type { StoredCookie } from "../auth_vault";
import {
  ALLOWED_INNERTUBE_ENDPOINTS,
  ANONYMOUS_AUTH_STATUS,
  ARTWORK_CACHE_MAX,
  ArtworkPaletteCache,
  type KawarpSeeds,
  MAX_ARTWORK_BYTES,
  authSession,
  buildInnertubeHeaders,
  buildUpstreamHeaders,
  cachePrefetch,
  consumePrefetch,
  extractAudioStreamUrl,
  extractKawarpSeedsFromRgb,
  formatNetscapeCookies,
  getSanitizedSessionDiagnostics,
  injectOnBehalfOfUser,
  isAllowedArtworkHostname,
  proxyInnertubeRequest,
  removeEphemeralCookieFile,
  sampleArtworkPalette,
  selectBestAudioFormat,
  setOAuthBearerToken,
  validateArtworkUrl,
  writeEphemeralCookieFile,
} from "./innertube_resolver";

function resetAuthSession(): void {
  authSession.cookies = [];
  authSession.dataSyncId = undefined;
  authSession.authUser = "0";
  authSession.oauthBearer = undefined;
  authSession.status = { ...ANONYMOUS_AUTH_STATUS };
}

afterEach(() => {
  resetAuthSession();
});

describe("innertube_resolver auth headers & Brand Accounts", () => {
  test("anonymousOnly strips all auth/cookie headers even when signed in", () => {
    authSession.cookies = [
      { name: "SAPISID", value: "sapisid-secret", domain: ".youtube.com", path: "/", secure: true },
      { name: "SID", value: "sid-secret", domain: ".youtube.com", path: "/", secure: true },
    ];
    authSession.dataSyncId = "page-123";
    setOAuthBearerToken("oauth-token-abc");

    const headers = buildInnertubeHeaders("https://music.youtube.com/youtubei/v1/browse", true);
    expect(headers["Authorization"]).toBeUndefined();
    expect(headers["Cookie"]).toBeUndefined();
    expect(headers["X-Goog-AuthUser"]).toBeUndefined();
    expect(headers["X-Goog-PageId"]).toBeUndefined();
  });

  test("OAuth bearer takes precedence over cookies and injects X-Goog-AuthUser / X-Goog-PageId", () => {
    authSession.cookies = [
      { name: "SAPISID", value: "sapisid-secret", domain: ".youtube.com", path: "/", secure: true },
    ];
    authSession.dataSyncId = "brand-page-9";
    authSession.authUser = "2";
    setOAuthBearerToken("oauth-bearer-xyz");

    const headers = buildInnertubeHeaders("https://music.youtube.com/youtubei/v1/browse", false);
    expect(headers["Authorization"]).toBe("Bearer oauth-bearer-xyz");
    expect(headers["Cookie"]).toBeUndefined();
    expect(headers["X-Goog-AuthUser"]).toBe("2");
    expect(headers["X-Goog-PageId"]).toBe("brand-page-9");
  });

  test("cookies + SAPISIDHASH attach Authorization, Cookie, X-Goog-AuthUser, and X-Goog-PageId", () => {
    authSession.cookies = [
      { name: "SAPISID", value: "sapisid-val-123", domain: ".youtube.com", path: "/", secure: true },
      { name: "SID", value: "sid-val-456", domain: ".youtube.com", path: "/", secure: true },
    ];
    authSession.dataSyncId = "delegated-42";
    authSession.authUser = "1";

    const headers = buildInnertubeHeaders("https://music.youtube.com/youtubei/v1/browse", false);
    expect(headers["Authorization"]).toMatch(/^SAPISIDHASH \d+_[0-9a-f]+$/);
    expect(headers["Cookie"]).toContain("SAPISID=sapisid-val-123");
    expect(headers["X-Goog-AuthUser"]).toBe("1");
    expect(headers["X-Goog-PageId"]).toBe("delegated-42");
  });

  test("falls back cleanly to anonymous headers when signed out", () => {
    const headers = buildInnertubeHeaders("https://music.youtube.com/youtubei/v1/search", false);
    expect(headers["Authorization"]).toBeUndefined();
    expect(headers["Cookie"]).toBeUndefined();
    expect(headers["Origin"]).toBe("https://music.youtube.com");
  });

  test("rejects malformed OAuth bearer tokens", () => {
    expect(() => setOAuthBearerToken("has space")).toThrow();
    expect(() => setOAuthBearerToken("bad\r\ntoken")).toThrow();
    expect(() => setOAuthBearerToken("   ")).toThrow();
    setOAuthBearerToken(null);
    expect(authSession.oauthBearer).toBeUndefined();
  });

  test("injectOnBehalfOfUser adds delegated user without clobbering existing value", () => {
    const injected = injectOnBehalfOfUser({ context: { client: { clientName: "WEB_REMIX" } } }, "brand-77");
    expect((injected.context as { user: { onBehalfOfUser: string } }).user.onBehalfOfUser).toBe("brand-77");

    const preserved = injectOnBehalfOfUser(
      { context: { user: { onBehalfOfUser: "explicit-99" } } },
      "brand-77",
    );
    expect((preserved.context as { user: { onBehalfOfUser: string } }).user.onBehalfOfUser).toBe("explicit-99");

    const untouched = injectOnBehalfOfUser({ query: "lo-fi" }, undefined);
    expect(untouched).toEqual({ query: "lo-fi" });
  });
});

describe("innertube_resolver audio format selection", () => {
  const sampleFormats = [
    {
      itag: 249,
      url: "https://rr1.googlevideo.com/videoplayback?itag=249",
      mimeType: 'audio/webm; codecs="opus"',
      bitrate: 50_000,
      contentLength: "100000",
      approxDurationMs: "180000",
    },
    {
      itag: 140,
      url: "https://rr1.googlevideo.com/videoplayback?itag=140",
      mimeType: 'audio/mp4; codecs="mp4a.40.2"',
      bitrate: 128_000,
      contentLength: "256000",
      approxDurationMs: "180000",
    },
    {
      itag: 251,
      url: "https://rr1.googlevideo.com/videoplayback?itag=251",
      mimeType: 'audio/webm; codecs="opus"',
      bitrate: 160_000,
      contentLength: "320000",
      approxDurationMs: "180000",
    },
    {
      itag: 18,
      url: "https://rr1.googlevideo.com/videoplayback?itag=18",
      mimeType: "video/mp4",
      bitrate: 500_000,
    },
    {
      itag: 999,
      url: "https://evil.example/videoplayback",
      mimeType: "audio/mp4",
      bitrate: 999_000,
    },
  ];

  test("selects low, medium, high, and opus audio formats and skips video/disallowed hosts", () => {
    expect(selectBestAudioFormat(sampleFormats, "low")?.itag).toBe(249);
    expect(selectBestAudioFormat(sampleFormats, "medium")?.itag).toBe(140);
    expect(selectBestAudioFormat(sampleFormats, "high")?.itag).toBe(251);
    expect(selectBestAudioFormat(sampleFormats, "opus")?.itag).toBe(251);
    expect(extractAudioStreamUrl({ streamingData: { adaptiveFormats: sampleFormats } }, "medium")).toEqual({
      url: "https://rr1.googlevideo.com/videoplayback?itag=140",
      itag: 140,
      mimeType: "audio/mp4",
      bitrate: 128_000,
      quality: "medium",
      contentLength: 256_000,
      approxDurationMs: 180_000,
    });
  });

  test("returns null for missing or non-array formats", () => {
    expect(selectBestAudioFormat(null, "high")).toBeNull();
    expect(extractAudioStreamUrl({}, "opus")).toBeNull();
  });
});

describe("innertube_resolver proxy retries & endpoint validation", () => {
  test("rejects disallowed endpoints before calling fetch", async () => {
    let called = false;
    const res = await proxyInnertubeRequest(
      "browse/../admin",
      {},
      true,
      {
        fetchImpl: (async () => {
          called = true;
          return new Response("{}");
        }) as unknown as typeof fetch,
      },
    );
    expect(called).toBe(false);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("invalid_endpoint");
  });

  test("retries transient 503 responses and succeeds on next attempt", async () => {
    let attempts = 0;
    const res = await proxyInnertubeRequest(
      "browse",
      { browseId: "FEmusic_home" },
      false,
      {
        maxRetries: 2,
        retryDelayMs: 0,
        oauthBearer: "test-oauth-bearer",
        onBehalfOfUser: "brand-5",
        fetchImpl: (async (_url: RequestInfo | URL, init?: RequestInit) => {
          attempts += 1;
          const headers = init?.headers as Record<string, string>;
          expect(headers["Authorization"]).toBe("Bearer test-oauth-bearer");
          expect(headers["X-Goog-PageId"]).toBe("brand-5");
          const body = JSON.parse(String(init?.body)) as { context?: { user?: { onBehalfOfUser?: string } } };
          expect(body.context?.user?.onBehalfOfUser).toBe("brand-5");
          if (attempts === 1) return new Response("unavailable", { status: 503 });
          return new Response(JSON.stringify({ contents: { ok: true } }), { status: 200 });
        }) as unknown as typeof fetch,
      },
    );
    expect(attempts).toBe(2);
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
  });

  test("maps 403 to expired without leaking bearer secret", async () => {
    const res = await proxyInnertubeRequest(
      "player",
      { videoId: "abc" },
      false,
      {
        oauthBearer: "super-secret-oauth-999",
        fetchImpl: (async () => new Response("forbidden", { status: 403 })) as unknown as typeof fetch,
      },
    );
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("expired");
    expect(String(res.body.error)).not.toContain("super-secret-oauth-999");
  });
});

describe("innertube_resolver ephemeral Netscape cookie file", () => {
  const sampleCookies: StoredCookie[] = [
    {
      domain: ".youtube.com",
      includeSubdomains: true,
      path: "/",
      secure: true,
      expires: 1_900_000_000,
      name: "SAPISID",
      value: "sapisid-ephemeral-secret",
    },
    {
      domain: ".youtube.com",
      includeSubdomains: true,
      path: "/",
      secure: true,
      expires: 0,
      name: "BAD\tNAME",
      value: "should-be-skipped",
    },
    {
      domain: ".youtube.com",
      includeSubdomains: false,
      path: "/",
      secure: false,
      name: "PREF",
      value: "bad\nvalue",
    },
  ];

  test("formatNetscapeCookies emits valid Netscape rows and skips malformed entries", () => {
    const out = formatNetscapeCookies(sampleCookies);
    const lines = out.trim().split("\n");
    expect(lines[0]).toBe("# Netscape HTTP Cookie File");
    expect(lines.length).toBe(2);
    expect(lines[1]).toBe(".youtube.com\tTRUE\t/\tTRUE\t1900000000\tSAPISID\tsapisid-ephemeral-secret");
  });

  test("writeEphemeralCookieFile writes 0600 file and removeEphemeralCookieFile unlinks it", () => {
    expect(writeEphemeralCookieFile([])).toBeNull();
    const path = writeEphemeralCookieFile(sampleCookies);
    expect(path).not.toBeNull();
    try {
      const mode = statSync(path!).mode & 0o777;
      expect(mode).toBe(0o600);
      expect(readFileSync(path!, "utf8")).toContain("SAPISID\tsapisid-ephemeral-secret");
    } finally {
      removeEphemeralCookieFile(path);
    }
    expect(existsSync(path!)).toBe(false);
    // Double remove is safe.
    removeEphemeralCookieFile(path);
    removeEphemeralCookieFile(null);
  });
});

describe("innertube_resolver itag tie-breaking", () => {
  test("prefers canonical itag when bitrates tie for each quality tier", () => {
    const tiedHigh = [
      { itag: 140, url: "https://rr1.googlevideo.com/videoplayback?itag=140", mimeType: "audio/mp4", bitrate: 256_000 },
      { itag: 251, url: "https://rr1.googlevideo.com/videoplayback?itag=251", mimeType: 'audio/webm; codecs="opus"', bitrate: 256_000 },
      { itag: 141, url: "https://rr1.googlevideo.com/videoplayback?itag=141", mimeType: "audio/mp4", bitrate: 256_000 },
    ];
    expect(selectBestAudioFormat(tiedHigh, "high")?.itag).toBe(141);

    const tiedOpus = [
      { itag: 249, url: "https://rr1.googlevideo.com/videoplayback?itag=249", mimeType: 'audio/webm; codecs="opus"', bitrate: 128_000 },
      { itag: 250, url: "https://rr1.googlevideo.com/videoplayback?itag=250", mimeType: 'audio/webm; codecs="opus"', bitrate: 128_000 },
      { itag: 251, url: "https://rr1.googlevideo.com/videoplayback?itag=251", mimeType: 'audio/webm; codecs="opus"', bitrate: 128_000 },
    ];
    expect(selectBestAudioFormat(tiedOpus, "opus")?.itag).toBe(251);

    const tiedMed = [
      { itag: 250, url: "https://rr1.googlevideo.com/videoplayback?itag=250", mimeType: 'audio/webm; codecs="opus"', bitrate: 112_000 },
      { itag: 140, url: "https://rr1.googlevideo.com/videoplayback?itag=140", mimeType: "audio/mp4", bitrate: 112_000 },
    ];
    expect(selectBestAudioFormat(tiedMed, "medium")?.itag).toBe(140);

    const tiedLow = [
      { itag: 139, url: "https://rr1.googlevideo.com/videoplayback?itag=139", mimeType: "audio/mp4", bitrate: 48_000 },
      { itag: 249, url: "https://rr1.googlevideo.com/videoplayback?itag=249", mimeType: 'audio/webm; codecs="opus"', bitrate: 48_000 },
    ];
    expect(selectBestAudioFormat(tiedLow, "low")?.itag).toBe(249);
  });
});

describe("innertube_resolver artwork palette SSRF guard & LRU cache", () => {
  test("allowlists only YouTube/Google artwork hosts over https", () => {
    for (const host of [
      "lh3.googleusercontent.com",
      "i.ytimg.com",
      "yt3.googleusercontent.com",
      "yt3.ggpht.com",
      "lh5.ggpht.com",
    ]) {
      expect(isAllowedArtworkHostname(host)).toBe(true);
      expect(validateArtworkUrl(`https://${host}/abc=w544-h544`).ok).toBe(true);
    }

    for (const bad of [
      "http://lh3.googleusercontent.com/abc",
      "https://evil.example/a.jpg",
      "https://ggpht.com.evil.example/a.jpg",
      "https://127.0.0.1/a.jpg",
      "https://169.254.169.254/latest/meta-data",
      "https://lh3.googleusercontent.com:8443/abc",
      "https://user:pass@lh3.googleusercontent.com/abc",
      "https://lh3.googleusercontent.com./abc",
    ]) {
      expect(validateArtworkUrl(bad).ok).toBe(false);
    }
  });

  test("extractKawarpSeedsFromRgb buckets hue quadrants and uses fallback for empty quadrants", () => {
    const fallback: KawarpSeeds = {
      top_left: "rgba(1, 2, 3, 1)",
      top_right: "rgba(4, 5, 6, 1)",
      bottom_left: "rgba(7, 8, 9, 1)",
      bottom_right: "rgba(10, 11, 12, 1)",
    };
    expect(extractKawarpSeedsFromRgb([], fallback)).toEqual(fallback);
    const seeds = extractKawarpSeedsFromRgb([[255, 0, 0], [0, 0, 255]], fallback);
    expect(seeds.top_left).toMatch(/^rgba\(\d+, \d+, \d+, 1\)$/);
    expect(seeds.bottom_left).toMatch(/^rgba\(\d+, \d+, \d+, 1\)$/);
    expect(seeds.top_right).toBe(fallback.top_right);
    expect(seeds.bottom_right).toBe(fallback.bottom_right);
  });

  test("ArtworkPaletteCache enforces LRU eviction at capacity", () => {
    const cache = new ArtworkPaletteCache(2);
    const s1: KawarpSeeds = { top_left: "rgba(1,0,0,1)", top_right: "rgba(1,0,0,1)", bottom_left: "rgba(1,0,0,1)", bottom_right: "rgba(1,0,0,1)" };
    const s2: KawarpSeeds = { top_left: "rgba(2,0,0,1)", top_right: "rgba(2,0,0,1)", bottom_left: "rgba(2,0,0,1)", bottom_right: "rgba(2,0,0,1)" };
    const s3: KawarpSeeds = { top_left: "rgba(3,0,0,1)", top_right: "rgba(3,0,0,1)", bottom_left: "rgba(3,0,0,1)", bottom_right: "rgba(3,0,0,1)" };
    cache.set("a", s1);
    cache.set("b", s2);
    expect(cache.get("a")).toEqual(s1); // refresh "a"
    cache.set("c", s3); // evicts "b"
    expect(cache.size).toBe(2);
    expect(cache.get("b")).toBeUndefined();
    expect(cache.get("a")).toEqual(s1);
    expect(cache.get("c")).toEqual(s3);
    expect(ARTWORK_CACHE_MAX).toBe(128);
  });

  test("sampleArtworkPalette rejects SSRF 400 before fetch, redirects 502, oversized 413, and serves cache hits", async () => {
    let called = false;
    const ssrf = await sampleArtworkPalette("https://169.254.169.254/latest/meta-data", {
      fetchImpl: (async () => {
        called = true;
        return new Response("no");
      }) as unknown as typeof fetch,
    });
    expect(called).toBe(false);
    expect(ssrf).toEqual({ ok: false, status: 400, error: "artwork host is not allowed" });

    const redir = await sampleArtworkPalette("https://i.ytimg.com/vi/abc/hqdefault.jpg", {
      cache: new ArtworkPaletteCache(4),
      fetchImpl: (async () => new Response(null, { status: 302, headers: { Location: "https://evil.example/x" } })) as unknown as typeof fetch,
    });
    expect(redir.ok).toBe(false);
    if (!redir.ok) expect(redir.status).toBe(502);

    const tooBig = await sampleArtworkPalette("https://i.ytimg.com/vi/abc/maxresdefault.jpg", {
      cache: new ArtworkPaletteCache(4),
      fetchImpl: (async () =>
        new Response("x", { status: 200, headers: { "content-length": String(MAX_ARTWORK_BYTES + 1) } })) as unknown as typeof fetch,
    });
    expect(tooBig.ok).toBe(false);
    if (!tooBig.ok) expect(tooBig.status).toBe(413);

    const cache = new ArtworkPaletteCache(4);
    const cachedSeeds: KawarpSeeds = {
      top_left: "rgba(10, 20, 30, 1)",
      top_right: "rgba(40, 50, 60, 1)",
      bottom_left: "rgba(70, 80, 90, 1)",
      bottom_right: "rgba(100, 110, 120, 1)",
    };
    const validUrl = "https://lh3.googleusercontent.com/cover-art-123";
    cache.set(validUrl, cachedSeeds);
    const hit = await sampleArtworkPalette(validUrl, {
      cache,
      fetchImpl: (async () => {
        throw new Error("should not fetch on cache hit");
      }) as unknown as typeof fetch,
    });
    expect(hit).toEqual({ ok: true, seeds: cachedSeeds, cached: true });
  });
});

describe("innertube_resolver Netscape cookie helpers", () => {
  function makeCookie(overrides: Partial<StoredCookie> = {}): StoredCookie {
    return {
      domain: ".youtube.com",
      includeSubdomains: true,
      path: "/",
      secure: true,
      expires: 1_700_000_000.9,
      name: "SAPISID",
      value: "sapisid-secret",
      ...overrides,
    };
  }

  test("formatNetscapeCookies emits header and enforces MozillaCookieJar TRUE/FALSE/expires invariant", () => {
    const formatted = formatNetscapeCookies([
      makeCookie(),
      makeCookie({
        domain: ".google.com",
        includeSubdomains: false,
        path: "",
        secure: false,
        expires: undefined,
        name: "SID",
        value: "sid-value",
      }),
      makeCookie({
        domain: "music.youtube.com",
        includeSubdomains: true,
        path: "/",
        secure: true,
        expires: 1_700_000_001,
        name: "SUB_DOT",
        value: "v",
      }),
      makeCookie({
        domain: "music.youtube.com",
        includeSubdomains: false,
        path: "/",
        secure: true,
        expires: 1_700_000_002,
        name: "HOST_ONLY",
        value: "v",
      }),
      makeCookie({ domain: "   ", name: "BLANK_DOM", value: "v" }),
      makeCookie({ name: "BAD_EXP", value: "v", expires: Number.NaN }),
      makeCookie({ name: "NEG_EXP", value: "v", expires: -5 }),
      makeCookie({ name: "INF_EXP", value: "v", expires: Number.POSITIVE_INFINITY }),
    ]);
    const lines = formatted.split("\n");
    expect(lines[0]).toBe("# Netscape HTTP Cookie File");
    expect(lines[1]).toBe(".youtube.com\tTRUE\t/\tTRUE\t1700000000\tSAPISID\tsapisid-secret");
    expect(lines[2]).toBe(".google.com\tTRUE\t/\tFALSE\t0\tSID\tsid-value");
    expect(lines[3]).toBe(".music.youtube.com\tTRUE\t/\tTRUE\t1700000001\tSUB_DOT\tv");
    expect(lines[4]).toBe("music.youtube.com\tFALSE\t/\tTRUE\t1700000002\tHOST_ONLY\tv");
    expect(lines[5]).toBe(".youtube.com\tTRUE\t/\tTRUE\t0\tBAD_EXP\tv");
    expect(lines[6]).toBe(".youtube.com\tTRUE\t/\tTRUE\t0\tNEG_EXP\tv");
    expect(lines[7]).toBe(".youtube.com\tTRUE\t/\tTRUE\t0\tINF_EXP\tv");
    expect(lines[8]).toBe("");
    // Every data row must satisfy Python MozillaCookieJar's domain_specified == initial_dot rule.
    for (const row of lines.slice(1).filter((l) => l.length > 0)) {
      const cols = row.split("\t");
      expect(cols.length).toBe(7);
      expect(cols[1]).toBe(cols[0]!.startsWith(".") ? "TRUE" : "FALSE");
      expect(/^\d+$/.test(cols[4]!)).toBe(true);
    }
    expect(formatted.endsWith("\n")).toBe(true);
  });

  test("formatNetscapeCookies skips fields with tabs, newlines, NUL, or empty domain/name", () => {
    const formatted = formatNetscapeCookies([
      makeCookie({ name: "OK", value: "ok-value" }),
      makeCookie({ domain: "bad\ndomain", name: "A" }),
      makeCookie({ domain: "bad\rdomain", name: "A_CR" }),
      makeCookie({ domain: "bad\tdomain", name: "B" }),
      makeCookie({ domain: "bad\u0000domain", name: "B_NUL" }),
      makeCookie({ domain: "", name: "C" }),
      makeCookie({ name: "BAD\tNAME", value: "v" }),
      makeCookie({ name: "BAD\rNAME", value: "v" }),
      makeCookie({ name: "BAD\nNAME", value: "v" }),
      makeCookie({ name: "BAD\u0000NAME", value: "v" }),
      makeCookie({ name: "" }),
      makeCookie({ name: "BAD_PATH", path: "/bad\tpath" }),
      makeCookie({ name: "BAD_PATH_NL", path: "/bad\npath" }),
      makeCookie({ name: "BAD_PATH_CR", path: "/bad\rpath" }),
      makeCookie({ name: "BAD_PATH_NUL", path: "/bad\u0000path" }),
      makeCookie({ name: "BAD_VALUE_TAB", value: "a\tb" }),
      makeCookie({ name: "BAD_VALUE_NL", value: "a\nb" }),
      makeCookie({ name: "BAD_VALUE_CR", value: "a\rb" }),
      makeCookie({ name: "BAD_VALUE_NUL", value: "a\u0000b" }),
    ]);
    expect(formatted).toBe(
      "# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t1700000000\tOK\tok-value\n",
    );
    expect(formatNetscapeCookies([])).toBe("# Netscape HTTP Cookie File\n");
  });

  test("formatNetscapeCookies trims padded domains before leading-dot TRUE/FALSE check and skips non-object entries", () => {
    const cookies = [
      null,
      undefined,
      "invalid",
      makeCookie({ domain: "  .youtube.com  ", includeSubdomains: false, name: "TRIM_DOT", value: "1" }),
      makeCookie({ domain: "  music.youtube.com  ", includeSubdomains: true, name: "TRIM_SUB", value: "2" }),
      makeCookie({ domain: "  music.youtube.com  ", includeSubdomains: false, name: "TRIM_HOST", value: "3" }),
    ] as unknown as StoredCookie[];
    const formatted = formatNetscapeCookies(cookies);
    expect(formatted).toBe(
      [
        "# Netscape HTTP Cookie File",
        ".youtube.com\tTRUE\t/\tTRUE\t1700000000\tTRIM_DOT\t1",
        ".music.youtube.com\tTRUE\t/\tTRUE\t1700000000\tTRIM_SUB\t2",
        "music.youtube.com\tFALSE\t/\tTRUE\t1700000000\tTRIM_HOST\t3",
        "",
      ].join("\n"),
    );
  });

  test("writeEphemeralCookieFile creates 0600 file and removeEphemeralCookieFile unlinks it", () => {
    const cookies = [makeCookie({ value: "ephemeral-secret-value" })];
    const filePath = writeEphemeralCookieFile(cookies);
    expect(filePath).not.toBeNull();
    if (!filePath) return;
    try {
      expect(filePath).toMatch(/preet-cookies-\d+-[0-9a-f]{16}\.txt$/);
      expect(existsSync(filePath)).toBe(true);
      expect(statSync(filePath).mode & 0o777).toBe(0o600);
      expect(readFileSync(filePath, "utf8")).toBe(formatNetscapeCookies(cookies));
    } finally {
      removeEphemeralCookieFile(filePath);
    }
    expect(existsSync(filePath)).toBe(false);
  });

  test("writeEphemeralCookieFile returns null when there are no valid cookies", () => {
    expect(writeEphemeralCookieFile([])).toBeNull();
    expect(writeEphemeralCookieFile([makeCookie({ name: "" }), makeCookie({ value: "bad\nvalue" })])).toBeNull();
  });

  test("removeEphemeralCookieFile ignores null, undefined, and missing paths", () => {
    expect(() => removeEphemeralCookieFile(null)).not.toThrow();
    expect(() => removeEphemeralCookieFile(undefined)).not.toThrow();
    expect(() => removeEphemeralCookieFile("")).not.toThrow();
    expect(() => removeEphemeralCookieFile("/tmp/preet-cookies-does-not-exist-xyz.txt")).not.toThrow();
  });
});

describe("innertube_resolver audio itag tie-breaking", () => {
  function fmt(itag: number, bitrate: number, mimeType: string) {
    return {
      itag,
      url: `https://rr1.googlevideo.com/videoplayback?itag=${itag}`,
      mimeType,
      bitrate,
    };
  }
  const M4A = 'audio/mp4; codecs="mp4a.40.2"';
  const OPUS = 'audio/webm; codecs="opus"';

  test("high prefers 141 > 251 > 140 at equal bitrate", () => {
    expect(selectBestAudioFormat([fmt(140, 128_000, M4A), fmt(251, 128_000, OPUS), fmt(141, 128_000, M4A)], "high")?.itag).toBe(141);
    expect(selectBestAudioFormat([fmt(140, 128_000, M4A), fmt(251, 128_000, OPUS)], "high")?.itag).toBe(251);
    expect(selectBestAudioFormat([fmt(140, 128_000, M4A)], "high")?.itag).toBe(140);
  });

  test("opus prefers 251 > 250 > 249 at equal bitrate", () => {
    expect(selectBestAudioFormat([fmt(249, 160_000, OPUS), fmt(250, 160_000, OPUS), fmt(251, 160_000, OPUS)], "opus")?.itag).toBe(251);
    expect(selectBestAudioFormat([fmt(249, 160_000, OPUS), fmt(250, 160_000, OPUS)], "opus")?.itag).toBe(250);
  });

  test("medium prefers 140 > 250 at equal bitrate", () => {
    expect(selectBestAudioFormat([fmt(250, 128_000, OPUS), fmt(140, 128_000, M4A)], "medium")?.itag).toBe(140);
    expect(selectBestAudioFormat([fmt(140, 128_000, M4A), fmt(250, 128_000, OPUS)], "medium")?.itag).toBe(140);
  });

  test("low prefers 249 > 139 at equal bitrate", () => {
    expect(selectBestAudioFormat([fmt(139, 64_000, M4A), fmt(249, 64_000, OPUS)], "low")?.itag).toBe(249);
    expect(selectBestAudioFormat([fmt(249, 64_000, OPUS), fmt(139, 64_000, M4A)], "low")?.itag).toBe(249);
    expect(selectBestAudioFormat([fmt(139, 64_000, M4A)], "low")?.itag).toBe(139);
  });

  test("higher bitrate still wins over itag preference", () => {
    expect(selectBestAudioFormat([fmt(141, 128_000, M4A), fmt(251, 160_000, OPUS)], "high")?.itag).toBe(251);
  });
});

describe("innertube_resolver artwork allowlist & URL validation", () => {
  test("isAllowedArtworkHostname allows only YouTube/Google artwork hosts", () => {
    for (const host of [
      "lh3.googleusercontent.com",
      "i.ytimg.com",
      "yt3.googleusercontent.com",
      "yt3.ggpht.com",
      "rr1---sn-abc123.ggpht.com",
    ]) {
      expect(isAllowedArtworkHostname(host)).toBe(true);
    }
    for (const host of [
      "evil.example",
      "ggpht.com.evil.com",
      "ggpht.com",
      "lh3.googleusercontent.com.evil.com",
      "i.ytimg.com.evil.com",
      "127.0.0.1",
      "169.254.169.254",
      "10.0.0.1",
      "localhost",
      "i.ytimg.com.",
      ".i.ytimg.com",
      "i.ytimg.com:443",
      "[::1]",
      "",
      "i.ytimg.com\n",
      "i.yt img.com",
    ]) {
      expect(isAllowedArtworkHostname(host)).toBe(false);
    }
  });

  test("validateArtworkUrl accepts allowlisted https artwork URLs", () => {
    for (const url of [
      "https://lh3.googleusercontent.com/abc=w544-h544-l90-rj",
      "https://i.ytimg.com/vi/abc/hqdefault.jpg",
      "https://yt3.googleusercontent.com/abc=s88-c-k",
      "https://yt3.ggpht.com/abc=w100",
    ]) {
      const res = validateArtworkUrl(url);
      expect(res.ok).toBe(true);
    }
  });

  test("validateArtworkUrl rejects non-https, creds, ports, IPs, disallowed hosts, and control chars", () => {
    const blocked = [
      "http://i.ytimg.com/vi/abc/hq.jpg",
      "https://user:pass@i.ytimg.com/vi/abc/hq.jpg",
      "https://user@i.ytimg.com/vi/abc/hq.jpg",
      "https://i.ytimg.com:8443/vi/abc/hq.jpg",
      "https://127.0.0.1/a.jpg",
      "https://169.254.169.254/latest/meta-data/",
      "https://evil.example/a.jpg",
      "https://ggpht.com.evil.com/a.jpg",
      "https://i.ytimg.com/vi/a b.jpg",
      "https://i.ytimg.com/vi/a\\b.jpg",
      "https://i.ytimg.com/vi/a\nb.jpg",
      "",
      "   ",
      `https://i.ytimg.com/${"a".repeat(2048)}`,
    ];
    for (const url of blocked) {
      const res = validateArtworkUrl(url);
      expect(res.ok).toBe(false);
    }
    expect(validateArtworkUrl(null).ok).toBe(false);
    expect(validateArtworkUrl(42).ok).toBe(false);
    expect(validateArtworkUrl(undefined).ok).toBe(false);
  });
});

describe("innertube_resolver artwork Kawarp seeds & LRU cache", () => {
  const DEFAULT_SEEDS: KawarpSeeds = {
    top_left: "rgba(38, 46, 62, 1)",
    top_right: "rgba(44, 52, 70, 1)",
    bottom_left: "rgba(28, 34, 48, 1)",
    bottom_right: "rgba(32, 38, 54, 1)",
  };

  test("extractKawarpSeedsFromRgb returns default fallback for empty samples", () => {
    expect(extractKawarpSeedsFromRgb([])).toEqual(DEFAULT_SEEDS);
  });

  test("extractKawarpSeedsFromRgb buckets samples into four hue quadrants", () => {
    const seeds = extractKawarpSeedsFromRgb([
      [255, 0, 0],
      [0, 255, 0],
      [0, 0, 255],
      [255, 0, 255],
    ]);
    expect(seeds).toEqual({
      top_left: "rgba(255, 0, 0, 1)",
      top_right: "rgba(0, 255, 0, 1)",
      bottom_left: "rgba(0, 0, 255, 1)",
      bottom_right: "rgba(255, 0, 255, 1)",
    });
  });

  test("extractKawarpSeedsFromRgb averages a bucket, enriches luma, and keeps fallback for empty quadrants", () => {
    const customFallback: KawarpSeeds = {
      top_left: "rgba(1, 2, 3, 1)",
      top_right: "rgba(4, 5, 6, 1)",
      bottom_left: "rgba(7, 8, 9, 1)",
      bottom_right: "rgba(10, 11, 12, 1)",
    };
    const seeds = extractKawarpSeedsFromRgb(
      [
        [200, 0, 0],
        [100, 0, 0],
      ],
      customFallback,
    );
    expect(seeds.top_left).toBe("rgba(168, 0, 0, 1)");
    expect(seeds.top_right).toBe("rgba(4, 5, 6, 1)");
    expect(seeds.bottom_left).toBe("rgba(7, 8, 9, 1)");
    expect(seeds.bottom_right).toBe("rgba(10, 11, 12, 1)");
  });

  test("ArtworkPaletteCache evicts least-recently-used entries", () => {
    const cache = new ArtworkPaletteCache(2);
    const a: KawarpSeeds = { ...DEFAULT_SEEDS, top_left: "rgba(1, 1, 1, 1)" };
    const b: KawarpSeeds = { ...DEFAULT_SEEDS, top_left: "rgba(2, 2, 2, 1)" };
    const c: KawarpSeeds = { ...DEFAULT_SEEDS, top_left: "rgba(3, 3, 3, 1)" };
    expect(cache.size).toBe(0);
    cache.set("a", a);
    cache.set("b", b);
    expect(cache.size).toBe(2);
    expect(cache.get("a")).toEqual(a);
    cache.set("c", c);
    expect(cache.size).toBe(2);
    expect(cache.get("b")).toBeUndefined();
    expect(cache.get("a")).toEqual(a);
    expect(cache.get("c")).toEqual(c);
    cache.clear();
    expect(cache.size).toBe(0);
    expect(cache.get("a")).toBeUndefined();
  });

  test("ArtworkPaletteCache defaults to ARTWORK_CACHE_MAX entries", () => {
    const cache = new ArtworkPaletteCache();
    for (let i = 0; i < ARTWORK_CACHE_MAX + 5; i++) {
      cache.set(`key-${i}`, { ...DEFAULT_SEEDS, top_left: `rgba(${i}, 0, 0, 1)` });
    }
    expect(cache.size).toBe(ARTWORK_CACHE_MAX);
    expect(cache.get("key-0")).toBeUndefined();
    expect(cache.get(`key-${ARTWORK_CACHE_MAX + 4}`)).toBeDefined();
  });
});

describe("innertube_resolver sampleArtworkPalette", () => {
  const DEFAULT_SEEDS: KawarpSeeds = {
    top_left: "rgba(38, 46, 62, 1)",
    top_right: "rgba(44, 52, 70, 1)",
    bottom_left: "rgba(28, 34, 48, 1)",
    bottom_right: "rgba(32, 38, 54, 1)",
  };
  const VALID_URL = "https://i.ytimg.com/vi/abc/hqdefault.jpg";
  const SEEDS: KawarpSeeds = {
    top_left: "rgba(10, 20, 30, 1)",
    top_right: "rgba(40, 50, 60, 1)",
    bottom_left: "rgba(70, 80, 90, 1)",
    bottom_right: "rgba(100, 110, 120, 1)",
  };

  test("rejects disallowed/SSRF URLs with 400 before any fetch", async () => {
    let fetchCalled = false;
    const fetchImpl = (async () => {
      fetchCalled = true;
      return new Response("should not be called");
    }) as unknown as typeof fetch;
    const blocked = [
      "http://i.ytimg.com/vi/abc/hq.jpg",
      "https://evil.example/a.jpg",
      "https://ggpht.com.evil.com/a.jpg",
      "https://169.254.169.254/latest/meta-data/",
      "https://127.0.0.1/a.jpg",
      "https://user:pass@i.ytimg.com/a.jpg",
      "https://i.ytimg.com:8443/a.jpg",
      "",
    ];
    for (const url of blocked) {
      const res = await sampleArtworkPalette(url, { cache: new ArtworkPaletteCache(), fetchImpl });
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.status).toBe(400);
    }
    expect(fetchCalled).toBe(false);
  });

  test("returns cached seeds without fetching (cache hit)", async () => {
    const cache = new ArtworkPaletteCache();
    cache.set(VALID_URL, SEEDS);
    let fetchCalled = false;
    const fetchImpl = (async () => {
      fetchCalled = true;
      return new Response("nope");
    }) as unknown as typeof fetch;
    const res = await sampleArtworkPalette(VALID_URL, { cache, fetchImpl });
    expect(res).toEqual({ ok: true, seeds: SEEDS, cached: true });
    expect(fetchCalled).toBe(false);
  });

  test("rejects redirects with 502 and uses manual redirect mode", async () => {
    let seenRedirect: RequestRedirect | undefined;
    const fetchImpl = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      seenRedirect = init?.redirect;
      return new Response(null, { status: 302, headers: { location: "https://evil.example/x.jpg" } });
    }) as unknown as typeof fetch;
    const res = await sampleArtworkPalette(VALID_URL, { cache: new ArtworkPaletteCache(), fetchImpl });
    expect(seenRedirect).toBe("manual");
    expect(res).toEqual({ ok: false, status: 502, error: "artwork redirect rejected" });
  });

  test("maps non-2xx upstream responses to 502", async () => {
    const fetchImpl = (async () => new Response("not found", { status: 404 })) as unknown as typeof fetch;
    const res = await sampleArtworkPalette(VALID_URL, { cache: new ArtworkPaletteCache(), fetchImpl });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe(502);
  });

  test("rejects oversized content-length with 413", async () => {
    const fetchImpl = (async () =>
      new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { "content-length": String(MAX_ARTWORK_BYTES + 1) },
      })) as unknown as typeof fetch;
    const res = await sampleArtworkPalette(VALID_URL, { cache: new ArtworkPaletteCache(), fetchImpl });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe(413);
  });

  test("enforces the hard byte cap while streaming an oversized body", async () => {
    const chunk = new Uint8Array(Math.floor(MAX_ARTWORK_BYTES / 2) + 1024);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(chunk);
        controller.enqueue(chunk);
        controller.enqueue(chunk);
        controller.close();
      },
    });
    const fetchImpl = (async () => new Response(stream, { status: 200 })) as unknown as typeof fetch;
    const res = await sampleArtworkPalette(VALID_URL, { cache: new ArtworkPaletteCache(), fetchImpl });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe(413);
  });

  test("returns 502 failed to decode artwork for undecodable bytes", async () => {
    const fetchImpl = (async () => new Response("definitely not an image", { status: 200 })) as unknown as typeof fetch;
    const res = await sampleArtworkPalette("https://i.ytimg.com/vi/garbage/hq.jpg", {
      cache: new ArtworkPaletteCache(),
      fetchImpl,
    });
    expect(res).toEqual({ ok: false, status: 502, error: "failed to decode artwork" });
  });

  test("maps fetch failures to 502 without leaking URL query or error text", async () => {
    const fetchImpl = (async () => {
      throw new Error("network failure for https://i.ytimg.com/secret?token=supersecret");
    }) as unknown as typeof fetch;
    const res = await sampleArtworkPalette(VALID_URL, { cache: new ArtworkPaletteCache(), fetchImpl });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.status).toBe(502);
      expect(res.error).not.toContain("supersecret");
      expect(res.error).not.toContain("i.ytimg.com");
    }
  });

  test("aborts timed-out fetches and returns 502", async () => {
    const fetchImpl = ((_url: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      })) as unknown as typeof fetch;
    const res = await sampleArtworkPalette(VALID_URL, {
      cache: new ArtworkPaletteCache(),
      timeoutMs: 10,
      fetchImpl,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.status).toBe(502);
  });

  test("decodes a 32x32 solid artwork, extracts seeds, and caches the result", async () => {
    const header = new TextEncoder().encode("P6\n32 32\n255\n");
    const ppm = new Uint8Array(header.length + 32 * 32 * 3);
    ppm.set(header, 0);
    for (let i = 0; i < 32 * 32; i++) {
      ppm[header.length + i * 3] = 255;
      ppm[header.length + i * 3 + 1] = 0;
      ppm[header.length + i * 3 + 2] = 0;
    }
    const cache = new ArtworkPaletteCache();
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return new Response(ppm, { status: 200, headers: { "content-type": "image/x-portable-pixmap" } });
    }) as unknown as typeof fetch;
    const url = "https://lh3.googleusercontent.com/solid-red-test";
    const first = await sampleArtworkPalette(url, { cache, fetchImpl });
    if (Bun.which("ffmpeg")) {
      expect(first.ok).toBe(true);
      if (first.ok) {
        expect(first.cached).toBe(false);
        expect(first.seeds.top_left).toBe("rgba(255, 0, 0, 1)");
        expect(first.seeds.top_right).toBe(DEFAULT_SEEDS.top_right);
      }
      const second = await sampleArtworkPalette(url, { cache, fetchImpl });
      expect(second.ok).toBe(true);
      if (second.ok) {
        expect(second.cached).toBe(true);
        expect(second.seeds).toEqual(first.ok ? first.seeds : null);
      }
      expect(calls).toBe(1);
    } else {
      expect(first).toEqual({ ok: false, status: 502, error: "failed to decode artwork" });
    }
  });
});

describe("innertube_resolver upstream timeout and oversized responses", () => {
  test("proxyInnertubeRequest aborts a hung request on timeout without retrying or leaking secrets", async () => {
    let attempts = 0;
    const res = await proxyInnertubeRequest(
      "player",
      { videoId: "abc" },
      false,
      {
        oauthBearer: "super-secret-oauth-timeout",
        timeoutMs: 15,
        maxRetries: 2,
        retryDelayMs: 0,
        fetchImpl: ((_url: RequestInfo | URL, init?: RequestInit) => {
          attempts += 1;
          return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => reject(new Error("aborted by timeout")));
          });
        }) as unknown as typeof fetch,
      },
    );
    expect(attempts).toBe(1);
    expect(res.status).toBe(502);
    expect(res.body.code).toBe("upstream_timeout");
    expect(String(res.body.error)).not.toContain("super-secret-oauth-timeout");
  });

  test("proxyInnertubeRequest retries network failures up to maxRetries and redacts the bearer token", async () => {
    let attempts = 0;
    const res = await proxyInnertubeRequest(
      "browse",
      {},
      false,
      {
        oauthBearer: "super-secret-network-token",
        maxRetries: 2,
        retryDelayMs: 0,
        fetchImpl: (async () => {
          attempts += 1;
          throw new Error("connect failed for Bearer super-secret-network-token");
        }) as unknown as typeof fetch,
      },
    );
    expect(attempts).toBe(3);
    expect(res.status).toBe(502);
    expect(res.body.code).toBe("upstream_error");
    expect(String(res.body.error)).not.toContain("super-secret-network-token");
  });

  test("proxyInnertubeRequest retries 500s then returns the upstream status and error code", async () => {
    let attempts = 0;
    const res = await proxyInnertubeRequest(
      "next",
      {},
      true,
      {
        maxRetries: 2,
        retryDelayMs: 0,
        fetchImpl: (async () => {
          attempts += 1;
          return new Response("oops", { status: 500 });
        }) as unknown as typeof fetch,
      },
    );
    expect(attempts).toBe(3);
    expect(res.status).toBe(500);
    expect(res.body.code).toBe("upstream_error");

    const limited = await proxyInnertubeRequest(
      "search",
      {},
      true,
      {
        maxRetries: 0,
        fetchImpl: (async () => new Response("slow down", { status: 429 })) as unknown as typeof fetch,
      },
    );
    expect(limited.status).toBe(429);
    expect(limited.body.code).toBe("rate_limited");
  });

  test("sampleArtworkPalette allows a body exactly at MAX_ARTWORK_BYTES to reach decoding", async () => {
    const atCap = new Uint8Array(MAX_ARTWORK_BYTES);
    const res = await sampleArtworkPalette("https://i.ytimg.com/vi/atcap/hq.jpg", {
      cache: new ArtworkPaletteCache(4),
      fetchImpl: (async () =>
        new Response(atCap, {
          status: 200,
          headers: { "content-length": String(MAX_ARTWORK_BYTES) },
        })) as unknown as typeof fetch,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.status).toBe(502);
      expect(res.error).toBe("failed to decode artwork");
    }
  });

  test("sampleArtworkPalette ignores non-numeric content-length and rejects one byte over the cap", async () => {
    const ignoredHeader = await sampleArtworkPalette("https://i.ytimg.com/vi/nan-cl/hq.jpg", {
      cache: new ArtworkPaletteCache(4),
      fetchImpl: (async () =>
        new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: { "content-length": "not-a-number" },
        })) as unknown as typeof fetch,
    });
    expect(ignoredHeader.ok).toBe(false);
    if (!ignoredHeader.ok) expect(ignoredHeader.status).toBe(502);

    const exponentHeader = await sampleArtworkPalette("https://i.ytimg.com/vi/exp-cl/hq.jpg", {
      cache: new ArtworkPaletteCache(4),
      fetchImpl: (async () =>
        new Response(new Uint8Array([1, 2, 3]), {
          status: 200,
          headers: { "content-length": "1e99" },
        })) as unknown as typeof fetch,
    });
    expect(exponentHeader).toEqual({ ok: false, status: 413, error: "artwork exceeds maximum size" });
  });

  test("sampleArtworkPalette cancels the upstream reader when a streamed body crosses the cap", async () => {
    let cancelled = false;
    let pulls = 0;
    const chunk = new Uint8Array(Math.floor(MAX_ARTWORK_BYTES / 2) + 1024);
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1;
        if (pulls <= 4) {
          controller.enqueue(chunk);
          return;
        }
        controller.close();
      },
      cancel() {
        cancelled = true;
      },
    });
    const res = await sampleArtworkPalette("https://i.ytimg.com/vi/stream-oversize/hq.jpg", {
      cache: new ArtworkPaletteCache(4),
      fetchImpl: (async () => new Response(stream, { status: 200 })) as unknown as typeof fetch,
    });
    expect(res).toEqual({ ok: false, status: 413, error: "artwork exceeds maximum size" });
    expect(cancelled).toBe(true);
    expect(pulls).toBeLessThanOrEqual(3);
  });
});

describe("innertube_resolver anonymousOnly strict isolation & zero secret logging", () => {
  test("buildInnertubeHeaders ignores both session and per-call options when anonymousOnly is true", () => {
    authSession.cookies = [
      {
        name: "SAPISID",
        value: "session-sapisid-secret",
        domain: ".youtube.com",
        includeSubdomains: true,
        path: "/",
        secure: true,
      },
    ];
    authSession.dataSyncId = "session-brand-1";
    authSession.authUser = "3";
    setOAuthBearerToken("session-oauth-secret");

    const headers = buildInnertubeHeaders("https://music.youtube.com/youtubei/v1/browse", true, {
      oauthBearer: "override-oauth-secret",
      onBehalfOfUser: "override-brand-9",
      authUser: "4",
    });
    expect(headers["Authorization"]).toBeUndefined();
    expect(headers["Cookie"]).toBeUndefined();
    expect(headers["X-Goog-AuthUser"]).toBeUndefined();
    expect(headers["X-Goog-PageId"]).toBeUndefined();
  });

  test("buildUpstreamHeaders omits Cookie, Authorization, and Origin when anonymousOnly is true", () => {
    authSession.cookies = [
      {
        name: "SAPISID",
        value: "upstream-sapisid-secret",
        domain: ".youtube.com",
        includeSubdomains: true,
        path: "/",
        secure: true,
      },
      {
        name: "SID",
        value: "upstream-sid-secret",
        domain: ".youtube.com",
        includeSubdomains: true,
        path: "/",
        secure: true,
      },
    ];
    const url = "https://rr1---sn-abc.googlevideo.com/videoplayback?itag=251";
    const anonHeaders = buildUpstreamHeaders(url, "bytes=0-1023", "TestAgent/1.0", true);
    expect(anonHeaders["User-Agent"]).toBe("TestAgent/1.0");
    expect(anonHeaders["Range"]).toBe("bytes=0-1023");
    expect(anonHeaders["Cookie"]).toBeUndefined();
    expect(anonHeaders["Authorization"]).toBeUndefined();
    expect(anonHeaders["Origin"]).toBeUndefined();
    expect(anonHeaders["X-Origin"]).toBeUndefined();
  });

  test("proxyInnertubeRequest strips auth headers and onBehalfOfUser when anonymousOnly is true", async () => {
    authSession.cookies = [
      {
        name: "SAPISID",
        value: "proxy-sapisid-secret",
        domain: ".youtube.com",
        includeSubdomains: true,
        path: "/",
        secure: true,
      },
    ];
    authSession.dataSyncId = "session-brand-id";
    setOAuthBearerToken("proxy-oauth-secret");

    let seenHeaders: Record<string, string> = {};
    let seenBody = "";
    const res = await proxyInnertubeRequest(
      "search",
      { query: "ambient", context: { client: { clientName: "WEB_REMIX" } } },
      true,
      {
        oauthBearer: "call-oauth-secret",
        onBehalfOfUser: "call-brand-id",
        authUser: "2",
        fetchImpl: (async (_url: RequestInfo | URL, init?: RequestInit) => {
          seenHeaders = (init?.headers ?? {}) as Record<string, string>;
          seenBody = String(init?.body ?? "");
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }) as unknown as typeof fetch,
      },
    );
    expect(res.status).toBe(200);
    expect(seenHeaders["Authorization"]).toBeUndefined();
    expect(seenHeaders["Cookie"]).toBeUndefined();
    expect(seenHeaders["X-Goog-AuthUser"]).toBeUndefined();
    expect(seenHeaders["X-Goog-PageId"]).toBeUndefined();
    expect(seenBody).not.toContain("session-brand-id");
    expect(seenBody).not.toContain("call-brand-id");
    expect(seenBody).not.toContain("proxy-sapisid-secret");
    expect(seenBody).not.toContain("proxy-oauth-secret");
    expect(seenBody).not.toContain("call-oauth-secret");
  });

  test("prefetch cache isolates anonymousOnly entries from authenticated entries", () => {
    const url = "https://rr1---sn-abc.googlevideo.com/videoplayback?itag=251&id=isolation";
    const ua = "PreetTest/1.0";
    cachePrefetch({
      url,
      userAgent: ua,
      anonymousOnly: false,
      totalSize: 12345,
      contentType: "audio/webm",
      supportsRange: true,
      cachedAtMs: Date.now(),
    });
    expect(consumePrefetch(url, ua, true)).toBeNull();
    const authHit = consumePrefetch(url, ua, false);
    expect(authHit?.totalSize).toBe(12345);
    expect(authHit?.anonymousOnly).toBe(false);
  });

  test("proxyInnertubeRequest and ephemeral cookie helpers never log raw cookies or tokens", async () => {
    const sapisid = "LOG_AUDIT_SAPISID_112233";
    const bearer = "LOG_AUDIT_BEARER_445566";
    authSession.cookies = [
      {
        name: "SAPISID",
        value: sapisid,
        domain: ".youtube.com",
        includeSubdomains: true,
        path: "/",
        secure: true,
      },
    ];
    setOAuthBearerToken(bearer);

    const calls: string[] = [];
    const capture = (...args: unknown[]) => {
      calls.push(args.map((v) => String(v)).join(" "));
    };
    const original = {
      log: console.log,
      info: console.info,
      warn: console.warn,
      error: console.error,
      debug: console.debug,
    };
    console.log = capture as typeof console.log;
    console.info = capture as typeof console.info;
    console.warn = capture as typeof console.warn;
    console.error = capture as typeof console.error;
    console.debug = capture as typeof console.debug;
    let cookieFile: string | null = null;
    try {
      await proxyInnertubeRequest("browse", {}, false, {
        fetchImpl: (async () => new Response("denied", { status: 403 })) as unknown as typeof fetch,
      });
      await proxyInnertubeRequest("player", {}, false, {
        fetchImpl: (async () => {
          throw new Error(`network fail ${sapisid} ${bearer}`);
        }) as unknown as typeof fetch,
      });
      cookieFile = writeEphemeralCookieFile(authSession.cookies);
    } finally {
      removeEphemeralCookieFile(cookieFile);
      Object.assign(console, original);
    }

    const output = calls.join("\n");
    expect(output).not.toContain(sapisid);
    expect(output).not.toContain(bearer);
  });
});

describe("innertube_resolver allowed endpoints", () => {
  const REQUIRED_ENDPOINTS = [
    "comment/create_comment",
    "comment/perform_comment_action",
    "browse/edit_playlist",
    "history",
  ] as const;

  test("ALLOWED_INNERTUBE_ENDPOINTS includes comment, playlist edit, and history endpoints", () => {
    for (const endpoint of REQUIRED_ENDPOINTS) {
      expect(ALLOWED_INNERTUBE_ENDPOINTS.has(endpoint)).toBe(true);
    }
  });

  test("proxyInnertubeRequest POSTs each allowed endpoint to the YouTube Music InnerTube URL", async () => {
    for (const endpoint of REQUIRED_ENDPOINTS) {
      let seenUrl = "";
      let seenMethod = "";
      let seenBody = "";
      const res = await proxyInnertubeRequest(
        endpoint,
        { context: { client: { clientName: "WEB_REMIX" } } },
        false,
        {
          fetchImpl: (async (url: RequestInfo | URL, init?: RequestInit) => {
            seenUrl = String(url);
            seenMethod = String(init?.method ?? "");
            seenBody = String(init?.body ?? "");
            return new Response(JSON.stringify({ ok: true }), { status: 200 });
          }) as unknown as typeof fetch,
        },
      );
      expect(seenUrl).toBe(`https://music.youtube.com/youtubei/v1/${endpoint}`);
      expect(seenMethod).toBe("POST");
      const parsed = JSON.parse(seenBody) as Record<string, unknown>;
      expect(parsed.context).toBeDefined();
      expect(res.status).toBe(200);
      expect(res.body.ok).toBe(true);
    }
  });
});

describe("innertube_resolver Brand Account isolation on proxyInnertubeRequest", () => {
  function signedInSession(): void {
    authSession.cookies = [
      {
        name: "SAPISID",
        value: "brand-sapisid-secret",
        domain: ".youtube.com",
        includeSubdomains: true,
        path: "/",
        secure: true,
      },
    ];
    authSession.dataSyncId = "session-brand-42";
    authSession.authUser = "1";
  }

  test("signed-in request injects X-Goog-PageId header and context.user.onBehalfOfUser payload field from dataSyncId", async () => {
    signedInSession();
    let seenHeaders: Record<string, string> = {};
    let seenBody = "";
    const res = await proxyInnertubeRequest(
      "comment/create_comment",
      { context: { client: { clientName: "WEB_REMIX" } } },
      false,
      {
        fetchImpl: (async (_url: RequestInfo | URL, init?: RequestInit) => {
          seenHeaders = (init?.headers ?? {}) as Record<string, string>;
          seenBody = String(init?.body ?? "");
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }) as unknown as typeof fetch,
      },
    );
    expect(res.status).toBe(200);
    expect(seenHeaders["X-Goog-PageId"]).toBe("session-brand-42");
    expect(seenHeaders["Cookie"]).toContain("brand-sapisid-secret");
    expect(seenHeaders["Authorization"]).toContain("SAPISIDHASH");
    const parsed = JSON.parse(seenBody) as { context?: { user?: { onBehalfOfUser?: string } } };
    expect(parsed.context?.user?.onBehalfOfUser).toBe("session-brand-42");
  });

  test("explicit options.onBehalfOfUser overrides dataSyncId for one request without mutating authSession", async () => {
    signedInSession();
    let seenHeaders: Record<string, string> = {};
    let seenBody = "";
    const res = await proxyInnertubeRequest(
      "history",
      { context: { user: { onBehalfOfUser: "explicit-brand-99" } } },
      false,
      {
        onBehalfOfUser: "explicit-brand-99",
        fetchImpl: (async (_url: RequestInfo | URL, init?: RequestInit) => {
          seenHeaders = (init?.headers ?? {}) as Record<string, string>;
          seenBody = String(init?.body ?? "");
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }) as unknown as typeof fetch,
      },
    );
    expect(res.status).toBe(200);
    expect(seenHeaders["X-Goog-PageId"]).toBe("explicit-brand-99");
    const parsed = JSON.parse(seenBody) as { context?: { user?: { onBehalfOfUser?: string } } };
    expect(parsed.context?.user?.onBehalfOfUser).toBe("explicit-brand-99");
    expect(authSession.dataSyncId).toBe("session-brand-42");
  });

  test("anonymousOnly omits Cookie, Authorization, X-Goog-AuthUser, X-Goog-PageId, and onBehalfOfUser even when signed in with dataSyncId", async () => {
    signedInSession();
    setOAuthBearerToken("anon-oauth-secret");
    let seenHeaders: Record<string, string> = {};
    let seenBody = "";
    const res = await proxyInnertubeRequest(
      "browse/edit_playlist",
      { context: { client: { clientName: "WEB_REMIX" } } },
      true,
      {
        onBehalfOfUser: "call-brand-7",
        oauthBearer: "call-oauth-secret",
        authUser: "3",
        fetchImpl: (async (_url: RequestInfo | URL, init?: RequestInit) => {
          seenHeaders = (init?.headers ?? {}) as Record<string, string>;
          seenBody = String(init?.body ?? "");
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }) as unknown as typeof fetch,
      },
    );
    expect(res.status).toBe(200);
    expect(seenHeaders["Cookie"]).toBeUndefined();
    expect(seenHeaders["Authorization"]).toBeUndefined();
    expect(seenHeaders["X-Goog-AuthUser"]).toBeUndefined();
    expect(seenHeaders["X-Goog-PageId"]).toBeUndefined();
    const parsed = JSON.parse(seenBody) as { context?: { user?: Record<string, unknown> } };
    expect(parsed.context?.user?.onBehalfOfUser).toBeUndefined();
    expect(seenBody).not.toContain("session-brand-42");
    expect(seenBody).not.toContain("call-brand-7");
  });
});

describe("innertube_resolver sanitized session diagnostics", () => {
  test("getSanitizedSessionDiagnostics exposes only metadata and no cookie names, values, or OAuth tokens", () => {
    const sapisidValue = "DIAG_SAPISID_VALUE_9911";
    const sidValue = "DIAG_SID_VALUE_7722";
    const bearerValue = "DIAG_BEARER_TOKEN_5533";
    authSession.cookies = [
      {
        name: "SAPISID",
        value: sapisidValue,
        domain: ".youtube.com",
        includeSubdomains: true,
        path: "/",
        secure: true,
      },
      {
        name: "SID",
        value: sidValue,
        domain: ".youtube.com",
        includeSubdomains: true,
        path: "/",
        secure: true,
      },
    ];
    authSession.dataSyncId = "diag-brand-5";
    authSession.status = { mode: "authenticated", health: "ok", channels: [] };
    setOAuthBearerToken(bearerValue);

    const diag = getSanitizedSessionDiagnostics();
    expect(diag).toEqual({
      mode: "authenticated",
      health: "ok",
      cookieCount: 2,
      hasSapisid: true,
      hasOAuth: true,
      activeDataSyncId: "diag-brand-5",
    });
    expect(Object.keys(diag).sort()).toEqual([
      "activeDataSyncId",
      "cookieCount",
      "hasOAuth",
      "hasSapisid",
      "health",
      "mode",
    ]);
    const serialized = JSON.stringify(diag);
    expect(serialized).not.toContain(sapisidValue);
    expect(serialized).not.toContain(sidValue);
    expect(serialized).not.toContain(bearerValue);
    expect(serialized).not.toContain("SAPISID");
    expect(serialized).not.toContain("SID");
  });
});

describe("innertube_resolver upstream secret redaction", () => {
  function seedSecrets(): { sapisid: string; bearer: string } {
    const sapisid = "REDACT_SAPISID_2468";
    const bearer = "REDACT_BEARER_1357";
    authSession.cookies = [
      {
        name: "SAPISID",
        value: sapisid,
        domain: ".youtube.com",
        includeSubdomains: true,
        path: "/",
        secure: true,
      },
    ];
    authSession.oauthBearer = bearer;
    return { sapisid, bearer };
  }

  test("upstream 500 and 403 responses never leak cookie values or oauthBearer", async () => {
    const { sapisid, bearer } = seedSecrets();
    for (const status of [500, 403]) {
      const res = await proxyInnertubeRequest(
        "browse",
        {},
        false,
        {
          maxRetries: 0,
          fetchImpl: (async () =>
            new Response(`upstream ${status} ${sapisid} ${bearer}`, { status })) as unknown as typeof fetch,
        },
      );
      expect(res.status).toBe(status);
      const serialized = JSON.stringify(res.body);
      expect(serialized).not.toContain(sapisid);
      expect(serialized).not.toContain(bearer);
    }
  });

  test("network errors never leak cookie values or oauthBearer", async () => {
    const { sapisid, bearer } = seedSecrets();
    const res = await proxyInnertubeRequest(
      "browse",
      {},
      false,
      {
        maxRetries: 1,
        retryDelayMs: 0,
        fetchImpl: (async () => {
          throw new Error(`connect failed cookie=${sapisid} authorization=Bearer ${bearer}`);
        }) as unknown as typeof fetch,
      },
    );
    expect(res.status).toBe(502);
    expect(res.body.code).toBe("upstream_error");
    const serialized = JSON.stringify(res.body);
    expect(serialized).not.toContain(sapisid);
    expect(serialized).not.toContain(bearer);
  });
});
