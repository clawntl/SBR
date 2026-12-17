#include "app/Telemetry.h"

#include <Arduino.h>
#include <esp_heap_caps.h>
#include <stdio.h>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>

#include "app/TelemetryFrame.h"
#include "control/ControlTask.h"
#include "control/Balance.h"

namespace {

constexpr uint32_t kPeriodMs = 20;  // 50 Hz text stream (spec §8.3)

volatile Telemetry::Stream gStream = Telemetry::Stream::Off;
volatile bool gBinary              = false;

// Recording: written by sampleTask only, read by the web server once Done.
ControlSample *gCap                         = nullptr;
volatile Telemetry::CaptureState gCapState  = Telemetry::CaptureState::Idle;
volatile uint32_t gCapN = 0, gCapMax = 0;

void updateSampling()
{
    const Telemetry::CaptureState c = gCapState;
    ControlTask::setSampling(gBinary || c == Telemetry::CaptureState::Armed ||
                             c == Telemetry::CaptureState::Recording);
}

void record(const ControlSample &s)
{
    using C = Telemetry::CaptureState;
    if (gCapState == C::Armed && s.state == static_cast<uint8_t>(RunState::Active)) gCapState = C::Recording;
    if (gCapState != C::Recording) return;
    gCap[gCapN] = s;
    gCapN = gCapN + 1;
    if (gCapN >= gCapMax) {
        gCapState = C::Done;
        updateSampling();
    }
}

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
        int popped = 0;
        while (n < kBatch && ControlTask::nextSample(s)) {
            ++popped;
            record(s);
            if (gBinary) encodeSample(s, &buf[n++ * kSampleFrameBytes]);
        }
        if (n > 0) Serial.write(buf, n * kSampleFrameBytes);
        if (n < kBatch && popped < kBatch) vTaskDelay(pdMS_TO_TICKS(5));
    }
}

}  // namespace

void Telemetry::start()
{
    xTaskCreatePinnedToCore(telemetryTask, "telemetry", 4096, nullptr, 2, nullptr, 0);
    xTaskCreatePinnedToCore(sampleTask, "samples", 4096, nullptr, 2, nullptr, 0);
}

void Telemetry::setBinary(bool on)
{
    gBinary = on;
    updateSampling();
}

bool Telemetry::captureStart(int seconds, bool onBalance)
{
    if (seconds < 1 || seconds > kCaptureMaxS) return false;
    if (gCap == nullptr) {
        gCap = static_cast<ControlSample *>(
            heap_caps_malloc(sizeof(ControlSample) * 960 * kCaptureMaxS, MALLOC_CAP_SPIRAM));
        if (gCap == nullptr) return false;
    }
    gCapState = CaptureState::Idle;  // stops record() while the counts change
    updateSampling();
    vTaskDelay(pdMS_TO_TICKS(10));
    gCapN     = 0;
    gCapMax   = static_cast<uint32_t>(seconds) * 960;
    gCapState = onBalance ? CaptureState::Armed : CaptureState::Recording;
    updateSampling();
    return true;
}

void Telemetry::captureCancel()
{
    gCapState = gCapN > 0 ? CaptureState::Done : CaptureState::Idle;
    updateSampling();
}

Telemetry::CaptureStatus Telemetry::captureStatus() { return {gCapState, gCapN, gCapMax}; }

size_t Telemetry::captureCsv(uint32_t &row, char *buf, size_t size)
{
    constexpr float kDeg = 57.29578f;
    size_t n = 0;
    if (row == 0) {
        n = snprintf(buf, size,
                     "t_s,theta_deg,theta_rate_dps,lean_deg,heading_deg,yaw_rate_dps,wheel_rad,wheel_rate,"
                     "vel_l,vel_r,theta_ref_deg,wheel_ref_rad,theta_sflp_deg,i_cmd_l,i_cmd_r,iq_l,iq_r,gate,"
                     "state,mode,cycle_us,latency_us\n");
        ++row;
    }
    const uint32_t count = gCapState == CaptureState::Done ? gCapN : 0;
    while (row <= count && size - n > 400) {
        const ControlSample &s = gCap[row - 1];
        n += snprintf(buf + n, size - n,
                      "%.6f,%.3f,%.2f,%.3f,%.3f,%.2f,%.4f,%.3f,%.3f,%.3f,%.3f,%.4f,%.3f,%.3f,%.3f,%.3f,%.3f,"
                      "%u,%u,%u,%u,%u\n",
                      (s.tUs - gCap[0].tUs) * 1e-6, s.theta * kDeg, s.thetaDot * kDeg, s.lambda * kDeg,
                      s.psi * kDeg, s.psiDot * kDeg, s.phi, s.phiDot, s.velL, s.velR, s.thetaRef * kDeg, s.phiRef,
                      s.thetaSflp * kDeg, s.iCmdL * 1e-3, s.iCmdR * 1e-3, s.iqL * 1e-3, s.iqR * 1e-3, s.gate,
                      s.state, s.mode, s.cycleUs, s.latencyUs);
        ++row;
    }
    return n;
}

bool Telemetry::setStream(Stream s)
{
    // The game vector is only batched while it's being streamed (spec §8.3).
    if (!ControlTask::requestGameVector(s == Stream::Quat)) return false;
    gStream = s;
    return true;
}
