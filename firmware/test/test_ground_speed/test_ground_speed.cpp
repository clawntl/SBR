// The robot's speed over the floor (spec §6.2, est/GroundSpeed.h): on its own,
// then the balance driving a simulated robot whose wheels can slip, over bumps
// (roadmap W-15) and rugs (W-13), with its own tilt filter on a simulated IMU.
#include <unity.h>

#include <cstdio>
#include <initializer_list>
#include <random>

#include "Config.h"
#include "control/Balance.h"
#include "control/SafetyGate.h"
#include "est/GravityFilter.h"
#include "est/GroundSpeed.h"

void setUp() {}
void tearDown() {}

namespace {
constexpr GroundSpeed::Config kGround = {kWheelRadiusM, 0.5f * kTrackM / kWheelRadiusM, kSlipRadS, kSpeedCrossoverHz, kWheelPull};
constexpr float kDt = 1.0f / 960.0f;
const float kHalf   = kGround.halfTrack;
}  // namespace

// Rolling with grip, in turns and while speeding up: the wheels' mean.
void test_with_grip_it_is_the_mean()
{
    GroundSpeed g;
    g.update(30.0f, 30.0f, 0.0f, 0.0f, 0.0f, false, kGround, kDt);
    float was = 30.0f, swingWas = 0.0f;
    for (int k = 0; k < 960 * 3; ++k) {
        const float v = 30.0f + 5.0f * sinf(0.005f * k), turn = 3.14f * sinf(0.01f * k);
        const float swing = 0.05f * sinf(0.02f * k);  // the body tilting, 3 Hz
        const float dv = (v - was) * kWheelRadiusM + swing - swingWas;
        const float got = g.update(v - kHalf * turn, v + kHalf * turn, turn, dv, swing, true, kGround, kDt);
        if (k > 0) TEST_ASSERT_FLOAT_WITHIN(0.1f, v, got);
        was      = v;
        swingWas = swing;
    }
}

// The accelerometer reads 1 deg of tilt error as 0.17 m/s^2: hardly matters,
// and is learnt.
void test_tilt_error_is_learnt()
{
    GroundSpeed g;
    g.update(0.0f, 0.0f, 0.0f, 0.0f, 0.0f, false, kGround, kDt);
    float worst = 0.0f, v = 0.0f;
    for (int k = 0; k < 960 * 2; ++k) {
        v     = g.update(0.0f, 0.0f, 0.0f, 0.171f * kDt, 0.0f, true, kGround, kDt) * kWheelRadiusM;
        worst = fmaxf(worst, fabsf(v));
    }
    TEST_ASSERT_TRUE(worst < 0.012f);
    TEST_ASSERT_FLOAT_WITHIN(1e-3f, 0.0f, v);
}

// One wheel races off or stops dead, either one, either way, in a turn: the
// speed stays with the other.
void test_slipping_wheel_left_out()
{
    for (float v : {30.0f, -30.0f}) {
        for (float turn : {0.0f, 3.14f, -3.14f}) {
            for (int side : {0, 1}) {
                for (float slip : {70.0f, -70.0f}) {
                    GroundSpeed g;
                    const float w[2] = {v - kHalf * turn, v + kHalf * turn};
                    g.update(w[0], w[1], turn, 0.0f, 0.0f, false, kGround, kDt);
                    for (int k = 0; k < 200; ++k) {
                        float now[2] = {w[0], w[1]};
                        now[side] += slip * fminf(1.0f, k / 50.0f);
                        TEST_ASSERT_FLOAT_WITHIN(1.0f, v, g.update(now[0], now[1], turn, 0.0f, 0.0f, true, kGround, kDt));
                    }
                }
            }
        }
    }
}

