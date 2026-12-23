# Driving tests: turning, surfaces and heading

Three recordings to find out what to fix. They have no pass or fail.

| Test | File | For | Time | Space |
|---|---|---|---|---|
| Turning at speed | `turning.json` | The wobble in fast turns (roadmap W-15) | 3 min | 1.7 × 2.2 m of carpet or floor, best with bumps |
| Heading | `heading.json` | Why it doesn't come back straight (W-13) | 5 min | 1.7 × 2.2 m, and four strips of tape |
| Surfaces | `surfaces.json` | Bumps, and a rug and its edges (W-13) | 4 min | 1.7 × 2.2 m of carpet, and a rug or mat |

## Before you start

- **Firmware 0.18.0** or later: the tests need its way back, a heading that doesn't drift, and a page that knows runs.
- **Lay it down and leave it alone for 5 s** before you stand it up: that is when it measures its gyro.
- **USB unplugged**, batteries over 50 %, the **Normal** profile (or yours with the Speed curve on).
- **Developer mode** on (Settings, Advanced), then Log tab, **Load…**, the file from
  [tools/web-tests](../../tools/web-tests/README.md), **Start**.
- Stay close enough to catch it: the fast runs may make it fall.

**If a run goes wrong** (started too close to a wall, missed the bump), do only that run again:

| Button | When | What it does |
|---|---|---|
| **Start this run again** | During a run | Stops it and asks for the start position again |
| **Redo run N** | Before the next run | Does the run you just did again |
| **Redo**, in the list | Before a run, or at the end | Does that run again, then goes on where you were |
| **Don't redo** | After choosing Redo | Keeps the old result |

The new recording replaces the old one. After the last run the test waits for **Finish and save**, so any run can still be done
again. **Touching the stick** takes over and ends only that run.

**If it falls or lets go,** the run gets a ✕ and its recording is kept. Stand it up and press **Resume** (Continue waits for that),
then redo the run or go on. If the IMU dropped out (H-1), redo it. **To move the robot between runs,** drive it with the
stick while the box waits for Continue, or pause it, carry it and Resume. Don't lift it while it balances.

**After each run it drives back to its start by itself** and turns the way it faced, so it only has to be moved when the text
names a new start. It goes by its wheels and gyro, which can't see the tyres creeping sideways, so nudge it back if it is off, and note how far and which way. If it fell
during the run it doesn't know the way any more: put it back yourself.

## The room

1.7 m wide and 2.2 m long. One of the 1.7 m walls is the **back**, the other the **front**; the robot always starts facing the
front. Left and right are as the robot sees them.

```
              FRONT (1.7 m)
        +-----------------------+
        |                       |
        |                       |
  LEFT  |                       |  RIGHT
 (2.2 m)|           M           |  (2.2 m)
        |                       |
        |      ^    ^    ^      |
        |      L    B    R      |      50 cm from the back wall
        |                       |
        +-----------------------+
              BACK (1.7 m)
```

| Start | Where |
|---|---|
| L: BACK LEFT | 50 cm from the back wall, 50 cm from the left wall |
| R: BACK RIGHT | 50 cm from the back wall, 50 cm from the right wall |
| B: BACK MIDDLE | 50 cm from the back wall, halfway between the sides |
| M: MIDDLE OF THE ROOM | In the middle |

## 1. Turning: `turning.json`

Each run: straight on (1.2 s, or 1.6 s at 0.9 m/s, to be at full speed before it turns), two circles, stop, and back
to where it started. It keeps at
least 26 cm from every wall (`python tools/test_room.py`). Between runs it only has to move once, before run 4.

| Run | Speed | Turn rate | Circle | Start | Sideways, of what tips it over |
|---|---|---|---|---|---|
| 1 | 0.5 m/s | 180 °/s right | 32 cm across | BACK LEFT | 27 % |
| 2 | 0.9 m/s | 120 °/s right | 86 cm | BACK LEFT | 33 % |
| 3 | 0.9 m/s | 180 °/s right | 57 cm | BACK LEFT | 49 % |
| 4 | 0.9 m/s | 120 °/s left | 86 cm | BACK RIGHT | 33 % |
| 5 | 0.9 m/s | 180 °/s left | 57 cm | BACK RIGHT | 49 % |

The last column is $v\,\dot\psi$ against $g\,\frac{b/2}{h}$ = 5.7 m/s², with the track $b$ = 90 mm and the centre of
mass $h$ = 77 mm above the floor (estimated until the CAD is done).

