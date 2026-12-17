<!-- Log tab: automated tests, and what the robot and this page did. -->
<script lang="ts">
  import { tick } from "svelte";
  import { logState, clearLog, logText } from "../lib/log.svelte";
  import { robot } from "../lib/robot.svelte";
  import { downloadText, stamp } from "../lib/format";
  import { tests, loadTest, startTest, stopTest, continueTest, saveResults, stepText } from "../lib/tests.svelte";
  import Card from "../lib/ui/Card.svelte";
  import Seg from "../lib/ui/Seg.svelte";
  import Icon from "../lib/ui/Icon.svelte";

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
  const sub = $derived(file ? `${tests.fileName} · ${file.steps.length} steps` : "load a test file");
</script>

<div class="logtab">
  <Card title="Automated tests" {sub} foldKey="log/tests" open={!!file}
        help="A test file tells you what to do, can drive the robot, change settings (put back at the end) and record, then saves one results file with everything in it. Stop test ends it at any time and the robot keeps balancing; Pause stops the motors. Keep the screen on and this page open until it finishes. Saving the file needs a normal browser.">
    {#if file}
      {#if file.about}<p class="muted small about">{file.name ? `${file.name}: ` : ""}{file.about}</p>{/if}
      {#if tests.now}
        <div class="now">{tests.now}</div>
        {#if tests.frac >= 0}<div class="bar-track"><div class="bar-fill" style:width="{tests.frac * 100}%"></div></div>{/if}
      {/if}
    {/if}
    <div class="row gap">
      {#if tests.running}
        {#if tests.button}<button type="button" class="btn primary" onclick={continueTest}>{tests.button}</button>{/if}
        <button type="button" class="btn danger" onclick={() => stopTest()}>Stop test</button>
      {:else}
        {#if file}<button type="button" class="btn primary" disabled={!robot.connected} onclick={startTest}><Icon name="play" />Start</button>{/if}
        {#if tests.hasResults}<button type="button" class="btn" onclick={saveResults}><Icon name="down" />Save results</button>{/if}
      {/if}
      <span class="spacer"></span>
      <button type="button" class="btn ghost" disabled={tests.running} onclick={() => testInput?.click()}>Load test file…</button>
      <input bind:this={testInput} type="file" accept=".json,application/json" hidden
             onchange={() => { const f = testInput?.files?.[0]; if (f) loadTest(f); if (testInput) testInput.value = ""; }} />
    </div>
    {#if file}
      <ol class="steps">
        {#each file.steps as s, i (i)}
          {@const r = tests.results[i]}
          <li class:now={i === tests.current} class:ok={r?.result === "ok"} class:fail={r?.result === "fail" || r?.result === "stopped"}>
            {stepText(s)}{#if r?.result && i !== tests.current}<span class="res"> · {r.result}{r.note ? `: ${r.note}` : ""}</span>{/if}
          </li>
        {/each}
      </ol>
    {/if}
  </Card>

  <Card title="Log">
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
        <div class="{l.src} {l.level}"><span class="t">{l.time}</span>{l.text}</div>
      {:else}
        <div class="muted">Nothing yet.</div>
      {/each}
    </div>
  </Card>
</div>

<style>
  .logtab { max-width: 1100px; margin: 0 auto; }
  .about { margin: 0 0 10px; }
  .now { font-size: 18px; font-weight: 650; margin: 4px 0 10px; }
  .gap { margin-top: 12px; }
  .steps { margin: 12px 0 0; padding-left: 22px; font-size: 13px; color: var(--muted); }
  .steps li.ok::marker { color: var(--ok); } .steps li.fail::marker { color: var(--bad); }
  .steps li.now { color: var(--text); font-weight: 600; }
  .res { font-weight: 400; }
  .log {
    height: calc(100dvh - var(--bar) - var(--nav) - 190px); min-height: 220px; overflow: auto; background: var(--bg);
    border: 1px solid var(--line); border-radius: var(--r-sm); padding: 8px 10px; font: 12.5px/1.55 ui-monospace, "Cascadia Mono", Menlo, monospace;
  }
  .log > div { overflow-wrap: anywhere; }
  .t { color: var(--muted); margin-right: 10px; }
  .page { color: var(--accent); }
  .warn { color: var(--warn); } .bad { color: var(--bad); }
  @media (orientation: landscape) and (max-height: 600px) { .log { height: calc(100dvh - var(--bar) - 120px); min-height: 150px; } }
</style>
