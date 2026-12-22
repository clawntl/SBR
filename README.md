# SBR Mk2: a balancing robot with rings

![Firmware 0.9.14](https://img.shields.io/badge/firmware-0.9.14-0969da)
![Status: balances and drives](https://img.shields.io/badge/status-balances%20and%20drives-1a7f37)
![ESP32-S31](https://img.shields.io/badge/ESP32--S31-RISC--V%20320%20MHz-57606a)
![Control loop 960 Hz](https://img.shields.io/badge/control%20loop-960%20Hz-8250df)
![Licence AGPL-3.0](https://img.shields.io/badge/licence-AGPL--3.0-bc4c00)

A two-wheeled self-balancing robot about 16 cm tall, wrapped in two elliptical rings. On its wheels it
balances like any inverted pendulum. Knocked over, it lands on its rings instead of its face, and the plan is for it
to roll on them, hold itself upside down using its wheels as reaction wheels, and stand itself back up.

It runs its own attitude estimator and an LQR balance controller at 960 Hz on an ESP32-S31. Its brushless motors
are driven over CAN, and it serves its own web page: drive it from a phone, a PC or a handheld's gamepad over its
Wi-Fi, with nothing to install.

<p align="center">
  <img src="docs/images/page-robot-3d.webp" alt="The robot card in 3D: the robot in its present pose" width="49%">
  <img src="docs/images/page-robot-2d.webp" alt="The robot card in 2D: side, back and top views" width="49%">
</p>

## Why rings?

![The robot upright, on its flat, lying on its front and upside down](docs/images/robot-poses.svg)

A normal balancing robot that falls over stays fallen over. The rings change that.

- **Within 25° of upright** it stands on its wheels: an inverted pendulum, balanced by the wheels. That works today.
- **At 25°** it rests on a flat on each ring and the tyre together, so a fall ends gently.
- **Beyond that** it rolls on the rings with the wheels in the air. Spinning the wheels then twists the body the
  other way (reaction wheels), so it can hold a pose on its rings, even upside down, and roll back up onto its
  wheels. That's Stage 9.

The ring centre sits almost exactly at the centre of mass, so on its rings the robot is close to neutral. Little
torque holds it anywhere in between: at most $m g \times 12.9$ mm.

## In numbers

| | |
|---|---|
| Control loop | **960 Hz**, one cycle per IMU sample, alone on its own CPU core |
| IMU interrupt to motor command | **≈ 280 µs** (target under 300 µs) |
| Falls over, if left alone | in **69 ms** (time constant of the unstable pole) |
| Balance controller | LQR on a 4-state model, plus heading hold and feed-forward |
| Attitude | Own gravity filter: no angles inside, works upside down |
| Mass | **546 g** with three 18650 cells |
| Size | Rings 140 × 156 mm, wheels ⌀58 mm, track 90 mm |
| Motors | 2 × GM3506 gimbal motors, field-oriented control at 15 kHz, 0.8 A (up to 2 A) |
| Top speed | 0.95 m/s set (the motors reach about 4 m/s unloaded) |
| Bus | CAN 1 Mbit/s, about 3000 frames a second |

## How it balances

![The balance loop: reference generator, gains, mix and limit, safety gate, robot, sensors, estimator](docs/images/lqr-loop.svg)

The stick never sets a motor current. It sets a target speed and turn rate. The robot ramps them, works out how far
it must lean to accelerate, and the LQR follows. So it leans *before* it speeds up, and when you let go it stops and
holds its place. Every current passes one safety gate that forces 0 A if anything is wrong.

The full maths (model, matrices, Riccati equation, gains and margins, the filter's equations) is in
**[How it works](docs/guide/how-it-works.md)**.

## The web page

![The robot's web page on a PC: drive pad, robot card and controller card](docs/images/page-drive-desktop.webp)

| Phone upright | Phone on its side | Retroid Pocket G2 |
|---|---|---|
| ![Phone upright](docs/images/page-drive-phone.webp) | ![Phone on its side](docs/images/page-drive-landscape.webp) | ![Retroid](docs/images/page-drive-gamepad.webp) |

- **Drive** with one stick, two sliders or tank controls, or any gamepad. Buttons, sticks and response curves can
  be set per controller, with profiles.
- **Tune** live: gains with drawings of what each does, charts, recording of every control cycle.
- **Drivers**: both motor drivers' settings, calibration and a motor test, over CAN.
- **Updates** over Wi-Fi, for the controller and both motor drivers. If new firmware doesn't run, it rolls back.

![Tune tab](docs/images/page-tune.webp)

## Inside

![The parts and how they connect](docs/images/system.svg)

| Part | Job |
|---|---|
| Waveshare ESP32-S31-Zero | Controller: estimator, balance, Wi-Fi, web page |
| LSM6DSV16X | IMU, high on the body, read at 960 Hz over SPI |
| 2 × MiniFOC Mk2 on CAN | Motor drivers running [BLDC-Driver](https://github.com/clawntl/BLDC-Driver) |
| 2 × GM3506 | Direct-drive gimbal motors |
| 3S 18650 | Battery (a bench supply so far) |

![Side view with dimensions](docs/images/robot-geometry.svg)

## Where it is

![Stages 0 to 9 and where the project is](docs/images/stages.svg)

First balance was on 2026-12-12. It balances, drives and holds its heading. Next up:

1. Decide what the controller does on a low battery and a runaway, then fit the battery.
2. Stage 5: timing checks over 10 minutes, with Wi-Fi busy.
3. Stage 6: measured mass properties from the remade CAD, and the full model.
4. Stage 9: ring mode, then rolling between wheels and rings.

Everything, with IDs and dates: **[docs/ROADMAP.md](docs/ROADMAP.md)**.

## Quick start

1. **Power it.** The light cycles colours while the motors are off.
2. **Join its Wi-Fi**: `SBR-XXXX`, password `robotrobot`. Your phone offers to sign in: that opens the page, or go
   to `http://192.168.4.1`.
3. **Press Resume**, then hold the robot upright. It takes over when it's level and still (light white).
4. **Drive.** Let go and it stops. **Pause** (or BOOT on the controller) sets the motors to 0 A.

> **Safety.** The wheels can spin fast and it falls when the motors stop. Test new firmware or settings on a stand
> with the wheels off the ground, keep a hand near Pause, and don't leave it running unattended.

More: [Getting started](docs/guide/getting-started.md).

## Documentation

| Guide | For |
|---|---|
| [Getting started](docs/guide/getting-started.md) | First power-up, Wi-Fi, lights, balancing, what to do after a fall |
| [The web page](docs/guide/web-page.md) | Every tab, driving layouts, gamepads and curves |
| [Hardware](docs/guide/hardware.md) | Parts, power, pins, IMU set-up, CAN frames, motors, ring geometry |
| [How it works](docs/guide/how-it-works.md) | Tasks, timing, the gravity filter, the model and LQR, safety gate, settings |
| [Development](docs/guide/development.md) | Building, flashing, tests, the simulated robot, the docs' pictures |
| [Roadmap](docs/ROADMAP.md) | Progress, plan, open decisions, ideas, release history |
| [Implementation plan](docs/implementation-plan.md) | The full technical spec |

## Repository

```
firmware/   ESP32 firmware (PlatformIO, Arduino 4.0 on ESP-IDF 6.1)
web/        the web page (Svelte 5, TypeScript), built into the firmware
tools/      robot model and LQR design, telemetry, test files, dependency backups, diagrams
docs/       guides, roadmap, spec, images
cad/        STEP and STL files
```

## Related projects

- [clawntl/BLDC-Driver](https://github.com/clawntl/BLDC-Driver): the MiniFOC motor driver firmware and CAN protocol.
- [clawntl/can-bench](https://github.com/clawntl/can-bench): CAN terminal and test sequences used on the bench.
- [clawntl/IMU-Visualiser](https://github.com/clawntl/IMU-Visualiser): live 3D view of the IMU, for axis checks.
- [engbuildspace/EBS-SBR](https://github.com/engbuildspace/EBS-SBR): the sister project this one started from.

## Licence

[AGPL-3.0](LICENSE). Vendored code keeps its own licence (ST's LSM6DSV16X driver: BSD-3; OpenController drawings:
MIT).
