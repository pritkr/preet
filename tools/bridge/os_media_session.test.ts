import { describe, expect, test } from "bun:test";

import { MAX_MEDIA_TEXT_LEN } from "./media_keys";
import {
  MPRIS_BUS_NAME,
  type MprisPropertyMap,
  type OsMediaMetadata,
  type OsMediaPlaybackState,
  type OsMediaRemoteCommand,
  buildMprisPropertyMap,
  createLinuxMprisAdapter,
  createMacOsMediaSessionAdapter,
  createNoopOsMediaSessionAdapter,
  createOsMediaSessionAdapter,
  formatMprisMetadata,
  sanitizeOsMediaMetadata,
} from "./os_media_session";

const FULL_META: OsMediaMetadata = {
  trackId: "abc123",
  title: "Tum Hi Ho",
  artist: "Arijit Singh",
  album: "Aashiqui 2",
  artworkUrl: "https://i.ytimg.com/vi/abc/hqdefault.jpg",
  durationMs: 261_000,
  canGoNext: true,
  canGoPrevious: true,
  canSeek: true,
};

describe("sanitizeOsMediaMetadata", () => {
  test("never throws on malformed inputs and returns safe defaults", () => {
    for (const raw of [null, undefined, 42, "text", true, [], () => {}]) {
      const out = sanitizeOsMediaMetadata(raw);
      expect(out.title).toBe("");
      expect(out.artist).toBe("");
      expect(out.album).toBe("");
      expect(out.artworkUrl).toBeNull();
      expect(out.trackId).toBeNull();
      expect(out.durationMs).toBe(0);
      expect(out.canGoNext).toBe(false);
      expect(out.canGoPrevious).toBe(false);
      expect(out.canSeek).toBe(false);
    }
  });

  test("strips control chars, collapses whitespace, trims, and caps lengths", () => {
    const out = sanitizeOsMediaMetadata({
      title: "  Tum\n\tHi\r\nHo  ",
      artist: "A\x00B\x1fC\x7fD",
      album: "   ",
    });
    expect(out.title).toBe("Tum Hi Ho");
    expect(out.artist).toBe("A B C D");
    expect(out.album).toBe("");
    expect(sanitizeOsMediaMetadata({ title: "a".repeat(MAX_MEDIA_TEXT_LEN + 50), artist: "x" }).title).toHaveLength(
      MAX_MEDIA_TEXT_LEN,
    );
  });

  test("strips every C0 control character and DEL from all metadata fields", () => {
    let controls = "";
    for (let code = 0; code <= 0x1f; code += 1) controls += String.fromCharCode(code);
    controls += "\x7f";
    const out = sanitizeOsMediaMetadata({
      trackId: `tr${controls}ack`,
      title: `Ti${controls}tle`,
      artist: `Ar${controls}tist`,
      album: `Al${controls}bum`,
      artworkUrl: `https://i.ytimg.com/vi/abc/hqdefault.jpg${controls}`,
    });
    expect(out.title).toBe("Ti tle");
    expect(out.artist).toBe("Ar tist");
    expect(out.album).toBe("Al bum");
    expect(out.trackId).toBe("track");
    expect(out.artworkUrl).toBeNull();
    for (const value of [out.trackId ?? "", out.title, out.artist, out.album ?? ""]) {
      expect(value).not.toMatch(/[\x00-\x1f\x7f]/);
    }
  });

  test("redacts Authorization, Cookie, and SAPISID header text from all text fields", () => {
    const raw = {
      trackId: "Bearer TRACKSECRET",
      title: "Song Authorization: Bearer TITLESECRET",
      artist: "Cookie: SID=ARTISTCOOKIESECRET; HSID=OTHER",
      album: "SAPISID=ALBUMSAPISECRET",
      artworkUrl: "https://i.ytimg.com/vi/abc/hqdefault.jpg?po_token=POTSECRET&sig=SIGSECRET",
    };
    const out = sanitizeOsMediaMetadata(raw);
    expect(out.title).toBe("Song [redacted]");
    expect(out.artist).toBe("[redacted]");
    expect(out.album).toBe("[redacted]");
    expect(out.trackId).toBe("redacted");
    expect(out.artworkUrl).toBe("https://i.ytimg.com/vi/abc/hqdefault.jpg");
    const serialized = JSON.stringify(out);
    for (const secret of [
      "TRACKSECRET",
      "TITLESECRET",
      "ARTISTCOOKIESECRET",
      "ALBUMSAPISECRET",
      "POTSECRET",
      "SIGSECRET",
    ]) {
      expect(serialized).not.toContain(secret);
    }

    const mpris = buildMprisPropertyMap(raw, "playing", 1000);
    expect(mpris.Metadata["mpris:trackid"]).toBe("/org/mpris/MediaPlayer2/Track/redacted");
    expect(mpris.Metadata["mpris:artUrl"]).toBe("https://i.ytimg.com/vi/abc/hqdefault.jpg");
    const mprisSerialized = JSON.stringify(mpris);
    for (const secret of [
      "TRACKSECRET",
      "TITLESECRET",
      "ARTISTCOOKIESECRET",
      "ALBUMSAPISECRET",
      "POTSECRET",
      "SIGSECRET",
    ]) {
      expect(mprisSerialized).not.toContain(secret);
    }

    const published: OsMediaMetadata[] = [];
    const mac = createMacOsMediaSessionAdapter({ onPublishMetadata: (m) => published.push(m) });
    expect(mac.publishMetadata(raw as OsMediaMetadata)).toBe(true);
    expect(JSON.stringify(published)).not.toMatch(
      /TRACKSECRET|TITLESECRET|ARTISTCOOKIESECRET|ALBUMSAPISECRET|POTSECRET|SIGSECRET/,
    );

    const emissions: MprisPropertyMap[] = [];
    const linux = createLinuxMprisAdapter({ onPropertiesChanged: (p) => emissions.push(p) });
    expect(linux.publishMetadata(raw as OsMediaMetadata)).toBe(true);
    expect(JSON.stringify(emissions)).not.toMatch(
      /TRACKSECRET|TITLESECRET|ARTISTCOOKIESECRET|ALBUMSAPISECRET|POTSECRET|SIGSECRET/,
    );
  });

  test("drops non-contract auth header, cookie, and token fields from OS metadata", () => {
    const raw = {
      title: "Song",
      artist: "Artist",
      album: "Album",
      artworkUrl: "https://i.ytimg.com/vi/abc/hqdefault.jpg",
      headers: { Authorization: "Bearer HDRSECRET", Cookie: "SID=COOKIESECRET" },
      authorization: "Bearer AUTHSECRET",
      Authorization: "Bearer AUTHSECRET2",
      cookie: "SID=COOKIESECRET2; SAPISID=SAPISECRET",
      "set-cookie": "HSID=SETCOOKIESECRET",
      sapisid: "SAPISECRET2",
      poToken: "POTOKENSECRET",
      po_token: "POTOKENSECRET2",
      streamUrl: "https://rr1---sn-abc.googlevideo.com/videoplayback?sig=STREAMSIGSECRET",
      authToken: "AUTHTOKENSECRET",
      accessToken: "ACCESSTOKENSECRET",
      refreshToken: "REFRESHTOKENSECRET",
    };
    const out = sanitizeOsMediaMetadata(raw);
    expect(Object.keys(out).sort()).toEqual([
      "album",
      "artist",
      "artworkUrl",
      "canGoNext",
      "canGoPrevious",
      "canSeek",
      "durationMs",
      "title",
      "trackId",
    ]);
    expect(out.artworkUrl).toBe("https://i.ytimg.com/vi/abc/hqdefault.jpg");
    const serialized = JSON.stringify(out);
    for (const secret of [
      "HDRSECRET",
      "COOKIESECRET",
      "AUTHSECRET",
      "SAPISECRET",
      "SETCOOKIESECRET",
      "POTOKENSECRET",
      "STREAMSIGSECRET",
      "AUTHTOKENSECRET",
      "ACCESSTOKENSECRET",
      "REFRESHTOKENSECRET",
    ]) {
      expect(serialized).not.toContain(secret);
    }

    const published: Array<Record<string, unknown>> = [];
    const emissions: Array<Record<string, unknown>> = [];
    const mac = createMacOsMediaSessionAdapter({
      onPublishMetadata: (meta) => published.push(meta as unknown as Record<string, unknown>),
    });
    const linux = createLinuxMprisAdapter({
      onPropertiesChanged: (props) => emissions.push(props as unknown as Record<string, unknown>),
    });
    expect(mac.publishMetadata(raw as unknown as OsMediaMetadata)).toBe(true);
    expect(linux.publishMetadata(raw as unknown as OsMediaMetadata)).toBe(true);
    expect(Object.keys(published[0]).sort()).toEqual(Object.keys(out).sort());
    expect("mpris:artUrl" in (emissions[0].Metadata as Record<string, unknown>)).toBe(true);
    const osSerialized = JSON.stringify([published, emissions]);
    for (const secret of [
      "HDRSECRET",
      "COOKIESECRET",
      "AUTHSECRET",
      "SAPISECRET",
      "SETCOOKIESECRET",
      "POTOKENSECRET",
      "STREAMSIGSECRET",
      "AUTHTOKENSECRET",
      "ACCESSTOKENSECRET",
      "REFRESHTOKENSECRET",
    ]) {
      expect(osSerialized).not.toContain(secret);
    }
  });

  test("redacts Bearer tokens, cookies, SAPISID tokens, and sensitive query params", () => {
    expect(sanitizeOsMediaMetadata({ title: "hello Bearer eyJhbGci.secret", artist: "Artist" }).title).toBe(
      "hello [redacted]",
    );
    const cookie = sanitizeOsMediaMetadata({ title: "Cookie: SID=secret-cookie; HSID=other", artist: "Artist" }).title;
    expect(cookie).toBe("[redacted]");
    expect(cookie).not.toContain("secret-cookie");
    const sapisid = sanitizeOsMediaMetadata({ title: "SAPISID=abc123def456", artist: "Artist" }).title;
    expect(sapisid).toBe("[redacted]");
    expect(sapisid).not.toContain("abc123def456");
    const query = sanitizeOsMediaMetadata({
      title: "see https://x.test/a?po_token=POTSECRET&sig=SIGSECRET&signature=SIGNSECRET&keep=1",
      artist: "Artist",
    }).title;
    expect(query).not.toContain("POTSECRET");
    expect(query).not.toContain("SIGSECRET");
    expect(query).not.toContain("SIGNSECRET");
    expect(query).toContain("[redacted]");
    expect(query).toContain("keep=1");
  });

  test("allows relative local artwork paths and rejects traversal or queries", () => {
    expect(
      sanitizeOsMediaMetadata({ title: "Song", artist: "Artist", artworkUrl: "/local/tracks/abc123/art" }).artworkUrl,
    ).toBe("/local/tracks/abc123/art");
    for (const bad of [
      "/local/tracks/../secret/art",
      "/local/tracks/abc123/../art",
      "/local/tracks/abc%2e%2e/art",
      "/local/tracks/abc123/art?token=SECRET",
      "/local/tracks/abc123/art#frag",
      "//local/tracks/abc123/art",
      "/local/tracks//art",
      "/local/tracks/abc123/other",
    ]) {
      expect(sanitizeOsMediaMetadata({ title: "Song", artist: "Artist", artworkUrl: bad }).artworkUrl).toBeNull();
    }
  });

  test("rejects signed googlevideo URLs and strips sensitive artwork query params", () => {
    const signed = "https://rr1---sn-abc.googlevideo.com/videoplayback?id=abc&sig=SIGSECRET&expire=1";
    expect(sanitizeOsMediaMetadata({ title: "Song", artist: "Artist", artworkUrl: signed }).artworkUrl).toBeNull();

    const secretParams =
      "po_token=POTSECRET&sig=SIGSECRET&signature=SIGNSECRET&lsig=LSIGSECRET&sparams=SPARAMS&token=TOKSECRET&auth=AUTHSECRET&key=KEYSECRET&api_key=APISECRET&access_token=ACCSECRET&cookie=COOKIESECRET&sapisid=SAPISECRET";
    const artworkUrl = `https://i.ytimg.com/vi/abc/hqdefault.jpg?${secretParams}`;
    const out = sanitizeOsMediaMetadata({ title: "Song", artist: "Artist", artworkUrl }).artworkUrl;
    expect(out).toBe("https://i.ytimg.com/vi/abc/hqdefault.jpg");
    for (const secret of [
      "POTSECRET",
      "SIGSECRET",
      "SIGNSECRET",
      "LSIGSECRET",
      "SPARAMS",
      "TOKSECRET",
      "AUTHSECRET",
      "KEYSECRET",
      "APISECRET",
      "ACCSECRET",
      "COOKIESECRET",
      "SAPISECRET",
    ]) {
      expect(out ?? "").not.toContain(secret);
    }

    for (const bad of [
      "http://i.ytimg.com/vi/abc/hqdefault.jpg",
      "https://user:pass@i.ytimg.com/vi/abc/hqdefault.jpg",
      "https://127.0.0.1/art.jpg",
      "https://i.ytimg.com/art\u0000.jpg",
      "not a url",
    ]) {
      expect(sanitizeOsMediaMetadata({ title: "Song", artist: "Artist", artworkUrl: bad }).artworkUrl).toBeNull();
    }
  });

  test("excludes signed googlevideo stream hosts across URL forms and adapter surfaces", () => {
    for (const url of [
      "https://googlevideo.com/videoplayback",
      "https://rr1---sn-abc.googlevideo.com/videoplayback",
      "https://a.b.googlevideo.com/videoplayback?expire=1",
      "https://rr1---sn-abc.GOOGLEVIDEO.COM/videoplayback?expire=1",
      "https://rr1---sn-abc.googlevideo.com/videoplayback?id=abc&expire=1&ip=1.2.3.4",
    ]) {
      expect(sanitizeOsMediaMetadata({ title: "Song", artist: "Artist", artworkUrl: url }).artworkUrl).toBeNull();
    }

    const lookalike = sanitizeOsMediaMetadata({
      title: "Song",
      artist: "Artist",
      artworkUrl:
        "https://googlevideo.com.evil.test/art.jpg?sig=SIGSECRET&signature=SIGNSECRET&po_token=POTSECRET&keep=1",
    }).artworkUrl;
    expect(lookalike).toBe("https://googlevideo.com.evil.test/art.jpg?keep=1");
    expect(lookalike ?? "").not.toMatch(/SIGSECRET|SIGNSECRET|POTSECRET/);

    const published: OsMediaMetadata[] = [];
    const mac = createMacOsMediaSessionAdapter({ onPublishMetadata: (meta) => published.push(meta) });
    expect(
      mac.publishMetadata({
        title: "Song",
        artist: "Artist",
        artworkUrl: "https://rr1---sn-abc.googlevideo.com/videoplayback?id=abc&sig=SIGSECRET",
      }),
    ).toBe(true);
    expect(published[0].artworkUrl).toBeNull();
    expect(JSON.stringify(published)).not.toContain("googlevideo");

    const emissions: MprisPropertyMap[] = [];
    const linux = createLinuxMprisAdapter({ onPropertiesChanged: (props) => emissions.push(props) });
    expect(
      linux.publishMetadata({
        title: "Song",
        artist: "Artist",
        artworkUrl: "https://rr1---sn-abc.googlevideo.com/videoplayback?id=abc&sig=SIGSECRET",
      }),
    ).toBe(true);
    expect("mpris:artUrl" in emissions[0].Metadata).toBe(false);
    expect(JSON.stringify(emissions)).not.toContain("googlevideo");
    expect(JSON.stringify(emissions)).not.toContain("SIGSECRET");
  });

  test("normalizes duration and boolean capability flags strictly", () => {
    const out = sanitizeOsMediaMetadata({
      title: "Song",
      artist: "Artist",
      durationMs: -50,
      canGoNext: "yes",
      canGoPrevious: true,
      canSeek: 1,
    });
    expect(out.durationMs).toBe(0);
    expect(out.canGoNext).toBe(false);
    expect(out.canGoPrevious).toBe(true);
    expect(out.canSeek).toBe(false);
    expect(sanitizeOsMediaMetadata({ title: "S", artist: "A", durationMs: Number.NaN }).durationMs).toBe(0);
    expect(sanitizeOsMediaMetadata({ title: "S", artist: "A", durationMs: 1234.9 }).durationMs).toBe(1234);
  });
});

