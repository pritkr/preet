/**
 * Local chunked-Range HTTP stream proxy for googlevideo.com streams.
 *
 * Windows upstream requests in 512 KiB bounded Range chunks, retries transient
 * 429/5xx and fetch errors with preserved delays, and aborts upstream reads
 * immediately when the local client disconnects or playback stops.
 */

import { closeSync, openSync, readSync, statSync } from "node:fs";

import { buildUpstreamHeaders } from "./innertube_resolver";
import {
  estimatePositionMs,
  log,
  lookupStream,
  redactErrorText,
  state,
  type StreamMeta,
} from "./playback_state";
import { validateStreamUrl } from "./security";

export const CHUNK_BYTES = 512 * 1024; // 512 KiB bounded Range chunks for googlevideo.com
export const CHUNK_RETRY_DELAYS_MS = [150, 400] as const;
export const CHUNK_TIMEOUT_MS = 15_000;

export function isTransientStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status <= 599);
}

export function normalizeAudioContentType(raw: string | null | undefined): string {
  if (typeof raw !== "string") return "audio/mp4";
  const base = raw.split(";")[0].trim().toLowerCase();
  if (!base || /[\x00-\x1f\x7f]/.test(base)) return "audio/mp4";
  return base;
}

export interface StreamProxyOptions {
  chunkTimeoutMs?: number;
  /** How long a progressive local-file response waits for newly appended bytes before closing. */
  progressiveWaitMs?: number;
  /** Poll interval while waiting for a progressive local file to grow. */
  progressivePollMs?: number;
  /** Optional async callback invoked on mid-stream 403/expire to re-resolve a fresh HTTPS stream URL. */
  onRefreshStream?: (meta: {
    expiredUrl: string;
    cursor: number;
    userAgent: string;
    anonymousOnly: boolean;
  }) => Promise<string | null>;
}

export function sleepAbortable(ms: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  if (ms <= 0) return Promise.resolve(true);
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve(true);
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export interface HlsFallbackParams {
  fallbackUrl: string;
  volumePct: number;
  positionMs: number;
  paused: boolean;
  userAgent: string;
  anonymousOnly: boolean;
}

function jsonErrorResponse(status: number, error: string): Response {
  return new Response(JSON.stringify({ ok: false, error }), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function rangeNotSatisfiable(totalSize: number | null): Response {
  const headers: Record<string, string> = { "Cache-Control": "no-store" };
  if (totalSize !== null) headers["Content-Range"] = `bytes */${totalSize}`;
  return new Response(null, { status: 416, headers });
}

function describeUpstreamFailure(status: number, statusText: string, cursor: number): string {
  const at = `at ${cursor} bytes`;
  if (status === 401) return `Upstream HTTP 401 Unauthorized (${at})`;
  if (status === 403) return `Upstream HTTP 403 Forbidden (${at})`;
  if (status === 416) return `Upstream HTTP 416 Range Not Satisfiable (${at})`;
  if (status >= 300 && status < 400) return `Upstream redirect rejected (HTTP ${status})`;
  if (status === 429) return `Upstream HTTP 429 Too Many Requests (${at})`;
  return `${(`Upstream HTTP ${status} ${statusText || "error"}`).trim()} (${at})`;
}

function waitForSignalsAbortable(ms: number, signals: Array<AbortSignal | undefined>): Promise<boolean> {
  const active = signals.filter((s): s is AbortSignal => s !== undefined);
  if (active.some((s) => s.aborted)) return Promise.resolve(false);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      for (const s of active) s.removeEventListener("abort", onAbort);
      resolve(value);
    };
    const onAbort = () => finish(false);
    const timer = setTimeout(() => finish(true), ms);
    for (const s of active) s.addEventListener("abort", onAbort, { once: true });
  });
}

function progressiveFileSize(filePath: string): number {
  try {
    const stats = statSync(filePath);
    return stats.size > 0 ? stats.size : 0;
  } catch {
    return 0;
  }
}

