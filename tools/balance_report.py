#!/usr/bin/env python3
"""Numbers and pass/fail from the Stage 7 and Stage 8 test results (spec §10, roadmap C-8, C-9).

  python tools/balance_report.py <results files, .json or .json.gz>

Results come from tools/web-tests/stage7-balance.json and stage8-driving.json. What each number means:
docs/guide/stage7-8-checks.md. Python only, nothing to install.
"""
import argparse
import math
import os
import sys

from stage5_report import between, load, log_near, marks, recording, telemetry

R_WHEEL_CM = 2.9      # wheel radius (Config.h kWheelRadiusM)
FS = 960
ACTIVE = 2            # RunState::Active in the recordings
HANDS_OFF_S = 300     # C-8
BREAK_S = 0.5         # a shorter break in balancing is the IMU dropping out (H-1): noted, not a fall
RETURN_CM = 3.0       # C-9
OVERSHOOT_PCT = 10.0  # C-9
DRIFT_DPM = 2.0       # C-9
PUSH_MIN_CM = 2.0     # moved less than this: no push to speak of
SETTLED_CM = 1.0


def mean(xs):
    return sum(xs) / len(xs)


def smooth(xs, n):
    """Centred moving average over n samples."""
    acc, out = [0.0], []
    for x in xs:
        acc.append(acc[-1] + x)
    for i in range(len(xs)):
        a, b = max(0, i - n // 2), min(len(xs), i + n // 2 + 1)
        out.append((acc[b] - acc[a]) / (b - a))
    return out


def verdict(ok):
    return "PASS" if ok else "FAIL"


def longest_break(rec):
    """Longest time not balancing, s."""
    worst = run = 0
    for s in rec["state"]:
        run = 0 if s == ACTIVE else run + 1
        worst = max(worst, run)
    return worst / FS


# ---- pushes -------------------------------------------------------------------

def copy_of_earlier(r, name):
    """An earlier recording with the same data (0.12.0's first build fetched one twice)."""
    for n, text in r["recordings"].items():
        if n == name:
            return None
        if text == r["recordings"][name]:
            return n
    return None


def report_push(name, rec, limit, copy_of=None):
    """limit: how close to its target it must come back, cm; None: only stay up."""
    off = [(w - r) * R_WHEEL_CM for w, r in zip(rec["wheel_rad"], rec["wheel_ref_rad"])]
    n = len(off)
    start, end = mean(off[:FS // 10]), mean(off[-2 * FS:])
    k = max(range(n), key=lambda i: abs(off[i] - start))
    moved = off[k] - start
    down = longest_break(rec)
    out = {"amps": mean([a + b for a, b in zip(rec["i_cmd_l"][-2 * FS:], rec["i_cmd_r"][-2 * FS:])]),
           "heading": mean(rec["heading_deg"][-2 * FS:])}
    print(f"  {name}:")
    if copy_of:
        print(f"    the same recording as {copy_of}. NOT MEASURED")
        return dict(out, ok=None)
    if down > BREAK_S:
        print(f"    stopped balancing for {down:.1f} s: FAIL")
        return dict(out, ok=False)
    if abs(moved) < PUSH_MIN_CM:
        early = abs(start) > PUSH_MIN_CM or abs(rec["wheel_rate"][0]) > 2
        print(f"    moved only {moved:+.1f} cm: no push in the recording"
              f"{' (pushed before Continue?)' if early else ''}. NOT MEASURED")
        return dict(out, ok=None)
    # The push: the last quiet moment before the peak.
    p = k
    while p > 0 and abs(off[p] - start) > 0.1 * abs(moved):
        p -= 1
    settled = next((i for i in range(n - 1, k, -1) if abs(off[i] - end) > SETTLED_CM), k)
    tilt0 = mean(rec["theta_deg"][:FS // 10])
    tilt = max((t - tilt0 for t in rec["theta_deg"]), key=abs)
    amps = max(abs(a) for a in rec["i_cmd_l"] + rec["i_cmd_r"])
    print(f"    moved {moved:+.1f} cm in {(k - p) / FS:.1f} s, leant {tilt:+.1f} deg, up to {amps:.2f} A per wheel")
    print(f"    still again {(settled - p) / FS:.1f} s after the push, {end:+.1f} cm from its target"
          f" ({start:+.1f} cm before the push)")
    ok = limit is None or abs(end) <= limit
    print(f"    {verdict(ok)} ({'stayed up' if limit is None else f'back within {limit:.0f} cm'})")
    return dict(out, ok=ok)


def report_rest(rests):
    """Resting off its target: the floor or the robot? Compares both facings."""
    a = [r for n, r in rests.items() if not n.endswith("-turned")]
    b = [r for n, r in rests.items() if n.endswith("-turned")]
    if not a or not b:
        return
    turned = (mean([r["heading"] for r in b]) - mean([r["heading"] for r in a]) + 180) % 360 - 180
    ia, ib = mean([r["amps"] for r in a]), mean([r["amps"] for r in b])
    print("  At rest, both ways round (what holds it off its target):")
    print(f"    steady current {ia:+.3f} A, turned {turned:+.0f} deg {ib:+.3f} A (both wheels together)")
    if abs(turned) < 135:
        print("    not turned far enough to tell the floor from the robot")
        return
    print(f"    from the floor (changes sign with it) {(ia - ib) / 2:+.3f} A, "
          f"from the robot (balance angle, cable) {(ia + ib) / 2:+.3f} A")


# ---- Stage 7 ------------------------------------------------------------------

def breaks(win):
    """[(start ms, seconds)] of the times it wasn't balancing, from telemetry."""
    out, since = [], None
    for t, m in win:
        if m["state"] != "balancing":
            since = t if since is None else since
        elif since is not None:
            out.append((since, (t - since) / 1000))
            since = None
    if since is not None:
        out.append((since, math.inf))
    return out


def drift(win):
    """Heading drift, deg/min (straight-line fit), and the total."""
    pts, last, turns = [], None, 0.0
    for t, m in win:
        if m["state"] != "balancing":
            continue
        h = m["hdg"]
        if last is not None:
            turns -= 360 * round((h - last) / 360)
        last = h
        pts.append((t / 60000, h + turns))
    if len(pts) < 100:
        return None
    mt, mh = mean([p[0] for p in pts]), mean([p[1] for p in pts])
    slope = sum((t - mt) * (h - mh) for t, h in pts) / sum((t - mt) ** 2 for t, _ in pts)
    return slope, pts[-1][1] - pts[0][1]


def report_drift(win):
    d = drift(win)
    if d is None:
        print("  heading drift: not enough data")
        return None
    ok = abs(d[0]) < DRIFT_DPM
    print(f"  heading drift: {d[0]:+.2f} deg/min ({d[1]:+.1f} deg in all): {verdict(ok)} (under {DRIFT_DPM:.0f})")
    return ok


def report_hands_off(r, t0, t1):
    win = between(telemetry(r), t0, t1)
    if len(win) < 100:
        print("  hands off: no telemetry")
        return None, None
    secs = (win[-1][0] - win[0][0]) / 1000
    gone = breaks(win)
    longest = max((s for _, s in gone), default=0.0)
    gap = max(b[0] - a[0] for a, b in zip(win, win[1:])) / 1000
    ok = secs >= HANDS_OFF_S - 2 and longest <= BREAK_S and gap < 5
    print(f"  hands off: {secs:.0f} s, {'balancing throughout' if not gone else f'stopped balancing {len(gone)} time(s)'}: "
          f"{verdict(ok)} ({HANDS_OFF_S} s)")
    for t, s in gone:
        print(f"    {t / 1000:.1f} s into the test: not balancing "
              f"{'to the end' if math.isinf(s) else f'for about {s:.1f} s'}")
        for line in log_near(r, t):
            print(line)
    if gap >= 1:
        print(f"    longest gap in the telemetry {gap:.1f} s")
    up = [m for _, m in win if m["state"] == "balancing"]
    tilt, pos = [m["tilt"] for m in up], [m["perr"] * R_WHEEL_CM for m in up]
    mt = mean(tilt)
    amps = mean([m["cl"] + m["cr"] for m in up])
    print(f"    tilt {mt:+.2f} deg on average, wobble {math.sqrt(mean([(t - mt) ** 2 for t in tilt])):.2f} deg RMS; "
          f"steady current {amps:+.3f} A")
    print(f"    position {min(pos):+.1f} to {max(pos):+.1f} cm from its target")
    a, b = win[0][1], win[-1][1]
    if a.get("battKnown") and b.get("battKnown"):
        print(f"    battery {a['batt']:.2f} V to {b['batt']:.2f} V")
    tm = {k: b["tm"].get(k, 0) - a["tm"].get(k, 0) for k in ("intTimeouts", "overruns", "longGaps", "sendFail")}
    print("    control loop: " + ", ".join(f"{k} {v}" for k, v in tm.items()))
    turned = report_drift(win)
    return ok, turned if ok else None


def report_stage7(r):
    results = {}
    rec = recording(r, "stand-up")
    if rec:
        off = [(w - q) * R_WHEEL_CM for w, q in zip(rec["wheel_rad"], rec["wheel_ref_rad"])]
        print(f"  standing up: started at {rec['theta_deg'][0]:+.1f} deg, rolled up to {max(off, key=abs):+.1f} cm, "
              f"longest break in balancing {longest_break(rec):.1f} s")
    m = marks(r)
    results["C-8 hands off"], results["C-9 heading drift"] = (
        report_hands_off(r, m["hands-off start"], m["hands-off end"])
        if "hands-off start" in m and "hands-off end" in m else (None, None))
    for name in ("push-light-forward", "push-light-back", "push-firm-forward", "push-firm-back"):
        p = recording(r, name)
        results[f"C-8 {name}"] = report_push(name, p, None, copy_of_earlier(r, name))["ok"] if p else None
    results["C-8 recordings saved"] = len(r["recordings"]) >= 6
    return results


# ---- Stage 8 ------------------------------------------------------------------

def report_steps(rec):
    dt = 1 / FS
    ref = [0.0] + [(b - a) / dt * R_WHEEL_CM / 100 for a, b in zip(rec["wheel_ref_rad"], rec["wheel_ref_rad"][1:])]
    ref = smooth(ref, 49)
    v = smooth([w * R_WHEEL_CM / 100 for w in rec["wheel_rate"]], 25)
    print("  speed steps:")
    if longest_break(rec) > BREAK_S:
        print("    stopped balancing: FAIL")
        return False
    worst = None
    for name, sign in (("forward", 1), ("back", -1)):
        top = max(sign * x for x in ref)
        if top < 0.05:
            print(f"    {name}: it wasn't driven. NOT MEASURED")
            continue
        run = [i for i, x in enumerate(ref) if sign * x > 0.02 * top]
        a, b = run[0], min(len(v), run[-1] + FS)
        # Up to where it is told to brake: the overshoot. After it: the surge as it leans
        # back, which is how it brakes. The target lean shows when: with the speed curve it
        # turns back before the target speed comes down.
        lean_ref = rec["theta_ref_deg"]
        rest = mean(lean_ref[max(0, a - FS // 2):max(1, a - FS // 10)])
        there = next(i for i in run if sign * ref[i] > 0.98 * top)
        slow = next((i for i in range(there, b) if sign * (lean_ref[i] - rest) < -0.3), b - 1)
        peak = max(sign * x for x in v[a:slow + 1])
        over = 100 * (peak / top - 1)
        surge = 100 * (max(sign * x for x in v[slow:b]) / top - 1)
        # after the stop: how far it swings the other way
        back = max(0.0, -min(sign * x for x in v[run[-1]:b]))
        lean0 = mean(rec["theta_deg"][max(0, a - FS // 2):a + 1])
        lean = next((i for i in range(a, b) if sign * (rec["theta_deg"][i] - lean0) > 1.0), None)
        move = next((i for i in range(a, b) if sign * v[i] > 0.1 * top), None)
        lead = f", leans {(move - lean) / FS * 1000:+.0f} ms before it speeds up" if lean and move else ""
        print(f"    {name}: asked {top:.2f} m/s, peak {peak:.3f} m/s ({over:+.0f} %){lead}; "
              f"told to brake {(slow - there) / FS:.1f} s after getting there, surges to {surge:+.0f} %; after stopping {back:.2f} m/s the other way: {verdict(over <= OVERSHOOT_PCT)}")
        worst = over if worst is None else max(worst, over)
    end = mean([(w - q) * R_WHEEL_CM for w, q in zip(rec["wheel_rad"][-FS:], rec["wheel_ref_rad"][-FS:])])
    print(f"    at the end {end:+.1f} cm from its target")
    return None if worst is None else worst <= OVERSHOOT_PCT


def report_spins(r, rec):
    y = smooth(rec["yaw_rate_dps"], 25)
    turn = next((s["note"] for s in r["steps"] if s["kind"] == "set" and "turnMax" in s.get("note", "")), "")
    want = float(turn.split("turnMax = ")[1].split(",")[0]) if turn else r["settings"]["values"]["turnMax"]
    print(f"  spins: {want:.0f} deg/s asked, peaks {max(y):+.0f} and {min(y):+.0f} deg/s "
          f"({100 * (max(max(y), -min(y)) / want - 1):+.0f} %); no limit in the spec")


def report_stage8(r):
    results, rests = {}, {}
    for name in r["recordings"]:
        if name.startswith("push"):
            rests[name] = report_push(name, recording(r, name), RETURN_CM, copy_of_earlier(r, name))
            results[f"C-9 {name}"] = rests[name]["ok"]
    report_rest(rests)
    rec = recording(r, "speed-steps")
    results["C-9 speed step"] = report_steps(rec) if rec else None
    rec = recording(r, "spins")
    if rec:
        report_spins(r, rec)
    m = marks(r)
    if "heading drift start" in m:  # older versions of the test: 5 minutes at the end
        s = next((s for s in r["steps"] if s["kind"] == "wait" and s["start"] >= m["heading drift start"]), None)
        if s:
            results["C-9 heading drift"] = report_drift(between(telemetry(r), s["start"], s["end"]))
    return results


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
        print("  settings: " + ", ".join(f"{k} {v[k]:g}" for k in ("kTilt", "kRate", "kSpeed", "kPos", "trim", "accel", "brake")
                                         if k in v))
        c = r["settings"].get("curve")
        if c:
            print("  speed curve: " + (f"{c['t']:.2f} s, " + (f"points {c['pts']}" if c["adv"] else f"Expo {c['ex']} %")
                                         if c["on"] else "OFF: the speed steps will overshoot"))
        if name.startswith("Stage 7"):
            results = report_stage7(r)
        elif name.startswith("Stage 8"):
            results = report_stage8(r)
        else:
            sys.exit(f"{path}: not a Stage 7 or 8 test (Stage 5: tools/stage5_report.py)")
        print("  ---")
        for k, ok in results.items():
            print(f"  {k}: {'NOT MEASURED' if ok is None else verdict(ok)}")


if __name__ == "__main__":
    main()
