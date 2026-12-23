#!/usr/bin/env python3
"""Checks over USB that the robot sets a silent IMU up again by itself (spec §5.5, roadmap W-32).

Batteries out, the robot resting still on its ring, plugged in over USB, other serial monitors closed:
  & "$env:USERPROFILE\\.platformio\\penv\\Scripts\\python.exe" tools\\imu_recovery_test.py [--port COM17] [--times 5]

It makes the IMU lose its set-up on purpose (console `imulose`), as losing power would and as a corrupted register, and
checks each time that it comes back within 1 s, says the right reason, and reads the same tilt as before.
Takes about half a minute. Firmware 0.15.1 on. The transcript goes to test-results/imu-recovery/.
"""
import argparse
import re
import statistics
import sys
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
BACK_S = 1.0       # back within this
TILT_DEG = 0.5     # and the tilt within this of before
RE_BACK = re.compile(r"IMU: back after ([\d.]+) s, set up again \((\d+) so far\): (.*)$")
RE_RATE = re.compile(r"([\d.]+) samples/s \(IMU ODR ([\d.]+) Hz")
RE_EULER = re.compile(r"^(-?[\d.]+);(-?[\d.]+);(-?[\d.]+)$")
CASES = (("imulose", "it had lost power"), ("imulose corrupt", "its settings were corrupted"))


class Link:
    def __init__(self, port, log):
        self.ser = serial.Serial()
        self.ser.port, self.ser.baudrate, self.ser.timeout = port, 115200, 0.05
        self.ser.dtr = self.ser.rts = False  # don't reset the board on open
        self.ser.open()
        self.log, self.buf = log, b""

    def send(self, cmd):
        self.log.write(f"> {cmd}\n")
        self.ser.write((cmd + "\n").encode())

    def lines(self, secs):
        """Lines as they come, for that long."""
        end = time.monotonic() + secs
        while time.monotonic() < end:
            self.buf += self.ser.read(self.ser.in_waiting or 1)
            while b"\n" in self.buf:
                raw, self.buf = self.buf.split(b"\n", 1)
                line = raw.decode("utf-8", errors="replace").strip()
                self.log.write(line + "\n")
                yield line

    def find(self, regex, secs):
        for line in self.lines(secs):
            if m := regex.search(line):
                return m
        return None

    def tilt(self, secs=0.5):
        self.send("stream e")
        if not self.find(RE_EULER, 3):  # the first can take a while
            return None
        got = [float(m.group(2)) for line in self.lines(secs) if (m := RE_EULER.match(line))]
        self.send("stream off")
        for _ in self.lines(0.1):
            pass
        return statistics.mean(got) if got else None


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--port")
    ap.add_argument("--times", type=int, default=5, help="of each kind")
    args = ap.parse_args()
    port = args.port or next((p.device for p in list_ports.comports() if p.vid == ESPRESSIF_VID), None)
    if not port:
        sys.exit("No ESP32 found on USB. Plug the robot in (batteries out), or give --port.")
    folder = Path(__file__).resolve().parent.parent / "test-results" / "imu-recovery"
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"{datetime.now():%Y%m%d-%H%M%S}.log"
    bad = []

    with open(path, "w", encoding="utf-8") as log:
        def say(text):
            print(text, flush=True)
            log.write(f"# {text}\n")

        try:
            link = Link(port, log)
        except serial.SerialException as e:
            sys.exit(f"Can't open {port}: {e}\nClose the serial monitor first.")
        link.send("stop")
        link.send("ver")
        fw = link.find(re.compile(r"^\S.* (\d+\.\d+\.\d+) \(stage"), 2)
        if not fw:
            sys.exit("The robot didn't answer `ver`.")
        before = link.tilt()
        if before is None:
            sys.exit("No tilt from the robot: is the IMU answering?")
        say(f"Firmware {fw.group(1)}, tilt {before:+.2f} deg")
        for cmd, reason in CASES:
            for i in range(args.times):
                link.send(cmd)
                m = link.find(RE_BACK, 4)
                if not m:
                    say(f"{cmd} {i + 1}: FAIL, not back after 4 s")
                    bad.append(cmd)
                    continue
                secs, why, tilt = float(m.group(1)), m.group(3), link.tilt()
                ok = secs <= BACK_S and why == reason and tilt is not None and abs(tilt - before) <= TILT_DEG
                say(f"{cmd} {i + 1}: {'ok' if ok else 'FAIL'}, back after {secs:.1f} s, \"{why}\", tilt "
                    + (f"{tilt:+.2f} deg ({tilt - before:+.2f})" if tilt is not None else "none"))
                if not ok:
                    bad.append(cmd)
        link.send("imu")
        m = link.find(RE_RATE, 4)
        ok = bool(m) and abs(float(m.group(1)) / float(m.group(2)) - 1) < 0.01
        say(f"Afterwards: {m.group(1) + ' samples/s of ' + m.group(2) if m else 'no answer to `imu`'}: {'ok' if ok else 'FAIL'}")
        if not ok:
            bad.append("imu")
        for _ in link.lines(0.3):
            pass
        say(f"{'FAIL' if bad else 'PASS'}: {2 * args.times - sum(c != 'imu' for c in bad)} of {2 * args.times} came back right")
    print(f"Transcript: {path}")
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
