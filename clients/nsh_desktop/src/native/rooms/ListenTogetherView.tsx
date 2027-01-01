// Preet desktop v1 — Listen Together view matching Aeri reference (04_listen_together.png).
// Semantic tokens only; zero raw hex colors, zero glass/blur, zero invented icon names.

import { Image, Scroll, Text, View, effect, signal } from "nsh";
import { Input } from "nsh/base";
import { parseColorToRgba } from "../../kawarp_shader";
import type { Track } from "../../model/player_model";
import type { ResolvedTheme } from "../../themes";
import type { LayoutMode } from "../v1_props";
import { PreetIcon } from "../icons/PreetIcons";
import { formatTimeMs } from "../materials/glass_policy";
import { createBrowseStyles } from "../browse/BrowsePrimitives";
import { browseBottomClearance } from "../browse/browse_helpers";
import {
  ROOM_REACTION_EMOJIS,
  formatRoomCodeDisplay,
  isValidRoomCode,
  normalizeRoomCode,
} from "./rooms_model";
import type { RoomReactionEmoji, RoomSnapshot } from "./rooms_model";

export interface ListenTogetherViewProps {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;
  readonly mode: LayoutMode;
  readonly room: RoomSnapshot;
  readonly currentTrack?: Track | null;
  readonly onDisplayNameChange: (name: string) => void;
  readonly onStartRoom: (hostName: string) => void;
  readonly onJoinRoom: (codeOrUrl: string, guestName: string) => void;
  readonly onLeaveRoom: () => void;
  readonly onToggleCollaborative?: (enabled: boolean) => void;
  readonly onCopyShareUrl?: (shareUrl: string) => void;
  readonly onCopyRoomCode?: (code: string) => void;
  readonly onSendReaction?: (emoji: RoomReactionEmoji) => void;
  readonly onPlayQueueItem?: (track: Track) => void;
  readonly onRemoveQueueItem?: (entryId: string) => void;
  readonly onClearError?: () => void;
}

const singleLine = { numberOfLines: 1, textOverflow: "ellipsis" as const };
const COPY_CONFIRM_MS = 2000;
const REACTION_CUE_MS = 1800;
const horizontalPadding = (mode: LayoutMode): number =>
  mode === "expanded" ? 32 : mode === "rail" ? 24 : 16;

/** Shared keyboard focus ring across every interactive surface in Listen Together. */
function focusRing(t: ResolvedTheme) {
  return {
    outlineWidth: 2,
    outlineColor: t.tokens.focus,
    outlineStyle: "solid" as const,
    outlineOffset: 2,
  };
}

function memberInitial(name: string): string {
  const trimmed = name.trim();
  return trimmed.length > 0 ? trimmed.charAt(0).toUpperCase() : "?";
}

