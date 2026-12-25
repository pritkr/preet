# Preet — Astra Low UI / Product Design Spec (Gate Dossier)

> Read-only design gate output, 2026-12-25. This is Astra's dossier for the one-shot Neon consensus in Google AI Studio.

## 4. Astra-low product/UI direction (locked UI taste gate)

**Product decision: ship a beautiful music player, not a showcase of everything the engine can do.**

### 4.1 Diagnosis (code-evidenced)
- `NativeApp.tsx` contained `SAMPLE_LYRICS`, "Simulate manual scroll", and simulated device switching — demo controls sitting in production UI.
- The orchestrator's `nsh check` failure and stale `.nsh/preet_app.js` invalidate "working integrated experience" claims. Passing component tests do not show a user can play a song.
- `HomeView.tsx` stacked Quick Picks, Recent History, Saved Playlists and more with explanatory subtitles ("Ready to play") and empty states that send users to another destination instead of giving them music.
- `shortcuts.ts` gave five single-key shortcuts to theme switching; appearance experimentation had better keyboard representation than finding music.
- `themes.ts` exposes 4 canonical + 7 community + 6 editorial palettes + 5 background modes — useful infrastructure, not a first-run interaction model.
- Separate browse/player components existed alongside 2,700-LOC inline implementations in `NativeApp.tsx`.

### 4.2 Delete or hide (v1)
Delete demonstration controls, fabricated media, duplicate presentation paths, explanatory shelf subtitles, decorative status badges, theme hotkeys and visible engineering terminology.
Hide as separate destinations: Explore, Video, advanced audio/boost controls, device simulation, community theme browser, shader tuning, import formats, diagnostics, advanced account management. Keep working infrastructure behind the scenes. Never replace removed features with disabled teasers.

### 4.3 Three directions explored
- **A — The Record Index:** warm editorial record-shop catalogue. Very clear, efficient, robust; risks feeling like a file manager.
- **B — Listening Room:** artwork-led immersive stage with lyrics; memorable, but ambient everywhere would destroy contrast/performance.
- **C — The Session Desk:** precise studio desk with permanent queue inspector; great for power use, too dense for casual/small laptops.

**Locked fusion: Record Index → Listening Room**, with Session Desk queue/keyboard behavior. Orderly browse into the atmosphere of one recording and back without losing place.

### 4.4 Locked UI specification
**Shell/nav:** Primary sidebar = **Home**, **Library** only. Search is the persistent top-bar field opening a dedicated results surface. Settings/account at sidebar foot. Queue & Lyrics belong to playback, not navigation.

| Width | Composition |
|---|---|
| ≥1200 dp | 232 dp sidebar, 64 dp top bar, 32 dp inset, 5–6 artwork columns; Queue = 340 dp inspector if ≥600 dp browse width remains, else overlay |
| 960–1199 | 72 dp icon rail, 24 dp inset, 4–5 columns; Queue overlays right |
| 720–959 | 72 dp rail, 20 dp inset, 3–4 columns; compact transport, volume popover, overflow for secondary |
| <720 | Not a launch target; defensive full-width nav, 2 columns, full-width queue/listening |

Desktop minimum **800×600 dp**. Grid from available width: min artwork 144 dp, 16–20 dp gutters. No horizontal shelf carousels. Reserve native window-control/drag regions.
Top bar: back/forward, search field ~360–480 dp, rest empty. Preserve query, selection, scroll on navigation.

**Keyboard:** Cmd/Ctrl+F or `/` focus search; Cmd/Ctrl+K optional action palette (indexes real actions only, not a second search engine); Space play/pause, J/L ±10s, M mute, Q queue, Cmd/Ctrl+, settings, Escape closes top layer; Enter plays selected; arrows navigate lists. Suppress global character shortcuts in inputs/IME/composing controls.

**Home / signed out:** Search immediately interactive. Show one real playable discovery shelf + compact track list if anonymous access works. Returning users: Recently played first, then one recommendation shelf. Cap shelves at two; "Show all" expands. Truly empty: **Find music** with search + **Add folder**. If anonymous streaming unavailable, say so truthfully at the action. No fabricated personalization or empty placeholder grids.

