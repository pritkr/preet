import { useEffect, useMemo, useReducer, useState } from "react";
import {
  createInitialState,
  reduceState,
  resolveAppTheme,
} from "../clients/nsh_desktop/src/state";
import { FloatingDock } from "./components/FloatingDock";
import { Modals } from "./components/Modals";
import { RightRail } from "./components/RightRail";
import { Sidebar } from "./components/Sidebar";
import { TopBar } from "./components/TopBar";
import { buildThemeCssVariables } from "./lib/web_bridge";
import { HomeAndExploreScreen } from "./screens/HomeAndExploreScreen";
import {
  OfflineScreen,
  SettingsScreen,
  ThemesScreen,
} from "./screens/ManageScreens";
import {
  LyricsScreen,
  NowPlayingScreen,
  VideoWatchScreen,
} from "./screens/PlayerScreens";
import {
  CollectionDetailScreen,
  LibraryScreen,
  SearchScreen,
} from "./screens/SearchAndLibraryScreens";

export function App() {
  const [state, dispatch] = useReducer(reduceState, undefined, () => ({
    ...createInitialState(),
    queueOpen: true,
  }));
  const [commandOpen, setCommandOpen] = useState(false);

  const resolvedTheme = useMemo(() => resolveAppTheme(state), [state]);

  // Apply semantic CSS custom properties on :root whenever theme or artwork changes
  useEffect(() => {
    const vars = buildThemeCssVariables(resolvedTheme);
    const root = document.documentElement;
    for (const [key, value] of Object.entries(vars)) {
      root.style.setProperty(key, value);
    }
  }, [resolvedTheme]);

  // Smooth playback tick (250ms cadence) when playing or toast countdown active
  useEffect(() => {
    if (!state.playing && !state.undoToast && state.lyricsManualScrollMsRemaining <= 0) {
      return;
    }
    const timer = window.setInterval(() => {
      dispatch({ type: "TICK_PLAYBACK", deltaMs: 250 });
    }, 250);
    return () => window.clearInterval(timer);
  }, [state.playing, Boolean(state.undoToast), state.lyricsManualScrollMsRemaining > 0]);

  // Keyboard shortcuts matching Preet NSH desktop spec
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandOpen((prev) => !prev);
        return;
      }
      if (e.key === "Escape" && commandOpen) {
        setCommandOpen(false);
        return;
      }
      const target = e.target as HTMLElement | null;
      const isEditing =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable);
      if (isEditing) return;

      if (e.code === "Space") {
        e.preventDefault();
        dispatch({ type: "TOGGLE_PLAY" });
      } else if (e.key.toLowerCase() === "l") {
        dispatch({ type: "NAVIGATE", route: "lyrics" });
      } else if (e.key.toLowerCase() === "q") {
        dispatch({ type: "TOGGLE_QUEUE" });
      } else if (e.key === "0") {
        dispatch({ type: "RESET_VOLUME_UNITY" });
      } else if (e.key === "1") {
        dispatch({ type: "SELECT_THEME", themeId: "studio" });
      } else if (e.key === "2") {
        dispatch({ type: "SELECT_THEME", themeId: "paper" });
      } else if (e.key === "3") {
        dispatch({ type: "SELECT_THEME", themeId: "nocturne" });
      } else if (e.key === "4") {
        dispatch({ type: "SELECT_THEME", themeId: "sleeve" });
      } else if (e.key === "5") {
        dispatch({ type: "SELECT_THEME", themeId: "blood" });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [commandOpen]);

  const renderMainScreen = () => {
    switch (state.route) {
      case "home":
      case "explore":
        return (
          <HomeAndExploreScreen
            state={state}
            theme={resolvedTheme}
            dispatch={dispatch}
          />
        );
      case "search":
        return (
          <SearchScreen
            state={state}
            theme={resolvedTheme}
            dispatch={dispatch}
          />
        );
      case "library":
        return (
          <LibraryScreen
            state={state}
            theme={resolvedTheme}
            dispatch={dispatch}
          />
        );
      case "collection":
        return (
          <CollectionDetailScreen
            state={state}
            theme={resolvedTheme}
            dispatch={dispatch}
          />
        );
      case "now_playing":
        return (
          <NowPlayingScreen
            state={state}
            theme={resolvedTheme}
            dispatch={dispatch}
          />
        );
      case "lyrics":
        return (
          <LyricsScreen
            state={state}
            theme={resolvedTheme}
            dispatch={dispatch}
          />
        );
      case "offline":
        return (
          <OfflineScreen
            state={state}
            theme={resolvedTheme}
            dispatch={dispatch}
          />
        );
      case "video_watch":
        return (
          <VideoWatchScreen
            state={state}
            theme={resolvedTheme}
            dispatch={dispatch}
          />
        );
      case "themes":
        return (
          <ThemesScreen
            state={state}
            theme={resolvedTheme}
            dispatch={dispatch}
          />
        );
      case "settings":
        return (
          <SettingsScreen
            state={state}
            theme={resolvedTheme}
            dispatch={dispatch}
          />
        );
      default:
        return (
          <HomeAndExploreScreen
            state={state}
            theme={resolvedTheme}
            dispatch={dispatch}
          />
        );
    }
  };

  return (
    <div
      data-theme={resolvedTheme.theme.id}
      data-polarity={resolvedTheme.polarity}
      className="h-full w-full flex overflow-hidden relative"
      style={{ background: resolvedTheme.ambientBackdrop }}
    >
      <Sidebar
        theme={resolvedTheme}
        activeRoute={state.route}
        activeThemeId={state.activeThemeId}
        dispatch={dispatch}
      />

      <div className="flex-1 min-w-0 h-full flex flex-col overflow-hidden">
        <TopBar
          state={state}
          dispatch={dispatch}
          onOpenCommandPalette={() => setCommandOpen(true)}
        />
        <main className="flex-1 min-h-0 overflow-y-auto">
          {renderMainScreen()}
        </main>
      </div>

      <RightRail state={state} theme={resolvedTheme} dispatch={dispatch} />

      <FloatingDock state={state} theme={resolvedTheme} dispatch={dispatch} />

      <Modals
        state={state}
        dispatch={dispatch}
        commandOpen={commandOpen}
        onCloseCommand={() => setCommandOpen(false)}
      />
    </div>
  );
}

export default App;
