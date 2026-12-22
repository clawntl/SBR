// The two MiniFOC motor driver boards (Drivers and Updates tabs): what they
// report, and the settings, measurements, motor test, wiring and firmware
// update CAN Bench has. Everything goes through the robot ({cmd: "drv"},
// firmware/src/app/WebInterface.cpp), which refuses it unless the motors are
// off. Board parameters and commands: BLDC-Driver docs/can-protocol.md.
import type { Driver, DriversMsg } from "./types";
import { robot, send, isOpen } from "./robot.svelte";
import { log, toast } from "./log.svelte";
import { ask } from "./ask.svelte";
import { ownerHeader } from "./people.svelte";
import { battName, steady } from "./format";

export const SIDES = ["Left", "Right"];
export type Target = "both" | 0 | 1;

export const drv = $state({
  /** A procedure is running: its title. */
  busy: "",
  job: { text: "", pct: 0 },
  result: "",
  stop: false,
  target: "both" as Target,
});

const now = (): DriversMsg => robot.drivers!;
export const targets = (t: Target = drv.target): number[] => (t === "both" ? [0, 1] : [t]);
const balancing = () => robot.telemetry?.state === "balancing";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const DRV_ERRORS: Record<number, string> = {
  1: "motor set-up failed", 2: "current sensor failed", 3: "alignment failed (sensor or current sense)",
  4: "motor chip fault: over-current, too hot or low voltage", 5: "start refused: battery low",
};
const fixed = (v: number | null, n: number, unit: string) => (v === null ? "-" : `${v.toFixed(n)} ${unit}`.trim());

// ---- What a board is doing, in words
export function linkText(d: Driver): string {
  if (d.inbl) return "Bootloader";
  return d.link === "Running" ? "RUN" : d.link === "Offline" ? "Offline" : d.link === "Fault" ? "Fault" : d.link;
}
export function linkClass(d: Driver): string {
  if (d.link === "Running" && !(d.flags & 0x78)) return "ok";
  return d.link === "Fault" || d.flags & 0x28 || d.link === "Offline" ? "bad" : "warn";
}
export function warnings(d: Driver): string[] {
  const w: string[] = [];
  if (d.inbl) w.push("Waiting in its bootloader: update its firmware (Updates), or Leave bootloader");
  if (d.link === "Offline") w.push("Not answering: check its power and the CAN cable");
  if (d.flags & 8) w.push("Motor chip fault");
  if (d.flags & 32) w.push("Battery empty"); else if (d.flags & 16) w.push("Battery low");
  if (d.flags & 64) w.push("Battery above full: wrong type or cells?");
  if (d.proto && d.proto < 10) w.push("Old firmware: update it for the battery type");
  return w;
}
export const motorText = (d: Driver): string => d.pp === null ? "-"
  : `${d.pp} pp · ${fixed(d.r, 2, "Ω")}` + (d.l ? ` · ${(d.l * 1000).toFixed(2)} mH` : "") + (d.kv ? ` · ${d.kv.toFixed(0)} Kv` : "");
export const loopText = (d: Driver): string => d.p === null || d.i === null || d.tf === null ? "-"
  : `P ${+d.p.toFixed(2)} · I ${Math.round(d.i)} · ${+(d.tf * 1000).toFixed(2)} ms`;
export const cogText = (d: Driver): string => d.cog === null ? "-"
  : (["off", "on", "slots only"][d.cog] ?? "?") +
    (d.cog_[2] & 8 ? " · measure again" : d.cog_[2] & 1 ? ` · table, bumps ${d.cog_[3] * 4} mA` : " · no table");
export const errorText = (d: Driver): string => !d.errs ? "None" : `${DRV_ERRORS[d.err] || "code " + d.err} (${d.errs})`;

