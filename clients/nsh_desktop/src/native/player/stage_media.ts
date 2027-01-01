// Preet desktop — pure helpers for the Now Playing stage media pane and transport readouts.
// Kept free of "nsh" / UI imports so bun test can exercise them headlessly.

export type StageMediaMode = "song" | "video";

/** Default media badge label for a stage mode. */
export function defaultMediaBadge(mode: StageMediaMode): "AUDIO" | "VIDEO" {
  return mode === "video" ? "VIDEO" : "AUDIO";
}

/** Trims optional badge text and collapses missing/blank input to an empty string. */
export function normalizeBadgeText(raw: string | undefined): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : "";
}

/** Clamps volume to whole percentages in 0..200, treating malformed input as 100. */
export function clampVolumePercent(volume: number): number {
  const numeric = typeof volume === "number" && Number.isFinite(volume) ? volume : 100;
  return Math.max(0, Math.min(200, Math.round(numeric)));
}

/** Compact volume readout for the stage transport bar. */
export function formatVolumeReadout(volume: number, muted: boolean): string {
  if (muted) return "Muted";
  return `${clampVolumePercent(volume)}%`;
}

/** True when the volume is actively boosted above 100% (not muted). */
export function isVolumeBoosted(volume: number, muted: boolean): boolean {
  if (muted) return false;
  if (typeof volume !== "number" || !Number.isFinite(volume)) return false;
  return volume > 100;
}