// Both race off together: they pull the speed along slowly.
void test_both_slipping_hardly_counts()
{
    GroundSpeed g;
    g.update(0.0f, 0.0f, 0.0f, 0.0f, 0.0f, false, kGround, kDt);
    float v = 0.0f;
    for (int k = 0; k < 48; ++k) v = g.update(140.0f, 140.0f, 0.0f, 0.0f, 0.0f, true, kGround, kDt);  // 50 ms
    TEST_ASSERT_TRUE(v * kWheelRadiusM < 0.25f);  // the wheels: 4.1 m/s
    TEST_ASSERT_EQUAL_FLOAT(140.0f, g.update(140.0f, 140.0f, 0.0f, 0.0f, 0.0f, false, kGround, kDt));  // not balancing: as measured
}

namespace {
struct Floor {
    // A bump: from at s after the start, ms without grip.
    float at = -1.0f, ms = 0.0f;
    bool both = false;  // else the left wheel, the inner one in a left turn
    // A rug from x0 to x1 m: its pile gives creep N per m/s and wheel of push,
    // drags, and its edge pushes back over 3 cm. skew: the left wheel's lead, m.
    float x0 = 99.0f, x1 = 99.0f, creep = 3.0f, drag = 1.3f, edge = 1.5f, skew = 0.0f, mu = 0.8f;
};

struct Result {
    float wheel = 0.0f, tiltMin = 0.0f, tiltMax = 0.0f, end = 0.0f, x = 0.0f;  // rad/s, deg, deg, m/s, m
    float shake = 0.0f;  // deg/s RMS of tilt rate on the rug until told to stop
    float wrong = 0.0f;  // m/s, the largest error of the speed used
    bool fell = false;
};

// Drives at speed (m/s), turns left at turn (deg/s) from 1 s, stops at 3 s.
// push: N on the body for 0.1 s at 1 s. ours: GroundSpeed, else the wheels' mean.
// Pitch, turn and two wheels with friction on the floor; the weight moves to
// the outer wheel in a turn. Moment of inertia about the vertical: estimate.
// The rug's creep (5-7 N per m/s for both wheels) fits the recorded response of
// body and wheels to the current at 16 Hz (2026-12-23).
Result ride(bool ours, float speed, float turn, const Floor &fl, float push = 0.0f)
{
    const float r = kWheelRadiusM, L = 0.057f, kb = 0.044f, kt = 0.064f, mb = 0.456f, mw = 0.045f, g = GravityFilter::kG;
    const float iw = kt / 3470.0f, M = mb + 2 * mw, J = mb * (L * L + kb * kb), Iz = 1.0e-3f, com = 0.077f;
    const float h = 1.0f / 9600.0f, stop = 3.0f, up = kImuPosM[2];
    static float weights[SpeedCurve::kMaxTaps];
    Balance b;
    BalanceParams p;
    p.v[P_VMAX]    = speed > 0.0f ? speed : 0.5f;
    p.v[P_TURNMAX] = 180.0f;
    b.setCurve(weights, SpeedCurve().weights(weights));
    GroundSpeed ground;
    GravityFilterConfig fc;
    fc.kp = kFilterKp;
    fc.ki = kFilterKi;
    fc.alphaCutoffHz = kFilterAlphaCutoffHz;
    fc.rImu = Vec3(kImuPosM[0], kImuPosM[1], kImuPosM[2]);
    GravityFilter tilt(fc);
    std::mt19937 rng(3);
    auto noise = [&](float size) { return size * (static_cast<int>(rng() % 2001) - 1000) / 1000.0f; };
    Result out;
    float v = 0, th = b.trim(p), q = 0, ps = 0, x = 0, w[2] = {0, 0}, seen[2] = {0, 0}, i[2] = {0, 0}, cmd[2] = {0, 0};
    float next[2] = {0, 0}, phi = 0, aFwd = 0, aUp = 0, vWas = 0, vDot = 0, sum = 0;
    int n_ = 0;
    tilt.reset(Vec3(-sinf(th), 0.0f, cosf(th)));
    for (int n = 0; n < 9600 * 6; ++n) {
        const float t = n * h;
        if (n % 10 == 0) {
            // The IMU: gyro and specific force in body axes, noise and a 5 mg offset.
            GravityInput in;
            const float s = sinf(th), c = cosf(th);
            in.gyro  = Vec3(-s * ps + noise(0.005f), q + noise(0.005f), c * ps + noise(0.005f));
            in.accel = Vec3(aFwd * c - (aUp + g) * s + 0.05f + noise(0.1f), v * ps + noise(0.1f), aFwd * s + (aUp + g) * c + noise(0.1f));
            in.dt    = 10 * h;
            in.mode  = ContactMode::Wheel;
            in.v     = vWas;
            in.vDot  = vDot;
            tilt.update(in);
            const float body = tilt.thetaDot(), wl = seen[0] + body, wr = seen[1] + body;
            const float used = ours ? ground.update(wl, wr, tilt.psiDot(), tilt.forward(in.accel) * in.dt,
                                                    up * body * cosf(tilt.theta()), n > 0, kGround, 10 * h)
                                    : 0.5f * (wl + wr);
            vDot += (1.0f - expf(-6.2831853f * kAccelRefCutoffHz * in.dt)) * ((used * r - vWas) / in.dt - vDot);
            vWas = used * r;
            out.wrong = fmaxf(out.wrong, fabsf(used * r - v));
            phi += used * 10 * h;
            const bool go = t < stop && speed > 0.0f;
            b.drive(go ? 1.0f : 0.0f, go && t > 1.0f ? turn / 180.0f : 0.0f, tilt.psi(), p, r, 10 * h);
            float l, rr;
            b.currents({tilt.theta(), body, phi, used, tilt.psi(), tilt.psiDot()}, p, l, rr);
            for (int k = 0; k < 2; ++k) cmd[k] = next[k];  // one cycle on its way
            next[0] = fminf(fmaxf(l, -p.v[P_IMAX]), p.v[P_IMAX]);
            next[1] = fminf(fmaxf(rr, -p.v[P_IMAX]), p.v[P_IMAX]);
        }
        const float shift = M * v * ps * com / kTrackM, half = 0.5f * M * g;
        float grip[2]     = {fmaxf(0.0f, half - shift), fmaxf(0.0f, half + shift)};
        if (t > fl.at && t < fl.at + fl.ms / 1000.0f) {
            grip[0] *= 0.05f;
            if (fl.both) grip[1] *= 0.05f;
        }
        float f[2], tau[2], drag = 0, twist = 0;
        for (int k = 0; k < 2; ++k) {
            const float at = x + (k ? 0.0f : fl.skew);
            const bool rug = at > fl.x0 && at < fl.x1;
            i[k] += (cmd[k] - i[k]) * h / 0.0042f;
            seen[k] += (w[k] - q - seen[k]) * h / 0.005f;
            tau[k]            = kt * (i[k] - 0.027f * tanhf((w[k] - q) / 0.5f));
            const float floor = v + (k ? 0.5f : -0.5f) * ps * kTrackM, mu = rug ? fl.mu : 0.8f;
            f[k]              = fminf(fmaxf((rug ? fl.creep : 40.0f) * (w[k] * r - floor), -mu * grip[k]), mu * grip[k]);
            float d           = (rug ? 0.5f * fl.drag : 0.19f) * tanhf(floor / 0.03f);
            if (at > fl.x0 && at < fl.x0 + 0.03f) d += 0.5f * fl.edge * sinf(3.1416f * (at - fl.x0) / 0.03f);
            drag += d;
            twist += (k ? -0.5f : 0.5f) * d * kTrackM;
        }
        const float hit = t > 1.0f && t < 1.1f ? push : 0.0f;
        const float c = cosf(th), s = sinf(th), d = mb * L * c, det = M * J - d * d;
        const float f1 = f[0] + f[1] - drag + mb * L * q * q * s + hit, f2 = mb * g * L * s - tau[0] - tau[1] + 0.1f * c * hit;
        const float dv = (J * f1 - d * f2) / det, dq = (M * f2 - d * f1) / det;
        aFwd = dv + up * (dq * c - q * q * s);
        aUp  = -up * (dq * s + q * q * c);
        v += h * dv;
        q += h * dq;
        th += h * q;
        x += h * v;
        ps += h * ((f[1] - f[0]) * 0.5f * kTrackM + twist) / Iz;
        for (int k = 0; k < 2; ++k) {
            w[k] += h * (tau[k] - f[k] * r) / iw;
            out.wheel = fmaxf(out.wheel, fabsf(w[k]));
        }
        if (x > fl.x0 + 0.05f && t < stop) {
            sum += q * q;
            ++n_;
        }
        out.tiltMin = fminf(out.tiltMin, th * 57.29578f);
        out.tiltMax = fmaxf(out.tiltMax, th * 57.29578f);
        if (fabsf(th) > 0.9f) {
            out.fell = true;
            break;
        }
    }
    out.end   = v;
    out.x     = x;
    out.shake = n_ ? 57.29578f * sqrtf(sum / n_) : 0.0f;
    return out;
}

// Bumps from turning at a steady speed until well into braking.
void bumps(float ms, bool both, float beyondMax)
{
    int rides = 0, before = 0, falls = 0;
    float beyond = 0.0f;
    for (float turn : {90.0f, 180.0f}) {
        const Result clean = ride(true, 0.9f, turn, Floor());
        for (float at : {2.1f, 2.5f, 2.9f, 3.0f, 3.02f, 3.05f, 3.1f, 3.2f, 3.3f, 3.4f, 3.5f}) {
            Floor f;
            f.at             = at;
            f.ms             = ms;
            f.both           = both;
            const Result now = ride(true, 0.9f, turn, f);
            before += ride(false, 0.9f, turn, f).fell;
            falls += now.fell;
            beyond = fmaxf(beyond, fmaxf(clean.tiltMin - now.tiltMin, now.tiltMax - clean.tiltMax));
            ++rides;
        }
    }
    char msg[140];
    snprintf(msg, sizeof(msg), "%s, %.0f ms: %d of %d fall on the wheels' speed, %d now, tilting up to %.1f deg further than without a bump",
             both ? "both wheels" : "inner wheel", ms, before, rides, falls, beyond);
    TEST_MESSAGE(msg);
    TEST_ASSERT_TRUE(before > 0);
    TEST_ASSERT_EQUAL(0, falls);
    TEST_ASSERT_TRUE(beyond < beyondMax);
}
}  // namespace