/** Every detail, for the board cards and Copy report. */
export function details(d: Driver): [string, string][] {
  return [
    ["State", [d.link, ...warnings(d)].join(" · ")],
    ["Firmware", d.proto ? `${d.fw} · protocol ${d.proto}` + (d.bl ? ` · bootloader ${d.bl}` : " · no CAN bootloader") : "-"],
    ["Supply", d.v === null ? "-" : `${steady(d.v, 2, 2, false)} V` + (d.a === null ? "" : ` · ${steady(d.a, 1, 2)} A`)],
    ["Battery", battName(d.batt, d.cells)],
    ["Motor", motorText(d)],
    ["Motor now", d.iq === null || d.w === null ? "-" : `${steady(d.iq, 1, 2)} A · ${steady(d.w, 3, 1)} rad/s`],
    ["Current limit", fixed(d.lim, 2, "A")],
    ["Current loop", loopText(d) + (d.hz ? ` · ${(d.hz / 1000).toFixed(1)} kHz` : "")],
    ["Anti-cogging", cogText(d)],
    ["Alignment", d.cfg === null ? "-" : (d.cfg & 2 ? "stored" : "not stored: turns at each start") + (d.cfg & 1 ? " · inverted" : "")],
    ["Last error", errorText(d)],
    ["Board", (d.name || "-") + (d.rev ? ` rev ${d.rev}` : "") + ` · node ${d.node}`],
    ["Serial", d.sn || "-"],
  ];
}
export const report = (m: DriversMsg): string =>
  m.drv.map((d, i) => `${SIDES[i]} driver\n` + details(d).map(([k, v]) => `  ${k}: ${v}`).join("\n")).join("\n\n");

/** Things to know about the pair. */
export function pairNotes(m: DriversMsg): string[] {
  const [a, b] = m.drv, notes: string[] = [];
  const unsaved = m.drv.map((d, i) => (d.cfg !== null && d.cfg & 8 ? SIDES[i].toLowerCase() : "")).filter(Boolean);
  if (unsaved.length) notes.push(`Not saved yet on the ${unsaved.join(" and ")} board: Save & restart keeps it.`);
  if (a.batt !== null && b.batt !== null && battName(a.batt, a.cells) !== battName(b.batt, b.cells)) notes.push("The boards have different battery settings.");
  if (a.proto && b.proto && a.fw !== b.fw) notes.push("The boards run different firmware.");
  return notes;
}

// ---- One step on one board, and waiting for what it should lead to
async function until(test: (m: DriversMsg) => boolean, ms: number, why: string, onWait?: (m: DriversMsg) => void): Promise<void> {
  const t0 = Date.now();
  for (;;) {
    if (drv.stop) throw new Error("stopped");
    if (robot.drivers && test(robot.drivers)) return;
    if (!isOpen() || Date.now() - t0 > ms) throw new Error(isOpen() ? why : "connection lost");
    if (onWait && robot.drivers) onWait(robot.drivers);
    await sleep(100);
  }
}
const STATUS: Record<number, string> = {
  1: "not known to this firmware", 2: "value out of range", 3: "no alignment to store: start the motors first",
  4: "no room in its flash", 5: "the motor isn't running", 6: "busy, or the motor was started since it was switched on",
};
/** Sends it and waits for the board's answer; throws if it refuses. */
async function act(i: number, msg: object): Promise<void> {
  const before = now().drv[i].op[0];
  send({ cmd: "drv", node: i + 1, ...msg });
  await until((m) => m.drv[i].op[0] !== before, 2500, "the board didn't answer (firmware too old?)");
  const status = now().drv[i].op[2];
  if (status) throw new Error(STATUS[status] || `refused, status ${status}`);
}
const setParam = (i: number, param: number, value: number) => act(i, { op: "set", param, value });
const command = (i: number, c: number, a = 0) => act(i, { op: "cmd", c, a });
const CAL = 0x23, SAVE = 0x24, REVERT = 0x25, REBOOT = 0x26, COG = 0x29, MID = 0x2A, BL_START = 0x55;
const back = (i: number, more: (d: Driver) => boolean = () => true) =>
  until((m) => m.drv[i].link === "Idle" && m.drv[i].cfg !== null && more(m.drv[i]), 8000, "the board didn't come back as expected");
async function running(i: number): Promise<void> {
  if (now().drv[i].link === "Running") return;
  send({ cmd: "drv", op: "start" });
  await sleep(500);
  await until((m) => m.drv[i].link === "Running", 20000, "the motor didn't start: " + (DRV_ERRORS[now().drv[i].err] || "see Last error"));
}

