#define _POSIX_C_SOURCE 200809L

#include "../sqlite_shim.h"

#include <sqlite3.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

typedef struct Snapshot {
    char track_id[64];
    long long position_ms;
    long long queue_rev;
    int was_playing;
    int volume_pct;
} Snapshot;

static void cleanup_file_and_sidecars(const char *path) {
    if (path == NULL || path[0] == '\0') {
        return;
    }
    char buf[512];
    (void)remove(path);
    snprintf(buf, sizeof(buf), "%s-wal", path);
    (void)remove(buf);
    snprintf(buf, sizeof(buf), "%s-shm", path);
    (void)remove(buf);
    snprintf(buf, sizeof(buf), "%s-journal", path);
    (void)remove(buf);
}

static void cleanup_paths(const char *db_path, const char *bak_path) {
    cleanup_file_and_sidecars(db_path);
    cleanup_file_and_sidecars(bak_path);
}

static bool exec_sql(sqlite3 *handle, const char *sql) {
    char *errmsg = NULL;
    int rc = sqlite3_exec(handle, sql, NULL, NULL, &errmsg);
    if (errmsg != NULL) {
        sqlite3_free(errmsg);
    }
    return rc == SQLITE_OK;
}

static bool pragma_text_equals(sqlite3 *handle, const char *sql, const char *expected) {
    sqlite3_stmt *stmt = NULL;
    if (sqlite3_prepare_v2(handle, sql, -1, &stmt, NULL) != SQLITE_OK) {
        return false;
    }
    bool ok = false;
    if (sqlite3_step(stmt) == SQLITE_ROW) {
        const unsigned char *text = sqlite3_column_text(stmt, 0);
        ok = text != NULL && strcmp((const char *)text, expected) == 0;
    }
    sqlite3_finalize(stmt);
    return ok;
}

static bool pragma_int_equals(sqlite3 *handle, const char *sql, int expected) {
    sqlite3_stmt *stmt = NULL;
    if (sqlite3_prepare_v2(handle, sql, -1, &stmt, NULL) != SQLITE_OK) {
        return false;
    }
    bool ok = false;
    if (sqlite3_step(stmt) == SQLITE_ROW) {
        ok = sqlite3_column_int(stmt, 0) == expected;
    }
    sqlite3_finalize(stmt);
    return ok;
}

static unsigned char ascii_lower(unsigned char c) {
    return (c >= 'A' && c <= 'Z') ? (unsigned char)(c + ('a' - 'A')) : c;
}

static bool contains_ci(const char *haystack, const char *needle) {
    for (size_t i = 0; haystack[i] != '\0'; ++i) {
        size_t j = 0;
        while (needle[j] != '\0' && haystack[i + j] != '\0' &&
               ascii_lower((unsigned char)haystack[i + j]) ==
                   ascii_lower((unsigned char)needle[j])) {
            ++j;
        }
        if (needle[j] == '\0') {
            return true;
        }
    }
    return false;
}

static bool playback_snapshot_has_zero_secret_columns(sqlite3 *handle, int *out_columns) {
    static const char *const kForbiddenFragments[] = {
        "cookie", "token", "sapisid", "apisid", "hsid", "ssid",
        "login",  "auth",  "secret",  "password", "credential",
    };
    sqlite3_stmt *stmt = NULL;
    if (sqlite3_prepare_v2(handle, "PRAGMA table_info(playback_snapshot);", -1, &stmt, NULL) !=
        SQLITE_OK) {
        return false;
    }
    int columns = 0;
    bool ok = true;
    while (sqlite3_step(stmt) == SQLITE_ROW) {
        ++columns;
        const unsigned char *name = sqlite3_column_text(stmt, 1);
        if (name == NULL) {
            ok = false;
            break;
        }
        for (size_t i = 0;
             i < sizeof(kForbiddenFragments) / sizeof(kForbiddenFragments[0]);
             ++i) {
            if (contains_ci((const char *)name, kForbiddenFragments[i])) {
                ok = false;
                break;
            }
        }
        if (!ok) {
            break;
        }
    }
    sqlite3_finalize(stmt);
    if (out_columns != NULL) {
        *out_columns = columns;
    }
    return ok;
}

