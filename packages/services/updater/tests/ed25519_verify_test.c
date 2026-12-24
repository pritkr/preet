#include "../ed25519_verify.h"

#include <assert.h>
#include <stdio.h>
#include <string.h>

/*
 * Official RFC 8032 §7.1 Ed25519 Test Vectors (Vectors 1, 2, 3) + negative cases.
 * Public keys and signatures are standard public RFC test vectors (zero real secrets).
 */

static void test_sha256_vectors(void) {
    char hex[65];
    assert(preet_updater_sha256_hex((const uint8_t *)"", 0, hex, sizeof(hex)) == PREET_ED25519_OK);
    assert(strcmp(hex, "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855") == 0);

    assert(preet_updater_sha256_hex((const uint8_t *)"abc", 3, hex, sizeof(hex)) == PREET_ED25519_OK);
    assert(strcmp(hex, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad") == 0);

    assert(preet_updater_sha256_hex((const uint8_t *)"abc", 3, hex, 10) == PREET_ED25519_ERR_INVALID_ARG);
}

static void test_rfc8032_vectors_positive(void) {
    /* RFC 8032 §7.1 TEST 1: empty message */
    const char *pk1 = "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a";
    const char *sig1 =
        "e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e06522490155"
        "5fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b";
    assert(preet_updater_ed25519_verify_hex(pk1, (const uint8_t *)"", 0, sig1) == PREET_ED25519_OK);

    /* RFC 8032 §7.1 TEST 2: 1-byte message 0x72 */
    const char *pk2 = "3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c";
    const uint8_t msg2[1] = {0x72};
    const char *sig2 =
        "92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da"
        "085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00";
    assert(preet_updater_ed25519_verify_hex(pk2, msg2, sizeof(msg2), sig2) == PREET_ED25519_OK);

    /* RFC 8032 §7.1 TEST 3: 2-byte message 0xaf, 0x82 */
    const char *pk3 = "fc51cd8e6218a1a38da47ed00230f0580816ed13ba3303ac5deb911548908025";
    const uint8_t msg3[2] = {0xaf, 0x82};
    const char *sig3 =
        "6291d657deec24024827e69c3abe01a30ce548a284743a445e3680d7db5ac3ac"
        "18ff9b538d16f290ae67f760984dc6594a7c15e9716ed28dc027beceea1ec40a";
    assert(preet_updater_ed25519_verify_hex(pk3, msg3, sizeof(msg3), sig3) == PREET_ED25519_OK);
}

static void test_negative_cases(void) {
    const char *pk2 = "3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c";
    const char *pk3 = "fc51cd8e6218a1a38da47ed00230f0580816ed13ba3303ac5deb911548908025";
    const uint8_t msg2[1] = {0x72};
    const uint8_t tampered_msg[1] = {0x73};
    const char *sig2 =
        "92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da"
        "085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00";

    /* Tampered payload */
    assert(preet_updater_ed25519_verify_hex(pk2, tampered_msg, sizeof(tampered_msg), sig2) ==
           PREET_ED25519_ERR_BAD_SIG);

    /* Wrong public key */
    assert(preet_updater_ed25519_verify_hex(pk3, msg2, sizeof(msg2), sig2) ==
           PREET_ED25519_ERR_BAD_SIG);

    /* Truncated signature */
    assert(preet_updater_ed25519_verify_hex(pk2, msg2, sizeof(msg2), "92a009a9f0d4") ==
           PREET_ED25519_ERR_BAD_LEN);

    /* Bad hex character */
    const char *bad_hex_sig =
        "zzzz09a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da"
        "085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00";
    assert(preet_updater_ed25519_verify_hex(pk2, msg2, sizeof(msg2), bad_hex_sig) ==
           PREET_ED25519_ERR_BAD_HEX);

    /* Non-canonical S >= L (malleability check: S = L) */
    const char *malleable_sig =
        "92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da"
        "edd3f55c1a631258d69cf7a2def9de1400000000000000000000000000000010";
    assert(preet_updater_ed25519_verify_hex(pk2, msg2, sizeof(msg2), malleable_sig) ==
           PREET_ED25519_ERR_BAD_SIG);

    /* Non-canonical public key y >= p (y = 2^255 - 19) */
    const char *non_canon_pk =
        "edffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f";
    assert(preet_updater_ed25519_verify_hex(non_canon_pk, msg2, sizeof(msg2), sig2) ==
           PREET_ED25519_ERR_BAD_SIG);

    /* Null argument rejection */
    assert(preet_updater_ed25519_verify(NULL, msg2, 1, NULL) == PREET_ED25519_ERR_INVALID_ARG);
}

int main(void) {
    test_sha256_vectors();
    test_rfc8032_vectors_positive();
    test_negative_cases();
    puts("ed25519_verify_test: OK (RFC 8032 vectors 1-3 + SHA-256 + 7 negative checks)");
    return 0;
}
