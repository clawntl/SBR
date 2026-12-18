// The recording's length and start, as chosen on Tune, and starting one: from
// Tune or from a gamepad button.
import { robot, send } from "./robot.svelte";
import { log } from "./log.svelte";
import { storageGet, storageSet } from "./storage";

export const SECS = [5, 10, 20, 30, 60];
export type Trigger = "balance" | "now";
const secs0 = Number(storageGet("sbr.recSecs"));

export const rec = $state({
  secs: SECS.includes(secs0) ? secs0 : 10,
  trigger: (storageGet("sbr.recTrigger") === "now" ? "now" : "balance") as Trigger,
});
export function setSecs(v: number): void { rec.secs = v; storageSet("sbr.recSecs", String(v)); }
export function setTrigger(v: Trigger): void { rec.trigger = v; storageSet("sbr.recTrigger", v); }

/** Starts one, or cancels the one going. Returns what it did. */
export function record(): string {
  const s = robot.telemetry?.cap?.state;
  let did: string;
  if (s === "armed" || s === "recording") {
    send({ cmd: "captureCancel" });
    did = "Recording cancelled";
  } else {
    send({ cmd: "capture", seconds: rec.secs, trigger: rec.trigger });
    did = `Recording ${rec.secs} s (${rec.trigger === "balance" ? "when it balances" : "now"})`;
  }
  log(did);
  return did;
}
