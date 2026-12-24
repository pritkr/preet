# Preet

**A fast, quiet, native YouTube Music client — built to feel light on your machine and kind to your ears.**

Preet brings your YouTube Music library, local music folders, and synchronized lyrics together across **desktop**, **Android**, and the **terminal** — without a heavy browser wrapper or background bloat.

> **Status:** Active development. The shared core, audio limiter, security layer, and protocol are built and verified; packaged desktop installers, Android `.aar` builds, and live visual QA on hardware are in progress. See [phase status](docs/phase_status.md) for exact details.

---

## Why Preet feels different

- **Built native with Blood** — Preet's shared core is written in [Blood](https://github.com/anomalyco/blood), a lean native systems language with explicit safety and error boundaries. Paired with tiny C and Rust platform bridges, you get one consistent music engine across every client — no Electron, no duplicated logic, and fast cold starts.
- **Safe 0–200% volume boost** — A real-time, 4× oversampled peak limiter capped at `−1.0 dBTP` lets you boost quiet tracks without harsh clipping. Switching headphones or speakers automatically resets unsafe boost back to `100%` before unmuting.
- **Lyrics built for real readability** — Synchronized sidecar and provider lyrics render with solid, high-contrast ink (no blurry or faded text) and whole-word highlighting that keeps **Devanagari and Indic scripts** properly shaped.
- **Calm, adaptable design** — Four curated themes (**Studio**, **Paper**, **Nocturne**, and **Sleeve**) plus community palettes. Subtle artwork-reactive backdrops and frosted chrome automatically simplify on older GPUs, reduced-motion settings, or battery saver.
- **Local folders & dependable offline listening** — Point Preet at your local music folders (with automatic sibling `.lrc` lyric pickup). Explicitly downloaded tracks stay safe — they are never silently evicted to make room for cache, and interrupted downloads resume cleanly.
- **Privacy without clutter** — Strict fail-closed TLS, encrypted OS credential storage, separate anonymous vs. signed-in modes, and zero secrets in logs or IPC. No third-party trackers or presence integrations (**no ListenBrainz, Last.fm, or Discord RPC**).
- **Updates that never cut off a song** — Signed updates download and verify quietly in the background, offer a subtle *Restart to update* button, and roll back automatically if a new version fails its offline startup health check.

---

## One core, four ways to listen

| Client | Experience |
|---|---|
| **Desktop** | Adaptive artwork backdrop, floating playback dock, mini-player, full lyrics, and keyboard-first navigation (`1440×900`, `1024×700`, `800×600`). |
| **Android** | `arm64-v8a` (Android 9+), native Media3 playback, DSP boost limiter, mini-player, and local folder support. |
| **Terminal (TUI)** | Fast keyboard-driven layout with chord shortcuts and compact album art. |
| **CLI (`preet`)** | Lightweight scriptable control with structured JSON output and clean exit codes. |

---

## Built with simplicity in mind

- **No forbidden wrappers** — does not depend on `yt-dlp`, Piped, Invidious, `rustypipe`, or `ytmapi-rs`.
- **Blood-first architecture** — strict separation between audio, network, storage, and UI means a network hiccup never freezes playback, and the real-time audio path never allocates memory, takes locks, logs, or does IPC.
- **Strict verification** — TLS rejection, zero-allocation audio callbacks, contrast ratios, secret redaction, and excluded-integration guards are continuously verified.

---

## For contributors

If you're exploring the repository:

- [Architecture & Build Plan](docs/architecture_and_build_plan.md) — design system, audio pipeline, and security boundaries
- [P2–P4 Consensus Plan](docs/p2_p3_p4_consensus_plan.md) — locked milestones and engineering budgets
- [Phase Status](docs/phase_status.md) — truthful breakdown of what is implemented vs. unit, runtime, and visually verified
- [Visual QA Checklist](docs/visual_qa_checklist.md) — layout, theme, typography, and motion acceptance checks

### Quick check

Requires [Blood `v0.0.22`](https://github.com/anomalyco/blood/releases/tag/v0.0.22), [Bun](https://bun.sh), and a C compiler (`clang` or `gcc`):

```bash
blood check && blood lint && blood test --all-reaching
bun test tools/
```

---

*Preet is an independent, unofficial client and is not affiliated with YouTube or Google.*
