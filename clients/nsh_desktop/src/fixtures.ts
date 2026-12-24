/**
 * Clearly labeled sample local-listening fixtures for Preet UI verification.
 * Includes mixed English + Hindi/Devanagari tracks with whole-word timed lyrics
 * (zero character splitting), editorial artwork palettes, folders with sibling
 * .lrc sidecars, offline pools, Brand Accounts, and OPML/NewPipe import samples.
 */

import type { EditorialPaletteId } from "./themes";

export interface TimedLyricWord {
  text: string;
  startMs: number;
  endMs: number;
}

export interface TimedLyricLine {
  id: string;
  startMs: number;
  endMs: number;
  text: string;
  translation?: string;
  words: TimedLyricWord[];
}

export interface TrackFixture {
  id: string;
  title: string;
  artist: string;
  albumId: string;
  albumTitle: string;
  durationMs: number;
  paletteId: EditorialPaletteId;
  artworkGlyph: string;
  filePath: string;
  hasSidecarLrc: boolean;
  isLocal: boolean;
  explicit: boolean;
  lyrics: TimedLyricLine[];
}

export interface CollectionFixture {
  id: string;
  kind: "album" | "playlist";
  title: string;
  subtitle: string;
  year: string;
  paletteId: EditorialPaletteId;
  trackIds: string[];
}

export interface LocalFolderFixture {
  id: string;
  displayName: string;
  location: string;
  state: "Ready" | "Scanning" | "PermissionRevoked" | "Moved" | "Unavailable";
  safStatus: "NotApplicable" | "Persisted" | "Revoked" | "NeedsRegrant";
  trackCount: number;
  playlistCount: number;
  lrcCount: number;
}

export interface OfflineDownloadFixture {
  itemId: string;
  trackId: string;
  title: string;
  artist: string;
  pool: "ExplicitlyRetained" | "EphemeralCache";
  state: "Queued" | "Downloading" | "Paused" | "Interrupted" | "Available";
  downloadedBytes: number;
  totalBytes: number;
  hasPartFile: boolean;
  referencedInDb: boolean;
  ageHours: number;
  lastAccessSeq: number;
}

export interface BrandAccountFixture {
  authUser: number;
  pageId: string;
  displayName: string;
  handle: string;
  isBrand: boolean;
}

export interface AudioDeviceFixture {
  deviceId: string;
  name: string;
  kind: "headphones" | "speakers" | "bluetooth" | "dac";
  boostOptIn: boolean;
}

export interface VideoChapterFixture {
  title: string;
  startMs: number;
}

function makeTimedLine(
  id: string,
  startMs: number,
  endMs: number,
  text: string,
  translation?: string,
): TimedLyricLine {
  // Whole-word split on ASCII whitespace only — preserves Devanagari conjuncts & matras intact.
  const rawWords = text.trim().split(/\s+/).filter(Boolean);
  const span = Math.max(400, endMs - startMs);
  const step = Math.floor(span / Math.max(1, rawWords.length));
  const words: TimedLyricWord[] = rawWords.map((word, idx) => ({
    text: word,
    startMs: startMs + idx * step,
    endMs: idx === rawWords.length - 1 ? endMs : startMs + (idx + 1) * step,
  }));
  return { id, startMs, endMs, text, translation, words };
}

