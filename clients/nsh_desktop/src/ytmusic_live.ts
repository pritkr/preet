// Pure standard-fetch YouTube Music InnerTube client.
// Runs in both Bun and NSH QuickJS (zero node:* imports, zero secrets, zero forbidden deps).

const YTM_ORIGIN = "https://music.youtube.com";
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const DURATION_RE = /^(?:(\d+):)?(\d{1,2}):(\d{2})$/;
const MAX_UP_NEXT_ITEMS = 25;

const WEB_REMIX_CLIENT = {
  clientName: "WEB_REMIX",
  clientVersion: "1.20250101.01.00",
  hl: "en",
  gl: "IN",
} as const;

const PLAYER_CLIENTS = [
  {
    clientName: "IOS",
    clientVersion: "20.10.4",
    deviceMake: "Apple",
    deviceModel: "iPhone16,2",
    osName: "iPhone",
    osVersion: "18.3.2.22D82",
    hl: "en",
    gl: "IN",
  },
  {
    clientName: "ANDROID_VR",
    clientVersion: "1.60.19",
    deviceMake: "Oculus",
    deviceModel: "Quest 3",
    osName: "Android",
    osVersion: "12L",
    androidSdkVersion: 32,
    hl: "en",
    gl: "IN",
  },
  {
    clientName: "VISIONOS",
    clientVersion: "1.02",
    hl: "en",
    gl: "IN",
  },
] as const;

const PLAYER_CLIENT_USER_AGENTS: Record<string, string> = {
  IOS: "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X)",
  ANDROID_VR:
    "com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip",
  VISIONOS: "com.google.ios.youtube/1.02 (RealityDevice14,1; U; CPU visionOS 2_0 like Mac OS X)",
};

export interface FetchStreamInfoOptions {
  readonly excludeClients?: readonly string[];
  readonly preferHls?: boolean;
}

export interface YtMusicTrack {
  videoId: string;
  title: string;
  artist: string;
  album: string;
  durationText: string;
  durationMs: number;
  thumbnailUrl: string;
}

export type YtMusicExploreKind = "song" | "video" | "album" | "playlist" | "artist" | "mood";

export interface YtMusicExploreItem {
  id: string;
  videoId?: string;
  browseId?: string;
  title: string;
  subtitle: string;
  thumbnailUrl: string;
  kind: YtMusicExploreKind;
}

export interface YtMusicExploreSection {
  title: string;
  items: YtMusicExploreItem[];
}

export interface YtMusicStreamInfo {
  ok: boolean;
  videoId: string;
  title: string;
  artist: string;
  thumbnailUrl: string;
  durationMs: number;
  audioUrl: string;
  mimeType: string;
  bitrate: number;
  hlsManifestUrl?: string;
  clientName?: string;
  userAgent?: string;
  error?: string;
}

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonRecord)
    : undefined;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asNumber(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

function readText(node: unknown): string {
  if (typeof node === "string") return node.trim();
  const rec = asRecord(node);
  if (!rec) return "";
  if (typeof rec.simpleText === "string") return rec.simpleText.trim();
  const runs = asArray(rec.runs);
  if (runs.length === 0) return "";
  let out = "";
  for (const run of runs) {
    const r = asRecord(run);
    if (r && typeof r.text === "string") out += r.text;
  }
  return out.trim();
}

function parseDurationMs(text: string): number {
  const match = DURATION_RE.exec(text.trim());
  if (!match) return 0;
  const hours = match[1] ? Number(match[1]) : 0;
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes) || !Number.isFinite(seconds)) {
    return 0;
  }
  return (hours * 3600 + minutes * 60 + seconds) * 1000;
}

function pickBestThumbnail(container: unknown): string {
  const rec = asRecord(container);
  if (!rec) return "";
  const thumbObj = asRecord(rec.thumbnail);
  const direct = asArray(rec.thumbnails);
  const nested = thumbObj ? asArray(thumbObj.thumbnails) : [];
  const musicThumb = asRecord(rec.musicThumbnailRenderer);
  const musicNested = musicThumb ? asArray(asRecord(musicThumb.thumbnail)?.thumbnails) : [];
  const list = direct.length > 0 ? direct : nested.length > 0 ? nested : musicNested;

  let bestUrl = "";
  let bestIsSquare = false;
  let bestArea = -1;

  for (const entry of list) {
    const item = asRecord(entry);
    if (!item) continue;
    const rawUrl = asString(item.url).trim();
    if (!rawUrl) continue;
    const url = rawUrl.startsWith("//") ? `https:${rawUrl}` : rawUrl;
    const width = asNumber(item.width);
    const height = asNumber(item.height);
    const area = width > 0 && height > 0 ? width * height : 0;
    const isSquare = width > 0 && height > 0 && Math.abs(width - height) <= 4;

    if (
      (isSquare && !bestIsSquare) ||
      (isSquare === bestIsSquare && area > bestArea) ||
      bestUrl === ""
    ) {
      bestUrl = url;
      bestIsSquare = isSquare;
      bestArea = area;
    }
  }

  return bestUrl;
}

