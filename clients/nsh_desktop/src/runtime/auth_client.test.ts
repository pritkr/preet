import { afterEach, describe, expect, it } from "bun:test";
import type { MediaServiceClient } from "../model/v1_contracts";
import {
  clearPersonalizedCaches,
  fetchLikedSongsRaw,
  getActiveOnBehalfOfUser,
  getPersonalizedFeedCache,
  getPersonalizedFeedStatus,
  setActiveOnBehalfOfUser,
  setInnerTubeTransport,
} from "../ytmusic_live";
import {
  createAuthClient,
  parseAuthStatus,
  PERSONALIZATION_CACHE_MAX_ENTRIES,
  PERSONALIZATION_CACHE_TTL_MS,
  redactClientAuthError,
} from "./auth_client";

afterEach(() => {
  setInnerTubeTransport(null);
  setActiveOnBehalfOfUser(null);
  clearPersonalizedCaches();
});

interface RequestCall {
  path: string;
  method: string;
  body: unknown;
}

type Handler = (path: string, method: string, body: unknown) => unknown | Promise<unknown>;

function makeAuthClient(handler: Handler) {
  const calls: RequestCall[] = [];
  const request = async <T>(path: string, init?: RequestInit): Promise<T> => {
    const method = init?.method ?? "GET";
    let body: unknown = undefined;
    if (typeof init?.body === "string") {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }
    calls.push({ path, method, body });
    return (await handler(path, method, body)) as T;
  };
  const media = { request } as unknown as MediaServiceClient;
  return { client: createAuthClient(media), calls };
}

const wireStatus = {
  ok: true,
  mode: "authenticated",
  health: "ok",
  accountName: "Personal",
  handle: "@me",
  avatarUrl: "https://yt3.example/avatar.jpg",
  lastVerifiedMs: 123,
  channels: [
    { name: "Personal", handle: "@me", avatarUrl: "https://yt3.example/a.jpg", dataSyncId: "ds1", active: false },
    { name: "Brand", handle: "@brand", avatarUrl: "https://yt3.example/b.jpg", dataSyncId: "ds2", active: true },
  ],
  cookies: [{ name: "SAPISID", value: "secret-cookie" }],
  sapisid: "secret-sapisid",
};

describe("auth_client", () => {
  it("gets sanitized status with variadic channels and activeChannel", async () => {
    const { client, calls } = makeAuthClient(() => wireStatus);
    const status = await client.getStatus();
    expect(calls[0]).toMatchObject({ path: "/auth/status", method: "GET" });
    expect(status).toEqual({
      mode: "authenticated",
      health: "ok",
      avatarUrl: "https://yt3.example/avatar.jpg",
      activeChannel: { id: "ds2", name: "Brand", handle: "@brand", avatarUrl: "https://yt3.example/b.jpg" },
      channels: [
        { id: "ds1", name: "Personal", handle: "@me", avatarUrl: "https://yt3.example/a.jpg" },
        { id: "ds2", name: "Brand", handle: "@brand", avatarUrl: "https://yt3.example/b.jpg" },
      ],
    });
    const serialized = JSON.stringify(status);
    expect(serialized).not.toContain("secret");
    expect(serialized).not.toContain("SAPISID");
    expect(serialized).not.toContain("cookie");
  });

  it("falls back to anonymous/error on offline, malformed, or broken status", async () => {
    const offline = makeAuthClient(() => {
      throw new Error("offline");
    });
    expect(await offline.client.getStatus()).toEqual({ mode: "anonymous", health: "error", channels: [] });

    const malformed = makeAuthClient(() => ({ ok: false, error: "boom" }));
    expect(await malformed.client.getStatus()).toEqual({ mode: "anonymous", health: "error", channels: [] });

    const expired = makeAuthClient(() => ({ ok: true, mode: "anonymous", health: "expired", channels: [] }));
    expect(await expired.client.getStatus()).toEqual({ mode: "anonymous", health: "expired", channels: [] });

    const fallbackChannel = makeAuthClient(() => ({
      ok: true,
      mode: "authenticated",
      health: "ok",
      channels: [{ name: "Only", dataSyncId: "ds-only" }],
    }));
    const status = await fallbackChannel.client.getStatus();
    expect(status.activeChannel).toEqual({ id: "ds-only", name: "Only" });
    expect(status.channels).toEqual([{ id: "ds-only", name: "Only" }]);
  });

  it("imports raw cookie headers via /auth/import without echoing secrets in errors", async () => {
    const { client, calls } = makeAuthClient(() => ({ ...wireStatus, mode: "authenticated" }));
    await expect(client.importCookies("   ")).rejects.toThrow("Cookie payload is empty.");
    expect(calls).toHaveLength(0);

    const status = await client.importCookies("SAPISID=abc; HSID=def");
    expect(status.mode).toBe("authenticated");
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual({
      path: "/auth/import",
      method: "POST",
      body: { kind: "raw_cookie", payload: "SAPISID=abc; HSID=def" },
    });

    const badRequest = makeAuthClient(() => {
      const err = new Error("bad SAPISID=abc") as Error & { status?: number; code?: string };
      err.status = 400;
      err.code = "bad_request";
      throw err;
    });
    let err: Error | null = null;
    try {
      await badRequest.client.importCookies("SAPISID=abc");
    } catch (caught) {
      err = caught as Error;
    }
    expect(err?.message).toBe("Cookie payload is invalid.");
    expect(err?.message).not.toContain("SAPISID");

    const unauthorized = makeAuthClient(() => {
      const e = new Error("401") as Error & { status?: number; code?: string };
      e.status = 401;
      e.code = "auth";
      throw e;
    });
    await expect(unauthorized.client.importCookies("SAPISID=abc")).rejects.toThrow(
      "Sign-in failed or session expired."
    );
  });

  it("routes refresh, switchChannel, and signOut through the bridge", async () => {
    const { client, calls } = makeAuthClient((path) => {
      if (path === "/auth/status") return wireStatus;
      return wireStatus;
    });

    await client.refresh();
    await expect(client.switchChannel("  ")).rejects.toThrow("Channel identifier is required.");
    await client.switchChannel("ds2");
    await client.signOut();

    const posts = calls.filter((call) => call.method === "POST");
    expect(posts).toEqual([
      { path: "/auth/refresh", method: "POST", body: {} },
      { path: "/auth/switch-channel", method: "POST", body: { dataSyncId: "ds2" } },
      { path: "/auth/signout", method: "POST", body: {} },
    ]);
  });

  it("redacts URLs, cookies, SAPISID, bearer tokens, and secret key-values idempotently", () => {
    const raw = [
      "failed https://rr1.googlevideo.com/?sig=secret",
      "Cookie: SAPISID=abc; HSID=def",
      "Authorization: Bearer tok123",
      "SAPISIDHASH 1700000_abcdef",
      'poToken="pt-value" {"refresh_token":"rt"}',
    ].join("\n");
    const once = redactClientAuthError(raw);
    expect(once).not.toContain("https://");
    expect(once).not.toContain("abc");
    expect(once).not.toContain("tok123");
    expect(once).not.toContain("1700000_abcdef");
    expect(once).not.toContain("pt-value");
    expect(once).not.toContain("rt");
    expect(redactClientAuthError(once)).toBe(once);
    expect(redactClientAuthError(undefined as unknown as string)).toBe("");
  });
});


