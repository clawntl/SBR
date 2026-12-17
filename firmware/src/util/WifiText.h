#pragma once
// Text handling for the Wi-Fi settings, kept apart so it can be tested on the
// PC: names, checks, and JSON strings in and out. No Arduino or ESP-IDF here.

#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>

namespace WifiText {

constexpr size_t kSsidMax = 32;  // bytes, 802.11
constexpr size_t kPassMin = 8;   // WPA2 passphrase
constexpr size_t kPassMax = 63;

// "SBR-1A2B" from the last two bytes of the MAC: unique per board.
inline void defaultApName(const uint8_t mac[6], char *out, size_t n)
{
    snprintf(out, n, "SBR-%02X%02X", mac[4], mac[5]);
}

// The mDNS name for an AP name: lower case, letters, digits and '-' only,
// no '-' at either end ("SBR-1A2B" -> "sbr-1a2b"). "sbr" if nothing is left.
inline void hostName(const char *name, char *out, size_t n)
{
    size_t k = 0;
    for (const char *p = name; *p && k + 1 < n && k < 32; ++p) {
        char c = *p;
        if (c >= 'A' && c <= 'Z') c = static_cast<char>(c - 'A' + 'a');
        const bool ok = (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9');
        if (ok) out[k++] = c;
        else if (k > 0 && out[k - 1] != '-') out[k++] = '-';
    }
    while (k > 0 && out[k - 1] == '-') --k;
    if (k == 0) {
        snprintf(out, n, "sbr");
        return;
    }
    out[k] = '\0';
}

inline bool printable(const char *s)
{
    for (; *s; ++s) {
        if (*s < 0x20 || *s > 0x7E) return false;
    }
    return true;
}

// Its own network's name: 1-32 printable ASCII characters, no space at the ends.
inline bool apNameOk(const char *s)
{
    const size_t n = strlen(s);
    return n >= 1 && n <= kSsidMax && printable(s) && s[0] != ' ' && s[n - 1] != ' ';
}

// Its own network's password: 8-63 printable ASCII characters.
inline bool apPassOk(const char *s)
{
    const size_t n = strlen(s);
    return n >= kPassMin && n <= kPassMax && printable(s);
}

// A network to join: any SSID of 1-32 bytes; a password that is empty (open
// network), 8-63 printable characters, or 64 hex digits (the key itself).
inline bool joinSsidOk(const char *s)
{
    const size_t n = strlen(s);
    return n >= 1 && n <= kSsidMax;
}
inline bool joinPassOk(const char *s)
{
    const size_t n = strlen(s);
    if (n == 0) return true;
    if (n == 64) {
        for (const char *p = s; *p; ++p) {
            const bool hex = (*p >= '0' && *p <= '9') || (*p >= 'a' && *p <= 'f') || (*p >= 'A' && *p <= 'F');
            if (!hex) return false;
        }
        return true;
    }
    return apPassOk(s);
}

// Length of the valid UTF-8 sequence at s, or 0.
inline size_t utf8Len(const unsigned char *s)
{
    const unsigned char c = s[0];
    size_t len;
    if (c < 0x80) return 1;
    if (c >= 0xC2 && c <= 0xDF) len = 2;
    else if (c >= 0xE0 && c <= 0xEF) len = 3;
    else if (c >= 0xF0 && c <= 0xF4) len = 4;
    else return 0;
    for (size_t i = 1; i < len; ++i) {
        if ((s[i] & 0xC0) != 0x80) return 0;
    }
    if (len == 3 && c == 0xE0 && s[1] < 0xA0) return 0;  // overlong
    if (len == 3 && c == 0xED && s[1] >= 0xA0) return 0; // surrogate
    if (len == 4 && c == 0xF0 && s[1] < 0x90) return 0;  // overlong
    if (len == 4 && c == 0xF4 && s[1] >= 0x90) return 0; // past U+10FFFF
    return len;
}

// A JSON string body (no quotes) for any bytes: quotes, backslashes and
// control characters escaped, bytes that aren't UTF-8 replaced by '?' (a
// WebSocket text frame must be UTF-8, or the browser drops the connection).
// Always terminated; cut short (on a whole character) if it doesn't fit.
inline void jsonEscape(const char *in, char *out, size_t n)
{
    if (n == 0) return;
    size_t k = 0;
    const unsigned char *p = reinterpret_cast<const unsigned char *>(in);
    while (*p) {
        char tmp[8];
        size_t len = 0, step = 1;
        if (*p == '"' || *p == '\\') {
            tmp[0] = '\\';
            tmp[1] = static_cast<char>(*p);
            len    = 2;
        } else if (*p < 0x20) {
            len = static_cast<size_t>(snprintf(tmp, sizeof(tmp), "\\u%04x", *p));
        } else if (*p < 0x80) {
            tmp[0] = static_cast<char>(*p);
            len    = 1;
        } else if (const size_t u = utf8Len(p); u > 0) {
            memcpy(tmp, p, u);
            len  = u;
            step = u;
        } else {
            tmp[0] = '?';
            len    = 1;
        }
        if (k + len + 1 > n) break;
        memcpy(out + k, tmp, len);
        k += len;
        p += step;
    }
    out[k] = '\0';
}

// The string value of "key" in a flat JSON object, unescaped into out (UTF-8).
// False if the key is missing, the value isn't a string, it doesn't fit, or it
// holds a \u0000.
inline bool jsonString(const char *msg, const char *key, char *out, size_t n)
{
    char pat[24];
    snprintf(pat, sizeof(pat), "\"%s\":", key);
    const char *p = strstr(msg, pat);
    if (p == nullptr || n == 0) return false;
    p += strlen(pat);
    while (*p == ' ') ++p;
    if (*p++ != '"') return false;
    size_t k = 0;
    const auto put = [&](uint32_t c) {
        char b[4];
        size_t len;
        if (c < 0x80) {
            b[0] = static_cast<char>(c);
            len  = 1;
        } else if (c < 0x800) {
            b[0] = static_cast<char>(0xC0 | (c >> 6));
            b[1] = static_cast<char>(0x80 | (c & 0x3F));
            len  = 2;
        } else if (c < 0x10000) {
            b[0] = static_cast<char>(0xE0 | (c >> 12));
            b[1] = static_cast<char>(0x80 | ((c >> 6) & 0x3F));
            b[2] = static_cast<char>(0x80 | (c & 0x3F));
            len  = 3;
        } else {
            b[0] = static_cast<char>(0xF0 | (c >> 18));
            b[1] = static_cast<char>(0x80 | ((c >> 12) & 0x3F));
            b[2] = static_cast<char>(0x80 | ((c >> 6) & 0x3F));
            b[3] = static_cast<char>(0x80 | (c & 0x3F));
            len  = 4;
        }
        if (k + len + 1 > n) return false;
        memcpy(out + k, b, len);
        k += len;
        return true;
    };
    const auto hex4 = [](const char *h, uint32_t &v) {
        v = 0;
        for (int i = 0; i < 4; ++i) {
            const char c = h[i];
            const int d  = c >= '0' && c <= '9' ? c - '0' : c >= 'a' && c <= 'f' ? c - 'a' + 10 : c >= 'A' && c <= 'F' ? c - 'A' + 10 : -1;
            if (d < 0) return false;
            v = v * 16 + static_cast<uint32_t>(d);
        }
        return true;
    };
    for (;;) {
        const char c = *p++;
        if (c == '\0') return false;  // no closing quote
        if (c == '"') break;
        if (c != '\\') {
            if (k + 2 > n) return false;
            out[k++] = c;
            continue;
        }
        const char e = *p++;
        uint32_t v   = 0;
        switch (e) {
        case '"': case '\\': case '/': v = static_cast<uint32_t>(e); break;
        case 'b': v = '\b'; break;
        case 'f': v = '\f'; break;
        case 'n': v = '\n'; break;
        case 'r': v = '\r'; break;
        case 't': v = '\t'; break;
        case 'u': {
            if (!hex4(p, v)) return false;
            p += 4;
            if (v >= 0xD800 && v <= 0xDBFF) {  // a surrogate pair
                uint32_t lo;
                if (p[0] != '\\' || p[1] != 'u' || !hex4(p + 2, lo) || lo < 0xDC00 || lo > 0xDFFF) return false;
                p += 6;
                v = 0x10000 + ((v - 0xD800) << 10) + (lo - 0xDC00);
            } else if (v >= 0xDC00 && v <= 0xDFFF) {
                return false;
            }
            if (v == 0) return false;
            break;
        }
        default: return false;
        }
        if (!put(v)) return false;
    }
    out[k] = '\0';
    return true;
}

}  // namespace WifiText
