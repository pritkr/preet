#include "boost_limiter.h"

#include <math.h>
#include <string.h>

#ifndef PREET_PI
#define PREET_PI 3.14159265358979323846
#endif

static const float k_eq_freqs_hz[PREET_EQ_BAND_COUNT] = {
    32.0f, 64.0f, 125.0f, 250.0f, 500.0f,
    1000.0f, 2000.0f, 4000.0f, 8000.0f, 16000.0f,
};

static void eq_band_set_unity(PreetEqBandCoeffs *c) {
    c->b0 = 1.0f;
    c->b1 = 0.0f;
    c->b2 = 0.0f;
    c->a1 = 0.0f;
    c->a2 = 0.0f;
}

static void eq_compute_peaking(
    PreetEqBandCoeffs *c,
    uint32_t sample_rate,
    float freq_hz,
    float gain_db
) {
    if (sample_rate == 0u || freq_hz <= 0.0f || freq_hz >= 0.45f * (float)sample_rate) {
        eq_band_set_unity(c);
        return;
    }
    if (!isfinite(gain_db) || fabsf(gain_db) < 1e-4f) {
        eq_band_set_unity(c);
        return;
    }

    const double A = pow(10.0, (double)gain_db / 40.0);
    const double w0 = 2.0 * PREET_PI * (double)freq_hz / (double)sample_rate;
    const double cos_w0 = cos(w0);
    const double alpha = sin(w0) / (2.0 * (double)PREET_EQ_Q);
    const double a0 = 1.0 + alpha / A;
    if (fabs(a0) < 1e-12 || !isfinite(a0)) {
        eq_band_set_unity(c);
        return;
    }
    const double inv_a0 = 1.0 / a0;
    c->b0 = (float)((1.0 + alpha * A) * inv_a0);
    c->b1 = (float)((-2.0 * cos_w0) * inv_a0);
    c->b2 = (float)((1.0 - alpha * A) * inv_a0);
    c->a1 = (float)((-2.0 * cos_w0) * inv_a0);
    c->a2 = (float)((1.0 - alpha / A) * inv_a0);

    if (!isfinite(c->b0) || !isfinite(c->b1) || !isfinite(c->b2) ||
        !isfinite(c->a1) || !isfinite(c->a2)) {
        eq_band_set_unity(c);
    }
}

static void eq_snapshot_init_unity(PreetEqSnapshot *snap) {
    for (int b = 0; b < PREET_EQ_BAND_COUNT; ++b) {
        eq_band_set_unity(&snap->bands[b]);
        snap->gains_db[b] = 0.0f;
    }
    snap->enabled = false;
}

static inline float eq_process_sample(
    const PreetEqBandCoeffs *c,
    PreetEqBandState *s,
    float x
) {
    float y = c->b0 * x + s->z1;
    float z1 = c->b1 * x - c->a1 * y + s->z2;
    float z2 = c->b2 * x - c->a2 * y;

    if (!isfinite(y) || !isfinite(z1) || !isfinite(z2)) {
        s->z1 = 0.0f;
        s->z2 = 0.0f;
        return 0.0f;
    }
    if (fabsf(y) < 1e-20f) y = 0.0f;
    if (fabsf(z1) < 1e-20f) z1 = 0.0f;
    if (fabsf(z2) < 1e-20f) z2 = 0.0f;
    s->z1 = z1;
    s->z2 = z2;
    return y;
}

static float clampf(float x, float lo, float hi) {
    if (x < lo) return lo;
    if (x > hi) return hi;
    return x;
}

static float one_pole_coeff(uint32_t sample_rate, float time_ms) {
    if (sample_rate == 0u || time_ms <= 0.0f) {
        return 0.0f;
    }
    const double tau_samples = (double)sample_rate * ((double)time_ms * 0.001);
    return (float)exp(-1.0 / tau_samples);
}

