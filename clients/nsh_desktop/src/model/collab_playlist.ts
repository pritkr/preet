// Pure Preet desktop collaborative playlist domain model.
// Zero "nsh" imports, zero node imports, zero raw color literals, zero network calls.
// Deterministic upvote sorting, contributor attribution, duplicate track suppression,
// bounded member cap, invite lifecycle, and commutative/idempotent playlist merge.

import type { Track } from "./player_model";

export const COLLAB_PLAYLIST_SCHEMA = "preet.collab_playlist.v1";
export const COLLAB_PLAYLIST_VERSION = 1;

export const MIN_COLLAB_MEMBERS = 1;
export const DEFAULT_MAX_COLLAB_MEMBERS = 16;
export const MAX_COLLAB_MEMBERS = 64;
export const MAX_COLLAB_TRACKS = 500;
export const MAX_COLLAB_INVITES = 64;
export const DEFAULT_INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const MAX_ID_LEN = 128;
const MAX_NAME_LEN = 80;
const MAX_PLAYLIST_NAME_LEN = 100;
const MAX_INVITE_CODE_LEN = 64;
const MAX_TITLE_LEN = 500;
const MAX_ARTIST_LEN = 300;
const MAX_META_LEN = 200;
const MAX_URL_LEN = 2048;

const ID_PATTERN = /^[A-Za-z0-9_.:-]+$/;
const INVITE_CODE_PATTERN = /^[A-Za-z0-9_-]{4,64}$/;

export type CollabMemberRole = "owner" | "editor" | "viewer";
export type CollabInviteStatus = "pending" | "accepted" | "revoked";

export type CollabErrorCode =
  | "invalid_id"
  | "invalid_name"
  | "invalid_track"
  | "invalid_invite_code"
  | "member_cap_reached"
  | "track_cap_reached"
  | "invite_cap_reached"
  | "member_exists"
  | "member_not_found"
  | "cannot_remove_owner"
  | "forbidden"
  | "invite_not_found"
  | "invite_expired"
  | "invite_revoked"
  | "invite_already_accepted"
  | "duplicate_invite"
  | "duplicate_track"
  | "track_not_found";

export interface CollabMember {
  readonly id: string;
  readonly displayName: string;
  readonly role: CollabMemberRole;
  readonly joinedAtMs: number;
}

export interface CollabInvite {
  readonly code: string;
  readonly role: Exclude<CollabMemberRole, "owner">;
  readonly createdBy: string;
  readonly createdAtMs: number;
  readonly expiresAtMs: number;
  readonly status: CollabInviteStatus;
  readonly acceptedBy?: string;
}

export interface CollabTrackEntry {
  readonly track: Track;
  readonly addedBy: string;
  readonly addedByName: string;
  readonly addedAtMs: number;
  readonly upvotes: readonly string[];
}

export interface CollabPlaylist {
  readonly schema: typeof COLLAB_PLAYLIST_SCHEMA;
  readonly version: typeof COLLAB_PLAYLIST_VERSION;
  readonly id: string;
  readonly name: string;
  readonly ownerId: string;
  readonly maxMembers: number;
  readonly maxTracks: number;
  readonly members: readonly CollabMember[];
  readonly invites: readonly CollabInvite[];
  readonly tracks: readonly CollabTrackEntry[];
  readonly updatedAtMs: number;
}

export interface CollabFailure {
  readonly ok: false;
  readonly error: CollabErrorCode;
  readonly message: string;
}

export interface CollabPlaylistSuccess {
  readonly ok: true;
  readonly playlist: CollabPlaylist;
}

export type CollabPlaylistResult = CollabPlaylistSuccess | CollabFailure;

export interface CollabAddTrackSuccess extends CollabPlaylistSuccess {
  readonly entry: CollabTrackEntry;
}

export type CollabAddTrackResult = CollabAddTrackSuccess | CollabFailure;

export interface CollabCreateInviteSuccess extends CollabPlaylistSuccess {
  readonly invite: CollabInvite;
}

export type CollabCreateInviteResult = CollabCreateInviteSuccess | CollabFailure;

export interface CollabVoteSuccess extends CollabPlaylistSuccess {
  readonly voteCount: number;
  readonly hasVoted: boolean;
}

export type CollabVoteResult = CollabVoteSuccess | CollabFailure;

export interface CollabMergeStats {
  readonly addedMembers: number;
  readonly droppedMembersForCap: number;
  readonly addedTracks: number;
  readonly duplicateTracksMerged: number;
  readonly droppedTracksForCap: number;
  readonly addedUpvotes: number;
  readonly mergedInvites: number;
}

