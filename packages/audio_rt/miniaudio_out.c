/*
 * Desktop audio output RT callback & lock-free telemetry mailbox.
 *
 * Self-contained C11 implementation (no external miniaudio header required to
 * compile unit tests). When miniaudio is linked in the desktop daemon build,
 * the audio backend calls preet_audio_rt_callback() directly from its RT thread.
 */

#include "boost_limiter.h"
#include "spsc_ring.h"

#include <math.h>
#include <stdatomic.h>
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <string.h>

typedef struct PreetAudioLevels {
    uint64_t media_generation;
    uint64_t sample_sequence;
    float rms_l;
    float rms_r;
    float peak_l;
    float peak_r;
    float limiter_gr_db;
    float visual_level;
    bool limiter_available;
    bool valid;
} PreetAudioLevels;

typedef struct PreetAudioMailbox {
    _Atomic uint64_t seq;
    _Atomic uint64_t media_generation;
    _Atomic float target_boost;
    _Atomic bool muted_clamp;
    _Atomic uint32_t output_buffer_frames;
    /* Double-buffered telemetry slots; RT writes inactive slot and publishes seq. */
    PreetAudioLevels slots[2];
    _Atomic uint32_t active_slot;
    _Atomic uint64_t underrun_count;
} PreetAudioMailbox;

static PreetAudioMailbox g_mailbox;

void preet_audio_mailbox_init(uint64_t media_generation, uint32_t output_buffer_frames) {
    atomic_store_explicit(&g_mailbox.seq, 0u, memory_order_relaxed);
    atomic_store_explicit(&g_mailbox.media_generation, media_generation, memory_order_relaxed);
    atomic_store_explicit(&g_mailbox.target_boost, PREET_LIMITER_UNITY_BOOST, memory_order_relaxed);
    atomic_store_explicit(&g_mailbox.muted_clamp, false, memory_order_relaxed);
    atomic_store_explicit(&g_mailbox.output_buffer_frames, output_buffer_frames, memory_order_relaxed);
    atomic_store_explicit(&g_mailbox.underrun_count, 0u, memory_order_relaxed);
    atomic_store_explicit(&g_mailbox.active_slot, 0u, memory_order_release);
}

void preet_audio_mailbox_set_boost(float boost) {
    atomic_store_explicit(&g_mailbox.target_boost, boost, memory_order_release);
}

void preet_audio_mailbox_set_muted_clamp(bool muted) {
    atomic_store_explicit(&g_mailbox.muted_clamp, muted, memory_order_release);
}

uint64_t preet_audio_mailbox_underruns(void) {
    return atomic_load_explicit(&g_mailbox.underrun_count, memory_order_acquire);
}

/*
 * Clamp-before-unmute guard for output device switches.
 * Always engages muted_clamp first, computes a finite boost bounded by device
 * capability and user opt-in, publishes target_boost, and returns the clamped
 * value. Caller must unmute explicitly after the output device settles.
 */
float preet_audio_mailbox_apply_device_switch(
    float requested_boost,
    bool device_supports_boost,
    bool opted_in,
    float device_max_boost
) {
    atomic_store_explicit(&g_mailbox.muted_clamp, true, memory_order_release);

    float max_allowed = PREET_LIMITER_UNITY_BOOST;
    if (device_supports_boost && opted_in && isfinite(device_max_boost)) {
        max_allowed = device_max_boost;
        if (max_allowed < PREET_LIMITER_UNITY_BOOST) {
            max_allowed = PREET_LIMITER_UNITY_BOOST;
        } else if (max_allowed > PREET_LIMITER_MAX_BOOST) {
            max_allowed = PREET_LIMITER_MAX_BOOST;
        }
    }

    float safe_boost;
    if (isnan(requested_boost) || requested_boost < PREET_LIMITER_MIN_BOOST) {
        safe_boost = PREET_LIMITER_MIN_BOOST;
    } else if (!isfinite(requested_boost)) {
        safe_boost = max_allowed;
    } else if (requested_boost > max_allowed) {
        safe_boost = max_allowed;
    } else {
        safe_boost = requested_boost;
    }

    atomic_store_explicit(&g_mailbox.target_boost, safe_boost, memory_order_release);
    return safe_boost;
}

uint32_t preet_audio_presentation_latency_ms(const PreetBoostLimiter *lim) {
    if (!lim || lim->sample_rate == 0u) {
        return 0u;
    }
    const uint32_t la_frames = preet_limiter_latency_frames(lim);
    const uint32_t out_frames = atomic_load_explicit(&g_mailbox.output_buffer_frames, memory_order_acquire);
    const double total_ms = ((double)(la_frames + out_frames) * 1000.0) / (double)lim->sample_rate;
    return (uint32_t)lround(total_ms);
}

/*
 * Lock-free reader for UI / daemon telemetry thread.
 * Returns true if a valid sample snapshot was copied into `out`.
 */
bool preet_audio_mailbox_read_levels(PreetAudioLevels *out) {
    if (!out) {
        return false;
    }
    const uint32_t idx = atomic_load_explicit(&g_mailbox.active_slot, memory_order_acquire) & 1u;
    *out = g_mailbox.slots[idx];
    return out->valid;
}

