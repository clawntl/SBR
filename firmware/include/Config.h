// Compile-time constants and version identity (spec §3).
#pragma once

#define FW_NAME    "SBR controller"
#define FW_VERSION "0.17.1"
#define FW_STAGE   8

// The git revision (FW_GIT_REV) is in BuildInfo.h, written by
// scripts/build_info.py. No build date or time anywhere in the image, so the
// same commit builds the same binary (Stage 0 acceptance).

// Pinned toolchain (platformio.ini). Printed in the banner; the build checks
// the core version so a platform change can't slip in unnoticed.
#define FW_PLATFORM "pioarduino 61.04.00"
#define FW_EXPECT_ARDUINO_MAJOR 4
#define FW_EXPECT_ARDUINO_MINOR 0
#define FW_EXPECT_ARDUINO_PATCH 0

#ifdef __cplusplus
#include "util/AxisMap.h"

// Sensor-to-body axis map R_sb (spec §5.3): v_body = R_sb * v_sensor.
// Body frame: x forward, y along the axle to the left, z up.
// Row i is the sensor axis that is body axis i, exactly as IMU-Visualiser's
// remap: "X = -Y" -> row 0 = {0, -1, 0}.
// Stage 3 on the robot (2026-11-25): tilting forward read negative and the
// side lean was reversed, so the board is rotated 180 deg about z.
constexpr AxisMatrix kRsb = {
    {-1, 0, 0},
    {0, -1, 0},
    {0, 0, 1},
};
static_assert(isProperAxisMap(kRsb), "kRsb must be a signed permutation with det +1");
#endif

#ifdef __cplusplus
// Geometry from the user's CAD (spec §7.1, §12); ring corrected 2026-12-10.
// Rings: ellipses, 156.0 mm tall (body z) x 140.4 mm wide (body x) when upright.
constexpr float kRingHalfWidthM    = 0.0702f;  // ellipse semi-axis along body x
constexpr float kRingHalfHeightM   = 0.078f;   // ellipse semi-axis along body z
// A circle about the axle is cut out of the rings to clear the wheels.
constexpr float kRingCutDiameterM  = 0.066f;
// Flats (cad/STEP Files/Roll Ring.step, 2026-12-10): on each side of the bottom, a flat on the
// floor line at 25 deg tilt, tangent to the tyre, so the robot rests at 25 deg
// on flat and tyre together. R3 fillet into the cut, R25 blend into the
// ellipse (which takes over beyond ~49.3 deg). The flats remove the old cut
// corners: the wheels touch for |theta| < 25 deg.
constexpr float kRingFlatAngleDeg     = 25.0f;
constexpr float kRingFlatFromAxleM    = 0.029f;
constexpr float kRingFlatInnerFilletM = 0.003f;
constexpr float kRingFlatOuterFilletM = 0.025f;
constexpr float kWheelRadiusM      = 0.029f;   // r_w (58 mm diameter, approximate)
constexpr float kTrackM            = 0.090f;   // b, tyre centre to tyre centre (measured 2026-12-17)
constexpr float kAxleToRingCentreM = 0.048f;   // d_c, along body +z (ring centre above the axle)
// r_imu: IMU position from the axle centre, body axes (x fwd, y left, z up), m.
// Centred, 56.5 mm above the axle (8.5 mm above the ring centre).
constexpr float kImuPosM[3]        = {0.0f, 0.0f, 0.0565f};
// The firmware solves the wheels-touch limit at start-up and reports it if
// they never touch (spec §7.1).
constexpr float kModeHysteresisDeg = 2.0f;   // contact-mode hysteresis (spec §7.1)

// Gravity filter (spec §6.1). k_i tuned in Stage 3: the spec's starting 0.01
// learns a gyro bias with tau ~ 100 s and fails the §6.3 bias test.
constexpr float kFilterKp            = 1.0f;    // rad/s
constexpr float kFilterKi            = 0.1f;    // rad/s^2
constexpr float kFilterAlphaCutoffHz = 40.0f;   // angular-acceleration low-pass

// Drivers (spec §4.2) and limits (§7.5, §7.7).
constexpr uint8_t kNodeLeft          = 1;   // odd node, then the next one: one current frame
constexpr uint8_t kNodeRight         = 2;
static_assert(kNodeLeft % 2 == 1 && kNodeRight == kNodeLeft + 1, "both nodes share one 0x010 frame");
constexpr float kTestCurrentMaxA     = 0.5f;  // `cur`
constexpr uint32_t kTestCurrentMs    = 2000;  // `cur` goes to 0 A without a repeat
constexpr float kTiltCutoutDeg       = 25.0f;
constexpr float kSideCutoutDeg       = 30.0f;
// Runaway cut-out (spec §7.7): wheel speed this far from its reference for
// this long. 60 rad/s is 1.7 m/s with these wheels: above any push it can
// still recover from, well below the free top speed (about 138 rad/s).
constexpr float kRunawayRadS         = 60.0f;
constexpr float kRunawayS            = 0.3f;
// Wheels losing their grip (est/GroundSpeed.h, spec §6.2). Recorded on carpet
// 2026-12-23: with grip the wheels and the gyro agree within 4 rad/s, 7 in the
// fastest turns; a slipping wheel was 39 off.
constexpr float kSlipRadS            = 6.0f;
// Below kSpeedCrossoverHz the speed follows the wheels, above it the
// accelerometer. At most kWheelPull of their difference counts. Both chosen in
// simulation over random rugs and bumps (1 to 3 Hz and 0.15 to 0.6 did alike).
constexpr float kSpeedCrossoverHz    = 2.0f;
constexpr float kWheelPull           = 0.3f;   // m/s
// Gyro bias about the vertical (heading drift), learned at rest: no rotation
// above kRestRate for kRestS. Tight enough that holding it by hand doesn't count.
constexpr float kRestRate            = 0.02f;  // rad/s (1.1 deg/s)
constexpr float kRestS               = 2.0f;
constexpr float kTurnBiasGain        = 0.5f;   // 1/s
constexpr float kAccelRefCutoffHz    = 20.0f;  // low-pass on the differentiated wheel speed
#endif
