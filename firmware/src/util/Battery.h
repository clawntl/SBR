// Rough charge of a Li-ion pack from its voltage (typical 18650 at a light
// load). Only a display: nothing stops the robot on it.
#pragma once

inline int liIonPercent(float cellV)
{
    static const struct { float v; int pct; } kTable[] = {
        {3.20f, 0}, {3.40f, 5}, {3.50f, 10}, {3.60f, 22}, {3.70f, 40},
        {3.80f, 56}, {3.90f, 68}, {4.00f, 80}, {4.10f, 92}, {4.18f, 100},
    };
    constexpr int n = sizeof(kTable) / sizeof(kTable[0]);
    if (cellV <= kTable[0].v) return 0;
    for (int i = 1; i < n; ++i) {
        if (cellV >= kTable[i].v) continue;
        const float f = (cellV - kTable[i - 1].v) / (kTable[i].v - kTable[i - 1].v);
        return static_cast<int>(kTable[i - 1].pct + f * (kTable[i].pct - kTable[i - 1].pct) + 0.5f);
    }
    return 100;
}
