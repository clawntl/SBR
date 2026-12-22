// TEMPORARY tuning page (user's request, 2026-12-12): the EBS-SBR web page,
// with "Start motors" whenever a driver is idle, a binary joystick and a choice
// of drive layouts added (data/index.html, embedded in flash by scripts/embed_web.py), on
// the robot's own access point. Core 0, ESP-IDF's HTTP server with WebSocket.
// Tuning, Pause/Resume, driving and live readings work; the page's driver, recording, gamepad and WiFi tabs get no answer.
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