describe("auth_client extended methods & personalization", () => {
  it("imports cookies with explicit kind (netscape_file, json, browser_cookies)", async () => {
    const seenKinds: string[] = [];
    const { client } = makeAuthClient(async (path, _method, body) => {
      if (path === "/auth/import") {
        const rec = body as { kind: string };
        seenKinds.push(rec.kind);
        return { ok: true, mode: "authenticated", health: "ok", channels: [] };
      }
      return { ok: true, mode: "anonymous", health: "ok", channels: [] };
    });

    await client.importCookiesWithKind("netscape_file", "# Netscape HTTP Cookie File");
    await client.importCookiesWithKind("json", "[]");
    await client.importCookiesWithKind("browser_cookies", "[]");
    expect(seenKinds).toEqual(["netscape_file", "json", "browser_cookies"]);
  });

  it("handles device code start, poll, and oauth refresh", async () => {
    let pollCount = 0;
    const { client } = makeAuthClient(async (path) => {
      if (path === "/auth/device-code") {
        return {
          ok: true,
          deviceCode: "dc-1",
          userCode: "WXYZ-1234",
          verificationUrl: "https://www.google.com/device",
          expiresAtMs: Date.now() + 600_000,
          intervalSec: 5,
        };
      }
      if (path === "/auth/device-code/poll") {
        pollCount += 1;
        if (pollCount === 1) return { ok: true, status: "pending", intervalSec: 5 };
        return {
          ok: true,
          status: "authorized",
          expiresAtMs: Date.now() + 3_600_000,
          authStatus: { mode: "authenticated", health: "ok", channels: [] },
        };
      }
      if (path === "/auth/oauth/refresh") {
        return { ok: true, mode: "authenticated", health: "ok", channels: [] };
      }
      return { ok: true, mode: "anonymous", health: "ok", channels: [] };
    });

    const challenge = await client.startDeviceCode();
    expect(challenge.userCode).toBe("WXYZ-1234");
    expect((await client.pollDeviceCode("dc-1")).status).toBe("pending");
    const done = await client.pollDeviceCode("dc-1");
    expect(done.status).toBe("authorized");
    expect((await client.refreshOAuth()).mode).toBe("authenticated");
  });

  it("getPersonalizationContext strips Cookie and Authorization headers defensively", async () => {
    const { client } = makeAuthClient(async (path) => {
      if (path.startsWith("/auth/personalization")) {
        return {
          ok: true,
          context: {
            authenticated: true,
            authMethod: "browser",
            onBehalfOfUser: "ch-99",
            pageId: "ch-99",
            gl: "in",
            hl: "hi",
            region: "in",
            language: "hi",
            scopes: ["home", "library", "likes", "playlists", "history", "subscriptions", "mixes"],
            headers: {
              Origin: "https://music.youtube.com",
              Cookie: "SAPISID=should_never_leak",
              Authorization: "SAPISIDHASH leaked",
            },
            health: "ok",
          },
        };
      }
      return { ok: true };
    });

    const ctx = await client.getPersonalizationContext({ region: "in", language: "hi" });
    expect(ctx.authenticated).toBe(true);
    expect(ctx.gl).toBe("IN");
    expect(ctx.hl).toBe("hi");
    expect(ctx.onBehalfOfUser).toBe("ch-99");
    expect(ctx.headers.Origin).toBe("https://music.youtube.com");
    expect(ctx.headers.Cookie).toBeUndefined();
    expect(ctx.headers.Authorization).toBeUndefined();
  });
});

describe("auth_client HTTPS-only avatar sanitization", () => {
  const insecureAvatars = [
    "http://yt3.example/avatar.jpg",
    "//yt3.example/avatar.jpg",
    "javascript:alert(1)",
    "data:image/png;base64,AAAA",
    "ftp://yt3.example/avatar.jpg",
  ];

  it("drops non-HTTPS avatars from top-level, channels, and inherited active channel", () => {
    for (const bad of insecureAvatars) {
      const status = parseAuthStatus({
        ok: true,
        mode: "authenticated",
        health: "ok",
        avatarUrl: bad,
        channels: [
          { name: "Personal", dataSyncId: "ds1", avatarUrl: bad },
          { name: "Brand", dataSyncId: "ds2", avatarUrl: bad, active: true },
        ],
      });
      expect(status).not.toBeNull();
      expect(status?.avatarUrl).toBeUndefined();
      expect(status?.activeChannel).toEqual({ id: "ds2", name: "Brand" });
      expect(status?.channels).toEqual([
        { id: "ds1", name: "Personal" },
        { id: "ds2", name: "Brand" },
      ]);
    }
  });

  it("keeps HTTPS avatars and only inherits an HTTPS top-level avatar", () => {
    const status = parseAuthStatus({
      ok: true,
      mode: "authenticated",
      health: "ok",
      avatarUrl: "https://yt3.example/top.jpg",
      channels: [
        { name: "Personal", dataSyncId: "ds1" },
        { name: "Brand", dataSyncId: "ds2", avatarUrl: "https://yt3.example/brand.jpg", active: true },
      ],
    });
    expect(status?.avatarUrl).toBe("https://yt3.example/top.jpg");
    expect(status?.channels).toEqual([
      { id: "ds1", name: "Personal" },
      { id: "ds2", name: "Brand", avatarUrl: "https://yt3.example/brand.jpg" },
    ]);
    expect(status?.activeChannel).toEqual({
      id: "ds2",
      name: "Brand",
      avatarUrl: "https://yt3.example/brand.jpg",
    });

    const inherited = parseAuthStatus({
      ok: true,
      mode: "authenticated",
      health: "ok",
      avatarUrl: "https://yt3.example/top.jpg",
      channels: [{ name: "Personal", dataSyncId: "ds1", active: true }],
    });
    expect(inherited?.activeChannel).toEqual({
      id: "ds1",
      name: "Personal",
      avatarUrl: "https://yt3.example/top.jpg",
    });

    const fallbackAccount = parseAuthStatus({
      ok: true,
      mode: "authenticated",
      health: "ok",
      accountName: "Account",
      dataSyncId: "ds-account",
      avatarUrl: "https://yt3.example/account.jpg",
    });
    expect(fallbackAccount?.activeChannel).toEqual({
      id: "ds-account",
      name: "Account",
      avatarUrl: "https://yt3.example/account.jpg",
    });

    const insecureTopNotInherited = parseAuthStatus({
      ok: true,
      mode: "authenticated",
      health: "ok",
      avatarUrl: "http://yt3.example/top.jpg",
      channels: [{ name: "Personal", dataSyncId: "ds1", active: true }],
    });
    expect(insecureTopNotInherited?.activeChannel).toEqual({ id: "ds1", name: "Personal" });
  });

  it("rejects non-HTTPS device verification URLs from startDeviceCode", async () => {
    for (const bad of insecureAvatars) {
      const { client } = makeAuthClient(() => ({
        ok: true,
        deviceCode: "dc-1",
        userCode: "WXYZ-1234",
        verificationUrl: bad,
        expiresAtMs: 1,
        intervalSec: 5,
      }));
      await expect(client.startDeviceCode()).rejects.toThrow("Malformed device code response.");
    }
  });
});

