# Roadmap and progress

The one place that says **what is done, what is next, and what is only an idea**. Written for people and for AI
assistants alike: every item has a stable ID, one status word from the list below, and a link to where the detail
lives. The technical spec for each stage is [implementation-plan.md §10](implementation-plan.md#10-stages).

Last updated: **2026-12-22**, firmware **0.10.0**.

![Stages 0 to 9 and where the project is](images/stages.svg)

## Contents

- [Status words](#status-words)
- [Where we are](#where-we-are)
- [Stages](#stages-s0s9)
- [Checks still to run](#checks-still-to-run-c)
- [Work to do](#work-to-do-w)
- [Hardware](#hardware-h)
- [Open decisions](#open-decisions-d)
- [Candidates not chosen yet](#candidates-not-chosen-yet-e)
- [Parked ideas](#parked-ideas-p)
- [Release history](#release-history)
- [How to update this file](#how-to-update-this-file)

## Status words

| Status | Meaning |
|---|---|
| **Done** | Built, and all its checks passed |
| **Accepted** | The user accepted it from use on the robot; some formal checks were skipped (listed under C) |
| **Checks open** | The code is in; its formal tests haven't been run |
| **In progress** | Being worked on now |
| **Next** | The agreed next step |
| **Not started** | Planned, nothing built |
| **Waiting** | Can't go on until something else exists (named in the row) |
| **Open** | A decision still to be made, with the default that holds until then |
| **Not chosen** | A possible feature (mostly from EBS-SBR); needs the user's yes before any work |
| **Chosen** | A candidate the user wants: the work is now a W item (named in the row) |
| **Covered** | A candidate that later work already does another way; nothing planned unless asked |
| **Partly covered** | Later work does part of it; the rest is still a candidate (said in the row) |
| **Parked** | An idea the user wants kept for later; not planned yet |

## Where we are

- The robot **balances and drives** on its wheels, from a phone, a PC or a handheld's gamepad, through its own web
  page. First balance was on **2026-12-12**.
- Everything so far ran on a **bench supply**. The battery isn't fitted yet.
- Stages **0–4, 7 and 8** are accepted. **5** (timing checks) and **6** (model and gains) are open. **9** (ring
  mode) hasn't started.
- The IMU breakout has a **loose connection** (H-1). It goes away with the controller PCB; if data drops out, the
  light goes bright red.
- **Asked for on 2026-12-22:** W-11 to W-22 (facing lights, driver lights, surfaces, ground detection, turning wobble,
  high-speed control, self-righting, tricks, collisions, motor sound, battery estimate).
- **Recommended next:** fit the battery after deciding E-1 and E-2 (what the controller does on a low battery,
  runaway cut-out), then run Stage 5's checks (C-1 to C-4).

## Stages (S0–S9)

| ID | Stage | Status | Date | Evidence and notes |
|---|---|---|---|---|
| S0 | Toolchain and bare board | **Done** | 2026-11-25 | PlatformIO pinned, LED, banner, native tests |
| S1 | Protoboard bring-up (SPI, CAN, no motors) | **Done** | 2026-11-25 | `imuid`, `canping`, `canloop` |
| S2 | IMU stream | **Done** | 2026-11-25 | 960 Hz, axes checked with IMU-Visualiser |
| S3 | Gravity filter (our own attitude estimate) | **Accepted** | 2026-12-17 | `test-results/stage3/`; jig error at ±90° 1.3° (C-6). [Explainer](gravity-filter.html) |
| S4 | MiniFOC link (CAN to both drivers) | **Accepted** | 2026-12-17 | Both drivers work on the robot; bus load not measured (C-7) |
| S5 | Real-time loop, timing | **Checks open** | — | Code in since 0.9.0; checks C-1 to C-4 need the battery |
| S6 | Measure and design (model, gains) | **In progress** | — | Spin test 2026-12-12, mass and track 2026-12-17, pitch LQR; see W-1 to W-4, W-10 |
| S7 | First balance on the wheels | **Accepted** | 2026-12-17 | First balance 2026-12-12; gains tuned by hand; no 5-minute recording (C-8) |
| S8 | Driving and heading hold | **Accepted** | 2026-12-17 | Works in use; numbers not measured (C-9) |
| S9 | Ring mode, then mode changes | **Not started** | — | Waiting on S6 (mass properties, D-1, D-2). W-5 to W-7; then self-righting and tricks, W-17 to W-19 |

What each stage measured so far:

- **S6, spin test (2026-12-12, wheels free, 11.39 V):** 3470 rad/s² per amp (left 3473, right 3462), friction
  27 mA, current at 63 % after 4.2 ms, top speed about 138 rad/s, K_t ≈ 0.064 N·m/A.
- **S6, weighed (2026-12-17):** 546 g with three 18650 cells; track width 90 mm.
- **S5, timing seen so far:** input-to-CAN latency typically 262–291 µs (target under 300 µs); the longest seen
  2.8–4.1 ms, which C-1 has to explain.

## Checks still to run (C)

The formal tests that were skipped or haven't been run. Test files for the page's **Automated tests** card are in
[tools/web-tests](../tools/web-tests/README.md).

| ID | Stage | Check | Status | Notes |
|---|---|---|---|---|
| C-1 | S5 | 10 minutes of cycle time and input-to-CAN latency (min, mean, max); 0 missed cycles | **Next** | `stage5-timing.json`. Explain the 2.8–4.1 ms maxima |
| C-2 | S5 | Gap monitor on CAN frame `0x010` for 10 min: Wi-Fi off, joined to a network, phone driving | **Next** | CAN Bench gap monitor; worst gap under 2 periods |
| C-3 | S5 | Saving settings is refused while balancing | **Next** | Built into `stage5-timing.json` |
| C-4 | S5 | Gyro spectrum with the motors spinning (frame resonances) | **Next** | Needs a test current on the stand |
| C-5 | S6 | Rest on the rings at several poses: does it creep, and which way (CoM offset ε) | **Not started** | Before ring mode |
| C-6 | S3 | Angle jig within 0.5° at every face | **Accepted** | 1.3° at ±90°; the user judged it close enough |
| C-7 | S4 | Bus load measured | **Not started** | Estimate 40–50 % stands |
| C-8 | S7 | 5 minutes hands-off, recovers from a push, recordings saved | **Not started** | Needs the battery |
| C-9 | S8 | Returns within 3 cm after a push; heading drift under 2°/min; under 10 % overshoot on a speed step | **Not started** | `stage8-driving.json` |

## Work to do (W)

| ID | What | Stage | Status | Notes |
|---|---|---|---|---|
| W-1 | Inertia and centre of mass from the remade CAD into `tools/model/robot.json` | S6 | **Waiting** | On H-2 (CAD) |
| W-2 | Full wheel-mode LQR: add the yaw model (heading gains are set by hand today), redo with W-1's mass properties, generate `GainTable.inc` | S6 | **In progress** | The 4-state pitch LQR and its margins are done (`tools/model/design.py`); the firmware defaults come from it, trimmed by hand |
| W-3 | Ring-mode model and gains, with the wheel-speed drift estimate | S6 | **Not started** | Needs W-1, C-5 |
| W-4 | User reviews the measured parameters, θ_c and the margin report | S6 | **Not started** | Stage 6 acceptance |
| W-5 | Ring-mode controller and `pose <deg>` (hold 180° for 5 min) | S9 | **Not started** | Needs W-3 |
| W-6 | Agree the wheels ↔ rings trajectory with the user | S9 | **Not started** | Before W-7 |
| W-7 | Mode changes, 10 of 10 each way | S9 | **Not started** | |
| W-8 | Remove the old page at `/old` | Page | **Open** | Ask first. Its only extras: Xbox Bluetooth pairing and self-righting, which this firmware doesn't have |
| W-9 | Robot card: real robot model | Page | **Waiting** | On H-2. Uses a stand-in body until then |
| W-10 | Feed-forward constants to today's model: N_θ 5.1e-3 → 4.9e-3, N_u 4.8e-3 → 3.9e-3 (`Balance.h`) | S6 | **Not started** | Set from the model before the robot was weighed (0.6 kg estimate, now 0.456 kg body) |
| W-11 | Show which way it's facing: different lights front and back, or left and right (red and green, like a boat), plus the robot card | Drivers, page | **Not started** | Asked 2026-12-22. Needs W-12 for the driver lights; a printed mark on the body when the CAD is redone |
| W-12 | Driver lights while driving: colour, effect or off, set from the page | Drivers, page | **Not started** | Asked 2026-12-22. BLDC-Driver has no LED command yet (only lights with notes): needs one (D-9). Faults and battery warnings must still show. Mockup first |
| W-13 | Drive over different surfaces (hard floor, carpet, rugs) and across the edges between them without jolting or falling | Control | **Not started** | Asked 2026-12-22. Record transitions first. Likely: an estimate of the extra drag (disturbance observer) or integral action on wheel speed; check the current limit isn't reached |
| W-14 | Ground detection: pause when picked up, resume when put back down | Control | **Not started** | Asked 2026-12-22. Lifted: the wheels speed up far faster per amp than on the ground (3470 rad/s² per A free), and the accelerometer sees the lift. Resume rules: D-8. Covers E-2's lifted wheel |
| W-15 | Fix the wobble when turning at higher speeds | Control | **Not started** | Asked 2026-12-22. Record it first. Suspects: the outer wheel hitting the current limit (the clamp then upsets balance: D-3), heading and pitch interacting, or the turn ramp |
| W-16 | Speed-dependent gains, or a better control scheme, for high speed | Control | **Not started** | Asked 2026-12-22. After W-15 and W-2 show what changes with speed; options: gains scheduled on speed from the LQR, integral action, a disturbance observer |
| W-17 | Self-righting from any pose (resting at 25°, lying at 90°, upside down), and by itself after a fall | S9 | **Not started** | Asked 2026-12-22 (E-10 chosen). Needs ring mode (W-5), mass properties (W-1). From 25° the wheels still touch, so a hard push of the wheels may lift it; from the rings, the wheels as reaction wheels |
| W-18 | Tricks: roll forwards and back on the rings, roll into a stop, roll into balancing upside down. Started by buttons or stick axes; a Tricks menu on the page with drawings and a description for each | S9, page | **Not started** | Asked 2026-12-22. Needs ring mode and mode changes (W-5–W-7). Each trick a planned set-point sequence through the safety gate. Mockup first |
| W-19 | More tricks: hold upside down, stand on a ring end, spin on the spot, rocking, a dance to music (W-21) | S9 | **Not started** | Asked 2026-12-22. List to grow |
| W-20 | Collision detection and crash recovery: back off after hitting a wall, self-right after a fall | Control | **Not started** | Asked 2026-12-22. A bump shows as the wheels stopping while the current rises, plus a jolt on the accelerometer; shares the drag estimate with W-13. Self-right: W-17 |
| W-21 | Motor sound: a start-up sound and MIDI playback | Drivers, page | **Not started** | Asked 2026-12-22. BLDC-Driver protocol 12 `CMD_SOUND` (branch `feature/sound`, firmware 1.13.0, which the drivers run): one note per driver, timed by the controller, on the d axis (no torque, so it can play while balancing); can light the LEDs with the notes. MIDI turned into a note list on the page, played by the robot. Spec §4.2 to update |
| W-22 | Better battery estimate; later the INA226 on the main supply | Power | **Not started** | Asked 2026-12-22. Now: correct the voltage for its sag under load (drivers' input current), a Li-ion discharge curve, counting charge. With H-4: the whole robot's current and energy, time left, a warning before the drivers stop (E-1) |
| W-23 | Tune profiles kept on the robot (Normal, Safe and your own; switch while balancing, gains blended over 0.5 s), lock, Tune settings dialog | Page, firmware | **Checks open** | Asked 2026-12-22; 0.9.15. Unit tests and page tests pass on the simulated robot; to try on the robot: switching while it balances, and the first start making Normal from the saved settings |
| W-24 | Clearer IMU Zero dialog: live checks (paused, resting on its ring, still), a 3 s count on the drawing, offsets before and after, why it failed with Try again | Page | **Checks open** | Asked 2026-12-22; 0.9.16. Page tests pass on the simulated robot; to try on the robot: the resting check (15° or more) and a failure said in the dialog |
| W-25 | Several people at once: owner (with the owner password), driver, tuner, watching; asking and allowing; take control when the owner has gone; 8 devices | Page, firmware | **Checks open** | From P-1, asked 2026-12-22 (protocol change agreed); 0.10.0, branch `multi-user`. Unit tests (13) and page tests pass on the simulated robot; to try on the robot: two phones and a PC together, the first start asking for a password, `owner reset` over USB |

## Hardware (H)

| ID | What | Status | Notes |
|---|---|---|---|
| H-1 | Controller PCB (replaces the protoboard) | **Not started** | Fixes the intermittent IMU connection |
| H-2 | Finished CAD of the robot | **In progress** | The user is remaking it; needed for W-1 and W-9 |
| H-3 | Battery fitted (3S 18650) | **Next** | After E-1 and E-2 are decided |
| H-4 | INA226 battery monitor on I²C (GPIO50/51) | **Open** | See D-5 |

## Open decisions (D)

From [implementation-plan.md §12](implementation-plan.md#12-open-decisions-ask-before-the-stage-that-needs-them).
The default holds until the user decides.

| ID | Decision | Default until decided | Needed before |
|---|---|---|---|
| D-1 | CoM offset ε from the ring centre | About 0 by design; checked by C-5 | Ring mode |
| D-2 | Mass properties: from weighed parts and estimates, or measured from the remade CAD | Estimates | Tuning ring mode |
| D-3 | Saturation priority at the current limit | Plain clamp on each wheel | W-15 (may be the cause) |
| D-4 | Second CAN bus | Unused; GPIO47/49 kept free | Any CAN accessory |
| D-5 | Battery monitor (INA226) | Not fitted, not coded | When it's added |
| D-6 | Auto-tuning on the Tune tab | Not designed; agree the method first | When asked |
| D-7 | Robot values (wheel size, track, mass) set from the page | Fixed in the firmware | When asked |
| D-8 | Resuming by itself when put down (W-14): allowed, and when | Off. If on: only shortly after a pause by lifting, upright and still, like starting by hand | W-14 |
| D-9 | An LED command in the BLDC-Driver protocol (W-11, W-12) | None; the lights show the drivers' status | W-12 |

## Candidates not chosen yet (E)

Features EBS-SBR has, listed in [implementation-plan.md §11](implementation-plan.md#11-not-in-scope-unless-the-user-agrees).
None is built without a yes.

| ID | Feature | Status | Notes |
|---|---|---|---|
| E-1 | Battery low-voltage cutoff | **Partly covered** | The drivers refuse to start on a low battery and flag an empty one (lights; page). The controller only reports it: no controlled stop or warning while balancing. Recommended before the battery goes in; a better estimate is W-22 |
| E-2 | Runaway and lifted-wheel cut-outs | **Chosen** | Lifted wheel: W-14; bumps: W-20. A runaway cut-out (wheels spinning up while it can't recover) is still recommended before the battery goes in |
| E-3 | Bluetooth Xbox controller on the robot | **Covered** | Gamepads work through the page (paired to the phone, handheld or PC), with bindings, profiles and curves. NimBLE-Arduino 2.5.2 doesn't build on IDF 6.1 anyway |
| E-4 | OLED display | **Not chosen** | |
| E-5 | CAN modules protocol (`0x200+m` drive requests, `0x180`/`0x181` state) | **Not chosen** | |
| E-6 | Automatic motor start with retries | **Partly covered** | The drivers start by themselves at power-on; if one gives up, **Start motors** on the page retries by hand. No automatic retries |
| E-7 | Gyro check at boot | **Covered** | **Zero IMU** saves the gyro offset, and the filter keeps learning it (except heading) |
| E-8 | Learned balance-angle trim | **Not chosen** | Balance angle is set by hand on the Tune tab |
| E-9 | Balance priority at the current limit | **Not chosen** | The same question as D-3 |
| E-10 | Automatic self-righting | **Chosen** | W-17 |
| E-11 | Boot timing log and device log | **Partly covered** | The device log is the Log tab. No boot timing log |
| E-12 | Buzzer and button | **Partly covered** | BOOT pauses it and resets Wi-Fi (5 s). The motors can be the buzzer: W-21 |
| E-13 | EBS-SBR's Python tuning tools | **Covered** | The Tune tab (live charts, gains with drawings), recording every cycle, automated tests, `tools/telemetry.py`, `tools/model/design.py` |
| E-14 | Driver configuration from the controller | **Covered** | The Drivers tab sets both drivers over CAN through the controller, and updates their firmware |

Already chosen from that list: the Wi-Fi network and web page, OTA updates, joining another network, recording every
control cycle and automated tests, and the settings registry (help for each setting, export and import, on the Tune tab).

## Parked ideas (P)

Ideas the user wants kept. Not planned; each needs the user's go-ahead.

| ID | Idea | Notes |
|---|---|---|
| P-1 | Several people at once: one owner, one driver, others watching | Taken up as W-25 (2026-12-22) |
| P-2 | Gamepad extras: adaptive triggers, touchpad, speakers, lights, rumble patterns, mic mute | |
| P-3 | Drive by tilting a motion controller or the phone | |
| P-4 | Square stick corners (full speed at the diagonals) | Offered, not asked for |
| P-5 | Separate curves for each side of a stick | Offered, not asked for |
| P-6 | Recheck Rumble, and Retroid A/B X/Y order, in a browser other than Firefox | Firefox on Android has no vibration |

## Release history

One version per commit; the full list is `git log`. Dates are when the version was committed.

| Version | Date | What changed |
|---|---|---|
| 0.10.0 | 2026-12-22 | Several people at once (W-25): owner, driving, tuning and watching roles enforced by the robot; owner password (set by the first device, cleared with `owner reset` over USB) and remembered devices; asking and allowing; view-only cards and dialogs; up to 8 devices (its own network takes 8 too) |
| 0.9.16 | 2026-12-22 | IMU Zero dialog (W-24): live checks (paused, resting on its ring, still), a 3 s count, the gyro offsets before and after, and why it failed with Try again |
| 0.9.15 | 2026-12-22 | Tune profiles on the robot (W-23): Normal and Safe, Save as, rename, copy, delete, lock, gains blended on a switch; Tune settings dialog; a slider change after Revert is no longer lost |
| 0.9.14 | 2026-12-18 | A trigger's false full press (reported twice) no longer drives |
| 0.9.13 | 2026-12-18 | Controller profiles cover buttons, axes and curves; curves with points |
| 0.9.12 | 2026-12-18 | Curves and profiles per controller, triggers included |
| 0.9.11 | 2026-12-18 | Wi-Fi drops no longer hold up the page; faster page loading |
| 0.9.10 | 2026-12-18 | Robot card on Drive (2D and 3D) |
| 0.9.9 | 2026-12-18 | Live controller card |
| 0.9.7–0.9.8 | 2026-12-18 | Controller dialog: bindings, deadzones, drawings |
| 0.9.6 | 2026-12-18 | Pause covers the controls; Wi-Fi sign-in hands over to the browser |
| 0.9.5 | 2026-12-18 | Pinned controls |
| 0.9.4 | 2026-12-17 | Tune drawings; dependency backups |
| 0.9.3 | 2026-12-17 | Every tab, Wi-Fi joining, themes, drive settings |
| 0.9.2 | 2026-12-17 | Control tab |
| 0.9.1 | 2026-12-17 | New Svelte page at `/`, old page at `/old` |
| 0.9.0 | 2026-12-17 | Recording of every control cycle, timing counters, automated tests |
| 0.8.x | 2026-12-12 | First balance: MiniFOC link, safety gate, balance controller, driving; Drivers and Info tabs; driver settings and firmware over Wi-Fi |
| — | 2026-12-10 | Ring geometry corrected to an ellipse with flats |
| — | 2026-11-25 | Project start: spec, Stages 0–3 |

## How to update this file

For whoever changes the project, person or AI:

1. **When a stage or item changes status**, change its row here in the same commit, with the date. Keep IDs stable:
   never renumber, and add new items at the end of their table with the next number.
2. **When a stage is accepted**, also update the *Current stage* line in [CLAUDE.md](../CLAUDE.md) and the stage's
   note in [implementation-plan.md §10](implementation-plan.md#10-stages).
3. **When a version is committed**, add a row to the release history.
4. **When the user parks an idea or decides a D or E item**, move it: a decided D item gets its answer in the spec
   §12 and its status here; a chosen E item becomes a W item.
5. Update *Last updated* and *Where we are* at the top, and redraw [images/stages.svg](images/stages.svg) if a stage
   changed.
