// Gravity filter (spec §6.1): Mahony-style filter on the unit up-vector u,
// with gyro bias b, at the IMU rate. No quaternion, no Euler angles, so no
// singularity anywhere. Lever-arm compensation predicts the non-gravity
// specific force at the IMU from the contact mode (§7.1).
//
// Body frame: x forward, y along the axle to the left, z up. Pure C++ (no
// Arduino), unit-tested on the host (§6.3).
#pragma once

#include <stdint.h>

#include "est/Vec3.h"

enum class ContactMode : uint8_t { Wheel, Ring };

// The rings' side profile (spec §7.1): an ellipse centred on the ring centre,
// with a flat on each side of the bottom. A flat lies on the floor line at
// tilt +-flatAngle and is flatFromAxle from the axle, so with flatFromAxle =
// r_w the robot rests on flat and tyre together at that tilt. Each flat runs
// into the circle cut out about the axle through a convex fillet
// (flatInnerFillet) and into the ellipse through a convex blend
// (flatOuterFillet). flatAngle = 0: no flats, plain ellipse.
struct RingProfile {
    float a               = 0.0f;  // m, ellipse semi-axis along body x
    float b               = 0.0f;  // m, ellipse semi-axis along body z
    float cutRadius       = 0.0f;  // m, circle about the axle cut out of the rings
    float flatAngle       = 0.0f;  // rad
    float flatFromAxle    = 0.0f;  // m
    float flatInnerFillet = 0.0f;  // m
    float flatOuterFillet = 0.0f;  // m
};

struct GravityFilterConfig {
    float kp            = 1.0f;    // rad/s
    float ki            = 0.01f;   // rad/s^2
    float biasLimit     = 0.1f;    // rad/s, per axis
    float alphaCutoffHz = 40.0f;   // low-pass on the differentiated gyro
    float trustBandG    = 0.2f;    // accel trust falls to 0 at | |f| - g | = 0.2 g
    bool leverArm       = true;    // false: f_pred = 0 (for comparison)
    Vec3 rImu;                     // m, IMU from the axle centre, body axes
    float dC            = 0.0f;    // m, axle to ring centre along body +z
    RingProfile ring;
};

// Rolling at tilt theta, the ring centre sits h(theta) above the floor
// (the ring's support function) and, rolling without slipping, moves
// h * theta_dot forward and h' * theta_dot up. A circle (a = b = R) gives
// h = R, h' = h'' = 0.
struct RingSupport {
    float h, dh, d2h;  // h(theta), dh/dtheta, d2h/dtheta2
};

// Full ellipse, semi-axes a along body x and b along body z:
//   h = sqrt(a^2 sin^2 theta + b^2 cos^2 theta)
RingSupport ringSupport(float theta, float a, float b);

// The robot's rings (RingProfile, centre d_c above the axle). By |theta|,
// the floor touches (front side for theta > 0, rear for theta < 0):
//   |theta| <  flatAngle: the inner fillet (in practice the tyre is lower;
//                         only reached inside the contact-mode hysteresis)
//   |theta| =  flatAngle: the flat (h' steps by the flat's length here)
//   |theta| <  blendEnd:  the outer blend
//   otherwise:            the ellipse
// The fillet centres and blendEnd are solved from the profile once.
class RingShape {
public:
    RingShape() = default;
    RingShape(const RingProfile &p, float dC);

    RingSupport support(float theta) const;

    // False if the flats can't be built (fillets don't fit): then support()
    // is the plain ellipse.
    bool valid() const { return valid_; }
    bool hasFlats() const { return flats_; }
    // Tilt at which the outer blend hands over to the ellipse, rad.
    float blendEnd() const { return blendEnd_; }
    // Front fillet centres relative to the ring centre, body x and z, m (the
    // rear ones are mirror images).
    float innerX() const { return inX_; }
    float innerZ() const { return inZ_; }
    float outerX() const { return outX_; }
    float outerZ() const { return outZ_; }
    // Length of each flat between its fillets, m.
    float flatLength() const { return flatLen_; }

private:
    float a_ = 0.0f, b_ = 0.0f;
    bool valid_ = true, flats_ = false;
    float flatAngle_ = 0.0f, blendEnd_ = 0.0f;
    float inX_ = 0.0f, inZ_ = 0.0f, inR_ = 0.0f;
    float outX_ = 0.0f, outZ_ = 0.0f, outR_ = 0.0f;
    float flatLen_ = 0.0f;
};

