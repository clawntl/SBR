#!/usr/bin/env python3
"""Stage 3 hardware acceptance tests (spec §10, Stage 3), guided and recorded.

Drives the firmware's USB console: walks you through the accelerometer
calibration (0.13.0 on), the angle-jig test, the slide test and the swing test, waits for the robot to settle, averages theta,
and writes the results with pass/fail to test-results/stage3/:
  <date>_<time>.md    summary tables (acceptance against spec limits)
  <date>_<time>.json  everything parsed
  <date>_<time>.log   raw serial transcript

Run it with PlatformIO's Python (it already has pyserial):
  & "$env:USERPROFILE\\.platformio\\penv\\Scripts\\python.exe" tools\\stage3_test.py
Options: --port COM17, --tests angle,slide,swing, --warmup 120 (s), --still-std 0.02 (deg)
Calibrate, then check (roadmap W-29, C-6): --tests accelcal,angle

Close any other serial monitor first (the port can only be opened once).
Uses only the existing console commands: ver, imu, zero, peak, stream e/off, diag on/off, accelcal
(firmware 0.12.0 on runs the no-comp filter and the SFLP gravity vector only with `diag on`).
"""
import argparse
import json
import math
import queue
import re
import statistics
import sys
import threading
import time
from datetime import datetime
from pathlib import Path

try:
    import serial
    from serial.tools import list_ports
except ImportError:
    sys.exit("pyserial missing: run this with PlatformIO's Python "
             "(%USERPROFILE%\\.platformio\\penv\\Scripts\\python.exe)")

ESPRESSIF_VID = 0x303A
REPO = Path(__file__).resolve().parent.parent
RESULTS_DIR = REPO / "test-results" / "stage3"

ANGLE_LIMIT_DEG = 0.5   # spec: jig error <= 0.5 deg everywhere, 180 included
SWING_LIMIT_DEG = 1.0   # spec: swing peak error with compensation <= 1 deg, below SFLP's
WRONG_FACE_DEG = 5.0    # a reading this far off is probably the wrong face

F = r"[+-]?\d+(?:\.\d+)?"
RE_STREAM = re.compile(rf"^({F});({F});({F})$")  # stream e: lambda;theta;psi
RE_BANNER = re.compile(r"^(.+) (\S+) \(stage (\d+)\), git (\S+)")
RE_RATE = re.compile(rf"({F}) samples/s \(IMU ODR ({F}) Hz")
RE_COUNTS = re.compile(r"overruns (\d+), late (\d+), unpaired (\d+), bad tags (\d+), SPI errors (\d+)")
RE_TS = re.compile(rf"IMU timestamp ({F}) ticks/sample.*dt glitches (\d+)")
RE_EST = re.compile(rf"EST: theta ({F}) deg \(no comp ({F}), SFLP ({F})\), lean ({F}) deg, "
                    r"(wheel mode|ring mode), (.*)$")
RE_THC = re.compile(rf"wheels touch for \|theta\| < ({F}) deg")
RE_BIAS = re.compile(rf"gyro bias ({F}) ({F}) ({F}) dps, accel trust ({F}), mounting offset ({F}) deg")
RE_ZERO = re.compile(rf"zero: theta was ({F}) deg; mounting offset ({F}) -> ({F}) deg, (.*)$")
RE_CAL = re.compile(rf"accelcal: (stored|fit|REFUSED) offset ({F}) ({F}) ({F}) mg, scale ({F}) ({F}) ({F})")
RE_POSE = re.compile(rf"accelcal: (?:pose (\d+) ({F}) ({F}) ({F}) g, \|a\| ({F}) g|pose not taken: (.*)|(refused.*))$")
RE_FACES = re.compile(r"accelcal: (\d+) poses?; faces(.*); missing(.*)$")
RE_RMS = re.compile(rf"accelcal: rms ({F}) mg over (\d+) poses, axes(.*)$")
RE_FIT_END = re.compile(r"accelcal: (saved|NOT SAVED.*|out of range.*|too few.*|no fit|refused.*)")
RE_PEAK = re.compile(rf"peak over ({F}) s, swing \+-({F}) deg: theta ({F}) deg, "
                     rf"no comp ({F}) deg, SFLP ({F}) deg")


def wrap180(a):
    return (a + 180.0) % 360.0 - 180.0


