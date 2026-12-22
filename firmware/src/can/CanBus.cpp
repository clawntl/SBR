#include "can/CanBus.h"

#include <ACAN_ESP32FD.h>
#include <Arduino.h>
#include <freertos/FreeRTOS.h>
#include <freertos/queue.h>
#include <freertos/task.h>
#include <string.h>

#include "PinConfig.h"
#include "util/Hot.h"
#include "util/RunOnCore.h"

namespace {

using Mode = ACAN_ESP32FD_Settings::ModuleMode;

constexpr uint32_t kFilterId   = 0x100;  // driver telemetry 0x100-0x10F (spec §4.1)
constexpr uint32_t kFilterMask = 0x7F0;

constexpr uint8_t kTagPing     = 0x01;
constexpr uint8_t kTagLoop     = 0x03;

constexpr int kLoopFrames       = 64;
constexpr int kLoopWaitMs       = 20;

ACAN_ESP32FD can0;

QueueHandle_t gCommands = nullptr;
QueueHandle_t gTap      = nullptr;
volatile uint8_t gTapNode = 0;

volatile bool gUp     = false;
volatile bool gPaused = false;  // loopback test running: control task keeps off

struct Timing {
    uint32_t beginErr     = 0;
    uint32_t consistency  = 0;
    uint32_t bitRate      = 0;
    float samplePct       = 0;
    bool filterOk         = false;
    Mode mode             = ACAN_ESP32FD_Settings::NORMAL;
} gTiming;

// Written by the control task.
struct Counters {
    uint32_t rx       = 0;
    uint32_t tx       = 0;
    uint32_t sendFail = 0;
} gCount;

uint32_t gPingSeq = 0;

const char *modeName(Mode m)
{
    switch (m) {
        case ACAN_ESP32FD_Settings::NORMAL:           return "normal";
        case ACAN_ESP32FD_Settings::LOOP_BACK_NO_ACK: return "loopback (no ACK)";
        case ACAN_ESP32FD_Settings::LOOP_BACK:        return "loopback";
        case ACAN_ESP32FD_Settings::LISTEN_ONLY:      return "listen only";
    }
    return "?";
}

struct BeginJob {
    const ACAN_ESP32FD_Settings *settings;
    uint32_t err;
};

void beginOnCore1(void *p)
{
    BeginJob &job = *static_cast<BeginJob *>(p);
    job.err       = can0.begin(*job.settings);
}

// Call with can0 stopped.
bool startBus(Mode mode)
{
    ACAN_ESP32FD_Settings s(CanBus::kBitRate, CanBus::kSamplePermill);
    s.mTxPin      = PIN_CAN_TX;
    s.mRxPin      = PIN_CAN_RX;
    s.mModuleMode = mode;
    s.mDriverReceiveFIFOSize  = 64;
    s.mDriverTransmitFIFOSize = 4;  // short: never hold a backlog of old currents
    gTiming.filterOk = s.mFilters.addMaskFilter(kFilterId, kFilterMask, false);

    BeginJob job = {&s, 0xFFFFFFFFu};
    RunOnCore::run(1, beginOnCore1, &job, "can begin");

    gTiming.beginErr    = job.err;
    gTiming.consistency = s.checkBitSettingConsistency();
    gTiming.bitRate     = s.actualArbitrationBitRate();
    gTiming.samplePct   = s.arbitrationSamplePointFromBitStart();
    gTiming.mode        = mode;
    gUp                 = (job.err == 0) && gTiming.filterOk;
    return gUp;
}

void printBeginLine()
{
    Serial.printf("CAN: begin %s (err 0x%08lX, settings 0x%08lX), %s, %lu bit/s, sample point "
                  "%.1f %%, filter 0x%03lX/0x%03lX %s\n",
                  gTiming.beginErr == 0 ? "ok" : "FAILED",
                  static_cast<unsigned long>(gTiming.beginErr),
                  static_cast<unsigned long>(gTiming.consistency), modeName(gTiming.mode),
                  static_cast<unsigned long>(gTiming.bitRate), gTiming.samplePct,
                  static_cast<unsigned long>(kFilterId), static_cast<unsigned long>(kFilterMask),
                  gTiming.filterOk ? "ok" : "REJECTED");
}

void putU32Be(uint8_t *p, uint32_t v)
{
    p[0] = static_cast<uint8_t>(v >> 24);
    p[1] = static_cast<uint8_t>(v >> 16);
    p[2] = static_cast<uint8_t>(v >> 8);
    p[3] = static_cast<uint8_t>(v);
}

void fillLoopFrame(CANMessage &m, int i)
{
    m.id  = kFilterId + (i & 0x0F);
    m.len = static_cast<uint8_t>(i % 9);
    for (int k = 0; k < 8; ++k) m.data[k] = static_cast<uint8_t>((i * 31 + k * 7) ^ 0xA5);
}

// Waits up to kLoopWaitMs for one frame.
bool waitFrame(CANMessage &m)
{
    for (int t = 0; t < kLoopWaitMs; ++t) {
        if (can0.receive(m)) return true;
        vTaskDelay(pdMS_TO_TICKS(1));
    }
    return can0.receive(m);
}

}  // namespace

