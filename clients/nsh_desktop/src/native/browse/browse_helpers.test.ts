import { describe, expect, test } from "bun:test";
import type { CollectionRef, Track } from "../../model/player_model";
import type { HomeSection, SearchResults } from "../../model/v1_contracts";
import {
  EXPLORE_CATEGORIES,
  EXPLORE_REGIONS,
  MOOD_CHIPS,
  SEARCH_FILTER_CHIPS,
  SEARCH_SORT_OPTIONS,
  browseBottomClearance,
  browseInset,
  cleanText,
  collectionCountLabel,
  collectionSubtitle,
  computeTotalDurationText,
  filterSearchSuggestions,
  filterSectionsByMood,
  filterTracksPure,
  formatLiveBadgeA11y,
  formatLiveBadgeLabel,
  formatTrackDuration,
  groupQuickPicksColumns,
  inferCollectionEyebrow,
  intersectSelectedIds,
  isCollectionRef,
  isLiveTrack,
  isOfflineError,
  isPodcastCollection,
  isTrack,
  normalizeExploreCategory,
  normalizeExploreRegion,
  pickTopResult,
  resolveLiveStreamStatus,
  resolveSearchSurfaceState,
  sanitizeSearchQueryList,
  selectBrowseViewState,
  shuffleTracksPure,
  sortTracksPure,
  trackKey,
} from "./browse_helpers";
import type { CollectionSortMode, TopResultCandidate } from "./browse_helpers";
import { computeBottomChromeMetrics } from "../shell/shell_helpers";

const kesariya: Track = {
  videoId: "abc123",
  title: "Kesariya",
  artist: "Arijit Singh",
  album: "Brahmastra",
  durationSec: 268,
  artworkUrl: "https://img.example/kesariya.jpg",
};

const ramSiyaRam: Track = {
  videoId: "def456",
  title: "Ram Siya Ram",
  artist: "Sachet Tandon",
  album: "Adipurush",
  durationSec: 230,
  artworkUrl: "https://img.example/ram.jpg",
};

const qawwali: Track = {
  videoId: "dev789",
  title: "क़िस्मत",
  artist: "नुसरत फ़तेह अली ख़ान",
  album: "क़व्वाली संग्रह",
  durationSec: 372,
  artworkUrl: "https://img.example/qawwali.jpg",
};

const allTracks: readonly Track[] = [kesariya, ramSiyaRam, qawwali];

const bhajanAlbum: CollectionRef = {
  browseId: "MPREb_album",
  kind: "album",
  title: "Brahmastra",
  subtitle: "Arijit Singh, Pritam",
  artworkUrl: "https://img.example/album.jpg",
};

const roadPlaylist: CollectionRef = {
  browseId: "VLPL_road",
  kind: "playlist",
  title: "Road trip",
};

const arijitArtist: CollectionRef = {
  browseId: "UC_arijit",
  kind: "artist",
  title: "Arijit Singh",
  subtitle: "  ",
};

describe("cleanText", () => {
  test("trims strings and maps non-strings to empty", () => {
    expect(cleanText("  Kesariya  ")).toBe("Kesariya");
    expect(cleanText("   ")).toBe("");
    expect(cleanText(undefined)).toBe("");
    expect(cleanText(null)).toBe("");
    expect(cleanText(42)).toBe("");
    expect(cleanText({})).toBe("");
  });
});

describe("isTrack", () => {
  test("accepts tracks with non-empty videoId and string title/artist", () => {
    expect(isTrack(kesariya)).toBe(true);
    expect(isTrack(ramSiyaRam)).toBe(true);
    expect(isTrack(qawwali)).toBe(true);
    expect(isTrack({ videoId: "v1", title: "", artist: "", extra: 1 })).toBe(true);
  });

  test("rejects collection refs and non-objects", () => {
    expect(isTrack(bhajanAlbum)).toBe(false);
    expect(isTrack(roadPlaylist)).toBe(false);
    expect(isTrack(null)).toBe(false);
    expect(isTrack(undefined)).toBe(false);
    expect(isTrack("abc123")).toBe(false);
    expect(isTrack(7)).toBe(false);
    expect(isTrack([])).toBe(false);
  });

  test("requires a non-blank string videoId plus string title and artist", () => {
    expect(isTrack({ title: "No ID", artist: "Someone" })).toBe(false);
    expect(isTrack({ videoId: "", title: "Empty", artist: "Someone" })).toBe(false);
    expect(isTrack({ videoId: "   ", title: "Blank", artist: "Someone" })).toBe(false);
    expect(isTrack({ videoId: 123, title: "Number", artist: "Someone" })).toBe(false);
    expect(isTrack({ videoId: "v1", title: "Only Title" })).toBe(false);
    expect(isTrack({ videoId: "v1", title: "No Artist", artist: 99 })).toBe(false);
    expect(isTrack({ videoId: "v1", title: null, artist: "A" })).toBe(false);
  });

  test("does not treat zero-width-only videoId as empty", () => {
    // U+200B is not ECMAScript whitespace, so trim() keeps it.
    expect(isTrack({ videoId: "\u200B", title: "Ghost", artist: "A" })).toBe(true);
  });
});

