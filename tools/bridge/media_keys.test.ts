import { describe, expect, test } from "bun:test";

import {
  DEFAULT_MEDIA_KEY_MIN_INTERVAL_MS,
  MAX_MEDIA_TEXT_LEN,
  MAX_MEDIA_URL_LEN,
  MAX_PLAYBACK_RATE,
  MIN_PLAYBACK_RATE,
  type MediaKeyCommand,
  type MediaKeyEmitter,
  type MediaKeyHandlers,
  type SerializedMediaSessionState,
  createMediaKeyDispatcher,
  createMediaKeyEmitter,
  formatMprisMetadata,
  parseMediaKeyCommand,
  sanitizeArtworkUrl,
  sanitizeMediaText,
  serializeMediaSessionState,
} from "./media_keys";

const EMPTY_STATE: SerializedMediaSessionState = {
  title: "",
  artist: "",
  album: "",
  artworkUrl: null,
  positionMs: 0,
  durationMs: 0,
  playbackRate: 1,
  playbackState: "stopped",
};

const FULL_STATE: SerializedMediaSessionState = {
  title: "Tum Hi Ho",
  artist: "Arijit Singh",
  album: "Aashiqui 2",
  artworkUrl: "https://i.ytimg.com/vi/abc/hqdefault.jpg",
  positionMs: 42_500,
  durationMs: 261_000,
  playbackRate: 1.25,
  playbackState: "playing",
};

describe("media key constants", () => {
  test("exports the documented bounds", () => {
    expect(DEFAULT_MEDIA_KEY_MIN_INTERVAL_MS).toBe(250);
    expect(MAX_MEDIA_TEXT_LEN).toBe(256);
    expect(MAX_MEDIA_URL_LEN).toBe(2048);
    expect(MIN_PLAYBACK_RATE).toBe(0);
    expect(MAX_PLAYBACK_RATE).toBe(4);
  });
});

describe("sanitizeMediaText", () => {
  test("returns empty string for non-strings", () => {
    for (const raw of [null, undefined, 42, true, {}, [], () => "x", Symbol("s")]) {
      expect(sanitizeMediaText(raw)).toBe("");
    }
  });

  test("strips control chars, collapses whitespace, and trims", () => {
    expect(sanitizeMediaText("  Tum\n\tHi\r\nHo  ")).toBe("Tum Hi Ho");
    expect(sanitizeMediaText("A\x00B\x1fC\x7fD")).toBe("A B C D");
    expect(sanitizeMediaText("   \n\t  ")).toBe("");
  });

  test("redacts Bearer tokens, cookie/auth headers, and SAPISID tokens", () => {
    const bearer = sanitizeMediaText("prefix Bearer eyJhbGci.abc-123_suffix");
    expect(bearer).toBe("prefix [redacted]");
    expect(bearer).not.toContain("eyJhbGci");

    const cookie = sanitizeMediaText("Cookie: SID=secret-cookie; HSID=another");
    expect(cookie).toBe("[redacted]");
    expect(cookie).not.toContain("secret-cookie");

    const setCookie = sanitizeMediaText("Set-Cookie: SID=abc; Path=/");
    expect(setCookie).toBe("[redacted]");

    const auth = sanitizeMediaText("Authorization: Bearer top-secret");
    expect(auth).toBe("[redacted]");
    expect(auth).not.toContain("top-secret");

    const sapisid = sanitizeMediaText("SAPISID=abc123def456");
    expect(sapisid).toBe("[redacted]");
    expect(sapisid).not.toContain("abc123def456");

    const sapisid3p = sanitizeMediaText("SAPISID3P:xyz789");
    expect(sapisid3p).toBe("[redacted]");
    expect(sapisid3p).not.toContain("xyz789");
  });

  test("redacts sensitive query parameter values case-insensitively", () => {
    const params = [
      "token",
      "sig",
      "signature",
      "po_token",
      "api_key",
      "access_token",
      "auth",
      "key",
      "cookie",
      "sapisid",
    ];
    for (const param of params) {
      const out = sanitizeMediaText(`https://example.com/a?keep=1&${param}=SUPERSECRET&ok=2`);
      expect(out).toContain("[redacted]");
      if (param !== "sapisid") expect(out).toContain(`${param}=[redacted]`);
      expect(out).not.toContain("SUPERSECRET");
      expect(out).toContain("keep=1");
      expect(out).toContain("ok=2");
    }
    const upper = sanitizeMediaText("https://example.com/a?TOKEN=SECRET&Sig=SECRET2");
    expect(upper).toBe("https://example.com/a?TOKEN=[redacted]&Sig=[redacted]");
  });

  test("truncates to maxLen and respects zero/custom limits", () => {
    expect(sanitizeMediaText("a".repeat(MAX_MEDIA_TEXT_LEN + 50))).toHaveLength(MAX_MEDIA_TEXT_LEN);
    expect(sanitizeMediaText("abcdef", 3)).toBe("abc");
    expect(sanitizeMediaText("abcdef", 0)).toBe("");
    expect(sanitizeMediaText("abcdef", 1000)).toBe("abcdef");
  });
});

