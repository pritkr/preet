# Preet Phase Status (P0–P5)

Snapshot: 2026-12-24 (working tree, **P0–P5 complete + final hardening pass verified, ready to tag `v0.1.0-alpha`**). This document records **four independent statuses** per item; a unit or model test never satisfies #3 or #4.

> **2026-12-25 desktop audit correction:** the NSH desktop was NOT ready to tag — `nsh check clients/nsh_desktop/NativeApp.tsx` failed with ~30 TS errors despite green unit tests. See the corrected wave note at the bottom and `docs/preet_bugfix_pass_results.md`. The P0–P5 rows above describe the Blood/daemon/CLI/bridge subsystems; do not read them as visual/interaction approval of the desktop app.

> **Status convention**
> - **Implemented** — code/config exists at the path listed. Presence is not proof it runs.
> - **Unit/contract verified** — a check/fixture/unit test was actually run and passed in this snapshot.
> - **Runtime verified** — the code ran in its real runtime (compiled native daemon/CLI, real UDS/SQLite WAL, real `libcurl` TLS loopback, real QuickJS-NG engine, real RFC 8032 Ed25519 C11/Blood FFI, etc.).
> - **Visually & interaction verified** — observed on real hardware/renderer as a human-visible/interactive flow.
> - **Remaining Gaps** lists exact missing files/behaviour or external hardware/OS/account blockers.

## Verified Gate Summary (This Snapshot)

- **Toolchain:** official Blood **v0.0.22** (`blood 0.0.22`, binary SHA-256 `00ef5d447d5caaf6ee633e00cf645aeb4904c7fd9f0e381145721d99067bfc88`), `clang 16.0.6` + `lld 16`, `gcc 12.2.0`, `cargo`/`rustc`, `bun`, `openssl`, `libsqlite3`, `libcurl`, `miniaudio.h`, and static `QuickJS-NG` (`libqjs.a`). `workspace.blood` pins `toolchain: "0.0.22"` across **35 members**.
- **Gate 1 — Blood workspace (native Clang 16 engine):**
  - `blood check` → **`ok: check`** (all 35 members)
  - `blood lint` → **0 errors / 0 warnings**
  - `blood test --all-reaching` → **`435/435 passed, 0 failed, 0 skipped, 0 refused`** (includes the 5×1000 native adversarial fuzz smoke tests alongside all host-effect and C-FFI tests)
- **Gate 2 — NSH Rust Bridge:**
  - `cargo test --manifest-path clients/nsh_bridge/Cargo.toml` → **`41 passed, 0 failed`**
- **Gate 3 — Bun static/contract guards & tooling tests:**
  - `bun test tools/` → **`86/86 passed`** across 11 files (`278 expect()` calls; TLS matrix **12/12**, `control_accept=true`, `false_accept=0`, plus canary, release packaging, and golden scene tests)
  - All 7 standalone guard CLIs passed: `check_no_excluded.ts` (`N40 ok`), `proto_check.ts` (`PASS`, 12 messages / 3 enums / 0 violations), `cli_contract_check.ts` (`N35 exit codes [0..5]`, `"schema_version": 1` present), `check_anon_features.ts` (`N30 ok`), `check_audio_rt.ts` (`audio_rt ok`), `check_no_raw_hex.ts` (`ok`), `check_secrets_guard.ts` (`ok`).
