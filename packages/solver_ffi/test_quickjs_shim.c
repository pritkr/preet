#include "quickjs_shim.h"

#if defined(PREET_USE_QUICKJS) && !defined(PREET_HAS_QUICKJS)
#define PREET_HAS_QUICKJS 1
#endif

#include <assert.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>

static void test_config_defaults(void) {
    preet_qjs_config cfg = preet_qjs_config_default();
    assert(cfg.heap_steady_bytes == 33554432u);
#ifdef __ANDROID__
    assert(cfg.heap_preprocess_bytes == 100663296u);
#else
    assert(cfg.heap_preprocess_bytes == 134217728u);
#endif
    assert(cfg.stack_steady_bytes == 524288u);
    assert(cfg.stack_preprocess_bytes == 1048576u);
    assert(cfg.watchdog_ms == 250u);
    assert(cfg.preprocess_watchdog_ms == 3000u);
    assert(cfg.idle_teardown_ms == 20000u);
}

static void test_sandbox_limits(void) {
    /*
     * Locked two-phase QuickJS-NG budget (Neon low):
     *   Cold preprocess: 96 MiB Android / 128 MiB Desktop, 1 MiB stack, 3000 ms watchdog.
     *   Steady solve:    32 MiB heap, 512 KiB stack, 250 ms watchdog.
     *   Idle teardown:   20000 ms (20 s).
     */
    _Static_assert(PREET_QJS_PREPROCESS_HEAP_ANDROID_BYTES == 96u * 1024u * 1024u, "android preprocess heap limit");
    _Static_assert(PREET_QJS_PREPROCESS_HEAP_DESKTOP_BYTES == 128u * 1024u * 1024u, "desktop preprocess heap limit");
    _Static_assert(PREET_QJS_PREPROCESS_STACK_BYTES == 1024u * 1024u, "preprocess stack limit");
    _Static_assert(PREET_QJS_PREPROCESS_WATCHDOG_MS == 3000u, "preprocess watchdog timeout");

    _Static_assert(PREET_QJS_STEADY_HEAP_BYTES == 32u * 1024u * 1024u, "steady heap limit");
    _Static_assert(PREET_QJS_STEADY_STACK_BYTES == 512u * 1024u, "steady stack limit");
    _Static_assert(PREET_QJS_STEADY_WATCHDOG_MS == 250u, "steady watchdog timeout");

    _Static_assert(PREET_QJS_IDLE_TEARDOWN_MS == 20000u, "idle teardown window");

    _Static_assert(PREET_QJS_MAX_BUNDLE_BYTES == 16u * 1024u * 1024u, "bundle safety cap");
    _Static_assert(PREET_QJS_MAX_REQUEST_BYTES == 1024u * 1024u, "request safety cap");

    _Static_assert(PREET_QJS_HEAP_STEADY_BYTES == PREET_QJS_STEADY_HEAP_BYTES, "steady heap alias");
    _Static_assert(PREET_QJS_WATCHDOG_MS == PREET_QJS_STEADY_WATCHDOG_MS, "watchdog alias");
#ifdef __ANDROID__
    _Static_assert(PREET_QJS_HEAP_PREPROCESS_BYTES == PREET_QJS_PREPROCESS_HEAP_ANDROID_BYTES, "android preprocess alias");
#else
    _Static_assert(PREET_QJS_HEAP_PREPROCESS_BYTES == PREET_QJS_PREPROCESS_HEAP_DESKTOP_BYTES, "desktop preprocess alias");
#endif

    assert(PREET_QJS_STEADY_HEAP_BYTES <= PREET_QJS_PREPROCESS_HEAP_ANDROID_BYTES);
    assert(PREET_QJS_PREPROCESS_HEAP_ANDROID_BYTES <= PREET_QJS_PREPROCESS_HEAP_DESKTOP_BYTES);
    assert(PREET_QJS_STEADY_STACK_BYTES <= PREET_QJS_PREPROCESS_STACK_BYTES);
    assert(PREET_QJS_STEADY_WATCHDOG_MS <= PREET_QJS_PREPROCESS_WATCHDOG_MS);
    assert(PREET_QJS_PREPROCESS_WATCHDOG_MS <= PREET_QJS_IDLE_TEARDOWN_MS);

    preet_qjs_config cfg = preet_qjs_config_default();
    assert(cfg.heap_steady_bytes == PREET_QJS_STEADY_HEAP_BYTES);
    assert(cfg.heap_preprocess_bytes == PREET_QJS_HEAP_PREPROCESS_BYTES);
    assert(cfg.stack_steady_bytes == PREET_QJS_STEADY_STACK_BYTES);
    assert(cfg.stack_preprocess_bytes == PREET_QJS_PREPROCESS_STACK_BYTES);
    assert(cfg.watchdog_ms == PREET_QJS_STEADY_WATCHDOG_MS);
    assert(cfg.preprocess_watchdog_ms == PREET_QJS_PREPROCESS_WATCHDOG_MS);
    assert(cfg.idle_teardown_ms == PREET_QJS_IDLE_TEARDOWN_MS);
}

