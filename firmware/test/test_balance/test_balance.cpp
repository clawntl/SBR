// Balance controller (spec §7.5, §7.6): signs, engage logic, and a nonlinear
// simulation of this robot (tools/model/robot.json) caught from a 5 deg lean.
#include <unity.h>

#include <cstdio>
#include <initializer_list>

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

// Final |theta| and peak, deg. mb: body mass.
// maxErr: the largest |phi' - speed reference|, rad/s (the runaway check's input).
void simulate(float mb, float &endDeg, float &peakDeg, float drive = 0.0f, float start = 0.0873f,
              float *speedAt2s = nullptr, float *endSpeed = nullptr, float *maxErr = nullptr, float startRate = 0.0f)
{
    const float r = 0.029f, L = 0.048f, kb = 0.045f, kt = 0.064f, mw = 0.045f, iw = kt / 3470.0f;
    const float fric = 0.027f * kt, h = 1.0f / 9600.0f, g = 9.80665f;
    Balance b;
    BalanceParams p;
    BalanceInput s{start, startRate, 0, 0, 0, 0};
    float i = 0, cmd = 0, wheel = 0;
    peakDeg = endDeg = 0;
    for (int n = 0; n < 9600 * 6; ++n) {
        if (n % 10 == 0) {
            BalanceInput m = s;
            m.phiDot = wheel + s.thetaDot;
            float l, rr;
            b.drive(n < 9600 * 2 ? drive : 0.0f, 0.0f, p, r, 10 * h);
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
        b.drive(0.0f, 0.0f, p, kWheelRadiusM, dt);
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
    b.drive(1.0f, 0.0f, p, 0.029f, 0.01f);
    TEST_ASSERT_TRUE(b.thetaRef(p) > 0.0f && b.speedRef() > 0.0f);  // forward: leans forward
    Balance t;
    float l, r;
    t.drive(0.0f, 1.0f, p, 0.029f, 0.01f);
    t.currents(still, p, l, r);
    TEST_ASSERT_TRUE(r > 0 && l < 0);  // left turn: right wheel forward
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
    RUN_TEST(test_runaway_margin_on_the_floor);
    RUN_TEST(test_runaway_trips_when_lifted);
    return UNITY_END();
}
