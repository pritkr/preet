#include "vault_shim.h"

#include <stdlib.h>
#include <string.h>

#if defined(__APPLE__) && defined(PREET_VAULT_USE_KEYCHAIN)
#include <CoreFoundation/CoreFoundation.h>
#include <Security/Security.h>
#elif defined(_WIN32) && defined(PREET_VAULT_USE_WINCRED)
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <wincred.h>
#endif

static bool preet_vault_is_allowed_key_char(unsigned char c) {
    if (c >= 'A' && c <= 'Z') {
        return true;
    }
    if (c >= 'a' && c <= 'z') {
        return true;
    }
    if (c >= '0' && c <= '9') {
        return true;
    }
    switch (c) {
        case '.':
        case '_':
        case ':':
        case '/':
        case '-':
            return true;
        default:
            return false;
    }
}

void preet_vault_zeroize(void *buf, size_t len) {
    if (buf == NULL || len == 0u) {
        return;
    }
    volatile uint8_t *p = (volatile uint8_t *)buf;
    for (size_t i = 0u; i < len; ++i) {
        p[i] = 0u;
    }
}

int preet_vault_validate_key(const char *key) {
    if (key == NULL) {
        return PREET_VAULT_ERR_INVALID_ARG;
    }

    size_t len = 0u;
    while (len <= PREET_VAULT_MAX_KEY_BYTES && key[len] != '\0') {
        unsigned char c = (unsigned char)key[len];
        if (!preet_vault_is_allowed_key_char(c)) {
            return PREET_VAULT_ERR_INVALID_ARG;
        }
        if (len > 0u && key[len - 1u] == '.' && c == '.') {
            return PREET_VAULT_ERR_INVALID_ARG;
        }
        ++len;
    }

    if (len == 0u || len > PREET_VAULT_MAX_KEY_BYTES) {
        return PREET_VAULT_ERR_INVALID_ARG;
    }

    return PREET_VAULT_OK;
}

int preet_vault_format_win_target(const char *key, char *out, size_t out_cap) {
    int rc = preet_vault_validate_key(key);
    if (rc != PREET_VAULT_OK) {
        return rc;
    }
    if (out == NULL || out_cap == 0u) {
        return PREET_VAULT_ERR_INVALID_ARG;
    }
    const size_t prefix_len = strlen(PREET_VAULT_WIN_TARGET_PREFIX);
    const size_t key_len = strlen(key);
    const size_t total = prefix_len + key_len + 1u;
    if (total > out_cap) {
        return PREET_VAULT_ERR_BUFFER_TOO_SMALL;
    }
    memcpy(out, PREET_VAULT_WIN_TARGET_PREFIX, prefix_len);
    memcpy(out + prefix_len, key, key_len + 1u);
    return PREET_VAULT_OK;
}

#if defined(__APPLE__) && defined(PREET_VAULT_USE_KEYCHAIN)

static CFMutableDictionaryRef preet_vault_build_query(const char *key) {
    CFStringRef account = CFStringCreateWithCString(
        kCFAllocatorDefault,
        key,
        kCFStringEncodingUTF8
    );
    if (account == NULL) {
        return NULL;
    }

    CFMutableDictionaryRef query = CFDictionaryCreateMutable(
        kCFAllocatorDefault,
        0,
        &kCFTypeDictionaryKeyCallBacks,
        &kCFTypeDictionaryValueCallBacks
    );
    if (query == NULL) {
        CFRelease(account);
        return NULL;
    }

    CFDictionarySetValue(query, kSecClass, kSecClassGenericPassword);
    CFDictionarySetValue(query, kSecAttrService, CFSTR(PREET_VAULT_SERVICE_NAME));
    CFDictionarySetValue(query, kSecAttrAccount, account);
    CFRelease(account);
    return query;
}

bool preet_vault_backend_available(void) {
    return true;
}