static bool read_snapshot(sqlite3 *handle, Snapshot *out) {
    memset(out, 0, sizeof(*out));
    sqlite3_stmt *stmt = NULL;
    static const char *const kSql =
        "SELECT track_id, position_ms, queue_rev, was_playing, volume_pct "
        "FROM playback_snapshot LIMIT 1;";
    if (sqlite3_prepare_v2(handle, kSql, -1, &stmt, NULL) != SQLITE_OK) {
        return false;
    }
    bool ok = false;
    if (sqlite3_step(stmt) == SQLITE_ROW) {
        const unsigned char *track = sqlite3_column_text(stmt, 0);
        if (track != NULL) {
            int len = sqlite3_column_bytes(stmt, 0);
            if (len > 0 && (size_t)len < sizeof(out->track_id)) {
                memcpy(out->track_id, track, (size_t)len);
                out->track_id[len] = '\0';
                out->position_ms = sqlite3_column_int64(stmt, 1);
                out->queue_rev = sqlite3_column_int64(stmt, 2);
                out->was_playing = sqlite3_column_int(stmt, 3);
                out->volume_pct = sqlite3_column_int(stmt, 4);
                ok = true;
            }
        }
    }
    sqlite3_finalize(stmt);
    return ok;
}

static bool snapshot_equal(const Snapshot *a, const Snapshot *b) {
    return strcmp(a->track_id, b->track_id) == 0 &&
           a->position_ms == b->position_ms &&
           a->queue_rev == b->queue_rev &&
           a->was_playing == b->was_playing &&
           a->volume_pct == b->volume_pct;
}

static bool setting_equals(sqlite3 *handle, const char *key, const char *expected) {
    sqlite3_stmt *stmt = NULL;
    if (sqlite3_prepare_v2(handle, "SELECT value FROM settings WHERE key = ?1;", -1, &stmt,
                           NULL) != SQLITE_OK) {
        return false;
    }
    bool ok = false;
    if (sqlite3_bind_text(stmt, 1, key, -1, SQLITE_STATIC) == SQLITE_OK &&
        sqlite3_step(stmt) == SQLITE_ROW) {
        const unsigned char *value = sqlite3_column_text(stmt, 0);
        ok = value != NULL && strcmp((const char *)value, expected) == 0;
    }
    sqlite3_finalize(stmt);
    return ok;
}

