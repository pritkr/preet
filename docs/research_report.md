# `raag-slim` Deep Research & Architecture Report (All 15/15 DeepSeek Scouts Complete)

> **Scope:** Strictly read-only research & architecture planning. Zero files in `/Users/aashishpandey/Desktop/coding/Raag` were created or modified.  
> **Verification:** **15 of 15** deep research topics completed via OpenCode DeepSeek `swarm-scout` (`opencode/deepseek-v4.1-flash-free#low`) against the live `Raag` worktree (`feat/video`), `anomalyco/blood` (`v0.0.19`–`v0.0.21`), `nsh-core`/`nsh-platform-android`/`nsh-cli` (`0.10.0` & `0.11.0`), `grapedjuice/ytm-rs` (Aeri `0.5.0`), `nick42d/youtui` (`0.0.41`), `yt-dlp` (`2026.12.12`), and 2025–2026 client releases.

---

## Executive Verdict — What Changed After All 15 Deep Audits

1. **Blood-core Approach 6 is BLOCKED on `Raag`'s Android matrix & NSH packaging right now:**
   - **No 32-bit ARM / API 26:** `anomalyco/blood` (`v0.0.21`, public pre-alpha released 2026-12-22) targets **`android-arm64` API 28+ only** — no `armeabi-v7a`, no `android-x64` emulator target, and **no `staticlib` on Android** (`cdylib` only).
   - **Double NSH packaging conflict:** NSH **cannot ship loose `.so` files on Android** (requires per-ABI `.aar` covering both `arm64-v8a` and `armeabi-v7a`) and **cannot ship extra `.dylib`/`.so`/`.dll` on desktop** (requires `staticlib`).
   - **Toolchain & crypto reality:** 3 breaking releases in ~26 hours, 1,519 open issues, ownership-checker soundness gaps, **no outside PRs accepted**, pure-Blood **TLS 1.3 only** (unaudited, 21 known x509 `false_accept`, no TLS 1.2, no resumption), IPv4-only HTTP/1.1 high-level client (`H2Socket` is manual only, no auto-decompression), **no JS engine** (only early Lua 5.1), no `blood fmt`, and DWARF line-tables only.
2. **"NSH-Only + 200% Boost + No Kotlin Host" is mathematically impossible on NSH `0.10.0` OR `0.11.0`:**
   - `nsh-core 0.11.0` (2026-12-23) **still hard-clamps `VOLUME` to `0.0..=1.0`** in both Rust core and Android `Audio.java`, with zero PCM/effect/DSP hook.
   - `nsh-core 0.11.0` **`MediaSession` is play/pause/stop ONLY** — no artwork, no seek/next/prev, and **no foreground service** (`startForeground` completely absent). It also has **no WebView cookie export API** (shared persistent store even with `incognito`), **no durable SAF** (copies to cache), **no Keystore**, **no PiP**, and **no Android Auto**.
3. **Every "no-JS-engine" cipher solver faces an existential treadmill:**
   - All of `Raag`'s `solver/` intelligence lives inside the 151 KB `yt.solver.raag.js` (`meriyah` + `astring`) bundle executed by QuickJS — **not** in Rust.
   - YouTube's **4 moving targets** in Dec 2026: EJS `n`/`sig` churn (3 releases in 4 days in Mar 2026), PO tokens shifting to **`video_id`-bound** (Nov 2026 live experiment; ~50% bad ITs; Premium bypass is GVS-only), **SABR/UMP** (`serverAbrStreamingUrl` spreading to `mweb`/`web_embedded`/`tv`; `yt-dlp` PR #13515 still unmerged after 18 months), and rapid client churn (`tv_embedded` killed Feb 2026, `android_vr` 403'd Aug 2026).
   - **12-month survival odds:** bespoke `n`/`sig` solver **~10–20%**; full custom solo stack **<15–20%**; reusing EJS + `bgutil`-style PO + SABR reference **~50–60%** (expect 2–5 outages/yr).
4. **The UI is ~50% of `Raag`, and realistic slim LOC is ~50–58k (not ~22k) for 80% features + all 4 clients:**
   - Measured `Raag` baseline: **109,211 raw prod LOC** (105,404 impl + 3,807 inline tests) + **23,171 external test LOC** (**132,382 total**).
   - Cutting the top 10 bloat verticals + iOS removes **85,512 raw LOC**, leaving **23,699 raw Rust core/platform/probe** — *before* any new UI, solver, or Android host.
   - Keeping ~80% of real features across NSH/Blood UI + TUI + CLI lands at **~50–58k prod LOC expected** (38–42k optimistic, 70–85k pessimistic) and **~42 h/month typical solo maintenance** (19h low, 100–140h bad month).