type Show = (text: string, pct?: number) => void;
/** Runs a procedure on the chosen boards, one after the other. null: both at once. */
export async function job(title: string, fn: (i: number, show: Show) => Promise<void>, boards: (number | null)[] = targets()): Promise<boolean> {
  if (drv.busy || !robot.drivers) return false;
  if (balancing()) { toast("Pause first", false); return false; }
  drv.busy = title;
  drv.stop = false;
  let side = "", ok = true;
  try {
    for (const i of boards) {
      side = i === null ? "" : SIDES[i] + ": ";
      if (i !== null && now().drv[i].link === "Offline") throw new Error("not answering");
      drv.job = { text: side + title, pct: 0 };
      await fn(i as number, (text, pct = 0) => { drv.job = { text: `${side}${title}: ${text}`, pct }; });
    }
    toast(title + ": done");
    log(title + ": done");
  } catch (e) {
    ok = false;
    const msg = (e as Error).message;
    toast(`${side}${msg}`, false);
    log(`${title}: ${side}${msg}`);
    drv.result = `${side}${title}: ${msg}`;
  }
  drv.busy = "";
  drv.job = { text: "", pct: 0 };
  return ok;
}

export function abort(): void {
  drv.stop = true;
  send({ cmd: "drv", op: "abort" });
  log("Stop");
}
export function refresh(): void { send({ cmd: "drv", op: "refresh" }); }

// ---- Settings (Set works at once; Save & restart keeps it)
export interface Forms {
  battType: number; cells: number; lim: number; p: number; i: number; tfMs: number; cog: number;
  pp: number; r: number; lMh: number; kv: number;
}
export const formsFrom = (d: Driver): Partial<Forms> => ({
  battType: d.batt ?? undefined, cells: d.cells ?? 0, lim: d.lim ?? undefined, p: d.p ?? undefined, i: d.i ?? undefined,
  tfMs: d.tf === null ? undefined : +(d.tf * 1000).toFixed(4), cog: d.cog ?? undefined, pp: d.pp ?? undefined,
  r: d.r ?? undefined, lMh: d.l === null ? undefined : +(d.l * 1000).toFixed(4), kv: d.kv ?? undefined,
});

export const setPower = (f: Forms) => job("Setting the power", async (i) => {
  await setParam(i, 0x24, f.battType <= 2 ? f.cells : 0);
  await setParam(i, 0x25, f.battType);
  await setParam(i, 0x2A, f.lim);
});
export const setLoop = (f: Forms) => job("Setting the current loop", async (i) => {
  await setParam(i, 0x20, f.p); await setParam(i, 0x21, f.i); await setParam(i, 0x22, f.tfMs / 1000);
});
export const setMotor = (f: Forms) => job("Setting the motor", async (i) => {
  await setParam(i, 0x26, f.pp); await setParam(i, 0x27, f.r); await setParam(i, 0x28, f.lMh / 1000); await setParam(i, 0x29, f.kv);
});
export const setCog = (f: Forms) => job("Setting anti-cogging", (i) => setParam(i, 0x23, f.cog));

export async function saveBoards(): Promise<void> {
  if (await ask("Save and restart?", "The settings are kept from now on. The motors stop and the boards restart: lay the robot down first.", "Save & restart")) {
    await job("Saving", async (i) => { await command(i, SAVE); await back(i); });
  }
}
export async function restartBoards(): Promise<void> {
  if (await ask("Restart the boards?", "The motors stop. Changes that aren't saved are lost.", "Restart")) {
    await job("Restarting", async (i) => { await command(i, REBOOT); await back(i); });
  }
}
export const revertBoards = () => job("Going back to the saved settings", (i) => command(i, REVERT));

// ---- Measurements: the board turns the wheel by itself. asked: the Drivers
// tab's dialog already had the robot lifted (its check box), so no second question.
const MID_STEPS = ["starting", "resistance", "inductance", "pole pairs", "Kv"];
const MID_WHY = ["", "the motor was started before: restart the board", "the motor stage didn't start, or the battery is low",
  "no current: is the motor connected?", "readings don't agree", "the sensor saw no movement: is the wheel blocked?",
  "the motor didn't follow evenly: is the wheel free?", "it didn't reach the test speed", "too much current", "stopped"];
const COG_WHY = ["", "the motor stopped", "a motor current arrived", "the wheel didn't follow: is it blocked?", "stopped",
  "some angles were missed", "there is no table to refine"];

