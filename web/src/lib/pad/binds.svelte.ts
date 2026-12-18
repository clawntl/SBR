// Which button or stick does what (actions.ts), and the deadzone and curve of
// each stick axis and trigger, with profiles of them: one set per controller,
// kept on this phone or computer under the name the browser gives it
// (sbr.padmap.<name>).
import { storageGet, storageSet } from "../storage";
import { drive, touch, type Layout } from "../drive.svelte";
import { DEADZONE_MAX, shaped, type Curve } from "../curve";
import { cleanProfiles, clone, DEFAULT_PROFILE, profilesOf, type ProfileSet } from "../profiles";
import { ACTION, AXIS_ACTIONS, BUTTON_ACTIONS, type AxisBind, type ButtonBind } from "./actions";
import { lettersSwapped } from "./handheld";

export const AXES = 4;                 // left stick across, up/down; right stick across, up/down
const TRIGGERS = [6, 7];               // the browser's numbers for L2 and R2
/** The curves: the stick axes, then L2 and R2. Deadzones for stick drift, and
 *  for triggers that don't rest quite at 0. */
const DEFAULT_CURVES: Curve[] = [8, 8, 8, 8, 5, 5].map((dz) => ({ dz, ex: 0 }));
const SCHEMES: Layout[] = ["stick", "split", "tank"];

export interface PadMap {
  press: Record<string, ButtonBind[]>;
  axis: Record<Layout, Record<string, AxisBind | null>>;
  curves: ProfileSet<Curve[]>;
  /** The drawing picked, or "auto". */
  look: string;
  /** The controller's and its buttons' names, as the dialog last showed them, for the Drive tab. */
  name: string;
  names: string[];
}

export function defaultMap(): PadMap {
  const m: PadMap = { press: {}, axis: { stick: {}, split: {}, tank: {} }, curves: { value: clone(DEFAULT_CURVES), name: DEFAULT_PROFILE, profiles: {} }, look: "auto", name: "", names: [] };
  for (const a of BUTTON_ACTIONS) m.press[a.id] = a.def.map((d) => ({ ...d }));
  for (const a of AXIS_ACTIONS) for (const s of SCHEMES) if (a.def[s]) m.axis[s][a.id] = { ...a.def[s] };
  return m;
}

