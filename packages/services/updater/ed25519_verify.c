#include "ed25519_verify.h"

#include <string.h>

/* =========================================================================
 * 1. FIPS 180-4 SHA-256
 * ========================================================================= */

static uint32_t rotr32(uint32_t x, unsigned n) {
    return (x >> n) | (x << (32U - n));
}

static uint32_t load_be32(const uint8_t *p) {
    return ((uint32_t)p[0] << 24) | ((uint32_t)p[1] << 16) |
           ((uint32_t)p[2] << 8) | (uint32_t)p[3];
}

static void store_be32(uint8_t *p, uint32_t v) {
    p[0] = (uint8_t)(v >> 24);
    p[1] = (uint8_t)(v >> 16);
    p[2] = (uint8_t)(v >> 8);
    p[3] = (uint8_t)(v & 0xffU);
}

static const uint32_t SHA256_K[64] = {
    0x428a2f98U, 0x71374491U, 0xb5c0fbcfU, 0xe9b5dba5U,
    0x3956c25bU, 0x59f111f1U, 0x923f82a4U, 0xab1c5ed5U,
    0xd807aa98U, 0x12835b01U, 0x243185beU, 0x550c7dc3U,
    0x72be5d74U, 0x80deb1feU, 0x9bdc06a7U, 0xc19bf174U,
    0xe49b69c1U, 0xefbe4786U, 0x0fc19dc6U, 0x240ca1ccU,
    0x2de92c6fU, 0x4a7484aaU, 0x5cb0a9dcU, 0x76f988daU,
    0x983e5152U, 0xa831c66dU, 0xb00327c8U, 0xbf597fc7U,
    0xc6e00bf3U, 0xd5a79147U, 0x06ca6351U, 0x14292967U,
    0x27b70a85U, 0x2e1b2138U, 0x4d2c6dfcU, 0x53380d13U,
    0x650a7354U, 0x766a0abbU, 0x81c2c92eU, 0x92722c85U,
    0xa2bfe8a1U, 0xa81a664bU, 0xc24b8b70U, 0xc76c51a3U,
    0xd192e819U, 0xd6990624U, 0xf40e3585U, 0x106aa070U,
    0x19a4c116U, 0x1e376c08U, 0x2748774cU, 0x34b0bcb5U,
    0x391c0cb3U, 0x4ed8aa4aU, 0x5b9cca4fU, 0x682e6ff3U,
    0x748f82eeU, 0x78a5636fU, 0x84c87814U, 0x8cc70208U,
    0x90befffaU, 0xa4506cebU, 0xbef9a3f7U, 0xc67178f2U
};

static void sha256_compress(uint32_t state[8], const uint8_t block[64]) {
    uint32_t w[64];
    for (int i = 0; i < 16; i++) {
        w[i] = load_be32(block + (size_t)i * 4U);
    }
    for (int i = 16; i < 64; i++) {
        uint32_t s0 = rotr32(w[i - 15], 7) ^ rotr32(w[i - 15], 18) ^ (w[i - 15] >> 3);
        uint32_t s1 = rotr32(w[i - 2], 17) ^ rotr32(w[i - 2], 19) ^ (w[i - 2] >> 10);
        w[i] = w[i - 16] + s0 + w[i - 7] + s1;
    }

    uint32_t a = state[0], b = state[1], c = state[2], d = state[3];
    uint32_t e = state[4], f = state[5], g = state[6], h = state[7];

    for (int i = 0; i < 64; i++) {
        uint32_t S1 = rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25);
        uint32_t ch = (e & f) ^ ((~e) & g);
        uint32_t t1 = h + S1 + ch + SHA256_K[i] + w[i];
        uint32_t S0 = rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22);
        uint32_t maj = (a & b) ^ (a & c) ^ (b & c);
        uint32_t t2 = S0 + maj;

        h = g;
        g = f;
        f = e;
        e = d + t1;
        d = c;
        c = b;
        b = a;
        a = t1 + t2;
    }

    state[0] += a;
    state[1] += b;
    state[2] += c;
    state[3] += d;
    state[4] += e;
    state[5] += f;
    state[6] += g;
    state[7] += h;
}

