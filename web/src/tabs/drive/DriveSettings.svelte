<!-- Drive settings (the gear on Drive): a dialog, so it fits however the screen
     is held. Profile, what drives (touch or a gamepad), the gamepad's
     deadzone, and each scheme's own feel with a curve of what is sent. -->
<script lang="ts">
  import {
    drive, feel, DEFAULT_PROFILE, LAYOUT_HELP, type Layout, type SchemeFeel,
    setFeel, pickProfile, saveProfile, deleteProfile, feelChanged, shapeAxis, choosePad, refreshPads,
  } from "../../lib/drive.svelte";
  import { ask } from "../../lib/ask.svelte";
  import Seg from "../../lib/ui/Seg.svelte";
  import Icon from "../../lib/ui/Icon.svelte";

  let { onclose }: { onclose: () => void } = $props();

  let scheme = $state<Layout>(drive.layout);
  const SCHEMES: { value: Layout; label: string }[] = [
    { value: "stick", label: "Stick" }, { value: "split", label: "Move+Turn" }, { value: "tank", label: "Tank" },
  ];
  type Row = [keyof SchemeFeel, string, number, number];
  const ROWS: Record<Layout, Row[]> = {
    stick: [["dz", "Deadzone", 0, 30], ["em", "Move expo", 0, 100], ["et", "Turn expo", 0, 100], ["tr", "Turn rate", 20, 100]],
    split: [["dz", "Centre band", 0, 30], ["em", "Move expo", 0, 100], ["et", "Turn expo", 0, 100], ["tr", "Turn rate", 20, 100]],
    tank: [["dz", "Centre band", 0, 30], ["em", "Expo", 0, 100], ["sa", "Straight assist", 0, 20]],
  };
  const NOTES: Record<Layout, string> = {
    stick: "Turn rate takes the edge off turning while you also drive.",
    split: "",
    tank: "Straight assist: sliders this close together drive dead straight.",
  };

  const f = $derived(feel.value[scheme]);
  const changed = $derived(JSON.stringify(feel.value) && feelChanged());
  const names = $derived([DEFAULT_PROFILE, ...Object.keys(feel.profiles).sort()]);

  // The curve: stick (or slider) across, what is sent up.
  const path = (expo: number, scale: number) => {
    let d = "";
    for (let i = 0; i <= 60; i++) {
      const x = -1 + i / 30, y = shapeAxis(x, f.dz / 100, expo) * scale;
      d += `${i ? "L" : "M"}${(50 + x * 44).toFixed(1)} ${(50 - y * 44).toFixed(1)}`;
    }
    return d;
  };

  // Save as: a name typed here (prompt() doesn't work in the Wi-Fi sign-in window).
  let naming = $state(false);
  let newName = $state("");
  const nameOk = $derived(newName.trim() !== "" && newName.trim() !== DEFAULT_PROFILE);
  function startSaveAs() {
    newName = feel.name === DEFAULT_PROFILE ? "My profile" : `${feel.name} 2`;
    naming = true;
  }
  function finishSaveAs() {
    if (saveProfile(newName)) naming = false;
  }
  async function remove() {
    if (await ask(`Delete the profile "${feel.name}"?`, "Its settings are lost; Default is used.", "Delete", true)) deleteProfile(feel.name);
  }
</script>

