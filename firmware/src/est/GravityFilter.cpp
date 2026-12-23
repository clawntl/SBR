#include "est/GravityFilter.h"

#include <math.h>

#include "util/Hot.h"

namespace {

constexpr float kTwoPi       = 6.28318530717959f;
constexpr float kSin60       = 0.866025403784f;
constexpr float kMinHorizNorm = 1e-3f;  // |y x u| below this: axle vertical

inline float clampf(float v, float lo, float hi) { return v < lo ? lo : (v > hi ? hi : v); }

inline Vec3 normalized(const Vec3 &v)
{
    const float n = norm(v);
    return n > 0.0f ? v * (1.0f / n) : v;
}

}  // namespace

void GravityFilter::reset()
{
    init_     = false;
    b_        = Vec3();
    havePrev_ = false;
    alpha_    = Vec3();
    psi_      = 0.0f;
}

void GravityFilter::reset(const Vec3 &u0)
{
    reset();
    u_    = normalized(u0);
    init_ = true;
}

SBR_HOT Vec3 GravityFilter::predictedForce(const GravityInput &in) const
{
    if (!cfg_.leverArm) return Vec3();

    // h: horizontal, perpendicular to the axle (forward when upright).
    const Vec3 yHat(0.0f, 1.0f, 0.0f);
    const Vec3 yxu = cross(yHat, u_);
    const float hn = norm(yxu);
    if (hn < kMinHorizNorm) return Vec3();  // axle vertical: skip the correction
    const Vec3 h = yxu * (1.0f / hn);

    Vec3 r, aRef;
    if (in.mode == ContactMode::Wheel) {
        // Reference point: the axle. Its acceleration along h, plus the
        // centripetal term when turning.
        r    = cfg_.rImu;
        aRef = in.vDot * h + (in.v * psiDot()) * cross(u_, h);
    } else {
        // Reference point: the ring centre. The elliptical rings roll without
        // slipping: the centre moves h*thd forward and h'*thd up, so its
        // acceleration is (h thdd + h' thd^2) forward + (h' thdd + h'' thd^2) up.
        r = cfg_.rImu - Vec3(0.0f, 0.0f, cfg_.dC);
        const RingSupport s = ring_.support(theta());
        const float thd = w_.y, thdd = alpha_.y;
        aRef = (s.h * thdd + s.dh * thd * thd) * h + (s.dh * thdd + s.d2h * thd * thd) * u_;
    }
    return aRef + cross(alpha_, r) + cross(w_, cross(w_, r));
}

SBR_HOT void GravityFilter::update(const GravityInput &in)
{
    if (!init_) {
        // First sample: start from the measured up direction.
        const float n = norm(in.accel);
        u_    = n > 0.0f ? in.accel * (1.0f / n) : Vec3(0.0f, 0.0f, 1.0f);
        init_ = true;
    }
    const float dt = in.dt;

    // 1. Bias-corrected rate.
    w_ = in.gyro - b_;

    // Angular acceleration: differentiated gyro through a first-order low-pass.
    if (havePrev_ && dt > 0.0f) {
        const Vec3 raw = (w_ - wPrev_) * (1.0f / dt);
        const float k  = 1.0f - expf(-kTwoPi * cfg_.alphaCutoffHz * dt);
        alpha_ += (raw - alpha_) * k;
    }
    wPrev_    = w_;
    havePrev_ = true;

    // 2. Predicted non-gravity specific force at the IMU.
    fPred_ = predictedForce(in);

    // 3, 4. Measured up direction and how far to trust it.
    const Vec3 d   = in.accel - fPred_;
    const float dn = norm(d);
    Vec3 e;
    if (dn > 0.0f) {
        const Vec3 uMeas = d * (1.0f / dn);
        trust_ = clampf(1.0f - fabsf(dn - kG) / (cfg_.trustBandG * kG), 0.0f, 1.0f);
        // 5. Error and bias.
        e = cross(uMeas, u_);
    } else {
        trust_ = 0.0f;
    }

    const Vec3 we = e * trust_;
    const Vec3 wc = w_ + we * cfg_.kp;
    b_ -= we * (cfg_.ki * dt);
    b_.x = clampf(b_.x, -cfg_.biasLimit, cfg_.biasLimit);
    b_.y = clampf(b_.y, -cfg_.biasLimit, cfg_.biasLimit);
    b_.z = clampf(b_.z, -cfg_.biasLimit, cfg_.biasLimit);

    // 6. Propagate: a world-fixed vector seen from the rotating body.
    u_ = normalized(u_ - cross(wc, u_) * dt);

    psi_ += psiDot() * dt;
}

void GravityFilter::rotateAboutY(float angle)
{
    u_     = rotateY(u_, angle);
    b_     = rotateY(b_, angle);
    w_     = rotateY(w_, angle);
    wPrev_ = rotateY(wPrev_, angle);
    alpha_ = rotateY(alpha_, angle);
}

SBR_HOT float GravityFilter::forward(const Vec3 &a) const
{
    const Vec3 h  = cross(Vec3(0.0f, 1.0f, 0.0f), u_);
    const float n = norm(h);
    return n < kMinHorizNorm ? 0.0f : dot(a, h) * (1.0f / n);
}

SBR_HOT float GravityFilter::theta() const { return atan2f(-u_.x, u_.z); }

SBR_HOT float GravityFilter::lambda() const { return asinf(clampf(u_.y, -1.0f, 1.0f)); }

SBR_HOT bool GravityFilter::poseValid() const { return fabsf(u_.y) <= kSin60; }

