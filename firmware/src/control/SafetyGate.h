// Safety gate (spec §7.7): the only path to the CAN current frame. Any
// reason bit forces 0 A on both wheels. Pure C++.
#pragma once

#include <math.h>
#include <stdint.h>

#include "util/Hot.h"

namespace SafetyGate {

enum Reason : uint16_t {
    kNotEnabled   = 1u << 0,   // no Active state and no test command (includes `stop`, BOOT)
    kLeftDriver   = 1u << 1,   // link not Running
    kRightDriver  = 1u << 2,
    kImuStale     = 1u << 3,   // no IMU sample for more than 3 cycles
    kPoseInvalid  = 1u << 4,
    kTilt         = 1u << 5,
    kRingMode     = 1u << 6,   // until Stage 9
    kSideLean     = 1u << 7,
    kBusOff       = 1u << 8,   // or CAN not running
    kBadCommand   = 1u << 9,   // NaN or infinite current
    kRunaway      = 1u << 10,  // wheels far off their speed reference (RunawayCheck)
    kBattery      = 1u << 11,  // battery empty (BatteryGuard)
};

struct Input {
    bool enabled = false;
    bool leftRunning = false, rightRunning = false;
    uint32_t cyclesWithoutImu = 0;
    bool poseValid = false;
    bool ringMode  = false;
    float tiltError = 0.0f;  // rad, wrapped theta - theta_ref
    float lean      = 0.0f;  // rad, lambda
    bool busOk      = false;
    bool runaway    = false;  // RunawayCheck::update()
    bool battery    = false;  // BatteryGuard::cut()
};

struct Limits {
    float tilt = 0.0f, lean = 0.0f;  // rad
};

constexpr uint32_t kMaxCyclesWithoutImu = 3;

SBR_HOT inline uint16_t reasons(const Input &in, const Limits &lim, float iL, float iR)
{
    uint16_t r = 0;
    if (!in.enabled) r |= kNotEnabled;
    if (!in.leftRunning) r |= kLeftDriver;
    if (!in.rightRunning) r |= kRightDriver;
    if (in.cyclesWithoutImu > kMaxCyclesWithoutImu) r |= kImuStale;
    if (!in.poseValid) r |= kPoseInvalid;
    if (!(fabsf(in.tiltError) <= lim.tilt)) r |= kTilt;  // NaN trips too
    if (in.ringMode) r |= kRingMode;
    if (!(fabsf(in.lean) <= lim.lean)) r |= kSideLean;
    if (!in.busOk) r |= kBusOff;
    if (!isfinite(iL) || !isfinite(iR)) r |= kBadCommand;
    if (in.runaway) r |= kRunaway;
    if (in.battery) r |= kBattery;
    return r;
}

// Clamps to +-iMax, or forces 0 A. Returns the reason bits (0: open).
inline uint16_t apply(const Input &in, const Limits &lim, float iMax, float &iL, float &iR)
{
    const uint16_t r = reasons(in, lim, iL, iR);
    if (r != 0) {
        iL = iR = 0.0f;
        return r;
    }
    iL = fminf(fmaxf(iL, -iMax), iMax);
    iR = fminf(fmaxf(iR, -iMax), iMax);
    return 0;
}

// Runaway (spec §7.7, roadmap E-2): in mode W, the wheels turning far faster
// or slower than the speed reference for a while, which balancing on the
// floor never needs: it is falling while it chases, its wheels slip or spin
// free, or it was picked up while balancing. Lifted at 0.8 A a free wheel
// gains 2800 rad/s^2 (spin test: 3470 per A), so it trips about 0.3 s after
// lifting, with the wheels near top speed.
class RunawayCheck {
public:
    // active: Active in mode W. speedError: phi' - speed reference, rad/s of
    // wheel. True: the gate must cut (kRunaway).
    bool update(bool active, float speedError, float limit, float holdS, float dt)
    {
        s_ = active && fabsf(speedError) > limit ? s_ + dt : 0.0f;  // NaN doesn't count: the other checks catch it
        return s_ >= holdS;
    }

private:
    float s_ = 0.0f;
};

}  // namespace SafetyGate
