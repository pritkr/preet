import { describe, expect, it } from "bun:test";
import type { QueueEntry, Track } from "./player_model";
import {
  MAX_QUEUE_SNAPSHOTS,
  MAX_QUEUE_SNAPSHOT_ENTRIES,
  MAX_QUEUE_SNAPSHOT_PAYLOAD_BYTES,
  QUEUE_SNAPSHOT_SCHEMA,
  createNamedQueueSnapshot,
  dedupeQueueSnapshots,
  exportQueueSnapshotsJson,
  findNamedQueueSnapshot,
  parseQueueSnapshotsJson,
  queueSnapshotIdForName,
  removeNamedQueueSnapshot,
  restoreNamedQueueSnapshot,
  restoreQueueSnapshot,
  sanitizeQueueSnapshotName,
  saveNamedQueueSnapshot,
  serializeQueueSnapshots,
  type NamedQueueSnapshot,
} from "./queue_snapshot_io";

function mkTrack(videoId: string, extra: Partial<Track> = {}): Track {
  return { videoId, title: `Title ${videoId}`, artist: "Artist", ...extra };
}

function mkEntry(videoId: string, entryId: string = `e-${videoId}`, source: "user" | "radio" = "user"): QueueEntry {
  return { entryId, track: mkTrack(videoId), source };
}

function mkInput(name: string, entries: QueueEntry[] = [mkEntry("v1")]) {
  return {
    name,
    entries,
    activeEntryId: entries[0]?.entryId ?? null,
    positionMs: 1200,
    updatedAtMs: 1000,
  };
}

describe("queue snapshot names and creation", () => {
  it("cleans names and rejects invalid names/empty queues", () => {
    expect(sanitizeQueueSnapshotName("  Night\tDrive\n  ")).toBe("Night Drive");
    expect(queueSnapshotIdForName(" Night Drive ")).toBe("night drive");
    expect(createNamedQueueSnapshot(mkInput("   "))).toBeNull();
    expect(createNamedQueueSnapshot({ ...mkInput("x"), entries: [] })).toBeNull();
    expect(
      createNamedQueueSnapshot({
        ...mkInput("x"),
        entries: [{ entryId: "bad", track: { videoId: "bad id", title: "T", artist: "A" }, source: "user" }],
      }),
    ).toBeNull();
    const longName = "a".repeat(200);
    const snap = createNamedQueueSnapshot(mkInput(longName));
    expect(snap?.name.length).toBe(80);
  });

  it("dedupes entries by videoId, preserves order, and fixes active references", () => {
    const entries: QueueEntry[] = [
      mkEntry("v1", "e1"),
      mkEntry("v2", "e2"),
      mkEntry("v1", "e3"),
      mkEntry("v3", "e1"),
    ];
    const snap = createNamedQueueSnapshot({
      name: "Mix",
      entries,
      activeEntryId: "e3",
      positionMs: 900,
      updatedAtMs: 50,
    });
    expect(snap).not.toBeNull();
    expect(snap!.entries.map((entry) => entry.track.videoId)).toEqual(["v1", "v2", "v3"]);
    // Duplicate e3 (v1) maps back to the kept v1 entry.
    expect(snap!.activeEntryId).toBe("e1");
    expect(snap!.activeIndex).toBe(0);
    // Duplicate entryId e1 on v3 was regenerated uniquely.
    expect(new Set(snap!.entries.map((entry) => entry.entryId)).size).toBe(3);
  });

  it("respects explicit active index and position bounds", () => {
    const [entry] = [mkEntry("v1", "e1")];
    const snap = createNamedQueueSnapshot({
      name: "Idx",
      entries: [mkEntry("v1", "e1"), mkEntry("v2", "e2")],
      activeIndex: 99,
      positionMs: -5,
      updatedAtMs: 10,
    });
    expect(snap?.activeEntryId).toBe("e2");
    expect(snap?.activeIndex).toBe(1);
    expect(snap?.positionMs).toBe(0);
    expect(entry.entryId).toBe("e1");
  });
});

