// Several people on the robot at once (spec §8.1, Several people; user,
// 2026-12-22). This browser is one device: a random id kept here (its tabs
// share it, a reload keeps its role), a name, and the key the robot gave it if
// it was remembered as the owner. The robot decides who may do what
// (firmware/src/app/People.h) and refuses the rest; the page only hides or
// greys out what this device may not do, and shows who is on it.
import { gate, on, onConnect, send, robot } from "./robot.svelte";
import { storageGet, storageSet } from "./storage";
import { HANDHELDS } from "./pad/handheld";
import { sha256, toHex, fromHex, concat } from "./sha256";
import { toast } from "./log.svelte";

export type Kind = "pc" | "phone" | "handheld";
export type What = "drive" | "tune";
export interface Person { n: number; name: string; kind: Kind }
export interface PeopleMsg {
  type: "people"; full?: boolean; me: number; owner: number; gone: number; driver: number; tuner: number;
  ask: number; askWhat: What; pw: boolean; salt: string; nonce: string; lock: number; list: Person[];
  remembered?: { name: string; me: boolean }[];
}

export const NAME_MAX = 24;
const ID_KEY = "sbr.id", NAME_KEY = "sbr.name", KEY_KEY = "sbr.ownerKey";

function randomHex(bytes: number): string {
  const b = new Uint8Array(bytes);
  crypto.getRandomValues(b);  // works on plain http too
  return toHex(b);
}

function myId(): string {
  let id = storageGet(ID_KEY);
  if (!id || !/^[0-9a-f]{32}$/.test(id)) { id = randomHex(16); storageSet(ID_KEY, id); }
  return id;
}

/** What this device is, from the browser (phones no longer tell their model to an http page). */
export function deviceKind(): { kind: Kind; name: string } {
  const ua = navigator.userAgent;
  const hh = storageGet("sbr.handheld");
  if (hh && hh in HANDHELDS) return { kind: "handheld", name: HANDHELDS[hh] };
  if (/Retroid/i.test(ua)) return { kind: "handheld", name: "Retroid" };
  if (/iPhone/.test(ua)) return { kind: "phone", name: "iPhone" };
  if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return { kind: "phone", name: "iPad" };
  if (/Android/.test(ua)) return { kind: "phone", name: /Mobile/.test(ua) ? "Android phone" : "Android tablet" };
  if (/Windows/.test(ua)) return { kind: "pc", name: "Windows PC" };
  if (/Macintosh/.test(ua)) return { kind: "pc", name: "Mac" };
  return { kind: "pc", name: "PC" };
}

export const people = $state({
  msg: null as PeopleMsg | null,
  full: false,
  at: 0,             // when msg came (for how long the owner has been gone)
  now: Date.now(),   // ticks while the owner is gone
  dialog: "" as "" | "people" | "signin" | "setpw",
  asked: "" as "" | What,
});

export const myName = (): string => storageGet(NAME_KEY) || deviceKind().name;

// ---- What this device is and may do. Before the robot says (or with
// firmware that doesn't know about people), everything as before.

const m = () => people.msg;
export const known = (): boolean => !!m();
export const isOwner = (): boolean => !m() || m()!.me === m()!.owner;
export const isDriver = (): boolean => !m() || m()!.me === m()!.driver;
export const isTuner = (): boolean => !!m() && m()!.me === m()!.tuner && !isOwner();
/** Change anything (the owner). */
export const canChange = (): boolean => isOwner();
export const canTune = (): boolean => isOwner() || isTuner();
export const canDrive = (): boolean => isDriver();
export const canPause = (): boolean => isOwner() || isDriver() || isTuner();
/** Only watching: no Pause, no driving, no changes. */
export const watching = (): boolean => !canPause();
/** Others on it, or this device isn't the owner: then the people controls show. With one device, nothing changes. */
export const shown = (): boolean => !!m() && (m()!.list.length > 1 || !isOwner());
export const person = (n: number): Person | undefined => m()?.list.find((p) => p.n === n);
export const nameOf = (n: number): string => person(n)?.name ?? "";
/** ms the owner has been gone, or -1. */
export const ownerGoneMs = (): number => (m() && m()!.gone >= 0 ? m()!.gone + (people.now - people.at) : -1);
export const nobodyOwns = (): boolean => !!m() && !m()!.owner;
/** A device may become the owner now: nobody owns it, or the owner has been gone 30 s. */
export const canTakeOver = (): boolean => !!m() && !isOwner() && (nobodyOwns() || ownerGoneMs() >= 30000);
/** The first owner must set a password before anything else. */
export const mustSetPassword = (): boolean => !!m() && isOwner() && !m()!.pw;

// ---- Messages

gate.drive = () => canDrive();
gate.pause = () => canPause();

