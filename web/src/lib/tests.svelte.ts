// Automated tests (Log tab). A test file is JSON (tools/web-tests/README.md):
// a list of steps of a fixed set of kinds, nothing executable. The results
// file holds every message from the robot during the test, this page's log,
// the steps and their results, and the recordings.
//
// A "say" step with "run" begins a run. Runs can be done again one by one: the
// new recording takes the old one's place, and what fails ends only its run. A
// file without runs goes from start to end, and what fails stops it.
import { robot, send, onAny, isOpen, goOffline, goOnline } from "./robot.svelte";
import { log, onLog, toast } from "./log.svelte";
import { ask } from "./ask.svelte";
import { settings } from "./settings.svelte";
import { autoDrive, autoStop } from "./drive.svelte";
import { downloadText, stamp } from "./format";
import { WayBack } from "./goback";
import type { Telemetry } from "./types";

type StepDef = Record<string, unknown> & { text?: string; else?: string };
export interface TestFile { type: "sbr-test"; name?: string; about?: string; steps: StepDef[] }
interface StepResult { run?: number; i: number; kind: string; text: string; start: number; end?: number; result?: string; note?: string }

const KINDS = ["say", "wait", "waitFor", "offline", "drive", "return", "spin", "set", "cmd", "record", "saveRecording", "checkSaveRefused", "mark"] as const;
const DRIVE_GAP_MS = 500;
const RETURN_MAX_S = 20;
const RETURN_S = 6;  // about how long it takes, for the progress bar
const SPIN_MAX = 0.5;  // A: the robot's own limit for test currents (kTestCurrentMaxA)
const CMDS = ["timingReset", "pause", "resume"];
const kindOf = (s: StepDef) => KINDS.find((k) => k in s);

/** A run of the file: steps from..to, its instruction first. */
interface RunDef { title: string; place: string; text: string; after: string; from: number; to: number; drives: boolean; needsUp: boolean; secs: number }
export interface RunRow { title: string; result: "" | "ok" | "fail"; note: string; tries: number }

function runsOf(t: TestFile): RunDef[] {
  const at = t.steps.flatMap((s, i) => ("run" in s ? [i] : []));
  return at.map((from, k) => {
    const s = t.steps[from], to = at[k + 1] ?? t.steps.length, all = t.steps.slice(from + 1, to);
    const num = (v: unknown) => +(v as number) || 0;
    let secs = 0, until = 0;
    for (const x of all) {
      if ("record" in x && x.background) until = secs + num(x.record);
      else secs += "record" in x ? num(x.record) : "wait" in x ? num(x.wait) : "drive" in x ? num(x.for) : "return" in x ? RETURN_S : 0;
    }
    const drives = all.some((x) => "drive" in x || "return" in x);
    const first = all.find((x) => !("set" in x || "cmd" in x || "mark" in x));
    return { title: String(s.run), place: String(s.place ?? ""), text: String(s.say), after: String(s.after ?? ""), from, to, drives,
      needsUp: drives || first?.waitFor === "balancing", secs: Math.max(secs, until, 1) };
  });
}

export function stepText(s: StepDef): string {
  const k = kindOf(s);
  if (s.text) return s.text;
  switch (k) {
    case "say": return String(s.say);
    case "wait": return `Wait ${s.wait} s`;
    case "waitFor": return `Wait until ${s.waitFor}`;
    case "offline": return `This page offline for ${s.offline} s`;
    case "drive": { const d = s.drive as number[]; return `Drive: turn ${d[0]}, move ${d[1]} for ${s.for} s`; }
    case "return": return "Back to where it started";
    case "spin": { const d = s.spin as number[]; return `Spin the wheels: ${d[0]} A left, ${d[1]} A right for ${s.for} s`; }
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
  /** ready: not started, or over. ask: before a run. run: steps going by. say: a step with a text and a button. end: all runs done. */
  phase: "ready" as "ready" | "ask" | "run" | "say" | "end",
  now: "",        // what it does now, or the step's text
  left: -1,       // s left of it; -1: none shown
  frac: -1,       // of the whole run, or of the step in a file without runs
  button: "",
  note: "",       // ask, end: what to do first
  hint: "",       // ask: why it can't go on yet
  over: "",       // how the last test ended
  runs: [] as RunRow[],
  at: 0,          // the run that is on, or asked for
  next: 0,        // the first run not done yet
  place: "", text: "", drives: false,
  current: -1,
  results: [] as StepResult[],
  hasResults: false,
});

