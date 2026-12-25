# Preet — Next-Level Product, Design & Engineering Plan (Draft for One-Shot Neon Consensus)

**Status:** DRAFT — synthesizes verified repo truth (2026-12-25), five parallel DeepSeek bug-fix passes, the Astra-low product/UI direction, and the Neon architecture opening position. **Not locked.** Final debate + binding consensus is intentionally deferred to ONE Google AI Studio pass using `docs/preet_ai_studio_neon_prompt.md`.

**App:** Preet (`dev.preet.music`) — NSH 0.10 TSX desktop client + local Bun media bridge (`127.0.0.1:18923`, dev-only) + Blood 0.0.22 core/daemon (`preetd`, not yet wired to the desktop UI).

---

## 1. Blunt diagnosis

Preet does not have a feature shortage. It has a **truth and focus failure**:

1. **The desktop app was not buildable while every visible gate was green.** `nsh check clients/nsh_desktop/NativeApp.tsx` exited 1 with ~30 TS errors; yet `bun test clients/nsh_desktop/` passed 431/431, `bun test tools/` passed 167/167, and three static guards printed `ok`. CI never ran `nsh check` or `nsh build`, and `.nsh/preet_app.js` was stale (built 00:10 while the source was edited 18:30).
2. **Two applications lived in one tree.** `NativeApp.tsx` (~2,700 LOC) still contained legacy right-panel/queue/lyrics/sample-era code, while newly written `HomeView`, `ExploreView`, `NowPlayingOverlay`, `LibraryView`, runtime controllers, and transport seams existed unwired or test-only.
3. **Docs declared victory over the live tree.** "Locked consensus", "P0–P5 complete", "NativeApp ≤320 LOC", "194/194 tests", "visually verified" — contradicted by the actual files. Stale status is worse than an honest alpha.
4. **Demo and feature-soup residue was still on the surface.** `SAMPLE_LYRICS`, "Simulate manual scroll", `onSimulateDeviceSwitch`; 9 primary sidebar destinations (Explore, Search, Library, Now Playing, Lyrics, Video, Themes, Account, Settings); 10+ themes/palettes; 700–900 LOC screens; 500+ inline style literals; five single-key shortcuts devoted to theme switching.
5. **The core loop was buried.** A real person wants to open a music app and be listening within seconds, with an obvious queue, lyrics, and a beautiful now-playing view. Today that loop is entangled with theme galleries, video watch, updater, account management, offline/folders and settings — on top of a failing typecheck.

**Therefore the plan is subtractive first:** make the real app build, delete the second app, lock one core loop, make it gorgeous, verify it like a user would, then add breadth back later.

---

## 2. Verified baseline (before this bug-fix pass; 2026-12-25)

| Check | Result |
|---|---|
| `nsh check clients/nsh_desktop/NativeApp.tsx` | **exit 1** — ~30 TS errors across `NativeApp.tsx` + `NowPlayingOverlay.tsx` |
| `bun test clients/nsh_desktop/` | 431 pass / 0 fail (24 Bun test files, 3,824 expects) |
| `bun test tools/` | 167 pass / 0 fail (17 files) |
| `bun run tools/check_nsh_desktop.ts`, `check_no_raw_hex.ts`, `check_shared_tokens.ts` | print `ok` / 8-of-8 MATCH despite failed `nsh check` |
| CI (`.github/workflows/ci.yml`) | runs Blood, Cargo bridge tests, Bun tests, guards, C11, E2E; **never runs `nsh check` or `nsh build`** |
| NSH UI tests | **0** `.test.tsx` files |
| Live runtime wiring | `createPlaybackController`, `createDevBridgeTransport`, `createHttpBridgeAdapter`, `createSessionPrefs`, `createNavStore` had **zero non-test references** |
| UI residue | `Simulate manual scroll` (NativeApp), `onSimulateDeviceSwitch` / `settings-simulate-device-switch` (SettingsView), `SAMPLE_LYRICS` (player_model + NativeApp) |
| Navigation | 9 primary sidebar items: Explore, Search, Library, Now Playing, Lyrics, Video, Themes, Account, Settings |
| Themes | 4 canonical + 6 community + 6 editorial palettes |
| Toolchain present | nsh 0.10.0, blood 0.0.22, bun 1.5.0, mpv, ffplay, ffprobe, cargo |

**Verdict:** the previous phase status is not a usable release signal. All "verified" claims for the NSH desktop must be re-earned against `nsh check` + `nsh build` + a real launch/playback flow.

---

## 3. What the user needs now

**Product sentence (Astra):** *Preet is the calm, beautiful music room on your desktop: open it, search or pick something, press play, and everything you need — artwork, lyrics, queue — is right there without clutter.*

