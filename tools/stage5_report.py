"""Stage 5 report: reads the results files the page's Automated tests card saves
(tools/web-tests/stage5-*.json) and prints the numbers for checks C-1 to C-4
(docs/ROADMAP.md, spec §10 Stage 5). Python 3.11+, standard library only.

    python tools/stage5_report.py sbr-stage-5-timing-....json [more files] [--svg out-dir]

C-1  cycle time and INT1-to-CAN latency over the 10 min window (min, mean, max),
     the counters that show a missed cycle, when the latency maximum grew
     (with the log lines around it, to explain it), and where the time goes
     (firmware 0.12.0 on; stage5-latency measures that alone, balancing and
     paused).
C-2  per Wi-Fi part: the longest gap between two current frames and the number
     over 1.5 periods. Pass: every gap under 2 periods (2083 us at 960 Hz).
     stage5-wifi-driving runs part C on its own.
C-3  the save-refused step.
C-4  gyro spectrum (pitch and yaw rate) from the recordings: peaks, and whether
     each follows the wheel speed (rotation, cogging) or stays put (a frame
     resonance). --svg also draws the spectra.
"""

import argparse
import cmath
import csv
import gzip
import io
import json
import math
import os
import sys

PERIOD_US = 1e6 / 960
GAP_LIMIT_US = 2 * PERIOD_US
COUNTERS = ["cycles", "intTimeouts", "overruns", "late", "spiErrors", "dtGlitches", "sendFail", "dropped", "longGaps"]
MISSED = ["intTimeouts", "overruns", "late", "dtGlitches", "longGaps"]


# ---- results file -----------------------------------------------------------

def load(path):
    opener = gzip.open if path.endswith(".gz") else open  # kept gzipped in test-results/
    with opener(path, "rt", encoding="utf-8") as f:
        r = json.load(f)
    if r.get("type") != "sbr-test-results":
        sys.exit(f"{path}: not a results file from the page")
    return r


def telemetry(r):
    return [(t, m) for t, m in r["messages"] if isinstance(m, dict) and m.get("type") == "telemetry" and "tm" in m]


def marks(r):
    return {s["text"]: s["start"] for s in r["steps"] if s["kind"] == "mark"}


def step_time(r, kind, after=0):
    for s in r["steps"]:
        if s["kind"] == kind and s["start"] >= after:
            return s
    return None


def between(tel, t0, t1):
    return [(t, m) for t, m in tel if t0 <= t <= t1]


def stats(xs):
    xs = sorted(xs)
    if not xs:
        return "no data"
    mean = sum(xs) / len(xs)
    p99 = xs[min(len(xs) - 1, int(0.99 * len(xs)))]
    return f"min {xs[0]:.0f}, mean {mean:.0f}, 99 % {p99:.0f}, max {xs[-1]:.0f} us ({len(xs)} samples)"


def counter_deltas(win):
    a, b = win[0][1]["tm"], win[-1][1]["tm"]
    return {k: b.get(k, 0) - a.get(k, 0) for k in COUNTERS}


def log_near(r, t, span=1500):
    out = [f"    {tt / 1000:8.1f} s  {text}" for tt, text in r.get("events", []) if abs(tt - t) <= span]
    for tt, m in r["messages"]:
        if abs(tt - t) <= span and isinstance(m, dict) and m.get("type") in ("log", "notice", "wifi", "people"):
            out.append(f"    {tt / 1000:8.1f} s  {m.get('type')}: {m.get('text', '') or m.get('state', '')}")
    return out


def recording(r, name):
    text = r.get("recordings", {}).get(name)
    if not text:
        return None
    rows = list(csv.DictReader(io.StringIO(text)))
    return {k: [float(row[k]) for row in rows] for k in rows[0]} if rows else None


# ---- C-1, C-3 ---------------------------------------------------------------

