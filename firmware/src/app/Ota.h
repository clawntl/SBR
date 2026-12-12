// Firmware update of this controller over Wi-Fi (user, 2026-12-12). The image
// goes into the app slot not in use; the bootloader goes back to the old one
// if the new firmware doesn't reach confirm().
#pragma once

#include <stddef.h>
#include <stdint.h>

namespace Ota {

// One update: begin, write in order, finish. Each returns null, or why not.
// Flash writes stall both cores: only with the motors off.
const char *begin(size_t size);
const char *write(const uint8_t *data, size_t len);
const char *finish();  // checked and set to boot: restart now
void cancel();

// New firmware on trial after an update? confirm() keeps it (writes flash).
bool onTrial();
void confirm();

}  // namespace Ota
