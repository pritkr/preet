# Neon High-Impact UX Polish Audit (Preet & Vajra)

> **Source:** Principal architect audit by **Neon** (`architect-neon`), verified against files on disk across:
> - **Preet / Geet:** `/Users/aashishpandey/Desktop/coding/Geet` (`clients/nsh_desktop/src/native/**`)
> - **Vajra:** `/Users/aashishpandey/vajra` (`App.tsx`, `src/components/**`, `src/screens/**`)
>
> **Inspiration:** Apple Music, Spotify, Aeri, ArchiveTune, Raycast, 1Password, Aegis.
> **Constraint:** Small, high-leverage edits only (S ≈ 20–35 min / ≤60 LOC, M ≈ 45 min / ≤70 LOC). No speculative rewrites.

---

## Top 5 Overall Neon UX Wins (Ranked by Payoff / Effort)

| Rank | App | Change | Target File | Effort | Drastic UX Payoff |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **1** | **Vajra** | Tap-anywhere card copy + inline `Copied ✓` + clear-timer toast | `/Users/aashishpandey/vajra/App.tsx` (`L404–414`, `L867–980`) | **S** (~25m, ~40 LOC) | Eliminates targeting a small button on the action performed 95% of the time. |
| **2** | **Vajra** | Fix NSH `<If>` timer-branch reactivity + warning tint + tap-to-copy `Next` code | `/Users/aashishpandey/vajra/src/components/CodeDisplay.tsx` (`L99–118`) | **S** (~20m, ~35 LOC) | Fixes a real NSH 0.12.0 timer-branch bug and eliminates mid-paste code expiry frustration. |
| **3** | **Preet** | Complete Raycast-grade global keyboard map (`⌘K`, `n`/`p`, `y`, `f`, `h`) | `clients/nsh_desktop/src/native/shell/shortcuts.ts` (`L6–60`) | **S** (~20m, ~30 LOC) | Unlocks instant keyboard control for the already-built `CommandPalette` and stage/lyrics views. |
| **4** | **Preet** | `100%` unity detent, boost-zone readout, remaining/total toggle & 44pt targets | `clients/nsh_desktop/src/native/player/TransportBar.tsx` (`L125–210`) | **S** (~35m, ~55 LOC) | Makes Preet's signature `0–200%` limiter boost legible and fixes 3 sub-44pt touch targets. |
| **5** | **Vajra** | Keyboard-first search (`/` or `⌘K` focus, `Enter` copies top match, `⌘L` lock) | `/Users/aashishpandey/vajra/App.tsx` (`L806–829`) | **S** (~30m, ~45 LOC) | Turns desktop 2FA lookup into a 1-second zero-mouse Raycast/1Password flow. |

---

## Preet — Top 8 High-Leverage UX Improvements

All items preserve Preet's non-negotiables: **zero raw color literals**, **solid 100%-opacity `InkRamp` lyrics**, **zero `lit_chars`**, **zero blur inside virtual lists**, and **≥44pt/48dp touch targets**.

### 1. Measured smooth auto-scroll + live sync-offset nudge in Lyrics
- **Target:** `clients/nsh_desktop/src/native/player/LyricsPanel.tsx` (`L139–147`, `L271–286`)
- **Inspiration:** Apple Music, ArchiveTune
- **Effort:** **M** (~45m, ~70 LOC)
- **UX Payoff:** Eliminates abrupt jumps (`animated: false`) and scroll drift on wrapped multi-line / Devanagari lyrics, and lets users nudge slightly mistimed LRCLIB/YTM lyrics in one tap.
- **Note:** Record per-line `y`/`height` from `onLayout` in a `Map<number, { y: number; h: number }>` (fallback to `index * (compact ? 58 : 78)`), call `target.scrollTo({ y, animated: !reducedMotion })`, and add a compact `-0.25s / 0s / +0.25s` pill beside `lyrics-follow-button` (44pt min-height hitbox) feeding `props.positionMs + offsetMs()`. Keep 100%-opacity `InkRamp` and whole-word `activeWordIndex` untouched.

