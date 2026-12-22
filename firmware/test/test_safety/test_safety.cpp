// Safety gate reasons (spec §7.7), the battery guard (E-1) and the runaway
// check (E-2). The runaway margins against the simulated robot are in
// test_balance.
#include <unity.h>

#include "control/BatteryGuard.h"
#include "control/SafetyGate.h"

void setUp() {}
void tearDown() {}

using namespace SafetyGate;

Input allClear()
{
    Input in;
    in.enabled = in.leftRunning = in.rightRunning = in.poseValid = in.busOk = true;
    return in;
}
const Limits kLim = {0.436f, 0.524f};

void test_gate_open_and_clamped()
{
    float l = 3.0f, r = -3.0f;
    TEST_ASSERT_EQUAL_UINT16(0, apply(allClear(), kLim, 0.8f, l, r));
    TEST_ASSERT_EQUAL_FLOAT(0.8f, l);
    TEST_ASSERT_EQUAL_FLOAT(-0.8f, r);
}

void test_gate_new_reasons_force_zero()
{
    Input in = allClear();
    in.runaway = true;
    float l = 0.3f, r = 0.3f;
    TEST_ASSERT_EQUAL_UINT16(kRunaway, apply(in, kLim, 0.8f, l, r));
    TEST_ASSERT_EQUAL_FLOAT(0.0f, l);
    TEST_ASSERT_EQUAL_FLOAT(0.0f, r);
    in = allClear();
    in.battery = true;
    l = r = 0.3f;
    TEST_ASSERT_EQUAL_UINT16(kBattery, apply(in, kLim, 0.8f, l, r));
    TEST_ASSERT_EQUAL_FLOAT(0.0f, l);
}

void test_gate_nan_tilt_trips()
{
    Input in = allClear();
    in.tiltError = NAN;
    TEST_ASSERT_TRUE(reasons(in, kLim, 0, 0) & kTilt);
}

// 3S Li-ion (the robot's pack): warn 10.2 V, empty 9.0 V, critical 7.5 V.
constexpr int kLiIon = Battery::LiIon;

// Holds the voltage for secs at 1 kHz; returns the level.
BattLevel hold(BatteryGuard &g, float volts, float secs, bool low = false, bool crit = false)
{
    BattLevel l = BattLevel::None;
    for (int i = 0; i < static_cast<int>(secs * 1000); ++i) l = g.update(kLiIon, 3, volts, low, crit, 1e-3f);
    return l;
}

void test_battery_levels()
{
    BatteryGuard g;
    TEST_ASSERT_EQUAL(BattLevel::Ok, hold(g, 11.4f, 1));
    TEST_ASSERT_EQUAL(BattLevel::Low, hold(g, 10.1f, 10));
    TEST_ASSERT_EQUAL(BattLevel::Empty, hold(g, 8.9f, 10));
    TEST_ASSERT_EQUAL(BattLevel::Critical, hold(g, 7.4f, 10));
}

void test_battery_filter_ignores_a_sag()
{
    BatteryGuard g;
    hold(g, 10.3f, 10);  // above warn (10.2 V)
    // 0.5 s down at 8.5 V (hard acceleration): the 2 s filter keeps it above 9.0 V.
    TEST_ASSERT_EQUAL(BattLevel::Low, hold(g, 8.5f, 0.5f));
    TEST_ASSERT_EQUAL(BattLevel::Ok, hold(g, 10.5f, 10));
}

void test_battery_hysteresis_and_latch()
{
    BatteryGuard g;
    hold(g, 10.1f, 10);
    // Low clears only 0.15 V (3 x 0.05) above 10.2 V.
    TEST_ASSERT_EQUAL(BattLevel::Low, hold(g, 10.3f, 10));
    TEST_ASSERT_EQUAL(BattLevel::Ok, hold(g, 10.4f, 10));
    // Empty, then the pack recovers at rest to 9.8 V: still empty until charged.
    hold(g, 8.9f, 10);
    TEST_ASSERT_EQUAL(BattLevel::Empty, hold(g, 9.8f, 20));
    TEST_ASSERT_EQUAL(BattLevel::Ok, hold(g, 11.0f, 20));
}

