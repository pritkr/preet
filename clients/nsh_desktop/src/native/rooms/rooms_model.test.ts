import { describe, expect, it } from "bun:test";
import {
  DEFAULT_SYNC_DRIFT_THRESHOLD_MS,
  MAX_CLOCK_SKEW_MS,
  MAX_ROOM_PARTICIPANTS,
  MAX_ROOM_REACTIONS,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  ROOM_REACTION_EMOJIS,
  ROOM_REACTION_TTL_MS,
  ROOM_SHARE_SCHEME,
  SYNC_DRIFT_IGNORE_MS,
  SYNC_DRIFT_SNAP_MS,
  assessSyncDrift,
  buildRoomShareMessage,
  buildRoomShareUrl,
  classifySyncDrift,
  computeExpectedPositionMs,
  createRoomStore,
  formatRoomCodeDisplay,
  generateRoomCode,
  getActiveReactions,
  isValidReactionEmoji,
  isValidRoomCode,
  normalizeDisplayName,
  normalizeRoomCode,
  parseRoomShareUrl,
  shouldResyncPosition,
  type RoomSnapshot,
  type RoomStoreOptions,
  type RoomSyncState,
} from "./rooms_model";
import type { Track } from "../../model/player_model";

const NOW = 1_700_000_000_000;

function makeTrack(overrides: Partial<Track> = {}): Track {
  return {
    videoId: "vid-1",
    title: "Tere Bina",
    artist: "A. R. Rahman",
    durationSec: 240,
    ...overrides,
  };
}

function makeSync(overrides: Partial<RoomSyncState> = {}): RoomSyncState {
  return {
    track: makeTrack(),
    playing: true,
    positionMs: 0,
    updatedAtMs: 1_000,
    revision: 1,
    ...overrides,
  };
}

function makeRemoteSync(revision: number, overrides: Partial<RoomSyncState> = {}): RoomSyncState {
  return {
    track: makeTrack({ videoId: "remote-track" }),
    playing: true,
    positionMs: 1_000,
    updatedAtMs: NOW,
    revision,
    ...overrides,
  };
}

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

function createTestStore(overrides: Partial<RoomStoreOptions> = {}) {
  let nowMs = NOW;
  const clock = {
    now: () => nowMs,
    set(value: number) {
      nowMs = value;
    },
    advance(ms: number) {
      nowMs += ms;
    },
  };
  const store = createRoomStore({
    selfId: "u-self",
    selfName: "Aarav",
    now: clock.now,
    random: () => 0,
    ...overrides,
  });
  return { store, clock };
}

describe("room code constants and generation", () => {
  it("pins the code length, unambiguous alphabet, drift threshold, and share scheme", () => {
    expect(ROOM_CODE_LENGTH).toBe(6);
    expect(ROOM_CODE_ALPHABET).toBe("ABCDEFGHJKLMNPQRSTUVWXYZ23456789");
    expect(ROOM_CODE_ALPHABET.length).toBe(32);
    for (const ambiguous of "01OI") {
      expect(ROOM_CODE_ALPHABET.includes(ambiguous)).toBe(false);
    }
    expect(DEFAULT_SYNC_DRIFT_THRESHOLD_MS).toBe(1200);
    expect(ROOM_SHARE_SCHEME).toBe("preet://jam/");
  });

  it("generates 6-character codes drawn only from the unambiguous alphabet", () => {
    const rng = seededRandom(42);
    const seen = new Set<string>();
    for (let i = 0; i < 500; i++) {
      const code = generateRoomCode(rng);
      expect(code.length).toBe(ROOM_CODE_LENGTH);
      for (const ch of code) {
        expect(ROOM_CODE_ALPHABET.includes(ch)).toBe(true);
      }
      seen.add(code);
    }
    expect(seen.size).toBeGreaterThan(100);
  });

  it("is deterministic for a scripted or seeded random source", () => {
    const scripted = [0, 0.1, 0.2, 0.3, 0.4, 0.5];
    let cursor = 0;
    const random = () => scripted[cursor++] ?? 0;
    // 0 -> A, 0.1 -> index 3 (D), 0.2 -> index 6 (G), 0.3 -> index 9 (K), 0.4 -> index 12 (N), 0.5 -> index 16 (S)
    expect(generateRoomCode(random)).toBe("ADGKNS");

    const first = generateRoomCode(seededRandom(1234));
    const repeat = generateRoomCode(seededRandom(1234));
    expect(repeat).toBe(first);
    expect(generateRoomCode(seededRandom(4321))).not.toBe(first);
  });

  it("clamps out-of-range or non-finite random samples", () => {
    expect(generateRoomCode(() => 0)).toBe("AAAAAA");
    expect(generateRoomCode(() => 1)).toBe("999999");
    expect(generateRoomCode(() => 5)).toBe("999999");
    expect(generateRoomCode(() => -3)).toBe("AAAAAA");
    expect(generateRoomCode(() => 0.999999)).toBe("999999");
    expect(generateRoomCode(() => Number.NaN)).toBe("AAAAAA");
    expect(generateRoomCode(() => Number.POSITIVE_INFINITY)).toBe("AAAAAA");
  });
});

describe("room code normalization and share URLs", () => {
  it("normalizes bare codes by trimming and uppercasing", () => {
    expect(normalizeRoomCode("abc234")).toBe("ABC234");
    expect(normalizeRoomCode("  abc234  ")).toBe("ABC234");
    expect(normalizeRoomCode("\tabc234\n")).toBe("ABC234");
    expect(normalizeRoomCode("ABC234")).toBe("ABC234");
    expect(normalizeRoomCode("")).toBe("");
    expect(normalizeRoomCode("   ")).toBe("");
  });

  it("extracts codes from preet://jam/ links", () => {
    expect(normalizeRoomCode("preet://jam/abc234")).toBe("ABC234");
    expect(normalizeRoomCode("preet://jam/ABC234")).toBe("ABC234");
    expect(normalizeRoomCode("  preet://jam/abc234  ")).toBe("ABC234");
    expect(normalizeRoomCode("PREET://JAM/abc234")).toBe("ABC234");
    expect(normalizeRoomCode("preet://jam/abc234/")).toBe("ABC234");
    expect(normalizeRoomCode("preet://jam/abc234?invite=1")).toBe("ABC234");
    expect(normalizeRoomCode("preet://jam/abc234#listen")).toBe("ABC234");
    expect(normalizeRoomCode("preet://jam/")).toBe("");
  });

  it("extracts codes from http(s) URLs containing /jam/", () => {
    expect(normalizeRoomCode("https://preet.app/jam/abc234")).toBe("ABC234");
    expect(normalizeRoomCode("https://preet.app/jam/abc234?from=share#top")).toBe("ABC234");
    expect(normalizeRoomCode("http://localhost:7777/jam/zx9qw2")).toBe("ZX9QW2");
  });

  it("validates normalized room codes against 6 uppercase alphanumerics", () => {
    expect(isValidRoomCode("ABC234")).toBe(true);
    expect(isValidRoomCode("abc234")).toBe(true);
    expect(isValidRoomCode("  abc234  ")).toBe(true);
    expect(isValidRoomCode("preet://jam/ABC234")).toBe(true);
    expect(isValidRoomCode("ZX9QW2")).toBe(true);
    expect(isValidRoomCode("ABC2345")).toBe(false);
    expect(isValidRoomCode("ABC23")).toBe(false);
    expect(isValidRoomCode("ABC23!")).toBe(false);
    expect(isValidRoomCode("ABC 234")).toBe(false);
    expect(isValidRoomCode("")).toBe(false);
    expect(isValidRoomCode("   ")).toBe(false);
  });

  it("builds preet://jam/ share URLs from normalized codes", () => {
    expect(buildRoomShareUrl("ABC234")).toBe("preet://jam/ABC234");
    expect(buildRoomShareUrl(" abc234 ")).toBe("preet://jam/ABC234");
    expect(buildRoomShareUrl("preet://jam/abc234")).toBe("preet://jam/ABC234");
    expect(buildRoomShareUrl("ZX9QW2")).toBe(`${ROOM_SHARE_SCHEME}ZX9QW2`);
  });

  it("parses share URLs and rejects non-URLs or malformed codes", () => {
    expect(parseRoomShareUrl("preet://jam/ABC234")).toBe("ABC234");
    expect(parseRoomShareUrl("preet://jam/abc234")).toBe("ABC234");
    expect(parseRoomShareUrl("  preet://jam/abc234  ")).toBe("ABC234");
    expect(parseRoomShareUrl("https://preet.app/jam/abc234?from=share#top")).toBe("ABC234");
    expect(parseRoomShareUrl("preet://jam/ABC234/")).toBe("ABC234");
    expect(parseRoomShareUrl("preet://jam/AB-C234")).toBe("ABC234");
    expect(parseRoomShareUrl("ABC234")).toBeNull();
    expect(parseRoomShareUrl("preet://jam/")).toBeNull();
    expect(parseRoomShareUrl("preet://jam/AB")).toBeNull();
    expect(parseRoomShareUrl("preet://jam/ABC2345")).toBeNull();
    expect(parseRoomShareUrl("https://preet.app/listen/ABC234")).toBeNull();
    expect(parseRoomShareUrl("")).toBeNull();
  });

  it("is pure and never throws on non-string runtime input", () => {
    expect(normalizeRoomCode(undefined as unknown as string)).toBe("");
    expect(isValidRoomCode(null as unknown as string)).toBe(false);
    expect(parseRoomShareUrl(undefined as unknown as string)).toBeNull();
  });
});

describe("room share display formatting", () => {
  it("formats valid uppercase codes as two 3-character groups", () => {
    expect(formatRoomCodeDisplay("ABC234")).toBe("ABC 234");
    expect(formatRoomCodeDisplay("ZX9QW2")).toBe("ZX9 QW2");
    expect(formatRoomCodeDisplay("AAAAAA")).toBe("AAA AAA");
  });

  it("formats lowercase, padded, and share-URL inputs", () => {
    expect(formatRoomCodeDisplay("abc234")).toBe("ABC 234");
    expect(formatRoomCodeDisplay("  abc234  ")).toBe("ABC 234");
    expect(formatRoomCodeDisplay("\tabc234\n")).toBe("ABC 234");
    expect(formatRoomCodeDisplay("preet://jam/abc234")).toBe("ABC 234");
    expect(formatRoomCodeDisplay("preet://jam/ABC234")).toBe("ABC 234");
    expect(formatRoomCodeDisplay("https://preet.app/jam/zx9qw2?from=share#top")).toBe("ZX9 QW2");
  });

  it("returns an empty string for empty, invalid, short, and long codes", () => {
    expect(formatRoomCodeDisplay("")).toBe("");
    expect(formatRoomCodeDisplay("   ")).toBe("");
    expect(formatRoomCodeDisplay("ABC23")).toBe("");
    expect(formatRoomCodeDisplay("ABC2345")).toBe("");
    expect(formatRoomCodeDisplay("ABC 234")).toBe("");
    expect(formatRoomCodeDisplay("ABC23!")).toBe("");
    expect(formatRoomCodeDisplay("preet://jam/")).toBe("");
    expect(formatRoomCodeDisplay("preet://jam/AB")).toBe("");
  });

  it("returns an empty string for null, undefined, and non-string input without throwing", () => {
    expect(formatRoomCodeDisplay(null)).toBe("");
    expect(formatRoomCodeDisplay(undefined)).toBe("");
    expect(formatRoomCodeDisplay(123456 as unknown as string)).toBe("");
    expect(formatRoomCodeDisplay({} as unknown as string)).toBe("");
  });

  it("builds a named share message with the host name", () => {
    expect(buildRoomShareMessage("ABC234", "Aarav")).toBe(
      "Join Aarav's Preet jam (ABC 234) — preet://jam/ABC234",
    );
    expect(buildRoomShareMessage("abc234", "Aarav")).toBe(
      "Join Aarav's Preet jam (ABC 234) — preet://jam/ABC234",
    );
  });

  it("trims, collapses, and caps the host name in the share message", () => {
    expect(buildRoomShareMessage("ZX9QW2", "  Neha   Kapoor  ")).toBe(
      "Join Neha Kapoor's Preet jam (ZX9 QW2) — preet://jam/ZX9QW2",
    );
    const longHost = "a".repeat(60);
    expect(buildRoomShareMessage("ZX9QW2", longHost)).toBe(
      `Join ${"a".repeat(40)}'s Preet jam (ZX9 QW2) — preet://jam/ZX9QW2`,
    );
    const cutWithSpace = `${"a".repeat(39)}   bbb`;
    expect(buildRoomShareMessage("ZX9QW2", cutWithSpace)).toBe(
      `Join ${"a".repeat(39)}'s Preet jam (ZX9 QW2) — preet://jam/ZX9QW2`,
    );
  });

  it("falls back to the self-hosted message without a usable host name", () => {
    expect(buildRoomShareMessage("ABC234")).toBe(
      "Join my Preet jam (ABC 234) — preet://jam/ABC234",
    );
    expect(buildRoomShareMessage("ABC234", "")).toBe(
      "Join my Preet jam (ABC 234) — preet://jam/ABC234",
    );
    expect(buildRoomShareMessage("ABC234", "   ")).toBe(
      "Join my Preet jam (ABC 234) — preet://jam/ABC234",
    );
    expect(buildRoomShareMessage("ABC234", undefined)).toBe(
      "Join my Preet jam (ABC 234) — preet://jam/ABC234",
    );
    expect(buildRoomShareMessage("ABC234", 42 as unknown as string)).toBe(
      "Join my Preet jam (ABC 234) — preet://jam/ABC234",
    );
  });

  it("accepts share URLs and padded codes as input", () => {
    expect(buildRoomShareMessage("preet://jam/abc234", "Aarav")).toBe(
      "Join Aarav's Preet jam (ABC 234) — preet://jam/ABC234",
    );
    expect(buildRoomShareMessage("  zx9qw2  ")).toBe(
      "Join my Preet jam (ZX9 QW2) — preet://jam/ZX9QW2",
    );
    expect(buildRoomShareMessage("https://preet.app/jam/zx9qw2?from=share#top")).toBe(
      "Join my Preet jam (ZX9 QW2) — preet://jam/ZX9QW2",
    );
  });

  it("returns an empty string for invalid, empty, null, undefined, and non-string codes", () => {
    for (const bad of ["", "   ", "AB12", "ABC2345", "ABC 234", "ABC23!", "preet://jam/"]) {
      expect(buildRoomShareMessage(bad, "Aarav")).toBe("");
      expect(buildRoomShareMessage(bad)).toBe("");
    }
    expect(buildRoomShareMessage(null, "Aarav")).toBe("");
    expect(buildRoomShareMessage(undefined)).toBe("");
    expect(buildRoomShareMessage(123456 as unknown as string, "Aarav")).toBe("");
    expect(buildRoomShareMessage({} as unknown as string)).toBe("");
  });
});