5. **Recommended Final Architecture — Rust Core + Hybrid Transport (Desktop Daemon + Android In-Process):**
   - **Keep the core in Rust**, salvaging `Raag`'s battle-tested `innertube/`, `solver/`+QuickJS-NG, `auth_flows/`, `lyrics/`, `sponsorblock/`, `BoostLimiter` (~245 LOC logic), and `palette.rs` color science (~260 LOC after dropping hand-rolled JPEG decoder).
   - **Desktop:** per-user **daemon** over Unix domain socket / Windows named pipe (length-delimited protobuf, ~3–5.5k LOC boundary) shared by **Blood UI** (zero FFI needed!), **NSH desktop**, **TUI**, and **CLI** — one queue, one DB, one audio session, crash isolation.
   - **Android:** **in-process Rust core** inside the app (native Rust API for NSH; keep the minimal Kotlin/Media3 host where foreground playback, 200% boost, Keystore, WebView cookie capture, BotGuard, and SAF are mandatory).

---

## Comparison Matrix: Approaches

| Dimension | Approach 0 (Current `Raag`) | Approach 2 (Hybrid `yt-dlp` desktop) | Approach 3 (Slim Rust Core, **Recommended**) | Approach 6 (Blood Core, zero `yt-dlp`) |
|---|---|---|---|---|
| **Core lang** | Rust (`39k` core + `3.5k` contract) | Rust | Rust (salvaged ~20–24k core) | Blood (`v0.0.21` pre-alpha) |
| **Prod LOC (80% scope, all clients)** | **109,211** (+23.2k tests) | 40–45k *desktop-only* (+10–20k Android) | **~50–58k** (38–42k opt / 70–85k pess) | ~50–58k+ (unproven Blood UI size) |
| **Android `armeabi-v7a` + API 26** | ✅ Yes | ❌ Still needs Rust/EJS/WebView | ✅ Yes | ❌ **Hard blocker** (arm64 API 28+ only) |
| **Embedded JS / EJS solver** | ✅ `quickjs-jit =0.15.0` | Desktop: bundled `yt-dlp`+`qjs`/`Deno` | ✅ `quickjs-jit` + hot-updated EJS | ❌ No JS engine (C FFI QuickJS or 2.1–3.4k JS interp) |
| **TLS / crypto / cookies** | `rustls` (audited) | `rustls` + plaintext temp cookie file | `rustls` + real RFC 6265 jar (fix!) | ⚠️ TLS 1.3 only, unaudited, 21 x509 `false_accept` |
| **200% boost w/ limiter** | ✅ 160% (`BoostLimiter` + Media3/cpal) | Same as host | ✅ Raise `MAX_VOLUME` to `2.0`, ceiling −1 dBFS | Same (impossible on `nsh/audio` alone) |
| **Desktop multi-client transport** | Single-process NSH | Same | **UDS / named-pipe daemon** (Blood/NSH/TUI/CLI) | Double packaging conflict with NSH |
| **Net maintenance saved vs Raag** | baseline | **−15 to +20 h/yr** if Android kept (+30–90 h/yr desktop-only) | **~42 h/mo** typical (~20–25 h/mo leaner if video/rooms/cast cut) | Higher (Blood churn + no outside PRs) |
| **SABR protection** | Fallback clients only | ❌ PR #13515 still unmerged | Planned UMP/SABR primary + fallbacks | Same + unproven TLS/H2 |

---

## Topic #1 — `Raag` Actual Codebase & LOC Audit

Measured on `feat/video` worktree (96 porcelain entries; tracked diff `+5,428 / -1,708`; includes untracked `rooms/{net,time}.rs`, `tls_support.rs`, `route_motion.rs`, `vendor/`):

| Bucket | Files | Raw LOC | Inline Tests | Impl LOC |
|---|---:|---:|---:|---:|
| `crates/contract` | 18 | 3,549 | 381 | 3,168 |
| `crates/core` | 124 | 39,018 | 1,796 | 37,222 |
| `crates/room-relay` | 3 | 1,467 | 0 | 1,467 |
| `src/` (Rust 51,454 + TS/TSX 3,515) | 85 | 54,969 | 1,510 | 53,459 |
| `platform/` (Rust 7,146 + Kt 2,257 + iOS 645 + macOS 160) | 27 | 10,208 | 120 | 10,088 |
| **Production Total** | **257** | **109,211** | **3,807** | **105,404** |
| `tests/` external | 47 | 23,171 | — | 23,171 |
| **Grand Total** | **304** | **132,382** | — | — |

