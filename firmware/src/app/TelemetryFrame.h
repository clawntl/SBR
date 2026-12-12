// Binary telemetry (spec §8.4): 0xA5 0x5A, u8 length, u8 type, payload,
// CRC-16/CCITT (init 0xFFFF, over length, type and payload; little-endian).
// Payload values are little-endian. Keep tools/telemetry.py in step.
#pragma once

#include <stddef.h>
#include <stdint.h>
#include <string.h>

// Type 1: one control cycle.
struct __attribute__((packed)) ControlSample {
    uint32_t tUs;
    float theta, thetaDot, lambda, psi, psiDot;  // rad, rad/s
    float phi, phiDot;                           // wheel angle and speed, world
    float velL, velR;                            // shaft velocities, rad/s
    float thetaRef, phiRef;
    float thetaSflp;
    int16_t iCmdL, iCmdR, iqL, iqR;              // mA
    uint16_t gate;                               // SafetyGate::Reason bits
    uint8_t state, mode;                         // RunState, 0 wheel / 1 ring
    uint16_t cycleUs, latencyUs;                 // cycle time; INT1 -> current frame queued
};
static_assert(sizeof(ControlSample) == 68, "update tools/telemetry.py");

inline uint16_t crc16Ccitt(const uint8_t *p, size_t n, uint16_t crc = 0xFFFF)
{
    while (n--) {
        crc ^= static_cast<uint16_t>(*p++) << 8;
        for (int i = 0; i < 8; ++i) {
            crc = static_cast<uint16_t>((crc & 0x8000) ? (crc << 1) ^ 0x1021 : crc << 1);
        }
    }
    return crc;
}

constexpr size_t kSampleFrameBytes = 4 + sizeof(ControlSample) + 2;

inline void encodeSample(const ControlSample &s, uint8_t out[kSampleFrameBytes])
{
    out[0] = 0xA5;
    out[1] = 0x5A;
    out[2] = sizeof(ControlSample);
    out[3] = 1;
    memcpy(&out[4], &s, sizeof(s));
    const uint16_t crc = crc16Ccitt(&out[2], 2 + sizeof(s));
    out[4 + sizeof(s)] = static_cast<uint8_t>(crc);
    out[5 + sizeof(s)] = static_cast<uint8_t>(crc >> 8);
}
