// Pure local + YouTube duplicate detection & keep-best ranking for Preet's NSH desktop client.
// Zero "nsh" imports, zero "node:*" imports, zero raw color literals.

import type { LocalTrack } from "./local_track";
import type { Track } from "./player_model";

export const DEFAULT_DURATION_TOLERANCE_SEC = 3;

export type TrackSource = "local" | "youtube";

export type QualityTier =
  | "local_lossless"
  | "stream_lossless"
  | "local_lossy"
  | "stream_high"
  | "stream_standard"
  | "stream_low";

export type DuplicateDurationStatus = "within_tolerance" | "unknown";

export type DuplicateAction = "hide_stream" | "review_local" | "prefer_higher_quality";

export interface DedupeCandidate {
  readonly id: string;
  readonly source: TrackSource;
  readonly title: string;
  readonly artist: string;
  readonly durationSec?: number;
  /** File extension (e.g. ".flac") or codec/container name (e.g. "flac", "opus", "aac", "mp3", "wav"). */
  readonly format?: string;
  /** Audio bitrate in kbps if known. */
  readonly bitrateKbps?: number;
  /** Explicit lossless indicator if known. */
  readonly lossless?: boolean;
  /** Local file size in bytes if known. */
  readonly sizeBytes?: number;
  /** Optional sample rate in Hz (tie-breaker for same-tier tracks). */
  readonly sampleRateHz?: number;
  /** Optional bit depth (tie-breaker for lossless tracks). */
  readonly bitDepth?: number;
  readonly album?: string;
}

export interface QualityScore {
  readonly score: number;
  readonly tier: QualityTier;
  readonly lossless: boolean;
  readonly normalizedFormat: string;
  readonly effectiveBitrateKbps: number;
  readonly reasons: readonly string[];
}

export interface DuplicateMatch {
  readonly matched: boolean;
  readonly key: string;
  readonly durationStatus: DuplicateDurationStatus;
  readonly durationDeltaSec: number | null;
}

export interface DuplicateRecommendation {
  readonly candidate: DedupeCandidate;
  readonly quality: QualityScore;
  readonly action: DuplicateAction;
  readonly durationDeltaSec: number | null;
  readonly durationStatus: DuplicateDurationStatus;
}

export interface DuplicateGroup {
  readonly key: string;
  readonly normalizedTitle: string;
  readonly normalizedArtist: string;
  readonly keep: DedupeCandidate;
  readonly keepQuality: QualityScore;
  readonly duplicates: readonly DuplicateRecommendation[];
  readonly durationStatus: DuplicateDurationStatus;
}

export interface DedupeOptions {
  /** Maximum allowed duration difference in seconds (inclusive). Defaults to 3. */
  readonly durationToleranceSec?: number;
  /** When true, pairs where either track lacks durationSec will NOT match. Defaults to false. */
  readonly requireDurationMatch?: boolean;
  /** When true, also consider YouTube-vs-YouTube and local-vs-local duplicates. Defaults to true. */
  readonly includeSameSource?: boolean;
}

export interface DedupeResult {
  readonly groups: readonly DuplicateGroup[];
  readonly kept: readonly DedupeCandidate[];
  readonly duplicateIds: readonly string[];
  readonly totalInput: number;
}

const LOSSLESS_FORMATS = new Set(["flac", "wav", "alac", "aiff", "aif", "ape", "wv"]);

const FORMAT_DEFAULT_BITRATE_KBPS: Readonly<Record<string, number>> = {
  flac: 900,
  wav: 1411,
  alac: 900,
  aiff: 1411,
  aif: 1411,
  ape: 850,
  wv: 850,
  opus: 160,
  m4a: 256,
  aac: 192,
  mp4: 192,
  ogg: 192,
  vorbis: 192,
  webm: 160,
  mp3: 192,
};

