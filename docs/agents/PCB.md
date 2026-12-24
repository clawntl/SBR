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
- **Schematics must be easy for a person to understand** (user, 2026-12-24). Draw each circuit as a connected circuit with real wires. Power flows left to right, supply at the top, ground at the bottom. Dividers, gate parts, feedback and decoupling sit wired to the pin they serve. Use net labels only between blocks, to other sheets, or for buses. No overlapping or sideways-crammed text; one short note per block: say what the less obvious parts are for and where they must sit, add it as the circuit is discussed, and keep it in a single text item with line breaks, not one item per line. Render the sheet to an image and look at it before calling it done: passing ERC is not enough.

## Requirements

### Both boards
- Two boards in one project, joined by mouse bites when made, then stacked on 1.27 mm headers and sockets, held 5.5 mm apart by four 3D printed spacers about 5 mm across, with M2.5 screws right through (user, 2026-12-24). Power board on top, control board below. Spread the weight evenly where possible.
- Outline (user, 2026-12-24): each board 55 × 40 mm, corners R3.5, four M2.5 holes (2.7 mm) 3.5 mm in from the edges, so 48 × 33 mm apart. Ask before changing it, and update [CAD.md](CAD.md).
- Four mouse bites (asked for evenly spaced; the inner two now stand either side of the battery plug's cut-out) of KiCad's `MouseBite-Slot_2.0x4.5mm_outset_D0.5mm_P0.85mm_7h`, whose holes don't eat into either board (user, 2026-12-24).
- No designators on the silkscreen (user, 2026-12-24): too dense.
- Every part has a 3D model (user, 2026-12-24).
- Usability, looks and symmetry matter: connectors centred or in mirrored pairs, everything the user touches at an edge they can reach (user, 2026-12-24).
- Protect the voltage rails. Allow for reverse polarity, surges from motor braking, and the current through connectors and copper.

### Power board
- Battery: 3S 18650, 9.0 to 12.6 V, raw unprotected cells (user, 2026-12-24). No measurement of each cell: they are charged in a proper charger, so they start level, and it would take many more wires (user, 2026-12-24). Input by XT30PW-M (battery side XT30ULW-F, A version) or solder pads.
- One push button switches the supply to the MiniFOC drivers and the control board on and off, with a clean shutdown.
- Motor power leaves on wires, vertically, its solder points centred on the short sides; XT30 centred at the rear, set back so that its plug ends flush with the board edge, in a cut-out; power button centred on the front edge (user, 2026-12-24).
- Two RGB headlights at the very front edge and two RGB taillights at the very rear edge, on top; two RGB status lights on the control board, one right under each taillight, for a double stacked taillight look (user, 2026-12-24).
- A small vertical socket for an LED board on each side, under the control board, fed from the module 5 V (user, 2026-12-24).
- INA226 measures the whole robot's current through a 3 mΩ shunt.
- 5 V: 2 A for the control board and a separate 2 A for the add-on modules, each from its own AP63205 (user, 2026-12-24). A module fault must not pull down the ESP32's 5 V. No fuse limits the modules below what their regulator gives.

### Control board
- Runs from 5 V from the power board, or from USB alone for flashing. **USB must never feed the battery rail, nor the battery feed USB.**
- ESP32-S31-WROOM-1-N16R16V, soldered: no socket (the socket caused the IMU dropouts, H-1). Follow Espressif's antenna keepout and EN delay circuit. The antenna must not stick out past the board outline; no cut-out, only an area without copper on every layer (user, 2026-12-24). The WROOM-1U is the alternative.
- IMU LSM6DSV16X on its own SPI bus at 10 MHz with INT1: short traces over an unbroken ground plane, pull-up on CS, small series resistor on SCK, decoupling right at its pins. Keep it away from the buck, inductor, motor current, heat, mounting holes and board stress.
- Put the IMU at the centre of the board if possible. **Report its new position and axis directions** so the firmware can be updated. Robot axes: x forward, y left, z up, origin on the wheel axle; today it is 56.5 mm above the axle.
- Motor CAN-FD: 1 Mbit/s and 5 Mbit/s, VCC 5 V, VIO 3.3 V, S low. The two drivers terminate this bus, so this board's 120 Ω is switchable and off by default. JST GH 3-pin connectors to match the MiniFOC Mk2, **on the bottom of the board**, one each side, centred and in line with each other (user, 2026-12-24).
- Module CAN-FD (D-4): a second transceiver of the same type and two locking 4-pin JST GH connectors, each with 5 V, GND, CAN H and CAN L. The 120 Ω is switched by a GPIO, so nobody needs a soldering iron: on with one port in use, off with both (user, 2026-12-24). They may go on the bottom too (user, 2026-12-24).
- USB-C for firmware, configuration and debugging, centred, its shell sticking out past the board edge, the module CAN plugs mirrored either side of it. I²C on a STEMMA QT style JST SH 4-pin right-angle connector (underneath the USB-C, facing the same edge; user, 2026-12-24). Reset and boot buttons, RGB status LED, UART0 on test pads.
- The same side button everywhere, at the board edge: the type on the WEMOS S2 mini, which the user knows and likes (2026-12-24). Power and debug LEDs (user, 2026-12-24).

## Pin map

Fixed by the firmware.

| Function | GPIO |
|---|---|
| IMU SPI | CS 0, SCK 1, MOSI 2, MISO 3, INT1 46 |
| Motor CAN | TX 4, RX 5 |
| Module CAN | TX 47, RX 49 |
| MOD_TERM_OFF (new, high turns the module bus's 120 Ω off) | 45 |
| I²C | SDA 50, SCL 51 |
| RGB LEDs, the robot's own: both status lights, headlights, taillights | 60 |
| RGB LEDs, the plug-in LED boards (new) | 40 |
| BOOT button, also the user button | 61 |
| UART0 (test pads) | TX 58, RX 59 |
| USB Serial/JTAG | D− 33, D+ 34 |
| PWR_KILL (new, high turns the robot off) | 48 |
| PWR_BTN (new, **high** while pressed) | 6 |
| LED1, LED2 (new, high = on) | 38, 39 |
| Spare pads J16 (new, no function yet) | 7, 42, 43, 44 |
| Strapping pins: check their level at reset | 36, 37, 60, 61 |

- USB Serial/JTAG is GPIO33/34, **not** the module's USB_DM/USB_DP: those are the separate High-Speed OTG port and stay unconnected. Source: Espressif hardware design guidelines (PDF p20) and ESP32-S31 datasheet (p31, p32). Agreed by the user 2026-12-24.
- PWR_KILL and PWR_BTN still need firmware (W-34 in the roadmap): act when the button is released after less than 0.7 s, stop the motors safely, then drive PWR_KILL high. A longer press belongs to the hardware switch-off.
- LED1 and LED2 are on module pins 23 and 24 (ESP32-S31-WROOM-1 datasheet v0.5 p14); neither is a strapping pin. Agreed by the user 2026-12-24. No firmware yet. GPIO40 (pin 25) now carries the LED boards' data (user, 2026-12-24). The BOOT button is already the firmware's user button (`PinConfig.h`), so the separate one was dropped. Don't hold it while switching on: that starts the programming mode.

## The circuit as drawn (2026-12-24)

**Test pads** (user, 2026-12-24: only the essentials; a set of 41 was too many): bare 1 mm copper, nothing to fit, each with its name printed beside it, reachable with the boards stacked. Everything else on the power board can be probed at its parts, which all face up; the control board's signals, at its parts with the boards apart.
- Power board, on top, rear right: VM (TP10), 5V (TP11), 5VM, the module 5 V (TP12), and a GND hole (TP13).
- Control board, underneath: SRC (5V_SRC), 1V8, TX, RX, KILL, BTN (TP1 to TP6), 5V (TP7), 3V3 (TP8), and a GND hole (TP9).
- The GND holes take a wire loop for a scope's ground clip.

**Spare pins** (user, 2026-12-24): J16, six bare 1.7 × 2.5 mm pads 2.54 mm apart under the control board (y 95.5, clear of the antenna area): 3V3, GND, GPIO7, 42, 43, 44, for wires, nothing to fit. 3.3 V only. GPIO7 is also touch channel 1, GPIO42 to 44 are ADC1 inputs (ESP32-S31-WROOM-1 datasheet v0.5, pin table); none is a strapping pin. Footprint `SparePads_1x06_P2.54mm_1.7x2.5mm` in `CustomParts`.

**Power board**
- Battery path: J3 XT30 → F2 10 A fuse → Q1 AO4407A reverse protection (gate clamp D2, R24) → Q2 AO4407A switch (D3, C22, C23, R25, R26) → V_IN → R8 3 mΩ shunt with U13 INA226 (address 0x40) → V_M → motor wires J9 and J10. Worst-case battery current is about 5 A.
- Motor wires: J9 (left) has GND at the front and V_M at the rear, J10 (right) V_M at the front and GND at the rear (user, 2026-12-24: the left one turned round). So the two sides are **not** mirrored: check the + and − marks before soldering.
- V_M surge parts: D6 SMBJ15A, C26 and C43 47 µF 35 V each, C31 10 µF. The two 47 µF (Roqang RVT1V470M0605, C72522) are 5.4 ± 0.5 mm tall and replace one 100 µF of 7.7 mm, too tall (user, 2026-12-24). The XT30 is about as tall. If even that is too much: Vishay T52E5476M035C0055 (C695942), 1.5 mm, about $5, few in stock.
- Power button (redrawn 2026-12-24 to the behaviour the user asked for). SW3 feeds BTN from the battery side through R49 2.2k; D19 (5.1 V zener) holds BTN near 5 V, R50 10k pulls it low when released.
  - Tap while off: BTN turns Q3 on through R51 and D5, Q3 pulls PG low, Q2 turns on, the 5 V buck starts and HOLD (R27, R28 from +5V_PDB) keeps Q3 on. A tap of 35 ms is enough.
  - Tap while on: PWR_BTN goes high (R52 47k with R23 100k on the control board: 3.3 to 3.6 V). The ESP32 stops the robot safely and drives PWR_KILL high; Q4 pulls HOLD low.
  - Hold: C49 10 µF charges through R53 680k until D4 and Q4 pull HOLD low, whatever the ESP32 does. The power goes while the button is still held and stays off. Nominal 2.4 s; 1.1 to 3.8 s with every part at its worst (Q4's threshold is 0.8 to 1.5 V, BSS138 datasheet). Held from off, the robot comes on and goes off again at the same time.
  - D20 empties C49 on release, so quick taps don't add up. C25 and R31 keep Q4 on for about 1 s after a switch-off: a tap within that second does nothing.
  - A restart of the ESP32 keeps the power on: HOLD comes from the 5 V, and PWR_KILL is held low by R29 (GPIO48 is not a strapping pin).
  - Simulated with KiCad's ngspice at 9.3 to 12.6 V with simplified transistor and buck models; not yet built.
- 5 V buck: U6 AP63205WU from V_M, so the shunt sees its current too. R32 100k and R33 15k start it near 8.9 V and stop it near 7.9 V. Losing 5 V releases the latch, so a flat pack is disconnected. Q2 needs about 0.1 s to turn off, though: if a heavy load made the dip and the pack recovers above 8.9 V within that time, the buck restarts and the robot only resets. It switches off for good once the pack stays below that at light load.
- Module 5 V buck: U11 AP63205WU, a copy of U6's circuit (C38, C39, C41, C42, L4, R35, R36) from V_M to +5V_MOD_PDB. It feeds the module ports and the LED sockets directly, not through IC2, which carries 2.5 A at most (LM66200 p1). It limits its own current: at a lasting overload it switches off after 2 ms and retries after 16 ms (Diodes DS41326 p11). Modules have no power from USB alone.
- LEDs, ice blue 0402 (XL-1005BGWC, C42436699, from stock; user, 2026-12-24): D7 BATTERY from V_M (R38 5.1k, about 2 mA; lit while the robot is switched on), D8 5V (R39 2.2k), D9 MODULE 5V (R40 2.2k).
- Headlights D14 (left), D15 (right) and taillights D16 (right), D17 (left): side-view RGB, XINGLIGHT XL-4020RGBC-2812B (C3647024), 100 nF each (C44 to C47), on +5V_PDB. 12 mA per colour, so 144 mA for all four at full white. Their data comes from the status lights over link pin 5. No side-view RGBW LED was found at LCSC.
- LED sockets for the user's own LED boards: J14 (left) and J15 (right), vertical JST SH 4-pin BM04B-SRSS-TB (C160390, 10 in PartDB), under the control board beside the module CAN sockets (user, 2026-12-24: on the power board's short sides they hit the chassis). A JST PH was too big, and a 3-pin GH would also accept a motor CAN plug.

  | Pin | J15 right (first) | J14 left (second) |
  |---|---|---|
  | 1 | GND | GND |
  | 2 | 5 V (+5V_MOD) | 5 V (+5V_MOD) |
  | 3 | data in, through R46 470 Ω | data in, through R47 470 Ω |
  | 4 | data back from the board's last LED (BOARDS_RET) | not connected |

  - The right LED board must bring its last LED's data output back on pin 4. The same board can be used on both sides.
  - Data comes straight from GPIO40 at 3.3 V (user, 2026-12-24; before, the right status light passed it on at 5 V). The headlights, taillights and status lights are all on GPIO60, so they work whatever is plugged in here.
  - An LED board whose LEDs need more than 3.3 V for a high carries its own level shifter at pin 3 (user, 2026-12-24), for example an SN74LV1T34 or SN74AHCT1G125 on 5 V (check the datasheet when choosing). The XL-4020RGBC-2812B needs 2.5 V and works without one. Fit it on both boards: with the right one unplugged, the left one gets 3.3 V through R48.
  - R48 (1 kΩ) from BOARDS_DATA to BOARDS_RET passes the data on when the right board is unplugged. With it plugged in, its last LED drives BOARDS_RET against at most 3.3 mA. If it has no return wire, both sides show the same pattern. Not guaranteed: the last LED must hold BOARDS_RET below the next low limit (0.23 × VDD = 1.15 V for the XL-4020, datasheet p5), which needs an output below about 530 Ω (about 300 Ω for a level shifter with a 0.8 V limit), and that datasheet gives no output strength. So put no large series resistor in the LED board's return line. Sure ways round it: a plug in J15 with pins 3 and 4 joined when no right board is fitted, and leaving R48 off if it disturbs the data.
  - Same plug as the I²C socket J6, with ground and power on the same pins, so power is never reversed. A sensor plugged into an LED socket gets 5 V, which can damage a 3.3 V one: "LED 5V" is printed beside both.
  - Limits: 1 A per socket (SH contact), and 2 A from U11 for both LED boards and the CAN modules together, which now all cross the link on J12's three 5 V pins (1 A each). At full white 1 A is about 16 LEDs of 60 mA, or 27 of 36 mA.
  - On USB alone +5V_MOD is off: R46 and R47 limit the current from GPIO40 into an unpowered LED board's data pin to about 7 mA.
  - Plan: 20 LEDs per side, with U11 as it is (user, 2026-12-24). At full white that is 0.72 A per side with 36 mA LEDs (1.44 A for both, 0.56 A left for the CAN modules), but 1.2 A per side with 60 mA LEDs, too much for the socket and for U11. So the firmware limits brightness: half of full white with 60 mA LEDs is 0.6 A per side, 1.2 A for both, 0.8 A left for the modules.
  - A short in a strip also turns off the module CAN ports' 5 V, not the ESP32.

**Control board**

- 5 V source: IC2 LM66200 uses the higher of the power board's 5 V and USB's 5 V, and blocks reverse feed between them.
- 3.3 V: U5 TLV62569DBV, 0.6 V × (1 + 100k/22k) = 3.33 V.
- IMU: VDD from U9 TPS7A2018 (1.8 V, low noise); VDD_IO on 3.3 V to match the SPI levels. Unused SDx and SCx to GND.
- CAN: two SIT1051ATK/3. English datasheet: only the automotive SIT1051AQ was found (same package drawing; bus pins ±58 V, against ±70 V for our SIT1051A). Split termination 2 × 60.4 Ω with 4.7 nF, closed on the motor bus by solder jumpers JP1/JP2 (open by default; bench tests only). The metal tabs of J1 and J2 are on GND, like every other socket's (user, 2026-12-24). S is tied to GND on both: silent mode has no use here, and the chip ends a stuck transmit itself after 0.8 to 4 ms (SIT1051AQ p7, p15).
- Module bus ports: J5 and J11, vertical BM04B-GHS-TBT (C20089142, 20 in PartDB; user, 2026-12-24; same plug as the side-entry ones), on +5V_MOD, each with 10 µF (C19, C36). 2 A for both together, shared with the LED boards, no port fuses, so a short on one port turns both off. The JST GH plugs stay (user, 2026-12-24): their contacts are rated 1 A at AWG 26 (JST eGH datasheet), so design each module for 1 A at most. The board can't enforce that.
- Module bus termination: U10 TS5A23159RSER (user, 2026-12-24), a dual switch between R21/R22 and the 4.7 nF C18. R34 10k holds MOD_TERM_OFF (GPIO45) low, which closes both: 120 Ω is on with no firmware. From 5 V it needs 2.4 V for a high, adds about 0.7 Ω each side, and takes only 0 to 5 V on its contacts (TI SCDS201H p5; pins p3). U12 USBLC6-2SC6 stops static spikes; it doesn't protect against a lasting short to the battery. Not yet tested at 5 Mbit/s.
- Both CAN chips have 100 nF and 10 µF on VCC (C1 and C35, C15 and C17).
- USB-C: J4 with 5.1k on CC1 and CC2, U7 USBLC6-2SC6, 22 Ω in each data line (Espressif hardware design guidelines, PDF p20). U7 has D− on pins 1 and 6 and D+ on 3 and 4, so that the pair doesn't cross (user, 2026-12-24; both halves of the chip are the same).
- USB plug-in spike: R37 1 Ω 0603 in series with C32 10 µF, beside C8 1 µF at J4 (user, 2026-12-24). The cable's inductance rings with C8. A simple simulation (5.1 V, 0.5 to 1 µH, 0.2 to 0.35 Ω, capacitors reduced for DC bias) gives a peak of 8.3 to 9.0 V without them and 5.1 to 5.3 V with them; IC2 takes 6 V at most (LM66200 p4). An estimate, to be measured on the first board. C8 and C32 add up to 11 µF nominal, about 7 µF at 5 V; USB allows 10 µF.
- RGB status lights: D18 (right, C48) and D1 (left, C14), the same XL-4020RGBC-2812B with 100 nF each, on 5 V: 72 mA for both at full white. GPIO60 drives D18, and D18 drives D1, with no level shifter. At 5 V its high level is 0.5 × VDD = 2.5 V (datasheet p5), 0.8 V below the ESP32's 3.3 V. Colour order GRB, as the WS2812B. R17 pulls GPIO60 up, as it is a strapping pin.
- Two light chains (user, 2026-12-24: the right status light belongs with the robot's own lights). GPIO60, nets LIGHTS_…: 1 status right D18 → 2 status left D1 → R45 470 Ω → link pin 5 → 3 front left D14 → 4 front right D15 → 5 rear right D16 → 6 rear left D17. GPIO40, nets BOARDS_…: R46 → right LED board (J15) → back on J15 pin 4 → R47 → left LED board (J14), so 1 to 20 are on the right and 21 to 40 on the left. Every LED is set on its own. Firmware for one LED on GPIO60 lights only the right status light. R45 limits the current into D14's data pin when the power board is off (USB only) to about 10 mA.
- EN: R13 10k and C13 1 µF, with SW1. SW2 is BOOT / USER.
- I²C: J6 JST SM04B-SRSS-TB (C160404), pin 1 GND, 2 3.3 V, 3 SDA, 4 SCL, as STEMMA QT and Qwiic.
- LEDs: D11 USB (R42 2.2k), ice blue 0402 as on the power board; D10 3V3 (R41 1k), and D12 LED1 (R43 1k) and D13 LED2 (R44 1k) for the firmware to use, orange 0402 (XL-1005UOC, C965791, from stock). D10 is orange because ice blue needs 2.7 to 3.4 V, too much for the 3.3 V rail.
- Buttons SW1, SW2 and SW3: SHOU HAN TS24CA (C393942), side press, 160 gf, 1.9 mm tall. WEMOS's schematic only calls its button "SW_2x4x3.5"; the match to the TS24CA is from its photo and size. Rated for 20,000 presses; the Panasonic EVQPUC02K it replaces had 100,000 (user's choice, 2026-12-24).

**Link between the boards:** two separate 2 × 4, 1.27 mm connectors, left and right (user, 2026-12-24), 1 A per pin. Sockets on the control board (Amphenol 20021311-00008T4LF), pin headers under the power board (Sullins GRPB042VWVN-RC), 10 of each in PartDB. Both pairs are needed for the current, even with spacers holding the boards.

| Pin | Main: J7 (control) to J8 (power) | Modules: J12 (control) to J13 (power) |
|---|---|---|
| 1, 3 | 5 V for the control board | 5 V for the modules |
| 2, 4 | GND | GND |
| 5 | LIGHTS (data for the headlights and taillights) | 5 V for the modules |
| 6 | GND | 3.3 V |
| 7 | PWR_KILL | SDA |
| 8 | PWR_BTN | SCL |

- Pin 5 of J7/J8 carried 5 V until the headlights moved to the power board (user, 2026-12-24). The two 5 V pins left are rated for 2 A together, the most the main regulator is meant to give, so there is no margin on paper. The control board should draw under 1 A (estimate, to be measured).
- Height: socket 4.4 mm + header body 1.0 mm = 5.4 mm, so spacers of 5.5 mm. In that gap: USB-C about 3.3 mm, ESP32 3.1, buttons 1.9. The XT30's battery + pin is above the ESP32's metal can, which is ground, and before the fuse. It ends 1.4 mm below the power board, **1.0 mm above the can** (from the maker's 3 mm legs, M30 version; the 1.47 mm measured in the user's CAD on 2026-12-24 came from the old 3D model, whose legs were 0.5 mm too short). Proposed, for the user to decide: cut that leg down to about 0.5 mm after soldering. The socket's plastic pegs reach 1.85 mm below the board, clear of the ESP32.
- Back-ups at LCSC (2026-12-24), same pin layout: sockets SHOU HAN SH-PM127V-2X4P-H43 (C55629838, 1,140 in stock) or hanxia PM1.27-2X4P ZC (C22438128, 1,945), 4.3 mm tall; header HanElectricity 1271WV-2X4P (C7470089, 3,840), whose pins are 4.0 mm instead of 3.0: check that they don't bottom out in the socket, or trim them.
- Thermal reliefs (user, 2026-12-24: these headers were hard to solder last time): two rules in `.kicad_dru` give every link pin 0.25 mm spokes over a 0.25 mm gap, at least 2, and keep ground pins off the outer layers' ground areas, so each joins the inner layers only. The holes sit 0.35 mm off the pads' centres: each pad is 1.75 × 1.05 mm, stretched away from the other row, for soldering with an iron (user, 2026-12-24).
- Both boards need exactly the same spacing between the two connectors: checked, 0.00 mm difference. A board turned round can't plug in: the nearest pin is then 16.7 mm from any socket hole. The screws and spacers carry the load, not the connectors.

The two boards use separate net names (`GNDPWR`, `+5V_PDB`, `+3V3_PDB` on the power board; `GND`, `+5V_IN`, `+3V3` on the control board), because they only join at the connector.

## Placement (2026-12-24)

Panel coordinates in mm, seen from above. The power board is x 72.5 to 127.5, y 42 to 82; the control board has the same x, y 84 to 124. A point on the control board sits under the point 42 mm less in y on the power board.

The front of the robot is the edge with the headlights, power button and antenna (y 42 and 84). The rear is the edge with the XT30 and USB-C (y 82 and 124).

- **IMU (U3)** at (100, 104), rotation −90°: exactly the control board's centre. Chip X points to the rear, chip Y to the right and Z up (ST DS13510 p9). R4 (SCK series resistor) sits at (100.5, 100) and R3 at (98, 106.5), just behind the IMU, so that its SPI tracks can get out. With the headlights facing forwards and the control board's top side up, that is the firmware's present `kRsb`, so only the height in `kImuPosM` still has to be set.
- Power board, front edge: power button SW3 in the middle, sticking out 1 mm; headlights D14 and D15 at x 84.6 and 115.4, their lenses at the edge. Rear edge: XT30 J3 in the middle, its mouth 7.35 mm in from the edge (user, 2026-12-24), in front of a cut-out 12 mm wide and 7.65 mm deep (x 94 to 106, y 74.35 to 82, R1 corners) for the 11 mm wide plug, which sits 0.3 mm below the board's top; taillights D17 and D16 at the same x; D7 to D9 beside the cut-out. F2 lies between J3 and Q1, so the unfused battery copper is short: V_BAT goes from J3's + pin to F2's left pad. Motor wires J9 and J10 on the short sides (18 AWG, user, 2026-12-24: about 1.2 mm of copper in a 1.6 mm hole). Keep tall parts off the short sides and corners: the chassis arms run at an angle from the four holes and the motor mounts reach about 2 mm over the board at y 50 to 74, half over the motor wire holes (user's CAD, 2026-12-24). The shunt R8 stands between Q2 and J10, U13 behind it: route its two sense tracks (V_IN, V_M) straight from R8's pads. The two bucks are copies of each other, left and right; their input capacitors C28 and C38 stand turned beside U6 and U11 to keep the switching loop short.
- Control board, rear edge: USB-C J4 in the middle, sticking out 1 mm; reset SW1 and boot SW2 either side, sticking out 1 mm; status lights D1 (x 84.6) and D18 (x 115.4), right under the taillights D17 and D16; D10 and D11 to the left of D1, D12 and D13 to the right of D18. Underneath: I²C J6 in the middle, directly below the USB-C (user, 2026-12-24), module CAN J5 and J11 (x 90.35 and 109.65, y 118.8) either side, then the LED sockets J14 and J15 (x 82.05 and 117.95, y 118.55); these four are vertical, so their plugs go in from below.
- J6 under J4 fits: J4's legs and pegs are 1.0 mm long at most (SHOUHAN drawing p1), so they don't come through the 1.6 mm board. A USB plug body about 6.5 mm thick reaches just to the board's underside, where the I²C plug begins: with a thicker one, both may not go in at once.
- Motor CAN J1 (80, 104) and J2 (120, 104), on the bottom, the same distance either side of the centre, pins towards the middle of the board (user, 2026-12-24).
- Link: J7 and J12 centred at x 86.17 and 113.83, y 113; J8 and J13 above them.
- Single-sided assembly: all surface-mount parts are on top except J1, J2, J5, J6, J11, J14 and J15. The link pins J8 and J13 are on the power board's underside.
- Antenna: no copper on any layer at x 87.5 to 120.8, y 84.1 to 90.8 on the control board and y 42 to 48.8 on the power board above it. Espressif asks for 15 mm of clearance around the antenna (hardware design guidelines p31), so the power board's area is worth keeping. Two strips in it let tracks through but no copper pour: x 96.8 to 103.2 for the power button and x 112.9 to 117.9 for the right headlight. Keep those tracks few and thin. Button and headlight may cost some Wi-Fi range: measure it on the first board.
- Four mouse bites at x 79.25, 89.7, 110.3 and 120.75 (10.45 mm apart in each pair, 20.6 mm across the cut-out), across a 2 mm gap: 7 holes of 0.5 mm, 0.35 mm between holes. The holes start 0.25 mm outside the board edge. [JLCPCB's guide](https://jlcpcb.com/blog/mouse-bite-panelization-guide) recommends 0.6 mm holes and accepts 0.35 to 0.4 mm between them.
- Side notches in the control board (y 96 to 112, 4 mm deep): the motor power wires run down through them from the power board, meet the motor CAN wires and go on to the MiniFOCs. Shortened from 26 to 16 mm for stronger corners (user, 2026-12-24). The two wires (2.3 mm each, 4.8 mm apart) take about 7 mm of the length.
- Known weak points: the status lights and D10 to D13 sit under the power board, so they show only from the rear; the ESP32 is right beside the IMU, so its heat reaches it.
- **Expected DRC result: 0 unconnected, 10 errors:** 8 `hole_clearance` at J4, 2 `courtyards_overlap` (taillights D16 and D17 and the inner mouse bites, 0.1 mm). Warnings: 2 `npth_inside_courtyard` (J4's plastic pegs above J6), 1 `lib_footprint_mismatch`, 211 about the silkscreen, not done yet, and 7 footprint filter differences.

## Routing (2026-12-24)

Both boards are routed, by script on a copy, then installed. Layers, widths, measured resistances, what differs from the plan, and pictures of every layer: [ROUTING_PLAN.md](../../hardware/controller-board/docs/routing/ROUTING_PLAN.md).

- Inner 1 is ground on both boards: keep tracks out of it. Inner 2 is 3.3 V on the control board, V_M and ground on the power board.
- After moving anything, refill the zones (B in the PCB editor) before running DRC.
- DRC doesn't notice missing heat vias: a pad joined only on top counts as connected. Count them under U1 (12), U2 and U4 (2 each), Q1, Q2 and the bucks after a change there.

## Footprints checked against the makers' drawings (2026-12-24)

These are the parts whose own pads are closer than the class clearances, and parts added since.

| Part | Smallest pad gap | Result | Source |
|---|---|---|---|
| U1 ESP32-S31-WROOM-1 | 0.35 mm | Matches | Datasheet v0.5 p67 |
| U3 LSM6DSV16X | 0.15 mm | Pad width 0.35 mm and positions match. Pads are 0.625 mm long, ST's rule gives 0.575: harmless | DS13510 p175; TN0018 p12 (package pad + 0.1 mm) |
| U7 USBLC6-2SC6 | 0.35 mm | Same pad width and pitch; pads 1.325 mm long, ST shows 1.2: harmless | DS4260 p13 |
| IC2 LM66200 | 0.20 mm | Matches | TI 4224486/G, p19 |
| J4 SHOUHAN C2765186 | 0.20 mm | Matches, and GCT's USB4105 drawing (rev B4) too | SHOUHAN drawing p1 |
| JP1, JP2 | 0.25 mm | KiCad's own solder jumper: no maker's drawing | |
| U13 INA226 | 0.20 mm | **Corrected 2026-12-24:** own footprint `CustomParts:TI_DGS0010A_VSSOP-10_3x3mm_P0.5mm`, pads 1.45 × 0.30 mm, rows 4.4 mm apart. KiCad's MSOP-10 had 0.35 mm wide pads. PartDB's INA226 entry names it too | TI 4221984/A, p39 |
| U2, U4 SIT1051ATK/3 | 0.35 mm | **Corrected 2026-12-24:** centre pad 2.15 × 1.2 mm (was 2.3 × 1.5). Courtyard 3.5 × 3.9 mm, 0.25 mm beyond the body and pads (was the bare 3 × 3 mm body). The other pads match | SIT1051A V1.1 (Chinese) p16; SIT1051AQ V1.4 (English) p17, same drawing |
| J3 XT30PW-M | | Holes match: 5.0 mm between the pins, 11.0 mm between the pegs, 10.0 mm between the rows, 1.9 and 1.0 mm holes. The old 3D model was wrong: pegs 0.1 mm off the holes in both directions, legs as thick as the holes (1.9 instead of 1.6 mm) and 0.5 mm too short. **Replaced 2026-12-24**, see below | Amass XT30PW-M spec, p3 |
| J8, J13 Sullins GRPB042VWVN | 0.22 mm | **Corrected 2026-12-24:** holes 0.70 mm (were 0.65), own footprint `Sullins_GRPB042VWVN_2x04_P1.27mm_Vertical`, pads lengthened to 1.75 × 1.05 mm. Sullins asks for 0.70 ± 0.05 | Sullins GRPB drawing |
| J7, J12 Amphenol 20021311 | 0.22 mm | Matches: 0.70 mm holes, the maker asks for 0.65 ± 0.05. Own footprint `Amphenol_20021311_2x04_P1.27mm_Vertical` with the same longer pads | Drawing 20021311, sheet 1 |
| J1, J2, J5, J11 (GH); J6, J14, J15 (SH) | | Match | JST GH and SH catalogue pages |
| Other parts | | F2, U5, U6, U9, U11, D6, D2, D3, C26, C43 fit their makers' drawings, with small harmless differences. Q1 and Q2: AOS gives no pad drawing, KiCad's standard SO-8 is used. The small passives and D19 use KiCad's standard pads | Their datasheets |
| U10 TS5A23159RSER | 0.25 mm | `Texas_UQFN-10_1.5x2mm_P0.5mm` matches: pads 1.35 mm and 1.8 mm apart, end pads 0.6 × 0.3 mm | TI RSE0010A, 4220307/A, p33 |

- `tools/export_stack.py` exports both boards stacked as one STEP file for CAD: how to use it is in [CAD.md](CAD.md). The battery plugs `XT30ULW-F_A.step`, `XT30ULW-F_B.step` and `XT30U-F.step` in `CustomParts/3dmodels/` are only for that; no footprint uses them.
- F2, J3, U10 and the side-view LEDs use copies of KiCad's footprints in `CustomParts`, the same but for the 3D model; J3's courtyard also follows the connector's real shape (it was a rectangle), and its front silkscreen line is gone, as it stood at the cut-out. `tools/simple_3d_models.py` makes the simple models of F2, U10, the LEDs, the buttons and the battery plugs from their drawings; J3 uses `Amass_XT30PW-M30.step`: the EasyEDA model from the MiniFOC project, with its legs lengthened from 2 to 3 mm to match the M30 version. The old `Amass_XT30PW-M_pcb solder.stp` is no longer used.
- LEDs XL-4020RGBC-2812B: KiCad's pads match the datasheet (p11); pin 1 GND, 2 DOUT, 3 VDD, 4 DIN.
- Buttons TS24CA: own footprint from the maker's drawing (p1). The front pads are moved 0.45 mm back, under the legs, so that the button can stand 1 mm outside the board edge.
- **J4's locating holes** (0.65 mm) are 0.19 mm from the GND pads and 0.26 mm from VBUS in both makers' drawings, so the 8 DRC errors against our 0.3 mm rule come with the part. JLCPCB lists 0.2 mm from an unplated hole to a track, and nothing for a pad.
- **IMU mounting rules** (ST TN0018 p9, p12 to p14): no tracks or vias on the top side under the IMU, screw holes more than 2 mm away, tracks to its pads as symmetric as possible, all pads the same size.

## Fabrication and assembly

- JLCPCB, 4 layers, stackup JLC04161H-7628, **ENIG** (gold) finish (user, 2026-12-24: flat pads for the IMU and the fine-pitch chips), otherwise standard options. JLCPCB's prices for five 4-layer 100 × 100 mm boards on 2026-12-24: OSP and leaded HASL free, lead-free HASL $5.30, ENIG $17.70. Stay within their [capabilities](https://jlcpcb.com/capabilities/pcb-capabilities).
- Stencil: default options, custom size (board plus a margin) to save cost and fit the [4-axis stencil printer](https://github.com/mmalecki/4-axis-pcb-stencil-printer).
- Shipping to the UK: Global Standard Direct Line.
- Soldering (user, 2026-12-24): top surface-mount parts on a hotplate, through-hole parts with an iron, the sockets underneath with hot air. The thermal relief rules in `.kicad_dru` follow this.
- Single-sided assembly where possible. Assembly will be on the user's own semi-automatic pick and place machine (ProtoPNP, in progress); JLCPCB assembly is possible later.

## Choosing parts

- JLCPCB [Basic parts](https://jlcpcb.com/parts/basic_parts) first, bought direct from LCSC, not through JLCPCB. Then Mouser UK or DigiKey UK, minding their free-delivery minimums.
- Check stock, and that a part isn't discontinued or not recommended for new designs, before suggesting it.
- Use up PartDB stock where it fits. If only a few of a common passive are left, buy a fresh Basic set instead. Never give up performance or features for this.
- Chosen by the user: ESP32-S31-WROOM-1-N16R16V, LSM6DSV16XTR, SIT1051ATK/3 (out of stock at LCSC, still used), LM66200DRLR, USB4105-style USB-C connector, INA226, 3 mΩ 1 W 1206 shunt (C20608716; open to a better one).
- D1, D14 to D18: LCSC had about 23,700 XL-4020RGBC-2812B on 2026-12-24, at about $0.12 each. Rejected: Worldsemi WS2812B-4020-V7 (110 in stock) and SK6812SIDE-A (needs 3.25 V for a high). The stocked WS2812B-2020 (C965555) is no longer used.

## Working with KiCad

- `kicad-cli` is in `C:/Program Files/KiCad/10.0/bin/`: ERC, DRC, netlists, and PDF pictures of the sheets.
- **Live editing:** edit the files on disk, then run `python -I -X utf8 tools/kicad_live.py reload` in the project folder. It triggers File > Revert in the open editors and refuses if there are unsaved changes. Run `status` first; if it says UNSAVED, ask the user to save. If only the PCB editor is unsaved, leave it alone and ask.
- **Edit `.kicad_pro` only while KiCad is fully closed.** KiCad writes its own copy when it closes; on 2026-12-24 that undid the DRC settings below.
- Every DRC check is on: 13 that the template ignored are now warnings (user, 2026-12-24). Four ERC checks are still ignored, as the template had them: footprint filters, four-way junctions, simulation models and single global labels.
- **Net classes** (set by name patterns in `.kicad_pro`, 2026-12-24). A new net needs a name that matches, or it falls into Default:

  | Class | Track | Clearance | Nets |
  |---|---|---|---|
  | BATTERY | 2.0 mm | 0.3 mm | `V_BAT`, `V_FUSED`, `VB_SW`, `V_IN`, `V_M` |
  | PWR | 0.8 mm | 0.3 mm | names ending in `_PDB`: the power board's 5 V and 3.3 V |
  | PWR_CB | 0.8 mm | 0.2 mm | the control board's `+5V`, `+5V_IN`, `+5V_MOD`, `+3V3`, `V_USB_5V`, `5V_SRC` |
  | SWITCH | 1.0 mm | 0.3 mm | `SW_3V3`, `Net-(U6-SW)`, `Net-(U11-SW)` |
  | USB | 0.27 mm, gap 0.20 mm | 0.3 mm | `USB_CON_*`, `USB_ESD_*`, `USB_MCU_*` |
  | CAN | 0.20 mm, gap 0.35 mm | 0.3 mm | `CAN_H`, `CAN_L`, `CAN2_H`, `CAN2_L` |
  | SPI | 0.20 mm | 0.3 mm | `SPI1_*`, `SCK_MCU` |
  | GND | 0.4 mm | 0.2 mm | `GND`, `GNDPWR` |
  | Default | 0.2 mm | 0.2 mm | the rest |

  PWR_CB has 0.2 mm because 0.3 mm didn't fit on the control board (user, 2026-12-24); it is still about twice JLCPCB's minimum.
- **Clearance rules in `.kicad_dru` that override the net classes** (all 0.15 mm, JLCPCB's minimum for SMD pads of different nets):
  - pads of the same part (added 2026-12-24, user): the parts' own pads are closer than the class clearances. It cleared 81 false errors. Two different parts too close are still caught (tested);
  - track to pad (from the template): so DRC does **not** hold tracks to the class clearance where they pass a pad. Keep USB, SPI, CAN and SWITCH tracks away from other pads by eye.
- `.kicad_dru` also holds the thermal relief rules (one per way of soldering) and the silkscreen limits, 0.6 mm text with 0.07 mm lines (user, 2026-12-24; also in `.kicad_pro`).
- **KiCad version: stay on 10.0.x.** KiCad 11 broke most add-ons (user, 2026-12-24), and a project saved in a newer KiCad can't be opened in an older one.
- **KiCad MCP server** ([mixelpixx/KiCAD-MCP-Server](https://github.com/mixelpixx/KiCAD-MCP-Server)), on trial since 2026-12-24. Pinned to v2.10.0 in `C:/dev/KiCAD-MCP-Server`; don't update it without checking it still supports KiCad 10 (from 2027 its development targets 11). It starts with 37 core tools; open others with `open_toolbox`.
  - Compare netlists before and after every schematic edit it makes. In testing, moving R24 removed the junction at C28 and disconnected it, because the wire ran unbroken past C28's pin. The sheets' wires are now split at junctions, and four test moves then kept every connection. Keep wires split: `sch_edit.py` does it on save.
  - It is set to edit while KiCad is open and to reload the schematic editor afterwards. That is not tested yet: check for unsaved changes first with `kicad_live.py status`.
  - Useful: `check_schematic_legibility`, ERC and DRC. For layout, tried on a copy on 2026-12-24: `create_board_from_schematic` works (122 parts, 410 pads), but `sync_schematic_to_board` onto the old mock-up failed when deleting and replacing footprints. On a copy of the new board it works, with `replaceFootprints` on. Close its project without saving afterwards. Autorouting is not tried yet: try it on a copy first.
- `tools/sch_edit.py` moves parts and draws wires from Python. Work on a copy, then prove a redraw with `tools/compare_netlists.py before.net after.net`, ERC and an image. Print only errors and differences.
- Libraries: `CustomParts/` and `lcsc/` in the project; PCM libraries `PCM_Espressif`, `PCM_Capacitor_AKL` and `PCM_Resistor_AKL` must be installed in KiCad.
- **PartDB** is the user's parts database. It appears in KiCad as an HTTP library through `PartDB.kicad_httplib`, which holds a token and is ignored by git: never print it or commit it. A part appears in KiCad only once its KiCad fields are filled; 80 parts were filled on 2026-12-24 (list: `docs/partdb-proposed-changes.csv`). The LM66200, LSM6DSV16X, SIT1051 and INA226 entries use this project's CustomParts library, so they work only in this project. Ask before changing stock, prices or deleting anything.
- Expected ERC result: 0 errors, 4 warnings (2 `lib_symbol_mismatch`, 2 `pin_to_pin`). AP63205WU (U6 and U11) differs from KiCad's library copy (the project's copy matches the Diodes datasheet, p1–2), and IMU pins 2 and 3 tied to GND (allowed: ST datasheet p11).

## Open items

- [ ] **Silkscreen, after routing** (user, 2026-12-24), in the style of the MiniFOC Mk2 (`BLDC-Driver/Hardware/minifoc_mk2`):
  - Font Orbitron, some of it italic. Board name in a filled white box (knockout text, 1.0 to 1.3 mm), "Rev 01", the user's NL logo, designators hidden.
  - Pin names beside every connector, a bracket with an arrow for the CAN pins, + and − at the power connector, the supply range, I²C addresses, "120R" at the termination jumpers, the main chips listed, and the IMU's X, Y, Z arrows.
  - Also name the buttons, the power and debug LEDs, both LED sockets' order and the battery input, add an arrow to the front, and maybe a QR code to the repo.
  - The MiniFOC's small text, 0.6 mm high with 0.07 mm lines, came out fine at JLCPCB, whose limits are conservative (user, 2026-12-24): use the same here. The DRC limits are set to that. The test pads' and spare pads' names are KiCad's plain font for now: restyle them too.
  - Tool to try: [Kobee Studio](https://github.com/mrcpuddington/kobeestudio) (user's find), a KiCad 10 plugin for labels, connector pin names, icons and QR codes, in KiCad's plugin manager. It makes ordinary footprints. Not installed yet; try it on a copy of the board first.
- [x] Routing plan agreed and both boards routed (user, 2026-12-24), see *Routing* above.
- [ ] Heights to check on real parts: they stand up to 5.4 mm above the power board and 4.3 mm below the control board (from the stacked 3D model, not from real parts).
- [ ] **Buy the XT30ULW-F in its A version** (chosen by the user for the stacked model, 2026-12-24; the user probably has B). Same tip, mirrored body: A's wires leave upwards, towards the batteries; B's leave downwards, 3 to 6 mm behind the board edge, in front of the USB-C, so no USB cable fits while the battery is plugged in. Tell them apart by the small notch in the tip: wire openings on the opposite side = A, on the same side = B. Sources: Amass's pages for [A](https://www.china-amass.com/biao/419.html) (15 A) and [B](https://www.china-amass.com/biao/275.html) (20 A); our PDF (spec 2025V0) is the B version. Shops often don't say which they sell: TME's photo shows B. To check in the CAD: 16 mm from the control board's underside to the battery tray, about 24 mm if the wires must bend under it. If it doesn't fit: the straight XT30U-F.
- [ ] When the boards arrive: check that the battery plug goes fully home in its cut-out (0.5 mm of room each side) and can still be gripped to pull it out, and that J3's + solder joint stays clear of the ESP32's can.
- [x] Main power parts (bucks, MOSFETs) accepted by the user (2026-12-24), on what was checked:
  - Simulated (ngspice, simplified models): the power button, and the surge when Q2 switches on: at most 0.8 A over 5 ms into 350 µF at 12.6 V, 28 mJ in Q2.
  - Calculated against the datasheets, not simulated: the bucks (Diodes DS41326 table 3), ratings, shunt, fuse.
  - Q1 and Q2 (AO4407A) take about 1 W each at 7.5 A when hot (13 mΩ at 10 V, times 1.36 at 125 °C). At the datasheet's worst 75 °C/W that is a 75 °C rise: **give both large copper areas when routing**.
- [ ] Suggested stock swaps, not decided: J4 to USB4105-GF-A; R18 470 Ω to 510 Ω.
- [ ] Cell holders: now three Keystone 1042 with wires soldered on, which take a cell either way round. The 1042P has the same outline and pads, but a flat contact set back between plastic blocks instead of a leaf spring, so only a raised + end should reach it (read from the photo in Keystone catalogue M65 p27, which only says "protection against improper battery installation"). Try it with the user's cells first: flat-top cells may not reach it.
  - With one of three cells reversed, the pack gives about one cell's voltage (3 to 4.2 V), still the right way round. Q1 can't see it, but the 5 V bucks stay off below about 8.9 V, so the robot can't latch on and almost no current flows. With two or three reversed, the pack is negative and Q1 blocks it.
  - Charging through the pack's two wires with a cell reversed forces that cell below 0 V: dangerous, and this board can't prevent it. Charge cells singly outside the robot, or with a balance lead.
- [ ] First board: measure V_USB_5V with a scope while plugging in a USB cable; the peak must stay under 6 V.
- [ ] J4's 8 hole-clearance errors stay visible (user, 2026-12-24) until JLCPCB confirms 0.19 mm from an unplated hole to a pad.
- [ ] First board: measure the control board's 5 V current (2 A at most through the link) and the Wi-Fi range.
- [x] Remaining footprints checked against their datasheets (2026-12-24), see the table above.
- [x] Main fuse F2: 10 A, Littelfuse 0451010.MRL (C44479, same footprint; 32,075 at LCSC on 2026-12-24), instead of 7 A (user, 2026-12-24).
  - Load: 2 A from the battery for each motor and 1.2 A at 9 V for each buck at full load make 6.4 A. After Littelfuse's 25% derating, 7 A allows 5.25 A continuous and 10 A allows 7.5 A.
  - The motors' 2 A limit is phase current, so each takes at most about 1.7 A from the battery. Braking sends current back to the battery, within the same limit; it doesn't add to the load.
  - It protects against shorts. At twice its rating (20 A) it may take 5 s to open (datasheet p1), and Q1 and Q2 could overheat first; the drivers and bucks limit themselves well below that.
- [ ] Power board schematic review (2026-12-24): no wiring faults; the bucks' parts match Diodes DS41326 table 3; ratings checked against the datasheets. For the user to decide:
  - Done (user, 2026-12-24): holding the power button switches off in hardware, see *Power button* above.
  - Done (user, 2026-12-24): + and − printed at J9 and J10 on both sides, and test pads (see *Test pads*).
  - Done (user, 2026-12-24): R54 10 kΩ from GPIO40 (BOARDS_DATA) to GND, as the pin floats during a reset and the LED boards could flicker.
- [x] Shunt R8 stays 3 mΩ (user asked, 2026-12-24). INA226: 2.5 µV per step is 0.83 mA, its 10 µV offset at most 3.3 mA, range ±27 A; at 5.9 A it loses 18 mV and 0.10 W (rated 1 W). 10 mΩ would clip at 8.2 A, 1 mΩ would triple the offset error. Route the two sense tracks from the inner edges of R8's pads: 0.3 mΩ of shared copper is already a 10% error.
- [ ] Buy R53: 680 kΩ 0402 (UNI-ROYAL 0402WGF6803TCE, C4131), not in PartDB. The other parts of the button circuit are in stock or already on the list.
- [x] Inductor L3/L4 (FTC303018D4R7MBCA): rated 3.4 A, saturation 4.7 A, 72 mΩ (LCSC's data, 2026-12-24; the maker's datasheet isn't saved). Diodes asks for 2.7 A, and the peak is about 2.3 A.
- [ ] Test the module bus at 5 Mbit/s with the 120 Ω switched on and off, on the first board.
- [ ] Firmware for PWR_BTN and PWR_KILL, MOD_TERM_OFF (high when both module ports are used), the INA226, LED1 and LED2, the two light chains (GPIO60: 6 LEDs, the right status light first; GPIO40: 20 right, then 20 left; with a brightness limit), and the IMU's new height.
- [ ] Try R48 on a breadboard before ordering: with the right LED board unplugged, the left one must still work.