**Top 10 non-overlapping bloat bundles (exact gross raw deletions):**
1. Remaining NSH Rust UI/state stack: **36,711** *(only if UI replaced — NOT saved if NSH remains)*
2. Video vertical (`contract/video.rs`, `core/video`, `media_stage.rs`, `mpv_video.rs`, 7 screens, cards, store, handler): **14,905**
3. Rooms + relay + casting vertical (`rooms/`, `room-relay/`, `casting/`, `macos/`, UI glue): **8,001**
4. Web preview harness (`App.tsx`, `previewState.*`, `nsh_preview.rs`, CSS/server/config): **5,399** (+1,368 extras = **6,767**)
5. Native Android host (`android.rs` 2,357 + 9 Kotlin files 2,257): **4,614** (+176 Gradle/XML = **4,790**)
6. Offline vault/local media/backup/playlist IO: **4,188**
7. Third-party providers + hybrid facade (`hybrid`, `mappers`, `ytmapi_adapter`, `rustypipe_adapter`, `atr_reporter`): **3,287**
8. PO-token / attestation core + `desktop_potoken.rs`: **3,273**
9. Updater vertical + `sign_config.rs`: **2,414**
10. QuickJS/EJS cipher solver (`solver/` + assets + vendor shim): **1,650** (+212 = **1,862**)
*(#11 iOS native host: **1,070** source + 71 extras)*

**Residual Rust after cutting top 10 + iOS:** **23,699 raw** (core+contract 20,574, platform 2,753, `client_probe` 372). If NSH UI stays, residual is **60,410 raw**.

**Misleading `Cargo.toml` discoveries:**
- Root `Cargo.toml` has **unconditional** `rustypipe.workspace = true` on non-Android (`--no-default-features` still resolves 367 vs 390 packages).
- `lan-casting = []` has **zero `cfg(feature = "lan-casting")` gates** in source — casting always compiles.
- `InnerTubeClient` implements `MusicProvider` + `PlaybackResolver`, but **`CatalogExtProvider` is only implemented by `HybridMusicProvider`/`YtmapiBrowseAdapter`**, not `InnerTubeClient` — removing `providers/` needs seam work.

**Top 10 small gems to preserve:** `contract/src/state.rs` (178), `playback/fsm.rs` (424, zero-async pure FSM), `playback/prefetch.rs` (154), `proxy/{coalesce,buffer}.rs` (412), `audio_dsp/boost.rs` (403, ~245 logic), `audio_dsp/{ring_buffer,time_stretch,splice}.rs` (512), `palette.rs` (color science slice = 466), `innertube/{formats,clients}.rs` (267), `innertube/auth.rs` (469), `artwork_gen.rs` (340). Also `lyrics/mod.rs` (230) and `sponsorblock/mod.rs` (94).

---

## Topic #2 — `Raag` InnerTube, EJS Solver, PO-Token & Client Matrix

Total across the 4 subsystems: **12,964 LOC** (`innertube` 5,506, `providers` 3,287, `potoken` 2,521, `solver` 1,650) + **3,172 LOC** of dedicated tests + **151,537-byte** `assets/ejs/yt.solver.raag.js`.

- **The critical solver truth:** `solver/` does **not** solve ciphers in Rust. It executes `yt.solver.raag.js` (`meriyah` parser + `astring 1.9.0` emitter) inside `quickjs-jit =0.15.0` (64 MB steady / 160 MB preprocess heap, 10s interrupt watchdog, 20s idle teardown).
- **Rewriting in Blood without a JS engine** requires building a JS lexer + parser + AST interpreter for minified `base.js` (~**2,100–3,400 LOC** just for the interpreter, plus step-budget watchdog), pushing minimum viable InnerTube + solver from **~3,000–3,400 LOC** to **~5,300–6,800 LOC** — and you must track YouTube's obfuscation drift yourself.
- **Over-engineered parts safely cuttable/shrinkable:** `HybridMusicProvider` + adapters (~3,000), `QuickJsVmAttestationBridge` (119), `DenoSidecarRuntime` (~180), `rustypipe-botguard` (209), disabled `TV_SAMSUNG`/`IOS` code paths, 5-tier PO-token diagnostics, heavy `ClientCircuitBreaker` telemetry (~330).
- **Mandatory pieces:** InnerTube envelope + `visitorData`, `SAPISIDHASH` + `AuthMode` hard guard, `signatureCipher` + `n`-param solving, GVS PO token on free/anonymous `WEB_REMIX` (bypassed by Premium), `VISIONOS`/`ANDROID_VR` plain-URL fallback, platform itag preferences, 401/429/`Set-Cookie` handling, secret redaction.

---

## Topic #3 — Auth, Cookies, Security & Verified Gaps in `Raag`

Real gaps uncovered in `Raag`'s current auth code (must fix in any rewrite):
1. **TV OAuth is dead in production:** `TV_SAMSUNG` is `enabled: false`, `has_tv_oauth` is hardcoded `false` (`client.rs:923`), no `Authorization: Bearer` header is attached anywhere — UI shows success banner but tokens never authenticate requests.
2. **Flat `BTreeMap` cookie rotation (`auth.rs:135-185`):** Ignores `Domain`, `Path`, `Secure`, `HttpOnly`, `SameSite`, `Expires`, and **ignores `Max-Age=0` deletions**. Sends the **same flat cookie header** to both `music.youtube.com` (`WEB_REMIX`) and `www.youtube.com` (`VISIONOS`).
3. **Brand Accounts dead:** `auth_user`/`page_id` exist on `AuthSession`, but every production path hardcodes `0` / `None`.
4. **Validation & UI leaks:** `handlers/auth.rs` skips `validate_cookie_jar`; `auth_sign_in_sheet.rs:386-395` doesn't clear `cookie_draft` after submit; `MainActivity.kt:279-286` fallback WebView never clears `CookieManager`/`WebStorage` on dismiss; `redact_secrets` misses `SID=`-only lines, JSON `"Authorization":`, `Bearer` without `ya29.`, and non-`googlevideo` signed URLs.
5. **Fallback vault (`RAAGV1`):** Custom SHA-256-CTR + HMAC envelope storing `.keystore_vault.key` **right beside the ciphertext** (file permissions only — not audited AEAD).
6. **Capture gate mismatches:** Kotlin checks `SAPISID`/`__Secure-3PAPISID` + `SID=`; Rust validator accepts `__Secure-1PAPISID`/`__Secure-1PSID`/`__Secure-3PSID`; JNI & foreground service check only `SAPISID`/`__Secure-3PAPISID`.
7. **Multi-scheme `SAPISIDHASH`:** Space-joining `SAPISIDHASH`, `SAPISID1PHASH`, and `SAPISID3PHASH` into one header is non-standard.

---

## Topic #4 — Safe `0–200%` Volume Boost & Limiter Reality

- **`Raag` current contract:** `MAX_VOLUME = 1.6` (+4.08 dB) in `crates/contract/src/state.rs:98`. `split_volume(v)` sends `min(v, 1.0)` to the player and `max(v, 1.0)` to `BoostLimiter`.
- **`BoostLimiter` (`audio_dsp/boost.rs`, 403 LOC total / ~245 LOC logic):** −0.5 dBFS ceiling (`0.944_06`), 5 ms lookahead, 1.25 ms attack τ, 150 ms release τ, 30 ms pre-gain smoothing, stereo-linked, **3-point parabolic intersample estimate** (not 4× oversampled BS.1770 true peak). Note: Android `AndroidDspHandle::process_pcm_bytes` locks **two `Mutex`es** and can call `scratch.reserve` inside Media3 `queueInput` (not strictly RT-safe).
- **Custom boost-capable stack size:** **~3,700 LOC** (`audio_dsp` 1,644 + `pcm_engine` 826 + `pcm_backend` 1,083 + `ResonanceDspAudioProcessor.kt` 150 + Android DSP handle ~135).
- **Hard reality on NSH-only (`0.10.0` AND `0.11.0`):** `nsh_core::audio::VOLUME = 0.0..=1.0`, `check_volume(1.5).is_err()`, Android `Audio.java` clamps `Math.min(1f, volume)`. **Zero PCM tap, effect hook, or `LoudnessEnhancer`.** The attenuate-the-reference trick (200% → unity, 100% → −6 dB) has no boost, no limiter, and clips hot masters.
- **200% (+6.02 dB) audio risks:** On a 0 dBFS master, the limiter applies **−6.53 dB continuous gain reduction** (audible pumping/breathing on dynamic music). Raise ceiling to **−1.0 dBFS** (or add 4× oversampling), add safe-listening notice >150%, and either **cap NSH-only honestly at 100%** or keep a PCM/DSP path (`cpal` on desktop / Media3 `AudioProcessor` on Android) where `BoostLimiter` runs.

---

## Topic #5 — Ambient Palette, Dynamic Background & Synced Lyrics

- **Why `palette.rs` is 1,430 LOC:** **57% (813 LOC) is image/container decoders** (509 LOC hand-rolled JPEG Huffman/SOF2 parser, 134 BMP+PNG, 50 base64, 36 SVG hex scan, 18 hex). The actual **color science is only 466 LOC (33%)** (+151 LOC tests). Replacing JPEG decoding with `zune-jpeg` and returning `cover_colors()` from `artwork_gen` shrinks it to **~240–290 LOC (−82%)** with identical output.
- **OKLab is duplicated 5×** (`palette.rs` Rust, `tokens.rs` HSLA round-trips, `ambient.rs` Rust ×2, `ambient.rs` WGSL). Collapse to **2** (core Rust + WGSL).
- **Two lyric renderers exist** (`now_playing.rs` 493 L + `lyrics.rs` 364 L = **857 L**). `lyrics.rs` leaks per-tick work (calls `active_line_index` + `romanize_line` + `translate_line` per visible row every 250 ms), whereas `now_playing.rs` properly memoizes `PreparedLyricsDoc`. Merge into one **~250 LOC** shared renderer driven by a core `LyricCursor` (binary search + `line_progress` + `lit_chars` + `word`).
- **Measured WCAG contrast bug in opacity-dimmed lyrics:**
  - `dist 1` (`0.62–0.64`): **3.60–3.76:1 dark** / **2.74–2.85:1 light** (fails AA normal!)
  - `dist 2` (`0.44–0.46`): **2.34–2.46:1 dark** / **1.97–2.04:1 light** (fails both!)
  - `dist ≥3` (`0.30–0.32`): **1.68–1.76:1 dark** / **1.56–1.61:1 light** (decorative only!)
  - **Fix:** Pre-mix solid OKLab `ink` slot colors in core (slot 3 of `SchemeRamp = [Rgb; 4]` per dark/light scheme) so NSH, Blood UI, and TUI all get deterministic contrast.
- **Non-row blur removal:** 4 `backdrop_blur` calls sit over the live shader (`lyrics.rs:451`, `now_playing.rs:129,1079,1431,1856`); replace with `tinted_glass_surface` + `glass_hairline`.

---

## Topic #6 — Blood Language Feasibility (`anomalyco/blood` `v0.0.19`–`v0.0.21`)

All facts verified directly from `anomalyco/blood` (`dev`, pushed 2026-12-24, MIT, 7,733★, 1,519 open issues):
- **Age & churn:** Public pre-alpha released **2026-12-22**; **3 releases in ~26 hours** (`0.0.19`, `0.0.20`, `0.0.21`), each with breaking changes, explicit *"no backward compatibility before 1.0"*, ownership-checker soundness gaps, **"We're not taking outside pull requests"**.
- **Hard Android blockers:** Only **`android-arm64` (`aarch64-unknown-linux-android28`)** — **no `armeabi-v7a`**, **no `android-x64`**, **no `staticlib` on Android** (`cdylib` only), **API 28+ floor** (vs `Raag`'s API 26). Emulator ARM-translation bug `#3381` still open.
- **TLS/HTTP/Crypto:** Pure-Blood **TLS 1.3 only** (no TLS 1.2 `#177`, no session resumption `#2227`, no mTLS, no GREASE/uTLS), unaudited, **21 known x509 `false_accept` cert-path cases**; SHA-1/HMAC-SHA-1 exist; Android Conscrypt APEX root store supported. `ClientFetch`/`Client.Reactor` are HTTP/1.1 **IPv4-only**; `H2Socket` is manual low-level only (no auto HTTP/1.1→h2 fallback, no auto decompression); `CookieJar` is in-memory RFC 6265 only (no persistence API).
- **JSON / SQLite / JS / Effects / C ABI:**
  - Strict RFC 8259 JSON (`Doc`/`Cursor`/`Pull`/`@derive(std.Json)`).
  - Pure-Blood `bsqlite` (WAL, FTS5, JSON1 subset; missing `WITH RECURSIVE`, RIGHT/FULL/NATURAL joins, `ATTACH`, `REGEXP`).
  - **No JS engine** (only early pure-Blood Lua 5.1) — QuickJS-ng must be vendored via C FFI (`allow_ffi: true`).
  - Typed capability effects (`needs`/`fails`/`service`/`layer`/`provide`) are awesome for testing/DI, though **not** Koka-style resumable algebraic effects.
  - `@export` C ABI `cdylib` + `--emit-header` (no generics, no `fails`, `blood_thread_enter/leave`, `_setjmp` overhead `#815`). **Runtime traps exit the process and skip `defer`.**
- **Tooling:** `blood lsp` lacks completion/find-refs/live-lint (`#932`); **no `blood fmt` (`#1166`)**; DWARF line-tables only (`#731`, `DW_AT_language = Rust`); Linux UI needs Clang 19 + `wgpu-native` v29 + Vulkan; Windows experimental.
- **Verdict:** **Spike-worthy only after signing 6 waivers** (W1 drop `armeabi-v7a`, W2 `minSdk 28`, W3 unaudited TLS vs FFI TLS, W4 pre-alpha churn/no PRs, W5 physical arm64 device only, W6 QuickJS C vendoring). Otherwise **keep the core in Rust** and use Blood UI as a desktop daemon client.

---

## Topic #7 — NSH `0.10.0` vs `0.11.0` `MediaSession` & FFI Audit

Verified from `nsh-core`/`nsh-platform-android`/`nsh-cli` (`0.10.0` and `0.11.0` published 2026-12-23):
- **`0.10.0` (pinned):** No `media_session`, no `NoisyAudio`, `VOLUME` clamped `0..=1`.
- **`0.11.0` (latest):** Adds `media_session` (requires `"mediaSession": true` + `"notifications": true` in `nsh.json` for `POST_NOTIFICATIONS` on Android 13+) and `NoisyAudio.java`. **Still missing:** artwork, seek/next/prev (only `Play`/`Pause`/`Stop`!), **`startForeground` / foreground service** (swiping the task kills `NshView`), Android Auto, PiP, Keystore, durable SAF (picker copies to cache, no `takePersistableUriPermission`), WebView cookie export (shared persistent store even with `incognito`), and >100% volume (`VOLUME` still `0..=1`).
- **Blood ↔ NSH double packaging mismatch:**
  - Android: `nsh` has **no key for loose `.so` files** — a `cdylib` must live inside a local `.aar` covering **every ABI** (`arm64-v8a` + `armeabi-v7a`). Blood emits **`cdylib` only** on Android and lacks `armeabi-v7a`.
  - Desktop: `nsh` has **no documented way to bundle an extra `.dylib`/`.so`/`.dll`** — only `staticlib` via `build.rs` works.
  - Extra link args exist only for iOS (`ios.linkerArgs`), and `nsh` has no custom Android `Application` class or Gradle/manifest-merger `tools:` support.

---

## Topic #8 — Competitor Deep Dive: `grapedjuice/ytm-rs` (now **"Aeri"** `0.5.0`)

Verified from live repo (2026-12-24): **GPL-3.0-only**, **164,206 LOC** Rust (`src/ui/` = 70,328 L!), **6,238★ / 790 PRs / daily nightlies**, `egui 0.37` + `eframe` (`glow`/`wgpu`) + `rodio 0.23`/`cpal`/`symphonia`, vendored `winit`/`epaint`/`souvlaki`, `ort` (ONNX Sing), `openh264`, AirPlay 2.
- **Why it looks awesome (steal these *ideas*, not GPL-3.0-only code!):**
  - Declarative theme JSON (`BgMode: Kawarp | CoverStatic | AccentGradient | Solid | CoverFullbleed` — *"no code may branch on a theme's id"*).
  - **`Kawarp` shader** (ported from **MIT Better Lyrics** — port from there, not Aeri!): 64×64 cover texture, 2-octave simplex domain warp on a **coarse vertex grid**, zoom/rotate, per-cover dim crossfade, **30 Hz hash dither**, **audio-reactive RMS pulse** from RT-safe `AudioStatus.level`, dual GLSL/WGSL.
  - Real downsample-upsample frosted glass with opaque fallback when disabled; vivid-hue-sector palette with `ACCENT_LUMA = 90` and `readable_dim()`.
  - Child-process isolation (`--login`, `--sing`) to prevent winit/tao multi-window crashes and reclaim RAM.
- **Weaknesses vs our goals:** **NOT zero `yt-dlp`** (auto-downloads `yt-dlp` + Node/`qjs` as last resort for age-restricted/video/broken paths!), **no 200% boost** (limiter at −1 dBFS, hard 100% slider), **desktop-only officially** (community Android forks exist), YTM-first (no general YT Home/Subs feed), ~5s first-song launch, GPL-3.0-only.

---

## Topic #9 — Competitor Deep Dive: `nick42d/youtui` (`0.0.41`)

Verified from live repo (MIT, active 2026-12-11): **~35.8k LOC** across 4 crates (`youtui` 18,411, `ytmapi-rs 0.4.0` 13,785, `async-callback-manager` 2,470, `json-crawler` 1,091).
- **Killer TUI/core patterns to steal:**
  - 16 context-scoped keymap tables with **key chords/modes** (`enter.enter`, `enter.p`, `enter.space`), `DominantKeyRouter` modal capture, and **auto-generated Commands bar & F1 help table**.
  - `async-callback-manager` with `BlockSameType` / `KillSameType` / `BlockMatchingMetadata` debounce/cancel-by-type task constraints.
  - Channel-actor audio handle (`AsyncRodioRequest`/`Update`, 100 ms progress ticks), look-ahead buffer=3, explicit `PlayState::{NotPlaying,Playing(id),Paused(id),Stopped,Buffering(id),Error(id)}`.
  - **CLI `--show-source` + `-i <captured json>`** replay harness, in-app `tui-logger` Logs tab (F12), and real bugfix **`http2_max_header_list_size(64 KiB)`** (YTM headers exceed reqwest's 16 KiB default!).
  - Compile-time `AuthToken` / `LoggedIn` capability trait.
- **Weaknesses vs our goals:** Streams are **anonymous** via vendored `rusty_ytdl` fork (`boa_engine` JS decipher, stale 2024 client versions, **m4a/AAC only — no Opus**), **whole song downloaded to RAM** (`InMemSong(Vec<u8>)`), manual DevTools cookie paste / BYO GCP OAuth / manual `po_token.txt`, 100% volume cap, desktop-only, YTM-only (no `GetHome`, charts, or regular YT).

---

## Topic #10 — Open-Source YT/YTM Client Survival (2025–2026)

| Client | Extractor / Stack | Login | Cipher / PO / SABR | 2025–2026 Reality |
|---|---|---|---|---|
| **OuterTune** | Own `com.zionhuang.innertube` | WebView cookies | Pre-SABR, PR #326 PO | **YTM wind-down Feb 2026**; `v0.11.0-a1` dropped YTM for local-only |
| **Metrolist** | `InnerTubeX` (KMP `v14.0.0`) | Cookies / OAuth + Brand Accounts | **Page-bound SABR + `EVENT_ID` attestation** + `VISIONOS`/`IOS_PRODUCER` fallback + cooldowns | Active; nightly 2026-12-24 recovering desktop SABR/403 |
| **PipePipe** | Own `PipePipeExtractor` | WebView cookies (forced MWEB/SABR) | Own MWEB SABR + local DOM/WebView BotGuard | Disabled/re-enabled SABR in `v5.2.5`/`5.3.0`; `v5.7.1` Dec 2026 |
| **SimpMusic** | Own metadata + PipePipe/BravePipe extractors | WebView + QR phone→desktop | `FaradayCipherEngine` + QuickJS + remote `player_configs.json` | Active `v2.9.0` (Android/Desktop/iOS) |
| **NewPipe** | `NewPipeExtractor` (`v0.27.2`) | Limited | Community SABR workaround (360p/muxed issues) | Frequent hotfixes (`v0.29.2`/`29.3`) |
| **FreeTube** | `youtubei.js` + `bgutils-js` + `googlevideo` | Local/anon primary | SABR + HTML challenge (`v0.26.1` Dec 2026) | Churn amortized across shared JS libs |
| **YouTube.js** | Own JS InnerTube (`v18.3.0`) | Cookies + OAuth2 | AST cipher (`v16`), `is_sabr` (`v14`), `VISIONOS` (`v18`) | De-facto ecosystem churn sink |
| **YTDLnis** | `yt-dlp` (bundles **Python 3.14 + `curl-cffi` + BGUtils** on Android `v1.9.0`!) | WebView cookies + manual POT | Delegates to `yt-dlp` | Tracks `yt-dlp` nightlies |

**Key takeaway:** Pure "own InnerTube" only survives when paired with **page-bound BotGuard attestation + SABR/UMP + hot-updatable `player_configs.json` + near-weekly maintenance**.

---

## Topic #11 — YouTube Anti-Bot, PO Tokens, SABR, Cipher & Account Risk (Dec 2026)

- **PO Tokens (`GVS` / `PLAYER` / `SUBS`):** Shifting from session-bound to **`video_id`-bound** (`_gvs_bind_to_video_id` live experiment Nov 2026!). **Premium bypass is GVS-only** (`SUBS` still needs a token). ~50% of BotGuard ITs yield GVS tokens that 403 for ~12h until `/invalidate_it`; `bgutil` leaks ~2.3 MB/token.
- **SABR (`serverAbrStreamingUrl`):** `web` SABR-only since Feb 2025; `mweb`, `web_embedded`, `tv` going SABR-only in 2026; **`yt-dlp` mainline has NO SABR downloader** (PR #13515 open 18 months, 244 commits).
- **Client matrix churn in 2026:** `tv_embedded` removed Feb 2026; `android_vr` 1.65.10 403'd Aug 17 & pulled from defaults Aug 19 (`visionos` added); `tv_samsung` added Oct 21; `web` pulled Nov 23 & restored Dec 6. **Important mismatch:** in `yt-dlp`, **`visionos` has `SUPPORTS_COOKIES = False`** — contradicting `Raag`'s `VISIONOS: CookiesOrAnonymous`!
- **1 MiB grace window:** Streams serve ~1 MiB (or ~10–12 MB) then 403 or pace at ~32 KiB/s unless properly token-bound & fetched in bounded ranges (`≤1–10 MiB`).
- **OAuth is dead in `yt-dlp`** (`#11558`, plugin archived Jan 2026) — cookies only.
- **Account restriction risk (`yt-dlp#15724`):** Non-zero risk of account restriction to official apps for hours–months. Stay below ~2,000 videos/hr (~4,000 req/hr) signed-in; isolate cookies from `android`/`android_vr`/`ios`/`visionos`/`tv_simply`.
- **12-month survival odds:** bespoke `n`/`sig` solver **~10–20%**; full custom solo stack **<15–20%**; reusing EJS + `bgutil`-style PO + SABR reference **~50–60%** (with 2–5 outages/yr).

---

## Topic #12 — Devil's Advocate: Steelman Rust Core (Approach 3)

*(DeepSeek scout `ses_d5b9c9093ffej5JjEs27YIv3Vl`)*: Preserves ~39k LOC of tested protocol/auth/solver/PO/cache/DSP logic, audited `rustls`, working QuickJS-NG + Android `bindgen` build, NSH `"rust": "."` native integration, 47 test suites, and outside contributor pool. Blood UI/TUI/CLI still get a single shared core via daemon IPC or small C ABI — without betting the project on a 2-day-old pre-alpha compiler.

---

## Topic #13 — Devil's Advocate: Steelman Hybrid `yt-dlp` (Approach 2)

- **Desktop-only, replacing a bespoke cipher solver:** `yt-dlp` (22–40 MB) + `qjs` (1.6–2.1 MB) or Deno (37–41 MB) saves **~30–90 h/yr** and ~5k LOC.
- **Against `Raag` (already uses `yt-dlp/ejs` + retains Android EJS/WebView):** Net saving collapses to **−15 to +20 h/yr** and **~0 to +600 shared LOC**! Plus: 1–4 s cold first-track resolve (4–8 s slow CPU; 100–250 MB transient RSS), **plaintext cookie temp file** (`--cookies`), lost `AuthMode` isolation, 1–2 month stable release lag (5 releases in 2026), and **zero SABR shield** (PR #13515 still unmerged).
- *Note from #10:* `YTDLnis v1.9.0` *does* bundle Python 3.14 + `yt-dlp` + `curl-cffi` + BGUtils on Android, so Android `yt-dlp` is technically possible — just heavy and complex.

---

## Topic #14 — Multi-Client Code Sharing & ABI Design (Refined Hybrid D)

- **Desktop:** Per-user **daemon** over Unix domain socket (`0600`, `SO_PEERCRED`/`getpeereid`) / Windows named pipe (user-SID DACL, `PIPE_REJECT_REMOTE_CLIENTS`) using length-delimited **protobuf** (~3,000–5,500 LOC total minimal implementation).
  - **Single authoritative playback session, queue, DB, proxy, audio device** across Blood UI, NSH desktop, TUI, and CLI — **zero Blood C-FFI required!**
  - Crash isolation (UI crash doesn't stop audio).
- **Android:** **In-process Rust core** (no daemon on Android); native Rust API for NSH, optional C ABI (`~8–10` functions, `catch_unwind`, `raag_free`) only for non-Rust clients.
- **No Wasm/WIT** for core (needs host imports for audio/TLS/SQLite/QuickJS/WebView/Keystore).
- **Contract rules:** `Hello`/`Ready` handshake + `epoch` + monotonic `seq` + per-domain revisions; split `PlayerChanged` from `PlayerTick` (≤10 Hz); stable `item_id: u64` + `expected_queue_rev` on queue edits; **never send secrets or signed/proxy URLs across IPC**; `LyricCursor` derived from loaded `LyricsDocument`.
- **Honest code-sharing percentages** (`S ≈ 50k` shared Rust core/protocol): NSH **~55–70%**, Blood UI **~60–78%**, TUI **~75–88%**, CLI **~90–97%** — *"~90% of non-UI logic is shared"* (not 90% of total source LOC across GUIs).

---

## Topic #15 — Feature Triage, Hidden Traps, LOC Range & 1-Year Budget

- **Hard-cut list:** Listen Together + `room-relay` (6.3k), LAN casting (2.6k), custom PCM/DSP/limiter *if staying ≤100%* (4.1k), Stream Deck, web preview + `nsh_preview` + fixtures (8.3k), iOS host (1.05k), Shorts/Subs/comments/storyboards workspace (~12k), `lyrics_enrich.rs` (378), `ATR` watchtime reporter (258).
- **Top hidden traps:** YT vs YTM divergence, EJS/PO/SABR ongoing churn, NSH `0.10`/`0.11` limits, offline expiry/no DRM, Brand Accounts, Android toolchain churn (`compileSdk 37`/`NDK 30`/`AGP 9.5`), updater signing (~8 secret families), greenfield tray/autostart/single-instance (0 LOC in `Raag` today), OPML/`@handle` edge cases, 3-frontend test multiplier.
- **Expected prod LOC ranges (80% features, all clients):**
  - **Approach 6 / slim:** **50–58k expected** (38–42k opt / 70–85k pess)
  - **Approach 3 fresh Rust:** **70–80k expected** (52–58k opt / 100–125k pess) — *dramatically less if refactoring `Raag` in-place*
  - **Approach 2 hybrid `yt-dlp`:** **40–45k desktop-only** (+10–20k Android)
- **Realistic 1-year solo maintenance:** **~42 h/month typical** (19h low, **100–140h bad month** — YT churn 14h, deps 8h, OS/Android/packaging 8h, 3-UI polish 7h, signing/releases 2h, triage 3h). If sustained budget **<25 h/mo**, pre-commit to dropping Android+updater or pivoting to desktop-only hybrid `yt-dlp`.
- **v0.1 → v1.0 Milestones with Kill Gates:**
  - **M0 (wk 0–3):** Headless extraction canary (≥8/10 tracks <5s cold, 2 weeks zero code changes).
  - **M1 (mo 1–3, v0.1):** YTM player (desktop + Android, browse/queue/auth/downloads/lyrics/SB/CLI).
  - **M2 (mo 4–6, v0.5):** Local folders/SAF, OPML, scrobbling, Discord RPC, backup, media keys, tray, packaging (cut updater if >3 wks).
  - **M3 (mo 6–7):** TUI + fuller CLI over shared daemon protocol.
  - **M4 (mo 8–12, v1.0):** Minimal music-video watch, Premium Opus 774 / AAC 141, RYD, polish (only cut 1.0 if ≤1 hotfix in 60 days & ≤25 h/mo).

---

## Final Decision Options

1. **Recommended — Approach 3+ (Refactor/Slim Rust Core + Desktop Daemon + In-Process Android):** Keep `Raag`'s verified Rust core, strip bloat verticals, fix the verified auth/cookie/`VISIONOS`/`palette.rs`/lyric-contrast bugs, add a thin UDS/named-pipe protobuf daemon so **Blood UI** (zero FFI!), **NSH desktop**, **TUI**, and **CLI** share one live session, and keep the lean Android Kotlin host for foreground playback/boost/Keystore/WebView/SAF.
2. **Approach 6 (Blood Core) with Hard Waivers + 3-Day Spike:** Only viable if you explicitly drop `armeabi-v7a` + API 26–27, accept pre-alpha unaudited TLS (or FFI TLS), accept no outside PRs, vendor QuickJS-ng via C FFI, and solve the NSH `cdylib`/`staticlib` packaging conflict.
3. **Approach 2 (Desktop-Only Hybrid `yt-dlp`):** Only rational if Android is deferred and you want minimal extraction maintenance (still vulnerable to SABR).
