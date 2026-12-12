#include "app/Telemetry.h"

#include <Arduino.h>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>

#include "app/TelemetryFrame.h"
#include "control/ControlTask.h"

namespace {

constexpr uint32_t kPeriodMs = 20;  // 50 Hz text stream (spec §8.3)

volatile Telemetry::Stream gStream = Telemetry::Stream::Off;

void telemetryTask(void *)
{
    TickType_t wake       = xTaskGetTickCount();
    uint32_t lastQuat     = 0;
    uint32_t lastOverruns = 0, lastLate = 0, lastBadTags = 0;
    uint32_t tick         = 0;

    for (;;) {
        vTaskDelayUntil(&wake, pdMS_TO_TICKS(kPeriodMs));

        ControlTask::Snapshot s;
        if (!ControlTask::read(s)) continue;

        if (gStream == Telemetry::Stream::Quat && s.quatCount != lastQuat) {
            lastQuat = s.quatCount;
            // IMU-Visualiser quaternion mode: w;x;y;z
            Serial.printf("%.5f;%.5f;%.5f;%.5f\n", s.quat[0], s.quat[1], s.quat[2], s.quat[3]);
        } else if (gStream == Telemetry::Stream::Euler) {
            // IMU-Visualiser Euler mode: roll;pitch;yaw in degrees = lambda;theta;psi
            constexpr float kRadToDeg = 57.2957795f;
            Serial.printf("%.3f;%.3f;%.3f\n", s.est.lambda * kRadToDeg, s.est.theta * kRadToDeg,
                          s.est.psi * kRadToDeg);
        }

        // Spec §5.2 step 6: overruns and late drains are logged from core 0,
        // at most once a second.
        if (++tick % (1000 / kPeriodMs) != 0) continue;
        if (s.imu.overruns != lastOverruns || s.imu.late != lastLate ||
            s.imu.badTags != lastBadTags) {
            Serial.printf("IMU: overruns %lu, late %lu, bad tags %lu\n",
                          static_cast<unsigned long>(s.imu.overruns),
                          static_cast<unsigned long>(s.imu.late),
                          static_cast<unsigned long>(s.imu.badTags));
            lastOverruns = s.imu.overruns;
            lastLate     = s.imu.late;
            lastBadTags  = s.imu.badTags;
        }
    }
}

// Binary samples (spec §8.4), separate from the text task: written a batch of
// whole frames at a time, so text lines only ever land between frames.
void sampleTask(void *)
{
    constexpr int kBatch = 16;
    static uint8_t buf[kBatch * kSampleFrameBytes];
    for (;;) {
        ControlSample s;
        int n = 0;
        while (n < kBatch && ControlTask::nextSample(s)) encodeSample(s, &buf[n++ * kSampleFrameBytes]);
        if (n > 0) Serial.write(buf, n * kSampleFrameBytes);
        if (n < kBatch) vTaskDelay(pdMS_TO_TICKS(5));
    }
}

}  // namespace

void Telemetry::start()
{
    xTaskCreatePinnedToCore(telemetryTask, "telemetry", 4096, nullptr, 2, nullptr, 0);
    xTaskCreatePinnedToCore(sampleTask, "samples", 4096, nullptr, 2, nullptr, 0);
}

bool Telemetry::setStream(Stream s)
{
    // The game vector is only batched while it's being streamed (spec §8.3).
    if (!ControlTask::requestGameVector(s == Stream::Quat)) return false;
    gStream = s;
    return true;
}
