// Balance state machine (spec §7.6) and the wheel-mode controller (§7.5)
// with the reference generator for driving (§7.4, Stage 8). The caller passes the currents
// through the safety gate and reports a trip. Pure C++.
#pragma once

#include <math.h>
#include <stdint.h>

#include "control/BalanceParams.h"
#include "control/SpeedCurve.h"
#include "util/Hot.h"
#include "util/Wrap.h"

enum class RunState : uint8_t { Disabled = 0, Waiting = 1, Active = 2, Tripped = 3, Test = 4 };

inline const char *runStateName(RunState s)
{
    switch (s) {
        case RunState::Disabled: return "Disabled";
        case RunState::Waiting:  return "Waiting";
        case RunState::Active:   return "Active";
        case RunState::Tripped:  return "Tripped";
        case RunState::Test:     return "Test";
    }
    return "?";
}

struct BalanceInput {
    float theta, thetaDot, phi, phiDot, psi, psiDot;
};

class Balance {
public:
    // From the wheel-mode model (tools/model): steady state at constant wheel
    // acceleration. Both depend on the estimated mass only weakly: lean goes
    // with geometry, current with the body's inertia about the wheels.
    static constexpr float kLeanPerAccel    = 5.1e-3f;  // rad per rad/s^2 (N_theta)
    static constexpr float kCurrentPerAccel = 4.8e-3f;  // A per rad/s^2 (N_u)
    static constexpr float kFrictionA       = 0.027f;   // Coulomb friction, spin test
    static constexpr float kTurnAccel       = 10.0f;    // rad/s^2
    static constexpr float kAccelLag        = 0.08f;    // s, smooths the lean reference
    static constexpr float kCurveBlend      = 0.1f;     // s, to a new speed curve
    static constexpr float kHoldS       = 0.3f;
    static constexpr float kSlowTilt    = 0.5f;  // rad/s, to engage
    static constexpr float kSlowWheel   = 5.0f;  // rad/s, to engage
    static constexpr float kMaxPosError = 6.0f;  // rad of wheel: the reference follows beyond this
    static constexpr float kMaxHeadingError = 0.5f;

    float trim(const BalanceParams &p) const { return p.v[P_TRIM] * 0.0174532925f; }
    float phiRef() const { return phiRef_; }
    float thetaRef(const BalanceParams &p) const { return trim(p) + kLeanPerAccel * accel_; }
    float speedRef() const { return speed_; }   // wheel speed, rad/s: the ramp through the speed curve
    float turnRef() const { return turn_; }     // rad/s, left positive

    // The speed curve's weights (SpeedCurve::weights), kept by the caller for
    // as long as they are in use. While it drives, the speed target goes over
    // to the new curve without a jump.
    void setCurve(const float *weights, int n)
    {
        w_      = weights;
        n_      = n;
        jump_   = speed_ - throughCurve();
    }

    // Moves the references towards the drive command, each -1..1 of the
    // limits in p: forward and turn left. wheelRadius in m.
    //
    // ramp_ is the asked speed, limited to the Acceleration setting, or to
    // Braking while it slows down (to a stop first if it turns round). The
    // lean and its current follow the ramp at once; the speed target follows
    // through the speed curve, because the robot can only change speed once it
    // leans. Without that delay it falls behind, then overshoots (C-9).
    //
    // psi: its heading now. A drive from standing still goes the way it faces:
    // set down by hand, friction holds it up to 8 deg off the heading it had,
    // and it would swing back to that as soon as it rolls (2026-12-23).
    SBR_HOT void drive(float forward, float left, float psi, const BalanceParams &p, float wheelRadius, float dt)
    {
        if (steady_ >= n_ && ramp_ == 0.0f && turn_ == 0.0f && (clamp1(forward) != 0.0f || clamp1(left) != 0.0f)) psiRef_ = psi;
        const float asked  = clamp1(forward) * p.v[P_VMAX] / wheelRadius;
        const bool round   = asked * ramp_ < 0.0f;
        const bool slower  = round || fabsf(asked) < fabsf(ramp_);
        const float aMax   = p.v[slower ? P_BRAKE : P_ACCEL] / wheelRadius;
        const float target = round ? 0.0f : asked;
        const float step   = fminf(fmaxf(target - ramp_, -aMax * dt), aMax * dt);
        ramp_ += step;
        head_        = head_ + 1 < SpeedCurve::kMaxTaps ? head_ + 1 : 0;
        past_[head_] = ramp_;
        steady_      = step != 0.0f ? 0 : steady_ < SpeedCurve::kMaxTaps ? steady_ + 1 : steady_;
        jump_ -= jump_ * fminf(1.0f, dt / kCurveBlend);
        speed_ = throughCurve() + jump_;
        accel_ += (step / dt - accel_) * fminf(1.0f, dt / kAccelLag);
        const float turn = clamp1(left) * p.v[P_TURNMAX] * 0.0174532925f;
        turn_ += fminf(fmaxf(turn - turn_, -kTurnAccel * dt), kTurnAccel * dt);
        phiRef_ += speed_ * dt;
        psiRef_ += turn_ * dt;
    }

