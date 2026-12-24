/** @jsxImportSource ./src/jsx */
/**
 * Preet Native NSH Application Entrypoint (Desktop AppKit/GTK + Android arm64-v8a).
 *
 * Slim composition root wiring:
 * - Reactive semantic theme engine (4 canonical + 6 community themes, Dark/Light/System)
 * - Real preetd UDS IPC client (graceful local fallback when preetd is offline)
 * - Persistent chrome (Sidebar, TopBar with fixed 160x32 update slot, Floating Dock / Mobile Chrome)
 * - All 10+ flagship screens + Queue Drawer + Overlays
 */

import {
  BottomDockChrome,
  OverlayHost,
  RollbackRecoveryBanner,
  SidebarChrome,
  TopBarChrome,
} from "./src/components/Chrome";
import { IPC_CMD, PreetdClient } from "./src/ipc";
import { renderVNode, type RenderedNode, type VNode } from "./src/jsx/jsx-runtime";
import { Box, ScrollView } from "./src/primitives";
import { CollectionDetailScreen } from "./src/screens/CollectionDetailScreen";
import { HomeExploreScreen } from "./src/screens/HomeExploreScreen";
import { LibraryScreen } from "./src/screens/LibraryScreen";
import { LyricsScreen } from "./src/screens/LyricsScreen";
import { NowPlayingScreen } from "./src/screens/NowPlayingScreen";
import { OfflineDownloadsScreen } from "./src/screens/OfflineDownloadsScreen";
import { QueueDrawer } from "./src/screens/QueueDrawer";
import { SearchScreen } from "./src/screens/SearchScreen";
import { SettingsScreen, VideoWatchScreen } from "./src/screens/SettingsAndWatchScreen";
import { ThemeGalleryScreen } from "./src/screens/ThemeGalleryScreen";
import {
  createInitialState,
  createStore,
  getViewportMetrics,
  mapKeyboardShortcut,
  resolveAppTheme,
  type AppAction,
  type AppState,
  type AppStore,
  type KeyEventLike,
} from "./src/state";
import { UI_FONT_STACK } from "./src/themes";

export interface PreetAppProps {
  state: AppState;
  dispatch: (action: AppAction) => void;
}

/**
 * Pure reactive Preet root component. Every single visual surface receives live
 * semantic tokens from resolveAppTheme(state) via inline style objects so theme
 * and Dark/Light switches visibly repaint the entire shell in one instant frame.
 */
export function PreetApp(props: PreetAppProps): VNode {
  const { state, dispatch } = props;
  const theme = resolveAppTheme(state);
  const metrics = getViewportMetrics(state.viewport);
  const t = theme.tokens;

  const renderActiveScreen = () => {
    switch (state.route) {
      case "home":
      case "explore":
        return (
          <HomeExploreScreen
            state={state}
            theme={theme}
            metrics={metrics}
            dispatch={dispatch}
          />
        );
      case "search":
        return (
          <SearchScreen
            state={state}
            theme={theme}
            metrics={metrics}
            dispatch={dispatch}
          />
        );
      case "library":
        return (
          <LibraryScreen
            state={state}
            theme={theme}
            metrics={metrics}
            dispatch={dispatch}
          />
        );
      case "collection":
        return (
          <CollectionDetailScreen
            state={state}
            theme={theme}
            metrics={metrics}
            dispatch={dispatch}
          />
        );
      case "now_playing":
        return (
          <NowPlayingScreen
            state={state}
            theme={theme}
            metrics={metrics}
            dispatch={dispatch}
          />
        );
      case "lyrics":
        return (
          <LyricsScreen
            state={state}
            theme={theme}
            metrics={metrics}
            dispatch={dispatch}
          />
        );
      case "offline":
        return (
          <OfflineDownloadsScreen
            state={state}
            theme={theme}
            metrics={metrics}
            dispatch={dispatch}
          />
        );
      case "themes":
        return (
          <ThemeGalleryScreen
            state={state}
            theme={theme}
            metrics={metrics}
            dispatch={dispatch}
          />
        );
      case "settings":
        return (
          <SettingsScreen
            state={state}
            theme={theme}
            metrics={metrics}
            dispatch={dispatch}
          />
        );
      case "video_watch":
        return (
          <VideoWatchScreen
            state={state}
            theme={theme}
            metrics={metrics}
            dispatch={dispatch}
          />
        );
    }
  };

  return (
    <Box
      testId="app-root"
      data-theme-id={theme.theme.id}
      data-polarity={theme.polarity}
      data-palette-id={theme.paletteId}
      data-viewport={state.viewport}
      style={{
        width: metrics.width,
        height: metrics.height,
        backgroundColor: t.foundation,
        background: theme.ambientBackdrop,
        color: t.ink_active,
        borderColor: t.border,
        fontFamily: UI_FONT_STACK,
        flexDirection: metrics.isMobile ? "column" : "row",
        overflow: "hidden",
      }}
    >
      <SidebarChrome
        state={state}
        theme={theme}
        metrics={metrics}
        dispatch={dispatch}
      />

      <Box
        testId="app-main-column"
        style={{
          flex: 1,
          height: "100%",
          backgroundColor: t.foundation,
          color: t.ink_active,
          justifyContent: "space-between",
          overflow: "hidden",
        }}
      >
        <TopBarChrome
          state={state}
          theme={theme}
          metrics={metrics}
          dispatch={dispatch}
        />

        <RollbackRecoveryBanner
          state={state}
          theme={theme}
          dispatch={dispatch}
        />

        <ScrollView
          testId="app-content-scroll"
          style={{
            flex: 1,
            padding: metrics.isMobile ? 14 : 28,
            backgroundColor: t.foundation,
          }}
        >
          {renderActiveScreen()}
        </ScrollView>

        <BottomDockChrome
          state={state}
          theme={theme}
          metrics={metrics}
          dispatch={dispatch}
        />
      </Box>

      <QueueDrawer
        state={state}
        theme={theme}
        metrics={metrics}
        dispatch={dispatch}
      />

      <OverlayHost state={state} theme={theme} dispatch={dispatch} />
    </Box>
  );
}

