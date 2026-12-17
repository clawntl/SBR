// Which cards are folded away to their heading, remembered on this phone or
// computer. A card the user hasn't touched shows as its default.
import { storageGet, storageSet } from "./storage";

const KEY = "sbr.cards";
let state = $state<Record<string, boolean>>(load());

function load(): Record<string, boolean> {
  try {
    const v = JSON.parse(storageGet(KEY) ?? "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch { return {}; }
}

export function isOpen(key: string, byDefault: boolean): boolean {
  return state[key] ?? byDefault;
}

export function setOpen(key: string, open: boolean): void {
  state = { ...state, [key]: open };
  storageSet(KEY, JSON.stringify(state));
}