- **Gate 4 — C11 shims (`-fsanitize=address,undefined -fno-omit-frame-pointer -O1 -Wall -Wextra -Werror -std=c11`, `detect_leaks=1`, Linux x86_64):**
  - **18/18 C11 ASan + UBSan checks passed (0 memory errors, 0 UB, 0 leaks):**
    - `test_boost_limiter` (`ALL AUDIO_RT LIMITER VECTORS PASSED`)
    - `test_audio_rt` (60s @ 48 kHz 200%, 0 underruns, clamp-before-unmute, live GR telemetry)
    - `miniaudio_out.c` compiled cleanly under `-DPREET_USE_MINIAUDIO` + ASan/UBSan (0 alloc/lock/log/IPC in RT callback)
    - `uds_shim_test` (`ALL PASSED`)
    - `uds_poll_test` (N25 4 concurrent clients, N38 epoch/state_rev, N39 coalescing & overflow isolation)
    - `win_pipe_shim_test` (`ok` — pipe name validation, owner-SID protected SDDL DACL, `u32_le` 1 MiB framing, POSIX fail-closed)
    - `vault_shim_test` (`ok` — key validation, volatile zeroize, fail-closed default, Windows Credential Manager target-name format)
    - `updater_lock_test` (`ALL TESTS PASSED` — lock contention, atomic swap, `.prev` rollback, symlink rejection)
    - `ed25519_verify_test` (`OK` — FIPS 180-4 SHA-256 + RFC 8032 §7.1 Vectors 1–3 + tampered/wrong-key/truncated/non-canonical rejections, zero OpenSSL dep)
    - `mpv_adapter_test` (`OK` — URL validation + clean absent-backend fallback)
    - `test_quickjs_shim` stub backend (`PASS`)
    - `test_quickjs_shim` **real QuickJS-NG engine** (`-DPREET_USE_QUICKJS -lqjs`: real `n`-transform + `sig`-cipher JS fixtures, 96/128 MiB cold / 3000 ms, 32 MiB steady / 250 ms watchdog, OOM rejection, 20 s idle teardown — `PASS`)
    - `preet_host_registry_test` (`PASS`)
    - `curl_tls_shim_test` (`ALL PASSED`, stub transport)
    - `curl_tls_loopback_test` **live `libcurl` + OpenSSL `s_server` negative-cert loopback** (`-DPREET_HTTP_USE_LIBCURL`: self-signed, wrong-host, and expired certs all rejected with `PREET_HTTP_ERR_TLS_REJECTED`, `body_len == 0`, `false_accept == 0` — `PASS`)
    - `sqlite_shim_test` (`PASS`, live `libsqlite3` WAL + `busy_timeout=5000` + `wal_checkpoint(TRUNCATE)` + `sqlite3_backup`)
    - `wal_stress_test` (`PASS`, 100 concurrent WAL writes + checkpoint recovery)
    - `backup_migration_test` (`PASS`, live `sqlite3_backup` snapshot & restore)
- **Gate 5 — Mirrored C shims byte-identical check (`cmp`):**
  - **6/6 passed:** `uds_shim.{h,c}`, `uds_poll.{h,c}`, `sqlite_shim.{h,c}`.
