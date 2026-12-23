#include "control/ControlTask.h"

#include <driver/gpio.h>
#include <esp_attr.h>
#include <esp_timer.h>
#include <freertos/FreeRTOS.h>
#include <freertos/queue.h>
#include <freertos/task.h>
#include <math.h>

#include <atomic>

#include "Config.h"
#include "PinConfig.h"
#include "app/TelemetryFrame.h"
#include "can/CanBus.h"
#include "control/ParamBlend.h"
#include "control/SafetyGate.h"
#include "est/GravityFilter.h"
#include "est/GroundSpeed.h"
#include "imu/FifoDecoder.h"
#include "imu/Lsm6dsv16x.h"
#include "util/Snapshot.h"
#include "util/Hot.h"
#include "util/SpscRing.h"
#include "util/Wrap.h"

namespace {

constexpr uint32_t kIntTimeoutMs    = 3;   // about 3 IMU periods
constexpr uint32_t kWhoAmIPerCycle  = 8;
constexpr int kMaxDrainPasses       = 4;
constexpr float kDegToRad           = 0.017453292519943f;
// IMU timestamp counter: 48 ticks per 960 Hz sample, from the same clock as
// the ODR (so INTERNAL_FREQ_FINE scales both). Checked with `imu`.
constexpr float kTsTicksPerSecond   = 46080.0f;

enum class ReqKind : uint8_t { Diag, WhoAmI, Zero, PeakStart, StartDrivers, TestCurrent, ResetTiming, Balance, SetParam, BlendParam, Drive, GyroZero, RefreshDrivers, AccelPose, AccelCal, Curve, LoseImu };
struct Request {
    ReqKind kind;
    uint32_t arg;
    uint32_t id;
    float left = 0.0f, right = 0.0f;
};

TaskHandle_t gTask    = nullptr;
QueueHandle_t gQueue  = nullptr;
::Snapshot<ControlTask::Snapshot> gSnap;
::Snapshot<ControlTask::WhoAmIResult> gWho;
volatile uint32_t gIntUs  = 0;  // last INT1 time, us
volatile bool gStop       = false;  // `stop` or BOOT: works even with a full request queue
volatile bool gSampling   = false;
SpscRing<ControlSample, 256> gSamples;
float gStartMountPitch    = 0.0f;
Vec3 gStartGyroBias;
AccelCal gStartAccelCal;
::Snapshot<AccelCal> gAccelCalIn;  // setAccelCal -> the AccelCal request
BalanceParams gStartParams;

// The speed curve in use, and its weights: the control task reads one set
// while setCurve fills the other.
SpeedCurve gCurve;
float gWeights[2][SpeedCurve::kMaxTaps];  // internal RAM (.bss)
int gTaps[2] = {1, 1};
int gCurveSet = 0;                        // the set last sent
std::atomic<int> gCurveUsed{0};           // the set the control task uses

void IRAM_ATTR int1Isr(void *)
{
    gIntUs              = static_cast<uint32_t>(esp_timer_get_time());
    BaseType_t woken    = pdFALSE;
    vTaskNotifyGiveFromISR(gTask, &woken);
    portYIELD_FROM_ISR(woken);
}

RingProfile ringProfile()
{
    RingProfile p;
    p.a               = kRingHalfWidthM;
    p.b               = kRingHalfHeightM;
    p.cutRadius       = 0.5f * kRingCutDiameterM;
    p.flatAngle       = kRingFlatAngleDeg * kDegToRad;
    p.flatFromAxle    = kRingFlatFromAxleM;
    p.flatInnerFillet = kRingFlatInnerFilletM;
    p.flatOuterFillet = kRingFlatOuterFilletM;
    return p;
}

GravityFilterConfig filterConfig(bool leverArm)
{
    GravityFilterConfig c;
    c.kp            = kFilterKp;
    c.ki            = kFilterKi;
    c.alphaCutoffHz = kFilterAlphaCutoffHz;
    c.leverArm      = leverArm;
    c.rImu          = Vec3(kImuPosM[0], kImuPosM[1], kImuPosM[2]);
    c.dC            = kAxleToRingCentreM;
    c.ring          = ringProfile();
    return c;
}

// State owned by the control task.
struct State {
    ControlTask::Snapshot snap{};
    FifoDecoder decoder;
    uint32_t pairsThisDrain = 0;
    uint32_t spiUs          = 0;  // time in FIFO reads this cycle
    bool overrunLatched     = false;
    uint32_t lastSentUs     = 0;

    // Wheels (spec §6.2) and currents.
    float shaftAngle    = 0.0f;  // wheels relative to the body, integrated
    float meanPhiDot    = 0.0f;  // both wheels as measured, slipping or not
    GroundSpeed ground;
    float dvImu = 0.0f;  // m/s, the IMU's forward acceleration summed over this cycle's samples
    float vGround       = 0.0f, vDot = 0.0f;
    float testL = 0.0f, testR = 0.0f;
    uint32_t testMs     = 0;
    uint32_t noImuCycles = 0;
    ImuRecovery recovery;
    Balance balance;
    ParamBlend blend;
    BatteryGuard battery;
    SafetyGate::RunawayCheck runaway;
    uint32_t heardMs[16] = {};
    GyroZero gyroZero;
    GyroZero accelPose;  // `accelcal add`: its mean accel, raw sensor axes
    float accOff[3] = {0.0f, 0.0f, 0.0f}, accScale[3] = {1.0f, 1.0f, 1.0f};  // AccelCal
    GyroZero rest;          // measures the gyro bias whenever the robot lies still
    bool biasKnown = false;  // stored, or measured since the start
    float driveFwd = 0.0f, driveLeft = 0.0f;
    uint32_t driveMs = 0, driveHoldMs = 0;

