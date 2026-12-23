// MiniFOC protocol, driver link (spec §4.2, §4.3), safety gate (§7.7) and
// telemetry framing (§8.4).
#include <unity.h>

#include "app/TelemetryFrame.h"
#include "can/DriverLink.h"
#include "can/MotorStart.h"
#include "control/SafetyGate.h"
#include "util/SpscRing.h"

void setUp() {}
void tearDown() {}

namespace {
void status(DriverLink &l, uint8_t st, uint32_t now, uint8_t flags = 0)
{
    const uint8_t d[7] = {0x03, st, flags, 0x2E, 0xE0, 0xFF, 0x9C};  // 12000 mV, -100 mA
    l.onFrame(d, 7, now);
}
void reply(DriverLink &l, uint8_t cmd, float v, uint32_t now)
{
    uint8_t d[5] = {cmd};
    Minifoc::putF32(&d[1], v);
    l.onFrame(d, 5, now);
}
DriverLink running(uint32_t now)
{
    DriverLink l;
    status(l, 2, now);
    return l;
}
SafetyGate::Input good()
{
    SafetyGate::Input in;
    in.enabled = in.leftRunning = in.rightRunning = in.poseValid = in.busOk = true;
    return in;
}
const SafetyGate::Limits kLim = {0.4363f, 0.5236f};
}  // namespace

void test_frames()
{
    const CanFrame f = Minifoc::currentFrame(1, 1.0f, -2.0f);
    const uint8_t want[8] = {0x3F, 0x80, 0, 0, 0xC0, 0, 0, 0};
    TEST_ASSERT_EQUAL_HEX16(0x010, f.id);
    TEST_ASSERT_EQUAL_HEX8_ARRAY(want, f.data, 8);
    const CanFrame p = Minifoc::setParam(2, 0x10, 1.0f);
    const uint8_t wantP[6] = {0x22, 0x10, 0x3F, 0x80, 0, 0};
    TEST_ASSERT_EQUAL_HEX16(0x022, p.id);
    TEST_ASSERT_EQUAL(6, p.len);
    TEST_ASSERT_EQUAL_HEX8_ARRAY(wantP, p.data, 6);
}

void test_velocity_and_status()
{
    DriverLink l;
    const uint8_t v[8] = {0x02, 0xC1, 0x20, 0, 0, 0xFE, 0x0C, 0xFF};  // -10 rad/s, -500 mA, -16 mA
    l.onFrame(v, 8, 0);
    TEST_ASSERT_EQUAL_FLOAT(-10.0f, l.velocity);
    TEST_ASSERT_FLOAT_WITHIN(1e-6f, -0.5f, l.iq);
    TEST_ASSERT_FLOAT_WITHIN(1e-6f, -0.016f, l.id);
    status(l, 1, 5, 0x04);
    TEST_ASSERT_EQUAL(12000, l.supplyMv);
    TEST_ASSERT_EQUAL(-100, l.inputMa);
    TEST_ASSERT_TRUE(l.state == LinkState::Idle);
    l.onFrame(v, 3, 6);  // short frame ignored
    TEST_ASSERT_EQUAL(1, l.velocityCount);
}

void test_offline_after_300ms()
{
    DriverLink l = running(1000);
    l.poll(1300);
    TEST_ASSERT_TRUE(l.state == LinkState::Running);
    l.poll(1301);
    TEST_ASSERT_TRUE(l.state == LinkState::Offline);
    TEST_ASSERT_EQUAL_FLOAT(0.0f, l.velocity);
    // Millisecond counter wrap.
    DriverLink w = running(0xFFFFFFF0u);
    w.poll(0x10);
    TEST_ASSERT_TRUE(w.state == LinkState::Running);
}

