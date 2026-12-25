# Google AI Studio — One-Shot Neon Consensus Prompt (Preet)

You are **Neon**, principal architect and final consensus chair for **Preet**, a desktop YouTube Music + local music client (NSH 0.10 TSX desktop app, local Bun media bridge on 127.0.0.1:18923, Blood 0.0.22 daemon/core in the repo). Work in **one pass**. Do not ask follow-up questions. Do not write code; produce the decision-ready plan.

## Your job
Two independent gates ran in parallel:
- **Astra low** produced the product/UI/UX direction and locked visual spec below.
- **Neon** produced the opening architecture/execution blueprint below.
The user needs **debate + consensus now, in one go**. You must:
1. Actually debate: for each real conflict, state Astra's position, Neon's position, the failure scenario/trade-off, and your binding resolution.
2. Fuse the best of both into ONE plan that makes Preet easy to use, smooth, beautiful, elegant, and functionally reliable for real people — not a feature museum and not a test-count theatre.
3. Eliminate scope bloat. Cut table-stakes distractions from v1. Keep the magic that makes the app feel alive, but only where it is affordable and testable.
4. Produce a plan that implementing agents can execute without asking questions.

## User's exact standard
- "Still it is very incomplete AI Slop piece of shit. You have to make a plan to make it ... actually want users to use it. It should be very easy to use, smooth, beautiful, absolutely pretty, elegant, excellent."
- "Make sure everything is bug free."
- **Keep excessive testing low.** Do not prescribe giant test suites, huge matrices, hundreds of unit tests, or heavy QA bureaucracy. Rely on: mandatory `nsh check` + `nsh build`, a tiny high-signal regression set for real bugs, and a short manual/real-runtime flow per wave. Testing exists to prove the user can launch, browse, play, pause/seek, queue, read lyrics, and reopen the app without surprises.

## Verified repo reality (before bug-fix pass)
- Preet has a large Blood core, daemon, bridge, CLI/TUI, Android, and an NSH desktop app under `clients/nsh_desktop`.
- The desktop app is the current problem: `nsh check clients/nsh_desktop/NativeApp.tsx` failed with ~30 TypeScript errors (stale `SAMPLE_LYRICS`, missing `folderCount`, nonexistent `LibraryFolder` export, missing `ContextMenu`/`MenuItem`/`MenuSeparator`, stale `"collection"` route literal, implicit anys, `NowPlayingOverlay` child/style errors).
- `NativeApp.tsx` was a ~2,700-LOC monolith mixing old and new implementations. New views (`HomeView`, `ExploreView`, `NowPlayingOverlay`, `LibraryView`, etc.), the new runtime controllers under `src/runtime/` (`PlaybackController`, `ProgressBus`, `Transport`, `HttpBridgeAdapter`, `SessionPrefs`, `NavStore`) existed mainly as tests/types, not wired as the single live path. Live app calls helper modules directly.
- Yet `bun test clients/nsh_desktop/` reports 431/431 pass and `bun test tools/` 167/167 pass; static guards `check_nsh_desktop`, `check_no_raw_hex`, `check_shared_tokens` print "ok". CI never runs `nsh check` or `nsh build`, and there are zero NSH `.test.tsx` UI tests. Tests and docs were measuring pieces while the app itself could not typecheck.
- `.nsh/preet_app.js` was a stale build artifact. Docs (`docs/nsh_desktop_parity_consensus_plan.md`, `docs/phase_status.md`) claimed "<=320 LOC NativeApp", "wired runtime", "194 tests", "P0–P5 complete" — false in the live tree.
- Demo/slop leftovers existed in the live UI: "Simulate manual scroll" and `onSimulateDeviceSwitch` / `settings-simulate-device-switch`, `SAMPLE_LYRICS`; 9 primary sidebar destinations including Now Playing, Lyrics, Video, Themes, Account, Settings; 4 canonical + 6 community themes + 6 editorial palettes; screens 700–900 LOC each (CollectionDetailView 887, SettingsView 818, ThemeGalleryView 778, QueuePanel 760, AccountView 729, VideoWatchView 677). Sample-era files `src/state.ts` (1,694 LOC) and `src/fixtures.ts` (479 LOC) still exist.
- Bridge surface: `/health`, `/status`, `/play`, `/pause`, `/resume`, `/seek`, `/volume`, `/stop`, `/prefetch`, `/auth/*`, `/store/*`, `/_stream/*`; mpv preferred, ffplay fallback. `playback_state.ts` exposes `bridgeEpochId` + `committedQueueRev`, but the bridge does not own the queue playback index; the UI still owns queue algorithms. A `createPreetdTransportSkeleton()` exists but returns `preetd_ipc_not_wired_yet`.
- The working tree was mid-migration with large uncommitted changes. Five DeepSeek bug agents then fixed major bugs on disjoint scopes; the orchestrator-verified post-fix results are appended in Dossier C: `nsh check` exit 0, `nsh build` pass (498.2 KB js), desktop tests 436/436, tools tests 167/167, guards ok, launch smoke connected on macOS; however runtime controllers remain unwired, `NativeApp.tsx` is still ~2,793 LOC, bridge lacks bearer-token auth, and no human visual/audio check was done. Treat that as the current baseline — not as an excuse to re-add features.