export interface CollabMergeResult {
  readonly ok: true;
  readonly playlist: CollabPlaylist;
  readonly stats: CollabMergeStats;
}

export interface ContributorStats {
  readonly memberId: string;
  readonly displayName: string;
  readonly trackCount: number;
  readonly upvoteCount: number;
}

export interface CreateCollabPlaylistInput {
  readonly id: string;
  readonly name: string;
  readonly ownerId: string;
  readonly ownerName: string;
  readonly maxMembers?: number;
  readonly maxTracks?: number;
  readonly createdAtMs?: number;
}

export interface CreateCollabInviteInput {
  readonly code: string;
  readonly invitedBy: string;
  readonly role?: Exclude<CollabMemberRole, "owner">;
  readonly createdAtMs?: number;
  readonly ttlMs?: number;
}

export interface AcceptCollabInviteInput {
  readonly code: string;
  readonly memberId: string;
  readonly displayName: string;
  readonly acceptedAtMs?: number;
}

export interface AddCollabTrackInput {
  readonly track: Track;
  readonly addedBy: string;
  readonly addedAtMs?: number;
}

function fail(error: CollabErrorCode, message: string): CollabFailure {
  return { ok: false, error, message };
}

function compareAscii(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function normalizeTimestamp(value: number | undefined, fallback = 0): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return fallback;
  return Math.min(Number.MAX_SAFE_INTEGER, Math.round(value));
}

function clampCap(value: number | undefined, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(value)));
}

function cleanInline(value: unknown, maxLen: number): string {
  if (typeof value !== "string") return "";
  const cleaned = value
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length <= maxLen) return cleaned;
  return cleaned.slice(0, maxLen).trim();
}

function cleanId(value: unknown, maxLen = MAX_ID_LEN): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > maxLen) return "";
  if (!ID_PATTERN.test(trimmed)) return "";
  return trimmed;
}

function cleanInviteCode(value: unknown): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_INVITE_CODE_LEN) return "";
  if (!INVITE_CODE_PATTERN.test(trimmed)) return "";
  return trimmed;
}

function sanitizeArtworkUrl(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  if (value.length === 0 || value.length > MAX_URL_LEN) return undefined;
  if (/[\u0000-\u001f\u007f]/.test(value) || /\s/.test(value)) return undefined;
  if (value.includes("?") || value.includes("#")) return undefined;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" && url.protocol !== "http:") return undefined;
    if (url.username.length > 0 || url.password.length > 0) return undefined;
    if (url.hostname.length === 0) return undefined;
    if (url.search.length > 0 || url.hash.length > 0) return undefined;
    return url.toString();
  } catch {
    return undefined;
  }
}

function sanitizeTrack(raw: Track | null | undefined): Track | null {
  if (!raw || typeof raw !== "object") return null;
  const videoId = cleanId(raw.videoId);
  if (!videoId) return null;
  const title = cleanInline(raw.title, MAX_TITLE_LEN);
  if (!title) return null;
  const artist = cleanInline(raw.artist, MAX_ARTIST_LEN) || "Unknown Artist";

  const out: Track = { videoId, title, artist };
  const artistId = cleanId(raw.artistId);
  if (artistId) out.artistId = artistId;
  const album = cleanInline(raw.album, MAX_META_LEN);
  if (album) out.album = album;
  const albumId = cleanId(raw.albumId);
  if (albumId) out.albumId = albumId;
  if (typeof raw.durationSec === "number" && Number.isFinite(raw.durationSec) && raw.durationSec >= 0) {
    const scaledMs = raw.durationSec * 1000;
    if (Number.isFinite(scaledMs)) {
      out.durationSec = Math.round(scaledMs) / 1000;
    }
  }
  const artworkUrl = sanitizeArtworkUrl(raw.artworkUrl);
  if (artworkUrl) out.artworkUrl = artworkUrl;
  if (typeof raw.isExplicit === "boolean") out.isExplicit = raw.isExplicit;
  return out;
}

function roleRank(role: CollabMemberRole): number {
  if (role === "owner") return 3;
  if (role === "editor") return 2;
  return 1;
}

function inviteStatusRank(status: CollabInviteStatus): number {
  if (status === "revoked") return 3;
  if (status === "accepted") return 2;
  return 1;
}

