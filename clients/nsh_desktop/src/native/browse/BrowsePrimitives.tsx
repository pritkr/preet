import { Image, Scroll, Text, View } from "nsh";
import { ContextMenu, MenuItem, MenuSeparator } from "nsh/base";
import { parseColorToRgba } from "../../kawarp_shader";
import type { YtMusicTrack } from "../../live_media";
import type { ResolvedTheme } from "../../themes";

export function createBrowseStyles(t: ResolvedTheme, allowAmbient: boolean) {
  const isDark = t.polarity === "dark";
  return {
    isDark,
    surfaceBg: parseColorToRgba(t.tokens.surface, allowAmbient ? 0.36 : 0.96),
    elevatedBg: parseColorToRgba(t.tokens.elevated, allowAmbient ? 0.42 : 0.96),
    interactiveStates: {
      hoverStyle: {
        backgroundColor: parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.14 : 0.10),
      },
      activeStyle: { opacity: 0.86 },
      focusVisibleStyle: { borderWidth: 1, borderColor: t.tokens.focus },
    },
    accentButtonStates: {
      hoverStyle: { opacity: 0.92 },
      activeStyle: { opacity: 0.82 },
      focusVisibleStyle: { borderWidth: 2, borderColor: t.tokens.focus },
    },
    dangerButtonStates: {
      hoverStyle: {
        backgroundColor: parseColorToRgba(t.tokens.destructive, isDark ? 0.22 : 0.14),
      },
      activeStyle: { opacity: 0.84 },
      focusVisibleStyle: { borderWidth: 1, borderColor: t.tokens.focus },
    },
    menuPopupStyle: {
      borderRadius: 12,
      borderWidth: 1,
      borderColor: t.tokens.border,
      backgroundColor: t.tokens.elevated,
      padding: 4,
      minWidth: 168,
    },
    menuItemStyle: {
      minHeight: 40,
      justifyContent: "center" as const,
      paddingLeft: 12,
      paddingRight: 12,
      paddingTop: 6,
      paddingBottom: 6,
    },
  };
}

export interface SectionHeaderProps {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;
  readonly title: string;
  readonly subtitle?: string;
  readonly showAllLabel?: string;
  readonly onShowAll?: () => void;
}

export function SectionHeader(props: SectionHeaderProps) {
  const { theme: t, allowAmbient, title, subtitle, showAllLabel = "Show all", onShowAll } = props;
  const s = createBrowseStyles(t, allowAmbient);
  return (
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text
          style={{
            fontSize: 16,
            fontWeight: "700",
            color: t.tokens.ink_active,
            numberOfLines: 1,
            textOverflow: "ellipsis",
          }}
        >
          {title}
        </Text>
        {subtitle ? (
          <Text
            style={{
              fontSize: 12,
              color: t.tokens.ink_distant,
              numberOfLines: 1,
              textOverflow: "ellipsis",
            }}
          >
            {subtitle}
          </Text>
        ) : null}
      </View>
      {onShowAll ? (
        <View
          role="button"
          onPress={onShowAll}
          {...s.interactiveStates}
          style={{
            borderRadius: 8,
            borderWidth: 1,
            borderColor: t.tokens.border,
            backgroundColor: s.elevatedBg,
            paddingLeft: 10,
            paddingRight: 10,
            paddingTop: 5,
            paddingBottom: 5,
          }}
        >
          <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_near }}>
            {showAllLabel}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

export interface ArtworkGridProps {
  readonly horizontal?: boolean;
  readonly gap?: number;
  readonly children: unknown;
}

export function ArtworkGrid(props: ArtworkGridProps) {
  const { horizontal = false, gap = 12, children } = props;
  if (horizontal) {
    return (
      <Scroll horizontal style={{ width: "100%" }}>
        <View style={{ flexDirection: "row", gap }}>{children as never}</View>
      </Scroll>
    );
  }
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap }}>
      {children as never}
    </View>
  );
}

export interface TrackRowProps {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;
  readonly track: YtMusicTrack;
  readonly isCurrent?: boolean;
  readonly isLiked?: boolean;
  readonly ownership?: "local" | "remote";
  readonly onPlay: (track: YtMusicTrack) => void;
  readonly onQueueNext?: (track: YtMusicTrack) => void;
  readonly onAddToQueue?: (track: YtMusicTrack) => void;
  readonly onToggleLike?: (track: YtMusicTrack) => void;
  readonly onOpenLyrics?: (track: YtMusicTrack) => void;
}

