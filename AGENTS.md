# AGENTS.md

SBR: a two-wheeled balancing robot with rings (sister project to EBS-SBR). This file holds what applies everywhere. **Before working on an area, read its file:**

| Area | Read | Covers |
|---|---|---|
| Firmware and web page | [docs/agents/FIRMWARE.md](docs/agents/FIRMWARE.md) | `firmware/`, `web/`, `tools/`, `test-results/`, the spec and its stages |
| Controller PCB | [docs/agents/PCB.md](docs/agents/PCB.md) | `hardware/`: the KiCad project, parts, fab, schematic rules |
| CAD | [docs/agents/CAD.md](docs/agents/CAD.md) | `cad/`: the robot's body, rings and jigs |

Work that crosses areas (a pin, the IMU's position, the board outline) needs both files. Paths in these files are from the root of the repo.

**`docs/ROADMAP.md` is the progress record**: stages, checks still to run, work, hardware, open decisions, candidate features, parked ideas and release history, each with a stable ID (S, C, W, H, D, E, P). Refer to items by ID, and update a row in the same change that alters its status (its last section says how). The human docs (`README.md`, `docs/guide/`) summarise the spec; when the spec or code changes something they show, update them too. Diagrams: `python tools/diagrams/all.py`; robot drawings: `node web/tools/doc-robot.mjs`; page screenshots: `node web/tools/doc-shots.mjs` against the simulated robot.

## Rules for every area

- The user makes the design decisions. Check, propose, and change things once they agree.
- Never make the robot's performance or existing features worse when adding new ones, unless the user has been told what gets worse and has agreed first (user, 2026-12-23). Check it before handing a change over: balance and driving, latency and loop timing, RAM and flash, and what the page and tests could do before. If something can't be checked without the robot, say so.
- Keep the documentation up to date (user, 2026-12-22). Any change that makes a document out of date updates it in the same change: `docs/ROADMAP.md` (status, release history), `README.md`, `docs/guide/` (text, tables, equations), the spec, `web/README.md`, and the pictures (redraw a diagram whose content changed; retake page screenshots after a visible page change). Check diagrams for text that overlaps other text or lines before handing them over (`node web/tools/doc-check.mjs`, then look at them). Write subscripts in diagram text as `x_{ref}` (real subscripts), never a bare underscore.
- Give the documentation real engineering detail (user, 2026-12-22): the equations and matrices actually used (with this robot's numbers), block diagrams of loops and filters, frame and message layouts, timing budgets, thresholds, settings with units and ranges, and where each value came from (measured, CAD, estimate). Summaries for people come first; the detail follows, never instead of it.
- This repo is public. Never commit passwords, tokens, network names, home server addresses, photos of the user's home, or robot logs that hold them.
- `AGENTS.md` and `docs/agents/` hold the working rules. `CLAUDE.md` only points here: add new rules here or in the area's file, not there.
