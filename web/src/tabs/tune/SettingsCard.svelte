<!-- The robot's settings, by group. Changes apply at once; the bar at the
     bottom saves them (or puts back the saved ones). Each slider has a drawing
     of what it changes: small beside its name upright, full size beside the
     slider on its side and on a PC. Its (i), or the small drawing, opens a
     dialog: the drawing large, what it does, its range, Use the default. The
     ⋯ button opens a dialog (export, import, slider limits, revert, defaults). -->
<script lang="ts">
  import Card from "../../lib/ui/Card.svelte";
  import Seg from "../../lib/ui/Seg.svelte";
  import Modal from "../../lib/ui/Modal.svelte";
  import Icon from "../../lib/ui/Icon.svelte";
  import { figure, type Look } from "./figures";
  import { robot } from "../../lib/robot.svelte";
  import { ask } from "../../lib/ask.svelte";
  import { toast, log } from "../../lib/log.svelte";
  import { storageGet, storageSet } from "../../lib/storage";
  import { dev } from "../../lib/dev.svelte";
  import {
    settings, editing, changed, unsavedCount, setValue, save, revert, factoryDefaults, fmtValue,
    setLimits, defaultLimits, exportFile, planImport, applyImport, type Setting, type ImportPlan,
  } from "../../lib/settings.svelte";

  // Groups in the firmware's order, Limits last.
  const ORDER = ["Balance", "Heading", "Driving", "Limits"];
  const groups = $derived([...new Set(settings.list.map((p) => p.group))]
    .sort((a, b) => (ORDER.indexOf(a) + 1 || 99) - (ORDER.indexOf(b) + 1 || 99)));
  let group = $state(storageGet("sbr.group") ?? "Balance");
  const shownGroup = $derived(groups.includes(group) ? group : groups[0]);
  const rows = $derived(settings.list.filter((p) => p.group === shownGroup));
  // The gain whose explanation is open (a dialog)
  let helpKey = $state("");
  const helpP = $derived(settings.list.find((p) => p.key === helpKey));

  const unsaved = $derived(unsavedCount());

  // What the drawings need: a value, and where it sits on its slider.
  const look: Look = (key) => {
    const p = settings.list.find((q) => q.key === key);
    const v = settings.values[key] ?? p?.default ?? 0;
    return { v, t: p ? Math.min(1, Math.max(0, (v - p.min) / (p.max - p.min || 1))) : 0 };
  };

  // ---- The ⋯ dialog
  let optionsOpen = $state(false);
  function option(fn: () => void) {
    optionsOpen = false;
    fn();
  }
  const balancing = $derived(robot.telemetry?.state === "balancing");

  // − and +: a tap is one step; held, they repeat.
  let repeat: ReturnType<typeof setTimeout> | null = null;
  function stepStart(p: Setting, dir: number) {
    editing.key = p.key;
    const once = () => setValue(p, (settings.values[p.key] ?? p.default) + dir * p.step);
    once();
    const again = (ms: number) => { repeat = setTimeout(() => { once(); again(Math.max(40, ms * 0.85)); }, ms); };
    again(420);
  }
  function stepEnd(p: Setting) {
    if (!repeat) return;
    clearTimeout(repeat);
    repeat = null;
    editing.key = "";
    log(`${p.key} = ${settings.values[p.key]}`);
  }
  function typed(p: Setting, el: HTMLInputElement) {
    const v = Number(el.value);
    if (el.value.trim() === "" || !Number.isFinite(v)) { el.value = fmtValue(p, settings.values[p.key]); return; }
    setValue(p, v, true);
    el.value = fmtValue(p, settings.values[p.key]);
  }

  async function defaults() {
    if (await ask("Restore factory defaults?", "Every setting and slider limit goes back to the firmware's default. Not kept until you save.", "Restore", true)) factoryDefaults();
  }

  // ---- Import
  let plan = $state<ImportPlan | null>(null);
  let alsoSave = $state(false);
  let fileInput: HTMLInputElement | undefined = $state();
  async function importChosen() {
    const f = fileInput?.files?.[0];
    if (!f) return;
    fileInput!.value = "";
    const p = planImport(await f.text(), f.name, robot.info?.fw ?? "");
    if (typeof p === "string") { toast(p, false); return; }
    // The balance angle belongs to one robot's IMU mounting: off unless chosen.
    for (const c of p.changes) if (c.p.key === "trim") c.use = false;
    plan = p;
    alsoSave = false;
  }
  function doImport() {
    if (!plan) return;
    const n = applyImport(plan, alsoSave);
    toast(`Imported ${n} setting${n === 1 ? "" : "s"}` + (alsoSave ? " and saved" : ": not saved yet"));
    plan = null;
  }
  const chosen = $derived(plan ? plan.changes.filter((c) => c.use).length : 0);

  // ---- Slider limits
  let limitsOpen = $state(false);
  const limitRows = $derived(settings.list.filter((p) => p.hardMin !== undefined));
  function limitChange(p: Setting, which: 0 | 1, el: HTMLInputElement) {
    const v = Number(el.value);
    const round = (x: number) => Number((Math.round(x / p.step) * p.step).toFixed(p.dp));
    const lo = which === 0 ? round(v) : p.min, hi = which === 1 ? round(v) : p.max;
    const bad = el.value.trim() === "" || !Number.isFinite(v) ? "Enter a number"
      : lo < p.hardMin || hi > p.hardMax ? `${p.name}: ${p.hardMin} to ${p.hardMax} is possible`
      : lo >= hi ? "The minimum has to be below the maximum" : "";
    if (bad) { toast(bad, false); el.value = String(which ? p.max : p.min); return; }
    const v0 = settings.values[p.key];
    setLimits(p, lo, hi);
    if (v0 < lo || v0 > hi) toast(`${p.name} moves from ${fmtValue(p, v0)} to ${fmtValue(p, v0 < lo ? lo : hi)}`);
  }
  async function resetLimits() {
    const moved = settings.list.filter((p) => settings.values[p.key] < p.defMin || settings.values[p.key] > p.defMax)
      .map((p) => `${p.name} moves to ${fmtValue(p, settings.values[p.key] < p.defMin ? p.defMin : p.defMax)}.`);
    if (await ask("Default slider limits?", "Every slider goes back to its normal range. " + moved.join(" ") + " Not kept until you save.", "Reset limits")) defaultLimits();
  }
  const limitsMoved = $derived(settings.list.some((p) => p.min !== p.defMin || p.max !== p.defMax));
