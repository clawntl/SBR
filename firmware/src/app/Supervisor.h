// Supervisor task (spec §8.1): core 0, 50 Hz. Driver settings after a driver
// (re)start, the motors' start after power-up, bus-off recovery, and a log of link changes.
#pragma once

namespace Supervisor {
void start();
}
