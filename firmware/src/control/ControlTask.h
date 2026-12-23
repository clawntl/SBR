// Control task (spec §8.1). Driven by IMU INT1: FIFO drain, gravity
// filter (§6), CAN RX, test currents, safety gate (§7.7), current frame,
// telemetry. Currents come from the balance controller (Balance.h) in Active
// and from `cur` in Test, both through the gate.
//
// Out of the task: a seqlock snapshot. Into the task: a request queue polled
// without blocking at the start of each cycle (spec §8.2 rule 3).
#pragma once

#include <stdint.h>

#include "can/DriverLink.h"
#include "control/Balance.h"
#include "control/BatteryGuard.h"
#include "est/AccelCal.h"
#include "est/GyroZero.h"
#include "imu/ImuRecovery.h"

struct ControlSample;

namespace ControlTask {

// Where the time of a cycle goes (Stage 5, C-1), since the last timingReset:
// sum and maximum per part, us. Parts in loop order; the latency is wake + the
// parts up to and including ctl.
enum CyclePart : uint8_t { kPartWake, kPartSpi, kPartEst, kPartCan, kPartMisc, kPartCtl, kPartCount };
struct CycleParts {
    uint32_t n;                   // cycles woken by INT1 counted
    uint64_t sum[kPartCount];
    uint16_t max[kPartCount];
};
inline const char *cyclePartName(int i)
{
    static const char *const k[kPartCount] = {"wake", "spi", "est", "can", "misc", "ctl"};
    return i >= 0 && i < kPartCount ? k[i] : "?";
}

struct ImuCounters {
    uint32_t cycles;       // wake-ups by INT1
    uint32_t intTimeouts;  // no INT1 for 3 ms: drained anyway
    uint32_t pairs;        // accel + gyro samples
    uint32_t overruns;     // FIFO overrun events
    uint32_t late;         // drains with more than 2 samples
    uint32_t unpaired;     // gyro or accel word without its partner
    uint32_t badTags;      // FIFO words with an unexpected tag
    uint32_t spiErrors;
    uint32_t dtGlitches;   // timestamp gap outside 0.5-4.5 periods: nominal dt used
    uint16_t maxLevel;     // highest FIFO level seen, words
};

// Estimator outputs (spec §6.2), body frame, rad and rad/s.
struct Estimate {
    float theta, thetaDot, lambda, psi, psiDot;
    bool poseValid;
    bool ringMode;        // contact mode from tilt (spec §7.1)
    float thetaC;         // wheels touch the floor for |theta| < thetaC
    float bias[3];        // gyro bias, rad/s
    float accelTrust;     // 0..1
    float thetaNoComp;    // same filter without lever-arm compensation; NaN unless `diag on`
    float thetaSflp;      // from the SFLP gravity vector (cross-check); NaN unless `diag on`
    float mountPitch;     // mounting offset applied to all IMU vectors, rad
    float dt;             // last sample interval, s
};

// Peak errors against the integrated gyro since `peak start` (swing and
// slide tests, Stage 3). Each relative to its value at the start. rad.
struct PeakStats {
    bool active;
    float seconds;
    float swing;    // peak |theta_gyro - theta_gyro(0)|
    float comp;     // peak |theta - theta_gyro|
    float noComp;   // same without lever-arm compensation
    float sflp;     // same for theta_sflp
};

struct GyroZeroStatus {
    GyroZeroState state;
    uint32_t count;   // goes up each time one finishes, well or not
    float noise;      // rad/s RMS, worst axis
    float bias[3];    // rad/s, sensor mounting (before the offset), as stored
};

// The IMU set up again after it went silent (spec §5.5).
struct ImuBack {
    uint32_t count;     // times since start
    uint32_t silentMs;  // how long it was gone, the last time
    ImuLoss loss;       // what was found, the last time
    ImuRegs regs;       // its registers as found, once it answered
};

// One still pose for the accelerometer calibration (`accelcal add`): a
// GyroZero run for its mean accel. Only while Disabled.
struct AccelPoseStatus {
    GyroZeroState state;
    uint32_t count;   // goes up each time one finishes, well or not
    float accel[3];   // mean raw accel, sensor axes, g (no calibration), Done only
};

struct Snapshot {
    bool int1Ok;          // GPIO ISR on INT1 installed
    bool spiBusOk;        // control task holds the SPI bus
    int64_t tUs;          // esp_timer time of the last cycle
    ImuCounters imu;
    uint32_t imuTs;       // IMU timestamp of the latest sample
    float gyro[3];        // body frame, rad/s (mounting offset applied)
    float accel[3];       // body frame, g (calibrated: AccelCal.h)
    float gravity[3];     // SFLP gravity vector, body frame, g (`diag on` only)
    uint32_t gravityCount;
    bool diag;            // Stage 3's diagnostics running (`diag on`, `peak start`)
    Estimate est;
    PeakStats peak;
    RunState state;
    uint16_t gate;        // SafetyGate::Reason bits of the last cycle
    uint16_t tripGate;    // the bits that caused the last trip
    BattLevel batt;       // BatteryGuard (spec §7.7)
    float battVolts;      // its filtered voltage, V; 0 if no battery
    float battStopLeft;   // s until it lets go on an empty battery; 0 if not stopping
    BalanceParams params;  // in use by the controller: target, except during a blend
    BalanceParams target;  // the settings (ParamBlend.h)
    float phiRef, thetaRef, speedRef, turnRef;
    float drive[2];       // joystick in use: forward, left, -1..1
    float iCmd[2];        // A, sent to the left and right driver
    float phi, phiDot;    // wheel angle and speed relative to the world
    DriverLink link[2];   // left, right
    uint16_t heard;       // bit per node ID whose status came in the last 0.5 s
    uint32_t sendFail;    // current frames not queued
    uint32_t telemetryDropped;
    uint16_t cycleUs, cycleMaxUs;      // wake-up to the end of the cycle
    uint16_t latencyUs, latencyMaxUs;  // INT1 to the current frame queued
    uint16_t gapMaxUs;                 // longest time between two current frames
    uint32_t longGaps;                 // gaps over 1.5 periods, since start
    CycleParts parts;                  // where the cycle time goes, since timingReset
    GyroZeroStatus gyroZero;
    AccelPoseStatus accelPose;
    ImuBack imuBack;
    uint32_t zeroAck;     // id of the last `zero` request done
};

struct WhoAmIResult {
    uint32_t id;  // request id this answers
    uint32_t good, wrong, spiErrors;
    uint8_t lastWrong;
};

// Creates the control task on core 1 with the stored mounting offset, gyro
// bias (see GyroZeroStatus::bias) and accelerometer calibration. It
// installs the GPIO ISR service and the INT1 handler from there (spec §8.2
// rule 1). Call after the IMU is configured.
bool start(float mountPitch, const Vec3 &gyroBias, const AccelCal &accelCal, const BalanceParams &params,
           const SpeedCurve &curve);

// The robot's wheels-touch limit from Config.h (spec §7.1), rad: the wheels
// touch the floor for |theta| < this; 0 if they never do. profileOk: false if
// the ring flats in Config.h can't be built (the ring is then modelled as a
// plain ellipse).
float robotWheelContactLimit(bool *profileOk = nullptr);

// Started (it isn't without an IMU).
bool running();

// Latest snapshot. False if none yet.
bool read(Snapshot &out);

// `diag on|off`: Stage 3's diagnostics, the gravity filter without lever-arm
// compensation and the SFLP gravity vector (thetaNoComp, thetaSflp). Off from
// start-up so they cost the control cycle nothing; `peak start` turns them on.
bool requestDiag(bool on);

// `imuid n`: n WHO_AM_I reads done by the control task (it owns SPI). Blocks
// the caller (console) until done or timeout. False on timeout.
bool whoAmI(uint32_t n, WhoAmIResult &out);

// `imulose`: the IMU loses its set-up on purpose (Lsm6dsv16x::loseSetup), to
// test bringing it back (spec §5.5). Ignored unless Disabled.
bool loseImu(bool corrupt);

// `zero [deg]`: changes the mounting offset so theta = target (rad) now.
// Blocks until done; returns the new offset (rad). False on timeout.
bool zero(float &newMountPitch, float target = 0.0f);

// `peak start`: restarts the peak-error window.
bool peakStart();

// START_FOC to the drivers in the mask (bit 0 left, 1 right). Ignored unless Disabled.
bool startDrivers(uint8_t which = 3);
// Marks the driver settings that change, or all, as unknown: the supervisor
// reads them again.
bool refreshDrivers(bool all);
// `cur`: test currents, A, clamped to kTestCurrentMaxA; 0 A after
// kTestCurrentMs without a repeat. Through the safety gate.
bool testCurrent(float left, float right);
// `balance`, Resume on the page: Waiting (then Active once held upright).
// Also after a trip.
bool balance();
// Drive command, forward and left, -1..1 of the vMax and turnMax settings.
// Back to 0 after holdMs without a repeat.
bool drive(float forward, float left, uint32_t holdMs);
// One of kBalanceParams; clamped to its slider limits. setParam applies at
// once (a slider); blendParam over 0.5 s (a profile switch, Revert, factory
// defaults: ParamBlend.h).
bool setParam(int index, float value);
bool blendParam(int index, float value);
// The slider limits (tasks on core 0 only, like setParam). setLimits moves
// settings that are now outside them to the nearest limit.
const BalanceLimits &limits();
void setLimits(const BalanceLimits &l);
// The speed curve (SpeedCurve.h; tasks on core 0 only, like setParam). Works
// out its weights here, not in the control task, which only goes over to them.
// False if it isn't valid or the control task didn't take the last one.
const SpeedCurve &curve();
bool setCurve(const SpeedCurve &c);
// `stop`, BOOT button: Disabled, 0 A. Also ends a measurement a driver runs
// by itself (anti-cogging, motor identification).
void stop();
// Gyro zeroing: 3 s lying still, only while Disabled. Progress and result in
// Snapshot::gyroZero; WebInterface saves it.
bool zeroGyro();
// Accelerometer calibration (`accelcal`), only while Disabled: measurePose
// averages one still pose (3 s, Snapshot::accelPose); setAccelCal applies a
// fit (the caller saves it).
bool measurePose();
bool setAccelCal(const AccelCal &c);
// Restarts the cycle time, latency and gap maxima.
bool resetTiming();

// Binary telemetry: one sample per cycle while on. nextSample() is for the
// telemetry task only.
void setSampling(bool on);
bool nextSample(ControlSample &out);

}  // namespace ControlTask
