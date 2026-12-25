import { AlertTriangle, Command, RotateCcw, Search, ShieldAlert, X } from "lucide-react";
import { useState } from "react";
import {
  formatBytesMb,
  type AppAction,
  type AppState,
  type RouteId,
} from "../../clients/nsh_desktop/src/state";
import { ALL_THEMES, type ThemeId } from "../../clients/nsh_desktop/src/themes";
import { WEB_NAV_ITEMS } from "../lib/web_bridge";

interface ModalsProps {
  state: AppState;
  dispatch: (action: AppAction) => void;
  commandOpen: boolean;
  onCloseCommand: () => void;
}

export function Modals({
  state,
  dispatch,
  commandOpen,
  onCloseCommand,
}: ModalsProps) {
  const [cmdQuery, setCmdQuery] = useState("");

  const commands: Array<{
    id: string;
    label: string;
    group: string;
    run: () => void;
  }> = [
    ...WEB_NAV_ITEMS.map((nav) => ({
      id: `nav-${nav.id}`,
      label: `Go to ${nav.label}`,
      group: "Navigation",
      run: () =>
        nav.id === "video_watch"
          ? dispatch({ type: "ENTER_VIDEO_WATCH" })
          : dispatch({ type: "NAVIGATE", route: nav.id as RouteId }),
    })),
    {
      id: "pb-toggle",
      label: state.playing ? "Pause playback" : "Resume playback",
      group: "Playback",
      run: () => dispatch({ type: "TOGGLE_PLAY" }),
    },
    {
      id: "pb-next",
      label: "Next track",
      group: "Playback",
      run: () => dispatch({ type: "NEXT_TRACK" }),
    },
    {
      id: "pb-reset-vol",
      label: "Reset volume to 100% unity gain",
      group: "Playback",
      run: () => dispatch({ type: "RESET_VOLUME_UNITY" }),
    },
    {
      id: "pb-boost-175",
      label: "Boost volume to 175% (limiter protected)",
      group: "Playback",
      run: () => dispatch({ type: "SET_VOLUME", pct: 175 }),
    },
    ...ALL_THEMES.slice(0, 6).map((t) => ({
      id: `theme-${t.id}`,
      label: `Switch theme to ${t.name}`,
      group: "Appearance",
      run: () => dispatch({ type: "SELECT_THEME", themeId: t.id as ThemeId }),
    })),
  ];

  const filteredCommands = cmdQuery.trim()
    ? commands.filter(
        (c) =>
          c.label.toLowerCase().includes(cmdQuery.toLowerCase()) ||
          c.group.toLowerCase().includes(cmdQuery.toLowerCase()),
      )
    : commands;

  return (
    <>
      {/* 0-200% Volume Boost Safety Confirmation Modal */}
      {state.safetyWarningOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="boost-safety-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
        >
          <div className="w-full max-w-md preet-glass-sheet rounded-3xl p-6 flex flex-col gap-4 shadow-2xl">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-[var(--preet-elevated)] border border-[var(--preet-border)] flex items-center justify-center text-[var(--preet-status-warning)] shrink-0">
                <ShieldAlert className="w-5 h-5" />
              </div>
              <div>
                <h2
                  id="boost-safety-title"
                  className="text-lg font-bold text-[var(--preet-ink-active)]"
                >
                  Confirm Volume Boost ({state.pendingBoostTargetPct ?? 160}%)
                </h2>
                <p className="text-sm text-[var(--preet-ink-middle)] mt-1 leading-relaxed">
                  Boosting above 150% uses Preet&apos;s 4× oversampled −1.0 dBTP true-peak
                  limiter to prevent digital clipping, but sustained high levels can still
                  strain headphones or hearing. Switching audio devices automatically clamps
                  volume back to 100%.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => dispatch({ type: "CANCEL_BOOST_SAFETY" })}
                className="px-4 py-2 rounded-xl bg-[var(--preet-surface)] border border-[var(--preet-border)] text-sm font-medium text-[var(--preet-ink-near)] hover:bg-[var(--preet-elevated)] cursor-pointer"
              >
                Keep at {state.volumePct}%
              </button>
              <button
                type="button"
                onClick={() => dispatch({ type: "CONFIRM_BOOST_SAFETY" })}
                className="px-4 py-2 rounded-xl bg-[var(--preet-accent)] text-[var(--preet-on-accent)] text-sm font-semibold hover:opacity-90 cursor-pointer"
              >
                Enable Boost
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Remove Local Folder Confirmation Modal */}
      {state.removeFolderModalId ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="remove-folder-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
        >
          <div className="w-full max-w-md preet-glass-sheet rounded-3xl p-6 flex flex-col gap-4 shadow-2xl">
            <h2
              id="remove-folder-title"
              className="text-lg font-bold text-[var(--preet-ink-active)]"
            >
              Remove local folder from Preet?
            </h2>
            <p className="text-sm text-[var(--preet-ink-middle)] leading-relaxed">
              This removes the folder index from Preet&apos;s library. Your audio and sibling{" "}
              <code className="font-mono text-xs">.lrc</code> files on disk are never
              deleted.
            </p>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() =>
                  dispatch({ type: "PROMPT_REMOVE_FOLDER", folderId: null })
                }
                className="px-4 py-2 rounded-xl bg-[var(--preet-surface)] border border-[var(--preet-border)] text-sm font-medium text-[var(--preet-ink-near)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => dispatch({ type: "CONFIRM_REMOVE_FOLDER" })}
                className="px-4 py-2 rounded-xl bg-[var(--preet-destructive)] text-[var(--preet-on-accent)] text-sm font-semibold cursor-pointer"
              >
                Remove Folder
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Offline Quota Exceeded Modal */}
      {state.quotaPrompt ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="quota-prompt-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
        >
          <div className="w-full max-w-md preet-glass-sheet rounded-3xl p-6 flex flex-col gap-4 shadow-2xl">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-[var(--preet-status-warning)] shrink-0 mt-0.5" />
              <div>
                <h2
                  id="quota-prompt-title"
                  className="text-lg font-bold text-[var(--preet-ink-active)]"
                >
                  Offline Quota Reached
                </h2>
                <p className="text-sm text-[var(--preet-ink-middle)] mt-1 leading-relaxed">
                  Pinning <strong>{state.quotaPrompt.trackTitle}</strong> requires{" "}
                  {formatBytesMb(state.quotaPrompt.neededBytes)}, with{" "}
                  {formatBytesMb(state.quotaPrompt.availableBytes)} free. Preet can evict
                  EphemeralCache entries first without ever touching ExplicitlyRetained
                  downloads.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => dispatch({ type: "DISMISS_QUOTA_PROMPT" })}
                className="px-4 py-2 rounded-xl bg-[var(--preet-surface)] border border-[var(--preet-border)] text-sm font-medium text-[var(--preet-ink-near)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => dispatch({ type: "EVICT_EPHEMERAL_AND_RETRY" })}
                className="px-4 py-2 rounded-xl bg-[var(--preet-accent)] text-[var(--preet-on-accent)] text-sm font-semibold cursor-pointer"
              >
                Evict Cache &amp; Pin
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Command Palette (Cmd/Ctrl+K) */}
      {commandOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Command palette"
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/55 pt-20 p-4"
          onClick={onCloseCommand}
        >
          <div
            className="w-full max-w-lg preet-glass-sheet rounded-2xl overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 h-12 border-b border-[var(--preet-border)] flex items-center gap-3">
              <Search className="w-4 h-4 text-[var(--preet-ink-distant)]" />
              <input
                type="text"
                autoFocus
                value={cmdQuery}
                onChange={(e) => setCmdQuery(e.target.value)}
                placeholder="Type a command, screen, or theme..."
                aria-label="Filter commands"
                className="flex-1 bg-transparent text-sm text-[var(--preet-ink-active)] placeholder:text-[var(--preet-ink-distant)] outline-none"
              />
              <button
                type="button"
                onClick={onCloseCommand}
                aria-label="Close command palette"
                className="w-7 h-7 rounded-lg flex items-center justify-center text-[var(--preet-ink-distant)] hover:text-[var(--preet-ink-active)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="max-h-80 overflow-y-auto p-2 flex flex-col gap-0.5">
              {filteredCommands.map((cmd) => (
                <button
                  key={cmd.id}
                  type="button"
                  onClick={() => {
                    cmd.run();
                    setCmdQuery("");
                    onCloseCommand();
                  }}
                  className="w-full px-3 py-2.5 rounded-xl flex items-center justify-between text-left hover:bg-[var(--preet-elevated)] transition-colors cursor-pointer"
                >
                  <span className="flex items-center gap-2.5 text-sm text-[var(--preet-ink-active)]">
                    <Command className="w-3.5 h-3.5 text-[var(--preet-accent)]" />
                    {cmd.label}
                  </span>
                  <span className="text-[11px] font-medium text-[var(--preet-ink-distant)]">
                    {cmd.group}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      ) : null}

      {/* Undo Toast (pauses dismissal on hover) */}
      {state.undoToast ? (
        <div
          role="status"
          onMouseEnter={() => dispatch({ type: "TOAST_HOVER", hovered: true })}
          onMouseLeave={() => dispatch({ type: "TOAST_HOVER", hovered: false })}
          className="fixed bottom-36 md:bottom-24 right-4 z-40 preet-glass-sheet rounded-2xl px-4 py-3 flex items-center gap-3 shadow-xl max-w-sm"
        >
          <span className="text-sm text-[var(--preet-ink-active)] flex-1">
            {state.undoToast.message}
          </span>
          <button
            type="button"
            onClick={() => dispatch({ type: "UNDO_TOAST_ACTION" })}
            className="px-3 py-1 rounded-lg bg-[var(--preet-accent)] text-[var(--preet-on-accent)] text-xs font-semibold flex items-center gap-1 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Undo
          </button>
          <button
            type="button"
            onClick={() => dispatch({ type: "DISMISS_TOAST" })}
            aria-label="Dismiss notification"
            className="text-[var(--preet-ink-distant)] hover:text-[var(--preet-ink-active)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      ) : null}
    </>
  );
}
