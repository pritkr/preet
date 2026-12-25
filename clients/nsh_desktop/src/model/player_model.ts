// Frozen Preet desktop v1 domain model.
// Zero "nsh" imports, zero raw color literals, zero character-level lyric splitting.

export type RouteId = "home" | "search" | "library" | "collection";
export type SidebarRouteId = "home" | "library";
export type OverlayLayer = "now_playing" | "queue" | "settings" | null;
export type RepeatMode = "off" | "all" | "one";
export type ThemePreference = "system" | "studio_dark" | "paper_light";
export type PlaybackStatus =
  | "idle"
  | "loading"
  | "buffering"
  | "playing"
  | "paused"
  | "ended"
  | "error";

export interface Track {
  videoId: string;
  title: string;
  artist: string;
  artistId?: string;
  album?: string;
  albumId?: string;
  durationSec?: number;
  artworkUrl?: string;
  isExplicit?: boolean;
}

export interface QueueEntry {
  readonly entryId: string;
  readonly track: Track;
  readonly source: "user" | "radio";
}

export interface QueueUndoToken {
  readonly tokenId: string;
  readonly queueGen: number;
  readonly expiresAtMs: number;
  readonly removedCount: number;
  readonly label: string;
}

export interface CollectionRef {
  browseId: string;
  kind: "album" | "playlist" | "artist";
  title: string;
  subtitle?: string;
  artworkUrl?: string;
}

export interface NavEntry {
  readonly id: string;
  readonly route: RouteId;
  readonly query?: string;
  readonly collection?: CollectionRef;
  readonly libraryTab?: "songs" | "albums" | "playlists";
  readonly scrollY: number;
}

export const NAV_ITEMS: readonly { readonly id: SidebarRouteId; readonly label: string }[] = [
  { id: "home", label: "Home" },
  { id: "library", label: "Library" },
];

export const MIN_VOLUME_PCT = 0;
export const MAX_VOLUME_PCT = 200;
export const UNITY_VOLUME_PCT = 100;
export const BOOST_SAFETY_THRESHOLD_PCT = 150;
export const UNITY_DETENT_PCT = 2;

export function clampVolumePct(volumePct: number): number {
  if (!Number.isFinite(volumePct)) return UNITY_VOLUME_PCT;
  if (volumePct < MIN_VOLUME_PCT) return MIN_VOLUME_PCT;
  if (volumePct > MAX_VOLUME_PCT) return MAX_VOLUME_PCT;
  return Math.round(volumePct);
}

export function applyUnityDetent(
  volumePct: number,
  detentPct: number = UNITY_DETENT_PCT,
): number {
  const clamped = clampVolumePct(volumePct);
  const windowPct = Number.isFinite(detentPct) && detentPct >= 0 ? detentPct : UNITY_DETENT_PCT;
  if (Math.abs(clamped - UNITY_VOLUME_PCT) <= windowPct) return UNITY_VOLUME_PCT;
  return clamped;
}

export function requiresBoostSafetyWarning(
  prevVolumePct: number,
  nextVolumePct: number,
  alreadyAcknowledged: boolean,
): boolean {
  if (alreadyAcknowledged) return false;
  const prev = clampVolumePct(prevVolumePct);
  const next = clampVolumePct(nextVolumePct);
  return prev <= BOOST_SAFETY_THRESHOLD_PCT && next > BOOST_SAFETY_THRESHOLD_PCT;
}

export function trackDurationMs(track: Track | null | undefined): number {
  if (!track || typeof track.durationSec !== "number" || !Number.isFinite(track.durationSec)) return 0;
  return Math.max(0, Math.round(track.durationSec * 1000));
}