const FORMAT_BONUS: Readonly<Record<string, number>> = {
  flac: 60,
  alac: 55,
  wav: 50,
  aiff: 45,
  aif: 45,
  wv: 40,
  ape: 35,
  opus: 20,
  m4a: 15,
  aac: 15,
  mp4: 12,
  ogg: 12,
  vorbis: 12,
  webm: 10,
  mp3: 5,
};

const UNKNOWN_ARTIST = "unknown artist";
const TOPIC_SUFFIX_RE = /\s*[-–—]\s*topic\s*$/i;
const ARTIST_SEPARATOR_RE = /\s*(?:,|&|\/|\bx\b|\bfeat\.?|\bft\.?|\bfeaturing|\band\b)\s*/gi;

// Parenthetical / bracketed noise tokens stripped ONLY when the entire tag matches.
// Meaningful qualifiers like Live, Acoustic, Remix, Instrumental, Slowed, Sped Up,
// Cover, Demo, Unplugged, Karaoke, Lo-fi are intentionally NOT in this list.
const NOISE_TAG_INNER = [
  "official\\s+(?:music\\s+|lyric(?:al)?\\s+|audio\\s+|full\\s+)?video",
  "official\\s+(?:music\\s+)?audio",
  "official\\s+visuali[sz]er",
  "official\\s+song",
  "official\\s+track",
  "official\\s+release",
  "official\\s+mv",
  "official",
  "music\\s+video",
  "lyric(?:al)?\\s+video",
  "lyrics?",
  "lyrical",
  "visuali[sz]er",
  "audio(?:\\s+only)?",
  "full\\s+(?:video(?:\\s+song)?|song|audio|track|mp3)",
  "video\\s+song",
  "video",
  "m\\s*\\/\\s*v",
  "mv",
  "hd",
  "hq",
  "uhd",
  "4k(?:\\s+(?:video|remaster(?:ed)?|hd))?",
  "1080p",
  "720p",
  "320\\s*kbps",
  "explicit",
  "clean(?:\\s+version)?",
  "original\\s+mix",
  "album\\s+version",
  "studio\\s+version",
  "radio\\s+edit",
  "single\\s+version",
  "web",
  "rip",
  "prod\\.?\\s+by\\s+[^)\\]]+",
  "feat\\.?\\s+[^)\\]]+",
  "ft\\.?\\s+[^)\\]]+",
  "featuring\\s+[^)\\]]+",
].join("|");

const BRACKETED_NOISE_RE = new RegExp(`\\s*[\\(\\[]\\s*(?:${NOISE_TAG_INNER})\\s*[\\)\\]]`, "giu");

const TRAILING_SEPARATOR_NOISE_RE = new RegExp(
  `\\s*(?:\\||[-–—])\\s*(?:${NOISE_TAG_INNER})\\s*$`,
  "iu",
);

const INLINE_FEAT_SUFFIX_RE = /\s+(?:feat\.?|ft\.?|featuring)\s+.+$/iu;

const NON_ALNUM_UNICODE_RE = /[^\p{L}\p{M}\p{N}\s]+/gu;
const MULTI_SPACE_RE = /\s+/g;

function normalizeWhitespaceAndPunct(input: string): string {
  return input
    .normalize("NFKC")
    .toLowerCase()
    .replace(NON_ALNUM_UNICODE_RE, " ")
    .replace(MULTI_SPACE_RE, " ")
    .trim();
}

export function normalizeFormat(format: string | undefined): string {
  if (typeof format !== "string") return "";
  const trimmed = format.trim().toLowerCase().replace(/^\./, "");
  if (trimmed.length === 0) return "";
  // Handle MIME-style strings like "audio/mp4; codecs=opus" or "audio/flac"
  const slashIdx = trimmed.indexOf("/");
  if (slashIdx >= 0) {
    const semiIdx = trimmed.indexOf(";", slashIdx);
    const subtype = (semiIdx >= 0 ? trimmed.slice(slashIdx + 1, semiIdx) : trimmed.slice(slashIdx + 1)).trim();
    if (trimmed.includes("opus")) return "opus";
    if (subtype === "mpeg") return "mp3";
    if (subtype === "x-flac") return "flac";
    if (subtype === "x-wav" || subtype === "wave") return "wav";
    if (subtype === "x-m4a") return "m4a";
    return subtype;
  }
  return trimmed;
}

