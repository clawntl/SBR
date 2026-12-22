// SHA-256 (FIPS 180-4), small and portable: the owner password check
// (app/People.h) on the robot and in the native tests. The page has the same
// in web/src/lib/sha256.ts (a browser only gives crypto.subtle to https pages).
#pragma once

#include <stddef.h>
#include <stdint.h>
#include <string.h>

class Sha256 {
public:
    static constexpr size_t kSize = 32;

    Sha256() { reset(); }

    void reset()
    {
        static constexpr uint32_t kInit[8] = {0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
                                              0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19};
        memcpy(mH, kInit, sizeof(mH));
        mLen  = 0;
        mFill = 0;
    }

    void add(const void *data, size_t n)
    {
        const auto *p = static_cast<const uint8_t *>(data);
        mLen += n;
        while (n > 0) {
            const size_t k = n < 64 - mFill ? n : 64 - mFill;
            memcpy(mBlock + mFill, p, k);
            mFill += k;
            p += k;
            n -= k;
            if (mFill == 64) {
                block(mBlock);
                mFill = 0;
            }
        }
    }

    void finish(uint8_t out[kSize])
    {
        const uint64_t bits = mLen * 8;
        const uint8_t one   = 0x80, zero = 0;
        add(&one, 1);
        while (mFill != 56) add(&zero, 1);
        uint8_t len[8];
        for (int i = 0; i < 8; ++i) len[i] = static_cast<uint8_t>(bits >> (56 - 8 * i));
        add(len, 8);
        for (int i = 0; i < 8; ++i) {
            for (int j = 0; j < 4; ++j) out[4 * i + j] = static_cast<uint8_t>(mH[i] >> (24 - 8 * j));
        }
        reset();
    }

    /** SHA-256 of a then b (either may be empty). */
    static void of(const void *a, size_t na, const void *b, size_t nb, uint8_t out[kSize])
    {
        Sha256 h;
        h.add(a, na);
        h.add(b, nb);
        h.finish(out);
    }

private:
    static uint32_t ror(uint32_t x, int n) { return (x >> n) | (x << (32 - n)); }

    void block(const uint8_t *b)
    {
        static constexpr uint32_t kK[64] = {
            0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
            0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
            0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
            0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
            0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
            0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
            0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
            0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2};
        uint32_t w[64];
        for (int i = 0; i < 16; ++i) {
            w[i] = (uint32_t(b[4 * i]) << 24) | (uint32_t(b[4 * i + 1]) << 16) | (uint32_t(b[4 * i + 2]) << 8) | b[4 * i + 3];
        }
        for (int i = 16; i < 64; ++i) {
            const uint32_t s0 = ror(w[i - 15], 7) ^ ror(w[i - 15], 18) ^ (w[i - 15] >> 3);
            const uint32_t s1 = ror(w[i - 2], 17) ^ ror(w[i - 2], 19) ^ (w[i - 2] >> 10);
            w[i]              = w[i - 16] + s0 + w[i - 7] + s1;
        }
        uint32_t a = mH[0], bb = mH[1], c = mH[2], d = mH[3], e = mH[4], f = mH[5], g = mH[6], h = mH[7];
        for (int i = 0; i < 64; ++i) {
            const uint32_t t1 = h + (ror(e, 6) ^ ror(e, 11) ^ ror(e, 25)) + ((e & f) ^ (~e & g)) + kK[i] + w[i];
            const uint32_t t2 = (ror(a, 2) ^ ror(a, 13) ^ ror(a, 22)) + ((a & bb) ^ (a & c) ^ (bb & c));
            h = g; g = f; f = e; e = d + t1; d = c; c = bb; bb = a; a = t1 + t2;
        }
        mH[0] += a; mH[1] += bb; mH[2] += c; mH[3] += d; mH[4] += e; mH[5] += f; mH[6] += g; mH[7] += h;
    }

    uint32_t mH[8];
    uint8_t mBlock[64];
    uint64_t mLen;
    size_t mFill;
};
