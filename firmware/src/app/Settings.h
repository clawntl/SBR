// Persistent settings in NVS (spec §3): the mounting offset stored by `zero`,
// the gyro bias, the tune profiles and the slider limits.
//
// NVS writes stall both cores (spec §8.2 rule 2): callers refuse them unless
// the balance state is Disabled. There is no balance state before Stage 5, so
// the robot is always Disabled until then.
#pragma once

#include "app/ProfileList.h"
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

// Tune profiles (ProfileList.h), one blob in NVS. loadProfiles at start:
// the stored list, or Normal and Safe made from the settings saved before
// there were profiles (firmware before 0.9.15). profiles(): core 0 tasks only.
void loadProfiles();
ProfileList &profiles();
// Writes the list (with the one in use). False on a flash error.
bool storeProfiles();
// The profile in use changed while it balanced: storeProfiles once it's
// Disabled.
void markUnstored();
bool unstored();

// The limits of the sliders (the table's for any never stored), shared by
// every profile. balanceDirty: the settings differ from the profile in use as
// stored, or the limits from theirs.
BalanceLimits loadLimits();
bool saveLimits(const BalanceLimits &l);
bool balanceDirty(const BalanceParams &p, const BalanceLimits &l);

}  // namespace Settings