export function normalizeTrackTitle(rawTitle: string): string {
  if (typeof rawTitle !== "string") return "";
  let value = rawTitle.normalize("NFKC").trim();
  if (value.length === 0) return "";

  // Strip repeated bracketed noise tags and trailing "| Official Video" style suffixes.
  let previous = "";
  while (value !== previous) {
    previous = value;
    value = value.replace(BRACKETED_NOISE_RE, " ");
    value = value.replace(TRAILING_SEPARATOR_NOISE_RE, " ");
    value = value.trim();
  }

  value = value.replace(INLINE_FEAT_SUFFIX_RE, " ");
  return normalizeWhitespaceAndPunct(value);
}

export function normalizeArtistName(rawArtist: string): string {
  if (typeof rawArtist !== "string") return "";
  let value = rawArtist.normalize("NFKC").trim();
  if (value.length === 0) return "";

  value = value.replace(TOPIC_SUFFIX_RE, "").trim();
  if (value.toLowerCase() === UNKNOWN_ARTIST) return "";

  // Extract primary artist before collaboration separators so "Arijit Singh & Shreya Ghoshal"
  // and "Arijit Singh feat. Shreya Ghoshal" normalize consistently.
  const parts = value
    .split(ARTIST_SEPARATOR_RE)
    .map((part) => normalizeWhitespaceAndPunct(part))
    .filter((part) => part.length > 0 && part !== UNKNOWN_ARTIST);

  if (parts.length === 0) return "";
  return parts[0];
}

function splitEmbeddedArtistTitle(title: string, artist: string): { title: string; artist: string } {
  const normalizedArtist = normalizeArtistName(artist);
  if (normalizedArtist.length > 0) {
    // Strip leading "Artist - " if repeated in YouTube video titles.
    const dashIdx = title.indexOf(" - ");
    if (dashIdx > 0) {
      const prefix = normalizeArtistName(title.slice(0, dashIdx));
      const rest = title.slice(dashIdx + 3).trim();
      if (prefix.length > 0 && prefix === normalizedArtist && rest.length > 0) {
        return { artist, title: rest };
      }
    }
    return { artist, title };
  }

  const dashIdx = title.indexOf(" - ");
  if (dashIdx > 0) {
    const candidateArtist = title.slice(0, dashIdx).trim();
    const candidateTitle = title.slice(dashIdx + 3).trim();
    if (candidateArtist.length > 0 && candidateTitle.length > 0) {
      return { artist: candidateArtist, title: candidateTitle };
    }
  }
  return { artist, title };
}

export function getNormalizedIdentity(candidate: Pick<DedupeCandidate, "title" | "artist">): {
  title: string;
  artist: string;
  key: string;
} {
  const rawTitle = (candidate as { readonly title?: unknown } | null | undefined)?.title;
  const rawArtist = (candidate as { readonly artist?: unknown } | null | undefined)?.artist;
  const resolved = splitEmbeddedArtistTitle(
    typeof rawTitle === "string" ? rawTitle : "",
    typeof rawArtist === "string" ? rawArtist : "",
  );
  const title = normalizeTrackTitle(resolved.title);
  const artist = normalizeArtistName(resolved.artist);
  const key = `${artist}\u0000${title}`;
  return { title, artist, key };
}

export function buildDedupeKey(candidate: Pick<DedupeCandidate, "title" | "artist">): string {
  return getNormalizedIdentity(candidate).key;
}

