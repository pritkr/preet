/*
 * Preet Android JNI shim (C11).
 *
 * Bridges:
 *  - dev.preet.music.core.PreetCoreBridge      -> packages/runtime/preet_core_abi.h (8 symbols)
 *  - dev.preet.music.core.PreetDspAudioProcessor -> packages/audio_rt/boost_limiter.h
 *
 * RT-safety invariant:
 *  - nativeProcessInterleavedF32 performs ZERO alloc, lock, log, or IPC.
 */

#include <jni.h>
#include <limits.h>
#include <stddef.h>
#include <stdint.h>
#include <stdlib.h>

#include "boost_limiter.h"
#include "preet_core_abi.h"
#include "preet_host_registry.h"

/* -------------------------------------------------------------------------- */
/* Host Instance Slot                                                         */
/* -------------------------------------------------------------------------- */

typedef struct preet_host_instance {
    uint64_t        core_handle;
    size_t          config_len;
    pthread_mutex_t state_mu;
    uint8_t         shutting_down;
} preet_host_instance_t;

static void preet_host_instance_teardown(void *payload, void *ctx) {
    preet_host_instance_t *inst = (preet_host_instance_t *)payload;
    int32_t *out_rc = (int32_t *)ctx;
    int32_t rc = PREET_OK;
    if (inst == NULL) {
        return;
    }
    if (inst->core_handle != 0u) {
        rc = preet_destroy(inst->core_handle);
        inst->core_handle = 0u;
    }
    (void)pthread_mutex_destroy(&inst->state_mu);
    free(inst);
    if (out_rc != NULL) {
        *out_rc = rc;
    }
}

