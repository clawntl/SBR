// Battery guard (spec §7.7, roadmap E-1): warns on a low battery and brings
// the robot to a controlled stop on an empty one, before the pack gives out.
// Pure C++.
//
// The voltage is the mean of the drivers' readings, filtered over 2 s like
// the drivers' own flags, so the short sag when the motors accelerate doesn't
// count. Levels per cell are in util/Battery.h; the drivers' BATTERY_LOW and
// BATTERY_CRITICAL flags count as empty and critical too.
//
//   Ok -> Low       below warn (10 %): a warning on the page
//   Low -> Empty    below empty (the drivers' safe cutoff): it stops driving,
//                   holds still for kStopS, then the gate cuts the motors
//   Empty -> Crit.  below the drivers' absolute minimum: cut at once
//
// Each level clears 0.05 V per cell above its threshold (the drivers' own
// hysteresis). Empty and Critical clear only above warn: a pack at rest
// recovers a little, and that mustn't start it again until it's charged.
#pragma once

#include <math.h>
#include <stdint.h>

#include "util/Battery.h"

enum class BattLevel : uint8_t { None = 0, Ok = 1, Low = 2, Empty = 3, Critical = 4 };

inline const char *battLevelName(BattLevel l)
{
    switch (l) {
        case BattLevel::None:     return "none";
        case BattLevel::Ok:       return "ok";
        case BattLevel::Low:      return "low";
        case BattLevel::Empty:    return "empty";
        case BattLevel::Critical: return "critical";
    }
    return "?";
}

class BatteryGuard {
public:
    static constexpr float kTauS        = 2.0f;   // filter time constant, as the drivers
    static constexpr float kHystPerCell = 0.05f;  // V, as the drivers
    static constexpr float kStopS       = 5.0f;   // holds still this long, then lets go

    // type, cells: the drivers' battery setting (-1, 0: not known yet). volts:
    // mean supply, 0 if no driver reads one. lowFlag, criticalFlag: from
    // either driver. dt in s.
    BattLevel update(int type, int cells, float volts, bool lowFlag, bool criticalFlag, float dt)
    {
        Battery::Levels L;
        if (!Battery::levels(type, L) || cells < 2 || !(volts >= 1.5f * cells)) {
            // Not a battery, not set, or not connected (the drivers' own limit).
            level_ = BattLevel::None;
            filt_  = 0.0f;
            stopS_ = 0.0f;
            return level_;
        }
        filt_ = filt_ <= 0.0f ? volts : filt_ + (volts - filt_) * fminf(1.0f, dt / kTauS);

        const float n = static_cast<float>(cells), h = kHystPerCell * n;
        const float v = filt_;
        const bool crit  = criticalFlag || v < L.critical * n || (level_ == BattLevel::Critical && v < L.critical * n + h);
        const bool empty = crit || lowFlag || v < L.empty * n || (level_ >= BattLevel::Empty && v < L.warn * n + h);
        const bool low   = empty || v < L.warn * n || (level_ >= BattLevel::Low && v < L.warn * n + h);
        level_ = crit ? BattLevel::Critical : empty ? BattLevel::Empty : low ? BattLevel::Low : BattLevel::Ok;
        return level_;
    }

    // Each cycle after update(). True: the gate must cut (kBattery). Active:
    // after kStopS of holding still. Waiting: at once, so it doesn't start.
    // Test currents (wheels off the floor): only when critical.
    bool cut(bool active, bool test, float dt)
    {
        if (level_ == BattLevel::Critical) return true;
        if (level_ != BattLevel::Empty) {
            stopS_ = 0.0f;
            return false;
        }
        if (test) return false;
        if (!active) return true;
        stopS_ += dt;
        return stopS_ >= kStopS;
    }

    // Empty or worse: the drive command is ignored, so it comes to rest.
    bool holdStill() const { return level_ >= BattLevel::Empty; }
    BattLevel level() const { return level_; }
    float volts() const { return filt_; }  // filtered, V; 0 if None
    // Seconds left before it lets go; 0 if not stopping.
    float stopLeft() const { return level_ == BattLevel::Empty && stopS_ > 0.0f ? fmaxf(0.0f, kStopS - stopS_) : 0.0f; }

private:
    BattLevel level_ = BattLevel::None;
    float filt_ = 0.0f, stopS_ = 0.0f;
};
