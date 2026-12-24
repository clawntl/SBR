# Controller PCB

Read [AGENTS.md](../../AGENTS.md) first: its rules apply here too.

This is the specification, the rules and the state of the robot's two new boards (roadmap H-1, H-4, D-4, D-5, W-22, P-7 to P-9). They replace the protoboard.

- KiCad 10 project: `hardware/controller-board/` ("Controller Board S31"). Sheets: `control_board.kicad_sch` and `power_distribution.kicad_sch`.
- Read as well: spec §1 (hardware, decisions) and §2 (pin map), and `docs/guide/hardware.md`.
- Motor driver project, for reference: MiniFOC Mk2 ([clawntl/BLDC-Driver](https://github.com/clawntl/BLDC-Driver)), in the `MiniFOC` folder beside this repo.
- PCB work goes on the `controller-board` branch for now, not `main` (user, 2026-12-24).
- `firmware/` is **read only** during PCB work (user, 2026-12-24). The rest of the repo may be edited.

## Rules

- The user makes the design decisions. Check and propose; edit when they agree.
- Before a session's first edit, copy the project to a dated backup folder outside the repo.
- Ask before changing pins, main parts, connectors, the board outline or the number of layers.
- Check every pinout, rating and footprint against the maker's datasheet, not memory. Say which datasheet and page. Save the English datasheet in `hardware/controller-board/docs/datasheets/`.
- Check the firmware and the pin's capability before assigning or moving a pin.
- After each edit run ERC or DRC and say what changed. Never hide a violation by excluding it or loosening a rule.
- Don't order anything.
- **Schematics must be easy for a person to understand** (user, 2026-12-24). Draw each circuit as a connected circuit with real wires. Power flows left to right, supply at the top, ground at the bottom. Dividers, gate parts, feedback and decoupling sit wired to the pin they serve. Use net labels only between blocks, to other sheets, or for buses. No overlapping or sideways-crammed text; one short note per block. Render the sheet to an image and look at it before calling it done: passing ERC is not enough.

## Requirements

### Both boards
- Two boards in one project, joined by mouse bites when made, then stacked on 2.54 mm headers and sockets. Power board on top, control board below. Spread the weight evenly where possible.
- The user draws the outline and mounting holes. Agree the outline, holes, connector sides and heights with them before layout ([CAD.md](CAD.md)).
- Protect the voltage rails. Allow for reverse polarity, surges from motor braking, and the current through connectors and copper.

### Power board
- Battery: 3S 18650, 9.0 to 12.6 V, raw unprotected cells (user, 2026-12-24). Input by XT30PW-M (battery side XT30ULW-F) or solder pads.
- One push button switches the supply to the MiniFOC drivers and the control board on and off, with a clean shutdown.
- Motor power leaves on wires, vertically (user, 2026-12-24).
- INA226 measures the whole robot's current through a 3 mΩ shunt.
- 5 V for the control board and add-on modules. 2 A from the AP63205 may be too little once modules are added: consider alternatives.

### Control board
- Runs from 5 V from the power board, or from USB alone for flashing. **USB must never feed the battery rail, nor the battery feed USB.**
- ESP32-S31-WROOM-1-N16R16V, soldered: no socket (the socket caused the IMU dropouts, H-1). Follow Espressif's antenna keepout and EN delay circuit. The antenna must not stick out past the current board outline (user, 2026-12-24); the WROOM-1U is the alternative.
- IMU LSM6DSV16X on its own SPI bus at 10 MHz with INT1: short traces over an unbroken ground plane, pull-up on CS, small series resistor on SCK, decoupling right at its pins. Keep it away from the buck, inductor, motor current, heat, mounting holes and board stress.
- Put the IMU at the centre of the board if possible. **Report its new position and axis directions** so the firmware can be updated. Robot axes: x forward, y left, z up, origin on the wheel axle; today it is 56.5 mm above the axle.
- Motor CAN-FD: 1 Mbit/s and 5 Mbit/s, VCC 5 V, VIO 3.3 V, S low. The two drivers terminate this bus, so this board's 120 Ω is switchable and off by default. JST GH 3-pin connectors to match the MiniFOC Mk2.
- Module CAN-FD (D-4): a second transceiver of the same type, 120 Ω switchable, and a locking 4-pin JST GH connector with fused 5 V, GND, CAN H and CAN L.
- USB-C for firmware, configuration and debugging. I²C header with 3.3 V and GND. Reset and boot buttons, RGB LED, UART0 on test pads.

## Pin map

Fixed by the firmware.

| Function | GPIO |
|---|---|
| IMU SPI | CS 0, SCK 1, MOSI 2, MISO 3, INT1 46 |
| Motor CAN | TX 4, RX 5 |
| Module CAN | TX 47, RX 49 |
| I²C | SDA 50, SCL 51 |
| RGB LED | 60 |
| BOOT button | 61 |
| UART0 (test pads) | TX 58, RX 59 |
| USB Serial/JTAG | D− 33, D+ 34 |
| PWR_KILL (new, high turns the robot off) | 48 |
| PWR_BTN (new, low while pressed) | 6 |
| Strapping pins: check their level at reset | 36, 37, 60, 61 |

- USB Serial/JTAG is GPIO33/34, **not** the module's USB_DM/USB_DP: those are the separate High-Speed OTG port and stay unconnected. Source: Espressif hardware design guidelines (PDF p20) and ESP32-S31 datasheet (p31, p32). Agreed by the user 2026-12-24.
- PWR_KILL and PWR_BTN still need firmware: on a press, stop the motors, then drive PWR_KILL high.

## The circuit as drawn (2026-12-24)

**Power board**
- Battery path: J3 XT30 → F2 7 A fuse → Q1 AO4407A reverse protection (gate clamp D2, R24) → Q2 AO4407A switch (D3, C22, C23, R25, R26) → V_IN → R8 3 mΩ shunt with U13 INA226 (address 0x40) → V_M → motor wires J9 and J10. Worst-case battery current is about 5 A.
- V_M surge parts: D6 SMBJ15A, C26 100 µF 35 V, C31 10 µF.
- Power button: SW3 pulls PG low through D5, which turns Q2 on. The 5 V buck starts, and HOLD (from +5V_PDB) keeps Q3 on. Pressing again pulls PWR_BTN low; the ESP32 stops the motors and drives PWR_KILL high, and Q4 releases HOLD.
- 5 V buck: U6 AP63205WU from V_M, so the shunt sees its current too. R32 100k and R33 15k start it near 8.9 V and stop it near 7.9 V. Losing 5 V releases the latch, so a flat pack is disconnected.

**Control board**
- 5 V source: IC2 LM66200 uses the higher of the power board's 5 V and USB's 5 V, and blocks reverse feed between them.
- 3.3 V: U5 TLV62569DBV, 0.6 V × (1 + 100k/22k) = 3.33 V.
- IMU: VDD from U9 TPS7A2018 (1.8 V, low noise); VDD_IO on 3.3 V to match the SPI levels. Unused SDx and SCx to GND.
- CAN: two SIT1051ATK/3. Split termination 2 × 60.4 Ω with 4.7 nF, closed by solder jumpers JP1/JP2 (motor bus) and JP3/JP4 (module bus). F1 is a 0.5 A resettable fuse on the module 5 V.
- USB-C: J4 with 5.1k on CC1 and CC2, U7 USBLC6-2SC6, 22 Ω in each data line.
- RGB LED: D1 WS2812B-2020 on 5 V. Its high level is at least 0.65 × VDD = 3.25 V (WorldSemi datasheet p3), too close to 3.3 V, so U8 SN74LVC1T45 raises the data to 5 V: VCCA 3.3 V, VCCB 5 V, DIR high for A to B (TI SCES515N p2, p4, p14). R17 pulls GPIO60 up, as it is a strapping pin.
- EN: R13 10k and C13 1 µF, with SW1.

**Link between the boards (J7/J8, 2 × 5, provisional pinout):** 1, 2 = 5 V; 3, 4, 6 = GND; 5 = 3.3 V; 7 = SDA; 8 = SCL; 9 = PWR_KILL; 10 = PWR_BTN.

The two boards use separate net names (`GNDPWR`, `+5V_PDB`, `+3V3_PDB` on the power board; `GND`, `+5V_IN`, `+3V3` on the control board), because they only join at the connector.

## Fabrication and assembly

- JLCPCB, 4 layers, stackup JLC04161H-7628, lead-free HASL, otherwise standard options. Stay within their [capabilities](https://jlcpcb.com/capabilities/pcb-capabilities).
- Stencil: default options, custom size (board plus a margin) to save cost and fit the [4-axis stencil printer](https://github.com/mmalecki/4-axis-pcb-stencil-printer).
- Shipping to the UK: Global Standard Direct Line.
- Single-sided assembly where possible. Assembly will be on the user's own semi-automatic pick and place machine (ProtoPNP, in progress); JLCPCB assembly is possible later.

## Choosing parts

- JLCPCB [Basic parts](https://jlcpcb.com/parts/basic_parts) first, bought direct from LCSC, not through JLCPCB. Then Mouser UK or DigiKey UK, minding their free-delivery minimums.
- Check stock, and that a part isn't discontinued or not recommended for new designs, before suggesting it.
- Use up PartDB stock where it fits. If only a few of a common passive are left, buy a fresh Basic set instead. Never give up performance or features for this.
- Chosen by the user: ESP32-S31-WROOM-1-N16R16V, LSM6DSV16XTR, SIT1051ATK/3 (out of stock at LCSC, still used), LM66200DRLR, USB4105-style USB-C connector, INA226, 3 mΩ 1 W 1206 shunt (C20608716; open to a better one).
- D1: the stocked WS2812B-2020 (C965555) is discontinued at LCSC. C52917434 has the same pinout and pads and replaces it when stock runs out.

## Working with KiCad

- `kicad-cli` is in `C:/Program Files/KiCad/10.0/bin/`: ERC, DRC, netlists, and PDF pictures of the sheets.
- **Live editing:** edit the files on disk, then run `python -I -X utf8 tools/kicad_live.py reload` in the project folder. It triggers File > Revert in the open editors and refuses if there are unsaved changes. Run `status` first; if it says UNSAVED, ask the user to save. Tested on the schematic editor only, not yet the PCB editor.
- **Edit `.kicad_pro` only while KiCad is fully closed.** KiCad writes its own copy when it closes; on 2026-12-24 that undid the DRC settings below.
- Every DRC check is on: 13 that the template ignored are now warnings (user, 2026-12-24). Four ERC checks are still ignored, as the template had them: footprint filters, four-way junctions, simulation models and single global labels.
- **KiCad version: stay on 10.0.x.** KiCad 11 broke most add-ons (user, 2026-12-24), and a project saved in a newer KiCad can't be opened in an older one.
- **KiCad MCP server** ([mixelpixx/KiCAD-MCP-Server](https://github.com/mixelpixx/KiCAD-MCP-Server)), on trial since 2026-12-24. Pinned to v2.10.0 in `C:/dev/KiCAD-MCP-Server`; don't update it without checking it still supports KiCad 10 (from 2027 its development targets 11). It starts with 37 core tools; open others with `open_toolbox`.
  - Compare netlists before and after every schematic edit it makes. In testing, moving R24 removed the junction at C28 and disconnected it, because the wire ran unbroken past C28's pin. The sheets' wires are now split at junctions, and four test moves then kept every connection. Keep wires split: `sch_edit.py` does it on save.
  - It is set to edit while KiCad is open and to reload the schematic editor afterwards. That is not tested yet: check for unsaved changes first with `kicad_live.py status`.
  - Useful: `check_schematic_legibility`, ERC and DRC. For layout: placement checks, board sync and autorouting, not tried yet. Try each on a copy first.
- `tools/sch_edit.py` moves parts and draws wires from Python. Work on a copy, then prove a redraw with `tools/compare_netlists.py before.net after.net`, ERC and an image. Print only errors and differences.
- Libraries: `CustomParts/` and `lcsc/` in the project; PCM libraries `PCM_Espressif`, `PCM_Capacitor_AKL` and `PCM_Resistor_AKL` must be installed in KiCad.
- **PartDB** is the user's parts database. It appears in KiCad as an HTTP library through `PartDB.kicad_httplib`, which holds a token and is ignored by git: never print it or commit it. A part appears in KiCad only once its KiCad fields are filled; 80 parts were filled on 2026-12-24 (list: `docs/partdb-proposed-changes.csv`). The LM66200, LSM6DSV16X and SIT1051 entries use this project's CustomParts library, so they work only in this project. Ask before changing stock, prices or deleting anything.
- Expected ERC result: 0 errors, 3 warnings. AP63205WU differs from KiCad's library copy (the project's copy matches the Diodes datasheet, p1–2), and IMU pins 2 and 3 tied to GND (allowed: ST datasheet p11).

## Open items

- [ ] Board outline and holes for both boards. The old outline was 55 × 32 mm with holes 49 × 26 mm apart.
- [ ] Layout: not started. The `.kicad_pcb` is an old mock-up that doesn't match the schematic.
- [ ] User to confirm the new main parts (buck, MOSFETs, fuses, level shifter) and the link pinout.
- [ ] Suggested stock swaps, not decided: J4 to USB4105-GF-A; J5 to BM04B-GHS-TBT (vertical, so the cable leaves upwards); R18 470 Ω to 510 Ω; buttons to PTS815 once their pins are checked.
- [ ] Check the remaining footprints against their datasheets, U8's SOT-23-6 included.
- [ ] Find an English SIT1051 datasheet.
- [ ] Decide whether 2 A at 5 V is enough with modules fitted.
- [ ] Firmware for PWR_BTN and PWR_KILL, the INA226, and the IMU's new position.
