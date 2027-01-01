import { describe, expect, test } from "bun:test";

import { redactAuthError } from "./auth_vault";
import {
  ALLOWED_INNERTUBE_ENDPOINTS,
  isYouTubeHttpsUrl,
  probeStream,
  proxyInnertubeRequest,
} from "./bridge/innertube_resolver";
import { redactErrorText, redactUrl, state } from "./bridge/playback_state";
import {
  buildCorsHeaders,
  evaluateRequestGate,
  extractBearerToken,
  isAllowedHostHeader,
  isAllowedStreamHostname,
  isBlockedSsrfHost,
  isHealthyBridgeBody,
  isPrivateOrLoopbackIp,
  parseBridgePort,
  redactSensitiveHeaders,
  resolveAllowedOrigin,
  timingSafeEqualString,
  validateBridgeToken,
  validateInnertubeEndpoint,
  validateStreamUrl,
} from "./bridge/security";
import { computeOpaqueId, isPathInsideRoot, isSupportedAudioExt } from "./bridge/local_folder_scanner";
import { sanitizeArtworkUrl, sanitizeMediaText } from "./bridge/media_keys";
import { isValidOfflineVideoId } from "./bridge/offline_downloads";
import { sanitizeOsMediaMetadata } from "./bridge/os_media_session";
import { handleLocalStreamRequest } from "./bridge/stream_proxy";
import { resolveSessionToken } from "./launch_preet_desktop";

const TOKEN = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

describe("bridge token + port validation", () => {
  test("requires a >=32 char token and validates optional port", () => {
    expect(validateBridgeToken(undefined).ok).toBe(false);
    expect(validateBridgeToken("").ok).toBe(false);
    expect(validateBridgeToken("short-token").ok).toBe(false);
    expect(validateBridgeToken(`${TOKEN} `).ok).toBe(false);
    expect(validateBridgeToken(TOKEN)).toEqual({ ok: true, token: TOKEN });
    expect(parseBridgePort(undefined)).toEqual({ ok: true, port: 18923 });
    expect(parseBridgePort("19000")).toEqual({ ok: true, port: 19000 });
    expect(parseBridgePort("not-a-port").ok).toBe(false);
    expect(parseBridgePort("70000").ok).toBe(false);
    expect(parseBridgePort("0").ok).toBe(false);
  });

  test("launcher generates CSPRNG tokens and validates supplied env tokens", () => {
    const generated = resolveSessionToken(undefined);
    expect(generated.ok).toBe(true);
    if (generated.ok) {
      expect(generated.reused).toBe(false);
      expect(generated.token).toMatch(/^[0-9a-f]{64}$/);
    }
    expect(resolveSessionToken(TOKEN)).toEqual({ ok: true, token: TOKEN, reused: true });
    expect(resolveSessionToken("").ok).toBe(false);
    expect(resolveSessionToken("too-short").ok).toBe(false);
  });

  test("health body requires ok===true and backend mpv|ffplay", () => {
    expect(isHealthyBridgeBody({ ok: true, backend: "mpv", bridgeEpochId: "e", committedQueueRev: 0 })).toBe(true);
    expect(isHealthyBridgeBody({ ok: true, backend: "ffplay", bridgeEpochId: "e", committedQueueRev: 0 })).toBe(true);
    expect(isHealthyBridgeBody({ ok: true, backend: "none", bridgeEpochId: "e", committedQueueRev: 0 })).toBe(false);
    expect(isHealthyBridgeBody({ ok: false, backend: "mpv" })).toBe(false);
    expect(isHealthyBridgeBody("ok")).toBe(false);
  });
});

