// Gyro zeroing: averages the gyro while the robot lies still and gives its
// bias, or refuses if the robot moved. Any sensor-fixed axes. No Arduino code:
// unit tested. The accelerometer calibration (AccelCal.h) uses a second one
// for the mean accel of each still pose.
#pragma once

#include <math.h>
#include <stdint.h>

#include "est/Vec3.h"

enum class GyroZeroState : uint8_t { Idle, Busy, Done, Moved, TooLarge, NoData };

class GyroZero {
public:
    static constexpr float kBlockS     = 0.25f;
    static constexpr int kBlocks       = 12;       // 3 s in all
    static constexpr float kMaxStd     = 0.0087f;  // rad/s (0.5 deg/s), per axis
    static constexpr float kMaxDrift   = 0.0052f;  // rad/s (0.3 deg/s) between blocks
    static constexpr float kMaxBias    = 0.07f;    // rad/s (4 deg/s); the IMU's is under 1 deg/s
    static constexpr float kMaxTilt    = 0.01f;    // change of up, rad (0.6 deg): a slow steady turn
    static constexpr float kTimeoutS   = 6.0f;

    void start()
    {
        *this  = GyroZero();
        state_ = GyroZeroState::Busy;
    }

    // One IMU sample: gyro rad/s without any bias correction, accel in any unit.
    void add(const Vec3 &gyro, const Vec3 &accel, float dt)
    {
        if (state_ != GyroZeroState::Busy) return;
        sum_ += gyro;
        sq_ += Vec3(gyro.x * gyro.x, gyro.y * gyro.y, gyro.z * gyro.z);
        blockG_ += gyro;
        blockA_ += accel;
        sumA_ += accel;
        ++n_;
        ++blockN_;
        blockT_ += dt;
        if (blockT_ >= kBlockS) endBlock();
    }

    // Every cycle, samples or not: gives up if the IMU sends too few.
    void tick(float dt)
    {
        if (state_ != GyroZeroState::Busy) return;
        t_ += dt;
        if (t_ > kTimeoutS) state_ = GyroZeroState::NoData;
    }

    void cancel()
    {
        if (state_ == GyroZeroState::Busy) state_ = GyroZeroState::Moved;
    }

    GyroZeroState state() const { return state_; }
    const Vec3 &bias() const { return bias_; }  // Done only
    Vec3 accel() const { return n_ ? sumA_ * (1.0f / n_) : Vec3(); }  // mean, Done only
    float noise() const { return noise_; }      // worst axis, rad/s RMS

private:
    static float worst(const Vec3 &v) { return fmaxf(fabsf(v.x), fmaxf(fabsf(v.y), fabsf(v.z))); }

    void endBlock()
    {
        const Vec3 g = blockG_ * (1.0f / blockN_);
        const float an = sqrtf(dot(blockA_, blockA_));
        const Vec3 up = an > 0.0f ? blockA_ * (1.0f / an) : Vec3();
        if (blocks_ == 0) {
            g0_  = g;
            up0_ = up;
        }
        if (worst(g - g0_) > kMaxDrift || worst(up - up0_) > kMaxTilt) {
            state_ = GyroZeroState::Moved;
            return;
        }
        blockG_ = blockA_ = Vec3();
        blockN_ = 0;
        blockT_ = 0.0f;
        if (++blocks_ < kBlocks) return;

        bias_ = sum_ * (1.0f / n_);
        const Vec3 var = sq_ * (1.0f / n_) - Vec3(bias_.x * bias_.x, bias_.y * bias_.y, bias_.z * bias_.z);
        noise_ = sqrtf(fmaxf(0.0f, fmaxf(var.x, fmaxf(var.y, var.z))));
        state_ = noise_ > kMaxStd           ? GyroZeroState::Moved
                 : worst(bias_) > kMaxBias  ? GyroZeroState::TooLarge
                                            : GyroZeroState::Done;
    }

    GyroZeroState state_ = GyroZeroState::Idle;
    Vec3 sum_, sq_, sumA_, blockG_, blockA_, g0_, up0_, bias_;
    uint32_t n_ = 0, blockN_ = 0;
    int blocks_ = 0;
    float blockT_ = 0.0f, t_ = 0.0f, noise_ = 0.0f;
};
