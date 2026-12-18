// Driving: the touch stick, the spring-back sliders and a gamepad, all ending
// up as turn (x, right positive) and move (y, forward positive) in -1..1, sent
// as the 5-byte binary frame (0x01, int16 x, int16 y, little-endian, 32767 =
// full). The firmware stops the robot if it hears nothing for 350 ms, so a held
// input is re-sent every 100 ms; letting go, leaving the page or losing the
// connection stops it.
//
// Each scheme (layout) has its own feel: a deadzone, then an expo curve on
// move and on turn, and a share of the robot's turn rate (tank: straight
// assist instead). A gamepad has its own deadzone first. Profiles keep a whole
// set under a name. All kept on this phone or computer.
import { isOpen, send, sendBinary } from "./robot.svelte";
import { storageGet, storageSet } from "./storage";
import { log } from "./log.svelte";

export type Layout = "stick" | "split" | "tank";
export type TrackName = "move" | "turn" | "left" | "right";
export type Side = "left" | "right";

export const LAYOUT_HELP: Record<Layout, string> = {
  stick: "One stick: up/down moves, left/right turns. Gamepad: left stick.",
  split: "Two sliders: left moves, right turns. They spring back to the middle when you let go. Gamepad: left stick up/down moves, right stick left/right turns.",
  tank: "One slider per wheel: both up drives forwards, one up and one down spins on the spot. Gamepad: left and right stick up/down.",
};

/** Percent. dz: deadzone (centre band); em, et: move and turn expo (50 = squared);
 *  tr: share of the robot's turn rate; sa: tank straight assist. */
export interface SchemeFeel { dz: number; em: number; et: number; tr: number; sa: number }
export interface Feel { gdz: number; stick: SchemeFeel; split: SchemeFeel; tank: SchemeFeel }
const NEUTRAL: SchemeFeel = { dz: 0, em: 0, et: 0, tr: 100, sa: 0 };
export const DEFAULT_FEEL: Feel = { gdz: 8, stick: { ...NEUTRAL }, split: { ...NEUTRAL }, tank: { ...NEUTRAL } };
export const DEFAULT_PROFILE = "Default";

