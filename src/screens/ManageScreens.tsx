import {
  Check,
  CheckCircle2,
  Download,
  HardDrive,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Shield,
  Sliders,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import {
  formatBytesMb,
  type AppAction,
  type AppState,
  type SettingsSection,
} from "../../clients/nsh_desktop/src/state";
import {
  ALL_THEMES,
  type BgMode,
  type ResolvedTheme,
  type ThemeFilter,
} from "../../clients/nsh_desktop/src/themes";
import { countOfflineStorage } from "../lib/web_bridge";

interface ManageScreenProps {
  state: AppState;
  theme: ResolvedTheme;
  dispatch: (action: AppAction) => void;
}

export function OfflineScreen({ state, dispatch }: ManageScreenProps) {
  const storage = countOfflineStorage(state.downloads, state.quotaLimitBytes);

  return (
    <div className="max-w-5xl mx-auto px-4 md:px-8 py-6 pb-36 md:pb-28 flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-[var(--preet-ink-active)]">
            Offline Downloads
          </h1>
          <p className="text-sm text-[var(--preet-ink-middle)] mt-0.5">
            Resumable .part downloads, ExplicitlyRetained vs EphemeralCache pools
          </p>
        </div>

        <button
          type="button"
          onClick={() => dispatch({ type: "SWEEP_OFFLINE_PARTS" })}
          className="h-9 px-4 rounded-xl bg-[var(--preet-surface)] border border-[var(--preet-border)] text-xs font-semibold text-[var(--preet-ink-active)] hover:bg-[var(--preet-elevated)] flex items-center gap-2 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Run Orphan .part Sweep</span>
        </button>
      </div>

      {/* Quota Bar */}
      <div className="preet-tile-solid rounded-2xl p-5 flex flex-col gap-3">
        <div className="flex items-center justify-between text-sm">
          <span className="font-semibold text-[var(--preet-ink-active)] flex items-center gap-2">
            <HardDrive className="w-4 h-4 text-[var(--preet-accent)]" />
            Storage Quota ({storage.usedPct}%)
          </span>
          <span className="font-mono text-xs text-[var(--preet-ink-near)]">
            {formatBytesMb(storage.usedBytes)} /{" "}
            {formatBytesMb(state.quotaLimitBytes)}
          </span>
        </div>
        <div className="h-2.5 w-full rounded-full bg-[var(--preet-elevated)] overflow-hidden">
          <div
            className="h-full bg-[var(--preet-accent)] transition-[width]"
            style={{ width: `${storage.usedPct}%` }}
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--preet-ink-middle)]">
          <span>
            ExplicitlyRetained: {formatBytesMb(storage.retainedBytes)} ·
            EphemeralCache: {formatBytesMb(storage.ephemeralBytes)}
          </span>
          <button
            type="button"
            onClick={() =>
              dispatch({
                type: "PIN_OFFLINE_TRACK",
                trackId: "trk-forest",
                sizeBytes: 35_000_000,
              })
            }
            className="font-semibold text-[var(--preet-accent)] hover:underline flex items-center gap-1 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Pin Track (35 MB)</span>
          </button>
        </div>
        {state.offlineSweepNotice ? (
          <div className="text-xs text-[var(--preet-status-ok)] pt-1">
            {state.offlineSweepNotice}
          </div>
        ) : null}
      </div>

      {/* Download List */}
      <div className="preet-tile-solid rounded-2xl divide-y divide-[var(--preet-border)] overflow-hidden">
        {state.downloads.map((item) => {
          const pct =
            item.totalBytes > 0
              ? Math.round((item.downloadedBytes / item.totalBytes) * 100)
              : 100;
          return (
            <div
              key={item.itemId}
              className="preet-row-solid px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-[var(--preet-ink-active)]">
                    {item.title}
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-[var(--preet-elevated)] border border-[var(--preet-border)] text-[11px] font-medium text-[var(--preet-ink-near)]">
                    {item.pool}
                  </span>
                  {item.hasPartFile ? (
                    <span className="px-2 py-0.5 rounded-md bg-[var(--preet-elevated)] text-[11px] font-mono text-[var(--preet-status-warning)]">
                      .part ({pct}%)
                    </span>
                  ) : null}
                </div>
                <div className="text-xs text-[var(--preet-ink-middle)] mt-0.5">
                  {item.artist} · {formatBytesMb(item.downloadedBytes)} /{" "}
                  {formatBytesMb(item.totalBytes)} · {item.state}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {item.hasPartFile ? (
                  <button
                    type="button"
                    onClick={() =>
                      dispatch({
                        type: "TOGGLE_PAUSE_DOWNLOAD",
                        itemId: item.itemId,
                      })
                    }
                    className="h-8 px-3 rounded-lg bg-[var(--preet-elevated)] border border-[var(--preet-border)] text-xs font-medium text-[var(--preet-ink-active)] flex items-center gap-1.5 cursor-pointer"
                  >
                    {item.state === "Paused" ? (
                      <>
                        <Play className="w-3.5 h-3.5" />
                        <span>Resume</span>
                      </>
                    ) : (
                      <>
                        <Pause className="w-3.5 h-3.5" />
                        <span>Pause</span>
                      </>
                    )}
                  </button>
                ) : null}

                <button
                  type="button"
                  onClick={() =>
                    dispatch({
                      type: "UNPIN_OFFLINE_ITEM",
                      itemId: item.itemId,
                    })
                  }
                  aria-label={`Remove offline download ${item.title}`}
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--preet-ink-distant)] hover:text-[var(--preet-destructive)] cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

const THEME_FILTERS: ReadonlyArray<{ id: ThemeFilter; label: string }> = [
  { id: "all", label: "All (11)" },
  { id: "dark", label: "Dark" },
  { id: "light", label: "Light" },
  { id: "dual", label: "Dual Mode" },
  { id: "installed", label: "Installed" },
];

const BG_MODES: readonly BgMode[] = [
  "Kawarp",
  "AccentGradient",
  "CoverStatic",
  "Solid",
];

export function ThemesScreen({ state, theme, dispatch }: ManageScreenProps) {
  const filtered = ALL_THEMES.filter((t) => {
    if (state.themeFilter === "dark") return t.hasDark;
    if (state.themeFilter === "light") return t.hasLight;
    if (state.themeFilter === "dual") return t.hasDark && t.hasLight;
    if (state.themeFilter === "installed")
      return state.installedThemeIds.includes(t.id);
    return true;
  });

  return (
    <div className="max-w-6xl mx-auto px-4 md:px-8 py-6 pb-36 md:pb-28 flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-[var(--preet-ink-active)]">
            Themes &amp; Appearance
          </h1>
          <p className="text-sm text-[var(--preet-ink-middle)] mt-0.5">
            Active: {theme.theme.name} ({theme.polarity}) · {theme.renderTier}
          </p>
        </div>

        <button
          type="button"
          onClick={() => dispatch({ type: "RESET_THEME_CUSTOMIZER" })}
          className="h-9 px-3.5 rounded-xl bg-[var(--preet-surface)] border border-[var(--preet-border)] text-xs font-semibold text-[var(--preet-ink-near)] flex items-center gap-1.5 cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Reset Defaults</span>
        </button>
      </div>

      {/* Live Surface & Accessibility Controls */}
      <section className="preet-tile-solid rounded-2xl p-5 grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="flex flex-col gap-2">
          <div className="text-xs font-semibold uppercase tracking-wider text-[var(--preet-ink-distant)]">
            Polarity
          </div>
          <div className="flex items-center gap-1.5">
            {(["dark", "light", "system"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() =>
                  dispatch({ type: "SET_APPEARANCE_MODE", mode })
                }
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize border cursor-pointer ${
                  state.appearanceMode === mode
                    ? "bg-[var(--preet-accent)] text-[var(--preet-on-accent)] border-transparent"
                    : "bg-[var(--preet-elevated)] text-[var(--preet-ink-near)] border-[var(--preet-border)]"
                }`}
              >
                {mode}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <div className="text-xs font-semibold uppercase tracking-wider text-[var(--preet-ink-distant)]">
            Immersive Background
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {BG_MODES.map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => dispatch({ type: "SET_IMMERSIVE_BG_MODE", mode })}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border cursor-pointer ${
                  state.customizer.immersive.bg_mode === mode
                    ? "bg-[var(--preet-accent)] text-[var(--preet-on-accent)] border-transparent"
                    : "bg-[var(--preet-elevated)] text-[var(--preet-ink-near)] border-[var(--preet-border)]"
                }`}
              >
                {mode}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <div className="text-xs font-semibold uppercase tracking-wider text-[var(--preet-ink-distant)]">
            Accessibility &amp; Glass
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => dispatch({ type: "TOGGLE_OPAQUE_FALLBACK" })}
              aria-pressed={state.opaqueFallback}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                state.opaqueFallback
                  ? "bg-[var(--preet-accent)] text-[var(--preet-on-accent)] border-transparent"
                  : "bg-[var(--preet-elevated)] text-[var(--preet-ink-near)] border-[var(--preet-border)]"
              }`}
            >
              Opaque Fallback: {state.opaqueFallback ? "On" : "Off"}
            </button>
            <button
              type="button"
              onClick={() => dispatch({ type: "TOGGLE_REDUCED_MOTION" })}
              aria-pressed={state.reducedMotion}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                state.reducedMotion
                  ? "bg-[var(--preet-accent)] text-[var(--preet-on-accent)] border-transparent"
                  : "bg-[var(--preet-elevated)] text-[var(--preet-ink-near)] border-[var(--preet-border)]"
              }`}
            >
              Reduced Motion: {state.reducedMotion ? "On" : "Off"}
            </button>
          </div>
        </div>
      </section>

      {/* Filter Bar */}
      <div role="tablist" className="flex flex-wrap items-center gap-2">
        {THEME_FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            role="tab"
            aria-selected={state.themeFilter === f.id}
            onClick={() =>
              dispatch({ type: "SET_THEME_FILTER", filter: f.id })
            }
            className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer ${
              state.themeFilter === f.id
                ? "bg-[var(--preet-accent)] text-[var(--preet-on-accent)] border-transparent"
                : "bg-[var(--preet-surface)] text-[var(--preet-ink-near)] border-[var(--preet-border)]"
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {/* Theme Gallery Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {filtered.map((item) => {
          const isActive = state.activeThemeId === item.id;
          const isInstalled = state.installedThemeIds.includes(item.id);
          return (
            <div
              key={item.id}
              className={`preet-tile-solid rounded-2xl p-4 flex flex-col justify-between gap-4 ${
                isActive ? "border-[var(--preet-accent)]" : ""
              }`}
            >
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-base font-bold text-[var(--preet-ink-active)]">
                    {item.name}
                  </span>
                  <span className="text-[11px] font-medium text-[var(--preet-ink-distant)] capitalize">
                    {item.source}
                  </span>
                </div>
                <p className="text-xs text-[var(--preet-ink-middle)] leading-relaxed">
                  {item.description}
                </p>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-[var(--preet-border)]">
                <span className="text-[11px] text-[var(--preet-ink-distant)]">
                  {item.hasDark && item.hasLight
                    ? "Dark & Light"
                    : item.hasDark
                      ? "Dark"
                      : "Light"}{" "}
                  · {item.preset.glass.enabled ? "Glass" : "Matte"}
                </span>

                {isActive ? (
                  <span className="px-3 py-1 rounded-lg bg-[var(--preet-elevated)] text-xs font-semibold text-[var(--preet-accent)] flex items-center gap-1">
                    <Check className="w-3.5 h-3.5" />
                    Active
                  </span>
                ) : isInstalled ? (
                  <button
                    type="button"
                    onClick={() =>
                      dispatch({ type: "SELECT_THEME", themeId: item.id })
                    }
                    className="px-3 py-1.5 rounded-lg bg-[var(--preet-accent)] text-[var(--preet-on-accent)] text-xs font-semibold cursor-pointer"
                  >
                    Activate {item.name}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      dispatch({ type: "INSTALL_THEME", themeId: item.id })
                    }
                    className="px-3 py-1.5 rounded-lg bg-[var(--preet-elevated)] border border-[var(--preet-border)] text-xs font-semibold text-[var(--preet-ink-active)] cursor-pointer"
                  >
                    Install
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

const SETTINGS_TABS: ReadonlyArray<{ id: SettingsSection; label: string }> = [
  { id: "playback", label: "Playback & Boost" },
  { id: "account", label: "Account & Brand" },
  { id: "import", label: "OPML / NewPipe Import" },
  { id: "updates", label: "Smooth Updates" },
];

export function SettingsScreen({ state, dispatch }: ManageScreenProps) {
  const activeTab: SettingsSection = SETTINGS_TABS.some(
    (t) => t.id === state.settingsSection,
  )
    ? state.settingsSection
    : "playback";

  return (
    <div className="max-w-5xl mx-auto px-4 md:px-8 py-6 pb-36 md:pb-28 flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold text-[var(--preet-ink-active)]">
          Settings
        </h1>
        <p className="text-sm text-[var(--preet-ink-middle)] mt-0.5">
          Audio safety limiter, Brand Account isolation, subscription import, and updates
        </p>
      </div>

      <div role="tablist" className="flex flex-wrap items-center gap-2">
        {SETTINGS_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={activeTab === t.id}
            onClick={() =>
              dispatch({ type: "SET_SETTINGS_SECTION", section: t.id })
            }
            className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer ${
              activeTab === t.id
                ? "bg-[var(--preet-accent)] text-[var(--preet-on-accent)] border-transparent"
                : "bg-[var(--preet-surface)] text-[var(--preet-ink-near)] border-[var(--preet-border)]"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Playback & 0-200% Safe Boost */}
      {activeTab === "playback" ? (
        <div className="flex flex-col gap-5">
          <div className="preet-tile-solid rounded-2xl p-5 flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sliders className="w-4 h-4 text-[var(--preet-accent)]" />
                <h2 className="text-base font-bold text-[var(--preet-ink-active)]">
                  0–200% Peak-Limited Volume Boost
                </h2>
              </div>
              <span className="font-mono text-sm font-bold text-[var(--preet-accent)]">
                {state.volumePct}%
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {[50, 100, 125, 150, 175, 200].map((pct) => (
                <button
                  key={pct}
                  type="button"
                  onClick={() => dispatch({ type: "SET_VOLUME", pct })}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-mono font-semibold border cursor-pointer ${
                    state.volumePct === pct
                      ? "bg-[var(--preet-accent)] text-[var(--preet-on-accent)] border-transparent"
                      : "bg-[var(--preet-elevated)] text-[var(--preet-ink-near)] border-[var(--preet-border)]"
                  }`}
                >
                  {pct}%
                </button>
              ))}
            </div>

            <p className="text-xs text-[var(--preet-ink-middle)]">
              4× oversampled −1.0 dBTP limiter gain reduction:{" "}
              <strong className="font-mono text-[var(--preet-ink-active)]">
                -{state.limiterGrDb.toFixed(2)} dB
              </strong>
              . Crossing 150% prompts for explicit hearing safety confirmation.
            </p>
          </div>

          <div className="preet-tile-solid rounded-2xl p-5 flex flex-col gap-3">
            <h2 className="text-base font-bold text-[var(--preet-ink-active)]">
              Audio Output Devices (Auto-Clamp to 100% on Switch)
            </h2>
            {state.deviceSwitchNotice ? (
              <div className="px-3 py-2 rounded-xl bg-[var(--preet-elevated)] border border-[var(--preet-border)] text-xs text-[var(--preet-status-warning)]">
                {state.deviceSwitchNotice}
              </div>
            ) : null}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {state.devices.map((dev) => {
                const active = dev.deviceId === state.activeDeviceId;
                return (
                  <button
                    key={dev.deviceId}
                    type="button"
                    onClick={() =>
                      dispatch({
                        type: "SWITCH_AUDIO_DEVICE",
                        deviceId: dev.deviceId,
                      })
                    }
                    className={`p-3.5 rounded-xl border text-left flex items-center justify-between gap-2 cursor-pointer ${
                      active
                        ? "bg-[var(--preet-elevated)] border-[var(--preet-accent)]"
                        : "bg-[var(--preet-surface)] border-[var(--preet-border)] hover:bg-[var(--preet-elevated)]"
                    }`}
                  >
                    <div>
                      <div className="text-sm font-semibold text-[var(--preet-ink-active)]">
                        {dev.name}
                      </div>
                      <div className="text-xs text-[var(--preet-ink-distant)] capitalize">
                        {dev.kind}
                      </div>
                    </div>
                    {active ? (
                      <CheckCircle2 className="w-4 h-4 text-[var(--preet-accent)] shrink-0" />
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}

      {/* Account & Brand Accounts */}
      {activeTab === "account" ? (
        <div className="preet-tile-solid rounded-2xl p-5 flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Shield className="w-4 h-4 text-[var(--preet-accent)]" />
              <h2 className="text-base font-bold text-[var(--preet-ink-active)]">
                AuthMode Isolation &amp; Brand Accounts
              </h2>
            </div>
            <div className="flex items-center gap-1.5">
              {(["Authenticated", "AnonymousOnly"] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => dispatch({ type: "SET_AUTH_MODE", mode })}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                    state.authMode === mode
                      ? "bg-[var(--preet-accent)] text-[var(--preet-on-accent)] border-transparent"
                      : "bg-[var(--preet-elevated)] text-[var(--preet-ink-near)] border-[var(--preet-border)]"
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>
          </div>

          {state.accountNotice ? (
            <div className="px-3.5 py-2.5 rounded-xl bg-[var(--preet-elevated)] border border-[var(--preet-border)] text-xs text-[var(--preet-ink-active)]">
              {state.accountNotice}
            </div>
          ) : null}

          <div className="flex flex-col gap-2">
            {state.accounts.map((acc, idx) => {
              const active = idx === state.activeAccountIndex;
              return (
                <button
                  key={acc.pageId}
                  type="button"
                  onClick={() =>
                    dispatch({ type: "SELECT_BRAND_ACCOUNT", index: idx })
                  }
                  className={`p-3.5 rounded-xl border text-left flex items-center justify-between cursor-pointer ${
                    active
                      ? "bg-[var(--preet-elevated)] border-[var(--preet-accent)]"
                      : "bg-[var(--preet-surface)] border-[var(--preet-border)]"
                  }`}
                >
                  <div>
                    <div className="text-sm font-semibold text-[var(--preet-ink-active)]">
                      {acc.displayName}
                    </div>
                    <div className="text-xs font-mono text-[var(--preet-ink-distant)]">
                      {acc.handle} · authuser={acc.authUser} · {acc.pageId}
                    </div>
                  </div>
                  {active ? (
                    <span className="text-xs font-semibold text-[var(--preet-accent)]">
                      Active
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* OPML / NewPipe Subscription Import */}
      {activeTab === "import" ? (
        <div className="preet-tile-solid rounded-2xl p-5 flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Upload className="w-4 h-4 text-[var(--preet-accent)]" />
              <h2 className="text-base font-bold text-[var(--preet-ink-active)]">
                Subscription Import (Preview Before Apply)
              </h2>
            </div>

            <div className="flex items-center gap-1.5">
              {(["opml", "newpipe"] as const).map((kind) => (
                <button
                  key={kind}
                  type="button"
                  onClick={() => dispatch({ type: "SET_IMPORT_SOURCE", kind })}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold uppercase border cursor-pointer ${
                    state.importSourceKind === kind
                      ? "bg-[var(--preet-accent)] text-[var(--preet-on-accent)] border-transparent"
                      : "bg-[var(--preet-elevated)] text-[var(--preet-ink-near)] border-[var(--preet-border)]"
                  }`}
                >
                  {kind}
                </button>
              ))}
            </div>
          </div>

          <textarea
            aria-label="OPML or NewPipe subscription payload"
            rows={6}
            value={state.importRawText}
            onChange={(e) =>
              dispatch({
                type: "SET_IMPORT_SOURCE",
                kind: state.importSourceKind,
                rawText: e.target.value,
              })
            }
            className="w-full p-3 rounded-xl bg-[var(--preet-elevated)] border border-[var(--preet-border)] font-mono text-xs text-[var(--preet-ink-active)]"
          />

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => dispatch({ type: "PREVIEW_IMPORT" })}
              className="h-9 px-4 rounded-xl bg-[var(--preet-elevated)] border border-[var(--preet-border)] text-xs font-semibold text-[var(--preet-ink-active)] cursor-pointer"
            >
              Preview Deduplication
            </button>
            {state.importPreview && !state.importPreview.applied ? (
              <button
                type="button"
                onClick={() => dispatch({ type: "APPLY_IMPORT" })}
                className="h-9 px-4 rounded-xl bg-[var(--preet-accent)] text-[var(--preet-on-accent)] text-xs font-semibold cursor-pointer"
              >
                Apply {state.importPreview.uniqueNew} New Channel(s)
              </button>
            ) : null}
          </div>

          {state.importPreview ? (
            <div className="p-4 rounded-xl bg-[var(--preet-elevated)] border border-[var(--preet-border)] flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold">
                <span className="text-[var(--preet-ink-active)]">
                  Plan {state.importPreview.importPlanId} ·{" "}
                  {state.importPreview.uniqueNew} new ·{" "}
                  {state.importPreview.duplicateInInput} duplicate in input ·{" "}
                  {state.importPreview.alreadyPresent} already present
                </span>
                {state.importPreview.applied ? (
                  <span className="text-[var(--preet-status-ok)]">Applied</span>
                ) : null}
              </div>
              <div className="flex flex-col gap-1">
                {state.importPreview.entries.map((entry, idx) => (
                  <div
                    key={`${entry.channelId}-${idx}`}
                    className="text-xs flex items-center justify-between py-1 border-t border-[var(--preet-border)]"
                  >
                    <span className="text-[var(--preet-ink-near)]">
                      {entry.name} ({entry.channelId})
                    </span>
                    <span className="font-mono text-[11px] text-[var(--preet-ink-distant)]">
                      {entry.duplicateInInput
                        ? "duplicate"
                        : entry.alreadyPresent
                          ? "already imported"
                          : "new"}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Smooth Updates */}
      {activeTab === "updates" ? (
        <div className="preet-tile-solid rounded-2xl p-5 flex flex-col gap-4">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[var(--preet-accent)]" />
            <h2 className="text-base font-bold text-[var(--preet-ink-active)]">
              Signed Smooth Updates (Current: {state.updater.currentVersion})
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1.5">
              {(["stable", "nightly"] as const).map((ch) => (
                <button
                  key={ch}
                  type="button"
                  onClick={() =>
                    dispatch({ type: "SET_UPDATE_CHANNEL", channel: ch })
                  }
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize border cursor-pointer ${
                    state.updater.channel === ch
                      ? "bg-[var(--preet-accent)] text-[var(--preet-on-accent)] border-transparent"
                      : "bg-[var(--preet-elevated)] text-[var(--preet-ink-near)] border-[var(--preet-border)]"
                  }`}
                >
                  {ch}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              {(["auto", "manual-only"] as const).map((pol) => (
                <button
                  key={pol}
                  type="button"
                  onClick={() =>
                    dispatch({ type: "SET_UPDATE_POLICY", policy: pol })
                  }
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer ${
                    state.updater.policy === pol
                      ? "bg-[var(--preet-accent)] text-[var(--preet-on-accent)] border-transparent"
                      : "bg-[var(--preet-elevated)] text-[var(--preet-ink-near)] border-[var(--preet-border)]"
                  }`}
                >
                  {pol}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() =>
                dispatch({ type: "SIMULATE_UPDATE_STATE", state: "ready" })
              }
              className="px-3.5 py-1.5 rounded-lg bg-[var(--preet-elevated)] border border-[var(--preet-border)] text-xs font-semibold text-[var(--preet-ink-active)] cursor-pointer"
            >
              Stage {state.updater.targetVersion} Update
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
