#include "app/Settings.h"

#include <Preferences.h>
#include <math.h>

namespace {
constexpr const char *kNamespace = "sbr";
constexpr const char *kMountPitch = "mountPitch";
BalanceParams gSaved;  // what NVS holds
constexpr const char *kGyroBias = "gyroBias";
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

BalanceParams Settings::loadBalance()
{
    BalanceParams b;
    Preferences p;
    if (p.begin(kNamespace, true)) {
        for (int i = 0; i < P_COUNT; ++i) b.set(i, p.getFloat(kBalanceParams[i].key, b.v[i]));
        p.end();
    }
    gSaved = b;
    return b;
}

bool Settings::saveBalance(const BalanceParams &b)
{
    Preferences p;
    if (!p.begin(kNamespace, false)) return false;
    bool ok = true;
    for (int i = 0; i < P_COUNT; ++i) {
        if (p.isKey(kBalanceParams[i].key) && b.v[i] == gSaved.v[i]) continue;
        ok = p.putFloat(kBalanceParams[i].key, b.v[i]) == sizeof(float) && ok;
    }
    p.end();
    if (ok) gSaved = b;
    return ok;
}

bool Settings::balanceDirty(const BalanceParams &b)
{
    for (int i = 0; i < P_COUNT; ++i) {
        if (b.v[i] != gSaved.v[i]) return true;
    }
    return false;
}