describe("bridge request gate (bearer auth + origin)", () => {
  const base = {
    method: "GET",
    pathname: "/status",
    origin: null,
    authorization: `Bearer ${TOKEN}`,
    host: "127.0.0.1:18923",
  };

  test("missing/bad bearer => 401 with WWW-Authenticate on protected routes and unknown paths", () => {
    for (const authorization of [null, "", "Bearer wrong-token", `Basic ${TOKEN}`, TOKEN, `Bearer ${TOKEN} extra`]) {
      const decision = evaluateRequestGate({ ...base, authorization }, TOKEN);
      expect(decision.ok).toBe(false);
      if (!decision.ok) {
        expect(decision.status).toBe(401);
        expect(decision.wwwAuthenticate).toBe("Bearer");
      }
    }
    const unknown = evaluateRequestGate({ ...base, pathname: "/admin", authorization: null }, TOKEN);
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) expect(unknown.status).toBe(401);
  });

  test("GET /health is public, but Origin null/cross-origin/malformed => 403 on every route", () => {
    const health = evaluateRequestGate({ ...base, pathname: "/health", authorization: null }, TOKEN);
    expect(health).toEqual({ ok: true, allowedOrigin: null, publicRoute: true });

    for (const origin of ["null", "https://evil.example", "http://localhost.evil.example", "http://127.0.0.1.evil.example", "not a url", "file:///tmp", "http://user:pass@localhost:3000", ""]) {
      for (const pathname of ["/health", "/status", "/play"]) {
        const decision = evaluateRequestGate({ ...base, pathname, origin }, TOKEN);
        expect(decision.ok).toBe(false);
        if (!decision.ok) expect(decision.status).toBe(403);
      }
    }
    expect(resolveAllowedOrigin("http://localhost:3000\\@evil.example")).toBeNull();
    const nullOriginWithValidToken = evaluateRequestGate({ ...base, origin: "null" }, TOKEN);
    expect(nullOriginWithValidToken.ok).toBe(false);
    if (!nullOriginWithValidToken.ok) expect(nullOriginWithValidToken.status).toBe(403);
  });

  test("allows loopback http/https origins on any port and OPTIONS preflight", () => {
    for (const origin of ["http://localhost:3000", "http://127.0.0.1:5173", "http://[::1]:8080", "https://localhost:8443"]) {
      expect(resolveAllowedOrigin(origin)).not.toBeNull();
      const decision = evaluateRequestGate({ ...base, origin }, TOKEN);
      expect(decision.ok).toBe(true);
      if (decision.ok) expect(decision.allowedOrigin).toBe(new URL(origin).origin);
    }
    expect(resolveAllowedOrigin("null")).toBeNull();
    expect(resolveAllowedOrigin("http://localhost:3000/path")).toBeNull();

    const preflight = evaluateRequestGate({ ...base, method: "OPTIONS", origin: "http://localhost:3000", authorization: null }, TOKEN);
    expect(preflight.ok).toBe(true);
    const badPreflight = evaluateRequestGate({ ...base, method: "OPTIONS", origin: "null", authorization: null }, TOKEN);
    expect(badPreflight.ok).toBe(false);
    if (!badPreflight.ok) expect(badPreflight.status).toBe(403);
  });

  test("rejects non-loopback Host headers", () => {
    expect(isAllowedHostHeader("127.0.0.1:18923", 18923)).toBe(true);
    expect(isAllowedHostHeader("localhost:18923", 18923)).toBe(true);
    expect(isAllowedHostHeader("[::1]:18923", 18923)).toBe(true);
    expect(isAllowedHostHeader("evil.example:18923", 18923)).toBe(false);
    expect(isAllowedHostHeader("127.0.0.1:18924", 18923)).toBe(false);
    const decision = evaluateRequestGate({ ...base, host: "evil.example:18923", origin: null }, TOKEN);
    expect(decision.ok).toBe(false);
    if (!decision.ok) expect(decision.status).toBe(403);
  });
});

