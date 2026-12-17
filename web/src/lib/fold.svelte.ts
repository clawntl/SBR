// Cards fold away to their heading; which ones is remembered on this phone or
// computer (same key and names as the old page: "tab-<tab>/<title>").
import { storageGet, storageSet } from "./storage";

const KEY = "sbr.folded";
let folded = $state<string[]>(load());

function load(): string[] {
  try {
    const v = JSON.parse(storageGet(KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((k) => typeof k === "string") : [];
  } catch { return []; }
}

export function isFolded(key: string): boolean {
  return folded.includes(key);
}

export function toggleFold(key: string): void {
  folded = folded.includes(key) ? folded.filter((k) => k !== key) : [...folded, key];
  storageSet(KEY, JSON.stringify(folded));
}