int preet_updater_sha256(
    const uint8_t *msg,
    size_t msg_len,
    uint8_t out_digest[32]) {
    if (!out_digest || (!msg && msg_len > 0)) {
        return PREET_ED25519_ERR_INVALID_ARG;
    }

    uint32_t state[8] = {
        0x6a09e667U, 0xbb67ae85U, 0x3c6ef372U, 0xa54ff53aU,
        0x510e527fU, 0x9b05688cU, 0x1f83d9abU, 0x5be0cd19U
    };

    size_t off = 0;
    while (msg_len - off >= 64U) {
        sha256_compress(state, msg + off);
        off += 64U;
    }

    uint8_t tail[128];
    memset(tail, 0, sizeof(tail));
    size_t rem = msg_len - off;
    if (rem > 0) {
        memcpy(tail, msg + off, rem);
    }
    tail[rem] = 0x80U;
    size_t pad_blocks = (rem < 56U) ? 1U : 2U;
    uint64_t bit_len = (uint64_t)msg_len * 8ULL;
    size_t len_pos = pad_blocks * 64U - 8U;
    store_be32(tail + len_pos, (uint32_t)(bit_len >> 32));
    store_be32(tail + len_pos + 4U, (uint32_t)(bit_len & 0xffffffffULL));

    sha256_compress(state, tail);
    if (pad_blocks == 2U) {
        sha256_compress(state, tail + 64U);
    }

    for (int i = 0; i < 8; i++) {
        store_be32(out_digest + (size_t)i * 4U, state[i]);
    }
    return PREET_ED25519_OK;
}

int preet_updater_sha256_hex(
    const uint8_t *msg,
    size_t msg_len,
    char *out_hex,
    size_t out_hex_cap) {
    if (!out_hex || out_hex_cap < 65U) {
        return PREET_ED25519_ERR_INVALID_ARG;
    }
    uint8_t digest[32];
    int rc = preet_updater_sha256(msg, msg_len, digest);
    if (rc != PREET_ED25519_OK) {
        return rc;
    }
    static const char HEX[] = "0123456789abcdef";
    for (int i = 0; i < 32; i++) {
        out_hex[i * 2] = HEX[(digest[i] >> 4) & 0x0fU];
        out_hex[i * 2 + 1] = HEX[digest[i] & 0x0fU];
    }
    out_hex[64] = '\0';
    return PREET_ED25519_OK;
}

/* =========================================================================
 * 2. FIPS 180-4 SHA-512 (for RFC 8032 Ed25519)
 * ========================================================================= */

typedef struct {
    uint64_t h[8];
    uint8_t buf[128];
    size_t buf_len;
    uint64_t total_lo;
    uint64_t total_hi;
} sha512_ctx;

static uint64_t rotr64(uint64_t x, unsigned n) {
    return (x >> n) | (x << (64U - n));
}

static uint64_t load_be64(const uint8_t *p) {
    return ((uint64_t)p[0] << 56) | ((uint64_t)p[1] << 48) |
           ((uint64_t)p[2] << 40) | ((uint64_t)p[3] << 32) |
           ((uint64_t)p[4] << 24) | ((uint64_t)p[5] << 16) |
           ((uint64_t)p[6] << 8)  | (uint64_t)p[7];
}

static void store_be64(uint8_t *p, uint64_t v) {
    p[0] = (uint8_t)(v >> 56);
    p[1] = (uint8_t)(v >> 48);
    p[2] = (uint8_t)(v >> 40);
    p[3] = (uint8_t)(v >> 32);
    p[4] = (uint8_t)(v >> 24);
    p[5] = (uint8_t)(v >> 16);
    p[6] = (uint8_t)(v >> 8);
    p[7] = (uint8_t)(v & 0xffULL);
}

