// Drives Edge or Chrome headless through the DevTools protocol, for the
// screenshot and page-test tools. No dependencies.

import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const DEVICES = {
  pixel6: { width: 412, height: 915, scale: 2.625, mobile: true },
  "pixel6-land": { width: 915, height: 412, scale: 2.625, mobile: true },
  retroid: { width: 960, height: 540, scale: 2, mobile: true },
  desktop: { width: 1280, height: 800, scale: 1, mobile: false },
};

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findBrowser() {
  const b = process.env.BROWSER ?? [
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "/usr/bin/chromium",
    "/usr/bin/google-chrome",
  ].find((p) => existsSync(p));
  if (!b) throw new Error("No Edge or Chrome found: set BROWSER");
  return b;
}

/** Starts a headless browser; returns a page to drive and close(). */
export async function launch() {
  const port = 9300 + Math.floor(Math.random() * 500);
  const profile = mkdtempSync(join(tmpdir(), "sbr-screens-"));
  const proc = spawn(findBrowser(), [
    "--headless", "--disable-gpu", "--hide-scrollbars", "--no-first-run",
    // Windows may count its window as covered: the page is then hidden, and its timers and frames run once a second
    "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows",
    "--disable-features=CalculateNativeWinOcclusion",
    `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, "about:blank",
  ], { stdio: "ignore" });

  let wsUrl;
  for (let i = 0; i < 50 && !wsUrl; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      wsUrl = list.find((t) => t.type === "page")?.webSocketDebuggerUrl;
    } catch { /* not up yet */ }
    if (!wsUrl) await sleep(200);
  }
  if (!wsUrl) { proc.kill(); throw new Error("browser didn't start"); }

  const ws = new WebSocket(wsUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0;
  const pending = new Map();
  const waiters = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    else if (m.method === "Page.screencastFrame") call("Page.screencastFrameAck", { sessionId: m.params.sessionId }).catch(() => {});
    else if (m.method) waiters.filter((w) => w.method === m.method).forEach((w) => w.done(m.params));
  };
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    const n = ++id;
    pending.set(n, (m) => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result)));
    ws.send(JSON.stringify({ id: n, method, params }));
  });
  const event = (method) => new Promise((done) => waiters.push({ method, done }));
  await call("Emulation.setFocusEmulationEnabled", { enabled: true });  // visible and in front, always
  await call("Page.enable");
  // A tiny capture that's always running: without it the browser may stop drawing part way
  await call("Page.startScreencast", { format: "jpeg", quality: 1, maxWidth: 16, maxHeight: 16, everyNthFrame: 30 });

  const page = {
    call,
    /** Runs a script in every page loaded from now on, before the page's own. */
    init: (source) => call("Page.addScriptToEvaluateOnNewDocument", { source }),
    async device(name, scale) {
      const d = DEVICES[name];
      if (!d) throw new Error(`unknown device ${name}`);
      await call("Emulation.setDeviceMetricsOverride", {
        width: d.width, height: d.height, deviceScaleFactor: scale ?? d.scale, mobile: d.mobile,
        screenOrientation: d.width > d.height
          ? { type: "landscapePrimary", angle: 90 } : { type: "portraitPrimary", angle: 0 },
      });
      await call("Emulation.setTouchEmulationEnabled", { enabled: d.mobile, maxTouchPoints: d.mobile ? 5 : 1 });
    },
    async goto(url, settle = 1500) {
      // A blank page first: the same address with only a different # would
      // not load the page again (and never fire a load event).
      await call("Page.navigate", { url: "about:blank" });
      const loaded = event("Page.loadEventFired");
      await call("Page.navigate", { url });
      await Promise.race([loaded, sleep(15000).then(() => { throw new Error(`${url} didn't load`); })]);
      await sleep(settle);
    },
    /** Value of a JS expression in the page (awaited if it is a promise). */
    async eval(expression) {
      const r = await call("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(`${expression}: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
      return r.result.value;
    },
    async screenshot(file) {
      const shot = await call("Page.captureScreenshot", { format: "png" });
      writeFileSync(file, Buffer.from(shot.data, "base64"));
    },
    /** Centre of the first element matching a selector, in CSS pixels. */
    async centre(selector) {
      const r = await page.eval(`(() => { const e = document.querySelector(${JSON.stringify(selector)});
        if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2, w: b.width, h: b.height }; })()`);
      if (!r) throw new Error(`no ${selector}`);
      return r;
    },
    /** Mouse press, moves and release (pointer events, like a finger). */
    async drag(from, to, holdMs = 0) {
      const m = (type, p) => call("Input.dispatchMouseEvent", { type, x: p.x, y: p.y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 });
      await m("mousePressed", from);
      for (let i = 1; i <= 5; i++) await m("mouseMoved", { x: from.x + (to.x - from.x) * i / 5, y: from.y + (to.y - from.y) * i / 5 });
      await sleep(holdMs);
      return () => m("mouseReleased", to);
    },
    async click(selector) {
      await page.eval(`document.querySelector(${JSON.stringify(selector)}).click()`);
    },
  };

  const close = async () => {
    try { ws.close(); } catch { /* gone */ }
    proc.kill();
    await sleep(300);
    try { rmSync(profile, { recursive: true, force: true }); } catch { /* still locked */ }
  };
  return { page, close };
}
