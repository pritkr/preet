#include "boost_limiter.h"
#include "spsc_ring.h"

#include <math.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>

#ifndef M_PI
#define M_PI 3.14159265358979323846
#endif

/* Declarations for functions implemented in miniaudio_out.c. */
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

void preet_audio_mailbox_init(uint64_t media_generation, uint32_t output_buffer_frames);
void preet_audio_mailbox_set_boost(float boost);
void preet_audio_mailbox_set_muted_clamp(bool muted);
uint64_t preet_audio_mailbox_underruns(void);
float preet_audio_mailbox_apply_device_switch(
    float requested_boost,
    bool device_supports_boost,
    bool opted_in,
    float device_max_boost
);
bool preet_audio_mailbox_read_levels(PreetAudioLevels *out);
void preet_audio_rt_callback(
    PreetBoostLimiter *lim,
    float *interleaved_lr,
    size_t frames
);
void preet_audio_rt_callback_from_ring(
    PreetBoostLimiter *lim,
    PreetSpscRing *ring,
    float *out_lr,
    size_t frames
);

#define TEST_SR 48000u
#define TEST_BLOCK_FRAMES 512u
/* -0.99 dBTP linear ceiling tolerance (matches test_boost_limiter.c). */
#define MAX_ALLOWED_TP_LINEAR 0.892278f

static float to_db(float linear) {
    return (linear > 1e-12f) ? (20.0f * log10f(linear)) : -240.0f;
}

static bool test_spsc_boundaries_and_wraparound(void) {
    float bad_buf[6 * 2];
    PreetSpscRing ring;
    if (preet_spsc_init(&ring, bad_buf, 0u) ||
        preet_spsc_init(&ring, bad_buf, 1u) ||
        preet_spsc_init(&ring, bad_buf, 6u) ||
        preet_spsc_init(NULL, bad_buf, 8u) ||
        preet_spsc_init(&ring, NULL, 8u)) {
        fprintf(stderr, "FAIL [spsc]: invalid init args accepted\n");
        return false;
    }

    enum { CAP = 8u };
    float storage[CAP * 2u];
    if (!preet_spsc_init(&ring, storage, CAP)) {
        fprintf(stderr, "FAIL [spsc]: valid init failed\n");
        return false;
    }

    if (preet_spsc_available_frames(&ring) != 0u) {
        fprintf(stderr, "FAIL [spsc]: initial available != 0\n");
        return false;
    }

    float out[CAP * 2u];
    if (preet_spsc_read_frames(&ring, out, 4u) != 0u) {
        fprintf(stderr, "FAIL [spsc]: read from empty ring succeeded\n");
        return false;
    }

    /* Fill partially (5 frames), then try to over-write (6 frames -> only 3 fit). */
    float in[10u * 2u];
    for (size_t i = 0; i < 10u; ++i) {
        in[2u * i] = (float)(i + 1u);
        in[2u * i + 1u] = -(float)(i + 1u);
    }

    const size_t w1 = preet_spsc_write_frames(&ring, in, 5u);
    const size_t w2 = preet_spsc_write_frames(&ring, in + 5u * 2u, 6u);
    if (w1 != 5u || w2 != 3u || preet_spsc_available_frames(&ring) != CAP) {
        fprintf(stderr, "FAIL [spsc]: partial fill mismatch w1=%zu w2=%zu avail=%zu\n",
                w1, w2, preet_spsc_available_frames(&ring));
        return false;
    }

    /* Full boundary: writing more must return 0. */
    if (preet_spsc_write_frames(&ring, in, 1u) != 0u) {
        fprintf(stderr, "FAIL [spsc]: write to full ring succeeded\n");
        return false;
    }

    /* Read 5 frames so write_pos will wrap around when we push 5 more. */
    const size_t r1 = preet_spsc_read_frames(&ring, out, 5u);
    if (r1 != 5u || preet_spsc_available_frames(&ring) != 3u) {
        fprintf(stderr, "FAIL [spsc]: read 5 mismatch r1=%zu avail=%zu\n",
                r1, preet_spsc_available_frames(&ring));
        return false;
    }
    for (size_t i = 0; i < 5u; ++i) {
        if (out[2u * i] != (float)(i + 1u) || out[2u * i + 1u] != -(float)(i + 1u)) {
            fprintf(stderr, "FAIL [spsc]: data mismatch before wrap at %zu\n", i);
            return false;
        }
    }

    /* Write 5 frames wrapping across end of backing buffer. */
    float wrap_in[5u * 2u];
    for (size_t i = 0; i < 5u; ++i) {
        wrap_in[2u * i] = 100.0f + (float)i;
        wrap_in[2u * i + 1u] = -(100.0f + (float)i);
    }
    const size_t w3 = preet_spsc_write_frames(&ring, wrap_in, 5u);
    if (w3 != 5u || preet_spsc_available_frames(&ring) != CAP) {
        fprintf(stderr, "FAIL [spsc]: wrap write mismatch w3=%zu avail=%zu\n",
                w3, preet_spsc_available_frames(&ring));
        return false;
    }

    /* Read all 8 frames across the wrap boundary and check partial over-read. */
    const size_t r2 = preet_spsc_read_frames(&ring, out, 10u);
    if (r2 != 8u || preet_spsc_available_frames(&ring) != 0u) {
        fprintf(stderr, "FAIL [spsc]: wrap read mismatch r2=%zu avail=%zu\n",
                r2, preet_spsc_available_frames(&ring));
        return false;
    }

    for (size_t i = 0; i < 3u; ++i) {
        const float expected = (float)(6u + i);
        if (out[2u * i] != expected || out[2u * i + 1u] != -expected) {
            fprintf(stderr, "FAIL [spsc]: wrap tail mismatch at %zu\n", i);
            return false;
        }
    }
    for (size_t i = 0; i < 5u; ++i) {
        const float expected = 100.0f + (float)i;
        if (out[2u * (3u + i)] != expected || out[2u * (3u + i) + 1u] != -expected) {
            fprintf(stderr, "FAIL [spsc]: wrap head mismatch at %zu\n", i);
            return false;
        }
    }

    /* Reset clears any buffered frames. */
    preet_spsc_write_frames(&ring, in, 3u);
    preet_spsc_reset(&ring);
    if (preet_spsc_available_frames(&ring) != 0u) {
        fprintf(stderr, "FAIL [spsc]: reset did not empty ring\n");
        return false;
    }

    printf("PASS [spsc]: init/full/empty/partial/wraparound/reset verified\n");
    return true;
}

