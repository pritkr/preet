import { describe, expect, it } from "bun:test";
import {
  COLLAB_PLAYLIST_SCHEMA,
  COLLAB_PLAYLIST_VERSION,
  MAX_COLLAB_MEMBERS,
  acceptCollabInvite,
  addCollabTrack,
  createCollabInvite,
  createCollabPlaylist,
  getContributorStats,
  mergeCollabPlaylists,
  removeCollabMember,
  removeCollabTrack,
  removeUpvoteCollabTrack,
  revokeCollabInvite,
  toggleUpvoteCollabTrack,
  upvoteCollabTrack,
  type CollabPlaylist,
} from "./collab_playlist";
import type { Track } from "./player_model";

function makeTrack(videoId: string, overrides?: Partial<Track>): Track {
  return {
    videoId,
    title: `Song ${videoId}`,
    artist: `Artist ${videoId}`,
    durationSec: 180,
    ...overrides,
  };
}

function mustCreate(overrides?: { maxMembers?: number; maxTracks?: number; createdAtMs?: number }): CollabPlaylist {
  const res = createCollabPlaylist({
    id: "pl_roadtrip",
    name: "Roadtrip Mix",
    ownerId: "u_owner",
    ownerName: "Aarav",
    maxMembers: overrides?.maxMembers ?? 4,
    maxTracks: overrides?.maxTracks,
    createdAtMs: overrides?.createdAtMs ?? 1000,
  });
  if (!res.ok) throw new Error(res.message);
  return res.playlist;
}

function addMemberViaInvite(
  playlist: CollabPlaylist,
  code: string,
  memberId: string,
  displayName: string,
  role: "editor" | "viewer" = "editor",
  nowMs = 2000,
): CollabPlaylist {
  const inv = createCollabInvite(playlist, {
    code,
    invitedBy: playlist.ownerId,
    role,
    createdAtMs: nowMs,
  });
  if (!inv.ok) throw new Error(inv.message);
  const acc = acceptCollabInvite(inv.playlist, {
    code,
    memberId,
    displayName,
    acceptedAtMs: nowMs + 10,
  });
  if (!acc.ok) throw new Error(acc.message);
  return acc.playlist;
}

