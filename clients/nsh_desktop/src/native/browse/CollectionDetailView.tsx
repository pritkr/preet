import { Canvas, Image, Path2D, Text, View } from "nsh";
import { parseColorToRgba } from "../../kawarp_shader";
import type { ResolvedTheme } from "../../themes";
import { PreetIcon } from "../icons/PreetIcons";

export type CollectionDetailKind = "album" | "artist" | "playlist";

export interface CollectionTrack {
  readonly id?: string;
  readonly videoId?: string;
  readonly title: string;
  readonly artist?: string;
  readonly artistId?: string;
  readonly album?: string;
  readonly durationText?: string;
  readonly durationMs?: number;
  readonly thumbnailUrl?: string;
  readonly trackNumber?: number;
  readonly isExplicit?: boolean;
}

export interface CollectionDetail {
  readonly id: string;
  readonly kind: CollectionDetailKind;
  readonly title: string;
  readonly subtitle?: string;
  readonly artistName?: string;
  readonly artistId?: string;
  readonly year?: string | number;
  readonly trackCount?: number;
  readonly description?: string;
  readonly thumbnailUrl?: string;
  readonly tracks: readonly CollectionTrack[];
}

export interface CollectionDetailViewProps {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;
  readonly detail: CollectionDetail | null;
  readonly loading: boolean;
  readonly error?: string | null;
  readonly saved?: boolean;
  readonly activeTrackId?: string | null;
  readonly onBack: () => void;
  readonly onOpenCollection?: (id: string, kind: CollectionDetailKind) => void;
  readonly onPlayAll?: (detail: CollectionDetail) => void;
  readonly onPlayQueue?: (tracks: readonly CollectionTrack[], startIndex: number) => void;
  readonly onShuffle?: (detail: CollectionDetail) => void;
  readonly onToggleSave?: (detail: CollectionDetail, nextSaved: boolean) => void;
  readonly onToggleLike?: (track: CollectionTrack, index: number) => void;
  readonly onAddToPlaylist?: (track: CollectionTrack, index: number) => void;
  readonly onOpenArtist?: (artistName: string, artistId?: string) => void;
  readonly onPlayTrack: (track: CollectionTrack, index: number) => void;
  readonly onRetry?: () => void;
}

function isActiveTrack(track: CollectionTrack, activeTrackId?: string | null): boolean {
  const active = typeof activeTrackId === "string" ? activeTrackId.trim() : "";
  if (!active) return false;
  const videoId = typeof track.videoId === "string" ? track.videoId.trim() : "";
  const id = typeof track.id === "string" ? track.id.trim() : "";
  if (videoId || id) {
    return (videoId.length > 0 && active === videoId) || (id.length > 0 && active === id);
  }
  const title = typeof track.title === "string" ? track.title.trim() : "";
  return title.length > 0 && active === title;
}

function formatDurationMs(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "";
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function formatTotalDuration(tracks: readonly CollectionTrack[]): string {
  const totalMs = tracks.reduce(
    (sum, track) => sum + (Number.isFinite(track.durationMs) && (track.durationMs ?? 0) > 0 ? (track.durationMs ?? 0) : 0),
    0,
  );
  if (totalMs <= 0) return "";
  const totalMinutes = Math.round(totalMs / 60000);
  if (totalMinutes < 1) return "under 1 min";
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0) {
    return minutes > 0 ? `${hours} hr ${minutes} min` : `${hours} hr`;
  }
  return `${totalMinutes} min`;
}

function formatKindLabel(kind: CollectionDetailKind): string {
  switch (kind) {
    case "album":
      return "ALBUM";
    case "artist":
      return "ARTIST";
    case "playlist":
      return "PLAYLIST";
  }
}

function formatTrackCount(count: number, kind: CollectionDetailKind): string {
  if (kind === "artist") {
    return count === 1 ? "1 popular song" : `${count} popular songs`;
  }
  return count === 1 ? "1 song" : `${count} songs`;
}

function sanitizeErrorMessage(raw: string | null | undefined): string {
  const fallback = "We couldn't load this right now. Check your connection and try again.";
  if (!raw || !raw.trim()) return fallback;
  const trimmed = raw.trim();
  const hasJargon = /\b(browseId|InnerTube|innertube|HTTP|403|404|500|502|503|ERR_|TypeError|SyntaxError|stack|exception|JSON|token|SABR|PO token)\b/i.test(
    trimmed,
  );
  if (hasJargon || trimmed.length > 140) return fallback;
  return trimmed;
}

