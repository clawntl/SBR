// SBR_HOT: code that runs every control cycle. On the robot it goes in
// internal RAM (IRAM), so it never waits for flash through the 16 KB
// instruction cache, which Wi-Fi and the web server on the other core keep
// filling (D-10). In the host tests it means nothing.
#pragma once

#if defined(ESP_PLATFORM)
#include <esp_attr.h>
#define SBR_HOT IRAM_ATTR
#else
#define SBR_HOT
#endif
