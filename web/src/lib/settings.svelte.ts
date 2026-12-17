// The robot's settings (Tune tab): the list comes from the firmware's "schema"
// message, the values and slider limits from "settings". Changes apply at
// once on the robot and are kept only after Save.
import type { Param, SettingsMsg } from "./types";
import { on, send } from "./robot.svelte";
import { log } from "./log.svelte";
import { decimals, downloadText, stamp } from "./format";

export interface Setting extends Param {
  /** The firmware's defaults for the slider limits. */
  defMin: number; defMax: number;
  name: string; unit: string; dp: number;
}

export const settings = $state({
  list: [] as Setting[],
  values: {} as Record<string, number>,
  dirty: false,
  /** The values as saved on the robot, once known (seen with dirty = false). */
  saved: null as Record<string, number> | null,
  savedLimits: null as Record<string, [number, number]> | null,
});

/** The setting under a finger or in an input box. */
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
  settings.list = params.map((p) => ({ ...p, defMin: p.min, defMax: p.max, ...splitLabel(p.label), dp: decimals(p.step) }));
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
  settings.dirty = m.dirty;
  if (!m.dirty) {
    settings.saved = { ...settings.values };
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

/** How many settings (and slider limits) differ from the saved ones; -1: unsaved, but which isn't known. */
export function unsavedCount(): number {
  if (!settings.dirty) return 0;
  if (!settings.saved || !settings.savedLimits) return -1;
  let n = 0;
  for (const p of settings.list) {
    const l = settings.savedLimits[p.key];
    if (changed(p) || (l && (l[0] !== p.min || l[1] !== p.max))) n++;
  }
  return n || -1;
}

// Sliders send while dragging, at most one message per 60 ms per setting, the
// last value always sent, so the firmware isn't flooded.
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

export function save(): void { send({ cmd: "save" }); log("Save"); }
export function revert(): void { send({ cmd: "load" }); log("Revert to saved"); }
export function factoryDefaults(): void { send({ cmd: "defaults" }); log("Factory defaults"); }

export function setLimits(p: Setting, lo: number, hi: number): void {
  send({ cmd: "limits", key: p.key, min: lo, max: hi });
  log(`${p.key} limits ${lo} to ${hi}`);
}
export function defaultLimits(): void { send({ cmd: "limitsDefault" }); log("Default slider limits"); }

// ---- Export and import: a JSON file, handled in the page (the old page's format)
export const SETTINGS_FILE_TYPE = "ebs-sbr-settings";

export function exportFile(robotName: string, fw: string, build: string): void {
  const out: Record<string, number> = {};
  for (const p of settings.list) if (Number.isFinite(settings.values[p.key])) out[p.key] = settings.values[p.key];
  const file = {
    type: SETTINGS_FILE_TYPE, format: 1, robot: robotName, firmware: fw, build,
    exported: new Date().toISOString(), unsaved: settings.dirty, settings: out,
  };
  downloadText(JSON.stringify(file, null, 2) + "\n", `${robotName || "robot"}-settings-${stamp()}.json`, "application/json");
  log(`Exported ${Object.keys(out).length} settings` + (settings.dirty ? " (with unsaved changes)" : ""));
}

export interface ImportChange { p: Setting; from: number; to: number; clamped: boolean; raw: number; use: boolean }
export interface ImportPlan {
  file: string; source: string; fwWarning: string;
  changes: ImportChange[]; same: Setting[]; unknown: string[]; untouched: Setting[];
}

/** What a settings file would change; null and a reason if it isn't one. */
export function planImport(text: string, filename: string, fw: string): ImportPlan | string {
  let data: { type?: string; settings?: Record<string, unknown>; robot?: string; firmware?: string; build?: string; exported?: string; unsaved?: boolean };
  try { data = JSON.parse(text); } catch { return "That file isn't valid JSON"; }
  if (!data || data.type !== SETTINGS_FILE_TYPE || typeof data.settings !== "object" || data.settings === null) {
    return "That isn't a settings file from this robot's page";
  }
  if (!settings.list.length) return "No settings from the robot yet";
  const changes: ImportChange[] = [], same: Setting[] = [], unknown: string[] = [];
  for (const [key, raw] of Object.entries(data.settings)) {
    const p = byKey(key);
    const v = Number(raw);
    if (!p || raw === null || raw === "" || !Number.isFinite(v)) { unknown.push(key); continue; }
    const to = Math.min(p.max, Math.max(p.min, v));
    const from = settings.values[key];
    if (Number.isFinite(from) && Math.abs(to - from) <= p.step / 2) { same.push(p); continue; }
    changes.push({ p, from, to, clamped: to !== v, raw: v, use: true });
  }
  const when = data.exported ? new Date(data.exported).toLocaleString() : "an unknown date";
  return {
    file: filename,
    source: `From ${data.robot || "a robot"}, ${when}` + (data.firmware ? `, firmware ${data.firmware}` : "") +
      (data.unsaved ? " (some values weren't saved on it)" : ""),
    fwWarning: data.firmware && data.firmware === fw ? ""
      : `This file is from ${data.firmware ? "firmware " + data.firmware : "unknown firmware"} and the robot runs ${fw || "unknown firmware"}: settings may have changed meaning. Check the list.`,
    changes, same, unknown,
    untouched: settings.list.filter((p) => !(p.key in data.settings!)),
  };
}

export function applyImport(plan: ImportPlan, alsoSave: boolean): number {
  const chosen = plan.changes.filter((c) => c.use);
  for (const c of chosen) send({ cmd: "set", key: c.p.key, value: c.to });
  if (alsoSave) send({ cmd: "save" });
  log(`Imported ${chosen.length} setting(s) from ${plan.file}: ` + chosen.map((c) => `${c.p.key}=${c.to}`).join(", ") +
    (alsoSave ? "; saved" : " (not saved yet)"));
  return chosen.length;
}
