// Preet desktop v1 — route host delegating active route rendering out of NativeApp.
// Keeps NativeApp.tsx thin while supporting opt-in Subscriptions, Channel, and Shorts views
// via safe optional controller accessors.

import { View, effect, signal } from "nsh";
import type { ResolvedTheme } from "../themes";
import type { ChannelCommunityPost, ChannelHeaderInfo, ChannelPlaylistItem, ChannelTabId } from "../api/subscriptions";
import type { SubscriptionFeedItem, SubscriptionGroup } from "../model/subscription_groups";
import type { AppController } from "./app_controller";
import type { LayoutMode } from "./v1_props";
import { HomeView } from "./browse/HomeView";
import { BrowseExploreView } from "./browse/BrowseExploreView";
import { SearchView } from "./browse/SearchView";
import { CollectionDetailView } from "./browse/CollectionDetailView";
import { ShortsView, type ShortsItem } from "./browse/ShortsView";
import { LibraryView } from "./library/LibraryView";
import { ListenTogetherView } from "./rooms/ListenTogetherView";
import { MusicVideoView } from "./video/MusicVideoView";
import { SubscriptionsView } from "./subscriptions/SubscriptionsView";
import { ChannelView } from "./subscriptions/ChannelView";
import type { SubscriptionsControllerState } from "./subscriptions/subscriptions_controller";

export interface AppRoutesProps {
  readonly theme: ResolvedTheme;
  readonly mode: LayoutMode;
  readonly allowAmbient: boolean;
  readonly controller: AppController;
}

/** Optional Lane 1 controller extensions for Subscriptions, Channel, and Shorts. */
interface OptionalRouteController {
  readonly subscriptionsItems?: () => readonly SubscriptionFeedItem[];
  readonly subscriptionsGroups?: () => readonly SubscriptionGroup[];
  readonly subscriptionsActiveGroupId?: () => string | null;
  readonly subscriptionsUnreadCounts?: () => Readonly<Record<string, number>>;
  readonly subscriptionsUnseenCount?: () => number;
  readonly subscriptionsState?: () => SubscriptionsControllerState | undefined;
  readonly setSubscriptionsState?: (next: SubscriptionsControllerState) => void;
  readonly subscriptionsLoading?: () => boolean;
  readonly subscriptionsError?: () => string | null;
  readonly subscriptionsSource?: () => "innertube" | "rss" | "empty";
  readonly subscriptionsHasMore?: () => boolean;
  readonly selectSubscriptionGroup?: (groupId: string | null) => void;
  readonly refreshSubscriptions?: () => void;
  readonly markAllSubscriptionsSeen?: () => void;
  readonly markSubscriptionItemSeen?: (videoId: string) => void;
  readonly loadMoreSubscriptions?: () => void;
  readonly openSubscriptionItem?: (item: SubscriptionFeedItem) => void;
  readonly openChannel?: (channelId: string, channelTitle?: string) => void;
  readonly channelHeader?: () => ChannelHeaderInfo | null;
  readonly channelActiveTab?: () => ChannelTabId;
  readonly channelItems?: () => readonly SubscriptionFeedItem[];
  readonly channelPlaylists?: () => readonly ChannelPlaylistItem[];
  readonly channelCommunityPosts?: () => readonly ChannelCommunityPost[];
  readonly channelLoading?: () => boolean;
  readonly channelError?: () => string | null;
  readonly channelSubscribed?: () => boolean;
  readonly channelNotifyEnabled?: () => boolean;
  readonly channelMemberGroups?: () => readonly SubscriptionGroup[];
  readonly channelUnseenCount?: () => number;
  readonly selectChannelTab?: (tab: ChannelTabId) => void;
  readonly toggleChannelSubscribe?: (channelId: string, nextSubscribed: boolean) => void;
  readonly toggleChannelNotify?: (channelId: string, nextEnabled: boolean) => void;
  readonly retryChannel?: () => void;
  readonly shortsItems?: () => readonly ShortsItem[];
  readonly shortsLoading?: () => boolean;
  readonly shortsError?: () => string | null;
  readonly shortsEnabled?: () => boolean;
  readonly setShortsEnabled?: (enabled: boolean) => void;
  readonly reloadShorts?: () => void;
  readonly shortsActiveIndex?: () => number;
  readonly setShortsActiveIndex?: (index: number) => void;
  readonly openShort?: (item: ShortsItem) => void;
}

