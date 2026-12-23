// @ts-nocheck  (Node code for the dev server; the page's type check doesn't cover it)
// Several people on the page, as the firmware has them (firmware/src/app/People.h;
// spec §8.1, Several people): owner, driver, tuner, watching; the owner
// password checked with a nonce; remembered devices. Keep in step with People.h.
import { createHash, randomBytes } from "node:crypto";

export const MAX_DEVICES = 8, MAX_REMEMBERED = 8, NAME_MAX = 24, GONE_MS = 30000, MAX_TRIES = 5, LOCK_MS = 30000;
const sha = (...parts) => createHash("sha256").update(Buffer.concat(parts)).digest();

export const goodName = (s) => typeof s === "string" && s.length > 0 && Buffer.byteLength(s) <= NAME_MAX && s.trim() === s
  && !/[\u0000-\u001f\u007f"\\]/.test(s);

export class People {
  constructor() { this.reset(); this.version = 0; this.devs = []; this.num = 0; }

  reset() {
    this.salt = randomBytes(16);
    this.pwHash = null;
    this.remembered = [];  // { keyHash, name }
    for (const d of this.devs ?? []) d.remembered = -1;
    if (this.owner && this.owner.conns === 0) this.devs = this.devs.filter((x) => x !== this.owner);  // an owner that had left
    this.owner = this.driver = this.tuner = null;  // devices
    this.ask = null;                                // { dev, what }
    this.tries = 0; this.lockUntil = 0;
    this.version++;
  }

  /** The robot restarted: only what it keeps in NVS is left (the password, the remembered devices). */
  reboot() {
    this.devs = [];
    this.owner = this.driver = this.tuner = null;
    this.ask = null;
    this.tries = 0; this.lockUntil = 0;
    this.version++;
  }

  present(d) { return !!d && d.conns > 0 && this.devs.includes(d); }
  listed(d) { return !!d && this.devs.includes(d) && (d.conns > 0 || d === this.owner); }
  canTakeOver(now) { return !this.owner || (this.owner.conns === 0 && now - this.owner.goneAt >= GONE_MS); }
  byNum(n) { return this.devs.find((d) => d.num === n) ?? null; }

  hello(id, name, kind, key, now = Date.now()) {
    if (typeof id !== "string" || !/^[0-9a-f]{32}$/.test(id)) return null;
    let d = this.devs.find((x) => x.id === id);
    if (!d) {
      if (this.devs.length >= MAX_DEVICES) return null;
      do this.num = this.num % 250 + 1; while (this.byNum(this.num));
      d = { id, name: "", kind: "pc", num: this.num, conns: 0, remembered: -1, goneAt: 0, nonce: randomBytes(16) };
      this.devs.push(d);
    }
    d.kind = ["pc", "phone", "handheld"].includes(kind) ? kind : "pc";
    d.conns++;
    this.setName(d, name);
    if (typeof key === "string" && /^[0-9a-f]{32}$/i.test(key)) {
      const h = sha(Buffer.from(key, "hex"));
      const i = this.remembered.findIndex((r) => r.keyHash.equals(h));
      if (i >= 0) d.remembered = i;
    }
    if (this.owner !== d && this.canTakeOver(now) && (!this.pwHash || d.remembered >= 0)) this.becomeOwner(d);
    if (!this.driver && this.owner === d) this.driver = d;
    this.version++;
    return d;
  }

  closed(d, now = Date.now()) {
    if (!d || d.conns === 0) return;
    if (--d.conns > 0) return;
    d.goneAt = now;
    if (this.driver === d && d !== this.owner) this.driver = this.owner;
    if (this.tuner === d) this.tuner = null;
    if (this.ask?.dev === d) this.ask = null;
    if (d !== this.owner) this.devs = this.devs.filter((x) => x !== d);
    this.version++;
  }

  allowed(d, need) {
    if (need === "anyone") return true;
    if (!this.present(d)) return false;
    const own = d === this.owner;
    return need === "own" ? own : need === "drive" ? d === this.driver : need === "tune" ? own || d === this.tuner
      : need === "pause" ? own || d === this.driver || d === this.tuner : false;
  }

  static refusal(need) {
    return need === "tune" ? "Only the owner or the tuner can change that"
      : need === "pause" ? "Only the owner, the driver or the tuner can pause it"
      : need === "drive" ? "Someone else is driving" : "Only the owner can change that";
  }

  askFor(d, what) {
    if (!this.present(d) || !["drive", "tune"].includes(what)) return "Not understood";
    if (!this.present(this.owner)) return "The owner isn't here";
    if (d === this.owner || (what === "drive" && this.driver === d) || (what === "tune" && this.tuner === d)) return null;
    this.ask = { dev: d, what };
    this.version++;
    return null;
  }

  cancel(d) { if (this.ask?.dev === d) { this.ask = null; this.version++; } }

  answer(d, yes) {
    if (d !== this.owner) return People.refusal("own");
    if (!this.ask) return null;
    if (yes) this.give(d, this.ask.dev.num, this.ask.what, true);
    this.ask = null;
    this.version++;
    return null;
  }

  give(d, num, what, on) {
    if (d !== this.owner) return People.refusal("own");
    const to = this.byNum(num);
    if (!this.present(to)) return "That device has gone";
    if (what === "drive") { if (on) this.driver = to; else if (this.driver === to) this.driver = this.owner; }
    else if (what === "tune") { if (on && to !== this.owner) this.tuner = to; else if (this.tuner === to) this.tuner = null; }
    else return "Not understood";
    if (this.ask?.dev === to && this.ask.what === what) this.ask = null;
    this.version++;
    return null;
  }

  stop(d, what) {
    if (what === "drive" && this.driver === d && d !== this.owner) this.driver = this.owner;
    else if (what === "tune" && this.tuner === d) this.tuner = null;
    else return;
    this.version++;
  }

  signIn(d, proofHex, remember, now = Date.now()) {
    if (!this.present(d)) return { why: "Not understood" };
    if (d === this.owner) return {};
    if (!this.canTakeOver(now)) return { why: "The owner is here" };
    if (this.lockUntil > now) return { why: "Too many tries: wait 30 s" };
    this.lockUntil = 0;
    let ok = !this.pwHash;
    if (this.pwHash && typeof proofHex === "string" && /^[0-9a-f]{64}$/i.test(proofHex)) {
      ok = sha(d.nonce, this.pwHash).equals(Buffer.from(proofHex, "hex"));
    }
    d.nonce = randomBytes(16);
    this.version++;
    if (!ok) {
      if (++this.tries >= MAX_TRIES) { this.tries = 0; this.lockUntil = now + LOCK_MS; }
      return { why: "Wrong password" };
    }
    this.tries = 0;
    this.becomeOwner(d);
    return { key: remember ? this.rememberDevice(d) : "" };
  }

  setPassword(d, hashHex, remember) {
    if (d !== this.owner || !this.present(d)) return { why: People.refusal("own") };
    if (typeof hashHex !== "string" || !/^[0-9a-f]{64}$/i.test(hashHex)) return { why: "Not understood" };
    this.pwHash = Buffer.from(hashHex, "hex");
    this.version++;
    return { key: remember && d.remembered < 0 ? this.rememberDevice(d) : "" };
  }

  forget(d, i) {
    if (d !== this.owner) return People.refusal("own");
    if (!(i >= 0 && i < this.remembered.length)) return "Not understood";
    this.remembered.splice(i, 1);
    for (const v of this.devs) { if (v.remembered === i) v.remembered = -1; else if (v.remembered > i) v.remembered--; }
    this.version++;
    return null;
  }

  rename(d, name) {
    if (!this.present(d)) return "Not understood";
    if (!this.setName(d, name)) return "Name: 1 to 24 letters, digits or signs";
    if (d.remembered >= 0) this.remembered[d.remembered].name = d.name;
    this.version++;
    return null;
  }

  becomeOwner(d) {
    const old = this.owner;
    this.owner = d;
    if (old && old !== d && old.conns === 0) this.devs = this.devs.filter((x) => x !== old);
    if (!this.driver || this.driver === old || !this.present(this.driver)) this.driver = d;
    if (this.tuner === d) this.tuner = null;
    if (this.ask?.dev === d) this.ask = null;
    this.version++;
  }

  rememberDevice(d) {
    const key = randomBytes(16);
    let i = d.remembered;
    if (i < 0) {
      if (this.remembered.length === MAX_REMEMBERED) {
        this.remembered.shift();
        for (const v of this.devs) v.remembered = v.remembered === 0 ? -1 : v.remembered > 0 ? v.remembered - 1 : v.remembered;
      }
      i = this.remembered.push({}) - 1;
    }
    this.remembered[i] = { keyHash: sha(key), name: d.name };
    d.remembered = i;
    this.version++;
    return key.toString("hex");
  }

  setName(d, name) {
    if (!goodName(name)) {
      if (d.name) return false;
      name = d.kind === "phone" ? "Phone" : d.kind === "handheld" ? "Handheld" : "PC";
    }
    for (let k = 1; k < 100; k++) {
      const cand = k === 1 ? name : name.slice(0, NAME_MAX - String(k).length - 1) + " " + k;
      if (!this.devs.some((o) => o !== d && this.listed(o) && o.name === cand)) { d.name = cand; return true; }
    }
    return false;
  }

  /** What this device sees (the firmware's peopleJson). */
  msg(d, now = Date.now()) {
    const n = (x) => x?.num ?? 0;
    const gone = this.owner && this.owner.conns === 0 ? now - this.owner.goneAt : -1;
    const m = { type: "people", me: d.num, owner: n(this.owner), gone, driver: n(this.driver), tuner: n(this.tuner),
      ask: n(this.ask?.dev), askWhat: this.ask?.what ?? "drive", pw: !!this.pwHash, salt: this.salt.toString("hex"),
      nonce: d.nonce.toString("hex"), lock: Math.max(0, this.lockUntil - now),
      list: this.devs.filter((x) => this.listed(x)).map((x) => ({ n: x.num, name: x.name, kind: x.kind })) };
    if (d === this.owner) m.remembered = this.remembered.map((r, i) => ({ name: r.name, me: d.remembered === i }));
    return m;
  }
}

/** What a command needs (firmware needOf); the rest: the owner. */
export function needOf(m) {
  if (m.cmd === "pause" || m.cmd === "motorRetry") return "pause";
  if (["set", "curve", "load", "capture", "captureCancel", "profileValues"].includes(m.cmd)) return "tune";
  if (m.cmd === "profile" && m.op === "use") return "tune";
  return "own";
}