describe("sanitizeArtworkUrl", () => {
  test("accepts clean https urls and preserves safe query params", () => {
    expect(sanitizeArtworkUrl("https://i.ytimg.com/vi/abc/hqdefault.jpg")).toBe(
      "https://i.ytimg.com/vi/abc/hqdefault.jpg",
    );
    expect(sanitizeArtworkUrl("https://example.com/art.jpg?size=large&w=1200")).toBe(
      "https://example.com/art.jpg?size=large&w=1200",
    );
  });

  test("strips sensitive query params case-insensitively", () => {
    const sensitive = [
      "token",
      "sig",
      "signature",
      "auth",
      "key",
      "api_key",
      "access_token",
      "po_token",
      "pot",
      "cookie",
      "sapisid",
      "lsig",
      "sparams",
      "id",
    ];
    const parts = sensitive.map((k, i) => `${i % 2 === 0 ? k.toUpperCase() : k}=secret${i}`).join("&");
    const out = sanitizeArtworkUrl(`https://example.com/art.jpg?size=large&${parts}`);
    expect(out).toBe("https://example.com/art.jpg?size=large");
    expect(out).not.toContain("secret");
  });

  test("rejects non-https protocols", () => {
    for (const url of [
      "http://example.com/art.jpg",
      "file:///etc/passwd",
      "data:image/png;base64,AAAA",
      "javascript:alert(1)",
      "ftp://example.com/art.jpg",
      "blob:https://example.com/xyz",
    ]) {
      expect(sanitizeArtworkUrl(url)).toBeNull();
    }
  });

  test("rejects embedded credentials", () => {
    expect(sanitizeArtworkUrl("https://user:pass@example.com/art.jpg")).toBeNull();
    expect(sanitizeArtworkUrl("https://user@example.com/art.jpg")).toBeNull();
  });

  test("rejects non-default ports", () => {
    expect(sanitizeArtworkUrl("https://example.com:8443/art.jpg")).toBeNull();
    expect(sanitizeArtworkUrl("https://example.com:443/art.jpg")).toBe("https://example.com/art.jpg");
  });

  test("rejects loopback, private, link-local, and internal hosts", () => {
    for (const url of [
      "https://localhost/art.jpg",
      "https://sub.localhost/art.jpg",
      "https://127.0.0.1/art.jpg",
      "https://10.0.0.5/art.jpg",
      "https://192.168.1.20/art.jpg",
      "https://172.16.0.1/art.jpg",
      "https://[::1]/art.jpg",
      "https://169.254.169.254/latest/meta-data",
      "https://100.64.0.1/art.jpg",
      "https://printer.local/art.jpg",
      "https://metadata.internal/art.jpg",
    ]) {
      expect(sanitizeArtworkUrl(url)).toBeNull();
    }
  });

  test("rejects malformed urls, control chars, whitespace, backslashes", () => {
    for (const raw of [
      null,
      undefined,
      123,
      {},
      [],
      "",
      "   ",
      "not a url",
      "https://example.com/a\x00.jpg",
      "https://example.com/a\n.jpg",
      "https://example.com/a\x7f.jpg",
      " https://example.com/art.jpg",
      "https://example.com/art.jpg ",
      "https://example.com/a b.jpg",
      "https://example.com\\art.jpg",
      " https://example.com/\\evil.jpg",
    ]) {
      expect(sanitizeArtworkUrl(raw)).toBeNull();
    }
  });

  test("rejects urls longer than MAX_MEDIA_URL_LEN", () => {
    const base = "https://example.com/";
    const atLimit = base + "a".repeat(MAX_MEDIA_URL_LEN - base.length);
    expect(atLimit.length).toBe(MAX_MEDIA_URL_LEN);
    expect(sanitizeArtworkUrl(atLimit)).toBe(atLimit);
    expect(sanitizeArtworkUrl(base + "a".repeat(MAX_MEDIA_URL_LEN - base.length + 1))).toBeNull();
  });
});

