// Preet desktop v1 — overlay layer, toast, and playback error banner.
// Wires Queue, Settings (Aeri-parity), Account (all 3 auth methods), NowPlayingStage,
// OutputDevicesPopup, MiniPlayer, and Cmd+K CommandPalette.

import { Text, View, effect, signal } from "nsh";
import type { KawarpSeeds, ResolvedTheme } from "../themes";
import type { AnimatedBackgroundPreset } from "./materials/dynamic_background_model";
import { parseColorToRgba } from "../kawarp_shader";
import type { AuthStatus } from "../model/v1_contracts";
import { getPersonalizedFeedStatus, type PersonalizedSyncSnapshot } from "../ytmusic_live";
import type { AppController } from "./app_controller";
import { glassHairlineColor, glassProps } from "./materials/glass_policy";
import type { LayoutMode } from "./v1_props";
import { NowPlayingStage } from "./player/NowPlayingStage";
import { QueuePanel } from "./player/QueuePanel";
import { OutputDevicesPopup } from "./player/OutputDevicesPopup";
import { MiniPlayer } from "./player/MiniPlayer";
import { SettingsView } from "./settings/SettingsView";
import { AccountView } from "./account/AccountView";
import { CommandPalette } from "./palette/CommandPalette";
import { computeBottomChromeMetrics, type BottomChromeMetrics } from "./shell/shell_helpers";

export interface PlaybackErrorBannerProps {
  readonly theme: ResolvedTheme;
  readonly controller: AppController;
  readonly bottomChrome?: BottomChromeMetrics;
  readonly mode?: LayoutMode;
}

function isHttpAvatarUrl(value: string): boolean {
  return /^https?:\/\//i.test(value.trim());
}

/**
 * Threads a sanitized, live AuthStatus to SettingsView:
 * - Expired / unauthenticated sessions never leak a stale live avatarUrl.
 * - Authenticated healthy sessions ensure activeChannel.avatarUrl carries the
 *   live resolved avatar from accountSnapshot so AccountSection stays in sync.
 */
function resolveOverlayAuthStatus(c: AppController): AuthStatus | null {
  const raw = c.authStatus();
  if (!raw) return null;
  if (raw.mode !== "authenticated" || raw.health !== "ok") {
    return {
      ...raw,
      avatarUrl: undefined,
      activeChannel: raw.activeChannel
        ? { ...raw.activeChannel, avatarUrl: undefined }
        : undefined,
    };
  }
  const snap = c.accountSnapshot();
  const candidate = (raw.activeChannel?.avatarUrl ?? snap.avatarUrl ?? raw.avatarUrl ?? "").trim();
  const liveAvatarUrl = candidate.length > 0 && isHttpAvatarUrl(candidate) ? candidate : undefined;
  return {
    ...raw,
    avatarUrl: liveAvatarUrl,
    activeChannel: raw.activeChannel
      ? { ...raw.activeChannel, avatarUrl: liveAvatarUrl }
      : undefined,
  };
}

/**
 * Returns live personalization sync status only for healthy, settled
 * authenticated sessions. Returns undefined while unauthenticated, expired,
 * or switching Brand Accounts so stale status never leaks across accounts.
 */
function resolvePersonalizationSync(c: AppController): PersonalizedSyncSnapshot | undefined {
  const snap = c.accountSnapshot();
  if (snap.mode !== "authenticated" || snap.health !== "ok" || snap.pendingChannelId !== null) {
    return undefined;
  }
  return getPersonalizedFeedStatus();
}

