// Updating this robot's own firmware (Updates tab): the file is checked here,
// sent to POST /firmware, and the robot restarts into it. Then the page waits
// for the robot to come back and checks that it runs the new version. If the
// new firmware doesn't start, the robot goes back to the old one by itself
// (firmware/src/app/Ota.cpp).
import { robot } from "./robot.svelte";
import { drv } from "./drivers.svelte";
import { log } from "./log.svelte";
import { ownerHeader } from "./people.svelte";

export type Step = "send" | "restart" | "reconnect" | "check";
export const STEPS: Step[] = ["send", "restart", "reconnect", "check"];

export interface FirmwareFile { file: File; version: string; size: number; built: string }

export const ota = $state({
  phase: "idle" as "idle" | "file" | "run" | "done" | "fail",
  image: null as FirmwareFile | null,
  /** Why the chosen file can't be used. */
  bad: "",
  step: "send" as Step,
  sent: 0,
  rate: 0,      // bytes per second
  started: 0,
  stepSince: 0,
  error: "",
  from: "",
  took: 0,
});

/** ESP32 app image with the robot's marker (firmware/src/app/Ota.cpp); else why not. */
export async function readFirmware(file: File): Promise<FirmwareFile | string> {
  const bytes = new Uint8Array(await file.arrayBuffer()), h = new DataView(bytes.buffer);
  const isApp = bytes.length > 65536 && bytes[0] === 0xE9 && h.getUint16(12, true) === 0x20 && h.getUint32(32, true) === 0xABCD5432;
  if (!isApp) return "Not an app image: use firmware.bin, not firmware.factory.bin";
  const found = new TextDecoder("latin1").decode(bytes).match(/@SBR-FW:([0-9.]+)@/);
  if (!found) return "Not firmware for this robot";
  // The app description: build time at 112, date at 128 (esp_app_desc_t).
  const text = (at: number) => new TextDecoder("latin1").decode(bytes.subarray(at, at + 16)).replace(/\0.*$/s, "");
  return { file, version: found[1], size: bytes.length, built: `${text(128)} ${text(112)}`.trim() };
}

export async function chooseFirmware(file: File): Promise<void> {
  const r = await readFirmware(file);
  ota.phase = "file";
  ota.image = typeof r === "string" ? null : r;
  ota.bad = typeof r === "string" ? r : "";
  ota.error = "";
}

export function cancelFirmware(): void {
  ota.phase = "idle";
  ota.image = null;
  ota.bad = "";
}

/** Compares "0.9.10" and "0.9.9" as numbers. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number), pb = b.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return Math.sign(d);
  }
  return 0;
}

/** What has to be true to start, each with whether it is. */
export function checks(): { text: string; ok: boolean; hard: boolean }[] {
  const t = robot.telemetry, img = ota.image;
  const batt = !t || !t.battKnown ? null : t.battType === 3 ? "DC supply" : t.battPct >= 0 ? `${t.battPct}%` : null;
  // 0.9.2 and older look for the old marker (@SBR-MK2-FW:), so they refuse these images.
  const old = !!robot.info && /^\d/.test(robot.info.fw) && compareVersions(robot.info.fw, "0.9.3") < 0;
  return [
    { text: img ? `Firmware for this robot (${robot.info?.name ?? "SBR"})` : ota.bad, ok: !!img, hard: true },
    ...(old ? [{ text: `${robot.info!.fw} can't take it over Wi-Fi: put it on by USB once`, ok: false, hard: true }] : []),
    { text: t?.state === "balancing" ? "Pause it first" : "Motors paused", ok: !!t && t.state !== "balancing", hard: true },
    { text: drv.busy ? `Wait for: ${drv.busy}` : "No driver update or procedure running", ok: !drv.busy, hard: true },
    { text: batt === null ? "Battery level unknown: keep the power on" : `Power: ${batt}`,
      ok: batt !== null && (t!.battType === 3 || t!.battPct >= 20), hard: false },
  ];
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
function step(s: Step): void { ota.step = s; ota.stepSince = Date.now(); }
function fail(why: string): void {
  ota.phase = "fail";
  ota.error = why;
  log("Firmware: " + why);
}

export async function install(): Promise<void> {
  const img = ota.image;
  if (!img || checks().some((c) => c.hard && !c.ok)) return;
  ota.phase = "run";
  ota.from = robot.info?.fw ?? "";
  ota.started = Date.now();
  ota.sent = 0;
  ota.rate = 0;
  step("send");
  log(`Firmware: installing ${img.version}`);

  // 1. Send (XMLHttpRequest: fetch has no upload progress)
  const ok = await new Promise<boolean>((resolve) => {
    const x = new XMLHttpRequest();
    const t0 = performance.now();
    x.upload.onprogress = (e) => {
      ota.sent = e.loaded;
      const s = (performance.now() - t0) / 1000;
      if (s > 0.3) ota.rate = e.loaded / s;
    };
    x.onload = () => {
      if (x.status === 200) { ota.sent = img.size; resolve(true); return; }
      fail(`The robot refused it: ${x.responseText || x.status}. The old firmware still runs.`);
      resolve(false);
    };
    x.onerror = () => { fail("The connection was lost while sending. The old firmware still runs."); resolve(false); };
    x.open("POST", "/firmware");
    for (const [k, v] of Object.entries(ownerHeader())) x.setRequestHeader(k, v);  // the robot takes only the owner's
    x.send(img.file);
  });
  if (!ok) return;

  // 2. Restart: the robot goes quiet.
  step("restart");
  const t1 = Date.now();
  while (robot.connected && Date.now() - t1 < 15000) await sleep(200);

  // 3. Reconnect: the page reconnects by itself; the phone may have left the Wi-Fi.
  step("reconnect");
  robot.info = null;
  while (!(robot.connected && robot.info)) {
    if (Date.now() - ota.stepSince > 180000) { fail("The robot didn't come back within 3 minutes. Check its power, then reload this page."); return; }
    await sleep(250);
  }

  // 4. Check the version it now runs.
  step("check");
  await sleep(600);
  const running = (robot.info as { fw: string } | null)?.fw ?? "";  // set again since it was cleared
  ota.took = Math.round((Date.now() - ota.started) / 1000);
  if (running === img.version) {
    ota.phase = "done";
    log(`Firmware: updated to ${running} in ${ota.took} s`);
  } else {
    fail(`It runs ${running || "an unknown version"}, not ${img.version}: the new firmware didn't start, so the robot went back to the old one.`);
  }
}
