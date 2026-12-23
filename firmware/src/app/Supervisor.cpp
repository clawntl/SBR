#include "app/Supervisor.h"

#include <Arduino.h>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>
#include <string.h>

#include "app/DriverUpdate.h"
#include "can/CanBus.h"
#include "can/MotorStart.h"
#include "control/ControlTask.h"

namespace {

constexpr uint32_t kPeriodMs = 20;
constexpr uint32_t kRetryMs  = 500;
constexpr uint32_t kReadMs   = 60;    // between two settings read from a driver
constexpr uint32_t kLiveMs   = 2000;  // the settings that change, while not balancing
constexpr uint32_t kMeasureMs = 500;  // the same while a driver measures its motor

struct Node {
    LinkState state     = LinkState::Offline;
    uint32_t errorCount = 0;
    uint8_t battery     = 0;
    uint32_t sentMs     = 0;
    uint32_t askedMs    = 0, liveMs = 0;
    uint8_t item        = 0;
    uint8_t tries[DriverConfig::ItemCount] = {};
};

// Reads the driver's settings for the page, one at a time, until it has them
// all. Older firmware doesn't know some: three tries each.
void readConfig(const DriverLink &l, Node &n, uint32_t now)
{
    if (now - n.askedMs < kReadMs) return;
    for (uint8_t k = 0; k < DriverConfig::ItemCount; ++k) {
        n.item = (n.item + 1) % DriverConfig::ItemCount;
        if (l.cfg.has(n.item)) n.tries[n.item] = 0;
        if (l.cfg.has(n.item) || n.tries[n.item] >= 3) continue;
        ++n.tries[n.item];
        n.askedMs = now;
        CanBus::queueCommand(DriverConfig::request(l.node, n.item));
        return;
    }
    if (now - n.liveMs < (l.cfg.measuring() ? kMeasureMs : kLiveMs)) return;
    n.liveMs = now;
    ControlTask::refreshDrivers(false);
}

void checkNode(const DriverLink &l, Node &n, bool balancing)
{
    if (l.state != n.state) {
        Serial.printf("DRV %u: %s -> %s\n", l.node, linkStateName(n.state), linkStateName(l.state));
        n.state = l.state;
        memset(n.tries, 0, sizeof(n.tries));
    }
    if (l.errorCount != n.errorCount) {
        Serial.printf("DRV %u: error %u (%lu so far)\n", l.node, l.lastError,
                      static_cast<unsigned long>(l.errorCount));
        n.errorCount = l.errorCount;
    }
    // Logged here; ControlTask's battery guard acts on them (spec §7.7).
    const uint8_t battery = l.flags & (Minifoc::kFlagBatteryLow | Minifoc::kFlagBatteryCritical |
                                       Minifoc::kFlagBatteryMismatch);
    if (battery != n.battery) {
        Serial.printf("DRV %u: battery flags 0x%02X at %.2f V\n", l.node, battery, l.supplyMv * 1e-3f);
        n.battery = battery;
    }

    if (DriverUpdate::busy()) return;  // its replies must not mix with ours
    // Starting: the driver is blocked and wouldn't answer.
    if (l.state == LinkState::Offline || l.state == LinkState::Starting) return;
    const uint32_t now = millis();
    if (now - n.sentMs < kRetryMs) return;
    if (!l.intervalOk) {
        CanBus::queueCommand(Minifoc::setParam(l.node, Minifoc::kParamVelocityIntervalMs,
                                               DriverLink::kVelocityIntervalMs));
        n.sentMs = now;
    } else if (!l.infoOk) {
        CanBus::queueCommand(Minifoc::command(l.node, Minifoc::kGetInfo));
        n.sentMs = now;
    } else if (!balancing) {
        readConfig(l, n, now);
    }
}

// The IMU was silent and is set up again (spec §5.5): what was found, with
// its registers from 0x01 on, to tell noise from a loose contact.
void logImuBack(const ControlTask::ImuBack &b)
{
    Serial.printf("IMU: back after %.1f s, set up again (%lu so far): %s\n", b.silentMs * 1e-3f,
                  static_cast<unsigned long>(b.count), imuLossName(b.loss));
    Serial.printf("IMU: registers 0x%02X on, as found:", ImuRegs::kFirst);
    for (const uint8_t v : b.regs.v) Serial.printf(" %02X", v);
    Serial.println();
}

void supervisorTask(void *)
{
    TickType_t wake   = xTaskGetTickCount();
    Node nodes[2];
    RunState state    = RunState::Disabled;
    bool wasOff       = false;
    uint32_t offMs    = 0;
    uint32_t imuBack  = 0;
    MotorStart motorStart;

    for (;;) {
        vTaskDelayUntil(&wake, pdMS_TO_TICKS(kPeriodMs));

        const bool off = CanBus::isBusOff();
        if (off && (!wasOff || millis() - offMs >= 1000)) {
            if (!wasOff) Serial.println("CAN: bus-off, requesting recovery");
            CanBus::recover();
            offMs = millis();
        } else if (!off && wasOff) {
            Serial.println("CAN: recovered from bus-off");
        }
        wasOff = off;

        ControlTask::Snapshot s;
        if (!ControlTask::read(s)) continue;
        if (s.imuBack.count != imuBack) {
            imuBack = s.imuBack.count;
            logImuBack(s.imuBack);
        }
        if (s.state != state) {
            Serial.printf("BALANCE: %s -> %s", runStateName(state), runStateName(s.state));
            if (s.state == RunState::Tripped) Serial.printf(" (gate 0x%03X)", s.tripGate);
            Serial.println();
            state = s.state;
        }
        for (int i = 0; i < 2; ++i) checkNode(s.link[i], nodes[i], s.state == RunState::Active);

        const bool mayStart = s.state == RunState::Disabled && !off && !DriverUpdate::busy() &&
                              !s.link[0].cfg.measuring() && !s.link[1].cfg.measuring();
        const uint8_t start = motorStart.poll(s.link, mayStart, millis());
        for (int i = 0; i < 2; ++i) {
            if (start >> i & 1) Serial.printf("DRV %u: starting its motor\n", s.link[i].node);
        }
        if (start) ControlTask::startDrivers(start);
    }
}

}  // namespace

void Supervisor::start()
{
    xTaskCreatePinnedToCore(supervisorTask, "supervisor", 4096, nullptr, 5, nullptr, 0);
}
