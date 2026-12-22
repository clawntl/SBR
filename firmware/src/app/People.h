// Several people on the page at once (spec §8.1, Several people; user,
// 2026-12-22): who owns the robot, who drives it, who tunes it, and who only
// watches. Pure logic (no Arduino), tested on the PC (test/test_people);
// app/WebInterface.cpp ties it to the connections and app/Settings.cpp keeps
// the password and the remembered devices in NVS.
//
// A device is one browser: its pages share a random id kept in the browser,
// so two tabs are one device and a reload keeps its role. Other pages only see
// its short number (num), never the id.
//
// - Owner: changes everything. The first device after a fresh install (no
//   password yet) is the owner and must set a password; after that a device
//   becomes the owner with the password, or by itself if it was remembered.
//   Only while nobody owns it, or the owner has been gone kGoneMs.
// - Driver: drives and pauses. One at a time; the owner by default.
// - Tuner: changes the tune settings (not saved) and pauses. One at a time.
// - Watching: sees everything, changes nothing, can't pause it.
//
// The password check: the robot keeps salt and H = SHA-256(salt ‖ password).
// Each device gets a nonce; it answers SHA-256(nonce ‖ H), and gets a new
// nonce after every try, so a proof can't be used twice and the password is
// never sent. Five wrong tries lock signing in for 30 s.
#pragma once

#include <stddef.h>
#include <stdint.h>
#include <string.h>

#include "util/Sha256.h"

class People {
public:
    static constexpr int kMaxDevices    = 8;       // pages beyond: "full"
    static constexpr int kMaxRemembered = 8;
    static constexpr int kNameMax       = 24;      // bytes
    static constexpr uint32_t kGoneMs   = 30000;   // the owner away this long: someone else may take over
    static constexpr int kMaxTries      = 5;
    static constexpr uint32_t kLockMs   = 30000;

    enum class Need : uint8_t { Anyone, Pause, Tune, Drive, Own };
    enum class Ask : uint8_t { None, Drive, Tune };
    enum Kind : uint8_t { Pc, Phone, Handheld };

    struct Device {
        char id[33];
        char name[kNameMax + 1];
        uint8_t kind;
        uint8_t num;        // 0: free slot
        uint8_t conns;      // its open connections
        int8_t remembered;  // its entry in the remembered list, or -1
        uint32_t goneAt;    // when its last connection closed
        uint8_t nonce[16];
    };

    struct Remembered {
        uint8_t keyHash[32];
        char name[kNameMax + 1];
    };

    // What NVS keeps (Settings: blob "owner").
    struct Stored {
        uint8_t format = 1;
        uint8_t hasPw  = 0;
        uint8_t n      = 0;
        uint8_t spare  = 0;
        uint8_t salt[16] = {};
        uint8_t pwHash[32] = {};
        Remembered r[kMaxRemembered] = {};
    };

    using Random = void (*)(uint8_t *out, size_t n);

    explicit People(Random rnd) : mRnd(rnd) { reset(); }

    // ---- Kept in flash
    void load(const Stored &s)
    {
        if (s.format != 1 || s.n > kMaxRemembered) return;
        mS = s;
        for (auto &r : mS.r) r.name[kNameMax] = '\0';
        mUnstored = false;
        ++mVersion;
    }
    const Stored &stored() const { return mS; }
    /** Changed since the last store (written once the motors are off). */
    bool unstored() const { return mUnstored; }
    void markStored() { mUnstored = false; }

    /** Console `owner reset`: no password, nothing remembered; the next device to connect is the owner. */
    void reset()
    {
        mS = Stored{};
        mRnd(mS.salt, sizeof(mS.salt));
        for (auto &d : mDev) {
            d.remembered = -1;
        }
        if (mOwner >= 0 && mDev[mOwner].conns == 0) mDev[mOwner].num = 0;  // an owner that had left: its slot is free
        mOwner = mDriver = mTuner = -1;
        mAsk = {};
        mUnstored = true;
        ++mVersion;
    }

    // ---- Connections

