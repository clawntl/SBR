// How the robot's state, battery and numbers are shown.
import type { Telemetry } from "./types";

/** Long form, for the log. */
export const STATE_TEXT: Record<string, string> = {
  balancing: "Balancing", tipped: "Lying down or fallen", paused: "Paused",
  "motors-off": "Motors not ready", "imu-stall": "IMU not answering",
  waiting: "Waiting to be held upright",
};

/** Short form, for the state chip. */
export const STATE_SHORT: Record<string, string> = {
  balancing: "Balancing", tipped: "Fallen", paused: "Paused", "motors-off": "Motors off",
  "imu-stall": "IMU stalled", waiting: "Hold upright",
};

export const STATE_CLASS: Record<string, string> = {
  balancing: "ok", tipped: "warn", paused: "warn", "motors-off": "warn", "imu-stall": "bad", waiting: "warn",
};

const BATT_NAMES = ["LiPo", "LiHV", "Li-Ion"];

export function battName(type: number | null, cells: number | null): string {
  if (type === null) return "-";
  return type === 3 ? "DC supply" : type >= 0 && type <= 2 && (cells ?? 0) >= 2 ? `${cells}S ${BATT_NAMES[type]}` : "not set";
}

export function batteryText(t: Telemetry): string {
  if (!t.battKnown) return "-";
  return (t.battPct >= 0 ? `${t.battPct}% · ` : "") + `${t.batt.toFixed(1)} V`;
}

/** What the driver boards say powers them, and the battery warnings (the robot's guard, the drivers' flags). */
export function batterySource(t: Telemetry): string {
  if (!t.battKnown) return "No reading from the motor drivers";
  if (t.battType < 0) return "Reading the type from the drivers...";
  if (t.battType === 3) return "DC supply";
  const name = battName(t.battType, t.battCells);
  if (name === "not set") return "Battery type not set (Drivers tab)";
  const lv = t.battLevel;
  return name + (lv === "critical" || t.battFlags & 32 ? ": EMPTY, stop now" : lv === "empty" || t.battFlags & 16 ? ": empty, charge it"
    : lv === "low" ? ": low, charge it soon"
    : t.battFlags & 64 ? ": above full, wrong type?" : t.battPct < 0 ? ": not connected" : "");
}

export function batteryClass(t: Telemetry): string {
  if (!t.battKnown) return "";
  if (t.battFlags & 48 || t.battLevel === "low" || t.battLevel === "empty" || t.battLevel === "critical") return "bad";
  if (t.battFlags & 64) return "warn";
  if (t.battPct < 0) return "";
  return t.battPct <= 10 ? "bad" : t.battPct <= 25 ? "warn" : "";
}

/** The drivers that gave up starting (IDLE or FAULT): Start motors brings them back. */
export const motorsGaveUp = (t: Telemetry | null): boolean => !!t && t.drv.some((d) => d.link === "IDLE" || d.link === "FAULT");

/** A live reading in a fixed pattern, so only its digits change and not its length: steady(3.4, 2, 1)
 *  is "+03.4". `whole` digits before the point (more only if the value needs them), `dp` after it. */
export function steady(v: number, whole: number, dp: number, sign = true): string {
  const s = Math.abs(v).toFixed(dp).padStart(whole + (dp ? dp + 1 : 0), "0");
  const minus = v < 0 && Number(s) !== 0;  // no "−0.0"
  return (minus ? "−" : sign ? "+" : "") + s;
}

/** Digits after the point in a step like 0.005. */
export function decimals(step: number): number {
  const s = String(step);
  return s.includes(".") ? s.length - s.indexOf(".") - 1 : 0;
}

/** Wheel radius, m (firmware/include/Config.h kWheelRadiusM, approximate). */
export const WHEEL_RADIUS_M = 0.029;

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

export function downloadText(text: string, filename: string, type: string): void {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** 20261217-1402, for file names. */
export const stamp = (d = new Date()): string => d.toISOString().slice(0, 16).replace(/[-:]/g, "").replace("T", "-");

export const pageUrl = `${location.protocol}//${location.host}${location.pathname}`;
