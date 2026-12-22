from lib import *

# ---- System
s = Svg(1000, 660, "What's in the robot", "The parts and how they're connected.")
s.box(30, 128, 170, 72, "Battery", ["3S 18650 Li-ion, ~11 V"], "red")
s.group(228, 92, 400, 262, "Controller board")
s.box(248, 128, 150, 64, "5 V buck", ["power for the board"], "red")
s.box(248, 220, 150, 64, "IMU", ["LSM6DSV16X"], "green")
s.box(428, 128, 180, 110, "ESP32-S31-Zero", ["2 cores, 320 MHz", "Wi-Fi 2.4 GHz, USB"], "blue")
s.box(428, 270, 180, 64, "CAN transceiver", ["SIT1051T/3"], "orange")
s.arrow([(200, 160), (246, 160)], "red")
s.arrow([(398, 160), (426, 160)], "red"); s.text(412, 150, "5 V", 12, MUTED, 600, "middle")
s.arrow([(398, 252), (426, 225)], "green", both=True); s.text(323, 304, "SPI 10 MHz + INT1", 12, MUTED, 400, "middle")
s.arrow([(518, 238), (518, 268)], "orange", both=True)
s.box(700, 110, 270, 78, "Phone, handheld or PC", ["the robot's web page, over Wi-Fi", "touch or a gamepad"], "purple")
s.box(700, 210, 270, 64, "PC over USB", ["console, flashing, telemetry"], "grey")
s.arrow([(608, 150), (698, 150)], "purple", both=True, dashed=True)
s.arrow([(608, 225), (650, 225), (650, 242), (698, 242)], "grey", both=True)
# CAN bus
s.add(f'<path d="M150 410H850" stroke="{COL["orange"][0]}" stroke-width="5" stroke-linecap="round"/>')
s.text(860, 415, "CAN bus", 14, COL["orange"][0], 650)
s.text(860, 433, "1 Mbit/s", 12.5, MUTED)
s.arrow([(518, 334), (518, 404)], "orange", both=True)
s.box(180, 444, 260, 64, "MiniFOC Mk2 driver, node 1", ["field-oriented motor control"], "orange")
s.box(560, 444, 260, 64, "MiniFOC Mk2 driver, node 2", ["field-oriented motor control"], "orange")
s.arrow([(310, 412), (310, 442)], "orange", both=True); s.arrow([(690, 412), (690, 442)], "orange", both=True)
s.box(180, 530, 260, 50, "Left wheel", ["GM3506 gimbal motor"], "grey")
s.box(560, 530, 260, 50, "Right wheel", ["GM3506 gimbal motor"], "grey")
s.arrow([(310, 508), (310, 528)], "grey"); s.arrow([(690, 508), (690, 528)], "grey")
s.arrow([(115, 200), (115, 476), (178, 476)], "red")
s.arrow([(115, 476), (115, 600), (880, 600), (880, 476), (822, 476)], "red")
s.text(500, 593, "Battery to both drivers", 12.5, COL["red"][0], 600, "middle")
s.legend(30, 640, [("Power", "red", "line"), ("Sensor", "green", "line"), ("CAN", "orange", "line"), ("Wi-Fi", "purple", "line"), ("USB", "grey", "line")])
s.save("system.svg")

# ---- Pins
s = Svg(980, 560, "Controller pins", "The Zero's two headers, seen from above.")
bx, by, bw, bh = 400, 96, 180, 400
s.add(f'<rect x="{bx}" y="{by}" width="{bw}" height="{bh}" rx="16" fill="#24292f"/>')
s.add(f'<rect x="{bx+50}" y="{by+18}" width="80" height="34" rx="6" fill="#57606a"/>')
s.text(bx + 90, by + 40, "USB-C", 12.5, "#ffffff", 600, "middle")
s.text(bx + 90, by + 170, "ESP32-S31", 15, "#ffffff", 650, "middle")
s.text(bx + 90, by + 190, "Zero", 15, "#ffffff", 650, "middle")
s.add(f'<circle cx="{bx+52}" cy="{by+250}" r="9" fill="#2da44e"/>'); s.text(bx + 70, by + 255, "LED 60", 11.5, "#d0d7de", 400, "start")
s.add(f'<rect x="{bx+40}" y="{by+286}" width="24" height="16" rx="3" fill="#d0d7de"/>'); s.text(bx + 70, by + 299, "BOOT 61", 11.5, "#d0d7de", 400, "start")
L = [("5V", "5 V in, from the buck", "red"), ("GND", "Ground", "grey"), ("3V3", "3.3 V out: IMU, CAN logic", "red"),
     ("0", "IMU CS", "green"), ("1", "IMU SCK", "green"), ("2", "IMU SDI (MOSI)", "green"), ("3", "IMU SDO (MISO)", "green"),
     ("4", "CAN TX", "orange"), ("5", "CAN RX", "orange")]