## Decision rules for the debate
- Product truth first: the first 60 seconds must be effortless: launch → immediately useful Home/Search → one click plays → clear Now Playing/dock → queue/lyrics work → no dead controls or fake data. Signed-out mode must work without a sign-in wall.
- **One live path.** Pick exactly one state/playback authority and one UI tree. Kill duplicate implementations, dead seams, sample data, and half-wired controllers. Do not leave "later" parallel paths in the running app.
- **Simplicity is the feature.** Prefer deleting/hiding screens over inventing new ones. Theme system may remain token-driven, but v1 should polish 2 themes (one dark, one light) rather than showcase 10. Video Watch, theme gallery, community themes, ListenBrainz/Last.fm/Discord RPC (already banned), updater UI, and any speculative settings are candidates for deferral unless they are load-bearing.
- Keep the existing hard security/quality invariants: loopback-only bridge, fail-closed URL/TLS/auth handling, zero secrets in renderer/logs, semantic tokens only (zero raw hex in UI), no blurred/faded lyrics, no blur inside rows/lists, no sample/demo controls in production UI.
- **Do not over-test.** Make the verification budget explicit and small: build/typecheck gates, at most 1–2 new focused regression checks per wave, and a repeatable manual/runtime smoke flow. No huge test matrices, no per-function mock suites, no asserting on CSS/text where a build + real launch catches it.
- The plan must be executable by parallel agents with disjoint file ownership and a small number of gated waves. Sequence to get a working core loop quickly, then layer library/auth/polish.

## Output contract (return exactly these sections, concise, decisive)
1. **Verdict & One-Sentence Product** — what Preet becomes; what changes now.
2. **Debate & Binding Resolutions** — a table of every conflict between Astra and Neon: Issue | Astra | Neon | Resolution | Why. Include scope cuts, visual ambition vs simplicity, runtime authority (bridge vs preetd), theme count, motion/shader investment, onboarding/auth, local folders/offline, testing budget. No fence-sitting.
3. **Locked V1 Scope** — IN / OUT / LATER with one-line reasons. Explicit deletion list of files/screens/controls/sample data.
4. **Locked Product & Visual Spec** — synthesized from Astra, with any Neon corrections. Must include: navigation/shell for ≥1200 / 960–1199 / 720–959 / <720; first-run/signed-out Home; Search; Library/Collection; Persistent Dock; Now Playing; Queue; Lyrics; minimal Settings/Account; exact states; semantic token/type/motion/glass rules; microcopy tone; anti-slop rejection list.
5. **Locked Architecture** — authoritative state machine and ownership (queue entries/occurrence, active entry/index, bridgeEpochId/committedQueueRev, position/progress, auth, storage); module/file boundaries and contracts; what is deleted or collapsed; bridge vs preetd decision; security boundaries; failure/recovery behavior. Cite exact target paths and approximate LOC caps.
6. **Execution Waves (≤6)** — table: Wave | User-visible outcome | Disjoint file ownership | Must delete/change | Exit gate. Gates must include `nsh check` + `nsh build` + the small real smoke; keep tests lean. First wave must produce a launchable, type-clean, beautiful core flow, not infrastructure theatre.
7. **48-Hour Stop-Ship List** — ordered P0/P1/P2 actions with file paths and acceptance evidence. Include "truth in docs/CI" (no false "verified" claims; add nsh check/build to the mandatory gate).
8. **Testing Budget (Low)** — exactly what to keep, what not to add, and the 5-minute manual acceptance route.
9. **What We Will NOT Build (This Pass)** — explicit non-goals.
10. **Risks, Unknowns & Kill Criteria** — top risks with early warning signals and what would cause a scope rollback.
11. **Agent Handoff** — 8–12 imperative rules for implementing agents, including reporting format (owned files, user-visible change, commands run + results, residual risk) and not touching another owner's files.

Be blunt about what is slop and what must be cut. Do not invent files or facts not in the dossier; cite paths when asserting repo details. Do not output "it depends" — choose.

---
## DOSSIER A — Astra Low (UI/Product Design Gate) draft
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


---
## DOSSIER B — Neon Architecture Gate opening position
# Preet Desktop — Neon Architecture Opening Position (Gate Draft)

> **Scope:** Read-only architectural blueprint for the next Preet macOS desktop release (`clients/nsh_desktop` + `tools/dev_media_bridge.ts` + `tools/bridge/*`). Prepared as Neon's opening position for the single-pass Astra × Neon consensus debate. Snapshot 2026-12-25. Line numbers/defects reflect the pre-bug-fix snapshot and must be re-verified at Wave 0.

## 1. Ground Truth: Top 10 Architecture & Reliability Defects

