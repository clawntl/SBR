// Sets the IMU up again after it went silent (spec §5.5, roadmap W-32). A
// knock, a loose contact or a static discharge can make it lose its set-up;
// it then stays silent until someone sets it up again. This decides when to
// do what; ControlTask does it, a step per cycle, so the current frames (0 A)
// keep going out. Pure C++, unit-tested on the host.
#pragma once

#include <stdint.h>
#include <string.h>

// What the IMU's registers looked like when it was found silent.
enum class ImuLoss : uint8_t {
    None,
    NoAnswer,  // WHO_AM_I wrong at first: the connection or its power
    NoPower,   // back at its power-on values
    Reset,     // at the values of a software reset
    Changed,   // neither its start-up values nor our set-up: a corrupted write
    Intact,    // set-up as we left it, but no data
};

inline const char *imuLossName(ImuLoss l)
{
    switch (l) {
        case ImuLoss::None:     return "none";
        case ImuLoss::NoAnswer: return "it wasn't answering";
        case ImuLoss::NoPower:  return "it had lost power";
        case ImuLoss::Reset:    return "it had reset itself";
        case ImuLoss::Changed:  return "its settings were corrupted";
        case ImuLoss::Intact:   return "its settings were intact";
    }
    return "?";
}

// Its set-up registers, in one block (PIN_CTRL to CTRL10).
struct ImuRegs {
    static constexpr uint8_t kFirst = 0x01;
    static constexpr int kCount     = 25;
    static constexpr int kIfCfg     = 0x03 - kFirst;
    uint8_t v[kCount] = {};
    bool operator==(const ImuRegs &o) const { return memcmp(v, o.v, sizeof(v)) == 0; }
};

// defaults: read after a software reset. That leaves IF_CFG as it was, and only
// losing power clears it (measured 2026-12-23), so it tells the two apart.
inline ImuLoss imuLoss(const ImuRegs &now, ImuRegs defaults, const ImuRegs &configured)
{
    if (now == configured) return ImuLoss::Intact;
    defaults.v[ImuRegs::kIfCfg] = 0;
    if (now == defaults) return ImuLoss::NoPower;
    defaults.v[ImuRegs::kIfCfg] = configured.v[ImuRegs::kIfCfg];
    return now == defaults ? ImuLoss::Reset : ImuLoss::Changed;
}

class ImuRecovery {
public:
    // The dropouts that end by themselves last about 0.1 s (recordings of
    // Stages 5 and 8): those are left alone.
    static constexpr uint32_t kSilentMs = 250;
    static constexpr uint32_t kRetryMs  = 250;  // between tries
    static constexpr uint32_t kVerifyMs = 300;  // for the samples to come after the set-up
    // Samples before they count (50 ms): the first ones after switching on
    // aren't settled, and the tilt starts from one of them (at start-up too: it
    // was up to 11 deg off for the first seconds, measured 2026-12-23).
    static constexpr uint32_t kSettleSamples = 48;
    static constexpr int kMaxBusy = 20;  // cycles a step may take

    enum class Action : uint8_t {
        None,
        Identify,  // read WHO_AM_I and the registers, then identified()
        Step,      // run set-up step step(), then stepDone()
        Restart,   // settled, at start-up or back: start the tilt estimate from here
    };
    enum class StepResult : uint8_t { Ok, Busy, Failed };

    // Once per control cycle, after the FIFO was read. samples: accel + gyro
    // pairs in this cycle. motorsOff: never touch it while balancing.
    Action update(uint32_t samples, bool motorsOff, uint32_t nowMs)
    {
        switch (state_) {
            case State::Starting:
            case State::Ok:
                if (samples > 0 || !started_) {
                    started_ = true;
                    lastMs_  = nowMs;
                    if (state_ == State::Ok || (seen_ += samples) < kSettleSamples) return Action::None;
                    state_ = State::Ok;
                    return Action::Restart;
                }
                if (!motorsOff || nowMs - lastMs_ < kSilentMs) return Action::None;
                first_ = true;
                state_ = State::Silent;
                tryMs_ = nowMs;
                return Action::Identify;
            case State::Silent:
                if (samples > 0) {  // back by itself
                    state_  = State::Ok;
                    lastMs_ = nowMs;
                    return Action::None;
                }
                if (!motorsOff || nowMs - tryMs_ < kRetryMs) return Action::None;
                tryMs_ = nowMs;
                return Action::Identify;
            case State::SettingUp:
                return Action::Step;
            case State::Verify:
                seen_ += samples;
                if (seen_ >= kSettleSamples) {
                    state_    = State::Ok;
                    silentMs_ = nowMs - lastMs_;
                    lastMs_   = nowMs;
                    ++count_;
                    return Action::Restart;
                }
                if (nowMs - tryMs_ >= kVerifyMs) fail(nowMs);
                return Action::None;
        }
        return Action::None;
    }

    // answered: WHO_AM_I was right. loss: from the registers (only then).
    void identified(bool answered, ImuLoss loss)
    {
        if (first_) loss_ = answered ? loss : ImuLoss::NoAnswer;
        first_ = false;
        if (!answered) return;
        state_ = State::SettingUp;
        step_ = busy_ = 0;
    }

    void stepDone(StepResult r, int steps, uint32_t nowMs)
    {
        if (r == StepResult::Failed || (r == StepResult::Busy && ++busy_ >= kMaxBusy)) {
            fail(nowMs);
        } else if (r == StepResult::Ok) {
            busy_ = 0;
            if (++step_ < steps) return;
            state_ = State::Verify;
            seen_  = 0;
            tryMs_ = nowMs;
        }
    }

    int step() const { return step_; }
    // Being set up: the FIFO isn't to be read.
    bool settingUp() const { return state_ == State::SettingUp; }
    // Its samples don't count yet: the gate keeps the motors at 0 A.
    bool holdOff() const { return state_ == State::Starting || state_ == State::SettingUp || state_ == State::Verify; }
    // Times it was brought back; why it was silent and for how long, the last time.
    uint32_t count() const { return count_; }
    ImuLoss loss() const { return loss_; }
    uint32_t silentMs() const { return silentMs_; }

private:
    enum class State : uint8_t { Starting, Ok, Silent, SettingUp, Verify };

    void fail(uint32_t nowMs)
    {
        state_ = State::Silent;
        tryMs_ = nowMs;
    }

    State state_ = State::Starting;
    bool started_ = false, first_ = false;
    uint32_t lastMs_ = 0, tryMs_ = 0, seen_ = 0, count_ = 0, silentMs_ = 0;
    int step_ = 0, busy_ = 0;
    ImuLoss loss_ = ImuLoss::None;
};
