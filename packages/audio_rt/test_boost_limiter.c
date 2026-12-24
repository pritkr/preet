#include "boost_limiter.h"

#include <math.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifndef M_PI
#define M_PI 3.14159265358979323846
#endif

/* -0.99 dBTP linear ceiling tolerance for CI vectors. */
#define MAX_ALLOWED_TP_LINEAR 0.892278f
#define TEST_SR 48000u

/* Independent 4x oversampled windowed-sinc true-peak meter (8 taps/phase). */
static float measure_true_peak_4x(const float *interleaved_lr, size_t frames) {
    const int os = 4;
    const int tpp = 8;
    const int total = os * tpp;
    const double center = 0.5 * (double)(total - 1);
    const double cutoff = 0.5 / (double)os;
    float taps[4][8];

    for (int p = 0; p < os; ++p) {
        double sum = 0.0;
        for (int k = 0; k < tpp; ++k) {
            const int idx = k * os + p;
            const double x = (double)idx - center;
            const double sinc = (fabs(x) < 1e-12)
                ? (2.0 * cutoff)
                : (sin(2.0 * M_PI * cutoff * x) / (M_PI * x));
            const double win = 0.42
                - 0.5 * cos(2.0 * M_PI * (double)idx / (double)(total - 1))
                + 0.08 * cos(4.0 * M_PI * (double)idx / (double)(total - 1));
            taps[p][k] = (float)(sinc * win);
            sum += sinc * win;
        }
        for (int k = 0; k < tpp; ++k) {
            taps[p][k] /= (float)sum;
        }
    }

    float max_tp = 0.0f;
    for (size_t n = 0; n < frames; ++n) {
        const float sl = fabsf(interleaved_lr[2u * n]);
        const float sr = fabsf(interleaved_lr[2u * n + 1u]);
        if (sl > max_tp) max_tp = sl;
        if (sr > max_tp) max_tp = sr;

        for (int p = 0; p < os; ++p) {
            float acc_l = 0.0f;
            float acc_r = 0.0f;
            for (int k = 0; k < tpp; ++k) {
                if (n >= (size_t)k) {
                    acc_l += taps[p][k] * interleaved_lr[2u * (n - (size_t)k)];
                    acc_r += taps[p][k] * interleaved_lr[2u * (n - (size_t)k) + 1u];
                }
            }
            const float al = fabsf(acc_l);
            const float ar = fabsf(acc_r);
            if (al > max_tp) max_tp = al;
            if (ar > max_tp) max_tp = ar;
        }
    }
    return max_tp;
}

static float measure_sample_peak(const float *interleaved_lr, size_t frames) {
    float peak = 0.0f;
    for (size_t i = 0; i < frames * 2u; ++i) {
        const float a = fabsf(interleaved_lr[i]);
        if (a > peak) peak = a;
    }
    return peak;
}

static float to_db(float linear) {
    return (linear > 1e-12f) ? (20.0f * log10f(linear)) : -240.0f;
}