describe("formatMprisMetadata", () => {
  test("builds the MPRIS2 metadata map with microsecond length", () => {
    const meta = formatMprisMetadata(FULL_META);
    expect(meta["mpris:trackid"]).toBe("/org/mpris/MediaPlayer2/Track/abc123");
    expect(meta["xesam:title"]).toBe("Tum Hi Ho");
    expect(meta["xesam:artist"]).toEqual(["Arijit Singh"]);
    expect(meta["xesam:album"]).toBe("Aashiqui 2");
    expect(meta["mpris:artUrl"]).toBe("https://i.ytimg.com/vi/abc/hqdefault.jpg");
    expect(meta["mpris:length"]).toBe(261_000_000);
  });

  test("omits optional artwork and length and handles missing fields", () => {
    const meta = formatMprisMetadata({ title: "Song", artist: "" });
    expect(meta["mpris:trackid"]).toBe("/org/mpris/MediaPlayer2/Track/0");
    expect(meta["xesam:title"]).toBe("Song");
    expect(meta["xesam:artist"]).toEqual([]);
    expect(meta["xesam:album"]).toBe("");
    expect("mpris:artUrl" in meta).toBe(false);
    expect("mpris:length" in meta).toBe(false);

    const empty = formatMprisMetadata(null);
    expect(empty["xesam:title"]).toBe("");
    expect(empty["mpris:trackid"]).toBe("/org/mpris/MediaPlayer2/Track/0");
  });

  test("sanitizes track ids into safe MPRIS object paths", () => {
    expect(formatMprisMetadata({ title: "Song", artist: "Artist", trackId: "abc_123-XYZ" })["mpris:trackid"]).toBe(
      "/org/mpris/MediaPlayer2/Track/abc_123-XYZ",
    );
    const traversal = formatMprisMetadata({ title: "Song", artist: "Artist", trackId: "../../evil\u0000id" });
    expect(traversal["mpris:trackid"]).toBe("/org/mpris/MediaPlayer2/Track/evilid");
    expect(traversal["mpris:trackid"]).not.toContain("..");
    expect(formatMprisMetadata({ title: "Song", artist: "Artist", trackId: "../.." })["mpris:trackid"]).toBe(
      "/org/mpris/MediaPlayer2/Track/0",
    );
    const secret = formatMprisMetadata({ title: "Song", artist: "Artist", trackId: "Bearer SECRETTOKEN" });
    expect(secret["mpris:trackid"]).not.toContain("SECRETTOKEN");
  });
});