def report_timing(r, svg):
    print("C-1  cycle time and latency (stage5-timing)")
    m = marks(r)
    tel = telemetry(r)
    t0, t1 = m.get("timing window start"), m.get("timing window end")
    if t0 is None:
        print("  no timing window in this file")
        return
    if t1 is None:
        t1 = tel[-1][0]
        print("  the window didn't end (test stopped): using what there is")
    win = between(tel, t0 + 300, t1)  # the reset takes effect within 300 ms
    if len(win) < 2:
        print("  no telemetry in the window")
        return
    secs = (win[-1][0] - win[0][0]) / 1000
    print(f"  window {secs:.0f} s, {len(win)} telemetry samples (10 per second)")
    print("  cycle   " + stats([x["tm"]["cyc"] for _, x in win]))
    print("  latency " + stats([x["tm"]["lat"] for _, x in win]) + "   target under 300 us")
    last = win[-1][1]["tm"]
    print(f"  maxima since the reset: cycle {last['cycMax']} us, latency {last['latMax']} us, "
          f"gap between current frames {last['gapMax']} us (limit {GAP_LIMIT_US:.0f})")
    d = counter_deltas(win)
    expected = secs * 960
    print(f"  wake-ups {d['cycles']} (expected about {expected:.0f}); " +
          ", ".join(f"{k} {d[k]}" for k in COUNTERS[1:]))
    missed = sum(d[k] for k in MISSED)
    print(f"  missed cycles: {'none' if missed == 0 else 'YES, see the counters above'}")
    states = {x["state"] for _, x in win}
    if states != {"balancing"}:
        print(f"  note: it wasn't balancing all the time ({', '.join(sorted(states))})")

    # When the latency maximum grew, and what happened then.
    prev, jumps = 0, []
    for t, x in win:
        lm = x["tm"]["latMax"]
        if lm > prev and lm > 600:
            jumps.append((t, prev, lm))
        prev = max(prev, lm)
    if jumps:
        print("  latency maximum grew past 600 us at:")
        for t, a, b in jumps[-8:]:
            print(f"    {t / 1000:8.1f} s: {a} -> {b} us")
            for line in log_near(r, t)[:6]:
                print("  " + line)

    rec = recording(r, "cycles")
    if rec:
        n = len(rec["t_s"])
        ts = rec["t_s"]
        gaps = [(b - a) * 1e6 for a, b in zip(ts, ts[1:])]
        long = sum(1 for g in gaps if g > 1.5 * PERIOD_US)
        print(f"  recording 'cycles': {n} cycles in {ts[-1]:.1f} s ({n / max(ts[-1], 1e-9):.1f} per second)")
        print("    cycle   " + stats(rec["cycle_us"]))
        print("    latency " + stats(rec["latency_us"]))
        print(f"    sample gaps over 1.5 periods: {long}; longest {max(gaps):.0f} us")
        spectrum_report(rec, "balancing (recording 'cycles')", svg, "balancing")

    parts_report(win)

    print()
    print("C-3  saving refused while balancing")
    s = step_time(r, "checkSaveRefused")
    print(f"  {s['result'] if s else 'not run'}{': ' + s.get('note', '') if s else ''}")
    print()


PART_NAMES = {
    "wake": "INT1 to the task running",
    "spi": "IMU FIFO reads (SPI)",
    "est": "estimator (gravity filter)",
    "can": "CAN frames in, driver links",
    "misc": "requests, wheels, heading, gyro zero",
    "ctl": "safety gate, controller, current frame",
}


def parts_report(win, indent="  "):
    """Where the cycle time goes: tm.parts of the last telemetry in the window
    (sums since the timingReset at its start). Firmware 0.12.0 on."""
    p = win[-1][1]["tm"].get("parts") if win else None
    if not p or not p.get("n"):
        print(indent + "cycle parts: not in this file (firmware before 0.12.0)")
        return
    total = sum(p[k][0] for k in PART_NAMES if k in p)
    print(indent + f"where the time goes, INT1 to the current frame ({p['n']} cycles), mean / max us:")
    for k, label in PART_NAMES.items():
        if k in p:
            mean, mx = p[k]
            share = 100 * mean / total if total else 0
            print(indent + f"  {k:5} {mean:6.1f} / {mx:5}   {share:3.0f} %   {label}")
    print(indent + f"  sum of the means {total:.0f} us: the mean INT1-to-CAN latency over every cycle "
          f"(target under 300 us)")