1. **Broken entrypoint hidden behind green unit tests (`clients/nsh_desktop/NativeApp.tsx`, 2,687 LOC).** `nsh check clients/nsh_desktop/NativeApp.tsx` failed with ~30 TS errors (stale `LibraryFolder` import, stale `"collection"` literal against `RouteId` in `src/model/player_model.ts`, missing `SAMPLE_LYRICS`/menu symbols, style/child mismatches in `NowPlayingOverlay`). `bun test` passes 431 tests on isolated modules, and `tools/check_nsh_desktop.ts` only runs regex/string checks — it never invokes `nsh check` or `nsh build`.
2. **16 unwired or dead modules (~7,000+ LOC) coexist with the monolith.** `NativeApp.tsx` did not import `src/runtime/{playback_controller,nav_store,progress_bus,session_prefs,transport,backend_port,http_bridge_adapter}.ts`, `HomeView`, `ExploreView`, `NowPlayingOverlay`, `ThemeQuickSwitcher`, or legacy `src/state.ts` (1,694 LOC), `src/fixtures.ts` (479), `src/ipc.ts` (227), `src/primitives.tsx` (471), `src/components/Chrome.tsx` (868).
3. **Four overlapping backend/transport abstractions create split-brain wiring.** (a) direct fetch/bridge calls in `src/live_media.ts` + `src/ytmusic_live.ts` + `src/api/browse.ts` (the only path `NativeApp.tsx` uses); (b) `PlaybackTransport` in `src/runtime/transport.ts` with stub `createPreetdTransportSkeleton`; (c) `MediaBackendPort` / `HttpBridgeAdapter`; (d) `PreetdClient` in `src/ipc.ts`.
4. **Conflicting queue identity & route models.** `player_model.ts` deduplicated/removed tracks by `videoId`; `playback_controller.ts` uses occurrence-scoped `entryId`. `RouteId` disagrees with `NavRoute` in `nav_store.ts` and `NativeApp.tsx`.
5. **Localhost bridge CSRF / unauthenticated `Origin: null` vulnerability.** `tools/dev_media_bridge.ts` permitted `origin === "null"` and any `http(s)://localhost|127.0.0.1` origin with no session bearer token. Any sandboxed iframe (`Origin: null`) or local dev page could invoke `POST /auth/innertube` (using stored YouTube cookies), `POST /auth/import`, `POST /play`, or read `/store/history`, `/store/likes`, `/store/settings`.
6. **Overly permissive stream URL allowlist on `/play` and `/prefetch`.** `validateStreamUrl` blocked loopback hosts but allowed arbitrary public `https://` URLs (SSRF / non-YouTube proxy surface), even though `tools/bridge/innertube_resolver.ts` already defines `isYouTubeHttpsUrl`.
7. **Duplicate Now Playing & Browse views + bloated subviews.** `NowPlayingStage.tsx` (423 LOC) and `NowPlayingOverlay.tsx` (237) overlap; `HomeView`/`ExploreView` sit unused while `NativeApp` renders browse inline; `CollectionDetailView` (887), `SettingsView` (818), `ThemeGalleryView` (778), `QueuePanel` (760), `AccountView` (729) mix layout, state, and business logic.
8. **Stale build artifacts & repo litter.** `.nsh/preet_app.js` stale; stray `.nsh/` dirs under `src/native/browse/.nsh/` and `src/native/shell/.nsh/`; unrelated file `docs/lnmu-result-data-research-2026-12-24.md`; `clients/nsh_bridge/` vs `clients/nsh_desktop/` with no clear boundary.
9. **False-green documentation.** `docs/phase_status.md` declared P0–P5 complete and `v0.1.0-alpha` ready; `docs/nsh_desktop_parity_consensus_plan.md` described a `<=320 LOC` `NativeApp.tsx` shell that did not exist in the working tree.
10. **Unclear `preetd` vs bridge story for desktop v1.** Blood `preetd` passes UDS codec tests, but NSH 0.10 desktop TSX has no native UDS client wired (`PREETD_IPC_NOT_WIRED_ERROR`).

## 2. Target Architecture for Next Release (v1 Desktop)

### 2.1 Chosen Runtime Topology: NSH Desktop UI → Local Loopback Media Service
**Decision:** For desktop v1, make the Bun local media service (`127.0.0.1:18923`, `tools/dev_media_bridge.ts` + `tools/bridge/*`) the single authoritative local backend, launched and supervised by `tools/launch_preet_desktop.ts`. Do **not** wire `preetd` into desktop v1. Keep `packages/daemon` isolated until NSH exposes a native UDS transport or `preetd` speaks the same local IPC contract.

**Justification:** the Bun bridge already works end-to-end (mpv IPC with ffplay fallback, 512 KiB bounded Range chunk proxy, SQLite WAL persistence, encrypted cookie vault, `bridgeEpochId`/`committedQueueRev`). Deleting the 3 unused transport wrappers (`src/ipc.ts`, `src/runtime/transport.ts`, `src/runtime/backend_port.ts` + `http_bridge_adapter.ts`) removes ~840 LOC of dead abstraction and dual truth. A future `preetd` swap becomes one `MediaServiceClient` implementation because UI state flows through `PlaybackController` and `NavStore`, never raw `fetch`.

