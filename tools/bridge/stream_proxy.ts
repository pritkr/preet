/**
 * Local chunked-Range HTTP stream proxy for googlevideo.com streams.
 *
 * Windows upstream requests in 512 KiB bounded Range chunks, retries transient
 * 429/5xx and fetch errors with preserved delays, and aborts upstream reads
 * immediately when the local client disconnects or playback stops.
 */

import { buildUpstreamHeaders } from "./innertube_resolver";
import { estimatePositionMs, log, redactErrorText, state } from "./playback_state";

export const CHUNK_BYTES = 512 * 1024; // 512 KiB bounded Range chunks for googlevideo.com
export const CHUNK_RETRY_DELAYS_MS = [150, 400] as const;

export function isTransientStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status <= 599);
}

export function sleepAbortable(ms: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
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

export function handleLocalStreamRequest(
  req: Request,
  token: string,
  onHlsFallback: (params: HlsFallbackParams) => void,
): Response {
  const meta = state.stream;
  if (!meta || meta.token !== token) {
    return new Response("stream not found", { status: 404 });
  }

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
        if (Number.isFinite(suffix) && suffix > 0) {
          start = Math.max(0, totalSize - suffix);
          end = totalSize - 1;
          isPartial = true;
        }
      } else {
        const parsedStart = rawStart ? Number(rawStart) : 0;
        const parsedEnd = rawEnd ? Number(rawEnd) : null;
        if (Number.isFinite(parsedStart) && parsedStart >= 0) {
          start = parsedStart;
          if (parsedEnd !== null && Number.isFinite(parsedEnd) && parsedEnd >= start) {
            end = totalSize !== null ? Math.min(parsedEnd, totalSize - 1) : parsedEnd;
          } else {
            end = totalSize !== null ? totalSize - 1 : null;
          }
          isPartial = true;
        }
      }
    }
  }

  if (totalSize !== null && start >= totalSize) {
    return new Response(null, {
      status: 416,
      headers: {
        "Content-Range": `bytes */${totalSize}`,
        "Cache-Control": "no-store",
      },
    });
  }

  const gen = state.generation;
  const upstreamUrl = meta.url;
  const upstreamAbort = new AbortController();
  const onReqAbort = () => upstreamAbort.abort();
  req.signal.addEventListener("abort", onReqAbort, { once: true });
  const parentAbort = state.streamAbort;
  const onParentAbort = () => upstreamAbort.abort();
  parentAbort?.signal.addEventListener("abort", onParentAbort, { once: true });

  const cleanupListeners = () => {
    req.signal.removeEventListener("abort", onReqAbort);
    parentAbort?.signal.removeEventListener("abort", onParentAbort);
  };

  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let cursor = start;
      try {
        while (!cancelled && !upstreamAbort.signal.aborted && state.generation === gen) {
          if (end !== null && cursor > end) break;
          const chunkEnd =
            end !== null ? Math.min(cursor + CHUNK_BYTES - 1, end) : cursor + CHUNK_BYTES - 1;

          let res: Response | null = null;
          for (let attempt = 0; attempt <= CHUNK_RETRY_DELAYS_MS.length; attempt++) {
            try {
              const candidate = await fetch(upstreamUrl, {
                method: "GET",
                headers: buildUpstreamHeaders(
                  upstreamUrl,
                  `bytes=${cursor}-${chunkEnd}`,
                  meta.userAgent,
                  meta.anonymousOnly,
                ),
                redirect: "error",
                signal: upstreamAbort.signal,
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
            }
          }

          if (!res) break;

          if (!res.ok) {
            try {
              await res.body?.cancel();
            } catch {
              // ignore cancel errors
            }
            if (
              res.status === 403 &&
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
                `upstream HTTP 403 mid-stream cursor=${cursor}; falling back to hlsManifestUrl at posMs=${posMs}`,
              );
              if (!cancelled) {
                try {
                  controller.close();
                } catch {
                  // ignore
                }
              }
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
              const reason =
                res.status === 403
                  ? `Upstream HTTP 403 Forbidden (at ${cursor} bytes)`
                  : `Upstream HTTP ${res.status} ${res.statusText || "error"}`.trim();
              state.lastError = reason;
              log(`upstream chunk failed cursor=${cursor} reason=${reason}`);
            }
            if (!cancelled) {
              try {
                controller.close();
              } catch {
                // ignore
              }
            }
            return;
          }

          if (!res.body) break;
          const reader = res.body.getReader();
          let bytesRead = 0;
          try {
            while (!cancelled && !upstreamAbort.signal.aborted && state.generation === gen) {
              const { done, value } = await reader.read();
              if (done) break;
              if (value && value.byteLength > 0) {
                bytesRead += value.byteLength;
                controller.enqueue(value);
              }
            }
          } finally {
            try {
              await reader.cancel();
            } catch {
              // ignore
            }
          }

          cursor += bytesRead;
          if (bytesRead === 0) break;
          if (res.status === 200) break;
          if (bytesRead < chunkEnd - (cursor - bytesRead) + 1) break;
        }
        if (!cancelled) {
          try {
            controller.close();
          } catch {
            // ignore
          }
        }
      } catch (err) {
        if (!cancelled && !upstreamAbort.signal.aborted && state.generation === gen) {
          const msg = err instanceof Error ? err.message : String(err);
          state.lastError = redactErrorText(`Stream read error: ${msg}`) || "Stream read error";
          try {
            controller.error(err);
          } catch {
            // ignore
          }
        }
      } finally {
        cleanupListeners();
      }
    },
    cancel() {
      cancelled = true;
      upstreamAbort.abort();
      cleanupListeners();
    },
  });

  const headers: Record<string, string> = {
    "Content-Type": meta.contentType,
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-store",
  };
  if (end !== null && end >= start) {
    headers["Content-Length"] = String(end - start + 1);
  }
  if (isPartial && totalSize !== null && end !== null) {
    headers["Content-Range"] = `bytes ${start}-${end}/${totalSize}`;
  }

  return new Response(stream, {
    status: isPartial ? 206 : 200,
    headers,
  });
}