    // Estimator.
    GravityFilter filter{filterConfig(true)};
    GravityFilter filterNoComp{filterConfig(false)};
    ContactMode mode = ContactMode::Wheel;
    float thetaC     = 0.0f;
    float hyst       = 0.0f;
    float mount      = 0.0f;   // mounting offset about y, rad
    float mountC = 1.0f, mountS = 0.0f;  // its cosine and sine (toBody, every sample)
    float nominalDt  = 0.0f;
    float tickS      = 0.0f;
    bool haveTs      = false;
    uint32_t lastTs  = 0;
    float thetaSflp  = NAN;    // NaN unless diag
    bool diag        = false;  // Stage 3's diagnostics: filterNoComp and SFLP gravity
    bool sflpZeroDue = false;  // peak window: take sflp0 at the first gravity sample

    // Peak-error window.
    float thetaGyro = 0.0f, thetaGyro0 = 0.0f, noComp0 = 0.0f, sflp0 = 0.0f;

    // WHO_AM_I request in progress.
    uint32_t whoRemaining = 0;
    ControlTask::WhoAmIResult who{};

    void init(float mountPitch)
    {
        setMount(mountPitch);
        const float odr = Lsm6dsv16x::kOdrHz * (1.0f + 0.0013f * Lsm6dsv16x::freqFine());
        nominalDt = 1.0f / odr;
        tickS     = 1.0f / (kTsTicksPerSecond * (1.0f + 0.0013f * Lsm6dsv16x::freqFine()));
        thetaC = ControlTask::robotWheelContactLimit();
        snap.est.thetaC = thetaC;
        hyst      = kModeHysteresisDeg * kDegToRad;
        snap.est.mountPitch = mount;
        setGyroBias(rotateY(gStartGyroBias, mount));
        biasKnown = dot(gStartGyroBias, gStartGyroBias) > 0.0f;
        setAccelCal(gStartAccelCal);
    }

    void setAccelCal(const AccelCal &c)
    {
        const float o[3] = {c.offset.x, c.offset.y, c.offset.z}, k[3] = {c.scale.x, c.scale.y, c.scale.z};
        for (int i = 0; i < 3; ++i) {
            accOff[i]   = o[i];
            accScale[i] = k[i];
        }
    }

    void setGyroBias(const Vec3 &b)
    {
        filter.setBias(b);
        filterNoComp.setBias(b);
    }

    void setMount(float m)
    {
        mount  = m;
        mountC = cosf(m);
        mountS = sinf(m);
    }

    // Sensor axes -> body axes (R_sb), then the mounting offset (rotateY).
    SBR_HOT Vec3 toBody(const float s[3]) const
    {
        float b[3];
        applyAxisMap(kRsb, s, b);
        return {mountC * b[0] + mountS * b[2], b[1], -mountS * b[0] + mountC * b[2]};
    }

    float sampleDt(uint32_t ts)
    {
        float dt = nominalDt;
        if (haveTs) {
            dt = static_cast<float>(ts - lastTs) * tickS;  // wraps correctly
            if (dt < 0.5f * nominalDt || dt > 4.5f * nominalDt) {
                ++snap.imu.dtGlitches;
                dt = nominalDt;
            }
        }
        haveTs = true;
        lastTs = ts;
        return dt;
    }

    void updatePeak(float dt)
    {
        ControlTask::PeakStats &p = snap.peak;
        if (!p.active) return;
        p.seconds += dt;
        thetaGyro += filter.thetaDot() * dt;
        const float swing  = fabsf(wrapPi(thetaGyro - thetaGyro0));
        const float comp   = fabsf(wrapPi(filter.theta() - thetaGyro));
        const float noComp = fabsf(wrapPi(filterNoComp.theta() - thetaGyro) - noComp0);
        if (sflpZeroDue && !isnan(thetaSflp)) {
            sflp0       = wrapPi(thetaSflp - thetaGyro);
            sflpZeroDue = false;
        }
        const float sflp = sflpZeroDue ? 0.0f : fabsf(wrapPi(thetaSflp - thetaGyro) - sflp0);
        if (swing > p.swing) p.swing = swing;
        if (comp > p.comp) p.comp = comp;
        if (noComp > p.noComp) p.noComp = noComp;
        if (sflp > p.sflp) p.sflp = sflp;
    }

    // Stage 3's diagnostics on or off. On: the second filter starts as a copy
    // of the main one (with compensation off), the SFLP gravity vector goes
    // into the FIFO and counts once it arrives.
    void setDiag(bool on)
    {
        if (on == diag) return;
        if (on) {
            filterNoComp = filter;
            filterNoComp.setConfig(filterConfig(false));
        }
        if (!Lsm6dsv16x::setGravityBatch(on)) ++snap.imu.spiErrors;
        thetaSflp = NAN;
        diag      = on;
        snap.diag = on;
        if (!on) snap.peak.active = false;  // its no-comp and SFLP errors stop with it
    }

    void startPeak()
    {
        setDiag(true);
        snap.peak        = {};
        snap.peak.active = true;
        thetaGyro = thetaGyro0 = filter.theta();
        noComp0     = wrapPi(filterNoComp.theta() - thetaGyro);
        sflpZeroDue = true;
    }

    // The IMU's samples have settled, at start-up or after it was set up again
    // (the robot can have been moved in between): the tilt starts from gravity
    // here. The gyro bias stays.
    void restartEstimate()
    {
        const Vec3 bias = filter.bias();
        filter.reset();
        filterNoComp.reset();
        setGyroBias(bias);
        rest.cancel();
        haveTs = false;
        if (diag && !Lsm6dsv16x::setGravityBatch(true)) ++snap.imu.spiErrors;
        thetaSflp        = NAN;
        snap.peak.active = false;
    }

