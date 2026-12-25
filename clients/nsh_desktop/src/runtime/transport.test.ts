import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import {
  PREETD_IPC_NOT_WIRED_ERROR,
  createDevBridgeTransport,
  createPreetdTransportSkeleton,
  type PlaybackTransport,
} from "./transport";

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

beforeEach(() => {
  calls = [];
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("createDevBridgeTransport", () => {
  it("reports kind as dev_bridge", () => {
    const transport: PlaybackTransport = createDevBridgeTransport();
    expect(transport.kind).toBe("dev_bridge");
  });

  it("checkHealth returns ok when bridge is healthy and honest error when offline", async () => {
    const transport = createDevBridgeTransport();

    mockFetch(() => jsonResponse({ ok: true, backend: "mpv" }));
    expect(await transport.checkHealth()).toEqual({ ok: true, backend: "mpv" });

    mockFetch(() => {
      throw new Error("ECONNREFUSED");
    });
    expect(await transport.checkHealth()).toEqual({
      ok: false,
      backend: "none",
      error: "media_bridge_offline",
    });
  });

  it("play forwards audioUrl, volumePct, startMs, and hlsManifestUrl", async () => {
    const transport = createDevBridgeTransport();

    mockFetch(() => jsonResponse({ ok: true, backend: "mpv" }));
    const res = await transport.play(
      "https://example.com/audio.mp4",
      85,
      12_500,
      "https://example.com/master.m3u8"
    );
    expect(res).toEqual({ ok: true, backend: "mpv" });
    expect(calls[0]?.url).toBe(`${BRIDGE_URL}/play`);
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      url: "https://example.com/audio.mp4",
      volumePct: 85,
      startMs: 12_500,
      hlsManifestUrl: "https://example.com/master.m3u8",
    });
  });

  it("play surfaces honest typed error strings and redacts secrets", async () => {
    const transport = createDevBridgeTransport();

    mockFetch(() =>
      jsonResponse(
        {
          ok: false,
          error: "failed https://media.example/stream?sig=secret&pot=abc",
        },
        502
      )
    );
    const res = await transport.play("https://example.com/audio.mp4", 100);
    expect(res.ok).toBe(false);
    expect(res.backend).toBe("none");
    expect(res.error).toBe("failed [redacted-url]");
  });

  it("pause, resume, seek, and setVolume call corresponding bridge endpoints", async () => {
    const transport = createDevBridgeTransport();
    mockFetch(() => jsonResponse({ ok: true }));

    expect(await transport.pause()).toEqual({ ok: true });
    expect(await transport.resume()).toEqual({ ok: true });
    expect(await transport.seek(42_000)).toEqual({ ok: true });
    expect(await transport.setVolume(150)).toEqual({ ok: true });

    expect(calls.map((c) => c.url)).toEqual([
      `${BRIDGE_URL}/pause`,
      `${BRIDGE_URL}/resume`,
      `${BRIDGE_URL}/seek`,
      `${BRIDGE_URL}/volume`,
    ]);
  });

  it("pause, resume, seek, and setVolume propagate bridge failures with redacted errors", async () => {
    const transport = createDevBridgeTransport();

    mockFetch(() =>
      jsonResponse({ ok: false, error: "pause denied token=supersecret" }, 502)
    );
    const pauseRes = await transport.pause();
    expect(pauseRes.ok).toBe(false);
    expect(pauseRes.error).not.toContain("supersecret");
    expect(pauseRes.error).toContain("[redacted]");

    mockFetch(() =>
      jsonResponse({ ok: false, error: "resume failed SAPISID=abc123" }, 500)
    );
    const resumeRes = await transport.resume();
    expect(resumeRes.ok).toBe(false);
    expect(resumeRes.error).not.toContain("abc123");
    expect(resumeRes.error).toContain("[redacted]");

    mockFetch(() =>
      jsonResponse({ ok: false, error: "seek failed https://media.example/s?pot=xyz" }, 409)
    );
    const seekRes = await transport.seek(12_345);
    expect(seekRes.ok).toBe(false);
    expect(seekRes.error).not.toContain("xyz");
    expect(seekRes.error).toContain("seek failed");

    mockFetch(() =>
      jsonResponse({ ok: false, error: "volume failed cookie=SID=rawvalue" }, 503)
    );
    const volRes = await transport.setVolume(75);
    expect(volRes.ok).toBe(false);
    expect(volRes.error).not.toContain("rawvalue");
    expect(volRes.error).toContain("[redacted]");
  });

  it("getStatus returns status when reachable and honest error when unavailable", async () => {
    const transport = createDevBridgeTransport();

    mockFetch(() =>
      jsonResponse({
        playing: true,
        paused: false,
        positionMs: 9000,
        volumePct: 95,
        backend: "ffplay",
      })
    );
    expect(await transport.getStatus()).toEqual({
      ok: true,
      status: {
        playing: true,
        paused: false,
        positionMs: 9000,
        volumePct: 95,
        backend: "ffplay",
        ended: false,
        lastError: null,
      },
    });

    mockFetch(() => jsonResponse({}, 503));
    expect(await transport.getStatus()).toEqual({
      ok: false,
      status: null,
      error: "media_bridge_status_unavailable",
    });
  });

  it("search returns tracks on success and honest redacted error on failure", async () => {
    const transport = createDevBridgeTransport();

    mockFetch(() => jsonResponse({}, 500));
    const failed = await transport.search("kesariya");
    expect(failed.ok).toBe(false);
    expect(failed.data).toEqual([]);
    expect(failed.error).toContain("HTTP 500");

    mockFetch(() =>
      jsonResponse({
        contents: {
          musicResponsiveListItemRenderer: {
            playlistItemData: { videoId: "abcdefghijk" },
            flexColumns: [
              { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: "Test Song" }] } } },
              {
                musicResponsiveListItemFlexColumnRenderer: {
                  text: { runs: [{ text: "Song • Test Artist • 3:21" }] },
                },
              },
            ],
          },
        },
      })
    );
    const ok = await transport.search("test");
    expect(ok.ok).toBe(true);
    expect(ok.data).toHaveLength(1);
    expect(ok.data[0]?.videoId).toBe("abcdefghijk");
  });

  it("explore, getUpNext, getStreamInfo, and getLyrics return honest results", async () => {
    const transport = createDevBridgeTransport();

    mockFetch(() => jsonResponse({}, 500));
    const exploreFail = await transport.explore();
    expect(exploreFail.ok).toBe(false);
    expect(exploreFail.data).toEqual([]);
    expect(exploreFail.error).toContain("HTTP 500");

    mockFetch(() => jsonResponse({}, 500));
    const upNextFail = await transport.getUpNext("abcdefghijk");
    expect(upNextFail.ok).toBe(false);
    expect(upNextFail.data).toEqual([]);
    expect(upNextFail.error).toContain("HTTP 500");

    const invalidStream = await transport.getStreamInfo("bad");
    expect(invalidStream.ok).toBe(false);
    expect(invalidStream.error).toBe("Invalid videoId");

    mockFetch(() => jsonResponse({}, 404));
    const missingLyrics = await transport.getLyrics({ title: "No Such Song" });
    expect(missingLyrics.ok).toBe(false);
    expect(missingLyrics.source).toBe("none");
    expect(missingLyrics.error).toBe("lyrics_unavailable");
  });
});