describe("save, dedupe, cap, remove, restore", () => {
  it("replaces same-name snapshots case-insensitively and keeps newest first", () => {
    let list: readonly NamedQueueSnapshot[] = [];
    list = saveNamedQueueSnapshot(list, { ...mkInput("Road Trip"), updatedAtMs: 100 }, 10, 100);
    list = saveNamedQueueSnapshot(list, { ...mkInput("Chill"), updatedAtMs: 200 }, 10, 200);
    list = saveNamedQueueSnapshot(list, { ...mkInput(" road trip ", [mkEntry("v9")]), updatedAtMs: 300 }, 10, 300);
    expect(list.map((s) => s.name)).toEqual(["road trip", "Chill"]);
    expect(list[0]!.entries[0]!.track.videoId).toBe("v9");
    expect(list[1]!.updatedAtMs).toBe(200);
    expect(findNamedQueueSnapshot(list, "ROAD TRIP")?.entries[0]!.track.videoId).toBe("v9");
    expect(findNamedQueueSnapshot(list, "missing")).toBeNull();
  });

  it("caps stored snapshots and per-snapshot entries", () => {
    let list: readonly NamedQueueSnapshot[] = [];
    for (let i = 0; i < MAX_QUEUE_SNAPSHOTS + 5; i += 1) {
      list = saveNamedQueueSnapshot(list, { ...mkInput(`Snap ${i}`), updatedAtMs: i + 1 }, MAX_QUEUE_SNAPSHOTS, i + 1);
    }
    expect(list.length).toBe(MAX_QUEUE_SNAPSHOTS);
    expect(list[0]!.name).toBe(`Snap ${MAX_QUEUE_SNAPSHOTS + 4}`);
    expect(dedupeQueueSnapshots(list, 0)).toEqual([]);

    const many: QueueEntry[] = [];
    for (let i = 0; i < MAX_QUEUE_SNAPSHOT_ENTRIES + 25; i += 1) {
      many.push(mkEntry(`vid${i}`, `e${i}`));
    }
    const big = createNamedQueueSnapshot(mkInput("Big", many));
    expect(big?.entries.length).toBe(MAX_QUEUE_SNAPSHOT_ENTRIES);
  });

  it("removes by name or id and restores a defensive copy", () => {
    const list = saveNamedQueueSnapshot([], mkInput("Saved Mix"), 10, 111);
    expect(removeNamedQueueSnapshot(list, "saved mix")).toEqual([]);
    const restored = restoreNamedQueueSnapshot(list, "Saved Mix");
    expect(restored).not.toBeNull();
    expect(restored!.name).toBe("Saved Mix");
    expect(restored!.entries).toHaveLength(1);
    expect(restored!.entries[0]).not.toBe(list[0]!.entries[0]);
    expect(restored!.entries[0]!.track).not.toBe(list[0]!.entries[0]!.track);
    expect(restored!.positionMs).toBe(1200);
    expect(restoreQueueSnapshot(null)).toBeNull();
  });
});

