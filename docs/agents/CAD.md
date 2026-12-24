# CAD

Read [AGENTS.md](../../AGENTS.md) first: its rules apply here too.

The user is remaking the robot's CAD in SolidCraft (roadmap H-2). `cad/` holds the exported STEP and STL files: the roll ring and the angle jig plate.

## Rules

- The user draws the controller board's outline and mounting holes. Agree the outline, holes, connector sides and heights with them before any PCB layout. SolidCraft can import the KiCad files directly.
- A change to the board's outline, holes, connectors or the IMU's place affects [PCB.md](PCB.md) as well. A new IMU position or direction also changes the firmware ([FIRMWARE.md](FIRMWARE.md)).

## What other work needs from the CAD

- Inertia and centre of mass for `tools/model/robot.json` (roadmap W-1). Today's figures are from weighed parts and estimates; ring mode tuning (Stage 9) waits on the real ones.
- Geometry in use now, from spec §7.1 and §12: IMU at (0, 0, 56.5 mm) from the axle, ring centre 48 mm above the axle, wheel radius 29 mm, ring half-axes 70.2 mm and 78 mm, track width 90 mm. The spec is the master copy.
- Robot axes: x forward, y left, z up, origin on the wheel axle.
- A printed mark on the body showing which way it faces (roadmap W-11).

## Board facts the CAD needs

- Two boards joined by mouse bites when made, then snapped apart and stacked on 2.54 mm headers and sockets: power board on top, control board below.
- Old board outline: 55 × 32 mm, holes 49 × 26 mm apart. Whether both new boards keep it is not decided. Holes are M2.5 (2.7 mm).
- The ESP32 module's antenna must not stick out past the current outline (user, 2026-12-24).
- Motor power wires leave the power board vertically (user, 2026-12-24).
- Aim for weight spread evenly about the board's centre.