### 2. `100%` unity detent, boost-zone readout, remaining/total toggle & 44pt targets
- **Target:** `clients/nsh_desktop/src/native/player/TransportBar.tsx` (`L125–210`)
- **Inspiration:** Aeri, Apple Music
- **Effort:** **S** (~35m, ~55 LOC)
- **UX Payoff:** Makes the `0–200%` volume slider show clearly where `100%` unity sits and when the `−1.0 dBTP` limiter is boosting, and fixes 3 sub-44pt buttons (`Shuffle`, `Repeat`, `Mute` are `36×36`).
- **Note:** Raise Shuffle (`L133`), Repeat (`L148`), and Mute (`L189`) hitboxes to `44×44`. Add a tappable tabular-nums volume readout (`100%` / `145%`) beside `transport-volume` that snaps back to `100%` on press, switch `rangeStyle.backgroundColor` to a semantic warning/boost token when `volume > 100`, and make the right-side timestamp (`L175`) toggle `-remaining` vs `total` on press.

### 3. Complete global keyboard map (`⌘K` palette, track nav, lyrics, stage, like)
- **Target:** `clients/nsh_desktop/src/native/shell/shortcuts.ts` (`L6–60`), consumed by `clients/nsh_desktop/src/native/app_controller.ts`
- **Inspiration:** Raycast, Spotify
- **Effort:** **S** (~20m, ~30 LOC)
- **UX Payoff:** `CommandPalette.tsx` already exists, yet `⌘/Ctrl+K` is unmapped; adds expected single-key `n`/`p`, `y` (lyrics), `f` (stage), and `h` (like) when not typing.
- **Note:** Extend `ShortcutAction` and `resolveShortcut()` with `open_palette` (`Cmd/Ctrl+K`), `next_track` (`n`), `prev_track` (`p`), `toggle_lyrics` (`y`), `toggle_stage` (`f`), and `toggle_like` (`h`), preserving the `isTextInputFocused` guard and prototype-safe lookup.

### 4. `⌘K` Command Palette keycap affordance & 44pt clear hitbox in TopBar
- **Target:** `clients/nsh_desktop/src/native/shell/TopBar.tsx` (`L148–215`)
- **Inspiration:** Raycast, 1Password
- **Effort:** **S** (~20m, ~30 LOC)
- **UX Payoff:** Surfaces the Command Palette organically with zero extra chrome clutter, and fixes the undersized `26×26` search-clear button (`L205`).
- **Note:** When `!hasQuery() && !searchFocused()`, render a compact `⌘K` / `Ctrl+K` badge inside the right edge of the search pill (`t.tokens.surface`, `t.tokens.ink_middle`, `borderColor: t.tokens.border`) wired to `onOpenPalette`; wrap `top-bar-search-clear` in a `44×44` hit area around the `12px` icon.

### 5. One-tap "Play Next" quick action on TrackCard
- **Target:** `clients/nsh_desktop/src/native/browse/TrackCard.tsx` (`L105–185`)
- **Inspiration:** Spotify, Apple Music
- **Effort:** **S** (~25m, ~35 LOC)
- **UX Payoff:** Cuts queueing a track while browsing Home/Search from 2–3 clicks (`⋯` → Play Next) to 1 click with zero layout shift.
- **Note:** Add optional `onPlayNext?: () => void` and render a `44×44` ghost icon button beside `${baseTestID}-more` (`L164`) using existing `ghostStates` and semantic tokens (strictly matte, zero blur inside virtual lists).

### 6. Up Next track count & remaining duration summary in QueuePanel
- **Target:** `clients/nsh_desktop/src/native/player/QueuePanel.tsx` (`L180–240`)
- **Inspiration:** Apple Music, ArchiveTune
- **Effort:** **S** (~20m, ~25 LOC)
- **UX Payoff:** Gives instant queue awareness (`12 tracks · 44m left`) beside `Autoplay similar songs` and `Clear`.
- **Note:** Sum `durationSec` across `queueUpNext(props)` with `computed()` and render one tabular-nums metadata `<Text>` (`fontSize: 12`, `color: t.tokens.ink_middle`, `fontVariant: ["tabular-nums"]`).