SBR_HOT RingSupport ringSupport(float theta, float a, float b)
{
    const float s = sinf(theta), c = cosf(theta);
    const float k = a * a - b * b;
    RingSupport r;
    r.h   = sqrtf(a * a * s * s + b * b * c * c);
    r.dh  = k * s * c / r.h;
    r.d2h = (k * (c * c - s * s) - r.dh * r.dh) / r.h;
    return r;
}

RingShape::RingShape(const RingProfile &p, float dC) : a_(p.a), b_(p.b)
{
    if (p.flatAngle <= 0.0f) return;  // plain ellipse

    // Solved once, in double. Body x/z relative to the ring centre; the axle
    // is at (0, -d_c). n: floor normal (down) at tilt flatAngle; t: along the
    // flat, outwards.
    const double a = p.a, b = p.b, th = p.flatAngle;
    const double s = sin(th), c = cos(th);
    const double dF   = p.flatFromAxle + dC * c;  // the flat: q . n = dF
    const double rIn  = p.flatInnerFillet, rOut = p.flatOuterFillet;
    valid_ = false;

    // Inner fillet: centre cutRadius + rIn from the axle (tangent to the cut)
    // and rIn inside the flat, on the outer side of the flat's foot.
    const double rho = p.cutRadius + rIn;
    if (rho <= 0.0 || rIn < 0.0 || rOut < 0.0) return;
    const double k = (p.flatFromAxle - rIn) / rho;
    if (k < -1.0 || k > 1.0) return;
    const double beta = th + acos(k);
    const double inX = rho * sin(beta), inZ = -dC - rho * cos(beta);

    // Outer blend: centre rOut inside both the ellipse and the flat. On the
    // ellipse's inner offset curve, P(phi) - rOut N(phi), find phi where it is
    // rOut inside the flat. Bracket from the ellipse point whose normal is the
    // flat's (it must stick out past the flat) to the one 90 deg further on.
    auto centre = [&](double phi, double &x, double &z) {
        const double sp = sin(phi), cp = cos(phi);
        const double nx = b * sp, nz = -a * cp, nn = sqrt(nx * nx + nz * nz);
        x = a * sp - rOut * nx / nn;
        z = -b * cp - rOut * nz / nn;
    };
    auto g = [&](double phi) {
        double x, z;
        centre(phi, x, z);
        return x * s - z * c - (dF - rOut);
    };
    double lo = atan2(a * s, b * c), hi = atan2(a * c, -b * s);
    if (g(lo) <= 0.0 || g(hi) >= 0.0) return;  // the flat misses the ellipse
    for (int i = 0; i < 60; ++i) {
        const double mid = 0.5 * (lo + hi);
        (g(mid) > 0.0 ? lo : hi) = mid;
    }
    double outX, outZ;
    centre(lo, outX, outZ);

    // The flat between the two tangent points must have positive length.
    const double len = (outX - inX) * c + (outZ - inZ) * s;
    if (len <= 0.0) return;

    valid_     = true;
    flats_     = true;
    flatAngle_ = p.flatAngle;
    blendEnd_  = static_cast<float>(atan2(b * sin(lo), a * cos(lo)));
    inX_ = static_cast<float>(inX), inZ_ = static_cast<float>(inZ), inR_ = p.flatInnerFillet;
    outX_ = static_cast<float>(outX), outZ_ = static_cast<float>(outZ), outR_ = p.flatOuterFillet;
    flatLen_ = static_cast<float>(len);
}

SBR_HOT RingSupport RingShape::support(float theta) const
{
    const float t = fabsf(theta);
    if (!flats_ || t >= blendEnd_) return ringSupport(theta, a_, b_);

    // On a fillet: a circle with centre p and radius R has support
    // p . down + R, down = (sin theta, -cos theta).
    const bool outer = t >= flatAngle_;
    const float sign = theta >= 0.0f ? 1.0f : -1.0f;
    const float x = sign * (outer ? outX_ : inX_), z = outer ? outZ_ : inZ_;
    const float R = outer ? outR_ : inR_;
    const float s = sinf(theta), c = cosf(theta);
    RingSupport r;
    r.h   = x * s - z * c + R;
    r.dh  = x * c + z * s;
    r.d2h = R - r.h;
    return r;
}

float wheelContactLimit(const RingShape &ring, float dC, float rW)
{
    // f > 0: wheels below the ring, i.e. touching.
    auto f = [&](float th) { return dC * cosf(th) + rW - ring.support(th).h; };
    constexpr float kHalfPi = 1.57079632679f;
    if (f(0.0f) <= 0.0f) return 0.0f;
    if (f(kHalfPi) > 0.0f) return kHalfPi;
    float lo = 0.0f, hi = kHalfPi;
    for (int i = 0; i < 40; ++i) {
        const float mid = 0.5f * (lo + hi);
        (f(mid) > 0.0f ? lo : hi) = mid;
    }
    return lo;
}

SBR_HOT ContactMode nextContactMode(ContactMode current, float theta, float thetaC, float hysteresis)
{
    const float a = fabsf(theta);
    if (current == ContactMode::Wheel && a > thetaC + hysteresis) return ContactMode::Ring;
    if (current == ContactMode::Ring && a < thetaC - hysteresis) return ContactMode::Wheel;
    return current;
}

SBR_HOT void GravityFilter::correctTurnRate(float trueRate, float gainDt)
{
    const Vec3 db = u_ * ((psiDot() - trueRate) * gainDt);
    b_.x = clampf(b_.x + db.x, -cfg_.biasLimit, cfg_.biasLimit);
    b_.y = clampf(b_.y + db.y, -cfg_.biasLimit, cfg_.biasLimit);
    b_.z = clampf(b_.z + db.z, -cfg_.biasLimit, cfg_.biasLimit);
}