What the recordings tell apart:

| Cause | Shows as | Then |
|---|---|---|
| The outer wheel at its current limit | Time at the limit at 0.8 A; less wobble at 1.2 A | Balance goes first at the limit (D-3), or a higher limit |
| Heading and balance upsetting each other | Tilt and turn rate wobble at the same frequency, no time at the limit | Heading gains from a yaw model (W-2) |
| Too sudden into the turn | Large tilt going in, then it settles | A softer turn ramp |
| A wheel losing its grip | "A wheel lost its grip": the wheels' speeds stop matching the gyro's turn rate, and one races ahead | Leave the slipping wheel out of the speed the balance uses |

**Result, 2026-12-23** (0.15.1, on carpet; [report](../../test-results/driving/report-20261223-turning.txt)): a wheel losing its
grip, on bumps where furniture had stood. It happened only at 0.9 m/s, for 0.1 s at a time, with the inner wheel up to
99 rad/s where rolling is 31. The current limit wasn't the cause: turning takes up to 0.46 A. **0.16.0 leaves the slipping wheel
out** ([how it works](how-it-works.md#speed-over-the-floor)): run again the same day, no falls, a wobble of 0.10 to 0.15°, and one
short slip that reached 46 rad/s ([report](../../test-results/driving/report-20261223-0.16.0.txt)). The same on 0.17.0, apart from
the IMU dropping out twice (H-1; [report](../../test-results/driving/report-20261223-0.17.0.txt)). On 0.17.1 all five runs
went through: 0.09 to 0.21° ([report](../../test-results/driving/report-20261223-0.17.1.txt)).

## 2. Surfaces: `surfaces.json`

Each run: forward about 90 cm, stop, back to the start, stop. Start: BACK MIDDLE; for runs 2 and 3, moved sideways until the
bumps are straight ahead.

| Run | Where | Speed |
|---|---|---|
| 1 | The smoothest strip of the carpet | 0.5 m/s |
| 2, 3 | Across the bumps where furniture stood | 0.5, 0.8 m/s |
| 4, 5 | Over a rug laid 30 cm in front of it: onto it and off, both ways | 0.4, 0.5 m/s |
| 6 | The same with the rug turned about 45°, so one wheel meets it first | 0.5 m/s |

**Result, 2026-12-23** (0.16.0, a thick shaggy rug; [report](../../test-results/driving/report-20261223-0.16.0.txt)): no trouble with
the bumps. On the rug at 0.5 m/s it shook at 16–18 Hz, about 60 °/s of tilt rate, and at an angle it fell. **0.17.0** takes the fast part of its
speed from the accelerometer against that ([how it works](how-it-works.md#speed-over-the-floor)). Run again the same day
([report](../../test-results/driving/report-20261223-0.17.0.txt)): no falls, and the shaking on the rug down from 23 to 5 °/s, about
what the carpet gives (2 to 6).

At 0.3 m/s it didn't get onto the rug, and that is its limit: it can only push as hard as it leans, and the ring rests on
the rug's edge at about 11°. In simulation 0.4 m/s gets it over nearly every time, so run 4 is now 0.4 m/s. On 0.17.1 it crossed at 0.4 and 0.5 m/s and at an angle
([report](../../test-results/driving/report-20261223-0.17.1.txt)).

A hard floor would be a third surface, but there is none in the room it is tested in.

## 3. Heading: `heading.json`

After driving, the robot ended up to 30 cm from its start and not parallel to the wall, while it believed it was back
(0.17.1). Each run leaves only some of the possible causes, and strips of tape beside the wheels show how far it is really off.
Write that down after each run.

| Run | What it does | If it ends off its marks |
|---|---|---|
| 1 | Stands still for a minute | Always turned the same way: the gyro's offset. 0.2 °/s, as on 0.17.1, would be 12° |
| 2, 3 | Ten turns on the spot, right then left | Turned too far or too little both times: the gyro's scale. 1 % is 36° |
| 4, 5 | Fast circles, right then left (runs 2 and 4 of `turning.json`) | Straight after runs 1 to 3, but beside its start: the tyres creep sideways |

It starts lying still, so the gyro's offset is fresh.

**Result, 2026-12-23** (0.18.0, on carpet, against the tape by the user; [report](../../test-results/driving/report-20261223-0.18.0.txt)).
The heading is fixed: parallel after every run, and the offset in use (0.25 °/s) is the real one (0.22 to 0.28). What is left is
moving sideways without the wheels seeing it:

| Run | Ended (tape) | It believed | Missed | Of the way its wheels rolled |
|---|---|---|---|---|
| Still, 60 s | 30 to 35 mm back | 4 mm forward | 36 mm | (it hardly rolls) |
| Turns, right | 100 mm right, 20 forward | 2 right, 21 forward | 102 mm | 2.4 % |
| Turns, left | 115 mm right, 10 forward | 3 left, 5 forward | 118 mm | 2.8 % |
| Circles, right | 175 mm right, 120 forward | 9 right, 13 back | 213 mm | 2.8 % |
| Circles, left | 240 mm right, 115 forward | 28 right, 15 back | 249 mm | 3.2 % |

It always ends toward the same side of the **room**, whichever way it turned. Over ten whole turns anything in the robot (tyre size,
gyro scale, a heavier side) points every way equally and cancels, so the cause is in the floor. **Confirmed the same evening** by
doing the whole test again facing the BACK wall ([report](../../test-results/driving/report-20261223-0.18.0-heading-turned.txt)):
it now ended to its left, the same side of the room.

What the floor moved it, in mm for each metre its wheels rolled (tape less what it believed):

| Run | Facing the front: to the FRONT, to the RIGHT | Facing the back: to the FRONT, to the RIGHT |
|---|---|---|
| Turns, right | 0, 24 | 7, 23 |
| Turns, left | 1, 28 | 16, 17 |
| Circles, right | 17, 22 | 10, 33 |
| Circles, left | 17, 28 | 12, 25 |

On average 10 to the front and 25 to the right: **2.7 % of the way its wheels rolled**. The floor slopes 0.5° between left and right
and 0.2° between front and back (user, bubble level).

**Slope or pile: not settled.** By the level the low side is the RIGHT, the way it moved, so the slope alone could explain it. The
robot disagrees. Standing on two wheels, its side lean λ is the slope across it, so turning on the spot shows the slope: in three of
the four turning runs λ swings by 0.36 to 0.55° once a turn, the same size as the level says, but with the low side at the LEFT; so
does what the motors have to push against. If the robot is right, it moved uphill and the carpet's pile did it. One of the two has
its sign wrong. The user won't measure it further (2026-12-23), so it stays open. What would settle it: read the level at the same spot, then again turned end for end (that takes out its own error), and check
the sign of λ with a card under one wheel. Until then nothing may correct for the slope by λ. The wheels and gyro
see neither slope nor pile move it; that takes a sensor that sees the floor or the room (roadmap P-12).

**Standing still** it creeps too: 5 to 35 mm in a minute, 50 mm in four, with the wheels hardly turning.

Not the tyres' size: they are 58 mm across, as the firmware has it (measured by the user), a wrong size cancels between the
way out and back, and on smooth carpet left and right agree within 0.1 %. While it turns, the wheels do say 2 to 14 % more than the gyro,
because tyres 15 mm wide scrub; the heading comes from the gyro, so that does no harm.

## Afterwards

Put the results files (`sbr-turning-at-speed-….json`, `sbr-surfaces-….json`, `sbr-heading-….json`) in `test-results/driving/`. Git ignores them there,
because they hold the robot's Wi-Fi details. The numbers:

```
python tools/drive_report.py <results files>
```

| Number | From |
|---|---|
| Wobble | RMS and strongest frequency between 0.7 and 15 Hz, the slow trend taken out, once it has settled into the turn (0.5 s) |
| Tilt off its target | Tilt minus target tilt; the target includes the lean to speed up and brake |
| At the limit | Time a wheel's current command was at the current limit |
| Shaking (surfaces) | RMS of the tilt rate above about 10 Hz, over the whole drive one way |
| Grip | Turn rate from the gyro against $\frac{r_w}{b}(\omega_R - \omega_L)$ from the wheels; 100 % is no slip. This is the average: short slips are listed on their own, from 8 rad/s between the two |
| Current to keep going | Mean of both wheels together at steady speed. Bumps minus smooth carpet is what the bumps cost |
| Gyro offset about the vertical | In use: raw gyro less the turn rate, while balancing. Lying still: the real one, if the file has it. Drift: slope of the heading over the starts, if you line it up the same way each time. The first two should agree within 0.05 °/s |
| Latency | INT1 to the current frame queued, since the test began (turning only; it resets the counters) |
