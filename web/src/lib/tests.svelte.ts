// Automated tests (Log tab). A test file is JSON (tools/web-tests/README.md):
// a list of steps of a fixed set of kinds, nothing executable. The results
// file holds every message from the robot during the test, this page's log,
// the steps and their results, and the recordings.
import { robot, send, onAny, isOpen } from "./robot.svelte";
import { log, onLog, toast } from "./log.svelte";
import { ask } from "./ask.svelte";
import { settings } from "./settings.svelte";
import { autoDrive, autoStop } from "./drive.svelte";
import { downloadText, stamp } from "./format";
import type { Telemetry } from "./types";

type StepDef = Record<string, unknown> & { text?: string; else?: string };
export interface TestFile { type: "sbr-test"; name?: string; about?: string; steps: StepDef[] }
interface StepResult { i: number; kind: string; text: string; start: number; end?: number; result?: string; note?: string }

const KINDS = ["say", "wait", "waitFor", "drive", "set", "cmd", "record", "saveRecording", "checkSaveRefused", "mark"] as const;
const CMDS = ["timingReset", "pause", "resume"];
const kindOf = (s: StepDef) => KINDS.find((k) => k in s);

export function stepText(s: StepDef): string {
  const k = kindOf(s);
  if (s.text) return s.text;
  switch (k) {
    case "say": return String(s.say);
    case "wait": return `Wait ${s.wait} s`;
    case "waitFor": return `Wait until ${s.waitFor}`;
    case "drive": { const d = s.drive as number[]; return `Drive: turn ${d[0]}, move ${d[1]} for ${s.for} s`; }
    case "set": return "Set " + Object.entries(s.set as object).map(([a, b]) => `${a} = ${b}`).join(", ");
    case "cmd": return String(s.cmd);
    case "record": return `Record ${s.record} s`;
    case "saveRecording": return "Fetch the recording";
    case "checkSaveRefused": return "Check that saving is refused while balancing";
    default: return String(s.mark);
  }
}

export const tests = $state({
  file: null as TestFile | null,
  fileName: "",
  running: false,
  now: "",
  frac: -1,
  button: "",
  current: -1,
  results: [] as StepResult[],
  hasResults: false,
});

let results: Record<string, unknown> | null = null;
let stopWhy: string | null = null;
let wake: (() => void) | null = null;
let go = false;

export async function loadTest(f: File): Promise<void> {
  let t: TestFile;
  try { t = JSON.parse(await f.text()); } catch { toast("That file isn't valid JSON", false); return; }
  const badStep = Array.isArray(t?.steps) ? t.steps.findIndex((s) => !s || !kindOf(s)) : -1;
  const bad = !t || t.type !== "sbr-test" || !Array.isArray(t.steps) ? "That isn't a test file for this robot"
    : badStep >= 0 ? `Step ${badStep + 1} isn't one this page knows`
    : t.steps.some((s) => "cmd" in s && !CMDS.includes(String(s.cmd))) ? "The file asks for a command tests can't use" : "";
  if (bad) { toast(bad, false); return; }
  tests.file = t;
  tests.fileName = f.name;
  tests.results = [];
  tests.now = "";
  tests.frac = -1;
  tests.hasResults = false;
}

export function stopTest(why = "you pressed Stop test"): void {
  if (!stopWhy) stopWhy = why;
  wake?.();
}
export function continueTest(): void { go = true; wake?.(); }

export function saveResults(): void {
  if (!results) return;
  const t = results.test as TestFile;
  const slug = (t.name || "test").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  downloadText(JSON.stringify(results), `sbr-${slug}-${stamp(new Date(String(results.started)))}.json`, "application/json");
}

export async function startTest(): Promise<void> {
  const test = tests.file;
  if (!test || tests.running) return;
  if (!isOpen()) { toast("Not connected", false); return; }
  if (test.steps.some((s) => "drive" in s) &&
      !await ask("Start the test?", "It drives the robot by itself. Clear the space it needs and stay close enough to catch it. Touching the controls or moving a gamepad stick stops it.", "Start")) return;
  await run(test);
}