const isIndex = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) < 64;
const obj = (v: unknown) => (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
function cleanAxis(v: unknown): AxisBind | null {
  const o = obj(v), inv = o.inv === true;
  if (isIndex(o.a) && o.a < AXES) return { a: o.a, inv };
  return isIndex(o.p) && isIndex(o.n) ? { p: o.p, n: o.n, inv } : null;
}

function cleanCurves(v: unknown): Curve[] {
  const list = Array.isArray(v) ? v : [];
  const pct = (x: unknown, hi: number, def: number) => (typeof x === "number" && Number.isFinite(x) ? Math.max(0, Math.min(hi, Math.round(x))) : def);
  return DEFAULT_CURVES.map((d, i) => ({ dz: pct(obj(list[i]).dz, DEADZONE_MAX, d.dz), ex: pct(obj(list[i]).ex, 100, d.ex) }));
}

/** A saved set, checked. An action added since it was saved gets its default,
 *  less any button already in use. */
export function cleanMap(raw: unknown): PadMap {
  const r = obj(raw), m = defaultMap();
  const press = obj(r.press), axis = obj(r.axis), curves = obj(r.curves);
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
  m.curves.value = cleanCurves(curves.value);
  m.curves.profiles = cleanProfiles(curves.profiles, cleanCurves);
  if (typeof curves.name === "string" && curves.name in m.curves.profiles) m.curves.name = curves.name;
  if (typeof r.look === "string") m.look = r.look;
  if (typeof r.name === "string") m.name = r.name;
  if (Array.isArray(r.names)) m.names = r.names.filter((n) => typeof n === "string");
  return m;
}

/** A set saved up to 0.9.11: the sticks' deadzones alone, with the expo of the
 *  drive settings, and a Retroid's face buttons by letter. */
function fromBefore(raw: unknown, id: string): unknown {
  const r = obj(raw);
  if (!raw || r.curves) return raw;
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

export const binds = $state({
  /** The controller these are for (the browser's name for it). */
  id: "",
  map: defaultMap(),
});
const KEY = (id: string) => `sbr.padmap.${id}`;

export function useController(id: string): void {
  if (id === binds.id) return;
  let raw: unknown = null;
  try { raw = JSON.parse(storageGet(KEY(id)) ?? "null"); } catch { /* the defaults */ }
  binds.id = id;
  binds.map = cleanMap(fromBefore(raw, id));
}
export function saveBinds(): void {
  if (binds.id) storageSet(KEY(binds.id), JSON.stringify(binds.map));
}
/** A controller's name as the dialog last showed it, "" if it hasn't. */
export function savedName(id: string): string {
  if (id === binds.id) return binds.map.name;
  try { return String(obj(JSON.parse(storageGet(KEY(id)) ?? "null")).name ?? ""); } catch { return ""; }
}
/** This controller's curve profiles. */
export const curveProfiles = profilesOf(() => binds.map.curves, DEFAULT_CURVES, saveBinds);
/** Which curves a stick (0, 1) or a trigger (2, 3) has. */
export const curvesOf = (part: number): number[] => (part < 2 ? [2 * part, 2 * part + 1] : [part + 2]);
export function setCurves(part: number, curves: Curve[]): void {
  curvesOf(part).forEach((i, k) => (binds.map.curves.value[i] = { ...curves[k] }));
  saveBinds();
}
/** The buttons as they were. A stick action on one of those gets its own back. */
export function resetButtons(): void {
  const m = defaultMap();
  binds.map.press = m.press;
  const used = new Set(Object.values(m.press).flat().map((d) => d.b));
  for (const s of SCHEMES) for (const [id, d] of Object.entries(binds.map.axis[s])) if (d && "p" in d && (used.has(d.p) || used.has(d.n))) binds.map.axis[s][id] = m.axis[s][id];
  saveBinds();
}
/** What the sticks drive as it was, with the default curves; saved profiles stay. */
export function resetAxes(): void {
  binds.map.axis = defaultMap().axis;
  curveProfiles.pick(DEFAULT_PROFILE);
}

// ---- Changing them
/** What was said about a change: shown in the dialog. */
export interface Said { text: string; warn: boolean }
const label = (id: string) => ACTION[id]?.label ?? id;

/** Takes button b from whatever else has it. "" if nothing did; null (nothing
 *  changed) if an action would lose the last button it must keep. */
function claim(b: number, forId: string, scheme: Layout | null, name: string): Said | "" | null {
  const { press, axis } = binds.map;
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
  const owner = Object.entries(binds.map.press).find(([, l]) => l.length === 1 && l[0].b === b)?.[0] ?? "";
  return { text: `${name} is ${label(owner)}'s only button. Give it another one first.`, warn: true };
}

/** Button b for this action, in place of its k-th one (-1: as well). */
export function bindButton(id: string, k: number, b: number, name: string): Said | null {
  const list = binds.map.press[id];
  if (list.some((d) => d.b === b)) return null;
  const c = claim(b, id, null, name);
  if (c === null) return refused(b, name);
  if (k >= 0) list[k] = { b }; else list.push({ b });
  saveBinds();
  return c || null;
}
export function unbindButton(id: string, k: number): void {
  const a = ACTION[id], list = binds.map.press[id];
  if (a && a.kind !== "axis" && a.keepOne && list.length === 1) return;
  list.splice(k, 1);
  saveBinds();
}
export function bindStick(scheme: Layout, id: string, a: number, name: string): Said | null {
  const row = binds.map.axis[scheme], from: string[] = [];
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
  binds.map.axis[scheme][id] = { p, n };
  saveBinds();
  return said.length ? { text: said.map((s) => s.text).join(" "), warn: false } : null;
}
export function toggleInvert(scheme: Layout, id: string): void {
  const d = binds.map.axis[scheme][id];
  if (d) { d.inv = !d.inv; saveBinds(); }
}

// ---- Reading a controller through them
/** A controller's buttons (0 to 1, and whether they count as pressed: a
 *  trigger does well before half way) and stick axes (-1 to 1), as they are. */
export interface PadState { b: number[]; on: boolean[]; a: number[] }
export const NO_STATE: PadState = { b: [], on: [], a: [] };
export function readPad(gp: Gamepad): PadState {
  const { buttons } = gp, list = lettersSwapped(gp.id) ? buttons.map((x, i) => (i < 4 ? buttons[i ^ 1] ?? x : x)) : buttons;
  return { b: list.map((x) => x.value || Number(x.pressed)), on: list.map((x) => x.pressed || x.value > 0.5), a: [...gp.axes] };
}
/** A stick's (0, 1) across and up, or a trigger's (2, 3) pull, as it is. */
export const partOf = (part: number, s: PadState): number[] =>
  part < 2 ? [s.a[2 * part] ?? 0, -(s.a[2 * part + 1] ?? 0)] : [s.b[TRIGGERS[part - 2]] ?? 0];

/** A button of a pair: a trigger goes through its curve. */
function pulled(b: number, s: PadState): number {
  const t = TRIGGERS.indexOf(b), v = s.b[b] ?? 0;
  return t < 0 ? v : shaped(v, binds.map.curves.value[AXES + t]);
}
/** An axis action's value, -1 to 1, through the deadzones and curves. */
export function axisValue(scheme: Layout, id: string, s: PadState): number {
  const d = binds.map.axis[scheme][id];
  if (!d) return 0;
  const v = "a" in d
    ? shaped(s.a[d.a] ?? 0, binds.map.curves.value[d.a]) * (d.a % 2 ? -1 : 1)  // up is negative
    : pulled(d.p, s) - pulled(d.n, s);
  return d.inv ? -v : v;
}