function BackChevronIcon(props: { readonly size?: number; readonly color: string }) {
  const s = props.size ?? 16;
  return (
    <Canvas
      style={{ width: s, height: s, pointerEvents: "none" }}
      draw={(cx, size) => {
        if (size.width <= 0 || size.height <= 0) return;
        cx.save();
        cx.scale(size.width / 24, size.height / 24);
        cx.strokeStyle = props.color;
        cx.lineWidth = 2;
        cx.lineCap = "round";
        cx.lineJoin = "round";
        cx.stroke(new Path2D("M 15 6 L 9 12 L 15 18"));
        cx.restore();
      }}
    />
  );
}

function HeartIcon(props: { readonly size?: number; readonly color: string; readonly filled?: boolean }) {
  const s = props.size ?? 16;
  const filled = props.filled ?? false;
  return (
    <Canvas
      style={{ width: s, height: s, pointerEvents: "none" }}
      draw={(cx, size) => {
        if (size.width <= 0 || size.height <= 0) return;
        cx.save();
        cx.scale(size.width / 24, size.height / 24);
        cx.strokeStyle = props.color;
        cx.fillStyle = props.color;
        cx.lineWidth = 1.85;
        cx.lineCap = "round";
        cx.lineJoin = "round";
        const heart = new Path2D(
          "M 12 20.4 L 10.6 19.1 C 5.6 14.6 2.5 11.8 2.5 8.3 C 2.5 5.5 4.7 3.3 7.5 3.3 C 9.1 3.3 10.6 4 12 5.4 C 13.4 4 14.9 3.3 16.5 3.3 C 19.3 3.3 21.5 5.5 21.5 8.3 C 21.5 11.8 18.4 14.6 13.4 19.1 Z",
        );
        if (filled) {
          cx.fill(heart);
        } else {
          cx.stroke(heart);
        }
        cx.restore();
      }}
    />
  );
}

