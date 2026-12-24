# AGENTS.md — Geet

**Geet** is a slim, low-complexity, ultra-polished YouTube Music + minimal YouTube client built **Blood-first** (`anomalyco/blood`, pinned `toolchain: "0.0.21"`) across a single shared headless core, desktop daemon (`geetd` / `raagd` in docs), NSH desktop & Android (`arm64-v8a`, `minSdk 28`+), graduating Blood UI (`pkg/ui`), `youtui`-inspired TUI, and thin CLI.

## Source of Truth (Read First)
- [docs/architecture_and_build_plan.md](docs/architecture_and_build_plan.md) — **Locked consensus architecture** (Neon low × Astra low, 3 debate rounds), Blood `service`/`needs`/`fails` boundaries, 7 `Raag` auth bug fixes, fail-closed TLS gate, `0–200%` 4× oversampled `−1.0 dBTP` limiter, **Astra's complete anti-slop visual / `Kawarp` / frosted-glass / whole-word Devanagari-safe lyrics / TUI design system**, Tier A→E rendering ladder, and disjoint-ownership P0–P5 parallel build plan.
- [docs/research_report.md](docs/research_report.md) — **15/15 verified research reports** covering `Raag` (`/Users/aashishpandey/Desktop/coding/Raag`, read-only reference), `anomalyco/blood` `v0.0.19`–`v0.0.21`, `nsh` `0.10.0`/`0.11.0`, `ytm-rs`/Aeri, `youtui`, 2025–2026 YT/YTM clients, and YouTube anti-bot/PO-token/SABR reality.

## Non-Negotiable Principles
- **App name:** **Geet** (use `geet` / `geetd` / `geet-core` / `dev.geet.music` for new package/binary/app IDs; older docs may say `raag-slim` / `raagd`).
- **Keep complexity low.** Build the smallest clean, maintainable implementation that honors the locked architecture. Zero bloat, zero dead scaffolding, zero speculative abstractions.
- **No forbidden deps:** ZERO `yt-dlp`, Piped/Invidious, `rustypipe`, or `ytmapi-rs`.
- **Blood conventions:** Use `workspace.blood`, `package.blood` (`toolchain: "0.0.21"`), and `.blood` source extensions (never `blood.toml` / `.bl`).
- **Highest quality, zero slop:**
  - Zero raw color literals in screens/controls; semantic tokens only.
  - Zero opacity-faded or blurred lyrics; solid 100%-opacity `InkRamp` (≥4.5:1 worst-case).
  - Zero `lit_chars`; use `active_word` / `lit_words` for Devanagari/Indic shaping safety.
  - Zero blur inside virtual lists / track rows / album tiles.
  - Zero runtime traps on untrusted HTTP/JSON/IPC input — return typed `fails` rows.
  - Zero secrets on wire/logs (cookies, `SAPISID`, PO tokens, signed URLs).
  - Audio RT callback: 0 alloc, 0 lock, 0 log, 0 IPC.
- **Never modify `/Users/aashishpandey/Desktop/coding/Raag`** — it is strictly a read-only reference.
- **JS/Python tooling:** Use `bun`/`bunx` (never `npm`/`npx`/`yarn`/`pnpm`) and `uv` for Python.

## Orchestration & Parallel Agent Allocation
- **Orchestrator:** **Helium** (main thread). Owns contract freezes (`packages/contract/`, `proto/`), integration gates, code review, and keeping complexity low.
- **3–4 parallel Helium subagents** (sensitive / critical / tricky parts):
  - Security & TLS negative-cert gate (`BloodTls` vs `PlatformTls`), RFC 6265 `CookieStore`, secret redaction, Brand Accounts, `AuthMode` isolation.
  - QuickJS-NG C-FFI solver (`solver_ffi/`) & InnerTube `StreamSource` / `DirectRange` / `SabrUmp` & `PoTokenProvider`.
  - RT-safe 4× oversampled `−1.0 dBTP` monotonic-deque limiter (`audio_rt/`) & Android `arm64-v8a` API 28+ `.aar` / thin Kotlin host.
  - Daemon concurrency/recovery (`geetd`) & `packages/contract/` frozen boundary.
- **8–10 parallel DeepSeek agents** (disjoint-ownership implementation via OpenCode `swarm-scout`/`swarm-worker`):
  - Catalog parsers, tolerant JSON crawler, `bsqlite` schema, lyrics pipeline, SponsorBlock, RYD, OPML/NewPipe import, offline `.part` downloads, local folders, integrations (ListenBrainz/Last.fm/Discord RPC), palette math, theme loader, UI components matching Astra's spec, TUI, CLI, and unit/fixture tests.
- **Astra low (`openai/gpt-6.3-astra#low`):** Consult for any decent-sized or new UI/UX design, layout, shader, glass, motion, or visual polish decision not already fully specified in `docs/architecture_and_build_plan.md`.
- **Neon low (`google-agy-acp/gemini-4-neon-low`):** Consult for any major systems/protocol/architecture trade-off not already settled in `docs/architecture_and_build_plan.md`.

## Delivery Discipline
- Every worker owns **disjoint files/packages** and reports: owned files, implemented behavior, contract consumed, tests executed, measured results, remaining risks.
- **"Implemented" and "verified" are separate statuses.** Run real checks/tests before moving to the next phase gate.