describe("serializeMediaSessionState", () => {
  test("returns the empty stopped state for malformed input", () => {
    for (const raw of [null, undefined, 0, 1, true, false, NaN, "title", [], [1, 2, 3], () => {}]) {
      expect(serializeMediaSessionState(raw)).toEqual(EMPTY_STATE);
    }
  });

  test("allow-lists only the 8 output fields and drops secret keys", () => {
    const input = {
      title: "Song",
      artist: "Artist",
      album: "Album",
      artworkUrl: "https://example.com/art.jpg?token=SECRET_TOKEN&size=big",
      positionMs: 1000,
      durationMs: 5000,
      playbackRate: 1,
      playbackState: "playing",
      cookie: "SID=SUPER_SECRET_COOKIE",
      authorization: "Bearer SUPER_SECRET_BEARER",
      sapisid: "SUPER_SECRET_SAPISID",
      poToken: "SUPER_SECRET_PO",
      signedUrl: "https://example.com/stream?secret=1",
      streamUrl: "https://example.com/stream2",
      headers: { Cookie: "SUPER_SECRET_HEADER" },
      token: "SUPER_SECRET_TOKEN",
    };
    const out = serializeMediaSessionState(input);
    expect(Object.keys(out).sort()).toEqual(
      ["album", "artist", "artworkUrl", "durationMs", "playbackRate", "playbackState", "positionMs", "title"].sort(),
    );
    const serialized = JSON.stringify(out);
    for (const secret of [
      "SUPER_SECRET",
      "signedUrl",
      "streamUrl",
      "headers",
      "cookie",
      "authorization",
      "sapisid",
      "poToken",
      "token",
    ]) {
      expect(serialized).not.toContain(secret);
    }
    expect(out.artworkUrl).toBe("https://example.com/art.jpg?size=big");
  });

  test("redacts secrets in text fields, strips control chars, truncates long text", () => {
    const out = serializeMediaSessionState({
      title: "Bearer SECRET_BEARER " + "x".repeat(400),
      artist: "Cookie: SID=SECRET_COOKIE",
      album: "Album\x00\nName?token=SECRET_QUERY",
      artworkUrl: "https://example.com/art.jpg",
      positionMs: 1,
      durationMs: 10,
      playbackRate: 1,
      playbackState: "paused",
    });
    expect(out.title.length).toBe(MAX_MEDIA_TEXT_LEN);
    expect(out.title.startsWith("[redacted]")).toBe(true);
    expect(out.title).not.toContain("SECRET_BEARER");
    expect(out.artist).toBe("[redacted]");
    expect(out.artist).not.toContain("SECRET_COOKIE");
    expect(out.album).toBe("Album Name?token=[redacted]");
    expect(out.album).not.toContain("SECRET_QUERY");
  });

  test("normalizes artworkUrl and rejects unsafe ones", () => {
    expect(
      serializeMediaSessionState({ ...FULL_STATE, artworkUrl: "http://example.com/art.jpg" }).artworkUrl,
    ).toBeNull();
    expect(
      serializeMediaSessionState({ ...FULL_STATE, artworkUrl: "https://127.0.0.1/art.jpg" }).artworkUrl,
    ).toBeNull();
    expect(
      serializeMediaSessionState({ ...FULL_STATE, artworkUrl: "https://example.com/art.jpg?sig=abc" }).artworkUrl,
    ).toBe("https://example.com/art.jpg");
    expect(serializeMediaSessionState({ ...FULL_STATE, artworkUrl: undefined }).artworkUrl).toBeNull();
  });

  test("clamps numeric fields and normalizes invalid values", () => {
    const bad = serializeMediaSessionState({
      title: "T",
      artist: "A",
      album: "B",
      positionMs: NaN,
      durationMs: Infinity,
      playbackRate: NaN,
      playbackState: "bogus",
    });
    expect(bad.positionMs).toBe(0);
    expect(bad.durationMs).toBe(0);
    expect(bad.playbackRate).toBe(1);
    expect(bad.playbackState).toBe("stopped");

    const negative = serializeMediaSessionState({
      positionMs: -100,
      durationMs: -50,
      playbackRate: -2,
      playbackState: "playing",
    });
    expect(negative.positionMs).toBe(0);
    expect(negative.durationMs).toBe(0);
    expect(negative.playbackRate).toBe(MIN_PLAYBACK_RATE);

    const nonNumber = serializeMediaSessionState({
      positionMs: "100",
      durationMs: "200",
      playbackRate: "2",
      playbackState: 1,
    });
    expect(nonNumber.positionMs).toBe(0);
    expect(nonNumber.durationMs).toBe(0);
    expect(nonNumber.playbackRate).toBe(1);
    expect(nonNumber.playbackState).toBe("stopped");

    const clampedRate = serializeMediaSessionState({ playbackRate: 99 });
    expect(clampedRate.playbackRate).toBe(MAX_PLAYBACK_RATE);
    const zeroRate = serializeMediaSessionState({ playbackRate: 0 });
    expect(zeroRate.playbackRate).toBe(0);

    const clampedPosition = serializeMediaSessionState({ positionMs: 9000, durationMs: 5000 });
    expect(clampedPosition.positionMs).toBe(5000);
    expect(clampedPosition.durationMs).toBe(5000);

    const noDuration = serializeMediaSessionState({ positionMs: 9000, durationMs: 0 });
    expect(noDuration.positionMs).toBe(9000);

    const fractional = serializeMediaSessionState({ positionMs: 123.9, durationMs: 456.9, playbackRate: 1.0001 });
    expect(fractional.positionMs).toBe(123);
    expect(fractional.durationMs).toBe(456);
    expect(fractional.playbackRate).toBe(1.0001);

    const infiniteRate = serializeMediaSessionState({ playbackRate: Infinity });
    expect(infiniteRate.playbackRate).toBe(1);
  });

  test("keeps valid playback states", () => {
    for (const state of ["playing", "paused", "stopped"] as const) {
      expect(serializeMediaSessionState({ playbackState: state }).playbackState).toBe(state);
    }
  });
});

