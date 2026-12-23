// The robot's settings (Tune tab): the list comes from the firmware's "schema"
// message, the values, slider limits and tune profiles from "settings".
// Changes apply at once on the robot and are kept only after Save.
//
// Tune profiles (spec §8.1; user, 2026-12-22) are kept on the robot: named
// sets of every setting. Switching applies at once, even while it balances
// (the firmware blends the gains in over 0.5 s). Default profiles (Normal,
// Safe) can't be saved over, renamed or deleted unless developer mode is on.
import type { Param, ProfileInfo, ProfileValues, SettingsMsg, SpeedCurve } from "./types";
import { on, send } from "./robot.svelte";
import { log } from "./log.svelte";
import { dev } from "./dev.svelte";
import { storageGet, storageSet } from "./storage";
import { decimals, downloadText, stamp } from "./format";
import { cleanPoints, shaped } from "./curve";

export interface Setting extends Param {
  /** The firmware's defaults for the slider limits. */
  defMin: number; defMax: number;
  name: string; unit: string; dp: number;
}

export const settings = $state({
  list: [] as Setting[],
  values: {} as Record<string, number>,
  /** The speed curve in use (null from firmware before 0.14.0). */
  curve: null as SpeedCurve | null,
  dirty: false,
  /** The values as saved on the robot, once known (seen with dirty = false). */
  saved: null as Record<string, number> | null,
  savedLimits: null as Record<string, [number, number]> | null,
  savedCurve: null as SpeedCurve | null,
  /** The tune profile in use, and all of them ("" and [] from firmware before 0.9.15). */
  profile: "",
  profiles: [] as ProfileInfo[],
  /** The settings greyed out against accidental changes (kept on this phone or computer). */
  locked: storageGet("sbr.tuneLock") === "1",
});

/** The setting under a finger or in an input box ("curve": the speed curve). */
export const editing = { key: "" };

/** "Tilt gain (A/rad)" -> name "Tilt gain", unit "A/rad". */
function splitLabel(label: string): { name: string; unit: string } {
  const m = label.match(/^(.*?)\s*\(([^)]*)\)\s*$/);
  return m ? { name: m[1], unit: m[2].replace("deg", "°").replace("^2", "²") } : { name: label, unit: "" };
}

on("schema", (m) => {
  const params = m.params as Param[];
  const keys = params.map((p) => p.key).join();
  if (keys === settings.list.map((p) => p.key).join()) return;  // same list (reconnect)
  const list = params.map((p) => ({ ...p, defMin: p.min, defMax: p.max, ...splitLabel(p.label), dp: decimals(p.step) }));
  // Braking belongs under Acceleration; the firmware has to keep it last (ProfileList.h).
  const brake = list.findIndex((p) => p.key === "brake"), accel = list.findIndex((p) => p.key === "accel");
  if (accel >= 0 && brake > accel) list.splice(accel + 1, 0, ...list.splice(brake, 1));
  settings.list = list;
});

on("settings", (raw) => {
  const m = raw as unknown as SettingsMsg;
  for (const [key, [min, max]] of Object.entries(m.limits ?? {})) {
    const p = settings.list.find((q) => q.key === key);
    if (p) { p.min = min; p.max = max; }
  }
  // Not the one being dragged: its echo lags behind the finger.
  const keep = editing.key && editing.key in settings.values ? { [editing.key]: settings.values[editing.key] } : {};
  settings.values = { ...settings.values, ...m.values, ...keep };
  if (editing.key !== "curve" && !curveTimer) settings.curve = m.curve ?? null;
  settings.dirty = m.dirty;
  if (m.profiles) {
    // Another profile: what is saved is that one's, so not known until it is seen clean.
    if (m.profile !== settings.profile) { settings.saved = null; settings.savedLimits = null; settings.savedCurve = null; }
    settings.profile = m.profile ?? "";
    settings.profiles = m.profiles;
  }
  if (!m.dirty) {
    settings.saved = { ...settings.values };
    settings.savedCurve = m.curve ?? null;
    settings.savedLimits = Object.fromEntries(settings.list.map((p) => [p.key, [p.min, p.max] as [number, number]]));
  }
});

export const byKey = (key: string): Setting | undefined => settings.list.find((p) => p.key === key);

export const fmtValue = (p: Setting | undefined, v: number): string => (p ? Number(v).toFixed(p.dp) : String(v));

/** Whether a setting differs from what is saved (false if that isn't known). */
export function changed(p: Setting): boolean {
  const s = settings.saved?.[p.key];
  return s !== undefined && Math.abs((settings.values[p.key] ?? s) - s) > p.step / 2;
}

