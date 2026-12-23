#!/usr/bin/env python3
"""Numbers from the turning and surfaces tests (roadmap W-15, W-13).

  python tools/drive_report.py <results files, .json or .json.gz>

Results come from tools/web-tests/turning.json and surfaces.json. They have no pass or fail: they show what to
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
        print("    IT FELL or let go: the numbers are up to then")
        k = next(i for i, s in enumerate(rec["state"]) if s != 2)
        return {n: (xs[:k] if isinstance(xs, list) else xs) for n, xs in rec.items()}, True
    return rec, False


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
    return {"name": name, "tilt": tilt, "yaw": yw, "stuck": sum(stuck), "fell": down, "limit": limit}


def report_turning(r):
    out = [x for n in r["recordings"] if (rec := recording(r, n)) and (x := report_turn(r, n, rec))]
    print("  ---")
    print("  run                     tilt wobble       turn wobble       at the limit")
    for x in out:
        if x["tilt"] is None:
            print(f"  {x['name']:22s}  not measured{'   FELL' if x['fell'] else ''}")
            continue
        print(f"  {x['name']:22s}  {x['tilt'][0]:5.2f} deg {x['tilt'][1]:4.1f} Hz  {x['yaw'][0]:5.1f} dps {x['yaw'][1]:4.1f} Hz  "
              f"{x['stuck']:5.2f} s{'   FELL' if x['fell'] else ''}")


# ---- surfaces -----------------------------------------------------------------

def report_surface(r, name, rec):
    limit = setting(r, name, "iMax")
    print(f"  {name}:")
    rec, down = fell(rec)
    ref = [0.0] + [(q - p) * FS * R for p, q in zip(rec["wheel_ref_rad"], rec["wheel_ref_rad"][1:])]
    ref = smooth(ref, 49)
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
              f"wobble {w[0]:.2f} deg at {w[1]:.1f} Hz")
    return {"name": name, "drag": mean(drag) if drag else None, "fell": down}


def report_surfaces(r):
    out = [report_surface(r, n, rec) for n in r["recordings"] if (rec := recording(r, n))]
    by = {x["name"]: x for x in out}
    print("  ---")
    hard, rug = (by.get(n, {}).get("drag") for n in ("hard-0.5", "rug-0.5"))
    if hard is not None and rug is not None:
        print(f"  the rug drags {rug - hard:+.2f} A more than the hard floor (both wheels, at 0.5 m/s)")
    print("  fell: " + (", ".join(x["name"] for x in out if x["fell"]) or "never"))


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
        else:
            sys.exit(f"{path}: not a turning or surfaces test")


if __name__ == "__main__":
    main()
