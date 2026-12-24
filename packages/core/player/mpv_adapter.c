#include "mpv_adapter.h"

#include <stdlib.h>
#include <string.h>

#ifdef PREET_USE_LIBMPV
#include <mpv/client.h>
#endif

struct preet_mpv_handle {
#ifdef PREET_USE_LIBMPV
    mpv_handle *ctx;
#endif
    int ready;
    int paused;
    int captions_enabled;
    int active_caption_sid;
    int active_chapter;
    int64_t position_ms;
};

int preet_mpv_is_compiled(void) {
#ifdef PREET_USE_LIBMPV
    return 1;
#else
    return 0;
#endif
}

int preet_mpv_validate_media_url(const char *url) {
    if (!url || url[0] == '\0' || url[0] == '-') {
        return PREET_MPV_ERR_UNSAFE_URL;
    }
    size_t len = strlen(url);
    if (len > 4096U) {
        return PREET_MPV_ERR_UNSAFE_URL;
    }
    int ok_scheme = (strncmp(url, "https://", 8) == 0 && len > 8U) ||
                    (strncmp(url, "file://", 7) == 0 && len > 7U);
    if (!ok_scheme) {
        return PREET_MPV_ERR_UNSAFE_URL;
    }
    for (size_t i = 0; i < len; i++) {
        unsigned char ch = (unsigned char)url[i];
        if (ch < 0x21U || ch == 0x7fU) {
            return PREET_MPV_ERR_UNSAFE_URL;
        }
    }
    return PREET_MPV_OK;
}

int preet_mpv_create(preet_mpv_handle **out) {
    if (!out) {
        return PREET_MPV_ERR_INVALID_ARG;
    }
    *out = NULL;
#ifdef PREET_USE_LIBMPV
    mpv_handle *ctx = mpv_create();
    if (!ctx) {
        return PREET_MPV_ERR_BACKEND;
    }
    /* AnonymousOnly: disable ytdl/script/cookie hooks inside libmpv. */
    (void)mpv_set_option_string(ctx, "ytdl", "no");
    (void)mpv_set_option_string(ctx, "cookies", "no");
    (void)mpv_set_option_string(ctx, "pause", "yes");
    (void)mpv_set_option_string(ctx, "terminal", "no");
    if (mpv_initialize(ctx) < 0) {
        mpv_terminate_destroy(ctx);
        return PREET_MPV_ERR_BACKEND;
    }
    preet_mpv_handle *h = (preet_mpv_handle *)calloc(1, sizeof(*h));
    if (!h) {
        mpv_terminate_destroy(ctx);
        return PREET_MPV_ERR_BACKEND;
    }
    h->ctx = ctx;
    h->paused = 1;
    *out = h;
    return PREET_MPV_OK;
#else
    return PREET_MPV_ERR_UNAVAILABLE;
#endif
}

int preet_mpv_prepare_url(preet_mpv_handle *h, const char *url) {
    int vrc = preet_mpv_validate_media_url(url);
    if (vrc != PREET_MPV_OK) {
        return vrc;
    }
    if (!h) {
        return PREET_MPV_ERR_UNAVAILABLE;
    }
#ifdef PREET_USE_LIBMPV
    int yes = 1;
    (void)mpv_set_property(h->ctx, "pause", MPV_FORMAT_FLAG, &yes);
    const char *cmd[] = {"loadfile", url, "replace", NULL};
    if (mpv_command(h->ctx, cmd) < 0) {
        return PREET_MPV_ERR_BACKEND;
    }
    h->ready = 1;
    h->paused = 1;
    h->position_ms = 0;
    return PREET_MPV_OK;
#else
    (void)h;
    return PREET_MPV_ERR_UNAVAILABLE;
#endif
}

int preet_mpv_set_paused(preet_mpv_handle *h, int paused) {
    if (!h) {
        return PREET_MPV_ERR_UNAVAILABLE;
    }
    if (!h->ready) {
        return PREET_MPV_ERR_NOT_READY;
    }
#ifdef PREET_USE_LIBMPV
    int flag = paused ? 1 : 0;
    if (mpv_set_property(h->ctx, "pause", MPV_FORMAT_FLAG, &flag) < 0) {
        return PREET_MPV_ERR_BACKEND;
    }
    h->paused = flag;
    return PREET_MPV_OK;
#else
    (void)paused;
    return PREET_MPV_ERR_UNAVAILABLE;
#endif
}