### 2.2 Public Contracts & State Ownership
| Domain | Authoritative Owner | Storage / Wire | Public Interface |
|---|---|---|---|
| Playback engine & position | `tools/bridge/mpv_engine.ts` + `playback_state.ts` | In-memory + mpv IPC socket | `POST /play`, `/pause`, `/resume`, `/stop`, `/seek`, `/volume`, `GET /status`, `POST /prefetch`, `GET /health` |
| Queue & active occurrence | `src/runtime/playback_controller.ts` mirrored to `tools/local_store.ts` | `GET/PUT /store/queue` (`bridgeEpochId`, `committedQueueRev`) | `playNow`, `enqueueNext`, `enqueueEnd`, `moveEntry`, `removeEntry` (returns `QueueUndoToken`), `undoRemove`, `selectEntry`, `next`, `prev`, `setRepeat`, `toggleShuffle` |
| Catalog (Home, Search, Collection, Up Next) | `src/api/catalog.ts` (merged from `ytmusic_live.ts` + `api/browse.ts`) | Direct HTTPS when anonymous; `POST /auth/innertube` when signed-in | `fetchHome()`, `search()`, `fetchCollection()`, `fetchUpNext()`, `resolveStream()` |
| Lyrics | `src/api/lyrics.ts` | LRCLIB + YTM fallback; max-25 in-memory LRU | `fetchLyrics(track, signal)` → `{ source, synced, lines: { startMs, endMs, words: string[] }[] }` (whole words only; zero `lit_chars`) |
| Library, History, Settings | `tools/local_store.ts` (SQLite WAL) | `/store/likes`, `/store/playlists`, `/store/history`, `/store/settings` | `store_client.ts` |
| Account & Cookies | `tools/auth_vault.ts` + `tools/bridge/innertube_resolver.ts` | Encrypted vault on disk; cookies never leave bridge | `auth_client.ts`: `/auth/status`, `/auth/import`, `/auth/refresh`, `/auth/switch-channel`, `/auth/signout` |
| Navigation & UI chrome | `src/runtime/nav_store.ts` + `src/runtime/session_prefs.ts` | In-memory stack (depth ≤50) + `/store/settings` | `NavStore`: `push`, `replace`, `back`, `forward`, `patchActive` |

### 2.3 Domain Invariants & State Machines
1. **Occurrence-scoped Queue Identity:** every queue item is `{ entryId, track }`; duplicate `videoId`s are distinct; `activeEntryId` (not `videoId`/raw index) identifies the playing occurrence. Remove `videoId`-keyed queue helpers from `player_model.ts`.
2. **Epoch & Revision Fencing:** fresh `bridgeEpochId` per bridge process; every queue mutation increments `committedQueueRev`. If `/status` returns a new `bridgeEpochId`, re-hydrate `/store/queue` or re-push local queue instead of applying stale polls.
3. **Serialized Playback Operations (`opSeq`):** `play`, `next`, `prev`, `seek`, `selectEntry` increment a monotonic `opSeq` and abort in-flight resolve/prefetch via `AbortController`; late responses with `reqSeq !== opSeq` are dropped.
4. **Scrub vs Poll Isolation:** while `scrubbing === true`, `/status` polls update `durationMs`/`playing` but never overwrite `displayPosMs`; release commits ONE `POST /seek` with a 400 ms settle window.
5. **Shuffle & Repeat State Machine:** `repeat: "off" | "all" | "one"`; on natural end (`ended === true` once per `opSeq`): `one` restarts active `entryId` at 0 ms; `off` advances or stops; `all` wraps. Shuffle keeps a deterministic permutation of `entryId`s with `activeEntryId` pinned at cursor 0; toggling off restores canonical order without interrupting playback.
6. **Optimistic Mutations with Undo:** `removeEntry` mutates immediately, returns a 5-second `QueueUndoToken`, schedules debounced `PUT /store/queue`. Like/unlike updates optimistically and reverts with a toast on bridge error.
7. **Anonymous 1 MiB Stream Gate & Auth Expiry:** on `isOneMibGateError` or 403/login-required, transition `playbackError` to typed `auth_required` (single non-blocking Sign In banner; no infinite retry). If signed-in cookies expire (`health === "expired"`), fail closed to `anonymous` and clear in-memory session cookies.
8. **Crash Recovery:** SQLite WAL; launcher kills stale mpv children and removes orphan IPC sockets on SIGINT/SIGTERM/startup.

