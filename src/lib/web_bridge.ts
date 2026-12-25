/**
 * Pure bridge helpers connecting Preet's canonical state & theme engines
 * (`clients/nsh_desktop/src/state.ts` & `themes.ts`) to the React web shell.
 */

import type {
  CollectionFixture,
  TrackFixture,
} from "../../clients/nsh_desktop/src/fixtures";
import type {
  AppState,
  RouteId,
  SearchScope,
} from "../../clients/nsh_desktop/src/state";
import {
  EDITORIAL_PALETTES,
  type EditorialPaletteId,
  type ResolvedTheme,
} from "../../clients/nsh_desktop/src/themes";

export interface PreetCssVariableMap {
  [key: string]: string;
}

/**
 * Converts a canonical `ResolvedTheme` into semantic CSS custom properties.
 * Ensures zero raw hex literals appear in any React screen or control.
 */
export function buildThemeCssVariables(resolved: ResolvedTheme): PreetCssVariableMap {
  const { tokens, glass } = resolved;
  const sidebarBlur = glass.Sidebar.frostActive ? `${glass.Sidebar.blurDp}px` : "0px";
  const topbarBlur = glass.TopBar.frostActive ? `${glass.TopBar.blurDp}px` : "0px";
  const dockBlur = glass.Dock.frostActive ? `${glass.Dock.blurDp}px` : "0px";
  const queueBlur = glass.Queue.frostActive ? `${glass.Queue.blurDp}px` : "0px";
  const sheetBlur = glass.Sheet.frostActive ? `${glass.Sheet.blurDp}px` : "0px";

  return {
    "--preet-foundation": tokens.foundation,
    "--preet-surface": tokens.surface,
    "--preet-elevated": tokens.elevated,
    "--preet-card": tokens.card,
    "--preet-popover": tokens.popover,
    "--preet-border": tokens.border,
    "--preet-input": tokens.input,
    "--preet-accent": tokens.accent_vivid,
    "--preet-on-accent": tokens.on_accent,
    "--preet-focus": tokens.focus,
    "--preet-active-ink": tokens.active_ink,
    "--preet-ink-active": tokens.ink_active,
    "--preet-ink-near": tokens.ink_near,
    "--preet-ink-middle": tokens.ink_middle,
    "--preet-ink-distant": tokens.ink_distant,
    "--preet-destructive": tokens.destructive,
    "--preet-status-ok": tokens.status_ok,
    "--preet-status-warning": tokens.status_warning,
    "--preet-ambient-primary": tokens.ambient_primary,
    "--preet-ambient-secondary": tokens.ambient_secondary,
    "--preet-hairline-top": tokens.hairline_top,
    "--preet-backdrop-browse": resolved.ambientBackdrop,
    "--preet-backdrop-immersive": resolved.immersiveBackdrop,
    "--preet-glass-sidebar-bg": glass.Sidebar.backgroundColor,
    "--preet-glass-sidebar-blur": sidebarBlur,
    "--preet-glass-topbar-bg": glass.TopBar.backgroundColor,
    "--preet-glass-topbar-blur": topbarBlur,
    "--preet-glass-dock-bg": glass.Dock.backgroundColor,
    "--preet-glass-dock-blur": dockBlur,
    "--preet-glass-queue-bg": glass.Queue.backgroundColor,
    "--preet-glass-queue-blur": queueBlur,
    "--preet-glass-sheet-bg": glass.Sheet.backgroundColor,
    "--preet-glass-sheet-blur": sheetBlur,
  };
}

/**
 * Generates an editorial artwork swatch gradient strictly from Preet's locked
 * `EDITORIAL_PALETTES` table — zero ad-hoc color literals.
 */
export function buildArtworkGradient(
  paletteId: EditorialPaletteId,
  polarity: "dark" | "light",
): { background: string; textColor: string; accentColor: string } {
  const scheme = EDITORIAL_PALETTES[paletteId][polarity];
  return {
    background: `linear-gradient(140deg, ${scheme.kawarp_seeds.top_left} 0%, ${scheme.kawarp_seeds.top_right} 48%, ${scheme.kawarp_seeds.bottom_right} 100%)`,
    textColor: scheme.ink_active,
    accentColor: scheme.accent_vivid,
  };
}

export interface LocalSearchResults {
  tracks: TrackFixture[];
  collections: CollectionFixture[];
  lyricHits: Array<{ track: TrackFixture; lineText: string; startMs: number }>;
  artists: string[];
}

/**
 * Deterministic instant local search across tracks, collections, artists, and
 * Devanagari/English lyric lines.
 */
export function filterLocalLibrary(
  state: Pick<AppState, "tracks" | "collections">,
  query: string,
  scope: SearchScope,
): LocalSearchResults {
  const q = query.trim().toLowerCase();
  if (!q) {
    const uniqueArtists = Array.from(new Set(state.tracks.map((t) => t.artist)));
    return {
      tracks: state.tracks,
      collections: state.collections,
      lyricHits: [],
      artists: uniqueArtists,
    };
  }

  const tracks =
    scope === "all" || scope === "tracks"
      ? state.tracks.filter(
          (t) =>
            t.title.toLowerCase().includes(q) ||
            t.artist.toLowerCase().includes(q) ||
            t.albumTitle.toLowerCase().includes(q),
        )
      : [];

  const collections =
    scope === "all" || scope === "albums"
      ? state.collections.filter(
          (c) =>
            c.title.toLowerCase().includes(q) ||
            c.subtitle.toLowerCase().includes(q),
        )
      : [];

  const artists =
    scope === "all" || scope === "artists"
      ? Array.from(
          new Set(
            state.tracks
              .map((t) => t.artist)
              .filter((artist) => artist.toLowerCase().includes(q)),
          ),
        )
      : [];

  const lyricHits: Array<{ track: TrackFixture; lineText: string; startMs: number }> = [];
  if (scope === "all" || scope === "lyrics") {
    for (const track of state.tracks) {
      for (const line of track.lyrics) {
        if (
          line.text.toLowerCase().includes(q) ||
          (line.translation && line.translation.toLowerCase().includes(q))
        ) {
          lyricHits.push({ track, lineText: line.text, startMs: line.startMs });
        }
      }
    }
  }

  return { tracks, collections, lyricHits, artists };
}

export interface NavItemSpec {
  id: RouteId;
  label: string;
  shortcut?: string;
}

export const WEB_NAV_ITEMS: readonly NavItemSpec[] = [
  { id: "home", label: "Home" },
  { id: "search", label: "Search" },
  { id: "library", label: "Library" },
  { id: "now_playing", label: "Now Playing" },
  { id: "lyrics", label: "Lyrics", shortcut: "L" },
  { id: "offline", label: "Offline" },
  { id: "video_watch", label: "Video Watch" },
  { id: "themes", label: "Themes" },
  { id: "settings", label: "Settings" },
] as const;

export function countOfflineStorage(
  downloads: AppState["downloads"],
  quotaLimitBytes: number,
): {
  usedBytes: number;
  retainedBytes: number;
  ephemeralBytes: number;
  usedPct: number;
} {
  let retainedBytes = 0;
  let ephemeralBytes = 0;
  for (const item of downloads) {
    if (item.pool === "ExplicitlyRetained") {
      retainedBytes += item.totalBytes;
    } else {
      ephemeralBytes += item.totalBytes;
    }
  }
  const usedBytes = retainedBytes + ephemeralBytes;
  const usedPct =
    quotaLimitBytes > 0 ? Math.min(100, Math.round((usedBytes / quotaLimitBytes) * 100)) : 0;
  return { usedBytes, retainedBytes, ephemeralBytes, usedPct };
}