static const uint64_t SHA512_K[80] = {
    0x428a2f98d728ae22ULL, 0x7137449123ef65cdULL, 0xb5c0fbcfec4d3b2fULL, 0xe9b5dba58189dbbcULL,
    0x3956c25bf348b538ULL, 0x59f111f1b605d019ULL, 0x923f82a4af194f9bULL, 0xab1c5ed5da6d8118ULL,
    0xd807aa98a3030242ULL, 0x12835b0145706fbeULL, 0x243185be4ee4b28cULL, 0x550c7dc3d5ffb4e2ULL,
    0x72be5d74f27b896fULL, 0x80deb1fe3b1696b1ULL, 0x9bdc06a725c71235ULL, 0xc19bf174cf692694ULL,
    0xe49b69c19ef14ad2ULL, 0xefbe4786384f25e3ULL, 0x0fc19dc68b8cd5b5ULL, 0x240ca1cc77ac9c65ULL,
    0x2de92c6f592b0275ULL, 0x4a7484aa6ea6e483ULL, 0x5cb0a9dcbd41fbd4ULL, 0x76f988da831153b5ULL,
    0x983e5152ee66dfabULL, 0xa831c66d2db43210ULL, 0xb00327c898fb213fULL, 0xbf597fc7beef0ee4ULL,
    0xc6e00bf33da88fc2ULL, 0xd5a79147930aa725ULL, 0x06ca6351e003826fULL, 0x142929670a0e6e70ULL,
    0x27b70a8546d22ffcULL, 0x2e1b21385c26c926ULL, 0x4d2c6dfc5ac42aedULL, 0x53380d139d95b3dfULL,
    0x650a73548baf63deULL, 0x766a0abb3c77b2a8ULL, 0x81c2c92e47edaee6ULL, 0x92722c851482353bULL,
    0xa2bfe8a14cf10364ULL, 0xa81a664bbc423001ULL, 0xc24b8b70d0f89791ULL, 0xc76c51a30654be30ULL,
    0xd192e819d6ef5218ULL, 0xd69906245565a910ULL, 0xf40e35855771202aULL, 0x106aa07032bbd1b8ULL,
    0x19a4c116b8d2d0c8ULL, 0x1e376c085141ab53ULL, 0x2748774cdf8eeb99ULL, 0x34b0bcb5e19b48a8ULL,
    0x391c0cb3c5c95a63ULL, 0x4ed8aa4ae3418acbULL, 0x5b9cca4f7763e373ULL, 0x682e6ff3d6b2b8a3ULL,
    0x748f82ee5defb2fcULL, 0x78a5636f43172f60ULL, 0x84c87814a1f0ab72ULL, 0x8cc702081a6439ecULL,
    0x90befffa23631e28ULL, 0xa4506cebde82bde9ULL, 0xbef9a3f7b2c67915ULL, 0xc67178f2e372532bULL,
    0xca273eceea26619cULL, 0xd186b8c721c0c207ULL, 0xeada7dd6cde0eb1eULL, 0xf57d4f7fee6ed178ULL,
    0x06f067aa72176fbaULL, 0x0a637dc5a2c898a6ULL, 0x113f9804bef90daeULL, 0x1b710b35131c471bULL,
    0x28db77f523047d84ULL, 0x32caab7b40c72493ULL, 0x3c9ebe0a15c9bebcULL, 0x431d67c49c100d4cULL,
    0x4cc5d4becb3e42b6ULL, 0x597f299cfc657e2aULL, 0x5fcb6fab3ad6faecULL, 0x6c44198c4a475817ULL
};

static void sha512_compress(uint64_t state[8], const uint8_t block[128]) {
    uint64_t w[80];
    for (int i = 0; i < 16; i++) {
        w[i] = load_be64(block + (size_t)i * 8U);
    }
    for (int i = 16; i < 80; i++) {
        uint64_t s0 = rotr64(w[i - 15], 1) ^ rotr64(w[i - 15], 8) ^ (w[i - 15] >> 7);
        uint64_t s1 = rotr64(w[i - 2], 19) ^ rotr64(w[i - 2], 61) ^ (w[i - 2] >> 6);
        w[i] = w[i - 16] + s0 + w[i - 7] + s1;
    }

    uint64_t a = state[0], b = state[1], c = state[2], d = state[3];
    uint64_t e = state[4], f = state[5], g = state[6], h = state[7];

    for (int i = 0; i < 80; i++) {
        uint64_t S1 = rotr64(e, 14) ^ rotr64(e, 18) ^ rotr64(e, 41);
        uint64_t ch = (e & f) ^ ((~e) & g);
        uint64_t t1 = h + S1 + ch + SHA512_K[i] + w[i];
        uint64_t S0 = rotr64(a, 28) ^ rotr64(a, 34) ^ rotr64(a, 39);
        uint64_t maj = (a & b) ^ (a & c) ^ (b & c);
        uint64_t t2 = S0 + maj;

        h = g;
        g = f;
        f = e;
        e = d + t1;
        d = c;
        c = b;
        b = a;
        a = t1 + t2;
    }

    state[0] += a;
    state[1] += b;
    state[2] += c;
    state[3] += d;
    state[4] += e;
    state[5] += f;
    state[6] += g;
    state[7] += h;
}

