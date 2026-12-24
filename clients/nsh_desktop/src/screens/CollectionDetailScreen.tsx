/** @jsxImportSource ../jsx */
/**
 * Track Collection / Album / Playlist Detail Screen:
 * Header with artwork + total duration + Play/Shuffle, active row highlight,
 * zero-blur virtual rows, and persistent ⋯ button opening the anchored context popover.
 */

import {
  ArtworkSwatch,
  Badge,
  Box,
  Button,
  HStack,
  Text,
  VStack,
} from "../primitives";
import {
  formatTimeMs,
  type AppAction,
  type AppState,
  type ViewportMetrics,
} from "../state";
import { TYPOGRAPHY, type ResolvedTheme } from "../themes";

export function CollectionDetailScreen(props: {
  state: AppState;
  theme: ResolvedTheme;
  metrics: ViewportMetrics;
  dispatch: (action: AppAction) => void;
}) {
  const { state, theme, metrics, dispatch } = props;
  const t = theme.tokens;
  const collection =
    state.collections.find((c) => c.id === state.selectedCollectionId) ??
    state.collections[0];
  const tracks = collection.trackIds
    .map((id) => state.tracks.find((trk) => trk.id === id))
    .filter((x): x is NonNullable<typeof x> => Boolean(x));
  const totalDurationMs = tracks.reduce((sum, trk) => sum + trk.durationMs, 0);

  return (
    <VStack gap={20} testId="screen-collection">
      <HStack gap={18} style={{ flexWrap: "wrap", alignItems: "flex-end" }}>
        <ArtworkSwatch
          theme={theme}
          paletteId={collection.paletteId}
          glyph={collection.title.slice(0, 2).toUpperCase()}
          sizeDp={metrics.isMobile ? 120 : 164}
          radiusDp={18}
        />
        <VStack gap={6} style={{ flex: 1 }}>
          <Badge theme={theme} label={collection.kind.toUpperCase()} tone="accent" />
          <Text theme={theme} role="active" size={TYPOGRAPHY.collection.size} weight={700}>
            {collection.title}
          </Text>
          <Text theme={theme} role="near" size={14}>
            {collection.subtitle} · {tracks.length} tracks · {formatTimeMs(totalDurationMs)}
          </Text>
          <HStack gap={10} style={{ marginTop: 8 }}>
            <Button
              theme={theme}
              label="Play"
              variant="primary"
              mobileTouch={metrics.isMobile}
              testId="collection-play-all"
              onPress={() =>
                dispatch({ type: "PLAY_COLLECTION", collectionId: collection.id, shuffle: false })
              }
            />
            <Button
              theme={theme}
              label="Shuffle"
              variant="secondary"
              mobileTouch={metrics.isMobile}
              testId="collection-shuffle-all"
              onPress={() =>
                dispatch({ type: "PLAY_COLLECTION", collectionId: collection.id, shuffle: true })
              }
            />
            <Button
              theme={theme}
              label="Back to Library"
              variant="ghost"
              onPress={() => dispatch({ type: "NAVIGATE", route: "library" })}
            />
          </HStack>
        </VStack>
      </HStack>

      <VStack gap={6} testId="collection-track-list">
        {tracks.map((trk, idx) => {
          const active = trk.id === state.currentTrackId;
          return (
            <Box
              key={trk.id}
              testId={`collection-row-${trk.id}`}
              style={{
                backgroundColor: active ? t.elevated : t.surface,
                borderColor: active ? t.accent_vivid : t.border,
                borderWidth: 1,
                borderStyle: "solid",
                borderRadius: 10,
                padding: 12,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
                backdropBlurDp: 0,
                blurDp: 0,
              }}
            >
              <HStack gap={12}>
                <Text theme={theme} role={active ? "accent" : "distant"} size={13} mono>
                  {String(idx + 1).padStart(2, "0")}
                </Text>
                <VStack gap={2}>
                  <Text theme={theme} role={active ? "accent" : "active"} size={14} weight={600}>
                    {trk.title}
                  </Text>
                  <Text theme={theme} role="middle" size={12}>
                    {trk.artist}
                    {trk.hasSidecarLrc ? " · Synced .lrc" : ""}
                  </Text>
                </VStack>
              </HStack>
              <HStack gap={8}>
                <Text theme={theme} role="middle" size={12} mono>
                  {formatTimeMs(trk.durationMs)}
                </Text>
                <Button
                  theme={theme}
                  label={active ? "Active" : "Play"}
                  variant={active ? "primary" : "subtle"}
                  testId={`collection-play-${trk.id}`}
                  onPress={() => dispatch({ type: "PLAY_TRACK", trackId: trk.id })}
                />
                <Button
                  theme={theme}
                  label="⋯"
                  variant="ghost"
                  testId={`collection-more-${trk.id}`}
                  onPress={() =>
                    dispatch({
                      type: "OPEN_CONTEXT_MENU",
                      menu: {
                        trackId: trk.id,
                        collectionId: collection.id,
                        anchorLabel: trk.title,
                      },
                    })
                  }
                />
              </HStack>
            </Box>
          );
        })}
      </VStack>
    </VStack>
  );
}
