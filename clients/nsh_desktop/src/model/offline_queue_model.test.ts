import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  DEFAULT_OFFLINE_RETRY_POLICY,
  DOWNLOAD_FORMAT_OPTIONS,
  OFFLINE_QUEUE_BUCKET_OPTIONS,
  SUBTITLE_FORMAT_OPTIONS,
  SUBTITLE_LANG_OPTIONS,
  calculateEtaMs,
  calculateItemProgressPercent,
  cancelOfflineItem,
  clearFinishedItems,
  computeOfflineQueueProgress,
  computeRetryBackoffMs,
  countQueueItemsByBucket,
  createOfflineQueueState,
  enqueueOfflineItem,
  filterQueueItemsByBucket,
  formatDownloadSpeed,
  formatEta,
  formatQueueStatusLabel,
  getQueueBlockReason,
  isNetworkAllowed,
  markOfflineItemCompleted,
  markOfflineItemFailed,
  pauseAllDownloads,
  pauseOfflineItem,
  redactOfflineError,
  removeOfflineItem,
  resumeAllDownloads,
  resumeOfflineItem,
  setNetworkType,
  setWifiOnlyPolicy,
  tickOfflineQueue,
  updateOfflineItemProgress,
  type OfflineQueueItem,
  type OfflineQueueItemStatus,
} from "./offline_queue_model";

const T0 = 1_700_000_000_000;

