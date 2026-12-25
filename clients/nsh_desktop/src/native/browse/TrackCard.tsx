import { Image, Text, View } from "nsh";
import { ContextMenu, MenuItem, MenuSeparator } from "nsh/base";
import { parseColorToRgba } from "../../kawarp_shader";
import type { YtMusicTrack } from "../../live_media";
import type { ResolvedTheme } from "../../themes";

export interface TrackCardProps {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;
  readonly title: string;
  readonly subtitle: string;
  readonly thumbnailUrl?: string;
  readonly track: YtMusicTrack | null;
  readonly onPress: () => void;
  readonly onPlayNow?: (track: YtMusicTrack) => void;
  readonly onPlayNext?: (track: YtMusicTrack) => void;
  readonly onAddToQueue?: (track: YtMusicTrack) => void;
  readonly onOpenLyrics?: (track: YtMusicTrack) => void;
}

export function TrackCard(props: TrackCardProps) {
  const {
    theme: t,
    allowAmbient,
    title,
    subtitle,
    thumbnailUrl,
    track,
    onPress,
    onPlayNow,
    onPlayNext,
    onAddToQueue,
    onOpenLyrics,
  } = props;

  const safeTitle = (title ?? "").trim() || "Untitled";
  const safeSubtitle = (subtitle ?? "").trim();
  const safeThumbnailUrl = (thumbnailUrl ?? "").trim();

  const isDark = t.polarity === "dark";
  const interactiveStates = {
    hoverStyle: {
      backgroundColor: parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.14 : 0.10),
    },
    activeStyle: {
      opacity: 0.86,
    },
    focusVisibleStyle: {
      borderWidth: 1,
      borderColor: t.tokens.focus,
    },
  };

  const menuItemStyle = {
    minHeight: 44,
    justifyContent: "center" as const,
    paddingLeft: 12,
    paddingRight: 12,
    paddingTop: 7,
    paddingBottom: 7,
  };

  const cardNode = (
    <View
      style={{
        width: 176,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: t.tokens.border,
        backgroundColor: parseColorToRgba(t.tokens.elevated, allowAmbient ? 0.34 : 0.96),
        padding: 10,
        gap: 8,
      }}
    >
      <View
        role="button"
        accessibilityLabel={safeSubtitle ? `${safeTitle}, ${safeSubtitle}` : safeTitle}
        onPress={onPress}
        {...interactiveStates}
        style={{
          borderRadius: 11,
          gap: 6,
        }}
      >
        {safeThumbnailUrl ? (
          <Image
            src={safeThumbnailUrl}
            accessibilityLabel={safeTitle}
            style={{
              width: 154,
              height: 154,
              borderRadius: 11,
              objectFit: "cover",
            }}
          />
        ) : (
          <View
            style={{
              width: 154,
              height: 154,
              borderRadius: 11,
              backgroundColor: t.tokens.ambient_primary,
            }}
          />
        )}
        <Text
          style={{
            fontSize: 13,
            fontWeight: "600",
            color: t.tokens.ink_active,
            numberOfLines: 1,
            textOverflow: "ellipsis",
          }}
        >
          {safeTitle}
        </Text>
        {safeSubtitle ? (
          <Text
            style={{
              fontSize: 11,
              color: t.tokens.ink_distant,
              numberOfLines: 1,
              textOverflow: "ellipsis",
            }}
          >
            {safeSubtitle}
          </Text>
        ) : null}
      </View>

      {track && (onPlayNow || onAddToQueue) ? (
        <View
          style={{
            flexDirection: "row",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          {onPlayNow ? (
            <View
              role="button"
              onPress={() => onPlayNow(track)}
              {...interactiveStates}
              style={{
                minHeight: 44,
                minWidth: 44,
                borderRadius: 8,
                paddingLeft: 8,
                paddingRight: 8,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text style={{ fontSize: 11, fontWeight: "600", color: t.tokens.accent_vivid }}>
                Play
              </Text>
            </View>
          ) : (
            <View />
          )}
          {onAddToQueue ? (
            <View
              role="button"
              onPress={() => onAddToQueue(track)}
              {...interactiveStates}
              style={{
                minHeight: 44,
                minWidth: 44,
                borderRadius: 8,
                borderWidth: 1,
                borderColor: t.tokens.border,
                backgroundColor: parseColorToRgba(t.tokens.surface, allowAmbient ? 0.36 : 0.9),
                paddingLeft: 10,
                paddingRight: 10,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text style={{ fontSize: 11, fontWeight: "600", color: t.tokens.ink_near }}>
                + Queue
              </Text>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );

  const hasQueueActions = Boolean(onPlayNow || onPlayNext || onAddToQueue);
  const hasAnyMenuAction = Boolean(hasQueueActions || onOpenLyrics);

  if (!track || !hasAnyMenuAction) {
    return cardNode;
  }

  return (
    <ContextMenu
      trigger={cardNode}
      popupStyle={{
        borderRadius: 12,
        borderWidth: 1,
        borderColor: t.tokens.border,
        backgroundColor: t.tokens.elevated,
        padding: 4,
        minWidth: 168,
      }}
    >
      {onPlayNow ? (
        <MenuItem onSelect={() => onPlayNow(track)} style={menuItemStyle}>
          <Text style={{ fontSize: 13, color: t.tokens.ink_active }}>Play Now</Text>
        </MenuItem>
      ) : null}
      {onPlayNext ? (
        <MenuItem onSelect={() => onPlayNext(track)} style={menuItemStyle}>
          <Text style={{ fontSize: 13, color: t.tokens.ink_active }}>Play Next</Text>
        </MenuItem>
      ) : null}
      {onAddToQueue ? (
        <MenuItem onSelect={() => onAddToQueue(track)} style={menuItemStyle}>
          <Text style={{ fontSize: 13, color: t.tokens.ink_active }}>Add to Queue</Text>
        </MenuItem>
      ) : null}
      {hasQueueActions && onOpenLyrics ? (
        <MenuSeparator
          style={{
            height: 1,
            backgroundColor: t.tokens.border,
            marginTop: 3,
            marginBottom: 3,
          }}
        />
      ) : null}
      {onOpenLyrics ? (
        <MenuItem onSelect={() => onOpenLyrics(track)} style={menuItemStyle}>
          <Text style={{ fontSize: 13, color: t.tokens.ink_active }}>Open Lyrics</Text>
        </MenuItem>
      ) : null}
    </ContextMenu>
  );
}