describe("strict stream URL allowlist", () => {
  test("allows only https youtube.com / googlevideo.com hosts", () => {
    for (const url of [
      "https://rr1.googlevideo.com/videoplayback?expire=1",
      "https://googlevideo.com/videoplayback",
      "https://music.youtube.com/watch?v=1",
      "https://www.youtube.com/watch?v=1",
      "https://youtube.com/",
    ]) {
      expect(validateStreamUrl(url).ok).toBe(true);
    }
    expect(isAllowedStreamHostname("music.youtube.com")).toBe(true);
  });

  test("rejects http, credentials, ports, IP literals, unknown domains, trailing dot, tricks", () => {
    for (const url of [
      "http://rr1.googlevideo.com/videoplayback",
      "https://evil.example/videoplayback",
      "https://youtube.com.evil.example/x",
      "https://evilyoutube.com/x",
      "https://youtube.com./x",
      "https://rr1.googlevideo.com./x",
      "https://127.0.0.1/x",
      "https://[::1]/x",
      "https://8.8.8.8/x",
      "https://user:pass@rr1.googlevideo.com/x",
      "https://rr1.googlevideo.com:8443/x",
      "https://rr1.googlevideo.com\\@evil.example/x",
      "https://rr1.googlevideo.com/x\r\nX-Injected: 1",
      "file:///etc/passwd",
      "javascript:alert(1)",
      "",
      null,
      42,
    ]) {
      expect(validateStreamUrl(url).ok).toBe(false);
    }
  });
});

describe("redactAuthError parity + bridge log redaction", () => {
  test("hides bearer, cookies, SAPISID, PO token, JSON secrets, path tokens, and signed URLs", () => {
    const raw = [
      "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig",
      "Cookie: SID=abc123; SAPISID=zzz999",
      "__Secure-3PSIDRTS=rts-secret",
      "__Host-3PLSID=lsid-secret",
      "SAPISIDHASH 1700000000_abcdef0123456789",
      "x-goog-pageid: page-secret-123",
      '{"cookie":"SID=jsonsecret"}',
      '{"po_token":"po-json-secret","__Secure-3PSID":"secure-json-secret","api_key":"key-json-secret"}',
      '{\\"cookie\\":\\"SID=escapedsecret\\"}',
      "https://rr1.googlevideo.com/videoplayback?sig=querysig&pot=po123",
      "https://youtube.com/path/AbCdEfGhIjKlMnOpQrStUvWxYz123456",
      "/token/pathsecret123/end",
      "token=plainvalue&api_key=plainkey",
      "leaked MixedCaseSecretValue and mixedcasesecretvalue",
    ].join(" | ");

    const out = redactAuthError(raw, ["MixedCaseSecretValue"]);
    for (const secret of [
      "eyJhbGciOiJIUzI1NiJ9",
      "abc123",
      "zzz999",
      "rts-secret",
      "lsid-secret",
      "abcdef0123456789",
      "page-secret-123",
      "jsonsecret",
      "po-json-secret",
      "secure-json-secret",
      "key-json-secret",
      "escapedsecret",
      "querysig",
      "po123",
      "AbCdEfGhIjKlMnOpQrStUvWxYz123456",
      "pathsecret123",
      "plainvalue",
      "plainkey",
      "MixedCaseSecretValue",
      "mixedcasesecretvalue",
    ]) {
      expect(out).not.toContain(secret);
    }
    expect(out).toContain("Authorization:");
    expect(out).toContain("Cookie:");

    expect(redactAuthError(undefined as unknown as string)).toBe("");
    expect(redactAuthError(null as unknown as string)).toBe("");
    expect(redactAuthError(123 as unknown as string)).toBe("123");
    expect(redactAuthError("plain human text", null as unknown as readonly string[])).toBe("plain human text");
  });

  test("bridge redactErrorText / redactUrl never leak bearer tokens or signed URLs", () => {
    const out = redactErrorText(
      `fetch failed Authorization: Bearer bridge-secret-token-123 https://rr1.googlevideo.com/videoplayback?sig=topsecret`,
    );
    expect(out).not.toContain("bridge-secret-token-123");
    expect(out).not.toContain("topsecret");
    expect(redactUrl("https://rr1.googlevideo.com/videoplayback?sig=topsecret")).toBe(
      "https://rr1.googlevideo.com/[redacted]",
    );
  });
});