async function run(test: TestFile): Promise<void> {
  const t0 = performance.now(), now = () => Math.round(performance.now() - t0);
  const R = results = {
    type: "sbr-test-results", format: 1, test, started: new Date().toISOString(),
    page: { firmware: robot.info?.fw, build: robot.info?.build, robot: robot.info?.name, userAgent: navigator.userAgent,
      screen: `${screen.width}x${screen.height}`, window: `${innerWidth}x${innerHeight}` },
    settings: { values: { ...settings.values }, limits: Object.fromEntries(settings.list.map((p) => [p.key, [p.min, p.max]])) },
    steps: [] as StepResult[], events: [] as [number, string][], messages: [] as [number, unknown][],
    recordings: {} as Record<string, string>, restored: {} as Record<string, number>,
  } as Record<string, unknown> & { steps: StepResult[]; events: [number, string][]; messages: [number, unknown][];
    recordings: Record<string, string>; restored: Record<string, number> };
  const live = { t: null as Telemetry | null };  // the latest telemetry
  const notices: [number, string][] = [];
  const changed: Record<string, number> = {};
  const offAny = onAny((m) => {
    R.messages.push([now(), m]);
    if (m.type === "telemetry") live.t = m as unknown as Telemetry;
    if (m.type === "notice") notices.push([now(), String(m.text)]);
  });
  const offLog = onLog((text) => R.events.push([now(), text]));
  const sleep = (ms: number) => new Promise<void>((r) => { wake = r; setTimeout(r, ms); });
  const ui = (text: string, frac = -1, button = "") => { tests.now = text; tests.frac = frac; tests.button = button; };
  const countdown = async (secs: number, text: string, every?: () => void) => {
    const end = performance.now() + secs * 1000;
    while (!stopWhy && performance.now() < end) {
      const left = (end - performance.now()) / 1000;
      ui(`${text} (${Math.ceil(left)} s)`, 1 - left / secs);
      every?.();
      await sleep(Math.min(100, end - performance.now()));
    }
  };
  const fetchRecording = async (name: string) => {
    for (let i = 0; !stopWhy && live.t?.cap?.state !== "done"; i++) {
      if (live.t?.cap?.state === "idle" && i > 20) throw new Error("nothing recorded");
      ui(`Recording... ${live.t?.cap ? (live.t.cap.n / 960).toFixed(1) : 0} s`);
      await sleep(200);
    }
    if (stopWhy) return "stopped";
    ui("Fetching the recording...");
    const r = await fetch("/capture.csv", { cache: "no-store" });
    if (!r.ok) throw new Error("download failed: " + r.status);
    R.recordings[name] = await r.text();
    return `${R.recordings[name].split("\n").length - 2} samples`;
  };

  stopWhy = null;
  tests.running = true;
  tests.results = R.steps;
  log(`Test started: ${test.name || "(no name)"}`);
  for (let i = 0; i < test.steps.length && !stopWhy; i++) {
    const s = test.steps[i], kind = kindOf(s)!, step: StepResult = { i: i + 1, kind, text: stepText(s), start: now() };
    R.steps.push(step);
    tests.results = [...R.steps];
    tests.current = i;
    const text = stepText(s);
    try {
      if (kind === "say") {
        go = false;
        ui(text, -1, String(s.button || "Continue"));
        while (!go && !stopWhy) await sleep(250);
      } else if (kind === "wait") {
        await countdown(+(s.wait as number) || 0, text);
      } else if (kind === "waitFor") {
        const limit = +(s.timeout as number) || 120, end = performance.now() + limit * 1000;
        while (!stopWhy && live.t?.state !== s.waitFor) {
          if (performance.now() > end) throw new Error(`not ${s.waitFor} after ${limit} s`);
          ui(`${text} (now: ${live.t?.state ?? "no data"})`);
          await sleep(200);
        }
      } else if (kind === "drive") {
        if (live.t?.state !== "balancing") throw new Error("not balancing");
        const c = (v: unknown) => Math.max(-1, Math.min(1, +(v as number) || 0));
        const d = s.drive as unknown[];
        await countdown(+(s.for as number) || 0, text, () => {
          if (live.t?.state !== "balancing") stopTest("it stopped balancing");
          else autoDrive(c(d[0]), c(d[1]), () => stopTest("you took over"));
        });
        autoStop();
      } else if (kind === "set") {
        for (const [k, v] of Object.entries(s.set as Record<string, number>)) {
          if (!(k in settings.values)) throw new Error("no setting " + k);
          if (!(k in changed)) changed[k] = settings.values[k];
          send({ cmd: "set", key: k, value: +v });
        }
        await sleep(300);
        step.note = Object.keys(s.set as object).map((k) => `${k} = ${settings.values[k]}`).join(", ");
      } else if (kind === "cmd") {
        send(s.cmd === "pause" || s.cmd === "resume" ? { cmd: "pause", paused: s.cmd === "pause" } : { cmd: s.cmd });
        await sleep(300);
      } else if (kind === "record") {
        send({ cmd: "capture", seconds: Math.min(60, Math.max(1, Math.round(+(s.record as number)))), trigger: s.trigger === "balance" ? "balance" : "now" });
        ui(text);
        await sleep(600);
        if (!s.background) step.note = await fetchRecording(String(s.name || `step${i + 1}`));
      } else if (kind === "saveRecording") {
        step.note = await fetchRecording(String(s.saveRecording));
      } else if (kind === "checkSaveRefused") {
        if (live.t?.state !== "balancing") { step.result = "skipped"; step.note = "not balancing, so it would really save"; }
        else {
          const from = now();
          send({ cmd: "save" });
          await sleep(1500);
          const n = notices.find(([t]) => t >= from);
          step.result = n && /pause first/i.test(n[1]) ? "ok" : "fail";
          step.note = n ? `robot said "${n[1]}"` : "no answer";
        }
      } else if (kind === "mark") {
        log("Test mark: " + s.mark);
      }
      step.result = step.result || (stopWhy ? "stopped" : "ok");
    } catch (e) {
      step.result = "fail";
      step.note = (e as Error).message;
      if (s.else !== "continue") stopTest(`Step ${i + 1}: ${(e as Error).message}`);
    }
    autoStop();
    step.end = now();
    tests.results = [...R.steps];
  }
  autoStop();
  for (const [k, v] of Object.entries(changed)) { send({ cmd: "set", key: k, value: v }); R.restored[k] = v; }
  await new Promise((r) => setTimeout(r, 400));
  R.ended = new Date().toISOString();
  R.stopped = stopWhy;
  R.settingsEnd = { ...settings.values };
  offAny();
  offLog();
  tests.running = false;
  tests.current = -1;
  tests.hasResults = true;
  ui(stopWhy ? `Stopped: ${stopWhy}. The results so far are saved.` : "Finished. The results file is saved: send it to Claude.");
  log(`Test ${stopWhy ? "stopped (" + stopWhy + ")" : "finished"}: ${test.name || ""}`);
  saveResults();
}
