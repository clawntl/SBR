#include "app/Settings.h"

#include <Preferences.h>
#include <esp_random.h>
#include <math.h>
#include <stdio.h>
#include <string.h>

namespace {
constexpr const char *kNamespace = "sbr";
constexpr const char *kMountPitch = "mountPitch";
BalanceLimits gSavedLimits;  // what NVS holds
ProfileList gProfiles;
uint8_t gStoredBlob[ProfileList::kBlobSize];  // what NVS holds, to skip writing it again
size_t gStoredSize = 0;
bool gUnstored     = false;
constexpr const char *kProfiles = "profiles";
constexpr const char *kTuneRev  = "tuneRev";  // 1: updateRest() has run (0.13.2)
constexpr const char *kOwner    = "owner";
void fillRandom(uint8_t *out, size_t n) { esp_fill_random(out, n); }  // the radio is on: true random
People gPeople(fillRandom);

// NVS keys of a slider's limits: the setting's key and ".lo" or ".hi". Stored
// only where they differ from the defaults.
struct LimitKey {
    char s[16];
    LimitKey(int i, const char *end) { snprintf(s, sizeof(s), "%s%s", kBalanceParams[i].key, end); }
};
bool putLimit(Preferences &p, const LimitKey &k, float v, float def)
{
    if (v != def) return p.putFloat(k.s, v) == sizeof(float);
    return !p.isKey(k.s) || p.remove(k.s);
}
constexpr const char *kGyroBias = "gyroBias";
constexpr const char *kAccelCal = "accelCal";
Vec3 gGyroBias;
bool gHasGyroBias = false;
}  // namespace

float Settings::loadMountPitch()
{
    Preferences p;
    if (!p.begin(kNamespace, true)) return 0.0f;  // read-only; fails if never written
    const float v = p.getFloat(kMountPitch, 0.0f);
    p.end();
    return v;
}

bool Settings::saveMountPitch(float rad)
{
    Preferences p;
    if (!p.begin(kNamespace, false)) return false;
    const bool ok = p.putFloat(kMountPitch, rad) == sizeof(float);
    p.end();
    return ok;
}

Vec3 Settings::loadGyroBias()
{
    Preferences p;
    float b[3];
    if (p.begin(kNamespace, true)) {
        gHasGyroBias = p.getBytes(kGyroBias, b, sizeof(b)) == sizeof(b) && isfinite(b[0] + b[1] + b[2]);
        p.end();
    }
    if (gHasGyroBias) gGyroBias = Vec3(b[0], b[1], b[2]);
    return gGyroBias;
}

bool Settings::saveGyroBias(const Vec3 &v)
{
    const float b[3] = {v.x, v.y, v.z};
    Preferences p;
    if (!p.begin(kNamespace, false)) return false;
    const bool ok = p.putBytes(kGyroBias, b, sizeof(b)) == sizeof(b);
    p.end();
    if (ok) {
        gGyroBias    = v;
        gHasGyroBias = true;
    }
    return ok;
}

bool Settings::hasGyroBias() { return gHasGyroBias; }
Vec3 Settings::gyroBias() { return gGyroBias; }

AccelCal Settings::loadAccelCal()
{
    AccelCal c;
    float v[6];
    Preferences p;
    if (!p.begin(kNamespace, true)) return c;
    const bool ok = p.getBytes(kAccelCal, v, sizeof(v)) == sizeof(v);
    p.end();
    float sum = 0.0f;
    for (float x : v) sum += x;
    if (ok && isfinite(sum)) {
        c.offset = Vec3(v[0], v[1], v[2]);
        c.scale  = Vec3(v[3], v[4], v[5]);
    }
    return c;
}

bool Settings::saveAccelCal(const AccelCal &c)
{
    const float v[6] = {c.offset.x, c.offset.y, c.offset.z, c.scale.x, c.scale.y, c.scale.z};
    Preferences p;
    if (!p.begin(kNamespace, false)) return false;
    const bool ok = p.putBytes(kAccelCal, v, sizeof(v)) == sizeof(v);
    p.end();
    return ok;
}

bool Settings::clearAccelCal()
{
    Preferences p;
    if (!p.begin(kNamespace, false)) return false;
    const bool ok = !p.isKey(kAccelCal) || p.remove(kAccelCal);
    p.end();
    return ok;
}

