#include "crossfade.h"
#ifndef PREET_TEST_EXTERNAL_LIMITER
#include "boost_limiter.c"
#else
#include "boost_limiter.h"
#endif

#include <float.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>

#ifndef M_PI
#define M_PI 3.14159265358979323846
#endif

#define PARITY_EPS 1e-4f
#define STRESS_SR 48000u
#define STRESS_BLOCK 512u
#define STRESS_STRICT_CEILING_LINEAR 0.8912509381337455 /* exact 10^(-1.0 / 20.0) */

static int near_f(float a, float b, float eps) {
    return fabsf(a - b) <= eps;
}

static void fail(const char *msg) {
    fprintf(stderr, "FAIL: %s\n", msg);
    exit(1);
}

static void test_clamp_helpers(void) {
    if (preet_crossfade_clamp_ms(0u) != 0u) fail("clamp_ms(0)");
    if (preet_crossfade_clamp_ms(3000u) != 3000u) fail("clamp_ms(3000)");
    if (preet_crossfade_clamp_ms(12000u) != 12000u) fail("clamp_ms(12000)");
    if (preet_crossfade_clamp_ms(50000u) != 12000u) fail("clamp_ms(50000)");

    const float nan_v = 0.0f / 0.0f;
    const float pos_inf = 1.0f / 0.0f;
    const float neg_inf = -1.0f / 0.0f;

    if (preet_crossfade_clamp_t(nan_v) != 0.0f) fail("clamp_t(NaN)");
    if (preet_crossfade_clamp_t(neg_inf) != 0.0f) fail("clamp_t(-Inf)");
    if (preet_crossfade_clamp_t(-0.25f) != 0.0f) fail("clamp_t(-0.25)");
    if (preet_crossfade_clamp_t(0.0f) != 0.0f) fail("clamp_t(0.0)");
    if (preet_crossfade_clamp_t(0.4f) != 0.4f) fail("clamp_t(0.4)");
    if (preet_crossfade_clamp_t(1.0f) != 1.0f) fail("clamp_t(1.0)");
    if (preet_crossfade_clamp_t(1.5f) != 1.0f) fail("clamp_t(1.5)");
    if (preet_crossfade_clamp_t(pos_inf) != 1.0f) fail("clamp_t(+Inf)");
}

static void test_equal_power(void) {
    float g_out = 0.0f, g_in = 0.0f;
    const float nan_v = 0.0f / 0.0f;

    preet_crossfade_eval(PREET_CROSSFADE_EQUAL_POWER, 0.0f, &g_out, &g_in);
    if (!near_f(g_out, 1.0f, PARITY_EPS) || !near_f(g_in, 0.0f, PARITY_EPS)) {
        fail("equal_power t=0");
    }

    preet_crossfade_eval(PREET_CROSSFADE_EQUAL_POWER, 0.5f, &g_out, &g_in);
    const float inv_sqrt2 = 0.70710678f;
    if (!near_f(g_out, inv_sqrt2, PARITY_EPS) || !near_f(g_in, inv_sqrt2, PARITY_EPS)) {
        fail("equal_power t=0.5");
    }

    preet_crossfade_eval(PREET_CROSSFADE_EQUAL_POWER, 1.0f, &g_out, &g_in);
    if (!near_f(g_out, 0.0f, PARITY_EPS) || !near_f(g_in, 1.0f, PARITY_EPS)) {
        fail("equal_power t=1");
    }

    preet_crossfade_eval(PREET_CROSSFADE_EQUAL_POWER, nan_v, &g_out, &g_in);
    if (!near_f(g_out, 1.0f, PARITY_EPS) || !near_f(g_in, 0.0f, PARITY_EPS)) {
        fail("equal_power t=NaN");
    }

    float prev_out = 2.0f, prev_in = -1.0f;
    for (int i = 0; i <= 1000; ++i) {
        const float t = (float)i / 1000.0f;
        preet_crossfade_eval(PREET_CROSSFADE_EQUAL_POWER, t, &g_out, &g_in);
        const float energy = g_out * g_out + g_in * g_in;
        if (!near_f(energy, 1.0f, PARITY_EPS)) fail("equal_power unity energy");
        if (g_out > prev_out + 1e-6f || g_in < prev_in - 1e-6f) fail("equal_power monotonicity");
        prev_out = g_out;
        prev_in = g_in;
    }

    /* Reference parity points shared with Blood and TypeScript tests. */
    preet_crossfade_eval(PREET_CROSSFADE_EQUAL_POWER, 0.25f, &g_out, &g_in);
    if (!near_f(g_out, 0.9238795f, PARITY_EPS) || !near_f(g_in, 0.3826834f, PARITY_EPS)) {
        fail("equal_power t=0.25 parity");
    }
    preet_crossfade_eval(PREET_CROSSFADE_EQUAL_POWER, 0.75f, &g_out, &g_in);
    if (!near_f(g_out, 0.3826834f, PARITY_EPS) || !near_f(g_in, 0.9238795f, PARITY_EPS)) {
        fail("equal_power t=0.75 parity");
    }
}

