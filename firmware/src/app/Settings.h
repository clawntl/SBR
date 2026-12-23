// Persistent settings in NVS (spec §3): the mounting offset stored by `zero`,
// the gyro bias, the accelerometer calibration, the tune profiles, the slider limits and who owns the robot.
//
// NVS writes stall both cores (spec §8.2 rule 2): callers refuse them unless
// the balance state is Disabled. There is no balance state before Stage 5, so
// the robot is always Disabled until then.
#pragma once

#include "app/People.h"
#include "app/ProfileList.h"
#include "control/BalanceParams.h"
#include "est/AccelCal.h"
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

// Accelerometer calibration from `accelcal fit`, sensor axes (none stored:
// offset 0, scale 1). clearAccelCal removes it.
AccelCal loadAccelCal();
bool saveAccelCal(const AccelCal &c);
bool clearAccelCal();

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
bool balanceDirty(const BalanceParams &p, const SpeedCurve &c, const BalanceLimits &l);

// Several people (People.h): the owner password and the remembered devices,
// one blob in NVS ("owner"). people(): the HTTP server task only (and the
// console's `owner reset`, through WebInterface). storePeople: once Disabled.
void loadPeople();
People &people();
bool storePeople();

}  // namespace Settings
