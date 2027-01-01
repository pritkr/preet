#ifndef PREET_QUICKJS_SHIM_H
#define PREET_QUICKJS_SHIM_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/* Two-phase QuickJS-NG sandbox budget (Neon low locked spec). */
/* Cold preprocess phase (base.js once per player): */
#define PREET_QJS_PREPROCESS_HEAP_ANDROID_BYTES (100663296u)  /* 96 MiB  */
#define PREET_QJS_PREPROCESS_HEAP_DESKTOP_BYTES (134217728u)  /* 128 MiB */
#define PREET_QJS_PREPROCESS_STACK_BYTES        (1048576u)    /* 1 MiB   */
#define PREET_QJS_PREPROCESS_WATCHDOG_MS        (3000u)       /* 3 s     */

/* Steady solve phase (sig/n per track): */
#define PREET_QJS_STEADY_HEAP_BYTES             (33554432u)   /* 32 MiB  */
#define PREET_QJS_STEADY_STACK_BYTES            (524288u)     /* 512 KiB */
#define PREET_QJS_STEADY_WATCHDOG_MS            (250u)        /* 250 ms  */

/* Idle teardown window: */
#define PREET_QJS_IDLE_TEARDOWN_MS              (20000u)      /* 20 s    */

/* Hard input safety caps (rejected before any allocation/copy). */
#define PREET_QJS_MAX_BUNDLE_BYTES              (16777216u)   /* 16 MiB  */
#define PREET_QJS_MAX_REQUEST_BYTES             (1048576u)    /* 1 MiB   */

/* Platform-selected defaults and compatibility aliases. */
#ifdef __ANDROID__
#define PREET_QJS_HEAP_PREPROCESS_BYTES PREET_QJS_PREPROCESS_HEAP_ANDROID_BYTES
#else
#define PREET_QJS_HEAP_PREPROCESS_BYTES PREET_QJS_PREPROCESS_HEAP_DESKTOP_BYTES
#endif
#define PREET_QJS_HEAP_STEADY_BYTES     PREET_QJS_STEADY_HEAP_BYTES
#define PREET_QJS_WATCHDOG_MS           PREET_QJS_STEADY_WATCHDOG_MS

/* Status codes aligned with preet_contract::SolverErrKind. */
typedef enum preet_qjs_status {
    PREET_QJS_OK = 0,
    PREET_QJS_ERR_MANIFEST_INVALID = 1,
    PREET_QJS_ERR_HASH_MISMATCH = 2,
    PREET_QJS_ERR_HEAP_EXCEEDED = 3,
    PREET_QJS_ERR_TIMED_OUT = 4,
    PREET_QJS_ERR_VM_FAILED = 5,
    PREET_QJS_ERR_UNAVAILABLE = 6,
    PREET_QJS_ERR_INVALID_ARG = 7
} preet_qjs_status;

typedef struct preet_qjs_config {
    size_t heap_steady_bytes;
    size_t heap_preprocess_bytes;
    size_t stack_steady_bytes;
    size_t stack_preprocess_bytes;
    uint32_t watchdog_ms;
    uint32_t preprocess_watchdog_ms;
    uint32_t idle_teardown_ms;
} preet_qjs_config;

typedef struct preet_qjs_vm preet_qjs_vm;

/* Returns the default sandbox configuration. */
preet_qjs_config preet_qjs_config_default(void);

/* Creates a sandboxed QuickJS-NG VM handle (lazy runtime allocation). */
preet_qjs_status preet_qjs_create(const preet_qjs_config *cfg, preet_qjs_vm **out_vm);

/* Evaluates a jsc() request against the verified yt.solver.lib.min.js bundle. */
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
);

/* Updates the active heap cap; must satisfy 1 <= max_bytes <= heap_preprocess_bytes. */
preet_qjs_status preet_qjs_set_heap_limit(preet_qjs_vm *vm, size_t max_bytes);

/*
 * Checks whether the VM has been idle for at least idle_teardown_ms.
 * Tears down any live runtime state when expired.
 * Returns 1 if idle teardown occurred, 0 otherwise.
 */
int preet_qjs_idle_tick(preet_qjs_vm *vm, uint64_t now_ms);

/* Destroys the VM handle and releases all associated memory. Safe on NULL. */
void preet_qjs_destroy(preet_qjs_vm *vm);

/* Creates a sandboxed QuickJS-NG VM handle using default two-phase limits (flat FFI helper). */
preet_qjs_status preet_qjs_create_default(preet_qjs_vm **out_vm);

/* Switches VM budgets between steady (0: 32 MiB / 512 KiB / 250 ms) and preprocess (1: 96/128 MiB / 1 MiB / 3000 ms). */
preet_qjs_status preet_qjs_set_phase(preet_qjs_vm *vm, int is_preprocess);

/* Small state accessors for diagnostics and tests. */
size_t preet_qjs_get_heap_limit(const preet_qjs_vm *vm);
size_t preet_qjs_get_stack_limit(const preet_qjs_vm *vm);
uint32_t preet_qjs_get_watchdog_ms(const preet_qjs_vm *vm);
uint64_t preet_qjs_get_last_used_ms(const preet_qjs_vm *vm);
int preet_qjs_is_active(const preet_qjs_vm *vm);

#ifdef __cplusplus
}
#endif

#endif /* PREET_QUICKJS_SHIM_H */
