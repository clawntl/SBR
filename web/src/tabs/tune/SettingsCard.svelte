<!-- The robot's settings, by group. Changes apply at once; the bar at the
     bottom saves them (or puts back the saved ones). -->
<script lang="ts">
  import Card from "../../lib/ui/Card.svelte";
  import Seg from "../../lib/ui/Seg.svelte";
  import Menu from "../../lib/ui/Menu.svelte";
  import Modal from "../../lib/ui/Modal.svelte";
  import { robot } from "../../lib/robot.svelte";
  import { ask } from "../../lib/ask.svelte";
  import { toast, log } from "../../lib/log.svelte";
  import { storageGet, storageSet } from "../../lib/storage";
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
  let helpOpen = $state<Record<string, boolean>>({});

  const unsaved = $derived(unsavedCount());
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

<Card class="a-set" title="Settings" sub="apply at once">
  {#snippet head()}
    <span class="spacer"></span>
    <Menu title="More" items={[
      { label: "Export to file", onclick: () => exportFile(robot.info?.name ?? "robot", robot.info?.fw ?? "", robot.info?.build ?? ""), disabled: !settings.list.length },
      { label: "Import from file…", onclick: () => fileInput?.click(), disabled: !robot.connected || !settings.list.length },
      { label: "Slider limits…", onclick: () => (limitsOpen = true), disabled: !settings.list.length, note: limitsMoved ? "Some are changed" : "" },
      { label: "Revert to saved", onclick: revert, disabled: !robot.connected || !settings.dirty },
      { label: "Factory defaults", onclick: defaults, danger: true, disabled: !robot.connected },
    ]} />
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
        <div class="param">
          <div class="top">
            <label class="name" for="v-{p.key}">{p.name}{#if p.unit}<small>{p.unit}</small>{/if}</label>
            <button type="button" class="info" class:on={helpOpen[p.key]} aria-label="Help: {p.name}"
                    onclick={() => (helpOpen[p.key] = !helpOpen[p.key])}>i</button>
            <input id="v-{p.key}" class="val" class:changed={changed(p)} inputmode="decimal" value={fmtValue(p, v)}
                   disabled={!robot.connected}
                   onfocus={() => (editing.key = p.key)} onblur={() => (editing.key = "")}
                   onchange={(e) => typed(p, e.currentTarget)}
                   onkeydown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />
          </div>
          {#if helpOpen[p.key]}
            <div class="help">{p.help} <span class="nowrap">Default {fmtValue(p, p.default)}, slider {fmtValue(p, p.min)} to {fmtValue(p, p.max)}.</span>
              {#if Math.abs(v - p.default) > p.step / 2}
                <button type="button" class="btn sm ghost" disabled={!robot.connected} onclick={() => setValue(p, p.default, true)}>Use the default</button>
              {/if}
            </div>
          {/if}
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
    <p class="muted small">How far each slider goes, if its normal range isn't enough. Kept when you save. Go up in small
      steps: high gains can make the robot shake or jump.</p>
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
  .name { flex: 1; min-width: 0; font-size: 14px; font-weight: 600; }
  .name small { color: var(--muted); font-weight: 500; margin-left: 5px; }
  .val {
    width: 80px; height: 32px; text-align: right; background: var(--bg); border: 1px solid var(--line); border-radius: 8px;
    padding: 0 8px; font-variant-numeric: tabular-nums; font-weight: 600;
  }
  .val:focus { outline: none; border-color: var(--accent); }
  .val.changed { border-color: var(--accent); color: var(--accent); }
  .help .btn { margin-left: 6px; vertical-align: middle; }
  .nowrap { white-space: nowrap; }
  .ctl { display: flex; align-items: center; gap: 8px; margin-top: 6px; }
  .ctl input[type=range] { flex: 1; min-width: 0; accent-color: var(--accent); height: 28px; }
  .step {
    width: 34px; height: 32px; border-radius: 8px; border: 1px solid var(--line); background: var(--surface-2); cursor: pointer;
    font-weight: 700; font-size: 17px; flex: none; touch-action: manipulation; user-select: none; -webkit-user-select: none;
  }
  .step:disabled { opacity: .45; }
  .savebar {
    position: fixed; left: 50%; bottom: calc(16px + var(--nav)); transform: translate(-50%, 160%); transition: transform .2s;
    z-index: 15; display: flex; align-items: center; gap: 10px; padding: 8px 8px 8px 18px; border-radius: 99px;
    background: var(--surface-2); border: 1px solid var(--accent); box-shadow: 0 10px 30px var(--shadow); white-space: nowrap;
    font-weight: 600;
  }
  .savebar.show { transform: translate(-50%, 0); }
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