describe("buildMprisPropertyMap", () => {
  test("projects PlaybackStatus casing and capability flags", () => {
    const playing = buildMprisPropertyMap(FULL_META, "playing", 42_500);
    expect(playing.PlaybackStatus).toBe("Playing");
    expect(playing.Position).toBe(42_500_000);
    expect(playing.CanGoNext).toBe(true);
    expect(playing.CanGoPrevious).toBe(true);
    expect(playing.CanSeek).toBe(true);
    expect(playing.CanPlay).toBe(true);
    expect(playing.CanPause).toBe(true);
    expect(playing.CanControl).toBe(true);
    expect(playing.Metadata["mpris:trackid"]).toBe("/org/mpris/MediaPlayer2/Track/abc123");
    expect(playing.Metadata["mpris:length"]).toBe(261_000_000);

    expect(buildMprisPropertyMap(FULL_META, "paused", 0).PlaybackStatus).toBe("Paused");
    expect(buildMprisPropertyMap(FULL_META, "stopped").PlaybackStatus).toBe("Stopped");
    expect(buildMprisPropertyMap(FULL_META, "bogus").PlaybackStatus).toBe("Stopped");

    const minimal = buildMprisPropertyMap({ title: "Song", artist: "Artist" }, "paused");
    expect(minimal.CanGoNext).toBe(false);
    expect(minimal.CanGoPrevious).toBe(false);
    expect(minimal.CanSeek).toBe(false);
    expect(minimal.Position).toBe(0);
    expect(minimal.Metadata["mpris:artUrl"]).toBeUndefined();
  });

  test("strips control characters from projected metadata and rejects dirty artwork", () => {
    const props = buildMprisPropertyMap(
      {
        trackId: "tr\u0000ack\u001fid\u007f",
        title: "  Ti\u0000tle\nName\t ",
        artist: "Art\u0007ist",
        album: "Al\u000bbum\u007f",
        artworkUrl: "https://i.ytimg.com/vi/abc/hqdefault.jpg\u007f",
        durationMs: 1000,
      },
      "playing",
      10,
    );
    expect(props.Metadata["mpris:trackid"]).toBe("/org/mpris/MediaPlayer2/Track/trackid");
    expect(props.Metadata["xesam:title"]).toBe("Ti tle Name");
    expect(props.Metadata["xesam:artist"]).toEqual(["Art ist"]);
    expect(props.Metadata["xesam:album"]).toBe("Al bum");
    expect("mpris:artUrl" in props.Metadata).toBe(false);
    for (const value of [
      props.Metadata["mpris:trackid"],
      props.Metadata["xesam:title"],
      props.Metadata["xesam:artist"][0],
      props.Metadata["xesam:album"],
    ]) {
      expect(value).not.toMatch(/[\x00-\x1f\x7f]/);
    }
  });

  test("keeps Position a non-negative integer number of microseconds", () => {
    expect(buildMprisPropertyMap(FULL_META, "playing", 1.5).Position).toBe(1500);
    expect(buildMprisPropertyMap(FULL_META, "playing", -100).Position).toBe(0);
    expect(buildMprisPropertyMap(FULL_META, "playing", Number.NaN).Position).toBe(0);
    expect(buildMprisPropertyMap(FULL_META, "playing", Number.POSITIVE_INFINITY).Position).toBe(0);
    expect(buildMprisPropertyMap(FULL_META, "playing").Position).toBe(0);
    expect(Number.isInteger(buildMprisPropertyMap(FULL_META, "playing", 12.3456).Position)).toBe(true);
  });
});

