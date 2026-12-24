# Balance controller: implementation spec

Spec for building the controller firmware for a two-wheeled balancing robot: Waveshare ESP32-S31-Zero, LSM6DSV16X IMU, two MiniFOC Mk2 drivers on CAN. Written for Claude Code. The human-readable overview (with diagrams) is the doc *ESP32-S31 balancing robot controller — implementation plan*; if the two disagree, ask.

Last updated 2026-11-25.

---

## 0. Ground rules (read first)

1. **Work one stage at a time** (§10). Don't start a stage until the previous stage's acceptance checks pass and the user has confirmed. Each stage ends with something the user can test on hardware.
2. **Don't add features nobody asked for.** This robot is a sister project to [EBS-SBR](https://github.com/engbuildspace/EBS-SBR). EBS-SBR is reference material only. Don't copy its features, settings or behaviours unless the user has agreed (§11 lists the candidates). That includes "small" ones such as learned trim, lift detection, captive portals or settings registries. If something seems needed, ask.
3. **Ask before:**
   - changing the pin map, the CAN IDs or the protocol;
   - adding a dependency;
   - changing a decided item (§1.3);
   - writing any code path that can command non-zero motor current outside the stage that introduces it.
4. **Motor safety.** Every current command goes through the safety gate (§7.6) and a per-wheel clamp. Test commands that drive motors clamp to 0.5 A and only exist from Stage 4. The balance controller drives motors only from Stage 7.
5. **Pin every version:** platform release, libraries (tag or commit SHA), vendored code with its licence.
6. **Open decisions** (§12): if a stage needs one that is still open, stop and ask.

---

## 1. System

### 1.1 Hardware

