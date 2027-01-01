import { describe, expect, it } from "bun:test";
import {
  DEFAULT_FREE_SPACE_CRITICAL_BYTES,
  DEFAULT_FREE_SPACE_WARN_BYTES,
  DEFAULT_STALE_PART_MAX_AGE_MS,
  canSafelyStoreBytes,
  computeStorageBreakdown,
  evaluateStorageWarning,
  formatStorageBytes,
  formatStoragePercent,
  isPartFileName,
  isStalePartEntry,
  planStorageEviction,
  type StorageEntry,
} from "./storage_manager";

const MIB = 1024 * 1024;
const GIB = 1024 * MIB;
const HOUR = 60 * 60 * 1000;
const NOW = 1_760_000_000_000;

function makeEntries(): StorageEntry[] {
  return [
    { id: "audio-1", category: "audio", bytes: 40 * MIB, lastAccessedMs: NOW - 10 * HOUR },
    { id: "audio-2", category: "audio", bytes: 60 * MIB, lastAccessedMs: NOW - 2 * HOUR, pinned: true },
    { id: "art-1", category: "artwork", bytes: 10 * MIB, lastAccessedMs: NOW - 8 * HOUR },
    { id: "art-2", category: "artwork", bytes: 5 * MIB, lastAccessedMs: NOW - 1 * HOUR },
    { id: "lyr-1", category: "lyrics", bytes: 2 * MIB, lastAccessedMs: NOW - 12 * HOUR },
    { id: "part-stale", category: "temp_part", bytes: 15 * MIB, lastAccessedMs: NOW - 30 * HOUR },
    { id: "part-active", category: "temp_part", bytes: 8 * MIB, lastAccessedMs: NOW - 48 * HOUR, active: true },
    { id: "part-fresh", category: "temp_part", bytes: 4 * MIB, lastAccessedMs: NOW - 1 * HOUR },
  ];
}

describe("storage_manager helpers", () => {
  it("detects .part filenames case-insensitively", () => {
    expect(isPartFileName("track-123.opus.part")).toBe(true);
    expect(isPartFileName("TRACK.PART ")).toBe(true);
    expect(isPartFileName("track-123.opus")).toBe(false);
    expect(isPartFileName("partial.mp3")).toBe(false);
  });

  it("identifies stale temp .part entries without flagging active or fresh ones", () => {
    expect(
      isStalePartEntry(
        { id: "s", category: "temp_part", bytes: 100, lastAccessedMs: NOW - DEFAULT_STALE_PART_MAX_AGE_MS },
        NOW,
      ),
    ).toBe(true);
    expect(
      isStalePartEntry(
        { id: "a", category: "temp_part", bytes: 100, lastAccessedMs: NOW - 72 * HOUR, active: true },
        NOW,
      ),
    ).toBe(false);
    expect(
      isStalePartEntry(
        { id: "f", category: "temp_part", bytes: 100, lastAccessedMs: NOW - 2 * HOUR },
        NOW,
      ),
    ).toBe(false);
    expect(
      isStalePartEntry(
        { id: "c", category: "temp_part", bytes: 100, lastAccessedMs: NOW - 1 * HOUR, createdMs: NOW - 30 * HOUR },
        NOW,
      ),
    ).toBe(true);
    expect(
      isStalePartEntry(
        { id: "au", category: "audio", bytes: 100, lastAccessedMs: NOW - 99 * HOUR },
        NOW,
      ),
    ).toBe(false);
  });

  it("formats byte counts with IEC units and sanitizes bad inputs", () => {
    expect(formatStorageBytes(0)).toBe("0 B");
    expect(formatStorageBytes(-50)).toBe("0 B");
    expect(formatStorageBytes(Number.NaN)).toBe("0 B");
    expect(formatStorageBytes(512)).toBe("512 B");
    expect(formatStorageBytes(1536)).toBe("1.5 KiB");
    expect(formatStorageBytes(12 * MIB)).toBe("12.0 MiB");
    expect(formatStorageBytes(2 * GIB)).toBe("2.0 GiB");
  });
});