static bool test_60s_playback_200_boost(void) {
    PreetBoostLimiter lim;
    if (!preet_limiter_init(&lim, TEST_SR)) {
        fprintf(stderr, "FAIL [60s]: limiter init failed\n");
        return false;
    }

    preet_audio_mailbox_init(42u, TEST_BLOCK_FRAMES);
    preet_audio_mailbox_set_muted_clamp(false);
    preet_audio_mailbox_set_boost(2.0f);

    enum { RING_CAP = 2048u };
    float storage[RING_CAP * 2u];
    PreetSpscRing ring;
    if (!preet_spsc_init(&ring, storage, RING_CAP)) {
        fprintf(stderr, "FAIL [60s]: ring init failed\n");
        return false;
    }

    const size_t total_frames = (size_t)TEST_SR * 60u; /* 60 seconds */
    const size_t blocks = total_frames / TEST_BLOCK_FRAMES;
    float in_block[TEST_BLOCK_FRAMES * 2u];
    float out_block[TEST_BLOCK_FRAMES * 2u];

    double phase = 0.0;
    const double dphase = 2.0 * M_PI * 1000.0 / (double)TEST_SR;
    float max_peak = 0.0f;

    for (size_t b = 0; b < blocks; ++b) {
        for (size_t i = 0; i < TEST_BLOCK_FRAMES; ++i) {
            const float s = (float)sin(phase);
            in_block[2u * i] = s;
            in_block[2u * i + 1u] = s;
            phase += dphase;
            if (phase >= 2.0 * M_PI) {
                phase -= 2.0 * M_PI;
            }
        }

        const size_t written = preet_spsc_write_frames(&ring, in_block, TEST_BLOCK_FRAMES);
        if (written != TEST_BLOCK_FRAMES) {
            fprintf(stderr, "FAIL [60s]: ring write short at block %zu (%zu)\n", b, written);
            return false;
        }

        preet_audio_rt_callback_from_ring(&lim, &ring, out_block, TEST_BLOCK_FRAMES);

        for (size_t i = 0; i < TEST_BLOCK_FRAMES * 2u; ++i) {
            const float a = fabsf(out_block[i]);
            if (!isfinite(out_block[i])) {
                fprintf(stderr, "FAIL [60s]: non-finite sample at block %zu\n", b);
                return false;
            }
            if (a > max_peak) {
                max_peak = a;
            }
        }
    }

    const uint64_t underruns = preet_audio_mailbox_underruns();
    if (underruns != 0u) {
        fprintf(stderr, "FAIL [60s]: unexpected underruns=%llu\n",
                (unsigned long long)underruns);
        return false;
    }
    if (max_peak > MAX_ALLOWED_TP_LINEAR) {
        fprintf(stderr, "FAIL [60s]: peak=%.6f (%.3f dBFS) > %.6f\n",
                max_peak, to_db(max_peak), MAX_ALLOWED_TP_LINEAR);
        return false;
    }

    PreetAudioLevels levels;
    if (!preet_audio_mailbox_read_levels(&levels) || !levels.valid) {
        fprintf(stderr, "FAIL [60s]: telemetry levels invalid\n");
        return false;
    }
    if (levels.media_generation != 42u || levels.sample_sequence != blocks) {
        fprintf(stderr, "FAIL [60s]: telemetry metadata mismatch gen=%llu seq=%llu\n",
                (unsigned long long)levels.media_generation,
                (unsigned long long)levels.sample_sequence);
        return false;
    }
    if (!isfinite(levels.rms_l) || !isfinite(levels.rms_r) ||
        !isfinite(levels.peak_l) || !isfinite(levels.peak_r) ||
        !isfinite(levels.limiter_gr_db) || !isfinite(levels.visual_level) ||
        levels.rms_l <= 0.1f || levels.limiter_gr_db < 5.0f ||
        levels.peak_l > MAX_ALLOWED_TP_LINEAR || levels.peak_r > MAX_ALLOWED_TP_LINEAR ||
        levels.visual_level < 0.0f || levels.visual_level > 1.0f) {
        fprintf(stderr,
                "FAIL [60s]: unexpected telemetry rms=(%.3f,%.3f) peak=(%.3f,%.3f) gr=%.2f vis=%.3f\n",
                levels.rms_l, levels.rms_r, levels.peak_l, levels.peak_r,
                levels.limiter_gr_db, levels.visual_level);
        return false;
    }

    printf("PASS [60s]: %zu blocks @ 48kHz 200%% -> peak=%.3f dBFS, GR=%.2f dB, underruns=%llu, seq=%llu\n",
           blocks, to_db(max_peak), levels.limiter_gr_db,
           (unsigned long long)underruns, (unsigned long long)levels.sample_sequence);
    return true;
}