describe("display names", () => {
  it("trims and collapses internal whitespace", () => {
    expect(normalizeDisplayName("  Aarav   Sharma  ")).toBe("Aarav Sharma");
    expect(normalizeDisplayName("Aarav\tSharma\n")).toBe("Aarav Sharma");
    expect(normalizeDisplayName("")).toBe("");
    expect(normalizeDisplayName("   ")).toBe("");
  });

  it("caps names at 40 characters", () => {
    const long = "a".repeat(60);
    expect(normalizeDisplayName(long)).toBe("a".repeat(40));
    expect(normalizeDisplayName(long).length).toBe(40);
    const exact = "b".repeat(40);
    expect(normalizeDisplayName(exact)).toBe(exact);
    const cutWithSpace = `${"a".repeat(39)}   bbb`;
    expect(normalizeDisplayName(cutWithSpace)).toBe("a".repeat(39));
  });

  it("returns empty for non-string runtime input", () => {
    expect(normalizeDisplayName(undefined as unknown as string)).toBe("");
  });
});

describe("sync drift math", () => {
  it("does not advance when paused or without a track", () => {
    const paused = makeSync({ playing: false, positionMs: 30_000, updatedAtMs: 1_000 });
    expect(computeExpectedPositionMs(paused, 60_000)).toBe(30_000);
    const noTrack = makeSync({ track: null, playing: true, positionMs: 4_000, updatedAtMs: 1_000 });
    expect(computeExpectedPositionMs(noTrack, 60_000)).toBe(4_000);
    const noTrackNegative = makeSync({ track: null, playing: true, positionMs: -50, updatedAtMs: 1_000 });
    expect(computeExpectedPositionMs(noTrackNegative, 60_000)).toBe(0);
  });

  it("advances a playing position by elapsed room time", () => {
    const sync = makeSync({ playing: true, positionMs: 30_000, updatedAtMs: 1_000 });
    expect(computeExpectedPositionMs(sync, 1_000)).toBe(30_000);
    expect(computeExpectedPositionMs(sync, 3_000)).toBe(32_000);
    expect(computeExpectedPositionMs(sync, 8_000)).toBe(37_000);
    // elapsed never goes negative when the local clock is behind the anchor
    expect(computeExpectedPositionMs(sync, 500)).toBe(30_000);
  });

  it("applies the clock offset to convert local time into room time", () => {
    const sync = makeSync({ playing: true, positionMs: 10_000, updatedAtMs: 1_000 });
    // room clock is 500 ms ahead of local: local 1000 reads as room 1500
    expect(computeExpectedPositionMs(sync, 1_000, 500)).toBe(10_500);
    // a negative offset can pull room time behind the anchor; elapsed clamps at zero
    expect(computeExpectedPositionMs(sync, 1_200, -2_000)).toBe(10_000);
    // negative offset with enough local elapsed advances by net room elapsed
    expect(computeExpectedPositionMs(sync, 4_000, -1_500)).toBe(11_500);
  });

  it("clamps the expected position to the track duration", () => {
    const short = makeTrack({ durationSec: 10 });
    const playing = makeSync({ track: short, playing: true, positionMs: 9_500, updatedAtMs: 0 });
    expect(computeExpectedPositionMs(playing, 5_000)).toBe(10_000);
    const alreadyOver = makeSync({ track: short, playing: true, positionMs: 12_000, updatedAtMs: 0 });
    expect(computeExpectedPositionMs(alreadyOver, 0)).toBe(10_000);
    const paused = makeSync({ track: short, playing: false, positionMs: 12_000, updatedAtMs: 0 });
    expect(computeExpectedPositionMs(paused, 60_000)).toBe(10_000);
  });

  it("is resilient to non-finite inputs", () => {
    const sync = makeSync({ playing: true, positionMs: 30_000, updatedAtMs: 1_000 });
    expect(computeExpectedPositionMs(sync, Number.NaN)).toBe(30_000);
    expect(computeExpectedPositionMs(sync, 3_000, Number.NaN)).toBe(32_000);
    const badPosition = makeSync({ playing: true, positionMs: Number.NaN, updatedAtMs: 1_000 });
    expect(computeExpectedPositionMs(badPosition, 1_000)).toBe(0);
    const missingAnchor = makeSync({ playing: true, positionMs: 5_000, updatedAtMs: Number.NaN });
    expect(computeExpectedPositionMs(missingAnchor, 9_000)).toBe(5_000);
  });

  it("triggers resync only when drift exceeds the threshold", () => {
    const sync = makeSync({ playing: true, positionMs: 0, updatedAtMs: 0 });
    // expected position at now=5000 is 5000
    expect(shouldResyncPosition(5_000, sync, 5_000)).toBe(false);
    expect(shouldResyncPosition(6_100, sync, 5_000)).toBe(false); // 1100 ms ahead
    expect(shouldResyncPosition(6_200, sync, 5_000)).toBe(false); // exactly 1200
    expect(shouldResyncPosition(6_201, sync, 5_000)).toBe(true); // 1201 ms ahead
    expect(shouldResyncPosition(3_800, sync, 5_000)).toBe(false); // exactly 1200 behind
    expect(shouldResyncPosition(3_799, sync, 5_000)).toBe(true); // 1201 ms behind
  });

  it("honors custom thresholds and falls back on invalid ones", () => {
    const sync = makeSync({ playing: true, positionMs: 0, updatedAtMs: 0 });
    // local 5501 vs expected 5000 -> drift 501
    expect(shouldResyncPosition(5_501, sync, 5_000, 500)).toBe(true);
    expect(shouldResyncPosition(5_501, sync, 5_000, 501)).toBe(false);
    expect(shouldResyncPosition(5_001, sync, 5_000, 0)).toBe(true);
    expect(shouldResyncPosition(5_000, sync, 5_000, 0)).toBe(false);
    // invalid thresholds fall back to DEFAULT_SYNC_DRIFT_THRESHOLD_MS (1200)
    expect(shouldResyncPosition(6_201, sync, 5_000, -10)).toBe(true);
    expect(shouldResyncPosition(5_000, sync, 5_000, -10)).toBe(false);
    expect(shouldResyncPosition(6_201, sync, 5_000, Number.NaN)).toBe(true);
    expect(shouldResyncPosition(5_000, sync, 5_000, Number.NaN)).toBe(false);
  });

  it("uses the clock offset when comparing local position", () => {
    const sync = makeSync({ playing: true, positionMs: 0, updatedAtMs: 1_000 });
    // room clock is 1000 ms ahead -> local 4000 reads as room 5000, elapsed 4000
    expect(shouldResyncPosition(4_000, sync, 4_000, undefined, 1_000)).toBe(false);
    expect(shouldResyncPosition(5_200, sync, 4_000, undefined, 1_000)).toBe(false);
    expect(shouldResyncPosition(5_201, sync, 4_000, undefined, 1_000)).toBe(true);
    expect(shouldResyncPosition(2_800, sync, 4_000, undefined, 1_000)).toBe(false);
    expect(shouldResyncPosition(2_799, sync, 4_000, undefined, 1_000)).toBe(true);
  });

  it("compares against a paused anchor and ignores rooms without a shared track", () => {
    const paused = makeSync({ playing: false, positionMs: 5_000, updatedAtMs: 1_000 });
    expect(shouldResyncPosition(6_100, paused, 999_999)).toBe(false);
    expect(shouldResyncPosition(6_201, paused, 999_999)).toBe(true);
    const noTrack = makeSync({ track: null, playing: false, positionMs: 0, updatedAtMs: 0 });
    expect(shouldResyncPosition(999_999, noTrack, 10_000)).toBe(false);
    expect(shouldResyncPosition(Number.NaN, noTrack, 10_000)).toBe(false);
  });

  it("treats a non-finite local position as needing a resync", () => {
    const sync = makeSync({ playing: true, positionMs: 0, updatedAtMs: 0 });
    expect(shouldResyncPosition(Number.NaN, sync, 0)).toBe(true);
    expect(shouldResyncPosition(Number.POSITIVE_INFINITY, sync, 0)).toBe(true);
  });
});

describe("room store lifecycle", () => {
  it("starts idle with sensible defaults and a cached snapshot", () => {
    const store = createRoomStore();
    const snap = store.getSnapshot();
    expect(snap).toEqual({
      status: "idle",
      code: null,
      shareUrl: null,
      selfId: "self",
      selfName: "Listener",
      isHost: false,
      members: [],
      queue: [],
      reactions: [],
      sync: { track: null, playing: false, positionMs: 0, updatedAtMs: 0, revision: 0 },
      collaborativeControls: false,
      error: null,
    });
    expect(store.getSnapshot()).toBe(snap);
  });

  it("honors options and normalizes the configured self name", () => {
    const store = createRoomStore({ selfId: "  u-9  ", selfName: "   Dj   Preet  " });
    expect(store.getSnapshot().selfId).toBe("u-9");
    expect(store.getSnapshot().selfName).toBe("Dj Preet");
    const blankName = createRoomStore({ selfName: "   " });
    expect(blankName.getSnapshot().selfName).toBe("Listener");
  });

  it("creates a room as host with a generated code, share URL, and self member", () => {
    const { store } = createTestStore();
    const result = store.createRoom();
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const snap = result.value;
    expect(snap.status).toBe("active");
    expect(snap.code).toBe("AAAAAA");
    expect(snap.shareUrl).toBe("preet://jam/AAAAAA");
    expect(isValidRoomCode(snap.code ?? "")).toBe(true);
    expect(snap.selfId).toBe("u-self");
    expect(snap.selfName).toBe("Aarav");
    expect(snap.isHost).toBe(true);
    expect(snap.members).toEqual([
      { id: "u-self", name: "Aarav", role: "host", joinedAtMs: NOW, connected: true },
    ]);
    expect(snap.queue).toEqual([]);
    expect(snap.sync).toEqual({
      track: null,
      playing: false,
      positionMs: 0,
      updatedAtMs: NOW,
      revision: 0,
    });
    expect(snap.collaborativeControls).toBe(false);
    expect(snap.error).toBeNull();
    expect(store.getSnapshot()).toBe(snap);
  });

  it("uses a custom host name and a sanitized initial track on create", () => {
    const { store } = createTestStore();
    const track = makeTrack();
    const result = store.createRoom("  Neha   Kapoor  ", track);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.selfName).toBe("Neha Kapoor");
    expect(result.value.members[0]?.name).toBe("Neha Kapoor");
    expect(result.value.sync.track).toEqual(track);

    const raw = makeTrack({ videoId: "  abc123  ", title: "", artist: "", durationSec: -5 });
    const other = createTestStore().store.createRoom("Host", raw);
    expect(other.ok).toBe(true);
    if (other.ok) {
      expect(other.value.sync.track).toEqual({ videoId: "abc123", title: "abc123", artist: "" });
    }
  });

  it("rejects creating a room while already active", () => {
    const { store } = createTestStore();
    store.createRoom();
    const second = store.createRoom();
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.error).toMatch(/already in a room/i);
    const snap = store.getSnapshot();
    expect(snap.error).toMatch(/already in a room/i);
    expect(snap.code).toBe("AAAAAA");
  });

  it("joins a room by code or share URL as a guest", () => {
    const first = createTestStore().store.joinRoom("  abc234  ", "  Bea   Rao ");
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.value.status).toBe("active");
    expect(first.value.code).toBe("ABC234");
    expect(first.value.shareUrl).toBe("preet://jam/ABC234");
    expect(first.value.selfName).toBe("Bea Rao");
    expect(first.value.isHost).toBe(false);
    expect(first.value.members).toEqual([
      { id: "u-self", name: "Bea Rao", role: "guest", joinedAtMs: NOW, connected: true },
    ]);
    expect(first.value.queue).toEqual([]);
    expect(first.value.sync).toEqual({
      track: null,
      playing: false,
      positionMs: 0,
      updatedAtMs: NOW,
      revision: 0,
    });

    const viaUrl = createTestStore().store.joinRoom("preet://jam/zx9qw2", "Guesty");
    expect(viaUrl.ok).toBe(true);
    if (viaUrl.ok) {
      expect(viaUrl.value.code).toBe("ZX9QW2");
      expect(viaUrl.value.shareUrl).toBe("preet://jam/ZX9QW2");
    }
    const viaHttp = createTestStore().store.joinRoom("https://preet.app/jam/zx9qw2", "Guesty");
    expect(viaHttp.ok).toBe(true);
    if (viaHttp.ok) expect(viaHttp.value.code).toBe("ZX9QW2");
  });

  it("rejects invalid room codes without leaving idle", () => {
    const { store } = createTestStore();
    for (const raw of ["", "   ", "AB12", "ABC2345", "ABC 234", "preet://jam/"]) {
      const result = store.joinRoom(raw);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toMatch(/room code/i);
    }
    const snap = store.getSnapshot();
    expect(snap.status).toBe("idle");
    expect(snap.code).toBeNull();
    expect(snap.members).toEqual([]);
    expect(snap.error).toMatch(/room code/i);
  });

  it("rejects joining while already active", () => {
    const { store } = createTestStore();
    store.joinRoom("ABC234");
    const second = store.joinRoom("ZX9QW2");
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.error).toMatch(/already in a room/i);
    expect(store.getSnapshot().code).toBe("ABC234");
  });

  it("leaves back to idle while preserving the display name", () => {
    const { store } = createTestStore();
    store.createRoom("Neha Kapoor");
    store.setDisplayName("Neha K.");
    store.setCollaborativeControls(true);
    store.addTrackToQueue(makeTrack());
    store.leaveRoom();
    const snap = store.getSnapshot();
    expect(snap.status).toBe("idle");
    expect(snap.code).toBeNull();
    expect(snap.shareUrl).toBeNull();
    expect(snap.isHost).toBe(false);
    expect(snap.members).toEqual([]);
    expect(snap.queue).toEqual([]);
    expect(snap.sync).toEqual({ track: null, playing: false, positionMs: 0, updatedAtMs: 0, revision: 0 });
    expect(snap.collaborativeControls).toBe(false);
    expect(snap.error).toBeNull();
    expect(snap.selfName).toBe("Neha K.");

    const again = store.createRoom();
    expect(again.ok).toBe(true);
    if (again.ok) expect(again.value.selfName).toBe("Neha K.");
  });

  it("leaves quietly when already idle", () => {
    const { store } = createTestStore();
    let calls = 0;
    store.subscribe(() => {
      calls += 1;
    });
    store.leaveRoom();
    expect(calls).toBe(0);
  });

  it("setDisplayName trims, caps, updates the self member, and ignores blanks", () => {
    const { store } = createTestStore();
    let calls = 0;
    store.subscribe(() => {
      calls += 1;
    });
    store.setDisplayName("   Ravi    Shankar ");
    expect(store.getSnapshot().selfName).toBe("Ravi Shankar");
    expect(calls).toBe(1);
    store.setDisplayName("Ravi Shankar");
    expect(calls).toBe(1);
    store.setDisplayName("   ");
    expect(store.getSnapshot().selfName).toBe("Ravi Shankar");
    expect(calls).toBe(1);
    store.setDisplayName("x".repeat(80));
    expect(store.getSnapshot().selfName).toBe("x".repeat(40));
    expect(calls).toBe(2);

    store.createRoom();
    store.setDisplayName("Renamed Host");
    expect(store.getSnapshot().selfName).toBe("Renamed Host");
    expect(store.getSnapshot().members[0]?.name).toBe("Renamed Host");
  });

  it("notifies subscribers with the fresh cached snapshot and stops after unsubscribe", () => {
    const { store } = createTestStore();
    const seen: RoomSnapshot[] = [];
    const unsubscribe = store.subscribe((snap) => {
      seen.push(snap);
    });
    store.createRoom();
    expect(seen.length).toBe(1);
    expect(seen[0]).toBe(store.getSnapshot());
    expect(seen[0]?.status).toBe("active");
    unsubscribe();
    store.leaveRoom();
    expect(seen.length).toBe(1);
    expect(store.getSnapshot().status).toBe("idle");
  });

  it("keeps notifying other listeners when one throws", () => {
    const { store } = createTestStore();
    const calls: string[] = [];
    const bad = () => {
      calls.push("bad");
      throw new Error("listener boom");
    };
    const good = () => {
      calls.push("good");
    };
    store.subscribe(bad);
    store.subscribe(good);
    expect(() => store.createRoom()).not.toThrow();
    expect(calls).toEqual(["bad", "good"]);
    expect(store.getSnapshot().status).toBe("active");
  });
});