def report_latency(r):
    print("C-1  where the cycle time goes (stage5-latency)")
    m = marks(r)
    tel = telemetry(r)
    for what in ("balancing", "paused"):
        t0, t1 = m.get(what + " start"), m.get(what + " end")
        if t0 is None:
            print(f"  {what}: not in this file")
            continue
        if t1 is None:
            t1 = tel[-1][0]
        win = between(tel, t0 + 300, t1)
        if len(win) < 2:
            print(f"  {what}: no telemetry")
            continue
        print(f"  {what}, {(win[-1][0] - win[0][0]) / 1000:.0f} s:")
        # tm.cyc and tm.lat are one cycle per telemetry message, and read high
        # (2026-12-22: all of them over the every-cycle mean); the parts' sum
        # below counts every cycle.
        print("    cycle   " + stats([x["tm"]["cyc"] for _, x in win]) + "   (one cycle per message: reads high)")
        print("    latency " + stats([x["tm"]["lat"] for _, x in win]) + "   (same)")
        parts_report(win, "    ")
        d = counter_deltas(win)
        print("    " + ", ".join(f"{k} {d[k]}" for k in COUNTERS[1:]))
    print()


# ---- C-2 --------------------------------------------------------------------

def report_wifi(r):
    print("C-2  gaps between current frames with Wi-Fi in use (stage5-wifi)")
    m = marks(r)
    tel = telemetry(r)
    ok, ran = True, 0
    for part, name in (("A", "no Wi-Fi traffic"), ("B", "joined and pinging"), ("C", "driving, network gone")):
        start = next((t for k, t in m.items() if k.startswith(part + " start")), None)
        end = m.get(part + " end")
        if start is None:
            print(f"  {part} {name}: not in this file")
            continue
        ran += 1
        if end is None:
            ok = False  # stopped part-way: not a full part
        stop = end if end is not None else tel[-1][0]
        win = between(tel, start + 300, stop)
        before = [x for x in tel if x[0] <= start]
        if not win or not before:
            print(f"  {part} {name}: no telemetry")
            ok = False
            continue
        # The counters count from start-up: the last telemetry before the part is the baseline, so the
        # time the page was offline (part A) counts too. The maxima count from the reset at the start.
        secs = (stop - start) / 1000
        last = win[-1][1]["tm"]
        d = counter_deltas([before[-1]] + win)
        good = last["gapMax"] < GAP_LIMIT_US
        ok &= good
        offline = max((b - a for (a, _), (b, _) in zip(win, win[1:])), default=0) / 1000
        print(f"  {part} {name}: {secs:.0f} s, longest gap {last['gapMax']} us "
              f"({'under' if good else 'OVER'} {GAP_LIMIT_US:.0f}), gaps over 1.5 periods {d['longGaps']}, "
              f"latency max {last['latMax']} us"
              + (f", page offline up to {offline:.0f} s" if offline > 2 else "")
              + ("" if end is not None else ", STOPPED part-way"))
        rides = [s for s in r["steps"] if s["kind"] == "drive" and start <= s["start"] <= stop and s.get("note")]
        if rides:
            print(f"    {len(rides)} drive steps rode over a short break in balancing (the IMU dropping out)")
    print(f"  {'pass' if ok and ran else 'not passed'}: every gap under 2 periods in the parts run"
          + ("" if ok or not ran else " (or a part stopped early)"))
    print()


# ---- C-4: spectra -----------------------------------------------------------

