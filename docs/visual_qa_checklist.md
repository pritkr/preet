# Preet — Visual & Interaction QA Sign-off (Astra low)

**Status #4: Visually & interaction verified** requires real-device evidence and exercised interactions. A successful build alone earns no visual sign-off.

## 1. P2-A — Required screenshot matrix

Capture every row in **Studio, Paper, Nocturne and Sleeve**, using identical local fixtures, artwork and playback timestamps.

| Capture | Desktop · 1440×900 | Android · 390×844 |
|---|---|---|
| 01 · Empty library | Sidebar, local import action | Bottom navigation, local import action |
| 02 · Populated library | Adaptive grid, `Show all`, floating dock | Scrolled collection, floating mini-player |
| 03 · Track collection | Active row, artwork, persistent `⋯` | Active row, long-title truncation |
| 04 · Context actions | Open anchored popover | Open action sheet |
| 05 · Now Playing | 44/56 art–lyrics split | Expanded artwork and transport |
| 06 · Synced lyrics | Mixed English/Devanagari, active word | Full lyrics, same active word |
| 07 · Manual lyric scroll | `Resume sync` visible | `Resume sync` visible |
| 08 · Queue | Open frosted drawer | Open queue sheet |
| 09 · Unity | Volume exactly 100%, limiter idle | Volume exactly 100%, limiter idle |
| 10 · Boost | 200%, genuine gain reduction active | 200%, genuine gain reduction active |
| 11 · Listening safety | First deliberate crossing above 150% | Same warning state |
| 12 · Fallback | Opaque chrome, reduced motion | Opaque chrome, reduced motion |

**Baseline: 96 screenshots** — 12 states × 4 themes × 2 platforms.

- [ ] Additional Kawarp A–E contact sheet per platform, same artwork and timestamp; identify actual supported tiers.
- [ ] Record device, OS, commit, theme, renderer tier and display scale alongside captures.
- [ ] Attach interaction recordings: import → play → seek → queue → lyrics → manual scroll → resume → boost → device switch.
- [ ] Include keyboard-only desktop and TalkBack Android walkthroughs.

## 2. P4 — `Restart to update` pill

Recommended implementation details below complete the locked updater experience.

- [ ] **Placement:** Desktop top bar, trailing edge immediately before account/settings; reserve a fixed 160×32dp slot from first paint. Never occupy playback controls.
- [ ] **Appearance:** 32dp height, 16dp radius, 12dp horizontal padding, 13/18 medium text, semantic subdued surface, 1px hairline. No attention badge.
- [ ] **Checking/downloading/verifying:** Invisible; reserved slot remains stable. No progress toast.
- [ ] **Ready:** Exactly one `Restart to update` button, displayed only after verified staging.
- [ ] **Restarting:** Same footprint, `Restarting…`, disabled and busy; repeated activation is idempotent.
- [ ] **Rolled back:** Remove action; show one dismissible recovery notice after verified recovery: “Preet returned to version X because the update couldn't start. Your library and queue are intact.”
- [ ] **Motion:** 140ms opacity transition; reduced motion switches instantly. Zero movement of neighboring controls.
- [ ] **Keyboard:** Tab reachable; Enter/Space activates. Proposed `⌘⇧U` / `Ctrl+Shift+U` focuses the ready pill without immediately restarting.
- [ ] **Accessibility:** Native button semantics, visible focus ring, ≥4.5:1 text contrast, polite readiness announcement once, busy-state announcement.
- [ ] **Continuity:** UI-only restart preserves uninterrupted audio; explicitly requested daemon restart restores playback, queue, volume, lyrics, navigation and theme before first paint.
- [ ] **Evidence:** Capture absent, ready, focused, restarting and recovered states in all four desktop themes.

## 3. Hard rejection gates

**Any single applicable failure blocks sign-off.**

- [ ] Missing capture, simulated-only evidence, placeholder artwork masquerading as live playback, or untested interaction.
- [ ] Clipping, overlap, layout shift, doubled safe-area padding, inaccessible controls or Android targets below 48×48dp.
- [ ] Desktop horizontal collection carousel, broken adaptive grid, obscured final list row or disappearing playback controls.
- [ ] Blur inside rows, tiles or virtual lists; illegible chrome; broken opaque fallback; raw screen-level color literals.
- [ ] Faded/blurred lyrics, contrast below 4.5:1, split Indic clusters, character-based highlighting, clipped matras or lyric timing error above 50ms p95.
- [ ] Broken 38% lyric anchor, 5s manual-scroll grace period, `Resume sync`, or large-seek repositioning.
- [ ] Missing 100% ±2% detent, incorrect boost rail, missing safety warning or fabricated limiter activity.
- [ ] Limiter indication ignores ≥1.0dB/250ms activation or <0.5dB/600ms release; unsafe device-switch unmute.
- [ ] Kawarp exceeds tier budgets, ignores reduced motion or fails to degrade gracefully.
- [ ] Duplicate update actions, forced restart, countdown, startup splash, unsolicited interruption, false recovery claim or background requests under `manual-only`.
- [ ] Any ListenBrainz, Last.fm or Discord RPC surface, setting or integration.

**Verdict: Pending evidence.** P2-A and P4 receive independent sign-offs; the future updater does not block P2-A graduation.