bool CanBus::begin()
{
    if (gCommands == nullptr) gCommands = xQueueCreate(16, sizeof(CanFrame));
    if (gTap == nullptr) gTap = xQueueCreate(16, sizeof(CanFrame));
    const bool ok = startBus(ACAN_ESP32FD_Settings::NORMAL);
    printBeginLine();
    if (!ok) Serial.println("CAN: not running; motor use is blocked");
    return ok;
}

SBR_HOT bool CanBus::usable() { return gUp && !gPaused && !can0.isBusOff(); }

SBR_HOT bool CanBus::receive(CanFrame &f)
{
    if (!gUp || gPaused) return false;
    CANMessage m;
    while (can0.receive(m)) {
        if (m.ext || m.rtr || m.len > 8) continue;
        f.id  = static_cast<uint16_t>(m.id);
        f.len = m.len;
        memcpy(f.data, m.data, 8);
        ++gCount.rx;
        // Replies only, not the velocity and status stream.
        if (gTapNode != 0 && f.id == Minifoc::kIdTelemetryBase + gTapNode && f.len > 0 &&
            f.data[0] != Minifoc::kVelocity && f.data[0] != Minifoc::kStatus) {
            xQueueSend(gTap, &f, 0);
        }
        return true;
    }
    return false;
}

SBR_HOT bool CanBus::send(const CanFrame &f)
{
    if (!gUp || gPaused) return false;
    CANMessage m;
    m.id  = f.id;
    m.len = f.len;
    memcpy(m.data, f.data, 8);
    const bool ok = can0.tryToSend(m);
    if (ok) {
        ++gCount.tx;
    } else {
        ++gCount.sendFail;
    }
    return ok;
}

SBR_HOT bool CanBus::nextCommand(CanFrame &f)
{
    return gCommands != nullptr && xQueueReceive(gCommands, &f, 0) == pdTRUE;
}

bool CanBus::queueCommand(const CanFrame &f)
{
    return gCommands != nullptr && xQueueSend(gCommands, &f, pdMS_TO_TICKS(20)) == pdTRUE;
}

SBR_HOT bool CanBus::tryQueueCommand(const CanFrame &f)
{
    return gCommands != nullptr && xQueueSend(gCommands, &f, 0) == pdTRUE;
}

void CanBus::tap(uint8_t node)
{
    if (gTap != nullptr) xQueueReset(gTap);
    gTapNode = gTap != nullptr ? node : 0;
}

bool CanBus::tapped(CanFrame &f) { return gTap != nullptr && xQueueReceive(gTap, &f, 0) == pdTRUE; }

SBR_HOT bool CanBus::isBusOff() { return gUp && !gPaused && can0.isBusOff(); }

void CanBus::recover()
{
    if (gUp && !gPaused) can0.recoverFromBusOff();
}

bool CanBus::ping()
{
    CanFrame f;
    f.id      = kTestId;
    f.len     = 5;
    f.data[0] = kTagPing;
    putU32Be(&f.data[1], gPingSeq);
    if (!queueCommand(f)) return false;
    ++gPingSeq;
    return true;
}

