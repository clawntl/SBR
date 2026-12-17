// The connection to the robot: one WebSocket at /ws carrying JSON messages
// (and binary joystick frames from the page). Reconnects by itself.
import type { Info, Notice, Telemetry } from "./types";
import { log, toast } from "./log.svelte";

type Message = { type: string; [key: string]: unknown };
type Handler = (msg: Message) => void;

export const robot = $state({
  connected: false,
  status: "Connecting...",
  info: null as Info | null,
  telemetry: null as Telemetry | null,
});

const handlers = new Map<string, Set<Handler>>();
let ws: WebSocket | null = null;
let lastMsg = 0;
let retryDelay = 500;
let retryTimer: ReturnType<typeof setTimeout> | null = null;

/** Call `fn` for every message of this type; returns a function that stops it. */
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
  if (isOpen()) ws!.send(data);
}

function setConnected(on: boolean, text: string): void {
  robot.connected = on;
  robot.status = text;
}

function scheduleReconnect(): void {
  if (retryTimer) return;
  retryTimer = setTimeout(() => { retryTimer = null; connect(); }, retryDelay);
  retryDelay = Math.min(retryDelay * 2, 5000);
}

function receive(msg: Message): void {
  if (msg.type === "info") {
    robot.info = msg as unknown as Info;
    document.title = `${robot.info.name} - Self-balancing Robot`;
  } else if (msg.type === "telemetry") {
    robot.telemetry = msg as unknown as Telemetry;
  } else if (msg.type === "notice") {
    const n = msg as unknown as Notice;
    toast(n.text, n.ok);
    log(n.text);
  }
  handlers.get(msg.type)?.forEach((fn) => fn(msg));
  handlers.get("*")?.forEach((fn) => fn(msg));
}

export function connect(): void {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
  setConnected(false, "Connecting...");
  ws = new WebSocket(`ws://${location.host}/ws`);
  ws.binaryType = "arraybuffer";
  ws.onopen = () => {
    retryDelay = 500;
    lastMsg = Date.now();
    setConnected(true, "Connected");
    log("Connected");
  };
  ws.onclose = () => {
    setConnected(false, "Disconnected - retrying...");
    scheduleReconnect();
  };
  ws.onerror = () => ws?.close();
  ws.onmessage = (evt) => {
    lastMsg = Date.now();
    if (typeof evt.data !== "string") return;
    let msg: Message;
    try { msg = JSON.parse(evt.data); } catch { return; }
    receive(msg);
  };
}

// Telemetry comes 10 times a second, so a connection that has gone quiet
// (phone asleep, robot reset, a captive-portal sheet freezing the socket) is
// closed and reopened rather than left hanging.
setInterval(() => {
  if (isOpen() && Date.now() - lastMsg > 3500) ws!.close();
}, 1000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) connect(); });
