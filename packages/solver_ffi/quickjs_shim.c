#define _POSIX_C_SOURCE 200809L
#include "quickjs_shim.h"

#include <stdlib.h>
#include <string.h>

#if defined(PREET_USE_QUICKJS) && !defined(PREET_HAS_QUICKJS)
#define PREET_HAS_QUICKJS 1
#endif

#ifdef PREET_HAS_QUICKJS
#include <quickjs.h>
#include <time.h>
#endif

struct preet_qjs_vm {
    preet_qjs_config cfg;
    size_t heap_limit_bytes;
    size_t stack_limit_bytes;
    uint32_t active_watchdog_ms;
    uint64_t last_used_ms;
    int active;
#ifdef PREET_HAS_QUICKJS
    JSRuntime *rt;
    JSContext *ctx;
    uint64_t deadline_ms;
#endif
};

preet_qjs_config preet_qjs_config_default(void) {
    preet_qjs_config cfg;
    cfg.heap_steady_bytes = PREET_QJS_STEADY_HEAP_BYTES;
    cfg.heap_preprocess_bytes = PREET_QJS_HEAP_PREPROCESS_BYTES;
    cfg.stack_steady_bytes = PREET_QJS_STEADY_STACK_BYTES;
    cfg.stack_preprocess_bytes = PREET_QJS_PREPROCESS_STACK_BYTES;
    cfg.watchdog_ms = PREET_QJS_STEADY_WATCHDOG_MS;
    cfg.preprocess_watchdog_ms = PREET_QJS_PREPROCESS_WATCHDOG_MS;
    cfg.idle_teardown_ms = PREET_QJS_IDLE_TEARDOWN_MS;
    return cfg;
}

static int preet_qjs_config_valid(const preet_qjs_config *cfg) {
    if (cfg == NULL) {
        return 0;
    }
    if (cfg->heap_steady_bytes == 0 || cfg->heap_preprocess_bytes < cfg->heap_steady_bytes) {
        return 0;
    }
    if (cfg->stack_steady_bytes == 0 || cfg->stack_preprocess_bytes < cfg->stack_steady_bytes) {
        return 0;
    }
    if (cfg->watchdog_ms == 0 || cfg->preprocess_watchdog_ms < cfg->watchdog_ms || cfg->idle_teardown_ms == 0) {
        return 0;
    }
    return 1;
}

static void preet_qjs_teardown_runtime(preet_qjs_vm *vm) {
#ifdef PREET_HAS_QUICKJS
    if (vm->ctx != NULL) {
        JS_FreeContext(vm->ctx);
        vm->ctx = NULL;
    }
    if (vm->rt != NULL) {
        JS_FreeRuntime(vm->rt);
        vm->rt = NULL;
    }
    vm->deadline_ms = 0;
#endif
    vm->active = 0;
}

#ifdef PREET_HAS_QUICKJS
static int preet_qjs_monotonic_ms(uint64_t *out_ms) {
    struct timespec ts;
    if (clock_gettime(CLOCK_MONOTONIC, &ts) != 0) {
        return -1;
    }
    if (ts.tv_sec < 0) {
        return -1;
    }
    *out_ms = (uint64_t)ts.tv_sec * 1000u + (uint64_t)(ts.tv_nsec / 1000000L);
    return 0;
}

static int preet_qjs_is_oom_exception(JSContext *ctx, JSValue exc) {
    if (JS_IsNull(exc)) {
        return 1;
    }
    const char *msg = JS_ToCString(ctx, exc);
    if (msg == NULL) {
        return 1;
    }
    int oom = (strstr(msg, "out of memory") != NULL || strstr(msg, "OutOfMemory") != NULL);
    JS_FreeCString(ctx, msg);
    return oom;
}

static int preet_qjs_interrupt_handler(JSRuntime *rt, void *opaque) {
    (void)rt;
    const preet_qjs_vm *vm = (const preet_qjs_vm *)opaque;
    uint64_t now_ms = 0;
    if (vm == NULL || vm->deadline_ms == 0) {
        return 0;
    }
    if (preet_qjs_monotonic_ms(&now_ms) != 0) {
        /* Fail closed if monotonic clock stops working mid-eval. */
        return 1;
    }
    return now_ms >= vm->deadline_ms ? 1 : 0;
}

