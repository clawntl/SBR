# CLAUDE.md

Controller firmware for a two-wheeled balancing robot with rings (sister project to EBS-SBR): Waveshare ESP32-S31-Zero, LSM6DSV16X IMU, two MiniFOC Mk2 drivers on CAN, Arduino 4.0 on PlatformIO.

**Read `docs/implementation-plan.md` before doing anything.** It is the spec: pins, protocols, estimator, controller, task rules, and the staged plan with tests and acceptance checks.

## Rules

- Work one stage at a time (spec §10). At the start of a stage, check the hardware for it exists (spec §10, "Hardware needed at each stage"). At the end, run the stage's tests, report against its acceptance checks, and stop for the user to confirm.
- Don't add features the spec doesn't ask for, and don't copy EBS-SBR features (spec §11) without asking.
- Ask before changing pins, CAN IDs, the protocol, dependencies, or anything listed as decided (spec §1.3). If a stage needs an open decision (spec §12), ask.
- Every motor current goes through the safety gate. Never write code that can drive the motors outside the stage that introduces it.
- Pin every version (platform, libraries, vendored code).
- Always target the latest [clawntl/BLDC-Driver](https://github.com/clawntl/BLDC-Driver). At the start of each stage and before writing CAN or driver code, check it for changes (CAN protocol version, frames, `docs/can-protocol.md`, `docs/boards/minifoc_mk2.md`, firmware version). Update spec §4 and the code to match without asking, and report what changed. Still ask if a change would alter a decided item (spec §1.3), the pin map or the motor-safety rules.

## Current stage

First balance 2026-12-12 (no battery fitted, on the bench supply; gains tuned by the user on the robot). Stages 4 to 8 were written together at the user's request, so none is formally accepted: still open are the Stage 3 jig errors at ±90° (about 1.3°), Stage 4/5 tests (unplug a driver, CAN Bench, 10 min timing), the 5 min hands-off run (Stage 7), and all driving tests (Stage 8, only simulated so far). The IMU had an intermittent connection that day: if data drops out, the LED goes bright red; check it before changing code. The web page is temporary.

Update this line when a stage is accepted.