describe("auth_client Brand Account channel switching", () => {
  it("posts the trimmed dataSyncId and maps the switched active channel", async () => {
    const { client, calls } = makeAuthClient((path, _method, body) => {
      if (path === "/auth/switch-channel") {
        const rec = body as { dataSyncId: string };
        return {
          ok: true,
          mode: "authenticated",
          health: "ok",
          avatarUrl: "https://yt3.example/top.jpg",
          channels: [
            {
              name: "Personal",
              dataSyncId: "ds1",
              avatarUrl: "https://yt3.example/a.jpg",
              active: rec.dataSyncId === "ds1",
            },
            {
              name: "Brand",
              dataSyncId: "ds2",
              avatarUrl: "https://yt3.example/b.jpg",
              active: rec.dataSyncId === "ds2",
            },
          ],
          cookies: [{ name: "SAPISID", value: "secret-cookie" }],
        };
      }
      return { ok: true, mode: "anonymous", health: "ok", channels: [] };
    });

    const status = await client.switchChannel("  ds1  ");
    expect(calls).toEqual([{ path: "/auth/switch-channel", method: "POST", body: { dataSyncId: "ds1" } }]);
    expect(status.activeChannel).toEqual({
      id: "ds1",
      name: "Personal",
      avatarUrl: "https://yt3.example/a.jpg",
    });
    expect(JSON.stringify(status)).not.toContain("secret");
    expect(JSON.stringify(status)).not.toContain("SAPISID");
  });

  it("rejects missing or blank channel identifiers without calling the bridge", async () => {
    const { client, calls } = makeAuthClient(() => ({ ok: true, mode: "anonymous", health: "ok", channels: [] }));
    await expect(client.switchChannel("   ")).rejects.toThrow("Channel identifier is required.");
    await expect(client.switchChannel("")).rejects.toThrow("Channel identifier is required.");
    await expect(client.switchChannel(undefined as unknown as string)).rejects.toThrow(
      "Channel identifier is required."
    );
    await expect(client.switchChannel(42 as unknown as string)).rejects.toThrow(
      "Channel identifier is required."
    );
    expect(calls).toHaveLength(0);
  });

  it("skips malformed channel entries and falls back to the first complete channel", async () => {
    const status = parseAuthStatus({
      ok: true,
      mode: "authenticated",
      health: "ok",
      channels: [
        null,
        { name: "", dataSyncId: "missing-name" },
        { name: "NoId" },
        "garbage",
        { name: "Brand", dataSyncId: "ds2", active: true },
        { name: "Other", dataSyncId: "ds3", active: true },
      ],
    });
    expect(status?.channels).toEqual([
      { id: "ds2", name: "Brand" },
      { id: "ds3", name: "Other" },
    ]);
    expect(status?.activeChannel).toEqual({ id: "ds2", name: "Brand" });

    const activeIncomplete = parseAuthStatus({
      ok: true,
      mode: "authenticated",
      health: "ok",
      channels: [{ name: "Incomplete", active: true }, { name: "First", dataSyncId: "ds1" }],
    });
    expect(activeIncomplete?.activeChannel).toEqual({ id: "ds1", name: "First" });
  });

  it("surfaces mapped status failures without leaking bridge error details", async () => {
    const { client } = makeAuthClient(() => {
      const err = new Error("switching channel token=secret-cookie") as Error & { status?: number; code?: string };
      err.status = 403;
      err.code = "auth_required";
      throw err;
    });
    let caught: Error | null = null;
    try {
      await client.switchChannel("ds2");
    } catch (e) {
      caught = e as Error;
    }
    expect(caught?.message).toBe("Sign-in failed or session expired.");
    expect(caught?.message).not.toContain("secret");
  });
});

describe("auth_client zero secret leakage in error paths", () => {
  const secrets = ["SAPISID=abc123", "Bearer tok-999", "https://rr1.googlevideo.com/?sig=signed", "poToken=pt-secret"];

  it("redacts device-code start and poll errors before surfacing them", async () => {
    const start = makeAuthClient(() => ({
      ok: false,
      error: `failed ${secrets.join(" ")}`,
    }));
    let startErr: Error | null = null;
    try {
      await start.client.startDeviceCode();
    } catch (e) {
      startErr = e as Error;
    }
    expect(startErr?.message).not.toContain("abc123");
    expect(startErr?.message).not.toContain("tok-999");
    expect(startErr?.message).not.toContain("googlevideo");
    expect(startErr?.message).not.toContain("pt-secret");

    const poll = makeAuthClient(() => ({ ok: false, error: `poll failed ${secrets.join(" ")}` }));
    const pollResult = await poll.client.pollDeviceCode("dc-1");
    expect(pollResult.status).toBe("error");
    const errText = pollResult.status === "error" ? pollResult.error : "";
    expect(errText).not.toContain("abc123");
    expect(errText).not.toContain("tok-999");
    expect(errText).not.toContain("googlevideo");
    expect(errText).not.toContain("pt-secret");
  });

  it("maps transport errors to fixed messages without echoing the bridge error", async () => {
    const cases: Array<[number, string, string]> = [
      [401, "auth_required", "Sign-in failed or session expired."],
      [400, "bad_request", "Cookie payload is invalid."],
      [503, "unavailable", "Auth service unavailable."],
      [500, "internal", "Auth request failed."],
    ];
    for (const [status, code, expected] of cases) {
      const { client } = makeAuthClient(() => {
        const e = new Error(`upstream failed ${secrets.join(" ")}`) as Error & { status?: number; code?: string };
        e.status = status;
        e.code = code;
        throw e;
      });
      let caught: Error | null = null;
      try {
        await client.importCookies("SAPISID=abc123");
      } catch (e) {
        caught = e as Error;
      }
      expect(caught?.message).toBe(expected);
    }
  });

  it("returns anonymous personalization with no headers when the bridge fails", async () => {
    const { client } = makeAuthClient(() => {
      throw new Error(`offline ${secrets.join(" ")}`);
    });
    const ctx = await client.getPersonalizationContext();
    expect(ctx.authenticated).toBe(false);
    expect(ctx.authMode).toBe("anonymous");
    expect(ctx.headers).toEqual({});
    expect(JSON.stringify(ctx)).not.toContain("abc123");
    expect(JSON.stringify(ctx)).not.toContain("googlevideo");
  });

  it("never echoes the raw cookie payload in malformed-response fallbacks", async () => {
    const { client } = makeAuthClient((path) => {
      if (path === "/auth/import") return { ok: false };
      return { ok: true, mode: "anonymous", health: "error", channels: [] };
    });
    let caught: Error | null = null;
    try {
      await client.importCookies("SAPISID=abc123; HSID=def456");
    } catch (e) {
      caught = e as Error;
    }
    expect(caught?.message).toBe("Malformed auth response.");
  });

  it("drops additional insecure avatar URL variants (mixed-case scheme, file, blob, whitespace-padded http, control chars)", () => {
    const extraInsecure = [
      "HTTPS://yt3.example/upper.jpg",
      "file:///etc/passwd",
      "blob:https://yt3.example/uuid",
      "  http://yt3.example/padded.jpg  ",
      "java\tscript:alert(1)",
      "data:image/svg+xml,<svg onload=alert(1)/>",
    ];
    for (const bad of extraInsecure) {
      const status = parseAuthStatus({
        ok: true,
        mode: "authenticated",
        health: "ok",
        avatarUrl: bad,
        channels: [{ name: "Main", dataSyncId: "ds1", avatarUrl: bad, active: true }],
      });
      expect(status?.avatarUrl).toBeUndefined();
      expect(status?.activeChannel).toEqual({ id: "ds1", name: "Main" });
      expect(status?.channels).toEqual([{ id: "ds1", name: "Main" }]);
    }
  });

  it("strips token/cookie/session fields from pollDeviceCode authorized responses and redacts extended secret keys", async () => {
    const { client } = makeAuthClient(() => ({
      ok: true,
      status: "authorized",
      expiresAtMs: 999999,
      cookies: [{ name: "__Secure-3PAPISID", value: "top-secret-3p" }],
      sapisid: "raw-sapisid",
      poToken: "raw-po-token",
      access_token: "raw-access",
      refresh_token: "raw-refresh",
      id_token: "raw-id",
      authStatus: {
        mode: "authenticated",
        health: "ok",
        avatarUrl: "http://insecure.example/avatar.jpg",
        cookies: "SAPISID=never-return",
        authorization: "Bearer never-return",
        channels: [{ name: "Main", dataSyncId: "ds1", avatarUrl: "javascript:alert(1)", active: true }],
      },
    }));

    const result = await client.pollDeviceCode("dc-1");
    expect(result.status).toBe("authorized");
    const serialized = JSON.stringify(result);
    for (const leaked of [
      "top-secret-3p",
      "raw-sapisid",
      "raw-po-token",
      "raw-access",
      "raw-refresh",
      "raw-id",
      "never-return",
      "http://insecure.example",
      "javascript:",
    ]) {
      expect(serialized).not.toContain(leaked);
    }

    const extendedError = [
      "Set-Cookie: __Secure-3PAPISID=sec3p; SIDCC=secsidcc",
      "LOGIN_INFO=seclogin access_token=secacc id_token=secid client_secret=seccli",
      "api_key=seckey lsig=seclsig signature=secsig",
    ].join(" ");
    const redacted = redactClientAuthError(extendedError);
    for (const leaked of ["sec3p", "secsidcc", "seclogin", "secacc", "secid", "seccli", "seckey", "seclsig", "secsig"]) {
      expect(redacted).not.toContain(leaked);
    }
    expect(redactClientAuthError(redacted)).toBe(redacted);
  });

  it("strips case-variant Cookie/Authorization headers and non-string headers in getPersonalizationContext", async () => {
    const { client } = makeAuthClient(() => ({
      ok: true,
      context: {
        authenticated: true,
        gl: "in",
        hl: "en",
        headers: {
          Origin: "https://music.youtube.com",
          cookie: "SID=leak-lower",
          COOKIE: "SID=leak-upper",
          authorization: "Bearer leak-lower",
          AUTHORIZATION: "Bearer leak-upper",
          "X-Numeric": 12345,
        },
        health: "ok",
      },
    }));

    const ctx = await client.getPersonalizationContext();
    expect(ctx.headers).toEqual({ Origin: "https://music.youtube.com" });
    const serialized = JSON.stringify(ctx);
    expect(serialized).not.toContain("leak-lower");
    expect(serialized).not.toContain("leak-upper");
  });
});


