package dev.preet.music.core

import java.nio.ByteBuffer
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Thin JNI/Kotlin bridge matching the 8 `@export` C ABI symbols in
 * `packages/runtime/preet_core_abi.h` (`libpreet_core.so`).
 *
 * Ownership & safety rules:
 * - Zero heap ownership crosses the ABI; all ByteBuffers / ByteArrays are caller-owned.
 * - Zero secrets (cookies, SAPISID, PO tokens, signed URLs) may cross this boundary.
 * - Zero duplicated business logic in Kotlin.
 */
object PreetCoreBridge {
    const val LIBRARY_NAME: String = "preet_core"
    const val JNI_LIBRARY_NAME: String = "preet_jni"
    const val ABI_VERSION: Int = 1
    const val MAX_CONTROL_FRAME_BYTES: Int = 1_048_576 // 1 MiB (proto/preet_ipc.proto)

    // Return / status codes matching `enum preet_status` in preet_core_abi.h.
    const val PREET_OK: Int = 0
    const val PREET_STATUS_EMPTY: Int = 1
    const val PREET_ERR_INVALID_ARG: Int = -1
    const val PREET_ERR_INVALID_HANDLE: Int = -2
    const val PREET_ERR_BUFFER_TOO_SMALL: Int = -3
    const val PREET_ERR_FRAME_TOO_LARGE: Int = -4
    const val PREET_ERR_SHUTTING_DOWN: Int = -5
    const val PREET_ERR_NOT_FOUND: Int = -6
    const val PREET_ERR_INTERNAL: Int = -7

    @Volatile
    private var loaded: Boolean = false

    @Synchronized
    fun ensureLoaded(): Boolean {
        if (!loaded) {
            System.loadLibrary(LIBRARY_NAME)
            System.loadLibrary(JNI_LIBRARY_NAME)
            loaded = true
        }
        return loaded
    }

    /**
     * Lifecycle-safe wrapper around a `PreetCoreBridge` runtime handle.
     * Prevents use-after-close, double-close, and concurrent destroy/call races.
     */
    class Handle internal constructor(
        initialHandle: Long,
    ) : AutoCloseable {
        private val lifecycleLock = Any()
        private val closed = AtomicBoolean(false)

        @Volatile
        private var rawHandle: Long = initialHandle

        fun isClosed(): Boolean = closed.get()

        fun submit(
            req: ByteArray,
            reqLen: Int = req.size,
            outRequestId: LongArray,
        ): Int {
            if (reqLen < 0 || reqLen > req.size || outRequestId.isEmpty()) {
                return PREET_ERR_INVALID_ARG
            }
            if (reqLen > MAX_CONTROL_FRAME_BYTES) {
                return PREET_ERR_FRAME_TOO_LARGE
            }
            return synchronized(lifecycleLock) {
                val handle = activeHandleLocked() ?: return@synchronized PREET_ERR_INVALID_HANDLE
                preetSubmit(handle, req, reqLen, outRequestId)
            }
        }

        fun poll(
            outBuf: ByteBuffer,
            outCap: Int = outBuf.capacity(),
            outLen: IntArray,
        ): Int {
            if (outLen.isEmpty() || outCap < 0 || (outCap > 0 && (!outBuf.isDirect || outCap > outBuf.capacity()))) {
                return PREET_ERR_INVALID_ARG
            }
            return synchronized(lifecycleLock) {
                val handle = activeHandleLocked() ?: return@synchronized PREET_ERR_INVALID_HANDLE
                preetPoll(handle, outBuf, outCap, outLen)
            }
        }

        fun resourceRead(
            resourceRevision: Long,
            offset: Long,
            outBuf: ByteBuffer,
            outCap: Int = outBuf.capacity(),
            outLen: IntArray,
        ): Int {
            if (
                offset < 0L ||
                outLen.isEmpty() ||
                outCap < 0 ||
                (outCap > 0 && (!outBuf.isDirect || outCap > outBuf.capacity()))
            ) {
                return PREET_ERR_INVALID_ARG
            }
            return synchronized(lifecycleLock) {
                val handle = activeHandleLocked() ?: return@synchronized PREET_ERR_INVALID_HANDLE
                preetResourceRead(handle, resourceRevision, offset, outBuf, outCap, outLen)
            }
        }

        fun cancel(requestId: Long): Int = synchronized(lifecycleLock) {
            val handle = activeHandleLocked() ?: return@synchronized PREET_ERR_INVALID_HANDLE
            preetCancel(handle, requestId)
        }

        fun shutdown(): Int = synchronized(lifecycleLock) {
            val handle = activeHandleLocked() ?: return@synchronized PREET_ERR_INVALID_HANDLE
            preetShutdown(handle)
        }

        /** Idempotent destroy; safe to call multiple times from any thread. */
        fun destroy(): Int = synchronized(lifecycleLock) {
            if (closed.getAndSet(true)) {
                return@synchronized PREET_OK
            }
            val handle = rawHandle
            rawHandle = 0L
            if (handle == 0L) {
                PREET_OK
            } else {
                preetDestroy(handle)
            }
        }

        override fun close() {
            destroy()
        }

        private fun activeHandleLocked(): Long? {
            if (closed.get()) return null
            val handle = rawHandle
            return if (handle == 0L) null else handle
        }
    }

