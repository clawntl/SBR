#!/usr/bin/env python3
"""Controller drawings for the Controller dialog, from OpenController.

OpenController (github.com/Brunovncs/OpenController, MIT) draws each kind of
controller on a 400 by 280 grid in assets/pads.json, and knows which drawing
each USB vendor and product id gets (crates/open-controller-core/src/models.rs).
This keeps the gamepads and handhelds the robot can be driven with (two sticks,
or one), leaves out wheels, flight sticks, arcade sticks, pads without a stick,
the rear views and the drawings under share-alike licences, rounds the numbers
to one decimal, adds this project's own drawings (pads-own.json: the Retroid
Pocket G2 and 5, the DualShock 3's parts, the DualShock 4's d-pad) and writes web/vendor/opencontroller/pads.json.

  python web/tools/pads.py <OpenController checkout>

The commit it was made from is pinned in web/vendor/opencontroller/VENDORED.md.
"""

import json
import os
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "vendor", "opencontroller")

# The drawings kept, with the name the Drawing list shows.
LOOKS = {
    "dualsense": "DualSense", "dualsenseEdge": "DualSense Edge", "ds4": "DualShock 4", "ds3": "DualShock 3",
    "xbox": "Xbox Series", "xboxOne": "Xbox One", "xboxElite2": "Xbox Elite 2", "xbox360": "Xbox 360",
    "switchPro": "Switch Pro", "switch2Pro": "Switch 2 Pro", "joycons": "Joy-Con pair",
    "joyconLeft": "Joy-Con (L)", "joyconRight": "Joy-Con (R)", "gamecube": "GameCube", "nintendo64": "Nintendo 64",
    "steamDeck": "Steam Deck", "rogAlly": "ROG Ally", "rogAllyX": "ROG Ally X", "legionGo": "Legion Go",
    "handheld": "Handheld", "steamController": "Steam Controller", "steamController2": "Steam Controller (2026)",
    "ultimate2": "8BitDo Ultimate 2", "ultimate2c": "8BitDo Ultimate 2C", "ultimate": "8BitDo Ultimate",
    "ultimateBluetooth": "8BitDo Ultimate Bluetooth", "sn30pro": "8BitDo Pro 2", "bitdoSn30Pro": "8BitDo SN30 Pro",
    "bitdoPro3": "8BitDo Pro 3", "n64": "8BitDo 64",
    "gamesirG7": "GameSir G7", "gamesirG7Pro": "GameSir G7 Pro", "gamesirNova": "GameSir Nova",
    "gamesirSuperNova": "GameSir Super Nova", "gamesirCyclone": "GameSir Cyclone 2", "gamesirTarantula": "GameSir Tarantula Pro",
    "flydigiVader": "Flydigi Vader", "flydigiApex": "Flydigi Apex 5", "flydigiApex2": "Flydigi Apex 2",
    "flydigiApex6": "Flydigi Apex 6", "flydigiDirewolf4": "Flydigi Direwolf 4",
    "razerWolverineV2": "Razer Wolverine V2", "razerWolverineV3": "Razer Wolverine V3", "rogRaikiri2": "ROG Raikiri II",
    "victrixBfg": "Victrix Pro BFG", "naconRev5Pro": "Nacon Revolution 5 Pro", "turtleBeachStealthUltra": "Turtle Beach Stealth Ultra",
    "powerAXbox": "PowerA (Xbox)", "powerASwitch": "PowerA (Switch)", "horipadSwitch": "HORIPAD (Switch)",
    "horipadSteam": "HORIPAD for Steam", "horiOcta": "HORI Octa", "logitechF310": "Logitech F310",
    "redragonHarrow": "Redragon Harrow", "redragonSaturn": "Redragon Saturn", "g820": "Redragon Darkflame",
    "onikumaC1": "Onikuma C1", "leadjoyXenoPro": "LeadJoy Xeno Pro", "atariVcs": "Atari VCS",
    "amazonLuna": "Amazon Luna", "nvidiaShield": "NVIDIA SHIELD", "generic": "Other",
}