describe("membership, presence, and host transfer", () => {
  it("requires an active room for membership changes", () => {
    const { store } = createTestStore();
    const add = store.addMember({ id: "u-2", name: "Bea" });
    expect(add.ok).toBe(false);
    if (!add.ok) expect(add.error).toMatch(/not in a room/i);
    const remove = store.removeMember("u-2");
    expect(remove.ok).toBe(false);
    if (!remove.ok) expect(remove.error).toMatch(/not in a room/i);
  });

  it("adds guests to a host-created room with normalized names, timestamps, and presence", () => {
    const { store, clock } = createTestStore();
    store.createRoom();
    clock.advance(100);
    const g1 = store.addMember({ id: " u-2 ", name: "  Bea   Rao " });
    expect(g1.ok).toBe(true);
    if (g1.ok) {
      expect(g1.value).toEqual({
        id: "u-2",
        name: "Bea Rao",
        role: "guest",
        joinedAtMs: NOW + 100,
        connected: true,
      });
    }
    clock.advance(100);
    const g2 = store.addMember({ id: "u-3", name: "", connected: false });
    expect(g2.ok).toBe(true);
    if (g2.ok) {
      expect(g2.value).toEqual({
        id: "u-3",
        name: "Guest",
        role: "guest",
        joinedAtMs: NOW + 200,
        connected: false,
      });
    }
    expect(store.getSnapshot().members.map((m) => `${m.id}:${m.role}:${m.connected}`)).toEqual([
      "u-self:host:true",
      "u-2:guest:true",
      "u-3:guest:false",
    ]);
    expect(store.getSnapshot().isHost).toBe(true);
  });

  it("validates member ids and rejects duplicates", () => {
    const { store } = createTestStore();
    store.createRoom();
    const empty = store.addMember({ id: "   ", name: "Nobody" });
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.error).toMatch(/needs an id/i);
    const selfDup = store.addMember({ id: "u-self", name: "Clone" });
    expect(selfDup.ok).toBe(false);
    expect(selfDup.ok === false && selfDup.error).toMatch(/already in the room/i);
    store.addMember({ id: "u-2", name: "Bea" });
    const dup = store.addMember({ id: "u-2", name: "Bea again" });
    expect(dup.ok).toBe(false);
    if (!dup.ok) expect(dup.error).toMatch(/already in the room/i);
    expect(store.getSnapshot().members.length).toBe(2);
  });

  it("treats the first remote member on a guest-joined store as the host", () => {
    const { store, clock } = createTestStore();
    store.joinRoom("ABC234", "Guesty");
    clock.advance(50);
    const host = store.addMember({ id: "h-1", name: "Aarav Host" });
    expect(host.ok).toBe(true);
    if (host.ok) expect(host.value.role).toBe("host");
    const g1 = store.addMember({ id: "g-1", name: "Bea" });
    expect(g1.ok).toBe(true);
    if (g1.ok) expect(g1.value.role).toBe("guest");
    expect(store.getSnapshot().isHost).toBe(false);
    expect(store.getSnapshot().members.map((m) => `${m.id}:${m.role}`)).toEqual([
      "u-self:guest",
      "h-1:host",
      "g-1:guest",
    ]);
  });

  it("updates presence and ignores unknown members or unchanged state", () => {
    const { store } = createTestStore();
    store.createRoom();
    store.addMember({ id: "u-2", name: "Bea" });
    let calls = 0;
    store.subscribe(() => {
      calls += 1;
    });
    store.setMemberConnected("u-2", false);
    expect(calls).toBe(1);
    expect(store.getSnapshot().members.find((m) => m.id === "u-2")?.connected).toBe(false);
    store.setMemberConnected("u-2", false);
    expect(calls).toBe(1);
    store.setMemberConnected("ghost", false);
    expect(calls).toBe(1);
    store.setMemberConnected("u-2", true);
    expect(calls).toBe(2);
    expect(store.getSnapshot().members.find((m) => m.id === "u-2")?.connected).toBe(true);

    store.leaveRoom();
    calls = 0;
    store.setMemberConnected("u-2", false);
    expect(calls).toBe(0);
  });

  it("removes members and validates targets", () => {
    const { store } = createTestStore();
    store.createRoom();
    store.addMember({ id: "u-2", name: "Bea" });
    store.addMember({ id: "u-3", name: "Cy" });
    const missing = store.removeMember("ghost");
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.error).toMatch(/isn't in the room/i);
    const removed = store.removeMember("u-2");
    expect(removed).toEqual({ ok: true, value: undefined });
    expect(store.getSnapshot().members.map((m) => m.id)).toEqual(["u-self", "u-3"]);
    expect(store.getSnapshot().isHost).toBe(true);
    expect(store.removeMember("u-3")).toEqual({ ok: true, value: undefined });
  });

  it("refuses guest self-removal but allows a host to remove themselves", () => {
    const guest = createTestStore().store;
    guest.joinRoom("ABC234", "Guesty");
    const denied = guest.removeMember("u-self");
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.error).toMatch(/guests can't remove themselves/i);
    expect(guest.getSnapshot().members.length).toBe(1);
    expect(guest.getSnapshot().status).toBe("active");

    const host = createTestStore().store;
    host.createRoom();
    host.addMember({ id: "u-2", name: "Bea" });
    const leaving = host.removeMember("u-self");
    expect(leaving.ok).toBe(true);
    const snap = host.getSnapshot();
    expect(snap.status).toBe("active");
    expect(snap.isHost).toBe(false);
    expect(snap.members).toEqual([
      { id: "u-2", name: "Bea", role: "host", joinedAtMs: NOW, connected: true },
    ]);
  });

  it("promotes the oldest connected guest when the host departs", () => {
    const { store, clock } = createTestStore();
    store.createRoom();
    clock.advance(100);
    store.addMember({ id: "u-2", name: "Bea" });
    clock.advance(100);
    store.addMember({ id: "u-3", name: "Cy" });
    clock.advance(100);
    store.addMember({ id: "u-4", name: "Dev" });
    // u-2 is the oldest guest but is disconnected; u-3 is the oldest connected guest.
    store.setMemberConnected("u-2", false);
    const removed = store.removeMember("u-self");
    expect(removed.ok).toBe(true);
    const snap = store.getSnapshot();
    expect(snap.members.map((m) => `${m.id}:${m.role}`)).toEqual([
      "u-2:guest",
      "u-3:host",
      "u-4:guest",
    ]);
    expect(snap.isHost).toBe(false);
  });

  it("promotes the local guest when a remote host leaves and self is the oldest connected guest", () => {
    const { store, clock } = createTestStore();
    store.joinRoom("ABC234", "Self Guest");
    clock.advance(100);
    store.addMember({ id: "h-1", name: "Aarav Host" });
    clock.advance(100);
    store.addMember({ id: "g-1", name: "Bea" });
    store.setMemberConnected("g-1", false);
    expect(store.getSnapshot().isHost).toBe(false);
    const removed = store.removeMember("h-1");
    expect(removed.ok).toBe(true);
    const snap = store.getSnapshot();
    expect(snap.isHost).toBe(true);
    expect(snap.members.map((m) => `${m.id}:${m.role}`)).toEqual(["u-self:host", "g-1:guest"]);
    expect(snap.members[0]?.connected).toBe(true);
  });

  it("falls back to the oldest guest when nobody is connected", () => {
    const { store, clock } = createTestStore();
    store.joinRoom("ABC234", "Self Guest");
    clock.advance(100);
    store.addMember({ id: "h-1", name: "Aarav Host" });
    clock.advance(100);
    store.addMember({ id: "g-1", name: "Bea" });
    clock.advance(100);
    store.addMember({ id: "g-2", name: "Cy" });
    store.setMemberConnected("u-self", false);
    store.setMemberConnected("g-1", false);
    store.setMemberConnected("g-2", false);
    store.removeMember("h-1");
    const snap = store.getSnapshot();
    // u-self joined first (at NOW), so self is the oldest guest overall.
    expect(snap.isHost).toBe(true);
    expect(snap.members.map((m) => `${m.id}:${m.role}`)).toEqual([
      "u-self:host",
      "g-1:guest",
      "g-2:guest",
    ]);
  });

  it("ends the room when the last member is removed", () => {
    const { store } = createTestStore();
    store.createRoom("Solo Host");
    const removed = store.removeMember("u-self");
    expect(removed.ok).toBe(true);
    const snap = store.getSnapshot();
    expect(snap.status).toBe("idle");
    expect(snap.code).toBeNull();
    expect(snap.shareUrl).toBeNull();
    expect(snap.members).toEqual([]);
    expect(snap.selfName).toBe("Solo Host");
    expect(snap.error).toBeNull();
  });

  it("ends the room when the final remote member is removed after the local host left", () => {
    const { store } = createTestStore();
    store.createRoom();
    store.addMember({ id: "u-2", name: "Bea" });
    store.removeMember("u-self");
    expect(store.getSnapshot().isHost).toBe(false);
    expect(store.getSnapshot().status).toBe("active");
    const last = store.removeMember("u-2");
    expect(last.ok).toBe(true);
    expect(store.getSnapshot().status).toBe("idle");
    expect(store.getSnapshot().members).toEqual([]);
  });
});