describe("offline_queue_model", () => {
  describe("Wi-Fi-only policy and network blocking", () => {
    test("defaults to wifiOnly=true on wifi and allows unmetered networks only", () => {
      const state = createOfflineQueueState();
      expect(state.wifiOnly).toBe(true);
      expect(state.network).toBe("wifi");
      expect(getQueueBlockReason(state)).toBe("none");

      expect(isNetworkAllowed("wifi", true)).toBe(true);
      expect(isNetworkAllowed("ethernet", true)).toBe(true);
      expect(isNetworkAllowed("cellular", true)).toBe(false);
      expect(isNetworkAllowed("unknown", true)).toBe(false);
      expect(isNetworkAllowed("offline", true)).toBe(false);

      expect(isNetworkAllowed("cellular", false)).toBe(true);
      expect(isNetworkAllowed("unknown", false)).toBe(true);
      expect(isNetworkAllowed("offline", false)).toBe(false);
    });

    test("suspends active downloads back to queued when switching to cellular under wifiOnly", () => {
      let state = createOfflineQueueState({ wifiOnly: true, network: "wifi", maxConcurrent: 2 });
      state = enqueueOfflineItem(state, { id: "dl1", trackId: "t1", title: "One", totalBytes: 1_000 }, T0);
      state = updateOfflineItemProgress(state, "dl1", 400, { speedBytesPerSec: 100, nowMs: T0 + 100 });
      expect(state.items[0].status).toBe("downloading");

      state = setNetworkType(state, "cellular", T0 + 200);
      expect(getQueueBlockReason(state)).toBe("wifi_required");
      expect(state.items[0].status).toBe("queued");
      expect(state.items[0].bytesDownloaded).toBe(400);
      expect(state.items[0].speedBytesPerSec).toBe(0);

      // Turning off wifiOnly resumes immediately without losing progress.
      state = setWifiOnlyPolicy(state, false, T0 + 300);
      expect(getQueueBlockReason(state)).toBe("none");
      expect(state.items[0].status).toBe("downloading");
      expect(state.items[0].bytesDownloaded).toBe(400);
    });

    test("blocks downloads while offline even when wifiOnly is disabled", () => {
      let state = createOfflineQueueState({ wifiOnly: false, network: "offline" });
      state = enqueueOfflineItem(state, { id: "dl1", trackId: "t1", title: "One", totalBytes: 1_000 }, T0);
      expect(getQueueBlockReason(state)).toBe("offline");
      expect(state.items[0].status).toBe("queued");

      state = setNetworkType(state, "cellular", T0 + 1_000);
      expect(getQueueBlockReason(state)).toBe("none");
      expect(state.items[0].status).toBe("downloading");
    });

    test("does not start downloads when switching back to wifi if pausedAll is true", () => {
      let state = createOfflineQueueState({ wifiOnly: true, network: "cellular" });
      state = enqueueOfflineItem(state, { id: "dl1", trackId: "t1", title: "One", totalBytes: 1_000 }, T0);
      state = pauseAllDownloads(state, T0 + 100);
      state = setNetworkType(state, "wifi", T0 + 200);

      expect(getQueueBlockReason(state)).toBe("paused");
      expect(state.items[0].status).toBe("paused");
    });
  });

  describe("pause / resume all and concurrency", () => {
    test("respects maxConcurrent and promotes next item on completion", () => {
      let state = createOfflineQueueState({ maxConcurrent: 2 });
      state = enqueueOfflineItem(state, { id: "dl1", trackId: "t1", title: "One", totalBytes: 1_000 }, T0);
      state = enqueueOfflineItem(state, { id: "dl2", trackId: "t2", title: "Two", totalBytes: 1_000 }, T0 + 1);
      state = enqueueOfflineItem(state, { id: "dl3", trackId: "t3", title: "Three", totalBytes: 1_000 }, T0 + 2);

      expect(state.items.map((i) => i.status)).toEqual(["downloading", "downloading", "queued"]);

      state = markOfflineItemCompleted(state, "dl1", T0 + 10);
      expect(state.items.map((i) => i.status)).toEqual(["completed", "downloading", "downloading"]);
    });

    test("pauses and resumes all active, queued, and waiting_retry items", () => {
      let state = createOfflineQueueState({ maxConcurrent: 1 });
      state = enqueueOfflineItem(state, { id: "dl1", trackId: "t1", title: "One", totalBytes: 1_000 }, T0);
      state = enqueueOfflineItem(state, { id: "dl2", trackId: "t2", title: "Two", totalBytes: 1_000 }, T0 + 1);
      state = enqueueOfflineItem(state, { id: "dl3", trackId: "t3", title: "Three", totalBytes: 1_000 }, T0 + 2);
      state = markOfflineItemFailed(state, "dl1", "timeout", T0 + 5);
      expect(state.items[0].status).toBe("waiting_retry");
      expect(state.items[1].status).toBe("downloading");
      expect(state.items[2].status).toBe("queued");

      state = pauseAllDownloads(state, T0 + 10);
      expect(state.pausedAll).toBe(true);
      expect(getQueueBlockReason(state)).toBe("paused");
      expect(state.items.map((i) => i.status)).toEqual(["paused", "paused", "paused"]);
      expect(state.items.every((i) => i.nextRetryAtMs === null)).toBe(true);

      state = resumeAllDownloads(state, T0 + 20);
      expect(state.pausedAll).toBe(false);
      expect(state.items.map((i) => i.status)).toEqual(["downloading", "queued", "queued"]);
    });

    test("individual pause, resume, remove, cancel, and deduplication work cleanly", () => {
      let state = createOfflineQueueState({ maxConcurrent: 1 });
      state = enqueueOfflineItem(state, { id: "dl1", trackId: "t1", title: "One", totalBytes: 1_000 }, T0);
      // Duplicate by trackId is ignored.
      const afterDup = enqueueOfflineItem(state, { id: "dl1-dup", trackId: "t1", title: "Dup", totalBytes: 500 }, T0);
      expect(afterDup).toBe(state);

      state = enqueueOfflineItem(state, { id: "dl2", trackId: "t2", title: "Two", totalBytes: 1_000 }, T0 + 1);
      state = pauseOfflineItem(state, "dl1", T0 + 5);
      expect(state.items.map((i) => i.status)).toEqual(["paused", "downloading"]);

      state = resumeOfflineItem(state, "dl1", T0 + 10);
      expect(state.items.map((i) => i.status)).toEqual(["queued", "downloading"]);

      state = cancelOfflineItem(state, "dl2", T0 + 15);
      expect(state.items.map((i) => i.status)).toEqual(["downloading", "canceled"]);

      state = markOfflineItemCompleted(state, "dl1", T0 + 20);
      state = clearFinishedItems(state);
      expect(state.items).toHaveLength(0);

      state = enqueueOfflineItem(state, { id: "dl3", trackId: "t3", title: "Three", totalBytes: 1_000 }, T0 + 30);
      state = removeOfflineItem(state, "dl3", T0 + 35);
      expect(state.items).toHaveLength(0);
    });
  });

  describe("exponential retry backoff", () => {
    test("doubles delay per attempt and caps at maxDelayMs", () => {
      expect(computeRetryBackoffMs(0)).toBe(0);
      expect(computeRetryBackoffMs(1)).toBe(DEFAULT_OFFLINE_RETRY_POLICY.baseDelayMs);
      expect(computeRetryBackoffMs(2)).toBe(2_000);
      expect(computeRetryBackoffMs(3)).toBe(4_000);
      expect(computeRetryBackoffMs(4)).toBe(8_000);
      expect(computeRetryBackoffMs(10)).toBe(DEFAULT_OFFLINE_RETRY_POLICY.maxDelayMs);
      expect(computeRetryBackoffMs(500)).toBe(DEFAULT_OFFLINE_RETRY_POLICY.maxDelayMs);
    });

    test("supports deterministic jitter within bounds", () => {
      const policy = { baseDelayMs: 2_000, factor: 2, maxDelayMs: 10_000, jitterRatio: 0.25 };
      expect(computeRetryBackoffMs(1, policy, 0)).toBe(1_500);
      expect(computeRetryBackoffMs(1, policy, 0.5)).toBe(2_000);
      expect(computeRetryBackoffMs(1, policy, 1)).toBe(2_500);
      expect(computeRetryBackoffMs(10, policy, 1)).toBe(10_000);
    });

    test("schedules retry backoff then transitions to failed after maxRetries", () => {
      let state = createOfflineQueueState({
        maxConcurrent: 1,
        retryPolicy: { baseDelayMs: 1_000, factor: 2, maxDelayMs: 5_000, maxRetries: 2 },
      });
      state = enqueueOfflineItem(state, { id: "dl1", trackId: "t1", title: "Flaky", totalBytes: 1_000 }, T0);

      // 1st failure -> 1s backoff
      state = markOfflineItemFailed(state, "dl1", "network reset", T0 + 100);
      expect(state.items[0].status).toBe("waiting_retry");
      expect(state.items[0].attempt).toBe(1);
      expect(state.items[0].nextRetryAtMs).toBe(T0 + 1_100);

      // Not due yet
      expect(tickOfflineQueue(state, T0 + 1_099).items[0].status).toBe("waiting_retry");
      // Due -> promoted back to downloading
      state = tickOfflineQueue(state, T0 + 1_100);
      expect(state.items[0].status).toBe("downloading");

      // 2nd failure -> 2s backoff
      state = markOfflineItemFailed(state, "dl1", "503", T0 + 1_200);
      expect(state.items[0].status).toBe("waiting_retry");
      expect(state.items[0].attempt).toBe(2);
      expect(state.items[0].nextRetryAtMs).toBe(T0 + 3_200);

      state = tickOfflineQueue(state, T0 + 3_200);
      expect(state.items[0].status).toBe("downloading");

      // 3rd failure -> exhausted
      state = markOfflineItemFailed(state, "dl1", "still 503", T0 + 3_300);
      expect(state.items[0].status).toBe("failed");
      expect(state.items[0].attempt).toBe(3);
      expect(state.items[0].nextRetryAtMs).toBeNull();
      expect(state.items[0].lastError).toBe("still 503");

      // Manual resume resets attempts and re-queues.
      state = resumeOfflineItem(state, "dl1", T0 + 4_000);
      expect(state.items[0].status).toBe("downloading");
      expect(state.items[0].attempt).toBe(0);
      expect(state.items[0].lastError).toBeNull();
    });
  });

  describe("ETA calculation and aggregate progress percentage", () => {
    test("calculates and formats ETA accurately", () => {
      expect(calculateEtaMs(0, 1_000)).toBe(0);
      expect(calculateEtaMs(1_000, 0)).toBeNull();
      expect(calculateEtaMs(1_000, Number.NaN)).toBeNull();
      expect(calculateEtaMs(5_000, 1_000)).toBe(5_000);
      expect(calculateEtaMs(1_500, 1_000)).toBe(1_500);

      expect(formatEta(null)).toBe("");
      expect(formatEta(0)).toBe("0:00");
      expect(formatEta(1_200)).toBe("0:02");
      expect(formatEta(65_000)).toBe("1:05");
      expect(formatEta(3_661_000)).toBe("1:01:01");
    });

    test("computes aggregate percentage, byte totals, speed, and ETA across mixed statuses", () => {
      let state = createOfflineQueueState({ maxConcurrent: 2 });
      state = enqueueOfflineItem(state, { id: "dl1", trackId: "t1", title: "One", totalBytes: 1_000 }, T0);
      state = enqueueOfflineItem(state, { id: "dl2", trackId: "t2", title: "Two", totalBytes: 3_000 }, T0);
      state = enqueueOfflineItem(state, { id: "dl3", trackId: "t3", title: "Three", totalBytes: 1_000 }, T0);

      state = markOfflineItemCompleted(state, "dl1", T0 + 10);
      state = updateOfflineItemProgress(state, "dl2", 1_500, { speedBytesPerSec: 500, nowMs: T0 + 20 });
      state = cancelOfflineItem(state, "dl3", T0 + 30);

      // Non-canceled: dl1 (1000/1000) + dl2 (1500/3000) = 2500 / 4000 = 62.5%
      const progress = computeOfflineQueueProgress(state);
      expect(progress.totalItems).toBe(2);
      expect(progress.completedItems).toBe(1);
      expect(progress.downloadingItems).toBe(1);
      expect(progress.totalBytes).toBe(4_000);
      expect(progress.downloadedBytes).toBe(2_500);
      expect(progress.remainingBytes).toBe(1_500);
      expect(progress.percent).toBeCloseTo(62.5, 5);
      expect(progress.speedBytesPerSec).toBe(500);
      expect(progress.etaMs).toBe(3_000);
      expect(progress.isActive).toBe(true);
      expect(progress.isDone).toBe(false);

      expect(calculateItemProgressPercent(state.items[0])).toBe(100);
      expect(calculateItemProgressPercent(state.items[1])).toBe(50);

      // Override speed recalculates ETA without mutating state.
      const withOverride = computeOfflineQueueProgress(state, 1_500);
      expect(withOverride.etaMs).toBe(1_000);
    });

    test("falls back to item ratio when totalBytes are unknown and clamps overflows", () => {
      let state = createOfflineQueueState({ maxConcurrent: 2 });
      state = enqueueOfflineItem(state, { id: "dl1", trackId: "t1", title: "One" }, T0);
      state = enqueueOfflineItem(state, { id: "dl2", trackId: "t2", title: "Two" }, T0);

      state = markOfflineItemCompleted(state, "dl1", T0 + 10);
      const progress = computeOfflineQueueProgress(state);
      expect(progress.percent).toBe(50);
      expect(progress.etaMs).toBeNull();

      state = markOfflineItemCompleted(state, "dl2", T0 + 20);
      const done = computeOfflineQueueProgress(state);
      expect(done.percent).toBe(100);
      expect(done.etaMs).toBe(0);
      expect(done.isDone).toBe(true);
    });

    test("does not mutate previous state objects", () => {
      const initial = createOfflineQueueState();
      const snapshot = structuredClone(initial);
      const withItem = enqueueOfflineItem(initial, { id: "dl1", trackId: "t1", title: "One", totalBytes: 1_000 }, T0);
      expect(initial).toEqual(snapshot);
      expect(withItem).not.toBe(initial);

      const itemSnapshot = structuredClone(withItem.items[0]);
      const progressed = updateOfflineItemProgress(withItem, "dl1", 9_999, { speedBytesPerSec: 100 });
      expect(withItem.items[0]).toEqual(itemSnapshot);
      expect(progressed.items[0].bytesDownloaded).toBe(1_000);
    });
  });
});

