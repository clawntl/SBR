from math import cos, sin, radians
from lib import *

def sub(s, x, y, base, low, size=14, col=INK, weight=400, anchor="start"):
    """Text with a subscript, e.g. x_{ref}."""
    s.text(x, y, base + ("_{" + low + "}" if low else ""), size, col, weight, anchor)

def sum_(s, x, y, signs):
    """Summing junction; signs: list of (dx, dy, '+'/'−') placed around it."""
    s.add(f'<circle cx="{x}" cy="{y}" r="15" fill="#ffffff" stroke="{INK}" stroke-width="1.6"/>')
    s.text(x, y + 5, "Σ", 15, INK, 600, "middle")
    for dx, dy, t in signs:
        s.text(x + dx, y + dy, t, 15, INK, 700, "middle")

# ---- The wheel-mode model
s = Svg(1000, 470, "The wheel-mode model", "Side view, front to the right. Two wheels and the body, rolling on flat ground: tools/model/design.py.")
cx, fl, R, th = 250, 400, 62, radians(16)
ax, ay = cx, fl - R
L = 190
bx, by = ax + L * sin(th), ay - L * cos(th)
s.add(f'<path d="M60 {fl}H470" stroke="{LINE}" stroke-width="2.5"/>')
# body: a thick bar from the axle along the tilt
s.add(f'<path d="M{ax} {ay}L{ax + 250 * sin(th):.1f} {ay - 250 * cos(th):.1f}" stroke="#c9ced4" stroke-width="34" stroke-linecap="round"/>')
s.add(f'<circle cx="{ax}" cy="{ay}" r="{R}" fill="#57606a" stroke="#3d444c" stroke-width="2"/>')
s.add(f'<circle cx="{ax}" cy="{ay}" r="8" fill="#ffffff"/>')
# vertical reference and the tilt angle
s.add(f'<path d="M{ax} {ay}V{ay - 250}" stroke="{MUTED}" stroke-width="1.2" stroke-dasharray="5 4"/>')
ra = 120
s.add(f'<path d="M{ax} {ay - ra}A{ra} {ra} 0 0 1 {ax + ra * sin(th):.1f} {ay - ra * cos(th):.1f}" fill="none" stroke="{COL["blue"][0]}" stroke-width="2" marker-end="url(#h-blue)"/>')
s.text(ax - 10, ay - ra + 4, "θ tilt", 15, COL["blue"][0], 700, "end")
# centre of mass and gravity
s.add(f'<circle cx="{bx:.1f}" cy="{by:.1f}" r="7" fill="{COL["purple"][0]}"/>')
s.arrow([(bx, by + 8), (bx, by + 62)], "red")
s.text(bx + 10, by + 50, "m_{b} g", 15, COL["red"][0], 700)
s.text(bx + 16, by - 6, "centre of mass", 13.5, COL["purple"][0], 650)
# L along the body, on its left side
s.add(f'<path d="M{ax + 9 * sin(th):.1f} {ay - 9 * cos(th):.1f}L{bx - 8 * sin(th):.1f} {by + 8 * cos(th):.1f}" stroke="{COL["purple"][0]}" stroke-width="1.5" marker-start="url(#h-purple)" marker-end="url(#h-purple)"/>')
lx, ly = ax + (L * 0.45) * sin(th) + 24, ay - (L * 0.45) * cos(th) + 5
s.text(lx, ly, "L", 15, COL["purple"][0], 700)
# wheel angle
rw = R + 16
s.add(f'<path d="M{ax + rw * cos(radians(200)):.1f} {ay - rw * sin(radians(200)):.1f}A{rw} {rw} 0 0 1 {ax + rw * cos(radians(250)):.1f} {ay - rw * sin(radians(250)):.1f}" fill="none" stroke="{COL["green"][0]}" stroke-width="2" marker-end="url(#h-green)"/>')
s.text(ax - R - 30, ay + 36, "φ wheel", 15, COL["green"][0], 700, "end")
# radius
s.add(f'<path d="M{ax} {ay}L{ax + R * cos(radians(-40)):.1f} {ay - R * sin(radians(-40)):.1f}" stroke="#ffffff" stroke-width="1.5"/>')
s.text(ax + 30, ay + 10, "r", 14, "#ffffff", 700)
# ground speed
s.arrow([(ax - 40, fl + 26), (ax + 60, fl + 26)], "green"); s.text(ax + 70, fl + 31, "v = r · dφ/dt", 14, COL["green"][0], 650)
# motor torque
s.text(ax + R + 18, ay + 10, "τ = K_{t} i on each wheel,", 14, COL["orange"][0], 700)
s.text(ax + R + 18, ay + 30, "the same back on the body", 13.5, MUTED)
# parameter table
tx, ty = 540, 118
s.text(tx, ty, "State and input", 15, INK, 700)
s.text(tx, ty + 24, "x = [ φ, θ, dφ/dt, dθ/dt ]", 14, INK)
s.text(tx, ty + 46, "u = i, the current in each wheel", 14, INK)
s.text(tx, ty + 84, "Values (tools/model/robot.json)", 15, INK, 700)
rows = [("m", "b", "body mass", "0.456 kg", "weighed"), ("m", "w", "wheel and rotor", "0.045 kg", "weighed + est."),
        ("r", "", "wheel radius", "29 mm", "CAD"), ("L", "", "axle to body CoM", "57 mm", "from a balance test"),
        ("k", "", "body radius of gyration", "44 mm", "estimate"), ("K", "t", "motor constant", "0.064 N·m/A", "measured"),
        ("I", "w", "wheel inertia = K_{t} / 3470", "1.84e−5 kg·m²", "spin test")]