### 7. Tabular-nums stability + stage-expand hover cue in FloatingDock
- **Target:** `clients/nsh_desktop/src/native/shell/FloatingDock.tsx` (`L230–285`)
- **Inspiration:** Spotify, Apple Music
- **Effort:** **S** (~20m, ~30 LOC)
- **UX Payoff:** Stops 1px/sec horizontal jitter on the dock timestamp (`L281`) and makes clicking artwork/title to expand `NowPlayingStage` immediately discoverable.
- **Note:** Add `fontVariant: ["tabular-nums"]` on `L281`, add a subtle solid-token chevron-up badge on artwork hover (no extra blur layer beyond the single Dock glass), and keep all `DockButton` hitboxes ≥44pt.

### 8. "Top Hit" elevated hero card with instant Play / Play Next in SearchView
- **Target:** `clients/nsh_desktop/src/native/browse/SearchView.tsx` (`L87–165`)
- **Inspiration:** Spotify, Raycast
- **Effort:** **M** (~45m, ~65 LOC)
- **UX Payoff:** Eliminates scanning uniform song rows when searching for a known track — the top match stands out and plays in one tap or `Enter`.
- **Note:** When `query.trim().length > 0 && songs.length > 0`, promote `songs[0]` into a compact matte card (`backgroundColor: t.tokens.elevated`, `borderColor: t.tokens.border`, zero blur) with 56×56 artwork, `44×44` primary Play button (`t.tokens.accent_vivid`), and a `44×44` Play Next button; render `songs.slice(1)` below.

---

## Vajra — Top 7 High-Leverage UX Improvements

All items respect NSH 0.12.0 reactivity rules (**`<If>`/`<Each>` rather than raw JSX ternaries or inline `.map()` on timer-updated branches**).

### 9. Fix NSH `<If>` timer-branch bug + warning-tinted expiring digits + tap-to-copy `Next` code
- **Target:** `/Users/aashishpandey/vajra/src/components/CodeDisplay.tsx` (`L99–118`)
- **Inspiration:** Aegis, 1Password
- **Effort:** **S** (~20m, ~35 LOC)
- **UX Payoff:** Fixes a real NSH 0.12.0 reactivity bug (raw ternary `{nextVisible() ? <Text> : null}` on a 1s timer branch at `L102`), visually warns before expiry, and lets users copy the *next* code when `<10s` remain.
- **Note:** Replace `L102` with `<If when={nextVisible()}>`. Add optional `alertThresholdSecs?: number` and `onCopyNext?: (rawNext: string) => void`; tint primary digits with warning token when `(props.timeLeftSecs ?? Infinity) <= (props.alertThresholdSecs ?? 5)`, and make `Next ${nextText()}` a tappable `<View role="button">`.

### 10. Tap-anywhere card copy + inline `Copied ✓` state & clear-timer toast
- **Target:** `/Users/aashishpandey/vajra/App.tsx` (`L404–414`, `L867–980`)
- **Inspiration:** 1Password, Aegis
- **Effort:** **S** (~25m, ~40 LOC)
- **UX Payoff:** Makes copying effortless on desktop and mobile and confirms *which* account was copied plus when clipboard auto-clear wipes it.
- **Note:** Wrap the left issuer+code `<View>` (`L879`) in a pressable copy handler (when not concealed). Track `copiedEntryId = signal<string | null>(null)` cleared after 1800ms, switch button label via `<If when={copiedEntryId() === entry().id} else="Copy">Copied ✓</If>`, and include issuer + clear seconds in `toast(...)`.

