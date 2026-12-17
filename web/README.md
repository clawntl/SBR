# Robot web page (Svelte)

The page the robot serves on its own Wi-Fi (SBR-Mk2, at 192.168.4.1). While
it is being ported, the old page (`firmware/data/index.html`) is at
**192.168.4.1/old**.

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
  it. The old page is at http://localhost:5173/old for comparison.
- **Real robot**: join the SBR-Mk2 Wi-Fi, run **Web page: real robot**, and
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

## Checking a change

With `python web/build.py --preview` running:

```
node web/tools/test-control.mjs     # Control tab against the simulated robot
node web/tools/screens.mjs http://localhost:4173/#control <folder>
```

The tests drive the page in headless Edge (phone emulation, touch, a fake
gamepad) and ask the simulated robot what it received (`/sim/state`).

## Layout

- `src/App.svelte`: header, tabs, Android sign-in window help.
- `src/tabs/`: one component per tab (`Control.svelte` so far).
- `src/lib/robot.svelte.ts`: the WebSocket to the robot (`/ws`), reconnects,
  and the latest `info` and `telemetry` as reactive state; notices.
- `src/lib/drive.svelte.ts`: touch stick, sliders and gamepad to drive frames.
- `src/lib/ui/`: shared components (foldable card, toast, confirm dialog).
- `sim/`: the simulated robot (dev and preview servers only).
- `tools/`: screenshots and page tests (`cdp.mjs` drives the browser).

Saved choices (layout, stick side, scroll lock, folded cards, gamepad) use the
old page's storage keys, so they carry over.