let results: Record<string, unknown> | null = null;
let stopWhy: string | null = null;
let wake: (() => void) | null = null;
let go = false;
let jump: number | null = null;     // a run to do (again) instead of what is on now
let runWhy: string | null = null;   // why this run ended early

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
  tests.runs = runsOf(t).map((r) => ({ title: r.title, result: "", note: "", tries: 0 }));
  tests.over = "";
  tests.phase = "ready";
  tests.hasResults = false;
}

export function stopTest(why = "you pressed Stop test"): void {
  if (!stopWhy) stopWhy = why;
  wake?.();
}
export function continueTest(): void { go = true; wake?.(); }
/** Does run k (again), now or, if it is on, from its beginning. */
export function redoRun(k: number): void { jump = k; wake?.(); }
/** Not again after all: on to the next one. Its old result stays. */
export function skipRedo(): void { jump = tests.next; wake?.(); }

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
  if (test.steps.some((s) => "drive" in s || "return" in s) &&
      !await ask("Start the test?", "It drives the robot by itself. Clear the space it needs and stay close enough to catch it. Touching the controls or moving a gamepad stick stops it.", "Start")) return;
  if (test.steps.some((s) => "spin" in s) &&
      !await ask("Start the test?", "It spins the wheels by itself, up to full speed. Put the robot on its stand with both wheels off the floor, and keep hands and cables clear of them.", "Start")) return;
  await run(test);
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