describe("stream proxy + resolver edge handling", () => {
  test("local stream proxy returns JSON 404 for bad token and 416 for unsatisfiable Range", async () => {
    const previous = state.stream;
    const previousError = state.lastError;
    try {
      state.stream = {
        url: "https://rr1.googlevideo.com/videoplayback",
        token: "streamtok",
        totalSize: 1000,
        contentType: "audio/mp4",
        supportsRange: true,
        userAgent: "ua",
        anonymousOnly: false,
      };
      const notFound = handleLocalStreamRequest(
        new Request("http://127.0.0.1:18923/_stream/nope"),
        "wrong-token",
        () => {},
      );
      expect(notFound.status).toBe(404);
      expect(notFound.headers.get("content-type")).toContain("application/json");

      const badRange = handleLocalStreamRequest(
        new Request("http://127.0.0.1:18923/_stream/streamtok", { headers: { Range: "bytes=5000-6000" } }),
        "streamtok",
        () => {},
      );
      expect(badRange.status).toBe(416);
      expect(badRange.headers.get("content-range")).toBe("bytes */1000");

      const aborter = new AbortController();
      aborter.abort();
      const aborted = handleLocalStreamRequest(
        new Request("http://127.0.0.1:18923/_stream/streamtok", { signal: aborter.signal }),
        "streamtok",
        () => {},
      );
      expect(aborted.status).toBe(499);
    } finally {
      state.stream = previous;
      state.lastError = previousError;
    }
  });

  test("probeStream rejects non-allowlisted URLs before fetch and rejects redirects", async () => {
    const originalFetch = globalThis.fetch;
    let fetchCalls = 0;
    try {
      globalThis.fetch = (async () => {
        fetchCalls += 1;
        throw new Error("network should not be called");
      }) as unknown as typeof fetch;
      const rejected = await probeStream("http://rr1.googlevideo.com/videoplayback", "ua");
      expect(rejected.ok).toBe(false);
      if (!rejected.ok) expect(rejected.code).toBe("invalid_url");
      expect(fetchCalls).toBe(0);

      let seenRedirect: RequestRedirect | undefined;
      globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls += 1;
        seenRedirect = init?.redirect;
        return new Response(null, { status: 302, headers: { Location: "https://evil.example/" } });
      }) as typeof fetch;
      const redirect = await probeStream("https://rr1.googlevideo.com/videoplayback", "ua");
      expect(seenRedirect).toBe("manual");
      expect(redirect.ok).toBe(false);
      if (!redirect.ok) expect(redirect.code).toBe("redirect_rejected");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("probeStream maps upstream 416/401/403/429/5xx/empty failures clearly", async () => {
    const originalFetch = globalThis.fetch;
    const cases: Array<[Response, string, number | undefined]> = [
      [new Response(null, { status: 416 }), "range_not_satisfiable", 416],
      [new Response(null, { status: 401 }), "auth_required", 401],
      [new Response(null, { status: 403 }), "auth_required", 403],
      [new Response(null, { status: 429 }), "rate_limited", 429],
      [new Response(null, { status: 503 }), "upstream_unavailable", 503],
      [new Response(null, { status: 200, headers: { "content-length": "0" } }), "empty_response", 200],
    ];
    try {
      for (const [response, code, upstreamStatus] of cases) {
        globalThis.fetch = (async () => response.clone()) as typeof fetch;
        const result = await probeStream("https://rr1.googlevideo.com/videoplayback", "ua");
        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.code).toBe(code);
          expect(result.upstreamStatus).toBe(upstreamStatus);
        }
      }
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("proxyInnertubeRequest rejects redirects, empty/non-JSON bodies, and redacts thrown fetch errors", async () => {
    const originalFetch = globalThis.fetch;
    try {
      globalThis.fetch = (async () => new Response(null, { status: 302, headers: { Location: "https://evil.example/" } })) as typeof fetch;
      expect(await proxyInnertubeRequest("browse", {}, true)).toEqual({
        status: 502,
        body: { ok: false, error: "upstream redirect rejected", code: "upstream_redirect" },
      });

      globalThis.fetch = (async () => new Response("", { status: 200 })) as typeof fetch;
      expect(await proxyInnertubeRequest("browse", {}, true)).toEqual({
        status: 502,
        body: { ok: false, error: "upstream returned empty response", code: "upstream_empty" },
      });

      globalThis.fetch = (async () => new Response("<html>not json</html>", { status: 200 })) as typeof fetch;
      expect(await proxyInnertubeRequest("browse", {}, true)).toEqual({
        status: 502,
        body: { ok: false, error: "upstream returned non-json response", code: "upstream_invalid_json" },
      });

      globalThis.fetch = (async () => new Response("{}", { status: 200 })) as typeof fetch;
      expect(await proxyInnertubeRequest("browse", {}, true)).toEqual({
        status: 200,
        body: { ok: true, status: 200, data: {} },
      });

      globalThis.fetch = (async () => { throw new Error("network down Authorization: Bearer supersecret"); }) as typeof fetch;
      const failed = await proxyInnertubeRequest("browse", {}, true);
      expect(failed.status).toBe(502);
      expect(failed.body.code).toBe("upstream_error");
      expect(String(failed.body.error)).not.toContain("supersecret");
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  test("innertube endpoint allowlist and YouTube HTTPS URL guard stay fail-closed", () => {
    expect(ALLOWED_INNERTUBE_ENDPOINTS.size).toBeGreaterThan(0);
    for (const endpoint of ALLOWED_INNERTUBE_ENDPOINTS) {
      expect(endpoint).not.toContain("..");
      expect(endpoint).not.toContain("?");
      expect(endpoint).not.toContain("://");
    }
    expect(isYouTubeHttpsUrl("https://music.youtube.com/youtubei/v1/browse")).toBe(true);
    expect(isYouTubeHttpsUrl("http://music.youtube.com/youtubei/v1/browse")).toBe(false);
    expect(isYouTubeHttpsUrl("https://evil.example/youtubei/v1/browse")).toBe(false);
    expect(isYouTubeHttpsUrl("https://user:pass@music.youtube.com/")).toBe(false);
  });

  test("allows capability-tokenized GET/HEAD /_stream/<32-hex> for mpv/ffplay while guarding everything else", () => {
    const validStreamPath = "/_stream/0123456789abcdef0123456789abcdef";
    expect(
      evaluateRequestGate(
        { method: "GET", pathname: validStreamPath, origin: null, authorization: null, host: "127.0.0.1:18923" },
        TOKEN,
        18923,
      ).ok,
    ).toBe(true);
    expect(
      evaluateRequestGate(
        { method: "HEAD", pathname: validStreamPath, origin: null, authorization: null, host: "127.0.0.1:18923" },
        TOKEN,
        18923,
      ).ok,
    ).toBe(true);

    // Invalid token format or non-GET/HEAD method still requires Bearer auth
    for (const bad of [
      { method: "GET", pathname: "/_stream/streamtok" },
      { method: "GET", pathname: "/_stream/" },
      { method: "POST", pathname: validStreamPath },
    ]) {
      const decision = evaluateRequestGate(
        { ...bad, origin: null, authorization: null, host: "127.0.0.1:18923" },
        TOKEN,
        18923,
      );
      expect(decision.ok).toBe(false);
      if (!decision.ok) expect(decision.status).toBe(401);
    }

    // Cross-origin Origin or non-loopback Host is still rejected with 403
    const crossOrigin = evaluateRequestGate(
      { method: "GET", pathname: validStreamPath, origin: "https://evil.example", authorization: null, host: "127.0.0.1:18923" },
      TOKEN,
      18923,
    );
    expect(crossOrigin.ok).toBe(false);
    if (!crossOrigin.ok) expect(crossOrigin.status).toBe(403);
  });
});

describe("Wave 1–15 SSRF, header redaction, and endpoint guards", () => {
  test("isPrivateOrLoopbackIp and isBlockedSsrfHost block loopback, RFC1918, metadata, obfuscated IPs, and non-YT hosts", () => {
    for (const host of [
      "localhost",
      "sub.localhost",
      "printer.local",
      "service.internal",
      "127.0.0.1",
      "10.0.0.1",
      "169.254.169.254",
      "172.16.0.5",
      "192.168.1.10",
      "100.64.0.1",
      "0.0.0.0",
      "2130706433",
      "0x7f000001",
      "::1",
      "[::1]",
      "fe80::1",
      "fc00::1",
      "::ffff:127.0.0.1",
      "",
    ]) {
      expect(isPrivateOrLoopbackIp(host)).toBe(true);
      expect(isBlockedSsrfHost(host)).toBe(true);
    }

    expect(isPrivateOrLoopbackIp("rr1.googlevideo.com")).toBe(false);
    expect(isBlockedSsrfHost("rr1.googlevideo.com")).toBe(false);
    expect(isBlockedSsrfHost("music.youtube.com")).toBe(false);
    expect(isBlockedSsrfHost("evil.example")).toBe(true);
  });

  test("validateInnertubeEndpoint rejects traversal, queries, encodings, and control chars", () => {
    expect(validateInnertubeEndpoint("browse")).toEqual({ ok: true, endpoint: "browse" });
    expect(validateInnertubeEndpoint("music/get_search_suggestions")).toEqual({
      ok: true,
      endpoint: "music/get_search_suggestions",
    });

    for (const bad of [
      "",
      "../secret",
      "browse?key=1",
      "browse#frag",
      "browse%2fadmin",
      "browse\\admin",
      "browse\n",
      "Browse",
      "/browse",
      "a".repeat(129),
      null,
    ]) {
      expect(validateInnertubeEndpoint(bad).ok).toBe(false);
    }
  });

  test("redactSensitiveHeaders redacts auth/cookie/google identity headers for Record and Headers", () => {
    const outObj = redactSensitiveHeaders({
      Authorization: "Bearer top-secret",
      Cookie: "SID=abc",
      "Set-Cookie": "SAPISID=xyz",
      "Proxy-Authorization": "Basic aaa",
      "X-Goog-PageId": "123",
      "X-Goog-Visitor-Id": "vid",
      "X-Goog-AuthUser": "0",
      "X-YouTube-Identity-Token": "idtok",
      "Content-Type": "application/json",
    });
    for (const k of [
      "Authorization",
      "Cookie",
      "Set-Cookie",
      "Proxy-Authorization",
      "X-Goog-PageId",
      "X-Goog-Visitor-Id",
      "X-Goog-AuthUser",
      "X-YouTube-Identity-Token",
    ]) {
      expect(outObj[k]).toBe("[redacted]");
    }
    expect(outObj["Content-Type"]).toBe("application/json");

    const outHdrs = redactSensitiveHeaders(new Headers({ authorization: "Bearer hidden", accept: "audio/*" }));
    expect(outHdrs.authorization).toBe("[redacted]");
    expect(outHdrs.accept).toBe("audio/*");
  });

  test("buildCorsHeaders, extractBearerToken, and timingSafeEqualString stay fail-closed", () => {
    const noOrigin = buildCorsHeaders(null);
    expect(noOrigin["Access-Control-Allow-Origin"]).toBeUndefined();
    expect(noOrigin["Cache-Control"]).toBe("no-store");
    expect(noOrigin.Vary).toBe("Origin");

    const withOrigin = buildCorsHeaders("http://localhost:3000");
    expect(withOrigin["Access-Control-Allow-Origin"]).toBe("http://localhost:3000");

    expect(extractBearerToken(`Bearer ${TOKEN}`)).toBe(TOKEN);
    expect(extractBearerToken(`bearer\t${TOKEN}`)).toBe(TOKEN);
    expect(extractBearerToken(`Bearer ${TOKEN}\nX: 1`)).toBeNull();
    expect(extractBearerToken(`Basic ${TOKEN}`)).toBeNull();

    expect(timingSafeEqualString(TOKEN, TOKEN)).toBe(true);
    expect(timingSafeEqualString(TOKEN, TOKEN.slice(0, -1) + "0")).toBe(false);
    expect(timingSafeEqualString("", "")).toBe(false);
  });
});

describe("Wave 1–15 local library, offline download, and OS media session guards", () => {
  test("local folder scanner blocks prefix collisions, path traversal, NUL bytes, and dotfiles", () => {
    expect(isPathInsideRoot("/music/album/track.flac", "/music")).toBe(true);
    expect(isPathInsideRoot("/music", "/music")).toBe(true);
    expect(isPathInsideRoot("/music-evil/track.flac", "/music")).toBe(false);
    expect(isPathInsideRoot("/music/../etc/passwd", "/music")).toBe(false);
    expect(isPathInsideRoot("/music/a\0b.flac", "/music")).toBe(false);

    expect(isSupportedAudioExt("/music/Artist - Song.flac")).toBe(true);
    expect(isSupportedAudioExt("/music/song.MP3")).toBe(true);
    expect(isSupportedAudioExt("/music/.hidden.mp3")).toBe(false);
    expect(isSupportedAudioExt("/music/../escape.mp3")).toBe(false);
    expect(isSupportedAudioExt("/music/a\0.mp3")).toBe(false);
    expect(isSupportedAudioExt("/music/.flac")).toBe(false);

    const id1 = computeOpaqueId("/music/a.flac");
    const id2 = computeOpaqueId("/music/a.flac");
    expect(id1).toBe(id2);
    expect(id1).toMatch(/^[0-9a-f]{24}$/);
  });

  test("isValidOfflineVideoId allows only strict 11-char YouTube IDs", () => {
    expect(isValidOfflineVideoId("dQw4w9WgXcQ")).toBe(true);
    expect(isValidOfflineVideoId("abc-_012345")).toBe(true);
    for (const bad of ["../passwd", "dQw4w9WgXc", "dQw4w9WgXcQ1", "dQw4w9?x=11", "a/b/c/d/e/f", "", null, 123]) {
      expect(isValidOfflineVideoId(bad)).toBe(false);
    }
  });

  test("media_keys and os_media_session sanitize metadata and block unsafe artwork URLs", () => {
    const cleanText = sanitizeMediaText("Song\u0007\nTitle Authorization: Bearer mysecret SAPISID=cookieval");
    expect(cleanText).not.toContain("mysecret");
    expect(cleanText).not.toContain("cookieval");
    expect(cleanText).not.toMatch(/[\x00-\x1f]/);

    expect(sanitizeArtworkUrl("http://i.ytimg.com/vi/abc/hq.jpg")).toBeNull();
    expect(sanitizeArtworkUrl("https://user:pass@i.ytimg.com/vi/abc/hq.jpg")).toBeNull();
    expect(sanitizeArtworkUrl("https://i.ytimg.com:8443/vi/abc/hq.jpg")).toBeNull();
    expect(sanitizeArtworkUrl("https://127.0.0.1/art.jpg")).toBeNull();
    expect(sanitizeArtworkUrl("https://169.254.169.254/latest/meta-data")).toBeNull();
    expect(sanitizeArtworkUrl("https://i.ytimg.com\\@evil.example/a.jpg")).toBeNull();

    const safeArt = sanitizeArtworkUrl("https://i.ytimg.com/vi/abc/hq.jpg?sqp=keep&sig=dropme");
    expect(safeArt).toContain("https://i.ytimg.com/vi/abc/hq.jpg");
    expect(safeArt).not.toContain("dropme");

    const osMeta = sanitizeOsMediaMetadata({
      trackId: "dQw4w9WgXcQ",
      title: "Track\u0000 Title Bearer ossecret",
      artist: "Artist",
      album: "Album",
      artworkUrl: "https://127.0.0.1/local.png",
      durationMs: -50,
      canGoNext: "yes",
    });
    expect(osMeta.title).not.toContain("ossecret");
    expect(osMeta.artworkUrl).toBeNull();
    expect(osMeta.durationMs).toBe(0);
    expect(osMeta.canGoNext).toBe(false);
  });
});
