package dev.preet.music.core

import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Android Media3 playback lifecycle coordinator for Preet P3.
 *
 * Responsibilities:
 * - Screen-off continuity tracking (foreground service wake state without stalling audio).
 * - Output-route transitions (BT / headphones / speaker / USB DAC): enforces clamp-before-unmute
 *   to unity (1.0f) on unknown or non-opted-in routes, and applies per-device opt-in ceilings
 *   up to 2.0f (200%) only after explicit user consent.
 * - Audio focus loss / duck / regain handling with safe limiter flush.
 * - Clean recovery/recreation of [PreetCoreBridge.Handle] when the native handle is closed.
 *
 * Invariants:
 * - Zero duplicated business logic in Kotlin; playback/queue state stays in `libpreet_core.so`.
 * - Zero secrets cross the JNI boundary or appear in logs.
 */
class Media3LifecycleBridge(
    private val dspProcessor: PreetDspAudioProcessor,
    private val handleFactory: () -> PreetCoreBridge.Handle? = { PreetCoreBridge.openHandle() },
) : AutoCloseable {

    enum class AudioFocusState {
        GAIN,
        LOSS_TRANSIENT,
        LOSS_TRANSIENT_CAN_DUCK,
        LOSS,
    }

    data class RouteTransition(
        val deviceId: String,
        val clampedBeforeUnmute: Boolean,
        val activeBoostGain: Float,
        val allowedMaxGain: Float,
    )

    data class NoisyTransition(
        val clampedToUnity: Boolean,
        val pausedPlayback: Boolean,
        val activeBoostGain: Float,
    )

    companion object {
        const val DUCK_GAIN_FACTOR: Float = 0.30f
        const val DEFAULT_DEVICE_ID: String = "default-speaker"
    }

    private val lock = Any()
    private val closed = AtomicBoolean(false)
    private val foregroundActive = AtomicBoolean(false)
    private val screenOffContinuity = AtomicBoolean(false)
    private val deviceBoostOptIn = ConcurrentHashMap<String, Boolean>()

    private var activeHandle: PreetCoreBridge.Handle? = null
    private var activeDeviceId: String = DEFAULT_DEVICE_ID
    private var preDuckBoostGain: Float = PreetDspAudioProcessor.UNITY_GAIN
    private var focusState: AudioFocusState = AudioFocusState.GAIN
    private var pausedForFocusLoss: Boolean = false
    private var pausedForTransientFocusLoss: Boolean = false
    private var pausedForNoisyOutput: Boolean = false

    fun isClosed(): Boolean = closed.get()

    fun getFocusState(): AudioFocusState = synchronized(lock) { focusState }

    /** Ensures an active native handle exists, recreating it if previously closed. */
    fun ensureHandle(): PreetCoreBridge.Handle? = synchronized(lock) {
        if (closed.get()) return@synchronized null
        val current = activeHandle
        if (current != null && !current.isClosed()) {
            return@synchronized current
        }
        val created = handleFactory()
        activeHandle = created
        created
    }

    /** Marks the Media3 foreground playback service active for screen-off continuity. */
    fun setForegroundPlaybackActive(active: Boolean) {
        if (closed.get()) {
            foregroundActive.set(false)
            screenOffContinuity.set(false)
            return
        }
        foregroundActive.set(active)
        if (!active) {
            screenOffContinuity.set(false)
        }
    }

    /** Records screen-off transition; continuity stays alive only while foreground service runs. */
    fun onScreenPowerChanged(screenOn: Boolean): Boolean {
        val continueInBackground = !screenOn && foregroundActive.get() && !closed.get()
        screenOffContinuity.set(continueInBackground)
        return continueInBackground
    }

    fun isScreenOffContinuityActive(): Boolean = screenOffContinuity.get()

    /** Records explicit per-device user opt-in for 100–200% boost. */
    fun setDeviceBoostOptIn(deviceId: String, optedIn: Boolean) {
        if (closed.get() || deviceId.isBlank()) return
        deviceBoostOptIn[deviceId] = optedIn
        synchronized(lock) {
            if (closed.get()) return@synchronized
            if (deviceId == activeDeviceId && !optedIn) {
                if (preDuckBoostGain > PreetDspAudioProcessor.UNITY_GAIN) {
                    preDuckBoostGain = PreetDspAudioProcessor.UNITY_GAIN
                }
                if (dspProcessor.getBoostGain() > PreetDspAudioProcessor.UNITY_GAIN) {
                    dspProcessor.setBoostGain(PreetDspAudioProcessor.UNITY_GAIN)
                }
            }
        }
    }

    fun maxGainForDevice(deviceId: String): Float =
        if (deviceId.isNotBlank() && deviceBoostOptIn[deviceId] == true) {
            PreetDspAudioProcessor.MAX_BOOST_GAIN
        } else {
            PreetDspAudioProcessor.UNITY_GAIN
        }

    /**
     * Handles BT/headphone/speaker output route changes with strict clamp-before-unmute:
     * flushes the native limiter and clamps gain to unity (1.0f) before audio resumes.
     */
    fun onOutputRouteChanged(newDeviceId: String): RouteTransition = synchronized(lock) {
        val normalizedId = if (newDeviceId.isBlank()) DEFAULT_DEVICE_ID else newDeviceId
        if (closed.get()) {
            return@synchronized RouteTransition(
                deviceId = normalizedId,
                clampedBeforeUnmute = true,
                activeBoostGain = PreetDspAudioProcessor.UNITY_GAIN,
                allowedMaxGain = PreetDspAudioProcessor.UNITY_GAIN,
            )
        }
        activeDeviceId = normalizedId
        dspProcessor.flush()
        preDuckBoostGain = PreetDspAudioProcessor.UNITY_GAIN
        val allowedMax = maxGainForDevice(normalizedId)
        val activeGain = dspProcessor.getBoostGain()
        RouteTransition(
            deviceId = normalizedId,
            clampedBeforeUnmute = activeGain == PreetDspAudioProcessor.UNITY_GAIN,
            activeBoostGain = activeGain,
            allowedMaxGain = allowedMax,
        )
    }

    /** Updates requested gain while enforcing the active device's opt-in ceiling. */
    fun setRequestedGain(gain: Float): Float = synchronized(lock) {
        if (closed.get()) return@synchronized PreetDspAudioProcessor.UNITY_GAIN
        val maxAllowed = maxGainForDevice(activeDeviceId)
        val bounded = if (!gain.isFinite()) {
            PreetDspAudioProcessor.UNITY_GAIN
        } else {
            gain.coerceIn(PreetDspAudioProcessor.MIN_BOOST_GAIN, maxAllowed)
        }
        preDuckBoostGain = bounded
        when (focusState) {
            AudioFocusState.GAIN -> dspProcessor.setBoostGain(bounded)
            AudioFocusState.LOSS_TRANSIENT_CAN_DUCK -> {
                val ducked = (bounded * DUCK_GAIN_FACTOR).coerceIn(
                    PreetDspAudioProcessor.MIN_BOOST_GAIN,
                    PreetDspAudioProcessor.UNITY_GAIN,
                )
                dspProcessor.setBoostGain(ducked)
            }
            AudioFocusState.LOSS_TRANSIENT,
            AudioFocusState.LOSS,
            -> Unit
        }
        dspProcessor.getBoostGain()
    }

    /** Handles Android AudioManager focus transitions safely. */
    fun onAudioFocusChanged(nextFocus: AudioFocusState): Float = synchronized(lock) {
        if (closed.get()) return@synchronized PreetDspAudioProcessor.UNITY_GAIN
        focusState = nextFocus
        when (nextFocus) {
            AudioFocusState.GAIN -> {
                pausedForTransientFocusLoss = false
                val maxAllowed = maxGainForDevice(activeDeviceId)
                val targetGain = if (pausedForNoisyOutput || pausedForFocusLoss) {
                    PreetDspAudioProcessor.UNITY_GAIN
                } else {
                    preDuckBoostGain.coerceIn(PreetDspAudioProcessor.MIN_BOOST_GAIN, maxAllowed)
                }
                dspProcessor.setBoostGain(targetGain)
            }
            AudioFocusState.LOSS_TRANSIENT_CAN_DUCK -> {
                pausedForTransientFocusLoss = false
                val ducked = (preDuckBoostGain * DUCK_GAIN_FACTOR).coerceIn(
                    PreetDspAudioProcessor.MIN_BOOST_GAIN,
                    PreetDspAudioProcessor.UNITY_GAIN,
                )
                dspProcessor.setBoostGain(ducked)
            }
            AudioFocusState.LOSS_TRANSIENT -> {
                dspProcessor.flush()
                pausedForTransientFocusLoss = true
                pausedForFocusLoss = false
            }
            AudioFocusState.LOSS -> {
                dspProcessor.flush()
                preDuckBoostGain = PreetDspAudioProcessor.UNITY_GAIN
                pausedForTransientFocusLoss = false
                pausedForFocusLoss = true
            }
        }
        dspProcessor.getBoostGain()
    }

    /**
     * Handles `AudioManager.ACTION_AUDIO_BECOMING_NOISY` (headphone unplug / BT
     * disconnect): flushes the limiter, clamps the requested gain back to unity, and marks
     * playback paused until the caller explicitly resumes via [onPlaybackResumed].
     */
    fun onAudioBecomingNoisy(): NoisyTransition = synchronized(lock) {
        if (closed.get()) {
            return@synchronized NoisyTransition(
                clampedToUnity = true,
                pausedPlayback = true,
                activeBoostGain = PreetDspAudioProcessor.UNITY_GAIN,
            )
        }
        dspProcessor.flush()
        preDuckBoostGain = PreetDspAudioProcessor.UNITY_GAIN
        pausedForNoisyOutput = true
        val activeGain = dspProcessor.getBoostGain()
        NoisyTransition(
            clampedToUnity = activeGain == PreetDspAudioProcessor.UNITY_GAIN,
            pausedPlayback = true,
            activeBoostGain = activeGain,
        )
    }

    fun isPausedForFocusLoss(): Boolean = synchronized(lock) { pausedForFocusLoss }

    fun isPausedForTransientFocusLoss(): Boolean = synchronized(lock) { pausedForTransientFocusLoss }

    fun isPausedForNoisyOutput(): Boolean = synchronized(lock) { pausedForNoisyOutput }

    /** Explicit user/caller resume: clears the focus-loss and noisy-output pause flags. */
    fun onPlaybackResumed() = synchronized(lock) {
        if (closed.get()) return@synchronized
        pausedForFocusLoss = false
        pausedForTransientFocusLoss = false
        pausedForNoisyOutput = false
    }

    override fun close() = synchronized(lock) {
        if (closed.getAndSet(true)) return@synchronized
        foregroundActive.set(false)
        screenOffContinuity.set(false)
        deviceBoostOptIn.clear()
        preDuckBoostGain = PreetDspAudioProcessor.UNITY_GAIN
        focusState = AudioFocusState.LOSS
        pausedForFocusLoss = false
        pausedForTransientFocusLoss = false
        pausedForNoisyOutput = false
        val handle = activeHandle
        activeHandle = null
        try {
            dspProcessor.release()
        } finally {
            try {
                handle?.shutdown()
            } finally {
                handle?.close()
            }
        }
    }
}
