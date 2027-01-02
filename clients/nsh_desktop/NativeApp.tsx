// Preet desktop v1 — thin NSH shell (<=250 LOC).
// State/commands live in app_controller; routes live in app_routes; overlays live in app_overlays.

import { cleanup, keymap, mount, platform, safeArea, View, windowSize } from "nsh";
import { currentWindow, isAvailable as isDesktopAvailable } from "nsh/desktop";
import { createDesktopRuntime } from "./src/runtime/desktop_runtime";
import { createNativeAudioMediaService, hasNativeAudioPlayer } from "./src/runtime/native_audio_media_service";
import { createAppController } from "./src/native/app_controller";
import { AppOverlays, PlaybackErrorBanner } from "./src/native/app_overlays";
import { AppRoutes } from "./src/native/app_routes";
import { DynamicBackground } from "./src/native/materials/DynamicBackground";
import { EmbeddedYouTubeEngine } from "./src/native/player/EmbeddedYouTubeEngine";
import type { AnimatedBackgroundPreset } from "./src/native/materials/dynamic_background_model";
import { configureGlassPlatform } from "./src/native/materials/glass_policy";
import { SidebarNav } from "./src/native/shell/SidebarNav";
import { BottomNavBar } from "./src/native/shell/BottomNavBar";
import { computeBottomChromeMetrics, type BottomChromeMetrics } from "./src/native/shell/shell_helpers";
import { TopBar } from "./src/native/shell/TopBar";
import { FloatingDock } from "./src/native/shell/FloatingDock";
import type { LayoutMode } from "./src/native/v1_props";
import type { KawarpSeeds } from "./src/themes";

const hasBridgeToken = () => {
  try { return typeof process !== "undefined" && Boolean((process.env as Record<string, string | undefined>)?.PREET_BRIDGE_TOKEN?.trim()); } catch { return false; }
};