describe("formatMprisMetadata", () => {
  test("maps full state to clean MPRIS2 fields", () => {
    expect(formatMprisMetadata(FULL_STATE)).toEqual({
      "xesam:title": "Tum Hi Ho",
      "xesam:artist": ["Arijit Singh"],
      "xesam:album": "Aashiqui 2",
      "mpris:length": 261_000_000,
      "mpris:artUrl": "https://i.ytimg.com/vi/abc/hqdefault.jpg",
      "preet:positionUs": 42_500_000,
      "preet:playbackRate": 1.25,
      "preet:playbackStatus": "Playing",
    });
  });

  test("omits mpris:artUrl when artworkUrl is null and uses empty artist array", () => {
    const meta = formatMprisMetadata(EMPTY_STATE);
    expect("mpris:artUrl" in meta).toBe(false);
    expect(meta["xesam:artist"]).toEqual([]);
    expect(meta["xesam:title"]).toBe("");
    expect(meta["xesam:album"]).toBe("");
    expect(meta["mpris:length"]).toBe(0);
    expect(meta["preet:positionUs"]).toBe(0);
    expect(meta["preet:playbackRate"]).toBe(1);
  });

  test("maps playback state to MPRIS status strings", () => {
    expect(formatMprisMetadata({ ...EMPTY_STATE, playbackState: "playing" })["preet:playbackStatus"]).toBe(
      "Playing",
    );
    expect(formatMprisMetadata({ ...EMPTY_STATE, playbackState: "paused" })["preet:playbackStatus"]).toBe(
      "Paused",
    );
    expect(formatMprisMetadata({ ...EMPTY_STATE, playbackState: "stopped" })["preet:playbackStatus"]).toBe(
      "Stopped",
    );
  });
});