Non-negotiables:
- **Easy:** first launch is useful signed-out; no sign-in wall; one clear primary action (play); no dead/demo controls; errors say what happened and what to do next.
- **Smooth:** 60fps interaction on compositor-only properties; no layout jumps; progress/scrub/queue feel immediate; no duplicate timers/re-renders.
- **Beautiful / elegant:** one restrained art direction; artwork and typography carry emotion; glass/ambient only where it adds depth; matte readable content; two polished themes before ten mediocre ones.
- **Reliable:** one live code path; typed contracts; queue/playback/persistence invariants enforced and exercised by launching the real app.
- **Lean testing:** typecheck + build are hard gates; a small high-signal regression set; a short real manual/runtime smoke per wave. No test-count theatre.

---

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

Full dossier: `docs/preet_neon_architecture_blueprint.md`. Neon's opening position (pre-bug-fix snapshot):

- **One runtime topology for v1:** NSH UI → single local loopback media service (`tools/dev_media_bridge.ts` + `tools/bridge/*`, 127.0.0.1:18923) supervised by `tools/launch_preet_desktop.ts`. Do **not** wire Blood `preetd` IPC into desktop v1; delete the unused transport/port wrappers (`src/runtime/transport.ts`, `backend_port.ts`, `http_bridge_adapter.ts`, `src/ipc.ts` — ~840 LOC) so there is no split-brain.
- **Ownership:** bridge + `mpv_engine` own the actual playback process/position; `PlaybackController` owns occurrence-scoped queue (`entryId`, duplicate tracks distinct), `activeEntryId`, `opSeq`, scrub isolation, shuffle/repeat, optimistic like/remove+undo; bridge `playback_state.ts` exposes `bridgeEpochId` + `committedQueueRev` for fencing/re-hydration; `local_store.ts` persists queue/likes/playlists/history/settings; `auth_vault.ts` + bridge own cookies (never sent to renderer/logs); `NavStore` + `session_prefs` own navigation/persistence.
- **Security holes to close (as found in snapshot):** bridge allowed `Origin: null` and localhost origins with no bearer token, and `validateStreamUrl` accepted arbitrary public HTTPS. Fix: per-session 32-byte `PREET_BRIDGE_TOKEN` required on mutating + `/auth/*` + `/store/*` routes, reject `Origin: null`/cross-origin, strict YouTube/googlevideo stream allowlist, fail-closed vault, zero secrets in logs/errors.
- **File targets:** `NativeApp.tsx` 2,687 → ≤300 LOC; delete `src/state.ts` (1,694), `src/fixtures.ts` (479), `src/ipc.ts` (227), `src/primitives.tsx` (471), `src/components/Chrome.tsx` (868), the three runtime transport wrappers (613), `NowPlayingOverlay.tsx` (folded into stage), stray `src/native/*/.nsh/`, unrelated `docs/lnmu-result-data-research-2026-12-24.md` (~4,600+ LOC deleted); trim `CollectionDetailView` 887→≤350, `SettingsView` 818→≤350, `ThemeGalleryView` 778→≤300, `QueuePanel` 760→≤350, `AccountView` 729→≤350; keep `packages/*`/`preetd` and `clients/nsh_bridge` isolated.
- **Waves:** W0 stop-ship typecheck + guard honesty + bridge security; W1 runtime spine + dead-code purge; W2 core listening loop + NativeApp ≤300 LOC; W3 Now Playing/Queue/Lyrics polish; W4 Library/persistence/themes/settings trim; W5 account/palette/release polish. Every wave: `nsh check` + `nsh build` + one real launch/manual smoke; no test matrices.
- **Open decisions Neon asks Astra to resolve:** bridge vs preetd for v1; 4 canonical themes vs 10; unified Now Playing stage vs right rail + overlay; Video Watch in v1; local folders/offline downloads in v1; Kawarp/glass investment; sign-in UX scope (signed-out first, cookie import sheet).

---

## 6. DeepSeek bug-fix pass (5 agents, disjoint ownership) — COMPLETED (major bugs only)

Full evidence: `docs/preet_bugfix_pass_results.md`. User redirected all five workers mid-pass to **fix only major/critical bugs and return immediately if none**. Results after integration:

- **Worker 1 — `NativeApp.tsx` compile + core wiring:** removed `SAMPLE_LYRICS`/demo simulate-scroll code, imported missing menu symbols, replaced invalid `"collection"` route and stale `LibraryFolder`/folderCount wiring with real `CollectionDetailView`/`LibraryView`/`SearchView` props, fixed collection/playlist playback seeding, Explore/Search request sequencing, queue revision and Boost volume persistence. `nsh check` + `nsh build` now pass.
- **Worker 2 — native UI components:** fixed `NowPlayingOverlay` TS errors; duplicate-`videoId` queue selection by identity; prototype-key leak in `shortcuts.ts`; cross-section queue move no-ops in `QueuePanel`/`player_helpers`.
- **Worker 3 — runtime controllers:** active-entry removal now advances/stops actual playback; undo tokens fenced to queue generation; pause cancels in-flight start/sign-in resume; retired bridge epochs rejected; `fetchStreamInfo` options/signal contract fixed; `session_prefs` hydration/save ordering fixed.
- **Worker 4 — media bridge:** `/store/queue` now persists `activeEntryId`/`activeIndex`; `Origin: null` and normalized loopback stream URL bypasses closed; redirects fail closed; mpv volume curve fixed so 0–200% linear boost respects the −1.0 dBTP limiter (200% measured peak 0.8910).
- **Worker 5 — data/auth:** `redactSensitive` covers camelCase/snake/PSID cookie/header/JSON/colon forms and (after orchestrator fix) path-delimited tokens; untrusted non-string `videoId` returns typed error; lyrics parser fixes; playability diagnostics preserved.