function extractVideoIdFromRenderer(rec: JsonRecord): string {
  const playlistData = asRecord(rec.playlistItemData);
  const fromPlaylist = asString(playlistData?.videoId);
  if (VIDEO_ID_RE.test(fromPlaylist)) return fromPlaylist;

  const navEndpoint = asRecord(rec.navigationEndpoint);
  const fromNav = asString(asRecord(navEndpoint?.watchEndpoint)?.videoId);
  if (VIDEO_ID_RE.test(fromNav)) return fromNav;

  const overlay = asRecord(rec.overlay);
  const playBtn = asRecord(
    asRecord(asRecord(overlay?.musicItemThumbnailOverlayRenderer)?.content)
      ?.musicPlayButtonRenderer
  );
  const fromOverlay = asString(asRecord(asRecord(playBtn?.playNavigationEndpoint)?.watchEndpoint)?.videoId);
  if (VIDEO_ID_RE.test(fromOverlay)) return fromOverlay;

  const flexCols = asArray(rec.flexColumns);
  for (const col of flexCols) {
    const colRec = asRecord(asRecord(col)?.musicResponsiveListItemFlexColumnRenderer);
    const runs = asArray(asRecord(colRec?.text)?.runs);
    for (const run of runs) {
      const ep = asRecord(asRecord(run)?.navigationEndpoint);
      const vid = asString(asRecord(ep?.watchEndpoint)?.videoId);
      if (VIDEO_ID_RE.test(vid)) return vid;
    }
  }

  const titleRuns = asArray(asRecord(rec.title)?.runs);
  for (const run of titleRuns) {
    const ep = asRecord(asRecord(run)?.navigationEndpoint);
    const vid = asString(asRecord(ep?.watchEndpoint)?.videoId);
    if (VIDEO_ID_RE.test(vid)) return vid;
  }

  return "";
}

function extractBrowseId(node: unknown): string {
  const rec = asRecord(node);
  if (!rec) return "";
  const nav = asRecord(rec.navigationEndpoint);
  const direct = asString(asRecord(nav?.browseEndpoint)?.browseId);
  if (direct) return direct;
  const click = asRecord(rec.clickCommand);
  return asString(asRecord(click?.browseEndpoint)?.browseId);
}

function inferExploreKind(videoId: string, browseId: string, subtitle: string): YtMusicExploreKind {
  if (videoId) {
    return /\bvideo\b/i.test(subtitle) ? "video" : "song";
  }
  if (browseId.startsWith("MPREb_") || /\balbum\b/i.test(subtitle)) return "album";
  if (browseId.startsWith("UC") || /\bartist\b/i.test(subtitle)) return "artist";
  if (browseId.startsWith("FEmusic_moods")) return "mood";
  return "playlist";
}

function parseResponsiveTrack(renderer: unknown): YtMusicTrack | undefined {
  const rec = asRecord(renderer);
  if (!rec) return undefined;
  const videoId = extractVideoIdFromRenderer(rec);
  if (!videoId) return undefined;

  const flexCols = asArray(rec.flexColumns);
  const col0 = readText(asRecord(asRecord(flexCols[0])?.musicResponsiveListItemFlexColumnRenderer)?.text);
  const col1 = readText(asRecord(asRecord(flexCols[1])?.musicResponsiveListItemFlexColumnRenderer)?.text);
  const title = col0 || readText(rec.title);
  if (!title) return undefined;

  const parts = col1
    .split("•")
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !/^(song|video|single|ep|album|playlist)$/i.test(s));

  let durationText = "";
  let artist = "";
  let album = "";

  for (const part of parts) {
    if (!durationText && DURATION_RE.test(part)) {
      durationText = part;
    } else if (/^\d[\d.,]*[KMB]?\s*(views|plays|likes)$/i.test(part)) {
      continue;
    } else if (!artist) {
      artist = part;
    } else if (!album) {
      album = part;
    }
  }

  if (!durationText) {
    const fixedCols = asArray(rec.fixedColumns);
    for (const col of fixedCols) {
      const txt = readText(
        asRecord(asRecord(col)?.musicResponsiveListItemFixedColumnRenderer)?.text
      );
      if (DURATION_RE.test(txt)) {
        durationText = txt;
        break;
      }
    }
  }

  return {
    videoId,
    title,
    artist,
    album,
    durationText,
    durationMs: parseDurationMs(durationText),
    thumbnailUrl: pickBestThumbnail(rec.thumbnail),
  };
}

