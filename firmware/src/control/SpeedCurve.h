// The speed curve (spec §7.4, W-30; user, 2026-12-23): when the asked speed
// changes, the lean goes first and the speed target follows along this curve
// over t seconds. The same curves as the joystick axes on the page
// (web/src/lib/curve.ts), without a deadzone: an expo, or up to 8 points.
//
// S(u), u and S from 0 to 1, is the share of a speed change the target has
// made after u*t seconds. In the control cycle that is a weighted sum of the
// ramp's last n values (Balance::drive), with weights S((k+1)/n) - S(k/n).
// Pure C++.
#pragma once

#include <math.h>
#include <stdint.h>
#include <string.h>

struct SpeedCurve {
    static constexpr int kMaxPoints   = 8;
    static constexpr int kMinTime     = 5, kMaxTime = 60;  // x 10 ms
    static constexpr float kRateHz    = 960.0f;            // control cycles per second
    static constexpr int kMaxTaps     = 576;               // kMaxTime at kRateHz

    // Bytes, so it is stored as it is (ProfileList.h).
    uint8_t on    = 1;
    uint8_t time  = 20;  // x 10 ms
    uint8_t expo  = 50;  // percent: S = u^(1 + expo/50)
    uint8_t adv   = 0;   // the points are used, not the expo
    uint8_t count = 0;
    uint8_t pts[kMaxPoints][2] = {};  // percent of the time and of the change; the last 100, 100

    bool operator==(const SpeedCurve &o) const
    {
        return on == o.on && time == o.time && expo == o.expo && adv == o.adv && count == o.count &&
               memcmp(pts, o.pts, 2 * count) == 0;
    }
    bool operator!=(const SpeedCurve &o) const { return !(*this == o); }

    // In range, and the points in order, never downwards, ending at 100, 100
    // (or the robot would never reach the speed asked for).
    bool valid() const
    {
        if (on > 1 || adv > 1 || time < kMinTime || time > kMaxTime || expo > 100 || count > kMaxPoints) return false;
        if (count == 0) return adv == 0;
        int x = 0, y = 0;
        for (int i = 0; i < count; ++i) {
            if (pts[i][0] <= x || pts[i][1] < y) return false;
            x = pts[i][0];
            y = pts[i][1];
        }
        return x == 100 && y == 100;
    }

    float at(float u) const
    {
        if (!(u > 0.0f)) return 0.0f;
        if (u >= 1.0f) return 1.0f;
        return adv && count > 0 ? through(100.0f * u) / 100.0f : powf(u, 1.0f + expo / 50.0f);
    }

    // The weights, newest value first; returns how many. Off: 1 (no curve).
    int weights(float w[kMaxTaps]) const
    {
        int n = on ? static_cast<int>(lroundf(time * 0.01f * kRateHz)) : 1;
        n     = n < 1 ? 1 : n > kMaxTaps ? kMaxTaps : n;
        float before = 0.0f;
        for (int k = 0; k < n; ++k) {
            const float s = at(static_cast<float>(k + 1) / static_cast<float>(n));
            w[k]          = s - before;
            before        = s;
        }
        return n;
    }

private:
    // A smooth curve through 0, 0 and the points that never overshoots them
    // (monotone cubic; through() in curve.ts).
    float through(float u) const
    {
        const int n   = count;
        const auto X  = [&](int i) { return i ? static_cast<float>(pts[i - 1][0]) : 0.0f; };
        const auto Y  = [&](int i) { return i ? static_cast<float>(pts[i - 1][1]) : 0.0f; };
        const auto up = [&](int i) { return (Y(i + 1) - Y(i)) / (X(i + 1) - X(i)); };  // slope after point i
        const auto m  = [&](int i) {
            if (i == 0) return up(0);
            if (i == n) return up(n - 1);
            const float a = up(i - 1), b = up(i);
            return a * b <= 0.0f ? 0.0f : 2.0f * a * b / (a + b);
        };
        int i = 0;
        while (i < n - 1 && u > X(i + 1)) ++i;
        const float w = X(i + 1) - X(i), t = (u - X(i)) / w, r = 1.0f - t;
        return Y(i) * (1 + 2 * t) * r * r + m(i) * w * t * r * r + Y(i + 1) * t * t * (3 - 2 * t) - m(i + 1) * w * t * t * r;
    }
};
