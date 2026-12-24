# Development

How to build, flash and test the firmware and the page. The rules for changes (pinned versions, the safety gate,
what to ask first) are in [FIRMWARE.md](../agents/FIRMWARE.md) and [implementation-plan.md §0, §3](../implementation-plan.md).

## How it's built

![From the sources to the robot](../images/build-flow.svg)

The page (`web/`) is built into one HTML file, which the firmware build embeds. One `firmware.bin` therefore holds
both, and updating the robot updates the page.

## What you need

- **PlatformIO** (VS Code extension, or the CLI). The platform is pinned in `firmware/platformio.ini`
  (pioarduino, Arduino-ESP32 4.0 on ESP-IDF 6.1).
- **Node.js**, the version in `web/.node-version` (only to build the page; nothing of it runs on the robot but the
  built file).
- **Python 3** for the build scripts and tools.
- Open `sbr.code-workspace` in VS Code for the tasks below.

## Firmware

From `firmware/`:

```
pio run -e s31zero                              # build (builds the page too if it changed)
pio run -e s31zero -t upload --upload-port COMx # flash over USB
pio test -e native                              # unit tests on the PC
pio device monitor                              # USB console (commands: spec §8.3)
```

Or flash over Wi-Fi: **Updates** tab, choose `firmware/.pio/build/s31zero/firmware.bin`. The motors must be off; if
the new firmware doesn't run for 10 s the robot goes back to the old one.

**On a NAS share:** Windows won't run the test programs from the network drive. Point the build folder somewhere
local: `PLATFORMIO_BUILD_DIR=%LOCALAPPDATA%\pio-build\SBR` for `pio test -e native`.

The version is `FW_VERSION` in `firmware/include/Config.h`: one step per commit.

### Code map

```
firmware/src/
  main.cpp        starts the tasks
  imu/            LSM6DSV16X: SPI, FIFO, sample decoding
  est/            gravity filter, gyro zeroing
  can/            CAN bus, MiniFOC protocol, driver link states
  control/        control task, balance law and settings, safety gate
  app/            supervisor, console, web server and Wi-Fi, settings (NVS), telemetry, OTA, driver updates, light
  util/           ring buffer, seqlock snapshot, small maths
firmware/test/    native unit tests (filter, balance, CAN link, FIFO decoder, ...)
```

## The web page

The page is Svelte 5 and TypeScript in `web/src/`. Details: [web/README.md](../../web/README.md).

**Try it without a robot:** VS Code task **Web page: simulated robot**, then open `http://localhost:5173`. The
simulator answers like the firmware: Resume makes it "balance", the stick drives it.

| VS Code task | Does |
|---|---|
| Web page: simulated robot | Page on this PC, talking to a simulated robot |
| Web page: device preview | The page as a Pixel 6 (both ways), Retroid G2 and PC at 16:9 and 21:9 show it, side by side |
| Web page: real robot | Page on this PC, talking to the real robot (join its Wi-Fi first); no flashing needed to try a change |
| Web page: simulated robot, phone on this network | As the first, reachable from a phone on the same network |
| Web page: check and build | Type check, then build |

**Changing the page's look:** new UI is drawn as a mockup in `web/mockup/` first and shown in the device preview
(`http://localhost:5173/devices?url=/mockup/`), then built once agreed. It has to work on a phone upright and on its
side, on a Retroid Pocket G2 with its gamepad, and on a PC.

**Checks:**

```
python web/build.py --check            # type check (svelte-check)
node web/tools/test-page.mjs           # drives the page in headless Edge against the simulator (~4 min)
```

## Tests on the robot

- **Automated tests** (Log tab): test files in [tools/web-tests](../../tools/web-tests/README.md) walk you through a
  test and save a results file with everything the robot sent. Numbers from it: `tools/stage5_report.py` (Stage 5),
  `tools/balance_report.py` (Stages 7 and 8), `tools/drive_report.py` (driving tests).
- **Recording** (Tune tab): every control cycle as CSV.
- **USB telemetry**: `bin on` on the console, then `tools/telemetry.py` writes CSV.
- **Stage 3 hardware tests**: `tools/stage3_test.py`, results in `test-results/stage3/`; `--tests accelcal,angle`
  calibrates the accelerometer first (spec §5.4).
- **CAN Bench** sequences on a CANable for the CAN side.

## Model and gains

`tools/model/robot.json` holds the measured and estimated robot values; `tools/model/design.py` works from them.
The LQR gain design is Stage 6 work ([roadmap](../ROADMAP.md) W-2).

## Dependencies

Every version is pinned (platform, libraries, vendored code, npm packages). `python tools/deps.py backup` copies all
outside code to the NAS outside the project; run it after changing a pin. `check` verifies the backup, `outdated`
lists newer versions without changing anything, `test --firmware` builds offline from the backup alone. The same
four are VS Code tasks (**Dependencies: …**).

## The docs' pictures

| Pictures | Made by | Run |
|---|---|---|
| Diagrams (`docs/images/*.svg`) | `tools/diagrams/` (Python, no packages): `hw.py`, `sw.py`, `flow.py`, `control.py` | `python tools/diagrams/all.py` |
| Robot drawings (`robot-geometry.svg`, `robot-poses.svg`) | `web/tools/doc-robot.mjs` | `node web/tools/doc-robot.mjs` |
| Page screenshots (`page-*.webp`) | `web/tools/doc-shots.mjs`, headless Edge against the simulator | Start **Web page: simulated robot**, then `node web/tools/doc-shots.mjs [url] [name ...]` |

Then check them: `node web/tools/doc-check.mjs` lists text that overlaps other text or has a line running through
it (it can't see lines crossing lines, so look at the pictures too).

Keep the docs current with every change (rule in [AGENTS.md](../../AGENTS.md)): redraw `stages.svg` (in
`tools/diagrams/flow.py`) when a stage changes, the control diagrams (`control.py`) when the model or controller
changes, and retake the screenshots after a visible change to the page.