def angle_mean(values):
    """Mean of angles in degrees, safe across +-180."""
    ref = values[0]
    return wrap180(ref + statistics.fmean(wrap180(v - ref) for v in values))


def angle_std(values):
    ref = values[0]
    return statistics.pstdev([wrap180(v - ref) for v in values])


class Link:
    """Serial console: a reader thread splits stream-e samples from other lines."""

    def __init__(self, port, log_path):
        self.ser = serial.Serial()
        self.ser.port = port
        self.ser.baudrate = 115200
        self.ser.timeout = 0.1
        self.ser.dtr = False  # don't reset the board on open
        self.ser.rts = False
        self.ser.open()
        self.log = open(log_path, "w", encoding="utf-8")
        self.t0 = time.monotonic()
        self.lines = queue.Queue()
        self.samples = []  # (t, lambda, theta, psi)
        self.lock = threading.Lock()
        self.running = True
        self.thread = threading.Thread(target=self._reader, daemon=True)
        self.thread.start()

    def _stamp(self):
        return f"{time.monotonic() - self.t0:9.3f}"

    def _reader(self):
        buf = b""
        while self.running:
            try:
                chunk = self.ser.read(4096)
            except serial.SerialException:
                self.running = False
                break
            if not chunk:
                continue
            buf += chunk
            while b"\n" in buf:
                raw, buf = buf.split(b"\n", 1)
                line = raw.decode("utf-8", errors="replace").rstrip("\r")
                self.log.write(f"{self._stamp()} < {line}\n")
                m = RE_STREAM.match(line)
                if m:
                    with self.lock:
                        self.samples.append((time.monotonic(), float(m[1]), float(m[2]), float(m[3])))
                else:
                    self.lines.put(line)

    def close(self):
        self.running = False
        try:
            self.send("stream off")
        except serial.SerialException:
            pass
        time.sleep(0.2)
        self.ser.close()
        self.log.close()

    def send(self, cmd):
        self.log.write(f"{self._stamp()} > {cmd}\n")
        self.log.flush()
        self.ser.write((cmd + "\n").encode())

    def drain(self):
        while not self.lines.empty():
            self.lines.get_nowait()

    def command(self, cmd, until, timeout=5.0):
        """Send cmd, collect lines until one matches `until`. Returns (lines, match)."""
        self.drain()
        self.send(cmd)
        got = []
        end = time.monotonic() + timeout
        while time.monotonic() < end:
            try:
                line = self.lines.get(timeout=0.1)
            except queue.Empty:
                if not self.running:
                    raise RuntimeError("serial port closed (board reset or unplugged?)")
                continue
            got.append(line)
            m = until.search(line)
            if m:
                return got, m
        raise TimeoutError(f"no answer to '{cmd}' (got: {got[-3:]})")

    # stream e sampling
    def stream_on(self):
        with self.lock:
            self.samples.clear()
        self.send("stream e")

    def stream_off(self):
        self.send("stream off")
        time.sleep(0.15)

    def recent(self, seconds):
        cutoff = time.monotonic() - seconds
        with self.lock:
            return [s for s in self.samples if s[0] >= cutoff]


# ---------------------------------------------------------------- firmware calls

def read_banner(link):
    lines, m = link.command("ver", RE_BANNER, timeout=5)
    return {"name": m[1], "version": m[2], "stage": int(m[3]), "git": m[4]}


def read_imu(link):
    lines, _ = link.command("imu", RE_BIAS, timeout=6)
    r = {}
    for line in lines:
        if m := RE_RATE.search(line):
            r["samples_per_s"], r["odr_hz"] = float(m[1]), float(m[2])
        if m := RE_COUNTS.search(line):
            r.update(overruns=int(m[1]), late=int(m[2]), unpaired=int(m[3]),
                     bad_tags=int(m[4]), spi_errors=int(m[5]))
        if m := RE_TS.search(line):
            r["ticks_per_sample"], r["dt_glitches"] = float(m[1]), int(m[2])
        if m := RE_EST.search(line):
            r.update(theta=float(m[1]), theta_nocomp=float(m[2]), theta_sflp=float(m[3]),
                     lean=float(m[4]), mode=m[5], pose=m[6])
        if m := RE_THC.search(line):
            r["theta_c"] = float(m[1])
        if m := RE_BIAS.search(line):
            r.update(gyro_bias_dps=[float(m[1]), float(m[2]), float(m[3])],
                     accel_trust=float(m[4]), mount_offset=float(m[5]))
    return r