export async function identifyMotor(asked = false): Promise<void> {
  const lost = targets().some((i) => robot.drivers && (robot.drivers.drv[i].cfg ?? 0) & 8) ? " Changes that aren't saved are lost." : "";
  if (!asked && !await ask("Identify the motor?", "The board restarts, then drives the motor for about 20 s with up to 1 A and 25 rad/s. Lift the robot so the wheel turns freely." + lost, "Identify")) return;
  await job("Identify motor", async (i, show) => {
    await command(i, REBOOT); await back(i);
    await command(i, MID, 1);
    await until((m) => m.drv[i].mid[0] >= 5, 60000, "no result after 60 s", (m) => show(MID_STEPS[m.drv[i].mid[0]] || "", m.drv[i].mid[1]));
    if (now().drv[i].mid[0] !== 5) throw new Error(MID_WHY[now().drv[i].mid[1]] || "failed");
    refresh();
    await sleep(3500);
    const d = now().drv[i];
    const text = `${motorText(d)}. Current loop ${loopText(d)}.`;
    drv.result = `${SIDES[i]} motor: ${text}`;
    if (await ask(`Keep the ${SIDES[i].toLowerCase()} motor's values?`, text + (d.cfg !== null && d.cfg & 2 ? "" : " The stored alignment was cleared: align the sensor afterwards."), "Save")) {
      await command(i, SAVE); await back(i);
    } else await command(i, REVERT);
  });
}

export async function alignSensor(asked = false): Promise<void> {
  if (!asked && !await ask("Align the sensor again?", "The stored alignment is cleared, the motor starts (the wheel turns a little) and the new one is saved. The board restarts twice. Lift the robot so the wheels turn freely.", "Align")) return;
  await job("Align sensor", async (i, show) => {
    show("clearing", 10); await command(i, CAL, 2); await command(i, SAVE); await back(i, (d) => !((d.cfg ?? 0) & 2));
    show("aligning", 40); await running(i);
    show("saving", 80); await command(i, CAL, 1); await command(i, SAVE); await back(i, (d) => !!((d.cfg ?? 0) & 2));
    drv.result = `${SIDES[i]}: new alignment saved. Start the motors to go on.`;
  });
}
export const storeAlignment = () => job("Storing the alignment", async (i) => { await command(i, CAL, 1); await command(i, SAVE); await back(i); });
export async function clearAlignment(): Promise<void> {
  if (await ask("Clear the stored alignment?", "Without one, the wheel turns at each start until a new one is stored.", "Clear")) {
    await job("Clearing the alignment", async (i) => { await command(i, CAL, 2); await command(i, SAVE); await back(i); });
  }
}

export async function measureCogging(refine: boolean, asked = false): Promise<void> {
  if (!asked && !await ask(refine ? "Refine the anti-cogging table?" : "Measure anti-cogging?",
    "The wheel turns slowly, one turn each way: about a minute for each board. Lift the robot so the wheel turns freely, and don't touch it.", "Measure")) return;
  await job("Anti-cogging", async (i, show) => {
    show("starting the motor", 0); await running(i);
    await command(i, COG, refine ? 2 : 1);
    await until((m) => m.drv[i].cog_[0] >= 4, 150000, "no result after 150 s", (m) => show("measuring", m.drv[i].cog_[1]));
    if (now().drv[i].cog_[0] !== 4) throw new Error(COG_WHY[now().drv[i].cog_[1]] || "failed");
    await sleep(3000);  // the result comes with the next refresh
    const c = now().drv[i].cog_;
    const text = `bumps ${c[3] * 4} mA, agreement ${c[6]} %, coverage ${c[5]} %, largest position error ${(c[7] / 10).toFixed(1)} mrad`;
    drv.result = `${SIDES[i]}: ${text}.`;
    if (await ask(`Use the ${SIDES[i].toLowerCase()} board's table?`, `${text}. Over 85 % agreement is good; over 5 mrad, run Refine once. Switch it on and save?`, "Save")) {
      await setParam(i, 0x23, 1); await command(i, SAVE); await back(i);
    }
  });
}
export async function clearCogging(): Promise<void> {
  if (await ask("Forget the anti-cogging table?", "Revert brings it back until you save.", "Clear")) {
    await job("Clearing the table", (i) => command(i, COG, 4));
  }
}

