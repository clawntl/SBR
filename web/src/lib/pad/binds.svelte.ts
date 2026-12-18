// Which button or stick does what (actions.ts), and each stick axis's
// deadzone: one set per controller, kept on this phone or computer under the
// name the browser gives it (sbr.padmap.<name>).
import { storageGet, storageSet } from "../storage";
import { shapeAxis, type Layout } from "../drive.svelte";
import { ACTION, AXIS_ACTIONS, BUTTON_ACTIONS, type AxisBind, type ButtonBind } from "./actions";

export const AXES = 4;                 // left stick across, up/down; right stick across, up/down
export const DEADZONE_MAX = 30;
const DEADZONE = 8;                    // percent: stick drift
const PAIR_DEADZONE = 0.05;            // triggers that don't rest quite at 0
const SCHEMES: Layout[] = ["stick", "split", "tank"];

export interface PadMap {
  press: Record<string, ButtonBind[]>;
  axis: Record<Layout, Record<string, AxisBind | null>>;
  /** Percent, per stick axis. Only the gamepad's: the touch deadzone is the scheme's. */
  dz: number[];
  /** The drawing picked, or "auto". */
  look: string;
  /** The buttons' names on the drawing last shown, for the Drive tab. */
  names: string[];
}

export function defaultMap(): PadMap {
  const m: PadMap = { press: {}, axis: { stick: {}, split: {}, tank: {} }, dz: Array(AXES).fill(DEADZONE), look: "auto", names: [] };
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

/** A saved set, checked. An action added since it was saved gets its default,
 *  less any button already in use. */
export function cleanMap(raw: unknown): PadMap {
  const r = obj(raw), m = defaultMap();
  const press = obj(r.press), axis = obj(r.axis), dz = Array.isArray(r.dz) ? r.dz : [];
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
  m.dz = m.dz.map((d, i) => (typeof dz[i] === "number" && Number.isFinite(dz[i]) ? Math.max(0, Math.min(DEADZONE_MAX, Math.round(dz[i]))) : d));
  if (typeof r.look === "string") m.look = r.look;
  if (Array.isArray(r.names)) m.names = r.names.filter((n) => typeof n === "string");
  return m;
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
  binds.map = cleanMap(raw);
}
export function saveBinds(): void {
  if (binds.id) storageSet(KEY(binds.id), JSON.stringify(binds.map));
}
/** Buttons, sticks and deadzones as they were; the drawing stays. */
export function resetBinds(): void {
  const { look, names } = binds.map;
  binds.map = { ...defaultMap(), look, names };
  saveBinds();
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
export function setDeadzone(axis: number, v: number): void {
  binds.map.dz[axis] = v;
  saveBinds();
}

// ---- Reading a controller through them
/** A controller's buttons (0 to 1) and stick axes (-1 to 1), as they are. */
export interface PadState { b: number[]; a: number[] }
export const readPad = (gp: Gamepad): PadState => ({ b: gp.buttons.map((x) => (x.pressed ? Math.max(x.value, 0.51) : x.value)), a: [...gp.axes] });

/** An axis action's value, -1 to 1: each stick axis past its own deadzone, the rest of its travel 0 to 1. */
export function axisValue(scheme: Layout, id: string, s: PadState): number {
  const d = binds.map.axis[scheme][id];
  if (!d) return 0;
  const v = "a" in d
    ? shapeAxis(s.a[d.a] ?? 0, binds.map.dz[d.a] / 100, 0) * (d.a % 2 ? -1 : 1)  // up is negative
    : shapeAxis((s.b[d.p] ?? 0) - (s.b[d.n] ?? 0), PAIR_DEADZONE, 0);
  return d.inv ? -v : v;
}

/** What the buttons do, for the Drive tab. */
export function padSummary(): string {
  const { press, names } = binds.map;
  const has = (id: string) => press[id].map((d) => d.b);
  const say = (id: string, one: string, many: string) => {
    const l = has(id);
    if (!l.length) return "";
    if (l.length === 4 && l.every((b) => b < 4)) return `Face buttons ${many}`;
    return `${l.map((b) => names[b] ?? (b === 9 ? "Start" : `button ${b}`)).join(" ")} ${l.length > 1 ? many : one}`;
  };
  return [say("pause", "pauses", "pause"), say("resume", "resumes", "resume")].filter(Boolean).join(" · ");
}
