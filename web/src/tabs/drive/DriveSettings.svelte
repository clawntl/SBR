<!-- Drive settings (the gear on Drive): a dialog, so it fits however the screen
     is held. What drives (touch or a gamepad, whose buttons and curves have
     their own dialog), what touch and gamepads share for each scheme, and
     touch's own profiles and curves. -->
<script lang="ts">
  import { drive, touch, shared, touchProfiles, setFeel, setShared, type Layout, type SchemeFeel, type Shared } from "../../lib/drive.svelte";
  import { shapeAxis } from "../../lib/curve";
  import { choosePad, openPadDialog, padName, refreshPads } from "../../lib/pad/input.svelte";
  import ProfileRow from "../../lib/ui/ProfileRow.svelte";
  import Seg from "../../lib/ui/Seg.svelte";
  import Icon from "../../lib/ui/Icon.svelte";

  let { onclose }: { onclose: () => void } = $props();

  let box: HTMLElement;
  // Escape closes the top dialog only (the Controller dialog opens over this one).
  const top = () => [...document.querySelectorAll('[aria-modal="true"]')].pop() === box;

  let scheme = $state<Layout>(drive.layout);
  const SCHEMES: { value: Layout; label: string }[] = [
    { value: "stick", label: "Stick" }, { value: "split", label: "Move+Turn" }, { value: "tank", label: "Tank" },
  ];
  const SHARED: Record<Layout, [keyof Shared, string, number, number]> = {
    stick: ["tr", "Turn rate", 20, 100], split: ["tr", "Turn rate", 20, 100], tank: ["sa", "Straight assist", 0, 20],
  };
  const both = $derived(SHARED[scheme]);
  type Row = [keyof SchemeFeel, string, number];
  const TURNS: Row[] = [["dz", "Deadzone", 30], ["em", "Move expo", 100], ["et", "Turn expo", 100]];
  const TOUCH: Record<Layout, Row[]> = { stick: TURNS, split: TURNS, tank: [["dz", "Deadzone", 30], ["em", "Expo", 100]] };

  const f = $derived(touch.value[scheme]);

  // The curve: stick (or slider) across, what is sent up.
  const path = (expo: number) => {
    let d = "";
    for (let i = 0; i <= 60; i++) {
      const x = -1 + i / 30, y = shapeAxis(x, f.dz / 100, expo);
      d += `${i ? "L" : "M"}${(50 + x * 44).toFixed(1)} ${(50 - y * 44).toFixed(1)}`;
    }
    return d;
  };

</script>