// The settings as firmware before 0.9.15 saved them, one key each (defaults
// for any never stored): Normal's values the first time.
static BalanceParams loadOldBalance()
{
    BalanceParams b;
    Preferences p;
    if (p.begin(kNamespace, true)) {
        for (int i = 0; i < P_COUNT; ++i) b.set(i, p.getFloat(kBalanceParams[i].key, b.v[i]));
        p.end();
    }
    return b;
}

void Settings::loadProfiles()
{
    static uint8_t blob[ProfileList::kBlobSize + 256];  // room for a blob from firmware with more settings
    size_t n     = 0;
    bool updated = false;
    Preferences p;
    if (p.begin(kNamespace, true)) {
        if (p.isKey(kProfiles)) n = p.getBytes(kProfiles, blob, sizeof(blob));
        updated = p.isKey(kTuneRev);
        p.end();
    }
    if (n > 0 && gProfiles.unpack(blob, n)) {
        gStoredSize = gProfiles.pack(gStoredBlob, sizeof(gStoredBlob));
        if (updated) return;
    } else {
        gProfiles.makeDefaults(loadOldBalance());
        gStoredSize = 0;
    }
    if (!updated && gProfiles.updateRest()) Serial.println("SETTINGS: Normal and Safe: new position gain and balance angle");
    // At start: Disabled, so flash may be written
    if (storeProfiles() && !updated && p.begin(kNamespace, false)) {
        p.putUChar(kTuneRev, 1);
        p.end();
    }
}

ProfileList &Settings::profiles() { return gProfiles; }

bool Settings::storeProfiles()
{
    uint8_t blob[ProfileList::kBlobSize];
    const size_t n = gProfiles.pack(blob, sizeof(blob));
    if (n == 0) return false;
    gUnstored = false;
    if (n == gStoredSize && memcmp(blob, gStoredBlob, n) == 0) return true;
    Preferences p;
    if (!p.begin(kNamespace, false)) return false;
    const bool ok = p.putBytes(kProfiles, blob, n) == n;
    p.end();
    if (ok) {
        memcpy(gStoredBlob, blob, n);
        gStoredSize = n;
    }
    return ok;
}

void Settings::markUnstored() { gUnstored = true; }

void Settings::loadPeople()
{
    static People::Stored s;
    Preferences p;
    if (p.begin(kNamespace, true)) {
        if (p.isKey(kOwner) && p.getBytes(kOwner, &s, sizeof(s)) == sizeof(s)) gPeople.load(s);
        p.end();
    }
}

People &Settings::people() { return gPeople; }

bool Settings::storePeople()
{
    Preferences p;
    if (!p.begin(kNamespace, false)) return false;
    const bool ok = p.putBytes(kOwner, &gPeople.stored(), sizeof(People::Stored)) == sizeof(People::Stored);
    p.end();
    if (ok) gPeople.markStored();
    return ok;
}
bool Settings::unstored() { return gUnstored; }

BalanceLimits Settings::loadLimits()
{
    BalanceLimits l;
    Preferences p;
    if (p.begin(kNamespace, true)) {
        for (int i = 0; i < P_COUNT; ++i) {
            const LimitKey lo(i, ".lo"), hi(i, ".hi");
            l.set(i, p.isKey(lo.s) ? p.getFloat(lo.s, l.lo[i]) : l.lo[i],
                  p.isKey(hi.s) ? p.getFloat(hi.s, l.hi[i]) : l.hi[i]);
        }
        p.end();
    }
    gSavedLimits = l;
    return l;
}

bool Settings::saveLimits(const BalanceLimits &l)
{
    Preferences p;
    if (!p.begin(kNamespace, false)) return false;
    bool ok = true;
    for (int i = 0; i < P_COUNT; ++i) {
        const BalanceParamDef &d = kBalanceParams[i];
        if (l.lo[i] != gSavedLimits.lo[i]) ok = putLimit(p, LimitKey(i, ".lo"), l.lo[i], d.min) && ok;
        if (l.hi[i] != gSavedLimits.hi[i]) ok = putLimit(p, LimitKey(i, ".hi"), l.hi[i], d.max) && ok;
    }
    p.end();
    if (ok) gSavedLimits = l;
    return ok;
}

bool Settings::balanceDirty(const BalanceParams &b, const SpeedCurve &c, const BalanceLimits &l)
{
    if (c != gProfiles.current().c) return true;
    for (int i = 0; i < P_COUNT; ++i) {
        if (b.v[i] != gProfiles.current().p.v[i] || l.lo[i] != gSavedLimits.lo[i] || l.hi[i] != gSavedLimits.hi[i]) return true;
    }
    return false;
}
