// Developer mode (Settings, This screen): tools that normal use never needs.
// Kept on this phone or computer. Agreed with the user item by item
// (2026-12-17). Hidden without it: the automated tests (Log), the boards'
// Details and Copy report (Drivers), Slider limits (Tune options). Greyed out
// with a "Developer mode" note: the Motor and Current loop rows, alignment by
// hand, and changing a node number (Drivers).
import { storageGet, storageSet } from "./storage";

export const dev = $state({ on: storageGet("sbr.dev") === "1" });

export function setDev(on: boolean): void {
  dev.on = on;
  storageSet("sbr.dev", on ? "1" : "0");
}