    // Waiting -> Active once the pose has been right for 0.3 s. clear: the
    // gate has no reason of its own to hold 0 A.
    bool readyToEngage(const BalanceInput &in, const BalanceParams &p, bool clear, float dt)
    {
        const bool ok = clear && fabsf(in.theta - trim(p)) < p.v[P_ENGAGE] * 0.0174532925f &&
                        fabsf(in.thetaDot) < kSlowTilt && fabsf(in.phiDot) < kSlowWheel;
        held_ = ok ? held_ + dt : 0.0f;
        if (held_ < kHoldS) return false;
        held_   = 0.0f;
        phiRef_ = in.phi;
        psiRef_ = in.psi;
        speed_ = ramp_ = accel_ = turn_ = jump_ = 0.0f;
        for (float &v : past_) v = 0.0f;
        steady_ = SpeedCurve::kMaxTaps;
        return true;
    }
    void resetHold() { held_ = 0.0f; }

    SBR_HOT void currents(const BalanceInput &in, const BalanceParams &p, float &iL, float &iR)
    {
        // Anti-windup (§7.4): move the reference, not the state.
        phiRef_ = fminf(fmaxf(phiRef_, in.phi - kMaxPosError), in.phi + kMaxPosError);
        psiRef_ = fminf(fmaxf(psiRef_, in.psi - kMaxHeadingError), in.psi + kMaxHeadingError);

        const float sum = p.v[P_TILT] * wrapPi(in.theta - thetaRef(p)) + p.v[P_RATE] * in.thetaDot +
                          p.v[P_SPEED] * (in.phiDot - speed_) + p.v[P_POS] * (in.phi - phiRef_) +
                          kCurrentPerAccel * accel_ + friction(speed_);
        // diff > 0 turns left (psi up), so it opposes heading and turn rate.
        const float diff = -p.v[P_HEADING] * (in.psi - psiRef_) - p.v[P_YAWRATE] * (in.psiDot - turn_) +
                           friction(8.0f * turn_) * (1.0f - fminf(1.0f, fabsf(speed_)));
        iL = sum - diff;
        iR = sum + diff;
    }

private:
    static float clamp1(float x) { return x == x ? fminf(fmaxf(x, -1.0f), 1.0f) : 0.0f; }
    // Feed-forward against Coulomb friction, from the reference only.
    static float friction(float speed) { return kFrictionA * tanhf(speed); }

    // The weighted sum of the ramp's last n_ values. While the ramp has stood
    // still that long it is the ramp itself, and costs nothing.
    SBR_HOT float throughCurve() const
    {
        if (steady_ >= n_) return ramp_;
        const int first = head_ + 1 < n_ ? head_ + 1 : n_;  // back to the start of past_, then from its end
        float sum       = 0.0f;
        for (int k = 0; k < first; ++k) sum += w_[k] * past_[head_ - k];
        for (int k = first; k < n_; ++k) sum += w_[k] * past_[head_ + SpeedCurve::kMaxTaps - k];
        return sum;
    }

    static constexpr float kNoCurve[1] = {1.0f};

    const float *w_ = kNoCurve;
    int n_          = 1;
    float past_[SpeedCurve::kMaxTaps] = {};  // the ramp, the latest at head_
    int head_ = 0, steady_ = SpeedCurve::kMaxTaps;  // steady_: cycles since the ramp moved
    float ramp_ = 0.0f, jump_ = 0.0f;
    float speed_ = 0.0f, accel_ = 0.0f, turn_ = 0.0f;
    float held_ = 0.0f, phiRef_ = 0.0f, psiRef_ = 0.0f;
};