for k, (a, b, what, val, src) in enumerate(rows):
    y = ty + 112 + k * 24
    sub(s, tx, y, a, b, 14, INK, 650); s.text(tx + 34, y, what, 13.5, MUTED)
    s.text(tx + 230, y, val, 13.5, INK, 600); s.text(tx + 336, y, src, 12.5, MUTED)
s.text(28, 452, "Linearised about upright (sin θ ≈ θ). Friction and the motors' current lag are left out of the model, then checked in the margins.", 13, MUTED)
s.save("model.svg")

# ---- The LQR loop
s = Svg(1000, 500, "The balance loop", "State feedback with feed-forward, once per control cycle (960 Hz).")
y0, h = 142, 76
yc = y0 + h / 2
s.box(28, y0, 170, h, "Reference generator", ["ramps speed and turn;", "lean and feed-forward"], "purple")
sum_(s, 252, yc, [(-24, -10, "+"), (-14, 34, "−")])
s.box(296, y0, 232, h, "Gains  −K", ["pitch: k_{pos}, k_{tilt}, k_{speed}, k_{rate}", "yaw: k_{heading}, k_{yaw rate}"], "blue")
sum_(s, 572, yc, [(-24, -10, "+"), (12, -24, "+")])
s.box(614, y0, 160, h, "Mix and limit", ["i_{L} = Σ − Δ,  i_{R} = Σ + Δ", "clamp to ±I_{max}"], "red")
s.box(800, y0, 172, h, "Safety gate", ["0 A on both wheels", "if anything's wrong"], "red")
s.arrow([(198, yc), (235, yc)], "purple"); sub(s, 204, yc + 24, "x", "ref", 13, COL["purple"][0], 650)
s.arrow([(267, yc), (294, yc)], "blue")
s.arrow([(528, yc), (555, yc)], "blue")
s.arrow([(587, yc), (612, yc)], "blue")
s.arrow([(774, yc), (798, yc)], "red")
s.arrow([(113, y0), (113, 106), (572, 106), (572, yc - 17)], "purple")
s.text(300, 91, "u_{ff}: feed-forward for lean, acceleration and friction", 13.5, COL["purple"][0], 650)
yb = 322
s.box(800, yb, 172, h, "The robot", ["drivers, motors, body:", "ẋ = A x + B u"], "grey")
s.box(560, yb, 190, h, "Sensors", ["IMU, 960 Hz", "wheel speeds, every 1 ms"], "green")
s.box(296, yb, 214, h, "Estimator", ["gravity filter, wheel angle:", "tilt, wheel, heading, rates"], "green")
s.arrow([(886, y0 + h), (886, yb - 2)], "red"); s.text(896, 278, "i_{L}, i_{R} over CAN", 13, MUTED)
s.arrow([(800, yb + h / 2), (752, yb + h / 2)], "green")
s.arrow([(560, yb + h / 2), (512, yb + h / 2)], "green")
s.arrow([(296, yb + h / 2), (252, yb + h / 2), (252, yc + 17)], "green"); s.text(262, 292, "x̂", 15, COL["green"][0], 700)
s.text(28, 444, "Tilt and turning don't affect each other in the linear model, so K splits into pitch (both wheels together, Σ) and yaw (the difference, Δ).", 13.5, INK)
s.text(28, 468, "Pitch gains: the LQR in tools/model/design.py, trimmed by hand on the Tune tab. Yaw gains: set by hand for now.", 13.5, MUTED)
s.save("lqr-loop.svg")

