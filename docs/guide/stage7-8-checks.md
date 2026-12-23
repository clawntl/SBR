# Stage 7 and 8 checks: what to do

Two test files run the last checks of Stage 7 (roadmap C-8) and Stage 8 (C-9) from the page. Each tells you what to
do step by step and saves a results file at the end.

| Test | File | Time | Space |
|---|---|---|---|
| 1. Balance (Stage 7) | `stage7-balance.json` | 8 min | 1.7 × 2.2 m, from the MIDDLE OF THE ROOM |
| 2. Driving (Stage 8) | `stage8-driving.json` | 4 min | 1.7 × 2.2 m, from the MIDDLE OF THE ROOM |

**Do Stage 7 first.** It also shows whether the robot still stands upright after the new mounting offset
(2026-12-22).

**Both have passed:** Stage 7 on 2026-12-22, Stage 8 on 2026-12-23 with 0.14.0. Run them again after a change to the
gains, the weight or the drive settings. Stage 8 before and after 0.14.0:

| | 0.13.0 | 0.14.0 | Limit |
|---|---|---|---|
| Rests after a push, worst of four | 5.5 cm | 1.8 cm | 3 cm |
| Over the speed asked for, forwards and back | 24 %, 15 % | 3 %, 1 % | 10 % |
| Stops from 0.5 m/s in | 20–22 cm | 16 cm | None |

## Before you start

- **Firmware 0.14.0** or later for Stage 8 (0.13.0 for Stage 7).
- For Stage 8, the **Normal** profile in use, or your own with the **Speed curve** on (Tune, Driving): it is off in
  profiles you made before 0.14.0.
- **USB unplugged**, batteries in and over 50 %.
- A **flat floor or carpet**, as level as you can find, without bumps where it stands. Both passes above were on carpet.
- **Developer mode** on (Settings, Advanced): the **Automated tests** card is then on the Log tab.
- The phone or PC on the robot's own network with a **long screen timeout** (10 minutes or more).
- The test files from [tools/web-tests](../../tools/web-tests/README.md) on that device.

Log tab, **Load…**, choose the file, **Start**, then follow the box at the top of the card. **Pause** at the top stops
the motors at any time; **Stop test** ends the test but the robot keeps balancing. **Redo** does one part again. Don't reload the page during a
test: that loses its results.

**For every push:** press **Continue first**, then push once, near the top, and let go. Leave it alone until the time
runs out. A push before Continue isn't in the recording, and the report then says "not measured".

## 1. Balance: `stage7-balance.json`

1. **Hold the robot**, then press Continue: it pauses the motors, then waits to be stood up. Stand it upright and let
   go when it balances.
2. **Hands off for 5 minutes.** Stay close enough to catch it.
3. **Four pushes:** light forward, light backwards, firmer forward, firmer backwards. Light is about as hard as
   closing a drawer. Be ready to catch it on the firm ones.

**If it leans or rolls away in step 1,** press Stop test, correct **Balance angle** on the Tune tab, save, and start
again.

| Check | Pass |
|---|---|
| Hands off | Balances for all 300 s. A break under 0.5 s is noted, not failed (the IMU's loose connection, H-1) |
| Pushes | Still balancing after each of the four |
| Recordings | All six saved (stand-up, 60 s standing, four pushes) |
| Heading drift (counts for Stage 8) | Under 2 °/min, a straight line fitted to the 5 minutes |

## 2. Driving: `stage8-driving.json`

It sets top speed to 0.5 m/s and turn rate to 90 °/s for the test, and puts yours back at the end. It uses your own
gains, acceleration, braking and speed curve.

1. **Push forward, push backwards.**
2. **Turn it half round** (drive it with the stick), then the same two pushes again.
3. Turn it round and drive it to BACK MIDDLE ([the room](driving-tests.md#the-room)). It **drives forward about 1 m**, stops, comes back and stops. Hands off.
4. It **spins on the spot**, about one turn each way. Hands off.

| Check | Pass |
|---|---|
| Return after a push | Rests within 3 cm of its target, all four pushes |
| Speed steps | Peak speed at most 10 % over the speed asked for, forwards and back, until it starts to brake |
| Surge as it starts to brake | Reported only: it has to run ahead for a moment to lean back (20–23 % of 0.5 m/s measured at 1.5 m/s²) |
| Spins | Reported only: the spec has no limit |

**Why turn it round:** standing still, the robot can rest a few centimetres off its target, where the position gain
just balances a steady load (0.12 A per radian of wheel, so 0.041 A for each centimetre). A sloping floor pushes the
other way once the robot has turned round; its own balance angle doesn't. So with $I_1$ and $I_2$ the steady currents
before and after turning:

$$I_{floor} = \frac{I_1 - I_2}{2} \qquad I_{robot} = \frac{I_1 + I_2}{2}$$

A large floor part means a more level spot is needed; a large robot part means **Balance angle** is off.

## Afterwards

Send Claude the two files (`sbr-stage-7-balance-….json`, `sbr-stage-8-driving-….json`) by putting them in
`test-results/stage7/` and `test-results/stage8/`. Git ignores them there, because they hold the robot's Wi-Fi
details. Or run the numbers yourself:

```
python tools/balance_report.py <results files>
```

How it works them out, from the recordings (every control cycle, 960 a second) unless it says otherwise:

| Number | From |
|---|---|
| Distance from its target | (wheel angle − wheel target) × 2.9 cm, the wheel radius. "Rests" is the mean of the last 2 s |
| Still again | The last time it was over 1 cm from where it came to rest |
| Speed over the target | Peak wheel speed (26 ms average) against the peak speed of its moving target |
| Starts to brake | When the target lean turns back past upright. With the speed curve that comes before the target speed drops |
| Leans before it speeds up | Time from 1° of lean to 10 % of the speed. It should be positive: the lean leads (spec §10, Stage 8) |
| Hands off, heading drift | The page's telemetry, 10 times a second |
