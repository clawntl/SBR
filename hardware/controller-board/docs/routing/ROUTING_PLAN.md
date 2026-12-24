# Routing of the two controller boards

Status: **agreed by the user and routed, 2026-12-24.** The plan is below; this first section says how the finished boards came out. Rules and circuit: [PCB.md](../../../../docs/agents/PCB.md).

## As routed

Every connection is made. DRC shows only the 10 errors known before (8 at J4, 2 at the taillights).

![The control board's four layers](control_board_layers.png)

![The power board's four layers](power_board_layers.png)

**Resistances,** calculated from the finished copper at 20 °C with 35 µm outside and 15.2 µm inside, connectors and parts not included:

| Path | Resistance | At | Lost |
|---|---|---|---|
| V_BAT, XT30 to fuse | 1.16 mΩ | 6.4 A | 7 mV, 48 mW |
| V_FUSED, fuse to Q1 | 0.44 mΩ | 6.4 A | 3 mV, 18 mW |
| VB_SW, Q1 to Q2 | 0.76 mΩ | 6.4 A | 5 mV, 31 mW |
| V_IN, Q2 to the shunt | 0.51 mΩ | 6.4 A | 3 mV, 21 mW |
| V_M, shunt to the right motor J10 | 0.51 mΩ | 2 A | 1 mV |
| V_M, shunt to the left motor J9 | 6.4 mΩ | 4 A (twice its limit) | 26 mV, 103 mW |
| +5V_PDB, U6 to link J8 | 13.1 mΩ | 2 A | 26 mV |
| +5V_MOD_PDB, U11 to link J13 | 13.5 mΩ | 2 A | 27 mV |
| +5V_IN, link J7 to IC2 | 6.0 mΩ | 2 A | 12 mV |
| +5V, IC2 to U5 | 12.2 mΩ | 1.5 A | 18 mV |
| +3V3, U5 to the ESP32 | 8.4 mΩ | 1 A | 8 mV |
| +5V_MOD, link J12 to J11, J5, J15, J14 | 5.3, 12.8, 16.9, 18.7 mΩ | 1 A | 5 to 19 mV |

The busiest supply via carries 0.73 A at these loads, except one at the ESP32's 3.3 V pin with 1.0 A (1.5 A allowed for 10 °C).

**What came out differently from the plan:**

- **USB pair:** 0.27 mm wide, 0.20 mm apart, by JLCPCB's calculator (below). All on top without vias: the double contacts at J4 are joined on top as well. The two halves differ by up to 2 mm, not 1 mm; at 12 Mbit/s that is nothing (about 12 ps).
- **IMU SPI:** 9 to 15 mm instead of 6 to 8, and clock, MOSI and CS pass under other tracks on the bottom, with two vias each. INT1 is 26 mm. Still far too short to matter at 10 MHz.
- **R3 and R4 moved,** as the SPI tracks couldn't get out of the IMU: R4 to (100.5, 100), R3 to (98, 106.5).
- **Clearance on the control board:** 0.2 mm for its 3.3 V and 5 V nets (class PWR_CB) instead of 0.3, which didn't fit (user, 2026-12-24).
- **Motor CAN:** about 52 mm of track per line in all, module CAN 39 to 48 mm, branches included.
- **Heat vias:** 12 under the ESP32, in the gaps between its nine ground pads, so that no solder runs away; 2 each in the centre pads of U2 and U4.
- **5 V to J15** is 0.4 mm wide for about 3 mm (0.6 planned). 1 A needs 0.3 mm for 10 °C.
- All vias are 0.6 mm with a 0.3 mm hole: 501 on both boards.

# The plan

## Summary

- **Stack-up:** both boards are cut from one panel, so they share one: JLCPCB's standard 4-layer JLC04161H-7628, 1.6 mm, 1 oz outside, 0.5 oz inside. Each board uses its layers differently.
- **Inner layer 1 is unbroken ground on both boards.** No tracks in it.
- **Battery current runs in copper areas,** not tracks. USB runs as a 90 Ω pair on top.
- **Seven small changes come first** (next section, all agreed and done), and one assembly step, still to be decided.

![Where the main areas and tracks go](areas.svg)

The areas and tracks are drawn over the real pads, to check that they fit. The final shapes will differ a little.

## Changes made before routing (agreed by the user, 2026-12-24)

| # | Change | Why | Tested |
|---|---|---|---|
| 1 | **Link connectors J7, J8, J12, J13: longer pads**, 1.75 × 1.05 mm instead of 1.0 mm round, stretched away from the other row | Hard to hand solder (user). The ring of copper is 0.15 mm now; it becomes 0.87 mm on the outer side, where the iron goes. Gap to the next pad: 0.22 mm (now 0.27) | On a copy: no new DRC errors |
| 2 | **Swap the two halves of U7** (USB protection): D− on pins 1 and 6, D+ on 3 and 4 | As drawn, D+ and D− have to cross between U7 and R9/R10. Both halves of a USBLC6-2 are the same | Checked from the pad positions |
| 3 | **Turn C28 and C38** (10 µF at the inputs of U6 and U11) by 90° and move them about 1 mm | The ground end is now 4.5 mm from the regulator's ground pin; it becomes about 2 mm. This loop makes most of a regulator's radio noise | On a copy: no new DRC errors |
| 4 | **Motor CAN sockets J1, J2: metal tabs to GND** | They are connected to nothing; every other socket's tabs are on GND | No |
| 5 | **ENIG (gold) finish instead of lead-free HASL** | Flatter pads for the IMU, which must sit level, and for the 0.5 mm pitch chips. The MiniFOC Mk2 uses it. Costs extra: see JLCPCB's quote | No |
| 6 | **Net classes and widths** as in the table below | The project's 0.4 mm for power is too thin | KiCad must be closed for this |
| 7 | **Silkscreen limit** down to 0.6 mm text with 0.07 mm lines | The MiniFOC's text came out fine (user) | KiCad must be closed for this |

**Assembly step: cut J3's + leg down to about 0.5 mm after soldering.** With the maker's real leg length it ends 1.0 mm above the ESP32's grounded metal can, not 1.5 mm as thought before. It is battery + ahead of the fuse, and a blob of solder could close much of that gap. The 2 mm version (XT30PW-M20) would also do.

## Stack-up and what each layer carries

| Layer | Thickness | Control board | Power board |
|---|---|---|---|
| Top | 35 µm | Parts, USB pair, IMU SPI, 5 V, most signals; ground in the gaps | Parts, battery path, regulators; ground in the gaps |
| Prepreg | 0.21 mm, εr 4.4 | | |
| Inner 1 | 15.2 µm | **Ground, unbroken** | **Ground, unbroken** |
| Core | 1.065 mm, εr 4.6 | | |
| Inner 2 | 15.2 µm | **3.3 V, unbroken** | **V_M** (switched battery voltage) across the middle, ground elsewhere |
| Prepreg | 0.21 mm | | |
| Bottom | 35 µm | Both CAN buses, module 5 V, spare signals; ground in the gaps | Copies of the battery areas for heat, module 5 V, lights data; ground in the gaps |

- **Why not JLC04161H-3313** (0.1 mm prepreg): slightly less noise, but the pair would become much narrower. Nothing here is fast enough to need it, and the MiniFOC Mk2 was made on 7628.
- **Why not 2 oz copper:** Diodes suggests it for the AP63205 (DS41326 p15). Areas on two layers with vias do the same job here, and 2 oz needs wider gaps than the small chips leave.
- Bottom tracks on the control board run over the 3.3 V layer. Being unbroken, it works as their return path. Each place where a CAN pair changes layer gets a ground via and a 100 nF capacitor nearby.

## Currents and widths

Widths for copper outside (35 µm) and inside (15.2 µm), by IPC-2221, for a rise of 10 °C:

| Current | Outside | Inside |
|---|---|---|
| 1 A | 0.30 mm | 1.8 mm |
| 2 A | 0.78 mm | 4.7 mm |
| 3.5 A | 1.7 mm | 10 mm |
| 6.4 A | 3.9 mm | 23 mm |
| 10 A | 7.2 mm | 43 mm |

One 0.3 mm via with 18 µm plating (assumed) carries about 1.5 A by the same formula and has 1.5 mΩ. The plan counts on 0.7 A each.

| Net | Current | Planned copper |
|---|---|---|
| V_BAT, V_FUSED, VB_SW, V_IN | 6.4 A worst case | Areas at least 4 mm wide on top. The last three also on the bottom, joined by at least 10 vias each. V_BAT stays on top and as short as possible: it is before the fuse |
| V_M | 6.4 A at the shunt, 2 A to each motor, 1.2 A to each regulator | Top area to J10, then at least 10 vias to inner 2. At least 15 mm wide there to J9: about 7 mV lost at 2 A |
| Battery ground | 6.4 A | Inner 1 plus top and bottom areas, joined by vias every 5 mm or less |
| +5V_PDB to J8, +5V_MOD_PDB to J13 | 2 A each | 2 mm. The module 5 V passes under Q1 on the bottom, the only gap in the battery path |
| +5V_IN, +5V | 2 A at most | 1.2 mm trunk, 0.5 mm branches, 0.3 mm only at IC2's pins |
| +5V_MOD | 2 A | 1.6 mm along the rear on the bottom; 0.6 mm or more to J15 (1 A), its tightest place |
| +3V3 | 1 A assumed | Inner 2; 0.8 mm at the ESP32's pin (Espressif asks for 0.76 mm on main power tracks), with 2 vias |
| Regulator switching nodes | 2 A plus ripple | Short, 1 to 1.5 mm wide areas on top only, no larger than needed |

| Net class | Track | Clearance | Notes |
|---|---|---|---|
| BATTERY (new) | 2.0 mm | 0.3 mm | areas; narrow tracks to gates and dividers set by hand |
| PWR | 0.8 mm | 0.3 mm | |
| SWITCH (new) | 1.0 mm | 0.3 mm | `SW_3V3`, `Net-(U6-SW)`, `Net-(U11-SW)` |
| USB (new) | 0.27 mm, gap 0.20 mm | 0.3 mm | 90 Ω pair |
| PWR_CB (new) | 0.8 mm | 0.2 mm | the control board's 3.3 V and 5 V nets |
| CAN (new) | 0.20 mm, gap 0.35 mm | 0.3 mm | about 115 Ω pair |
| SPI (new) | 0.20 mm | 0.3 mm | |
| GND | 0.4 mm | 0.2 mm | |
| Default | 0.2 mm | 0.2 mm | |

Vias: 0.6 mm with a 0.3 mm hole everywhere (JLCPCB's no-extra-cost size, and this project's rule).

## Signals

Checked in [JLCPCB's impedance calculator](https://jlcpcb.com/pcb-impedance-calculator) for JLC04161H-7628 on 2026-12-24: 50 Ω single is 0.359 mm; 0.27 mm tracks 0.20 mm apart with ground 0.20 mm beside them give 90 Ω (USB); 0.20 mm tracks 0.35 mm apart give 115 Ω (CAN). Our own field calculation had given 0.25 mm for USB.

- **USB (12 Mbit/s).** 0.27 mm tracks, 0.20 mm apart: 90 Ω. Espressif asks for 90 Ω ± 10 %.
  - Order: J4 → U7 → R9/R10 → ESP32, about 12 mm, on top, over inner 1 all the way.
  - The tracks run through U7's pads (ST DS4260 p6), so there are no side branches.
  - The double contacts at J4 need one short crossing on the bottom, with a ground via beside it. The pair's two halves within 1 mm of each other.
- **IMU SPI (10 MHz).** 6 to 8 mm on top, no vias, over inner 1. That is far too short to need a set impedance or matched lengths. R4 sits at the ESP32's clock pin. INT1 runs apart from the clock.
- **IMU.** No tracks or vias on top beneath it, tracks to its pads as symmetric as possible, ground pads joined by short tracks rather than straight to an area (ST TN0018). Its 1.8 V capacitors go straight to its pins. No heavy current near it: the regulator U5 is about 15 mm away.
- **Motor CAN (5 Mbit/s).** One line from J1 past U2's pins to J2, so that U2 has almost no side branch. Bottom side, 44 mm, passing 2 mm or more to the rear of the IMU. J1 and J2 are turned round to each other, so the pair crosses over once.
- **Module CAN (5 Mbit/s).** U4 → U12 → J11 → J5 → R21/R22, one line along the rear. U12 sits before the sockets.
- **CAN width.** 120 Ω would need a wider gap than fits. At these lengths the difference doesn't matter.
- **Lights data (0.8 Mbit/s) and button.** 0.2 mm. The rear lights' track passes under Q2 on the bottom. Only the button's and the right headlight's tracks cross the antenna area, in the two strips left for them.
- **GPIO7.** If used for touch one day: 0.15 to 0.18 mm track, 0.5 to 1 mm from ground (Espressif).

## Kelvin connection at the shunt

- Two 0.2 mm tracks leave R8 from the **inner edges** of its pads, go straight to the bottom through two vias in the gap between the pads, and run side by side to U13's pins 10 and 9, about 8 mm.
- A no-fill area around them stops the V_IN and V_M areas from touching them. Otherwise KiCad joins them anywhere, as they are the same nets.
- 0.3 mΩ of shared copper would already be a 10 % error.
- U13's voltage pin (8) gets its own track.

## Regulators

- **Order of work:** input capacitor first, then the switching node, then the output, then feedback.
- **U6 and U11 (AP63205, 1.1 MHz):** the same layout twice, after Figure 25 of the datasheet. At least 6 ground vias at the input capacitor and 4 at the output capacitors. Unbroken ground below.
- **U5 (TLV62569):** the same rules. R11 and R12 at the feedback pin, their track kept away from L1.
- Nothing passes under the inductors on top, and no signal on the bottom under a switching node.
- **U9 (1.8 V for the IMU)** takes its input from a quiet point, not from U5's inductor.

## Heat

| Part | Loss | Copper |
|---|---|---|
| Q1, Q2 (each) | 0.44 W at 5 A, 0.72 W at 6.4 A, hot | Their drains carry the heat: V_FUSED and V_IN on both sides, about 80 to 100 mm² per side where it fits, at least 10 vias |
| U6, U11 (each, with inductor) | about 1 W at 2 A (90 % efficiency assumed) | Ground area on three layers, vias at the ground pin |
| F2 | 0.23 W at 6.4 A (5.6 mΩ cold) | V_BAT and V_FUSED areas |
| R8 | 0.12 W at 6.4 A | V_IN and V_M areas |
| ESP32 | about 0.5 W with Wi-Fi (estimate) | At least 9 vias in its ground pad |

- **Everything at full load at once is about 4 W on the power board.** By a rough estimate that is 60 to 80 °C above the room, too hot to run for long. Driving uses far less. Measure it on the first board, with a long drive and both module ports loaded.
- The motors' limits and the LED brightness limit are what keep the real load down.

## Thermal reliefs

| Pads | Connection |
|---|---|
| Battery socket J3 | 4 spokes, 2 mm wide, on every layer. A strong iron is needed |
| Motor wires J9, J10 | 4 spokes, 1 mm wide |
| Link connectors | As now: 0.25 mm spokes, ground pins not joined on the outer layers |
| Q1, Q2, F2, R8, inductors, regulators' power pads | Solid (they are soldered by reflow, and need the copper) |
| Ground pads under U1, U2, U4 | Solid, with vias |
| Small capacitors and resistors | 0.3 mm spokes, so both ends melt together and the part doesn't stand up |
| USB socket's legs, ground test holes | 4 spokes, 0.4 mm wide |

These become rules in `.kicad_dru`, so that a refill keeps them.

## Ground, noise and antenna

- Every ground pad gets its own via, 1 mm away at most. Every signal that changes layer gets a ground via beside it.
- Ground vias every 5 mm along the board edges, every 3 mm along the antenna area's border.
- No slots in inner 1: rows of vias are spread out so that ground flows between them.
- On the power board, ground on the bottom shields the ESP32 below from V_M.
- Espressif's 15 mm of clearance around the antenna isn't possible here; the copper-free areas on both boards stay as they are. U11's inductor is about 3 mm from that area. Measure the Wi-Fi range on the first board.
- **The boards' grounds meet at the five ground pins of the link and through the motor CAN cables.** If a motor's ground wire comes off, its current returns through the thin CAN cable and the control board. Solder J9 and J10 with care, and don't run a motor with only its CAN and + connected.

## Order of routing

1. The agreed changes above, on a copy, with ERC and DRC.
2. Ground on inner 1, the regulators, and the battery path with the shunt.
3. USB, then the IMU, then both CAN buses.
4. 5 V, 3.3 V and module 5 V.
5. The remaining signals, then ground areas and vias.
6. Checks, then the silkscreen.

**You see a picture and can object after steps 2, 3 and 5.** It is done by script on a copy, like the placement, and each stage is installed once it passes.

## Checks when done

- DRC: 0 unconnected, only the 10 known errors (8 at J4, 2 at the taillights).
- Inner 1 seen on its own: no cuts. No bottom pair crossing a gap in inner 2.
- Resistance of the battery path and of both 5 V paths, calculated from the finished copper.
- USB length difference; no via or track on top under the IMU; the sense tracks touch only R8's pads.
- Pictures of all four layers.
