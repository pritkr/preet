#define _POSIX_C_SOURCE 200809L

#include "../sqlite_shim.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#define CHECK(expr)                                                                 \
    do {                                                                            \
        if (!(expr)) {                                                              \
            fprintf(stderr, "FAIL %s:%d: %s\n", __FILE__, __LINE__, #expr);        \
            cleanup_db_files(db_path);                                              \
            return 1;                                                               \
        }                                                                           \
    } while (0)

static void cleanup_db_files(const char *path) {
    if (path == NULL || path[0] == '\0') {
        return;
    }
    char sidecar[512];
    (void)remove(path);
    snprintf(sidecar, sizeof(sidecar), "%s-wal", path);
    (void)remove(sidecar);
    snprintf(sidecar, sizeof(sidecar), "%s-shm", path);
    (void)remove(sidecar);
}

int main(void) {
    char db_path[] = "/tmp/preet_sqlite_shim_XXXXXX";
    int fd = mkstemp(db_path);
    if (fd < 0) {
        fprintf(stderr, "FAIL: mkstemp failed\n");
        return 1;
    }
    close(fd);

    PreetDb *db = NULL;
    char buf[256];
    size_t out_len = 0;
    int version = 0;

    /* Invalid arg checks */
    CHECK(preet_db_open(NULL, &db) == PREET_DB_ERR_INVALID_ARG);
    CHECK(preet_db_open("", &db) == PREET_DB_ERR_INVALID_ARG);
    CHECK(preet_db_open(db_path, NULL) == PREET_DB_ERR_INVALID_ARG);

    /* Open and verify schema v1 */
    CHECK(preet_db_open(db_path, &db) == PREET_DB_OK);
    CHECK(db != NULL);
    CHECK(preet_db_user_version(db, &version) == PREET_DB_OK);
    CHECK(version == 1);

    /* Settings: set, get, overwrite, buffer-too-small, delete, not-found */
    CHECK(preet_db_set_setting(db, "theme_id", "midnight-ink") == PREET_DB_OK);
    CHECK(preet_db_set_setting(db, "volume_pct", "85") == PREET_DB_OK);

    CHECK(preet_db_get_setting(db, "theme_id", buf, sizeof(buf), &out_len) == PREET_DB_OK);
    CHECK(out_len == strlen("midnight-ink"));
    CHECK(strcmp(buf, "midnight-ink") == 0);

    CHECK(preet_db_get_setting(db, "volume_pct", buf, sizeof(buf), &out_len) == PREET_DB_OK);
    CHECK(out_len == 2);
    CHECK(strcmp(buf, "85") == 0);

    /* Overwrite */
    CHECK(preet_db_set_setting(db, "volume_pct", "120") == PREET_DB_OK);
    CHECK(preet_db_get_setting(db, "volume_pct", buf, sizeof(buf), &out_len) == PREET_DB_OK);
    CHECK(strcmp(buf, "120") == 0);

    /* Buffer too small + size probe */
    char tiny[4];
    CHECK(preet_db_get_setting(db, "theme_id", tiny, sizeof(tiny), &out_len) ==
          PREET_DB_ERR_BUFFER_TOO_SMALL);
    CHECK(out_len == strlen("midnight-ink"));
    CHECK(tiny[0] == '\0');
    CHECK(preet_db_get_setting(db, "theme_id", NULL, 0, &out_len) ==
          PREET_DB_ERR_BUFFER_TOO_SMALL);
    CHECK(out_len == strlen("midnight-ink"));

    /* Delete & not found */
    CHECK(preet_db_delete_setting(db, "volume_pct") == PREET_DB_OK);
    CHECK(preet_db_get_setting(db, "volume_pct", buf, sizeof(buf), &out_len) ==
          PREET_DB_NOT_FOUND);
    CHECK(preet_db_delete_setting(db, "volume_pct") == PREET_DB_NOT_FOUND);

    /* Zero-secret guard on key and value */
    static const char *const secrets[] = {
        "SAPISID",
        "APISID",
        "HSID",
        "SSID",
        "LOGIN_INFO",
        "po_token",
        "cookie",
        "Cookie",
        "Authorization",
        "api_key",
    };
    for (size_t i = 0; i < sizeof(secrets) / sizeof(secrets[0]); ++i) {
        char bad_key[64];
        char bad_val[64];
        snprintf(bad_key, sizeof(bad_key), "prefix_%s_suffix", secrets[i]);
        snprintf(bad_val, sizeof(bad_val), "value=%s", secrets[i]);
        CHECK(preet_db_set_setting(db, bad_key, "safe") == PREET_DB_ERR_SECRET_REJECTED);
        CHECK(preet_db_set_setting(db, "safe_key", bad_val) == PREET_DB_ERR_SECRET_REJECTED);
    }

    /* Mixed-case secret rejection in settings */
    static const char *const mixed_case_secrets[] = {
        "sApIsId=xyz",
        "AUTHORIZATION: Bearer x",
        "Po_Token=abc",
        "CoOkIe=session=1",
        "Login_Info=secret",
        "Api_Key=12345",
    };
    for (size_t i = 0; i < sizeof(mixed_case_secrets) / sizeof(mixed_case_secrets[0]); ++i) {
        CHECK(preet_db_set_setting(db, mixed_case_secrets[i], "safe") ==
              PREET_DB_ERR_SECRET_REJECTED);
        CHECK(preet_db_set_setting(db, "safe_key", mixed_case_secrets[i]) ==
              PREET_DB_ERR_SECRET_REJECTED);
    }

    /* Theme override JSON round-trip */
    const char *json_v1 = "{\"accent\":\"#7AA2F7\",\"glass\":true}";
    const char *json_v2 = "{\"accent\":\"#BB9AF7\",\"glass\":false,\"surface\":\"#1A1B26\",\"radius\":12}";
    CHECK(preet_db_get_theme_override(db, "dark-1", buf, sizeof(buf), &out_len) ==
          PREET_DB_NOT_FOUND);
    CHECK(preet_db_set_theme_override(db, "dark-1", json_v1) == PREET_DB_OK);
    CHECK(preet_db_get_theme_override(db, "dark-1", buf, sizeof(buf), &out_len) == PREET_DB_OK);
    CHECK(out_len == strlen(json_v1));
    CHECK(strcmp(buf, json_v1) == 0);
    CHECK(preet_db_set_theme_override(db, "dark-1", json_v2) == PREET_DB_OK);
    CHECK(preet_db_get_theme_override(db, "dark-1", buf, sizeof(buf), &out_len) == PREET_DB_OK);
    CHECK(strcmp(buf, json_v2) == 0);

    /* Zero-secret guard on theme_override theme_id and json_blob */
    CHECK(preet_db_set_theme_override(db, "theme_Po_Token", json_v1) ==
          PREET_DB_ERR_SECRET_REJECTED);
    CHECK(preet_db_set_theme_override(db, "Cookie-theme", json_v1) ==
          PREET_DB_ERR_SECRET_REJECTED);
    CHECK(preet_db_set_theme_override(db, "dark-2", "{\"accent\":\"#fff\",\"api_key\":\"k\"}") ==
          PREET_DB_ERR_SECRET_REJECTED);
    CHECK(preet_db_set_theme_override(db, "dark-2", "{\"sApIsId\":\"v\"}") ==
          PREET_DB_ERR_SECRET_REJECTED);
    CHECK(preet_db_set_theme_override(db, "dark-2", "{\"header\":\"AUTHORIZATION: Bearer x\"}") ==
          PREET_DB_ERR_SECRET_REJECTED);
    CHECK(preet_db_get_theme_override(db, "dark-2", buf, sizeof(buf), &out_len) ==
          PREET_DB_NOT_FOUND);

    /* Close and reopen idempotence */
    preet_db_close(db);
    db = NULL;

    CHECK(preet_db_open(db_path, &db) == PREET_DB_OK);
    CHECK(preet_db_user_version(db, &version) == PREET_DB_OK);
    CHECK(version == 1);
    CHECK(preet_db_get_setting(db, "theme_id", buf, sizeof(buf), &out_len) == PREET_DB_OK);
    CHECK(strcmp(buf, "midnight-ink") == 0);
    CHECK(preet_db_get_theme_override(db, "dark-1", buf, sizeof(buf), &out_len) == PREET_DB_OK);
    CHECK(strcmp(buf, json_v2) == 0);

    /* WAL checkpoint TRUNCATE + online sqlite3_backup + secret-path guard */
    CHECK(preet_db_wal_checkpoint_truncate(db) == PREET_DB_OK);
    CHECK(preet_db_backup_to(db, "/tmp/bad_SAPISID_backup.db") == PREET_DB_ERR_SECRET_REJECTED);

    char backup_path[] = "/tmp/preet_sqlite_backup_XXXXXX";
    int bfd = mkstemp(backup_path);
    CHECK(bfd >= 0);
    close(bfd);
    CHECK(preet_db_backup_to(db, backup_path) == PREET_DB_OK);

    PreetDb *backup_db = NULL;
    CHECK(preet_db_open(backup_path, &backup_db) == PREET_DB_OK);
    CHECK(preet_db_get_setting(backup_db, "theme_id", buf, sizeof(buf), &out_len) == PREET_DB_OK);
    CHECK(strcmp(buf, "midnight-ink") == 0);
    CHECK(preet_db_get_theme_override(backup_db, "dark-1", buf, sizeof(buf), &out_len) == PREET_DB_OK);
    CHECK(strcmp(buf, json_v2) == 0);
    preet_db_close(backup_db);
    cleanup_db_files(backup_path);

    preet_db_close(db);
    cleanup_db_files(db_path);

    printf("sqlite_shim_test: PASS\n");
    return 0;
}
