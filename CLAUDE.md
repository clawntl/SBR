# CLAUDE.md

Controller firmware for a two-wheeled balancing robot with rings (sister project to EBS-SBR): Waveshare ESP32-S31-Zero, LSM6DSV16X IMU, two MiniFOC Mk2 drivers on CAN, Arduino 4.0 on PlatformIO.

**Read `docs/implementation-plan.md` before doing anything.** It is the spec: pins, protocols, estimator, controller, task rules, and the staged plan with tests and acceptance checks.

## Rules

- Work one stage at a time (spec §10). At the start of a stage, check the hardware for it exists (spec §10, "Hardware needed at each stage"). At the end, run the stage's tests, report against its acceptance checks, and stop for the user to confirm.
- Don't add features the spec doesn't ask for, and don't copy EBS-SBR features (spec §11) without asking.
- Ask before changing pins, CAN IDs, the protocol, dependencies, or anything listed as decided (spec §1.3). If a stage needs an open decision (spec §12), ask.
- Every motor current goes through the safety gate. Never write code that can drive the motors outside the stage that introduces it.
- Pin every version (platform, libraries, vendored code). After changing a pin, run `python tools/deps.py backup` (backups of all outside code, on the NAS outside both projects; spec §3).
- Web page: show the user new UI elements and layout changes before building them into the page (user, 2026-12-17). Make a mockup in `web/mockup/` and point the user to the device preview (VS Code task **Web page: device preview**, or `http://localhost:5173/devices?url=/mockup/`: Pixel 6 both ways, Retroid, PC 16:9 and 21:9), then build it only once they agree. Keep the mockup level with the page: before showing a change, bring the rest of the mockup up to date with what the page does now (user, 2026-12-17). The page must work on a Pixel 6 upright and on its side, on a Retroid Pocket G2 (with its gamepad), and on a PC. Sub-menus open as a popup dialog (`web/src/lib/ui/Modal.svelte`, like the drive settings), not a pop-down menu (user, 2026-12-17). Cards side by side end level at the bottom, on every layout: adjust the layout (which cards share a column, which one grows) so it looks natural (user, 2026-12-17; `.grid2` in `web/src/app.css` does it for two columns). No subtitles or descriptions that only repeat what a title, control or drawing already shows ("apply at once", "kept on this device"). Add one only when it's needed: a safety point, a consequence, or a fact needed to act correctly. Then keep it short and clear, with a capital letter at the start and a full stop after a full sentence (user, 2026-12-17).
- Always target the latest [clawntl/BLDC-Driver](https://github.com/clawntl/BLDC-Driver). At the start of each stage and before writing CAN or driver code, check it for changes (CAN protocol version, frames, `docs/can-protocol.md`, `docs/boards/minifoc_mk2.md`, firmware version). Update spec §4 and the code to match without asking, and report what changed. Still ask if a change would alter a decided item (spec §1.3), the pin map or the motor-safety rules.

## Current stage

Stages 0–4, 7 and 8 accepted (3, 4, 7 and 8 by the user on use, 2026-12-17, without some of the formal checks: see spec §10). Open: Stage 5 (timing checks) and Stage 6 (mass and track width weighed and measured 2026-12-17; inertia and CoM still estimates until the CAD is remade; needed for Stage 9). First balance 2026-12-12 on the bench supply, no battery fitted; gains tuned by the user on the robot. The page's Drivers tab, motor test, driver firmware over CAN, OTA and the phone and Retroid layouts were tested on the robot by the user (2026-12-17). The IMU had an intermittent connection that day: if data drops out, the LED goes bright red; check it before changing code. The web page is being rewritten in Svelte as the permanent one (`web/`, branch `svelte-page`); it is at `/`, and the old page (`firmware/data/index.html`) is at `/old` until the new one does everything (user, 2026-12-17). Building the firmware needs Node (`web/.node-version`).

Update this line when a stage is accepted.
