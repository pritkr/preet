import { describe, expect, it } from "bun:test";
import {
  createMediaService,
  MediaServiceError,
  withOfflineFallback,
  type MediaControlCommand,
  type NowPlayingMetadata,
} from "./media_service";

interface RecordedCall {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
  signal?: AbortSignal | null;
}

function makeFetch(handler: (call: RecordedCall) => Response | Promise<Response>) {
  const calls: RecordedCall[] = [];
  const fetchImpl = (async (input: unknown, init?: RequestInit) => {
    const headers: Record<string, string> = {};
    const rawHeaders = init?.headers as Record<string, string> | undefined;
    if (rawHeaders) {
      for (const key of Object.keys(rawHeaders)) headers[key] = String(rawHeaders[key]);
    }
    let body: unknown = undefined;
    if (typeof init?.body === "string") {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }
    const call: RecordedCall = {
      url: String(input),
      method: init?.method ?? "GET",
      headers,
      body,
      signal: init?.signal ?? null,
    };
    calls.push(call);
    return handler(call);
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function captureError(run: () => Promise<unknown>): Promise<MediaServiceError> {
  try {
    await run();
  } catch (err) {
    expect(err).toBeInstanceOf(MediaServiceError);
    return err as MediaServiceError;
  }
  throw new Error("expected rejection");
}

describe("media_service", () => {
  it("injects bearer auth + JSON Accept and validates loopback baseUrl/paths", async () => {
    const { fetchImpl, calls } = makeFetch(() => json({ ok: true }));
    const media = createMediaService({
      baseUrl: "http://127.0.0.1:19999",
      token: "tok_123",
      fetchImpl,
    });
    expect(media.hasToken).toBe(true);
    await media.request("/status", { method: "GET" });
    const call = calls[0]!;
    expect(call.url).toBe("http://127.0.0.1:19999/status");
    expect(call.headers.Authorization).toBe("Bearer tok_123");
    expect(call.headers.Accept).toBe("application/json");
    expect(call.headers["Content-Type"]).toBeUndefined();

    await media.request("/seek", { method: "POST", body: JSON.stringify({ positionMs: 1 }) });
    expect(calls[1]?.headers["Content-Type"]).toBe("application/json");

    const noTokenFetch = makeFetch(() => json({ ok: true }));
    const noToken = createMediaService({
      baseUrl: "http://127.0.0.1:19999",
      token: "",
      fetchImpl: noTokenFetch.fetchImpl,
    });
    expect(noToken.hasToken).toBe(false);
    await noToken.request("/status");
    expect(noTokenFetch.calls[0]?.headers.Authorization).toBeUndefined();
    expect(noTokenFetch.calls[0]?.headers.Accept).toBe("application/json");

    const fallbackFetch = makeFetch(() => json({ ok: true }));
    const fallback = createMediaService({
      baseUrl: "https://evil.example/api",
      token: "t",
      fetchImpl: fallbackFetch.fetchImpl,
    });
    await fallback.request("/status");
    expect(fallbackFetch.calls[0]?.url.startsWith("http://127.0.0.1:")).toBe(true);
    expect(fallbackFetch.calls[0]?.url).not.toContain("evil.example");

    for (const badPath of ["status", "https://evil.example/status", "//evil.example/status", "/bad\\path", "/bad\npath"]) {
      await expect(media.request(badPath as string)).rejects.toBeInstanceOf(MediaServiceError);
    }
  });

  it("maps status volumePct to volume and validates health/status payloads", async () => {
    const responses: Response[] = [
      json({ ok: true, backend: "mpv", bridgeEpochId: "epoch-9" }),
      json({
        bridgeEpochId: "epoch-9",
        committedQueueRev: 3,
        playing: true,
        paused: false,
        ended: false,
        positionMs: 1234.8,
        volumePct: 135,
      }),
      json({ ok: true, backend: "vlc", bridgeEpochId: "epoch-9" }),
      json({ ok: true, backend: "mpv" }),
      json(null),
      json("not-an-object"),
    ];
    const { fetchImpl } = makeFetch(() => responses.shift()!);
    const media = createMediaService({ baseUrl: "http://127.0.0.1:18923", token: "t", fetchImpl });

    const health = await media.health();
    expect(health).toEqual({ ok: true, backend: "mpv", bridgeEpochId: "epoch-9" });

    const status = await media.status();
    expect(status).toMatchObject({
      bridgeEpochId: "epoch-9",
      committedQueueRev: 3,
      playing: true,
      paused: false,
      buffering: false,
      ended: false,
      positionMs: 1235,
      durationMs: 0,
      volume: 135,
      videoId: null,
    });

    const badBackend = await captureError(() => media.health());
    expect(badBackend.code).toBe("invalid_body");
    const missingEpoch = await captureError(() => media.health());
    expect(missingEpoch.code).toBe("invalid_body");
    const nilBody = await captureError(() => media.status());
    expect(nilBody.code).toBe("invalid_body");
    const stringBody = await captureError(() => media.status());
    expect(stringBody.code).toBe("invalid_body");
  });

  it("sanitizes auth/error responses without leaking token, URLs, or cookies", async () => {
    const { fetchImpl } = makeFetch((call) => {
      if (call.url.endsWith("/status")) {
        return json(
          {
            ok: false,
            error: "bad token tok_123 at https://rr1.googlevideo.com/?sig=secret Cookie: SAPISID=xyz",
          },
          401
        );
      }
      return json({ ok: false, error: "bad" }, 400);
    });
    const media = createMediaService({ baseUrl: "http://127.0.0.1:18923", token: "tok_123", fetchImpl });
    const authErr = await captureError(() => media.status());
    expect(authErr.status).toBe(401);
    expect(authErr.code).toBe("auth");
    expect(authErr.message).not.toContain("tok_123");
    expect(authErr.message).not.toContain("googlevideo");
    expect(authErr.message).not.toContain("SAPISID");
    expect(authErr.message).not.toContain("https://");

    const bad = await captureError(() => media.request("/x", { method: "POST", body: "{}" }));
    expect(bad.status).toBe(400);
    expect(bad.code).toBe("bad_request");
  });

  it("plays audio with only the extracted User-Agent and clamps volume/startMs", async () => {
    const { fetchImpl, calls } = makeFetch(() => json({
      bridgeEpochId: "e",
      committedQueueRev: 1,
      playing: true,
      paused: false,
      ended: false,
      positionMs: 0,
      volumePct: 100,
    }));
    const media = createMediaService({ baseUrl: "http://127.0.0.1:18923", token: "session-tok", fetchImpl });
    const status = await media.play({
      streamUrl: "https://rr1.googlevideo.com/audio?id=1",
      videoId: "vid123",
      title: "Song",
      volume: 135.4,
      startMs: 4200.6,
      headers: {
        "user-agent": "PreetUA/1.0",
        Cookie: "SAPISID=leak",
        Authorization: "Bearer leak",
        "X-Other": "drop-me",
      },
    });
    expect(status.playing).toBe(true);
    const call = calls[0]!;
    expect(call.method).toBe("POST");
    expect(call.url).toBe("http://127.0.0.1:18923/play");
    expect(call.headers.Authorization).toBe("Bearer session-tok");
    expect(call.body).toEqual({
      url: "https://rr1.googlevideo.com/audio?id=1",
      videoId: "vid123",
      title: "Song",
      volumePct: 135,
      startMs: 4201,
      userAgent: "PreetUA/1.0",
    });
    const serialized = JSON.stringify(call.body);
    expect(serialized).not.toContain("SAPISID");
    expect(serialized).not.toContain("leak");
    expect(serialized).not.toContain("drop-me");
  });

  it("routes pause/resume/stop/seek/volume/prefetch and rejects malformed input", async () => {
    const { fetchImpl, calls } = makeFetch(() => json({ ok: true }));
    const media = createMediaService({ baseUrl: "http://127.0.0.1:18923", token: "t", fetchImpl });
    await media.pause();
    await media.resume();
    await media.stop();
    await media.seek(1234.6);
    await media.setVolume(250);
    await media.prefetch({ streamUrl: "https://rr1.googlevideo.com/a", videoId: "vid123" });

    expect(calls.map((c) => c.method + " " + new URL(c.url).pathname)).toEqual([
      "POST /pause",
      "POST /resume",
      "POST /stop",
      "POST /seek",
      "POST /volume",
      "POST /prefetch",
    ]);
    expect(calls[3]?.body).toEqual({ positionMs: 1235 });
    expect(calls[4]?.body).toEqual({ volumePct: 200 });
    expect(calls[5]?.body).toEqual({ url: "https://rr1.googlevideo.com/a" });
    expect(calls[0]?.body).toBeUndefined();

    await expect(media.seek(Number.NaN)).rejects.toBeInstanceOf(MediaServiceError);
    await expect(media.setVolume(Number.NaN)).rejects.toBeInstanceOf(MediaServiceError);
    await expect(media.prefetch({ streamUrl: " ", videoId: "v" })).rejects.toBeInstanceOf(MediaServiceError);
    await expect(
      media.play({ streamUrl: "", videoId: "v", title: "t" })
    ).rejects.toBeInstanceOf(MediaServiceError);
  });

  it("maps HTTP 416/502 and errors on empty/invalid JSON bodies", async () => {
    const responses: Response[] = [
      json({ ok: false, error: "range" }, 416),
      json({ ok: false, error: "upstream" }, 502),
      new Response("", { status: 200 }),
      new Response("not json", { status: 200 }),
    ];
    const { fetchImpl } = makeFetch(() => responses.shift()!);
    const media = createMediaService({ baseUrl: "http://127.0.0.1:18923", token: "t", fetchImpl });

    expect((await captureError(() => media.request("/a"))).code).toBe("range");
    expect((await captureError(() => media.request("/b"))).code).toBe("upstream");
    expect((await captureError(() => media.request("/c"))).code).toBe("empty_body");
    expect((await captureError(() => media.request("/d"))).code).toBe("invalid_json");
  });

  it("aborts with a typed timeout and honors external abort signals", async () => {
    const fetchImpl = ((_input: unknown, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const err = new Error("aborted");
          err.name = "AbortError";
          reject(err);
        });
      })) as unknown as typeof fetch;
    const media = createMediaService({
      baseUrl: "http://127.0.0.1:18923",
      token: "t",
      fetchImpl,
      timeoutMs: 20,
    });
    const timedOut = await captureError(() => media.status());
    expect(timedOut.code).toBe("timeout");
    expect(timedOut.message).not.toContain("tok");

    const controller = new AbortController();
    controller.abort();
    const aborted = await captureError(() => media.request("/status", { signal: controller.signal }));
    expect(aborted.code).toBe("aborted");
  });

  it("tracks connection state transitions and invokes onOfflineChange/onError safely", async () => {
    let failMode: "none" | "network" | "http401" = "none";
    const offlineEvents: boolean[] = [];
    const seenErrors: string[] = [];
    const { fetchImpl } = makeFetch(() => {
      if (failMode === "network") {
        throw new Error("ECONNREFUSED");
      }
      if (failMode === "http401") {
        return json({ ok: false, error: "unauthorized" }, 401);
      }
      return json({
        bridgeEpochId: "e1",
        committedQueueRev: 1,
        playing: false,
        paused: false,
        ended: false,
        positionMs: 0,
        volumePct: 100,
      });
    });

    const media = createMediaService({
      baseUrl: "http://127.0.0.1:18923",
      token: "t",
      fetchImpl,
      onOfflineChange: (offline) => {
        offlineEvents.push(offline);
        if (offlineEvents.length === 1) throw new Error("listener boom");
      },
      onError: (err) => {
        seenErrors.push(err.code);
      },
    });

    expect(media.isOffline()).toBe(false);
    expect(media.getConnectionState()).toEqual({
      online: true,
      lastErrorCode: null,
      lastSuccessAtMs: null,
      consecutiveFailures: 0,
    });

    // Two consecutive network failures trigger offline transition ONLY once.
    failMode = "network";
    expect((await captureError(() => media.status())).code).toBe("network");
    expect((await captureError(() => media.status())).code).toBe("network");
    expect(media.isOffline()).toBe(true);
    expect(offlineEvents).toEqual([true]);
    expect(media.getConnectionState().consecutiveFailures).toBe(2);
    expect(media.getConnectionState().lastErrorCode).toBe("network");

    // Defensive copy check.
    const snap = media.getConnectionState();
    snap.consecutiveFailures = 999;
    expect(media.getConnectionState().consecutiveFailures).toBe(2);

    // Recovery transitions back to online.
    failMode = "none";
    await media.status();
    expect(media.isOffline()).toBe(false);
    expect(offlineEvents).toEqual([true, false]);
    expect(media.getConnectionState().consecutiveFailures).toBe(0);
    expect(media.getConnectionState().lastErrorCode).toBeNull();
    expect(typeof media.getConnectionState().lastSuccessAtMs).toBe("number");

    // HTTP 401 records lastErrorCode and calls onError, but does NOT mark offline.
    failMode = "http401";
    expect((await captureError(() => media.status())).code).toBe("auth");
    expect(media.isOffline()).toBe(false);
    expect(offlineEvents).toEqual([true, false]);
    expect(seenErrors).toEqual(["network", "network", "auth"]);
  });

  it("sets, sanitizes, and clears the X-Preet-Account header", async () => {
    const { fetchImpl, calls } = makeFetch(() => json({ ok: true }));
    const media = createMediaService({
      baseUrl: "http://127.0.0.1:18923",
      token: "t",
      accountId: "  acct_01\r\n\u0000  ",
      fetchImpl,
    });

    await media.request("/status");
    expect(calls[0]?.headers["X-Preet-Account"]).toBe("acct_01");

    media.setAccountHeader("brand\n\t_02");
    await media.request("/status");
    expect(calls[1]?.headers["X-Preet-Account"]).toBe("brand_02");

    media.setAccountHeader("   \r\n  ");
    await media.request("/status");
    expect(calls[2]?.headers["X-Preet-Account"]).toBeUndefined();

    media.setAccountHeader("acct_03");
    await media.request("/status");
    expect(calls[3]?.headers["X-Preet-Account"]).toBe("acct_03");

    media.setAccountHeader(null);
    await media.request("/status");
    expect(calls[4]?.headers["X-Preet-Account"]).toBeUndefined();
  });

  it("sanitizes now-playing metadata, notifies listeners, and ignores 404/network/offline errors", async () => {
    let mode: "404" | "network" | "ok" = "404";
    const { fetchImpl, calls } = makeFetch(() => {
      if (mode === "network") throw new Error("connection reset");
      if (mode === "404") return json({ ok: false, error: "not found" }, 404);
      return json({ ok: true });
    });

    const media = createMediaService({ baseUrl: "http://127.0.0.1:18923", token: "t", fetchImpl });
    expect(media.getNowPlayingMetadata()).toBeNull();

    const updates: NowPlayingMetadata[] = [];
    const unsubscribe = media.onNowPlayingChange((meta) => {
      updates.push(meta);
    });
    media.onNowPlayingChange(() => {
      throw new Error("bad metadata listener");
    });

    // 404 is silently ignored and does NOT mark client offline.
    await media.setNowPlayingMetadata({
      videoId: " vid_1\n ",
      title: "Song\r\nTitle",
      artist: "Artist\u0000Name",
      album: "  Album  ",
      artworkUrl: "javascript:alert(1)",
      durationMs: 12345.6,
      positionMs: -50,
      status: "playing",
    });

    expect(media.isOffline()).toBe(false);
    expect(updates.length).toBe(1);
    expect(updates[0]).toEqual({
      videoId: "vid_1",
      title: "Song Title",
      artist: "Artist Name",
      album: "Album",
      durationMs: 12346,
      status: "playing",
    });
    expect(media.getNowPlayingMetadata()).toEqual(updates[0]);
    expect(calls[0]?.method).toBe("POST");
    expect(new URL(calls[0]!.url).pathname).toBe("/media/now-playing");
    expect(calls[0]?.body).toEqual(updates[0]);

    // Network error during metadata sync is silently ignored.
    mode = "network";
    await media.setNowPlayingMetadata({
      videoId: "vid_2",
      title: "Second",
      artist: "Artist",
      artworkUrl: "https://lh3.googleusercontent.com/cover.jpg",
      positionMs: 1000.2,
      status: "paused",
    });
    expect(updates.length).toBe(2);
    expect(updates[1]?.artworkUrl).toBe("https://lh3.googleusercontent.com/cover.jpg");
    expect(updates[1]?.positionMs).toBe(1000);

    // Unsubscribe stops notifications.
    unsubscribe();
    await media.setNowPlayingMetadata({
      videoId: null,
      title: "Idle",
      artist: "",
      status: "idle",
    });
    expect(updates.length).toBe(2);
    expect(media.getNowPlayingMetadata()?.status).toBe("idle");
  });

  it("dispatches media commands with validation, seek clamping, and listener isolation", () => {
    const { fetchImpl } = makeFetch(() => json({ ok: true }));
    const media = createMediaService({ baseUrl: "http://127.0.0.1:18923", token: "t", fetchImpl });

    const seenA: MediaControlCommand[] = [];
    const seenB: MediaControlCommand[] = [];

    const unsubA = media.onMediaCommand((cmd) => {
      seenA.push(cmd);
    });
    media.onMediaCommand(() => {
      throw new Error("throwing command listener");
    });
    media.onMediaCommand((cmd) => {
      seenB.push(cmd);
    });

    media.dispatchMediaCommand({ type: "toggle" });
    media.dispatchMediaCommand({ type: "seek", positionMs: -250 });
    media.dispatchMediaCommand({ type: "seek", positionMs: 4200.7 });
    media.dispatchMediaCommand({ type: "seek", positionMs: Number.NaN });
    media.dispatchMediaCommand({ type: "unknown" as "play" });

    expect(seenA).toEqual([
      { type: "toggle" },
      { type: "seek", positionMs: 0 },
      { type: "seek", positionMs: 4201 },
    ]);
    expect(seenB).toEqual(seenA);

    unsubA();
    media.dispatchMediaCommand({ type: "next" });
    expect(seenA.length).toBe(3);
    expect(seenB.length).toBe(4);
  });

  it("retries idempotent transient failures when opted in and never retries 401/400/abort/POST", async () => {
    let attempt = 0;
    const { fetchImpl, calls } = makeFetch(() => {
      attempt += 1;
      if (attempt === 1) throw new Error("transient network");
      if (attempt === 2) return json({ ok: false, error: "bad gateway" }, 502);
      return json({
        bridgeEpochId: "recovered",
        committedQueueRev: 5,
        playing: true,
        paused: false,
        ended: false,
        positionMs: 10,
        volumePct: 100,
      });
    });

    const media = createMediaService({
      baseUrl: "http://127.0.0.1:18923",
      token: "t",
      fetchImpl,
      maxRetries: 2,
      retryDelayMs: 1,
    });

    const status = await media.status();
    expect(status.bridgeEpochId).toBe("recovered");
    expect(calls.length).toBe(3);
    expect(media.isOffline()).toBe(false);

    // 401 must NOT retry.
    const authFetch = makeFetch(() => json({ ok: false, error: "unauthorized" }, 401));
    const authMedia = createMediaService({
      baseUrl: "http://127.0.0.1:18923",
      token: "t",
      fetchImpl: authFetch.fetchImpl,
      maxRetries: 3,
    });
    expect((await captureError(() => authMedia.status())).code).toBe("auth");
    expect(authFetch.calls.length).toBe(1);

    // 400 must NOT retry.
    const badFetch = makeFetch(() => json({ ok: false, error: "bad" }, 400));
    const badMedia = createMediaService({
      baseUrl: "http://127.0.0.1:18923",
      token: "t",
      fetchImpl: badFetch.fetchImpl,
      maxRetries: 3,
    });
    expect((await captureError(() => badMedia.status())).code).toBe("bad_request");
    expect(badFetch.calls.length).toBe(1);

    // Abort must NOT retry.
    const abortFetch = makeFetch(() => json({ ok: true }));
    const abortMedia = createMediaService({
      baseUrl: "http://127.0.0.1:18923",
      token: "t",
      fetchImpl: abortFetch.fetchImpl,
      maxRetries: 3,
    });
    const controller = new AbortController();
    controller.abort();
    expect((await captureError(() => abortMedia.request("/status", { signal: controller.signal }))).code).toBe(
      "aborted"
    );
    expect(abortFetch.calls.length).toBe(0);

    // Non-idempotent POST must NOT retry even on transient error.
    const postFetch = makeFetch(() => {
      throw new Error("drop");
    });
    const postMedia = createMediaService({
      baseUrl: "http://127.0.0.1:18923",
      token: "t",
      fetchImpl: postFetch.fetchImpl,
      maxRetries: 3,
    });
    expect((await captureError(() => postMedia.pause())).code).toBe("network");
    expect(postFetch.calls.length).toBe(1);
  });

  it("withOfflineFallback returns fallback on offline errors and rethrows others", async () => {
    const okResult = await withOfflineFallback(async () => 42, 0);
    expect(okResult).toEqual({ value: 42, offline: false });

    const offlineErr = new MediaServiceError("Audio service unavailable.", null, "network");
    const netFallback = await withOfflineFallback(
      async () => {
        throw offlineErr;
      },
      () => "cached"
    );
    expect(netFallback).toEqual({ value: "cached", offline: true, error: offlineErr });

    const timeoutErr = new MediaServiceError("Audio service timed out.", null, "timeout");
    const timeoutFallback = await withOfflineFallback(
      async () => {
        throw timeoutErr;
      },
      "stale"
    );
    expect(timeoutFallback).toEqual({ value: "stale", offline: true, error: timeoutErr });

    const authErr = new MediaServiceError("Unauthorized", 401, "auth");
    await expect(
      withOfflineFallback(async () => {
        throw authErr;
      }, "ignored")
    ).rejects.toBe(authErr);
  });

  it("builds download stream URLs only for strict 11-char video IDs", async () => {
    const { fetchImpl, calls } = makeFetch(() => json({ ok: true }));
    const media = createMediaService({ baseUrl: "http://127.0.0.1:18923", token: "tok_123", fetchImpl });

    expect(media.getDownloadStreamUrl("dQw4w9WgXcQ")).toBe(
      "http://127.0.0.1:18923/downloads/dQw4w9WgXcQ/stream"
    );
    expect(media.getDownloadStreamUrl("dQw4w9WgXcQ")).not.toContain("tok_123");

    for (const bad of [
      "",
      "short",
      "dQw4w9WgXcQx",
      "../etc/passwd",
      "dQw4w9WgXc/",
      "dQw4w9WgXc\\",
      "dQw4w9WgXcQ\n",
      "dQw4w9WgX Q",
      "..%2Fetc%2Fp",
    ]) {
      expect(media.getDownloadStreamUrl(bad)).toBeNull();
    }
    expect(calls.length).toBe(0);
  });

  it("lists, starts, and removes downloads with bearer auth and validation", async () => {
    const responses: Response[] = [
      json({ ok: true, downloads: [{ videoId: "dQw4w9WgXcQ", state: "done" }] }),
      json({ ok: true }),
      json({ ok: true, downloadId: "dl_1" }),
      json({ ok: true }),
    ];
    const { fetchImpl, calls } = makeFetch(() => responses.shift()!);
    const media = createMediaService({ baseUrl: "http://127.0.0.1:18923", token: "tok_123", fetchImpl });

    const downloads = await media.getDownloads();
    expect(downloads).toEqual([{ videoId: "dQw4w9WgXcQ", state: "done" }]);
    expect(calls[0]?.method).toBe("GET");
    expect(calls[0]?.url).toBe("http://127.0.0.1:18923/store/downloads");
    expect(calls[0]?.headers.Authorization).toBe("Bearer tok_123");

    // Missing "downloads" field collapses to an empty array; queue extra payloads below.
    responses.push(json({ ok: true }), json({ ok: true }), json({ ok: true }));
    const second = await media.getDownloads();
    expect(second).toEqual([]);

    const started = await media.startDownload(
      {
        videoId: "dQw4w9WgXcQ",
        title: "Song",
        artist: "Artist",
        album: "Album",
        artworkUrl: "https://lh3.googleusercontent.com/cover.jpg",
        durationSec: 213,
      },
      "high"
    );
    expect(started).toEqual({ ok: true, downloadId: "dl_1" });
    const startCall = calls[2]!;
    expect(startCall.method).toBe("POST");
    expect(startCall.url).toBe("http://127.0.0.1:18923/downloads/start");
    expect(startCall.headers.Authorization).toBe("Bearer tok_123");
    expect(startCall.body).toEqual({
      track: {
        videoId: "dQw4w9WgXcQ",
        title: "Song",
        artist: "Artist",
        album: "Album",
        artworkUrl: "https://lh3.googleusercontent.com/cover.jpg",
        durationSec: 213,
      },
      quality: "high",
    });

    await media.startDownload({ videoId: "dQw4w9WgXcQ", title: "Song", artist: "Artist" });
    const noQualityCall = calls[3]!;
    expect(noQualityCall.body).toEqual({
      track: { videoId: "dQw4w9WgXcQ", title: "Song", artist: "Artist" },
    });
    expect(noQualityCall.body && Object.prototype.hasOwnProperty.call(noQualityCall.body, "quality")).toBe(
      false
    );

    await media.removeDownload("dQw4w9WgXcQ");
    const removeCall = calls[4]!;
    expect(removeCall.method).toBe("DELETE");
    expect(removeCall.url).toBe("http://127.0.0.1:18923/downloads/dQw4w9WgXcQ");
    expect(removeCall.headers.Authorization).toBe("Bearer tok_123");

    const before = calls.length;
    for (const bad of ["../etc/passwd", "short", "dQw4w9WgXc/", "", "dQw4w9WgXcQ\n"]) {
      const startErr = await captureError(() =>
        media.startDownload({ videoId: bad, title: "t", artist: "a" })
      );
      expect(startErr.code).toBe("bad_request");
      expect(startErr.status).toBeNull();
      const removeErr = await captureError(() => media.removeDownload(bad));
      expect(removeErr.code).toBe("bad_request");
    }
    expect(calls.length).toBe(before);
  });

  it("gets resume positions, normalizes payloads, and maps 404/missing to null", async () => {
    const responses: Response[] = [
      json({
        ok: true,
        videoId: "dQw4w9WgXcQ",
        positionMs: 12345.6,
        durationMs: 213000.4,
        updatedAtMs: 1700000000000.7,
      }),
      json({ videoId: "dQw4w9WgXcQ", positionMs: 500 }),
      json({ ok: true }),
      json({ ok: false, error: "not found" }, 404),
      json({ ok: true, videoId: "bad/id", positionMs: -5 }),
    ];
    const { fetchImpl, calls } = makeFetch(() => responses.shift()!);
    const media = createMediaService({ baseUrl: "http://127.0.0.1:18923", token: "tok_123", fetchImpl });

    const found = await media.getResumePosition("dQw4w9WgXcQ");
    expect(found).toEqual({
      videoId: "dQw4w9WgXcQ",
      positionMs: 12346,
      durationMs: 213000,
      updatedAtMs: 1700000000001,
    });
    expect(calls[0]?.method).toBe("GET");
    expect(calls[0]?.url).toBe("http://127.0.0.1:18923/store/positions/dQw4w9WgXcQ");
    expect(calls[0]?.headers.Authorization).toBe("Bearer tok_123");

    expect(await media.getResumePosition("dQw4w9WgXcQ")).toEqual({
      videoId: "dQw4w9WgXcQ",
      positionMs: 500,
      durationMs: null,
      updatedAtMs: 0,
    });

    // Response without positionMs -> null.
    expect(await media.getResumePosition("dQw4w9WgXcQ")).toBeNull();

    // 404 -> null (not thrown).
    expect(await media.getResumePosition("dQw4w9WgXcQ")).toBeNull();

    // Negative position -> null.
    expect(await media.getResumePosition("dQw4w9WgXcQ")).toBeNull();

    const before = calls.length;
    for (const bad of ["../etc/passwd", "short", "dQw4w9WgXc/", "", "dQw4w9WgXcQ\n"]) {
      const err = await captureError(() => media.getResumePosition(bad));
      expect(err.code).toBe("bad_request");
      expect(err.status).toBeNull();
    }
    expect(calls.length).toBe(before);
  });

  it("saves resume positions with rounded payloads, cleared flag, and invalid args", async () => {
    const responses: Response[] = [
      json({ ok: true, cleared: false }),
      json({ ok: true, cleared: true }),
      json({ ok: true }),
      json({ ok: true }),
    ];
    const { fetchImpl, calls } = makeFetch(() => responses.shift()!);
    const media = createMediaService({ baseUrl: "http://127.0.0.1:18923", token: "tok_123", fetchImpl });

    const saved = await media.saveResumePosition("dQw4w9WgXcQ", 1234.6, 213000.4);
    expect(saved).toEqual({ cleared: false });
    expect(calls[0]?.method).toBe("PUT");
    expect(calls[0]?.url).toBe("http://127.0.0.1:18923/store/positions/dQw4w9WgXcQ");
    expect(calls[0]?.headers.Authorization).toBe("Bearer tok_123");
    expect(calls[0]?.body).toEqual({ positionMs: 1235, durationMs: 213000 });

    const cleared = await media.saveResumePosition("dQw4w9WgXcQ", 213000, 213000);
    expect(cleared).toEqual({ cleared: true });

    // durationMs omitted for undefined/null/0/negative/NaN.
    await media.saveResumePosition("dQw4w9WgXcQ", 10.2, undefined);
    expect(calls[2]?.body).toEqual({ positionMs: 10 });
    await media.saveResumePosition("dQw4w9WgXcQ", 10.2, null);
    expect(calls[3]?.body).toEqual({ positionMs: 10 });

    const extra: Response[] = [
      json({ ok: true }),
      json({ ok: true }),
      json({ ok: true }),
      json({ ok: true }),
      json({ ok: true }),
      json({ ok: true }),
    ];
    const extraFetch = makeFetch(() => extra.shift()!);
    const extraMedia = createMediaService({
      baseUrl: "http://127.0.0.1:18923",
      token: "tok_123",
      fetchImpl: extraFetch.fetchImpl,
    });
    await extraMedia.saveResumePosition("dQw4w9WgXcQ", 10, 0);
    await extraMedia.saveResumePosition("dQw4w9WgXcQ", 10, -5);
    await extraMedia.saveResumePosition("dQw4w9WgXcQ", 10, Number.NaN);
    await extraMedia.saveResumePosition("dQw4w9WgXcQ", 10, Number.POSITIVE_INFINITY);
    expect(extraFetch.calls[0]?.body).toEqual({ positionMs: 10 });
    expect(extraFetch.calls[1]?.body).toEqual({ positionMs: 10 });
    expect(extraFetch.calls[2]?.body).toEqual({ positionMs: 10 });
    expect(extraFetch.calls[3]?.body).toEqual({ positionMs: 10 });

    // Response without cleared:true yields cleared:false.
    const noFlagFetch = makeFetch(() => json({ ok: true, cleared: "yes" }));
    const noFlagMedia = createMediaService({
      baseUrl: "http://127.0.0.1:18923",
      token: "tok_123",
      fetchImpl: noFlagFetch.fetchImpl,
    });
    expect(await noFlagMedia.saveResumePosition("dQw4w9WgXcQ", 0)).toEqual({ cleared: false });

    const before = calls.length;
    for (const bad of ["../etc/passwd", "short", "dQw4w9WgXc/", "", "dQw4w9WgXcQ\n"]) {
      const err = await captureError(() => media.saveResumePosition(bad, 100));
      expect(err.code).toBe("bad_request");
    }
    for (const badPos of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1]) {
      const err = await captureError(() => media.saveResumePosition("dQw4w9WgXcQ", badPos));
      expect(err.code).toBe("bad_request");
    }
    expect(calls.length).toBe(before);
  });

  it("never leaks the bearer token in download/position errors", async () => {
    const { fetchImpl } = makeFetch((call) => {
      if (call.url.includes("/store/positions/")) {
        return json({ ok: false, error: "bad token tok_123 at https://rr1.googlevideo.com/?sig=x" }, 401);
      }
      return json({ ok: false, error: "rejected tok_123" }, 400);
    });
    const media = createMediaService({ baseUrl: "http://127.0.0.1:18923", token: "tok_123", fetchImpl });

    const saveErr = await captureError(() => media.saveResumePosition("dQw4w9WgXcQ", 100));
    expect(saveErr.status).toBe(401);
    expect(saveErr.code).toBe("auth");
    expect(saveErr.message).not.toContain("tok_123");
    expect(saveErr.message).not.toContain("googlevideo");
    expect(saveErr.message).not.toContain("https://");

    const startErr = await captureError(() =>
      media.startDownload({ videoId: "dQw4w9WgXcQ", title: "Song", artist: "Artist" })
    );
    expect(startErr.status).toBe(400);
    expect(startErr.code).toBe("bad_request");
    expect(startErr.message).not.toContain("tok_123");

    // 404 on positions is a non-auth status; error path for downloads still throws.
    const notFound = await captureError(() => media.removeDownload("dQw4w9WgXcQ"));
    expect(notFound.message).not.toContain("tok_123");
  });

  it("distinguishes expired stream URL 403/410 from account auth errors without leaking URLs", async () => {
    const responses: Response[] = [
      json({ ok: false, error: "upstream 410 Gone at https://rr1.googlevideo.com/?sig=secret" }, 410),
      json({ ok: false, error: "403 forbidden from https://rr2.googlevideo.com/videoplayback?sig=xyz" }, 403),
      json({ ok: false, error: "expired signed url" }, 403),
      json({ ok: false, error: "account auth failed at /auth/innertube" }, 403),
      json({ ok: false, error: "forbidden" }, 403),
    ];
    const { fetchImpl } = makeFetch(() => responses.shift()!);
    const media = createMediaService({ baseUrl: "http://127.0.0.1:18923", token: "tok_123", fetchImpl });

    const gone = await captureError(() => media.request("/play", { method: "POST", body: "{}" }));
    expect(gone.status).toBe(410);
    expect(gone.code).toBe("stream_expired");
    expect(gone.message).not.toContain("googlevideo");
    expect(gone.message).not.toContain("secret");

    const gv403 = await captureError(() => media.request("/play", { method: "POST", body: "{}" }));
    expect(gv403.status).toBe(403);
    expect(gv403.code).toBe("stream_expired");
    expect(gv403.message).not.toContain("googlevideo");
    expect(gv403.message).not.toContain("xyz");

    const exp403 = await captureError(() => media.request("/play", { method: "POST", body: "{}" }));
    expect(exp403.status).toBe(403);
    expect(exp403.code).toBe("stream_expired");

    const acct403 = await captureError(() => media.request("/auth/innertube", { method: "GET" }));
    expect(acct403.status).toBe(403);
    expect(acct403.code).toBe("auth");

    const generic403 = await captureError(() => media.request("/status", { method: "GET" }));
    expect(generic403.status).toBe(403);
    expect(generic403.code).toBe("auth");
  });

  it("sets and validates crossfade curves and clamps crossfadeMs to [0, 12000]", async () => {
    const { fetchImpl, calls } = makeFetch(() => json({ ok: true }));
    const media = createMediaService({ baseUrl: "http://127.0.0.1:18923", token: "tok_123", fetchImpl });

    await media.setCrossfadeCurve("equal_power");
    await media.setCrossfadeCurve("s_curve", 4500.6);
    await media.setCrossfadeCurve("linear", 99_999);
    await media.setCrossfadeCurve("linear", -500);

    expect(calls).toHaveLength(4);
    expect(new URL(calls[0]!.url).pathname).toBe("/crossfade");
    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.body).toEqual({ crossfadeCurve: "equal_power" });
    expect(calls[1]?.body).toEqual({ crossfadeCurve: "s_curve", crossfadeMs: 4501 });
    expect(calls[2]?.body).toEqual({ crossfadeCurve: "linear", crossfadeMs: 12000 });
    expect(calls[3]?.body).toEqual({ crossfadeCurve: "linear", crossfadeMs: 0 });

    const before = calls.length;
    const badCurve = await captureError(() => media.setCrossfadeCurve("quadratic" as "linear"));
    expect(badCurve.code).toBe("bad_request");
    const badMs = await captureError(() => media.setCrossfadeCurve("equal_power", Number.NaN));
    expect(badMs.code).toBe("bad_request");
    expect(calls.length).toBe(before);
  });

  it("aborts retry backoff timer immediately when external signal fires", async () => {
    const { fetchImpl, calls } = makeFetch(() => {
      throw new Error("transient network");
    });
    const media = createMediaService({
      baseUrl: "http://127.0.0.1:18923",
      token: "tok_123",
      fetchImpl,
      maxRetries: 3,
      retryDelayMs: 5000,
    });
    const controller = new AbortController();
    const started = Date.now();
    const promise = captureError(() => media.status(controller.signal));
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
    controller.abort();
    const err = await promise;
    expect(err.code).toBe("aborted");
    expect(Date.now() - started).toBeLessThan(1000);
    expect(calls.length).toBe(1);
  });

  it("sanitizes NaN, Infinity, and negative duration/position inputs across methods", async () => {
    const responses: Response[] = [
      json({
        bridgeEpochId: "e-nan",
        committedQueueRev: Number.NaN,
        playing: true,
        paused: false,
        ended: false,
        positionMs: Number.NaN,
        durationMs: Number.POSITIVE_INFINITY,
        volumePct: Number.NaN,
      }),
      json({
        bridgeEpochId: "e-ok",
        committedQueueRev: -5,
        playing: true,
        paused: false,
        ended: false,
        positionMs: -10,
        durationMs: -20,
        volumePct: 999,
      }),
      json({ ok: true, videoId: "dQw4w9WgXcQ", positionMs: Number.NaN, durationMs: 1000 }),
      json({ ok: true, videoId: "dQw4w9WgXcQ", positionMs: 500, durationMs: Number.POSITIVE_INFINITY }),
    ];
    const { fetchImpl, calls } = makeFetch(() => responses.shift()!);
    const media = createMediaService({
      baseUrl: "http://127.0.0.1:18923",
      token: "tok_123",
      fetchImpl,
    });

    const st1 = await media.status();
    expect(st1.committedQueueRev).toBe(0);
    expect(st1.positionMs).toBe(0);
    expect(st1.durationMs).toBe(0);
    expect(st1.volume).toBe(100);

    await media.play({
      streamUrl: "https://rr1.googlevideo.com/audio",
      videoId: "dQw4w9WgXcQ",
      title: "NaN Test",
      volume: Number.NaN,
      startMs: Number.POSITIVE_INFINITY,
    });
    expect(calls[1]?.body).toEqual({
      url: "https://rr1.googlevideo.com/audio",
      videoId: "dQw4w9WgXcQ",
      title: "NaN Test",
    });

    expect(await media.getResumePosition("dQw4w9WgXcQ")).toBeNull();
    expect(await media.getResumePosition("dQw4w9WgXcQ")).toEqual({
      videoId: "dQw4w9WgXcQ",
      positionMs: 500,
      durationMs: null,
      updatedAtMs: 0,
    });

    await expect(media.seek(Number.POSITIVE_INFINITY)).rejects.toBeInstanceOf(MediaServiceError);
    await expect(media.seek(Number.NEGATIVE_INFINITY)).rejects.toBeInstanceOf(MediaServiceError);
  });

  it("never retries 403 stream_expired even for idempotent GET requests", async () => {
    const { fetchImpl, calls } = makeFetch(() =>
      json({ ok: false, error: "403 forbidden from https://rr1.googlevideo.com/videoplayback?sig=abc" }, 403)
    );
    const media = createMediaService({
      baseUrl: "http://127.0.0.1:18923",
      token: "tok_123",
      fetchImpl,
      maxRetries: 3,
      retryDelayMs: 1,
    });
    const err = await captureError(() => media.status());
    expect(err.status).toBe(403);
    expect(err.code).toBe("stream_expired");
    expect(err.message).not.toContain("googlevideo");
    expect(err.message).not.toContain("abc");
    expect(calls.length).toBe(1);
  });

  it("maps abort during response body read to aborted instead of invalid_body", async () => {
    const controller = new AbortController();
    const fetchImpl = (async () =>
      ({
        ok: true,
        status: 200,
        text: async () => {
          controller.abort();
          throw new Error("body aborted");
        },
      }) as unknown as Response) as unknown as typeof fetch;

    const media = createMediaService({
      baseUrl: "http://127.0.0.1:18923",
      token: "tok_123",
      fetchImpl,
    });
    const err = await captureError(() => media.status(controller.signal));
    expect(err.code).toBe("aborted");
  });

  it("times out when the response body stalls after headers arrive", async () => {
    const fetchImpl = (async () =>
      ({
        ok: true,
        status: 200,
        text: () => new Promise<string>(() => {}),
      }) as unknown as Response) as unknown as typeof fetch;

    const media = createMediaService({
      baseUrl: "http://127.0.0.1:18923",
      token: "tok_123",
      timeoutMs: 25,
      fetchImpl,
    });
    const err = await captureError(() => media.status());
    expect(err.code).toBe("timeout");
  });
});

