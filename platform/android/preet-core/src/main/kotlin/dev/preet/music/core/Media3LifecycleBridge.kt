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

    companion object {
        const val DUCK_GAIN_FACTOR: Float = 0.25f
    }

    private val lock = Any()
    private val closed = AtomicBoolean(false)
    private val foregroundActive = AtomicBoolean(false)
    private val screenOffContinuity = AtomicBoolean(false)
    private val deviceBoostOptIn = ConcurrentHashMap<String, Boolean>()

    private var activeHandle: PreetCoreBridge.Handle? = null
    private var activeDeviceId: String = "default-speaker"
    private var preDuckBoostGain: Float = PreetDspAudioProcessor.UNITY_GAIN
    private var focusState: AudioFocusState = AudioFocusState.GAIN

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
        deviceBoostOptIn[deviceId] = optedIn
        synchronized(lock) {
            if (deviceId == activeDeviceId && !optedIn && dspProcessor.getBoostGain() > PreetDspAudioProcessor.UNITY_GAIN) {
                dspProcessor.setBoostGain(PreetDspAudioProcessor.UNITY_GAIN)
            }
        }
    }

    fun maxGainForDevice(deviceId: String): Float =
        if (deviceBoostOptIn[deviceId] == true) PreetDspAudioProcessor.MAX_BOOST_GAIN else PreetDspAudioProcessor.UNITY_GAIN

    /**
     * Handles BT/headphone/speaker output route changes with strict clamp-before-unmute:
     * flushes the native limiter and clamps gain to unity (1.0f) before audio resumes.
     */
    fun onOutputRouteChanged(newDeviceId: String): RouteTransition = synchronized(lock) {
        activeDeviceId = newDeviceId
        dspProcessor.flush()
        preDuckBoostGain = PreetDspAudioProcessor.UNITY_GAIN
        val allowedMax = maxGainForDevice(newDeviceId)
        val activeGain = dspProcessor.getBoostGain()
        RouteTransition(
            deviceId = newDeviceId,
            clampedBeforeUnmute = activeGain == PreetDspAudioProcessor.UNITY_GAIN,
            activeBoostGain = activeGain,
            allowedMaxGain = allowedMax,
        )
    }

    /** Updates requested gain while enforcing the active device's opt-in ceiling. */
    fun setRequestedGain(gain: Float): Float = synchronized(lock) {
        val maxAllowed = maxGainForDevice(activeDeviceId)
        val bounded = if (!gain.isFinite()) {
            PreetDspAudioProcessor.UNITY_GAIN
        } else {
            gain.coerceIn(PreetDspAudioProcessor.MIN_BOOST_GAIN, maxAllowed)
        }
        preDuckBoostGain = bounded
        if (focusState == AudioFocusState.GAIN) {
            dspProcessor.setBoostGain(bounded)
        }
        dspProcessor.getBoostGain()
    }

    /** Handles Android AudioManager focus transitions safely. */
    fun onAudioFocusChanged(nextFocus: AudioFocusState): Float = synchronized(lock) {
        focusState = nextFocus
        when (nextFocus) {
            AudioFocusState.GAIN -> {
                val maxAllowed = maxGainForDevice(activeDeviceId)
                dspProcessor.setBoostGain(preDuckBoostGain.coerceIn(PreetDspAudioProcessor.MIN_BOOST_GAIN, maxAllowed))
            }
            AudioFocusState.LOSS_TRANSIENT_CAN_DUCK -> {
                val ducked = (preDuckBoostGain * DUCK_GAIN_FACTOR).coerceIn(
                    PreetDspAudioProcessor.MIN_BOOST_GAIN,
                    PreetDspAudioProcessor.UNITY_GAIN,
                )
                dspProcessor.setBoostGain(ducked)
            }
            AudioFocusState.LOSS_TRANSIENT, AudioFocusState.LOSS -> {
                dspProcessor.flush()
            }
        }
        dspProcessor.getBoostGain()
    }

    override fun close() = synchronized(lock) {
        if (closed.getAndSet(true)) return@synchronized
        foregroundActive.set(false)
        screenOffContinuity.set(false)
        dspProcessor.release()
        activeHandle?.shutdown()
        activeHandle?.close()
        activeHandle = null
    }
}