</script>

<Card class="a-set" title="Settings">
  {#snippet head()}
    <span class="spacer"></span>
    <button type="button" class="iconbtn" title="More: files, slider limits, defaults" aria-label="More settings options"
            onclick={() => (optionsOpen = true)}><Icon name="more" /></button>
    <input bind:this={fileInput} type="file" accept=".json,application/json" hidden onchange={importChosen} />
  {/snippet}

  {#if !settings.list.length}
    <p class="muted">Waiting for the robot's settings...</p>
  {:else}
    <Seg label="Group" value={shownGroup} onchange={(g) => { group = g; storageSet("sbr.group", g); }}
         options={groups.map((g) => ({ value: g, label: g }))} class="groups" />
    <div class="params">
      {#each rows as p (p.key)}
        {@const v = settings.values[p.key] ?? p.default}
        {@const fig = figure(p.key, look)}
        <div class="param" class:hasfig={!!fig}>
          {#if fig}
            <button type="button" class="fig" title="{p.name}: {fig.cap}" aria-label="Help: {p.name}"
                    onclick={() => (helpKey = p.key)}>
              <svg viewBox="0 0 120 72" aria-hidden="true">{@html fig.svg}</svg><span class="cap">{fig.cap}</span>
            </button>
          {/if}
          <div class="top">
            <label class="name" for="v-{p.key}">{p.name}{#if p.unit}<small>{p.unit.replace(/°/g, "deg")}</small>{/if}</label>
            <button type="button" class="info" class:on={helpKey === p.key} aria-label="Help: {p.name}"
                    onclick={() => (helpKey = p.key)}>i</button>
            <input id="v-{p.key}" class="val" class:changed={changed(p)} inputmode="decimal" value={fmtValue(p, v)}
                   disabled={!robot.connected}
                   onfocus={() => (editing.key = p.key)} onblur={() => (editing.key = "")}
                   onchange={(e) => typed(p, e.currentTarget)}
                   onkeydown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
          </div>
          <div class="ctl">
            <button type="button" class="step" aria-label="Less" disabled={!robot.connected}
                    onpointerdown={() => stepStart(p, -1)} onpointerup={() => stepEnd(p)} onpointerleave={() => stepEnd(p)}
                    onpointercancel={() => stepEnd(p)} oncontextmenu={(e) => e.preventDefault()}
                    onclick={(e) => { if (e.detail === 0) setValue(p, v - p.step, true); }}>−</button>
            <input type="range" aria-label={p.name} min={p.min} max={p.max} step={p.step} value={v} disabled={!robot.connected}
                   onpointerdown={() => (editing.key = p.key)} onpointerup={() => (editing.key = "")}
                   oninput={(e) => setValue(p, Number(e.currentTarget.value))}
                   onchange={(e) => { editing.key = ""; log(`${p.key} = ${e.currentTarget.value}`); }} />
            <button type="button" class="step" aria-label="More" disabled={!robot.connected}
                    onpointerdown={() => stepStart(p, 1)} onpointerup={() => stepEnd(p)} onpointerleave={() => stepEnd(p)}
                    onpointercancel={() => stepEnd(p)} oncontextmenu={(e) => e.preventDefault()}
                    onclick={(e) => { if (e.detail === 0) setValue(p, v + p.step, true); }}>+</button>
          </div>
        </div>
      {/each}
    </div>
  {/if}
</Card>

<div class="savebar" class:show={settings.dirty && robot.connected} role="status">
  <span>{unsaved > 0 ? `${unsaved} unsaved change${unsaved === 1 ? "" : "s"}` : "Unsaved changes"}</span>
  <button type="button" class="btn ghost" onclick={revert}>Revert</button>
  <button type="button" class="btn primary" title={balancing ? "Pause first: saving stalls the controller for a moment" : ""}
          onclick={() => (balancing ? toast("Pause first: saving stalls the controller for a moment", false) : save())}>Save</button>
</div>

{#if helpP}
  {@const p = helpP}
  {@const fig = figure(p.key, look)}
  {@const v = settings.values[p.key] ?? p.default}
  <Modal title={p.name} sub={p.unit ? p.unit.replace(/°/g, "deg") : ""} done onclose={() => (helpKey = "")}>
    {#if fig}<div class="gfig"><svg viewBox="0 0 120 72" aria-hidden="true">{@html fig.svg}</svg><span>{fig.cap}</span></div>{/if}
    <p class="lead">{p.help}</p>
    <p class="fine">Default {fmtValue(p, p.default)}, slider {fmtValue(p, p.min)} to {fmtValue(p, p.max)}.</p>
    {#snippet actions()}
      <button type="button" class="btn ghost" disabled={!robot.connected || Math.abs(v - p.default) <= p.step / 2}
              onclick={() => setValue(p, p.default, true)}>Use the default</button>
    {/snippet}
  </Modal>
{/if}

{#if optionsOpen}
  <Modal title="Settings" done onclose={() => (optionsOpen = false)}>
    <div class="opts">
      <div class="opt"><div><b>Save to a file</b><span>Every setting and slider limit, as a .json file.</span></div>
        <button type="button" class="btn" disabled={!settings.list.length}
                onclick={() => option(() => exportFile(robot.info?.name ?? "robot", robot.info?.fw ?? "", robot.info?.build ?? ""))}>Export</button></div>
      <div class="opt"><div><b>Load from a file</b><span>Shows what changes first.</span></div>
        <button type="button" class="btn" disabled={!robot.connected || !settings.list.length}
                onclick={() => option(() => fileInput?.click())}>Import…</button></div>
      {#if dev.on}<div class="opt"><div><b>Slider limits</b><span>How far each slider goes.{limitsMoved ? " Some are changed." : ""}</span></div>
        <button type="button" class="btn" disabled={!settings.list.length} onclick={() => option(() => (limitsOpen = true))}>Change…</button></div>{/if}
      <div class="opt"><div><b>Revert to saved</b><span>{settings.dirty ? "Puts back what the robot has saved." : "Nothing unsaved."}</span></div>
        <button type="button" class="btn" disabled={!robot.connected || !settings.dirty} onclick={() => option(revert)}>Revert</button></div>
      <div class="opt"><div><b>Factory defaults</b><span>Every setting and limit back to the firmware's own. Not kept until you save.</span></div>
        <button type="button" class="btn danger" disabled={!robot.connected} onclick={() => option(defaults)}>Restore…</button></div>
    </div>
  </Modal>
{/if}

{#if plan}
  <Modal title="Import settings" wide onclose={() => (plan = null)}>
    <p class="muted small">{plan.file}: {plan.source}.</p>
    {#if plan.fwWarning}<div class="callout">{plan.fwWarning}</div>{/if}
    {#if plan.changes.length}
      <h4>Will change</h4>
      <table class="imp">
        <tbody>
          {#each plan.changes as c (c.p.key)}
            <tr>
              <td><input type="checkbox" bind:checked={c.use} aria-label={c.p.name} /></td>
              <td>{c.p.name}
                {#if c.p.key === "trim"}<div class="note">Belongs to one robot's IMU mounting: off unless you want it.</div>{/if}
                {#if c.clamped}<div class="note">The file's {c.raw} is outside the slider limits, so {fmtValue(c.p, c.to)}.</div>{/if}
              </td>
              <td class="num">{Number.isFinite(c.from) ? fmtValue(c.p, c.from) : "-"}</td><td>→</td>
              <td class="num"><b>{fmtValue(c.p, c.to)}</b></td>
            </tr>
          {/each}
        </tbody>
      </table>
    {:else}
      <p>Nothing to change: the robot already has the file's values.</p>
    {/if}
    {#if plan.same.length}<h4>Already the same</h4><p class="list">{plan.same.map((p) => p.name).join(", ")}</p>{/if}
    {#if plan.unknown.length}<h4>Not on this robot (ignored)</h4><p class="list">{plan.unknown.join(", ")}</p>{/if}
    {#if plan.untouched.length}<h4>Not in the file (left as they are)</h4><p class="list">{plan.untouched.map((p) => p.name).join(", ")}</p>{/if}
    <label class="chk"><input type="checkbox" bind:checked={alsoSave} /> Save afterwards</label>
    {#snippet actions()}
      <button type="button" class="btn ghost" onclick={() => (plan = null)}>Cancel</button>
      <button type="button" class="btn primary" disabled={!chosen} onclick={doImport}>
        {plan?.fwWarning ? "Import anyway" : "Import"}{chosen ? ` (${chosen})` : ""}</button>
    {/snippet}
  </Modal>
{/if}

{#if limitsOpen}
  <Modal title="Slider limits" onclose={() => (limitsOpen = false)}>
    <p class="muted small">Kept when you save. Go up in small steps: high gains can make the robot shake or jump.</p>
    <div class="limits">
      <span class="h">Setting</span><span class="h">Min</span><span class="h">Max</span>
      {#each limitRows as p (p.key)}
        <span>{p.name}<small>{p.hardMin} to {p.hardMax} possible</small></span>
        <input class="inp" class:moved={p.min !== p.defMin} inputmode="decimal" value={p.min} aria-label="{p.name}: minimum"
               onchange={(e) => limitChange(p, 0, e.currentTarget)} />
        <input class="inp" class:moved={p.max !== p.defMax} inputmode="decimal" value={p.max} aria-label="{p.name}: maximum"
               onchange={(e) => limitChange(p, 1, e.currentTarget)} />
      {/each}
    </div>
    {#snippet actions()}
      <button type="button" class="btn ghost" disabled={!limitsMoved || !robot.connected} onclick={resetLimits}>Default limits</button>
      <button type="button" class="btn primary" onclick={() => (limitsOpen = false)}>Done</button>
    {/snippet}
  </Modal>
{/if}

<style>
  :global(.seg.groups) { display: flex; }
  .params { margin-top: 12px; }
  .param { padding: 10px 0; border-top: 1px solid var(--line); }
  .param:first-child { border-top: 0; padding-top: 0; }
  .top { display: flex; align-items: center; gap: 8px; }
  /* Upright: the drawing small, beside the name (no extra height, full-width slider) */
  .param.hasfig { display: grid; grid-template-columns: auto minmax(0, 1fr); grid-template-areas: "fig top" "ctl ctl";
    column-gap: 10px; align-items: center; }
  .hasfig .top { grid-area: top; } .hasfig .ctl { grid-area: ctl; }
  .fig { grid-area: fig; padding: 0; border: 0; background: none; cursor: pointer; text-align: left; color: inherit; font: inherit; }
  .fig svg { display: block; background: var(--bg); border: 1px solid var(--line); border-radius: 7px; }
  .fig svg { width: 58px; height: 35px; }
  .fig .cap { display: none; }
  .fig :global(text) { display: none; }
  .fig :global(.fx) { stroke-width: 4.5; } .fig :global(.dist) { stroke-width: 3.5; }
  .fig :global(.body) { stroke-width: 2.4; } .fig :global(.wheel) { stroke-width: 3; } .fig :global(.nose) { stroke-width: 3; }
  /* The explanation's drawing, large */
  .gfig { background: var(--bg); border: 1px solid var(--line); border-radius: 10px; padding: 8px; margin-bottom: 10px; text-align: center; }
  .gfig svg { width: 100%; max-width: 300px; height: auto; display: block; margin: 0 auto; }
  .gfig span { display: block; font-size: 13px; color: var(--muted); margin-top: 4px; }
  /* The drawings' look */
  svg :global(.gnd) { stroke: var(--line-2); stroke-width: 1; fill: none; }
  svg :global(.ref) { stroke: var(--muted); stroke-width: .8; stroke-dasharray: 3 3; fill: none; opacity: .7; }
  svg :global(.body) { fill: var(--surface-2); stroke: var(--muted); stroke-width: 1.2; }
  svg :global(.wheel) { fill: var(--surface); stroke: var(--text); stroke-width: 1.6; }
  svg :global(.nose) { stroke: var(--accent); stroke-width: 1.6; }
  svg :global(.ghost) { opacity: .35; }
  svg :global(.fx) { stroke: var(--accent); stroke-width: 2.4; fill: none; stroke-linecap: round; stroke-linejoin: round; }
  svg :global(.dist) { stroke: var(--c3); stroke-width: 1.8; fill: none; stroke-linecap: round; stroke-linejoin: round; }
  svg :global(.zone) { fill: color-mix(in srgb, var(--accent) 22%, transparent); stroke: var(--accent); stroke-width: 1; }
  svg :global(.bar) { fill: color-mix(in srgb, var(--accent) 30%, transparent); }
  svg :global(text) { fill: var(--muted); font: 600 9px system-ui, sans-serif; }
  svg :global(text.v) { fill: var(--accent); }
  /* On its side and on a PC: full size beside the slider, with its caption */
  @media (orientation: landscape) {
    .param.hasfig { grid-template-columns: 124px minmax(0, 1fr); grid-template-areas: "fig top" "fig ctl" "fig .";
      column-gap: 12px; align-items: start; }
    .fig svg { width: 124px; height: 72px; }
    .fig .cap { display: block; font-size: 11.5px; line-height: 1.3; color: var(--muted); margin-top: 4px; }
    .fig :global(text) { display: inline; }
    .fig :global(.fx) { stroke-width: 2.4; } .fig :global(.dist) { stroke-width: 1.8; }
    .fig :global(.body) { stroke-width: 1.2; } .fig :global(.wheel) { stroke-width: 1.6; } .fig :global(.nose) { stroke-width: 1.6; }
  }
  .opts { display: grid; }
  .opt { display: flex; align-items: center; gap: 12px; padding: 10px 0; border-top: 1px solid var(--line); }
  .opt:first-child { border-top: 0; padding-top: 2px; }
  .opt > div { flex: 1; min-width: 0; display: grid; gap: 2px; }
  .opt span { color: var(--muted); font-size: 13px; }
  .opt .btn { flex: none; min-width: 96px; justify-content: center; }
  .name { flex: 1; min-width: 0; font-size: 14px; font-weight: 600; }
  .name small { display: block; margin-top: 4px; color: var(--muted); font-weight: 500; font-size: 12px; line-height: 1.3; }
  .val {
    width: 80px; height: 32px; text-align: right; background: var(--bg); border: 1px solid var(--line); border-radius: 8px;
    padding: 0 8px; font-variant-numeric: tabular-nums; font-weight: 600;
  }
  .val:focus { outline: none; border-color: var(--accent); }
  .val.changed { border-color: var(--accent); color: var(--accent); }
  .ctl { display: flex; align-items: center; gap: 8px; margin-top: 6px; }
  .ctl input[type=range] { flex: 1; min-width: 0; accent-color: var(--accent); height: 28px; }
  .step {
    width: 34px; height: 32px; border-radius: 8px; border: 1px solid var(--line); background: var(--surface-2); cursor: pointer;
    font-weight: 700; font-size: 17px; flex: none; touch-action: manipulation; user-select: none; -webkit-user-select: none;
  }
  .step:disabled { opacity: .45; }
  .savebar {
    position: fixed; left: 50%; bottom: calc(16px + var(--nav) + env(safe-area-inset-bottom));
    /* Away: under the tab bar too, and out of reach of taps */
    transform: translate(-50%, calc(100% + 32px + var(--nav) + env(safe-area-inset-bottom))); visibility: hidden;
    transition: transform .2s, visibility .2s;
    z-index: 15; display: flex; align-items: center; gap: 10px; padding: 8px 8px 8px 18px; border-radius: 99px;
    background: var(--surface-2); border: 1px solid var(--accent); box-shadow: 0 10px 30px var(--shadow); white-space: nowrap;
    font-weight: 600;
  }
  .savebar.show { transform: translate(-50%, 0); visibility: visible; }
  .savebar .btn { height: 36px; border-radius: 99px; }
  h4 { font-size: 14px; margin: 14px 0 6px; }
  .imp { width: 100%; border-collapse: collapse; font-size: 14px; }
  .imp td { padding: 5px 6px; border-top: 1px solid var(--line); vertical-align: top; }
  .imp td.num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .note { color: var(--muted); font-size: 12px; }
  .list { color: var(--muted); font-size: 13px; margin: 0; line-height: 1.5; }
  .chk { display: flex; gap: 8px; align-items: center; margin: 14px 0 4px; }
  .limits { display: grid; grid-template-columns: minmax(0, 1fr) 84px 84px; gap: 8px; align-items: center; margin-top: 10px; }
  .limits .h { color: var(--muted); font-size: 12px; font-weight: 600; }
  .limits small { display: block; color: var(--muted); font-size: 11px; }
  .limits input { width: 100%; }
  .limits input.moved { border-color: var(--accent); }
</style>