def fft(x):
    n = len(x)
    j = 0
    a = list(x)
    for i in range(1, n):
        bit = n >> 1
        while j & bit:
            j ^= bit
            bit >>= 1
        j |= bit
        if i < j:
            a[i], a[j] = a[j], a[i]
    size = 2
    while size <= n:
        w = cmath.exp(-2j * math.pi / size)
        for s in range(0, n, size):
            wk = 1
            for k in range(size // 2):
                u, v = a[s + k], a[s + k + size // 2] * wk
                a[s + k], a[s + k + size // 2] = u + v, u - v
                wk *= w
        size <<= 1
    return a


def welch(x, fs=960.0, n=1024):
    """Amplitude spectral density, unit/sqrt(Hz), Hann window, 50 % overlap, each segment detrended (a
    straight line taken off, so slow motion such as a turn doesn't leak into the spectrum)."""
    if len(x) < n:
        return [], []
    win = [0.5 - 0.5 * math.cos(2 * math.pi * i / n) for i in range(n)]
    scale = fs * sum(w * w for w in win)
    acc = [0.0] * (n // 2 + 1)
    count = 0
    for s in range(0, len(x) - n + 1, n // 2):
        seg = x[s:s + n]
        mean = sum(seg) / n
        mid = (n - 1) / 2
        slope = sum((i - mid) * v for i, v in enumerate(seg)) / sum((i - mid) ** 2 for i in range(n))
        f = fft([(v - mean - slope * (i - mid)) * w for i, (v, w) in enumerate(zip(seg, win))])
        for k in range(n // 2 + 1):
            acc[k] += abs(f[k]) ** 2
        count += 1
    psd = [2 * a / (count * scale) for a in acc]
    return [k * fs / n for k in range(n // 2 + 1)], [math.sqrt(p) for p in psd]


def peaks(freqs, asd, k=6, fmin=3.0, above=3.0):
    """The k strongest local maxima from fmin up that stand out: over `above`
    times the median from fmin up."""
    band = [a for f, a in zip(freqs, asd) if f >= fmin]
    floor = sorted(band)[len(band) // 2]
    found = []
    for i in range(1, len(asd) - 1):
        if freqs[i] >= fmin and asd[i] > above * floor and asd[i] > asd[i - 1] and asd[i] >= asd[i + 1]:
            found.append((asd[i], freqs[i]))
    found.sort(reverse=True)
    return [(f, a) for a, f in found[:k]]


def bumps(freqs, asd, k=4, fmin=40.0, above=1.5, half=12):
    """Local maxima from fmin up that stand `above` times over the median of the
    bins around them (+-half bins), strongest first by that ratio: a resonance
    on the sloping floor that a global threshold misses."""
    found = []
    for i in range(1, len(asd) - 1):
        if freqs[i] < fmin or not (asd[i] > asd[i - 1] and asd[i] >= asd[i + 1]):
            continue
        near = sorted(asd[max(0, i - half):i + half + 1])
        ratio = asd[i] / near[len(near) // 2]
        if ratio > above:
            found.append((ratio, freqs[i], asd[i]))
    found.sort(reverse=True)
    return [(f, a, q) for q, f, a in found[:k]]


def spectrum_report(rec, title, svg, slug):
    print(f"  spectrum, {title}:")
    curves = {}
    for col, label in (("theta_rate_dps", "pitch rate"), ("yaw_rate_dps", "yaw rate")):
        f, a = welch(rec[col])
        if not f:
            print("    too short for a spectrum")
            return
        curves[label] = (f, a)
        rms = math.sqrt(sum(v * v for v in a[3:]) * (f[1] - f[0]))
        top = peaks(f, a)
        print(f"    {label}: {rms:.3f} deg/s RMS above 3 Hz; " + ("peaks " + ", ".join(
            f"{fr:.0f} Hz ({am * 1000:.1f} mdps/sqrtHz)" for fr, am in top) if top else "no peak over 3x the noise floor"))
        # The body's own motion fills the list above; a frame resonance would
        # be higher up, so list that band on its own, against its own floor.
        high = bumps(f, a)
        print("      above 40 Hz: " + (", ".join(f"{fr:.0f} Hz ({am * 1000:.1f} mdps/sqrtHz, x{q:.1f} its surroundings)"
                                                 for fr, am, q in high)
                                       if high else "nothing standing 1.5x over its surroundings"))
    if svg:
        draw_svg(curves, title, os.path.join(svg, f"stage5-spectrum-{slug}.svg"))


def report_spin(r, svg):
    print("C-4  gyro spectrum with the wheels turning (stage5-spectrum: on the floor; -stand: on a stand)")
    rec = recording(r, "floor") or recording(r, "spin")
    if not rec:
        print("  no recording 'floor' or 'spin' in this file")
        return
    ts = rec["t_s"]
    speed = [0.5 * (abs(a) + abs(b)) for a, b in zip(rec["vel_l"], rec["vel_r"])]
    still = [i for i, s in enumerate(speed) if s < 2]
    fast = max(5.0, 0.4 * max(speed))  # on the floor about 28 rad/s at most, on a stand 138
    spin = [i for i, s in enumerate(speed) if s > fast]
    print(f"  {len(ts)} cycles in {ts[-1]:.1f} s; top wheel speed {max(speed):.0f} rad/s "
          f"({max(speed) / (2 * math.pi):.1f} rev/s)")
    if len(still) > 1024:
        spectrum_report({k: [v[i] for i in still] for k, v in rec.items()}, "wheels still", svg, "still")
    if len(spin) > 1024:
        spectrum_report({k: [v[i] for i in spin] for k, v in rec.items()}, f"wheels over {fast:.0f} rad/s", svg, "spinning")

    # A peak that moves with the wheel speed is the wheels themselves (rotation,
    # cogging, the motor's poles); one that stays put is the frame.
    print("  1 s blocks: wheel speed and the strongest pitch-rate peaks")
    n = 960
    for s in range(0, len(ts) - n + 1, n):
        seg = rec["theta_rate_dps"][s:s + n]
        f, a = welch(seg + [seg[-1]] * (1024 - n), n=1024)
        w = sum(speed[s:s + n]) / n
        rev = w / (2 * math.pi)
        tops = peaks(f, a, k=3)
        note = ", ".join(f"{fr:.0f} Hz" + (f" (x{fr / rev:.1f})" if rev > 1 else "") for fr, _ in tops)
        print(f"    {ts[s]:5.1f} s  {w:5.0f} rad/s  {rev:5.1f} rev/s  {note}")
    print("  (xN: the peak is N times the wheel's turning rate: 1 rotation, 11 the motor's pole pairs, ...)")
    print()


def draw_svg(curves, title, path):
    w, h, l, b = 720, 380, 60, 40
    fmax = 480.0
    lo, hi = -6, 0  # log10 of the amplitude density
    colours = ["#2b6cb0", "#c05621"]
    x = lambda f: l + (w - l - 20) * f / fmax
    y = lambda a: 20 + (h - b - 20) * (hi - max(lo, min(hi, math.log10(max(a, 1e-9))))) / (hi - lo)
    out = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" font-family="sans-serif" font-size="12">',
           f'<rect width="{w}" height="{h}" fill="white"/>',
           f'<text x="{l}" y="14">{title}: amplitude density, deg/s per sqrt(Hz)</text>']
    for f in range(0, 481, 60):
        out.append(f'<line x1="{x(f):.1f}" y1="20" x2="{x(f):.1f}" y2="{h - b}" stroke="#ddd"/>'
                   f'<text x="{x(f):.1f}" y="{h - b + 16}" text-anchor="middle">{f}</text>')
    for e in range(lo, hi + 1):
        out.append(f'<line x1="{l}" y1="{y(10 ** e):.1f}" x2="{w - 20}" y2="{y(10 ** e):.1f}" stroke="#ddd"/>'
                   f'<text x="{l - 6}" y="{y(10 ** e) + 4:.1f}" text-anchor="end">1e{e}</text>')
    out.append(f'<text x="{(w + l) / 2:.0f}" y="{h - 6}" text-anchor="middle">Hz</text>')
    for i, (label, (f, a)) in enumerate(curves.items()):
        pts = " ".join(f"{x(fr):.1f},{y(am):.1f}" for fr, am in zip(f, a) if fr <= fmax)
        out.append(f'<polyline fill="none" stroke="{colours[i % 2]}" stroke-width="1.2" points="{pts}"/>')
        out.append(f'<text x="{w - 130}" y="{36 + 16 * i}" fill="{colours[i % 2]}">{label}</text>')
    out.append("</svg>")
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        f.write("\n".join(out))
    print(f"    drawn: {path}")


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("files", nargs="+", help="results files from the page (sbr-stage-5-...json, or .json.gz)")
    ap.add_argument("--svg", metavar="DIR", help="also draw the spectra as SVG files into DIR")
    a = ap.parse_args()
    for path in a.files:
        r = load(path)
        name = r["test"].get("name", "")
        print(f"== {os.path.basename(path)}: {name}, firmware {r['page'].get('firmware')}, "
              f"{r['started'][:19].replace('T', ' ')}" + (f", STOPPED: {r['stopped']}" if r.get("stopped") else ""))
        if "latency" in name.lower():
            report_latency(r)
        elif "timing" in name.lower():
            report_timing(r, a.svg)
        elif "wi-fi" in name.lower():
            report_wifi(r)
        elif "spectrum" in name.lower():
            report_spin(r, a.svg)
        else:
            print("  not a Stage 5 test\n")


if __name__ == "__main__":
    main()
