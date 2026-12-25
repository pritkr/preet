import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import {
  fetchAuthStatus,
  importAuthCookies,
  redactClientAuthError,
  refreshAuthSession,
  signOutAuth,
  switchAuthChannel,
  type SanitizedAuthStatus,
} from "./auth_client";

const BRIDGE_URL = "http://127.0.0.1:18923";
const originalFetch = globalThis.fetch;

interface RecordedCall {
  url: string;
  init?: RequestInit;
}

let calls: RecordedCall[] = [];

function mockFetch(impl: (url: string, init?: RequestInit) => Promise<Response> | Response): void {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({ url, init });
    return await impl(url, init);
  }) as typeof fetch;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function malformedJsonResponse(status = 200): Response {
  return new Response("{not valid json", {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const sampleStatus: SanitizedAuthStatus = {
  mode: "authenticated",
  health: "ok",
  accountName: "Aashish",
  handle: "@aashish",
  avatarUrl: "https://lh3.googleusercontent.com/a/avatar123",
  lastVerifiedMs: 1_700_000_000_000,
  channels: [
    {
      name: "Aashish",
      handle: "@aashish",
      avatarUrl: "https://lh3.googleusercontent.com/a/avatar123",
      dataSyncId: "1234567890||",
      active: true,
    },
    {
      name: "Preet Music",
      dataSyncId: "9876543210||",
      active: false,
    },
  ],
};

beforeEach(() => {
  calls = [];
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("redactClientAuthError", () => {
  it("strips URLs, cookies, SAPISID, SAPISIDHASH, tokens, and quotes idempotently", () => {
    const samples = [
      "failed https://music.youtube.com/youtubei/v1/account?SAPISID=secret123&pot=abc",
      "Cookie: SID=rawsid; __Secure-3PAPISID=raw3p; SAPISID=rawsapisid",
      "Set-Cookie: LOGIN_INFO=supersecret; Path=/; HttpOnly",
      "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig",
      "Auth SAPISIDHASH 1700000000_abcdef0123456789abcdef0123456789",
      `bad header SAPISID="quote_secret" token='single_secret'`,
      "SAPISID leaked in plain message",
    ];

    for (const input of samples) {
      const once = redactClientAuthError(input);
      const twice = redactClientAuthError(once);
      expect(twice).toBe(once);
      expect(once).not.toContain("secret123");
      expect(once).not.toContain("rawsid");
      expect(once).not.toContain("raw3p");
      expect(once).not.toContain("rawsapisid");
      expect(once).not.toContain("supersecret");
      expect(once).not.toContain("eyJhbGciOiJIUzI1NiJ9");
      expect(once).not.toContain("abcdef0123456789");
      expect(once).not.toContain("quote_secret");
      expect(once).not.toContain("single_secret");
      expect(once).not.toContain("https://");
      expect(once).not.toContain('"');
      expect(once).not.toContain("'");
      expect(once).toContain("[redacted]");
    }
  });

  it("redacts quoted JSON-style secret keys and unquoted cookie= pairs idempotently", () => {
    const samples = [
      '{"token":"json_tok_secret","sapisid":"json_sapisid_secret","cookie":"SID=j_sid; NID=j_nid"}',
      "cookie=SID=rawsid; NID=rawnid; YSC=rawysc",
      "Authorization: Bearer tok_bearer_123",
      "Authorization: Basic dXNlcjpwYXNz",
    ];

    for (const input of samples) {
      const once = redactClientAuthError(input);
      const twice = redactClientAuthError(once);
      expect(twice).toBe(once);
      expect(once).not.toContain("json_tok_secret");
      expect(once).not.toContain("json_sapisid_secret");
      expect(once).not.toContain("j_sid");
      expect(once).not.toContain("j_nid");
      expect(once).not.toContain("rawsid");
      expect(once).not.toContain("rawnid");
      expect(once).not.toContain("rawysc");
      expect(once).not.toContain("tok_bearer_123");
      expect(once).not.toContain("dXNlcjpwYXNz");
      expect(once).toContain("[redacted]");
    }
  });

  it("handles non-string inputs safely", () => {
    expect(redactClientAuthError(null as unknown as string)).toBe("");
    expect(redactClientAuthError(undefined as unknown as string)).toBe("");
  });
});

describe("bridge timeout handling", () => {
  it("passes an AbortSignal and fails cleanly as offline when a stalled fetch times out", async () => {
    const origSetTimeout = globalThis.setTimeout;
    globalThis.setTimeout = ((fn: () => void) => {
      queueMicrotask(fn);
      return 1 as unknown as ReturnType<typeof setTimeout>;
    }) as typeof setTimeout;

    try {
      mockFetch((_url, init) => {
        expect(init?.signal).toBeInstanceOf(AbortSignal);
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("The operation was aborted.", "AbortError"));
          });
        });
      });

      expect(await fetchAuthStatus()).toBeNull();
      expect(await refreshAuthSession()).toEqual({
        ok: false,
        error: "Auth bridge offline",
        code: "offline",
      });
    } finally {
      globalThis.setTimeout = origSetTimeout;
    }
  });
});

