// Balance controller (spec §7.5, §7.6): signs, engage logic, and a nonlinear
// simulation of this robot (tools/model/robot.json) caught from a 5 deg lean.
#include <unity.h>

#include <cstdio>
#include <initializer_list>
#include <vector>

#include "Config.h"
#include "control/Balance.h"
#include "control/SafetyGate.h"

void setUp() {}
void tearDown() {}

void test_signs()
{
    Balance b;
    BalanceParams p;
    float l, r;
    b.currents({0.05f, 0, 0, 0, 0, 0}, p, l, r);  // leaning forward: drive forward
    TEST_ASSERT_TRUE(l > 0 && r > 0);
    b.currents({0, 0, 0, 0, 0, 1.0f}, p, l, r);   // turning left: right wheel brakes
    TEST_ASSERT_TRUE(l > 0 && r < 0);
}

void test_engage_needs_300ms_still_and_clear()
{
    Balance b;
    BalanceParams p;
    const BalanceInput still{0.02f, 0, 3.0f, 0, 0, 0}, moving{0.02f, 1.0f, 3.0f, 0, 0, 0};
    for (int i = 0; i < 29; ++i) TEST_ASSERT_FALSE(b.readyToEngage(still, p, true, 0.01f));
    TEST_ASSERT_FALSE(b.readyToEngage(moving, p, true, 0.01f));
    for (int i = 0; i < 29; ++i) TEST_ASSERT_FALSE(b.readyToEngage(still, p, true, 0.01f));
    TEST_ASSERT_FALSE(b.readyToEngage(still, p, false, 0.01f));
    bool on = false;
    for (int i = 0; i < 32 && !on; ++i) on = b.readyToEngage(still, p, true, 0.01f);
    TEST_ASSERT_TRUE(on);
    TEST_ASSERT_EQUAL_FLOAT(3.0f, b.phiRef());
}

void test_slider_limits()
{
    BalanceLimits l;
    TEST_ASSERT_EQUAL_FLOAT(20.0f, l.clamp(P_TILT, 25.0f));
    TEST_ASSERT_TRUE(l.set(P_TILT, 0.0f, 40.0f));
    TEST_ASSERT_EQUAL_FLOAT(25.0f, l.clamp(P_TILT, 25.0f));
    TEST_ASSERT_FALSE(l.set(P_TILT, -1.0f, 40.0f));   // a negative gain pushes it over
    TEST_ASSERT_FALSE(l.set(P_TILT, 10.0f, 10.0f));
    TEST_ASSERT_FALSE(l.set(P_TILT, NAN, 40.0f));
    TEST_ASSERT_FALSE(l.set(P_IMAX, 0.1f, 2.5f));     // spec 7.5: 2 A at most
    TEST_ASSERT_EQUAL_FLOAT(40.0f, l.hi[P_TILT]);     // refused: unchanged
    for (const BalanceParamDef &d : kBalanceParams) {
        TEST_ASSERT_TRUE(d.hardMin <= d.min && d.min <= d.def && d.def <= d.max && d.max <= d.hardMax);
    }
}

void test_params_clamped()
{
    BalanceParams p;
    p.set(P_IMAX, 50.0f);
    TEST_ASSERT_EQUAL_FLOAT(2.0f, p.v[P_IMAX]);
    p.set(P_IMAX, NAN);
    TEST_ASSERT_EQUAL_FLOAT(2.0f, p.v[P_IMAX]);
    TEST_ASSERT_EQUAL(P_TRIM, findBalanceParam("trim"));
    TEST_ASSERT_EQUAL(-1, findBalanceParam("nope"));
}

// What a run is driven with, and how it went (test_speed_curve_...).
struct Drive {
    BalanceParams p;
    SpeedCurve c;
    float seconds = 2.0f;   // the joystick held
    float after   = 0.0f;   // then this
    std::vector<float> v, x, lean, ref;  // m/s, m, deg, m/s: every ms
};