    /**
     * A page says who it is. key: its remembered key (hex) or "". Returns its
     * device, or -1 if there's no room (the page is told the robot is full).
     */
    int hello(const char *id, const char *name, uint8_t kind, const char *keyHex, uint32_t now)
    {
        if (!validId(id)) return -1;
        int d = find(id);
        if (d < 0) {
            d = freeSlot();
            if (d < 0) return -1;
            Device &v = mDev[d];
            memset(&v, 0, sizeof(v));
            strcpy(v.id, id);
            v.num        = nextNum();
            v.remembered = -1;
            mRnd(v.nonce, sizeof(v.nonce));
        }
        Device &v = mDev[d];
        v.kind    = kind <= Handheld ? kind : static_cast<uint8_t>(Pc);
        ++v.conns;
        setName(d, name);
        // A remembered device: is the key one we keep?
        uint8_t key[16];
        if (keyHex != nullptr && fromHex(keyHex, key, sizeof(key))) {
            uint8_t h[32];
            Sha256::of(key, sizeof(key), nullptr, 0, h);
            for (int i = 0; i < mS.n; ++i) {
                if (memcmp(h, mS.r[i].keyHash, 32) == 0) v.remembered = static_cast<int8_t>(i);
            }
        }
        if (mOwner == d) {
            // back
        } else if (canTakeOver(now) && (!mS.hasPw || v.remembered >= 0)) {
            becomeOwner(d);
        }
        if (mDriver < 0 && mOwner == d) mDriver = d;
        ++mVersion;
        return d;
    }

    /** One of a device's connections closed. */
    void closed(int d, uint32_t now)
    {
        if (!valid(d) || mDev[d].conns == 0) return;
        if (--mDev[d].conns > 0) return;
        mDev[d].goneAt = now;
        if (mDriver == d && d != mOwner) mDriver = mOwner;
        if (mTuner == d) mTuner = -1;
        if (mAsk.dev == d) mAsk = {};
        if (d != mOwner) mDev[d].num = 0;  // free; the owner's slot waits for it to come back
        ++mVersion;
    }

    // ---- Who may do what

    bool allowed(int d, Need n) const
    {
        if (n == Need::Anyone) return true;
        if (!valid(d) || mDev[d].conns == 0) return false;
        const bool own = d == mOwner;
        switch (n) {
            case Need::Own: return own;
            case Need::Drive: return d == mDriver;
            case Need::Tune: return own || d == mTuner;
            case Need::Pause: return own || d == mDriver || d == mTuner;
            default: return false;
        }
    }

    static const char *refusal(Need n)
    {
        return n == Need::Tune ? "Only the owner or the tuner can change that"
             : n == Need::Pause ? "Only the owner, the driver or the tuner can pause it"
             : n == Need::Drive ? "Someone else is driving"
                                : "Only the owner can change that";
    }

    // ---- From the pages

    const char *ask(int d, Ask what)
    {
        if (!present(d) || what == Ask::None) return "Not understood";
        if (mOwner < 0 || !present(mOwner)) return "The owner isn't here";
        if (d == mOwner) return nullptr;
        if ((what == Ask::Drive && mDriver == d) || (what == Ask::Tune && mTuner == d)) return nullptr;
        mAsk = {d, what};
        ++mVersion;
        return nullptr;
    }

    void cancel(int d)
    {
        if (mAsk.dev != d) return;
        mAsk = {};
        ++mVersion;
    }

    /** The owner's answer to the question waiting. */
    const char *answer(int d, bool yes)
    {
        if (d != mOwner) return refusal(Need::Own);
        if (mAsk.dev < 0) return nullptr;
        if (yes) give(d, mDev[mAsk.dev].num, mAsk.what, true);
        mAsk = {};
        ++mVersion;
        return nullptr;
    }