### 2.4 Security & Trust Boundaries
1. **Per-session Loopback Bearer Token:** launcher generates a 32-byte CSPRNG hex token, passes via `PREET_BRIDGE_TOKEN` to bridge and `nsh run`; bridge requires `Authorization: Bearer <token>` on all mutating routes and all `/auth/*` and `/store/*` routes; only `GET /health` unauthenticated returning `{ ok, backend }`.
2. **Reject `Origin: null` and tighten CORS:** only requests with no `Origin` header (native NSH client) + valid Host in `LOOPBACK_HOSTS` + valid bearer token; cross-origin browser requests get 403.
3. **Strict Stream URL Allowlist:** `validateStreamUrl` limited to HTTPS + YouTube/googlevideo media hosts, blocking private IPs, credentials, control chars.
4. **Zero Secrets to Renderer/Logs:** cookies, `SAPISID`, Authorization headers, signed stream query params (`sig`, `s`, `n`, `pot`) never leave bridge; stripped before logging via `redactUrl`/`redactErrorText`/`redactAuthError`; never in `/auth/status` or UI state.
5. **Fail-Closed Auth:** never fall back to unverified cookies or silent plaintext storage if vault decryption fails; return `{ mode: "anonymous", health: "error" }` requiring explicit re-import.

### 2.5 Module Boundaries & File Targets
| Action | Files | Target |
|---|---|---|
| Shrink to thin shell | `NativeApp.tsx` (2,687 → ≤300 LOC) | Window setup, theme provider, controller/nav bindings, route switch, dock, modals/toasts; zero inline browse/queue/playback logic |
| Keep & wire | `src/runtime/{playback_controller,nav_store,progress_bus,session_prefs,store_client,auth_client}.ts` | Single runtime layer + one `MediaServiceClient` (`src/runtime/media_service.ts`) |
| Consolidate API | `src/live_media.ts` + `src/ytmusic_live.ts` + `src/api/browse.ts` → `src/runtime/media_service.ts` + `src/api/catalog.ts` + `src/api/lyrics.ts` | Eliminate 3-way split / duplicate `YtMusicTrack` conversions |
| Delete dead/duplicate | `src/state.ts`, `src/fixtures.ts`, `src/ipc.ts`, `src/primitives.tsx`, `src/components/Chrome.tsx`, `src/runtime/transport.ts`, `backend_port.ts`, `http_bridge_adapter.ts`, `NowPlayingOverlay.tsx` (folded into stage), stray `.nsh/`, `docs/lnmu-result-data-research-2026-12-24.md` | ~4,600+ LOC deleted |
| Unify & trim views | `CollectionDetailView` (887→≤350), `SettingsView` (818→≤350), `ThemeGalleryView` (778→≤300), `QueuePanel` (760→≤350), `AccountView` (729→≤350) | Pure props/callbacks; zero embedded state machines |
| Keep isolated | `packages/*` (`preetd`), `clients/nsh_bridge/` | No v1 desktop edits; mark archived/experimental |

## 3. Gated Execution Plan (6 Waves, Disjoint File Ownership)
**Testing discipline ("keep excessive testing low"):** every wave runs the same 3 mandatory gates: (1) `nsh check clients/nsh_desktop/NativeApp.tsx`, (2) `nsh build clients/nsh_desktop/NativeApp.tsx`, (3) one real app launch + 2-minute manual smoke via `bun tools/launch_preet_desktop.ts`. No new unit-test matrices. Keep only high-value behavioral tests (`playback_controller.test.ts`, `nav_store.test.ts`, `tools/bridge/playback_state.test.ts`, `tools/auth_vault.test.ts`, `tools/local_store.test.ts`) and prune tests for deleted legacy modules.