// Hello on every connection, again each 1.5 s until the robot answers with who's who: firmware
// before 0.11.0 could drop a hello sent the moment the page connected (it then refused everything).
let helloTimer: ReturnType<typeof setInterval> | null = null;
onConnect(() => {
  const { kind } = deviceKind();
  const hello = () => send({ cmd: "hello", id: myId(), name: myName(), kind, key: storageGet(KEY_KEY) ?? "" });
  const at = Date.now();
  hello();
  if (helloTimer) clearInterval(helloTimer);
  let tries = 0;
  helloTimer = setInterval(() => {
    if (!robot.connected || people.at >= at || people.full || ++tries > 10) { clearInterval(helloTimer!); helloTimer = null; return; }
    hello();
  }, 1500);
});

let tick: ReturnType<typeof setInterval> | null = null;
on("people", (msg) => {
  const p = msg as unknown as PeopleMsg;
  if (p.full) { people.full = true; return; }
  const before = people.msg;
  people.full = false;
  people.msg = p;
  people.at = people.now = Date.now();
  // While the owner is gone, a clock for "left 41 s ago" and when Take control comes
  if (p.gone >= 0 && !tick) tick = setInterval(() => (people.now = Date.now()), 1000);
  if (p.gone < 0 && tick) { clearInterval(tick); tick = null; }
  // What changed for this device
  if (before && before.me === p.me) {
    const was = (x: PeopleMsg) => (x.owner === x.me ? "own" : "") + (x.driver === x.me ? "drive" : "") + (x.tuner === x.me ? "tune" : "");
    const a = was(before), b = was(p);
    if (b.includes("own") && !a.includes("own")) toast("You are the owner now");
    else if (b.includes("drive") && !a.includes("drive")) toast("You can drive now");
    else if (b.includes("tune") && !a.includes("tune")) toast("You can tune now");
    else if (a.includes("drive") && !b.includes("drive") && !b.includes("own")) toast(`${nameOf(p.driver) || "The owner"} is driving now`, false);
    else if (a.includes("tune") && !b.includes("tune")) toast("You can't tune now", false);
    if (people.asked && p.ask !== p.me) people.asked = "";
  }
  if (mustSetPassword()) people.dialog = "setpw";
});
on("ownerKey", (msg) => storageSet(KEY_KEY, String(msg.key ?? "")));

// ---- What this device can ask

export function ask(what: What): void { people.asked = what; send({ cmd: "people", op: "ask", what }); }
export function cancelAsk(): void { people.asked = ""; send({ cmd: "people", op: "cancel" }); }
export function answer(yes: boolean): void { send({ cmd: "people", op: "answer", yes }); }
export function give(n: number, what: What, on: boolean): void { send({ cmd: "people", op: "give", n, what, on }); }
export function stopRole(what: What): void { send({ cmd: "people", op: "stop", what }); }
export function forget(i: number): void { send({ cmd: "people", op: "forget", n: i }); }

const enc = (s: string) => new TextEncoder().encode(s);
export const askingFor = (): "" | What => (m() && m()!.ask === m()!.me ? m()!.askWhat : "");
const pwHash = (pw: string) => sha256(concat(fromHex(m()?.salt ?? ""), enc(pw)));

/** Sign in as the owner: proves the password with this connection's nonce; the password itself never leaves. */
export function signIn(pw: string, remember: boolean): void {
  if (!m()) return;
  const proof = toHex(sha256(concat(fromHex(m()!.nonce), pwHash(pw))));
  send({ cmd: "people", op: "signIn", proof, remember });
}

/** Become the owner (or take control): with no password set yet, straight away; else the sign-in dialog. */
export function becomeOwner(): void {
  if (!m()) return;
  if (!m()!.pw) signIn("", true);
  else people.dialog = "signin";
}

/** The owner sets the password: the robot keeps SHA-256(salt ‖ password). */
export function setPassword(pw: string, remember: boolean): void {
  send({ cmd: "people", op: "setPw", hash: toHex(pwHash(pw)), remember });
}

export const PW_MIN = 6;

export function nameProblem(name: string): string {
  const s = name.trim();
  if (!s) return "Give it a name";
  if (new TextEncoder().encode(s).length > NAME_MAX) return `At most ${NAME_MAX} letters`;
  if (/[\u0000-\u001f\u007f"\\]/.test(s)) return "No quotes or backslashes";
  return "";
}

export function rename(name: string): void {
  const s = name.trim();
  if (nameProblem(s)) return;
  storageSet(NAME_KEY, s);
  send({ cmd: "people", op: "name", name: s });
}

/** The header an upload carries, so the robot knows it's the owner's. */
export const ownerHeader = (): Record<string, string> => ({ "X-SBR-Id": myId() });