    /** The owner lets a device drive or tune (on), or takes it back. */
    const char *give(int d, uint8_t num, Ask what, bool on)
    {
        if (d != mOwner) return refusal(Need::Own);
        const int to = byNum(num);
        if (to < 0 || !present(to)) return "That device has gone";
        if (what == Ask::Drive) {
            if (on) mDriver = to;
            else if (mDriver == to) mDriver = mOwner;
        } else if (what == Ask::Tune) {
            if (on && to != mOwner) mTuner = to;
            else if (mTuner == to) mTuner = -1;
        } else {
            return "Not understood";
        }
        if (mAsk.dev == to && mAsk.what == what) mAsk = {};
        ++mVersion;
        return nullptr;
    }

    /** A driver or tuner gives it back. */
    void stop(int d, Ask what)
    {
        if (what == Ask::Drive && mDriver == d && d != mOwner) mDriver = mOwner;
        else if (what == Ask::Tune && mTuner == d) mTuner = -1;
        else return;
        ++mVersion;
    }

    /**
     * Becoming the owner with the password: proof = SHA-256(nonce ‖ H). With
     * remember, keyOut gets a new key (32 hex digits) for the page to keep.
     */
    const char *signIn(int d, const char *proofHex, bool remember, char keyOut[33], uint32_t now)
    {
        keyOut[0] = '\0';
        if (!present(d)) return "Not understood";
        if (d == mOwner) return nullptr;
        if (!canTakeOver(now)) return "The owner is here";
        if (mLockUntil != 0 && static_cast<int32_t>(mLockUntil - now) > 0) return "Too many tries: wait 30 s";
        mLockUntil = 0;
        bool ok = !mS.hasPw;  // no password yet: whoever asks first
        uint8_t proof[32];
        if (mS.hasPw && proofHex != nullptr && fromHex(proofHex, proof, sizeof(proof))) {
            uint8_t want[32];
            Sha256::of(mDev[d].nonce, sizeof(mDev[d].nonce), mS.pwHash, sizeof(mS.pwHash), want);
            ok = same(want, proof, sizeof(want));
        }
        mRnd(mDev[d].nonce, sizeof(mDev[d].nonce));
        ++mVersion;  // the new nonce
        if (!ok) {
            if (++mTries >= kMaxTries) {
                mTries     = 0;
                mLockUntil = now + kLockMs;
                if (mLockUntil == 0) mLockUntil = 1;
            }
            return "Wrong password";
        }
        mTries = 0;
        becomeOwner(d);
        if (remember) rememberDevice(d, keyOut);
        return nullptr;
    }

    /** The owner sets the password: hash = H, made by the page with salt(). */
    const char *setPassword(int d, const char *hashHex, bool remember, char keyOut[33])
    {
        keyOut[0] = '\0';
        if (d != mOwner || !present(d)) return refusal(Need::Own);
        uint8_t h[32];
        if (hashHex == nullptr || !fromHex(hashHex, h, sizeof(h))) return "Not understood";
        memcpy(mS.pwHash, h, sizeof(h));
        mS.hasPw  = 1;
        mUnstored = true;
        if (remember && mDev[d].remembered < 0) rememberDevice(d, keyOut);
        ++mVersion;
        return nullptr;
    }

    const char *forget(int d, int i)
    {
        if (d != mOwner) return refusal(Need::Own);
        if (i < 0 || i >= mS.n) return "Not understood";
        for (int k = i; k + 1 < mS.n; ++k) mS.r[k] = mS.r[k + 1];
        mS.r[--mS.n] = Remembered{};
        for (auto &v : mDev) {
            if (v.remembered == i) v.remembered = -1;
            else if (v.remembered > i) --v.remembered;
        }
        mUnstored = true;
        ++mVersion;
        return nullptr;
    }

    const char *rename(int d, const char *name)
    {
        if (!present(d)) return "Not understood";
        if (!setName(d, name)) return "Name: 1 to 24 letters, digits or signs";
        if (mDev[d].remembered >= 0) {
            strcpy(mS.r[mDev[d].remembered].name, mDev[d].name);
            mUnstored = true;
        }
        ++mVersion;
        return nullptr;
    }

    // ---- For the messages