describe("collab_playlist model", () => {
  describe("creation and validation", () => {
    it("creates a playlist with bounded caps and owner member", () => {
      const pl = mustCreate({ maxMembers: 999 });
      expect(pl.schema).toBe(COLLAB_PLAYLIST_SCHEMA);
      expect(pl.version).toBe(COLLAB_PLAYLIST_VERSION);
      expect(pl.maxMembers).toBe(MAX_COLLAB_MEMBERS);
      expect(pl.members).toEqual([
        { id: "u_owner", displayName: "Aarav", role: "owner", joinedAtMs: 1000 },
      ]);
      expect(pl.tracks).toEqual([]);
      expect(pl.invites).toEqual([]);
    });

    it("rejects invalid playlist ids or empty names", () => {
      const badId = createCollabPlaylist({
        id: "bad id with spaces",
        name: "Valid",
        ownerId: "u_1",
        ownerName: "Owner",
      });
      expect(badId.ok).toBe(false);
      if (!badId.ok) expect(badId.error).toBe("invalid_id");

      const badName = createCollabPlaylist({
        id: "pl_1",
        name: "   \n\t  ",
        ownerId: "u_1",
        ownerName: "Owner",
      });
      expect(badName.ok).toBe(false);
      if (!badName.ok) expect(badName.error).toBe("invalid_name");
    });
  });

  describe("invites and bounded member cap", () => {
    it("handles invite creation, acceptance, revocation, and expiry", () => {
      let pl = mustCreate({ maxMembers: 4 });

      const inv = createCollabInvite(pl, {
        code: "JOIN-1001",
        invitedBy: "u_owner",
        role: "editor",
        createdAtMs: 2000,
        ttlMs: 500,
      });
      expect(inv.ok).toBe(true);
      if (!inv.ok) return;
      pl = inv.playlist;

      // Duplicate invite code rejected
      const dup = createCollabInvite(pl, {
        code: "JOIN-1001",
        invitedBy: "u_owner",
        createdAtMs: 2001,
      });
      expect(dup.ok).toBe(false);
      if (!dup.ok) expect(dup.error).toBe("duplicate_invite");

      // Expired invite rejected
      const expired = acceptCollabInvite(pl, {
        code: "JOIN-1001",
        memberId: "u_late",
        displayName: "Late",
        acceptedAtMs: 2600,
      });
      expect(expired.ok).toBe(false);
      if (!expired.ok) expect(expired.error).toBe("invite_expired");

      // Valid accept succeeds
      const accepted = acceptCollabInvite(pl, {
        code: "JOIN-1001",
        memberId: "u_maya",
        displayName: "Maya",
        acceptedAtMs: 2200,
      });
      expect(accepted.ok).toBe(true);
      if (!accepted.ok) return;
      pl = accepted.playlist;
      expect(pl.members.length).toBe(2);

      // Re-accepting fails
      const reaccept = acceptCollabInvite(pl, {
        code: "JOIN-1001",
        memberId: "u_other",
        displayName: "Other",
        acceptedAtMs: 2250,
      });
      expect(reaccept.ok).toBe(false);
      if (!reaccept.ok) expect(reaccept.error).toBe("invite_already_accepted");

      // Revoking a pending invite prevents acceptance
      const inv2 = createCollabInvite(pl, {
        code: "JOIN-2002",
        invitedBy: "u_maya",
        role: "viewer",
        createdAtMs: 2300,
      });
      expect(inv2.ok).toBe(true);
      if (!inv2.ok) return;
      const revoked = revokeCollabInvite(inv2.playlist, "JOIN-2002", "u_owner", 2310);
      expect(revoked.ok).toBe(true);
      if (!revoked.ok) return;
      const tryRevoked = acceptCollabInvite(revoked.playlist, {
        code: "JOIN-2002",
        memberId: "u_blocked",
        displayName: "Blocked",
        acceptedAtMs: 2320,
      });
      expect(tryRevoked.ok).toBe(false);
      if (!tryRevoked.ok) expect(tryRevoked.error).toBe("invite_revoked");
    });

    it("enforces bounded member cap on invite creation and acceptance", () => {
      let pl = mustCreate({ maxMembers: 2 });
      const pending = createCollabInvite(pl, {
        code: "EXTRA-01",
        invitedBy: "u_owner",
        createdAtMs: 1100,
      });
      expect(pending.ok).toBe(true);
      if (!pending.ok) return;
      pl = pending.playlist;

      pl = addMemberViaInvite(pl, "SLOT-02", "u_priya", "Priya", "editor", 1200);
      expect(pl.members.length).toBe(2);

      // Creating another invite fails at cap
      const blockedInvite = createCollabInvite(pl, {
        code: "SLOT-03",
        invitedBy: "u_owner",
        createdAtMs: 1300,
      });
      expect(blockedInvite.ok).toBe(false);
      if (!blockedInvite.ok) expect(blockedInvite.error).toBe("member_cap_reached");

      // Accepting a previously created pending invite also fails at cap
      const blockedAccept = acceptCollabInvite(pl, {
        code: "EXTRA-01",
        memberId: "u_third",
        displayName: "Third",
        acceptedAtMs: 1300,
      });
      expect(blockedAccept.ok).toBe(false);
      if (!blockedAccept.ok) expect(blockedAccept.error).toBe("member_cap_reached");
    });

    it("blocks viewers from creating invites or adding tracks", () => {
      let pl = mustCreate({ maxMembers: 4 });
      pl = addMemberViaInvite(pl, "VIEW-01", "u_viewer", "Viewer", "viewer", 1200);

      const inv = createCollabInvite(pl, {
        code: "NOPE-01",
        invitedBy: "u_viewer",
        createdAtMs: 1300,
      });
      expect(inv.ok).toBe(false);
      if (!inv.ok) expect(inv.error).toBe("forbidden");

      const add = addCollabTrack(pl, {
        track: makeTrack("vid_1"),
        addedBy: "u_viewer",
        addedAtMs: 1300,
      });
      expect(add.ok).toBe(false);
      if (!add.ok) expect(add.error).toBe("forbidden");
    });
  });

  describe("tracks, attribution, duplicate suppression, and upvote sorting", () => {
    it("suppresses duplicate tracks by videoId and preserves contributor attribution", () => {
      let pl = mustCreate({ maxMembers: 4 });
      pl = addMemberViaInvite(pl, "INV-ED1", "u_maya", "Maya", "editor", 1200);

      const first = addCollabTrack(pl, {
        track: makeTrack("vid_alpha", {
          artworkUrl: "https://lh3.googleusercontent.com/cover.jpg?token=secret",
        }),
        addedBy: "u_maya",
        addedAtMs: 2000,
      });
      expect(first.ok).toBe(true);
      if (!first.ok) return;
      pl = first.playlist;

      // Signed/query artwork URL must be stripped for secret safety
      expect(first.entry.track.artworkUrl).toBeUndefined();
      expect(first.entry.addedBy).toBe("u_maya");
      expect(first.entry.addedByName).toBe("Maya");

      const dup = addCollabTrack(pl, {
        track: makeTrack("vid_alpha"),
        addedBy: "u_owner",
        addedAtMs: 2100,
      });
      expect(dup.ok).toBe(false);
      if (!dup.ok) expect(dup.error).toBe("duplicate_track");
      expect(pl.tracks.length).toBe(1);
    });

    it("sorts deterministically by upvotes desc, addedAtMs asc, videoId asc", () => {
      let pl = mustCreate({ maxMembers: 4 });
      pl = addMemberViaInvite(pl, "INV-A", "u_a", "Ana", "editor", 1100);
      pl = addMemberViaInvite(pl, "INV-B", "u_b", "Ben", "editor", 1200);

      const add = (videoId: string, by: string, ts: number) => {
        const res = addCollabTrack(pl, { track: makeTrack(videoId), addedBy: by, addedAtMs: ts });
        if (!res.ok) throw new Error(res.message);
        pl = res.playlist;
      };

      add("vid_z", "u_owner", 2000);
      add("vid_a", "u_a", 2000);
      add("vid_early", "u_b", 1500);
      add("vid_top", "u_b", 3000);

      // Initially 0 votes: vid_early (1500), vid_a (2000, 'a'), vid_z (2000, 'z'), vid_top (3000)
      expect(pl.tracks.map((t) => t.track.videoId)).toEqual([
        "vid_early",
        "vid_a",
        "vid_z",
        "vid_top",
      ]);

      // Upvote vid_top twice; duplicate vote from same user is idempotent
      const v1 = upvoteCollabTrack(pl, "vid_top", "u_owner", 3100);
      if (!v1.ok) throw new Error(v1.message);
      pl = v1.playlist;
      const v1Dup = upvoteCollabTrack(pl, "vid_top", "u_owner", 3105);
      if (!v1Dup.ok) throw new Error(v1Dup.message);
      expect(v1Dup.voteCount).toBe(1);
      pl = v1Dup.playlist;

      const v2 = upvoteCollabTrack(pl, "vid_top", "u_a", 3110);
      if (!v2.ok) throw new Error(v2.message);
      pl = v2.playlist;

      // Single upvote on vid_z
      const v3 = toggleUpvoteCollabTrack(pl, "vid_z", "u_b", 3120);
      if (!v3.ok) throw new Error(v3.message);
      expect(v3.hasVoted).toBe(true);
      pl = v3.playlist;

      expect(pl.tracks.map((t) => t.track.videoId)).toEqual([
        "vid_top",
        "vid_z",
        "vid_early",
        "vid_a",
      ]);

      // Removing upvote restores deterministic order
      const unvote = removeUpvoteCollabTrack(pl, "vid_z", "u_b", 3130);
      if (!unvote.ok) throw new Error(unvote.message);
      expect(unvote.voteCount).toBe(0);
      expect(unvote.hasVoted).toBe(false);
      pl = unvote.playlist;

      expect(pl.tracks.map((t) => t.track.videoId)).toEqual([
        "vid_top",
        "vid_early",
        "vid_a",
        "vid_z",
      ]);

      const stats = getContributorStats(pl);
      expect(stats[0]).toEqual({
        memberId: "u_b",
        displayName: "Ben",
        trackCount: 2,
        upvoteCount: 2,
      });
    });

    it("keeps contributor attribution when a member leaves and removes their votes", () => {
      let pl = mustCreate({ maxMembers: 4 });
      pl = addMemberViaInvite(pl, "INV-LV", "u_dev", "Dev", "editor", 1100);

      const added = addCollabTrack(pl, {
        track: makeTrack("vid_dev"),
        addedBy: "u_dev",
        addedAtMs: 1500,
      });
      if (!added.ok) throw new Error(added.message);
      pl = added.playlist;

      const voted = upvoteCollabTrack(pl, "vid_dev", "u_dev", 1600);
      if (!voted.ok) throw new Error(voted.message);
      pl = voted.playlist;

      const removedOwner = removeCollabMember(pl, "u_owner", "u_owner", 1700);
      expect(removedOwner.ok).toBe(false);
      if (!removedOwner.ok) expect(removedOwner.error).toBe("cannot_remove_owner");

      const left = removeCollabMember(pl, "u_dev", "u_dev", 1700);
      expect(left.ok).toBe(true);
      if (!left.ok) return;
      pl = left.playlist;

      expect(pl.members.length).toBe(1);
      expect(pl.tracks[0]?.addedBy).toBe("u_dev");
      expect(pl.tracks[0]?.addedByName).toBe("Dev");
      expect(pl.tracks[0]?.upvotes).toEqual([]);

      const stats = getContributorStats(pl);
      expect(stats).toContainEqual({
        memberId: "u_dev",
        displayName: "Dev",
        trackCount: 1,
        upvoteCount: 0,
      });

      // Only owner can remove someone else's track
      const del = removeCollabTrack(pl, "vid_dev", "u_owner", 1800);
      expect(del.ok).toBe(true);
      if (!del.ok) return;
      expect(del.playlist.tracks).toEqual([]);
    });
  });

  describe("deterministic commutative merge", () => {
    it("merges divergent copies commutatively, idempotently, and suppresses duplicates", () => {
      let base = mustCreate({ maxMembers: 4 });
      base = addMemberViaInvite(base, "INV-M1", "u_maya", "Maya", "editor", 1100);
      base = addMemberViaInvite(base, "INV-M2", "u_ravi", "Ravi", "editor", 1200);

      // Local adds shared track early + local-only track + owner vote
      let local = base;
      const l1 = addCollabTrack(local, { track: makeTrack("vid_shared"), addedBy: "u_maya", addedAtMs: 2000 });
      if (!l1.ok) throw new Error(l1.message);
      local = l1.playlist;
      const l2 = addCollabTrack(local, { track: makeTrack("vid_local"), addedBy: "u_owner", addedAtMs: 2100 });
      if (!l2.ok) throw new Error(l2.message);
      local = l2.playlist;
      const lv = upvoteCollabTrack(local, "vid_shared", "u_owner", 2200);
      if (!lv.ok) throw new Error(lv.message);
      local = lv.playlist;

      // Remote adds same shared track later (different contributor) + remote-only track + Ravi vote
      let remote = base;
      const r1 = addCollabTrack(remote, { track: makeTrack("vid_shared"), addedBy: "u_ravi", addedAtMs: 2050 });
      if (!r1.ok) throw new Error(r1.message);
      remote = r1.playlist;
      const r2 = addCollabTrack(remote, { track: makeTrack("vid_remote"), addedBy: "u_ravi", addedAtMs: 2150 });
      if (!r2.ok) throw new Error(r2.message);
      remote = r2.playlist;
      const rv = upvoteCollabTrack(remote, "vid_shared", "u_ravi", 2250);
      if (!rv.ok) throw new Error(rv.message);
      remote = rv.playlist;

      const ab = mergeCollabPlaylists(local, remote);
      const ba = mergeCollabPlaylists(remote, local);

      expect(ab.playlist).toEqual(ba.playlist);
      expect(ab.stats.duplicateTracksMerged).toBe(1);
      expect(ab.stats.addedTracks).toBe(1);
      expect(ab.stats.addedUpvotes).toBe(1);

      const shared = ab.playlist.tracks.find((t) => t.track.videoId === "vid_shared");
      expect(shared?.addedBy).toBe("u_maya");
      expect(shared?.upvotes).toEqual(["u_owner", "u_ravi"]);
      expect(ab.playlist.tracks.map((t) => t.track.videoId)).toEqual([
        "vid_shared",
        "vid_local",
        "vid_remote",
      ]);

      // Idempotency
      const idem = mergeCollabPlaylists(ab.playlist, ab.playlist);
      expect(idem.playlist).toEqual(ab.playlist);
      expect(idem.stats.addedTracks).toBe(0);
      expect(idem.stats.addedUpvotes).toBe(0);
    });

    it("enforces member cap deterministically when merging extra members", () => {
      let a = mustCreate({ maxMembers: 2 });
      a = addMemberViaInvite(a, "INV-A1", "u_first", "First", "editor", 1100);

      let b = mustCreate({ maxMembers: 2 });
      b = addMemberViaInvite(b, "INV-B1", "u_second", "Second", "editor", 1300);

      const merged = mergeCollabPlaylists(a, b);
      expect(merged.playlist.members.length).toBe(2);
      expect(merged.stats.droppedMembersForCap).toBe(1);
      // Owner + earliest joiner kept
      expect(merged.playlist.members.map((m) => m.id)).toEqual(["u_owner", "u_first"]);
    });
  });
});

