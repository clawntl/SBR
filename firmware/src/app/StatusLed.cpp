#include "app/StatusLed.h"

#include <Arduino.h>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>

#include "PinConfig.h"
#include "app/Wireless.h"
#include "control/ControlTask.h"
#include "util/ColourWheel.h"

namespace {

constexpr uint32_t kTickMs       = 10;   // BOOT sampling period
constexpr uint32_t kHueStepEvery = 3;    // ticks per hue step: 360 steps * 30 ms ~ 11 s per cycle
constexpr uint8_t  kLevel        = 32;   // LED brightness (of 255); the LED is bright and close
constexpr uint32_t kHintMs       = 1000; // BOOT held this long: blue, counting
constexpr uint32_t kResetMs      = 5000; // BOOT held this long: Wi-Fi back to its own network
constexpr uint32_t kFlashMs      = 3000; // then blue flashes this long

// Colour wheel: drivers not running. Green: both drivers running, 0 A.
// Magenta: test currents. Yellow: waiting to be held upright. White:
// balancing. Red: tripped or a driver fault.
void stateColour(Rgb &c)
{
    ControlTask::Snapshot s;
    if (!ControlTask::read(s)) {
        c = {200, 0, 0};  // not running: the IMU has not answered since the start
        return;
    }

    // Bright red for 0.5 s after any IMU data fault (no INT1, corrupt words):
    // finds a bad connection by hand.
    static uint32_t lastFaults = 0, faultMs = 0;
    const uint32_t faults = s.imu.intTimeouts + s.imu.badTags + s.imu.overruns;
    if (faults != lastFaults) {
        lastFaults = faults;
        faultMs    = millis();
    }
    if (faultMs != 0 && millis() - faultMs < 500) {
        c = {200, 0, 0};
        return;
    }
    if (s.link[0].state == LinkState::Fault || s.link[1].state == LinkState::Fault ||
        s.state == RunState::Tripped) {
        c = {kLevel, 0, 0};
    } else if (s.state == RunState::Active) {
        c = {kLevel, kLevel, kLevel};
    } else if (s.state == RunState::Waiting) {
        c = {kLevel, kLevel, 0};
    } else if (s.state == RunState::Test) {
        c = {kLevel, 0, kLevel};
    } else if (s.link[0].state == LinkState::Running && s.link[1].state == LinkState::Running) {
        c = {0, kLevel, 0};
    }
}

void statusTask(void *)
{
    // BOOT is a strapping pin. It's only read here, after boot.
    pinMode(PIN_BOOT_BTN, INPUT_PULLUP);

    bool stablePressed  = digitalRead(PIN_BOOT_BTN) == LOW;
    bool lastRawPressed = stablePressed;
    uint32_t hue        = 0;
    uint32_t tick       = 0;
    uint32_t pressCount = 0;
    uint32_t pressMs    = 0;   // when BOOT went down
    bool resetDone      = false;
    uint32_t flashUntil = 0;

    for (;;) {
        const uint32_t now = millis();
        // Held BOOT: Wi-Fi back to its own network. The press has stopped the
        // robot already, so it is paused (and the settings can be saved).
        if (stablePressed && !resetDone && now - pressMs >= kResetMs) {
            resetDone = true;
            Wireless::resetToAp();
            flashUntil = now + kFlashMs;
            Serial.println("BOOT held 5 s: Wi-Fi back to its own network");
        }
        if (tick % kHueStepEvery == 0) {
            Rgb c = colourWheel(hue, kLevel);
            stateColour(c);
            if (static_cast<int32_t>(flashUntil - now) > 0) c = (now / 150) % 2 ? Rgb{0, 0, 200} : Rgb{0, 0, 0};
            else if (stablePressed && !resetDone && now - pressMs >= kHintMs) c = {0, 0, kLevel};
            rgbLedWrite(PIN_LED_RGB, c.r, c.g, c.b);
            hue = (hue + 1) % 360;
        }

        // Debounce: two equal samples 10 ms apart.
        const bool rawPressed = digitalRead(PIN_BOOT_BTN) == LOW;
        if (rawPressed == lastRawPressed && rawPressed != stablePressed) {
            stablePressed = rawPressed;
            if (stablePressed) {
                pressMs   = now;
                resetDone = false;
                ControlTask::stop();
                ++pressCount;
                Serial.printf("BOOT pressed (%lu): stop\n", static_cast<unsigned long>(pressCount));
            } else {
                Serial.println("BOOT released");
            }
        }
        lastRawPressed = rawPressed;

        ++tick;
        vTaskDelay(pdMS_TO_TICKS(kTickMs));
    }
}

}  // namespace

void StatusLed::start()
{
    xTaskCreatePinnedToCore(statusTask, "status", 3072, nullptr, 1, nullptr, 0);
}