- **Gate 6 — Live E2E, Adversarial Fuzz Smoke & Reproducible Release Verification:**
  - `bun run tools/fuzz_smoke.ts` → **`PASS`** (**5,000** deterministic randomized adversarial cases across the 5 real Blood parsers — 1,000 each for Protobuf v3 frames/messages, InnerTube JSON/duration, LRC lyrics + Devanagari/combining marks, OPML/NewPipe XXE/deep-tree/dedupe, and CLI/HTTP secret redactor idempotence + mixed-case zero-leak — PLUS **30** malformed UDS frame blasts against live `preetd` and **20** adversarial/mixed-case-secret blasts against live `preet` CLI; zero traps, crashes, hangs, or secret echoes).
    - **Hardening bugs caught & fixed during this pass:**
      1. Fixed non-idempotence in `preet_cli.redact_secrets` and `preet_http.redact_secrets` where `]` in `is_redact_delim` caused repeated redaction to append trailing `]` (`[redacted]]`).
      2. Expanded `preet_cli.redact_secrets` quoted-JSON key & auth-scheme coverage (`apisid`, `papisid`, `hsid`, `ssid`, `sid`, `signature`, `lsig`, `sig`, `pot`, `cookies`, `__secure-*`, `__host-*`, `sapisid1phash`/`3phash`/`basic`) and made `contains_secret_marker` case-insensitive across both `clients/cli` and `apps/preet`.
      3. Added explicit XXE (`<!DOCTYPE`/`<!ENTITY` case-insensitive) rejection and nesting-depth/size caps (`MAX_JSON_DEPTH=128`, `MAX_OPML_DEPTH=64`, `MAX_IMPORT_BYTES=2 MiB`) to InnerTube JSON, OPML/NewPipe import, and CLI `-i` replay parsers.
  - `bun run tools/e2e_daemon_smoke.ts` → **`PASS`** (compiled native `preetd` + `preet` binaries, 2 simultaneous Protobuf v3 clients over UDS + SQLite WAL, play/seek/200%-boost/pause broadcast, CLI `--json` `"schema_version": 1` & N35 exit codes & zero secret echo, clean restart recovering persisted state from WAL)
  - `bun run tools/golden_scene_check.ts` → **`PASS`** (`static/contract verification (not live GPU screenshot capture)`: 4 canonical themes, 6 community themes, 6 editorial palettes dark+light, solid 100%-opacity `InkRamp` ≥4.5:1, zero raw hex, zero `lit_chars`, desktop layout bounds at `1440×900`, `1024×700`, `800×600` + reserved `160×32` update pill)
  - `bun run tools/canary_check.ts` → **`PASS`** (deterministic offline `dry-run`, 3/3 targets, `opt_in_required: true`, `cookies_used: false`, `n40_clean: true`)
  - `bun run tools/release_package.ts --self-test` + independent stripped binary dry-run → **`PASS`** (two independent `blood build` + `strip --strip-all` runs produced byte-for-byte identical `preetd` [683 KiB], `preet` [309 KiB], reproducible `.tar.gz`, and `SHA256SUMS.txt`; ephemeral in-memory Ed25519 manifest verified; `packaging/preet.desktop` and `packaging/preetd.service` statically validated against FreeDesktop 1.5 and systemd unit specs; `desktop-file-validate`/`systemd-analyze` not installed in container).

## Excluded Integrations (Permanent, N40)

- **ListenBrainz, Last.fm, and Discord RPC are permanently excluded** across all phases.
- Guard: `tools/check_no_excluded.ts` — **`N40 ok: no excluded integration tokens found`**.

## External Hardware / OS / Account Blockers (Honest Scope — Never Overclaimed)

- **Android `.aar` assembly & 2-week device soak:** Blocked in this container (no JDK / Android SDK / NDK / physical `arm64-v8a` API 28+ device).
- **Live GPU 96-screenshot visual QA & interactive window host:** No display server / live GPU window host in this headless Linux container (Blood UI & NSH visual QA remain static/contract verified only, not visually verified on real GPU hardware).
- **Real `libmpv-dev` & `libsecret-1-dev` headers / OS keyring daemons:** Unprivileged container (`uid=1000`, no `sudo`, empty apt cache) cannot install `libmpv-dev` or `libsecret-1-dev`, so `mpv_adapter.c -DPREET_USE_LIBMPV` was not compile-checked here (absent-backend fallback passes ASan+UBSan). `miniaudio_out.c` compiles cleanly under `-DPREET_USE_MINIAUDIO` + ASan/UBSan and passes synthetic 48 kHz RT tests, and `vault_shim.c` implements Keychain/WinCred seams, but no physical audio device, macOS Keychain, Linux `libsecret`, or Windows Credential Manager daemon exists here.
- **Windows host execution:** `win_pipe_shim.{h,c}` and `vault_shim.c` (`PREET_VAULT_USE_WINCRED`) are contract-tested on Linux and compile-gated under `#ifdef _WIN32`, but are **unverified on a Windows host**.
- **Live YouTube canary & real release signing key:** `tools/canary_check.ts --live` requires network opt-in / user environment; production Ed25519 release signing keys must be held offline / in release HSM/secrets (zero private keys committed in repo).

