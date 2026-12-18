// What a controller does: which button or stick does what (actions.ts), and the
// deadzone and curve of each stick axis and trigger. All of it is one setup,
// with named profiles, per controller, kept on this phone or computer under
// the name the browser gives it (sbr.padmap.<name>).
import { storageGet, storageSet } from "../storage";
import { drive, touch, type Layout } from "../drive.svelte";
import { cleanPoints, DEADZONE_MAX, shaped, type Curve } from "../curve";
import { cleanProfiles, clone, DEFAULT_PROFILE, profilesOf, type ProfileSet } from "../profiles";
import { ACTION, AXIS_ACTIONS, BUTTON_ACTIONS, type AxisBind, type ButtonBind } from "./actions";
import { lettersSwapped } from "./handheld";

export const AXES = 4;                 // left stick across, up/down; right stick across, up/down
const TRIGGERS = [6, 7];               // the browser's numbers for L2 and R2
/** The curves: the stick axes, then L2 and R2. Deadzones for stick drift, and
 *  for triggers that don't rest quite at 0. */
const DEFAULT_CURVES: Curve[] = [8, 8, 8, 8, 5, 5].map((dz) => ({ dz, ex: 0 }));
const SCHEMES: Layout[] = ["stick", "split", "tank"];

export interface Setup {
  press: Record<string, ButtonBind[]>;
  axis: Record<Layout, Record<string, AxisBind | null>>;
  curves: Curve[];
}
export interface PadMap {
  setup: ProfileSet<Setup>;
  /** The drawing picked, or "auto". */
  look: string;
  /** The controller's and its buttons' names, as the dialog last showed them, for the Drive tab. */
  name: string;
  names: string[];
}

function defaultSetup(): Setup {
  const m: Setup = { press: {}, axis: { stick: {}, split: {}, tank: {} }, curves: clone(DEFAULT_CURVES) };
  for (const a of BUTTON_ACTIONS) m.press[a.id] = a.def.map((d) => ({ ...d }));
  for (const a of AXIS_ACTIONS) for (const s of SCHEMES) if (a.def[s]) m.axis[s][a.id] = { ...a.def[s] };
  return m;
}