export function ListenTogetherView(props: ListenTogetherViewProps) {
  const t = props.theme;
  const s = createBrowseStyles(t, props.allowAmbient);
  const isDark = t.polarity === "dark";

  const joinCode = signal("");
  const copied = signal(false);
  const copiedCode = signal(false);
  const confirmLeave = signal(false);
  const lastReaction = signal<RoomReactionEmoji | null>(null);
  let copyLinkTimer: ReturnType<typeof setTimeout> | null = null;
  let copyCodeTimer: ReturnType<typeof setTimeout> | null = null;
  let reactionCueTimer: ReturnType<typeof setTimeout> | null = null;
  const clearCopyTimers = () => {
    if (copyLinkTimer !== null) {
      clearTimeout(copyLinkTimer);
      copyLinkTimer = null;
    }
    if (copyCodeTimer !== null) {
      clearTimeout(copyCodeTimer);
      copyCodeTimer = null;
    }
    if (reactionCueTimer !== null) {
      clearTimeout(reactionCueTimer);
      reactionCueTimer = null;
    }
  };
  effect(() => {
    return () => {
      clearCopyTimers();
    };
  });

  const isActive = (): boolean => props.room.status === "active";
  const selfName = (): string => props.room.selfName;
  const canControlPlayback = (): boolean =>
    props.room.isHost || props.room.collaborativeControls;
  const hasJoinCode = (): boolean => joinCode().trim().length > 0;
  const canCopyLink = (): boolean =>
    props.room.shareUrl !== null && Boolean(props.onCopyShareUrl);
  const canCopyCode = (): boolean =>
    props.room.code !== null && props.room.code !== undefined && Boolean(props.onCopyRoomCode);
  const copyFeedbackMessage = (): string => {
    if (copied()) return "Invite link copied — ready to share.";
    if (copiedCode()) return "Room code copied — ready to share.";
    return "";
  };
  const recentReactions = () => props.room.reactions.slice(-6);
  const joinInputValid = (): boolean => isValidRoomCode(normalizeRoomCode(joinCode()));
  const syncVideoId = (): string | undefined =>
    props.room.sync.track?.videoId ?? props.currentTrack?.videoId;
  const syncTrackTitle = (): string =>
    props.room.sync.track?.title ?? props.currentTrack?.title ?? "Nothing playing yet";
  const syncTrackArtist = (): string =>
    props.room.sync.track?.artist ?? props.currentTrack?.artist ?? "";
  const syncArtworkUrl = (): string =>
    (props.room.sync.track?.artworkUrl ?? props.currentTrack?.artworkUrl ?? "").trim();

  const cardBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.055 : 0.045);
  const cardBorder = parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.08);
  const controlBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.07 : 0.05);
  const controlBorder = parseColorToRgba(t.tokens.ink_active, isDark ? 0.12 : 0.09);
  const dividerColor = parseColorToRgba(t.tokens.ink_active, isDark ? 0.09 : 0.08);

  const cardStyle = {
    borderRadius: 18,
    borderWidth: 1,
    borderColor: cardBorder,
    backgroundColor: cardBg,
    padding: 20,
    gap: 16,
  };
  const inputStyle = {
    minHeight: 44,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: controlBorder,
    backgroundColor: controlBg,
    color: t.tokens.ink_active,
    placeholderColor: t.tokens.ink_distant,
    paddingLeft: 16,
    paddingRight: 16,
    fontSize: 13,
  };
  const codeBadgeStyle = {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    alignSelf: "flex-start" as const,
    gap: 10,
    minWidth: 44,
    minHeight: 44,
    paddingLeft: 16,
    paddingRight: 16,
    paddingTop: 6,
    paddingBottom: 6,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.4 : 0.32),
    backgroundColor: parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.16 : 0.1),
  };
  const codeTextStyle = {
    ...singleLine,
    fontSize: 24,
    lineHeight: 30,
    fontWeight: "800" as const,
    color: t.tokens.ink_active,
    letterSpacing: 4,
    fontVariant: ["tabular-nums"] as ["tabular-nums"],
  };
  const hostBadgeStyle = {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: 5,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.56 : 0.44),
    backgroundColor: parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.22 : 0.14),
    paddingLeft: 9,
    paddingRight: 9,
    paddingTop: 3,
    paddingBottom: 3,
  };
  const selfBadgeStyle = {
    flexDirection: "row" as const,
    alignItems: "center" as const,
    gap: 4,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: controlBorder,
    backgroundColor: controlBg,
    paddingLeft: 9,
    paddingRight: 9,
    paddingTop: 3,
    paddingBottom: 3,
  };
  const reactionButtonStyle = {
    minWidth: 44,
    minHeight: 44,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: controlBorder,
    backgroundColor: controlBg,
    alignItems: "center" as const,
    justifyContent: "center" as const,
  };
  const primaryButtonStyle = {
    minWidth: 44,
    minHeight: 44,
    borderRadius: 999,
    backgroundColor: t.tokens.ink_active,
    paddingLeft: 20,
    paddingRight: 20,
    flexDirection: "row" as const,
    alignItems: "center" as const,
    justifyContent: "center" as const,
    gap: 8,
  };
  const secondaryPillStyle = {
    minWidth: 44,
    minHeight: 44,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: controlBorder,
    backgroundColor: controlBg,
    paddingLeft: 14,
    paddingRight: 14,
    flexDirection: "row" as const,
    alignItems: "center" as const,
    justifyContent: "center" as const,
    gap: 6,
  };

  const handleStart = () => {
    props.onClearError?.();
    props.onStartRoom(selfName());
  };

  const handleJoin = () => {
    const code = joinCode().trim();
    if (!code) return;
    props.onClearError?.();
    props.onJoinRoom(code, selfName());
  };

  const handleCopy = () => {
    const url = props.room.shareUrl;
    if (!url || !props.onCopyShareUrl) return;
    props.onCopyShareUrl(url);
    copiedCode.set(false);
    copied.set(true);
    if (copyLinkTimer !== null) clearTimeout(copyLinkTimer);
    copyLinkTimer = setTimeout(() => {
      copyLinkTimer = null;
      copied.set(false);
    }, COPY_CONFIRM_MS);
  };

  const handleCopyCode = () => {
    const code = props.room.code;
    if (code === null || code === undefined || !props.onCopyRoomCode) return;
    props.onCopyRoomCode(code);
    copied.set(false);
    copiedCode.set(true);
    if (copyCodeTimer !== null) clearTimeout(copyCodeTimer);
    copyCodeTimer = setTimeout(() => {
      copyCodeTimer = null;
      copiedCode.set(false);
    }, COPY_CONFIRM_MS);
  };

  const handleSendReaction = (emoji: RoomReactionEmoji) => {
    if (!props.onSendReaction) return;
    props.onSendReaction(emoji);
    lastReaction.set(emoji);
    if (reactionCueTimer !== null) clearTimeout(reactionCueTimer);
    reactionCueTimer = setTimeout(() => {
      reactionCueTimer = null;
      lastReaction.set(null);
    }, REACTION_CUE_MS);
  };

  const handleLeave = () => {
    if (props.room.isHost && !confirmLeave()) {
      confirmLeave.set(true);
      return;
    }
    confirmLeave.set(false);
    clearCopyTimers();
    copied.set(false);
    copiedCode.set(false);
    lastReaction.set(null);
    props.onLeaveRoom();
  };

  const idleView = () => (
    <View style={{ gap: 24, maxWidth: 680 }}>
      <View style={{ gap: 12 }}>
        <Text style={{ fontSize: 16, fontWeight: "700", color: t.tokens.ink_active }}>
          Start a jam
        </Text>
        <View style={cardStyle}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 16 }}>
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Text style={{ fontSize: 14, fontWeight: "600", color: t.tokens.ink_active }}>
                Your name
              </Text>
              <Text style={{ fontSize: 12, color: t.tokens.ink_distant }}>
                What others in the jam see.
              </Text>
            </View>
            <Input
              testID="rooms-display-name-input"
              value={selfName()}
              placeholder="Your name"
              accessibilityLabel="Your name"
              focusVisibleStyle={focusRing(t)}
              onChange={(e) => props.onDisplayNameChange(e.value)}
              style={{ ...inputStyle, width: props.mode === "compact" ? 140 : 200 }}
            />
          </View>

          <View style={{ height: 1, backgroundColor: dividerColor }} />

          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 16 }}>
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <Text style={{ fontSize: 14, fontWeight: "600", color: t.tokens.ink_active }}>
                Host a jam
              </Text>
              <Text style={{ fontSize: 12, color: t.tokens.ink_distant }}>
                You get a code and a link to share. You control playback.
              </Text>
            </View>
            <View
              role="button"
              testID="rooms-start-button"
              accessibilityLabel="Start a jam"
              onPress={handleStart}
              {...s.accentButtonStates}
              focusVisibleStyle={focusRing(t)}
              style={primaryButtonStyle}
            >
              <PreetIcon name="user" size={14} color={t.tokens.foundation} />
              <Text style={{ fontSize: 13, fontWeight: "700", color: t.tokens.foundation }}>
                Start
              </Text>
            </View>
          </View>
        </View>
      </View>

      <View style={{ gap: 12 }}>
        <Text style={{ fontSize: 16, fontWeight: "700", color: t.tokens.ink_active }}>
          Join a jam
        </Text>
        <View style={cardStyle}>
          <Text style={{ fontSize: 13, color: t.tokens.ink_middle }}>
            Type the code from the host, or open the link they shared.
          </Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
            <Input
              testID="rooms-join-code-input"
              value={joinCode()}
              placeholder="ABC234"
              accessibilityLabel="Room code or invite link"
              focusVisibleStyle={focusRing(t)}
              onChange={(e) => {
                joinCode.set(e.value);
                if (props.room.error) props.onClearError?.();
              }}
              style={{ ...inputStyle, flex: 1 }}
            />
            <View
              role="button"
              testID="rooms-join-button"
              accessibilityLabel="Join jam"
              accessibilityState={{ disabled: !hasJoinCode() }}
              onPress={handleJoin}
              {...(hasJoinCode() ? s.accentButtonStates : {})}
              focusVisibleStyle={focusRing(t)}
              style={{
                ...primaryButtonStyle,
                opacity: hasJoinCode() ? 1 : 0.55,
                backgroundColor: hasJoinCode() ? t.tokens.ink_active : controlBg,
                borderWidth: hasJoinCode() ? 0 : 1,
                borderColor: controlBorder,
              }}
            >
              <Text
                style={{
                  fontSize: 13,
                  fontWeight: "700",
                  color: hasJoinCode() ? t.tokens.foundation : t.tokens.ink_distant,
                }}
              >
                Join
              </Text>
            </View>
          </View>
          <If when={joinCode().trim().length > 0 && !joinInputValid()}>
            <Text style={{ fontSize: 12, color: t.tokens.ink_distant, ...singleLine }}>
              Enter a 6-character code or preet://jam/ invite link.
            </Text>
          </If>
        </View>
      </View>
    </View>
  );

  const activeView = () => (
    <View style={{ gap: 20, maxWidth: 680 }}>
      <View testID="rooms-active-card" style={cardStyle}>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <View style={{ flex: 1, minWidth: 0, gap: 8 }}>
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
              <View
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: 999,
                  backgroundColor: t.tokens.accent_vivid,
                }}
              />
              <Text
                style={{
                  fontSize: 11,
                  lineHeight: 14,
                  fontWeight: "700",
                  letterSpacing: 1.2,
                  color: t.tokens.accent_vivid,
                }}
              >
                {props.room.isHost ? "HOSTING JAM" : "IN JAM"}
              </Text>
              <View
                testID="rooms-header-role-badge"
                style={props.room.isHost ? hostBadgeStyle : selfBadgeStyle}
              >
                <If when={props.room.isHost}>
                  <PreetIcon name="shield" size={11} color={t.tokens.accent_vivid} />
                </If>
                <Text
                  style={{
                    fontSize: 10,
                    lineHeight: 13,
                    fontWeight: "700",
                    letterSpacing: 0.4,
                    color: props.room.isHost ? t.tokens.accent_vivid : t.tokens.ink_middle,
                  }}
                >
                  {props.room.isHost ? "Host · You" : "Listener"}
                </Text>
              </View>
            </View>
            <View
              role="button"
              testID="rooms-copy-code-badge"
              accessibilityLabel={copiedCode() ? "Room code copied" : "Copy room code"}
              accessibilityState={{ disabled: !canCopyCode(), pressed: copiedCode() }}
              onPress={handleCopyCode}
              disabled={!canCopyCode()}
              {...(canCopyCode() ? s.interactiveStates : {})}
              focusVisibleStyle={focusRing(t)}
              style={{
                ...codeBadgeStyle,
                opacity: canCopyCode() ? 1 : 0.72,
                borderColor: copiedCode()
                  ? t.tokens.accent_vivid
                  : parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.4 : 0.32),
              }}
            >
              <Text testID="rooms-code-badge" style={codeTextStyle}>
                {formatRoomCodeDisplay(props.room.code) || props.room.code || ""}
              </Text>
              <PreetIcon
                name={copiedCode() ? "check" : "queue"}
                size={14}
                color={copiedCode() ? t.tokens.accent_vivid : t.tokens.ink_middle}
              />
              <If when={copiedCode()}>
                <View accessibilityLiveRegion="polite">
                  <Text style={{ fontSize: 11, lineHeight: 15, fontWeight: "700", color: t.tokens.accent_vivid }}>
                    Copied
                  </Text>
                </View>
              </If>
            </View>
            <If when={props.room.shareUrl !== null}>
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  alignSelf: "flex-start",
                  gap: 6,
                  maxWidth: "100%",
                  borderRadius: 8,
                  borderWidth: 1,
                  borderColor: controlBorder,
                  backgroundColor: controlBg,
                  paddingLeft: 10,
                  paddingRight: 10,
                  paddingTop: 5,
                  paddingBottom: 5,
                }}
              >
                <PreetIcon name="share" size={12} color={t.tokens.ink_distant} />
                <Text style={{ fontSize: 12, lineHeight: 17, color: t.tokens.ink_middle, minWidth: 0, flexShrink: 1, ...singleLine }}>
                  {props.room.shareUrl ?? ""}
                </Text>
              </View>
            </If>
            <If when={copyFeedbackMessage().length > 0}>
              <View
                testID="rooms-copy-feedback"
                accessibilityLiveRegion="polite"
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  alignSelf: "flex-start",
                  gap: 6,
                }}
              >
                <PreetIcon name="check" size={12} color={t.tokens.accent_vivid} />
                <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: "600", color: t.tokens.accent_vivid }}>
                  {copyFeedbackMessage()}
                </Text>
              </View>
            </If>
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <If when={canCopyLink()}>
              <View
                role="button"
                testID="rooms-copy-link"
                accessibilityLabel={copied() ? "Jam link copied" : "Copy jam link"}
                accessibilityLiveRegion="polite"
                accessibilityState={{ pressed: copied() }}
                onPress={handleCopy}
                {...s.interactiveStates}
                focusVisibleStyle={focusRing(t)}
                style={{
                  ...secondaryPillStyle,
                  borderColor: copied() ? t.tokens.accent_vivid : t.tokens.border,
                }}
              >
                <PreetIcon name={copied() ? "check" : "queue"} size={13} color={copied() ? t.tokens.accent_vivid : t.tokens.ink_active} />
                <Text style={{ fontSize: 12, fontWeight: "600", color: copied() ? t.tokens.accent_vivid : t.tokens.ink_active }}>
                  {copied() ? "Link copied ✓" : "Copy link"}
                </Text>
              </View>
            </If>
            <If when={canCopyCode()}>
              <View
                role="button"
                testID="rooms-copy-code"
                accessibilityLabel={copiedCode() ? "Jam code copied" : "Copy jam code"}
                accessibilityLiveRegion="polite"
                accessibilityState={{ pressed: copiedCode() }}
                onPress={handleCopyCode}
                {...s.interactiveStates}
                focusVisibleStyle={focusRing(t)}
                style={{
                  ...secondaryPillStyle,
                  borderColor: copiedCode() ? t.tokens.accent_vivid : t.tokens.border,
                }}
              >
                <PreetIcon name={copiedCode() ? "check" : "queue"} size={13} color={copiedCode() ? t.tokens.accent_vivid : t.tokens.ink_active} />
                <Text style={{ fontSize: 12, fontWeight: "600", color: copiedCode() ? t.tokens.accent_vivid : t.tokens.ink_active }}>
                  {copiedCode() ? "Code copied ✓" : "Copy code"}
                </Text>
              </View>
            </If>
            <View
              role="button"
              testID="rooms-leave-button"
              accessibilityLabel={props.room.isHost ? (confirmLeave() ? "Confirm end jam" : "End jam") : "Leave jam"}
              onPress={handleLeave}
              {...s.dangerButtonStates}
              focusVisibleStyle={focusRing(t)}
              style={{
                ...secondaryPillStyle,
                borderColor: t.tokens.destructive,
                backgroundColor: confirmLeave() ? parseColorToRgba(t.tokens.destructive, isDark ? 0.22 : 0.14) : controlBg,
              }}
            >
              <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.destructive }}>
                {props.room.isHost ? (confirmLeave() ? "Confirm end" : "End jam") : "Leave"}
              </Text>
            </View>
          </View>
        </View>

        <View style={{ height: 1, backgroundColor: dividerColor }} />

        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
          <View
            style={{
              width: 40,
              height: 40,
              borderRadius: 8,
              borderWidth: 1,
              borderColor: controlBorder,
              backgroundColor: controlBg,
              overflow: "hidden",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <If
              when={Boolean(syncArtworkUrl())}
              else={<PreetIcon name="now_playing" size={16} color={t.tokens.ink_distant} />}
            >
              <Image
                src={syncArtworkUrl()}
                accessibilityLabel={syncTrackTitle()}
                style={{ width: 40, height: 40, objectFit: "cover" }}
              />
            </If>
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <View
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: 999,
                  backgroundColor: props.room.sync.playing ? t.tokens.accent_vivid : t.tokens.ink_distant,
                }}
              />
              <Text style={{ fontSize: 12, color: t.tokens.ink_distant }}>
                {props.room.sync.playing ? "Synced · Playing" : "Synced · Paused"}
              </Text>
            </View>
            <Text style={{ fontSize: 14, fontWeight: "600", color: t.tokens.ink_active, ...singleLine }}>
              {syncTrackTitle()}
            </Text>
            <If when={Boolean(syncTrackArtist())}>
              <Text style={{ fontSize: 12, color: t.tokens.ink_middle, ...singleLine }}>
                {syncTrackArtist()}
              </Text>
            </If>
          </View>
          <Text style={{ fontSize: 12, color: t.tokens.ink_distant, fontVariant: ["tabular-nums"] }}>
            {formatTimeMs(props.room.sync.positionMs)}
          </Text>
        </View>

        <If when={props.room.isHost && Boolean(props.onToggleCollaborative)}>
          <View
            role="button"
            testID="rooms-collab-toggle"
            accessibilityLabel="Toggle collaborative playback controls"
            onPress={() => props.onToggleCollaborative?.(!props.room.collaborativeControls)}
            {...s.interactiveStates}
            focusVisibleStyle={focusRing(t)}
            style={{
              ...secondaryPillStyle,
              alignSelf: "flex-start",
              borderColor: props.room.collaborativeControls ? t.tokens.accent_vivid : t.tokens.border,
            }}
          >
            <PreetIcon
              name={props.room.collaborativeControls ? "check" : "plus"}
              size={12}
              color={props.room.collaborativeControls ? t.tokens.accent_vivid : t.tokens.ink_middle}
            />
            <Text style={{ fontSize: 12, fontWeight: "600", color: props.room.collaborativeControls ? t.tokens.accent_vivid : t.tokens.ink_near }}>
              {props.room.collaborativeControls ? "Everyone can control playback" : "Host controls playback"}
            </Text>
          </View>
        </If>

        <If when={Boolean(props.onSendReaction) || recentReactions().length > 0}>
          <View style={{ gap: 10 }}>
            <View style={{ height: 1, backgroundColor: dividerColor }} />
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <PreetIcon name="sparkles" size={13} color={t.tokens.accent_vivid} />
                <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_middle }}>
                  Live reactions
                </Text>
              </View>
              <If when={Boolean(props.onSendReaction)}>
                <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
                  {ROOM_REACTION_EMOJIS.map((emoji, index) => {
                    const isSelected = () => lastReaction() === emoji;
                    return (
                      <View
                        role="button"
                        testID={`rooms-reaction-${index}`}
                        accessibilityLabel={`Send ${emoji} reaction`}
                        accessibilityState={{ pressed: isSelected() }}
                        onPress={() => handleSendReaction(emoji)}
                        {...s.interactiveStates}
                        focusVisibleStyle={focusRing(t)}
                        style={{
                          ...reactionButtonStyle,
                          borderColor: isSelected() ? t.tokens.accent_vivid : controlBorder,
                          backgroundColor: isSelected()
                            ? parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.2 : 0.12)
                            : controlBg,
                        }}
                      >
                        <Text style={{ fontSize: 18, lineHeight: 22 }}>{emoji}</Text>
                      </View>
                    );
                  })}
                </View>
              </If>
            </View>
            <If when={recentReactions().length > 0}>
              <View
                testID="rooms-reaction-feed"
                accessibilityLiveRegion="polite"
                style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}
              >
                <Each of={recentReactions()} key={(item) => item.id}>
                  {(item) => (
                    <View
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 6,
                        borderRadius: 999,
                        borderWidth: 1,
                        borderColor: parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.36 : 0.28),
                        backgroundColor: parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.14 : 0.08),
                        paddingLeft: 10,
                        paddingRight: 10,
                        paddingTop: 4,
                        paddingBottom: 4,
                      }}
                    >
                      <Text style={{ fontSize: 14, lineHeight: 18 }}>{item().emoji}</Text>
                      <Text style={{ fontSize: 11, lineHeight: 15, fontWeight: "600", color: t.tokens.ink_near, ...singleLine }}>
                        {item().senderId === props.room.selfId ? "You" : item().senderName}
                      </Text>
                    </View>
                  )}
                </Each>
              </View>
            </If>
          </View>
        </If>
      </View>

      <View style={{ gap: 10 }}>
        <Text style={{ fontSize: 15, fontWeight: "700", color: t.tokens.ink_active, fontVariant: ["tabular-nums"] }}>
          {`Listeners (${props.room.members.length})`}
        </Text>
        <View style={{ ...cardStyle, padding: 14, gap: 10 }}>
          <Each of={props.room.members} key={(member) => member.id}>
            {(member) => {
              const badgeLabel = (): string => {
                if (member().role === "host") {
                  return member().id === props.room.selfId ? "Host · You" : "Host";
                }
                return member().id === props.room.selfId ? "You" : "";
              };
              const isHostMember = (): boolean => member().role === "host";
              return (
                <View
                  testID={`rooms-member-${member().id}`}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 12,
                    paddingLeft: 4,
                    paddingRight: 4,
                    paddingTop: 6,
                    paddingBottom: 6,
                    borderRadius: 12,
                  }}
                >
                  <View
                    style={{
                      width: 36,
                      height: 36,
                      borderRadius: 999,
                      borderWidth: 1,
                      borderColor: isHostMember()
                        ? parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.6 : 0.45)
                        : controlBorder,
                      backgroundColor: isHostMember()
                        ? parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.28 : 0.18)
                        : controlBg,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 14,
                        fontWeight: "700",
                        color: isHostMember() ? t.tokens.accent_vivid : t.tokens.ink_near,
                      }}
                    >
                      {memberInitial(member().name)}
                    </Text>
                  </View>
                  <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 7 }}>
                      <View
                        style={{
                          width: 7,
                          height: 7,
                          borderRadius: 999,
                          backgroundColor: member().connected
                            ? t.tokens.accent_vivid
                            : t.tokens.status_warning,
                        }}
                      />
                      <Text
                        style={{
                          fontSize: 13,
                          lineHeight: 17,
                          fontWeight: "600",
                          color: t.tokens.ink_active,
                          flexShrink: 1,
                          ...singleLine,
                        }}
                      >
                        {member().name}
                      </Text>
                    </View>
                    <Text
                      style={{
                        fontSize: 11,
                        lineHeight: 15,
                        fontWeight: "500",
                        color: member().connected ? t.tokens.ink_distant : t.tokens.status_warning,
                      }}
                    >
                      {member().connected ? (isHostMember() ? "Host · Connected" : "Connected") : "Reconnecting"}
                    </Text>
                  </View>
                  <If when={badgeLabel().length > 0}>
                    <View
                      testID={`rooms-member-badge-${member().id}`}
                      style={isHostMember() ? hostBadgeStyle : selfBadgeStyle}
                    >
                      <If when={isHostMember()}>
                        <PreetIcon name="shield" size={11} color={t.tokens.accent_vivid} />
                      </If>
                      <Text
                        style={{
                          fontSize: 10,
                          lineHeight: 13,
                          fontWeight: "700",
                          letterSpacing: 0.3,
                          color: isHostMember() ? t.tokens.accent_vivid : t.tokens.ink_middle,
                        }}
                      >
                        {badgeLabel()}
                      </Text>
                    </View>
                  </If>
                </View>
              );
            }}
          </Each>
        </View>
      </View>

      <View style={{ gap: 10 }}>
        <Text style={{ fontSize: 15, fontWeight: "700", color: t.tokens.ink_active, fontVariant: ["tabular-nums"] }}>
          {`Shared queue (${props.room.queue.length})`}
        </Text>
        <View style={{ ...cardStyle, padding: 14, gap: 8 }}>
          <If when={props.room.queue.length === 0}>
            <View style={{ alignItems: "center", justifyContent: "center", gap: 4, paddingTop: 14, paddingBottom: 14, paddingLeft: 12, paddingRight: 12 }}>
              <PreetIcon name="queue" size={20} color={t.tokens.ink_distant} />
              <Text style={{ fontSize: 13, fontWeight: "600", color: t.tokens.ink_middle, textAlign: "center" }}>
                No tracks queued yet
              </Text>
              <Text style={{ fontSize: 11, color: t.tokens.ink_distant, textAlign: "center" }}>
                Anyone in the jam can add songs.
              </Text>
            </View>
          </If>
          <Each of={props.room.queue} key={(item) => item.entryId}>
            {(item) => {
              const canRemove = (): boolean =>
                props.room.isHost || item().addedById === props.room.selfId;
              const isCurrent = (): boolean => item().track.videoId === syncVideoId();
              return (
                <View
                  testID={`rooms-queue-${item().entryId}`}
                  hoverStyle={{ backgroundColor: s.rowHoverBg }}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 10,
                    borderRadius: 10,
                    padding: 8,
                    backgroundColor: isCurrent() ? s.rowCurrentBg : "transparent",
                  }}
                >
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Text style={{ fontSize: 13, fontWeight: "600", color: isCurrent() ? t.tokens.accent_vivid : t.tokens.ink_active, ...singleLine }}>
                      {item().track.title}
                    </Text>
                    <Text style={{ fontSize: 11, color: t.tokens.ink_distant, ...singleLine }}>
                      {`${item().track.artist} · Added by ${item().addedByName}`}
                    </Text>
                  </View>
                  <If when={canControlPlayback() && Boolean(props.onPlayQueueItem)}>
                    <View
                      role="button"
                      accessibilityLabel={`Play ${item().track.title}`}
                      onPress={() => props.onPlayQueueItem?.(item().track)}
                      {...s.interactiveStates}
                      focusVisibleStyle={focusRing(t)}
                      style={{ minWidth: 44, minHeight: 44, borderRadius: 10, borderWidth: 1, borderColor: controlBorder, backgroundColor: controlBg, alignItems: "center", justifyContent: "center" }}
                    >
                      <PreetIcon name="play" size={12} color={t.tokens.ink_active} filled />
                    </View>
                  </If>
                  <If when={canRemove() && Boolean(props.onRemoveQueueItem)}>
                    <View
                      role="button"
                      accessibilityLabel={`Remove ${item().track.title}`}
                      onPress={() => props.onRemoveQueueItem?.(item().entryId)}
                      {...s.dangerButtonStates}
                      focusVisibleStyle={focusRing(t)}
                      style={{ minWidth: 44, minHeight: 44, borderRadius: 10, borderWidth: 1, borderColor: controlBorder, backgroundColor: controlBg, alignItems: "center", justifyContent: "center" }}
                    >
                      <PreetIcon name="close" size={12} color={t.tokens.destructive} />
                    </View>
                  </If>
                </View>
              );
            }}
          </Each>
        </View>
      </View>
    </View>
  );

  return (
    <Scroll testID="listen-together-view" style={{ flex: 1, backgroundColor: "transparent" }}>
      <View
        style={{
          paddingLeft: horizontalPadding(props.mode),
          paddingRight: horizontalPadding(props.mode),
          paddingTop: 20,
          paddingBottom: Math.max(browseBottomClearance(props.mode), props.mode === "compact" ? 216 : 188),
          gap: 20,
        }}
      >
        <View style={{ gap: 6, maxWidth: 680 }}>
          <Text role="header" style={{ fontSize: props.mode === "expanded" ? 36 : 30, lineHeight: props.mode === "expanded" ? 42 : 36, fontWeight: "700", color: t.tokens.ink_active }}>
            Listen together
          </Text>
          <Text style={{ fontSize: 13, lineHeight: 19, color: t.tokens.ink_distant }}>
            Start a jam and friends hear what you play, at the same moment. Everyone listens on their own Preet, and anyone can add songs.
          </Text>
        </View>

        <If when={props.room.error !== null}>
          <View
            testID="rooms-error-banner"
            style={{
              maxWidth: 680,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
              borderRadius: 12,
              borderWidth: 1,
              borderColor: t.tokens.destructive,
              backgroundColor: parseColorToRgba(t.tokens.destructive, isDark ? 0.12 : 0.08),
              paddingLeft: 14,
              paddingRight: 14,
              paddingTop: 10,
              paddingBottom: 10,
            }}
          >
            <PreetIcon name="alert_circle" size={15} color={t.tokens.destructive} />
            <Text style={{ flex: 1, fontSize: 13, fontWeight: "600", color: t.tokens.destructive }}>
              {props.room.error ?? ""}
            </Text>
            <If when={Boolean(props.onClearError)}>
              <View
                role="button"
                accessibilityLabel="Dismiss error"
                onPress={() => props.onClearError?.()}
                {...s.interactiveStates}
                focusVisibleStyle={focusRing(t)}
                style={{ minWidth: 44, minHeight: 44, borderRadius: 8, alignItems: "center", justifyContent: "center" }}
              >
                <PreetIcon name="close" size={12} color={t.tokens.ink_middle} />
              </View>
            </If>
          </View>
        </If>

        <If when={isActive()} else={idleView()}>
          {activeView()}
        </If>
      </View>
    </Scroll>
  );
}