int preet_vault_put(const char *key, const uint8_t *val, size_t val_len) {
    int rc = preet_vault_validate_key(key);
    if (rc != PREET_VAULT_OK) {
        return rc;
    }
    if (val_len > PREET_VAULT_MAX_VALUE_BYTES) {
        return PREET_VAULT_ERR_INVALID_ARG;
    }
    if (val == NULL && val_len > 0u) {
        return PREET_VAULT_ERR_INVALID_ARG;
    }

    uint8_t *tmp = NULL;
    uint8_t empty_byte = 0u;
    const uint8_t *data_ptr = &empty_byte;
    if (val_len > 0u) {
        tmp = (uint8_t *)malloc(val_len);
        if (tmp == NULL) {
            return PREET_VAULT_ERR_OS;
        }
        memcpy(tmp, val, val_len);
        data_ptr = tmp;
    }

    CFDataRef data = CFDataCreateWithBytesNoCopy(
        kCFAllocatorDefault,
        data_ptr,
        (CFIndex)val_len,
        kCFAllocatorNull
    );
    if (data == NULL) {
        if (tmp != NULL) {
            preet_vault_zeroize(tmp, val_len);
            free(tmp);
        }
        return PREET_VAULT_ERR_OS;
    }

    CFMutableDictionaryRef query = preet_vault_build_query(key);
    CFMutableDictionaryRef attrs = CFDictionaryCreateMutable(
        kCFAllocatorDefault,
        0,
        &kCFTypeDictionaryKeyCallBacks,
        &kCFTypeDictionaryValueCallBacks
    );
    if (query == NULL || attrs == NULL) {
        if (query != NULL) {
            CFRelease(query);
        }
        if (attrs != NULL) {
            CFRelease(attrs);
        }
        CFRelease(data);
        if (tmp != NULL) {
            preet_vault_zeroize(tmp, val_len);
            free(tmp);
        }
        return PREET_VAULT_ERR_OS;
    }

    CFDictionarySetValue(attrs, kSecValueData, data);
    CFDictionarySetValue(
        attrs,
        kSecAttrAccessible,
        kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    );

    OSStatus status = SecItemUpdate(query, attrs);
    if (status == errSecItemNotFound) {
        CFDictionarySetValue(query, kSecValueData, data);
        CFDictionarySetValue(
            query,
            kSecAttrAccessible,
            kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        );
        status = SecItemAdd(query, NULL);
    }

    CFRelease(attrs);
    CFRelease(query);
    CFRelease(data);
    if (tmp != NULL) {
        preet_vault_zeroize(tmp, val_len);
        free(tmp);
    }

    if (status != errSecSuccess) {
        return PREET_VAULT_ERR_OS;
    }
    return PREET_VAULT_OK;
}

int preet_vault_get(const char *key, uint8_t *out, size_t out_cap, size_t *out_len) {
    int rc = preet_vault_validate_key(key);
    if (rc != PREET_VAULT_OK) {
        return rc;
    }
    if (out_len == NULL) {
        return PREET_VAULT_ERR_INVALID_ARG;
    }
    if (out == NULL && out_cap > 0u) {
        return PREET_VAULT_ERR_INVALID_ARG;
    }
    *out_len = 0u;

    CFMutableDictionaryRef query = preet_vault_build_query(key);
    if (query == NULL) {
        return PREET_VAULT_ERR_OS;
    }
    CFDictionarySetValue(query, kSecReturnData, kCFBooleanTrue);
    CFDictionarySetValue(query, kSecMatchLimit, kSecMatchLimitOne);

    CFTypeRef result = NULL;
    OSStatus status = SecItemCopyMatching(query, &result);
    CFRelease(query);

    if (status == errSecItemNotFound) {
        if (result != NULL) {
            CFRelease(result);
        }
        return PREET_VAULT_ERR_NOT_FOUND;
    }
    if (status != errSecSuccess || result == NULL) {
        if (result != NULL) {
            CFRelease(result);
        }
        return PREET_VAULT_ERR_OS;
    }
    if (CFGetTypeID(result) != CFDataGetTypeID()) {
        CFRelease(result);
        return PREET_VAULT_ERR_OS;
    }

    CFDataRef data = (CFDataRef)result;
    CFIndex len = CFDataGetLength(data);
    if (len < 0 || (size_t)len > PREET_VAULT_MAX_VALUE_BYTES) {
        CFRelease(result);
        return PREET_VAULT_ERR_OS;
    }

    size_t ulen = (size_t)len;
    *out_len = ulen;
    if (ulen > out_cap) {
        CFRelease(result);
        return PREET_VAULT_ERR_BUFFER_TOO_SMALL;
    }
    if (ulen > 0u) {
        memcpy(out, CFDataGetBytePtr(data), ulen);
    }

    CFRelease(result);
    return PREET_VAULT_OK;
}

