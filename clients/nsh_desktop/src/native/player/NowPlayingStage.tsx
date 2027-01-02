// Preet desktop v1 — minimal Aeri-style Now Playing stage (44/56 split, edge-to-edge dynamic backdrop).
import { Image, Scroll, Text, View, signal } from "nsh";
import type { Track } from "../../model/player_model";
import type { LyricsResult, PlaybackErrorKind, QueueEntry } from "../../model/v1_contracts";
import type { KawarpSeeds, ResolvedTheme } from "../../themes";
import type { AnimatedBackgroundPreset } from "../materials/dynamic_background_model";
import type { NowPlayingStageProps } from "../v1_props";
import { PreetIcon } from "../icons/PreetIcons";
import type { LyricsSecondaryMode } from "../../api/lyrics_translit";
import type { LyricsExportFormat } from "../../api/lyrics_export";
import { TransportBar } from "./TransportBar";
import { LyricsPanel } from "./LyricsPanel";
import { QueuePanel } from "./QueuePanel";
import { StageActionButton, focusStyle } from "./StageLyricsControls";
import { DynamicBackground } from "./DynamicBackground";
import { OutputDevicesPopup } from "./OutputDevicesPopup";
import { SYSTEM_DEFAULT_DEVICE, type AudioOutputDevice } from "./output_devices";
import { parseColorToRgba } from "../../kawarp_shader";
import { upgradeArtworkUrl } from "./artwork_url";

export interface StageProps extends NowPlayingStageProps {
  readonly mediaMode?: "song" | "video";
  readonly onMediaModeChange?: (mode: "song" | "video") => void;
  readonly history?: readonly QueueEntry[];
  readonly autoplaySimilar?: boolean;
  readonly onToggleAutoplaySimilar?: (enabled: boolean) => void;
  readonly onClearUpNext?: () => void;
  readonly onPlayNext?: (track: Track) => void;
  readonly outputDevices?: readonly AudioOutputDevice[];
  readonly activeOutputDeviceId?: string;
  readonly scanningNetworkDevices?: boolean;
  readonly outputDeviceScanError?: string | null;
  readonly onSelectOutputDevice?: (deviceId: string) => void;
  readonly onToggleNetworkScan?: (enabled: boolean) => void;
  readonly relatedTracks?: readonly Track[];
  readonly onPlayRelated?: (track: Track) => void;
  readonly onStartRadio?: () => void;
  readonly onOpenFullVideo?: () => void;
  readonly isLiked?: boolean;
  readonly onToggleLike?: (track: Track) => void;
  readonly onAddToQueue?: (track: Track) => void;
  readonly lyricsSecondaryMode?: LyricsSecondaryMode;
  readonly onLyricsSecondaryModeChange?: (mode: LyricsSecondaryMode) => void;
  readonly onExportLyrics?: (format: LyricsExportFormat, payload: string, svg?: string) => void;
  readonly backgroundPreset?: AnimatedBackgroundPreset;
  readonly artworkSeeds?: KawarpSeeds | null;
  readonly artworkBlendPct?: number;
  readonly flatBackground?: boolean;
  readonly backgroundIntensityPct?: number;
  readonly backgroundSpeedPct?: number;
  readonly backgroundBrightnessPct?: number;
  readonly pauseWhenIdle?: boolean;
  /** When true, reuse the root shell's single shared GPU DynamicBackground instead of mounting a duplicate ShaderEffect. */
  readonly sharedBackground?: boolean;
}

const SKELETON_BARS = ["84%", "66%", "78%", "54%", "72%"] as const;

