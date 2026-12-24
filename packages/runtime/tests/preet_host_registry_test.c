#include <assert.h>
#include <pthread.h>
#include <stdatomic.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>

#include "preet_host_registry.h"

typedef struct test_payload {
    int id;
    atomic_int destroyed;
} test_payload_t;

static void teardown_payload(void *payload, void *ctx) {
    test_payload_t *p = (test_payload_t *)payload;
    atomic_int *counter = (atomic_int *)ctx;
    int prev = atomic_exchange(&p->destroyed, 1);
    assert(prev == 0);
    if (counter != NULL) {
        atomic_fetch_add(counter, 1);
    }
}

static void test_null_and_invalid_args(void) {
    preet_host_registry_t reg = PREET_HOST_REGISTRY_INITIALIZER;
    test_payload_t p = { .id = 1, .destroyed = 0 };
    uint64_t h = 0u;
    void *out = NULL;

    assert(preet_host_registry_create(NULL, &p, &h) == PREET_ERR_INVALID_ARG);
    assert(preet_host_registry_create(&reg, NULL, &h) == PREET_ERR_INVALID_ARG);
    assert(preet_host_registry_create(&reg, &p, NULL) == PREET_ERR_INVALID_ARG);

    assert(preet_host_registry_lookup_lock(NULL, 1u, &out) == PREET_ERR_INVALID_ARG);
    assert(preet_host_registry_lookup_lock(&reg, 1u, NULL) == PREET_ERR_INVALID_ARG);
    assert(preet_host_registry_unlock(NULL, 1u) == PREET_ERR_INVALID_ARG);
    assert(preet_host_registry_destroy(NULL, 1u, NULL, NULL) == PREET_ERR_INVALID_ARG);
    assert(preet_host_registry_active_count(NULL) == 0u);

    /* Handle 0 and generation 0 must always be rejected. */
    assert(preet_host_registry_lookup_lock(&reg, 0u, &out) == PREET_ERR_INVALID_HANDLE);
    assert(preet_host_registry_unlock(&reg, 0u) == PREET_ERR_INVALID_HANDLE);
    assert(preet_host_registry_destroy(&reg, 0u, NULL, NULL) == PREET_ERR_INVALID_HANDLE);

    /* Out-of-range slot index must be rejected. */
    uint64_t bad_slot = ((uint64_t)1u << 32) | (uint64_t)PREET_HOST_REGISTRY_MAX_SLOTS;
    assert(preet_host_registry_lookup_lock(&reg, bad_slot, &out) == PREET_ERR_INVALID_HANDLE);
    assert(preet_host_registry_unlock(&reg, bad_slot) == PREET_ERR_INVALID_HANDLE);
    assert(preet_host_registry_destroy(&reg, bad_slot, NULL, NULL) == PREET_ERR_INVALID_HANDLE);
}

static void test_lifecycle_double_destroy_and_stale_gen(void) {
    preet_host_registry_t reg = PREET_HOST_REGISTRY_INITIALIZER;
    atomic_int teardown_count = 0;
    test_payload_t p1 = { .id = 10, .destroyed = 0 };
    test_payload_t p2 = { .id = 20, .destroyed = 0 };

    uint64_t h1 = 0u;
    assert(preet_host_registry_create(&reg, &p1, &h1) == PREET_OK);
    assert(h1 != 0u);
    assert(preet_host_registry_active_count(&reg) == 1u);

    void *out = NULL;
    assert(preet_host_registry_lookup_lock(&reg, h1, &out) == PREET_OK);
    assert(out == &p1);
    assert(preet_host_registry_unlock(&reg, h1) == PREET_OK);

    /* Unlocking without a held lock is rejected. */
    assert(preet_host_registry_unlock(&reg, h1) == PREET_ERR_INVALID_HANDLE);

    assert(preet_host_registry_destroy(&reg, h1, teardown_payload, &teardown_count) == PREET_OK);
    assert(atomic_load(&teardown_count) == 1);
    assert(preet_host_registry_active_count(&reg) == 0u);

    /* Double destroy and post-destroy lookup are rejected. */
    assert(preet_host_registry_destroy(&reg, h1, teardown_payload, &teardown_count) == PREET_ERR_INVALID_HANDLE);
    assert(preet_host_registry_lookup_lock(&reg, h1, &out) == PREET_ERR_INVALID_HANDLE);
    assert(atomic_load(&teardown_count) == 1);

    /* Slot reuse must mint a new generation so stale handle h1 stays invalid. */
    uint64_t h2 = 0u;
    assert(preet_host_registry_create(&reg, &p2, &h2) == PREET_OK);
    assert(h2 != h1);
    assert((uint32_t)(h2 & 0xFFFFFFFFu) == (uint32_t)(h1 & 0xFFFFFFFFu));
    assert((uint32_t)(h2 >> 32) != (uint32_t)(h1 >> 32));

    assert(preet_host_registry_lookup_lock(&reg, h1, &out) == PREET_ERR_INVALID_HANDLE);
    assert(preet_host_registry_destroy(&reg, h1, teardown_payload, &teardown_count) == PREET_ERR_INVALID_HANDLE);

    assert(preet_host_registry_lookup_lock(&reg, h2, &out) == PREET_OK);
    assert(out == &p2);
    assert(preet_host_registry_unlock(&reg, h2) == PREET_OK);
    assert(preet_host_registry_destroy(&reg, h2, teardown_payload, &teardown_count) == PREET_OK);
    assert(atomic_load(&teardown_count) == 2);
}