describe("auth_client Brand Account active channel tracking & signed innertube", () => {
  const innertubeOk = { ok: true, status: 200, data: { responseContext: { visitorData: "v" } } };

  it("tracks activeChannel.id from getStatus, refresh, refreshOAuth, import, switchChannel, and clears on signOut", async () => {
    const activeByPath: Record<string, string> = {
      "/auth/refresh": "ds-refresh",
      "/auth/oauth/refresh": "ds-oauth",
      "/auth/import": "ds-import",
      "/auth/switch-channel": "ds-switch",
    };
    const { client } = makeAuthClient((path, _method, body) => {
      if (path === "/auth/status") return wireStatus;
      if (path === "/auth/signout") return { ok: true, mode: "anonymous", health: "ok", channels: [] };
      if (path === "/auth/innertube") return innertubeOk;
      if (path === "/auth/device-code/poll") {
        return {
          ok: true,
          status: "authorized",
          expiresAtMs: 999999,
          authStatus: {
            mode: "authenticated",
            health: "ok",
            channels: [{ name: "Poll", dataSyncId: "ds-poll", active: true }],
          },
        };
      }
      const id = activeByPath[path] ?? (body as { dataSyncId?: string } | undefined)?.dataSyncId ?? "ds-other";
      return {
        ok: true,
        mode: "authenticated",
        health: "ok",
        channels: [{ name: "Brand", dataSyncId: id, active: true }],
      };
    });

    expect(client.getActiveChannelId()).toBeNull();
    await client.getStatus();
    expect(client.getActiveChannelId()).toBe("ds2");

    await client.refresh();
    expect(client.getActiveChannelId()).toBe("ds-refresh");

    await client.refreshOAuth();
    expect(client.getActiveChannelId()).toBe("ds-oauth");

    await client.importCookiesWithKind("json", "[]");
    expect(client.getActiveChannelId()).toBe("ds-import");

    await client.switchChannel("ds-switch");
    expect(client.getActiveChannelId()).toBe("ds-switch");

    await client.pollDeviceCode("dc-1");
    expect(client.getActiveChannelId()).toBe("ds-poll");

    await client.signOut();
    expect(client.getActiveChannelId()).toBeNull();
  });

  it("propagates onBehalfOfUser on every signed call, supports per-call override, and clears on anonymous status", async () => {
    let statusResponse: unknown = wireStatus;
    const { client, calls } = makeAuthClient((path, _method, body) => {
      if (path === "/auth/status") return statusResponse;
      if (path === "/auth/innertube") return innertubeOk;
      if (path === "/auth/signout") return { ok: true, mode: "anonymous", health: "ok", channels: [] };
      if (path === "/auth/switch-channel") {
        const rec = body as { dataSyncId: string };
        return {
          ok: true,
          mode: "authenticated",
          health: "ok",
          channels: [{ name: "Switched", dataSyncId: rec.dataSyncId, active: true }],
        };
      }
      return { ok: true, mode: "anonymous", health: "ok", channels: [] };
    });

    await client.getStatus();
    expect(client.getActiveChannelId()).toBe("ds2");

    await client.invokeSignedInnertube("browse", { browseId: "FEmusic_home" });
    const first = calls.filter((c) => c.path === "/auth/innertube")[0]!;
    expect(first.body).toEqual({
      endpoint: "browse",
      body: { browseId: "FEmusic_home" },
      anonymousOnly: false,
      onBehalfOfUser: "ds2",
    });

    client.setActiveChannelId("  ds-custom  ");
    expect(client.getActiveChannelId()).toBe("ds-custom");
    await client.createRemotePlaylist("Mix", undefined, "PRIVATE");
    const second = calls.filter((c) => c.path === "/auth/innertube")[1]!;
    expect((second.body as { onBehalfOfUser?: string }).onBehalfOfUser).toBe("ds-custom");

    await client.invokeSignedInnertube("browse", { browseId: "x" }, { onBehalfOfUser: "  ds-override " });
    const third = calls.filter((c) => c.path === "/auth/innertube")[2]!;
    expect((third.body as { onBehalfOfUser?: string }).onBehalfOfUser).toBe("ds-override");
    expect(client.getActiveChannelId()).toBe("ds-custom");

    await client.switchChannel("ds1");
    expect(client.getActiveChannelId()).toBe("ds1");
    await client.invokeSignedInnertube("browse", { browseId: "y" });
    const fourth = calls.filter((c) => c.path === "/auth/innertube")[3]!;
    expect((fourth.body as { onBehalfOfUser?: string }).onBehalfOfUser).toBe("ds1");

    await client.signOut();
    expect(client.getActiveChannelId()).toBeNull();
    await client.invokeSignedInnertube("browse", { browseId: "z" });
    const fifth = calls.filter((c) => c.path === "/auth/innertube")[4]!;
    const fifthBody = fifth.body as Record<string, unknown>;
    expect(fifthBody.onBehalfOfUser).toBeUndefined();
    expect(fifthBody.anonymousOnly).toBe(false);

    // Anonymous status clears the tracked channel even without signOut.
    client.setActiveChannelId("ds-temp");
    statusResponse = { ok: true, mode: "anonymous", health: "expired", channels: [] };
    await client.getStatus();
    expect(client.getActiveChannelId()).toBeNull();
  });

  it("validates setActiveChannelId input and null clears", () => {
    const { client } = makeAuthClient(() => wireStatus);
    client.setActiveChannelId("  ds1  ");
    expect(client.getActiveChannelId()).toBe("ds1");
    client.setActiveChannelId(null);
    expect(client.getActiveChannelId()).toBeNull();
    expect(() => client.setActiveChannelId("   ")).toThrow("Channel identifier is required.");
    expect(() => client.setActiveChannelId("")).toThrow("Channel identifier is required.");
    expect(() => client.setActiveChannelId(42 as unknown as string)).toThrow("Channel identifier is required.");
    expect(() => client.setActiveChannelId("ds\n1")).toThrow("Channel identifier is invalid.");
    expect(() => client.setActiveChannelId("d".repeat(257))).toThrow("Channel identifier is invalid.");
    expect(() => client.setActiveChannelId("d".repeat(256))).not.toThrow();
    expect(client.getActiveChannelId()).toBe("d".repeat(256));
  });

  it("validates invokeSignedInnertube inputs and redacts failures from envelope, non-2xx, and transport errors", async () => {
    const { client, calls } = makeAuthClient((_path, _method, body) => {
      const rec = body as { endpoint?: string } | undefined;
      if (rec?.endpoint === "browse") {
        const b = rec as { body?: { mode?: string } };
        if (b.body?.mode === "envelope") return { ok: false, error: "SAPISID=raw-secret" };
        if (b.body?.mode === "status") return { ok: true, status: 403, error: "Bearer tok-secret" };
        if (b.body?.mode === "throw") {
          const err = new Error("Cookie: SAPISID=abc-secret https://rr1.googlevideo.com/?sig=x") as Error & { status?: number };
          err.status = 500;
          throw err;
        }
        if (b.body?.mode === "raw") return { ok: true, playlistId: "PL-raw" };
      }
      return innertubeOk;
    });

    await expect(client.invokeSignedInnertube("  ", {})).rejects.toThrow("InnerTube endpoint is required.");
    await expect(client.invokeSignedInnertube("browse\n", {})).rejects.toThrow("InnerTube endpoint is invalid.");
    await expect(client.invokeSignedInnertube("browse", null as unknown as Record<string, unknown>)).rejects.toThrow(
      "InnerTube body must be an object."
    );
    expect(calls).toHaveLength(0);

    const raw = await client.invokeSignedInnertube("browse", { mode: "raw" });
    expect(raw).toEqual({ playlistId: "PL-raw" });

    let err: Error | null = null;
    try {
      await client.invokeSignedInnertube("browse", { mode: "envelope" });
    } catch (e) {
      err = e as Error;
    }
    expect(err?.message).not.toContain("raw-secret");
    expect(err?.message).not.toContain("SAPISID=raw-secret");

    err = null;
    try {
      await client.invokeSignedInnertube("browse", { mode: "status" });
    } catch (e) {
      err = e as Error;
    }
    expect(err?.message).not.toContain("tok-secret");
    expect(err?.message).not.toContain("Bearer tok-secret");

    err = null;
    try {
      await client.invokeSignedInnertube("browse", { mode: "throw" });
    } catch (e) {
      err = e as Error;
    }
    expect(err?.message).not.toContain("abc-secret");
    expect(err?.message).not.toContain("googlevideo");
    expect(err?.message).not.toContain("SAPISID=abc-secret");

    await expect(
      client.invokeSignedInnertube("browse", {}, { onBehalfOfUser: "bad\nuser" })
    ).rejects.toThrow("Invalid on-behalf-of user identifier.");
  });
});