def measure_still(link, still_std, settle_window=2.0, average_window=3.0, timeout=45.0):
    """Wait until theta is steady, then average it. None on timeout."""
    link.stream_on()
    try:
        start = time.monotonic()
        last_note = 0.0
        while True:
            time.sleep(0.25)
            elapsed = time.monotonic() - start
            win = link.recent(settle_window)
            if elapsed > 1.0 and len(win) < 20:
                raise RuntimeError("no stream e data (control task not running?)")
            if len(win) >= 0.8 * 50 * settle_window:
                th = [s[2] for s in win]
                if angle_std(th) < still_std and abs(wrap180(max(th) - min(th))) < 6 * still_std:
                    break
            if elapsed > timeout:
                return None
            if elapsed - last_note > 5.0 and elapsed > 4.0:
                print("    waiting for the robot to be still (hands off)...")
                last_note = elapsed
        time.sleep(average_window)
        win = link.recent(average_window)
    finally:
        link.stream_off()
    th = [s[2] for s in win]
    lam = [s[1] for s in win]
    return {"theta": angle_mean(th), "theta_std": angle_std(th),
            "lean": statistics.fmean(lam), "n": len(win)}


def peak_run(link, seconds, go_text):
    link.command("peak start", re.compile(r"peak: started"), timeout=3)
    print(f"    {go_text}")
    for left in range(seconds, 0, -1):
        print(f"    {left:2d} s", end="\r", flush=True)
        time.sleep(1.0)
    print("    stop.      ")
    _, m = link.command("peak", RE_PEAK, timeout=3)
    return {"seconds": float(m[1]), "swing": float(m[2]), "theta": float(m[3]),
            "nocomp": float(m[4]), "sflp": float(m[5])}


# ---------------------------------------------------------------- user interaction

def ask(prompt, choices="", default=""):
    """Enter = default. choices: allowed single letters."""
    while True:
        a = input(f"  {prompt} ").strip().lower()
        if a == "":
            return default
        if a[:1] in choices:
            return a[:1]
        print(f"    (Enter, or one of: {', '.join(choices)})")


# ---------------------------------------------------------------- tests

def angle_test(link, args, results, save):
    print("\n=== Angle test (jig plates on) ===")
    print("  Keep the robot on the same spot facing the same way all through:")
    print("  roll it over from face to face, never lift and turn it round.")
    rows = results.setdefault("angle", {"rows": []})["rows"]
    rows.clear()

    ask("Stand it on the 0 face, let go, then press Enter.")
    m = measure_still(link, args.still_std)
    if m is None:
        print("  Never settled; check nothing is touching it and rerun.")
        return
    _, z = link.command("zero", RE_ZERO, timeout=5)
    results["angle"]["zero"] = {"theta_before": float(z[1]), "offset_old": float(z[2]),
                                "offset_new": float(z[3]), "status": z[4]}
    print(f"  zero: theta was {float(z[1]):+.2f} deg, mounting offset now {float(z[3]):+.2f} deg ({z[4]})")
    time.sleep(1.0)

    # One full turn, always rolling the same way.
    sequence = [("0", 0), ("10", 10), ("45", 45), ("90", 90), ("135", 135), ("180", 180),
                ("135", 225), ("90", 270), ("45", 315), ("10", 350), ("0", 360)]
    side = 0
    i = 0
    while i < len(sequence):
        label, nominal = sequence[i]
        if i == 0:
            print("  Measuring the 0 face again after zero (hands off)...")
        else:
            if i == 1:
                prompt = "Roll it onto a '10' face (either side), let go, press Enter."
            elif nominal <= 180:
                prompt = f"Keep rolling the same way onto '{label}', let go, press Enter."
            elif nominal == 360:
                prompt = "Keep rolling the same way back onto '0', let go, press Enter."
            else:
                prompt = f"Keep rolling the same way onto '{label}' on the other side, let go, press Enter."
            a = ask(prompt + "  [s = skip, q = stop]", "sq")
            if a == "q":
                break
            if a == "s":
                i += 1
                continue
        m = measure_still(link, args.still_std)
        if m is None:
            print("    Never settled; try again.")
            continue
        if side == 0 and nominal % 180 != 0:
            # The first tilted face sets which way theta runs for this roll.
            positive = m["theta"] >= 0
            side = 1 if positive == (nominal < 180) else -1
            print(f"    rolling direction: theta {'positive' if side > 0 else 'negative'} first")
        expected = wrap180((side or 1) * nominal)
        err = wrap180(m["theta"] - expected)
        imu = read_imu(link)
        row = {"face": label, "expected": expected, "theta": m["theta"], "error": err,
               "theta_std": m["theta_std"], "lean": m["lean"],
               "theta_nocomp": imu.get("theta_nocomp"), "theta_sflp": imu.get("theta_sflp"),
               "mode": imu.get("mode"), "pose": imu.get("pose"),
               "pass": abs(err) <= ANGLE_LIMIT_DEG}
        print(f"    theta {m['theta']:+8.2f} deg  expected {expected:+7.1f}  error {err:+.2f}  "
              f"(noise {m['theta_std']:.3f}, lean {m['lean']:+.2f}, {imu.get('mode')})  "
              f"{'PASS' if row['pass'] else 'FAIL'}")
        if abs(err) > WRONG_FACE_DEG and i > 0:
            if ask(f"That's {err:+.1f} deg off: wrong face? [r = redo (default), a = keep]",
                   "ra", "r") == "r":
                continue
        rows.append(row)
        save()
        i += 1

    done = [r for r in rows]
    results["angle"]["pass"] = bool(done) and all(r["pass"] for r in done) and len(done) == len(sequence)
    results["angle"]["complete"] = len(done) == len(sequence)
    print(f"  Angle test: {'PASS' if results['angle']['pass'] else 'NOT PASSED'} "
          f"({len(done)}/{len(sequence)} faces, worst error "
          f"{max((abs(r['error']) for r in done), default=float('nan')):.2f} deg)")


