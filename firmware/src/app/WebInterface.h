// The web interface: the page (web/, Svelte, embedded in flash by
// scripts/embed_web.py) at /, its WebSocket at /ws, OTA, the Wi-Fi sign-in
// portal. Core 0, ESP-IDF's HTTP server with WebSocket.
#pragma once

namespace WebInterface {
void start();
// Console `web`: network name, password, address. json: also print the
// messages the page gets.
void print(bool json);
// Console `owner reset`: no owner password, nothing remembered (spec §8.1,
// Several people). Done by the web task within 0.1 s.
void ownerReset();
}
