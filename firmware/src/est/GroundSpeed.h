// The robot's speed over the floor, as the wheel speed the balance uses (spec
// §6.2, roadmap W-15, W-13). Pure C++.
#pragma once

#include <math.h>

#include "util/Hot.h"

// The wheels only say how fast the robot moves while they grip. On a bump one
// races off, and in a rug's pile both creep before they push: taken as the
// speed, the balance drives them harder still, or shakes at 16-18 Hz.
//
// So the wheels give the slow part of the speed and the accelerometer the fast
// part. Followed is the IMU's forward speed vi = v + swing (swing: what the
// body's tilting adds at the IMU), as its accelerometer needs no correction then:
//   vi += (a - bias) dt,  e = wheels - vi (at most +-most)
//   vi += k1 e dt,  bias -= k2 e dt,  k1 = 2 pi crossover, k2 = k1^2 / 4
// bias takes up a tilt error (1 deg looks like 0.17 m/s^2). The limit on e keeps
// wheels that slip from pulling the speed along by more than k1 most.
//
// One wheel slipping: turning at psi' needs the wheels b*psi'/r_w apart. Each
// wheel less its half of that is the robot's speed. Where the two disagree by
// more than slip, the one nearer the speed so far counts, in full from twice slip.
class GroundSpeed {
public:
    struct Config {
        float wheelRadius;  // m
        float halfTrack;    // b / (2 r_w)
        float slip;         // rad/s
        float crossoverHz;
        float most;         // m/s
    };
    static constexpr float kBiasMax = 1.0f;  // m/s^2

    // wL, wR: wheel speeds relative to the world, rad/s. psiDot: turn rate from
    // the gyro. dv: the IMU's forward acceleration (horizontal, without
    // gravity) times dt, m/s. swing: its forward speed relative to the axle,
    // m/s. Not balancing: the plain mean, as nothing then drives the wheels.
    // Returns rad/s of wheel.
    SBR_HOT float update(float wL, float wR, float psiDot, float dv, float swing, bool balancing, const Config &c, float dt)
    {
        const float mean = 0.5f * (wL + wR);
        if (!balancing) {
            vi_   = mean * c.wheelRadius + swing;
            bias_ = 0.0f;
            return mean;
        }
        vi_ += dv - bias_ * dt;
        const float sofar = (vi_ - swing) / c.wheelRadius;
        const float left  = wL + c.halfTrack * psiDot;
        const float right = wR - c.halfTrack * psiDot;
        const float apart = fabsf(left - right);
        float w           = mean;
        if (apart > c.slip) {
            const float grips = fabsf(left - sofar) < fabsf(right - sofar) ? left : right;
            w += (grips - mean) * fminf(1.0f, (apart - c.slip) / c.slip);
        }
        const float k1 = 6.2831853f * c.crossoverHz;
        const float e  = fminf(fmaxf(w * c.wheelRadius + swing - vi_, -c.most), c.most);
        vi_ += k1 * e * dt;
        bias_ = fminf(fmaxf(bias_ - 0.25f * k1 * k1 * e * dt, -kBiasMax), kBiasMax);
        return (vi_ - swing) / c.wheelRadius;
    }

private:
    float vi_   = 0.0f;  // m/s
    float bias_ = 0.0f;  // m/s^2
};
