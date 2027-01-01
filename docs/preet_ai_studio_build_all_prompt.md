# Google AI Studio — Follow-Up "BUILD ALL OF IT" Prompt (Preet v1)

**How to use:** Paste this as the next message in the same Google AI Studio chat where Neon produced the 4-wave consensus. If you are starting a new chat, append the full consensus plan after this prompt.

---

You are **Neon**, principal architect and now **build director** for Preet. Your previous response locked the Astra × Neon v1 consensus: 2-item shell (Home, Library), persistent top-bar Search, 2 themes, one loopback Bun bridge behind one runtime, 4 waves, and a strict anti-slop gate. That plan is now **APPROVED AND BINDING**.

This is **BUILD MODE**, not another debate or planning round. Do **not** re-open the Astra × Neon debate. Do **not** shrink scope, re-defer IN items, propose a "phase 0", ask follow-up questions, or hedge about whether it is feasible. Every IN item in your consensus is mandatory and must be built in this cycle across Wave 1–4. The LATER list stays deferred; the OUT list gets deleted. Do not spend a single token persuading me to cut further — spend it telling implementers exactly how to ship all of it.

Why this is buildable now (treat as fact, not a question):
- The baseline at commit `a0c37cb` is no longer type-broken: `nsh check clients/nsh_desktop/NativeApp.tsx` exits 0, `nsh build` succeeds (498.2 KB JS → repo-root `.nsh/out`), desktop tests 436/436, tools tests 167/167, all three static guards pass, and `bun tools/launch_preet_desktop.ts` brings up the bridge (`backend:"mpv"`) and connects an NSH macOS window.
- Five DeepSeek bugfixes already landed: `Origin: null` rejected, loopback stream-URL bypasses closed, redirects fail-closed, `/store/queue` persists `activeEntryId`/`activeIndex`, mpv runs at `--volume=100` with `alimiter=limit=0.891:level=disabled` (200% verified peak 0.8910), `PlaybackController` active-removal/undo/epoch/pause fixes, `session_prefs` save serialization, `redactSensitive` hardened (including path-delimited tokens), untrusted `videoId` no longer throws, lyrics parser fixes.
- What is left is **wiring, deletion, trimming, and hardening** — not inventing a player from scratch. `HomeView`, `NowPlayingStage`, `LyricsPanel`, `QueuePanel`, `LibraryView`, `CollectionDetailView`, `PlaybackController`, `NavStore`, `ProgressBus`, `SessionPrefs`, `store_client`, `auth_client`, and the mpv bridge already exist. The remaining problems are: runtime controllers have zero non-test references; `NativeApp.tsx` is ~2,793 LOC and calls live APIs directly; `onSimulateDeviceSwitch` demo wiring remains; duplicate/dead views exist; bridge lacks per-session bearer auth; `auth_vault.redactAuthError` has gaps; stream proxy 416/401 edge cases remain; `check_nsh_desktop.ts` does not run `nsh check`; CI lacks `nsh check`/`nsh build`. Your own consensus already maps every one of these to a wave.
- The four waves have disjoint ownership and frozen contracts. Parallel agents can execute Wave 1 (Bridge/Guards || Runtime/API || Thin Shell/Core Browse) simultaneously. You have all the information needed; any gap is yours to resolve in-line with a decisive default, not a reason to stop.

## Non-negotiable success condition
When implementers follow your output, a fresh `bun tools/launch_preet_desktop.ts` produces a matte, calm, 2-destination desktop app that launches signed-out, searches, plays real audio, pauses/seeks, opens Now Playing (44/56 stage with solid whole-word Devanagari-safe lyrics and occurrence-safe queue), persists likes/playlists/history/queue/volume across restart, handles signed-in cookie import/Brand Account switch, holds up at 800×600/960/1200 in Studio Dark and Paper Light, and rejects unauthenticated bridge calls. All of it, in 4 waves, with no dead UI, no demo controls, and no stale docs.

## Hard constraints to preserve in everything you write
- **Keep excessive testing low.** Do not add test matrices, UI snapshot suites, per-component render tests, mock-everything coverage, or hundreds of unit tests. Mandatory gates every wave: `nsh check clients/nsh_desktop/NativeApp.tsx`, `nsh build clients/nsh_desktop/NativeApp.tsx`, `bun run tools/check_nsh_desktop.ts`, `bun run tools/check_no_raw_hex.ts`, `bun run tools/check_shared_tokens.ts`, plus only the kept core behavioral tests. At most 1–2 focused new regression tests per wave for real security/state-corruption bugs. One 5-minute manual acceptance route.
- **Bun only** (`bun`/`bunx`, never npm/npx/yarn/pnpm). Never touch `/Users/aashishpandey/Desktop/coding/Raag`. Do not edit `packages/*` or `clients/nsh_bridge/` for desktop v1.
- Zero raw hex literals; reuse only `config/appearance/tokens.json` → `src/themes.ts` + `src/shared_tokens.ts`. Zero opacity-faded or blurred lyrics; zero `lit_chars`; zero blur in rows/tiles/lists; zero demo/simulation controls; zero disabled "coming soon" teasers.
- Security fail-closed: per-session `PREET_BRIDGE_TOKEN` bearer auth on all mutating + `/auth/*` + `/store/*` routes (only `GET /health` unauthenticated with validated body); `Origin: null` and cross-origin rejected; strict YouTube/googlevideo HTTPS allowlist; cookies/SAPISID/PO tokens/bearer token/signed URLs never reach renderer or logs.
- **One live path only.** If a file is deleted, wire every importer in the same change and delete its legacy tests; never leave parallel fallback controllers or "temporary" duplicate views.

