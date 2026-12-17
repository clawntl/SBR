// Screenshots of the page as the target devices show it, using Edge or Chrome
// headless with phone emulation (a plain headless window can't be narrower
// than about 500 px, so it can't show a phone in portrait).
//
//   node web/tools/screens.mjs <url> <output folder> [device ...]
//
// Devices: pixel6 (412x915), pixel6-land (915x412), retroid (960x540), desktop
// (1280x800). Default: all. Set BROWSER to the browser's path if it isn't
// found. Writes <device>.png to the output folder.

import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const DEVICES = {
  pixel6: { width: 412, height: 915, scale: 2.625, mobile: true },
  "pixel6-land": { width: 915, height: 412, scale: 2.625, mobile: true },
  retroid: { width: 960, height: 540, scale: 2, mobile: true },
  desktop: { width: 1280, height: 800, scale: 1, mobile: false },
};

const [url, outDir, ...names] = process.argv.slice(2);
if (!url || !outDir) {
  console.error("usage: node screens.mjs <url> <output folder> [device ...]");
  process.exit(2);
}
const devices = names.length ? names : Object.keys(DEVICES);

const browser = process.env.BROWSER ?? [
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/usr/bin/chromium",
  "/usr/bin/google-chrome",
].find((p) => existsSync(p));
if (!browser) throw new Error("No Edge or Chrome found: set BROWSER");

const port = 9300 + Math.floor(Math.random() * 500);
const profile = mkdtempSync(join(tmpdir(), "sbr-screens-"));
const proc = spawn(browser, [
  "--headless", "--disable-gpu", "--hide-scrollbars", "--no-first-run",
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "about:blank",
], { stdio: "ignore" });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function pageSocket() {
  for (let i = 0; i < 50; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = list.find((t) => t.type === "page");
      if (page) return page.webSocketDebuggerUrl;
    } catch { /* not up yet */ }
    await sleep(200);
  }
  throw new Error("browser didn't start");
}

try {
  const ws = new WebSocket(await pageSocket());
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0;
  const pending = new Map();
  const waiters = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    else if (m.method) waiters.filter((w) => w.method === m.method).forEach((w) => w.done());
  };
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    const n = ++id;
    pending.set(n, (m) => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result)));
    ws.send(JSON.stringify({ id: n, method, params }));
  });
  const event = (method) => new Promise((done) => waiters.push({ method, done }));

  await call("Page.enable");
  mkdirSync(outDir, { recursive: true });
  for (const name of devices) {
    const d = DEVICES[name];
    if (!d) throw new Error(`unknown device ${name}`);
    await call("Emulation.setDeviceMetricsOverride", {
      width: d.width, height: d.height, deviceScaleFactor: d.scale, mobile: d.mobile,
      screenOrientation: d.width > d.height
        ? { type: "landscapePrimary", angle: 90 } : { type: "portraitPrimary", angle: 0 },
    });
    await call("Emulation.setTouchEmulationEnabled", { enabled: d.mobile, maxTouchPoints: d.mobile ? 5 : 1 });
    const loaded = event("Page.loadEventFired");
    await call("Page.navigate", { url });
    await loaded;
    await sleep(1500);
    const shot = await call("Page.captureScreenshot", { format: "png" });
    const file = join(outDir, `${name}.png`);
    writeFileSync(file, Buffer.from(shot.data, "base64"));
    console.log(`${name}: ${file}`);
  }
  ws.close();
} finally {
  proc.kill();
  await sleep(300);
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* still locked */ }
}
