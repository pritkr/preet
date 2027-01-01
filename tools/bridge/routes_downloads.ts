/**
 * Offline downloads HTTP route handlers (`/downloads/*`) for Preet's localhost
 * dev media bridge.
 *
 * All routes sit behind the bridge's bearer-token & loopback request gate
 * (`evaluateRequestGate`). Responses never expose filesystem paths, cookies,
 * tokens, or signed stream URLs. Media and subtitle serving is strictly
 * zero-network and reads only from the manager's confined downloads directory.
 */

import {
  type DownloadMediaKind,
  type OfflineDownloadManager,
  type PurgeDownloadsOptions,
  type StartDownloadOptions,
  type SubtitleFormat,
  type VideoQuality,
  isValidDownloadMediaKind,
  isValidOfflineVideoId,
  isValidSubtitleFormat,
  isValidSubtitleLang,
  isValidVideoQuality,
} from "./offline_downloads";
import { type AudioQuality } from "./playback_state";
import { validateStreamUrl } from "./security";

const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const AUDIO_QUALITY_VALUES: readonly AudioQuality[] = ["low", "medium", "high", "opus"];
const MAX_SUBTITLE_LANGS = 16;
const MAX_TITLE_LENGTH = 512;
const MAX_URL_LENGTH = 2048;

export interface DownloadsRouteHelpers {
  json: (req: Request, status: number, body: unknown, extraHeaders?: Record<string, string>) => Response;
  readJson: (
    req: Request,
    maxBytes?: number,
  ) => Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; error: string }>;
  corsHeaders?: (req: Request) => Record<string, string>;
}

export interface DownloadsRouterOptions {
  manager: OfflineDownloadManager;
  onLog?: (msg: string) => void;
}

export interface DownloadsRouter {
  handleDownloadsRoute(
    req: Request,
    path: string,
    helpers: DownloadsRouteHelpers,
  ): Promise<Response | null>;
}

type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

function parseOptionalText(raw: unknown, field: string, maxLen: number): Parsed<string | null> {
  if (raw === undefined || raw === null) return { ok: true, value: null };
  if (typeof raw !== "string") return { ok: false, error: `${field} must be a string` };
  if (CONTROL_CHAR_RE.test(raw)) return { ok: false, error: `invalid ${field}` };
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: null };
  return { ok: true, value: trimmed.slice(0, maxLen) };
}

function parseOptionalHttpUrl(raw: unknown, field: string): Parsed<string | null> {
  if (raw === undefined || raw === null) return { ok: true, value: null };
  if (typeof raw !== "string") return { ok: false, error: `${field} must be a string` };
  if (CONTROL_CHAR_RE.test(raw)) return { ok: false, error: `invalid ${field}` };
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, value: null };
  if (trimmed.length > MAX_URL_LENGTH) return { ok: false, error: `invalid ${field}` };
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return { ok: false, error: `invalid ${field}` };
    }
    return { ok: true, value: trimmed };
  } catch {
    return { ok: false, error: `invalid ${field}` };
  }
}

function parseOptionalDurationMs(raw: unknown): Parsed<number | null> {
  if (raw === undefined || raw === null) return { ok: true, value: null };
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0) {
    return { ok: false, error: "invalid durationMs" };
  }
  return { ok: true, value: Math.floor(raw) };
}

function parseOptionalQuality(raw: unknown): Parsed<AudioQuality | undefined> {
  if (raw === undefined || raw === null) return { ok: true, value: undefined };
  if (typeof raw !== "string" || !(AUDIO_QUALITY_VALUES as readonly string[]).includes(raw)) {
    return { ok: false, error: "quality must be low, medium, high, or opus" };
  }
  return { ok: true, value: raw as AudioQuality };
}

function parseOptionalMediaKind(raw: unknown): Parsed<DownloadMediaKind | undefined> {
  if (raw === undefined || raw === null) return { ok: true, value: undefined };
  if (!isValidDownloadMediaKind(raw)) {
    return { ok: false, error: "mediaKind must be audio or video" };
  }
  return { ok: true, value: raw };
}

