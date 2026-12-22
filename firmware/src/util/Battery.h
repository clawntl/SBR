// Rough charge of a battery pack from its voltage at a light load, for the
// chemistries the drivers know (PARAM_BATTERY_TYPE, spec §4.2). 0 % is the
// driver's safe cutoff. The battery guard (control/BatteryGuard.h) stops the
// robot on the per-cell levels below.
#pragma once

namespace Battery {

enum Type { LiPo = 0, LiHv = 1, LiIon = 2, DcSupply = 3, NotSet = 4 };

// Per cell, V (spec §7.7). warn: 10 % on the table in percent(). empty: the
// drivers' safe cutoff (their BATTERY_LOW flag). critical: their absolute
// minimum (BATTERY_CRITICAL). BLDC-Driver docs/can-protocol.md, "Battery".
struct Levels {
    float warn, empty, critical;
};

// False if it isn't a battery the drivers know (DC supply, not set).
inline bool levels(int type, Levels &out)
{
    static const Levels kLevels[] = {
        {3.65f, 3.30f, 3.00f},  // LiPo
        {3.65f, 3.30f, 3.00f},  // LiHV
        {3.40f, 3.00f, 2.50f},  // Li-ion
    };
    if (type < LiPo || type > LiIon) return false;
    out = kLevels[type];
    return true;
}

// Percent, or -1 if it isn't a battery or isn't connected.
inline int percent(int type, int cells, float volts)
{
    static const struct { float v[8]; } kCell[] = {
        //  0     5     10     25     45     65     85    100 %
        {{3.30f, 3.55f, 3.65f, 3.73f, 3.80f, 3.90f, 4.06f, 4.18f}},  // LiPo
        {{3.30f, 3.55f, 3.65f, 3.73f, 3.82f, 3.95f, 4.16f, 4.33f}},  // LiHV
        {{3.00f, 3.25f, 3.40f, 3.60f, 3.72f, 3.87f, 4.04f, 4.18f}},  // Li-ion
    };
    static const int kPercent[8] = {0, 5, 10, 25, 45, 65, 85, 100};
    if (type < LiPo || type > LiIon || cells < 2) return -1;
    const float v = volts / cells;
    if (v < 1.5f) return -1;  // the drivers' own "not connected" limit
    const float *t = kCell[type].v;
    if (v <= t[0]) return 0;
    for (int i = 1; i < 8; ++i) {
        if (v < t[i]) {
            return static_cast<int>(kPercent[i - 1] + (v - t[i - 1]) / (t[i] - t[i - 1]) *
                                                          (kPercent[i] - kPercent[i - 1]) + 0.5f);
        }
    }
    return 100;
}

}  // namespace Battery
