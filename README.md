# Preet

Preet is a lightweight, fast YouTube Music and local music client built around a single shared daemon (`preetd`) and slim native interfaces for desktop, terminal, command line, and Android.

## Highlights

- **Shared background playback (`preetd`)** — One local playback daemon keeps your queue, playback position, settings, and offline library in sync across the desktop app, terminal UI, and CLI.
- **0–200% safe volume boost** — A built-in 4× oversampled `−1.0 dBTP` true-peak limiter lets you boost quiet tracks up to 200% without clipping.
- **Clean, readable lyrics** — Synchronized lyrics with whole-word highlighting designed to preserve Indic/Devanagari and RTL text shaping, rendered at full opacity with high contrast.
- **Local folders & offline playback** — Play local audio libraries alongside streaming tracks, resume interrupted downloads safely, and import subscriptions from OPML or NewPipe exports with preview-before-apply deduplication.
- **Optional Video Watch** — Open a single video view on demand while keeping audio playback unified.
- **Privacy & security by default** — Fail-closed TLS verification, OS keychain/credential-vault seams with zero plaintext fallback, and automatic secret redaction in logs and CLI output.

## Quick Start

### Prerequisites

- Blood `0.0.22` (`blood`)
- `clang` / `gcc`, `libsqlite3`, `libcurl`, and `openssl`
- Rust (`cargo`) for the desktop NSH bridge
- [Bun](https://bun.sh) for verification and packaging scripts

### Build `preetd` and `preet`

```bash
blood build apps/preetd/src/main.blood -o preetd
blood build apps/preet/src/main.blood -o preet
```

Or using workspace entrypoints:

```bash
blood build preetd_app.main -o preetd
blood build preet_app.main -o preet
```

### Basic CLI Usage

```bash
preet status
preet play
preet pause
preet seek 42000
preet volume 150
preet queue list
preet theme list
preet import --preview subscriptions.opml
preet update status
```

Pass `--json` to any CLI command for stable machine-readable output (`"schema_version": 1`).

## Packaging (Linux)

Desktop entry and user service files are provided under `packaging/`:

- `packaging/preet.desktop` — FreeDesktop application entry
- `packaging/preetd.service` — `systemd --user` service unit for `preetd`

## Status

Preet is preparing for **`v0.1.0-alpha`**. Core playback, multi-client daemon IPC, storage, themes, lyrics, CLI/TUI, and signed update verification are implemented and verified on Linux `x86_64`. See [`docs/phase_status.md`](docs/phase_status.md) for the full verification matrix and platform notes (Android, macOS, Windows, and GPU visual QA).