// Final |theta| and peak, deg. mb: body mass.
// maxErr: the largest |phi' - speed reference|, rad/s (the runaway check's input).
void simulate(float mb, float &endDeg, float &peakDeg, float drive = 0.0f, float start = 0.0873f,
              float *speedAt2s = nullptr, float *endSpeed = nullptr, float *maxErr = nullptr, float startRate = 0.0f, Drive *run = nullptr)
{
    const float r = 0.029f, L = 0.048f, kb = 0.045f, kt = 0.064f, mw = 0.045f, iw = kt / 3470.0f;
    const float fric = 0.027f * kt, h = 1.0f / 9600.0f, g = 9.80665f;
    static float w[SpeedCurve::kMaxTaps];
    Balance b;
    const BalanceParams p = run ? run->p : BalanceParams();
    b.setCurve(w, (run ? run->c : SpeedCurve()).weights(w));
    const int stop = run ? static_cast<int>(9600 * run->seconds) : 9600 * 2;
    BalanceInput s{start, startRate, 0, 0, 0, 0};
    float i = 0, cmd = 0, wheel = 0;
    peakDeg = endDeg = 0;
    for (int n = 0; n < 9600 * 6; ++n) {
        if (n % 10 == 0) {
            BalanceInput m = s;
            m.phiDot = wheel + s.thetaDot;
            float l, rr;
            b.drive(n < stop ? drive : run ? run->after : 0.0f, 0.0f, m.psi, p, r, 10 * h);
            b.currents(m, p, l, rr);
            cmd = fminf(fmaxf(l, -p.v[P_IMAX]), p.v[P_IMAX]);
        }
        i += (cmd - i) * h / 0.0042f;
        wheel += (s.phiDot - s.thetaDot - wheel) * h / 0.005f;
        const float rel = s.phiDot - s.thetaDot;
        const float tau = 2.0f * (kt * i - fric * tanhf(rel / 0.5f));
        const float c = cosf(s.theta), sn = sinf(s.theta);
        const float a = (mb + 2 * mw) * r * r + 2 * iw, d = mb * L * r * c, e = mb * (L * L + kb * kb);
        const float f1 = tau + mb * L * r * sn * s.thetaDot * s.thetaDot, f2 = -tau + mb * g * L * sn;
        const float det = a * e - d * d;
        s.phiDot += h * (e * f1 - d * f2) / det;
        s.thetaDot += h * (a * f2 - d * f1) / det;
        s.phi += h * s.phiDot;
        s.theta += h * s.thetaDot;
        if (speedAt2s && n == 9600 * 2 - 1) *speedAt2s = s.phiDot * r;
        if (endSpeed) *endSpeed = s.phiDot * r;
        if (maxErr) *maxErr = fmaxf(*maxErr, fabsf(s.phiDot - b.speedRef()));
        const float t = fabsf(s.theta) * 57.29578f;
        if (run && n % 10 == 0) {
            run->v.push_back(s.phiDot * r);
            run->x.push_back(s.phi * r);
            run->lean.push_back(s.theta * 57.29578f);
            run->ref.push_back(b.speedRef() * r);
        }
        if (t > peakDeg) peakDeg = t;
        if (n > 9600 * 5 && t > endDeg) endDeg = t;
    }
}

void test_simulated_robot_balances()
{
    for (float m : {0.4f, 0.6f, 0.9f}) {
        float end, peak;
        simulate(m, end, peak);
        char msg[64];
        snprintf(msg, sizeof(msg), "%.1f kg: peak %.2f deg, last second %.2f deg", m, peak, end);
        TEST_MESSAGE(msg);
        TEST_ASSERT_TRUE(peak < 15.0f);
        TEST_ASSERT_TRUE(end < 2.0f);
    }
}

// Full joystick for 2 s, then let go: reaches the set speed, stops again.
void test_simulated_drive()
{
    for (float m : {0.4f, 0.6f, 0.9f}) {
        for (float dir : {1.0f, -1.0f}) {
            float end, peak, v2 = 0, vEnd = 0;
            simulate(m, end, peak, dir, 0.0f, &v2, &vEnd);
            char msg[96];
            snprintf(msg, sizeof(msg), "%.1f kg, %+.0f: %.3f m/s after 2 s, %.3f at the end, peak lean %.1f deg",
                     m, dir, v2, vEnd, peak);
            TEST_MESSAGE(msg);
            TEST_ASSERT_FLOAT_WITHIN(0.15f, BalanceParams().v[P_VMAX] * dir, v2);
            TEST_ASSERT_FLOAT_WITHIN(0.05f, 0.0f, vEnd);
            TEST_ASSERT_TRUE(peak < 18.0f);
        }
    }
}