describe("fetchAuthStatus", () => {
  it("calls GET /auth/status and sanitizes extra secret fields", async () => {
    mockFetch(() =>
      jsonResponse({
        ...sampleStatus,
        cookies: "SID=should_never_leak",
        sapisid: "secret_value",
        rawHeaders: { Authorization: "SAPISIDHASH deadbeef" },
        channels: [
          ...sampleStatus.channels,
          { name: "Broken", active: true }, // missing dataSyncId -> dropped
          {
            name: "BadAvatar",
            dataSyncId: "bad-avatar",
            active: false,
            avatarUrl: "https://example.com/pic?token=secret",
          },
        ],
      })
    );

    const status = await fetchAuthStatus();
    expect(calls[0]?.url).toBe(`${BRIDGE_URL}/auth/status`);
    expect(calls[0]?.init?.method).toBe("GET");
    expect(status).toEqual({
      ...sampleStatus,
      channels: [
        ...sampleStatus.channels,
        { name: "BadAvatar", dataSyncId: "bad-avatar", active: false },
      ],
    });
    expect(JSON.stringify(status)).not.toContain("should_never_leak");
    expect(JSON.stringify(status)).not.toContain("secret_value");
    expect(JSON.stringify(status)).not.toContain("deadbeef");
  });

  it("returns null on offline bridge, non-OK HTTP, or malformed JSON", async () => {
    mockFetch(() => {
      throw new Error("ECONNREFUSED");
    });
    expect(await fetchAuthStatus()).toBeNull();

    mockFetch(() => jsonResponse({ error: "nope" }, 503));
    expect(await fetchAuthStatus()).toBeNull();

    mockFetch(() => malformedJsonResponse(200));
    expect(await fetchAuthStatus()).toBeNull();

    mockFetch(() => jsonResponse({ mode: "bogus", health: "unknown" }));
    expect(await fetchAuthStatus()).toBeNull();
  });
});