    // `zero [deg]`: theta = target (rad) now.
    void zero(float target)
    {
        const float d = wrapPi(filter.theta() - target);
        setMount(wrapPi(mount + d));
        filter.rotateAboutY(d);
        filterNoComp.rotateAboutY(d);
        snap.est.mountPitch = mount;
    }

    void publishEstimate(float dt)
    {
        ControlTask::Estimate &e = snap.est;
        e.theta       = filter.theta();
        e.thetaDot    = filter.thetaDot();
        e.lambda      = filter.lambda();
        e.psi         = filter.psi();
        e.psiDot      = filter.psiDot();
        e.poseValid   = filter.poseValid();
        e.ringMode    = mode == ContactMode::Ring;
        e.bias[0]     = filter.bias().x;
        e.bias[1]     = filter.bias().y;
        e.bias[2]     = filter.bias().z;
        e.accelTrust  = filter.accelTrust();
        e.thetaNoComp = diag ? filterNoComp.theta() : NAN;
        e.thetaSflp   = thetaSflp;
        e.dt          = dt;
    }

    // Where the gyro bias comes from: with the motors off, 3 s of lying still
    // measure all three axes; being handled teaches nothing (GravityFilter.h).
    // While balancing, gravity keeps the axle's up to date.
    BiasLearn learnBias(const Vec3 &g, const Vec3 &a, float dt)
    {
        if (snap.state == RunState::Active || snap.state == RunState::Test) {
            rest.cancel();
        } else if (rest.state() == GyroZeroState::Busy) {
            rest.add(g, a, dt);
        } else {
            if (rest.state() == GyroZeroState::Done) {
                setGyroBias(rest.bias());
                biasKnown = true;
            }
            rest.start();
        }
        if (!biasKnown) return BiasLearn::All;
        return snap.state == RunState::Active ? BiasLearn::Axle : BiasLearn::None;
    }