void test_bump_under_one_wheel()
{
    for (float ms : {50.0f, 80.0f, 150.0f}) bumps(ms, false, 6.0f);
}

void test_bump_under_both_wheels()
{
    for (float ms : {50.0f, 80.0f}) bumps(ms, true, 12.0f);
}

// The shaggy rug, as recorded at 0.5 m/s: it shook at 60 deg/s RMS.
void test_rug_without_shaking()
{
    Floor f;
    f.x0 = 0.3f;
    f.x1 = 2.0f;
    for (float edge : {0.0f, 1.5f, 3.0f}) {
        f.edge = edge;
        const Result was = ride(false, 0.5f, 0.0f, f), now = ride(true, 0.5f, 0.0f, f);
        char msg[120];
        snprintf(msg, sizeof(msg), "edge %.1f N: shakes %.0f deg/s on the wheels' speed, %.0f now; gets %.2f and %.2f m", edge, was.shake,
                 now.shake, was.x, now.x);
        TEST_MESSAGE(msg);
        TEST_ASSERT_TRUE(was.shake > 40.0f);
        TEST_ASSERT_FALSE(now.fell);
        TEST_ASSERT_TRUE(now.shake < 15.0f);
        TEST_ASSERT_TRUE(now.x > 0.6f);
    }
}

