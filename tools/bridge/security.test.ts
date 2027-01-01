import { describe, expect, test } from "bun:test";

import {
  buildCorsHeaders,
  DEFAULT_BRIDGE_PORT,
  evaluateRequestGate,
  extractBearerToken,
  isAllowedHostHeader,
  isAllowedStreamHostname,
  isBlockedSsrfHost,
  isHealthyBridgeBody,
  isPrivateOrLoopbackIp,
  MIN_BRIDGE_TOKEN_LEN,
  parseBridgePort,
  redactSensitiveHeaders,
  resolveAllowedOrigin,
  timingSafeEqualString,
  validateBridgeToken,
  validateInnertubeEndpoint,
  validateStreamUrl,
} from "./security";

describe("bridge security SSRF & endpoint guards", () => {
  test("blocks loopback, RFC1918, metadata, CGNAT, numeric/hex, and IPv6 private addresses", () => {
    for (const host of [
      "localhost",
      "sub.localhost",
      "printer.local",
      "metadata.internal",
      "127.0.0.1",
      "10.0.0.1",
      "172.16.5.4",
      "192.168.1.1",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "2130706433",
      "0x7f000001",
      "0177.0.0.1",
      "012.0.0.1",
      "0x7f.0.0.1",
      "0x7f.0x0.0x0.0x1",
      "127.1",
      "127.0.1",
      "10.1",
      "192.168.1",
      "169.254.1",
      "224.0.0.1",
      "255.255.255.255",
      "::1",
      "::",
      "fc00::1",
      "fe80::1",
      "fe80::1%en0",
      "ff02::1",
      "::ffff:127.0.0.1",
      "::ffff:7f00:1",
      "::ffff:a9fe:a9fe",
      "0:0:0:0:0:ffff:127.0.0.1",
      "0:0:0:0:0:ffff:7f00:1",
      "::127.0.0.1",
      "::7f00:1",
      "64:ff9b::127.0.0.1",
      "64:ff9b::7f00:1",
      "localhost..",
      "127.0.0.1\\evil",
      "127.0.0.1\x00.example.com",
    ]) {
      expect(isPrivateOrLoopbackIp(host)).toBe(true);
      expect(isBlockedSsrfHost(host)).toBe(true);
    }

    expect(isPrivateOrLoopbackIp("8.8.8.8")).toBe(false);
    expect(isPrivateOrLoopbackIp("::ffff:8.8.8.8")).toBe(false);
    expect(isPrivateOrLoopbackIp("::ffff:0808:0808")).toBe(false);
    expect(isPrivateOrLoopbackIp("2606:4700:4700::1111")).toBe(false);
    expect(isPrivateOrLoopbackIp("music.youtube.com")).toBe(false);
    expect(isBlockedSsrfHost("music.youtube.com")).toBe(false);
    expect(isBlockedSsrfHost("rr1.googlevideo.com")).toBe(false);
    expect(isBlockedSsrfHost("evil.example")).toBe(true);
  });

  test("validates InnerTube endpoint paths strictly", () => {
    expect(validateInnertubeEndpoint("browse")).toEqual({ ok: true, endpoint: "browse" });
    expect(validateInnertubeEndpoint("like/like")).toEqual({ ok: true, endpoint: "like/like" });
    expect(validateInnertubeEndpoint("music/get_search_suggestions").ok).toBe(true);

    for (const bad of ["", "../secret", "browse?foo=1", "browse#frag", "browse%2fadmin", "Browse", "browse\\x"]) {
      expect(validateInnertubeEndpoint(bad).ok).toBe(false);
    }
  });

  test("redacts sensitive authentication and cookie headers", () => {
    const redacted = redactSensitiveHeaders({
      Authorization: "Bearer super-secret",
      Cookie: "SID=abc; SAPISID=xyz",
      "X-Goog-PageId": "brand-123",
      "X-Goog-AuthUser": "1",
      "Content-Type": "application/json",
    });
    expect(redacted["Authorization"]).toBe("[redacted]");
    expect(redacted["Cookie"]).toBe("[redacted]");
    expect(redacted["X-Goog-PageId"]).toBe("[redacted]");
    expect(redacted["X-Goog-AuthUser"]).toBe("[redacted]");
    expect(redacted["Content-Type"]).toBe("application/json");
  });
});

