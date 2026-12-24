/** @jsxImportSource ../jsx */
/**
 * Queue Drawer (Frosted right-hand drawer on desktop 400dp, opaque on fallback,
 * 88% sheet on mobile): pinned current track, reorder up/down, remove with Undo toast,
 * duplicate badge (unique instanceId per entry), and clear queue.
 */

import {
  ArtworkSwatch,
  Badge,
  Box,
  Button,
  GlassPanel,
  HStack,
  Text,
  VStack,
} from "../primitives";
import {
  getActiveTrack,
  type AppAction,
  type AppState,
  type ViewportMetrics,
} from "../state";
import { LAYOUT, type ResolvedTheme } from "../themes";

export function QueueDrawer(props: {
  state: AppState;
  theme: ResolvedTheme;
  metrics: ViewportMetrics;
  dispatch: (action: AppAction) => void;
}) {
  const { state, theme, metrics, dispatch } = props;
  if (!state.queueOpen) return null;

  const t = theme.tokens;
  const current = getActiveTrack(state);

  // Count trackId occurrences so duplicate entries receive an explicit badge.
  const counts = new Map<string, number>();
  counts.set(current.id, 1);
  for (const q of state.queue) {
    counts.set(q.trackId, (counts.get(q.trackId) ?? 0) + 1);
  }

  return (
    <GlassPanel
      theme={theme}
      layer={metrics.isMobile ? "Sheet" : "Queue"}
      testId="queue-drawer"
      role="dialog"
      ariaLabel="Playback queue"
      style={{
        position: "fixed",
        right: metrics.isMobile ? 8 : 16,
        top: metrics.isMobile ? 72 : 76,
        bottom: metrics.isMobile ? 16 : 112,
        width: metrics.isMobile ? "94%" : LAYOUT.queueDrawerWidthDp,
        padding: 18,
        gap: 14,
        zIndex: 45,
        overflowY: "auto",
      }}
    >
      <HStack style={{ justifyContent: "space-between" }}>
        <VStack gap={2}>
          <Text theme={theme} role="active" size={18} weight={700}>
            Queue
          </Text>
          <Text theme={theme} role="middle" size={12} mono testId="queue-rev-label">
            {state.queue.length} upcoming · rev {state.queueRev}
          </Text>
        </VStack>
        <HStack gap={6}>
          <Button
            theme={theme}
            label="Clear"
            variant="danger"
            testId="queue-clear-button"
            onPress={() => dispatch({ type: "QUEUE_CLEAR" })}
          />
          <Button
            theme={theme}
            label="Close"
            variant="subtle"
            testId="queue-close-button"
            onPress={() => dispatch({ type: "TOGGLE_QUEUE", open: false })}
          />
        </HStack>
      </HStack>

      {/* Pinned Now Playing Track */}
      <Box
        testId="queue-pinned-current"
        style={{
          backgroundColor: t.elevated,
          borderColor: t.accent_vivid,
          borderWidth: 1,
          borderStyle: "solid",
          borderRadius: 12,
          padding: 10,
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
          backdropBlurDp: 0,
          blurDp: 0,
        }}
      >
        <ArtworkSwatch
          theme={theme}
          paletteId={current.paletteId}
          glyph={current.artworkGlyph}
          sizeDp={40}
          radiusDp={8}
        />
        <VStack gap={2} style={{ flex: 1 }}>
          <Badge theme={theme} label="NOW PLAYING" tone="accent" />
          <Text theme={theme} role="active" size={14} weight={600}>
            {current.title}
          </Text>
          <Text theme={theme} role="middle" size={12}>
            {current.artist}
          </Text>
        </VStack>
      </Box>

      {/* Upcoming Queue Items (zero blur on virtual rows) */}
      {state.queue.length === 0 ? (
        <Box
          testId="queue-empty-message"
          style={{
            backgroundColor: t.surface,
            borderColor: t.border,
            borderWidth: 1,
            borderStyle: "solid",
            borderRadius: 12,
            padding: 18,
            alignItems: "center",
          }}
        >
          <Text theme={theme} role="middle" size={13}>
            Queue is empty. Add tracks via ⋯ or Play an album.
          </Text>
        </Box>
      ) : (
        <VStack gap={8} testId="queue-items-list">
          {state.queue.map((entry, idx) => {
            const trk = state.tracks.find((x) => x.id === entry.trackId);
            if (!trk) return null;
            const isDuplicate = (counts.get(entry.trackId) ?? 0) > 1;
            return (
              <Box
                key={entry.instanceId}
                testId={`queue-item-${entry.instanceId}`}
                style={{
                  backgroundColor: t.surface,
                  borderColor: t.border,
                  borderWidth: 1,
                  borderStyle: "solid",
                  borderRadius: 10,
                  padding: 10,
                  gap: 8,
                  backdropBlurDp: 0,
                  blurDp: 0,
                }}
              >
                <HStack style={{ justifyContent: "space-between", gap: 8 }}>
                  <VStack gap={2} style={{ flex: 1 }}>
                    <HStack gap={6}>
                      <Text theme={theme} role="active" size={13} weight={600}>
                        {trk.title}
                      </Text>
                      {isDuplicate && (
                        <Badge
                          theme={theme}
                          label="Duplicate"
                          tone="warning"
                          testId={`queue-dup-badge-${entry.instanceId}`}
                        />
                      )}
                    </HStack>
                    <Text theme={theme} role="middle" size={12}>
                      {trk.artist} · #{entry.instanceId}
                    </Text>
                  </VStack>
                  <HStack gap={4}>
                    <Button
                      theme={theme}
                      label="↑"
                      variant="ghost"
                      disabled={idx === 0}
                      testId={`queue-up-${entry.instanceId}`}
                      onPress={() =>
                        dispatch({
                          type: "QUEUE_MOVE",
                          instanceId: entry.instanceId,
                          direction: "up",
                        })
                      }
                      style={{ minWidth: 30, minHeight: 28, paddingLeft: 6, paddingRight: 6 }}
                    />
                    <Button
                      theme={theme}
                      label="↓"
                      variant="ghost"
                      disabled={idx === state.queue.length - 1}
                      testId={`queue-down-${entry.instanceId}`}
                      onPress={() =>
                        dispatch({
                          type: "QUEUE_MOVE",
                          instanceId: entry.instanceId,
                          direction: "down",
                        })
                      }
                      style={{ minWidth: 30, minHeight: 28, paddingLeft: 6, paddingRight: 6 }}
                    />
                    <Button
                      theme={theme}
                      label="Remove"
                      variant="danger"
                      testId={`queue-remove-${entry.instanceId}`}
                      onPress={() =>
                        dispatch({ type: "QUEUE_REMOVE", instanceId: entry.instanceId })
                      }
                      style={{ minHeight: 28, paddingLeft: 8, paddingRight: 8 }}
                    />
                  </HStack>
                </HStack>
              </Box>
            );
          })}
        </VStack>
      )}
    </GlassPanel>
  );
}