describe("createPreetdTransportSkeleton", () => {
  it("reports preetd_ipc_not_wired_yet and ok: false for every method without network calls", async () => {
    mockFetch(() => {
      throw new Error("should not call fetch");
    });

    const transport: PlaybackTransport = createPreetdTransportSkeleton();
    expect(transport.kind).toBe("preetd");

    expect(await transport.checkHealth()).toEqual({
      ok: false,
      backend: "none",
      error: PREETD_IPC_NOT_WIRED_ERROR,
    });
    expect(await transport.play("https://example.com/audio.mp4", 100)).toEqual({
      ok: false,
      backend: "none",
      error: PREETD_IPC_NOT_WIRED_ERROR,
    });
    expect(await transport.pause()).toEqual({ ok: false, error: PREETD_IPC_NOT_WIRED_ERROR });
    expect(await transport.resume()).toEqual({ ok: false, error: PREETD_IPC_NOT_WIRED_ERROR });
    expect(await transport.seek(1000)).toEqual({ ok: false, error: PREETD_IPC_NOT_WIRED_ERROR });
    expect(await transport.setVolume(80)).toEqual({ ok: false, error: PREETD_IPC_NOT_WIRED_ERROR });
    expect(await transport.getStatus()).toEqual({
      ok: false,
      status: null,
      error: PREETD_IPC_NOT_WIRED_ERROR,
    });
    expect(await transport.search("q")).toEqual({
      ok: false,
      data: [],
      error: PREETD_IPC_NOT_WIRED_ERROR,
    });
    expect(await transport.explore()).toEqual({
      ok: false,
      data: [],
      error: PREETD_IPC_NOT_WIRED_ERROR,
    });
    expect(await transport.getUpNext("abcdefghijk")).toEqual({
      ok: false,
      data: [],
      error: PREETD_IPC_NOT_WIRED_ERROR,
    });
    expect(await transport.getStreamInfo("abcdefghijk")).toMatchObject({
      ok: false,
      videoId: "abcdefghijk",
      audioUrl: "",
      error: PREETD_IPC_NOT_WIRED_ERROR,
    });
    expect(await transport.getLyrics({ title: "Song" })).toEqual({
      ok: false,
      source: "none",
      synced: false,
      lines: [],
      plainText: "",
      error: PREETD_IPC_NOT_WIRED_ERROR,
    });

    expect(calls).toHaveLength(0);
  });

  it("treats blank or non-string socketPath as unconfigured", async () => {
    for (const candidate of ["   ", "", undefined, null, 42, {}]) {
      const transport = createPreetdTransportSkeleton(candidate as unknown as string | undefined);
      expect(await transport.pause()).toEqual({ ok: false, error: PREETD_IPC_NOT_WIRED_ERROR });
      expect(await transport.getStatus()).toEqual({
        ok: false,
        status: null,
        error: PREETD_IPC_NOT_WIRED_ERROR,
      });
    }
  });

  it("redacts secret-looking material in a configured socketPath but keeps the code prefix", async () => {
    const transport = createPreetdTransportSkeleton("/tmp/token=abc.sock");
    const res = await transport.checkHealth();
    expect(res.ok).toBe(false);
    expect(res.error?.startsWith(`${PREETD_IPC_NOT_WIRED_ERROR}: `)).toBe(true);
    expect(res.error).not.toContain("abc.sock");
    expect(res.error).toContain("[redacted]");
  });

  it("surfaces the same configured-socket error string across every method", async () => {
    const transport = createPreetdTransportSkeleton("  /tmp/preetd.sock  ");
    const errors = [
      (await transport.checkHealth()).error,
      (await transport.play("https://example.com/a.mp4", 50)).error,
      (await transport.pause()).error,
      (await transport.resume()).error,
      (await transport.seek(1)).error,
      (await transport.setVolume(1)).error,
      (await transport.getStatus()).error,
      (await transport.search("q")).error,
      (await transport.explore()).error,
      (await transport.getUpNext("abcdefghijk")).error,
      (await transport.getStreamInfo("abcdefghijk")).error,
      (await transport.getLyrics({ title: "Song" })).error,
    ];
    expect(new Set(errors).size).toBe(1);
    expect(errors[0]).toBe(`${PREETD_IPC_NOT_WIRED_ERROR}: /tmp/preetd.sock`);
  });

  it("trims videoId in skeleton stream info and lyrics results stay typed", async () => {
    const transport = createPreetdTransportSkeleton();
    const info = await transport.getStreamInfo("  abcdefghijk  ");
    expect(info.videoId).toBe("abcdefghijk");
    expect(info.ok).toBe(false);
    const lyrics = await transport.getLyrics({ title: "Song" });
    expect(lyrics.ok).toBe(false);
    expect(lyrics.source).toBe("none");
    expect(lyrics.error).toBe(PREETD_IPC_NOT_WIRED_ERROR);
  });

  it("documents that a non-string videoId rejects instead of returning a typed fail row", async () => {
    const transport = createPreetdTransportSkeleton();
    await expect(transport.getStreamInfo(undefined as unknown as string)).rejects.toThrow(TypeError);
    await expect(transport.getStreamInfo(null as unknown as string)).rejects.toThrow(TypeError);
  });

  it("includes configured socketPath in the honest error string", async () => {
    const transport = createPreetdTransportSkeleton("/tmp/preetd.sock");
    expect(await transport.checkHealth()).toEqual({
      ok: false,
      backend: "none",
      error: `${PREETD_IPC_NOT_WIRED_ERROR}: /tmp/preetd.sock`,
    });
  });
});