function dedupeAndSortStrings(ids: readonly string[]): string[] {
  const unique = new Set<string>();
  for (const id of ids) {
    const cleaned = cleanId(id);
    if (cleaned) unique.add(cleaned);
  }
  return Array.from(unique).sort(compareAscii);
}

export function canMemberInvite(member: CollabMember): boolean {
  return member.role === "owner" || member.role === "editor";
}

export function canMemberAddTrack(member: CollabMember): boolean {
  return member.role === "owner" || member.role === "editor";
}

export function canMemberRemoveTrack(member: CollabMember, entry: CollabTrackEntry): boolean {
  if (member.role === "owner") return true;
  return member.role === "editor" && entry.addedBy === member.id;
}

export function compareCollabMembers(a: CollabMember, b: CollabMember): number {
  const roleDiff = roleRank(b.role) - roleRank(a.role);
  if (roleDiff !== 0) return roleDiff;
  if (a.joinedAtMs !== b.joinedAtMs) return a.joinedAtMs - b.joinedAtMs;
  return compareAscii(a.id, b.id);
}

/**
 * Deterministic upvote sort:
 * 1. Highest upvote count first
 * 2. Earliest addedAtMs first
 * 3. Lexicographical ASCII track.videoId ascending
 */
export function compareCollabTracks(a: CollabTrackEntry, b: CollabTrackEntry): number {
  const voteDiff = b.upvotes.length - a.upvotes.length;
  if (voteDiff !== 0) return voteDiff;
  if (a.addedAtMs !== b.addedAtMs) return a.addedAtMs - b.addedAtMs;
  return compareAscii(a.track.videoId, b.track.videoId);
}

export function sortCollabTracks(tracks: readonly CollabTrackEntry[]): CollabTrackEntry[] {
  return [...tracks].sort(compareCollabTracks);
}

export function createCollabPlaylist(input: CreateCollabPlaylistInput): CollabPlaylistResult {
  if (!input || typeof input !== "object") {
    return fail("invalid_id", "Playlist id must be non-empty alphanumeric/token.");
  }
  const id = cleanId(input.id);
  if (!id) return fail("invalid_id", "Playlist id must be non-empty alphanumeric/token.");
  const name = cleanInline(input.name, MAX_PLAYLIST_NAME_LEN);
  if (!name) return fail("invalid_name", "Playlist name must be non-empty.");
  const ownerId = cleanId(input.ownerId);
  if (!ownerId) return fail("invalid_id", "Owner id must be non-empty alphanumeric/token.");
  const ownerName = cleanInline(input.ownerName, MAX_NAME_LEN);
  if (!ownerName) return fail("invalid_name", "Owner display name must be non-empty.");

  const createdAtMs = normalizeTimestamp(input.createdAtMs, 0);
  const maxMembers = clampCap(
    input.maxMembers,
    MIN_COLLAB_MEMBERS,
    MAX_COLLAB_MEMBERS,
    DEFAULT_MAX_COLLAB_MEMBERS,
  );
  const maxTracks = clampCap(input.maxTracks, 1, MAX_COLLAB_TRACKS, MAX_COLLAB_TRACKS);

  const owner: CollabMember = {
    id: ownerId,
    displayName: ownerName,
    role: "owner",
    joinedAtMs: createdAtMs,
  };

  return {
    ok: true,
    playlist: {
      schema: COLLAB_PLAYLIST_SCHEMA,
      version: COLLAB_PLAYLIST_VERSION,
      id,
      name,
      ownerId,
      maxMembers,
      maxTracks,
      members: [owner],
      invites: [],
      tracks: [],
      updatedAtMs: createdAtMs,
    },
  };
}

function findMember(playlist: CollabPlaylist, memberId: string): CollabMember | undefined {
  return playlist.members.find((m) => m.id === memberId);
}