function parseCardTrack(renderer: unknown): YtMusicTrack | undefined {
  const rec = asRecord(renderer);
  if (!rec) return undefined;
  const videoId = extractVideoIdFromRenderer(rec);
  if (!videoId) return undefined;
  const title = readText(rec.title);
  if (!title) return undefined;
  const subtitle = readText(rec.subtitle);
  const parts = subtitle
    .split("•")
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !/^(song|video)$/i.test(s));
  const durationText = parts.find((p) => DURATION_RE.test(p)) ?? "";
  const artist = parts.find((p) => p !== durationText && !/views|plays/i.test(p)) ?? "";

  return {
    videoId,
    title,
    artist,
    album: "",
    durationText,
    durationMs: parseDurationMs(durationText),
    thumbnailUrl: pickBestThumbnail(rec.thumbnail),
  };
}

function collectSearchTracks(node: unknown, out: YtMusicTrack[], seen: Set<string>): void {
  if (node === null || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) collectSearchTracks(item, out, seen);
    return;
  }
  const rec = node as JsonRecord;
  if (rec.musicResponsiveListItemRenderer) {
    const track = parseResponsiveTrack(rec.musicResponsiveListItemRenderer);
    if (track && !seen.has(track.videoId)) {
      seen.add(track.videoId);
      out.push(track);
    }
    return;
  }
  if (rec.musicCardShelfRenderer) {
    const track = parseCardTrack(rec.musicCardShelfRenderer);
    if (track && !seen.has(track.videoId)) {
      seen.add(track.videoId);
      out.push(track);
    }
  }
  for (const key of Object.keys(rec)) {
    if (key === "responseContext" || key === "trackingParams") continue;
    collectSearchTracks(rec[key], out, seen);
  }
}

function parseExploreItem(node: unknown): YtMusicExploreItem | undefined {
  const rec = asRecord(node);
  if (!rec) return undefined;

  const twoRow = asRecord(rec.musicTwoRowItemRenderer);
  if (twoRow) {
    const title = readText(twoRow.title);
    if (!title) return undefined;
    const subtitle = readText(twoRow.subtitle);
    const videoId = extractVideoIdFromRenderer(twoRow);
    const browseId = videoId ? "" : extractBrowseId(twoRow);
    const id = videoId || browseId;
    if (!id) return undefined;
    return {
      id,
      videoId: videoId || undefined,
      browseId: browseId || undefined,
      title,
      subtitle,
      thumbnailUrl: pickBestThumbnail(twoRow.thumbnailRenderer ?? twoRow.thumbnail),
      kind: inferExploreKind(videoId, browseId, subtitle),
    };
  }

  const responsive = asRecord(rec.musicResponsiveListItemRenderer);
  if (responsive) {
    const track = parseResponsiveTrack(responsive);
    if (track) {
      const subtitle = [track.artist, track.album, track.durationText].filter(Boolean).join(" • ");
      return {
        id: track.videoId,
        videoId: track.videoId,
        title: track.title,
        subtitle,
        thumbnailUrl: track.thumbnailUrl,
        kind: "song",
      };
    }
    const browseId = extractBrowseId(responsive);
    const flexCols = asArray(responsive.flexColumns);
    const title = readText(
      asRecord(asRecord(flexCols[0])?.musicResponsiveListItemFlexColumnRenderer)?.text
    );
    if (!browseId || !title) return undefined;
    const subtitle = readText(
      asRecord(asRecord(flexCols[1])?.musicResponsiveListItemFlexColumnRenderer)?.text
    );
    return {
      id: browseId,
      browseId,
      title,
      subtitle,
      thumbnailUrl: pickBestThumbnail(responsive.thumbnail),
      kind: inferExploreKind("", browseId, subtitle),
    };
  }

  const navBtn = asRecord(rec.musicNavigationButtonRenderer);
  if (navBtn) {
    const title = readText(navBtn.buttonText);
    const browseId = extractBrowseId(navBtn);
    if (!title || !browseId) return undefined;
    return {
      id: browseId,
      browseId,
      title,
      subtitle: "",
      thumbnailUrl: "",
      kind: "mood",
    };
  }

  return undefined;
}

function collectExploreSections(node: unknown, out: YtMusicExploreSection[]): void {
  if (node === null || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) collectExploreSections(item, out);
    return;
  }
  const rec = node as JsonRecord;
  const carousel = asRecord(rec.musicCarouselShelfRenderer);
  if (carousel) {
    const header = asRecord(asRecord(carousel.header)?.musicCarouselShelfBasicHeaderRenderer);
    const title = readText(header?.title) || "Featured";
    const items: YtMusicExploreItem[] = [];
    const seen = new Set<string>();
    for (const entry of asArray(carousel.contents)) {
      const parsed = parseExploreItem(entry);
      if (parsed && !seen.has(parsed.id)) {
        seen.add(parsed.id);
        items.push(parsed);
      }
    }
    if (items.length > 0) out.push({ title, items });
    return;
  }

  const grid = asRecord(rec.gridRenderer);
  if (grid) {
    const header = asRecord(asRecord(grid.header)?.gridHeaderRenderer);
    const title = readText(header?.title) || "Browse";
    const items: YtMusicExploreItem[] = [];
    const seen = new Set<string>();
    for (const entry of asArray(grid.items)) {
      const parsed = parseExploreItem(entry);
      if (parsed && !seen.has(parsed.id)) {
        seen.add(parsed.id);
        items.push(parsed);
      }
    }
    if (items.length > 0) out.push({ title, items });
    return;
  }

  for (const key of Object.keys(rec)) {
    if (key === "responseContext" || key === "trackingParams") continue;
    collectExploreSections(rec[key], out);
  }
}