- **Wave 0 — Stop-Ship Typecheck, Guard Honesty & Bridge Security (hours 0–12).** Own: `tools/check_nsh_desktop.ts`, `tools/dev_media_bridge.ts`, `tools/launch_preet_desktop.ts`, `docs/phase_status.md`, `NativeApp.tsx` (compile fixes only). Delete stray `src/native/*/.nsh/` + unrelated docs file. Fix all `nsh check` errors; make `check_nsh_desktop.ts` actually run `nsh check`/fail on error; add `PREET_BRIDGE_TOKEN` bearer auth, reject `Origin: null`; restrict `validateStreamUrl`; mark phase status honestly. Exit: `nsh check` 0 errors, `nsh build` succeeds, unauthenticated/Origin-null requests rejected, app launches.
- **Wave 1 — Single Runtime Spine & Dead-Code Purge (hours 12–36).** Own: `src/runtime/*`, `src/model/player_model.ts`, `src/api/*`. Delete legacy modules listed above + their tests. Create `src/runtime/media_service.ts` with bearer header; unify `RouteId`; remove `videoId`-keyed queue helpers and `SAMPLE_LYRICS`; wire `PlaybackController` + `NavStore` + `ProgressBus`. Exit: `nsh check`, `nsh build`, kept runtime tests pass.
- **Wave 2 — Core Listening Loop & `NativeApp.tsx` Decomposition (≤300 LOC).** Own: `NativeApp.tsx`, `src/native/browse/*`, `src/native/shell/{SidebarNav,TopBar,FloatingDock}.tsx`. Replace monolith with thin shell wired to controller/nav; wire Home, Search, CollectionDetail, Sidebar, TopBar, Dock with skeletons/empty states/instant play. Exit: ≤300 LOC shell, gates pass, manual smoke launch → home → search → play → seek → next/prev.
- **Wave 3 — Now Playing Stage, Queue & Synced Lyrics Polish.** Own: `src/native/player/{NowPlayingStage,QueuePanel,LyricsPanel,VideoWatchView}.tsx`; delete `NowPlayingOverlay.tsx` (merged). Artwork-reactive ambient only on stage with matte/Paper fallback; scrub-safe seek; queue by `entryId` with reorder/remove + 5s undo; solid 100%-opacity whole-word lyrics (Devanagari-safe, zero `lit_chars`, zero blur). Exit gates + manual duplicate-tracks/scrub/lyrics/Paper smoke.
- **Wave 4 — Library, Persistence, Themes & Visual Cohesion.** Own: `LibraryView`, `ThemeGalleryView`, `ThemeQuickSwitcher`, `SettingsView`. Wire likes/playlists/history to store with optimistic like/unlike; trim Settings/ThemeGallery to target LOC; verify zero raw hex; persist theme, volume, queue, likes, history. Exit gates + restart persistence smoke across 2+ themes incl. Paper.
- **Wave 5 — Signed-In Account Flow, Command Palette & Release Polish.** Own: `src/native/account/*`, `AeriCommandPalette.tsx`, `BoostSafetyModal.tsx`. Cookie import, channel switch, refresh, sign-out end-to-end; expired session handling; keyboard shortcuts (`Space`, `Cmd+K`, `Cmd+F`, arrows) + boost safety modal; honest phase status. Exit gates + signed-out → sign-in → switch channel → sign-out + keyboard-only smoke.

## 4. First 48 Hours: Stop-Ship Checklist
| Priority | Item | Files | Acceptance |
|---|---|---|---|
| P0 | Fix all `nsh check` TS errors | `NativeApp.tsx`, `NowPlayingOverlay.tsx`, `player_model.ts` | `nsh check` exits 0 |
| P0 | Make `check_nsh_desktop.ts` run `nsh check` (or fail loudly if absent) | `tools/check_nsh_desktop.ts` | Deliberate TS error makes guard non-zero |
| P0 | Close bridge CSRF/SSRF: remove `Origin: null`, bearer token on `/auth/*`/`/store/*`/mutating playback, YouTube/googlevideo allowlist | `dev_media_bridge.ts`, `launch_preet_desktop.ts`, `live_media.ts`, `auth_client.ts`, `store_client.ts` | Unauth `curl` to `/auth/status` or `/store/likes` gets 401; `Origin: null` gets 403 |
| P1 | Delete dead legacy modules + stray `.nsh/` + unrelated docs file | `src/**`, `docs/` | gates pass with ~4,600 fewer LOC |
| P1 | Rebuild fresh `.nsh/preet_app.js`; verify launcher plays a real track end-to-end | launcher, `.nsh/` | live audio, pause/resume/seek, zero orphan mpv after shutdown |
| P2 | Replace false-green prose in `docs/phase_status.md` with timestamped gate table + exact command output | `docs/phase_status.md` | doc matches live repo with zero unverified claims |

## 5. Open Decisions for Astra × Neon Debate
1. **Desktop v1 backend: Bun media bridge vs Blood `preetd`?** Neon: bridge for v1, defer preetd IPC to v2. Flip if a verified native UDS client exists in NSH 0.10 TSX today without regression.
2. **Theme count: 4 canonical vs 10?** Neon: 4 canonical (Dark, Light, Matte Paper, Ambient/OLED), cut 6 community themes + editor from v1. Flip if community themes cost zero maintenance and materially improve first-impression delight.
3. **Now Playing: unified stage vs right rail + overlay?** Neon: one persistent FloatingDock + one full-bleed NowPlayingStage with Up Next/Lyrics/Related tabs; delete overlay + duplicate rail. Flip if Astra requires a wide-viewport (≥1280) queue rail using the exact same `QueuePanel` instance.
4. **Video Watch in v1?** Neon: defer/hide unless mpv window embedding is reliable in NSH 0.10; a broken Video tab makes the app feel like slop. Flip if verified working video surface exists today.
5. **Local folders & offline downloads in v1?** Neon: cut from v1; ship rock-solid streaming + SQLite likes/playlists/history first. Flip if user treats offline as a launch blocker over polish.
6. **Kawarp shader / glass investment?** Neon: keep existing `KAWARP_WGSL` only on NowPlayingStage with static-gradient fallback on Paper/reduced motion; zero blur/shader inside lists/cards; no new shader cycles until core UX is silky. Flip if Astra proposes a minimal single-pass visual fix backed by live screenshots.
7. **Account sign-in UX scope?** Neon: signed-out first-class (instant Home/Search/Radio/Lyrics/local Likes/Playlists/History); sign-in is a clean optional "Paste Cookies / Import" sheet with Brand Account switching; no embedded OAuth/WebView login flow in v1. Flip if NSH 0.10 ships turnkey native WebView cookie-capture.