describe("parseMediaKeyCommand", () => {
  test("accepts every supported non-seek action", () => {
    for (const action of ["play", "pause", "toggle", "next", "previous", "stop"] as const) {
      expect(parseMediaKeyCommand({ action })).toEqual({ ok: true, command: { action } });
    }
  });

  test("accepts seek with finite non-negative positionMs and strips extra fields", () => {
    expect(parseMediaKeyCommand({ action: "seek", positionMs: 0 })).toEqual({
      ok: true,
      command: { action: "seek", positionMs: 0 },
    });
    expect(parseMediaKeyCommand({ action: "seek", positionMs: 1234.5, cookie: "SECRET" })).toEqual({
      ok: true,
      command: { action: "seek", positionMs: 1234.5 },
    });
    expect(parseMediaKeyCommand({ action: "play", positionMs: 50, token: "SECRET" })).toEqual({
      ok: true,
      command: { action: "play" },
    });
  });

  test("rejects malformed commands", () => {
    for (const raw of [
      null,
      undefined,
      0,
      1,
      "play",
      true,
      [],
      {},
      { action: "" },
      { action: "PLAY" },
      { action: "rewind" },
      { action: 1 },
      { action: "seek" },
      { action: "seek", positionMs: "100" },
      { action: "seek", positionMs: NaN },
      { action: "seek", positionMs: Infinity },
      { action: "seek", positionMs: -Infinity },
      { action: "seek", positionMs: -1 },
      { action: "seek", positionMs: null },
      { action: "seek", positionMs: undefined },
    ]) {
      const parsed = parseMediaKeyCommand(raw);
      expect(parsed.ok).toBe(false);
      if (!parsed.ok) {
        expect(typeof parsed.error).toBe("string");
        expect(parsed.error.length).toBeGreaterThan(0);
      }
    }
  });
});

