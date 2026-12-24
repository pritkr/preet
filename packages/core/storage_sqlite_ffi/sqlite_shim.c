#include "sqlite_shim.h"

#include <limits.h>
#include <sqlite3.h>
#include <stdbool.h>
#include <stdlib.h>
#include <string.h>

struct PreetDb {
    sqlite3 *handle;
};

static const char *const kForbiddenSecretSubstrings[] = {
    "sapisid",
    "apisid",
    "hsid",
    "ssid",
    "login_info",
    "po_token",
    "cookie",
    "authorization",
    "api_key",
};

static unsigned char ascii_lower(unsigned char c) {
    return (c >= 'A' && c <= 'Z') ? (unsigned char)(c + ('a' - 'A')) : c;
}

static bool contains_ascii_case_insensitive(const char *haystack, const char *needle) {
    for (size_t i = 0; haystack[i] != '\0'; ++i) {
        size_t j = 0;
        while (needle[j] != '\0' && haystack[i + j] != '\0' &&
               ascii_lower((unsigned char)haystack[i + j]) == (unsigned char)needle[j]) {
            ++j;
        }
        if (needle[j] == '\0') {
            return true;
        }
    }
    return false;
}

static bool contains_secret_token(const char *text) {
    if (text == NULL) {
        return false;
    }
    const size_t count =
        sizeof(kForbiddenSecretSubstrings) / sizeof(kForbiddenSecretSubstrings[0]);
    for (size_t i = 0; i < count; ++i) {
        if (contains_ascii_case_insensitive(text, kForbiddenSecretSubstrings[i])) {
            return true;
        }
    }
    return false;
}

static PreetDbStatus exec_static_sql(sqlite3 *handle, const char *sql) {
    char *errmsg = NULL;
    int rc = sqlite3_exec(handle, sql, NULL, NULL, &errmsg);
    if (errmsg != NULL) {
        sqlite3_free(errmsg);
    }
    return rc == SQLITE_OK ? PREET_DB_OK : PREET_DB_ERR_SQLITE;
}

static bool equals_ascii_case_insensitive(const char *a, const char *b) {
    if (a == NULL || b == NULL) {
        return false;
    }
    size_t i = 0;
    while (a[i] != '\0' && b[i] != '\0') {
        if (ascii_lower((unsigned char)a[i]) != ascii_lower((unsigned char)b[i])) {
            return false;
        }
        ++i;
    }
    return a[i] == '\0' && b[i] == '\0';
}

static PreetDbStatus enable_wal_mode(sqlite3 *handle) {
    sqlite3_stmt *stmt = NULL;
    int rc = sqlite3_prepare_v2(handle, "PRAGMA journal_mode=WAL;", -1, &stmt, NULL);
    if (rc != SQLITE_OK) {
        return PREET_DB_ERR_SQLITE;
    }
    rc = sqlite3_step(stmt);
    bool is_wal = false;
    if (rc == SQLITE_ROW) {
        const unsigned char *mode = sqlite3_column_text(stmt, 0);
        is_wal = equals_ascii_case_insensitive((const char *)mode, "wal");
    }
    sqlite3_finalize(stmt);
    return is_wal ? PREET_DB_OK : PREET_DB_ERR_SQLITE;
}

static PreetDbStatus read_user_version(sqlite3 *handle, int *out_version) {
    sqlite3_stmt *stmt = NULL;
    int rc = sqlite3_prepare_v2(handle, "PRAGMA user_version;", -1, &stmt, NULL);
    if (rc != SQLITE_OK) {
        return PREET_DB_ERR_SQLITE;
    }
    rc = sqlite3_step(stmt);
    if (rc != SQLITE_ROW) {
        sqlite3_finalize(stmt);
        return PREET_DB_ERR_SQLITE;
    }
    *out_version = sqlite3_column_int(stmt, 0);
    sqlite3_finalize(stmt);
    return PREET_DB_OK;
}