static void build_polyphase_fir(
    float taps[PREET_LIMITER_OVERSAMPLE][PREET_LIMITER_TAPS_PER_PHASE]
) {
    const int os = PREET_LIMITER_OVERSAMPLE;
    const int tpp = PREET_LIMITER_TAPS_PER_PHASE;
    const int total = os * tpp;
    const double center = 0.5 * (double)(total - 1);
    const double cutoff = 0.5 / (double)os; /* Nyquist of input rate */

    for (int p = 0; p < os; ++p) {
        double phase_sum = 0.0;
        for (int k = 0; k < tpp; ++k) {
            const int idx = k * os + p;
            const double x = (double)idx - center;
            double sinc;
            if (fabs(x) < 1e-12) {
                sinc = 2.0 * cutoff;
            } else {
                const double arg = 2.0 * PREET_PI * cutoff * x;
                sinc = sin(arg) / (PREET_PI * x);
            }
            const double w_arg = 2.0 * PREET_PI * (double)idx / (double)(total - 1);
            const double win = 0.42 - 0.5 * cos(w_arg) + 0.08 * cos(2.0 * w_arg);
            const double coeff = sinc * win;
            taps[p][k] = (float)coeff;
            phase_sum += coeff;
        }
        /* Normalize each polyphase branch to exact unity DC gain. */
        if (fabs(phase_sum) > 1e-12) {
            const float inv = (float)(1.0 / phase_sum);
            for (int k = 0; k < tpp; ++k) {
                taps[p][k] *= inv;
            }
        }
    }
}

static float fir_true_peak_4x(
    const PreetBoostLimiter *lim,
    float in_l,
    float in_r
) {
    float peak = fabsf(in_l);
    const float abs_r = fabsf(in_r);
    if (abs_r > peak) peak = abs_r;

    /* Evaluate all 4 polyphase branches using circular history buffer. */
    const uint32_t newest = lim->fir_pos;
    const uint32_t mask = PREET_LIMITER_TAPS_PER_PHASE - 1u;
    for (int p = 0; p < PREET_LIMITER_OVERSAMPLE; ++p) {
        float acc_l = 0.0f;
        float acc_r = 0.0f;
        const float *h = lim->fir_taps[p];
        for (uint32_t k = 0u; k < PREET_LIMITER_TAPS_PER_PHASE; ++k) {
            const uint32_t idx = (newest - k) & mask;
            acc_l += h[k] * lim->fir_hist_l[idx];
            acc_r += h[k] * lim->fir_hist_r[idx];
        }
        const float mag_l = fabsf(acc_l);
        const float mag_r = fabsf(acc_r);
        if (mag_l > peak) peak = mag_l;
        if (mag_r > peak) peak = mag_r;
    }
    return peak;
}

static float deque_push_and_max(
    PreetBoostLimiter *lim,
    uint64_t index,
    float value
) {
    const uint32_t mask = PREET_LIMITER_DEQUE_CAP - 1u;
    const uint64_t window = (uint64_t)lim->lookahead_frames;

    /* Expire entries older than the lookahead window (keep index - la active for exiting sample). */
    while (lim->deque_count > 0u) {
        const PreetDequeEntry *front = &lim->deque[lim->deque_head];
        if (index - front->index > window) {
            lim->deque_head = (lim->deque_head + 1u) & mask;
            lim->deque_count--;
        } else {
            break;
        }
    }

    /* Maintain monotonically decreasing values from front to back. */
    while (lim->deque_count > 0u) {
        const uint32_t back_idx = (lim->deque_head + lim->deque_count - 1u) & mask;
        if (lim->deque[back_idx].value <= value) {
            lim->deque_count--;
        } else {
            break;
        }
    }

    /* Push new entry to back (capacity >= lookahead_frames, never overflows). */
    const uint32_t insert_idx = (lim->deque_head + lim->deque_count) & mask;
    lim->deque[insert_idx].index = index;
    lim->deque[insert_idx].value = value;
    lim->deque_count++;

    return lim->deque[lim->deque_head].value;
}