## What to output now (complete build pack — no filler)
1. **Build verdict (≤120 words):** state that all 4 waves are GO, in order, with no scope cuts, and list the freeze order (contracts → Wave 1 → Wave 2 → Wave 3 → Wave 4).
2. **Frozen contract pack (code-level):** exact TypeScript declarations/payloads that every agent must import rather than reinvent:
   - `RouteId = "home" | "search" | "library" | "collection"` + overlay state type (Now Playing/Queue/Settings live outside the nav stack).
   - Queue entry/occurrence type (`entryId`, track), `QueueUndoToken`, `PlaybackController` public methods/events and state snapshot.
   - `ProgressBus` subscribe/publish contract and scrub/seek-settle semantics.
   - `media_service.ts` client API surface and exact bearer-header injection; bridge route table with method/auth requirements and request/response bodies for `/play /pause /resume /seek /volume /stop /status /prefetch /store/* /auth/* /health`.
   - `PREET_BRIDGE_TOKEN` generation/passing/validation flow between `launch_preet_desktop.ts`, bridge, and `nsh run` (including behavior when launched without the token).
   - `src/api/catalog.ts` and `lyrics.ts` interfaces (`{ source, synced, lines: { startMs, endMs, words: string[] }[] }`), store/auth client interfaces, and unified `player_model.ts` route/queue types.
   Provide actual code blocks for these, not prose descriptions.
3. **File-by-file build manifest:** table of every create / modify / delete path with owner lane, target LOC cap, importers to update, and the exact line budget (e.g. `NativeApp.tsx ≤300`, each view ≤350–380). Include the full deletion manifest from your consensus (legacy runtime/state/fixtures/ipc/primitives/Chrome, duplicate views, community themes/editorial palettes, theme hotkeys, demo controls, stale artifacts, stray `.nsh/`, unrelated docs file) and the **order** to delete/migrate so `nsh check` stays green.
4. **Wave 1–4 build dossiers.** For each wave give:
   - Exact parallel worker lanes (A/B/C) with owned files, forbidden files, and must-delete list.
   - Implementation-level instructions for the tricky parts, including real TypeScript skeletons/signatures where precision matters: thin `NativeApp.tsx` shell wiring `PlaybackController + NavStore + ProgressBus + media_service`; bearer-auth middleware and launcher env plumbing; stream URL host allowlist + `redactAuthError` parity; 416/401/non-JSON health handling; 2-theme reduction in `themes.ts`/`shortcuts.ts`; search latest-query cancellation; Now Playing 44/56 + whole-word timed lyrics + centered no-lyrics state; occurrence-safe queue move/remove/undo; optimistic likes with rollback; compact Settings/Account integration; responsive width rules.
   - Exact commands and exit criteria (including `nsh check`/`nsh build` and the specific manual smoke for that wave).
   - A **ready-to-paste worker prompt block** per lane, in the four-block handoff format (owned files; user-visible change; commands + exact results; residual risks), telling workers to run the gates and never touch another lane's files.
5. **Deletion & test-prune checklist:** which tests/files are deleted because their modules are deleted; which 5–6 behavioral test files are kept; the exact 1–2 new regression assertions allowed per wave (Wave 1: bearer 401/403 + non-YouTube URL 400 + redactAuthError; Wave 2: duplicate-track queue undo/reorder, nothing else).
6. **CI/guard changes:** concrete code/patch description for making `check_nsh_desktop.ts` execute `nsh check` (fail loudly if missing) and adding `nsh check` + `nsh build` to CI, including how CI installs/provisions `nsh 0.10.0` or what exact gate replaces it if the NSH binary is unavailable on the runner. Do not leave CI broken or hand-wave.
7. **Full-v1 definition of done + first-24-hour action list:** ordered P0/P1/P2 tasks with exact file paths and acceptance evidence; the 5-minute manual acceptance route as a checkbox log; explicit non-goals; kill criteria (e.g. if Kawarp fails live 60 fps/contrast, lock static gradient; if NSH glass artifacts, opaque fallback).
8. **Orchestration prompt:** one short master prompt the Helium orchestrator can paste to launch the three parallel Wave 1 lanes immediately after your output, with review/integration checkpoints between waves.

Rules for this response:
- Do not output a new debate table, another "verdict", or a request for approval. The verdict is GO.
- Resolve any ambiguity yourself with a binding default; never respond "it depends".
- Prioritize code-level contracts, concrete file paths, worker prompts, and measurable acceptance checks over repeating design philosophy.
- If length is constrained, never drop the contract pack, file manifest, deletion order, wave exit gates, or worker prompts; compress prose instead.
- End with the exact first command/action the orchestrator should take the moment your response arrives.