describe("schema-validated JSON and zero secrets", () => {
  it("round-trips snapshots and strips unknown secret fields and unsafe artwork", () => {
    const dirtyEntry = {
      entryId: "e-secret",
      source: "user",
      cookie: "SAPISID=SECRET_COOKIE_VALUE",
      headers: { Authorization: "Bearer SECRET_HEADER_VALUE" },
      streamUrl: "https://example.invalid/signed?token=SECRET_STREAM_VALUE",
      track: {
        videoId: "v-secret",
        title: "  Song\nName  ",
        artist: "Artist",
        durationSec: 180.12345,
        artworkUrl: "https://img.example.invalid/a.jpg?token=leak#frag",
        extraSecret: "should-drop",
      },
      token: "SECRET_TOKEN_VALUE",
      poToken: "SECRET_PO_VALUE",
    } as unknown as QueueEntry;
    const snap = createNamedQueueSnapshot({
      name: "Secret Test",
      entries: [dirtyEntry],
      activeEntryId: "e-secret",
      positionMs: 42,
      updatedAtMs: 1234,
    });
    const json = serializeQueueSnapshots([snap!], 9999);
    expect(json).not.toContain("SECRET_");
    expect(json).not.toContain("SAPISID");
    expect(json).not.toContain("poToken");
    expect(json).not.toContain("streamUrl");
    expect(json).not.toContain("artworkUrl");
    expect(json).not.toContain("extraSecret");
    const parsed = parseQueueSnapshotsJson(json);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.snapshots).toHaveLength(1);
    const restored = parsed.snapshots[0]!;
    expect(restored.name).toBe("Secret Test");
    expect(restored.entries[0]!.track.title).toBe("Song Name");
    expect(restored.entries[0]!.track.durationSec).toBe(180.123);
    expect(restored.activeEntryId).toBe("e-secret");
    expect(restored.positionMs).toBe(42);
    expect(restored.updatedAtMs).toBe(1234);
    expect(JSON.stringify(parsed)).not.toContain("SECRET_");
  });

  it("keeps safe artwork urls and strips credential-bearing ones", () => {
    const safe = createNamedQueueSnapshot(
      mkInput("Art", [
        {
          entryId: "a",
          source: "user",
          track: mkTrack("v1", { artworkUrl: "https://img.example.invalid/pic.jpg" }),
        },
      ]),
    );
    expect(safe?.entries[0]!.track.artworkUrl).toBe("https://img.example.invalid/pic.jpg");
    const unsafe = createNamedQueueSnapshot(
      mkInput("Art2", [
        {
          entryId: "a",
          source: "user",
          track: mkTrack("v1", { artworkUrl: "https://user:pass@img.example.invalid/pic.jpg" }),
        },
      ]),
    );
    expect(unsafe?.entries[0]!.track.artworkUrl).toBeUndefined();
  });

  it("rejects malformed envelopes and bound-checks payloads", () => {
    expect(parseQueueSnapshotsJson("not json").ok).toBe(false);
    expect(parseQueueSnapshotsJson("").ok).toBe(false);
    expect(parseQueueSnapshotsJson("[]").ok).toBe(false);
    expect(parseQueueSnapshotsJson(JSON.stringify({ schema: "other", version: 1, snapshots: [] })).ok).toBe(false);
    expect(parseQueueSnapshotsJson(JSON.stringify({ schema: QUEUE_SNAPSHOT_SCHEMA, version: 2, snapshots: [] })).ok).toBe(false);
    expect(parseQueueSnapshotsJson(JSON.stringify({ schema: QUEUE_SNAPSHOT_SCHEMA, version: 1 })).ok).toBe(false);
    expect(parseQueueSnapshotsJson(" ".repeat(600_000)).ok).toBe(false);
    expect(parseQueueSnapshotsJson({} as unknown as string).ok).toBe(false);
    const empty = parseQueueSnapshotsJson(JSON.stringify({ schema: QUEUE_SNAPSHOT_SCHEMA, version: 1, snapshots: [] }));
    expect(empty.ok).toBe(true);
    if (empty.ok) expect(empty.snapshots).toEqual([]);
  });

  it("skips invalid snapshots and entries, dedupes snapshot names, and reports truncation", () => {
    const payload = {
      schema: QUEUE_SNAPSHOT_SCHEMA,
      version: 1,
      exportedAtMs: 5,
      snapshots: [
        null,
        { name: "", entries: [] },
        { name: "Good", entries: [{ track: { videoId: "v1", title: "A", artist: "B" } }, { track: { videoId: "v1" } }, { track: { videoId: "bad id" } }], updatedAtMs: 10 },
        { name: "good", entries: [{ track: { videoId: "v2", title: "C", artist: "D" } }], updatedAtMs: 20 },
        { name: "BadEntries", entries: [{ track: { videoId: "" } }] },
      ],
    };
    const result = parseQueueSnapshotsJson(JSON.stringify(payload));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.snapshots).toHaveLength(1);
    expect(result.snapshots[0]!.name).toBe("good");
    expect(result.snapshots[0]!.entries[0]!.track.videoId).toBe("v2");
    expect(result.duplicateSnapshots).toBe(1);
    expect(result.skippedSnapshots).toBe(3);
    expect(result.skippedEntries).toBe(1);
  });

  it("exports the documented envelope and accepts a bounded number of snapshots", () => {
    const list: NamedQueueSnapshot[] = [];
    for (let i = 0; i < MAX_QUEUE_SNAPSHOTS + 3; i += 1) {
      list.push(createNamedQueueSnapshot({ ...mkInput(`S${i}`), updatedAtMs: i + 1 })!);
    }
    const raw = JSON.parse(exportQueueSnapshotsJson(list, 777, MAX_QUEUE_SNAPSHOTS));
    expect(raw.schema).toBe(QUEUE_SNAPSHOT_SCHEMA);
    expect(raw.version).toBe(1);
    expect(raw.exportedAtMs).toBe(777);
    expect(raw.snapshots).toHaveLength(MAX_QUEUE_SNAPSHOTS);
    expect(raw.snapshots[0].name).toBe(`S${MAX_QUEUE_SNAPSHOTS + 2}`);

    const manyRaw = {
      schema: QUEUE_SNAPSHOT_SCHEMA,
      version: 1,
      snapshots: Array.from({ length: MAX_QUEUE_SNAPSHOTS * 4 + 5 }, (_, i) => ({
        name: `N${i}`,
        entries: [{ track: { videoId: `v${i}`, title: "T", artist: "A" } }],
        updatedAtMs: i + 1,
      })),
    };
    const parsed = parseQueueSnapshotsJson(JSON.stringify(manyRaw));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.snapshots.length).toBeLessThanOrEqual(MAX_QUEUE_SNAPSHOTS);
    expect(parsed.truncated).toBe(true);
  });
});