bool preet_limiter_init(PreetBoostLimiter *lim, uint32_t sample_rate) {
    if (!lim || sample_rate == 0u) {
        return false;
    }

    memset(lim, 0, sizeof(*lim));
    lim->sample_rate = sample_rate;

    uint32_t la = (uint32_t)lround((double)sample_rate * (double)PREET_LIMITER_LOOKAHEAD_MS * 0.001);
    if (la < PREET_LIMITER_TAPS_PER_PHASE) {
        la = PREET_LIMITER_TAPS_PER_PHASE;
    }
    if (la >= PREET_LIMITER_DEQUE_CAP) {
        la = PREET_LIMITER_DEQUE_CAP - 1u;
    }
    lim->lookahead_frames = la;
    lim->ceiling = PREET_LIMITER_CEILING_LINEAR;
    lim->boost_smooth_coeff = one_pole_coeff(sample_rate, PREET_LIMITER_BOOST_SMOOTH_MS);
    lim->release_coeff = one_pole_coeff(sample_rate, PREET_LIMITER_RELEASE_MS);

    build_polyphase_fir(lim->fir_taps);
    eq_snapshot_init_unity(&lim->eq_slots[0]);
    eq_snapshot_init_unity(&lim->eq_slots[1]);
    atomic_store_explicit(&lim->eq_active_slot, 0u, memory_order_release);
    preet_limiter_reset(lim);
    return true;
}

void preet_limiter_reset(PreetBoostLimiter *lim) {
    if (!lim) {
        return;
    }

    memset(lim->fir_hist_l, 0, sizeof(lim->fir_hist_l));
    memset(lim->fir_hist_r, 0, sizeof(lim->fir_hist_r));
    lim->fir_pos = 0u;

    memset(lim->delay_l, 0, sizeof(lim->delay_l));
    memset(lim->delay_r, 0, sizeof(lim->delay_r));
    lim->delay_pos = 0u;

    memset(lim->eq_state_l, 0, sizeof(lim->eq_state_l));
    memset(lim->eq_state_r, 0, sizeof(lim->eq_state_r));

    lim->deque_head = 0u;
    lim->deque_count = 0u;
    lim->sample_index = 0u;

    lim->target_boost = PREET_LIMITER_UNITY_BOOST;
    lim->current_boost = PREET_LIMITER_UNITY_BOOST;
    lim->gain = 1.0f;
    lim->last_gr_db = 0.0f;
    lim->muted_clamp = false;
}

void preet_limiter_set_boost(PreetBoostLimiter *lim, float boost) {
    if (!lim) {
        return;
    }
    if (isnan(boost)) {
        return;
    }
    lim->target_boost = clampf(boost, PREET_LIMITER_MIN_BOOST, PREET_LIMITER_MAX_BOOST);
}

void preet_limiter_set_muted_clamp(PreetBoostLimiter *lim, bool muted) {
    if (!lim) {
        return;
    }
    lim->muted_clamp = muted;
    if (muted) {
        lim->target_boost = PREET_LIMITER_UNITY_BOOST;
        lim->current_boost = PREET_LIMITER_UNITY_BOOST;
    }
}

void preet_limiter_set_eq_bands(PreetBoostLimiter *lim, const float gains_db[PREET_EQ_BAND_COUNT]) {
    if (!lim || !gains_db) {
        return;
    }
    const uint32_t cur = atomic_load_explicit(&lim->eq_active_slot, memory_order_relaxed) & 1u;
    const uint32_t next = cur ^ 1u;
    PreetEqSnapshot *snap = &lim->eq_slots[next];
    bool any_active = false;

    for (int b = 0; b < PREET_EQ_BAND_COUNT; ++b) {
        const float raw = gains_db[b];
        const float clamped = isfinite(raw)
            ? clampf(raw, PREET_EQ_MIN_GAIN_DB, PREET_EQ_MAX_GAIN_DB)
            : 0.0f;
        snap->gains_db[b] = clamped;
        eq_compute_peaking(&snap->bands[b], lim->sample_rate, k_eq_freqs_hz[b], clamped);
        if (fabsf(clamped) >= 1e-4f) {
            any_active = true;
        }
    }
    snap->enabled = any_active;
    atomic_store_explicit(&lim->eq_active_slot, next, memory_order_release);
}