describe("collaborative controls", () => {
  it("requires an active room and host role to toggle", () => {
    const idleStore = createTestStore().store;
    expect(idleStore.setCollaborativeControls(true).ok).toBe(false);
    expect(idleStore.getSnapshot().collaborativeControls).toBe(false);

    const guestStore = createTestStore().store;
    guestStore.joinRoom("ABC234");
    const denied = guestStore.setCollaborativeControls(true);
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.error).toMatch(/only the host/i);
    expect(guestStore.getSnapshot().collaborativeControls).toBe(false);
  });

  it("toggles for the host and resets when leaving", () => {
    const { store } = createTestStore();
    store.createRoom();
    expect(store.getSnapshot().collaborativeControls).toBe(false);
    expect(store.setCollaborativeControls(true)).toEqual({ ok: true, value: undefined });
    expect(store.getSnapshot().collaborativeControls).toBe(true);
    expect(store.setCollaborativeControls(false)).toEqual({ ok: true, value: undefined });
    expect(store.getSnapshot().collaborativeControls).toBe(false);
    store.setCollaborativeControls(true);
    store.leaveRoom();
    expect(store.getSnapshot().collaborativeControls).toBe(false);
  });

  it("blocks guest playback changes until the host enables collaborative controls", () => {
    const { store } = createTestStore();
    store.createRoom();
    store.addMember({ id: "u-2", name: "Bea" });
    const track = makeTrack();

    const denied = store.updatePlayback({ track, playing: true, positionMs: 0 }, "u-2");
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.error).toMatch(/only the host/i);
    expect(store.getSnapshot().sync.track).toBeNull();
    expect(store.getSnapshot().sync.revision).toBe(0);

    store.setCollaborativeControls(true);
    const allowed = store.updatePlayback({ track, playing: true, positionMs: 1_500 }, "u-2");
    expect(allowed.ok).toBe(true);
    if (allowed.ok) {
      expect(allowed.value.track?.videoId).toBe(track.videoId);
      expect(allowed.value.playing).toBe(true);
      expect(allowed.value.positionMs).toBe(1_500);
      expect(allowed.value.revision).toBe(1);
    }

    expect(store.updatePlayback({ playing: false }, "u-2").ok).toBe(true);
    expect(store.getSnapshot().sync.playing).toBe(false);

    const outsider = store.updatePlayback({ playing: true }, "stranger");
    expect(outsider.ok).toBe(false);
    if (!outsider.ok) expect(outsider.error).toMatch(/only room members/i);

    store.setCollaborativeControls(false);
    const blockedAgain = store.updatePlayback({ playing: true }, "u-2");
    expect(blockedAgain.ok).toBe(false);
    expect(store.getSnapshot().sync.playing).toBe(false);

    const hostUpdate = store.updatePlayback({ playing: true });
    expect(hostUpdate.ok).toBe(true);
    expect(store.getSnapshot().sync.playing).toBe(true);
  });

  it("lets a promoted host toggle controls after a transfer", () => {
    const { store, clock } = createTestStore();
    store.joinRoom("ABC234", "Self Guest");
    clock.advance(10);
    store.addMember({ id: "h-1", name: "Aarav Host" });
    expect(store.setCollaborativeControls(true).ok).toBe(false);
    store.removeMember("h-1");
    expect(store.getSnapshot().isHost).toBe(true);
    expect(store.setCollaborativeControls(true).ok).toBe(true);
    expect(store.getSnapshot().collaborativeControls).toBe(true);
  });
});

describe("shared queue", () => {
  it("requires an active room to add tracks", () => {
    const store = createTestStore().store;
    const result = store.addTrackToQueue(makeTrack());
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/not in a room/i);
  });

  it("lets the host add tracks with defaults from the self member", () => {
    const { store, clock } = createTestStore();
    store.createRoom("Aarav Host");
    clock.advance(250);
    const track = makeTrack();
    const added = store.addTrackToQueue(track);
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    expect(added.value).toEqual({
      entryId: "entry_1",
      track,
      addedById: "u-self",
      addedByName: "Aarav Host",
      addedAtMs: NOW + 250,
    });
    expect(store.getSnapshot().queue).toEqual([added.value]);

    clock.advance(250);
    const second = store.addTrackToQueue(makeTrack({ videoId: "vid-2", title: "Song 2" }));
    expect(second.ok).toBe(true);
    if (second.ok) {
      expect(second.value.entryId).toBe("entry_2");
      expect(second.value.addedAtMs).toBe(NOW + 500);
    }
    expect(store.getSnapshot().queue.map((item) => item.entryId)).toEqual(["entry_1", "entry_2"]);
  });

  it("lets guests add tracks too", () => {
    const guest = createTestStore().store;
    guest.joinRoom("ABC234", "Bea Guest");
    const added = guest.addTrackToQueue(makeTrack());
    expect(added.ok).toBe(true);
    if (added.ok) {
      expect(added.value.addedById).toBe("u-self");
      expect(added.value.addedByName).toBe("Bea Guest");
    }
    expect(guest.getSnapshot().queue.length).toBe(1);

    const host = createTestStore().store;
    host.createRoom("Host");
    host.addMember({ id: "u-2", name: "Bea" });
    const byGuest = host.addTrackToQueue(makeTrack(), "u-2");
    expect(byGuest.ok).toBe(true);
    if (byGuest.ok) {
      expect(byGuest.value.addedById).toBe("u-2");
      expect(byGuest.value.addedByName).toBe("Bea");
    }
    const customName = host.addTrackToQueue(makeTrack({ videoId: "vid-3" }), "u-2", "  Bea   (Phone) ");
    expect(customName.ok).toBe(true);
    if (customName.ok) expect(customName.value.addedByName).toBe("Bea (Phone)");
  });

  it("rejects tracks without a video id and non-member adders", () => {
    const { store } = createTestStore();
    store.createRoom();
    const badTrack = store.addTrackToQueue({ ...makeTrack(), videoId: "   " });
    expect(badTrack.ok).toBe(false);
    if (!badTrack.ok) expect(badTrack.error).toMatch(/can't be added/i);
    const nullTrack = store.addTrackToQueue(null as unknown as Track);
    expect(nullTrack.ok).toBe(false);
    const stranger = store.addTrackToQueue(makeTrack(), "stranger");
    expect(stranger.ok).toBe(false);
    if (!stranger.ok) expect(stranger.error).toMatch(/only members/i);
    expect(store.getSnapshot().queue).toEqual([]);
  });

  it("lets guests remove their own tracks and blocks removing other members' tracks", () => {
    const { store } = createTestStore();
    store.createRoom("Host");
    store.addMember({ id: "g-1", name: "Bea" });
    store.addMember({ id: "g-2", name: "Cy" });
    const hostItem = store.addTrackToQueue(makeTrack({ videoId: "h-track" }));
    const g1Item = store.addTrackToQueue(makeTrack({ videoId: "g1-track" }), "g-1");
    const g2Item = store.addTrackToQueue(makeTrack({ videoId: "g2-track" }), "g-2");
    expect(hostItem.ok && g1Item.ok && g2Item.ok).toBe(true);
    if (!hostItem.ok || !g1Item.ok || !g2Item.ok) return;

    const g1RemovesOwn = store.removeTrackFromQueue(g1Item.value.entryId, "g-1");
    expect(g1RemovesOwn).toEqual({ ok: true, value: undefined });
    expect(store.getSnapshot().queue.map((i) => i.entryId)).toEqual([
      hostItem.value.entryId,
      g2Item.value.entryId,
    ]);

    const g1RemovesG2 = store.removeTrackFromQueue(g2Item.value.entryId, "g-1");
    expect(g1RemovesG2.ok).toBe(false);
    if (!g1RemovesG2.ok) expect(g1RemovesG2.error).toMatch(/only the host/i);
    const g2RemovesHost = store.removeTrackFromQueue(hostItem.value.entryId, "g-2");
    expect(g2RemovesHost.ok).toBe(false);
    expect(store.getSnapshot().queue.map((i) => i.entryId)).toEqual([
      hostItem.value.entryId,
      g2Item.value.entryId,
    ]);

    const hostRemovesG2 = store.removeTrackFromQueue(g2Item.value.entryId);
    expect(hostRemovesG2.ok).toBe(true);
    expect(store.getSnapshot().queue.map((i) => i.entryId)).toEqual([hostItem.value.entryId]);

    const missing = store.removeTrackFromQueue("entry_404");
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.error).toMatch(/isn't in the queue/i);
  });

  it("lets a guest remove their own track and lets the remote host remove any on a guest-side store", () => {
    const { store } = createTestStore();
    store.joinRoom("ABC234", "Guesty");
    store.addMember({ id: "h-1", name: "Host" });
    store.addMember({ id: "g-2", name: "Cy" });
    const own = store.addTrackToQueue(makeTrack({ videoId: "own" }));
    const other = store.addTrackToQueue(makeTrack({ videoId: "other" }), "g-2");
    expect(own.ok && other.ok).toBe(true);
    if (!own.ok || !other.ok) return;

    const denied = store.removeTrackFromQueue(other.value.entryId);
    expect(denied.ok).toBe(false);
    expect(store.getSnapshot().queue.length).toBe(2);
    expect(store.removeTrackFromQueue(own.value.entryId).ok).toBe(true);
    expect(store.getSnapshot().queue.map((i) => i.entryId)).toEqual([other.value.entryId]);
    expect(store.removeTrackFromQueue(other.value.entryId, "h-1").ok).toBe(true);
    expect(store.getSnapshot().queue).toEqual([]);

    store.leaveRoom();
    const idleRemoval = store.removeTrackFromQueue("entry_1");
    expect(idleRemoval.ok).toBe(false);
    if (!idleRemoval.ok) expect(idleRemoval.error).toMatch(/not in a room/i);
  });

  it("clears the queue when leaving and resets entry ids for the next room", () => {
    const { store } = createTestStore();
    store.createRoom();
    store.addTrackToQueue(makeTrack());
    store.leaveRoom();
    expect(store.getSnapshot().queue).toEqual([]);
    store.createRoom();
    const added = store.addTrackToQueue(makeTrack());
    expect(added.ok).toBe(true);
    if (added.ok) expect(added.value.entryId).toBe("entry_1");
  });

  it("returns queue copies that cannot mutate stored state", () => {
    const { store } = createTestStore();
    store.createRoom();
    const added = store.addTrackToQueue(makeTrack());
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    added.value.track.title = "Hacked";
    added.value.addedByName = "Hacker";
    expect(store.getSnapshot().queue[0]?.track.title).toBe("Tere Bina");
    expect(store.getSnapshot().queue[0]?.addedByName).toBe("Aarav");
  });
});

