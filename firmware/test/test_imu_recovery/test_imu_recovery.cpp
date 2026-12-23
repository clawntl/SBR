// Host unit test for bringing a silent IMU back (spec §5.5).
#include <unity.h>

#include "imu/ImuRecovery.h"

void setUp() {}
void tearDown() {}

namespace {

using A = ImuRecovery::Action;
using R = ImuRecovery::StepResult;
constexpr int kSteps = 5;

// The control task and an IMU: cycles of 1 ms with data, 3 ms without.
struct Bench {
    ImuRecovery r;
    uint32_t ms     = 1000;
    bool setUp      = true;  // the IMU has its set-up
    bool answers    = true;  // WHO_AM_I is right
    bool motorsOff  = true;
    ImuLoss loss    = ImuLoss::Reset;
    int identifies = 0, steps = 0, restarts = 0, failSteps = 0;

    A cycle()
    {
        const uint32_t samples = setUp && answers && !r.settingUp() ? 1 : 0;
        ms += samples ? 1 : 3;
        const A a = r.update(samples, motorsOff, ms);
        if (a == A::Identify) {
            ++identifies;
            r.identified(answers, loss);
        } else if (a == A::Step) {
            ++steps;
            TEST_ASSERT_TRUE(r.settingUp());
            if (failSteps > 0) {
                --failSteps;
                r.stepDone(R::Failed, kSteps, ms);
            } else {
                if (r.step() == kSteps - 1) setUp = true;
                r.stepDone(R::Ok, kSteps, ms);
            }
        } else if (a == A::Restart) {
            ++restarts;
        }
        return a;
    }
    void start()
    {
        run(1000);
        TEST_ASSERT_EQUAL(1, restarts);  // settled
        restarts = 0;
    }
    void run(uint32_t forMs)
    {
        for (const uint32_t end = ms + forMs; static_cast<int32_t>(end - ms) > 0;) cycle();
    }
};

void test_nothing_while_it_works()
{
    Bench b;
    b.run(5000);
    TEST_ASSERT_EQUAL(0, b.identifies);
    TEST_ASSERT_FALSE(b.r.holdOff());
}

void test_start_up_waits_for_settled_samples()
{
    ImuRecovery r;
    for (uint32_t i = 1; i < ImuRecovery::kSettleSamples; ++i) {
        TEST_ASSERT_TRUE(r.update(1, true, 1000 + i) == A::None);
        TEST_ASSERT_TRUE(r.holdOff());
    }
    TEST_ASSERT_TRUE(r.update(1, true, 1050) == A::Restart);
    TEST_ASSERT_FALSE(r.holdOff());
    TEST_ASSERT_TRUE(r.update(1, true, 1051) == A::None);
    TEST_ASSERT_EQUAL(0, r.count());  // nothing to report
}

void test_a_short_dropout_is_left_alone()
{
    Bench b;
    b.start();
    b.answers = false;
    b.run(150);
    b.answers = true;
    b.run(1000);
    TEST_ASSERT_EQUAL(0, b.identifies);
    TEST_ASSERT_EQUAL(0, b.r.count());
}

void test_brings_back_a_reset_imu()
{
    Bench b;
    b.start();
    b.setUp = false;
    b.run(600);
    TEST_ASSERT_EQUAL(1, b.identifies);
    TEST_ASSERT_EQUAL(kSteps, b.steps);
    TEST_ASSERT_EQUAL(1, b.restarts);
    TEST_ASSERT_EQUAL(1, b.r.count());
    TEST_ASSERT_TRUE(b.r.loss() == ImuLoss::Reset);
    TEST_ASSERT_UINT32_WITHIN(40, 315, b.r.silentMs());  // 250 + 15 + 48
    b.run(2000);
    TEST_ASSERT_EQUAL(1, b.restarts);
    // and again the next time
    b.setUp = false;
    b.loss  = ImuLoss::Changed;
    b.run(600);
    TEST_ASSERT_EQUAL(2, b.r.count());
    TEST_ASSERT_TRUE(b.r.loss() == ImuLoss::Changed);
}

void test_never_while_the_motors_run()
{
    Bench b;
    b.start();
    b.setUp     = false;
    b.motorsOff = false;
    b.run(2000);
    TEST_ASSERT_EQUAL(0, b.identifies);
    b.motorsOff = true;
    b.run(300);
    TEST_ASSERT_EQUAL(1, b.r.count());
}

void test_keeps_trying_while_it_doesnt_answer()
{
    Bench b;
    b.start();
    b.setUp = b.answers = false;
    b.run(3000);
    TEST_ASSERT_INT_WITHIN(2, 11, b.identifies);
    TEST_ASSERT_EQUAL(0, b.steps);
    b.answers = true;
    b.run(700);
    TEST_ASSERT_EQUAL(1, b.r.count());
    TEST_ASSERT_TRUE(b.r.loss() == ImuLoss::NoAnswer);  // what it was at first
}

void test_a_failed_step_starts_again()
{
    Bench b;
    b.start();
    b.setUp     = false;
    b.failSteps = 2;
    b.run(1300);
    TEST_ASSERT_EQUAL(3, b.identifies);
    TEST_ASSERT_EQUAL(1, b.r.count());
}

void test_a_busy_step_gives_up()
{
    ImuRecovery r;
    r.update(1, true, 1000);
    TEST_ASSERT_TRUE(r.update(0, true, 1250) == A::Identify);
    r.identified(true, ImuLoss::Reset);
    int n = 0;
    for (; r.settingUp() && n < 100; ++n) r.stepDone(R::Busy, kSteps, 1250 + n);
    TEST_ASSERT_EQUAL(ImuRecovery::kMaxBusy, n);
}

void test_samples_dont_count_until_settled()
{
    ImuRecovery r;
    r.update(1, true, 1000);
    r.update(0, true, 1250);
    r.identified(true, ImuLoss::Reset);
    for (int i = 0; i < kSteps; ++i) r.stepDone(R::Ok, kSteps, 1251);
    for (uint32_t i = 1; i < ImuRecovery::kSettleSamples; ++i) {
        TEST_ASSERT_TRUE(r.update(1, true, 1251 + i) == A::None);
        TEST_ASSERT_TRUE(r.holdOff());
    }
    TEST_ASSERT_TRUE(r.update(1, true, 1300) == A::Restart);
    TEST_ASSERT_FALSE(r.holdOff());
}

void test_set_up_but_no_samples_tries_again()
{
    ImuRecovery r;
    r.update(1, true, 1000);
    r.update(0, true, 1250);
    r.identified(true, ImuLoss::Intact);
    for (int i = 0; i < kSteps; ++i) r.stepDone(R::Ok, kSteps, 1250);
    TEST_ASSERT_TRUE(r.update(0, true, 1250 + ImuRecovery::kVerifyMs) == A::None);
    TEST_ASSERT_FALSE(r.holdOff());
    TEST_ASSERT_TRUE(r.update(0, true, 1250 + ImuRecovery::kVerifyMs + ImuRecovery::kRetryMs) == A::Identify);
}

void test_the_clock_wraps()
{
    Bench b;
    b.ms = 0xFFFFFFFFu - 1100;
    b.start();
    b.setUp = false;
    b.run(600);
    TEST_ASSERT_EQUAL(1, b.r.count());
}

void test_tells_a_reset_from_a_corrupted_write()
{
    ImuRegs def, cfg;
    def.v[17] = 0x44;
    cfg       = def;
    cfg.v[15] = cfg.v[16] = 0x08;
    cfg.v[ImuRegs::kIfCfg] = 1;
    TEST_ASSERT_TRUE(imuLoss(cfg, def, cfg) == ImuLoss::Intact);
    // whether the IMU had just been powered up when the defaults were read, or not
    for (uint8_t at = 0; at < 2; ++at) {
        def.v[ImuRegs::kIfCfg] = at;
        ImuRegs r = def;
        r.v[ImuRegs::kIfCfg] = 0;
        TEST_ASSERT_TRUE(imuLoss(r, def, cfg) == ImuLoss::NoPower);
        r.v[ImuRegs::kIfCfg] = 1;
        TEST_ASSERT_TRUE(imuLoss(r, def, cfg) == ImuLoss::Reset);
    }
    ImuRegs half = cfg;
    half.v[16]   = 0;
    TEST_ASSERT_TRUE(imuLoss(half, def, cfg) == ImuLoss::Changed);
    TEST_ASSERT_TRUE(imuLoss(ImuRegs(), def, cfg) == ImuLoss::Changed);  // zeros over everything
}

}  // namespace

int main(int, char **)
{
    UNITY_BEGIN();
    RUN_TEST(test_nothing_while_it_works);
    RUN_TEST(test_start_up_waits_for_settled_samples);
    RUN_TEST(test_a_short_dropout_is_left_alone);
    RUN_TEST(test_brings_back_a_reset_imu);
    RUN_TEST(test_never_while_the_motors_run);
    RUN_TEST(test_keeps_trying_while_it_doesnt_answer);
    RUN_TEST(test_a_failed_step_starts_again);
    RUN_TEST(test_a_busy_step_gives_up);
    RUN_TEST(test_samples_dont_count_until_settled);
    RUN_TEST(test_set_up_but_no_samples_tries_again);
    RUN_TEST(test_the_clock_wraps);
    RUN_TEST(test_tells_a_reset_from_a_corrupted_write);
    return UNITY_END();
}