// Runaway check (spec §7.7): balancing on the floor, pushed or driving at full
// joystick, stays well inside its limit.
void test_runaway_margin_on_the_floor()
{
    float worst = 0.0f;
    for (float m : {0.4f, 0.6f, 0.9f}) {
        for (float dir : {1.0f, -1.0f}) {
            float end, peak, err = 0.0f;
            simulate(m, end, peak, dir, 0.0f, nullptr, nullptr, &err);  // full joystick 2 s
            worst = fmaxf(worst, err);
            err = 0.0f;
            simulate(m, end, peak, 0.0f, 0.0f, nullptr, nullptr, &err, dir * 1.5f);  // a push: 1.5 rad/s of tilt
            worst = fmaxf(worst, err);
            TEST_ASSERT_TRUE(peak < 25.0f);  // it recovers from that push
        }
    }
    char msg[80];
    snprintf(msg, sizeof(msg), "worst speed error %.1f rad/s (limit %.0f)", worst, kRunawayRadS);
    TEST_MESSAGE(msg);
    TEST_ASSERT_TRUE(worst < 0.5f * kRunawayRadS);
}

// Picked up while balancing, held tilted 3 deg forward: the wheels spin up
// free (spin test: 3470 rad/s^2 per A, top speed 138 rad/s) and the check
// cuts the motors within half a second.
void test_runaway_trips_when_lifted()
{
    Balance b;
    BalanceParams p;
    SafetyGate::RunawayCheck rc;
    const float dt = 1.0f / 960.0f, top = 138.0f;
    float w = 0.0f, phi = 0.0f, t = 0.0f;
    bool tripped = false;
    for (; t < 2.0f && !tripped; t += dt) {
        const BalanceInput in{0.0524f, 0.0f, phi, w, 0.0f, 0.0f};
        float l, r;
        b.drive(0.0f, 0.0f, 0.0f, p, kWheelRadiusM, dt);
        b.currents(in, p, l, r);
        const float i = fminf(fmaxf(0.5f * (l + r), -p.v[P_IMAX]), p.v[P_IMAX]);
        w += 3470.0f * i * (1.0f - fabsf(w) / top) * dt;  // back-EMF limits the current near top speed
        phi += w * dt;
        tripped = rc.update(true, w - b.speedRef(), kRunawayRadS, kRunawayS, dt);
    }
    char msg[64];
    snprintf(msg, sizeof(msg), "tripped after %.2f s at %.0f rad/s", t, w);
    TEST_MESSAGE(msg);
    TEST_ASSERT_TRUE(tripped);
    TEST_ASSERT_TRUE(t < 0.5f);
}

void test_drive_signs()
{
    Balance b;
    BalanceParams p;
    p.v[P_SPEED] = p.v[P_POS] = 0.0f;
    const BalanceInput still{b.trim(p), 0, 0, 0, 0, 0};  // at its balance angle
    b.drive(1.0f, 0.0f, 0.0f, p, 0.029f, 0.01f);
    TEST_ASSERT_TRUE(b.thetaRef(p) > 0.0f && b.speedRef() > 0.0f);  // forward: leans forward
    Balance t;
    float l, r;
    t.drive(0.0f, 1.0f, 0.0f, p, 0.029f, 0.01f);
    t.currents(still, p, l, r);
    TEST_ASSERT_TRUE(r > 0 && l < 0);  // left turn: right wheel forward
}

// Set down 6 deg off the heading it had, held there by friction: at rest it is
// held, but a drive goes the way it faces. Turned aside while it drives, it
// comes back to that way, also when it turns round without stopping.
void test_drives_the_way_it_faces()
{
    Balance b;
    BalanceParams p;
    const float dt = 1.0f / 960.0f;
    auto turning = [&](float psi) {  // the current that turns it, left positive
        float l, r;
        b.currents({b.trim(p), 0, b.phiRef(), b.speedRef(), psi, 0}, p, l, r);
        return 0.5f * (r - l);
    };
    for (int i = 0; i < 960; ++i) b.drive(0.0f, 0.0f, 0.105f, p, 0.029f, dt);
    TEST_ASSERT_FLOAT_WITHIN(0.002f, -0.79f * 0.105f, turning(0.105f));
    b.drive(1.0f, 0.0f, 0.105f, p, 0.029f, dt);
    TEST_ASSERT_FLOAT_WITHIN(1e-4f, 0.0f, turning(0.105f));
    for (int i = 0; i < 960; ++i) b.drive(1.0f, 0.0f, 0.2f, p, 0.029f, dt);
    TEST_ASSERT_FLOAT_WITHIN(1e-4f, 0.0f, turning(0.105f));
    for (int i = 0; i < 2 * 960; ++i) b.drive(-1.0f, 0.0f, 0.2f, p, 0.029f, dt);
    TEST_ASSERT_FLOAT_WITHIN(1e-4f, 0.0f, turning(0.105f));
}