export function createCollabInvite(
  playlist: CollabPlaylist,
  input: CreateCollabInviteInput,
): CollabCreateInviteResult {
  if (!input || typeof input !== "object") return fail("invalid_id", "Inviter id is invalid.");
  const inviterId = cleanId(input.invitedBy);
  if (!inviterId) return fail("invalid_id", "Inviter id is invalid.");
  const inviter = findMember(playlist, inviterId);
  if (!inviter) return fail("member_not_found", "Inviter is not a member of this playlist.");
  if (!canMemberInvite(inviter)) return fail("forbidden", "Only owners and editors can create invites.");

  if (playlist.members.length >= playlist.maxMembers) {
    return fail("member_cap_reached", "Playlist has reached its member cap.");
  }
  if (playlist.invites.length >= MAX_COLLAB_INVITES) {
    return fail("invite_cap_reached", "Playlist has reached its invite cap.");
  }

  const code = cleanInviteCode(input.code);
  if (!code) return fail("invalid_invite_code", "Invite code must be 4-64 alphanumeric/_/- characters.");
  if (playlist.invites.some((inv) => inv.code === code)) {
    return fail("duplicate_invite", "Invite code already exists.");
  }

  const createdAtMs = normalizeTimestamp(input.createdAtMs, playlist.updatedAtMs);
  const ttlMs =
    typeof input.ttlMs === "number" && Number.isFinite(input.ttlMs) && input.ttlMs > 0
      ? Math.min(Number.MAX_SAFE_INTEGER - createdAtMs, Math.round(input.ttlMs))
      : DEFAULT_INVITE_TTL_MS;

  const invite: CollabInvite = {
    code,
    role: input.role === "viewer" ? "viewer" : "editor",
    createdBy: inviter.id,
    createdAtMs,
    expiresAtMs: createdAtMs + ttlMs,
    status: "pending",
  };

  return {
    ok: true,
    invite,
    playlist: {
      ...playlist,
      invites: [...playlist.invites, invite].sort((a, b) => compareAscii(a.code, b.code)),
      updatedAtMs: Math.max(playlist.updatedAtMs, createdAtMs),
    },
  };
}

export function revokeCollabInvite(
  playlist: CollabPlaylist,
  codeRaw: string,
  actorIdRaw: string,
  revokedAtMs?: number,
): CollabPlaylistResult {
  const actorId = cleanId(actorIdRaw);
  const actor = findMember(playlist, actorId);
  if (!actor) return fail("member_not_found", "Actor is not a member of this playlist.");
  if (!canMemberInvite(actor)) return fail("forbidden", "Only owners and editors can revoke invites.");

  const code = cleanInviteCode(codeRaw);
  const idx = playlist.invites.findIndex((inv) => inv.code === code);
  if (idx < 0) return fail("invite_not_found", "Invite code not found.");

  const existing = playlist.invites[idx]!;
  if (existing.status === "accepted") {
    return fail("invite_already_accepted", "Accepted invites cannot be revoked.");
  }
  const ts = normalizeTimestamp(revokedAtMs, playlist.updatedAtMs);
  const nextInvites = playlist.invites.map((inv, i) =>
    i === idx ? { ...inv, status: "revoked" as const } : inv,
  );

  return {
    ok: true,
    playlist: {
      ...playlist,
      invites: nextInvites,
      updatedAtMs: Math.max(playlist.updatedAtMs, ts),
    },
  };
}

export function acceptCollabInvite(
  playlist: CollabPlaylist,
  input: AcceptCollabInviteInput,
): CollabPlaylistResult {
  if (!input || typeof input !== "object") return fail("invalid_invite_code", "Invite code is invalid.");
  const code = cleanInviteCode(input.code);
  if (!code) return fail("invalid_invite_code", "Invite code is invalid.");
  const memberId = cleanId(input.memberId);
  if (!memberId) return fail("invalid_id", "Member id is invalid.");
  const displayName = cleanInline(input.displayName, MAX_NAME_LEN);
  if (!displayName) return fail("invalid_name", "Display name must be non-empty.");

  const idx = playlist.invites.findIndex((inv) => inv.code === code);
  if (idx < 0) return fail("invite_not_found", "Invite code not found.");
  const invite = playlist.invites[idx]!;

  if (invite.status === "revoked") return fail("invite_revoked", "Invite has been revoked.");
  if (invite.status === "accepted") {
    return fail("invite_already_accepted", "Invite has already been accepted.");
  }

  const nowMs = normalizeTimestamp(input.acceptedAtMs, playlist.updatedAtMs);
  if (nowMs > invite.expiresAtMs) {
    return fail("invite_expired", "Invite has expired.");
  }

  if (findMember(playlist, memberId)) {
    return fail("member_exists", "Member is already part of this playlist.");
  }
  if (playlist.members.length >= playlist.maxMembers) {
    return fail("member_cap_reached", "Playlist has reached its member cap.");
  }

  const member: CollabMember = {
    id: memberId,
    displayName,
    role: invite.role,
    joinedAtMs: nowMs,
  };

  const nextMembers = [...playlist.members, member].sort(compareCollabMembers);
  const nextInvites = playlist.invites.map((inv, i) =>
    i === idx ? { ...inv, status: "accepted" as const, acceptedBy: member.id } : inv,
  );

  return {
    ok: true,
    playlist: {
      ...playlist,
      members: nextMembers,
      invites: nextInvites,
      updatedAtMs: Math.max(playlist.updatedAtMs, nowMs),
    },
  };
}

