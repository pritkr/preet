/** @jsxImportSource ../jsx */
/**
 * Home & Explore Screen — Ambient hero card, continue listening, adaptive
 * album/playlist grid (zero horizontal desktop carousels), quick actions, Show all.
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
  getActiveTrack,
  type AppAction,
  type AppState,
  type ViewportMetrics,
} from "../state";
import { TYPOGRAPHY, type ResolvedTheme } from "../themes";

export function HomeExploreScreen(props: {
  state: AppState;
  theme: ResolvedTheme;
  metrics: ViewportMetrics;
  dispatch: (action: AppAction) => void;
}) {
  const { state, theme, metrics, dispatch } = props;
  const activeTrack = getActiveTrack(state);
  const isExplore = state.route === "explore";
  const t = theme.tokens;

  return (
    <VStack gap={24} testId={isExplore ? "screen-explore" : "screen-home"}>
      {/* Ambient Hero Card */}
      <Box
        testId="home-hero-card"
        style={{
          backgroundColor: t.surface,
          background: theme.ambientBackdrop,
          borderColor: t.border,
          borderWidth: 1,
          borderStyle: "solid",
          borderRadius: 20,
          padding: metrics.isMobile ? 16 : 26,
          flexDirection: metrics.isMobile ? "column" : "row",
          alignItems: metrics.isMobile ? "flex-start" : "center",
          justifyContent: "space-between",
          gap: 18,
        }}
      >
        <HStack gap={18}>
          <ArtworkSwatch
            theme={theme}
            paletteId={activeTrack.paletteId}
            glyph={activeTrack.artworkGlyph}
            sizeDp={metrics.isMobile ? 76 : 112}
            radiusDp={18}
          />
          <VStack gap={6}>
            <Badge
              theme={theme}
              label={isExplore ? "Explore · Local & Curated" : "Continue Listening"}
              tone="accent"
            />
            <Text theme={theme} role="active" size={TYPOGRAPHY.page.size} weight={700}>
              {activeTrack.title}
            </Text>
            <Text theme={theme} role="near" size={14}>
              {activeTrack.artist} · {activeTrack.albumTitle} ({formatTimeMs(activeTrack.durationMs)})
            </Text>
            <HStack gap={8} style={{ flexWrap: "wrap", marginTop: 6 }}>
              <Button
                theme={theme}
                label={state.playing ? "Pause Session" : "Resume Session"}
                variant="primary"
                mobileTouch={metrics.isMobile}
                testId="hero-play-toggle"
                onPress={() => dispatch({ type: "TOGGLE_PLAY" })}
              />
              <Button
                theme={theme}
                label="Open Now Playing"
                variant="secondary"
                mobileTouch={metrics.isMobile}
                testId="hero-open-now-playing"
                onPress={() => dispatch({ type: "NAVIGATE", route: "now_playing" })}
              />
              <Button
                theme={theme}
                label="Synced Lyrics"
                variant="subtle"
                mobileTouch={metrics.isMobile}
                testId="hero-open-lyrics"
                onPress={() => dispatch({ type: "NAVIGATE", route: "lyrics" })}
              />
              <Button
                theme={theme}
                label="Video Watch"
                variant="ghost"
                mobileTouch={metrics.isMobile}
                testId="hero-open-video-watch"
                onPress={() => dispatch({ type: "ENTER_VIDEO_WATCH" })}
              />
            </HStack>
          </VStack>
        </HStack>
      </Box>

      {/* Adaptive Grid Header (zero desktop horizontal carousels) */}
      <HStack style={{ justifyContent: "space-between" }}>
        <VStack gap={2}>
          <Text theme={theme} role="active" size={TYPOGRAPHY.section.size} weight={700}>
            {isExplore ? "Editorial & Local Collections" : "Your Listening Shelf"}
          </Text>
          <Text theme={theme} role="middle" size={13}>
            Adaptive {metrics.gridColumns}-column grid · Zero blur on tiles
          </Text>
        </VStack>
        <Button
          theme={theme}
          label="Show all"
          variant="subtle"
          testId="home-show-all"
          onPress={() => dispatch({ type: "NAVIGATE", route: "library" })}
        />
      </HStack>

      {/* Adaptive Album & Playlist Grid (strictly blurDp: 0 on tiles) */}
      <Box
        testId="home-adaptive-grid"
        style={{
          display: "grid",
          gridTemplateColumns: `repeat(${metrics.gridColumns}, minmax(0, 1fr))`,
          gap: 16,
        }}
      >
        {state.collections.map((col) => (
          <Box
            key={col.id}
            testId={`collection-card-${col.id}`}
            style={{
              backgroundColor: theme.glass.AlbumTile.backgroundColor,
              borderColor: t.border,
              borderWidth: 1,
              borderStyle: "solid",
              borderRadius: theme.glass.AlbumTile.radiusDp,
              padding: 14,
              gap: 10,
              backdropBlurDp: 0,
              blurDp: 0,
            }}
          >
            <ArtworkSwatch
              theme={theme}
              paletteId={col.paletteId}
              glyph={col.title.slice(0, 2).toUpperCase()}
              sizeDp={metrics.isMobile ? 96 : 124}
              radiusDp={14}
            />
            <VStack gap={2}>
              <Text theme={theme} role="active" size={15} weight={600}>
                {col.title}
              </Text>
              <Text theme={theme} role="middle" size={12}>
                {col.subtitle}
              </Text>
            </VStack>
            <HStack gap={6}>
              <Button
                theme={theme}
                label="Open"
                variant="secondary"
                testId={`open-col-${col.id}`}
                onPress={() => dispatch({ type: "OPEN_COLLECTION", collectionId: col.id })}
              />
              <Button
                theme={theme}
                label="Play"
                variant="primary"
                testId={`play-col-${col.id}`}
                onPress={() => dispatch({ type: "PLAY_COLLECTION", collectionId: col.id })}
              />
            </HStack>
          </Box>
        ))}
      </Box>

      {/* Quick Tracks Strip (zero blur rows) */}
      <VStack gap={8}>
        <Text theme={theme} role="active" size={18} weight={700}>
          Sample Local Tracks (Mixed English + Devanagari)
        </Text>
        {state.tracks.map((trk) => {
          const isCurrent = trk.id === state.currentTrackId;
          return (
            <Box
              key={trk.id}
              testId={`home-track-row-${trk.id}`}
              style={{
                backgroundColor: isCurrent ? t.elevated : t.surface,
                borderColor: isCurrent ? t.accent_vivid : t.border,
                borderWidth: 1,
                borderStyle: "solid",
                borderRadius: 10,
                padding: 10,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
                backdropBlurDp: 0,
                blurDp: 0,
              }}
            >
              <HStack gap={10}>
                <ArtworkSwatch
                  theme={theme}
                  paletteId={trk.paletteId}
                  glyph={trk.artworkGlyph}
                  sizeDp={40}
                  radiusDp={8}
                />
                <VStack gap={2}>
                  <Text
                    theme={theme}
                    role={isCurrent ? "accent" : "active"}
                    size={14}
                    weight={600}
                  >
                    {trk.title}
                  </Text>
                  <Text theme={theme} role="middle" size={12}>
                    {trk.artist} · {trk.albumTitle}
                    {trk.hasSidecarLrc ? " · .lrc" : ""}
                  </Text>
                </VStack>
              </HStack>
              <HStack gap={6}>
                <Button
                  theme={theme}
                  label={isCurrent && state.playing ? "Playing" : "Play"}
                  variant={isCurrent ? "primary" : "subtle"}
                  testId={`home-play-${trk.id}`}
                  onPress={() => dispatch({ type: "PLAY_TRACK", trackId: trk.id })}
                />
                <Button
                  theme={theme}
                  label="⋯"
                  variant="ghost"
                  testId={`home-more-${trk.id}`}
                  onPress={() =>
                    dispatch({
                      type: "OPEN_CONTEXT_MENU",
                      menu: { trackId: trk.id, anchorLabel: trk.title },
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
