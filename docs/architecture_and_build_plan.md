# `raag-slim` — Final Consensus Architecture, Visual Design System & Parallel DeepSeek Build Plan

> **Status:** **CONSENSUS LOCKED** across **3 debate rounds** between **Neon low** (`google-agy-acp/gemini-4-neon-low`, Systems & Protocol Architect) and **Astra low** (`openai/gpt-6.3-astra#low`, Lead Design Engineer & Co-Architect), grounded in all 15/15 verified research reports in [raag_slim_deep_research_and_architecture.md](file:///Users/aashishpandey/.local/share/agy-profiles/helium7/brain/d3bd3c9a-adfb-49c0-b70a-98385e60418d/raag_slim_deep_research_and_architecture.md).  
> **Scope:** Strictly read-only planning & specification. Zero files in `Raag` were modified, and `raag-slim/` has not been created yet.

---

## 1. Locked Consensus Decisions (Zero Handwaving)

| Area | Final Locked Decision |
|---|---|
| **Core Language** | **Blood (`anomalyco/blood`, pinned `toolchain: "0.0.21"`)** using actual repo conventions: `workspace.blood`, `package.blood`, `.blood`. Compiler checksum recorded; no auto-upgrades on feature branches. |
| **Zero Forbidden Deps** | **NO `yt-dlp`, NO Piped/Invidious, NO `rustypipe`, NO `ytmapi-rs`.** Owned InnerTube + QuickJS-NG C-FFI running hot-updatable `yt-dlp/ejs` bundle (SHA-256 verified). |
| **TLS Security Rule** | `Http` defines `TlsBackend = BloodTls \| PlatformTls`. **`BloodTls` is tested first in P0** against the negative-cert fixture suite (**0 `false_accept` tolerance**). Any failure automatically disables cookie-bearing traffic on `BloodTls` and promotes `PlatformTls` FFI as the signed-in default until `BloodTls` passes 100%. Never ship an "allow insecure certs" toggle. |
| **Desktop Clients** | **One per-user daemon (`raagd`)** over Unix domain socket (`0600` + `SO_PEERCRED`/`getpeereid`) / Windows named pipe (user-SID DACL + `PIPE_REJECT_REMOTE_CLIENTS`) using length-delimited **Protobuf v3** (~350 LOC hand-rolled codec). **NSH desktop** is the dependable reference graphical client while **Blood UI (`pkg/ui`)** graduates to default flagship **per OS** across 10 parity gates (IME, a11y, menus, virtual lists, scrolling, artwork/bg, lifecycle, queue, packaging). **TUI** & **CLI** are thin zero-business-state `raagd` clients. |
| **Android Matrix & Host** | Explicit waiver: **`arm64-v8a`, `minSdk 28`+ only** (Blood `v0.0.21` emits `cdylib` only on Android, no `armeabi-v7a`, no `android-x64`). Package `libraag_core.so` in local **`raag-core.aar`** inside NSH Android + **thin Kotlin host** (Media3 + `boost_limiter.c`, ForegroundService/MediaSessionService, Keystore AES-256-GCM, ephemeral WebView cookie/BotGuard capture, durable SAF). Zero duplicated business logic in Kotlin. Escalate to `android:process=":core"` only if 2-week soak hits **≥1 Blood trap/50h** or **>2% crash-free drop**. |
| **0–200% Volume Boost** | **True `0.0–2.0` (+6.02 dB)** via shared C shim `boost_limiter.c` (Desktop `miniaudio` + Android Media3 `AudioProcessor`): **4× polyphase FIR oversampled true-peak detector**, **monotonic-deque sliding-window max** over **5 ms lookahead** (mathematically guarantees attack finishes before delayed peak), **−1.0 dBTP (`0.89125094`) ceiling**, 30 ms pre-gain smoothing, 150 ms release, stereo-linked, 0 alloc/lock/log in RT callback, device-switch clamp-before-unmute. Honestly capped at **100%** on non-PCM backends (e.g. NSH-only audio or video without limiter). |
| **Presentation Latency** | `AudioOut` publishes **measured total presentation latency** (limiter lookahead + output buffer), compensated **exactly once** in `PlaybackAnchor` — zero double-compensation across lyric clock & seek bar. |
| **Visual System** | **Astra's anti-slop editorial + `Kawarp` design system**: `SchemeRamp = [foundation, ambient_primary, ambient_secondary, active_ink]` + separate `accent_vivid` + **100% opacity solid `InkRamp`** (worst-case **4.67–9.12:1 dark / 5.21–12.80:1 light** — fixing `Raag`'s 1.56–3.76:1 bug!), `active_word`/`lit_words` (**`lit_chars` rejected** for Indic/Devanagari safety), `AmbientSeeds`, **Tier A→E rendering ladder** (Blood UI starts at **Tier B 96×54 texture** since `v.canvas` caps at 128 tris!), frosted glass ONLY on chrome panels (**zero blur in virtual lists**), opaque fallbacks, **adaptive grids + `Show all`** replacing horizontal desktop carousels. |
| **Music-Video Watch** | Strictly `AuthMode::AnonymousOnly`, minimal Watch/captions/chapters only (NO Shorts/comments/storyboards). Native engine (`Media3` on Android; opt-in `libmpv` or external player on desktop) + **`VideoPresentationLease`** on `raagd` (one active video/audio owner). **Zero** `media_stage.rs` remux hack. |
| **Hard Cuts** | Listen Together + `room-relay`, LAN cast/DLNA/AirPlay, Stream Deck, `ytmapi-rs`/`rustypipe`/`HybridMusicProvider`, `lyrics_enrich.rs` phrase tables, `ATR` watchtime reporter, web preview/`nsh_preview`/fixtures, iOS host. |
| **Kept Features (~80%)** | Full YTM + minimal YT watch, logged-in primary (cookie/WebView + paste; **dead TV OAuth hidden until live client passes canary**), SponsorBlock, RYD, OPML/NewPipe import, multi-source synced lyrics (YTM → LRCLIB → Better Lyrics), offline `.part` resumable downloads + quota + tags, local folders + sidecar `.lrc`, ListenBrainz/Last.fm/Discord RPC, signed auto-updater, 0–200% boost, gorgeous dynamic bg + glass UI. |
| **Build Order** | **4 concurrent vertical tracks (P0→P5)** with **Dual Milestones A (Local Flagship) & B (Provider Viability)** running in parallel so neither UI polish nor InnerTube viability blocks the other. |

