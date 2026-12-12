#include "app/Settings.h"

#include <Preferences.h>

namespace {
constexpr const char *kNamespace = "sbr";
constexpr const char *kMountPitch = "mountPitch";
BalanceParams gSaved;  // what NVS holds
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
