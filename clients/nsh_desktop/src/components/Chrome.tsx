/** @jsxImportSource ../jsx */
/**
 * Persistent Chrome & Overlays for Preet NSH app:
 * - Desktop sidebar (232dp wide / 72dp compact rail at 800-1023px)
 * - Top bar with fixed reserved 160x32 "Restart to update" pill slot (zero CLS)
 * - Floating bottom dock (84dp height, r=22, 28/44/28 cols) with 0-200% boost + 100% detent + GR indicator
 * - Mobile bottom nav + floating mini-player (60dp, r=30, >=48x48dp touch targets)
 * - Anchored context popover, >150% boost safety modal, folder removal modal, quota prompt, rollback banner, toasts
 */

import {
  ArtworkSwatch,
  Badge,
  Box,
  Button,
  GlassPanel,
  HStack,
  ProgressBar,
  Text,
  VStack,
} from "../primitives";
import {
  formatBytesMb,
  formatTimeMs,
  getActiveTrack,
  type AppAction,
  type AppState,
  type RouteId,
  type ViewportMetrics,
  type ViewportPreset,
} from "../state";
import {
  CANONICAL_THEMES,
  LAYOUT,
  TYPOGRAPHY,
  type AppearanceMode,
  type ResolvedTheme,
} from "../themes";

const NAV_ITEMS: ReadonlyArray<{ id: RouteId; label: string; shortLabel: string }> = [
  { id: "home", label: "Home", shortLabel: "Home" },
  { id: "explore", label: "Explore", shortLabel: "Exp" },
  { id: "search", label: "Search", shortLabel: "Srch" },
  { id: "library", label: "Library", shortLabel: "Lib" },
  { id: "now_playing", label: "Now Playing", shortLabel: "Play" },
  { id: "lyrics", label: "Lyrics", shortLabel: "Lyr" },
  { id: "offline", label: "Offline", shortLabel: "Off" },
  { id: "themes", label: "Themes", shortLabel: "Thm" },
  { id: "video_watch", label: "Video Watch", shortLabel: "Vid" },
  { id: "settings", label: "Settings", shortLabel: "Set" },
];

export function SidebarChrome(props: {
  state: AppState;
  theme: ResolvedTheme;
  metrics: ViewportMetrics;
  dispatch: (action: AppAction) => void;
}) {
  const { state, theme, metrics, dispatch } = props;
  if (metrics.isMobile) return null;
  const compact = metrics.isCompactDesktop;

  return (
    <GlassPanel
      theme={theme}
      layer="Sidebar"
      testId="desktop-sidebar"
      role="navigation"
      ariaLabel="Primary navigation"
      style={{
        width: metrics.sidebarWidthDp,
        minWidth: metrics.sidebarWidthDp,
        height: "100%",
        padding: compact ? 10 : 18,
        gap: 12,
        borderRightWidth: 1,
      }}
    >
      <HStack gap={8} style={{ justifyContent: compact ? "center" : "space-between" }}>
        <Text
          theme={theme}
          role="active"
          size={compact ? 16 : 20}
          weight={700}
          testId="brand-title"
        >
          {compact ? "P" : "Preet"}
        </Text>
        {!compact && (
          <Badge
            theme={theme}
            label={state.daemon.status === "connected" ? "preetd live" : "local"}
            tone={state.daemon.status === "connected" ? "ok" : "neutral"}
            testId="daemon-status-badge"
          />
        )}
      </HStack>

      <VStack gap={4} style={{ flex: 1 }}>
        {NAV_ITEMS.map((item) => {
          const active = state.route === item.id;
          return (
            <Button
              key={item.id}
              theme={theme}
              label={compact ? item.shortLabel : item.label}
              variant={active ? "primary" : "ghost"}
              active={active}
              testId={`nav-${item.id}`}
              onPress={() =>
                item.id === "video_watch"
                  ? dispatch({ type: "ENTER_VIDEO_WATCH" })
                  : dispatch({ type: "NAVIGATE", route: item.id })
              }
              style={{
                width: "100%",
                justifyContent: compact ? "center" : "flex-start",
              }}
            />
          );
        })}
      </VStack>

      {!compact && (
        <VStack gap={6}>
          <Text theme={theme} role="middle" size={12} weight={600}>
            Quick Themes (1–4)
          </Text>
          <HStack gap={4} style={{ flexWrap: "wrap" }}>
            {CANONICAL_THEMES.map((tDef) => (
              <Button
                key={tDef.id}
                theme={theme}
                label={tDef.name}
                active={state.activeThemeId === tDef.id}
                variant={state.activeThemeId === tDef.id ? "primary" : "subtle"}
                testId={`sidebar-theme-${tDef.id}`}
                onPress={() => dispatch({ type: "SELECT_THEME", themeId: tDef.id })}
                style={{ paddingLeft: 8, paddingRight: 8, minHeight: 30 }}
              />
            ))}
          </HStack>
        </VStack>
      )}
    </GlassPanel>
  );
}