/**
 * Serves a progressive (growing) local audio buffer as an HTTP Range-capable stream.
 * Never exposes the local file path in headers, bodies, or logs.
 */
export function handleProgressiveFileStream(
  req: Request,
  meta: StreamMeta,
  options: StreamProxyOptions = {},
): Response {
  const filePath = typeof meta.filePath === "string" ? meta.filePath : "";
  if (!filePath) return jsonErrorResponse(404, "stream not found");
  const method = req.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    return new Response(null, {
      status: 405,
      headers: { Allow: "GET, HEAD", "Cache-Control": "no-store" },
    });
  }
  if (req.signal.aborted) {
    return new Response(null, { status: 499, headers: { "Cache-Control": "no-store" } });
  }

  const contentType = normalizeAudioContentType(meta.contentType);
  const fileDone = meta.fileDone === true;
  const fileFailed = meta.fileFailed === true;
  const fileAbort = meta.fileAbort instanceof AbortController ? meta.fileAbort : undefined;
  const statSize = progressiveFileSize(filePath);
  if (fileFailed && statSize === 0) {
    return jsonErrorResponse(502, "stream buffer failed");
  }
  const totalSize: number | null = fileDone ? statSize : meta.totalSize;
  const rangeHeader = req.headers.get("range");

  const waitMs = Math.max(0, Math.min(60_000, options.progressiveWaitMs ?? 25_000));
  const pollMs = Math.max(1, Math.min(1_000, options.progressivePollMs ?? 40));

  let start = 0;
  let requestedEnd: number | null = null;
  let rangeRequested = false;

  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
    if (match) {
      const rawStart = match[1];
      const rawEnd = match[2];
      if (rawStart === "" && rawEnd !== "") {
        const suffix = Number(rawEnd);
        if (suffix > 0 && !Number.isSafeInteger(suffix)) {
          return rangeNotSatisfiable(totalSize);
        }
        if (Number.isSafeInteger(suffix) && suffix > 0) {
          const basis = totalSize !== null ? totalSize : statSize;
          if (basis > 0) {
            start = Math.max(0, basis - suffix);
            requestedEnd = basis - 1;
            rangeRequested = true;
          }
        }
      } else if (rawStart !== "") {
        const parsedStart = Number(rawStart);
        if (!Number.isSafeInteger(parsedStart) || parsedStart < 0) {
          return rangeNotSatisfiable(totalSize);
        }
        if (rawEnd !== "") {
          const parsedEnd = Number(rawEnd);
          if (!Number.isSafeInteger(parsedEnd) || parsedEnd < parsedStart) {
            return rangeNotSatisfiable(totalSize);
          }
          requestedEnd = parsedEnd;
        }
        start = parsedStart;
        rangeRequested = true;
      }
    }
  }

  let status: 200 | 206 = 200;
  let headerEnd: number | null = null;
  let streamEnd: number | null = null;
  let contentLength: number | null = null;

  if (rangeRequested) {
    status = 206;
    if (totalSize !== null) {
      if (start >= totalSize) return rangeNotSatisfiable(totalSize);
      const effEnd = requestedEnd !== null ? Math.min(requestedEnd, totalSize - 1) : totalSize - 1;
      if (effEnd < start) return rangeNotSatisfiable(totalSize);
      headerEnd = effEnd;
      streamEnd = effEnd;
      contentLength = effEnd - start + 1;
    } else if (requestedEnd !== null) {
      if (requestedEnd < start) return rangeNotSatisfiable(null);
      headerEnd = requestedEnd;
      streamEnd = requestedEnd;
      contentLength = requestedEnd - start + 1;
    } else {
      // Unknown total size while the file is still downloading: run to true EOF.
      streamEnd = null;
      headerEnd = statSize > start ? statSize - 1 : start;
    }
  } else if (fileDone) {
    contentLength = statSize;
    headerEnd = statSize > 0 ? statSize - 1 : null;
    streamEnd = statSize > 0 ? statSize - 1 : -1;
  } else {
    // Full response for a still-growing file: no Content-Length, stream until done/EOF timeout.
    streamEnd = null;
  }

  const headers: Record<string, string> = {
    "Content-Type": contentType,
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  };
  if (status === 206) {
    if (totalSize !== null && headerEnd !== null) {
      headers["Content-Range"] = `bytes ${start}-${headerEnd}/${totalSize}`;
    } else if (totalSize === null) {
      const shownEnd = headerEnd !== null ? headerEnd : start;
      headers["Content-Range"] = `bytes ${start}-${shownEnd}/*`;
    }
  }
  if (contentLength !== null) {
    headers["Content-Length"] = String(Math.max(0, contentLength));
  }

  if (method === "HEAD") {
    return new Response(null, { status, headers });
  }

  const PROGRESSIVE_CHUNK_BYTES = 64 * 1024;
  let fd: number | null = null;
  let cancelled = false;
  const streamAbort = new AbortController();
  let wakePull: (() => void) | null = null;
  const closeFd = () => {
    if (fd !== null) {
      const current = fd;
      fd = null;
      try {
        closeSync(current);
      } catch {
        // ignore close errors
      }
    }
  };

  const responseStream = new ReadableStream<Uint8Array>(
    {
      async start(controller) {
        const abortSignals: Array<AbortSignal | undefined> = [
          req.signal,
          fileAbort?.signal,
          streamAbort.signal,
        ];
        const onAbort = () => {
          cancelled = true;
          wakePull?.();
        };
        for (const s of abortSignals) s?.addEventListener("abort", onAbort, { once: true });
        const safeClose = () => {
          try {
            controller.close();
          } catch {
            // stream already closed/cancelled by the client
          }
        };
        const waitForDemand = (): Promise<boolean> => {
          if (cancelled || streamAbort.signal.aborted || req.signal.aborted || fileAbort?.signal.aborted) {
            return Promise.resolve(false);
          }
          if (controller.desiredSize === null || controller.desiredSize > 0) {
            return Promise.resolve(true);
          }
          return new Promise((resolve) => {
            let settled = false;
            const finish = (ok: boolean) => {
              if (settled) return;
              settled = true;
              for (const s of abortSignals) s?.removeEventListener("abort", onDemandAbort);
              wakePull = null;
              resolve(ok);
            };
            const onDemandAbort = () => finish(false);
            wakePull = () =>
              finish(!cancelled && !streamAbort.signal.aborted && !req.signal.aborted && !fileAbort?.signal.aborted);
            for (const s of abortSignals) s?.addEventListener("abort", onDemandAbort, { once: true });
          });
        };
        try {
          let cursor = start;
          let lastByteAt = Date.now();
          while (!cancelled && !streamAbort.signal.aborted && !req.signal.aborted && !fileAbort?.signal.aborted) {
            if (streamEnd !== null && (streamEnd < 0 || cursor > streamEnd)) break;
            if (controller.desiredSize !== null && controller.desiredSize <= 0) {
              if (!(await waitForDemand())) break;
            }
            if (fd === null) {
              try {
                fd = openSync(filePath, "r");
              } catch {
                fd = null;
              }
              if (fd === null) {
                if (meta.fileDone === true || meta.fileFailed === true) break;
                if (Date.now() - lastByteAt >= waitMs) break;
                const waited = await waitForSignalsAbortable(pollMs, abortSignals);
                if (!waited) break;
                continue;
              }
            }
            const remaining = streamEnd !== null ? streamEnd - cursor + 1 : PROGRESSIVE_CHUNK_BYTES;
            const toRead = Math.min(PROGRESSIVE_CHUNK_BYTES, remaining);
            if (toRead <= 0) break;
            // Allocate exact read target and enqueue without an extra slice() copy.
            const chunk = new Uint8Array(toRead);
            let bytesRead = 0;
            try {
              bytesRead = readSync(fd, chunk, 0, toRead, cursor);
            } catch {
              break;
            }
            if (bytesRead > 0) {
              const out = bytesRead === chunk.byteLength ? chunk : chunk.subarray(0, bytesRead);
              cursor += bytesRead;
              lastByteAt = Date.now();
              try {
                controller.enqueue(out);
              } catch {
                cancelled = true;
                break;
              }
              continue;
            }
            if (meta.fileDone === true || meta.fileFailed === true || fileAbort?.signal.aborted || streamAbort.signal.aborted || cancelled) break;
            if (Date.now() - lastByteAt >= waitMs) break;
            const waited = await waitForSignalsAbortable(pollMs, abortSignals);
            if (!waited) break;
          }
          safeClose();
        } catch {
          safeClose();
        } finally {
          wakePull = null;
          closeFd();
          for (const s of abortSignals) s?.removeEventListener("abort", onAbort);
        }
      },
      pull() {
        wakePull?.();
      },
      cancel() {
        cancelled = true;
        streamAbort.abort();
        wakePull?.();
        closeFd();
      },
    },
    new ByteLengthQueuingStrategy({ highWaterMark: PROGRESSIVE_CHUNK_BYTES * 4 }),
  );

  return new Response(responseStream, { status, headers });
}

