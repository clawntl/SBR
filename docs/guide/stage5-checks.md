# Stage 5 checks: what to do

Test files run the Stage 5 checks (roadmap C-1 to C-4) from the page. Each tells you what to do step by step and
saves a results file at the end.

**Where it stands (2026-12-22, run on 0.11.0 to 0.12.1):** all four checks passed. C-1, 10 minutes on 0.12.1: no
missed cycles, latency 151 µs on average and 248 µs at worst, against the 300 µs target. 0.12.0 averaged 303–337 µs;
0.12.1 keeps the cycle's code in internal RAM (roadmap D-10). Results: [test-results/stage5](../../test-results/stage5/).

## Before you start

- **Firmware 0.12.1** or later on the robot (Updates tab).
- **Battery charged** (the chip at the top over 50 %), and set on the drivers as **3S Li-ion** (Drivers, Power). The
  battery guard needs that setting.
- **Developer mode** on (Settings, Advanced): the **Automated tests** card is then on the Log tab.
- The phone or PC on the robot's own network, **screen timeout long** (10 minutes or more), the page open on this
  device only.
- The test files are in [tools/web-tests](../../tools/web-tests/README.md). Copy the `stage5-*.json` ones to the
  phone, or run the tests from the PC.

Each test: Log tab, **Load…**, choose the file, **Start**, then follow the box at the top of the card. **Stop test**
ends it at any time (the robot keeps balancing); **Pause** at the top stops the motors. **Don't reload the page**
while a test runs: that ends it and loses its results (the browser asks first). After a Wi-Fi drop the page
reconnects by itself; if the phone left the robot's network, join it again in the phone's Wi-Fi settings.

## 1. Timing (C-1, C-3): `stage5-timing.json`, 12 minutes

Where: on the floor, room around it. You do: stand it up, then hands off for 10 minutes; catch it if it falls.

It measures the control loop for 10 minutes, records 60 s of every cycle, and checks that **Save** is refused while
it balances. Pass: no missed cycles, latency measured (target under 300 µs).

## 2. Wi-Fi (C-2): `stage5-wifi.json`, 13 minutes

Where: the MIDDLE OF THE ROOM ([the room](driving-tests.md#the-room)). You need a **hotspot you can switch off** (a second phone, or Windows
Mobile hotspot on the PC) and, if you can, a **computer on that hotspot** to ping the robot.

1. **Part A, no Wi-Fi traffic** (3 min): nothing to do. The page goes offline by itself for 3 minutes (the robot
   gets no messages at all), then reconnects.
2. **Part B, joined** (3 min): it pauses; join the robot to the hotspot (Settings, Wi-Fi; this device stays on the
   robot's own network). Once joined, the Wi-Fi card shows a line under the hotspot's name: signal, the robot's
   name (`sbr-xxxx.local`) and its **address** on the hotspot (a number like `192.168.137.23`). On the computer,
   start `ping -t 192.168.137.23` with that number (`ping` without `-t` on a Mac). Stand it up again.
3. **Part C, network gone** (3 min): switch the hotspot off when it says; the page then drives the robot gently back
   and forth while it keeps trying to rejoin. Stay close.

If the IMU drops out for a moment while it drives (about 0.1 s, the light flashes red), the test carries on and
notes it; if it stops balancing for longer than 0.5 s, the test stops. **`stage5-wifi-driving.json`** (4 minutes)
runs part C on its own: join the robot to the hotspot first if it isn't still joined.

Afterwards forget the hotspot in Settings, Wi-Fi, or switch it back on. Pass: every gap between two motor commands
under 2 periods (2.08 ms). If the CANable is on the bus, CAN Bench's gap monitor on `0x010` during the test gives the
same number from the bus side; save its report too.

## 3. Gyro spectrum (C-4): `stage5-spectrum.json`, 1.5 minutes

Where: in 1.7 × 2.2 m, starting BACK MIDDLE ([the room](driving-tests.md#the-room)). You do: stand it up, then hands off; stay
close enough to catch it.

It records every control cycle for 60 s while it stands still, drives back and forth at three speeds (up to
0.8 m/s) and spins on the spot. Pass: the spectrum is reported (it shows any frame resonance in the range it
really runs in).

With a stand that holds it upright, tyres off the floor, `stage5-spectrum-stand.json` does the same with the wheels
spun up to full speed by test currents. There is no stand yet, so it isn't needed now.

## 4. Latency breakdown (C-1): `stage5-latency.json`, 2 minutes

Where: on the floor, room around it. You do: stand it up, hands off for 1 minute; then hold it upright, wheels on the
floor, while it pauses, and lay it down.

The latency from an IMU sample to the current frame was 355 µs on average, over the 300 µs target. Firmware 0.12.0
times each part of the control cycle (table below); this test reads those times for 60 s balancing and 30 s paused,
so the report shows which part takes the time, and what balancing adds.

| Part | What it covers, in the order the cycle runs |
|---|---|
| `wake` | From the IMU's INT1 edge to the control task running |
| `misc` | Requests from the page and the settings blend, before the IMU read; wheel angle and gyro zero after the CAN read (until 0.17.1 heading drift too) |
| `spi` | The FIFO status and data reads on SPI (10 MHz): two transfers a cycle since 0.12.1, three before |
| `est` | The rest of the FIFO drain: decoding the samples and the gravity filter |
| `can` | Reading the drivers' CAN frames and updating the links |
| `ctl` | The safety gate, the controller and queuing the current frame |

`wake` + `misc` + `spi` + `est` + `can` + `ctl` is the latency (INT1 to the current frame queued). Mean and maximum of
each count from the last `timingReset` (the console's `timing`); `drv` on the console prints them too.

## Afterwards

Each test saves `sbr-stage-5-…-<date>.json` (Downloads). Put them in the repo's top folder for Claude, or read them
yourself:

```
python tools/stage5_report.py sbr-stage-5-*.json --svg spectra
```

It prints each check's numbers and draws the spectra into `spectra/`. Kept results go gzipped into
`test-results/stage5/` (the report reads `.json.gz` too) with the report's text beside them. Git ignores the results
files: they hold the robot's network password and the names of networks nearby, and the repository is public.

## Also worth trying: the new cut-outs (0.11.0)

- **Runaway**: while it balances, lift it by the top, wheels away from you. The wheels speed up, then stop within
  about 0.3 s; the page says "Wheels ran away: motors off". Seen working on 2026-12-22: picked up during the Wi-Fi
  test, the wheels reached 137 rad/s and the motors were cut.
- **Battery**: nothing to do. Below about 10.2 V the page says "Battery low"; at 9.0 V it stops driving, holds still
  for 5 s and lets go onto its rings, and won't start again until charged.

The IMU breakout's connection is still intermittent: if a test stops with the light bright red, check its wires
first.