describe("playback updates and remote sync", () => {
  it("requires an active room and host role for playback updates", () => {
    const idleStore = createTestStore().store;
    const idle = idleStore.updatePlayback({ playing: true });
    expect(idle.ok).toBe(false);
    if (!idle.ok) expect(idle.error).toMatch(/not in a room/i);

    const guestStore = createTestStore().store;
    guestStore.joinRoom("ABC234");
    const denied = guestStore.updatePlayback({ playing: true });
    expect(denied.ok).toBe(false);
    if (!denied.ok) expect(denied.error).toMatch(/only the host/i);
    expect(guestStore.getSnapshot().sync.playing).toBe(false);
  });

  it("updates sync fields, bumps the revision, and stamps updatedAtMs", () => {
    const { store, clock } = createTestStore();
    store.createRoom();
    clock.advance(1_000);
    const track = makeTrack({ durationSec: 180 });
    const first = store.updatePlayback({ track, playing: true, positionMs: 4_200 });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.value).toEqual({
      track,
      playing: true,
      positionMs: 4_200,
      updatedAtMs: NOW + 1_000,
      revision: 1,
    });

    clock.advance(500);
    const second = store.updatePlayback({ positionMs: 5_000 });
    expect(second.ok).toBe(true);
    if (second.ok) {
      expect(second.value).toMatchObject({
        playing: true,
        positionMs: 5_000,
        revision: 2,
        updatedAtMs: NOW + 1_500,
      });
      expect(second.value.track).toEqual(track);
    }
    expect(store.getSnapshot().sync.revision).toBe(2);
    expect(store.getSnapshot().sync.updatedAtMs).toBe(NOW + 1_500);
  });

  it("carries over unspecified patch fields and resets position on a track change", () => {
    const { store } = createTestStore();
    store.createRoom("Host", makeTrack({ videoId: "a" }));
    store.updatePlayback({ playing: true, positionMs: 30_000 });

    const changed = store.updatePlayback({ track: makeTrack({ videoId: "b" }) });
    expect(changed.ok).toBe(true);
    if (changed.ok) {
      expect(changed.value.track?.videoId).toBe("b");
      expect(changed.value.positionMs).toBe(0);
      expect(changed.value.playing).toBe(true);
      expect(changed.value.revision).toBe(2);
    }

    store.updatePlayback({ positionMs: 12_000 });
    const sameTrack = store.updatePlayback({ playing: false });
    expect(sameTrack.ok).toBe(true);
    if (sameTrack.ok) {
      expect(sameTrack.value.positionMs).toBe(12_000);
      expect(sameTrack.value.playing).toBe(false);
    }

    const explicit = store.updatePlayback({ track: makeTrack({ videoId: "c" }), positionMs: 2_500 });
    expect(explicit.ok).toBe(true);
    if (explicit.ok) {
      expect(explicit.value.positionMs).toBe(2_500);
      expect(explicit.value.playing).toBe(false);
    }
  });

  it("clearing the track stops playback and zeroes the position", () => {
    const { store } = createTestStore();
    store.createRoom("Host", makeTrack());
    store.updatePlayback({ playing: true, positionMs: 8_000 });
    const cleared = store.updatePlayback({ track: null });
    expect(cleared.ok).toBe(true);
    if (cleared.ok) {
      expect(cleared.value.track).toBeNull();
      expect(cleared.value.playing).toBe(false);
      expect(cleared.value.positionMs).toBe(0);
      expect(cleared.value.revision).toBe(2);
    }

    const ghost = store.updatePlayback({ playing: true, positionMs: 5_000 });
    expect(ghost.ok).toBe(true);
    if (ghost.ok) {
      expect(ghost.value.track).toBeNull();
      expect(ghost.value.playing).toBe(false);
      expect(ghost.value.positionMs).toBe(0);
    }
  });

  it("clamps positions to the track duration and floors negatives at zero", () => {
    const { store } = createTestStore();
    store.createRoom("Host", makeTrack({ durationSec: 60 }));
    const over = store.updatePlayback({ playing: true, positionMs: 90_000 });
    expect(over.ok).toBe(true);
    if (over.ok) expect(over.value.positionMs).toBe(60_000);

    const negative = store.updatePlayback({ positionMs: -250 });
    expect(negative.ok).toBe(true);
    if (negative.ok) expect(negative.value.positionMs).toBe(0);

    const fractional = store.updatePlayback({ positionMs: 1_234.6 });
    expect(fractional.ok).toBe(true);
    if (fractional.ok) expect(fractional.value.positionMs).toBe(1_235);

    const nan = store.updatePlayback({ positionMs: Number.NaN });
    expect(nan.ok).toBe(true);
    if (nan.ok) expect(nan.value.positionMs).toBe(0);
  });

  it("rejects malformed tracks in a playback patch", () => {
    const { store } = createTestStore();
    store.createRoom();
    const bad = store.updatePlayback({ track: { ...makeTrack(), videoId: "  " } });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toMatch(/invalid/i);
    expect(store.getSnapshot().sync.track).toBeNull();
    expect(store.getSnapshot().sync.revision).toBe(0);
  });

  it("returns copies so callers cannot mutate stored state", () => {
    const { store } = createTestStore();
    const track = makeTrack();
    store.createRoom();
    const updated = store.updatePlayback({ track, playing: true, positionMs: 100 });
    expect(updated.ok).toBe(true);
    if (updated.ok) {
      updated.value.positionMs = 999_999;
      expect(updated.value.track).not.toBe(track);
      if (updated.value.track) updated.value.track.title = "hacked";
    }
    expect(store.getSnapshot().sync.positionMs).toBe(100);
    expect(store.getSnapshot().sync.track?.title).toBe("Tere Bina");

    const snap = store.getSnapshot();
    if (snap.sync.track) snap.sync.track.title = "mutated snapshot";
    store.updatePlayback({ positionMs: 150 });
    expect(store.getSnapshot().sync.positionMs).toBe(150);
    expect(store.getSnapshot().sync.track?.title).toBe("Tere Bina");
  });

  it("applies remote sync only when the revision is newer", () => {
    const { store, clock } = createTestStore();
    store.createRoom();
    clock.advance(1_000);
    const hostUpdate = store.updatePlayback({
      track: makeTrack({ videoId: "local" }),
      playing: true,
      positionMs: 1_000,
    });
    expect(hostUpdate.ok).toBe(true);

    let calls = 0;
    store.subscribe(() => {
      calls += 1;
    });
    const newer = makeRemoteSync(2, {
      track: makeTrack({ videoId: "remote" }),
      playing: true,
      positionMs: 2_500,
      updatedAtMs: NOW + 2_000,
    });
    expect(store.applyRemoteSync(newer)).toBe(true);
    expect(calls).toBe(1);
    expect(store.getSnapshot().sync).toEqual(newer);

    // equal and older revisions are ignored without notifying
    expect(store.applyRemoteSync({ ...newer, positionMs: 9_999 })).toBe(false);
    expect(store.applyRemoteSync({ ...newer, revision: 1, positionMs: 7_777 })).toBe(false);
    expect(store.applyRemoteSync({ ...newer, revision: 0, track: null })).toBe(false);
    expect(calls).toBe(1);
    expect(store.getSnapshot().sync).toEqual(newer);

    const newest = makeRemoteSync(3, {
      track: null,
      playing: false,
      positionMs: 0,
      updatedAtMs: NOW + 3_000,
    });
    expect(store.applyRemoteSync(newest)).toBe(true);
    expect(store.getSnapshot().sync).toEqual(newest);
    expect(calls).toBe(2);
  });

  it("ignores remote sync while idle and rejects malformed revisions", () => {
    const idleStore = createTestStore().store;
    expect(idleStore.applyRemoteSync(makeRemoteSync(5))).toBe(false);
    expect(idleStore.getSnapshot().status).toBe("idle");

    const { store } = createTestStore();
    store.createRoom();
    expect(store.applyRemoteSync({ ...makeRemoteSync(5), revision: Number.NaN })).toBe(false);
    expect(store.applyRemoteSync({ ...makeRemoteSync(5), revision: Number.POSITIVE_INFINITY })).toBe(
      false,
    );
    expect(store.applyRemoteSync(null as unknown as RoomSyncState)).toBe(false);
    expect(store.getSnapshot().sync.revision).toBe(0);

    expect(store.applyRemoteSync(makeRemoteSync(1))).toBe(true);
    expect(store.getSnapshot().sync.revision).toBe(1);
  });

  it("sanitizes remote sync payloads", () => {
    const { store } = createTestStore();
    store.createRoom();
    const applied = store.applyRemoteSync({
      track: { videoId: "  remote-1  ", title: "", artist: "Ari" },
      playing: true,
      positionMs: -40,
      updatedAtMs: Number.NaN,
      revision: 4,
    });
    expect(applied).toBe(true);
    const sync = store.getSnapshot().sync;
    expect(sync.track).toEqual({ videoId: "remote-1", title: "remote-1", artist: "Ari" });
    expect(sync.playing).toBe(true);
    expect(sync.positionMs).toBe(0);
    expect(sync.updatedAtMs).toBe(NOW);
    expect(sync.revision).toBe(4);

    // playing without a valid track cannot leak through
    expect(
      store.applyRemoteSync({
        track: null,
        playing: true,
        positionMs: 500,
        updatedAtMs: NOW,
        revision: 5,
      }),
    ).toBe(true);
    expect(store.getSnapshot().sync).toEqual({
      track: null,
      playing: false,
      positionMs: 0,
      updatedAtMs: NOW,
      revision: 5,
    });

    // positions clamp to the remote track duration
    expect(
      store.applyRemoteSync({
        track: makeTrack({ durationSec: 5 }),
        playing: true,
        positionMs: 99_000,
        updatedAtMs: NOW,
        revision: 6,
      }),
    ).toBe(true);
    expect(store.getSnapshot().sync.positionMs).toBe(5_000);
  });

  it("clears a prior error when a remote sync applies", () => {
    const { store } = createTestStore();
    store.joinRoom("ABC234");
    const denied = store.updatePlayback({ playing: true });
    expect(denied.ok).toBe(false);
    expect(store.getSnapshot().error).toMatch(/only the host/i);
    expect(store.applyRemoteSync(makeRemoteSync(1))).toBe(true);
    expect(store.getSnapshot().error).toBeNull();
  });
});

describe("errors and notifications", () => {
  it("records failures in the snapshot and clears them with clearError", () => {
    const { store } = createTestStore();
    const failed = store.joinRoom("nope");
    expect(failed.ok).toBe(false);
    if (!failed.ok) expect(store.getSnapshot().error).toBe(failed.error);

    let calls = 0;
    store.subscribe(() => {
      calls += 1;
    });
    store.clearError();
    expect(store.getSnapshot().error).toBeNull();
    expect(calls).toBe(1);
    store.clearError();
    expect(calls).toBe(1);
  });

  it("clears a recorded error after the next successful operation", () => {
    const { store } = createTestStore();
    store.createRoom();
    store.addMember({ id: "u-2", name: "Bea" });
    const dup = store.addMember({ id: "u-2", name: "Bea" });
    expect(dup.ok).toBe(false);
    expect(store.getSnapshot().error).toMatch(/already in the room/i);
    const ok = store.addMember({ id: "u-3", name: "Cy" });
    expect(ok.ok).toBe(true);
    expect(store.getSnapshot().error).toBeNull();
  });

  it("notifies listeners once per successful mutation with distinct snapshots", () => {
    const { store } = createTestStore();
    const snapshots: RoomSnapshot[] = [];
    store.subscribe((snap) => snapshots.push(snap));
    store.createRoom();
    store.addMember({ id: "u-2", name: "Bea" });
    store.addTrackToQueue(makeTrack(), "u-2");
    store.setCollaborativeControls(true);
    store.updatePlayback({ playing: true, positionMs: 1_000 }, "u-2");
    store.removeTrackFromQueue("entry_1", "u-2");
    store.leaveRoom();
    expect(snapshots.map((s) => s.status)).toEqual([
      "active",
      "active",
      "active",
      "active",
      "active",
      "active",
      "idle",
    ]);
    expect(snapshots[2]?.queue.length).toBe(1);
    expect(snapshots[5]?.queue.length).toBe(0);
    expect(new Set(snapshots).size).toBe(snapshots.length);
  });

  it("does not emit when a void mutation changes nothing", () => {
    const { store } = createTestStore();
    let calls = 0;
    store.subscribe(() => {
      calls += 1;
    });
    store.setMemberConnected("nobody", false);
    store.clearError();
    store.leaveRoom();
    expect(calls).toBe(0);

    store.createRoom();
    calls = 0;
    store.setDisplayName(store.getSnapshot().selfName);
    store.setMemberConnected("u-self", true);
    store.leaveRoom();
    expect(calls).toBe(1);
  });

  it("notifies failure snapshots with the recorded error", () => {
    const { store } = createTestStore();
    store.createRoom();
    const seen: RoomSnapshot[] = [];
    store.subscribe((snap) => seen.push(snap));
    const failed = store.updatePlayback({ playing: true }, "stranger");
    expect(failed.ok).toBe(false);
    expect(seen.length).toBe(1);
    expect(seen[0]?.error).toMatch(/only the host/i);
    expect(seen[0]).toBe(store.getSnapshot());
  });
});

describe("room state transition edge cases", () => {
  it("clears a recorded error when leaving from idle and notifies once", () => {
    const { store } = createTestStore();
    const failed = store.joinRoom("bad");
    expect(failed.ok).toBe(false);
    expect(store.getSnapshot().error).not.toBeNull();

    let calls = 0;
    store.subscribe(() => {
      calls += 1;
    });
    store.leaveRoom();
    expect(calls).toBe(1);
    expect(store.getSnapshot().status).toBe("idle");
    expect(store.getSnapshot().error).toBeNull();

    store.leaveRoom();
    expect(calls).toBe(1);
  });

  it("allows creating a fresh room after a failed create and resets collaboration state", () => {
    const { store, clock } = createTestStore();
    store.createRoom("Aarav");
    store.setCollaborativeControls(true);
    const blocked = store.createRoom("Aarav");
    expect(blocked.ok).toBe(false);
    expect(store.getSnapshot().error).toMatch(/already in a room/i);

    store.leaveRoom();
    expect(store.getSnapshot().error).toBeNull();
    clock.advance(500);
    const fresh = store.createRoom();
    expect(fresh.ok).toBe(true);
    if (fresh.ok) {
      expect(fresh.value.status).toBe("active");
      expect(fresh.value.isHost).toBe(true);
      expect(fresh.value.collaborativeControls).toBe(false);
      expect(fresh.value.code).toBe("AAAAAA");
      expect(fresh.value.members).toHaveLength(1);
      expect(fresh.value.sync.revision).toBe(0);
      expect(fresh.value.sync.track).toBeNull();
    }
  });

  it("defaults, caps, and validates member names when adding members", () => {
    const { store } = createTestStore();
    store.createRoom();
    const unnamed = store.addMember({ id: "u-anon" } as never);
    expect(unnamed.ok).toBe(true);
    if (unnamed.ok) {
      expect(unnamed.value.name).toBe("Guest");
      expect(unnamed.value.role).toBe("guest");
      expect(unnamed.value.connected).toBe(true);
    }

    const longName = "  " + "x".repeat(60) + "  ";
    const capped = store.addMember({ id: "u-long", name: longName, connected: false });
    expect(capped.ok).toBe(true);
    if (capped.ok) {
      expect(capped.value.name).toHaveLength(40);
      expect(capped.value.connected).toBe(false);
    }

    const nullMember = store.addMember(null as never);
    expect(nullMember.ok).toBe(false);
    if (!nullMember.ok) expect(nullMember.error).toMatch(/needs an id/i);

    const blankId = store.addMember({ id: "   ", name: "Thin" });
    expect(blankId.ok).toBe(false);
    if (!blankId.ok) expect(blankId.error).toMatch(/needs an id/i);
  });

  it("coerces presence updates and ignores them after leaving", () => {
    const { store } = createTestStore();
    store.createRoom();
    store.addMember({ id: "u-2", name: "Bea" });

    let calls = 0;
    store.subscribe(() => {
      calls += 1;
    });
    store.setMemberConnected("u-2", false);
    expect(calls).toBe(1);
    expect(store.getSnapshot().members.find((m) => m.id === "u-2")?.connected).toBe(false);
    // non-boolean values coerce to connected unless explicitly false
    store.setMemberConnected("u-2", undefined as unknown as boolean);
    expect(calls).toBe(2);
    expect(store.getSnapshot().members.find((m) => m.id === "u-2")?.connected).toBe(true);
    // unchanged presence does not notify
    store.setMemberConnected("u-2", true);
    expect(calls).toBe(2);

    store.leaveRoom();
    calls = 0;
    store.setMemberConnected("u-2", false);
    expect(calls).toBe(0);
  });

  it("rejects playback from non-member actors when collaborative controls are on", () => {
    const { store } = createTestStore();
    store.createRoom();
    store.addMember({ id: "u-2", name: "Bea" });
    expect(store.setCollaborativeControls(true).ok).toBe(true);

    const stranger = store.updatePlayback({ playing: true }, "stranger");
    expect(stranger.ok).toBe(false);
    if (!stranger.ok) expect(stranger.error).toMatch(/only room members/i);
    expect(store.getSnapshot().sync.revision).toBe(0);

    const guest = store.updatePlayback({ playing: true }, "u-2");
    expect(guest.ok).toBe(true);
    if (guest.ok) expect(guest.value.revision).toBe(1);

    // non-boolean values disable collaborative controls rather than throwing
    expect(store.setCollaborativeControls("yes" as unknown as boolean).ok).toBe(true);
    expect(store.getSnapshot().collaborativeControls).toBe(false);
  });

  it("retains position when a patch swaps metadata for the same video id", () => {
    const { store } = createTestStore();
    store.createRoom("Host", makeTrack({ durationSec: 120 }));
    store.updatePlayback({ playing: true, positionMs: 30_000 });

    const renamed = store.updatePlayback({
      track: makeTrack({ durationSec: 120, title: "Tere Bina (Remastered)", artist: "ARR" }),
    });
    expect(renamed.ok).toBe(true);
    if (renamed.ok) {
      expect(renamed.value.track?.title).toBe("Tere Bina (Remastered)");
      expect(renamed.value.track?.artist).toBe("ARR");
      expect(renamed.value.positionMs).toBe(30_000);
      expect(renamed.value.playing).toBe(true);
      expect(renamed.value.revision).toBe(2);
    }
  });

  it("normalizes remote sync revision and timestamp edge values", () => {
    const { store } = createTestStore();
    store.createRoom();

    expect(
      store.applyRemoteSync({
        track: makeTrack(),
        playing: true,
        positionMs: 1_000,
        updatedAtMs: -50,
        revision: 2.9,
      }),
    ).toBe(true);
    const sync = store.getSnapshot().sync;
    expect(sync.revision).toBe(2);
    expect(sync.updatedAtMs).toBe(0);
    expect(sync.playing).toBe(true);

    expect(store.applyRemoteSync({ ...makeRemoteSync(3), revision: "3" as never })).toBe(false);
    expect(store.applyRemoteSync([] as never)).toBe(false);

    // valid revision with a broken track clears playback safely
    expect(
      store.applyRemoteSync({
        track: { videoId: "   ", title: "Ghost", artist: "" },
        playing: true,
        positionMs: 4_000,
        updatedAtMs: NOW,
        revision: 3,
      }),
    ).toBe(true);
    expect(store.getSnapshot().sync).toEqual({
      track: null,
      playing: false,
      positionMs: 0,
      updatedAtMs: NOW,
      revision: 3,
    });
  });

  it("normalizes messy join links, trims member removal ids, and falls back on queue names", () => {
    const { store } = createTestStore();
    expect(store.joinRoom("  preet://jam/abc234?invite=1&x=%20  ").ok).toBe(true);
    expect(store.getSnapshot().code).toBe("ABC234");
    expect(store.getSnapshot().isHost).toBe(false);

    const host = store.addMember({ id: " u-host ", name: "Host" });
    expect(host.ok).toBe(true);
    if (host.ok) expect(host.value.role).toBe("host");

    const item = store.addTrackToQueue(makeTrack(), "u-host", "   ");
    expect(item.ok).toBe(true);
    if (item.ok) expect(item.value.addedByName).toBe("Host");

    const longAdder = store.addTrackToQueue(makeTrack({ videoId: "vid-2" }), "u-host", " y ".repeat(50));
    expect(longAdder.ok).toBe(true);
    if (longAdder.ok) {
      expect(longAdder.value.addedByName.length).toBeLessThanOrEqual(40);
      expect(longAdder.value.addedByName.length).toBeGreaterThan(30);
      expect(longAdder.value.addedByName.endsWith(" ")).toBe(false);
    }

    const removed = store.removeMember("  u-host  ");
    expect(removed.ok).toBe(true);
    expect(store.getSnapshot().members.map((m) => m.id)).toEqual(["u-self"]);
    expect(store.getSnapshot().members[0]?.role).toBe("host");
  });
});