export function PlaybackErrorBanner(props: PlaybackErrorBannerProps) {
  const t = props.theme;
  const c = props.controller;
  const chrome = () =>
    props.bottomChrome ??
    computeBottomChromeMetrics({
      mode: props.mode ?? "expanded",
      hasActiveTrack: c.activeTrack() !== null,
    });
  const completedDownloads = () => c.downloads().filter((d) => d.status === "completed");
  const offlineCopy = () => {
    const activeId = c.activeTrack()?.videoId;
    const ready = completedDownloads();
    if (activeId) {
      const exact = ready.find((d) => d.videoId === activeId);
      if (exact) return exact;
    }
    return !c.bridgeOnline() ? ready[0] ?? null : null;
  };
  const errorMessage = () =>
    !c.bridgeOnline()
      ? offlineCopy() !== null
        ? "You're offline. A downloaded copy is ready."
        : "You're offline. Reconnect to play this track."
      : c.playback().error?.message ?? "Couldn't play this track.";
  return (
    <If when={c.playback().error !== null && c.nav().overlay !== "now_playing"}>
      <View
        testID="playback-error-banner"
        role="alert"
        accessibilityLiveRegion="polite"
        {...glassProps(t, "Popover", 14, {
          position: "absolute",
          left: 16,
          right: 16,
          bottom: chrome().overlayBottom,
          zIndex: chrome().zIndex.popup,
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          gap: 10,
          paddingLeft: 14,
          paddingRight: 14,
          paddingTop: 10,
          paddingBottom: 10,
        })}
      >
        <Text style={{ flex: 1, minWidth: 160, fontSize: 13, color: t.tokens.ink_active }}>
          {errorMessage()}
        </Text>
        <If when={offlineCopy() !== null}>
          <View
            role="button"
            testID="playback-error-offline-copy"
            accessibilityLabel="Play Offline Copy"
            onPress={() => {
              const target = offlineCopy();
              if (!target) return;
              c.playTrack(
                target.track,
                completedDownloads().map((d) => d.track),
              );
            }}
            style={{
              minWidth: 44,
              minHeight: 44,
              alignItems: "center",
              justifyContent: "center",
              borderRadius: 8,
              borderWidth: 1,
              borderColor: t.tokens.accent_vivid,
              backgroundColor: parseColorToRgba(t.tokens.accent_vivid, 0.14),
              paddingLeft: 10,
              paddingRight: 10,
              paddingTop: 5,
              paddingBottom: 5,
            }}
          >
            <Text style={{ fontSize: 12, fontWeight: "700", color: t.tokens.accent_vivid }}>
              Play Offline Copy
            </Text>
          </View>
        </If>
        <View
          role="button"
          testID="playback-error-retry"
          accessibilityLabel="Retry Now"
          onPress={() => c.retryPlayback()}
          style={{
            minWidth: 44,
            minHeight: 44,
            alignItems: "center",
            justifyContent: "center",
            borderRadius: 8,
            backgroundColor: t.tokens.accent_vivid,
            paddingLeft: 10,
            paddingRight: 10,
            paddingTop: 5,
            paddingBottom: 5,
          }}
        >
          <Text style={{ fontSize: 12, fontWeight: "700", color: t.tokens.on_accent }}>Retry Now</Text>
        </View>
        <View
          role="button"
          accessibilityLabel="Play next track"
          onPress={() => c.nextFromError()}
          style={{
            minWidth: 44,
            minHeight: 44,
            alignItems: "center",
            justifyContent: "center",
            borderRadius: 8,
            borderWidth: 1,
            borderColor: glassHairlineColor(t),
            paddingLeft: 10,
            paddingRight: 10,
            paddingTop: 5,
            paddingBottom: 5,
          }}
        >
          <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_near }}>Next</Text>
        </View>
      </View>
    </If>
  );
}

export interface AppOverlaysProps {
  readonly theme: ResolvedTheme;
  readonly mode: LayoutMode;
  readonly allowAmbient: boolean;
  readonly controller: AppController;
  readonly bottomChrome?: BottomChromeMetrics;
}