## 6. Verdict, Explicit Non-Goals & Residual Risks
**Not building this pass:** `preetd` UDS integration in desktop; Android/Kotlin/TUI/CLI expansion; `clients/nsh_bridge` Rust shell work; local folder scanner, offline `.part` manager, OPML/NewPipe import, SponsorBlock/RYD, custom theme editor; new test frameworks/snapshot matrices.
**Top residual risks:** (1) YouTube anti-bot / 1 MiB anonymous throttle / PO-token churn — mitigated by `auth_required` gate + 512 KiB Range proxy, but signed-in cookies remain the reliable escape hatch; (2) concurrent bug-agent edits colliding with Wave 0–1 — Helium must audit diffs against `nsh check` and discard speculative abstractions before Wave 0; (3) NSH 0.10 runtime/layout quirks — every wave needs a human visual launch check; (4) bridge lifecycle when launched outside `launch_preet_desktop.ts` — app must detect unhealthy `/health` and show a clear recovery state.


---
## DOSSIER C — Concurrent DeepSeek bug-fix pass results (verified by orchestrator)
# Preet — Parallel DeepSeek Bug-Fix Pass Results (2026-12-25)

**Mode:** five `swarm-worker` agents on disjoint ownership, instructed by the user mid-pass to **fix only major/critical bugs** and return immediately if none exist. Below is the orchestrator-verified outcome, not worker self-report alone.

## Orchestrator verification (after integration)

| Gate | Result |
|---|---|
| `nsh check clients/nsh_desktop/NativeApp.tsx` | **exit 0 (pass)** |
| `nsh build clients/nsh_desktop/NativeApp.tsx` | **pass** — `Built clients/nsh_desktop/NativeApp.tsx into .nsh/out (498.2 KB js, 1.8 MB bytecode)` |
| `bun test clients/nsh_desktop/` | **436 pass / 0 fail** (24 files, 3851 expects) |
| `bun test tools/` | **167 pass / 0 fail** (17 files, 611 expects; TLS harness 12/12) |
| `bun run tools/check_nsh_desktop.ts` | `ok: nsh desktop guard passed` |
| `bun run tools/check_no_raw_hex.ts` | `ok: no raw hex color literals in UI screens/controls` |
| `bun run tools/check_shared_tokens.ts` | 8/8 MATCH, 0 drift, 0 error |
| Live launch smoke (`bun tools/launch_preet_desktop.ts`) | bridge healthy at `127.0.0.1:18923` (`backend:"mpv"`), `nsh run` built 570.9 KB js and logged `macOS (...) connected, build 1`; clean shutdown left zero stray bridge/nsh/mpv processes |