static bool test_underrun_detection(void) {
    PreetBoostLimiter lim;
    preet_limiter_init(&lim, TEST_SR);
    preet_audio_mailbox_init(7u, TEST_BLOCK_FRAMES);

    enum { RING_CAP = 1024u };
    float storage[RING_CAP * 2u];
    PreetSpscRing ring;
    preet_spsc_init(&ring, storage, RING_CAP);

    float out_block[TEST_BLOCK_FRAMES * 2u];
    for (size_t i = 0; i < TEST_BLOCK_FRAMES * 2u; ++i) {
        out_block[i] = 0.5f;
    }

    /* Empty ring: entire output must be zero-filled and underrun count == 1. */
    preet_audio_rt_callback_from_ring(&lim, &ring, out_block, TEST_BLOCK_FRAMES);
    if (preet_audio_mailbox_underruns() != 1u) {
        fprintf(stderr, "FAIL [underrun]: expected 1 underrun on empty ring, got %llu\n",
                (unsigned long long)preet_audio_mailbox_underruns());
        return false;
    }
    for (size_t i = 0; i < TEST_BLOCK_FRAMES * 2u; ++i) {
        if (out_block[i] != 0.0f) {
            fprintf(stderr, "FAIL [underrun]: non-zero sample %.6f at %zu\n", out_block[i], i);
            return false;
        }
    }

    /* Partial ring: 128 frames available, request 512 -> underrun count == 2. */
    float partial[128u * 2u];
    for (size_t i = 0; i < 128u; ++i) {
        partial[2u * i] = 0.25f;
        partial[2u * i + 1u] = 0.25f;
    }
    preet_spsc_write_frames(&ring, partial, 128u);
    preet_audio_rt_callback_from_ring(&lim, &ring, out_block, TEST_BLOCK_FRAMES);
    if (preet_audio_mailbox_underruns() != 2u) {
        fprintf(stderr, "FAIL [underrun]: expected 2 underruns on short read, got %llu\n",
                (unsigned long long)preet_audio_mailbox_underruns());
        return false;
    }

    printf("PASS [underrun]: empty zero-fill & short-read count=%llu verified\n",
           (unsigned long long)preet_audio_mailbox_underruns());
    return true;
}

