<!-- The gamepad's card on Drive, in place of the touch controls: the controller
     drawn live, what it drives, and which of its buttons do what. -->
<script lang="ts">
  import { untrack } from "svelte";
  import { drive } from "../drive.svelte";
  import { steady } from "../format";
  import Icon from "../ui/Icon.svelte";
  import { AXIS_ACTIONS } from "./actions";
  import { NO_STATE, readPad, type PadState } from "./binds.svelte";
  import { activePad, choosePad, openPadDialog, padDialog } from "./input.svelte";
  import { drawings, loadDrawings } from "./looks.svelte";
  import { keepNames, padKeys, shown } from "./shown.svelte";
  import PadView from "./PadView.svelte";

  void loadDrawings();
  keepNames();

  let now = $state.raw<PadState>(NO_STATE);
  $effect(() => {
    let frame = 0;
    const tick = () => {
      const gp = padDialog.open ? null : activePad();  // the dialog has its own drawing, over this one
      now = gp ? readPad(gp) : NO_STATE;
      frame = requestAnimationFrame(tick);
    };
    untrack(tick);
    return () => cancelAnimationFrame(frame);
  });

  /** PlayStation's symbols, drawn: fonts make them different sizes. */
  const SHAPES: Record<string, string> = { "✕": "M2 2l8 8M10 2l-8 8", "○": "M1.5 6a4.5 4.5 0 1 0 9 0a4.5 4.5 0 1 0-9 0Z", "□": "M2 2h8v8h-8Z", "△": "M6 1.5L10.8 10H1.2Z" };

  const bars = $derived(AXIS_ACTIONS.filter((a) => drive.layout in a.def).map((a) => ({
    id: a.id, label: a.label, v: drive.layout !== "stick" ? drive.tracks[a.id] : a.id === "turn" ? drive.x : drive.y,
  })));
</script>

<div class="padcard">
  <div class="row"><b class="padname">{shown.name || drive.padName}</b><span class="spacer"></span>
    <span class="chip {drive.padWait ? 'warn' : 'ok'}"><span class="dot"></span>{drive.padWait ? "Let go of the sticks" : "Driving"}</span></div>
  {#if shown.look}
    <PadView look={shown.look} {now} />
  {:else}
    <div class="wait muted small">
      {#if drawings.failed}The drawing didn't load.<button type="button" class="btn sm" onclick={loadDrawings}>Try again</button>
      {:else}Loading the drawing…{/if}
    </div>
  {/if}
  <div class="bars">
    {#each bars as b (b.id)}
      <div class="bar"><span>{b.label}</span>
        <div class="lv"><i style:left="{Math.min(50, 50 + b.v * 50)}%" style:width="{Math.abs(b.v) * 50}%"></i></div><em>{steady(b.v, 1, 2)}</em></div>
    {/each}
  </div>
  <div class="keys">
    {#each padKeys() as k (k.label)}<span>{#each k.keys as key (key)}{#if SHAPES[key]}<kbd aria-label={key}><svg viewBox="0 0 12 12"><path d={SHAPES[key]} /></svg></kbd>{:else}<kbd>{key}</kbd>{/if}{/each}{k.label}</span>{/each}
  </div>
  <div class="two"><button type="button" class="btn" onclick={() => choosePad(-1)}>Use touch</button>
    <button type="button" class="btn" onclick={openPadDialog}><Icon name="gamepad" />Settings</button></div>
</div>

<style>
  /* The drawing gives way when the card would be taller than the screen */
  .padcard { display: flex; flex-direction: column; gap: 12px;
    background: var(--surface-2); border-radius: var(--r); padding: 16px; width: 100%; min-width: 0; }
  .padname { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
  .chip { flex: none; }
  .padcard > * { flex: none; }
  .padcard > :global(.pv) { flex: 0 1 auto; margin: 0; min-height: 100px; display: flex; flex-direction: column; }
  .padcard > :global(.pv svg) { flex: 0 1 auto; min-height: 0; max-height: 250px; }
  .wait { min-height: 150px; display: flex; flex-direction: column; gap: 10px; align-items: center; justify-content: center;
    background: var(--bg); border: 1px solid var(--line); border-radius: 12px; }
  .bars { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 18px; }
  .bar { display: flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 600; min-width: 0; white-space: nowrap; }
  .bar span { color: var(--muted); }
  .bar em { font-style: normal; font-variant-numeric: tabular-nums; }
  .lv { position: relative; flex: 1; height: 6px; border-radius: 3px; background: var(--bg); overflow: hidden; }
  .lv i { position: absolute; top: 0; bottom: 0; background: var(--accent); }
  .lv::after { content: ""; position: absolute; left: 50%; top: 0; bottom: 0; width: 1px; background: var(--line-2); }
  .keys { display: flex; flex-wrap: wrap; gap: 6px 18px; font-size: 13px; color: var(--muted); }
  .keys span { display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; }
  kbd { font: 650 12px system-ui, sans-serif; color: var(--text); min-width: 22px; height: 22px; padding: 0 5px; display: grid; place-items: center;
    background: var(--bg); border: 1px solid var(--line-2); border-radius: 6px; }
  kbd:last-of-type { margin-right: 4px; }
  kbd svg { width: 12px; height: 12px; fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linejoin: round; }
  .two { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  @media (min-width: 1001px) and (min-height: 601px) {  /* half the page (Drive): the drawing takes what's left */
    .padcard > :global(.pv) { flex: 1 1 auto; justify-content: center; }
    .padcard > :global(.pv svg) { max-height: max(200px, calc(100dvh - 330px)); }
  }
  @media (orientation: landscape) and (max-height: 600px) {
    .padcard { height: 100%; max-height: calc(100dvh - var(--bar) - 20px); justify-content: space-between; }  /* level with the other side */
  }
  @media (orientation: portrait) and (max-width: 700px) {
    .padcard { max-height: 100%; }
  }
</style>