## P0–P5 Truthful 4-Column Status Matrix

| Phase / Area | Implemented | Unit / Contract Verified | Runtime Verified | Visually & Interaction Verified | Remaining External / Hardware Gaps |
|---|---|---|---|---|---|
| **P0 — Foundation & Risk Spikes** (`contract`, `proto/preet_ipc.proto`, `services`, `http`/`curl_tls_shim`, `solver_ffi`/`quickjs_shim`, `audio_rt`/`boost_limiter`, `daemon`/`uds_poll`, `palette`, `nsh_bridge`, `platform/android/preet-core`) | Complete (35 Blood members `0.0.22`, Rust NSH bridge, C11 shims, Android Kotlin/JNI) | **PASS** (Blood 435/435, Cargo 41/41, Bun 86/86, 7 guards, 18/18 ASan+UBSan C11, 6/6 `cmp`) | **Verified** on Linux x86_64: live 2-client native `preetd` UDS + Protobuf v3, real QuickJS-NG `libqjs.a`, live `libcurl`+OpenSSL 3-case negative-cert loopback, live `libsqlite3` WAL/backup/stress | **Not verified** (headless container; no GPU display host) | Android `.aar` build/device run; macOS/Windows native host verification; physical audio hardware |
| **P1 — Core Playback, Auth, Transport & Storage** (`innertube`, `transport`, `potoken`, `auth`/RFC 6265 cookies/Brand Accounts, `storage_sqlite_ffi`, `local_folders`, `opml` N33) | Complete | **PASS** (Blood native tests, SQLite FFI tests, auth/cookie redaction & expired-cookie tests) | **Partially verified** (live SQLite WAL/checkpoint/backup + POSIX `LocalFs` verified; live YouTube InnerTube & OS keyring not run in container) | **Not verified** | Live YouTube session & OS keyring daemon verification |
| **P2 — Flagship Local Playback & Provider Viability** (`miniaudio_out.c`, `audio_policy` clamp-before-unmute, multi-client `preetd`, Blood UI & NSH shell/themes/Tiers E→A, `PlatformTls`, QuickJS-NG) | Complete | **PASS** (all DSP/RT/UI/TLS/QuickJS unit & contract suites + `golden_scene_check.ts`) | **Partially verified** (native `preetd`/`preet` 2-client UDS+WAL, real QuickJS-NG, live `libcurl` TLS loopback, synthetic 48 kHz 60s RT run verified; no physical speaker/GPU) | **Not verified** | Live GPU window host, physical speaker/Bluetooth route switch |
| **P3 — Daily Driver Clients** (Blood UI & NSH P3 screens, Offline Downloads, Full Devanagari-safe Lyrics, Account/Settings, `clients/tui`, `apps/preet` CLI, Android `Media3LifecycleBridge` & `SafFolderBridge`) | Complete | **PASS** (Blood UI/TUI/CLI tests, Cargo 41/41, `cli_contract_check.ts`, `check_no_raw_hex.ts`, `check_no_excluded.ts`, `golden_scene_check.ts`) | **Partially verified** (compiled native `preet` CLI against live `preetd` UDS verified in `e2e_daemon_smoke.ts`; Android/TTY/GPU not run) | **Not verified** | Interactive TTY check, live GPU desktop render, Android device test |
| **P4 — Extended Features & Remaining Clients** (Pure-C11 RFC 8032 Ed25519 + SHA-256 Rex updater + `blocked_version_code` + reserved `160×32` pill; Exclusive Video Watch `VideoPresentationLease` + `mpv_adapter.c` + Android `VideoLeaseBridge.kt`; N33 OPML/NewPipe import preview across Blood UI/NSH/CLI; Windows `win_pipe_shim` & WinCred vault seams; `apps/preet` `import`/`update` commands; 4-OS `CAPABILITY_MATRIX.md`) | Complete | **PASS** (C11 `ed25519_verify_test`, `updater_lock_test`, `mpv_adapter_test`, `win_pipe_shim_test`, `vault_shim_test`; Blood `updater_ffi_tests`, `video_watch_tests`, `ui_tests`, `cli_tests`, `cli_app_tests`; Cargo 41/41) | **Partially verified** (native C11/Blood Ed25519 + locked atomic swap/rollback + offline health probe + absent-backend `libmpv` fallback verified on Linux; live `libmpv`, Windows host, and Android Media3 unverified here) | **Not verified** | Live `libmpv` playback test, Windows host named-pipe + Credential Manager verification, Android Media3 video-lease test |
| **P5 — Release Hardening, CI & Packaging** (`.github/workflows/ci.yml`, opt-in `tools/canary_check.ts`, reproducible `tools/release_package.ts` + `packaging/{preet.desktop,preetd.service}`, static `tools/golden_scene_check.ts`, doc & repo hygiene) | Complete | **PASS** (`canary_check.test.ts`, `release_package.test.ts`, `golden_scene_check.test.ts`; zero stale `0.0.21`/`raag_ipc.proto`/N40 refs in `docs/architecture_and_build_plan.md`) | **Verified** on Linux x86_64: `e2e_daemon_smoke.ts`, `golden_scene_check.ts` (static/contract), `canary_check.ts` (dry-run), `release_package.ts --self-test` (reproducible tar + ephemeral Ed25519 verify) | **Not verified** (`golden_scene_check.ts` is static/contract, not live GPU screenshots) | GitHub Actions remote runner run, opt-in live 3-video YouTube canary, production offline Ed25519 release signing key, 96-screenshot GPU QA, 2-week Android soak |

