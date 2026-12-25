import { Command, ListMusic, Search, Sparkles } from "lucide-react";
import type { AppAction, AppState } from "../../clients/nsh_desktop/src/state";

interface TopBarProps {
  state: AppState;
  dispatch: (action: AppAction) => void;
  onOpenCommandPalette: () => void;
}

export function TopBar({ state, dispatch, onOpenCommandPalette }: TopBarProps) {
  const showUpdateReady =
    state.updater.state === "ready" || state.updater.state === "focused";

  return (
    <header className="h-16 shrink-0 preet-glass-topbar px-4 md:px-6 flex items-center justify-between gap-3 z-20">
      {/* Search Bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          dispatch({ type: "NAVIGATE", route: "search" });
        }}
        className="flex-1 max-w-md relative flex items-center"
      >
        <Search className="w-4 h-4 text-[var(--preet-ink-distant)] absolute left-3.5 pointer-events-none" />
        <input
          type="search"
          aria-label="Search tracks, albums, artists, or lyrics"
          placeholder="Search songs, artists, or Devanagari lyrics..."
          value={state.searchQuery}
          onFocus={() => {
            if (state.route !== "search") {
              dispatch({ type: "NAVIGATE", route: "search" });
            }
          }}
          onChange={(e) =>
            dispatch({ type: "SET_SEARCH_QUERY", query: e.target.value })
          }
          className="w-full h-10 pl-10 pr-4 rounded-xl bg-[var(--preet-surface)] border border-[var(--preet-border)] text-sm text-[var(--preet-ink-active)] placeholder:text-[var(--preet-ink-distant)]"
        />
      </form>

      {/* Right Controls */}
      <div className="flex items-center gap-2 shrink-0">
        {showUpdateReady ? (
          <button
            type="button"
            onClick={() => dispatch({ type: "TRIGGER_UPDATE_RESTART" })}
            className="h-8 px-3 rounded-lg bg-[var(--preet-accent)] text-[var(--preet-on-accent)] text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Update {state.updater.targetVersion}</span>
          </button>
        ) : null}

        <button
          type="button"
          onClick={onOpenCommandPalette}
          aria-label="Open command palette"
          className="h-9 px-3 rounded-xl bg-[var(--preet-surface)] border border-[var(--preet-border)] text-xs font-medium text-[var(--preet-ink-near)] hover:bg-[var(--preet-elevated)] flex items-center gap-2 cursor-pointer"
        >
          <Command className="w-3.5 h-3.5 text-[var(--preet-ink-distant)]" />
          <span className="hidden sm:inline">Commands</span>
          <kbd className="hidden sm:inline font-mono text-[11px] text-[var(--preet-ink-distant)]">
            ⌘K
          </kbd>
        </button>

        <button
          type="button"
          onClick={() => dispatch({ type: "TOGGLE_QUEUE" })}
          aria-label={state.queueOpen ? "Close Up Next panel" : "Open Up Next panel"}
          aria-pressed={state.queueOpen}
          className={`h-9 px-3 rounded-xl border text-xs font-medium flex items-center gap-2 transition-colors cursor-pointer ${
            state.queueOpen
              ? "bg-[var(--preet-accent)] text-[var(--preet-on-accent)] border-transparent"
              : "bg-[var(--preet-surface)] text-[var(--preet-ink-near)] border-[var(--preet-border)] hover:bg-[var(--preet-elevated)]"
          }`}
        >
          <ListMusic className="w-4 h-4" />
          <span className="hidden sm:inline">Up Next ({state.queue.length})</span>
        </button>
      </div>
    </header>
  );
}
