// Moves balance settings to new values smoothly (spec §8.1, Tune profiles): a
// profile switch, Revert or factory defaults while it balances would
// otherwise step every gain at once. A slider still applies at once.
//
// target: what the settings are (shown on the page, saved); live: what the
// controller uses, the same except while a blend runs. Pure: no Arduino.
#pragma once

#include <stdint.h>

#include "control/BalanceParams.h"

struct ParamBlend {
    static constexpr uint32_t kMs = 500;

    float from[P_COUNT]      = {};
    uint32_t startMs[P_COUNT] = {};
    uint32_t active          = 0;  // bit per setting being blended

    // At once: the target and the live value.
    void set(BalanceParams &target, BalanceParams &live, int i, float v)
    {
        if (i < 0 || i >= P_COUNT) return;
        target.set(i, v);
        live.v[i] = target.v[i];
        active &= ~(1u << i);
    }

    // Over kMs, from where the live value is now.
    void start(BalanceParams &target, const BalanceParams &live, int i, float v, uint32_t nowMs)
    {
        if (i < 0 || i >= P_COUNT) return;
        target.set(i, v);
        if (target.v[i] == live.v[i]) {
            active &= ~(1u << i);
            return;
        }
        from[i]    = live.v[i];
        startMs[i] = nowMs;
        active |= 1u << i;
    }

    // Once per control cycle. Smoothstep (3t^2 - 2t^3): no jump in the rate of
    // change at either end.
    void step(const BalanceParams &target, BalanceParams &live, uint32_t nowMs)
    {
        if (active == 0) return;
        for (int i = 0; i < P_COUNT; ++i) {
            if (!(active & (1u << i))) continue;
            const float t = static_cast<float>(nowMs - startMs[i]) / static_cast<float>(kMs);
            if (t >= 1.0f) {
                live.v[i] = target.v[i];
                active &= ~(1u << i);
                continue;
            }
            const float s = t * t * (3.0f - 2.0f * t);
            live.v[i]     = from[i] + (target.v[i] - from[i]) * s;
        }
    }
};