// ---- Motor test: through the robot's safety gate, which puts it back to 0 A
// within 2 s without a repeat.
let testTimer: ReturnType<typeof setInterval> | null = null;
export function testHold(sign: number, amps: number): void {
  if (balancing() || drv.busy) { toast(drv.busy ? "Wait for " + drv.busy : "Pause first", false); return; }
  const on = targets();
  if (on.some((i) => robot.drivers?.drv[i].link !== "Running")) { toast("Start the motors first", false); return; }
  const a = sign * Math.max(0, Math.min(0.5, amps));
  const go = () => send({ cmd: "drv", op: "test", l: on.includes(0) ? a : 0, r: on.includes(1) ? a : 0 });
  if (testTimer) clearInterval(testTimer);
  go();
  testTimer = setInterval(go, 400);
}
export function testRelease(): void {
  if (!testTimer) return;
  clearInterval(testTimer);
  testTimer = null;
  send({ cmd: "drv", op: "test", l: 0, r: 0 });
}
window.addEventListener("blur", testRelease);
document.addEventListener("visibilitychange", () => { if (document.hidden) testRelease(); });

export async function testBoth(amps: number, asked = false): Promise<void> {
  const a0 = Math.max(0, Math.min(0.5, amps));
  if (!asked && !await ask("Check both wheels?", `Each wheel turns both ways with ${a0.toFixed(2)} A. Prop the robot upright with the wheels off the ground.`, "Run")) return;
  const found: string[] = [];
  await job("Motor check", async (i, show) => {
    await running(i);
    for (const s of [1, -1]) {
      show(s > 0 ? "forwards" : "back", s > 0 ? 25 : 75);
      let w = 0;
      for (let k = 0; k < 5; k++) {
        if (drv.stop) throw new Error("stopped");
        send({ cmd: "drv", op: "test", l: i === 0 ? s * a0 : 0, r: i === 1 ? s * a0 : 0 });
        await sleep(300);
        w = now().drv[i].w ?? 0;
      }
      send({ cmd: "drv", op: "test", l: 0, r: 0 });
      await sleep(1500);
      found.push(`${SIDES[i]} ${s > 0 ? "forwards" : "back"}: ${w.toFixed(0)} rad/s ${s * w > 2 ? "ok" : Math.abs(w) <= 2 ? "DIDN'T TURN (lying down or blocked?)" : "WRONG WAY"}`);
      drv.result = found.join(" · ");
    }
  }, [0, 1]);
  send({ cmd: "drv", op: "test", l: 0, r: 0 });
}

// ---- Side, direction, node ID
const sendTo = (node: number, msg: object) => send({ cmd: "drv", node, ...msg });
export async function swapSides(): Promise<void> {
  if (!await ask("Swap left and right?", "The left board becomes the right one and the other way round. Both restart. Only if the wheels answer to the wrong side.", "Swap")) return;
  await job("Swap left and right", async () => {
    if (now().drv.some((d) => d.link === "Offline")) throw new Error("both boards must be answering");
    const sn = now().drv.map((d) => d.sn);
    await setParam(0, 1, 2); await setParam(1, 1, 1);
    sendTo(1, { op: "cmd", c: SAVE, a: 0 }); sendTo(2, { op: "cmd", c: SAVE, a: 0 });  // together: never two boards with one ID for long
    await until((m) => m.drv[0].sn === sn[1] && m.drv[1].sn === sn[0], 12000, "the boards didn't come back swapped");
  }, [null]);
}
export async function reverseDirection(side?: number): Promise<void> {
  const t = side === undefined ? targets() : [side];
  if (t.length !== 1) { toast("Choose Left or Right under Apply to", false); return; }
  const inverted = !!((robot.drivers?.drv[t[0]].cfg ?? 0) & 1);
  if (!await ask(`Reverse the ${SIDES[t[0]].toLowerCase()} wheel?`, "If it was right before, the robot will drive itself over. Run Check both afterwards. The board restarts.", "Reverse", true)) return;
  await job("Reverse direction", async (i) => {
    await setParam(i, 2, inverted ? 0 : 1); await command(i, SAVE); await back(i, (d) => !!((d.cfg ?? 0) & 1) !== inverted);
  }, t);
}
export const heardNodes = (m: DriversMsg): number[] => Array.from({ length: 15 }, (_, k) => k + 1).filter((n) => m.heard & (1 << n));
export async function changeNode(from: number, to: number): Promise<void> {
  if (!from || from === to || !robot.drivers) return;
  if (robot.drivers.heard & (1 << to)) { toast(`Node ${to} is taken by another board`, false); return; }
  if (!await ask(`Make node ${from} node ${to}?`, "The board restarts." + (from <= 2 && to > 2 ? " The robot then no longer finds this wheel." : ""), "Change", from <= 2)) return;
  await job("Change node ID", async () => {
    sendTo(from, { op: "set", param: 1, value: to }); await sleep(300);
    sendTo(from, { op: "cmd", c: SAVE, a: 0 });
    await until((m) => !!(m.heard & (1 << to)), 8000, "the board didn't come back with the new ID");
  }, [null]);
}

