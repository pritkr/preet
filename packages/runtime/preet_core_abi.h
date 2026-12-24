#ifndef PREET_CORE_ABI_H
#define PREET_CORE_ABI_H

/*
 * Preet Core C11 ABI (libpreet_core.so / preet-core.aar)
 *
 * Target: Android arm64-v8a, minSdk 28+ (Blood toolchain 0.0.21 cdylib).
 * Wire format: Protobuf payloads from proto/preet_ipc.proto (preet.ipc.v1),
 *              max control frame size 1,048,576 bytes (1 MiB).
 *
 * Ownership & safety rules:
 *  - ZERO heap ownership crosses the ABI. Every buffer is caller-owned.
 *  - No secrets (cookies, SAPISID, PO tokens, signed URLs) cross this boundary.
 *  - On PREET_ERR_BUFFER_TOO_SMALL, *out_len receives the required byte count.
 *  - No Blood runtime traps or `fails` rows may escape across these exports.
 */

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#if defined(__GNUC__) || defined(__clang__)
#define PREET_API __attribute__((visibility("default")))
#else
#define PREET_API
#endif

/* ABI version matching preet.ipc.v1. */
#define PREET_ABI_VERSION 1u

/* Max serialized protobuf control frame size (1 MiB, per preet_ipc.proto). */
#define PREET_MAX_CONTROL_FRAME_BYTES 1048576u

/* Return / status codes. */
enum preet_status {
    PREET_OK                   =  0,
    PREET_STATUS_EMPTY         =  1, /* No queued event ready in preet_poll */
    PREET_ERR_INVALID_ARG      = -1,
    PREET_ERR_INVALID_HANDLE   = -2,
    PREET_ERR_BUFFER_TOO_SMALL = -3, /* *out_len set to required byte count */
    PREET_ERR_FRAME_TOO_LARGE  = -4, /* Exceeds PREET_MAX_CONTROL_FRAME_BYTES */
    PREET_ERR_SHUTTING_DOWN    = -5,
    PREET_ERR_NOT_FOUND        = -6,
    PREET_ERR_INTERNAL         = -7
};

/*
 * Returns the ABI version integer (PREET_ABI_VERSION).
 */
PREET_API uint32_t preet_abi_version(void);

/*
 * Creates a core runtime instance.
 * `config_ptr` / `config_len` hold an optional caller-owned config buffer
 * (may be NULL when config_len == 0). Writes an opaque non-zero handle to
 * `*out_handle` on PREET_OK.
 */
PREET_API int32_t preet_create(
    const uint8_t *config_ptr,
    size_t         config_len,
    uint64_t      *out_handle
);

/*
 * Submits a caller-owned serialized CommandEnvelope frame (<= 1 MiB).
 * Writes the assigned non-zero request_id to `*out_request_id` on PREET_OK.
 */
PREET_API int32_t preet_submit(
    uint64_t       handle,
    const uint8_t *req_ptr,
    size_t         req_len,
    uint64_t      *out_request_id
);

/*
 * Polls the next queued EventEnvelope into caller-owned `out_buf`.
 * Returns:
 *   PREET_OK                   and sets *out_len to bytes written,
 *   PREET_STATUS_EMPTY         and sets *out_len to 0 if no event is ready,
 *   PREET_ERR_BUFFER_TOO_SMALL and sets *out_len to required bytes if too small.
 */
PREET_API int32_t preet_poll(
    uint64_t  handle,
    uint8_t  *out_buf,
    size_t    out_cap,
    size_t   *out_len
);

/*
 * Reads a slice of a revisioned resource (e.g. artwork / lyrics blob) into
 * caller-owned `out_buf`. Returns PREET_OK and sets *out_len to bytes copied
 * (0 at EOF). Returns PREET_ERR_NOT_FOUND if `resource_revision` is unknown.
 */
PREET_API int32_t preet_resource_read(
    uint64_t  handle,
    uint64_t  resource_revision,
    uint64_t  offset,
    uint8_t  *out_buf,
    size_t    out_cap,
    size_t   *out_len
);

/*
 * Requests cooperative cancellation of a previously submitted request_id.
 */
PREET_API int32_t preet_cancel(
    uint64_t handle,
    uint64_t request_id
);

/*
 * Begins orderly shutdown; subsequent preet_submit calls return
 * PREET_ERR_SHUTTING_DOWN. Idempotent.
 */
PREET_API int32_t preet_shutdown(uint64_t handle);

/*
 * Releases all runtime resources associated with `handle`.
 * Safe to call after preet_shutdown; invalidates `handle`.
 */
PREET_API int32_t preet_destroy(uint64_t handle);

#ifdef __cplusplus
} /* extern "C" */
#endif

#endif /* PREET_CORE_ABI_H */