void preet_limiter_process_interleaved(
    PreetBoostLimiter *lim,
    float *interleaved_lr,
    size_t frames
) {
    if (!lim || !interleaved_lr || frames == 0u) {
        return;
    }

    const uint32_t la = lim->lookahead_frames;
    const float ceiling = lim->ceiling;
    const float b_coeff = lim->boost_smooth_coeff;
    const float b_inv = 1.0f - b_coeff;
    const float r_coeff = lim->release_coeff;
    const float r_inv = 1.0f - r_coeff;
    const float target_boost = lim->muted_clamp ? PREET_LIMITER_UNITY_BOOST : lim->target_boost;
    const uint32_t fir_mask = PREET_LIMITER_TAPS_PER_PHASE - 1u;
    const uint32_t eq_slot = atomic_load_explicit(&lim->eq_active_slot, memory_order_acquire) & 1u;
    const PreetEqSnapshot *eq = &lim->eq_slots[eq_slot];
    const bool eq_enabled = eq->enabled;

    float boost = lim->current_boost;
    float gain = lim->gain;

    for (size_t i = 0u; i < frames; ++i) {
        float in_l = interleaved_lr[2u * i];
        float in_r = interleaved_lr[2u * i + 1u];

        /* Guard against non-finite and denormal inputs without trapping. */
        if (!isfinite(in_l) || fabsf(in_l) < 1e-30f) in_l = 0.0f;
        if (!isfinite(in_r) || fabsf(in_r) < 1e-30f) in_r = 0.0f;

        /* 30 ms one-pole smoothed pre-gain boost (0.0 .. 2.0). */
        boost = b_coeff * boost + b_inv * target_boost;
        if (fabsf(boost) < 1e-30f) boost = 0.0f;
        float boosted_l = in_l * boost;
        float boosted_r = in_r * boost;

        /* Pre-allocated 10-band stereo peaking biquad EQ cascade ahead of limiter. */
        if (eq_enabled) {
            for (int b = 0; b < PREET_EQ_BAND_COUNT; ++b) {
                boosted_l = eq_process_sample(&eq->bands[b], &lim->eq_state_l[b], boosted_l);
                boosted_r = eq_process_sample(&eq->bands[b], &lim->eq_state_r[b], boosted_r);
            }
        }

        /* Push boosted/EQ'd sample into 4x polyphase FIR history ring. */
        const uint32_t next_fir_pos = (lim->fir_pos + 1u) & fir_mask;
        lim->fir_pos = next_fir_pos;
        lim->fir_hist_l[next_fir_pos] = boosted_l;
        lim->fir_hist_r[next_fir_pos] = boosted_r;

        /* Measure 4x oversampled true peak and update monotonic-deque max. */
        const float tp = fir_true_peak_4x(lim, boosted_l, boosted_r);
        const float win_max = deque_push_and_max(lim, lim->sample_index++, tp);

        /* Stereo-linked gain computer: instant attack on lookahead window max, 150 ms release. */
        const float g_req = (win_max > ceiling && win_max > 0.0f) ? (ceiling / win_max) : 1.0f;
        if (g_req < gain) {
            gain = g_req;
        } else {
            gain = r_coeff * gain + r_inv * g_req;
            if (gain > 1.0f) gain = 1.0f;
        }

        /* Read delayed sample (exact `lookahead_frames` delay) and write new boosted sample. */
        const uint32_t dpos = lim->delay_pos;
        const float delayed_l = lim->delay_l[dpos];
        const float delayed_r = lim->delay_r[dpos];
        lim->delay_l[dpos] = boosted_l;
        lim->delay_r[dpos] = boosted_r;
        lim->delay_pos = (dpos + 1u == la) ? 0u : (dpos + 1u);

        if (lim->muted_clamp) {
            interleaved_lr[2u * i] = 0.0f;
            interleaved_lr[2u * i + 1u] = 0.0f;
        } else {
            const float out_l = delayed_l * gain;
            const float out_r = delayed_r * gain;
            interleaved_lr[2u * i] = (isfinite(out_l) && fabsf(out_l) >= 1e-30f) ? out_l : 0.0f;
            interleaved_lr[2u * i + 1u] = (isfinite(out_r) && fabsf(out_r) >= 1e-30f) ? out_r : 0.0f;
        }
    }

    lim->current_boost = boost;
    lim->gain = gain;
    if (gain < 1.0f && gain > 1e-12f) {
        lim->last_gr_db = -20.0f * log10f(gain);
    } else if (gain <= 1e-12f) {
        lim->last_gr_db = 240.0f;
    } else {
        lim->last_gr_db = 0.0f;
    }
}

uint32_t preet_limiter_latency_frames(const PreetBoostLimiter *lim) {
    return lim ? lim->lookahead_frames : 0u;
}

float preet_limiter_last_gr_db(const PreetBoostLimiter *lim) {
    return lim ? lim->last_gr_db : 0.0f;
}