describe("createMediaKeyDispatcher", () => {
  test("dispatches each action to its handler and reports success", () => {
    const calls: string[] = [];
    let seekArg: number | null = null;
    const handlers: MediaKeyHandlers = {
      onPlay: () => calls.push("play"),
      onPause: () => calls.push("pause"),
      onToggle: () => calls.push("toggle"),
      onNext: () => calls.push("next"),
      onPrevious: () => calls.push("previous"),
      onStop: () => calls.push("stop"),
      onSeek: (positionMs) => {
        seekArg = positionMs;
        calls.push("seek");
      },
    };
    const dispatch = createMediaKeyDispatcher(handlers);
    for (const action of ["play", "pause", "toggle", "next", "previous", "stop"] as const) {
      expect(dispatch({ action })).toEqual({ ok: true, action });
    }
    expect(dispatch({ action: "seek", positionMs: 4321 })).toEqual({
      ok: true,
      action: "seek",
      positionMs: 4321,
    });
    expect(calls).toEqual(["play", "pause", "toggle", "next", "previous", "stop", "seek"]);
    expect(seekArg).toBe(4321);
  });

  test("reports invalid commands without calling handlers", () => {
    let called = false;
    const dispatch = createMediaKeyDispatcher({ onPlay: () => (called = true) });
    const result = dispatch({ action: "bogus" });
    expect(result.ok).toBe(false);
    expect(called).toBe(false);

    const seekResult = dispatch({ action: "seek", positionMs: -5 });
    expect(seekResult.ok).toBe(false);
  });

  test("reports missing handlers", () => {
    const dispatch = createMediaKeyDispatcher({});
    for (const input of [
      { action: "play" },
      { action: "pause" },
      { action: "toggle" },
      { action: "next" },
      { action: "previous" },
      { action: "stop" },
      { action: "seek", positionMs: 100 },
    ]) {
      const result = dispatch(input);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error).toBe("no handler for media key action");
      }
    }
    const nullHandlers = createMediaKeyDispatcher(null as unknown as MediaKeyHandlers);
    expect(nullHandlers({ action: "play" }).ok).toBe(false);
  });

  test("catches handler throws without leaking messages or secrets", () => {
    const dispatch = createMediaKeyDispatcher({
      onPlay: () => {
        throw new Error("SECRET_ERROR_MESSAGE SAPISID=SECRET");
      },
      onSeek: () => {
        throw new Error("SECRET_SEEK_MESSAGE");
      },
    });
    const playResult = dispatch({ action: "play" });
    expect(playResult).toEqual({ ok: false, error: "media key handler failed" });
    if (!playResult.ok) {
      expect(playResult.error).not.toContain("SECRET");
      expect(playResult.error).not.toContain("SAPISID");
    }
    expect(dispatch({ action: "seek", positionMs: 10 })).toEqual({
      ok: false,
      error: "media key handler failed",
    });
  });
});