int preet_vault_delete(const char *key) {
    int rc = preet_vault_validate_key(key);
    if (rc != PREET_VAULT_OK) {
        return rc;
    }

    CFMutableDictionaryRef query = preet_vault_build_query(key);
    if (query == NULL) {
        return PREET_VAULT_ERR_OS;
    }

    OSStatus status = SecItemDelete(query);
    CFRelease(query);

    if (status == errSecSuccess) {
        return PREET_VAULT_OK;
    }
    if (status == errSecItemNotFound) {
        return PREET_VAULT_ERR_NOT_FOUND;
    }
    return PREET_VAULT_ERR_OS;
}

#elif defined(_WIN32) && defined(PREET_VAULT_USE_WINCRED)

static int preet_vault_win_target_wide(const char *key, wchar_t *out_w, size_t out_w_cap) {
    char target_utf8[sizeof(PREET_VAULT_WIN_TARGET_PREFIX) + PREET_VAULT_MAX_KEY_BYTES + 2u];
    int rc = preet_vault_format_win_target(key, target_utf8, sizeof(target_utf8));
    if (rc != PREET_VAULT_OK) {
        return rc;
    }
    int wlen = MultiByteToWideChar(CP_UTF8, 0, target_utf8, -1, out_w, (int)out_w_cap);
    if (wlen <= 0) {
        return PREET_VAULT_ERR_OS;
    }
    return PREET_VAULT_OK;
}

bool preet_vault_backend_available(void) {
    return true;
}

int preet_vault_put(const char *key, const uint8_t *val, size_t val_len) {
    int rc = preet_vault_validate_key(key);
    if (rc != PREET_VAULT_OK) {
        return rc;
    }
    if (val_len > PREET_VAULT_MAX_VALUE_BYTES) {
        return PREET_VAULT_ERR_INVALID_ARG;
    }
    if (val == NULL && val_len > 0u) {
        return PREET_VAULT_ERR_INVALID_ARG;
    }

    wchar_t target_w[256];
    rc = preet_vault_win_target_wide(key, target_w, sizeof(target_w) / sizeof(target_w[0]));
    if (rc != PREET_VAULT_OK) {
        return rc;
    }

    uint8_t *tmp = NULL;
    if (val_len > 0u) {
        tmp = (uint8_t *)malloc(val_len);
        if (tmp == NULL) {
            return PREET_VAULT_ERR_OS;
        }
        memcpy(tmp, val, val_len);
    }

    CREDENTIALW cred;
    memset(&cred, 0, sizeof(cred));
    cred.Type = CRED_TYPE_GENERIC;
    cred.TargetName = target_w;
    cred.CredentialBlobSize = (DWORD)val_len;
    cred.CredentialBlob = (LPBYTE)tmp;
    cred.Persist = CRED_PERSIST_LOCAL_MACHINE;

    BOOL ok = CredWriteW(&cred, 0u);
    if (tmp != NULL) {
        preet_vault_zeroize(tmp, val_len);
        free(tmp);
    }
    return ok ? PREET_VAULT_OK : PREET_VAULT_ERR_OS;
}

