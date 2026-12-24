package dev.preet.music.core

import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

/**
 * Minimal Media3-style `AudioProcessor` for Preet's 0–200% (`0.0–2.0`)
 * volume boost path.
 *
 * Lifecycle & RT-safety invariants:
 * - Preallocates `scratchBuffer` in `onConfigure()` — zero allocations in `queueInput()`.
 * - Passes boost pre-gain target lock-free via `AtomicInteger` (raw IEEE-754 float bits).
 * - Guards all native limiter lifecycle transitions and calls (`nativeCreate`,
 *   `nativeProcessInterleavedF32`, `nativeReset`, `nativeDestroy`) with a single
 *   private `lifecycleLock` + `released` flag so `nativeDestroy`/`nativeReset` can
 *   never race with `nativeProcessInterleavedF32` (prevents UAF and double-free).
 * - Zero logging or IPC on any path.
 * - Delegates DSP (4x polyphase FIR oversampled true-peak detector, 5 ms
 *   monotonic-deque lookahead, -1.0 dBTP ceiling = 0.89125094) to native
 *   `packages/audio_rt/boost_limiter.c`.
 */
class PreetDspAudioProcessor(
    private val limiterAvailable: Boolean = false,
) {
    data class PcmFormat(
        val sampleRateHz: Int,
        val channelCount: Int,
        val encodingPcmFloat: Boolean,
    )

    companion object {
        const val MIN_BOOST_GAIN: Float = 0.0f
        const val UNITY_GAIN: Float = 1.0f
        const val MAX_BOOST_GAIN: Float = 2.0f
        const val LIMITER_CEILING_LINEAR: Float = 0.89125094f // -1.0 dBTP

        const val STEREO_CHANNELS: Int = 2
        const val MIN_SAMPLE_RATE_HZ: Int = 8_000
        const val MAX_SAMPLE_RATE_HZ: Int = 192_000

        private const val DEFAULT_SCRATCH_FRAMES: Int = 2048
        private const val BYTES_PER_FLOAT: Int = 4
    }

    // Lock-free IEEE-754 float bits for the requested DSP pre-gain (0.0..2.0).
    private val targetBoostBits = AtomicInteger(java.lang.Float.floatToRawIntBits(UNITY_GAIN))

    // Terminal release latch so destroyed processors cannot resurrect a native handle.
    private val released = AtomicBoolean(false)

    // Serializes native limiter lifecycle (create/reset/destroy) against queueInput processing.
    private val lifecycleLock = Any()

    private val emptyBuffer: ByteBuffer =
        ByteBuffer.allocateDirect(0).order(ByteOrder.nativeOrder())

    private var activeFormat: PcmFormat? = null
    private var scratchBuffer: ByteBuffer =
        ByteBuffer.allocateDirect(0).order(ByteOrder.nativeOrder())
    private var outputBuffer: ByteBuffer = emptyBuffer
    private var nativeLimiterHandle: Long = 0L
    private var inputEnded: Boolean = false

    /** Sets the target DSP pre-gain (clamped to [0.0, 2.0], or unity if unavailable/non-finite). Lock-free. */
    fun setBoostGain(gain: Float) {
        val clamped = when {
            !limiterAvailable || !gain.isFinite() -> UNITY_GAIN
            gain < MIN_BOOST_GAIN -> MIN_BOOST_GAIN
            gain > MAX_BOOST_GAIN -> MAX_BOOST_GAIN
            else -> gain
        }
        targetBoostBits.set(java.lang.Float.floatToRawIntBits(clamped))
    }

    /** Current target DSP pre-gain read lock-free on the audio thread. */
    fun getBoostGain(): Float {
        val raw = java.lang.Float.intBitsToFloat(targetBoostBits.get())
        return if (raw.isFinite()) raw.coerceIn(MIN_BOOST_GAIN, MAX_BOOST_GAIN) else UNITY_GAIN
    }

    /**
     * Configures the processor and preallocates the direct scratch buffer.
     * Returns the configured format, or null if released or input format is unsupported.
     */
    fun onConfigure(inputFormat: PcmFormat): PcmFormat? = synchronized(lifecycleLock) {
        if (
            released.get() ||
            !limiterAvailable ||
            inputFormat.channelCount != STEREO_CHANNELS ||
            inputFormat.sampleRateHz !in MIN_SAMPLE_RATE_HZ..MAX_SAMPLE_RATE_HZ ||
            !inputFormat.encodingPcmFloat
        ) {
            releaseNativeLimiterLocked()
            activeFormat = null
            outputBuffer = emptyBuffer
            return null
        }

        val currentFormat = activeFormat
        if (nativeLimiterHandle == 0L || currentFormat?.sampleRateHz != inputFormat.sampleRateHz) {
            releaseNativeLimiterLocked()
            val handle = nativeCreate(inputFormat.sampleRateHz)
            if (handle == 0L) {
                activeFormat = null
                outputBuffer = emptyBuffer
                return null
            }
            nativeLimiterHandle = handle
        }

        val requiredBytes =
            DEFAULT_SCRATCH_FRAMES * inputFormat.channelCount * BYTES_PER_FLOAT
        if (scratchBuffer.capacity() < requiredBytes) {
            try {
                scratchBuffer =
                    ByteBuffer.allocateDirect(requiredBytes).order(ByteOrder.nativeOrder())
            } catch (t: Throwable) {
                releaseNativeLimiterLocked()
                activeFormat = null
                outputBuffer = emptyBuffer
                throw t
            }
        } else {
            scratchBuffer.clear()
        }
        activeFormat = inputFormat
        outputBuffer = emptyBuffer
        inputEnded = false
        return inputFormat
    }

    /**
     * Processes stereo interleaved PCM float32 input without allocations.
     * Synchronized against `onConfigure`/`flush`/`reset`/`release` so the native
     * handle cannot be destroyed or reset mid-call.
     */
    fun queueInput(input: ByteBuffer) = synchronized(lifecycleLock) {
        if (released.get()) {
            outputBuffer = emptyBuffer
            return
        }
        val format = activeFormat ?: return
        val handle = nativeLimiterHandle
        if (
            handle == 0L ||
            format.channelCount != STEREO_CHANNELS ||
            !format.encodingPcmFloat ||
            format.sampleRateHz !in MIN_SAMPLE_RATE_HZ..MAX_SAMPLE_RATE_HZ
        ) {
            outputBuffer = emptyBuffer
            return
        }

        val remaining = input.remaining()
        val frameBytes = format.channelCount * BYTES_PER_FLOAT
        val maxCopyBytes = minOf(remaining, scratchBuffer.capacity())
        val copyBytes = (maxCopyBytes / frameBytes) * frameBytes
        if (copyBytes <= 0) {
            return
        }

        val prevLimit = input.limit()
        try {
            input.limit(input.position() + copyBytes)
            scratchBuffer.clear()
            scratchBuffer.put(input)
        } finally {
            input.limit(prevLimit)
        }
        scratchBuffer.flip()

        val frames = copyBytes / frameBytes
        val gain = getBoostGain()
        if (frames > 0) {
            nativeProcessInterleavedF32(
                handle = handle,
                buffer = scratchBuffer,
                frames = frames,
                channels = format.channelCount,
                preGain = gain,
            )
        }
        outputBuffer = scratchBuffer
    }

    fun getOutput(): ByteBuffer = synchronized(lifecycleLock) {
        val out = outputBuffer
        outputBuffer = emptyBuffer
        out
    }

    fun queueEndOfStream() = synchronized(lifecycleLock) {
        inputEnded = true
    }

    /**
     * Called on seek or device route change: clamps boost to unity and resets
     * the native limiter delay line before audio resumes.
     */
    fun flush() = synchronized(lifecycleLock) {
        flushLocked()
    }

    /**
     * Resets processor state and releases the native limiter. The processor may
     * be reconfigured later via [onConfigure] unless [release] has been called.
     */
    fun reset() = synchronized(lifecycleLock) {
        flushLocked()
        activeFormat = null
        releaseNativeLimiterLocked()
    }

    /**
     * Permanently releases the native limiter and prevents further configuration
     * or processing. Safe to call multiple times from any thread.
     */
    fun release() = synchronized(lifecycleLock) {
        released.set(true)
        flushLocked()
        activeFormat = null
        releaseNativeLimiterLocked()
    }

    private fun flushLocked() {
        targetBoostBits.set(java.lang.Float.floatToRawIntBits(UNITY_GAIN))
        outputBuffer = emptyBuffer
        scratchBuffer.clear()
        inputEnded = false
        val handle = nativeLimiterHandle
        if (!released.get() && handle != 0L) {
            nativeReset(handle)
        }
    }

    private fun releaseNativeLimiterLocked() {
        val handle = nativeLimiterHandle
        nativeLimiterHandle = 0L
        if (handle != 0L) {
            nativeDestroy(handle)
        }
    }

    // Thin JNI bindings to packages/audio_rt/boost_limiter.c.
    private external fun nativeCreate(sampleRateHz: Int): Long

    private external fun nativeProcessInterleavedF32(
        handle: Long,
        buffer: ByteBuffer,
        frames: Int,
        channels: Int,
        preGain: Float,
    )

    private external fun nativeReset(handle: Long)
    private external fun nativeDestroy(handle: Long)
}