export function removeCollabMember(
  playlist: CollabPlaylist,
  targetMemberIdRaw: string,
  actorIdRaw: string,
  removedAtMs?: number,
): CollabPlaylistResult {
  const actorId = cleanId(actorIdRaw);
  const targetId = cleanId(targetMemberIdRaw);
  if (!actorId || !targetId) return fail("invalid_id", "Member id is invalid.");

  const actor = findMember(playlist, actorId);
  if (!actor) return fail("member_not_found", "Actor is not a member of this playlist.");
  const target = findMember(playlist, targetId);
  if (!target) return fail("member_not_found", "Target member not found.");
  if (target.role === "owner") return fail("cannot_remove_owner", "Owner cannot be removed.");
  if (actor.id !== target.id && actor.role !== "owner") {
    return fail("forbidden", "Only the owner can remove other members.");
  }

  const ts = normalizeTimestamp(removedAtMs, playlist.updatedAtMs);
  const nextMembers = playlist.members.filter((m) => m.id !== target.id);
  // Keep tracks & addedByName attribution intact; drop removed member's votes to preserve invariant.
  const nextTracks = sortCollabTracks(
    playlist.tracks.map((entry) =>
      entry.upvotes.includes(target.id)
        ? { ...entry, upvotes: entry.upvotes.filter((uid) => uid !== target.id) }
        : entry,
    ),
  );

  return {
    ok: true,
    playlist: {
      ...playlist,
      members: nextMembers,
      tracks: nextTracks,
      updatedAtMs: Math.max(playlist.updatedAtMs, ts),
    },
  };
}

export function addCollabTrack(
  playlist: CollabPlaylist,
  input: AddCollabTrackInput,
): CollabAddTrackResult {
  if (!input || typeof input !== "object") return fail("invalid_id", "Contributor id is invalid.");
  const actorId = cleanId(input.addedBy);
  if (!actorId) return fail("invalid_id", "Contributor id is invalid.");
  const member = findMember(playlist, actorId);
  if (!member) return fail("member_not_found", "Contributor is not a member of this playlist.");
  if (!canMemberAddTrack(member)) {
    return fail("forbidden", "Viewers cannot add tracks.");
  }

  const track = sanitizeTrack(input.track);
  if (!track) return fail("invalid_track", "Track must have a valid videoId and title.");

  if (playlist.tracks.some((entry) => entry.track.videoId === track.videoId)) {
    return fail("duplicate_track", `Track "${track.videoId}" is already in the playlist.`);
  }
  if (playlist.tracks.length >= playlist.maxTracks) {
    return fail("track_cap_reached", "Playlist has reached its track cap.");
  }

  const addedAtMs = normalizeTimestamp(input.addedAtMs, playlist.updatedAtMs);
  const entry: CollabTrackEntry = {
    track,
    addedBy: member.id,
    addedByName: member.displayName,
    addedAtMs,
    upvotes: [],
  };

  return {
    ok: true,
    entry,
    playlist: {
      ...playlist,
      tracks: sortCollabTracks([...playlist.tracks, entry]),
      updatedAtMs: Math.max(playlist.updatedAtMs, addedAtMs),
    },
  };
}

export function removeCollabTrack(
  playlist: CollabPlaylist,
  videoIdRaw: string,
  actorIdRaw: string,
  removedAtMs?: number,
): CollabPlaylistResult {
  const actorId = cleanId(actorIdRaw);
  const videoId = cleanId(videoIdRaw);
  if (!actorId || !videoId) return fail("invalid_id", "Actor or track id is invalid.");

  const actor = findMember(playlist, actorId);
  if (!actor) return fail("member_not_found", "Actor is not a member of this playlist.");
  const entry = playlist.tracks.find((item) => item.track.videoId === videoId);
  if (!entry) return fail("track_not_found", "Track not found in playlist.");
  if (!canMemberRemoveTrack(actor, entry)) {
    return fail("forbidden", "Only the owner or the track contributor can remove this track.");
  }

  const ts = normalizeTimestamp(removedAtMs, playlist.updatedAtMs);
  return {
    ok: true,
    playlist: {
      ...playlist,
      tracks: playlist.tracks.filter((item) => item.track.videoId !== videoId),
      updatedAtMs: Math.max(playlist.updatedAtMs, ts),
    },
  };
}

