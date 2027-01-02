// Pure, throw-free artwork URL upgrader for Now Playing and hero surfaces.
// Upgrades Google/YouTube CDN thumbnails to the highest quality with a safe fallback URL.
// Strictly https: only; zero secrets, zero raw hex, zero platform imports.

export interface UpgradedArtwork {
  readonly primary: string;
  readonly fallback: string | null;
}

const GOOGLE_ART_HOSTS = new Set<string>([
  "lh3.googleusercontent.com",
  "lh4.googleusercontent.com",
  "lh5.googleusercontent.com",
  "lh6.googleusercontent.com",
  "yt3.ggpht.com",
  "yt3.googleusercontent.com",
]);

const YTIMG_HOSTS = new Set<string>(["i.ytimg.com", "i9.ytimg.com"]);

const WH_PARAM_RE = /=w\d+-h\d+[^/?#]*$/;
const S_PARAM_RE = /=s\d+[^/?#]*$/;
const YTIMG_THUMB_RE = /^(\/vi(?:_webp)?\/[A-Za-z0-9_-]{11}\/)(default|mqdefault|hqdefault|sddefault)\.(jpg|webp)$/;

function clampSize(raw: number): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return 1200;
  return Math.max(64, Math.min(1600, Math.round(raw)));
}

/**
 * Returns the highest-quality safe HTTPS artwork URL for `rawUrl` along with an
 * optional fallback URL (the original HTTPS URL) to use if the upgraded asset 404s.
 * Never throws; rejects non-HTTPS and malformed URLs.
 */
export function upgradeArtworkUrl(rawUrl: string | null | undefined, size = 1200): UpgradedArtwork {
  if (typeof rawUrl !== "string") return { primary: "", fallback: null };
  const trimmed = rawUrl.trim();
  if (!trimmed) return { primary: "", fallback: null };

  const normalized = trimmed.startsWith("//") ? `https:${trimmed}` : trimmed;
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    return { primary: "", fallback: null };
  }

  if (parsed.protocol !== "https:") {
    return { primary: "", fallback: null };
  }

  const original = parsed.toString();
  const host = parsed.hostname.toLowerCase();
  const s = clampSize(size);

  if (GOOGLE_ART_HOSTS.has(host)) {
    const pathname = parsed.pathname;
    let upgradedPath: string | null = null;
    if (WH_PARAM_RE.test(pathname)) {
      upgradedPath = pathname.replace(WH_PARAM_RE, `=w${s}-h${s}-l90-rj`);
    } else if (S_PARAM_RE.test(pathname)) {
      upgradedPath = pathname.replace(S_PARAM_RE, `=s${s}-c-k-c0x00ffffff-no-rj`);
    }
    if (upgradedPath && upgradedPath !== pathname) {
      const next = new URL(original);
      next.pathname = upgradedPath;
      const primary = next.toString();
      return primary === original ? { primary: original, fallback: null } : { primary, fallback: original };
    }
    return { primary: original, fallback: null };
  }

  if (YTIMG_HOSTS.has(host)) {
    const match = YTIMG_THUMB_RE.exec(parsed.pathname);
    if (match) {
      const next = new URL(original);
      next.pathname = `${match[1]}maxresdefault.${match[3]}`;
      // Drop sqp/rs crop signatures tied to the lower-res thumbnail so maxres doesn't 404.
      next.searchParams.delete("sqp");
      next.searchParams.delete("rs");
      const primary = next.toString();
      return primary === original ? { primary: original, fallback: null } : { primary, fallback: original };
    }
    return { primary: original, fallback: null };
  }

  return { primary: original, fallback: null };
}