describe("createMacOsMediaSessionAdapter", () => {
  test("publishes sanitized metadata and normalized playback state through hooks", () => {
    const publishedMeta: OsMediaMetadata[] = [];
    const publishedStates: Array<{ state: OsMediaPlaybackState; positionMs: number }> = [];
    const adapter = createMacOsMediaSessionAdapter({
      onPublishMetadata: (meta) => publishedMeta.push(meta),
      onPublishPlaybackState: (state, positionMs) => publishedStates.push({ state, positionMs }),
    });
    expect(adapter.platform).toBe("darwin");

    const dirty: OsMediaMetadata = {
      trackId: "t1",
      title: "  Song\nTitle  ",
      artist: "Artist",
      artworkUrl: "/local/tracks/t1/art",
    };
    expect(adapter.publishMetadata(dirty)).toBe(true);
    expect(publishedMeta).toHaveLength(1);
    expect(publishedMeta[0].title).toBe("Song Title");
    expect(publishedMeta[0].artworkUrl).toBe("/local/tracks/t1/art");
    expect(publishedMeta[0].trackId).toBe("t1");

    expect(adapter.publishPlaybackState("playing", 1234.9)).toBe(true);
    expect(publishedStates).toEqual([{ state: "playing", positionMs: 1234 }]);
    expect(adapter.publishPlaybackState("bogus" as OsMediaPlaybackState, -5)).toBe(true);
    expect(publishedStates[1]).toEqual({ state: "stopped", positionMs: 0 });
    expect(adapter.publishPlaybackState("paused")).toBe(true);
    expect(publishedStates[2]).toEqual({ state: "paused", positionMs: 0 });
  });

  test("returns false without throwing when hooks are missing or throw", () => {
    const noHooks = createMacOsMediaSessionAdapter();
    expect(noHooks.publishMetadata(FULL_META)).toBe(false);
    expect(noHooks.publishPlaybackState("playing", 10)).toBe(false);

    const throwing = createMacOsMediaSessionAdapter({
      onPublishMetadata: () => {
        throw new Error("native failed");
      },
      onPublishPlaybackState: () => {
        throw new Error("native failed");
      },
    });
    expect(throwing.publishMetadata(FULL_META)).toBe(false);
    expect(throwing.publishPlaybackState("playing", 10)).toBe(false);
  });

  test("dispatches remote commands with subscribe/unsubscribe semantics", () => {
    const adapter = createMacOsMediaSessionAdapter();
    const received: OsMediaRemoteCommand[] = [];
    const unsubscribe = adapter.onRemoteCommand((cmd) => received.push(cmd));

    expect(adapter.dispatchRemoteCommand({ type: "play" })).toBe(true);
    expect(adapter.dispatchRemoteCommand({ type: "seek", positionMs: 1500.9 })).toBe(true);
    expect(adapter.dispatchRemoteCommand({ type: "next", extra: "ignored" })).toBe(true);
    expect(received).toEqual([
      { type: "play" },
      { type: "seek", positionMs: 1500 },
      { type: "next" },
    ]);

    for (const bad of [
      null,
      undefined,
      "play",
      {},
      { type: "bogus" },
      { type: "seek" },
      { type: "seek", positionMs: -1 },
      { type: "seek", positionMs: Number.NaN },
      { type: "seek", positionMs: "10" },
    ]) {
      expect(adapter.dispatchRemoteCommand(bad)).toBe(false);
    }

    unsubscribe();
    unsubscribe();
    expect(adapter.dispatchRemoteCommand({ type: "pause" })).toBe(false);
    expect(received).toHaveLength(3);
  });

  test("isolates throwing listeners and ignores invalid listeners", () => {
    const adapter = createMacOsMediaSessionAdapter();
    const calls: string[] = [];
    adapter.onRemoteCommand(() => {
      calls.push("first");
      throw new Error("listener failed");
    });
    adapter.onRemoteCommand((cmd) => {
      calls.push(`second:${cmd.type}`);
    });
    expect(() => adapter.dispatchRemoteCommand({ type: "toggle" })).not.toThrow();
    expect(calls).toEqual(["first", "second:toggle"]);

    const badUnsub = adapter.onRemoteCommand(
      undefined as unknown as (cmd: OsMediaRemoteCommand) => void,
    );
    expect(typeof badUnsub).toBe("function");
    expect(() => badUnsub()).not.toThrow();
  });

  test("stops publishing and dispatching after dispose", () => {
    const published: OsMediaMetadata[] = [];
    const adapter = createMacOsMediaSessionAdapter({
      onPublishMetadata: (meta) => published.push(meta),
    });
    const received: OsMediaRemoteCommand[] = [];
    const unsubscribe = adapter.onRemoteCommand((cmd) => received.push(cmd));

    adapter.dispose();
    expect(adapter.publishMetadata(FULL_META)).toBe(false);
    expect(adapter.publishPlaybackState("playing", 10)).toBe(false);
    expect(adapter.dispatchRemoteCommand({ type: "play" })).toBe(false);
    expect(published).toHaveLength(0);
    expect(received).toHaveLength(0);
    expect(() => unsubscribe()).not.toThrow();
    expect(() => adapter.dispose()).not.toThrow();
  });
});