// ---- The speed curve (user, 2026-12-23): the whole of it goes in one message.
export const CURVE_DEFAULT: SpeedCurve = { on: true, t: 0.2, ex: 50, adv: false, pts: [] };  // SpeedCurve.h
const curveKey = (c: SpeedCurve | null | undefined) => (c ? JSON.stringify([c.on, Math.round(c.t * 100), c.ex, c.adv, c.pts]) : "");
export const sameCurve = (a: SpeedCurve | null | undefined, b: SpeedCurve | null | undefined): boolean => curveKey(a) === curveKey(b);
export const curveChanged = (): boolean => !!settings.savedCurve && !sameCurve(settings.curve, settings.savedCurve);
export const seconds = (t: number): string => t.toFixed(2) + " s";
/** In words: "0.20 s, Expo 50%". */
export const curveText = (c: SpeedCurve): string =>
  !c.on ? "Off" : `${seconds(c.t)}, ` + (c.adv ? `${c.pts.length} point${c.pts.length === 1 ? "" : "s"}` : `Expo ${c.ex}%`);
/** The share of a speed change made by then, both 0 to 1. */
export const curveAt = (c: SpeedCurve, u: number): number => shaped(u, { dz: 0, ex: c.ex, adv: c.adv, pts: c.pts });
/** How much further it rolls on when it stops from v (m/s), in cm: the target's average delay. */
export function curveRoll(c: SpeedCurve, v: number): number {
  let late = 0;
  for (let i = 0; i < 100; i++) late += 1 - curveAt(c, (i + 0.5) / 100);
  return late / 100 * c.t * v * 100;
}
// While it runs, the robot's echo is of an older curve: not shown, or the change waiting to go would be lost.
let curveTimer: ReturnType<typeof setTimeout> | null = null, curveDue = false;
function sendCurve(): void {
  curveDue = false;
  if (settings.curve) send({ cmd: "curve", ...($state.snapshot(settings.curve) as SpeedCurve) });
}
/** Shown at once, sent at most every 60 ms, the last one always. */
export function setCurve(c: SpeedCurve, logIt = false): void {
  settings.curve = c;
  if (logIt) log(`Speed curve ${curveText(c)}`);
  if (curveTimer) { curveDue = true; return; }
  sendCurve();
  const next = () => { curveTimer = null; if (curveDue) { sendCurve(); curveTimer = setTimeout(next, 60); } };
  curveTimer = setTimeout(next, 60);
}
/** A curve from a settings file, checked; null if it's no use. */
function cleanCurve(v: unknown): SpeedCurve | null {
  const c = v as Partial<SpeedCurve> | null;
  if (!c || typeof c !== "object" || typeof c.on !== "boolean" || !(c.t! >= 0.05 && c.t! <= 0.6) || !(c.ex! >= 0 && c.ex! <= 100)) return null;
  const pts = cleanPoints(c.pts) ?? [];
  if (pts.length ? pts[pts.length - 1][1] !== 100 : c.adv) return null;
  return { on: c.on, t: Math.round(c.t! * 100) / 100, ex: Math.round(c.ex!), adv: !!c.adv, pts };
}

/** How many settings (and slider limits) differ from the saved ones; -1: unsaved, but which isn't known. */
export function unsavedCount(): number {
  if (!settings.dirty) return 0;
  if (!settings.saved || !settings.savedLimits) return -1;
  let n = 0;
  for (const p of settings.list) {
    const l = settings.savedLimits[p.key];
    if (changed(p) || (l && (l[0] !== p.min || l[1] !== p.max))) n++;
  }
  if (curveChanged()) n++;
  return n || -1;
}

// Sliders send while dragging, at most one message per 60 ms per setting, the
// last value always sent, so the firmware isn't flooded. A repeat is skipped
// only within one drag: the robot's value may have changed since (Revert, a
// profile switch), so a new drag always sends.
const senders = new Map<string, (v: number) => void>();
function sender(key: string): (v: number) => void {
  let s = senders.get(key);
  if (s) return s;
  let timer: ReturnType<typeof setTimeout> | null = null, latest = NaN, lastSent = NaN;
  const flush = () => {
    timer = null;
    if (latest !== lastSent) { send({ cmd: "set", key, value: latest }); lastSent = latest; }
  };
  s = (v: number) => {
    latest = v;
    if (timer) return;
    lastSent = NaN;
    flush();
    timer = setTimeout(flush, 60);
  };
  senders.set(key, s);
  return s;
}

