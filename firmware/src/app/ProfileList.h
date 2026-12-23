// Tune profiles (spec §8.1, Tune profiles; user, 2026-12-22): named sets of
// every balance setting, kept on the robot so every phone and PC sees the
// same. Each holds all its own values. Default profiles (Normal and Safe, as
// the firmware comes) can't be saved over, renamed or deleted unless the page
// is in developer mode (dev). There is always at least one.
//
// Pure (no Arduino): Settings.cpp keeps the list in NVS as one blob (pack,
// unpack). Each change returns null, or what to tell the user.
#pragma once

#include <stddef.h>
#include <stdint.h>
#include <string.h>

#include "control/BalanceParams.h"

struct TuneProfile {
    char name[31];  // up to kNameMax bytes of UTF-8
    bool def;
    BalanceParams p;
};

class ProfileList {
public:
    static constexpr int kMax     = 8;
    static constexpr int kNameMax = 30;
    // Blob: format, count, in use, settings per profile; then per profile
    // name[32], default flag (and 3 spare bytes), the values in
    // kBalanceParams order. New settings go at the end of that table: an
    // older blob then gives them their defaults.
    static constexpr uint8_t kFormat  = 1;
    static constexpr size_t kHead     = 4;
    static constexpr size_t kEntry    = 36 + 4 * P_COUNT;
    static constexpr size_t kBlobSize = kHead + kMax * kEntry;

    // Safe: the given values with gentler driving (top speed 0.4 m/s,
    // acceleration 0.6 m/s^2, turn rate 45 deg/s).
    static BalanceParams safe(BalanceParams p)
    {
        p.set(P_VMAX, 0.4f);
        p.set(P_ACCEL, 0.6f);
        p.set(P_TURNMAX, 45.0f);
        return p;
    }

    // Normal and Safe, both from base (the values saved before there were
    // profiles, or the firmware's defaults), Normal in use.
    void makeDefaults(const BalanceParams &base)
    {
        mN   = 0;
        mUse = 0;
        add("Normal", true, base);
        add("Safe", true, safe(base));
    }

    // Normal and Safe still at the position gain and balance angle the firmware
    // came with before 0.13.2 take today's; their other values stay. Settings
    // does this once. True if any changed.
    bool updateRest()
    {
        bool changed = false;
        for (int i = 0; i < mN; ++i) {
            TuneProfile &t = mP[i];
            if (!t.def || (strcmp(t.name, "Normal") != 0 && strcmp(t.name, "Safe") != 0)) continue;
            if (t.p.v[P_POS] != 0.069f || t.p.v[P_TRIM] != 0.0f) continue;  // tuned by hand: leave it
            t.p.set(P_POS, kBalanceParams[P_POS].def);
            t.p.set(P_TRIM, kBalanceParams[P_TRIM].def);
            changed = true;
        }
        return changed;
    }

    int count() const { return mN; }
    int inUse() const { return mUse; }
    const TuneProfile &at(int i) const { return mP[i]; }
    const TuneProfile &current() const { return mP[mUse]; }

    int find(const char *name) const
    {
        for (int i = 0; i < mN; ++i) {
            if (strcmp(mP[i].name, name) == 0) return i;
        }
        return -1;
    }

    // 1 to kNameMax bytes, no control characters, quotes or backslashes, no
    // space at either end.
    static const char *checkName(const char *n)
    {
        const size_t len = strlen(n);
        if (len == 0) return "Give it a name";
        if (len > static_cast<size_t>(kNameMax)) return "Name too long";
        if (n[0] == ' ' || n[len - 1] == ' ') return "No space at the start or end of a name";
        for (size_t i = 0; i < len; ++i) {
            const unsigned char c = static_cast<unsigned char>(n[i]);
            if (c < 0x20 || c == 0x7F || c == '"' || c == '\\') return "Names can't have quotes or backslashes";
        }
        return nullptr;
    }

    const char *use(const char *name)
    {
        const int i = find(name);
        if (i < 0) return "No such profile";
        mUse = i;
        return nullptr;
    }

    // Into the profile in use.
    const char *save(const BalanceParams &p, bool dev)
    {
        TuneProfile &t = mP[mUse];
        if (t.def && !dev) return "A default profile can't be saved over: use Save as";
        t.p = p;
        return nullptr;
    }

    // A new profile, or over the one of that name; then it is in use.
    const char *saveAs(const char *name, bool def, const BalanceParams &p, bool dev)
    {
        if (const char *why = checkName(name)) return why;
        const int i = find(name);
        if (i >= 0) {
            if (mP[i].def && !dev) return "That's a default profile: pick another name";
            mP[i].p   = p;
            mP[i].def = def;
            mUse      = i;
            return nullptr;
        }
        if (mN >= kMax) return "No room: 8 profiles at most";
        add(name, def, p);
        mUse = mN - 1;
        return nullptr;
    }