export const SAMPLE_TRACKS: readonly TrackFixture[] = [
  {
    id: "trk-prabhat",
    title: "प्रभात की किरणें (Morning Rays)",
    artist: "Aarav & Ensemble",
    albumId: "alb-subah",
    albumTitle: "सुबह — Dawn Sessions",
    durationMs: 248_000,
    paletteId: "terracotta",
    artworkGlyph: "प्र",
    filePath: "/Music/DawnSessions/01-prabhat-ki-kirane.flac",
    hasSidecarLrc: true,
    isLocal: true,
    explicit: false,
    lyrics: [
      makeTimedLine("l1", 1_000, 6_000, "प्रभात की किरणें खिलती हैं", "Morning rays blossom across the sky"),
      makeTimedLine("l2", 6_000, 11_500, "Silent courtyard wakes in amber light"),
      makeTimedLine("l3", 11_500, 17_000, "दिल से रे सुन ले यह राग नया", "Listen from the heart to this new raga"),
      makeTimedLine("l4", 17_000, 23_000, "किताबें प्यार क्षमता सब साथ चलें", "Books, love, and resolve travel together"),
      makeTimedLine("l5", 23_000, 29_000, "Warm tape hiss and tanpura drone"),
      makeTimedLine("l6", 29_000, 35_000, "सूरज उग आया धीरे से छत पर", "The sun rose softly over the terrace"),
      makeTimedLine("l7", 35_000, 42_000, "Hold the breath before the final chord"),
      makeTimedLine("l8", 42_000, 49_000, "श्री कृष्णा बांसुरी की गूँज रहे", "May the resonance of the flute linger"),
    ],
  },
  {
    id: "trk-yaman",
    title: "Raag Yaman (Evening Recital)",
    artist: "Meera Deshmukh",
    albumId: "alb-evening",
    albumTitle: "Evening Ragas · Live",
    durationMs: 312_000,
    paletteId: "cobalt",
    artworkGlyph: "YM",
    filePath: "/Music/EveningRagas/02-raag-yaman.flac",
    hasSidecarLrc: true,
    isLocal: true,
    explicit: false,
    lyrics: [
      makeTimedLine("y1", 1_500, 7_500, "Evening lamp flickers on monsoon stone"),
      makeTimedLine("y2", 7_500, 13_500, "साँझ ढली और सुरों ने राह ली", "Dusk settled and the notes found their path"),
      makeTimedLine("y3", 13_500, 20_000, "Every phrase breathes at its own pace"),
      makeTimedLine("y4", 20_000, 26_500, "नीरव आकाश में गूँजे यमन", "Yaman echoes across the still sky"),
      makeTimedLine("y5", 26_500, 33_000, "Slow cadence settling into midnight"),
    ],
  },
  {
    id: "trk-monsoon",
    title: "Monsoon Courtyard & Vinyl",
    artist: "Kabeer Rao",
    albumId: "alb-coastal",
    albumTitle: "Atlantic Rain Studies",
    durationMs: 218_000,
    paletteId: "atlantic",
    artworkGlyph: "MC",
    filePath: "/Music/AtlanticRain/03-monsoon-courtyard.opus",
    hasSidecarLrc: true,
    isLocal: true,
    explicit: false,
    lyrics: [
      makeTimedLine("m1", 1_000, 6_500, "Raindrops count the beats on copper roofs"),
      makeTimedLine("m2", 6_500, 12_500, "बारिश की बूँदें गीत लिखती हैं", "Drops of rain compose a song"),
      makeTimedLine("m3", 12_500, 18_500, "Coastal wind hums through open shutters"),
      makeTimedLine("m4", 18_500, 25_000, "Turn the dial to calm the room"),
    ],
  },
  {
    id: "trk-garnet",
    title: "Velvet Sleeve (Studio Master)",
    artist: "Nadia & The Quartet",
    albumId: "alb-sleeve",
    albumTitle: "Garnet Pressings",
    durationMs: 264_000,
    paletteId: "garnet",
    artworkGlyph: "VS",
    filePath: "/Music/GarnetPressings/04-velvet-sleeve.flac",
    hasSidecarLrc: false,
    isLocal: true,
    explicit: false,
    lyrics: [
      makeTimedLine("g1", 1_000, 7_000, "Paper jacket worn along the spine"),
      makeTimedLine("g2", 7_000, 13_000, "Needle settles softly in the lead-in groove"),
      makeTimedLine("g3", 13_000, 19_500, "Strings swell beneath warm brass"),
      makeTimedLine("g4", 19_500, 26_000, "Hold the harmony until the room glows"),
    ],
  },
  {
    id: "trk-forest",
    title: "Cedar Trail (Nocturne Tape)",
    artist: "Rohan Verma",
    albumId: "alb-subah",
    albumTitle: "सुबह — Dawn Sessions",
    durationMs: 205_000,
    paletteId: "olive",
    artworkGlyph: "CT",
    filePath: "/Music/DawnSessions/05-cedar-trail.flac",
    hasSidecarLrc: true,
    isLocal: true,
    explicit: false,
    lyrics: [
      makeTimedLine("f1", 1_000, 6_500, "Pine needles hush the midnight path"),
      makeTimedLine("f2", 6_500, 12_500, "जंगल की खामोशी में धुन बसी है", "A melody rests inside the forest quiet"),
      makeTimedLine("f3", 12_500, 19_000, "Acoustic guitar in open D tuning"),
    ],
  },
  {
    id: "trk-graphite",
    title: "Studio Reference No. 4",
    artist: "Preet Acoustic Lab",
    albumId: "alb-evening",
    albumTitle: "Evening Ragas · Live",
    durationMs: 194_000,
    paletteId: "graphite",
    artworkGlyph: "04",
    filePath: "/Music/EveningRagas/06-studio-ref-04.flac",
    hasSidecarLrc: false,
    isLocal: true,
    explicit: false,
    lyrics: [
      makeTimedLine("r1", 1_000, 6_500, "Clean transients at unity gain"),
      makeTimedLine("r2", 6_500, 12_500, "Four-times oversampled ceiling holds true"),
      makeTimedLine("r3", 12_500, 19_000, "Zero clipping on the final crescendo"),
    ],
  },
];

