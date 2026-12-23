// The page's pictures in the docs (docs/images/page-*.webp), from the
// simulated robot: run the page first (python web/build.py --dev), then
//
//   node web/tools/doc-shots.mjs [http://localhost:5173] [name ...]
//
// Names: see SHOTS below. Default: all of them.

import { mkdirSync, writeFileSync } from "node:fs";
import { DEVICES, launch, sleep } from "./cdp.mjs";

const base = process.argv[2]?.startsWith("http") ? process.argv[2] : "http://localhost:5173";
const only = process.argv.slice(2).filter((a) => !a.startsWith("http"));
const out = new URL("../../docs/images/", import.meta.url);
mkdirSync(out, { recursive: true });

// A Retroid Pocket G2's own controls, sticks a little off centre and R2 part way in.
const RETROID = `window.__pad = { id: "Retroid Pocket Controller (STANDARD GAMEPAD Vendor: 2020 Product: 3001)", index: 0, connected: true, mapping: "standard",
  axes: [0.35, -0.6, 0, 0], buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: i === 7, value: i === 7 ? 0.55 : 0, touched: false })) };
  navigator.getGamepads = () => [window.__pad];
  localStorage.setItem("sbr.handheld", "retroidG2");`;
const click = (text, scope = "document") => `[...${scope}.querySelectorAll("button")].find((b) => b.textContent.trim() === ${JSON.stringify(text)} && b.offsetParent)?.click()`;
const pause = click("Pause", `document.querySelector(".appbar")`);  // the tabs that are locked while it balances
const DIALOG = `document.querySelector('[role="dialog"]')`;
const resume = click("Resume", `(document.querySelector(".pausebig") ?? document)`);  // the simulated robot stays running after this
// Other devices (pretend ones in the simulated robot): one tuning, one asking to drive; then the People dialog
const fake = (q) => `fetch("/sim/fake?${q}", { method: "POST" })`;
const others = [fake("name=Retroid&kind=handheld"), fake("name=Pixel%206&kind=phone&ask=drive")];

// name: [device, scale, tab, steps (scripts run in turn), crop (selector) or none, pad]
const SHOTS = {
  "drive-desktop": ["desktop", 1, "drive", [resume]],
  "drive-phone": ["pixel6", 1.5, "drive", [resume]],
  "drive-landscape": ["pixel6-land", 1.5, "drive", [resume]],
  "drive-gamepad": ["retroid", 1.5, "drive", [resume], null, true],
  "drive-settings": ["desktop", 1, "drive", [`document.querySelector('[aria-label="Drive settings"]').click()`]],
  "controller-buttons": ["desktop", 1, "drive", [click("Settings", `document.querySelector(".padcard")`)], null, true],
  "controller-curves": ["desktop", 1, "drive", [click("Settings", `document.querySelector(".padcard")`), click("Axes", DIALOG),
    `[...${DIALOG}.querySelectorAll(".ax")][5].click()`, click("Points", DIALOG), `${DIALOG}.querySelector(".curve").scrollIntoView({ block: "end" })`], null, true],
  "robot-2d": ["desktop", 2, "drive", [resume], ".rob"],
  "robot-3d": ["desktop", 2, "drive", [resume, click("3D", `document.querySelector(".rob")`)], ".rob"],
  "tune": ["desktop", 1, "tune", [resume, "new Promise((r) => setTimeout(r, 20000))"]],  // the chart fills up
  "speed-curve": ["desktop", 1, "tune", [pause, click("Driving"), click("Edit curve")], '[role="dialog"] .box, .box[role="dialog"]'],
  "tune-settings": ["desktop", 1, "tune", [pause, `document.querySelector('[aria-label="Tune settings"]').click()`]],
  "drivers": ["desktop", 1, "drivers", [pause]],
  "updates": ["desktop", 1, "updates", [pause]],
  "log": ["desktop", 1, "log", [resume]],
  "info": ["desktop", 1, "info", [pause]],
  "settings": ["desktop", 1, "settings", [pause]],
  "people": ["desktop", 1, "drive", [pause, ...others, `document.querySelector(".ppl").click()`,
    `document.querySelectorAll('[role="dialog"] .pt.tun')[0]?.click()`]],
};

const { page, close } = await launch();
try {
  // This browser is the owner throughout: it keeps its device id and key, and sets the password once.
  await fetch(`${base}/sim/owner-reset`, { method: "POST" });
  await page.init(`(() => { const k = ["sbr.id", "sbr.ownerKey"].map((x) => [x, localStorage.getItem(x)]); localStorage.clear();
    for (const [x, v] of k) if (v !== null) localStorage.setItem(x, v); })(); if (location.search.includes("pad")) { ${RETROID} }`);
  await page.device("desktop");
  await page.goto(`${base}/#drive`, 1500);
  await page.eval(`(() => { const [a, b] = document.querySelectorAll('[role="dialog"] input[type=password]');
    for (const i of [a, b]) { i.value = "doc-shots"; i.dispatchEvent(new Event("input", { bubbles: true })); } })()`);
  await sleep(200);
  await page.eval(`[...document.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent.includes("Set password")).click()`);
  await sleep(800);
  for (const [name, [device, scale, tab, steps, crop, pad]] of Object.entries(SHOTS)) {
    if (only.length && !only.includes(name)) continue;
    await page.device(device, scale);
    await page.goto(`${base}/${pad ? "?pad" : ""}#${tab}`, 1500);
    for (const s of steps) { await page.eval(`${s};0`); await sleep(700); }
    await sleep(1500);
    let clip;
    if (crop) {
      const r = await page.centre(crop);
      clip = { x: r.x - r.w / 2, y: r.y - r.h / 2, width: r.w, height: r.h, scale: 1 };
    }
    const shot = await page.call("Page.captureScreenshot", { format: "webp", quality: 82, ...(clip ? { clip } : {}) });
    writeFileSync(new URL(`page-${name}.webp`, out), Buffer.from(shot.data, "base64"));
    console.log(name, DEVICES[device].width, "x", DEVICES[device].height);
    await fetch(`${base}/sim/fake-clear`, { method: "POST" });
  }
} finally {
  await close();
}