    uint32_t version() const { return mVersion; }
    const Device &device(int d) const { return mDev[d]; }
    bool present(int d) const { return valid(d) && mDev[d].num != 0 && mDev[d].conns > 0; }
    /** In the list: present, or the owner who has gone. */
    bool listed(int d) const { return valid(d) && mDev[d].num != 0 && (mDev[d].conns > 0 || d == mOwner); }
    /** The device with this id, or -1. */
    int byId(const char *id) const { return validId(id) ? find(id) : -1; }
    int owner() const { return mOwner; }
    int driver() const { return mDriver; }
    int tuner() const { return mTuner; }
    int askDev() const { return mAsk.dev; }
    Ask askWhat() const { return mAsk.what; }
    bool hasPassword() const { return mS.hasPw != 0; }
    int presentCount() const
    {
        int n = 0;
        for (int d = 0; d < kMaxDevices; ++d) n += present(d) ? 1 : 0;
        return n;
    }
    /** ms since the owner left, or -1 if it is here (or there's none). */
    int32_t ownerGoneMs(uint32_t now) const
    {
        if (mOwner < 0 || mDev[mOwner].conns > 0) return -1;
        return static_cast<int32_t>(now - mDev[mOwner].goneAt);
    }
    uint32_t lockLeftMs(uint32_t now) const
    {
        return mLockUntil != 0 && static_cast<int32_t>(mLockUntil - now) > 0 ? mLockUntil - now : 0;
    }

    static void toHex(const uint8_t *b, size_t n, char *out)
    {
        static constexpr char kHex[] = "0123456789abcdef";
        for (size_t i = 0; i < n; ++i) {
            out[2 * i]     = kHex[b[i] >> 4];
            out[2 * i + 1] = kHex[b[i] & 15];
        }
        out[2 * n] = '\0';
    }

    static bool fromHex(const char *s, uint8_t *out, size_t n)
    {
        const auto digit = [](char c) {
            return c >= '0' && c <= '9' ? c - '0' : c >= 'a' && c <= 'f' ? c - 'a' + 10 : c >= 'A' && c <= 'F' ? c - 'A' + 10 : -1;
        };
        for (size_t i = 0; i < n; ++i) {
            const int hi = digit(s[2 * i]), lo = hi < 0 ? -1 : digit(s[2 * i + 1]);
            if (hi < 0 || lo < 0) return false;
            out[i] = static_cast<uint8_t>(hi * 16 + lo);
        }
        return s[2 * n] == '\0';
    }

    /** The name rules (also used by the page): 1–24 bytes of UTF-8, no control characters, quotes or backslashes. */
    static bool goodName(const char *s)
    {
        const size_t n = s != nullptr ? strlen(s) : 0;
        if (n == 0 || n > static_cast<size_t>(kNameMax) || s[0] == ' ' || s[n - 1] == ' ') return false;
        for (size_t i = 0; i < n; ++i) {
            const auto c = static_cast<unsigned char>(s[i]);
            if (c < 0x20 || c == 0x7F || c == '"' || c == '\\') return false;
        }
        return true;
    }

private:
    struct Question {
        int dev  = -1;
        Ask what = Ask::None;
    };

    bool valid(int d) const { return d >= 0 && d < kMaxDevices; }

    static bool validId(const char *id)
    {
        if (id == nullptr || strlen(id) != 32) return false;
        for (const char *p = id; *p != '\0'; ++p) {
            if (!((*p >= '0' && *p <= '9') || (*p >= 'a' && *p <= 'f'))) return false;
        }
        return true;
    }

    static bool same(const uint8_t *a, const uint8_t *b, size_t n)  // in constant time
    {
        uint8_t x = 0;
        for (size_t i = 0; i < n; ++i) x |= a[i] ^ b[i];
        return x == 0;
    }

    int find(const char *id) const
    {
        for (int d = 0; d < kMaxDevices; ++d) {
            if (mDev[d].num != 0 && strcmp(mDev[d].id, id) == 0) return d;
        }
        return -1;
    }

