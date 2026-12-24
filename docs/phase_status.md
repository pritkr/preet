# Preet Phase Status (P0–P5)

Snapshot: 2026-12-24 (working tree). This document records **four independent statuses** per item; a model test never satisfies #3 or #4.

> **Status convention**
> - **Implemented** — code/config exists at the path listed. Presence is not proof it runs.
> - **Unit/contract verified** — a check/fixture test was actually run and passed in this snapshot.
> - **Runtime verified** — the code ran in its real runtime (desktop/Android daemon, GPU renderer, audio device, TLS stack, engine).
> - **Visually & interaction verified** — observed on real hardware/renderer as a human-visible/interactive flow.
> - **Remaining Gaps** lists exact missing files/behaviour; `—` means nothing beyond general runtime gaps.
> - **In progress** — edits landing separately (current C11 runtime wave); not part of the last verified gate.

## Verified Baseline

- **Toolchain:** official Blood **v0.0.22** (`blood --version` → `0.0.22 (#609f4152)`; SHA-256 matched). `workspace.blood` pins `toolchain: "0.0.22"` and has **35 members**.
- **Current root gate (this snapshot):**
  - `blood check` → **`ok: check`**
  - `blood lint` → **0 errors / 0 warnings** (**11 pre-existing advice hints**)
  - `blood test --all-reaching` → **355/355 passed**
- **Focused checks (this snapshot):**

| Command | Result |
|---|---|
| `cd clients/nsh_bridge && cargo test` | **32/32 passed, 0 warnings** — canonical Studio/Paper/Nocturne/Sleeve + 6 community themes; glass/Kawarp/Devanagari lyrics |
| `bun test tools/tls_harness/` | **13/13 passed** — fixture matrix **12/12**, `control_accept=true`, `false_accept=0` (Bun/OpenSSL policy harness; not the Blood `PlatformTls` adapter) |
| `bun test tools/check_no_excluded.test.ts` | **3/3 passed** — **`N40 ok: no excluded integration tokens found`** |
| `packages/services/updater` pure-core tests | **13/13 passed** — updater pure core only; launcher/atomic swap/Ed25519 verification still pending |

- **Previous snapshot C shim results (not re-run in this snapshot):** `uds_shim_test` (`ALL PASSED`), `sqlite_shim_test` (`PASS`), `preet_host_registry_test` (`PASS`), `boost_limiter` vectors (`ALL AUDIO_RT LIMITER VECTORS PASSED`), `test_quickjs_shim` (`PASS`, stub backend only), and `preet_jni.c` `-fsyntax-only` (`SYNTAX_OK`).
- **Current C11 runtime wave is in progress separately:** live UDS + single-owner SQLite wiring in `apps/preet` / `apps/preetd`, TLS fail-closed fix, Kotlin lifecycle hardening. Those edits are not part of the 355/355 gate above and are not runtime-verified yet.

## Excluded Integrations (Permanent, N40)

- **ListenBrainz, Last.fm, and Discord RPC are permanently excluded** across all phases.
- Guard: `tools/check_no_excluded.ts` (tokens `listenbrainz`, `last.fm`, `lastfm`, `discord_rpc`, `discord-rpc`) — `3/3 passed`, `N40 ok: no excluded integration tokens found`.

## Product / Runtime Notes

- App and identifiers in code/config are **`preet` / `preetd` / `preet-core` / `dev.preet.music`**; `proto/preet_ipc.proto` is the actual proto. `docs/architecture_and_build_plan.md` prose still says `raag-slim` / `raagd` / `raag_ipc.proto` / `0.0.21`; AGENTS.md and `workspace.blood` agree on `0.0.22`.
- **Runtime surface:** runnable apps exercise in-memory/loopback paths; live UDS+SQLite serving is being wired in the C11 runtime wave and is not end-to-end verified.

## P0 — Foundation & Risk Spikes