static bool test_latency_and_reset(void) {
    PreetBoostLimiter lim;
    if (!preet_limiter_init(&lim, TEST_SR)) {
        fprintf(stderr, "FAIL: preet_limiter_init returned false\n");
        return false;
    }

    const uint32_t expected_la = (uint32_t)(TEST_SR * 5u / 1000u); /* 240 frames */
    const uint32_t actual_la = preet_limiter_latency_frames(&lim);
    if (actual_la != expected_la) {
        fprintf(stderr, "FAIL: latency_frames=%u expected=%u\n", actual_la, expected_la);
        return false;
    }

    /* Drive limiter into boost + gain reduction, then clamp-mute and reset. */
    preet_limiter_set_boost(&lim, 2.0f);
    float buf[512 * 2];
    for (size_t i = 0; i < 512; ++i) {
        buf[2u * i] = 0.9f;
        buf[2u * i + 1u] = 0.9f;
    }
    preet_limiter_process_interleaved(&lim, buf, 512);

    /* Device-switch clamp-before-unmute must output exact silence. */
    preet_limiter_set_muted_clamp(&lim, true);
    for (size_t i = 0; i < 512; ++i) {
        buf[2u * i] = 0.8f;
        buf[2u * i + 1u] = -0.8f;
    }
    preet_limiter_process_interleaved(&lim, buf, 512);
    const float muted_peak = measure_sample_peak(buf, 512);
    if (muted_peak != 0.0f) {
        fprintf(stderr, "FAIL: muted_clamp leaked peak=%.6f\n", muted_peak);
        return false;
    }

    preet_limiter_reset(&lim);
    if (lim.current_boost != 1.0f || lim.target_boost != 1.0f || lim.muted_clamp) {
        fprintf(stderr, "FAIL: reset did not restore unity boost / clear mute clamp\n");
        return false;
    }
    if (preet_limiter_last_gr_db(&lim) != 0.0f) {
        fprintf(stderr, "FAIL: reset did not clear last_gr_db (got %.3f)\n",
                preet_limiter_last_gr_db(&lim));
        return false;
    }

    /* Confirm delay line is zeroed after reset. */
    memset(buf, 0, sizeof(buf));
    preet_limiter_process_interleaved(&lim, buf, 512);
    const float post_reset_peak = measure_sample_peak(buf, 512);
    if (post_reset_peak != 0.0f) {
        fprintf(stderr, "FAIL: post-reset delay line leaked peak=%.6f\n", post_reset_peak);
        return false;
    }

    printf("PASS [latency+reset]: la=%u frames (5.00 ms), muted_peak=%.6f, post_reset=%.6f\n",
           actual_la, muted_peak, post_reset_peak);
    return true;
}

static bool test_vector1_sine_200_boost(void) {
    PreetBoostLimiter lim;
    preet_limiter_init(&lim, TEST_SR);
    preet_limiter_set_boost(&lim, 2.0f);

    const size_t frames = 24000u; /* 0.5 s @ 48 kHz */
    float *buf = (float *)malloc(frames * 2u * sizeof(float));
    if (!buf) return false;

    for (size_t i = 0; i < frames; ++i) {
        const float s = (float)sin(2.0 * M_PI * 1000.0 * (double)i / (double)TEST_SR);
        buf[2u * i] = s;
        buf[2u * i + 1u] = s;
    }

    preet_limiter_process_interleaved(&lim, buf, frames);

    const float sp = measure_sample_peak(buf, frames);
    const float tp = measure_true_peak_4x(buf, frames);
    const float gr = preet_limiter_last_gr_db(&lim);
    free(buf);

    if (sp > MAX_ALLOWED_TP_LINEAR || tp > MAX_ALLOWED_TP_LINEAR) {
        fprintf(stderr, "FAIL [Vector 1]: sp=%.6f (%.3f dBFS) tp=%.6f (%.3f dBTP) > %.6f\n",
                sp, to_db(sp), tp, to_db(tp), MAX_ALLOWED_TP_LINEAR);
        return false;
    }
    if (gr < 6.0f) {
        fprintf(stderr, "FAIL [Vector 1]: expected GR >= 6.0 dB, got %.3f dB\n", gr);
        return false;
    }

    printf("PASS [Vector 1]: 0dBFS 1kHz @ 200%% -> sp=%.3f dBFS, tp=%.3f dBTP, GR=%.2f dB\n",
           to_db(sp), to_db(tp), gr);
    return true;
}

