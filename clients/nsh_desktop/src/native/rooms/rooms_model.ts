// Listen Together room domain model for Preet desktop v1.
// Pure state machine: zero "nsh" imports, zero raw color literals, zero external deps.

import { trackDurationMs, type Track } from "../../model/player_model";

export const ROOM_CODE_LENGTH = 6;
export const ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const DEFAULT_SYNC_DRIFT_THRESHOLD_MS = 1200;
export const ROOM_SHARE_SCHEME = "preet://jam/";
/** Drift below this many milliseconds is normal jitter and leaves playback alone. */
export const SYNC_DRIFT_IGNORE_MS = 350;
/** Drift above this many milliseconds snaps playback to the shared position. */
export const SYNC_DRIFT_SNAP_MS = DEFAULT_SYNC_DRIFT_THRESHOLD_MS;
/** Hard cap on listeners in a single room (host included). */
export const MAX_ROOM_PARTICIPANTS = 32;
/** Room clocks further than this from local time are clamped before use. */
export const MAX_CLOCK_SKEW_MS = 5 * 60_000;
/** Supported synced emoji reaction cues inside Listen Together rooms. */
export const ROOM_REACTION_EMOJIS = ["🔥", "❤️", "🎵", "👏", "🙌", "✨"] as const;
/** Maximum number of recent reactions retained in room state. */
export const MAX_ROOM_REACTIONS = 12;
/** Default lifetime for displaying an ephemeral reaction cue. */
export const ROOM_REACTION_TTL_MS = 10_000;

const ROOM_CODE_PATTERN = /^[A-Z0-9]{6}$/;
const CONTROL_AND_FORMAT_RE =
  /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g;
const JAM_PATH_MARKER = "/jam/";
const MAX_DISPLAY_NAME_LENGTH = 40;
const DEFAULT_SELF_ID = "self";
const DEFAULT_SELF_NAME = "Listener";
const DEFAULT_MEMBER_NAME = "Guest";

export type RoomRole = "host" | "guest";
export type RoomReactionEmoji = (typeof ROOM_REACTION_EMOJIS)[number];

export interface RoomReaction {
  id: string;
  emoji: RoomReactionEmoji;
  senderId: string;
  senderName: string;
  sentAtMs: number;
}

export interface RoomMember {
  id: string;
  name: string;
  role: RoomRole;
  joinedAtMs: number;
  connected: boolean;
}

export interface RoomQueueItem {
  entryId: string;
  track: Track;
  addedById: string;
  addedByName: string;
  addedAtMs: number;
}

export interface RoomSyncState {
  track: Track | null;
  playing: boolean;
  positionMs: number;
  updatedAtMs: number;
  revision: number;
}

export interface RoomSnapshot {
  status: "idle" | "active";
  code: string | null;
  shareUrl: string | null;
  selfId: string;
  selfName: string;
  isHost: boolean;
  members: readonly RoomMember[];
  queue: readonly RoomQueueItem[];
  reactions: readonly RoomReaction[];
  sync: RoomSyncState;
  collaborativeControls: boolean;
  error: string | null;
}

export type RoomResult<T = void> = { ok: true; value: T } | { ok: false; error: string };

export interface RoomStoreOptions {
  selfId?: string;
  selfName?: string;
  now?: () => number;
  random?: () => number;
}

export interface RoomStore {
  getSnapshot(): RoomSnapshot;
  subscribe(listener: (snap: RoomSnapshot) => void): () => void;
  setDisplayName(name: string): void;
  createRoom(hostName?: string, initialTrack?: Track | null): RoomResult<RoomSnapshot>;
  joinRoom(codeOrUrl: string, guestName?: string): RoomResult<RoomSnapshot>;
  leaveRoom(): void;
  addMember(member: { id: string; name: string; connected?: boolean }): RoomResult<RoomMember>;
  removeMember(memberId: string): RoomResult<void>;
  setMemberConnected(memberId: string, connected: boolean): void;
  setCollaborativeControls(enabled: boolean): RoomResult<void>;
  addTrackToQueue(track: Track, addedById?: string, addedByName?: string): RoomResult<RoomQueueItem>;
  removeTrackFromQueue(entryId: string, actorId?: string): RoomResult<void>;
  updatePlayback(
    patch: { track?: Track | null; playing?: boolean; positionMs?: number },
    actorId?: string,
  ): RoomResult<RoomSyncState>;
  applyRemoteSync(sync: RoomSyncState): boolean;
  sendReaction(
    emoji: RoomReactionEmoji,
    actorId?: string,
    actorName?: string,
  ): RoomResult<RoomReaction>;
  applyRemoteReaction(reaction: RoomReaction): boolean;
  pruneExpiredReactions(ttlMs?: number): number;
  clearError(): void;
}