// ---- Firmware (Updates tab)
export interface DriverImage { file: File; version: string; board: number; size: number }

/** Checks an update image (BLDC-Driver tools/make_update_image.py): a reason if it isn't one. */
export async function readImage(file: File): Promise<DriverImage | string> {
  const h = new DataView(await file.arrayBuffer());
  if (h.byteLength < 256 || h.getUint32(0x1C, true) !== 0x50414253 || h.getUint32(0x20, true) !== h.byteLength) {
    return "Not an update image: use <board>-<version>.bin, not firmware.bin or the -full one";
  }
  return { file, version: [0x29, 0x2A, 0x2B].map((o) => h.getUint8(o)).join("."), board: h.getUint8(0x28), size: h.byteLength };
}

/** Why the image can't go on this board, or "". */
export function imageProblem(img: DriverImage, i: number): string {
  const d = robot.drivers?.drv[i];
  if (!d || (d.link === "Offline" && !d.inbl)) return "not answering";
  if (d.board && d.board !== img.board) return "the image is for another kind of board";
  if (d.proto && !d.bl) return "no CAN bootloader: update it once over USB";
  return "";
}

/** Per board: what its update is doing. */
export const fw = $state({
  rows: [{ state: "", text: "", pct: 0 }, { state: "", text: "", pct: 0 }] as { state: "" | "wait" | "run" | "ok" | "fail"; text: string; pct: number }[],
});

export async function updateFirmware(img: DriverImage, boards: number[]): Promise<void> {
  if (drv.busy || !robot.drivers) return;
  for (const i of boards) {
    const why = imageProblem(img, i);
    if (why) { toast(`${SIDES[i]} board: ${why}`, false); return; }
  }
  const which = boards.length > 1 ? "both boards" : `the ${SIDES[boards[0]].toLowerCase()} board`;
  if (!await ask(`Put firmware ${img.version} on ${which}?`, "The motors stop. About 15 s for each board: keep the power on and this page open.", "Update")) return;
  if (balancing()) { toast("Pause first", false); return; }
  drv.busy = "Driver firmware";
  drv.stop = false;
  for (const i of boards) fw.rows[i] = { state: "wait", text: "Waiting", pct: 0 };
  for (const i of boards) {
    fw.rows[i] = { state: "run", text: "Sending to the robot", pct: 0 };
    try {
      const r = await fetch(`/driver-firmware?node=${i + 1}`, { method: "POST", body: img.file, headers: ownerHeader() });
      if (!r.ok) throw new Error(await r.text());
      await until((m) => m.upd.node === i + 1 && m.upd.busy, 3000, "it didn't start").catch(() => {});
      await until((m) => m.upd.node === i + 1 && !m.upd.busy, 120000, "no result after 2 min",
        (m) => { if (m.upd.node === i + 1) fw.rows[i] = { state: "run", text: m.upd.text, pct: m.upd.pct }; });
      const u = now().upd;
      fw.rows[i] = { state: u.ok ? "ok" : "fail", text: u.ok ? `Updated to ${img.version}` : u.text, pct: u.ok ? 100 : u.pct };
      log(`Driver firmware, ${SIDES[i].toLowerCase()}: ${u.text}`);
      if (!u.ok) break;
    } catch (e) {
      fw.rows[i] = { state: "fail", text: (e as Error).message, pct: 0 };
      log(`Driver firmware, ${SIDES[i].toLowerCase()}: ${(e as Error).message}`);
      break;
    }
  }
  for (const i of boards) if (fw.rows[i].state === "wait") fw.rows[i] = { state: "", text: "", pct: 0 };
  drv.busy = "";
}

export function leaveBootloader(boards: number[]): void {
  for (const i of boards) sendTo(i + 1, { op: "cmd", c: BL_START, a: 0 });
  log("Leave bootloader");
}