float highest(const std::vector<float> &v, float from, float to)
{
    float m = -1e9f;
    for (size_t i = static_cast<size_t>(from * 960); i < v.size() && i < static_cast<size_t>(to * 960); ++i) m = fmaxf(m, v[i]);
    return m;
}

// Half a metre per second and back to 0, as the guided test drives it (C-9).
Drive step(bool curve, float brake, float after = 0.0f)
{
    Drive d;
    d.p.v[P_VMAX]  = 0.5f;
    d.p.v[P_ACCEL] = 0.65f;
    d.p.v[P_BRAKE] = brake;
    d.c.on         = curve;
    d.seconds      = 2.5f;
    d.after        = after;
    float end, peak;
    simulate(0.6f, end, peak, 1.0f, d.p.v[P_TRIM] * 0.0174533f, nullptr, nullptr, nullptr, 0.0f, &d);
    return d;
}

void test_speed_curve_stops_the_overshoot()
{
    const Drive off = step(false, 0.65f), on = step(true, 0.65f);
    const float a = 200.0f * highest(off.v, 0, 2.5f) - 100.0f, b = 200.0f * highest(on.v, 0, 2.5f) - 100.0f;
    char msg[96];
    snprintf(msg, sizeof(msg), "over 0.5 m/s: %.0f %% without the curve, %.0f %% with it", a, b);
    TEST_MESSAGE(msg);
    TEST_ASSERT_TRUE(a > 15.0f);
    TEST_ASSERT_TRUE(b < 10.0f);                                   // the acceptance check
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 0.5f, on.ref[2400]);          // the target gets there
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 0.0f, on.ref[5000]);          // and back
}

void test_braking_stops_shorter()
{
    char msg[96];
    float before = 1e9f;
    for (float brake : {0.65f, 1.0f, 1.5f, 2.0f}) {
        const Drive d  = step(true, brake);
        const float on = highest(d.x, 2.5f, 6.0f) - d.x[2400];
        float back     = 0.0f;
        for (size_t i = 2400; i < d.lean.size(); ++i) back = fmaxf(back, -d.lean[i]);
        snprintf(msg, sizeof(msg), "%.2f m/s^2: rolls on %.0f cm, leans back %.1f deg", brake, 100 * on, back);
        TEST_MESSAGE(msg);
        TEST_ASSERT_TRUE(on < before);
        TEST_ASSERT_TRUE(back < 22.0f);  // the cut-out is at 25
        before = on;
    }
}

// Full forward to full back: brakes to a stop, then speeds up at Acceleration.
void test_turning_round()
{
    const Drive d = step(true, 1.5f, -1.0f);
    int stop = 0, back = 0;
    for (int i = 2400; i < static_cast<int>(d.ref.size()); ++i) {
        if (!stop && d.ref[i] < 0.0f) stop = i;
        if (!back && d.ref[i] < -0.499f) back = i;
    }
    // The ramp's own times, plus somewhere within the curve's 192 samples
    TEST_ASSERT_INT_WITHIN(100, 2496 + 960 * 0.5f / 1.5f, stop);
    TEST_ASSERT_INT_WITHIN(100, 2496 + 960 * (0.5f / 1.5f + 0.5f / 0.65f), back);
    for (float l : d.lean) TEST_ASSERT_TRUE(fabsf(l) < 20.0f);
}