function okResult<T>(value: T): RoomResult<T> {
  return { ok: true, value };
}

function okVoid(): RoomResult<void> {
  return { ok: true, value: undefined };
}

/**
 * Generates a 6-character room code from {@link ROOM_CODE_ALPHABET}.
 * Pass a seeded `random` for deterministic codes.
 */
export function generateRoomCode(random: () => number = Math.random): string {
  const rng = typeof random === "function" ? random : Math.random;
  const alphabetLength = ROOM_CODE_ALPHABET.length;
  let code = "";
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
    const sample = rng();
    const clamped =
      typeof sample === "number" && Number.isFinite(sample)
        ? Math.min(1, Math.max(0, sample))
        : 0;
    const index = Math.min(alphabetLength - 1, Math.floor(clamped * alphabetLength));
    code += ROOM_CODE_ALPHABET.charAt(index);
  }
  return code;
}

function cleanRoomCodeText(raw: string): string {
  return raw.replace(CONTROL_AND_FORMAT_RE, "").normalize("NFKC");
}

function safeDecodeUriComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function extractJamToken(raw: string): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = cleanRoomCodeText(raw).trim();
  if (cleaned.length === 0) return null;
  const markerIndex = cleaned.toLowerCase().indexOf(JAM_PATH_MARKER);
  if (markerIndex < 0) return null;
  const rest = cleaned.slice(markerIndex + JAM_PATH_MARKER.length);
  const decoded = safeDecodeUriComponent(rest);
  const token = decoded.split(/[/?#\s%&]/)[0] ?? "";
  return token.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
}

/**
 * Sanitizes a pasted room code or share URL: strips control/zero-width
 * characters, normalizes compatibility forms, extracts the code from
 * `preet://jam/CODE` (or any URL containing `/jam/CODE`), and uppercases it.
 */
export function normalizeRoomCode(raw: string): string {
  if (typeof raw !== "string") return "";
  const fromJam = extractJamToken(raw);
  if (fromJam !== null) return fromJam;
  return cleanRoomCodeText(raw).trim().toUpperCase();
}

/**
 * Join validation is deliberately alphanumeric (`[A-Z0-9]{6}`) after
 * normalization so hand-typed or pasted codes like `ABC234` always validate.
 * Generation still uses the unambiguous {@link ROOM_CODE_ALPHABET}.
 */
export function isValidRoomCode(raw: string): boolean {
  if (typeof raw !== "string") return false;
  return ROOM_CODE_PATTERN.test(normalizeRoomCode(raw));
}

export function buildRoomShareUrl(code: string): string {
  const normalized = normalizeRoomCode(code);
  if (!ROOM_CODE_PATTERN.test(normalized)) return "";
  return `${ROOM_SHARE_SCHEME}${normalized}`;
}

/**
 * Formats a room code for display as `XXX YYY` (two 3-character groups).
 * Returns an empty string for anything that doesn't normalize to a valid code.
 */
export function formatRoomCodeDisplay(code: string | null | undefined): string {
  const normalized = normalizeRoomCode(code ?? "");
  if (!ROOM_CODE_PATTERN.test(normalized)) return "";
  return `${normalized.slice(0, 3)} ${normalized.slice(3)}`;
}

/**
 * Builds the human-readable share message for a room code.
 * Returns an empty string when the code is invalid.
 */
export function buildRoomShareMessage(
  code: string | null | undefined,
  hostName?: string,
): string {
  const normalized = normalizeRoomCode(code ?? "");
  if (!isValidRoomCode(normalized)) return "";
  const formatted = formatRoomCodeDisplay(normalized);
  const url = buildRoomShareUrl(normalized);
  const cleanHost = normalizeDisplayName(hostName ?? "");
  return cleanHost.length > 0
    ? `Join ${cleanHost}'s Preet jam (${formatted}) — ${url}`
    : `Join my Preet jam (${formatted}) — ${url}`;
}

/**
 * Parses a `preet://jam/CODE` share link (or any URL containing `/jam/CODE`)
 * and returns the normalized code, or null when the link holds no valid code.
 */
export function parseRoomShareUrl(raw: string): string | null {
  const token = extractJamToken(raw);
  if (token === null || token.length === 0) return null;
  return ROOM_CODE_PATTERN.test(token) ? token : null;
}

/** Trims, collapses internal whitespace, and caps at 40 characters. */
export function normalizeDisplayName(raw: string): string {
  if (typeof raw !== "string") return "";
  const collapsed = raw.trim().replace(/\s+/g, " ");
  if (collapsed.length <= MAX_DISPLAY_NAME_LENGTH) return collapsed;
  return collapsed.slice(0, MAX_DISPLAY_NAME_LENGTH).trimEnd();
}

function sanitizePositionMs(value: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value);
}