static PreetDbStatus init_schema_v1(sqlite3 *handle) {
    int version = 0;
    PreetDbStatus st = read_user_version(handle, &version);
    if (st != PREET_DB_OK) {
        return st;
    }
    if (version >= 1) {
        return PREET_DB_OK;
    }

    st = exec_static_sql(handle, "BEGIN IMMEDIATE;");
    if (st != PREET_DB_OK) {
        return st;
    }

    static const char *const kSchemaSql =
        "CREATE TABLE IF NOT EXISTS settings ("
        "  key TEXT PRIMARY KEY,"
        "  value TEXT NOT NULL"
        ");"
        "CREATE TABLE IF NOT EXISTS theme_overrides ("
        "  theme_id TEXT PRIMARY KEY,"
        "  json_blob TEXT NOT NULL"
        ");"
        "PRAGMA user_version = 1;";

    st = exec_static_sql(handle, kSchemaSql);
    if (st != PREET_DB_OK) {
        (void)exec_static_sql(handle, "ROLLBACK;");
        return st;
    }

    st = exec_static_sql(handle, "COMMIT;");
    if (st != PREET_DB_OK) {
        (void)exec_static_sql(handle, "ROLLBACK;");
        return st;
    }

    return PREET_DB_OK;
}

static PreetDbStatus bind_cstr(sqlite3_stmt *stmt, int index, const char *str) {
    size_t len = strlen(str);
    if (len > (size_t)INT_MAX) {
        return PREET_DB_ERR_INVALID_ARG;
    }
    int rc = sqlite3_bind_text(stmt, index, str, (int)len, SQLITE_STATIC);
    return rc == SQLITE_OK ? PREET_DB_OK : PREET_DB_ERR_SQLITE;
}

static PreetDbStatus exec_kv_upsert(
    PreetDb *db,
    const char *sql,
    const char *k,
    const char *v
) {
    sqlite3_stmt *stmt = NULL;
    int rc = sqlite3_prepare_v2(db->handle, sql, -1, &stmt, NULL);
    if (rc != SQLITE_OK) {
        return PREET_DB_ERR_SQLITE;
    }

    PreetDbStatus st = bind_cstr(stmt, 1, k);
    if (st == PREET_DB_OK) {
        st = bind_cstr(stmt, 2, v);
    }
    if (st == PREET_DB_OK) {
        rc = sqlite3_step(stmt);
        st = (rc == SQLITE_DONE) ? PREET_DB_OK : PREET_DB_ERR_SQLITE;
    }

    sqlite3_finalize(stmt);
    return st;
}

static PreetDbStatus exec_kv_get(
    PreetDb *db,
    const char *sql,
    const char *k,
    char *out_buf,
    size_t out_cap,
    size_t *out_len
) {
    if (out_buf == NULL && out_cap > 0) {
        return PREET_DB_ERR_INVALID_ARG;
    }

    sqlite3_stmt *stmt = NULL;
    int rc = sqlite3_prepare_v2(db->handle, sql, -1, &stmt, NULL);
    if (rc != SQLITE_OK) {
        return PREET_DB_ERR_SQLITE;
    }

    PreetDbStatus st = bind_cstr(stmt, 1, k);
    if (st != PREET_DB_OK) {
        sqlite3_finalize(stmt);
        return st;
    }

    rc = sqlite3_step(stmt);
    if (rc == SQLITE_DONE) {
        sqlite3_finalize(stmt);
        return PREET_DB_NOT_FOUND;
    }
    if (rc != SQLITE_ROW) {
        sqlite3_finalize(stmt);
        return PREET_DB_ERR_SQLITE;
    }

    const unsigned char *text = sqlite3_column_text(stmt, 0);
    int raw_len = sqlite3_column_bytes(stmt, 0);
    if (raw_len < 0) {
        sqlite3_finalize(stmt);
        return PREET_DB_ERR_SQLITE;
    }

    size_t len = (size_t)raw_len;
    if (out_len != NULL) {
        *out_len = len;
    }

    if (out_buf == NULL || out_cap < len + 1) {
        if (out_buf != NULL && out_cap > 0) {
            out_buf[0] = '\0';
        }
        sqlite3_finalize(stmt);
        return PREET_DB_ERR_BUFFER_TOO_SMALL;
    }

    if (len > 0 && text != NULL) {
        memcpy(out_buf, text, len);
    }
    out_buf[len] = '\0';

    sqlite3_finalize(stmt);
    return PREET_DB_OK;
}