describe("computeStorageBreakdown", () => {
  it("breaks down bytes, counts, shares, stale .part, pinned, and evictable totals", () => {
    const entries = makeEntries();
    const snapshot = structuredClone(entries);

    const b = computeStorageBreakdown(entries, {
      quotaBytes: 200 * MIB,
      freeSpaceBytes: 4 * GIB,
      nowMs: NOW,
    });

    expect(entries).toEqual(snapshot); // no mutation
    expect(b.totalBytes).toBe(144 * MIB);
    expect(b.totalCount).toBe(8);
    expect(b.byCategory.audio.bytes).toBe(100 * MIB);
    expect(b.byCategory.audio.count).toBe(2);
    expect(b.byCategory.artwork.bytes).toBe(15 * MIB);
    expect(b.byCategory.artwork.count).toBe(2);
    expect(b.byCategory.lyrics.bytes).toBe(2 * MIB);
    expect(b.byCategory.lyrics.count).toBe(1);
    expect(b.byCategory.temp_part.bytes).toBe(27 * MIB);
    expect(b.byCategory.temp_part.count).toBe(3);

    expect(b.stalePartBytes).toBe(15 * MIB);
    expect(b.stalePartCount).toBe(1);
    expect(b.pinnedBytes).toBe(60 * MIB);
    // total (144) - pinned (60) - active .part (8) = 76 MiB
    expect(b.evictableBytes).toBe(76 * MIB);

    expect(b.remainingQuotaBytes).toBe(56 * MIB);
    expect(b.overQuotaBytes).toBe(0);
    expect(b.usedPercent).toBe(72);
    expect(b.byCategory.audio.shareOfTotal).toBeCloseTo(100 / 144, 6);
    expect(b.byCategory.audio.shareOfQuota).toBeCloseTo(0.5, 6);
    expect(b.warning.level).toBe("warning");
    expect(b.warning.reasons).toContain("stale_temp_parts");
    expect(b.warning.safeToDownload).toBe(true);
  });

  it("handles empty input and sanitizes negative/non-finite entry sizes", () => {
    const empty = computeStorageBreakdown([], { freeSpaceBytes: 5 * GIB, nowMs: NOW });
    expect(empty.totalBytes).toBe(0);
    expect(empty.warning.level).toBe("ok");
    expect(empty.warning.safeToDownload).toBe(true);
    expect(empty.quotaRatio).toBeNull();
    expect(empty.usedPercent).toBeNull();

    const dirty = computeStorageBreakdown([
      { id: "n", category: "audio", bytes: -100, lastAccessedMs: NOW },
      { id: "nan", category: "artwork", bytes: Number.NaN, lastAccessedMs: NOW },
      { id: "inf", category: "lyrics", bytes: Number.POSITIVE_INFINITY, lastAccessedMs: NOW },
      { id: "frac", category: "audio", bytes: 42.9, lastAccessedMs: NOW },
    ]);
    expect(dirty.totalBytes).toBe(42);
    expect(dirty.byCategory.audio.bytes).toBe(42);
    expect(dirty.byCategory.artwork.bytes).toBe(0);
  });

  it("handles zero quota deterministically", () => {
    const b = computeStorageBreakdown(
      [{ id: "a", category: "audio", bytes: 1024, lastAccessedMs: NOW }],
      { quotaBytes: 0, nowMs: NOW },
    );
    expect(b.overQuotaBytes).toBe(1024);
    expect(b.quotaRatio).toBe(Infinity);
    expect(b.usedPercent).toBeNull();
    expect(b.warning.level).toBe("critical");
    expect(b.warning.reasons).toContain("quota_exceeded");
  });
});