function clampToDuration(positionMs: number, track: Track | null): number {
  const durationMs = trackDurationMs(track);
  if (durationMs > 0 && positionMs > durationMs) return durationMs;
  return positionMs;
}

function sanitizeClockOffsetMs(value: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return Math.max(-MAX_CLOCK_SKEW_MS, Math.min(MAX_CLOCK_SKEW_MS, Math.round(value)));
}

/**
 * Expected shared playback position at `nowMs`.
 * `clockOffsetMs` is "room clock minus local clock" (host/relay clock ahead
 * of local when positive), matching NTP-style offset estimates.
 */
export function computeExpectedPositionMs(
  sync: RoomSyncState,
  nowMs: number,
  clockOffsetMs: number = 0,
): number {
  const base = clampToDuration(sanitizePositionMs(sync.positionMs), sync.track);
  if (!sync.playing || sync.track === null) return base;

  const offset = sanitizeClockOffsetMs(clockOffsetMs);
  const localNowMs = typeof nowMs === "number" && Number.isFinite(nowMs) ? nowMs : 0;
  const updatedAtMs =
    typeof sync.updatedAtMs === "number" && Number.isFinite(sync.updatedAtMs)
      ? sync.updatedAtMs
      : localNowMs + offset;
  const elapsedMs = Math.max(0, localNowMs + offset - updatedAtMs);
  return clampToDuration(Math.round(base + elapsedMs), sync.track);
}

/**
 * True when local playback drifted more than `thresholdMs` from the expected
 * shared position. No shared track means there is nothing to resync against.
 */
export function shouldResyncPosition(
  localPositionMs: number,
  sync: RoomSyncState,
  nowMs: number,
  thresholdMs: number = DEFAULT_SYNC_DRIFT_THRESHOLD_MS,
  clockOffsetMs: number = 0,
): boolean {
  if (sync.track === null) return false;
  if (typeof localPositionMs !== "number" || !Number.isFinite(localPositionMs)) return true;
  const threshold =
    typeof thresholdMs === "number" && Number.isFinite(thresholdMs) && thresholdMs >= 0
      ? thresholdMs
      : DEFAULT_SYNC_DRIFT_THRESHOLD_MS;
  const expected = computeExpectedPositionMs(sync, nowMs, clockOffsetMs);
  return Math.abs(localPositionMs - expected) > threshold;
}

export type SyncDriftAction = "ignore" | "adjust" | "snap";

export interface SyncDriftAssessment {
  /** Signed `localPositionMs - expectedPositionMs`. */
  readonly driftMs: number;
  readonly magnitudeMs: number;
  readonly expectedPositionMs: number;
  readonly action: SyncDriftAction;
}