export function upvoteCollabTrack(
  playlist: CollabPlaylist,
  videoIdRaw: string,
  memberIdRaw: string,
  votedAtMs?: number,
): CollabVoteResult {
  const memberId = cleanId(memberIdRaw);
  const videoId = cleanId(videoIdRaw);
  if (!memberId || !videoId) return fail("invalid_id", "Member or track id is invalid.");
  if (!findMember(playlist, memberId)) {
    return fail("member_not_found", "Only playlist members can vote.");
  }

  const idx = playlist.tracks.findIndex((item) => item.track.videoId === videoId);
  if (idx < 0) return fail("track_not_found", "Track not found in playlist.");

  const entry = playlist.tracks[idx]!;
  const alreadyVoted = entry.upvotes.includes(memberId);
  const nextUpvotes = alreadyVoted
    ? entry.upvotes
    : dedupeAndSortStrings([...entry.upvotes, memberId]);
  const ts = normalizeTimestamp(votedAtMs, playlist.updatedAtMs);

  const nextTracks = sortCollabTracks(
    playlist.tracks.map((item, i) => (i === idx ? { ...item, upvotes: nextUpvotes } : item)),
  );

  return {
    ok: true,
    voteCount: nextUpvotes.length,
    hasVoted: true,
    playlist: {
      ...playlist,
      tracks: nextTracks,
      updatedAtMs: Math.max(playlist.updatedAtMs, ts),
    },
  };
}

export function removeUpvoteCollabTrack(
  playlist: CollabPlaylist,
  videoIdRaw: string,
  memberIdRaw: string,
  votedAtMs?: number,
): CollabVoteResult {
  const memberId = cleanId(memberIdRaw);
  const videoId = cleanId(videoIdRaw);
  if (!memberId || !videoId) return fail("invalid_id", "Member or track id is invalid.");
  if (!findMember(playlist, memberId)) {
    return fail("member_not_found", "Only playlist members can vote.");
  }

  const idx = playlist.tracks.findIndex((item) => item.track.videoId === videoId);
  if (idx < 0) return fail("track_not_found", "Track not found in playlist.");

  const entry = playlist.tracks[idx]!;
  const nextUpvotes = entry.upvotes.filter((uid) => uid !== memberId);
  const ts = normalizeTimestamp(votedAtMs, playlist.updatedAtMs);

  const nextTracks = sortCollabTracks(
    playlist.tracks.map((item, i) => (i === idx ? { ...item, upvotes: nextUpvotes } : item)),
  );

  return {
    ok: true,
    voteCount: nextUpvotes.length,
    hasVoted: false,
    playlist: {
      ...playlist,
      tracks: nextTracks,
      updatedAtMs: Math.max(playlist.updatedAtMs, ts),
    },
  };
}

export function toggleUpvoteCollabTrack(
  playlist: CollabPlaylist,
  videoIdRaw: string,
  memberIdRaw: string,
  votedAtMs?: number,
): CollabVoteResult {
  const memberId = cleanId(memberIdRaw);
  const videoId = cleanId(videoIdRaw);
  if (!memberId || !videoId) return fail("invalid_id", "Member or track id is invalid.");
  const entry = playlist.tracks.find((item) => item.track.videoId === videoId);
  if (!entry) {
    if (!findMember(playlist, memberId)) {
      return fail("member_not_found", "Only playlist members can vote.");
    }
    return fail("track_not_found", "Track not found in playlist.");
  }
  return entry.upvotes.includes(memberId)
    ? removeUpvoteCollabTrack(playlist, videoId, memberId, votedAtMs)
    : upvoteCollabTrack(playlist, videoId, memberId, votedAtMs);
}

function mergeMember(a: CollabMember, b: CollabMember): CollabMember {
  const higherRole = roleRank(b.role) > roleRank(a.role) ? b.role : a.role;
  const earliestJoinedAtMs = Math.min(a.joinedAtMs, b.joinedAtMs);
  const displayName =
    a.displayName === b.displayName
      ? a.displayName
      : compareAscii(a.displayName, b.displayName) <= 0
        ? a.displayName
        : b.displayName;
  return {
    id: a.id,
    displayName,
    role: higherRole,
    joinedAtMs: earliestJoinedAtMs,
  };
}

