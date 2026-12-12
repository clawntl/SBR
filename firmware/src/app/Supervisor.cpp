#include "app/Supervisor.h"

#include <Arduino.h>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>

#include "can/CanBus.h"
#include "control/ControlTask.h"

namespace {

constexpr uint32_t kPeriodMs = 20;
constexpr uint32_t kRetryMs  = 500;

struct Node {
    LinkState state     = LinkState::Offline;
    uint32_t errorCount = 0;
    uint8_t battery     = 0;
    uint32_t sentMs     = 0;
};

void checkNode(const DriverLink &l, Node &n)
{
    if (l.state != n.state) {
        Serial.printf("DRV %u: %s -> %s\n", l.node, linkStateName(n.state), linkStateName(l.state));
        n.state = l.state;
    }
    if (l.errorCount != n.errorCount) {
        Serial.printf("DRV %u: error %u (%lu so far)\n", l.node, l.lastError,
                      static_cast<unsigned long>(l.errorCount));
        n.errorCount = l.errorCount;
    }
    // Report only: the battery cut-out is not agreed yet (spec §7.7).
    const uint8_t battery = l.flags & (Minifoc::kFlagBatteryLow | Minifoc::kFlagBatteryCritical |
                                       Minifoc::kFlagBatteryMismatch);
    if (battery != n.battery) {
        Serial.printf("DRV %u: battery flags 0x%02X at %.2f V\n", l.node, battery, l.supplyMv * 1e-3f);
        n.battery = battery;
    }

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
    }
}

void supervisorTask(void *)
{
    TickType_t wake   = xTaskGetTickCount();
    Node nodes[2];
    RunState state    = RunState::Disabled;
    bool wasOff       = false;
    uint32_t offMs    = 0;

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
        if (s.state != state) {
            Serial.printf("BALANCE: %s -> %s", runStateName(state), runStateName(s.state));
            if (s.state == RunState::Tripped) Serial.printf(" (gate 0x%03X)", s.tripGate);
            Serial.println();
            state = s.state;
        }
        for (int i = 0; i < 2; ++i) checkNode(s.link[i], nodes[i]);
    }
}

}  // namespace

void Supervisor::start()
{
    xTaskCreatePinnedToCore(supervisorTask, "supervisor", 4096, nullptr, 5, nullptr, 0);
}