async function run(test: TestFile): Promise<void> {
  const runs = runsOf(test), whole = !runs.length;
  const t0 = performance.now(), now = () => Math.round(performance.now() - t0);
  const R = results = {
    type: "sbr-test-results", format: 1, test, started: new Date().toISOString(),
    page: { firmware: robot.info?.fw, build: robot.info?.build, robot: robot.info?.name, userAgent: navigator.userAgent,
      screen: `${screen.width}x${screen.height}`, window: `${innerWidth}x${innerHeight}` },
    settings: { values: { ...settings.values }, limits: Object.fromEntries(settings.list.map((p) => [p.key, [p.min, p.max]])), curve: $state.snapshot(settings.curve) },
    steps: [] as StepResult[], events: [] as [number, string][], messages: [] as [number, unknown][],
    recordings: {} as Record<string, string>, restored: {} as Record<string, number>,
    runs: [] as RunRow[], redone: [] as StepResult[],  // redone: the steps of runs that were done again
  } as Record<string, unknown> & { steps: StepResult[]; runs: RunRow[]; redone: StepResult[]; events: [number, string][]; messages: [number, unknown][];
    recordings: Record<string, string>; restored: Record<string, number> };
  const live = { t: null as Telemetry | null, at: 0 };  // the latest telemetry, and when (ms into the test)
  // Where it is from where the last recording began. Lost once it stops balancing: it may have been carried.
  let back: WayBack | null = null, backLost = 0;
  const notices: [number, string][] = [];
  const changed: Record<string, number> = {};
  const follow = (t: Telemetry) => {
    if (t.state === "balancing") { back?.seen(t); backLost = 0; }
    else if (!backLost) backLost = live.at || 1;
    else if (live.at - backLost > DRIVE_GAP_MS) back = null;
  };
  const offAny = onAny((m) => {
    R.messages.push([now(), m]);
    if (m.type === "telemetry") { live.t = m as unknown as Telemetry; live.at = now(); follow(live.t); }
    if (m.type === "notice") notices.push([now(), String(m.text)]);
  });
  const offLog = onLog((text) => R.events.push([now(), text]));
  const sleep = (ms: number) => new Promise<void>((r) => { wake = r; setTimeout(r, ms); });
  const halt = () => !!stopWhy || jump !== null || !!runWhy;
  const endRun = (why: string) => { if (whole) stopTest(why); else { runWhy ??= why; wake?.(); } };
  let runBegan = 0, runSecs = 0;  // for the bar: over the whole run
  const ui = (text: string, left = -1, frac = -1) => {
    tests.now = text;
    tests.left = left;
    tests.frac = runSecs ? Math.min(1, (performance.now() - runBegan) / 1000 / runSecs) : frac;
  };
  const countdown = async (secs: number, text: string, every?: () => boolean | void) => {  // every: true ends it
    const end = performance.now() + secs * 1000;
    while (!halt() && performance.now() < end) {
      const left = (end - performance.now()) / 1000;
      ui(text, left, 1 - left / secs);
      if (every?.()) return;
      await sleep(Math.min(100, end - performance.now()));
    }
  };
  // Only telemetry that came after `since` counts: an old "done" (from the
  // last recording, or from before a dropped connection) must not fetch the
  // last recording again (2026-12-22: the second push test saved the first).
  let recordSince = 0, recordSecs = 0;
  const startRecording = async (secs: number, trigger: string) => {
    for (let tries = 0; ; tries++) {
      while (!halt() && !isOpen()) { ui("Waiting for the connection..."); await sleep(250); }
      const at = now();
      send({ cmd: "capture", seconds: secs, trigger });
      const end = performance.now() + 3000;
      while (!halt() && performance.now() < end) {
        const st = live.at > at ? live.t?.cap?.state : undefined;
        if (st === "recording" || st === "armed") { recordSince = at; recordSecs = secs; return; }
        await sleep(100);
      }
      if (halt()) return;
      if (tries >= 2) throw new Error("the recording didn't start");
    }
  };
  // The step's own text stays up while it records (it says what to do, such
  // as "push it now"), with the time left.
  const fetchRecording = async (name: string, text = "Recording") => {
    while (!halt() && !(isOpen() && live.at > recordSince && live.t?.cap?.state === "done")) {
      if (live.at > recordSince && live.t?.cap?.state === "idle") throw new Error("nothing recorded");
      const done = Math.min(1, (live.t?.cap?.n ?? 0) / 960 / (recordSecs || 1));
      if (isOpen()) ui(text, recordSecs * (1 - done), done); else ui("Waiting for the connection...", -1, done);
      await sleep(200);
    }
    if (halt()) return "stopped";
    ui("Fetching the recording...");
    let r = await fetch("/capture.csv", { cache: "no-store" });
    for (let i = 0; r.status === 503 && i < 20 && !halt(); i++) {  // still sending one: wait
      await sleep(1000);
      r = await fetch("/capture.csv", { cache: "no-store" });
    }
    if (!r.ok) throw new Error("download failed: " + r.status);
    const csv = await r.text();
    if (halt()) return "stopped";
    R.recordings[name] = csv;
    return `${R.recordings[name].split("\n").length - 2} samples`;
  };

  stopWhy = null;
  jump = null;
  runWhy = null;
  tests.running = true;
  tests.over = "";
  tests.at = tests.next = 0;
  tests.runs = runs.map((r) => ({ title: r.title, result: "", note: "", tries: 0 }));
  // A reload or leaving the page ends the test and loses its results: the browser asks first.
  const keep = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
  addEventListener("beforeunload", keep);
  tests.results = R.steps;
  log(`Test started: ${test.name || "(no name)"}`);

  /** One step. False: it failed, and the steps after it make no sense. */
  const doStep = async (i: number, run?: number): Promise<boolean> => {
    const s = test.steps[i], kind = kindOf(s)!, step: StepResult = { i: i + 1, kind, text: stepText(s), start: now() };
    if (run !== undefined) step.run = run + 1;
    R.steps.push(step);
    tests.results = [...R.steps];
    tests.current = i;
    tests.phase = kind === "say" ? "say" : "run";
    let good = true;
    const text = stepText(s);
    try {
      if (kind === "say") {
        go = false;
        ui(text);
        tests.button = String(s.button || "Continue");
        while (!go && !halt()) await sleep(250);
      } else if (kind === "wait") {
        await countdown(+(s.wait as number) || 0, text);
      } else if (kind === "waitFor") {
        // Only telemetry that came after this step started: after a time
        // offline, the last one from before would still say balancing.
        const limit = +(s.timeout as number) || 120, end = performance.now() + limit * 1000;
        const fresh = () => isOpen() && live.at > step.start;
        while (!halt() && !(fresh() && live.t?.state === s.waitFor)) {
          if (performance.now() > end) throw new Error(`not ${s.waitFor} after ${limit} s`);
          ui(`${text} (now: ${fresh() ? live.t?.state : isOpen() ? "waiting for data" : "not connected"})`);
          await sleep(200);
        }
      } else if (kind === "offline") {
        const secs = Math.max(1, +(s.offline as number) || 0);
        goOffline(secs * 1000);
        await countdown(secs, text);
        goOnline();
      } else if (kind === "drive" || kind === "return") {
        // A short break in balancing (the IMU dropping out for 0.1 s, H-1) is
        // ridden over and noted; longer than DRIVE_GAP_MS ends the run (or the
        // test, without runs), or with "else": "continue" only this step.
        const c = (v: unknown) => Math.max(-1, Math.min(1, +(v as number) || 0));
        // "return": back to where the last recording began, facing as it did then.
        const d = s.drive as unknown[], way = back as WayBack | null, top = Math.max(0.1, +(s.return as number) || 0.3);
        if (kind === "return" && !way) throw new Error("it stopped balancing since the start, so it doesn't know the way");
        way?.begin();
        let since = live.t?.state === "balancing" ? 0 : performance.now(), breaks = 0, at = performance.now(), home = false;
        await countdown(kind === "return" ? RETURN_MAX_S : +(s.for as number) || 0, text, () => {
          if (live.t?.state === "balancing") {
            since = 0;
            let x = c(d?.[0]), y = c(d?.[1]);
            if (kind === "return") {
              const t = performance.now(), go = way!.next(top, (t - at) / 1000);
              at = t;
              if (!go) return home = true;
              x = c(-go.turn / (settings.values.turnMax || 90));
              y = c(go.v / (settings.values.vMax || 1));
            }
            autoDrive(x, y, () => endRun("you took over"));
          } else if (!since) {
            since = performance.now();
            breaks++;
          } else if (performance.now() - since > DRIVE_GAP_MS) {
            if (s.else === "continue") throw new Error("it stopped balancing");
            endRun("it stopped balancing");
          }
        });
        autoStop();
        step.note = [breaks ? `rode over ${breaks} short break${breaks > 1 ? "s" : ""} in balancing` : "", kind === "return" ? `back to ${way!.where}` : ""].filter(Boolean).join("; ") || undefined;
        if (runWhy) throw new Error(runWhy);
        if (kind === "return" && !home && !halt()) throw new Error(`not back after ${RETURN_MAX_S} s: ${way!.where}`);
      } else if (kind === "spin") {
        // Test currents through the robot's safety gate, which needs it paused
        // with the motors on; it goes back to 0 A by itself without a repeat.
        const st = live.t?.state;
        if (st !== "paused" && st !== "tipped") throw new Error(st === "motors-off" ? "motors off: start them first" : `not paused (${st ?? "no data"})`);
        const c = (v: unknown) => Math.max(-SPIN_MAX, Math.min(SPIN_MAX, +(v as number) || 0));
        const d = s.spin as unknown[];
        let last = 0;
        try {
          await countdown(+(s.for as number) || 0, text, () => {
            if (performance.now() - last < 300) return;
            last = performance.now();
            send({ cmd: "drv", op: "test", l: c(d[0]), r: c(d[1]) });
          });
        } finally {
          send({ cmd: "drv", op: "test", l: 0, r: 0 });
        }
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
        ui(text);
        back = new WayBack();
        await startRecording(Math.min(60, Math.max(1, Math.round(+(s.record as number)))), s.trigger === "balance" ? "balance" : "now");
        if (!s.background) step.note = await fetchRecording(String(s.name || `step${i + 1}`), text);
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
      step.result = step.result || (halt() ? "stopped" : "ok");
    } catch (e) {
      step.result = "fail";
      step.note = (e as Error).message;
      if (runWhy || s.else !== "continue") {  // runWhy: you took over, so nothing drives on
        good = false;
        if (whole) stopTest(`Step ${i + 1}: ${(e as Error).message}`);
      }
    }
    autoStop();
    step.end = now();
    tests.results = [...R.steps];
    return good;
  };

  /** Before run k: what to do, and Continue (once it balances, if it has to). False: something else was chosen. */
  const askRun = async (k: number, note: string): Promise<boolean> => {
    const r = runs[k];
    Object.assign(tests, { phase: "ask", at: k, place: r.place, text: r.text, drives: r.drives, note, current: r.from });
    go = false;
    while (!go && !stopWhy && jump === null) {
      const up = isOpen() && live.t?.state === "balancing";
      tests.hint = !r.needsUp || up ? "" : !isOpen() || !live.t ? "Waiting for the connection." : "Stand it up and press Resume first.";
      await sleep(200);
      if (tests.hint) go = false;
    }
    return go && !stopWhy && jump === null;
  };

  const doRun = async (k: number): Promise<void> => {
    const r = runs[k], row = tests.runs[k];
    // Done again: what it had goes, its steps are kept apart.
    R.redone.push(...R.steps.filter((x) => x.run === k + 1));
    R.steps = R.steps.filter((x) => x.run !== k + 1);
    for (const s of test.steps.slice(r.from, r.to)) if ("record" in s) delete R.recordings[String(s.name)];
    Object.assign(row, { result: "", note: "", tries: row.tries + 1 });
    log(`Test run ${k + 1}: ${r.title}${row.tries > 1 ? ", again" : ""}`);
    runBegan = performance.now();
    runSecs = r.secs;
    runWhy = null;
    let bad = "";
    for (let i = r.from + 1; i < r.to && !stopWhy && jump === null; i++) {
      // After a failure only the recording is still worth having.
      if (bad && !("saveRecording" in test.steps[i])) continue;
      if (!await doStep(i, k)) bad ||= R.steps[R.steps.length - 1].note || "failed";
      runWhy = null;
    }
    runSecs = 0;
    if (stopWhy || jump !== null) {
      send({ cmd: "captureCancel" });
      row.note = stopWhy ? "Stopped" : "Started again";
      return;
    }
    const steps = R.steps.filter((x) => x.run === k + 1), failed = bad || steps.find((x) => x.result === "fail")?.note;
    row.result = failed ? "fail" : "ok";
    row.note = failed ? cap(failed) : cap(steps.find((x) => x.kind === "return")?.note?.replace(/^.*; /, "") ?? "")
      || (steps.some((x) => /ecord/.test(x.kind)) ? "Recorded" : "Done");
  };

  if (whole) {
    for (let i = 0; i < test.steps.length && !stopWhy; i++) await doStep(i);
  } else {
    for (let i = 0; i < runs[0].from && !stopWhy; i++) if (!await doStep(i)) stopTest(`Step ${i + 1}: ${R.steps[i].note}`);
    let note = "";
    while (!stopWhy) {
      const undone = tests.runs.findIndex((r) => !r.result);
      tests.next = undone < 0 ? runs.length : undone;
      const k: number = jump ?? tests.next;
      jump = null;
      if (k < runs.length) {
        if (!await askRun(k, note)) continue;
        await doRun(k);
        if (stopWhy || jump !== null) continue;
        note = runs[k].after;
      } else {
        Object.assign(tests, { phase: "end", at: runs.length, note, current: -1 });
        go = false;
        while (!go && !stopWhy && jump === null) await sleep(250);
        if (go) break;
      }
    }
  }
  R.runs = $state.snapshot(tests.runs);
  autoStop();
  for (const [k, v] of Object.entries(changed)) { send({ cmd: "set", key: k, value: v }); R.restored[k] = v; }
  await new Promise((r) => setTimeout(r, 400));
  R.ended = new Date().toISOString();
  R.stopped = stopWhy;
  R.settingsEnd = { ...settings.values };
  offAny();
  offLog();
  removeEventListener("beforeunload", keep);
  tests.running = false;
  tests.current = -1;
  tests.phase = "ready";
  tests.hasResults = true;
  tests.over = stopWhy ? `Stopped: ${stopWhy}. The results so far are saved.` : "Finished. The results file is saved: send it to Claude.";
  log(`Test ${stopWhy ? "stopped (" + stopWhy + ")" : "finished"}: ${test.name || ""}`);
  saveResults();
}
