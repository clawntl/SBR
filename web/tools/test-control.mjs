// Tests the Control tab against the simulated robot: Pause/Resume, the touch
// stick, both slider layouts, the old-SBR curve, a gamepad, the landscape
// layout and stopping when the tab is left.
//
//   python web/build.py --preview      (in another terminal)
//   node web/tools/test-control.mjs [http://localhost:4173]

import { launch, sleep } from "./cdp.mjs";

const base = process.argv[2] ?? "http://localhost:4173";
const sim = async () => (await fetch(`${base}/sim/state`)).json();
const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok });
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? `: ${detail}` : ""}`);
}
const near = (a, b, tol = 0.03) => Math.abs(a - b) <= tol;
const fmt = (d) => `x ${d.x.toFixed(2)}, y ${d.y.toFixed(2)}`;

// A gamepad the test can move: window.__pad.axes / .buttons.
const FAKE_PAD = `
  window.__pad = { id: "Test pad (STANDARD GAMEPAD)", index: 0, connected: true, axes: [0, 0, 0, 0],
                   buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
  navigator.getGamepads = () => [window.__pad];`;

async function setLayout(page, layout) {
  await page.eval(`(() => { const s = document.querySelector("#layoutSelect"); s.value = ${JSON.stringify(layout)};
    s.dispatchEvent(new Event("change", { bubbles: true })); })()`);
  await sleep(200);
}

const { page, close } = await launch();
try {
  await page.init(`localStorage.clear();`);
  await page.device("desktop");
  await page.goto(`${base}/#control`);

  // Pause / Resume
  if ((await sim()).state !== "paused") { await page.click(".pause button"); await sleep(500); }
  check("starts paused", (await sim()).state === "paused");
  await page.click(".pause button");
  await sleep(2200);  // the simulated robot "stands up" after 1.5 s
  let s = await sim();
  check("Resume: robot balancing", s.state === "balancing", s.state);
  check("page shows balancing", await page.eval(`document.querySelector("#driveStatus .tile .v").textContent === "balancing"`));
  check("button now says Pause", await page.eval(`document.querySelector(".pause button").textContent.trim() === "Pause"`));

  // One stick: full forward, held still for a second
  const pad = await page.centre(".joystick-pad");
  let release = await page.drag(pad, { x: pad.x, y: pad.y - pad.h / 2 }, 1000);
  s = await sim();
  check("stick forward sends y = 1", near(s.drive.x, 0) && near(s.drive.y, 1), fmt(s.drive));
  check("held still: frames keep coming", s.drive.ageMs < 250, `last ${s.drive.ageMs} ms ago`);
  check("readout shows it", (await page.eval(`document.querySelector("#drivePanel h2 .muted").textContent`)).includes("move 1.00"));
  await release();
  await sleep(150);
  s = await sim();
  check("let go: sends 0", near(s.drive.x, 0) && near(s.drive.y, 0), fmt(s.drive));
  const frames = s.frames;
  await sleep(600);
  check("let go: stops sending", (await sim()).frames === frames);

  // Right, half way
  release = await page.drag(pad, { x: pad.x + pad.w / 4, y: pad.y }, 300);
  s = await sim();
  check("stick half right sends x = 0.5", near(s.drive.x, 0.5) && near(s.drive.y, 0), fmt(s.drive));
  await release();

  // Old SBR feel: half way gives a quarter
  await setLayout(page, "classic");
  release = await page.drag(pad, { x: pad.x, y: pad.y - pad.h / 4 }, 300);
  s = await sim();
  check("classic: half forward sends 0.25", near(s.drive.y, 0.25), fmt(s.drive));
  await release();

  // Two sticks
  await setLayout(page, "split");
  const move = await page.centre(".track-bar:not(.across)");
  const turn = await page.centre(".track-bar.across");
  release = await page.drag(move, { x: move.x, y: move.y - move.h * 0.37 }, 300);
  s = await sim();
  check("split: Move up sends y = 1", near(s.drive.y, 1) && near(s.drive.x, 0), fmt(s.drive));
  await release();
  release = await page.drag(turn, { x: turn.x - turn.w * 0.35, y: turn.y }, 300);
  s = await sim();
  check("split: Turn left sends x = -1", near(s.drive.x, -1) && near(s.drive.y, 0), fmt(s.drive));
  await release();
  await sleep(150);
  check("split: let go sends 0", near((await sim()).drive.x, 0));

  // Tank: left wheel only, full forward = half move, half turn right
  await setLayout(page, "tank");
  const left = await page.centre(".track-bar");
  release = await page.drag(left, { x: left.x, y: left.y - left.h * 0.37 }, 300);
  s = await sim();
  check("tank: left wheel up sends x 0.5, y 0.5", near(s.drive.x, 0.5) && near(s.drive.y, 0.5), fmt(s.drive));
  await release();

  // Leaving the tab mid-drag stops it
  await setLayout(page, "stick");
  release = await page.drag(pad, { x: pad.x, y: pad.y - pad.h / 2 }, 300);
  await page.eval(`[...document.querySelectorAll(".tab")].find((b) => b.textContent === "Tune").click()`);
  await sleep(200);
  s = await sim();
  check("leaving the tab while driving sends 0", near(s.drive.y, 0), fmt(s.drive));
  await release();
  await page.eval(`[...document.querySelectorAll(".tab")].find((b) => b.textContent === "Control").click()`);
  await sleep(300);

  // Scroll lock
  await page.click("#lockBtn");
  await sleep(100);
  check("lock: page locked", await page.eval(`document.documentElement.classList.contains("locked")`));
  await page.click("#lockBtn");

  // Pause
  await page.click(".pause button");
  await sleep(400);
  check("Pause: robot paused", (await sim()).state === "paused");

  // Phone on its side: stick at the right, then moved to the left
  await page.device("pixel6-land");
  await page.goto(`${base}/#control`);
  let p = await page.centre(".joystick-pad");
  check("landscape: stick at the right end", p.x > 915 * 0.6, `centre x ${Math.round(p.x)}`);
  check("landscape: no page scroll needed for the stick", p.y + p.h / 2 <= 412);
  await page.click("#sideBtn");
  await sleep(200);
  p = await page.centre(".joystick-pad");
  check("Move left: stick at the left end", p.x < 915 * 0.4, `centre x ${Math.round(p.x)}`);
  await setLayout(page, "split");
  const bars = await page.eval(`[...document.querySelectorAll(".track-bar")].map((e) => { const b = e.getBoundingClientRect(); return [b.left, b.right]; })`);
  check("landscape split: sliders at both ends", bars.length === 2 && bars[0][0] < 100 && bars[1][1] > 915 - 100,
    JSON.stringify(bars.map((b) => b.map(Math.round))));

  // Gamepad (a handheld's own controls): replaces the touch controls
  await page.init(FAKE_PAD);
  await page.device("retroid");
  await page.goto(`${base}/#control`);
  await setLayout(page, "split");  // saved settings are cleared on each load
  check("gamepad: chosen by itself", await page.eval(`getComputedStyle(document.querySelector("#padCard")).display !== "none"`));
  check("gamepad: touch sliders hidden", await page.eval(`[...document.querySelectorAll(".track-bar")].every((e) => e.getClientRects().length === 0)`));
  await page.eval(`__pad.buttons[9] = { pressed: true, value: 1 }`);
  await sleep(100);
  await page.eval(`__pad.buttons[9] = { pressed: false, value: 0 }`);
  await sleep(2200);
  check("gamepad Start: resumes", (await sim()).state === "balancing");
  await page.eval(`__pad.axes = [0, -1, 0.6, 0]`);  // split: left stick up moves, right stick turns
  await sleep(300);
  s = await sim();
  check("gamepad (split): left stick up, right stick right", near(s.drive.y, 1) && near(s.drive.x, 0.6), fmt(s.drive));
  await page.eval(`__pad.axes = [0, 0, 0, 0]`);
  await sleep(100);
  await page.eval(`__pad.buttons[1] = { pressed: true, value: 1 }`);
  await sleep(300);
  check("gamepad B: pauses", (await sim()).state === "paused");
  await page.eval(`__pad.buttons[1] = { pressed: false, value: 0 }`);
  await page.click("#padCard button");
  await sleep(200);
  check("Use touch: touch controls back", await page.eval(`document.querySelectorAll(".track-bar")[0].getClientRects().length > 0`));
} finally {
  await close();
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
