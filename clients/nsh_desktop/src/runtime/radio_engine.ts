// Smart Radio / Autoplay diversity engine for Preet desktop v1.
// Pure, deterministic, zero node:* imports, zero Math.random(), zero external deps.

import type { Track } from "../model/player_model";

export const DEFAULT_MAX_CONSECUTIVE_ARTIST = 2;
export const DEFAULT_RADIO_LIMIT = 25;

const MAX_CONSECUTIVE_MOOD = 2;
const RECENT_TAIL_WINDOW = 10;

export interface RadioTrackMeta {
  readonly tempoBpm?: number;
  readonly mood?: string;
  readonly energy?: number;
  readonly sourceRank?: number;
}

export interface RadioCandidate extends Track, RadioTrackMeta {}

export interface RadioEngineOptions {
  readonly seedTrack?: RadioCandidate | null;
  readonly recentTracks?: readonly RadioCandidate[];
  readonly recentVideoIds?: readonly string[];
  readonly metadataByVideoId?: Readonly<Record<string, RadioTrackMeta>>;
  readonly maxConsecutiveArtist?: number;
  readonly limit?: number;
  readonly seed?: string | number;
  readonly excludeSeed?: boolean;
}

export interface RadioPlan {
  readonly tracks: readonly Track[];
  readonly seedUsed: string;
  readonly dedupedCount: number;
  readonly relaxedArtistRuleCount: number;
  readonly uniqueArtists: number;
  readonly uniqueMoods: number;
  readonly maxArtistRun: number;
}