static preet_qjs_status preet_qjs_ensure_runtime(preet_qjs_vm *vm) {
    if (vm->rt != NULL && vm->ctx != NULL) {
        return PREET_QJS_OK;
    }
    vm->rt = JS_NewRuntime();
    if (vm->rt == NULL) {
        return PREET_QJS_ERR_VM_FAILED;
    }
    JS_SetMemoryLimit(vm->rt, vm->heap_limit_bytes);
    JS_SetMaxStackSize(vm->rt, vm->stack_limit_bytes);
    JS_SetInterruptHandler(vm->rt, preet_qjs_interrupt_handler, vm);

    vm->ctx = JS_NewContext(vm->rt);
    if (vm->ctx == NULL) {
        JS_FreeRuntime(vm->rt);
        vm->rt = NULL;
        return PREET_QJS_ERR_VM_FAILED;
    }
    vm->active = 1;
    return PREET_QJS_OK;
}
#endif

preet_qjs_status preet_qjs_create(const preet_qjs_config *cfg, preet_qjs_vm **out_vm) {
    if (out_vm == NULL) {
        return PREET_QJS_ERR_INVALID_ARG;
    }
    *out_vm = NULL;

    if (!preet_qjs_config_valid(cfg)) {
        return PREET_QJS_ERR_INVALID_ARG;
    }

    preet_qjs_vm *vm = (preet_qjs_vm *)calloc(1, sizeof(*vm));
    if (vm == NULL) {
        return PREET_QJS_ERR_VM_FAILED;
    }

    vm->cfg = *cfg;
    vm->heap_limit_bytes = cfg->heap_steady_bytes;
    vm->stack_limit_bytes = cfg->stack_steady_bytes;
    vm->active_watchdog_ms = cfg->watchdog_ms;
    vm->last_used_ms = 0;
    vm->active = 0;

    *out_vm = vm;
    return PREET_QJS_OK;
}

preet_qjs_status preet_qjs_create_default(preet_qjs_vm **out_vm) {
    preet_qjs_config cfg = preet_qjs_config_default();
    return preet_qjs_create(&cfg, out_vm);
}

preet_qjs_status preet_qjs_set_phase(preet_qjs_vm *vm, int is_preprocess) {
    if (vm == NULL) {
        return PREET_QJS_ERR_INVALID_ARG;
    }
    if (is_preprocess != 0 && is_preprocess != 1) {
        return PREET_QJS_ERR_INVALID_ARG;
    }
    if (is_preprocess) {
        vm->heap_limit_bytes = vm->cfg.heap_preprocess_bytes;
        vm->stack_limit_bytes = vm->cfg.stack_preprocess_bytes;
        vm->active_watchdog_ms = vm->cfg.preprocess_watchdog_ms;
    } else {
        vm->heap_limit_bytes = vm->cfg.heap_steady_bytes;
        vm->stack_limit_bytes = vm->cfg.stack_steady_bytes;
        vm->active_watchdog_ms = vm->cfg.watchdog_ms;
    }
#ifdef PREET_HAS_QUICKJS
    if (vm->rt != NULL) {
        JS_SetMemoryLimit(vm->rt, vm->heap_limit_bytes);
        JS_SetMaxStackSize(vm->rt, vm->stack_limit_bytes);
    }
#endif
    return PREET_QJS_OK;
}

preet_qjs_status preet_qjs_set_heap_limit(preet_qjs_vm *vm, size_t max_bytes) {
    if (vm == NULL || max_bytes == 0) {
        return PREET_QJS_ERR_INVALID_ARG;
    }
    if (max_bytes > vm->cfg.heap_preprocess_bytes) {
        return PREET_QJS_ERR_HEAP_EXCEEDED;
    }

    vm->heap_limit_bytes = max_bytes;
#ifdef PREET_HAS_QUICKJS
    if (vm->rt != NULL) {
        JS_SetMemoryLimit(vm->rt, max_bytes);
    }
#endif
    return PREET_QJS_OK;
}