describe("named snapshot share roundtrip", () => {
  it("round-trips a rich named snapshot through export, parse, and restore", () => {
    const entries: QueueEntry[] = [
      {
        entryId: "e1",
        source: "user",
        track: {
          videoId: "vid-one",
          title: "First Song",
          artist: "Artist One",
          artistId: "UC123",
          album: "Album One",
          albumId: "MPRE123",
          durationSec: 210.5,
          artworkUrl: "https://img.example.invalid/cover.jpg",
          isExplicit: true,
        },
      },
      mkEntry("vid-two", "e2", "radio"),
    ];
    const original = createNamedQueueSnapshot({
      name: "  Shared  Mix ",
      entries,
      activeEntryId: "e2",
      positionMs: 4321,
      updatedAtMs: 5555,
    });
    expect(original).not.toBeNull();

    const json = exportQueueSnapshotsJson([original!], 8888);
    const parsed = parseQueueSnapshotsJson(json);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.skippedSnapshots).toBe(0);
    expect(parsed.skippedEntries).toBe(0);
    expect(parsed.duplicateSnapshots).toBe(0);
    expect(parsed.duplicateEntries).toBe(0);
    expect(parsed.truncated).toBe(false);
    expect(parsed.snapshots).toHaveLength(1);

    const shared = parsed.snapshots[0]!;
    expect(shared).toEqual(original!);
    expect(shared.name).toBe("Shared Mix");
    expect(shared.activeEntryId).toBe("e2");
    expect(shared.activeIndex).toBe(1);
    expect(shared.positionMs).toBe(4321);
    expect(shared.updatedAtMs).toBe(5555);
    expect(shared.entries[0]!.track).toEqual(entries[0]!.track);
    expect(shared.entries[1]!.source).toBe("radio");

    const restored = restoreNamedQueueSnapshot(parsed.snapshots, "shared mix");
    expect(restored).not.toBeNull();
    expect(restored!.entries.map((entry) => entry.track.videoId)).toEqual(["vid-one", "vid-two"]);
    expect(restored!.entries[0]).not.toBe(shared.entries[0]!);
    expect(restored!.entries[0]!.track).not.toBe(shared.entries[0]!.track);
    expect(restored!.activeEntryId).toBe("e2");
    expect(restored!.activeIndex).toBe(1);
    expect(restored!.positionMs).toBe(4321);

    // Sharing the parsed payload again is stable.
    expect(serializeQueueSnapshots(parsed.snapshots, 8888)).toBe(json);
  });

  it("shares multiple named snapshots newest-first with deduped names", () => {
    let list: readonly NamedQueueSnapshot[] = [];
    list = saveNamedQueueSnapshot(list, { ...mkInput("Morning"), updatedAtMs: 100 }, 10, 100);
    list = saveNamedQueueSnapshot(list, { ...mkInput("Evening", [mkEntry("v2", "e2")]), updatedAtMs: 300 }, 10, 300);
    list = saveNamedQueueSnapshot(list, { ...mkInput(" morning ", [mkEntry("v3", "e3")]), updatedAtMs: 200 }, 10, 200);

    const json = exportQueueSnapshotsJson(list, 1234);
    const parsed = parseQueueSnapshotsJson(json);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.snapshots.map((snap) => snap.name)).toEqual(["Evening", "morning"]);
    expect(parsed.snapshots.map((snap) => snap.entries[0]!.track.videoId)).toEqual(["v2", "v3"]);
    expect(parsed.snapshots.map((snap) => snap.updatedAtMs)).toEqual([300, 200]);

    const restored = restoreNamedQueueSnapshot(parsed.snapshots, "EVENING");
    expect(restored?.entries[0]!.track.videoId).toBe("v2");
    expect(restoreNamedQueueSnapshot(parsed.snapshots, "absent")).toBeNull();
  });

  it("keeps a shared snapshot usable when optional fields are missing", () => {
    const minimal = createNamedQueueSnapshot({
      name: "Minimal",
      entries: [
        { entryId: "e1", source: "user", track: { videoId: "v1", title: "T", artist: "A" } },
      ],
      updatedAtMs: 10,
    });
    const parsed = parseQueueSnapshotsJson(exportQueueSnapshotsJson([minimal!], 20));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const restored = restoreNamedQueueSnapshot(parsed.snapshots, "Minimal");
    expect(restored).not.toBeNull();
    expect(restored!.activeEntryId).toBe("e1");
    expect(restored!.activeIndex).toBe(0);
    expect(restored!.positionMs).toBe(0);
    expect(restored!.entries[0]!.track.videoId).toBe("v1");
  });
});

