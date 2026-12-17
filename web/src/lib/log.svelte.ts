// The log (Log tab): what the robot said (its notices, and its state changes
// as this page saw them) and what this page did, with the clock time; and the
// short notices at the bottom of the screen.

export type LogSource = "robot" | "page";
export interface LogLine { time: string; text: string; src: LogSource; level: "" | "warn" | "bad" | "sep" }

const LOG_MAX = 500;
export const logState = $state({ lines: [] as LogLine[] });

type Listener = (text: string) => void;
const listeners = new Set<Listener>();

/** Called with every line the page logs (the test runner records them). */
export function onLog(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function appendLog(text: string, src: LogSource = "page", level: LogLine["level"] = ""): void {
  logState.lines.push({ time: new Date().toLocaleTimeString(), text, src, level });
  if (logState.lines.length > LOG_MAX) logState.lines.splice(0, logState.lines.length - LOG_MAX);
  listeners.forEach((fn) => fn(text));
}

/** Something this page did. */
export function log(text: string): void {
  appendLog(text, "page");
}

export function clearLog(): void {
  logState.lines = [];
}

export function logText(lines: LogLine[] = logState.lines): string {
  return lines.map((l) => `${l.time}  ${l.src === "robot" ? "robot" : "page "}  ${l.text}`).join("\n") + "\n";
}

export const toastState = $state({ text: "", ok: true, show: false });
let toastTimer: ReturnType<typeof setTimeout> | undefined;

export function toast(text: string, ok = true): void {
  toastState.text = text;
  toastState.ok = ok;
  toastState.show = true;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastState.show = false; }, ok ? 2500 : 4000);
}
