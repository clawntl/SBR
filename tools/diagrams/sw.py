from lib import *

# ---- Cores and tasks
s = Svg(980, 560, "Two cores: control alone on one", "FreeRTOS tasks on the ESP32-S31. Nothing on core 0 can hold up a control cycle.")
s.group(30, 86, 450, 400, "Core 0: everything else", "grey")
tasks = [("web", "Wi-Fi, the page's WebSocket, 10 Hz", "purple"), ("supervisor", "drivers' links, start, the status light; 50 Hz", "orange"),
         ("console", "USB text commands", "grey"), ("telemetry", "USB binary stream, IMU-Visualiser", "grey"), ("pads", "sends the controller drawings", "purple")]
for i, (n, d, c) in enumerate(tasks):
    s.box(50, 120 + i * 70, 410, 56, n, [d], c, align="start")
s.group(640, 86, 310, 400, "Core 1: control only", "blue")
s.box(660, 120, 270, 346, "", [], "blue")
s.text(795, 150, "control", 17, COL["blue"][0], 700, "middle")
s.text(795, 172, "top priority, 960 times a second", 13, MUTED, 400, "middle")
steps = ["IMU interrupt wakes it", "read the IMU (SPI)", "gravity filter: tilt, heading", "read the drivers' CAN frames",
         "balance controller", "safety gate", "send both wheel currents", "telemetry sample, snapshot"]
for i, t in enumerate(steps):
    y = 206 + i * 31
    s.circle(684, y - 5, 11, "blue"); s.text(684, y, str(i + 1), 11.5, COL["blue"][0], 700, "middle")
    s.text(704, y, t, 13.5, INK)
chan = [("Queue in", "settings, drive, test currents", 170, False), ("Snapshot out", "latest state", 300, True), ("Ring buffer out", "every cycle, for telemetry", 400, True)]
for name, what, y, back in chan:
    pts = [(638, y), (482, y)] if back else [(482, y), (638, y)]
    s.arrow(pts, "blue", width=2.2)
    s.text(560, y - 22, name, 13.5, INK, 650, "middle"); s.text(560, y - 6, what, 11.5, MUTED, 400, "middle")
s.text(30, 516, "The control task never waits: no locks, no memory allocation, no printing.", 13.5, INK, 600)
s.text(30, 538, "Saving settings and firmware updates only while paused: writing to flash stalls both cores.", 13.5, MUTED)
s.save("cores.svg")

# ---- One control cycle
s = Svg(980, 400, "One control cycle", "960 cycles a second: 1042 µs each. Times measured on the robot (console: drv).")
x0, x1 = 60, 920; k = (x1 - x0) / 1042; work = 152; wx = x0 + work * k
s.add(f'<rect x="{x0}" y="104" width="{work*k:.1f}" height="44" fill="{COL["blue"][1]}" stroke="{COL["blue"][0]}" stroke-width="1.4"/>')
s.text(x0 + work * k / 2, 131, "work", 13, COL["blue"][0], 650, "middle")
s.add(f'<rect x="{wx:.1f}" y="104" width="{(1042-work)*k:.1f}" height="44" fill="#f6f8fa" stroke="{LINE}" stroke-width="1.4"/>')
s.text(wx + (1042 - work) * k / 2, 131, "free time, about 890 µs", 14, MUTED, 500, "middle")
for t, lab in [(0, "0"), (work, "≈ 150 µs"), (1042, "1042 µs")]:
    x = x0 + t * k
    s.add(f'<path d="M{x:.1f} 96V156" stroke="{INK}" stroke-width="1.3"/>')
    s.text(x, 90, lab, 13, INK, 600, "middle" if t else "start")
s.add(f'<path d="M{x0} 148L{x0} 196M{wx:.1f} 148L{x1} 196" stroke="{LINE}" stroke-width="1.3" stroke-dasharray="4 3"/>')
seg = [("read IMU", "green"), ("filter", "green"), ("CAN in", "orange"), ("control", "blue"), ("gate", "red"), ("send", "orange")]
w = (x1 - x0) / len(seg)
for i, (t, c) in enumerate(seg):
    st, fl = COL[c]
    s.add(f'<rect x="{x0 + i*w:.1f}" y="200" width="{w:.1f}" height="50" fill="{fl}" stroke="{st}" stroke-width="1.4"/>')
    s.text(x0 + i * w + w / 2, 230, f"{i+1}  {t}", 13.5, st, 650, "middle")
s.text(x0, 272, "IMU interrupt", 12.5, MUTED); s.text(x1, 272, "both currents queued on CAN", 12.5, MUTED, 400, "end")
s.text(60, 322, "Target: under 300 µs from the IMU interrupt to the currents being sent. Measured: 152 µs on average.", 13.5, INK, 600)
s.text(60, 346, "Worst cycle seen balancing: 243 µs (60 s, firmware 0.12.1, its code in internal RAM).", 13.5, MUTED)
s.text(60, 370, "The zoomed row shows the order of the steps, not how long each one takes.", 13.5, MUTED, italic=True)
s.save("control-cycle.svg")

