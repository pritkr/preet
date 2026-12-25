import { describe, expect, test } from "bun:test";
import type { YtMusicTrack } from "../../live_media";
import {
  exploreItemToTrack,
  filterTracksPure,
  selectBrowseViewState,
} from "./browse_helpers";

const kesariya: YtMusicTrack = {
  videoId: "abc123",
  title: "Kesariya",
  artist: "Arijit Singh",
  album: "Brahmastra",
  durationText: "4:28",
  durationMs: 268000,
  thumbnailUrl: "https://img.example/kesariya.jpg",
};

const ramSiyaRam: YtMusicTrack = {
  videoId: "def456",
  title: "Ram Siya Ram",
  artist: "Sachet Tandon",
  album: "Adipurush",
  durationText: "3:50",
  durationMs: 230000,
  thumbnailUrl: "https://img.example/ram.jpg",
};

const qawwali: YtMusicTrack = {
  videoId: "dev789",
  title: "क़िस्मत",
  artist: "नुसरत फ़तेह अली ख़ान",
  album: "क़व्वाली संग्रह",
  durationText: "6:12",
  durationMs: 372000,
  thumbnailUrl: "https://img.example/qawwali.jpg",
};

const allTracks: readonly YtMusicTrack[] = [kesariya, ramSiyaRam, qawwali];

describe("exploreItemToTrack", () => {
  test("maps Explore fields into a track and trims whitespace", () => {
    const track = exploreItemToTrack(
      {
        videoId: "  vid123  ",
        title: "  Kesariya  ",
        subtitle: "  Arijit Singh  ",
        thumbnailUrl: "  https://img.example/cover.jpg  ",
      },
      "  Brahmastra  ",
    );

    expect(track).toEqual({
      videoId: "vid123",
      title: "Kesariya",
      artist: "Arijit Singh",
      album: "Brahmastra",
      durationText: "",
      durationMs: 0,
      thumbnailUrl: "https://img.example/cover.jpg",
    });
  });

  test("returns null when videoId is missing, empty, or whitespace", () => {
    expect(
      exploreItemToTrack({ title: "No ID", subtitle: "Someone" }, "Shelf"),
    ).toBeNull();
    expect(
      exploreItemToTrack({ videoId: "", title: "Empty ID" }, "Shelf"),
    ).toBeNull();
    expect(
      exploreItemToTrack({ videoId: "   \t\n  ", title: "Blank ID" }, "Shelf"),
    ).toBeNull();
  });

  test("falls back to YouTube Music when subtitle is missing or blank", () => {
    const missingSubtitle = exploreItemToTrack(
      { videoId: "v1", title: "Song One" },
      "Trending",
    );
    expect(missingSubtitle?.artist).toBe("YouTube Music");
    expect(missingSubtitle?.thumbnailUrl).toBe("");
    expect(missingSubtitle?.durationText).toBe("");
    expect(missingSubtitle?.durationMs).toBe(0);

    const blankSubtitle = exploreItemToTrack(
      { videoId: "v2", title: "Song Two", subtitle: "   " },
      "Trending",
    );
    expect(blankSubtitle?.artist).toBe("YouTube Music");
  });

  test("preserves Devanagari title, artist, and shelf name", () => {
    const track = exploreItemToTrack(
      {
        videoId: "dev001",
        title: "  केशरिया  ",
        subtitle: "  अरिजित सिंग  ",
        thumbnailUrl: "  https://img.example/dev.jpg  ",
      },
      "  ब्रह्मास्त्र  ",
    );

    expect(track).toEqual({
      videoId: "dev001",
      title: "केशरिया",
      artist: "अरिजित सिंग",
      album: "ब्रह्मास्त्र",
      durationText: "",
      durationMs: 0,
      thumbnailUrl: "https://img.example/dev.jpg",
    });
  });
});

describe("filterTracksPure", () => {
  test("returns a shallow copy for empty or whitespace queries", () => {
    const empty = filterTracksPure(allTracks, "");
    expect(empty).toEqual(allTracks);
    expect(empty).not.toBe(allTracks);

    const whitespace = filterTracksPure(allTracks, "   \t\n ");
    expect(whitespace).toEqual(allTracks);
    expect(whitespace).not.toBe(allTracks);
  });

  test("matches English title, artist, and album case-insensitively", () => {
    expect(filterTracksPure(allTracks, "KESARIYA")).toEqual([kesariya]);
    expect(filterTracksPure(allTracks, "arijit singh")).toEqual([kesariya]);
    expect(filterTracksPure(allTracks, "Adipurush")).toEqual([ramSiyaRam]);
    expect(filterTracksPure(allTracks, "  kEsArIyA  ")).toEqual([kesariya]);
  });

  test("matches Devanagari title, artist, and album without breaking marks", () => {
    expect(filterTracksPure(allTracks, "क़िस्मत")).toEqual([
      qawwali,
    ]);
    expect(filterTracksPure(allTracks, "नुसरत")).toEqual([
      qawwali,
    ]);
    expect(filterTracksPure(allTracks, "क़व्वाली")).toEqual([
      qawwali,
    ]);
  });

  test("normalizes precomposed vs decomposed Devanagari forms to the same match", () => {
    const precomposed = String.fromCodePoint(0x0958, 0x093f, 0x0938, 0x094d, 0x092e, 0x0924);
    const decomposed = String.fromCodePoint(0x0915, 0x093c, 0x093f, 0x0938, 0x094d, 0x092e, 0x0924);
    expect(precomposed).not.toBe(decomposed);
    expect(precomposed.normalize("NFC")).toBe(decomposed.normalize("NFC"));
    expect(filterTracksPure(allTracks, decomposed)).toEqual([qawwali]);
    expect(filterTracksPure(allTracks, precomposed)).toEqual([qawwali]);
  });

  test("supports multi-token queries spanning title and artist", () => {
    expect(filterTracksPure(allTracks, "kesariya arijit")).toEqual([kesariya]);
    expect(filterTracksPure(allTracks, "sachet ram")).toEqual([ramSiyaRam]);
  });

  test("returns no matches for unrelated queries and preserves order", () => {
    expect(filterTracksPure(allTracks, "no-such-track")).toEqual([]);

    const matched = filterTracksPure([kesariya, qawwali, ramSiyaRam], "a");
    expect(matched).toEqual([kesariya, ramSiyaRam]);
    expect(matched[0]).toBe(kesariya);
    expect(matched[1]).toBe(ramSiyaRam);
  });

  test("tolerates missing runtime fields without throwing", () => {
    const partial = [
      { videoId: "partial", title: "Only Title" } as YtMusicTrack,
    ];
    expect(filterTracksPure(partial, "only title")).toEqual(partial);
    expect(filterTracksPure(partial, "anything else")).toEqual([]);
  });
});

