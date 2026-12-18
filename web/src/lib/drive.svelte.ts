// Driving: the touch stick, the spring-back sliders and a gamepad
// (pad/input.svelte.ts), all ending up as turn (x, right positive) and move (y, forward positive) in -1..1, sent
// as the 5-byte binary frame (0x01, int16 x, int16 y, little-endian, 32767 =
// full). The firmware stops the robot if it hears nothing for 350 ms, so a held
// input is re-sent every 100 ms; letting go, leaving the page or losing the
// connection stops it.
//
// Touch has its own feel for each scheme (layout): a deadzone, then an expo
// curve on move and on turn, with profiles that keep a whole set under a name.
// A gamepad's sticks and triggers have their own, per controller
// (pad/binds.svelte.ts). Shared by both: a share of the robot's turn rate, or
// tank's straight assist. All kept on this phone or computer.
import { isOpen, send, sendBinary } from "./robot.svelte";
import { storageGet, storageSet } from "./storage";
import { shapeAxis } from "./curve";
import { cleanProfiles, clone, DEFAULT_PROFILE, profilesOf, type ProfileSet } from "./profiles";

export type Layout = "stick" | "split" | "tank";
export type TrackName = "move" | "turn" | "left" | "right";
export type Side = "left" | "right";

export const LAYOUT_HELP: Record<Layout, string> = {
  stick: "One stick: up/down moves, left/right turns. Gamepad: left stick.",
  split: "Two sliders: left moves, right turns. They spring back to the middle when you let go. Gamepad: left stick up/down moves, right stick left/right turns.",
  tank: "One slider per wheel: both up drives forwards, one up and one down spins on the spot. Gamepad: left and right stick up/down.",
};

/** Touch, percent. dz: deadzone (centre band); em, et: move and turn expo (50 = squared). */
export interface SchemeFeel { dz: number; em: number; et: number }
export type Feel = Record<Layout, SchemeFeel>;
/** Touch and gamepads, percent. tr: share of the robot's turn rate; sa: tank's straight assist. */
export interface Shared { tr: number; sa: number }
const NEUTRAL: SchemeFeel = { dz: 0, em: 0, et: 0 };
const DEFAULT_FEEL: Feel = { stick: { ...NEUTRAL }, split: { ...NEUTRAL }, tank: { ...NEUTRAL } };

const LAYOUT_KEY = "sbr.driveLayout";
const SIDE_KEY = "sbr.stickSide";
const DOCK_KEY = "sbr.dock";
const FEEL_KEY = "sbr.driveFeel", PROFILE_KEY = "sbr.driveProfile", PROFILES_KEY = "sbr.driveProfiles", SHARED_KEY = "sbr.driveShared";
const KEEPALIVE_MS = 100;

const clampPct = (v: unknown, lo: number, hi: number, def: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : def;
/** Something for each scheme, from storage, checked, with anything missing at its default. */
function perScheme<T>(raw: unknown, make: (s: Record<string, unknown>) => T): Record<Layout, T> {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const scheme = (k: Layout) => make((r[k] && typeof r[k] === "object" ? r[k] : {}) as Record<string, unknown>);
  return { stick: scheme("stick"), split: scheme("split"), tank: scheme("tank") };
}
const cleanFeel = (raw: unknown): Feel =>
  perScheme(raw, (s) => ({ dz: clampPct(s.dz, 0, 30, 0), em: clampPct(s.em, 0, 100, 0), et: clampPct(s.et, 0, 100, 0) }));
const cleanShared = (raw: unknown): Record<Layout, Shared> =>
  perScheme(raw, (s) => ({ tr: clampPct(s.tr, 20, 100, 100), sa: clampPct(s.sa, 0, 20, 0) }));
function loadJson(key: string): unknown {
  try { return JSON.parse(storageGet(key) ?? "null"); } catch { return null; }
}

const savedLayout = storageGet(LAYOUT_KEY);
// The old page's gentle centre ("classic" layout) becomes the stick's own feel.
const wasClassic = savedLayout === "classic" || storageGet("sbr.stickFeel") === "classic";
const feel0 = loadJson(FEEL_KEY);
const profiles0 = cleanProfiles(loadJson(PROFILES_KEY), cleanFeel);
const name0 = storageGet(PROFILE_KEY);

export const touch = $state<ProfileSet<Feel>>({
  value: feel0 ? cleanFeel(feel0) : wasClassic ? { ...clone(DEFAULT_FEEL), stick: { dz: 10, em: 50, et: 50 } } : clone(DEFAULT_FEEL),
  name: name0 && name0 in profiles0 ? name0 : DEFAULT_PROFILE,
  profiles: profiles0,
});
// Up to 0.9.11 they were kept with the feel.
export const shared = $state(cleanShared(loadJson(SHARED_KEY) ?? feel0));

function keepTouch(): void {
  storageSet(FEEL_KEY, JSON.stringify(touch.value));
  storageSet(PROFILE_KEY, touch.name);
  storageSet(PROFILES_KEY, JSON.stringify(touch.profiles));
  storageSet(SHARED_KEY, JSON.stringify(shared));
}
export const touchProfiles = profilesOf(() => touch, DEFAULT_FEEL, keepTouch);
export function setFeel(scheme: Layout, key: keyof SchemeFeel, v: number): void {
  touch.value[scheme][key] = v;
  keepTouch();
}
export function setShared(scheme: Layout, key: keyof Shared, v: number): void {
  shared[scheme][key] = v;
  keepTouch();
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
  /** The dialog has closed, but the sticks have to be let go before they drive. */
  padWait: false,
  padNote: "",
});