// Rugs of every kind, met straight or at an angle, at 0.2 to 0.9 m/s.
void test_random_rugs()
{
    std::mt19937 rng(7);
    auto pick = [&](float a, float b) { return a + (b - a) * (rng() % 10000) / 1e4f; };
    int before = 0, falls = 0;
    const int rides = 150;
    for (int n = 0; n < rides; ++n) {
        Floor f;
        f.x0              = pick(0.2f, 0.6f);
        f.x1              = f.x0 + pick(0.3f, 1.0f);
        f.creep           = pick(2.5f, 8.0f);
        f.mu              = pick(0.5f, 1.0f);
        f.drag            = pick(0.5f, 1.5f);
        f.edge            = pick(0.0f, 3.5f);
        f.skew            = pick(-0.06f, 0.06f);
        const float speed = pick(0.2f, 0.9f);
        before += ride(false, speed, 0.0f, f).fell;
        falls += ride(true, speed, 0.0f, f).fell;
    }
    char msg[80];
    snprintf(msg, sizeof(msg), "%d of %d fall on the wheels' speed, %d now", before, rides, falls);
    TEST_MESSAGE(msg);
    TEST_ASSERT_EQUAL(0, falls);
}

// Nothing slips: driving, turning and pushes go as on the wheels' speed.
void test_little_change_with_grip()
{
    for (float push : {0.0f, 3.0f, -3.0f, 4.0f, -4.0f}) {
        const float speed = push == 0.0f ? 0.9f : 0.0f;
        const Result a = ride(false, speed, 180.0f, Floor(), push), b = ride(true, speed, 180.0f, Floor(), push);
        char msg[140];
        snprintf(msg, sizeof(msg), "push %+.0f N: %.1f..%.1f deg on the wheels' speed, %.1f..%.1f now, speed at most %.3f m/s wrong", push,
                 a.tiltMin, a.tiltMax, b.tiltMin, b.tiltMax, b.wrong);
        TEST_MESSAGE(msg);
        TEST_ASSERT_FALSE(b.fell);
        TEST_ASSERT_FLOAT_WITHIN(1.5f, a.tiltMin, b.tiltMin);
        TEST_ASSERT_FLOAT_WITHIN(1.5f, a.tiltMax, b.tiltMax);
        TEST_ASSERT_FLOAT_WITHIN(0.02f, 0.0f, b.end);
    }
}

