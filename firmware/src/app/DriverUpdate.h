// Firmware update of a motor driver over CAN (spec §4.2), from an image sent
// by the web page. The transfer is BldcCanUpdater (lib/); a task on core 0
// runs it, and the control task sends its frames with the queued commands.
#pragma once

#include <stddef.h>
#include <stdint.h>

namespace DriverUpdate {

constexpr size_t kMaxImage = 124928;  // the driver's firmware area

struct Status {
    uint8_t node;     // 0: none since boot
    bool busy, ok;
    uint8_t percent;
    char text[96];    // step, or how it ended
};

bool busy();
Status status();

// Memory for an image, or null (busy, size, no memory). Then start() or
// discard().
uint8_t *allocate(size_t size);
void discard();
// False if it isn't an update image; status().text says why.
bool start(uint8_t node);

}  // namespace DriverUpdate
