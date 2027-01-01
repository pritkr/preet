import { describe, expect, it } from "bun:test";
import {
  filterLocalTracks,
  getAudioExtension,
  isSupportedAudioExtension,
  normalizeLocalPath,
  parseFilenameMetadata,
  sortLocalTracks,
  SUPPORTED_LOCAL_AUDIO_EXTENSIONS,
  toPlaybackTrack,
  type LocalTrack,
} from "./local_track";

function makeTrack(
  overrides: Partial<LocalTrack> & Pick<LocalTrack, "id" | "title" | "artist">,
): LocalTrack {
  return {
    id: overrides.id,
    title: overrides.title,
    artist: overrides.artist,
    path: overrides.path ?? `/music/${overrides.id}.mp3`,
    extension: overrides.extension ?? ".mp3",
    sizeBytes: overrides.sizeBytes ?? 1024,
    mtimeMs: overrides.mtimeMs ?? 1_700_000_000_000,
    metadataSource: overrides.metadataSource ?? "filename",
    ...(overrides.album !== undefined ? { album: overrides.album } : {}),
    ...(overrides.year !== undefined ? { year: overrides.year } : {}),
    ...(overrides.trackNumber !== undefined ? { trackNumber: overrides.trackNumber } : {}),
  };
}

describe("local_track", () => {
  describe("SUPPORTED_LOCAL_AUDIO_EXTENSIONS", () => {
    it("lists exactly the supported audio extensions in order", () => {
      expect(SUPPORTED_LOCAL_AUDIO_EXTENSIONS).toEqual([
        ".mp3",
        ".m4a",
        ".flac",
        ".ogg",
        ".wav",
        ".opus",
      ]);
    });
  });

  describe("getAudioExtension", () => {
    it("normalizes uppercase and mixed-case extensions", () => {
      expect(getAudioExtension("SONG.MP3")).toBe(".mp3");
      expect(getAudioExtension("Track.M4a")).toBe(".m4a");
      expect(getAudioExtension("Voice.FlAc")).toBe(".flac");
      expect(getAudioExtension("Clip.OGG")).toBe(".ogg");
      expect(getAudioExtension("Sample.WAV")).toBe(".wav");
      expect(getAudioExtension("Mix.Opus")).toBe(".opus");
    });

    it("handles nested paths with forward and Windows separators", () => {
      expect(getAudioExtension("/music/2024/Album/Track 01.ogg")).toBe(".ogg");
      expect(getAudioExtension("C:\\Music\\Songs\\Track 02.wav")).toBe(".wav");
      expect(getAudioExtension("\\\\server\\share\\music\\track.opus")).toBe(".opus");
      expect(getAudioExtension("./relative/dir/song.flac")).toBe(".flac");
    });

    it("handles Devanagari and other Unicode filenames with ASCII extensions", () => {
      expect(getAudioExtension("कुमार - चाँदनी रात.mp3")).toBe(".mp3");
      expect(getAudioExtension("/संगीत/कुमार/०१ - चाँदनी रात.FLAC")).toBe(".flac");
      expect(getAudioExtension("C:\\संगीत\\कुमार\\कृष्णा.M4A")).toBe(".m4a");
      expect(getAudioExtension("🎵/माँ तुझे सलाम.opus")).toBe(".opus");
      expect(getAudioExtension("०१ - गाना.MP3")).toBe(".mp3");
    });

    it("trims Unicode whitespace around Devanagari paths", () => {
      expect(getAudioExtension("  /संगीत/गाना.mp3  ")).toBe(".mp3");
      expect(getAudioExtension("\u00A0/संगीत/गाना.flac\u3000")).toBe(".flac");
    });

    it("strips query strings and fragments after Devanagari paths", () => {
      expect(
        getAudioExtension("https://उदाहरण.भारत/संगीत/गाना.mp3?गुणवत्ता=उच्च"),
      ).toBe(".mp3");
      expect(getAudioExtension("/संगीत/गाना.flac#खंड")).toBe(".flac");
      expect(getAudioExtension("गाना?redirect=/नकली.mp3")).toBeNull();
      expect(getAudioExtension("गाना#/नकली.flac")).toBeNull();
    });

    it("rejects non-ASCII, fullwidth, homoglyph, and zero-width extensions", () => {
      expect(getAudioExtension("गाना.एमपी3")).toBeNull();
      expect(getAudioExtension("गाना.mp३")).toBeNull();
      expect(getAudioExtension("गाना.ｍｐ３")).toBeNull();
      expect(getAudioExtension("गाना.m\u04403")).toBeNull();
      expect(getAudioExtension("गाना．mp3")).toBeNull();
      expect(getAudioExtension("गाना.🎵")).toBeNull();
      expect(getAudioExtension("गाना.mp3\u200B")).toBeNull();
      expect(getAudioExtension("संगीत.०१")).toBeNull();
    });

    it("strips query strings and fragments before reading the extension", () => {
      expect(getAudioExtension("https://example.com/audio/song.mp3?alt=1")).toBe(".mp3");
      expect(getAudioExtension("song.flac#fragment")).toBe(".flac");
      expect(getAudioExtension("song.opus?x=1#frag")).toBe(".opus");
      expect(getAudioExtension("song.m4a#frag?not-a-query")).toBe(".m4a");
      expect(getAudioExtension("song?redirect=/fake.mp3")).toBeNull();
    });

    it("returns null for dotfiles that have no stem before the dot", () => {
      expect(getAudioExtension(".mp3")).toBeNull();
      expect(getAudioExtension("/music/.mp3")).toBeNull();
      expect(getAudioExtension("C:\\Music\\.flac")).toBeNull();
    });

    it("returns null for unsupported, missing, and malformed extensions", () => {
      expect(getAudioExtension("notes.txt")).toBeNull();
      expect(getAudioExtension("track.aac")).toBeNull();
      expect(getAudioExtension("track.wma")).toBeNull();
      expect(getAudioExtension("")).toBeNull();
      expect(getAudioExtension("   ")).toBeNull();
      expect(getAudioExtension("no-extension")).toBeNull();
      expect(getAudioExtension("track.")).toBeNull();
      expect(getAudioExtension("/music/dir.mp3/file")).toBeNull();
    });
  });

  describe("isSupportedAudioExtension", () => {
    it("accepts bare extensions with or without a leading dot and any case", () => {
      expect(isSupportedAudioExtension("mp3")).toBe(true);
      expect(isSupportedAudioExtension("MP3")).toBe(true);
      expect(isSupportedAudioExtension(".FLAC")).toBe(true);
      expect(isSupportedAudioExtension("opus")).toBe(true);
      expect(isSupportedAudioExtension(".m4a")).toBe(true);
      expect(isSupportedAudioExtension("wav")).toBe(true);
      expect(isSupportedAudioExtension("ogg")).toBe(true);
    });

    it("accepts full paths, including uppercase, Windows paths and query strings", () => {
      expect(isSupportedAudioExtension("/music/track.flac")).toBe(true);
      expect(isSupportedAudioExtension("/music/track.MP3")).toBe(true);
      expect(isSupportedAudioExtension("C:\\Music\\Track.OPUS")).toBe(true);
      expect(isSupportedAudioExtension("song.mp3?x=1")).toBe(true);
    });

    it("accepts Devanagari and Unicode paths with supported ASCII extensions", () => {
      expect(isSupportedAudioExtension("कुमार - चाँदनी रात.mp3")).toBe(true);
      expect(isSupportedAudioExtension("/संगीत/कुमार/कृष्णा.FLAC")).toBe(true);
      expect(isSupportedAudioExtension("C:\\संगीत\\गाना.Opus")).toBe(true);
      expect(isSupportedAudioExtension("🎧/माँ तुझे सलाम.ogg?x=1")).toBe(true);
    });

    it("rejects unsupported extensions, paths, and empty input", () => {
      expect(isSupportedAudioExtension("txt")).toBe(false);
      expect(isSupportedAudioExtension(".txt")).toBe(false);
      expect(isSupportedAudioExtension("aac")).toBe(false);
      expect(isSupportedAudioExtension("track.aac")).toBe(false);
      expect(isSupportedAudioExtension("track.wma")).toBe(false);
      expect(isSupportedAudioExtension("/music/notes.txt")).toBe(false);
      expect(isSupportedAudioExtension("")).toBe(false);
      expect(isSupportedAudioExtension("   ")).toBe(false);
      expect(isSupportedAudioExtension("mp3/evil")).toBe(false);
    });

    it("rejects Devanagari, fullwidth, homoglyph, and zero-width extensions", () => {
      expect(isSupportedAudioExtension("गाना.ओपी3")).toBe(false);
      expect(isSupportedAudioExtension("गाना.mp३")).toBe(false);
      expect(isSupportedAudioExtension("गाना.ｍｐ３")).toBe(false);
      expect(isSupportedAudioExtension("गाना.m\u04403")).toBe(false);
      expect(isSupportedAudioExtension("गाना.mp3\u200B")).toBe(false);
      expect(isSupportedAudioExtension("गाना.mp3/नकली")).toBe(false);
      expect(isSupportedAudioExtension("मौन")).toBe(false);
    });
  });

  describe("normalizeLocalPath", () => {
    it("normalizes backslashes to forward slashes", () => {
      expect(normalizeLocalPath("a\\b\\c.mp3")).toBe("a/b/c.mp3");
      expect(normalizeLocalPath("C:\\Music\\Songs\\a.mp3")).toBe("C:/Music/Songs/a.mp3");
    });

    it("collapses duplicate slashes", () => {
      expect(normalizeLocalPath("/music//songs///a.mp3")).toBe("/music/songs/a.mp3");
      expect(normalizeLocalPath("music//songs///a.mp3")).toBe("music/songs/a.mp3");
    });

    it("resolves . and .. segments", () => {
      expect(normalizeLocalPath("/music/./songs/../a.mp3")).toBe("/music/a.mp3");
      expect(normalizeLocalPath("music/./songs/../a.mp3")).toBe("music/a.mp3");
      expect(normalizeLocalPath("/../a.mp3")).toBe("/a.mp3");
      expect(normalizeLocalPath("../music/../a.mp3")).toBe("../a.mp3");
      expect(normalizeLocalPath("/music/..")).toBe("/");
    });

    it("preserves the root path", () => {
      expect(normalizeLocalPath("/")).toBe("/");
      expect(normalizeLocalPath("///")).toBe("/");
      expect(normalizeLocalPath("/music/../..")).toBe("/");
    });

    it("normalizes Windows drive paths and preserves drive roots", () => {
      expect(normalizeLocalPath("C:\\Music\\..\\Songs\\a.mp3")).toBe("C:/Songs/a.mp3");
      expect(normalizeLocalPath("C:\\")).toBe("C:/");
      expect(normalizeLocalPath("C:/")).toBe("C:/");
      expect(normalizeLocalPath("C:\\Music\\Songs\\")).toBe("C:/Music/Songs");
      expect(normalizeLocalPath("C:\\..\\a.mp3")).toBe("C:/a.mp3");
    });

    it("preserves Devanagari and Unicode segments while resolving dot segments", () => {
      const normalized = normalizeLocalPath("/संगीत/./कुमार/../चाँदनी रात.flac");
      expect(normalized).toBe("/संगीत/चाँदनी रात.flac");
      expect(normalizeLocalPath(normalized)).toBe(normalized);
      expect(normalizeLocalPath("C:\\संगीत\\..\\कुमार\\गाना.mp3")).toBe("C:/कुमार/गाना.mp3");
      expect(normalizeLocalPath("/संगीत/कुमार/")).toBe("/संगीत/कुमार");
    });

    it("strips trailing slashes on non-root paths", () => {
      expect(normalizeLocalPath("/music/songs/")).toBe("/music/songs");
      expect(normalizeLocalPath("music/songs/")).toBe("music/songs");
    });

    it("returns an empty string for empty or whitespace input", () => {
      expect(normalizeLocalPath("")).toBe("");
      expect(normalizeLocalPath("   ")).toBe("");
    });

    it("is idempotent", () => {
      const once = normalizeLocalPath("/music//./songs/../a.mp3");
      expect(normalizeLocalPath(once)).toBe(once);
      const win = normalizeLocalPath("C:\\Music\\..\\Songs\\a.mp3");
      expect(normalizeLocalPath(win)).toBe(win);
    });
  });

  describe("parseFilenameMetadata", () => {
    it("parses leading track numbers with hyphen delimiters", () => {
      expect(parseFilenameMetadata("01 - Artist - Title.mp3")).toEqual({
        title: "Title",
        artist: "Artist",
        trackNumber: 1,
      });
    });

    it("parses leading track numbers with dot delimiters", () => {
      expect(parseFilenameMetadata("02. Artist - Title.flac")).toEqual({
        title: "Title",
        artist: "Artist",
        trackNumber: 2,
      });
    });

    it("parses leading track numbers separated by whitespace only", () => {
      expect(parseFilenameMetadata("03 Artist - Title.m4a")).toEqual({
        title: "Title",
        artist: "Artist",
        trackNumber: 3,
      });
    });

    it("parses Devanagari artist and title filenames", () => {
      expect(parseFilenameMetadata("कुमार - चाँदनी रात.mp3")).toEqual({
        title: "चाँदनी रात",
        artist: "कुमार",
      });
      expect(parseFilenameMetadata("कुमार - चाँदनी रात")).toEqual({
        title: "चाँदनी रात",
        artist: "कुमार",
      });
      expect(parseFilenameMetadata("कृष्णा - माँ की धुन.flac")).toEqual({
        title: "माँ की धुन",
        artist: "कृष्णा",
      });
    });

    it("parses Devanagari titles with ASCII track numbers and delimiters", () => {
      expect(parseFilenameMetadata("01 - कुमार - चाँदनी रात.mp3")).toEqual({
        title: "चाँदनी रात",
        artist: "कुमार",
        trackNumber: 1,
      });
      expect(parseFilenameMetadata("02. कुमार - चाँदनी रात.flac")).toEqual({
        title: "चाँदनी रात",
        artist: "कुमार",
        trackNumber: 2,
      });
      expect(parseFilenameMetadata("03 कुमार - चाँदनी रात.m4a")).toEqual({
        title: "चाँदनी रात",
        artist: "कुमार",
        trackNumber: 3,
      });
      expect(parseFilenameMetadata("04 - चाँदनी रात.wav")).toEqual({
        title: "चाँदनी रात",
        artist: "Unknown Artist",
        trackNumber: 4,
      });
    });

    it("parses Artist - Title without a track number", () => {
      expect(parseFilenameMetadata("Artist - Title.opus")).toEqual({
        title: "Title",
        artist: "Artist",
      });
    });

    it("falls back to Unknown Artist for track-numbered titles without an artist", () => {
      expect(parseFilenameMetadata("04 - Only Title.wav")).toEqual({
        title: "Only Title",
        artist: "Unknown Artist",
        trackNumber: 4,
      });
      expect(parseFilenameMetadata("05. Only Title.ogg")).toEqual({
        title: "Only Title",
        artist: "Unknown Artist",
        trackNumber: 5,
      });
    });

    it("humanizes underscore-only filenames without whitespace", () => {
      expect(parseFilenameMetadata("Solo_Track_Name.mp3")).toEqual({
        title: "Solo Track Name",
        artist: "Unknown Artist",
      });
    });

    it("humanizes underscore-only Devanagari filenames", () => {
      expect(parseFilenameMetadata("चाँदनी_रात_की_धुन.mp3")).toEqual({
        title: "चाँदनी रात की धुन",
        artist: "Unknown Artist",
      });
    });

    it("falls back to Untitled for bare names and empty stems", () => {
      expect(parseFilenameMetadata("Untitled")).toEqual({
        title: "Untitled",
        artist: "Unknown Artist",
      });
      expect(parseFilenameMetadata(".mp3")).toEqual({
        title: "Untitled",
        artist: "Unknown Artist",
      });
      expect(parseFilenameMetadata("")).toEqual({
        title: "Untitled",
        artist: "Unknown Artist",
      });
    });

    it("uses only the basename for nested and Windows paths", () => {
      expect(parseFilenameMetadata("/music/Artist/01 - Artist - Title.mp3")).toEqual({
        title: "Title",
        artist: "Artist",
        trackNumber: 1,
      });
      expect(parseFilenameMetadata("C:\\Music\\Artist\\02. Artist - Title.flac")).toEqual({
        title: "Title",
        artist: "Artist",
        trackNumber: 2,
      });
      expect(parseFilenameMetadata("/music/Aria/Artist - Title.opus")).toEqual({
        title: "Title",
        artist: "Artist",
      });
    });

    it("uses only the Devanagari basename for nested and Windows paths", () => {
      expect(parseFilenameMetadata("/संगीत/कुमार/01 - कुमार - चाँदनी रात.mp3")).toEqual({
        title: "चाँदनी रात",
        artist: "कुमार",
        trackNumber: 1,
      });
      expect(parseFilenameMetadata("C:\\संगीत\\कुमार\\02. कुमार - चाँदनी रात.flac")).toEqual({
        title: "चाँदनी रात",
        artist: "कुमार",
        trackNumber: 2,
      });
      expect(parseFilenameMetadata("/संगीत.पुराना/कृष्णा - माँ.opus")).toEqual({
        title: "माँ",
        artist: "कृष्णा",
      });
    });

    it("handles mixed Latin, Devanagari, emoji, and embedded dots", () => {
      expect(parseFilenameMetadata("A.R. Rahman - माँ तुझे सलाम.mp3")).toEqual({
        title: "माँ तुझे सलाम",
        artist: "A.R. Rahman",
      });
      expect(parseFilenameMetadata("DJ कुमार - Remix गाना.opus")).toEqual({
        title: "Remix गाना",
        artist: "DJ कुमार",
      });
      expect(parseFilenameMetadata("🎧 DJ - सुपरहिट 🎶.flac")).toEqual({
        title: "सुपरहिट 🎶",
        artist: "🎧 DJ",
      });
      expect(parseFilenameMetadata("कुमार - मिस्टर.इंडिया.flac")).toEqual({
        title: "मिस्टर.इंडिया",
        artist: "कुमार",
      });
    });

    it("preserves Devanagari conjuncts, matras, and nukta sequences verbatim", () => {
      // U+0958 (precomposed QA) vs U+0915 + U+093C (KA + NUKTA); neither is normalized.
      const composedQa = "\u0958";
      const decomposedQa = "\u0915\u093C";
      expect(parseFilenameMetadata("कृष्णा - माँ की धुन.mp3")).toEqual({
        title: "माँ की धुन",
        artist: "कृष्णा",
      });
      expect(parseFilenameMetadata(`${composedQa}लम - नमस्ते.mp3`)).toEqual({
        title: "नमस्ते",
        artist: `${composedQa}लम`,
      });
      expect(parseFilenameMetadata(`${decomposedQa}लम - नमस्ते.mp3`)).toEqual({
        title: "नमस्ते",
        artist: `${decomposedQa}लम`,
      });
    });
  });

  describe("toPlaybackTrack", () => {
    it("maps id/title/artist and omits album when undefined", () => {
      const mapped = toPlaybackTrack(
        makeTrack({ id: "local:v1", title: "Song", artist: "Artist" }),
      );
      expect(mapped).toEqual({
        videoId: "local:v1",
        title: "Song",
        artist: "Artist",
      });
      expect("album" in mapped).toBe(false);
      expect(Object.keys(mapped).sort()).toEqual(["artist", "title", "videoId"]);
    });

    it("omits album when explicitly undefined", () => {
      const mapped = toPlaybackTrack({
        ...makeTrack({ id: "local:v2", title: "Song", artist: "Artist" }),
        album: undefined,
      });
      expect("album" in mapped).toBe(false);
      expect(mapped).toEqual({
        videoId: "local:v2",
        title: "Song",
        artist: "Artist",
      });
    });

    it("includes album when present and drops local-only fields", () => {
      const mapped = toPlaybackTrack(
        makeTrack({
          id: "local:v3",
          title: "Song",
          artist: "Artist",
          album: "Album",
          year: 2024,
          trackNumber: 3,
          path: "/music/song.flac",
          extension: ".flac",
        }),
      );
      expect(mapped).toEqual({
        videoId: "local:v3",
        title: "Song",
        artist: "Artist",
        album: "Album",
      });
      expect(Object.keys(mapped).sort()).toEqual(["album", "artist", "title", "videoId"]);
    });
  });

  describe("sortLocalTracks", () => {
    const tracks: LocalTrack[] = [
      makeTrack({ id: "8", artist: "Gamma", album: "Other", trackNumber: 1, title: "Gamma Track" }),
      makeTrack({ id: "3", artist: "ALPHA", album: "First", trackNumber: 10, title: "Ten" }),
      makeTrack({ id: "1", artist: "alpha", album: "First", trackNumber: 2, title: "Two" }),
      makeTrack({ id: "6", artist: "Alpha", album: "First", title: "No Number" }),
      makeTrack({ id: "5", artist: "Alpha", trackNumber: 1, title: "No Album" }),
      makeTrack({ id: "b", artist: "Alpha", album: "First", trackNumber: 1, title: "Same" }),
      makeTrack({ id: "2", artist: "Alpha", album: "First", trackNumber: 1, title: "One" }),
      makeTrack({ id: "a", artist: "Alpha", album: "First", trackNumber: 1, title: "Same" }),
      makeTrack({ id: "4", artist: "Alpha", album: "first", trackNumber: 1, title: "Another One" }),
      makeTrack({ id: "7", artist: "Alpha", album: "First", trackNumber: 1, title: "one" }),
    ];

    it("sorts by artist, album, trackNumber, title, then id", () => {
      const sorted = sortLocalTracks(tracks);
      expect(sorted.map((track) => track.id)).toEqual([
        "5",
        "4",
        "2",
        "7",
        "a",
        "b",
        "1",
        "3",
        "6",
        "8",
      ]);
    });

    it("does not mutate the input array and returns a fresh copy", () => {
      const before = tracks.map((track) => track.id);
      const sorted = sortLocalTracks(tracks);
      expect(sorted).not.toBe(tracks);
      expect(tracks.map((track) => track.id)).toEqual(before);
      sorted.length = 0;
      expect(tracks.map((track) => track.id)).toEqual(before);
    });

    it("is deterministic across repeated calls and handles empty input", () => {
      expect(sortLocalTracks(tracks).map((track) => track.id)).toEqual(
        sortLocalTracks(tracks).map((track) => track.id),
      );
      expect(sortLocalTracks([])).toEqual([]);
    });
  });

  describe("filterLocalTracks", () => {
    const tracks: LocalTrack[] = [
      makeTrack({
        id: "x1",
        title: "Midnight Rain",
        artist: "Aria",
        album: "Night Skies",
        path: "/music/aria/midnight_rain.mp3",
      }),
      makeTrack({
        id: "x2",
        title: "Sunrise",
        artist: "Boris",
        album: "Morning",
        path: "/music/boris/sunrise.flac",
        extension: ".flac",
      }),
      makeTrack({
        id: "x3",
        title: "Dawn",
        artist: "Aria",
        album: "Morning",
        path: "/music/aria/dawn.ogg",
        extension: ".ogg",
      }),
    ];
    const ids = (list: readonly LocalTrack[]) => list.map((track) => track.id);

    it("returns all tracks as a new copy for empty or whitespace queries", () => {
      const empty = filterLocalTracks(tracks, "");
      expect(ids(empty)).toEqual(["x1", "x2", "x3"]);
      expect(empty).not.toBe(tracks);
      expect(empty).toEqual(tracks);

      const whitespace = filterLocalTracks(tracks, "   \t  ");
      expect(ids(whitespace)).toEqual(["x1", "x2", "x3"]);
      expect(whitespace).not.toBe(tracks);
      expect(whitespace).not.toBe(empty);
    });

    it("matches title, artist, album, and path case-insensitively", () => {
      expect(ids(filterLocalTracks(tracks, "midnight"))).toEqual(["x1"]);
      expect(ids(filterLocalTracks(tracks, "ARIA"))).toEqual(["x1", "x3"]);
      expect(ids(filterLocalTracks(tracks, "Night Skies"))).toEqual(["x1"]);
      expect(ids(filterLocalTracks(tracks, "morning"))).toEqual(["x2", "x3"]);
      expect(ids(filterLocalTracks(tracks, "/music/aria"))).toEqual(["x1", "x3"]);
      expect(ids(filterLocalTracks(tracks, "/music/boris/sunrise.flac"))).toEqual(["x2"]);
    });

    it("trims the query and matches when terms are surrounded by whitespace", () => {
      expect(ids(filterLocalTracks(tracks, "  sunrise  "))).toEqual(["x2"]);
      expect(ids(filterLocalTracks(tracks, "  NIGHT skies "))).toEqual(["x1"]);
    });

    it("returns a new empty array when nothing matches", () => {
      const none = filterLocalTracks(tracks, "no-such-track-zzz");
      expect(none).toEqual([]);
      expect(none).not.toBe(tracks);
    });

    it("does not mutate the input array", () => {
      filterLocalTracks(tracks, "aria");
      expect(ids(tracks)).toEqual(["x1", "x2", "x3"]);
    });
  });

  describe("filterLocalTracks Unicode and Devanagari", () => {
    const composedQa = "\u0958";
    const decomposedQa = "\u0915\u093C";
    const unicodeTracks: LocalTrack[] = [
      makeTrack({
        id: "u1",
        title: "चाँदनी रात",
        artist: "कुमार",
        album: "रात के गीत",
        path: "/संगीत/कुमार/चाँदनी रात.flac",
        extension: ".flac",
      }),
      makeTrack({
        id: "u2",
        title: "माँ तुझे सलाम",
        artist: "A.R. Rahman",
        album: "माँ",
        path: "/संगीत/rahman/माँ तुझे सलाम.mp3",
      }),
      makeTrack({
        id: "u3",
        title: "कृष्णा की धुन",
        artist: "कुमार",
        album: "भक्ति",
        path: "C:\\संगीत\\कुमार\\कृष्णा की धुन.opus",
        extension: ".opus",
      }),
      makeTrack({
        id: "u4",
        title: "DJ कुमार - Remix गाना",
        artist: "DJ PREET",
        album: "रात के गीत",
        path: "/संगीत/DJ/remix.mp3",
      }),
      makeTrack({
        id: "u5",
        title: "नमस्ते",
        artist: `${composedQa}लम`,
        album: "गीत",
        path: "/संगीत/qa/composed.flac",
        extension: ".flac",
      }),
      makeTrack({
        id: "u6",
        title: "नमस्ते",
        artist: `${decomposedQa}लम`,
        album: "गीत",
        path: "/संगीत/qa/decomposed.flac",
        extension: ".flac",
      }),
    ];
    const ids = (list: readonly LocalTrack[]) => list.map((track) => track.id);

    it("matches Devanagari title, artist, album, and path fields", () => {
      expect(ids(filterLocalTracks(unicodeTracks, "चाँदनी"))).toEqual(["u1"]);
      expect(ids(filterLocalTracks(unicodeTracks, "चाँदनी रात"))).toEqual(["u1"]);
      expect(ids(filterLocalTracks(unicodeTracks, "कुमार"))).toEqual(["u1", "u3", "u4"]);
      expect(ids(filterLocalTracks(unicodeTracks, "रात के गीत"))).toEqual(["u1", "u4"]);
      expect(ids(filterLocalTracks(unicodeTracks, "/संगीत/कुमार"))).toEqual(["u1"]);
      expect(ids(filterLocalTracks(unicodeTracks, "C:\\संगीत\\कुमार"))).toEqual(["u3"]);
    });

    it("trims Devanagari queries and matches mixed-script case-insensitively", () => {
      expect(ids(filterLocalTracks(unicodeTracks, "  चाँदनी रात  "))).toEqual(["u1"]);
      expect(ids(filterLocalTracks(unicodeTracks, "  कृष्णा  "))).toEqual(["u3"]);
      expect(ids(filterLocalTracks(unicodeTracks, "dj"))).toEqual(["u4"]);
      expect(ids(filterLocalTracks(unicodeTracks, "dj preet"))).toEqual(["u4"]);
      expect(ids(filterLocalTracks(unicodeTracks, "remix"))).toEqual(["u4"]);
    });

    it("matches exact nukta sequences and returns empty for unmatched Unicode", () => {
      expect(ids(filterLocalTracks(unicodeTracks, `${composedQa}लम`))).toEqual(["u5"]);
      expect(ids(filterLocalTracks(unicodeTracks, `${decomposedQa}लम`))).toEqual(["u6"]);
      expect(ids(filterLocalTracks(unicodeTracks, "नहीं है"))).toEqual([]);
      expect(ids(filterLocalTracks(unicodeTracks, "🎶"))).toEqual([]);
    });
  });
});