describe("bridge token, port, and bearer header fuzz", () => {
  const validToken = "t".repeat(MIN_BRIDGE_TOKEN_LEN);

  test("validateBridgeToken rejects malformed, whitespace, and short values", () => {
    expect(validateBridgeToken(validToken)).toEqual({ ok: true, token: validToken });
    expect(validateBridgeToken(validToken + "extra").ok).toBe(true);

    for (const bad of [
      undefined,
      null,
      123,
      {},
      [],
      "",
      "short-token",
      validToken.slice(0, MIN_BRIDGE_TOKEN_LEN - 1),
      validToken + " ",
      " " + validToken,
      "a".repeat(MIN_BRIDGE_TOKEN_LEN - 1) + " b",
      validToken + "\r\nX-Injected: 1",
      validToken + "\x00",
      validToken + "\t" + validToken,
    ]) {
      expect(validateBridgeToken(bad).ok).toBe(false);
    }
  });

  test("parseBridgePort accepts only integer 1-65535 and defaults blank", () => {
    expect(parseBridgePort(undefined)).toEqual({ ok: true, port: DEFAULT_BRIDGE_PORT });
    expect(parseBridgePort(null)).toEqual({ ok: true, port: DEFAULT_BRIDGE_PORT });
    expect(parseBridgePort("")).toEqual({ ok: true, port: DEFAULT_BRIDGE_PORT });
    expect(parseBridgePort("   ")).toEqual({ ok: true, port: DEFAULT_BRIDGE_PORT });
    expect(parseBridgePort({})).toEqual({ ok: true, port: DEFAULT_BRIDGE_PORT });
    expect(parseBridgePort("8080")).toEqual({ ok: true, port: 8080 });
    expect(parseBridgePort(443)).toEqual({ ok: true, port: 443 });
    expect(parseBridgePort(" 18923 ")).toEqual({ ok: true, port: 18923 });
    expect(parseBridgePort("1")).toEqual({ ok: true, port: 1 });
    expect(parseBridgePort("65535")).toEqual({ ok: true, port: 65535 });

    for (const bad of ["0", "65536", "-1", "1.5", "abc", "80; DROP", "0x50", "1e3", "12 34"]) {
      expect(parseBridgePort(bad).ok).toBe(false);
    }
  });

  test("extractBearerToken parses only a single Bearer credential", () => {
    expect(extractBearerToken("Bearer abc.def-123")).toBe("abc.def-123");
    expect(extractBearerToken("bearer abc")).toBe("abc");
    expect(extractBearerToken("  Bearer\tabc  ")).toBe("abc");
    expect(extractBearerToken("Bearer abc,def")).toBe("abc,def");

    for (const bad of [
      null,
      undefined,
      "",
      "Bearer",
      "Bearer ",
      "Bearer   ",
      "Basic abc",
      "Bearer a b",
      "Bearer a\r\nX: y",
      "Token abc",
      "Bearer\tabc def",
      "Bearer\u00a0abc",
      "Bearer " + "a".repeat(4097),
    ]) {
      expect(extractBearerToken(bad as string | null | undefined)).toBeNull();
    }
  });

  test("timingSafeEqualString never matches empty or different values", () => {
    expect(timingSafeEqualString("secret", "secret")).toBe(true);
    expect(timingSafeEqualString("secret", "secret2")).toBe(false);
    expect(timingSafeEqualString("secret", "")).toBe(false);
    expect(timingSafeEqualString("", "secret")).toBe(false);
    expect(timingSafeEqualString("", "")).toBe(false);
  });
});