// Largest |theta| at which the wheels still touch the floor (spec §7.1):
// d_c cos theta + r_w >= h(theta). 0 if they don't even touch upright.
float wheelContactLimit(const RingShape &ring, float dC, float rW);

// Which axes gravity may correct the gyro bias on. While the robot is handled, a
// sideways push looks like a bias, and standing up then hides it: the axis that
// is vertical by then can't be corrected any more, and the heading drifts
// (0.2 deg/s, recorded 2026-12-23). The axle stays level, so it always can.
enum class BiasLearn : uint8_t { All, Axle, None };

struct GravityInput {
    Vec3 gyro;          // rad/s, body axes
    Vec3 accel;         // m/s^2, specific force, body axes
    float dt;           // s
    ContactMode mode;
    float v    = 0.0f;  // wheel mode: ground speed from the wheels, m/s (0 until Stage 4)
    float vDot = 0.0f;  // its derivative, low-passed, m/s^2
    BiasLearn learn = BiasLearn::All;
};

class GravityFilter {
public:
    static constexpr float kG = 9.80665f;

    explicit GravityFilter(const GravityFilterConfig &cfg = GravityFilterConfig()) { setConfig(cfg); }

    void setConfig(const GravityFilterConfig &cfg)
    {
        cfg_  = cfg;
        ring_ = RingShape(cfg.ring, cfg.dC);
    }
    const GravityFilterConfig &config() const { return cfg_; }

    // Next update() initialises u from the accelerometer; bias back to 0.
    void reset();
    // Starts from a given up-vector (tests).
    void reset(const Vec3 &u0);

    void update(const GravityInput &in);

    // Re-expresses the state after every input vector gets rotated by
    // rotateY(., angle) from now on (mounting offset change, `zero`).
    void rotateAboutY(float angle);

    // Known gyro bias (measured lying still, or stored from a gyro zeroing).
    void setBias(const Vec3 &b) { b_ = b; }

    void resetHeading() { psi_ = 0.0f; }

    bool initialised() const { return init_; }
    const Vec3 &up() const { return u_; }
    const Vec3 &bias() const { return b_; }
    const Vec3 &omega() const { return w_; }   // bias-corrected gyro
    const Vec3 &alpha() const { return alpha_; }
    const Vec3 &fPred() const { return fPred_; }
    float accelTrust() const { return trust_; }

    // Outputs (§6.2).
    float theta() const;      // atan2(-u_x, u_z), (-pi, pi]
    float thetaDot() const { return w_.y; }
    float lambda() const;     // asin(u_y)
    float psiDot() const { return dot(w_, u_); }
    float psi() const { return psi_; }
    bool poseValid() const;   // |u_y| <= sin 60 deg
    // The part of a body vector along the robot's horizontal forward direction
    // (0 with the axle vertical). Of the accelerometer's: no gravity in it.
    float forward(const Vec3 &a) const;

private:
    Vec3 predictedForce(const GravityInput &in) const;

    GravityFilterConfig cfg_;
    RingShape ring_;
    bool init_ = false;
    Vec3 u_{0.0f, 0.0f, 1.0f};
    Vec3 b_;
    Vec3 w_;
    Vec3 wPrev_;
    bool havePrev_ = false;
    Vec3 alpha_;
    Vec3 fPred_;
    float trust_ = 0.0f;
    float psi_   = 0.0f;
};

// Contact mode from tilt with hysteresis (spec §7.1): wheels touch for
// |theta| <= thetaC.
ContactMode nextContactMode(ContactMode current, float theta, float thetaC, float hysteresis);