export function handleLocalStreamRequest(
  req: Request,
  token: string,
  onHlsFallback: (params: HlsFallbackParams) => void,
  options: StreamProxyOptions = {},
): Response {
  if (typeof token !== "string" || token.length === 0 || !/^[A-Za-z0-9_-]+$/.test(token)) {
    return jsonErrorResponse(404, "stream not found");
  }
  const method = req.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD") {
    return new Response(null, {
      status: 405,
      headers: { Allow: "GET, HEAD", "Cache-Control": "no-store" },
    });
  }
  const meta = lookupStream(token);
  if (!meta) {
    return jsonErrorResponse(404, "stream not found");
  }
  if (typeof meta.filePath === "string" && meta.filePath.length > 0) {
    return handleProgressiveFileStream(req, meta, options);
  }
  if (req.signal.aborted) {
    return new Response(null, { status: 499, headers: { "Cache-Control": "no-store" } });
  }
  const validatedUpstream = validateStreamUrl(meta.url);
  if (!validatedUpstream.ok) {
    state.lastError = "Upstream stream url rejected";
    return jsonErrorResponse(502, "upstream stream url is not allowed");
  }
  let upstreamUrl = validatedUpstream.url;
  const contentType = normalizeAudioContentType(meta.contentType);
  const chunkTimeoutMs = Math.max(250, Math.min(60_000, options.chunkTimeoutMs ?? CHUNK_TIMEOUT_MS));

  const totalSize = meta.totalSize;
  const rangeHeader = req.headers.get("range");
  let start = 0;
  let end: number | null = totalSize !== null ? totalSize - 1 : null;
  let isPartial = false;

  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
    if (match) {
      const rawStart = match[1];
      const rawEnd = match[2];
      if (rawStart === "" && rawEnd !== "" && totalSize !== null) {
        const suffix = Number(rawEnd);
        if (suffix > 0 && !Number.isSafeInteger(suffix)) {
          return rangeNotSatisfiable(totalSize);
        }
        if (Number.isSafeInteger(suffix) && suffix > 0) {
          start = Math.max(0, totalSize - suffix);
          end = totalSize - 1;
          isPartial = true;
        }
      } else if (rawStart !== "") {
        const parsedStart = Number(rawStart);
        if (!Number.isSafeInteger(parsedStart) || parsedStart < 0) {
          return rangeNotSatisfiable(totalSize);
        }
        const parsedEnd = rawEnd !== "" ? Number(rawEnd) : null;
        if (parsedEnd !== null && (!Number.isSafeInteger(parsedEnd) || parsedEnd < parsedStart)) {
          return rangeNotSatisfiable(totalSize);
        }
        start = parsedStart;
        if (parsedEnd !== null) {
          end = totalSize !== null ? Math.min(parsedEnd, totalSize - 1) : parsedEnd;
        } else {
          end = totalSize !== null ? totalSize - 1 : null;
        }
        isPartial = true;
      }
    }
  }

  if (totalSize !== null && (start >= totalSize || (end !== null && start > end))) {
    return rangeNotSatisfiable(totalSize);
  }

  const baseHeaders: Record<string, string> = {
    "Content-Type": contentType,
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  };
  if (end !== null && end >= start) {
    baseHeaders["Content-Length"] = String(end - start + 1);
  }
  if (isPartial && totalSize !== null && end !== null) {
    baseHeaders["Content-Range"] = `bytes ${start}-${end}/${totalSize}`;
  }

  if (req.method.toUpperCase() === "HEAD") {
    return new Response(null, { status: isPartial ? 206 : 200, headers: baseHeaders });
  }

  const gen = state.generation;
  const upstreamAbort = new AbortController();
  const onReqAbort = () => upstreamAbort.abort();
  req.signal.addEventListener("abort", onReqAbort, { once: true });
  const parentAbort = state.streamAbort;
  const onParentAbort = () => upstreamAbort.abort();
  parentAbort?.signal.addEventListener("abort", onParentAbort, { once: true });
  if (req.signal.aborted || parentAbort?.signal.aborted) upstreamAbort.abort();

  const cleanupListeners = () => {
    req.signal.removeEventListener("abort", onReqAbort);
    parentAbort?.signal.removeEventListener("abort", onParentAbort);
  };

  let cancelled = false;
  let errored = false;
  let refreshAttempted = false;
  let activeReader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  let wakePull: (() => void) | null = null;
  const onUpstreamAbortForReader = () => {
    const reader = activeReader;
    if (reader) {
      activeReader = null;
      reader.cancel().catch(() => {});
    }
  };
  upstreamAbort.signal.addEventListener("abort", onUpstreamAbortForReader, { once: true });
  const cleanupAllListeners = () => {
    upstreamAbort.signal.removeEventListener("abort", onUpstreamAbortForReader);
    cleanupListeners();
  };
  const stream = new ReadableStream<Uint8Array>(
    {
      async start(controller) {
        let cursor = start;
        const safeClose = () => {
          try {
            controller.close();
          } catch {
            // stream already closed/cancelled by the client
          }
        };
        const waitForDemand = (): Promise<boolean> => {
          if (cancelled || upstreamAbort.signal.aborted || state.generation !== gen) {
            return Promise.resolve(false);
          }
          if (controller.desiredSize === null || controller.desiredSize > 0) {
            return Promise.resolve(true);
          }
          return new Promise((resolve) => {
            let settled = false;
            const finish = (ok: boolean) => {
              if (settled) return;
              settled = true;
              upstreamAbort.signal.removeEventListener("abort", onDemandAbort);
              wakePull = null;
              resolve(ok);
            };
            const onDemandAbort = () => finish(false);
            wakePull = () => finish(!cancelled && !upstreamAbort.signal.aborted && state.generation === gen);
            upstreamAbort.signal.addEventListener("abort", onDemandAbort, { once: true });
          });
        };
        try {
          while (!cancelled && !upstreamAbort.signal.aborted && state.generation === gen) {
            if (end !== null && cursor > end) break;
            if (controller.desiredSize !== null && controller.desiredSize <= 0) {
              if (!(await waitForDemand())) break;
            }
            const chunkEnd =
              end !== null ? Math.min(cursor + CHUNK_BYTES - 1, end) : cursor + CHUNK_BYTES - 1;

            let res: Response | null = null;
            let activeChunkAbort: AbortController | null = null;
            let activeChunkAbortListener: (() => void) | null = null;
            const detachChunkAbort = () => {
              if (activeChunkAbortListener) {
                upstreamAbort.signal.removeEventListener("abort", activeChunkAbortListener);
                activeChunkAbortListener = null;
              }
              activeChunkAbort = null;
            };
            for (let attempt = 0; attempt <= CHUNK_RETRY_DELAYS_MS.length; attempt++) {
              if (cancelled || upstreamAbort.signal.aborted || state.generation !== gen) return;
              const chunkAbort = new AbortController();
              const onUpstreamAbort = () => chunkAbort.abort();
              upstreamAbort.signal.addEventListener("abort", onUpstreamAbort, { once: true });
              const chunkTimer = setTimeout(() => chunkAbort.abort(), chunkTimeoutMs);
              let keepChunkAbort = false;
              try {
                const candidate = await fetch(upstreamUrl, {
                  method: "GET",
                  headers: buildUpstreamHeaders(
                    upstreamUrl,
                    `bytes=${cursor}-${chunkEnd}`,
                    meta.userAgent,
                    meta.anonymousOnly,
                  ),
                  redirect: "manual",
                  signal: chunkAbort.signal,
                });
                if (
                  !candidate.ok &&
                  isTransientStatus(candidate.status) &&
                  attempt < CHUNK_RETRY_DELAYS_MS.length
                ) {
                  try {
                    await candidate.body?.cancel();
                  } catch {
                    // ignore cancel errors
                  }
                  const delayMs = CHUNK_RETRY_DELAYS_MS[attempt];
                  log(
                    `upstream transient HTTP ${candidate.status} cursor=${cursor}; retry ${attempt + 1}/${CHUNK_RETRY_DELAYS_MS.length} in ${delayMs}ms`,
                  );
                  const waited = await sleepAbortable(delayMs, upstreamAbort.signal);
                  if (!waited || cancelled || state.generation !== gen) return;
                  continue;
                }
                res = candidate;
                activeChunkAbort = chunkAbort;
                activeChunkAbortListener = onUpstreamAbort;
                keepChunkAbort = true;
                break;
              } catch (fetchErr) {
                if (cancelled || upstreamAbort.signal.aborted || state.generation !== gen) {
                  throw fetchErr;
                }
                if (attempt < CHUNK_RETRY_DELAYS_MS.length) {
                  const delayMs = CHUNK_RETRY_DELAYS_MS[attempt];
                  const errMsg = fetchErr instanceof Error ? fetchErr.message : String(fetchErr);
                  log(
                    `upstream transient fetch error cursor=${cursor} reason=${redactErrorText(errMsg) || "fetch failed"}; retry ${attempt + 1}/${CHUNK_RETRY_DELAYS_MS.length} in ${delayMs}ms`,
                  );
                  const waited = await sleepAbortable(delayMs, upstreamAbort.signal);
                  if (!waited || cancelled || state.generation !== gen) return;
                  continue;
                }
                throw fetchErr;
              } finally {
                clearTimeout(chunkTimer);
                if (!keepChunkAbort) {
                  upstreamAbort.signal.removeEventListener("abort", onUpstreamAbort);
                }
              }
            }

            if (!res) {
              detachChunkAbort();
              break;
            }

            if (!res.ok) {
              detachChunkAbort();
              try {
                await res.body?.cancel();
              } catch {
                // ignore cancel errors
              }
              if (
                (res.status === 403 || res.status === 410) &&
                !refreshAttempted &&
                options.onRefreshStream &&
                state.generation === gen &&
                !cancelled &&
                !upstreamAbort.signal.aborted
              ) {
                refreshAttempted = true;
                try {
                  const refreshed = await options.onRefreshStream({
                    expiredUrl: upstreamUrl,
                    cursor,
                    userAgent: meta.userAgent,
                    anonymousOnly: meta.anonymousOnly,
                  });
                  if (cancelled || upstreamAbort.signal.aborted || state.generation !== gen) return;
                  if (refreshed) {
                    const revalidated = validateStreamUrl(refreshed);
                    if (revalidated.ok) {
                      upstreamUrl = revalidated.url;
                      meta.url = revalidated.url;
                      log(`upstream HTTP ${res.status} mid-stream cursor=${cursor}; refreshed stream url, retrying`);
                      continue;
                    }
                  }
                } catch (refreshErr) {
                  const msg = refreshErr instanceof Error ? refreshErr.message : String(refreshErr);
                  log(`stream refresh failed reason=${redactErrorText(msg) || "refresh error"}`);
                }
              }
              if (
                (res.status === 403 || res.status === 410) &&
                state.hlsManifestUrl &&
                !state.isHls &&
                !state.hlsFallbackAttempted &&
                state.generation === gen &&
                !cancelled &&
                !upstreamAbort.signal.aborted
              ) {
                state.hlsFallbackAttempted = true;
                const fallbackUrl = state.hlsManifestUrl;
                const fallbackUserAgent = meta.userAgent;
                const posMs = estimatePositionMs();
                const vol = state.volumePct;
                const wasPaused = state.paused;
                log(
                  `upstream HTTP ${res.status} mid-stream cursor=${cursor}; falling back to hlsManifestUrl at posMs=${posMs}`,
                );
                if (!cancelled) safeClose();
                onHlsFallback({
                  fallbackUrl,
                  volumePct: vol,
                  positionMs: posMs,
                  paused: wasPaused,
                  userAgent: fallbackUserAgent,
                  anonymousOnly: meta.anonymousOnly,
                });
                return;
              }
              if (state.generation === gen && !cancelled && !upstreamAbort.signal.aborted) {
                const reason = describeUpstreamFailure(res.status, res.statusText, cursor);
                state.lastError = reason;
                log(`upstream chunk failed cursor=${cursor} reason=${reason}`);
              }
              if (!cancelled) safeClose();
              return;
            }

            if (!res.body) {
              detachChunkAbort();
              break;
            }
            const reader = res.body.getReader();
            activeReader = reader;
            let bytesRead = 0;
            let readerDone = false;
            try {
              while (!cancelled && !upstreamAbort.signal.aborted && state.generation === gen) {
                if (controller.desiredSize !== null && controller.desiredSize <= 0) {
                  if (!(await waitForDemand())) break;
                }
                const { done, value } = await reader.read();
                if (done) {
                  readerDone = true;
                  break;
                }
                if (value && value.byteLength > 0) {
                  bytesRead += value.byteLength;
                  try {
                    controller.enqueue(value);
                  } catch {
                    cancelled = true;
                    upstreamAbort.abort();
                    break;
                  }
                }
              }
            } finally {
              if (activeReader === reader) activeReader = null;
              if (!readerDone) {
                try {
                  await reader.cancel();
                } catch {
                  // ignore
                }
              }
              try {
                reader.releaseLock();
              } catch {
                // ignore
              }
              detachChunkAbort();
            }

            cursor += bytesRead;
            if (bytesRead === 0) break;
            if (res.status === 200) break;
            if (bytesRead < chunkEnd - (cursor - bytesRead) + 1) break;
          }
          if (!cancelled) safeClose();
        } catch (err) {
          if (!cancelled && !upstreamAbort.signal.aborted && state.generation === gen) {
            const msg = err instanceof Error ? err.message : String(err);
            const safeMessage = redactErrorText(`Stream read error: ${msg}`) || "Stream read error";
            state.lastError = safeMessage;
            errored = true;
            try {
              controller.error(new Error(safeMessage));
            } catch {
              // ignore
            }
          }
        } finally {
          wakePull = null;
          if (!cancelled && !errored) safeClose();
          cleanupAllListeners();
        }
      },
      pull() {
        wakePull?.();
      },
      cancel() {
        cancelled = true;
        upstreamAbort.abort();
        wakePull?.();
        const reader = activeReader;
        activeReader = null;
        if (reader) {
          reader.cancel().catch(() => {});
        }
        cleanupAllListeners();
      },
    },
    new ByteLengthQueuingStrategy({ highWaterMark: CHUNK_BYTES * 2 }),
  );

  return new Response(stream, {
    status: isPartial ? 206 : 200,
    headers: baseHeaders,
  });
}
