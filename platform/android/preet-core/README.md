# preet-core — Preet Android Core (`preet-core.aar`)

Thin Android packaging for **Preet** (`dev.preet.music`): the library module
`dev.preet.music.core` wraps the native runtime (`libpreet_core.so`) behind
`PreetCoreBridge` and the 0–200% volume-boost PCM processor
`PreetDspAudioProcessor`, both bound by JNI from `src/main/cpp/preet_jni.c`.

## Locked Constraints

| Constraint | Value |
|---|---|
| Library namespace | `dev.preet.music.core` |
| Host app ID | `dev.preet.music` |
| ABI | **`arm64-v8a` only** (`abiFilters += "arm64-v8a"`; no `armeabi-v7a`, no `x86_64`) |
| `minSdk` | **28** (Android 9 / API 28+) |
| `compileSdk` | **36** |
| Java / Kotlin target | 17 |
| Forbidden deps | Zero `yt-dlp`, Piped, Invidious, `rustypipe`, `ytmapi-rs` |
| N40 excluded integrations | Zero ListenBrainz, Last.fm, or Discord RPC |
| Manifest | Zero permissions, zero components/services (minimal library manifest) |
| JNI surface | `PreetCoreBridge` (8 `preet_*` externals) + `PreetDspAudioProcessor` (4 native limiter calls) |

`consumer-rules.pro` keeps `PreetCoreBridge`, `PreetCoreBridge$Handle`,
`PreetDspAudioProcessor`, its `Companion`/`PcmFormat` nested types, and all
`native` (`external`) methods intact for a consuming app's R8/ProGuard pass.

## Build Command

Release AAR build (from the repository root, when `:preet-core` is included
from a parent Gradle build):

```bash
gradle :preet-core:assembleRelease
```

Expected output:
`platform/android/preet-core/build/outputs/aar/preet-core-release.aar`
(containing `jni/arm64-v8a/libpreet_core.so` and `libpreet_jni.so`).

> Note: this directory currently carries its own `settings.gradle.kts` with
> `rootProject.name = "preet-core"`. If you invoke Gradle **standalone** in this
> directory (no parent `settings.gradle.kts` that includes `:preet-core`), the
> project path is the root project, so the operator is `:assembleRelease`
> (`gradle :assembleRelease` in `platform/android/preet-core`). The
> `:preet-core:assembleRelease` form applies once a parent settings file
> includes this directory as `:preet-core`.

## Prerequisites & Current Blockers on This Machine

Honest status — **no `.aar` has been assembled yet**; this machine cannot run
the build as checked in without unblocking the items below. Nothing was
installed to test.

Present and verified on this machine:
- Standalone Gradle `9.8.2` (`~/.local/opt/gradle-9.8.2/bin/gradle`)
- JDK `21` (Temurin 21.0.13) at `JAVA_HOME`
- Android SDK at `$ANDROID_HOME` (`~/Library/Android/sdk`), platforms
  `android-36` / `android-37.x`, build-tools `36.1.0` / `37.0.0`
- NDK `30.0.16248370` at `$ANDROID_NDK_HOME` with
  `toolchains/llvm/prebuilt/darwin-x86_64/bin/aarch64-linux-android28-clang`
- `cmake` and `ninja` on `PATH`
- Blood CLI `0.0.22`

Blockers (not fixed here — outside this task's owned files):
1. **No Gradle wrapper in the repo** — no `gradlew`, no
   `gradle/wrapper/gradle-wrapper.properties`. Only the host-installed
   Gradle 9.8.2 is available.
2. **Android Gradle Plugin / Kotlin Gradle plugin cannot resolve** —
   `build.gradle.kts` requests `com.android.library` and
   `org.jetbrains.kotlin.android` with **no version**, and
   `settings.gradle.kts` declares no plugin versions. Offline check
   (`gradle --offline --no-daemon tasks`) fails at `build.gradle.kts:1`:
   `Plugin [id: 'com.android.library'] was not found... plugin dependency must
   include a version number`. AGP is also not present in `~/.gradle/caches`,
   so a network-enabled plugin resolution (or local Maven mirror) is required.
3. **No `libpreet_core.so` anywhere in the repo** —
   `src/main/jniLibs/` does not exist. `CMakeLists.txt` still configures
   `preet_jni` against `packages/audio_rt/boost_limiter.c` and
   `packages/runtime/preet_host_registry.c`, but it needs the Blood-emitted
   `arm64-v8a` `cdylib` staged at
   `src/main/jniLibs/arm64-v8a/libpreet_core.so` for the `preet_*` symbols.
4. **Media3 dependency not wired** — `build.gradle.kts` has an empty
   `dependencies` block (comment placeholder only), and no `androidx.media3`
   artifacts exist in `~/.gradle/caches`. `PreetDspAudioProcessor` is
   currently a standalone Media3-shaped contract, not a subclass of
   `androidx.media3.common.audio.AudioProcessor`.
5. **No `kotlinc` standalone binary** — Kotlin compilation relies on the
   Gradle Kotlin plugin (blocked by item 2).
6. **No real-device/emulator load test** — `PreetCoreBridge.ensureLoaded()`
   loading `libpreet_core` + `libpreet_jni` on an `arm64-v8a` API 28+ device
   has not been run.

Relevant environment variables used by the build:
`ANDROID_HOME`, `ANDROID_NDK_HOME`, `JAVA_HOME` (all already set on this
machine).