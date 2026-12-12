// Link to one MiniFOC driver (spec §4.3): state from its status frames and
// replies, latest telemetry. Owned by the control task. Pure C++.
#pragma once

#include "can/DriverConfig.h"
#include "can/MinifocProtocol.h"

enum class LinkState : uint8_t { Offline, Idle, Starting, Running, Fault };

inline const char *linkStateName(LinkState s)
{
    switch (s) {
        case LinkState::Offline:  return "Offline";
        case LinkState::Idle:     return "Idle";
        case LinkState::Starting: return "Starting";
        case LinkState::Running:  return "Running";
        case LinkState::Fault:    return "Fault";
    }
    return "?";
}

struct DriverLink {
    static constexpr uint32_t kOfflineMs      = 300;
    // START_FOC blocks the driver (no status frames): about 3 s on a MiniFOC
    // Mk2 with a stored alignment, up to ~7 s without.
    static constexpr uint32_t kStartTimeoutMs = 10000;
    // Still reporting IDLE this long after the command: it never took it.
    static constexpr uint32_t kStartLostMs    = 1000;
    static constexpr float kVelocityIntervalMs = 1.0f;

    uint8_t node       = 0;
    LinkState state    = LinkState::Offline;
    uint32_t startedMs = 0;
    uint32_t statusMs  = 0;
    uint32_t statusCount = 0, velocityCount = 0;

    float velocity = 0.0f;  // rad/s, shaft
    float iq       = 0.0f;  // A, measured
    float id       = 0.0f;  // A, measured

    uint8_t driverState = 0, flags = 0;
    uint16_t supplyMv   = 0;
    int16_t inputMa     = INT16_MIN;  // INT16_MIN: not measured

    bool intervalOk = false;  // the 1 ms velocity interval has been confirmed
    bool infoOk     = false;
    uint8_t protocol = 0, fw[3] = {}, imageKb = 0, bootloader = 0;  // bootloader version, 0: none

    uint8_t lastError   = 0;  // last ERR_* code
    uint32_t errorCount = 0, nackCount = 0;
    uint8_t lastNack    = 0;
    DriverConfig cfg;

    void onFrame(const uint8_t *d, uint8_t len, uint32_t now)
    {
        using namespace Minifoc;
        if (len == 0) return;
        switch (d[0]) {
            case kVelocity:
                if (len < 5) return;
                velocity = getF32(&d[1]);
                if (!isfinite(velocity)) velocity = 0.0f;
                if (len >= 8) {
                    iq = getI16(&d[5]) * 1e-3f;
                    id = static_cast<int8_t>(d[7]) * 16e-3f;
                }
                ++velocityCount;
                break;
            case kStatus:
                if (len < 5) return;
                onStatus(d, len, now);
                break;
            case kStartFoc:
                if (len < 5 || state == LinkState::Offline) return;
                state = getF32(&d[1]) == 1.0f ? LinkState::Running : LinkState::Fault;
                statusMs = now;  // it was blocked: give it time for a status frame
                break;
            case kGetInfo:
                if (len < 5) return;
                protocol = d[1];
                fw[0] = d[2]; fw[1] = d[3]; fw[2] = d[4];
                imageKb    = len >= 6 ? d[5] : 0;
                bootloader = len >= 7 ? d[6] : 0;
                infoOk = true;
                break;
            case kSetParam:
                cfg.onFrame(d, len);
                if (len < 7 || d[1] != kParamVelocityIntervalMs) return;
                intervalOk = d[2] == 0 && getF32(&d[3]) == kVelocityIntervalMs;
                break;
            case kSave:
            case kReboot:
                cfg.onFrame(d, len);
                if (len >= 2 && d[1] == 0) goOffline();  // it restarts now: read everything again
                break;
            case kNack:
                ++nackCount;
                lastNack = len > 1 ? d[1] : 0;
                break;
            case kError:
                ++errorCount;
                if (len >= 5) lastError = static_cast<uint8_t>(getF32(&d[1]));
                break;
            default:
                cfg.onFrame(d, len);
                break;
        }
    }

    void poll(uint32_t now)
    {
        if (state == LinkState::Starting) {
            if (now - startedMs > kStartTimeoutMs) state = LinkState::Fault;
        } else if (state != LinkState::Offline && now - statusMs > kOfflineMs) {
            goOffline();
        }
        if (state == LinkState::Offline && now - statusMs > kOfflineMs) driverState = 0;
    }

    // In its CAN bootloader, waiting for firmware (Offline for driving).
    bool inBootloader() const
    {
        return state == LinkState::Offline && driverState == Minifoc::kStateBootloader;
    }

    bool canStart() const { return state == LinkState::Idle || state == LinkState::Fault; }
    void onStartSent(uint32_t now)
    {
        state     = LinkState::Starting;
        startedMs = now;
    }

private:
    void goOffline()
    {
        state      = LinkState::Offline;
        velocity   = 0.0f;
        iq = id    = 0.0f;
        intervalOk = false;
        infoOk     = false;
        cfg.clear();
    }

    void onStatus(const uint8_t *d, uint8_t len, uint32_t now)
    {
        using namespace Minifoc;
        driverState = d[1];
        flags       = d[2];
        supplyMv    = getU16(&d[3]);
        inputMa     = len >= 7 ? getI16(&d[5]) : INT16_MIN;
        statusMs    = now;
        ++statusCount;

        LinkState reported;
        switch (driverState) {
            case kStateIdle:    reported = LinkState::Idle; break;
            case kStateRunning: reported = LinkState::Running; break;
            case kStateFault:   reported = LinkState::Fault; break;
            default:            goOffline(); return;  // bootloader or unknown
        }
        if (state == LinkState::Starting && reported != LinkState::Running) {
            // Sent before it handled the command, unless it goes on.
            if (now - startedMs <= kStartLostMs) return;
        }
        // Running -> Idle: the driver was reset, so its velocity interval is
        // back to the default.
        if (state == LinkState::Running && reported == LinkState::Idle) {
            intervalOk = false;
            velocity   = 0.0f;
            iq = id    = 0.0f;
        }
        state = reported;
    }
};