function trackTitle(track: Track | null | undefined): string {
  if (!track || typeof track.title !== "string") return "Untitled track";
  const title = track.title.trim();
  return title.length > 0 ? title : "Untitled track";
}
function trackArtist(track: Track | null | undefined): string {
  if (!track || typeof track.artist !== "string") return "Unknown artist";
  const artist = track.artist.trim();
  return artist.length > 0 ? artist : "Unknown artist";
}
function artworkUrl(track: Track | null | undefined): string {
  return track && typeof track.artworkUrl === "string" ? track.artworkUrl.trim() : "";
}
function hasLyrics(lyrics: LyricsResult | null | undefined): boolean {
  return !!lyrics && Array.isArray(lyrics.lines) && lyrics.lines.length > 0;
}
function errorMessage(error: PlaybackErrorKind | null | undefined): string {
  if (error && typeof error === "object") {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message.trim().length > 0) return message;
    if ((error as { kind?: unknown }).kind === "bridge_unavailable") {
      return "Audio service unavailable. Check that the playback bridge is running and retry.";
    }
  }
  return "Playback failed.";
}

function HeroArtwork(props: { readonly theme: ResolvedTheme; readonly track: Track | null; readonly compact: boolean }) {
  const t = props.theme;
  const isDark = t.polarity === "dark";
  const failedPrimary = signal("");
  const upgraded = () => upgradeArtworkUrl(artworkUrl(props.track), props.compact ? 256 : 1200);
  const url = () => {
    const up = upgraded();
    return failedPrimary() === up.primary && up.fallback ? up.fallback : up.primary;
  };
  const onArtError = () => {
    const up = upgraded();
    if (up.fallback && failedPrimary() !== up.primary) failedPrimary.set(up.primary);
  };
  const size = () => (props.compact ? 72 : undefined);
  if (props.compact) {
    return (
      <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
        <View style={{ width: size(), height: size(), borderRadius: 10, overflow: "hidden", backgroundColor: parseColorToRgba(t.tokens.ink_active, 0.08), flexShrink: 0 }}>
          <If when={url().length > 0} else={<View style={{ width: 72, height: 72, alignItems: "center", justifyContent: "center" }}><PreetIcon name="music" size={24} color={t.tokens.ink_distant} /></View>}>
            <Image src={url()} onError={onArtError} accessibilityLabel={`${trackTitle(props.track)} artwork`} style={{ width: 72, height: 72, borderRadius: 10, objectFit: "cover" }} />
          </If>
        </View>
        <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
          <Text style={{ fontSize: 18, lineHeight: 24, fontWeight: "700", letterSpacing: -0.2, color: t.tokens.ink_active, numberOfLines: 1, textOverflow: "ellipsis" }}>{trackTitle(props.track)}</Text>
          <Text style={{ fontSize: 14, lineHeight: 19, fontWeight: "500", color: parseColorToRgba(t.tokens.ink_active, 0.62), numberOfLines: 1, textOverflow: "ellipsis" }}>{trackArtist(props.track)}</Text>
        </View>
      </View>
    );
  }
  return (
    <View style={{ width: "100%", maxWidth: 460, gap: 22 }}>
      <View
        testID="stage-artwork-frame"
        style={{
          width: "100%",
          aspectRatio: 1,
          borderRadius: 12,
          overflow: "hidden",
          backgroundColor: parseColorToRgba(t.tokens.ink_active, isDark ? 0.06 : 0.04),
          boxShadow: [
            { x: 0, y: 20, blur: 48, color: parseColorToRgba(t.tokens.foundation, isDark ? 0.48 : 0.22) },
            { x: 0, y: 4, blur: 14, color: parseColorToRgba(t.tokens.foundation, isDark ? 0.28 : 0.12) },
          ],
        }}
      >
        <If
          when={url().length > 0}
          else={
            <View style={{ width: "100%", height: "100%", alignItems: "center", justifyContent: "center" }}>
              <PreetIcon name="now_playing" size={72} color={parseColorToRgba(t.tokens.ink_active, 0.28)} />
            </View>
          }
        >
          <Image src={url()} onError={onArtError} accessibilityLabel={`${trackTitle(props.track)} artwork`} style={{ width: "100%", height: "100%", borderRadius: 12, objectFit: "cover" }} />
        </If>
      </View>
      <View style={{ gap: 6 }}>
        <Text style={{ fontSize: 28, lineHeight: 34, fontWeight: "700", letterSpacing: -0.4, color: t.tokens.ink_active, numberOfLines: 2, textOverflow: "ellipsis" }}>{trackTitle(props.track)}</Text>
        <Text style={{ fontSize: 16, lineHeight: 22, fontWeight: "500", color: parseColorToRgba(t.tokens.ink_active, 0.62), numberOfLines: 1, textOverflow: "ellipsis" }}>{trackArtist(props.track)}</Text>
      </View>
    </View>
  );
}