describe("auth_client remote playlist CRUD", () => {
  const likeOk = { ok: true, status: 200, data: { ok: true } };

  function makePlaylistClient(responder?: (endpoint: string, body: Record<string, unknown>) => unknown) {
    const { client, calls } = makeAuthClient((path, _method, body) => {
      if (path !== "/auth/innertube") return { ok: true, mode: "anonymous", health: "ok", channels: [] };
      const rec = body as { endpoint: string; body: Record<string, unknown> };
      const out = responder ? responder(rec.endpoint, rec.body) : undefined;
      if (out !== undefined) return out;
      if (rec.endpoint === "playlist/create") {
        return { ok: true, status: 200, data: { playlistId: "PL-new-1", responseContext: {} } };
      }
      if (rec.endpoint === "browse/edit_playlist") {
        return { ok: true, status: 200, data: { status: "STATUS_SUCCEEDED" } };
      }
      return likeOk;
    });
    const innertube = () => calls.filter((c) => c.path === "/auth/innertube");
    return { client, calls, innertube };
  }

  it("creates, deletes, renames, adds, and removes playlist items through signed Innertube", async () => {
    const { client, innertube } = makePlaylistClient();
    client.setActiveChannelId("ds-brand");

    const created = await client.createRemotePlaylist("  Road Trip  ", "  chill songs ", "UNLISTED");
    expect(created.playlistId).toBe("PL-new-1");
    expect(created.raw).toEqual({ playlistId: "PL-new-1", responseContext: {} });
    let call = innertube()[0]!;
    expect(call.method).toBe("POST");
    expect(call.body).toEqual({
      endpoint: "playlist/create",
      body: { title: "Road Trip", description: "chill songs", privacyStatus: "UNLISTED" },
      anonymousOnly: false,
      onBehalfOfUser: "ds-brand",
    });

    const createdDefault = await client.createRemotePlaylist("Default Privacy");
    expect(createdDefault.playlistId).toBe("PL-new-1");
    expect((innertube()[1]!.body as { body: unknown }).body).toEqual({
      title: "Default Privacy",
      privacyStatus: "PRIVATE",
    });

    expect(await client.deleteRemotePlaylist("  PL-new-1  ")).toBe(true);
    expect(innertube()[2]!.body).toMatchObject({
      endpoint: "playlist/delete",
      body: { playlistId: "PL-new-1" },
      onBehalfOfUser: "ds-brand",
    });

    expect(await client.renameRemotePlaylist("PL-new-1", " Renamed ", " New desc ")).toBe(true);
    expect(innertube()[3]!.body).toMatchObject({
      endpoint: "browse/edit_playlist",
      body: {
        playlistId: "PL-new-1",
        actions: [
          { action: "ACTION_SET_PLAYLIST_NAME", playlistName: "Renamed" },
          { action: "ACTION_SET_PLAYLIST_DESCRIPTION", playlistDescription: "New desc" },
        ],
      },
    });

    expect(await client.renameRemotePlaylist("PL-new-1", "Only Title")).toBe(true);
    expect((innertube()[4]!.body as { body: { actions: unknown[] } }).body.actions).toEqual([
      { action: "ACTION_SET_PLAYLIST_NAME", playlistName: "Only Title" },
    ]);

    expect(await client.addTrackToRemotePlaylist("PL-new-1", "  dQw4w9WgXcQ  ")).toBe(true);
    expect(innertube()[5]!.body).toMatchObject({
      endpoint: "browse/edit_playlist",
      body: {
        playlistId: "PL-new-1",
        actions: [{ action: "ACTION_ADD_VIDEO", addedVideoId: "dQw4w9WgXcQ" }],
      },
    });

    expect(await client.removeTrackFromRemotePlaylist("PL-new-1", "dQw4w9WgXcQ")).toBe(true);
    expect((innertube()[6]!.body as { body: { actions: unknown[] } }).body.actions).toEqual([
      { action: "ACTION_REMOVE_VIDEO", removedVideoId: "dQw4w9WgXcQ" },
    ]);

    expect(await client.removeTrackFromRemotePlaylist("PL-new-1", "dQw4w9WgXcQ", "sv-1")).toBe(true);
    expect((innertube()[7]!.body as { body: { actions: unknown[] } }).body.actions).toEqual([
      { action: "ACTION_REMOVE_VIDEO", setVideoId: "sv-1", removedVideoId: "dQw4w9WgXcQ" },
    ]);
  });

  it("rejects invalid playlist inputs without calling the bridge", async () => {
    const { client, innertube } = makePlaylistClient();

    await expect(client.createRemotePlaylist("   ")).rejects.toThrow("Playlist title is required.");
    await expect(client.createRemotePlaylist(42 as unknown as string)).rejects.toThrow(
      "Playlist title is required."
    );
    await expect(client.createRemotePlaylist("Bad\nTitle")).rejects.toThrow("Playlist title is invalid.");
    await expect(client.createRemotePlaylist("Ok", "bad\u0000desc")).rejects.toThrow(
      "Playlist description is invalid."
    );
    await expect(
      client.createRemotePlaylist("Ok", undefined, "SECRET" as unknown as "PRIVATE")
    ).rejects.toThrow("Invalid playlist privacy status.");

    await expect(client.deleteRemotePlaylist("  ")).rejects.toThrow("Playlist identifier is required.");
    await expect(client.deleteRemotePlaylist("bad\tid")).rejects.toThrow("Playlist identifier is invalid.");

    await expect(client.renameRemotePlaylist("", "Title")).rejects.toThrow("Playlist identifier is required.");
    await expect(client.renameRemotePlaylist("PL-1", "   ")).rejects.toThrow("Playlist title is required.");
    await expect(client.renameRemotePlaylist("PL-1", "Title", "bad\ndesc")).rejects.toThrow(
      "Playlist description is invalid."
    );

    const badVideoIds = ["", "short", "toolong123456", "dQw4w9WgXc!", "dQw4w9WgXc \n"];
    for (const bad of badVideoIds) {
      await expect(client.addTrackToRemotePlaylist("PL-1", bad)).rejects.toThrow("Invalid video ID.");
      await expect(client.removeTrackFromRemotePlaylist("PL-1", bad)).rejects.toThrow("Invalid video ID.");
    }
    await expect(client.removeTrackFromRemotePlaylist("PL-1", "dQw4w9WgXcQ", "  ")).rejects.toThrow(
      "Playlist item identifier is required."
    );
    await expect(client.removeTrackFromRemotePlaylist("PL-1", "dQw4w9WgXcQ", "bad\nset")).rejects.toThrow(
      "Playlist item identifier is invalid."
    );
    expect(innertube()).toHaveLength(0);
  });

  it("omits playlistId when the upstream response has none", async () => {
    const { client } = makePlaylistClient((_endpoint, _body) => ({ ok: true, status: 200, data: { responseContext: {} } }));
    const created = await client.createRemotePlaylist("No ID");
    expect(created.playlistId).toBeUndefined();
    expect(created.raw).toEqual({ responseContext: {} });
  });
});