static bool test_vector2_nyquist_div4_impulse(void) {
    PreetBoostLimiter lim;
    preet_limiter_init(&lim, TEST_SR);
    preet_limiter_set_boost(&lim, 2.0f);

    /* Warm up 30 ms boost smoothing to full 2.0x before injecting impulse. */
    const size_t warmup_frames = TEST_SR / 2u;
    float *warmup = (float *)calloc(warmup_frames * 2u, sizeof(float));
    if (!warmup) return false;
    preet_limiter_process_interleaved(&lim, warmup, warmup_frames);
    free(warmup);

    const size_t frames = 4096u;
    float *buf = (float *)calloc(frames * 2u, sizeof(float));
    if (!buf) return false;

    /* Nyquist/4 (+3 dBTP = 1.4125375f) burst impulse at sample 512..528. */
    const float amp = (float)pow(10.0, 3.0 / 20.0);
    for (size_t i = 0; i < 16u; ++i) {
        const double phase = (M_PI * 0.5) * (double)i + (M_PI * 0.25);
        const float s = amp * (float)sin(phase);
        buf[2u * (512u + i)] = s;
        buf[2u * (512u + i) + 1u] = s;
    }

    preet_limiter_process_interleaved(&lim, buf, frames);

    const float sp = measure_sample_peak(buf, frames);
    const float tp = measure_true_peak_4x(buf, frames);
    free(buf);

    if (sp > MAX_ALLOWED_TP_LINEAR || tp > MAX_ALLOWED_TP_LINEAR) {
        fprintf(stderr, "FAIL [Vector 2]: sp=%.6f (%.3f dBFS) tp=%.6f (%.3f dBTP) > %.6f\n",
                sp, to_db(sp), tp, to_db(tp), MAX_ALLOWED_TP_LINEAR);
        return false;
    }

    printf("PASS [Vector 2]: Nyq/4 +3dBTP impulse @ 200%% -> sp=%.3f dBFS, tp=%.3f dBTP\n",
           to_db(sp), to_db(tp));
    return true;
}

static bool test_vector3_step_transition(void) {
    PreetBoostLimiter lim;
    preet_limiter_init(&lim, TEST_SR);

    /* Moderate signal (0.3 linear ~= -10.5 dBFS) so 100% has 0 dB GR and 200% stays clean. */
    const size_t seg = 48000u; /* 1.0 s per segment */
    const size_t total = seg * 3u;
    float *buf = (float *)malloc(total * 2u * sizeof(float));
    if (!buf) return false;

    const float freq = 1000.0f;
    const float amp = 0.3f;
    for (size_t i = 0; i < total; ++i) {
        const float s = amp * (float)sin(2.0 * M_PI * (double)freq * (double)i / (double)TEST_SR);
        buf[2u * i] = s;
        buf[2u * i + 1u] = s;
    }

    /* Segment 0: 100% */
    preet_limiter_set_boost(&lim, 1.0f);
    preet_limiter_process_interleaved(&lim, buf, seg);

    /* Segment 1: 200% */
    preet_limiter_set_boost(&lim, 2.0f);
    preet_limiter_process_interleaved(&lim, buf + seg * 2u, seg);

    /* Segment 2: 100% */
    preet_limiter_set_boost(&lim, 1.0f);
    preet_limiter_process_interleaved(&lim, buf + seg * 4u, seg);

    const float final_gr = preet_limiter_last_gr_db(&lim);

    /* Bound sample-to-sample delta across the entire 100%->200%->100% transition. */
    float max_delta = 0.0f;
    for (size_t i = 1; i < total; ++i) {
        const float d = fabsf(buf[2u * i] - buf[2u * (i - 1u)]);
        if (d > max_delta) max_delta = d;
    }
    free(buf);

    /* Analytical max delta for 1 kHz @ 48 kHz, amp 0.6 (0.3 * 2.0):
     * 0.6 * 2*pi*1000/48000 = 0.07854. Allow modest margin for smoothing slope. */
    const float max_allowed_delta = 0.12f;
    if (max_delta > max_allowed_delta) {
        fprintf(stderr, "FAIL [Vector 3]: max sample-to-sample delta=%.5f > %.5f\n",
                max_delta, max_allowed_delta);
        return false;
    }
    if (final_gr > 0.05f) {
        fprintf(stderr, "FAIL [Vector 3]: steady-state GR=%.3f dB (expected ~0 dB)\n", final_gr);
        return false;
    }

    printf("PASS [Vector 3]: 100%%->200%%->100%% step -> max_delta=%.5f, steady_GR=%.4f dB\n",
           max_delta, final_gr);
    return true;
}

int main(void) {
    bool ok = true;
    ok &= test_latency_and_reset();
    ok &= test_vector1_sine_200_boost();
    ok &= test_vector2_nyquist_div4_impulse();
    ok &= test_vector3_step_transition();

    if (!ok) {
        fprintf(stderr, "ONE OR MORE TESTS FAILED\n");
        return 1;
    }
    printf("ALL AUDIO_RT LIMITER VECTORS PASSED\n");
    return 0;
}