export const SAMPLE_COLLECTIONS: readonly CollectionFixture[] = [
  {
    id: "alb-subah",
    kind: "album",
    title: "सुबह — Dawn Sessions",
    subtitle: "Aarav & Ensemble · Local FLAC",
    year: "2026",
    paletteId: "terracotta",
    trackIds: ["trk-prabhat", "trk-forest"],
  },
  {
    id: "alb-evening",
    kind: "album",
    title: "Evening Ragas · Live",
    subtitle: "Meera Deshmukh · Studio Master",
    year: "2026",
    paletteId: "cobalt",
    trackIds: ["trk-yaman", "trk-graphite"],
  },
  {
    id: "alb-coastal",
    kind: "album",
    title: "Atlantic Rain Studies",
    subtitle: "Kabeer Rao · Local Opus",
    year: "2025",
    paletteId: "atlantic",
    trackIds: ["trk-monsoon", "trk-prabhat"],
  },
  {
    id: "alb-sleeve",
    kind: "album",
    title: "Garnet Pressings",
    subtitle: "Nadia & The Quartet · Vinyl Rip",
    year: "2025",
    paletteId: "garnet",
    trackIds: ["trk-garnet", "trk-yaman"],
  },
  {
    id: "pl-late-night",
    kind: "playlist",
    title: "Late Night Listening",
    subtitle: "Curated local + Hindi/English mix",
    year: "6 tracks",
    paletteId: "olive",
    trackIds: ["trk-prabhat", "trk-yaman", "trk-monsoon", "trk-garnet", "trk-forest", "trk-graphite"],
  },
  {
    id: "pl-devanagari",
    kind: "playlist",
    title: "संगीत और शब्द (Synced Lyrics)",
    subtitle: "Whole-word Devanagari lyric showcase",
    year: "4 tracks",
    paletteId: "terracotta",
    trackIds: ["trk-prabhat", "trk-yaman", "trk-monsoon", "trk-forest"],
  },
];

export const SAMPLE_FOLDERS: readonly LocalFolderFixture[] = [
  {
    id: "fld-flac",
    displayName: "FLAC Archive",
    location: "/Music/DawnSessions",
    state: "Ready",
    safStatus: "Persisted",
    trackCount: 48,
    playlistCount: 4,
    lrcCount: 42,
  },
  {
    id: "fld-live",
    displayName: "Live Recitals",
    location: "/Music/EveningRagas",
    state: "Ready",
    safStatus: "Persisted",
    trackCount: 27,
    playlistCount: 2,
    lrcCount: 19,
  },
];

export const SAMPLE_DOWNLOADS: readonly OfflineDownloadFixture[] = [
  {
    itemId: "dl-1",
    trackId: "trk-prabhat",
    title: "प्रभात की किरणें (Morning Rays)",
    artist: "Aarav & Ensemble",
    pool: "ExplicitlyRetained",
    state: "Available",
    downloadedBytes: 42_000_000,
    totalBytes: 42_000_000,
    hasPartFile: false,
    referencedInDb: true,
    ageHours: 4,
    lastAccessSeq: 10,
  },
  {
    itemId: "dl-2",
    trackId: "trk-yaman",
    title: "Raag Yaman (Evening Recital)",
    artist: "Meera Deshmukh",
    pool: "ExplicitlyRetained",
    state: "Paused",
    downloadedBytes: 24_500_000,
    totalBytes: 51_000_000,
    hasPartFile: true,
    referencedInDb: true,
    ageHours: 36, // >24h referenced .part MUST survive orphan sweep!
    lastAccessSeq: 12,
  },
  {
    itemId: "dl-3",
    trackId: "trk-monsoon",
    title: "Monsoon Courtyard & Vinyl",
    artist: "Kabeer Rao",
    pool: "EphemeralCache",
    state: "Available",
    downloadedBytes: 18_000_000,
    totalBytes: 18_000_000,
    hasPartFile: false,
    referencedInDb: true,
    ageHours: 6,
    lastAccessSeq: 4,
  },
  {
    itemId: "dl-4",
    trackId: "trk-garnet",
    title: "Velvet Sleeve (Studio Master)",
    artist: "Nadia & The Quartet",
    pool: "EphemeralCache",
    state: "Available",
    downloadedBytes: 22_000_000,
    totalBytes: 22_000_000,
    hasPartFile: false,
    referencedInDb: true,
    ageHours: 2,
    lastAccessSeq: 8,
  },
];

