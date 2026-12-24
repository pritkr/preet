# Preet — Locked P2, P3 & P4 Consensus Plan (Astra low × Neon low)

**Status:** **LOCKED CONSENSUS** — 3 adversarial rounds, **`DISPUTES_REMAINING: 0`**  
**Participants:** Astra low (`openai/gpt-6.3-astra#low`, design/UX/motion/a11y/product) × Neon low (`google-agy-acp/gemini-4-neon-low`, architecture/security/ABI/perf/reliability)  
**Baseline:** 34 Blood `v0.0.22` packages in [workspace.blood](file:///Users/aashishpandey/Desktop/coding/Geet/workspace.blood) (`blood check`: `ok: check`, `blood lint`: 0 warnings / 0 errors, `blood test --all-reaching`: `312/312 passed`).  
**Permanent Exclusions:** **ListenBrainz, Last.fm, and Discord RPC** are removed and strictly excluded across all phases (enforced by CI/workspace regression guard `N40`).

---

## 1. Execution Graph & Phase Split

```text
[P2-0: Hygiene + Wire Fix + Shared Contracts]  (Immediate Blocker)
  ├── Root 34-package gate green (DONE: 312/312 passed)
  ├── Consolidate/delete duplicate packages/services/src/cookies.blood
  │   (single canonical RFC 6265 CookieStore in packages/services/http)
  ├── Fix DS2 space-tokenization bug in apps/preetd & packages/daemon_host
  │   (transitional length-prefixed JSON [u32_be len][payload]; Protobuf v3 permanent in P2-B/P3+)
  └── Freeze transport-independent contracts, byte-budgeted pagination & resource revisions

        │
        ├── P2-A (Local & Audio Flagship — zero YouTube/network volatility)
        │     ├── Live NSH desktop window + Android arm64-v8a host (minSdk 28+)
        │     ├── Desktop miniaudio SPSC RT shim + boost_limiter.c (0 alloc/lock/log/IPC)
        │     ├── Android libpreet_core.so + preet-core.aar + Media3 ExoPlayer + Mini-player
        │     ├── preetd poll() multi-client loop + single-owner SQLite WAL actor
        │     ├── Minimal local file/folder picker + queue + sidecar whole-word lyrics
        │     ├── Studio / Paper / Nocturne / Sleeve + ambient tiers E → A + frosted chrome
        │     └── Verified 0–200% PCM boost, real gain-reduction indicator, clamp-before-unmute
        │
        ├── P2-B (Provider Viability — concurrent with P2-A)
        │     ├── Live service Http (PlatformTls prod; BloodTls gated until 9/9 neg-cert)
        │     ├── Negative-cert harness (fixtures #1–#8, #10) + explicit redirect stripping
        │     ├── Encrypted OS Vault (macOS Keychain, Android Keystore, Linux libsecret)
        │     ├── QuickJS-NG static link (16 MiB, 512 KiB stack, 250 ms abort) + PoTokenProvider
        │     ├── DirectRange + SabrUmp live playback (>1 MiB, seek, cancel, next track)
        │     └── Brand Accounts + AnonymousOnly isolation + negative journeys
        │           └── === P2 EXIT GATE (P2-A + P2-B both verified) ===
        │
        ├── P3 (Complete Daily Driver — parallel tracks after P2-A/B contracts)
        │     ├── Home & Explore (adaptive grids, Show all, scroll restore, partial failure)
        │     ├── Search & IME (180ms debounce, suppress during composition, rev cancel)
        │     ├── Library & Local Folders (Albums | Artists | Tracks | Folders, durable SAF)
        │     ├── Offline Downloads (Active/Available, .part resume, Explicit vs Ephemeral pools)
        │     ├── Queue Drawer (380–420dp desktop / sheet Android, drag + keyboard, undo)
        │     ├── Lyrics completion (YTM → LRCLIB → Better Lyrics, 5s scroll suspend)
        │     ├── Settings & Brand Accounts (Appearance/Playback/Library/Account/Privacy/A11y/Updates)
        │     ├── SponsorBlock (opt-in, Off/Ask/Auto-skip, Undo) + RYD (opt-in, "Estimated dislikes")
        │     ├── TUI (120×38, 4 Hz local half-block art playing / 0 paused, 900ms chords, F1/F12)
        │     └── Android lifecycle & daemon recovery (screen off, BT/headphone route, focus loss)
        │           └── === P3 EXIT GATE ===
        │
        └── P4 (Extended Features, Smooth Auto-Update & OS Graduation)
              ├── Music-video Watch (strictly AnonymousOnly, VideoPresentationLease, captions/chapters)
              ├── OPML / NewPipe import preview (Choose → Parse → Preview → Confirm → Commit → Summary)
              ├── Rex-style Smooth Ed25519 Auto-Update (background staging, atomic swap, WAL handoff, rollback)
              ├── Thin CLI polish (--show-source, -i <json>, probe, versioned JSON + exit codes)
              └── Per-OS Blood UI graduation (macOS, Linux, Windows independent — 10 gates each;
                  Windows Named Pipe \\.\pipe\preetd-<sid> deferred to P4 Windows graduation;
                  Android stays on NSH/native host)
                    └── === P4 EXIT GATE ===
```

---

## 2. Locked Technical Resolutions

### 2.1 Wire Format, Framing & Resource Isolation
- **P2-0 transition:** Length-prefixed UTF-8 JSON (`[u32_be length][payload]`) immediately fixes DS2's space-splitting bug with zero codegen blockers.
- **P2-B / P3+ permanent format:** Length-prefixed **Protobuf v3** (`proto/`, `[u32_be length][proto_bytes]`), negotiated via versioned handshake `(protocol_major, protocol_minor)`.
- **Frame cap & pagination:** `MAX_CONTROL_FRAME_BYTES = 1 MiB` (`1_048_576` bytes, matching existing `daemon` codec tests). Byte-budgeted cursor pagination keeps queue/catalog/library pages `< 256 KiB`. Lyrics and artwork transfer via **separate out-of-band resource reads** so large assets never block `Pause`/`Seek`/`Stop`.
- **Backpressure & coalescing (`N39`):** Per-client outbound UDS queue caps at **`4 MiB`**. Transient events coalesce by `(event_kind, resource_or_playback_generation)`; semantic mutations/acks stay ordered. On overflow, disconnect and resync cleanly.

### 2.2 Playback Anchors, Audio Safety & Visual Budgets
- **Anchor cadence:** Default **`≤ 2 Hz`** for non-GPU clients; GPU clients negotiate **`4 Hz`** (`250 ms`) while playing (`0 Hz` paused) + immediate push on play/pause/seek/rate/buffering/generation/output-switch/end-of-track. Exact payload:
  ```text
  { playback_generation, sequence, presentation_position_ms, monotonic_reference_ns, effective_rate, playback_state }
  ```
- **Lyric timing target:** `≤ 50 ms` p95 word-boundary error during uninterrupted local playback; whole-word Devanagari/Indic shaping with solid `InkRamp` (`≥ 4.5:1` on composited backdrop, including crossfade midpoint).
- **Audio boost safety:** Continuous `0–200%` PCM boost with `4×` oversampled `−1.0 dBTP` limiter (explicit measurement tolerance documented), `100%` detent + keyboard reset, real gain-reduction indicator. **Clamp to `≤ 100%` *before* unmute** on every output switch; persist boost opt-in per `(device_id, device_name_hash)`.
- **Kawarp & Glass GPU / VRAM budget (hard ceilings, measured on hardware):**

| Metric | Desktop | Android |
|---|---:|---:|
| Foreground UI | 60 Hz | 60 Hz |
| Tier A ambient ceiling | ≤ 30 Hz | ≤ 30 Hz |
| Ambient GPU p95 | ≤ 1.5 ms | ≤ 2.5 ms |
| Tier B immersive / browsing | ≤ 12 Hz / ≤ 6 Hz | ≤ 12 Hz / ≤ 6 Hz |
| Paused / hidden / active video | 0 Hz | 0 Hz |
| Battery saver | Static C/D/E | Static C/D/E |
| Ambient + frost texture VRAM ceiling | 32 MiB | 16 MiB |

- **Palette determinism:** Off-thread extraction on `≤ 128×128` downsampled artwork; cache key = `(content_digest, algo_version, theme, appearance)` — never signed URLs.

### 2.3 Offline Storage Retention & `.part` Safety
- **Two strict pools in `bsqlite`:**
  1. **Explicitly Retained (pinned offline downloads):** **NEVER** silently LRU-evicted. Overflow returns `StorageError.QuotaExceeded(needed_bytes, available_bytes)` for UI prompt.
  2. **Ephemeral Cache (stream segments, artwork, lyrics):** Strict LRU eviction within `max_cache_bytes`.
- **Orphan `.part` sweep:** **Paused/interrupted `.part` files referenced in `bsqlite` survive the 24h sweep indefinitely.** Startup sweep deletes only *unreferenced* orphaned `.part` files older than 24h.
- **Safe resume (`N32`):** Validate `(track_id, itag, expected_bytes, etag_or_last_modified)` and returned range boundaries before appending; missing/contradictory validators trigger a clean restart from byte 0.

### 2.4 P4 — Rex-Style Smooth Auto-Update Architecture & UX
- **Experience principle:** The ideal successful update produces **one subtle optional action: `Restart to update`**. Zero startup splashes, blocking dialogs, percentage toasts, forced countdowns, or mid-song restarts.
- **Orthogonal settings:**
  ```text
  update_channel: "stable" | "nightly"   (default: "stable")
  update_policy:  "auto" | "manual-only" (default: "auto")
  ```
  Switching to `"manual-only"` preserves `update_channel` and produces **zero** scheduled background network requests.
- **Single owner (`preetd`):** `packages/services/updater` (guarded by `updater.lock`) owns background check (≤ every 6h over `PlatformTls` `AnonymousOnly`), download into `<data_dir>/updates/staging/`, pinned **Ed25519** detached signature + canonical manifest verification, **SHA-256** verification, and anti-downgrade (`version_code > current_version_code`). UI clients only observe typed states and send `CheckNow` / `ApplyOnRestart`.
- **Atomic swap & daemon continuity:**
  - **UI-only update (same `protocol_major`):** `preetd` keeps playing uninterrupted while the graphical client restarts.
  - **`preetd` or `protocol_major` update:** Graceful handoff — pause cleanly → flush `playback_snapshot` (`track_id`, `position_ms`, `queue_rev`, `was_playing`, `volume`, `lyrics_rev`, `theme`, `nav`) to SQLite WAL (zero credentials/signed URLs) → `PRAGMA wal_checkpoint(TRUNCATE)` → atomic swap (Linux `fsync` + `rename` + `.prev`; macOS `Preet.app` directory swap; Windows `preet.exe.prev` in P4 Windows graduation) → relaunch & restore snapshot before first paint.
- **Migration safety & offline rollback:**
  - All `bsqlite` migrations are **expand-only / backward-compatible for ≥ N−1 releases**, AND `preetd` creates `preet.db.pre-<version_code>.bak` via `sqlite3_backup` prior to any schema bump.
  - **5-second startup health probe** runs **100% offline** (UDS bind + `PRAGMA quick_check = ok` + `preet_host_registry` init — never fails due to missing network/provider).
  - On crash or probe failure (`attempts >= 2`): trusted rollback exception restores `*.prev`, records `blocked_version_code` (prevents infinite re-download loop), and shows one recovery notice (`"Preet returned to version X because the update couldn't start. Your library and queue are intact."` — only after verifying recovery).
- **Android boundary:** Play Store builds disable self-update. Sideloaded builds use identical Ed25519 + SHA-256 verification and hand off to `PackageInstaller` / `ACTION_INSTALL_PACKAGE`.

---

## 3. Locked Invariants (`N25–N40`)

| ID | Locked Invariant |
|---|---|
| **N25** | `preetd` revokes `VideoPresentationLease` on holder `conn_id` EOF/drop within 1 event-loop tick. |
| **N26** | Restore music on video close only if prior playback intent remains valid; any newer pause, stop, queue replacement, or session switch cancels restoration. |
| **N27** | Confirm previous video presentation actually relinquished audible output before granting a new lease; bound failure recovery; zero overlapping audio. Uncontrolled external players use a separate `"Open externally"` action. |
| **N28** | Captions include language, direction, and revision at document level (`(start_ms, end_ms, text)` on media clock). Chapters use unambiguous serialization keyed by `sha256(video_id + start_ms)` with deterministic duplicate-timestamp handling. |
| **N29** | SponsorBlock Undo suppresses `(video_id, segment_uuid)` scoped to `playback_generation`; explicit manual seek into a segment suppresses immediate repeat skipping. |
| **N30** | SponsorBlock & RYD are opt-in (`false` default), strictly `AnonymousOnly` HTTP (0 cookies/auth headers); SponsorBlock uses 4-char SHA-256 prefixes only. |
| **N31** | Android SAF checks `persistedUriPermissions`; marks `PermissionRevoked` without deleting DB metadata or playlists. |
| **N32** | `.part` resume validates `(track_id, itag, expected_bytes, etag_or_last_modified)` and returned range boundaries before appending; mismatch restarts cleanly from byte 0. |
| **N33** | OPML/NewPipe import uses immutable `import_plan_id` + `plan_hash` and single-transaction dedupe on `(source_kind, external_id)`. |
| **N34** | Core updater owns Ed25519/SHA-256/anti-downgrade/staging/rollback; 5s probe checks local readiness offline only; never rolls back for unavailable network services. |
| **N35** | CLI exit codes frozen (`0=ok`, `1=runtime/ipc`, `2=usage`, `3=auth`, `4=not_found`, `5=tls/security`); JSON emits `"schema_version": 1`. |
| **N36** | TUI router: `Global (unconditional only) → Modal/Dialog → SearchInput → ChordBuffer(900ms) → ActivePane`. Modal/focused input owns printable keys, IME composition, Enter, and Escape. |
| **N37** | Independent per-OS Blood UI graduation flag (`macos`, `linux`, `windows`), flipped only after passing all 10 native gates on real hardware (Tier B + C–E fallbacks sufficient; Tier A optional). |
| **N38** | `preetd` is sole desktop state owner with `(daemon_epoch, state_rev: u64)` so clients detect daemon restarts even when `state_rev` resets lower. |
| **N39** | Per-client outbound UDS cap `4 MiB`; coalesce transient events by `(event_kind, resource_or_playback_generation)`; preserve ordered mutations/acks; disconnect + resync on overflow. |
| **N40** | CI/workspace regression test rejects `listenbrainz`, `last.fm`, `lastfm`, `discord_rpc`, `discord-rpc` across workspace/code. |

---

## 4. Hard Stop Gates & Four Independent Statuses

Every phase records **four independent statuses** (a model test never satisfies #4):
1. **Implemented**
2. **Unit/contract verified**
3. **Runtime verified**
4. **Visually & interaction verified**

| Gate | Phase | Measurable Pass/Fail Threshold |
|---|---|---|
| **G0** | P2-0 | 34-pkg root gate pass; dup `cookies.blood` deleted; 0 excluded-feature refs (`N40`); length-prefixed framing passes literal spaces, Devanagari, fragmentation, truncation. |
| **G1** | P2-B | 9/9 neg-cert fixtures (`#1–#8, #10`) return `TlsRejected` w/ 0 bytes read; `https→http` rejected; cross-origin strips auth/cookies; 0 secret leaks. |
| **G2** | P2-B | QuickJS-NG real cipher/n-sig vectors pass; infinite loop aborts `≤ 300 ms`; `64 MiB` alloc returns `SolverError.Oom`. |
| **G3** | P2-A | 60s @ 200% gain: `−1.0 dBTP` target (tolerance documented), 0 underruns, 0 alloc/lock in `data_callback`, clamp-before-unmute on device switch; 4 clients survive 1 stalled drop; `SIGKILL` passes `PRAGMA quick_check = ok`. |
| **G4** | P2-A/B | Desktop + Android real-device renders (`1440×900`, `390×844`, all 4 themes, lyrics `≤ 50 ms` p95); `:preet-core:assembleRelease` (`arm64-v8a`, `minSdk 28`) builds `.aar`; OS vault round-trips cookies. |
| **G5** | P3 | `.part` resume survives kill & extended offline; retained downloads never auto-evicted; SponsorBlock/RYD send 0 cookies; IME/accessibility/RTL/200% text + TUI `120×38`/`80×24` keyboard-only flows + Android lifecycle recovery. |
| **G6** | P4 | `VideoPresentationLease` concurrent-client/crash/rotation tests; OPML/NewPipe malformed fuzz 0 traps; Rex-style updater passes tampered/bad-sig/offline-probe/rollback-after-migration/no-mid-song-restart/manual-only tests; 10-gate Blood UI OS graduation independently per OS. |