**Orchestrator-verified final gates:** `nsh check` exit 0; `nsh build` pass (498.2 KB js → `.nsh/out`); `bun test clients/nsh_desktop/` **436/436**; `bun test tools/` **167/167**; three guards ok / 8-of-8 MATCH; launch smoke: bridge healthy (`backend:"mpv"`), `nsh run` connected on macOS, zero stray processes.

**Still open / honest gaps:** runtime controllers (`PlaybackController`, `NavStore`, `SessionPrefs`, dev transport) remain unwired in the live app; `NativeApp.tsx` is still ~2,793 LOC (not ≤320) and still has `onSimulateDeviceSwitch` demo wiring; `HomeView`/`ExploreView`/`NowPlayingOverlay` not mounted; bridge has no bearer token yet; `auth_vault.redactAuthError` gaps; `check_nsh_desktop.ts` still doesn't run `nsh check`; CI still lacks `nsh check`/`nsh build`; no human visual/audio interaction test yet.

---

## 7. Open decisions for the one-shot Google AI Studio Neon debate

The final Astra × Neon debate and binding consensus is intentionally **not run in this session**. Paste `docs/preet_ai_studio_neon_prompt.md` into Google AI Studio with Neon. The prompt embeds the Astra dossier, the Neon opening position, and this bug-fix pass's verified results; it demands a single-pass debate + binding resolution table and explicitly instructs **keep excessive testing low** (no giant matrices/hundreds of unit tests; mandatory `nsh check` + `nsh build` + tiny regression set + short real smoke flow).

Key conflicts Neon must resolve (non-exhaustive; Neon generates the full table):
1. **Runtime authority:** Bun dev bridge (`127.0.0.1:18923`) as the v1 playback service vs wiring Blood `preetd` IPC now (Neon position: bridge now, preetd v2).
2. **Scope cuts:** Home/Search/Library only; hide Explore, Video, theme gallery, advanced audio; shrink Settings/Account.
3. **Visual ambition vs reliability:** Kawarp ambient + glass dock only on Now Playing with opaque/matte fallback vs static cover color only in v1.
4. **State authority:** single playback controller/queue state machine; occurrence-scoped `entryId`, `bridgeEpochId`/`committedQueueRev`, persistence.
5. **Auth/local scope in v1:** signed-out anonymous streaming first; local folders/offline downloads (Neon: cut from v1; Astra includes **Add folder** in Library) — real conflict to resolve.
6. **Themes:** Neon proposes 4 canonical themes; Astra says 2 polished themes (one dark, one light) with no gallery — resolve.
7. **Testing budget:** keep tiny regression set; how CI enforces `nsh check`/`nsh build` without slow matrices.
8. **Monolith decomposition:** NativeApp shell ≤300 LOC; which new views are actually mounted; deletion list (`src/state.ts`, `src/fixtures.ts`, duplicate player paths, unrelated docs file).

---

## 8. Verification log (orchestrator-run, 2026-12-25)

### Baseline (before this pass)
- `nsh check clients/nsh_desktop/NativeApp.tsx` → exit 1 (~30 TS errors)
- `bun test clients/nsh_desktop/` → 431 pass / 0 fail
- `bun test tools/` → 167 pass / 0 fail
- Guard CLIs → ok / 8-of-8 MATCH (despite failed `nsh check`)
- CI did not run `nsh check` or `nsh build`

### After bug-fix integration
- `nsh check clients/nsh_desktop/NativeApp.tsx` → **exit 0**
- `nsh build clients/nsh_desktop/NativeApp.tsx` → **pass** (`498.2 KB js, 1.8 MB bytecode` → repo root `.nsh/out`)
- `bun test clients/nsh_desktop/` → **436 pass / 0 fail** (24 files, 3851 expects)
- `bun test tools/` → **167 pass / 0 fail** (17 files, 611 expects; TLS 12/12)
- `bun run tools/check_nsh_desktop.ts` → `ok: nsh desktop guard passed`
- `bun run tools/check_no_raw_hex.ts` → `ok`
- `bun run tools/check_shared_tokens.ts` → 8/8 MATCH
- Launch smoke `bun tools/launch_preet_desktop.ts`: `/health` → `{"ok":true,"backend":"mpv","bridgeEpochId":"cd0246cd25ee4b32","committedQueueRev":1}`; `nsh run` → `macOS (Aashishs-MacBook-Air) connected, build 1`; shutdown left no bridge/nsh/mpv processes.
- Not verified: visual appearance, audible playback, interactive queue/lyrics, real network streaming.
