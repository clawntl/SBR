// This page's log (shown on the Log tab) and the short notices at the bottom
// of the screen.

export interface LogLine { text: string; cls: string }

const LOG_MAX = 500;
export const logState = $state({ lines: [] as LogLine[], unseen: 0 });

type Listener = (text: string) => void;
const listeners = new Set<Listener>();

/** Called with every line this page logs (the test runner records them). */
export function onLog(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function appendLog(text: string, cls = ""): void {
  logState.lines.push({ text, cls });
  if (logState.lines.length > LOG_MAX) logState.lines.splice(0, logState.lines.length - LOG_MAX);
}

/** Something this page did, with the clock time. */
export function log(text: string): void {
  appendLog(`${new Date().toLocaleTimeString()}  ${text}`, "pg");
  listeners.forEach((fn) => fn(text));
}

export const toastState = $state({ text: "", ok: true, show: false });
let toastTimer: ReturnType<typeof setTimeout> | undefined;

export function toast(text: string, ok = true): void {
  toastState.text = text;
  toastState.ok = ok;
  toastState.show = true;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastState.show = false; }, 2500);
}