void test_start()
{
    DriverLink l;
    TEST_ASSERT_FALSE(l.canStart());
    status(l, 1, 0);
    TEST_ASSERT_TRUE(l.canStart());
    l.onStartSent(10);
    status(l, 1, 50);  // crossed with the command
    TEST_ASSERT_TRUE(l.state == LinkState::Starting);
    l.poll(7000);  // blocked, silent
    TEST_ASSERT_TRUE(l.state == LinkState::Starting);
    reply(l, 0x10, 1.0f, 7001);
    TEST_ASSERT_TRUE(l.state == LinkState::Running);
    l.poll(7200);
    TEST_ASSERT_TRUE(l.state == LinkState::Running);

    status(l, 1, 8000);  // reset
    TEST_ASSERT_TRUE(l.state == LinkState::Idle);
    l.onStartSent(8001);
    reply(l, 0x10, 0.0f, 8500);
    TEST_ASSERT_TRUE(l.state == LinkState::Fault);
    TEST_ASSERT_TRUE(l.canStart());

    l.onStartSent(9000);
    l.poll(19001);
    TEST_ASSERT_TRUE(l.state == LinkState::Fault);

    status(l, 1, 20000);
    l.onStartSent(20000);
    status(l, 1, 21100);  // never took it
    TEST_ASSERT_TRUE(l.state == LinkState::Idle);
}

void test_interval_confirmed_and_lost_on_reset()
{
    DriverLink l = running(0);
    uint8_t d[7] = {0x22, 0x10, 0};
    Minifoc::putF32(&d[3], 1.0f);
    l.onFrame(d, 7, 1);
    TEST_ASSERT_TRUE(l.intervalOk);
    status(l, 1, 100);
    TEST_ASSERT_FALSE(l.intervalOk);
}

void test_gate_each_reason_forces_zero()
{
    using namespace SafetyGate;
    struct Case { uint16_t bit; void (*set)(Input &); };
    const Case cases[] = {
        {kNotEnabled, [](Input &i) { i.enabled = false; }},
        {kLeftDriver, [](Input &i) { i.leftRunning = false; }},
        {kRightDriver, [](Input &i) { i.rightRunning = false; }},
        {kImuStale, [](Input &i) { i.cyclesWithoutImu = 4; }},
        {kPoseInvalid, [](Input &i) { i.poseValid = false; }},
        {kTilt, [](Input &i) { i.tiltError = -0.45f; }},
        {kTilt, [](Input &i) { i.tiltError = NAN; }},
        {kRingMode, [](Input &i) { i.ringMode = true; }},
        {kSideLean, [](Input &i) { i.lean = 0.6f; }},
        {kBusOff, [](Input &i) { i.busOk = false; }},
    };
    for (const Case &c : cases) {
        Input in = good();
        c.set(in);
        float l = 0.3f, r = -0.3f;
        TEST_ASSERT_EQUAL_HEX16(c.bit, apply(in, kLim, 0.5f, l, r));
        TEST_ASSERT_EQUAL_FLOAT(0.0f, l);
        TEST_ASSERT_EQUAL_FLOAT(0.0f, r);
    }
    float l = NAN, r = 0.1f;
    TEST_ASSERT_EQUAL_HEX16(kBadCommand, apply(good(), kLim, 0.5f, l, r));
    TEST_ASSERT_EQUAL_FLOAT(0.0f, l);
    TEST_ASSERT_EQUAL_FLOAT(0.0f, r);
}

// Runs the start for a time; what each driver does after its command: -1 it
// never takes it, 0 it fails, 1 it runs. Returns the commands sent.
int startFor(MotorStart &m, DriverLink (&l)[2], uint32_t &now, uint32_t ms, int left, int right, bool allowed = true)
{
    int sent = 0;
    for (const uint32_t end = now + ms; now < end; now += 20) {
        const uint8_t go = m.poll(l, allowed, now);
        for (int i = 0; i < 2; ++i) {
            if (!(go >> i & 1)) continue;
            ++sent;
            const int does = i ? right : left;
            if (does >= 0) l[i].state = does ? LinkState::Running : LinkState::Fault;
        }
    }
    return sent;
}

// Both start once, after they have been ready for kReadyMs; not again when
// one restarts later.
void test_motors_start_by_themselves()
{
    MotorStart m;
    DriverLink l[2];
    uint32_t now = 100;
    TEST_ASSERT_EQUAL(0, startFor(m, l, now, 5000, 1, 1));  // no batteries yet: Offline
    l[0].state = l[1].state = LinkState::Idle;
    TEST_ASSERT_EQUAL(0, startFor(m, l, now, MotorStart::kReadyMs - 100, 1, 1));
    TEST_ASSERT_EQUAL(2, startFor(m, l, now, 1000, 1, 1));
    l[1].state = LinkState::Idle;  // its settings were saved, or it was reset
    TEST_ASSERT_EQUAL(0, startFor(m, l, now, 20000, 1, 1));
}