int preet_mpv_seek_ms(preet_mpv_handle *h, int64_t pos_ms) {
    if (pos_ms < 0) {
        return PREET_MPV_ERR_INVALID_ARG;
    }
    if (!h) {
        return PREET_MPV_ERR_UNAVAILABLE;
    }
    if (!h->ready) {
        return PREET_MPV_ERR_NOT_READY;
    }
#ifdef PREET_USE_LIBMPV
    double sec = (double)pos_ms / 1000.0;
    if (mpv_set_property(h->ctx, "time-pos", MPV_FORMAT_DOUBLE, &sec) < 0) {
        return PREET_MPV_ERR_BACKEND;
    }
    h->position_ms = pos_ms;
    return PREET_MPV_OK;
#else
    return PREET_MPV_ERR_UNAVAILABLE;
#endif
}

int preet_mpv_set_caption_sid(preet_mpv_handle *h, int sid) {
    if (!h) {
        return PREET_MPV_ERR_UNAVAILABLE;
    }
#ifdef PREET_USE_LIBMPV
    if (sid <= 0) {
        if (mpv_set_property_string(h->ctx, "sid", "no") < 0) {
            return PREET_MPV_ERR_BACKEND;
        }
        h->captions_enabled = 0;
        h->active_caption_sid = 0;
    } else {
        int64_t val = (int64_t)sid;
        if (mpv_set_property(h->ctx, "sid", MPV_FORMAT_INT64, &val) < 0) {
            return PREET_MPV_ERR_BACKEND;
        }
        h->captions_enabled = 1;
        h->active_caption_sid = sid;
    }
    return PREET_MPV_OK;
#else
    (void)sid;
    return PREET_MPV_ERR_UNAVAILABLE;
#endif
}

int preet_mpv_set_chapter(preet_mpv_handle *h, int chapter_index) {
    if (chapter_index < 0) {
        return PREET_MPV_ERR_INVALID_ARG;
    }
    if (!h) {
        return PREET_MPV_ERR_UNAVAILABLE;
    }
#ifdef PREET_USE_LIBMPV
    int64_t val = (int64_t)chapter_index;
    if (mpv_set_property(h->ctx, "chapter", MPV_FORMAT_INT64, &val) < 0) {
        return PREET_MPV_ERR_BACKEND;
    }
    h->active_chapter = chapter_index;
    return PREET_MPV_OK;
#else
    return PREET_MPV_ERR_UNAVAILABLE;
#endif
}

int preet_mpv_stop(preet_mpv_handle *h) {
    if (!h) {
        return PREET_MPV_ERR_UNAVAILABLE;
    }
#ifdef PREET_USE_LIBMPV
    const char *cmd[] = {"stop", NULL};
    (void)mpv_command(h->ctx, cmd);
    h->ready = 0;
    h->paused = 1;
    h->position_ms = 0;
    return PREET_MPV_OK;
#else
    return PREET_MPV_ERR_UNAVAILABLE;
#endif
}

int preet_mpv_get_status(const preet_mpv_handle *h, preet_mpv_status *out) {
    if (!out) {
        return PREET_MPV_ERR_INVALID_ARG;
    }
    memset(out, 0, sizeof(*out));
    out->compiled_with_libmpv = preet_mpv_is_compiled();
    if (!h) {
        return PREET_MPV_ERR_UNAVAILABLE;
    }
    out->ready = h->ready;
    out->paused = h->paused;
    out->captions_enabled = h->captions_enabled;
    out->active_caption_sid = h->active_caption_sid;
    out->active_chapter = h->active_chapter;
    out->position_ms = h->position_ms;
    return PREET_MPV_OK;
}

void preet_mpv_destroy(preet_mpv_handle *h) {
    if (!h) {
        return;
    }
#ifdef PREET_USE_LIBMPV
    if (h->ctx) {
        mpv_terminate_destroy(h->ctx);
        h->ctx = NULL;
    }
#endif
    free(h);
}
