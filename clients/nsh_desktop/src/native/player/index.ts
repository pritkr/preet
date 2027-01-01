// Preet desktop — player module barrel (stage, lyrics, queue, transport, backdrop, devices, mini).
export { NowPlayingStage } from "./NowPlayingStage";
export type { StageProps } from "./NowPlayingStage";
export { LyricsPanel } from "./LyricsPanel";
export type { ExtendedLyricsPanelProps } from "./LyricsPanel";
export { QueuePanel } from "./QueuePanel";
export type { ExtendedQueuePanelProps } from "./QueuePanel";
export { TransportBar } from "./TransportBar";
export { StageMediaPane } from "./StageMediaPane";
export type { StageMediaPaneProps, StageMediaMode } from "./StageMediaPane";
export { DynamicBackground, colorToVec4 } from "./DynamicBackground";
export type { DynamicBackgroundProps } from "./DynamicBackground";
export { OutputDevicesPopup } from "./OutputDevicesPopup";
export type { OutputDevicesPopupProps } from "./OutputDevicesPopup";
export { MiniPlayer } from "./MiniPlayer";
export type { MiniPlayerProps } from "./MiniPlayer";
export {
  SYSTEM_DEFAULT_DEVICE,
  createInitialOutputDeviceState,
  partitionOutputDevices,
  selectOutputDevice,
  setNetworkScanning,
} from "./output_devices";
export type {
  AudioOutputDevice,
  AudioOutputKind,
  OutputDeviceState,
  OutputDevicePartition,
} from "./output_devices";
export {
  formatMiniSubtitle,
  shouldShowMiniPlayer,
  clampMiniPosition,
  miniProgressRatio,
} from "./mini_player";
export * from "./player_helpers";