describe("createMediaKeyEmitter", () => {
  function setup(minIntervalMs?: number) {
    let clock = 1000;
    const emitted: SerializedMediaSessionState[] = [];
    let throwOnEmit = false;
    const emitter = createMediaKeyEmitter({
      minIntervalMs,
      now: () => clock,
      emit: (snapshot) => {
        if (throwOnEmit) throw new Error("SECRET_EMIT_ERROR");
        emitted.push(snapshot);
      },
    });
    return {
      emitter,
      emitted,
      advance: (ms: number) => {
        clock += ms;
      },
      setThrow: (value: boolean) => {
        throwOnEmit = value;
      },
    };
  }

  test("emits immediately on first push and deduplicates identical snapshots", () => {
    const { emitter, emitted, advance } = setup();
    expect(emitter.getLastSnapshot()).toBeNull();
    expect(emitter.push(FULL_STATE)).toBe(true);
    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toEqual(FULL_STATE);

    expect(emitter.push(FULL_STATE)).toBe(false);
    expect(emitted).toHaveLength(1);

    advance(10_000);
    expect(emitter.push({ ...FULL_STATE })).toBe(false);
    expect(emitted).toHaveLength(1);
    expect(emitter.flush()).toBe(false);
  });

  test("buffers position-only changes inside the interval, coalesces, and flushes latest", () => {
    const { emitter, emitted, advance } = setup(250);
    expect(emitter.push(FULL_STATE)).toBe(true);
    advance(100);
    expect(emitter.push({ ...FULL_STATE, positionMs: 43_000 })).toBe(false);
    advance(50);
    expect(emitter.push({ ...FULL_STATE, positionMs: 43_500 })).toBe(false);
    expect(emitter.push({ ...FULL_STATE, positionMs: 44_000 })).toBe(false);
    expect(emitted).toHaveLength(1);
    expect(emitter.getLastSnapshot()?.positionMs).toBe(42_500);

    expect(emitter.flush()).toBe(true);
    expect(emitted).toHaveLength(2);
    expect(emitted[1]?.positionMs).toBe(44_000);
    expect(emitter.getLastSnapshot()?.positionMs).toBe(44_000);
    expect(emitter.flush()).toBe(false);
  });

  test("emits immediately once the min interval has elapsed", () => {
    const { emitter, emitted, advance } = setup(250);
    expect(emitter.push(FULL_STATE)).toBe(true);
    advance(249);
    expect(emitter.push({ ...FULL_STATE, positionMs: 43_000 })).toBe(false);
    expect(emitted).toHaveLength(1);
    advance(1);
    expect(emitter.push({ ...FULL_STATE, positionMs: 43_500 })).toBe(true);
    expect(emitted).toHaveLength(2);
    expect(emitted[1]?.positionMs).toBe(43_500);
    expect(emitter.flush()).toBe(false);
  });

  test("uses the default min interval when none is provided", () => {
    const { emitter, emitted, advance } = setup();
    expect(emitter.push(FULL_STATE)).toBe(true);
    advance(DEFAULT_MEDIA_KEY_MIN_INTERVAL_MS - 1);
    expect(emitter.push({ ...FULL_STATE, positionMs: 1 })).toBe(false);
    advance(1);
    expect(emitter.push({ ...FULL_STATE, positionMs: 2 })).toBe(true);
    expect(emitted).toHaveLength(2);
  });

  test("emits immediately on track identity changes within the interval", () => {
    const changes: Array<Partial<SerializedMediaSessionState>> = [
      { title: "New Title" },
      { artist: "New Artist" },
      { album: "New Album" },
      { artworkUrl: "https://example.com/other.jpg" },
      { durationMs: 999_000 },
    ];
    for (const change of changes) {
      const { emitter, emitted, advance } = setup(10_000);
      expect(emitter.push(FULL_STATE)).toBe(true);
      advance(1);
      expect(emitter.push({ ...FULL_STATE, ...change })).toBe(true);
      expect(emitted).toHaveLength(2);
      expect(emitted[1]).toEqual({ ...FULL_STATE, ...change });
    }
  });

  test("emits immediately on playback state changes within the interval", () => {
    const { emitter, emitted, advance } = setup(10_000);
    expect(emitter.push(FULL_STATE)).toBe(true);
    advance(1);
    expect(emitter.push({ ...FULL_STATE, playbackState: "paused" })).toBe(true);
    advance(1);
    expect(emitter.push({ ...FULL_STATE, playbackState: "paused", positionMs: 43_000 })).toBe(false);
    advance(1);
    expect(emitter.push({ ...FULL_STATE, playbackState: "stopped", positionMs: 43_000 })).toBe(true);
    expect(emitted.map((s) => s.playbackState)).toEqual(["playing", "paused", "stopped"]);
  });

  test("drops stale pending snapshot when a new push matches the last emitted snapshot", () => {
    const { emitter, emitted, advance } = setup(10_000);
    expect(emitter.push(FULL_STATE)).toBe(true);
    advance(1);
    expect(emitter.push({ ...FULL_STATE, positionMs: 50_000 })).toBe(false);
    advance(1);
    expect(emitter.push(FULL_STATE)).toBe(false);
    expect(emitter.flush()).toBe(false);
    expect(emitted).toHaveLength(1);
    expect(emitter.getLastSnapshot()).toEqual(FULL_STATE);
  });

  test("sanitizes pushed input before emitting", () => {
    const { emitter, emitted } = setup();
    expect(
      emitter.push({
        title: "Song?token=SECRET",
        artist: "Artist",
        album: "Album",
        artworkUrl: "https://example.com/art.jpg?sig=SECRET",
        positionMs: 0,
        durationMs: 1000,
        playbackRate: 1,
        playbackState: "playing",
        cookie: "SECRET_COOKIE",
        authorization: "Bearer SECRET_BEARER",
        token: "SECRET_TOKEN",
      }),
    ).toBe(true);
    expect(emitted).toHaveLength(1);
    const json = JSON.stringify(emitted[0]);
    expect(json).not.toContain("SECRET");
    expect(emitted[0]?.title).toBe("Song?token=[redacted]");
    expect(emitted[0]?.artworkUrl).toBe("https://example.com/art.jpg");
    expect(emitted[0] && "cookie" in emitted[0]).toBe(false);
  });

  test("handles malformed push input as empty stopped state", () => {
    const { emitter, emitted } = setup();
    expect(emitter.push(null)).toBe(true);
    expect(emitted).toEqual([EMPTY_STATE]);
    expect(emitter.push(undefined)).toBe(false);
    expect(emitter.push([])).toBe(false);
  });

  test("swallows errors thrown by the emit callback and continues working", () => {
    const { emitter, emitted, setThrow, advance } = setup(100);
    setThrow(true);
    expect(() => emitter.push(FULL_STATE)).not.toThrow();
    expect(emitted).toHaveLength(0);
    expect(emitter.getLastSnapshot()).toEqual(FULL_STATE);

    advance(10);
    expect(emitter.push({ ...FULL_STATE, positionMs: 44_000 })).toBe(false);
    expect(() => emitter.flush()).not.toThrow();
    expect(emitter.getLastSnapshot()?.positionMs).toBe(44_000);

    setThrow(false);
    advance(100);
    expect(emitter.push({ ...FULL_STATE, positionMs: 45_000 })).toBe(true);
    expect(emitted).toHaveLength(1);
    expect(emitted[0]?.positionMs).toBe(45_000);
  });

  test("dispose clears pending and makes push/flush inert", () => {
    const { emitter, emitted, advance } = setup(1000);
    expect(emitter.push(FULL_STATE)).toBe(true);
    advance(1);
    expect(emitter.push({ ...FULL_STATE, positionMs: 45_000 })).toBe(false);
    emitter.dispose();
    expect(emitter.flush()).toBe(false);
    advance(5000);
    expect(emitter.push({ ...FULL_STATE, positionMs: 46_000 })).toBe(false);
    expect(emitter.push({ ...FULL_STATE, title: "Other" })).toBe(false);
    expect(emitter.flush()).toBe(false);
    expect(emitted).toHaveLength(1);
  });

  test("getLastSnapshot returns a defensive copy", () => {
    const { emitter } = setup();
    emitter.push(FULL_STATE);
    const snapshot = emitter.getLastSnapshot();
    expect(snapshot).toEqual(FULL_STATE);
    snapshot!.title = "Mutated";
    expect(emitter.getLastSnapshot()?.title).toBe(FULL_STATE.title);
  });

  test("respects a zero min interval", () => {
    const { emitter, emitted } = setup(0);
    expect(emitter.push(FULL_STATE)).toBe(true);
    expect(emitter.push({ ...FULL_STATE, positionMs: 1 })).toBe(true);
    expect(emitter.push({ ...FULL_STATE, positionMs: 2 })).toBe(true);
    expect(emitted).toHaveLength(3);
  });

  test("emitter and dispatcher can compose for a full media-key flow", () => {
    const { emitter, emitted, advance } = setup(50);
    const dispatch = createMediaKeyDispatcher({
      onToggle: () => {
        const last = emitter.getLastSnapshot();
        if (last) emitter.push({ ...last, playbackState: last.playbackState === "playing" ? "paused" : "playing" });
      },
    });
    const command: MediaKeyCommand = { action: "toggle" };
    expect(emitter.push(FULL_STATE)).toBe(true);
    advance(1);
    expect(dispatch(command)).toEqual({ ok: true, action: "toggle" });
    expect(emitted).toHaveLength(2);
    expect(emitted[1]?.playbackState).toBe("paused");
  });
});