function MenuTabItem(props: { readonly theme: ResolvedTheme; readonly label: string; readonly selected: boolean; readonly testID: string; readonly onPress: () => void }) {
  const t = props.theme;
  return (
    <View
      testID={props.testID}
      role="tab"
      accessibilityLabel={props.label}
      accessibilityState={{ selected: props.selected }}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: parseColorToRgba(t.tokens.ink_active, 0.12) }}
      activeStyle={{ backgroundColor: parseColorToRgba(t.tokens.ink_active, 0.18) }}
      focusVisibleStyle={focusStyle(t)}
      style={{ minHeight: 44, minWidth: 72, flexShrink: 0, flexDirection: "row", alignItems: "center", justifyContent: "space-between", borderRadius: 10, backgroundColor: props.selected ? parseColorToRgba(t.tokens.ink_active, 0.14) : "transparent", paddingLeft: 14, paddingRight: 14 }}
    >
      <Text style={{ fontSize: 13, fontWeight: props.selected ? "700" : "500", color: props.selected ? t.tokens.ink_active : parseColorToRgba(t.tokens.ink_active, 0.78) }}>{props.label}</Text>
      <If when={props.selected}>
        <PreetIcon name="check" size={14} color={t.tokens.ink_active} />
      </If>
    </View>
  );
}

function RelatedPane(props: { readonly theme: ResolvedTheme; readonly tracks?: readonly Track[]; readonly onPlay?: (track: Track) => void; readonly onPlayNext?: (track: Track) => void }) {
  const t = props.theme;
  const tracks = () => (Array.isArray(props.tracks) ? props.tracks : []);
  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <If when={tracks().length === 0}>
        <View testID="now-playing-related-empty" style={{ flex: 1, minHeight: 0, alignItems: "center", justifyContent: "center", gap: 12, padding: 24 }}>
          <PreetIcon name="sparkles" size={28} color={parseColorToRgba(t.tokens.ink_active, 0.36)} />
          <Text style={{ fontSize: 14, color: parseColorToRgba(t.tokens.ink_active, 0.56), textAlign: "center" }}>No related tracks yet</Text>
        </View>
      </If>
      <If when={tracks().length > 0}>
        <Scroll testID="now-playing-related-list" style={{ flex: 1, minHeight: 0 }}>
          <View style={{ gap: 4, paddingBottom: 16, paddingRight: 4 }}>
            <Each of={tracks()} key={(track) => track.videoId}>
              {(item) => {
                const tr = item();
                return (
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 52, paddingLeft: 8, paddingRight: 8, paddingTop: 6, paddingBottom: 6, borderRadius: 10 }} hoverStyle={{ backgroundColor: parseColorToRgba(t.tokens.ink_active, 0.08) }}>
                    <View role="button" accessibilityLabel={`Play ${trackTitle(tr)}`} onPress={() => { const play = props.onPlay; if (play) play(tr); }} focusVisibleStyle={focusStyle(t)} style={{ flex: 1, minWidth: 0, minHeight: 44, flexDirection: "row", alignItems: "center", gap: 12, borderRadius: 8 }}>
                      <If when={artworkUrl(tr).length > 0} else={<View style={{ width: 40, height: 40, borderRadius: 6, backgroundColor: parseColorToRgba(t.tokens.ink_active, 0.08), alignItems: "center", justifyContent: "center" }}><PreetIcon name="music" size={16} color={t.tokens.ink_distant} /></View>}><Image src={artworkUrl(tr)} accessibilityLabel={`${trackTitle(tr)} artwork`} style={{ width: 40, height: 40, borderRadius: 6, objectFit: "cover" }} /></If>
                      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                        <Text style={{ fontSize: 14, fontWeight: "600", color: t.tokens.ink_active, numberOfLines: 1, textOverflow: "ellipsis" }}>{trackTitle(tr)}</Text>
                        <Text style={{ fontSize: 12, color: parseColorToRgba(t.tokens.ink_active, 0.62), numberOfLines: 1, textOverflow: "ellipsis" }}>{trackArtist(tr)}</Text>
                      </View>
                    </View>
                    <If when={typeof props.onPlayNext === "function"}>
                      <View testID={`now-playing-related-play-next-${tr.videoId}`} role="button" accessibilityLabel={`Play ${trackTitle(tr)} next`} onPress={() => { const next = props.onPlayNext; if (next) next(tr); }} hoverStyle={{ backgroundColor: parseColorToRgba(t.tokens.ink_active, 0.12) }} focusVisibleStyle={focusStyle(t)} style={{ width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" }}><PreetIcon name="queue" size={16} color={parseColorToRgba(t.tokens.ink_active, 0.68)} /></View>
                    </If>
                  </View>
                );
              }}
            </Each>
          </View>
        </Scroll>
      </If>
    </View>
  );
}

