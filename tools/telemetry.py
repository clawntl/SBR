"""Record the controller's binary telemetry (spec 8.4) to CSV, optionally sending
console commands at set times.

  python tools/telemetry.py --port COM17 --seconds 10 --out run.csv
  python tools/telemetry.py --port COM17 --seconds 4 --out spin.csv \
      --at "0.5:cur 0.1 0.1" --at "2.0:stop"

With --at, `stop` is sent at the end, also after Ctrl+C. Without it the robot is left
alone, so it can be recorded while balancing. Needs pyserial (PlatformIO's
Python has it). Keep the layout in step with firmware/src/app/TelemetryFrame.h.
"""
import argparse
import csv
import struct
import sys
import time

import serial

FIELDS = ("t_us theta theta_dot lambda psi psi_dot phi phi_dot vel_l vel_r theta_ref phi_ref "
          "theta_sflp i_cmd_l_mA i_cmd_r_mA iq_l_mA iq_r_mA gate state mode cycle_us latency_us").split()
LAYOUT = struct.Struct("<I12f4hHBBHH")
SAMPLE_PERIOD_US = 1039


def crc16(data):
    crc = 0xFFFF
    for b in data:
        crc ^= b << 8
        for _ in range(8):
            crc = ((crc << 1) ^ 0x1021 if crc & 0x8000 else crc << 1) & 0xFFFF
    return crc


def parse(buf):
    """Splits the received bytes into samples and the console text between them."""
    samples, text, bad, i, n = [], bytearray(), 0, 0, LAYOUT.size
    while i < len(buf):
        if buf[i:i + 4] == bytes((0xA5, 0x5A, n, 1)) and i + n + 6 <= len(buf):
            if crc16(buf[i + 2:i + 4 + n]) == int.from_bytes(buf[i + 4 + n:i + 6 + n], "little"):
                samples.append(LAYOUT.unpack_from(buf, i + 4))
                i += n + 6
                continue
            bad += 1
        if buf[i] < 0x80:
            text.append(buf[i])
        i += 1
    return samples, text.decode("ascii", "replace"), bad


def record(port, seconds, schedule):
    s = serial.Serial()
    s.port, s.baudrate, s.timeout, s.dtr, s.rts = port, 115200, 0.02, True, False
    s.open()
    time.sleep(0.2)
    s.write(b"stream off\nver\n")
    time.sleep(0.3)
    banner = s.read(4096).decode("ascii", "replace")
    buf, todo = bytearray(), sorted(schedule)
    s.write(b"bin on\n")
    t0 = time.monotonic()
    try:
        while (t := time.monotonic() - t0) < seconds:
            while todo and t >= todo[0][0]:
                s.write((todo.pop(0)[1] + "\n").encode())
            buf += s.read(8192)
    finally:
        s.write(b"stop\nbin off\n" if schedule else b"bin off\n")
        time.sleep(0.1)
        buf += s.read(1 << 20)
        s.close()
    return buf, banner


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--port", default="COM17")
    ap.add_argument("--seconds", type=float, default=5.0)
    ap.add_argument("--out", help="CSV file")
    ap.add_argument("--at", action="append", default=[], metavar="T:COMMAND")
    a = ap.parse_args()
    schedule = [(float(x.split(":", 1)[0]), x.split(":", 1)[1]) for x in a.at]
    buf, banner = record(a.port, a.seconds, schedule)
    samples, text, bad = parse(bytes(buf))
    version = next((l.strip() for l in banner.splitlines() if "git" in l), "unknown version")
    if a.out:
        with open(a.out, "w", newline="") as f:
            f.write(f"# {version}; commands: {'; '.join(a.at) or 'none'}\n")
            w = csv.writer(f)
            w.writerow(FIELDS)
            w.writerows(samples)
    print(version)
    for line in text.splitlines():
        if line.strip() and line.strip() != "stop":
            print("  |", line.strip())
    if len(samples) < 2:
        sys.exit("no samples")
    col = lambda name: [x[FIELDS.index(name)] for x in samples]
    t = col("t_us")
    gaps = [(b - c) & 0xFFFFFFFF for b, c in zip(t[1:], t)]
    missed = sum(round(g / SAMPLE_PERIOD_US) - 1 for g in gaps if g > 1.5 * SAMPLE_PERIOD_US)
    print(f"{len(samples)} samples, {bad} bad CRC, largest gap {max(gaps)} us, {missed} cycles missing")
    for name in ("cycle_us", "latency_us"):
        c = col(name)
        print(f"{name}: min {min(c)}, mean {sum(c) / len(c):.0f}, max {max(c)}")


if __name__ == "__main__":
    main()
