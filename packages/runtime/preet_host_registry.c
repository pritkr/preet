#include "preet_host_registry.h"

static preet_host_registry_t g_default_registry = PREET_HOST_REGISTRY_INITIALIZER;

static int preet_decode_handle(uint64_t handle, uint32_t *out_idx, uint32_t *out_gen) {
    uint32_t idx = (uint32_t)(handle & 0xFFFFFFFFu);
    uint32_t gen = (uint32_t)(handle >> 32);
    if (handle == 0u || gen == 0u || idx >= PREET_HOST_REGISTRY_MAX_SLOTS) {
        return 0;
    }
    *out_idx = idx;
    *out_gen = gen;
    return 1;
}

static uint64_t preet_encode_handle(uint32_t idx, uint32_t gen) {
    return ((uint64_t)idx) | ((uint64_t)gen << 32);
}

static uint32_t preet_next_generation(uint32_t gen) {
    uint32_t next = gen + 1u;
    return next == 0u ? 1u : next;
}

preet_host_registry_t *preet_host_registry_default(void) {
    return &g_default_registry;
}

int32_t preet_host_registry_create(
    preet_host_registry_t *reg,
    void                  *payload,
    uint64_t              *out_handle
) {
    if (reg == NULL || payload == NULL || out_handle == NULL) {
        return PREET_ERR_INVALID_ARG;
    }
    if (pthread_mutex_lock(&reg->table_mu) != 0) {
        return PREET_ERR_INTERNAL;
    }

    uint32_t found = PREET_HOST_REGISTRY_MAX_SLOTS;
    for (uint32_t i = 0u; i < PREET_HOST_REGISTRY_MAX_SLOTS; ++i) {
        preet_host_slot_t *slot = &reg->slots[i];
        if (!slot->in_use && !slot->destroying && slot->active_locks == 0u) {
            found = i;
            break;
        }
    }

    if (found == PREET_HOST_REGISTRY_MAX_SLOTS) {
        (void)pthread_mutex_unlock(&reg->table_mu);
        return PREET_ERR_INTERNAL;
    }

    preet_host_slot_t *slot = &reg->slots[found];
    if (slot->generation == 0u) {
        slot->generation = 1u;
    }
    slot->payload = payload;
    slot->active_locks = 0u;
    slot->in_use = 1u;
    slot->destroying = 0u;
    reg->active_count += 1u;

    *out_handle = preet_encode_handle(found, slot->generation);
    (void)pthread_mutex_unlock(&reg->table_mu);
    return PREET_OK;
}

int32_t preet_host_registry_lookup_lock(
    preet_host_registry_t  *reg,
    uint64_t                handle,
    void                  **out_payload
) {
    if (reg == NULL || out_payload == NULL) {
        return PREET_ERR_INVALID_ARG;
    }

    uint32_t idx = 0u;
    uint32_t gen = 0u;
    if (!preet_decode_handle(handle, &idx, &gen)) {
        return PREET_ERR_INVALID_HANDLE;
    }

    if (pthread_mutex_lock(&reg->table_mu) != 0) {
        return PREET_ERR_INTERNAL;
    }

    preet_host_slot_t *slot = &reg->slots[idx];
    if (!slot->in_use || slot->destroying || slot->generation != gen) {
        (void)pthread_mutex_unlock(&reg->table_mu);
        return PREET_ERR_INVALID_HANDLE;
    }

    slot->active_locks += 1u;
    *out_payload = slot->payload;
    (void)pthread_mutex_unlock(&reg->table_mu);
    return PREET_OK;
}

int32_t preet_host_registry_unlock(
    preet_host_registry_t *reg,
    uint64_t               handle
) {
    if (reg == NULL) {
        return PREET_ERR_INVALID_ARG;
    }

    uint32_t idx = 0u;
    uint32_t gen = 0u;
    if (!preet_decode_handle(handle, &idx, &gen)) {
        return PREET_ERR_INVALID_HANDLE;
    }

    if (pthread_mutex_lock(&reg->table_mu) != 0) {
        return PREET_ERR_INTERNAL;
    }

    preet_host_slot_t *slot = &reg->slots[idx];
    if ((!slot->in_use && !slot->destroying) ||
        slot->generation != gen ||
        slot->active_locks == 0u) {
        (void)pthread_mutex_unlock(&reg->table_mu);
        return PREET_ERR_INVALID_HANDLE;
    }

    slot->active_locks -= 1u;
    if (slot->destroying && slot->active_locks == 0u) {
        (void)pthread_cond_broadcast(&reg->drain_cv);
    }

    (void)pthread_mutex_unlock(&reg->table_mu);
    return PREET_OK;
}

int32_t preet_host_registry_destroy(
    preet_host_registry_t  *reg,
    uint64_t                handle,
    preet_host_teardown_fn  teardown_fn,
    void                   *teardown_ctx
) {
    if (reg == NULL) {
        return PREET_ERR_INVALID_ARG;
    }

    uint32_t idx = 0u;
    uint32_t gen = 0u;
    if (!preet_decode_handle(handle, &idx, &gen)) {
        return PREET_ERR_INVALID_HANDLE;
    }

    if (pthread_mutex_lock(&reg->table_mu) != 0) {
        return PREET_ERR_INTERNAL;
    }

    preet_host_slot_t *slot = &reg->slots[idx];
    if (!slot->in_use || slot->destroying || slot->generation != gen) {
        (void)pthread_mutex_unlock(&reg->table_mu);
        return PREET_ERR_INVALID_HANDLE;
    }

    slot->destroying = 1u;
    while (slot->active_locks > 0u) {
        if (pthread_cond_wait(&reg->drain_cv, &reg->table_mu) != 0) {
            slot->destroying = 0u;
            (void)pthread_mutex_unlock(&reg->table_mu);
            return PREET_ERR_INTERNAL;
        }
    }

    void *payload = slot->payload;
    slot->payload = NULL;
    (void)pthread_mutex_unlock(&reg->table_mu);

    if (teardown_fn != NULL) {
        teardown_fn(payload, teardown_ctx);
    }

    if (pthread_mutex_lock(&reg->table_mu) != 0) {
        return PREET_ERR_INTERNAL;
    }
    slot->generation = preet_next_generation(slot->generation);
    slot->in_use = 0u;
    slot->destroying = 0u;
    if (reg->active_count > 0u) {
        reg->active_count -= 1u;
    }
    (void)pthread_mutex_unlock(&reg->table_mu);
    return PREET_OK;
}

size_t preet_host_registry_active_count(preet_host_registry_t *reg) {
    if (reg == NULL) {
        return 0u;
    }
    if (pthread_mutex_lock(&reg->table_mu) != 0) {
        return 0u;
    }
    size_t count = reg->active_count;
    (void)pthread_mutex_unlock(&reg->table_mu);
    return count;
}