---

## 2. Unified Repository Layout (`raag-slim/`)

```text
raag-slim/
├── workspace.blood                     # Pin toolchain: "0.0.21"
├── config/
│   ├── client_matrix.json              # Ed25519-signed InnerTube client priority & policy
│   ├── client_matrix.json.sig          # Detached Ed25519 signature (anti-rollback)
│   ├── solver_manifest.json            # yt-dlp/ejs bundle version + SHA-256 + remote URL
│   └── appearance/
│       ├── tokens.json                 # Shared semantic tokens, spacing, radii, type scale
│       ├── themes.json                 # 4 declarative themes (studio, paper, nocturne, sleeve)
│       └── editorial_palettes.json     # 6 fallback palettes (Terracotta..Graphite)
├── proto/
│   └── raag_ipc.proto                  # Single wire schema (Daemon UDS/pipe + Android C ABI)
├── assets/
│   └── ejs/yt.solver.lib.min.js        # Bundled fallback yt-dlp/ejs AST solver (Unlicense)
├── packages/
│   ├── contract/                       # PURE Blood (0 I/O, sole owner edits!)
│   │   ├── package.blood
│   │   ├── media.blood                 # Track, Album, Artist, VideoWatch, Chapter, Caption
│   │   ├── playback.blood              # PlayerState FSM, MAX_VOLUME=2.0, split_volume()
│   │   ├── queue.blood                 # QueueEntry { item_id: u64 }, expected_queue_rev
│   │   ├── capabilities.blood          # AudioCaps, VisualCapabilities, FeatureFlags
│   │   ├── commands.blood              # Typed commands + request_id + generation ids
│   │   ├── events.blood                # PlayerChanged, PlaybackAnchor, AudioLevelsChanged, etc.
│   │   ├── visual.blood                # Canonical SchemeRamp/InkRamp/AmbientPalette/LyricCursor
│   │   └── errors.blood                # Typed fails rows (zero runtime traps on external input)
│   ├── services/                       # Pure Blood `service` traits + offline mock `layer`s
│   │   ├── package.blood
│   │   ├── http.blood                  # Http (TlsBackend = BloodTls | PlatformTls)
│   │   ├── cookies.blood               # CookieStore (RFC 6265 persisted), SecretVault
│   │   ├── storage.blood               # Db (bsqlite WAL+FTS5), Clock
│   │   ├── extraction.blood            # JsSolver, PoTokenProvider, StreamSource
│   │   └── audio.blood                 # AudioOut (max_volume + total presentation latency)
│   ├── innertube/                      # Owned InnerTube (tolerant JSON crawler + auth isolation)
│   │   ├── package.blood
│   │   ├── crawler.blood               # json-crawler-style tolerant walker over std.json.Doc
│   │   ├── envelope.blood              # Context, visitorData, AuthMode hard guard
│   │   ├── auth.blood                  # RFC 6265 CookieJar, Brand Accounts, SAPISIDHASH, redactor
│   │   ├── matrix.blood                # Ed25519 client_matrix.json + cooldowns + 3-video canary
│   │   ├── browse.blood                # YTM Home/Explore/Library/Artist/Album/Playlist + YT Search
│   │   ├── player.blood                # /player, /next, chapters, captions, itag ranker
│   │   ├── transport_range.blood       # StreamSource: bounded 1–4 MiB Range + 403 resume
│   │   └── transport_sabr.blood        # StreamSource drop-in: SABR/UMP framing
│   ├── solver_ffi/                     # `allow_ffi: true` — QuickJS-NG C shim
│   │   ├── package.blood
│   │   ├── quickjs_shim.c              # 64/160 MB heap cap, 10s watchdog, 20s idle teardown
│   │   └── solver.blood                # SHA-256 manifest verifier, hot-reload, jsc() bridge
│   ├── potoken/                        # GVS / PLAYER / SUBS token coordinator
│   │   ├── package.blood
│   │   ├── cache.blood                 # Keyed (scope, client, identity, video_id) + invalidate_it
│   │   ├── bgutil_http.blood           # Loopback 127.0.0.1 bgutil HTTP provider
│   │   └── webview_bridge.blood        # Desktop/Android WebView BotGuard token bridge
│   ├── core/                           # Pure domain logic + feature coordinators
│   │   ├── package.blood
│   │   ├── engine.blood                # Single-writer actor, debounce/cancel-by-type
│   │   ├── queue.blood                 # item_id: u64, expected_queue_rev, lookahead=3
│   │   ├── lyrics.blood                # YTM → LRCLIB → Better Lyrics + PreparedLyricsDocument
│   │   ├── palette.blood               # 24-sector OKLCH + neutral fallback + InkRamp generator
│   │   ├── theme.blood                 # Declarative theme manifest validator & resolver
│   │   ├── sponsorblock.blood          # music_offtopic + video segments (Undo skip)
│   │   ├── ryd.blood                   # Return YouTube Dislike (estimated video dislikes)
│   │   ├── opml.blood                  # OPML / NewPipe import with preview + dedupe
│   │   ├── offline.blood               # .part resumable downloads, quota, tags
│   │   ├── local.blood                 # Local folder scanner + tags + sidecar .lrc
│   │   ├── integrations.blood          # ListenBrainz, Last.fm, Discord RPC (opt-in)
│   │   ├── updates.blood               # Ed25519-signed updater manifest + verification
│   │   └── db_schema.blood             # bsqlite WAL + FTS5 (no WITH RECURSIVE/RIGHT JOIN/ATTACH)
│   ├── audio_rt/                       # Shared RT-safe C shim (Desktop + Android!)
│   │   ├── boost_limiter.h
│   │   ├── boost_limiter.c             # 4× polyphase FIR, monotonic-deque 5ms LA, -1.0 dBTP
│   │   ├── miniaudio_out.c             # Desktop RT callback + lock-free telemetry mailbox
│   │   └── audio_ffi.blood             # Blood AudioOut layer + non-RT AudioLevels coordinator
│   ├── daemon/                         # Desktop per-user daemon (`raagd`)
│   │   ├── package.blood
│   │   ├── server.blood                # UDS (0600 + SO_PEERCRED) / Win named pipe (user-SID DACL)
│   │   ├── session.blood               # Hello/Ready, epoch, seq, PlaybackAnchor, PresentationLease
│   │   └── main.blood                  # Single-instance lock, tray/MPRIS/SMTC hooks
│   └── runtime/
│       └── android_exports.blood       # @export C ABI (8 fns, caller-owned buffers) → libraag_core.so
├── clients/
│   ├── blood_ui/                       # Native GPU desktop UI (graduates per OS via 10 gates)
│   ├── tui/                            # Thin `youtui`-inspired TUI (chords, F1 help, F12 logs)
│   ├── cli/                            # Thin automation CLI (--show-source, -i <json>, probe)
│   └── nsh_bridge/                     # Reference NSH desktop + Android UI (thin daemon/AAR client)
│       ├── Cargo.toml
│       ├── nsh.json
│       ├── theme.json                  # Generated/adapted from config/appearance/
│       └── src/{transport,presentation,ui,screens}/
├── platform/
│   └── android/                        # Thin Kotlin host (arm64-v8a API 28+, local raag-core.aar)
└── tests/
    └── {contracts,lifecycle,networking,audio,appearance,accessibility,visual}/
```