    const char *rename(const char *from, const char *to, bool dev)
    {
        const int i = find(from);
        if (i < 0) return "No such profile";
        if (mP[i].def && !dev) return "A default profile can't be renamed";
        if (strcmp(from, to) == 0) return nullptr;
        if (const char *why = checkName(to)) return why;
        if (find(to) >= 0) return "There is already a profile of that name";
        strcpy(mP[i].name, to);
        return nullptr;
    }

    // Right after the original, as an ordinary profile.
    const char *copy(const char *from, const char *to)
    {
        const int i = find(from);
        if (i < 0) return "No such profile";
        if (const char *why = checkName(to)) return why;
        if (find(to) >= 0) return "There is already a profile of that name";
        if (mN >= kMax) return "No room: 8 profiles at most";
        TuneProfile t = mP[i];
        strcpy(t.name, to);
        t.def = false;
        insert(i + 1, t);
        return nullptr;
    }

    // The one in use: the first left is used instead.
    const char *remove(const char *name, bool dev)
    {
        const int i = find(name);
        if (i < 0) return "No such profile";
        if (mP[i].def && !dev) return "A default profile can't be deleted";
        if (mN <= 1) return "The last profile can't be deleted";
        for (int k = i; k < mN - 1; ++k) mP[k] = mP[k + 1];
        --mN;
        mUse = mUse == i ? 0 : mUse > i ? mUse - 1 : mUse;
        return nullptr;
    }

    const char *setDefault(const char *name, bool on)
    {
        const int i = find(name);
        if (i < 0) return "No such profile";
        mP[i].def = on;
        return nullptr;
    }

    // Normal and Safe as the firmware comes: over those of the same name, or
    // added at the top.
    const char *putDefaultsBack()
    {
        const BalanceParams base;
        const int missing = (find("Normal") < 0) + (find("Safe") < 0);
        if (mN + missing > kMax) return "No room: 8 profiles at most";
        put(0, "Normal", base);
        put(1, "Safe", safe(base));
        return nullptr;
    }

    size_t pack(uint8_t *out, size_t n) const
    {
        const size_t size = kHead + static_cast<size_t>(mN) * kEntry;
        if (n < size) return 0;
        memset(out, 0, size);
        out[0] = kFormat;
        out[1] = static_cast<uint8_t>(mN);
        out[2] = static_cast<uint8_t>(mUse);
        out[3] = P_COUNT;
        for (int i = 0; i < mN; ++i) {
            uint8_t *e = out + kHead + i * kEntry;
            memcpy(e, mP[i].name, strlen(mP[i].name));
            e[32] = mP[i].def ? 1 : 0;
            memcpy(e + 36, mP[i].p.v, 4 * P_COUNT);
        }
        return size;
    }

    // False (and the list as it was) if the blob isn't one.
    bool unpack(const uint8_t *in, size_t n)
    {
        if (n < kHead || in[0] != kFormat) return false;
        const int count = in[1], use = in[2], params = in[3];
        const size_t entry = 36 + 4 * static_cast<size_t>(params);
        if (count < 1 || count > kMax || use >= count || params < 1 || n < kHead + count * entry) return false;
        TuneProfile got[kMax];
        for (int i = 0; i < count; ++i) {
            const uint8_t *e = in + kHead + i * entry;
            TuneProfile &t   = got[i];
            memset(t.name, 0, sizeof(t.name));
            memcpy(t.name, e, kNameMax);
            if (checkName(t.name)) return false;
            t.def = e[32] != 0;
            for (int k = 0; k < params && k < P_COUNT; ++k) {
                float f;
                memcpy(&f, e + 36 + 4 * k, 4);
                t.p.set(k, f);  // clamped; NaN leaves the default
            }
        }
        for (int i = 0; i < count; ++i) mP[i] = got[i];
        mN   = count;
        mUse = use;
        return true;
    }

private:
    TuneProfile mP[kMax];
    int mN = 0, mUse = 0;

    void add(const char *name, bool def, const BalanceParams &p)
    {
        TuneProfile t;
        memset(t.name, 0, sizeof(t.name));
        strncpy(t.name, name, kNameMax);
        t.def = def;
        t.p   = p;
        insert(mN, t);
    }
    void insert(int at, const TuneProfile &t)
    {
        for (int k = mN; k > at; --k) mP[k] = mP[k - 1];
        mP[at] = t;
        if (mN > 0 && at <= mUse) ++mUse;  // the one in use moved down
        ++mN;
    }
    void put(int at, const char *name, const BalanceParams &p)
    {
        const int i = find(name);
        if (i >= 0) {
            mP[i].p   = p;
            mP[i].def = true;
            return;
        }
        TuneProfile t;
        memset(t.name, 0, sizeof(t.name));
        strcpy(t.name, name);
        t.def = true;
        t.p   = p;
        insert(at < mN ? at : mN, t);
    }
};
