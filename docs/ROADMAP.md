# Roadmap and progress

The one place that says **what is done, what is next, and what is only an idea**. Written for people and for AI
assistants alike: every item has a stable ID, one status word from the list below, and a link to where the detail
lives. The technical spec for each stage is [implementation-plan.md §10](implementation-plan.md#10-stages).

Last updated: **2026-12-23**, firmware **0.18.0**.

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
- The first runs were on a bench supply; it now runs on its **battery** (3S 18650; user, 2026-12-22).
- Stages **0–5, 7 and 8** are done. **6** (model and gains) is open. **9** (ring mode) hasn't started.
- The **ESP32-S31's plug-in header makes bad contact** (H-1, found 2026-12-23): the IMU, and once the CAN bus, drop out
  after a knock or a touch and the light goes bright red. It stays until the controller PCB (user).
- **Asked for on 2026-12-22:** W-11 to W-22 (facing lights, driver lights, surfaces, ground detection, turning wobble,
  high-speed control, self-righting, tricks, collisions, motor sound, battery estimate).
- **Recommended next:** on 0.18.0 the heading stays straight, but the carpet moves the robot about 3 % sideways (W-13). It is the floor, confirmed by
  driving the test both ways round ([guide](guide/driving-tests.md#3-heading-headingjson)); seeing it needs a sensor (P-12). All tests fit the user's 1.7 × 2.2 m of carpet, where every run so far was.
  The user is working on the controller PCB (H-1) and the CAD (H-2). Stage 6's inertia and centre of mass (needed for
  Stage 9) wait on the CAD.

## Stages (S0–S9)

| ID | Stage | Status | Date | Evidence and notes |
|---|---|---|---|---|
| S0 | Toolchain and bare board | **Done** | 2026-11-25 | PlatformIO pinned, LED, banner, native tests |
| S1 | Protoboard bring-up (SPI, CAN, no motors) | **Done** | 2026-11-25 | `imuid`, `canping`, `canloop` |
| S2 | IMU stream | **Done** | 2026-11-25 | 960 Hz, axes checked with IMU-Visualiser |
| S3 | Gravity filter (our own attitude estimate) | **Done** | 2026-12-22 | Accepted 2026-12-17. Jig check: worst error 0.26° (C-6); swing test: 0.71° gentle, 0.69° brisk (C-10). `test-results/stage3/`. [Explainer](gravity-filter.md) |
| S4 | MiniFOC link (CAN to both drivers) | **Done** | 2026-12-22 | Both drivers work on the robot (accepted 2026-12-17); bus load measured 2026-12-22, 32–39 % (C-7) |
| S5 | Real-time loop, timing | **Done** | 2026-12-22 | Code in since 0.9.0; checks run 2026-12-22 on 0.11.0 to 0.12.1: C-2, C-3 and C-4 done, C-1 done (10 minutes on 0.12.1: no missed cycles, latency 151 µs mean, 248 µs worst) ([guide](guide/stage5-checks.md), `tools/stage5_report.py`, `test-results/stage5/`) |
| S6 | Measure and design (model, gains) | **In progress** | — | Spin test 2026-12-12, mass and track 2026-12-17, pitch LQR; see W-1 to W-4, W-10 |
| S7 | First balance on the wheels | **Done** | 2026-12-23 | First balance 2026-12-12; accepted 2026-12-17; 5 minutes hands off and pushes 2026-12-22 (C-8) |
| S8 | Driving and heading hold | **Done** | 2026-12-23 | Accepted 2026-12-17; checks passed 2026-12-23 on 0.14.0 (C-9): pushes rest within 1.8 cm, speed steps 3 % and 1 % over; heading drift +0.97°/min (2026-12-22). `test-results/stage8/` |
| S9 | Ring mode, then mode changes | **Not started** | — | Waiting on S6 (mass properties, D-1, D-2). W-5 to W-7; then self-righting and tricks, W-17 to W-19 |

What each stage measured so far:

- **S6, spin test (2026-12-12, wheels free, 11.39 V):** 3470 rad/s² per amp (left 3473, right 3462), friction
  27 mA, current at 63 % after 4.2 ms, top speed about 138 rad/s, K_t ≈ 0.064 N·m/A.
- **S6, weighed (2026-12-17):** 546 g with three 18650 cells; track width 90 mm.
- **S5, timing (2026-12-22, 0.11.0, balancing on the floor, 10 min):** cycle 294–661 µs (mean 348 µs, every cycle
  for 60 s while recording) of the 1042 µs period; input-to-CAN latency 299–685 µs (mean 355 µs, 99 % under 543 µs)
  while recording. Without recording (0.12.0, every cycle for 60 s): **mean 303 µs balancing, 280 µs paused; worst
  572 µs and 533 µs**. Where it goes, balancing (mean / worst µs): IMU FIFO reads on SPI 102 / 264, estimator
  88 / 307 (two gravity filters run, one only for Stage 3's tests), controller and send 59 / 231, CAN in 27 / 181,
  other 19 / 157, INT1 to the task running 9 / 82. The latency in each telemetry message (`tm.lat`) reads about
  90 µs high: one cycle per message, and every one of them over the every-cycle mean. **0.12.1** (the cycle's code
  in internal RAM, D-10), balancing on battery, 60 s: **mean 152 µs, 151 µs paused**; mean / worst µs: SPI 62 / 94,
  estimator 30 / 92, controller and send 32 / 97, CAN in 13 / 66, other 6 / 59, wake-up 8 / 43; in the telemetry
  messages 151–239 µs; no timeouts, overruns, late reads or send failures. The 2.8–4.1 ms maxima seen before didn't come back: the 10-minute maximum was 685 µs. The IMU's clock runs
  0.25 % fast (962 samples per second). Longest gap between current frames 1410 µs (limit 2083 µs). Gyro spectrum
  (C-4): no sharp peak from 0 to 480 Hz, still or driving; the noise floor is 0.01–0.03 °/s/√Hz above 120 Hz.

## Checks still to run (C)

The formal tests that were skipped or haven't been run. Test files for the page's **Automated tests** card are in
[tools/web-tests](../tools/web-tests/README.md).

| ID | Stage | Check | Status | Notes |
|---|---|---|---|---|
| C-1 | S5 | 10 minutes of cycle time and input-to-CAN latency (min, mean, max); 0 missed cycles | **Done** | Run 2026-12-22 (`stage5-timing.json`): numbers under *What each stage measured*. 2 missed cycles, both the IMU dropping out for about 0.1 s (H-1); no overruns, late reads, SPI errors or send failures. Latency mean 355 µs, max 685 µs while recording every cycle. The old 2.8–4.1 ms maxima didn't come back. `stage5-latency.json` on 0.12.0 (2026-12-22): mean 303 µs balancing, 280 µs paused, worst 572 µs; no missed cycles in its 90 s. Breakdown under *What each stage measured*. The leaner 0.12.0 (D-10): 337 µs balancing, 324 µs paused, worst 630 µs, no missed cycles. 0.12.1 (code in internal RAM, D-10): **152 µs mean balancing** on battery (`report-20261222-round4.txt`), no missed cycles in 90 s; under the target. 10-minute run on 0.12.1 (2026-12-22, `report-20261222-round5.txt`): **no missed cycles** (577 065 wake-ups, 0 timeouts, overruns or late reads); latency 137–245 µs in telemetry, every cycle for 60 s 135–233 µs (mean 151 µs); longest gap between current frames 1138 µs (limit 2083 µs). Pass |
| C-2 | S5 | Gap monitor on CAN frame `0x010` for 10 min: Wi-Fi off, joined to a network, phone driving | **Done** | 2026-12-22: longest gap 1334 µs with no Wi-Fi traffic (183 s), 1392 µs joined and pinged (180 s), 1354 µs driving with the network gone (181 s, `stage5-wifi-driving.json` on 0.12.0; the first try stopped after 36 s when the IMU dropped out); none over 1.5 periods, all under the 2083 µs limit. `stage5-wifi.json`: no Wi-Fi traffic, joined and pinged, driven while the joined network is gone (3 min each); the robot's own gap counter, CAN Bench's gap monitor alongside if the CANable is on. Worst gap under 2 periods. The robot's own network can't be turned off, so "Wi-Fi off" is the page going offline for 3 min (the first try, 2026-12-22, had the user turn the phone's Wi-Fi off: the page then read old data and went on without them) |
| C-3 | S5 | Saving settings is refused while balancing | **Done** | 2026-12-22: the robot answered "Pause first" (`stage5-timing.json`) |
| C-4 | S5 | Gyro spectrum with the motors spinning (frame resonances) | **Done** | 2026-12-22, on the floor, wheels up to 32 rad/s: no sharp peak from 0 to 480 Hz, and no peak that follows the wheel speed; a small bump near 210 Hz in pitch rate while driving, 0.05 °/s/√Hz. `stage5-spectrum.json`: on the floor, standing, driving at three speeds up to 0.8 m/s and spinning, every cycle recorded (no stand, user 2026-12-22; the spec's test currents need one: `stage5-spectrum-stand.json` for later). The report separates peaks that follow the wheel speed from fixed ones |
| C-5 | S6 | Rest on the rings at several poses: does it creep, and which way (CoM offset ε) | **Not started** | Before ring mode |
| C-6 | S3 | Angle jig within 0.5° at every face | **Done** | 2026-12-22 on 0.13.0, after the calibration (W-29): all 11 faces pass, **worst error 0.26°** (`test-results/stage3/2026-12-22_231502.md`). Was 1.4° on 2026-12-12 |
| C-7 | S4 | Bus load measured | **Done** | 2026-12-22, CAN Bench (`tools/can-bench/bus-load.toml`), balancing on battery: 2911 frames/s (962 currents, 964 + 965 velocity, 20 status), **32.3 % of the bus, 39.3 % with worst-case stuff bits**, no bus errors; idle on USB the same. The estimate was 40–50 %. `test-results/stage4/` |
| C-8 | S7 | 5 minutes hands-off, recovers from a push, recordings saved | **Done** | Counted as passed by the user 2026-12-23. Run 2026-12-22 on 0.13.0 (`test-results/stage7/report-20261222.txt`): 300 s hands off without a break, −1.3 to +0.6 cm, heading drift −0.76°/min: pass. Both light pushes and the firm push forward caught, all six recordings saved: pass. The firm push back tripped the 25° tilt cut-out with both motors at the 0.8 A limit: harder than the motors can catch, not a fault |
| C-9 | S8 | Returns within 3 cm after a push; heading drift under 2°/min; under 10 % overshoot on a speed step | **Done** 2026-12-23 | **Passed on 0.14.0** (`report-20261223-0.14.0.txt`): four pushes rest +1.8, −0.3, +1.3 and −0.5 cm off, still again in 1.7 s; speed steps to 0.5 m/s +3 % forwards, +1 % back; drift +0.97°/min from the 2026-12-22 run. Before that: run 2026-12-22 on 0.12.0 (`test-results/stage8/`): push forward back within 0.5 cm (peak 9.5 cm, settled in 2.8 s): pass. Heading drift −1.2°/min over 5 min: pass. Speed step to 0.5 m/s overshoots 22 % forward, 16 % back: **fail**. Spins reach 188°/s for 180°/s. Push back not measured (its recording was a copy of the first: fixed in 0.12.0). Second run 2026-12-22 (`report-20261222-run2.txt`): all steps ok, the connection stayed up through every download. Push forward back within 1.1 cm (peak 14.3 cm, 2.1 s): pass. Push back (from telemetry: the push came before Continue) stopped 7.2 cm short and stayed: **fail**; standing still it holds 0.1–0.15 A against a steady load (floor slope, cable or friction), resting where the position gain balances it, so it's tuning or the floor, not a fault. Speed steps +22 % / +15 %: **fail** (tuning). Heading drift +0.97°/min: pass. Next run: `stage8-driving.json` as changed 2026-12-22 (pushes facing both ways, to tell the floor from the tuning; the drift is now in `stage7-balance.json`), numbers from `tools/balance_report.py`, [guide](guide/stage7-8-checks.md) Third run 2026-12-23 on 0.13.0, facing both ways (`report-20261223.txt`): pushes forward rest +1.7 and +2.1 cm off: pass; pushes back −5.5 and −5.4 cm: **fail**; speed steps +24 % and +15 %: **fail**. The rest is static friction plus a Balance angle about 0.35° low, not the floor. In simulation Position gain 0.12 with Balance angle 0.35° fixes the rest: the defaults since 0.13.2 (user, 2026-12-23), to be checked on the robot. The overshoot: the speed curve (W-30, 0.14.0). The check measures until the robot is told to brake (its target lean turns back) and reports the surge as it leans back on its own. 0.14.0's first version split them where the target speed came down, which the curve makes later than the braking, so it counted the surge (+23 % / +20 %) as overshoot; corrected 2026-12-23. Measured this way the earlier runs still fail (+15 to +24 %) |
| C-10 | S3 | Swing test: wheels held, body swung by hand; peak tilt error at most 1° and below the IMU's own (SFLP) | **Done** | 2026-12-22, over USB, 15 s each. Gentle (about 1 Hz, `2026-12-22_232853.md`): **0.71°**, against 1.79° without the lever-arm correction and 2.54° for SFLP. Brisk (2.75 Hz, ±24°, one wheel held, `2026-12-22_233149.md`): **0.69°**, against 4.59° and 4.53°. A first brisk run read 3.68° and isn't counted: the IMU dropped out in that session (494 bad tags, an overrun: H-1), which spoils the gyro reference |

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
| W-8 | Remove the old page at `/old` | Page | **Done** | 2026-12-22, 0.12.0 (user). Its only extras were Xbox Bluetooth pairing and self-righting, which this firmware doesn't have |
| W-9 | Robot card: real robot model | Page | **Waiting** | On H-2. Uses a stand-in body until then |
| W-10 | Feed-forward constants to today's model: N_θ 5.1e-3 → 4.9e-3, N_u 4.8e-3 → 3.9e-3 (`Balance.h`) | S6 | **Not started** | Set from the model before the robot was weighed (0.6 kg estimate, now 0.456 kg body) |
| W-11 | Show which way it's facing: different lights front and back, or left and right (red and green, like a boat), plus the robot card | Drivers, page | **Not started** | Asked 2026-12-22. Needs W-12 for the driver lights; a printed mark on the body when the CAD is redone |
| W-12 | Driver lights while driving: colour, effect or off, set from the page | Drivers, page | **Not started** | Asked 2026-12-22. BLDC-Driver has no LED command yet (only lights with notes): needs one (D-9). Faults and battery warnings must still show. Mockup first |
| W-13 | Drive over different surfaces (hard floor, carpet, rugs) and across the edges between them without jolting or falling | Control | **Done** 2026-12-23 | Asked 2026-12-22. **Recorded 2026-12-23** on 0.16.0 with a thick shaggy rug (`surfaces.json`, `test-results/driving/report-20261223-0.16.0.txt`, [guide](guide/driving-tests.md)): the carpet's bumps are no trouble at 0.8 m/s. On the rug it shakes at 16–18 Hz up to the current limit at 0.5 m/s, and met at 45° it was turned round and fell. Cause: in the pile the wheels creep before they push, so their speed isn't the robot's and the loop has no margin left. Fixed in 0.17.0: the fast part of the speed comes from the accelerometer (spec §6.2). **On the robot 2026-12-23** (`report-20261223-0.17.0.txt`): no falls, straight or at 45°, shaking 23 to 5 °/s. At 0.3 m/s it doesn't get onto the rug: it can only push as hard as it leans, and its ring rests on the edge at 11°; pushing harder or leaning further didn't help in simulation, 0.4 m/s did. **0.17.1** (`report-20261223-0.17.1.txt`): over the rug at 0.4 and 0.5 m/s and at 45°, no falls; "noticeably more improved" (user). But it came back turned left, and 20–30 cm to the right after turning runs (user). Found: a gyro offset spoiled by handling, 0.2 °/s of drift; fixed in 0.18.0 (spec §6.1). That explains the angle and about 5 cm a run, so the rest may be tyres creeping sideways. **0.18.0** (`report-20261223-0.18.0.txt`, tape measurements by the user): parallel after every run, no drift. It still ends 10–25 cm to the same side of the room whichever way it turned, about 3 % of the way its wheels rolled, so it is the floor (the carpet's pile, or a slope) moving it without the wheels turning; not the tyres' size (58 mm, measured). Wheels and gyro can't see that: P-12 would. Confirmed the same evening facing the other way (`report-20261223-0.18.0-heading-turned.txt`): 8 runs of 8 moved to the same side of the room, 2.7 % of the way rolled; the floor slopes 0.5° across and 0.2° along, low on the right, the way it moves (user, level). The robot's side lean and motor currents show the same size but the low side on the left; one has its sign wrong, so slope or carpet pile isn't settled ([guide](guide/driving-tests.md#3-heading-headingjson)). Wheels and gyro see neither: P-12. Accepted by the user 2026-12-23: bumps and surface changes are handled |
| W-14 | Ground detection: pause when picked up, resume when put back down | Control | **Not started** | Asked 2026-12-22. Lifted: the wheels speed up far faster per amp than on the ground (3470 rad/s² per A free), and the accelerometer sees the lift. Resume rules: D-8. Covers E-2's lifted wheel |
| W-15 | Fix the wobble when turning at higher speeds | Control | **Done** 2026-12-23 | Asked 2026-12-22. **Recorded 2026-12-23** on carpet (`test-results/driving/report-20261223-turning.txt`, [guide](guide/driving-tests.md)): at 0.9 m/s a wheel loses its grip for about 0.1 s, twice (not counting the wall it hit in the last run). The balance reads the racing wheel as the robot going too fast and drives it harder (up to 99 rad/s; rolling is 31), so the tilt overshoots (−21° where braking asked for −14°). Not the current limit: turning takes up to 0.46 A. The carpet has bumps where furniture stood; the controller must cope with them (user, 2026-12-23). Fixed in 0.16.0: a slipping wheel is left out of the speed the balance uses, told from the gyro's turn rate (spec §6.2). **On the robot 2026-12-23**: five runs up to 0.9 m/s and 180 °/s without a fall, wobble 0.10–0.15°, the one slip reaching 46 rad/s (`report-20261223-0.16.0.txt`). The same on 0.17.0 (0.08–0.18°), but the IMU dropped out in runs 4 and 5 (H-1). On 0.17.1 all five runs without a dropout or a fall: 0.09–0.21°, two slips of 19 ms or less (`report-20261223-0.17.1.txt`) |
| W-16 | Speed-dependent gains, or a better control scheme, for high speed | Control | **Not started** | Asked 2026-12-22. After W-15 and W-2 show what changes with speed; options: gains scheduled on speed from the LQR, integral action, a disturbance observer |
| W-17 | Self-righting from any pose (resting at 25°, lying at 90°, upside down), and by itself after a fall | S9 | **Not started** | Asked 2026-12-22 (E-10 chosen). Needs ring mode (W-5), mass properties (W-1). From 25° the wheels still touch, so a hard push of the wheels may lift it; from the rings, the wheels as reaction wheels |
| W-18 | Tricks: roll forwards and back on the rings, roll into a stop, roll into balancing upside down. Started by buttons or stick axes; a Tricks menu on the page with drawings and a description for each | S9, page | **Not started** | Asked 2026-12-22. Needs ring mode and mode changes (W-5–W-7). Each trick a planned set-point sequence through the safety gate. Mockup first |
| W-19 | More tricks: hold upside down, stand on a ring end, spin on the spot, rocking, a dance to music (W-21) | S9 | **Not started** | Asked 2026-12-22. List to grow |
| W-20 | Collision detection and crash recovery: back off after hitting a wall, self-right after a fall | Control | **Not started** | Asked 2026-12-22. A bump shows as the wheels stopping while the current rises, plus a jolt on the accelerometer; shares the drag estimate with W-13. Self-right: W-17 |
| W-21 | Motor sound: a start-up sound and MIDI playback | Drivers, page | **Not started** | Asked 2026-12-22. BLDC-Driver protocol 12 `CMD_SOUND` (branch `feature/sound`, firmware 1.13.0, which the drivers run): one note per driver, timed by the controller, on the d axis (no torque, so it can play while balancing); can light the LEDs with the notes. MIDI turned into a note list on the page, played by the robot. Spec §4.2 to update |
| W-22 | Better battery estimate; later the INA226 on the main supply | Power | **Not started** | Asked 2026-12-22. Now: correct the voltage for its sag under load (drivers' input current), a Li-ion discharge curve, counting charge. With H-4: the whole robot's current and energy, time left, a warning before the drivers stop (W-26) |
| W-23 | Tune profiles kept on the robot (Normal, Safe and your own; switch while balancing, gains blended over 0.5 s), lock, Tune settings dialog | Page, firmware | **Done** 2026-12-23 | Asked 2026-12-22; 0.9.15. Unit tests and page tests pass on the simulated robot; works on the robot (user, 2026-12-23) |
| W-24 | Clearer IMU Zero dialog: live checks (paused, resting on its ring, still), a 3 s count on the drawing, offsets before and after, why it failed with Try again | Page | **Done** 2026-12-23 | Asked 2026-12-22; 0.9.16. Page tests pass on the simulated robot; works on the robot (user, 2026-12-23) |
| W-25 | Several people at once: owner (with the owner password), driver, tuner, watching; asking and allowing; take control when the owner has gone; 8 devices | Page, firmware | **Done** | From P-1, asked 2026-12-22 (protocol change agreed); 0.10.0. Unit tests (13) and page tests pass on the simulated robot. Tried on the robot by the user 2026-12-22 (0.12.1) with the Retroid and the Pixel 6 together: works. Not tried on their own: the first start asking for a password, `owner reset` over USB |
| W-26 | Battery guard: a warning on every page when it gets low, a controlled stop when empty (stops driving, holds still 5 s, then lets go), won't start until charged; cut at once when critical | Control | **Checks open** | From E-1, asked 2026-12-22; 0.11.0. Levels per cell from the drivers' battery setting (3S Li-ion: 10.2, 9.0, 7.5 V), filtered over 2 s; spec §7.7. Unit tests and page tests pass on the simulated robot; on the robot it shows only when the pack runs down: not tested there yet (user, 2026-12-23) |
| W-27 | Runaway cut-out: 0 A when the wheels are 60 rad/s off their speed reference for 0.3 s (picked up while balancing, chasing a fall, slipping) | Control | **Done** 2026-12-23 | From E-2, asked 2026-12-22; 0.11.0. Spec §7.7; the simulated robot stays under 12 rad/s on the floor and trips 0.33 s after lifting. On the robot (2026-12-22, Wi-Fi test): picked up while balancing, the wheels reached 137 rad/s and it cut about 0.3–0.4 s later (10 Hz telemetry). Seems to work (user, 2026-12-23) |
| W-28 | Pin the drive controls upright too (the pin only worked on its side) | Page | **Done** | Asked 2026-12-22; mockup agreed. Upright: a strip along the bottom above the tabs, the stick at the end it's swapped to, the sliders at both ends; the pin in the stick's corner on Drive, in the top bar for the sliders. Page tests (7) |
| W-29 | Accelerometer calibration (offset and scale per axis, the robot laid on its faces) | Firmware | **Done** | Asked 2026-12-22 for C-6; 0.13.0, spec §5.4. Unit tests (6). Run on the robot 2026-12-22: offsets +2.3 and +6.5 mg, scales 0.9983 and 1.0008 (sensor x and z), 0.85 mg RMS over 8 poses. The axle's axis isn't calibrated (it needs the robot on its side) |
| W-30 | Speed curve: the lean goes first and the speed target follows along a curve you can edit (Expo or points, as for the joystick axes) and switch off, for the speed-step overshoot (C-9) | Page, firmware | **Done** 2026-12-23 | Asked 2026-12-23 (D-11), built in 0.14.0: on in Normal and Safe, off in profiles made before. Measured on the robot (C-9): 3 % over forwards and 1 % back, against 24 % and 15 % without it. Simulated at 0.5 m/s and 0.65 m/s²: 34 % over without it, 8 % with 0.20 s and Expo 50 % or 0.30 s and Expo 0. Smoothing the lean as well hardly helps (30 %): the gain is from the lean leading the speed target |
| W-31 | Braking: stop in a shorter distance, with its own deceleration | Page, firmware | **Done** 2026-12-23 | Asked 2026-12-23, built in 0.14.0: 1.5 m/s² in Normal, 1.0 in Safe, 2 at most; before, it slowed at the Acceleration setting. Measured from 0.5 m/s at 1.5 (C-9): stops in 16 cm (0.33 s), against 20–22 cm (0.57 s) on 0.13.0 at 0.65; leans back 12–14°, surge +20 to +23 %. Other settings only simulated. Simulated with W-30's curve from 0.5 m/s: rolls on 27 cm at 0.65 m/s², 20 cm at 1.0, 16 cm at 1.5, 14 cm at 2.0 (leaning back 7, 10, 15 and 18°); from 0.95 m/s 59 cm at 1.0 and 44 cm at 1.5. Braking harder starts with a short surge forward as it leans back (+21 % of 0.5 m/s at 1.5) |
| W-32 | Set the IMU up again by itself after it goes silent (a knock, a touch), without a restart | Firmware | **Done** 2026-12-23 | Asked 2026-12-23, 0.15.0, spec §5.5. After 250 ms without data and with the motors off; the tilt starts again from gravity; never resumes by itself. Says what it found (lost power, reset itself, corrupted, not answering), to tell noise from a loose contact (H-1). Unit tests (11). First try 2026-12-23 (`test-results/SBR-FED0-log-20261223-1317.txt`): three stalls (two crashes, one touch on the ESP32-S31), all back within a second, but none with the "IMU back" line, so each ended by itself before the 250 ms and the recovery hasn't run on the robot yet. **Passed on the robot 2026-12-23** over USB (`tools/imu_recovery_test.py`, `test-results/imu-recovery/report-20261223.txt`): 10 of 10, five as losing power and five corrupted, each back in 0.4 s with the right reason and the tilt within 0.14°. Seen in real use 2026-12-23: it dropped out during a 0.9 m/s turn, and came back after 0.4 s, "it had lost power". Latency then 187 µs mean, 281 µs worst (USB, motors off; 0.14.0 driving on battery 177 µs), under the 300 µs target |
| W-33 | Automated tests: do one run again without starting over, and a layout that suits a phone and the Retroid on their side | Page | **Done** 2026-12-23 | Used by the user the same day: runs redone in two of the three tests. Asked 2026-12-23, mockup agreed and built the same day (0.18.0). The test shows as runs, not steps; Redo on each finished run, "Start this run again" during one, and a last chance before Finish; the new recording takes the old one's place. A fall, or taking over with the stick, ends only its run. On its side the test fills the screen, and the pinned stick goes away. Tried on the simulated robot: all three driving tests, and `test-page.mjs` |
| W-34 | Power button and page: switch the robot off safely, and restart it | Firmware, page | Open | Asked 2026-12-24. **Tap** the power button while on, or **Switch off** on the page: stop driving, let the robot down, motors off, then PWR_KILL (GPIO48) high; the page says it is off and needs the button to start. **Restart** on the page: the same safe stop, then restart the ESP32; the power stays on. PWR_BTN (GPIO6) is high while pressed: act on release after less than 0.7 s; a hold of about 2.4 s cuts the power in hardware. Switching off needs the controller PCB (H-1); Restart also works on today's robot |

## Hardware (H)

| ID | What | Status | Notes |
|---|---|---|---|
| H-1 | Controller PCB (replaces the protoboard) | **In progress**: the schematic is drawn, the parts are placed and both boards are **routed** (2026-12-24; [how, with pictures](../hardware/controller-board/docs/routing/ROUTING_PLAN.md)): two boards of 55 × 40 mm, 5.5 mm apart, the battery plug in a cut-out at the rear, with RGB headlights, double stacked taillights and a socket for an LED board on each side. Still to do: the silkscreen, a breadboard test of R48, then ordering; KiCad project in `hardware/controller-board/`, spec and rules in [agents/PCB.md](agents/PCB.md) (2026-12-24) | Fixes the intermittent IMU connection. Not proven to be a solder joint: it follows knocks and drops (user, 2026-12-22), so a joint, header, wire or the breakout itself. The dropouts in the Stage 5 and 8 recordings lasted about 0.1 s and ended by themselves, so the IMU kept its power and set-up. The ones that last until a power cycle are different: the firmware sets the IMU up only at start-up, so an IMU that loses power for a moment comes back unconfigured and stays silent. Backed up on the robot 2026-12-23 (user): after a knock it stayed at "IMU not answering", and the ESP32's RESET button alone, which leaves the IMU powered, brought it back. So the firmware now sets it up again by itself (W-32). The same day (user): just touching the ESP32-S31's package caused a stall, so noise or a static discharge is as likely as a joint that moves; W-32's log tells them apart. In the log of 2026-12-23 13:17 a touch on the ESP32-S31 and two crashes each gave a dropout under 250 ms that ended by itself: the IMU kept its set-up, so it hadn't reset; the data lines were disturbed. 15 s after the touch the drivers' CAN frames also stopped for a moment ("Motors not ready", over 0.3 s, back by itself), at another touch. **Found the same day (user): wobbling the ESP32-S31 in its 2.54 mm header and socket turns the light red.** So most likely that contact, not the IMU breakout: a data pin opening gives a short dropout, the 3.3 V or ground pin makes the IMU lose its set-up. It can't be fixed on this protoboard (user, 2026-12-23): it waits for the PCB, and until then dropouts are expected. For the PCB: no socket for the ESP32-S31, short SPI traces over a solid ground plane, a pull-up on CS, a small series resistor on SCK, the IMU's decoupling right at its pins. **For the module bus** (D-4, user, 2026-12-23): a second CAN transceiver on GPIO47 (TX) and GPIO49 (RX), the same type as the first (SIT1051T/3: VCC 5 V, VIO 3.3 V, S low); 120 Ω between CAN H and CAN L, switched by GPIO45 (user, 2026-12-24): on with one port in use, off with both; two locking 4-pin connectors with 5 V, GND, CAN H and CAN L, each with its own fuse, and the buck sized for the modules. GPIO50/51 (I²C, H-4) on a small header with 3.3 V and GND, for trying out breakouts such as H-5 |
| H-2 | Finished CAD of the robot | **In progress** | The user is remaking it; needed for W-1 and W-9 |
| H-3 | Battery fitted (3S 18650) | **Done** | In use by 2026-12-22 (user); the date it went in wasn't recorded. Battery guard and runaway cut-out: W-26, W-27 |
| H-4 | INA226 battery monitor on I²C (GPIO50/51) | **Open** | See D-5 |
| H-5 | VL53L8CX distance sensor breakout | **In hand** | The user has one (2026-12-23); not fitted. For P-9 |

## Open decisions (D)

From [implementation-plan.md §12](implementation-plan.md#12-open-decisions-ask-before-the-stage-that-needs-them).
The default holds until the user decides.

| ID | Decision | Default until decided | Needed before |
|---|---|---|---|
| D-1 | CoM offset ε from the ring centre | About 0 by design; checked by C-5 | Ring mode |
| D-2 | Mass properties: from weighed parts and estimates, or measured from the remade CAD | Estimates | Tuning ring mode |
| D-3 | Saturation priority at the current limit | Plain clamp on each wheel | W-15's recording 2026-12-23: not the cause (0.46 A at most while turning with grip) |
| D-4 | Second CAN bus | **Decided** 2026-12-23 (user): the bus for add-on modules (P-7), on GPIO47/49, with its transceiver and two connectors on the controller PCB (H-1). The motor bus stays separate: it is 32–39 % full, and a faulty module must not upset the balance | **Done**; its frames before the first module |
| D-5 | Battery monitor (INA226) | Not fitted, not coded | When it's added |
| D-6 | Auto-tuning on the Tune tab | Not designed; agree the method first | When asked |
| D-7 | Robot values (wheel size, track, mass) set from the page | Fixed in the firmware | When asked |
| D-8 | Resuming by itself when put down (W-14): allowed, and when | Off. If on: only shortly after a pause by lifting, upright and still, like starting by hand | W-14 |
| D-9 | An LED command in the BLDC-Driver protocol (W-11, W-12) | None; the lights show the drivers' status | W-12 |
| D-10 | Input-to-CAN latency: 303 µs on average balancing, target 300 µs (C-1) | **Decided** 2026-12-22 (user): make it faster, and keep telemetry lean always. 0.12.0 runs the second gravity filter and the SFLP gravity vector only for Stage 3's diagnostics (`diag on`, `peak start`), drops the IMU-Visualiser quaternion stream and the message fields the page doesn't read. Measured on it: 337 µs mean balancing, 324 µs paused (`test-results/stage5/report-20261222-round3.txt`): no clear gain, within the run-to-run spread; every part was a little slower, the estimator included, so the time looks like waiting for code and data from flash rather than arithmetic. 0.12.1 tries it (user, 2026-12-22): the code each cycle runs in internal RAM (+16 KB of about 222 KB free), `-O2`, and INT1's level instead of a second FIFO_STATUS read. Library code it calls stays in flash (SPI driver, FreeRTOS, maths, CAN library). Measured on USB, disabled, 20 s each (`drv`): 0.12.0 326 µs mean, 489 µs worst; 0.12.1 **171 µs mean, 241 µs worst** (spi 103 → 62, est 81 → 34, can 23 → 5, misc 16 → 6, ctl 46 → 33); 962 samples/s, no missed or late cycles; heap 219 → 203 KB free (least 202 KB) Balancing on battery (`stage5-latency.json`, 60 s): **152 µs mean**, 151 µs paused, worst part 97 µs, no errors (`test-results/stage5/report-20261222-round4.txt`) | **Done** 2026-12-22 (0.12.1) |
| D-11 | Smooth the speed target for the speed-step overshoot (C-9) | **Decided** 2026-12-23 (user): yes, as a curve that can be edited and switched off: W-30 | C-9 (passed 2026-12-23) |

## Candidates not chosen yet (E)

Features EBS-SBR has, listed in [implementation-plan.md §11](implementation-plan.md#11-not-in-scope-unless-the-user-agrees).
None is built without a yes.

| ID | Feature | Status | Notes |
|---|---|---|---|
| E-1 | Battery low-voltage cutoff | **Chosen** | W-26 (2026-12-22). A better estimate is W-22 |
| E-2 | Runaway and lifted-wheel cut-outs | **Chosen** | Runaway: W-27 (2026-12-22); lifted wheel: W-14; bumps: W-20 |
| E-3 | Bluetooth Xbox controller on the robot | **Covered** | Gamepads work through the page (paired to the phone, handheld or PC), with bindings, profiles and curves. NimBLE-Arduino 2.5.2 doesn't build on IDF 6.1 anyway |
| E-4 | OLED display | **Not chosen** | |
| E-5 | CAN modules protocol (`0x200+m` drive requests, `0x180`/`0x181` state) | **Not chosen** | |
| E-6 | Automatic motor start with retries | **Done** 2026-12-23 | Works on the robot (user). Chosen by the user 2026-12-23, built in 0.18.0 (spec §4.3): each driver starts once it has been ready for 2.5 s, up to three tries, then it's up to **Start motors**. Balancing still waits for **Resume**. Until then every power-on needed **Start motors** (this row wrongly said it was automatic) |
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
| P-7 | A bus and connector for add-on modules | User, 2026-12-23. The second CAN bus (D-4), its two connectors on the controller PCB (H-1). The last module on each side needs its own 120 Ω. Each module has its own small processor and sends finished results. Processor: **STM32G0B1CBT6** on every module (the user has them): CAN FD, 128 KB flash, 144 KB RAM, 48 pins. The user's STM32G071GBU6 has no CAN. The STM32C092CCT6 also does it (CAN FD, 256 KB flash, 30 KB RAM, about $2), no better here. It needs a crystal: its internal clock is only good to 1 to 2 %, too loose for 1 Mbit/s. A 16 MHz crystal, as on the MiniFOC. Firmware updates over CAN as BLDC-Driver does them |
| P-8 | Line follower module, under the robot | User, 2026-12-23. Own PCB: an array of QRE1113 reflective sensors and an STM32G0B1 (P-7). The QRE1113 is made for about 1 mm; arrays built with it work best at 3 mm and up to 6 (Pololu QTR-8A). So the sensors 5 mm above the floor, right under the axle, on a board at most 20 mm front to back: then it clears the floor by 3 mm or more at every tilt up to 25°. 30 mm ahead of the axle it would hit the floor. Too low for carpet and rugs: for a hard floor or a mat. Higher up it needs reflective sensors with a lens (Pololu QTRX: best at 10 mm, up to 40) or a TCRT5000 (up to about 15 mm) |
| P-9 | Distance module, on the back: VL53L8CX (the user has a breakout, H-5) | User, 2026-12-23. Own small PCB with an STM32G0B1 (P-7), the sensor on SPI (it also has I²C; the breakout's `SPI_I2C_N` pin chooses). 8 × 8 zones at 15 Hz or 4 × 4 at 60 Hz, up to 4 m, 65° across the diagonal. It takes 84 KB of its own firmware and 3 KB of set-up from the processor at every start. In 128 KB, with BLDC-Driver's layout (4 KB CAN bootloader, 2 KB settings), that leaves 35 KB for the module's program: should do, to be measured with a first build. If not: STM32G0B1CCT6 (256 KB) in the same package. For stopping before walls (W-20) and, with the gyro's heading, the distance to the walls: a position in the room that doesn't drift. On the back it sees where it reverses to; the same board on the front (its place set by a jumper) for driving forwards. One sensor can look all round if the robot turns on the spot. Each zone has to be corrected for the tilt, and those that see the floor left out. First the breakout on I²C (GPIO50/51). To check in the CAD: that the rings aren't in view |
| P-10 | Autonomous driving: follow a line, go to a place, drive a route | User, 2026-12-23. Needs P-9 or P-12 to know where it is for longer than a short run. The tests' way back (`web/src/lib/goback.ts`, 0.17.1) is a first step, but runs in the page |
| P-11 | Driving by hand, but kept inside a set area | User, 2026-12-23. The robot slows down in time for the edge (from 0.9 m/s at 1.5 m/s² that takes 27 cm, plus reacting). In the firmware, not the page, so it holds without Wi-Fi. By wheels and IMU alone the area drifts, by a few cm per run; P-9 or P-12 would hold it in place |
| P-12 | Knowing where it is over the floor, without drift: options | User, 2026-12-23: it should allow for any floor by itself. Wheels and IMU miss slow creeping (spec §6.2): 2.7 % of the way rolled on the user's carpet (W-13). For any floor that takes option 3, not now (user, 2026-12-23). A distance sensor pointed down (such as a second VL53L8CX) can't replace it: it measures height, not movement along the floor. Down, it would tell lifted from standing (W-14), an edge or step ahead, and the floor's angle to the body; 1, 2 and 5 only work in a prepared or known room. In the order to try: **1.** distances to the walls (P-9): the sensor is there already. **2.** Strips of tape at known places, read by P-8: puts the position right each time it crosses one; hard floor. **3.** Optical flow, perhaps, about £20 (user): Pimoroni PAA5100JE breakout (PIM573) if it is back in stock. 15–35 mm from lens to floor, best at 20–25; rated on carpet (0.4 % repeat error up to 0.25 m/s, 2.8 % up to 1.14 m/s at 25 mm); SPI at 2 MHz, 1.8–2.1 V supply. The bare chip PAA5100JE-Q and its lens L214-ZSZ: no seller of small numbers found ([datasheet](https://www.epsglobal.com/Media-Library/EPSGlobal/Products/files/pixart/PAA5100JE-Q.pdf?ext=.pdf)). **4.** PMW3901 modules, cheaper (from about $14), but they need 80 mm or more to the floor: high on the body, where tilting moves the picture a lot. **5.** A camera above the room and a printed marker on the robot: exact, but only in that room |

## Release history

One version per commit; the full list is `git log`. Dates are when the version was committed.

| Version | Date | What changed |
|---|---|---|
| 0.18.0 | 2026-12-23 | The motors start by themselves after power-up (E-6). Automated tests as runs, each of which can be done again, with a layout for phones and the Retroid on their side (W-33); every test but the Stage 5 ones is split into runs. The top bar fits a Retroid at its largest display size. The heading no longer drifts (W-13): the gyro's offset is measured on all three axes whenever the robot lies still for 3 s, and not learned while it is handled, which had spoiled it (0.2 °/s, 12° a minute). While balancing only the tilt axis is learned. The driving report gives the offset in use, the real one and the drift. New guided test `heading.json`: standing still, turns on the spot and circles, to tell apart what is left. The gravity filter's page is now Markdown, with its detail only there |
| 0.17.1 | 2026-12-23 | Setting off from standing still, it drives the way it faces: set down by hand on carpet it kept its old heading target, up to 8° off, and swung to it as it rolled. Tests drive back to where the run began (`return` step; telemetry has `dist`). `surfaces.json`: the slow run over the rug at 0.4 m/s instead of 0.3 |
| 0.17.0 | 2026-12-23 | The speed the balance uses comes from the wheels only below 2 Hz and from the accelerometer above (W-13): against the shaking on a thick rug, and for both wheels slipping at once. Replaces 0.16.0's limit on how fast the speed may change. The surfaces report gives the shaking and each slip. `turning.json` gets up to speed before it turns, so it is asked to end where it began; every start is 50 cm from the back wall |
| 0.16.0 | 2026-12-23 | A wheel that loses its grip, on a bump or in a fast turn, no longer drives the balance (W-15): its speed is left out, told from the gyro's turn rate, and the speed used changes by 20 m/s² at most. The runaway cut-out still reads both wheels as measured. The turning report lists each slip and says when the IMU dropped out. Every guided test fits 1.7 × 2.2 m and says where to start (`tools/test_room.py` checks it) |
| 0.15.1 | 2026-12-23 | The tilt starts once the IMU's samples have settled (50 ms): from the first one it could be 11° off for the first 3 s after switching on. The log tells an IMU that lost power from one that reset itself. To test with: console `imulose` takes the IMU's set-up away on purpose, for `tools/imu_recovery_test.py` (W-32). A guided test's drive step can let the test go on after a fall and keep its recording (`"else": "continue"`). Guided tests for turning at speed (W-15) and surfaces (W-13), with `tools/drive_report.py` |
| 0.15.0 | 2026-12-23 | The IMU is set up again by itself when it goes silent (W-32): after 250 ms without data, with the motors off, a step per control cycle. The page's log says how long it was gone and what was found; the console adds its registers. The set-up at start-up now also stops at the first step that fails |
| 0.14.0 | 2026-12-23 | Speed curve (W-30) and Braking (W-31), under Acceleration on the Tune tab, saved in each profile: the lean goes first and the speed target follows along a curve (Expo or points, 0.05–0.60 s, can be switched off), against the overshoot; slowing down has its own limit. Normal and Safe get both; your own profiles brake at their Acceleration with the curve off, as before. Export and import include the curve. The Stage 8 report gives the surge at the start of braking on its own. Measured on the robot the same day: C-9 passes |
| 0.13.2 | 2026-12-23 | New defaults from the Stage 8 pushes (C-9; user): position gain 0.069 → 0.12, balance angle 0 → 0.35°, so friction leaves it nearer its target after a push. At its first start the robot's own Normal and Safe take them too, if they still had the old two values; everything else in them, and your own profiles, stay |
| 0.13.1 | 2026-12-22 | Fix: with the battery pulled and put back and the page left open, the page froze while still looking connected, for up to a minute; coming back to it from the phone's Wi-Fi sign-in page, it connected and then went offline for good about a minute later. A robot that loses power sends no goodbye, and the browser holds the old connection's close event back for 60 s: the page waited for it, and then took it for the new connection's. It now drops a silent connection at once, ignores old ones, and tries again the moment the page is shown or the phone is back on a network |
| 0.13.0 | 2026-12-22 | Accelerometer calibration (W-29, spec §5.4): an offset and a scale per axis, fitted from still poses on the angle jig's faces (and each ring's side), stored in NVS and applied before the gravity filter; console `accelcal`, and `tools/stage3_test.py --tests accelcal,angle` walks through it and then the jig check. `zero` takes an angle, and the jig check works on a sloping table: it measures the slope by turning the robot round and leaves it out of the mounting offset; `--auto` runs it without a key press. On the robot: all 11 jig faces within 0.26° (C-6 done). The page pins the drive controls upright too (W-28): a strip along the bottom above the tabs. Bus load measured with CAN Bench (C-7, `tools/can-bench/bus-load.toml`): 32 % balancing, 39 % with worst-case stuff bits; Stage 4 done |
| 0.12.1 | 2026-12-22 | Latency (D-10): the code the control cycle runs is in internal RAM (`SBR_HOT`), the firmware is built with `-O2`, and the FIFO drain checks INT1 instead of reading FIFO_STATUS a second time; the mounting rotation's sine and cosine are worked out once, not every sample. The build fails unless the board file runs the CPU at 320 MHz, and the robot warns at start if it isn't; `ver` shows the least free heap. Stage 8's test says to press Continue before each push. On USB (disabled): 171 µs from INT1 to CAN on average, 241 µs worst, against 326 and 489 µs on 0.12.0; balancing on battery 152 µs, against 337 µs |
| 0.12.0 | 2026-12-22 | Stage 5, after the first round of checks: the control task times each part of its cycle (`drv`, telemetry `tm.parts`). Leaner (D-10, user): the gravity filter without lever-arm compensation and the SFLP gravity vector run only with `diag on` (`peak start` and `tools/stage3_test.py` turn it on); `stream q` and the SFLP game vector removed; the snapshot is read by the telemetry task only when `stream e` runs (and once a second); telemetry fields nothing read removed (`phi`, `jx`, `jy`, `src`, `herr`, `battMins`, `battLow`, `battStop`, the drivers' `tries`); the Tune tab's loop rate (`hz`) is now measured (it was a fixed 962). The old page at `/old` removed (W-8, user). New test files `stage5-latency.json` and `stage5-wifi-driving.json`; a test's drive step rides over a break in balancing under 0.5 s (the IMU dropping out) and notes it; the Wi-Fi test says to hold it with the wheels on the floor (lifting it trips the runaway cut-out). The report reads gzipped results, finds bumps above 40 Hz against their surroundings, and shows the cycle parts. First round's results in `test-results/stage5/`. Fixed: a recording download held the robot's web server for its whole length (7 s for 15 s of data), so Pause and driving from the page didn't get through and the connection dropped; it's sent from a task of its own now, one at a time, and a new recording waits for it. The test runner checks a new recording has started (fresh telemetry), and fetches only once fresh telemetry says it's done (the Stage 8 run saved its first push recording twice). A recording step keeps its own text on screen with the time left (it showed "Recording..." at once, so the push instructions vanished), and Stage 8 waits for Continue before each push. A first build of 0.12.0, tried on the robot, left the telemetry message one `}` short, so the page showed nothing; fixed before release |
| 0.11.0 | 2026-12-22 | Battery guard (W-26) and runaway cut-out (W-27) in the safety gate, with messages on the page; Stage 5 test files for C-1 to C-4 (`spin` and `offline` steps), `tools/stage5_report.py` and a guide. Fix: a page's hello that came before the robot had seen its connection was lost, so a reconnected owner was refused everything ("Only the owner can change that"); the robot now takes it, and the page says it again until answered |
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
2. **When a stage is accepted**, also update the *Current stage* line in [agents/FIRMWARE.md](agents/FIRMWARE.md) and the stage's
   note in [implementation-plan.md §10](implementation-plan.md#10-stages).
3. **When a version is committed**, add a row to the release history.
4. **When the user parks an idea or decides a D or E item**, move it: a decided D item gets its answer in the spec
   §12 and its status here; a chosen E item becomes a W item.
5. Update *Last updated* and *Where we are* at the top, and redraw [images/stages.svg](images/stages.svg) if a stage
   changed.