R = [("58", "UART0 TX: leave free", "grey"), ("59", "UART0 RX: leave free", "grey"), ("51", "I²C SCL: battery monitor, later", "yellow"),
     ("50", "I²C SDA: battery monitor, later", "yellow"), ("49", "Spare (2nd CAN RX)", "grey"), ("48", "Spare", "grey"),
     ("47", "Spare (2nd CAN TX)", "grey"), ("46", "IMU INT1", "green"), ("6", "Spare, slow signals", "grey")]
for i, (p, t, c) in enumerate(L):
    y = by + 60 + i * 38
    s.add(f'<circle cx="{bx+14}" cy="{y}" r="7" fill="#d4a72c" stroke="#9a6700"/>')
    s.text(bx + 28, y + 5, p, 12, "#ffffff", 600)
    st, fl = COL[c]; w = len(t) * 7.4 + 24
    s.add(f'<path d="M{bx+7} {y}H{bx-18}" stroke="{st}" stroke-width="2"/>')
    s.add(f'<rect x="{bx-18-w}" y="{y-13}" width="{w}" height="26" rx="13" fill="{fl}" stroke="{st}"/>')
    s.text(bx - 18 - w / 2, y + 5, t, 13, INK, 500, "middle")
for i, (p, t, c) in enumerate(R):
    y = by + 60 + i * 38
    s.add(f'<circle cx="{bx+bw-14}" cy="{y}" r="7" fill="#d4a72c" stroke="#9a6700"/>')
    s.text(bx + bw - 28, y + 5, p, 12, "#ffffff", 600, "end")
    st, fl = COL[c]; w = len(t) * 7.2 + 24
    dash = ' stroke-dasharray="4 3"' if c == "yellow" else ""
    s.add(f'<path d="M{bx+bw-7} {y}H{bx+bw+18}" stroke="{st}" stroke-width="2"{dash}/>')
    s.add(f'<rect x="{bx+bw+18}" y="{y-13}" width="{w}" height="26" rx="13" fill="{fl}" stroke="{st}"{dash}/>')
    s.text(bx + bw + 18 + w / 2, y + 5, t, 13, INK, 500, "middle")
s.text(490, 528, "Numbers are GPIOs. Pins are set in firmware/include/PinConfig.h: ask before changing them.", 13, MUTED, 400, "middle")
s.save("pins.svg")

# ---- CAN bus
s = Svg(940, 470, "The CAN bus", "Classic CAN, 11-bit IDs, 1 Mbit/s, sample point 87.5 %.")
st = COL["orange"][0]
s.add(f'<path d="M110 196H830" stroke="{st}" stroke-width="4"/><path d="M110 218H830" stroke="{st}" stroke-width="4" opacity=".55"/>')
s.text(100, 200, "CANH", 12, MUTED, 600, "end"); s.text(100, 223, "CANL", 12, MUTED, 600, "end")
s.box(360, 88, 220, 70, "Controller board", ["termination jumper open"], "blue")
s.arrow([(470, 158), (470, 192)], "orange", both=True)
s.box(60, 250, 230, 74, "MiniFOC node 1: left", ["at one end, 120 Ω on"], "orange")
s.box(650, 250, 230, 74, "MiniFOC node 2: right", ["at the other end, 120 Ω on"], "orange")
s.arrow([(175, 218), (175, 248)], "orange", both=True); s.arrow([(765, 218), (765, 248)], "orange", both=True)
s.box(360, 250, 220, 74, "CANable + CAN Bench", ["short stub, listen only", "for testing"], "grey", dashed=True)
s.arrow([(470, 218), (470, 248)], "grey", both=True, dashed=True)
rows = [("0x010", "Controller → both drivers", "wheel currents, 960 times a second (a driver goes to 0 A after 100 ms without one)"),
        ("0x021, 0x022", "Controller → driver 1, 2", "commands: start, settings, firmware update"),
        ("0x101, 0x102", "Driver 1, 2 → controller", "wheel speed every 1 ms, status every 100 ms, replies")]
for i, (id_, who, what) in enumerate(rows):
    y = 372 + i * 28
    s.text(40, y, id_, 13.5, st, 700); s.text(150, y, who, 13.5, INK, 600); s.text(345, y, what, 13.5, MUTED)
s.save("can-bus.svg")
print("ok")
