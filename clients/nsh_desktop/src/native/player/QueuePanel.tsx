import { Image, Scroll, Text, View } from "nsh";
import { ContextMenu, MenuItem, MenuSeparator } from "nsh/base";
import { parseColorToRgba } from "../../kawarp_shader";
import type { ResolvedTheme } from "../../themes";
import type { YtMusicTrack } from "../../ytmusic_live";
import { formatTimeMs, glassProps } from "../materials/glass_policy";
import { canMoveQueueEntry } from "./player_helpers";

export interface QueuePanelProps {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;
  readonly queue: readonly YtMusicTrack[];
  readonly entryIds?: readonly string[];
  readonly activeEntryId?: string | null;
  readonly pinnedIds: ReadonlySet<string>;
  readonly activeVideoId: string | null;
  readonly onPlay: (track: YtMusicTrack) => void;
  readonly onMove: (index: number, delta: -1 | 1) => void;
  readonly onRemove: (videoId: string) => void;
  readonly onRemoveEntry?: (entryId: string, index: number) => void;
  readonly onUndoRemove?: () => void;
  readonly onOpenLyrics: (track: YtMusicTrack) => void;
  readonly onClear?: () => void;
}

interface IndexedQueueEntry {
  readonly track: YtMusicTrack;
  readonly index: number;
  readonly entryId?: string;
}

const MAX_DURATION_MS = 100 * 60 * 60 * 1000;

function formatTrackDuration(track: YtMusicTrack): string {
  const raw = typeof track.durationText === "string" ? track.durationText.trim() : "";
  if (raw.length > 0 && raw !== "NaN" && !raw.startsWith("-")) {
    return raw;
  }
  const ms = track.durationMs;
  if (!Number.isFinite(ms) || ms <= 0 || ms > MAX_DURATION_MS) {
    return "";
  }
  const totalSec = Math.floor(ms / 1000);
  if (totalSec >= 3600) {
    const hours = Math.floor(totalSec / 3600);
    const mins = Math.floor((totalSec % 3600) / 60);
    const secs = totalSec % 60;
    return `${hours}:${mins < 10 ? "0" : ""}${mins}:${secs < 10 ? "0" : ""}${secs}`;
  }
  return formatTimeMs(ms);
}

function safeDisplayText(value: unknown, fallback: string): string {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.length > 0) return trimmed;
  }
  return fallback;
}