static void test_invalid_args(void) {
    preet_qjs_vm *vm = NULL;
    preet_qjs_config bad = preet_qjs_config_default();

    assert(preet_qjs_create(NULL, &vm) == PREET_QJS_ERR_INVALID_ARG);
    assert(vm == NULL);
    assert(preet_qjs_create(&bad, NULL) == PREET_QJS_ERR_INVALID_ARG);

    bad.heap_steady_bytes = 0;
    assert(preet_qjs_create(&bad, &vm) == PREET_QJS_ERR_INVALID_ARG);
    assert(vm == NULL);

    bad = preet_qjs_config_default();
    bad.heap_preprocess_bytes = bad.heap_steady_bytes - 1u;
    assert(preet_qjs_create(&bad, &vm) == PREET_QJS_ERR_INVALID_ARG);
    assert(vm == NULL);

    bad = preet_qjs_config_default();
    bad.stack_steady_bytes = 0;
    assert(preet_qjs_create(&bad, &vm) == PREET_QJS_ERR_INVALID_ARG);
    assert(vm == NULL);

    bad = preet_qjs_config_default();
    bad.stack_preprocess_bytes = bad.stack_steady_bytes - 1u;
    assert(preet_qjs_create(&bad, &vm) == PREET_QJS_ERR_INVALID_ARG);
    assert(vm == NULL);

    bad = preet_qjs_config_default();
    bad.watchdog_ms = 0;
    assert(preet_qjs_create(&bad, &vm) == PREET_QJS_ERR_INVALID_ARG);
    assert(vm == NULL);

    bad = preet_qjs_config_default();
    bad.preprocess_watchdog_ms = bad.watchdog_ms - 1u;
    assert(preet_qjs_create(&bad, &vm) == PREET_QJS_ERR_INVALID_ARG);
    assert(vm == NULL);

    bad = preet_qjs_config_default();
    bad.idle_teardown_ms = 0;
    assert(preet_qjs_create(&bad, &vm) == PREET_QJS_ERR_INVALID_ARG);
    assert(vm == NULL);

    /* Smallest accepted values must still satisfy the documented contract. */
    preet_qjs_config min_cfg = {1u, 1u, 1u, 1u, 1u, 1u, 1u};
    preet_qjs_vm *min_vm = NULL;
    assert(preet_qjs_create(&min_cfg, &min_vm) == PREET_QJS_OK);
    assert(min_vm != NULL);
    assert(preet_qjs_get_heap_limit(min_vm) == 1u);
    preet_qjs_destroy(min_vm);

    assert(preet_qjs_set_heap_limit(NULL, 1024u) == PREET_QJS_ERR_INVALID_ARG);
    assert(preet_qjs_idle_tick(NULL, 50000u) == 0);
    preet_qjs_destroy(NULL);

    /* set_phase rejects NULL vm and phase flags other than 0/1. */
    assert(preet_qjs_set_phase(NULL, 0) == PREET_QJS_ERR_INVALID_ARG);
    assert(preet_qjs_set_phase(NULL, 1) == PREET_QJS_ERR_INVALID_ARG);
    preet_qjs_config cfg = preet_qjs_config_default();
    preet_qjs_vm *phase_vm = NULL;
    assert(preet_qjs_create(&cfg, &phase_vm) == PREET_QJS_OK);
    assert(preet_qjs_set_phase(phase_vm, 0) == PREET_QJS_OK);
    assert(preet_qjs_set_phase(phase_vm, 1) == PREET_QJS_OK);
    assert(preet_qjs_set_phase(phase_vm, 2) == PREET_QJS_ERR_INVALID_ARG);
    assert(preet_qjs_set_phase(phase_vm, -1) == PREET_QJS_ERR_INVALID_ARG);
    assert(preet_qjs_set_phase(phase_vm, 0) == PREET_QJS_OK);
    assert(preet_qjs_get_heap_limit(phase_vm) == PREET_QJS_STEADY_HEAP_BYTES);
    assert(preet_qjs_get_watchdog_ms(phase_vm) == PREET_QJS_STEADY_WATCHDOG_MS);
    preet_qjs_destroy(phase_vm);
}

