<!-- Log tab: what the robot and this page did, and (in developer mode, or
     while one runs) the automated tests beside it. -->
<script lang="ts">
  import { tick } from "svelte";
  import { logState, clearLog, logText } from "../lib/log.svelte";
  import { robot } from "../lib/robot.svelte";
  import { downloadText, stamp } from "../lib/format";
  import { tests, loadTest, startTest, stopTest, continueTest, saveResults, stepText } from "../lib/tests.svelte";
  import Card from "../lib/ui/Card.svelte";
  import Seg from "../lib/ui/Seg.svelte";
  import Icon from "../lib/ui/Icon.svelte";
  import { dev } from "../lib/dev.svelte";
  import { canChange } from "../lib/people.svelte";

  let filter = $state<"all" | "robot" | "page">("all");
  let follow = $state(true);
  let box: HTMLDivElement | undefined = $state();
  const lines = $derived(filter === "all" ? logState.lines : logState.lines.filter((l) => l.src === filter));

  $effect(() => {
    void lines.length;
    if (follow && box) tick().then(() => { if (box) box.scrollTop = box.scrollHeight; });
  });

  let testInput: HTMLInputElement | undefined = $state();
  const file = $derived(tests.file);
  const sub = $derived(file ? tests.fileName : "load a test file");
  /** Developer mode only (Settings), unless one is running or has results to save. */
  const showTests = $derived(dev.on || tests.running || tests.hasResults);
</script>

