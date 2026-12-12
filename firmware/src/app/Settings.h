// Persistent settings in NVS (spec §3). Stage 3: only the mounting offset
// stored by `zero`. Plain key-value get/set/save comes in Stage 5.
//
// NVS writes stall both cores (spec §8.2 rule 2): callers refuse them unless
// the balance state is Disabled. There is no balance state before Stage 5, so
// the robot is always Disabled until then.
#pragma once

#include "control/BalanceParams.h"
#include "est/Vec3.h"

namespace Settings {

// Mounting offset about body y, rad (0 if never stored).
float loadMountPitch();
bool saveMountPitch(float rad);

// Gyro bias from the last zeroing, rad/s, before the mounting offset (0 if
// never stored). hasGyroBias, gyroBias: what is stored, without a flash read.
Vec3 loadGyroBias();
bool saveGyroBias(const Vec3 &b);
bool hasGyroBias();
Vec3 gyroBias();

// Balance settings (defaults for any never stored) and the limits of their
// sliders. balanceDirty: either differs from what is stored.
BalanceParams loadBalance();
BalanceLimits loadLimits();
bool saveBalance(const BalanceParams &p, const BalanceLimits &l);
bool balanceDirty(const BalanceParams &p, const BalanceLimits &l);

}  // namespace Settings