export function TrackRow(props: TrackRowProps) {
  const {
    theme: t,
    allowAmbient,
    track: tr,
    isCurrent = false,
    isLiked = false,
    ownership,
    onPlay,
    onQueueNext,
    onAddToQueue,
    onToggleLike,
    onOpenLyrics,
  } = props;
  const s = createBrowseStyles(t, allowAmbient);

  const rowNode = (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: isCurrent ? t.tokens.accent_vivid : t.tokens.border,
        backgroundColor: isCurrent
          ? parseColorToRgba(t.tokens.accent_vivid, 0.18)
          : s.surfaceBg,
        padding: 10,
      }}
    >
      <View
        role="button"
        accessibilityLabel={`${tr.title}, ${tr.artist}`}
        onPress={() => onPlay(tr)}
        {...s.interactiveStates}
        style={{
          flex: 1,
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
          borderRadius: 8,
        }}
      >
        {tr.thumbnailUrl ? (
          <Image
            src={tr.thumbnailUrl}
            accessibilityLabel={tr.title}
            style={{ width: 44, height: 44, borderRadius: 8, objectFit: "cover" }}
          />
        ) : (
          <View
            style={{
              width: 44,
              height: 44,
              borderRadius: 8,
              backgroundColor: t.tokens.ambient_primary,
            }}
          />
        )}
        <View style={{ flex: 1, gap: 2 }}>
          <Text
            style={{
              fontSize: 14,
              fontWeight: "600",
              color: isCurrent ? t.tokens.accent_vivid : t.tokens.ink_active,
              numberOfLines: 1,
              textOverflow: "ellipsis",
            }}
          >
            {isCurrent ? `● ${tr.title}` : tr.title}
          </Text>
          <Text
            style={{
              fontSize: 12,
              color: t.tokens.ink_middle,
              numberOfLines: 1,
              textOverflow: "ellipsis",
            }}
          >
            {tr.artist}
            {tr.album ? ` · ${tr.album}` : ""}
          </Text>
        </View>
        {ownership ? (
          <View
            style={{
              borderRadius: 6,
              borderWidth: 1,
              borderColor: t.tokens.border,
              backgroundColor: s.elevatedBg,
              paddingLeft: 6,
              paddingRight: 6,
              paddingTop: 2,
              paddingBottom: 2,
            }}
          >
            <Text style={{ fontSize: 10, fontWeight: "600", color: t.tokens.ink_distant }}>
              {ownership === "local" ? "Local" : "Remote"}
            </Text>
          </View>
        ) : null}
        <Text style={{ fontSize: 12, color: t.tokens.ink_distant }}>
          {tr.durationText || "Play"}
        </Text>
      </View>

      {onToggleLike ? (
        <View
          role="button"
          accessibilityLabel={isLiked ? `Unlike ${tr.title}` : `Like ${tr.title}`}
          onPress={() => onToggleLike(tr)}
          {...s.interactiveStates}
          style={{
            borderRadius: 8,
            borderWidth: 1,
            borderColor: isLiked ? t.tokens.accent_vivid : t.tokens.border,
            backgroundColor: isLiked
              ? parseColorToRgba(t.tokens.accent_vivid, 0.14)
              : s.elevatedBg,
            paddingLeft: 8,
            paddingRight: 8,
            paddingTop: 5,
            paddingBottom: 5,
          }}
        >
          <Text
            style={{
              fontSize: 11,
              fontWeight: "600",
              color: isLiked ? t.tokens.accent_vivid : t.tokens.ink_near,
            }}
          >
            {isLiked ? "Liked" : "Like"}
          </Text>
        </View>
      ) : null}

      {onQueueNext ? (
        <View
          role="button"
          accessibilityLabel={`Play ${tr.title} next`}
          onPress={() => onQueueNext(tr)}
          {...s.interactiveStates}
          style={{
            borderRadius: 8,
            borderWidth: 1,
            borderColor: t.tokens.border,
            backgroundColor: s.elevatedBg,
            paddingLeft: 8,
            paddingRight: 8,
            paddingTop: 5,
            paddingBottom: 5,
          }}
        >
          <Text style={{ fontSize: 11, fontWeight: "600", color: t.tokens.ink_near }}>
            Next
          </Text>
        </View>
      ) : null}

      {onAddToQueue ? (
        <View
          role="button"
          accessibilityLabel={`Add ${tr.title} to queue`}
          onPress={() => onAddToQueue(tr)}
          {...s.interactiveStates}
          style={{
            borderRadius: 8,
            borderWidth: 1,
            borderColor: t.tokens.border,
            backgroundColor: s.elevatedBg,
            paddingLeft: 9,
            paddingRight: 9,
            paddingTop: 5,
            paddingBottom: 5,
          }}
        >
          <Text style={{ fontSize: 11, fontWeight: "600", color: t.tokens.ink_near }}>
            + Queue
          </Text>
        </View>
      ) : null}
    </View>
  );

  return (
    <ContextMenu trigger={rowNode} popupStyle={s.menuPopupStyle}>
      <MenuItem onSelect={() => onPlay(tr)} style={s.menuItemStyle}>
        <Text style={{ fontSize: 13, color: t.tokens.ink_active }}>Play Now</Text>
      </MenuItem>
      {onQueueNext ? (
        <MenuItem onSelect={() => onQueueNext(tr)} style={s.menuItemStyle}>
          <Text style={{ fontSize: 13, color: t.tokens.ink_active }}>Play Next</Text>
        </MenuItem>
      ) : null}
      {onAddToQueue ? (
        <MenuItem onSelect={() => onAddToQueue(tr)} style={s.menuItemStyle}>
          <Text style={{ fontSize: 13, color: t.tokens.ink_active }}>Add to Queue</Text>
        </MenuItem>
      ) : null}
      {onToggleLike ? (
        <MenuItem onSelect={() => onToggleLike(tr)} style={s.menuItemStyle}>
          <Text style={{ fontSize: 13, color: t.tokens.ink_active }}>
            {isLiked ? "Remove Like" : "Like Track"}
          </Text>
        </MenuItem>
      ) : null}
      {onOpenLyrics ? (
        <MenuSeparator
          style={{ height: 1, backgroundColor: t.tokens.border, marginTop: 3, marginBottom: 3 }}
        />
      ) : null}
      {onOpenLyrics ? (
        <MenuItem onSelect={() => onOpenLyrics(tr)} style={s.menuItemStyle}>
          <Text style={{ fontSize: 13, color: t.tokens.ink_active }}>Open Lyrics</Text>
        </MenuItem>
      ) : null}
    </ContextMenu>
  );
}