export function QueuePanel(props: QueuePanelProps) {
  const t = props.theme;
  const isDark = t.polarity === "dark";

  const pinnedEntries: IndexedQueueEntry[] = [];
  const radioEntries: IndexedQueueEntry[] = [];
  const videoIdCounts = new Map<string, number>();
  for (let i = 0; i < props.queue.length; i++) {
    const track = props.queue[i];
    if (!track) continue;
    const rawId = typeof track.videoId === "string" ? track.videoId.trim() : "";
    videoIdCounts.set(rawId, (videoIdCounts.get(rawId) ?? 0) + 1);
    const entry: IndexedQueueEntry = { track, index: i, entryId: props.entryIds?.[i] };
    if (props.pinnedIds.has(track.videoId)) {
      pinnedEntries.push(entry);
    } else {
      radioEntries.push(entry);
    }
  }

  const separatorColor = parseColorToRgba(t.tokens.ink_active, isDark ? 0.09 : 0.08);
  const rowHoverBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.07 : 0.05);
  const rowActiveBg = parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.16 : 0.11);
  const badgeBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.09 : 0.07);
  const accentBadgeBg = parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.22 : 0.14);
  const actionBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.08 : 0.06);
  const actionHoverBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.14 : 0.11);
  const destructiveHoverBg = parseColorToRgba(t.tokens.destructive, isDark ? 0.18 : 0.12);
  const thumbFallbackBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.1 : 0.08);
  const popupShadow = parseColorToRgba(t.tokens.foundation, isDark ? 0.52 : 0.16);

  const panelGlass = props.allowAmbient
    ? glassProps(t, "Queue", 18, {
        overflow: "hidden",
        flex: 1,
        minHeight: 0,
      })
    : {
        style: {
          backgroundColor: t.tokens.surface,
          borderWidth: 1,
          borderTopColor: t.tokens.hairline_top,
          borderRightColor: t.tokens.border,
          borderBottomColor: t.tokens.border,
          borderLeftColor: t.tokens.border,
          borderRadius: 18,
          borderCurve: "continuous",
          overflow: "hidden",
          flex: 1,
          minHeight: 0,
        },
      };

  const menuPopupStyle: Record<string, unknown> = {
    backgroundColor: t.tokens.popover,
    borderWidth: 1,
    borderTopColor: t.tokens.hairline_top,
    borderRightColor: t.tokens.border,
    borderBottomColor: t.tokens.border,
    borderLeftColor: t.tokens.border,
    borderRadius: 12,
    borderCurve: "continuous",
    paddingTop: 4,
    paddingBottom: 4,
    paddingLeft: 4,
    paddingRight: 4,
    minWidth: 184,
    boxShadow: `0px 12px 28px ${popupShadow}`,
  };

  const menuItemStyle: Record<string, unknown> = {
    paddingLeft: 10,
    paddingRight: 10,
    paddingTop: 7,
    paddingBottom: 7,
    borderRadius: 8,
  };

  const menuItemTextStyle: Record<string, unknown> = {
    fontSize: 12.5,
    fontWeight: "500",
    color: t.tokens.ink_active,
  };

  const renderSectionHeader = (title: string, count: number, testID: string) => (
    <View
      testID={testID}
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        paddingLeft: 12,
        paddingRight: 12,
        paddingTop: 10,
        paddingBottom: 5,
      }}
    >
      <Text
        style={{
          fontSize: 10.5,
          fontWeight: "700",
          color: t.tokens.ink_distant,
          letterSpacing: 0.9,
        }}
      >
        {title.toUpperCase()}
      </Text>
      <View
        style={{
          paddingLeft: 6,
          paddingRight: 6,
          paddingTop: 1,
          paddingBottom: 1,
          borderRadius: 999,
          backgroundColor: badgeBg,
        }}
      >
        <Text
          style={{
            fontSize: 10,
            fontWeight: "600",
            color: t.tokens.ink_middle,
          }}
        >
          {String(count)}
        </Text>
      </View>
    </View>
  );

  const renderRow = (entry: IndexedQueueEntry) => {
    const { track, index } = entry;
    const rawId = typeof track.videoId === "string" ? track.videoId.trim() : "";
    const isDuplicateId = rawId.length === 0 || (videoIdCounts.get(rawId) ?? 0) > 1;
    const rowTestId = entry.entryId
      ? `queue-row-${entry.entryId}`
      : isDuplicateId
        ? `queue-row-${rawId || "unknown"}-${index}`
        : `queue-row-${rawId}`;
    const displayTitle = safeDisplayText(track.title, "Untitled track");
    const displayArtist = safeDisplayText(track.artist, "Unknown artist");
    const isActive =
      entry.entryId && props.activeEntryId
        ? entry.entryId === props.activeEntryId
        : props.activeVideoId !== null && track.videoId === props.activeVideoId;
    const handleRemove = () => {
      if (entry.entryId && props.onRemoveEntry) {
        props.onRemoveEntry(entry.entryId, index);
      } else {
        props.onRemove(track.videoId);
      }
    };
    const canMoveUp = canMoveQueueEntry(props.queue, index, -1, props.pinnedIds);
    const canMoveDown = canMoveQueueEntry(props.queue, index, 1, props.pinnedIds);
    const duration = formatTrackDuration(track);
    const hasThumb =
      typeof track.thumbnailUrl === "string" && track.thumbnailUrl.trim().length > 0;

    return (
      <ContextMenu
        popupStyle={menuPopupStyle}
        trigger={
          <View
            testID={rowTestId}
            accessible
            role="button"
            accessibilityLabel={`${displayTitle} by ${displayArtist}${isActive ? ", now playing" : ""}`}
            accessibilityState={{ selected: isActive }}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 10,
              paddingLeft: 10,
              paddingRight: 8,
              paddingTop: 7,
              paddingBottom: 7,
              marginLeft: 6,
              marginRight: 6,
              marginBottom: 2,
              borderRadius: 10,
              borderWidth: 1,
              borderColor: isActive
                ? parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.34 : 0.24)
                : "transparent",
              backgroundColor: isActive ? rowActiveBg : "transparent",
            }}
            hoverStyle={{
              backgroundColor: isActive ? rowActiveBg : rowHoverBg,
            }}
            focusVisibleStyle={{
              borderColor: t.tokens.focus,
            }}
            onPress={() => props.onPlay(track)}
          >
            {hasThumb ? (
              <Image
                src={track.thumbnailUrl}
                accessibilityLabel={displayTitle}
                style={{
                  width: 38,
                  height: 38,
                  borderRadius: 7,
                  backgroundColor: thumbFallbackBg,
                  flexShrink: 0,
                }}
              />
            ) : (
              <View
                style={{
                  width: 38,
                  height: 38,
                  borderRadius: 7,
                  backgroundColor: thumbFallbackBg,
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: "600",
                    color: t.tokens.ink_distant,
                  }}
                >
                  ♪
                </Text>
              </View>
            )}

            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 6,
                  minWidth: 0,
                }}
              >
                <Text
                  style={{
                    fontSize: 13,
                    fontWeight: isActive ? "600" : "500",
                    color: isActive ? t.tokens.accent_vivid : t.tokens.ink_active,
                    flexShrink: 1,
                    numberOfLines: 1,
                    textOverflow: "ellipsis",
                  }}
                >
                  {displayTitle}
                </Text>
                {isActive ? (
                  <View
                    style={{
                      paddingLeft: 5,
                      paddingRight: 5,
                      paddingTop: 1,
                      paddingBottom: 1,
                      borderRadius: 5,
                      backgroundColor: accentBadgeBg,
                      flexShrink: 0,
                    }}
                  >
                    <Text
                      style={{
                        fontSize: 9.5,
                        fontWeight: "700",
                        color: t.tokens.accent_vivid,
                      }}
                    >
                      NOW
                    </Text>
                  </View>
                ) : null}
              </View>

              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 5,
                  minWidth: 0,
                }}
              >
                <Text
                  style={{
                    fontSize: 11.5,
                    color: isActive ? t.tokens.ink_near : t.tokens.ink_middle,
                    flexShrink: 1,
                    numberOfLines: 1,
                    textOverflow: "ellipsis",
                  }}
                >
                  {displayArtist}
                </Text>
                {duration.length > 0 ? (
                  <Text
                    style={{
                      fontSize: 11,
                      color: t.tokens.ink_distant,
                      flexShrink: 0,
                    }}
                  >
                    {`· ${duration}`}
                  </Text>
                ) : null}
              </View>
            </View>

            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 3,
                flexShrink: 0,
              }}
            >
              <View
                accessible
                role="button"
                accessibilityLabel={`Move ${displayTitle} up`}
                accessibilityState={{ disabled: !canMoveUp }}
                style={{
                  width: 24,
                  height: 24,
                  borderRadius: 6,
                  borderWidth: 1,
                  borderColor: "transparent",
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: actionBg,
                  opacity: canMoveUp ? 1 : 0.35,
                }}
                hoverStyle={canMoveUp ? { backgroundColor: actionHoverBg } : undefined}
                focusVisibleStyle={canMoveUp ? { borderColor: t.tokens.focus } : undefined}
                onPress={
                  canMoveUp
                    ? () => {
                        if (index > 0) props.onMove(index, -1);
                      }
                    : undefined
                }
              >
                <Text
                  style={{
                    fontSize: 11,
                    fontWeight: "600",
                    color: t.tokens.ink_active,
                  }}
                >
                  ↑
                </Text>
              </View>

              <View
                accessible
                role="button"
                accessibilityLabel={`Move ${displayTitle} down`}
                accessibilityState={{ disabled: !canMoveDown }}
                style={{
                  width: 24,
                  height: 24,
                  borderRadius: 6,
                  borderWidth: 1,
                  borderColor: "transparent",
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: actionBg,
                  opacity: canMoveDown ? 1 : 0.35,
                }}
                hoverStyle={canMoveDown ? { backgroundColor: actionHoverBg } : undefined}
                focusVisibleStyle={canMoveDown ? { borderColor: t.tokens.focus } : undefined}
                onPress={
                  canMoveDown
                    ? () => {
                        if (index < props.queue.length - 1) props.onMove(index, 1);
                      }
                    : undefined
                }
              >
                <Text
                  style={{
                    fontSize: 11,
                    fontWeight: "600",
                    color: t.tokens.ink_active,
                  }}
                >
                  ↓
                </Text>
              </View>

              <View
                accessible
                role="button"
                accessibilityLabel={`Remove ${displayTitle} from queue`}
                style={{
                  width: 24,
                  height: 24,
                  borderRadius: 6,
                  borderWidth: 1,
                  borderColor: "transparent",
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: actionBg,
                }}
                hoverStyle={{ backgroundColor: destructiveHoverBg }}
                focusVisibleStyle={{ borderColor: t.tokens.focus }}
                onPress={handleRemove}
              >
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: "600",
                    color: t.tokens.ink_middle,
                  }}
                >
                  ×
                </Text>
              </View>
            </View>
          </View>
        }
      >
        <MenuItem
          style={menuItemStyle}
          hoverStyle={{ backgroundColor: rowHoverBg }}
          onSelect={() => props.onPlay(track)}
        >
          <Text style={menuItemTextStyle}>Play now</Text>
        </MenuItem>

        <MenuItem
          style={menuItemStyle}
          hoverStyle={{ backgroundColor: rowHoverBg }}
          onSelect={() => props.onOpenLyrics(track)}
        >
          <Text style={menuItemTextStyle}>Open lyrics</Text>
        </MenuItem>

        <MenuSeparator
          style={{
            height: 1,
            marginLeft: 8,
            marginRight: 8,
            marginTop: 4,
            marginBottom: 4,
            backgroundColor: separatorColor,
          }}
        />

        <MenuItem
          disabled={!canMoveUp}
          style={{
            ...menuItemStyle,
            opacity: canMoveUp ? 1 : 0.4,
          }}
          hoverStyle={canMoveUp ? { backgroundColor: rowHoverBg } : undefined}
          onSelect={() => {
            if (canMoveUp) props.onMove(index, -1);
          }}
        >
          <Text style={menuItemTextStyle}>Move up</Text>
        </MenuItem>

        <MenuItem
          disabled={!canMoveDown}
          style={{
            ...menuItemStyle,
            opacity: canMoveDown ? 1 : 0.4,
          }}
          hoverStyle={canMoveDown ? { backgroundColor: rowHoverBg } : undefined}
          onSelect={() => {
            if (canMoveDown) props.onMove(index, 1);
          }}
        >
          <Text style={menuItemTextStyle}>Move down</Text>
        </MenuItem>

        <MenuSeparator
          style={{
            height: 1,
            marginLeft: 8,
            marginRight: 8,
            marginTop: 4,
            marginBottom: 4,
            backgroundColor: separatorColor,
          }}
        />

        <MenuItem
          destructive
          style={menuItemStyle}
          hoverStyle={{ backgroundColor: destructiveHoverBg }}
          onSelect={handleRemove}
        >
          <Text
            style={{
              fontSize: 12.5,
              fontWeight: "600",
              color: t.tokens.destructive,
            }}
          >
            Remove from queue
          </Text>
        </MenuItem>
      </ContextMenu>
    );
  };

  return (
    <View testID="queue-panel" {...panelGlass}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingLeft: 14,
          paddingRight: 12,
          paddingTop: 12,
          paddingBottom: 10,
          borderBottomWidth: 1,
          borderBottomColor: separatorColor,
        }}
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Text
            style={{
              fontSize: 13.5,
              fontWeight: "700",
              color: t.tokens.ink_active,
              letterSpacing: 0.1,
            }}
          >
            Queue
          </Text>
          <View
            style={{
              paddingLeft: 7,
              paddingRight: 7,
              paddingTop: 1,
              paddingBottom: 1,
              borderRadius: 999,
              backgroundColor: badgeBg,
            }}
          >
            <Text
              style={{
                fontSize: 10.5,
                fontWeight: "600",
                color: t.tokens.ink_middle,
              }}
            >
              {String(props.queue.length)}
            </Text>
          </View>
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          {props.onUndoRemove ? (
            <View
              testID="queue-undo-button"
              accessible
              role="button"
              accessibilityLabel="Undo remove from queue"
              style={{
                paddingLeft: 9,
                paddingRight: 9,
                paddingTop: 4,
                paddingBottom: 4,
                borderRadius: 8,
                backgroundColor: actionBg,
                borderWidth: 1,
                borderColor: separatorColor,
              }}
              hoverStyle={{ backgroundColor: actionHoverBg }}
              focusVisibleStyle={{ borderColor: t.tokens.focus }}
              onPress={props.onUndoRemove}
            >
              <Text
                style={{
                  fontSize: 11.5,
                  fontWeight: "600",
                  color: t.tokens.accent_vivid,
                }}
              >
                Undo
              </Text>
            </View>
          ) : null}

          {props.onClear && props.queue.length > 0 ? (
            <View
              testID="queue-clear-button"
              accessible
              role="button"
              accessibilityLabel="Clear queue"
              style={{
                paddingLeft: 9,
                paddingRight: 9,
                paddingTop: 4,
                paddingBottom: 4,
                borderRadius: 8,
                backgroundColor: actionBg,
                borderWidth: 1,
                borderColor: separatorColor,
              }}
              hoverStyle={{ backgroundColor: destructiveHoverBg }}
              focusVisibleStyle={{ borderColor: t.tokens.focus }}
              onPress={props.onClear}
            >
              <Text
                style={{
                  fontSize: 11.5,
                  fontWeight: "600",
                  color: t.tokens.ink_middle,
                }}
              >
                Clear
              </Text>
            </View>
          ) : null}
        </View>
      </View>

      {props.queue.length === 0 ? (
        <View
          testID="queue-empty-state"
          style={{
            flex: 1,
            alignItems: "center",
            justifyContent: "center",
            paddingLeft: 20,
            paddingRight: 20,
            paddingTop: 36,
            paddingBottom: 36,
            gap: 6,
          }}
        >
          <Text
            style={{
              fontSize: 13.5,
              fontWeight: "600",
              color: t.tokens.ink_active,
            }}
          >
            Your queue is empty
          </Text>
          <Text
            style={{
              fontSize: 12,
              color: t.tokens.ink_distant,
              textAlign: "center",
            }}
          >
            Play a track or add songs to Up Next to start listening.
          </Text>
        </View>
      ) : (
        <Scroll
          style={{
            flex: 1,
            minHeight: 0,
            paddingTop: 4,
            paddingBottom: 10,
          }}
        >
          {pinnedEntries.length > 0 ? (
            <View testID="queue-section-up-next">
              {renderSectionHeader("Up Next", pinnedEntries.length, "queue-heading-up-next")}
              {pinnedEntries.map((entry) => renderRow(entry))}
            </View>
          ) : null}

          {pinnedEntries.length > 0 && radioEntries.length > 0 ? (
            <View
              style={{
                height: 1,
                marginLeft: 12,
                marginRight: 12,
                marginTop: 6,
                marginBottom: 4,
                backgroundColor: separatorColor,
              }}
            />
          ) : null}

          {radioEntries.length > 0 ? (
            <View testID="queue-section-autoplay">
              {renderSectionHeader(
                "Autoplay Radio",
                radioEntries.length,
                "queue-heading-autoplay",
              )}
              {radioEntries.map((entry) => renderRow(entry))}
            </View>
          ) : null}
        </Scroll>
      )}
    </View>
  );
}