static void test_null_accessors_and_idle_edges(void) {
    assert(preet_qjs_get_heap_limit(NULL) == 0u);
    assert(preet_qjs_get_last_used_ms(NULL) == 0u);
    assert(preet_qjs_is_active(NULL) == 0);
    assert(preet_qjs_idle_tick(NULL, 0u) == 0);
    assert(preet_qjs_idle_tick(NULL, UINT64_MAX) == 0);

    preet_qjs_config cfg = preet_qjs_config_default();
    preet_qjs_vm *vm = NULL;
    assert(preet_qjs_create(&cfg, &vm) == PREET_QJS_OK);
    assert(vm != NULL);
    assert(preet_qjs_get_last_used_ms(vm) == 0u);
    assert(preet_qjs_is_active(vm) == 0);

    /* A fresh inactive handle is never torn down by idle ticks. */
    assert(preet_qjs_idle_tick(vm, 0u) == 0);
    assert(preet_qjs_idle_tick(vm, UINT64_MAX) == 0);
    assert(preet_qjs_is_active(vm) == 0);
    preet_qjs_destroy(vm);
}

static void test_heap_limit_enforcement(void) {
    preet_qjs_config cfg = preet_qjs_config_default();
    preet_qjs_vm *vm = NULL;
    assert(preet_qjs_create(&cfg, &vm) == PREET_QJS_OK);
    assert(vm != NULL);
    assert(preet_qjs_get_heap_limit(vm) == PREET_QJS_HEAP_STEADY_BYTES);

    assert(preet_qjs_set_heap_limit(vm, 0u) == PREET_QJS_ERR_INVALID_ARG);
    assert(preet_qjs_get_heap_limit(vm) == PREET_QJS_HEAP_STEADY_BYTES);

    assert(preet_qjs_set_heap_limit(vm, SIZE_MAX) == PREET_QJS_ERR_HEAP_EXCEEDED);
    assert(preet_qjs_get_heap_limit(vm) == PREET_QJS_HEAP_STEADY_BYTES);

    assert(preet_qjs_set_heap_limit(vm, 1u) == PREET_QJS_OK);
    assert(preet_qjs_get_heap_limit(vm) == 1u);

    assert(preet_qjs_set_heap_limit(vm, PREET_QJS_HEAP_STEADY_BYTES) == PREET_QJS_OK);
    assert(preet_qjs_get_heap_limit(vm) == PREET_QJS_HEAP_STEADY_BYTES);

    assert(preet_qjs_set_heap_limit(vm, PREET_QJS_HEAP_PREPROCESS_BYTES) == PREET_QJS_OK);
    assert(preet_qjs_get_heap_limit(vm) == PREET_QJS_HEAP_PREPROCESS_BYTES);

    assert(preet_qjs_set_heap_limit(vm, PREET_QJS_HEAP_PREPROCESS_BYTES + 1u) == PREET_QJS_ERR_HEAP_EXCEEDED);
    assert(preet_qjs_get_heap_limit(vm) == PREET_QJS_HEAP_PREPROCESS_BYTES);

    preet_qjs_destroy(vm);
}