bool CanBus::loopbackSelfTest()
{
    gPaused = true;
    vTaskDelay(pdMS_TO_TICKS(10));  // the control task finishes its cycle
    can0.end();
    gUp = false;
    if (!startBus(ACAN_ESP32FD_Settings::LOOP_BACK_NO_ACK)) {
        printBeginLine();
        Serial.println("canloop: FAIL (could not start in loopback)");
        CanBus::begin();
        gPaused = false;
        return false;
    }

    int sendFail = 0, back = 0, wrong = 0, missing = 0;
    CANMessage rx;
    while (can0.receive(rx)) {}  // nothing should be waiting, but start clean

    for (int i = 0; i < kLoopFrames; ++i) {
        CANMessage tx;
        fillLoopFrame(tx, i);
        if (!can0.tryToSend(tx)) {
            ++sendFail;
            continue;
        }
        if (!waitFrame(rx)) {
            ++missing;
            continue;
        }
        const bool same = rx.id == tx.id && !rx.ext && !rx.rtr && rx.len == tx.len &&
                          memcmp(rx.data, tx.data, tx.len) == 0;
        if (same) {
            ++back;
        } else {
            ++wrong;
        }
    }

    // Filter probe: 0x7F0 is outside 0x100-0x10F, so it must not come back.
    CANMessage probe;
    probe.id      = kTestId;
    probe.len     = 2;
    probe.data[0] = kTagLoop;
    probe.data[1] = 0xFF;
    const bool probeSent  = can0.tryToSend(probe);
    const bool probeLeaked = probeSent && waitFrame(rx);

    const uint32_t busErrors = can0.busErrorCount();
    const bool overflow      = can0.driverReceiveFIFODidOverflow();

    can0.end();
    gUp = false;
    startBus(ACAN_ESP32FD_Settings::NORMAL);
    gPaused = false;

    const bool pass = back == kLoopFrames && probeSent && !probeLeaked && busErrors == 0 &&
                      !overflow;
    Serial.printf("canloop: %d/%d frames back intact (%d wrong, %d missing, %d not sent)\n", back,
                  kLoopFrames, wrong, missing, sendFail);
    Serial.printf("canloop: filter %s 0x%03lX%s, bus errors %lu, rx overflow %s\n",
                  probeLeaked ? "LET THROUGH" : "rejected", static_cast<unsigned long>(kTestId),
                  probeSent ? "" : " (probe not sent)", static_cast<unsigned long>(busErrors),
                  overflow ? "yes" : "no");
    printBeginLine();
    Serial.printf("canloop: %s\n", pass ? "PASS" : "FAIL");
    return pass;
}

void CanBus::printStatus()
{
    const bool up          = gUp;
    const uint32_t busErr  = can0.busErrorCount();
    const uint16_t tec     = can0.txErrorCounter();
    const uint16_t rec     = can0.rxErrorCounter();
    const bool off         = can0.isBusOff();
    const uint32_t rxPeak  = can0.driverReceiveFIFOPeakCount();
    const uint32_t rxSize  = can0.driverReceiveFIFOSize();
    const bool rxOverflow  = can0.driverReceiveFIFODidOverflow();
    const uint32_t txPeak  = can0.driverTransmitFIFOPeakCount();
    const Counters c       = gCount;

    Serial.printf("CAN0: %s, %s, %lu bit/s, sample point %.1f %%\n", up ? "up" : "DOWN",
                  modeName(gTiming.mode), static_cast<unsigned long>(gTiming.bitRate),
                  gTiming.samplePct);
    Serial.printf("  bus errors %lu, TEC %u, REC %u, bus-off %s\n",
                  static_cast<unsigned long>(busErr), tec, rec, off ? "YES" : "no");
    Serial.printf("  rx %lu (FIFO peak %lu/%lu, overflow %s), tx FIFO peak %lu\n",
                  static_cast<unsigned long>(c.rx), static_cast<unsigned long>(rxPeak),
                  static_cast<unsigned long>(rxSize), rxOverflow ? "YES" : "no",
                  static_cast<unsigned long>(txPeak));
    Serial.printf("  tx %lu (%lu not queued)\n", static_cast<unsigned long>(c.tx),
                  static_cast<unsigned long>(c.sendFail));
}