void test_battery_driver_flags_count()
{
    BatteryGuard g;
    TEST_ASSERT_EQUAL(BattLevel::Empty, hold(g, 11.0f, 0.1f, true));
    BatteryGuard c;
    TEST_ASSERT_EQUAL(BattLevel::Critical, hold(c, 11.0f, 0.1f, false, true));
}

void test_battery_none_without_a_battery()
{
    BatteryGuard g;
    TEST_ASSERT_EQUAL(BattLevel::None, g.update(Battery::DcSupply, 3, 8.0f, false, false, 1e-3f));
    TEST_ASSERT_EQUAL(BattLevel::None, g.update(Battery::NotSet, 3, 8.0f, false, false, 1e-3f));
    TEST_ASSERT_EQUAL(BattLevel::None, g.update(-1, 0, 8.0f, false, false, 1e-3f));  // not read yet
    TEST_ASSERT_EQUAL(BattLevel::None, g.update(kLiIon, 3, 4.0f, false, false, 1e-3f));  // USB only
    TEST_ASSERT_FALSE(g.cut(true, false, 1e-3f));
}

void test_battery_controlled_stop()
{
    BatteryGuard g;
    hold(g, 8.5f, 10);
    TEST_ASSERT_TRUE(g.holdStill());
    TEST_ASSERT_TRUE(g.cut(false, false, 1e-3f));  // Waiting: doesn't start
    TEST_ASSERT_FALSE(g.cut(false, true, 1e-3f));  // test currents: allowed
    int ms = 0;
    while (!g.cut(true, false, 1e-3f) && ms < 10000) ++ms;
    TEST_ASSERT_INT_WITHIN(2, 5000, ms);  // holds still 5 s, then lets go
    BatteryGuard c;
    hold(c, 7.0f, 10);
    TEST_ASSERT_TRUE(c.cut(true, false, 1e-3f));  // critical: at once
    TEST_ASSERT_TRUE(c.cut(false, true, 1e-3f));
}

void test_runaway_needs_the_hold_time()
{
    RunawayCheck r;
    int ms = 0;
    while (!r.update(true, 80.0f, 60.0f, 0.3f, 1e-3f) && ms < 1000) ++ms;
    TEST_ASSERT_INT_WITHIN(2, 300, ms);
    RunawayCheck q;
    for (int i = 0; i < 1000; ++i) {
        // 0.2 s over, then back: never trips.
        TEST_ASSERT_FALSE(q.update(true, i % 400 < 200 ? 80.0f : 10.0f, 60.0f, 0.3f, 1e-3f));
    }
    RunawayCheck n;
    for (int i = 0; i < 1000; ++i) TEST_ASSERT_FALSE(n.update(false, 100.0f, 60.0f, 0.3f, 1e-3f));
    for (int i = 0; i < 1000; ++i) TEST_ASSERT_FALSE(n.update(true, NAN, 60.0f, 0.3f, 1e-3f));
}

int main()
{
    UNITY_BEGIN();
    RUN_TEST(test_gate_open_and_clamped);
    RUN_TEST(test_gate_new_reasons_force_zero);
    RUN_TEST(test_gate_nan_tilt_trips);
    RUN_TEST(test_battery_levels);
    RUN_TEST(test_battery_filter_ignores_a_sag);
    RUN_TEST(test_battery_hysteresis_and_latch);
    RUN_TEST(test_battery_driver_flags_count);
    RUN_TEST(test_battery_none_without_a_battery);
    RUN_TEST(test_battery_controlled_stop);
    RUN_TEST(test_runaway_needs_the_hold_time);
    return UNITY_END();
}