    // FifoDecoder sink.
    void onPair(const ImuPair &p)
    {
        float gs[3], raw[3], as[3];
        for (int i = 0; i < 3; ++i) {
            gs[i]  = p.gyro[i] * (Lsm6dsv16x::kGyroDpsPerLsb * kDegToRad);
            raw[i] = p.accel[i] * Lsm6dsv16x::kAccelGPerLsb;
            as[i]  = (raw[i] - accOff[i]) * accScale[i];
        }
        const float dt = sampleDt(p.ts);
        const Vec3 g = toBody(gs);
        const Vec3 a = toBody(as);
        accelPose.add(g, Vec3(raw[0], raw[1], raw[2]), dt);
        snap.gyro[0]  = g.x; snap.gyro[1]  = g.y; snap.gyro[2]  = g.z;
        snap.accel[0] = a.x; snap.accel[1] = a.y; snap.accel[2] = a.z;
        snap.imuTs    = p.ts;
        ++snap.imu.pairs;
        ++pairsThisDrain;

        // One estimator update per accel + gyro pair (spec §5.2 step 4).
        GravityInput in;
        in.gyro  = g;
        in.accel = a * GravityFilter::kG;
        in.dt    = dt;
        in.mode  = mode;
        gyroZero.add(g, a, dt);
        in.learn = learnBias(g, a, dt);
        in.v     = vGround;
        in.vDot  = vDot;
        filter.update(in);
        dvImu += filter.forward(in.accel) * dt;
        if (diag) filterNoComp.update(in);
        mode = nextContactMode(mode, filter.theta(), thetaC, hyst);

        updatePeak(dt);
        publishEstimate(dt);
    }
    void onGravity(const int16_t v[3])
    {
        float gs[3];
        for (int i = 0; i < 3; ++i) gs[i] = v[i] * (Lsm6dsv16x::kSflpGravMgPerLsb * 0.001f);
        const Vec3 g = toBody(gs);
        snap.gravity[0] = g.x; snap.gravity[1] = g.y; snap.gravity[2] = g.z;
        thetaSflp = atan2f(-g.x, g.z);  // same convention as the accelerometer
        ++snap.gravityCount;
    }
    void onGame(const uint16_t[3]) {}  // the game vector is never batched
    void onBadTag(uint8_t) { ++snap.imu.badTags; }
    void onUnpaired() { ++snap.imu.unpaired; }
};

uint32_t nowMs() { return static_cast<uint32_t>(esp_timer_get_time() / 1000); }

// Sets a silent IMU up again (ImuRecovery.h, spec §5.5), only with the motors
// off: after a dropout the gate has cut them already. One step per cycle, so
// the 0 A frames keep going out. True: this cycle's samples don't count.
SBR_HOT bool recoverImu(State &s)
{
    const uint32_t now = nowMs();
    switch (s.recovery.update(s.pairsThisDrain, s.snap.state != RunState::Active, now)) {
        case ImuRecovery::Action::None:
            break;
        case ImuRecovery::Action::Identify: {
            ImuLoss loss = ImuLoss::None;
            ImuRegs regs;
            const bool answers = Lsm6dsv16x::identify(loss, regs);
            s.recovery.identified(answers, loss);
            if (answers) s.snap.imuBack.regs = regs;
            break;
        }
        case ImuRecovery::Action::Step:
            s.recovery.stepDone(Lsm6dsv16x::configStep(s.recovery.step()), Lsm6dsv16x::configSteps(), now);
            break;
        case ImuRecovery::Action::Restart:
            s.restartEstimate();
            s.snap.imuBack.loss     = s.recovery.loss();
            s.snap.imuBack.silentMs = s.recovery.silentMs();
            s.snap.imuBack.count    = s.recovery.count();
            return true;
    }
    return s.recovery.holdOff();
}

void drainCan(State &s)
{
    const uint32_t now = nowMs();
    CanFrame f;
    while (CanBus::receive(f)) {
        const int node = f.id - Minifoc::kIdTelemetryBase;
        if (node >= 1 && node <= 15 && f.len > 0 && f.data[0] == Minifoc::kStatus) s.heardMs[node] = now | 1;
        for (DriverLink &l : s.snap.link) {
            if (f.id == Minifoc::kIdTelemetryBase + l.node) l.onFrame(f.data, f.len, now);
        }
    }
    for (DriverLink &l : s.snap.link) l.poll(now);
    uint16_t heard = 0;
    for (int n = 1; n <= 15; ++n) {
        if (s.heardMs[n] != 0 && now - s.heardMs[n] < 500) heard |= 1u << n;
    }
    s.snap.heard = heard;
}

constexpr GroundSpeed::Config kGround = {kWheelRadiusM, 0.5f * kTrackM / kWheelRadiusM, kSlipRadS, kSpeedCrossoverHz, kWheelPull};

// Wheel angle and speed relative to the world (spec §6.2), and the ground
// speed for the filter's lever-arm compensation.
void updateWheels(State &s)
{
    const float dt    = s.pairsThisDrain > 0 ? s.pairsThisDrain * s.snap.est.dt : s.nominalDt;
    const float body  = s.filter.thetaDot();
    const float left  = s.snap.link[0].velocity + body, right = s.snap.link[1].velocity + body;
    s.meanPhiDot      = 0.5f * (left + right);
    const float swing = kImuPosM[2] * body * cosf(s.filter.theta());  // the IMU sits above the axle
    s.snap.phiDot     = s.ground.update(left, right, s.filter.psiDot(), s.dvImu, swing, s.snap.state == RunState::Active, kGround, dt);
    s.dvImu           = 0.0f;
    s.shaftAngle += (s.snap.phiDot - body) * dt;
    s.snap.phi = s.shaftAngle + s.filter.theta();

    // Test currents are for wheels off the floor: then the wheels say nothing
    // about how the robot moves.
    const bool rolling = s.snap.link[0].state == LinkState::Running &&
                         s.snap.link[1].state == LinkState::Running &&
                         s.snap.state != RunState::Test;
    const float v = rolling ? kWheelRadiusM * s.snap.phiDot : 0.0f;
    const float k = 1.0f - expf(-6.2831853f * kAccelRefCutoffHz * dt);
    s.vDot += k * ((v - s.vGround) / dt - s.vDot);
    if (!rolling) s.vDot = 0.0f;
    s.vGround = v;
}

// Gyro zeroing (page, `gyrozero`): only with the motors off, as the result is
// then saved and the robot has to lie still anyway.
void updateGyroZero(State &s)
{
    if (s.gyroZero.state() != GyroZeroState::Busy && s.snap.gyroZero.state != GyroZeroState::Busy) return;
    if (s.snap.state != RunState::Disabled) s.gyroZero.cancel();
    s.gyroZero.tick(s.pairsThisDrain > 0 ? s.pairsThisDrain * s.snap.est.dt : kIntTimeoutMs * 1e-3f);
    ControlTask::GyroZeroStatus &z = s.snap.gyroZero;
    z.state = s.gyroZero.state();
    if (z.state == GyroZeroState::Busy) return;
    ++z.count;
    z.noise = s.gyroZero.noise();
    if (z.state != GyroZeroState::Done) return;
    const Vec3 &b = s.gyroZero.bias();
    s.setGyroBias(b);
    const Vec3 stored = rotateY(b, -s.mount);
    z.bias[0] = stored.x; z.bias[1] = stored.y; z.bias[2] = stored.z;
}

// A still pose for `accelcal add`: like gyro zeroing, only while Disabled.
void updateAccelPose(State &s)
{
    if (s.accelPose.state() != GyroZeroState::Busy && s.snap.accelPose.state != GyroZeroState::Busy) return;
    if (s.snap.state != RunState::Disabled) s.accelPose.cancel();
    s.accelPose.tick(s.pairsThisDrain > 0 ? s.pairsThisDrain * s.snap.est.dt : kIntTimeoutMs * 1e-3f);
    ControlTask::AccelPoseStatus &z = s.snap.accelPose;
    z.state = s.accelPose.state();
    if (z.state == GyroZeroState::Busy) return;
    ++z.count;
    if (z.state != GyroZeroState::Done) return;
    const Vec3 a = s.accelPose.accel();
    z.accel[0] = a.x; z.accel[1] = a.y; z.accel[2] = a.z;
}

// A driver is measuring its motor: it turns it by itself, and any current of
// ours would spoil that.
bool measuring(const ControlTask::Snapshot &sn) { return sn.link[0].cfg.measuring() || sn.link[1].cfg.measuring(); }

// The battery as the drivers measure it and are set up for (spec §7.7).
void updateBattery(State &s, float dt)
{
    ControlTask::Snapshot &sn = s.snap;
    float sum = 0.0f;
    int heard = 0;
    bool low = false, critical = false;
    for (const DriverLink &l : sn.link) {
        if (l.state == LinkState::Offline || l.supplyMv < 1000) continue;
        sum += l.supplyMv * 1e-3f;
        ++heard;
        low |= (l.flags & Minifoc::kFlagBatteryLow) != 0;
        critical |= (l.flags & Minifoc::kFlagBatteryCritical) != 0;
    }
    // The setting from the first driver that says (both should match).
    const DriverConfig &c = sn.link[isnan(sn.link[0].cfg.param[DriverConfig::Battery]) ? 1 : 0].cfg;
    const float type = c.param[DriverConfig::Battery], cells = c.param[DriverConfig::Cells];
    s.battery.update(isnan(type) ? -1 : static_cast<int>(type), isnan(cells) ? 0 : static_cast<int>(cells),
                     heard ? sum / heard : 0.0f, low, critical, dt);
    sn.batt         = s.battery.level();
    sn.battVolts    = s.battery.volts();
    sn.battStopLeft = s.battery.stopLeft();
}

// The only place a current frame is built (spec §7.7). One per cycle, 0 A
// included, so the drivers never time out.
void sendCurrents(State &s)
{
    ControlTask::Snapshot &sn = s.snap;

    if (gStop) {
        gStop    = false;
        sn.state = RunState::Disabled;
    }
    if (sn.state == RunState::Test && nowMs() - s.testMs > kTestCurrentMs) {
        sn.state = RunState::Disabled;
    }

    const BalanceParams &p = sn.params;
    const BalanceInput bi  = {sn.est.theta, sn.est.thetaDot, sn.phi, sn.phiDot, sn.est.psi, sn.est.psiDot};
    const float dt         = s.pairsThisDrain > 0 ? s.pairsThisDrain * sn.est.dt : s.nominalDt;

    SafetyGate::Input in;
    in.leftRunning      = sn.link[0].state == LinkState::Running && !measuring(sn);
    in.rightRunning     = sn.link[1].state == LinkState::Running && !measuring(sn);
    in.cyclesWithoutImu = s.noImuCycles;
    in.poseValid        = sn.est.poseValid;
    in.ringMode         = sn.est.ringMode;
    in.tiltError        = wrapPi(sn.est.theta - (sn.state == RunState::Test     ? 0.0f
                                                 : sn.state == RunState::Active ? s.balance.thetaRef(p)
                                                                                : s.balance.trim(p)));
    in.lean             = sn.est.lambda;
    in.busOk            = CanBus::usable();
    updateBattery(s, dt);
    in.battery          = s.battery.cut(sn.state == RunState::Active, sn.state == RunState::Test, dt);
    in.runaway          = s.runaway.update(sn.state == RunState::Active && !sn.est.ringMode, s.meanPhiDot - s.balance.speedRef(),
                                           kRunawayRadS, kRunawayS, dt);
    const float tiltMax = fminf(kTiltCutoutDeg * kDegToRad, s.thetaC + s.hyst);
    const SafetyGate::Limits lim = {tiltMax, kSideCutoutDeg * kDegToRad};

    // An empty battery: it comes to rest before it lets go.
    if (nowMs() - s.driveMs > s.driveHoldMs || s.battery.holdStill()) s.driveFwd = s.driveLeft = 0.0f;
    if (sn.state == RunState::Active) s.balance.drive(s.driveFwd, s.driveLeft, sn.est.psi, p, kWheelRadiusM, dt);

    // Waiting -> Active. The other gate reasons must already be clear.
    if (sn.state == RunState::Waiting) {
        in.enabled = true;
        if (s.balance.readyToEngage(bi, p, SafetyGate::reasons(in, lim, 0.0f, 0.0f) == 0, dt)) {
            sn.state = RunState::Active;
        }
    } else {
        s.balance.resetHold();
    }

    float iL = 0.0f, iR = 0.0f, iMax = 0.0f;
    if (sn.state == RunState::Test) {
        iL   = s.testL;
        iR   = s.testR;
        iMax = kTestCurrentMaxA;
    } else if (sn.state == RunState::Active) {
        s.balance.currents(bi, p, iL, iR);
        iMax = p.v[P_IMAX];
    }
    in.enabled = sn.state == RunState::Test || sn.state == RunState::Active;
    sn.gate    = SafetyGate::apply(in, lim, iMax, iL, iR);
    if (sn.state == RunState::Active && sn.gate != 0) {
        sn.state    = RunState::Tripped;
        sn.tripGate = sn.gate;
    }
    const bool active = sn.state == RunState::Active;
    sn.phiRef   = active ? s.balance.phiRef() : sn.phi;
    sn.thetaRef = active ? s.balance.thetaRef(p) : s.balance.trim(p);
    sn.speedRef = active ? s.balance.speedRef() : 0.0f;
    sn.turnRef  = active ? s.balance.turnRef() : 0.0f;
    sn.drive[0] = s.driveFwd;
    sn.drive[1] = s.driveLeft;

    if (!CanBus::send(Minifoc::currentFrame(kNodeLeft, iL, iR))) ++sn.sendFail;
    sn.iCmd[0] = iL;
    sn.iCmd[1] = iR;
}

void pushSample(State &s)
{
    const ControlTask::Snapshot &sn = s.snap;
    auto mA = [](float a) { return static_cast<int16_t>(lroundf(a * 1000.0f)); };
    ControlSample t{};
    t.tUs       = static_cast<uint32_t>(sn.tUs);
    t.theta     = sn.est.theta;
    t.thetaDot  = sn.est.thetaDot;
    t.lambda    = sn.est.lambda;
    t.psi       = sn.est.psi;
    t.psiDot    = sn.est.psiDot;
    t.phi       = sn.phi;
    t.phiDot    = sn.phiDot;
    t.velL      = sn.link[0].velocity;
    t.velR      = sn.link[1].velocity;
    t.thetaRef  = sn.thetaRef;
    t.phiRef    = sn.phiRef;
    t.thetaSflp = sn.est.thetaSflp;
    t.iCmdL     = mA(sn.iCmd[0]);
    t.iCmdR     = mA(sn.iCmd[1]);
    t.iqL       = mA(sn.link[0].iq);
    t.iqR       = mA(sn.link[1].iq);
    t.gate      = sn.gate;
    t.state     = static_cast<uint8_t>(sn.state);
    t.mode      = sn.est.ringMode ? 1 : 0;
    t.cycleUs   = sn.cycleUs;
    t.latencyUs = sn.latencyUs;
    if (!gSamples.push(t)) ++s.snap.telemetryDropped;
}

void drainFifo(State &s)
{
    s.pairsThisDrain = 0;
    s.spiUs          = 0;
    uint8_t buf[Lsm6dsv16x::kMaxWordsPerRead * kFifoWordBytes];
    auto now = [] { return static_cast<uint32_t>(esp_timer_get_time()); };

    // Read until INT1 drops (the FIFO is below the watermark), so the next
    // sample gives a fresh rising edge. INT1 follows the watermark level, so
    // reading the pin saves asking the IMU again (one SPI transfer, about
    // 35 us); without INT1 (int1Ok false) it asks the IMU until it's empty.
    for (int pass = 0; pass < kMaxDrainPasses; ++pass) {
        lsm6dsv16x_fifo_status_t st;
        uint32_t t0     = now();
        const bool stOk = Lsm6dsv16x::readFifoStatus(st);
        s.spiUs += now() - t0;
        if (!stOk) {
            ++s.snap.imu.spiErrors;
            return;
        }
        if (st.fifo_ovr && !s.overrunLatched) ++s.snap.imu.overruns;
        s.overrunLatched = st.fifo_ovr;

        uint16_t level = st.fifo_level;
        if (level > s.snap.imu.maxLevel) s.snap.imu.maxLevel = level;
        if (level == 0) break;

        while (level > 0) {
            const uint16_t n =
                level < Lsm6dsv16x::kMaxWordsPerRead ? level : Lsm6dsv16x::kMaxWordsPerRead;
            t0              = now();
            const bool wOk  = Lsm6dsv16x::readFifoWords(buf, n);
            s.spiUs        += now() - t0;
            if (!wOk) {
                ++s.snap.imu.spiErrors;
                return;
            }
            for (uint16_t i = 0; i < n; ++i) s.decoder.feed(&buf[i * kFifoWordBytes], s);
            level = static_cast<uint16_t>(level - n);
        }
        if (s.snap.int1Ok && gpio_get_level(PIN_IMU_INT1) == 0) break;
    }
    if (s.pairsThisDrain > 2) ++s.snap.imu.late;
}

void handleRequests(State &s)
{
    Request r;
    while (xQueueReceive(gQueue, &r, 0) == pdTRUE) {
        switch (r.kind) {
            case ReqKind::Diag:
                s.setDiag(r.arg != 0);
                break;
            case ReqKind::WhoAmI:
                s.whoRemaining = r.arg;
                s.who          = {};
                s.who.id       = r.id;
                break;
            case ReqKind::Zero:
                s.zero(r.left);
                s.snap.zeroAck = r.id;
                break;
            case ReqKind::PeakStart:
                s.startPeak();
                break;
            case ReqKind::StartDrivers:
                if (s.snap.state != RunState::Disabled) break;
                for (int i = 0; i < 2; ++i) {
                    DriverLink &l = s.snap.link[i];
                    if ((r.arg >> i & 1) && l.canStart() && CanBus::send(Minifoc::command(l.node, Minifoc::kStartFoc))) {
                        l.onStartSent(nowMs());
                    }
                }
                break;
            case ReqKind::Balance:
                if (s.snap.state != RunState::Active && s.snap.state != RunState::Test && !measuring(s.snap) &&
                    !s.battery.holdStill()) {
                    s.snap.state = RunState::Waiting;
                }
                break;
            case ReqKind::Drive:
                s.driveFwd    = r.left;
                s.driveLeft   = r.right;
                s.driveHoldMs = r.arg;
                s.driveMs     = nowMs();
                break;
            case ReqKind::GyroZero:
                if (s.snap.state != RunState::Disabled) break;
                s.gyroZero.start();
                s.snap.gyroZero.state = GyroZeroState::Busy;
                break;
            case ReqKind::AccelPose:
                if (s.snap.state != RunState::Disabled) break;
                s.accelPose.start();
                s.snap.accelPose.state = GyroZeroState::Busy;
                break;
            case ReqKind::AccelCal: {
                AccelCal c;
                if (s.snap.state == RunState::Disabled && gAccelCalIn.read(c)) s.setAccelCal(c);
                break;
            }
            case ReqKind::RefreshDrivers:
                for (DriverLink &l : s.snap.link) r.arg ? l.cfg.refreshAll() : l.cfg.refreshLive();
                break;
            case ReqKind::SetParam:
                s.blend.set(s.snap.target, s.snap.params, static_cast<int>(r.arg), r.left);
                break;
            case ReqKind::BlendParam:
                s.blend.start(s.snap.target, s.snap.params, static_cast<int>(r.arg), r.left, nowMs());
                break;
            case ReqKind::Curve:
                s.balance.setCurve(gWeights[r.arg], gTaps[r.arg]);
                gCurveUsed.store(static_cast<int>(r.arg), std::memory_order_release);
                break;
            case ReqKind::LoseImu:
                if (s.snap.state == RunState::Disabled && !Lsm6dsv16x::loseSetup(r.arg != 0)) ++s.snap.imu.spiErrors;
                break;
            case ReqKind::TestCurrent:
                if ((s.snap.state != RunState::Disabled && s.snap.state != RunState::Test) || measuring(s.snap)) break;
                s.testL  = fminf(fmaxf(r.left, -kTestCurrentMaxA), kTestCurrentMaxA);
                s.testR  = fminf(fmaxf(r.right, -kTestCurrentMaxA), kTestCurrentMaxA);
                s.testMs = nowMs();
                s.snap.state = RunState::Test;
                break;
            case ReqKind::ResetTiming:
                s.snap.cycleMaxUs = s.snap.latencyMaxUs = s.snap.gapMaxUs = 0;
                s.snap.parts = {};
                break;
        }
    }

    if (s.whoRemaining > 0) {
        for (uint32_t i = 0; i < kWhoAmIPerCycle && s.whoRemaining > 0; ++i, --s.whoRemaining) {
            uint8_t id = 0;
            if (!Lsm6dsv16x::readWhoAmI(id)) {
                ++s.who.spiErrors;
            } else if (id == LSM6DSV16X_ID) {
                ++s.who.good;
            } else {
                ++s.who.wrong;
                s.who.lastWrong = id;
            }
        }
        if (s.whoRemaining == 0) gWho.write(s.who);
    }
}

SBR_HOT void controlTask(void *)
{
    // Set before the ISR can fire: at this priority the task may run before
    // xTaskCreatePinnedToCore() has returned the handle.
    gTask = xTaskGetCurrentTaskHandle();

    // Core 1: the GPIO ISR lands here (spec §8.2 rule 1). If INT1 can't be
    // set up, the 3 ms timeout still drains the FIFO (counted as intTimeouts).
    esp_err_t err = gpio_install_isr_service(ESP_INTR_FLAG_IRAM);
    if (err == ESP_ERR_INVALID_STATE) err = ESP_OK;  // already installed
    gpio_config_t io = {};
    io.pin_bit_mask  = 1ULL << PIN_IMU_INT1;
    io.mode          = GPIO_MODE_INPUT;
    io.pull_down_en  = GPIO_PULLDOWN_DISABLE;  // push-pull output on the IMU
    io.pull_up_en    = GPIO_PULLUP_DISABLE;
    io.intr_type     = GPIO_INTR_POSEDGE;
    if (err == ESP_OK) err = gpio_config(&io);
    if (err == ESP_OK) err = gpio_isr_handler_add(PIN_IMU_INT1, int1Isr, nullptr);

    static State s;  // internal RAM (.bss), not the stack
    s.init(gStartMountPitch);
    s.snap.params = gStartParams;
    s.snap.target = gStartParams;
    s.balance.setCurve(gWeights[0], gTaps[0]);
    s.snap.link[0].node = kNodeLeft;
    s.snap.link[1].node = kNodeRight;
    s.snap.int1Ok   = err == ESP_OK;
    s.snap.spiBusOk = Lsm6dsv16x::acquireBus();

    for (;;) {
        const uint32_t notified = ulTaskNotifyTake(pdTRUE, pdMS_TO_TICKS(kIntTimeoutMs));
        const uint32_t wakeUs   = static_cast<uint32_t>(esp_timer_get_time());
        const uint32_t intUs    = gIntUs;
        if (notified > 0) {
            ++s.snap.imu.cycles;
        } else {
            ++s.snap.imu.intTimeouts;
        }
        auto now = [] { return static_cast<uint32_t>(esp_timer_get_time()); };
        handleRequests(s);
        s.blend.step(s.snap.target, s.snap.params, nowMs());
        const uint32_t t0 = now();
        if (!s.recovery.settingUp()) drainFifo(s);
        else s.pairsThisDrain = s.spiUs = 0;
        const bool imuOut = recoverImu(s);
        const uint32_t t1 = now();
        s.noImuCycles = s.pairsThisDrain > 0 && !imuOut ? 0 : s.noImuCycles + 1;
        drainCan(s);
        const uint32_t t2 = now();
        updateWheels(s);
        updateGyroZero(s);
        const uint32_t t3 = now();
        sendCurrents(s);
        const uint32_t sentUs = now();
        updateAccelPose(s);
        if (notified > 0) {
            // Requests and the blend count with misc, before the IMU read.
            const uint32_t part[ControlTask::kPartCount] = {wakeUs - intUs, s.spiUs, (t1 - t0) - s.spiUs, t2 - t1,
                                               (t0 - wakeUs) + (t3 - t2), sentUs - t3};
            ControlTask::CycleParts &cp = s.snap.parts;
            ++cp.n;
            for (int i = 0; i < ControlTask::kPartCount; ++i) {
                cp.sum[i] += part[i];
                const uint16_t v = part[i] > 65535 ? 65535 : static_cast<uint16_t>(part[i]);
                if (v > cp.max[i]) cp.max[i] = v;
            }
        }
        if (s.lastSentUs != 0) {
            const uint32_t gap = sentUs - s.lastSentUs;
            if (gap > s.snap.gapMaxUs) s.snap.gapMaxUs = gap > 65535 ? 65535 : static_cast<uint16_t>(gap);
            if (gap > 1563) ++s.snap.longGaps;  // 1.5 periods at 960 Hz
        }
        s.lastSentUs = sentUs;
        CanFrame cmd;
        if (CanBus::nextCommand(cmd)) CanBus::send(cmd);  // at most one per cycle

        s.snap.tUs = esp_timer_get_time();
        if (notified > 0) {
            s.snap.latencyUs = static_cast<uint16_t>(sentUs - intUs);
            if (s.snap.latencyUs > s.snap.latencyMaxUs) s.snap.latencyMaxUs = s.snap.latencyUs;
        }
        s.snap.cycleUs = static_cast<uint16_t>(static_cast<uint32_t>(s.snap.tUs) - wakeUs);
        if (s.snap.cycleUs > s.snap.cycleMaxUs) s.snap.cycleMaxUs = s.snap.cycleUs;
        if (gSampling) pushSample(s);
        gSnap.write(s.snap);
    }
}

bool send(const Request &r)
{
    return gQueue != nullptr && xQueueSend(gQueue, &r, pdMS_TO_TICKS(100)) == pdTRUE;
}

uint32_t nextId()
{
    static uint32_t id = 0;
    return ++id;
}

}  // namespace