export const ONE_MIB_BYTES = 1_048_576;

const ONE_MIB_GATE_MIN_POSITION_MS = 20_000;
const HTTP_403_RE = /\b403\b|\bforbidden\b/i;

export function isOneMibGateError(errText: string, positionMs: number): boolean {
  if (typeof errText !== "string" || !HTTP_403_RE.test(errText)) return false;
  if (typeof positionMs !== "number" || !Number.isFinite(positionMs)) return false;
  return positionMs >= ONE_MIB_GATE_MIN_POSITION_MS;
}

export function authGatedMessage(): string {
  return "YouTube stopped anonymous playback. Sign in to continue.";
}

const SENSITIVE_KEY_SUFFIXES = [
  "po_token",
  "potoken",
  "token",
  "signature",
  "sig",
  "pot",
  "lsig",
  "sparams",
  "sapisid",
  "sid",
  "hsid",
  "ssid",
  "cookie",
  "authorization",
  "apikey",
  "api_key",
  "key",
  "secret",
  "password",
  "passwd",
  "session",
  "login_info",
] as const;

function isSensitiveKey(rawKey: string): boolean {
  const key = rawKey.replace(/^["']|["']$/g, "").toLowerCase();
  return SENSITIVE_KEY_SUFFIXES.some((suffix) => key.endsWith(suffix));
}

const SENSITIVE_KV_RE =
  /(^|[\s"'{,(\[;&/\\])(["']?[A-Za-z0-9_.-]+["']?)(\s*[:=]\s*)(?:(["'])([^"']*)\4|((?:(?:bearer|basic|token|digest)\s+)?[^\s,;&"')}\[\]]+))/gi;

function redactKeyValueMatch(
  match: string,
  prefix: string,
  rawKey: string,
  sep: string,
  quote: string | undefined,
  quoted: string | undefined,
  unquoted: string | undefined
): string {
  if (!isSensitiveKey(rawKey)) return match;
  if (quote !== undefined) {
    if (quoted === "[redacted]") return match;
    return `${prefix}${rawKey}${sep}${quote}[redacted]${quote}`;
  }
  if (unquoted === "[redacted]") return match;
  return `${prefix}${rawKey}${sep}[redacted]`;
}

export function redactSensitive(message: string): string {
  return message
    .replace(/https?:\/\/[^\s"'<>]+/gi, (url) => {
      const trailing = url.match(/[)\].,;:!?]+$/)?.[0] ?? "";
      const core = trailing ? url.slice(0, -trailing.length) : url;
      const qIdx = core.indexOf("?");
      return qIdx >= 0 ? `${core.slice(0, qIdx)}?[redacted]${trailing}` : url;
    })
    .replace(SENSITIVE_KV_RE, redactKeyValueMatch);
}

