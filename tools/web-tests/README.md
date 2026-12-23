# Web page tests

Test files for the **Automated tests** card on the web page (Log tab). Load one, press Start and follow the
instructions. At the end the page saves one results file (`sbr-<name>-<date>.json`): send it to Claude.

A test file holds data only, no code. The page refuses anything else.

```json
{ "type": "sbr-test", "format": 1, "name": "...", "about": "...", "steps": [ ... ] }
```

| Step | What it does |
|---|---|
| `{"say": "text", "button": "Continue"}` | Shows the text and waits for the button |
| `{"run": "Title", "place": "BACK LEFT corner", "say": "text", "after": "text"}` | Begins a **run**: shows its title, where to put the robot and the text, and waits for Continue. See below |
| `{"wait": 10, "text": "..."}` | Waits, with a countdown |
| `{"waitFor": "balancing", "timeout": 120}` | Waits for that telemetry state, from telemetry that came after the step started; fails after the timeout |
| `{"offline": 180}` | This page closes its connection for that long, then reconnects (the robot gets no Wi-Fi traffic from it) |
| `{"drive": [turn, move], "for": 2}` | Joystick, -1..1 each (turn right, move forward), for that long. Only while balancing; the run (or, without runs, the test) ends if it stops balancing for more than 0.5 s (a shorter break, such as the IMU dropping out, is ridden over and noted on the step). With `"else": "continue"` only this step ends |
| `{"return": 0.5}` | Drives back to where the last `record` step began, at up to that speed (m/s), and turns the way it faced then (firmware 0.17.1). By its wheels and gyro, so slipping isn't seen. It backs onto its first line while it rolls, and goes forward once more if it ends beside its start. Its note says how far off it ended. Up to 20 s. Fails if it stopped balancing for more than 0.5 s since the start, as it may have been moved |
| `{"spin": [left, right], "for": 4}` | Test currents in A (up to 0.5, through the safety gate), for that long, then 0 A. Only while paused with the motors on, on the stand: the page asks first |
| `{"set": {"vMax": 0.5}}` | Changes settings; all are put back at the end, even after Stop |
| `{"cmd": "timingReset"}` | One of `timingReset`, `pause`, `resume` |
| `{"record": 10, "name": "x", "trigger": "now"}` | Records every control cycle (up to 60 s; `trigger` `balance` waits for it to start balancing) and adds the CSV to the results. Its `text` stays on screen with the time left, so it can say what to do ("push it now"). With `"background": true` it goes on to the next steps; fetch it later with `{"saveRecording": "x"}` |
| `{"checkSaveRefused": true}` | While balancing: asks the robot to save and checks it refuses (spec §8.2). Skipped if it isn't balancing |
| `{"mark": "label"}` | A label in the results |

Any step can have `"text"` (shown instead of the default) and `"else": "continue"` (go on if it fails; normally
the test stops, or only the run).

**Runs.** A run is every step from one `run` to the next; the steps before the first are the preparation. The page lists the runs,
and each can be done again on its own, so **a run sets every setting it needs itself** and doesn't count on the one before.
The page adds "Hands off, then Continue." to runs that drive, and keeps Continue off until it balances for runs that drive or
begin with `waitFor` balancing. When a step fails, or the user takes over, the rest of that run is left out except
`saveRecording`, and the test goes on with the next run. `after` is shown once the run is over ("First measure ...").
A file without runs (Stage 5) goes from start to end, and a step that fails stops it.

The results file has: each run with its result and number of tries, the steps of tries that were done again apart (`redone`),
the test, firmware and page details, the settings and limits at the start, every message the
robot sent during the test (telemetry 10 times a second, with the timing counters in `tm`; notices; log; drivers),
this page's log, each step with its times and result, and the recordings as CSV text.

## The files

| File | What | Time | Where |
|---|---|---|---|
| `stage5-timing.json` | Stage 5, C-1 and C-3: loop timing over 10 min, 60 s of every cycle, saving refused while balancing | 12 min | Floor, hands off |
| `stage5-wifi.json` | Stage 5, C-2: gaps between motor commands with no Wi-Fi traffic (the page goes offline), joined and pinged, driven while the joined network is gone | 13 min | Floor, a hotspot to switch off |
| `stage5-wifi-driving.json` | Stage 5, C-2: only the last part of the Wi-Fi test, driven while the joined network is gone | 4 min | Floor, a hotspot to switch off |
| `stage5-latency.json` | Stage 5, C-1: how long each part of the control cycle takes, balancing and paused (firmware 0.12.0 on) | 2 min | Floor, hands off |
| `stage5-spectrum.json` | Stage 5, C-4: gyro spectrum while it stands still, drives at three speeds and spins on the spot | 1.5 min | 1.7 × 2.2 m of floor |
| `stage5-spectrum-stand.json` | The same on a stand: test currents spin the wheels up to full speed and back (no stand yet, 2026-12-22) | 1 min | Stand, wheels free |
| `stage7-balance.json` | Stage 7, C-8 (and C-9's heading drift): standing up, 5 min hands off, four pushes | 8 min | 1.7 × 2.2 m of floor |
| `stage8-driving.json` | Stage 8, C-9: pushes facing both ways, speed steps, spins | 4 min | 1.7 × 2.2 m of floor |
| `turning.json` | W-15: circles at 0.5 and 0.9 m/s, 120 and 180 °/s, both ways | 3 min | 1.7 × 2.2 m of carpet or floor, best with bumps |
| `surfaces.json` | W-13: smooth carpet, its bumps, and a rug and its edges | 4 min | 1.7 × 2.2 m of carpet, and a rug or mat |
| `heading.json` | W-13: why it doesn't come back straight: standing still, turns on the spot, circles | 5 min | 1.7 × 2.2 m, and four strips of tape |

**Every test must fit the user's room, 1.7 × 2.2 m** (2026-12-23), walls included. Name the start the same way in every
`place`: BACK LEFT, BACK RIGHT or BACK MIDDLE (50 cm from the back wall, 50 cm from the side), or MIDDLE OF THE ROOM.
The back and front are the 1.7 m walls. `python tools/test_room.py` checks each run from that start leaves 20 cm on every side:
run it after changing a test.

What to do for the Stage 5 ones: [docs/guide/stage5-checks.md](../../docs/guide/stage5-checks.md). Their numbers:
`python tools/stage5_report.py <results files> [--svg <folder>]`.

Stage 7 and 8: [docs/guide/stage7-8-checks.md](../../docs/guide/stage7-8-checks.md); numbers:
`python tools/balance_report.py <results files>`.

Turning, surfaces and heading: [docs/guide/driving-tests.md](../../docs/guide/driving-tests.md); numbers:
`python tools/drive_report.py <results files>`.