describe("evaluateStorageWarning & canSafelyStoreBytes", () => {
  it("flags ok, warning, and critical free-space thresholds", () => {
    expect(
      evaluateStorageWarning({ totalBytes: 100 * MIB, freeSpaceBytes: DEFAULT_FREE_SPACE_WARN_BYTES + 1 }).level,
    ).toBe("ok");

    const warn = evaluateStorageWarning({
      totalBytes: 100 * MIB,
      freeSpaceBytes: DEFAULT_FREE_SPACE_WARN_BYTES,
    });
    expect(warn.level).toBe("warning");
    expect(warn.reasons).toEqual(["low_free_space"]);
    expect(warn.safeToDownload).toBe(true);

    const crit = evaluateStorageWarning({
      totalBytes: 100 * MIB,
      freeSpaceBytes: DEFAULT_FREE_SPACE_CRITICAL_BYTES,
    });
    expect(crit.level).toBe("critical");
    expect(crit.reasons).toEqual(["critical_free_space"]);
    expect(crit.safeToDownload).toBe(false);
  });

  it("blocks downloads that would breach critical free-space or quota thresholds", () => {
    const blockedByDisk = canSafelyStoreBytes({
      currentTotalBytes: 100 * MIB,
      additionalBytes: 300 * MIB,
      freeSpaceBytes: 500 * MIB, // leaves 200 MiB <= 256 MiB critical
    });
    expect(blockedByDisk.allowed).toBe(false);
    expect(blockedByDisk.projectedFreeSpaceBytes).toBe(200 * MIB);
    expect(blockedByDisk.warning.reasons).toContain("critical_free_space");

    const blockedByQuota = canSafelyStoreBytes({
      currentTotalBytes: 90 * MIB,
      additionalBytes: 15 * MIB,
      quotaBytes: 100 * MIB,
      freeSpaceBytes: 10 * GIB,
    });
    expect(blockedByQuota.allowed).toBe(false);
    expect(blockedByQuota.warning.reasons).toContain("quota_exceeded");

    const allowed = canSafelyStoreBytes({
      currentTotalBytes: 50 * MIB,
      additionalBytes: 10 * MIB,
      quotaBytes: 100 * MIB,
      freeSpaceBytes: 5 * GIB,
    });
    expect(allowed.allowed).toBe(true);
    expect(allowed.projectedQuotaBytes).toBe(60 * MIB);
  });
});

describe("planStorageEviction", () => {
  it("evicts stale .part first, then lyrics, artwork, audio by LRU, skipping active .part and pinned", () => {
    const entries = makeEntries();
    const plan = planStorageEviction(entries, {
      targetBytesToFree: 70 * MIB,
      nowMs: NOW,
    });

    expect(plan.satisfied).toBe(true);
    expect(plan.skippedPinnedCount).toBe(1);
    expect(plan.skippedActivePartCount).toBe(1);
    expect(plan.candidates.map((c) => c.id)).toEqual([
      "part-stale", // 15 MiB (stale_part)
      "part-fresh", // 4 MiB (temp_part)
      "lyr-1",      // 2 MiB (lyrics)
      "art-1",      // 10 MiB (artwork, older)
      "art-2",      // 5 MiB (artwork, newer)
      "audio-1",    // 40 MiB (audio, unpinned)
    ]);
    expect(plan.candidates[0]?.reason).toBe("stale_part");
    expect(plan.candidates[2]?.reason).toBe("lru");
    expect(plan.reclaimedBytes).toBe(76 * MIB);
    expect(plan.remainingDeficitBytes).toBe(0);
    expect(plan.projectedTotalBytes).toBe(68 * MIB);
  });

  it("derives target from quota overage and free-space deficit", () => {
    const entries = makeEntries(); // total 144 MiB
    const plan = planStorageEviction(entries, {
      quotaBytes: 130 * MIB,         // deficit 14 MiB
      freeSpaceBytes: 240 * MIB,     // deficit 16 MiB to reach 256 MiB critical floor
      minFreeSpaceBytes: 256 * MIB,
      nowMs: NOW,
    });

    expect(plan.targetBytesToFree).toBe(16 * MIB);
    expect(plan.candidates.map((c) => c.id)).toEqual(["part-stale", "part-fresh"]);
    expect(plan.reclaimedBytes).toBe(19 * MIB);
    expect(plan.projectedFreeSpaceBytes).toBe(259 * MIB);
    expect(plan.satisfied).toBe(true);
  });

  it("returns unsatisfied plan when protected categories or pinned items block reclamation", () => {
    const entries = makeEntries();
    const plan = planStorageEviction(entries, {
      targetBytesToFree: 100 * MIB,
      protectedCategories: ["audio"],
      nowMs: NOW,
    });

    expect(plan.satisfied).toBe(false);
    expect(plan.reclaimedByCategory.audio).toBe(0);
    expect(plan.reclaimedBytes).toBe(36 * MIB);
    expect(plan.remainingDeficitBytes).toBe(64 * MIB);
  });

  it("evicts pinned items only after unpinned items when includePinned is true", () => {
    const entries = makeEntries();
    const plan = planStorageEviction(entries, {
      targetBytesToFree: 100 * MIB,
      includePinned: true,
      nowMs: NOW,
    });

    expect(plan.satisfied).toBe(true);
    expect(plan.skippedPinnedCount).toBe(0);
    expect(plan.candidates.at(-1)?.id).toBe("audio-2");
  });

  it("returns an empty satisfied plan when no reclamation is needed", () => {
    const plan = planStorageEviction(makeEntries(), {
      targetBytesToFree: 0,
      quotaBytes: 500 * MIB,
      freeSpaceBytes: 5 * GIB,
      nowMs: NOW,
    });
    expect(plan.targetBytesToFree).toBe(0);
    expect(plan.candidates).toEqual([]);
    expect(plan.satisfied).toBe(true);
  });

  it("breaks LRU timestamp ties deterministically by larger size then id ascending", () => {
    const tied: StorageEntry[] = [
      { id: "c", category: "artwork", bytes: 10 * MIB, lastAccessedMs: 100 },
      { id: "b", category: "artwork", bytes: 20 * MIB, lastAccessedMs: 100 },
      { id: "a", category: "artwork", bytes: 20 * MIB, lastAccessedMs: 100 },
    ];
    const plan = planStorageEviction(tied, { targetBytesToFree: 45 * MIB, nowMs: NOW });
    expect(plan.candidates.map((c) => c.id)).toEqual(["a", "b", "c"]);
  });
});

