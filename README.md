# SBR: a balancing robot with rings

A small two-wheeled self-balancing robot wrapped in two elliptical rings. On its wheels it balances; knocked over, it
lands on its rings, and the plan is for it to roll on them and stand itself back up.

<p align="center">
  <img src="docs/images/photo-upright.svg" alt="The robot upright on its wheels (photo to come)" width="32%">
  <img src="docs/images/photo-side.svg" alt="The robot from the side (photo to come)" width="32%">
  <img src="docs/images/photo-rings.svg" alt="The robot resting on its rings (photo to come)" width="32%">
</p>

## Key facts

- **Balances and drives** on its wheels (since 2026-12-12); ring mode is next.
- **960 Hz** control loop on an ESP32-S31: its own attitude filter and an LQR balance controller.
- **Two gimbal motors** on MiniFOC drivers over CAN.
- **Driven from its own web page** over Wi-Fi: phone, PC or a handheld's gamepad, several at once (one owner), nothing to install.
- **546 g**, about 16 cm tall, rings 140 × 156 mm, 3S 18650 battery.

## Documentation

- [Roadmap](docs/ROADMAP.md): progress and plan.
- [Getting started](docs/guide/getting-started.md): connect, balance, drive.
- [All docs](docs/README.md): web page, hardware, how it works (with the maths), development.

## Licence

[AGPL-3.0](LICENSE).
