// Preet desktop v1 UI prop contracts (type-only, shared by all native components).
// Workers implement components against these interfaces; NativeApp wires them to the runtime.

import type { ResolvedTheme } from "../themes";
import type {
  AuthStatus,
  BridgeHealth,
  CollectionDetail,
  CollectionRef,
  HomeSection,
  LyricsResult,
  PlaybackErrorKind,
  PlaybackSnapshot,
  PlaylistRecord,
  QueueEntry,
  QueueUndoToken,
  RepeatMode,
  RouteId,
  SearchResults,
  SessionSettings,
  Track,
  PlaybackStatus,
} from "../model/v1_contracts";

export type LayoutMode = "expanded" | "rail" | "compact";

export interface LibraryAlbum {
  readonly key: string;
  readonly title: string;
  readonly artist: string;
  readonly artworkUrl?: string;
  readonly tracks: readonly Track[];
}

// ---- Shell ----

export interface SidebarNavProps {
  readonly theme: ResolvedTheme;
  readonly mode: LayoutMode;
  readonly activeRoute: RouteId | "explore" | "rooms" | "video";
  readonly isDesktop: boolean;
  readonly titleBarHeight: number;
  readonly accountLabel: string;
  readonly accountActive: boolean;
  readonly accountStatus?: "guest" | "signed_in" | "expired";
  readonly onNavigate: (route: "home" | "library") => void;
  readonly onNavigateExplore?: () => void;
  readonly onNavigateRooms?: () => void;
  readonly onOpenSettings: () => void;
  readonly onOpenAccount: () => void;
}

export interface TopBarProps {
  readonly theme: ResolvedTheme;
  readonly mode: LayoutMode;
  readonly height: number;
  readonly query: string;
  readonly focusSearchTick: () => number;
  readonly canBack: boolean;
  readonly canForward: boolean;
  readonly miniPlayerOpen?: boolean;
  readonly onBack: () => void;
  readonly onForward: () => void;
  readonly onQueryChange: (query: string) => void;
  readonly onSearchSubmit: (query: string) => void;
  readonly onClearSearch: () => void;
  readonly onOpenPalette?: () => void;
  readonly onToggleMiniPlayer?: () => void;
  readonly avatarUrl?: string;
  readonly accountLabel?: string;
  readonly accountActive?: boolean;
  readonly accountStatus?: "guest" | "signed_in" | "expired";
  readonly onOpenAccount?: () => void;
}

export interface FloatingDockProps {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;
  readonly mode: LayoutMode;
  readonly track: Track | null;
  readonly status: PlaybackStatus;
  readonly positionMs: number;
  readonly durationMs: number;
  readonly volume: number;
  readonly muted: boolean;
  readonly repeat: RepeatMode;
  readonly shuffle: boolean;
  readonly nowPlayingOpen: boolean;
  readonly mediaMode?: "audio" | "video";
  readonly outputDevicesOpen?: boolean;
  readonly miniPlayerOpen?: boolean;
  readonly onPlayPause: () => void;
  readonly onPrev: () => void;
  readonly onNext: () => void;
  readonly onSeekPreview: (positionMs: number) => void;
  readonly onSeekCommit: (positionMs: number) => void;
  readonly onOpenNowPlaying: () => void;
  readonly onToggleLyrics: () => void;
  readonly onToggleQueue: () => void;
  readonly onToggleMediaMode?: () => void;
  readonly onToggleOutputDevices?: () => void;
  readonly onToggleMiniPlayer?: () => void;
  readonly onSetVolume: (pct: number) => void;
  readonly onToggleMute: () => void;
  readonly onToggleShuffle: () => void;
  readonly onCycleRepeat: () => void;
}

// ---- Shared transport ----

export interface TransportBarProps {
  readonly theme: ResolvedTheme;
  readonly variant: "dock" | "stage";
  readonly status: PlaybackStatus;
  readonly positionMs: number;
  readonly durationMs: number;
  readonly volume: number;
  readonly muted: boolean;
  readonly repeat: RepeatMode;
  readonly shuffle: boolean;
  readonly onPlayPause: () => void;
  readonly onPrev: () => void;
  readonly onNext: () => void;
  readonly onSeekPreview: (positionMs: number) => void;
  readonly onSeekCommit: (positionMs: number) => void;
  readonly onSetVolume: (pct: number) => void;
  readonly onToggleMute: () => void;
  readonly onToggleShuffle: () => void;
  readonly onCycleRepeat: () => void;
}

// ---- Browse ----

export interface HomeViewProps {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;
  readonly mode: LayoutMode;
  readonly sections: readonly HomeSection[];
  readonly loading: boolean;
  readonly refreshing: boolean;
  readonly error: string | null;
  readonly onRetry: () => void;
  readonly onPlayTrack: (track: Track, seed?: readonly Track[]) => void;
  readonly onPlayNext: (track: Track) => void;
  readonly onAddToQueue: (track: Track) => void;
  readonly onOpenCollection: (ref: CollectionRef) => void;
  readonly onSearch: () => void;
  readonly likedIds: readonly string[];
  readonly onToggleLike: (track: Track) => void;
}

export interface SearchViewProps {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;
  readonly mode: LayoutMode;
  readonly query: string;
  readonly loading: boolean;
  readonly error: string | null;
  readonly results: SearchResults | null;
  readonly onRetry: () => void;
  readonly onClear: () => void;
  readonly onPlayTrack: (track: Track, seed?: readonly Track[]) => void;
  readonly onPlayNext: (track: Track) => void;
  readonly onAddToQueue: (track: Track) => void;
  readonly onOpenCollection: (ref: CollectionRef) => void;
  readonly likedIds: readonly string[];
  readonly onToggleLike: (track: Track) => void;
}