export function AppOverlays(props: AppOverlaysProps) {
  const t = props.theme;
  const mode = props.mode;
  const ambient = props.allowAmbient;
  const c = props.controller;
  const chrome = () =>
    props.bottomChrome ??
    computeBottomChromeMetrics({ mode, hasActiveTrack: c.activeTrack() !== null });
  const onRefreshPersonalization = () => {
    void c.refreshPersonalizedFeeds();
  };
  const isCompact = mode === "compact";
  // Smooth Aeri-style Now Playing slide-in/out presence controller.
  // Keeps NowPlayingStage mounted through exit and cancels stale exit timers on reopen.
  const npMounted = signal(c.nav().overlay === "now_playing" && c.activeTrack() !== null);
  const npShown = signal(npMounted() && t.reducedMotion);
  let npExitTimer: ReturnType<typeof setTimeout> | null = null;
  let npEnterRaf: number | null = null;

  effect(() => {
    const wantOpen = c.nav().overlay === "now_playing" && c.activeTrack() !== null;
    if (npExitTimer !== null) {
      clearTimeout(npExitTimer);
      npExitTimer = null;
    }
    if (npEnterRaf !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(npEnterRaf);
      npEnterRaf = null;
    }

    if (t.reducedMotion) {
      npMounted.set(wantOpen);
      npShown.set(wantOpen);
      return;
    }

    if (wantOpen) {
      if (!npMounted()) {
        npShown.set(false);
        npMounted.set(true);
      }
      if (typeof requestAnimationFrame === "function") {
        npEnterRaf = requestAnimationFrame(() => {
          npEnterRaf = null;
          npShown.set(true);
        });
      } else {
        npShown.set(true);
      }
      return;
    }

    if (npMounted()) {
      npShown.set(false);
      npExitTimer = setTimeout(() => {
        npExitTimer = null;
        if (c.nav().overlay !== "now_playing") {
          npMounted.set(false);
        }
      }, 250);
    }
  });
  return (
    <>
      <If when={c.toast() !== null}>
        <View
          testID="app-toast"
          style={{
            position: "absolute",
            left: 0,
            right: 0,
            bottom: chrome().overlayBottom,
            zIndex: chrome().zIndex.toast,
            alignItems: "center",
            pointerEvents: c.playback().lastUndo !== null ? "box-none" : "none",
          }}
        >
          <View
            {...glassProps(t, "Popover", 12, {
              flexDirection: "row",
              alignItems: "center",
              gap: 10,
              paddingLeft: 14,
              paddingRight: 14,
              paddingTop: 9,
              paddingBottom: 9,
            })}
          >
            <Text style={{ fontSize: 13, color: t.tokens.ink_active }}>{c.toast()}</Text>
            <If when={c.playback().lastUndo !== null}>
              <View
                role="button"
                testID="app-toast-undo"
                accessibilityLabel="Undo last removal"
                onPress={() => c.undoRemove()}
                style={{
                  minWidth: 44,
                  minHeight: 44,
                  alignItems: "center",
                  justifyContent: "center",
                  borderRadius: 8,
                  backgroundColor: parseColorToRgba(t.tokens.accent_vivid, 0.16),
                  paddingLeft: 10,
                  paddingRight: 10,
                  paddingTop: 4,
                  paddingBottom: 4,
                }}
              >
                <Text style={{ fontSize: 12, fontWeight: "700", color: t.tokens.accent_vivid }}>
                  Undo
                </Text>
              </View>
            </If>
          </View>
        </View>
      </If>

      <If when={c.miniPlayerOpen() && c.nav().overlay !== "now_playing"}>
        <View
          testID="mini-player-anchor"
          style={{
            position: "absolute",
            right: 18,
            bottom: chrome().overlayBottom,
            zIndex: chrome().zIndex.popup,
            width: 340,
            maxWidth: "92%",
          }}
        >
          <MiniPlayer
            theme={t}
            allowAmbient={ambient}
            reducedMotion={t.reducedMotion}
            track={c.activeTrack()}
            status={c.playback().status}
            positionMs={c.displayPositionMs()}
            durationMs={c.displayDurationMs()}
            muted={c.playback().muted}
            volume={c.playback().volume}
            liked={
              c.activeTrack() !== null &&
              c.likes().some((tr) => tr.videoId === c.activeTrack()?.videoId)
            }
            onPlayPause={() => c.playPause()}
            onPrev={() => c.prev()}
            onNext={() => c.next()}
            onToggleMute={() => c.toggleMute()}
            onToggleLike={() => {
              const tr = c.activeTrack();
              if (tr) c.toggleLike(tr);
            }}
            onToggleOutputDevices={() => c.toggleOutputDevices()}
            onExpand={() => c.openNowPlaying()}
          />
        </View>
      </If>

      <If when={c.extendedOverlay() === "output_devices"}>
        <View
          testID="output-devices-anchor"
          style={{
            position: "absolute",
            right: 18,
            bottom: chrome().overlayBottom,
            zIndex: chrome().zIndex.popup,
            width: 320,
            maxWidth: "92%",
          }}
        >
          <OutputDevicesPopup
            theme={t}
            devices={c.outputDevicesState().devices}
            activeDeviceId={c.outputDevicesState().activeDeviceId}
            scanningNetwork={c.outputDevicesState().scanningNetwork}
            scanError={c.outputDevicesState().scanError}
            onSelectDevice={(deviceId) => c.selectAudioOutputDevice(deviceId)}
            onToggleNetworkScan={(enabled) => c.toggleNetworkDeviceScan(enabled)}
            onClose={() => c.closeOverlay()}
          />
        </View>
      </If>

      <If when={c.nav().overlay === "queue"}>
        <View
          style={{
            position: "absolute",
            top: 0,
            right: 0,
            bottom: 0,
            left: 0,
            zIndex: chrome().zIndex.popup,
            flexDirection: "row",
            justifyContent: "flex-end",
            backgroundColor: parseColorToRgba(t.tokens.foundation, t.polarity === "dark" ? 0.5 : 0.34),
          }}
        >
          <View
            testID="queue-overlay"
            {...glassProps(t, "Queue", 0, {
              width: 380,
              maxWidth: "100%",
              height: "100%",
              borderWidth: 0,
              borderLeftWidth: 1,
              borderLeftColor: glassHairlineColor(t),
              padding: 16,
              paddingBottom: chrome().overlayBottom,
              gap: 12,
            })}
          >
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
              <Text style={{ fontSize: 18, fontWeight: "700", color: t.tokens.ink_active }}>Queue</Text>
              <View
                role="button"
                accessibilityLabel="Close queue"
                onPress={() => c.closeOverlay()}
                style={{
                  minWidth: 44,
                  minHeight: 44,
                  alignItems: "center",
                  justifyContent: "center",
                  borderRadius: 8,
                  borderWidth: 1,
                  borderColor: glassHairlineColor(t),
                  paddingLeft: 10,
                  paddingRight: 10,
                  paddingTop: 5,
                  paddingBottom: 5,
                }}
              >
                <Text style={{ fontSize: 12, fontWeight: "600", color: t.tokens.ink_near }}>Close</Text>
              </View>
            </View>
            <View style={{ flex: 1, minHeight: 0 }}>
              <QueuePanel
                theme={t}
                nowPlaying={c.activeTrack()}
                activeEntryId={c.playback().activeEntryId}
                queue={c.playback().queue}
                isPlaying={c.playback().status === "playing"}
                lastUndo={c.playback().lastUndo}
                onSelectEntry={(entryId) => c.selectEntry(entryId)}
                onMoveEntry={(entryId, direction) => c.moveEntry(entryId, direction)}
                onRemoveEntry={(entryId) => c.removeEntry(entryId)}
                onUndoRemove={() => c.undoRemove()}
                testID="queue-overlay-panel"
              />
            </View>
          </View>
        </View>
      </If>

      <If when={c.extendedOverlay() === "account"}>
        <View
          testID="account-overlay-backdrop"
          style={{
            position: "absolute",
            top: 0,
            right: 0,
            bottom: 0,
            left: 0,
            zIndex: chrome().zIndex.popup + 1,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: parseColorToRgba(t.tokens.foundation, t.polarity === "dark" ? 0.54 : 0.36),
            padding: 24,
            paddingBottom: Math.max(24, chrome().overlayBottom),
          }}
        >
          <View
            testID="account-overlay-card"
            {...glassProps(t, "Sheet", 22, {
              width: 700,
              maxWidth: "100%",
              height: 620,
              maxHeight: "92%",
              overflow: "hidden",
            })}
          >
            <AccountView
              theme={t}
              snapshot={c.accountSnapshot()}
              deviceCodeState={c.deviceCodeState()}
              personalizationSync={resolvePersonalizationSync(c)}
              onRefreshHealth={() => c.refreshAuth()}
              onRefreshPersonalizedFeeds={onRefreshPersonalization}
              onRefreshPersonalization={onRefreshPersonalization}
              onSwitchChannel={(dataSyncId) => c.switchChannel(dataSyncId)}
              onImportCookies={(kind, payload) => c.importAccountCookies(kind, payload)}
              onOpenBrowserSignIn={() => c.openBrowserSignIn()}
              onCaptureBrowserSession={() => c.captureBrowserSession()}
              onStartDeviceCode={() => c.startDeviceCode()}
              onPollDeviceCode={() => c.pollDeviceCode()}
              onCancelDeviceCode={() => c.cancelDeviceCode()}
              onSignOut={() => c.signOut()}
              onClose={() => c.closeOverlay()}
              testID="account-view"
            />
          </View>
        </View>
      </If>

      <If when={c.nav().overlay === "settings"}>
        <View
          testID="settings-overlay-backdrop"
          style={{
            position: "absolute",
            top: 0,
            right: 0,
            bottom: 0,
            left: 0,
            zIndex: chrome().zIndex.popup,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: parseColorToRgba(t.tokens.foundation, t.polarity === "dark" ? 0.54 : 0.36),
            padding: 24,
            paddingBottom: Math.max(24, chrome().overlayBottom),
          }}
        >
          <SettingsView
            theme={t}
            mode={mode}
            appearance={c.appearance()}
            reduceMotion={c.resolvedTheme().reducedMotion}
            authStatus={resolveOverlayAuthStatus(c)}
            authLoading={c.authLoading()}
            authError={c.authError()}
            bridgeOnline={c.bridgeOnline()}
            prefsController={c.prefsController}
            initialSection={c.settingsSection()}
            activeCatalogThemeId={c.activeCatalogThemeId()}
            onThemeSelect={(themeId) => c.selectTheme(themeId)}
            onSelectCatalogTheme={(ct) => c.selectCatalogTheme(ct)}
            onPrefsChange={(prefs) => c.updateExtendedPrefs(prefs)}
            onAppearanceChange={(choice) => c.setAppearance(choice)}
            onToggleReduceMotion={(value) => c.toggleReduceMotion(value)}
            onRefreshAuth={() => {
              c.refreshAuth();
              onRefreshPersonalization();
            }}
            onImportCookies={(cookie) => c.importCookies(cookie)}
            onSwitchChannel={(channelId) => c.switchChannel(channelId)}
            onSignOut={() => c.signOut()}
            onClose={() => c.closeOverlay()}
          />
        </View>
      </If>

      <If when={npMounted() && c.activeTrack() !== null}>
        <View
          style={{
            position: "absolute",
            top: 0,
            right: 0,
            bottom: 0,
            left: 0,
            zIndex: 30,
            opacity: isCompact ? 1 : npShown() ? 1 : 0,
            transform: isCompact
              ? npShown()
                ? "translateY(0%)"
                : "translateY(100%)"
              : npShown()
                ? "translateY(0px)"
                : "translateY(64px)",
            pointerEvents: npShown() ? "auto" : "none",
            ...(t.reducedMotion
              ? {}
              : {
                  transitionProperty: isCompact ? "transform" : "opacity, transform",
                  transitionDuration: npShown() ? 340 : 250,
                  transitionTimingFunction: npShown()
                    ? "cubic-bezier(0.22, 1, 0.36, 1)"
                    : "cubic-bezier(0.4, 0, 1, 1)",
                }),
          }}
        >
        <NowPlayingStage
          theme={t}
          mode={mode}
          allowAmbient={ambient}
          sharedBackground={true}
          backgroundPreset={(c.extendedPrefsState().appearance as { backgroundPreset?: AnimatedBackgroundPreset }).backgroundPreset}
          artworkSeeds={(c.extendedPrefsState().appearance as { artworkColorReactive?: boolean }).artworkColorReactive === false ? null : ((c as { artworkSeeds?: () => KawarpSeeds | null }).artworkSeeds?.() ?? null)}
          artworkBlendPct={(c.extendedPrefsState().appearance as { artworkBlendPct?: number }).artworkBlendPct}
          flatBackground={c.extendedPrefsState().appearance.flatBackground}
          backgroundIntensityPct={c.extendedPrefsState().appearance.backgroundIntensityPct}
          backgroundSpeedPct={c.extendedPrefsState().appearance.backgroundSpeedPct}
          backgroundBrightnessPct={c.extendedPrefsState().appearance.backgroundBrightnessPct}
          pauseWhenIdle={false}
          track={c.activeTrack()}
          status={c.playback().status}
          positionMs={c.displayPositionMs()}
          durationMs={c.displayDurationMs()}
          volume={c.playback().volume}
          muted={c.playback().muted}
          repeat={c.playback().repeat}
          shuffle={c.playback().shuffle}
          activeTab={c.nav().nowPlayingTab}
          lyrics={c.lyrics()}
          lyricsLoading={c.lyricsLoading()}
          lyricsError={c.lyricsError()}
          queue={c.playback().queue}
          activeEntryId={c.playback().activeEntryId}
          lastUndo={c.playback().lastUndo}
          error={c.playback().error}
          mediaMode={c.mediaMode() === "video" ? "video" : "song"}
          onMediaModeChange={(next) => {
            if (next === "video" && c.activeTrack() !== null) {
              c.openVideo();
              c.closeOverlay();
            } else {
              c.setMediaMode("audio");
            }
          }}
          autoplaySimilar={c.extendedPrefsState().playback.autoplay}
          onToggleAutoplaySimilar={(enabled) =>
            void c.prefsController.update("playback", { autoplay: enabled })
          }
          onStartRadio={() => c.startTrackRadio()}
          onOpenFullVideo={() => c.openVideo()}
          isLiked={
            c.activeTrack() !== null &&
            c.likes().some((tr) => tr.videoId === c.activeTrack()?.videoId)
          }
          onToggleLike={(track) => c.toggleLike(track)}
          onPlayNext={(track) => c.playNext(track)}
          onAddToQueue={(track) => c.addToQueue(track)}
          lyricsSecondaryMode={c.extendedPrefsState().lyrics.lyricsSecondaryMode}
          onLyricsSecondaryModeChange={(nextMode) =>
            void c.prefsController.update("lyrics", {
              lyricsSecondaryMode: nextMode,
              romanization: nextMode === "transliterate",
              translation: nextMode === "translate",
            })
          }
          outputDevices={c.outputDevicesState().devices}
          activeOutputDeviceId={c.outputDevicesState().activeDeviceId}
          scanningNetworkDevices={c.outputDevicesState().scanningNetwork}
          outputDeviceScanError={c.outputDevicesState().scanError}
          onSelectOutputDevice={(deviceId) => c.selectAudioOutputDevice(deviceId)}
          onToggleNetworkScan={(enabled) => c.toggleNetworkDeviceScan(enabled)}
          onClose={() => c.closeOverlay()}
          onTabChange={(tab) => c.setNowPlayingTab(tab)}
          onPlayPause={() => c.playPause()}
          onPrev={() => c.prev()}
          onNext={() => c.next()}
          onSeekPreview={(positionMs) => c.seekPreview(positionMs)}
          onSeekCommit={(positionMs) => c.seekCommit(positionMs)}
          onSetVolume={(pct) => c.setVolume(pct)}
          onToggleMute={() => c.toggleMute()}
          onToggleShuffle={() => c.toggleShuffle()}
          onCycleRepeat={() => c.cycleRepeat()}
          onSelectEntry={(entryId) => c.selectEntry(entryId)}
          onMoveEntry={(entryId, direction) => c.moveEntry(entryId, direction)}
          onRemoveEntry={(entryId) => c.removeEntry(entryId)}
          onUndoRemove={() => c.undoRemove()}
          onRetryPlay={() => c.retryPlayback()}
          onNextFromError={() => c.nextFromError()}
          onSeekLyrics={(positionMs) => c.seekCommit(positionMs)}
          onRetryLyrics={() => c.retryLyrics()}
        />
        </View>
      </If>

      <CommandPalette
        theme={t}
        open={c.extendedOverlay() === "palette"}
        query={c.paletteQuery()}
        items={c.paletteItems()}
        onQueryChange={(query) => c.setPaletteQuery(query)}
        onExecute={(action) => c.executePaletteAction(action)}
        onSearchFallback={(query) => {
          c.closePalette();
          c.handleSearchSubmit(query);
        }}
        onClose={() => c.closePalette()}
      />
    </>
  );
}