<svelte:window onkeydown={(e) => { if (e.key === "Escape") onclose(); }} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="back" onclick={(e) => { if (e.target === e.currentTarget) onclose(); }}>
  <div class="box" role="dialog" aria-modal="true" aria-label="Drive settings">
    <header><h3>Drive settings</h3><span class="muted small">kept on this device</span><span class="spacer"></span>
      <button type="button" class="btn primary sm" onclick={onclose}>Done</button></header>
    <div class="grid">
      <div>
        <h4>Profile</h4>
        <div class="prof">
          <select class="sel" aria-label="Profile" value={feel.name} onchange={(e) => pickProfile(e.currentTarget.value)}>
            {#each names as n (n)}<option value={n}>{n}</option>{/each}
          </select>
          <button type="button" class="iconbtn" title="Delete this profile" aria-label="Delete this profile"
                  disabled={feel.name === DEFAULT_PROFILE} onclick={remove}><Icon name="trash" /></button>
        </div>
        {#if naming}
          <div class="prof gap">
            <input class="inp" aria-label="Profile name" maxlength="30" bind:value={newName}
                   onkeydown={(e) => { if (e.key === "Enter" && nameOk) finishSaveAs(); }} />
            <button type="button" class="btn sm primary" disabled={!nameOk} onclick={finishSaveAs}>Save</button>
            <button type="button" class="btn sm ghost" onclick={() => (naming = false)}>Cancel</button>
          </div>
        {:else}
          <div class="prof gap">
            <button type="button" class="btn sm" disabled={!changed || feel.name === DEFAULT_PROFILE} onclick={() => saveProfile()}>Save</button>
            <button type="button" class="btn sm ghost" onclick={startSaveAs}>Save as…</button>
            {#if changed}<span class="chip warn">changed</span>{/if}
          </div>
        {/if}
        <h4>Drive with</h4>
        <div class="pads">
          <button type="button" class="pick" class:on={drive.padIndex === -1} onclick={() => choosePad(-1)}>Touch</button>
          {#each drive.pads as p (p.index)}
            <button type="button" class="pick" class:on={drive.padIndex === p.index} onclick={() => choosePad(p.index)}>
              {p.id.replace(/\s*\(.*$/, "") || `Controller ${p.index}`}</button>
          {/each}
          <button type="button" class="iconbtn" title="Rescan controllers" aria-label="Rescan controllers"
                  onclick={refreshPads}><Icon name="refresh" /></button>
        </div>
        {#if !drive.pads.length}<p class="muted small note">{drive.padNote}</p>{/if}
        <h4>Gamepad</h4>
        <label class="dsl"><span>Deadzone</span>
          <input type="range" min="0" max="30" value={feel.value.gdz} oninput={(e) => setFeel("pad", "gdz", Number(e.currentTarget.value))} />
          <b>{feel.value.gdz}%</b></label>
        <p class="muted small note">For stick drift; then the scheme's feel applies.</p>
      </div>
      <div>
        <h4>Scheme</h4>
        <Seg class="schemes" label="Scheme" options={SCHEMES} value={scheme} onchange={(v) => (scheme = v as Layout)} />
        <div class="feel">
          <svg viewBox="0 0 100 100" aria-hidden="true">
            <path class="ax" d="M6 50H94M50 6V94" />
            {#if scheme !== "tank"}<path class="tn" d={path(f.et / 100, f.tr / 100)} />{/if}
            <path class="mv" d={path(f.em / 100, 1)} />
          </svg>
          <div class="rows">
            {#each ROWS[scheme] as [k, label, lo, hi] (k)}
              <label class="dsl"><span>{label}</span>
                <input type="range" min={lo} max={hi} value={f[k]} oninput={(e) => setFeel(scheme, k, Number(e.currentTarget.value))} />
                <b>{f[k]}%</b></label>
            {/each}
          </div>
        </div>
        <div class="key">
          {#if scheme === "tank"}<span><i></i>each wheel</span><span>slider → what is sent</span>
          {:else}<span><i></i>move</span><span><i class="t"></i>turn</span><span>{scheme === "stick" ? "stick" : "slider"} → what is sent</span>{/if}
        </div>
        <p class="muted small note">{LAYOUT_HELP[scheme]} {NOTES[scheme]} Expo 50 % is the old SBR's gentle centre.
          Top speed and turn rate are the robot's own: <a href="#tune" onclick={onclose}>Tune</a>.</p>
      </div>
    </div>
  </div>
</div>

<style>
  .back { position: fixed; inset: 0; z-index: 30; display: grid; place-items: center; padding: 12px; background: rgba(0, 0, 0, .55); }
  .box { width: min(640px, 100%); max-height: calc(100dvh - 24px); overflow: auto; overscroll-behavior: contain; background: var(--surface);
    border: 1px solid var(--line-2); border-radius: var(--r); box-shadow: 0 20px 60px var(--shadow); padding: 14px 16px; }
  header { display: flex; align-items: center; gap: 10px; margin-bottom: 6px; }
  h3 { margin: 0; font-size: 17px; }
  h4 { margin: 12px 0 6px; font-size: 11px; text-transform: uppercase; letter-spacing: .05em; color: var(--muted); }
  .grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.25fr); gap: 0 22px; }
  .grid h4:first-child { margin-top: 4px; }
  .prof { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
  .prof .sel, .prof .inp { flex: 1; min-width: 0; }
  .gap { margin-top: 6px; }
  .pads { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  .pick { border: 1px solid var(--line); background: var(--surface-2); border-radius: 99px; padding: 7px 12px; cursor: pointer; font-size: 14px;
    max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .pick.on { border-color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent); }
  .note { margin: 6px 0 0; }
  .box :global(.schemes) { display: flex; }
  .box :global(.schemes button) { flex: 1; justify-content: center; }
  .feel { display: grid; grid-template-columns: 88px 1fr; gap: 12px; align-items: center; margin-top: 10px; }
  svg { width: 88px; height: 88px; background: var(--bg); border: 1px solid var(--line); border-radius: 8px; }
  .ax { stroke: var(--line-2); stroke-width: .8; fill: none; }
  .mv { fill: none; stroke: var(--accent); stroke-width: 2.2; }
  .tn { fill: none; stroke: var(--c3); stroke-width: 1.8; stroke-dasharray: 4 3; }
  .rows { display: grid; gap: 4px; }
  .dsl { display: grid; grid-template-columns: 92px 1fr 40px; gap: 8px; align-items: center; font-size: 13px; }
  .dsl span { color: var(--muted); }
  .dsl input { accent-color: var(--accent); width: 100%; height: 26px; margin: 0; }
  .dsl b { font-weight: 600; text-align: right; font-variant-numeric: tabular-nums; }
  .key { display: flex; gap: 12px; font-size: 12px; color: var(--muted); margin-top: 4px; flex-wrap: wrap; }
  .key i { display: inline-block; width: 14px; height: 0; border-top: 2px solid var(--accent); vertical-align: middle; margin-right: 4px; }
  .key i.t { border-top: 2px dashed var(--c3); }
  @media (max-width: 640px) { .grid { grid-template-columns: 1fr; } }
  @media (max-height: 600px) { .box { padding: 10px 16px; } h4 { margin: 9px 0 5px; } header { margin-bottom: 2px; } }
</style>