static void assert_invalid_eval_call(
    preet_qjs_vm *vm,
    const char *bundle,
    size_t bundle_len,
    const char *request,
    size_t request_len,
    char *out,
    size_t out_buf_size,
    size_t out_cap,
    uint64_t now_ms
) {
    size_t out_len = 1234u;
    memset(out, 'X', out_buf_size);
    preet_qjs_status st = preet_qjs_eval_jsc(
        vm, bundle, bundle_len, request, request_len,
        out, out_cap, &out_len, now_ms
    );
    assert(st == PREET_QJS_ERR_INVALID_ARG);
    assert(out_len == 0u);
    if (out_cap > 0u) {
        assert(out[0] == '\0');
        for (size_t i = 1u; i < out_buf_size; i++) {
            assert(out[i] == 'X');
        }
    } else {
        for (size_t i = 0u; i < out_buf_size; i++) {
            assert(out[i] == 'X');
        }
    }
}

static void test_eval_invalid_arguments(void) {
    preet_qjs_config cfg = preet_qjs_config_default();
    preet_qjs_vm *vm = NULL;
    assert(preet_qjs_create(&cfg, &vm) == PREET_QJS_OK);

    const char *bundle = "function jsc(x) { return x; }";
    const char *req = "{\"type\":\"player\",\"requests\":[]}";
    const size_t bundle_len = strlen(bundle);
    const size_t request_len = strlen(req);
    char out[16];

    assert_invalid_eval_call(NULL, bundle, bundle_len, req, request_len, out, sizeof(out), sizeof(out), 1u);
    assert_invalid_eval_call(vm, NULL, bundle_len, req, request_len, out, sizeof(out), sizeof(out), 1u);
    assert_invalid_eval_call(vm, bundle, 0u, req, request_len, out, sizeof(out), sizeof(out), 1u);
    assert_invalid_eval_call(vm, bundle, bundle_len, NULL, request_len, out, sizeof(out), sizeof(out), 1u);
    assert_invalid_eval_call(vm, bundle, bundle_len, req, 0u, out, sizeof(out), sizeof(out), 1u);
    assert_invalid_eval_call(vm, bundle, bundle_len, req, request_len, out, sizeof(out), 0u, 1u);

    /* NULL output buffer: only out_len is cleared. */
    size_t out_len = 1234u;
    assert(preet_qjs_eval_jsc(
        vm, bundle, bundle_len, req, request_len,
        NULL, sizeof(out), &out_len, 2u
    ) == PREET_QJS_ERR_INVALID_ARG);
    assert(out_len == 0u);

    /* NULL out_len: output buffer is still safely NUL-terminated. */
    memset(out, 'X', sizeof(out));
    assert(preet_qjs_eval_jsc(
        vm, bundle, bundle_len, req, request_len,
        out, sizeof(out), NULL, 3u
    ) == PREET_QJS_ERR_INVALID_ARG);
    assert(out[0] == '\0');
    for (size_t i = 1u; i < sizeof(out); i++) {
        assert(out[i] == 'X');
    }

    /* Rejected argument calls must not activate the VM or refresh last-used. */
    assert(preet_qjs_is_active(vm) == 0);
    assert(preet_qjs_get_last_used_ms(vm) == 0u);

    preet_qjs_destroy(vm);
}

