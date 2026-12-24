# Preet Android Core (`preet-core.aar`)

Thin Android packaging and host bridge for **`dev.preet.music`**, wrapping the Blood-compiled **`libpreet_core.so`** (`packages/runtime/src/android_exports.blood`) and the native `boost_limiter.c` DSP shim.

## Locked Target Matrix (Consensus Waiver)
- **App ID:** `dev.preet.music` (library namespace: `dev.preet.music.core`)
- **ABI:** **`arm64-v8a` only** (Blood `v0.0.21` emits `cdylib` only on Android; no `armeabi-v7a`, no `android-x64`).
- **Minimum SDK:** **`minSdk 28`** (Android 9 / API 28+).
- **Artifact:** Local **`preet-core.aar`** containing `jni/arm64-v8a/libpreet_core.so` (and the thin JNI wrapper for `PreetCoreBridge` + `boost_limiter.c`).
- **Zero duplicated business logic in Kotlin:** Playback state, queue, catalog, auth, lyrics, and IPC rules stay in Blood core.

## Local Toolchain & NDK
- Set `ANDROID_HOME` and `ANDROID_NDK_HOME` (this workspace uses NDK `30.0.16248370` at `$ANDROID_HOME/ndk/30.0.16248370`).
- Verify Blood `0.0.21` exports match `packages/runtime/preet_core_abi.h`:
  - `preet_abi_version`
  - `preet_create`
  - `preet_submit`
  - `preet_poll`
  - `preet_resource_read`
  - `preet_cancel`
  - `preet_shutdown`
  - `preet_destroy`
- Build `libpreet_core.so` for `aarch64-linux-android28`, stage it into `preet-core/src/main/jniLibs/arm64-v8a/libpreet_core.so`, and run:
  ```bash
  gradle :preet-core:assembleRelease
  ```
  (Outputs `preet-core/build/outputs/aar/preet-core-release.aar`, packaged as `preet-core.aar` for NSH Android.)

## Audio Path — Media3 `AudioProcessor` Hook
- `PreetDspAudioProcessor` implements the Media3-style PCM processing contract for the 0–200% (`0.0–2.0`, +6.02 dB) volume boost path.
- Preallocates its direct/heap scratch buffer in `onConfigure()` (no allocations inside `queueInput()`).
- Passes the target boost gain via `AtomicInteger` (IEEE-754 float bits via `Float.floatToRawIntBits`) with zero mutexes, locks, or logs on the audio thread.
- Delegates all 4× polyphase FIR oversampled true-peak limiting (−1.0 dBTP ceiling, `0.89125094`, 5 ms monotonic-deque lookahead) to native `packages/audio_rt/boost_limiter.c`.
- On audio route/device switch: pause, clamp boost back to `1.0`, reset limiter delay line, then unmute.
- If the backend is non-PCM or native limiter is unavailable, honestly cap volume at `1.0` (100%).

## Process Isolation Escalation Threshold
- By default, `libpreet_core.so` runs **in-process** inside the NSH Android APK.
- Escalate the core runtime to an isolated **`android:process=":core"`** service **only** if a 2-week physical `arm64-v8a` device soak exceeds either threshold:
  - **≥ 1 Blood runtime trap per 50 hours**, OR
  - **> 2% crash-free session drop**.
