// Tests the page against the simulated robot: the Drive tab (Resume/Pause,
// touch stick, sliders, the drive settings dialog and profiles, phone layouts,
// themes, the app bar upright), a gamepad
// driving from another tab, a driver setting saved on the boards, both
// firmware updates (with made-up images the simulated robot accepts), and the
// Wi-Fi settings (scan, join, keep its own network, forget, rename, BOOT held).
//
//   python web/build.py --dev           (in another terminal; or --preview)
//   node web/tools/test-page.mjs [http://localhost:5173]

import { launch, sleep } from "./cdp.mjs";

const base = process.argv[2] ?? "http://localhost:5173";
const sim = async () => (await fetch(`${base}/sim/state`)).json();
const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok });
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? `: ${detail}` : ""}`);
}
const near = (a, b, tol = 0.03) => Math.abs(a - b) <= tol;
const fmt = (d) => `x ${d.x.toFixed(2)}, y ${d.y.toFixed(2)}`;
async function until(test, ms) {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(200)) if (await test()) return true;
  return false;
}

// A gamepad the test can move: window.__pad.axes / .buttons.
const FAKE_PAD = `
  window.__pad = { id: "Test pad (STANDARD GAMEPAD)", index: 0, connected: true, axes: [0, 0, 0, 0],
                   buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
  navigator.getGamepads = () => [window.__pad];`;
const ERRORS = `window.__errs = []; addEventListener("error", (e) => __errs.push(e.message));
  addEventListener("unhandledrejection", (e) => __errs.push(String(e.reason)));`;

const { page, close } = await launch();
// Clicks the first visible button whose text starts with this (inside scope).
const press = (text, scope = "document") => page.eval(`(() => {
  const b = [...(${scope}).querySelectorAll("button")].find((b) => b.textContent.trim().startsWith(${JSON.stringify(text)}) && b.offsetParent);
  if (b) b.click(); return !!b; })()`);
const tab = (name) => page.eval(`[...document.querySelectorAll(".tab, .bottomnav button")].find((b) => b.textContent.trim() === ${JSON.stringify(name)} && b.offsetParent).click()`);
const layout = async (label) => { await press(label, `document.querySelector('[aria-label="Layout"]')`); await sleep(200); };
const bigButton = () => page.eval(`document.querySelector(".pausebig button").textContent.trim()`);
// Types into an input (as a person would: Svelte's bind sees it).
const type = (sel, value) => page.eval(`(() => { const i = document.querySelector(${JSON.stringify(sel)});
  i.value = ${JSON.stringify(value)}; i.dispatchEvent(new Event("input", { bubbles: true })); return !!i; })()`);
const text = () => page.eval("document.body.innerText");
const wifi = async () => (await sim()).wifi;
// Puts a made-up file in the file chooser of the card with this title.
const putFile = (card, bytes, name, fill) => page.eval(`(() => {
  const b = new Uint8Array(${bytes}); ${fill}
  const c = [...document.querySelectorAll(".card")].find((e) => e.querySelector("h3")?.textContent.trim() === ${JSON.stringify(card)});
  const inp = c.querySelector("input[type=file]");
  const dt = new DataTransfer(); dt.items.add(new File([b], ${JSON.stringify(name)}));
  inp.files = dt.files; inp.dispatchEvent(new Event("change", { bubbles: true })); })()`);

try {
  await page.init(`localStorage.clear(); ${ERRORS}`);
  await page.device("desktop");
  await page.goto(`${base}/#drive`);
  await sleep(800);

  // ---- Resume / Pause
  if ((await sim()).state !== "paused") { await page.click(".pausebig button"); await sleep(500); }
  if ((await bigButton()).endsWith("Start motors")) {  // e.g. after a driver update
    await page.click(".pausebig button");
    check("Start motors: motors running", await until(async () => (await sim()).boards.every((b) => b.link === "Running"), 2000));
    await sleep(400);
  }
  check("starts paused", (await sim()).state === "paused");
  check("big button says Resume", (await bigButton()).endsWith("Resume"), await bigButton());
  await page.click(".pausebig button");
  check("Resume: robot balancing", await until(async () => (await sim()).state === "balancing", 3000));
  await sleep(300);
  check("big button now says Pause", (await bigButton()).endsWith("Pause"), await bigButton());
  check("state chip says Balancing", await page.eval(`document.querySelector(".appbar .chip").textContent.includes("Balancing")`));

  // ---- One stick: full forward, held still for a second
  const pad = await page.centre(".stick");
  let release = await page.drag(pad, { x: pad.x, y: pad.y - pad.h / 2 }, 1000);
  let s = await sim();
  check("stick forward sends y = 1", near(s.drive.x, 0) && near(s.drive.y, 1), fmt(s.drive));
  check("held still: frames keep coming", s.drive.ageMs < 250, `last ${s.drive.ageMs} ms ago`);
  await sleep(500);
  check("Speed shows m/s and km/h", await page.eval(`(() => { const t = [...document.querySelectorAll(".stat")].find((e) => e.textContent.includes("Speed")).textContent;
    return /m\\/s/.test(t) && /km\\/h/.test(t) && !/^0\\.00/.test(t.replace(/^\\D+/, "")); })()`));
  await release();
  await sleep(150);
  s = await sim();
  check("let go: sends 0", near(s.drive.x, 0) && near(s.drive.y, 0), fmt(s.drive));
  const frames = s.frames;
  await sleep(600);
  check("let go: stops sending", (await sim()).frames === frames);

  release = await page.drag(pad, { x: pad.x + pad.w / 4, y: pad.y }, 300);
  s = await sim();
  check("stick half right sends x = 0.5", near(s.drive.x, 0.5) && near(s.drive.y, 0), fmt(s.drive));
  await release();

  // Speed units: tap switches to mph, and it is remembered
  await page.eval(`[...document.querySelectorAll(".stat")].find((e) => e.textContent.includes("Speed")).click()`);
  await sleep(100);
  check("tap Speed: mph", await page.eval(`[...document.querySelectorAll(".stat")].find((e) => e.textContent.includes("Speed")).textContent.includes("mph")`));
  check("mph remembered", await page.eval(`localStorage.getItem("sbr.speedUnit") === "mph"`));

  // ---- Drive settings: Move expo 50 % (the old SBR's gentle centre): half way gives a quarter
  const DLG = `document.querySelector('[role="dialog"][aria-label="Drive settings"]')`;
  const setRange = (label, v) => page.eval(`(() => { const l = [...${DLG}.querySelectorAll(".dsl")]
      .find((e) => e.querySelector("span").textContent === ${JSON.stringify(label)});
    const i = l.querySelector("input"); i.value = ${v}; i.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
  await page.click('[aria-label="Drive settings"]');
  await sleep(150);
  check("drive settings: dialog opens", await page.eval(`!!${DLG}`));
  check("drive settings: opens on this scheme", await page.eval(`${DLG}.querySelector('[aria-checked="true"]').textContent === "Stick"`));
  await setRange("Move expo", 50);
  await sleep(100);
  check("drive settings: shows 'changed'", await page.eval(`${DLG}.querySelector(".chip")?.textContent === "changed"`));
  await press("Save as", DLG);
  await sleep(100);
  await type('[aria-label="Profile name"]', "Gentle");
  await press("Save", DLG);
  await sleep(100);
  check("profile saved and chosen", await page.eval(`localStorage.getItem("sbr.driveProfile") === "Gentle"
    && "Gentle" in JSON.parse(localStorage.getItem("sbr.driveProfiles"))`));
  await page.eval(`dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))`);
  await sleep(100);
  check("Escape closes it", await page.eval(`!${DLG}`));
  release = await page.drag(pad, { x: pad.x, y: pad.y - pad.h / 4 }, 300);
  s = await sim();
  check("Move expo 50 %: half forward sends 0.25", near(s.drive.y, 0.25), fmt(s.drive));
  await release();
  // Other schemes keep their own feel
  await layout("Move+Turn");
  await page.click('[aria-label="Drive settings"]');
  await sleep(150);
  check("Move+Turn has its own feel", await page.eval(`(() => { const l = [...${DLG}.querySelectorAll(".dsl")]
    .find((e) => e.querySelector("span").textContent === "Move expo"); return l.querySelector("b").textContent === "0%"; })()`));
  await page.eval(`(() => { const s = ${DLG}.querySelector("select"); s.value = "Default"; s.dispatchEvent(new Event("change", { bubbles: true })); })()`);
  await press("Done", DLG);
  await sleep(150);
  check("Default profile back, dialog closed", await page.eval(`!${DLG} && localStorage.getItem("sbr.driveProfile") === "Default"`));
  await layout("Stick");

  // ---- Move+Turn sliders
  await layout("Move+Turn");
  const move = await page.centre(".slider:not(.across)");
  const turn = await page.centre(".slider.across");
  release = await page.drag(move, { x: move.x, y: move.y - move.h * 0.37 }, 300);
  s = await sim();
  check("Move+Turn: Move up sends y = 1", near(s.drive.y, 1) && near(s.drive.x, 0), fmt(s.drive));
  await release();
  release = await page.drag(turn, { x: turn.x - turn.w * 0.35, y: turn.y }, 300);
  s = await sim();
  check("Move+Turn: Turn left sends x = -1", near(s.drive.x, -1) && near(s.drive.y, 0), fmt(s.drive));
  await release();
  await sleep(150);
  check("Move+Turn: let go sends 0", near((await sim()).drive.x, 0));

  // ---- Tank: left wheel only, full forward = half move, half turn right
  await layout("Tank");
  const left = await page.centre(".slider");
  release = await page.drag(left, { x: left.x, y: left.y - left.h * 0.37 }, 300);
  s = await sim();
  check("Tank: left wheel up sends x 0.5, y 0.5", near(s.drive.x, 0.5) && near(s.drive.y, 0.5), fmt(s.drive));
  await release();

  // ---- Leaving the tab mid-drag stops it
  await layout("Stick");
  release = await page.drag(pad, { x: pad.x, y: pad.y - pad.h / 2 }, 300);
  await tab("Tune");
  await sleep(200);
  s = await sim();
  check("leaving the tab while driving sends 0", near(s.drive.y, 0), fmt(s.drive));
  await release();
  check("Pause button in the app bar on other tabs", await page.eval(`(() => { const p = document.querySelector(".pill"); return !!p && !!p.offsetParent && p.textContent.includes("Pause"); })()`));
  await tab("Drive");
  await sleep(300);

  // ---- Pause
  await page.click(".pausebig button");
  check("Pause: robot paused", await until(async () => (await sim()).state === "paused", 1500));

  // ---- Phone upright: everything on one screen
  await page.device("pixel6");
  await page.goto(`${base}/#drive`);
  await sleep(600);
  let p = await page.centre(".stick");
  check("upright: stick a good size", p.w > 300, `${Math.round(p.w)} px`);
  check("upright: Pause button on screen", await page.eval(`document.querySelector(".pausebig button").getBoundingClientRect().bottom <= innerHeight - 60`));
  check("upright: no scrolling", await page.eval(`document.documentElement.scrollHeight <= innerHeight + 1`));
  check("upright: battery shows % and volts", await page.eval(`(() => { const b = document.querySelector(".appbar .batt");
    return !!b?.offsetParent && /%/.test(b.textContent) && / V/.test(b.textContent); })()`));
  await tab("Tune");
  await sleep(200);
  check("upright: full screen button on other tabs", await page.eval(`!!document.querySelector(".appbar .fullbtn")?.offsetParent`));
  check("upright: app bar fits", await page.eval(`(() => { const a = document.querySelector(".appbar");
    const n = a.querySelector(".name");
    return [...a.children].every((e) => e.getBoundingClientRect().right <= innerWidth + 0.5) && a.scrollWidth <= a.clientWidth
      && n.scrollWidth <= n.clientWidth; })()`));
  check("upright Tune: a drawing by each slider, sliders full width", await page.eval(`(() => {
    const ps = [...document.querySelectorAll(".param.hasfig")].filter((e) => e.offsetParent);
    return ps.length >= 4 && ps.every((e) => { const f = e.querySelector(".fig svg"), s = e.querySelector("input[type=range]");
      return f?.getBoundingClientRect().width > 30 && s.getBoundingClientRect().width > e.getBoundingClientRect().width * 0.7; }); })()`));
  await page.click('[aria-label="More settings options"]');
  await sleep(200);
  check("Tune: settings options open as a dialog", await page.eval(`(() => { const d = document.querySelector(".modal, [role=dialog]");
    return !!d?.offsetParent && /Save to a file/.test(d.textContent) && /Factory defaults/.test(d.textContent); })()`));
  await press("Done", `document.querySelector(".modal, [role=dialog]")`);
  await sleep(200);
  check("Tune: Done closes it", await page.eval(`!document.querySelector(".modal, [role=dialog]")?.offsetParent`));
  await tab("Info");
  await sleep(200);
  check("Info: lights for the controller board and the motor drivers", await page.eval(`(() => {
    const h = [...document.querySelectorAll("h4")].map((e) => e.textContent); return h.some((t) => t.startsWith("Controller board"))
      && h.some((t) => t.startsWith("Motor drivers")); })()`));
  await tab("Settings");
  await sleep(200);
  await page.eval(`document.querySelector('.theme[data-th="light"]').click()`);
  await page.eval(`document.querySelector('.sw[aria-label="Orange"]').click()`);
  await sleep(100);
  check("Settings: theme and colour", await page.eval(`document.documentElement.dataset.theme === "light" && document.documentElement.dataset.accent === "orange"
    && localStorage.getItem("sbr.theme") === "light" && getComputedStyle(document.body).backgroundColor !== "rgb(15, 17, 21)"`));
  // Developer mode: the automated tests (Log) only with it on
  const hasTests = () => page.eval(`[...document.querySelectorAll("h3")].some((h) => h.textContent.trim() === "Automated tests")`);
  await tab("Log");
  await sleep(200);
  const testsHidden = !(await hasTests());
  await tab("Settings");
  await sleep(100);
  await page.click("#dev-mode");
  await tab("Log");
  await sleep(200);
  check("developer mode: automated tests only with it on", testsHidden && (await hasTests()) && (await page.eval(`localStorage.getItem("sbr.dev")`)) === "1");
  await tab("Settings");
  await sleep(100);
  await page.click("#dev-mode");
  await tab("Drive");
  await sleep(300);

  // ---- Phone on its side: stick at the right, then moved to the left
  await page.device("pixel6-land");
  await page.goto(`${base}/#drive`);
  await sleep(600);
  p = await page.centre(".stick");
  check("landscape: stick at the right end", p.x > 915 * 0.6, `centre x ${Math.round(p.x)}`);
  check("landscape: stick fits the screen", p.y + p.h / 2 <= 412);
  await page.click('[aria-label="Stick to the other end"]');
  await sleep(200);
  p = await page.centre(".stick");
  check("swap: stick at the left end", p.x < 915 * 0.4, `centre x ${Math.round(p.x)}`);
  await layout("Move+Turn");
  const bars = await page.eval(`[...document.querySelectorAll(".slider")].map((e) => { const b = e.getBoundingClientRect(); return [b.left, b.right]; })`);
  check("landscape Move+Turn: sliders at both ends", bars.length === 2 && bars[0][0] < 100 && bars[1][1] > 915 - 100,
    JSON.stringify(bars.map((b) => b.map(Math.round))));

  // ---- Gamepad (a handheld's own controls): replaces the touch controls, drives on every tab
  await page.init(FAKE_PAD);
  await page.device("retroid");
  await page.goto(`${base}/#drive`);
  await sleep(600);
  await layout("Move+Turn");  // saved settings are cleared on each load
  check("gamepad: chosen by itself", await page.eval(`!!document.querySelector(".padcard")`));
  check("gamepad: touch sliders hidden", await page.eval(`document.querySelectorAll(".slider").length === 0`));
  await page.eval(`__pad.buttons[9] = { pressed: true, value: 1 }`);
  await sleep(100);
  await page.eval(`__pad.buttons[9] = { pressed: false, value: 0 }`);
  check("gamepad Start: resumes", await until(async () => (await sim()).state === "balancing", 3000));
  await page.eval(`__pad.axes = [0, -1, 0.6, 0]`);  // left stick up moves, right stick turns
  await sleep(300);
  s = await sim();
  // The gamepad deadzone (8 % by default) is rescaled: past it, the rest of the travel goes 0 to 1.
  const padDz = (v) => Math.sign(v) * Math.max(0, (Math.abs(v) - 0.08) / 0.92);
  check("gamepad (Move+Turn): left stick up, right stick right", near(s.drive.y, 1) && near(s.drive.x, padDz(0.6)), fmt(s.drive));
  await tab("Tune");
  await page.eval(`__pad.axes = [0, -0.5, 0, 0]`);
  await sleep(400);
  s = await sim();
  check("gamepad drives on the Tune tab", near(s.drive.y, padDz(0.5)) && s.drive.held, fmt(s.drive));
  await tab("Info");
  await sleep(300);
  check("gamepad still driving on the Info tab", (await sim()).drive.held);
  await page.eval(`__pad.axes = [0, 0, 0, 0]`);
  await sleep(100);
  await page.eval(`__pad.buttons[1] = { pressed: true, value: 1 }`);
  await sleep(300);
  check("gamepad B on another tab: pauses", (await sim()).state === "paused");
  await page.eval(`__pad.buttons[1] = { pressed: false, value: 0 }`);
  await tab("Drive");
  await sleep(300);
  await press("Use touch instead");
  await sleep(200);
  check("Use touch: touch controls back", await page.eval(`document.querySelectorAll(".slider").length === 2`));

  // ---- Drivers: a current limit set on both boards, then saved (they restart)
  await page.device("desktop");
  await page.goto(`${base}/#drivers`);
  await sleep(1000);
  const lim0 = (await sim()).boards[0].lim;
  const lim1 = lim0 === 2 ? 2.5 : 2;
  check("Drivers: rows open their dialog", await press("Power", `document.querySelector(".lst")`));
  await sleep(300);
  await page.eval(`(() => { const i = document.querySelector("#lim"); i.value = "${lim1}"; i.dispatchEvent(new Event("input", { bubbles: true })); })()`);
  await press("Set", `document.querySelector('[role="dialog"]')`);
  check("Set: both boards have the new limit", await until(async () => (await sim()).boards.every((b) => b.lim === lim1), 4000));
  check("Set: boards show unsaved", (await sim()).boards.every((b) => b.cfg & 8));
  const jobDone = () => until(() => page.eval(`!document.querySelector(".job")`), 8000);
  check("Set: page job finished", await jobDone());
  check("Set: dialog closed, Save & restart offered", await page.eval(`!document.querySelector('[role="dialog"]') && !!document.querySelector(".savefoot.dirty")`));
  await press("Save & restart");
  await sleep(300);
  await press("Save", `document.querySelector('[role="dialog"]')`);
  check("Save: boards restarted and kept it", await until(async () => (await sim()).boards.every((b) => b.link !== "Offline" && !(b.cfg & 8) && b.lim === lim1), 10000));
  check("Save: page job finished", await jobDone());

  // ---- Robot firmware: a made-up image of the next version; the simulated robot restarts with it
  await page.goto(`${base}/#updates`);
  await sleep(800);
  const next = (await sim()).fw.split(".").map(Number); next[2]++;
  const v = next.join(".");
  await putFile("Robot firmware", 200000, "firmware.bin", `b[0] = 0xE9; const v = new DataView(b.buffer); v.setUint16(12, 0x20, true); v.setUint32(32, 0xABCD5432, true);
    b.set(new TextEncoder().encode("@SBR-FW:${v}@"), 5000);`);
  await sleep(400);
  check("firmware: image accepted", await press("Install"));
  check("firmware: updated and checked", await until(() => page.eval(`document.body.innerText.includes("Updated to ${v}")`), 20000));
  check("firmware: robot runs it", (await sim()).fw === v);
  await press("Done");

  // ---- Driver firmware on both boards
  const dv = "1." + (20 + Math.floor(Math.random() * 50)) + ".0";
  const [a, b2, c] = dv.split(".").map(Number);
  await putFile("Motor driver firmware", 4096, `minifoc_mk2-${dv}.bin`, `const v = new DataView(b.buffer); v.setUint32(0x1C, 0x50414253, true); v.setUint32(0x20, 4096, true);
    b[0x28] = 2; b[0x29] = ${a}; b[0x2A] = ${b2}; b[0x2B] = ${c};`);
  await sleep(400);
  await press("Update to");
  await sleep(300);
  await press("Update", `document.querySelector('[role="dialog"]')`);
  check("driver firmware: no warning while it runs", await page.eval(`(async () => { await new Promise((r) => setTimeout(r, 2500)); return !document.querySelector(".callout.bad"); })()`));
  check("driver firmware: both boards updated", await until(async () => (await sim()).boards.every((b) => b.fw === dv && b.link !== "Offline"), 30000));

  // ---- Wi-Fi (Settings)
  await fetch(`${base}/sim/boot-hold`, { method: "POST" });  // from the defaults
  await tab("Settings");
  await sleep(500);
  check("wifi: own network shown", (await text()).includes("Own network SBR-1A2B"));
  await press("Join a network");
  check("wifi: scan lists networks", await until(async () => (await page.eval(`document.querySelectorAll(".net:not(.othern)").length`)) === 4, 4000));
  check("wifi: odd names shown as they are", (await text()).includes('Odd "name" \\ here'));
  await press("Workshop", `document.querySelector(".nets")`);
  await type("#w-pass", "wrongpass1");
  await press("Join", `document.querySelector('[role="dialog"]')`);
  check("wifi: wrong password says so", await until(async () => (await text()).includes("wrong password"), 4000));
  check("wifi: not joined after it", (await wifi()).sta.state === "off");
  await press("Join a network");
  await sleep(200);
  await press("Workshop", `document.querySelector(".nets")`);
  await type("#w-pass", "workshop1");
  await press("Join", `document.querySelector('[role="dialog"]')`);
  check("wifi: joined", await until(async () => (await wifi()).sta.state === "joined", 4000));
  await sleep(300);
  check("wifi: page shows the address", (await text()).includes("Joined Workshop") && (await text()).includes("sbr-1a2b.local"));
  await page.click("#keep-ap");
  await sleep(200);
  await press("Switch off", `document.querySelector('[role="dialog"]')`);
  check("wifi: own network off while joined", await until(async () => (await wifi()).keepAp === false, 2000));
  await page.click("#keep-ap");
  check("wifi: and back on", await until(async () => (await wifi()).keepAp === true, 2000));
  await press("Forget", `document.querySelector(".settings")`);
  await sleep(200);
  await press("Forget", `document.querySelector('[role="dialog"]')`);
  check("wifi: forgotten", await until(async () => (await wifi()).sta.state === "off", 2000));
  await press("Change…");
  await sleep(200);
  await type("#ap-name", "SBR-Test");
  await press("Save", `document.querySelector('[role="dialog"]')`);
  check("wifi: own network renamed", await until(async () => (await wifi()).ap.name === "SBR-Test", 2000));
  check("wifi: app bar shows the new name", await until(() => page.eval(`document.querySelector(".brand .name").textContent === "SBR-Test"`), 2000));
  await fetch(`${base}/sim/boot-hold`, { method: "POST" });
  check("wifi: BOOT held: back to the defaults", await until(async () => (await text()).includes("Own network SBR-1A2B"), 2000));
  for (let i = 0; i < 2 && (await sim()).state === "paused"; i++) {  // Start motors (after the driver update), then Resume
    await page.eval(`document.querySelector(".appbar .pill").click()`);
    await until(async () => (await sim()).state !== "paused", 1500);
  }
  await until(async () => (await sim()).state === "balancing", 3000);  // waiting to be stood up first: changes still allowed then
  await sleep(300);
  check("wifi: no changes while it runs", await page.eval(`[...document.querySelectorAll(".settings button")].filter((b) => b.textContent.includes("Change")).every((b) => b.disabled)`)
    && (await text()).includes("Pause to change Wi-Fi."));
  await page.eval(`document.querySelector(".settings .lockcover button").click()`);  // the cover's Pause
  check("wifi: the cover's Pause pauses, and the cover goes", await until(async () => (await sim()).state === "paused", 2000)
    && await until(() => page.eval(`!document.querySelector(".lockcover")`), 1000));

  const errs = await page.eval("JSON.stringify(__errs)");
  check("no script errors", errs === "[]", errs);
} finally {
  await close();
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