static void test_stub_unavailable_and_idle_teardown(void) {
    preet_qjs_config cfg = preet_qjs_config_default();
    preet_qjs_vm *vm = NULL;
    assert(preet_qjs_create(&cfg, &vm) == PREET_QJS_OK);
    assert(preet_qjs_is_active(vm) == 0);

    const char *bundle = "function jsc(x) { return x; }";
    const char *req = "{\"type\":\"player\",\"requests\":[]}";
    char out[128];
    memset(out, 'X', sizeof(out));
    size_t out_len = 999u;

    /* Invalid eval args */
    assert(preet_qjs_eval_jsc(vm, NULL, 1u, req, strlen(req), out, sizeof(out), &out_len, 1000u) == PREET_QJS_ERR_INVALID_ARG);
    assert(out_len == 0u);
    assert(preet_qjs_eval_jsc(vm, bundle, 0u, req, strlen(req), out, sizeof(out), &out_len, 1000u) == PREET_QJS_ERR_INVALID_ARG);
    assert(preet_qjs_eval_jsc(vm, bundle, strlen(bundle), req, strlen(req), out, 0u, &out_len, 1000u) == PREET_QJS_ERR_INVALID_ARG);

#ifndef PREET_HAS_QUICKJS
    /* Stub backend must return UNAVAILABLE and never fabricate cipher output. */
    out_len = 42u;
    preet_qjs_status st = preet_qjs_eval_jsc(
        vm, bundle, strlen(bundle), req, strlen(req), out, sizeof(out), &out_len, 1000u
    );
    assert(st == PREET_QJS_ERR_UNAVAILABLE);
    assert(out_len == 0u);
    assert(out[0] == '\0');
    assert(preet_qjs_get_last_used_ms(vm) == 1000u);
    assert(preet_qjs_is_active(vm) == 1);

    /* Non-monotonic clock must not tear down. */
    assert(preet_qjs_idle_tick(vm, 500u) == 0);
    assert(preet_qjs_is_active(vm) == 1);

    /* Just before 20 s idle window: still active. */
    assert(preet_qjs_idle_tick(vm, 20999u) == 0);
    assert(preet_qjs_is_active(vm) == 1);

    /* At 20 s idle window: tears down cleanly. */
    assert(preet_qjs_idle_tick(vm, 21000u) == 1);
    assert(preet_qjs_is_active(vm) == 0);

    /* Repeated tick when inactive is a no-op. */
    assert(preet_qjs_idle_tick(vm, 50000u) == 0);
    assert(preet_qjs_is_active(vm) == 0);

    /* A later request reactivates the stub handle with deterministic boundaries. */
    out_len = 7u;
    st = preet_qjs_eval_jsc(
        vm, bundle, strlen(bundle), req, strlen(req), out, sizeof(out), &out_len, 60000u
    );
    assert(st == PREET_QJS_ERR_UNAVAILABLE);
    assert(out_len == 0u);
    assert(out[0] == '\0');
    assert(preet_qjs_get_last_used_ms(vm) == 60000u);
    assert(preet_qjs_is_active(vm) == 1);
    assert(preet_qjs_idle_tick(vm, 79999u) == 0);
    assert(preet_qjs_is_active(vm) == 1);
    assert(preet_qjs_idle_tick(vm, 80000u) == 1);
    assert(preet_qjs_is_active(vm) == 0);
#endif

    preet_qjs_destroy(vm);
}