const isIndex = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) < 64;
const obj = (v: unknown) => (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
function cleanAxis(v: unknown): AxisBind | null {
  const o = obj(v), inv = o.inv === true ? { inv: true } : {};
  if (isIndex(o.a) && o.a < AXES) return { a: o.a, ...inv };
  return isIndex(o.p) && isIndex(o.n) ? { p: o.p, n: o.n, ...inv } : null;
}
function cleanCurves(v: unknown): Curve[] {
  const list = Array.isArray(v) ? v : [];
  const pct = (x: unknown, hi: number, def: number) => (typeof x === "number" && Number.isFinite(x) ? Math.max(0, Math.min(hi, Math.round(x))) : def);
  return DEFAULT_CURVES.map((d, i) => {
    const o = obj(list[i]), pts = cleanPoints(o.pts);
    return { dz: pct(o.dz, DEADZONE_MAX, d.dz), ex: pct(o.ex, 100, d.ex), ...(pts ? { adv: o.adv === true, pts } : {}) };
  });
}

/** A saved setup, checked. An action added since it was saved gets its default,
 *  less any button already in use. */
function cleanSetup(raw: unknown): Setup {
  const r = obj(raw), m = defaultSetup(), press = obj(r.press), axis = obj(r.axis);
  const used = new Set<number>();
  const saved = BUTTON_ACTIONS.filter((a) => Array.isArray(press[a.id]));
  for (const a of saved) {
    const list = (press[a.id] as unknown[]).map((d) => obj(d).b).filter(isIndex).filter((b) => !used.has(b));
    if (list.length || !a.keepOne) m.press[a.id] = [...new Set(list)].map((b) => ({ b }));
    m.press[a.id].forEach((d) => used.add(d.b));
  }
  for (const s of SCHEMES) {
    const from = obj(axis[s]);
    for (const id of Object.keys(m.axis[s])) if (id in from) m.axis[s][id] = cleanAxis(from[id]);
    for (const d of Object.values(m.axis[s])) if (d && "p" in d) { used.add(d.p); used.add(d.n); }
  }
  if (saved.length) for (const a of BUTTON_ACTIONS) if (!saved.includes(a) && !a.keepOne) m.press[a.id] = m.press[a.id].filter((d) => !used.has(d.b));
  m.curves = cleanCurves(r.curves);
  return m;
}
function cleanMap(raw: unknown): PadMap {
  const r = obj(raw), s = obj(r.setup), profiles = cleanProfiles(s.profiles, cleanSetup);
  return {
    setup: { value: cleanSetup(s.value), name: typeof s.name === "string" && s.name in profiles ? s.name : DEFAULT_PROFILE, profiles },
    look: typeof r.look === "string" ? r.look : "auto",
    name: typeof r.name === "string" ? r.name : "",
    names: Array.isArray(r.names) ? r.names.filter((n) => typeof n === "string") : [],
  };
}

/** Up to 0.9.11: the sticks' deadzones alone, with the expo of the drive
 *  settings, and a Retroid's face buttons by letter. */
function from0911(r: Record<string, unknown>, id: string): Record<string, unknown> {
  const value: Partial<Curve>[] = (Array.isArray(r.dz) ? r.dz : []).slice(0, AXES).map((dz) => ({ dz }));
  const f = touch.value[drive.layout];
  for (const [action, d] of Object.entries(obj(obj(r.axis)[drive.layout]))) {
    const a = obj(d).a;
    if (isIndex(a) && value[a]) value[a].ex = action === "turn" ? f.et : f.em;
  }
  if (lettersSwapped(id)) {
    const place = (o: Record<string, unknown>) => { for (const k of ["b", "p", "n"]) if (isIndex(o[k]) && (o[k] as number) < 4) o[k] = (o[k] as number) ^ 1; };
    for (const list of Object.values(obj(r.press))) if (Array.isArray(list)) list.forEach((d) => place(obj(d)));
    for (const scheme of Object.values(obj(r.axis))) for (const d of Object.values(obj(scheme))) place(obj(d));
  }
  return { ...r, curves: { value } };
}
/** 0.9.12: the profiles had only the curves. */
function from0912(r: Record<string, unknown>): Record<string, unknown> {
  const { press, axis } = r, c = obj(r.curves);
  const whole = (curves: unknown) => ({ press, axis, curves });
  return { ...r, setup: { value: whole(c.value), name: c.name, profiles: Object.fromEntries(Object.entries(obj(c.profiles)).map(([k, v]) => [k, whole(v)])) } };
}
function upToDate(raw: unknown, id: string): unknown {
  const r = obj(raw);
  if (!raw || r.setup) return raw;
  return from0912(r.curves ? r : from0911(r, id));
}

export const binds = $state({
  /** The controller these are for (the browser's name for it). */
  id: "",
  map: cleanMap(null),
});
/** What this controller does now. */
export const setup = (): Setup => binds.map.setup.value;
const KEY = (id: string) => `sbr.padmap.${id}`;

export function useController(id: string): void {
  if (id === binds.id) return;
  let raw: unknown = null;
  try { raw = JSON.parse(storageGet(KEY(id)) ?? "null"); } catch { /* the defaults */ }
  binds.id = id;
  binds.map = cleanMap(upToDate(raw, id));
}
export function saveBinds(): void {
  if (binds.id) storageSet(KEY(binds.id), JSON.stringify(binds.map));
}
/** This controller's profiles. */
export const padProfiles = profilesOf(() => binds.map.setup, defaultSetup(), saveBinds);
/** A controller's name as the dialog last showed it, "" if it hasn't. */
export function savedName(id: string): string {
  if (id === binds.id) return binds.map.name;
  try { return String(obj(JSON.parse(storageGet(KEY(id)) ?? "null")).name ?? ""); } catch { return ""; }
}
/** The curve of a stick axis (0 to 3) or a trigger (4, 5). */
export function setCurve(i: number, c: Curve): void {
  setup().curves[i] = c;
  saveBinds();
}

// ---- Changing them
/** What was said about a change: shown in the dialog. */
export interface Said { text: string; warn: boolean }
const label = (id: string) => ACTION[id]?.label ?? id;

/** Takes button b from whatever else has it. "" if nothing did; null (nothing
 *  changed) if an action would lose the last button it must keep. */
function claim(b: number, forId: string, scheme: Layout | null, name: string): Said | "" | null {
  const { press, axis } = setup();
  for (const [id, list] of Object.entries(press)) {
    const a = ACTION[id];
    if (id !== forId && a && a.kind !== "axis" && a.keepOne && list.length === 1 && list[0].b === b) return null;
  }
  const from = new Set<string>();
  for (const [id, list] of Object.entries(press)) {
    const k = id === forId ? -1 : list.findIndex((d) => d.b === b);
    if (k >= 0) { list.splice(k, 1); from.add(label(id)); }
  }
  for (const s of SCHEMES) {
    for (const [id, d] of Object.entries(axis[s])) {
      if (d && "p" in d && (d.p === b || d.n === b) && !(id === forId && s === scheme)) { axis[s][id] = null; from.add(label(id)); }
    }
  }
  return from.size ? { text: `${name} moved from ${[...from].join(", ")}.`, warn: false } : "";
}
function refused(b: number, name: string): Said {
  const owner = Object.entries(setup().press).find(([, l]) => l.length === 1 && l[0].b === b)?.[0] ?? "";
  return { text: `${name} is ${label(owner)}'s only button. Give it another one first.`, warn: true };
}

/** Button b for this action, in place of its k-th one (-1: as well). */
export function bindButton(id: string, k: number, b: number, name: string): Said | null {
  const list = setup().press[id];
  if (list.some((d) => d.b === b)) return null;
  const c = claim(b, id, null, name);
  if (c === null) return refused(b, name);
  if (k >= 0) list[k] = { b }; else list.push({ b });
  saveBinds();
  return c || null;
}
export function unbindButton(id: string, k: number): void {
  const a = ACTION[id], list = setup().press[id];
  if (a && a.kind !== "axis" && a.keepOne && list.length === 1) return;
  list.splice(k, 1);
  saveBinds();
}
export function bindStick(scheme: Layout, id: string, a: number, name: string): Said | null {
  const row = setup().axis[scheme], from: string[] = [];
  for (const [other, d] of Object.entries(row)) if (other !== id && d && "a" in d && d.a === a) { row[other] = null; from.push(label(other)); }
  row[id] = { a };
  saveBinds();
  return from.length ? { text: `${name} moved from ${from.join(", ")}.`, warn: false } : null;
}
export function bindPair(scheme: Layout, id: string, p: number, n: number, names: [string, string]): Said | null {
  const said: Said[] = [];
  for (const [b, name] of [[p, names[0]], [n, names[1]]] as [number, string][]) {
    const c = claim(b, id, scheme, name);
    if (c === null) return refused(b, name);
    if (c) said.push(c);
  }
  setup().axis[scheme][id] = { p, n };
  saveBinds();
  return said.length ? { text: said.map((s) => s.text).join(" "), warn: false } : null;
}
export function toggleInvert(scheme: Layout, id: string): void {
  const d = setup().axis[scheme][id];
  if (!d) return;
  if (d.inv) delete d.inv; else d.inv = true;
  saveBinds();
}

// ---- Reading a controller through them
/** A controller's buttons (0 to 1, and whether they count as pressed: a
 *  trigger does well before half way) and stick axes (-1 to 1), as they are. */
export interface PadState { b: number[]; on: boolean[]; a: number[] }
export const NO_STATE: PadState = { b: [], on: [], a: [] };

/** A handheld set to report its triggers as both digital and analog (a Retroid
 *  setting) sends the digital press first: all the way in for up to 0.15 s, then
 *  how far it really is (measured in Firefox, 2026-12-18). So a jump from
 *  nothing to all the way waits this long for the real value. One that never
 *  gives part-way values is a plain button, and doesn't wait again. */
const SETTLE = 250;  // ms
interface Pull { id: string; raw: number; since: number; kind: "" | "analog" | "button" }
const pulls: Pull[] = TRIGGERS.map(() => ({ id: "", raw: 0, since: 0, kind: "" }));
function settled(t: number, id: string, v: number): number {
  let p = pulls[t];
  const now = performance.now();
  if (p.id !== id) p = pulls[t] = { id, raw: 0, since: 0, kind: "" };
  if (v > 0 && v < 1) { p.kind = "analog"; p.since = 0; }
  else if (v === 0) {
    if (p.since && !p.kind && now - p.since >= SETTLE) p.kind = "button";
    p.since = 0;
  } else if (p.raw === 0 && p.kind !== "button") p.since = now;
  p.raw = v;
  return p.since && now - p.since < SETTLE ? 0 : v;
}
export function readPad(gp: Gamepad): PadState {
  const { buttons } = gp, list = lettersSwapped(gp.id) ? buttons.map((x, i) => (i < 4 ? buttons[i ^ 1] ?? x : x)) : buttons;
  const pull = (v: number, i: number) => (TRIGGERS.includes(i) ? settled(TRIGGERS.indexOf(i), gp.id, v) : v);
  return { b: list.map((x, i) => pull(x.value || Number(x.pressed), i)), on: list.map((x) => x.pressed || x.value > 0.5), a: [...gp.axes] };
}
/** A stick axis (0 to 3; up is positive) or a trigger's pull (4, 5), as it is. */
export const inputAt = (i: number, s: PadState): number =>
  i < AXES ? (s.a[i] ?? 0) * (i % 2 ? -1 : 1) : s.b[TRIGGERS[i - AXES]] ?? 0;
/** A button of a pair: a trigger goes through its curve. */
function pulled(b: number, s: PadState): number {
  const t = TRIGGERS.indexOf(b), v = s.b[b] ?? 0;
  return t < 0 ? v : shaped(v, setup().curves[AXES + t]);
}
/** An axis action's value, -1 to 1, through the deadzones and curves. */
export function axisValue(scheme: Layout, id: string, s: PadState): number {
  const d = setup().axis[scheme][id];
  if (!d) return 0;
  const v = "a" in d
    ? shaped(s.a[d.a] ?? 0, setup().curves[d.a]) * (d.a % 2 ? -1 : 1)  // up is negative
    : pulled(d.p, s) - pulled(d.n, s);
  return d.inv ? -v : v;
}