export const SAMPLE_BRAND_ACCOUNTS: readonly BrandAccountFixture[] = [
  {
    authUser: 0,
    pageId: "personal-default",
    displayName: "Primary Listener",
    handle: "@listener",
    isBrand: false,
  },
  {
    authUser: 1,
    pageId: "brand-studio-archive",
    displayName: "Preet Studio Archive",
    handle: "@preet-archive",
    isBrand: true,
  },
  {
    authUser: 2,
    pageId: "brand-offline-test",
    displayName: "Unreachable Brand (Rollback Demo)",
    handle: "@rollback-check",
    isBrand: true,
  },
];

export const SAMPLE_AUDIO_DEVICES: readonly AudioDeviceFixture[] = [
  {
    deviceId: "dev-headphones",
    name: "Studio Monitor Headphones (3.5mm)",
    kind: "headphones",
    boostOptIn: true,
  },
  {
    deviceId: "dev-speakers",
    name: "Built-in Laptop Speakers",
    kind: "speakers",
    boostOptIn: false,
  },
  {
    deviceId: "dev-bluetooth",
    name: "Travel Bluetooth Earbuds",
    kind: "bluetooth",
    boostOptIn: false,
  },
  {
    deviceId: "dev-dac",
    name: "USB-C Balanced DAC",
    kind: "dac",
    boostOptIn: true,
  },
];

export const SAMPLE_OPML_XML = `<?xml version="1.0" encoding="UTF-8"?>
<opml version="1.1">
  <body>
    <outline title="Classical Raga Archive" xmlUrl="https://www.youtube.com/feeds/videos.xml?channel_id=UC_RAGA_001" />
    <outline title="Indie Acoustic Sessions" xmlUrl="https://www.youtube.com/feeds/videos.xml?channel_id=UC_INDIE_002" />
    <outline title="Classical Raga Archive (Duplicate)" xmlUrl="https://www.youtube.com/feeds/videos.xml?channel_id=UC_RAGA_001" />
    <outline title="Vinyl Mastering Lab" xmlUrl="https://www.youtube.com/feeds/videos.xml?channel_id=UC_VINYL_003" />
  </body>
</opml>`;

export const SAMPLE_NEWPIPE_JSON = JSON.stringify(
  {
    app_version: "0.27.0",
    subscriptions: [
      { name: "Classical Raga Archive", url: "https://www.youtube.com/channel/UC_RAGA_001" },
      { name: "Live Tabla & Sitar", url: "https://www.youtube.com/channel/UC_TABLA_004" },
      { name: "Live Tabla & Sitar (Dup)", url: "https://www.youtube.com/channel/UC_TABLA_004" },
    ],
  },
  null,
  2,
);

export const SAMPLE_VIDEO_WATCH = {
  videoId: "vid-yaman-live-2026",
  title: "Raag Yaman — Live Acoustic Room Session (4K Reference)",
  channel: "Preet Acoustic Lab",
  durationMs: 540_000,
  captions: [
    "00:00 — Tanpura tuning & room ambience",
    "01:12 — Alap phrase in lower octave (मंद्र सप्तक)",
    "03:45 — Tabla enters in Teentaal (16 beats)",
  ],
  chapters: [
    { title: "Tuning & Room Tone", startMs: 0 },
    { title: "Alap & Jod", startMs: 72_000 },
    { title: "Vilambit Gat (Teentaal)", startMs: 225_000 },
    { title: "Drut Finale", startMs: 410_000 },
  ] as VideoChapterFixture[],
};

export function deriveSidecarLrcPath(audioPath: string): string {
  if (!audioPath) return "";
  const sep = Math.max(audioPath.lastIndexOf("/"), audioPath.lastIndexOf("\\"));
  const dot = audioPath.lastIndexOf(".");
  const stemEnd = dot > sep + 1 ? dot : audioPath.length;
  return `${audioPath.slice(0, stemEnd)}.lrc`;
}
