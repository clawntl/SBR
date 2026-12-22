<!-- Tune settings (the Settings card's ⋯; user, 2026-12-22): the tune profiles
     (tap a name to use it; rename in place, copy, delete; developer mode: the
     Default chip and Put defaults back), the lock, files, slider limits and
     resets. Changes to the list are kept on the robot, so only while paused. -->
<script lang="ts">
  import Modal from "../../lib/ui/Modal.svelte";
  import Icon from "../../lib/ui/Icon.svelte";
  import { robot } from "../../lib/robot.svelte";
  import { ask } from "../../lib/ask.svelte";
  import { toast } from "../../lib/log.svelte";
  import { dev } from "../../lib/dev.svelte";
  import {
    settings, canChange, nameProblem, useProfile, renameProfile, copyProfile, deleteProfile, setDefaultProfile,
    putDefaultsBack, copyName, setLocked, unsavedCount, PROFILES_MAX,
  } from "../../lib/settings.svelte";

  let { onclose, onexport, onimport, onlimits, onrevert, ondefaults, limitsMoved }: {
    onclose: () => void; onexport: () => void; onimport: () => void; onlimits: () => void; onrevert: () => void;
    ondefaults: () => void; limitsMoved: boolean;
  } = $props();

  const balancing = $derived(robot.telemetry?.state === "balancing");
  const L = $derived(settings.locked);
  const can = $derived(robot.connected && !L);
  let renaming = $state("");
  let newName = $state("");

  // The list is kept in the robot's flash: not while it balances.
  function paused(): boolean {
    if (balancing) toast("Pause first: the profiles are kept in the robot's flash", false);
    return !balancing;
  }
  async function pick(name: string) {
    if (name === settings.profile) return;
    const n = unsavedCount();
    if (n && !(await ask(`Drop ${n > 0 ? n : "the"} unsaved change${n === 1 ? "" : "s"}?`, `${settings.profile}'s changes are lost; ${name} is used.`, "Use " + name))) return;
    useProfile(name);
  }
  function startRename(name: string) {
    if (!paused()) return;
    renaming = name;
    newName = name;
  }
  function finishRename() {
    const why = nameProblem(newName, renaming);
    if (why) { toast(why, false); return; }
    if (newName !== renaming) renameProfile(renaming, newName);
    renaming = "";
  }
  function copy(name: string) {
    if (!paused()) return;
    const to = copyName(name);
    copyProfile(name, to);
    // Ready to rename once the robot lists it
    renaming = to;
    newName = to;
  }
  async function remove(name: string) {
    if (!paused()) return;
    const next = settings.profiles.find((p) => p.name !== name)?.name ?? "";
    if (await ask(`Delete the profile "${name}"?`, name === settings.profile ? `Its settings are lost; ${next} is used.` : "Its settings are lost.", "Delete", true)) deleteProfile(name);
  }
  async function defaultsBack() {
    if (!paused()) return;
    if (await ask("Put the default profiles back?", "Normal and Safe go back to the firmware's own settings, as the robot came.", "Put back")) putDefaultsBack();
  }
  function focusSelect(el: HTMLInputElement) { el.focus(); el.select(); }
</script>

<Modal title="Tune settings" wide done {onclose}>
  <div class="tgrid">
    <div>
      <h4>Profiles</h4>
      {#if settings.profiles.length}
        <div class="tplist">
          {#each settings.profiles as p (p.name)}
            {@const use = p.name === settings.profile}
            {@const ed = can && canChange(p.name)}
            <div class="tprow" class:use>
              {#if renaming === p.name}
                <input class="inp tpname" maxlength="30" aria-label="New name for {p.name}" bind:value={newName} use:focusSelect
                       onkeydown={(e) => { e.stopPropagation(); if (e.key === "Enter") finishRename(); if (e.key === "Escape") renaming = ""; }} />
                <button type="button" class="iconbtn" title="Rename" aria-label="Rename" onclick={finishRename}><Icon name="check" /></button>
              {:else}
                <button type="button" class="tpuse" aria-current={use ? "true" : undefined} disabled={!robot.connected}
                        onclick={() => pick(p.name)}><span class="tpdot"></span><span class="tpn">{p.name}</span></button>
                {#if dev.on}
                  <button type="button" class="tpdef" class:on={p.def} disabled={!can} aria-pressed={p.def}
                          title={p.def ? "A default profile: click to make it an ordinary one" : "Make it a default profile"}
                          onclick={() => { if (paused()) setDefaultProfile(p.name, !p.def); }}>Default</button>
                {:else if p.def}
                  <span class="tpdef on">Default</span>
                {/if}
                <button type="button" class="iconbtn" title="Rename" aria-label="Rename {p.name}" disabled={!ed}
                        onclick={() => startRename(p.name)}><Icon name="pen" /></button>
                <button type="button" class="iconbtn" title="Copy" aria-label="Copy {p.name}" disabled={!can || settings.profiles.length >= PROFILES_MAX}
                        onclick={() => copy(p.name)}><Icon name="copy" /></button>
                <button type="button" class="iconbtn" title="Delete" aria-label="Delete {p.name}" disabled={!ed || settings.profiles.length < 2}
                        onclick={() => remove(p.name)}><Icon name="trash" /></button>
              {/if}
            </div>
          {/each}
        </div>
      {:else}
        <p class="muted small">This firmware has no profiles: update it (Updates).</p>
      {/if}
      <div class="tpfoot">
        <label class="tplock"><input type="checkbox" role="switch" class="switch" checked={L}
                                     onchange={(e) => setLocked(e.currentTarget.checked)} />Lock</label>
        <span class="spacer"></span>
        {#if dev.on && settings.profiles.length}
          <button type="button" class="btn sm" disabled={!can} onclick={defaultsBack}>Put defaults back</button>
        {/if}
      </div>
    </div>
    <div class="opts">
      <h4>File</h4>
      <div class="opt"><div><b>Save to a file</b><span>Every profile, as a .json file.</span></div>
        <button type="button" class="btn" disabled={!robot.connected || !settings.list.length} onclick={onexport}>Export</button></div>
      <div class="opt"><div><b>Load from a file</b><span>Shows what changes first.</span></div>
        <button type="button" class="btn" disabled={!can || !settings.list.length} onclick={onimport}>Import…</button></div>
      {#if dev.on}
        <h4>Sliders</h4>
        <div class="opt"><div><b>Slider limits</b><span>How far each slider goes.{limitsMoved ? " Some are changed." : ""}</span></div>
          <button type="button" class="btn" disabled={!settings.list.length} onclick={onlimits}>Change…</button></div>
      {/if}
      <h4>Reset</h4>
      <div class="opt"><div><b>Revert to saved</b><span>{settings.dirty ? "Drops unsaved changes." : "Nothing unsaved."}</span></div>
        <button type="button" class="btn" disabled={!robot.connected || !settings.dirty} onclick={onrevert}>Revert</button></div>
      <div class="opt"><div><b>Factory defaults</b><span>Every setting and limit back to the firmware's own. Not kept until you save.</span></div>
        <button type="button" class="btn danger" disabled={!can} onclick={ondefaults}>Restore…</button></div>
    </div>
  </div>
</Modal>

<style>
  .tgrid { display: grid; gap: 0 28px; }
  @media (min-width: 641px) { .tgrid { grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr); } }
  h4 { margin: 16px 0 6px; font-size: 11px; text-transform: uppercase; letter-spacing: .05em; color: var(--muted); }
  .tgrid > div > h4:first-child { margin-top: 2px; }
  @media (max-width: 640px) { .tgrid > .opts > h4:first-child { margin-top: 22px; } }
  .tplist { display: grid; border-top: 1px solid var(--line); }
  .tprow { display: flex; align-items: center; gap: 6px; padding: 8px 0; border-bottom: 1px solid var(--line); min-height: 52px; }
  .tpuse { flex: 1; min-width: 0; display: flex; align-items: center; gap: 10px; background: none; border: 0; color: var(--text);
    font: inherit; font-size: 15px; text-align: left; cursor: pointer; padding: 6px 0; }
  .tpuse:disabled { cursor: default; }
  .tpn { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tpdot { width: 16px; height: 16px; border-radius: 50%; border: 2px solid var(--line-2); flex: none; }
  .tprow.use .tpdot { border-color: var(--accent); box-shadow: inset 0 0 0 3px var(--surface), inset 0 0 0 8px var(--accent); }
  .tprow.use .tpn { font-weight: 600; }
  .tpname { flex: 1; height: 34px; border-color: var(--accent); font-size: 15px; }
  .tpdef { flex: none; display: inline-flex; align-items: center; height: 24px; line-height: 1; padding: 0 9px; border-radius: 99px;
    font: inherit; font-size: 12px; font-weight: 600; border: 1px dashed var(--line-2); background: none; color: var(--muted); }
  button.tpdef { cursor: pointer; }
  .tpdef.on { border: 1px solid var(--accent); color: var(--accent); background: var(--accent-dim); }
  .tpdef:disabled { opacity: .4; cursor: default; }
  .tpfoot { display: flex; align-items: center; gap: 10px; margin-top: 12px; }
  .tplock { display: flex; align-items: center; gap: 10px; font-size: 14px; font-weight: 600; cursor: pointer; }
  .opts { display: grid; align-content: start; }
  .opt { display: flex; align-items: center; gap: 12px; padding: 10px 0; border-top: 1px solid var(--line); }
  .opt > div { flex: 1; min-width: 0; display: grid; gap: 2px; }
  .opt span { color: var(--muted); font-size: 13px; text-wrap: pretty; }
  .opt .btn { flex: none; min-width: 96px; justify-content: center; }
</style>
