<!-- Log tab: what the robot and this page did, and (in developer mode, or
     while one runs) the automated tests beside it. -->
<script lang="ts">
  import { tick } from "svelte";
  import { logState, clearLog, logText } from "../lib/log.svelte";
  import { robot } from "../lib/robot.svelte";
  import { downloadText, stamp } from "../lib/format";
  import { tests, loadTest, startTest, stopTest, continueTest, redoRun, skipRedo, saveResults, stepText } from "../lib/tests.svelte";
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
  const row = $derived(tests.runs[tests.at]);
  const again = $derived((row?.tries ?? 0) > 0);
  /** What is done and still to do: the runs, or the steps of a file without any. */
  const list = $derived(tests.runs.length
    ? tests.runs.map((r, i) => ({ text: r.title, note: r.result ? r.note : "", result: r.result as string, now: tests.running && i === tests.at }))
    : (file?.steps ?? []).map((s, i) => ({ text: stepText(s), note: tests.results[i]?.note ?? "", result: tests.results[i]?.result ?? "", now: tests.running && i === tests.current })));
  /** Developer mode only (Settings), unless one is running or has results to save. */
  const showTests = $derived(dev.on || tests.running || tests.hasResults);
</script>

<div class="logg" class:one={!showTests} class:on={tests.running}>
  {#if showTests}
  <Card title="Automated tests" {sub} class="flexcol tests"
        help="A test file tells you what to do, can drive the robot, change settings (put back at the end) and record, then saves one results file with everything in it. A run that went wrong can be done again: its new recording replaces the old one. Stop test ends it at any time and the robot keeps balancing; Pause stops the motors. Keep the screen on and this page open until it finishes. Saving the file needs a normal browser.">
    {#snippet head()}
      <span class="spacer"></span>
      <button type="button" class="btn sm ghost" disabled={tests.running} onclick={() => testInput?.click()}>Load…</button>
      <input bind:this={testInput} type="file" accept=".json,application/json" hidden
             onchange={() => { const f = testInput?.files?.[0]; if (f) loadTest(f); if (testInput) testInput.value = ""; }} />
    {/snippet}
    {#if file}
      {@const title = file.name || tests.fileName}
      <div class="tbody">
        <div class="tnow" aria-live="polite">
          {#if tests.phase === "ready"}
            <h4>{title}</h4>
            <p>{tests.over || file.about || ""}</p>
            <div class="acts">
              <button type="button" class="btn primary main" disabled={!robot.connected || !canChange()} title={canChange() ? "" : "Only the owner runs tests"}
                      onclick={startTest}><Icon name="play" />Start</button>
              {#if tests.hasResults}<button type="button" class="btn" onclick={saveResults}><Icon name="down" />Save results</button>{/if}
            </div>
          {:else if tests.phase === "ask"}
            <div class="k">Run {tests.at + 1} of {tests.runs.length}{again ? ", again" : ""}</div>
            {#if tests.note}<p class="first">{tests.note}</p>{/if}
            <h4>{row?.title}</h4>
            <p>{#if tests.place}<span class="place">{tests.place}.</span>{/if} {tests.text}</p>
            {#if tests.hint}<p class="hint">{tests.hint}</p>{:else if tests.drives}<p>Hands off, then Continue.</p>{/if}
            <div class="acts">
              <button type="button" class="btn primary main" disabled={!!tests.hint} onclick={continueTest}>Continue</button>
              {#if tests.at !== tests.next && row?.result}<button type="button" class="btn" onclick={skipRedo}>Don't redo</button>
              {:else if tests.at > 0 && !again}<button type="button" class="btn" onclick={() => redoRun(tests.at - 1)}><Icon name="undo" />Redo run {tests.at}</button>{/if}
              <button type="button" class="btn danger ghost" onclick={() => stopTest()}>Stop test</button>
            </div>
          {:else if tests.phase === "end"}
            {#if tests.note}<p class="first">{tests.note}</p>{/if}
            <h4>All {tests.runs.length} runs done</h4>
            <p>Redo any run from the list first, if it went wrong.</p>
            <div class="acts"><button type="button" class="btn primary main" onclick={continueTest}><Icon name="down" />Finish and save</button></div>
          {:else}
            {@const inRun = tests.runs.length > 0 && tests.current >= 0 && tests.results.at(-1)?.run !== undefined}
            <div class="k">{inRun ? `Run ${tests.at + 1} of ${tests.runs.length}` : tests.runs.length ? "Getting ready" : `Step ${tests.current + 1} of ${file.steps.length}`}</div>
            <h4>{inRun ? row?.title : title}</h4>
            {#if tests.phase === "say"}
              <p>{tests.now}</p>
            {:else}
              <div class="doing"><span>{tests.now || "..."}</span>{#if tests.left >= 0}<span>{Math.ceil(tests.left)} s</span>{/if}</div>
              {#if tests.frac >= 0}<div class="bar-track"><div class="bar-fill" style:width="{tests.frac * 100}%"></div></div>{/if}
            {/if}
            <div class="acts">
              {#if tests.phase === "say"}<button type="button" class="btn primary main" onclick={continueTest}>{tests.button}</button>
              {:else if inRun}<button type="button" class="btn main" onclick={() => redoRun(tests.at)}><Icon name="undo" />Start this run again</button>{/if}
              <button type="button" class="btn danger ghost" onclick={() => stopTest()}>Stop test</button>
            </div>
          {/if}
        </div>
        <ol class="truns">
          {#each list as r, i (i)}
            <li class={r.now ? "now" : r.result === "ok" ? "ok" : r.result === "fail" || r.result === "stopped" ? "fail" : ""}>
              <span class="n">{r.now || !r.result || r.result === "skipped" ? i + 1 : r.result === "ok" ? "✓" : "✕"}</span>
              <span class="tx">{r.text}{#if r.note}<small>{r.note}</small>{/if}</span>
              {#if tests.running && tests.runs.length && r.result && !r.now}
                <button type="button" class="btn sm" disabled={tests.phase !== "ask" && tests.phase !== "end"} onclick={() => redoRun(i)}>Redo</button>
              {/if}
            </li>
          {/each}
        </ol>
      </div>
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
  /* Automated tests: runs, each of which can be done again */
  .tbody { display: flex; flex-direction: column; gap: 14px; flex: 1 1 auto; min-height: 0; }
  .tnow {
    background: var(--surface-2); border: 1px solid var(--accent); border-radius: var(--r-sm); padding: 14px 16px;
    display: flex; flex-direction: column; container-type: inline-size;
  }
  .tnow .k { font-size: 12px; font-weight: 700; color: var(--accent); }
  .tnow h4 { margin: 2px 0 8px; font-size: 19px; line-height: 1.25; text-wrap: balance; }
  .tnow p { margin: 0 0 6px; font-size: 14.5px; line-height: 1.45; text-wrap: pretty; }
  .tnow .first { margin: 4px 0 12px; }
  .tnow .hint { color: var(--warn); font-weight: 650; }
  .tnow .place { font-weight: 700; }
  .tnow .doing { display: flex; justify-content: space-between; gap: 10px; font-size: 16px; font-weight: 650; margin-bottom: 8px; font-variant-numeric: tabular-nums; }
  .tnow .doing span:last-child:not(:first-child) { flex: none; }
  .tnow .acts { display: flex; gap: 10px; margin-top: auto; padding-top: 12px; }
  .tnow .acts .btn { height: 46px; justify-content: center; }
  .tnow .acts .main { flex: 1 1 auto; }
  /* Narrow: the main button on its own line, the other two side by side under it */
  @container (max-width: 390px) {
    .tnow .acts { flex-wrap: wrap; }
    .tnow .acts .main:not(:only-child) { flex: 1 0 100%; }
    .tnow .acts .btn { flex: 1 1 0; }
  }
  .truns { list-style: none; margin: 0; padding: 0; overflow: auto; flex: 1 1 auto; min-height: 0; }
  .truns li { display: flex; align-items: center; gap: 12px; padding: 7px 2px; min-height: 52px; border-bottom: 1px solid var(--line); }
  .truns li:last-child { border-bottom: 0; }
  .truns .n {
    width: 26px; height: 26px; border-radius: 50%; border: 1.5px solid var(--line-2); display: grid; place-items: center;
    font-size: 12px; font-weight: 700; flex: none; color: var(--muted);
  }
  .truns .tx { flex: 1; min-width: 0; font-size: 14px; }
  .truns .tx small { display: block; font-size: 12.5px; font-weight: 400; color: var(--muted); }
  .truns .ok .n { background: color-mix(in srgb, var(--ok) 18%, transparent); border-color: transparent; color: var(--ok); }
  .truns .fail .n { background: color-mix(in srgb, var(--bad) 18%, transparent); border-color: transparent; color: var(--bad); }
  .truns .now .n { border-color: var(--accent); color: var(--accent); box-shadow: 0 0 0 3px var(--accent-dim); }
  .truns .now .tx { font-weight: 650; }
  .truns .btn { flex: none; }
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
    .truns { overflow: visible; }
  }
  @media (orientation: landscape) and (max-height: 600px) {
    .logg { height: calc(100dvh - var(--bar) - 40px); min-height: 260px; }
    .log { min-height: 100px; }
    /* A test has the whole screen: what to do on the left, the runs on the right, the log under it */
    .logg:not(.one) { display: block; height: auto; min-height: 0; }
    .logg > :global(.tests) { height: calc(100dvh - var(--bar) - 20px); padding: 10px; margin-bottom: 14px; }
    .logg:not(.one) .log { height: 60dvh; flex: none; }
    .logg.on > :global(.logc), .logg.on > :global(.tests > header) { display: none; }
    .logg.on > :global(.tests) { margin-bottom: 0; }
    .logg > :global(.tests > header) { margin-bottom: 6px; }
    .tbody { display: grid; grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr); gap: 14px; }
    .tnow { padding: 10px 14px; overflow: auto; }
    .tnow h4 { font-size: 18px; margin-bottom: 5px; }
    .tnow p { font-size: 14px; margin-bottom: 4px; }
    .tnow .acts { padding: 8px 0 10px; margin-bottom: -10px; position: sticky; bottom: -10px; background: var(--surface-2); }  /* always in reach */
    .truns li { min-height: 46px; padding: 4px 2px; }
  }
  @media (orientation: landscape) and (max-height: 600px) and (max-width: 700px) {
    .tnow .k { display: none; }
    .tnow .acts { gap: 8px; padding-top: 5px; flex-wrap: nowrap !important; }
    .tnow .acts .btn { height: 38px; padding: 0 9px; font-size: 13px; white-space: nowrap; flex: 0 1 auto !important; }
    .tnow .acts .main { flex: 1 1 auto !important; }
    .tnow .acts :global(svg) { width: 16px; height: 16px; }
  }
  @media (orientation: landscape) and (min-height: 400px) and (max-height: 600px) {
    .tnow { padding: 16px 20px; }
    .tnow .acts { padding-bottom: 16px; margin-bottom: -16px; bottom: -16px; }
    .tnow h4 { font-size: 24px; margin-bottom: 10px; }
    .tnow p, .tnow .doing { font-size: 18px; }
    .tnow .k { font-size: 14px; }
    .tnow .acts .btn { height: 54px; font-size: 16px; }
    .truns li { min-height: 60px; }
    .truns .tx { font-size: 15.5px; }
  }
</style>