def accelcal_test(link, args, results, save):
    print("\n=== Accelerometer calibration (jig plates on) ===")
    print("  Each face is one still pose. Roll it from face to face as in the angle test;")
    print("  then, if you can, lay it on each ring's side (the axle upright) for the third axis.")
    cal = results.setdefault("accelcal", {"poses": []})
    cal["poses"].clear()
    _, m = link.command("accelcal", RE_CAL, timeout=3)
    cal["before"] = {"offset_mg": [float(m[2]), float(m[3]), float(m[4])],
                     "scale": [float(m[5]), float(m[6]), float(m[7])]}
    _, m = link.command("accelcal start", re.compile(r"accelcal: (0 poses|refused.*)"), timeout=3)
    if m[1].startswith("refused"):
        print("  Refused: the robot isn't Disabled. Stop it (`stop`) and rerun.")
        return

    faces = [("0", "Stand it on the 0 face"), ("45", "Roll it onto '45'"), ("90", "Keep rolling onto '90'"),
             ("135", "Keep rolling onto '135'"), ("180", "Keep rolling onto '180'"),
             ("135", "Keep rolling onto '135' on the other side"), ("90", "Keep rolling onto '90' on the other side"),
             ("45", "Keep rolling onto '45' on the other side"),
             ("side", "Lay it on one ring's side, axle upright (s = skip both sides)"),
             ("other side", "Turn it over onto the other ring's side")]
    i = 0
    while i < len(faces):
        label, prompt = faces[i]
        a = ask(prompt + ", let go, press Enter.  [s = skip, q = stop]", "sq")
        if a == "q":
            break
        if a == "s":
            i += 2 if label == "side" else 1
            continue
        if "side" in label:
            time.sleep(2.0)  # theta means nothing with the axle upright: the firmware checks it's still
        elif measure_still(link, args.still_std) is None:
            print("    Never settled; try again.")
            continue
        lines, m = link.command("accelcal add", RE_POSE, timeout=12)
        if m[7]:
            print("  Refused: the robot isn't Disabled.")
            return
        if m[6]:
            print(f"    pose not taken: {m[6]}; try again (hands off).")
            continue
        pose = {"face": label, "accel_g": [float(m[2]), float(m[3]), float(m[4])], "norm_g": float(m[5])}
        try:
            lines.append(link.lines.get(timeout=1))  # the faces line follows the pose
        except queue.Empty:
            pass
        for line in lines:
            if f := RE_FACES.search(line):
                pose["faces"], pose["missing"] = f[2].strip(), f[3].strip()
        cal["poses"].append(pose)
        print(f"    {pose['accel_g'][0]:+.4f} {pose['accel_g'][1]:+.4f} {pose['accel_g'][2]:+.4f} g, "
              f"|a| {pose['norm_g']:.4f} g;  faces {pose.get('faces', '?')}")
        save()
        i += 1

    lines, m = link.command("accelcal fit", RE_FIT_END, timeout=5)
    cal["status"] = m[1]
    for line in lines:
        if c := RE_CAL.search(line):
            cal["fit"] = {"offset_mg": [float(c[2]), float(c[3]), float(c[4])],
                          "scale": [float(c[5]), float(c[6]), float(c[7])]}
        if r := RE_RMS.search(line):
            cal["rms_mg"], cal["axes"] = float(r[1]), r[3].strip()
    cal["pass"] = m[1] == "saved"
    if "fit" in cal:
        f = cal["fit"]
        print(f"  Fit: offset {f['offset_mg'][0]:+.1f} {f['offset_mg'][1]:+.1f} {f['offset_mg'][2]:+.1f} mg, "
              f"scale {f['scale'][0]:.4f} {f['scale'][1]:.4f} {f['scale'][2]:.4f}, "
              f"rms {cal.get('rms_mg', float('nan')):.2f} mg, axes {cal.get('axes', '?')}")
    print(f"  Calibration: {m[1]}")


