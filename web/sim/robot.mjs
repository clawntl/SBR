// @ts-nocheck  (Node code for the dev server; the page's type check doesn't cover it)
// A simulated robot for working on the page without the real one: a Vite
// plugin that answers /ws, /capture.csv and the uploads like the firmware
// (firmware/src/app/WebInterface.cpp). The messages have the firmware's
// fields; the motion is a rough stand-in, not the robot model.
//
// The settings list is read from firmware/src/control/BalanceParams.h, so it
// matches the firmware. Keep the rest in step with WebInterface.cpp when the
// protocol changes.

import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { acceptWebSocket } from "./ws.mjs";
import { People, needOf } from "./people.mjs";

const r2 = (x, n = 2) => Number(x.toFixed(n));
const randomHex = () => [...Array(32)].map(() => "0123456789abcdef"[Math.floor(Math.random() * 16)]).join("");
// Networks the simulated robot can see (and their passwords, to join them).
const SIM_NETS = [
  { ssid: "HomeNet", rssi: -52, ch: 6, secure: true, pass: "homepassword" },
  { ssid: "Workshop", rssi: -67, ch: 11, secure: true, pass: "workshop1" },
  { ssid: "Café guest", rssi: -79, ch: 1, secure: false, pass: "" },
  { ssid: 'Odd "name" \\ here', rssi: -86, ch: 3, secure: true, pass: "12345678" },
];
// As WifiText::hostName: "SBR-1A2B" -> "sbr-1a2b".
const hostName = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32) || "sbr";
// The speed curve as the firmware comes (firmware/src/control/SpeedCurve.h)
const CURVE = { on: true, t: 0.2, ex: 50, adv: false, pts: [] };
const WHEEL_R = 0.029;  // kWheelRadiusM, firmware/include/Config.h

function readVersion(repo) {
  try {
    return /FW_VERSION\s+"([^"]+)"/.exec(readFileSync(join(repo, "firmware", "include", "Config.h"), "utf8"))?.[1] ?? "0.0.0";
  } catch { return "0.0.0"; }
}

// MiniFOC parameter numbers (BLDC-Driver docs/can-protocol.md) and the fields
// the drivers message shows them in.
const PARAM_FIELD = { 0x20: "p", 0x21: "i", 0x22: "tf", 0x23: "cog", 0x24: "cells", 0x25: "batt", 0x26: "pp", 0x27: "r", 0x28: "l", 0x29: "kv", 0x2A: "lim" };
const KEPT = ["node", "cfg", ...Object.values(PARAM_FIELD)];  // what a save keeps
const SAVE = 0x24, REVERT = 0x25, REBOOT = 0x26, CAL = 0x23, COG = 0x29, MID = 0x2A, BL_START = 0x55;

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
const OFFLINE = (node) => ({ ...driver(node), link: "Offline", v: null, a: null, cfg: null, fw: "", sn: "" });

class Robot {
  constructor(repo) {
    this.repo = repo;
    this.schema = readSchema(repo);
    this.values = Object.fromEntries(this.schema.map((d) => [d.key, d.default]));
    this.curve = structuredClone(CURVE);
    this.limits = Object.fromEntries(this.schema.map((d) => [d.key, [d.min, d.max]]));
    this.saved = { limits: structuredClone(this.limits) };
    // Tune profiles (firmware/src/app/ProfileList.h): each holds every setting
    this.profiles = [{ name: "Normal", def: true, values: { ...this.values }, curve: structuredClone(CURVE) },
      { name: "Safe", def: true, values: this.safe(this.values), curve: structuredClone(CURVE) }];
    this.use = 0;
    this.state = "paused";          // paused | waiting | balancing | tipped
    this.stateSince = Date.now();
    this.start = Date.now();
    this.drive = { x: 0, y: 0, until: 0 };
    this.v = 0; this.x = 0; this.y = 0; this.phi = 0; this.phiRef = 0; this.heading = 0; this.yawRate = 0; this.tilt = 0.9; this.acc = 0;
    this.batt = 11.4;
    this.battFixed = false;         // /sim/battery: held at a voltage
    this.bg = { level: "ok", stopS: 0 };  // battery guard (firmware/src/control/BatteryGuard.h), 3S Li-ion
    this.trip = 0;                  // gate bits of the last trip (kRunaway 1024, kBattery 2048)
    this.lifted = 0;                // /sim/lift: picked up while balancing, until then
    this.gyro = { busy: false, off: [0.1, -0.2, 0.25], noise: 0.05, saved: [0.1, -0.2, 0.25], until: 0 };
    this.cap = { state: "idle", n: 0, max: 0, rows: [], startedAt: 0, seconds: 0, onBalance: false };
    this.tm = { cycMax: 0, latMax: 0, gapMax: 0, longGaps: 0, cycles: 0, resetAt: Date.now() };
    this.imuStallUntil = 0;         // /sim/imu-stall: the IMU drops out for 0.15 s (H-1)
    this.fw = readVersion(repo);
    this.down = 0;                  // restarting after a firmware upload until then
    this.boards = [driver(1), driver(2)];
    for (const b of this.boards) { b.kept = Object.fromEntries(KEPT.map((k) => [k, b[k]])); }
    this.test = { l: 0, r: 0, until: 0 };
    this.spinW = [0, 0];            // wheel speeds under test currents, rad/s (spin test: 3470 rad/s^2 per A, top 138)
    this.upd = { node: 0, busy: false, ok: false, pct: 0, text: "" };
    this.wifiReset();
    this.clients = new Set();
    this.people = new People();     // several people (firmware/src/app/People.h)
    this.peopleSent = -1;
    this.fakes = [];                // pretend devices for tests and pictures (/sim/fake)
    this.frames = 0;  // joystick frames received (for the page tests)
    this.settingsChanged = false;
    this.beat = 0;
    this.last = Date.now();
    setInterval(() => this.step(), 20).unref();
    setInterval(() => this.broadcast(), 100).unref();
  }