### 11. Desktop keyboard-first vault workflow (`⌘K`/`/`, `Enter` copies top match, `Esc`, `⌘L`)
- **Target:** `/Users/aashishpandey/vajra/App.tsx` (`L806–829`)
- **Inspiration:** Raycast, 1Password
- **Effort:** **S** (~30m, ~45 LOC)
- **UX Payoff:** Turns desktop 2FA retrieval into `type issuer → Enter → paste` with zero mouse movement.
- **Note:** Bind `onSubmit` on `vault-search-input` (`L808`) to copy `filteredEntries()[0]?.code?.raw_code`, attach root key handling for `/` and `Cmd/Ctrl+K` (focus search), `Esc` (clear `searchQuery`), and `Cmd/Ctrl+L` (`lockNow()`), and render a `↵` hint on the first row via `<If when={searchQuery().trim().length > 0 && index() === 0}>`.

### 12. De-clutter vault cards: remove duplicate `★` badge & tuck destructive `×` behind `⋯`
- **Target:** `/Users/aashishpandey/vajra/App.tsx` (`L905–907`, `L980–1028`)
- **Inspiration:** 1Password, Aegis
- **Effort:** **S** (~25m, ~40 LOC)
- **UX Payoff:** Removes the double `★` on favorited cards (`L906` badge + `L990` button) and eliminates accidental delete taps by moving `×` off the primary action strip.
- **Note:** Remove `<Badge variant="secondary">★</Badge>` at `L905–907` (use active accent tint on the single favorite button). Gate delete confirmation behind `menuEntryId = signal<string | null>(null)` `⋯` toggle with `<If when={menuEntryId() === entry().id}>`.

### 13. Dynamic Group/Tag filter chip bar for multi-account vaults
- **Target:** `/Users/aashishpandey/vajra/App.tsx` (`L683–700`, `L806–829`)
- **Inspiration:** Aegis, 1Password
- **Effort:** **S** (~30m, ~45 LOC)
- **UX Payoff:** Activates `UiEntry.groups: string[]` (already present at `L84`) so 20+ account vaults can filter by `Work`, `Personal`, `Infra`, etc. in one tap — with zero UI added when no groups exist.
- **Note:** Derive `availableGroups = computed(...)` from `entries()`, add `selectedGroup = signal<string | null>(null)`, filter in `filteredEntries`, and render a horizontal chip row via `<If when={availableGroups().length > 0}>` + `<Each of={availableGroups()}>`.

### 14. Wire biometric unlock (`onBiometric`) + password autofocus on `LockScreen`
- **Target:** `/Users/aashishpandey/vajra/App.tsx` (`L727–746`) & `/Users/aashishpandey/vajra/src/screens/LockScreen.tsx` (`L66–67`)
- **Inspiration:** 1Password, Aegis
- **Effort:** **S** (~25m, ~30 LOC)
- **UX Payoff:** `LockScreen` already implements the biometric button (`showBiometric` at `L66`) and `App.tsx` passes `biometricsAvailable={bridge.capabilities.biometrics}` (`L743`), **but never passes `onBiometric`** — making biometric unlock unreachable today.
- **Note:** Pass `onBiometric={handleBiometricUnlock}` from `App.tsx` and set `autoFocus` on the unlock password `<Input>` in `LockScreen.tsx` when `mode === "locked"`.

### 15. Peripheral-vision warning state & fractional arc smoothness in `CountdownRing`
- **Target:** `/Users/aashishpandey/vajra/src/components/CountdownRing.tsx` (`L25–85`)
- **Inspiration:** Aegis, Apple Music
- **Effort:** **S** (~20m, ~25 LOC)
- **UX Payoff:** Makes imminent code expiry (`≤5s`) unmistakably legible in peripheral vision before hitting Copy.
- **Note:** Inside `draw()`, when `isWarning()` is true, paint a soft warning backdrop circle (`globalAlpha = 0.14`, restored immediately) and thicken `cx.lineWidth = stroke + 0.6`; keep fractional `props.timeLeftSecs / period` sweep math so sub-second ticks stay smooth with zero layout work.
