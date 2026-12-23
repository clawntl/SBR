# Hardware

What the robot is made of and how it's wired. Exact values: [implementation-plan.md §1, §2, §4, §7.1](../implementation-plan.md).

## Parts

![The parts and how they connect](../images/system.svg)

| Part | Job | Notes |
|---|---|---|
| Waveshare ESP32-S31-Zero | Controller | Dual-core RISC-V at 320 MHz, two CAN controllers, USB, Wi-Fi 2.4 GHz |
| LSM6DSV16X | IMU: gyro and accelerometer | SPI at 10 MHz, 960 samples a second, near the top of the body |
| SIT1051T/3 | CAN transceiver | Must be the **/3 (VIO)** version so RXD stays at 3.3 V |
| 5 V buck | Powers the controller from the battery | Into the Zero's 5V pin |
| 2 × MiniFOC Mk2 | Motor drivers, current control (FOC) | [BLDC-Driver](https://github.com/clawntl/BLDC-Driver) firmware 1.13.0, node 1 = left, node 2 = right |
| 2 × GM3506 | Gimbal motors, direct drive | 11 pole pairs, 5.6 Ω line to line |
| 3S 18650 Li-ion | Battery | Fitted; the first runs were on a current-limited bench supply |
| INA226 (later) | Battery monitor | Not fitted; GPIO50/51 kept for it |

Today the controller is on a **protoboard**. A controller PCB will replace it; it also does away with
the ESP32-S31's plug-in header, whose bad contact makes the IMU drop out after a knock (the light goes bright red).

## Power

| Rail | From | Notes |
|---|---|---|
| Battery | 3S 18650 Li-ion, 9.0–12.6 V | Straight to both drivers; a current-limited bench supply at 11–12 V also works |
| 5 V | Buck converter on the controller board | Into the Zero's 5V pin. Feeds the CAN transceiver's VCC |
| 3.3 V | The Zero's regulator | IMU, the transceiver's VIO (logic side) |
| USB 5 V | VBUS through a Schottky diode | Gives only 4.6–4.7 V at the 5V pin: just above the SIT1051's 4.5 V minimum. Anything using CAN needs the buck powered |

The transceiver must be the **SIT1051T/3**: its VIO pin sets the logic level, so RXD swings 0–3.3 V. A plain
SIT1051T drives RXD to 5 V, which the ESP32 can't take.

## Controller pins

![Pins used on the ESP32-S31-Zero](../images/pins.svg)

| Pin | Use |
|---|---|
| GPIO0, 1, 2, 3 | IMU SPI: CS, SCK, MOSI (SDI), MISO (SDO) |
| GPIO46 | IMU INT1: FIFO watermark, one interrupt per sample |
| GPIO4, 5 | CAN TX, RX to the transceiver |
| GPIO60 | RGB status light (on the board) |
| GPIO61 | BOOT button (on the board) |
| GPIO50, 51 | Kept for I²C (INA226) |
| GPIO47, 49 | Second CAN bus (TX, RX), for add-on modules: decided, not fitted yet |
| GPIO48, 6 | Spare |

Don't change pins without updating `firmware/include/PinConfig.h` and the spec together.

## IMU set-up

| Setting | Value | Why |
|---|---|---|
| Bus | SPI mode 3, 10 MHz, 4-wire | `WHO_AM_I` (0x0F) must read 0x70 |
| Accelerometer | ±8 g, 960 Hz, high-performance | It sits high on the body and sees large accelerations |
| Gyro | ±2000 °/s, 960 Hz, high-performance | |
| FIFO | Continuous; accel + gyro + timestamps; watermark 2 words (one sample pair) | |
| Interrupt | INT1 = FIFO watermark, push-pull, active high, into GPIO46 | One interrupt per control cycle |
| SFLP | Gravity vector only, 480 Hz | Cross-check for the tilt, logged, never used for control |

**Axes** (body frame, right-handed): x forward, y along the axle to the **left**, z up. Tilt $\theta$ is the rotation
about +y; $\theta > 0$ means the top is forward of the axle; upright is 0, upside down ±180°. The sensor's axes are
mapped to these by a fixed matrix found in Stage 2.

**Read path:** the INT1 interrupt (in IRAM) wakes the control task, which reads the FIFO status, burst-reads every
7-byte word (tag + 6 data bytes) and decodes it by tag. Normally exactly one accel/gyro pair per cycle; more than 2
cycles' worth at once is counted as an overrun.

**If it goes silent** (0.15.0): the motors are cut after 3 cycles without data. After 250 ms the firmware sets the IMU up
again by itself, a step per cycle, and keeps trying every 250 ms until it answers; the tilt then starts again from
gravity. It takes about 0.4 s once the IMU answers, and the robot waits for **Resume**. The page's log says what was
found:

| Log | Likely cause |
|---|---|
| It wasn't answering | Its connection or power was still broken |
| It had lost power | Its power dipped (a loose contact), or a static discharge |
| It had reset itself | Noise on the SPI wires |
| Its settings were corrupted | Noise, or a loose contact on the SPI wires |
| Its settings were intact | The FIFO or the interrupt was stuck |

Spec: [§5.5](../implementation-plan.md#55-setting-a-silent-imu-up-again).

## CAN bus

![The CAN bus: controller and two drivers](../images/can-bus.svg)

- Classic CAN 2.0, 11-bit IDs, **1 Mbit/s**, sample point 87.5 %.
- **Terminated at the two drivers** (their jumpers closed); the controller's jumper is open.
- A CANable running [CAN Bench](https://github.com/clawntl/can-bench) can listen on a short stub (silent mode,
  termination off).

| ID | From → to | What |
|---|---|---|
| `0x010` | Controller → both drivers | Currents for both wheels, every control cycle (960 Hz) |
| `0x020 + n` | Controller → driver n | Commands: start, stop, settings and the like |
| `0x100 + n` | Driver n → controller | Velocity every 1 ms, status every 100 ms |

Floats are IEEE-754 **big-endian**. A driver sets its current to 0 if `0x010` stops for 100 ms.

**Frame layouts** (BLDC-Driver protocol 12, firmware 1.13.0):

| Frame | Bytes |
|---|---|
| `0x010` currents | `[f32 node 1 A][f32 node 2 A]`; NaN = no command for that node. The driver clamps to its own limit (±2 A) |
| `0x100+n`, cmd `0x02` velocity | `[0x02][f32 shaft rad/s][i16 measured q current, mA][i8 d current, 16 mA steps]`, every 1 ms while running |
| `0x100+n`, cmd `0x03` status | `[0x03][u8 state][u8 flags][u16 supply mV][i16 input mA]`, every 100 ms. State: 1 idle, 2 running, 3 fault, 4 bootloader. Flags: command timeout, calibration used, inverted, driver fault, battery low, battery critical, battery mismatch |
| `0x020+n` commands | `[cmd][payload…]`: start `0x10`, info `0x20`, set parameter `0x22`, calibration `0x23`, board info `0x27`, read parameter `0x28`, anti-cogging `0x29`, motor identification `0x2A`, and the firmware update |

**Driver link** (per node, in the controller): Offline → Idle → Starting → Running, plus Fault. Offline after 300 ms
without a status frame; a start waits up to 10 s for its reply (a MiniFOC takes about 3 s, 7 s if it has to align
its sensor). Only **Running on both** lets current through the safety gate.

**Bus load:** 960 current frames plus 2 × 960 velocity frames and the status frames come to 2911 frames a second
(measured balancing, 2026-12-22): **32 % of the bus, 39 % at worst** with bit stuffing ([roadmap](../ROADMAP.md) C-7).
`0x010` has the lowest ID, so it always wins arbitration. Add-on modules go on the second bus (GPIO47/49), not this one.

**Signs:** each driver's *invert* is set so that, on both wheels, positive current gives positive shaft speed, and
positive shaft speed turns the wheel about body +y relative to the body: forward when upright.

The full protocol is BLDC-Driver's
[can-protocol.md](https://github.com/clawntl/BLDC-Driver/blob/main/docs/can-protocol.md).

## Motors

GM3506 gimbal motors, 11 pole pairs, 5.6 Ω line to line (2.8 Ω per phase), driven by field-oriented control at about
15 kHz. Measured on the robot (spin test, wheels free, 11.39 V, 2026-12-12):

| Quantity | Value | How |
|---|---|---|
| Wheel acceleration per amp, $K_t / I_w$ | 3470 rad/s² per A (left 3473, right 3462) | Current steps, slope of the speed |
| Coulomb friction | 27 mA per wheel | Current needed to keep it turning |
| Current response | 63 % after 4.2 ms, CAN included | Command to measured q current |
| Top speed | About 138 rad/s (4.0 m/s at the tyre) | At the supply voltage limit |
| Torque constant $K_t$ | 0.064 N·m/A | From the back-EMF at top speed: $K_t = 1.5\,k_e$, $k_e = (V_{sup}\,d/\sqrt{3} - R\,i_q)/\omega_{top}$, with the maximum duty $d = 0.92$ and $R = 2.8$ Ω per phase |

## Shape and size

![Side view with dimensions](../images/robot-geometry.svg)

| Value | Size |
|---|---|
| Rings | Ellipse 140.4 mm wide × 156 mm tall (semi-axes 70.2 and 78 mm) |
| Axle to ring centre | 48 mm (ring centre above the axle) |
| Wheels | ⌀58 mm |
| IMU | 56.5 mm above the axle |
| Ring cut about the axle | ⌀66 mm |
| Flats | At 25° tilt, tangent to the tyre, 29 mm from the axle |
| Track width | 90 mm |
| Mass | 546 g with three 18650 cells |

### Ring geometry

The rings are ellipses with semi-axes $a = 70.2$ mm (along body x) and $b = 78$ mm (along z), centred $d_c = 48$ mm
above the axle. On the ellipse part, the ring centre rides at

$$h(\theta) = \sqrt{a^2 \sin^2\theta + b^2 \cos^2\theta}$$

above the floor: 78 mm on the ring ends (upright or upside down), 70.2 mm lying on its front or back. A ⌀66 mm
circle is cut out about the axle, and a flat on each side, tangent to the tyre at 25° tilt and 29 mm from the axle,
replaces the bottom of the ellipse. The wheels touch the floor while

$$d_c \cos\theta + r_w \ge h(\theta)$$

which holds for $|\theta| < \theta_c = 25°$. Past the flat the ring centre rises 1.7 mm (peak at 40.2°) before
falling to lying flat, so the robot settles either on flat and tyre at ±25° or on its front or back. Holding a pose
in between takes a steady torque of up to $m g \times 12.9$ mm.

The rings sit outboard of the wheels. Within 25° of upright the robot stands on its wheels; at 25° it rests on the
flat and the tyre together; beyond that it's on its rings, with the wheels in the air.

![Poses: on the wheels, on the flat, on the rings](../images/robot-poses.svg)

- **Wheel mode** (upright): an inverted pendulum on two wheels. This is what works today.
- **Ring mode** (Stage 9): the body rolls on the rings and the wheels in the air act as reaction wheels. It will
  hold poses on the rings, upside down included, and later roll from lying down back onto its wheels.

Until ring mode exists, reaching ring mode stops the motors.

## CAD

`cad/STEP Files` and `cad/STL Files` hold the parts, including the angle jig used for Stage 3. The full robot CAD
is being remade; inertia and centre of mass are estimates until then ([roadmap](../ROADMAP.md) H-2, W-1).