function sanitizeVideoId(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function normalizeArtistKey(track: Pick<Track, "artist" | "artistId"> | null | undefined): string {
  if (!track || typeof track !== "object") return "";
  const artistId = typeof track.artistId === "string" ? track.artistId.trim().toLowerCase() : "";
  if (artistId !== "") return artistId;
  return typeof track.artist === "string" ? track.artist.trim().toLowerCase() : "";
}

export function normalizeMoodKey(mood: string | null | undefined): string {
  return typeof mood === "string" ? mood.trim().toLowerCase() : "";
}

function fnv1a32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function deriveRadioSeed(options: RadioEngineOptions, candidates: readonly RadioCandidate[]): string {
  const opts: RadioEngineOptions = options && typeof options === "object" ? options : {};
  const rawSeed = opts.seed;
  if (rawSeed !== undefined && rawSeed !== null) {
    const seedText = String(rawSeed);
    if (seedText.trim() !== "") return seedText;
  }

  const parts: string[] = [];
  const seedTrackId = sanitizeVideoId(opts.seedTrack?.videoId);
  if (seedTrackId !== "") parts.push("s:" + seedTrackId);

  const recentList = Array.isArray(opts.recentTracks) ? opts.recentTracks : [];
  const recentIds: string[] = [];
  for (let i = 0; i < recentList.length; i += 1) {
    const id = sanitizeVideoId(recentList[i]?.videoId);
    if (id !== "") recentIds.push(id);
  }
  const tail = recentIds.slice(-RECENT_TAIL_WINDOW);
  if (tail.length > 0) parts.push("r:" + tail.join(","));

  const candidateList = Array.isArray(candidates) ? candidates : [];
  const candidateIds: string[] = [];
  for (const candidate of candidateList) {
    const id = sanitizeVideoId(candidate?.videoId);
    if (id !== "") candidateIds.push(id);
  }
  candidateIds.sort();
  if (candidateIds.length > 0) parts.push("c:" + candidateIds.join(","));

  return parts.length > 0 ? parts.join("|") : "preet-radio";
}

interface ResolvedMeta {
  readonly tempoBpm: number | undefined;
  readonly energy: number | undefined;
  readonly sourceRank: number | undefined;
  readonly moodKey: string;
}

function normalizeEnergy(value: number): number {
  const scaled = value > 1 && value <= 100 ? value / 100 : value;
  if (scaled < 0) return 0;
  if (scaled > 1) return 1;
  return scaled;
}

function readMetaField(
  override: RadioTrackMeta | undefined,
  inline: RadioCandidate | undefined,
  key: "tempoBpm" | "energy" | "sourceRank",
): number | undefined {
  const overValue = override?.[key];
  if (isFiniteNumber(overValue)) return overValue;
  const inlineValue = inline?.[key];
  if (isFiniteNumber(inlineValue)) return inlineValue;
  return undefined;
}

function readMood(override: RadioTrackMeta | undefined, inline: RadioCandidate | undefined): string {
  const overMood = normalizeMoodKey(override?.mood);
  if (overMood !== "") return overMood;
  return normalizeMoodKey(inline?.mood);
}

function resolveMeta(
  track: RadioCandidate | null | undefined,
  metadataByVideoId: Readonly<Record<string, RadioTrackMeta>> | undefined,
): ResolvedMeta {
  const inline = track && typeof track === "object" ? track : undefined;
  const rawId = inline && typeof inline.videoId === "string" ? inline.videoId : "";
  const trimmedId = rawId.trim();
  let override: RadioTrackMeta | undefined;
  if (metadataByVideoId && typeof metadataByVideoId === "object") {
    if (trimmedId !== "" && Object.prototype.hasOwnProperty.call(metadataByVideoId, trimmedId)) {
      override = metadataByVideoId[trimmedId];
    } else if (rawId !== "" && Object.prototype.hasOwnProperty.call(metadataByVideoId, rawId)) {
      override = metadataByVideoId[rawId];
    }
  }
  const over = override && typeof override === "object" ? override : undefined;

  const tempoRaw = readMetaField(over, inline, "tempoBpm");
  const tempoBpm = tempoRaw !== undefined && tempoRaw > 0 ? tempoRaw : undefined;

  const energyRaw = readMetaField(over, inline, "energy");
  const energy = energyRaw !== undefined ? normalizeEnergy(energyRaw) : undefined;

  const sourceRank = readMetaField(over, inline, "sourceRank");

  return {
    tempoBpm,
    energy,
    sourceRank,
    moodKey: readMood(over, inline),
  };
}

type DurationBand = "" | "short" | "medium" | "long";

function durationBand(track: RadioCandidate): DurationBand {
  const duration = track.durationSec;
  if (!isFiniteNumber(duration) || duration <= 0) return "";
  if (duration < 180) return "short";
  if (duration > 300) return "long";
  return "medium";
}

function bandDistance(a: DurationBand, b: DurationBand): number {
  if (a === "" || b === "") return 0;
  if (a === b) return 0;
  if (a === "short" && b === "long") return 2;
  if (a === "long" && b === "short") return 2;
  return 1;
}

function cloneTrack(candidate: RadioCandidate, videoId: string): Track {
  const track: Track = {
    videoId,
    title: typeof candidate.title === "string" ? candidate.title : "",
    artist: typeof candidate.artist === "string" ? candidate.artist : "",
  };
  if (typeof candidate.artistId === "string" && candidate.artistId.trim() !== "") track.artistId = candidate.artistId;
  if (typeof candidate.album === "string") track.album = candidate.album;
  if (typeof candidate.albumId === "string") track.albumId = candidate.albumId;
  if (isFiniteNumber(candidate.durationSec)) track.durationSec = candidate.durationSec;
  if (typeof candidate.artworkUrl === "string") track.artworkUrl = candidate.artworkUrl;
  if (typeof candidate.isExplicit === "boolean") track.isExplicit = candidate.isExplicit;
  return track;
}

interface RankedEntry {
  readonly track: Track;
  readonly artistKey: string;
  readonly moodKey: string;
  readonly tempoBpm: number | undefined;
  readonly energy: number | undefined;
  readonly sourceRank: number | undefined;
  readonly band: DurationBand;
}

interface PickState {
  lastArtist: string;
  artistRun: number;
  lastMood: string;
  moodRun: number;
  lastTempo: number | undefined;
  lastEnergy: number | undefined;
  lastBand: DurationBand;
}

function initialPickState(
  options: RadioEngineOptions,
  metadataByVideoId: Readonly<Record<string, RadioTrackMeta>> | undefined,
): PickState {
  const state: PickState = {
    lastArtist: "",
    artistRun: 0,
    lastMood: "",
    moodRun: 0,
    lastTempo: undefined,
    lastEnergy: undefined,
    lastBand: "",
  };

  const recentList = Array.isArray(options.recentTracks) ? options.recentTracks : [];
  const recent: RadioCandidate[] = [];
  for (const item of recentList) {
    if (item && typeof item === "object") recent.push(item);
  }

  // Trailing artist streak from recent history.
  if (recent.length > 0) {
    const last = recent[recent.length - 1];
    const lastKey = normalizeArtistKey(last);
    if (lastKey !== "") {
      let count = 0;
      for (let i = recent.length - 1; i >= 0; i -= 1) {
        if (normalizeArtistKey(recent[i]) !== lastKey) break;
        count += 1;
      }
      state.lastArtist = lastKey;
      state.artistRun = count;
    }

    const lastMood = normalizeMoodKey(last?.mood);
    if (lastMood !== "") {
      let moodCount = 0;
      for (let i = recent.length - 1; i >= 0; i -= 1) {
        const meta = resolveMeta(recent[i], metadataByVideoId);
        if (meta.moodKey !== lastMood) break;
        moodCount += 1;
      }
      state.lastMood = lastMood;
      state.moodRun = moodCount;
    }
  }

  // Transition reference: last known tempo/energy/band from recent, then seed track.
  const reversal: Array<RadioCandidate | null | undefined> = [];
  for (let i = recent.length - 1; i >= 0; i -= 1) reversal.push(recent[i]);
  if (options.seedTrack && typeof options.seedTrack === "object") reversal.push(options.seedTrack);

  for (const item of reversal) {
    if (!item) continue;
    const meta = resolveMeta(item, metadataByVideoId);
    if (state.lastTempo === undefined && meta.tempoBpm !== undefined) state.lastTempo = meta.tempoBpm;
    if (state.lastEnergy === undefined && meta.energy !== undefined) state.lastEnergy = meta.energy;
    if (state.lastBand === "") {
      const band = durationBand(item);
      if (band !== "") state.lastBand = band;
    }
  }

  return state;
}

function isArtistBlocked(entry: RankedEntry, state: PickState, maxConsecutive: number): boolean {
  return entry.artistKey !== "" && entry.artistKey === state.lastArtist && state.artistRun >= maxConsecutive;
}

function isMoodBlocked(entry: RankedEntry, state: PickState): boolean {
  return entry.moodKey !== "" && entry.moodKey === state.lastMood && state.moodRun >= MAX_CONSECUTIVE_MOOD;
}

function scoreEntry(entry: RankedEntry, state: PickState, rng: () => number): number {
  let cost = 0;

  if (entry.tempoBpm !== undefined && state.lastTempo !== undefined) {
    const delta = Math.abs(entry.tempoBpm - state.lastTempo);
    cost += delta <= 20 ? delta * 0.01 : 0.2 + (delta - 20) * 0.05;
  } else if (entry.band !== "" && state.lastBand !== "") {
    cost += bandDistance(entry.band, state.lastBand) * 0.25;
  }

  if (entry.energy !== undefined && state.lastEnergy !== undefined) {
    cost += Math.abs(entry.energy - state.lastEnergy) * 1.5;
  }

  if (entry.sourceRank !== undefined) {
    cost -= 0.5 / (1 + Math.max(0, entry.sourceRank));
  }

  cost += rng() * 0.08;
  return cost;
}

function advanceState(state: PickState, entry: RankedEntry): void {
  if (entry.artistKey === "") {
    state.lastArtist = "";
    state.artistRun = 0;
  } else if (entry.artistKey === state.lastArtist) {
    state.artistRun += 1;
  } else {
    state.lastArtist = entry.artistKey;
    state.artistRun = 1;
  }

  if (entry.moodKey === "") {
    state.lastMood = "";
    state.moodRun = 0;
  } else if (entry.moodKey === state.lastMood) {
    state.moodRun += 1;
  } else {
    state.lastMood = entry.moodKey;
    state.moodRun = 1;
  }

  if (entry.tempoBpm !== undefined) state.lastTempo = entry.tempoBpm;
  if (entry.energy !== undefined) state.lastEnergy = entry.energy;
  if (entry.band !== "") state.lastBand = entry.band;
}

function emptyPlan(seedUsed: string): RadioPlan {
  return {
    tracks: [],
    seedUsed,
    dedupedCount: 0,
    relaxedArtistRuleCount: 0,
    uniqueArtists: 0,
    uniqueMoods: 0,
    maxArtistRun: 0,
  };
}

export function rankRadioCandidates(
  candidates: readonly RadioCandidate[],
  options?: RadioEngineOptions,
): RadioPlan {
  const opts: RadioEngineOptions = options && typeof options === "object" ? options : {};
  const candidateList = Array.isArray(candidates) ? candidates : [];
  const seedUsed = deriveRadioSeed(opts, candidateList);

  const rawLimit = opts.limit;
  const limit = isFiniteNumber(rawLimit) ? Math.floor(rawLimit) : DEFAULT_RADIO_LIMIT;
  if (limit <= 0) return emptyPlan(seedUsed);

  const rawMaxArtist = opts.maxConsecutiveArtist;
  const maxConsecutive = isFiniteNumber(rawMaxArtist)
    ? Math.max(1, Math.floor(rawMaxArtist))
    : DEFAULT_MAX_CONSECUTIVE_ARTIST;

  const metadataByVideoId = opts.metadataByVideoId;
  const excluded = new Set<string>();

  if (Array.isArray(opts.recentTracks)) {
    for (const item of opts.recentTracks) {
      const id = sanitizeVideoId(item?.videoId);
      if (id !== "") excluded.add(id);
    }
  }
  if (Array.isArray(opts.recentVideoIds)) {
    for (const raw of opts.recentVideoIds) {
      const id = sanitizeVideoId(raw);
      if (id !== "") excluded.add(id);
    }
  }
  const seedVideoId = sanitizeVideoId(opts.seedTrack?.videoId);
  if (opts.excludeSeed !== false && seedVideoId !== "") excluded.add(seedVideoId);

  const seen = new Set<string>();
  const entries: RankedEntry[] = [];
  let dedupedCount = 0;

  for (const candidate of candidateList) {
    if (!candidate || typeof candidate !== "object") {
      dedupedCount += 1;
      continue;
    }
    const videoId = sanitizeVideoId(candidate.videoId);
    if (videoId === "" || seen.has(videoId) || excluded.has(videoId)) {
      dedupedCount += 1;
      continue;
    }
    seen.add(videoId);

    const meta = resolveMeta(candidate, metadataByVideoId);
    entries.push({
      track: cloneTrack(candidate, videoId),
      artistKey: normalizeArtistKey(candidate),
      moodKey: meta.moodKey,
      tempoBpm: meta.tempoBpm,
      energy: meta.energy,
      sourceRank: meta.sourceRank,
      band: durationBand(candidate),
    });
  }

  const state = initialPickState(opts, metadataByVideoId);
  const rng = mulberry32(fnv1a32(seedUsed));
  const remaining = entries.slice();
  const picked: RankedEntry[] = [];
  let relaxedArtistRuleCount = 0;

  while (picked.length < limit && remaining.length > 0) {
    let allowed: RankedEntry[] = [];
    for (const entry of remaining) {
      if (!isArtistBlocked(entry, state, maxConsecutive)) allowed.push(entry);
    }
    if (allowed.length === 0) allowed = remaining.slice();

    let moodOk: RankedEntry[] = [];
    for (const entry of allowed) {
      if (!isMoodBlocked(entry, state)) moodOk.push(entry);
    }
    if (moodOk.length === 0) moodOk = allowed;

    const first = moodOk[0];
    if (!first) break;
    let bestEntry = first;
    let bestScore = scoreEntry(bestEntry, state, rng);
    for (let i = 1; i < moodOk.length; i += 1) {
      const entry = moodOk[i];
      if (!entry) continue;
      const score = scoreEntry(entry, state, rng);
      if (score < bestScore) {
        bestScore = score;
        bestEntry = entry;
      }
    }

    if (bestEntry.artistKey !== "" && bestEntry.artistKey === state.lastArtist && state.artistRun >= maxConsecutive) {
      relaxedArtistRuleCount += 1;
    }

    const removeIndex = remaining.indexOf(bestEntry);
    if (removeIndex >= 0) remaining.splice(removeIndex, 1);
    picked.push(bestEntry);
    advanceState(state, bestEntry);
  }

  const artists = new Set<string>();
  const moods = new Set<string>();
  let maxArtistRun = 0;
  let currentArtist = "";
  let currentRun = 0;

  for (const entry of picked) {
    if (entry.artistKey !== "") artists.add(entry.artistKey);
    if (entry.moodKey !== "") moods.add(entry.moodKey);

    if (entry.artistKey !== "" && entry.artistKey === currentArtist) {
      currentRun += 1;
    } else if (entry.artistKey !== "") {
      currentArtist = entry.artistKey;
      currentRun = 1;
    } else {
      currentArtist = "";
      currentRun = 0;
    }
    if (currentRun > maxArtistRun) maxArtistRun = currentRun;
  }

  return {
    tracks: picked.map((entry) => entry.track),
    seedUsed,
    dedupedCount,
    relaxedArtistRuleCount,
    uniqueArtists: artists.size,
    uniqueMoods: moods.size,
    maxArtistRun,
  };
}

export function pickNextAutoplayTrack(
  candidates: readonly RadioCandidate[],
  options?: RadioEngineOptions,
): Track | null {
  const plan = rankRadioCandidates(candidates, { ...(options ?? {}), limit: 1 });
  const first = plan.tracks[0];
  return first ?? null;
}
