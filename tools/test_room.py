#!/usr/bin/env python3
"""The floor each driving test needs, worked out from its steps.

  python tools/test_room.py [test files]      default: every file in tools/web-tests

The user's room is 1.7 x 2.2 m (2026-12-23). Every run, from one instruction to the next, must fit in it with MARGIN
to spare on all sides, from its "place" or the start its instruction names (SPOTS): exits with 1 if one
doesn't. The path is the one asked for: a push, or drifting off, comes on top. Python only.
"""
import glob
import json
import math
import os
import sys

ROOM = (2.2, 1.7)     # m: the long way (the robot faces along it), and across
ROBOT = 0.08          # m, from its middle to its edge, leaning or lying
MARGIN = 0.20         # m
# Where the instructions say to start, facing the front: m from the back wall, from the left wall (None: anywhere).
SPOTS = {"BACK LEFT": (0.5, 0.5), "BACK RIGHT": (0.5, ROOM[1] - 0.5), "BACK MIDDLE": (0.5, ROOM[1] / 2),
         "BACK, in line": (0.5, None), "MIDDLE OF THE ROOM": (ROOM[0] / 2, ROOM[1] / 2)}
PUSH = 0.35           # m it may move after a push (measured: 0.20)
DEFAULTS = {"vMax": 1.0, "turnMax": 180.0, "accel": 0.65, "brake": 1.5}  # the user's settings, 2026-12-23
TURN_ACCEL = 10.0     # rad/s^2 (Balance.h kTurnAccel)
CURVE = 0.2           # s the speed follows late (speed curve)
DT = 0.005


def paths(steps):
    """(start, recording's name or first words, [(x, y)]) of each run; x the way it faces at the start, y to its left."""
    cfg, out, spot = dict(DEFAULTS), [], None
    say, name, moves = "", "", []

    def close():
        nonlocal name, moves
        if moves:
            out.append((spot, name or say[:22], drive(moves)))
        name, moves = "", []

    for s in steps:
        if "say" in s:
            close()
            say = s.get("run", s["say"])
            name = s.get("run", "")
            spot = next((k for k in SPOTS if k in s.get("place", s["say"])), spot)
        elif "set" in s:
            cfg.update({k: v for k, v in s["set"].items() if k in cfg})
        elif "record" in s:
            name = s.get("name", name)
            if s.get("text", "").startswith("Push"):
                moves.append(("push", None, dict(cfg)))
        elif "drive" in s:
            moves.append((s["for"], s["drive"], dict(cfg)))
        elif "return" in s:
            moves.append(("return", None, dict(cfg)))
        elif "wait" in s:
            moves.append((s["wait"], [0, 0], dict(cfg)))
    close()
    return out


def drive(moves):
    x = y = head = v = turn = 0.0
    late, pts = [0.0] * round(CURVE / DT), [(0.0, 0.0)]
    for secs, stick, c in moves:
        if secs == "push":
            pts += [(x + PUSH, y), (x - PUSH, y)]
            continue
        if secs == "return":  # straight back, by its own wheels and gyro
            x = y = head = v = turn = 0.0
            pts.append((0.0, 0.0))
            continue
        for _ in range(round(min(secs, 5 if stick == [0, 0] else secs) / DT)):
            want, spin = stick[1] * c["vMax"], -stick[0] * math.radians(c["turnMax"])
            slower = abs(want) < abs(v) or want * v < 0
            step = (c["brake"] if slower else c["accel"]) * DT
            v += min(max((0 if want * v < 0 else want) - v, -step), step)
            turn += min(max(spin - turn, -TURN_ACCEL * DT), TURN_ACCEL * DT)
            late = late[1:] + [v]
            now = sum(late) / len(late)
            head += turn * DT
            x += now * math.cos(head) * DT
            y += now * math.sin(head) * DT
            pts.append((x, y))
    return pts


def main():
    files = sys.argv[1:] or sorted(glob.glob(os.path.join(os.path.dirname(__file__), "web-tests", "*.json")))
    bad = 0
    for f in files:
        with open(f, encoding="utf-8") as fh:
            runs = paths(json.load(fh)["steps"])
        runs = [r for r in runs if len({(round(a, 2), round(b, 2)) for a, b in r[2]}) > 1]
        if not runs:
            continue
        print(os.path.basename(f))
        for spot, name, pts in runs:
            if spot is None:
                print(f"  {name:22s} DOESN'T SAY WHERE TO START")
                bad += 1
                continue
            back, left = SPOTS[spot]
            xs, ys = [p[0] for p in pts], [p[1] for p in pts]
            room = {"back": back + min(xs), "front": ROOM[0] - back - max(xs)}
            if left is None:
                room["each side"] = (ROOM[1] - max(ys) + min(ys)) / 2
            else:
                room.update(left=left - max(ys), right=ROOM[1] - left + min(ys))
            room = {k: v - ROBOT for k, v in room.items()}
            off = math.hypot(*pts[-1])  # a drive has to end where it began, for the next run
            ok = min(room.values()) >= MARGIN and (off < 0.05 or "push" in name)
            bad += not ok
            print(f"  {name:22s} from {spot.split(',')[0]:18s} " + ", ".join(f"{k} {100 * v:.0f}" for k, v in room.items()) +
                  f" cm to spare{'' if ok else f'   TOO CLOSE, or ends {100 * off:.0f} cm from its start'}")
    print("Every run fits 1.7 x 2.2 m." if not bad else f"{bad} runs don't fit.")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