static void sha512_init(sha512_ctx *ctx) {
    ctx->h[0] = 0x6a09e667f3bcc908ULL;
    ctx->h[1] = 0xbb67ae8584caa73bULL;
    ctx->h[2] = 0x3c6ef372fe94f82bULL;
    ctx->h[3] = 0xa54ff53a5f1d36f1ULL;
    ctx->h[4] = 0x510e527fade682d1ULL;
    ctx->h[5] = 0x9b05688c2b3e6c1fULL;
    ctx->h[6] = 0x1f83d9abfb41bd6bULL;
    ctx->h[7] = 0x5be0cd19137e2179ULL;
    ctx->buf_len = 0;
    ctx->total_lo = 0;
    ctx->total_hi = 0;
}

static void sha512_update(sha512_ctx *ctx, const uint8_t *data, size_t len) {
    if (!data || len == 0) {
        return;
    }
    uint64_t bits_lo = (uint64_t)len << 3;
    uint64_t bits_hi = (uint64_t)len >> 61;
    ctx->total_lo += bits_lo;
    if (ctx->total_lo < bits_lo) {
        ctx->total_hi += 1ULL;
    }
    ctx->total_hi += bits_hi;

    size_t off = 0;
    if (ctx->buf_len > 0) {
        size_t need = 128U - ctx->buf_len;
        size_t take = (len < need) ? len : need;
        memcpy(ctx->buf + ctx->buf_len, data, take);
        ctx->buf_len += take;
        off += take;
        if (ctx->buf_len == 128U) {
            sha512_compress(ctx->h, ctx->buf);
            ctx->buf_len = 0;
        }
    }
    while (len - off >= 128U) {
        sha512_compress(ctx->h, data + off);
        off += 128U;
    }
    if (off < len) {
        size_t rem = len - off;
        memcpy(ctx->buf, data + off, rem);
        ctx->buf_len = rem;
    }
}

static void sha512_final(sha512_ctx *ctx, uint8_t out[64]) {
    ctx->buf[ctx->buf_len++] = 0x80U;
    if (ctx->buf_len > 112U) {
        memset(ctx->buf + ctx->buf_len, 0, 128U - ctx->buf_len);
        sha512_compress(ctx->h, ctx->buf);
        ctx->buf_len = 0;
    }
    memset(ctx->buf + ctx->buf_len, 0, 112U - ctx->buf_len);
    store_be64(ctx->buf + 112U, ctx->total_hi);
    store_be64(ctx->buf + 120U, ctx->total_lo);
    sha512_compress(ctx->h, ctx->buf);
    for (int i = 0; i < 8; i++) {
        store_be64(out + (size_t)i * 8U, ctx->h[i]);
    }
}

/* =========================================================================
 * 3. GF(2^255 - 19) Field Arithmetic & Extended Twisted Edwards Curve
 * ========================================================================= */

typedef int64_t fe[16];

static const fe GF0 = {0};
static const fe GF1 = {1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0};

/* d = -121665 / 121666 mod p */
static const fe ED_D = {
    0x78a3, 0x1359, 0x4dca, 0x75eb, 0xd8ab, 0x4141, 0x0a4d, 0x0070,
    0xe898, 0x7779, 0x4079, 0x8cc7, 0xfe73, 0x2b6f, 0x6cee, 0x5203
};

/* 2 * d mod p */
static const fe ED_D2 = {
    0xf159, 0x26b2, 0x9b94, 0xebd6, 0xb156, 0x8283, 0x149a, 0x00e0,
    0xd130, 0xeef3, 0x80f2, 0x198e, 0xfce7, 0x56df, 0xd9dc, 0x2406
};