def slide_test(link, args, results, save):
    print("\n=== Slide test (jig plates on) ===")
    print("  Push the robot back and forth along the table in its forward direction,")
    print("  a few sharp pushes and stops, without letting it tilt.")
    runs = results.setdefault("slide", {})
    for face in ("0", "90"):
        a = ask(f"Stand it on the '{face}' face, press Enter, then push it until told to stop."
                "  [s = skip]", "s")
        if a == "s":
            continue
        r = peak_run(link, args.slide_seconds, "GO: push it back and forth")
        runs[face] = r
        note = "  (it tilted: swing > 2 deg, consider redoing)" if r["swing"] > 2.0 else ""
        print(f"    swing +-{r['swing']:.2f}  theta {r['theta']:.2f}  no comp {r['nocomp']:.2f}  "
              f"SFLP {r['sflp']:.2f} deg{note}")
        save()


def swing_test(link, args, results, save):
    print("\n=== Swing test (jig plates OFF) ===")
    print("  Take both plates off. Stand the robot upright and press both wheels")
    print("  firmly onto the table so they can't turn. Rock the body about the axle")
    print("  +-15..20 deg (stay under 25 deg or the ring touches the table).")
    runs = results.setdefault("swing", {})
    for name, how in (("gentle", "about 1 swing per second"), ("brisk", "2-3 swings per second")):
        a = ask(f"{name.capitalize()} run ({how}): press Enter, then swing until told to stop."
                "  [s = skip]", "s")
        if a == "s":
            continue
        r = peak_run(link, args.swing_seconds, f"GO: swing {how}")
        r["pass"] = r["theta"] <= SWING_LIMIT_DEG and r["theta"] < r["sflp"]
        runs[name] = r
        note = ""
        if r["swing"] < 5.0:
            note = "  (small swing: < 5 deg, the test means little)"
        elif r["swing"] > 24.0:
            note = "  (swing > 24 deg: the ring may have touched)"
        print(f"    swing +-{r['swing']:.1f}  theta {r['theta']:.2f}  no comp {r['nocomp']:.2f}  "
              f"SFLP {r['sflp']:.2f} deg  {'PASS' if r['pass'] else 'FAIL'}{note}")
        save()
    if runs:
        results["swing"]["pass"] = all(r["pass"] for k, r in runs.items() if isinstance(r, dict))


# ---------------------------------------------------------------- report

def fmt(v, spec="+.2f"):
    return "—" if v is None else format(v, spec)