async function postInnerTube(
  path: string,
  body: JsonRecord,
  signal?: AbortSignal
): Promise<JsonRecord> {
  const response = await fetch(`${YTM_ORIGIN}/youtubei/v1/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });

  if (!response.ok) {
    throw new Error(`InnerTube ${path} failed: HTTP ${response.status}`);
  }

  const data: unknown = await response.json();
  const rec = asRecord(data);
  if (!rec) {
    throw new Error(`InnerTube ${path} returned non-object JSON`);
  }
  return rec;
}

export async function searchYouTubeMusic(
  query: string,
  signal?: AbortSignal
): Promise<YtMusicTrack[]> {
  const trimmed = typeof query === "string" ? query.trim() : "";
  if (!trimmed) return [];

  const data = await postInnerTube(
    "search",
    {
      context: { client: WEB_REMIX_CLIENT },
      query: trimmed,
    },
    signal
  );

  const tracks: YtMusicTrack[] = [];
  collectSearchTracks(data, tracks, new Set<string>());
  return tracks;
}

export async function fetchExploreYouTubeMusic(
  signal?: AbortSignal
): Promise<{ sections: YtMusicExploreSection[] }> {
  const browseIds = ["FEmusic_home", "FEmusic_explore"];
  let lastError: unknown;

  for (const browseId of browseIds) {
    try {
      const data = await postInnerTube(
        "browse",
        {
          context: { client: WEB_REMIX_CLIENT },
          browseId,
        },
        signal
      );
      const sections: YtMusicExploreSection[] = [];
      collectExploreSections(data, sections);
      if (sections.length > 0) return { sections };
    } catch (err) {
      if (signal?.aborted) throw err;
      lastError = err;
    }
  }

  if (lastError) {
    const raw = lastError instanceof Error ? lastError.message : String(lastError);
    throw new Error(redactSensitive(raw));
  }
  return { sections: [] };
}

function pickBestAudioFormat(
  streamingData: JsonRecord | undefined
): { url: string; mimeType: string; bitrate: number; approxDurationMs: number } | undefined {
  if (!streamingData) return undefined;
  const adaptive = asArray(streamingData.adaptiveFormats);

  let best:
    | { url: string; mimeType: string; bitrate: number; approxDurationMs: number; score: number }
    | undefined;

  for (const entry of adaptive) {
    const fmt = asRecord(entry);
    if (!fmt) continue;
    const url = asString(fmt.url).trim();
    const mimeType = asString(fmt.mimeType).trim();
    if (!url || !mimeType.startsWith("audio/")) continue;

    const bitrate = asNumber(fmt.bitrate);
    const approxDurationMs = asNumber(fmt.approxDurationMs);
    const isMp4 = mimeType.startsWith("audio/mp4");
    // Prefer audio/mp4 (widest native playback support), then highest bitrate.
    const score = (isMp4 ? 1_000_000_000 : 0) + bitrate;

    if (!best || score > best.score) {
      best = { url, mimeType, bitrate, approxDurationMs, score };
    }
  }

  if (!best) return undefined;
  return {
    url: best.url,
    mimeType: best.mimeType,
    bitrate: best.bitrate,
    approxDurationMs: best.approxDurationMs,
  };
}

function parsePlaylistPanelVideo(renderer: unknown): YtMusicTrack | undefined {
  const rec = asRecord(renderer);
  if (!rec) return undefined;

  const rawVideoId = asString(rec.videoId).trim();
  const navVideoId = asString(
    asRecord(asRecord(rec.navigationEndpoint)?.watchEndpoint)?.videoId
  ).trim();
  const videoId = VIDEO_ID_RE.test(rawVideoId)
    ? rawVideoId
    : VIDEO_ID_RE.test(navVideoId)
      ? navVideoId
      : "";
  if (!videoId) return undefined;

  const title = readText(rec.title);
  if (!title) return undefined;

  const longByline = readText(rec.longBylineText);
  const shortByline = readText(rec.shortBylineText);
  const bylineParts = (longByline || shortByline)
    .split("•")
    .map((s) => s.trim())
    .filter(
      (s) =>
        s.length > 0 &&
        !/^(song|video|single|ep|album|playlist)$/i.test(s) &&
        !/^\d[\d.,]*[KMB]?\s*(views|plays|likes)$/i.test(s) &&
        !/^\d{4}$/.test(s)
    );

  let durationText = readText(rec.lengthText);
  if (durationText && !DURATION_RE.test(durationText)) {
    durationText = "";
  }

  let artist = "";
  let album = "";
  for (const part of bylineParts) {
    if (DURATION_RE.test(part)) {
      if (!durationText) durationText = part;
    } else if (!artist) {
      artist = part;
    } else if (!album) {
      album = part;
    }
  }
  if (!artist && shortByline) {
    artist = shortByline;
  }

  return {
    videoId,
    title,
    artist,
    album,
    durationText,
    durationMs: parseDurationMs(durationText),
    thumbnailUrl: pickBestThumbnail(rec.thumbnail),
  };
}

function collectUpNextTracks(
  node: unknown,
  out: YtMusicTrack[],
  seen: Set<string>,
  limit = MAX_UP_NEXT_ITEMS
): void {
  if (out.length >= limit || node === null || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) {
      if (out.length >= limit) break;
      collectUpNextTracks(item, out, seen, limit);
    }
    return;
  }
  const rec = node as JsonRecord;
  const panel = asRecord(rec.playlistPanelRenderer);
  if (panel) {
    for (const entry of asArray(panel.contents)) {
      if (out.length >= limit) break;
      const entryRec = asRecord(entry);
      if (!entryRec) continue;

      const direct = parsePlaylistPanelVideo(entryRec.playlistPanelVideoRenderer);
      if (direct && !seen.has(direct.videoId)) {
        seen.add(direct.videoId);
        out.push(direct);
        continue;
      }

      const automix = asRecord(entryRec.automixPreviewVideoRenderer);
      if (automix) {
        const nested =
          parsePlaylistPanelVideo(automix.playlistPanelVideoRenderer) ??
          parsePlaylistPanelVideo(asRecord(automix.content)?.playlistPanelVideoRenderer) ??
          parsePlaylistPanelVideo(automix);
        if (nested && !seen.has(nested.videoId)) {
          seen.add(nested.videoId);
          out.push(nested);
        }
      }
    }
    return;
  }
  for (const key of Object.keys(rec)) {
    if (key === "responseContext" || key === "trackingParams") continue;
    collectUpNextTracks(rec[key], out, seen, limit);
    if (out.length >= limit) break;
  }
}

export async function fetchUpNextQueue(
  videoId: string,
  signal?: AbortSignal
): Promise<YtMusicTrack[]> {
  const cleanId = typeof videoId === "string" ? videoId.trim() : "";
  if (!VIDEO_ID_RE.test(cleanId)) return [];

  const data = await postInnerTube(
    "next",
    {
      context: { client: WEB_REMIX_CLIENT },
      videoId: cleanId,
      playlistId: `RDAMVM${cleanId}`,
      isAudioOnly: true,
    },
    signal
  );

  const tracks: YtMusicTrack[] = [];
  collectUpNextTracks(data, tracks, new Set<string>(), MAX_UP_NEXT_ITEMS);
  return tracks;
}

export async function fetchStreamInfo(
  videoId: string,
  signal?: AbortSignal,
  options?: FetchStreamInfoOptions
): Promise<YtMusicStreamInfo> {
  const cleanId = typeof videoId === "string" ? videoId.trim() : "";
  const base: YtMusicStreamInfo = {
    ok: false,
    videoId: cleanId,
    title: "",
    artist: "",
    thumbnailUrl: "",
    durationMs: 0,
    audioUrl: "",
    mimeType: "",
    bitrate: 0,
  };

  if (!VIDEO_ID_RE.test(cleanId)) {
    return { ...base, error: "Invalid videoId" };
  }

  const excluded = new Set(options?.excludeClients ?? []);
  const preferHls = Boolean(options?.preferHls);
  let fallbackDirect: YtMusicStreamInfo | undefined;
  let lastError = "No playable audio stream returned";
  let hasSpecificPlayabilityError = false;

  for (const client of PLAYER_CLIENTS) {
    if (excluded.has(client.clientName)) {
      continue;
    }
    try {
      const data = await postInnerTube(
        "player",
        {
          context: { client },
          videoId: cleanId,
          contentCheckOk: true,
          racyCheckOk: true,
        },
        signal
      );

      const details = asRecord(data.videoDetails);
      const title = asString(details?.title).trim();
      const artist = asString(details?.author).trim();
      const thumbnailUrl = pickBestThumbnail(details?.thumbnail);
      const lengthSeconds = asNumber(details?.lengthSeconds);

      const playability = asRecord(data.playabilityStatus);
      const status = asString(playability?.status);
      const reason = asString(playability?.reason);

      const streamingData = asRecord(data.streamingData);
      const audio = pickBestAudioFormat(streamingData);
      const hlsManifestUrl = asString(streamingData?.hlsManifestUrl).trim() || undefined;
      if (status === "OK" && (audio || hlsManifestUrl)) {
        const result: YtMusicStreamInfo = {
          ok: true,
          videoId: cleanId,
          title,
          artist,
          thumbnailUrl,
          durationMs: lengthSeconds > 0 ? lengthSeconds * 1000 : (audio?.approxDurationMs ?? 0),
          audioUrl: audio?.url ?? "",
          mimeType: audio?.mimeType ?? "",
          bitrate: audio?.bitrate ?? 0,
          clientName: client.clientName,
          userAgent: PLAYER_CLIENT_USER_AGENTS[client.clientName],
        };
        if (hlsManifestUrl) {
          result.hlsManifestUrl = hlsManifestUrl;
          return result;
        }
        if (preferHls) {
          if (!fallbackDirect) fallbackDirect = result;
          continue;
        }
        return result;
      }

      if (status && status !== "OK") {
        if (!hasSpecificPlayabilityError) {
          lastError = `${client.clientName}: ${status}${reason ? ` - ${reason}` : ""}`;
          hasSpecificPlayabilityError = true;
        }
      } else if (!hasSpecificPlayabilityError) {
        lastError = `${client.clientName}: no playable audio URL or HLS manifest (cipher or PO-token gated)`;
      }
    } catch (err) {
      if (signal?.aborted) {
        return { ...base, error: "Request aborted" };
      }
      const raw = err instanceof Error ? err.message : String(err);
      if (!hasSpecificPlayabilityError) {
        lastError = `${client.clientName}: ${raw}`;
      }
    }
  }

  if (fallbackDirect) {
    return fallbackDirect;
  }

  return { ...base, error: redactSensitive(lastError) };
}

// ---------------------------------------------------------------------------
// Live Synced Lyrics (LRCLIB primary + YouTube Music browse fallback)
// ---------------------------------------------------------------------------

const LRCLIB_API_GET = "https://lrclib.net/api/get";
const LRC_TIMESTAMP_RE = /\[(\d{1,3}):(\d{2})(?:\.(\d+))?\]/g;
const LRC_INLINE_TIMESTAMP_RE = /<\d{1,3}:\d{2}(?:\.\d+)?>/g;
const DEFAULT_LYRICS_TIMEOUT_MS = 6000;
const DEFAULT_LAST_LINE_TAIL_MS = 4000;

export interface LiveLyricLine {
  startMs: number;
  endMs: number;
  text: string;
  words: string[];
}

export interface LiveLyricsResult {
  source: "ytmusic" | "lrclib" | "none";
  synced: boolean;
  lines: LiveLyricLine[];
  plainText: string;
}

export interface FetchSyncedLyricsParams {
  videoId?: string;
  title: string;
  artist?: string;
  durationMs?: number;
  timeoutMs?: number;
}

function splitWholeWords(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  // Whitespace-only split keeps Devanagari/Indic conjuncts and matras intact (zero char slicing).
  return trimmed.split(/\s+/).filter(Boolean);
}

function parseLrcFractionMs(fraction: string | undefined): number {
  if (!fraction) return 0;
  return Number(fraction.padEnd(3, "0").slice(0, 3));
}

export function parseLrcToLines(lrc: string, fallbackDurationMs?: number): LiveLyricLine[] {
  if (!lrc || typeof lrc !== "string") return [];

  const entries: Array<{ startMs: number; text: string; order: number }> = [];
  let order = 0;

  for (const rawLine of lrc.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    LRC_TIMESTAMP_RE.lastIndex = 0;
    const timestamps: number[] = [];
    let match: RegExpExecArray | null;
    while ((match = LRC_TIMESTAMP_RE.exec(line)) !== null) {
      const minutes = Number(match[1]);
      const seconds = Number(match[2]);
      const ms = parseLrcFractionMs(match[3]);
      if (
        !Number.isFinite(minutes) ||
        !Number.isFinite(seconds) ||
        !Number.isFinite(ms) ||
        seconds >= 60
      ) {
        continue;
      }
      timestamps.push(minutes * 60_000 + seconds * 1000 + ms);
    }

    if (timestamps.length === 0) continue;

    LRC_TIMESTAMP_RE.lastIndex = 0;
    const text = line
      .replace(LRC_TIMESTAMP_RE, "")
      .replace(LRC_INLINE_TIMESTAMP_RE, "")
      .trim();
    if (!text) continue;

    for (const startMs of timestamps) {
      entries.push({ startMs, text, order: order++ });
    }
  }

  if (entries.length === 0) return [];

  entries.sort((a, b) => (a.startMs !== b.startMs ? a.startMs - b.startMs : a.order - b.order));

  const validDuration =
    typeof fallbackDurationMs === "number" &&
    Number.isFinite(fallbackDurationMs) &&
    fallbackDurationMs > 0
      ? Math.floor(fallbackDurationMs)
      : 0;

  return entries.map((entry, idx) => {
    let nextStartMs: number | undefined;
    for (let i = idx + 1; i < entries.length; i += 1) {
      if (entries[i].startMs > entry.startMs) {
        nextStartMs = entries[i].startMs;
        break;
      }
    }
    const endMs =
      nextStartMs !== undefined
        ? nextStartMs
        : validDuration > entry.startMs
          ? validDuration
          : entry.startMs + DEFAULT_LAST_LINE_TAIL_MS;

    return {
      startMs: entry.startMs,
      endMs,
      text: entry.text,
      words: splitWholeWords(entry.text),
    };
  });
}

function plainTextToLines(plainText: string, fallbackDurationMs?: number): LiveLyricLine[] {
  const rawLines = plainText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (rawLines.length === 0) return [];

  const validDuration =
    typeof fallbackDurationMs === "number" &&
    Number.isFinite(fallbackDurationMs) &&
    fallbackDurationMs > 0
      ? Math.floor(fallbackDurationMs)
      : rawLines.length * DEFAULT_LAST_LINE_TAIL_MS;

  const stepMs = Math.max(1000, Math.floor(validDuration / rawLines.length));

  return rawLines.map((text, idx) => {
    const startMs = idx * stepMs;
    const endMs =
      idx === rawLines.length - 1 ? Math.max(startMs + stepMs, validDuration) : (idx + 1) * stepMs;
    return {
      startMs,
      endMs,
      text,
      words: splitWholeWords(text),
    };
  });
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function findLyricsBrowseId(node: unknown): string {
  if (node === null || typeof node !== "object") return "";
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findLyricsBrowseId(item);
      if (found) return found;
    }
    return "";
  }

  const rec = node as JsonRecord;
  const tab = asRecord(rec.tabRenderer);
  if (tab) {
    const browseId = asString(asRecord(asRecord(tab.endpoint)?.browseEndpoint)?.browseId).trim();
    if (browseId.startsWith("MPLYt_")) return browseId;
  }

  const browseEndpoint = asRecord(rec.browseEndpoint);
  if (browseEndpoint) {
    const browseId = asString(browseEndpoint.browseId).trim();
    if (browseId.startsWith("MPLYt_")) return browseId;
  }

  for (const key of Object.keys(rec)) {
    if (key === "responseContext" || key === "trackingParams") continue;
    const found = findLyricsBrowseId(rec[key]);
    if (found) return found;
  }
  return "";
}

function extractYtMusicLyricsText(node: unknown): string {
  if (node === null || typeof node !== "object") return "";
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = extractYtMusicLyricsText(item);
      if (found) return found;
    }
    return "";
  }

  const rec = node as JsonRecord;
  const shelf = asRecord(rec.musicDescriptionShelfRenderer);
  if (shelf) {
    const desc = readText(shelf.description);
    if (desc) return desc;
  }

  for (const key of Object.keys(rec)) {
    if (key === "responseContext" || key === "trackingParams") continue;
    const found = extractYtMusicLyricsText(rec[key]);
    if (found) return found;
  }
  return "";
}

async function fetchYtMusicPlainLyrics(
  videoId: string,
  timeoutMs: number
): Promise<string> {
  const cleanId = videoId.trim();
  if (!VIDEO_ID_RE.test(cleanId)) return "";

  const nextRes = await fetchWithTimeout(
    `${YTM_ORIGIN}/youtubei/v1/next`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        context: { client: WEB_REMIX_CLIENT },
        videoId: cleanId,
      }),
    },
    timeoutMs
  );
  if (!nextRes.ok) return "";
  const nextData = asRecord(await nextRes.json());
  if (!nextData) return "";

  const browseId = findLyricsBrowseId(nextData);
  if (!browseId) return "";

  const browseRes = await fetchWithTimeout(
    `${YTM_ORIGIN}/youtubei/v1/browse`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        context: { client: WEB_REMIX_CLIENT },
        browseId,
      }),
    },
    timeoutMs
  );
  if (!browseRes.ok) return "";
  const browseData = asRecord(await browseRes.json());
  if (!browseData) return "";

  return extractYtMusicLyricsText(browseData).trim();
}

export async function fetchSyncedLyrics(
  params: FetchSyncedLyricsParams
): Promise<LiveLyricsResult> {
  const empty: LiveLyricsResult = {
    source: "none",
    synced: false,
    lines: [],
    plainText: "",
  };

  const title = typeof params?.title === "string" ? params.title.trim() : "";
  if (!title) return empty;

  const artist = typeof params.artist === "string" ? params.artist.trim() : "";
  const durationMs =
    typeof params.durationMs === "number" && Number.isFinite(params.durationMs) && params.durationMs > 0
      ? Math.floor(params.durationMs)
      : undefined;
  const timeoutMs =
    typeof params.timeoutMs === "number" && Number.isFinite(params.timeoutMs) && params.timeoutMs > 0
      ? Math.floor(params.timeoutMs)
      : DEFAULT_LYRICS_TIMEOUT_MS;

  let lrclibPlain = "";

  // (a) Primary: public LRCLIB (yields true synced LRC timestamps when available).
  try {
    const query = new URLSearchParams({ track_name: title });
    if (artist) query.set("artist_name", artist);
    if (durationMs) query.set("duration", String(Math.round(durationMs / 1000)));

    const res = await fetchWithTimeout(
      `${LRCLIB_API_GET}?${query.toString()}`,
      {
        method: "GET",
        headers: { "User-Agent": "Preet/0.1" },
      },
      timeoutMs
    );

    if (res.ok) {
      const data = asRecord(await res.json());
      if (data) {
        const syncedLrc = asString(data.syncedLyrics).trim();
        const plainLyrics = asString(data.plainLyrics).trim();
        if (syncedLrc) {
          const lines = parseLrcToLines(syncedLrc, durationMs);
          if (lines.length > 0) {
            return {
              source: "lrclib",
              synced: true,
              lines,
              plainText: plainLyrics || lines.map((l) => l.text).join("\n"),
            };
          }
        }
        if (plainLyrics) {
          lrclibPlain = plainLyrics;
        }
      }
    }
  } catch {
    // Fall through cleanly to YouTube Music browse fallback.
  }

  // (b) Fallback: YouTube Music /next -> MPLYt_... -> /browse (unsynced plain lyrics).
  if (params.videoId && VIDEO_ID_RE.test(params.videoId.trim())) {
    try {
      const ytPlain = await fetchYtMusicPlainLyrics(params.videoId, timeoutMs);
      if (ytPlain) {
        return {
          source: "ytmusic",
          synced: false,
          lines: plainTextToLines(ytPlain, durationMs),
          plainText: ytPlain,
        };
      }
    } catch {
      // Fall through cleanly.
    }
  }

  if (lrclibPlain) {
    return {
      source: "lrclib",
      synced: false,
      lines: plainTextToLines(lrclibPlain, durationMs),
      plainText: lrclibPlain,
    };
  }

  // (c) Neither provider yielded lyrics.
  return empty;
}