describe("importAuthCookies", () => {
  it("rejects empty payload and invalid kind locally without calling fetch", async () => {
    mockFetch(() => {
      throw new Error("should not be called");
    });

    const empty = await importAuthCookies("raw_cookie", "   \n  ");
    expect(empty).toEqual({
      ok: false,
      error: "Cookie payload is empty",
      code: "missing_cookies",
    });

    const badKind = await importAuthCookies("bogus" as "json", "SID=abc");
    expect(badKind).toEqual({
      ok: false,
      error: "Invalid cookie import kind",
      code: "malformed",
    });

    expect(calls).toHaveLength(0);
  });

  it("posts valid payload to POST /auth/import and returns sanitized status", async () => {
    mockFetch(() => jsonResponse({ ok: true, status: sampleStatus }));

    const result = await importAuthCookies("raw_cookie", "SID=abc; SAPISID=xyz");
    expect(calls[0]?.url).toBe(`${BRIDGE_URL}/auth/import`);
    expect(calls[0]?.init?.method).toBe("POST");
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      kind: "raw_cookie",
      payload: "SID=abc; SAPISID=xyz",
    });
    expect(result).toEqual({ ok: true, status: sampleStatus });
  });

  it("never echoes payload or SAPISID in bridge errors", async () => {
    const rawPayload = "SID=topsecret123; SAPISID=sapisidsecret456";
    mockFetch(() =>
      jsonResponse(
        {
          ok: false,
          error: `failed parsing "${rawPayload}" SAPISID=sapisidsecret456`,
        },
        400
      )
    );

    const result = await importAuthCookies("raw_cookie", rawPayload);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe("malformed");
      expect(result.error).not.toContain("topsecret123");
      expect(result.error).not.toContain("sapisidsecret456");
      expect(result.error).not.toContain('"');
      expect(result.error).toContain("[redacted]");
    }
  });

  it("handles offline bridge and malformed JSON", async () => {
    mockFetch(() => {
      throw new Error("ECONNREFUSED");
    });
    expect(await importAuthCookies("json", "[]")).toEqual({
      ok: false,
      error: "Auth bridge offline",
      code: "offline",
    });

    mockFetch(() => malformedJsonResponse(200));
    expect(await importAuthCookies("netscape_file", ".youtube.com\tTRUE")).toEqual({
      ok: false,
      error: "Malformed auth bridge response",
      code: "malformed",
    });
  });
});

describe("refreshAuthSession, switchAuthChannel, and signOutAuth", () => {
  it("refreshAuthSession calls POST /auth/refresh and handles expired errors", async () => {
    mockFetch(() => jsonResponse({ ok: true, status: sampleStatus }));
    expect(await refreshAuthSession()).toEqual({ ok: true, status: sampleStatus });
    expect(calls[0]?.url).toBe(`${BRIDGE_URL}/auth/refresh`);
    expect(calls[0]?.init?.method).toBe("POST");

    mockFetch(() =>
      jsonResponse({ ok: false, error: "Session expired SAPISIDHASH 123_abc" }, 401)
    );
    const failed = await refreshAuthSession();
    expect(failed.ok).toBe(false);
    if (!failed.ok) {
      expect(failed.code).toBe("expired");
      expect(failed.error).not.toContain("123_abc");
      expect(failed.error).toContain("[redacted]");
    }
  });

  it("switchAuthChannel validates non-empty dataSyncId and calls POST /auth/switch-channel", async () => {
    mockFetch(() => jsonResponse({ ok: true, status: sampleStatus }));

    const missing = await switchAuthChannel("   ");
    expect(missing).toEqual({
      ok: false,
      error: "Missing channel identifier",
      code: "malformed",
    });
    expect(calls).toHaveLength(0);

    const ok = await switchAuthChannel("  9876543210||  ");
    expect(ok).toEqual({ ok: true, status: sampleStatus });
    expect(calls[0]?.url).toBe(`${BRIDGE_URL}/auth/switch-channel`);
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ dataSyncId: "9876543210||" });
  });

  it("signOutAuth calls POST /auth/signout and returns anonymous status", async () => {
    const anonStatus: SanitizedAuthStatus = {
      mode: "anonymous",
      health: "anonymous",
      channels: [],
    };
    mockFetch(() => jsonResponse({ ok: true, status: anonStatus }));

    const result = await signOutAuth();
    expect(calls[0]?.url).toBe(`${BRIDGE_URL}/auth/signout`);
    expect(calls[0]?.init?.method).toBe("POST");
    expect(result).toEqual({ ok: true, status: anonStatus });
  });

  it("handles offline bridge and malformed JSON across session actions", async () => {
    mockFetch(() => {
      throw new Error("network down");
    });
    expect((await refreshAuthSession()).ok).toBe(false);
    expect((await switchAuthChannel("123")).ok).toBe(false);
    expect((await signOutAuth()).ok).toBe(false);

    mockFetch(() => malformedJsonResponse(500));
    const r = await signOutAuth();
    expect(r).toEqual({
      ok: false,
      error: "Malformed auth bridge response",
      code: "malformed",
    });
  });
});