static void test_s_curve(void) {
    float g_out = 0.0f, g_in = 0.0f;

    preet_crossfade_eval(PREET_CROSSFADE_S_CURVE, 0.0f, &g_out, &g_in);
    if (!near_f(g_out, 1.0f, PARITY_EPS) || !near_f(g_in, 0.0f, PARITY_EPS)) fail("s_curve t=0");

    preet_crossfade_eval(PREET_CROSSFADE_S_CURVE, 0.25f, &g_out, &g_in);
    if (!near_f(g_out, 0.84375f, PARITY_EPS) || !near_f(g_in, 0.15625f, PARITY_EPS)) {
        fail("s_curve t=0.25 parity");
    }

    preet_crossfade_eval(PREET_CROSSFADE_S_CURVE, 0.5f, &g_out, &g_in);
    if (!near_f(g_out, 0.5f, PARITY_EPS) || !near_f(g_in, 0.5f, PARITY_EPS)) fail("s_curve t=0.5");

    preet_crossfade_eval(PREET_CROSSFADE_S_CURVE, 0.75f, &g_out, &g_in);
    if (!near_f(g_out, 0.15625f, PARITY_EPS) || !near_f(g_in, 0.84375f, PARITY_EPS)) {
        fail("s_curve t=0.75 parity");
    }

    preet_crossfade_eval(PREET_CROSSFADE_S_CURVE, 1.0f, &g_out, &g_in);
    if (!near_f(g_out, 0.0f, PARITY_EPS) || !near_f(g_in, 1.0f, PARITY_EPS)) fail("s_curve t=1");

    float prev_out = 2.0f, prev_in = -1.0f;
    for (int i = 0; i <= 1000; ++i) {
        const float t = (float)i / 1000.0f;
        preet_crossfade_eval(PREET_CROSSFADE_S_CURVE, t, &g_out, &g_in);
        if (!near_f(g_out + g_in, 1.0f, PARITY_EPS)) fail("s_curve unity sum");
        if (g_out > prev_out + 1e-6f || g_in < prev_in - 1e-6f) fail("s_curve monotonicity");
        prev_out = g_out;
        prev_in = g_in;
    }
}

static void test_linear_and_fallback(void) {
    float g_out = 0.0f, g_in = 0.0f;

    preet_crossfade_eval(PREET_CROSSFADE_LINEAR, 0.25f, &g_out, &g_in);
    if (!near_f(g_out, 0.75f, PARITY_EPS) || !near_f(g_in, 0.25f, PARITY_EPS)) fail("linear t=0.25");

    preet_crossfade_eval(PREET_CROSSFADE_LINEAR, 0.5f, &g_out, &g_in);
    if (!near_f(g_out, 0.5f, PARITY_EPS) || !near_f(g_in, 0.5f, PARITY_EPS)) fail("linear t=0.5");

    /* Unknown curve falls back to equal_power. */
    preet_crossfade_eval((PreetCrossfadeCurve)99, 0.5f, &g_out, &g_in);
    if (!near_f(g_out, 0.70710678f, PARITY_EPS) || !near_f(g_in, 0.70710678f, PARITY_EPS)) {
        fail("unknown curve fallback");
    }

    /* NULL pointer safety. */
    preet_crossfade_eval(PREET_CROSSFADE_LINEAR, 0.25f, &g_out, NULL);
    if (!near_f(g_out, 0.75f, PARITY_EPS)) fail("null gain_in");
    preet_crossfade_eval(PREET_CROSSFADE_LINEAR, 0.25f, NULL, &g_in);
    if (!near_f(g_in, 0.25f, PARITY_EPS)) fail("null gain_out");
}

