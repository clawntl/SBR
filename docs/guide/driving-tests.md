# Driving tests: turning and surfaces

Two recordings to find out what to fix. They have no pass or fail.

| Test | File | For | Time | Space |
|---|---|---|---|---|
| Turning at speed | `turning.json` | The wobble in fast turns (roadmap W-15) | 4 min | Flat hard floor: 2 m in front, 1.5 m each side |
| Surfaces | `surfaces.json` | Rugs, carpet and their edges (W-13) | 4 min | A rug at least 1 m long, with 1 m of hard floor before its edge |

## Before you start

- **Firmware 0.15.1** or later: before it, a fall ends the whole test and loses that recording.
- **USB unplugged**, batteries over 50 %, the **Normal** profile (or yours with the Speed curve on).
- **Developer mode** on (Settings, Advanced), then Log tab, **Load…**, the file from
  [tools/web-tests](../../tools/web-tests/README.md), **Start**.
- Stay close enough to catch it: the fast runs may make it fall.

**If it falls or lets go,** stand it up and press **Resume**. The test goes on with the next run, and keeps the recording of
the fall. That includes the IMU dropping out (H-1): tell Claude which run it was. **To move the robot between runs,** drive it with the
stick while the box waits for Continue, or pause it, carry it and Resume. Don't lift it while it balances.

## 1. Turning: `turning.json`

Each run: straight on for 1.2 s, a circle for 4 s, stop, and straight back to where it started.

| Run | Speed | Turn rate | Circle | Current limit | Sideways, of what tips it over |
|---|---|---|---|---|---|
| 1 | 0.5 m/s | 90 °/s right | 64 cm across | 0.8 A | 14 % |
| 2 | 0.5 m/s | 180 °/s left | 32 cm | 0.8 A | 27 % |
| 3 | 0.9 m/s | 90 °/s left | 115 cm | 0.8 A | 25 % |
| 4, 5 | 0.9 m/s | 180 °/s, both ways | 57 cm | 0.8 A | 49 % |
| 6, 7 | 0.9 m/s | 180 °/s, both ways | 57 cm | **1.2 A** | 49 % |

At the end, feel the motors. The last column is $v\,\dot\psi$ against $g\,\frac{b/2}{h}$ = 5.7 m/s², with the track
$b$ = 90 mm and the centre of mass $h$ = 77 mm above the floor (estimated until the CAD is done).

What the recordings tell apart:

| Cause | Shows as | Then |
|---|---|---|
| The outer wheel at its current limit | Time at the limit at 0.8 A; less wobble at 1.2 A | Balance goes first at the limit (D-3), or a higher limit |
| Heading and balance upsetting each other | Tilt and turn rate wobble at the same frequency, no time at the limit | Heading gains from a yaw model (W-2) |
| Too sudden into the turn | Large tilt going in, then it settles | A softer turn ramp |
| The inner wheel slipping | Turns clearly less than its wheels say | A limit on turn rate at speed |

## 2. Surfaces: `surfaces.json`

Each run: forward, stop, back, stop.

| Run | Where | Speed |
|---|---|---|
| 1 | Hard floor only | 0.5 m/s |
| 2 | Rug only | 0.5 m/s |
| 3, 4, 5 | From 40 cm before the edge onto the rug, and back off | 0.3, 0.5, 0.8 m/s |
| 6 | The same, turned about 45° to the edge, so one wheel meets it first | 0.5 m/s |

## Afterwards

Put the results files (`sbr-turning-at-speed-….json`, `sbr-surfaces-….json`) in `test-results/driving/`. Git ignores them there,
because they hold the robot's Wi-Fi details. The numbers:

```
python tools/drive_report.py <results files>
```

| Number | From |
|---|---|
| Wobble | RMS and strongest frequency between 0.7 and 15 Hz, the slow trend taken out, once it has settled into the turn (0.5 s) |
| Tilt off its target | Tilt minus target tilt; the target includes the lean to speed up and brake |
| At the limit | Time a wheel's current command was at the current limit |
| Grip | Turn rate from the gyro against $\frac{r_w}{b}(\omega_R - \omega_L)$ from the wheels; 100 % is no slip |
| Current to keep going | Mean of both wheels together at steady speed. Rug minus hard floor is the rug's drag |
| Latency | INT1 to the current frame queued, since the test began (turning only; it resets the counters) |