| Item | Implemented | Unit/contract | Runtime | Visual & interaction | Remaining Gaps |
|---|---|---|---|---|---|
| **P0-01 Contract** | `workspace.blood` (35 members, 0.0.22); `packages/contract/src/{capabilities,commands,errors,events,media,playback,queue,visual}.blood`; `proto/preet_ipc.proto` | Root gate: check ok, lint 0 err/0 warn (11 advice), **355/355** | Not verified (no generated codec) | n/a | Plan prose still says 0.0.21; no proto-codec round-trip; no generated wire codec |
| **P0-02 Service traits + mocks** | `packages/services/src/{audio,cookies,extraction,storage}.blood`; `services_tests.blood` | Root gate 355/355 | Not verified (locks only) | n/a | Mock/in-memory layers only; no production implementations |
| **P0-03 TLS negative-cert gate** | `packages/services/http/src/{http,cookies,redact,tls_gate_tests}.blood`; `tools/tls_harness/`; `TLS_NEGATIVE_CERT_MATRIX.md` | `tools/tls_harness` **13/13**, matrix **12/12**, `control_accept=true`, `false_accept=0`; `packages/services/http` **17/17** | **Not yet runtime-verified** — live `PlatformTls` adapter not linked | n/a | Live `PlatformTls` adapter, fail-closed fix landing in C11 wave; harness runs in Bun/OpenSSL, not Blood |
| **P0-04 Solver / QuickJS-NG** | `packages/solver_ffi/src/solver.blood`, `quickjs_shim.c/.h`, `test_quickjs_shim.c`, `config/solver_manifest.json` | `test_quickjs_shim` passes (stub backend → `UNAVAILABLE`) | **Not yet runtime-verified** — no QuickJS-NG engine linked | n/a | Link real QuickJS-NG engine; run fixture `n`+`sig` solve (<10s, ≤64 MB) |
| **P0-05 Android runtime/AAR** | `platform/android/preet-core/` (Gradle, manifest, `preet_jni.c`, Kotlin bridge/processor); `packages/runtime/{preet_core_abi.h,preet_host_registry.c/.h,android_exports.blood,handle_table.blood,runtime_tests.blood}` | `preet_jni.c` `SYNTAX_OK`; `preet_host_registry_test` PASS; root gate 355/355 | **Not yet runtime-verified** — no Gradle build, no `.aar`, no device run | Not verified | Kotlin lifecycle hardening in progress; produce `preet-core.aar` (`arm64-v8a`, `minSdk 28`) and run on device |
| **P0-06 RT audio limiter** | `packages/audio_rt/{boost_limiter.c/.h,miniaudio_out.c,test_boost_limiter.c}`, `src/audio_ffi.blood` | `boost_limiter` vectors PASS; root gate 355/355 | **Not yet runtime-verified** — no real `miniaudio` device | Not verified | Link `miniaudio_out.c` to real device; desktop audio host wiring; 60s @ 200% soak |
| **P0-07 UI capability matrix** | `clients/blood_ui/platform/src/capabilities.blood`; `CAPABILITY_MATRIX.md` | Root gate 355/355 (pure probe/selection) | Not verified | Not verified | No live `ui.WindowHost.capabilities()`; Linux/Windows verify-on-target |
| **P0-08 NSH bridge foundation** | `clients/nsh_bridge/{Cargo.toml,nsh.json,theme.json,README.md,src/*}` | `cargo test` **32/32 passed, 0 warnings** | **Not yet runtime-verified** — transport is a seam; no socket connect/`.aar` loader | Not verified | No live `preetd` socket connect; no NSH host build/render |
| **P0-09 Daemon** | `packages/daemon/src/{codec,server,session,daemon_tests}.blood`, `uds_shim.c/.h`; `packages/daemon_host/src/{host,host_tests}.blood`; `packages/daemon_uds_ffi/src/{uds_ffi,uds_ffi_tests}.blood` | `uds_shim_test` PASS (previous snapshot); root gate 355/355 | **Not yet runtime-verified** — live UDS serve loop in progress in C11 wave | n/a | Prove two simultaneous clients over real UDS; finish `apps/preetd` live listener |
| **P0-10 Palette/appearance** | `config/appearance/*.json`; `packages/core/palette/src/palette.blood`; `packages/core/theme/src/theme.blood`; `theme_store` | Root gate 355/355 (contrast/InkRamp) | Not verified (not loaded by an app) | Not verified | No app loads appearance config from disk; no rendered themes |
| **P0 integration demo** | — | — | **Not met** | **Not met** | No local audio playback on Blood desktop, NSH desktop or Android; live UDS wiring in progress |

## P1 — Parallel Core, Provider & Galleries