/*
 * Lock-free reader for the most recent limiter gain-reduction value in dB (<= 0.0f).
 * Returns 0.0f before the first RT callback completes.
 */
float preet_audio_mailbox_last_gr_db(void) {
    const uint32_t idx = atomic_load_explicit(&g_mailbox.active_slot, memory_order_acquire) & 1u;
    if (!g_mailbox.slots[idx].valid) {
        return 0.0f;
    }
    const float gr = g_mailbox.slots[idx].limiter_gr_db;
    return gr > 0.0f ? -gr : 0.0f;
}

/*
 * Desktop RT callback entrypoint: strictly 0 alloc, 0 lock, 0 log, 0 IPC.
 */
void preet_audio_rt_callback(
    PreetBoostLimiter *lim,
    float *interleaved_lr,
    size_t frames
) {
    if (!lim || !interleaved_lr || frames == 0u) {
        return;
    }

    const bool muted = atomic_load_explicit(&g_mailbox.muted_clamp, memory_order_acquire);
    const float boost = atomic_load_explicit(&g_mailbox.target_boost, memory_order_acquire);
    preet_limiter_set_muted_clamp(lim, muted);
    if (!muted) {
        preet_limiter_set_boost(lim, boost);
    }

    preet_limiter_process_interleaved(lim, interleaved_lr, frames);

    float sum_sq_l = 0.0f;
    float sum_sq_r = 0.0f;
    float peak_l = 0.0f;
    float peak_r = 0.0f;
    for (size_t i = 0u; i < frames; ++i) {
        const float l = interleaved_lr[2u * i];
        const float r = interleaved_lr[2u * i + 1u];
        sum_sq_l += l * l;
        sum_sq_r += r * r;
        const float al = fabsf(l);
        const float ar = fabsf(r);
        if (al > peak_l) peak_l = al;
        if (ar > peak_r) peak_r = ar;
    }

    const float inv_n = 1.0f / (float)frames;
    const float rms_l = sqrtf(sum_sq_l * inv_n);
    const float rms_r = sqrtf(sum_sq_r * inv_n);
    const float rms_max = rms_l > rms_r ? rms_l : rms_r;
    const float visual = rms_max > 1.0f ? 1.0f : rms_max;

    const uint64_t next_seq = atomic_fetch_add_explicit(&g_mailbox.seq, 1u, memory_order_relaxed) + 1u;
    const uint32_t write_slot = (atomic_load_explicit(&g_mailbox.active_slot, memory_order_relaxed) ^ 1u) & 1u;
    g_mailbox.slots[write_slot] = (PreetAudioLevels){
        .media_generation = atomic_load_explicit(&g_mailbox.media_generation, memory_order_relaxed),
        .sample_sequence = next_seq,
        .rms_l = rms_l,
        .rms_r = rms_r,
        .peak_l = peak_l,
        .peak_r = peak_r,
        .limiter_gr_db = preet_limiter_last_gr_db(lim),
        .visual_level = visual,
        .limiter_available = true,
        .valid = true,
    };
    atomic_store_explicit(&g_mailbox.active_slot, write_slot, memory_order_release);
}

/*
 * RT callback wrapper reading interleaved stereo frames from an SPSC ring.
 * Short reads zero-fill the remainder and increment the underrun counter.
 * Strictly 0 alloc, 0 lock, 0 log, 0 IPC.
 */
void preet_audio_rt_callback_from_ring(
    PreetBoostLimiter *lim,
    PreetSpscRing *ring,
    float *out_lr,
    size_t frames
) {
    if (!lim || !ring || !out_lr || frames == 0u) {
        return;
    }

    const size_t got = preet_spsc_read_frames(ring, out_lr, frames);
    if (got < frames) {
        memset(out_lr + got * 2u, 0, (frames - got) * 2u * sizeof(float));
        atomic_fetch_add_explicit(&g_mailbox.underrun_count, 1u, memory_order_relaxed);
    }

    preet_audio_rt_callback(lim, out_lr, frames);
}

#ifdef PREET_USE_MINIAUDIO
#if defined(__GNUC__) || defined(__clang__)
#pragma GCC diagnostic push
#pragma GCC diagnostic ignored "-Wunused-parameter"
#pragma GCC diagnostic ignored "-Wunused-function"
#endif
#include "miniaudio.h"
#if defined(__GNUC__) || defined(__clang__)
#pragma GCC diagnostic pop
#endif

typedef struct PreetMaStreamCtx {
    PreetBoostLimiter *limiter;
    PreetSpscRing *ring;
} PreetMaStreamCtx;

/*
 * miniaudio data_callback entrypoint: strictly 0 alloc, 0 lock, 0 log, 0 IPC.
 */
void preet_audio_ma_rt_callback(
    ma_device *device,
    void *output,
    const void *input,
    ma_uint32 frame_count
) {
    (void)input;
    if (!device || !output || frame_count == 0u) {
        return;
    }
    PreetMaStreamCtx *ctx = (PreetMaStreamCtx *)device->pUserData;
    if (!ctx || !ctx->limiter || !ctx->ring) {
        memset(output, 0, (size_t)frame_count * 2u * sizeof(float));
        return;
    }
    preet_audio_rt_callback_from_ring(
        ctx->limiter,
        ctx->ring,
        (float *)output,
        (size_t)frame_count
    );
}
#endif
