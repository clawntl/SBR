# Robot web page (Svelte)

The page the robot serves on its own Wi-Fi (SBR, at 192.168.4.1).

It must work on a Pixel 6 in portrait and landscape, and on a Retroid Pocket
G2 (gamepad), with no internet: everything is built into one HTML file.

## Trying it on this PC

In VS Code (with `sbr.code-workspace` open): **Terminal > Run Task... >
Web page: simulated robot**, then open http://localhost:5173 in Edge or
Chrome, or inside VS Code with **Simple Browser: Show** from the command
palette. Edits show up as you save. To see it as a phone does, press F12 in
Edge, then the phone icon (Ctrl+Shift+M), and pick a size (Pixel 6 is
412 x 915).

- **Simulated robot**: answers like the firmware (same messages and
  commands). Resume makes it "balance" after 1.5 s, and the joystick drives
  it.
- **Real robot**: join the SBR Wi-Fi, run **Web page: real robot**, and
  the page on this PC talks to the robot (the PC still serves the page, so
  you don't need to flash to try a change).
- **Phone on this network**: run **Web page: simulated robot, phone on this
  network** and open `http://<this PC's address>:5173` on the phone (allow
  Node through the Windows firewall when asked).

From a terminal: `python web/build.py --dev [--robot [ADDRESS]] [--lan]`.
`--preview` instead builds the page and serves the built file, which is the
closest to what the robot serves.

## Building

You don't need to do anything: building the firmware builds the page
(`firmware/scripts/embed_web.py` runs `build.py`), and only when its files
have changed. It needs Node.js, version in `.node-version`.

By hand:

```
python web/build.py                 # -> web/dist/index.html
python web/build.py --check         # also type-check (svelte-check)
node web/tools/screens.mjs <url> <folder> [pixel6 pixel6-land retroid desktop]
```

`build.py` copies the sources to `%LOCALAPPDATA%/sbr-web` and builds there,
because Windows won't run the bundler's native code from the NAS. Don't run
`npm install` in this folder; to change a package version, edit
`package.json`, run `npm install` in the work folder and copy its
`package-lock.json` back here.

It also copies the packages' JavaScript and type files (no native code) into
`web/node_modules`, so VS Code can find the types for `tsconfig.json`; that
folder isn't tracked. If VS Code still shows type errors after a build, run
**TypeScript: Restart TS Server**.

## Every device at once

**Terminal > Run Task... > Web page: device preview** starts the simulated
robot (if it isn't running) and opens http://localhost:5173/devices in VS
Code: the page in a Pixel 6 upright and on its side, a Retroid Pocket G2 and a
PC at 16:9 and 21:9, each the real screen's shape, with the browser bars drawn
in (untick *Browser bars* for full screen). `?url=/mockup/` shows the mockup
of a change instead (`web/mockup/`), which is how new layouts are shown before
they are built.

## Checking a change

With `python web/build.py --dev` (or `--preview`, port 4173) running:

```
node web/tools/test-page.mjs [http://localhost:5173]
node web/tools/screens.mjs http://localhost:5173/#drive <folder>
```

The test drives the page in headless Edge (phone emulation, touch, a fake
gamepad) and asks the simulated robot what it received (`/sim/state`): the
Drive tab in each layout, a gamepad driving from other tabs, the Controller
dialog (bindings, deadzones), a driver setting
saved on the boards, both firmware updates with made-up images, and the
Wi-Fi settings (scan, a wrong password, join, keep its own network on,
forget, rename, BOOT held: `POST /sim/boot-hold`), and zeroing the IMU (a failed
one first: `POST /sim/zero-moves`), and several people: the first device setting
the owner password, a pretend device asking to drive (`POST /sim/fake?name=&kind=&ask=`,
`/sim/fake-clear`), and a second browser watching, then tuning, and the safety
messages: the battery running down (`POST /sim/battery?v=8.9` holds it at a
voltage, no `v` puts it back) and a runaway (`POST /sim/lift`: lifted while it
balances), a lost hello (`POST /sim/drop-hello`: the page must say it
again), the battery pulled and put back (`POST /sim/battery-pulled?ms=2000`:
gone without a goodbye; the page must connect again), and the IMU dropping out for 0.15 s (`POST /sim/imu-stall`: a test's drive
step rides over it). `POST /sim/owner-reset` is the console's `owner reset`. The simulated robot answers driver commands,
firmware uploads, Wi-Fi commands and the people messages like the robot
(`sim/people.mjs` is `People.h` in JavaScript: keep them in step).

The test browser keeps its device id and owner key across reloads (it stays
the owner). Run it against a freshly started simulated robot: some checks expect
the robot's first profiles.

## Layout

- `src/App.svelte`: app bar, tabs (bottom bar on a phone upright).
- `src/tabs/`: one component per tab: Drive, Tune (`tune/`), Drivers, Updates,
  Log, Info, Settings (Wi-Fi, owner).
- `src/lib/robot.svelte.ts`: the WebSocket to the robot (`/ws`), reconnects,
  and the latest `info` and `telemetry` as reactive state; notices.
- `src/lib/drive.svelte.ts`: touch stick, sliders and gamepad to drive frames;
  each scheme's feel (touch deadzone, expo, turn rate, straight assist) and saved
  profiles (the gear on Drive, `src/tabs/drive/DriveSettings.svelte`).
- `src/lib/pad/`: gamepads. `actions.ts` is the list of what a button, trigger
  or stick can do (a new function is one entry there); `binds.svelte.ts` the
  bindings and per-axis deadzones, saved per controller; `input.svelte.ts` reads
  the controller 50 times a second; `looks.svelte.ts` and `draw.ts` pick and draw
  the controller; `PadDialog.svelte` is the Controller dialog.
- `vendor/opencontroller/`: the controller drawings, served at `/pads.json`
  (`pads-plugin.mjs` here, `WebInterface.cpp` on the robot), made by
  `tools/pads.py`. See its `VENDORED.md`.
- `src/lib/theme.svelte.ts`: dark, light or OLED, and the accent colour
  (Settings, This screen); the colours themselves are in `src/app.css`.
- `src/lib/drivers.svelte.ts`, `ota.svelte.ts`, `tests.svelte.ts`,
  `settings.svelte.ts`: the Drivers, Updates, test-file and settings logic.
- `src/lib/people.svelte.ts`: several people: this device's id, name and owner
  key, its role from the robot's `people` message, what it may do (the tabs ask
  `canChange`, `canTune`, `canDrive`, `canPause`), asking, signing in
  (`sha256.ts`). `src/tabs/people/`: the app bar chip, the banner, the People,
  sign-in and password dialogs, the Owner card (Settings) and the Watching card
  (Drive). A card or dialog with `view` is read-only.
- `src/lib/ui/`: shared components (card, segmented control, dialog, chart,
  icons, toast). A sub-menu is a dialog (`Modal.svelte`), not a pop-down menu.
- `src/tabs/tune/figures.ts`: the small drawings beside the Tune sliders.
- `src/tabs/tune/SpeedCurveDialog.svelte`: the speed curve's dialog. The curve itself is in
  `settings.svelte.ts` (`curve`, `setCurve`; the whole curve goes in one message).
- `src/lib/ui/CurveEdit.svelte`: a curve to edit (graph, Expo or points, sliders), for the
  speed curve and the controller's inputs.
- `src/tabs/tune/TuneSettings.svelte`: the Settings card's ⋯ dialog (tune profiles, lock, files, resets).
- `sim/`: the simulated robot (dev and preview servers only).
- `tools/`: screenshots and page tests (`cdp.mjs` drives the browser).

Saved choices (layout, stick side, folded cards, gamepad) use the storage keys
of the old page (removed in 0.12.0), so they carried over. Drive feel and profiles (`sbr.driveFeel`,
`sbr.driveProfile`, `sbr.driveProfiles`), gamepad bindings (`sbr.padmap.<controller>`), the Tune lock
(`sbr.tuneLock`) and the look (`sbr.theme`, `sbr.accent`) are the new page's own. Tune profiles are kept on the robot.
