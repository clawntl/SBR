// Live-tunable balance settings (spec §7.2, §7.5, §7.6). The gains are per
// wheel and positive: bigger is stronger.
//   i = tilt*(theta - trim) + rate*theta' + speed*phi' + pos*(phi - phi_ref)
// Defaults: balance gains from tools/model/design.py (spin test, CAD geometry,
// body mass ESTIMATED at 0.6 kg); heading and driving settings tuned by the user
// on the robot without its battery, 2026-12-12. Position gain and balance angle
// (0.069 and 0 before 0.13.2): from the Stage 8 pushes of 2026-12-23 and a
// simulation, so that friction leaves it nearer its target after a push.
#pragma once

#include <string.h>

enum BalanceParam { P_TILT, P_RATE, P_SPEED, P_POS, P_TRIM, P_IMAX, P_YAWRATE, P_HEADING, P_ENGAGE, P_VMAX, P_ACCEL, P_TURNMAX, P_BRAKE, P_COUNT };

struct BalanceParamDef {
    const char *key, *label, *group;
    float min, max, step, def;   // min, max: the slider's default limits
    float hardMin, hardMax;      // how far the user can move those limits
    const char *help;
};

constexpr BalanceParamDef kBalanceParams[P_COUNT] = {
    {"kTilt", "Tilt gain (A/rad)", "Balance", 0, 20, 0.1f, 6.5f, 0, 100,
     "Stiffness. Too low: falls over slowly. Too high: fast shaking."},
    {"kRate", "Tilt rate gain (A per rad/s)", "Balance", 0, 1.5f, 0.01f, 0.5f, 0, 10,
     "Damping. Too low: rocks with growing swings. Too high: buzzes."},
    {"kSpeed", "Wheel speed gain (A per rad/s)", "Balance", 0, 0.3f, 0.001f, 0.06f, 0, 3,
     "Stops it running away. Too low: drifts off. Too high: slow rocking."},
    {"kPos", "Position gain (A/rad of wheel)", "Balance", 0, 0.3f, 0.001f, 0.12f, 0, 3,
     "Pulls it back to where it started. 0 while tuning the others."},
    {"trim", "Balance angle (deg)", "Balance", -8, 8, 0.05f, 0.35f, -20, 20,
     "Tilt at which it stands still. If it always creeps forwards, lower it; backwards, raise it."},
    {"iMax", "Current limit per wheel (A)", "Limits", 0.1f, 2.0f, 0.05f, 0.8f, 0.1f, 2.0f, "Start at 0.8 A."},
    {"kYawRate", "Turn damping (A per rad/s)", "Heading", 0, 0.3f, 0.005f, 0.15f, 0, 3, "Resists spinning round."},
    {"kHeading", "Heading gain (A/rad)", "Heading", 0, 1.0f, 0.01f, 0.79f, 0, 10,
     "Holds the heading. The gyro's drift turns the robot slowly while this is on."},
    {"engage", "Start window (deg)", "Limits", 1, 10, 0.5f, 5.0f, 0.5f, 20,
     "Starts balancing once held this close to the balance angle for 0.3 s."},
    {"vMax", "Top speed (m/s)", "Driving", 0, 1.5f, 0.05f, 0.95f, 0, 5, "Speed at full joystick."},
    {"accel", "Acceleration (m/s^2)", "Driving", 0.1f, 1.5f, 0.05f, 1.1f, 0.1f, 3,
     "How fast it speeds up. It leans about 10 deg per m/s^2 to do it."},
    {"turnMax", "Turn rate (deg/s)", "Driving", 0, 360, 5, 90, 0, 1080,
     "Turn rate at full joystick. If it turns weakly, raise Turn damping; for exact turns, raise Heading gain."},
    // Last, so profiles stored before 0.14.0 still read right (ProfileList.h). At most 2: it leans
    // back about 10 deg per m/s^2, and the motors cut out at 25.
    {"brake", "Braking (m/s^2)", "Driving", 0.1f, 2.0f, 0.05f, 1.5f, 0.1f, 2.0f,
     "How fast it slows down. Higher stops shorter, but it surges forwards a little first, to lean back."},
};

inline int findBalanceParam(const char *key)
{
    for (int i = 0; i < P_COUNT; ++i) {
        if (strcmp(key, kBalanceParams[i].key) == 0) return i;
    }
    return -1;
}

struct BalanceParams {
    float v[P_COUNT];
    BalanceParams()
    {
        for (int i = 0; i < P_COUNT; ++i) v[i] = kBalanceParams[i].def;
    }
    // Clamped to the hard range; NaN is ignored. The user's slider limits are
    // applied before (ControlTask::setParam).
    void set(int i, float x)
    {
        if (i < 0 || i >= P_COUNT || !(x == x)) return;
        const BalanceParamDef &d = kBalanceParams[i];
        v[i] = x < d.hardMin ? d.hardMin : x > d.hardMax ? d.hardMax : x;
    }
};

// The slider limits: the table's, unless the user moved them.
struct BalanceLimits {
    float lo[P_COUNT], hi[P_COUNT];
    BalanceLimits()
    {
        for (int i = 0; i < P_COUNT; ++i) {
            lo[i] = kBalanceParams[i].min;
            hi[i] = kBalanceParams[i].max;
        }
    }
    // Both within the hard range and at least a step apart, or refused.
    bool set(int i, float l, float h)
    {
        if (i < 0 || i >= P_COUNT) return false;
        const BalanceParamDef &d = kBalanceParams[i];
        if (!(l >= d.hardMin && h <= d.hardMax && h - l >= d.step * 0.99f)) return false;  // NaN too
        lo[i] = l;
        hi[i] = h;
        return true;
    }
    float clamp(int i, float x) const { return x < lo[i] ? lo[i] : x > hi[i] ? hi[i] : x; }
};