/* Basepoint B = (X, Y) */
static const fe ED_BX = {
    0xd51a, 0x8f25, 0x2d60, 0xc956, 0xa7b2, 0x9525, 0xc760, 0x692c,
    0xdc5c, 0xfdd6, 0xe231, 0xc0a4, 0x53fe, 0xcd6e, 0x36d3, 0x2169
};
static const fe ED_BY = {
    0x6658, 0x6666, 0x6666, 0x6666, 0x6666, 0x6666, 0x6666, 0x6666,
    0x6666, 0x6666, 0x6666, 0x6666, 0x6666, 0x6666, 0x6666, 0x6666
};

/* sqrt(-1) mod p */
static const fe ED_I = {
    0xa0b0, 0x4a0e, 0x1b27, 0xc4ee, 0xe478, 0xad2f, 0x1806, 0x2f43,
    0xd7a7, 0x3dfb, 0x0099, 0x2b4d, 0xdf0b, 0x4fc1, 0x2480, 0x2b83
};

/* Group order L = 2^252 + 27742317777372353535851937790883648493 (LE) */
static const uint8_t ED_L[32] = {
    0xed, 0xd3, 0xf5, 0x5c, 0x1a, 0x63, 0x12, 0x58,
    0xd6, 0x9c, 0xf7, 0xa2, 0xde, 0xf9, 0xde, 0x14,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x10
};

/* Field prime p = 2^255 - 19 (LE) */
static const uint8_t ED_P[32] = {
    0xed, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
    0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
    0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
    0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x7f
};

static void fe_copy(fe o, const fe a) {
    for (int i = 0; i < 16; i++) {
        o[i] = a[i];
    }
}

static void fe_add(fe o, const fe a, const fe b) {
    for (int i = 0; i < 16; i++) {
        o[i] = a[i] + b[i];
    }
}

static void fe_sub(fe o, const fe a, const fe b) {
    for (int i = 0; i < 16; i++) {
        o[i] = a[i] - b[i];
    }
}

/* UB-free floor-carry reduction mod (2^256 - 38). */
static void fe_carry(fe o) {
    for (int i = 0; i < 16; i++) {
        int64_t v = o[i];
        int64_t c;
        if (v >= 0) {
            c = (int64_t)((uint64_t)v >> 16);
        } else {
            uint64_t mag = (uint64_t)(-v);
            c = -(int64_t)((mag + 65535ULL) >> 16);
        }
        o[i] = v - c * 65536LL;
        if (i < 15) {
            o[i + 1] += c;
        } else {
            o[0] += 38LL * c;
        }
    }
}

static void fe_mul(fe o, const fe a, const fe b) {
    int64_t t[31];
    for (int i = 0; i < 31; i++) {
        t[i] = 0;
    }
    for (int i = 0; i < 16; i++) {
        for (int j = 0; j < 16; j++) {
            t[i + j] += a[i] * b[j];
        }
    }
    for (int i = 0; i < 15; i++) {
        t[i] += 38LL * t[i + 16];
    }
    for (int i = 0; i < 16; i++) {
        o[i] = t[i];
    }
    fe_carry(o);
    fe_carry(o);
}

static void fe_sq(fe o, const fe a) {
    fe_mul(o, a, a);
}

static void fe_sel(fe p, fe q, int b) {
    int64_t mask = -(int64_t)(b & 1);
    for (int i = 0; i < 16; i++) {
        int64_t t = mask & (p[i] ^ q[i]);
        p[i] ^= t;
        q[i] ^= t;
    }
}

static void fe_pack(uint8_t o[32], const fe n) {
    fe t, m;
    fe_copy(t, n);
    fe_carry(t);
    fe_carry(t);
    fe_carry(t);

    for (int pass = 0; pass < 2; pass++) {
        m[0] = t[0] - 0xffedLL;
        for (int i = 1; i < 15; i++) {
            int64_t borrow = (m[i - 1] < 0) ? 1LL : 0LL;
            m[i - 1] += borrow * 65536LL;
            m[i] = t[i] - 0xffffLL - borrow;
        }
        int64_t borrow14 = (m[14] < 0) ? 1LL : 0LL;
        m[14] += borrow14 * 65536LL;
        m[15] = t[15] - 0x7fffLL - borrow14;
        int neg = (m[15] < 0) ? 1 : 0;
        fe_sel(t, m, 1 - neg);
    }

    for (int i = 0; i < 16; i++) {
        o[2 * i] = (uint8_t)(t[i] & 0xffLL);
        o[2 * i + 1] = (uint8_t)((t[i] >> 8) & 0xffLL);
    }
}