function mergeInvite(a: CollabInvite, b: CollabInvite): CollabInvite {
  const aRank = inviteStatusRank(a.status);
  const bRank = inviteStatusRank(b.status);
  const winningStatus = bRank > aRank ? b.status : a.status;
  const acceptedByCandidates = [a.acceptedBy, b.acceptedBy].filter(
    (id): id is string => typeof id === "string" && id.length > 0,
  );
  acceptedByCandidates.sort(compareAscii);
  const merged: CollabInvite = {
    code: a.code,
    role: a.role === "editor" || b.role === "editor" ? "editor" : "viewer",
    createdBy: compareAscii(a.createdBy, b.createdBy) <= 0 ? a.createdBy : b.createdBy,
    createdAtMs: Math.min(a.createdAtMs, b.createdAtMs),
    expiresAtMs: Math.min(a.expiresAtMs, b.expiresAtMs),
    status: winningStatus,
  };
  if (winningStatus === "accepted" && acceptedByCandidates.length > 0) {
    return { ...merged, acceptedBy: acceptedByCandidates[0] };
  }
  return merged;
}

function pickEarlierContributor(a: CollabTrackEntry, b: CollabTrackEntry): CollabTrackEntry {
  if (a.addedAtMs !== b.addedAtMs) {
    return a.addedAtMs < b.addedAtMs ? a : b;
  }
  if (a.addedBy !== b.addedBy) {
    return compareAscii(a.addedBy, b.addedBy) <= 0 ? a : b;
  }
  if (a.addedByName !== b.addedByName) {
    return compareAscii(a.addedByName, b.addedByName) <= 0 ? a : b;
  }
  const aTitle = typeof a.track?.title === "string" ? a.track.title : "";
  const bTitle = typeof b.track?.title === "string" ? b.track.title : "";
  if (aTitle !== bTitle) return aTitle < bTitle ? a : b;
  const aArtist = typeof a.track?.artist === "string" ? a.track.artist : "";
  const bArtist = typeof b.track?.artist === "string" ? b.track.artist : "";
  if (aArtist !== bArtist) return aArtist < bArtist ? a : b;
  return a;
}

/**
 * Commutative, idempotent merge of two collaborative playlist snapshots.
 * - Members are unioned, deterministically sorted (owner -> earliest join -> id), and bounded to maxMembers.
 * - Tracks are deduplicated by videoId, preserving earliest contributor attribution, unioning valid member upvotes,
 *   and sorted by deterministic upvote order up to maxTracks.
 * - Invites are unioned by code with terminal status precedence (revoked > accepted > pending).
 */