function PreetApp() {
  configureGlassPlatform(() => platform);
  if (isDesktopAvailable) {
    currentWindow().set({ titleBar: { style: "hidden", height: 52, controls: "system" } });
  }
  const runtime = createDesktopRuntime(!hasBridgeToken() && hasNativeAudioPlayer() ? { media: createNativeAudioMediaService() } : undefined);
  const c = createAppController(runtime);

  keymap.bind("mod+k", () => c.togglePalette(), { when: "always" });
  keymap.bind("mod+f", () => c.focusSearch(), { when: "always" });
  keymap.bind("mod+,", () => c.openSettings(), { when: "always" });
  keymap.bind("/", () => c.focusSearch(), { when: "notEditing" });
  keymap.bind("space", () => c.playPause(), { when: "notEditing" });
  keymap.bind("j", () => c.seekBy(-10000), { when: "notEditing" });
  keymap.bind("l", () => c.seekBy(10000), { when: "notEditing" });
  keymap.bind("left", () => c.seekBy(-10000), { when: "notEditing" });
  keymap.bind("right", () => c.seekBy(10000), { when: "notEditing" });
  keymap.bind("m", () => c.toggleMute(), { when: "notEditing" });
  keymap.bind("q", () => c.toggleQueue(), { when: "notEditing" });
  keymap.bind("n", () => c.next(), { when: "notEditing" });
  keymap.bind("p", () => c.prev(), { when: "notEditing" });
  keymap.bind("y", () => (c.nav().overlay === "now_playing" && c.nav().nowPlayingTab === "lyrics" ? c.closeOverlay() : c.openNowPlaying("lyrics")), { when: "notEditing" });
  keymap.bind("f", () => (c.nav().overlay === "now_playing" ? c.closeOverlay() : c.openNowPlaying()), { when: "notEditing" });
  keymap.bind("h", () => { const tr = c.activeTrack(); if (tr) c.toggleLike(tr); }, { when: "notEditing" });
  keymap.bind("escape", () => c.closeOverlay(), { when: "always" });

  cleanup(() => c.dispose());
  void c.start();

  // Desktop/split-screen widths (>= 640px) use SidebarNav (expanded or 72px rail) + one
  // FloatingDock bar. BottomNavBar only renders on tiny mobile widths (< 640px).
  const effectiveMode = (): LayoutMode => {
    const raw = c.layoutMode();
    if (raw === "expanded") return "expanded";
    const width = windowSize().width;
    return !Number.isFinite(width) || width >= 640 ? "rail" : "compact";
  };

  return (
    <View style={{ flex: 1, position: "relative", overflow: "hidden" }}>
      <If when={!hasBridgeToken()}><EmbeddedYouTubeEngine /></If>
      <Each of={[`${c.shellKey()}:${effectiveMode()}:${Math.round(safeArea().top)}:${Math.round(safeArea().bottom)}`]} key={(value) => value}>
        {() => {
          const t = c.resolvedTheme();
          const mode = effectiveMode();
          const ambient = c.allowAmbient();
          const appPrefs = c.extendedPrefsState().appearance;
          const activeRoute = c.activeRoute();
          const navRoute = activeRoute === "channel" ? "subscriptions" : activeRoute;
          const isCompact = mode === "compact";
          const hasActiveTrack = c.activeTrack() !== null;
          const insets = safeArea();
          const topInset = isCompact ? Math.max(0, insets.top) : 0;
          const bottomInset = isCompact ? Math.max(0, insets.bottom) : 0;
          const baseChrome = computeBottomChromeMetrics({ mode, hasActiveTrack, bottomInset });
          const dockBottomOffset = isCompact ? baseChrome.dockBottom : 12;
          const bottomChrome: BottomChromeMetrics = isCompact
            ? baseChrome
            : {
                ...baseChrome,
                navHeight: 0,
                navBottom: 0,
                dockBottom: dockBottomOffset,
                overlayBottom: hasActiveTrack ? dockBottomOffset + baseChrome.dockHeight + 12 : 16,
                scrollClearance: hasActiveTrack ? dockBottomOffset + baseChrome.dockHeight + 16 : 24,
              };
          const contentBottomInset = isCompact
            ? (hasActiveTrack ? baseChrome.dockBottom + baseChrome.dockHeight + 8 : baseChrome.navBottom + baseChrome.navHeight)
            : (hasActiveTrack ? dockBottomOffset + baseChrome.dockHeight + 12 : 0);
          const bgPrefs = appPrefs as { backgroundPreset?: AnimatedBackgroundPreset; artworkBlendPct?: number; artworkColorReactive?: boolean };
          const artworkSeeds = bgPrefs.artworkColorReactive === false ? null : ((c as { artworkSeeds?: () => KawarpSeeds | null }).artworkSeeds?.() ?? null);
          const activeArt = c.activeTrack()?.artworkUrl?.trim() || null;
          const firstArt = c.homeSections().flatMap((sec) => sec.items).find((it) => Boolean(it.artworkUrl?.trim()))?.artworkUrl?.trim() || null;
          const bgArtworkUrl = activeArt ?? firstArt;
          const isNowPlaying = () => c.nav().overlay === "now_playing" && c.activeTrack() !== null;
          return (
            <View
              style={{
                flex: 1,
                position: "relative",
                overflow: "hidden",
                flexDirection: isCompact ? "column" : "row",
                backgroundColor: t.tokens.foundation,
              }}
            >
              <DynamicBackground
                theme={t} surface="immersive"
                animatedBackground={ambient} flatBackground={appPrefs.flatBackground}
                backgroundIntensityPct={appPrefs.backgroundIntensityPct} backgroundSpeedPct={appPrefs.backgroundSpeedPct}
                backgroundBrightnessPct={appPrefs.backgroundBrightnessPct} isPlaying={c.playback().status === "playing"}
                pauseWhenIdle={false} preset={bgPrefs.backgroundPreset}
                artworkSeeds={artworkSeeds} artworkBlendPct={bgPrefs.artworkBlendPct}
                artworkUrl={bgArtworkUrl}
                getArtworkUrl={() => {
                  const active = c.activeTrack()?.artworkUrl?.trim();
                  if (active) return active;
                  return c.homeSections().flatMap((sec) => sec.items).find((it) => Boolean(it.artworkUrl?.trim()))?.artworkUrl?.trim() || null;
                }}
                getArtworkSeeds={() =>
                  (c.extendedPrefsState().appearance as { artworkColorReactive?: boolean }).artworkColorReactive === false
                    ? null
                    : ((c as { artworkSeeds?: () => KawarpSeeds | null }).artworkSeeds?.() ?? null)
                }
                getIsPlaying={() => c.playback().status === "playing"}
              />
              <View style={{ flex: 1, minWidth: 0, minHeight: 0, flexDirection: isCompact ? "column" : "row", backgroundColor: "transparent", opacity: isNowPlaying() ? 0 : 1, pointerEvents: isNowPlaying() ? "none" : "auto", ...(t.reducedMotion ? {} : { transitionProperty: "opacity", transitionDuration: 160, transitionTimingFunction: "ease-out" }) }}>
                <If when={!isCompact}>
                  <SidebarNav
                    theme={t} mode={mode} activeRoute={navRoute} isDesktop={c.isDesktop} titleBarHeight={c.titleBarHeight()}
                    avatarUrl={c.accountSnapshot().avatarUrl} accountLabel={c.accountLabel()} accountActive={c.accountActive()} accountStatus={c.accountStatus()}
                    onNavigate={(route) => c.navigate(route)} onNavigateExplore={() => c.navigateExplore()} onNavigateSearch={() => c.focusSearch()}
                    onNavigateSubscriptions={() => c.navigateSubscriptions?.()} onNavigateShorts={() => c.navigateShorts?.()}
                    onNavigateDownloads={() => c.navigateDownloads?.()} onNavigateHistory={() => c.navigateHistory?.()}
                    onNavigateRooms={() => c.navigateRooms()} onOpenSettings={() => c.openSettings()} onOpenAccount={() => c.openAccount()}
                  />
                </If>
                <View style={{ flex: 1, minWidth: 0, minHeight: 0, flexDirection: "column", backgroundColor: "transparent", paddingTop: topInset }}>
                  <TopBar
                    theme={t} mode={mode} height={64} query={c.searchInput()} focusSearchTick={c.focusSearchTick}
                    canBack={c.nav().canBack || c.activeRoute() === "explore" || c.activeRoute() === "rooms" || c.activeRoute() === "video"}
                    canForward={c.nav().canForward} miniPlayerOpen={c.miniPlayerOpen()}
                    avatarUrl={c.accountSnapshot().avatarUrl} accountLabel={c.accountLabel()}
                    accountActive={c.accountActive()} accountStatus={c.accountStatus()}
                    onBack={() => c.goBack()} onForward={() => c.goForward()}
                    onQueryChange={(value) => c.handleQueryChange(value)} onSearchSubmit={(value) => c.handleSearchSubmit(value)}
                    onClearSearch={() => c.clearSearch()} onOpenPalette={() => c.togglePalette()}
                    onToggleMiniPlayer={() => c.toggleMiniPlayer()} onOpenAccount={() => c.openAccount()}
                  />
                  <View style={{ flex: 1, minHeight: 0, position: "relative", overflow: "hidden", backgroundColor: "transparent", paddingBottom: contentBottomInset }}>
                    <AppRoutes theme={t} mode={mode} allowAmbient={ambient} controller={c} />
                  </View>
                </View>
                <PlaybackErrorBanner theme={t} mode={mode} bottomChrome={bottomChrome} controller={c} />
                <If when={c.activeTrack() !== null}>
                  <FloatingDock
                    theme={t} allowAmbient={ambient} mode={mode}
                    bottomOffset={dockBottomOffset} zIndex={bottomChrome.zIndex.dock}
                    track={c.activeTrack()} status={c.playback().status}
                    positionMs={c.displayPositionMs()} durationMs={c.displayDurationMs()}
                    volume={c.playback().volume} muted={c.playback().muted}
                    repeat={c.playback().repeat} shuffle={c.playback().shuffle}
                    nowPlayingOpen={c.nav().overlay === "now_playing"} mediaMode={c.mediaMode()}
                    outputDevicesOpen={c.extendedOverlay() === "output_devices"} miniPlayerOpen={c.miniPlayerOpen()}
                    onPlayPause={() => c.playPause()} onPrev={() => c.prev()} onNext={() => c.next()}
                    onSeekPreview={(pos) => c.seekPreview(pos)} onSeekCommit={(pos) => c.seekCommit(pos)}
                    onOpenNowPlaying={() => c.openNowPlaying()} onToggleLyrics={() => c.openNowPlaying("lyrics")}
                    onToggleQueue={() => c.toggleQueue()} onToggleMediaMode={() => c.toggleMediaMode()}
                    onToggleOutputDevices={() => c.toggleOutputDevices()} onToggleMiniPlayer={() => c.toggleMiniPlayer()}
                    onSetVolume={(pct) => c.setVolume(pct)} onToggleMute={() => c.toggleMute()}
                    onToggleShuffle={() => c.toggleShuffle()} onCycleRepeat={() => c.cycleRepeat()}
                  />
                </If>
                <If when={isCompact}>
                  <BottomNavBar
                    theme={t} mode={mode} activeRoute={navRoute} bottomChrome={bottomChrome} bottomInset={bottomInset}
                    accountLabel={c.accountLabel()} accountActive={c.accountActive()}
                    accountStatus={c.accountStatus()} avatarUrl={c.accountSnapshot().avatarUrl}
                    onNavigate={(route) => route === "search" ? c.focusSearch() : c.navigate(route)}
                    onNavigateExplore={() => c.navigateExplore()} onNavigateRooms={() => c.navigateRooms()}
                    onOpenSettings={() => c.openSettings()} onOpenAccount={() => c.openAccount()}
                  />
                </If>
              </View>
              <AppOverlays theme={t} mode={mode} allowAmbient={ambient} bottomChrome={bottomChrome} controller={c} />
            </View>
          );
        }}
      </Each>
    </View>
  );
}

mount(PreetApp);