const held = new Set<TrackName>();
let timer: ReturnType<typeof setInterval> | null = null;

export const tankMix = (l: number, r: number) => ({ x: (l - r) / 2, y: (l + r) / 2 });
const clamp1 = (v: number) => Math.max(-1, Math.min(1, v));

export const touching = () => drive.stickHeld || held.size > 0;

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

/** Turn and move to send, from what is held. Touch goes through its feel; a
 *  gamepad's sticks come with theirs done. */
function output(): { x: number; y: number } {
  if (auto) return { x: auto.x, y: auto.y };
  const f = touch.value[drive.layout], own = drive.padActive && !touching();
  const feel = (v: number, expo: number) => (own ? v : shapeAxis(v, f.dz / 100, expo / 100));
  const t = drive.tracks, { tr, sa } = shared[drive.layout];
  if (drive.layout === "tank") {
    let l = feel(t.left, f.em), r = feel(t.right, f.em);
    if (Math.abs(l - r) < sa / 100) l = r = (l + r) / 2;  // straight assist
    return tankMix(l, r);
  }
  if (drive.layout === "split") return { x: feel(t.turn, f.et) * tr / 100, y: feel(t.move, f.em) };
  return { x: feel(drive.x, f.et) * tr / 100, y: feel(drive.y, f.em) };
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

// ---- A gamepad's sticks and triggers (pad/input.svelte.ts), through their own deadzones and curves
const TAKEOVER = 0.15;           // a stick moved this far takes over from a test

/** What the gamepad's bindings give for this layout, each -1 to 1. */
export function padDrive(v: Partial<Record<TrackName, number>>): void {
  if (touching()) return;  // a finger on the screen wins
  if (auto) {
    if (Math.max(...Object.values(v).map(Math.abs)) <= TAKEOVER) return;  // the test drives until a stick moves
    takeOver();
  }
  if (drive.layout === "stick") {
    drive.x = v.turn ?? 0;
    drive.y = v.move ?? 0;
  } else {
    for (const [name, x] of Object.entries(v) as [TrackName, number][]) drive.tracks[name] = x;
  }
  sendDrive();
}

/** The gamepad no longer drives: back to the middle. */
export function padRelease(): void {
  for (const n of Object.keys(drive.tracks) as TrackName[]) if (!held.has(n)) drive.tracks[n] = 0;
  if (touching()) return;
  drive.x = 0;
  drive.y = 0;
  sendDrive();
}

let started = false;

/** Once, at start: the safety stops. */
export function startDrive(): void {
  if (started) return;
  started = true;
  // Leaving the page or the tab mid-drag must stop the robot.
  window.addEventListener("blur", releaseAll);
  document.addEventListener("visibilitychange", () => { if (document.hidden) releaseAll(); });
}
