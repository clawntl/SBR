from lib import *

# ---- Driving: from a thumb to the wheels
s = Svg(1000, 430, "From your thumb to the wheels", "Everything about how driving feels happens on the page; the robot only gets forward and turn.")
s.box(28, 100, 190, 62, "Touch", ["stick, or Move+Turn, or Tank"], "purple")
s.box(28, 182, 190, 62, "Gamepad", ["of the phone, handheld or PC"], "purple")
s.box(258, 100, 220, 144, "The page", ["deadzone and curve", "turn rate, straight assist", "bindings and profiles", "(per controller, kept on", "the phone or computer)"], "purple")
s.box(518, 120, 200, 104, "Drive frame", ["5 bytes over Wi-Fi:", "forward, turn", "every 100 ms while held"], "blue")
s.box(758, 100, 214, 144, "The robot", ["leans at once; the speed", "follows (speed curve),", "within the Tune tab's", "speed and braking limits"], "green")
s.arrow([(218, 131), (256, 150)], "purple"); s.arrow([(218, 213), (256, 196)], "purple")
s.arrow([(478, 172), (516, 172)], "blue"); s.arrow([(718, 172), (756, 172)], "blue")
s.box(28, 290, 450, 58, "Let go, or lose the link", ["the robot stops driving 0.35 s after the last drive frame"], "red", align="start")
s.box(518, 290, 454, 58, "Pause", ["its own message, at once; a gamepad's Pause works even in its dialog"], "red", align="start")
s.text(28, 394, "Layouts: Stick (one stick: forward and turn), Move+Turn (two sliders), Tank (one slider per wheel).", 13.5, MUTED)
s.save("drive-path.svg")

# ---- Building and updating
s = Svg(1000, 430, "From source to robot", "Building the firmware builds the page into it; both go on the robot as one file.")
s.box(28, 96, 200, 74, "web/src", ["the page: Svelte, TypeScript"], "purple")
s.box(268, 96, 200, 74, "web/build.py", ["Vite, on this PC", "(%LOCALAPPDATA%\\sbr-web)"], "purple")
s.box(508, 96, 200, 74, "One HTML file", ["~380 KB; ~115 KB gzipped", "into the firmware"], "purple")
s.box(28, 216, 200, 74, "firmware/src", ["C++, Arduino 4.0, ESP-IDF 6.1"], "blue")
s.box(268, 216, 200, 74, "PlatformIO", ["pio run -e s31zero", "(runs embed_web.py)"], "blue")
s.box(508, 216, 200, 74, "firmware.bin", ["~1.9 MB"], "blue")
s.arrow([(228, 133), (266, 133)], "purple"); s.arrow([(468, 133), (506, 133)], "purple")
s.arrow([(228, 253), (266, 253)], "blue"); s.arrow([(468, 253), (506, 253)], "blue")
s.arrow([(608, 170), (608, 214)], "purple")
s.box(760, 150, 212, 64, "USB", ["pio run -t upload"], "grey")
s.box(760, 232, 212, 74, "Updates tab", ["over Wi-Fi, motors off;", "goes back if it doesn't start"], "green")
s.arrow([(708, 240), (758, 186)], "grey"); s.arrow([(708, 260), (758, 268)], "green")
s.box(28, 334, 680, 64, "Driver firmware", ["the MiniFOC boards' own firmware: from the Updates tab, over CAN, one board at a time"], "orange", align="start")
s.arrow([(708, 366), (866, 366), (866, 308)], "orange", head=False, dashed=True)
s.save("build-flow.svg")

# ---- Wi-Fi
s = Svg(940, 420, "Connecting to the robot", "Wi-Fi 2.4 GHz. Change names and passwords on the Settings tab.")
s.box(330, 150, 280, 96, "The robot", ["has its own network,", "and can join yours too"], "blue")
s.box(28, 110, 260, 176, "Its own network", ["name: SBR-XXXX (see Info)", "password: robotrobot", "address: http://192.168.4.1", "", "Your phone's sign-in prompt", "opens the page."], "purple", align="start")
s.box(652, 110, 260, 176, "Your network (optional)", ["Settings tab: scan, pick, join", "address: http://sbr-xxxx.local", "", "Its own network stays on too", "unless you switch it off."], "green", align="start")
s.arrow([(330, 198), (290, 198)], "purple", both=True, dashed=True); s.arrow([(610, 198), (650, 198)], "green", both=True, dashed=True)
s.box(28, 312, 884, 76, "If you can't reach it", ["Hold BOOT for 5 s: it forgets your network and its own network goes back to the defaults.",
      "With its own network switched off, it comes back by itself after 30 s without your network."], "red", align="start")
s.save("wifi.svg")

# ---- Stages
s = Svg(1000, 300, "The stages", "Each stage ends with tests on the robot. Details: docs/ROADMAP.md.")
st = [("0", "Toolchain", "done"), ("1", "Bring-up", "done"), ("2", "IMU stream", "done"), ("3", "Gravity filter", "done"),
      ("4", "Motor link", "done"), ("5", "Timing", "done"), ("6", "Model, gains", "open"), ("7", "First balance", "done"),
      ("8", "Driving", "gaps"), ("9", "Ring mode", "todo")]
C2 = {"done": "green", "gaps": "yellow", "open": "blue", "todo": "grey"}
x0, dx, y = 70, 96, 140
s.add(f'<path d="M{x0} {y}H{x0 + 9*dx}" stroke="{LINE}" stroke-width="4" data-under=""/>')
for i, (n, name, k) in enumerate(st):
    x = x0 + i * dx
    s.circle(x, y, 24, C2[k], n)
    s.text(x, y + 50, name, 13, INK, 600, "middle")
s.text(x0 + 7.5 * dx, 90, "balances and drives today", 12.5, MUTED, 400, "middle")
s.add(f'<path d="M{x0 + 7*dx - 30} 98H{x0 + 8*dx + 30}" stroke="{COL["green"][0]}" stroke-width="1.6"/>')
s.legend(70, 250, [("Done", "green", "box"), ("Accepted in use; some checks not run", "yellow", "box"), ("In progress, or checks still to run", "blue", "box"), ("Not started", "grey", "box")])
s.save("stages.svg")
print("ok")