// Picked up while balancing, held 3 deg forward: the runaway check reads the
// wheels as measured, so it still cuts the motors.
void test_runaway_still_trips_when_lifted()
{
    Balance b;
    BalanceParams p;
    GroundSpeed ground;
    SafetyGate::RunawayCheck rc;
    float w = 0.0f, phi = 0.0f, t = 0.0f;
    bool tripped = false;
    for (; t < 2.0f && !tripped; t += kDt) {
        const float used = ground.update(w, w, 0.0f, 0.0f, 0.0f, t > 0.0f, kGround, kDt);
        phi += used * kDt;
        float l, r;
        b.drive(0.0f, 0.0f, 0.0f, p, kWheelRadiusM, kDt);
        b.currents({0.0524f, 0.0f, phi, used, 0.0f, 0.0f}, p, l, r);
        const float i = fminf(fmaxf(0.5f * (l + r), -p.v[P_IMAX]), p.v[P_IMAX]);
        w += 3470.0f * i * (1.0f - fabsf(w) / 138.0f) * kDt;
        tripped = rc.update(true, w - b.speedRef(), kRunawayRadS, kRunawayS, kDt);
    }
    char msg[64];
    snprintf(msg, sizeof(msg), "tripped after %.2f s at %.0f rad/s", t, w);
    TEST_MESSAGE(msg);
    TEST_ASSERT_TRUE(tripped);
    TEST_ASSERT_TRUE(t < 0.5f);
}

int main()
{
    UNITY_BEGIN();
    RUN_TEST(test_with_grip_it_is_the_mean);
    RUN_TEST(test_tilt_error_is_learnt);
    RUN_TEST(test_slipping_wheel_left_out);
    RUN_TEST(test_both_slipping_hardly_counts);
    RUN_TEST(test_bump_under_one_wheel);
    RUN_TEST(test_bump_under_both_wheels);
    RUN_TEST(test_rug_without_shaking);
    RUN_TEST(test_random_rugs);
    RUN_TEST(test_little_change_with_grip);
    RUN_TEST(test_runaway_still_trips_when_lifted);
    return UNITY_END();
}
