// Safety gate (spec §7.7): the only path to the CAN current frame. Any
// reason bit forces 0 A on both wheels. Pure C++.
#pragma once

#include <math.h>
#include <stdint.h>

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
};

struct Limits {
    float tilt = 0.0f, lean = 0.0f;  // rad
};

constexpr uint32_t kMaxCyclesWithoutImu = 3;

inline uint16_t reasons(const Input &in, const Limits &lim, float iL, float iR)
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

}  // namespace SafetyGate