bool ControlTask::start(float mountPitch, const Vec3 &gyroBias, const AccelCal &accelCal,
                        const BalanceParams &params, const SpeedCurve &curve)
{
    gCurve   = curve;
    gTaps[0] = curve.weights(gWeights[0]);
    gStartGyroBias = gyroBias;
    gStartAccelCal = accelCal;
    gStartParams     = params;
    gStartMountPitch = mountPitch;
    gQueue           = xQueueCreate(32, sizeof(Request));
    if (gQueue == nullptr) return false;
    return xTaskCreatePinnedToCore(controlTask, "control", 4096, nullptr,
                                   configMAX_PRIORITIES - 2, &gTask, 1) == pdPASS;
}

bool ControlTask::running() { return gTask != nullptr; }

bool ControlTask::read(Snapshot &out) { return gSnap.version() > 0 && gSnap.read(out); }

float ControlTask::robotWheelContactLimit(bool *profileOk)
{
    const RingShape ring(ringProfile(), kAxleToRingCentreM);
    if (profileOk) *profileOk = ring.valid();
    return wheelContactLimit(ring, kAxleToRingCentreM, kWheelRadiusM);
}

bool ControlTask::requestDiag(bool on)
{
    return send({ReqKind::Diag, on ? 1u : 0u, 0});
}