static void fe_unpack(fe o, const uint8_t n[32]) {
    for (int i = 0; i < 16; i++) {
        o[i] = (int64_t)n[2 * i] + ((int64_t)n[2 * i + 1] << 8);
    }
    o[15] &= 0x7fffLL;
}

static int fe_is_nonzero(const fe a) {
    uint8_t d[32];
    fe_pack(d, a);
    uint8_t acc = 0;
    for (int i = 0; i < 32; i++) {
        acc |= d[i];
    }
    return acc != 0;
}

static int fe_parity(const fe a) {
    uint8_t d[32];
    fe_pack(d, a);
    return (int)(d[0] & 1U);
}

static void fe_inv(fe o, const fe i_val) {
    fe c;
    fe_copy(c, i_val);
    for (int a = 253; a >= 0; a--) {
        fe_sq(c, c);
        if (a != 2 && a != 4) {
            fe_mul(c, c, i_val);
        }
    }
    fe_copy(o, c);
}

/* Computes i_val ^ ((p - 5) / 8) = i_val ^ (2^252 - 3). */
static void fe_pow2523(fe o, const fe i_val) {
    fe c;
    fe_copy(c, i_val);
    for (int a = 250; a >= 0; a--) {
        fe_sq(c, c);
        if (a != 1) {
            fe_mul(c, c, i_val);
        }
    }
    fe_copy(o, c);
}

/* Constant-time comparison of 32-byte little-endian unsigned integers: a < b. */
static int le32_lt(const uint8_t a[32], const uint8_t b[32]) {
    for (int i = 31; i >= 0; i--) {
        if (a[i] < b[i]) {
            return 1;
        }
        if (a[i] > b[i]) {
            return 0;
        }
    }
    return 0;
}

static int ct_memeq32(const uint8_t a[32], const uint8_t b[32]) {
    uint8_t diff = 0;
    for (int i = 0; i < 32; i++) {
        diff |= (uint8_t)(a[i] ^ b[i]);
    }
    return diff == 0;
}

/* Complete extended twisted Edwards point addition: P = P + Q. */
static void ed_add(fe p[4], const fe q[4]) {
    fe a, b, c, d, e, f, g, h, t;

    fe_sub(a, p[1], p[0]);
    fe_sub(t, q[1], q[0]);
    fe_mul(a, a, t);

    fe_add(b, p[0], p[1]);
    fe_add(t, q[0], q[1]);
    fe_mul(b, b, t);

    fe_mul(c, p[3], q[3]);
    fe_mul(c, c, ED_D2);

    fe_mul(d, p[2], q[2]);
    fe_add(d, d, d);

    fe_sub(e, b, a);
    fe_sub(f, d, c);
    fe_add(g, d, c);
    fe_add(h, b, a);

    fe_mul(p[0], e, f);
    fe_mul(p[1], g, h);
    fe_mul(p[2], f, g);
    fe_mul(p[3], e, h);
}

static void ed_cswap(fe p[4], fe q[4], int b) {
    for (int i = 0; i < 4; i++) {
        fe_sel(p[i], q[i], b);
    }
}

static void ed_pack(uint8_t r[32], const fe p[4]) {
    fe tx, ty, zi;
    fe_inv(zi, p[2]);
    fe_mul(tx, p[0], zi);
    fe_mul(ty, p[1], zi);
    fe_pack(r, ty);
    r[31] ^= (uint8_t)(fe_parity(tx) << 7);
}

static void ed_scalarmult(fe p[4], const fe q[4], const uint8_t s[32]) {
    fe q_copy[4];
    for (int i = 0; i < 4; i++) {
        fe_copy(q_copy[i], q[i]);
    }
    fe_copy(p[0], GF0);
    fe_copy(p[1], GF1);
    fe_copy(p[2], GF1);
    fe_copy(p[3], GF0);

    for (int i = 255; i >= 0; i--) {
        int bit = (int)((s[i >> 3] >> (i & 7)) & 1U);
        ed_cswap(p, q_copy, bit);
        ed_add(q_copy, p);
        ed_add(p, p);
        ed_cswap(p, q_copy, bit);
    }
}