describe("offline_queue_model adversarial D2 regressions", () => {
  test("clamps retry timestamps and rejects null enqueue input", () => {
    let state = createOfflineQueueState({
      maxConcurrent: 1,
      retryPolicy: { baseDelayMs: 1e308, maxDelayMs: 1e308 },
    });
    expect(enqueueOfflineItem(state, null as never, 0)).toBe(state);
    state = enqueueOfflineItem(state, { id: "a", trackId: "t", title: "T" }, Number.MAX_VALUE);
    state = markOfflineItemFailed(state, "a", "err", Number.MAX_VALUE);
    expect(state.items[0].nextRetryAtMs).toBe(Number.MAX_SAFE_INTEGER);
    expect(Number.isFinite(state.items[0].nextRetryAtMs ?? Number.NaN)).toBe(true);
  });

  test("handles 50k item states and hostile numeric progress", () => {
    const base = createOfflineQueueState({ maxConcurrent: 2 });
    const items = Array.from({ length: 50000 }, (_, i) => ({
      id: "i" + i,
      trackId: "t" + i,
      title: "T" + i,
      status: i % 3 === 0 ? "completed" : i % 3 === 1 ? "queued" : "downloading",
      bytesDownloaded: i % 2 === 0 ? 500 : Number.NaN,
      totalBytes: 1000,
      speedBytesPerSec: Number.POSITIVE_INFINITY,
      attempt: 0,
      maxRetries: 3,
      nextRetryAtMs: null,
      lastError: null,
      addedAtMs: 0,
      updatedAtMs: 0,
      completedAtMs: null,
    }));
    const progress = computeOfflineQueueProgress({ ...base, items } as never, Number.NaN);
    expect(progress.totalItems).toBe(50000);
    expect(Number.isFinite(progress.percent)).toBe(true);
    expect(Number.isFinite(progress.speedBytesPerSec)).toBe(true);
    expect(progress.downloadingItems).toBe(16666);
    const empty = computeOfflineQueueProgress(createOfflineQueueState());
    expect(empty.totalItems).toBe(0);
    expect(empty.isDone).toBe(false);
  });
});