describe("clock skew and drift clamping", () => {
  it("pins the ignore and snap thresholds", () => {
    expect(SYNC_DRIFT_IGNORE_MS).toBe(350);
    expect(SYNC_DRIFT_SNAP_MS).toBe(1200);
    expect(SYNC_DRIFT_SNAP_MS).toBe(DEFAULT_SYNC_DRIFT_THRESHOLD_MS);
    expect(MAX_ROOM_PARTICIPANTS).toBeGreaterThanOrEqual(2);
    expect(MAX_CLOCK_SKEW_MS).toBe(300_000);
  });

  it("classifies drift into ignore, adjust, and snap bands", () => {
    expect(classifySyncDrift(0)).toBe("ignore");
    expect(classifySyncDrift(349)).toBe("ignore");
    expect(classifySyncDrift(-349)).toBe("ignore");
    expect(classifySyncDrift(350)).toBe("adjust");
    expect(classifySyncDrift(-350)).toBe("adjust");
    expect(classifySyncDrift(1200)).toBe("adjust");
    expect(classifySyncDrift(-1200)).toBe("adjust");
    expect(classifySyncDrift(1201)).toBe("snap");
    expect(classifySyncDrift(-1201)).toBe("snap");
    expect(classifySyncDrift(Number.NaN)).toBe("snap");
    expect(classifySyncDrift(Number.POSITIVE_INFINITY)).toBe("snap");
  });

  it("assesses local drift against the shared position with the three-band policy", () => {
    const sync = makeSync({ playing: true, positionMs: 0, updatedAtMs: 0 });
    // expected position at now=5000 is 5000
    expect(assessSyncDrift(5_349, sync, 5_000)).toEqual({
      driftMs: 349,
      magnitudeMs: 349,
      expectedPositionMs: 5_000,
      action: "ignore",
    });
    expect(assessSyncDrift(4_651, sync, 5_000).action).toBe("ignore");

    const adjusted = assessSyncDrift(5_350, sync, 5_000);
    expect(adjusted.action).toBe("adjust");
    expect(adjusted.driftMs).toBe(350);
    expect(adjusted.expectedPositionMs).toBe(5_000);

    expect(assessSyncDrift(6_200, sync, 5_000).action).toBe("adjust");
    expect(assessSyncDrift(6_201, sync, 5_000).action).toBe("snap");
    expect(assessSyncDrift(3_799, sync, 5_000).action).toBe("snap");
    expect(assessSyncDrift(3_800, sync, 5_000).action).toBe("adjust");
  });

  it("snaps non-finite local positions and ignores rooms without a track", () => {
    const sync = makeSync({ playing: true, positionMs: 0, updatedAtMs: 0 });
    expect(assessSyncDrift(Number.NaN, sync, 5_000).action).toBe("snap");
    expect(assessSyncDrift(Number.POSITIVE_INFINITY, sync, 5_000).action).toBe("snap");
    const noTrack = makeSync({ track: null, playing: true, positionMs: 0, updatedAtMs: 0 });
    expect(assessSyncDrift(999_999, noTrack, 5_000)).toEqual({
      driftMs: 0,
      magnitudeMs: 0,
      expectedPositionMs: 0,
      action: "ignore",
    });
  });

  it("applies the clock offset and clamps absurd clock skew", () => {
    const sync = makeSync({ playing: true, positionMs: 0, updatedAtMs: 0 });
    // room clock is 1000ms ahead: local 4000 reads as room 5000
    const shifted = assessSyncDrift(5_200, sync, 4_000, 1_000);
    expect(shifted.expectedPositionMs).toBe(5_000);
    expect(shifted.action).toBe("ignore");

    const longSync = makeSync({
      track: makeTrack({ durationSec: 1_000 }),
      playing: true,
      positionMs: 0,
      updatedAtMs: 0,
    });
    expect(computeExpectedPositionMs(longSync, 0, 10_000_000)).toBe(MAX_CLOCK_SKEW_MS);
    expect(computeExpectedPositionMs(longSync, 0, -10_000_000)).toBe(0);
  });

  it("clamps remote sync timestamps far in the future", () => {
    const { store, clock } = createTestStore();
    store.createRoom();
    clock.advance(1_000);
    expect(store.applyRemoteSync(makeRemoteSync(1, { updatedAtMs: NOW + 10_000_000 }))).toBe(true);
    expect(store.getSnapshot().sync.updatedAtMs).toBe(NOW + 1_000 + MAX_CLOCK_SKEW_MS);

    // plausible future skew is preserved
    expect(store.applyRemoteSync(makeRemoteSync(2, { updatedAtMs: NOW + 2_000 }))).toBe(true);
    expect(store.getSnapshot().sync.updatedAtMs).toBe(NOW + 2_000);
  });
});

describe("room code sanitization hardening", () => {
  it("strips control and zero-width characters from pasted codes", () => {
    expect(normalizeRoomCode("A\u200bBC234")).toBe("ABC234");
    expect(normalizeRoomCode("\uFEFF abc234 \u200d")).toBe("ABC234");
    expect(isValidRoomCode("AB\u200bC234")).toBe(true);
    expect(normalizeRoomCode("ABC\u0000234")).toBe("ABC234");
    expect(normalizeRoomCode("  preet://jam/AB\u200bC234  ")).toBe("ABC234");
  });

  it("normalizes compatibility forms such as full-width characters", () => {
    expect(normalizeRoomCode("ＡＢＣ２３４")).toBe("ABC234");
    expect(isValidRoomCode("ＡＢＣ２３４")).toBe(true);
    expect(formatRoomCodeDisplay("ＡＢＣ２３４")).toBe("ABC 234");
  });

  it("decodes percent-encoded share-link tokens and tolerates malformed escapes", () => {
    expect(normalizeRoomCode("preet://jam/abc%32%33%34")).toBe("ABC234");
    expect(parseRoomShareUrl("preet://jam/abc%32%33%34")).toBe("ABC234");
    expect(normalizeRoomCode("preet://jam/abc234%E0%A4%A")).toBe("ABC234");
    expect(normalizeRoomCode("https://preet.app/jam/%41%42%43%32%33%34?from=share")).toBe("ABC234");
  });

  it("refuses to build share URLs from invalid or hostile codes", () => {
    expect(buildRoomShareUrl("not a code")).toBe("");
    expect(buildRoomShareUrl("ABC2345")).toBe("");
    expect(buildRoomShareUrl("preet://jam/")).toBe("");
    expect(buildRoomShareUrl(undefined as unknown as string)).toBe("");
    expect(buildRoomShareUrl("  ab c234 ")).toBe("");
    expect(buildRoomShareUrl("ＡＢＣ２３４")).toBe("preet://jam/ABC234");
  });
});

describe("participant caps", () => {
  it("caps membership at MAX_ROOM_PARTICIPANTS and rejects overflow", () => {
    const { store } = createTestStore();
    store.createRoom("Host");
    for (let i = 1; i < MAX_ROOM_PARTICIPANTS; i++) {
      expect(store.addMember({ id: `u-${i}`, name: `Guest ${i}` }).ok).toBe(true);
    }
    expect(store.getSnapshot().members).toHaveLength(MAX_ROOM_PARTICIPANTS);

    let calls = 0;
    store.subscribe(() => {
      calls += 1;
    });
    const overflow = store.addMember({ id: "u-overflow", name: "Late" });
    expect(overflow.ok).toBe(false);
    if (!overflow.ok) expect(overflow.error).toMatch(/full/i);
    expect(store.getSnapshot().members).toHaveLength(MAX_ROOM_PARTICIPANTS);
    expect(store.getSnapshot().members.some((member) => member.id === "u-overflow")).toBe(false);
    expect(calls).toBe(1);

    // removing a member frees a slot
    expect(store.removeMember("u-1").ok).toBe(true);
    const replacement = store.addMember({ id: "u-late", name: "Late" });
    expect(replacement.ok).toBe(true);
    expect(store.getSnapshot().members).toHaveLength(MAX_ROOM_PARTICIPANTS);
  });

  it("caps guest-joined stores the same way", () => {
    const { store } = createTestStore();
    store.joinRoom("ABC234");
    for (let i = 1; i < MAX_ROOM_PARTICIPANTS; i++) {
      expect(store.addMember({ id: `g-${i}`, name: `Guest ${i}` }).ok).toBe(true);
    }
    const overflow = store.addMember({ id: "g-overflow", name: "Late" });
    expect(overflow.ok).toBe(false);
    if (!overflow.ok) expect(overflow.error).toMatch(/full/i);
  });
});