| Item | Implemented | Unit/contract | Runtime | Visual & interaction | Remaining Gaps |
|---|---|---|---|---|---|
| **InnerTube provider** | `packages/innertube/src/{crawler,envelope,matrix,browse,player,innertube_tests}.blood` | Root gate 355/355 (H4 Brand Accounts/safe logging) | **Not yet runtime-verified** — no live HTTP path | n/a | No `auth.blood`; no `-i <json>` replay; no live 3-video canary; no real signed-in session |
| **Transport** | `packages/transport/src/{direct_range,sabr_ump,stream_source,transport_tests}.blood` | Root gate 355/355 | **Not yet runtime-verified** | n/a | Range planning/parsing only; SABR UMP skeleton; no real range/403/SABR exchange |
| **PoToken** | `packages/potoken/src/{cache,potoken_tests}.blood` | Root gate 355/355 | Not verified | n/a | `TokenMinter.Unavailable` only |
| **Core: queue/player/db/lyrics** | `packages/core/{queue,player,db_schema,lyrics,storage_live,storage_sqlite_ffi}`; `sqlite_shim.c/.h` | `sqlite_shim_test` PASS (previous snapshot); root gate 355/355 | **Not yet runtime-verified** — live WAL/FTS5 + `PREET_DB_PATH` in progress (C11 wave) | n/a | Interrupted-write/crash recovery via Blood path; real DB file in `preetd` |
| **Visual/UI models + galleries** | `clients/blood_ui/ui/src/{components,glass,gallery,ui_tests}.blood`; `clients/nsh_bridge/src/{ui_shell,themes_gallery}.rs`; `theme_store` | Root gate 355/355; `cargo test` 32/32 | Not verified | **Not verified** | No Blood UI views/screens using `pkg/ui`; gallery is data/report only; no Kawarp rasterizer |
| **Updater pure core** | `packages/services/updater/src/{updater,updater_tests}.blood` | **13/13 passed** (pure core) | **Not yet runtime-verified** — launcher/atomic swap/Ed25519 pending | Not verified | Runtime updater host, staging, swap, signature verification |

## P2 — Dual Integration Milestones

| Milestone | Implemented | Unit/contract | Runtime | Visual & interaction | Remaining Gaps |
|---|---|---|---|---|---|
| **A — Local flagship** | Core logic only: `palette`, `theme`, `lyrics`, `player`, `queue`, `audio_rt`; skeleton live UDS/SQLite wiring | Root gate 355/355 + C shim tests | **Not met** — no playback engine | **Not met** | No audio engine, artwork/Studio dynamic bg, floating dock, Android mini-player, Now Playing screen, GR indicator UI, or 4-theme host run |
| **B — Provider viability** | `innertube`, `transport`, `potoken`, TLS gate policy + `tools/tls_harness` | `tools/tls_harness` 13/13 (matrix 12/12, control_accept=true, false_accept=0); http 17/17; root 355/355 | **Not met** — live `PlatformTls` adapter, QuickJS-NG link, OS vault all pending | n/a | No real sign-in/live catalog/authorized playback/>1 MiB transfer/seek/cancel/live expired-session states; negative-cert harness is Bun-side only |

## P3 — Feature Completion

| Area | Implemented | Unit/contract | Runtime | Visual & interaction | Remaining Gaps |
|---|---|---|---|---|---|
| **Features modules** | `packages/core/features/src/{offline,opml,ryd,sponsorblock,features_tests}.blood` | Root gate 355/355 | Not verified | n/a | Pure logic only; no downloader/network/file writer; no real OPML import |
| **Local folders** | `packages/core/local_folders/src/{scanner,local_folders_tests}.blood` | Root gate 355/355 | Not verified | n/a | `FolderReader.Empty` only; no filesystem/SAF reader |
| **Settings / playlists / sync** | `packages/core/{settings,playlist_ops,sync_state,audio_policy}` | Root gate 355/355 | Not verified | n/a | In-memory settings; no durable persistence |
| **Integrations** | **Permanently excluded** — ListenBrainz, Last.fm, Discord RPC (N40) | `tools/check_no_excluded.ts` **3/3**, N40 ok | — | — | Out of scope permanently |
| **TUI** | `clients/tui/src/{tui,tui_tests}.blood` | Root gate 355/355 | Not verified | Not verified | State/key/action model + `TuiSink.Noop`; no terminal render loop |
| **CLI** | `clients/cli/src/{cli,cli_tests}.blood`; `apps/preet/src/{main,cli_app_tests}.blood` | Root gate 355/355 | **Not yet runtime-verified** — live UDS wiring in progress (C11 wave) | Not verified | No verified live daemon connection; `--show-source`/`-i <json>`/`probe` pending |
| **Screens** | — | — | — | — | No Home/Explore, Search, Library/Local Folders, Offline, Lyrics, Account/Settings screens |
| **Daemon recovery/perf** | `packages/daemon`; `packages/daemon_host`; `apps/preetd/src/live.blood` (in progress) | Root gate 355/355 | **Not yet runtime-verified** | n/a | Live UDS+SQLite wiring in progress; no crash/recovery loop, perf measurement, multi-client session test |
| **Android Media3 hardening** | `platform/android/preet-core/.../PreetDspAudioProcessor.kt` | Not built | Not verified | Not verified | Kotlin lifecycle hardening in progress; no Gradle build/device test/audio-route verification |

## P4 — Extended Features & Remaining Clients