export interface CollectionDetailViewProps {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;
  readonly mode: LayoutMode;
  readonly detail: CollectionDetail | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly onBack: () => void;
  readonly onRetry: () => void;
  readonly onPlayTrack: (track: Track, seed?: readonly Track[]) => void;
  readonly onPlayAll: (tracks: readonly Track[], startIndex: number) => void;
  readonly onPlayNext: (track: Track) => void;
  readonly onAddToQueue: (track: Track) => void;
  readonly likedIds: readonly string[];
  readonly onToggleLike: (track: Track) => void;
}

export interface TrackCardProps {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;
  readonly title: string;
  readonly subtitle?: string;
  readonly artworkUrl?: string;
  readonly onPress: () => void;
  readonly testID?: string;
}

// ---- Library ----

export interface LibraryViewProps {
  readonly theme: ResolvedTheme;
  readonly allowAmbient: boolean;
  readonly mode: LayoutMode;
  readonly activeTab: "songs" | "albums" | "playlists";
  readonly onTabChange: (tab: "songs" | "albums" | "playlists") => void;
  readonly likes: readonly Track[];
  readonly albums: readonly LibraryAlbum[];
  readonly playlists: readonly PlaylistRecord[];
  readonly loading: boolean;
  readonly error: string | null;
  readonly authStatus: AuthStatus | null;
  readonly onRetry: () => void;
  readonly onPlayTrack: (track: Track, seed?: readonly Track[]) => void;
  readonly onPlayPlaylist: (playlist: PlaylistRecord) => void;
  readonly onPlayNext: (track: Track) => void;
  readonly onAddToQueue: (track: Track) => void;
  readonly onToggleLike: (track: Track) => void;
  readonly onCreatePlaylist: (name: string) => void;
  readonly onDeletePlaylist: (id: string) => void;
  readonly onSignIn: () => void;
  readonly onSearch: () => void;
  readonly likedIds: readonly string[];
}

// ---- Player ----

export interface LyricsPanelProps {
  readonly theme: ResolvedTheme;
  readonly lyrics: LyricsResult | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly positionMs: number;
  readonly compact: boolean;
  readonly onSeek: (positionMs: number) => void;
  readonly onRetry: () => void;
}

export interface QueuePanelProps {
  readonly theme: ResolvedTheme;
  readonly nowPlaying: Track | null;
  readonly activeEntryId: string | null;
  readonly queue: readonly QueueEntry[];
  readonly isPlaying: boolean;
  readonly lastUndo: QueueUndoToken | null;
  readonly onSelectEntry: (entryId: string) => void;
  readonly onMoveEntry: (entryId: string, direction: "up" | "down") => void;
  readonly onRemoveEntry: (entryId: string) => void;
  readonly onUndoRemove: () => void;
  readonly testID?: string;
}

export interface NowPlayingStageProps {
  readonly theme: ResolvedTheme;
  readonly mode: LayoutMode;
  readonly allowAmbient: boolean;
  readonly track: Track | null;
  readonly status: PlaybackStatus;
  readonly positionMs: number;
  readonly durationMs: number;
  readonly volume: number;
  readonly muted: boolean;
  readonly repeat: RepeatMode;
  readonly shuffle: boolean;
  readonly activeTab: "lyrics" | "queue";
  readonly lyrics: LyricsResult | null;
  readonly lyricsLoading: boolean;
  readonly lyricsError: string | null;
  readonly queue: readonly QueueEntry[];
  readonly activeEntryId: string | null;
  readonly lastUndo: QueueUndoToken | null;
  readonly error: PlaybackErrorKind | null;
  readonly onClose: () => void;
  readonly onTabChange: (tab: "lyrics" | "queue") => void;
  readonly onPlayPause: () => void;
  readonly onPrev: () => void;
  readonly onNext: () => void;
  readonly onSeekPreview: (positionMs: number) => void;
  readonly onSeekCommit: (positionMs: number) => void;
  readonly onSetVolume: (pct: number) => void;
  readonly onToggleMute: () => void;
  readonly onToggleShuffle: () => void;
  readonly onCycleRepeat: () => void;
  readonly onSelectEntry: (entryId: string) => void;
  readonly onMoveEntry: (entryId: string, direction: "up" | "down") => void;
  readonly onRemoveEntry: (entryId: string) => void;
  readonly onUndoRemove: () => void;
  readonly onRetryPlay: () => void;
  readonly onNextFromError: () => void;
  readonly onSeekLyrics: (positionMs: number) => void;
  readonly onRetryLyrics: () => void;
}

// ---- Settings / account ----

export type AppearanceChoice = "system" | "light" | "dark";

export interface SettingsViewProps {
  readonly theme: ResolvedTheme;
  readonly appearance: AppearanceChoice;
  readonly reduceMotion: boolean;
  readonly authStatus: AuthStatus | null;
  readonly authLoading: boolean;
  readonly authError: string | null;
  readonly bridgeOnline: boolean;
  readonly onAppearanceChange: (appearance: AppearanceChoice) => void;
  readonly onToggleReduceMotion: (value: boolean) => void;
  readonly onRefreshAuth: () => void;
  readonly onImportCookies: (cookieHeader: string) => void;
  readonly onSwitchChannel: (channelId: string) => void;
  readonly onSignOut: () => void;
  readonly onClose: () => void;
}