describe("reconnect storm resilience", () => {
  it("survives rapid presence churn and duplicate reconnects without duplicating members", () => {
    const { store } = createTestStore();
    store.createRoom("Host");
    store.addMember({ id: "u-2", name: "Bea" });
    store.addMember({ id: "u-3", name: "Cy" });

    let calls = 0;
    store.subscribe(() => {
      calls += 1;
    });

    for (let cycle = 0; cycle < 50; cycle++) {
      store.setMemberConnected("u-2", false);
      store.setMemberConnected("u-3", false);
      store.setMemberConnected("u-2", true);
      store.setMemberConnected("u-3", true);
      const duplicate = store.addMember({ id: " u-2 ", name: "Bea" });
      expect(duplicate.ok).toBe(false);
      if (!duplicate.ok) expect(duplicate.error).toMatch(/already in the room/i);
      expect(store.getSnapshot().members).toHaveLength(3);
    }

    // 4 presence flips + 1 rejected duplicate per cycle
    expect(calls).toBe(250);
    expect(store.getSnapshot().members.map((member) => `${member.id}:${member.connected}`)).toEqual([
      "u-self:true",
      "u-2:true",
      "u-3:true",
    ]);

    // a genuine late joiner still fits and clears the duplicate error
    const late = store.addMember({ id: "u-4", name: "Dev" });
    expect(late.ok).toBe(true);
    expect(store.getSnapshot().members).toHaveLength(4);
    expect(store.getSnapshot().error).toBeNull();
  });

  it("keeps exactly one host while everyone disconnects and reconnects", () => {
    const { store } = createTestStore();
    store.joinRoom("ABC234", "Self Guest");
    store.addMember({ id: "h-1", name: "Host" });
    store.addMember({ id: "g-1", name: "Bea" });
    store.addMember({ id: "g-2", name: "Cy" });

    const hosts = () => store.getSnapshot().members.filter((member) => member.role === "host");
    for (let cycle = 0; cycle < 30; cycle++) {
      store.setMemberConnected("h-1", false);
      store.setMemberConnected("g-1", false);
      store.setMemberConnected("g-2", false);
      store.setMemberConnected("h-1", true);
      store.setMemberConnected("g-1", true);
      store.setMemberConnected("g-2", true);
      expect(hosts()).toHaveLength(1);
      expect(hosts()[0]?.id).toBe("h-1");
    }

    store.setMemberConnected("h-1", false);
    store.setMemberConnected("g-1", false);
    store.setMemberConnected("g-2", false);
    expect(store.removeMember("h-1").ok).toBe(true);
    expect(store.getSnapshot().isHost).toBe(true);
    expect(store.getSnapshot().members.map((member) => `${member.id}:${member.role}`)).toEqual([
      "u-self:host",
      "g-1:guest",
      "g-2:guest",
    ]);
    expect(hosts()).toHaveLength(1);

    for (let cycle = 0; cycle < 10; cycle++) {
      store.setMemberConnected("g-1", true);
      store.setMemberConnected("g-1", false);
      expect(hosts()).toHaveLength(1);
      expect(hosts()[0]?.id).toBe("u-self");
    }
  });

  it("resets every room field across rapid leave and rejoin cycles", () => {
    const { store, clock } = createTestStore();
    let notifications = 0;
    store.subscribe(() => {
      notifications += 1;
    });

    for (let i = 0; i < 20; i++) {
      const entered = i % 2 === 0 ? store.createRoom("Host") : store.joinRoom("ABC234", "Guest");
      expect(entered.ok).toBe(true);
      if (!entered.ok) return;
      expect(entered.value.sync.revision).toBe(0);
      expect(entered.value.members).toHaveLength(1);

      store.addMember({ id: `u-${i}`, name: `Guest ${i}` });
      store.addTrackToQueue(makeTrack());
      store.updatePlayback({ playing: true, positionMs: 1_000 });
      store.setCollaborativeControls(true);
      clock.advance(100);
      store.leaveRoom();

      const idle = store.getSnapshot();
      expect(idle.status).toBe("idle");
      expect(idle.code).toBeNull();
      expect(idle.shareUrl).toBeNull();
      expect(idle.members).toEqual([]);
      expect(idle.queue).toEqual([]);
      expect(idle.collaborativeControls).toBe(false);
      expect(idle.sync).toEqual({
        track: null,
        playing: false,
        positionMs: 0,
        updatedAtMs: 0,
        revision: 0,
      });
      expect(idle.error).toBeNull();
    }

    expect(notifications).toBe(120);
    store.joinRoom("ABC234");
    const item = store.addTrackToQueue(makeTrack());
    expect(item.ok).toBe(true);
    if (item.ok) expect(item.value.entryId).toBe("entry_1");
  });

  it("applies a storm of remote syncs only for strictly newer revisions", () => {
    const { store } = createTestStore();
    store.createRoom("Host");
    let applied = 0;
    store.subscribe(() => {
      applied += 1;
    });

    const revisions = [1, 1, 3, 2, 3, 5, 4, 5, 6, 6, 8, 7, 10, 9, 10];
    let maxRevision = 0;
    let accepted = 0;
    for (const revision of revisions) {
      const acceptedExpected = revision > maxRevision;
      const result = store.applyRemoteSync(
        makeRemoteSync(revision, {
          track: makeTrack({ videoId: `remote-${revision}` }),
          positionMs: revision * 1_000,
          updatedAtMs: NOW - (10 - revision) * 100,
        }),
      );
      expect(result).toBe(acceptedExpected);
      if (acceptedExpected) {
        maxRevision = revision;
        accepted += 1;
        expect(store.getSnapshot().sync.revision).toBe(revision);
        expect(store.getSnapshot().sync.track?.videoId).toBe(`remote-${revision}`);
        expect(store.getSnapshot().sync.positionMs).toBe(revision * 1_000);
      }
    }
    expect(maxRevision).toBe(10);
    expect(accepted).toBe(6);
    expect(applied).toBe(6);

    // a local update jumps past the storm; stale remotes stay rejected
    const local = store.updatePlayback({ positionMs: 500 });
    expect(local.ok).toBe(true);
    if (local.ok) expect(local.value.revision).toBe(11);
    expect(applied).toBe(7);
    expect(store.applyRemoteSync(makeRemoteSync(10))).toBe(false);
    expect(store.applyRemoteSync(makeRemoteSync(11))).toBe(false);
    expect(store.applyRemoteSync(makeRemoteSync(12))).toBe(true);
    expect(store.getSnapshot().sync.revision).toBe(12);
    expect(applied).toBe(8);
  });
});

describe("duplicate participant handling", () => {
  it("treats trimmed and whitespace-padded ids as the same participant", () => {
    const { store } = createTestStore();
    store.createRoom("Host");
    expect(store.addMember({ id: "u-2", name: "Bea" }).ok).toBe(true);

    for (const duplicateId of ["u-2", " u-2 ", "\tu-2\n", "  u-2  "]) {
      const result = store.addMember({ id: duplicateId, name: "Bea Clone" });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toMatch(/already in the room/i);
    }

    expect(store.getSnapshot().members.map((member) => member.id)).toEqual(["u-self", "u-2"]);
    expect(store.getSnapshot().members[1]?.name).toBe("Bea");
  });

  it("rejects re-registering the local self member in host and guest rooms", () => {
    const host = createTestStore().store;
    host.createRoom("Host");
    const hostSelf = host.addMember({ id: "u-self", name: "Clone" });
    expect(hostSelf.ok).toBe(false);
    if (!hostSelf.ok) expect(hostSelf.error).toMatch(/already in the room/i);

    const guest = createTestStore().store;
    guest.joinRoom("ABC234", "Guesty");
    const guestSelf = guest.addMember({ id: "  u-self  ", name: "Clone" });
    expect(guestSelf.ok).toBe(false);
    if (!guestSelf.ok) expect(guestSelf.error).toMatch(/already in the room/i);
    expect(guest.getSnapshot().members).toHaveLength(1);
    expect(guest.getSnapshot().members[0]?.role).toBe("guest");
  });

  it("lets a disconnected participant reconnect by id with fresh presence", () => {
    const { store, clock } = createTestStore();
    store.createRoom("Host");
    clock.advance(100);
    const first = store.addMember({ id: "u-2", name: "Bea" });
    expect(first.ok).toBe(true);
    if (first.ok) expect(first.value.joinedAtMs).toBe(NOW + 100);
    const queued = store.addTrackToQueue(makeTrack(), "u-2");
    expect(queued.ok).toBe(true);
    if (!queued.ok) return;

    clock.advance(500);
    expect(store.removeMember("u-2").ok).toBe(true);
    expect(store.getSnapshot().members.map((member) => member.id)).toEqual(["u-self"]);
    // the departed member's queued track stays in the shared queue
    expect(store.getSnapshot().queue.map((item) => item.entryId)).toEqual(["entry_1"]);

    clock.advance(500);
    const reconnected = store.addMember({ id: " u-2 ", name: "  Bea   Rao ", connected: false });
    expect(reconnected.ok).toBe(true);
    if (reconnected.ok) {
      expect(reconnected.value).toEqual({
        id: "u-2",
        name: "Bea Rao",
        role: "guest",
        joinedAtMs: NOW + 1_100,
        connected: false,
      });
    }
    expect(store.getSnapshot().members.map((member) => `${member.id}:${member.connected}`)).toEqual([
      "u-self:true",
      "u-2:false",
    ]);

    // the reconnected id can still manage tracks it queued before disconnecting
    expect(store.removeTrackFromQueue(queued.value.entryId, "u-2").ok).toBe(true);
    // but a duplicate registration while offline is still rejected
    const duplicate = store.addMember({ id: "u-2", name: "Ghost" });
    expect(duplicate.ok).toBe(false);
    if (!duplicate.ok) expect(duplicate.error).toMatch(/already in the room/i);
  });

  it("demotes a returning original host when the role has already been promoted", () => {
    const { store, clock } = createTestStore();
    store.joinRoom("ABC234", "Self Guest");
    clock.advance(100);
    const host = store.addMember({ id: "h-1", name: "Host" });
    expect(host.ok).toBe(true);
    if (host.ok) expect(host.value.role).toBe("host");
    expect(store.removeMember("h-1").ok).toBe(true);
    expect(store.getSnapshot().isHost).toBe(true);

    clock.advance(100);
    const back = store.addMember({ id: "h-1", name: "Host", connected: true });
    expect(back.ok).toBe(true);
    if (back.ok) expect(back.value.role).toBe("guest");
    expect(store.getSnapshot().members.map((member) => `${member.id}:${member.role}`)).toEqual([
      "u-self:host",
      "h-1:guest",
    ]);
    expect(store.getSnapshot().members.filter((member) => member.role === "host")).toHaveLength(1);
  });

  it("does not consume the participant cap on rejected duplicate joins", () => {
    const { store } = createTestStore();
    store.createRoom("Host");
    for (let i = 1; i < MAX_ROOM_PARTICIPANTS; i++) {
      expect(store.addMember({ id: `u-${i}`, name: `Guest ${i}` }).ok).toBe(true);
    }
    expect(store.getSnapshot().members).toHaveLength(MAX_ROOM_PARTICIPANTS);

    for (let attempt = 0; attempt < 5; attempt++) {
      const duplicate = store.addMember({ id: " u-1 ", name: "Again" });
      expect(duplicate.ok).toBe(false);
      if (!duplicate.ok) expect(duplicate.error).toMatch(/already in the room/i);
      const overflow = store.addMember({ id: `u-new-${attempt}`, name: "New" });
      expect(overflow.ok).toBe(false);
      if (!overflow.ok) expect(overflow.error).toMatch(/full/i);
    }
    expect(store.getSnapshot().members).toHaveLength(MAX_ROOM_PARTICIPANTS);
    expect(store.getSnapshot().members.some((member) => member.name === "Again")).toBe(false);
  });
});

describe("invalid room code rejection matrix", () => {
  const INVALID_CODES = [
    "ABC-234",
    "ABC_234",
    "ABC.234",
    "ABC 234",
    "AB C234",
    "ABC234/",
    "ABC234%20",
    "AB12",
    "ABC23",
    "ABC2345",
    "ABCDEFG",
    "abc23!",
    "ABC23٤",
    "ABC234Ω",
  ];

  it("rejects malformed codes without leaving idle or creating members", () => {
    const { store } = createTestStore();
    let calls = 0;
    store.subscribe(() => {
      calls += 1;
    });

    for (const raw of INVALID_CODES) {
      const result = store.joinRoom(raw, "Guest");
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error).toMatch(/room code/i);
        expect(result.error).toBe(store.getSnapshot().error);
      }
      const snap = store.getSnapshot();
      expect(snap.status).toBe("idle");
      expect(snap.code).toBeNull();
      expect(snap.shareUrl).toBeNull();
      expect(snap.members).toEqual([]);
      expect(snap.queue).toEqual([]);
      expect(snap.selfName).toBe("Aarav");
      expect(snap.sync.revision).toBe(0);
    }

    expect(calls).toBe(INVALID_CODES.length);
    store.clearError();
    expect(store.getSnapshot().error).toBeNull();
  });

  it("rejects hostile inputs consistently across code helpers", () => {
    const hostile = [
      ...INVALID_CODES,
      "preet://jam/",
      "preet://jam/?code=ABC234",
      "preet://jam/AB",
      "preet://jam/ABC2345",
      "preet://jamx/ABC234",
      "https://preet.app/listen/ABC234",
    ];
    for (const raw of hostile) {
      expect(isValidRoomCode(raw)).toBe(false);
      expect(parseRoomShareUrl(raw)).toBeNull();
      expect(buildRoomShareUrl(raw)).toBe("");
      expect(formatRoomCodeDisplay(raw)).toBe("");
      expect(buildRoomShareMessage(raw, "Host")).toBe("");
    }
  });

  it("rejects non-string join input without throwing", () => {
    const { store } = createTestStore();
    for (const raw of [null, undefined, 123456, {}, [], true] as unknown[]) {
      const result = store.joinRoom(raw as string, "Guest");
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toMatch(/room code/i);
      expect(store.getSnapshot().status).toBe("idle");
      expect(store.getSnapshot().members).toEqual([]);
    }
  });

  it("does not let invalid attempts disturb an active room", () => {
    const { store } = createTestStore();
    store.createRoom("Host");
    store.addMember({ id: "u-2", name: "Bea" });
    const before = store.getSnapshot();

    const result = store.joinRoom("ABC-234");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/already in a room/i);

    const after = store.getSnapshot();
    expect(after.status).toBe("active");
    expect(after.code).toBe(before.code);
    expect(after.shareUrl).toBe(before.shareUrl);
    expect(after.members.map((member) => member.id)).toEqual(["u-self", "u-2"]);
    expect(after.error).toMatch(/already in a room/i);

    store.leaveRoom();
    const retry = store.joinRoom("  ab c234  ");
    expect(retry.ok).toBe(false);
    expect(store.getSnapshot().status).toBe("idle");
  });

  it("recovers cleanly with a valid join after a failed attempt", () => {
    const { store } = createTestStore();
    let calls = 0;
    store.subscribe(() => {
      calls += 1;
    });

    const bad = store.joinRoom("ABC-234");
    expect(bad.ok).toBe(false);
    expect(calls).toBe(1);

    const good = store.joinRoom("  preet://jam/abc234?invite=1  ", "Bea");
    expect(good.ok).toBe(true);
    expect(calls).toBe(2);
    expect(store.getSnapshot().error).toBeNull();
    expect(store.getSnapshot().code).toBe("ABC234");
    expect(store.getSnapshot().members).toEqual([
      { id: "u-self", name: "Bea", role: "guest", joinedAtMs: NOW, connected: true },
    ]);
  });
});