**Search:** retain query, songs first then albums/artists when meaningful; no giant duplicated "top result". 56 dp song row: artwork, title/artist, optional album, duration, overflow. Row click/play plays; links navigate independently. Latest query wins; stale responses never overwrite.

**Library & collection:** one Library with **Songs · Albums · Playlists** understated text tabs. Local content via source filter only when >1 source. **Add folder** opens real picker; inline scan progress; keep playable items during scans. Collection detail: 144–200 dp cover, title, artist/count, **Play** + overflow, then same track rows. No cinematic banner. Saves persist; distinguish local vs account-synced.

**Persistent player:** shared 84 dp dock, 22 dp radius, consistent inset. Left 52 dp cover + title/artist. Center prev / prominent play-pause / next + seek line with tabular elapsed/remaining. Right lyrics, queue, volume. Center transport never shifts. Cover/title opens Now Playing. Narrow layouts collapse secondary controls to overflow, never play/pause/seek. Before first track, omit dock (no fake metadata/inert console); reserve scroll clearance. Buffering keeps geometry; show real state, not perpetual optimistic "playing".

**Now Playing:** full-window composition, single close/back control, same transport. Shared **44/56 split**, up to 520 dp square art, max 72 dp gutter, uncropped sharp art. Title/artist below art. Right = lyrics by default if available, Queue explicit alternate. No lyrics -> center sleeve and metadata, no large unavailable panel. Narrower/shorter -> shrink art first; <960 dp compact cover/title header + one main pane. Escape restores originating browse state.

**Lyrics:** active line ~38% of available height; solid active/near/middle/distant inks, never opacity/blur. Highlight timed whole words only; preserve Devanagari/mixed shaping. Unsynced lyrics remain excellent static reading. Manual scroll suspends follow; offer **Follow lyrics**; keep five-second hysteresis. Seeking on timed line activation. No sample fallback.

**Queue:** separate **Playing now** from **Up next**; active item shown once. Overflow/keyboard: Play next, move up/down, remove; drag optional. After removal focus sensible neighbor. Empty: **Nothing up next**. Never append unrelated recommendations. Undo for destructive queue ops where feasible.

**Settings/account:** one compact opaque sheet: Appearance System/Light/Dark, motion preference, music folders, account status/sign-in/out. Default Studio with restrained browse treatment. No theme gallery. Show only genuinely supported options; hide unfinished ones entirely.

**State copy:**
- Loading: reserve real geometry; static tonal placeholders after 150 ms, no shimmering page.
- Refresh fail: keep content; "Couldn't refresh." + Retry.
- No results: "No results for '…'" + Clear search.
- Offline: "You're offline." + Open local music; local playback stays usable.
- Expired account: "Sign in again to access your saved music." + Sign in; anonymous/local routes stay available.
- Missing file: "File not found." + Locate file (if supported) / Remove from library.
- Playback fail: "Couldn't play this track." + Retry / Next.
- Lyrics unavailable: "No lyrics available" only when explicitly requested.
Never surface payloads, exception strings, debug labels or false success. One problem, one explanation, one useful next step.