function parseOptionalVideoQuality(raw: unknown): Parsed<VideoQuality | undefined> {
  if (raw === undefined || raw === null) return { ok: true, value: undefined };
  if (!isValidVideoQuality(raw)) {
    return { ok: false, error: "videoQuality must be 360p, 480p, 720p, 1080p, 1440p, or 2160p" };
  }
  return { ok: true, value: raw };
}

function parseOptionalSubtitleLangs(raw: unknown): Parsed<readonly string[] | undefined> {
  if (raw === undefined || raw === null) return { ok: true, value: undefined };
  if (!Array.isArray(raw)) return { ok: false, error: "invalid subtitleLangs" };
  if (raw.length > MAX_SUBTITLE_LANGS) return { ok: false, error: "invalid subtitleLangs" };
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") return { ok: false, error: "invalid subtitleLangs" };
    const trimmed = item.trim();
    if (!isValidSubtitleLang(trimmed)) return { ok: false, error: "invalid subtitleLangs" };
    if (!out.includes(trimmed)) out.push(trimmed);
  }
  return { ok: true, value: out };
}

function parseOptionalSubtitleFormat(raw: unknown): Parsed<SubtitleFormat | undefined> {
  if (raw === undefined || raw === null) return { ok: true, value: undefined };
  if (!isValidSubtitleFormat(raw)) {
    return { ok: false, error: "subtitleFormat must be vtt or srt" };
  }
  return { ok: true, value: raw };
}

function parseOptionalStreamUrl(raw: unknown): Parsed<string | undefined> {
  if (raw === undefined || raw === null || raw === "") return { ok: true, value: undefined };
  if (typeof raw !== "string") return { ok: false, error: "invalid streamUrl" };
  const validated = validateStreamUrl(raw);
  if (!validated.ok) return { ok: false, error: `invalid streamUrl: ${validated.error}` };
  return { ok: true, value: validated.url };
}

function decodeSegment(raw: string): string | null {
  if (raw.length === 0) return null;
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }
  if (decoded.length === 0) return null;
  if (decoded.includes("/") || decoded.includes("\\") || decoded.includes("\u0000")) return null;
  if (CONTROL_CHAR_RE.test(decoded)) return null;
  return decoded;
}

function applyCors(res: Response, extra: Record<string, string>): Response {
  const keys = Object.keys(extra);
  if (keys.length === 0) return res;
  const headers = new Headers(res.headers);
  for (const key of keys) {
    const value = extra[key];
    if (value === undefined) continue;
    if (key.toLowerCase() === "vary" && headers.has("vary")) {
      headers.append("Vary", value);
    } else if (!headers.has(key)) {
      headers.set(key, value);
    }
  }
  return new Response(res.body, { status: res.status, headers });
}

