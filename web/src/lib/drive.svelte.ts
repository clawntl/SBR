// Driving: the touch stick, the spring-back sliders and a gamepad, all ending
// up as turn (x, right positive) and move (y, forward positive) in -1..1, sent
// as the 5-byte binary frame (0x01, int16 x, int16 y, little-endian, 32767 =
// full). The firmware stops the robot if it hears nothing for 350 ms, so a held
// input is re-sent every 100 ms; letting go, leaving the page or losing the
// connection stops it.
import { isOpen, send, sendBinary } from "./robot.svelte";
import { storageGet, storageSet } from "./storage";
import { log, toast } from "./log.svelte";

export type Layout = "stick" | "classic" | "split" | "tank";
export type TrackName = "move" | "turn" | "left" | "right";
export type Side = "left" | "right";

export const LAYOUTS: { value: Layout; label: string }[] = [
  { value: "stick", label: "One stick" },
  { value: "classic", label: "One stick, old SBR feel" },
  { value: "split", label: "Two sticks: move + turn" },
  { value: "tank", label: "Tank: left + right wheel" },
];

export const LAYOUT_HELP: Record<Layout, string> = {
  stick: "Up/down moves, left/right turns. Gamepad: left stick.",
  classic: "As the old SBR page: 10 % deadzone and a squared curve on each axis, so it is gentle near the centre. Gamepad: left stick.",
  split: "Left slider moves, right slider turns. Gamepad: left stick up/down moves, right stick left/right turns.",
  tank: "One slider per wheel: both up drives forwards, one up and one down spins on the spot. Gamepad: left and right stick up/down.",
};

const LAYOUT_KEY = "sbr.driveLayout";
const SIDE_KEY = "sbr.stickSide";
const LOCK_KEY = "sbr.scrollLock";
const GAMEPAD_ID_KEY = "sbr.gamepadId";
const KEEPALIVE_MS = 100;
const GAMEPAD_POLL_MS = 20;      // 50 Hz, the classic RC frame rate
const GAMEPAD_DEADZONE = 0.08;
const NO_PAD = "No controller detected - press a button on it, then hit Rescan.";

const savedLayout = storageGet(LAYOUT_KEY);

export const drive = $state({
  layout: (savedLayout && savedLayout in LAYOUT_HELP ? savedLayout : "stick") as Layout,
  side: (storageGet(SIDE_KEY) === "left" ? "left" : "right") as Side,
  locked: storageGet(LOCK_KEY) === "1",
  /** What is being sent, before the classic curve. */
  x: 0,
  y: 0,
  stickHeld: false,
  tracks: { move: 0, turn: 0, left: 0, right: 0 } as Record<TrackName, number>,
  pads: [] as { index: number; id: string }[],
  padIndex: -1,
  padActive: false,
  padName: "",
  padReadout: "-",
  padNote: NO_PAD,
});

const held = new Set<TrackName>();
let timer: ReturnType<typeof setInterval> | null = null;
let touchOnly = false;                          // "Touch joystick only" was picked
let padPauseHeld = true, padResumeHeld = true;  // buttons held when it connects do nothing

export const classicCurve = (v: number): number => (Math.abs(v) < 0.1 ? 0 : Math.sign(v) * v * v);
export const tankMix = (l: number, r: number) => ({ x: (l - r) / 2, y: (l + r) / 2 });
const clamp1 = (v: number) => Math.max(-1, Math.min(1, v));

const touching = () => drive.stickHeld || held.size > 0;

function sendDrive(): void {
  if (!isOpen()) return;
  const m = new DataView(new ArrayBuffer(5));
  const shape = drive.layout === "classic" ? classicCurve : (v: number) => v;
  m.setUint8(0, 1);
  m.setInt16(1, Math.round(shape(drive.x) * 32767), true);
  m.setInt16(3, Math.round(shape(drive.y) * 32767), true);
  sendBinary(m.buffer);
}

// Pointer moves only come when the finger moves, so a still, held input is
// re-sent on a timer.
function keepAlive(): void {
  if (touching() && !timer) timer = setInterval(sendDrive, KEEPALIVE_MS);
  if (!touching() && timer) { clearInterval(timer); timer = null; }
}

// ---- Touch stick
export function stickSet(x: number, y: number): void {
  drive.stickHeld = true;
  drive.x = x;
  drive.y = y;
  sendDrive();
  keepAlive();
}

export function stickRelease(): void {
  if (!drive.stickHeld) return;
  drive.stickHeld = false;
  drive.x = 0;
  drive.y = 0;
  sendDrive();
  keepAlive();
}

// ---- Spring-back sliders: each follows its own finger, so two work at once.
export const trackHeld = (name: TrackName): boolean => held.has(name);

export function trackSet(name: TrackName, v: number): void {
  held.add(name);
  drive.tracks[name] = clamp1(v);
  tracksChanged();
}

export function trackRelease(name: TrackName): void {
  if (!held.delete(name)) return;
  drive.tracks[name] = 0;
  tracksChanged();
}

function tracksChanged(): void {
  const t = drive.tracks;
  const d = drive.layout === "tank" ? tankMix(t.left, t.right) : { x: t.turn, y: t.move };
  drive.x = d.x;
  drive.y = d.y;
  sendDrive();
  keepAlive();
}