/**
 * Top bar with Astra's strictly reserved 160x32 "Restart to update" pill slot.
 * Zero cumulative layout shift (CLS = 0) across absent/ready/focused/restarting/rolled_back.
 */
export function TopBarChrome(props: {
  state: AppState;
  theme: ResolvedTheme;
  metrics: ViewportMetrics;
  dispatch: (action: AppAction) => void;
}) {
  const { state, theme, metrics, dispatch } = props;
  const u = state.updater;
  const pillVisible = u.state === "ready" || u.state === "focused" || u.state === "restarting";
  const pillLabel =
    u.state === "restarting"
      ? "Restarting…"
      : u.state === "focused"
        ? "Restart to update ↵"
        : "Restart to update";

  const modes: AppearanceMode[] = ["system", "dark", "light"];
  const viewports: ViewportPreset[] = ["1440x900", "1024x700", "800x600", "390x844"];

  return (
    <GlassPanel
      theme={theme}
      layer="TopBar"
      testId="top-bar"
      style={{
        height: LAYOUT.topBarHeightDp,
        minHeight: LAYOUT.topBarHeightDp,
        width: "100%",
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        paddingLeft: metrics.isMobile ? 12 : 24,
        paddingRight: metrics.isMobile ? 12 : 24,
        gap: 10,
      }}
    >
      <HStack gap={8}>
        <Text theme={theme} role="active" size={15} weight={600} testId="topbar-theme-readout">
          {theme.theme.name} · {theme.polarity}
        </Text>
        {!metrics.isMobile && (
          <Badge
            theme={theme}
            label={theme.renderTier}
            tone="accent"
            testId="topbar-render-tier"
          />
        )}
      </HStack>

      <HStack gap={8}>
        {!metrics.isMobile && (
          <HStack gap={4} testId="topbar-polarity-switcher">
            {modes.map((mode) => (
              <Button
                key={mode}
                theme={theme}
                label={mode}
                active={state.appearanceMode === mode}
                variant={state.appearanceMode === mode ? "primary" : "subtle"}
                testId={`mode-${mode}`}
                onPress={() => dispatch({ type: "SET_APPEARANCE_MODE", mode })}
                style={{ minHeight: 30, paddingLeft: 8, paddingRight: 8 }}
              />
            ))}
          </HStack>
        )}

        {!metrics.isMobile && (
          <HStack gap={4} testId="topbar-viewport-switcher">
            {viewports.map((vp) => (
              <Button
                key={vp}
                theme={theme}
                label={vp === "390x844" ? "Mobile" : vp}
                active={state.viewport === vp}
                variant={state.viewport === vp ? "primary" : "ghost"}
                testId={`viewport-${vp}`}
                onPress={() => dispatch({ type: "SET_VIEWPORT", viewport: vp })}
                style={{ minHeight: 30, paddingLeft: 8, paddingRight: 8 }}
              />
            ))}
          </HStack>
        )}

        {/* Fixed 160x32 reserved slot for Smooth Updates — NEVER changes dimensions (zero CLS) */}
        <Box
          testId="update-pill-slot"
          style={{
            width: LAYOUT.updatePillWidthDp,
            minWidth: LAYOUT.updatePillWidthDp,
            maxWidth: LAYOUT.updatePillWidthDp,
            height: LAYOUT.updatePillHeightDp,
            minHeight: LAYOUT.updatePillHeightDp,
            maxHeight: LAYOUT.updatePillHeightDp,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          {pillVisible ? (
            <Button
              theme={theme}
              label={pillLabel}
              variant="primary"
              testId="update-restart-pill"
              onPress={() => dispatch({ type: "TRIGGER_UPDATE_RESTART" })}
              style={{
                width: LAYOUT.updatePillWidthDp,
                height: LAYOUT.updatePillHeightDp,
                minHeight: LAYOUT.updatePillHeightDp,
                borderRadius: 999,
                outlineColor: theme.tokens.focus,
                outlineWidth: u.state === "focused" ? 2 : 0,
              }}
            />
          ) : (
            <view
              testId="update-pill-placeholder"
              style={{
                width: LAYOUT.updatePillWidthDp,
                height: LAYOUT.updatePillHeightDp,
              }}
            />
          )}
        </Box>
      </HStack>
    </GlassPanel>
  );
}

export function RollbackRecoveryBanner(props: {
  state: AppState;
  theme: ResolvedTheme;
  dispatch: (action: AppAction) => void;
}) {
  const { state, theme, dispatch } = props;
  if (!state.updater.recoveryNotice) return null;
  return (
    <Box
      testId="rollback-recovery-banner"
      style={{
        backgroundColor: theme.tokens.elevated,
        borderColor: theme.tokens.status_warning,
        borderWidth: 1,
        borderStyle: "solid",
        borderRadius: 12,
        padding: 12,
        marginLeft: 20,
        marginRight: 20,
        marginTop: 10,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 12,
      }}
    >
      <Text theme={theme} role="warning" size={13} weight={600} testId="rollback-recovery-text">
        {state.updater.recoveryNotice}
      </Text>
      <Button
        theme={theme}
        label="Dismiss"
        variant="subtle"
        testId="dismiss-rollback-banner"
        onPress={() => dispatch({ type: "DISMISS_ROLLBACK_NOTICE" })}
      />
    </Box>
  );
}

/**
 * Floating bottom playback dock (84dp height, r=22, 28/44/28 columns) on desktop,
 * or floating mini-player (60dp, r=30) + bottom tabs (>=48x48dp targets) on Android/mobile.
 */
export function BottomDockChrome(props: {
  state: AppState;
  theme: ResolvedTheme;
  metrics: ViewportMetrics;
  dispatch: (action: AppAction) => void;
}) {
  const { state, theme, metrics, dispatch } = props;
  const track = getActiveTrack(state);
  const progressRatio = track.durationMs > 0 ? state.positionMs / track.durationMs : 0;

  if (metrics.isMobile) {
    const mobileTabs: Array<{ id: RouteId; label: string }> = [
      { id: "home", label: "Home" },
      { id: "search", label: "Search" },
      { id: "library", label: "Library" },
      { id: "themes", label: "Themes" },
      { id: "settings", label: "Settings" },
    ];
    return (
      <VStack gap={8} style={{ width: "100%", padding: 10 }} testId="mobile-bottom-chrome">
        <GlassPanel
          theme={theme}
          layer="MiniPlayer"
          testId="mobile-mini-player"
          style={{
            height: LAYOUT.miniPlayerHeightDp,
            minHeight: LAYOUT.miniPlayerHeightDp,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingLeft: 10,
            paddingRight: 10,
            gap: 10,
          }}
        >
          <HStack gap={10} style={{ flex: 1 }}>
            <ArtworkSwatch
              theme={theme}
              paletteId={track.paletteId}
              glyph={track.artworkGlyph}
              sizeDp={LAYOUT.miniPlayerArtDp}
              radiusDp={12}
            />
            <VStack gap={2} style={{ flex: 1 }}>
              <Text theme={theme} role="active" size={14} weight={600}>
                {track.title}
              </Text>
              <Text theme={theme} role="middle" size={12}>
                {track.artist}
              </Text>
            </VStack>
          </HStack>
          <HStack gap={6}>
            <Button
              theme={theme}
              label={state.playing ? "Pause" : "Play"}
              variant="primary"
              mobileTouch
              testId="mobile-play-pause"
              onPress={() => dispatch({ type: "TOGGLE_PLAY" })}
            />
            <Button
              theme={theme}
              label="Now"
              variant="subtle"
              mobileTouch
              testId="mobile-open-now-playing"
              onPress={() => dispatch({ type: "NAVIGATE", route: "now_playing" })}
            />
          </HStack>
        </GlassPanel>

        <GlassPanel
          theme={theme}
          layer="TopBar"
          testId="mobile-bottom-nav"
          style={{
            height: LAYOUT.bottomTabsHeightDp,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-around",
            borderRadius: 16,
            padding: 6,
          }}
        >
          {mobileTabs.map((tab) => (
            <Button
              key={tab.id}
              theme={theme}
              label={tab.label}
              variant={state.route === tab.id ? "primary" : "ghost"}
              active={state.route === tab.id}
              mobileTouch
              testId={`mobile-tab-${tab.id}`}
              onPress={() => dispatch({ type: "NAVIGATE", route: tab.id })}
            />
          ))}
        </GlassPanel>
      </VStack>
    );
  }

  return (
    <Box style={{ paddingLeft: 20, paddingRight: 20, paddingBottom: 16, width: "100%" }}>
      <GlassPanel
        theme={theme}
        layer="Dock"
        testId="floating-dock"
        style={{
          height: LAYOUT.dockHeightDp,
          minHeight: LAYOUT.dockHeightDp,
          width: "100%",
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingLeft: 16,
          paddingRight: 16,
          gap: 16,
        }}
      >
        {/* Left 28%: Track metadata */}
        <HStack gap={12} style={{ width: "28%", minWidth: 200 }}>
          <ArtworkSwatch
            theme={theme}
            paletteId={track.paletteId}
            glyph={track.artworkGlyph}
            sizeDp={52}
            radiusDp={12}
            testId="dock-artwork"
          />
          <VStack gap={2} style={{ flex: 1 }}>
            <Text theme={theme} role="active" size={14} weight={600} testId="dock-track-title">
              {track.title}
            </Text>
            <Text theme={theme} role="middle" size={12} testId="dock-track-artist">
              {track.artist}
            </Text>
          </VStack>
        </HStack>

        {/* Center 44%: Transport & Seek */}
        <VStack gap={6} style={{ width: "44%", alignItems: "center" }}>
          <HStack gap={8} style={{ justifyContent: "center" }}>
            <Button
              theme={theme}
              label={state.shuffle ? "Shuffle On" : "Shuffle"}
              variant={state.shuffle ? "primary" : "ghost"}
              testId="dock-shuffle"
              onPress={() => dispatch({ type: "TOGGLE_SHUFFLE" })}
            />
            <Button
              theme={theme}
              label="Prev"
              variant="subtle"
              testId="dock-prev"
              onPress={() => dispatch({ type: "PREV_TRACK" })}
            />
            <Button
              theme={theme}
              label={state.playing ? "Pause" : "Play"}
              variant="primary"
              testId="dock-play-pause"
              onPress={() => dispatch({ type: "TOGGLE_PLAY" })}
            />
            <Button
              theme={theme}
              label="Next"
              variant="subtle"
              testId="dock-next"
              onPress={() => dispatch({ type: "NEXT_TRACK" })}
            />
            <Button
              theme={theme}
              label={`Repeat: ${state.repeat}`}
              variant={state.repeat !== "off" ? "primary" : "ghost"}
              testId="dock-repeat"
              onPress={() => dispatch({ type: "CYCLE_REPEAT" })}
            />
          </HStack>
          <HStack gap={8} style={{ width: "100%" }}>
            <Text theme={theme} role="middle" size={11} mono testId="dock-pos-time">
              {formatTimeMs(state.positionMs)}
            </Text>
            <Box style={{ flex: 1 }}>
              <ProgressBar theme={theme} ratio={progressRatio} testId="dock-seek-bar" />
            </Box>
            <Text theme={theme} role="middle" size={11} mono>
              {formatTimeMs(track.durationMs)}
            </Text>
            <Button
              theme={theme}
              label="+15s"
              variant="ghost"
              testId="dock-seek-forward"
              onPress={() => dispatch({ type: "SEEK_MS", positionMs: state.positionMs + 15_000 })}
              style={{ minHeight: 24, paddingLeft: 6, paddingRight: 6 }}
            />
          </HStack>
        </VStack>

        {/* Right 28%: 0-200% boost with 100% detent, GR meter, Lyrics & Queue toggles */}
        <VStack gap={4} style={{ width: "28%", alignItems: "flex-end" }}>
          <HStack gap={6}>
            <Button
              theme={theme}
              label="−"
              variant="subtle"
              testId="boost-step-down"
              onPress={() => dispatch({ type: "SET_VOLUME", pct: state.volumePct - 10 })}
              style={{ minWidth: 28, minHeight: 28, paddingLeft: 6, paddingRight: 6 }}
            />
            <Text
              theme={theme}
              role={state.volumePct > 150 ? "warning" : "active"}
              size={12}
              weight={700}
              mono
              testId="dock-volume-readout"
            >
              {state.volumePct}%
            </Text>
            <Button
              theme={theme}
              label="+"
              variant="subtle"
              testId="boost-step-up"
              onPress={() => dispatch({ type: "SET_VOLUME", pct: state.volumePct + 10 })}
              style={{ minWidth: 28, minHeight: 28, paddingLeft: 6, paddingRight: 6 }}
            />
            <Button
              theme={theme}
              label="100%"
              variant={state.volumePct === 100 ? "primary" : "ghost"}
              testId="boost-reset-100"
              onPress={() => dispatch({ type: "RESET_VOLUME_UNITY" })}
              style={{ minHeight: 28, paddingLeft: 6, paddingRight: 6 }}
            />
            <Button
              theme={theme}
              label="200%"
              variant={state.volumePct >= 180 ? "danger" : "ghost"}
              testId="boost-preset-200"
              onPress={() => dispatch({ type: "SET_VOLUME", pct: 200 })}
              style={{ minHeight: 28, paddingLeft: 6, paddingRight: 6 }}
            />
          </HStack>

          <HStack gap={6}>
            <Badge
              theme={theme}
              label={
                state.limiterIndicatorActive
                  ? `Limiter −${state.limiterGrDb.toFixed(1)} dB`
                  : `GR ${state.limiterGrDb.toFixed(1)} dB`
              }
              tone={state.limiterIndicatorActive ? "warning" : "neutral"}
              testId="dock-gr-indicator"
            />
            <Button
              theme={theme}
              label="Lyrics"
              variant={state.route === "lyrics" ? "primary" : "subtle"}
              testId="dock-toggle-lyrics"
              onPress={() =>
                dispatch({
                  type: "NAVIGATE",
                  route: state.route === "lyrics" ? "now_playing" : "lyrics",
                })
              }
              style={{ minHeight: 28, paddingLeft: 8, paddingRight: 8 }}
            />
            <Button
              theme={theme}
              label={`Queue (${state.queue.length})`}
              variant={state.queueOpen ? "primary" : "subtle"}
              testId="dock-toggle-queue"
              onPress={() => dispatch({ type: "TOGGLE_QUEUE" })}
              style={{ minHeight: 28, paddingLeft: 8, paddingRight: 8 }}
            />
          </HStack>
        </VStack>
      </GlassPanel>
    </Box>
  );
}

/** All floating modals, anchored context popover, and toasts. */
export function OverlayHost(props: {
  state: AppState;
  theme: ResolvedTheme;
  dispatch: (action: AppAction) => void;
}) {
  const { state, theme, dispatch } = props;

  return (
    <>
      {/* Anchored Context Action Popover */}
      {state.contextMenu && (
        <GlassPanel
          theme={theme}
          layer="Popover"
          testId="context-action-popover"
          style={{
            position: "fixed",
            right: 28,
            top: 96,
            width: 240,
            padding: 12,
            gap: 6,
            zIndex: 50,
          }}
        >
          <Text theme={theme} role="middle" size={12} weight={600}>
            Track Actions · {state.contextMenu.anchorLabel}
          </Text>
          <Button
            theme={theme}
            label="Play next"
            variant="subtle"
            testId="ctx-play-next"
            onPress={() =>
              dispatch({ type: "QUEUE_ADD", trackId: state.contextMenu!.trackId, playNext: true })
            }
          />
          <Button
            theme={theme}
            label="Add to queue"
            variant="subtle"
            testId="ctx-add-queue"
            onPress={() => dispatch({ type: "QUEUE_ADD", trackId: state.contextMenu!.trackId })}
          />
          <Button
            theme={theme}
            label="Pin offline"
            variant="subtle"
            testId="ctx-pin-offline"
            onPress={() =>
              dispatch({ type: "PIN_OFFLINE_TRACK", trackId: state.contextMenu!.trackId })
            }
          />
          <Button
            theme={theme}
            label="Go to album"
            variant="subtle"
            testId="ctx-go-album"
            onPress={() => {
              const trk = state.tracks.find((t) => t.id === state.contextMenu!.trackId);
              if (trk) dispatch({ type: "OPEN_COLLECTION", collectionId: trk.albumId });
            }}
          />
          <Button
            theme={theme}
            label="View lyrics"
            variant="subtle"
            testId="ctx-view-lyrics"
            onPress={() => {
              dispatch({ type: "PLAY_TRACK", trackId: state.contextMenu!.trackId });
              dispatch({ type: "NAVIGATE", route: "lyrics" });
            }}
          />
          <Button
            theme={theme}
            label="Close"
            variant="ghost"
            testId="ctx-close"
            onPress={() => dispatch({ type: "OPEN_CONTEXT_MENU", menu: null })}
          />
        </GlassPanel>
      )}

      {/* >150% Boost Safety Warning Modal */}
      {state.safetyWarningOpen && (
        <GlassPanel
          theme={theme}
          layer="Sheet"
          testId="boost-safety-modal"
          style={{
            position: "fixed",
            top: 120,
            left: "25%",
            width: 440,
            padding: 22,
            gap: 14,
            zIndex: 60,
          }}
        >
          <Text theme={theme} role="warning" size={TYPOGRAPHY.section.size} weight={700}>
            Hearing & Speaker Safety Warning
          </Text>
          <Text theme={theme} role="near" size={14} lineHeight={20}>
            You are about to boost playback above 150% ({state.pendingBoostTargetPct ?? 160}%).
            Preet engages its 4× oversampled −1.0 dBTP limiter automatically, and switching audio
            output devices always clamps boost back to 100% before unmute.
          </Text>
          <HStack gap={10} style={{ justifyContent: "flex-end" }}>
            <Button
              theme={theme}
              label="Cancel (Keep Safe)"
              variant="subtle"
              testId="boost-safety-cancel"
              onPress={() => dispatch({ type: "CANCEL_BOOST_SAFETY" })}
            />
            <Button
              theme={theme}
              label={`Confirm ${state.pendingBoostTargetPct ?? 160}% Boost`}
              variant="primary"
              testId="boost-safety-confirm"
              onPress={() => dispatch({ type: "CONFIRM_BOOST_SAFETY" })}
            />
          </HStack>
        </GlassPanel>
      )}

      {/* Remove Local Folder Confirmation Modal */}
      {state.removeFolderModalId && (
        <GlassPanel
          theme={theme}
          layer="Sheet"
          testId="remove-folder-modal"
          style={{
            position: "fixed",
            top: 140,
            left: "25%",
            width: 420,
            padding: 20,
            gap: 12,
            zIndex: 60,
          }}
        >
          <Text theme={theme} role="active" size={18} weight={700}>
            Remove music folder from Preet?
          </Text>
          <Text theme={theme} role="near" size={14}>
            Your device files remain untouched on disk. Only Preet’s library index entry is removed.
          </Text>
          <HStack gap={10} style={{ justifyContent: "flex-end" }}>
            <Button
              theme={theme}
              label="Cancel"
              variant="subtle"
              testId="remove-folder-cancel"
              onPress={() => dispatch({ type: "PROMPT_REMOVE_FOLDER", folderId: null })}
            />
            <Button
              theme={theme}
              label="Remove from library"
              variant="danger"
              testId="remove-folder-confirm"
              onPress={() => dispatch({ type: "CONFIRM_REMOVE_FOLDER" })}
            />
          </HStack>
        </GlassPanel>
      )}

      {/* Offline QuotaExceeded Prompt */}
      {state.quotaPrompt && (
        <GlassPanel
          theme={theme}
          layer="Sheet"
          testId="quota-exceeded-modal"
          style={{
            position: "fixed",
            top: 130,
            left: "25%",
            width: 450,
            padding: 20,
            gap: 12,
            zIndex: 60,
          }}
        >
          <Text theme={theme} role="warning" size={18} weight={700}>
            Offline Storage Quota Exceeded
          </Text>
          <Text theme={theme} role="near" size={14}>
            Pinning “{state.quotaPrompt.trackTitle}” requires{" "}
            {formatBytesMb(state.quotaPrompt.neededBytes)}, but only{" "}
            {formatBytesMb(state.quotaPrompt.availableBytes)} remain. ExplicitlyRetained downloads
            are never silently evicted.
          </Text>
          <HStack gap={10} style={{ justifyContent: "flex-end" }}>
            <Button
              theme={theme}
              label="Dismiss"
              variant="subtle"
              testId="quota-dismiss"
              onPress={() => dispatch({ type: "DISMISS_QUOTA_PROMPT" })}
            />
            <Button
              theme={theme}
              label="Evict EphemeralCache LRU & Retry"
              variant="primary"
              testId="quota-evict-ephemeral"
              onPress={() => dispatch({ type: "EVICT_EPHEMERAL_AND_RETRY" })}
            />
          </HStack>
        </GlassPanel>
      )}

      {/* Undo Toast (Queue Remove & SponsorBlock Skip, pauses on hover/focus) */}
      {state.undoToast && (
        <Box
          testId="undo-toast"
          onMouseEnter={() => dispatch({ type: "TOAST_HOVER", hovered: true })}
          onMouseLeave={() => dispatch({ type: "TOAST_HOVER", hovered: false })}
          style={{
            position: "fixed",
            bottom: 112,
            left: "30%",
            backgroundColor: theme.tokens.elevated,
            borderColor: theme.tokens.accent_vivid,
            borderWidth: 1,
            borderStyle: "solid",
            borderRadius: 12,
            padding: 12,
            flexDirection: "row",
            alignItems: "center",
            gap: 12,
            zIndex: 55,
          }}
        >
          <Text theme={theme} role="active" size={13} testId="undo-toast-message">
            {state.undoToast.message}
          </Text>
          <Button
            theme={theme}
            label="Undo"
            variant="primary"
            testId="undo-toast-action"
            onPress={() => dispatch({ type: "UNDO_TOAST_ACTION" })}
          />
          <Button
            theme={theme}
            label="×"
            variant="ghost"
            testId="undo-toast-dismiss"
            onPress={() => dispatch({ type: "DISMISS_TOAST" })}
          />
        </Box>
      )}
    </>
  );
}