static void test_mix_interleaved(void) {
    const float outgoing[10] = {1.0f, 1.0f, 1.0f, 1.0f, 1.0f, 1.0f, 1.0f, 1.0f, 1.0f, 1.0f};
    const float incoming[10] = {0.5f, -0.5f, 0.5f, -0.5f, 0.5f, -0.5f, 0.5f, -0.5f, 0.5f, -0.5f};
    float mixed[10] = {0};

    /* total_frames == 0 copies incoming verbatim. */
    preet_crossfade_mix_interleaved(PREET_CROSSFADE_EQUAL_POWER, outgoing, incoming, mixed, 5u, 0u, 0u);
    if (!near_f(mixed[0], 0.5f, PARITY_EPS) || !near_f(mixed[1], -0.5f, PARITY_EPS)) {
        fail("mix bypass incoming");
    }

    /* Linear ramp over 4 frames (t = 0.0, 0.25, 0.5, 0.75, 1.0). */
    preet_crossfade_mix_interleaved(PREET_CROSSFADE_LINEAR, outgoing, incoming, mixed, 5u, 0u, 4u);
    if (!near_f(mixed[0], 1.0f, PARITY_EPS) || !near_f(mixed[1], 1.0f, PARITY_EPS)) {
        fail("mix frame 0");
    }
    if (!near_f(mixed[4], 0.75f, PARITY_EPS) || !near_f(mixed[5], 0.25f, PARITY_EPS)) {
        fail("mix frame 2");
    }
    if (!near_f(mixed[8], 0.5f, PARITY_EPS) || !near_f(mixed[9], -0.5f, PARITY_EPS)) {
        fail("mix frame 4 clamped");
    }

    /* NULL outgoing treated as silence. */
    preet_crossfade_mix_interleaved(PREET_CROSSFADE_S_CURVE, NULL, incoming, mixed, 5u, 2u, 4u);
    if (!near_f(mixed[0], 0.25f, PARITY_EPS) || !near_f(mixed[1], -0.25f, PARITY_EPS)) {
        fail("mix null outgoing");
    }

    /* NULL output is a no-op. */
    preet_crossfade_mix_interleaved(PREET_CROSSFADE_EQUAL_POWER, outgoing, incoming, NULL, 5u, 0u, 4u);
}

static void assert_clean_samples(const float *buf, size_t sample_count, const char *ctx) {
    for (size_t i = 0; i < sample_count; ++i) {
        const float s = buf[i];
        if (!isfinite(s)) {
            fprintf(stderr, "FAIL: %s non-finite sample at %zu: %g\n", ctx, i, (double)s);
            exit(1);
        }
        if (fpclassify(s) == FP_SUBNORMAL) {
            fprintf(stderr, "FAIL: %s denormal sample at %zu: %g\n", ctx, i, (double)s);
            exit(1);
        }
    }
}

