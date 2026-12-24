# CAD

Read [AGENTS.md](../../AGENTS.md) first: its rules apply here too.

The user is remaking the robot's CAD in SolidCraft (roadmap H-2). `cad/` holds the exported STEP and STL files: the roll ring, the angle jig plate and the stacked controller boards.

## Rules

- The user draws the controller board's outline and mounting holes. Agree the outline, holes, connector sides and heights with them before any PCB layout. SolidCraft can import the KiCad files directly.
- A change to the board's outline, holes, connectors or the IMU's place affects [PCB.md](PCB.md) as well. A new IMU position or direction also changes the firmware ([FIRMWARE.md](FIRMWARE.md)).

## What other work needs from the CAD

- Inertia and centre of mass for `tools/model/robot.json` (roadmap W-1). Today's figures are from weighed parts and estimates; ring mode tuning (Stage 9) waits on the real ones.
- Geometry in use now, from spec §7.1 and §12: IMU at (0, 0, 56.5 mm) from the axle, ring centre 48 mm above the axle, wheel radius 29 mm, ring half-axes 70.2 mm and 78 mm, track width 90 mm. The spec is the master copy.
- Robot axes: x forward, y left, z up, origin on the wheel axle.
- A printed mark on the body showing which way it faces (roadmap W-11).

## Board facts the CAD needs

- Two boards joined by mouse bites when made, then snapped apart and stacked on 1.27 mm headers and sockets, 5.5 mm apart: power board on top, control board below. Four 3D printed spacers, 5.5 mm tall and about 5 mm across, M2.5 screws right through both boards (user, 2026-12-24).
- Each board is 55 × 40 mm with R3.5 corners (user, 2026-12-24). Four M2.5 holes (2.7 mm), 3.5 mm in from the edges: 48 × 33 mm apart. The power board has a cut-out for the battery plug in the middle of its rear edge, 12 mm wide and 7.65 mm deep (user, 2026-12-24). The old board was 55 × 32 mm, holes 49 × 26 mm apart.
- Proposed placement (2026-12-24), in [PCB.md](PCB.md): IMU exactly at the control board's centre. **Front edge:** headlights and, in the middle, the power button, on the power board; the ESP32's antenna below them, so keep metal away. **Rear edge:** battery plug in the middle and taillights on the power board; USB-C in the middle, reset and boot buttons on the control board, and two status lights right under the taillights; underneath, from the middle outwards: the I²C plug directly below the USB-C (goes in from the rear), a module CAN plug and an LED board plug on each side (these go in from below). The buttons and USB-C stick out 1 mm. Motor CAN plugs underneath at the middle of each short side, where the motor power wires (18 AWG) come down through 16 × 4 mm notches in the control board. Tallest parts above the power board: about 5 mm (XT30, two capacitors up to 5.9 mm).
- The ESP32 module's antenna must not stick out past the current outline (user, 2026-12-24).
- Motor power wires leave the power board vertically (user, 2026-12-24).
- Aim for weight spread evenly about the board's centre.
- The chassis arms to the four board holes run at an angle over the board's corners. The user may later bring them out at 90° so that they no longer overlap the board (2026-12-24): an idea, not decided. Until then the corners stay clear of tall parts.

### Stacked model of the boards

`cad/STEP Files/Controller Boards Stacked.step` holds both boards, stacked, with their parts and the battery plug plugged in. It is AP214 STEP, about 14 MB. Export it again after any change to the board (about 10 s; it only reads the saved board file):

```powershell
& "C:/Program Files/KiCad/10.0/bin/python.exe" "hardware/controller-board/tools/export_stack.py"
```

- `--bare` leaves out the parts (0.2 MB), `--plug B`, `U` or `none` changes the battery plug (default `A`: XT30ULW-F with its wires up; `B`: wires down; `U`: straight XT30U-F), `--gap 6` sets another spacing in mm, `--out FILE` another file.
- Origin: the control board's centre (the IMU's place), on the underside of the board. +Y is the robot's front, +X its right, +Z up: not the robot axes above.
- Heights measured in the file, in mm: control board 0 to 1.6, power board 7.1 to 8.7, top of the battery plug 16.0 (its wires leave upwards from there, about 2 mm inside the board edge), capacitors C26 and C43 14.1, lowest parts −4.4 (LED sockets J14 and J15; the CAN sockets J1, J2, J5 and J11 reach −4.3). So 20.4 mm in all, without wires and the plugs underneath.
- The plug ends flush with the power board's rear edge (0.05 mm out); the USB-C sticks out furthest, 1 mm. It is a simplified model from Amass's drawings (spec 2025V0 of the B version, mirrored for A; sizes without a dimension are measured from the drawing).
- Not in it: spacers, screws, wires, cable plugs other than the battery's, and the solder blobs of J9 and J10.
