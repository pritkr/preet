package dev.preet.music.core

/**
 * Frozen Android packaging contract for Preet (`dev.preet.music`).
 *
 * Documents and programmatically validates:
 * - Host app ID & library namespace parity
 * - `minSdk >= 28` and `arm64-v8a`-only ABI policy (Blood v0.0.22 waiver)
 * - Exact JNI symbol exports implemented in `src/main/cpp/preet_jni.c`
 * - Media3 foreground playback service requirements
 * - Storage Access Framework (SAF) persistence & sidecar `.lrc` rules
 *
 * Dependency-free so host unit tests can validate packaging invariants without an emulator.
 */
object PreetPackagingContract {
    const val HOST_APP_ID: String = "dev.preet.music"
    const val LIBRARY_NAMESPACE: String = "dev.preet.music.core"
    const val MIN_SDK: Int = 28
    const val COMPILE_SDK: Int = 36
    const val ABI_VERSION: Int = PreetCoreBridge.ABI_VERSION
    const val USE_LEGACY_PACKAGING: Boolean = false

    val REQUIRED_ABIS: List<String> = listOf("arm64-v8a")
    val FORBIDDEN_ABIS: Set<String> = setOf("armeabi-v7a", "x86", "x86_64")
    val NATIVE_LIBRARIES: List<String> = listOf("libpreet_core.so", "libpreet_jni.so")

    /** Exact JNI symbol names exported by `src/main/cpp/preet_jni.c`. */
    val REQUIRED_CORE_JNI_SYMBOLS: List<String> = listOf(
        "Java_dev_preet_music_core_PreetCoreBridge_preetAbiVersion",
        "Java_dev_preet_music_core_PreetCoreBridge_preetCreate",
        "Java_dev_preet_music_core_PreetCoreBridge_preetSubmit",
        "Java_dev_preet_music_core_PreetCoreBridge_preetPoll",
        "Java_dev_preet_music_core_PreetCoreBridge_preetResourceRead",
        "Java_dev_preet_music_core_PreetCoreBridge_preetCancel",
        "Java_dev_preet_music_core_PreetCoreBridge_preetShutdown",
        "Java_dev_preet_music_core_PreetCoreBridge_preetDestroy",
    )

    val REQUIRED_DSP_JNI_SYMBOLS: List<String> = listOf(
        "Java_dev_preet_music_core_PreetDspAudioProcessor_nativeCreate",
        "Java_dev_preet_music_core_PreetDspAudioProcessor_nativeProcessInterleavedF32",
        "Java_dev_preet_music_core_PreetDspAudioProcessor_nativeSetEqBands",
        "Java_dev_preet_music_core_PreetDspAudioProcessor_nativeReset",
        "Java_dev_preet_music_core_PreetDspAudioProcessor_nativeDestroy",
    )

    val ALL_REQUIRED_JNI_SYMBOLS: List<String> =
        REQUIRED_CORE_JNI_SYMBOLS + REQUIRED_DSP_JNI_SYMBOLS

    /** Media3 foreground playback service contract owned by the Android host app. */
    object Media3ForegroundService {
        const val FOREGROUND_SERVICE_TYPE: String = "mediaPlayback"
        const val CLAMP_BEFORE_UNMUTE: Boolean = true
        const val UNITY_GAIN: Float = PreetDspAudioProcessor.UNITY_GAIN
        const val MAX_BOOST_GAIN: Float = PreetDspAudioProcessor.MAX_BOOST_GAIN
        const val DUCK_GAIN_FACTOR: Float = Media3LifecycleBridge.DUCK_GAIN_FACTOR

        val REQUIRED_HOST_PERMISSIONS: List<String> = listOf(
            "android.permission.INTERNET",
            "android.permission.FOREGROUND_SERVICE",
            "android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK",
        )
    }

    /** Storage Access Framework (SAF) local folder contract (N31). */
    object SafContract {
        const val ALLOWED_TREE_SCHEME: String = "content://"
        const val PRESERVE_DB_ROWS_ON_REVOKE: Boolean = true
        const val SIDECAR_LYRICS_EXTENSION: String = ".lrc"
    }

    data class ValidationReport(
        val ok: Boolean,
        val violations: List<String>,
    )

    /**
     * Validates packaging metadata against Preet's locked Android contract.
     */
    fun validate(
        hostAppId: String,
        libraryNamespace: String,
        minSdk: Int,
        abiFilters: Collection<String>,
        exportedJniSymbols: Set<String> = ALL_REQUIRED_JNI_SYMBOLS.toSet(),
    ): ValidationReport {
        val violations = mutableListOf<String>()

        if (hostAppId != HOST_APP_ID) {
            violations += "hostAppId mismatch: expected $HOST_APP_ID, got $hostAppId"
        }
        if (libraryNamespace != LIBRARY_NAMESPACE) {
            violations += "libraryNamespace mismatch: expected $LIBRARY_NAMESPACE, got $libraryNamespace"
        }
        if (minSdk < MIN_SDK) {
            violations += "minSdk must be >= $MIN_SDK, got $minSdk"
        }
        if (!abiFilters.containsAll(REQUIRED_ABIS)) {
            violations += "missing required ABI filter(s): ${REQUIRED_ABIS - abiFilters.toSet()}"
        }
        val forbiddenPresent = abiFilters.intersect(FORBIDDEN_ABIS)
        if (forbiddenPresent.isNotEmpty()) {
            violations += "forbidden ABI filter(s) present: $forbiddenPresent"
        }
        val missingJni = ALL_REQUIRED_JNI_SYMBOLS.filterNot { exportedJniSymbols.contains(it) }
        if (missingJni.isNotEmpty()) {
            violations += "missing required JNI symbol(s): $missingJni"
        }

        return ValidationReport(ok = violations.isEmpty(), violations = violations)
    }
}