PreetDbStatus preet_db_open(const char *path, PreetDb **out) {
    if (out != NULL) {
        *out = NULL;
    }
    if (path == NULL || path[0] == '\0' || out == NULL) {
        return PREET_DB_ERR_INVALID_ARG;
    }

    sqlite3 *handle = NULL;
    int rc = sqlite3_open_v2(
        path,
        &handle,
        SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_FULLMUTEX,
        NULL
    );
    if (rc != SQLITE_OK) {
        if (handle != NULL) {
            sqlite3_close_v2(handle);
        }
        return PREET_DB_ERR_SQLITE;
    }

    PreetDbStatus st = exec_static_sql(handle, "PRAGMA busy_timeout=5000;");
    if (st == PREET_DB_OK) {
        st = enable_wal_mode(handle);
    }
    if (st == PREET_DB_OK) {
        st = exec_static_sql(handle, "PRAGMA synchronous=NORMAL;");
    }
    if (st == PREET_DB_OK) {
        st = exec_static_sql(handle, "PRAGMA foreign_keys=ON;");
    }
    if (st == PREET_DB_OK) {
        st = init_schema_v1(handle);
    }
    if (st != PREET_DB_OK) {
        sqlite3_close_v2(handle);
        return st;
    }

    PreetDb *db = (PreetDb *)malloc(sizeof(*db));
    if (db == NULL) {
        sqlite3_close_v2(handle);
        return PREET_DB_ERR_SQLITE;
    }
    db->handle = handle;
    *out = db;
    return PREET_DB_OK;
}

void preet_db_close(PreetDb *db) {
    if (db == NULL) {
        return;
    }
    if (db->handle != NULL) {
        sqlite3_close_v2(db->handle);
        db->handle = NULL;
    }
    free(db);
}

PreetDbStatus preet_db_user_version(PreetDb *db, int *out_version) {
    if (db == NULL || db->handle == NULL || out_version == NULL) {
        return PREET_DB_ERR_INVALID_ARG;
    }
    return read_user_version(db->handle, out_version);
}

PreetDbStatus preet_db_set_setting(PreetDb *db, const char *key, const char *value) {
    if (db == NULL || db->handle == NULL || key == NULL || key[0] == '\0' || value == NULL) {
        return PREET_DB_ERR_INVALID_ARG;
    }
    if (contains_secret_token(key) || contains_secret_token(value)) {
        return PREET_DB_ERR_SECRET_REJECTED;
    }

    static const char *const kSql =
        "INSERT INTO settings (key, value) VALUES (?1, ?2) "
        "ON CONFLICT(key) DO UPDATE SET value = excluded.value;";
    return exec_kv_upsert(db, kSql, key, value);
}

PreetDbStatus preet_db_get_setting(
    PreetDb *db,
    const char *key,
    char *out_buf,
    size_t out_cap,
    size_t *out_len
) {
    if (db == NULL || db->handle == NULL || key == NULL || key[0] == '\0') {
        return PREET_DB_ERR_INVALID_ARG;
    }

    static const char *const kSql =
        "SELECT value FROM settings WHERE key = ?1;";
    return exec_kv_get(db, kSql, key, out_buf, out_cap, out_len);
}

