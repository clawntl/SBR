#!/usr/bin/env python3
"""Numbers from the turning, surfaces and heading tests (roadmap W-15, W-13).

  python tools/drive_report.py <results files, .json or .json.gz>

Results come from tools/web-tests/turning.json, surfaces.json and heading.json. They have no pass or fail: they show what to
fix. What each number means: docs/guide/driving-tests.md. Python only, nothing to install.
"""
import argparse
import math
import os
import sys

from balance_report import BREAK_S, FS, R_WHEEL_CM, longest_break, mean, smooth
from stage5_report import load, recording

R = R_WHEEL_CM / 100
TRACK_M = 0.090       # tyre centre to tyre centre (robot.json b)
COM_M = 0.077         # whole robot's centre of mass above the floor: wheel radius + ring centre
TIP = 9.81 * TRACK_M / 2 / COM_M   # m/s^2 sideways at which the inner wheel lifts
DEC = 10              # wobble is looked for at 96 Hz
BAND = (0.7, 15.0)    # Hz
SLIP = 8.0            # rad/s between the wheels that the gyro doesn't see: a wheel has lost its grip (normal: under 4 up to 0.5 m/s, 7 at 0.9)


def wobble(xs):
    """(RMS, main frequency in Hz) of the part of xs between BAND, its slow trend taken out."""
    n = len(xs) // DEC
    if n < 40:
        return 0.0, 0.0
    y = [mean(xs[i * DEC:(i + 1) * DEC]) for i in range(n)]
    t = [i - (n - 1) / 2 for i in range(n)]
    slope, m = sum(a * b for a, b in zip(t, y)) / sum(a * a for a in t), mean(y)
    win = [0.5 - 0.5 * math.cos(2 * math.pi * (i + 0.5) / n) for i in range(n)]
    y = [(v - m - slope * a) * w for v, a, w in zip(y, t, win)]
    power, best, at = 0.0, 0.0, 0.0
    for k in range(1, n // 2):
        f = k * FS / DEC / n
        if not BAND[0] <= f <= BAND[1]:
            continue
        c = sum(v * math.cos(2 * math.pi * k * i / n) for i, v in enumerate(y))
        s = sum(v * math.sin(2 * math.pi * k * i / n) for i, v in enumerate(y))
        p = c * c + s * s
        power += p
        if p > best:
            best, at = p, f
    return math.sqrt(2 * power / n / sum(w * w for w in win)), at


def setting(r, name, key):
    """The setting's value while that recording was made: the test's own, or the robot's."""
    v = r["settings"]["values"].get(key)
    for s in r["test"]["steps"]:
        v = s.get("set", {}).get(key, v)
        if s.get("record") and s.get("name") == name:
            break
    return v


def at_limit(rec, key, a, b, limit):
    return sum(abs(x) >= limit - 0.005 for x in rec[key][a:b]) / FS


def fell(rec):
    down = longest_break(rec)
    if down > BREAK_S:
        k = next(i for i, s in enumerate(rec["state"]) if s != 2)
        why = "THE IMU DROPPED OUT (H-1)" if int(rec["gate"][k]) & 8 else "IT FELL or let go"
        print(f"    {why} at {k / FS:.1f} s: the numbers are up to then")
        return {n: (xs[:k] if isinstance(xs, list) else xs) for n, xs in rec.items()}, True
    return rec, False


def slips(rec):
    """(start s, length s, biggest rad/s, top wheel speed rad/s) of each time a wheel lost its grip: the difference
    between the wheels is then not what the gyro's turn rate makes it."""
    miss = smooth([q - p - math.radians(y) * TRACK_M / R
                   for p, q, y in zip(rec["vel_l"], rec["vel_r"], rec["yaw_rate_dps"])], 9)
    on, out = [i for i, x in enumerate(miss) if abs(x) > SLIP], []
    for i in on:
        if out and i - out[-1][1] < FS // 20:
            out[-1][1] = i
        else:
            out.append([i, i])
    return [(a / FS, (b - a + 1) / FS, max(abs(x) for x in miss[a:b + 1]),
             max(max(abs(x) for x in rec[k][a:b + 1]) for k in ("vel_l", "vel_r"))) for a, b in out]


def shaking(rec, a, b):
    """RMS of the tilt rate above about 10 Hz, deg/s: the balance shaking on a soft floor (16-18 Hz)."""
    x = rec["theta_rate_dps"]
    slow = smooth(x, 49)
    return math.sqrt(mean([(p - q) ** 2 for p, q in zip(x[a:b], slow[a:b])]))


# ---- turning ------------------------------------------------------------------

def report_turn(r, name, rec):
    v, yaw, limit = (setting(r, name, k) for k in ("vMax", "turnMax", "iMax"))
    print(f"  {name}: {v:g} m/s, {yaw:g} deg/s, up to {limit:g} A per wheel "
          f"({v * math.radians(yaw):.1f} m/s2 sideways, {100 * v * math.radians(yaw) / TIP:.0f} % of tipping)")
    rec, down = fell(rec)
    rate = smooth(rec["yaw_rate_dps"], 97)
    on = [i for i, x in enumerate(rate) if abs(x) > 0.6 * yaw]
    if len(on) < FS // 2:
        print("    it hardly turned: NOT MEASURED")
        return {"name": name, "tilt": None, "fell": down}
    a, b = on[0], on[-1]
    s = min(a + FS // 2, b - FS // 4)          # settled into the turn
    e = max(s + 1, b - FS // 10)
    err = [t - q for t, q in zip(rec["theta_deg"], rec["theta_ref_deg"])]
    speed = [w * R for w in rec["wheel_rate"]]
    tilt, yw, sp = wobble(rec["theta_deg"][s:e]), wobble(rec["yaw_rate_dps"][s:e]), wobble(speed[s:e])
    half = (s + e) // 2
    first, last = wobble(rec["theta_deg"][s:half])[0], wobble(rec["theta_deg"][half:e])[0]
    grows = " and growing" if last > 1.5 * first and last > 0.3 else ""
    print(f"    going into it: tilt up to {max((err[i] for i in range(a, s + 1)), key=abs):+.1f} deg off its target")
    print(f"    in the turn ({(e - s) / FS:.1f} s): {mean(speed[s:e]):.2f} m/s, {mean(rec['yaw_rate_dps'][s:e]):+.0f} deg/s, "
          f"tilt {mean(err[s:e]):+.1f} deg off its target on average, leaning {mean(rec['lean_deg'][s:e]):+.1f} deg sideways")
    print(f"    wobble: tilt {tilt[0]:.2f} deg at {tilt[1]:.1f} Hz{grows}, turn rate {yw[0]:.1f} deg/s at {yw[1]:.1f} Hz, "
          f"speed {sp[0]:.3f} m/s at {sp[1]:.1f} Hz")
    left, right = (max(abs(x) for x in rec[k][a:b]) for k in ("i_cmd_l", "i_cmd_r"))
    stuck = [at_limit(rec, k, a, b, limit) for k in ("i_cmd_l", "i_cmd_r")]
    print(f"    current up to {left:.2f} A left, {right:.2f} A right; at the limit {stuck[0]:.2f} s left, {stuck[1]:.2f} s right")
    # The wheels say how fast it should turn if neither slips.
    by_wheels = math.degrees(mean([q - p for p, q in zip(rec["vel_l"][s:e], rec["vel_r"][s:e])]) * R / TRACK_M)
    turned = mean(rec["yaw_rate_dps"][s:e])
    print(f"    grip: it turns {100 * turned / by_wheels:.0f} % of what its wheels say" if abs(by_wheels) > 5 else "    grip: wheels not turning")
    lost = slips(rec)
    for t, long, by, top in lost:
        print(f"    A WHEEL LOST ITS GRIP at {t:.2f} s for {long * 1000:.0f} ms: {by:.0f} rad/s off the gyro's turn rate, "
              f"up to {top:.0f} rad/s (rolling: {v / R:.0f})")
    return {"name": name, "tilt": tilt, "yaw": yw, "stuck": sum(stuck), "fell": down, "limit": limit, "slips": len(lost)}


def report_turning(r):
    out = [x for n in r["recordings"] if (rec := recording(r, n)) and (x := report_turn(r, n, rec))]
    print("  ---")
    print("  run                     tilt wobble       turn wobble       at the limit  slips")
    for x in out:
        if x["tilt"] is None:
            print(f"  {x['name']:22s}  not measured{'   STOPPED' if x['fell'] else ''}")
            continue
        print(f"  {x['name']:22s}  {x['tilt'][0]:5.2f} deg {x['tilt'][1]:4.1f} Hz  {x['yaw'][0]:5.1f} dps {x['yaw'][1]:4.1f} Hz  "
              f"{x['stuck']:5.2f} s       {x['slips']}{'   STOPPED' if x['fell'] else ''}")


# ---- surfaces -----------------------------------------------------------------

def report_surface(r, name, rec):
    limit = setting(r, name, "iMax")
    print(f"  {name}:")
    rec, down = fell(rec)
    ref = [0.0] + [(q - p) * FS * R for p, q in zip(rec["wheel_ref_rad"], rec["wheel_ref_rad"][1:])]
    ref = smooth(ref, 49)
    # The target jumps along once the robot is far off it (falling, spinning wheels): only up to there.
    asked = setting(r, name, "vMax")
    ref = ref[:next((i for i, x in enumerate(ref) if abs(x) > 1.1 * asked), len(ref))]
    v = smooth([w * R for w in rec["wheel_rate"]], 25)
    amps = [a + b for a, b in zip(rec["i_cmd_l"], rec["i_cmd_r"])]
    drag = []
    for leg, sign in (("forward", 1), ("back", -1)):
        top = max((sign * x for x in ref), default=0)
        if top < 0.05:
            print(f"    {leg}: it wasn't driven")
            continue
        run = [i for i, x in enumerate(ref) if sign * x > 0.02 * top]
        full = [i for i in run if sign * ref[i] > 0.98 * top]
        a, b, c, d = run[0], run[-1], full[0], full[-1]
        c = min(c + FS // 10, d)
        d = max(c + 1, d - FS // 4)  # it leans back to brake before the target speed drops (speed curve)
        err = [t - q for t, q in zip(rec["theta_deg"], rec["theta_ref_deg"])]
        off, steady = max(err[a:b + 1], key=abs), max(err[c:d + 1], key=abs)
        peak = max(max(abs(x) for x in rec[k][a:b + 1]) for k in ("i_cmd_l", "i_cmd_r"))
        stuck = max(at_limit(rec, k, a, b + 1, limit) for k in ("i_cmd_l", "i_cmd_r"))
        w = wobble(rec["theta_deg"][c:d])
        cruise = sign * mean(amps[c:d + 1])
        drag.append(cruise)
        turned = rec["heading_deg"][b] - rec["heading_deg"][a]
        print(f"    {leg} at {top:.2f} m/s: speed {min(sign * x for x in v[c:d + 1]):.2f} to {max(sign * x for x in v[c:d + 1]):.2f} m/s, "
              f"tilt up to {steady:+.1f} deg off its target ({off:+.1f} with speeding up and braking), heading {turned:+.1f} deg")
        print(f"      {cruise:+.2f} A to keep going (both wheels), up to {peak:.2f} A per wheel, {stuck:.2f} s at the limit; "
              f"wobble {w[0]:.2f} deg at {w[1]:.1f} Hz, shaking {shaking(rec, a, b):.0f} deg/s")
    for t, long, by, top in slips(rec):
        print(f"    A WHEEL LOST ITS GRIP at {t:.2f} s for {long * 1000:.0f} ms: {by:.0f} rad/s off the gyro's turn rate, up to {top:.0f} rad/s")
    return {"name": name, "drag": mean(drag) if drag else None, "fell": down}


def report_surfaces(r):
    out = [report_surface(r, n, rec) for n in r["recordings"] if (rec := recording(r, n))]
    by = {x["name"]: x for x in out}
    print("  ---")
    flat, bumps = (by.get(n, {}).get("drag") for n in ("flat-0.5", "bumps-0.5"))
    if flat is not None and bumps is not None:
        print(f"  the bumps drag {bumps - flat:+.2f} A more than the smooth carpet (both wheels, at 0.5 m/s)")
    print("  stopped: " + (", ".join(x["name"] for x in out if x["fell"]) or "never"))


def report_heading(r):
    """What it believes of each run; what the user measured against the tape says how wrong that is."""
    print("  run            turned by gyro   by wheels   ends, by its own reckoning")
    for name in r["recordings"]:
        rec = recording(r, name)
        h, w = rec["heading_deg"], rec["wheel_rad"]
        by_wheels = math.degrees(sum(q - p for p, q in zip(rec["vel_l"], rec["vel_r"])) * R / TRACK_M / FS)
        x = y = 0.0
        for i in range(1, len(h)):
            a, d = math.radians((h[i] + h[i - 1]) / 2 - h[0]), (w[i] - w[i - 1]) * R
            x, y = x + d * math.cos(a), y + d * math.sin(a)
        net = h[-1] - h[0]
        print(f"  {name:14s} {net:+9.1f} deg {by_wheels:+10.1f}   {100 * x:+5.1f} cm forward, {100 * y:+5.1f} cm to the left, "
              f"turned {net - 360 * round(net / 360):+.1f} deg to the left")


def heading_drift(r):
    """The gyro offset about the vertical the robot uses, the real one (lying still), and how fast the heading
    drifted by how the user lined the robot up at each start, deg/s. None: not in this file."""
    tele = [(t / 1000, m) for t, m in r["messages"] if isinstance(m, dict) and m.get("type") == "telemetry"]
    used = [m["gz"] * math.cos(math.radians(m["tilt"])) - m["gx"] * math.sin(math.radians(m["tilt"])) - m["yaw"]
            for _, m in tele if m["state"] == "balancing" and abs(m["rate"]) < 40 and abs(m["yaw"]) < 20]
    rest = [m["gz"] for _, m in tele if m["state"] != "balancing" and max(abs(m[k]) for k in ("gx", "gy", "gz")) < 1]
    starts = []
    for s in r["steps"]:
        hdg = next((m["hdg"] for t, m in tele if t * 1000 >= s["start"]), None) if s.get("kind") == "record" else None
        if hdg is not None:
            near = hdg if not starts else hdg - 360 * round((hdg - starts[-1][1]) / 360)
            starts.append((s["start"] / 1000, near))
    slope = None
    if len(starts) > 3:
        mt, mh = mean([t for t, _ in starts]), mean([h for _, h in starts])
        slope = sum((t - mt) * (h - mh) for t, h in starts) / sum((t - mt) ** 2 for t, _ in starts)
    return (sorted(used)[len(used) // 2] if used else None, sorted(rest)[len(rest) // 2] if len(rest) > 20 else None, slope)


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("files", nargs="+")
    for path in ap.parse_args().files:
        r = load(path)
        name = r["test"].get("name", "")
        print(f"== {os.path.basename(path)}: {name}, firmware {r['page'].get('firmware')}, {r['started'][:16]}Z")
        if r.get("stopped"):
            print(f"  The test was stopped: {r['stopped']}")
        for s in r["steps"]:
            if s.get("result") not in ("ok", "skipped") or "rode over" in s.get("note", ""):
                print(f"  step {s['i']} ({s['text'][:60]}): {s.get('result')} {s.get('note', '')}")
        ways = [s.get("note") or s.get("result", "") for s in r["steps"] if s.get("kind") == "return"]
        if ways:
            print("  back to the start: " + "; ".join(ways))
        used, rest, slope = heading_drift(r)
        print("  gyro offset about the vertical, deg/s: "
              + "; ".join(f"{k} {x:+.2f}" for k, x in (("in use", used), ("lying still", rest),
                                                       ("heading drift by how it was lined up", slope)) if x is not None))
        v = r["settings"]["values"]
        print("  settings: " + ", ".join(f"{k} {x:g}" for k, x in v.items()))
        tm = next((m["tm"] for _, m in reversed(r["messages"]) if isinstance(m, dict) and "tm" in m), None)
        if tm and "wake" in tm.get("parts", {}):
            lat = sum(tm["parts"][k][0] for k in ("wake", "misc", "spi", "est", "can", "ctl"))
            print(f"  latency: {lat:.0f} us on average, {tm['latMax']} us worst")
        if name.startswith("Turning"):
            report_turning(r)
        elif name.startswith("Surfaces"):
            report_surfaces(r)
        elif name.startswith("Heading"):
            report_heading(r)
        else:
            sys.exit(f"{path}: not a turning, surfaces or heading test")


if __name__ == "__main__":
    main()