  get(k) { return this.values[k] ?? 0; }

  setState(s) { this.state = s; this.stateSince = Date.now(); }

  tripBy(bit, text) {
    this.trip = bit;
    this.setState("tipped");
    this.notice(text, false);
  }

  // The firmware's battery guard, without its 2 s filter: 3S Li-ion, warn
  // 10.2 V, empty 9.0 V, critical 7.5 V, 0.15 V hysteresis; empty and
  // critical clear only above warn. Empty while balancing: holds still 5 s.
  battery(dt, active) {
    const rank = (l) => ["ok", "low", "empty", "critical"].indexOf(l);
    const v = this.batt, g = this.bg, was = g.level, at = (l) => rank(was) >= rank(l);
    const crit = v < 7.5 || (was === "critical" && v < 7.65);
    const empty = crit || v < 9.0 || (at("empty") && v < 10.35);
    const low = empty || v < 10.2 || (at("low") && v < 10.35);
    g.level = crit ? "critical" : empty ? "empty" : low ? "low" : "ok";
    if (rank(g.level) > rank(was)) {
      this.notice(g.level === "low" ? "Battery low: charge it soon" : g.level === "critical" ? "Battery critical: motors off. Charge it now"
        : active ? "Battery empty: it stops, then lets go in 5 s. Catch it" : "Battery empty: charge it before balancing", false);
    }
    if (g.level !== "empty") g.stopS = 0;
    if (g.level === "critical" && (active || this.state === "waiting")) this.tripBy(2048, "Battery empty: motors off");
    else if (g.level === "empty" && active && (g.stopS += dt) >= 5) this.tripBy(2048, "Battery empty: motors off");
  }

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
    let active = this.state === "balancing";
    this.battery(dt, active);
    if (active && this.lifted && now > this.lifted) {  // runaway cut-out, 0.3 s after lifting
      this.lifted = 0;
      this.tripBy(1024, "Wheels ran away: motors off");
    }
    active = this.state === "balancing";
    const still = this.bg.level === "empty" || this.bg.level === "critical";
    const vMax = this.get("vMax") || 0.5, accel = this.get("accel") || 1, turnMax = this.get("turnMax") || 180;
    const vWant = active && !still ? jy * vMax : 0;
    const slower = Math.abs(vWant) < Math.abs(this.v) || vWant * this.v < 0, a = slower ? this.get("brake") || accel : accel;
    const dv = Math.max(-a * dt, Math.min(a * dt, vWant - this.v));
    this.acc = dt > 0 ? dv / dt : 0;
    this.v = active ? this.v + dv : 0;
    this.phi += (this.v / WHEEL_R) * dt;
    this.yawRate = active && !still ? -jx * turnMax : 0;  // left positive
    this.heading = ((this.heading + this.yawRate * dt + 540) % 360) - 180;
    this.x += this.v * dt * Math.cos(this.heading * Math.PI / 180);
    this.y += this.v * dt * Math.sin(this.heading * Math.PI / 180);
    const noise = (Math.random() - 0.5) * (active ? 0.6 : 0.1);
    this.tilt = active ? this.get("trim") + this.acc * 3 + noise : this.state === "tipped" ? 80 : 0.9 + noise;
    if (!this.battFixed) this.batt = Math.max(10.4, this.batt - (active ? 2e-5 : 2e-6));
    this.tm.cycles += Math.round(960 * dt);
    const tq = now < this.test.until && !active ? [this.test.l, this.test.r] : [0, 0];
    this.spinW = this.spinW.map((w, i) => {
      const net = Math.abs(tq[i]) > 0.027 ? tq[i] - Math.sign(tq[i]) * 0.027 : 0;  // Coulomb friction 27 mA
      const fr = w === 0 ? 0 : -Math.sign(w) * Math.min(Math.abs(w), 3470 * 0.027 * dt);
      return Math.max(-138, Math.min(138, w + 3470 * net * (1 - Math.abs(w) / 138) * dt + (net === 0 ? fr : 0)));
    });
    if (this.cap.state === "recording") this.captureRow(now);
    if (this.gyro.busy && now > this.gyro.until && this.gyro.moves) {  // /sim/zero-moves: this one fails
      this.gyro.busy = false; this.gyro.moves = false;
      this.sendAll({ type: "gyro", ...this.gyroMsg() });
      this.notice("IMU not zeroed: it moved. Keep it still and try again", false);
    } else if (this.gyro.busy && now > this.gyro.until) {
      this.gyro.busy = false;
      this.gyro.off = this.gyro.off.map((x) => r2(x + (Math.random() - 0.5) * 0.02, 3));
      this.gyro.saved = [...this.gyro.off];
      this.sendAll({ type: "gyro", ...this.gyroMsg() });
      this.notice("IMU zeroed and saved", true);
    }
  }

  gyroMsg() { const { busy, off, noise, saved } = this.gyro; return { busy, off, noise, saved }; }

  info() {
    const w = this.wifi;
    return { type: "info", name: w.apName, hostname: `${hostName(w.apName)}.local`, suffix: "", apPassword: w.apPass,
      fw: this.fw, build: "simulated robot", psram: true };
  }

  // ---- Wi-Fi, as firmware/src/app/Wireless.cpp
  wifiReset() {
    this.wifi = { apName: "SBR-1A2B", apPass: "robotrobot", keepAp: true, ssid: "", pass: "", state: "off",
      trying: null, fail: "", scan: { busy: false, nets: [] } };
  }
  wifiMsg() {
    const w = this.wifi, joined = w.state === "joined";
    const apOn = !w.ssid || w.keepAp || !joined;
    return { type: "wifi", ap: { on: apOn, name: w.apName, ip: "192.168.4.1", clients: apOn ? this.clients.size : 0 },
      keepAp: w.keepAp, sta: { state: w.state, ssid: w.trying ? w.trying.ssid : w.ssid, ip: joined ? "192.168.1.47" : "0.0.0.0",
        rssi: joined ? (SIM_NETS.find((n) => n.ssid === w.ssid)?.rssi ?? -60) : 0 },
      host: `${hostName(w.apName)}.local`, fail: w.fail, scan: structuredClone(w.scan) };
  }
  sendWifi() { this.sendAll(this.wifiMsg()); }
  wifiCommand(m) {
    const why = this.state === "balancing" ? "Pause first" : (this.motorsOn(), null);
    if (why) { this.notice(why, false); return; }
    const w = this.wifi;
    const printable = (s) => /^[\x20-\x7e]*$/.test(s);
    switch (m.cmd) {
      case "wifiScan":
        if (w.scan.busy) return;
        w.fail = ""; w.scan.busy = true; this.sendWifi();
        setTimeout(() => {
          w.scan = { busy: false, nets: SIM_NETS.map(({ ssid, rssi, ch, secure }) => ({ ssid, rssi, ch, secure })) };
          this.sendWifi();
        }, 1500);
        return;
      case "wifiJoin": {
        const ssid = typeof m.ssid === "string" ? m.ssid : "", pass = typeof m.pass === "string" ? m.pass : "";
        if (!ssid || Buffer.byteLength(ssid) > 32) return this.notice("Network name: 1 to 32 characters", false);
        if (pass && !(pass.length >= 8 && pass.length <= 63 && printable(pass)) && !/^[0-9a-f]{64}$/i.test(pass)) {
          return this.notice("Password: 8 to 63 characters (or none)", false);
        }
        w.fail = ""; w.trying = { ssid, pass }; w.state = "joining"; this.sendWifi();
        setTimeout(() => {
          const net = SIM_NETS.find((n) => n.ssid === ssid);
          if (net && net.pass === pass) {
            w.ssid = ssid; w.pass = pass; w.state = "joined";
          } else {
            w.fail = `Couldn't join: ${net ? "wrong password?" : "not found (it only sees 2.4 GHz)"}`;
            w.state = w.ssid ? "joined" : "off";  // back to the saved one
          }
          w.trying = null;
          this.sendWifi();
        }, 2000);
        return;
      }
      case "wifiForget":
        w.ssid = ""; w.pass = ""; w.state = "off"; w.fail = "";
        this.sendWifi();
        return;
      case "wifiAp": {
        const name = typeof m.name === "string" ? m.name : "", pass = typeof m.pass === "string" ? m.pass : "";
        if (!(name.length >= 1 && name.length <= 32 && printable(name) && name.trim() === name)) {
          return this.notice("Name: 1 to 32 letters, digits or signs", false);
        }
        if (pass && !(pass.length >= 8 && pass.length <= 63 && printable(pass))) {
          return this.notice("Password: 8 to 63 letters, digits or signs", false);
        }
        w.apName = name;
        if (pass) w.apPass = pass;
        this.sendAll(this.info());
        this.sendWifi();
        return;
      }
      case "wifiKeepAp":
        if (m.on === false && w.state !== "joined") return this.notice("Join a network first", false);
        w.keepAp = m.on !== false;
        this.sendWifi();
        return;
    }
  }

  settings() {
    const dirty = JSON.stringify([this.values, this.curve, this.limits]) !== JSON.stringify([this.profiles[this.use].values, this.profiles[this.use].curve, this.saved.limits]);
    return { type: "settings", values: { ...this.values }, limits: structuredClone(this.limits), curve: structuredClone(this.curve), dirty,
      profile: this.profiles[this.use].name, profiles: this.profiles.map(({ name, def }) => ({ name, def })) };
  }

  safe(v) { return { ...v, vMax: 0.4, accel: 0.6, brake: 1, turnMax: 45 }; }
  find(name) { return this.profiles.findIndex((x) => x.name === name); }
  /** Null if the name will do, else why not (ProfileList::checkName). */
  checkName(n) {
    if (typeof n !== "string" || !n) return "Give it a name";
    if (Buffer.byteLength(n) > 30) return "Name too long";
    if (n !== n.trim()) return "No space at the start or end of a name";
    if (/["\\\x00-\x1f\x7f]/.test(n)) return "Names can't have quotes or backslashes";
    return null;
  }
  /** Values of the profile in use, clamped to the sliders (blended on the robot). */
  applyProfile() { this.values = { ...this.profiles[this.use].values }; this.curve = structuredClone(this.profiles[this.use].curve); this.clampAll(); }

  profileCommand(m) {
    const P = this.profiles, dev = m.dev === true;
    if (m.op === "use") {
      const i = this.find(m.name);
      if (i < 0) { this.notice("No such profile", false); return; }
      this.use = i; this.applyProfile();
      return;
    }
    const on = this.motorsOn();
    if (on) { this.notice(on, false); return; }
    const i = this.find(m.name);
    let why = null;
    const used = P[this.use];
    if (m.op === "saveAs") {
      why = this.checkName(m.name);
      if (!why && i >= 0 && P[i].def && !dev) why = "That's a default profile: pick another name";
      if (!why && i < 0 && P.length >= 8) why = "No room: 8 profiles at most";
      if (!why) {
        const prof = { name: m.name, def: dev && m.def === true, values: { ...this.values }, curve: structuredClone(this.curve) };
        if (i >= 0) P[i] = prof; else P.push(prof);
        this.use = this.find(m.name);
        this.saved.limits = structuredClone(this.limits);
      }
    } else if (m.op === "rename") {
      why = i < 0 ? "No such profile" : P[i].def && !dev ? "A default profile can't be renamed"
        : m.to === m.name ? null : this.checkName(m.to) ?? (this.find(m.to) >= 0 ? "There is already a profile of that name" : null);
      if (!why) P[i].name = m.to;
    } else if (m.op === "copy") {
      why = i < 0 ? "No such profile" : this.checkName(m.to) ?? (this.find(m.to) >= 0 ? "There is already a profile of that name"
        : P.length >= 8 ? "No room: 8 profiles at most" : null);
      if (!why) { P.splice(i + 1, 0, { name: m.to, def: false, values: { ...P[i].values }, curve: structuredClone(P[i].curve) }); this.use = P.indexOf(used); }
    } else if (m.op === "delete") {
      why = i < 0 ? "No such profile" : P[i].def && !dev ? "A default profile can't be deleted"
        : P.length <= 1 ? "The last profile can't be deleted" : null;
      if (!why) {
        P.splice(i, 1);
        if (!P.includes(used)) { this.use = 0; this.applyProfile(); } else this.use = P.indexOf(used);
      }
    } else if (m.op === "default") {
      why = !dev ? "Developer mode only" : i < 0 ? "No such profile" : null;
      if (!why) P[i].def = m.on === true;
    } else if (m.op === "putDefaultsBack") {
      const base = Object.fromEntries(this.schema.map((d) => [d.key, d.default]));
      const missing = (this.find("Normal") < 0) + (this.find("Safe") < 0);
      why = P.length + missing > 8 ? "No room: 8 profiles at most" : null;
      if (!why) {
        for (const [at, name, values] of [[0, "Normal", base], [1, "Safe", this.safe(base)]]) {
          const k = this.find(name);
          if (k >= 0) P[k] = { name, def: true, values: { ...values }, curve: structuredClone(CURVE) };
          else P.splice(Math.min(at, P.length), 0, { name, def: true, values: { ...values }, curve: structuredClone(CURVE) });
        }
        const was = used.name;
        this.use = Math.max(0, this.find(was));
        if (was === "Normal" || was === "Safe") this.applyProfile();
      }
    } else why = "Not understood";
    if (why) this.notice(why, false);
  }

  telemetry() {
    const t = Date.now() - this.start;
    const active = this.state === "balancing";
    const held = Date.now() < this.drive.until;
    const sp = this.get("trim");
    const w = this.v / WHEEL_R;
    const iq = active ? r2(this.acc * 0.3 + (Math.random() - 0.5) * 0.04, 3) : 0;
    const turn = active ? r2(this.yawRate * 0.0005, 3) : 0;
    const pct = Math.round(Math.max(0, Math.min(100, (this.batt / 3 - 3.3) / (4.15 - 3.3) * 100)));
    const tq = Date.now() < this.test.until ? [this.test.l, this.test.r] : [0, 0];
    const drv = this.drivers.map((d, i) => ({ link: { Running: "RUN", Idle: "IDLE", Fault: "FAULT" }[d.link] ?? "OFFLINE",
      flags: d.flags, iq: r2(iq + (i ? turn : -turn) + tq[i], 3), id: 0 }));
    return {
      type: "telemetry", t, state: Date.now() < this.imuStallUntil ? "imu-stall" : this.state, paused: this.state !== "balancing" && this.state !== "waiting",
      tilt: r2(this.tilt), rate: r2((Math.random() - 0.5) * (active ? 4 : 0.4)), sp: r2(sp), dev: r2(this.tilt - sp),
      wheel: r2(w), wl: r2(w - this.yawRate * 0.02), wr: r2(w + this.yawRate * 0.02),
      yaw: r2(this.yawRate), lqr: r2(iq * 2, 3), cl: r2(iq - turn, 3), cr: r2(iq + turn, 3), ml: drv[0].iq, mr: drv[1].iq,
      perr: r2(active ? this.phi - this.phiRef : 0, 3), vref: r2(held && active ? this.drive.y * (this.get("vMax") || 0.5) : 0),
      hdg: r2(this.heading), dist: r2(this.phi * WHEEL_R, 3), yref: r2(held && active ? -this.drive.x * (this.get("turnMax") || 180) : 0),
      ycur: turn, pitch: r2(1.5 + Math.sin(t / 900) * 0.2),
      gx: r2((Math.random() - 0.5) * 0.4), gy: r2((Math.random() - 0.5) * 0.4), gz: r2(this.yawRate),
      ax: r2(-0.013, 3), ay: r2(0.03, 3), az: r2(1.008, 3), hz: 962,
      batt: r2(this.batt), battL: r2(this.batt), battR: r2(this.batt - 0.01), battKnown: true, battPct: pct,
      battType: 2, battCells: 3, battFlags: this.batt < 7.5 ? 48 : this.batt < 9.0 ? 16 : 0,
      battLevel: this.bg.level,
      gate: active ? 0 : 1, trip: this.trip, drv,
      cap: { state: this.cap.state, n: this.cap.n, max: this.cap.max, hz: 960 },
      tm: { cyc: 180, cycMax: this.tm.cycMax || 240, lat: 310, latMax: this.tm.latMax || 420, gapMax: this.tm.gapMax || 1100,
        longGaps: this.tm.longGaps, cycles: this.tm.cycles, intTimeouts: 0, overruns: 0, late: 0, spiErrors: 0,
        dtGlitches: 0, sendFail: 0, dropped: 0, parts: this.parts() },
    };
  }

  // Where the cycle time goes (firmware 0.12.0): made-up means and maxima, us.
  parts() {
    const n = Math.round((Date.now() - this.tm.resetAt) * 0.962);
    const p = { wake: [6, 14], spi: [150, 290], est: [70, 120], can: [45, 160], misc: [20, 60], ctl: [25, 70] };
    return { n, ...Object.fromEntries(Object.entries(p).map(([k, [m, x]]) => [k, [r2(m + Math.random(), 1), x]])) };
  }

  driversMsg() {
    const tq = Date.now() < this.test.until ? [this.test.l, this.test.r] : [0, 0];
    this.drivers.forEach((d, i) => {
      if (d.link === "Offline") return;
      d.v = r2(this.batt); d.w = r2(this.v / WHEEL_R + tq[i] * 40); d.iq = r2(tq[i], 3);
    });
    const heard = this.boards.reduce((h, b) => (b.link === "Offline" ? h : h | (1 << b.node)), 0);
    return { type: "drivers", drv: this.drivers.map(({ kept, newNode, ...d }) => d), heard, upd: { ...this.upd } };
  }

  // The robot's left and right: the boards with node IDs 1 and 2.
  get drivers() { return [1, 2].map((n) => this.boards.find((b) => b.node === n) ?? OFFLINE(n)); }

  // A board restarts: gone for a moment, then back with what it saved.
  reboot(b, ms = 1200) {
    b.link = "Offline";
    setTimeout(() => { Object.assign(b, b.kept); b.cfg &= ~8; b.link = "Idle"; b.mid = [0, 0]; b.op = [b.op[0], 0, 0]; }, ms).unref();
  }

  // A command to one board, with its answer in op[] (sequence, what, status) like the real board's.
  boardCommand(m) {
    const b = this.boards.find((x) => x.node === m.node && x.link !== "Offline");
    if (!b) return;
    const answer = (what, status = 0) => setTimeout(() => { b.op = [(b.op[0] + 1) & 0xff, what, status]; }, 120).unref();
    if (m.op === "set") {
      if (m.param === 1) { b.newNode = m.value; return answer(1); }
      if (m.param === 2) { b.cfg = (m.value ? b.cfg | 1 : b.cfg & ~1) | 8; return answer(2); }
      const f = PARAM_FIELD[m.param];
      if (!f) return answer(m.param, 1);
      b[f] = m.value; b.cfg |= 8;
      return answer(m.param);
    }
    switch (m.c) {
      case SAVE:
        answer(SAVE);
        if (b.newNode) { b.cfg &= ~8; b.node = b.newNode; delete b.newNode; }
        b.kept = Object.fromEntries(KEPT.map((k) => [k, b[k]]));
        b.kept.cfg &= ~8;
        setTimeout(() => this.reboot(b), 200).unref();
        break;
      case REVERT: Object.assign(b, b.kept); answer(REVERT); break;
      case REBOOT: answer(REBOOT); setTimeout(() => this.reboot(b), 200).unref(); break;
      case CAL:
        if (m.a === 1 && b.link !== "Running") { answer(CAL, 3); break; }
        b.cfg = (m.a === 1 ? b.cfg | 2 : b.cfg & ~2) | 8;
        answer(CAL);
        break;
      case MID: {
        answer(MID);
        let k = 0;
        const t = setInterval(() => {
          k++;
          if (k < 20) { b.mid = [1 + Math.floor(k / 5), (k % 5) * 20]; return; }
          clearInterval(t);
          Object.assign(b, { pp: 11, r: r2(2.7 + Math.random() * 0.2), l: r2(0.0011 + Math.random() * 0.0001, 5), kv: Math.round(140 + Math.random() * 10), cfg: (b.cfg & ~2) | 8 });
          b.mid = [5, 0];
        }, 300);
        break;
      }
      case COG:
        answer(COG);
        if (m.a === 4) { b.cog_ = [0, 0, 0, 0, 0, 0, 0, 0]; b.cog = 0; break; }
        if (b.link !== "Running") { b.cog_ = [5, 1, 0, 0, 0, 0, 0, 0]; break; }
        { let pct = 0;
          const t = setInterval(() => {
            pct += 5;
            if (pct < 100) { b.cog_ = [pct < 50 ? 2 : 3, pct, 0, 0, 0, 0, 0, 0]; return; }
            clearInterval(t);
            b.cog_ = [4, 0, 1, 11, 9, 98, 91, 32];
          }, 250); }
        break;
      case BL_START: b.inbl = false; answer(BL_START); break;
      default: answer(m.c ?? 0, 1);
    }
  }

  // An update image arrived for a board: the progress the robot reports.
  driverUpdate(node, version) {
    const b = this.boards.find((x) => x.node === node);
    const steps = [["Starting the bootloader", 2], ["Erasing", 6], ...Array.from({ length: 18 }, (_, k) => [`Sending ${Math.round((k + 1) / 18 * 100)} %`, 8 + Math.round((k + 1) / 18 * 88)]), ["Checking", 98]];
    this.upd = { node, busy: true, ok: false, pct: 0, text: "Starting" };
    b.link = "Offline"; b.inbl = true;
    let k = 0;
    const t = setInterval(() => {
      if (k < steps.length) { const [text, pct] = steps[k++]; this.upd = { node, busy: true, ok: false, pct, text }; return; }
      clearInterval(t);
      b.fw = version; b.kept.fw = version; b.link = "Idle"; b.inbl = false;
      this.upd = { node, busy: false, ok: true, pct: 100, text: `Updated to ${version}` };
    }, 300);
  }

  // A robot firmware image arrived: restart and come back with it.
  restart(version) {
    this.down = Date.now() + 4000;
    setTimeout(() => {
      for (const c of [...this.clients]) c.close();
      this.clients.clear();
      this.setState("paused");
      this.fw = version;
    }, 400).unref();
  }

  sendAll(msg) { const s = JSON.stringify(msg); for (const c of this.clients) c.send(s); }
  sendPeople() {
    this.peopleSent = this.people.version;
    for (const c of this.clients) if (c.dev && this.people.devs.includes(c.dev)) c.send(JSON.stringify(this.people.msg(c.dev)));
  }
  notice(text, ok) { this.sendAll({ type: "notice", text, ok }); }

  broadcast() {
    if (this.people.version !== this.peopleSent) this.sendPeople();
    if (!this.clients.size) return;
    if (++this.beat >= 3) { this.beat = 0; this.sendAll(this.driversMsg()); }
    if (this.settingsChanged) { this.settingsChanged = false; this.sendAll(this.settings()); }
    this.sendAll(this.telemetry());
  }

  connect(conn) {
    this.clients.add(conn);
    for (const m of [this.info(), { type: "schema", params: this.schema }, this.settings(), { type: "gyro", ...this.gyroMsg() }, this.wifiMsg()]) {
      conn.send(JSON.stringify(m));
    }
    conn.dev = null;  // until it says hello: watching
    conn.onClose = () => { this.clients.delete(conn); this.people.closed(conn.dev); this.sendPeople(); };
    conn.onText = (t) => {
      let m;
      try { m = JSON.parse(t); } catch { return; /* the firmware ignores junk too */ }
      this.fromPage(conn, m);
      if (this.people.version !== this.peopleSent) this.sendPeople();
    };
    conn.onBinary = (b) => {
      if (b.length !== 5 || b[0] !== 0x01) return;
      if (!this.people.allowed(conn.dev, "drive")) return;  // only the driver
      this.frames++;
      this.drive = { x: b.readInt16LE(1) / 32767, y: b.readInt16LE(3) / 32767, until: Date.now() + 350 };
    };
  }

  // A message from a page: hello and people for anyone; the rest as its role allows (WebInterface.cpp handleMessage).
  fromPage(conn, m) {
    const pp = this.people, to = (text, ok) => conn.send(JSON.stringify({ type: "notice", text, ok }));
    if (m.cmd === "hello") {
      if (this.dropHello) { this.dropHello = false; return; }  // /sim/drop-hello: as firmware before 0.11.0 could
      if (conn.dev && pp.devs.find((d) => d.id === m.id) === conn.dev) { this.sendPeople(); return; }  // the same again: just answer
      if (conn.dev) pp.closed(conn.dev);
      conn.dev = pp.hello(m.id, m.name, m.kind, m.key);
      if (!conn.dev) { conn.send(JSON.stringify({ type: "people", full: true, max: 8 })); conn.close(); }
      return;
    }
    if (m.cmd === "people") {
      const d = conn.dev;
      let why = null, key = "";
      switch (m.op) {
        case "ask": why = pp.askFor(d, m.what); break;
        case "cancel": pp.cancel(d); break;
        case "answer": why = pp.answer(d, m.yes === true); break;
        case "give": why = pp.give(d, m.n, m.what, m.on === true); break;
        case "stop": pp.stop(d, m.what); break;
        case "signIn": ({ why, key = "" } = pp.signIn(d, m.proof, m.remember === true)); break;
        case "setPw": ({ why, key = "" } = pp.setPassword(d, m.hash, m.remember === true)); if (!why) to("Owner password set", true); break;
        case "forget": why = pp.forget(d, m.n); break;
        case "name": why = pp.rename(d, m.name); break;
        default: why = "Not understood";
      }
      if (why) to(why, false);
      if (key) conn.send(JSON.stringify({ type: "ownerKey", key }));
      return;
    }
    const need = needOf(m);
    if (!pp.allowed(conn.dev, need)) { to(People.refusal(need), false); return; }
    this.command(m);
  }

  // A pretend device (no page): for the page tests and the docs' pictures.
  fake(name, kind, ask) {
    const conn = { fake: true, send() {}, close() {} };
    conn.dev = this.people.hello(randomHex(), name, kind, "");
    if (!conn.dev) return false;
    this.fakes.push(conn);
    if (ask) this.people.askFor(conn.dev, ask);
    this.sendPeople();
    return true;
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
    if (typeof m.cmd === "string" && m.cmd.startsWith("wifi")) { this.wifiCommand(m); return; }
    switch (m.cmd) {
      case "set":
        if (m.key in this.values && typeof m.value === "number") {
          const [lo, hi] = this.limits[m.key];
          this.values[m.key] = Math.min(hi, Math.max(lo, m.value));
        }
        this.settingsChanged = true;
        break;
      case "curve": {  // readCurve (WebInterface.cpp) and SpeedCurve::valid
        const pts = m.pts ?? [];
        const ok = m.t >= 0.05 && m.t <= 0.6 && m.ex >= 0 && m.ex <= 100 && Array.isArray(pts) && pts.length <= 8 && (pts.length > 0 || !m.adv)
          && pts.every(([x, y], i) => x > (pts[i - 1]?.[0] ?? 0) && y >= (pts[i - 1]?.[1] ?? 0) && x <= 100 && y <= 100)
          && (!pts.length || pts.at(-1).join() === "100,100");
        if (ok) this.curve = { on: m.on === true, t: r2(m.t), ex: Math.round(m.ex), adv: m.adv === true, pts };
        else this.notice("Speed curve not changed", false);
        this.settingsChanged = true;
        break;
      }
      case "pause":
        if (m.paused === false) {
          if (this.bg.level === "empty" || this.bg.level === "critical") { this.notice("Battery empty: charge it first", false); break; }
          if (this.state === "paused" || this.state === "tipped") this.setState("waiting");
          for (const b of this.boards) if (b.link === "Idle") b.link = "Running";  // Resume starts the motors
        } else this.setState("paused");
        break;
      case "save": {
        let why = this.motorsOn();
        const prof = this.profiles[this.use];
        if (!why && prof.def && m.dev !== true) why = "A default profile can't be saved over: use Save as";
        if (!why) { prof.values = { ...this.values }; prof.curve = structuredClone(this.curve); this.saved = { limits: structuredClone(this.limits) }; }
        this.notice(why ?? "Saved", !why);
        this.settingsChanged = true;
        break;
      }
      case "load":
        this.limits = structuredClone(this.saved.limits); this.applyProfile();
        this.settingsChanged = true;
        break;
      case "profile":
        this.profileCommand(m);
        this.settingsChanged = true;
        break;
      case "profileValues":
        this.sendAll({ type: "profileValues", profiles: structuredClone(this.profiles) });
        break;
      case "defaults":
        for (const d of this.schema) { this.values[d.key] = d.default; this.limits[d.key] = [d.min, d.max]; }
        this.curve = structuredClone(CURVE);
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
        this.tm = { ...this.tm, cycMax: 0, latMax: 0, gapMax: 0, resetAt: Date.now() };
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
        for (const b of this.boards) if (b.link === "Idle") b.link = "Running";
        break;
      case "gyroRezero": {
        const why = this.motorsOn();
        if (why) this.notice(why, false);
        else { this.gyro.busy = true; this.gyro.until = Date.now() + 2000; this.sendAll({ type: "gyro", ...this.gyroMsg() }); }
        break;
      }
      case "drv": {
        if (m.op === "abort") { this.test.until = 0; break; }
        if (m.op === "test") {
          if (this.state === "balancing") break;
          const c = (x) => Math.max(-0.5, Math.min(0.5, Number(x) || 0));
          this.test = { l: c(m.l), r: c(m.r), until: Date.now() + 2000 };
          break;
        }
        const why = this.motorsOn();
        if (why) { this.notice(why, false); break; }
        if (this.upd.busy) { this.notice("Wait for the firmware update", false); break; }
        if (m.op === "start") { for (const b of this.boards) if (b.link === "Idle") b.link = "Running"; break; }
        if (m.op === "refresh") break;
        this.boardCommand(m);
        break;
      }
    }
  }

  captureBegin() { this.cap.state = "recording"; this.cap.startedAt = Date.now(); }

  captureRow(now) {
    const c = this.cap;
    const target = Math.min(c.max, Math.round(((now - c.startedAt) / 1000) * 960));
    // Wheel speeds relative to the body: driving and turning while it balances, test currents otherwise
    const turnW = this.yawRate * Math.PI / 180 * 0.045 / WHEEL_R;
    const [wl, wr] = this.state === "balancing" ? [this.v / WHEEL_R - turnW, this.v / WHEEL_R + turnW] : this.spinW;
    const spin = (Math.abs(wl) + Math.abs(wr)) / 2;
    const st = { balancing: 2, waiting: 1, tipped: 3 }[this.state] ?? (Date.now() < this.test.until ? 4 : 0);
    while (c.n < target) {
      const t = c.n / 960;
      // Gyro: noise, the wheels' rotation, and a made-up frame resonance at 140 Hz that the spinning excites
      c.phase = (c.phase ?? 0) + spin / 960;
      const rate = (Math.random() - 0.5) * 0.3 + 0.2 * Math.sin(c.phase) * spin / 138 + 0.5 * Math.sin(2 * Math.PI * 140 * t) * spin / 138;
      const jit = Math.random() < 0.002 ? 600 : Math.round(Math.random() * 30);
      c.rows.push([t.toFixed(5), r2(this.tilt, 3), r2(rate, 3), 0, r2(this.heading, 2), r2(this.yawRate + rate * 0.3, 2), r2(this.phi, 4),
        r2(this.v / WHEEL_R, 3), r2(wl, 2), r2(wr, 2), r2(this.get("trim"), 2), r2(this.phiRef, 4), r2(this.tilt, 3), 0, 0, 0, 0,
        st === 2 ? 0 : 1, st, 0, 170 + jit, 265 + jit].join(","));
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
      if (Date.now() < robot.down) { socket.destroy(); return; }  // restarting
      robot.connect(acceptWebSocket(req, socket));
    });
    server.middlewares.use((req, res, next) => {
      const url = req.url.split("?")[0];
      if (url === "/sim/state") {  // for the page tests (web/tools/test-*.mjs)
        const d = robot.drive;
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ state: robot.state, values: robot.values, curve: robot.curve, frames: robot.frames, fw: robot.fw, x: robot.x, y: robot.y, heading: robot.heading,
          boards: robot.boards.map(({ node, link, cfg, lim, batt, cells, fw }) => ({ node, link, cfg, lim, batt, cells, fw })),
          drive: { x: d.x, y: d.y, ageMs: Date.now() - (d.until - 350), held: Date.now() < d.until },
          wifi: robot.wifiMsg(), profile: robot.profiles[robot.use].name, profiles: robot.profiles,
          people: { pw: !!robot.people.pwHash, owner: robot.people.owner?.name ?? null, ownerHere: (robot.people.owner?.conns ?? 0) > 0, driver: robot.people.driver?.name ?? null,
            tuner: robot.people.tuner?.name ?? null, ask: robot.people.ask ? { name: robot.people.ask.dev.name, what: robot.people.ask.what } : null,
            list: robot.people.devs.filter((d) => robot.people.listed(d)).map((d) => d.name), remembered: robot.people.remembered.length } }));
      } else if (url === "/sim/fake" && req.method === "POST") {  // a pretend device: ?name=Pixel%206&kind=phone[&ask=drive]
        const q = new URL(req.url, "http://x").searchParams;
        res.end(robot.fake(q.get("name") ?? "Phone", q.get("kind") ?? "phone", q.get("ask")) ? "ok" : "full");
      } else if (url === "/sim/fake-clear" && req.method === "POST") {  // the pretend devices leave
        for (const c of robot.fakes) robot.people.closed(c.dev);
        robot.fakes = [];
        robot.sendPeople();
        res.end("ok");
      } else if (url === "/sim/owner-reset" && req.method === "POST") {  // console `owner reset`
        robot.people.reset();
        robot.sendPeople();
        res.end("ok");
      } else if (url === "/sim/battery" && req.method === "POST") {  // ?v=8.9 holds the battery there; no v: back to normal
        const v = parseFloat(new URL(req.url, "http://x").searchParams.get("v"));
        robot.battFixed = v > 0;
        if (v > 0) robot.batt = v; else robot.batt = 11.4;
        res.end("ok");
      } else if (url === "/sim/battery-pulled" && req.method === "POST") {  // gone without a goodbye, back after ?ms=2000
        robot.down = Date.now() + (parseFloat(new URL(req.url, "http://x").searchParams.get("ms")) || 2000);
        for (const c of [...robot.clients]) c.vanish();
        robot.people.reboot();
        robot.setState("paused");
        res.end("ok");
      } else if (url === "/sim/drop-hello" && req.method === "POST") {  // the next hello is lost (the page must say it again)
        robot.dropHello = true;
        res.end("ok");
      } else if (url === "/sim/imu-stall" && req.method === "POST") {  // the IMU drops out for 0.15 s, then it goes on
        robot.imuStallUntil = Date.now() + 150;
        res.end("ok");
      } else if (url === "/sim/lift" && req.method === "POST") {  // picked up while balancing: the runaway cut-out
        if (robot.state === "balancing") robot.lifted = Date.now() + 300;
        res.end(robot.state === "balancing" ? "ok" : "not balancing");
      } else if (url === "/sim/zero-moves" && req.method === "POST") {  // the next IMU zeroing fails: it moved
        robot.gyro.moves = true;
        res.end("ok");
      } else if (url === "/sim/boot-hold" && req.method === "POST") {  // BOOT held 5 s: back to its own network
        robot.setState("paused");
        robot.wifiReset();
        robot.sendAll(robot.info());
        robot.sendWifi();
        res.end("ok");
      } else if (url === "/capture.csv") {
        if (robot.cap.state !== "done") { res.statusCode = 409; res.end("No recording finished"); return; }
        res.setHeader("Content-Type", "text/csv");
        res.setHeader("Content-Disposition", 'attachment; filename="sbr-recording.csv"');
        res.end(robot.csv());
      } else if (req.method === "POST" && (url === "/firmware" || url === "/driver-firmware")) {
        const parts = [];
        req.on("data", (c) => parts.push(c));
        req.on("end", () => {
          const body = Buffer.concat(parts);
          const fail = (why) => { res.statusCode = 400; res.end(why); };
          const dev = robot.people.devs.find((d) => d.id === req.headers["x-sbr-id"]);
          if (!robot.people.allowed(dev, "own")) { res.statusCode = 403; res.end("Only the owner can update it"); return; }
          if (robot.state === "balancing") return fail("Pause first");
          if (url === "/firmware") {
            const v = /@SBR-FW:([0-9.]+)@/.exec(body.toString("latin1"))?.[1];
            if (body[0] !== 0xe9 || !v) return fail("Not firmware for this robot");
            res.end("Restarting");
            robot.restart(v);
          } else {
            const node = Number(new URL(req.url, "http://x").searchParams.get("node"));
            if (body.length < 256 || body.readUInt32LE(0x1c) !== 0x50414253) return fail("Not an update image");
            if (!robot.boards.some((b) => b.node === node && b.link !== "Offline")) return fail("No board with that node ID");
            if (robot.upd.busy) return fail("An update is running");
            res.end("Started");
            robot.driverUpdate(node, [0x29, 0x2a, 0x2b].map((o) => body[o]).join("."));
          }
        });
      } else next();
    });
    console.log("  Simulated robot: tap Resume to make it 'balance' (it stands up by itself after 1.5 s).");
  };
  return { name: "sbr-sim-robot", configureServer: attach, configurePreviewServer: attach };
}

/** Vite plugin: /devices shows the page as each target device does (both servers). */
export function devicePreview() {
  const page = new URL("./devices.html", import.meta.url);
  const attach = (server) => {
    server.middlewares.use((req, res, next) => {
      if (req.url.split("?")[0] !== "/devices") return next();
      res.setHeader("Content-Type", "text/html");
      res.end(readFileSync(page));
    });
  };
  return { name: "sbr-device-preview", configureServer: attach, configurePreviewServer: attach };
}