| Item | Implemented | Unit/contract | Runtime | Visual & interaction | Remaining Gaps |
|---|---|---|---|---|---|
| **Video watch** | `packages/daemon/src/session.blood` `VideoPresentationLease`; proto video/event messages | Root gate 355/355 | Not verified | Not verified | No video renderer (Media3 Android or opt-in libmpv desktop), no captions/chapters |
| **OPML/NewPipe preview** | `packages/core/features/src/opml.blood` (strict OPML) | Root gate 355/355 | Not verified | n/a | No NewPipe import parser; preview flow unwired |
| **ListenBrainz/Last.fm/Discord RPC** | **Permanently excluded** (N40) | `tools/check_no_excluded.ts` 3/3 ok | — | — | Out of scope permanently |
| **Signed updater (Rex-style smooth)** | `packages/services/updater/src/{updater,updater_tests}.blood` (channel/policy, staging, anti-downgrade, rollback state model) | Pure core **13/13 passed** | **Not yet runtime-verified** — runtime launcher, atomic swap, Ed25519 verification still pending | Not verified | Wire launcher/swap/Ed25519/SHA-256, 5s offline probe, rollback; no `Restart to update` UI observed |
| **Thin CLI extras** | `clients/cli/src/cli.blood` | Root gate 355/355 | Not verified | Not verified | No `--show-source`, `-i <json>`, `probe`; no verified live daemon connection |
| **Per-OS Blood UI graduation** | `clients/blood_ui/{platform,ui}` capability/model layers | Root gate 355/355 | Not verified | **Not verified** | No real Blood UI window/host run on any OS; live GPU rendering unverified |

## P5 — Release Hardening & Canary

| Item | Implemented | Unit/contract | Runtime | Visual & interaction | Remaining Gaps |
|---|---|---|---|---|---|
| **TLS negative-cert re-run / auth isolation audit** | Policy code + `TLS_NEGATIVE_CERT_MATRIX.md`; `validate_auth_isolation`; `tools/tls_harness` | `tools/tls_harness` **13/13** (matrix 12/12, control_accept=true, false_accept=0); http 17/17 | **Not yet runtime-verified** — live `PlatformTls` adapter pending | n/a | Live TLS handshake matrix through Blood; external audit; canary CI |
| **DB interrupted-write recovery** | `sqlite_shim.c` + `sqlite_shim_test.c` | `sqlite_shim_test` PASS (previous snapshot) | Not verified | n/a | No interrupted-write/crash recovery test through Blood storage path |
| **Android 2-week soak / `:core` threshold** | `platform/android/README.md` thresholds | — | Not verified | Not verified | No device soak, no metrics collected |
| **Golden visual scenes / cold-start / thermal / a11y** | — | — | — | Not verified | No golden-scene fixtures or harness |
| **Nightly 3-video canary CI** | — | — | — | — | No CI config, no canary runner |
| **Signed packaging** | — | — | — | — | No packaging/signing config or release artifacts |

## In Progress (current C11 runtime wave — not in the verified gate)

- **Live UDS + single-owner SQLite wiring:** `apps/preetd/src/live.blood` (`PREET_DB_PATH`, `PREET_SOCKET_PATH`) and `apps/preet` `DaemonClient.LiveUds`.
- **TLS gate fail-closed fix:** policy hardening edits landing.
- **Kotlin lifecycle hardening:** `PreetCoreBridge.kt` / `PreetDspAudioProcessor.kt` edits landing; not built.

## Not Yet Runtime-Verified (never overclaim)

- **Runtime GPU rendering** (Blood UI on desktop / NSH visual rendering on any OS)
- **Live `miniaudio` audio output** (no real device link)
- **Android `.aar` assembly** (no Gradle/NDK build, no `libpreet_core.so`, no device run)
- **Live `PlatformTls` adapter** (harness runs in Bun/OpenSSL; Blood adapter not linked)
- **QuickJS-NG engine link** (stub backend only; no real `n`+`sig` solve)
- **Encrypted OS vault** (macOS Keychain / Android Keystore / Linux libsecret)
- **Signed auto-update runtime** (launcher, atomic swap, Ed25519 verification)
- Live InnerTube/network calls, real range/SABR transfers, Android soak, golden visual scenes, canary CI, signed packaging

## Immediate Follow-Ups

1. Land the C11 runtime wave (live UDS+SQLite, fail-closed TLS gate, Kotlin lifecycle) and re-run the root gate (`blood check`, `blood lint`, `blood test --all-reaching`).
2. Wire the live `PlatformTls` adapter and run the negative-cert matrix through Blood, not only the Bun harness.
3. Build `platform/android/preet-core` (Gradle + NDK, `arm64-v8a` API 28+) and run on device before marking P0-05 runtime-verified.
4. Link QuickJS-NG, wire the updater launcher/swap/Ed25519 runtime, and reconcile `docs/architecture_and_build_plan.md` prose (0.0.21 / `raag_ipc.proto`).