static void ed_scalarbase(fe p[4], const uint8_t s[32]) {
    fe q[4];
    fe_copy(q[0], ED_BX);
    fe_copy(q[1], ED_BY);
    fe_copy(q[2], GF1);
    fe_mul(q[3], ED_BX, ED_BY);
    ed_scalarmult(p, q, s);
}

/*
 * Decodes an RFC 8032 compressed point `s[32]` into negated point `-P` in `r`.
 * Enforces canonical y < p and rejects x == 0 with sign_bit == 1 (RFC 8032 §5.1.3).
 */
static int ed_unpack_neg(fe r[4], const uint8_t s[32]) {
    uint8_t y_bytes[32];
    memcpy(y_bytes, s, 32);
    int sign_bit = (int)(y_bytes[31] >> 7);
    y_bytes[31] &= 0x7fU;

    if (!le32_lt(y_bytes, ED_P)) {
        return -1;
    }

    fe t, chk, num, den, den2, den4, den6;
    fe_copy(r[2], GF1);
    fe_unpack(r[1], s);
    fe_sq(num, r[1]);
    fe_mul(den, num, ED_D);
    fe_sub(num, num, r[2]); /* num = y^2 - 1 */
    fe_add(den, r[2], den); /* den = d*y^2 + 1 */

    fe_sq(den2, den);
    fe_sq(den4, den2);
    fe_mul(den6, den4, den2);
    fe_mul(t, den6, num);
    fe_mul(t, t, den); /* t = num * den^7 */

    fe_pow2523(t, t);
    fe_mul(t, t, num);
    fe_mul(t, t, den);
    fe_mul(t, t, den);
    fe_mul(r[0], t, den); /* candidate x = num * den^3 * (num * den^7)^((p-5)/8) */

    fe_sq(chk, r[0]);
    fe_mul(chk, chk, den);
    fe_sub(chk, chk, num);
    if (fe_is_nonzero(chk)) {
        fe_mul(r[0], r[0], ED_I);
    }

    fe_sq(chk, r[0]);
    fe_mul(chk, chk, den);
    fe_sub(chk, chk, num);
    if (fe_is_nonzero(chk)) {
        return -1;
    }

    if (!fe_is_nonzero(r[0]) && sign_bit == 1) {
        return -1;
    }

    /* Negate point: we want -P = (-x, y), so x_neg has parity != sign_bit (unless x == 0). */
    if (fe_parity(r[0]) == sign_bit) {
        fe_sub(r[0], GF0, r[0]);
    }
    fe_mul(r[3], r[0], r[1]);
    return 0;
}

/* Exact 512-bit little-endian reduction modulo ED_L. */
static void ed_reduce_mod_l(uint8_t out[32], const uint8_t h[64]) {
    uint8_t rem[33];
    memset(rem, 0, sizeof(rem));

    for (int bit = 511; bit >= 0; bit--) {
        uint16_t carry = (uint16_t)((h[bit >> 3] >> (bit & 7)) & 1U);
        for (int j = 0; j < 33; j++) {
            uint16_t v = ((uint16_t)rem[j] << 1) | carry;
            rem[j] = (uint8_t)(v & 0xffU);
            carry = v >> 8;
        }

        /* Compare rem >= ED_L (with ED_L[32] == 0). */
        int ge = 1;
        if (rem[32] == 0) {
            for (int j = 31; j >= 0; j--) {
                if (rem[j] > ED_L[j]) {
                    ge = 1;
                    break;
                }
                if (rem[j] < ED_L[j]) {
                    ge = 0;
                    break;
                }
            }
        }
        if (ge) {
            int borrow = 0;
            for (int j = 0; j < 32; j++) {
                int diff = (int)rem[j] - (int)ED_L[j] - borrow;
                if (diff < 0) {
                    diff += 256;
                    borrow = 1;
                } else {
                    borrow = 0;
                }
                rem[j] = (uint8_t)diff;
            }
            rem[32] = (uint8_t)((int)rem[32] - borrow);
        }
    }

    memcpy(out, rem, 32);
}

