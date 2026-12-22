<!-- People: every device on the robot, what each one is, and this device's
     name. The owner lets others drive or tune with a switch on each row, and
     answers a request; the others ask, stop, or take control when the owner
     has gone (mockup 2026-12-22). -->
<script lang="ts">
  import {
    people, isOwner, isDriver, isTuner, askingFor, canTakeOver, nobodyOwns, nameOf, ownerGoneMs,
    ask, cancelAsk, answer, give, stopRole, rename, nameProblem, becomeOwner, myName, NAME_MAX, type What,
  } from "../../lib/people.svelte";
  import Modal from "../../lib/ui/Modal.svelte";
  import Icon from "../../lib/ui/Icon.svelte";
  import RoleTags from "./RoleTags.svelte";

  const p = $derived(people.msg!);
  const own = $derived(isOwner());
  const asking = $derived(askingFor());
  const close = () => (people.dialog = "");

  let renaming = $state(false);
  let newName = $state("");
  let nameIn = $state<HTMLInputElement>();
  const problem = $derived(nameProblem(newName));
  function startRename() {
    newName = nameOf(p.me) || myName();
    renaming = true;
    queueMicrotask(() => nameIn?.select());
  }
  function doneRename() {
    if (problem) return;
    rename(newName);
    renaming = false;
  }
  const secs = $derived(Math.max(0, Math.round(ownerGoneMs() / 1000)));
  const verb = (w: What) => (w === "tune" ? "tune" : "drive");
</script>

