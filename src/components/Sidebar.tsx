import {
  Disc3,
  Download,
  Home,
  Library,
  MicVocal,
  Moon,
  Palette,
  Search,
  Settings,
  Sun,
  Tv,
} from "lucide-react";
import type { ReactNode } from "react";
import type { AppAction, RouteId } from "../../clients/nsh_desktop/src/state";
import type { ResolvedTheme, ThemeId } from "../../clients/nsh_desktop/src/themes";
import { WEB_NAV_ITEMS } from "../lib/web_bridge";

interface SidebarProps {
  theme: ResolvedTheme;
  activeRoute: RouteId;
  activeThemeId: ThemeId;
  dispatch: (action: AppAction) => void;
}

const ROUTE_ICONS: Partial<Record<RouteId, ReactNode>> = {
  home: <Home className="w-[18px] h-[18px]" />,
  search: <Search className="w-[18px] h-[18px]" />,
  library: <Library className="w-[18px] h-[18px]" />,
  now_playing: <Disc3 className="w-[18px] h-[18px]" />,
  lyrics: <MicVocal className="w-[18px] h-[18px]" />,
  offline: <Download className="w-[18px] h-[18px]" />,
  video_watch: <Tv className="w-[18px] h-[18px]" />,
  themes: <Palette className="w-[18px] h-[18px]" />,
  settings: <Settings className="w-[18px] h-[18px]" />,
};

const QUICK_THEMES: ReadonlyArray<{ id: ThemeId; label: string }> = [
  { id: "studio", label: "Studio" },
  { id: "paper", label: "Paper" },
  { id: "nocturne", label: "Nocturne" },
  { id: "sleeve", label: "Sleeve" },
  { id: "blood", label: "Blood" },
];

export function Sidebar({
  theme,
  activeRoute,
  activeThemeId,
  dispatch,
}: SidebarProps) {
  const isDark = theme.polarity === "dark";

  return (
    <>
      {/* Desktop Sidebar */}
      <aside
        aria-label="Primary navigation"
        className="hidden md:flex flex-col justify-between w-[232px] shrink-0 h-full preet-glass-sidebar px-4 py-5 select-none z-20"
      >
        <div className="flex flex-col gap-5 overflow-y-auto">
          {/* Brand Wordmark */}
          <div className="px-2 flex items-center justify-between">
            <div>
              <div className="text-[22px] font-bold tracking-tight text-[var(--preet-ink-active)] leading-tight">
                Preet
              </div>
              <div className="text-xs text-[var(--preet-ink-distant)] mt-0.5">
                {theme.theme.name} · {theme.polarity}
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                dispatch({
                  type: "SET_APPEARANCE_MODE",
                  mode: isDark ? "light" : "dark",
                })
              }
              aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
              title={isDark ? "Switch to light mode" : "Switch to dark mode"}
              className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--preet-ink-middle)] hover:text-[var(--preet-ink-active)] hover:bg-[var(--preet-elevated)] transition-colors cursor-pointer"
            >
              {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>

          {/* Navigation Links */}
          <nav aria-label="Main sections" className="flex flex-col gap-1">
            {WEB_NAV_ITEMS.map((item) => {
              const isSelected =
                activeRoute === item.id ||
                (item.id === "library" && activeRoute === "collection");
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() =>
                    item.id === "video_watch"
                      ? dispatch({ type: "ENTER_VIDEO_WATCH" })
                      : dispatch({ type: "NAVIGATE", route: item.id })
                  }
                  aria-current={isSelected ? "page" : undefined}
                  className={`w-full flex items-center justify-between px-3 h-10 rounded-xl text-sm font-medium transition-colors cursor-pointer ${
                    isSelected
                      ? "bg-[var(--preet-elevated)] text-[var(--preet-ink-active)] border border-[var(--preet-border)]"
                      : "text-[var(--preet-ink-middle)] hover:text-[var(--preet-ink-active)] hover:bg-[var(--preet-surface)]"
                  }`}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <span
                      className={
                        isSelected
                          ? "text-[var(--preet-accent)]"
                          : "text-[var(--preet-ink-distant)]"
                      }
                    >
                      {ROUTE_ICONS[item.id]}
                    </span>
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.shortcut ? (
                    <span className="text-[11px] font-mono text-[var(--preet-ink-distant)]">
                      {item.shortcut}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Quick Theme Switcher */}
        <div className="pt-3 border-t border-[var(--preet-border)] flex flex-col gap-2">
          <div className="px-1 text-[11px] font-medium uppercase tracking-wider text-[var(--preet-ink-distant)]">
            Quick Theme
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {QUICK_THEMES.map((t) => {
              const active = activeThemeId === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => dispatch({ type: "SELECT_THEME", themeId: t.id })}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-medium text-left transition-colors cursor-pointer border ${
                    active
                      ? "bg-[var(--preet-accent)] text-[var(--preet-on-accent)] border-transparent"
                      : "bg-[var(--preet-surface)] text-[var(--preet-ink-near)] border-[var(--preet-border)] hover:bg-[var(--preet-elevated)]"
                  }`}
                >
                  {t.label}
                </button>
              );
            })}
          </div>
        </div>
      </aside>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 h-16 bg-[var(--preet-surface)] border-t border-[var(--preet-border)] flex items-center justify-around px-2 z-30"
      >
        {(["home", "search", "library", "lyrics", "themes", "settings"] as RouteId[]).map(
          (id) => {
            const item = WEB_NAV_ITEMS.find((n) => n.id === id)!;
            const active = activeRoute === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => dispatch({ type: "NAVIGATE", route: id })}
                aria-current={active ? "page" : undefined}
                className={`flex flex-col items-center justify-center min-w-[48px] min-h-[48px] rounded-xl gap-1 text-[11px] font-medium cursor-pointer ${
                  active
                    ? "text-[var(--preet-accent)]"
                    : "text-[var(--preet-ink-distant)]"
                }`}
              >
                {ROUTE_ICONS[id]}
                <span>{item.label}</span>
              </button>
            );
          },
        )}
      </nav>
    </>
  );
}