describe("selectBrowseViewState", () => {
  test("error wins over empty and ready", () => {
    expect(
      selectBrowseViewState({ loading: false, error: "Offline", count: 0 }),
    ).toBe("error");
    expect(
      selectBrowseViewState({ loading: false, error: "Offline", count: 5 }),
    ).toBe("error");
    expect(
      selectBrowseViewState({ loading: true, error: "Offline", count: 0 }),
    ).toBe("error");
  });

  test("whitespace-only error is treated as no error", () => {
    expect(
      selectBrowseViewState({ loading: false, error: "   ", count: 0 }),
    ).toBe("empty");
    expect(
      selectBrowseViewState({ loading: false, error: null, count: 2 }),
    ).toBe("ready");
  });

  test("loading wins when count is zero", () => {
    expect(
      selectBrowseViewState({ loading: true, error: null, count: 0 }),
    ).toBe("loading");
    expect(
      selectBrowseViewState({ loading: true, count: 0 }),
    ).toBe("loading");
  });

  test("loading with existing items stays ready while refreshing", () => {
    expect(
      selectBrowseViewState({ loading: true, error: null, count: 3 }),
    ).toBe("ready");
  });

  test("empty only when not loading, no error, and count is zero", () => {
    expect(
      selectBrowseViewState({ loading: false, error: null, count: 0 }),
    ).toBe("empty");
    expect(
      selectBrowseViewState({ loading: false, error: null, count: -2 }),
    ).toBe("empty");
  });

  test("ready when items exist and there is no error", () => {
    expect(
      selectBrowseViewState({ loading: false, error: null, count: 1 }),
    ).toBe("ready");
    expect(
      selectBrowseViewState({ loading: false, count: 12 }),
    ).toBe("ready");
  });
});


describe("edge cases (DS-3 audit — pins current behavior)", () => {
  test("zero-width videoId is NOT rejected by trim()", () => {
    // U+200B ZWSP is not ECMAScript WhiteSpace, so cleanText keeps it.
    const track = exploreItemToTrack({ videoId: "\u200B", title: "Ghost" }, "Shelf");
    expect(track).not.toBeNull();
    expect(track?.videoId).toBe("\u200B");
    // U+200C ZWNJ is likewise kept (common inside Devanagari text).
    const zwnj = exploreItemToTrack({ videoId: "\u200C", title: "Ghost2" }, "Shelf");
    expect(zwnj?.videoId).toBe("\u200C");
  });

  test("videoId with internal whitespace is accepted verbatim", () => {
    const track = exploreItemToTrack({ videoId: "ab cd", title: "Gap" }, "Shelf");
    expect(track?.videoId).toBe("ab cd");
  });

  test("lowercasing after NFC breaks Turkish dotted capital I matching", () => {
    const track: YtMusicTrack = {
      videoId: "tr1",
      title: "İstanbul",
      artist: "Sanatçı",
      album: "Albüm",
      durationText: "",
      durationMs: 0,
      thumbnailUrl: "",
    };
    // "İ".toLowerCase() is "i" + U+0307 (decomposed), so plain "istanbul" misses.
    expect(filterTracksPure([track], "istanbul")).toEqual([]);
    expect(filterTracksPure([track], "İSTANBUL")).toEqual([track]);
  });

  test("bare combining marks are treated as whole tokens", () => {
    // U+094D (virama) alone matches any track containing a conjunct.
    expect(filterTracksPure([kesariya, ramSiyaRam, qawwali], "\u094D")).toEqual([
      qawwali,
    ]);
    // U+093C (nukta) alone matches any track the NFC step left in decomposed nukta form.
    expect(filterTracksPure([kesariya, ramSiyaRam, qawwali], "\u093C")).toEqual([
      qawwali,
    ]);
  });

  test("selectBrowseViewState count edge values", () => {
    expect(selectBrowseViewState({ loading: false, count: 0.5 })).toBe("ready");
    // NaN / Infinity are coerced to 0 by the Number.isFinite guard
    expect(selectBrowseViewState({ loading: false, count: Number.NaN })).toBe("empty");
    expect(selectBrowseViewState({ loading: true, count: Number.POSITIVE_INFINITY })).toBe("loading");
    // negative count while loading still reports loading
    expect(selectBrowseViewState({ loading: true, count: -1 })).toBe("loading");
    // zero-width-only error string is still treated as an error
    expect(selectBrowseViewState({ loading: false, error: "\u200B", count: 3 })).toBe("error");
    // error wins over loading+items
    expect(selectBrowseViewState({ loading: true, error: "Boom", count: 3 })).toBe("error");
  });
});