int main(void) {
    char db_path[] = "/tmp/preet_backup_mig_XXXXXX";
    char bak_path[] = "/tmp/preet_backup_mig_bak_XXXXXX";
    int fd = mkstemp(db_path);
    if (fd < 0) {
        fprintf(stderr, "FAIL: mkstemp(db_path) failed\n");
        return 1;
    }
    close(fd);
    fd = mkstemp(bak_path);
    if (fd < 0) {
        fprintf(stderr, "FAIL: mkstemp(bak_path) failed\n");
        cleanup_paths(db_path, bak_path);
        return 1;
    }
    close(fd);

#define CHECK(expr)                                                                 \
    do {                                                                            \
        if (!(expr)) {                                                              \
            fprintf(stderr, "FAIL %s:%d: %s\n", __FILE__, __LINE__, #expr);        \
            cleanup_paths(db_path, bak_path);                                       \
            return 1;                                                               \
        }                                                                            \
    } while (0)

    /* 1. Open the temp WAL database through the shim. */
    PreetDb *db = NULL;
    int version = 0;
    CHECK(preet_db_open(db_path, &db) == PREET_DB_OK);
    CHECK(db != NULL);
    CHECK(preet_db_user_version(db, &version) == PREET_DB_OK);
    CHECK(version == 1);
    CHECK(preet_db_set_setting(db, "theme_id", "midnight-ink") == PREET_DB_OK);
    preet_db_close(db);
    db = NULL;

    /* 2. Open a direct SQLite handle for the updater-side operations. */
    sqlite3 *src = NULL;
    CHECK(sqlite3_open_v2(db_path, &src,
                          SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_FULLMUTEX,
                          NULL) == SQLITE_OK);
    CHECK(pragma_text_equals(src, "PRAGMA journal_mode;", "wal"));

    /* 3. Create playback_snapshot with zero secret columns and insert a row. */
    static const char *const kCreateSnapshotSql =
        "CREATE TABLE IF NOT EXISTS playback_snapshot ("
        "  track_id TEXT PRIMARY KEY,"
        "  position_ms INTEGER NOT NULL,"
        "  queue_rev INTEGER NOT NULL,"
        "  was_playing INTEGER NOT NULL CHECK (was_playing IN (0, 1)),"
        "  volume_pct INTEGER NOT NULL CHECK (volume_pct BETWEEN 0 AND 100)"
        ");";
    CHECK(exec_sql(src, kCreateSnapshotSql));
    int column_count = 0;
    CHECK(playback_snapshot_has_zero_secret_columns(src, &column_count));
    CHECK(column_count == 5);

    static const char *const kInsertSnapshotSql =
        "INSERT INTO playback_snapshot "
        "(track_id, position_ms, queue_rev, was_playing, volume_pct) "
        "VALUES ('yt:dQw4w9WgXcQ', 61234, 7, 1, 85);";
    CHECK(exec_sql(src, kInsertSnapshotSql));

    Snapshot expected;
    memset(&expected, 0, sizeof(expected));
    snprintf(expected.track_id, sizeof(expected.track_id), "%s", "yt:dQw4w9WgXcQ");
    expected.position_ms = 61234;
    expected.queue_rev = 7;
    expected.was_playing = 1;
    expected.volume_pct = 85;

    Snapshot primary;
    CHECK(read_snapshot(src, &primary));
    CHECK(snapshot_equal(&primary, &expected));

    /* 4. Checkpoint the WAL cleanly before copying. */
    sqlite3_stmt *ckpt = NULL;
    CHECK(sqlite3_prepare_v2(src, "PRAGMA wal_checkpoint(TRUNCATE);", -1, &ckpt, NULL) ==
          SQLITE_OK);
    CHECK(sqlite3_step(ckpt) == SQLITE_ROW);
    CHECK(sqlite3_column_int(ckpt, 0) == 0); /* busy = 0 */
    CHECK(sqlite3_finalize(ckpt) == SQLITE_OK);

    char wal_path[512];
    snprintf(wal_path, sizeof(wal_path), "%s-wal", db_path);
    struct stat wal_stat;
    if (stat(wal_path, &wal_stat) == 0) {
        CHECK(wal_stat.st_size == 0);
    }

    /* 5. Take a full .pre-update.bak copy via the online backup API. */
    sqlite3 *dst = NULL;
    CHECK(sqlite3_open_v2(bak_path, &dst,
                          SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_FULLMUTEX,
                          NULL) == SQLITE_OK);
    sqlite3_backup *backup = sqlite3_backup_init(dst, "main", src, "main");
    CHECK(backup != NULL);
    CHECK(sqlite3_backup_step(backup, -1) == SQLITE_DONE);
    CHECK(sqlite3_backup_finish(backup) == SQLITE_OK);
    CHECK(sqlite3_close_v2(dst) == SQLITE_OK);
    dst = NULL;

    /* 6. Verify the backup copy is coherent and carries the same snapshot. */
    sqlite3 *bak = NULL;
    CHECK(sqlite3_open_v2(bak_path, &bak,
                          SQLITE_OPEN_READWRITE | SQLITE_OPEN_FULLMUTEX,
                          NULL) == SQLITE_OK);
    CHECK(pragma_text_equals(bak, "PRAGMA quick_check;", "ok"));
    CHECK(pragma_int_equals(bak, "PRAGMA user_version;", 1));
    CHECK(playback_snapshot_has_zero_secret_columns(bak, NULL));
    Snapshot backed_up;
    CHECK(read_snapshot(bak, &backed_up));
    CHECK(snapshot_equal(&backed_up, &expected));
    CHECK(setting_equals(bak, "theme_id", "midnight-ink"));
    CHECK(sqlite3_close_v2(bak) == SQLITE_OK);
    bak = NULL;

    /* 7. Close the primary DB, reopen through the shim, verify snapshot survives. */
    CHECK(sqlite3_close_v2(src) == SQLITE_OK);
    src = NULL;

    CHECK(preet_db_open(db_path, &db) == PREET_DB_OK);
    CHECK(db != NULL);
    CHECK(preet_db_user_version(db, &version) == PREET_DB_OK);
    CHECK(version == 1);
    char value_buf[64];
    size_t value_len = 0;
    CHECK(preet_db_get_setting(db, "theme_id", value_buf, sizeof(value_buf), &value_len) ==
          PREET_DB_OK);
    CHECK(strcmp(value_buf, "midnight-ink") == 0);

    sqlite3 *reopened = NULL;
    CHECK(sqlite3_open_v2(db_path, &reopened,
                          SQLITE_OPEN_READWRITE | SQLITE_OPEN_FULLMUTEX,
                          NULL) == SQLITE_OK);
    CHECK(pragma_text_equals(reopened, "PRAGMA quick_check;", "ok"));
    Snapshot survived;
    CHECK(read_snapshot(reopened, &survived));
    CHECK(snapshot_equal(&survived, &expected));
    CHECK(sqlite3_close_v2(reopened) == SQLITE_OK);
    reopened = NULL;

    preet_db_close(db);
    db = NULL;

    cleanup_paths(db_path, bak_path);
#undef CHECK

    printf("backup_migration_test: PASS\n");
    return 0;
}
