// Settings and identity of one MiniFOC driver, read over CAN (spec §4.2) for
// the Drivers page and the battery display. The supervisor asks for one item
// at a time; the control task feeds the replies to onFrame(). Pure C++.
#pragma once

#include <math.h>
#include <stdint.h>
#include <string.h>

#include "can/MinifocProtocol.h"
#include "util/Hot.h"

struct DriverConfig {
    enum Param : uint8_t { Cells, Battery, PolePairs, Resistance, Inductance, Kv, CurrentLimit,
                           LoopP, LoopI, LoopTf, CogComp, LoopHz, ParamCount };
    static constexpr uint8_t kParamId[ParamCount] = {0x24, 0x25, 0x26, 0x27, 0x28, 0x29, 0x2A,
                                                     0x20, 0x21, 0x22, 0x23, 0x30};
    // Items to read: the parameters, then these.
    enum Item : uint8_t { Flags = ParamCount, Board, Name1, Name5 = Name1 + 4, Serial1, Serial2,
                          Cogging, CogResult, MotorId, ItemCount };

    uint32_t have = 0;               // bit per item: answered, no need to ask
    uint32_t known = 0;              // answered at some time since it came online
    float param[ParamCount];         // NAN: not known
    uint8_t flags = 0;               // CMD_GET_CONFIG, pending: kCfg*
    uint32_t caps = 0;
    uint8_t hwRev = 0, boardId = 0;
    char name[31] = {};
    uint8_t serial[12] = {};
    // Anti-cogging: state (1-3 measuring, 4 done, 5 failed), progress or
    // reason, flags, table peak-to-peak (4 mA units), friction (2 mA units).
    uint8_t cogState = 0, cogProgress = 0, cogFlags = 0, cogPeak = 0, cogFriction = 0;
    // Its last measurement: coverage %, agreement %, position error (0.1 mrad).
    uint8_t cogCoverage = 0, cogAgreement = 0, cogError = 0;
    // Motor identification: step (1-4 measuring, 5 done, 6 failed), progress or reason.
    uint8_t midStep = 0, midProgress = 0;
    uint8_t opCount = 0, op = 0, opStatus = 0;           // last reply to a change, save or revert

    static constexpr uint8_t kCfgInvert = 1, kCfgAligned = 2, kCfgUnsaved = 8;

    DriverConfig() { clear(); }

    void clear()
    {
        have = known = 0;
        cogState = midStep = 0;
        for (float &p : param) p = NAN;
    }
    bool has(uint8_t item) const { return have & (1u << item); }
    bool knows(uint8_t item) const { return known & (1u << item); }
    // Reads these again (they change while it runs), or everything.
    void refreshLive()
    {
        have &= ~((1u << LoopHz) | (1u << Flags) | (1u << Cogging) | (1u << CogResult) | (1u << MotorId));
    }
    void refreshAll() { have = 0; }
    // The board is turning the motor by itself: no balancing meanwhile.
    bool measuring() const { return (cogState >= 1 && cogState <= 3) || (midStep >= 1 && midStep <= 4); }

    static CanFrame request(uint8_t node, uint8_t item)
    {
        using namespace Minifoc;
        uint8_t arg  = 0;
        uint8_t cmd  = kGetBoardInfo;
        if (item < ParamCount) { cmd = kGetParam; arg = kParamId[item]; }
        else if (item == Flags) { cmd = kGetConfig; arg = 1; }
        else if (item == Cogging) { cmd = kCogging; arg = 0; }
        else if (item == CogResult) { cmd = kCogging; arg = 5; }
        else if (item == MotorId) { cmd = kMotorId; arg = 0; }
        else arg = item - Board;  // pages 0-7 in order
        CanFrame f = command(node, cmd);
        f.len      = 2;
        f.data[1]  = arg;
        return f;
    }

    SBR_HOT void onFrame(const uint8_t *d, uint8_t len)
    {
        using namespace Minifoc;
        switch (d[0]) {
            case kGetParam:
            case kSetParam:
                if (len < 7) return;
                if (d[0] == kSetParam && d[1] != kParamVelocityIntervalMs) reply(d[0], d[2]);
                for (uint8_t i = 0; i < ParamCount; ++i) {
                    if (kParamId[i] != d[1]) continue;
                    const float v = getF32(&d[3]);
                    // A refused change answers with the value still in use.
                    if (d[0] == kSetParam || d[2] == 0) param[i] = v;
                    got(i);
                }
                break;
            case kGetConfig:
                if (len < 4 || d[1] != 1) return;
                flags = d[3];
                got(Flags);
                break;
            case kGetBoardInfo:
                if (len >= 8) onPage(d[1], &d[2]);
                break;
            case kSave:
            case kReboot:
                if (len >= 2) reply(d[0], d[1]);
                break;
            case kCalibration:
                if (len >= 3) reply(d[0], d[2]);
                break;
            case kCogging:
                if (len < 8) return;
                if (d[1] == 5) {
                    if (d[2] == 0) {
                        cogCoverage  = d[3];
                        cogAgreement = d[4];
                        cogError     = d[5];
                    }
                    got(CogResult);
                    return;
                }
                if (d[1] > 4) return;
                cogState    = d[3];
                cogProgress = d[4];
                cogFlags    = d[5];
                cogPeak     = d[6];
                cogFriction = d[7];
                got(Cogging);
                if (d[1] != 0) reply(d[0], d[2]);
                break;
            case kMotorId:
                if (len < 5) return;
                midStep     = d[3];
                midProgress = d[4];
                got(MotorId);
                if (d[1] != 0) reply(d[0], d[2]);
                break;
            case kRevert:
                if (len < 2) return;
                if (d[1] == 0) have = 0;  // anything may have changed: read it all again
                reply(d[0], d[1]);
                break;
            default:
                break;
        }
    }

private:
    void got(uint8_t item)
    {
        have |= 1u << item;
        known |= 1u << item;
    }

    void reply(uint8_t command, uint8_t status)
    {
        op       = command;
        opStatus = status;
        ++opCount;
    }

    void onPage(uint8_t page, const uint8_t *d)
    {
        if (page > Serial2 - Board) return;
        got(Board + page);
        if (page == 0) {
            caps    = (uint32_t(d[0]) << 24) | (uint32_t(d[1]) << 16) | (uint32_t(d[2]) << 8) | d[3];
            hwRev   = d[4];
            boardId = d[5];
        } else if (page <= 5) {
            char *to = &name[(page - 1) * 6];
            for (int i = 0; i < 6; ++i) {
                // Only what can go into JSON as it is.
                to[i] = d[i] >= ' ' && d[i] < 127 && d[i] != '"' && d[i] != '\\' ? static_cast<char>(d[i]) : '\0';
                if (to[i] != '\0') continue;
                for (uint8_t n = page; n <= 5; ++n) got(Board + n);  // the name ends here
                break;
            }
        } else {
            memcpy(&serial[(page - 6) * 6], d, 6);
        }
    }
};
