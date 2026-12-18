// Gamepads on this phone or computer (a handheld's own controls count): which
// one drives, and 50 times a second what its buttons and sticks do, through
// its bindings (binds.svelte.ts).
import { drive, padDrive, padRelease, releaseAll, touching, type TrackName } from "../drive.svelte";
import { storageGet, storageSet } from "../storage";
import { log } from "../log.svelte";
import { AXIS_ACTIONS, BUTTON_ACTIONS, type PressAction } from "./actions";
import { axisValue, binds, padProfiles, readPad, savedName, setup, useController, type PadState } from "./binds.svelte";
import { HANDHELDS, ownControls } from "./handheld";

const GAMEPAD_ID_KEY = "sbr.gamepadId";
const GAMEPAD_POLL_MS = 20;      // 50 Hz, the classic RC frame rate
const NO_PAD = "No controller detected. Press a button on it, then hit Rescan.";

export const padDialog = $state({ open: false });

let touchOnly = false;                          // "Touch only" was picked
let was: boolean[] | null = null;               // buttons at the last look; null: buttons held when it connects do nothing
let centreFirst = false;                        // after the dialog or another profile: not until the sticks have been let go
const levels: Record<string, number> = {};      // hold and value actions, as last set

// Captive-portal browsers may lack the Gamepad API or throw from it.
function getPads(): (Gamepad | null)[] {
  try { return navigator.getGamepads ? Array.from(navigator.getGamepads() ?? []) : []; } catch { return []; }
}
/** The controller in use, if it's there. */
export function activePad(): Gamepad | null {
  const gp = drive.padIndex === -1 ? null : getPads()[drive.padIndex];
  return gp && gp.connected !== false ? gp : null;
}
/** Which handheld's own controls these are, or null. */
export const handheldOf = (id: string): string | null => ownControls(id, drive.pads.length === 1);
/** Its name as the browser gives it, without the numbers. */
export const plainName = (id: string): string => id.replace(/\s*\(.*$/, "").replace(/^[0-9a-f]{1,4}-[0-9a-f]{1,4}-/i, "") || "Gamepad";
/** Its exact name, as far as it's known. */
export const padName = (id: string): string => savedName(id) || HANDHELDS[handheldOf(id) ?? ""] || plainName(id);

/** A gamepad in use replaces the touch controls. */
function showPadMode(): void {
  const gp = activePad();
  if (gp && touching()) releaseAll();
  drive.padActive = !!gp;
  if (!gp) return;
  if (binds.id !== gp.id) was = null;
  useController(gp.id);
  drive.padName = padName(gp.id);
}

function stopPadDrive(): void {
  for (const a of BUTTON_ACTIONS) if (a.kind !== "press" && levels[a.id]) { levels[a.id] = 0; a.set(0); }
  was = null;
  centreFirst = drive.padWait = false;
  drive.padIndex = -1;
  showPadMode();
  padRelease();
}

export function refreshPads(): void {
  const pads = getPads();
  const rememberedId = storageGet(GAMEPAD_ID_KEY);
  const stillConnected = drive.padIndex !== -1 && pads[drive.padIndex];
  drive.pads = pads.flatMap((gp, index) => (gp ? [{ index, id: gp.id }] : []));
  const remembered = drive.pads.find((p) => p.id === rememberedId);

  if (stillConnected) {
    // keep it
  } else if (drive.padIndex !== -1) {
    stopPadDrive();  // the chosen pad has gone
  } else if (!touchOnly && drive.pads.length) {
    // The one used last, or else the first (a handheld's own controls).
    drive.padIndex = (remembered ?? drive.pads[0]).index;
  }
  const n = drive.pads.length;
  drive.padNote = !("getGamepads" in navigator)
    ? "This browser doesn't support gamepads here (the Wi-Fi sign-in window has none: open the address in your browser)."
    : n ? `${n} controller${n > 1 ? "s" : ""} detected.` : NO_PAD;
  showPadMode();
}

/** -1: touch only. */
export function choosePad(index: number): void {
  touchOnly = index === -1;
  if (index === -1) {
    stopPadDrive();
    return;
  }
  drive.padIndex = index;
  was = null;
  const gp = getPads()[index];
  if (gp) {
    storageSet(GAMEPAD_ID_KEY, gp.id);
    log(`Gamepad: ${gp.id}`);
  }
  showPadMode();
}

/** The Controller dialog: while it's open the sticks don't drive, and only
 *  the actions marked `always` (Pause) act. */
export function openPadDialog(): void {
  padDialog.open = true;
  padRelease();
}
export function closePadDialog(): void {
  padDialog.open = false;
  centreFirst = true;
  showPadMode();  // its name may be known now
}

function runButtons(s: PadState): void {
  const now = s.on, prev = was ?? now;
  was = now;
  const held = (id: string) => setup().press[id].some((d) => now[d.b]);
  const pressed = (id: string) => setup().press[id].some((d) => now[d.b] && !prev[d.b]);
  const stopping = BUTTON_ACTIONS.some((a) => a.always && held(a.id));
  const due: PressAction[] = [];  // all found before any runs: Next profile changes what the buttons do
  for (const a of BUTTON_ACTIONS) {
    const off = !a.always && (padDialog.open || stopping);
    if (a.kind === "press") {
      if (!off && pressed(a.id)) due.push(a);
      continue;
    }
    const v = off ? 0 : a.kind === "hold" ? Number(held(a.id)) : Math.max(0, ...setup().press[a.id].map((d) => s.b[d.b] ?? 0));
    if (v !== (levels[a.id] ?? 0)) { levels[a.id] = v; a.set(v); }
  }
  const drives = JSON.stringify(setup().axis);
  for (const a of due) a.run(padProfiles);
  if (JSON.stringify(setup().axis) !== drives) { centreFirst = true; padRelease(); }  // a held stick doesn't start driving something else
}

function pollPad(): void {
  if (drive.padIndex === -1) return;
  const gp = activePad();
  if (!gp) {
    stopPadDrive();
    refreshPads();
    return;
  }
  const s = readPad(gp);
  runButtons(s);
  if (padDialog.open || drive.padIndex === -1) return;
  const v: Partial<Record<TrackName, number>> = {};
  for (const a of AXIS_ACTIONS) if (drive.layout in a.def) v[a.id] = Math.max(-1, Math.min(1, axisValue(drive.layout, a.id, s)));
  if (centreFirst) {
    drive.padWait = Object.values(v).some((x) => x !== 0);
    if (drive.padWait) return;
    centreFirst = false;
  }
  padDrive(v);
}

let started = false;

/** Once, at start. */
export function startPads(): void {
  if (started) return;
  started = true;
  refreshPads();
  window.addEventListener("gamepadconnected", refreshPads);
  window.addEventListener("gamepaddisconnected", refreshPads);
  setInterval(pollPad, GAMEPAD_POLL_MS);
}
