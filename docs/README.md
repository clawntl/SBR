# Documentation

| Read this | If you want to |
|---|---|
| [ROADMAP.md](ROADMAP.md) | Know what's done, what's next and what's only an idea. **Start here.** |
| [guide/getting-started.md](guide/getting-started.md) | Switch it on, connect, balance and drive |
| [guide/web-page.md](guide/web-page.md) | Find your way around the web page and set up a gamepad |
| [guide/hardware.md](guide/hardware.md) | See the parts, pins, CAN bus and dimensions |
| [guide/how-it-works.md](guide/how-it-works.md) | Understand the control loop, estimator, controller (LQR) and safety gate, with the equations |
| [guide/development.md](guide/development.md) | Build, flash, test, or change the page |
| [guide/stage5-checks.md](guide/stage5-checks.md) | Run the Stage 5 timing, Wi-Fi and gyro spectrum checks |
| [guide/stage7-8-checks.md](guide/stage7-8-checks.md) | Run the Stage 7 balance and Stage 8 driving checks |
| [guide/driving-tests.md](guide/driving-tests.md) | Record turning at speed and driving over bumps and edges, to find what to fix |
| [gravity-filter.md](gravity-filter.md) | Follow the attitude estimator step by step |
| [implementation-plan.md](implementation-plan.md) | Every technical detail: the spec the firmware is built to |
| [overview.md](overview.md) | Read the original plan from November 2026 (kept for history; some parts are out of date) |

## For AI assistants

- [implementation-plan.md](implementation-plan.md) is the spec and [../AGENTS.md](../AGENTS.md) the working rules, with a file per area in [agents/](agents/).
  Read the ones for your area before changing anything.
- [ROADMAP.md](ROADMAP.md) is the progress record. Item IDs (S, C, W, H, D, E, P) are stable: refer to them, and
  update the row in the same change that alters its status (see its last section).
- The guides summarise the spec for people. Where they disagree, the spec and the code win; fix the guide.

## Pictures

- Diagrams (`images/*.svg`): drawn by `tools/diagrams/all.py`; the robot drawings by `web/tools/doc-robot.mjs`.
- Screenshots (`images/page-*.webp`): taken from the simulated robot by `web/tools/doc-shots.mjs`.
- Checked for overlapping text by `web/tools/doc-check.mjs`.

How to redraw them: [guide/development.md](guide/development.md#the-docs-pictures).