#ifndef PREET_HAS_QUICKJS
static void test_stub_vectors_and_oversized_inputs(void) {
    preet_qjs_config cfg = preet_qjs_config_default();
    preet_qjs_vm *vm = NULL;
    assert(preet_qjs_create(&cfg, &vm) == PREET_QJS_OK);
    assert(vm != NULL);

    const char *bundle = "function jsc(request) { return request; }";
    static const char *const requests[] = {
        "{\"type\":\"player\",\"requests\":[{\"cipher\":\"synthetic-cipher-vector-0001\"}]}",
        "{\"type\":\"next\",\"requests\":[{\"n\":\"synthetic-nsig-vector-0001\",\"signatureCipher\":\"synthetic-cipher-vector-0002\"}]}",
        "{\"type\":\"player\",\"requests\":[]}"
    };
    char out[64];

    uint64_t now_ms = 1000u;
    for (size_t i = 0u; i < sizeof(requests) / sizeof(requests[0]); i++) {
        memset(out, 'Y', sizeof(out));
        size_t out_len = 777u;
        preet_qjs_status st = preet_qjs_eval_jsc(
            vm, bundle, strlen(bundle), requests[i], strlen(requests[i]),
            out, sizeof(out), &out_len, now_ms
        );
        /* The default stub shim supports no transform and must not fabricate one. */
        assert(st == PREET_QJS_ERR_UNAVAILABLE);
        assert(out_len == 0u);
        assert(out[0] == '\0');
        for (size_t j = 1u; j < sizeof(out); j++) {
            assert(out[j] == 'Y');
        }
        assert(preet_qjs_get_last_used_ms(vm) == now_ms);
        assert(preet_qjs_is_active(vm) == 1);
        now_ms += 10u;
    }

    /* Oversized declared script length: rejected before touching the VM. */
    uint64_t last_used_before = preet_qjs_get_last_used_ms(vm);
    memset(out, 'Y', sizeof(out));
    size_t out_len = 777u;
    preet_qjs_status st = preet_qjs_eval_jsc(
        vm, bundle, SIZE_MAX, requests[0], strlen(requests[0]),
        out, sizeof(out), &out_len, now_ms
    );
    assert(st == PREET_QJS_ERR_INVALID_ARG);
    assert(out_len == 0u);
    assert(out[0] == '\0');
    assert(preet_qjs_get_last_used_ms(vm) == last_used_before);
    for (size_t j = 1u; j < sizeof(out); j++) {
        assert(out[j] == 'Y');
    }

    /* Exact bundle cap + 1: rejected before touching the VM. */
    memset(out, 'Y', sizeof(out));
    out_len = 777u;
    st = preet_qjs_eval_jsc(
        vm, bundle, PREET_QJS_MAX_BUNDLE_BYTES + 1u, requests[0], strlen(requests[0]),
        out, sizeof(out), &out_len, now_ms + 5u
    );
    assert(st == PREET_QJS_ERR_INVALID_ARG);
    assert(out_len == 0u);
    assert(out[0] == '\0');
    assert(preet_qjs_get_last_used_ms(vm) == last_used_before);

    /* Oversized declared request length: safely rejected without reading memory. */
    memset(out, 'Y', sizeof(out));
    out_len = 777u;
    st = preet_qjs_eval_jsc(
        vm, bundle, strlen(bundle), requests[0], SIZE_MAX,
        out, sizeof(out), &out_len, now_ms + 10u
    );
    assert(st == PREET_QJS_ERR_INVALID_ARG);
    assert(out_len == 0u);
    assert(out[0] == '\0');
    assert(preet_qjs_get_last_used_ms(vm) == last_used_before);
    for (size_t j = 1u; j < sizeof(out); j++) {
        assert(out[j] == 'Y');
    }

    /* Exact request cap + 1: rejected before touching the VM. */
    memset(out, 'Y', sizeof(out));
    out_len = 777u;
    st = preet_qjs_eval_jsc(
        vm, bundle, strlen(bundle), requests[0], PREET_QJS_MAX_REQUEST_BYTES + 1u,
        out, sizeof(out), &out_len, now_ms + 15u
    );
    assert(st == PREET_QJS_ERR_INVALID_ARG);
    assert(out_len == 0u);
    assert(out[0] == '\0');
    assert(preet_qjs_get_last_used_ms(vm) == last_used_before);

    /* Minimum output capacity still NUL-terminates one byte without overflow. */
    char tiny[2] = {'X', 'Z'};
    out_len = 55u;
    st = preet_qjs_eval_jsc(
        vm, bundle, strlen(bundle), requests[0], strlen(requests[0]),
        tiny, 1u, &out_len, now_ms + 20u
    );
    assert(st == PREET_QJS_ERR_UNAVAILABLE);
    assert(out_len == 0u);
    assert(tiny[0] == '\0');
    assert(tiny[1] == 'Z');

    preet_qjs_destroy(vm);
}
#else
static void test_quickjs_oversized_bundle_len(void) {
    preet_qjs_config cfg = preet_qjs_config_default();
    preet_qjs_vm *vm = NULL;
    assert(preet_qjs_create(&cfg, &vm) == PREET_QJS_OK);
    assert(vm != NULL);

    char out[8];
    memset(out, 'X', sizeof(out));
    size_t out_len = 55u;
    preet_qjs_status st = preet_qjs_eval_jsc(
        vm, "x", SIZE_MAX, "{}", 2u, out, sizeof(out), &out_len, 1000u
    );
    assert(st == PREET_QJS_ERR_INVALID_ARG);
    assert(out_len == 0u);
    assert(out[0] == '\0');
    for (size_t i = 1u; i < sizeof(out); i++) {
        assert(out[i] == 'X');
    }

    preet_qjs_destroy(vm);
}

