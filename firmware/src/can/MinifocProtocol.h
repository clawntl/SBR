// MiniFOC / BLDC-Driver CAN protocol (spec §4.2), the parts this firmware
// uses. Checked against protocol 12, firmware 1.13.0 (2026-12-12).
// Pure C++: unit-tested on the host.
#pragma once

#include <math.h>
#include <stdint.h>
#include <string.h>

struct CanFrame {
    uint16_t id  = 0;
    uint8_t len  = 0;
    uint8_t data[8] = {};
};

namespace Minifoc {

constexpr uint16_t kIdCurrentBase   = 0x010;  // + (node - 1) / 2, controller -> drivers
constexpr uint16_t kIdCommandBase   = 0x020;  // + node, controller -> driver
constexpr uint16_t kIdTelemetryBase = 0x100;  // + node, driver -> controller

// Driver -> controller.
constexpr uint8_t kVelocity = 0x02;
constexpr uint8_t kStatus   = 0x03;
constexpr uint8_t kNack     = 0xFE;
constexpr uint8_t kError    = 0xFF;
// Both ways (command and its reply).
constexpr uint8_t kStartFoc = 0x10;
constexpr uint8_t kGetInfo  = 0x20;
constexpr uint8_t kGetConfig = 0x21;
constexpr uint8_t kSetParam = 0x22;
constexpr uint8_t kCalibration = 0x23;   // sensor alignment: 1 store, 2 clear
constexpr uint8_t kSave     = 0x24;      // stops the motor, writes flash, reboots
constexpr uint8_t kRevert   = 0x25;
constexpr uint8_t kReboot   = 0x26;
constexpr uint8_t kGetBoardInfo = 0x27;
constexpr uint8_t kGetParam = 0x28;
constexpr uint8_t kCogging  = 0x29;      // 0 status, 1 calibrate, 2 refine, 3 abort, 4 clear, 5 result
constexpr uint8_t kMotorId  = 0x2A;      // 0 status, 1 start, 2 abort
constexpr uint8_t kBlStartApp = 0x55;    // bootloader: start the firmware

constexpr uint8_t kParamNodeId = 0x01, kParamInvert = 0x02;

constexpr uint8_t kParamVelocityIntervalMs = 0x10;

constexpr uint8_t kStateIdle = 1, kStateRunning = 2, kStateFault = 3, kStateBootloader = 4;

constexpr uint8_t kFlagCommandTimeout  = 1u << 0;
constexpr uint8_t kFlagCalibrationUsed = 1u << 1;
constexpr uint8_t kFlagInverted        = 1u << 2;
constexpr uint8_t kFlagDriverFault     = 1u << 3;
constexpr uint8_t kFlagBatteryLow      = 1u << 4;
constexpr uint8_t kFlagBatteryCritical = 1u << 5;
constexpr uint8_t kFlagBatteryMismatch = 1u << 6;

// All multi-byte values are big-endian.
inline void putF32(uint8_t *p, float v)
{
    uint32_t u;
    memcpy(&u, &v, 4);
    p[0] = static_cast<uint8_t>(u >> 24);
    p[1] = static_cast<uint8_t>(u >> 16);
    p[2] = static_cast<uint8_t>(u >> 8);
    p[3] = static_cast<uint8_t>(u);
}
inline float getF32(const uint8_t *p)
{
    const uint32_t u = (uint32_t(p[0]) << 24) | (uint32_t(p[1]) << 16) | (uint32_t(p[2]) << 8) | p[3];
    float v;
    memcpy(&v, &u, 4);
    return v;
}
inline uint16_t getU16(const uint8_t *p) { return static_cast<uint16_t>((p[0] << 8) | p[1]); }
inline int16_t getI16(const uint8_t *p) { return static_cast<int16_t>(getU16(p)); }

// Current frame for an odd/even node pair (oddNode, oddNode + 1), in A.
inline CanFrame currentFrame(uint8_t oddNode, float odd, float even)
{
    CanFrame f;
    f.id  = static_cast<uint16_t>(kIdCurrentBase + (oddNode - 1) / 2);
    f.len = 8;
    putF32(&f.data[0], odd);
    putF32(&f.data[4], even);
    return f;
}

inline CanFrame command(uint8_t node, uint8_t cmd)
{
    CanFrame f;
    f.id      = static_cast<uint16_t>(kIdCommandBase + node);
    f.len     = 1;
    f.data[0] = cmd;
    return f;
}

inline CanFrame command(uint8_t node, uint8_t cmd, uint8_t arg)
{
    CanFrame f = command(node, cmd);
    f.len      = 2;
    f.data[1]  = arg;
    return f;
}

inline CanFrame setParam(uint8_t node, uint8_t param, float value)
{
    CanFrame f = command(node, kSetParam);
    f.len      = 6;
    f.data[1]  = param;
    putF32(&f.data[2], value);
    return f;
}

}  // namespace Minifoc