**Churn isolation rule:** Only `packages/services/http/`, `storage/`, `solver_ffi/`, `audio_rt/`, `runtime/`, `clients/blood_ui/platform/`, and `platform/android/` may touch volatile native/runtime facilities. `packages/contract/` and `packages/core/{domain,queue,lyrics,palette,theme}/` stay 100% pure Blood.

---

## 3. Systems, Security & InnerTube Sustainability

### 3.1 Core Blood `service` / `fails` Boundaries
- **`Http`:** Auto-selects `H2Socket` with **`SETTINGS_MAX_HEADER_LIST_SIZE = 65536`** (fixes YTM's >16 KiB header bug!), explicit `gzip`/`deflate` decoding, `TlsBackend = BloodTls | PlatformTls`. **All** untrusted HTTP/JSON/cipher calls return typed `fails` rows (`NetErr`, `AuthErr`, `ParseErr`, `SolverErr`, `StreamErr`, `DbErr`) — **zero raw unchecked indexing** (Blood runtime traps exit the process and skip `defer`).
- **`StreamSource`:**
  ```text
  open(req, cancel) -> StreamHandle fails StreamErr
  read_at(handle, byte_offset, dst_slice<=256KiB, cancel) -> u64 fails StreamErr
  close(handle) -> Unit
  ```
  Implemented uniformly by `OfflineVault`, `LocalMedia`, `DirectRange` (bounded 1–4 MiB `Range`, coalesced 256 KiB chunks, mid-stream 403 `invalidate_it` + re-resolve + resume at `byte_offset`), and drop-in `SabrUmp` (`VideoPlaybackAbrRequest` + `application/vnd.yt-ump`).
- **`CookieStore` + `SecretVault`:** RFC 6265 persisted jar (OS Keyring / Android Keystore AES-256-GCM — **never** key-beside-ciphertext!).
- **`JsSolver`:** QuickJS-NG C shim (`allow_ffi: true`) running SHA-256-verified `yt-dlp/ejs` bundle; 64 MB steady / 160 MB preprocess heap, 10 s interrupt watchdog, 20 s idle teardown; desktop helper isolation recommended for untrusted JS execution.
- **`PoTokenProvider`:** Cache keyed by `(PoScope, ClientKind, IdentityHash, Option<VideoId>)` (handles Nov 2026 `video_id`-binding!), immediate `invalidate_it()` on 403; GUI uses WebView BotGuard, TUI/CLI use optional loopback `bgutil` HTTP.

### 3.2 All 7 Verified `Raag` Auth Bugs Fixed on Day 1
1. **`VISIONOS` isolation:** Enforce `AuthMode::AnonymousOnly` on `VISIONOS`, `ANDROID_VR`, `IOS`, `TV_SIMPLY` — remote config can **only narrow**, never expand, credential permissions.
2. **Real RFC 6265 `CookieStore`:** Honor `Domain`, `Path`, `Secure`, `HttpOnly`, `SameSite`, `Expires`, and **`Max-Age=0` deletions**; scope `music.youtube.com` vs `www.youtube.com` separately.
3. **Brand Accounts wired:** Pass `X-Goog-AuthUser` (`auth_user`) and `X-Goog-PageId` (`page_id`) on every signed-in request; add explicit account selector.
4. **Dead TV OAuth hidden:** Remove misleading TV-code success flow until a live TV client actually attaches `Authorization: Bearer` and passes canary.
5. **Single session validator & draft wipe:** One canonical check requiring `SAPISID`-family + `SID`-family across Blood/Kotlin/NSH; clear `cookie_draft` on submit/cancel/dismiss; wipe WebView `CookieManager` + `WebStorage` on exit.
6. **Canonical `SAPISIDHASH`:** Standard single `SAPISIDHASH <ts>_<sha1>` (or `SAPISID1PHASH`) — never non-standard space-joined triples.
7. **Vault + structured redactor:** Eliminate `RAAGV1` sibling key file; structured redactor scrubs `SID=`, `SAPISID=`, `__Secure-*`, JSON `"Authorization":`, any `Bearer <tok>`, `po_token`, and signed query params (`sig=`, `n=`, `pot=`, `expire=`) on *any* host.

### 3.3 Fail-Closed TLS Release Gate (CI-Blocking)
Negative certificate fixtures executed against pinned Blood `=0.0.21` on every OS and every compiler bump:
- Untrusted/self-signed root, expired leaf, not-yet-valid, wrong hostname/SAN, `CA:FALSE` intermediate, broken signature, unknown critical extension, malformed cert, redirect credential isolation, TLS 1.2-only server (clean `NetErr::TlsUnsupported`, never downgrade).
- **Rule:** **0 `false_accept` allowed.** Any failure automatically blocks cookie-bearing traffic on `BloodTls` and promotes `PlatformTls` FFI as the signed-in default.

### 3.4 Blood Trap-Safety & Crash Recovery
- `raagd` runs separately from GUIs (auto-respawns <500 ms; UI crash never stops playback).
- `bsqlite` WAL mode (`synchronous = NORMAL`), queue + `PlaybackAnchor` persisted every 5 s and on track change, `.part` downloads atomic rename.
- Android starts in-process inside NSH APK; escalate to `android:process=":core"` if 2-week soak exceeds **≥1 trap/50h** or **>2% crash-free session drop**.

---

## 4. Multi-Client Protocol & Android C ABI

- **Codec:** Hand-rolled length-delimited **Protobuf v3** (`u32 LE` len + bytes, ~350 LOC Blood, 1 MiB max control frame).
- **Handshake:** `Hello { supported_versions, client_kind, known_epoch?, last_sequence? }` → `Ready { epoch, seq, audio_caps, domain_revisions, snapshot }`.
- **Generation fences:** `epoch`, `seq`, `request_id`, `expected_queue_rev`, `item_id: u64`, `media_generation`, `discontinuity_id`, `resource_revision`, `account_generation`.
- **Cadence:** `PlayerChanged`/`QueueChanged` immediate; **`PlaybackAnchor` 4 Hz** (includes single-compensation total presentation latency); **`AudioLevelsChanged` 15 Hz** ONLY to subscribed clients (paused = 0 Hz); `ArtworkChanged`/`LyricsChanged` once per revision (large blobs fetched via `raag_resource_read` / `GetResource`).
- **Zero secrets on wire:** No cookies, `SAPISID`, PO tokens, signed `googlevideo` URLs, or proxy URLs ever cross IPC.
- **Android C ABI (8 exports, caller-owned buffers):** `raag_abi_version`, `raag_create`, `raag_submit`, `raag_poll`, `raag_resource_read`, `raag_cancel`, `raag_shutdown`, `raag_destroy`.

---

## 5. Safe `0–200%` (+6.02 dB) Volume Boost & Limiter

- `v = clamp(req, 0.0, backend_max)` → `player_gain = min(v, 1.0)`, `dsp_pre_gain = max(v, 1.0)`.
- **Verified PCM paths:** Desktop (`miniaudio_out.c` + `boost_limiter.c`) and Android Kotlin (`Media3` `ResonanceDspAudioProcessor` + `boost_limiter.c`, scratch buffer preallocated in `onConfigure()`, boost target via `AtomicInteger`). Non-PCM paths honestly cap at **100%**.
- **Limiter (`boost_limiter.c`):** **−1.0 dBTP (`0.89125094`) ceiling**, **5 ms lookahead**, **4× polyphase FIR oversampled true-peak detector**, **monotonic-deque sliding-window max** (attack *mathematically* reaches `g_req` before delayed peak exits), 30 ms pre-gain smoothing, 150 ms release, stereo-linked. Device switch pauses + clamps `boost = 1.0` + resets delay line before unmuting.
- **UI:** Neutral rail `0–100%`, warning tint `100–200%`, **unity detent at 100% (±2%)**, safe-listening notice on first deliberate step >150%, subtle limiting indicator (**show ≥1.0 dB for 250 ms; hide <0.5 dB for 600 ms**).
- **CI Test Vectors:** 0 dBFS 1 kHz sine @ 200% ≤ −0.99 dBTP; Nyquist/4 +3 dBTP impulse @ 200% ≤ −0.99 dBTP; 100%→200%→100% step = zero zipper clicks.

---

## 6. Complete Visual Design System (Astra's Anti-Slop Spec)

### 6.1 Aesthetic DNA & Banned Patterns
**Composition:** Warm graphite/paper editorial browsing + expansive artwork-led Now Playing with sharp cover, ultra-legible solid-ink lyrics, and restrained translucent chrome. **Test:** Every screen must look composed with ambient shader, artwork, and animation completely disabled.

**Strictly BANNED for all DeepSeek workers:**
- Permanent violet/cyan gradients unrelated to artwork; glowing text/neon outlines/rainbow progress bars.
- Opacity-faded lyrics or blurred lyrics (anywhere!).
- Glass/blur inside virtual lists, track rows, album tiles, or chips; nested translucent panels.
- Identical rounded-card dashboards, giant welcome banners, fake equalizers/waveforms, emoji icons, hover-only essential actions, automatic marquee scrolling, `if theme.id == "..."` branches, per-frame palette/cover/lyric work.

### 6.2 Canonical `packages/contract/visual.blood` Schema
- `Rgb { r: u8, g: u8, b: u8 }`
- `SchemeRamp = [Rgb; 4]` = **`[foundation, ambient_primary, ambient_secondary, active_ink]`** (`ramp[3] == ink.active` invariant)
- `InkRamp { active, near, middle, distant }` (4 solid 100%-opacity colors!)
- `AmbientSeeds { top_left, top_right, bottom_left, bottom_right }` (OKLab mixes for Tier D gradient fallback)
- `SchemePalette { ramp, ink, accent_vivid, on_accent, focus, surface, elevated, kawarp_seeds, dim_factor, reading_luma_bound }`
- `AmbientPalette { algorithm_version, artwork_revision, source: Artwork|NeutralArtwork|Editorial, primary_hue_deg, secondary_hue_deg, source_chroma, dark, light }`
- `LyricCursor { document_revision, media_generation, discontinuity_id, anchor_line, active_line, active_word, lit_words, line_progress, position_ms }` (**NO `lit_chars`!**)
- `AudioLevels { media_generation, sample_sequence, rms_l, rms_r, peak_l, peak_r, limiter_gr_db (>= 0 positive attenuation!), visual_level (0..1), limiter_available, valid }`
- `VisualCapabilities { textured_background, custom_vertex_stage, backdrop_sampling, native_frost, word_text_attributes, bidirectional_shaping, accessible_text, secondary_pointer_button, ime_composition, horizontal_scroll, reduced_motion, reduced_transparency }`

### 6.3 OKLCH Hue Extraction, Reading Protection & Editorial Palettes
- Decode via one standard image decoder (drop handwritten JPEG!). Produce `64×64` separable-Gaussian (`σ=5.0`) ambient texture + `48×48` linear-light sample image.
- **24-sector smoothed circular-mean hue selection:** `spatial = 0.72 + 0.28·exp(−6r²)`, `lightness_weight = smoothstep(0.08,0.27,L)·(1−smoothstep(0.86,0.98,L))`, `chroma_weight = smoothstep(0.018,0.115,C)^1.65`, neighbor smoothing `[0.20, 0.60, 0.20]`. Secondary hue 45°–155° away with score ≥ `0.22×primary` (else `primary + 32°`). Grayscale fallback when `sum(weight)/N < 0.018` or `P90(C) < 0.035` → warm graphite / parchment (`78°/230°`, `C=0.012`).
- **Reading-region luminance guarantee:** Dark **`Y ≤ 0.060`** (working target `0.057`), Light **`Y ≥ 0.700`** (target `0.705`), applied per-pixel inside a `96dp`-feathered reading rect.
- **Solid Reference Inks (100% opacity, worst-case contrast):**
  - Dark: active `#FFF9F1` (**9.12:1**), ±1 `#E3DED7` (**7.13:1**), ±2 `#CBC7C2` (**5.68:1**), ≥3 `#B8B5B1` (**4.67:1**).
  - Light: active `#181715` (**12.80:1**), ±1 `#33312F` (**9.25:1**), ±2 `#494643` (**6.70:1**), ≥3 `#595652` (**5.21:1**).
- **6 Editorial Fallback Palettes** (`[foundation, dominant, secondary, active_ink]` + accent):
  - **Terracotta:** Dark `#171311 #633B2D #473029 #FFF9F1` (`#FFB58A`) | Light `#FBF7F2 #EED7C8 #F3E7DE #181715` (`#A14416`)
  - **Atlantic:** Dark `#101619 #234B59 #293A49 #FFF9F1` (`#91D5DE`) | Light `#F4F8F8 #CDE4E8 #DFE8EF #181715` (`#14606D`)
  - **Olive:** Dark `#141610 #414D32 #3E402D #FFF9F1` (`#C5DDA1`) | Light `#F8F8F2 #DCE5CD #E9E7D8 #181715` (`#486027`)
  - **Garnet:** Dark `#191214 #633342 #4B2B2C #FFF9F1` (`#F5A6B5`) | Light `#FBF5F5 #EED3D9 #F1E2DD #181715` (`#96334C`)
  - **Cobalt:** Dark `#11141B #30476A #30334E #FFF9F1` (`#A7C8FF`) | Light `#F5F7FB #D4E0F2 #E3E3F0 #181715` (`#315B9A`)
  - **Graphite:** Dark `#121315 #33363A #292A2D #FFF9F1` (`#E0D9CE`) | Light `#F8F7F4 #E3E2DF #ECEAE6 #181715` (`#514D47`)
- **4 Declarative Themes** (`config/appearance/themes.json`, no ID branching):
  - **`studio`** (default): Browse `AccentGradient` (mix 0.18), Immersive `Kawarp` (mix 0.80, zoom 1.42, warp 0.105, sat 1.12, pulse 0.030, crossfade 820 ms, dither 0.70), glass on (tint 0.68).
  - **`paper`** (light): Browse `Solid`, Immersive `CoverStatic` (mix 0.32, blur σ=7, sat 0.78), glass off (tint 0.96).
  - **`nocturne`** (dark): Browse `Solid`, Immersive `AccentGradient` (mix 0.38), glass on (strength 0.60, tint 0.81).
  - **`sleeve`**: Browse `CoverStatic` (mix 0.12), Immersive `CoverFullbleed` (mix 0.66, blur σ=2.5, zoom 1.08), glass on (strength 0.90, tint 0.73).

### 6.4 Rendering Capability Ladder (Solving Blood `pkg/ui` Limits!)
- **Tier A — Native GPU `Kawarp` mesh** (reference NSH/custom pass): 32×20 desktop (1,280 tris) / 24×36 Android (1,728 tris), 64×64 blurred cover, 2-octave simplex domain warp **in vertex shader** (zero noise per pixel!), ≤960px offscreen target, **per-cover dim BEFORE 820 ms smoothstep crossfade**, foundation-colored vignette, 30 Hz monochrome hash dither, **max 3% zoom audio-reactive RMS pulse** (attack τ=65 ms, release τ=380 ms, `envelope^1.6`), **0 Hz when paused/hidden/reduced-motion/video**.
- **Tier B — Prepared dynamic field texture** (**initial Blood UI target** because `v.canvas` caps at 128 tris!): 96×54 landscape / 54×96 portrait, 16×12 CPU grid, ≤12 Hz playing / ≤6 Hz browse / 0 Hz paused.
- **Tier C — Static filtered artwork** (recomputed on track/theme/resize).
- **Tier D — Analytical gradient** using `AmbientSeeds` (`top_left`/`top_right`/`bottom_left`/`bottom_right`).
- **Tier E — Solid foundation**.

### 6.5 Glass Material Pyramid & Safe Fallbacks
- Dark tint `#191B1F`, Light tint `#FAF9F6`; Studio tint alphas (dark/light): Top bar `0.64/0.72` (16dp), Sidebar `0.72/0.80` (18dp), Dock `0.68/0.76` (24dp, r=22), Mini-player `0.74/0.82` (20dp, r=30), Popover `0.84/0.90` (20dp, r=14), Queue drawer `0.82/0.88` (24dp, r=20), Sheet `0.88/0.92` (24dp, r=24).
- When `NativeFrost`/`SampledFrost` unavailable (e.g. Blood UI Linux/Windows): raise alphas to **0.90–0.98** while keeping 1px specular hairline (dark top white 20%, light top white 76%) and subtle elevation shadow. **Zero blur inside virtual lists.**

### 6.6 Layout, Typography, Lyrics & TUI
- **Type:** Inter Variable + Noto Sans Devanagari/script fallbacks; tabular numerals for times/percentages; `12/16` caption, `13/18` metadata, `14/20` desktop body (`16/24` mobile), `20/26` section, `30/36` page, `38/44` collection, `26/32` player title, **`34/44` desktop lyrics (`28/38` mobile)**, `19/28` translation. Line height ≥ `1.45×` for Devanagari.
- **Desktop (`1440×900`):** Sidebar `232dp` (rail `72dp`), top bar `64dp`, inset `32dp`, floating dock `84dp` (r=22, 28/44/28 cols), immersive Now Playing **44%/56% split** (art ≤ `520dp`, r=18, 72dp margins/gap). **Adaptive grids + `Show all`** (no horizontal desktop carousels!) and persistent `⋯` row overflow menu alongside right-click.
- **Android (`390×844`):** 4 bottom tabs (`Home | Explore | Search | Library`, `64dp + safe area`), floating mini-player (`60dp`, r=30, 44dp art, 2dp bottom progress), **≥48×48dp** targets, single `.pb_safe_area()` owner.
- **Synced Lyrics (Whole-Word Karaoke):** Shape full paragraph once; highlight **whole words** at start boundary (`90ms` color change, **zero horizontal clip masks**, Devanagari/RTL safe!). Auto-center at **38% viewport** via critically damped spring (`ω=14.0 s⁻¹`, jump directly if seek > `1.5H`); **5s manual-scroll hysteresis** + `Resume sync` pill when error > `12%H`.
- **TUI (`120×38`):** `▀` half-block art pane (≤4 Hz playing, 0 Hz paused, never behind lyrics), `DominantKeyRouter` priority stack, chord timeout `900ms` (`Enter Enter` play, `Enter p` next, `Enter Space` queue, `g h/e/l`, `F1` auto-generated help, `F12` redacted logs).

### 6.7 Mandatory QA & Performance Budgets
- Desktop 60 Hz UI / ≤30 Hz immersive ambient (≤1.5 ms p95 GPU; ≤2.5 ms Android); **0 Hz paused ambient**; **0** per-frame decode/palette/row-blur/RT-alloc/RT-lock; distant lyrics ≥ **4.5:1**; controls ≥ **3:1**; touch ≥ **48dp**.
- **14 Golden Scenes:** Studio red / dual blue-orange / white / grayscale, Paper yellow, Nocturne black, Sleeve busy photo, Hindi timed lyrics, Arabic+Latin bidi, missing art, 200% boost, unsupported 100% cap, paused player, mid-transition track skip.

---

## 7. Phased Parallel DeepSeek Build Plan (Disjoint Ownership)

> **Worker contract rules:** Only the designated Contract Owner edits `packages/contract/` and `proto/`. Zero raw colors, zero custom per-screen buttons, zero `lit_chars`, zero alpha-faded lyrics, zero blur in virtual lists, zero runtime traps on untrusted input. Every worker reports: *owned files, implemented behavior, contract consumed, tests executed, measured results, remaining risks, unsupported platform behavior*.

### P0 — Foundation & Irreversible-Risk Spikes (3–7 days, up to 10 parallel workers)
| Worker | Exclusive Ownership | Gate |
|---|---|---|
| **P0-01** | `workspace.blood`, `packages/contract/*`, `proto/raag_ipc.proto` | Pinned `=0.0.21`; frozen commands/revisions/visual types |
| **P0-02** | `packages/services/*` (all traits + deterministic mock layers) | Offline trait contract tests pass |
| **P0-03** | `packages/services/http/` (**TLS negative-cert gate**) | 0 `false_accept` or auto-promote `PlatformTls` FFI |
| **P0-04** | `packages/solver_ffi/*`, `config/solver_manifest.json` | QuickJS-NG solves fixture `n`+`sig` (<10s, ≤64 MB) |
| **P0-05** | `platform/android/`, `packages/runtime/android_exports.blood` | `raag-core.aar` (`arm64-v8a` API 28+) loads & polls on real device |
| **P0-06** | `packages/audio_rt/*` (`boost_limiter.c`, `miniaudio_out.c`) | 4× OS −1.0 dBTP vectors pass; 0 alloc/lock in RT callback |
| **P0-07** | `clients/blood_ui/platform/` | Text, image upload, IME/pointer/canvas capability matrix recorded |
| **P0-08** | `clients/nsh_bridge/` foundation | Desktop + Android thin shell compiles & connects |
| **P0-09** | `packages/daemon/` | Two simultaneous clients share one queue over UDS/named pipe |
| **P0-10** | `config/appearance/*`, `packages/core/palette/` | Palette test vectors + WCAG ≥4.5:1 solid `InkRamp` verified |

**P0 Integration Demo:** One local audio file plays on Blood desktop, NSH desktop, and NSH Android (play/pause/seek/artwork/atmosphere/queue/volume/capability-based boost/1 timed lyric line).

### P1 — Parallel Core, Authorized Provider & Component Galleries (Weeks 2–4)
| Track | Workers | Gate |
|---|---|---|
| **Provider/Core** | `innertube/{crawler,envelope,auth,matrix,browse,player}.blood` (all 7 auth bugs fixed, `VISIONOS` anon-only, Ed25519 matrix); `transport_range.blood` (1–4 MiB + 403 resume) + `transport_sabr.blood` skeleton; `potoken/*` (`video_id`-bound + `invalidate_it`); `core/{queue,playback,db_schema,lyrics}.blood` (`bsqlite` WAL+FTS5, `PreparedLyricsDocument`) | Offline `-i <json>` replay tests + all 7 auth regression tests + live 3-video canary |
| **Visual/UI** | `core/theme.blood` + reference field rasterizer; **Blood UI component gallery** (`clients/blood_ui/ui/`); **NSH component gallery** (`clients/nsh_bridge/src/ui/`); shared visual/a11y/lifecycle test suite (`tests/`) | Both galleries pass Dark/Light × states × large text × RTL × reduced motion |

### P2 — Dual Integration Milestones (Weeks 4–8, Concurrent)
- **Milestone A (Local Flagship):** Local media playback + artwork + Studio dynamic bg (Tier A on NSH / Tier B on Blood UI) + all 4 themes + floating dock + Android mini-player + Now Playing + whole-word lyrics + queue + verified 200% boost & GR indicator.
- **Milestone B (Provider Viability):** Verified sign-in + Brand Accounts + catalog/search + authorized playback + sustained playback past 1 MiB + seek/cancel + honest access-denial/expired-session states.

### P3 — Feature Completion (Months 2–4)
Parallel screen/feature workers (all consuming frozen `ui/` components): Home & Explore (adaptive grids + `Show all`), Search (IME-safe, 180 ms debounce), Library & Local Folders (durable SAF), Offline Downloads (`.part` resume + quota + tags), Multi-source Lyrics (YTM → LRCLIB → Better Lyrics), SponsorBlock (Undo skip) & RYD, Account/Settings/Integrations, **TUI** (commands, chords, F1 help, F12 redacted logs), Android Media3 lifecycle hardening, `raagd` recovery & perf.

### P4 — Extended Features & Remaining Clients
Minimal anonymous-only music-video Watch (`VideoPresentationLease`, Media3 Android / opt-in `libmpv` desktop), captions & chapters, OPML/NewPipe import preview, ListenBrainz/Last.fm/Discord RPC, Ed25519 signed updater, thin CLI (`--show-source`, `-i <json>`, `probe`), per-OS Blood UI graduation checks.

### P5 — Release Hardening & Canary
TLS negative-cert re-run, auth isolation audit, DB interrupted-write recovery, physical Android 2-week soak (monitor `android:process=":core"` threshold), 14 golden visual scenes, cold-start/thermal/a11y verification, nightly 3-video canary CI, signed packaging.