describe("storage_manager adversarial D2 regressions", () => {
  it("ignores unknown/prototype categories and null entries while keeping totals consistent", () => {
    const entries = [
      null as never,
      { id: "bad", category: "bogus" as never, bytes: 100, lastAccessedMs: 0 },
      { id: "proto", category: "__proto__" as never, bytes: 100, lastAccessedMs: 0 },
      { id: "ok", category: "audio" as const, bytes: 50.9, lastAccessedMs: 0 },
    ];
    const b = computeStorageBreakdown(entries, { quotaBytes: 100 });
    expect(b.totalBytes).toBe(50);
    expect(b.totalCount).toBe(1);
    expect(b.byCategory.audio.bytes).toBe(50);
    expect(({} as Record<string, unknown>).bytes).toBeUndefined();
    expect(computeStorageBreakdown(null as never).totalBytes).toBe(0);
    const plan = planStorageEviction(entries, { targetBytesToFree: 1000 });
    expect(plan.candidates.map((c) => c.id)).toEqual(["ok"]);
    expect(plan.satisfied).toBe(false);
    expect(planStorageEviction(null as never, { targetBytesToFree: 10 }).candidates).toEqual([]);
    expect(evaluateStorageWarning(null as never).level).toBe("ok");
    expect(canSafelyStoreBytes(null as never).allowed).toBe(true);
  });

  it("handles 50k entries deterministically with NaN/Infinity numbers", () => {
    const entries: StorageEntry[] = Array.from({ length: 50000 }, (_, i) => ({
      id: "e" + i,
      category: (i % 4 === 0 ? "temp_part" : i % 4 === 1 ? "lyrics" : i % 4 === 2 ? "artwork" : "audio") as StorageEntry["category"],
      bytes: i % 5 === 0 ? Number.NaN : i % 7 === 0 ? Number.POSITIVE_INFINITY : 1024,
      lastAccessedMs: i,
      active: false,
    }));
    const b = computeStorageBreakdown(entries, { quotaBytes: 1_000_000, nowMs: 100000 });
    const validCount = entries.filter((e) => Number.isFinite(e.bytes) && e.bytes > 0).length;
    expect(b.totalBytes).toBe(validCount * 1024);
    expect(Number.isFinite(b.quotaRatio ?? Number.NaN)).toBe(true);
    const plan = planStorageEviction(entries, { targetBytesToFree: 8 * MIB, nowMs: 100000 });
    expect(plan.satisfied).toBe(true);
    expect(plan.reclaimedBytes).toBeGreaterThanOrEqual(8 * MIB);
    expect(Number.isFinite(plan.reclaimedBytes)).toBe(true);
  });

  it("formats used-quota percentages with one decimal and an em dash when unknown", () => {
    expect(formatStoragePercent(null)).toBe("—");
    expect(formatStoragePercent(undefined)).toBe("—");
    expect(formatStoragePercent(Number.NaN)).toBe("—");
    expect(formatStoragePercent(Number.POSITIVE_INFINITY)).toBe("—");
    expect(formatStoragePercent(0)).toBe("0.0%");
    expect(formatStoragePercent(42.34)).toBe("42.3%");
    expect(formatStoragePercent(99.95)).toBe("100.0%");
    expect(formatStoragePercent(120)).toBe("120.0%");
    expect(formatStoragePercent(-10)).toBe("0.0%");
    expect(formatStoragePercent(5000)).toBe("999.9%");
  });
});