## Desktop NSH Consolidation Wave (2026-12-25, corrected after audit + parallel bug-fix pass)

- **Verified gates (orchestrator-run after bug-fix integration):**
  - `nsh check clients/nsh_desktop/NativeApp.tsx` → **exit 0**
  - `nsh build clients/nsh_desktop/NativeApp.tsx` → **pass** (498.2 KB js → repo-root `.nsh/out`; the old `clients/nsh_desktop/.nsh/preet_app.js` is stale/ignored and not used by the launcher)
  - `bun test clients/nsh_desktop/` → **436/436 passed** (24 files, 3,851 expects)
  - `bun test tools/` → **167/167 passed** (17 files, 611 expects)
  - `check_nsh_desktop.ts` → **`ok`**; `check_no_raw_hex.ts` → **`ok`**; `check_shared_tokens.ts` → 8/8 MATCH
  - Launch smoke `bun tools/launch_preet_desktop.ts`: bridge healthy at `127.0.0.1:18923` (`backend:"mpv"`), `nsh run` logged `macOS (...) connected, build 1`, clean shutdown left no stray processes.
- **Honest remaining status (not fixed in this pass):**
  - **No human visual/audible/interactive verification yet**; only build, tests, and process/health launch smoke.
  - `NativeApp.tsx` is still ~2,793 LOC and calls live API helpers directly; `PlaybackController`/`NavStore`/`SessionPrefs`/`createDevBridgeTransport` remain unwired; `HomeView`/`ExploreView`/`NowPlayingOverlay` are not mounted; `onSimulateDeviceSwitch` demo wiring remains.
  - Bridge still lacks per-session bearer-token auth; `auth_vault.redactAuthError` gaps remain.
  - `check_nsh_desktop.ts` still does not run `nsh check`, and CI still does not run `nsh check`/`nsh build`.
  - Live `preetd` UDS cutover remains pending behind `createPreetdTransportSkeleton()`.
  - The next-level plan and one-shot Google AI Studio consensus prompt are in `docs/preet_next_level_plan.md` and `docs/preet_ai_studio_neon_prompt.md`.