/** Sets a setting (clamped to its slider limits); shown at once, sent throttled. */
export function setValue(p: Setting, v: number, logIt = false): void {
  const c = Number(Math.min(p.max, Math.max(p.min, v)).toFixed(p.dp));
  settings.values[p.key] = c;
  sender(p.key)(c);
  if (logIt) log(`${p.key} = ${c}`);
}

export function save(): void { send({ cmd: "save", dev: dev.on }); log(`Save ${settings.profile}`); }

// ---- Tune profiles
export const NAME_MAX = 30;  // bytes of UTF-8, as the firmware keeps them
export const PROFILES_MAX = 8;
export const profileOf = (name: string): ProfileInfo | undefined => settings.profiles.find((p) => p.name === name);
/** Whether a profile may be saved over, renamed or deleted from this page. */
export const canChange = (name: string): boolean => !profileOf(name)?.def || dev.on;
/** Null if the name will do, else why not (the firmware checks it too). */
export function nameProblem(n: string, except = ""): string | null {
  if (!n.trim()) return "Give it a name";
  if (new TextEncoder().encode(n).length > NAME_MAX) return "Name too long";
  if (n !== n.trim()) return "No space at the start or end of a name";
  if (/["\\\u0000-\u001f\u007f]/.test(n)) return "Names can't have quotes or backslashes";
  if (n !== except && profileOf(n)) return "There is already a profile of that name";
  return null;
}
export function useProfile(name: string): void { send({ cmd: "profile", op: "use", name }); log(`Profile ${name}`); }
/** The settings now (saved or not) as a new profile, or over one of that name; then it is in use. */
export function saveAs(name: string, def = false): void {
  send({ cmd: "profile", op: "saveAs", name, def, dev: dev.on });
  log(`Save as ${name}` + (def ? " (default profile)" : ""));
}
export function renameProfile(name: string, to: string): void {
  send({ cmd: "profile", op: "rename", name, to, dev: dev.on }); log(`Profile ${name} renamed ${to}`);
}
export function copyProfile(name: string, to: string): void { send({ cmd: "profile", op: "copy", name, to }); log(`Profile ${name} copied as ${to}`); }
export function deleteProfile(name: string): void { send({ cmd: "profile", op: "delete", name, dev: dev.on }); log(`Profile ${name} deleted`); }
export function setDefaultProfile(name: string, on: boolean): void {
  send({ cmd: "profile", op: "default", name, on, dev: true }); log(`Profile ${name} ${on ? "made" : "no longer"} a default`);
}
export function putDefaultsBack(): void { send({ cmd: "profile", op: "putDefaultsBack" }); log("Default profiles put back"); }
/** A free name for a copy: "Normal copy", "Normal copy 2"... */
export function copyName(name: string): string {
  let n = `${name} copy`, k = 2;
  while (profileOf(n) || new TextEncoder().encode(n).length > NAME_MAX) {
    n = new TextEncoder().encode(name).length > NAME_MAX - 8 ? `Copy ${k++}` : `${name} copy ${k++}`;
  }
  return n;
}
export function setLocked(on: boolean): void {
  settings.locked = on;
  storageSet("sbr.tuneLock", on ? "1" : "0");
}
export function revert(): void { send({ cmd: "load" }); log("Revert to saved"); }
export function factoryDefaults(): void { send({ cmd: "defaults" }); log("Factory defaults"); }

export function setLimits(p: Setting, lo: number, hi: number): void {
  send({ cmd: "limits", key: p.key, min: lo, max: hi });
  log(`${p.key} limits ${lo} to ${hi}`);
}
export function defaultLimits(): void { send({ cmd: "limitsDefault" }); log("Default slider limits"); }

// ---- Export and import: a JSON file, handled in the page. Format 2 (0.9.15
// on) holds every profile; format 1 (the old page's) only the settings then in
// use. Import puts one profile's values into the settings in use (not saved).
export const SETTINGS_FILE_TYPE = "ebs-sbr-settings";

let exportWanted: ((list: ProfileValues[]) => void) | null = null;
on("profileValues", (m) => { exportWanted?.(m.profiles as ProfileValues[]); exportWanted = null; });

export function exportFile(robotName: string, fw: string, build: string): void {
  const out: Record<string, number> = {};
  for (const p of settings.list) if (Number.isFinite(settings.values[p.key])) out[p.key] = settings.values[p.key];
  const write = (profiles: ProfileValues[]) => {
    const file = {
      type: SETTINGS_FILE_TYPE, format: 2, robot: robotName, firmware: fw, build,
      exported: new Date().toISOString(), unsaved: settings.dirty, profile: settings.profile, settings: out,
      ...(settings.curve ? { curve: $state.snapshot(settings.curve) } : {}), profiles,
    };
    downloadText(JSON.stringify(file, null, 2) + "\n", `${robotName || "robot"}-settings-${stamp()}.json`, "application/json");
    log(`Exported ${profiles.length} profile(s)` + (settings.dirty ? " and the settings in use (with unsaved changes)" : ""));
  };
  if (!settings.profiles.length) { write([]); return; }
  exportWanted = write;
  send({ cmd: "profileValues" });
}

export interface ImportChange { p: Setting; from: number; to: number; clamped: boolean; raw: number; use: boolean }
export interface ImportPlan {
  file: string; source: string; fwWarning: string;
  curve: { from: SpeedCurve; to: SpeedCurve; use: boolean } | null;
  changes: ImportChange[]; same: Setting[]; unknown: string[]; untouched: Setting[];
  /** Format 2: the file's profiles, and the one whose values these are ("" for the settings in use then). */
  choices: string[]; chosen: string;
}

interface SettingsFile {
  type?: string; settings?: Record<string, unknown>; robot?: string; firmware?: string; build?: string; exported?: string;
  unsaved?: boolean; profile?: string; curve?: unknown;
  profiles?: { name?: string; values?: Record<string, unknown>; curve?: unknown }[];
}

/** What a settings file would change; a reason instead if it isn't one. pick: one of the file's profiles. */
export function planImport(text: string, filename: string, fw: string, pick = ""): ImportPlan | string {
  let data: SettingsFile;
  try { data = JSON.parse(text); } catch { return "That file isn't valid JSON"; }
  if (!data || data.type !== SETTINGS_FILE_TYPE || typeof data.settings !== "object" || data.settings === null) {
    return "That isn't a settings file from this robot's page";
  }
  if (!settings.list.length) return "No settings from the robot yet";
  const profiles = (Array.isArray(data.profiles) ? data.profiles : [])
    .filter((p) => typeof p?.name === "string" && typeof p.values === "object" && p.values !== null);
  const from = profiles.find((p) => p.name === pick);
  const values = (from?.values ?? data.settings) as Record<string, unknown>;
  const changes: ImportChange[] = [], same: Setting[] = [], unknown: string[] = [];
  for (const [key, raw] of Object.entries(values)) {
    const p = byKey(key);
    const v = Number(raw);
    if (!p || raw === null || raw === "" || !Number.isFinite(v)) { unknown.push(key); continue; }
    const to = Math.min(p.max, Math.max(p.min, v));
    const was = settings.values[key];
    if (Number.isFinite(was) && Math.abs(to - was) <= p.step / 2) { same.push(p); continue; }
    changes.push({ p, from: was, to, clamped: to !== v, raw: v, use: true });
  }
  const curve = cleanCurve(from ? from.curve : data.curve);
  if (curve && !settings.curve) unknown.push("Speed curve");
  const when = data.exported ? new Date(data.exported).toLocaleString() : "an unknown date";
  return {
    file: filename,
    source: `From ${data.robot || "a robot"}, ${when}` + (data.firmware ? `, firmware ${data.firmware}` : "") +
      (data.unsaved && !from ? " (some values weren't saved on it)" : ""),
    fwWarning: data.firmware && data.firmware === fw ? ""
      : `This file is from ${data.firmware ? "firmware " + data.firmware : "unknown firmware"} and the robot runs ${fw || "unknown firmware"}: settings may have changed meaning. Check the list.`,
    curve: curve && settings.curve && !sameCurve(curve, settings.curve)
      ? { from: $state.snapshot(settings.curve) as SpeedCurve, to: curve, use: true } : null,
    changes, same, unknown,
    untouched: settings.list.filter((p) => !(p.key in values)),
    choices: profiles.map((p) => p.name!), chosen: from ? from.name! : "",
  };
}

export function applyImport(plan: ImportPlan, alsoSave: boolean): number {
  const chosen = plan.changes.filter((c) => c.use);
  for (const c of chosen) send({ cmd: "set", key: c.p.key, value: c.to });
  const curve = plan.curve?.use ? plan.curve.to : null;
  if (curve) setCurve(curve);
  if (alsoSave) save();
  const n = chosen.length + (curve ? 1 : 0);
  log(`Imported ${n} setting(s) from ${plan.file}${plan.chosen ? ` (profile ${plan.chosen})` : ""}: ` +
    [...chosen.map((c) => `${c.p.key}=${c.to}`), ...(curve ? [`curve=${curveText(curve)}`] : [])].join(", ") + (alsoSave ? "; saved" : " (not saved yet)"));
  return n;
}