<div class="logg" class:one={!showTests}>
  {#if showTests}
  <Card title="Automated tests" {sub} class="flexcol tests"
        help="A test file tells you what to do, can drive the robot, change settings (put back at the end) and record, then saves one results file with everything in it. Stop test ends it at any time and the robot keeps balancing; Pause stops the motors. Keep the screen on and this page open until it finishes. Saving the file needs a normal browser.">
    {#snippet head()}
      <span class="spacer"></span>
      <button type="button" class="btn sm ghost" disabled={tests.running} onclick={() => testInput?.click()}>Load…</button>
      <input bind:this={testInput} type="file" accept=".json,application/json" hidden
             onchange={() => { const f = testInput?.files?.[0]; if (f) loadTest(f); if (testInput) testInput.value = ""; }} />
    {/snippet}
    {#if file}
      {#if file.about}<p class="muted small about">{file.name ? `${file.name}: ` : ""}{file.about}</p>{/if}
      {#if tests.running}
        <div class="nowbox">
          <div class="k">Step {tests.current + 1} of {file.steps.length}</div>
          <div class="what">{tests.now || "..."}</div>
          {#if tests.frac >= 0}<div class="bar-track"><div class="bar-fill" style:width="{tests.frac * 100}%"></div></div>{/if}
          <div class="row">
            {#if tests.button}<button type="button" class="btn primary" onclick={continueTest}>{tests.button}</button>{/if}
            <button type="button" class="btn danger" onclick={() => stopTest()}>Stop test</button>
          </div>
        </div>
      {:else}
        <div class="row">
          <button type="button" class="btn primary" disabled={!robot.connected || !canChange()} title={canChange() ? "" : "Only the owner runs tests"}
                  onclick={startTest}><Icon name="play" />Start</button>
          {#if tests.hasResults}<button type="button" class="btn" onclick={saveResults}><Icon name="down" />Save results</button>{/if}
        </div>
      {/if}
      <ol class="stepper">
        {#each file.steps as s, i (i)}
          {@const r = tests.results[i]}
          <li data-n={i + 1} class:now={i === tests.current && tests.running} class:ok={r?.result === "ok"}
              class:fail={r?.result === "fail" || r?.result === "stopped"}>
            <span>{stepText(s)}{#if r?.result && i !== tests.current}<span class="res"> · {r.result}{r.note ? `: ${r.note}` : ""}</span>{/if}</span>
          </li>
        {/each}
      </ol>
    {:else}
      <p class="muted small about">No test file loaded.</p>
      {#if tests.hasResults}<div class="row"><button type="button" class="btn" onclick={saveResults}><Icon name="down" />Save results</button></div>{/if}
    {/if}
  </Card>
  {/if}

  <Card title="Log" class="flexcol logc">
    {#snippet head()}
      <span class="spacer"></span>
      <Seg label="Show" value={filter} onchange={(v) => (filter = v as typeof filter)}
           options={[{ value: "all", label: "All" }, { value: "robot", label: "Robot" }, { value: "page", label: "This page" }]} />
      <button type="button" class="iconbtn" class:on={follow} title="Follow the newest" aria-pressed={follow} aria-label="Follow"
              onclick={() => (follow = !follow)}><Icon name="follow" /></button>
      <button type="button" class="iconbtn" title="Save to a file" aria-label="Export"
              onclick={() => downloadText(logText(), `${robot.info?.name ?? "robot"}-log-${stamp()}.txt`, "text/plain")}><Icon name="down" /></button>
      <button type="button" class="iconbtn" title="Clear" aria-label="Clear" onclick={clearLog}><Icon name="trash" /></button>
    {/snippet}
    <div class="log" bind:this={box} onscroll={() => { if (box && box.scrollTop + box.clientHeight < box.scrollHeight - 30) follow = false; }}>
      {#each lines as l, i (i)}
        <div class="{l.src} {l.level}"><i></i><span class="t">{l.time}</span><span class="x">{l.text}</span></div>
      {:else}
        <div class="muted">Nothing yet.</div>
      {/each}
    </div>
    <div class="logkey"><span><i></i>robot</span><span><i class="pg"></i>this page</span><span><i class="w"></i>warning</span></div>
  </Card>
</div>

<style>
  /* PC and phone on its side: the two cards fill the screen's height, side by side */
  .logg {
    display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.5fr); gap: 0 14px; align-items: stretch;
    height: calc(100dvh - var(--bar) - var(--nav) - 40px); min-height: 420px; max-width: 1400px; margin: 0 auto;
  }
  .logg.one { grid-template-columns: minmax(0, 1fr); max-width: 1100px; }
  .logg > :global(.card) { min-height: 0; margin-bottom: 0; }
  .about { margin: 0 0 10px; }
  .nowbox { background: var(--surface-2); border: 1px solid var(--accent); border-radius: var(--r-sm); padding: 12px 14px; }
  .nowbox .k { font-size: 11px; text-transform: uppercase; letter-spacing: .05em; color: var(--muted); font-weight: 700; }
  .nowbox .what { font-size: 17px; font-weight: 650; margin: 4px 0 10px; }
  .nowbox .row { margin-top: 12px; }
  .stepper { list-style: none; margin: 12px 0 0; padding: 0; overflow: auto; flex: 1 1 auto; min-height: 0; }
  .stepper li { display: flex; gap: 10px; align-items: flex-start; padding: 6px 0; font-size: 13.5px; color: var(--muted); }
  .stepper li::before {
    content: attr(data-n); width: 22px; height: 22px; border-radius: 50%; border: 1.5px solid var(--line-2); display: grid;
    place-items: center; font-size: 11px; font-weight: 700; flex: none; color: var(--muted);
  }
  .stepper li.ok::before { content: "✓"; background: color-mix(in srgb, var(--ok) 18%, transparent); border-color: transparent; color: var(--ok); }
  .stepper li.fail::before { content: "✕"; background: color-mix(in srgb, var(--bad) 18%, transparent); border-color: transparent; color: var(--bad); }
  .stepper li.now { color: var(--text); font-weight: 650; }
  .stepper li.now::before { border-color: var(--accent); color: var(--accent); box-shadow: 0 0 0 3px var(--accent-dim); }
  .res { font-weight: 400; color: var(--muted); }
  .log {
    flex: 1 1 auto; min-height: 160px; overflow: auto; background: var(--bg);
    border: 1px solid var(--line); border-radius: var(--r-sm); padding: 8px 10px; font: 12.5px/1.55 ui-monospace, "Cascadia Mono", Menlo, monospace;
  }
  .log > div { display: flex; gap: 8px; }
  .log .x { overflow-wrap: anywhere; min-width: 0; }
  .log i, .logkey i { width: 6px; height: 6px; border-radius: 50%; background: var(--line-2); flex: none; }
  .log i { margin-top: 7px; }
  .log .page i, .logkey i.pg { background: var(--accent); }
  .log .warn i, .logkey i.w { background: var(--warn); }
  .log .bad i { background: var(--bad); }
  .t { color: var(--muted); white-space: pre; }
  .page { color: var(--accent); }
  .warn { color: var(--warn); } .bad { color: var(--bad); }
  .logkey { display: flex; gap: 14px; font-size: 12px; color: var(--muted); margin-top: 8px; }
  .logkey i { display: inline-block; margin-right: 5px; vertical-align: middle; }
  @media (orientation: portrait) and (max-width: 700px) {
    .logg { display: block; height: auto; }
    .logg > :global(.card) { margin-bottom: 10px; }
    .log { height: 52vh; flex: none; }
    .stepper { max-height: 240px; }
  }
  @media (orientation: landscape) and (max-height: 600px) {
    .logg { height: calc(100dvh - var(--bar) - 40px); min-height: 260px; }
    .log { min-height: 100px; }
  }
</style>