describe("strict loopback origin & host gating", () => {
  test("resolveAllowedOrigin accepts only canonical loopback http(s) origins", () => {
    expect(resolveAllowedOrigin("http://127.0.0.1:5173")).toBe("http://127.0.0.1:5173");
    expect(resolveAllowedOrigin("https://localhost:3000")).toBe("https://localhost:3000");
    expect(resolveAllowedOrigin("http://localhost")).toBe("http://localhost");
    expect(resolveAllowedOrigin("http://[::1]:8080")).toBe("http://[::1]:8080");
    expect(resolveAllowedOrigin("http://[::1]")).toBe("http://[::1]");
    // Numeric IPv4 forms canonicalize to loopback; raw input is never echoed.
    expect(resolveAllowedOrigin("http://2130706433")).toBe("http://127.0.0.1");
    expect(resolveAllowedOrigin("http://0x7f000001")).toBe("http://127.0.0.1");

    for (const bad of [
      null,
      undefined,
      "",
      "  ",
      "null",
      "NULL",
      " http://127.0.0.1",
      "http://127.0.0.1 ",
      "http://127.0.0.1\r\nX: 1",
      "http://127.0.0.1\x00",
      "https://music.youtube.com",
      "https://evil.example",
      "http://127.0.0.1.evil.com",
      "http://localhost.evil.com",
      "http://evil-localhost",
      "http://127.0.0.2",
      "http://0.0.0.0",
      "http://10.0.0.1",
      "http://169.254.169.254",
      "http://[::ffff:127.0.0.1]",
      "http://[::]",
      "http://user:pass@127.0.0.1",
      "http://user@localhost",
      "http://127.0.0.1/path",
      "http://127.0.0.1:5173/",
      "http://127.0.0.1?",
      "http://127.0.0.1#",
      "http://127.0.0.1?x=1",
      "http://127.0.0.1#frag",
      "http://127.0.0.1\\@evil.com",
      "ftp://localhost",
      "file:///etc/passwd",
      "javascript:alert(1)",
      "data:text/html,hi",
      "http://127.0.0.1/" + "a".repeat(260),
    ]) {
      expect(resolveAllowedOrigin(bad as string | null | undefined)).toBeNull();
    }
  });

  test("isAllowedHostHeader only permits loopback hosts on the configured port", () => {
    const port = DEFAULT_BRIDGE_PORT;
    for (const ok of [
      `127.0.0.1:${port}`,
      `localhost:${port}`,
      `[::1]:${port}`,
      "127.0.0.1",
      "localhost",
      "[::1]",
      "LOCALHOST:18923",
      ` 127.0.0.1:${port} `,
    ]) {
      expect(isAllowedHostHeader(ok, port)).toBe(true);
    }

    for (const bad of [
      null,
      undefined,
      "",
      "   ",
      `127.0.0.1:${port + 1}`,
      "127.0.0.1:9999",
      "127.0.0.1:",
      ":18923",
      `127.0.0.1:${port}:80`,
      `127.0.0.1:${port}.evil.com`,
      `localhost.evil.com:${port}`,
      `127.0.0.1.nip.io:${port}`,
      `0.0.0.0:${port}`,
      `[::ffff:127.0.0.1]:${port}`,
      `::1:${port}`,
      `127.0.0.1:${port}\r\nX: y`,
      `127.0.0.1:${port}, evil.com`,
      "evil.example:18923",
      "localhost.evil.com",
    ]) {
      expect(isAllowedHostHeader(bad as string | null | undefined, port)).toBe(false);
    }

    expect(isAllowedHostHeader("127.0.0.1:0", 0)).toBe(false);
    expect(isAllowedHostHeader("127.0.0.1:70000", 70000)).toBe(false);
    expect(isAllowedHostHeader("127.0.0.1", Number.NaN)).toBe(false);
  });

  test("evaluateRequestGate enforces strict origin/host before auth or public routes", () => {
    const token = "k".repeat(32);
    const port = DEFAULT_BRIDGE_PORT;
    const base = {
      method: "GET",
      pathname: "/health",
      origin: null as string | null,
      authorization: null as string | null,
      host: `127.0.0.1:${port}`,
    };

    expect(evaluateRequestGate(base, token)).toEqual({
      ok: true,
      allowedOrigin: null,
      publicRoute: true,
    });
    expect(evaluateRequestGate({ ...base, origin: "http://127.0.0.1:5173" }, token)).toEqual({
      ok: true,
      allowedOrigin: "http://127.0.0.1:5173",
      publicRoute: true,
    });

    for (const badHost of [
      "evil.example",
      `127.0.0.1:${port + 1}`,
      `127.0.0.1:${port}.evil.com`,
      "0.0.0.0",
      "",
    ]) {
      const decision = evaluateRequestGate(
        { ...base, host: badHost, authorization: `Bearer ${token}` },
        token,
      );
      expect(decision).toMatchObject({ ok: false, status: 403, error: "forbidden host" });
    }

    for (const badOrigin of [
      "null",
      "https://evil.example",
      "http://127.0.0.1.evil.com",
      "http://127.0.0.2",
      "http://127.0.0.1/path",
      "http://user@127.0.0.1",
      "http://127.0.0.1\r\nX: 1",
    ]) {
      const decision = evaluateRequestGate({ ...base, origin: badOrigin }, token);
      expect(decision).toMatchObject({ ok: false, status: 403, error: "forbidden origin" });
    }

    // Preflight validates Host and Origin before allowing OPTIONS.
    expect(evaluateRequestGate({ ...base, method: "OPTIONS" }, token)).toMatchObject({
      ok: true,
      publicRoute: true,
      allowedOrigin: null,
    });
    expect(
      evaluateRequestGate({ ...base, method: "OPTIONS", origin: "https://evil.example" }, token),
    ).toMatchObject({ ok: false, status: 403 });
    expect(evaluateRequestGate({ ...base, method: "OPTIONS", host: "evil.example" }, token)).toMatchObject({
      ok: false,
      status: 403,
    });

    // Public GET /health and capability stream proxy (GET/HEAD, 32 lowercase hex only).
    const stream = "/_stream/" + "a".repeat(32);
    expect(evaluateRequestGate({ ...base, pathname: stream }, token)).toMatchObject({
      ok: true,
      publicRoute: true,
    });
    expect(
      evaluateRequestGate({ ...base, method: "HEAD", pathname: stream }, token),
    ).toMatchObject({ ok: true, publicRoute: true });
    for (const method of ["POST", "PUT", "DELETE", "PATCH"]) {
      expect(evaluateRequestGate({ ...base, method, pathname: stream }, token)).toMatchObject({
        ok: false,
        status: 401,
      });
    }
    for (const badPath of [
      "/_stream/" + "a".repeat(31),
      "/_stream/" + "A".repeat(32),
      `/_stream/${"a".repeat(32)}/extra`,
      "/_stream/",
      "/_stream/" + "g".repeat(32),
    ]) {
      expect(evaluateRequestGate({ ...base, pathname: badPath }, token)).toMatchObject({
        ok: false,
        status: 401,
      });
    }

    // Everything else requires a valid Bearer token.
    for (const auth of [
      null,
      "",
      "Bearer",
      "Bearer ",
      `Bearer ${token}x`,
      `Bearer ${"x".repeat(32)}`,
      `Basic ${token}`,
      `Bearer ${token} extra`,
    ]) {
      const decision = evaluateRequestGate(
        { ...base, pathname: "/play", authorization: auth },
        token,
      );
      expect(decision).toMatchObject({
        ok: false,
        status: 401,
        error: "unauthorized",
        wwwAuthenticate: "Bearer",
      });
    }
    expect(
      evaluateRequestGate(
        { ...base, method: "POST", pathname: "/play", authorization: `Bearer ${token}` },
        token,
      ),
    ).toEqual({ ok: true, allowedOrigin: null, publicRoute: false });

    // Missing/empty server token can never authorize.
    expect(
      evaluateRequestGate({ ...base, pathname: "/play", authorization: "Bearer " }, ""),
    ).toMatchObject({ ok: false, status: 401 });
    expect(
      evaluateRequestGate({ ...base, pathname: "/play", authorization: `Bearer ${token}` }, ""),
    ).toMatchObject({ ok: false, status: 401 });
  });
});

