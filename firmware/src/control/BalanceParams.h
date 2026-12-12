// Live-tunable balance settings (spec §7.2, §7.5, §7.6). The gains are per
// wheel and positive: bigger is stronger.
//   i = tilt*(theta - trim) + rate*theta' + speed*phi' + pos*(phi - phi_ref)
// Defaults: balance gains from tools/model/design.py (spin test, CAD geometry,
// body mass ESTIMATED at 0.6 kg); position, heading and driving settings tuned
// by the user on the robot without its battery, 2026-12-12.
#pragma once

#include <string.h>

enum BalanceParam { P_TILT, P_RATE, P_SPEED, P_POS, P_TRIM, P_IMAX, P_YAWRATE, P_HEADING, P_ENGAGE, P_VMAX, P_ACCEL, P_TURNMAX, P_COUNT };

struct BalanceParamDef {
    const char *key, *label, *group;
    float min, max, step, def;
    const char *help;
};

constexpr BalanceParamDef kBalanceParams[P_COUNT] = {
    {"kTilt", "Tilt gain (A/rad)", "Balance", 0, 20, 0.1f, 6.5f,
     "Stiffness. Too low: falls over slowly. Too high: fast shaking."},
    {"kRate", "Tilt rate gain (A per rad/s)", "Balance", 0, 1.5f, 0.01f, 0.5f,
     "Damping. Too low: rocks with growing swings. Too high: buzzes."},
    {"kSpeed", "Wheel speed gain (A per rad/s)", "Balance", 0, 0.3f, 0.001f, 0.06f,
     "Stops it running away. Too low: drifts off. Too high: slow rocking."},
    {"kPos", "Position gain (A/rad of wheel)", "Balance", 0, 0.3f, 0.001f, 0.069f,
     "Pulls it back to where it started. 0 while tuning the others."},
    {"trim", "Balance angle (deg)", "Balance", -8, 8, 0.05f, 0.0f,
     "Tilt at which it stands still. If it always creeps forwards, lower it; backwards, raise it."},
    {"iMax", "Current limit per wheel (A)", "Limits", 0.1f, 2.0f, 0.05f, 0.8f, "Start at 0.8 A."},
    {"kYawRate", "Turn damping (A per rad/s)", "Heading", 0, 0.3f, 0.005f, 0.15f, "Resists spinning round."},
    {"kHeading", "Heading gain (A/rad)", "Heading", 0, 1.0f, 0.01f, 0.79f,
     "Holds the heading. The gyro's drift turns the robot slowly while this is on."},
    {"engage", "Start window (deg)", "Limits", 1, 10, 0.5f, 5.0f,
     "Starts balancing once held this close to the balance angle for 0.3 s."},
    {"vMax", "Top speed (m/s)", "Driving", 0, 1.5f, 0.05f, 0.95f, "Speed at full joystick."},
    {"accel", "Acceleration (m/s^2)", "Driving", 0.1f, 1.5f, 0.05f, 1.1f,
     "How fast the speed changes. It leans about 10 deg per m/s^2 to do it."},
    {"turnMax", "Turn rate (deg/s)", "Driving", 0, 360, 5, 90,
     "Turn rate at full joystick. If it turns weakly, raise Turn damping; for exact turns, raise Heading gain."},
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
    // Clamped to the range; NaN is ignored.
    void set(int i, float x)
    {
        if (i < 0 || i >= P_COUNT || !(x == x)) return;
        const BalanceParamDef &d = kBalanceParams[i];
        v[i] = x < d.min ? d.min : x > d.max ? d.max : x;
    }
};
