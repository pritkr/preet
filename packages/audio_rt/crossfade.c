#include "crossfade.h"

#include <math.h>

uint32_t preet_crossfade_clamp_ms(uint32_t duration_ms) {
    return duration_ms > PREET_CROSSFADE_MAX_MS ? PREET_CROSSFADE_MAX_MS : duration_ms;
}

float preet_crossfade_clamp_t(float t) {
    if (t != t) {
        return 0.0f;
    }
    if (t < 0.0f) {
        return 0.0f;
    }
    if (t > 1.0f) {
        return 1.0f;
    }
    return t;
}

void preet_crossfade_eval(
    PreetCrossfadeCurve curve,
    float t,
    float *gain_out,
    float *gain_in
) {
    const float tc = preet_crossfade_clamp_t(t);
    const double td = (double)tc;
    double out_w = 1.0;
    double in_w = 0.0;

    if (tc == 0.0f) {
        out_w = 1.0;
        in_w = 0.0;
    } else if (tc == 1.0f) {
        out_w = 0.0;
        in_w = 1.0;
    } else {
        switch (curve) {
            case PREET_CROSSFADE_S_CURVE: {
                const double s = td * td * (3.0 - 2.0 * td);
                out_w = 1.0 - s;
                in_w = s;
                break;
            }
            case PREET_CROSSFADE_LINEAR:
                out_w = 1.0 - td;
                in_w = td;
                break;
            case PREET_CROSSFADE_EQUAL_POWER:
            default: {
                const double angle = td * PREET_CROSSFADE_HALF_PI;
                out_w = cos(angle);
                in_w = sin(angle);
                break;
            }
        }
    }

    if (gain_out != NULL) {
        *gain_out = (float)out_w;
    }
    if (gain_in != NULL) {
        *gain_in = (float)in_w;
    }
}

static inline float sanitize_sample(float x) {
    if (!isfinite(x) || fabsf(x) < 1e-30f) {
        return 0.0f;
    }
    return x;
}

void preet_crossfade_mix_interleaved(
    PreetCrossfadeCurve curve,
    const float *outgoing_lr,
    const float *incoming_lr,
    float *output_lr,
    size_t frames,
    uint64_t start_frame,
    uint64_t total_frames
) {
    if (output_lr == NULL || frames == 0) {
        return;
    }

    if (total_frames == 0) {
        for (size_t i = 0; i < frames * 2u; ++i) {
            output_lr[i] = incoming_lr != NULL ? sanitize_sample(incoming_lr[i]) : 0.0f;
        }
        return;
    }

    const double inv_total = 1.0 / (double)total_frames;
    for (size_t frame = 0; frame < frames; ++frame) {
        const float t = (start_frame >= total_frames || (uint64_t)frame >= total_frames - start_frame)
            ? 1.0f
            : (float)((double)(start_frame + (uint64_t)frame) * inv_total);
        float g_out = 0.0f;
        float g_in = 0.0f;
        preet_crossfade_eval(curve, t, &g_out, &g_in);

        const size_t idx = frame * 2u;
        const float o_l = outgoing_lr != NULL ? sanitize_sample(outgoing_lr[idx]) : 0.0f;
        const float o_r = outgoing_lr != NULL ? sanitize_sample(outgoing_lr[idx + 1u]) : 0.0f;
        const float i_l = incoming_lr != NULL ? sanitize_sample(incoming_lr[idx]) : 0.0f;
        const float i_r = incoming_lr != NULL ? sanitize_sample(incoming_lr[idx + 1u]) : 0.0f;

        output_lr[idx] = sanitize_sample(o_l * g_out + i_l * g_in);
        output_lr[idx + 1u] = sanitize_sample(o_r * g_out + i_r * g_in);
    }
}
