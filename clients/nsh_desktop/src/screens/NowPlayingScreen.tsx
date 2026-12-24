/** @jsxImportSource ../jsx */
/**
 * Now Playing Screen:
 * - Astra's 44/56 art-lyrics split on desktop (1440x900 & 1024x700)
 * - Stacked art + transport on narrow (800x600) & mobile Android (390x844)
 * - Ambient artwork backdrop (Kawarp Tier A->E selector + reduced-motion static fallback)
 * - Live 0-200% boost & 4x oversampled -1.0 dBTP limiter GR meter
 */

import {
  ArtworkSwatch,
  Badge,
  Box,
  Button,
  HStack,
  ProgressBar,
  Text,
  VStack,
} from "../primitives";
import {
  computeLyricView,
  formatTimeMs,
  getActiveTrack,
  type AppAction,
  type AppState,
  type ViewportMetrics,
} from "../state";
import {
  LAYOUT,
  TYPOGRAPHY,
  type RenderTier,
  type ResolvedTheme,
} from "../themes";

const RENDER_TIERS: RenderTier[] = [
  "TierA:KawarpMesh",
  "TierB:FieldTexture",
  "TierC:StaticArtwork",
  "TierD:AnalyticalGradient",
  "TierE:SolidFoundation",
];

export function NowPlayingScreen(props: {
  state: AppState;
  theme: ResolvedTheme;
  metrics: ViewportMetrics;
  dispatch: (action: AppAction) => void;
}) {
  const { state, theme, metrics, dispatch } = props;
  const t = theme.tokens;
  const track = getActiveTrack(state);
  const progress = track.durationMs > 0 ? state.positionMs / track.durationMs : 0;
  const lyricView = computeLyricView(
    track,
    state.positionMs,
    state.lyricsManualScrollOffsetRatio,
    state.lyricsManualScrollMsRemaining,
  );
  const split = metrics.nowPlayingSplit;

  return (
    <Box
      testId="screen-now-playing"
      style={{
        backgroundColor: t.foundation,
        background: theme.immersiveBackdrop,
        borderColor: t.border,
        borderWidth: 1,
        borderStyle: "solid",
        borderRadius: 22,
        padding: metrics.isMobile ? 16 : 28,
        gap: 20,
      }}
    >
      {/* Top status bar: Kawarp Tier ladder & reduced-motion indicator */}
      <HStack style={{ justifyContent: "space-between", flexWrap: "wrap" }} gap={8}>
        <HStack gap={8} style={{ flexWrap: "wrap" }}>
          <Badge
            theme={theme}
            label={`Backdrop: ${theme.renderTier}`}
            tone="accent"
            testId="now-playing-tier-badge"
          />
          <Badge
            theme={theme}
            label={`Palette: ${theme.paletteId}`}
            tone="neutral"
            testId="now-playing-palette-badge"
          />
          {state.reducedMotion && (
            <Badge theme={theme} label="Reduced Motion Static Fallback" tone="warning" />
          )}
        </HStack>
        <HStack gap={6} style={{ flexWrap: "wrap" }}>
          {RENDER_TIERS.map((tier) => (
            <Button
              key={tier}
              theme={theme}
              label={tier.split(":")[0]}
              variant={state.preferredRenderTier === tier ? "primary" : "ghost"}
              testId={`tier-select-${tier.split(":")[0]}`}
              onPress={() => dispatch({ type: "SET_RENDER_TIER", tier })}
              style={{ minHeight: 28, paddingLeft: 8, paddingRight: 8 }}
            />
          ))}
        </HStack>
      </HStack>

      {state.videoWatch.lastRestoreMessage && (
        <Badge
          theme={theme}
          label={state.videoWatch.lastRestoreMessage}
          tone="ok"
          testId="video-watch-restore-badge"
        />
      )}

      {/* Astra 44/56 Split (Desktop) vs Stacked (Narrow / Android) */}
      <Box
        testId="now-playing-layout"
        data-layout-mode={split ? "split-44-56" : "stacked"}
        style={{
          display: "flex",
          flexDirection: split ? "row" : "column",
          gap: 24,
          alignItems: split ? "stretch" : "center",
        }}
      >
        {/* Left 44%: Artwork + Transport + Boost & GR */}
        <VStack
          gap={14}
          testId="now-playing-artwork-column"
          style={{
            width: split ? `${LAYOUT.nowPlayingArtworkPct}%` : "100%",
            alignItems: split ? "flex-start" : "center",
          }}
        >
          <ArtworkSwatch
            theme={theme}
            paletteId={track.paletteId}
            glyph={track.artworkGlyph}
            sizeDp={metrics.isMobile ? 220 : split ? 280 : 210}
            radiusDp={LAYOUT.artworkRadiusDp}
            testId="now-playing-artwork"
          />

          <VStack gap={4} style={{ width: "100%" }}>
            <Text theme={theme} role="active" size={TYPOGRAPHY.playerTitle.size} weight={700}>
              {track.title}
            </Text>
            <Text theme={theme} role="near" size={15}>
              {track.artist} · {track.albumTitle}
            </Text>
          </VStack>

          <VStack gap={6} style={{ width: "100%" }}>
            <ProgressBar theme={theme} ratio={progress} heightDp={8} testId="now-playing-progress" />
            <HStack style={{ justifyContent: "space-between" }}>
              <Text theme={theme} role="middle" size={12} mono>
                {formatTimeMs(state.positionMs)}
              </Text>
              <Text theme={theme} role="middle" size={12} mono>
                {formatTimeMs(track.durationMs)}
              </Text>
            </HStack>
          </VStack>

          <HStack gap={8} style={{ flexWrap: "wrap" }}>
            <Button
              theme={theme}
              label="Prev"
              variant="subtle"
              mobileTouch={metrics.isMobile}
              testId="np-prev"
              onPress={() => dispatch({ type: "PREV_TRACK" })}
            />
            <Button
              theme={theme}
              label={state.playing ? "Pause" : "Play"}
              variant="primary"
              mobileTouch={metrics.isMobile}
              testId="np-play-pause"
              onPress={() => dispatch({ type: "TOGGLE_PLAY" })}
            />
            <Button
              theme={theme}
              label="Next"
              variant="subtle"
              mobileTouch={metrics.isMobile}
              testId="np-next"
              onPress={() => dispatch({ type: "NEXT_TRACK" })}
            />
            <Button
              theme={theme}
              label="Full Lyrics"
              variant="secondary"
              mobileTouch={metrics.isMobile}
              testId="np-open-lyrics"
              onPress={() => dispatch({ type: "NAVIGATE", route: "lyrics" })}
            />
            <Button
              theme={theme}
              label="Skip Sponsor"
              variant="ghost"
              testId="np-sponsorblock-skip"
              onPress={() =>
                dispatch({
                  type: "TRIGGER_SPONSORBLOCK_SKIP",
                  skipToMs: Math.min(track.durationMs - 10_000, state.positionMs + 18_000),
                })
              }
            />
          </HStack>

          {/* Live 0-200% Boost + Limiter GR Meter */}
          <Box
            testId="np-boost-panel"
            style={{
              width: "100%",
              backgroundColor: t.surface,
              borderColor: state.volumePct > 150 ? t.status_warning : t.border,
              borderWidth: 1,
              borderStyle: "solid",
              borderRadius: 14,
              padding: 12,
              gap: 8,
            }}
          >
            <HStack style={{ justifyContent: "space-between" }}>
              <Text theme={theme} role="active" size={13} weight={600}>
                Volume Boost (0–200% · 100% detent)
              </Text>
              <Text
                theme={theme}
                role={state.volumePct > 150 ? "warning" : "accent"}
                size={13}
                weight={700}
                mono
                testId="np-volume-value"
              >
                {state.volumePct}% · Limiter GR −{state.limiterGrDb.toFixed(1)} dB
              </Text>
            </HStack>
            <ProgressBar
              theme={theme}
              ratio={state.volumePct / 200}
              tone={state.volumePct > 150 ? "warning" : "accent"}
            />
            <HStack gap={6} style={{ flexWrap: "wrap" }}>
              {[75, 100, 125, 150, 175, 200].map((pct) => (
                <Button
                  key={pct}
                  theme={theme}
                  label={`${pct}%`}
                  variant={state.volumePct === pct ? "primary" : "subtle"}
                  testId={`np-vol-${pct}`}
                  onPress={() => dispatch({ type: "SET_VOLUME", pct })}
                  style={{ minHeight: 28, paddingLeft: 8, paddingRight: 8 }}
                />
              ))}
            </HStack>
            {state.deviceSwitchNotice && (
              <Text theme={theme} role="warning" size={12} testId="np-device-switch-notice">
                {state.deviceSwitchNotice}
              </Text>
            )}
          </Box>
        </VStack>

        {/* Right 56%: Synced Whole-Word Lyrics Pane (solid 100% opacity, zero blur) */}
        <VStack
          gap={12}
          testId="now-playing-lyrics-column"
          style={{
            width: split ? `${LAYOUT.nowPlayingLyricsPct}%` : "100%",
            backgroundColor: t.surface,
            borderColor: t.border,
            borderWidth: 1,
            borderStyle: "solid",
            borderRadius: 18,
            padding: 20,
          }}
        >
          <HStack style={{ justifyContent: "space-between" }}>
            <Text theme={theme} role="middle" size={12} weight={600}>
              Synced Lyrics · 38% Anchor · Whole-Word Safe
            </Text>
            <Button
              theme={theme}
              label="Expand"
              variant="ghost"
              onPress={() => dispatch({ type: "NAVIGATE", route: "lyrics" })}
              style={{ minHeight: 28 }}
            />
          </HStack>
          <VStack gap={10}>
            {lyricView.lines.slice(0, 6).map((item) => (
              <Box
                key={item.line.id}
                testId={`np-lyric-line-${item.line.id}`}
                style={{
                  padding: 6,
                  borderRadius: 8,
                  backgroundColor: item.distance === 0 ? t.elevated : t.surface,
                  opacity: 1,
                  blurDp: 0,
                }}
              >
                <HStack gap={6} style={{ flexWrap: "wrap" }}>
                  {item.line.words.map((w, wIdx) => {
                    const isActiveWord =
                      item.distance === 0 &&
                      item.activeWordIndex !== null &&
                      wIdx <= item.activeWordIndex;
                    return (
                      <Text
                        key={`${item.line.id}-w-${wIdx}`}
                        theme={theme}
                        role={isActiveWord ? "accent" : item.inkRole}
                        size={item.distance === 0 ? 22 : 18}
                        lineHeight={item.distance === 0 ? 34 : 28}
                        weight={item.distance === 0 ? 700 : 500}
                      >
                        {w.text}
                      </Text>
                    );
                  })}
                </HStack>
              </Box>
            ))}
          </VStack>
        </VStack>
      </Box>
    </Box>
  );
}