export interface BrowseStateProps {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;
  readonly kind: "empty" | "error";
  readonly title: string;
  readonly message?: string;
  readonly actionLabel?: string;
  readonly onAction?: () => void;
  readonly testID?: string;
}

export function BrowseState(props: BrowseStateProps) {
  const { theme: t, allowAmbient, kind, title, message, actionLabel, onAction, testID } = props;
  const s = createBrowseStyles(t, allowAmbient);
  const isError = kind === "error";
  return (
    <View
      testID={testID}
      style={{
        borderRadius: 16,
        borderWidth: 1,
        borderColor: isError ? parseColorToRgba(t.tokens.destructive, 0.45) : t.tokens.border,
        backgroundColor: s.surfaceBg,
        padding: 24,
        alignItems: "center",
        gap: 8,
      }}
    >
      <Text
        style={{
          fontSize: 15,
          fontWeight: "600",
          color: isError ? t.tokens.destructive : t.tokens.ink_active,
          textAlign: "center",
        }}
      >
        {title}
      </Text>
      {message ? (
        <Text
          style={{
            fontSize: 12,
            color: t.tokens.ink_distant,
            textAlign: "center",
            maxWidth: 420,
          }}
        >
          {message}
        </Text>
      ) : null}
      {actionLabel && onAction ? (
        <View
          role="button"
          onPress={onAction}
          {...s.interactiveStates}
          style={{
            marginTop: 4,
            borderRadius: 10,
            borderWidth: 1,
            borderColor: t.tokens.border,
            backgroundColor: s.elevatedBg,
            paddingLeft: 14,
            paddingRight: 14,
            paddingTop: 7,
            paddingBottom: 7,
          }}
        >
          <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_active }}>
            {actionLabel}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

export interface BrowseSkeletonProps {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;
  readonly cards?: number;
  readonly rows?: number;
  readonly testID?: string;
}

export function BrowseSkeleton(props: BrowseSkeletonProps) {
  const { theme: t, allowAmbient, cards = 4, rows = 3, testID } = props;
  const s = createBrowseStyles(t, allowAmbient);
  const blockBg = parseColorToRgba(t.tokens.border, s.isDark ? 0.45 : 0.65);
  return (
    <View testID={testID} style={{ gap: 16 }}>
      {cards > 0 ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
          {Array.from({ length: cards }).map((_, idx) => (
            <View
              accessibilityLabel={`Loading item ${idx + 1}`}
              style={{
                width: 176,
                borderRadius: 16,
                borderWidth: 1,
                borderColor: t.tokens.border,
                backgroundColor: s.surfaceBg,
                padding: 10,
                gap: 8,
              }}
            >
              <View style={{ width: 154, height: 154, borderRadius: 11, backgroundColor: blockBg }} />
              <View style={{ width: 118, height: 12, borderRadius: 6, backgroundColor: blockBg }} />
              <View style={{ width: 82, height: 10, borderRadius: 5, backgroundColor: blockBg }} />
            </View>
          ))}
        </View>
      ) : null}
      {rows > 0 ? (
        <View style={{ gap: 8 }}>
          {Array.from({ length: rows }).map((_, idx) => (
            <View
              accessibilityLabel={`Loading row ${idx + 1}`}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 12,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: t.tokens.border,
                backgroundColor: s.surfaceBg,
                padding: 10,
              }}
            >
              <View style={{ width: 44, height: 44, borderRadius: 8, backgroundColor: blockBg }} />
              <View style={{ flex: 1, gap: 6 }}>
                <View style={{ width: 180, height: 12, borderRadius: 6, backgroundColor: blockBg }} />
                <View style={{ width: 120, height: 10, borderRadius: 5, backgroundColor: blockBg }} />
              </View>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}
