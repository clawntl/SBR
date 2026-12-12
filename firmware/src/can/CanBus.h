// CAN0 through ACAN-ESP32FD (spec §4.1). The control task owns the traffic:
// it drains RX and sends every frame. Other tasks queue commands
// (queueCommand) and the supervisor handles bus-off.
#pragma once

#include <stdint.h>

#include "can/MinifocProtocol.h"

namespace CanBus {

constexpr uint32_t kBitRate       = 1'000'000;
constexpr uint32_t kSamplePermill = 875;
constexpr uint32_t kTestId        = 0x7F0;  // `canping`

// Starts CAN0 in normal mode (on core 1). Logs the begin() error code, bit
// rate and sample point. False is fatal for motor use (spec §4.1).
bool begin();

// --- control task only, non-blocking ---
// Bus started, not in the loopback test, not bus-off.
bool usable();
bool receive(CanFrame &f);
bool send(const CanFrame &f);
bool nextCommand(CanFrame &f);  // queued by queueCommand()

// --- other tasks ---
bool queueCommand(const CanFrame &f);
bool tryQueueCommand(const CanFrame &f);  // false if the queue is full
// Copies the replies of one node (0: none) for the firmware updater.
void tap(uint8_t node);
bool tapped(CanFrame &f);
bool isBusOff();
void recover();  // ask the controller to leave bus-off
bool ping();

// `canloop`: restarts CAN0 in LOOP_BACK_NO_ACK, checks frames through the
// controller and the filter, then goes back to normal mode. Only with the
// drivers offline (the caller checks).
bool loopbackSelfTest();

void printStatus();

}  // namespace CanBus