static void test_table_full_bounded(void) {
    preet_host_registry_t reg = PREET_HOST_REGISTRY_INITIALIZER;
    test_payload_t payloads[PREET_HOST_REGISTRY_MAX_SLOTS + 1u];
    uint64_t handles[PREET_HOST_REGISTRY_MAX_SLOTS];

    for (size_t i = 0u; i < PREET_HOST_REGISTRY_MAX_SLOTS; ++i) {
        payloads[i].id = (int)i;
        atomic_init(&payloads[i].destroyed, 0);
        assert(preet_host_registry_create(&reg, &payloads[i], &handles[i]) == PREET_OK);
    }
    assert(preet_host_registry_active_count(&reg) == PREET_HOST_REGISTRY_MAX_SLOTS);

    payloads[PREET_HOST_REGISTRY_MAX_SLOTS].id = 9999;
    atomic_init(&payloads[PREET_HOST_REGISTRY_MAX_SLOTS].destroyed, 0);
    uint64_t overflow = 0u;
    assert(preet_host_registry_create(&reg, &payloads[PREET_HOST_REGISTRY_MAX_SLOTS], &overflow) == PREET_ERR_INTERNAL);
    assert(overflow == 0u);

    for (size_t i = 0u; i < PREET_HOST_REGISTRY_MAX_SLOTS; ++i) {
        assert(preet_host_registry_destroy(&reg, handles[i], NULL, NULL) == PREET_OK);
    }
    assert(preet_host_registry_active_count(&reg) == 0u);
}

typedef struct stress_ctx {
    preet_host_registry_t *reg;
    atomic_int             total_created;
    atomic_int             total_destroyed;
} stress_ctx_t;

static void stress_teardown(void *payload, void *ctx) {
    test_payload_t *p = (test_payload_t *)payload;
    stress_ctx_t *sc = (stress_ctx_t *)ctx;
    int prev = atomic_exchange(&p->destroyed, 1);
    assert(prev == 0);
    free(p);
    atomic_fetch_add(&sc->total_destroyed, 1);
}

static void *stress_worker(void *arg) {
    stress_ctx_t *sc = (stress_ctx_t *)arg;
    for (int i = 0; i < 400; ++i) {
        test_payload_t *p = (test_payload_t *)malloc(sizeof(*p));
        assert(p != NULL);
        p->id = i;
        atomic_init(&p->destroyed, 0);

        uint64_t h = 0u;
        int32_t rc = preet_host_registry_create(sc->reg, p, &h);
        if (rc != PREET_OK) {
            free(p);
            continue;
        }
        atomic_fetch_add(&sc->total_created, 1);

        void *out = NULL;
        assert(preet_host_registry_lookup_lock(sc->reg, h, &out) == PREET_OK);
        assert(out == p);
        assert(atomic_load(&p->destroyed) == 0);
        assert(preet_host_registry_unlock(sc->reg, h) == PREET_OK);

        assert(preet_host_registry_destroy(sc->reg, h, stress_teardown, sc) == PREET_OK);
        assert(preet_host_registry_destroy(sc->reg, h, stress_teardown, sc) == PREET_ERR_INVALID_HANDLE);
    }
    return NULL;
}

static void test_concurrent_stress(void) {
    preet_host_registry_t reg = PREET_HOST_REGISTRY_INITIALIZER;
    stress_ctx_t sc = {
        .reg = &reg,
        .total_created = 0,
        .total_destroyed = 0,
    };

    enum { THREADS = 8 };
    pthread_t threads[THREADS];
    for (int i = 0; i < THREADS; ++i) {
        assert(pthread_create(&threads[i], NULL, stress_worker, &sc) == 0);
    }
    for (int i = 0; i < THREADS; ++i) {
        assert(pthread_join(threads[i], NULL) == 0);
    }

    assert(preet_host_registry_active_count(&reg) == 0u);
    assert(atomic_load(&sc.total_created) == atomic_load(&sc.total_destroyed));
    assert(atomic_load(&sc.total_created) > 0);
}

int main(void) {
    test_null_and_invalid_args();
    test_lifecycle_double_destroy_and_stale_gen();
    test_table_full_bounded();
    test_concurrent_stress();
    assert(preet_host_registry_default() != NULL);
    printf("preet_host_registry_test: PASS\n");
    return 0;
}
