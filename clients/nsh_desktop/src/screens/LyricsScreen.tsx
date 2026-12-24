/** @jsxImportSource ../jsx */
/**
 * Full Synced Lyrics Screen:
 * - Mixed English + Hindi/Devanagari whole-word highlighting (ZERO character slicing)
 * - Solid 100%-opacity InkRamp (opacity: 1, blurDp: 0, >=4.5:1 worst-case contrast)
 * - >=1.45x line-height for Devanagari ascender/descender safety
 * - 38% anchor, 5s manual-scroll hysteresis, floating "Resume sync" CTA, tap-line-to-seek
 */

import { Badge, Box, Button, HStack, Text, VStack } from "../primitives";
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
  verifySolidInkContrast,
  type ResolvedTheme,
} from "../themes";

export function LyricsScreen(props: {
  state: AppState;
  theme: ResolvedTheme;
  metrics: ViewportMetrics;
  dispatch: (action: AppAction) => void;
}) {
  const { state, theme, metrics, dispatch } = props;
  const t = theme.tokens;
  const track = getActiveTrack(state);
  const view = computeLyricView(
    track,
    state.positionMs,
    state.lyricsManualScrollOffsetRatio,
    state.lyricsManualScrollMsRemaining,
  );
  const contrast = verifySolidInkContrast(t);
  const fontSize = metrics.isMobile
    ? TYPOGRAPHY.lyricsMobile.size
    : TYPOGRAPHY.lyricsDesktop.size;
  const lineHeight = metrics.isMobile
    ? TYPOGRAPHY.lyricsMobile.lineHeight
    : TYPOGRAPHY.lyricsDesktop.lineHeight;

  return (
    <VStack
      gap={18}
      testId="screen-lyrics"
      style={{
        backgroundColor: t.foundation,
        background: theme.immersiveBackdrop,
        borderColor: t.border,
        borderWidth: 1,
        borderStyle: "solid",
        borderRadius: 22,
        padding: metrics.isMobile ? 16 : 28,
      }}
    >
      <HStack style={{ justifyContent: "space-between", flexWrap: "wrap" }} gap={10}>
        <VStack gap={4}>
          <Text theme={theme} role="active" size={24} weight={700}>
            {track.title}
          </Text>
          <Text theme={theme} role="near" size={14}>
            {track.artist} · {formatTimeMs(state.positionMs)} / {formatTimeMs(track.durationMs)}
          </Text>
        </VStack>

        <HStack gap={8} style={{ flexWrap: "wrap" }}>
          <Badge
            theme={theme}
            label={`Anchor ${Math.round(LAYOUT.lyricsAnchorRatio * 100)}%`}
            tone="accent"
          />
          <Badge
            theme={theme}
            label={`Solid Ink Min ${contrast.distant}:1`}
            tone={contrast.ok ? "ok" : "warning"}
            testId="lyrics-contrast-badge"
          />
          <Button
            theme={theme}
            label={state.lyricsShowTranslation ? "Hide Translation" : "Show Translation"}
            variant="subtle"
            testId="lyrics-toggle-translation"
            onPress={() => dispatch({ type: "LYRICS_TOGGLE_TRANSLATION" })}
          />
          <Button
            theme={theme}
            label="Simulate Manual Scroll"
            variant="ghost"
            testId="lyrics-simulate-scroll"
            onPress={() => dispatch({ type: "LYRICS_MANUAL_SCROLL", offsetRatio: 0.28 })}
          />
        </HStack>
      </HStack>

      {/* Floating Resume Sync button appears only during 5s manual scroll (>12%H offset) */}
      {view.showResumeSync && (
        <HStack
          testId="lyrics-resume-sync-bar"
          style={{
            backgroundColor: t.elevated,
            borderColor: t.accent_vivid,
            borderWidth: 1,
            borderStyle: "solid",
            borderRadius: 12,
            padding: 10,
            justifyContent: "space-between",
          }}
        >
          <Text theme={theme} role="near" size={13}>
            Manual scroll paused auto-follow ({Math.ceil(state.lyricsManualScrollMsRemaining / 1000)}s
            grace remaining)
          </Text>
          <Button
            theme={theme}
            label="Resume sync"
            variant="primary"
            mobileTouch={metrics.isMobile}
            testId="lyrics-resume-sync-button"
            onPress={() => dispatch({ type: "LYRICS_RESUME_SYNC" })}
          />
        </HStack>
      )}

      {/* Whole-Word Timed Lines (zero opacity fading, zero blur, zero character slicing) */}
      <VStack
        gap={14}
        testId="lyrics-lines-container"
        style={{
          backgroundColor: t.surface,
          borderColor: t.border,
          borderWidth: 1,
          borderStyle: "solid",
          borderRadius: 18,
          padding: metrics.isMobile ? 16 : 24,
        }}
      >
        {view.lines.map((item) => {
          const isCurrent = item.distance === 0;
          return (
            <Box
              key={item.line.id}
              testId={`lyric-line-${item.line.id}`}
              data-ink-role={item.inkRole}
              data-active-word={item.activeWordIndex === null ? "" : String(item.activeWordIndex)}
              data-lit-words={item.litWords.join("|")}
              style={{
                backgroundColor: isCurrent ? t.elevated : t.surface,
                borderColor: isCurrent ? t.accent_vivid : t.border,
                borderWidth: isCurrent ? 1 : 0,
                borderStyle: "solid",
                borderRadius: 14,
                padding: 14,
                gap: 6,
                opacity: 1,
                blurDp: 0,
              }}
            >
              <HStack gap={10} style={{ flexWrap: "wrap", alignItems: "baseline" }}>
                {item.line.words.map((word, wIdx) => {
                  const lit =
                    isCurrent && item.activeWordIndex !== null && wIdx <= item.activeWordIndex;
                  const activeNow = isCurrent && item.activeWordIndex === wIdx;
                  return (
                    <Text
                      key={`${item.line.id}-word-${wIdx}`}
                      theme={theme}
                      role={activeNow ? "accent" : lit ? "active" : item.inkRole}
                      size={isCurrent ? fontSize : Math.round(fontSize * 0.82)}
                      lineHeight={lineHeight}
                      weight={activeNow ? 800 : isCurrent ? 700 : 500}
                      testId={activeNow ? `lyric-active-word-${item.line.id}` : undefined}
                      style={{ opacity: 1, blurDp: 0 }}
                    >
                      {word.text}
                    </Text>
                  );
                })}
              </HStack>

              {state.lyricsShowTranslation && item.line.translation && (
                <Text
                  theme={theme}
                  role={isCurrent ? "near" : "middle"}
                  size={TYPOGRAPHY.translation.size}
                  lineHeight={TYPOGRAPHY.translation.lineHeight}
                  style={{ opacity: 1, blurDp: 0 }}
                >
                  {item.line.translation}
                </Text>
              )}

              <HStack style={{ justifyContent: "space-between" }}>
                <Text theme={theme} role="distant" size={12} mono>
                  {formatTimeMs(item.line.startMs)}
                </Text>
                <Button
                  theme={theme}
                  label="Seek to line"
                  variant="ghost"
                  testId={`lyric-seek-${item.line.id}`}
                  onPress={() => dispatch({ type: "SEEK_MS", positionMs: item.line.startMs + 200 })}
                  style={{ minHeight: 28, paddingLeft: 8, paddingRight: 8 }}
                />
              </HStack>
            </Box>
          );
        })}
      </VStack>
    </VStack>
  );
}