bool ControlTask::whoAmI(uint32_t n, WhoAmIResult &out)
{
    if (n == 0) return false;
    const Request r = {ReqKind::WhoAmI, n, nextId()};
    if (!send(r)) return false;

    // kWhoAmIPerCycle reads per ~1 ms cycle, plus margin.
    const TickType_t timeout = pdMS_TO_TICKS(1000 + n / kWhoAmIPerCycle * 2);
    const TickType_t t0      = xTaskGetTickCount();
    while (xTaskGetTickCount() - t0 < timeout) {
        if (gWho.read(out) && out.id == r.id) return true;
        vTaskDelay(pdMS_TO_TICKS(5));
    }
    return false;
}

bool ControlTask::loseImu(bool corrupt) { return send({ReqKind::LoseImu, corrupt ? 1u : 0u, 0}); }

bool ControlTask::zero(float &newMountPitch, float target)
{
    const Request r = {ReqKind::Zero, 0, nextId(), target};
    if (!send(r)) return false;
    const TickType_t t0 = xTaskGetTickCount();
    while (xTaskGetTickCount() - t0 < pdMS_TO_TICKS(500)) {
        Snapshot s;
        if (read(s) && s.zeroAck == r.id) {
            newMountPitch = s.est.mountPitch;
            return true;
        }
        vTaskDelay(pdMS_TO_TICKS(2));
    }
    return false;
}