describe("auth_client optimistic like & comment mutations", () => {
  const okEnvelope = { ok: true, status: 200, data: { ok: true, comment: { commentId: "c-1" } } };

  it("applies optimistic like changes, maps all three rating endpoints, and returns success without rollback", async () => {
    const { client, calls } = makeAuthClient(() => okEnvelope);
    const events: string[] = [];
    const observed: boolean[] = [];
    const hooks = {
      apply: () => {
        events.push("apply");
      },
      rollback: () => {
        events.push("rollback");
      },
    };
    const handlerObserved = makeAuthClient((_path, _method, body) => {
      const rec = body as { endpoint?: string };
      observed.push(rec.endpoint === "like/like" || rec.endpoint === "like/dislike" || rec.endpoint === "like/removelike");
      return okEnvelope;
    });

    for (const [rating, endpoint] of [
      ["like", "like/like"],
      ["dislike", "like/dislike"],
      ["none", "like/removelike"],
    ] as const) {
      const result = await client.setRemoteLikeWithRollback("dQw4w9WgXcQ", rating, hooks);
      expect(result).toEqual({
        ok: true,
        data: { videoId: "dQw4w9WgXcQ", rating },
        rolledBack: false,
      });
      const last = calls.filter((c) => c.path === "/auth/innertube").at(-1)!;
      expect(last.body).toMatchObject({
        endpoint,
        body: { target: { videoId: "dQw4w9WgXcQ" } },
        anonymousOnly: false,
      });
    }
    expect(events).toEqual(["apply", "apply", "apply"]);

    await handlerObserved.client.setRemoteLikeWithRollback("dQw4w9WgXcQ", "like");
    expect(observed).toEqual([true]);
  });

  it("rolls back likes on bridge errors and redacts secrets from the error result", async () => {
    const secrets = ["SAPISID=abc-secret", "Bearer tok-secret", "https://rr1.googlevideo.com/?sig=signed", "poToken=pt-secret"];
    const { client } = makeAuthClient(() => {
      const err = new Error(`like failed ${secrets.join(" ")}`) as Error & { status?: number };
      err.status = 403;
      throw err;
    });
    const events: string[] = [];
    const result = await client.setRemoteLikeWithRollback("dQw4w9WgXcQ", "dislike", {
      apply: () => events.push("apply"),
      rollback: () => events.push("rollback"),
    });
    expect(events).toEqual(["apply", "rollback"]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.rolledBack).toBe(true);
      for (const secret of ["abc-secret", "tok-secret", "googlevideo", "pt-secret", "SAPISID=abc-secret"]) {
        expect(result.error).not.toContain(secret);
      }
      expect(result.error.length).toBeGreaterThan(0);
    }

    const envelope = makeAuthClient(() => ({ ok: false, error: "denied SAPISID=leak-cookie" }));
    const envResult = await envelope.client.setRemoteLikeWithRollback("dQw4w9WgXcQ", "like", {
      apply: () => events.push("apply2"),
      rollback: () => events.push("rollback2"),
    });
    expect(events).toEqual(["apply", "rollback", "apply2", "rollback2"]);
    expect(envResult.ok).toBe(false);
    if (!envResult.ok) {
      expect(envResult.rolledBack).toBe(true);
      expect(envResult.error).not.toContain("leak-cookie");
      expect(envResult.error).not.toContain("SAPISID=leak-cookie");
    }

    // Without a rollback hook the failure reports rolledBack: false.
    const noHooks = await client.setRemoteLikeWithRollback("dQw4w9WgXcQ", "none", {
      apply: () => events.push("apply3"),
    });
    expect(noHooks.ok).toBe(false);
    if (!noHooks.ok) expect(noHooks.rolledBack).toBe(false);
    expect(events).toContain("apply3");
  });

  it("rolls back when the optimistic apply hook itself throws without hitting the network", async () => {
    const { client, calls } = makeAuthClient(() => okEnvelope);
    const events: string[] = [];
    const result = await client.setRemoteLikeWithRollback("dQw4w9WgXcQ", "like", {
      apply: () => {
        events.push("apply");
        throw new Error("local state failed SAPISID=local-secret");
      },
      rollback: () => events.push("rollback"),
    });
    expect(calls).toHaveLength(0);
    expect(events).toEqual(["apply", "rollback"]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.rolledBack).toBe(true);
      expect(result.error).not.toContain("local-secret");
      expect(result.error).not.toContain("SAPISID=local-secret");
    }
  });

  it("validates like inputs before invoking hooks or the bridge", async () => {
    const { client, calls } = makeAuthClient(() => okEnvelope);
    let touched = 0;
    const hooks = {
      apply: () => {
        touched += 1;
      },
      rollback: () => {
        touched += 1;
      },
    };
    await expect(client.setRemoteLikeWithRollback("bad", "like", hooks)).rejects.toThrow("Invalid video ID.");
    await expect(client.setRemoteLikeWithRollback("dQw4w9WgXcQ", "love" as unknown as "like", hooks)).rejects.toThrow(
      "Invalid like rating."
    );
    expect(touched).toBe(0);
    expect(calls).toHaveLength(0);
  });

  it("creates comments and performs comment actions with optimistic apply and rollback on error", async () => {
    let fail = false;
    const { client, calls } = makeAuthClient((path, _method, body) => {
      if (path !== "/auth/innertube") return { ok: true, mode: "anonymous", health: "ok", channels: [] };
      if (fail) {
        return { ok: false, error: "comment failed SAPISID=comment-secret" };
      }
      const rec = body as { body?: Record<string, unknown> };
      if (rec.body && "commentText" in rec.body) {
        return { ok: true, status: 200, data: { comment: { commentId: "c-1" } } };
      }
      return okEnvelope;
    });
    const events: string[] = [];
    const hooks = {
      apply: () => events.push("apply"),
      rollback: () => events.push("rollback"),
    };

    const created = await client.createRemoteComment("params==abc", "  Nice track!  ", hooks);
    expect(created).toEqual({
      ok: true,
      data: { comment: { commentId: "c-1" } },
      rolledBack: false,
    });
    expect(events).toEqual(["apply"]);
    expect(calls[0]!.body).toMatchObject({
      endpoint: "comment/create_comment",
      body: { createCommentParams: "params==abc", commentText: "Nice track!" },
      anonymousOnly: false,
    });

    const actionOk = await client.performRemoteCommentAction("  action-token  ", hooks);
    expect(actionOk.ok).toBe(true);
    if (actionOk.ok) expect(actionOk.rolledBack).toBe(false);
    expect(events).toEqual(["apply", "apply"]);
    expect(calls[1]!.body).toMatchObject({
      endpoint: "comment/perform_comment_action",
      body: { action: "action-token" },
    });

    fail = true;
    const commentFail = await client.createRemoteComment("params==abc", "Another", hooks);
    expect(commentFail.ok).toBe(false);
    if (!commentFail.ok) {
      expect(commentFail.rolledBack).toBe(true);
      expect(commentFail.error).not.toContain("comment-secret");
      expect(commentFail.error).not.toContain("SAPISID=comment-secret");
    }
    const actionFail = await client.performRemoteCommentAction("action-token", hooks);
    expect(actionFail.ok).toBe(false);
    if (!actionFail.ok) {
      expect(actionFail.rolledBack).toBe(true);
      expect(actionFail.error).not.toContain("comment-secret");
    }
    expect(events).toEqual(["apply", "apply", "apply", "rollback", "apply", "rollback"]);
  });

  it("rejects invalid comment inputs before hooks or network", async () => {
    const { client, calls } = makeAuthClient(() => okEnvelope);
    let touched = 0;
    const hooks = { apply: () => (touched += 1), rollback: () => (touched += 1) };
    await expect(client.createRemoteComment("   ", "hi", hooks)).rejects.toThrow("Comment parameters is required.");
    await expect(client.createRemoteComment("params", "   ", hooks)).rejects.toThrow("Comment text is required.");
    await expect(client.createRemoteComment("bad\nparams", "hi", hooks)).rejects.toThrow(
      "Comment parameters is invalid."
    );
    await expect(client.createRemoteComment("params", "bad\rtext", hooks)).rejects.toThrow(
      "Comment text is invalid."
    );
    await expect(client.createRemoteComment("params", "x".repeat(10001), hooks)).rejects.toThrow(
      "Comment text is invalid."
    );
    await expect(client.performRemoteCommentAction("  ", hooks)).rejects.toThrow("Comment action is required.");
    await expect(client.performRemoteCommentAction("bad\u0000action", hooks)).rejects.toThrow(
      "Comment action is invalid."
    );
    expect(touched).toBe(0);
    expect(calls).toHaveLength(0);
  });
});

