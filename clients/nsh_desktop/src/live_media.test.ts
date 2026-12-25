import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import {
  checkMediaBridge,
  getStatusLive,
  pauseLive,
  playStreamLive,
  resumeLive,
  seekLive,
  setVolumeLive,
  stopLive,
} from "./live_media";

const BRIDGE_URL = "http://127.0.0.1:18923";

interface RecordedCall {
  url: string;
  init?: RequestInit;
}

const originalFetch = globalThis.fetch;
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

function parseBody(call: RecordedCall): unknown {
  return call.init?.body ? JSON.parse(String(call.init.body)) : undefined;
}

beforeEach(() => {
  calls = [];
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("checkMediaBridge", () => {
  it("returns ok and normalized mpv/ffplay backend", async () => {
    mockFetch(() => jsonResponse({ ok: true, backend: "mpv" }));
    expect(await checkMediaBridge()).toEqual({ ok: true, backend: "mpv" });
    expect(calls[0]?.url).toBe(`${BRIDGE_URL}/health`);
    expect(calls[0]?.init?.method).toBe("GET");

    mockFetch(() => jsonResponse({ ok: true, backend: "ffplay" }));
    expect(await checkMediaBridge()).toEqual({ ok: true, backend: "ffplay" });
  });

  it("normalizes unknown backend to none", async () => {
    mockFetch(() => jsonResponse({ ok: true, backend: "vlc" }));
    expect(await checkMediaBridge()).toEqual({ ok: true, backend: "none" });
  });

  it("returns { ok: false, backend: 'none' } on non-OK response", async () => {
    mockFetch(() => jsonResponse({ ok: true, backend: "mpv" }, 503));
    expect(await checkMediaBridge()).toEqual({ ok: false, backend: "none" });
  });

  it("returns { ok: false, backend: 'none' } when fetch throws", async () => {
    mockFetch(() => {
      throw new Error("connection refused");
    });
    expect(await checkMediaBridge()).toEqual({ ok: false, backend: "none" });
  });

  it("returns { ok: true, backend: 'none' } for non-object JSON", async () => {
    mockFetch(() => jsonResponse("ok"));
    expect(await checkMediaBridge()).toEqual({ ok: true, backend: "none" });

    mockFetch(() => jsonResponse(["mpv"]));
    expect(await checkMediaBridge()).toEqual({ ok: true, backend: "none" });

    mockFetch(() => jsonResponse(null));
    expect(await checkMediaBridge()).toEqual({ ok: true, backend: "none" });
  });
});

describe("playStreamLive", () => {
  it("rejects empty or whitespace URL without calling fetch", async () => {
    mockFetch(() => jsonResponse({ ok: true, backend: "mpv" }));
    expect(await playStreamLive("", 100)).toEqual({
      ok: false,
      backend: "none",
      error: "Missing stream URL",
    });
    expect(await playStreamLive("   \t\n  ", 80)).toEqual({
      ok: false,
      backend: "none",
      error: "Missing stream URL",
    });
    expect(calls).toHaveLength(0);
  });

  it("forwards trimmed hlsManifestUrl when non-empty and omits when blank", async () => {
    mockFetch(() => jsonResponse({ ok: true, backend: "mpv" }));
    const res1 = await playStreamLive("  https://example.com/audio.webm  ", 75, 1200, "  https://example.com/master.m3u8  ");
    expect(res1).toEqual({ ok: true, backend: "mpv" });
    expect(calls[0]?.url).toBe(`${BRIDGE_URL}/play`);
    expect(calls[0]?.init?.method).toBe("POST");
    expect(parseBody(calls[0]!)).toEqual({
      url: "https://example.com/audio.webm",
      volumePct: 75,
      startMs: 1200,
      hlsManifestUrl: "https://example.com/master.m3u8",
    });

    await playStreamLive("https://example.com/audio.webm", 75, undefined, "   ");
    expect(parseBody(calls[1]!)).toEqual({
      url: "https://example.com/audio.webm",
      volumePct: 75,
    });
    expect("hlsManifestUrl" in (parseBody(calls[1]!) as Record<string, unknown>)).toBe(false);
  });

  it("allows empty url when hlsManifestUrl is non-empty and forwards optional trimmed userAgent", async () => {
    mockFetch(() => jsonResponse({ ok: true, backend: "mpv" }));
    const res = await playStreamLive(
      "   ",
      80,
      undefined,
      "  https://example.com/master.m3u8  ",
      "  CustomUA/1.0  "
    );
    expect(res).toEqual({ ok: true, backend: "mpv" });
    expect(parseBody(calls[0]!)).toEqual({
      url: "",
      volumePct: 80,
      hlsManifestUrl: "https://example.com/master.m3u8",
      userAgent: "CustomUA/1.0",
    });

    await playStreamLive("https://example.com/audio.m4a", 90, undefined, undefined, "   ");
    const body2 = parseBody(calls[1]!) as Record<string, unknown>;
    expect(body2).toEqual({
      url: "https://example.com/audio.m4a",
      volumePct: 90,
    });
    expect("userAgent" in body2).toBe(false);
  });

  it("clamps volumePct and handles startMs rounding/omission", async () => {
    mockFetch(() => jsonResponse({ ok: true, backend: "mpv" }));

    await playStreamLive("https://example.com/a", -10, 0);
    expect(parseBody(calls[0]!)).toEqual({ url: "https://example.com/a", volumePct: 0 });

    await playStreamLive("https://example.com/b", 250, -500);
    expect(parseBody(calls[1]!)).toEqual({ url: "https://example.com/b", volumePct: 200 });

    await playStreamLive("https://example.com/c", Number.NaN, 1234.6);
    expect(parseBody(calls[2]!)).toEqual({
      url: "https://example.com/c",
      volumePct: 100,
      startMs: 1235,
    });
  });

  it("surfaces server error on non-OK or ok:false response", async () => {
    mockFetch(() => jsonResponse({ ok: false, error: "  backend failed  " }, 500));
    expect(await playStreamLive("https://example.com/a", 100)).toEqual({
      ok: false,
      backend: "none",
      error: "backend failed",
    });

    mockFetch(() => jsonResponse({ ok: false, error: "unsupported codec" }, 200));
    expect(await playStreamLive("https://example.com/a", 100)).toEqual({
      ok: false,
      backend: "none",
      error: "unsupported codec",
    });

    mockFetch(() => jsonResponse({}, 502));
    expect(await playStreamLive("https://example.com/a", 100)).toEqual({
      ok: false,
      backend: "none",
      error: "Media bridge error (HTTP 502)",
    });
  });

  it("returns 'Media bridge offline' when fetch throws", async () => {
    mockFetch(() => {
      throw new Error("ECONNREFUSED");
    });
    expect(await playStreamLive("https://example.com/a", 100)).toEqual({
      ok: false,
      backend: "none",
      error: "Media bridge offline",
    });
  });
});

describe("getStatusLive", () => {
  it("parses status fields, clamps positionMs and volumePct, and normalizes backend", async () => {
    mockFetch(() =>
      jsonResponse({
        playing: true,
        paused: false,
        ended: true,
        positionMs: 4321.4,
        volumePct: 240,
        backend: "nsh",
        lastError: "minor glitch",
      })
    );
    expect(await getStatusLive()).toEqual({
      playing: true,
      paused: false,
      ended: true,
      positionMs: 4321,
      volumePct: 200,
      backend: "nsh",
      lastError: "minor glitch",
    });
    expect(calls[0]?.url).toBe(`${BRIDGE_URL}/status`);
    expect(calls[0]?.init?.method).toBe("GET");

    mockFetch(() =>
      jsonResponse({
        playing: false,
        paused: true,
        ended: false,
        positionMs: -100,
        volumePct: -20,
        backend: "unknown",
        lastError: 123,
      })
    );
    expect(await getStatusLive()).toEqual({
      playing: false,
      paused: true,
      ended: false,
      positionMs: 0,
      volumePct: 0,
      backend: "none",
      lastError: null,
    });
  });

  it("accepts mpv, ffplay, nsh backends", async () => {
    for (const backend of ["mpv", "ffplay", "nsh"] as const) {
      mockFetch(() => jsonResponse({ backend }));
      const status = await getStatusLive();
      expect(status?.backend).toBe(backend);
    }
  });

  it("returns null on non-OK response or thrown error", async () => {
    mockFetch(() => jsonResponse({ playing: true }, 500));
    expect(await getStatusLive()).toBeNull();

    mockFetch(() => {
      throw new Error("offline");
    });
    expect(await getStatusLive()).toBeNull();
  });
});

describe("playback control endpoints", () => {
  it("pauseLive, resumeLive, stopLive POST to expected paths with empty JSON body", async () => {
    mockFetch(() => jsonResponse({ ok: true }));

    expect(await pauseLive()).toEqual({ ok: true });
    expect(await resumeLive()).toEqual({ ok: true });
    await stopLive();

    expect(calls).toHaveLength(3);
    expect(calls[0]?.url).toBe(`${BRIDGE_URL}/pause`);
    expect(calls[1]?.url).toBe(`${BRIDGE_URL}/resume`);
    expect(calls[2]?.url).toBe(`${BRIDGE_URL}/stop`);
    for (const call of calls) {
      expect(call.init?.method).toBe("POST");
      expect(parseBody(call)).toEqual({});
    }
  });

  it("setVolumeLive POSTs clamped volumePct to /volume and returns { ok: true }", async () => {
    mockFetch(() => jsonResponse({ ok: true }));

    expect(await setVolumeLive(-5)).toEqual({ ok: true });
    expect(await setVolumeLive(250)).toEqual({ ok: true });
    expect(await setVolumeLive(Number.NaN)).toEqual({ ok: true });
    expect(await setVolumeLive(64.6)).toEqual({ ok: true });

    expect(calls.map((c) => c.url)).toEqual([
      `${BRIDGE_URL}/volume`,
      `${BRIDGE_URL}/volume`,
      `${BRIDGE_URL}/volume`,
      `${BRIDGE_URL}/volume`,
    ]);
    expect(calls.map(parseBody)).toEqual([
      { volumePct: 0 },
      { volumePct: 200 },
      { volumePct: 100 },
      { volumePct: 65 },
    ]);
  });

  it("seekLive POSTs clamped positionMs to /seek and returns { ok: true }", async () => {
    mockFetch(() => jsonResponse({ ok: true }));

    expect(await seekLive(-50)).toEqual({ ok: true });
    expect(await seekLive(Number.POSITIVE_INFINITY)).toEqual({ ok: true });
    expect(await seekLive(9876.5)).toEqual({ ok: true });

    expect(calls.map((c) => c.url)).toEqual([
      `${BRIDGE_URL}/seek`,
      `${BRIDGE_URL}/seek`,
      `${BRIDGE_URL}/seek`,
    ]);
    expect(calls.map(parseBody)).toEqual([
      { positionMs: 0 },
      { positionMs: 0 },
      { positionMs: 9877 },
    ]);
  });

  it("returns { ok: false, error } on HTTP errors for pause, resume, seek, and setVolume", async () => {
    const actions = [
      () => pauseLive(),
      () => resumeLive(),
      () => seekLive(1500),
      () => setVolumeLive(80),
    ];

    mockFetch(() => jsonResponse({}, 503));
    for (const action of actions) {
      expect(await action()).toEqual({
        ok: false,
        error: "Media bridge error (HTTP 503)",
      });
    }

    mockFetch(() => new Response("internal failure", { status: 500 }));
    for (const action of actions) {
      expect(await action()).toEqual({
        ok: false,
        error: "Media bridge error (HTTP 500)",
      });
    }
  });

  it("returns { ok: false, error: 'Media bridge offline' } on network failure without throwing", async () => {
    mockFetch(() => {
      throw new Error("ECONNREFUSED http://127.0.0.1:18923/secret?token=abc");
    });

    expect(await pauseLive()).toEqual({ ok: false, error: "Media bridge offline" });
    expect(await resumeLive()).toEqual({ ok: false, error: "Media bridge offline" });
    expect(await seekLive(2000)).toEqual({ ok: false, error: "Media bridge offline" });
    expect(await setVolumeLive(50)).toEqual({ ok: false, error: "Media bridge offline" });
  });

  it("redacts URLs and tokens from server error strings on ok:false or non-OK responses", async () => {
    mockFetch(() =>
      jsonResponse(
        {
          ok: false,
          error:
            "failed https://rr1---sn.googlevideo.com/videoplayback?sig=SECRET123&pot=POT456 token=TOK789 Bearer BEARER000",
        },
        502
      )
    );

    const results = [
      await pauseLive(),
      await resumeLive(),
      await seekLive(1000),
      await setVolumeLive(40),
    ];

    for (const res of results) {
      expect(res.ok).toBe(false);
      expect(res.error).toBe(
        "failed [redacted-url] token=[redacted] Bearer [redacted]"
      );
      expect(res.error).not.toContain("googlevideo.com");
      expect(res.error).not.toContain("SECRET123");
      expect(res.error).not.toContain("POT456");
      expect(res.error).not.toContain("TOK789");
      expect(res.error).not.toContain("BEARER000");
    }
  });
});

describe("DS-2 audit: stopLive edge cases", () => {
  it("resolves undefined and discards HTTP error / ok:false / offline failures", async () => {
    mockFetch(() => jsonResponse({ ok: false, error: "player busy" }, 500));
    await expect(stopLive()).resolves.toBeUndefined();

    mockFetch(() => new Response("boom", { status: 503 }));
    await expect(stopLive()).resolves.toBeUndefined();

    mockFetch(() => {
      throw new Error("ECONNREFUSED");
    });
    await expect(stopLive()).resolves.toBeUndefined();
  });
});

describe("DS-2 audit: redactErrorText gaps", () => {
  const errorOf = async (raw: string): Promise<string | undefined> => {
    mockFetch(() => jsonResponse({ ok: false, error: raw }, 502));
    return (await pauseLive()).error;
  };

  it("redacts quoted JSON-style keys (token=\"secret\")", async () => {
    const err = await errorOf('{"token":"SECRET1","sapisid":"SECRET2"}');
    expect(err).not.toContain("SECRET1");
    expect(err).not.toContain("SECRET2");
  });

  it("redacts full Cookie header, not just the first pair", async () => {
    const err = await errorOf("Cookie: SID=SECRET1; HSID=SECRET2; SAPISID=SECRET3");
    expect(err).not.toContain("SECRET1");
    expect(err).not.toContain("SECRET2");
    expect(err).not.toContain("SECRET3");
  });

  it("redacts SAPISIDHASH / __Secure-3PSAPISID / SID / HSID", async () => {
    const err = await errorOf(
      "SAPISIDHASH=SECRET1 __Secure-3PSAPISID=SECRET2 SID=SECRET3 HSID=SECRET4 client_secret=SECRET5"
    );
    expect(err).not.toContain("SECRET1");
    expect(err).not.toContain("SECRET2");
    expect(err).not.toContain("SECRET3");
    expect(err).not.toContain("SECRET4");
    expect(err).not.toContain("SECRET5");
  });

  it("redacts Basic auth credentials", async () => {
    const err = await errorOf("Authorization: Basic U0VDUkVU");
    expect(err).not.toContain("U0VDUkVU");
  });

  it("redacts quoted values containing spaces", async () => {
    const err = await errorOf('token="SECRET VALUE"');
    expect(err).not.toContain("VALUE");
  });

  it("playStreamLive error path also redacts", async () => {
    mockFetch(() =>
      jsonResponse({ ok: false, error: "https://rr1.googlevideo.com/v?token=SECRET" }, 500)
    );
    const res = await playStreamLive("https://example.com/a", 100);
    expect(res.error).not.toContain("googlevideo.com");
    expect(res.error).not.toContain("SECRET");
  });

  it("getStatusLive lastError is redacted", async () => {
    mockFetch(() => jsonResponse({ lastError: "Bearer SECRETTOKEN https://x.test/?sig=SECRET" }));
    const st = await getStatusLive();
    expect(st?.lastError).not.toContain("SECRETTOKEN");
  });
});