bool ControlTask::peakStart() { return send({ReqKind::PeakStart, 0, 0}); }

bool ControlTask::startDrivers(uint8_t which) { return send({ReqKind::StartDrivers, which, 0}); }

bool ControlTask::testCurrent(float left, float right)
{
    if (!isfinite(left) || !isfinite(right)) return false;
    return send({ReqKind::TestCurrent, 0, 0, left, right});
}

bool ControlTask::balance() { return send({ReqKind::Balance, 0, 0}); }

bool ControlTask::drive(float forward, float left, uint32_t holdMs)
{
    if (!isfinite(forward) || !isfinite(left)) forward = left = 0.0f;
    return send({ReqKind::Drive, holdMs, 0, forward, left});
}

// Clamped here, on core 0, so the control loop never sees the limits.
static BalanceLimits gLimits;

bool ControlTask::setParam(int index, float value)
{
    return index >= 0 && index < P_COUNT &&
           send({ReqKind::SetParam, static_cast<uint32_t>(index), 0, gLimits.clamp(index, value)});
}

bool ControlTask::blendParam(int index, float value)
{
    return index >= 0 && index < P_COUNT &&
           send({ReqKind::BlendParam, static_cast<uint32_t>(index), 0, gLimits.clamp(index, value)});
}

const SpeedCurve &ControlTask::curve() { return gCurve; }