Orchestrator also fixed one regression exposed after integration: `redactSensitive` in `clients/nsh_desktop/src/ytmusic_live.ts` did not treat `/` or `\` as a key delimiter, so `createPreetdTransportSkeleton("/tmp/token=abc.sock")` leaked `abc.sock` in its error (`transport.test.ts` failure). Added path delimiters to `SENSITIVE_KV_RE`; full desktop suite now 436/436.

**Not verified:** human visual review/screenshots, audible live playback, queue/lyrics interactions in the window, real YouTube network playback. No claim is made for those.

## Major bugs fixed by worker scope

### 1. `NativeApp.tsx` (compile + core wiring) — `clients/nsh_desktop/NativeApp.tsx`
- Imported missing `ContextMenu`/`MenuItem`/`MenuSeparator` from `nsh/base`.
- Removed stale `SAMPLE_LYRICS` fallback blocks and the demo "Simulate manual scroll" control/state; honest empty lyrics state.
- Replaced invalid `"collection"` route usage with local collection state; wired `CollectionDetailView` from Explore/Search, including playlist/collection playback seeding.
- Replaced stale `LibraryFolder`/folderCount demo wiring with current `LibraryView` props (likes/history/playlists, tabs, creation/deletion/open, store-backed loading).
- Wired current `SearchView` props; added request sequencing/error handling for Explore/Search fetches.
- Fixed `BoostSafetyModal` confirm to persist volume via `applyVolume`.
- Fixed queue state bugs: replaying loaded seed no longer wipes autoplay radio; queue revision bumped on mutations; `video_watch` snapshot timing.
- **Verified result:** `nsh check` and `nsh build` pass.

### 2. Native UI components — `src/native/player/*`, `src/native/shell/*`
- `NowPlayingOverlay.tsx`: fixed both TS errors (typed `child: JSX.Element`; progress width typed as percentage template literal). Queue selection now resolves duplicate-`videoId` rows by object identity first.
- `shortcuts.ts`: own-property guard prevents prototype keys (`__proto__`, `constructor`) returning inherited values.
- `QueuePanel.tsx`/`player_helpers.ts`: move up/down disabled across pinned/autoplay-radio section boundaries; no invisible no-op swaps.
- **Verified:** no TS errors remain under `src/native/`; scoped tests 84/84. `NowPlayingOverlay` is still not imported by `NativeApp.tsx`.

### 3. Runtime controllers — `src/runtime/playback_controller.ts`, `http_bridge_adapter.ts`, `session_prefs.ts`
- Removing the active queue entry now stops/advances backend playback and progress consistently.
- Undo tokens bound to queue generation; stale undos can no longer corrupt a replaced/mutated queue or hijack selection.
- `pause()` invalidates in-flight start/sign-in resume via `playAttemptSeq`.
- Retired bridge epochs rejected as stale; old snapshots cannot roll back the queue.
- Progress bus updated on playing/duration snapshots lacking `positionMs`.
- `http_bridge_adapter.fetchStreamInfo` correctly passes `(videoId, undefined, options)` (previously passed options as signal).
- `session_prefs`: hydration queue snapshots no longer dropped, saves serialized, timer rejections handled.
- **Verified:** runtime tests pass (79/79 after redaction fix).

### 4. Media bridge — `tools/bridge/*`, `tools/dev_media_bridge.ts`
- `/store/queue` PUT/POST now validates and persists `activeEntryId`/`activeIndex` (duplicate-occurrence restore, `A → B → A → C`).
- Rejects `Origin: null` (no reflected `ACAO: null`), handles bracketed IPv6 loopback origin.
- `validateStreamUrl` blocks normalized loopback forms (`localhost.`, `*.localhost`, `127.0.0.0/8`, `0.0.0.0/8`, IPv4-mapped IPv6, `[::]`/`[::1]`).
- `probeStream` and stream proxy upstream fetch use `redirect: "error"` (fail-closed redirect bypass).
- mpv volume: runs at `--volume=100` with linear `volume=<clamped>` + `alimiter=limit=0.891:level=disabled` audio filter updated via `af`; 200% measured output peak `0.8910` (−1.00 dBFS), fixing cubic post-limiter boost.
- **Verified:** `bun test tools/bridge/` 3/3, `live_media.test.ts` 28/28, worker's temporary-port bridge smoke 27/27; port freed, no stray processes. Orchestrator's launch smoke confirmed healthy bridge.

### 5. Data/auth/guards — `src/ytmusic_live.ts`
- `redactSensitive`: suffix-based sensitive keys cover camelCase/snake (`apiKey`, `api_key`, `poToken`), PSID cookie names, header/colon and JSON forms; URL redaction preserves trailing prose punctuation. Orchestrator added `/` and `\` delimiters so socket paths like `/tmp/token=abc.sock` are redacted.
- Untrusted non-string `videoId` no longer throws TypeError in `fetchStreamInfo`; string guards added to search/up-next/lyrics calls.
- Lyrics parsing: dual-script duplicate timestamps end at next distinct timestamp; enhanced-LRC inline `<mm:ss.xx>` tags stripped; 4+ digit millisecond fractions parsed.
- Playability diagnostic: later generic failures no longer overwrite earlier specific `IOS: UNPLAYABLE - Video unavailable` reason.
- **Verified:** `ytmusic_live.test.ts` 33/33; all desktop tests 436/436.

## Major / structural items NOT fixed in this pass (honest remaining local gaps)

1. **Runtime controllers are still unwired in the live app.** `createPlaybackController`, `createNavStore`, `createSessionPrefs`, `createDevBridgeTransport` have zero non-test references; `NativeApp.tsx` still calls live API helpers directly. Contract-bug fixes in `src/runtime/` are verified only by tests, not by the running UI yet.
2. **`NativeApp.tsx` is still ~2,793 LOC** (not the ≤320 LOC shell in the docs); `HomeView`/`ExploreView`/`NowPlayingOverlay` are not mounted; `onSimulateDeviceSwitch` demo wiring still exists in `NativeApp.tsx`/`SettingsView.tsx`.
3. **Bridge bearer-token auth not implemented.** Neon recommended per-session `PREET_BRIDGE_TOKEN`; the bridge still has no bearer auth. The `Origin: null` + loopback URL + redirect failures were fixed, but arbitrary local processes can still call the loopback bridge (inherent without token).
4. **`tools/auth_vault.ts` `redactAuthError`** still has JSON-quoted/mixed-case key redaction gaps (identified by worker 5, not fixed under major-only priority).
5. **`tools/check_nsh_desktop.ts` does not run `nsh check`** (still static source scan, so it can print `ok` even on a type error). CI still does not run `nsh check` or `nsh build`.
6. **`clients/nsh_desktop/.nsh/preet_app.js` remains a stale ignored artifact** (now located at repo root `.nsh/out/bundle.js` for fresh build). Launcher uses `nsh run NativeApp.tsx` so it recompiles.
7. **Minor/medium bridge issues** left untouched: stream proxy unknown-total 416 EOF handling, non-JSON 401/403 ordering in `proxyInnertubeRequest`, launcher health-body validation.
8. **No human visual/audio/interaction verification** in this pass; launch smoke only confirms process start, bridge health, and macOS window connection.