describe("createLinuxMprisAdapter", () => {
  test("exposes the Preet MPRIS bus name", () => {
    expect(MPRIS_BUS_NAME).toBe("org.mpris.MediaPlayer2.preet");
  });

  test("emits org.mpris.MediaPlayer2.Player property maps through onPropertiesChanged", () => {
    const emissions: MprisPropertyMap[] = [];
    const adapter = createLinuxMprisAdapter({ onPropertiesChanged: (props) => emissions.push(props) });
    expect(adapter.platform).toBe("linux");

    const meta: OsMediaMetadata = {
      trackId: "abc123",
      title: "  Song\nTitle  ",
      artist: "Artist",
      album: "Album",
      artworkUrl: "/local/tracks/abc123/art",
      durationMs: 200_000,
      canGoNext: true,
      canGoPrevious: false,
      canSeek: true,
    };

    expect(adapter.publishMetadata(meta)).toBe(true);
    expect(emissions).toHaveLength(1);
    expect(emissions[0].Metadata["mpris:trackid"]).toBe("/org/mpris/MediaPlayer2/Track/abc123");
    expect(emissions[0].Metadata["xesam:title"]).toBe("Song Title");
    expect(emissions[0].Metadata["mpris:artUrl"]).toBe("/local/tracks/abc123/art");
    expect(emissions[0].Metadata["mpris:length"]).toBe(200_000_000);
    expect(emissions[0].PlaybackStatus).toBe("Stopped");
    expect(emissions[0].Position).toBe(0);
    expect(emissions[0].CanGoNext).toBe(true);
    expect(emissions[0].CanGoPrevious).toBe(false);
    expect(emissions[0].CanSeek).toBe(true);

    expect(adapter.publishPlaybackState("playing", 12_345)).toBe(true);
    expect(emissions).toHaveLength(2);
    expect(emissions[1].PlaybackStatus).toBe("Playing");
    expect(emissions[1].Position).toBe(12_345_000);
    expect(emissions[1].Metadata["xesam:title"]).toBe("Song Title");

    expect(adapter.publishPlaybackState("paused")).toBe(true);
    expect(emissions).toHaveLength(3);
    expect(emissions[2].PlaybackStatus).toBe("Paused");
    expect(emissions[2].Position).toBe(12_345_000);
  });

  test("returns false without throwing when no hook or a throwing hook is configured", () => {
    const adapter = createLinuxMprisAdapter();
    expect(adapter.publishMetadata(FULL_META)).toBe(false);
    expect(adapter.publishPlaybackState("playing", 0)).toBe(false);

    const throwing = createLinuxMprisAdapter({
      onPropertiesChanged: () => {
        throw new Error("dbus failed");
      },
    });
    expect(throwing.publishMetadata(FULL_META)).toBe(false);
    expect(throwing.publishPlaybackState("playing", 250)).toBe(false);
  });

  test("dispatches remote commands and stops after dispose", () => {
    const adapter = createLinuxMprisAdapter({ onPropertiesChanged: () => {} });
    const received: OsMediaRemoteCommand[] = [];
    const unsubscribe = adapter.onRemoteCommand((cmd) => received.push(cmd));

    expect(adapter.dispatchRemoteCommand({ type: "previous" })).toBe(true);
    expect(adapter.dispatchRemoteCommand({ type: "seek", positionMs: 500 })).toBe(true);
    expect(received).toEqual([{ type: "previous" }, { type: "seek", positionMs: 500 }]);

    unsubscribe();
    expect(adapter.dispatchRemoteCommand({ type: "next" })).toBe(false);
    expect(adapter.dispatchRemoteCommand({ type: "bogus" })).toBe(false);

    adapter.onRemoteCommand((cmd) => received.push(cmd));
    adapter.dispose();
    expect(adapter.publishMetadata(FULL_META)).toBe(false);
    expect(adapter.publishPlaybackState("playing", 10)).toBe(false);
    expect(adapter.dispatchRemoteCommand({ type: "play" })).toBe(false);
    expect(received).toHaveLength(2);
  });
});