function LyricsPane(props: {
  readonly theme: ResolvedTheme;
  readonly track: Track | null;
  readonly lyrics: LyricsResult | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly positionMs: number;
  readonly compact: boolean;
  readonly onSeek: (positionMs: number) => void;
  readonly onRetry: () => void;
  readonly scriptMode?: "original" | "romanized";
  readonly onExportLyrics?: (format: LyricsExportFormat, payload: string, svg?: string) => void;
}) {
  const t = props.theme;
  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <If when={hasLyrics(props.lyrics)}>
        <LyricsPanel theme={t} lyrics={props.lyrics} loading={props.loading} error={props.error} positionMs={props.positionMs} compact={props.compact} trackTitle={trackTitle(props.track)} trackArtist={trackArtist(props.track)} scriptMode={props.scriptMode} onSeek={props.onSeek} onRetry={props.onRetry} onExportLyrics={props.onExportLyrics} />
      </If>
      <If when={!hasLyrics(props.lyrics) && props.error != null}>
        <View testID="now-playing-lyrics-error" style={{ flex: 1, minHeight: 0, alignItems: "center", justifyContent: "center", gap: 16, padding: 24 }}>
          <Text style={{ fontSize: 15, fontWeight: "500", color: parseColorToRgba(t.tokens.ink_active, 0.72), textAlign: "center" }}>Couldn't load lyrics</Text>
          <StageActionButton theme={t} label="Retry" onPress={props.onRetry} testID="now-playing-lyrics-retry" />
        </View>
      </If>
      <If when={!hasLyrics(props.lyrics) && props.error == null && props.loading}>
        <View testID="now-playing-lyrics-loading" accessibilityLabel="Loading lyrics" style={{ flex: 1, minHeight: 0, justifyContent: "center", gap: 28, paddingLeft: 12, paddingRight: 16 }}>
          <Each of={SKELETON_BARS} key="index">
            {(width) => <View style={{ height: props.compact ? 22 : 30, width: width(), borderRadius: 12, backgroundColor: parseColorToRgba(t.tokens.ink_active, 0.12) }} />}
          </Each>
        </View>
      </If>
      <If when={!hasLyrics(props.lyrics) && props.error == null && !props.loading}>
        <View testID="now-playing-lyrics-empty" style={{ flex: 1, minHeight: 0, alignItems: "center", justifyContent: "center", gap: 12, padding: 24 }}>
          <Text style={{ fontSize: 44, lineHeight: 52, color: parseColorToRgba(t.tokens.ink_active, 0.42) }}>♪</Text>
          <Text style={{ fontSize: 15, fontWeight: "500", color: parseColorToRgba(t.tokens.ink_active, 0.56), textAlign: "center" }}>No lyrics available</Text>
        </View>
      </If>
    </View>
  );
}