void test_motor_start_gives_up()
{
    MotorStart m;
    DriverLink l[2];
    uint32_t now = 100;
    l[0].state = l[1].state = LinkState::Idle;
    TEST_ASSERT_EQUAL(MotorStart::kTries + 1, startFor(m, l, now, 60000, 1, 0));
    TEST_ASSERT_TRUE(l[0].state == LinkState::Running && l[1].state == LinkState::Fault);

    MotorStart lost;  // a command that never arrives counts as a try
    l[0].state = l[1].state = LinkState::Idle;
    TEST_ASSERT_EQUAL(2 * MotorStart::kTries, startFor(lost, l, now, 60000, -1, -1));
}

void test_motor_start_waits()
{
    MotorStart m;
    DriverLink l[2];
    uint32_t now = 100;
    l[0].state = l[1].state = LinkState::Idle;
    TEST_ASSERT_EQUAL(0, startFor(m, l, now, 20000, 1, 1, false));  // not paused, an update, a measurement
    l[0].flags = Minifoc::kFlagBatteryLow;
    l[1].flags = Minifoc::kFlagBatteryMismatch;
    TEST_ASSERT_EQUAL(0, startFor(m, l, now, 20000, 1, 1));
    l[0].flags = l[1].flags = 0;
    TEST_ASSERT_EQUAL(0, startFor(m, l, now, MotorStart::kReadyMs - 100, 1, 1));  // ready from now on
    TEST_ASSERT_EQUAL(2, startFor(m, l, now, 1000, 1, 1));
}

void test_gate_open_clamps()
{
    SafetyGate::Input in = good();
    in.cyclesWithoutImu  = 3;
    float l = 0.9f, r = -0.2f;
    TEST_ASSERT_EQUAL_HEX16(0, SafetyGate::apply(in, kLim, 0.5f, l, r));
    TEST_ASSERT_EQUAL_FLOAT(0.5f, l);
    TEST_ASSERT_EQUAL_FLOAT(-0.2f, r);
}

void test_telemetry_frame_and_ring()
{
    const uint8_t check[] = {'1', '2', '3', '4', '5', '6', '7', '8', '9'};
    TEST_ASSERT_EQUAL_HEX16(0x29B1, crc16Ccitt(check, 9));  // CRC-16/CCITT-FALSE check value
    ControlSample s{};
    uint8_t out[kSampleFrameBytes];
    encodeSample(s, out);
    TEST_ASSERT_EQUAL(68, out[2]);
    TEST_ASSERT_EQUAL(1, out[3]);

    SpscRing<int, 4> q;
    for (int i = 0; i < 4; ++i) TEST_ASSERT_TRUE(q.push(i));
    TEST_ASSERT_FALSE(q.push(9));
    int v = -1;
    for (int i = 0; i < 4; ++i) {
        TEST_ASSERT_TRUE(q.pop(v));
        TEST_ASSERT_EQUAL(i, v);
    }
    TEST_ASSERT_FALSE(q.pop(v));
}