describe("auth_client session health diagnostics", () => {
  it("returns sanitized health diagnostics from GET /auth/health and syncs the active channel", async () => {
    const { client, calls } = makeAuthClient((path) => {
      if (path === "/auth/health") {
        return {
          ok: true,
          status: {
            mode: "authenticated",
            health: "ok",
            channels: [
              { name: "Personal", dataSyncId: "ds1", active: false },
              { name: "Brand", dataSyncId: "ds2", active: true },
            ],
          },
          mode: "authenticated",
          health: "ok",
          cookieCount: 7.9,
          hasSapisid: true,
          hasOAuth: false,
          quotaStatus: "ok",
          activeDataSyncId: "  ds2  ",
          cookies: [{ name: "SAPISID", value: "secret-cookie-value" }],
          sapisid: "secret-sapisid",
          authorization: "Bearer secret-bearer",
        };
      }
      return { ok: true, mode: "anonymous", health: "ok", channels: [] };
    });

    const health = await client.getSessionHealth();
    expect(calls).toEqual([{ path: "/auth/health", method: "GET", body: undefined }]);
    expect(health).toEqual({
      status: {
        mode: "authenticated",
        health: "ok",
        activeChannel: { id: "ds2", name: "Brand" },
        channels: [
          { id: "ds1", name: "Personal" },
          { id: "ds2", name: "Brand" },
        ],
      },
      cookieCount: 7,
      hasSapisid: true,
      hasOAuth: false,
      quotaStatus: "ok",
      activeDataSyncId: "ds2",
    });
    expect(client.getActiveChannelId()).toBe("ds2");
    const serialized = JSON.stringify(health);
    for (const leaked of ["secret-cookie-value", "secret-sapisid", "secret-bearer", "SAPISID", "cookies"]) {
      expect(serialized).not.toContain(leaked);
    }
    expect(serialized).not.toContain("Bearer");
  });

  it("preserves explicit null activeDataSyncId and rate-limited quota status", async () => {
    const { client } = makeAuthClient(() => ({
      ok: true,
      status: { mode: "anonymous", health: "ok", channels: [] },
      mode: "anonymous",
      health: "ok",
      cookieCount: 0,
      hasSapisid: false,
      hasOAuth: true,
      quotaStatus: "rate_limited",
      activeDataSyncId: null,
    }));
    const health = await client.getSessionHealth();
    expect(health.cookieCount).toBe(0);
    expect(health.hasSapisid).toBe(false);
    expect(health.hasOAuth).toBe(true);
    expect(health.quotaStatus).toBe("rate_limited");
    expect(health.activeDataSyncId).toBeNull();
    expect(health.status.mode).toBe("anonymous");
  });

  it("falls back to getStatus() when /auth/health fails, returns non-object, or is malformed", async () => {
    const cases: Array<() => unknown> = [
      () => {
        throw new Error("health offline SAPISID=secret-health");
      },
      () => "not-an-object",
      () => null,
      () => ({ ok: false, error: "nope" }),
      () => ({ ok: true }),
    ];
    for (const healthHandler of cases) {
      const paths: string[] = [];
      const { client } = makeAuthClient((path) => {
        paths.push(path);
        if (path === "/auth/health") return healthHandler();
        if (path === "/auth/status") return wireStatus;
        return { ok: true, mode: "anonymous", health: "ok", channels: [] };
      });
      const health = await client.getSessionHealth();
      expect(paths).toEqual(["/auth/health", "/auth/status"]);
      expect(Object.keys(health)).toEqual(["status"]);
      expect(health.status.mode).toBe("authenticated");
      expect(health.status.activeChannel?.id).toBe("ds2");
      expect(JSON.stringify(health)).not.toContain("secret");
    }

    const { client } = makeAuthClient((path) => {
      if (path === "/auth/health") {
        const err = new Error("health failed Cookie: SAPISID=secret-cookie") as Error & { status?: number };
        err.status = 503;
        throw err;
      }
      return { ok: true, mode: "anonymous", health: "expired", channels: [] };
    });
    const fallback = await client.getSessionHealth();
    expect(fallback.status).toEqual({ mode: "anonymous", health: "expired", channels: [] });
    expect(JSON.stringify(fallback)).not.toContain("secret");
  });
});