export function createDownloadsRouter(options: DownloadsRouterOptions): DownloadsRouter {
  const { manager } = options;
  const log = (msg: string): void => {
    try {
      options.onLog?.(msg);
    } catch {
      // logging must never break route handling
    }
  };

  async function handleDownloadsRoute(
    req: Request,
    path: string,
    helpers: DownloadsRouteHelpers,
  ): Promise<Response | null> {
    if (path !== "/downloads" && !path.startsWith("/downloads/")) return null;

    const method = req.method.toUpperCase();
    const extra = helpers.corsHeaders ? helpers.corsHeaders(req) : {};
    const fail = (
      status: number,
      error: string,
      allowHeaders: Record<string, string> = {},
    ): Response => helpers.json(req, status, { ok: false, error }, { ...extra, ...allowHeaders });
    const ok = (status: number, body: unknown): Response =>
      helpers.json(req, status, body, extra);

    let segments: string[] = [];
    if (path !== "/downloads") {
      const rest = path.slice("/downloads/".length);
      if (rest.length > 0) {
        const rawSegments = rest.split("/");
        for (const rawSegment of rawSegments) {
          const decoded = decodeSegment(rawSegment);
          if (decoded === null) {
            // Encoded traversal or empty segment: never touch the manager.
            if (rawSegment.includes("%") || rawSegment.includes("\\") || rawSegment.includes("/")) {
              return fail(400, "invalid path");
            }
            return fail(404, "not found");
          }
          if (decoded === "." || decoded === "..") return fail(400, "invalid path");
          segments.push(decoded);
        }
      }
    }

    // /downloads -> GET list + quota summary, POST queue a download
    if (segments.length === 0) {
      if (method === "GET") {
        const downloads = manager.listDownloads();
        let usedBytes = 0;
        try {
          usedBytes = manager.getTotalUsedBytes();
        } catch {
          usedBytes = 0;
        }
        if (!Number.isFinite(usedBytes) || usedBytes < 0) usedBytes = 0;
        const maxBytes = manager.maxBytes;
        const remainingBytes = Math.max(0, maxBytes - usedBytes);
        let activeCount = 0;
        let pausedCount = 0;
        let failedCount = 0;
        let completedCount = 0;
        for (const record of downloads) {
          if (record.status === "queued" || record.status === "downloading") activeCount++;
          else if (record.status === "paused") pausedCount++;
          else if (record.status === "failed") failedCount++;
          else if (record.status === "completed") completedCount++;
        }
        return ok(200, {
          ok: true,
          downloads,
          quota: {
            usedBytes,
            maxBytes,
            remainingBytes,
            activeCount,
            pausedCount,
            failedCount,
            completedCount,
          },
        });
      }
      if (method === "POST") {
        const body = await helpers.readJson(req);
        if (!body.ok) return fail(400, body.error);
        const data = body.data;
        const videoId = data.videoId;
        if (!isValidOfflineVideoId(videoId)) return fail(400, "invalid videoId");
        const title = parseOptionalText(data.title, "title", MAX_TITLE_LENGTH);
        if (!title.ok) return fail(400, title.error);
        const artist = parseOptionalText(data.artist, "artist", MAX_TITLE_LENGTH);
        if (!artist.ok) return fail(400, artist.error);
        const album = parseOptionalText(data.album, "album", MAX_TITLE_LENGTH);
        if (!album.ok) return fail(400, album.error);
        const artwork = parseOptionalHttpUrl(data.artworkUrl, "artworkUrl");
        if (!artwork.ok) return fail(400, artwork.error);
        const thumbnail = parseOptionalHttpUrl(data.thumbnailUrl, "thumbnailUrl");
        if (!thumbnail.ok) return fail(400, thumbnail.error);
        const durationMs = parseOptionalDurationMs(data.durationMs);
        if (!durationMs.ok) return fail(400, durationMs.error);
        const quality = parseOptionalQuality(data.quality);
        if (!quality.ok) return fail(400, quality.error);
        const mediaKind = parseOptionalMediaKind(data.mediaKind);
        if (!mediaKind.ok) return fail(400, mediaKind.error);
        const videoQuality = parseOptionalVideoQuality(data.videoQuality);
        if (!videoQuality.ok) return fail(400, videoQuality.error);
        const subtitleLangs = parseOptionalSubtitleLangs(data.subtitleLangs);
        if (!subtitleLangs.ok) return fail(400, subtitleLangs.error);
        const subtitleFormat = parseOptionalSubtitleFormat(data.subtitleFormat);
        if (!subtitleFormat.ok) return fail(400, subtitleFormat.error);
        const streamUrl = parseOptionalStreamUrl(data.streamUrl);
        if (!streamUrl.ok) return fail(400, streamUrl.error);

        const startOpts: StartDownloadOptions = {};
        if (quality.value !== undefined) startOpts.quality = quality.value;
        if (mediaKind.value !== undefined) startOpts.mediaKind = mediaKind.value;
        if (videoQuality.value !== undefined) startOpts.videoQuality = videoQuality.value;
        if (subtitleLangs.value !== undefined) startOpts.subtitleLangs = subtitleLangs.value;
        if (subtitleFormat.value !== undefined) startOpts.subtitleFormat = subtitleFormat.value;
        if (streamUrl.value !== undefined) startOpts.streamUrl = streamUrl.value;

        const result = manager.startDownload(
          {
            videoId,
            title: title.value,
            artist: artist.value,
            album: album.value,
            thumbnailUrl: thumbnail.value ?? artwork.value,
            durationMs: durationMs.value,
          },
          startOpts,
        );
        if (!result.ok) return fail(result.status, result.error);
        log(`downloads: queued ${videoId}`);
        return ok(202, { ok: true, record: result.record });
      }
      return fail(405, "method not allowed", { Allow: "GET, POST" });
    }

    if (method === "POST" && segments.length === 1 && segments[0] === "purge") {
      const body = await helpers.readJson(req);
      if (!body.ok) return fail(400, body.error);
      const data = body.data;
      for (const key of ["failed", "staleParts", "completed"] as const) {
        const value = data[key];
        if (value !== undefined && value !== null && typeof value !== "boolean") {
          return fail(400, `${key} must be a boolean`);
        }
      }
      const purgeOpts: PurgeDownloadsOptions = {};
      if (typeof data.failed === "boolean") purgeOpts.failed = data.failed;
      if (typeof data.staleParts === "boolean") purgeOpts.staleParts = data.staleParts;
      if (typeof data.completed === "boolean") purgeOpts.completed = data.completed;
      const result = manager.purgeDownloads(purgeOpts);
      log(
        `downloads: purged records=${result.removedRecords} files=${result.removedFiles}`,
      );
      return ok(200, {
        ok: true,
        removedRecords: result.removedRecords,
        removedFiles: result.removedFiles,
        reclaimedBytes: result.reclaimedBytes,
      });
    }


    if (method === "DELETE" && segments.length === 1) {
      const videoId = segments[0];
      const result = await manager.cancelAndRemove(videoId);
      if (!result.ok) return fail(result.status, result.error);
      log(`downloads: removed ${videoId}`);
      return ok(200, { ok: true, deleted: result.deleted });
    }

    if (segments.length === 1) {
      return fail(404, "not found");
    }

    if (segments.length === 2) {
      const videoId = segments[0];
      const action = segments[1];
      if (action === "stream") {
        if (method !== "GET" && method !== "HEAD") {
          return fail(405, "method not allowed", { Allow: "GET, HEAD" });
        }
        if (!isValidOfflineVideoId(videoId)) return fail(400, "invalid videoId");
        const res = manager.serveDownloadStream(req, videoId);
        return applyCors(res, extra);
      }
      if (action === "pause") {
        if (method !== "POST") return fail(405, "method not allowed", { Allow: "POST" });
        const result = await manager.pauseDownload(videoId);
        if (!result.ok) return fail(result.status, result.error);
        log(`downloads: paused ${videoId}`);
        return ok(200, { ok: true, record: result.record });
      }
      if (action === "resume") {
        if (method !== "POST") return fail(405, "method not allowed", { Allow: "POST" });
        const result = manager.resumeDownload(videoId);
        if (!result.ok) return fail(result.status, result.error);
        log(`downloads: resumed ${videoId}`);
        return ok(200, { ok: true, record: result.record });
      }
      if (action === "retry") {
        if (method !== "POST") return fail(405, "method not allowed", { Allow: "POST" });
        const result = manager.retryDownload(videoId);
        if (!result.ok) return fail(result.status, result.error);
        log(`downloads: retried ${videoId}`);
        return ok(200, { ok: true, record: result.record });
      }
      return fail(404, "not found");
    }

    if (segments.length === 3 && segments[1] === "subtitles") {
      if (method !== "GET" && method !== "HEAD") {
        return fail(405, "method not allowed", { Allow: "GET, HEAD" });
      }
      const videoId = segments[0];
      const lang = segments[2];
      if (!isValidOfflineVideoId(videoId)) return fail(400, "invalid videoId");
      if (!isValidSubtitleLang(lang)) return fail(400, "invalid subtitle language");
      const res = manager.serveSubtitleFile(req, videoId, lang);
      return applyCors(res, extra);
    }

    return fail(404, "not found");
  }

  return { handleDownloadsRoute };
}