# ---- The gravity filter
s = Svg(1000, 480, "The gravity filter", "Keeps the up direction u from the gyro, corrected by the accelerometer. firmware/src/est/GravityFilter.cpp")
ya, yb2 = 150, 300
s.text(28, ya + 5, "gyro ω_{m}", 14, INK, 650)
sum_(s, 150, ya, [(-22, -10, "+"), (-14, 32, "−")])
s.arrow([(90, ya), (133, ya)], "blue")
sum_(s, 330, ya, [(-22, -10, "+"), (-14, 32, "+")])
s.arrow([(165, ya), (313, ya)], "blue"); s.text(240, ya - 10, "ω", 15, COL["blue"][0], 700, "middle")
s.box(400, ya - 36, 240, 72, "Turn u", ["u ← normalize(u − Δt · ω_{c} × u)"], "blue")
s.arrow([(345, ya), (398, ya)], "blue"); sub(s, 352, ya - 10, "ω", "c", 14, COL["blue"][0], 700)
s.box(700, ya - 46, 272, 92, "Outputs", ["tilt θ = atan2(−u_{x}, u_{z})", "side lean λ = asin(u_{y})", "turn rate = ω · u"], "blue")
s.arrow([(640, ya), (698, ya)], "blue"); s.text(668, ya - 10, "u", 15, COL["blue"][0], 700, "middle")
s.box(172, ya + 50, 130, 50, "", ["b ← b − k_{i} e Δt"], "purple")
s.text(237, ya + 118, "gyro offset, learnt", 12.5, MUTED, 400, "middle")
s.arrow([(172, ya + 75), (150, ya + 75), (150, ya + 17)], "purple"); s.text(140, ya + 52, "b", 15, COL["purple"][0], 700, "end")
s.text(28, yb2 + 5, "accel f_{m}", 14, INK, 650)
sum_(s, 150, yb2, [(-22, -10, "+"), (-14, 34, "−")])
s.arrow([(90, yb2), (133, yb2)], "orange")
s.box(196, yb2 - 26, 160, 52, "", ["û = normalize(·)"], "orange")
s.arrow([(165, yb2), (194, yb2)], "orange")
s.box(400, yb2 - 26, 240, 52, "", ["e = w · (û × u)"], "green")
s.arrow([(356, yb2), (398, yb2)], "orange")
s.arrow([(520, ya + 36), (520, yb2 - 28)], "blue"); s.text(530, ya + 78, "u", 15, COL["blue"][0], 700)
# e goes up to both: k_p into the second junction, k_i into the bias
s.arrow([(460, yb2 - 26), (460, ya + 75), (304, ya + 75)], "green", head=True)
s.arrow([(330, ya + 75), (330, ya + 17)], "green"); s.text(340, ya + 52, "k_{p} e", 14, COL["green"][0], 700)
s.box(40, 380, 290, 62, "", ["f_{pred} = a_{ref} + α × r + ω × (ω × r)", "the robot's own motion at the IMU"], "orange")
s.arrow([(150, 380), (150, yb2 + 17)], "orange"); sub(s, 160, 352, "f", "pred", 14, COL["orange"][0], 700)
s.box(400, 380, 240, 62, "", ["w = 1 when ‖f_{m} − f_{pred}‖ = g,", "0 when it's 0.2 g or more off"], "yellow")
s.arrow([(520, 380), (520, yb2 + 28)], "yellow"); s.text(530, 356, "w", 15, COL["yellow"][0], 700)
s.text(700, 300, "k_{p} = 1.0 rad/s, k_{i} = 0.1 rad/s²", 13.5, INK, 600)
s.text(700, 324, "No angles inside: works upside down.", 13.5, MUTED)
s.text(700, 348, "Heading has no gravity reference:", 13.5, MUTED)
s.text(700, 368, "it's the gyro alone, zeroed on the Tune tab.", 13.5, MUTED)
s.text(700, 404, "f_{m}: the accelerometer after its", 13.5, MUTED)
s.text(700, 424, "calibration (spec 5.4), in body axes.", 13.5, MUTED)
s.save("filter.svg")
print("ok")
