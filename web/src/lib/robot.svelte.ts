// The connection to the robot: one WebSocket at /ws carrying JSON messages
// (and binary joystick frames from the page). Reconnects by itself.
import type { DriversMsg, GyroMsg, Info, Notice, Telemetry, WifiMsg } from "./types";
import { appendLog, log, toast } from "./log.svelte";
import { STATE_TEXT } from "./format";

type Message = { type: string; [key: string]: unknown };
type Handler = (msg: Message) => void;

export const robot = $state({
  connected: false,
  info: null as Info | null,
  telemetry: null as Telemetry | null,
  gyro: null as GyroMsg | null,
  drivers: null as DriversMsg | null,
  wifi: null as WifiMsg | null,
});

const handlers = new Map<string, Set<Handler>>();
let ws: WebSocket | null = null;
let lastMsg = 0;
let triedAt = 0;
let retryDelay = 500;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let lastState = "";

/** Call `fn` for every message of this type; returns a function that stops it. */
/** Notices starting with this (or with any of several, split by |) aren't shown as a toast (a dialog shows them itself); still logged. */
export const quiet = { prefix: "" };

/** What this device may do (people.svelte.ts sets them): a page that only
 *  watches sends no drive frames, and its Pause buttons say why not. */
export const gate = { drive: (): boolean => true, pause: (): boolean => true };

const connectHooks = new Set<() => void>();
/** Called on every new connection, before anything else is sent (people.svelte.ts says hello). */
export function onConnect(fn: () => void): () => void {
  connectHooks.add(fn);
  return () => connectHooks.delete(fn);
}

export function on(type: string, fn: Handler): () => void {
  let set = handlers.get(type);
  if (!set) handlers.set(type, (set = new Set()));
  set.add(fn);
  return () => set.delete(fn);
}

/** Every message, whatever its type (the test runner records them all). */
export function onAny(fn: Handler): () => void {
  return on("*", fn);
}

export function isOpen(): boolean {
  return ws !== null && ws.readyState === WebSocket.OPEN;
}

export function send(obj: object): void {
  if (isOpen()) ws!.send(JSON.stringify(obj));
}

export function sendBinary(data: ArrayBuffer | ArrayBufferView<ArrayBuffer>): void {
  if (isOpen() && gate.drive()) ws!.send(data);
}

/** Pause or resume, from any button. */
export function setPaused(paused: boolean): void {
  if (!gate.pause()) { toast("Only the owner, the driver or the tuner can pause it", false); return; }
  send({ cmd: "pause", paused });
  log(paused ? "Pause" : "Resume");
}

// A test's `offline` step: no connection until then (ms since 1970), so the robot has no traffic.
let offlineUntil = 0;
/** Closes the connection and keeps it closed for ms, then reconnects (automated tests). */
export function goOffline(ms: number): void {
  offlineUntil = Date.now() + ms;
  log(`Offline for ${Math.round(ms / 1000)} s (test)`);
  drop();
}

/** Ends an `offline` step early (a stopped test). */
export function goOnline(): void {
  offlineUntil = 0;
  connect();
}

function scheduleReconnect(): void {
  if (retryTimer) return;
  const wait = Math.max(retryDelay, offlineUntil - Date.now());
  retryTimer = setTimeout(() => { retryTimer = null; connect(); }, wait);
  retryDelay = Math.min(retryDelay * 2, 5000);
}

function receive(msg: Message): void {
  switch (msg.type) {
    case "info":
      robot.info = msg as unknown as Info;
      document.title = robot.info.name;
      break;
    case "wifi":
      robot.wifi = msg as unknown as WifiMsg;
      break;
    case "telemetry": {
      const t = msg as unknown as Telemetry;
      robot.telemetry = t;
      if (t.state !== lastState) {
        if (lastState) {
          const level = t.state === "imu-stall" ? "bad" : t.state === "tipped" ? "warn" : "";
          appendLog(STATE_TEXT[t.state] ?? t.state, "robot", level);
        }
        lastState = t.state;
      }
      break;
    }
    case "gyro":
      robot.gyro = msg as unknown as GyroMsg;
      break;
    case "drivers":
      robot.drivers = msg as unknown as DriversMsg;
      break;
    case "notice": {
      const n = msg as unknown as Notice;
      if (!quiet.prefix || !quiet.prefix.split("|").some((p) => n.text.startsWith(p))) toast(n.text, n.ok);
      appendLog(n.text, "robot", n.ok ? "" : "warn");
      break;
    }
  }
  handlers.get(msg.type)?.forEach((fn) => fn(msg));
  handlers.get("*")?.forEach((fn) => fn(msg));
}

/** Gives up on the connection now, without waiting for the browser's close
 *  event: with the robot gone (battery pulled) nothing answers the close, and
 *  the browser holds that event back for a minute. */
function drop(): void {
  const old = ws;
  ws = null;
  old?.close();
  if (robot.connected) log("Connection lost");
  robot.connected = false;
  lastState = "";
  scheduleReconnect();
}

export function connect(): void {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
  if (Date.now() < offlineUntil) { scheduleReconnect(); return; }
  triedAt = Date.now();
  // Each socket's events count only while it is the current one: a dropped
  // one's close can come long after the next has connected.
  const s = ws = new WebSocket(`ws://${location.host}/ws`);
  s.binaryType = "arraybuffer";
  s.onopen = () => {
    if (s !== ws) return;
    retryDelay = 500;
    lastMsg = Date.now();
    robot.connected = true;
    connectHooks.forEach((fn) => fn());
    log("Connected");
  };
  s.onclose = () => { if (s === ws) drop(); };
  s.onmessage = (evt) => {
    if (s !== ws) return;
    lastMsg = Date.now();
    if (typeof evt.data !== "string") return;
    let msg: Message;
    try { msg = JSON.parse(evt.data); } catch { return; }
    receive(msg);
  };
}

// Telemetry comes 10 times a second, so a connection that has gone quiet
// (phone asleep, robot reset, a captive-portal sheet freezing the socket) is
// dropped and opened again rather than left hanging. So is a try that gets no
// answer: one made while the Wi-Fi was away can hang long after it is back.
function dropIfDead(): void {
  if (isOpen() ? Date.now() - lastMsg > 3500 : ws?.readyState === WebSocket.CONNECTING && Date.now() - triedAt > 6000) drop();
}
setInterval(dropIfDead, 1000);

// Back on the page, or the phone back on a network: try now, not at the next
// retry. A try made before that may have gone out over mobile data, so start again.
function tryNow(): void {
  if (document.hidden) return;
  dropIfDead();
  if (ws?.readyState === WebSocket.CONNECTING && Date.now() - triedAt > 1000) drop();
  retryDelay = 500;
  connect();
}
document.addEventListener("visibilitychange", tryNow);
addEventListener("pageshow", tryNow);
addEventListener("focus", tryNow);
addEventListener("online", tryNow);