function isValidDuration(value: number | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function sanitizeTolerance(raw: number | undefined): number {
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0) {
    return DEFAULT_DURATION_TOLERANCE_SEC;
  }
  return raw;
}

export function isDuplicatePair(
  a: DedupeCandidate,
  b: DedupeCandidate,
  options: DedupeOptions = {},
): DuplicateMatch {
  if (!a || typeof a !== "object" || !b || typeof b !== "object") {
    return { matched: false, key: "", durationStatus: "unknown", durationDeltaSec: null };
  }

  const identityA = getNormalizedIdentity(a);
  const identityB = getNormalizedIdentity(b);

  if (identityA.title.length === 0 || identityB.title.length === 0) {
    return { matched: false, key: identityA.key, durationStatus: "unknown", durationDeltaSec: null };
  }

  if (options.includeSameSource === false && a.source === b.source) {
    return { matched: false, key: identityA.key, durationStatus: "unknown", durationDeltaSec: null };
  }

  if (identityA.title !== identityB.title || identityA.artist !== identityB.artist) {
    return { matched: false, key: identityA.key, durationStatus: "unknown", durationDeltaSec: null };
  }

  const toleranceSec = sanitizeTolerance(options.durationToleranceSec);
  const hasA = isValidDuration(a.durationSec);
  const hasB = isValidDuration(b.durationSec);

  if (hasA && hasB) {
    const delta = Math.abs(a.durationSec - b.durationSec);
    return {
      matched: delta <= toleranceSec,
      key: identityA.key,
      durationStatus: "within_tolerance",
      durationDeltaSec: delta,
    };
  }

  if (options.requireDurationMatch) {
    return { matched: false, key: identityA.key, durationStatus: "unknown", durationDeltaSec: null };
  }

  return { matched: true, key: identityA.key, durationStatus: "unknown", durationDeltaSec: null };
}

function resolveLossless(candidate: DedupeCandidate, normalizedFormat: string): boolean {
  if (candidate.lossless === true) return true;
  if (candidate.lossless === false) return false;
  return LOSSLESS_FORMATS.has(normalizedFormat);
}

function resolveEffectiveBitrate(candidate: DedupeCandidate, normalizedFormat: string): number {
  if (typeof candidate.bitrateKbps === "number" && Number.isFinite(candidate.bitrateKbps) && candidate.bitrateKbps > 0) {
    return candidate.bitrateKbps;
  }
  return FORMAT_DEFAULT_BITRATE_KBPS[normalizedFormat] ?? 0;
}

export function scoreCandidate(candidate: DedupeCandidate): QualityScore {
  const normalizedFormat = normalizeFormat(candidate.format);
  const lossless = resolveLossless(candidate, normalizedFormat);
  const effectiveBitrateKbps = resolveEffectiveBitrate(candidate, normalizedFormat);
  const formatBonus = FORMAT_BONUS[normalizedFormat] ?? 0;
  const reasons: string[] = [];

  let tier: QualityTier;
  let baseScore: number;

  if (candidate.source === "local" && lossless) {
    tier = "local_lossless";
    baseScore = 60_000;
    reasons.push("local lossless file");
  } else if (candidate.source === "youtube" && lossless) {
    tier = "stream_lossless";
    baseScore = 50_000;
    reasons.push("lossless stream");
  } else if (candidate.source === "local") {
    tier = "local_lossy";
    baseScore = 40_000;
    reasons.push("local offline file");
  } else if (effectiveBitrateKbps >= 160) {
    tier = "stream_high";
    baseScore = 30_000;
    reasons.push("high-bitrate stream");
  } else if (effectiveBitrateKbps >= 96 || effectiveBitrateKbps === 0) {
    tier = "stream_standard";
    baseScore = 20_000;
    reasons.push("standard stream");
  } else {
    tier = "stream_low";
    baseScore = 10_000;
    reasons.push("low-bitrate stream");
  }

  if (normalizedFormat.length > 0) {
    reasons.push(`format:${normalizedFormat}`);
  }
  if (effectiveBitrateKbps > 0) {
    reasons.push(`${Math.round(effectiveBitrateKbps)}kbps`);
  }

  // Clamp secondary components so they never cross tier boundaries.
  const bitratePart = Math.min(effectiveBitrateKbps, 5_000);
  const bitDepthPart =
    typeof candidate.bitDepth === "number" && Number.isFinite(candidate.bitDepth) && candidate.bitDepth > 0
      ? Math.min(candidate.bitDepth, 64) * 4
      : 0;
  const sampleRatePart =
    typeof candidate.sampleRateHz === "number" && Number.isFinite(candidate.sampleRateHz) && candidate.sampleRateHz > 0
      ? Math.min(candidate.sampleRateHz / 1000, 384)
      : 0;
  const sizePart =
    typeof candidate.sizeBytes === "number" && Number.isFinite(candidate.sizeBytes) && candidate.sizeBytes > 0
      ? Math.min(candidate.sizeBytes / (1024 * 1024), 500) * 0.1
      : 0;

  const score = Math.round((baseScore + bitratePart + formatBonus + bitDepthPart + sampleRatePart + sizePart) * 100) / 100;

  return {
    score,
    tier,
    lossless,
    normalizedFormat,
    effectiveBitrateKbps,
    reasons,
  };
}