static void test_quickjs_sandbox_hardening(void) {
    preet_qjs_config cfg = preet_qjs_config_default();
    preet_qjs_vm *vm = NULL;
    assert(preet_qjs_create(&cfg, &vm) == PREET_QJS_OK);
    assert(vm != NULL);

    char out[64];
    size_t out_len = 123u;
    const char *req = "{\"n\":\"abc\"}";

    /* Oversized declared bundle length rejected before runtime allocation. */
    memset(out, 'X', sizeof(out));
    out_len = 123u;
    preet_qjs_status st = preet_qjs_eval_jsc(
        vm, "x", PREET_QJS_MAX_BUNDLE_BYTES + 1u, req, strlen(req),
        out, sizeof(out), &out_len, 1000u
    );
    assert(st == PREET_QJS_ERR_INVALID_ARG);
    assert(out_len == 0u);
    assert(out[0] == '\0');
    assert(preet_qjs_is_active(vm) == 0);

    /* Oversized declared request length rejected before runtime allocation. */
    memset(out, 'X', sizeof(out));
    out_len = 123u;
    st = preet_qjs_eval_jsc(
        vm, "function jsc(x){return x;}", 25u, "{}", PREET_QJS_MAX_REQUEST_BYTES + 1u,
        out, sizeof(out), &out_len, 1000u
    );
    assert(st == PREET_QJS_ERR_INVALID_ARG);
    assert(out_len == 0u);
    assert(out[0] == '\0');
    assert(preet_qjs_is_active(vm) == 0);

    /* Infinite loop aborted by the 250 ms steady watchdog. */
    const char *loop_bundle = "function jsc(x) { while (true) {} return x; }";
    out_len = 123u;
    st = preet_qjs_eval_jsc(
        vm, loop_bundle, strlen(loop_bundle), req, strlen(req),
        out, sizeof(out), &out_len, 2000u
    );
    assert(st == PREET_QJS_ERR_TIMED_OUT);
    assert(out_len == 0u);
    assert(out[0] == '\0');
    assert(preet_qjs_is_active(vm) == 0);

    /* OOM allocation beyond the 32 MiB steady heap fails closed. */
    const char *oom_bundle = "function jsc(x) { var b = new Uint8Array(64 * 1024 * 1024); return '' + b.length; }";
    out_len = 123u;
    st = preet_qjs_eval_jsc(
        vm, oom_bundle, strlen(oom_bundle), req, strlen(req),
        out, sizeof(out), &out_len, 3000u
    );
    assert(st == PREET_QJS_ERR_HEAP_EXCEEDED);
    assert(out_len == 0u);
    assert(out[0] == '\0');
    assert(preet_qjs_is_active(vm) == 0);

    preet_qjs_destroy(vm);
    puts("  [PASS] QuickJS-NG sandbox hardening: oversized inputs, infinite-loop timeout, OOM");
}