    int freeSlot() const
    {
        for (int d = 0; d < kMaxDevices; ++d) {
            if (mDev[d].num == 0) return d;
        }
        return -1;
    }

    int byNum(uint8_t num) const
    {
        for (int d = 0; num != 0 && d < kMaxDevices; ++d) {
            if (mDev[d].num == num) return d;
        }
        return -1;
    }

    uint8_t nextNum()
    {
        for (;;) {
            mNum = static_cast<uint8_t>(mNum % 250 + 1);
            if (byNum(mNum) < 0) return mNum;
        }
    }

    bool canTakeOver(uint32_t now) const
    {
        return mOwner < 0 || (mDev[mOwner].conns == 0 && now - mDev[mOwner].goneAt >= kGoneMs);
    }

    void becomeOwner(int d)
    {
        const int old = mOwner;
        mOwner        = d;
        if (old >= 0 && old != d && mDev[old].conns == 0) mDev[old].num = 0;  // gone for good
        if (mDriver < 0 || mDriver == old || !present(mDriver)) mDriver = d;
        if (mTuner == d) mTuner = -1;
        if (mAsk.dev == d) mAsk = {};
        ++mVersion;
    }

    // A new key for this device; the oldest entry goes if the list is full.
    void rememberDevice(int d, char keyOut[33])
    {
        uint8_t key[16];
        mRnd(key, sizeof(key));
        int i = mDev[d].remembered;
        if (i < 0) {
            if (mS.n == kMaxRemembered) {
                for (int k = 0; k + 1 < mS.n; ++k) mS.r[k] = mS.r[k + 1];
                --mS.n;
                for (auto &v : mDev) {
                    if (v.remembered == 0) v.remembered = -1;
                    else if (v.remembered > 0) --v.remembered;
                }
            }
            i = mS.n++;
        }
        Sha256::of(key, sizeof(key), nullptr, 0, mS.r[i].keyHash);
        strcpy(mS.r[i].name, mDev[d].name);
        mDev[d].remembered = static_cast<int8_t>(i);
        toHex(key, sizeof(key), keyOut);
        mUnstored = true;
        ++mVersion;
    }

    // Its name, made unique among the others ("Android phone 2").
    bool setName(int d, const char *name)
    {
        if (!goodName(name)) {
            if (mDev[d].name[0] != '\0') return false;
            name = mDev[d].kind == Phone ? "Phone" : mDev[d].kind == Handheld ? "Handheld" : "PC";
        }
        char base[kNameMax + 1];
        strncpy(base, name, kNameMax);
        base[kNameMax] = '\0';
        for (int k = 1; k < 100; ++k) {
            char cand[kNameMax + 1];
            if (k == 1) {
                strcpy(cand, base);
            } else {
                char suffix[5];
                suffix[0] = ' ';
                int s = 1;
                if (k >= 10) suffix[s++] = static_cast<char>('0' + k / 10);
                suffix[s++] = static_cast<char>('0' + k % 10);
                suffix[s]   = '\0';
                size_t keep = strlen(base);
                if (keep + s > static_cast<size_t>(kNameMax)) keep = kNameMax - s;
                while (keep > 0 && (static_cast<unsigned char>(base[keep]) & 0xC0) == 0x80) --keep;  // whole UTF-8 characters
                memcpy(cand, base, keep);
                strcpy(cand + keep, suffix);
            }
            bool taken = false;
            for (int o = 0; o < kMaxDevices && !taken; ++o) {
                taken = o != d && listed(o) && strcmp(mDev[o].name, cand) == 0;
            }
            if (!taken) {
                strcpy(mDev[d].name, cand);
                return true;
            }
        }
        return false;
    }

    Random mRnd;
    Stored mS;
    Device mDev[kMaxDevices] = {};
    int mOwner = -1, mDriver = -1, mTuner = -1;
    Question mAsk;
    uint8_t mNum       = 0;
    uint32_t mVersion  = 0;
    bool mUnstored     = false;
    int mTries         = 0;
    uint32_t mLockUntil = 0;
};