int preet_vault_get(const char *key, uint8_t *out, size_t out_cap, size_t *out_len) {
    int rc = preet_vault_validate_key(key);
    if (rc != PREET_VAULT_OK) {
        return rc;
    }
    if (out_len == NULL) {
        return PREET_VAULT_ERR_INVALID_ARG;
    }
    if (out == NULL && out_cap > 0u) {
        return PREET_VAULT_ERR_INVALID_ARG;
    }
    *out_len = 0u;

    wchar_t target_w[256];
    rc = preet_vault_win_target_wide(key, target_w, sizeof(target_w) / sizeof(target_w[0]));
    if (rc != PREET_VAULT_OK) {
        return rc;
    }

    PCREDENTIALW cred = NULL;
    if (!CredReadW(target_w, CRED_TYPE_GENERIC, 0u, &cred) || cred == NULL) {
        if (GetLastError() == ERROR_NOT_FOUND) {
            return PREET_VAULT_ERR_NOT_FOUND;
        }
        return PREET_VAULT_ERR_OS;
    }

    size_t ulen = (size_t)cred->CredentialBlobSize;
    if (ulen > PREET_VAULT_MAX_VALUE_BYTES) {
        if (cred->CredentialBlob != NULL && ulen > 0u) {
            preet_vault_zeroize(cred->CredentialBlob, ulen);
        }
        CredFree(cred);
        return PREET_VAULT_ERR_OS;
    }

    *out_len = ulen;
    if (ulen > out_cap) {
        if (cred->CredentialBlob != NULL && ulen > 0u) {
            preet_vault_zeroize(cred->CredentialBlob, ulen);
        }
        CredFree(cred);
        return PREET_VAULT_ERR_BUFFER_TOO_SMALL;
    }
    if (ulen > 0u && cred->CredentialBlob != NULL) {
        memcpy(out, cred->CredentialBlob, ulen);
        preet_vault_zeroize(cred->CredentialBlob, ulen);
    }
    CredFree(cred);
    return PREET_VAULT_OK;
}

int preet_vault_delete(const char *key) {
    int rc = preet_vault_validate_key(key);
    if (rc != PREET_VAULT_OK) {
        return rc;
    }

    wchar_t target_w[256];
    rc = preet_vault_win_target_wide(key, target_w, sizeof(target_w) / sizeof(target_w[0]));
    if (rc != PREET_VAULT_OK) {
        return rc;
    }

    if (!CredDeleteW(target_w, CRED_TYPE_GENERIC, 0u)) {
        if (GetLastError() == ERROR_NOT_FOUND) {
            return PREET_VAULT_ERR_NOT_FOUND;
        }
        return PREET_VAULT_ERR_OS;
    }
    return PREET_VAULT_OK;
}

#else /* Strict fail-closed default: zero plaintext fallback */

bool preet_vault_backend_available(void) {
    return false;
}

int preet_vault_put(const char *key, const uint8_t *val, size_t val_len) {
    int rc = preet_vault_validate_key(key);
    if (rc != PREET_VAULT_OK) {
        return rc;
    }
    if (val_len > PREET_VAULT_MAX_VALUE_BYTES) {
        return PREET_VAULT_ERR_INVALID_ARG;
    }
    if (val == NULL && val_len > 0u) {
        return PREET_VAULT_ERR_INVALID_ARG;
    }
    return PREET_VAULT_ERR_UNAVAILABLE;
}

int preet_vault_get(const char *key, uint8_t *out, size_t out_cap, size_t *out_len) {
    int rc = preet_vault_validate_key(key);
    if (rc != PREET_VAULT_OK) {
        return rc;
    }
    if (out_len == NULL) {
        return PREET_VAULT_ERR_INVALID_ARG;
    }
    if (out == NULL && out_cap > 0u) {
        return PREET_VAULT_ERR_INVALID_ARG;
    }
    *out_len = 0u;
    return PREET_VAULT_ERR_UNAVAILABLE;
}

int preet_vault_delete(const char *key) {
    int rc = preet_vault_validate_key(key);
    if (rc != PREET_VAULT_OK) {
        return rc;
    }
    return PREET_VAULT_ERR_UNAVAILABLE;
}

#endif