def write_report(path, results):
    L = []
    fw = results.get("firmware", {})
    L.append(f"# Stage 3 hardware test, {results['started']}\n")
    L.append(f"Firmware {fw.get('name', '?')} {fw.get('version', '?')} (stage {fw.get('stage', '?')}), "
             f"git {fw.get('git', '?')}; port {results.get('port')}.\n")

    h0, h1 = results.get("imu_before", {}), results.get("imu_after", {})
    L.append("## Health\n")
    L.append("| | Before | After |\n|---|---|---|")
    for key, label in (("samples_per_s", "Samples/s"), ("ticks_per_sample", "Timestamp ticks/sample"),
                       ("overruns", "FIFO overruns"), ("late", "Late drains"),
                       ("spi_errors", "SPI errors"), ("dt_glitches", "dt glitches"),
                       ("theta_c", "Wheels touch below (deg)"), ("mount_offset", "Mounting offset (deg)")):
        L.append(f"| {label} | {h0.get(key, '—')} | {h1.get(key, '—')} |")
    if "gyro_bias_dps" in h1:
        L.append(f"| Gyro bias (dps) | {h0.get('gyro_bias_dps', '—')} | {h1['gyro_bias_dps']} |")
    L.append("")

    ang = results.get("angle")
    if ang:
        verdict = "PASS" if ang.get("pass") else ("FAIL" if ang.get("complete") else "INCOMPLETE")
        L.append(f"## Angle test (limit ±{ANGLE_LIMIT_DEG}°): {verdict}\n")
        if "zero" in ang:
            z = ang["zero"]
            L.append(f"`zero` on the 0 face: θ was {z['theta_before']:+.2f}°, mounting offset "
                     f"{z['offset_old']:+.2f}° → {z['offset_new']:+.2f}° ({z['status']}).\n")
        L.append("| Face | Expected θ | Measured θ | Error | Noise (σ) | no comp | SFLP | Lean | Mode | Result |")
        L.append("|---|---|---|---|---|---|---|---|---|---|")
        for r in ang["rows"]:
            L.append(f"| {r['face']} | {r['expected']:+.1f} | {r['theta']:+.2f} | {r['error']:+.2f} | "
                     f"{r['theta_std']:.3f} | {fmt(r['theta_nocomp'])} | {fmt(r['theta_sflp'])} | "
                     f"{r['lean']:+.2f} | {r['mode']} | {'pass' if r['pass'] else 'FAIL'} |")
        L.append("")

    cal = results.get("accelcal")
    if cal:
        L.append(f"## Accelerometer calibration: {cal.get('status', 'not finished')}\n")
        L.append("Sensor axes, raw (no calibration). Offset in mg, then scale; "
                 "rms: |a| − 1 g over the poses after the fit.\n")
        L.append("| Pose | a_x (g) | a_y (g) | a_z (g) | \\|a\\| (g) |")
        L.append("|---|---|---|---|---|")
        for p in cal["poses"]:
            a = p["accel_g"]
            L.append(f"| {p['face']} | {a[0]:+.4f} | {a[1]:+.4f} | {a[2]:+.4f} | {p['norm_g']:.4f} |")
        L.append("")
        for key, label in (("before", "Stored before"), ("fit", "Fit")):
            if key in cal:
                o, s = cal[key]["offset_mg"], cal[key]["scale"]
                L.append(f"- {label}: offset {o[0]:+.1f} {o[1]:+.1f} {o[2]:+.1f} mg, "
                         f"scale {s[0]:.4f} {s[1]:.4f} {s[2]:.4f}")
        if "rms_mg" in cal:
            L.append(f"- rms {cal['rms_mg']:.2f} mg, axes fitted: {cal.get('axes', '?')}")
        L.append("")

    sw = results.get("swing")
    if sw:
        L.append(f"## Swing test (limit {SWING_LIMIT_DEG}° and below SFLP): "
                 f"{'PASS' if sw.get('pass') else 'FAIL'}\n")
        L.append("| Run | Duration | Swing ± | θ peak error | no comp | SFLP | Result |")
        L.append("|---|---|---|---|---|---|---|")
        for name in ("gentle", "brisk"):
            if name in sw:
                r = sw[name]
                L.append(f"| {name} | {r['seconds']:.1f} s | {r['swing']:.1f}° | {r['theta']:.2f}° | "
                         f"{r['nocomp']:.2f}° | {r['sflp']:.2f}° | {'pass' if r['pass'] else 'FAIL'} |")
        L.append("")

    sl = results.get("slide")
    if sl:
        L.append("## Slide test (reported, no limit)\n")
        L.append("| Face | Duration | Swing ± (should be ~0) | θ peak error | no comp | SFLP |")
        L.append("|---|---|---|---|---|---|")
        for face in ("0", "90"):
            if face in sl:
                r = sl[face]
                L.append(f"| {face} | {r['seconds']:.1f} s | {r['swing']:.2f}° | {r['theta']:.2f}° | "
                         f"{r['nocomp']:.2f}° | {r['sflp']:.2f}° |")
        L.append("")

    L.append("Unit tests (spec §6.3) are not run by this script: `pio test -e native`.\n")
    path.write_text("\n".join(L), encoding="utf-8")


