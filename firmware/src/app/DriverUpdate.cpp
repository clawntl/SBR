#include "app/DriverUpdate.h"

#include <Arduino.h>
#include <BldcCanUpdater.h>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>

#include "can/CanBus.h"

namespace {

class Port : public bldc::CanPort {
public:
    bool send(const bldc::CanFrame &f) override
    {
        if (f.len > 8) return false;
        CanFrame c;
        c.id  = static_cast<uint16_t>(f.id);
        c.len = f.len;
        memcpy(c.data, f.data, f.len);
        return CanBus::tryQueueCommand(c);
    }
    bool canFd() const override { return false; }
    uint32_t millis() const override { return ::millis(); }
};

class Image : public bldc::ImageSource {
public:
    uint8_t *data   = nullptr;
    uint32_t length = 0;
    uint32_t size() const override { return length; }
    bool read(uint32_t offset, uint8_t *dst, uint32_t len) override
    {
        if (data == nullptr || offset > length || len > length - offset) return false;
        memcpy(dst, data + offset, len);
        return true;
    }
};

Port gPort;
Image gImage;
bldc::Updater gUpdater(gPort);
volatile bool gBusy = false;
portMUX_TYPE gMux   = portMUX_INITIALIZER_UNLOCKED;
DriverUpdate::Status gStatus = {};

void report(uint8_t node, bool busy, bool ok, uint8_t percent, const char *text)
{
    portENTER_CRITICAL(&gMux);
    gStatus.node    = node;
    gStatus.busy    = busy;
    gStatus.ok      = ok;
    gStatus.percent = percent;
    strlcpy(gStatus.text, text, sizeof(gStatus.text));
    portEXIT_CRITICAL(&gMux);
}

void updateTask(void *arg)
{
    const uint8_t node = static_cast<uint8_t>(reinterpret_cast<uintptr_t>(arg));
    CanBus::tap(node);
    while (gUpdater.busy()) {
        CanFrame f;
        while (CanBus::tapped(f)) {
            bldc::CanFrame b;
            b.id  = f.id;
            b.len = f.len;
            memcpy(b.data, f.data, sizeof(f.data));
            gUpdater.onFrame(b);
        }
        gUpdater.poll();
        report(node, true, false, gUpdater.progressPercent(), bldc::Updater::stateName(gUpdater.state()));
        vTaskDelay(1);
    }
    CanBus::tap(0);
    char text[96];
    const bldc::ImageInfo &i = gUpdater.image();
    const bool ok            = gUpdater.state() == bldc::Updater::State::Done;
    if (ok) {
        snprintf(text, sizeof(text), "Updated to %u.%u.%u", i.major, i.minor, i.patch);
    } else {
        snprintf(text, sizeof(text), "Failed: %s (%s, status %u)", bldc::Updater::errorName(gUpdater.error()),
                 bldc::Updater::stateName(gUpdater.failedIn()), gUpdater.blStatus());
    }
    Serial.printf("DRV %u: firmware update: %s\n", node, text);
    report(node, false, ok, ok ? 100 : gUpdater.progressPercent(), text);
    DriverUpdate::discard();
    gBusy = false;
    vTaskDelete(nullptr);
}

}  // namespace

bool DriverUpdate::busy() { return gBusy; }

DriverUpdate::Status DriverUpdate::status()
{
    portENTER_CRITICAL(&gMux);
    const Status s = gStatus;
    portEXIT_CRITICAL(&gMux);
    return s;
}

uint8_t *DriverUpdate::allocate(size_t size)
{
    if (gBusy || size < 256 || size > kMaxImage) return nullptr;
    discard();
    gImage.data   = static_cast<uint8_t *>(ps_malloc(size));
    gImage.length = gImage.data != nullptr ? size : 0;
    return gImage.data;
}

void DriverUpdate::discard()
{
    free(gImage.data);
    gImage.data   = nullptr;
    gImage.length = 0;
}

bool DriverUpdate::start(uint8_t node)
{
    if (gBusy || gImage.data == nullptr) return false;
    if (!gUpdater.start(node, gImage)) {
        report(node, false, false, 0, "Not an update image: use <board>-<version>.bin, not firmware.bin or the -full one");
        discard();
        return false;
    }
    gBusy = true;
    report(node, true, false, 0, "Starting");
    if (xTaskCreatePinnedToCore(updateTask, "drvupdate", 4096, reinterpret_cast<void *>(static_cast<uintptr_t>(node)),
                                3, nullptr, 0) != pdPASS) {
        gUpdater.cancel();
        discard();
        gBusy = false;
        report(node, false, false, 0, "Not enough memory");
        return false;
    }
    return true;
}