# A model without a drawing of its own gets its family's, as OpenController's art::look does.
FAMILY = {
    "DualSense": "dualsense", "DualSenseEdge": "dualsenseEdge", "DualShock4": "ds4", "DualShock3": "ds3",
    "Ps2Adapter": "ds3", "Xbox": "xbox", "XboxElite": "xboxElite2", "SwitchPro": "switchPro", "JoyCons": "joycons",
    "GameCube": "gamecube", "SteamController": "steamController", "SteamDeck": "steamDeck", "Handheld": "handheld",
    "EightBitDoUltimate": "ultimate", "EightBitDoUltimate2C": "ultimate2c", "EightBitDoFour": "sn30pro",
    "EightBitDoPro2": "sn30pro", "FlydigiApex": "flydigiApex", "FlydigiApex2": "flydigiApex2", "Flydigi": "flydigiVader",
    "Luna": "amazonLuna", "Shield": "nvidiaShield",
}
# Not something to drive a balancing robot with.
NOT_A_PAD = re.compile(r"wheel|racing|pedal|flight|hotas|throttle|joystick|arcade|fight ?stick|guitar|drum|dance|"
                       r"extreme 3d|g29|g920|g923|driving force|t\.?flight|fightpad|mouse|keyboard|remote", re.I)
# What OpenController's THIRD_PARTY_NOTICES.md asks of the drawings kept here.
CREDITS = ("The DualShock 4 and DualShock 3 drawings are traced from \"Dualshock 4 Layout.svg\" and "
           "\"Dualshock3 Layout.svg\" by Tokyoship on Wikimedia Commons, CC BY 3.0 "
           "(creativecommons.org/licenses/by/3.0/), changed here: the d-pads, and the DualShock 3's outline, shoulders "
           "and buttons; the Joy-Con, from \"Nintendo Switch Joy-Con illustration.svg\", "
           "public domain. The rest are OpenController's own traces; scripts/pads/README.md there lists every source.")
# Left out for their share-alike licences: googleStadia, xboxS.


def rounded(v):
    """Numbers in path strings and lists to one decimal: the drawing is 400 wide."""
    if isinstance(v, str):
        return re.sub(r"-?\d+\.\d+", lambda m: ("%.1f" % float(m.group())).rstrip("0").rstrip("."), v)
    if isinstance(v, float):
        return round(v, 1)
    if isinstance(v, list):
        return [rounded(x) for x in v]
    if isinstance(v, dict):
        return {k: rounded(x) for k, x in v.items()}
    return v


def main(src):
    commit = subprocess.run(["git", "-C", src, "rev-parse", "HEAD"], capture_output=True, text=True, check=True).stdout.strip()
    pads = json.load(open(os.path.join(src, "assets", "pads.json"), encoding="utf-8"))
    looks = {}
    for key, name in LOOKS.items():
        look = rounded(pads[key])
        look["name"] = name
        looks[key] = look
    # This project's own drawings and changes (web/tools/pads-own.json): added, or laid over OpenController's.
    own = json.load(open(os.path.join(HERE, "pads-own.json"), encoding="utf-8"))
    for key, look in own["looks"].items():
        looks[key] = rounded(look)
    for key, patch in own["patch"].items():
        looks[key].update({k: v for k, v in patch.items() if k not in ("buttons", "panels+")})
        for b in looks[key]["buttons"]:
            if b["input"] in patch.get("buttons", {}):
                b.pop("circle", None)
                b.pop("d", None)
                b.update(patch["buttons"][b["input"]])
        looks[key]["panels"] = looks[key].get("panels", []) + patch.get("panels+", [])
    models = []
    rows = open(os.path.join(src, "crates", "open-controller-core", "src", "models.rs"), encoding="utf-8").read()
    for m in re.finditer(r'm\(0x([0-9a-fA-F]{4}), 0x([0-9a-fA-F]{4}), Family::(\w+), "([^"]+)"\)([^\n]*)', rows):
        vid, pid, fam, name, rest = m.groups()
        d = re.search(r'\.drawing\("(\w+)"\)', rest)
        key = d.group(1) if d else FAMILY.get(fam)
        if not key or key not in looks or NOT_A_PAD.search(name):
            continue
        shown = re.search(r'\.shown\("([^"]+)"\)', rest)
        models.append([vid.lower(), pid.lower(), key, shown.group(1) if shown else name])
    out = {
        "about": "Controller drawings (400 by 280) and which USB ids get each, from OpenController "
                 f"(github.com/Brunovncs/OpenController, commit {commit}). Made by web/tools/pads.py.",
        "licence": open(os.path.join(src, "LICENSE"), encoding="utf-8").read().strip(),
        "credits": CREDITS,
        "looks": looks,
        "models": models,
        "byName": own["byName"],
    }
    os.makedirs(OUT, exist_ok=True)
    path = os.path.join(OUT, "pads.json")
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    print(f"{len(looks)} drawings, {len(models)} models, {os.path.getsize(path)} bytes, from {commit}")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
