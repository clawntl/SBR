// @ts-nocheck  (Node code for the dev server; the page's type check doesn't cover it)
// A simulated robot for working on the page without the real one: a Vite
// plugin that answers /ws, /capture.csv and /old like the firmware
// (firmware/src/app/WebInterface.cpp). The messages have the firmware's
// fields; the motion is a rough stand-in, not the robot model.
//
// The settings list is read from firmware/src/control/BalanceParams.h, so it
// matches the firmware. Keep the rest in step with WebInterface.cpp when the
// protocol changes.

import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { acceptWebSocket } from "./ws.mjs";

const r2 = (x, n = 2) => Number(x.toFixed(n));

function readSchema(repo) {
  const path = repo && join(repo, "firmware", "src", "control", "BalanceParams.h");
  if (!path || !existsSync(path)) throw new Error(`sim: can't find BalanceParams.h (SBR_REPO=${repo})`);
  const src = readFileSync(path, "utf8");
  const re = /\{"(\w+)", "([^"]+)", "([^"]+)", ([^"]+?),\s*"([^"]+)"\}/g;
  const params = [];
  for (const m of src.matchAll(re)) {
    const n = m[4].split(",").map((s) => parseFloat(s.trim().replace(/f$/, "")));
    params.push({ key: m[1], label: m[2], group: m[3], min: n[0], max: n[1], step: n[2], default: n[3],
      hardMin: n[4], hardMax: n[5], help: m[5] });
  }
  if (!params.length) throw new Error("sim: no settings found in BalanceParams.h");
  return params;
}

function driver(node) {
  return {
    node, link: "Running", fw: "1.13.0", proto: 12, name: `MiniFOC Mk2 ${node === 1 ? "L" : "R"}`,
    sn: `00112233445566778899AA${node.toString(16).padStart(2, "0").toUpperCase()}`, flags: 2, errs: 0, err: 0,
    rev: 2, cfg: 2, v: 11.4, a: 0.12, iq: 0, w: 0, cells: 3, batt: 2, pp: 11, r: 2.8, l: 0.0011, kv: 145,
    lim: 2, p: 3, i: 1500, tf: 0.0005, cog: 0, hz: 9800, caps: 15, board: 2, kb: 103, bl: 1, inbl: false,
    cog_: [0, 0, 1, 12, 9, 0, 0, 0], mid: [0, 0], op: [0, 0, 0],
  };
}

class Robot {
  constructor(repo) {
    this.repo = repo;
    this.schema = readSchema(repo);
    this.values = Object.fromEntries(this.schema.map((d) => [d.key, d.default]));
    this.limits = Object.fromEntries(this.schema.map((d) => [d.key, [d.min, d.max]]));
    this.saved = { values: { ...this.values }, limits: structuredClone(this.limits) };
    this.state = "paused";          // paused | waiting | balancing | tipped
    this.stateSince = Date.now();
    this.start = Date.now();
    this.drive = { x: 0, y: 0, until: 0 };
    this.v = 0; this.phi = 0; this.phiRef = 0; this.heading = 0; this.yawRate = 0; this.tilt = 0.9; this.acc = 0;
    this.batt = 11.4;
    this.gyro = { busy: false, off: [0.1, -0.2, 0.25], noise: 0.05, saved: [0.1, -0.2, 0.25], until: 0 };
    this.cap = { state: "idle", n: 0, max: 0, rows: [], startedAt: 0, seconds: 0, onBalance: false };
    this.tm = { cycMax: 0, latMax: 0, gapMax: 0, longGaps: 0, cycles: 0 };
    this.drivers = [driver(1), driver(2)];
    this.clients = new Set();
    this.frames = 0;  // joystick frames received (for the page tests)
    this.settingsChanged = false;
    this.beat = 0;
    this.last = Date.now();
    setInterval(() => this.step(), 20).unref();
    setInterval(() => this.broadcast(), 100).unref();
  }

  get(k) { return this.values[k] ?? 0; }

  setState(s) { this.state = s; this.stateSince = Date.now(); }

  // About 50 Hz: enough to make the numbers move sensibly.
  step() {
    const now = Date.now();
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    const held = now < this.drive.until;
    const jx = held ? this.drive.x : 0, jy = held ? this.drive.y : 0;
    if (this.state === "waiting" && now - this.stateSince > 1500) {
      this.setState("balancing");    // as if stood up by hand
      this.phiRef = this.phi;
      if (this.cap.state === "armed") this.captureBegin();
    }
    const active = this.state === "balancing";
    const vMax = this.get("vMax") || 0.5, accel = this.get("accel") || 1, turnMax = this.get("turnMax") || 180;
    const vWant = active ? jy * vMax : 0;
    const dv = Math.max(-accel * dt, Math.min(accel * dt, vWant - this.v));
    this.acc = dt > 0 ? dv / dt : 0;
    this.v = active ? this.v + dv : 0;
    this.phi += (this.v / 0.035) * dt;
    this.yawRate = active ? jx * turnMax : 0;
    this.heading = ((this.heading + this.yawRate * dt + 540) % 360) - 180;
    const noise = (Math.random() - 0.5) * (active ? 0.6 : 0.1);
    this.tilt = active ? this.get("trim") + this.acc * 3 + noise : this.state === "tipped" ? 80 : 0.9 + noise;
    this.batt = Math.max(10.2, this.batt - (active ? 2e-5 : 2e-6));
    this.tm.cycles += Math.round(960 * dt);
    if (this.cap.state === "recording") this.captureRow(now);
    if (this.gyro.busy && now > this.gyro.until) {
      this.gyro.busy = false;
      this.gyro.off = this.gyro.off.map((x) => r2(x + (Math.random() - 0.5) * 0.02, 3));
      this.gyro.saved = [...this.gyro.off];
      this.sendAll({ type: "gyro", ...this.gyroMsg() });
      this.notice("IMU zeroed and saved", true);
    }
  }

  gyroMsg() { const { busy, off, noise, saved } = this.gyro; return { busy, off, noise, saved }; }

  info() {
    return { type: "info", name: "SBR-Mk2", hostname: "192.168.4.1", suffix: "", apPassword: "robotrobot",
      fw: "sim", build: "simulated robot", psram: true };
  }

  settings() {
    const dirty = JSON.stringify([this.values, this.limits]) !== JSON.stringify([this.saved.values, this.saved.limits]);
    return { type: "settings", values: { ...this.values }, limits: structuredClone(this.limits), dirty };
  }

  telemetry() {
    const t = Date.now() - this.start;
    const active = this.state === "balancing";
    const held = Date.now() < this.drive.until;
    const sp = this.get("trim");
    const w = this.v / 0.035;
    const iq = active ? r2(this.acc * 0.3 + (Math.random() - 0.5) * 0.04, 3) : 0;
    const turn = active ? r2(this.yawRate * 0.0005, 3) : 0;
    const pct = Math.round(Math.max(0, Math.min(100, (this.batt / 3 - 3.3) / (4.15 - 3.3) * 100)));
    const drv = this.drivers.map((d, i) => ({ link: "RUN", flags: d.flags, tries: 0, iq: r2(iq + (i ? turn : -turn), 3), id: 0 }));
    return {
      type: "telemetry", t, state: this.state, paused: this.state !== "balancing" && this.state !== "waiting",
      tilt: r2(this.tilt), rate: r2((Math.random() - 0.5) * (active ? 4 : 0.4)), sp: r2(sp), dev: r2(this.tilt - sp),
      phi: r2(this.phi), wheel: r2(w), wl: r2(w - this.yawRate * 0.02), wr: r2(w + this.yawRate * 0.02),
      yaw: r2(this.yawRate), lqr: r2(iq * 2, 3), cl: r2(iq - turn, 3), cr: r2(iq + turn, 3), ml: drv[0].iq, mr: drv[1].iq,
      perr: r2(active ? this.phi - this.phiRef : 0, 3), vref: r2(held && active ? this.drive.y * (this.get("vMax") || 0.5) : 0),
      hdg: r2(this.heading), herr: 0, yref: r2(held && active ? this.drive.x * (this.get("turnMax") || 180) : 0),
      ycur: turn, pitch: r2(this.tilt),
      gx: r2((Math.random() - 0.5) * 0.4), gy: r2((Math.random() - 0.5) * 0.4), gz: r2(this.yawRate),
      ax: r2(-0.013, 3), ay: r2(0.03, 3), az: r2(1.008, 3), hz: 962,
      jx: held ? r2(this.drive.x) : 0, jy: held ? r2(this.drive.y) : 0, src: held ? "web" : "none",
      batt: r2(this.batt), battL: r2(this.batt), battR: r2(this.batt - 0.01), battKnown: true, battPct: pct,
      battMins: -3, battLow: pct < 10, battType: 2, battCells: 3, battFlags: 0, drv,
      cap: { state: this.cap.state, n: this.cap.n, max: this.cap.max, hz: 960 },
      tm: { cyc: 180, cycMax: this.tm.cycMax || 240, lat: 310, latMax: this.tm.latMax || 420, gapMax: this.tm.gapMax || 1100,
        longGaps: this.tm.longGaps, cycles: this.tm.cycles, intTimeouts: 0, overruns: 0, late: 0, spiErrors: 0,
        dtGlitches: 0, sendFail: 0, dropped: 0 },
    };
  }

  driversMsg() {
    for (const d of this.drivers) { d.v = r2(this.batt); d.w = r2(this.v / 0.035); }
    return { type: "drivers", drv: this.drivers, heard: 2, upd: { node: 0, busy: false, ok: false, pct: 0, text: "" } };
  }

  sendAll(msg) { const s = JSON.stringify(msg); for (const c of this.clients) c.send(s); }
  notice(text, ok) { this.sendAll({ type: "notice", text, ok }); }

  broadcast() {
    if (!this.clients.size) return;
    if (++this.beat >= 3) { this.beat = 0; this.sendAll(this.driversMsg()); }
    if (this.settingsChanged) { this.settingsChanged = false; this.sendAll(this.settings()); }
    this.sendAll(this.telemetry());
  }

  connect(conn) {
    this.clients.add(conn);
    for (const m of [this.info(), { type: "schema", params: this.schema }, this.settings(), { type: "gyro", ...this.gyroMsg() }]) {
      conn.send(JSON.stringify(m));
    }
    conn.onClose = () => this.clients.delete(conn);
    conn.onText = (t) => { try { this.command(JSON.parse(t)); } catch { /* the firmware ignores junk too */ } };
    conn.onBinary = (b) => {
      if (b.length !== 5 || b[0] !== 0x01) return;
      this.frames++;
      this.drive = { x: b.readInt16LE(1) / 32767, y: b.readInt16LE(3) / 32767, until: Date.now() + 350 };
    };
  }

  // Null if the motors are off (stopping anything but balancing), else why not.
  motorsOn() {
    if (this.state === "balancing") return "Pause first";
    if (this.state !== "paused") this.setState("paused");
    return null;
  }

  clampAll() {
    for (const d of this.schema) {
      const [lo, hi] = this.limits[d.key];
      this.values[d.key] = Math.min(hi, Math.max(lo, this.values[d.key]));
    }
  }

  command(m) {
    switch (m.cmd) {
      case "set":
        if (m.key in this.values && typeof m.value === "number") {
          const [lo, hi] = this.limits[m.key];
          this.values[m.key] = Math.min(hi, Math.max(lo, m.value));
        }
        this.settingsChanged = true;
        break;
      case "pause":
        if (m.paused === false) {
          if (this.state === "paused" || this.state === "tipped") this.setState("waiting");
        } else this.setState("paused");
        break;
      case "save": {
        const why = this.motorsOn();
        if (!why) this.saved = { values: { ...this.values }, limits: structuredClone(this.limits) };
        this.notice(why ?? "Saved", !why);
        this.settingsChanged = true;
        break;
      }
      case "load":
        this.values = { ...this.saved.values }; this.limits = structuredClone(this.saved.limits);
        this.settingsChanged = true;
        break;
      case "defaults":
        for (const d of this.schema) { this.values[d.key] = d.default; this.limits[d.key] = [d.min, d.max]; }
        this.settingsChanged = true;
        break;
      case "limits": {
        const d = this.schema.find((p) => p.key === m.key);
        const ok = d && m.min < m.max && m.min >= d.hardMin && m.max <= d.hardMax;
        if (ok) { this.limits[m.key] = [m.min, m.max]; this.clampAll(); } else this.notice("Limits not possible", false);
        this.settingsChanged = true;
        break;
      }
      case "limitsDefault":
        for (const d of this.schema) this.limits[d.key] = [d.min, d.max];
        this.clampAll();
        this.settingsChanged = true;
        break;
      case "timingReset":
        this.tm = { ...this.tm, cycMax: 0, latMax: 0, gapMax: 0 };
        break;
      case "capture": {
        const s = Number(m.seconds);
        if (!(s >= 1 && s <= 60)) { this.notice("Can't record that", false); break; }
        this.cap = { state: "armed", n: 0, max: s * 960, rows: [], startedAt: 0, seconds: s, onBalance: m.trigger === "balance" };
        if (!this.cap.onBalance || this.state === "balancing") this.captureBegin();
        break;
      }
      case "captureCancel":
        this.cap = { ...this.cap, state: "idle", n: 0, rows: [] };
        break;
      case "motorRetry":
        break;
      case "gyroRezero": {
        const why = this.motorsOn();
        if (why) this.notice(why, false);
        else { this.gyro.busy = true; this.gyro.until = Date.now() + 2000; this.sendAll({ type: "gyro", ...this.gyroMsg() }); }
        break;
      }
      case "drv":
        if (m.op === "abort" || m.op === "test") break;
        { const why = this.motorsOn(); if (why) this.notice(why, false); }
        break;
    }
  }

  captureBegin() { this.cap.state = "recording"; this.cap.startedAt = Date.now(); }

  captureRow(now) {
    const c = this.cap;
    const target = Math.min(c.max, Math.round(((now - c.startedAt) / 1000) * 960));
    while (c.n < target) {
      const t = c.n / 960;
      c.rows.push([t.toFixed(5), r2(this.tilt, 3), 0, 0, r2(this.heading, 2), r2(this.yawRate, 2), r2(this.phi, 4),
        r2(this.v / 0.035, 3), 0, 0, r2(this.get("trim"), 2), r2(this.phiRef, 4), r2(this.tilt, 3), 0, 0, 0, 0, 0,
        2, 0, 180, 310].join(","));
      c.n++;
    }
    if (c.n >= c.max) c.state = "done";
  }

  csv() {
    return "t_s,theta_deg,theta_rate_dps,lean_deg,heading_deg,yaw_rate_dps,wheel_rad,wheel_rate,vel_l,vel_r," +
      "theta_ref_deg,wheel_ref_rad,theta_sflp_deg,i_cmd_l,i_cmd_r,iq_l,iq_r,gate,state,mode,cycle_us,latency_us\n" +
      this.cap.rows.join("\n") + "\n";
  }
}

/** Vite plugin: the simulated robot on the dev and preview servers. */
export function simRobot(repo) {
  let robot;
  const attach = (server) => {
    robot ??= new Robot(repo);
    server.httpServer?.on("upgrade", (req, socket) => {
      if (req.url !== "/ws" || req.headers["sec-websocket-protocol"]) return;  // leave Vite's own socket alone
      robot.connect(acceptWebSocket(req, socket));
    });
    server.middlewares.use((req, res, next) => {
      const url = req.url.split("?")[0];
      if (url === "/sim/state") {  // for the page tests (web/tools/test-*.mjs)
        const d = robot.drive;
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ state: robot.state, values: robot.values, frames: robot.frames,
          drive: { x: d.x, y: d.y, ageMs: Date.now() - (d.until - 350), held: Date.now() < d.until } }));
      } else if (url === "/capture.csv") {
        if (robot.cap.state !== "done") { res.statusCode = 409; res.end("No recording finished"); return; }
        res.setHeader("Content-Type", "text/csv");
        res.setHeader("Content-Disposition", 'attachment; filename="sbr-recording.csv"');
        res.end(robot.csv());
      } else if (url === "/old") {
        res.setHeader("Content-Type", "text/html");
        res.end(readFileSync(join(repo, "firmware", "data", "index.html")));
      } else if (req.method === "POST" && (url === "/firmware" || url === "/driver-firmware")) {
        req.resume();
        req.on("end", () => { res.statusCode = 400; res.end("The simulated robot can't install firmware"); });
      } else next();
    });
    console.log("  Simulated robot: tap Resume to make it 'balance' (it stands up by itself after 1.5 s).");
  };
  return { name: "sbr-sim-robot", configureServer: attach, configurePreviewServer: attach };
}