describe("corrupt JSON recovery", () => {
  it("rejects truncated or syntactically corrupt payloads without throwing", () => {
    const valid = JSON.stringify({
      schema: QUEUE_SNAPSHOT_SCHEMA,
      version: 1,
      snapshots: [
        {
          name: "Valid",
          entries: [{ track: { videoId: "v1", title: "T", artist: "A" } }],
          updatedAtMs: 1,
        },
      ],
    });
    const truncated = valid.slice(0, Math.floor(valid.length / 2));
    for (const bad of [truncated, valid + "}", valid + " trailing", "{", '{"schema":', "\u0000garbage"]) {
      const result = parseQueueSnapshotsJson(bad);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toBe("Invalid queue snapshot JSON");
    }
  });

  it("reports typed errors for wrong envelope shapes", () => {
    expect(parseQueueSnapshotsJson("null")).toEqual({ ok: false, error: "Queue snapshot JSON must be an object" });
    expect(parseQueueSnapshotsJson("true")).toEqual({ ok: false, error: "Queue snapshot JSON must be an object" });
    expect(parseQueueSnapshotsJson("123")).toEqual({ ok: false, error: "Queue snapshot JSON must be an object" });
    expect(parseQueueSnapshotsJson('"text"')).toEqual({ ok: false, error: "Queue snapshot JSON must be an object" });
    expect(parseQueueSnapshotsJson(JSON.stringify({ schema: "x", version: 1, snapshots: [] }))).toEqual({
      ok: false,
      error: "Unsupported queue snapshot schema",
    });
    expect(parseQueueSnapshotsJson(JSON.stringify({ schema: QUEUE_SNAPSHOT_SCHEMA, version: 99, snapshots: [] }))).toEqual({
      ok: false,
      error: "Unsupported queue snapshot version",
    });
    for (const snapshots of [null, {}, "nope", 7]) {
      expect(parseQueueSnapshotsJson(JSON.stringify({ schema: QUEUE_SNAPSHOT_SCHEMA, version: 1, snapshots }))).toEqual({
        ok: false,
        error: "Queue snapshot JSON is missing a snapshots array",
      });
    }
  });

  it("recovers valid snapshots while skipping corrupt entries, and tolerates BOM/whitespace", () => {
    const payload = {
      schema: QUEUE_SNAPSHOT_SCHEMA,
      version: 1,
      snapshots: [
        {
          name: "Recovered",
          entries: [
            null,
            42,
            "string",
            { track: "not-an-object" },
            { track: { videoId: "v1", title: null, artist: 7 } },
            { entryId: "e2", source: "bogus", track: { videoId: "v2", title: "Two", artist: "B", durationSec: -1 } },
          ],
          activeEntryId: "missing",
          activeIndex: 9,
          positionMs: "bad",
          updatedAtMs: -5,
        },
        { name: "AllCorrupt", entries: [{ track: { videoId: "bad id" } }] },
        { name: "NotEntries", entries: "nope" },
      ],
    };
    const result = parseQueueSnapshotsJson("\ufeff  " + JSON.stringify(payload) + "\n");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.snapshots).toHaveLength(1);
    const snap = result.snapshots[0]!;
    expect(snap.name).toBe("Recovered");
    expect(result.skippedEntries).toBe(4);
    expect(result.duplicateEntries).toBe(0);
    expect(snap.entries.map((entry) => entry.track.videoId)).toEqual(["v1", "v2"]);
    expect(snap.entries[0]!.entryId).toBe("entry-5");
    expect(snap.entries[0]!.track.title).toBe("Unknown Title");
    expect(snap.entries[0]!.track.artist).toBe("Unknown Artist");
    expect(snap.entries[0]!.source).toBe("user");
    expect(snap.entries[1]!.entryId).toBe("e2");
    expect(snap.entries[1]!.source).toBe("user");
    expect(snap.entries[1]!.track.durationSec).toBeUndefined();
    expect(snap.activeEntryId).toBe("e2");
    expect(snap.activeIndex).toBe(1);
    expect(snap.positionMs).toBe(0);
    expect(snap.updatedAtMs).toBe(0);
    expect(result.skippedSnapshots).toBe(2);
    expect(result.duplicateSnapshots).toBe(0);
    expect(result.truncated).toBe(false);
  });

  it("rejects oversized multibyte payloads and non-string input", () => {
    const over = "é".repeat(Math.ceil((MAX_QUEUE_SNAPSHOT_PAYLOAD_BYTES + 2) / 2));
    expect(parseQueueSnapshotsJson(over)).toEqual({
      ok: false,
      error: "Queue snapshot payload exceeds maximum size",
    });
    expect(parseQueueSnapshotsJson(null as unknown as string)).toEqual({
      ok: false,
      error: "Queue snapshot input must be a string",
    });
  });
});

