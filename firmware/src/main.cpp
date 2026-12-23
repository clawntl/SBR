// Task creation only (spec §8.2 rule 4): setup() starts the tasks and deletes
// itself, so Arduino's loop() never runs on core 1.
#include <Arduino.h>

#include "app/Console.h"
#include "app/Settings.h"
#include "app/StatusLed.h"
#include "app/Supervisor.h"
#include "app/Telemetry.h"
#include "app/WebInterface.h"
#include "can/CanBus.h"
#include "Config.h"
#include "control/ControlTask.h"
#include "imu/Lsm6dsv16x.h"

// The full clock (spec §1.1): the board file sets it and Arduino's startup
// switches to it (the framework's own default is 240 MHz).
static_assert(F_CPU == 320000000L, "the board file must run the CPU at 320 MHz");

namespace {

// Finds and sets up the IMU, then starts the control task. From then on only
// that task talks to the IMU. verbose: say why not (the first try).
bool startControl(bool verbose)
{
    uint8_t id    = 0;
    const bool ok = Lsm6dsv16x::readWhoAmI(id);
    if (verbose || (ok && id == LSM6DSV16X_ID)) {
        Serial.printf("IMU: WHO_AM_I 0x%02X %s\n", id,
                      !ok ? "(SPI error)" : id == LSM6DSV16X_ID ? "ok" : "WRONG, expected 0x70");
    }
    if (!ok || id != LSM6DSV16X_ID || !Lsm6dsv16x::configure()) {
        if (verbose) Serial.println("IMU: not answering; control task not started, still trying");
        return false;
    }
    const float mount = Settings::loadMountPitch();
    Serial.printf("EST: mounting offset %+.2f deg (from NVS)\n", mount * 57.29578f);

    // Geometry check (spec §7.1): do the wheels reach the floor at all?
    bool profileOk     = true;
    const float thetaC = ControlTask::robotWheelContactLimit(&profileOk);
    if (!profileOk) {
        Serial.println("EST: GEOMETRY ERROR: the ring flats in Config.h don't fit "
                       "(spec 7.1); modelling the rings as plain ellipses");
    }
    if (thetaC > 0.0f) {
        Serial.printf("EST: wheels touch the floor for |theta| < %.1f deg\n", thetaC * 57.29578f);
    } else {
        Serial.println("EST: GEOMETRY ERROR: the rings stop the wheels reaching the floor "
                       "(check Config.h, spec 7.1)");
    }
    ControlTask::setLimits(Settings::loadLimits());
    const TuneProfile &tune = Settings::profiles().current();
    if (ControlTask::start(mount, Settings::loadGyroBias(), Settings::loadAccelCal(), tune.p, tune.c)) return true;
    Serial.println("control task: start FAILED");
    return true;  // not the IMU: trying again won't help
}

}  // namespace

void setup()
{
    Serial.begin(115200);

    // USB CDC: after a reset the Zero re-enumerates and a serial monitor takes
    // a few seconds to reattach, so wait for the port to be opened (HWCDC's
    // `Serial` is true only once the host polls it) before printing the boot
    // log. On USB with no terminal open this costs up to kTerminalWaitMs; with
    // no USB at all (no SOF after kUsbDetectMs) it stops waiting.
    constexpr uint32_t kTerminalWaitMs = 10000;
    constexpr uint32_t kUsbDetectMs    = 1000;
    const uint32_t t0 = millis();
    while (!Serial && millis() - t0 < kTerminalWaitMs) {
        if (!Serial.isPlugged() && millis() - t0 > kUsbDetectMs) break;
        delay(10);
    }

    Console::printBanner();
    if (getCpuFrequencyMhz() != F_CPU / 1000000) {
        Serial.printf("CPU: WARNING: running at %lu MHz, not %lu\n",
                      static_cast<unsigned long>(getCpuFrequencyMhz()), static_cast<unsigned long>(F_CPU / 1000000));
    }

    // Tune profiles first: the page lists them even without an IMU.
    Settings::loadProfiles();
    Serial.printf("SETTINGS: tune profile %s (%d stored)\n", Settings::profiles().current().name,
                  Settings::profiles().count());
    Settings::loadPeople();
    Serial.printf("SETTINGS: owner password %s, %d device(s) remembered\n",
                  Settings::people().hasPassword() ? "set" : "not set (the first device to connect is the owner)",
                  Settings::people().stored().n);

    // IMU and CAN both install their interrupts on core 1 (spec §8.2 rule 1).
    // CAN first: the control task uses it from its first cycle.
    CanBus::begin();
    const bool spiOk = Lsm6dsv16x::begin();
    bool running     = spiOk && startControl(true);

    Supervisor::start();
    Telemetry::start();
    StatusLed::start();
    WebInterface::start();
    Console::start();

    // The IMU didn't answer: keep trying, so a bad connection doesn't need a
    // restart. Nothing can drive the motors until the control task runs.
    while (spiOk && !running) {
        vTaskDelay(pdMS_TO_TICKS(500));
        running = startControl(false);
        if (running) Serial.println("IMU: answering now; control task started");
    }
    vTaskDelete(nullptr);
}

void loop() {}