/* =========================================================================
 * 4. Public RFC 8032 Verifier Entry Points
 * ========================================================================= */

int preet_updater_ed25519_verify(
    const uint8_t public_key[32],
    const uint8_t *msg,
    size_t msg_len,
    const uint8_t signature[64]) {
    if (!public_key || !signature || (!msg && msg_len > 0)) {
        return PREET_ED25519_ERR_INVALID_ARG;
    }

    /* RFC 8032 §5.1.7: S must be strictly less than L (non-malleable). */
    const uint8_t *r_bytes = signature;
    const uint8_t *s_bytes = signature + 32;
    if (!le32_lt(s_bytes, ED_L)) {
        return PREET_ED25519_ERR_BAD_SIG;
    }

    /* Validate public key A and decode into -A. */
    fe neg_a[4];
    if (ed_unpack_neg(neg_a, public_key) != 0) {
        return PREET_ED25519_ERR_BAD_SIG;
    }

    /* Validate R is a canonical curve point before equation check. */
    fe dummy_r[4];
    if (ed_unpack_neg(dummy_r, r_bytes) != 0) {
        return PREET_ED25519_ERR_BAD_SIG;
    }

    /* k = SHA-512(R || A || M) mod L. */
    sha512_ctx ctx;
    uint8_t digest[64];
    uint8_t k_scalar[32];
    sha512_init(&ctx);
    sha512_update(&ctx, r_bytes, 32);
    sha512_update(&ctx, public_key, 32);
    if (msg_len > 0) {
        sha512_update(&ctx, msg, msg_len);
    }
    sha512_final(&ctx, digest);
    ed_reduce_mod_l(k_scalar, digest);

    /* Compute Q = [S]B + [k](-A) = [S]B - [k]A and check encode(Q) == R. */
    fe p[4], q[4];
    ed_scalarmult(p, neg_a, k_scalar);
    ed_scalarbase(q, s_bytes);
    ed_add(p, q);

    uint8_t check_r[32];
    ed_pack(check_r, p);
    if (!ct_memeq32(check_r, r_bytes)) {
        return PREET_ED25519_ERR_BAD_SIG;
    }
    return PREET_ED25519_OK;
}

static int hex_nibble(char ch) {
    if (ch >= '0' && ch <= '9') {
        return (int)(ch - '0');
    }
    if (ch >= 'a' && ch <= 'f') {
        return (int)(ch - 'a' + 10);
    }
    if (ch >= 'A' && ch <= 'F') {
        return (int)(ch - 'A' + 10);
    }
    return -1;
}

static int decode_hex_exact(const char *hex, uint8_t *out, size_t expected_bytes) {
    if (!hex || !out) {
        return PREET_ED25519_ERR_INVALID_ARG;
    }
    size_t len = strlen(hex);
    if (len != expected_bytes * 2U) {
        return PREET_ED25519_ERR_BAD_LEN;
    }
    for (size_t i = 0; i < expected_bytes; i++) {
        int hi = hex_nibble(hex[i * 2U]);
        int lo = hex_nibble(hex[i * 2U + 1U]);
        if (hi < 0 || lo < 0) {
            return PREET_ED25519_ERR_BAD_HEX;
        }
        out[i] = (uint8_t)((hi << 4) | lo);
    }
    return PREET_ED25519_OK;
}

int preet_updater_ed25519_verify_hex(
    const char *public_key_hex,
    const uint8_t *msg,
    size_t msg_len,
    const char *signature_hex) {
    if (!public_key_hex || !signature_hex || (!msg && msg_len > 0)) {
        return PREET_ED25519_ERR_INVALID_ARG;
    }
    uint8_t pk[32];
    uint8_t sig[64];
    int rc = decode_hex_exact(public_key_hex, pk, sizeof(pk));
    if (rc != PREET_ED25519_OK) {
        return rc;
    }
    rc = decode_hex_exact(signature_hex, sig, sizeof(sig));
    if (rc != PREET_ED25519_OK) {
        return rc;
    }
    return preet_updater_ed25519_verify(pk, msg, msg_len, sig);
}