describe("collab_playlist adversarial D2 regressions", () => {
  it("drops non-finite scaled duration instead of emitting Infinity", () => {
    const playlist = mustCreate();
    const res = addCollabTrack(playlist, {
      track: makeTrack("v_big", { durationSec: Number.MAX_VALUE }),
      addedBy: "u_owner",
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.playlist.tracks[0].track.durationSec).toBeUndefined();
    expect(Number.isFinite(res.playlist.tracks[0].track.durationSec ?? 0)).toBe(true);
  });

  it("merges tied contributors commutatively and rejects null inputs", () => {
    const base = mustCreate();
    const a: CollabPlaylist = {
      ...base,
      tracks: [
        {
          track: makeTrack("v1", { title: "Same" }),
          addedBy: "u_owner",
          addedByName: "Zed",
          addedAtMs: 5,
          upvotes: [],
        },
      ],
    };
    const b: CollabPlaylist = {
      ...base,
      tracks: [
        {
          track: makeTrack("v1", { title: "Same" }),
          addedBy: "u_owner",
          addedByName: "Amy",
          addedAtMs: 5,
          upvotes: [],
        },
      ],
    };
    const ab = mergeCollabPlaylists(a, b).playlist.tracks[0];
    const ba = mergeCollabPlaylists(b, a).playlist.tracks[0];
    expect(ab.addedByName).toBe(ba.addedByName);
    expect(ab.addedByName).toBe("Amy");

    expect(createCollabPlaylist(null as never).ok).toBe(false);
    expect(createCollabInvite(base, null as never).ok).toBe(false);
    expect(acceptCollabInvite(base, null as never).ok).toBe(false);
    expect(addCollabTrack(base, null as never).ok).toBe(false);
  });

  it("handles empty lists, huge titles, and duplicate ids without crashes", () => {
    const playlist = mustCreate();
    const many = Array.from({ length: 2000 }, (_, i) => ({
      track: makeTrack("dup", { title: "T" + i }),
      addedBy: "u_owner",
      addedByName: "Owner",
      addedAtMs: i,
      upvotes: [],
    }));
    const merged = mergeCollabPlaylists({ ...playlist, maxTracks: 500 }, { ...playlist, maxTracks: 500, tracks: many });
    expect(merged.playlist.tracks.length).toBeLessThanOrEqual(500);
    expect(new Set(merged.playlist.tracks.map((t) => t.track.videoId)).size).toBe(1);
    const longTitle = addCollabTrack(playlist, {
      track: makeTrack("long", { title: "x".repeat(5000) }),
      addedBy: "u_owner",
    });
    expect(longTitle.ok).toBe(true);
    if (longTitle.ok) expect(longTitle.playlist.tracks[0].track.title.length).toBeLessThanOrEqual(500);
    expect(getContributorStats(playlist)).toHaveLength(1);
  });
});