const LAYOUT_KEY = "sbr.driveLayout";
const SIDE_KEY = "sbr.stickSide";
const DOCK_KEY = "sbr.dock";
const GAMEPAD_ID_KEY = "sbr.gamepadId";
const FEEL_KEY = "sbr.driveFeel", PROFILE_KEY = "sbr.driveProfile", PROFILES_KEY = "sbr.driveProfiles";
const KEEPALIVE_MS = 100;
const GAMEPAD_POLL_MS = 20;      // 50 Hz, the classic RC frame rate
const NO_PAD = "No controller detected - press a button on it, then hit Rescan.";

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const clampPct = (v: unknown, lo: number, hi: number, def: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : def;
/** A feel from storage or a file, checked, with anything missing at its default. */
function cleanFeel(raw: unknown): Feel {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const scheme = (k: Layout): SchemeFeel => {
    const s = (r[k] && typeof r[k] === "object" ? r[k] : {}) as Record<string, unknown>;
    return { dz: clampPct(s.dz, 0, 30, 0), em: clampPct(s.em, 0, 100, 0), et: clampPct(s.et, 0, 100, 0),
             tr: clampPct(s.tr, 20, 100, 100), sa: clampPct(s.sa, 0, 20, 0) };
  };
  return { gdz: clampPct(r.gdz, 0, 30, DEFAULT_FEEL.gdz), stick: scheme("stick"), split: scheme("split"), tank: scheme("tank") };
}
function loadJson(key: string): unknown {
  try { return JSON.parse(storageGet(key) ?? "null"); } catch { return null; }
}

const savedLayout = storageGet(LAYOUT_KEY);
// The old page's gentle centre ("classic" layout) becomes the stick's own feel.
const wasClassic = savedLayout === "classic" || storageGet("sbr.stickFeel") === "classic";
const savedProfiles = loadJson(PROFILES_KEY);
const profiles0: Record<string, Feel> = {};
if (savedProfiles && typeof savedProfiles === "object") {
  for (const [k, v] of Object.entries(savedProfiles)) if (k && k !== DEFAULT_PROFILE) profiles0[k] = cleanFeel(v);
}
const feel0 = loadJson(FEEL_KEY);
const name0 = storageGet(PROFILE_KEY);

export const feel = $state({
  /** In use now (may differ from its profile until saved). */
  value: feel0 ? cleanFeel(feel0)
    : wasClassic ? { ...clone(DEFAULT_FEEL), stick: { dz: 10, em: 50, et: 50, tr: 100, sa: 0 } } : clone(DEFAULT_FEEL),
  name: name0 && (name0 === DEFAULT_PROFILE || name0 in profiles0) ? name0 : DEFAULT_PROFILE,
  profiles: profiles0,
});

export const profileFeel = (name: string): Feel => (name === DEFAULT_PROFILE ? DEFAULT_FEEL : feel.profiles[name] ?? DEFAULT_FEEL);
export const feelChanged = (): boolean => JSON.stringify(feel.value) !== JSON.stringify(profileFeel(feel.name));

function keepFeel(): void {
  storageSet(FEEL_KEY, JSON.stringify(feel.value));
  storageSet(PROFILE_KEY, feel.name);
  storageSet(PROFILES_KEY, JSON.stringify(feel.profiles));
}
export function setFeel(scheme: Layout | "pad", key: keyof SchemeFeel | "gdz", v: number): void {
  if (scheme === "pad") feel.value.gdz = v;
  else feel.value[scheme][key as keyof SchemeFeel] = v;
  keepFeel();
}
export function pickProfile(name: string): void {
  feel.name = name === DEFAULT_PROFILE || name in feel.profiles ? name : DEFAULT_PROFILE;
  feel.value = clone(profileFeel(feel.name));
  keepFeel();
}
/** False if the name can't be used. */
export function saveProfile(name = feel.name): boolean {
  const n = name.trim().slice(0, 30);
  if (!n || n === DEFAULT_PROFILE) return false;
  feel.profiles[n] = clone(feel.value);
  feel.name = n;
  keepFeel();
  log(`Drive profile saved: ${n}`);
  return true;
}
export function deleteProfile(name: string): void {
  if (name === DEFAULT_PROFILE) return;
  delete feel.profiles[name];
  if (feel.name === name) pickProfile(DEFAULT_PROFILE);
  keepFeel();
}

/** Deadzone d (0..1), then |out| = u^(1 + 2·expo) with u = (|v| − d) / (1 − d). */
export function shapeAxis(v: number, d: number, expo: number): number {
  const a = Math.min(1, Math.abs(v));
  if (a <= d) return 0;
  return Math.sign(v) * ((a - d) / (1 - d)) ** (1 + 2 * expo);
}

export const drive = $state({
  layout: (savedLayout === "split" || savedLayout === "tank" ? savedLayout : "stick") as Layout,
  side: (storageGet(SIDE_KEY) === "left" ? "left" : "right") as Side,
  /** Pinned: a phone or handheld on its side keeps the touch controls on every tab. */
  docked: storageGet(DOCK_KEY) === "1",
  /** The stick (or a gamepad's), as held: before the feel. */
  x: 0,
  y: 0,
  /** What is sent: after the feel. */
  out: { x: 0, y: 0 },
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

export const tankMix = (l: number, r: number) => ({ x: (l - r) / 2, y: (l + r) / 2 });
const clamp1 = (v: number) => Math.max(-1, Math.min(1, v));

const touching = () => drive.stickHeld || held.size > 0;

// A test (Log tab) driving by itself. Touch or a gamepad stick takes over:
// the test is told and stops.
let auto: { x: number; y: number; takeover: () => void } | null = null;
export function autoDrive(x: number, y: number, takeover: () => void): void {
  auto = { x, y, takeover };
  drive.x = x;
  drive.y = y;
  sendDrive();
}
export function autoStop(): void {
  if (!auto) return;
  auto = null;
  drive.x = 0;
  drive.y = 0;
  sendDrive();
}
function takeOver(): void {
  const a = auto;
  auto = null;
  a?.takeover();
}

/** Turn and move to send, from what is held, through this scheme's feel. */
function output(): { x: number; y: number } {
  if (auto) return { x: auto.x, y: auto.y };
  const f = feel.value[drive.layout];
  const dz = f.dz / 100, em = f.em / 100, et = f.et / 100, tr = f.tr / 100;
  const t = drive.tracks;
  if (drive.layout === "tank") {
    let l = shapeAxis(t.left, dz, em), r = shapeAxis(t.right, dz, em);
    if (Math.abs(l - r) < f.sa / 100) l = r = (l + r) / 2;  // straight assist
    return tankMix(l, r);
  }
  if (drive.layout === "split") return { x: shapeAxis(t.turn, dz, et) * tr, y: shapeAxis(t.move, dz, em) };
  return { x: shapeAxis(drive.x, dz, et) * tr, y: shapeAxis(drive.y, dz, em) };
}

function sendDrive(): void {
  const o = output();
  drive.out.x = o.x;
  drive.out.y = o.y;
  if (!isOpen()) return;
  const m = new DataView(new ArrayBuffer(5));
  m.setUint8(0, 1);
  m.setInt16(1, Math.round(clamp1(o.x) * 32767), true);
  m.setInt16(3, Math.round(clamp1(o.y) * 32767), true);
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
  takeOver();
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
  takeOver();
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

// ---- Layout, side
export function setLayout(layout: Layout): void {
  releaseAll();  // never change layout with the robot moving
  drive.layout = layout in LAYOUT_HELP ? layout : "stick";
  storageSet(LAYOUT_KEY, drive.layout);
}

/** Pinned or not: the touch controls on every tab (on its side). */
export function setDock(on: boolean): void {
  releaseAll();
  drive.docked = on;
  storageSet(DOCK_KEY, on ? "1" : "0");
}

// ---- Where a finger is on a control, for Drive and the pinned controls alike
/** The stick: x right, y forwards, each -1 to 1, inside the circle. */
export function stickAt(el: HTMLElement, e: PointerEvent): { x: number; y: number } {
  const r = el.getBoundingClientRect();
  let x = (e.clientX - (r.left + r.width / 2)) / (r.width / 2);
  let y = (e.clientY - (r.top + r.height / 2)) / (r.height / 2);
  const mag = Math.hypot(x, y);
  if (mag > 1) { x /= mag; y /= mag; }
  return { x, y: -y };  // up = forward = +1
}
/** A spring-back slider: full travel a little before its ends. */
export function trackAt(el: HTMLElement, e: PointerEvent, across: boolean): number {
  const b = el.getBoundingClientRect();
  return across ? (e.clientX - b.left - b.width / 2) / (b.width * 0.35)
                : (b.top + b.height / 2 - e.clientY) / (b.height * 0.37);
}

/** Held sideways, the single stick goes under the thumb of choice. */
export function setSide(side: Side): void {
  releaseAll();
  drive.side = side;
  storageSet(SIDE_KEY, side);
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

  // The gamepad's own deadzone (stick drift), then the scheme's feel (output()).
  const axis = (i: number) => gp.axes[i] ?? 0;
  const gdz = feel.value.gdz / 100;
  const dead = (v: number) => shapeAxis(v, gdz, 0);
  let moved: number;
  if (drive.layout === "tank") {
    const l = dead(-axis(1)), r = dead(-axis(3));
    moved = Math.max(Math.abs(l), Math.abs(r));
    if (!auto || moved > 0.15) { drive.tracks.left = l; drive.tracks.right = r; }
  } else if (drive.layout === "split") {
    const x = dead(axis(2)), y = dead(-axis(1));
    moved = Math.hypot(x, y);
    if (!auto || moved > 0.15) { drive.tracks.turn = x; drive.tracks.move = y; }
  } else {
    let x = axis(0), y = -axis(1);
    const mag = Math.hypot(x, y);
    const k = mag <= gdz ? 0 : Math.min(1, (mag - gdz) / (1 - gdz)) / mag;  // round deadzone, rescaled
    x *= k;
    y *= k;
    moved = Math.hypot(x, y);
    if (!auto || moved > 0.15) { drive.x = x; drive.y = y; }
  }
  if (auto) {
    if (moved > 0.15) takeOver(); else return;  // the test drives until a stick moves
  }
  sendDrive();
  drive.padReadout = `move ${drive.out.y.toFixed(2)} · turn ${drive.out.x.toFixed(2)}`;
}

let started = false;

/** Once, at start: gamepads and the safety stops. */
export function startDrive(): void {
  if (started) return;
  started = true;
  refreshPads();
  window.addEventListener("gamepadconnected", refreshPads);
  window.addEventListener("gamepaddisconnected", refreshPads);
  // Leaving the page or the tab mid-drag must stop the robot.
  window.addEventListener("blur", releaseAll);
  document.addEventListener("visibilitychange", () => { if (document.hidden) releaseAll(); });
  setInterval(pollPad, GAMEPAD_POLL_MS);
}
