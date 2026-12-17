// How the robot's state and battery are shown.
import type { Telemetry } from "./types";

export const STATE_TEXT: Record<string, string> = {
  balancing: "balancing", tipped: "lying down / fallen", paused: "paused",
  "motors-off": "motors not ready", "imu-stall": "IMU not answering",
  waiting: "hold it upright and still to start",
};

export const STATE_CLASS: Record<string, string> = {
  balancing: "ok", tipped: "", paused: "warn", "motors-off": "warn", "imu-stall": "bad", waiting: "warn",
};

const BATT_NAMES = ["LiPo", "LiHV", "Li-Ion"];

export function battName(type: number, cells: number): string {
  return type === 3 ? "DC supply" : type >= 0 && type <= 2 && cells >= 2 ? `${cells}S ${BATT_NAMES[type]}` : "not set";
}

export function batteryText(t: Telemetry): string {
  if (!t.battKnown) return "-";
  return (t.battPct >= 0 ? `${t.battPct}% · ` : "") + `${t.batt.toFixed(2)} V`;
}

/** What the driver boards say powers them, and their own battery warnings. */
export function batterySource(t: Telemetry): string {
  if (!t.battKnown) return "No reading from the motor drivers";
  if (t.battType < 0) return "Reading the type from the drivers...";
  if (t.battType === 3) return "DC supply";
  const name = battName(t.battType, t.battCells);
  if (name === "not set") return "Type not set: see Drivers";
  return name + (t.battFlags & 32 ? ": EMPTY, stop now" : t.battFlags & 16 ? ": low, charge it"
    : t.battFlags & 64 ? ": above full, wrong type?" : t.battPct < 0 ? ": not connected" : "");
}

export function batteryClass(t: Telemetry): string {
  if (!t.battKnown) return "";
  if (t.battFlags & 48) return "bad";
  if (t.battFlags & 64) return "warn";
  if (t.battPct < 0) return "";
  return t.battPct <= 10 ? "bad" : t.battPct <= 25 ? "warn" : "";
}

export function sourceText(src: string): string {
  return src === "web" ? "this page" : src === "gamepad" ? "Xbox controller" : "nothing (holding)";
}

export const signed = (v: number, digits: number): string => (v >= 0 ? "+" : "") + v.toFixed(digits);

/** Copies text; navigator.clipboard needs https, so falls back to a hidden field. */
export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* plain http */ }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.style.cssText = "position:fixed;opacity:0";
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand("copy"); } catch { /* not allowed */ }
  ta.remove();
  return ok;
}