export function mergeCollabPlaylists(
  local: CollabPlaylist,
  remote: CollabPlaylist,
): CollabMergeResult {
  const maxMembers = Math.min(local.maxMembers, remote.maxMembers);
  const maxTracks = Math.min(local.maxTracks, remote.maxTracks);

  // 1. Merge members deterministically and enforce bounded cap.
  const memberMap = new Map<string, CollabMember>();
  for (const m of local.members) {
    memberMap.set(m.id, m);
  }
  let addedMembers = 0;
  for (const m of remote.members) {
    const existing = memberMap.get(m.id);
    if (!existing) {
      addedMembers += 1;
      memberMap.set(m.id, m);
    } else {
      memberMap.set(m.id, mergeMember(existing, m));
    }
  }

  const allMergedMembers = Array.from(memberMap.values()).sort(compareCollabMembers);
  const droppedMembersForCap = Math.max(0, allMergedMembers.length - maxMembers);
  const members = allMergedMembers.slice(0, maxMembers);
  const activeMemberIds = new Set(members.map((m) => m.id));

  // 2. Merge invites deterministically.
  const inviteMap = new Map<string, CollabInvite>();
  for (const inv of local.invites) {
    inviteMap.set(inv.code, inv);
  }
  let mergedInvites = 0;
  for (const inv of remote.invites) {
    const existing = inviteMap.get(inv.code);
    if (!existing) {
      inviteMap.set(inv.code, inv);
      mergedInvites += 1;
    } else {
      inviteMap.set(inv.code, mergeInvite(existing, inv));
    }
  }
  const invites = Array.from(inviteMap.values())
    .sort((a, b) => compareAscii(a.code, b.code))
    .slice(0, MAX_COLLAB_INVITES);

  // 3. Merge tracks with duplicate suppression & upvote union.
  const localTrackIds = new Set(local.tracks.map((t) => t.track.videoId));
  const trackMap = new Map<string, CollabTrackEntry>();
  let duplicateTracksMerged = 0;
  let addedTracks = 0;
  let addedUpvotes = 0;

  const ingestTrack = (entry: CollabTrackEntry, isRemote: boolean) => {
    const sanitized = sanitizeTrack(entry.track);
    if (!sanitized) return;
    const vid = sanitized.videoId;
    const existing = trackMap.get(vid);
    const filteredVotes = entry.upvotes.filter((uid) => activeMemberIds.has(uid));

    if (!existing) {
      if (isRemote && !localTrackIds.has(vid)) {
        addedTracks += 1;
      }
      trackMap.set(vid, {
        track: sanitized,
        addedBy: entry.addedBy,
        addedByName: entry.addedByName,
        addedAtMs: normalizeTimestamp(entry.addedAtMs, 0),
        upvotes: dedupeAndSortStrings(filteredVotes),
      });
      return;
    }

    duplicateTracksMerged += 1;
    const winner = pickEarlierContributor(existing, entry);
    const beforeCount = existing.upvotes.length;
    const unionVotes = dedupeAndSortStrings([...existing.upvotes, ...filteredVotes]);
    if (isRemote && unionVotes.length > beforeCount) {
      addedUpvotes += unionVotes.length - beforeCount;
    }
    trackMap.set(vid, {
      track: winner.track,
      addedBy: winner.addedBy,
      addedByName: winner.addedByName,
      addedAtMs: normalizeTimestamp(winner.addedAtMs, 0),
      upvotes: unionVotes,
    });
  };

  for (const entry of local.tracks) ingestTrack(entry, false);
  for (const entry of remote.tracks) ingestTrack(entry, true);

  const sortedTracks = sortCollabTracks(Array.from(trackMap.values()));
  const droppedTracksForCap = Math.max(0, sortedTracks.length - maxTracks);
  const tracks = sortedTracks.slice(0, maxTracks);

  const owner =
    members.find((m) => m.role === "owner") ??
    members[0];

  const name =
    local.updatedAtMs !== remote.updatedAtMs
      ? local.updatedAtMs > remote.updatedAtMs
        ? local.name
        : remote.name
      : compareAscii(local.name, remote.name) <= 0
        ? local.name
        : remote.name;

  const playlist: CollabPlaylist = {
    schema: COLLAB_PLAYLIST_SCHEMA,
    version: COLLAB_PLAYLIST_VERSION,
    id: compareAscii(local.id, remote.id) <= 0 ? local.id : remote.id,
    name,
    ownerId: owner ? owner.id : local.ownerId,
    maxMembers,
    maxTracks,
    members,
    invites,
    tracks,
    updatedAtMs: Math.max(local.updatedAtMs, remote.updatedAtMs),
  };

  return {
    ok: true,
    playlist,
    stats: {
      addedMembers,
      droppedMembersForCap,
      addedTracks,
      duplicateTracksMerged,
      droppedTracksForCap,
      addedUpvotes,
      mergedInvites,
    },
  };
}

/**
 * Compute per-contributor attribution summary across the playlist,
 * sorted deterministically by trackCount desc, upvoteCount desc, memberId asc.
 */
export function getContributorStats(playlist: CollabPlaylist): ContributorStats[] {
  const byMember = new Map<string, { displayName: string; trackCount: number; upvoteCount: number }>();

  for (const member of playlist.members) {
    byMember.set(member.id, { displayName: member.displayName, trackCount: 0, upvoteCount: 0 });
  }

  for (const entry of playlist.tracks) {
    const existing = byMember.get(entry.addedBy);
    if (existing) {
      existing.trackCount += 1;
      existing.upvoteCount += entry.upvotes.length;
    } else {
      // Preserve attribution even if the contributor later left the playlist.
      byMember.set(entry.addedBy, {
        displayName: entry.addedByName,
        trackCount: 1,
        upvoteCount: entry.upvotes.length,
      });
    }
  }

  return Array.from(byMember.entries())
    .map(([memberId, stats]) => ({
      memberId,
      displayName: stats.displayName,
      trackCount: stats.trackCount,
      upvoteCount: stats.upvoteCount,
    }))
    .sort((a, b) => {
      if (b.trackCount !== a.trackCount) return b.trackCount - a.trackCount;
      if (b.upvoteCount !== a.upvoteCount) return b.upvoteCount - a.upvoteCount;
      return compareAscii(a.memberId, b.memberId);
    });
}
