#include "app/Console.h"

#include <Arduino.h>
#include <esp_chip_info.h>
#include <esp_idf_version.h>
#include <esp_system.h>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>
#include <math.h>
#include <stdlib.h>
#include <string.h>

#include "BuildInfo.h"
#include "Config.h"
#include "app/Settings.h"
#include "app/Telemetry.h"
#include "app/WebInterface.h"
#include "app/Wireless.h"
#include "can/CanBus.h"
#include "control/ControlTask.h"
#include "imu/Lsm6dsv16x.h"

static_assert(ESP_ARDUINO_VERSION_MAJOR == FW_EXPECT_ARDUINO_MAJOR &&
                  ESP_ARDUINO_VERSION_MINOR == FW_EXPECT_ARDUINO_MINOR &&
                  ESP_ARDUINO_VERSION_PATCH == FW_EXPECT_ARDUINO_PATCH,
              "Arduino-ESP32 core is not the pinned version (see platformio.ini)");

namespace {

constexpr size_t kLineMax = 96;

const char *resetReasonName(esp_reset_reason_t r)
{
    switch (r) {
        case ESP_RST_POWERON:  return "power-on";
        case ESP_RST_EXT:      return "external pin";
        case ESP_RST_SW:       return "software";
        case ESP_RST_PANIC:    return "panic";
        case ESP_RST_INT_WDT:  return "interrupt watchdog";
        case ESP_RST_TASK_WDT: return "task watchdog";
        case ESP_RST_WDT:      return "other watchdog";
        case ESP_RST_DEEPSLEEP:return "deep sleep";
        case ESP_RST_BROWNOUT: return "brownout";
        case ESP_RST_SDIO:     return "SDIO";
        case ESP_RST_USB:      return "USB";
        case ESP_RST_JTAG:     return "JTAG";
        default:               return "other";
    }
}

// `imuid [n]`: n WHO_AM_I reads (default 1); all must read 0x70.
void cmdImuId(const char *arg)
{
    long n = 1;
    if (*arg != '\0') {
        char *end = nullptr;
        n         = strtol(arg, &end, 10);
        if (*end != '\0' || n < 1 || n > 100000) {
            Serial.println("usage: imuid [n], n = 1..100000");
            return;
        }
    }
    // The control task owns the SPI bus, so it does the reads.
    ControlTask::WhoAmIResult r;
    if (!ControlTask::whoAmI(static_cast<uint32_t>(n), r)) {
        Serial.println("WHO_AM_I: no answer from the control task");
        return;
    }
    Serial.printf("WHO_AM_I: %lu/%ld correct (0x70), %lu wrong",
                  static_cast<unsigned long>(r.good), n, static_cast<unsigned long>(r.wrong));
    if (r.wrong) Serial.printf(" (last 0x%02X)", r.lastWrong);
    Serial.printf(", %lu SPI errors\n", static_cast<unsigned long>(r.spiErrors));
}

// `stream e` / `stream off` (spec §8.3).
void cmdStream(const char *arg)
{
    if (strcmp(arg, "e") == 0) {
        Telemetry::setStream(Telemetry::Stream::Euler);
    } else if (strcmp(arg, "off") == 0) {
        Telemetry::setStream(Telemetry::Stream::Off);
    } else {
        Serial.println("usage: stream e|off");
    }
}

// `diag on|off`: Stage 3's diagnostics (ControlTask::requestDiag).
void cmdDiag(const char *arg)
{
    const bool on = strcmp(arg, "on") == 0;
    if (!on && strcmp(arg, "off") != 0) {
        Serial.println("usage: diag on|off");
        return;
    }
    Serial.println(!ControlTask::requestDiag(on) ? "diag: control task not running"
                   : on ? "diag: on (no-comp filter, SFLP gravity)" : "diag: off");
}

// `imu`: sample and cycle rates over 2 s, counters since boot, latest data.
void cmdImu()
{
    constexpr uint32_t kWindowMs = 2000;
    ControlTask::Snapshot a, b;
    if (!ControlTask::read(a)) {
        Serial.println("imu: control task not running");
        return;
    }
    vTaskDelay(pdMS_TO_TICKS(kWindowMs));
    ControlTask::read(b);

    const float dt = (b.tUs - a.tUs) * 1e-6f;
    const ControlTask::ImuCounters &c = b.imu;
    Serial.printf("IMU: INT1 %s, SPI bus %s\n", b.int1Ok ? "ok" : "NOT SET UP",
                  b.spiBusOk ? "held" : "NOT HELD");
    Serial.printf("  over %.2f s: %.1f cycles/s, %.1f samples/s (IMU ODR %.1f Hz from freq fine %d)\n",
                  dt, (c.cycles - a.imu.cycles) / dt, (c.pairs - a.imu.pairs) / dt,
                  Lsm6dsv16x::kOdrHz * (1.0f + 0.0013f * Lsm6dsv16x::freqFine()),
                  Lsm6dsv16x::freqFine());
    Serial.printf("  since boot (%lu s): cycles %lu, samples %lu, INT1 timeouts %lu\n",
                  static_cast<unsigned long>(b.tUs / 1000000), static_cast<unsigned long>(c.cycles),
                  static_cast<unsigned long>(c.pairs), static_cast<unsigned long>(c.intTimeouts));
    Serial.printf("  overruns %lu, late %lu, unpaired %lu, bad tags %lu, SPI errors %lu, "
                  "max FIFO level %u\n",
                  static_cast<unsigned long>(c.overruns), static_cast<unsigned long>(c.late),
                  static_cast<unsigned long>(c.unpaired), static_cast<unsigned long>(c.badTags),
                  static_cast<unsigned long>(c.spiErrors), c.maxLevel);
    constexpr float kRadToDeg = 57.29578f;
    Serial.printf("  accel  %+.3f %+.3f %+.3f g (|a| %.3f)\n", b.accel[0], b.accel[1],
                  b.accel[2],
                  sqrtf(b.accel[0] * b.accel[0] + b.accel[1] * b.accel[1] + b.accel[2] * b.accel[2]));
    Serial.printf("  gyro   %+.2f %+.2f %+.2f dps\n", b.gyro[0] * kRadToDeg, b.gyro[1] * kRadToDeg,
                  b.gyro[2] * kRadToDeg);
    if (b.diag) {
        Serial.printf("  SFLP gravity %+.3f %+.3f %+.3f g (%lu samples)\n", b.gravity[0],
                      b.gravity[1], b.gravity[2], static_cast<unsigned long>(b.gravityCount));
    }
    const uint32_t dPairs = c.pairs - a.imu.pairs;
    Serial.printf("  IMU timestamp %.2f ticks/sample (expect 48.00), dt %.1f us, dt glitches %lu\n",
                  dPairs ? static_cast<float>(b.imuTs - a.imuTs) / dPairs : 0.0f,
                  b.est.dt * 1e6f, static_cast<unsigned long>(c.dtGlitches));

    const ControlTask::Estimate &e = b.est;
    // No comp and SFLP only with `diag on`; otherwise nan (stage3_test.py turns it on).
    Serial.printf("EST: theta %+.2f deg (no comp %+.2f, SFLP %+.2f), lean %+.2f deg, %s, %s\n",
                  e.theta * kRadToDeg, e.thetaNoComp * kRadToDeg, e.thetaSflp * kRadToDeg,
                  e.lambda * kRadToDeg, e.ringMode ? "ring mode" : "wheel mode",
                  e.poseValid ? "pose valid" : "POSE INVALID (axle near vertical)");
    Serial.printf("  wheels touch for |theta| < %.1f deg (+-%.0f deg hysteresis)\n",
                  e.thetaC * kRadToDeg, kModeHysteresisDeg);
    Serial.printf("  theta rate %+.2f dps, turn rate %+.2f dps, heading %+.1f deg\n",
                  e.thetaDot * kRadToDeg, e.psiDot * kRadToDeg, e.psi * kRadToDeg);
    Serial.printf("  gyro bias %+.3f %+.3f %+.3f dps, accel trust %.2f, mounting offset %+.2f deg\n",
                  e.bias[0] * kRadToDeg, e.bias[1] * kRadToDeg, e.bias[2] * kRadToDeg,
                  e.accelTrust, e.mountPitch * kRadToDeg);
}

// `zero`: mounting offset so theta = 0 now, saved to NVS (spec §8.3).
// `wifi`: status. `wifi ap`: forget the joined network, its own network back
// to the defaults (as holding BOOT for 5 s). Not while balancing.
void cmdWifi(const char *arg)
{
    if (*arg == '\0') {
        Wireless::print();
        return;
    }
    if (strcmp(arg, "ap") != 0) {
        Serial.println("wifi [ap]");
        return;
    }
    ControlTask::Snapshot s;
    if (ControlTask::read(s) && (s.state == RunState::Active || s.state == RunState::Waiting)) {
        Serial.println("wifi ap: pause first");
        return;
    }
    Wireless::resetToAp();
    Serial.println("wifi ap: back to its own network");
}

// Who owns the robot (spec §8.1, Several people). `owner reset`: no
// password, nothing remembered; the next device to sign in is the owner and
// sets a new one. Over USB only, so someone has the robot in hand.
void cmdOwner(const char *arg)
{
    const People &pp = Settings::people();
    if (*arg == '\0') {
        Serial.printf("owner: password %s, %d device(s) remembered, %d on the page\n", pp.hasPassword() ? "set" : "not set",
                      pp.stored().n, pp.presentCount());
        if (pp.owner() >= 0) Serial.printf("owner: %s%s\n", pp.device(pp.owner()).name, pp.ownerGoneMs(millis()) >= 0 ? " (gone)" : "");
        return;
    }
    if (strcmp(arg, "reset") != 0) {
        Serial.println("owner [reset]");
        return;
    }
    WebInterface::ownerReset();
}

// `zero [deg]`: theta is 0 (or deg) in the pose it's in now. With an angle,
// any steady jig face will do.
void cmdZero(const char *arg)
{
    constexpr float kRadToDeg = 57.29578f;
    float target = 0.0f;
    if (*arg != '\0') {
        char *end = nullptr;
        target    = strtof(arg, &end);
        if (end == arg || *end != '\0' || !(fabsf(target) <= 180.0f)) {
            Serial.println("usage: zero [deg], -180 to 180");
            return;
        }
    }
    ControlTask::Snapshot before;
    if (!ControlTask::read(before)) {
        Serial.println("zero: control task not running");
        return;
    }
    // An NVS write stalls both cores (spec §8.2 rule 2).
    if (before.state != RunState::Disabled) {
        Serial.println("zero: refused, not Disabled");
        return;
    }
    float mount = 0.0f;
    if (!ControlTask::zero(mount, target / kRadToDeg)) {
        Serial.println("zero: no answer from the control task");
        return;
    }
    const bool saved = Settings::saveMountPitch(mount);
    Serial.printf("zero: theta was %+.2f deg; mounting offset %+.2f -> %+.2f deg, %s\n",
                  before.est.theta * kRadToDeg, before.est.mountPitch * kRadToDeg,
                  mount * kRadToDeg, saved ? "saved" : "NOT SAVED (NVS error)");
}

// `gyrozero`: the same as the button on the page; WebInterface saves it.
void cmdGyroZero()
{
    constexpr float kRadToDeg = 57.29578f;
    ControlTask::Snapshot s;
    if (!ControlTask::read(s) || s.state != RunState::Disabled || !ControlTask::zeroGyro()) {
        Serial.println("gyrozero: refused, not Disabled");
        return;
    }
    const uint32_t before = s.gyroZero.count;
    for (int i = 0; i < 80 && s.gyroZero.count == before; ++i) {
        vTaskDelay(pdMS_TO_TICKS(100));
        ControlTask::read(s);
    }
    static const char *const kText[] = {"idle", "no answer", "done", "IT MOVED", "OFFSET TOO LARGE", "NO IMU DATA"};
    Serial.printf("gyrozero: %s; bias %+.3f %+.3f %+.3f deg/s, noise %.3f deg/s\n",
                  kText[static_cast<int>(s.gyroZero.state)], s.gyroZero.bias[0] * kRadToDeg,
                  s.gyroZero.bias[1] * kRadToDeg, s.gyroZero.bias[2] * kRadToDeg, s.gyroZero.noise * kRadToDeg);
}

// `accelcal [start|add|fit|clear]`: the accelerometer calibration (AccelCal.h),
// only while Disabled. start forgets the poses; add measures one still pose
// (3 s); fit fits, saves and applies it; clear goes back to none. Then `zero`.
AccelFit gFit;

void printAccelCal(const char *what, const AccelCal &c)
{
    Serial.printf("accelcal: %s offset %+.1f %+.1f %+.1f mg, scale %.4f %.4f %.4f\n", what, c.offset.x * 1e3f,
                  c.offset.y * 1e3f, c.offset.z * 1e3f, c.scale.x, c.scale.y, c.scale.z);
}

void printFaces()
{
    static const char *const kFace[] = {"+x", "-x", "+y", "-y", "+z", "-z"};
    const uint8_t f = gFit.faces();
    Serial.printf("accelcal: %d pose%s; faces", gFit.count(), gFit.count() == 1 ? "" : "s");
    for (int i = 0; i < 6; ++i) {
        if (f & (1u << i)) Serial.printf(" %s", kFace[i]);
    }
    Serial.print("; missing");
    for (int i = 0; i < 6; ++i) {
        if (!(f & (1u << i))) Serial.printf(" %s", kFace[i]);
    }
    Serial.println(f == 0x3F ? " none" : "");
}

void cmdAccelCal(const char *arg)
{
    if (*arg == '\0') {
        printAccelCal("stored", Settings::loadAccelCal());
        printFaces();
        return;
    }
    ControlTask::Snapshot s;
    if (!ControlTask::read(s) || s.state != RunState::Disabled) {
        Serial.println("accelcal: refused, not Disabled");
        return;
    }
    if (strcmp(arg, "start") == 0) {
        gFit.clear();
        printFaces();
    } else if (strcmp(arg, "add") == 0) {
        const uint32_t before = s.accelPose.count;
        if (!ControlTask::measurePose()) {
            Serial.println("accelcal: control task not running");
            return;
        }
        for (int i = 0; i < 80 && s.accelPose.count == before; ++i) {
            vTaskDelay(pdMS_TO_TICKS(100));
            ControlTask::read(s);
        }
        static const char *const kText[] = {"idle", "no answer", "done", "IT MOVED", "IT WAS TURNING", "NO IMU DATA"};
        const ControlTask::AccelPoseStatus &z = s.accelPose;
        if (s.accelPose.count == before || z.state != GyroZeroState::Done) {
            Serial.printf("accelcal: pose not taken: %s\n",
                          s.accelPose.count == before ? "no answer" : kText[static_cast<int>(z.state)]);
            return;
        }
        const Vec3 a(z.accel[0], z.accel[1], z.accel[2]);
        if (!gFit.add(a)) {
            Serial.printf("accelcal: pose not taken: %s\n", gFit.count() >= AccelFit::kMaxPoses ? "full" : "not 1 g");
            return;
        }
        Serial.printf("accelcal: pose %d %+.4f %+.4f %+.4f g, |a| %.4f g\n", gFit.count(), a.x, a.y, a.z, norm(a));
        printFaces();
    } else if (strcmp(arg, "fit") == 0) {
        AccelCal c;
        float rms = 0.0f;
        const AccelFitResult r = gFit.fit(c, rms);
        if (r == AccelFitResult::TooFew || r == AccelFitResult::NoFit) {
            Serial.println(r == AccelFitResult::TooFew ? "accelcal: too few poses: each axis needs a face up and one down"
                                                       : "accelcal: no fit");
            printFaces();
            return;
        }
        printAccelCal(r == AccelFitResult::Ok ? "fit" : "REFUSED", c);
        Serial.printf("accelcal: rms %.2f mg over %d poses, axes", rms * 1e3f, gFit.count());
        for (int i = 0; i < 3; ++i) {
            if (gFit.axes() & (1u << i)) Serial.printf(" %c", "xyz"[i]);
        }
        Serial.println();
        if (r != AccelFitResult::Ok) {
            Serial.println("accelcal: out of range (a pose moved, or the jig is bent); not saved");
            return;
        }
        const bool saved = Settings::saveAccelCal(c);
        ControlTask::setAccelCal(c);
        Serial.printf("accelcal: %s; now `zero`\n", saved ? "saved" : "NOT SAVED (NVS error)");
    } else if (strcmp(arg, "clear") == 0) {
        const bool cleared = Settings::clearAccelCal();
        ControlTask::setAccelCal(AccelCal());
        Serial.printf("accelcal: %s; now `zero`\n", cleared ? "cleared" : "NOT CLEARED (NVS error)");
    } else {
        Serial.println("usage: accelcal [start|add|fit|clear]");
    }
}

// `peak start` / `peak`: peak theta errors against the integrated gyro, for
// the swing and slide tests.
void cmdPeak(const char *arg)
{
    if (strcmp(arg, "start") == 0) {
        Serial.println(ControlTask::peakStart() ? "peak: started" : "peak: control task not running");
        return;
    }
    if (*arg != '\0') {
        Serial.println("usage: peak [start]");
        return;
    }
    ControlTask::Snapshot s;
    if (!ControlTask::read(s) || !s.peak.active) {
        Serial.println("peak: not started (peak start)");
        return;
    }
    constexpr float kRadToDeg = 57.29578f;
    const ControlTask::PeakStats &p = s.peak;
    Serial.printf("peak over %.1f s, swing +-%.1f deg: theta %.2f deg, no comp %.2f deg, "
                  "SFLP %.2f deg\n",
                  p.seconds, p.swing * kRadToDeg, p.comp * kRadToDeg, p.noComp * kRadToDeg,
                  p.sflp * kRadToDeg);
}

// `canping`: one ping on 0x7F0, then the bus status.
void cmdCanPing()
{
    Serial.printf("ping %s\n", CanBus::ping() ? "queued" : "NOT queued");
    vTaskDelay(pdMS_TO_TICKS(20));
    CanBus::printStatus();
}

// `canloop`: takes the bus away, so only with the drivers off.
void cmdCanLoop()
{
    ControlTask::Snapshot s;
    if (ControlTask::read(s) && (s.link[0].state != LinkState::Offline ||
                                 s.link[1].state != LinkState::Offline)) {
        Serial.println("canloop: refused, a driver is on the bus");
        return;
    }
    CanBus::loopbackSelfTest();
}

const char *const kGateNames[] = {"not enabled", "left driver", "right driver", "IMU stale",
                                  "pose invalid", "tilt", "ring mode", "side lean", "CAN",
                                  "bad command", "runaway", "battery"};

void printGate(uint16_t gate)
{
    if (gate == 0) Serial.print("open");
    const char *sep = "0 A: ";
    for (unsigned i = 0; i < sizeof(kGateNames) / sizeof(kGateNames[0]); ++i) {
        if (!(gate & (1u << i))) continue;
        Serial.printf("%s%s", sep, kGateNames[i]);
        sep = ", ";
    }
}

// `drv`: link states, flags, supply, gate, timing.
void cmdDrv()
{
    ControlTask::Snapshot a, s;
    if (!ControlTask::read(a)) {
        Serial.println("drv: control task not running");
        return;
    }
    vTaskDelay(pdMS_TO_TICKS(500));
    ControlTask::read(s);
    const float dt = (s.tUs - a.tUs) * 1e-6f;
    for (int i = 0; i < 2; ++i) {
        const DriverLink &l = s.link[i];
        const auto flag = [&l](uint8_t bit, const char *name) { return l.flags & bit ? name : ""; };
        Serial.printf("%s (node %u): %s", i == 0 ? "left " : "right", l.node, linkStateName(l.state));
        if (l.infoOk) Serial.printf(", fw %u.%u.%u protocol %u", l.fw[0], l.fw[1], l.fw[2], l.protocol);
        Serial.printf(", %.2f V", l.supplyMv * 1e-3f);
        if (l.inputMa != INT16_MIN) Serial.printf(" %.3f A in", l.inputMa * 1e-3f);
        Serial.printf(", flags 0x%02X%s%s%s%s%s\n", l.flags, flag(Minifoc::kFlagInverted, " inverted"),
                      flag(Minifoc::kFlagCalibrationUsed, " stored-alignment"),
                      flag(Minifoc::kFlagCommandTimeout, " COMMAND-TIMEOUT"),
                      flag(Minifoc::kFlagDriverFault, " DRIVER-FAULT"),
                      flag(Minifoc::kFlagBatteryLow | Minifoc::kFlagBatteryCritical, " BATTERY-LOW"));
        Serial.printf("  cmd %+.3f A, iq %+.3f A, id %+.3f A, %+.2f rad/s, velocity %.0f/s (1 ms %s), "
                      "errors %lu (last %u), NACKs %lu (0x%02X)\n",
                      s.iCmd[i], l.iq, l.id, l.velocity,
                      (l.velocityCount - a.link[i].velocityCount) / dt,
                      l.intervalOk ? "confirmed" : "not set", static_cast<unsigned long>(l.errorCount),
                      l.lastError, static_cast<unsigned long>(l.nackCount), l.lastNack);
    }
    Serial.printf("battery %s", battLevelName(s.batt));
    if (s.battVolts > 0.0f) Serial.printf(", %.2f V filtered", s.battVolts);
    if (s.battStopLeft > 0.0f) Serial.printf(", lets go in %.1f s", s.battStopLeft);
    Serial.printf("\nstate %s, gate ", runStateName(s.state));
    printGate(s.gate);
    if (s.state == RunState::Tripped) {
        Serial.print(" (tripped by: ");
        printGate(s.tripGate);
        Serial.print(")");
    }
    Serial.printf("\ncycle %u us (max %u), INT1 to CAN %u us (max %u), current frames not queued %lu, "
                  "samples dropped %lu\n",
                  s.cycleUs, s.cycleMaxUs, s.latencyUs, s.latencyMaxUs,
                  static_cast<unsigned long>(s.sendFail),
                  static_cast<unsigned long>(s.telemetryDropped));
    if (s.parts.n > 0) {
        Serial.printf("cycle parts since `timing` (%lu cycles), mean/max us:",
                      static_cast<unsigned long>(s.parts.n));
        for (int i = 0; i < ControlTask::kPartCount; ++i) {
            Serial.printf(" %s %.0f/%u", ControlTask::cyclePartName(i),
                          static_cast<double>(s.parts.sum[i]) / s.parts.n, s.parts.max[i]);
        }
        Serial.println();
    }
}

// `start`: START_FOC on both drivers.
void cmdStart()
{
    if (ControlTask::startDrivers()) {
        Serial.println("start: sent to the drivers that are Idle or Fault; takes 3 to 10 s, the wheels may move");
    }
}

// `cur <L> <R>`
void cmdCur(const char *arg)
{
    char *end = nullptr;
    const float l      = strtof(arg, &end);
    const char *second = end;
    const float r      = strtof(second, &end);
    if (second == arg || end == second || *end != '\0' || !ControlTask::testCurrent(l, r)) {
        Serial.printf("usage: cur <left A> <right A>, up to %.1f A, for %lu ms\n", kTestCurrentMaxA,
                      static_cast<unsigned long>(kTestCurrentMs));
    }
}

// `get`, `set <key> <value>`, `save` (into the tune profile in use).
void cmdGet()
{
    ControlTask::Snapshot s;
    if (!ControlTask::read(s)) return;
    Serial.printf("  profile %s\n", Settings::profiles().current().name);
    for (int i = 0; i < P_COUNT; ++i) {
        Serial.printf("  %-9s %-8g %s\n", kBalanceParams[i].key, s.target.v[i], kBalanceParams[i].label);
    }
    const SpeedCurve c = ControlTask::curve();  // changed on the page only
    Serial.printf("  %-9s %s, %.2f s, %s\n", "curve", c.on ? "on" : "off", c.time * 0.01f, c.adv ? "points" : "expo");
    if (!c.adv) Serial.printf("  %-9s %u %%\n", "", c.expo);
    for (int i = 0; c.adv && i < c.count; ++i) Serial.printf("  %-9s %u %% of the time: %u %%\n", "", c.pts[i][0], c.pts[i][1]);
    if (Settings::balanceDirty(s.target, c, ControlTask::limits())) Serial.println("  (not saved)");
}
void cmdSet(char *arg)
{
    char *val = strchr(arg, ' ');
    char *end = nullptr;
    if (val) *val++ = '\0';
    const int i   = findBalanceParam(arg);
    const float v = val ? strtof(val, &end) : 0.0f;
    if (i < 0 || !val || end == val || !ControlTask::setParam(i, v)) {
        Serial.println("usage: set <key> <value> (keys: get)");
    }
}
void cmdSave()
{
    ControlTask::Snapshot s;
    if (!ControlTask::read(s)) return;
    if (s.state != RunState::Disabled) {
        Serial.println("save: refused, not Disabled");
    } else {
        Settings::profiles().save(s.target, ControlTask::curve(), true);  // the console may save over a default profile
        const bool ok = Settings::storeProfiles() && Settings::saveLimits(ControlTask::limits());
        Serial.println(ok ? "saved" : "NOT SAVED (NVS error)");
    }
}

// `drive <m/s> <deg/s, left positive>`: for 1 s.
void cmdDrive(const char *arg)
{
    ControlTask::Snapshot s;
    char *end     = nullptr;
    const float v = strtof(arg, &end);
    const char *second = end;
    const float w = strtof(second, &end);
    if (second == arg || end == second || !ControlTask::read(s)) {
        Serial.println("usage: drive <m/s> <deg/s, left positive>, for 1 s");
        return;
    }
    const auto part = [](float x, float max) { return max > 0.0f ? x / max : 0.0f; };
    ControlTask::drive(part(v, s.target.v[P_VMAX]), part(w, s.target.v[P_TURNMAX]), 1000);
}

// `imulose [corrupt]`: makes the IMU lose its set-up, to test that it's set up
// again by itself (spec §5.5, tools/imu_recovery_test.py).
void cmdImuLose(const char *arg)
{
    const bool corrupt = strcmp(arg, "corrupt") == 0;
    if (*arg != '\0' && !corrupt) {
        Serial.println("usage: imulose [corrupt]");
        return;
    }
    ControlTask::Snapshot s;
    if (!ControlTask::read(s)) {
        Serial.println("imulose: control task not running");
    } else if (s.state != RunState::Disabled) {
        Serial.println("imulose: stop first");
    } else {
        Serial.printf("imulose: %s\n", ControlTask::loseImu(corrupt) ? "done" : "not sent");
    }
}

void cmdBin(const char *arg)
{
    if (strcmp(arg, "on") == 0) {
        Telemetry::setBinary(true);
    } else if (strcmp(arg, "off") == 0) {
        Telemetry::setBinary(false);
    } else {
        Serial.println("usage: bin on|off");
    }
}

void handleLine(char *line)
{
    // Trim trailing whitespace and leading spaces.
    size_t n = strlen(line);
    while (n > 0 && (line[n - 1] == ' ' || line[n - 1] == '\t')) line[--n] = '\0';
    while (*line == ' ' || *line == '\t') ++line;
    if (*line == '\0') return;

    // Split into command and argument.
    char *arg = line;
    while (*arg != '\0' && *arg != ' ' && *arg != '\t') ++arg;
    if (*arg != '\0') {
        *arg++ = '\0';
        while (*arg == ' ' || *arg == '\t') ++arg;
    }

    if (strcmp(line, "ver") == 0 && *arg == '\0') {
        Console::printBanner();
    } else if (strcmp(line, "imuid") == 0) {
        cmdImuId(arg);
    } else if (strcmp(line, "canping") == 0) {
        cmdCanPing();
    } else if (strcmp(line, "canloop") == 0 && *arg == '\0') {
        cmdCanLoop();
    } else if (strcmp(line, "drv") == 0 && *arg == '\0') {
        cmdDrv();
    } else if (strcmp(line, "start") == 0 && *arg == '\0') {
        cmdStart();
    } else if (strcmp(line, "cur") == 0) {
        cmdCur(arg);
    } else if (strcmp(line, "stop") == 0) {
        ControlTask::stop();
        Serial.println("stop");
    } else if (strcmp(line, "balance") == 0 && *arg == '\0') {
        ControlTask::balance();
    } else if (strcmp(line, "drive") == 0) {
        cmdDrive(arg);
    } else if (strcmp(line, "get") == 0) {
        cmdGet();
    } else if (strcmp(line, "set") == 0) {
        cmdSet(arg);
    } else if (strcmp(line, "save") == 0) {
        cmdSave();
    } else if (strcmp(line, "web") == 0) {
        WebInterface::print(strcmp(arg, "json") == 0);
    } else if (strcmp(line, "wifi") == 0) {
        cmdWifi(arg);
    } else if (strcmp(line, "owner") == 0) {
        cmdOwner(arg);
    } else if (strcmp(line, "bin") == 0) {
        cmdBin(arg);
    } else if (strcmp(line, "timing") == 0 && *arg == '\0') {
        ControlTask::resetTiming();
    } else if (strcmp(line, "stream") == 0) {
        cmdStream(arg);
    } else if (strcmp(line, "diag") == 0) {
        cmdDiag(arg);
    } else if (strcmp(line, "imu") == 0 && *arg == '\0') {
        cmdImu();
    } else if (strcmp(line, "imulose") == 0) {
        cmdImuLose(arg);
    } else if (strcmp(line, "zero") == 0) {
        cmdZero(arg);
    } else if (strcmp(line, "gyrozero") == 0) {
        cmdGyroZero();
    } else if (strcmp(line, "accelcal") == 0) {
        cmdAccelCal(arg);
    } else if (strcmp(line, "peak") == 0) {
        cmdPeak(arg);
    } else {
        Serial.printf("unknown command: %s%s%s\n", line, *arg ? " " : "", arg);
        Serial.println("commands: ver, imuid [n], imu, imulose [corrupt], stream e|off, diag on|off, zero [deg], gyrozero, "
                       "accelcal [start|add|fit|clear], peak [start], "
                       "canping, canloop, drv, start, cur <L> <R>, stop, balance, drive <m/s> <deg/s>, get, "
                       "set <key> <value>, save, web, wifi [ap], bin on|off, timing");
    }
}

void consoleTask(void *)
{
    char line[kLineMax];
    size_t len       = 0;
    bool overflowed  = false;

    for (;;) {
        while (Serial.available() > 0) {
            const int c = Serial.read();
            if (c == '\r' || c == '\n') {
                if (overflowed) {
                    Serial.println("line too long");
                } else {
                    line[len] = '\0';
                    handleLine(line);
                }
                len        = 0;
                overflowed = false;
            } else if (len < kLineMax - 1) {
                line[len++] = static_cast<char>(c);
            } else {
                overflowed = true;
            }
        }
        vTaskDelay(pdMS_TO_TICKS(10));
    }
}

}  // namespace