<svelte:window onkeydown={(e) => { if (e.key === "Escape" && top()) onclose(); }} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="back" onclick={(e) => { if (e.target === e.currentTarget) onclose(); }}>
  <div class="box" bind:this={box} role="dialog" aria-modal="true" aria-label="Drive settings">
    <header><h3>Drive settings</h3><span class="spacer"></span>
      <button type="button" class="btn primary sm" onclick={onclose}>Done</button></header>
    <div class="grid">
      <div>
        <h4>Drive with</h4>
        <div class="pads">
          <button type="button" class="pick" class:on={drive.padIndex === -1} onclick={() => choosePad(-1)}>Touch</button>
          {#each drive.pads as p (p.index)}
            <button type="button" class="pick" class:on={drive.padIndex === p.index} onclick={() => choosePad(p.index)}>
              {padName(p.id)}</button>
          {/each}
          <button type="button" class="iconbtn" title="Rescan controllers" aria-label="Rescan controllers"
                  onclick={refreshPads}><Icon name="refresh" /></button>
          <button type="button" class="iconbtn" title="Controller settings" aria-label="Controller settings" disabled={!drive.padActive}
                  onclick={openPadDialog}><Icon name="gamepad" /></button>
        </div>
        {#if !drive.pads.length}<p class="muted small note">{drive.padNote}</p>{/if}
        <h4>Scheme</h4>
        <Seg class="schemes" label="Scheme" options={SCHEMES} value={scheme} onchange={(v) => (scheme = v as Layout)} />
        <h4>Touch and controllers</h4>
        <label class="dsl"><span>{both[1]}</span>
          <input type="range" min={both[2]} max={both[3]} value={shared[scheme][both[0]]} oninput={(e) => setShared(scheme, both[0], Number(e.currentTarget.value))} />
          <b>{shared[scheme][both[0]]}%</b></label>
        <p class="muted small note">Top speed and turn rate: <a href="#tune" onclick={onclose}>Tune</a>.</p>
      </div>
      <div>
        <h4>Touch profile</h4>
        <ProfileRow profiles={touchProfiles} label="Touch profile" />
        <h4>Touch curve: {SCHEMES.find((x) => x.value === scheme)!.label}</h4>
        <div class="feel">
          <svg viewBox="0 0 100 100" aria-hidden="true">
            <path class="ax" d="M6 50H94M50 6V94" />
            {#if scheme !== "tank"}<path class="tn" d={path(f.et / 100)} />{/if}
            <path class="mv" d={path(f.em / 100)} />
          </svg>
          <div class="rows">
            {#each TOUCH[scheme] as [k, label, hi] (k)}
              <label class="dsl"><span>{label}</span>
                <input type="range" min="0" max={hi} value={f[k]} oninput={(e) => setFeel(scheme, k, Number(e.currentTarget.value))} />
                <b>{f[k]}%</b></label>
            {/each}
          </div>
        </div>
        <div class="key">
          {#if scheme === "tank"}<span><i></i>Each wheel</span>{:else}<span><i></i>Move</span><span><i class="t"></i>Turn</span>{/if}
        </div>
      </div>
    </div>
  </div>
</div>

<style>
  .back { position: fixed; inset: 0; z-index: 30; display: grid; place-items: center; padding: 12px; background: rgba(0, 0, 0, .55); }
  .box { width: min(740px, 100%); max-height: calc(100dvh - 24px); overflow: auto; overscroll-behavior: contain; background: var(--surface);
    border: 1px solid var(--line-2); border-radius: var(--r); box-shadow: 0 20px 60px var(--shadow); padding: 14px 16px; }
  header { display: flex; align-items: center; gap: 10px; margin-bottom: 14px; }
  h3 { margin: 0; font-size: 17px; }
  h4 { margin: 12px 0 6px; font-size: 11px; text-transform: uppercase; letter-spacing: .05em; color: var(--muted); }
  .grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr); gap: 0 22px; }
  .grid h4:first-child { margin-top: 4px; }
  .pads { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  .pick { border: 1px solid var(--line); background: var(--surface-2); border-radius: 99px; padding: 7px 12px; cursor: pointer; font-size: 14px;
    max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .pick.on { border-color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent); }
  .note { margin: 6px 0 0; }
  .box :global(.schemes) { display: flex; }
  .box :global(.schemes button) { flex: 1; justify-content: center; }
  .feel { display: grid; grid-template-columns: 88px 1fr; gap: 12px; align-items: center; }
  svg { width: 88px; height: 88px; background: var(--bg); border: 1px solid var(--line); border-radius: 8px; }
  .ax { stroke: var(--line-2); stroke-width: .8; fill: none; }
  .mv { fill: none; stroke: var(--accent); stroke-width: 2.2; }
  .tn { fill: none; stroke: var(--c3); stroke-width: 1.8; stroke-dasharray: 4 3; }
  .rows { display: grid; gap: 4px; }
  .dsl { display: grid; grid-template-columns: 100px 1fr 40px; gap: 8px; align-items: center; font-size: 13px; }
  .dsl span { color: var(--muted); }
  .dsl input { accent-color: var(--accent); width: 100%; height: 26px; margin: 0; }
  .dsl b { font-weight: 600; text-align: right; font-variant-numeric: tabular-nums; }
  .key { display: flex; gap: 12px; font-size: 12px; color: var(--muted); margin-top: 4px; flex-wrap: wrap; }
  .key i { display: inline-block; width: 14px; height: 0; border-top: 2px solid var(--accent); vertical-align: middle; margin-right: 4px; }
  .key i.t { border-top: 2px dashed var(--c3); }
  @media (max-width: 640px) { .grid { grid-template-columns: 1fr; } .grid > div + div { margin-top: 16px; } }
  @media (max-height: 600px) { .box { padding: 10px 16px; } h4 { margin: 9px 0 5px; } header { margin-bottom: 12px; } }
</style>