export function rankDuplicateCandidates(candidates: readonly DedupeCandidate[]): DedupeCandidate[] {
  return [...candidates].sort((a, b) => {
    const scoreA = scoreCandidate(a).score;
    const scoreB = scoreCandidate(b).score;
    if (scoreA !== scoreB) return scoreB - scoreA;
    if (a.id < b.id) return -1;
    if (a.id > b.id) return 1;
    return 0;
  });
}

function chooseAction(keep: DedupeCandidate, duplicate: DedupeCandidate): DuplicateAction {
  if (duplicate.source === "youtube" && keep.source === "local") return "hide_stream";
  if (duplicate.source === "local" && keep.source === "local") return "review_local";
  return "prefer_higher_quality";
}

export function findDuplicateGroups(
  candidates: readonly DedupeCandidate[],
  options: DedupeOptions = {},
): DuplicateGroup[] {
  const toleranceSec = sanitizeTolerance(options.durationToleranceSec);
  const buckets = new Map<string, Array<{ candidate: DedupeCandidate; title: string; artist: string }>>();

  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== "object") continue;
    const identity = getNormalizedIdentity(candidate);
    if (identity.title.length === 0) continue;
    let bucket = buckets.get(identity.key);
    if (!bucket) {
      bucket = [];
      buckets.set(identity.key, bucket);
    }
    bucket.push({ candidate, title: identity.title, artist: identity.artist });
  }

  const groups: DuplicateGroup[] = [];

  for (const [key, items] of buckets.entries()) {
    if (items.length < 2) continue;

    // Sort known durations ascending before clustering against a cluster anchor so
    // distant durations (e.g. 180s, 183s, 186s) do not chain past tolerance.
    const sorted = [...items].sort((a, b) => {
      const durA = isValidDuration(a.candidate.durationSec) ? a.candidate.durationSec : Number.POSITIVE_INFINITY;
      const durB = isValidDuration(b.candidate.durationSec) ? b.candidate.durationSec : Number.POSITIVE_INFINITY;
      if (durA !== durB) return durA - durB;
      if (a.candidate.id < b.candidate.id) return -1;
      if (a.candidate.id > b.candidate.id) return 1;
      return 0;
    });

    const clusters: Array<{
      anchor: DedupeCandidate;
      members: DedupeCandidate[];
      title: string;
      artist: string;
    }> = [];

    for (const item of sorted) {
      let placed = false;
      for (const cluster of clusters) {
        const match = isDuplicatePair(cluster.anchor, item.candidate, {
          ...options,
          durationToleranceSec: toleranceSec,
        });
        if (match.matched) {
          cluster.members.push(item.candidate);
          placed = true;
          break;
        }
      }
      if (!placed) {
        clusters.push({
          anchor: item.candidate,
          members: [item.candidate],
          title: item.title,
          artist: item.artist,
        });
      }
    }

    for (const cluster of clusters) {
      if (cluster.members.length < 2) continue;
      if (options.includeSameSource === false) {
        const hasLocal = cluster.members.some((m) => m.source === "local");
        const hasYoutube = cluster.members.some((m) => m.source === "youtube");
        if (!hasLocal || !hasYoutube) continue;
      }

      const ranked = rankDuplicateCandidates(cluster.members);
      const keep = ranked[0];
      const keepQuality = scoreCandidate(keep);
      const hasKeepDuration = isValidDuration(keep.durationSec);

      let anyUnknownDuration = false;
      const duplicates: DuplicateRecommendation[] = ranked.slice(1).map((dup) => {
        const hasDupDuration = isValidDuration(dup.durationSec);
        const durationStatus: DuplicateDurationStatus =
          hasKeepDuration && hasDupDuration ? "within_tolerance" : "unknown";
        if (durationStatus === "unknown") anyUnknownDuration = true;
        const durationDeltaSec =
          hasKeepDuration && hasDupDuration ? Math.abs(keep.durationSec - dup.durationSec) : null;

        return {
          candidate: dup,
          quality: scoreCandidate(dup),
          action: chooseAction(keep, dup),
          durationDeltaSec,
          durationStatus,
        };
      });

      groups.push({
        key,
        normalizedTitle: cluster.title,
        normalizedArtist: cluster.artist,
        keep,
        keepQuality,
        duplicates,
        durationStatus: anyUnknownDuration ? "unknown" : "within_tolerance",
      });
    }
  }

  return groups.sort((a, b) => {
    if (a.normalizedArtist !== b.normalizedArtist) return a.normalizedArtist < b.normalizedArtist ? -1 : 1;
    if (a.normalizedTitle !== b.normalizedTitle) return a.normalizedTitle < b.normalizedTitle ? -1 : 1;
    if (a.keep.id < b.keep.id) return -1;
    if (a.keep.id > b.keep.id) return 1;
    return 0;
  });
}

