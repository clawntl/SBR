// Starts the motors by themselves after power-up (spec §4.3): each driver
// once it has reported ready for a moment, up to kTries times, and never again
// after it has run. START_FOC only: no current until the user presses Resume
// and it takes over upright. Pure C++.
#pragma once

#include "can/DriverLink.h"

class MotorStart {
public:
    static constexpr uint32_t kReadyMs = 2500;  // ready this long, before each try
    static constexpr int kTries        = 3;     // then it's up to Start motors

    // Every supervisor cycle. allowed: motors off, the CAN bus up, no driver
    // updating or measuring its motor. Bit i set: start driver i now.
    uint8_t poll(const DriverLink (&link)[2], bool allowed, uint32_t now)
    {
        uint8_t start = 0;
        for (int i = 0; i < 2; ++i) {
            Node &n = node_[i];
            if (link[i].state == LinkState::Running) n.tries = kTries;
            constexpr uint8_t kBattery = Minifoc::kFlagBatteryLow | Minifoc::kFlagBatteryCritical |
                                         Minifoc::kFlagBatteryMismatch;
            if (!allowed || n.tries >= kTries || !link[i].canStart() || (link[i].flags & kBattery)) {
                n.ready = false;
            } else if (!n.ready) {
                n.ready   = true;
                n.sinceMs = now;
            } else if (now - n.sinceMs >= kReadyMs) {
                n.ready = false;
                ++n.tries;
                start |= 1u << i;
            }
        }
        return start;
    }

private:
    struct Node {
        bool ready       = false;
        uint32_t sinceMs = 0;
        int tries        = 0;
    } node_[2];
};