bool ControlTask::setCurve(const SpeedCurve &c)
{
    if (!c.valid()) return false;
    if (c == gCurve) return true;
    // The other set is free once the control task has gone over to the last one
    for (int i = 0; gCurveUsed.load(std::memory_order_acquire) != gCurveSet; ++i) {
        if (i >= 20) return false;
        vTaskDelay(pdMS_TO_TICKS(1));
    }
    const int next = 1 - gCurveSet;
    gTaps[next]    = c.weights(gWeights[next]);
    if (!send({ReqKind::Curve, static_cast<uint32_t>(next), 0})) return false;
    gCurveSet = next;
    gCurve    = c;
    return true;
}

const BalanceLimits &ControlTask::limits() { return gLimits; }

void ControlTask::setLimits(const BalanceLimits &l)
{
    gLimits = l;
    Snapshot s;
    if (!read(s)) return;
    for (int i = 0; i < P_COUNT; ++i) {
        if (l.clamp(i, s.target.v[i]) != s.target.v[i]) setParam(i, s.target.v[i]);
    }
}

void ControlTask::stop()
{
    gStop = true;
    Snapshot s;
    if (!read(s)) return;
    for (const DriverLink &l : s.link) {
        if (!l.cfg.measuring()) continue;
        const bool motorId = l.cfg.midStep >= 1 && l.cfg.midStep <= 4;
        CanBus::queueCommand(motorId ? Minifoc::command(l.node, Minifoc::kMotorId, 2)
                                     : Minifoc::command(l.node, Minifoc::kCogging, 3));
    }
}

bool ControlTask::refreshDrivers(bool all) { return send({ReqKind::RefreshDrivers, all ? 1u : 0u, 0}); }
bool ControlTask::zeroGyro() { return send({ReqKind::GyroZero, 0, 0}); }
bool ControlTask::measurePose() { return send({ReqKind::AccelPose, 0, 0}); }

bool ControlTask::setAccelCal(const AccelCal &c)
{
    gAccelCalIn.write(c);
    return send({ReqKind::AccelCal, 0, 0});
}

bool ControlTask::resetTiming() { return send({ReqKind::ResetTiming, 0, 0}); }

void ControlTask::setSampling(bool on) { gSampling = on; }

bool ControlTask::nextSample(ControlSample &out) { return gSamples.pop(out); }