/** Lets go of everything touched (layout change, leaving the page). */
export function releaseAll(): void {
  for (const n of [...held]) trackRelease(n);
  stickRelease();
}

// ---- Layout, side, scroll lock
export function setLayout(layout: Layout): void {
  releaseAll();  // never change layout with the robot moving
  drive.layout = layout in LAYOUT_HELP ? layout : "stick";
  storageSet(LAYOUT_KEY, drive.layout);
}

/** Held sideways, the single stick goes under the thumb of choice. */
export function setSide(side: Side): void {
  releaseAll();
  drive.side = side;
  storageSet(SIDE_KEY, side);
}

/** The Control tab stays put under your thumbs. */
export function setLock(on: boolean, tell = false): void {
  if (on && tell) window.scrollTo(0, 0);  // where all the controls are in view
  drive.locked = on;
  document.documentElement.classList.toggle("locked", on);
  storageSet(LOCK_KEY, on ? "1" : "0");
  if (tell) toast(on ? "Scrolling locked" : "Scrolling unlocked");
}

// ---- Gamepad on this phone or computer (a handheld's own controls count).
// Captive-portal browsers may lack the Gamepad API or throw from it.
function getPads(): (Gamepad | null)[] {
  try { return navigator.getGamepads ? Array.from(navigator.getGamepads() ?? []) : []; } catch { return []; }
}

/** A gamepad in use replaces the touch controls. */
function showPadMode(): void {
  const gp = drive.padIndex === -1 ? null : getPads()[drive.padIndex];
  if (gp && touching()) releaseAll();
  drive.padActive = !!gp;
  if (gp) drive.padName = gp.id.replace(/\s*\(.*$/, "") || "Gamepad";
}

function stopPadDrive(): void {
  for (const n of Object.keys(drive.tracks) as TrackName[]) if (!held.has(n)) drive.tracks[n] = 0;
  drive.padIndex = -1;
  showPadMode();
  if (!touching()) {
    drive.x = 0;
    drive.y = 0;
    sendDrive();
  }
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
    ? "This browser doesn't support gamepads here (try Chrome or Edge, outside the captive-portal window)."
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
  const gp = getPads()[index];
  if (gp) {
    storageSet(GAMEPAD_ID_KEY, gp.id);
    log(`Gamepad: ${gp.id}`);
  }
  showPadMode();
}

function pollPad(): void {
  if (drive.padIndex === -1) return;
  const gp = getPads()[drive.padIndex];
  if (!gp || gp.connected === false) {
    stopPadDrive();
    padPauseHeld = padResumeHeld = true;
    refreshPads();
    return;
  }
  // Any face button pauses, whatever the handheld calls them; Start resumes.
  const down = (i: number) => !!gp.buttons[i]?.pressed;
  const pausePressed = down(0) || down(1) || down(2) || down(3);
  const resumePressed = down(9);
  if (pausePressed && !padPauseHeld) {
    send({ cmd: "pause", paused: true });
    log("Pause (gamepad)");
  } else if (resumePressed && !padResumeHeld && !pausePressed) {
    send({ cmd: "pause", paused: false });
    log("Resume (gamepad)");
  }
  padPauseHeld = pausePressed;
  padResumeHeld = resumePressed;
  if (touching()) return;  // a finger on the screen wins

  const axis = (i: number) => gp.axes[i] ?? 0;
  const dead = (v: number) => (Math.abs(v) < GAMEPAD_DEADZONE ? 0 : clamp1(v));
  let x: number, y: number;
  if (drive.layout === "tank") {
    const l = dead(-axis(1)), r = dead(-axis(3));
    ({ x, y } = tankMix(l, r));
    drive.tracks.left = l;
    drive.tracks.right = r;
  } else if (drive.layout === "split") {
    x = dead(axis(2));
    y = dead(-axis(1));
    drive.tracks.turn = x;
    drive.tracks.move = y;
  } else if (drive.layout === "classic") {
    x = axis(0);
    y = -axis(1);  // its own deadzone and curve, in sendDrive()
  } else {
    x = axis(0);
    y = -axis(1);
    const mag = Math.hypot(x, y);
    if (mag < GAMEPAD_DEADZONE) { x = 0; y = 0; } else if (mag > 1) { x /= mag; y /= mag; }
  }
  drive.x = x;
  drive.y = y;
  drive.padReadout = `move ${y.toFixed(2)} · turn ${x.toFixed(2)}`;
  sendDrive();
}

let started = false;

/** Once, at start: gamepads, the scroll lock and the safety stops. */
export function startDrive(): void {
  if (started) return;
  started = true;
  setLock(drive.locked);
  refreshPads();
  window.addEventListener("gamepadconnected", refreshPads);
  window.addEventListener("gamepaddisconnected", refreshPads);
  // Leaving the page or the tab mid-drag must stop the robot.
  window.addEventListener("blur", releaseAll);
  document.addEventListener("visibilitychange", () => { if (document.hidden) releaseAll(); });
  setInterval(pollPad, GAMEPAD_POLL_MS);
}