describe("extreme clock skew boundaries", () => {
  it("clamps offsets symmetrically to MAX_CLOCK_SKEW_MS and ignores non-finite offsets", () => {
    const sync = makeSync({
      track: makeTrack({ durationSec: 1_000 }),
      playing: true,
      positionMs: 0,
      updatedAtMs: 0,
    });
    expect(computeExpectedPositionMs(sync, 0, MAX_CLOCK_SKEW_MS)).toBe(MAX_CLOCK_SKEW_MS);
    expect(computeExpectedPositionMs(sync, 0, MAX_CLOCK_SKEW_MS + 1)).toBe(MAX_CLOCK_SKEW_MS);
    expect(computeExpectedPositionMs(sync, 0, 10_000_000)).toBe(MAX_CLOCK_SKEW_MS);
    expect(computeExpectedPositionMs(sync, 0, MAX_CLOCK_SKEW_MS + 0.6)).toBe(MAX_CLOCK_SKEW_MS);

    expect(computeExpectedPositionMs(sync, MAX_CLOCK_SKEW_MS, -MAX_CLOCK_SKEW_MS)).toBe(0);
    expect(computeExpectedPositionMs(sync, MAX_CLOCK_SKEW_MS + 1_000, -10_000_000)).toBe(1_000);
    expect(computeExpectedPositionMs(sync, 0, -MAX_CLOCK_SKEW_MS)).toBe(0);

    expect(computeExpectedPositionMs(sync, 5_000, Number.NaN)).toBe(5_000);
    expect(computeExpectedPositionMs(sync, 5_000, Number.POSITIVE_INFINITY)).toBe(5_000);
    expect(computeExpectedPositionMs(sync, 5_000, Number.NEGATIVE_INFINITY)).toBe(5_000);
    expect(computeExpectedPositionMs(sync, 5_000, "500" as unknown as number)).toBe(5_000);
  });

  it("applies the same skew clamp to shouldResyncPosition and assessSyncDrift", () => {
    const sync = makeSync({
      track: makeTrack({ durationSec: 1_000 }),
      playing: true,
      positionMs: 0,
      updatedAtMs: 0,
    });
    expect(assessSyncDrift(300_000, sync, 0, 10_000_000)).toEqual({
      driftMs: 0,
      magnitudeMs: 0,
      expectedPositionMs: MAX_CLOCK_SKEW_MS,
      action: "ignore",
    });
    expect(assessSyncDrift(299_000, sync, 0, MAX_CLOCK_SKEW_MS).action).toBe("adjust");
    expect(assessSyncDrift(295_000, sync, 0, MAX_CLOCK_SKEW_MS).action).toBe("snap");

    expect(shouldResyncPosition(300_000, sync, 0, undefined, 10_000_000)).toBe(false);
    expect(shouldResyncPosition(301_201, sync, 0, undefined, 10_000_000)).toBe(true);
    expect(shouldResyncPosition(298_799, sync, 0, undefined, 10_000_000)).toBe(true);

    expect(assessSyncDrift(0, sync, MAX_CLOCK_SKEW_MS, -10_000_000).expectedPositionMs).toBe(0);
    expect(assessSyncDrift(3_500, sync, MAX_CLOCK_SKEW_MS, -10_000_000).action).toBe("snap");
    expect(shouldResyncPosition(0, sync, MAX_CLOCK_SKEW_MS, undefined, -10_000_000)).toBe(false);
  });

  it("caps the expected position at the track duration even under maximal skew", () => {
    const short = makeSync({
      track: makeTrack({ durationSec: 10 }),
      playing: true,
      positionMs: 9_500,
      updatedAtMs: 0,
    });
    expect(computeExpectedPositionMs(short, 0, MAX_CLOCK_SKEW_MS)).toBe(10_000);
    expect(computeExpectedPositionMs(short, 0, 10_000_000)).toBe(10_000);
    expect(assessSyncDrift(10_000, short, 0, 10_000_000)).toEqual({
      driftMs: 0,
      magnitudeMs: 0,
      expectedPositionMs: 10_000,
      action: "ignore",
    });
    // a huge negative offset never produces a negative expected position
    expect(computeExpectedPositionMs(short, 0, -MAX_CLOCK_SKEW_MS)).toBe(9_500);
  });

  it("clamps remote timestamps far in the future or past and falls back to local now", () => {
    const { store } = createTestStore();
    store.createRoom("Host");

    expect(
      store.applyRemoteSync({ ...makeRemoteSync(1), updatedAtMs: NOW + MAX_CLOCK_SKEW_MS }),
    ).toBe(true);
    expect(store.getSnapshot().sync.updatedAtMs).toBe(NOW + MAX_CLOCK_SKEW_MS);

    expect(
      store.applyRemoteSync({ ...makeRemoteSync(2), updatedAtMs: NOW + MAX_CLOCK_SKEW_MS + 1 }),
    ).toBe(true);
    expect(store.getSnapshot().sync.updatedAtMs).toBe(NOW + MAX_CLOCK_SKEW_MS);

    expect(store.applyRemoteSync({ ...makeRemoteSync(3), updatedAtMs: 10 ** 15 })).toBe(true);
    expect(store.getSnapshot().sync.updatedAtMs).toBe(NOW + MAX_CLOCK_SKEW_MS);

    const fallbacks: Array<[number, number | undefined, number]> = [
      [4, Number.NaN, NOW],
      [5, Number.POSITIVE_INFINITY, NOW],
      [6, Number.NEGATIVE_INFINITY, NOW],
      [7, undefined, NOW],
    ];
    for (const [revision, updatedAtMs, expected] of fallbacks) {
      expect(
        store.applyRemoteSync({
          ...makeRemoteSync(revision),
          updatedAtMs: updatedAtMs as number,
        }),
      ).toBe(true);
      expect(store.getSnapshot().sync.updatedAtMs).toBe(expected);
    }

    expect(store.applyRemoteSync({ ...makeRemoteSync(8), updatedAtMs: -50 })).toBe(true);
    expect(store.getSnapshot().sync.updatedAtMs).toBe(0);
    expect(store.applyRemoteSync({ ...makeRemoteSync(9), updatedAtMs: NOW + 0.5 })).toBe(true);
    expect(store.getSnapshot().sync.updatedAtMs).toBe(NOW + 1);
  });

  it("never rewinds playback when the remote anchor is clamped far ahead", () => {
    const { store, clock } = createTestStore();
    store.createRoom("Host");
    clock.advance(1_000);
    expect(
      store.applyRemoteSync(
        makeRemoteSync(1, {
          track: makeTrack({ durationSec: 1_000 }),
          playing: true,
          positionMs: 5_000,
          updatedAtMs: NOW + MAX_CLOCK_SKEW_MS,
        }),
      ),
    ).toBe(true);

    const snapshot = store.getSnapshot();
    expect(snapshot.sync.updatedAtMs).toBe(NOW + MAX_CLOCK_SKEW_MS);
    expect(computeExpectedPositionMs(snapshot.sync, clock.now())).toBe(5_000);

    clock.advance(MAX_CLOCK_SKEW_MS);
    expect(computeExpectedPositionMs(snapshot.sync, clock.now())).toBe(6_000);
    clock.advance(2_000);
    expect(computeExpectedPositionMs(snapshot.sync, clock.now())).toBe(8_000);
  });

  it("stays stable across abrupt local clock jumps backwards and forwards", () => {
    const { store, clock } = createTestStore();
    store.createRoom("Host");
    const updated = store.updatePlayback({
      track: makeTrack({ durationSec: 240 }),
      playing: true,
      positionMs: 1_000,
    });
    expect(updated.ok).toBe(true);

    // local clock jumps 60s backwards: elapsed clamps to zero, no negative position
    clock.set(NOW - 60_000);
    expect(computeExpectedPositionMs(store.getSnapshot().sync, clock.now())).toBe(1_000);
    expect(shouldResyncPosition(1_000, store.getSnapshot().sync, clock.now())).toBe(false);
    expect(shouldResyncPosition(2_201, store.getSnapshot().sync, clock.now())).toBe(true);

    // local clock jumps 3 minutes forward: expected advances and drift snaps
    clock.set(NOW + 180_000);
    expect(computeExpectedPositionMs(store.getSnapshot().sync, clock.now())).toBe(181_000);
    const farDrift = assessSyncDrift(1_000, store.getSnapshot().sync, clock.now());
    expect(farDrift.action).toBe("snap");
    expect(farDrift.expectedPositionMs).toBe(181_000);

    // local clock jumps far ahead: expected saturates at the track duration
    clock.set(NOW + 10_000_000);
    expect(computeExpectedPositionMs(store.getSnapshot().sync, clock.now())).toBe(240_000);
  });
});

describe("synced emoji reactions", () => {
  it("pins reaction constants and validates supported emojis", () => {
    expect(ROOM_REACTION_EMOJIS.length).toBeGreaterThanOrEqual(4);
    expect(MAX_ROOM_REACTIONS).toBe(12);
    expect(ROOM_REACTION_TTL_MS).toBe(10_000);
    for (const emoji of ROOM_REACTION_EMOJIS) {
      expect(isValidReactionEmoji(emoji)).toBe(true);
    }
    expect(isValidReactionEmoji("🚀")).toBe(false);
    expect(isValidReactionEmoji("")).toBe(false);
    expect(isValidReactionEmoji(null)).toBe(false);
    expect(isValidReactionEmoji(42)).toBe(false);
  });

  it("requires an active room, valid emoji, and room membership to send a reaction", () => {
    const { store } = createTestStore();
    const idle = store.sendReaction(ROOM_REACTION_EMOJIS[0]);
    expect(idle.ok).toBe(false);
    if (!idle.ok) expect(idle.error).toMatch(/not in a room/i);

    store.createRoom("Aarav");
    const badEmoji = store.sendReaction("🚀" as (typeof ROOM_REACTION_EMOJIS)[number]);
    expect(badEmoji.ok).toBe(false);
    if (!badEmoji.ok) expect(badEmoji.error).toMatch(/supported/i);

    const outsider = store.sendReaction(ROOM_REACTION_EMOJIS[0], "stranger");
    expect(outsider.ok).toBe(false);
    if (!outsider.ok) expect(outsider.error).toMatch(/members/i);
  });

  it("records local reactions, trims custom names, caps history, and resets on leave", () => {
    const { store, clock } = createTestStore();
    store.createRoom("Aarav");
    const first = store.sendReaction("🔥", undefined, "  Aarav   Host  ");
    expect(first.ok).toBe(true);
    if (first.ok) {
      expect(first.value).toEqual({
        id: "react_1",
        emoji: "🔥",
        senderId: "u-self",
        senderName: "Aarav Host",
        sentAtMs: NOW,
      });
    }

    for (let i = 0; i < MAX_ROOM_REACTIONS + 5; i++) {
      clock.advance(10);
      store.sendReaction(ROOM_REACTION_EMOJIS[i % ROOM_REACTION_EMOJIS.length]);
    }
    const snap = store.getSnapshot();
    expect(snap.reactions.length).toBe(MAX_ROOM_REACTIONS);
    expect(snap.reactions[snap.reactions.length - 1]?.id).toBe(`react_${MAX_ROOM_REACTIONS + 6}`);

    store.leaveRoom();
    expect(store.getSnapshot().reactions).toEqual([]);
  });

  it("applies remote reactions defensively, deduplicates ids, and clamps future timestamps", () => {
    const { store } = createTestStore();
    expect(
      store.applyRemoteReaction({
        id: "r-idle",
        emoji: "❤️",
        senderId: "u-2",
        senderName: "Bea",
        sentAtMs: NOW,
      }),
    ).toBe(false);

    store.createRoom("Aarav");
    expect(
      store.applyRemoteReaction({
        id: "   ",
        emoji: "❤️",
        senderId: "u-2",
        senderName: "Bea",
        sentAtMs: NOW,
      }),
    ).toBe(false);
    expect(
      store.applyRemoteReaction({
        id: "r-bad",
        emoji: "🛸" as (typeof ROOM_REACTION_EMOJIS)[number],
        senderId: "u-2",
        senderName: "Bea",
        sentAtMs: NOW,
      }),
    ).toBe(false);
    expect(
      store.applyRemoteReaction({
        id: "r-future",
        emoji: "🎵",
        senderId: "u-2",
        senderName: "   ",
        sentAtMs: NOW + MAX_CLOCK_SKEW_MS * 10,
      }),
    ).toBe(true);
    expect(
      store.applyRemoteReaction({
        id: "r-future",
        emoji: "👏",
        senderId: "u-2",
        senderName: "Bea",
        sentAtMs: NOW,
      }),
    ).toBe(false);

    const saved = store.getSnapshot().reactions;
    expect(saved.length).toBe(1);
    expect(saved[0]).toEqual({
      id: "r-future",
      emoji: "🎵",
      senderId: "u-2",
      senderName: "Guest",
      sentAtMs: NOW + MAX_CLOCK_SKEW_MS,
    });
  });

  it("filters and prunes expired reactions by TTL without unnecessary notifications", () => {
    const { store, clock } = createTestStore();
    store.createRoom("Aarav");
    store.sendReaction("🔥");
    clock.advance(8_000);
    store.sendReaction("✨");

    const active = getActiveReactions(store.getSnapshot().reactions, clock.now(), 5_000);
    expect(active.map((r) => r.emoji)).toEqual(["✨"]);
    expect(getActiveReactions([], clock.now())).toEqual([]);

    let calls = 0;
    store.subscribe(() => {
      calls += 1;
    });
    expect(store.pruneExpiredReactions(10_000)).toBe(0);
    expect(calls).toBe(0);

    expect(store.pruneExpiredReactions(5_000)).toBe(1);
    expect(calls).toBe(1);
    expect(store.getSnapshot().reactions.map((r) => r.emoji)).toEqual(["✨"]);
  });
});