export function dedupeTracks(
  candidates: readonly DedupeCandidate[],
  options: DedupeOptions = {},
): DedupeResult {
  const groups = findDuplicateGroups(candidates, options);
  const duplicateIdSet = new Set<string>();
  const duplicateCandidates = new Set<DedupeCandidate>();
  for (const group of groups) {
    for (const dup of group.duplicates) {
      duplicateIdSet.add(dup.candidate.id);
      if (dup.candidate !== group.keep) {
        duplicateCandidates.add(dup.candidate);
      }
    }
  }

  const kept = candidates.filter((candidate) => !duplicateCandidates.has(candidate));
  return {
    groups,
    kept,
    duplicateIds: [...duplicateIdSet],
    totalInput: candidates.length,
  };
}

export function fromLocalTrack(
  local: LocalTrack,
  extra: Pick<DedupeCandidate, "durationSec" | "bitrateKbps" | "lossless" | "sampleRateHz" | "bitDepth"> = {},
): DedupeCandidate {
  return {
    id: local.id,
    source: "local",
    title: local.title,
    artist: local.artist,
    album: local.album,
    format: local.extension,
    sizeBytes: local.sizeBytes,
    ...extra,
  };
}

export function fromPlaybackTrack(
  track: Track,
  source: TrackSource = "youtube",
  extra: Pick<DedupeCandidate, "durationSec" | "format" | "bitrateKbps" | "lossless" | "sampleRateHz" | "bitDepth"> = {},
): DedupeCandidate {
  return {
    id: track.videoId,
    source,
    title: track.title,
    artist: track.artist,
    album: track.album,
    ...extra,
  };
}