export function AppRoutes(props: AppRoutesProps) {
  const t = props.theme;
  const mode = props.mode;
  const ambient = props.allowAmbient;
  const c = props.controller;
  const ext = c as unknown as OptionalRouteController;
  const route = (): string => c.activeRoute();
  const likedIds = (): string[] => c.likes().map((track) => track.videoId);

  // Lightweight route content transition (opacity + subtle 6px rise on genuine route changes).
  const routeShown = signal(true);
  let lastRoute = route();
  let routeRaf: number | null = null;
  effect(() => {
    const nextRoute = route();
    if (nextRoute === lastRoute) return;
    lastRoute = nextRoute;
    if (routeRaf !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(routeRaf);
      routeRaf = null;
    }
    if (t.reducedMotion || typeof requestAnimationFrame !== "function") {
      routeShown.set(true);
      return;
    }
    routeShown.set(false);
    routeRaf = requestAnimationFrame(() => {
      routeRaf = null;
      routeShown.set(true);
    });
  });

  const openFeedItem = (item: SubscriptionFeedItem) => {
    if (ext.openSubscriptionItem) {
      ext.openSubscriptionItem(item);
      return;
    }
    c.playTrack({ videoId: item.videoId, title: item.title, artist: item.channelTitle });
  };

  const openShortItem = (item: ShortsItem) => {
    if (ext.openShort) {
      ext.openShort(item);
      return;
    }
    c.playTrack({
      videoId: item.videoId,
      title: item.title ?? "Untitled Short",
      artist: item.channel ?? item.artist ?? "Unknown channel",
    });
  };

  return (
    <View
      style={{
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        opacity: routeShown() ? 1 : 0,
        transform: routeShown() ? "translateY(0px)" : "translateY(6px)",
        ...(t.reducedMotion
          ? {}
          : {
              transitionProperty: "opacity, transform",
              transitionDuration: 180,
              transitionTimingFunction: "cubic-bezier(0.2, 0.8, 0.2, 1)",
            }),
      }}
    >
      <If when={route() === "home"}>
        <HomeView
          theme={t}
          allowAmbient={ambient}
          mode={mode}
          sections={c.homeSections()}
          loading={c.homeLoading()}
          refreshing={c.homeRefreshing()}
          error={c.homeError()}
          onRetry={() => c.reloadHome()}
          onPlayTrack={(track, seed) => c.playTrack(track, seed)}
          onPlayNext={(track) => c.playNext(track)}
          onAddToQueue={(track) => c.addToQueue(track)}
          onOpenCollection={(ref) => c.openCollection(ref)}
          onSearch={() => c.focusSearch()}
          likedIds={likedIds()}
          onToggleLike={(track) => c.toggleLike(track)}
        />
      </If>
      <If when={route() === "explore"}>
        <BrowseExploreView
          theme={t}
          allowAmbient={ambient}
          mode={mode}
          sections={c.homeSections()}
          loading={c.homeLoading()}
          error={c.homeError()}
          onRetry={() => c.reloadHome()}
          onPlayTrack={(track, seed) => c.playTrack(track, seed)}
          onPlayNext={(track) => c.playNext(track)}
          onAddToQueue={(track) => c.addToQueue(track)}
          onOpenCollection={(ref) => c.openCollection(ref)}
          onSelectMood={(mood) => c.searchMood(mood)}
          onSearch={() => c.focusSearch()}
          likedIds={likedIds()}
          onToggleLike={(track) => c.toggleLike(track)}
          activeTrackId={c.activeTrack()?.videoId ?? null}
        />
      </If>
      <If when={route() === "search"}>
        <SearchView
          theme={t}
          allowAmbient={ambient}
          mode={mode}
          query={c.searchInput()}
          loading={c.searchLoading()}
          error={c.searchError()}
          results={c.searchResults()}
          onRetry={() => c.retrySearch()}
          onClear={() => c.clearSearch()}
          onPlayTrack={(track, seed) => c.playTrack(track, seed)}
          onPlayNext={(track) => c.playNext(track)}
          onAddToQueue={(track) => c.addToQueue(track)}
          onOpenCollection={(ref) => c.openCollection(ref)}
          likedIds={likedIds()}
          onToggleLike={(track) => c.toggleLike(track)}
        />
      </If>
      <If when={route() === "library"}>
        <LibraryView
          theme={t}
          allowAmbient={ambient}
          mode={mode}
          activeTab={c.nav().active.libraryTab ?? "songs"}
          extendedTab={c.extendedLibraryTab()}
          onTabChange={(tab) => c.changeLibraryTab(tab)}
          onExtendedTabChange={(tab) => c.changeExtendedLibraryTab(tab)}
          likes={c.likes()}
          albums={c.albums()}
          artists={c.artists()}
          playlists={c.playlists()}
          history={c.history()}
          downloads={c.downloads()}
          loading={c.libraryLoading()}
          error={c.libraryError()}
          authStatus={c.authStatus()}
          onRetry={() => c.reloadLibrary()}
          onPlayTrack={(track, seed) => c.playTrack(track, seed)}
          onPlayPlaylist={(playlist) => c.playPlaylist(playlist)}
          onPlayNext={(track) => c.playNext(track)}
          onAddToQueue={(track) => c.addToQueue(track)}
          onToggleLike={(track) => c.toggleLike(track)}
          onCreatePlaylist={(name) => c.createPlaylist(name)}
          onDeletePlaylist={(id) => c.deletePlaylist(id)}
          onRenamePlaylist={(id, name) => c.renamePlaylist(id, name)}
          onRemoveFromPlaylist={(plId, vid) => c.removeFromPlaylist(plId, vid)}
          onClearHistory={() => c.clearHistory()}
          onDownloadTrack={(track) => c.downloadTrack(track)}
          onRetryDownload={(vid) => c.retryDownload(vid)}
          onRemoveDownload={(vid) => c.removeDownload(vid)}
          onClearCompletedDownloads={() => c.clearCompletedDownloads()}
          onSignIn={() => c.openAccount()}
          onSearch={() => c.focusSearch()}
          likedIds={likedIds()}
        />
      </If>
      <If when={route() === "collection"}>
        <CollectionDetailView
          theme={t}
          allowAmbient={ambient}
          mode={mode}
          detail={c.collectionDetail()}
          loading={c.collectionLoading()}
          error={c.collectionError()}
          onBack={() => c.backOrHome()}
          onRetry={() => c.retryCollection()}
          onPlayTrack={(track, seed) => c.playTrack(track, seed)}
          onPlayAll={(tracks, startIndex) => c.playAll(tracks, startIndex)}
          onPlayNext={(track) => c.playNext(track)}
          onAddToQueue={(track) => c.addToQueue(track)}
          likedIds={likedIds()}
          onToggleLike={(track) => c.toggleLike(track)}
        />
      </If>
      <If when={route() === "rooms"}>
        <ListenTogetherView
          theme={t}
          allowAmbient={ambient}
          mode={mode}
          room={c.roomSnapshot()}
          currentTrack={c.activeTrack()}
          onDisplayNameChange={(name) => c.setRoomDisplayName(name)}
          onStartRoom={(hostName) => c.startRoom(hostName)}
          onJoinRoom={(code, guest) => c.joinRoom(code, guest)}
          onLeaveRoom={() => c.leaveRoom()}
          onToggleCollaborative={(enabled) => c.toggleRoomCollaborative(enabled)}
          onCopyShareUrl={(url) => c.copyRoomShareUrl(url)}
          onPlayQueueItem={(track) => c.playTrack(track)}
          onRemoveQueueItem={(entryId) => c.removeRoomQueueItem(entryId)}
          onClearError={() => c.clearRoomError()}
        />
      </If>
      <If when={route() === "video" && c.currentVideo() !== null}>
        <MusicVideoView
          theme={t}
          mode={mode}
          video={c.currentVideo()!}
          mediaMode={c.mediaMode()}
          streamStatus={c.videoStreamStatus()}
          isPlaying={c.playback().status === "playing"}
          prefs={c.videoPrefs()}
          relatedVideos={c.relatedVideos()}
          upNextVideos={c.relatedVideos()}
          activeVideoId={c.activeTrack()?.videoId ?? null}
          onBack={() => c.backOrHome()}
          onToggleMediaMode={(next) => c.setMediaMode(next)}
          onRetryVideo={() => c.notify("Video stream unavailable in headless preview.")}
          onPlayPause={() => c.playPause()}
          onToggleLike={() => {
            const tr = c.activeTrack();
            if (tr) c.toggleLike(tr);
          }}
          onToggleSubscribe={() => c.openAccount()}
          onToggleSave={() => c.notify("Saved to Watch later queue.")}
          onShare={() => c.notify("Track link copied.")}
          onStartRadio={() => c.notify("Radio starts from current track.")}
          onOpenArtist={(artist) => c.handleSearchSubmit(artist)}
          onQualityChange={(q) => c.setVideoQuality(q)}
          onToggleCaptions={() => c.toggleVideoCaptions()}
          onToggleSponsorBlock={() => c.toggleSponsorBlock()}
          onOpenVideoSettings={() => c.openSettings("music_videos")}
          onSelectVideo={(item) => c.playTrack({ videoId: item.videoId, title: item.title, artist: item.artist })}
          onPlayNextVideo={(item) => c.playNext({ videoId: item.videoId, title: item.title, artist: item.artist })}
        />
      </If>
      <If when={route() === "subscriptions"}>
        <SubscriptionsView
          theme={t}
          items={ext.subscriptionsItems?.() ?? []}
          groups={ext.subscriptionsGroups?.() ?? []}
          activeGroupId={ext.subscriptionsActiveGroupId?.() ?? null}
          unreadCounts={ext.subscriptionsUnreadCounts?.()}
          unseenCount={ext.subscriptionsUnseenCount?.()}
          controllerState={ext.subscriptionsState?.()}
          onControllerStateChange={ext.setSubscriptionsState ? (next) => ext.setSubscriptionsState!(next) : undefined}
          loading={ext.subscriptionsLoading?.() ?? false}
          error={ext.subscriptionsError?.() ?? null}
          source={ext.subscriptionsSource?.() ?? "empty"}
          authenticated={c.accountActive()}
          hasMore={ext.subscriptionsHasMore?.() ?? false}
          onSelectGroup={(groupId) => ext.selectSubscriptionGroup?.(groupId)}
          onRefresh={ext.refreshSubscriptions ? () => ext.refreshSubscriptions!() : undefined}
          onMarkAllSeen={ext.markAllSubscriptionsSeen ? () => ext.markAllSubscriptionsSeen!() : undefined}
          onMarkItemSeen={ext.markSubscriptionItemSeen ? (videoId) => ext.markSubscriptionItemSeen!(videoId) : undefined}
          onOpenItem={openFeedItem}
          onOpenChannel={ext.openChannel ? (id, title) => ext.openChannel!(id, title) : undefined}
          onLoadMore={ext.loadMoreSubscriptions ? () => ext.loadMoreSubscriptions!() : undefined}
        />
      </If>
      <If when={route() === "channel" && (ext.channelHeader?.() ?? null) !== null}>
        <ChannelView
          theme={t}
          header={ext.channelHeader!()!}
          activeTab={ext.channelActiveTab?.() ?? "videos"}
          items={ext.channelItems?.() ?? []}
          playlists={ext.channelPlaylists?.()}
          communityPosts={ext.channelCommunityPosts?.()}
          loading={ext.channelLoading?.() ?? false}
          error={ext.channelError?.() ?? null}
          subscribed={ext.channelSubscribed?.()}
          notifyEnabled={ext.channelNotifyEnabled?.()}
          memberGroups={ext.channelMemberGroups?.()}
          unseenCount={ext.channelUnseenCount?.()}
          onBack={() => c.backOrHome()}
          onSelectTab={(tab) => ext.selectChannelTab?.(tab)}
          onToggleSubscribe={ext.toggleChannelSubscribe ? (id, next) => ext.toggleChannelSubscribe!(id, next) : undefined}
          onToggleNotify={ext.toggleChannelNotify ? (id, next) => ext.toggleChannelNotify!(id, next) : undefined}
          onOpenItem={openFeedItem}
          onRetry={ext.retryChannel ? () => ext.retryChannel!() : undefined}
        />
      </If>
      <If when={route() === "shorts"}>
        <ShortsView
          theme={t}
          mode={mode}
          items={ext.shortsItems?.() ?? []}
          loading={ext.shortsLoading?.() ?? false}
          error={ext.shortsError?.() ?? null}
          enabled={ext.shortsEnabled?.() ?? false}
          onToggleEnabled={ext.setShortsEnabled ? (enabled) => ext.setShortsEnabled!(enabled) : undefined}
          onRetry={ext.reloadShorts ? () => ext.reloadShorts!() : undefined}
          activeIndex={ext.shortsActiveIndex?.() ?? 0}
          onIndexChange={ext.setShortsActiveIndex ? (idx) => ext.setShortsActiveIndex!(idx) : undefined}
          likedIds={likedIds()}
          onToggleLike={(item) =>
            c.toggleLike({
              videoId: item.videoId,
              title: item.title ?? "Untitled Short",
              artist: item.channel ?? item.artist ?? "Unknown channel",
            })
          }
          onOpen={openShortItem}
          onShare={() => c.notify("Short link copied.")}
          onAddToQueue={(item) =>
            c.addToQueue({
              videoId: item.videoId,
              title: item.title ?? "Untitled Short",
              artist: item.channel ?? item.artist ?? "Unknown channel",
            })
          }
          onPlayPause={() => c.playPause()}
          onToggleMute={() => c.toggleMute()}
          isPlaying={c.playback().status === "playing"}
          muted={c.playback().muted}
        />
      </If>
    </View>
  );
}