| Part | Role | Notes |
|---|---|---|
| Waveshare ESP32-S31-Zero | Controller | ESP32-S31: dual-core RISC-V at 320 MHz, FPU, 2 × TWAI-FD controllers, USB Serial/JTAG. 16/32 MB flash, 16/32 MB PSRAM |
| LSM6DSV16X | IMU, on the controller protoboard **near the top of the body** (not on the axle) | SPI. INT1 only |
| SIT1051T/3 | CAN transceiver on the controller protoboard | Must be the **/3 (VIO) version**: VCC 5 V, VIO 3.3 V, so RXD swings 0–3.3 V (ESP32 pins are not 5 V tolerant). S tied low = normal mode. A plain SIT1051T has no VIO and outputs 5 V on RXD: then RXD needs a divider |
| 2 × MiniFOC Mk2 | FOC current-mode motor drivers | [BLDC-Driver](https://github.com/clawntl/BLDC-Driver) firmware, node 1 = left, node 2 = right |
| 2 × GM3506 | Direct-drive gimbal motors | 11 pole pairs, 5.6 Ω line-to-line (2.8 Ω per phase) |
| Battery | 3S 18650 Li-ion | 5 V buck on the controller protoboard into the Zero's 5V pin |
| Battery sense (later) | INA226 on I²C (GPIO50/51) | Not on the protoboard yet; don't implement until asked |

The robot has **two rings in the pitch plane** (one each side, outboard of the wheels; see the user's CAD). Their centre is close to the centre of mass, **well above the wheel axle**. Consequences:

- **On its wheels** (near upright) the robot is an ordinary inverted pendulum: the CoM sits a distance l ≈ d_c above the axle, where d_c is the axle-to-ring-centre distance.
- **On its rings** (every other pose, including upside down) the wheels are in the air and work as reaction wheels. The rings are **ellipses**, 156 mm tall (body z) × 140.4 mm wide (body x) when upright, so the ring centre rides at h(θ) = √(a²·sin²θ + b²·cos²θ) above the floor (a = 70.2 mm, b = 78 mm): 78 mm on the ring ends (upright, inverted), 70.2 mm lying on the front or back. A 66 mm circle about the axle is cut out of the rings, and a **flat** on each side of the bottom, on the floor line at 25° tilt and tangent to the tyre, removes the rest of the ellipse bottom (§7.1). So the wheels touch for |θ| < 25°, and at ±25° the robot rests on flat and tyre together. h(θ) is the support function of the remaining outline. Gravity therefore pulls through the CoM height change as well as the small CoM offset ε. Past the flat the ring centre rises 1.7 mm (peak at 40.2°) before falling to lying on the front or back (70.2 mm). The robot therefore settles either on flat and tyre at ±25° or lying on its front or back. Standing on the ring ends (inverted included) is an unstable balance point, and holding a pose in between needs a steady torque of up to about m·g·12.9 mm.
- **Self-righting** means rolling on the rings from a pose such as 90° (lying on its front or back) up onto the wheels. That's ring mode plus the hand-over to wheel mode (Stage 9).

The firmware must balance upright on the wheels, hold poses on the rings (upside down included), and eventually move between the two (§7).

### 1.2 Test tools the user has

- **CAN Bench** ([clawntl/can-bench](https://github.com/clawntl/can-bench)), on a CANable 2.5. CAN terminal and device dashboard driven by TOML profiles; periodic transmit; Rhai test sequences with PASS/FAIL (`--sequence "<name>" --exit` runs one from the command line). `profiles/bldc-driver.toml` already decodes the MiniFOC protocol in both directions. Silent (listen-only) mode for sniffing. Bus load, error counters, frame-rate and gap monitors.
- **IMU-Visualiser** ([clawntl/IMU-Visualiser](https://github.com/clawntl/IMU-Visualiser)). Reads serial lines `w;x;y;z` (quaternion mode) or `roll;pitch;yaw` in degrees (Euler mode); separators `;`, `,` or whitespace. Lines that don't parse are shown in its console and otherwise ignored, so log lines can share the port. Has axis remap, tare, CSV record and playback.

### 1.3 Decided

| Topic | Decision |
|---|---|
| Framework | Arduino-ESP32 4.0 on PlatformIO (pioarduino platform, ESP-IDF 6.1 underneath); IDF APIs where timing matters |
| Loop rate | **960 Hz**: one control cycle per IMU sample (the IMU's ODR steps are 480/960/1920 Hz; a 1000 Hz loop would beat against the IMU) |
| Controller hardware | One protoboard near the top of the body: Zero, IMU, CAN transceiver, 5 V buck |
| CAN library | [ACAN-ESP32FD](https://github.com/clawntl/ACAN-ESP32FD), commit `b955866f07ebe36f57f9880af0c3bbf7963197ae` |
| CAN bus | Classic CAN 2.0, 11-bit IDs, 1 Mbit/s, 87.5 % sample point |
| Module bus | The S31's second CAN controller, GPIO47 (TX) and GPIO49 (RX), for add-on modules only; the motors keep a bus of their own (user, 2026-12-23). Not built yet |
| IMU interrupt | INT1 only: FIFO watermark into GPIO46. INT2 not used |
| Attitude estimation | **Our own filter** on raw gyro and accel (§6). The on-chip SFLP is only a cross-check, using its gravity-vector output, never its quaternion |
| Controller | Wheel mode: one LQR on 6 states (wheel position, tilt, heading and their rates) with 2 inputs (common and differential current). Ring mode: its own small controller using the wheels as reaction wheels. Driving is by set points, never by injecting currents (§7) |
| Cores | Control on core 1. Everything else, including a future web page, on core 0 (§8) |

---

## 2. Pin map

Header pins on the Zero: left edge (top to bottom) 5V, GND, 3V3, GPIO0, 1, 2, 3, 4, 5. Right edge (top to bottom) GPIO58 (U0TXD), 59 (U0RXD), 51, 50, 49, 48, 47, 46, 6. Strapping pins (36, 37, 60, 61) are not on the header.

```cpp
// include/PinConfig.h
#pragma once
#include <driver/gpio.h>

// IMU, LSM6DSV16X on SPI (through the GPIO matrix; <= 10 MHz)
constexpr gpio_num_t PIN_IMU_CS   = GPIO_NUM_0;
constexpr gpio_num_t PIN_IMU_SCK  = GPIO_NUM_1;
constexpr gpio_num_t PIN_IMU_MOSI = GPIO_NUM_2;   // IMU SDI
constexpr gpio_num_t PIN_IMU_MISO = GPIO_NUM_3;   // IMU SDO
constexpr gpio_num_t PIN_IMU_INT1 = GPIO_NUM_46;  // FIFO watermark, rising edge

// CAN0 to the transceiver
constexpr gpio_num_t PIN_CAN_TX   = GPIO_NUM_4;
constexpr gpio_num_t PIN_CAN_RX   = GPIO_NUM_5;

// On the Zero itself
constexpr gpio_num_t PIN_RGB_LED  = GPIO_NUM_60;  // WS2812B-1010 (strapping pin: output only after boot)
constexpr gpio_num_t PIN_BOOT_BTN = GPIO_NUM_61;  // active low (strapping pin: don't hold at reset)

// Spare / optional (unused until the user decides; see §12)
// GPIO48: spare.
// GPIO50 / GPIO51: I2C SDA / SCL, reserved for a future INA226 battery monitor.
// GPIO47 / GPIO49: CAN1 TX / RX, the bus for add-on modules (decided 2026-12-23, not used yet).
// GPIO6: spare, slow signals only (next to the antenna). GPIO58/59: UART0, leave free.
```

Electrical notes:

- **GPIO0/1** are the 32 kHz crystal pins, but no crystal is fitted.
- **GPIO58/59** are restricted in the GPIO matrix, and the ROM log comes out on 58.
- **5V pin:** VBUS reaches it through a Schottky, so a battery buck can feed it with USB connected.
- **IMU wiring:** the IMU is on the same protoboard as the Zero. Run SPI at the IMU's maximum, 10 MHz (check the datasheet's figure); the GPIO matrix handles that easily.

---

## 3. Toolchain and project layout

- **Framework (decided):** PlatformIO with a pioarduino platform release that ships Arduino-ESP32 4.0.x on ESP-IDF 6.1. Arduino 4.0.0 (2026-11-19) includes an `esp32s31` board. Pin the platform to a release URL, never to `stable`. ESP32-S31 is a **preview target** in IDF 6.1.
- **Board:** if PlatformIO has no Waveshare S31 Zero board, add `boards/waveshare_esp32s31_zero.json` based on the `esp32s31` dev module: flash size per variant, PSRAM enabled, USB CDC on boot.
- **Build flags:** `-DARDUINO_USB_CDC_ON_BOOT=1`, `-DCORE_DEBUG_LEVEL=2`.
- **Environments:** `s31zero` (firmware) and `native` (host unit tests, Unity).
- **Use IDF APIs directly where timing matters:** `spi_master`, GPIO ISR service, FreeRTOS tasks and notifications, `esp_timer`. Use Arduino only for convenience (Serial, NVS `Preferences` if wanted).
- **Dependencies (nothing else without asking):**
  - ACAN-ESP32FD at the commit in §1.3.
  - ST [lsm6dsv16x-pid](https://github.com/STMicroelectronics/lsm6dsv16x-pid), vendored into `lib/lsm6dsv16x/` at commit `5e4b2f214590c4d108554517f895b30eb0ca93bb`, with its BSD-3 `LICENSE`.
  - Web page build (user, 2026-12-17; build time only, nothing runs on the robot but the built page): Node.js 26.15.0 LTS (`web/.node-version`), Svelte 5.61.1, Vite 8.4.4, @sveltejs/vite-plugin-svelte 7.3.3, vite-plugin-singlefile 2.3.4; for checks svelte-check 4.8.1 and TypeScript 6.0.3 (svelte-check doesn't accept TypeScript 7.0). Exact versions in `web/package.json`, everything else locked by `web/package-lock.json`. The latest stable releases on 2026-12-17.
  - Backups (user, 2026-12-17): `tools/deps.py` saves everything above, plus the PlatformIO platform, framework, compiler and tools the build uses, PlatformIO's own Python packages, Node.js, every npm package in the lockfile and full git copies of ACAN-ESP32FD, the ST driver and clawntl/BLDC-Driver, to `Robot SBR Mk2/Backups/dependencies` on the NAS (outside both git projects; `tools/deps.json` says what and where). `backup` after changing a pin, `check` to verify it, `outdated` to see newer versions (and BLDC-Driver changes to the copied code) without changing anything, `test --firmware` to build the page and firmware offline from the backup alone.

```
firmware/
  platformio.ini
  boards/                 board JSON if needed
  include/PinConfig.h  include/Config.h (compile-time constants, versions)
  lib/lsm6dsv16x/         vendored ST driver + LICENSE
  src/
    main.cpp              task creation only; loop() empty
    imu/      Lsm6dsv16x.{h,cpp}   SPI glue, config, FIFO drain, tag decode, half-float
    est/      GravityFilter.{h,cpp} (§6), Odometry.{h,cpp}
    can/      CanBus.{h,cpp} (ACAN wrapper), MiniFoc.{h,cpp} (protocol, link state)
    control/  Controller.{h,cpp} (§7), GainTable.{h,cpp}, SafetyGate.{h,cpp}, BalanceState.{h,cpp}
    app/      Console.{h,cpp}, Settings.{h,cpp} (NVS), Telemetry.{h,cpp}, StatusLed.{h,cpp}
    util/     RingBuffer.h (SPSC), Snapshot.h (seqlock), Wrap.h, Half.h
  test/                   native unit tests
tools/
  telemetry.py            USB binary stream -> CSV
  stage3_test.py          guided Stage 3 hardware tests -> test-results/stage3/
  model/                  robot model, LQR gain-table design, margin checks -> include/GainTable.inc
  can-bench/              robot.toml profile + sequences (fake drivers etc.)
web/                      the web page (Svelte, TypeScript); build.py builds it into one HTML file,
                          run by firmware/scripts/embed_web.py on every firmware build
  src/                    App.svelte, lib/ (connection, components)
  tools/screens.mjs       screenshots as the Pixel 6 and Retroid show the page
docs/implementation-plan.md   this file
```

---

## 4. CAN and the MiniFOC protocol

### 4.1 Bus setup (ACAN-ESP32FD)

```cpp
ACAN_ESP32FD_Settings s(1000UL * 1000UL, 875);   // 1 Mbit/s, 87.5 %
s.mTxPin = PIN_CAN_TX;  s.mRxPin = PIN_CAN_RX;
s.mFilters.addMaskFilter(0x100, 0x7F0, false);   // driver telemetry 0x100-0x10F (check the return value)
const uint32_t err = can0.begin(s);              // call from a task pinned to core 1 (ISR lands there)
```

- Log `err`, the actual bit rate and the sample point at boot. Treat a non-zero `err` as fatal for motor use.
- For self-tests use `s.mModuleMode = ACAN_ESP32FD_Settings::LOOP_BACK_NO_ACK`.
- Receive with non-blocking `receive()`: frames are copied out of the ISR into a software FIFO (default 32 deep; raise it if `driverReceiveFIFODidOverflow()` is ever true). Send with `tryToSend()`.
- Monitor `busErrorCount()`, `isBusOff()`, `txErrorCounter()` and `rxErrorCounter()`. On bus-off: log it, mark both drivers Offline (forces 0 A in the gate), and call `recoverFromBusOff()` from the supervisor, not the control task.
- The S31 has 3 mask filters and 1 range filter. Only one mask filter is used now.

### 4.2 Frames (BLDC-Driver protocol 11, firmware ≥ 1.12)

Always target the latest BLDC-Driver; checked against firmware 1.12.1 (2026-12-12) and the unmerged `feature/sound` branch (1.13.0, protocol 12, which the robot's drivers run; it only adds `CMD_SOUND`, which this firmware never sends).

Changes since protocol 7 that matter here: battery flags in the status frame (8), CAN FD (9: the driver answers in the host's format, so this classic CAN host is unaffected), motor settings and a configurable current limit (10), firmware update over CAN (11: driver state 4 = bootloader, treated as Offline). The FOC loop runs at about 15 kHz; the current loop is tuned to about 80 Hz (use it in the Stage 6 model).

Floats are IEEE-754 **big-endian**. Node *n* ∈ 1..15; left = 1, right = 2 by default, configurable.

| ID | Dir | Layout |
|---|---|---|
| `0x010 + (n−1)/2` | ctrl → drv | 8 bytes: odd node's current f32 in bytes 0–3, even node's in bytes 4–7. **NaN = no command** for that node. Clamped by the driver to its current limit (`PARAM_CURRENT_LIMIT`, default ±2 A). **Send at least every 100 ms** or the driver applies 0 A |
| `0x020 + n` | ctrl → drv | `[cmd][payload…]` |
| `0x100 + n` | drv → ctrl | `[cmd][payload…]` |

Driver → controller, on `0x100 + n` (check the length; ignore extra bytes):

| cmd | Payload |
|---|---|
| `0x02` velocity | f32 shaft rad/s; then (protocol 6, 8 bytes) i16 measured q current in mA, and i8 measured d current in 16 mA steps. Only while FOC runs. Interval set by `PARAM_VELOCITY_INTERVAL_MS` (default 10 ms) |
| `0x03` status (every 100 ms) | u8 state (1 IDLE, 2 RUNNING, 3 FAULT, 4 BOOTLOADER); u8 flags (bit 0 COMMAND_TIMEOUT, 1 CALIBRATION_USED, 2 INVERTED, 3 DRIVER_FAULT, 4 BATTERY_LOW, 5 BATTERY_CRITICAL, 6 BATTERY_MISMATCH; the battery bits only with a battery type set, and report only); u16 supply mV (0 = none); i16 input mA (`0x8000` = none, MiniFOC only, 7-byte frame) |
| `0x10` start reply | f32 1.0 ok / 0.0 failed |
| `0x20` info reply | protocol, fw major, minor, patch, image KB |
| `0x22` set-param reply | param, status (0 OK), f32 value now |
| `0x27` board info reply | page 0: u32 capabilities, hw rev; pages 1–5: model name chars |
| `0xFE` NACK | command, reason |
| `0xFF` error | f32 code (1 motor init, 2 current sense, 3 FOC init, 4 driver fault, 5 start refused: battery low) |

Controller → driver commands used, on `0x020 + n`:

- `[0x10]` Start FOC. Blocks the driver (no status frames) about 3 s on a MiniFOC Mk2 with a stored alignment, up to about 7 s without (sensor alignment), then it replies. The start timeout is 10 s (§4.3).
- `[0x20]` GET_INFO.
- `[0x21][1]` GET_CONFIG, `[0x28][param]` GET_PARAM: read once when a driver comes online (loop rate and config flags every 2 s unless `Active`), for the page's Drivers tab and the battery display (`can/DriverConfig.h`). The battery type and cell count (`0x25`, `0x24`) decide how the voltage is shown.
- From the page's Drivers tab, only with the motors off: everything CAN Bench's Settings and Firmware windows do (user, 2026-12-12). SET_PARAM (all but the velocity interval, which balancing needs at 1 ms), CALIBRATION `0x23`, SAVE, REVERT, REBOOT, COGGING `0x29`, MOTOR_ID `0x2A`, node IDs, and the firmware update over CAN (`lib/BldcCanUpdater`, vendored from BLDC-Driver; image uploaded from the page).
- `[0x27][page]` GET_BOARD_INFO.
- `[0x22][0x10][f32 ms]` SET_PARAM velocity interval. Runtime only: re-send after every driver reset.

**Never send** SAVE (`0x24`), REBOOT (`0x26`) or node/invert changes while balancing; both stop the motor.

**Measurements a driver runs by itself** (anti-cogging, motor identification) turn the motor outside the safety gate, with the driver's own limits. While one runs (`DriverConfig::measuring()`), the gate stays closed (0 A), and `balance`, `cur` and test currents are refused; a current above 50 mA would abort an anti-cogging calibration. `stop`, Pause and the BOOT button abort it.

Full reference: [can-protocol.md](https://github.com/clawntl/BLDC-Driver/blob/main/docs/can-protocol.md).

### 4.3 Driver link (per node)

States: `Offline → Idle → Starting → Running`, plus `Fault`.

| From | To | When |
|---|---|---|
| any but Starting | Offline | No status frame for 300 ms, or the driver is in its bootloader |
| Offline | Idle / Running / Fault | Status frame with that state |
| Idle, Fault | Starting | Start requested: by itself after power-up (below), **Start motors** on the page, or `start` on the console |
| Starting | Running | Start reply 1.0, or a status frame with RUNNING |
| Starting | Idle | Status still says IDLE 1 s after the command: it was lost |
| Starting | Fault | Start reply 0.0, or no reply in 10 s |
| Running | Idle | Status says IDLE (driver reset), then re-send the velocity interval |

**Automatic start** (user, 2026-12-23; `can/MotorStart.h`, run by the supervisor). Each driver gets `START_FOC` once it has been Idle or Fault for 2.5 s without a break, up to three times; after that, or once it has run, only **Start motors** starts it. The 2.5 s count only while the robot is paused (`Disabled`), the bus is up, no driver is updating or measuring its motor, and that driver reports no battery flag (low, critical, mismatch). A MiniFOC Mk2 with a stored alignment takes about 3 s to start, so the motors run about 6 s after power-up; without one its wheel turns a little first. Starting sends no current: the gate stays shut until **Resume**, and balancing starts only upright and still (§7.6). A driver that restarts later (settings saved, an update, a reset) isn't started by this.

The control task reads link states from a snapshot. Only `Running` on **both** nodes lets current through the gate.

### 4.4 Signs

Set each driver's `invert` (with CAN Bench) so that, for **both** wheels:

- positive current gives positive shaft velocity;
- positive shaft velocity is the wheel turning about body +y relative to the body.

Body +y points to the robot's **left** (§5.3), so positive velocity rolls the robot forward when it is upright. Firmware then uses one sign convention for both wheels.

### 4.5 Bus load

At 960 Hz control (one `0x010` frame per cycle) with 1 ms velocity telemetry from both drivers, the bus carries about 3 k frames/s. **Measured 2026-12-22** (CAN Bench, `tools/can-bench/bus-load.toml`, balancing on battery, 10 s): 962 current frames, 964 + 965 velocity frames and 2 × 10 status frames a second, 2911 in all, no bus errors. At 111 bits per 8-byte frame (47 + 8 × 8, with the interframe space) plus up to 24 stuff bits, that's **32 % of the bus, 39 % at worst** (the first estimate was 40–50 %). Acceptable, and the current frame has the lowest ID, so it always wins arbitration. If accessories are added later, put them on CAN1 rather than this bus.

---

## 5. IMU (LSM6DSV16X)

### 5.1 SPI and configuration

- **SPI:** 4-wire, mode 3 (ST parts accept modes 0 and 3; confirm in the datasheet), at the IMU's maximum clock (10 MHz; confirm in the datasheet). Read = address | 0x80. Drive CS high before any other SPI traffic. WHO_AM_I (`0x0F`) must read `0x70`.
- **Use the vendored ST driver** through its `stmdev_ctx_t` read/write callbacks.

Configuration order:

1. Software reset, then wait for it to complete.
2. BDU on, auto-increment on.
3. Accel ±8 g. The IMU is high on the body and sees large accelerations; revisit after Stage 3 logs.
4. Gyro ±2000 dps.
5. Accel and gyro ODR 960 Hz, high-performance mode.
6. SFLP on at 480 Hz, with its **gravity vector** (tag `0x17`) batched to the FIFO only while Stage 3's diagnostics run (`diag on`, `peak start`; since 0.12.0, to keep the control cycle short). Never the game rotation vector (half-float precision fails near inverted; the IMU-Visualiser quaternion stream that used it was removed in 0.12.0). Not the gyro bias.
7. FIFO in continuous mode, batching accel (tag `0x02`) and gyro (tag `0x01`) at 960 Hz, plus timestamps.
8. FIFO watermark = 2 words (1 gyro + 1 accel = one 960 Hz cycle). INT1 = FIFO threshold, push-pull, active high. INT2 unused.

### 5.2 Read path

1. GPIO46 rising-edge ISR (IRAM) calls `vTaskNotifyGiveFromISR` for the control task.
2. The control task reads FIFO_STATUS for the word count.
3. It burst-reads all words: 7 bytes each, tag + 6 data. Then, if INT1 is still high (the FIFO still at the watermark), it reads FIFO_STATUS again; if it's low, the cycle's IMU read is done (0.12.1: the pin answers what a second FIFO_STATUS read did, one SPI transfer fewer). Without INT1 it reads FIFO_STATUS until the FIFO is empty.
4. It dispatches by tag. Each accel/gyro pair is one estimator update with dt from the timestamps: normally exactly one pair per cycle.
5. The newest SFLP gravity sample is kept for the cross-check (only with `diag on`).
6. An overrun or more than 2 cycles of data at once is counted and logged (from core 0).

Half-floats are only needed if the game vector is ever enabled again. Keep a tested `half_to_float` in `util/Half.h` anyway.

### 5.3 Frames and conventions

- **Body frame:** x forward, y along the axle to the **left**, z up (right-handed). A config matrix `R_sb` maps sensor axes to body axes; it's found in Stage 2 with IMU-Visualiser.
- **Tilt θ:** rotation about +y. θ > 0 means the top of the body is forward of the axle. Upright θ = 0, inverted θ = ±180°.
- **Up vector:** **u** is the unit vector "world up" expressed in body axes. At rest the accelerometer reads +1 g along **u**.
  - θ = atan2(−u_x, u_z)
  - side lean λ = asin(u_y)
- **Lever arms:** `r_imu` is the IMU position relative to the axle centre, in body axes, in metres. The ring centre is at `(0, 0, d_c)` from the axle, so the IMU relative to the ring centre is `r_imu − (0, 0, d_c)`. Both come from CAD (config) and are checked in Stage 3.
- **Each accelerometer sample**, sensor axes to the filter: raw counts × 0.000244 g (±8 g range) → calibration (§5.4) → `R_sb` → the mounting offset, a rotation about y by the angle `zero` stored → × 9.80665 m/s² → the filter (§6). The gyro takes the same path without the calibration: its offset is the filter's bias **b**.

### 5.4 Accelerometer calibration

Added 0.13.0 (user, 2026-12-22, roadmap W-29), for the Stage 3 jig error (C-6): on 2026-12-12 θ read 1.40° short at −90° and 1.28° short at +90°. **Measured 2026-12-22:** b = +2.3 mg (sensor x) and +6.5 mg (z), s = 0.9983 and 1.0008, RMS 0.85 mg over 8 poses; every jig face then reads within 0.26°. A 6.5 mg offset tilts θ by only 0.37° at ±90°, so the sensor explains part of the old error; the cause of the rest isn't known.

- **Model**, per sensor axis i: a_cal,i = (a_raw,i − b_i)·s_i. Six numbers: offset **b** (g) and scale **s**. No cross-axis terms: the jig can't measure them.
- **Poses:** `accelcal add` averages one still pose for 3 s with the gyro zeroing's checks (`GyroZero`, §8.3 `gyrozero`): refused if the gyro mean moves 0.3 °/s between 0.25 s blocks, the up direction turns 0.6°, the gyro noise is over 0.5 °/s RMS, or the gyro reads over 4 °/s. A pose must read 0.8–1.2 g; up to 16 poses.
- **Faces:** a pose with axis i above +0.5 g is face +i, below −0.5 g face −i, so a 45° pose counts for two and the 0° face isn't needed. An axis is fitted only if both of its faces are in; any other axis keeps b = 0, s = 1. The jig (faces every 45° about y) gives the two axes in the pitch plane, 4 unknowns from 8 poses. The robot on each ring's side, axle upright, gives the third.
- **Fit:** Gauss-Newton on the residuals r_k = ‖D(**a**_k − **b**)‖ − 1, D = diag(**s**), from **b** = 0, **s** = 1. With **v** = D(**a** − **b**): ∂r/∂b_i = −s_i·v_i/‖**v**‖ and ∂r/∂s_i = (a_i − b_i)·v_i/‖**v**‖. Each step solves the normal equations (JᵀJ) Δ = −Jᵀr (Gaussian elimination, at most 6 × 6, in double precision), up to 20 steps, until no step is over 1e-9. It needs at least 2 poses per fitted axis.
- **Refused** (nothing saved) if any |b_i| > 0.1 g, any |s_i − 1| > 0.05, or the RMS of r after the fit is over 10 mg (a pose that moved, or a bent jig). The limits are wide on purpose: a working sensor is far inside them, so only a bad pose or a broken part trips them.
- **Stored** in NVS as `accelCal`, six 32-bit floats (b_x, b_y, b_z, s_x, s_y, s_z), loaded at start; `accelcal fit` saves and applies it, `accelcal clear` removes it. Only while `Disabled`. It changes θ at rest, so `zero` again after it.
- **Cost:** one subtraction and one multiplication per axis per sample on the control task; the fit runs on the console task.
- Code: `firmware/src/est/AccelCal.h`; unit tests `test/test_accel_cal` (six faces, the jig alone, the ±90° error going away, noise, a bent pose, refusals). Guided: `tools/stage3_test.py --tests accelcal,angle`.

### 5.5 Setting a silent IMU up again

Added 0.15.0 (user, 2026-12-23, roadmap W-32). After a knock, or a touch on the ESP32-S31, the IMU could stay silent until a restart; the ESP32's RESET button alone, with the IMU still powered, brought it back. So it had lost its set-up, which until then was only written at start-up.

- **When:** no accel + gyro pair for 250 ms (`ImuRecovery::kSilentMs`; the dropouts that end by themselves last about 0.1 s) and the state isn't `Active`. The gate has cut the motors after 3 cycles without data (§7.7), so a balancing robot is `Tripped` long before.
- **What happened to it:** WHO_AM_I, then registers 0x01–0x19 in one read, compared with two copies kept from start-up: just after the software reset, and set up.

| Found | Means | Points to |
|---|---|---|
| WHO_AM_I wrong | "it wasn't answering" | Connection or power still broken. Tries again every 250 ms |
| Same as after a reset, IF_CFG (0x03) 0 | "it had lost power" | Its power dipped (loose contact), or a static discharge |
| Same as after a reset, IF_CFG as set up | "it had reset itself" | A stray write to its reset bit: noise. A software reset leaves IF_CFG as it was, only losing power clears it (measured 2026-12-23) |
| Neither copy | "its settings were corrupted" | A write it was never sent: noise or a loose contact on the SPI lines |
| Same as set up | "its settings were intact" | FIFO or INT1 stuck |

- **Set-up:** the steps of §5.1, the same table start-up uses (`Lsm6dsv16x::configStep`), one per control cycle (3 ms each without INT1, 24 steps), so the 0 A frames to the drivers never stop (they time out after 100 ms). Then the registers are read back and must match the copy from start-up. A failed step starts again after 250 ms.
- **Back:** after 48 samples (50 ms), until which the gate still counts it as silent; the same at start-up, where the first samples put θ up to 11° off for about 3 s (measured 2026-12-23). The tilt then starts again from gravity, as the robot can have been moved; the gyro bias, calibration and mounting offset stay; heading starts from 0. About 0.4 s in all from the last sample.
- **Never resumes by itself** from `Tripped`: someone has to press Resume. If Resume was pressed while it was silent, the state is `Waiting` and it starts once held upright, as always.
- **Told:** a notice on every page and its log ("IMU back after 0.4 s: it had lost power"); on the console also the registers as found.
- **Test** (0.15.1): `imulose` takes the set-up away as losing power would (`SW_POR`), `imulose corrupt` as a stray write (the accelerometer off); only while `Disabled`. `tools/imu_recovery_test.py` does each five times over USB (batteries out, resting still) and checks that it is back within 1 s, gives the right reason, reads the same tilt within 0.5°, and samples at the full rate afterwards.
- Code: `firmware/src/imu/ImuRecovery.h` (when and what), `Lsm6dsv16x.cpp`, `ControlTask.cpp` (`recoverImu`); unit tests `test/test_imu_recovery`.

---

## 6. Estimator

Explainer with diagrams: [gravity-filter.md](gravity-filter.md).

### 6.1 Gravity filter

A Mahony-style filter on the unit up-vector, at the 960 Hz IMU rate. No quaternion and no Euler angles, so there is no singularity anywhere. The state is **u** (unit 3-vector) and gyro bias **b** (3-vector).

Per IMU sample (ω_m rad/s, f_m m/s², dt s):

1. ω = ω_m − b
2. **Predicted non-gravity specific force at the IMU**:
   - f_pred = a_axle + α × r_imu + ω × (ω × r_imu)
   - α = angular acceleration, from successive gyro samples through a first-order low-pass (cut-off a config value, start at 40 Hz).
   - The reference point depends on the contact mode (§7.1):
     - **Wheel mode:** reference point = axle; r = r_imu. a_ref = v̇·h + v·ψ̇·(u × h): axle acceleration along h plus turning centripetal. v = r_w·(φ̇_rel,mean + θ̇) is the ground speed from the wheels; v̇ is v differentiated and low-passed.
     - **Ring mode:** reference point = ring centre; r = r_imu − (0, 0, d_c). The elliptical rings roll without slipping, so the centre moves h(θ)·θ̇ along h and h′(θ)·θ̇ along u: a_ref = (h·θ̈ + h′·θ̇²)·h + (h′·θ̈ + h″·θ̇²)·u, with θ̇ = ω_y and θ̈ = α_y (h(θ) as in §1.1; a circle of radius R gives a_ref = R·θ̈·h).
     - Near the mode boundary use the mode the controller is in.
   - f_pred above uses that a_ref in place of a_axle, and that r in place of r_imu.
   - h = normalize(ŷ × u) is the horizontal direction perpendicular to the axle. It's undefined when the axle is vertical: skip the correction there.
3. **Measured up direction:** û = normalize(f_m − f_pred).
4. **Accel trust:** w = clamp(1 − | ‖f_m − f_pred‖ − g | / (0.2 g), 0, 1).
5. **Error and bias:**
   - e = û × u
   - ω_c = ω + k_p·w·e
   - b ← b − k_i·w·e·dt (clamp |b| ≤ 0.1 rad/s per axis)
6. **Propagate:** u ← normalize(u − dt·(ω_c × u))

Gains: k_p = 1.0 rad/s, k_i = 0.1 rad/s² (Stage 3: the starting 0.01 learns a bias with τ ≈ 100 s and fails the §6.3 bias test; 0.1 gives τ ≈ 9 s). Bias along **u** (yaw) is unobservable from gravity.

**Where the bias may be learned** (0.18.0, `BiasLearn` in `GravityFilter.h`). Being handled, the push of a hand or a fall looks like a tilt error, and step 5 turns it into a bias. The axis that is vertical once the robot stands (body z) can't be corrected any more, so the heading then drifts for as long as it balances. Recorded 2026-12-23: lying still just after being handled, the bias in use was −1.36 °/s about y (true +0.12), about 0.5 about x (0.19) and 0.43 about z (0.25); the heading drifted 0.20 °/s in four recordings in a row. So:

| State | Learned |
|---|---|
| Motors off, lying still for 3 s | All three axes, measured: the mean gyro, with `GyroZero`'s checks (§8.3 `gyrozero`); repeated every 3 s |
| Motors off, moving | None: the last measured bias stays |
| Balancing | Only y, the axle, from gravity (step 5): it stays level, so gravity always shows it |
| No bias stored and none measured yet | All, from gravity (step 5) |

### 6.2 Outputs (published every control cycle)

| Output | Definition |
|---|---|
| tilt θ | atan2(−u_x, u_z), range (−π, π] |
| tilt rate θ̇ | ω_y (bias-corrected gyro, no filter correction term) |
| side lean λ | asin(clamp(u_y, −1, 1)) |
| turn rate ψ̇ | ω · u (about world vertical; right when tilted or inverted) |
| heading ψ | ∫ψ̇ dt, continuous float, reset to 0 on engage |
| wheel angle φ | ∫(φ̇ − θ̇) dt + θ: wheel rotation relative to the world |
| wheel speed φ̇ | mean shaft velocity + θ̇; while Active the speed over the floor / r_w (below) |
| pose valid | false when |u_y| > sin(60°): axle too close to vertical, θ meaningless |
| SFLP cross-check | θ_sflp from the SFLP gravity vector; difference logged, never used for control. Only with `diag on` (0.12.0), like θ without lever-arm compensation (a second filter) |

**Speed over the floor** (0.17.0, `est/GroundSpeed.h`, roadmap W-15 and W-13; user 2026-12-23: the controller must cope with bumps and rugs). The wheels only say how fast the robot moves while they grip, and the balance drives harder when φ̇ is above its reference. On a bump the unloaded wheel raced to 99 rad/s. On a shaggy rug the wheels creep before they push (5–7 N per m/s for both, fitted to the recorded response of body and wheels to the current at 16 Hz), and the loop shook at 16–18 Hz, up to the current limit. So while Active the wheels give the slow part of the speed and the accelerometer the fast part. Followed is the IMU's forward speed v_i = v + s, with s = h·θ̇·cos θ and h = 56.5 mm (IMU above the axle), so no angular acceleration is needed:

1. v_i ← v_i + (a − β)·dt, with a the accelerometer's part along the horizontal forward direction (no gravity in it) and β its learnt offset (±1 m/s² at most; 1° of tilt error reads as 0.17 m/s²).
2. Each wheel's estimate of the robot's speed, from the gyro's turn rate: φ̇_L = ω_L + (b/2r_w)·ψ̇, φ̇_R = ω_R − (b/2r_w)·ψ̇, with ω the shaft velocity + θ̇, b = 90 mm, r_w = 29 mm (b/2r_w = 1.55). Up to 6 rad/s apart (`kSlipRadS`; with grip under 4, 7 in the fastest turns, recorded) their mean counts; beyond it the one nearer v so far, in full from 12 rad/s.
3. e = that speed·r_w + s − v_i, limited to ±0.3 m/s (`kWheelPull`): slipping wheels pull the speed along by 3.8 m/s² at most.
4. v_i ← v_i + k₁·e·dt, β ← β − k₂·e·dt, k₁ = 2π·2 Hz (`kSpeedCrossoverHz`), k₂ = k₁²/4. φ̇ = (v_i − s)/r_w.

Otherwise (paused, waiting, test currents) φ̇ is the plain mean. The runaway check (§7.7) always reads the plain mean, so a robot picked up still trips, in 0.35 s. Unit tests (`test_ground_speed`): a simulated robot with wheels that can slip and its own tilt filter on a simulated IMU. At 0.9 m/s with bumps at 22 moments, the inner wheel without grip for 50, 80 and 150 ms: 8, 12 and 19 of 22 fall on the wheels' speed, none now; both wheels for 50 and 80 ms: 8 and 20, none now. On the fitted rug at 0.5 m/s the tilt rate shakes 75–77 °/s RMS on the wheels' speed (recorded: about 60), 7–10 now. 150 random rugs at 0.2–0.9 m/s: no falls. With grip, pushes and driving go within 1.5° of before. Known limit: at edges harder than that rug (3–6 N of push back) it fell in 25 % of simulated runs met head-on, against 18 % with 0.16.0; at an angle 9 % against 10 %. **On the robot** (2026-12-23, `test-results/driving/report-20261223-0.17.0.txt`): the same rug at 0.5 m/s, straight and at 45°, without a fall; the tilt rate shakes 5 °/s RMS, 23 before. At 0.3 m/s it doesn't get onto it: leaning in it can only push as hard as its weight does (about 3.0 A per wheel per rad of lean, measured standing on the rug), and the ring rests on the edge at about 11°.

0.16.0 left a slipping wheel out in the same way but had no accelerometer: over the rug's edge at an angle it followed the wrong wheel up to 120 rad/s and fell (recorded).

### 6.3 Unit tests (`native`)

- Static poses at θ = 0, ±10, ±90, ±179, 180°, with side lean 0 and 20°: θ error < 0.05° after settling.
- Constant rotation about y: tracking error < 0.1°.
- Gyro bias of 0.02 rad/s on y: converges and θ error < 0.2° after 30 s. Learning about the axle only: the other axes don't move.
- Stood up from lying at 97° while pulled sideways: the bias stays as measured (learning everywhere spoils it by over 0.05 °/s).
- **Lever-arm tests:** (a) wheel mode, body swinging about the axle (θ = 10°·sin(2π·1.5 t)); (b) ring mode, rolling on the rings (θ = 40°·sin(2π·0.8 t)). Use the robot's geometry (§7.1); test the ellipse terms against independently computed rolling kinematics. With compensation, peak θ error < 0.5°. Report the same figure with compensation off.
- Wrap: θ crossing ±180° produces no jump in wrap(θ − θ_ref).
- `half_to_float`: normals, subnormals, ±0, ±inf, NaN.

---

## 7. Controller

### 7.1 Geometry and contact modes

Config values from CAD (the user will supply them, §12):

| Value | Meaning |
|---|---|
| a, b | Ring ellipse semi-axes along body x and z: 70.2 mm and 78 mm |
| Ring cut and flats | Circle cut about the axle; a flat each side at the floor line for tilt ±θ_F, its distance from the axle, inner fillet into the cut, outer blend into the ellipse |
| r_w | Wheel radius |
| d_c | Axle to ring centre along body +z (positive: ring centre above the axle) |
| b | Track width |

The CoM is at the ring centre plus a small unknown offset ε.

The wheels touch the ground when their lowest point is at or below the ring's: d_c·cos θ + r_w ≥ h(θ). That holds for |θ| ≤ θ_c (solved numerically at start-up), on the upright side only. If the wheels don't reach below the lowest point of the (cut, flattened) ring when upright, they never touch: stop and ask.

The robot (CAD; ring from `cad/STEP Files/Roll Ring.step`, 2026-12-10): r_imu = (0, 0, 56.5 mm), d_c = 48 mm, r_w = 29 mm (58 mm tyres, measured unloaded 2026-12-23), a = 70.2 mm, b = 78 mm. Ring cut: 66 mm diameter about the axle. Flats: θ_F = 25°, 29 mm from the axle (tangent to the tyre), R3 fillet into the cut, R25 blend into the ellipse. Each flat is 8.3 mm long; the ellipse takes over beyond 49.3°. The plain ellipse's bottom would be 30 mm below the axle, 1 mm lower than the wheels; the cut and flats remove it (the inner fillets are 16.0 mm below the axle), so the wheels touch for **|θ| < θ_c = 25°**, and at ±25° the robot rests on flat and tyre together. θ_c is sensitive to the real tyre radius: about 2.2° less per mm under 29 mm (28.5 mm: 23.9°), because the inner fillets then touch first. Track width b_track: not given yet (needed in Stage 6).

| Mode | Pose | Plant | Controller |
|---|---|---|---|
| **W** (wheels) | \|θ\| < θ_c − hyst | Two-wheeled inverted pendulum, CoM l = d_c + ε above the axle | 6-state LQR, §7.2 |
| **R** (rings) | \|θ\| > θ_c + hyst (upside down included) | Body rolls on the elliptical rings; wheels in the air act as reaction wheels; not neutral (§1.1) | 3-state controller, §7.3 |

- Between the two thresholds the mode doesn't change (hysteresis, config, start at 2°).
- Also cross-check contact from behaviour. In mode W, wheel speed and body motion agree with rolling on the wheels; with the wheels in the air they don't. Log disagreements; don't act on them until reviewed.
- **Until Stage 9 implements mode R, entering mode R trips the gate (0 A).**

### 7.2 Wheel mode: model and LQR (tools/model, Python)

**Planar model:**
- Body mass m_b, CoM at l above the axle, inertia I_b about its CoM around the axle direction.
- Two wheels: m_w and I_w each (rotor included), radius r_w.
- Torque per wheel τ = K_t·i, reacting on the body. Viscous plus Coulomb friction from the spin test.

**Yaw model:** track b; yaw inertia about world vertical (depends on θ; small range here); differential wheel force gives the yaw torque.

**States:** x = [φ, θ, ψ, φ̇, θ̇, ψ̇]. φ is the mean wheel angle relative to the world. The controller acts on the error x − x_ref (§7.4); θ errors are wrapped to ±π.

**Inputs:** u = [i_sum, i_diff]; i_L = i_sum − i_diff, i_R = i_sum + i_diff, so i_diff > 0 turns left. Verify that sign in Stage 8.

**Design:**
- Discrete LQR at Ts = 1/960 s, with one sample of input delay. Either do a one-step state prediction feeding a 2×6 K, or use a 2×8 K on the states plus the previous input; choose in Stage 6 by margins, default prediction.
- K comes out block-structured for a symmetric robot ((φ, θ) to i_sum, ψ to i_diff). Keep the full 2×6 matrix in firmware.
- **Scheduling:** mode W only spans |θ| < θ_c. Check margins at θ₀ = 0 and at ±θ_c. Add table entries (5° steps) only if a single gain set fails the margins.
- **Margins:** at least 6 dB gain margin and 30° phase margin, loop broken at the plant input, with l at ± its uncertainty and K_t ±20 %.
- **Feed-forward:** also export N_θ and N_u (§7.4): the steady-state lean and current per unit of acceleration, from the same model.
- **Output:** `include/GainTable.inc`, with design parameters and the git hash in a comment.

### 7.3 Ring mode: model and controller

**Model:**
- The body and rings roll without slipping, so the ring centre moves h(θ)·θ̇ along h and h′(θ)·θ̇ vertically (§1.1, §6.1). Pose and position are tied: rolling once round the ring outline (about 458 mm) turns the robot over once.
- Gravity torque comes from the ring-centre height h(θ) plus m·g·ε·sin θ. On the ellipse it is up to about m·g·7.8 mm, pulling towards lying on the front or back; on the R25 blend just past the flat it is up to m·g·12.9 mm, pulling back onto the flat (§1.1). **To be reworked for the ellipse in Stage 9**, including what poses can be held (a steady torque spins the reaction wheels up).
- The wheels are free rotors: motor torque τ = K_t·i accelerates them and pushes back on the body.
- Equations of motion: (I_body+rings about contact + m·R²)·θ̈ = −2τ_eff + m·g·ε·sin θ, and I_w·(θ̈ + φ̈_rel) = τ. Derive exactly in tools/model.

**States and input:**
- States: [θ − θ_ref, θ̇, φ̇_rel] (mean wheel speed relative to the body).
- Input: i_sum. i_diff only holds the left/right wheel speed difference near 0: there is no yaw authority in ring mode.

**Design:**
- LQR (or pole placement) per pose if ε makes it pose-dependent; otherwise one gain set.
- φ̇_rel is a *weighted* state: holding a pose against a steady disturbance (ε, a slope) needs steady torque. The wheels then spin up, and momentum can only be shed by letting the robot roll. Report the wheel-speed drift rate at the measured ε, and trip at a wheel-speed limit (config, below the motors' top speed).

### 7.4 References and driving (set points, never injected currents)

A drive command never goes into the controller as a current or a disturbance. It shapes the references; the controller tracks them: u = u_ff − K·(x − x_ref).

**Mode W:**
1. Commands: ground speed v_cmd and turn rate ψ̇_cmd. Rate-limit them to a_max (the `accel` setting; `brake` while slowing down, to a stop first if the direction turns round; W-31, user, 2026-12-23) and a yaw-acceleration limit (config). That gives a_ref(t), the ramp v_ramp(t) and ψ̇_ref(t).
   - **Speed curve** (W-30, D-11; user, 2026-12-23; `control/SpeedCurve.h`): the lean and its current (3) follow the ramp at once; v_ref follows it along a curve S over T seconds, v_ref[j] = Σ w_k·v_ramp[j−k] with w_k = S((k+1)/n) − S(k/n), n = 960·T. S is an expo, u^(1 + E/50), or up to 8 points (monotone cubic, `web/src/lib/curve.ts`), the last at 100 %, 100 %. T 0.05–0.60 s. Default on, 0.20 s, E 50 %. Without it the robot falls behind its target before it leans, then overshoots (24 % measured, 34 % simulated; 8 % simulated with it). It can be switched off (v_ref = v_ramp).
   - The weights are worked out on core 0 (`ControlTask::setCurve`) in the set the control task isn't using; the control task only goes over to it, and fades the jump out over 0.1 s.
2. φ̇_ref = v_ref / r_w and φ_ref = ∫φ̇_ref dt. ψ_ref = ∫ψ̇_ref dt.
3. **Lean and feed-forward** from the model's steady state under constant acceleration:
   - θ_ref = θ_trim + N_θ·a_ref, and θ̇_ref = N_θ·ȧ_ref.
   - u_ff = [N_u·a_ref + friction(v_ref), friction_yaw(ψ̇_ref)].
   - Without these, a speed change makes the robot fall behind its reference before it leans.
4. **Anti-windup:** clamp |φ − φ_ref| and |ψ − ψ_ref| to config limits. When clamped, move the reference, not the state, so a long push doesn't store up error.
5. **Engage:** φ_ref = φ and ψ_ref = ψ, so starting is bumpless.
6. **Setting off** (0.17.1): the first command after standing still, once the ramp and the speed curve have come to rest, sets ψ_ref = ψ, so it drives the way it faces. Friction on carpet holds it up to 8° off ψ_ref (0.79 A/rad × 8° = 0.11 A per wheel); set down by hand it kept the old ψ_ref and swung to it as soon as it rolled (recorded 2026-12-23: 7.6° off, then 6.1° of swing). Standing, ψ_ref is still held against a push.

**Mode R:** the command is a target pose θ_target (e.g. 180°) or a roll distance converted to Δθ through ∫h(θ)dθ = Δx, ramped at a rate limit.

**Mode changes (Stage 9):**
- Wheels to rings: ramp θ_ref past θ_c, then hand over to mode R.
- Rings to wheels: roll to just inside θ_c, then hand over to mode W with φ_ref = φ and ψ_ref = ψ.
- Plan the flip trajectory with the model before implementing it, and review it with the user.

### 7.5 Control law and limits

1. Mode W: i = u_ff − K·(x − x_ref). Mode R: i_sum = −K_R·(x_R − x_R,ref).
2. Per-wheel clamp to I_max (config, ≤ 2 A; start at 0.8 A). The user can move the limits of the settings' sliders (web page, stored with the settings), but only within the hard range in `BalanceParams.h`: no negative gains, I_max never above 2 A.
3. Through the safety gate.

What happens when one wheel saturates (priority between balance and position terms) is a user decision (§11). Default: plain per-wheel clamp.

### 7.6 Balance state machine

| State | Meaning |
|---|---|
| `Disabled` | Default at boot and after `stop`; output 0 A |
| `Waiting` | Pose within the engage window of the selected target (mode W: \|θ\| < 10°; mode R: within 10° of θ_target), slow, held for 0.3 s |
| `Active` | Controller of the current mode drives the wheels |
| `Tripped` | A cut-out fired; needs `Waiting` again, or `stop` |

### 7.7 Safety gate (forces 0 A on both wheels)

The gate is the only path to the CAN current frame. It forces 0 A when any of these hold:

- either driver not Running;
- no IMU data for more than 3 cycles;
- pose invalid (axle near vertical: tipped over sideways);
- mode W and |wrap(θ − θ_ref)| > cut-out (default 25°, and never beyond θ_c + hyst);
- mode R entered before Stage 9 implements it;
- mode R and wheel speed above its limit (§7.3);
- |λ| > side cut-out (default 30°);
- console `stop` or BOOT pressed;
- state ≠ Active (except Stage 4 test commands);
- CAN bus-off;
- **runaway** (mode W, user 2026-12-22, roadmap E-2): |φ̇ − φ̇_ref| > 60 rad/s for 0.3 s;
- **battery** (user 2026-12-22, roadmap E-1): empty for 5 s while Active, empty while Waiting, or critical (see below).

**Runaway** (`SafetyGate::RunawayCheck`, `Config.h` `kRunawayRadS`, `kRunawayS`). φ̇ is here the mean speed of both wheels relative to the world as measured, slipping or not (§6.2), φ̇_ref the drive reference (§7.4). Balancing on the floor never needs the wheels 60 rad/s (1.74 m/s with r_w = 29 mm) off their reference: the simulated robot (`test_balance`, 0.4–0.9 kg) stays under 12 rad/s at full joystick and after a 1.5 rad/s push. A free wheel at the 0.8 A limit gains 3470 × 0.8 ≈ 2800 rad/s² (spin test), so a robot picked up while balancing passes 60 rad/s in about 20 ms and trips 0.35 s after lifting, near the free top speed of about 138 rad/s. It also catches a fall that the wheels chase without catching up, and wheels that slip. A lifted wheel on its own (one side) is W-14.

**Battery** (`control/BatteryGuard.h`, levels in `util/Battery.h`). V is the mean of the drivers' supply readings (MiniFOC: INA226 every 100 ms), filtered with τ = 2 s like the drivers' own flags, so the sag while accelerating doesn't count. n = cells from the drivers' battery setting (§4.2); nothing happens with a DC supply, the type not set, or below 1.5 V per cell (not connected).

| Level | Below, per cell (LiPo, LiHV / Li-ion) | 3S Li-ion | Where from | Does |
|---|---|---|---|---|
| Low | 3.65 / 3.40 V | 10.2 V | 10 % on the page's charge table (`Battery::percent`) | Message on every page: "Battery low: charge it soon" |
| Empty | 3.30 / 3.00 V, or a driver's `BATTERY_LOW` | 9.0 V | The drivers' safe cutoff | Drive commands ignored (it slows to a stop at the braking limit), holds still 5 s, then 0 A (Tripped, gate `kBattery`); won't start balancing |
| Critical | 3.00 / 2.50 V, or a driver's `BATTERY_CRITICAL` | 7.5 V | The drivers' absolute minimum | 0 A at once, test currents too |

Each level clears 0.05 V per cell above its threshold (the drivers' hysteresis); Empty and Critical clear only above the Low threshold plus that, so a pack that recovers at rest doesn't start again until it is charged. Test currents (wheels off the floor) still work when Empty. Sag: balancing draws well under 1 A from the pack; with about 0.2 Ω of cells and wiring that is under 0.07 V per cell, inside the filter and the margins above.

---

## 8. Firmware architecture

### 8.1 Tasks

| Task | Core | Priority | Runs | Does |
|---|---|---|---|---|
| `control` | 1 | configMAX_PRIORITIES − 2 | On INT1 notification, 960 Hz | FIFO drain → estimator → drain CAN RX → controller → safety gate → send `0x010` → push telemetry sample → publish snapshot |
| `supervisor` | 0 | 5 | 50 Hz | Driver link states, start requests, velocity-interval re-send, bus-off recovery, LED |
| `console` | 0 | 3 | On serial input | Text commands; queues requests to `control` |
| `telemetry` | 0 | 2 | Drains ring buffer | Binary stream over USB; the `stream e` text stream for Stage 3's test |
| `web` | 0 | 3 (HTTP server 4) | 10 Hz | **Page in Svelte** (user, 2026-12-17): `web/`, served at `/`. The temporary EBS-SBR-based page it was ported from was removed (user, 2026-12-22). Embedded in flash, on the robot's own access point, for tuning and driving (joystick as 5-byte binary WebSocket frames; stick, split and tank layouts; gamepads of the phone or handheld through the browser; laid out for a Pixel 6 and a Retroid Pocket G2) (`app/WebInterface.cpp`, ESP-IDF HTTP server, no extra library). No EBS-SBR gains or parameters. Also runs Wi-Fi (`app/Wireless.cpp`, below) |

**Robot card** (user, 2026-12-18; `web/src/tabs/drive/RobotCard.svelte`): on Drive, the robot in its present pose (tilt, side lean, heading, wheels), with what it's doing in words and arrows for where it's going. 2D (side, back and top) by default, or 3D. Drawn by `web/src/lib/robotview.ts` (plain WebGL2, no library) with the rings, wheels and axle of §7.1; the body is a placeholder until the CAD is finished (`placeholderBody`). The mockup uses the same file.

**Gamepads** (user, 2026-12-18; `web/src/lib/pad/`, the page's Controller dialog). All on the page: the robot still gets the same drive frames and commands.

- **Bindings**: any button, trigger or stick axis can be given to any action, per controller, kept on the phone or computer. Defaults: face buttons pause, Start resumes, the sticks as each layout has them. Pause always keeps a button, and works while the dialog is open; the sticks don't drive then, or after it until they have been let go; the same after a profile that changes what they drive. A new function is one entry in `actions.ts`.
- **Profiles** (user, 2026-12-18; `lib/profiles.ts`, `ui/ProfileRow.svelte`): each controller has its own named profiles of everything it does: the buttons, what the sticks drive, and the curves. Default can be reset (↶), the others deleted. Touch has its own deadzone, expo and profiles for each layout (Drive settings). Only turn rate and tank's straight assist are shared by touch and controllers, per layout, outside the profiles.
- **Curves** (user, 2026-12-18; `curve.ts`, `CurveEditor.svelte`): each stick axis (8 % deadzone by default) and trigger (5 %) on its own, live. A stick axis is drawn both ways from its resting position in the middle, the two sides alike; a trigger one way. Either an expo, or up to 8 points to add, drag and delete, joined by a smooth curve that doesn't overshoot them.
- **Triggers reported twice** (measured on a Retroid in Firefox, 2026-12-18): a Retroid set to report its triggers as both digital and analog gives all the way in for up to 0.15 s before the real value. Set it to analog; the page copes with both. A trigger's jump from nothing to all the way therefore counts after 0.25 s, unless it's a plain button; as a button (Pause) it acts at once. Firefox on Android has no vibration, so Rumble needs another browser.
- **Retroid button order**: in its Retro mode a Retroid gives its face buttons by letter, so the page swaps A with B and X with Y to put them where they are (`lettersSwapped`). In Xbox mode they already come by place.
- **Drawings**: OpenController's (MIT, pinned; `web/vendor/opencontroller`) plus the project's own (`web/tools/pads-own.json`), picked from the controller's name and USB ids, which also give its exact name. A Retroid's own controls only say "Retroid Pocket Controller", or "Xbox Wireless Controller" in its Xbox mode: the page tells which Retroid it is from the graphics chip and remembers it (`handheld.ts`); a drawing picked by hand wins. The robot serves them at `/pads.json` from a task of its own, so drive frames and Pause aren't held up.

**Tune profiles** (user, 2026-12-22; `app/ProfileList.h`, `app/Settings.cpp`, `control/ParamBlend.h`; the page's Tune tab):

- **What**: up to 8 named profiles, each holding all of `kBalanceParams` (13 values) and the speed curve (§7.4). Kept on the robot in NVS as one blob (`profiles`, 5 bytes + 109 per profile), so every phone and PC sees the same. The slider limits are shared, outside the profiles.
- **Defaults**: Normal and Safe. The first start of 0.9.15 makes Normal from the settings saved before (one NVS key each) and Safe from the same with `vMax` 0.4 m/s, `accel` 0.6 m/s², `turnMax` 45 °/s. 0.13.2 changed the firmware's `kPos` (0.069 to 0.12) and `trim` (0 to 0.35°; user, 2026-12-23), and once, at its first start, gives them to Normal and Safe if those still have the old two values. 0.14.0 added `brake` (1.5 m/s²; Safe 1.0) and the speed curve, stored after the profiles: Normal and Safe saved before get these defaults, the user's own profiles `brake` = their `accel` and the curve off, so they drive as they did. Default profiles can't be saved over, renamed or deleted unless the page is in developer mode (`dev` in the message), which can also make any profile a default and put Normal and Safe back as the firmware has them. At least one profile is always left.
- **Switching** (`use`): any time, from the page only, even while it balances. The settings move to the new values over 0.5 s (smoothstep, in the control task: `blendParam`), not in one step; a slider still applies at once. Which profile is in use is written to flash at once if `Disabled`, else once it is. Every other change to the list writes flash, so only with the motors off (rule 2 below).
- **Save** saves the settings in use into the profile in use, and the slider limits. **Save as** makes a new profile (or replaces an own one of that name) from the settings in use, then uses it. Revert puts back the profile in use as stored; factory defaults the firmware's own values (both blended, not saved).
- **Names**: 1–30 bytes of UTF-8, no control characters, quotes or backslashes, no space at either end; unique.
- **Messages**: `settings` gains `profile` (in use) and `profiles` (`[{name, def}]`), and `curve` (`{on, t, ex, adv, pts}`: seconds, percent, points used, `[[time %, speed %]]`). From the page: `{"cmd":"curve", on, t, ex, adv, pts}` (the whole curve, applied at once; needs Tune),  `{"cmd":"profile","op":"use"|"saveAs"|"rename"|"copy"|"delete"|"default"|"putDefaultsBack", "name", "to", "def", "on", "dev"}`, `{"cmd":"save","dev"}`; `{"cmd":"profileValues"}` answers with every profile's values (`profileValues`, for Export).
- **Lock**: the page's padlock greys the settings out against accidental changes (kept on the phone or computer, not the robot).

**Wi-Fi** (user, 2026-12-17; `app/Wireless.cpp`, settings on the page's Settings tab):

- **Its own network** (access point) is always there unless switched off: name `SBR-XXXX` from the last two bytes of the MAC (unique per board), password `robotrobot`, address 192.168.4.1. Both can be changed (name 1–32 printable ASCII characters, password 8–63).
- **Joining a network** (station): scan, pick, password, Join. It saves the network only once it has joined. Its own network stays on meanwhile, and by default while joined (AP+STA; "Keep its own network on too"). It can only be switched off while joined. On a joined network the page is at `http://sbr-xxxx.local/` (mDNS, from the name).
- **Fallbacks**: switched off, its own network comes back on by itself after 30 s without the joined network (at power-up too). Holding BOOT for 5 s (the press has paused it already) forgets the joined network and puts its own network back to the defaults; the light shows blue from 1 s and flashes blue when done. Console `wifi ap` does the same.
- **Reconnecting** is the module's own, not the library's: a try every 15 s for 2 minutes, then every 60 s. No tries while a phone is on its own network (2026-12-18): each try scans other channels and takes its own network off its channel for seconds, which can drop the phone. They go on once it has left.
- **Only while paused**: scan, join, forget, rename and the keep-on switch are refused while it balances. Settings are kept in NVS (`wifi`) and written only in `Disabled` (rule 2 below).
- **The joined network's password** never leaves the robot. Its own network's password is shown on the page (Info), as before.
- **2.4 GHz only**: the ESP32-S31 has no 5 GHz radio (no `SOC_WIFI_SUPPORT_5G`).
- **Messages**: `wifi` to the page (own network, joined network, last scan; on connecting and on every change); `wifiScan`, `wifiJoin {ssid, pass}`, `wifiForget`, `wifiAp {name, pass}`, `wifiKeepAp {on}` from it.
- **Sign-in redirect**: on its own network, unknown addresses go to `http://192.168.4.1/portal` (the phone's "Sign in to network"); on a joined network, to `/`. `/portal` (`web/portal.html`, with the robot's Wi-Fi name filled in) hands over to the browser: inside Android's sign-in window a link out (Android then offers "Continue anyway via browser"), inside Apple's sign-in sheet the steps (Cancel, Use Without Internet, Safari); in a browser it goes straight on to `/` (user, 2026-12-18).
- **A phone that drops off** (2026-12-18): its connection stays open for minutes, and sends to it block the one task that answers everybody. So live messages only go to a page with room for them, one message can hold the server up for 1 s at most, and a page that has taken nothing for 3 s is closed (it connects again by itself). Quiet dead connections close after about 11 s (TCP keep-alive); up to 10 connections, and the sign-in check's are closed once answered.
- **Opening the page again**: the browser asks whether its copy is still the robot's (ETag), and gets the 115 KB only if not (2026-12-18).
- **Devices on its own network**: up to 8 at once (`WiFi.softAP(…, 8)`; 4 before 0.10.0), the same as the page's limit below.
- **Cores**: all Wi-Fi calls run in the `web` task (core 0). Arduino's network event task is on core 0 too (`ARDUINO_EVENT_RUNNING_CORE=0` in the board file; the stock board has 1). The Wi-Fi driver, lwIP and `esp_timer` tasks are on core 0 in this framework's build.

**Several people** (user, 2026-12-22; `app/People.h`, `util/Sha256.h`, `app/WebInterface.cpp`, the page's `lib/people.svelte.ts` and `tabs/people/`; tests `test/test_people`, and the page tests):

With one device nothing changes: it is the owner and nothing about people shows. With more, each has a role, the robot enforces it, and the page hides or greys out what a device may not do.

| Role | May | Who |
|---|---|---|
| Owner | Everything: settings, saving, Drivers, Updates, Wi-Fi, IMU zero, tests, the people | One. Needs the owner password (below) |
| Driving | Drive (binary frames) and Pause/Resume | One at a time; the owner unless it lets another |
| Tuning | Change the tune settings (`set`, `load` = Revert, profile `use`, recording) and Pause; not save | One at a time, only when the owner gives it |
| Watching | See everything, change nothing, not even Pause | Everybody else |

- **A device** is one browser: a random 128-bit id kept in its `localStorage` (`sbr.id`), so its tabs are one device and a reload keeps its role. The robot shows the others only its short number (1–250) and name, never the id. Names come from the browser (Windows PC, Mac, Android phone, iPhone, Retroid…), can be changed (1–24 bytes, no control characters, quotes or backslashes), and are made unique ("Phone 2").
- **Limit**: 8 devices (`kMaxDevices`); a 9th page gets `{"type":"people","full":true,"max":8}` and is closed. It tries again by itself, as after any drop.
- **Asking**: a watcher asks to drive or to tune; the owner gets a banner (No, Allow), or gives and takes back either with the Drive and Tune switches in People. One request at a time; a new one replaces it. A driver or tuner that leaves loses the role (driving goes back to the owner).
- **The owner leaving**: its slot and role wait for it. After 30 s (`kGoneMs`) another device may take control: with the password, or by itself if it was remembered. Until then nobody else can change anything, and nobody drives (no drive frames come, so it stops driving and keeps balancing).
- **Owner password**: the first device after a fresh install (or after `owner reset`) is the owner and must set one before anything else (at least 6 characters). The robot keeps a random 16-byte salt and H = SHA-256(salt ‖ password); the page makes H, so the password never leaves the browser. To sign in, the robot gives each device a 16-byte nonce; the page sends proof = SHA-256(nonce ‖ H), and the nonce is replaced after every try, so a proof is good once. Five wrong tries lock signing in for 30 s (`kMaxTries`, `kLockMs`). Plain http on the robot's own network: this keeps the password out of the air, not a determined attacker on that network (who can watch and change the page).
- **Remembered devices**: "Remember this device" makes a random 16-byte key, sent once to that page (`{"type":"ownerKey"}`, kept as `sbr.ownerKey`); the robot keeps only SHA-256(key) and the name. Up to 8; the oldest goes. A remembered device sends its key in `hello` and becomes the owner by itself whenever it could take control. The owner forgets them in Settings, Owner.
- **Forgotten password**: `owner reset` on the USB console (batteries out, as for any console use): no password, nothing remembered; the next device to connect is the owner and sets a new one. No BOOT-button way: the button is too small to reach on the protoboard (user, 2026-12-22).
- **Kept** in NVS as one blob (`owner`, format 1, 508 bytes: format, hasPw, n, spare, salt[16], H[32], then 8 × (SHA-256(key)[32], name[25])). Written only in `Disabled` (rule 2); a change while it balances is kept in RAM and written once it stops.
- **Enforced** in `handleMessage`: `hello` and `people` from anyone; `pause`, `motorRetry` need the driver, tuner or owner; `set`, `load`, `capture`, `captureCancel`, `profileValues` and profile `use` the tuner or owner; every other command the owner. Drive frames only from the driver. A refused command gets a notice to that page only ("Only the owner can change that"). Uploads (`/firmware`, `/driver-firmware`) need the header `X-SBR-Id` of the owner present, else 403.
- **Messages**: the page sends `{"cmd":"hello","id","name","kind":"pc"|"phone"|"handheld","key"}` first on every connection, and `{"cmd":"people","op":…}` with `ask`/`cancel` (`what`: `drive`|`tune`), `answer` (`yes`), `give` (`n`, `what`, `on`), `stop` (`what`), `signIn` (`proof`, `remember`), `setPw` (`hash` = H in hex, `remember`), `forget` (`n`: index in the remembered list), `name` (`name`). Each page gets its own view on every change: `{"type":"people","me","owner","gone"` (ms the owner has been away, or −1)`,"driver","tuner","ask","askWhat","pw","salt","nonce","lock"` (ms left)`,"list":[{"n","name","kind"}]}`, plus `"remembered":[{"name","me"}]` for the owner only. Numbers are the devices' `n`; 0 means nobody.

### 8.2 Rules (the web page depends on them)

1. **Interrupt cores.** Interrupts are allocated on the core that installs them. Init SPI, the GPIO ISR service and `can0.begin()` from a short-lived task pinned to core 1. Init Wi-Fi (later) from core 0.
2. **Flash stalls.** Flash erase/write stalls both cores, for tens of ms per sector. So:
   - The ISR and the control path go in IRAM (`IRAM_ATTR`; verify with the map file).
   - Control data lives in internal RAM, never PSRAM.
   - NVS writes and OTA are refused unless the state is `Disabled`.
3. **Control task restrictions.** No blocking calls, mutexes, `malloc`, `printf` or `Serial` in the control task.
   - Out of the task: an SPSC ring buffer (telemetry) and a seqlock snapshot (latest state for console/web).
   - Into the task: a FreeRTOS queue polled non-blocking at the start of each cycle (settings changes, mode, references, test currents).
4. **Arduino `loop()`.** It runs on core 1. Leave it empty: `vTaskDelete(NULL)` in `setup()` after creating the tasks.
5. **Cycle budget** at 960 Hz is 1.04 ms. Target is under 300 µs from INT1 to the CAN frame being queued. Measure it in firmware in Stage 5: the INT1 ISR stores an `esp_timer` timestamp, the control task records the time when the `0x010` frame is queued, and the cycle time goes into the telemetry sample (§8.4). No timing pin. Since 0.12.0 it also times each part of the cycle (INT1 to wake-up, SPI reads, estimator, CAN in, the rest, controller and send): mean and maximum since `timing`, in `drv` and the page's telemetry (`tm.parts`); `tools/web-tests/stage5-latency.json` reads them. Since 0.12.1 the code each cycle runs is in internal RAM (`SBR_HOT`, `util/Hot.h`: the control task, the gravity filter, the IMU reads, the CAN calls, the gate check and the drivers' frame parser; about 16 KB), and the firmware is built with `-O2`, not the framework's `-Os` (D-10). Library code it calls (ESP-IDF's SPI driver, FreeRTOS, the maths library, ACAN-ESP32FD) stays in flash.

### 8.3 Console (text, 115200 baud nominal; it's USB CDC)

| Command | From stage | Does |
|---|---|---|
| `ver` | 0 | Version banner |
| `imuid` | 1 | WHO_AM_I read |
| `canping` | 1 | Send a test frame on `0x7F0` |
| `canloop` | 1 | Self-test in loopback mode |
| `stream e` | 3 | `roll;pitch;yaw` in degrees from our filter (λ, θ, ψ), 50 Hz, for `tools/stage3_test.py` (and IMU-Visualiser's Euler mode). `stream q` (the SFLP quaternion, Stage 2's axis check) was removed in 0.12.0 |
| `stream off` | 2 | Stop streaming |
| `imulose [corrupt]` | — | Makes the IMU lose its set-up on purpose, to test setting it up again (§5.5). Only while `Disabled` |
| `diag on/off` | 3 | Stage 3's diagnostics: θ without lever-arm compensation (a second gravity filter) and θ_sflp from the SFLP gravity vector, in `imu` and `peak`. Off from start-up (0.12.0); `peak start` and `tools/stage3_test.py` turn it on |
| `bin on/off` | 5 | Binary telemetry |
| `balance` | 7 | `Waiting`, then `Active` once held upright; also after a trip |
| `web [json]` | 7 | WiFi name, password and address of the tuning page (and its messages) |
| `wifi [ap]` | 7 | Wi-Fi state (§8.1, Wi-Fi). `ap`: forget the joined network, its own network back to the defaults. Not while balancing |
| `owner [reset]` | 8 | Who owns the page (§8.1, Several people). `reset`: no owner password, no remembered devices; the next device to connect is the owner and sets one |
| `timing` | 5 | Restart the cycle time and latency maxima and the cycle parts shown by `drv` |
| `drv` | 4 | Driver link states, flags, supply |
| `start` | 4 | Start FOC on both drivers |
| `cur <L> <R>` | 4 | Test currents, clamped to 0.5 A, auto-zero after 2 s without a repeat |
| `stop` | 4 | Disable, 0 A |
| `zero [deg]` | 3 | Store the mounting offset so θ = 0 (or `deg`, −180 to 180; 0.13.0) now. On a sloping table, θ reads offset + slope facing one way and offset − slope turned half round; half the difference is the slope, and `zero` with it removes only the offset (`tools/stage3_test.py` does this). Refused unless `Disabled` |
| `accelcal [start\|add\|fit\|clear]` | 3 | Accelerometer calibration (§5.4), only while `Disabled`. `start` forgets the poses; `add` measures one still pose (3 s); `fit` fits, saves and applies; `clear` goes back to none; no argument: what is stored and which faces are in. Then `zero`. Added 0.13.0 |
| `gyrozero` | 8 | Gyro zeroing, same as **Zero IMU** on the page: averages the gyro for 3 s, refused if it moves or unless `Disabled`. Bias saved in NVS (before the mounting offset) and used from each start; the filter keeps learning from there (user, 2026-12-12) |
| `get/set <key> [value]`, `save` | 5 | Plain key-value settings. `get` names the tune profile in use; `save` saves into it (a default one too) and is refused while balancing |
| `pose <deg>` | 9 | Mode R target pose, e.g. `pose 180` |
| `drive <speed> <turn>` | 8 | Speed and turn-rate references |

### 8.4 Binary telemetry

- **Frame:** `0xA5 0x5A`, u8 length, u8 type, payload, CRC-16/CCITT.
- **Type 1, control sample (one per cycle, 68 bytes, `TelemetryFrame.h`):** t_us, θ, θ̇, λ, ψ, ψ̇, φ, φ̇, both shaft velocities, mode, θ_ref, φ_ref, i_L and i_R commanded, measured iq L/R, state, gate reason bits, θ_sflp, cycle time in µs.
- **Bandwidth:** about 71 kB/s at 960 Hz, fine for USB full speed. Add a decimation setting in case the host can't keep up.
- **Host side:** `tools/telemetry.py` writes CSV with a header that includes the firmware version and settings.

---

## 9. CAN Bench assets (tools/can-bench)

- **`robot.toml`:** extend the BLDC-Driver profile with the controller's test frame `0x7F0`, and later anything the user adds.
- **Sequence "Fake drivers":**
  1. Send heartbeats on `0x101`/`0x102` (state IDLE, 11.1 V) every 100 ms.
  2. Expect `[0x10]` on `0x021`/`0x022` after `start`.
  3. Reply `10 3F 80 00 00`.
  4. Expect current frames on `0x010` within 50 ms.
  5. Stop the heartbeats and expect the frames' currents to go to 0 within 400 ms.

  Result is PASS/FAIL, runnable with `--sequence "Fake drivers" --exit`.

---

## 10. Stages

Each stage: **Tasks**, **Tests** (who runs them, with what), **Acceptance** (all must hold). Stop at the end of each stage and report.

### Hardware needed at each stage

The user builds the protoboard before Stage 1. At the start of each stage, check that the hardware below exists. If it doesn't, stop and say what's missing.

| Stage | Hardware that must exist | Where | Power | CAN bus |
|---|---|---|---|---|
| 0 | Bare Zero only | Desk | USB | None |
| 1 | Whole protoboard: 5 V buck, Zero, IMU, SIT1051T/3, CAN connector, termination jumper, test points | Desk | Bench supply ≈12 V (current-limited) into the buck; USB for data | CANable only; both ends terminated (CAN Bench 120 Ω on, protoboard jumper closed) |
| 2 | Nothing new | Desk; IMU turned by hand | USB | Not used |
| 3 | Protoboard mounted rigidly on the robot in its final place | Robot; drivers unpowered | USB | Not used |
| 4A | Nothing new | Robot or desk, drivers not connected | As Stage 1 | CANable impersonates the drivers; termination as Stage 1 |
| 4B | CAN cables to both MiniFOCs, battery lead to the buck, battery switch or kill connector | Robot on a stand, wheels off the ground | Current-limited bench supply at 11–12 V first, then the battery | MiniFOCs at the two ends (jumpers closed); protoboard jumper open; CANable on a short stub, silent mode, termination off |
| 5–6 | Nothing new | Robot on the stand | Battery | As 4B |
| 7+ | Tether; USB lead for telemetry | Floor | Battery | As 4B |

USB alone gives the 5V pin only about 4.6–4.7 V (VBUS through a Schottky), only just above the SIT1051's 4.5 V minimum, with no margin for a weak USB port. Any test that uses CAN therefore needs the buck powered.

### Stage 0: Toolchain and bare board
- **Tasks:** §3 project, pinned platform, board JSON, banner, RGB LED cycle (RMT or the core's `rgbLedWrite`), BOOT logged, `native` env with one test.
- **Tests:** flash over USB; `pio test -e native`.
- **Acceptance:** the same commit builds identically on two machines; 10 of 10 USB flashes succeed.

### Stage 1: Protoboard bring-up (no motors)
- **Tasks:** `PinConfig.h`, SPI and WHO_AM_I, CAN init (§4.1), `imuid`, `canping`, `canloop`.
- **Tests:**
  - Meter on the 5 V and 3.3 V rails; scope on SCK and MISO at 10 MHz.
  - `canloop` passes.
  - CAN Bench on the bus (Normal mode, 1 Mbit/s, 87.5 %): `0x7F0` seen and ACKed every 100 ms; frames sent from CAN Bench are echoed.
- **Acceptance:** 10 min with 0 bus errors on both sides; 1000/1000 WHO_AM_I reads correct.

### Stage 2: IMU stream
- **Tasks:** §5 configuration and read path (control task skeleton driven by INT1, no CAN output yet), `stream q`, overrun counters.
- **Tests (IMU-Visualiser, quaternion mode):**
  - Rotate about each axis; find `R_sb` with the app's remap, then put it in firmware until no remap is needed.
  - Log rates: 960 accel+gyro samples/s, 960 cycles/s.
- **Acceptance:** axes right; sample rates within ±1 %; 0 overruns in 10 min.

### Stage 3: Our gravity filter
- **Tasks:** §6 filter and outputs, `stream e`, `zero`, unit tests §6.3, `r_imu` in config.
- **Tests:**
  - Angle jig or inclinometer at 0, ±10, ±45, ±90 and 180°. Jig: two printed plates (`cad/STEP Files/Angle Jig Plate.step`), one screwed to each ring's rim inserts (4× M3×20 button head each), with faces at 0, ±10, ±45, ±90, ±135 and 180°; roll the robot from face to face without turning it round; errors are against the 0° face, so a sloping table cancels out. Then the 0° face facing both ways gives the slope and the true mounting offset. The 0° and 10° faces hold the robot only when nothing disturbs it: the ring centre is 87 mm above them and only 7.6 mm from the nearest edge, so it tips after 5° (3.8° on a 1.2° slope).
  - **Swing test:** wheels held, body swung about the axle by hand. Compare θ against integrated gyro and against θ_sflp, with lever-arm compensation on and off.
  - **Slide test:** robot pushed along the table without tilting.
  - `tools/stage3_test.py` runs all three, guided over the USB console, and records the results with pass/fail in `test-results/stage3/`. From 0.13.0 it can also run the accelerometer calibration (§5.4) first: `--tests accelcal,angle`, with `--auto` to run without key presses (it tells the face from the angle and beeps).
- **Acceptance:** jig error ≤ 0.5° everywhere including 180°; swing-test peak error with compensation ≤ 1° and below θ_sflp's; all §6.3 tests pass.
- **Accepted by the user 2026-12-17** with the jig error at ±90° about 1.3° (over 0.5°): close enough in real use. Rerun 2026-12-22 after the accelerometer calibration (§5.4, 0.13.0): all 11 faces within 0.26°. Swing test 2026-12-22: peak error 0.71° gentle and 0.69° brisk, below θ_sflp's 2.54° and 4.53°. All checks passed.

### Stage 4: MiniFOC link
- **Tasks:** §4.2–4.4, supervisor task, `drv`, `start`, `cur`, `stop`, velocity interval set to 1 ms.
- **Tests:**
  - (A) CAN Bench "Fake drivers" sequence.
  - (B) Real drivers, wheels off the ground, CAN Bench in silent mode with `bldc-driver.toml`: `cur 0.2 0.2` turns both wheels forward (fix with driver invert); plot command against velocity; unplug one driver and see the other stay up while the gate cuts current.
  - Measure bus load.
- **Acceptance:** (A) passes; signs match §4.4; bus load measured and recorded.
- **Accepted by the user 2026-12-17** on the robot working with both drivers. Bus load measured 2026-12-22: 32–39 % balancing (§4.5, `test-results/stage4/report-20261222-bus-load.txt`).

### Stage 5: Real-time loop at 0 A
- **Tasks:** full §8 task structure, safety gate §7.6, state machine stub (Disabled only), binary telemetry and `tools/telemetry.py`, INT1→CAN latency and cycle time measured in firmware (§8.2 rule 5).
- **Tests:**
  - Cycle time and INT1→CAN latency from telemetry (min, mean, max over 10 min).
  - CAN Bench gap monitor on `0x010` for 10 min, Wi-Fi off, then joined to a network (Settings, Wi-Fi; its own network on too) and pinging, then with a phone driving on its own network while it tries to rejoin a network that's gone.
  - Trigger an NVS write while running and confirm it's refused.
  - With motors spinning at a test current, log the gyro and report the spectrum: look for frame resonances.
- **Acceptance:** 0 missed cycles; worst `0x010` gap < 2 periods; INT1→CAN latency measured (target < 300 µs); gyro spectrum reported.
- **Test files (2026-12-22):** `tools/web-tests/stage5-timing.json` (cycle time, latency, NVS refusal), `stage5-wifi.json` (the three Wi-Fi conditions; the controller's own gap counter `gapMax`/`longGaps`, CAN Bench alongside if connected; its own network can't be switched off, so "Wi-Fi off" is the page closing its connection for 3 min), `stage5-spectrum.json` (no stand, user 2026-12-22: on the floor instead, balancing still, driving at three speeds up to 0.8 m/s and spinning on the spot while every cycle is recorded; wheel speeds up to about 28 rad/s, the range it runs in; `stage5-spectrum-stand.json` does the spec's version, test currents of 0.05 A sweeping the free wheels up to full speed, once there is a stand; pitch and yaw rate, as roll rate isn't in the recording). `stage5-wifi-driving.json` (the Wi-Fi test's driving part alone) and `stage5-latency.json` (each part of the cycle, balancing and paused; 0.12.0) followed the first round. `tools/stage5_report.py` turns the results files into the numbers; [guide/stage5-checks.md](guide/stage5-checks.md) says what to do.
- **First round (2026-12-22, 0.11.0):** results in [ROADMAP.md](ROADMAP.md) (C-1 to C-4) and `test-results/stage5/`.
- **Accepted by the user 2026-12-22** with every check passed on 0.12.1: 10 minutes with no missed cycles, longest gap between current frames 1138 µs, INT1→CAN latency 151 µs on average and 248 µs at worst (`test-results/stage5/report-20261222-round5.txt`); gyro spectrum and the Wi-Fi gap monitor from the earlier rounds.

### Stage 6: Measure and design
- **Tasks:**
  - Spin test command (robot on a stand, current steps, logged), with a fit for K_t, friction and the speed filter lag.
  - Geometry (R, r_w, d_c, b, r_imu) and mass properties from CAD into `tools/model/robot.json`; compute θ_c.
  - Check ε (CoM offset from the ring centre): rest the robot on its rings at several poses and log whether it creeps and which way.
  - Wheel-mode model, LQR, feed-forward N_θ/N_u and margins (§7.2). Ring-mode model and gains (§7.3), with the wheel-speed drift estimate.
- **Tests:** the user reviews the measured parameters, θ_c and the margin report.
- **Acceptance:** margins met; `GainTable.inc` generated with the parameters recorded.

**Measured 2026-12-12** (spin test, wheels free, 11.39 V): wheel acceleration 3470 rad/s² per A (left 3473, right 3462), Coulomb friction 27 mA, current 63 % after 4.2 ms, top speed about 138 rad/s, K_t ≈ 0.064 N·m/A from the back-EMF at top speed. `tools/model/robot.json` and `design.py`; 2026-12-17: weighed, 546 g with three 18650s (145 g, about 102 mm from the axle); inertia still estimated (§12).

### Stage 7: First balance (mode W, upright)
- **Tasks:** mode detection (§7.1), mode W controller (§7.2, §7.5), references held still (v_cmd = 0), engage logic, I_max starting at 0.8 A.
- **Tests:** tethered first; then hands-off; pushes. Record each run.
- **Acceptance:** 5 min hands-off; recovers from a push; recordings saved.
- **Accepted by the user 2026-12-17:** balances fine (bench supply, no battery; gains tuned by hand). No formal 5 min recording then. **All checks accepted 2026-12-23** from the run of 2026-12-22: 300 s hands off without a break, three of four pushes caught; the fourth, a firm push back, was harder than the motors can catch at 0.8 A and tripped the 25° cut-out, which the user counts as passed. Guided test: `tools/web-tests/stage7-balance.json`, `tools/balance_report.py`, [guide](guide/stage7-8-checks.md).

### Stage 8: Driving and heading (mode W)
- **Tasks:** the reference generator with feed-forward (§7.4), `drive`, heading hold. The command source beyond serial is an open decision.
- **Tests:** 2 m out and back with set-point steps; spin on the spot; push while stopped; heading drift over 5 min. Plot θ against θ_ref during accelerations: the lean should lead the speed change, not lag it.
- **Acceptance:** returns within 3 cm after a push; heading drift < 2°/min; no overshoot beyond 10 % on a speed step (measured until the robot is told to brake, when its target lean turns back; the surge as it leans back is reported on its own, 2026-12-23).
- **Accepted by the user 2026-12-17:** driving and heading hold work in use. The numbers above weren't measured then. **All checks passed 2026-12-23** on 0.14.0 (roadmap C-9): pushes rest within 1.8 cm, speed steps 3 % and 1 % over, heading drift +0.97°/min (2026-12-22). Guided test: `tools/web-tests/stage8-driving.json`, `tools/balance_report.py`, [guide](guide/stage7-8-checks.md). Heading drift comes from Stage 7's 5 minutes.

### Stage 9: Ring mode, then extras
- **Tasks:** mode R controller (§7.3), `pose <deg>`. Then mode changes (wheels ↔ rings) once the trajectory is reviewed with the user. Then whatever the user picks from §11.
- **Acceptance:** holds 180° on its rings for 5 min and returns there after a nudge, with wheel speed staying under its limit. Mode changes: 10 of 10 in both directions.

## 11. Not in scope unless the user agrees

These exist in EBS-SBR. Don't implement them without a yes:

- Wi-Fi access point and web page, OTA (both added at the user's request, 2026-12-12; joining another network added 2026-12-17, §8.1; OTA: `app/Ota.cpp`, `POST /firmware` with `firmware.bin`, only with the motors off; the bootloader goes back to the old firmware if the new one doesn't run for 10 s; recording of every control cycle (`/capture.csv`) and automated tests from a JSON file, `tools/web-tests/`, added 2026-12-17)
- BLE Xbox controller (note: NimBLE-Arduino 2.5.2 doesn't build on IDF 6.1)
- OLED display
- CAN modules protocol (`0x200 + m` drive requests, `0x180`/`0x181` robot state)
- Automatic motor supervisor with start retries (starting after power-up, up to three tries, chosen 2026-12-23: §4.3)
- Boot-time gyro calibration
- Learned set-point trim
- Balance priority at the current limit
- Lifted-wheel and runaway detection (lifted wheel and bumps chosen 2026-12-22: ground detection and collision recovery, roadmap W-14, W-20; runaway chosen and built 2026-12-22, §7.7)
- Automatic self-righting (rolling up from about 90° on the rings without being asked). The mode change in Stage 9 is the mechanism; automatic triggering is a separate decision (chosen 2026-12-22, from any pose: roadmap W-17)
- Battery cutoff (chosen and built 2026-12-22: §7.7)
- Settings registry with help text and import/export
- Boot timing log and device log
- Buzzer and button
- Reuse of EBS-SBR's Python tuning tools
- Driver configuration from the controller

The user will mark these; `docs/ROADMAP.md` (E items) has the latest answers. Other requests from 2026-12-22 (driver lights, surfaces, turning at speed, tricks, motor sound, battery estimate) are roadmap W-11 to W-22.

## 12. Open decisions (ask before the stage that needs them)

| Decision | Default | Needed before |
|---|---|---|
| IMU position `r_imu` relative to the axle | Given: (0, 0, 56.5 mm) | Done (Stage 3) |
| Geometry: r_imu, r_w, d_c given 2026-11-25; ring ellipse corrected and flats added 2026-12-10 (`Roll Ring.step`, §7.1); track width b = 90 mm (measured 2026-12-17) | From CAD | Done |
| CoM offset ε from the ring centre | ≈ 0 by design; checked in Stage 6 | Stage 6 |
| Mass properties: m_body, CoM height and inertia in `tools/model/robot.json` are from weighed parts and estimates (2026-12-17). Remake the CAD in SolidCraft, measure everything, then model the distribution properly | Weighed parts and estimates | Before tuning Stage 9 (ring mode) |
| Saturation priority | Plain per-wheel clamp | Stage 7 |
| Command source beyond serial | Joystick on the temporary web page (user, 2026-12-12) | Done |
| Second CAN controller | **Decided** (user, 2026-12-23): the bus for add-on modules (roadmap P-7), on GPIO47/49, separate from the motor bus. Its transceiver and two connectors go on the controller PCB (roadmap H-1), its 120 Ω switched by GPIO45. No firmware yet; frames to agree with the first module | Done; frames before the first module |
| Battery monitor (INA226 on GPIO50/51) | Not on the protoboard; don't implement | When the user adds it |
| Input-to-CAN latency over its 300 µs target (303 µs mean, Stage 5): make it faster, keep telemetry lean (user, 2026-12-22) | Stage 3's diagnostics only with `diag on`; unused streams and telemetry fields removed (0.12.0); the cycle's code in internal RAM, `-O2`, one SPI transfer fewer (0.12.1): 152 µs balancing | Done |
| Auto-tuning: a separate part of the Tune page, eventually (user, 2026-12-17) | Not designed yet; agree the method first | When the user asks |
| Robot values set from the page (wheel radius, track width, mass…) instead of the firmware: would need the firmware to take them (user, 2026-12-17) | Fixed in the firmware; not on the page | When the user asks |

## 13. References

- MiniFOC Mk2 board: https://github.com/clawntl/BLDC-Driver/blob/main/docs/boards/minifoc_mk2.md
- CAN protocol: https://github.com/clawntl/BLDC-Driver/blob/main/docs/can-protocol.md
- ACAN-ESP32FD API, filters and bit timing: https://github.com/clawntl/ACAN-ESP32FD/tree/main/docs
- ESP32-S31-Zero schematic and examples: https://github.com/waveshareteam/ESP32-S31-Zero
- ESP32-S31 pinout and IO guide: https://esp32-s31.espressif.com/en/docs/6-Pinout%20%26%20IO%20Introduction/pinout-and-io-allocation
- ESP32-S31 datasheet: https://documentation.espressif.com/esp32-s31_datasheet_en.html
- ST LSM6DSV16X driver: https://github.com/STMicroelectronics/lsm6dsv16x-pid
- ST SFLP note: https://community.st.com/t5/mems-and-sensors/how-lsm6dsv16x-enables-sensor-fusion-low-power-sflp-algorithm/ta-p/585084
- EBS-SBR (reference only): https://github.com/engbuildspace/EBS-SBR
