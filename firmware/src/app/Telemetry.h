// Telemetry task (spec §8.1), core 0. Text streams for IMU-Visualiser
// (`stream q`, Stage 2; `stream e`, Stage 3)
// and logging of IMU overruns from core 0 (spec §5.2).
#pragma once

#include <stddef.h>
#include <stdint.h>

namespace Telemetry {

enum class Stream { Off, Quat, Euler };

void start();

// `stream q|e|off`. Also switches the SFLP game vector in the FIFO (only for q).
bool setStream(Stream s);

// `bin on|off`: binary control samples on the serial port (spec §8.4).
void setBinary(bool on);

// Recording of every control cycle into PSRAM, for the web page (up to
// kCaptureMaxS). trigger: now, or once the robot starts balancing.
constexpr int kCaptureMaxS = 60;
enum class CaptureState : uint8_t { Idle, Armed, Recording, Done };
struct CaptureStatus {
    CaptureState state;
    uint32_t n, max;  // samples
};
bool captureStart(int seconds, bool onBalance);
void captureCancel();
CaptureStatus captureStatus();
// The recording as CSV, a piece at a time: fills buf from line `row` on (row
// 0 is the header), returns the bytes written and moves row on; 0 when done.
size_t captureCsv(uint32_t &row, char *buf, size_t size);

}  // namespace Telemetry