int preet_qjs_idle_tick(preet_qjs_vm *vm, uint64_t now_ms) {
    if (vm == NULL) {
        return 0;
    }
    if (!vm->active) {
        return 0;
    }
    if (now_ms < vm->last_used_ms) {
        return 0;
    }
    if ((now_ms - vm->last_used_ms) >= (uint64_t)vm->cfg.idle_teardown_ms) {
        preet_qjs_teardown_runtime(vm);
        return 1;
    }
    return 0;
}

preet_qjs_status preet_qjs_eval_jsc(
    preet_qjs_vm *vm,
    const char *bundle_js,
    size_t bundle_len,
    const char *request_json,
    size_t request_len,
    char *out_buf,
    size_t out_cap,
    size_t *out_len,
    uint64_t now_ms
) {
    if (out_len != NULL) {
        *out_len = 0;
    }
    if (out_buf != NULL && out_cap > 0) {
        out_buf[0] = '\0';
    }
    if (vm == NULL || bundle_js == NULL || bundle_len == 0 ||
        request_json == NULL || request_len == 0 ||
        out_buf == NULL || out_cap == 0 || out_len == NULL) {
        return PREET_QJS_ERR_INVALID_ARG;
    }

    if (bundle_len > PREET_QJS_MAX_BUNDLE_BYTES || request_len > PREET_QJS_MAX_REQUEST_BYTES) {
        return PREET_QJS_ERR_INVALID_ARG;
    }

    vm->last_used_ms = now_ms;

#ifdef PREET_HAS_QUICKJS
    preet_qjs_status init_status = preet_qjs_ensure_runtime(vm);
    if (init_status != PREET_QJS_OK) {
        return init_status;
    }

    /* JS_Eval requires a NUL-terminated buffer at bundle_buf[bundle_len]. */
    char *bundle_buf = (char *)malloc(bundle_len + 1u);
    if (bundle_buf == NULL) {
        return PREET_QJS_ERR_VM_FAILED;
    }
    memcpy(bundle_buf, bundle_js, bundle_len);
    bundle_buf[bundle_len] = '\0';

    uint64_t start_ms = 0;
    if (preet_qjs_monotonic_ms(&start_ms) != 0) {
        free(bundle_buf);
        return PREET_QJS_ERR_VM_FAILED;
    }
    {
        uint64_t watchdog_ms = (uint64_t)vm->active_watchdog_ms;
        vm->deadline_ms = (start_ms > UINT64_MAX - watchdog_ms) ? UINT64_MAX : (start_ms + watchdog_ms);
    }

    JSValue val = JS_Eval(vm->ctx, bundle_buf, bundle_len, "yt.solver.lib.min.js", JS_EVAL_TYPE_GLOBAL);
    free(bundle_buf);
    if (JS_IsException(val)) {
        JSValue exc = JS_GetException(vm->ctx);
        uint64_t check_ms = 0;
        int is_timeout = (preet_qjs_monotonic_ms(&check_ms) != 0) || (check_ms >= vm->deadline_ms);
        int is_oom = !is_timeout && preet_qjs_is_oom_exception(vm->ctx, exc);
        JS_FreeValue(vm->ctx, exc);
        JS_FreeValue(vm->ctx, val);
        vm->deadline_ms = 0;
        if (is_timeout) {
            preet_qjs_teardown_runtime(vm);
            return PREET_QJS_ERR_TIMED_OUT;
        }
        if (is_oom) {
            preet_qjs_teardown_runtime(vm);
            return PREET_QJS_ERR_HEAP_EXCEEDED;
        }
        return PREET_QJS_ERR_VM_FAILED;
    }
    JS_FreeValue(vm->ctx, val);

    /* Invoke global jsc(request_json) entry point. */
    JSValue global = JS_GetGlobalObject(vm->ctx);
    JSValue jsc_fn = JS_GetPropertyStr(vm->ctx, global, "jsc");
    if (!JS_IsFunction(vm->ctx, jsc_fn)) {
        JS_FreeValue(vm->ctx, jsc_fn);
        JS_FreeValue(vm->ctx, global);
        vm->deadline_ms = 0;
        return PREET_QJS_ERR_VM_FAILED;
    }

    JSValue arg = JS_NewStringLen(vm->ctx, request_json, request_len);
    if (JS_IsException(arg)) {
        JSValue exc = JS_GetException(vm->ctx);
        int is_oom = preet_qjs_is_oom_exception(vm->ctx, exc);
        JS_FreeValue(vm->ctx, exc);
        JS_FreeValue(vm->ctx, arg);
        JS_FreeValue(vm->ctx, jsc_fn);
        JS_FreeValue(vm->ctx, global);
        vm->deadline_ms = 0;
        if (is_oom) {
            preet_qjs_teardown_runtime(vm);
            return PREET_QJS_ERR_HEAP_EXCEEDED;
        }
        return PREET_QJS_ERR_VM_FAILED;
    }
    JSValue res = JS_Call(vm->ctx, jsc_fn, global, 1, &arg);
    JS_FreeValue(vm->ctx, arg);
    JS_FreeValue(vm->ctx, jsc_fn);
    JS_FreeValue(vm->ctx, global);

    if (JS_IsException(res)) {
        JSValue exc = JS_GetException(vm->ctx);
        uint64_t check_ms = 0;
        int is_timeout = (preet_qjs_monotonic_ms(&check_ms) != 0) || (check_ms >= vm->deadline_ms);
        int is_oom = !is_timeout && preet_qjs_is_oom_exception(vm->ctx, exc);
        JS_FreeValue(vm->ctx, exc);
        JS_FreeValue(vm->ctx, res);
        vm->deadline_ms = 0;
        if (is_timeout) {
            preet_qjs_teardown_runtime(vm);
            return PREET_QJS_ERR_TIMED_OUT;
        }
        if (is_oom) {
            preet_qjs_teardown_runtime(vm);
            return PREET_QJS_ERR_HEAP_EXCEEDED;
        }
        return PREET_QJS_ERR_VM_FAILED;
    }

    size_t str_len = 0;
    const char *str = JS_ToCStringLen(vm->ctx, &str_len, res);
    JS_FreeValue(vm->ctx, res);
    vm->deadline_ms = 0;

    if (str == NULL) {
        JSValue exc = JS_GetException(vm->ctx);
        int is_oom = !JS_IsNull(exc) && preet_qjs_is_oom_exception(vm->ctx, exc);
        JS_FreeValue(vm->ctx, exc);
        if (is_oom) {
            preet_qjs_teardown_runtime(vm);
            return PREET_QJS_ERR_HEAP_EXCEEDED;
        }
        return PREET_QJS_ERR_VM_FAILED;
    }
    if (str_len >= out_cap) {
        JS_FreeCString(vm->ctx, str);
        return PREET_QJS_ERR_INVALID_ARG;
    }

    memcpy(out_buf, str, str_len);
    out_buf[str_len] = '\0';
    *out_len = str_len;
    JS_FreeCString(vm->ctx, str);
    return PREET_QJS_OK;
#else
    /* Stub backend: mark active so idle teardown can be tracked, never fake a cipher result. */
    vm->active = 1;
    out_buf[0] = '\0';
    return PREET_QJS_ERR_UNAVAILABLE;
#endif
}

void preet_qjs_destroy(preet_qjs_vm *vm) {
    if (vm == NULL) {
        return;
    }
    preet_qjs_teardown_runtime(vm);
    free(vm);
}

size_t preet_qjs_get_heap_limit(const preet_qjs_vm *vm) {
    return vm != NULL ? vm->heap_limit_bytes : 0;
}

size_t preet_qjs_get_stack_limit(const preet_qjs_vm *vm) {
    return vm != NULL ? vm->stack_limit_bytes : 0;
}

uint32_t preet_qjs_get_watchdog_ms(const preet_qjs_vm *vm) {
    return vm != NULL ? vm->active_watchdog_ms : 0;
}

uint64_t preet_qjs_get_last_used_ms(const preet_qjs_vm *vm) {
    return vm != NULL ? vm->last_used_ms : 0;
}

int preet_qjs_is_active(const preet_qjs_vm *vm) {
    return vm != NULL ? vm->active : 0;
}
