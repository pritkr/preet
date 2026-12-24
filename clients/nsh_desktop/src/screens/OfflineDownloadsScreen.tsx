/** @jsxImportSource ../jsx */
/**
 * Offline Downloads Screen:
 * - Strict separation between ExplicitlyRetained and EphemeralCache pools
 * - Quota meter + QuotaExceeded prompt trigger (never silently evicts retained)
 * - Paused .part recovery badge (>24h referenced .part survives orphan sweep)
 */

import { Badge, Box, Button, HStack, ProgressBar, Text, VStack } from "../primitives";
import {
  formatBytesMb,
  type AppAction,
  type AppState,
  type ViewportMetrics,
} from "../state";
import { TYPOGRAPHY, type ResolvedTheme } from "../themes";

export function OfflineDownloadsScreen(props: {
  state: AppState;
  theme: ResolvedTheme;
  metrics: ViewportMetrics;
  dispatch: (action: AppAction) => void;
}) {
  const { state, theme, metrics, dispatch } = props;
  const t = theme.tokens;

  const retained = state.downloads.filter((d) => d.pool === "ExplicitlyRetained");
  const ephemeral = state.downloads.filter((d) => d.pool === "EphemeralCache");
  const usedBytes = state.downloads.reduce((acc, d) => acc + d.totalBytes, 0);
  const quotaRatio = state.quotaLimitBytes > 0 ? usedBytes / state.quotaLimitBytes : 0;

  return (
    <VStack gap={20} testId="screen-offline">
      <HStack style={{ justifyContent: "space-between", flexWrap: "wrap" }} gap={10}>
        <VStack gap={4}>
          <Text theme={theme} role="active" size={TYPOGRAPHY.page.size} weight={700}>
            Offline Downloads
          </Text>
          <Text theme={theme} role="middle" size={13}>
            ExplicitlyRetained vs EphemeralCache pools · Resumable .part recovery
          </Text>
        </VStack>
        <HStack gap={8} style={{ flexWrap: "wrap" }}>
          <Button
            theme={theme}
            label="Pin 35 MB Track (Test Quota)"
            variant="primary"
            mobileTouch={metrics.isMobile}
            testId="offline-pin-test-quota"
            onPress={() =>
              dispatch({
                type: "PIN_OFFLINE_TRACK",
                trackId: "trk-forest",
                sizeBytes: 35_000_000,
              })
            }
          />
          <Button
            theme={theme}
            label="Run .part Orphan Sweep"
            variant="subtle"
            testId="offline-run-sweep"
            onPress={() => dispatch({ type: "SWEEP_OFFLINE_PARTS" })}
          />
        </HStack>
      </HStack>

      {/* Storage Quota Bar */}
      <Box
        testId="offline-quota-card"
        style={{
          backgroundColor: t.surface,
          borderColor: quotaRatio > 0.85 ? t.status_warning : t.border,
          borderWidth: 1,
          borderStyle: "solid",
          borderRadius: 16,
          padding: 16,
          gap: 10,
        }}
      >
        <HStack style={{ justifyContent: "space-between" }}>
          <Text theme={theme} role="active" size={15} weight={600}>
            Offline Storage Quota
          </Text>
          <Text theme={theme} role="near" size={13} mono testId="offline-quota-readout">
            {formatBytesMb(usedBytes)} / {formatBytesMb(state.quotaLimitBytes)}
          </Text>
        </HStack>
        <ProgressBar
          theme={theme}
          ratio={quotaRatio}
          tone={quotaRatio > 0.85 ? "warning" : "accent"}
          heightDp={8}
        />
        {state.offlineSweepNotice && (
          <Text theme={theme} role="ok" size={12} testId="offline-sweep-notice">
            {state.offlineSweepNotice}
          </Text>
        )}
      </Box>

      {/* ExplicitlyRetained Pool */}
      <VStack gap={10} testId="offline-retained-pool">
        <Text theme={theme} role="active" size={17} weight={700}>
          ExplicitlyRetained ({retained.length}) — Never Silently Evicted
        </Text>
        {retained.map((item) => {
          const pct = item.totalBytes > 0 ? item.downloadedBytes / item.totalBytes : 0;
          return (
            <Box
              key={item.itemId}
              testId={`offline-item-${item.itemId}`}
              style={{
                backgroundColor: t.surface,
                borderColor: t.border,
                borderWidth: 1,
                borderStyle: "solid",
                borderRadius: 12,
                padding: 14,
                gap: 8,
              }}
            >
              <HStack style={{ justifyContent: "space-between", flexWrap: "wrap" }} gap={8}>
                <VStack gap={2}>
                  <Text theme={theme} role="active" size={14} weight={600}>
                    {item.title}
                  </Text>
                  <Text theme={theme} role="middle" size={12}>
                    {item.artist} · {formatBytesMb(item.downloadedBytes)} /{" "}
                    {formatBytesMb(item.totalBytes)}
                  </Text>
                </VStack>
                <HStack gap={6}>
                  <Badge
                    theme={theme}
                    label={item.state}
                    tone={item.state === "Available" ? "ok" : "warning"}
                  />
                  {item.hasPartFile && (
                    <Badge
                      theme={theme}
                      label={`.part recovery (${item.ageHours}h · DB-referenced)`}
                      tone="accent"
                      testId={`offline-part-badge-${item.itemId}`}
                    />
                  )}
                  {item.hasPartFile && (
                    <Button
                      theme={theme}
                      label={item.state === "Paused" ? "Resume" : "Pause"}
                      variant="subtle"
                      onPress={() =>
                        dispatch({ type: "TOGGLE_PAUSE_DOWNLOAD", itemId: item.itemId })
                      }
                    />
                  )}
                  <Button
                    theme={theme}
                    label="Remove"
                    variant="danger"
                    onPress={() => dispatch({ type: "UNPIN_OFFLINE_ITEM", itemId: item.itemId })}
                  />
                </HStack>
              </HStack>
              <ProgressBar theme={theme} ratio={pct} tone={item.hasPartFile ? "warning" : "ok"} />
            </Box>
          );
        })}
      </VStack>

      {/* EphemeralCache Pool */}
      <VStack gap={10} testId="offline-ephemeral-pool">
        <Text theme={theme} role="active" size={17} weight={700}>
          EphemeralCache ({ephemeral.length}) — LRU Evictable
        </Text>
        {ephemeral.map((item) => (
          <Box
            key={item.itemId}
            testId={`offline-item-${item.itemId}`}
            style={{
              backgroundColor: t.surface,
              borderColor: t.border,
              borderWidth: 1,
              borderStyle: "solid",
              borderRadius: 12,
              padding: 12,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <VStack gap={2}>
              <Text theme={theme} role="active" size={14} weight={600}>
                {item.title}
              </Text>
              <Text theme={theme} role="middle" size={12}>
                {item.artist} · {formatBytesMb(item.totalBytes)} · LRU seq #{item.lastAccessSeq}
              </Text>
            </VStack>
            <Button
              theme={theme}
              label="Evict"
              variant="ghost"
              onPress={() => dispatch({ type: "UNPIN_OFFLINE_ITEM", itemId: item.itemId })}
            />
          </Box>
        ))}
      </VStack>
    </VStack>
  );
}
