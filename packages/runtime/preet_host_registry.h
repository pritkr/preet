#ifndef PREET_HOST_REGISTRY_H
#define PREET_HOST_REGISTRY_H

/*
 * Preet Host Handle Registry (C11 + pthread)
 *
 * Blood 0.0.22 has no `static mut`, so this tiny mutex-guarded C11 table owns
 * the live host instance slots behind opaque generation-tagged 64-bit handles.
 *
 * Handle layout:
 *   bits [31:0]  = slot index (0 .. PREET_HOST_REGISTRY_MAX_SLOTS - 1)
 *   bits [63:32] = generation (>= 1; 0 is never valid)
 *
 * Safety invariants:
 *  - Bounded slot table with zero dynamic allocation.
 *  - Handle 0, out-of-range slots, stale generations, and double-destroys all
 *    return PREET_ERR_INVALID_HANDLE.
 *  - Destroy marks the slot `destroying` and drains active slot locks before
 *    invoking the teardown callback outside the table mutex, preventing both
 *    concurrent use-after-free and callback deadlocks.
 */

#include <pthread.h>
#include <stddef.h>
#include <stdint.h>

#include "preet_core_abi.h"

#ifdef __cplusplus
extern "C" {
#endif

#ifndef PREET_HOST_REGISTRY_MAX_SLOTS
#define PREET_HOST_REGISTRY_MAX_SLOTS 64u
#endif

/* Optional callback invoked during destroy after active locks drain. */
typedef void (*preet_host_teardown_fn)(void *payload, void *ctx);

typedef struct preet_host_slot {
    void     *payload;
    uint32_t  generation;
    uint32_t  active_locks;
    uint8_t   in_use;
    uint8_t   destroying;
} preet_host_slot_t;

typedef struct preet_host_registry {
    pthread_mutex_t   table_mu;
    pthread_cond_t    drain_cv;
    size_t            active_count;
    preet_host_slot_t slots[PREET_HOST_REGISTRY_MAX_SLOTS];
} preet_host_registry_t;

/* Static initializer for a zeroed registry (no init call required). */
#define PREET_HOST_REGISTRY_INITIALIZER \
    { PTHREAD_MUTEX_INITIALIZER, PTHREAD_COND_INITIALIZER, 0u, { { 0 } } }

/* Returns the process-wide default singleton registry. */
preet_host_registry_t *preet_host_registry_default(void);

/*
 * Registers a non-NULL caller-owned payload and writes an opaque non-zero
 * generation-tagged handle to `*out_handle`.
 * Returns PREET_OK, PREET_ERR_INVALID_ARG, or PREET_ERR_INTERNAL (table full).
 */
int32_t preet_host_registry_create(
    preet_host_registry_t *reg,
    void                  *payload,
    uint64_t              *out_handle
);

/*
 * Validates `handle`, acquires a slot lock preventing concurrent destroy, and
 * writes the slot's payload pointer to `*out_payload`.
 * Pair every PREET_OK return with preet_host_registry_unlock().
 * Returns PREET_OK, PREET_ERR_INVALID_ARG, PREET_ERR_INVALID_HANDLE, or
 * PREET_ERR_INTERNAL.
 */
int32_t preet_host_registry_lookup_lock(
    preet_host_registry_t  *reg,
    uint64_t                handle,
    void                  **out_payload
);

/*
 * Releases a slot lock previously acquired by preet_host_registry_lookup_lock().
 * Returns PREET_OK, PREET_ERR_INVALID_ARG, PREET_ERR_INVALID_HANDLE, or
 * PREET_ERR_INTERNAL.
 */
int32_t preet_host_registry_unlock(
    preet_host_registry_t *reg,
    uint64_t               handle
);

/*
 * Marks `handle` as destroying, waits until all active lookup locks on that
 * slot drain, invokes `teardown_fn(payload, teardown_ctx)` (if non-NULL)
 * outside the table mutex, bumps the slot generation, and frees the slot.
 * Returns PREET_OK, PREET_ERR_INVALID_ARG, PREET_ERR_INVALID_HANDLE, or
 * PREET_ERR_INTERNAL.
 */
int32_t preet_host_registry_destroy(
    preet_host_registry_t  *reg,
    uint64_t                handle,
    preet_host_teardown_fn  teardown_fn,
    void                   *teardown_ctx
);

/*
 * Returns the number of currently occupied slots (including slots actively
 * tearing down), or 0 if `reg` is NULL.
 */
size_t preet_host_registry_active_count(preet_host_registry_t *reg);

#ifdef __cplusplus
} /* extern "C" */
#endif

#endif /* PREET_HOST_REGISTRY_H */