describe("isCollectionRef", () => {
  test("accepts album, playlist and artist refs", () => {
    expect(isCollectionRef(bhajanAlbum)).toBe(true);
    expect(isCollectionRef(roadPlaylist)).toBe(true);
    expect(isCollectionRef(arijitArtist)).toBe(true);
    expect(isCollectionRef({ browseId: "MPREb_x", kind: "album", title: "" })).toBe(true);
  });

  test("rejects unknown kinds, missing fields and non-objects", () => {
    expect(isCollectionRef({ browseId: "x", kind: "song", title: "Song" })).toBe(false);
    expect(isCollectionRef({ browseId: "x", kind: "album", title: "Album", kind2: "playlist" })).toBe(true);
    expect(isCollectionRef({ browseId: "x", kind: "song", title: "Album" })).toBe(false);
    expect(isCollectionRef({ browseId: "x", title: "No kind" })).toBe(false);
    expect(isCollectionRef({ kind: "album", title: "No browse" })).toBe(false);
    expect(isCollectionRef({ browseId: "", kind: "album", title: "Blank" })).toBe(false);
    expect(isCollectionRef({ browseId: "   ", kind: "album", title: "Blank" })).toBe(false);
    expect(isCollectionRef({ browseId: 12, kind: "album", title: "Number" })).toBe(false);
    expect(isCollectionRef({ browseId: "x", kind: "album" })).toBe(false);
    expect(isCollectionRef(kesariya)).toBe(false);
    expect(isCollectionRef(null)).toBe(false);
    expect(isCollectionRef(undefined)).toBe(false);
    expect(isCollectionRef("album")).toBe(false);
  });

  test("does not accept prototype keys as a kind", () => {
    expect(isCollectionRef({ browseId: "x", kind: "constructor", title: "Proto" })).toBe(false);
    expect(isCollectionRef({ browseId: "x", kind: "toString", title: "Proto" })).toBe(false);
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

  test("matches English title, artist and album case-insensitively", () => {
    expect(filterTracksPure(allTracks, "KESARIYA")).toEqual([kesariya]);
    expect(filterTracksPure(allTracks, "arijit singh")).toEqual([kesariya]);
    expect(filterTracksPure(allTracks, "Adipurush")).toEqual([ramSiyaRam]);
    expect(filterTracksPure(allTracks, "  kEsArIyA  ")).toEqual([kesariya]);
  });

  test("matches Devanagari title, artist and album without breaking marks", () => {
    expect(filterTracksPure(allTracks, "क़िस्मत")).toEqual([qawwali]);
    expect(filterTracksPure(allTracks, "नुसरत")).toEqual([qawwali]);
    expect(filterTracksPure(allTracks, "क़व्वाली")).toEqual([qawwali]);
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
    const partial = [{ videoId: "partial", title: "Only Title" } as Track];
    expect(filterTracksPure(partial, "only title")).toEqual(partial);
    expect(filterTracksPure(partial, "anything else")).toEqual([]);
    const junk = [null, undefined, 42, "text", { title: 5 }] as unknown as Track[];
    expect(filterTracksPure(junk, "x")).toEqual([]);
    expect(filterTracksPure(junk, "")).toEqual(junk);
  });
});

describe("trackKey", () => {
  test("prefers the trimmed videoId", () => {
    expect(trackKey(kesariya)).toBe("abc123");
    expect(trackKey({ ...kesariya, videoId: "  vid-1  " })).toBe("vid-1");
  });

  test("falls back to title and artist when videoId is blank", () => {
    const blank = { ...kesariya, videoId: "   " };
    expect(trackKey(blank)).toBe("Kesariya\u0000Arijit Singh");
    expect(trackKey({ ...ramSiyaRam, videoId: "" })).not.toBe(trackKey(blank));
    expect(trackKey({ title: "Only", artist: "Title", videoId: " " } as Track)).toBe("Only\u0000Title");
  });

  test("never throws on missing runtime fields", () => {
    expect(trackKey({} as Track)).toBe("\u0000");
    expect(trackKey(undefined as unknown as Track)).toBe("\u0000");
  });
});

describe("collectionSubtitle", () => {
  test("prefers a trimmed ref subtitle", () => {
    expect(collectionSubtitle(bhajanAlbum)).toBe("Arijit Singh, Pritam");
    expect(collectionSubtitle({ ...bhajanAlbum, subtitle: "  Pritam  " })).toBe("Pritam");
  });

  test("falls back to the kind label when the subtitle is missing or blank", () => {
    expect(collectionSubtitle(roadPlaylist)).toBe("Playlist");
    expect(collectionSubtitle(arijitArtist)).toBe("Artist");
    expect(collectionSubtitle({ ...bhajanAlbum, subtitle: undefined })).toBe("Album");
    expect(collectionSubtitle({ ...bhajanAlbum, subtitle: "   " })).toBe("Album");
  });

  test("returns empty for an unknown kind or missing ref", () => {
    expect(collectionSubtitle({ browseId: "x", kind: "song", title: "X" } as unknown as CollectionRef)).toBe("");
    expect(collectionSubtitle(undefined as unknown as CollectionRef)).toBe("");
  });
});

describe("formatTrackDuration", () => {
  test("formats valid second counts as m:ss", () => {
    expect(formatTrackDuration(kesariya)).toBe("4:28");
    expect(formatTrackDuration(ramSiyaRam)).toBe("3:50");
    expect(formatTrackDuration(qawwali)).toBe("6:12");
    expect(formatTrackDuration({ ...kesariya, durationSec: 59 })).toBe("0:59");
    expect(formatTrackDuration({ ...kesariya, durationSec: 0.9 })).toBe("");
    expect(formatTrackDuration({ ...kesariya, durationSec: 1 })).toBe("0:01");
    expect(formatTrackDuration({ ...kesariya, durationSec: 60 })).toBe("1:00");
    expect(formatTrackDuration({ ...kesariya, durationSec: 268.9 })).toBe("4:28");
  });

  test("formats hour-long tracks as h:mm:ss", () => {
    expect(formatTrackDuration({ ...kesariya, durationSec: 3600 })).toBe("1:00:00");
    expect(formatTrackDuration({ ...kesariya, durationSec: 3725 })).toBe("1:02:05");
    expect(formatTrackDuration({ ...kesariya, durationSec: 7384 })).toBe("2:03:04");
  });

  test("returns empty for missing, non-positive or non-finite durations", () => {
    expect(formatTrackDuration({ ...kesariya, durationSec: undefined })).toBe("");
    expect(formatTrackDuration({ ...kesariya, durationSec: 0 })).toBe("");
    expect(formatTrackDuration({ ...kesariya, durationSec: -5 })).toBe("");
    expect(formatTrackDuration({ ...kesariya, durationSec: Number.NaN })).toBe("");
    expect(formatTrackDuration({ ...kesariya, durationSec: Number.POSITIVE_INFINITY })).toBe("");
    expect(formatTrackDuration({ ...kesariya, durationSec: 0.4 })).toBe("");
    expect(formatTrackDuration({ ...kesariya, durationSec: "268" as unknown as number })).toBe("");
    expect(formatTrackDuration(undefined as unknown as Track)).toBe("");
  });
});

describe("isOfflineError", () => {
  test("recognizes offline and You're offline. spellings", () => {
    expect(isOfflineError("offline")).toBe(true);
    expect(isOfflineError("  Offline  ")).toBe(true);
    expect(isOfflineError("You're offline.")).toBe(true);
    expect(isOfflineError("you're offline")).toBe(true);
    expect(isOfflineError("You\u2019re offline.")).toBe(true);
  });

  test("rejects unrelated and empty errors", () => {
    expect(isOfflineError("network timeout")).toBe(false);
    expect(isOfflineError("Couldn't refresh.")).toBe(false);
    expect(isOfflineError("")).toBe(false);
    expect(isOfflineError("   ")).toBe(false);
    expect(isOfflineError(null)).toBe(false);
    expect(isOfflineError(undefined)).toBe(false);
  });
});

describe("browseInset", () => {
  test("maps layout modes to horizontal insets", () => {
    expect(browseInset("expanded")).toBe(32);
    expect(browseInset("rail")).toBe(24);
    expect(browseInset("compact")).toBe(16);
    expect(browseInset("unknown")).toBe(16);
    expect(browseInset(null)).toBe(16);
    expect(browseInset(undefined)).toBe(16);
  });
});

describe("browseBottomClearance", () => {
  test("tracks shell bottom chrome metrics for expanded and rail", () => {
    const expanded = computeBottomChromeMetrics({ mode: "expanded", hasActiveTrack: true }).scrollClearance;
    const rail = computeBottomChromeMetrics({ mode: "rail", hasActiveTrack: true }).scrollClearance;
    expect(browseBottomClearance("expanded")).toBe(expanded);
    expect(browseBottomClearance("expanded")).toBeGreaterThanOrEqual(188);
    expect(browseBottomClearance("rail")).toBe(rail);
    expect(browseBottomClearance("rail")).toBeGreaterThanOrEqual(188);
  });

  test("keeps at least 200px clearance on compact and fallback modes", () => {
    const compact = computeBottomChromeMetrics({ mode: "compact", hasActiveTrack: true }).scrollClearance;
    expect(browseBottomClearance("compact")).toBeGreaterThanOrEqual(compact);
    expect(browseBottomClearance("compact")).toBe(200);
    expect(browseBottomClearance("unknown")).toBe(200);
    expect(browseBottomClearance(null)).toBe(200);
    expect(browseBottomClearance(undefined)).toBe(200);
  });
});

describe("selectBrowseViewState", () => {
  test("error wins over empty and ready", () => {
    expect(selectBrowseViewState({ loading: false, error: "Offline", count: 0 })).toBe("error");
    expect(selectBrowseViewState({ loading: false, error: "Offline", count: 5 })).toBe("error");
    expect(selectBrowseViewState({ loading: true, error: "Offline", count: 0 })).toBe("error");
  });

  test("whitespace-only error is treated as no error", () => {
    expect(selectBrowseViewState({ loading: false, error: "   ", count: 0 })).toBe("empty");
    expect(selectBrowseViewState({ loading: false, error: null, count: 2 })).toBe("ready");
  });

  test("loading wins when count is zero", () => {
    expect(selectBrowseViewState({ loading: true, error: null, count: 0 })).toBe("loading");
    expect(selectBrowseViewState({ loading: true, count: 0 })).toBe("loading");
  });

  test("loading with existing items stays ready while refreshing", () => {
    expect(selectBrowseViewState({ loading: true, error: null, count: 3 })).toBe("ready");
  });

  test("empty only when not loading, no error, and count is zero", () => {
    expect(selectBrowseViewState({ loading: false, error: null, count: 0 })).toBe("empty");
    expect(selectBrowseViewState({ loading: false, error: null, count: -2 })).toBe("empty");
  });

  test("ready when items exist and there is no error", () => {
    expect(selectBrowseViewState({ loading: false, error: null, count: 1 })).toBe("ready");
    expect(selectBrowseViewState({ loading: false, count: 12 })).toBe("ready");
  });

  test("count edge values", () => {
    expect(selectBrowseViewState({ loading: false, count: 0.5 })).toBe("ready");
    expect(selectBrowseViewState({ loading: false, count: Number.NaN })).toBe("empty");
    expect(selectBrowseViewState({ loading: true, count: Number.POSITIVE_INFINITY })).toBe("loading");
    expect(selectBrowseViewState({ loading: true, count: -1 })).toBe("loading");
    expect(selectBrowseViewState({ loading: false, error: "\u200B", count: 3 })).toBe("error");
    expect(selectBrowseViewState({ loading: true, error: "Boom", count: 3 })).toBe("error");
  });
});


// ---- New browse helper fixtures ----

const loveSong: Track = {
  videoId: "love1",
  title: "Dil Ki Baat",
  artist: "Arijit Singh",
  album: "Love Stories",
  durationSec: 200,
};

const lofiSong: Track = {
  videoId: "lofi1",
  title: "Lo-Fi Chill",
  artist: "Study Beats",
  album: "Focus",
  durationSec: 150,
};

const workoutSong: Track = {
  videoId: "gym1",
  title: "Power Run",
  artist: "Gym Hero",
  album: "Workout Mix",
  durationSec: 180,
};

const cricketTrack: Track = {
  videoId: "cricket1",
  title: "Cricket Highlights",
  artist: "Sports",
  album: "Highlights",
  durationSec: 90,
};

const sunshineSong: Track = {
  videoId: "sun1",
  title: "Sunshine Happy",
  artist: "Feel Good Band",
  album: "Good Vibes",
  durationSec: 190,
};

const partyTrack: Track = {
  videoId: "party1",
  title: "Bollywood Dance Remix",
  artist: "DJ Club",
  album: "Party Anthems",
  durationSec: 205,
};

const sadTrack: Track = {
  videoId: "sad1",
  title: "Alone Melancholy",
  artist: "Sad Singer",
  album: "Blue Mood",
  durationSec: 220,
};

const roadTrack: Track = {
  videoId: "road1",
  title: "Long Drive Home",
  artist: "Road Trippers",
  album: "Highway Travel",
  durationSec: 215,
};

const lullabyTrack: Track = {
  videoId: "rain1",
  title: "Soft Rain",
  artist: "Sleep Sounds",
  album: "Lullaby",
  durationSec: 240,
};

const podcastRef: CollectionRef = {
  browseId: "MPSP123",
  kind: "playlist",
  title: "Weekly Stories",
  subtitle: "12 episodes",
};

const newsRef: CollectionRef = {
  browseId: "VLPLnews",
  kind: "playlist",
  title: "Morning News",
  subtitle: "Daily briefing",
};

const moodSections: readonly HomeSection[] = [
  { id: "podcasts", title: "Podcasts for you", kind: "albums", items: [podcastRef, cricketTrack] },
  {
    id: "mixed",
    title: "Mixed picks",
    kind: "tracks",
    items: [loveSong, lofiSong, workoutSong, cricketTrack, sunshineSong, partyTrack, sadTrack, roadTrack],
  },
  {
    id: "collections",
    title: "Made for you",
    kind: "albums",
    items: [newsRef, podcastRef, bhajanAlbum, arijitArtist],
  },
  { id: "sleep", title: "Sleep better", kind: "tracks", items: [lullabyTrack, loveSong] },
  { id: "empty", title: "Nothing here", kind: "tracks", items: [] },
];

function tracksWithDurations(...durations: Array<number | undefined>): Track[] {
  return durations.map((durationSec, index) => ({
    videoId: `dur-${index}`,
    title: `Track ${index}`,
    artist: "Artist",
    durationSec,
  }));
}

describe("MOOD_CHIPS", () => {
  test("lists the moods in display order", () => {
    expect(MOOD_CHIPS).toEqual([
      "Podcasts",
      "Romance",
      "Relax",
      "Feel good",
      "Energize",
      "Party",
      "Commute",
      "Workout",
      "Sad",
      "Focus",
      "Sleep",
    ]);
    expect(MOOD_CHIPS).toHaveLength(11);
    expect(MOOD_CHIPS[0]).toBe("Podcasts");
  });
});

describe("isPodcastCollection", () => {
  test("detects MPSP and MPSPP browse IDs, case-insensitively", () => {
    expect(isPodcastCollection({ ref: { browseId: "MPSP123", kind: "playlist", title: "Show" } })).toBe(true);
    expect(isPodcastCollection({ ref: { browseId: "MPSPP123", kind: "playlist", title: "Show" } })).toBe(true);
    expect(isPodcastCollection({ ref: { browseId: "  mpsp123 ", kind: "playlist", title: "Show" } })).toBe(true);
    expect(isPodcastCollection({ ref: { browseId: "VLPL123", kind: "playlist", title: "Show" } })).toBe(false);
    expect(isPodcastCollection({ ref: { browseId: "UC_MPSP", kind: "artist", title: "Show" } })).toBe(false);
    expect(isPodcastCollection({ ref: { browseId: "MPREb_album", kind: "album", title: "Album" } })).toBe(false);
  });

  test("detects podcast and episode clues in the ref subtitle", () => {
    const ref = { browseId: "VLPL1", kind: "playlist" as const, title: "Show" };
    expect(isPodcastCollection({ ref: { ...ref, subtitle: "Podcast" } })).toBe(true);
    expect(isPodcastCollection({ ref: { ...ref, subtitle: "Podcasts" } })).toBe(true);
    expect(isPodcastCollection({ ref: { ...ref, subtitle: "Video podcast" } })).toBe(true);
    expect(isPodcastCollection({ ref: { ...ref, subtitle: "12 episodes" } })).toBe(true);
    expect(isPodcastCollection({ ref: { ...ref, subtitle: "12 episodes · updated daily" } })).toBe(true);
    expect(isPodcastCollection({ ref: { ...ref, subtitle: "Episode 4" } })).toBe(true);
    expect(isPodcastCollection({ ref: { ...ref, subtitle: "Playlist" } })).toBe(false);
    expect(isPodcastCollection({ ref: { ...ref, subtitle: "Top songs" } })).toBe(false);
  });

  test("detects podcast clues in the description", () => {
    expect(isPodcastCollection({ description: "A weekly podcast about cricket." })).toBe(true);
    expect(isPodcastCollection({ description: "PODCAST" })).toBe(true);
    expect(isPodcastCollection({ description: "12 episodes from the archive" })).toBe(false);
    expect(isPodcastCollection({ description: "Album notes and lyrics" })).toBe(false);
  });

  test("is safe on null, undefined, and partial details", () => {
    expect(isPodcastCollection(null)).toBe(false);
    expect(isPodcastCollection(undefined)).toBe(false);
    expect(isPodcastCollection({})).toBe(false);
    expect(isPodcastCollection({ ref: undefined, description: undefined, tracks: undefined })).toBe(false);
    expect(isPodcastCollection({ tracks: [kesariya] })).toBe(false);
    expect(
      isPodcastCollection({ ref: { browseId: "VLPL1", kind: "playlist", title: "Mix" }, tracks: [kesariya] }),
    ).toBe(false);
    expect(isPodcastCollection("junk" as unknown as { ref?: CollectionRef })).toBe(false);
  });
});

describe("inferCollectionEyebrow", () => {
  test("maps collection kinds to eyebrows", () => {
    expect(inferCollectionEyebrow({ ref: bhajanAlbum })).toBe("ALBUM");
    expect(inferCollectionEyebrow({ ref: arijitArtist })).toBe("ARTIST");
    expect(inferCollectionEyebrow({ ref: roadPlaylist })).toBe("PLAYLIST");
    expect(inferCollectionEyebrow({ ref: bhajanAlbum, tracks: allTracks })).toBe("ALBUM");
  });

  test("podcast detection wins over the ref kind", () => {
    expect(inferCollectionEyebrow({ ref: { browseId: "MPSP1", kind: "playlist", title: "Podcast" } })).toBe("PODCAST");
    expect(
      inferCollectionEyebrow({ ref: { browseId: "VL1", kind: "playlist", title: "Show", subtitle: "Podcast" } }),
    ).toBe("PODCAST");
    expect(inferCollectionEyebrow({ description: "Our podcast" })).toBe("PODCAST");
    expect(
      inferCollectionEyebrow({ ref: bhajanAlbum, description: "A podcast album companion" }),
    ).toBe("PODCAST");
  });

  test("defaults to PLAYLIST for missing or unknown details", () => {
    expect(inferCollectionEyebrow(null)).toBe("PLAYLIST");
    expect(inferCollectionEyebrow(undefined)).toBe("PLAYLIST");
    expect(inferCollectionEyebrow({})).toBe("PLAYLIST");
    expect(
      inferCollectionEyebrow({ ref: { browseId: "VL1", kind: "song", title: "Odd" } as unknown as CollectionRef }),
    ).toBe("PLAYLIST");
  });
});

describe("computeTotalDurationText", () => {
  test("returns empty when there is no usable duration", () => {
    expect(computeTotalDurationText([])).toBe("");
    expect(computeTotalDurationText([{ ...kesariya, durationSec: 0 }])).toBe("");
    expect(computeTotalDurationText([{ ...kesariya, durationSec: -10 }])).toBe("");
    expect(computeTotalDurationText([{ ...kesariya, durationSec: Number.NaN }])).toBe("");
    expect(computeTotalDurationText([{ ...kesariya, durationSec: Number.POSITIVE_INFINITY }])).toBe("");
    expect(computeTotalDurationText([{ ...kesariya, durationSec: undefined }])).toBe("");
    expect(computeTotalDurationText([{ ...kesariya, durationSec: "60" as unknown as number }])).toBe("");
    expect(computeTotalDurationText(undefined as unknown as Track[])).toBe("");
    expect(computeTotalDurationText({} as unknown as Track[])).toBe("");
  });

  test("formats sub-minute totals", () => {
    expect(computeTotalDurationText(tracksWithDurations(1))).toBe("< 1 min");
    expect(computeTotalDurationText(tracksWithDurations(0.5))).toBe("< 1 min");
    expect(computeTotalDurationText(tracksWithDurations(59))).toBe("< 1 min");
    expect(computeTotalDurationText(tracksWithDurations(30, 28))).toBe("< 1 min");
  });

  test("formats minute totals", () => {
    expect(computeTotalDurationText(tracksWithDurations(60))).toBe("1 min");
    expect(computeTotalDurationText(tracksWithDurations(90))).toBe("1 min");
    expect(computeTotalDurationText(tracksWithDurations(268))).toBe("4 min");
    expect(computeTotalDurationText(tracksWithDurations(1800, 1799))).toBe("59 min");
    expect(computeTotalDurationText(allTracks)).toBe("14 min");
  });

  test("formats hour totals and omits a zero minute part", () => {
    expect(computeTotalDurationText(tracksWithDurations(3600))).toBe("1 hr");
    expect(computeTotalDurationText(tracksWithDurations(3600 * 2))).toBe("2 hr");
    expect(computeTotalDurationText(tracksWithDurations(3600, 720))).toBe("1 hr, 12 min");
    expect(computeTotalDurationText(tracksWithDurations(3600, 59))).toBe("1 hr");
    expect(computeTotalDurationText(tracksWithDurations(7384))).toBe("2 hr, 3 min");
    expect(computeTotalDurationText(tracksWithDurations(3599))).toBe("59 min");
  });

  test("formats day totals with singular and plural day labels", () => {
    expect(computeTotalDurationText(tracksWithDurations(86400))).toBe("1 day");
    expect(computeTotalDurationText(tracksWithDurations(86400 + 3600))).toBe("1 day, 1 hr");
    expect(computeTotalDurationText(tracksWithDurations(86400 * 2))).toBe("2 days");
    expect(computeTotalDurationText(tracksWithDurations(86400 * 2 + 3600 * 3))).toBe("2 days, 3 hr");
    expect(computeTotalDurationText(tracksWithDurations(86399))).toBe("23 hr, 59 min");
  });

  test("sums only finite positive durations and ignores junk entries", () => {
    expect(
      computeTotalDurationText(
        tracksWithDurations(120, undefined, -30, 0, Number.NaN, Number.POSITIVE_INFINITY, 60),
      ),
    ).toBe("3 min");
    expect(computeTotalDurationText([null, undefined, 42, "junk"] as unknown as Track[])).toBe("");
  });
});

describe("collectionCountLabel", () => {
  test("uses song labels for regular collections", () => {
    expect(collectionCountLabel({ ref: roadPlaylist, tracks: [kesariya] })).toBe("1 song");
    expect(collectionCountLabel({ ref: bhajanAlbum, tracks: allTracks })).toBe("3 songs");
    expect(collectionCountLabel({ ref: arijitArtist, tracks: [kesariya, ramSiyaRam] })).toBe("2 songs");
    expect(collectionCountLabel({ tracks: [] })).toBe("");
  });

  test("uses episode labels for podcast collections", () => {
    const podcast: CollectionRef = { browseId: "MPSPP1", kind: "playlist", title: "Podcast" };
    expect(collectionCountLabel({ ref: podcast, tracks: [kesariya] })).toBe("1 episode");
    expect(collectionCountLabel({ ref: podcast, tracks: allTracks })).toBe("3 episodes");
    expect(collectionCountLabel({ description: "A podcast", tracks: allTracks })).toBe("3 episodes");
    expect(
      collectionCountLabel({
        ref: { browseId: "VL1", kind: "playlist", title: "X", subtitle: "12 episodes" },
        tracks: [],
      }),
    ).toBe("");
  });

  test("is safe on missing details and missing tracks", () => {
    expect(collectionCountLabel(null)).toBe("");
    expect(collectionCountLabel(undefined)).toBe("");
    expect(collectionCountLabel({})).toBe("");
    expect(collectionCountLabel({ ref: bhajanAlbum })).toBe("");
    expect(collectionCountLabel({ ref: bhajanAlbum, tracks: undefined })).toBe("");
  });
});

describe("sortTracksPure", () => {
  test("always returns a shallow copy and default preserves input order", () => {
    const result = sortTracksPure(allTracks, "default");
    expect(result).toEqual(allTracks);
    expect(result).not.toBe(allTracks);
    expect(result[0]).toBe(kesariya);
    expect(result[2]).toBe(qawwali);

    const unknownMode = sortTracksPure(allTracks, "bogus" as CollectionSortMode);
    expect(unknownMode).toEqual(allTracks);
    expect(unknownMode).not.toBe(allTracks);
  });

  test("sorts titles case-insensitively", () => {
    const tracks: Track[] = [
      { videoId: "s1", title: "Zara Sa", artist: "KK" },
      { videoId: "s2", title: "apple pie", artist: "Beta" },
      { videoId: "s3", title: "Banana", artist: "alpha" },
      { videoId: "s4", title: "bravo", artist: "Gamma" },
    ];
    const sorted = sortTracksPure(tracks, "title");
    expect(sorted.map((t) => t.videoId)).toEqual(["s2", "s3", "s4", "s1"]);
    expect(tracks.map((t) => t.videoId)).toEqual(["s1", "s2", "s3", "s4"]);
  });

  test("sorts artists case-insensitively", () => {
    const sorted = sortTracksPure(
      [
        { videoId: "a1", title: "One", artist: "Zayn" },
        { videoId: "a2", title: "Two", artist: "ariana grande" },
        { videoId: "a3", title: "Three", artist: "Bruno Mars" },
      ],
      "artist",
    );
    expect(sorted.map((t) => t.videoId)).toEqual(["a2", "a3", "a1"]);
  });

  test("sorts Devanagari titles safely with NFC-normalized collation", () => {
    const tracks: Track[] = [
      { videoId: "d1", title: "सावन", artist: "क" },
      { videoId: "d2", title: "आरंभ", artist: "ख" },
      { videoId: "d3", title: qawwali.title, artist: "ग" },
      { videoId: "d4", title: "किस्मत", artist: "घ" },
    ];
    const sorted = sortTracksPure(tracks, "title");
    expect(sorted).toHaveLength(4);
    expect(new Set(sorted.map((t) => t.videoId))).toEqual(new Set(["d1", "d2", "d3", "d4"]));
    for (let i = 1; i < sorted.length; i += 1) {
      const prev = sorted[i - 1].title.normalize("NFC").toLowerCase();
      const next = sorted[i].title.normalize("NFC").toLowerCase();
      expect(prev.localeCompare(next)).toBeLessThanOrEqual(0);
    }
    expect(tracks.map((t) => t.videoId)).toEqual(["d1", "d2", "d3", "d4"]);
  });

  test("treats precomposed and decomposed Devanagari titles as equal sort keys", () => {
    const precomposed: Track = {
      videoId: "pre",
      title: String.fromCodePoint(0x0958, 0x093f, 0x0938, 0x094d, 0x092e, 0x0924),
      artist: "A",
    };
    const decomposed: Track = {
      videoId: "dec",
      title: String.fromCodePoint(0x0915, 0x093c, 0x093f, 0x0938, 0x094d, 0x092e, 0x0924),
      artist: "A",
    };
    expect(precomposed.title).not.toBe(decomposed.title);
    expect(sortTracksPure([precomposed, decomposed], "title").map((t) => t.videoId)).toEqual(["pre", "dec"]);
    expect(sortTracksPure([decomposed, precomposed], "title").map((t) => t.videoId)).toEqual(["dec", "pre"]);
  });

  test("sorts Devanagari artist names after Latin names without breaking collation", () => {
    const sorted = sortTracksPure([kesariya, ramSiyaRam, qawwali], "artist");
    expect(sorted.map((t) => t.videoId)).toEqual(["abc123", "def456", "dev789"]);
    for (let i = 1; i < sorted.length; i += 1) {
      const prev = sorted[i - 1].artist.normalize("NFC").toLowerCase();
      const next = sorted[i].artist.normalize("NFC").toLowerCase();
      expect(prev.localeCompare(next)).toBeLessThanOrEqual(0);
    }
  });

  test("sorts durations longest-first with missing or invalid durations last", () => {
    const tracks: Track[] = [
      { videoId: "d-missing", title: "Missing", artist: "A" },
      { videoId: "d-short", title: "Short", artist: "A", durationSec: 95 },
      { videoId: "d-zero", title: "Zero", artist: "A", durationSec: 0 },
      { videoId: "d-long", title: "Long", artist: "A", durationSec: 420 },
      { videoId: "d-mid", title: "Mid", artist: "A", durationSec: 180 },
      { videoId: "d-nan", title: "NaN", artist: "A", durationSec: Number.NaN },
      { videoId: "d-inf", title: "Inf", artist: "A", durationSec: Number.POSITIVE_INFINITY },
      { videoId: "d-neg", title: "Negative", artist: "A", durationSec: -5 },
    ];
    const sorted = sortTracksPure(tracks, "duration");
    expect(sorted.map((t) => t.videoId)).toEqual([
      "d-long",
      "d-mid",
      "d-short",
      "d-missing",
      "d-zero",
      "d-nan",
      "d-inf",
      "d-neg",
    ]);
    expect(tracks.map((t) => t.videoId)).toEqual([
      "d-missing",
      "d-short",
      "d-zero",
      "d-long",
      "d-mid",
      "d-nan",
      "d-inf",
      "d-neg",
    ]);
  });

  test("works for every mode without mutating the input", () => {
    const modes: CollectionSortMode[] = ["default", "title", "artist", "duration"];
    for (const mode of modes) {
      const input = [kesariya, ramSiyaRam, qawwali];
      const result = sortTracksPure(input, mode);
      expect(result).not.toBe(input);
      expect(input).toEqual([kesariya, ramSiyaRam, qawwali]);
    }
  });

  test("tolerates malformed rows and invalid arrays", () => {
    const junk = [null, kesariya, undefined] as unknown as Track[];
    const byTitle = sortTracksPure(junk, "title");
    expect(byTitle).toHaveLength(3);
    expect(byTitle).toContain(kesariya);
    const byDuration = sortTracksPure(junk, "duration");
    expect(byDuration[0]).toBe(kesariya);
    expect(sortTracksPure(undefined as unknown as Track[], "title")).toEqual([]);
    expect(sortTracksPure({} as unknown as Track[], "duration")).toEqual([]);
  });
});

describe("shuffleTracksPure", () => {
  const shuffleInput: Track[] = [kesariya, ramSiyaRam, qawwali, loveSong, lofiSong, workoutSong];

  test("returns a shuffled shallow copy without mutating the input", () => {
    const input = shuffleInput.slice();
    const snapshot = input.slice();
    const shuffled = shuffleTracksPure(input);
    expect(shuffled).not.toBe(input);
    expect(input).toEqual(snapshot);
    expect(shuffled).toHaveLength(input.length);
    expect(new Set(shuffled.map((t) => t.videoId))).toEqual(new Set(input.map((t) => t.videoId)));
  });

  test("is deterministic for a finite seed", () => {
    const first = shuffleTracksPure(shuffleInput, 7);
    const second = shuffleTracksPure(shuffleInput, 7);
    expect(first).not.toBe(second);
    expect(first.map((t) => t.videoId)).toEqual(["lofi1", "def456", "dev789", "love1", "gym1", "abc123"]);
    expect(second.map((t) => t.videoId)).toEqual(["lofi1", "def456", "dev789", "love1", "gym1", "abc123"]);
    expect(shuffleInput.map((t) => t.videoId)).toEqual(["abc123", "def456", "dev789", "love1", "lofi1", "gym1"]);
  });

  test("produces different permutations for different seeds", () => {
    const orders = new Set(
      [1, 2, 3, 4, 5].map((seed) => shuffleTracksPure(shuffleInput, seed).map((t) => t.videoId).join(",")),
    );
    expect(orders.size).toBeGreaterThan(1);
    for (const seed of [1, 2, 3, 4, 5]) {
      const order = shuffleTracksPure(shuffleInput, seed).map((t) => t.videoId);
      expect([...order].sort()).toEqual(["abc123", "def456", "dev789", "gym1", "lofi1", "love1"]);
    }
  });

  test("handles negative and fractional finite seeds deterministically", () => {
    for (const seed of [-42, 1.5, 2 ** 40]) {
      const first = shuffleTracksPure(shuffleInput, seed).map((t) => t.videoId);
      const second = shuffleTracksPure(shuffleInput, seed).map((t) => t.videoId);
      expect(first).toEqual(second);
      expect([...first].sort()).toEqual(["abc123", "def456", "dev789", "gym1", "lofi1", "love1"]);
    }
  });

  test("tolerates empty, single and invalid inputs", () => {
    expect(shuffleTracksPure([])).toEqual([]);
    const one = [kesariya];
    const oneShuffled = shuffleTracksPure(one, 3);
    expect(oneShuffled).toEqual(one);
    expect(oneShuffled).not.toBe(one);
    expect(shuffleTracksPure(undefined as unknown as Track[])).toEqual([]);
    expect(shuffleTracksPure({} as unknown as Track[], 5)).toEqual([]);
    const nanSeed = shuffleTracksPure(shuffleInput, Number.NaN);
    expect(new Set(nanSeed.map((t) => t.videoId))).toEqual(new Set(shuffleInput.map((t) => t.videoId)));
    const infSeed = shuffleTracksPure(shuffleInput, Number.POSITIVE_INFINITY);
    expect(new Set(infSeed.map((t) => t.videoId))).toEqual(new Set(shuffleInput.map((t) => t.videoId)));
  });
});

describe("filterSectionsByMood", () => {
  test("returns every section when the mood is empty or blank", () => {
    for (const mood of [null, undefined, "", "   ", "\t\n"]) {
      const result = filterSectionsByMood(moodSections, mood);
      expect(result).toEqual(moodSections);
      expect(result).not.toBe(moodSections);
    }
  });

  test("selects the expected sections for every chip", () => {
    const cases: Array<{ mood: string; ids: string[] }> = [
      { mood: "Podcasts", ids: ["podcasts", "collections"] },
      { mood: "Romance", ids: ["mixed", "sleep"] },
      { mood: "Relax", ids: ["mixed", "sleep"] },
      { mood: "Feel good", ids: ["mixed"] },
      { mood: "Energize", ids: ["mixed"] },
      { mood: "Party", ids: ["mixed"] },
      { mood: "Commute", ids: ["mixed"] },
      { mood: "Workout", ids: ["mixed"] },
      { mood: "Sad", ids: ["mixed"] },
      { mood: "Focus", ids: ["mixed"] },
      { mood: "Sleep", ids: ["sleep"] },
    ];
    for (const { mood, ids } of cases) {
      expect(filterSectionsByMood(moodSections, mood).map((s) => s.id)).toEqual(ids);
    }
  });

  test("keeps the whole section when its own title matches the mood", () => {
    const podcasts = filterSectionsByMood(moodSections, "Podcasts");
    expect(podcasts[0].id).toBe("podcasts");
    expect(podcasts[0].items).toEqual([podcastRef, cricketTrack]);
    const sleep = filterSectionsByMood(moodSections, "Sleep");
    expect(sleep[0].id).toBe("sleep");
    expect(sleep[0].items).toEqual([lullabyTrack, loveSong]);
  });

  test("keeps only matching items from partially matching sections", () => {
    expect(filterSectionsByMood(moodSections, "Podcasts")[1].items).toEqual([newsRef, podcastRef]);
    expect(filterSectionsByMood(moodSections, "Romance")[0].items).toEqual([loveSong]);
    expect(filterSectionsByMood(moodSections, "Relax")[0].items).toEqual([lofiSong]);
    expect(filterSectionsByMood(moodSections, "Feel good")[0].items).toEqual([sunshineSong]);
    expect(filterSectionsByMood(moodSections, "Energize")[0].items).toEqual([workoutSong, partyTrack]);
    expect(filterSectionsByMood(moodSections, "Party")[0].items).toEqual([partyTrack]);
    expect(filterSectionsByMood(moodSections, "Commute")[0].items).toEqual([roadTrack]);
    expect(filterSectionsByMood(moodSections, "Workout")[0].items).toEqual([workoutSong]);
    expect(filterSectionsByMood(moodSections, "Sad")[0].items).toEqual([sadTrack]);
    expect(filterSectionsByMood(moodSections, "Focus")[0].items).toEqual([lofiSong]);
  });

  test("drops sections when nothing in them matches", () => {
    const result = filterSectionsByMood(moodSections, "Sad");
    expect(result.map((s) => s.id)).toEqual(["mixed"]);
    expect(result).toHaveLength(1);
    expect(filterSectionsByMood(moodSections, "Podcasts")).toHaveLength(2);
    expect(filterSectionsByMood(moodSections, "no-such-mood")).toEqual([]);
  });

  test("matches moods case-insensitively after trimming", () => {
    expect(filterSectionsByMood(moodSections, "  SLEEP  ").map((s) => s.id)).toEqual(["sleep"]);
    expect(filterSectionsByMood(moodSections, "Feel Good").map((s) => s.id)).toEqual(["mixed"]);
    expect(filterSectionsByMood(moodSections, "PODCASTS").map((s) => s.id)).toEqual(["podcasts", "collections"]);
  });

  test("matches Devanagari moods with NFC normalization", () => {
    const decomposed = String.fromCodePoint(0x0915, 0x093c, 0x093f, 0x0938, 0x094d, 0x092e, 0x0924);
    const precomposed = qawwali.title;
    expect(precomposed).not.toBe(decomposed);
    const sections: HomeSection[] = [
      { id: "regional", title: "Regional", kind: "tracks", items: [qawwali, kesariya] },
      { id: "english", title: "English", kind: "tracks", items: [ramSiyaRam] },
    ];
    const matched = filterSectionsByMood(sections, decomposed);
    expect(matched).toHaveLength(1);
    expect(matched[0].id).toBe("regional");
    expect(matched[0].items).toEqual([qawwali]);
    expect(filterSectionsByMood(sections, precomposed)[0].items).toEqual([qawwali]);
  });

  test("does not mutate the input sections", () => {
    const before = JSON.parse(JSON.stringify(moodSections));
    filterSectionsByMood(moodSections, "Romance");
    expect(JSON.parse(JSON.stringify(moodSections))).toEqual(before);
  });

  test("tolerates malformed sections and items", () => {
    const messy = [
      { id: "m1", title: "Mix", kind: "tracks", items: [null, 42, "x", loveSong] },
      null,
      { id: "m2", title: "No items", kind: "tracks" },
    ] as unknown as HomeSection[];
    const matched = filterSectionsByMood(messy, "Romance");
    expect(matched).toHaveLength(1);
    expect(matched[0].id).toBe("m1");
    expect(matched[0].items).toEqual([loveSong]);
    expect(filterSectionsByMood(undefined as unknown as HomeSection[], "Romance")).toEqual([]);
  });
});

describe("pickTopResult", () => {
  test("returns null when there are no results", () => {
    expect(pickTopResult(null, "kesariya")).toBeNull();
    expect(pickTopResult(undefined, "kesariya")).toBeNull();
    expect(pickTopResult({ query: "", songs: [], albums: [], artists: [] }, "kesariya")).toBeNull();
    expect(pickTopResult({ query: "" } as unknown as SearchResults, "kesariya")).toBeNull();
  });

  test("picks exact matches across artists, songs and albums", () => {
    const results: SearchResults = {
      query: "",
      artists: [arijitArtist],
      songs: [kesariya, ramSiyaRam],
      albums: [bhajanAlbum],
    };
    const artist: TopResultCandidate | null = pickTopResult(results, "Arijit Singh");
    expect(artist).toEqual({ kind: "artist", ref: arijitArtist });
    expect(artist?.ref).toBe(arijitArtist);
    expect(pickTopResult(results, "Kesariya")).toEqual({ kind: "song", track: kesariya });
    expect(pickTopResult(results, "Brahmastra")).toEqual({ kind: "album", ref: bhajanAlbum });
  });

  test("prefers prefix matches over fallbacks", () => {
    const results: SearchResults = {
      query: "",
      artists: [arijitArtist],
      songs: [kesariya],
      albums: [bhajanAlbum],
    };
    expect(pickTopResult(results, "ari")).toEqual({ kind: "artist", ref: arijitArtist });
    expect(pickTopResult(results, "kesa")).toEqual({ kind: "song", track: kesariya });
    expect(pickTopResult(results, "brahma")).toEqual({ kind: "album", ref: bhajanAlbum });
  });

  test("prefers an exact match over a prefix match regardless of order", () => {
    const reprise: Track = { ...kesariya, videoId: "reprise", title: "Kesariya (Reprise)" };
    const results: SearchResults = {
      query: "",
      artists: [],
      songs: [reprise, kesariya],
      albums: [],
    };
    const top = pickTopResult(results, "  Kesariya  ");
    expect(top).toEqual({ kind: "song", track: kesariya });
    expect(top?.track?.videoId).toBe("abc123");
    expect(pickTopResult(results, "KESARIYA (REPRISE)")).toEqual({ kind: "song", track: reprise });
  });

  test("matches Devanagari queries after NFC normalization", () => {
    const decomposed = String.fromCodePoint(0x0915, 0x093c, 0x093f, 0x0938, 0x094d, 0x092e, 0x0924);
    const results: SearchResults = {
      query: "",
      artists: [arijitArtist],
      songs: [kesariya, qawwali],
      albums: [],
    };
    expect(pickTopResult(results, decomposed)).toEqual({ kind: "song", track: qawwali });
    expect(pickTopResult(results, qawwali.title)).toEqual({ kind: "song", track: qawwali });
  });

  test("prefers an exact artist match over a song prefix match", () => {
    const tribute: Track = { ...kesariya, videoId: "tribute", title: "Arijit Singh Tribute" };
    const results: SearchResults = {
      query: "",
      artists: [arijitArtist],
      songs: [tribute],
      albums: [],
    };
    expect(pickTopResult(results, "Arijit Singh")).toEqual({ kind: "artist", ref: arijitArtist });
  });

  test("falls back to the first artist, then first song, then first album", () => {
    const query = "zzz-no-match";
    expect(
      pickTopResult({ query: "", artists: [arijitArtist], songs: [kesariya], albums: [bhajanAlbum] }, query),
    ).toEqual({ kind: "artist", ref: arijitArtist });
    expect(pickTopResult({ query: "", artists: [], songs: [kesariya], albums: [bhajanAlbum] }, query)).toEqual({
      kind: "song",
      track: kesariya,
    });
    expect(pickTopResult({ query: "", artists: [], songs: [], albums: [bhajanAlbum] }, query)).toEqual({
      kind: "album",
      ref: bhajanAlbum,
    });
    expect(pickTopResult({ query: "", artists: [], songs: [], albums: [bhajanAlbum] }, "   ")).toEqual({
      kind: "album",
      ref: bhajanAlbum,
    });
    expect(
      pickTopResult({ query: "", artists: [arijitArtist], songs: [kesariya], albums: [] }, "   "),
    ).toEqual({ kind: "artist", ref: arijitArtist });
  });

  test("skips malformed entries when choosing", () => {
    const results = {
      query: "",
      artists: [null, 42, arijitArtist],
      songs: [undefined, kesariya],
      albums: [bhajanAlbum],
    } as unknown as SearchResults;
    expect(pickTopResult(results, "zzz")).toEqual({ kind: "artist", ref: arijitArtist });
    expect(pickTopResult(results, "kesariya")).toEqual({ kind: "song", track: kesariya });
  });
});

describe("groupQuickPicksColumns", () => {
  const sixTracks: Track[] = [kesariya, ramSiyaRam, qawwali, loveSong, lofiSong, workoutSong];

  test("chunks into columns of three rows by default", () => {
    const columns = groupQuickPicksColumns(sixTracks);
    expect(columns).toEqual([
      [kesariya, ramSiyaRam, qawwali],
      [loveSong, lofiSong, workoutSong],
    ]);
    expect(columns[0][0]).toBe(kesariya);
    expect(columns[1][2]).toBe(workoutSong);
  });

  test("handles a trailing partial column", () => {
    const columns = groupQuickPicksColumns(sixTracks.slice(0, 5));
    expect(columns.map((column) => column.length)).toEqual([3, 2]);
    expect(columns[1]).toEqual([loveSong, lofiSong]);
  });

  test("honours custom row counts and clamps to 1..6", () => {
    expect(groupQuickPicksColumns(sixTracks, 2).map((c) => c.length)).toEqual([2, 2, 2]);
    expect(groupQuickPicksColumns(sixTracks, 1).map((c) => c.length)).toEqual([1, 1, 1, 1, 1, 1]);
    expect(groupQuickPicksColumns(sixTracks, 0).map((c) => c.length)).toEqual([1, 1, 1, 1, 1, 1]);
    expect(groupQuickPicksColumns(sixTracks, -4).map((c) => c.length)).toEqual([1, 1, 1, 1, 1, 1]);
    expect(groupQuickPicksColumns(sixTracks, 99).map((c) => c.length)).toEqual([6]);
    expect(groupQuickPicksColumns(sixTracks, 6).map((c) => c.length)).toEqual([6]);
    expect(groupQuickPicksColumns(sixTracks, 4).map((c) => c.length)).toEqual([4, 2]);
    expect(groupQuickPicksColumns(sixTracks, 4.9).map((c) => c.length)).toEqual([4, 2]);
  });

  test("falls back to three rows for non-finite or invalid row counts", () => {
    expect(groupQuickPicksColumns(sixTracks, Number.NaN).map((c) => c.length)).toEqual([3, 3]);
    expect(groupQuickPicksColumns(sixTracks, Number.POSITIVE_INFINITY).map((c) => c.length)).toEqual([3, 3]);
    expect(groupQuickPicksColumns(sixTracks, "2" as unknown as number).map((c) => c.length)).toEqual([3, 3]);
  });

  test("is safe on empty and invalid inputs without mutating the source", () => {
    expect(groupQuickPicksColumns([])).toEqual([]);
    expect(groupQuickPicksColumns(undefined as unknown as Track[])).toEqual([]);
    expect(groupQuickPicksColumns({} as unknown as Track[])).toEqual([]);
    const columns = groupQuickPicksColumns(sixTracks, 2);
    columns[0].push(qawwali);
    expect(sixTracks).toHaveLength(6);
    expect(sixTracks[0]).toBe(kesariya);
    expect(sixTracks[2]).toBe(qawwali);
  });
});

describe("intersectSelectedIds", () => {
  test("keeps unique selected IDs that exist as a track videoId in selected order", () => {
    expect(intersectSelectedIds(["dev789", "abc123", "missing", "abc123", "def456"], allTracks)).toEqual([
      "dev789",
      "abc123",
      "def456",
    ]);
    expect(intersectSelectedIds(["zzz"], allTracks)).toEqual([]);
    expect(intersectSelectedIds(["abc123", "def456", "dev789"], allTracks)).toEqual([
      "abc123",
      "def456",
      "dev789",
    ]);
  });

  test("returns empty for empty or invalid inputs", () => {
    expect(intersectSelectedIds([], allTracks)).toEqual([]);
    expect(intersectSelectedIds(["abc123"], [])).toEqual([]);
    expect(intersectSelectedIds(undefined as unknown as string[], allTracks)).toEqual([]);
    expect(intersectSelectedIds(["abc123"], undefined as unknown as Track[])).toEqual([]);
  });

  test("trims whitespace, ignores blanks and tolerates junk entries", () => {
    expect(intersectSelectedIds(["  abc123  ", "", "   ", "def456"], allTracks)).toEqual([
      "abc123",
      "def456",
    ]);
    expect(
      intersectSelectedIds(
        ["abc123", null, 42, "def456"] as unknown as string[],
        [null, 42, kesariya, ramSiyaRam] as unknown as Track[],
      ),
    ).toEqual(["abc123", "def456"]);
  });

  test("ignores tracks with blank or non-string videoId", () => {
    const tracks = [
      { videoId: "  ", title: "Blank", artist: "A" },
      { videoId: 7, title: "Number", artist: "A" },
      { videoId: " abc123 ", title: "Padded", artist: "A" },
    ] as unknown as Track[];
    expect(intersectSelectedIds(["abc123", "  "], tracks)).toEqual(["abc123"]);
  });
});


describe("bounded collection slicing", () => {
  const makeBulk = (count: number): Track[] =>
    Array.from({ length: count }, (_, index) => ({
      videoId: `bulk-${index}`,
      title: `Track ${index}`,
      artist: `Artist ${index % 7}`,
      durationSec: 60 + (index % 240),
    }));

  test("bounds every column to 1..6 rows across collection sizes and row counts", () => {
    for (let count = 0; count <= 14; count += 1) {
      const tracks = makeBulk(count);
      for (let requested = 1; requested <= 8; requested += 1) {
        const columns = groupQuickPicksColumns(tracks, requested);
        const rows = Math.min(6, Math.max(1, requested));
        const expectedColumnCount = Math.ceil(count / rows);
        expect(columns).toHaveLength(expectedColumnCount);
        expect(columns.flat().map((entry) => entry.videoId)).toEqual(
          tracks.map((entry) => entry.videoId),
        );
        for (let index = 0; index < columns.length; index += 1) {
          const column = columns[index];
          expect(column.length).toBeGreaterThanOrEqual(1);
          expect(column.length).toBeLessThanOrEqual(rows);
          expect(column.length).toBeLessThanOrEqual(6);
          const expectedLength = index === columns.length - 1 ? count - rows * index : rows;
          expect(column.length).toBe(expectedLength);
          for (let row = 0; row < column.length; row += 1) {
            expect(column[row]).toBe(tracks[index * rows + row]);
          }
        }
      }
    }
  });

  test("slices large collections into bounded columns without dropping or reordering tracks", () => {
    const bulk = makeBulk(1237);
    const bySix = groupQuickPicksColumns(bulk, 6);
    expect(bySix).toHaveLength(207);
    expect(bySix.slice(0, 206).every((column) => column.length === 6)).toBe(true);
    expect(bySix[206]).toHaveLength(1);
    expect(bySix[206][0]).toBe(bulk[1236]);
    expect(bySix.flat().map((entry) => entry.videoId)).toEqual(bulk.map((entry) => entry.videoId));
    expect(bySix.every((column, index) => column[0] === bulk[index * 6])).toBe(true);

    const byDefault = groupQuickPicksColumns(bulk);
    expect(byDefault).toHaveLength(413);
    expect(byDefault[412]).toHaveLength(1);
    expect(byDefault.every((column) => column.length <= 3)).toBe(true);
    expect(byDefault.flat()[1236]).toBe(bulk[1236]);

    const clampedHigh = groupQuickPicksColumns(bulk, 1_000_000_000);
    expect(clampedHigh).toHaveLength(207);
    expect(clampedHigh.every((column) => column.length <= 6)).toBe(true);
    expect(clampedHigh.flat()).toEqual(bySix.flat());
  });

  test("clamps fractional and extreme row counts before slicing", () => {
    const six = allTracks.concat(allTracks);
    expect(groupQuickPicksColumns(six, 0.9).map((column) => column.length)).toEqual([
      1, 1, 1, 1, 1, 1,
    ]);
    expect(groupQuickPicksColumns(six, 5.99).map((column) => column.length)).toEqual([5, 1]);
    expect(groupQuickPicksColumns(six, -0.5).map((column) => column.length)).toEqual([
      1, 1, 1, 1, 1, 1,
    ]);
    expect(
      groupQuickPicksColumns(six, Number.MIN_SAFE_INTEGER).map((column) => column.length),
    ).toEqual([1, 1, 1, 1, 1, 1]);
    expect(
      groupQuickPicksColumns(six, Number.MAX_SAFE_INTEGER).map((column) => column.length),
    ).toEqual([6]);
    expect(groupQuickPicksColumns(six, Number.MAX_VALUE).map((column) => column.length)).toEqual([
      6,
    ]);
  });

  test("returns independent slices so mutating one column cannot leak into another", () => {
    const bulk = makeBulk(8);
    const snapshot = bulk.map((entry) => entry.videoId);
    const columns = groupQuickPicksColumns(bulk, 3);
    expect(columns).toHaveLength(3);
    expect(columns[0]).not.toBe(columns[1]);
    expect(columns[1]).not.toBe(columns[2]);
    expect(columns[0]).not.toBe(bulk);

    columns[0].push(bulk[5]);
    columns[1].splice(0, 1);
    expect(columns[0]).toHaveLength(4);
    expect(columns[1]).toHaveLength(2);
    expect(columns[2]).toHaveLength(2);
    expect(bulk.map((entry) => entry.videoId)).toEqual(snapshot);
    expect(groupQuickPicksColumns(bulk, 3).map((column) => column.length)).toEqual([3, 3, 2]);
  });

  test("slices a filtered and sorted collection without exceeding the row bound", () => {
    const bulk = makeBulk(25);
    const live = bulk.map((entry, index) =>
      index % 2 === 0 ? { ...entry, title: `Live ${entry.title}` } : entry,
    );
    const filtered = filterTracksPure(live, "live");
    expect(filtered).toHaveLength(13);
    const sorted = sortTracksPure(filtered, "title");
    const columns = groupQuickPicksColumns(sorted, 4);
    expect(columns.map((column) => column.length)).toEqual([4, 4, 4, 1]);
    expect(columns.flat().map((entry) => entry.videoId)).toEqual(
      sorted.map((entry) => entry.videoId),
    );
    expect(columns.every((column) => column.length <= 4)).toBe(true);

    const shuffled = shuffleTracksPure(filtered, 11);
    const shuffledColumns = groupQuickPicksColumns(shuffled, 99);
    expect(shuffledColumns).toHaveLength(3);
    expect(shuffledColumns.every((column) => column.length <= 6)).toBe(true);
    expect(new Set(shuffledColumns.flat()).size).toBe(13);
  });

  test("bounds large duplicate-heavy selections to available tracks", () => {
    const bulk = makeBulk(1500);
    const reversedIds = bulk.map((entry) => entry.videoId).reverse();
    const noisySelected = [
      ...reversedIds,
      ...reversedIds.slice(0, 200),
      "missing-1",
      "missing-2",
      "   ",
      "",
    ];
    const selected = intersectSelectedIds(noisySelected, bulk);
    expect(selected).toHaveLength(1500);
    expect(selected).toEqual(reversedIds);
    expect(new Set(selected).size).toBe(1500);

    const smallAvailable = intersectSelectedIds(noisySelected, bulk.slice(0, 3));
    expect(smallAvailable).toEqual(["bulk-2", "bulk-1", "bulk-0"]);

    const duplicatedTracks = [bulk[0], bulk[0], bulk[1], bulk[1]];
    expect(intersectSelectedIds(bulk.map((entry) => entry.videoId), duplicatedTracks)).toEqual([
      "bulk-0",
      "bulk-1",
    ]);

    const hugeMissing = Array.from({ length: 5000 }, (_, index) => `missing-${index}`);
    expect(intersectSelectedIds(hugeMissing, bulk)).toEqual([]);
  });
});

describe("SEARCH_FILTER_CHIPS", () => {
  test("exposes all eight ordered filter chips with display labels", () => {
    expect(SEARCH_FILTER_CHIPS.map((chip) => chip.id)).toEqual([
      "all",
      "songs",
      "videos",
      "albums",
      "channels",
      "playlists",
      "live",
      "shorts",
    ]);
    expect(SEARCH_FILTER_CHIPS.map((chip) => chip.label)).toEqual([
      "All",
      "Songs",
      "Videos",
      "Albums",
      "Channels",
      "Playlists",
      "Live",
      "Shorts",
    ]);
    expect(SEARCH_FILTER_CHIPS).toHaveLength(8);
    expect(new Set(SEARCH_FILTER_CHIPS.map((chip) => chip.id)).size).toBe(8);
    for (const chip of SEARCH_FILTER_CHIPS) {
      expect(chip.id.length).toBeGreaterThan(0);
      expect(chip.label.length).toBeGreaterThan(0);
    }
  });
});

describe("SEARCH_SORT_OPTIONS", () => {
  test("exposes the four ordered sort options with labels", () => {
    expect(SEARCH_SORT_OPTIONS.map((option) => option.id)).toEqual([
      "relevance",
      "upload_date",
      "view_count",
      "rating",
    ]);
    expect(SEARCH_SORT_OPTIONS.map((option) => option.label)).toEqual([
      "Relevance",
      "Upload date",
      "View count",
      "Rating",
    ]);
    expect(SEARCH_SORT_OPTIONS).toHaveLength(4);
    expect(new Set(SEARCH_SORT_OPTIONS.map((option) => option.id)).size).toBe(4);
  });
});

describe("EXPLORE_REGIONS", () => {
  test("covers the supported region codes with non-empty labels", () => {
    expect(EXPLORE_REGIONS.map((region) => region.code)).toEqual([
      "IN",
      "US",
      "GB",
      "JP",
      "KR",
      "DE",
      "FR",
      "BR",
      "CA",
      "AU",
    ]);
    expect(new Set(EXPLORE_REGIONS.map((region) => region.code)).size).toBe(10);
    for (const region of EXPLORE_REGIONS) {
      expect(region.code).toBe(region.code.toUpperCase());
      expect(region.label.trim().length).toBeGreaterThan(0);
    }
    expect(EXPLORE_REGIONS.find((region) => region.code === "IN")?.label).toBe("India");
    expect(EXPLORE_REGIONS.find((region) => region.code === "US")?.label).toBe("United States");
  });
});

describe("EXPLORE_CATEGORIES", () => {
  test("covers the ordered Explore categories with non-empty labels", () => {
    expect(EXPLORE_CATEGORIES.map((category) => category.id)).toEqual([
      "now",
      "music",
      "gaming",
      "movies",
      "news",
      "sports",
      "podcasts",
    ]);
    expect(EXPLORE_CATEGORIES.map((category) => category.label)).toEqual([
      "Now",
      "Music",
      "Gaming",
      "Movies",
      "News",
      "Sports",
      "Podcasts",
    ]);
    expect(new Set(EXPLORE_CATEGORIES.map((category) => category.id)).size).toBe(7);
  });
});

describe("normalizeExploreRegion", () => {
  test("accepts supported codes case-insensitively with trimming", () => {
    expect(normalizeExploreRegion("IN")).toBe("IN");
    expect(normalizeExploreRegion("us")).toBe("US");
    expect(normalizeExploreRegion("  gb  ")).toBe("GB");
    expect(normalizeExploreRegion("jp")).toBe("JP");
    expect(normalizeExploreRegion("AU")).toBe("AU");
  });

  test("falls back to IN for unknown, blank, and non-string input", () => {
    expect(normalizeExploreRegion("ZZ")).toBe("IN");
    expect(normalizeExploreRegion("")).toBe("IN");
    expect(normalizeExploreRegion("   ")).toBe("IN");
    expect(normalizeExploreRegion(undefined)).toBe("IN");
    expect(normalizeExploreRegion(null)).toBe("IN");
    expect(normalizeExploreRegion(42)).toBe("IN");
    expect(normalizeExploreRegion({})).toBe("IN");
    expect(normalizeExploreRegion([])).toBe("IN");
    expect(normalizeExploreRegion("constructor")).toBe("IN");
  });
});

describe("normalizeExploreCategory", () => {
  test("accepts supported ids case-insensitively with trimming", () => {
    expect(normalizeExploreCategory("now")).toBe("now");
    expect(normalizeExploreCategory("MUSIC")).toBe("music");
    expect(normalizeExploreCategory("  Gaming ")).toBe("gaming");
    expect(normalizeExploreCategory("podcasts")).toBe("podcasts");
  });

  test("falls back to now for unknown, blank, and non-string input", () => {
    expect(normalizeExploreCategory("unknown")).toBe("now");
    expect(normalizeExploreCategory("")).toBe("now");
    expect(normalizeExploreCategory("   ")).toBe("now");
    expect(normalizeExploreCategory(undefined)).toBe("now");
    expect(normalizeExploreCategory(null)).toBe("now");
    expect(normalizeExploreCategory(7)).toBe("now");
    expect(normalizeExploreCategory([])).toBe("now");
    expect(normalizeExploreCategory("toString")).toBe("now");
  });
});

describe("isLiveTrack", () => {
  test("detects an explicit isLive flag", () => {
    expect(isLiveTrack({ ...kesariya, isLive: true })).toBe(true);
    expect(isLiveTrack({ isLive: true })).toBe(true);
  });

  test("detects a LIVE badge indicator in subtitle or album", () => {
    expect(isLiveTrack({ ...kesariya, album: "Live at Wembley" })).toBe(true);
    expect(isLiveTrack({ ...kesariya, subtitle: "LIVE" })).toBe(true);
    expect(isLiveTrack({ title: "Gig", artist: "Band", album: "Unplugged Live 2024" })).toBe(true);
    expect(isLiveTrack({ subtitle: "Live now" })).toBe(true);
  });

  test("does not flag normal tracks or substring lookalikes", () => {
    expect(isLiveTrack(kesariya)).toBe(false);
    expect(isLiveTrack({ ...kesariya, isLive: false })).toBe(false);
    expect(isLiveTrack({ ...kesariya, album: "Alive" })).toBe(false);
    expect(isLiveTrack({ ...kesariya, subtitle: "Deliverance" })).toBe(false);
    expect(isLiveTrack({ ...kesariya, isLive: "true" })).toBe(false);
  });

  test("never throws on missing or non-object runtime input", () => {
    expect(isLiveTrack(null)).toBe(false);
    expect(isLiveTrack(undefined)).toBe(false);
    expect(isLiveTrack("live")).toBe(false);
    expect(isLiveTrack(42)).toBe(false);
    expect(isLiveTrack([])).toBe(false);
    expect(isLiveTrack({ album: 123, subtitle: null })).toBe(false);
  });
});

describe("resolveLiveStreamStatus", () => {
  test("reports active live streams with viewerCountLabel text or compact counts", () => {
    expect(
      resolveLiveStreamStatus({
        isLive: true,
        viewerCountText: "12K watching now",
      }),
    ).toEqual({ isLive: true, isUpcoming: false, viewerCountLabel: "12K watching now" });

    expect(
      resolveLiveStreamStatus({
        kind: "live",
        live: { isLive: true, viewerCountText: "4.5K watching" },
      }),
    ).toEqual({ isLive: true, isUpcoming: false, viewerCountLabel: "4.5K watching" });

    expect(resolveLiveStreamStatus({ isLive: true, viewerCount: 1250 })).toEqual({
      isLive: true,
      isUpcoming: false,
      viewerCountLabel: "1.3K watching",
    });

    expect(resolveLiveStreamStatus({ isLive: true, viewerCount: 25_000 })).toEqual({
      isLive: true,
      isUpcoming: false,
      viewerCountLabel: "25K watching",
    });

    expect(resolveLiveStreamStatus({ isLive: true, viewerCount: 2_500_000 })).toEqual({
      isLive: true,
      isUpcoming: false,
      viewerCountLabel: "2.5M watching",
    });
  });

  test("detects upcoming streams and keeps isLive and isUpcoming mutually exclusive", () => {
    expect(
      resolveLiveStreamStatus({
        isUpcoming: true,
        live: { isLive: false, isUpcoming: true, label: "UPCOMING" },
      }),
    ).toEqual({ isLive: false, isUpcoming: true, viewerCountLabel: "" });

    expect(resolveLiveStreamStatus({ subtitle: "Premieres tonight" })).toEqual({
      isLive: false,
      isUpcoming: true,
      viewerCountLabel: "",
    });

    // Explicit live wins if both flags arrive.
    expect(resolveLiveStreamStatus({ isLive: true, isUpcoming: true })).toEqual({
      isLive: true,
      isUpcoming: false,
      viewerCountLabel: "",
    });

    // Explicit upcoming wins over text heuristics like "Live premiere".
    expect(resolveLiveStreamStatus({ isUpcoming: true, subtitle: "Live premiere" })).toEqual({
      isLive: false,
      isUpcoming: true,
      viewerCountLabel: "",
    });
  });

  test("returns inactive defaults for normal tracks and malformed input", () => {
    expect(resolveLiveStreamStatus(kesariya)).toEqual({
      isLive: false,
      isUpcoming: false,
      viewerCountLabel: "",
    });
    expect(resolveLiveStreamStatus(null)).toEqual({
      isLive: false,
      isUpcoming: false,
      viewerCountLabel: "",
    });
    expect(resolveLiveStreamStatus("live")).toEqual({
      isLive: false,
      isUpcoming: false,
      viewerCountLabel: "",
    });
    expect(resolveLiveStreamStatus({ viewerCount: -5 })).toEqual({
      isLive: false,
      isUpcoming: false,
      viewerCountLabel: "",
    });
    expect(resolveLiveStreamStatus({ viewerCount: Number.NaN })).toEqual({
      isLive: false,
      isUpcoming: false,
      viewerCountLabel: "",
    });
  });
});

describe("formatLiveBadgeLabel and formatLiveBadgeA11y", () => {
  test("formats live badges with and without viewer counts", () => {
    expect(
      formatLiveBadgeLabel({ isLive: true, isUpcoming: false, viewerCountLabel: "1.2K watching" }),
    ).toBe("LIVE · 1.2K watching");
    expect(
      formatLiveBadgeA11y({ isLive: true, isUpcoming: false, viewerCountLabel: "1.2K watching" }),
    ).toBe("Live, 1.2K watching");
    expect(
      formatLiveBadgeLabel({ isLive: true, isUpcoming: false, viewerCountLabel: "   " }),
    ).toBe("LIVE");
    expect(
      formatLiveBadgeA11y({ isLive: true, isUpcoming: false, viewerCountLabel: "" }),
    ).toBe("Live");
  });

  test("formats upcoming badges and gives live precedence over upcoming", () => {
    expect(
      formatLiveBadgeLabel({ isLive: false, isUpcoming: true, viewerCountLabel: "" }),
    ).toBe("UPCOMING");
    expect(
      formatLiveBadgeA11y({ isLive: false, isUpcoming: true, viewerCountLabel: "" }),
    ).toBe("Upcoming");
    expect(
      formatLiveBadgeLabel({ isLive: true, isUpcoming: true, viewerCountLabel: "800 watching" }),
    ).toBe("LIVE · 800 watching");
    expect(
      formatLiveBadgeA11y({ isLive: true, isUpcoming: true, viewerCountLabel: "800 watching" }),
    ).toBe("Live, 800 watching");
  });

  test("returns empty string for inactive or malformed input", () => {
    expect(
      formatLiveBadgeLabel({ isLive: false, isUpcoming: false, viewerCountLabel: "99 watching" }),
    ).toBe("");
    expect(
      formatLiveBadgeA11y({ isLive: false, isUpcoming: false, viewerCountLabel: "99 watching" }),
    ).toBe("");
    expect(formatLiveBadgeLabel(null)).toBe("");
    expect(formatLiveBadgeLabel(undefined)).toBe("");
    expect(formatLiveBadgeA11y(null)).toBe("");
    expect(formatLiveBadgeA11y(undefined)).toBe("");
  });
});

describe("region selection edge cases", () => {
  test("round-trips every supported region code and handles mixed whitespace/case", () => {
    for (const region of EXPLORE_REGIONS) {
      expect(normalizeExploreRegion(region.code)).toBe(region.code);
      expect(normalizeExploreRegion(`  ${region.code.toLowerCase()}  `)).toBe(region.code);
    }
    expect(normalizeExploreRegion("in\t\n")).toBe("IN");
    expect(normalizeExploreRegion("xx")).toBe("IN");
  });
});

describe("sanitizeSearchQueryList", () => {
  test("trims, drops blanks, and de-duplicates case-insensitively while preserving order", () => {
    expect(
      sanitizeSearchQueryList(["  Kesariya ", "", "kesariya", "Arijit Singh", "   ", "arijit singh", "Lofi"]),
    ).toEqual(["Kesariya", "Arijit Singh", "Lofi"]);
  });

  test("de-duplicates NFC vs decomposed Devanagari queries", () => {
    const precomposed = String.fromCodePoint(0x0958, 0x093f, 0x0938, 0x094d, 0x092e, 0x0924);
    const decomposed = String.fromCodePoint(0x0915, 0x093c, 0x093f, 0x0938, 0x094d, 0x092e, 0x0924);
    expect(precomposed).not.toBe(decomposed);
    expect(sanitizeSearchQueryList([precomposed, decomposed, "राम"])).toEqual([precomposed, "राम"]);
  });

  test("respects limit and tolerates non-array/junk inputs", () => {
    expect(sanitizeSearchQueryList(["a", "b", "c", "d"], 2)).toEqual(["a", "b"]);
    expect(sanitizeSearchQueryList(["a", "b"], 0)).toEqual([]);
    expect(sanitizeSearchQueryList(["a", "b"], -3)).toEqual([]);
    expect(sanitizeSearchQueryList(["a", "b", "c"], Number.NaN)).toEqual(["a", "b", "c"]);
    expect(sanitizeSearchQueryList(null)).toEqual([]);
    expect(sanitizeSearchQueryList(undefined)).toEqual([]);
    expect(sanitizeSearchQueryList([null, 123, "  ok  ", {}] as unknown as string[])).toEqual(["ok"]);
  });
});

describe("filterSearchSuggestions", () => {
  test("returns empty for empty or whitespace-only queries", () => {
    expect(filterSearchSuggestions(["Kesariya", "Kesariya Lofi"], "")).toEqual([]);
    expect(filterSearchSuggestions(["Kesariya", "Kesariya Lofi"], "   ")).toEqual([]);
    expect(filterSearchSuggestions(["Kesariya"], null)).toEqual([]);
  });

  test("omits exact case-insensitive and NFC self-matches while keeping related suggestions", () => {
    expect(
      filterSearchSuggestions(
        ["kesariya", "Kesariya", "Kesariya Lofi", "kesariya remix", "Kesariya lofi"],
        "  KESARIYA ",
      ),
    ).toEqual(["Kesariya Lofi", "kesariya remix"]);

    const precomposed = String.fromCodePoint(0x0958, 0x093f, 0x0938, 0x094d, 0x092e, 0x0924);
    const decomposed = String.fromCodePoint(0x0915, 0x093c, 0x093f, 0x0938, 0x094d, 0x092e, 0x0924);
    expect(
      filterSearchSuggestions([precomposed, `${precomposed} qawwali`], decomposed),
    ).toEqual([`${precomposed} qawwali`]);
  });

  test("enforces limit and handles malformed input safely", () => {
    expect(filterSearchSuggestions(["a1", "a2", "a3"], "a", 2)).toEqual(["a1", "a2"]);
    expect(filterSearchSuggestions(["a1", "a2"], "a", 0)).toEqual([]);
    expect(filterSearchSuggestions(null, "a")).toEqual([]);
    expect(filterSearchSuggestions(undefined, "a")).toEqual([]);
  });
});

describe("resolveSearchSurfaceState", () => {
  test("returns idle for empty or whitespace queries regardless of loading or error", () => {
    expect(
      resolveSearchSurfaceState({
        query: "",
        loading: true,
        error: "Offline",
        hasResults: false,
        hasReceivedResults: true,
      }),
    ).toBe("idle");
    expect(
      resolveSearchSurfaceState({
        query: "   ",
        loading: false,
        error: null,
        hasResults: true,
        hasReceivedResults: true,
      }),
    ).toBe("idle");
  });

  test("returns error when failing without cached results", () => {
    expect(
      resolveSearchSurfaceState({
        query: "arijit",
        loading: false,
        error: "You're offline.",
        hasResults: false,
        hasReceivedResults: false,
      }),
    ).toBe("error");
    expect(
      resolveSearchSurfaceState({
        query: "arijit",
        loading: true,
        error: "Network error",
        hasResults: false,
        hasReceivedResults: true,
      }),
    ).toBe("error");
  });

  test("returns loading only when loading without results and without error", () => {
    expect(
      resolveSearchSurfaceState({
        query: "arijit",
        loading: true,
        error: null,
        hasResults: false,
        hasReceivedResults: false,
      }),
    ).toBe("loading");
    expect(
      resolveSearchSurfaceState({
        query: "arijit",
        loading: true,
        error: "   ",
        hasResults: false,
        hasReceivedResults: false,
      }),
    ).toBe("loading");
  });

  test("stays ready when cached results exist even during refresh or inline error", () => {
    expect(
      resolveSearchSurfaceState({
        query: "arijit",
        loading: true,
        error: null,
        hasResults: true,
        hasReceivedResults: true,
      }),
    ).toBe("ready");
    expect(
      resolveSearchSurfaceState({
        query: "arijit",
        loading: false,
        error: "Couldn't refresh.",
        hasResults: true,
        hasReceivedResults: true,
      }),
    ).toBe("ready");
  });

  test("returns no_results only after a completed empty response, otherwise idle", () => {
    expect(
      resolveSearchSurfaceState({
        query: "zzzz",
        loading: false,
        error: null,
        hasResults: false,
        hasReceivedResults: true,
      }),
    ).toBe("no_results");
    expect(
      resolveSearchSurfaceState({
        query: "z",
        loading: false,
        error: null,
        hasResults: false,
        hasReceivedResults: false,
      }),
    ).toBe("idle");
  });
});