/**
 * Runtime controller connecting AppStore + PreetdClient IPC + Keyboard shortcuts.
 */
export interface PreetAppController {
  store: AppStore;
  ipc: PreetdClient;
  dispatch: (action: AppAction) => AppState;
  handleKeyDown: (event: KeyEventLike) => boolean;
  syncDaemonStatus: () => Promise<void>;
  render: () => RenderedNode;
}

function forwardActionToDaemon(ipc: PreetdClient, action: AppAction, nextState: AppState): void {
  let promise: Promise<unknown> | null = null;
  switch (action.type) {
    case "TOGGLE_PLAY":
      promise = ipc.sendCommand({ code: IPC_CMD.TOGGLE });
      break;
    case "NEXT_TRACK":
      promise = ipc.sendCommand({ code: IPC_CMD.NEXT });
      break;
    case "PREV_TRACK":
      promise = ipc.sendCommand({ code: IPC_CMD.PREV });
      break;
    case "SEEK_MS":
      promise = ipc.sendCommand({ code: IPC_CMD.SEEK_MS, argU64: nextState.positionMs });
      break;
    case "SET_VOLUME":
    case "CONFIRM_BOOST_SAFETY":
    case "RESET_VOLUME_UNITY":
    case "SWITCH_AUDIO_DEVICE":
      promise = ipc.sendCommand({ code: IPC_CMD.VOLUME, argU64: nextState.volumePct });
      break;
    case "SELECT_THEME":
      promise = ipc.sendCommand({ code: IPC_CMD.THEME_SET, argStr: nextState.activeThemeId });
      break;
    case "SET_UPDATE_CHANNEL":
      promise = ipc.sendCommand({ code: IPC_CMD.UPDATE_CHANNEL, argStr: nextState.updater.channel });
      break;
    case "SET_UPDATE_POLICY":
      promise = ipc.sendCommand({ code: IPC_CMD.UPDATE_POLICY, argStr: nextState.updater.policy });
      break;
    default:
      return;
  }
  promise.catch(() => {
    // Graceful local mode — never crash if preetd is not running.
  });
}

export function createPreetAppController(
  initialState: AppState = createInitialState(),
  options: { socketPath?: string; autoForwardIpc?: boolean } = {},
): PreetAppController {
  const store = createStore(initialState);
  const ipc = new PreetdClient(options.socketPath);
  const autoForward = options.autoForwardIpc ?? false;

  const dispatch = (action: AppAction): AppState => {
    const next = store.dispatch(action);
    if (autoForward) {
      forwardActionToDaemon(ipc, action, next);
    }
    return next;
  };

  return {
    store,
    ipc,
    dispatch,
    handleKeyDown: (event: KeyEventLike) => {
      const mapped = mapKeyboardShortcut(store.getState(), event);
      if (!mapped) return false;
      dispatch(mapped);
      return true;
    },
    syncDaemonStatus: async () => {
      const result = await ipc.sendCommand({ code: IPC_CMD.STATUS });
      store.dispatch({ type: "SET_DAEMON_STATE", daemon: result.state });
    },
    render: () => {
      const tree = renderVNode(<PreetApp state={store.getState()} dispatch={dispatch} />);
      if (!tree) {
        throw new Error("PreetApp returned null tree");
      }
      return tree;
    },
  };
}

/** Default NSH entry component export. */
const defaultController = createPreetAppController();

export default function App(): VNode {
  return (
    <PreetApp
      state={defaultController.store.getState()}
      dispatch={defaultController.dispatch}
    />
  );
}