describe("offline_queue_model downloads-tab helpers", () => {
  const mkItem = (id: string, status: OfflineQueueItemStatus): OfflineQueueItem => ({
    id,
    trackId: "tr-" + id,
    title: "Track " + id,
    artist: "Artist",
    status,
    bytesDownloaded: 0,
    totalBytes: 1000,
    speedBytesPerSec: 0,
    attempt: 0,
    maxRetries: 3,
    nextRetryAtMs: null,
    lastError: null,
    addedAtMs: T0,
    updatedAtMs: T0,
    completedAtMs: null,
  });

  test("format option catalogs expose the expected ids and labels", () => {
    expect(DOWNLOAD_FORMAT_OPTIONS.map((o) => o.id)).toEqual([
      "audio",
      "360p",
      "480p",
      "720p",
      "1080p",
      "1440p",
      "2160p",
    ]);
    expect(DOWNLOAD_FORMAT_OPTIONS[0].label).toBe("Audio Only");
    expect(SUBTITLE_LANG_OPTIONS.map((o) => o.id)).toEqual(["off", "en", "hi", "es", "ja"]);
    expect(SUBTITLE_LANG_OPTIONS[0].label).toBe("Off");
    expect(SUBTITLE_FORMAT_OPTIONS.map((o) => o.id)).toEqual(["vtt", "srt"]);
    expect(SUBTITLE_FORMAT_OPTIONS.map((o) => o.label)).toEqual(["VTT", "SRT"]);
    expect(OFFLINE_QUEUE_BUCKET_OPTIONS.map((o) => o.label)).toEqual([
      "All",
      "Active",
      "Paused",
      "Failed",
      "Done",
    ]);
  });

  test("filterQueueItemsByBucket partitions items by bucket without mutating input", () => {
    const input: OfflineQueueItem[] = [
      mkItem("q", "queued"),
      mkItem("d", "downloading"),
      mkItem("w", "waiting_retry"),
      mkItem("p", "paused"),
      mkItem("f", "failed"),
      mkItem("c", "completed"),
      mkItem("x", "canceled"),
    ];
    const snapshot = input.map((i) => i.id);
    const ids = (bucket: string): string[] => filterQueueItemsByBucket(input, bucket).map((i) => i.id);

    expect(ids("active")).toEqual(["q", "d", "w"]);
    expect(ids("paused")).toEqual(["p"]);
    expect(ids("failed")).toEqual(["f"]);
    expect(ids("completed")).toEqual(["c"]);
    expect(ids("all")).toEqual(["q", "d", "w", "p", "f", "c"]);
    expect(ids("unknown-bucket")).toEqual(["q", "d", "w", "p", "f", "c"]);
    expect(filterQueueItemsByBucket(input, "all")).not.toBe(input);
    expect(input.map((i) => i.id)).toEqual(snapshot);
    expect(filterQueueItemsByBucket(null as never, "all")).toEqual([]);
    expect(filterQueueItemsByBucket([null, undefined, { id: "bad" }] as never, "failed")).toEqual([]);
  });

  test("countQueueItemsByBucket counts each bucket and excludes canceled from all", () => {
    const items: OfflineQueueItem[] = [
      mkItem("q", "queued"),
      mkItem("d", "downloading"),
      mkItem("w", "waiting_retry"),
      mkItem("p", "paused"),
      mkItem("f", "failed"),
      mkItem("c", "completed"),
      mkItem("x", "canceled"),
    ];
    expect(countQueueItemsByBucket(items)).toEqual({
      all: 6,
      active: 3,
      paused: 1,
      failed: 1,
      completed: 1,
    });
    expect(countQueueItemsByBucket(null as never)).toEqual({
      all: 0,
      active: 0,
      paused: 0,
      failed: 0,
      completed: 0,
    });
    for (const bucket of ["all", "active", "paused", "failed", "completed"] as const) {
      expect(countQueueItemsByBucket(items)[bucket]).toBe(filterQueueItemsByBucket(items, bucket).length);
    }
  });

  test("formatQueueStatusLabel maps every status to a display label", () => {
    expect(formatQueueStatusLabel("queued")).toBe("Queued");
    expect(formatQueueStatusLabel("downloading")).toBe("Downloading");
    expect(formatQueueStatusLabel("paused")).toBe("Paused");
    expect(formatQueueStatusLabel("waiting_retry")).toBe("Retrying");
    expect(formatQueueStatusLabel("completed")).toBe("Done");
    expect(formatQueueStatusLabel("failed")).toBe("Failed");
    expect(formatQueueStatusLabel("canceled")).toBe("Canceled");
    expect(formatQueueStatusLabel("nope" as never)).toBe("Unknown");
  });

  test("formatDownloadSpeed formats IEC units and sanitizes bad input", () => {
    expect(formatDownloadSpeed(0)).toBe("0 B/s");
    expect(formatDownloadSpeed(-5)).toBe("0 B/s");
    expect(formatDownloadSpeed(Number.NaN)).toBe("0 B/s");
    expect(formatDownloadSpeed(Number.POSITIVE_INFINITY)).toBe("0 B/s");
    expect(formatDownloadSpeed(512)).toBe("512 B/s");
    expect(formatDownloadSpeed(1024)).toBe("1.0 KiB/s");
    expect(formatDownloadSpeed(1536)).toBe("1.5 KiB/s");
    expect(formatDownloadSpeed(5 * 1024 * 1024)).toBe("5.0 MiB/s");
    expect(formatDownloadSpeed(3 * 1024 * 1024 * 1024)).toBe("3.0 GiB/s");
  });

  test("redactOfflineError strips URLs, signed params and caps length", () => {
    expect(redactOfflineError(null)).toBe("");
    expect(redactOfflineError(undefined)).toBe("");
    expect(redactOfflineError("   ")).toBe("");
    expect(redactOfflineError("HTTP 403 for https://rr1.googlevideo.com/videoplayback?expire=1&sig=abc&token=secret")).toBe(
      "HTTP 403 for [redacted-url]",
    );
    expect(redactOfflineError("failed token=abc123&sig=xyz retry")).not.toContain("abc123");
    expect(redactOfflineError("failed token=abc123&sig=xyz retry")).not.toContain("xyz");
    expect(redactOfflineError("boom   with\n\nspaces")).toBe("boom with spaces");
    const long = redactOfflineError("x".repeat(400));
    expect(long.length).toBeLessThanOrEqual(160);
    expect(long.endsWith("...")).toBe(true);
  });

  test("handles hostile inputs without throwing", () => {
    expect(filterQueueItemsByBucket(undefined as never, undefined as never)).toEqual([]);
    expect(countQueueItemsByBucket(undefined as never).all).toBe(0);
    expect(formatDownloadSpeed(Number.NEGATIVE_INFINITY)).toBe("0 B/s");
    expect(redactOfflineError(123 as never)).toBe("");
  });
});