**Tokens:** Reuse `config/appearance/tokens.json`, `src/themes.ts`, `shared_tokens.ts`; no second token system.
- `foundation`: warm graphite dark / parchment light; opaque browse canvas.
- `surface/elevated/popover`: quiet neutral separation; no card behind every item.
- `ink_active/near/middle/distant`: solid ≥4.5:1 against actual backgrounds.
- `accent_vivid/on_accent`: play, active progress, selection; no decorative accent floods.
- `focus/border/hairline_top`: 2 dp focus ring; 1 dp separators only where needed.
- `ambient_primary/secondary`, `kawarp_seeds`: immersive stage only; neutral artwork falls back to editorial Graphite.
- `destructive/status_warning/status_ok`: real feedback with text or shape.
- Light/dark equal quality, not inversions. Dark reading-region luminance ≤0.060; light ≥0.700. Adjust backgrounds before sacrificing ink contrast.
- **Glass:** only floating transport over immersive artwork, with opaque fallback. Browse dock, sidebar, top bar, queue, settings, rows, artwork tiles, lyrics stay matte. No nested glass. Kawarp is progressive enhancement; static artwork-derived light preferred over unstable animation.
- **Type:** Inter Variable + Noto Sans Devanagari fallbacks. caption 12/16/500; metadata 13/18/400; body 14/20/400; track title 14/20/550; section 20/26/600; page 30/36/650; collection 38/44/650; player title 26/32/600; lyrics 34/44/550 (compact 28/38/550). Indic line-height ≥1.45×. Tabular times.
- **Geometry:** 4 dp scale; radii 8 control / 18 large art / 14 popover / 20 queue / 24 sheet; small thumbs 4–8; shadows only for overlapping layers; 20–24 dp icons, filled transport glyphs; 48 dp targets.
- **States:** hover raises surface tone; pressed distinct; selection persistent marker; focus independent; disabled legible; loading doesn't change control width.
- **Motion:** hover/press 100 ms, drawer 200 ms, listening transition 260 ms, atmosphere crossfade 820 ms, cubic ease-out, no spring theatrics. Reduced motion = immediate + static backgrounds. Pause ambient when hidden/paused. 60 fps target; composite transforms/opacity on containers; never animate lyric opacity. Virtualize long lists, reserve image dims, avoid reflow on clock ticks, isolate playback updates from browse rendering.

### 4.5 Anti-slop acceptance gate (manual, freshly built artifact; no bloated suite)
1. `nsh check` + `nsh build` pass on real entry; launch freshly built artifact.
2. Clean signed-out session reaches genuine playback with no onboarding.
3. Search + activation plays intended track; rapid queries never show stale results.
4. Browsing/opening collections/returning preserve playback, scroll, query.
5. Transport usable at 800×600, 960, 1200, wide.
6. Resize causes no clipped essentials, overlapping text, or horizontal shelf scrolling.
7. Local folder import, playback, restart, missing-file recovery work.
8. Queue edits affect actual next playback; duplicate tracks individually manageable.
9. Now Playing opens/closes without losing browse context or restarting audio.
10. Timed, untimed, unavailable, mixed-script lyrics behave honestly and are legible.
11. Keyboard-only reaches search, playback, queue, lyrics, settings with visible focus.
12. Offline and expired-account states preserve unaffected content and offer working recovery.
13. Light/dark, reduced motion, opaque fallback stay attractive/readable with extreme artwork.
14. No demo controls, inert navigation, fabricated content, unsupported promises.
15. Scrolling/track changes smooth; no artwork jumps, clock reflow, hidden continuous animation.

### 4.6 Astra handoff to Neon
**Insists:** one live composition per surface; Home/Library + persistent Search + transport are the entire browsing model; signed-out/local first; matte browse, immersive artwork listening, solid lyrics; one shared playback/queue truth; release acceptance = observed behavior in freshly built app.
**Accepts:** fewer visible features, no theme marketplace, static ambient fallback, no dedicated video, min desktop size, conservative animation until rendering quality proven.
**Neon should challenge:** which anonymous operations work reliably; smallest authoritative playback snapshot preventing divergent dock/queue/lyrics state; which native capabilities support shaping/focus/smooth composition; can shell deliver stable local/network playback before immersive effects.

---

## 5. Neon architecture & execution opening position

_TBD — awaiting architect-neon gate._

---

## 6. DeepSeek bug-fix pass (5 agents, disjoint ownership)

_TBD — awaiting workers + orchestrator re-verification._

---

## 7. Open decisions for the one-shot Google AI Studio Neon debate

The final consensus is intentionally NOT run in this session. Paste `docs/preet_ai_studio_neon_prompt.md` (with the filled dossiers) into Google AI Studio with Neon. The prompt demands a single-pass debate + binding consensus and explicitly keeps excessive testing low.

---

## 8. Verification log

Baseline before this pass (2026-12-25):
- `nsh check clients/nsh_desktop/NativeApp.tsx` → exit 1 (~30 TS errors).
- `bun test clients/nsh_desktop/` → 431 pass / 0 fail.
- `bun test tools/` → 167 pass / 0 fail.
- Guard CLIs → ok / 8-of-8 MATCH, despite failed `nsh check`.
- CI does not run `nsh check` or `nsh build`.

_After bug-fix integration: TBD._