export function NowPlayingStage(props: StageProps) {
  const t = props.theme;
  const compact = () => props.mode === "compact";
  const showMenu = signal(false);
  const showOutputs = signal(false);
  const showRelated = signal(false);
  const localMode = signal<"song" | "video">("song");
  const mediaMode = () => (props.mediaMode === "video" ? "video" : props.mediaMode === "song" ? "song" : localMode());
  const showModeToggle = () => typeof props.onMediaModeChange === "function" || props.mediaMode !== undefined;
  const changeMediaMode = (mode: "song" | "video") => { localMode.set(mode); props.onMediaModeChange?.(mode); showMenu.set(false); };
  const hasOutputDevices = () => Array.isArray(props.outputDevices);
  const scriptMode = () => (props.lyricsSecondaryMode === "transliterate" ? "romanized" : "original");
  const selectTab = (tab: "lyrics" | "queue") => { showRelated.set(false); showMenu.set(false); props.onTabChange(tab); };
  const selectRelated = () => { showRelated.set(true); showMenu.set(false); };
  const renderRightContent = (isCompact: boolean) => (
    <View style={{ flex: 1, minHeight: 0 }}>
      <If when={showRelated()} else={<If when={props.activeTab === "queue"} else={<LyricsPane theme={t} track={props.track} lyrics={props.lyrics} loading={props.lyricsLoading} error={props.lyricsError} positionMs={props.positionMs} compact={isCompact} onSeek={props.onSeekLyrics} onRetry={props.onRetryLyrics} scriptMode={scriptMode()} onExportLyrics={props.onExportLyrics} />}>
        <QueuePanel theme={t} nowPlaying={props.track} activeEntryId={props.activeEntryId} queue={props.queue} isPlaying={props.status === "playing"} lastUndo={props.lastUndo} onSelectEntry={props.onSelectEntry} onMoveEntry={props.onMoveEntry} onRemoveEntry={props.onRemoveEntry} onUndoRemove={props.onUndoRemove} history={props.history} autoplaySimilar={props.autoplaySimilar} onToggleAutoplaySimilar={props.onToggleAutoplaySimilar} onClearUpNext={props.onClearUpNext} onPlayNext={props.onPlayNext} />
      </If>}>
        <RelatedPane theme={t} tracks={props.relatedTracks} onPlay={props.onPlayRelated ?? props.onPlayNext} onPlayNext={props.onPlayNext} />
      </If>
    </View>
  );

  return (
    <View testID="now-playing-stage" style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, zIndex: 30, flexDirection: "column", backgroundColor: "transparent" }}>
      <If when={props.sharedBackground !== true}>
        <DynamicBackground theme={t} allowAmbient={props.allowAmbient} artworkUrl={artworkUrl(props.track)} intensity={(props.backgroundIntensityPct ?? 100) / 100} preset={props.backgroundPreset} artworkSeeds={props.artworkSeeds} artworkBlendPct={props.artworkBlendPct} flatBackground={props.flatBackground} backgroundSpeedPct={props.backgroundSpeedPct} backgroundBrightnessPct={props.backgroundBrightnessPct} pauseWhenIdle={props.pauseWhenIdle ?? false} isPlaying={props.status === "playing"} />
      </If>
      <View style={{ flex: 1, minHeight: 0, zIndex: 1, flexDirection: "column" }}>
        <View style={{ position: "relative", zIndex: 5, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingLeft: compact() ? 12 : 28, paddingRight: compact() ? 12 : 28, paddingTop: compact() ? 10 : 14, paddingBottom: 4 }}>
          <View testID="now-playing-close" role="button" accessibilityLabel="Close now playing" onPress={props.onClose} hoverStyle={{ backgroundColor: parseColorToRgba(t.tokens.ink_active, 0.12) }} activeStyle={{ backgroundColor: parseColorToRgba(t.tokens.ink_active, 0.2) }} focusVisibleStyle={focusStyle(t)} style={{ width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" }}>
            <PreetIcon name="chevron_down" size={18} color={parseColorToRgba(t.tokens.ink_active, 0.78)} />
          </View>
          <If when={showModeToggle()}>
            <View role="tablist" accessibilityLabel="Playback mode" style={{ flexDirection: "row", alignItems: "center", width: 148, height: 44, justifyContent: "center" }}>
              <View style={{ flexDirection: "row", alignItems: "center", width: 148, height: 36, borderRadius: 18, padding: 3, backgroundColor: parseColorToRgba(t.tokens.ink_active, 0.1) }}>
                <Each of={["song", "video"] as const} key={(m) => m}>
                  {(m) => {
                    const selected = () => mediaMode() === m();
                    return (
                      <View testID={`stage-media-mode-${m()}`} role="tab" accessibilityLabel={m() === "song" ? "Song" : "Video"} accessibilityState={{ selected: selected() }} onPress={() => changeMediaMode(m())} hoverStyle={{ backgroundColor: selected() ? t.tokens.ink_active : parseColorToRgba(t.tokens.ink_active, 0.12) }} activeStyle={{ backgroundColor: selected() ? t.tokens.ink_active : parseColorToRgba(t.tokens.ink_active, 0.2) }} focusVisibleStyle={focusStyle(t)} style={{ flex: 1, minHeight: 30, borderRadius: 15, alignItems: "center", justifyContent: "center", backgroundColor: selected() ? t.tokens.ink_active : "transparent" }}>
                        <Text style={{ fontSize: 13, lineHeight: 18, fontWeight: "600", color: selected() ? t.tokens.foundation : t.tokens.ink_active }}>{m() === "song" ? "Song" : "Video"}</Text>
                      </View>
                    );
                  }}
                </Each>
              </View>
            </View>
          </If>
          <View testID="now-playing-more" role="button" accessibilityLabel="More options" accessibilityState={{ expanded: showMenu() }} onPress={() => { showOutputs.set(false); showMenu.set(!showMenu()); }} hoverStyle={{ backgroundColor: parseColorToRgba(t.tokens.ink_active, 0.2) }} activeStyle={{ backgroundColor: parseColorToRgba(t.tokens.ink_active, 0.28) }} focusVisibleStyle={focusStyle(t)} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: parseColorToRgba(t.tokens.ink_active, showMenu() ? 0.22 : 0.12), alignItems: "center", justifyContent: "center" }}>
            <Text style={{ fontSize: 16, lineHeight: 18, fontWeight: "700", letterSpacing: 1, color: t.tokens.ink_active }}>⋯</Text>
          </View>
          <If when={showMenu()}>
            <View testID="now-playing-more-menu" style={{ position: "absolute", top: 56, right: compact() ? 12 : 28, zIndex: 10, minWidth: 196, borderRadius: 14, borderWidth: 1, borderColor: parseColorToRgba(t.tokens.ink_active, 0.14), backgroundColor: parseColorToRgba(t.tokens.surface, 0.92), padding: 6, gap: 2, boxShadow: [{ x: 0, y: 12, blur: 32, color: parseColorToRgba(t.tokens.foundation, 0.44) }] }}>
              <View role="tablist" style={{ gap: 2 }}>
                <MenuTabItem theme={t} label="Lyrics" selected={!showRelated() && props.activeTab === "lyrics"} testID="now-playing-tab-lyrics" onPress={() => selectTab("lyrics")} />
                <MenuTabItem theme={t} label="Queue" selected={!showRelated() && props.activeTab === "queue"} testID="now-playing-tab-queue" onPress={() => selectTab("queue")} />
                <MenuTabItem theme={t} label="Related" selected={showRelated()} testID="now-playing-tab-related" onPress={selectRelated} />
              </View>
              <If when={hasOutputDevices()}>
                <View testID="now-playing-output-devices" role="button" accessibilityLabel="Output devices" onPress={() => { showMenu.set(false); showOutputs.set(true); }} hoverStyle={{ backgroundColor: parseColorToRgba(t.tokens.ink_active, 0.12) }} focusVisibleStyle={focusStyle(t)} style={{ minHeight: 44, flexDirection: "row", alignItems: "center", gap: 10, borderRadius: 10, paddingLeft: 14, paddingRight: 14 }}>
                  <PreetIcon name="volume" size={15} color={parseColorToRgba(t.tokens.ink_active, 0.78)} />
                  <Text style={{ fontSize: 13, fontWeight: "500", color: parseColorToRgba(t.tokens.ink_active, 0.88) }}>Output devices</Text>
                </View>
              </If>
            </View>
          </If>
          <If when={showOutputs() && hasOutputDevices()}>
            <View style={{ position: "absolute", top: 56, right: compact() ? 12 : 28, zIndex: 10 }}>
              <OutputDevicesPopup theme={t} devices={props.outputDevices ?? []} activeDeviceId={props.activeOutputDeviceId ?? SYSTEM_DEFAULT_DEVICE.id} scanningNetwork={props.scanningNetworkDevices === true} scanError={props.outputDeviceScanError ?? null} onSelectDevice={(deviceId) => props.onSelectOutputDevice?.(deviceId)} onToggleNetworkScan={(enabled) => props.onToggleNetworkScan?.(enabled)} onClose={() => showOutputs.set(false)} />
            </View>
          </If>
        </View>

        <If when={props.error != null}>
          <View testID="now-playing-error" role="alert" style={{ flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap", borderRadius: 12, borderWidth: 1, borderColor: t.tokens.destructive, backgroundColor: t.tokens.surface, marginLeft: compact() ? 16 : 48, marginRight: compact() ? 16 : 48, paddingLeft: 12, paddingRight: 12, paddingTop: 8, paddingBottom: 8 }}>
            <Text style={{ flex: 1, minWidth: 160, fontSize: 13, color: t.tokens.ink_active }}>{errorMessage(props.error)}</Text>
            <StageActionButton theme={t} label="Retry" onPress={props.onRetryPlay} testID="now-playing-retry-play" />
            <StageActionButton theme={t} label="Next" onPress={props.onNextFromError} testID="now-playing-next-from-error" kind="secondary" />
          </View>
        </If>

        <If when={props.track != null} else={
          <View testID="now-playing-empty" style={{ flex: 1, minHeight: 0, alignItems: "center", justifyContent: "center", gap: 14, padding: 24 }}>
            <PreetIcon name="now_playing" size={36} color={parseColorToRgba(t.tokens.ink_active, 0.36)} />
            <Text style={{ fontSize: 18, fontWeight: "600", color: t.tokens.ink_active, textAlign: "center" }}>Nothing playing</Text>
            <StageActionButton theme={t} label="Close" onPress={props.onClose} testID="now-playing-empty-close" kind="secondary" />
          </View>
        }>
          <If when={compact()} else={
            <View style={{ flex: 1, minHeight: 0, width: "100%", maxWidth: 1440, alignSelf: "center", flexDirection: "row", alignItems: "stretch", paddingLeft: 64, paddingRight: 64, paddingBottom: 16 }}>
              <View style={{ width: "44%", minWidth: 0, justifyContent: "center", alignItems: "center", paddingRight: 44 }}><HeroArtwork theme={t} track={props.track} compact={false} /></View>
              <View style={{ width: "56%", minWidth: 0, paddingLeft: 36 }}>{renderRightContent(false)}</View>
            </View>
          }>
            <View style={{ flex: 1, minHeight: 0, gap: 12, paddingLeft: 16, paddingRight: 16, paddingBottom: 12 }}>
              <HeroArtwork theme={t} track={props.track} compact={true} />
              {renderRightContent(true)}
            </View>
          </If>
        </If>

        <View style={{ borderTopWidth: 1, borderTopColor: parseColorToRgba(t.tokens.ink_active, 0.1), backgroundColor: parseColorToRgba(t.tokens.foundation, t.polarity === "dark" ? 0.38 : 0.44), paddingLeft: compact() ? 12 : 24, paddingRight: compact() ? 12 : 24, paddingTop: 6, paddingBottom: 6, flexDirection: compact() ? "column" : "row", alignItems: compact() ? "stretch" : "center", gap: compact() ? 4 : 12 }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <TransportBar theme={t} variant="dock" status={props.status} positionMs={props.positionMs} durationMs={props.durationMs} volume={props.volume} muted={props.muted} repeat={props.repeat} shuffle={props.shuffle} onPlayPause={props.onPlayPause} onPrev={props.onPrev} onNext={props.onNext} onSeekPreview={props.onSeekPreview} onSeekCommit={props.onSeekCommit} onSetVolume={props.onSetVolume} onToggleMute={props.onToggleMute} onToggleShuffle={props.onToggleShuffle} onCycleRepeat={props.onCycleRepeat} />
          </View>
          <View role="group" accessibilityLabel="Now Playing actions" style={{ flexDirection: "row", alignItems: "center", justifyContent: compact() ? "space-around" : "flex-end", gap: 2, flexShrink: 0 }}>
            <If when={props.track !== null && typeof props.onToggleLike === "function"}><View testID="now-playing-like" role="button" accessibilityLabel={props.isLiked ? "Unlike track" : "Like track"} accessibilityState={{ selected: props.isLiked === true }} onPress={() => { if (props.track) props.onToggleLike?.(props.track); }} hoverStyle={{ backgroundColor: parseColorToRgba(t.tokens.ink_active, 0.12) }} focusVisibleStyle={focusStyle(t)} style={{ width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" }}><PreetIcon name="heart" size={18} filled={props.isLiked === true} color={props.isLiked ? t.tokens.accent_vivid : parseColorToRgba(t.tokens.ink_active, 0.72)} /></View></If>
            <View testID="now-playing-dock-lyrics" role="button" accessibilityLabel="Lyrics" accessibilityState={{ selected: !showRelated() && props.activeTab === "lyrics" }} onPress={() => selectTab("lyrics")} hoverStyle={{ backgroundColor: parseColorToRgba(t.tokens.ink_active, 0.12) }} focusVisibleStyle={focusStyle(t)} style={{ width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: !showRelated() && props.activeTab === "lyrics" ? parseColorToRgba(t.tokens.ink_active, 0.14) : "transparent" }}><PreetIcon name="lyrics" size={18} color={!showRelated() && props.activeTab === "lyrics" ? t.tokens.ink_active : parseColorToRgba(t.tokens.ink_active, 0.72)} /></View>
            <View testID="now-playing-dock-queue" role="button" accessibilityLabel="Queue" accessibilityState={{ selected: !showRelated() && props.activeTab === "queue" }} onPress={() => selectTab("queue")} hoverStyle={{ backgroundColor: parseColorToRgba(t.tokens.ink_active, 0.12) }} focusVisibleStyle={focusStyle(t)} style={{ width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: !showRelated() && props.activeTab === "queue" ? parseColorToRgba(t.tokens.ink_active, 0.14) : "transparent" }}><PreetIcon name="queue" size={18} color={!showRelated() && props.activeTab === "queue" ? t.tokens.ink_active : parseColorToRgba(t.tokens.ink_active, 0.72)} /></View>
            <If when={hasOutputDevices()}><View testID="now-playing-dock-devices" role="button" accessibilityLabel="Output devices" accessibilityState={{ selected: showOutputs() }} onPress={() => { showMenu.set(false); showOutputs.set(!showOutputs()); }} hoverStyle={{ backgroundColor: parseColorToRgba(t.tokens.ink_active, 0.12) }} focusVisibleStyle={focusStyle(t)} style={{ width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", backgroundColor: showOutputs() ? parseColorToRgba(t.tokens.ink_active, 0.14) : "transparent" }}><PreetIcon name="radio" size={18} color={showOutputs() ? t.tokens.ink_active : parseColorToRgba(t.tokens.ink_active, 0.72)} /></View></If>
          </View>
        </View>
      </View>
    </View>
  );
}