void Console::printBanner()
{
    esp_chip_info_t chip;
    esp_chip_info(&chip);

    Serial.println();
    Serial.printf("%s %s (stage %d), git %s\n", FW_NAME, FW_VERSION, FW_STAGE, FW_GIT_REV);
    Serial.printf("  %s: Arduino-ESP32 %d.%d.%d, ESP-IDF %s\n", FW_PLATFORM,
                  ESP_ARDUINO_VERSION_MAJOR, ESP_ARDUINO_VERSION_MINOR,
                  ESP_ARDUINO_VERSION_PATCH, esp_get_idf_version());
    Serial.printf("  chip %s rev v%d.%d, %d cores, %lu MHz\n", ESP.getChipModel(),
                  chip.revision / 100, chip.revision % 100, chip.cores,
                  static_cast<unsigned long>(ESP.getCpuFreqMHz()));
    // Heap: internal RAM only (PSRAM is counted on its own).
    Serial.printf("  flash %lu MB, PSRAM %lu MB (%lu KB free), heap %lu KB free (least %lu KB)\n",
                  static_cast<unsigned long>(ESP.getFlashChipSize() >> 20),
                  static_cast<unsigned long>(ESP.getPsramSize() >> 20),
                  static_cast<unsigned long>(ESP.getFreePsram() >> 10),
                  static_cast<unsigned long>(ESP.getFreeHeap() >> 10),
                  static_cast<unsigned long>(ESP.getMinFreeHeap() >> 10));
    Serial.printf("  reset reason: %s\n", resetReasonName(esp_reset_reason()));
}

void Console::start()
{
    xTaskCreatePinnedToCore(consoleTask, "console", 6144, nullptr, 3, nullptr, 0);
}