{#snippet foot()}
  {#if canTakeOver()}
    <button type="button" class="btn primary" onclick={becomeOwner}>{nobodyOwns() ? "Become the owner" : "Take control"}</button>
  {:else if !own && asking}
    <span class="pwait"><i></i>Asked {nameOf(p.owner) || "the owner"}…</span>
    <button type="button" class="btn ghost" onclick={cancelAsk}>Cancel</button>
  {:else if !own}
    {#if isTuner()}<button type="button" class="btn" onclick={() => stopRole("tune")}>Stop tuning</button>
    {:else}<button type="button" class="btn" disabled={p.gone >= 0} onclick={() => ask("tune")}>Ask to tune</button>{/if}
    {#if isDriver()}<button type="button" class="btn" onclick={() => stopRole("drive")}>Stop driving</button>
    {:else}<button type="button" class="btn primary" disabled={p.gone >= 0} onclick={() => ask("drive")}>Ask to drive</button>{/if}
  {/if}
{/snippet}

<Modal title="People" wide done onclose={close} actions={own && !canTakeOver() ? undefined : foot}>
  <div class="plist">
    {#each p.list as d (d.n)}
      {@const me = d.n === p.me}
      {@const asks = own && d.n === p.ask}
      {@const gone = d.n === p.owner && p.gone >= 0}
      <div class="prow" class:me class:asks class:left={gone}>
        <span class="pdev"><Icon name={d.kind} /></span>
        {#if me && renaming}
          <input class="pname" bind:this={nameIn} bind:value={newName} maxlength={NAME_MAX} aria-label="Name of this device"
                 onkeydown={(e) => { if (e.key === "Enter") doneRename(); if (e.key === "Escape") { e.stopPropagation(); renaming = false; } }} />
          <button type="button" class="btn primary sm" disabled={!!problem} title={problem} onclick={doneRename}>OK</button>
        {:else}
          <div class="who">
            <b><span class="nm">{d.name}</span>
              {#if me}<button type="button" class="pen" title="Rename this device" aria-label="Rename this device" onclick={startRename}><Icon name="pen" /></button>{/if}</b>
            {#if me}<span>This device</span>
            {:else if asks}<span>Asks to {verb(p.askWhat)}</span>
            {:else if gone}<span>Left {secs} s ago</span>{/if}
          </div>
          {#if !own || me}<RoleTags n={d.n} />{/if}
        {/if}
        {#if own && !me}
          <div class="acts">
            {#if asks}
              <button type="button" class="btn ghost sm" onclick={() => answer(false)}>No</button>
              <button type="button" class="btn primary sm" onclick={() => answer(true)}>Allow</button>
            {/if}
            <div class="perm">
              <button type="button" class="pt drv" class:on={d.n === p.driver} aria-pressed={d.n === p.driver} title="Let it drive"
                      onclick={() => give(d.n, "drive", d.n !== p.driver)}><Icon name="drive" />Drive</button>
              <button type="button" class="pt tun" class:on={d.n === p.tuner} aria-pressed={d.n === p.tuner} title="Let it tune"
                      onclick={() => give(d.n, "tune", d.n !== p.tuner)}><Icon name="tune" />Tune</button>
            </div>
          </div>
        {/if}
      </div>
    {/each}
  </div>
  <div class="proles">
    <div><span class="role own"><Icon name="crown" />Owner</span>Changes everything. Needs the owner password.</div>
    <div><span class="role drv"><Icon name="drive" />Driving</span>Drives and pauses. One at a time.</div>
    <div><span class="role tun"><Icon name="tune" />Tuning</span>Changes the tune settings and pauses. Can't save.</div>
    <div><span class="role"><Icon name="eye" />Watching</span>Sees everything. Can't change or pause it.</div>
  </div>
</Modal>

<style>
  .plist { display: grid; border-top: 1px solid var(--line); }
  .prow { display: flex; align-items: center; gap: 8px 12px; padding: 10px 0; border-bottom: 1px solid var(--line); min-height: 62px; flex-wrap: wrap; }
  .who { flex: 1 1 120px; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .who b { font-weight: 600; font-size: 15px; display: flex; align-items: center; gap: 4px; min-width: 0; }
  .who .nm { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .who > span { font-size: 12.5px; color: var(--muted); }
  .prow.me .pdev { color: var(--accent); border-color: color-mix(in srgb, var(--accent) 45%, var(--line)); }
  .prow.asks { background: linear-gradient(90deg, var(--accent-dim), transparent 80%); margin: 0 -12px; padding-left: 12px; padding-right: 12px;
    border-radius: 12px; border-bottom-color: transparent; }
  .prow.asks .who > span { color: var(--accent); font-weight: 600; }
  .prow.left .pdev, .prow.left .who b { opacity: .55; }
  .prow.left .who > span { color: var(--warn); }
  .acts { display: flex; gap: 8px; align-items: center; margin-left: auto; flex-wrap: wrap; justify-content: flex-end; }
  .pen { flex: none; width: 28px; height: 28px; border: 0; background: none; color: var(--muted); cursor: pointer; display: inline-grid; place-items: center; border-radius: 8px; }
  .pen:hover { color: var(--text); background: var(--surface-2); }
  .pen :global(svg.i) { width: 15px; height: 15px; }
  .pname { flex: 1 1 140px; min-width: 0; height: 36px; border-radius: var(--r-sm); border: 1px solid var(--accent); background: var(--bg); font-size: 15px; padding: 0 10px; }
  .pname:focus { outline: none; }
  /* The owner's switches on each row: drive, tune */
  .perm { display: flex; gap: 6px; }
  .pt { display: inline-flex; align-items: center; gap: 5px; height: 30px; padding: 0 11px; border-radius: 99px; font-size: 12.5px; font-weight: 650; cursor: pointer;
    background: none; color: var(--muted); border: 1px dashed var(--line-2); }
  .pt :global(svg.i) { width: 14px; height: 14px; }
  .pt:hover { color: var(--text); border-style: solid; }
  .pt.drv.on { color: var(--ok); border: 1px solid color-mix(in srgb, var(--ok) 45%, var(--line)); background: color-mix(in srgb, var(--ok) 12%, var(--bg)); }
  .pt.tun.on { color: var(--tune); border: 1px solid color-mix(in srgb, var(--tune) 45%, var(--line)); background: color-mix(in srgb, var(--tune) 12%, var(--bg)); }
  .proles { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin: 16px 0 4px; }
  .proles > div { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; padding: 10px 12px; border-radius: 12px; background: var(--surface-2);
    font-size: 12.5px; color: var(--muted); line-height: 1.35; text-wrap: pretty; }
  .pwait { display: flex; align-items: center; gap: 10px; color: var(--muted); font-size: 14px; margin-right: auto; }
  .pwait i { width: 16px; height: 16px; border-radius: 50%; border: 2px solid var(--line-2); border-top-color: var(--accent); animation: pspin 1s linear infinite; }
  @keyframes pspin { to { transform: rotate(360deg); } }
  @media (orientation: landscape) and (max-height: 600px) { .proles { display: none; } }
  @media (max-width: 760px) and (min-width: 481px) { .proles { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  @media (max-width: 480px) {
    .proles { grid-template-columns: 1fr; gap: 6px; }
    .proles > div { flex-direction: row; align-items: center; gap: 10px; padding: 8px 10px; }
    .proles .role { min-width: 96px; }
  }
</style>