static int32_t preet_host_lock_state(
    preet_host_registry_t  *reg,
    uint64_t                handle,
    preet_host_instance_t **out_inst,
    uint64_t               *out_core_handle,
    uint8_t                *out_shutting_down
) {
    void *payload = NULL;
    int32_t rc = preet_host_registry_lookup_lock(reg, handle, &payload);
    if (rc != PREET_OK) {
        return rc;
    }
    preet_host_instance_t *inst = (preet_host_instance_t *)payload;
    if (inst == NULL) {
        (void)preet_host_registry_unlock(reg, handle);
        return PREET_ERR_INVALID_HANDLE;
    }
    if (pthread_mutex_lock(&inst->state_mu) != 0) {
        (void)preet_host_registry_unlock(reg, handle);
        return PREET_ERR_INTERNAL;
    }
    uint64_t core_handle = inst->core_handle;
    uint8_t shutting_down = inst->shutting_down;
    (void)pthread_mutex_unlock(&inst->state_mu);

    if (core_handle == 0u) {
        (void)preet_host_registry_unlock(reg, handle);
        return PREET_ERR_INVALID_HANDLE;
    }
    if (out_inst != NULL) {
        *out_inst = inst;
    }
    if (out_core_handle != NULL) {
        *out_core_handle = core_handle;
    }
    if (out_shutting_down != NULL) {
        *out_shutting_down = shutting_down;
    }
    return PREET_OK;
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

static int32_t preet_validate_direct_buffer(
    JNIEnv   *env,
    jobject   buf,
    jint      out_cap,
    uint8_t **out_ptr
) {
    if (out_cap < 0) {
        return PREET_ERR_INVALID_ARG;
    }
    if (out_cap == 0) {
        *out_ptr = NULL;
        return PREET_OK;
    }
    if (buf == NULL) {
        return PREET_ERR_INVALID_ARG;
    }
    void *addr = (*env)->GetDirectBufferAddress(env, buf);
    jlong cap = (*env)->GetDirectBufferCapacity(env, buf);
    if (addr == NULL || cap < (jlong)out_cap) {
        return PREET_ERR_INVALID_ARG;
    }
    *out_ptr = (uint8_t *)addr;
    return PREET_OK;
}

/* -------------------------------------------------------------------------- */
/* PreetCoreBridge (dev.preet.music.core.PreetCoreBridge)                     */
/* -------------------------------------------------------------------------- */

JNIEXPORT jint JNICALL
Java_dev_preet_music_core_PreetCoreBridge_preetAbiVersion(
    JNIEnv  *env,
    jobject  thiz
) {
    (void)env;
    (void)thiz;
    return (jint)preet_abi_version();
}

JNIEXPORT jint JNICALL
Java_dev_preet_music_core_PreetCoreBridge_preetCreate(
    JNIEnv     *env,
    jobject     thiz,
    jbyteArray  config,
    jint        config_len,
    jlongArray  out_handle
) {
    (void)thiz;
    if (out_handle == NULL || config_len < 0) {
        return PREET_ERR_INVALID_ARG;
    }
    if ((*env)->GetArrayLength(env, out_handle) < 1) {
        return PREET_ERR_INVALID_ARG;
    }
    if (config == NULL && config_len > 0) {
        return PREET_ERR_INVALID_ARG;
    }
    if (config != NULL && (*env)->GetArrayLength(env, config) < config_len) {
        return PREET_ERR_INVALID_ARG;
    }

    preet_host_instance_t *inst =
        (preet_host_instance_t *)calloc(1u, sizeof(*inst));
    if (inst == NULL) {
        return PREET_ERR_INTERNAL;
    }
    if (pthread_mutex_init(&inst->state_mu, NULL) != 0) {
        free(inst);
        return PREET_ERR_INTERNAL;
    }

    jbyte *cfg_bytes = NULL;
    if (config != NULL && config_len > 0) {
        cfg_bytes = (*env)->GetByteArrayElements(env, config, NULL);
        if (cfg_bytes == NULL) {
            (void)pthread_mutex_destroy(&inst->state_mu);
            free(inst);
            return PREET_ERR_INTERNAL;
        }
    }

    uint64_t core_handle = 0u;
    int32_t rc = preet_create(
        (const uint8_t *)cfg_bytes,
        (size_t)config_len,
        &core_handle
    );

    if (cfg_bytes != NULL) {
        (*env)->ReleaseByteArrayElements(env, config, cfg_bytes, JNI_ABORT);
    }

    if (rc == PREET_OK && core_handle == 0u) {
        rc = PREET_ERR_INTERNAL;
    }
    if (rc != PREET_OK) {
        (void)pthread_mutex_destroy(&inst->state_mu);
        free(inst);
        return (jint)rc;
    }

    inst->core_handle = core_handle;
    inst->config_len = (size_t)config_len;
    inst->shutting_down = 0u;

    uint64_t host_handle = 0u;
    int32_t reg_rc = preet_host_registry_create(
        preet_host_registry_default(),
        inst,
        &host_handle
    );
    if (reg_rc != PREET_OK) {
        (void)preet_destroy(core_handle);
        (void)pthread_mutex_destroy(&inst->state_mu);
        free(inst);
        return (jint)reg_rc;
    }

    jlong out = (jlong)host_handle;
    (*env)->SetLongArrayRegion(env, out_handle, 0, 1, &out);
    return PREET_OK;
}

JNIEXPORT jint JNICALL
Java_dev_preet_music_core_PreetCoreBridge_preetSubmit(
    JNIEnv     *env,
    jobject     thiz,
    jlong       handle,
    jbyteArray  req,
    jint        req_len,
    jlongArray  out_request_id
) {
    (void)thiz;
    if (req == NULL || out_request_id == NULL || req_len < 0) {
        return PREET_ERR_INVALID_ARG;
    }
    if ((*env)->GetArrayLength(env, out_request_id) < 1) {
        return PREET_ERR_INVALID_ARG;
    }
    if ((*env)->GetArrayLength(env, req) < req_len) {
        return PREET_ERR_INVALID_ARG;
    }
    if ((size_t)req_len > PREET_MAX_CONTROL_FRAME_BYTES) {
        return PREET_ERR_FRAME_TOO_LARGE;
    }

    preet_host_registry_t *reg = preet_host_registry_default();
    uint64_t core_handle = 0u;
    uint8_t shutting_down = 0u;
    int32_t lock_rc = preet_host_lock_state(
        reg,
        (uint64_t)handle,
        NULL,
        &core_handle,
        &shutting_down
    );
    if (lock_rc != PREET_OK) {
        return (jint)lock_rc;
    }
    if (shutting_down) {
        (void)preet_host_registry_unlock(reg, (uint64_t)handle);
        return PREET_ERR_SHUTTING_DOWN;
    }

    jbyte *req_bytes = NULL;
    if (req_len > 0) {
        req_bytes = (*env)->GetByteArrayElements(env, req, NULL);
        if (req_bytes == NULL) {
            (void)preet_host_registry_unlock(reg, (uint64_t)handle);
            return PREET_ERR_INTERNAL;
        }
    }

    uint64_t request_id = 0u;
    int32_t rc = preet_submit(
        core_handle,
        (const uint8_t *)req_bytes,
        (size_t)req_len,
        &request_id
    );

    if (req_bytes != NULL) {
        (*env)->ReleaseByteArrayElements(env, req, req_bytes, JNI_ABORT);
    }
    (void)preet_host_registry_unlock(reg, (uint64_t)handle);

    if (rc == PREET_OK) {
        jlong out = (jlong)request_id;
        (*env)->SetLongArrayRegion(env, out_request_id, 0, 1, &out);
    }
    return (jint)rc;
}

JNIEXPORT jint JNICALL
Java_dev_preet_music_core_PreetCoreBridge_preetPoll(
    JNIEnv    *env,
    jobject    thiz,
    jlong      handle,
    jobject    out_buf,
    jint       out_cap,
    jintArray  out_len
) {
    (void)thiz;
    if (out_len == NULL || (*env)->GetArrayLength(env, out_len) < 1) {
        return PREET_ERR_INVALID_ARG;
    }

    uint8_t *buf_ptr = NULL;
    int32_t vrc = preet_validate_direct_buffer(env, out_buf, out_cap, &buf_ptr);
    if (vrc != PREET_OK) {
        return (jint)vrc;
    }

    preet_host_registry_t *reg = preet_host_registry_default();
    uint64_t core_handle = 0u;
    int32_t lock_rc = preet_host_lock_state(
        reg,
        (uint64_t)handle,
        NULL,
        &core_handle,
        NULL
    );
    if (lock_rc != PREET_OK) {
        return (jint)lock_rc;
    }

    size_t actual_len = 0u;
    int32_t rc = preet_poll(
        core_handle,
        buf_ptr,
        (size_t)out_cap,
        &actual_len
    );
    (void)preet_host_registry_unlock(reg, (uint64_t)handle);

    if (actual_len > (size_t)INT32_MAX) {
        return PREET_ERR_INVALID_ARG;
    }
    if (rc == PREET_OK || rc == PREET_STATUS_EMPTY || rc == PREET_ERR_BUFFER_TOO_SMALL) {
        jint out = (jint)actual_len;
        (*env)->SetIntArrayRegion(env, out_len, 0, 1, &out);
    }
    return (jint)rc;
}

JNIEXPORT jint JNICALL
Java_dev_preet_music_core_PreetCoreBridge_preetResourceRead(
    JNIEnv    *env,
    jobject    thiz,
    jlong      handle,
    jlong      resource_revision,
    jlong      offset,
    jobject    out_buf,
    jint       out_cap,
    jintArray  out_len
) {
    (void)thiz;
    if (offset < 0 || out_len == NULL || (*env)->GetArrayLength(env, out_len) < 1) {
        return PREET_ERR_INVALID_ARG;
    }

    uint8_t *buf_ptr = NULL;
    int32_t vrc = preet_validate_direct_buffer(env, out_buf, out_cap, &buf_ptr);
    if (vrc != PREET_OK) {
        return (jint)vrc;
    }

    preet_host_registry_t *reg = preet_host_registry_default();
    uint64_t core_handle = 0u;
    int32_t lock_rc = preet_host_lock_state(
        reg,
        (uint64_t)handle,
        NULL,
        &core_handle,
        NULL
    );
    if (lock_rc != PREET_OK) {
        return (jint)lock_rc;
    }

    size_t actual_len = 0u;
    int32_t rc = preet_resource_read(
        core_handle,
        (uint64_t)resource_revision,
        (uint64_t)offset,
        buf_ptr,
        (size_t)out_cap,
        &actual_len
    );
    (void)preet_host_registry_unlock(reg, (uint64_t)handle);

    if (actual_len > (size_t)INT32_MAX) {
        return PREET_ERR_INVALID_ARG;
    }
    if (rc == PREET_OK || rc == PREET_ERR_BUFFER_TOO_SMALL) {
        jint out = (jint)actual_len;
        (*env)->SetIntArrayRegion(env, out_len, 0, 1, &out);
    }
    return (jint)rc;
}

JNIEXPORT jint JNICALL
Java_dev_preet_music_core_PreetCoreBridge_preetCancel(
    JNIEnv  *env,
    jobject  thiz,
    jlong    handle,
    jlong    request_id
) {
    (void)env;
    (void)thiz;
    preet_host_registry_t *reg = preet_host_registry_default();
    uint64_t core_handle = 0u;
    int32_t lock_rc = preet_host_lock_state(
        reg,
        (uint64_t)handle,
        NULL,
        &core_handle,
        NULL
    );
    if (lock_rc != PREET_OK) {
        return (jint)lock_rc;
    }

    int32_t rc = preet_cancel(core_handle, (uint64_t)request_id);
    (void)preet_host_registry_unlock(reg, (uint64_t)handle);
    return (jint)rc;
}

JNIEXPORT jint JNICALL
Java_dev_preet_music_core_PreetCoreBridge_preetShutdown(
    JNIEnv  *env,
    jobject  thiz,
    jlong    handle
) {
    (void)env;
    (void)thiz;
    preet_host_registry_t *reg = preet_host_registry_default();
    preet_host_instance_t *inst = NULL;
    uint64_t core_handle = 0u;
    int32_t lock_rc = preet_host_lock_state(
        reg,
        (uint64_t)handle,
        &inst,
        &core_handle,
        NULL
    );
    if (lock_rc != PREET_OK) {
        return (jint)lock_rc;
    }

    if (pthread_mutex_lock(&inst->state_mu) != 0) {
        (void)preet_host_registry_unlock(reg, (uint64_t)handle);
        return PREET_ERR_INTERNAL;
    }
    inst->shutting_down = 1u;
    (void)pthread_mutex_unlock(&inst->state_mu);

    int32_t rc = preet_shutdown(core_handle);
    (void)preet_host_registry_unlock(reg, (uint64_t)handle);
    return (jint)rc;
}

JNIEXPORT jint JNICALL
Java_dev_preet_music_core_PreetCoreBridge_preetDestroy(
    JNIEnv  *env,
    jobject  thiz,
    jlong    handle
) {
    (void)env;
    (void)thiz;
    int32_t teardown_rc = PREET_OK;
    int32_t reg_rc = preet_host_registry_destroy(
        preet_host_registry_default(),
        (uint64_t)handle,
        preet_host_instance_teardown,
        &teardown_rc
    );
    if (reg_rc != PREET_OK) {
        return (jint)reg_rc;
    }
    return (jint)teardown_rc;
}

/* -------------------------------------------------------------------------- */
/* PreetDspAudioProcessor (dev.preet.music.core.PreetDspAudioProcessor)       */
/* -------------------------------------------------------------------------- */

JNIEXPORT jlong JNICALL
Java_dev_preet_music_core_PreetDspAudioProcessor_nativeCreate(
    JNIEnv  *env,
    jobject  thiz,
    jint     sample_rate_hz
) {
    (void)env;
    (void)thiz;
    if (sample_rate_hz <= 0) {
        return 0L;
    }
    PreetBoostLimiter *lim = (PreetBoostLimiter *)calloc(1u, sizeof(*lim));
    if (lim == NULL) {
        return 0L;
    }
    if (!preet_limiter_init(lim, (uint32_t)sample_rate_hz)) {
        free(lim);
        return 0L;
    }
    return (jlong)(uintptr_t)lim;
}

/*
 * Strictly RT-safe: zero alloc, zero lock, zero log, zero IPC.
 * Requires stereo interleaved float32 direct ByteBuffer (channels == 2).
 */
JNIEXPORT void JNICALL
Java_dev_preet_music_core_PreetDspAudioProcessor_nativeProcessInterleavedF32(
    JNIEnv  *env,
    jobject  thiz,
    jlong    handle,
    jobject  buffer,
    jint     frames,
    jint     channels,
    jfloat   pre_gain
) {
    (void)thiz;
    if (handle == 0L || buffer == NULL || frames <= 0 || channels != 2) {
        return;
    }

    void *addr = (*env)->GetDirectBufferAddress(env, buffer);
    jlong cap = (*env)->GetDirectBufferCapacity(env, buffer);
    if (addr == NULL || cap < 0) {
        return;
    }

    const size_t bytes_per_frame = 2u * sizeof(float);
    if ((size_t)frames > (size_t)cap / bytes_per_frame) {
        return;
    }

    PreetBoostLimiter *lim = (PreetBoostLimiter *)(uintptr_t)handle;
    preet_limiter_set_boost(lim, pre_gain);
    preet_limiter_process_interleaved(lim, (float *)addr, (size_t)frames);
}

/*
 * Lock-free EQ snapshot update: zero alloc, zero lock, zero log, zero IPC.
 * Copies PREET_EQ_BAND_COUNT floats into a stack buffer and publishes them via
 * the limiter's atomic EQ snapshot. Fails closed on invalid handle, null/short
 * array, or pending JNI exception.
 */
JNIEXPORT void JNICALL
Java_dev_preet_music_core_PreetDspAudioProcessor_nativeSetEqBands(
    JNIEnv      *env,
    jobject      thiz,
    jlong        handle,
    jfloatArray  gains_db
) {
    (void)thiz;
    if (handle == 0L || gains_db == NULL) {
        return;
    }
    if ((*env)->GetArrayLength(env, gains_db) < PREET_EQ_BAND_COUNT) {
        return;
    }
    jfloat buf[PREET_EQ_BAND_COUNT];
    (*env)->GetFloatArrayRegion(env, gains_db, 0, PREET_EQ_BAND_COUNT, buf);
    if ((*env)->ExceptionCheck(env)) {
        (*env)->ExceptionClear(env);
        return;
    }
    preet_limiter_set_eq_bands(
        (PreetBoostLimiter *)(uintptr_t)handle,
        (const float *)buf
    );
}

JNIEXPORT void JNICALL
Java_dev_preet_music_core_PreetDspAudioProcessor_nativeReset(
    JNIEnv  *env,
    jobject  thiz,
    jlong    handle
) {
    (void)env;
    (void)thiz;
    if (handle != 0L) {
        preet_limiter_reset((PreetBoostLimiter *)(uintptr_t)handle);
    }
}

JNIEXPORT void JNICALL
Java_dev_preet_music_core_PreetDspAudioProcessor_nativeDestroy(
    JNIEnv  *env,
    jobject  thiz,
    jlong    handle
) {
    (void)env;
    (void)thiz;
    if (handle != 0L) {
        free((PreetBoostLimiter *)(uintptr_t)handle);
    }
}