# ---- Controller loop
s = Svg(1000, 470, "How it balances and drives", "Wheel mode. The drive command never pushes the motors directly: it moves the set points.")
top, bot, h = 96, 280, 84
s.box(28, top, 150, h, "Drive command", ["forward and turn", "−1 to 1"], "purple")
s.box(208, top, 178, h, "Set points", ["speed and turn, ramped;", "lean and current to speed up"], "purple")
s.box(416, top, 190, h, "Balance law", ["tilt, tilt rate, wheel speed,", "position, heading, turn rate"], "blue")
s.box(636, top, 156, h, "Limit and gate", ["per-wheel current limit", "safety gate"], "red")
s.box(822, top, 150, h, "Drivers", ["wheel currents", "over CAN"], "orange")
for a, b in [(178, 206), (386, 414), (606, 634), (792, 820)]:
    s.arrow([(a, top + h / 2), (b, top + h / 2)], "blue")
s.box(822, bot, 150, h, "The robot", ["tilts, rolls, turns"], "grey")
s.box(622, bot, 170, h, "Sensors", ["IMU at 960 Hz", "wheel speeds, 1 ms"], "green")
s.box(416, bot, 190, h, "Estimator", ["gravity filter: tilt", "heading, wheel angle"], "green")
s.arrow([(897, top + h), (897, bot - 2)], "grey")
s.arrow([(822, bot + h / 2), (794, bot + h / 2)], "green"); s.arrow([(622, bot + h / 2), (608, bot + h / 2)], "green")
s.arrow([(511, bot), (511, top + h + 2)], "green"); s.text(520, 232, "state", 13, COL["green"][0], 650)
s.text(28, 404, "Left current = sum − difference; right = sum + difference. The sum balances and drives; the difference turns.", 13.5, INK)
s.text(28, 428, "Balance gains from an LQR on a model of the robot (tools/model), trimmed by hand on the Tune tab.", 13.5, MUTED)
s.text(28, 452, "On its rings the robot needs its own controller: ring mode, Stage 9.", 13.5, MUTED)
s.save("controller.svg")

# ---- States
s = Svg(940, 470, "Balance states", "What the page shows, with the firmware's name in brackets.")
s.box(40, 170, 190, 76, "Paused", ["(Disabled) 0 A"], "grey")
s.box(375, 86, 190, 76, "Waiting", ["(Waiting) stand it up"], "yellow")
s.box(710, 170, 190, 76, "Balancing", ["(Active)"], "green")
s.box(375, 280, 190, 76, "Tipped", ["(Tripped) 0 A"], "red")
s.arrow([(230, 190), (373, 130)], "grey"); s.text(268, 146, "Resume", 13.5, INK, 650)
s.arrow([(565, 130), (708, 190)], "green"); s.text(640, 128, "upright and still", 13, INK, 650, "start"); s.text(640, 146, "for 0.3 s", 13, MUTED, 400, "start")
s.arrow([(760, 246), (567, 318)], "red"); s.text(690, 312, "a safety limit trips", 13, INK, 650, "start")
s.arrow([(470, 280), (470, 164)], "yellow"); s.text(480, 254, "Resume", 13.5, INK, 650)
s.arrow([(830, 246), (830, 382), (135, 382), (135, 248)], "grey", dashed=True); s.text(482, 402, "Pause, stop or BOOT: from any state", 13, MUTED, 600, "middle")
s.text(40, 446, "Motors off: the drivers aren't running. The page offers Start motors first.", 13.5, MUTED)
s.save("states.svg")

# ---- Safety gate
s = Svg(980, 560, "The safety gate", "Every motor current goes through it. Any one of these forces 0 A on both wheels.")
rows = ["Not balancing (paused, stop, BOOT)", "Either driver not running", "No IMU data for 3 cycles", "Axle near vertical: tilt can't be read",
        "Tilt more than 25° from its set point", "On its rings (until ring mode, Stage 9)", "Leaning sideways more than 30°", "CAN bus off",
        "A current that isn't a number", "A driver measuring itself (anti-cogging, motor ID)",
        "Runaway: wheels 60 rad/s off their speed for 0.3 s", "Battery empty (after 5 s holding still) or critical"]
for i, t in enumerate(rows):
    y = 92 + i * 36
    s.box(30, y, 380, 28, "", [], "red", rx=8)
    s.text(46, y + 19, t, 13.5, INK, 500)
    s.arrow([(410, y + 14), (520, 304)], "red", width=1.2, head=(i == len(rows) - 1))
s.box(524, 260, 160, 88, "Gate", ["any of these:", "0 A to both wheels"], "red")
s.arrow([(684, 304), (742, 304)], "red")
s.box(744, 260, 210, 88, "Drivers", ["both wheels"], "orange")
s.box(744, 134, 210, 92, "Otherwise", ["each wheel limited to", "the current limit: 0.8 A", "to start, never over 2 A"], "green")
s.arrow([(849, 226), (849, 258)], "green")
s.text(524, 396, "Also: a driver goes to 0 A by itself after 100 ms", 13.5, MUTED)
s.text(524, 418, "without a current frame; the robot stops driving", 13.5, MUTED)
s.text(524, 440, "0.35 s after the last drive frame from the page.", 13.5, MUTED)
s.save("safety-gate.svg")
print("ok")