export function CollectionDetailView(props: CollectionDetailViewProps) {
  const {
    theme: t,
    allowAmbient,
    detail,
    loading,
    error,
    saved = false,
    activeTrackId,
    onBack,
    onOpenCollection,
    onPlayAll,
    onPlayQueue,
    onShuffle,
    onToggleSave,
    onToggleLike,
    onAddToPlaylist,
    onOpenArtist,
    onPlayTrack,
    onRetry,
  } = props;
  void onToggleLike;
  void onAddToPlaylist;

  const isDark = t.polarity === "dark";
  const hasError = Boolean(error && error.trim().length > 0);
  const isArtist = detail?.kind === "artist";
  const tracks = detail?.tracks ?? [];
  const totalCount = detail?.trackCount && detail.trackCount > 0 ? detail.trackCount : tracks.length;
  const durationLabel = formatTotalDuration(tracks);

  const subtleHoverBg = parseColorToRgba(t.tokens.ink_active, isDark ? 0.07 : 0.05);
  const activeRowBg = parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.13 : 0.09);
  const pillSurface = parseColorToRgba(t.tokens.elevated, allowAmbient ? 0.42 : 0.92);
  const pillHover = parseColorToRgba(t.tokens.elevated, allowAmbient ? 0.62 : 0.98);
  const artworkShadow = `0 18px 42px ${parseColorToRgba(
    isDark ? t.tokens.foundation : t.tokens.ink_active,
    isDark ? 0.54 : 0.18,
  )}`;

  const backButton = (
    <View
      role="button"
      testID="collection-back-button"
      accessibilityLabel="Back"
      onPress={onBack}
      hoverStyle={{
        backgroundColor: subtleHoverBg,
      }}
      activeStyle={{
        opacity: 0.78,
      }}
      focusVisibleStyle={{
        borderWidth: 1,
        borderColor: t.tokens.focus,
      }}
      style={{
        alignSelf: "flex-start",
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        height: 32,
        paddingLeft: 8,
        paddingRight: 14,
        borderRadius: 999,
      }}
    >
      <BackChevronIcon size={16} color={t.tokens.ink_middle} />
      <Text style={{ fontSize: 13, fontWeight: "500", color: t.tokens.ink_middle }}>
        Back
      </Text>
    </View>
  );

  // Loading state (calm placeholder before data arrives)
  if (loading && !detail) {
    return (
      <View testID="collection-detail-view" style={{ gap: 28, paddingTop: 4, paddingBottom: 32 }}>
        {backButton}
        <View style={{ flexDirection: "row", gap: 32, alignItems: "flex-end", flexWrap: "wrap" }}>
          <View
            style={{
              width: 240,
              height: 240,
              borderRadius: 16,
              backgroundColor: parseColorToRgba(t.tokens.surface, allowAmbient ? 0.36 : 0.9),
            }}
          />
          <View style={{ flex: 1, minWidth: 220, gap: 14, paddingBottom: 8 }}>
            <View
              style={{
                width: 68,
                height: 12,
                borderRadius: 6,
                backgroundColor: parseColorToRgba(t.tokens.ink_distant, 0.22),
              }}
            />
            <View
              style={{
                width: "72%",
                height: 34,
                borderRadius: 8,
                backgroundColor: parseColorToRgba(t.tokens.ink_middle, 0.18),
              }}
            />
            <View
              style={{
                width: "44%",
                height: 16,
                borderRadius: 6,
                backgroundColor: parseColorToRgba(t.tokens.ink_distant, 0.18),
              }}
            />
            <Text style={{ fontSize: 13, color: t.tokens.ink_distant, marginTop: 4 }}>
              Loading songs…
            </Text>
          </View>
        </View>

        <View style={{ gap: 6 }}>
          {[0, 1, 2, 3, 4].map(() => (
            <View
              style={{
                height: 44,
                borderRadius: 10,
                paddingLeft: 12,
                paddingRight: 12,
                flexDirection: "row",
                alignItems: "center",
                gap: 16,
                backgroundColor: parseColorToRgba(t.tokens.surface, allowAmbient ? 0.2 : 0.55),
              }}
            >
              <View
                style={{
                  width: 18,
                  height: 12,
                  borderRadius: 4,
                  backgroundColor: parseColorToRgba(t.tokens.ink_distant, 0.18),
                }}
              />
              <View
                style={{
                  flex: 1,
                  height: 13,
                  borderRadius: 5,
                  backgroundColor: parseColorToRgba(t.tokens.ink_distant, 0.14),
                }}
              />
              <View
                style={{
                  width: 36,
                  height: 12,
                  borderRadius: 4,
                  backgroundColor: parseColorToRgba(t.tokens.ink_distant, 0.14),
                }}
              />
            </View>
          ))}
        </View>
      </View>
    );
  }

  // Error state (calm human copy, zero dev jargon)
  if (hasError && !detail) {
    return (
      <View testID="collection-detail-view" style={{ gap: 28, paddingTop: 4, paddingBottom: 32 }}>
        {backButton}
        <View
          style={{
            maxWidth: 460,
            paddingTop: 32,
            paddingBottom: 32,
            gap: 12,
          }}
        >
          <Text style={{ fontSize: 22, fontWeight: "700", color: t.tokens.ink_active }}>
            Unable to open this page
          </Text>
          <Text style={{ fontSize: 14, lineHeight: 21, color: t.tokens.ink_middle }}>
            {sanitizeErrorMessage(error)}
          </Text>
          <View style={{ flexDirection: "row", gap: 10, marginTop: 8 }}>
            {onRetry ? (
              <View
                role="button"
                testID="collection-retry-button"
                onPress={onRetry}
                hoverStyle={{ opacity: 0.92 }}
                activeStyle={{ opacity: 0.82 }}
                focusVisibleStyle={{ borderWidth: 2, borderColor: t.tokens.focus }}
                style={{
                  height: 38,
                  paddingLeft: 20,
                  paddingRight: 20,
                  borderRadius: 999,
                  backgroundColor: t.tokens.accent_vivid,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Text style={{ fontSize: 13, fontWeight: "600", color: t.tokens.on_accent }}>
                  Try again
                </Text>
              </View>
            ) : null}
            <View
              role="button"
              onPress={onBack}
              hoverStyle={{ backgroundColor: pillHover }}
              activeStyle={{ opacity: 0.82 }}
              focusVisibleStyle={{ borderWidth: 1, borderColor: t.tokens.focus }}
              style={{
                height: 38,
                paddingLeft: 18,
                paddingRight: 18,
                borderRadius: 999,
                borderWidth: 1,
                borderColor: t.tokens.border,
                backgroundColor: pillSurface,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text style={{ fontSize: 13, fontWeight: "600", color: t.tokens.ink_active }}>
                Go back
              </Text>
            </View>
          </View>
        </View>
      </View>
    );
  }

  // Missing / empty detail state
  if (!detail) {
    return (
      <View testID="collection-detail-view" style={{ gap: 28, paddingTop: 4, paddingBottom: 32 }}>
        {backButton}
        <View style={{ maxWidth: 420, paddingTop: 32, paddingBottom: 32, gap: 8 }}>
          <Text style={{ fontSize: 22, fontWeight: "700", color: t.tokens.ink_active }}>
            Nothing to show here
          </Text>
          <Text style={{ fontSize: 14, lineHeight: 21, color: t.tokens.ink_middle }}>
            This item isn't available anymore. Head back to discover more music.
          </Text>
        </View>
      </View>
    );
  }

  const artistLabel = detail.artistName || (detail.kind === "album" ? detail.subtitle : undefined);
  const metadataParts: string[] = [];
  if (detail.kind !== "artist" && detail.year) {
    metadataParts.push(String(detail.year));
  }
  if (totalCount > 0) {
    metadataParts.push(formatTrackCount(totalCount, detail.kind));
  }
  if (durationLabel) {
    metadataParts.push(durationLabel);
  }
  const metadataLine = metadataParts.join(" · ");
  const hasSecondarySubtitle = Boolean(
    detail.subtitle && detail.subtitle.trim() !== (artistLabel ?? "").trim(),
  );
  const safeThumbnailUrl = (detail.thumbnailUrl ?? "").trim();

  return (
    <View testID="collection-detail-view" style={{ gap: 28, paddingTop: 4, paddingBottom: 36 }}>
      {backButton}

      {/* Header */}
      <View
        testID="collection-header"
        style={{
          flexDirection: "row",
          gap: 32,
          alignItems: "flex-end",
          flexWrap: "wrap",
        }}
      >
        {safeThumbnailUrl ? (
          <Image
            src={safeThumbnailUrl}
            accessibilityLabel={detail.title}
            style={{
              width: 240,
              height: 240,
              borderRadius: isArtist ? 120 : 16,
              objectFit: "cover",
              boxShadow: artworkShadow,
            }}
          />
        ) : (
          <View
            style={{
              width: 240,
              height: 240,
              borderRadius: isArtist ? 120 : 16,
              backgroundColor: parseColorToRgba(t.tokens.ambient_primary, 0.36),
              borderWidth: 1,
              borderColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.08 : 0.06),
              alignItems: "center",
              justifyContent: "center",
              boxShadow: artworkShadow,
            }}
          >
            <Text style={{ fontSize: 56, fontWeight: "700", color: t.tokens.ink_active }}>
              {detail.title.trim().slice(0, 1).toUpperCase() || "♪"}
            </Text>
          </View>
        )}

        <View style={{ flex: 1, minWidth: 260, gap: 10, paddingBottom: 4 }}>
          <Text
            style={{
              fontSize: 11,
              fontWeight: "700",
              letterSpacing: 1.4,
              color: t.tokens.ink_distant,
            }}
          >
            {formatKindLabel(detail.kind)}
          </Text>

          <Text
            style={{
              fontSize: 34,
              fontWeight: "800",
              lineHeight: 40,
              letterSpacing: -0.6,
              color: t.tokens.ink_active,
              numberOfLines: 2,
              textOverflow: "ellipsis",
            }}
          >
            {detail.title}
          </Text>

          {artistLabel ? (
            (onOpenArtist || onOpenCollection) && !isArtist ? (
              <View
                role="button"
                testID="collection-artist-link"
                onPress={() => {
                  if (onOpenArtist) {
                    onOpenArtist(artistLabel, detail.artistId);
                  } else if (onOpenCollection && detail.artistId) {
                    onOpenCollection(detail.artistId, "artist");
                  }
                }}
                hoverStyle={{ opacity: 0.78 }}
                activeStyle={{ opacity: 0.64 }}
                focusVisibleStyle={{ borderWidth: 1, borderColor: t.tokens.focus, borderRadius: 4 }}
                style={{ alignSelf: "flex-start" }}
              >
                <Text style={{ fontSize: 17, fontWeight: "600", color: t.tokens.accent_vivid }}>
                  {artistLabel}
                </Text>
              </View>
            ) : (
              <Text style={{ fontSize: 17, fontWeight: "600", color: t.tokens.ink_near }}>
                {artistLabel}
              </Text>
            )
          ) : null}

          {metadataLine || hasSecondarySubtitle ? (
            <Text
              style={{
                fontSize: 13,
                fontWeight: "500",
                color: t.tokens.ink_middle,
                numberOfLines: 1,
                textOverflow: "ellipsis",
              }}
            >
              {hasSecondarySubtitle && metadataLine
                ? `${detail.subtitle} · ${metadataLine}`
                : metadataLine || detail.subtitle}
            </Text>
          ) : null}

          {detail.description && detail.description.trim().length > 0 ? (
            <Text
              style={{
                fontSize: 13,
                lineHeight: 19,
                color: t.tokens.ink_distant,
                maxWidth: 560,
                numberOfLines: 2,
                textOverflow: "ellipsis",
              }}
            >
              {detail.description.trim()}
            </Text>
          ) : null}

          {/* Action Row */}
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 10,
              marginTop: 8,
              flexWrap: "wrap",
            }}
          >
            <View
              role="button"
              testID="collection-play-button"
              onPress={() => {
                if (tracks.length === 0) return;
                if (onPlayAll) {
                  onPlayAll(detail);
                } else if (onPlayQueue) {
                  onPlayQueue(tracks, 0);
                } else {
                  onPlayTrack(tracks[0], 0);
                }
              }}
              hoverStyle={tracks.length > 0 ? { opacity: 0.9 } : undefined}
              activeStyle={tracks.length > 0 ? { opacity: 0.8 } : undefined}
              focusVisibleStyle={{ borderWidth: 2, borderColor: t.tokens.focus }}
              style={{
                height: 40,
                paddingLeft: 20,
                paddingRight: 22,
                borderRadius: 999,
                backgroundColor: t.tokens.accent_vivid,
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
                opacity: tracks.length > 0 ? 1 : 0.45,
              }}
            >
              <PreetIcon name="play" size={16} color={t.tokens.on_accent} filled />
              <Text style={{ fontSize: 14, fontWeight: "700", color: t.tokens.on_accent }}>
                Play
              </Text>
            </View>

            {onShuffle ? (
              <View
                role="button"
                testID="collection-shuffle-button"
                onPress={() => {
                  if (tracks.length === 0) return;
                  onShuffle(detail);
                }}
                hoverStyle={tracks.length > 0 ? { backgroundColor: pillHover } : undefined}
                activeStyle={tracks.length > 0 ? { opacity: 0.82 } : undefined}
                focusVisibleStyle={{ borderWidth: 1, borderColor: t.tokens.focus }}
                style={{
                  height: 40,
                  paddingLeft: 16,
                  paddingRight: 18,
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.14 : 0.12),
                  backgroundColor: pillSurface,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  opacity: tracks.length > 0 ? 1 : 0.45,
                }}
              >
                <PreetIcon name="shuffle" size={15} color={t.tokens.ink_active} />
                <Text style={{ fontSize: 13, fontWeight: "600", color: t.tokens.ink_active }}>
                  Shuffle
                </Text>
              </View>
            ) : null}

            {onToggleSave ? (
              <View
                role="button"
                testID="collection-save-button"
                accessibilityLabel={saved ? "Saved to library" : "Save to library"}
                onPress={() => onToggleSave(detail, !saved)}
                hoverStyle={{
                  backgroundColor: saved
                    ? parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.22 : 0.15)
                    : pillHover,
                }}
                activeStyle={{ opacity: 0.8 }}
                focusVisibleStyle={{ borderWidth: 1, borderColor: t.tokens.focus }}
                style={{
                  height: 40,
                  paddingLeft: 16,
                  paddingRight: 18,
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: saved
                    ? parseColorToRgba(t.tokens.accent_vivid, 0.48)
                    : parseColorToRgba(t.tokens.ink_active, isDark ? 0.14 : 0.12),
                  backgroundColor: saved
                    ? parseColorToRgba(t.tokens.accent_vivid, isDark ? 0.16 : 0.10)
                    : pillSurface,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 7,
                }}
              >
                {saved ? (
                  <PreetIcon name="check" size={15} color={t.tokens.accent_vivid} />
                ) : (
                  <HeartIcon size={15} color={t.tokens.ink_active} />
                )}
                <Text
                  style={{
                    fontSize: 13,
                    fontWeight: "600",
                    color: saved ? t.tokens.accent_vivid : t.tokens.ink_active,
                  }}
                >
                  {saved ? "Saved" : "Save"}
                </Text>
              </View>
            ) : null}
          </View>
        </View>
      </View>

      {/* Non-blocking inline error banner if a refresh failed while showing cached detail */}
      {hasError ? (
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            borderRadius: 12,
            paddingLeft: 14,
            paddingRight: 14,
            paddingTop: 10,
            paddingBottom: 10,
            backgroundColor: parseColorToRgba(t.tokens.destructive, isDark ? 0.14 : 0.08),
          }}
        >
          <Text style={{ flex: 1, fontSize: 13, color: t.tokens.destructive }}>
            {sanitizeErrorMessage(error)}
          </Text>
          {onRetry ? (
            <View
              role="button"
              onPress={onRetry}
              hoverStyle={{ opacity: 0.8 }}
              activeStyle={{ opacity: 0.65 }}
              style={{
                paddingLeft: 10,
                paddingRight: 10,
                paddingTop: 4,
                paddingBottom: 4,
                borderRadius: 8,
              }}
            >
              <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_active }}>
                Retry
              </Text>
            </View>
          ) : null}
        </View>
      ) : null}

      {/* Tracklist (zero blur inside rows) */}
      <View testID="collection-tracklist" style={{ gap: 2 }}>
        {isArtist && tracks.length > 0 ? (
          <Text
            style={{
              fontSize: 18,
              fontWeight: "700",
              color: t.tokens.ink_active,
              marginBottom: 8,
              paddingLeft: 12,
            }}
          >
            Top songs
          </Text>
        ) : null}

        {tracks.length === 0 ? (
          <View
            style={{
              paddingTop: 28,
              paddingBottom: 28,
              paddingLeft: 12,
              paddingRight: 12,
              gap: 6,
            }}
          >
            <Text style={{ fontSize: 15, fontWeight: "600", color: t.tokens.ink_near }}>
              No songs listed yet
            </Text>
            <Text style={{ fontSize: 13, color: t.tokens.ink_distant }}>
              Songs will appear here as soon as they're available.
            </Text>
          </View>
        ) : (
          tracks.map((track, index) => {
            const isCurrent = isActiveTrack(track, activeTrackId);
            const trackNum = track.trackNumber && track.trackNumber > 0 ? track.trackNumber : index + 1;
            const durationText =
              track.durationText && track.durationText.trim().length > 0
                ? track.durationText.trim()
                : formatDurationMs(track.durationMs ?? 0);
            const showSubtitle =
              detail.kind === "playlist" ||
              detail.kind === "artist" ||
              Boolean(track.artist && artistLabel && track.artist.trim() !== artistLabel.trim());

            return (
              <View
                role="button"
                testID={`collection-track-row-${index}`}
                accessibilityLabel={
                  track.artist ? `Play ${track.title} by ${track.artist}` : `Play ${track.title}`
                }
                onPress={() => onPlayTrack(track, index)}
                hoverStyle={{
                  backgroundColor: isCurrent ? activeRowBg : subtleHoverBg,
                }}
                activeStyle={{
                  opacity: 0.82,
                }}
                focusVisibleStyle={{
                  borderWidth: 1,
                  borderColor: t.tokens.focus,
                }}
                style={{
                  minHeight: 44,
                  borderRadius: 10,
                  paddingLeft: 12,
                  paddingRight: 14,
                  paddingTop: 8,
                  paddingBottom: 8,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 14,
                  backgroundColor: isCurrent ? activeRowBg : "transparent",
                }}
              >
                <View
                  style={{
                    width: 28,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  {isCurrent ? (
                    <PreetIcon name="play" size={13} color={t.tokens.accent_vivid} filled />
                  ) : (
                    <Text
                      style={{
                        fontSize: 13,
                        fontWeight: "500",
                        color: t.tokens.ink_distant,
                      }}
                    >
                      {trackNum}
                    </Text>
                  )}
                </View>

                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <Text
                    style={{
                      fontSize: 14,
                      fontWeight: isCurrent ? "700" : "500",
                      color: isCurrent ? t.tokens.accent_vivid : t.tokens.ink_active,
                      numberOfLines: 1,
                      textOverflow: "ellipsis",
                    }}
                  >
                    {track.title}
                  </Text>
                  {showSubtitle && (track.artist || track.album) ? (
                    <Text
                      style={{
                        fontSize: 12,
                        color: t.tokens.ink_middle,
                        numberOfLines: 1,
                        textOverflow: "ellipsis",
                      }}
                    >
                      {[track.artist, detail.kind === "playlist" ? track.album : undefined]
                        .filter(Boolean)
                        .join(" · ")}
                    </Text>
                  ) : null}
                </View>

                {durationText ? (
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: "500",
                      color: isCurrent ? t.tokens.accent_vivid : t.tokens.ink_distant,
                    }}
                  >
                    {durationText}
                  </Text>
                ) : null}
              </View>
            );
          })
        )}
      </View>
    </View>
  );
}