PreetDbStatus preet_db_delete_setting(PreetDb *db, const char *key) {
    if (db == NULL || db->handle == NULL || key == NULL || key[0] == '\0') {
        return PREET_DB_ERR_INVALID_ARG;
    }

    static const char *const kSql =
        "DELETE FROM settings WHERE key = ?1;";

    sqlite3_stmt *stmt = NULL;
    int rc = sqlite3_prepare_v2(db->handle, kSql, -1, &stmt, NULL);
    if (rc != SQLITE_OK) {
        return PREET_DB_ERR_SQLITE;
    }

    PreetDbStatus st = bind_cstr(stmt, 1, key);
    if (st != PREET_DB_OK) {
        sqlite3_finalize(stmt);
        return st;
    }

    rc = sqlite3_step(stmt);
    sqlite3_finalize(stmt);
    if (rc != SQLITE_DONE) {
        return PREET_DB_ERR_SQLITE;
    }

    if (sqlite3_changes(db->handle) == 0) {
        return PREET_DB_NOT_FOUND;
    }
    return PREET_DB_OK;
}

PreetDbStatus preet_db_set_theme_override(
    PreetDb *db,
    const char *theme_id,
    const char *json_blob
) {
    if (db == NULL || db->handle == NULL || theme_id == NULL || theme_id[0] == '\0' ||
        json_blob == NULL) {
        return PREET_DB_ERR_INVALID_ARG;
    }
    if (contains_secret_token(theme_id) || contains_secret_token(json_blob)) {
        return PREET_DB_ERR_SECRET_REJECTED;
    }

    static const char *const kSql =
        "INSERT INTO theme_overrides (theme_id, json_blob) VALUES (?1, ?2) "
        "ON CONFLICT(theme_id) DO UPDATE SET json_blob = excluded.json_blob;";
    return exec_kv_upsert(db, kSql, theme_id, json_blob);
}

PreetDbStatus preet_db_get_theme_override(
    PreetDb *db,
    const char *theme_id,
    char *out_buf,
    size_t out_cap,
    size_t *out_len
) {
    if (db == NULL || db->handle == NULL || theme_id == NULL || theme_id[0] == '\0') {
        return PREET_DB_ERR_INVALID_ARG;
    }

    static const char *const kSql =
        "SELECT json_blob FROM theme_overrides WHERE theme_id = ?1;";
    return exec_kv_get(db, kSql, theme_id, out_buf, out_cap, out_len);
}

PreetDbStatus preet_db_wal_checkpoint_truncate(PreetDb *db) {
    if (db == NULL || db->handle == NULL) {
        return PREET_DB_ERR_INVALID_ARG;
    }
    int log_frames = 0;
    int checkpointed = 0;
    int rc = sqlite3_wal_checkpoint_v2(
        db->handle,
        "main",
        SQLITE_CHECKPOINT_TRUNCATE,
        &log_frames,
        &checkpointed
    );
    return rc == SQLITE_OK ? PREET_DB_OK : PREET_DB_ERR_SQLITE;
}

PreetDbStatus preet_db_backup_to(PreetDb *db, const char *dest_path) {
    if (db == NULL || db->handle == NULL || dest_path == NULL || dest_path[0] == '\0') {
        return PREET_DB_ERR_INVALID_ARG;
    }
    if (contains_secret_token(dest_path)) {
        return PREET_DB_ERR_SECRET_REJECTED;
    }

    sqlite3 *dest = NULL;
    int rc = sqlite3_open_v2(
        dest_path,
        &dest,
        SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_FULLMUTEX,
        NULL
    );
    if (rc != SQLITE_OK) {
        if (dest != NULL) {
            sqlite3_close_v2(dest);
        }
        return PREET_DB_ERR_SQLITE;
    }

    sqlite3_backup *backup = sqlite3_backup_init(dest, "main", db->handle, "main");
    if (backup == NULL) {
        sqlite3_close_v2(dest);
        return PREET_DB_ERR_SQLITE;
    }

    int step_rc = sqlite3_backup_step(backup, -1);
    int finish_rc = sqlite3_backup_finish(backup);
    sqlite3_close_v2(dest);

    if (step_rc != SQLITE_DONE || finish_rc != SQLITE_OK) {
        return PREET_DB_ERR_SQLITE;
    }
    return PREET_DB_OK;
}