// A new curve while it speeds up (another profile, a slider): no jump in the
// speed target, and it still ends at the asked speed.
void test_new_curve_without_a_jump()
{
    Balance b;
    BalanceParams p;
    static float w[2][SpeedCurve::kMaxTaps];
    SpeedCurve c[2];
    c[0].time = 60;
    c[1].on   = 0;
    const int n[2] = {c[0].weights(w[0]), c[1].weights(w[1])};
    const float dt = 1.0f / 960.0f;
    b.setCurve(w[0], n[0]);
    float was = 0.0f, worst = 0.0f;
    for (int i = 0; i < 3000; ++i) {
        if (i == 400) b.setCurve(w[1], n[1]);
        if (i == 700) b.setCurve(w[0], n[0]);
        b.drive(1.0f, 0.0f, 0.0f, p, 0.029f, dt);
        worst = fmaxf(worst, fabsf(b.speedRef() - was));
        was   = b.speedRef();
    }
    TEST_ASSERT_TRUE(worst < 6.0f * p.v[P_ACCEL] / 0.029f * dt);  // a jump would be hundreds of times the ramp's step
    TEST_ASSERT_FLOAT_WITHIN(0.01f, p.v[P_VMAX] / 0.029f, was);
}

// The page's own numbers (curve.ts) for the same curves.
void test_curve_matches_the_page()
{
    SpeedCurve pts, ex;
    const uint8_t at[4][2] = {{20, 5}, {45, 60}, {70, 60}, {100, 100}};
    memcpy(pts.pts, at, sizeof(at));
    pts.count = 4;
    pts.adv   = 1;
    ex.expo   = 30;
    TEST_ASSERT_TRUE(pts.valid() && ex.valid());
    const float want[8][3] = {{.1f, .020026f, .025119f}, {.2f, .05f, .076146f}, {.3f, .259763f, .145678f},
                              {.45f, .6f, .278702f}, {.55f, .6f, .384220f}, {.7f, .6f, .565141f},
                              {.85f, .75f, .771028f}, {.95f, .924074f, .921208f}};
    for (const auto &w : want) {
        TEST_ASSERT_FLOAT_WITHIN(1e-4f, w[1], pts.at(w[0]));
        TEST_ASSERT_FLOAT_WITHIN(1e-4f, w[2], ex.at(w[0]));
    }
    static float w[SpeedCurve::kMaxTaps];
    TEST_ASSERT_EQUAL(192, pts.weights(w));  // 0.20 s
    float sum = 0.0f;
    for (int i = 0; i < 192; ++i) {
        TEST_ASSERT_TRUE(w[i] >= -1e-6f);
        sum += w[i];
    }
    TEST_ASSERT_FLOAT_WITHIN(1e-4f, 1.0f, sum);
    ex.time = 60;
    TEST_ASSERT_EQUAL(SpeedCurve::kMaxTaps, ex.weights(w));
    ex.on = 0;
    TEST_ASSERT_EQUAL(1, ex.weights(w));
    TEST_ASSERT_EQUAL_FLOAT(1.0f, w[0]);
}

void test_curves_that_are_not()
{
    SpeedCurve c;
    c.time = 4;
    TEST_ASSERT_FALSE(c.valid());
    c.time = 20;
    c.adv  = 1;  // no points
    TEST_ASSERT_FALSE(c.valid());
    const uint8_t short_[1][2] = {{100, 90}}, back[3][2] = {{50, 60}, {70, 50}, {100, 100}};
    memcpy(c.pts, short_, 2);
    c.count = 1;  // never reaches the speed asked for
    TEST_ASSERT_FALSE(c.valid());
    memcpy(c.pts, back, 6);
    c.count = 3;  // goes down
    TEST_ASSERT_FALSE(c.valid());
}

int main()
{
    UNITY_BEGIN();
    RUN_TEST(test_signs);
    RUN_TEST(test_engage_needs_300ms_still_and_clear);
    RUN_TEST(test_params_clamped);
    RUN_TEST(test_slider_limits);
    RUN_TEST(test_simulated_robot_balances);
    RUN_TEST(test_simulated_drive);
    RUN_TEST(test_drive_signs);
    RUN_TEST(test_drives_the_way_it_faces);
    RUN_TEST(test_runaway_margin_on_the_floor);
    RUN_TEST(test_runaway_trips_when_lifted);
    RUN_TEST(test_speed_curve_stops_the_overshoot);
    RUN_TEST(test_braking_stops_shorter);
    RUN_TEST(test_turning_round);
    RUN_TEST(test_new_curve_without_a_jump);
    RUN_TEST(test_curve_matches_the_page);
    RUN_TEST(test_curves_that_are_not);
    return UNITY_END();
}