/* Independent 4x oversampled windowed-sinc true-peak meter (8 taps/phase). */
static float stress_true_peak_4x(const float *interleaved_lr, size_t frames) {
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

static void init_extreme_limiter(PreetBoostLimiter *lim) {
    if (!preet_limiter_init(lim, STRESS_SR)) {
        fail("stress preet_limiter_init");
    }
    float max_eq[PREET_EQ_BAND_COUNT];
    for (int b = 0; b < PREET_EQ_BAND_COUNT; ++b) {
        max_eq[b] = PREET_EQ_MAX_GAIN_DB; /* +12.0 dB on every band */
    }
    preet_limiter_set_eq_bands(lim, max_eq);
    preet_limiter_set_boost(lim, PREET_LIMITER_MAX_BOOST); /* 200% */

    /* Warm up 30 ms boost smoothing to full 2.0x before stress measurement. */
    float warmup[STRESS_BLOCK * 2u];
    for (size_t b = 0; b < 48u; ++b) {
        for (size_t i = 0; i < STRESS_BLOCK * 2u; ++i) warmup[i] = 0.0f;
        preet_limiter_process_interleaved(lim, warmup, STRESS_BLOCK);
    }
}

static void test_stress_eq12_boost200_crossfade(void) {
    const PreetCrossfadeCurve curves[3] = {
        PREET_CROSSFADE_EQUAL_POWER,
        PREET_CROSSFADE_S_CURVE,
        PREET_CROSSFADE_LINEAR,
    };
    const size_t total_frames = 8192u;
    float outgoing[STRESS_BLOCK * 2u];
    float incoming[STRESS_BLOCK * 2u];
    float mixed[STRESS_BLOCK * 2u];
    float full_out[8192u * 2u];

    for (size_t ci = 0; ci < 3u; ++ci) {
        PreetBoostLimiter lim;
        init_extreme_limiter(&lim);

        float max_sp = 0.0f;
        for (size_t start = 0; start < total_frames; start += STRESS_BLOCK) {
            for (size_t i = 0; i < STRESS_BLOCK; ++i) {
                const double t = (double)(start + i) / (double)STRESS_SR;
                /* Multi-band correlated full-scale chord hitting +12 dB EQ bands. */
                const float sig = 0.25f * (float)(
                    sin(2.0 * M_PI * 64.0 * t) +
                    sin(2.0 * M_PI * 250.0 * t) +
                    sin(2.0 * M_PI * 1000.0 * t) +
                    sin(2.0 * M_PI * 4000.0 * t)
                );
                outgoing[2u * i] = sig;
                outgoing[2u * i + 1u] = sig;
                incoming[2u * i] = sig;
                incoming[2u * i + 1u] = -sig;
            }
            preet_crossfade_mix_interleaved(
                curves[ci], outgoing, incoming, mixed, STRESS_BLOCK, start, total_frames
            );
            assert_clean_samples(mixed, STRESS_BLOCK * 2u, "crossfade mix");
            preet_limiter_process_interleaved(&lim, mixed, STRESS_BLOCK);
            assert_clean_samples(mixed, STRESS_BLOCK * 2u, "limiter out");

            for (size_t i = 0; i < STRESS_BLOCK * 2u; ++i) {
                full_out[start * 2u + i] = mixed[i];
                const float a = fabsf(mixed[i]);
                if (a > max_sp) max_sp = a;
            }
        }

        const float tp = stress_true_peak_4x(full_out, total_frames);
        const float gr = preet_limiter_last_gr_db(&lim);
        if ((double)max_sp > STRESS_STRICT_CEILING_LINEAR) {
            fprintf(stderr, "FAIL: stress curve=%zu sp=%.9f > -1.0 dBTP\n", ci, (double)max_sp);
            exit(1);
        }
        if ((double)tp > STRESS_STRICT_CEILING_LINEAR) {
            fprintf(stderr, "FAIL: stress curve=%zu tp4x=%.9f > -1.0 dBTP\n", ci, (double)tp);
            exit(1);
        }
        if (gr < 6.0f) {
            fprintf(stderr, "FAIL: stress curve=%zu expected heavy GR, got %.3f dB\n", ci, (double)gr);
            exit(1);
        }
    }
}

static void test_stress_impulse_and_bad_floats(void) {
    PreetBoostLimiter lim;
    init_extreme_limiter(&lim);

    const size_t total_frames = 4096u;
    float outgoing[4096u * 2u];
    float incoming[4096u * 2u];
    float mixed[4096u * 2u];

    for (size_t i = 0; i < total_frames * 2u; ++i) {
        outgoing[i] = 0.0f;
        incoming[i] = 0.0f;
    }

    /* Single-sample full-scale impulse at midpoint (tests exact deque expiry boundary). */
    outgoing[2u * 512u] = 1.0f;
    outgoing[2u * 512u + 1u] = -1.0f;
    incoming[2u * 512u] = 1.0f;
    incoming[2u * 512u + 1u] = -1.0f;

    /* Inject NaN, +Inf, -Inf, and denormals into both streams. */
    const float nan_v = 0.0f / 0.0f;
    const float pos_inf = 1.0f / 0.0f;
    const float neg_inf = -1.0f / 0.0f;
    const float subnormal_pos = FLT_MIN * 0.25f;
    const float subnormal_neg = -FLT_MIN * 0.25f;

    outgoing[2u * 1000u] = nan_v;
    incoming[2u * 1000u] = 0.5f;
    outgoing[2u * 1001u] = pos_inf;
    incoming[2u * 1001u] = neg_inf;
    outgoing[2u * 1002u] = subnormal_pos;
    incoming[2u * 1002u] = subnormal_neg;
    outgoing[2u * 1003u] = 1e-40f;
    incoming[2u * 1003u] = -1e-42f;

    preet_crossfade_mix_interleaved(
        PREET_CROSSFADE_EQUAL_POWER, outgoing, incoming, mixed, total_frames, 0u, total_frames
    );
    assert_clean_samples(mixed, total_frames * 2u, "bad-float crossfade mix");

    preet_limiter_process_interleaved(&lim, mixed, total_frames);
    assert_clean_samples(mixed, total_frames * 2u, "bad-float limiter out");

    float max_sp = 0.0f;
    for (size_t i = 0; i < total_frames * 2u; ++i) {
        const float a = fabsf(mixed[i]);
        if (a > max_sp) max_sp = a;
    }
    const float tp = stress_true_peak_4x(mixed, total_frames);
    if ((double)max_sp > STRESS_STRICT_CEILING_LINEAR || (double)tp > STRESS_STRICT_CEILING_LINEAR) {
        fprintf(stderr, "FAIL: impulse/bad-float sp=%.9f tp4x=%.9f > -1.0 dBTP\n",
                (double)max_sp, (double)tp);
        exit(1);
    }

    /* Flush decaying EQ tails to verify zero denormals under prolonged silence. */
    for (size_t i = 0; i < total_frames * 2u; ++i) mixed[i] = 0.0f;
    for (int blk = 0; blk < 16; ++blk) {
        preet_limiter_process_interleaved(&lim, mixed, total_frames);
        assert_clean_samples(mixed, total_frames * 2u, "silence tail");
        for (size_t i = 0; i < total_frames * 2u; ++i) mixed[i] = 0.0f;
    }
}

static void test_start_frame_overflow_clamp(void) {
    const float out_lr[4] = {1.0f, -1.0f, 1.0f, -1.0f};
    const float in_lr[4] = {0.25f, 0.5f, -0.25f, -0.5f};
    float mixed[4] = {0.0f, 0.0f, 0.0f, 0.0f};

    /* Near UINT64_MAX, start_frame + frame must saturate to t=1.0 (incoming only), never wrap. */
    preet_crossfade_mix_interleaved(
        PREET_CROSSFADE_LINEAR, out_lr, in_lr, mixed, 2u, UINT64_MAX, 100u
    );
    for (size_t i = 0; i < 4u; ++i) {
        if (!near_f(mixed[i], in_lr[i], 1e-6f)) {
            fail("start_frame overflow clamps to incoming");
        }
    }
}

int main(void) {
    test_clamp_helpers();
    test_equal_power();
    test_s_curve();
    test_linear_and_fallback();
    test_mix_interleaved();
    test_start_frame_overflow_clamp();
    test_stress_eq12_boost200_crossfade();
    test_stress_impulse_and_bad_floats();
    printf("crossfade tests passed\n");
    return 0;
}
