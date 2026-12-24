#include "../mpv_adapter.h"

#include <assert.h>
#include <stdio.h>

int main(void) {
    /* URL validation (strict HTTPS/file only, rejects option/control injection). */
    assert(preet_mpv_validate_media_url("https://rr1---sn.googlevideo.com/videoplayback") == PREET_MPV_OK);
    assert(preet_mpv_validate_media_url("file:///tmp/sample.mp4") == PREET_MPV_OK);
    assert(preet_mpv_validate_media_url("http://insecure.example/video.mp4") == PREET_MPV_ERR_UNSAFE_URL);
    assert(preet_mpv_validate_media_url("--script=evil.lua") == PREET_MPV_ERR_UNSAFE_URL);
    assert(preet_mpv_validate_media_url("https://example.com/v\n--flag") == PREET_MPV_ERR_UNSAFE_URL);
    assert(preet_mpv_validate_media_url("") == PREET_MPV_ERR_UNSAFE_URL);
    assert(preet_mpv_validate_media_url(NULL) == PREET_MPV_ERR_UNSAFE_URL);

    /* Without -DPREET_USE_LIBMPV, adapter fails closed cleanly with PREET_MPV_ERR_UNAVAILABLE. */
    assert(preet_mpv_is_compiled() == 0);
    preet_mpv_handle *h = NULL;
    assert(preet_mpv_create(&h) == PREET_MPV_ERR_UNAVAILABLE);
    assert(h == NULL);
    assert(preet_mpv_prepare_url(h, "https://example.com/watch") == PREET_MPV_ERR_UNAVAILABLE);
    assert(preet_mpv_set_paused(h, 0) == PREET_MPV_ERR_UNAVAILABLE);
    assert(preet_mpv_seek_ms(h, 5000) == PREET_MPV_ERR_UNAVAILABLE);
    assert(preet_mpv_seek_ms(h, -1) == PREET_MPV_ERR_INVALID_ARG);
    assert(preet_mpv_set_caption_sid(h, 1) == PREET_MPV_ERR_UNAVAILABLE);
    assert(preet_mpv_set_chapter(h, 0) == PREET_MPV_ERR_UNAVAILABLE);
    assert(preet_mpv_set_chapter(h, -2) == PREET_MPV_ERR_INVALID_ARG);
    assert(preet_mpv_stop(h) == PREET_MPV_ERR_UNAVAILABLE);

    preet_mpv_status st;
    assert(preet_mpv_get_status(h, &st) == PREET_MPV_ERR_UNAVAILABLE);
    assert(st.compiled_with_libmpv == 0);
    assert(st.ready == 0);

    preet_mpv_destroy(NULL);
    puts("mpv_adapter_test: OK (URL validation + absent-backend fallback)");
    return 0;
}