describe("stream URL, CORS, health body & redaction fuzz", () => {
  test("stream host and URL validation rejects SSRF, malformed, and lookalike hosts", () => {
    for (const ok of [
      "youtube.com",
      "music.youtube.com",
      "rr1.googlevideo.com",
      "a.b.googlevideo.com",
    ]) {
      expect(isAllowedStreamHostname(ok)).toBe(true);
    }
    for (const bad of [
      "",
      " ",
      "evil.com",
      "youtube.com.evil.com",
      "evilyoutube.com",
      "youtube.com.",
      ".youtube.com",
      "youtube..com",
      "-youtube.com",
      "youtube-.com",
      "youtube.com:443",
      "127.0.0.1",
      "[::1]",
      "localhost",
      "you tube.com",
      "youtube.com\r\n",
      "youtube.com\x00X",
      "youtube.com/",
      `${"a".repeat(64)}.youtube.com`,
    ]) {
      expect(isAllowedStreamHostname(bad)).toBe(false);
    }

    expect(validateStreamUrl("https://rr1.googlevideo.com/videoplayback?id=1&itag=251")).toEqual({
      ok: true,
      url: "https://rr1.googlevideo.com/videoplayback?id=1&itag=251",
    });
    expect(validateStreamUrl("https://music.youtube.com/watch?v=abc").ok).toBe(true);

    for (const bad of [
      undefined,
      null,
      123,
      {},
      "",
      "   ",
      "http://rr1.googlevideo.com/videoplayback",
      "https://rr1.googlevideo.com:8443/videoplayback",
      "https://user:pass@rr1.googlevideo.com/videoplayback",
      "https://127.0.0.1/videoplayback",
      "https://169.254.169.254/latest/meta-data",
      "https://evil.example/videoplayback",
      "https://youtube.com.evil.com/videoplayback",
      "https://rr1.googlevideo.com/videoplayback?id=1\nX: y",
      "https://rr1.googlevideo.com/ video",
      "https://rr1.googlevideo.com\\@evil.com/",
      "javascript:alert(1)",
      "file:///etc/passwd",
      `https://rr1.googlevideo.com/${"a".repeat(8200)}`,
    ]) {
      expect(validateStreamUrl(bad).ok).toBe(false);
    }
  });

  test("buildCorsHeaders never reflects wildcard/untrusted origins and health fails closed", () => {
    const noOrigin = buildCorsHeaders(null);
    expect(noOrigin["Access-Control-Allow-Origin"]).toBeUndefined();
    expect(noOrigin.Vary).toBe("Origin");
    expect(noOrigin["Cache-Control"]).toBe("no-store");
    const withOrigin = buildCorsHeaders("http://127.0.0.1:5173");
    expect(withOrigin["Access-Control-Allow-Origin"]).toBe("http://127.0.0.1:5173");

    expect(
      isHealthyBridgeBody({ ok: true, backend: "mpv", bridgeEpochId: "e1", committedQueueRev: 0 }),
    ).toBe(true);
    expect(
      isHealthyBridgeBody({ ok: true, backend: "ffplay", bridgeEpochId: "e1", committedQueueRev: 12 }),
    ).toBe(true);
    for (const bad of [
      null,
      undefined,
      "ok",
      42,
      [],
      {},
      { ok: "true", backend: "mpv", bridgeEpochId: "e1", committedQueueRev: 0 },
      { ok: true, backend: "vlc", bridgeEpochId: "e1", committedQueueRev: 0 },
      { ok: true, backend: "mpv", bridgeEpochId: "", committedQueueRev: 0 },
      { ok: true, backend: "mpv", bridgeEpochId: "e1", committedQueueRev: Number.NaN },
      {
        ok: true,
        backend: "mpv",
        bridgeEpochId: "e1",
        committedQueueRev: Number.POSITIVE_INFINITY,
      },
      { ok: true, backend: "mpv", bridgeEpochId: "e1", committedQueueRev: "0" },
      { ok: true, backend: "mpv", bridgeEpochId: "e1" },
    ]) {
      expect(isHealthyBridgeBody(bad)).toBe(false);
    }
  });

  test("redactSensitiveHeaders handles mixed-case keys and Headers instances", () => {
    const redacted = redactSensitiveHeaders({
      aUtHoRiZaTiOn: "Bearer x",
      "set-cookie": "SID=abc",
      "PROXY-AUTHORIZATION": "Basic abc",
      "x-api-key": "api-secret",
      "X-Goog-Api-Key": "goog-secret",
      "X-Goog-Delegated-Session-Id": "deleg-secret",
      "X-Goog-Visitor-Id": "vid",
      "x-youtube-identity-token": "tok",
      Accept: "application/json",
    });
    expect(redacted.aUtHoRiZaTiOn).toBe("[redacted]");
    expect(redacted["set-cookie"]).toBe("[redacted]");
    expect(redacted["PROXY-AUTHORIZATION"]).toBe("[redacted]");
    expect(redacted["x-api-key"]).toBe("[redacted]");
    expect(redacted["X-Goog-Api-Key"]).toBe("[redacted]");
    expect(redacted["X-Goog-Delegated-Session-Id"]).toBe("[redacted]");
    expect(redacted["X-Goog-Visitor-Id"]).toBe("[redacted]");
    expect(redacted["x-youtube-identity-token"]).toBe("[redacted]");
    expect(redacted.Accept).toBe("application/json");

    const fromHeaders = redactSensitiveHeaders(
      new Headers({ Authorization: "Bearer y", Cookie: "SID=z", "X-Trace": "1" }),
    );
    expect(fromHeaders.authorization).toBe("[redacted]");
    expect(fromHeaders.cookie).toBe("[redacted]");
    expect(fromHeaders["x-trace"]).toBe("1");
  });
});