/**
 * Classifies a drift magnitude into the playback sync policy:
 * below `SYNC_DRIFT_IGNORE_MS` jitter is ignored, up to `SYNC_DRIFT_SNAP_MS`
 * playback is gently adjusted, and beyond it playback snaps to the shared
 * position. Non-finite drift always snaps.
 */
export function classifySyncDrift(driftMs: number): SyncDriftAction {
  if (typeof driftMs !== "number" || !Number.isFinite(driftMs)) return "snap";
  const magnitude = Math.abs(driftMs);
  if (magnitude < SYNC_DRIFT_IGNORE_MS) return "ignore";
  if (magnitude > SYNC_DRIFT_SNAP_MS) return "snap";
  return "adjust";
}

/**
 * Measures how far local playback has drifted from the shared room position
 * and picks the correction action (`ignore` / `adjust` / `snap`).
 * A room without a shared track never needs correction.
 */
export function assessSyncDrift(
  localPositionMs: number,
  sync: RoomSyncState,
  nowMs: number,
  clockOffsetMs: number = 0,
): SyncDriftAssessment {
  const expectedPositionMs = computeExpectedPositionMs(sync, nowMs, clockOffsetMs);
  if (sync.track === null) {
    return { driftMs: 0, magnitudeMs: 0, expectedPositionMs, action: "ignore" };
  }
  if (typeof localPositionMs !== "number" || !Number.isFinite(localPositionMs)) {
    return {
      driftMs: Number.NaN,
      magnitudeMs: Number.POSITIVE_INFINITY,
      expectedPositionMs,
      action: "snap",
    };
  }
  const driftMs = Math.round(localPositionMs) - expectedPositionMs;
  const magnitudeMs = Math.abs(driftMs);
  return {
    driftMs,
    magnitudeMs,
    expectedPositionMs,
    action: classifySyncDrift(magnitudeMs),
  };
}

function sanitizeTrack(value: Track | null | undefined): Track | null {
  if (value === null || value === undefined || typeof value !== "object") return null;
  const videoId = typeof value.videoId === "string" ? value.videoId.trim() : "";
  if (videoId.length === 0) return null;

  const title = typeof value.title === "string" && value.title.trim().length > 0 ? value.title : videoId;
  const artist = typeof value.artist === "string" ? value.artist : "";
  const track: Track = { videoId, title, artist };

  if (typeof value.artistId === "string") track.artistId = value.artistId;
  if (typeof value.album === "string") track.album = value.album;
  if (typeof value.albumId === "string") track.albumId = value.albumId;
  if (
    typeof value.durationSec === "number" &&
    Number.isFinite(value.durationSec) &&
    value.durationSec >= 0
  ) {
    track.durationSec = value.durationSec;
  }
  if (typeof value.artworkUrl === "string") track.artworkUrl = value.artworkUrl;
  if (typeof value.isExplicit === "boolean") track.isExplicit = value.isExplicit;
  return track;
}

function cloneTrack(track: Track | null): Track | null {
  return track === null ? null : { ...track };
}

function isSameTrack(a: Track | null, b: Track | null): boolean {
  if (a === null || b === null) return a === b;
  return a.videoId === b.videoId;
}

function idleSyncState(): RoomSyncState {
  return { track: null, playing: false, positionMs: 0, updatedAtMs: 0, revision: 0 };
}

/**
 * Picks the oldest connected guest; falls back to the oldest guest overall
 * when nobody is connected. Ties keep insertion order.
 */
function pickHostCandidate(members: readonly RoomMember[]): RoomMember | null {
  const guests = members.filter((member) => member.role !== "host");
  if (guests.length === 0) return null;
  const connectedGuests = guests.filter((member) => member.connected);
  const pool = connectedGuests.length > 0 ? connectedGuests : guests;
  let candidate = pool[0];
  for (let i = 1; i < pool.length; i++) {
    if (pool[i].joinedAtMs < candidate.joinedAtMs) candidate = pool[i];
  }
  return candidate;
}

/** Returns true when `value` is one of the supported room reaction emojis. */
export function isValidReactionEmoji(value: unknown): value is RoomReactionEmoji {
  return (
    typeof value === "string" &&
    (ROOM_REACTION_EMOJIS as readonly string[]).includes(value)
  );
}

