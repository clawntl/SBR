#include "app/Ota.h"

#include <esp_ota_ops.h>
#include <string.h>

#include "Config.h"

// The Arduino core would otherwise accept a new image as soon as it boots.
extern "C" bool verifyRollbackLater() { return true; }

namespace {

// In every build of this firmware: tells its images from other ESP32-S31 ones.
// The page reads the version from it. '@' appears only at the ends.
const char kMarker[] __attribute__((used)) = "@SBR-MK2-FW:" FW_VERSION "@";
constexpr size_t kMarkerLen = 12;  // up to the version

constexpr uint16_t kChipEsp32S31 = 0x0020;
constexpr uint32_t kAppDescMagic = 0xABCD5432;
constexpr size_t kHeaderLen      = 36;

esp_ota_handle_t gHandle        = 0;
const esp_partition_t *gSlot    = nullptr;
size_t gSize = 0, gGot = 0, gMatched = 0;

}  // namespace

const char *Ota::begin(size_t size)
{
    cancel();
    const esp_partition_t *slot = esp_ota_get_next_update_partition(nullptr);
    if (slot == nullptr) return "no free firmware slot";
    if (size < 65536 || size > slot->size) return "not a firmware image (wrong size)";
    if (esp_ota_begin(slot, OTA_WITH_SEQUENTIAL_WRITES, &gHandle) != ESP_OK) return "can't write to flash";
    gSlot    = slot;
    gSize    = size;
    gGot     = 0;
    gMatched = 0;
    return nullptr;
}

const char *Ota::write(const uint8_t *data, size_t len)
{
    if (gSlot == nullptr) return "not started";
    if (gGot == 0) {
        uint16_t chip;
        uint32_t magic;
        if (len < kHeaderLen) return "upload too short";
        memcpy(&chip, data + 12, sizeof(chip));
        memcpy(&magic, data + 32, sizeof(magic));
        if (data[0] != 0xE9 || chip != kChipEsp32S31 || magic != kAppDescMagic) {
            return "not an ESP32-S31 app image: use firmware.bin, not firmware.factory.bin";
        }
    }
    for (size_t i = 0; i < len && gMatched < kMarkerLen; ++i) {
        gMatched = data[i] == kMarker[gMatched] ? gMatched + 1 : data[i] == kMarker[0] ? 1 : 0;
    }
    if (esp_ota_write(gHandle, data, len) != ESP_OK) return "flash write failed";
    gGot += len;
    return nullptr;
}

const char *Ota::finish()
{
    if (gSlot == nullptr) return "not started";
    if (gGot != gSize || gMatched < kMarkerLen) {
        const char *why = gGot != gSize ? "the upload was cut short" : "not the firmware of this robot";
        cancel();
        return why;
    }
    const esp_partition_t *slot = gSlot;
    gSlot = nullptr;  // esp_ota_end() frees the handle either way
    if (esp_ota_end(gHandle) != ESP_OK) return "the image is damaged";
    if (esp_ota_set_boot_partition(slot) != ESP_OK) return "can't switch to the new firmware";
    return nullptr;
}

void Ota::cancel()
{
    if (gSlot != nullptr) esp_ota_abort(gHandle);
    gSlot = nullptr;
}

bool Ota::onTrial()
{
    esp_ota_img_states_t state;
    return esp_ota_get_state_partition(esp_ota_get_running_partition(), &state) == ESP_OK &&
           state == ESP_OTA_IMG_PENDING_VERIFY;
}

void Ota::confirm() { esp_ota_mark_app_valid_cancel_rollback(); }