static void test_quickjs_real_n_and_sig_fixtures_and_budgets(void) {
    preet_qjs_config cfg = preet_qjs_config_default();
    preet_qjs_vm *vm = NULL;
    assert(preet_qjs_create(&cfg, &vm) == PREET_QJS_OK);

    /* Phase 1: Cold preprocess budget (128 MiB desktop / 96 MiB Android, 3000 ms). */
    assert(preet_qjs_set_phase(vm, 1) == PREET_QJS_OK);
    assert(preet_qjs_get_heap_limit(vm) == PREET_QJS_HEAP_PREPROCESS_BYTES);
    assert(preet_qjs_get_watchdog_ms(vm) == PREET_QJS_PREPROCESS_WATCHDOG_MS);

    /* Phase 2: Steady solve budget (32 MiB, 250 ms). */
    assert(preet_qjs_set_phase(vm, 0) == PREET_QJS_OK);
    assert(preet_qjs_get_heap_limit(vm) == PREET_QJS_STEADY_HEAP_BYTES);
    assert(preet_qjs_get_watchdog_ms(vm) == PREET_QJS_STEADY_WATCHDOG_MS);

    /* Real JS n-transform + sig-cipher fixture executed in QuickJS-NG. */
    const char *bundle =
        "function solveN(s) { return s.split('').reverse().join('') + '_n2'; }\n"
        "function solveSig(s) { var a = s.split(''); var t = a[0]; a[0] = a[a.length-1]; a[a.length-1] = t; return a.slice(1).join(''); }\n"
        "function jsc(reqStr) {\n"
        "  var r = JSON.parse(reqStr);\n"
        "  var out = { n: solveN(r.n), sig: solveSig(r.sig) };\n"
        "  return JSON.stringify(out);\n"
        "}\n";
    const char *req = "{\"n\":\"abc123\",\"sig\":\"XsigBodyY\"}";
    char out[256];
    size_t out_len = 0;

    preet_qjs_status st = preet_qjs_eval_jsc(
        vm, bundle, strlen(bundle), req, strlen(req), out, sizeof(out), &out_len, 10000u
    );
    assert(st == PREET_QJS_OK);
    assert(out_len > 0);
    assert(strcmp(out, "{\"n\":\"321cba_n2\",\"sig\":\"sigBodyX\"}") == 0);
    assert(preet_qjs_is_active(vm) == 1);

    /* 20 s idle teardown destroys runtime cleanly. */
    assert(preet_qjs_idle_tick(vm, 29999u) == 0);
    assert(preet_qjs_is_active(vm) == 1);
    assert(preet_qjs_idle_tick(vm, 30000u) == 1);
    assert(preet_qjs_is_active(vm) == 0);

    /* Infinite loop must be aborted by 250 ms watchdog and tear down runtime. */
    const char *loop_bundle = "function jsc(x) { while (true) {} return x; }";
    st = preet_qjs_eval_jsc(
        vm, loop_bundle, strlen(loop_bundle), req, strlen(req), out, sizeof(out), &out_len, 40000u
    );
    assert(st == PREET_QJS_ERR_TIMED_OUT);
    assert(preet_qjs_is_active(vm) == 0);

    /* OOM allocation (>32 MiB steady heap) must fail closed with HEAP_EXCEEDED and tear down. */
    const char *oom_bundle = "function jsc(x) { var b = new Uint8Array(64 * 1024 * 1024); return '' + b.length; }";
    st = preet_qjs_eval_jsc(
        vm, oom_bundle, strlen(oom_bundle), req, strlen(req), out, sizeof(out), &out_len, 50000u
    );
    assert(st == PREET_QJS_ERR_HEAP_EXCEEDED);
    assert(preet_qjs_is_active(vm) == 0);

    preet_qjs_destroy(vm);
    puts("  [PASS] QuickJS-NG real n+sig fixtures, 2-phase budgets, 250ms watchdog, 32MiB OOM, 20s idle teardown");
}
#endif

int main(void) {
    test_config_defaults();
    test_sandbox_limits();
    test_invalid_args();
    test_null_accessors_and_idle_edges();
    test_heap_limit_enforcement();
    test_eval_invalid_arguments();
    test_stub_unavailable_and_idle_teardown();
#ifndef PREET_HAS_QUICKJS
    test_stub_vectors_and_oversized_inputs();
#else
    test_quickjs_oversized_bundle_len();
    test_quickjs_sandbox_hardening();
    test_quickjs_real_n_and_sig_fixtures_and_budgets();
#endif
    puts("PASS: test_quickjs_shim");
    return 0;
}