/**
 * Returns reactions that are still within `ttlMs` of `nowMs`, ordered oldest
 * to newest. Non-finite timestamps or TTLs fall back safely.
 */
export function getActiveReactions(
  reactions: readonly RoomReaction[],
  nowMs: number,
  ttlMs: number = ROOM_REACTION_TTL_MS,
): RoomReaction[] {
  if (!Array.isArray(reactions) || reactions.length === 0) return [];
  const safeNow = typeof nowMs === "number" && Number.isFinite(nowMs) ? nowMs : 0;
  const safeTtl =
    typeof ttlMs === "number" && Number.isFinite(ttlMs) && ttlMs >= 0
      ? ttlMs
      : ROOM_REACTION_TTL_MS;
  return reactions
    .filter((item) => {
      if (item === null || typeof item !== "object") return false;
      if (!Number.isFinite(item.sentAtMs)) return false;
      return safeNow - item.sentAtMs <= safeTtl;
    })
    .map((item) => ({ ...item }));
}

export function createRoomStore(options: RoomStoreOptions = {}): RoomStore {
  const now = typeof options.now === "function" ? options.now : Date.now;
  const random = typeof options.random === "function" ? options.random : Math.random;

  const selfId =
    typeof options.selfId === "string" && options.selfId.trim().length > 0
      ? options.selfId.trim()
      : DEFAULT_SELF_ID;
  let selfName = normalizeDisplayName(options.selfName ?? "") || DEFAULT_SELF_NAME;

  let status: "idle" | "active" = "idle";
  let code: string | null = null;
  let members: RoomMember[] = [];
  let queue: RoomQueueItem[] = [];
  let reactions: RoomReaction[] = [];
  let sync: RoomSyncState = idleSyncState();
  let collaborativeControls = false;
  let error: string | null = null;
  let entrySeq = 0;
  let reactionSeq = 0;

  let cached: RoomSnapshot | null = null;
  const listeners = new Set<(snap: RoomSnapshot) => void>();

  const buildSnapshot = (): RoomSnapshot => {
    const self = members.find((member) => member.id === selfId);
    return {
      status,
      code,
      shareUrl: code === null ? null : buildRoomShareUrl(code),
      selfId,
      selfName,
      isHost: self?.role === "host",
      members: members.map((member) => ({ ...member })),
      queue: queue.map((item) => ({ ...item, track: { ...item.track } })),
      reactions: reactions.map((item) => ({ ...item })),
      sync: { ...sync, track: cloneTrack(sync.track) },
      collaborativeControls,
      error,
    };
  };

  const getSnapshot = (): RoomSnapshot => {
    if (cached === null) cached = buildSnapshot();
    return cached;
  };

  const notify = (): void => {
    cached = null;
    if (listeners.size === 0) return;
    const snapshot = getSnapshot();
    const pending = Array.from(listeners);
    for (let i = 0; i < pending.length; i++) {
      try {
        pending[i](snapshot);
      } catch {
        // Listener failures must never corrupt room state.
      }
    }
  };

  const fail = (message: string): RoomResult<never> => {
    error = message;
    notify();
    return { ok: false, error: message };
  };

  const resetToIdle = (): void => {
    status = "idle";
    code = null;
    members = [];
    queue = [];
    reactions = [];
    sync = idleSyncState();
    collaborativeControls = false;
    error = null;
    entrySeq = 0;
    reactionSeq = 0;
  };

  const selfIsHost = (): boolean =>
    members.some((member) => member.id === selfId && member.role === "host");

  const resolveActor = (actorId?: string): string =>
    typeof actorId === "string" && actorId.trim().length > 0 ? actorId.trim() : selfId;

  return {
    getSnapshot,

    subscribe(listener: (snap: RoomSnapshot) => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    setDisplayName(name: string): void {
      const normalized = normalizeDisplayName(name);
      if (normalized.length === 0) return;
      let changed = normalized !== selfName;
      selfName = normalized;
      const self = members.find((member) => member.id === selfId);
      if (self !== undefined && self.name !== normalized) {
        self.name = normalized;
        changed = true;
      }
      if (changed) notify();
    },

    createRoom(hostName?: string, initialTrack?: Track | null): RoomResult<RoomSnapshot> {
      if (status === "active") {
        return fail("You're already in a room. Leave it before creating another.");
      }
      const resolvedName = normalizeDisplayName(hostName ?? "") || selfName || DEFAULT_SELF_NAME;
      const track = initialTrack === undefined ? null : sanitizeTrack(initialTrack);
      const startedAtMs = now();
      selfName = resolvedName;
      status = "active";
      code = generateRoomCode(random);
      members = [
        { id: selfId, name: resolvedName, role: "host", joinedAtMs: startedAtMs, connected: true },
      ];
      queue = [];
      reactions = [];
      entrySeq = 0;
      reactionSeq = 0;
      sync = { track, playing: false, positionMs: 0, updatedAtMs: startedAtMs, revision: 0 };
      collaborativeControls = false;
      error = null;
      notify();
      return okResult(getSnapshot());
    },

    joinRoom(codeOrUrl: string, guestName?: string): RoomResult<RoomSnapshot> {
      if (status === "active") {
        return fail("You're already in a room. Leave it before joining another.");
      }
      const normalizedCode = normalizeRoomCode(codeOrUrl ?? "");
      if (!isValidRoomCode(normalizedCode)) {
        return fail("That room code doesn't look right. Check the 6-character code and try again.");
      }
      const resolvedName = normalizeDisplayName(guestName ?? "") || selfName || DEFAULT_SELF_NAME;
      const joinedAtMs = now();
      selfName = resolvedName;
      status = "active";
      code = normalizedCode;
      members = [
        { id: selfId, name: resolvedName, role: "guest", joinedAtMs, connected: true },
      ];
      queue = [];
      reactions = [];
      entrySeq = 0;
      reactionSeq = 0;
      sync = { track: null, playing: false, positionMs: 0, updatedAtMs: joinedAtMs, revision: 0 };
      collaborativeControls = false;
      error = null;
      notify();
      return okResult(getSnapshot());
    },

    leaveRoom(): void {
      if (status === "idle") {
        if (error !== null) {
          error = null;
          notify();
        }
        return;
      }
      resetToIdle();
      notify();
    },

    addMember(member: { id: string; name: string; connected?: boolean }): RoomResult<RoomMember> {
      if (status !== "active") return fail("You're not in a room.");
      const id =
        member !== null && typeof member === "object" && typeof member.id === "string"
          ? member.id.trim()
          : "";
      if (id.length === 0) return fail("A member needs an id.");
      if (members.some((existing) => existing.id === id)) {
        return fail("That member is already in the room.");
      }
      if (members.length >= MAX_ROOM_PARTICIPANTS) {
        return fail("This room is full. Ask the host to start a new jam.");
      }
      const name = normalizeDisplayName(member.name ?? "") || DEFAULT_MEMBER_NAME;
      const hasHost = members.some((existing) => existing.role === "host");
      const added: RoomMember = {
        id,
        name,
        // A host-created room already has self as host; on a guest-joined store
        // the first remote member to appear is the room's host.
        role: hasHost ? "guest" : "host",
        joinedAtMs: now(),
        connected: member.connected !== false,
      };
      members = [...members, added];
      error = null;
      notify();
      return okResult({ ...added });
    },

    removeMember(memberId: string): RoomResult<void> {
      if (status !== "active") return fail("You're not in a room.");
      const id = typeof memberId === "string" ? memberId.trim() : "";
      const target = members.find((member) => member.id === id);
      if (target === undefined) return fail("That member isn't in the room.");
      if (target.id === selfId && target.role !== "host") {
        return fail("Guests can't remove themselves. Leave the room instead.");
      }
      const remaining = members.filter((member) => member.id !== target.id);
      if (remaining.length === 0) {
        resetToIdle();
        notify();
        return okVoid();
      }
      if (target.role === "host" && !remaining.some((member) => member.role === "host")) {
        const promoted = pickHostCandidate(remaining);
        if (promoted !== null) promoted.role = "host";
      }
      members = remaining;
      error = null;
      notify();
      return okVoid();
    },

    setMemberConnected(memberId: string, connected: boolean): void {
      if (status !== "active") return;
      const id = typeof memberId === "string" ? memberId.trim() : "";
      const member = members.find((candidate) => candidate.id === id);
      if (member === undefined) return;
      const next = connected !== false;
      if (member.connected === next) return;
      member.connected = next;
      notify();
    },

    setCollaborativeControls(enabled: boolean): RoomResult<void> {
      if (status !== "active") return fail("You're not in a room.");
      if (!selfIsHost()) return fail("Only the host can change room controls.");
      collaborativeControls = enabled === true;
      error = null;
      notify();
      return okVoid();
    },

    addTrackToQueue(track: Track, addedById?: string, addedByName?: string): RoomResult<RoomQueueItem> {
      if (status !== "active") return fail("You're not in a room.");
      const cleanTrack = sanitizeTrack(track);
      if (cleanTrack === null) return fail("That track can't be added to the queue.");
      const actorId = resolveActor(addedById);
      const actor = members.find((member) => member.id === actorId);
      if (actor === undefined) return fail("Only members of the room can add tracks.");
      const preferredName = normalizeDisplayName(addedByName ?? "");
      entrySeq += 1;
      const item: RoomQueueItem = {
        entryId: `entry_${entrySeq}`,
        track: cleanTrack,
        addedById: actorId,
        addedByName: preferredName.length > 0 ? preferredName : actor.name,
        addedAtMs: now(),
      };
      queue = [...queue, item];
      error = null;
      notify();
      return okResult({ ...item, track: { ...item.track } });
    },

    removeTrackFromQueue(entryId: string, actorId?: string): RoomResult<void> {
      if (status !== "active") return fail("You're not in a room.");
      const id = typeof entryId === "string" ? entryId.trim() : "";
      const index = queue.findIndex((item) => item.entryId === id);
      if (index < 0) return fail("That track isn't in the queue.");
      const actor = resolveActor(actorId);
      const actorMember = members.find((member) => member.id === actor);
      const item = queue[index];
      const allowed = actorMember?.role === "host" || item.addedById === actor;
      if (!allowed) return fail("Only the host can remove a track someone else added.");
      queue = [...queue.slice(0, index), ...queue.slice(index + 1)];
      error = null;
      notify();
      return okVoid();
    },

    updatePlayback(
      patch: { track?: Track | null; playing?: boolean; positionMs?: number },
      actorId?: string,
    ): RoomResult<RoomSyncState> {
      if (status !== "active") return fail("You're not in a room.");
      if (patch === null || typeof patch !== "object") {
        return fail("That playback update is invalid.");
      }
      const actor = resolveActor(actorId);
      const actorMember = members.find((member) => member.id === actor);
      const allowed =
        actorMember?.role === "host" || (collaborativeControls && actorMember !== undefined);
      if (!allowed) {
        return fail(
          collaborativeControls
            ? "Only room members can change playback."
            : "Only the host can change playback.",
        );
      }

      let nextTrack: Track | null;
      if (patch.track === undefined) {
        nextTrack = cloneTrack(sync.track);
      } else if (patch.track === null) {
        nextTrack = null;
      } else {
        nextTrack = sanitizeTrack(patch.track);
        if (nextTrack === null) return fail("That track is invalid.");
      }

      const trackChanged = !isSameTrack(sync.track, nextTrack);
      let nextPositionMs =
        nextTrack === null
          ? 0
          : patch.positionMs !== undefined
            ? sanitizePositionMs(patch.positionMs)
            : trackChanged
              ? 0
              : sanitizePositionMs(sync.positionMs);
      nextPositionMs = clampToDuration(nextPositionMs, nextTrack);

      const nextPlaying =
        nextTrack === null
          ? false
          : typeof patch.playing === "boolean"
            ? patch.playing
            : sync.playing;

      sync = {
        track: nextTrack,
        playing: nextPlaying,
        positionMs: nextPositionMs,
        updatedAtMs: now(),
        revision: sync.revision + 1,
      };
      error = null;
      notify();
      return okResult({ ...sync, track: cloneTrack(sync.track) });
    },

    applyRemoteSync(incoming: RoomSyncState): boolean {
      if (status !== "active") return false;
      if (incoming === null || typeof incoming !== "object") return false;
      const revision =
        typeof incoming.revision === "number" && Number.isFinite(incoming.revision)
          ? Math.max(0, Math.floor(incoming.revision))
          : Number.NaN;
      if (!Number.isFinite(revision) || revision <= sync.revision) return false;

      const track = sanitizeTrack(incoming.track);
      const playing = track !== null && incoming.playing === true;
      const positionMs =
        track === null ? 0 : clampToDuration(sanitizePositionMs(incoming.positionMs), track);
      const localNowMs = now();
      const rawUpdatedAtMs =
        typeof incoming.updatedAtMs === "number" && Number.isFinite(incoming.updatedAtMs)
          ? Math.max(0, Math.round(incoming.updatedAtMs))
          : localNowMs;
      const updatedAtMs = Math.min(rawUpdatedAtMs, localNowMs + MAX_CLOCK_SKEW_MS);

      sync = { track, playing, positionMs, updatedAtMs, revision };
      error = null;
      notify();
      return true;
    },

    sendReaction(
      emoji: RoomReactionEmoji,
      actorId?: string,
      actorName?: string,
    ): RoomResult<RoomReaction> {
      if (status !== "active") return fail("You're not in a room.");
      if (!isValidReactionEmoji(emoji)) return fail("That reaction isn't supported.");
      const resolvedId = resolveActor(actorId);
      const actor = members.find((member) => member.id === resolvedId);
      if (actor === undefined) return fail("Only members of the room can send reactions.");
      const preferredName = normalizeDisplayName(actorName ?? "");
      reactionSeq += 1;
      const reaction: RoomReaction = {
        id: `react_${reactionSeq}`,
        emoji,
        senderId: resolvedId,
        senderName: preferredName.length > 0 ? preferredName : actor.name,
        sentAtMs: now(),
      };
      reactions = [...reactions, reaction].slice(-MAX_ROOM_REACTIONS);
      error = null;
      notify();
      return okResult({ ...reaction });
    },

    applyRemoteReaction(incoming: RoomReaction): boolean {
      if (status !== "active") return false;
      if (incoming === null || typeof incoming !== "object") return false;
      const id = typeof incoming.id === "string" ? incoming.id.trim() : "";
      if (id.length === 0) return false;
      if (!isValidReactionEmoji(incoming.emoji)) return false;
      if (reactions.some((existing) => existing.id === id)) return false;
      const senderId = typeof incoming.senderId === "string" ? incoming.senderId.trim() : "";
      if (senderId.length === 0) return false;
      const senderName = normalizeDisplayName(incoming.senderName ?? "") || DEFAULT_MEMBER_NAME;
      const localNowMs = now();
      const rawSentAtMs =
        typeof incoming.sentAtMs === "number" && Number.isFinite(incoming.sentAtMs)
          ? Math.max(0, Math.round(incoming.sentAtMs))
          : localNowMs;
      const sentAtMs = Math.min(rawSentAtMs, localNowMs + MAX_CLOCK_SKEW_MS);
      const reaction: RoomReaction = {
        id,
        emoji: incoming.emoji,
        senderId,
        senderName,
        sentAtMs,
      };
      reactions = [...reactions, reaction].slice(-MAX_ROOM_REACTIONS);
      error = null;
      notify();
      return true;
    },

    pruneExpiredReactions(ttlMs: number = ROOM_REACTION_TTL_MS): number {
      if (status !== "active" || reactions.length === 0) return 0;
      const next = getActiveReactions(reactions, now(), ttlMs);
      const removed = reactions.length - next.length;
      if (removed <= 0) return 0;
      reactions = next;
      notify();
      return removed;
    },

    clearError(): void {
      if (error === null) return;
      error = null;
      notify();
    },
  };
}