describe("queue_snapshot_io adversarial regressions", () => {
  it("keeps huge durations finite and never splits surrogate pairs when truncating", () => {
    const huge = createNamedQueueSnapshot({
      name: "Huge duration",
      entries: [{
        entryId: "e1",
        source: "user",
        track: { videoId: "v1", title: "T", artist: "A", durationSec: 1e308 },
      }],
      updatedAtMs: 1,
    });
    expect(huge?.entries[0]!.track.durationSec).toBeUndefined();

    const longName = createNamedQueueSnapshot({
      name: "😀".repeat(60),
      entries: [mkEntry("v1")],
      updatedAtMs: 1,
    });
    expect(longName!.name.length).toBeLessThanOrEqual(80);
    const last = longName!.name.charCodeAt(longName!.name.length - 1);
    expect(last >= 0xd800 && last <= 0xdbff).toBe(false);

    const emojiTitle = "a".repeat(499) + "😀";
    const snap = createNamedQueueSnapshot({
      name: "Emoji title",
      entries: [{
        entryId: "e1",
        source: "user",
        track: { videoId: "v1", title: emojiTitle, artist: "A" },
      }],
      updatedAtMs: 1,
    });
    const stored = snap!.entries[0]!.track.title;
    expect(stored).toBe("a".repeat(499));
    expect(JSON.stringify(snap)).not.toMatch(/\ud83d(?!\ude00)/i);
  });
});