# ---------------------------------------------------------------- main

def find_port():
    ports = [p for p in list_ports.comports() if p.vid == ESPRESSIF_VID]
    if len(ports) == 1:
        return ports[0].device
    if not ports:
        sys.exit("No Espressif USB port found: plug the board in or pass --port COMx")
    sys.exit("Several Espressif ports: pass --port, one of " + ", ".join(p.device for p in ports))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--port")
    ap.add_argument("--tests", default="angle,slide,swing",
                    help="comma list, run in this order (default angle,slide,swing)")
    ap.add_argument("--warmup", type=int, default=120, help="seconds to wait first (Ctrl+C skips)")
    ap.add_argument("--still-std", type=float, default=0.02,
                    help="theta noise (deg, 1 sigma over 2 s) that counts as still")
    ap.add_argument("--swing-seconds", type=int, default=15)
    ap.add_argument("--slide-seconds", type=int, default=10)
    args = ap.parse_args()
    tests = [t.strip() for t in args.tests.split(",") if t.strip()]
    for t in tests:
        if t not in ("accelcal", "angle", "slide", "swing"):
            sys.exit(f"unknown test '{t}'")

    port = args.port or find_port()
    RESULTS_DIR.mkdir(parents=True, exist_ok=True)
    stem = datetime.now().strftime("%Y-%m-%d_%H%M%S")
    paths = {k: RESULTS_DIR / f"{stem}.{k}" for k in ("md", "json", "log")}
    results = {"started": datetime.now().isoformat(timespec="seconds"), "port": port}

    def save():
        paths["json"].write_text(json.dumps(results, indent=2), encoding="utf-8")
        write_report(paths["md"], results)

    try:
        link = Link(port, paths["log"])
    except serial.SerialException as e:
        sys.exit(f"Can't open {port}: {e}\nClose the VS Code serial monitor / IMU-Visualiser first.")

    try:
        link.send("stream off")
        time.sleep(0.3)
        try:  # 0.12.0 on: the no-comp and SFLP angles only run with diag on
            link.command("diag on", re.compile(r"diag: on"), timeout=2)
        except TimeoutError:
            pass  # older firmware: they always run
        results["firmware"] = read_banner(link)
        fw = results["firmware"]
        print(f"Connected on {port}: {fw['name']} {fw['version']} (stage {fw['stage']}), git {fw['git']}")
        imu = read_imu(link)
        results["imu_before"] = imu
        print(f"  {imu.get('samples_per_s', 0):.1f} samples/s, {imu.get('ticks_per_sample', 0):.2f} ticks/sample, "
              f"overruns {imu.get('overruns')}, wheels touch below {imu.get('theta_c')} deg")
        if imu.get("theta_c") is not None and abs(imu["theta_c"] - 25.0) > 0.5:
            print("  WARNING: theta_c isn't 25 deg: is the ring-flat firmware (2496bb0 or later) flashed?")
        save()

        if args.warmup > 0:
            print(f"\nWarm-up: leave the robot powered and still for {args.warmup} s (Ctrl+C skips).")
            try:
                for left in range(args.warmup, 0, -1):
                    print(f"  {left:3d} s", end="\r", flush=True)
                    time.sleep(1.0)
                print("  done.   ")
            except KeyboardInterrupt:
                print("  skipped.")

        for t in tests:
            {"accelcal": accelcal_test, "angle": angle_test, "slide": slide_test,
             "swing": swing_test}[t](link, args, results, save)
            save()

        results["imu_after"] = read_imu(link)
        a = results["imu_after"]
        if a.get("overruns", 0) != results["imu_before"].get("overruns", 0):
            print(f"  NOTE: FIFO overruns went {results['imu_before'].get('overruns')} -> {a.get('overruns')}")
    except KeyboardInterrupt:
        print("\nStopped; saving what there is.")
    except (RuntimeError, TimeoutError) as e:
        print(f"\nERROR: {e}; saving what there is.")
    finally:
        results["finished"] = datetime.now().isoformat(timespec="seconds")
        save()
        link.send("diag off")
        link.close()
        print(f"\nResults: {paths['md']}\n         {paths['json']}\n         {paths['log']}")


if __name__ == "__main__":
    main()
