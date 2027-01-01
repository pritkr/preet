package dev.preet.music.core

import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Thin Android mini-player and Media3 host lifecycle coordinator.
 *
 * Design invariants:
 * - Zero duplicated business logic: playback/queue/lyrics state lives in `libpreet_core.so`
 *   and is exchanged exclusively via opaque protobuf `CommandEnvelope` / `EventEnvelope` frames.
 * - Zero secrets on the JNI wire.
 * - Zero raw color literals; UI layers bind semantic tokens from `preet-core`.
 * - Audio route changes clamp `PreetDspAudioProcessor` boost back to unity (`1.0f`) before audio resumes.
 */
class MiniPlayerController(
    private val handle: PreetCoreBridge.Handle,
    private val dspProcessor: PreetDspAudioProcessor,
    eventBufferCapacityBytes: Int = DEFAULT_EVENT_BUFFER_BYTES,
) : AutoCloseable {

    data class RouteSafetyResult(
        val clampedToUnity: Boolean,
        val activeBoostGain: Float,
    )

    data class PollResult(
        val status: Int,
        val payloadBytes: ByteArray?,
    )

    enum class NotificationAction {
        PLAY_PAUSE,
        PREV,
        NEXT,
        SEEK_TO,
        STOP,
    }

    companion object {
        const val DEFAULT_EVENT_BUFFER_BYTES: Int = 65_536
        const val MAX_EVENT_BUFFER_BYTES: Int = PreetCoreBridge.MAX_CONTROL_FRAME_BYTES
    }

    private val lock = Any()
    private val closed = AtomicBoolean(false)
    private val safeCapacity = eventBufferCapacityBytes.coerceIn(1024, MAX_EVENT_BUFFER_BYTES)
    private var pollBuffer: ByteBuffer =
        ByteBuffer.allocateDirect(safeCapacity).order(ByteOrder.nativeOrder())
    private val outRequestId = LongArray(1)
    private val outEventLen = IntArray(1)
    private var pausedForNoisyOutput: Boolean = false

    fun isClosed(): Boolean = closed.get() || handle.isClosed()

    fun isPausedForNoisyOutput(): Boolean = synchronized(lock) { pausedForNoisyOutput }

    /** Explicit user/caller resume: clears the noisy-output pause latch. */
    fun onPlaybackResumed() = synchronized(lock) {
        if (closed.get()) return@synchronized
        pausedForNoisyOutput = false
    }

    /**
     * Submits a serialized protobuf `CommandEnvelope` frame to `libpreet_core.so`.
     * Returns `(statusCode, requestId)`.
     */
    fun submitCommand(commandFrame: ByteArray): Pair<Int, Long> = synchronized(lock) {
        if (isClosed()) {
            return@synchronized Pair(PreetCoreBridge.PREET_ERR_INVALID_HANDLE, 0L)
        }
        if (commandFrame.isEmpty()) {
            return@synchronized Pair(PreetCoreBridge.PREET_ERR_INVALID_ARG, 0L)
        }
        if (commandFrame.size > PreetCoreBridge.MAX_CONTROL_FRAME_BYTES) {
            return@synchronized Pair(PreetCoreBridge.PREET_ERR_FRAME_TOO_LARGE, 0L)
        }
        outRequestId[0] = 0L
        val rc = handle.submit(commandFrame, commandFrame.size, outRequestId)
        Pair(rc, if (rc == PreetCoreBridge.PREET_OK) outRequestId[0] else 0L)
    }

    /**
     * Polls the next serialized protobuf `EventEnvelope` frame from `libpreet_core.so`.
     * Automatically grows the direct buffer up to `MAX_EVENT_BUFFER_BYTES` on
     * `PREET_ERR_BUFFER_TOO_SMALL`.
     */
    fun pollNextEvent(): PollResult = synchronized(lock) {
        if (isClosed()) {
            return@synchronized PollResult(PreetCoreBridge.PREET_ERR_INVALID_HANDLE, null)
        }
        pollBuffer.clear()
        outEventLen[0] = 0
        var rc = handle.poll(pollBuffer, pollBuffer.capacity(), outEventLen)
        if (rc == PreetCoreBridge.PREET_ERR_BUFFER_TOO_SMALL) {
            val required = outEventLen[0]
            if (required in 1..MAX_EVENT_BUFFER_BYTES) {
                pollBuffer = ByteBuffer.allocateDirect(required).order(ByteOrder.nativeOrder())
                outEventLen[0] = 0
                rc = handle.poll(pollBuffer, pollBuffer.capacity(), outEventLen)
            }
        }
        if (rc != PreetCoreBridge.PREET_OK || outEventLen[0] <= 0) {
            return@synchronized PollResult(rc, null)
        }
        val len = minOf(outEventLen[0], pollBuffer.capacity())
        val out = ByteArray(len)
        pollBuffer.position(0)
        pollBuffer.limit(len)
        pollBuffer.get(out)
        PollResult(PreetCoreBridge.PREET_OK, out)
    }

    /**
     * Enforces clamp-before-unmute when Android reports a headphones/Bluetooth/speaker route change.
     */
    fun onAudioRouteChanged(): RouteSafetyResult = synchronized(lock) {
        if (closed.get()) {
            return@synchronized RouteSafetyResult(
                clampedToUnity = true,
                activeBoostGain = PreetDspAudioProcessor.UNITY_GAIN,
            )
        }
        dspProcessor.flush()
        RouteSafetyResult(
            clampedToUnity = dspProcessor.getBoostGain() == PreetDspAudioProcessor.UNITY_GAIN,
            activeBoostGain = dspProcessor.getBoostGain(),
        )
    }

    /**
     * Handles `AudioManager.ACTION_AUDIO_BECOMING_NOISY` (headphone unplug / BT
     * disconnect): flushes the limiter so the next playback starts clamped to unity
     * and latches [isPausedForNoisyOutput] until [onPlaybackResumed].
     */
    fun onAudioBecomingNoisy(): RouteSafetyResult = synchronized(lock) {
        if (closed.get()) {
            return@synchronized RouteSafetyResult(
                clampedToUnity = true,
                activeBoostGain = PreetDspAudioProcessor.UNITY_GAIN,
            )
        }
        dspProcessor.flush()
        pausedForNoisyOutput = true
        RouteSafetyResult(
            clampedToUnity = dspProcessor.getBoostGain() == PreetDspAudioProcessor.UNITY_GAIN,
            activeBoostGain = dspProcessor.getBoostGain(),
        )
    }

    /**
     * Updates the DSP pre-gain target lock-free (clamped by `PreetDspAudioProcessor` to `0.0..2.0`
     * or `1.0` when the native limiter is unavailable).
     */
    fun setBoostGain(gain: Float): Float = synchronized(lock) {
        if (closed.get()) {
            return@synchronized PreetDspAudioProcessor.UNITY_GAIN
        }
        dspProcessor.setBoostGain(gain)
        dspProcessor.getBoostGain()
    }

    fun cancelRequest(requestId: Long): Int = synchronized(lock) {
        if (isClosed()) PreetCoreBridge.PREET_ERR_INVALID_HANDLE else handle.cancel(requestId)
    }

    override fun close() = synchronized(lock) {
        if (closed.getAndSet(true)) {
            return@synchronized
        }
        pausedForNoisyOutput = false
        pollBuffer.clear()
        try {
            dspProcessor.release()
        } finally {
            try {
                handle.shutdown()
            } finally {
                handle.close()
            }
        }
    }
}