static bool test_device_switch_clamp_before_unmute(void) {
    PreetBoostLimiter lim;
    preet_limiter_init(&lim, TEST_SR);
    preet_audio_mailbox_init(9u, TEST_BLOCK_FRAMES);

    float buf[64u * 2u];
    for (size_t i = 0; i < 64u; ++i) {
        buf[2u * i] = 0.7f;
        buf[2u * i + 1u] = -0.7f;
    }

    /* Unsupported device: 2.0f -> 1.0f, muted_clamp stays true. */
    const float c1 = preet_audio_mailbox_apply_device_switch(2.0f, false, true, 2.0f);
    if (c1 != PREET_LIMITER_UNITY_BOOST) {
        fprintf(stderr, "FAIL [switch]: unsupported device returned %.3f\n", c1);
        return false;
    }
    preet_audio_rt_callback(&lim, buf, 64u);
    if (!lim.muted_clamp) {
        fprintf(stderr, "FAIL [switch]: muted_clamp was not set on device switch\n");
        return false;
    }
    for (size_t i = 0; i < 64u * 2u; ++i) {
        if (buf[i] != 0.0f) {
            fprintf(stderr, "FAIL [switch]: non-silent output while clamped\n");
            return false;
        }
    }

    /* Supported but not opted in: 2.0f -> 1.0f. */
    const float c2 = preet_audio_mailbox_apply_device_switch(2.0f, true, false, 2.0f);
    if (c2 != PREET_LIMITER_UNITY_BOOST) {
        fprintf(stderr, "FAIL [switch]: not-opted-in device returned %.3f\n", c2);
        return false;
    }

    /* Opted in: respects device_max_boost clamped to [1.0, 2.0]. */
    const float c3 = preet_audio_mailbox_apply_device_switch(2.0f, true, true, 1.5f);
    const float c4 = preet_audio_mailbox_apply_device_switch(2.0f, true, true, 0.8f);
    const float c5 = preet_audio_mailbox_apply_device_switch(2.0f, true, true, 3.0f);
    const float c6 = preet_audio_mailbox_apply_device_switch(0.6f, true, true, 1.8f);
    if (c3 != 1.5f || c4 != 1.0f || c5 != 2.0f || c6 != 0.6f) {
        fprintf(stderr, "FAIL [switch]: opted-in clamp mismatch c3=%.3f c4=%.3f c5=%.3f c6=%.3f\n",
                c3, c4, c5, c6);
        return false;
    }

    /* Non-finite / negative values safely rejected. */
    const float c_nan = preet_audio_mailbox_apply_device_switch(NAN, true, true, 2.0f);
    const float c_ninf = preet_audio_mailbox_apply_device_switch(-INFINITY, true, true, 2.0f);
    const float c_neg = preet_audio_mailbox_apply_device_switch(-0.5f, true, true, 2.0f);
    const float c_pinf_off = preet_audio_mailbox_apply_device_switch(INFINITY, false, false, 2.0f);
    const float c_pinf_on = preet_audio_mailbox_apply_device_switch(INFINITY, true, true, 1.6f);
    const float c_bad_max = preet_audio_mailbox_apply_device_switch(2.0f, true, true, NAN);

    if (!isfinite(c_nan) || c_nan != 0.0f ||
        !isfinite(c_ninf) || c_ninf != 0.0f ||
        !isfinite(c_neg) || c_neg != 0.0f ||
        c_pinf_off != 1.0f || c_pinf_on != 1.6f || c_bad_max != 1.0f) {
        fprintf(stderr,
                "FAIL [switch]: non-finite/neg clamp mismatch nan=%.3f ninf=%.3f neg=%.3f pinf_off=%.3f pinf_on=%.3f bad_max=%.3f\n",
                c_nan, c_ninf, c_neg, c_pinf_off, c_pinf_on, c_bad_max);
        return false;
    }

    printf("PASS [switch]: clamp-before-unmute & non-finite guards verified\n");
    return true;
}

int main(void) {
    bool ok = true;
    ok &= test_spsc_boundaries_and_wraparound();
    ok &= test_60s_playback_200_boost();
    ok &= test_underrun_detection();
    ok &= test_device_switch_clamp_before_unmute();

    if (!ok) {
        fprintf(stderr, "ONE OR MORE AUDIO_RT TESTS FAILED\n");
        return 1;
    }
    printf("ALL AUDIO_RT RING & GUARD TESTS PASSED\n");
    return 0;
}