describe("auth_client Brand Account switch clears personalized caches without leaks", () => {
  const sampleLikedResponse = {
    contents: {
      sectionListRenderer: {
        contents: [
          {
            musicShelfRenderer: {
              contents: [
                {
                  musicResponsiveListItemRenderer: {
                    playlistItemData: { videoId: "BddP6PYo2gs" },
                    flexColumns: [
                      {
                        musicResponsiveListItemFlexColumnRenderer: {
                          text: { runs: [{ text: "Liked Track" }] },
                        },
                      },
                      {
                        musicResponsiveListItemFlexColumnRenderer: {
                          text: { runs: [{ text: "Artist • 3:20" }] },
                        },
                      },
                    ],
                  },
                },
              ],
            },
          },
        ],
      },
    },
  };

  it("clears ytmusic_live personalized caches and notifies listener on switchChannel, setActiveChannelId, and signOut", async () => {
    const transitions: Array<[string | null, string | null]> = [];
    const media = {
      request: async <T>(path: string, init?: RequestInit): Promise<T> => {
        const body = typeof init?.body === "string" ? (JSON.parse(init.body) as { dataSyncId?: string }) : {};
        if (path === "/auth/status") return wireStatus as T;
        if (path === "/auth/switch-channel") {
          const targetId = body.dataSyncId ?? "ds1";
          return {
            ok: true,
            mode: "authenticated",
            health: "ok",
            channels: [
              { name: "Personal", dataSyncId: "ds1", active: targetId === "ds1" },
              { name: "Brand", dataSyncId: "ds2", active: targetId === "ds2" },
            ],
          } as T;
        }
        if (path === "/auth/signout") {
          return { ok: true, mode: "anonymous", health: "ok", channels: [] } as T;
        }
        return { ok: true } as T;
      },
    } as unknown as MediaServiceClient;

    const client = createAuthClient(media, {
      onChannelChange: (next, prev) => transitions.push([prev, next]),
    });

    setInnerTubeTransport(async () => sampleLikedResponse);

    await client.getStatus();
    expect(getActiveOnBehalfOfUser()).toBe("ds2");
    await fetchLikedSongsRaw();
    expect(getPersonalizedFeedCache("likes")).toHaveLength(1);
    expect(getPersonalizedFeedStatus().feeds.likes.live).toBe(true);

    // Switching Brand Account clears stale personalized caches.
    await client.switchChannel("ds1");
    expect(getActiveOnBehalfOfUser()).toBe("ds1");
    expect(getPersonalizedFeedCache("likes")).toBeUndefined();
    expect(getPersonalizedFeedStatus().feeds.likes.live).toBe(false);
    expect(getPersonalizedFeedStatus().lastSyncMs).toBeNull();

    // Repopulate under ds1, then invalidate directly.
    await fetchLikedSongsRaw();
    expect(getPersonalizedFeedCache("likes")).toHaveLength(1);
    client.invalidatePersonalizationCache();
    expect(getPersonalizedFeedCache("likes")).toBeUndefined();
    expect(getActiveOnBehalfOfUser()).toBe("ds1");

    // Repopulate and switch via signOut.
    await fetchLikedSongsRaw();
    expect(getPersonalizedFeedCache("likes")).toHaveLength(1);
    await client.signOut();
    expect(getActiveOnBehalfOfUser()).toBeNull();
    expect(getPersonalizedFeedCache("likes")).toBeUndefined();

    expect(transitions).toEqual([
      [null, "ds2"],
      ["ds2", "ds1"],
      ["ds1", null],
    ]);
  });

  it("never logs cookies or tokens and sanitizes errors during Brand Account switch failures", async () => {
    const logged: string[] = [];
    const origLog = console.log;
    const origWarn = console.warn;
    const origError = console.error;
    console.log = (...args: unknown[]) => logged.push(args.map(String).join(" "));
    console.warn = (...args: unknown[]) => logged.push(args.map(String).join(" "));
    console.error = (...args: unknown[]) => logged.push(args.map(String).join(" "));

    try {
      const { client } = makeAuthClient((path) => {
        if (path === "/auth/switch-channel") {
          const err = new Error(
            "switch failed Cookie: SAPISID=TOP_SECRET_COOKIE; __Secure-3PAPISID=SECRET_3P Bearer TOK_999 poToken=POT_SECRET"
          ) as Error & { status?: number; code?: string };
          err.status = 403;
          err.code = "auth_required";
          throw err;
        }
        return wireStatus;
      });

      let caught: Error | null = null;
      try {
        await client.switchChannel("ds1");
      } catch (err) {
        caught = err as Error;
      }

      expect(caught).not.toBeNull();
      const msg = caught?.message ?? "";
      for (const secret of ["TOP_SECRET_COOKIE", "SECRET_3P", "TOK_999", "POT_SECRET", "SAPISID"]) {
        expect(msg).not.toContain(secret);
        expect(logged.join("\n")).not.toContain(secret);
      }
      expect(logged).toHaveLength(0);
    } finally {
      console.log = origLog;
      console.warn = origWarn;
      console.error = origError;
    }
  });

  it("caches personalization context with bounded LRU, TTL expiry, in-flight dedup, defensive cloning, and wipes on channel switch/sign-out", async () => {
    let now = 0;
    let personalizationCalls = 0;
    let activeId = "ds2";
    let failNext = false;
    let release!: () => void;
    let gate: Promise<void> | null = null;

    const media = {
      request: async <T>(path: string, init?: RequestInit): Promise<T> => {
        const body = typeof init?.body === "string" ? (JSON.parse(init.body) as { dataSyncId?: string }) : {};
        if (path === "/auth/status") return wireStatus as T;
        if (path === "/auth/switch-channel") {
          activeId = body.dataSyncId ?? "ds1";
          return {
            ok: true,
            mode: "authenticated",
            health: "ok",
            channels: [
              { name: "Personal", dataSyncId: "ds1", active: activeId === "ds1" },
              { name: "Brand", dataSyncId: "ds2", active: activeId === "ds2" },
            ],
          } as T;
        }
        if (path === "/auth/signout") {
          activeId = "";
          return { ok: true, mode: "anonymous", health: "ok", channels: [] } as T;
        }
        if (path.startsWith("/auth/personalization")) {
          personalizationCalls += 1;
          const capturedId = activeId;
          if (gate) await gate;
          if (failNext) {
            failNext = false;
            throw new Error("offline");
          }
          return {
            ok: true,
            context: {
              authenticated: Boolean(capturedId),
              onBehalfOfUser: capturedId || undefined,
              gl: "IN",
              hl: "hi",
              headers: { Origin: "https://music.youtube.com" },
              scopes: ["home"],
              health: capturedId ? "ok" : "anonymous",
            },
          } as T;
        }
        return { ok: true } as T;
      },
    } as unknown as MediaServiceClient;

    const client = createAuthClient(media, { now: () => now });
    await client.getStatus();

    // Concurrent calls dedupe into a single request, and mutating result cannot poison cache.
    gate = new Promise<void>((res) => {
      release = res;
    });
    const p1 = client.getPersonalizationContext({ region: "in", language: "HI" });
    const p2 = client.getPersonalizationContext({ region: "IN", language: "hi" });
    release();
    gate = null;
    const [c1, c2] = await Promise.all([p1, p2]);
    expect(personalizationCalls).toBe(1);
    expect(c1.onBehalfOfUser).toBe("ds2");
    expect(c2.onBehalfOfUser).toBe("ds2");
    c1.headers.Origin = "https://evil.example";
    c1.scopes.push("injected");

    const c3 = await client.getPersonalizationContext({ region: "in", language: "hi" });
    expect(personalizationCalls).toBe(1);
    expect(c3.headers.Origin).toBe("https://music.youtube.com");
    expect(c3.scopes).toEqual(["home"]);

    // TTL expiry boundary.
    now = PERSONALIZATION_CACHE_TTL_MS - 1;
    await client.getPersonalizationContext({ region: "in", language: "hi" });
    expect(personalizationCalls).toBe(1);
    now = PERSONALIZATION_CACHE_TTL_MS;
    await client.getPersonalizationContext({ region: "in", language: "hi" });
    expect(personalizationCalls).toBe(2);

    // Failures are never cached.
    failNext = true;
    const failed = await client.getPersonalizationContext({ region: "jp", language: "ja" });
    expect(failed.authenticated).toBe(false);
    expect(personalizationCalls).toBe(3);
    const recovered = await client.getPersonalizationContext({ region: "jp", language: "ja" });
    expect(recovered.authenticated).toBe(true);
    expect(personalizationCalls).toBe(4);

    // Brand Account switch wipes cache and blocks stale in-flight write.
    gate = new Promise<void>((res) => {
      release = res;
    });
    const staleLoad = client.getPersonalizationContext({ region: "us", language: "en" });
    await client.switchChannel("ds1");
    release();
    gate = null;
    expect((await staleLoad).onBehalfOfUser).toBe("ds2");
    const afterSwitch = await client.getPersonalizationContext({ region: "us", language: "en" });
    expect(afterSwitch.onBehalfOfUser).toBe("ds1");

    // Sign-out wipes cache.
    const beforeSignOutCalls = personalizationCalls;
    await client.signOut();
    await client.getPersonalizationContext({ region: "us", language: "en" });
    expect(personalizationCalls).toBe(beforeSignOutCalls + 1);

    // Bounded LRU eviction.
    const beforeLru = personalizationCalls;
    for (let i = 0; i <= PERSONALIZATION_CACHE_MAX_ENTRIES; i += 1) {
      await client.getPersonalizationContext({ region: `R${i}`, language: "en" });
    }
    expect(personalizationCalls).toBe(beforeLru + PERSONALIZATION_CACHE_MAX_ENTRIES + 1);
    // Oldest entry (R0) should have been evicted.
    await client.getPersonalizationContext({ region: "R0", language: "en" });
    expect(personalizationCalls).toBe(beforeLru + PERSONALIZATION_CACHE_MAX_ENTRIES + 2);
  });
});