    /**
     * Opens a lifecycle-safe [Handle] via [preetCreate].
     * Returns `null` if argument validation fails or native creation fails.
     */
    fun openHandle(
        config: ByteArray? = null,
        configLen: Int = config?.size ?: 0,
    ): Handle? {
        if (configLen < 0 || (config == null && configLen > 0) || (config != null && configLen > config.size)) {
            return null
        }
        val outHandle = LongArray(1)
        val rc = preetCreate(config, configLen, outHandle)
        if (rc != PREET_OK || outHandle[0] == 0L) {
            return null
        }
        return Handle(outHandle[0])
    }

    /** Returns the ABI version integer (`preet_abi_version`). */
    external fun preetAbiVersion(): Int

    /**
     * Creates a runtime instance (`preet_create`).
     * Writes the opaque non-zero handle into `outHandle[0]` on `PREET_OK`.
     */
    external fun preetCreate(
        config: ByteArray?,
        configLen: Int,
        outHandle: LongArray,
    ): Int

    /**
     * Submits a caller-owned protobuf `CommandEnvelope` (`preet_submit`).
     * Writes the assigned non-zero request ID into `outRequestId[0]` on `PREET_OK`.
     */
    external fun preetSubmit(
        handle: Long,
        req: ByteArray,
        reqLen: Int,
        outRequestId: LongArray,
    ): Int

    /**
     * Polls the next queued protobuf `EventEnvelope` into caller-owned `outBuf` (`preet_poll`).
     * Writes bytes written (or required size on `PREET_ERR_BUFFER_TOO_SMALL`) into `outLen[0]`.
     */
    external fun preetPoll(
        handle: Long,
        outBuf: ByteBuffer,
        outCap: Int,
        outLen: IntArray,
    ): Int

    /**
     * Reads a slice of a revisioned resource into caller-owned `outBuf` (`preet_resource_read`).
     * Writes bytes copied into `outLen[0]`.
     */
    external fun preetResourceRead(
        handle: Long,
        resourceRevision: Long,
        offset: Long,
        outBuf: ByteBuffer,
        outCap: Int,
        outLen: IntArray,
    ): Int

    /** Cooperatively cancels a previously submitted request ID (`preet_cancel`). */
    external fun preetCancel(
        handle: Long,
        requestId: Long,
    ): Int

    /** Begins orderly shutdown (`preet_shutdown`). Idempotent. */
    external fun preetShutdown(handle: Long): Int

    /** Releases runtime resources and invalidates `handle` (`preet_destroy`). */
    external fun preetDestroy(handle: Long): Int
}