// The Drivers page: what is asked for, and the replies.
void test_driver_settings()
{
    DriverLink l;
    l.node = 2;
    const uint8_t idle[] = {Minifoc::kStatus, Minifoc::kStateIdle, 0, 0x2C, 0x7E};
    l.onFrame(idle, 5, 0);

    CanFrame f = DriverConfig::request(2, DriverConfig::Battery);
    TEST_ASSERT_EQUAL_HEX16(0x022, f.id);
    TEST_ASSERT_EQUAL_HEX8(0x28, f.data[0]);
    TEST_ASSERT_EQUAL_HEX8(0x25, f.data[1]);
    f = DriverConfig::request(2, DriverConfig::Serial2);
    TEST_ASSERT_EQUAL_HEX8(0x27, f.data[0]);
    TEST_ASSERT_EQUAL_HEX8(7, f.data[1]);

    uint8_t r[8] = {0x28, 0x25, 0};
    Minifoc::putF32(&r[3], 2.0f);
    TEST_ASSERT_TRUE(isnan(l.cfg.param[DriverConfig::Battery]));
    l.onFrame(r, 7, 1);
    TEST_ASSERT_EQUAL_FLOAT(2.0f, l.cfg.param[DriverConfig::Battery]);
    TEST_ASSERT_TRUE(l.cfg.has(DriverConfig::Battery));

    const uint8_t p1[] = {0x27, 1, 'M', 'i', 'n', 'i', 'F', 'O'}, p2[] = {0x27, 2, 'C', 0, 0, 0, 0, 0};
    l.onFrame(p1, 8, 1);
    TEST_ASSERT_FALSE(l.cfg.has(DriverConfig::Name5));
    l.onFrame(p2, 8, 1);
    TEST_ASSERT_EQUAL_STRING("MiniFOC", l.cfg.name);
    TEST_ASSERT_TRUE(l.cfg.has(DriverConfig::Name5));  // pages 3-5 aren't needed
    const uint8_t bad[] = {0x27, 250, 1, 1, 1, 1, 1, 1};
    l.onFrame(bad, 8, 1);  // ignored

    // Refused change: the reply gives the value still in use.
    uint8_t w[8] = {0x22, 0x20, 2};
    Minifoc::putF32(&w[3], 3.0f);
    l.onFrame(w, 7, 1);
    TEST_ASSERT_EQUAL_FLOAT(3.0f, l.cfg.param[DriverConfig::LoopP]);
    TEST_ASSERT_EQUAL_UINT8(2, l.cfg.opStatus);

    // Live values get asked for again, but stay known.
    const uint8_t conf[] = {0x21, 1, 2, 0x0A, 0, 0, 0, 0};
    l.onFrame(conf, 8, 1);
    l.cfg.refreshLive();
    TEST_ASSERT_FALSE(l.cfg.has(DriverConfig::Flags));
    TEST_ASSERT_TRUE(l.cfg.knows(DriverConfig::Flags));
    TEST_ASSERT_EQUAL_HEX8(DriverConfig::kCfgAligned | DriverConfig::kCfgUnsaved, l.cfg.flags);

    // Measuring by itself: the robot must not balance meanwhile.
    const uint8_t cog[] = {0x29, 1, 0, 2, 35, 1, 12, 13};
    l.onFrame(cog, 8, 1);
    TEST_ASSERT_TRUE(l.cfg.measuring());
    TEST_ASSERT_EQUAL_UINT8(35, l.cfg.cogProgress);
    const uint8_t cogDone[] = {0x29, 0, 0, 4, 100, 1, 12, 13};
    l.onFrame(cogDone, 8, 1);
    TEST_ASSERT_FALSE(l.cfg.measuring());
    const uint8_t mid[] = {0x2A, 1, 0, 1, 0};
    l.onFrame(mid, 5, 1);
    TEST_ASSERT_TRUE(l.cfg.measuring());

    // Saved: it restarts, so everything is read again.
    const uint8_t saved[] = {0x24, 0};
    l.onFrame(saved, 2, 1);
    TEST_ASSERT_TRUE(l.state == LinkState::Offline);
    TEST_ASSERT_EQUAL_UINT32(0, l.cfg.have);
    TEST_ASSERT_EQUAL_UINT8(4, l.cfg.opCount);
    TEST_ASSERT_FALSE(l.cfg.measuring());

    // Waiting in its bootloader, then gone.
    const uint8_t boot[] = {0x03, 4, 0, 0, 0};
    l.onFrame(boot, 5, 10);
    l.poll(20);
    TEST_ASSERT_TRUE(l.inBootloader());
    l.poll(1000);
    TEST_ASSERT_FALSE(l.inBootloader());
}

int main()
{
    UNITY_BEGIN();
    RUN_TEST(test_frames);
    RUN_TEST(test_velocity_and_status);
    RUN_TEST(test_offline_after_300ms);
    RUN_TEST(test_start);
    RUN_TEST(test_interval_confirmed_and_lost_on_reset);
    RUN_TEST(test_gate_each_reason_forces_zero);
    RUN_TEST(test_motors_start_by_themselves);
    RUN_TEST(test_motor_start_gives_up);
    RUN_TEST(test_motor_start_waits);
    RUN_TEST(test_gate_open_clamps);
    RUN_TEST(test_telemetry_frame_and_ring);
    RUN_TEST(test_driver_settings);
    return UNITY_END();
}