describe("createNoopOsMediaSessionAdapter", () => {
  test("is an inert safe fallback", () => {
    const adapter = createNoopOsMediaSessionAdapter();
    expect(adapter.platform).toBe("noop");
    expect(adapter.publishMetadata(FULL_META)).toBe(false);
    expect(adapter.publishPlaybackState("playing", 1000)).toBe(false);
    const unsubscribe = adapter.onRemoteCommand(() => {});
    expect(typeof unsubscribe).toBe("function");
    expect(() => unsubscribe()).not.toThrow();
    expect(() => adapter.dispose()).not.toThrow();
  });
});

describe("createOsMediaSessionAdapter", () => {
  test("selects the explicit platform and forwards hooks", () => {
    const published: OsMediaMetadata[] = [];
    const mac = createOsMediaSessionAdapter({
      platform: "darwin",
      onPublishMetadata: (meta) => published.push(meta),
    });
    expect(mac.platform).toBe("darwin");
    expect(mac.publishMetadata({ title: "Song", artist: "Artist" })).toBe(true);
    expect(published[0].title).toBe("Song");

    const properties: MprisPropertyMap[] = [];
    const linux = createOsMediaSessionAdapter({
      platform: "linux",
      onPropertiesChanged: (props) => properties.push(props),
    });
    expect(linux.platform).toBe("linux");
    expect(linux.publishPlaybackState("playing", 500)).toBe(true);
    expect(properties).toHaveLength(1);
    expect(properties[0].PlaybackStatus).toBe("Playing");
    expect(properties[0].Position).toBe(500_000);
  });

  test("falls back to noop when disabled or on unsupported platforms", () => {
    expect(createOsMediaSessionAdapter({ enabled: false, platform: "darwin" }).platform).toBe("noop");
    expect(createOsMediaSessionAdapter({ enabled: false, platform: "linux" }).platform).toBe("noop");
    expect(createOsMediaSessionAdapter({ platform: "win32" }).platform).toBe("noop");
    expect(createOsMediaSessionAdapter({ platform: "freebsd" }).platform).toBe("noop");
    expect(createOsMediaSessionAdapter({ platform: "noop" }).platform).toBe("noop");

    const disabled = createOsMediaSessionAdapter({
      enabled: false,
      platform: "darwin",
      onPublishMetadata: () => {
        throw new Error("must not run when disabled");
      },
    });
    expect(disabled.publishMetadata(FULL_META)).toBe(false);

    const unsupported = createOsMediaSessionAdapter({
      platform: "win32",
      onPublishMetadata: () => {
        throw new Error("must not run on unsupported platforms");
      },
    });
    expect(unsupported.publishMetadata(FULL_META)).toBe(false);
  });

  test("defaults to the current process platform and enabled true", () => {
    const expected = process.platform === "darwin" ? "darwin" : process.platform === "linux" ? "linux" : "noop";
    expect(createOsMediaSessionAdapter().platform).toBe(expected);
    expect(createOsMediaSessionAdapter({ enabled: true }).platform).toBe(expected);
  });
});
