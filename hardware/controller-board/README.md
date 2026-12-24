# SBR controller boards

KiCad 10 project for the robot's two boards: a power board (battery input, power button, 5 V supply, motor outputs) and a control board (ESP32-S31, IMU, two CAN buses, USB-C). They replace the protoboard.

**Status:** the schematic is drawn. The PCB layout in the project is an old mock-up and has not been started for this circuit.

- Specification, design rules and open questions: [docs/agents/PCB.md](../../docs/agents/PCB.md)
- PartDB parts library in KiCad: copy `docs/PartDB.kicad_httplib.example` to `PartDB.kicad_httplib` and add your own address and token. Git ignores that file.
- How the project template, DRC rules and output jobs were set up: [docs/kicad-template.md](docs/kicad-template.md)