const HEX_COLOR_RE_UX = /#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/g;

function stripUxComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
}

function openingTagsUx(code: string): string[] {
  const tags: string[] = [];
  let i = 0;
  while (i < code.length) {
    const lt = code.indexOf("<", i);
    if (lt === -1) break;
    const next = code[lt + 1];
    if (!next || !/[A-Za-z]/.test(next)) {
      i = lt + 1;
      continue;
    }
    let j = lt + 1;
    let depth = 0;
    let quote = "";
    while (j < code.length) {
      const ch = code[j]!;
      if (quote) {
        if (ch === "\\" && code[j - 1] !== "\\") {
          j += 2;
          continue;
        }
        if (ch === quote) quote = "";
        j++;
        continue;
      }
      if (ch === '"' || ch === "'" || ch === "`") {
        quote = ch;
        j++;
        continue;
      }
      if (ch === "{") depth++;
      else if (ch === "}") depth--;
      else if (ch === ">" && depth === 0) {
        j++;
        break;
      }
      j++;
    }
    tags.push(code.slice(lt, j));
    i = j;
  }
  return tags;
}

describe("LibraryDownloadsTab static UX contract", () => {
  const raw = readFileSync(join(import.meta.dir, "..", "native", "library", "LibraryDownloadsTab.tsx"), "utf8");
  const code = stripUxComments(raw);

  test("source is present and uses semantic theme tokens only", () => {
    expect(raw.length).toBeGreaterThan(2000);
    expect(code).toContain("export interface LibraryDownloadsTabProps");
    expect(code).toContain("t.tokens.");
    expect(code).toContain("parseColorToRgba(");
    expect(code.match(HEX_COLOR_RE_UX) ?? []).toEqual([]);
  });

  test("contains zero glass/blur layers and zero raw lit_chars", () => {
    expect(code).not.toMatch(/\bblur\b/i);
    expect(code).not.toMatch(/\bbackdropFilter\b/i);
    expect(code).not.toMatch(/\bglassEffect\b/i);
    expect(code).not.toMatch(/\bglassProps\s*\(/);
    expect(code).not.toMatch(/\blit_chars\b/);
  });

  test("every interactive button is labelled and keeps a >= 44pt hit target", () => {
    const buttons = openingTagsUx(code).filter((tag) => /\brole\s*=\s*["'](?:button|tab|switch)["']/.test(tag));
    expect(buttons.length).toBeGreaterThanOrEqual(6);
    for (const tag of buttons) {
      expect(tag).toContain("accessibilityLabel=");
      expect(tag).toMatch(/minWidth:\s*44\b/);
      expect(tag).toMatch(/minHeight:\s*44\b/);
    }
  });

  test("exposes storage, format picker, filter tabs, queue rows and empty state", () => {
    expect(code).toContain("downloads-storage-card");
    expect(code).toContain("downloads-storage-bar");
    expect(code).toContain("Purge Failed");
    expect(code).toContain("Clean .part");
    expect(code).toContain("Purge All");
    expect(code).toContain("downloads-purge-confirm");
    expect(code).toContain("pendingPurge");
    expect(code).toContain("OFFLINE_QUEUE_BUCKET_OPTIONS");
    expect(code).toContain("DOWNLOAD_FORMAT_OPTIONS");
    expect(code).toContain("SUBTITLE_LANG_OPTIONS");
    expect(code).toContain("SUBTITLE_FORMAT_OPTIONS");
    expect(code).toContain("Pause All");
    expect(code).toContain("Resume All");
    expect(code).toContain("downloads-empty");
    expect(code).toContain("filterQueueItemsByBucket");
    expect(code).toContain("formatStorageBytes");
    expect(code).toContain("redactOfflineError");
    expect(code).toContain('role="alert"');
  });

  test("declares every required callback prop as optional", () => {
    for (const prop of [
      "onPauseItem",
      "onResumeItem",
      "onRetryItem",
      "onRemoveItem",
      "onPauseAll",
      "onResumeAll",
      "onFormatChange",
      "onSubtitleLangChange",
      "onSubtitleFormatChange",
      "onPurgeFailed",
      "onPurgeStaleParts",
      "onPurgeAll",
      "onDismissError",
      "onPlayOffline",
    ]) {
      expect(code).toMatch(new RegExp(prop + "\\?:"));
    }
  });
});
