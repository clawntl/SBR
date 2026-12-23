// Tests the page against the simulated robot: the Drive tab (Resume/Pause,
// touch stick, sliders, the drive settings dialog and profiles, phone layouts,
// themes, the app bar upright), a gamepad
// driving from another tab, the Controller dialog (bindings, deadzones), a driver setting saved on the boards, both
// firmware updates (with made-up images the simulated robot accepts), and the
// Wi-Fi settings (scan, join, keep its own network, forget, rename, BOOT held), and several
// people (the owner password, asking and allowing, a second browser watching and tuning).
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
// Every load starts clean, but keeps this browser's device id and owner key: it stays the owner.
const KEEP_ME = `(() => { const k = ["sbr.id", "sbr.ownerKey"].map((x) => [x, localStorage.getItem(x)]); localStorage.clear();
  for (const [x, v] of k) if (v !== null) localStorage.setItem(x, v); })();`;
const ERRORS = `window.__errs = []; addEventListener("error", (e) => __errs.push(e.message));
  addEventListener("unhandledrejection", (e) => __errs.push(String(e.reason)));
  window.__socks = []; window.WebSocket = class extends WebSocket { constructor(...a) { super(...a); if (String(a[0]).endsWith("/ws")) __socks.push(this); } };`;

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
  await fetch(`${base}/sim/owner-reset`, { method: "POST" });  // a fresh install: the first device is the owner
  await page.init(`${KEEP_ME} ${ERRORS}`);
  await page.device("desktop");
  await page.goto(`${base}/#drive`);
  await sleep(800);

  // ---- The first device sets the owner password; the dialog can't be skipped
  const DLG_TITLE = `document.querySelector('[role="dialog"]')?.getAttribute("aria-label") ?? ""`;
  check("people: first device asked to set a password", await until(async () => (await page.eval(DLG_TITLE)) === "Set an owner password", 10000));  // the server may still be compiling the page
  await page.eval(`dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))`);
  await sleep(200);
  check("people: Escape doesn't skip it, no Cancel", (await page.eval(DLG_TITLE)) === "Set an owner password"
    && !(await page.eval(`[...document.querySelectorAll('[role="dialog"] button')].some((b) => b.textContent.trim() === "Cancel")`)));
  const pw2 = (a, b) => page.eval(`(() => { const [x, y] = document.querySelectorAll('[role="dialog"] input[type=password]');
    x.value = ${JSON.stringify(a)}; y.value = ${JSON.stringify(b)}; for (const i of [x, y]) i.dispatchEvent(new Event("input", { bubbles: true })); })()`);
  const setBtn = `[...document.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent.includes("Set password"))`;
  await pw2("secret1", "secret2");
  await sleep(100);
  check("people: two that differ can't be set", await page.eval(`${setBtn}.disabled && document.body.innerText.includes("The two don't match.")`));
  await pw2("secret1", "secret1");
  await sleep(100);
  await page.eval(`${setBtn}.click()`);
  check("people: password set, this device remembered", await until(async () => (await sim()).people.pw && !(await page.eval(DLG_TITLE)), 2000)
    && /^[0-9a-f]{32}$/.test(await page.eval(`localStorage.getItem("sbr.ownerKey")`)));
  check("people: one device: no people chip", await page.eval(`!document.querySelector(".ppl")`));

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

  // ---- The robot card: 2D at first, the words and angles, and something drawn in each view
  const robSays = () => page.eval(`document.querySelector(".rob .says b")?.textContent`);
  // Part of each third of the picture that isn't empty (read in the frame it was drawn in)
  const robInk = () => page.eval(`new Promise((done) => { let n = 0, best = [0, 0, 0]; const look = () => {
    const v = document.querySelector(".rob canvas"), c = document.createElement("canvas"); c.width = 90; c.height = 60;
    const x = c.getContext("2d"); x.drawImage(v, 0, 0, 90, 60);
    best = best.map((b, i) => { const d = x.getImageData(i * 30, 0, 30, 60).data; let k = 0; for (let j = 3; j < d.length; j += 4) if (d[j] > 200) k++; return Math.max(b, k / 1800); });
    ++n < 20 ? requestAnimationFrame(look) : done(best); }; requestAnimationFrame(look); })`);
  check("robot card: 2D at first", await page.eval(`document.querySelector(".rob").classList.contains("flat")`));
  check("robot card: says Balancing", await until(async () => (await robSays()) === "Balancing", 2000), await robSays());
  check("robot card: side lean from its own reading", await page.eval(`/Lean\\+01\\.\\d°/.test(document.querySelector(".rob .angles").textContent)`));
  let ink = await robInk();
  check("robot card: drawn from the side, behind and above", ink.every((v) => v > 0.05), ink.map((v) => v.toFixed(2)).join(", "));
  await press("3D", `document.querySelector(".rob")`);
  await sleep(200);
  ink = await robInk();
  check("robot card: 3D drawn, and remembered", ink[1] > 0.15 && await page.eval(`!document.querySelector(".rob").classList.contains("flat") && localStorage.getItem("sbr.robotView") === "3d"`), ink.map((v) => v.toFixed(2)).join(", "));
  await press("2D", `document.querySelector(".rob")`);

  // ---- One stick: full forward, held still for a second
  const pad = await page.centre(".stick");
  let release = await page.drag(pad, { x: pad.x, y: pad.y - pad.h / 2 }, 1000);
  let s = await sim();
  check("stick forward sends y = 1", near(s.drive.x, 0) && near(s.drive.y, 1), fmt(s.drive));
  check("held still: frames keep coming", s.drive.ageMs < 250, `last ${s.drive.ageMs} ms ago`);
  check("robot card: says Driving forwards", await until(async () => (await robSays()) === "Driving forwards", 1500), await robSays());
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

  // Live numbers keep their length and width: only the digits change, forwards and back
  const readStats = () => page.eval(`[...document.querySelectorAll(".stat")].map((e) => {
    const v = e.querySelector(".v"), r = document.createRange(); r.selectNodeContents(v);
    return { text: v.textContent, under: e.querySelector(".below")?.textContent ?? "", w: Math.round(r.getBoundingClientRect().width * 10) / 10 }; })`);
  const seen = [];
  for (const dy of [-0.5, 0.5]) {
    release = await page.drag(pad, { x: pad.x + pad.w / 4, y: pad.y + dy * pad.h * 0.8 }, 300);
    for (let i = 0; i < 12; i++) { seen.push(await readStats()); await sleep(100); }
    await release();
  }
  const PATTERN = [/^[+−]\d\d\.\d°$/, /^[+−]\d\.\d\dm\/s$/, /^[+−]\d\d\d°\/s$/];
  check("live numbers: a fixed digit pattern", seen.every((a) => a.length === 3 && a.every((x, i) => PATTERN[i].test(x.text)) && /^[+−]\d\d\.\d km\/h$/.test(a[1].under)),
    JSON.stringify(seen.at(-1).map((x) => x.text)));
  check("live numbers: forwards and back both seen", new Set(seen.map((a) => a[1].text[0])).size === 2);
  check("live numbers: the width stays", [0, 1, 2].every((i) => new Set(seen.map((a) => a[i].w)).size === 1),
    JSON.stringify([0, 1, 2].map((i) => [...new Set(seen.map((a) => a[i].w))])));

  // Speed units: a tap goes round four pairs, and the choice is remembered
  const units = async () => { const [, s] = await readStats(); return `${s.text.replace(/^[+−\d.]+/, "")} ${s.under.replace(/^\S+ /, "")}`; };
  const round = [await units()];
  for (let i = 0; i < 4; i++) {
    await page.eval(`document.querySelector(".stat.tap").click()`);
    await sleep(100);
    round.push(await units());
    if (i === 2) check("speed units remembered", await page.eval(`localStorage.getItem("sbr.speedUnit") === "mph-ms"`));
  }
  check("tap Speed: four pairs of units, then round again", round.join(", ") === "m/s km/h, m/s mph, km/h m/s, mph m/s, m/s km/h", round.join(", "));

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
  check("drive settings: shows 'edited'", await page.eval(`${DLG}.querySelector("select").selectedOptions[0].textContent === "Default (edited)"`));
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
  check("robot card: says Paused", await until(async () => (await robSays()) === "Paused", 1500), await robSays());

  // ---- The robot's safety messages (spec §7.7): battery low, empty (stops, won't start), runaway
  const toastSays = (re) => page.eval(`[...document.querySelectorAll(".toast")].some((t) => ${re}.test(t.textContent))`);
  const post = (u) => fetch(`${base}${u}`, { method: "POST" });
  await page.click(".pausebig button");
  await until(async () => (await sim()).state === "balancing", 3000);
  await post("/sim/battery?v=10.1");
  check("battery low: a message, the chip red", await until(() => toastSays("/Battery low/"), 1500)
    && await page.eval(`!!document.querySelector(".chip.batt.bad")`));
  await post("/sim/battery?v=8.9");
  check("battery empty: says it lets go in 5 s", await until(() => toastSays("/lets go in 5 s/"), 1500));
  check("battery empty: still balancing for a while", (await sim()).state === "balancing");
  check("battery empty: motors off after 5 s", await until(async () => (await sim()).state === "tipped", 7000)
    && await until(() => toastSays("/Battery empty: motors off/"), 1500));
  await until(async () => (await bigButton()) === "Resume", 1500);
  await page.click(".pausebig button");
  check("battery empty: won't start", await until(() => toastSays("/charge it first/"), 1500) && (await sim()).state === "tipped");
  await post("/sim/battery");
  await sleep(300);
  await page.click(".pausebig button");
  await until(async () => (await sim()).state === "balancing", 3000);
  await post("/sim/lift");
  check("runaway: lifted while balancing, motors off and said", await until(async () => (await sim()).state === "tipped", 1500)
    && await until(() => toastSays("/Wheels ran away/"), 1500));
  await until(async () => (await bigButton()) === "Resume", 1500);
  await page.click(".pausebig button");
  await until(async () => (await sim()).state === "balancing", 3000);
  await page.click(".pausebig button");
  await until(async () => (await sim()).state === "paused", 1500);

  // ---- A hello the robot lost (firmware before 0.11.0 could): the page says it again and is the owner
  await post("/sim/drop-hello");
  await page.goto(`${base}/#drive`, 300);
  await sleep(4000);  // the previous load's connection has closed by then
  check("people: a lost hello is said again, still the owner", (await sim()).people.ownerHere);

  // ---- The battery pulled and put back, the page left open: the old connection gets no goodbye, so
  // the browser holds its close event back for a minute. The page must be back long before that.
  const online = () => page.eval(`!!document.querySelector(".conn.on")`);
  const back = async () => (await sim()).people.ownerHere && await online();
  await post("/sim/battery-pulled?ms=2000");
  check("battery pulled: the page says it's offline", await until(async () => !(await online()), 6000));
  check("battery pulled: back by itself, still the owner", await until(back, 8000));
  await post("/sim/battery-pulled?ms=4500");
  await until(async () => !(await online()), 6000);
  await page.eval(`document.dispatchEvent(new Event("visibilitychange"))`);  // back from the phone's sign-in page
  check("battery pulled: back again after leaving the page", await until(back, 8000));
  // The old connection's close event, which the browser holds back for a minute: now, so the test needn't wait
  await page.eval(`__socks.slice(0, -1).forEach((s) => s.dispatchEvent(new CloseEvent("close")))`);
  await sleep(300);
  check("battery pulled: the old connection's late close changes nothing", await online()
    && await page.eval(`__socks.length >= 3 && __socks.at(-1).readyState === 1`));
  await page.click(".pausebig button");
  check("battery pulled: Resume works", await until(async () => (await sim()).state === "balancing", 3000));
  await page.click(".pausebig button");
  await until(async () => (await sim()).state === "paused", 1500);

  // ---- Phone upright: everything on one screen
  await page.device("pixel6");
  await page.goto(`${base}/#drive`);
  await sleep(600);
  let p = await page.centre(".stick");
  check("upright: stick a good size", p.w > 300, `${Math.round(p.w)} px`);
  check("upright: Pause button on screen", await page.eval(`document.querySelector(".pausebig button").getBoundingClientRect().bottom <= innerHeight - 60`));
  check("upright: room for the robot card", await page.eval(`(() => { const o = document.querySelector(".rob").getBoundingClientRect(), k = document.querySelector(".controls").getBoundingClientRect(); return o.height >= 130 && o.bottom <= document.querySelector(".stick").getBoundingClientRect().top && k.top > 0; })()`));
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
  check("upright Tune: live numbers not cut off", await page.eval(`[...document.querySelectorAll(".stat .v")].every((e) => e.scrollWidth <= e.clientWidth)`));
  // The save bar: gone with nothing unsaved (it once sat on the tab bar, doing nothing), there after a change
  const bar = () => page.eval(`(() => { const b = document.querySelector(".savebar"), r = b.getBoundingClientRect(), v = getComputedStyle(b).visibility;
    return { off: v === "hidden" && r.top >= innerHeight,
      on: v === "visible" && r.bottom <= document.querySelector(".bottomnav").getBoundingClientRect().top }; })()`);
  const slider = `document.querySelector(".param input[type=range]")`;
  const was = await page.eval(`${slider}.value`);
  check("upright Tune: no save bar with nothing unsaved", (await bar()).off);
  await page.eval(`(() => { const i = ${slider}; i.value = Number(i.value) + 10 * Number(i.step); i.dispatchEvent(new Event("input", { bubbles: true })); i.dispatchEvent(new Event("change", { bubbles: true })); })()`);
  check("a change: the save bar shows, above the tabs", await until(async () => (await bar()).on, 2000));
  await press("Revert", `document.querySelector(".savebar")`);
  check("Revert: the save bar goes", await until(async () => (await bar()).off, 2000));
  check("Revert: the old value is back", await until(async () => (await page.eval(`${slider}.value`)) === was, 2000));
  await page.click('[aria-label="Tune settings"]');
  await sleep(200);
  check("Tune: settings options open as a dialog", await page.eval(`(() => { const d = document.querySelector(".modal, [role=dialog]");
    return !!d?.offsetParent && /Save to a file/.test(d.textContent) && /Factory defaults/.test(d.textContent); })()`));
  await press("Done", `document.querySelector(".modal, [role=dialog]")`);
  await sleep(200);
  check("Tune: Done closes it", await page.eval(`!document.querySelector(".modal, [role=dialog]")?.offsetParent`));

  // ---- Tune profiles (on the robot): pick, change marks, Save as, rename, copy, delete, lock
  const TDLG = `document.querySelector('[role="dialog"]')`;
  const profSel = `document.querySelector(".tprof select")`;
  const pickProf = (n) => page.eval(`(() => { const s = ${profSel}; s.value = ${JSON.stringify(n)}; s.dispatchEvent(new Event("change", { bubbles: true })); })()`);
  check("profiles: Normal and Safe, Normal in use", await until(async () => (await page.eval(`[...${profSel}.options].map((o) => o.value).join()`)) === "Normal,Safe"
    && (await sim()).profile === "Normal", 3000));
  await pickProf("Safe");
  check("profiles: Safe in use, its top speed applied", await until(async () => { const r = await sim(); return r.profile === "Safe" && r.values.vMax === 0.4; }, 3000)
    && await until(() => page.eval(`${profSel}.value === "Safe"`), 2000));
  await page.eval(`(() => { const i = ${slider}; i.value = Number(i.value) + 10 * Number(i.step); i.dispatchEvent(new Event("input", { bubbles: true })); i.dispatchEvent(new Event("change", { bubbles: true })); })()`);
  check("a change on Safe: marked on its group and setting, Save as offered but not Save", await until(() => page.eval(`(() => {
    const bar = document.querySelector(".savebar"), btns = [...bar.querySelectorAll("button")].map((b) => b.textContent.trim());
    return !!document.querySelector(".seg.groups button.on.mark") && !!document.querySelector(".param.chg")
      && btns.includes("Save as…") && !btns.includes("Save") && /\(edited\)/.test(${profSel}.selectedOptions[0].textContent); })()`), 2000),
    await page.eval(`JSON.stringify({ mark: !!document.querySelector(".seg.groups button.on.mark"), chg: !!document.querySelector(".param.chg"),
      btns: [...document.querySelector(".savebar").querySelectorAll("button")].map((b) => b.textContent.trim()), opt: ${profSel}.selectedOptions[0].textContent,
      opts: [...${profSel}.options].map((o) => o.textContent + (o.selected ? "*" : "")), bar: getComputedStyle(document.querySelector(".savebar")).visibility })`));
  await press("Save as", `document.querySelector(".savebar")`);
  await sleep(200);
  await type("#as-name", "Kitchen floor");
  await press("Save", TDLG);
  check("Save as: a new profile, in use, nothing unsaved", await until(async () => { const r = await sim();
    return r.profile === "Kitchen floor" && r.profiles.length === 3 && !r.profiles[2].def; }, 3000)
    && await until(() => page.eval(`getComputedStyle(document.querySelector(".savebar")).visibility === "hidden"`), 2000));
  // ---- Braking and the speed curve (Driving), saved with the profile
  await press("Driving", `document.querySelector(".seg.groups")`);
  await sleep(150);
  const rows = `[...document.querySelectorAll(".param .name")].map((n) => n.firstChild.textContent.trim())`;
  check("Driving: Braking under Acceleration, then the speed curve", (await page.eval(`${rows}.join()`)) === "Top speed,Acceleration,Braking,Speed curve,Turn rate",
    await page.eval(`${rows}.join()`));
  check("speed curve: on as it comes (0.20 s, Expo 50%)", await until(async () => JSON.stringify((await sim()).curve) === `{"on":true,"t":0.2,"ex":50,"adv":false,"pts":[]}`, 2000));
  const CDLG = `document.querySelector('[role="dialog"][aria-label="Speed curve"]')`;
  const slideTo = (label, v) => page.eval(`(() => { const i = [...${CDLG}.querySelectorAll(".cs")].find((l) => l.textContent.trim().startsWith(${JSON.stringify(label)})).querySelector("input");
    i.value = ${v}; i.dispatchEvent(new Event("input", { bubbles: true })); return i.disabled; })()`);
  await press("Edit curve");
  await sleep(200);
  check("speed curve: no deadzone, the time under the graph", await page.eval(`!/Deadzone/.test(${CDLG}.textContent) && !${CDLG}.querySelector(".now")
    && ${CDLG}.querySelectorAll(".hd").length === 1 && ${CDLG}.querySelector(".axis").textContent.endsWith("0.20 s")`));
  await slideTo("Time", 0.35);
  await slideTo("Expo", 20);
  check("speed curve: the sliders change it on the robot", await until(async () => { const c = (await sim()).curve; return c.t === 0.35 && c.ex === 20; }, 2000));
  await press("Points", CDLG);
  await sleep(150);
  await slideTo("Point speed", 40);
  check("speed curve: points", await until(async () => { const c = (await sim()).curve; return c.adv && c.pts.length === 4 && c.pts[1][1] === 40 && c.pts[3].join() === "100,100"; }, 2000),
    JSON.stringify((await sim()).curve));
  // Its last point stays at 100%: dragged down it doesn't move
  await page.eval(`(() => { const s = ${CDLG}.querySelector("svg"), r = s.getBoundingClientRect(), at = (x, y, type) => s.dispatchEvent(new PointerEvent(type,
      { bubbles: true, pointerId: 1, pointerType: "touch", clientX: r.left + r.width * x / 100, clientY: r.top + r.height * y / 100 }));
    s.setPointerCapture = () => {}; at(93, 7, "pointerdown"); at(93, 60, "pointermove"); at(93, 60, "pointerup"); })()`);
  await sleep(300);
  check("speed curve: it always ends at the speed asked for", (await sim()).curve.pts[3].join() === "100,100"
    && await page.eval(`[...${CDLG}.querySelectorAll(".cs input")].slice(1).every((i) => i.disabled)`));
  check("speed curve: the dialog fits", await page.eval(`(() => { const b = ${CDLG}.querySelector(".body"); return b.scrollWidth <= b.clientWidth; })()`));
  await press("Done", CDLG);
  check("speed curve: one unsaved change, on its row and group", await until(() => page.eval(`/^1 unsaved/.test(document.querySelector(".savebar").textContent.trim())
    && document.querySelectorAll(".param.chg").length === 1 && !!document.querySelector(".seg.groups button.on.mark")`), 2000));
  await press("Revert", `document.querySelector(".savebar")`);
  check("speed curve: Revert puts it back", await until(async () => { const c = (await sim()).curve; return c.t === 0.2 && !c.adv; }, 2000)
    && await until(async () => (await bar()).off, 2000));
  await page.click("#v-curve");
  check("speed curve: off, and Edit curve with it", await until(async () => (await sim()).curve.on === false, 2000)
    && await page.eval(`[...document.querySelectorAll(".param button")].find((b) => b.textContent.trim() === "Edit curve").disabled`));
  await press("Save", `document.querySelector(".savebar")`);  // the first one that starts so: Save as
  await sleep(200);
  await press("Cancel", TDLG);
  await page.eval(`[...document.querySelectorAll(".savebar button")].find((b) => b.textContent.trim() === "Save").click()`);
  check("speed curve: saved with the profile", await until(async () => (await bar()).off, 3000));
  await pickProf("Normal");
  check("speed curve: Normal has its own", await until(async () => (await sim()).curve.on === true, 3000)
    && await until(() => page.eval(`${profSel}.value === "Normal" && document.querySelector("#v-curve").checked`), 2000));
  await pickProf("Kitchen floor");
  check("speed curve: and this profile its own", await until(async () => (await sim()).curve.on === false, 3000));
  await page.click('[aria-label="Help: Speed curve"]');
  await sleep(150);
  await press("Use the default", TDLG);
  await press("Done", TDLG);
  check("speed curve: Use the default", await until(async () => (await sim()).curve.on === true, 2000));
  // From a settings file: shown in the list, set on Import
  await page.eval(`(() => { const inp = document.querySelector('input[type=file][accept*="json"]'), dt = new DataTransfer();
    dt.items.add(new File([JSON.stringify({ type: "ebs-sbr-settings", format: 2, settings: { brake: 1.2 }, curve: { on: true, t: 0.4, ex: 0, adv: false, pts: [] } })], "s.json"));
    inp.files = dt.files; inp.dispatchEvent(new Event("change", { bubbles: true })); })()`);
  check("import: the speed curve in the list", await until(() => page.eval(`/Speed curve\\s*0.20 s, Expo 50%\\s*→\\s*0.40 s, Expo 0%/.test(${TDLG}?.textContent ?? "")`), 2000),
    await page.eval(`${TDLG}?.querySelector("table")?.textContent ?? "no dialog"`));
  await press("Import", `${TDLG}.querySelector(".actions")`);
  check("import: braking and the curve set", await until(async () => { const r = await sim(); return r.values.brake === 1.2 && r.curve.t === 0.4 && r.curve.ex === 0; }, 2000));
  await press("Revert", `document.querySelector(".savebar")`);
  await until(async () => (await bar()).off, 2000);
  await press("Balance", `document.querySelector(".seg.groups")`);
  await sleep(150);
  // Tune settings: rename, copy, delete
  await page.click('[aria-label="Tune settings"]');
  await sleep(200);
  check("Tune settings: Normal's rename and delete greyed out without developer mode", await page.eval(`(() => {
    const d = ${TDLG}; return d.querySelector('[aria-label="Rename Normal"]').disabled && d.querySelector('[aria-label="Delete Normal"]').disabled
      && !d.querySelector('[aria-label="Rename Kitchen floor"]').disabled; })()`));
  await page.click('[aria-label="Rename Kitchen floor"]');
  await sleep(150);
  await type(".tpname", "Lino");
  await page.eval(`${TDLG}.querySelector(".tpname").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))`);
  check("rename: kept on the robot, still in use", await until(async () => (await sim()).profile === "Lino", 3000)
    && await until(() => page.eval(`!!${TDLG}.querySelector('[aria-label="Copy Lino"]')`), 2000));
  await page.click('[aria-label="Copy Lino"]');
  check("copy: right after it, as an ordinary profile", await until(async () => (await sim()).profiles.map((p) => p.name).join() === "Normal,Safe,Lino,Lino copy", 3000));
  await sleep(200);
  await page.eval(`${TDLG}.querySelector(".tpname")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
  await sleep(150);
  check("Escape in the name box leaves the dialog open", await page.eval(`!!${TDLG}`));
  await page.click('[aria-label="Delete Lino"]');
  await sleep(200);
  await press("Delete", `[...document.querySelectorAll('[role="dialog"]')].pop()`);
  check("delete the one in use: the first left is used", await until(async () => { const r = await sim();
    return r.profile === "Normal" && r.profiles.map((p) => p.name).join() === "Normal,Safe,Lino copy"; }, 3000)
    && await until(() => page.eval(`${profSel}.value === "Normal" && !!document.querySelector('.tplock input')`), 2000));
  // Lock: from the dialog; the sliders grey out
  await page.click('.tplock input');
  await press("Done", TDLG);
  await sleep(200);
  check("lock: sliders and buttons can't be used, kept on this device", await page.eval(`document.querySelector(".param input[type=range]").disabled
    && document.querySelector(".param .step").disabled && localStorage.getItem("sbr.tuneLock") === "1"`));
  await page.click('[aria-label="Unlock the settings"]');
  await sleep(150);
  check("unlock from the card", await page.eval(`!document.querySelector(".param input[type=range]").disabled`));
  // Developer mode: defaults can be deleted, made and put back
  await tab("Settings");
  await sleep(100);
  await page.click("#dev-mode");
  await tab("Tune");
  await sleep(200);
  await page.click('[aria-label="Tune settings"]');
  await sleep(200);
  check("developer mode: Safe can be deleted", await until(() => page.eval(`!${TDLG}.querySelector('[aria-label="Delete Safe"]').disabled`), 3000),
    await page.eval(`JSON.stringify({ dlg: !!${TDLG}, rows: [...document.querySelectorAll(".tprow")].map((r) => r.textContent.trim()), lock: localStorage.getItem("sbr.tuneLock"), dev: localStorage.getItem("sbr.dev") })`));
  await page.click('[aria-label="Delete Safe"]');
  await sleep(200);
  await press("Delete", `[...document.querySelectorAll('[role="dialog"]')].pop()`);
  check("developer mode: Safe deleted", await until(async () => (await sim()).profiles.map((p) => p.name).join() === "Normal,Lino copy", 3000)
    && await until(() => page.eval(`!${TDLG}.querySelector('[aria-label="Delete Safe"]')`), 2000));
  await press("Put defaults back", TDLG);
  await sleep(200);
  await press("Put back", `[...document.querySelectorAll('[role="dialog"]')].pop()`);
  check("Put defaults back: Safe again", await until(async () => (await sim()).profiles.map((p) => `${p.name}${p.def ? "*" : ""}`).join() === "Normal*,Safe*,Lino copy", 3000));
  await press("Done", TDLG);
  await tab("Settings");
  await sleep(100);
  await page.click("#dev-mode");
  await tab("Tune");
  await sleep(200);
  // ---- Zero the IMU: live checks, a failure said in the dialog, then the offsets before and after
  const ZDLG = `document.querySelector('[role="dialog"][aria-label="Zero the IMU"]')`;
  await press("Zero", `document.querySelector(".a-imu")`);
  await sleep(300);
  if (await page.eval(`[...${ZDLG}.querySelectorAll("button")].some((b) => b.textContent.trim() === "Pause")`)) { await press("Pause", ZDLG); await sleep(300); }
  check("Zero: live checks (paused, resting, still)", await until(() => page.eval(`${ZDLG}.querySelectorAll(".zck").length === 3
    && ${ZDLG}.querySelector(".zck.ok")?.textContent.includes("Motors paused") && ${ZDLG}.textContent.includes("°/s")`), 2000));
  await fetch(`${base}/sim/zero-moves`, { method: "POST" });
  await press("Zero IMU", ZDLG);
  check("Zero: it moved, said in the dialog with Try again, no toast", await until(() => page.eval(`/It moved/.test(${ZDLG}.querySelector(".callout")?.textContent ?? "")
    && [...${ZDLG}.querySelectorAll("button")].some((b) => b.textContent.trim() === "Try again")`), 5000)
    && await page.eval(`!/IMU not zeroed/.test(document.querySelector(".toast")?.textContent ?? "")`));
  await press("Try again", ZDLG);
  await sleep(200);
  await press("Zero IMU", ZDLG);
  check("Zero: done, offsets before and after", await until(() => page.eval(`${ZDLG}?.querySelectorAll(".ztab tbody tr").length === 3
    && /Zeroed and saved/.test(${ZDLG}.textContent)`), 5000));
  await press("Done", ZDLG);
  await sleep(200);
  check("Zero: Done closes it", await page.eval(`!${ZDLG}`));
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
  // A test whose drive step may fail: a fall ends that step only, and its recording is still saved
  await tab("Drive");
  if ((await sim()).state !== "balancing") await page.click(".pausebig button");
  await until(async () => (await sim()).state === "balancing", 3000);
  await tab("Log");
  await sleep(200);
  const small = { type: "sbr-test", format: 1, name: "Fall", steps: [
    { record: 2, name: "a", background: true }, { set: { vMax: 0.5 } }, { drive: [0.4, 1], for: 1.5 }, { return: 0.5 }, { saveRecording: "a" },
    { record: 4, name: "r", background: true }, { drive: [0, 0.5], for: 3, else: "continue" }, { saveRecording: "r" }, { mark: "went on" }] };
  await page.eval(`(() => { const make = URL.createObjectURL; URL.createObjectURL = (b) => { b.text?.().then((t) => window.__saved = t); return make.call(URL, b); }; })()`);
  const testCard = `document.querySelector(".tests")`;
  const startFile = async (t) => {
    await page.eval(`(() => { window.__saved = null; const inp = ${testCard}.querySelector("input[type=file]"), dt = new DataTransfer();
      dt.items.add(new File([${JSON.stringify(JSON.stringify(t))}], "test.json")); inp.files = dt.files; inp.dispatchEvent(new Event("change", { bubbles: true })); })()`);
    await sleep(300);
    await press("Start", testCard);
    await sleep(300);
    await press("Start", `document.querySelector('[role="dialog"]')`);
  };
  const testShows = (text, ms = 8000) => until(() => page.eval(`document.querySelector(".tnow")?.innerText.includes(${JSON.stringify(text)})`), ms);
  await startFile(small);
  const from = await sim();
  await testShows("Back to where it started", 6000);
  const gone = await sim();
  await testShows("Drive: turn 0, move 0.5", 20000);
  const home = await sim();
  const cm = (s) => Math.round(100 * Math.hypot(s.x - from.x, s.y - from.y)), turned = Math.abs(((home.heading - from.heading + 540) % 360) - 180);
  check("tests: it drives back to where the run began, facing as it did", cm(gone) > 20 && cm(home) < 6 && turned < 4, `${cm(gone)} cm away, then ${cm(home)} cm and ${turned.toFixed(1)} deg`);
  await sleep(1500);
  await fetch(`${base}/sim/lift`, { method: "POST" });
  await until(() => page.eval("!!window.__saved"), 15000);
  const fallen = await page.eval(`(() => { const r = JSON.parse(window.__saved ?? "null"); return r && { steps: r.steps.map((s) => s.result), note: r.steps[6].note, back: r.steps[3].note, stopped: r.stopped, rows: (r.recordings.r ?? "").split("\\n").length }; })()`);
  check("tests: a fall ends only its own step, its recording is saved", fallen?.steps.join() === "ok,ok,ok,ok,ok,ok,fail,ok,ok" && fallen.note === "it stopped balancing" && !fallen.stopped && fallen.rows > 100, JSON.stringify(fallen));
  // Runs: each one can be done again, and what goes wrong ends only its own
  const testRows = () => page.eval(`[...document.querySelectorAll(".truns li")].map((l) => l.className.split(" ")[0] + ":" + (l.querySelector("small")?.textContent ?? ""))`);
  const testCanGo = () => page.eval(`(() => { const b = [...document.querySelectorAll(".tnow .btn")].find((b) => b.textContent.trim() === "Continue"); return !!b && !b.disabled; })()`);
  const testGoOn = async () => { await until(testCanGo, 5000); await press("Continue", testCard); };
  const standUp = async () => { if ((await sim()).state !== "balancing") { await press("Resume"); await until(async () => (await sim()).state === "balancing", 5000); } };
  const testRun = (name, secs) => [{ run: name, place: "BACK LEFT corner", say: "Facing the front." }, { set: { vMax: 0.5 } }, { record: 2, name, background: true },
    { drive: [0, 0.5], for: secs }, { return: 0.5 }, { saveRecording: name }];
  await standUp();
  const vMaxWas = (await page.eval(`JSON.parse(window.__saved).settings.values.vMax`));
  await startFile({ type: "sbr-test", format: 1, name: "Runs", steps: [{ say: "Get ready." }, ...testRun("one", 1.5), ...testRun("two", 2)] });
  await testShows("Getting ready");
  await testGoOn();
  await testShows("Run 1 of 2");
  await until(testCanGo, 3000);
  const testAsked = await page.eval(`document.querySelector(".tnow").innerText`);
  check("test runs: says which run, where to put it, and to let go", ["one", "BACK LEFT corner.", "Hands off, then Continue."].every((x) => testAsked.includes(x)), testAsked.replace(/\n+/g, " | "));
  await testGoOn();
  await testShows("Drive: turn 0");
  await tab("Drive");
  await sleep(200);
  p = await page.centre(".stick");
  await (await page.drag(p, { x: p.x, y: p.y - 20 }, 200))?.();
  await tab("Log");
  await testShows("Run 2 of 2");
  check("test runs: taking over ends only that run", (await testRows())[0] === "fail:You took over", JSON.stringify(await testRows()));
  await press("Redo run 1", testCard);
  await testShows("Run 1 of 2, again");
  await testGoOn();
  await testShows("Run 2 of 2", 15000);
  check("test runs: done again, and it goes well", /^ok:Back to \d+ cm/.test((await testRows())[0]), JSON.stringify(await testRows()));
  await testGoOn();
  await testShows("Drive: turn 0");
  await sleep(500);
  await press("Start this run again", testCard);
  await testShows("again");
  await testGoOn();
  await testShows("Drive: turn 0");
  await sleep(300);
  await fetch(`${base}/sim/lift`, { method: "POST" });
  await testShows("All 2 runs done", 10000);
  const afterFall = (await testRows())[1];
  await page.eval(`document.querySelectorAll(".truns li")[1].querySelector("button").click()`);
  await testShows("press Resume first");
  check("test runs: a fall ends its run, and Continue waits until it balances", afterFall === "fail:It stopped balancing" && !(await testCanGo()), afterFall);
  await standUp();
  await testGoOn();
  await testShows("All 2 runs done", 15000);
  await page.eval(`document.querySelectorAll(".truns li")[0].querySelector("button").click()`);
  await testShows("Run 1 of 2, again");
  await press("Don't redo", testCard);
  await testShows("All 2 runs done");
  await press("Finish and save", testCard);
  await until(() => page.eval("!!window.__saved"), 5000);
  const redone = await page.eval(`(() => { const r = JSON.parse(window.__saved); return { runs: r.runs.map((x) => x.result + x.tries).join(), steps: r.steps.map((s) => (s.run ?? 0) + s.kind).join(),
    bad: r.steps.filter((s) => s.result !== "ok").length, old: r.redone.length > 5, recs: Object.keys(r.recordings).sort().join(), vMax: r.settingsEnd.vMax, stopped: r.stopped }; })()`);
  const testKinds = ["set", "record", "drive", "return", "saveRecording"];
  check("test runs: the results hold only the last try of each", redone.runs === "ok2,ok3" && redone.bad === 0 && redone.old && redone.recs === "one,two" && !redone.stopped && redone.vMax === vMaxWas
    && redone.steps === ["0say", ...testKinds.map((k) => "1" + k), ...testKinds.map((k) => "2" + k)].join(), JSON.stringify(redone));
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

  // ---- On its side: the stick's swap and pin in its corners, the sliders' pin in the top bar
  await page.device("retroid");
  await page.goto(`${base}/#drive`);
  await sleep(600);
  check("sideways: swap and pin in the stick's corners", await page.eval(`(() => { const r = (e) => document.querySelector(e).getBoundingClientRect(), k = r(".stick"), a = r(".sidebtn"), b = r(".pinbtn");
    return a.width > 20 && Math.abs(a.left - k.left) <= 1 && Math.abs(b.right - k.right) <= 1 && Math.abs(a.bottom - k.bottom) <= 1; })()`));
  await layout("Tank");
  check("sideways: the sliders' pin in the top bar", await page.eval(`!!document.querySelector(".barpin")?.offsetParent && !document.querySelector(".pinbtn")`));

  // ---- Upright: pinned, a strip along the bottom above the tabs, the stick at its end, and it drives
  await page.device("pixel6");
  await page.goto(`${base}/#drive`);
  await sleep(600);
  check("upright: pin in the stick's corner", await page.eval(`!!document.querySelector(".pinbtn")?.offsetParent`));
  await page.click('[aria-label="Keep the controls on every tab"]');
  await tab("Tune");
  await sleep(300);
  const strip = () => page.eval(`(() => { const d = document.querySelector(".dock"), n = document.querySelector(".bottomnav"), c = document.querySelector(".dock .stick, .dock .slider");
    if (!d?.offsetParent && getComputedStyle(d ?? document.body).display !== "flex") return null;
    const r = d.getBoundingClientRect(), k = c.getBoundingClientRect(), m = parseFloat(getComputedStyle(document.querySelector("main")).paddingBottom);
    return { top: r.top, bottom: r.bottom, nav: n.getBoundingClientRect().top, left: k.left, right: k.right, w: innerWidth, room: m >= innerHeight - r.top }; })()`);
  let st = await strip();
  check("upright pinned: a strip just above the tabs", !!st && Math.abs(st.bottom - st.nav) <= 1 && st.top > 600, JSON.stringify(st));
  check("upright pinned: the stick at the right end, cards clear of the strip", !!st && st.right > st.w - 40 && st.room, JSON.stringify(st));
  const dk = await page.centre(".dock .stick");
  release = await page.drag(dk, { x: dk.x, y: dk.y - dk.h / 2 }, 500);
  s = await sim();
  check("upright pinned: the stick drives from the Tune tab", near(s.drive.y, 1) && s.drive.held, fmt(s.drive));
  await release();
  await sleep(150);
  await page.click('.dock [aria-label="Stick to the other end"]');
  await sleep(200);
  st = await strip();
  check("upright pinned: swapped to the left end", !!st && st.left < 40, JSON.stringify(st));
  await tab("Drive");
  await layout("Move+Turn");
  await tab("Info");
  await sleep(300);
  check("upright pinned Move+Turn: sliders at both ends, pin in the top bar", await page.eval(`(() => { const b = [...document.querySelectorAll(".dock .slider")].map((e) => e.getBoundingClientRect());
    return b.length === 2 && b[0].left < 40 && b[1].right > innerWidth - 40 && !!document.querySelector(".barpin")?.offsetParent; })()`));
  await page.click(".barpin");
  await sleep(200);
  check("upright: unpinned from the top bar", await page.eval(`!document.querySelector(".dock") && !document.body.classList.contains("docked")`));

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

  // ---- The Controller dialog: deadzones per axis, buttons given away and taken back
  const PDLG = `document.querySelector('[role="dialog"][aria-label="Controller"]')`;
  const hold = (i, down) => page.eval(`__pad.buttons[${i}] = { pressed: ${down}, value: ${down ? 1 : 0} }`);
  const tapPad = async (i) => { await hold(i, true); await sleep(120); await hold(i, false); await sleep(120); };
  const actRow = (label) => `[...${PDLG}.querySelectorAll(".act")].find((e) => e.querySelector(".an").textContent === ${JSON.stringify(label)})`;
  const bound = (label) => page.eval(`[...${actRow(label)}.querySelectorAll(".bind:not(.add)")].map((e) => e.textContent.replace("×", "").trim()).join(" ")`);
  const clickIn = async (label, sel) => { await page.eval(`${actRow(label)}.querySelector(${JSON.stringify(sel)}).click()`); await sleep(80); };
  const dialogTab = async (label) => { await press(label, `${PDLG}.querySelector('[aria-label="Show"]')`); await sleep(100); };
  const part = async (n) => { await page.eval(`${PDLG}.querySelectorAll(".ax")[${n}].click()`); await sleep(80); };  // 0 to 3: stick axes; 4, 5: triggers
  const setCurve = async (n, label, v) => { await part(n); await page.eval(`(() => { const i = [...${PDLG}.querySelectorAll(".cs")].find((e) => e.querySelector("span").textContent === "${label}").querySelector("input");
    i.value = ${v}; i.dispatchEvent(new Event("input", { bubbles: true })); })()`); await sleep(50); };
  const padKept = (i = 0) => page.eval(`JSON.stringify(Object.entries(localStorage).filter(([k]) => k.startsWith("sbr.padmap.")).map(([, v]) => JSON.parse(v).setup)[${i}])`).then((v) => JSON.parse(v));
  const curvesKept = async () => (await padKept()).value.curves;
  const iconIn = async (label) => { await page.eval(`${PDLG}.querySelector('[aria-label="${label}"]').click()`); await sleep(100); };
  const pickProfile = async (name) => { await page.eval(`(() => { const e = ${PDLG}.querySelector('[aria-label="Controller profile"]'); e.value = ${JSON.stringify(name)}; e.dispatchEvent(new Event("change", { bubbles: true })); })()`); await sleep(100); };
  const said = () => page.eval(`${PDLG}.querySelector(".lhint")?.textContent.trim() ?? ""`);
  await press("Settings", `document.querySelector(".padcard")`);
  check("controller dialog: opens and draws it", await until(() => page.eval(`${PDLG}?.querySelectorAll(".pv g[data-b]").length > 15`), 4000));
  check("controller dialog: Drawing list", await page.eval(`(() => { const o = [...${PDLG}.querySelectorAll("#pad-look option")].map((e) => e.textContent);
    return o[0] === "Automatic" && o.includes("Retroid Pocket G2") && o.includes("Retroid Pocket 5") && o.length > 60; })()`));
  check("controller dialog: room under Done, no text about the sticks", await page.eval(`(() => { const d = ${PDLG}, b = d.querySelector("header .btn").getBoundingClientRect(), first = d.querySelector(".pgrid > .acts").getBoundingClientRect();
    return first.top - b.bottom >= 10 && !/sticks don/.test(d.textContent); })()`));
  await page.eval(`__pad.buttons[7] = { pressed: true, value: 1 }; __pad.axes = [0, -1, 0, 0]`);
  await sleep(400);
  check("controller dialog: buttons light up", await page.eval(`${PDLG}.querySelector('g[data-b="7"]').classList.contains("on")`));
  s = await sim();
  check("controller dialog: the sticks don't drive", near(s.drive.y, 0), fmt(s.drive));
  await hold(7, false);
  await page.eval(`__pad.axes = [0, 0, 0, 0]`);
  await clickIn("Next scheme", ".add");
  await tapPad(3);
  check("bind: Y moves from Pause to Next scheme", (await bound("Next scheme")) === "Y" && (await bound("Pause")) === "A B X", `${await said()}`);
  await clickIn("Next scheme", ".add");
  await page.eval(`${PDLG}.querySelector('g[data-b="13"]').dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }))`);
  await sleep(100);
  check("bind: a button tapped in the drawing", (await bound("Next scheme")) === "Y Down");
  await clickIn("Pause", ".x"); await clickIn("Pause", ".x");
  check("Pause keeps its last button", (await bound("Pause")) === "X" && await page.eval(`!${actRow("Pause")}.querySelector(".x")`));
  await clickIn("Record", ".add");
  await tapPad(2);
  check("Pause's last button can't be taken", (await bound("Pause")) === "X" && (await bound("Record")) === "" && (await said()).includes("only button"), await said());
  await dialogTab("Axes");
  check("Axes: what the sticks drive, no buttons", await page.eval(`[...${PDLG}.querySelectorAll(".act .an")].map((e) => e.textContent).join() === "Move,Turn"`));
  await clickIn("Move", ".bind");
  await tapPad(7);
  await tapPad(6);
  check("bind: triggers as an axis", (await bound("Move")) === "RT / LT", await bound("Move"));
  await setCurve(2, "Deadzone", 20);
  check("curves: one axis at a time", (await curvesKept()).map((v) => v.dz).join() === "8,8,20,8,5,5", JSON.stringify(await curvesKept()));
  // The graph dragged: an axis goes both ways from the middle, and each side moves the same curve
  const dragCurve = async (x0, y0, x1, y1) => { await page.eval(`(() => { const s = ${PDLG}.querySelector(".curve svg"), r = s.getBoundingClientRect(); s.setPointerCapture = () => {};
    const e = (t, x, y) => s.dispatchEvent(new PointerEvent(t, { bubbles: true, pointerId: 1, clientX: r.left + r.width * x / 100, clientY: r.top + r.height * y / 100 }));
    e("pointerdown", ${x0}, ${y0}); e("pointermove", ${x1}, ${y1}); e("pointerup", ${x1}, ${y1}); })()`); await sleep(80); };
  await part(0);
  await dragCurve(53.4, 50, 54.3, 50);
  await part(1);
  await dragCurve(46.6, 50, 43.55, 50);
  check("curves: the deadzone dragged, on either side", (await curvesKept()).map((v) => v.dz).join() === "10,15,20,8,5,5", JSON.stringify(await curvesKept()));
  await setCurve(0, "Deadzone", 8); await setCurve(1, "Deadzone", 8);
  await press("Done", PDLG);
  await sleep(200);
  const keysSay = () => page.eval(`[...document.querySelectorAll(".padcard .keys > span")].map((e) => [...e.querySelectorAll("kbd")].map((k) => k.getAttribute("aria-label") ?? k.textContent).join(" ") + ": " + e.lastChild.textContent).join(", ")`);
  check("gamepad card: what each button does", (await keysSay()) === "X: Pause, Menu: Resume, Y Down: Next scheme", await keysSay());  // the generic drawing's names
  await tapPad(9);
  await until(async () => (await sim()).state === "balancing", 3000);
  await page.eval(`__pad.buttons[7] = { pressed: true, value: 1 }; __pad.axes = [0, 0.9, 0.6, 0]`);
  await sleep(500);
  s = await sim();
  check("gamepad card: the drawing and the bars are live", await page.eval(`document.querySelector('.padcard g[data-b="7"]').classList.contains("on")
    && /^Move\\+1\\.00$/.test(document.querySelector(".padcard .bar").textContent.replace(/\\s/g, "")) && parseFloat(document.querySelector(".padcard .lv i").style.width) > 48`));
  check("the new bindings and that axis's deadzone drive", near(s.drive.y, 1) && near(s.drive.x, (0.6 - 0.2) / 0.8), fmt(s.drive));
  // A light pull: pressed for the browser well before half way, but its value stays its own
  await page.eval(`__pad.buttons[7] = { pressed: true, value: 0.3 }; __pad.axes = [0, 0, 0, 0]`);
  await sleep(300);
  s = await sim();
  check("a trigger pulled 30 % gives 30 %, less the deadzone", near(s.drive.y, (0.3 - 0.05) / 0.95), fmt(s.drive));
  await hold(7, false);
  // As Firefox on Android gives a pull (recorded on a Retroid): all the way in for a moment, then the real values
  const most = async (steps) => { let top = 0; for (const [v, ms] of steps) { await page.eval(`__pad.buttons[7] = { pressed: ${v >= 0.25}, value: ${v} }`);
    for (const t0 = Date.now(); Date.now() - t0 < ms;) { top = Math.max(top, (await sim()).drive.y); await sleep(10); } } return top; };
  await page.eval(`__pad.axes = [0, 0, 0, 0]`);
  await sleep(200);
  let top = await most([[1, 140], [0.014, 50], [0.1, 50], [0.2, 100]]);
  check("a trigger's false jump to the end at the start of a pull: not driven", top < 0.2, top.toFixed(2));
  top = await most([[0.6, 60], [1, 150]]);
  check("a quick real pull isn't held up", near(top, 1), top.toFixed(2));
  await hold(7, false);
  await sleep(200);
  // The trigger's own curve, and a profile of this controller's
  await press("Settings", `document.querySelector(".padcard")`);
  await sleep(200);
  await dialogTab("Axes");
  await setCurve(5, "Deadzone", 20);
  await setCurve(5, "Expo", 50);
  await press("Save as", PDLG);
  await sleep(80);
  await type('[aria-label="Profile name"]', "Race");
  await press("Save", PDLG);
  await sleep(80);
  const race = await padKept();
  check("profile: buttons, sticks and curves in one, not touch's", race.name === "Race" && race.profiles.Race.press.pause[0].b === 2 && race.profiles.Race.axis.split.move?.p === 7 && race.profiles.Race.curves[5].ex === 50
    && await page.eval(`!("Race" in JSON.parse(localStorage.getItem("sbr.driveProfiles") ?? "{}"))`), JSON.stringify(race.profiles.Race));
  await press("Done", PDLG);
  await sleep(200);
  await page.eval(`__pad.buttons[7] = { pressed: true, value: 0.6 }`);
  await sleep(300);
  s = await sim();
  check("a trigger's deadzone and expo drive", near(s.drive.y, ((0.6 - 0.2) / 0.8) ** 2), fmt(s.drive));
  await hold(7, false);
  await page.eval(`__pad.axes = [0, 0, 0.19, 0]`);
  await sleep(200);
  check("inside its deadzone: nothing", near((await sim()).drive.x, 0, 0.001));
  // The touch deadzone is for touch: at its most, the gamepad is the same
  await page.click('[aria-label="Drive settings"]');
  await sleep(150);
  await setRange("Deadzone", 30);
  await setRange("Turn expo", 100);
  await setRange("Turn rate", 50);
  await press("Done", DLG);
  await page.eval(`__pad.axes = [0, 0, 0.6, 0]`);
  await sleep(300);
  s = await sim();
  check("touch's curve leaves the gamepad alone, the turn rate is shared", near(s.drive.x, (0.6 - 0.2) / 0.8 / 2), fmt(s.drive));
  await page.eval(`__pad.axes = [0, 0, 0, 0]`);
  await tapPad(3);
  check("Next scheme on a button", await page.eval(`localStorage.getItem("sbr.driveLayout") === "tank"`));
  await tapPad(0);
  check("a button taken off Pause no longer pauses", (await sim()).state === "balancing");
  await tapPad(2);
  check("Pause's button pauses", await until(async () => (await sim()).state === "paused", 1500));
  await page.click('[aria-label="Drive settings"]');
  await sleep(150);
  await page.eval(`${DLG}.querySelector('[aria-label="Controller settings"]').click()`);
  await sleep(300);
  const shows = (label) => page.eval(`!!${PDLG}.querySelector('[aria-label="${label}"]')`);
  check("profile: an own one has the bin, not Reset", await shows("Delete this profile") && !(await shows("Reset to the defaults")));
  await pickProfile("Default");
  check("profile: Default changes the buttons and the curves", (await bound("Pause")) === "A B X Y" && (await curvesKept()).map((v) => v.dz).join() === "8,8,8,8,5,5", await bound("Pause"));
  check("Reset: greyed out while nothing is changed", await page.eval(`${PDLG}.querySelector('[aria-label="Reset to the defaults"]').disabled`));
  await clickIn("Pause", ".x");
  await dialogTab("Axes");
  // Points: they start on the expo curve, and can be added, dragged and deleted
  const ptsKept = async () => (await curvesKept())[4].pts?.map((p) => p.join(":")).join(" ");
  await setCurve(4, "Deadzone", 0);
  await setCurve(4, "Expo", 50);
  await press("Points", PDLG);
  await sleep(80);
  check("points: start on the expo curve", (await ptsKept()) === "25:6 50:25 75:56 100:100", await ptsKept());
  await dragCurve(7 + 43, 93 - 86 * 0.25, 7 + 43, 93 - 86 * 0.5);
  check("points: one dragged", (await ptsKept()) === "25:6 50:50 75:56 100:100", await ptsKept());
  await page.eval(`${PDLG}.querySelectorAll(".curve svg .hd").length`).then((n) => check("points: each has a handle, and the deadzone", n === 5, String(n)));
  await press("Add point", PDLG);
  await sleep(80);
  const five = await ptsKept();
  await press("Delete point", PDLG);
  await sleep(80);
  check("points: one added, then deleted", five.split(" ").length === 5 && (await ptsKept()).split(" ").length === 4, `${five} -> ${await ptsKept()}`);
  const kept4 = await ptsKept();
  await press("Expo", `${PDLG}.querySelector('[aria-label="Curve type"]')`);
  await sleep(80);
  check("points: kept when going back to Expo", (await curvesKept())[4].adv === false && (await ptsKept()) === kept4);
  await iconIn("Reset to the defaults");
  await dialogTab("Buttons");
  check("Reset: the buttons and the curves, the profiles stay", (await bound("Pause")) === "A B X Y" && (await curvesKept())[4].ex === 0 && (await curvesKept())[4].pts === undefined && "Race" in (await padKept()).profiles);
  // Next profile, while a stick is held that only drives in the other profile
  await pickProfile("Race");
  await clickIn("Next profile", ".add");
  await tapPad(5);
  await press("Save", PDLG);
  await press("Done", PDLG);
  await press("Done", DLG);
  await layout("Move+Turn");
  await tapPad(9);
  await until(async () => (await sim()).state === "balancing", 3000);
  await page.eval(`__pad.axes = [0, -1, 0, 0]`);
  await sleep(300);
  check("profile: Race doesn't drive from the left stick", near((await sim()).drive.y, 0));
  await tapPad(5);
  await sleep(300);
  check("Next profile: a stick already held doesn't start driving", (await padKept()).name === "Default" && near((await sim()).drive.y, 0), fmt((await sim()).drive));
  await page.eval(`__pad.axes = [0, 0, 0, 0]`);
  await sleep(200);
  await page.eval(`__pad.axes = [0, -1, 0, 0]`);
  await sleep(300);
  check("Next profile: it drives once let go and moved again", near((await sim()).drive.y, 1), fmt((await sim()).drive));
  await page.eval(`__pad.axes = [0, 0, 0, 0]`);
  await sleep(200);
  await tapPad(0);
  check("profile: Default's buttons pause", await until(async () => (await sim()).state === "paused", 1500));
  await page.click('[aria-label="Drive settings"]');
  await sleep(150);
  await page.eval(`${DLG}.querySelector('[aria-label="Controller settings"]').click()`);
  await sleep(300);
  await page.eval(`dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))`);
  await sleep(100);
  check("Escape closes only the top dialog", await page.eval(`!${PDLG} && !!${DLG}`));
  await press("Done", DLG);
  await layout("Move+Turn");
  await press("Use touch", `document.querySelector(".padcard")`);
  await sleep(200);
  check("Use touch: touch controls back", await page.eval(`document.querySelectorAll(".slider").length === 2`));

  // ---- A Retroid's own controls, in its two controller modes: named for what it is
  await page.init(`if (location.search === "?android") {
    Object.defineProperty(navigator, "userAgent", { get: () => "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/143.0.0.0 Mobile Safari/537.36" });
    navigator.vibrate = (ms) => { window.__buzz = ms; return true; };
    window.__pad.id = "Retroid Pocket Controller (STANDARD GAMEPAD Vendor: 2020 Product: 3001)"; }`);
  const padIs = async (id) => { await page.eval(`__pad.id = ${JSON.stringify(id)}; dispatchEvent(new Event("gamepadconnected"))`); await sleep(200); };
  const dialogSays = () => page.eval(`${PDLG}?.querySelector(".pname b").textContent`);
  const cardSays = () => page.eval(`document.querySelector(".padname")?.textContent`);
  await page.goto(`${base}/?android#drive`);
  // Retro mode gives the buttons by letter: A (on the right) is the browser's button 0
  const lit = (b) => page.eval(`[...document.querySelectorAll(".padcard g[data-b].on")].map((g) => g.dataset.b).join()`).then((v) => v === String(b));
  check("Retroid: its exact name on Drive", await until(async () => (await cardSays()) === "Retroid Pocket G2", 3000), await cardSays());
  await until(() => page.eval(`!!document.querySelector(".padcard .pv svg")`), 4000);
  await hold(0, true); await sleep(150);
  check("Retroid in Retro mode: A lights A, on the right", await lit(1));
  await hold(0, false); await hold(3, true); await sleep(150);
  check("Retroid in Retro mode: Y lights Y, on the left", await lit(2));
  await hold(3, false); await sleep(100);
  await press("Settings", `document.querySelector(".padcard")`);
  check("Retroid: its exact name in the dialog", await until(async () => (await dialogSays()) === "Retroid Pocket G2" && await page.eval(`!!${PDLG}.querySelector(".pv svg")`), 4000), await dialogSays());
  await press("Rumble", PDLG);
  check("Retroid: Rumble buzzes the handheld itself", await page.eval(`window.__buzz === 300`));
  await padIs("Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 02fd)");
  await hold(1, true); await sleep(150);
  check("Retroid in Xbox mode: A lights A", await page.eval(`${PDLG}.querySelector('g[data-b="1"]').classList.contains("on")`));
  await hold(1, false);
  check("Retroid in Xbox mode: still its own name", await until(async () => (await dialogSays()) === "Retroid Pocket G2", 2000), await dialogSays());
  await page.eval(`(() => { const l = ${PDLG}.querySelector("#pad-look"); l.value = "xboxOne"; l.dispatchEvent(new Event("change", { bubbles: true })); })()`);
  check("a drawing picked by hand names it", await until(async () => /Xbox One/.test(await dialogSays()), 2000), await dialogSays());
  await padIs("Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 09cc)");
  check("another controller: named from its USB ids", await until(async () => (await dialogSays()) === "DualShock 4", 2000), await dialogSays());
  check("another controller: no buzz from the handheld", await page.eval(`[...${PDLG}.querySelectorAll("button")].find((b) => b.textContent.trim() === "Rumble").disabled`));
  await press("Done", PDLG);
  check("and on Drive", await until(async () => (await cardSays()) === "DualShock 4", 2000), await cardSays());
  check("with its own button names", (await keysSay()) === "✕ ○ □ △: Pause, Options: Resume", await keysSay());
  // Settings from before 0.9.12: deadzones, the drive settings' expo, and a Retroid's buttons by letter
  await page.eval(`(() => { const r = "Retroid Pocket Controller (STANDARD GAMEPAD Vendor: 2020 Product: 3001)";
    window.__old = { ["sbr.padmap." + r]: JSON.stringify({ press: { pause: [{ b: 0 }], resume: [{ b: 9 }] }, axis: { stick: { move: { a: 1 }, turn: { a: 0 } } }, dz: [8, 12, 8, 8] }),
      "sbr.driveFeel": JSON.stringify({ stick: { dz: 5, em: 40, et: 20, tr: 70, sa: 0 } }) }; })()`);
  const old = await page.eval(`JSON.stringify(window.__old)`);
  await page.init(`if (location.search === "?android&old") for (const [k, v] of Object.entries(${old})) localStorage.setItem(k, v);`);
  await page.goto(`${base}/?android&old#drive`);
  await page.eval(`__pad.id = "Retroid Pocket Controller (STANDARD GAMEPAD Vendor: 2020 Product: 3001)"; dispatchEvent(new Event("gamepadconnected"))`);
  await sleep(600);
  await press("Settings", `document.querySelector(".padcard")`);
  await sleep(200);
  check("old settings: Pause stays on the A button", await until(async () => (await bound("Pause")) === "A", 3000), await bound("Pause"));
  await dialogTab("Axes");
  const csNow = () => page.eval(`[...${PDLG}.querySelectorAll(".cs b")].map((e) => e.textContent).join()`);
  await part(0); const c0 = await csNow(); await part(1); const c1 = await csNow();
  check("old settings: deadzones and expo carried over", c0 === "8%,20%" && c1 === "12%,40%", `${c0} ${c1}`);
  await press("Done", PDLG);
  await page.click('[aria-label="Drive settings"]');
  await sleep(150);
  check("old settings: turn rate carried over", await page.eval(`[...${DLG}.querySelectorAll(".dsl")].find((e) => e.querySelector("span").textContent === "Turn rate").querySelector("b").textContent === "70%"`));
  await press("Done", DLG);
  // Settings from 0.9.12: its profiles had only the curves; the buttons were one set
  await page.init(`if (location.search === "?old12") { const six = (dz) => Array.from({ length: 6 }, () => ({ dz, ex: 30 }));
    localStorage.setItem("sbr.padmap.Test pad (STANDARD GAMEPAD)", JSON.stringify({ press: { pause: [{ b: 4 }], resume: [{ b: 9 }] }, axis: { stick: { move: { a: 3, inv: true }, turn: { a: 0, inv: false } } },
      curves: { value: six(11), name: "Race", profiles: { Race: six(11), Calm: six(22) } } })); }`);
  await page.goto(`${base}/?old12#drive`);
  await sleep(600);
  await press("Settings", `document.querySelector(".padcard")`);
  await until(() => page.eval(`!!${PDLG}?.querySelector(".pv svg")`), 4000);
  const pause12 = await bound("Pause");
  const prof12 = () => page.eval(`${PDLG}.querySelector('[aria-label="Controller profile"]').selectedOptions[0].textContent`);
  check("0.9.12 settings: the profile and the buttons, not marked edited", pause12 === "LB" && (await prof12()) === "Race", `${pause12} ${await prof12()}`);
  await pickProfile("Calm");
  await dialogTab("Axes");
  check("0.9.12 settings: every profile has the bindings and its own curves", (await bound("Move")) === "Right stick ↕" && (await csNow()) === "22%,30%" && await page.eval(`${actRow("Move")}.querySelector(".inv").classList.contains("on")`), `${await bound("Move")} ${await csNow()}`);
  await press("Done", PDLG);

  // ---- With a gamepad the cards fill the page, level at the bottom
  await page.device("desktop");
  await sleep(300);
  check("gamepad on a PC: full width, level", await page.eval(`(() => { const c = document.querySelector(".padcard").getBoundingClientRect(), g = document.querySelector(".drive .gp").getBoundingClientRect();
    return c.left <= 17 && g.right >= document.documentElement.clientWidth - 17 && Math.abs(c.bottom - g.bottom) <= 1 && Math.abs(c.width - g.width) <= 1; })()`));
  for (const dev of ["pixel6-land", "retroid", "pixel6"]) {
    await page.device(dev);
    await sleep(300);
    check(`robot card fits beside it: ${dev}`, await page.eval(`(() => { const o = document.querySelector(".rob").getBoundingClientRect(), k = document.querySelector(".controls").getBoundingClientRect(); return o.height >= 125 && o.bottom <= k.top; })()`));
    check(`gamepad card fits: ${dev}`, await page.eval(`(() => { const c = document.querySelector(".padcard"), r = c.getBoundingClientRect(), v = c.querySelector(".pv").getBoundingClientRect(), g = c.querySelector(".pv svg").getBoundingClientRect();
      return r.top >= document.querySelector(".appbar").getBoundingClientRect().bottom && r.bottom <= innerHeight && c.scrollHeight <= c.clientHeight + 1 && g.bottom <= v.bottom && g.height > 90 && document.documentElement.scrollHeight <= innerHeight + 1; })()`));
  }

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
  check("wifi: no changes while it runs", await page.eval(`[...document.querySelectorAll(".settings > div:first-child > .card:first-child button")].filter((b) => b.textContent.includes("Change")).every((b) => b.disabled)`)
    && (await text()).includes("Pause to change Wi-Fi."));
  await page.eval(`document.querySelector(".settings .lockcover button").click()`);  // the cover's Pause
  check("wifi: the cover's Pause pauses, and the cover goes", await until(async () => (await sim()).state === "paused", 2000)
    && await until(() => page.eval(`!document.querySelector(".lockcover")`), 1000));

  // ---- Several people: another device asks to drive; the owner allows it and takes it back
  const ppl = async () => (await sim()).people;
  await tab("Drive");
  await fetch(`${base}/sim/fake?name=Pixel%206&kind=phone&ask=drive`, { method: "POST" });
  check("people: the ask shows as a banner, and a dot on the chip", await until(() => page.eval(`!!document.querySelector(".pbanner")
    && document.querySelector(".pbanner").innerText.includes("Pixel 6 asks to drive") && !!document.querySelector(".ppl .ask")`), 2000));
  const chipText = await page.eval(`[".w", ".n"].map((c) => document.querySelector(".ppl " + c).textContent).join(" ")`);
  check("people: the chip says owner, 2 on it", chipText === "Owner 2", chipText);
  await press("Allow", `document.querySelector(".pbanner")`);
  check("people: allowed: Pixel 6 drives", await until(async () => (await ppl()).driver === "Pixel 6", 2000));
  check("people: the owner's Drive shows who drives, no controls", await until(() => page.eval(`!!document.querySelector(".watchcard") && !document.querySelector(".stick, .slider")
    && document.querySelector(".watchcard").innerText.includes("Pixel 6 is driving.")`), 2000));
  await press("Take back");
  const owner = (await ppl()).owner;
  check("people: taken back", await until(async () => (await ppl()).driver === owner, 2000)
    && await until(() => page.eval(`!document.querySelector(".watchcard")`), 1000));  // its controls back (whichever layout)
  // The People dialog: the owner's Tune switch
  await page.eval(`document.querySelector(".ppl").click()`);
  await sleep(300);
  check("people: dialog lists both, with the roles explained", await page.eval(`document.querySelectorAll('[role="dialog"] .prow').length === 2
    && document.querySelector('[role="dialog"]').innerText.includes("Sees everything. Can't change or pause it.")`));
  await page.eval(`document.querySelector('[role="dialog"] .pt.tun').click()`);
  check("people: Tune switch: Pixel 6 tunes", await until(async () => (await ppl()).tuner === "Pixel 6", 2000));
  await page.eval(`document.querySelector('[role="dialog"] .pt.tun').click()`);
  check("people: and switched off", await until(async () => (await ppl()).tuner === null, 2000));
  await press("Done", `document.querySelector('[role="dialog"]')`);
  await fetch(`${base}/sim/fake-clear`, { method: "POST" });

  // ---- A second browser: watching. Sees everything, changes nothing; then the owner lets it tune
  const other = await launch();
  try {
    const B = other.page;
    await B.init(`${KEEP_ME} ${ERRORS}`);
    await B.device("desktop");
    await B.goto(`${base}/#drivers`);
    await sleep(1000);
    const bEval = (s) => B.eval(s);
    const bPress = (text, scope = "document") => B.eval(`(() => {
      const b = [...(${scope}).querySelectorAll("button")].find((b) => b.textContent.trim().startsWith(${JSON.stringify(text)}) && b.offsetParent);
      if (b) b.click(); return !!b; })()`);
    check("watching: chip, no Pause", await bEval(`document.querySelector(".ppl")?.innerText.includes("Watching") && !document.querySelector(".appbar .pill")`));
    check("watching: Drivers cards view only", await bEval(`[...document.querySelectorAll(".card.vonly h3")].map((h) => h.textContent).join() === "Settings,Set-up"`));
    await bEval(`[...document.querySelectorAll("button.li")].find((b) => b.textContent.includes("Power")).click()`);
    await sleep(300);
    check("watching: Power dialog opens read-only (no Set)", await bEval(`(() => { const d = document.querySelector('[role="dialog"]');
      return !!d && d.innerText.includes("View only: the owner changes this.") && ![...d.querySelectorAll("button")].some((b) => b.textContent.trim() === "Set" && b.offsetParent); })()`));
    await bPress("Cancel", `document.querySelector('[role="dialog"]')`);
    const bTab = (name) => B.eval(`[...document.querySelectorAll(".tab")].find((b) => b.textContent.trim() === ${JSON.stringify(name)}).click()`);
    await bTab("Drive");
    await sleep(300);
    check("watching: Drive shows who drives, Ask to drive", await bEval(`!document.querySelector(".stick") && document.querySelector(".watchcard")?.innerText.includes("${owner} is driving.")
      && !document.querySelector(".pausebig")?.offsetParent`));
    await bTab("Updates");
    await sleep(300);
    check("watching: firmware uploads view only", await bEval(`document.querySelectorAll(".card.vonly").length === 2`));
    const up = await fetch(`${base}/firmware`, { method: "POST", body: new Uint8Array(16), headers: { "X-SBR-Id": "0".repeat(32) } });
    check("people: an upload without the owner's id is refused", up.status === 403);
    await bTab("Tune");
    await sleep(400);
    check("watching: Tune settings view only, sliders off", await bEval(`document.querySelector(".a-set").classList.contains("vonly")
      && document.querySelector(".a-set input[type=range]").disabled`));
    await bPress("Ask to tune");
    check("watching: Ask to tune reaches the robot", await until(async () => (await ppl()).ask?.what === "tune", 2000));
    check("people: the owner sees it", await until(() => page.eval(`document.querySelector(".pbanner")?.innerText.includes(" asks to tune")`), 2000));
    await press("Allow", `document.querySelector(".pbanner")`);
    check("tuning: allowed", await until(async () => !!(await ppl()).tuner, 2000)
      && await until(() => bEval(`!document.querySelector(".a-set").classList.contains("vonly") && !document.querySelector(".a-set input[type=range]").disabled`), 2000));
    check("tuning: Pause back, Tune settings (⋯) hidden", await bEval(`!!document.querySelector(".appbar .pill") && !document.querySelector('.a-set [aria-label="Tune settings"]')`));
    const vals = async () => JSON.stringify((await sim()).values);
    const v0 = await vals();
    await bEval(`(() => { const r = document.querySelector(".a-set input[type=range]"); r.value = String(+r.value + 1); r.dispatchEvent(new Event("input", { bubbles: true })); })()`);
    check("tuning: a slider changes the robot", await until(async () => (await vals()) !== v0, 2000));
    check("tuning: the save bar says the owner saves; no Save", await until(() => bEval(`(() => { const s = document.querySelector(".savebar.show");
      return !!s && s.innerText.includes("The owner saves") && ![...s.querySelectorAll("button")].some((b) => /^Save/.test(b.textContent.trim())); })()`), 2000));
    await bPress("Revert", `document.querySelector(".savebar")`);
    check("tuning: Revert puts it back", await until(async () => (await vals()) === v0, 2000));
    await B.eval(`document.querySelector(".ppl").click()`);
    await sleep(200);
    await bPress("Stop tuning", `document.querySelector('[role="dialog"]')`);
    check("tuning: stopped: watching again", await until(async () => (await ppl()).tuner === null, 2000));
    const bErrs = await bEval("JSON.stringify(__errs)");
    check("watching: no script errors", bErrs === "[]", bErrs);
  } finally {
    await other.close();
  }
  check("people: the other browser gone: chip goes", await until(() => page.eval(`!document.querySelector(".ppl")`), 3000));

  const errs = await page.eval("JSON.stringify(__errs)");
  check("no script errors", errs === "[]", errs);
} finally {
  await close();
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
