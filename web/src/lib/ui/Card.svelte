<!-- A card. With foldKey it folds to its heading (a tap on the heading, away
     from its own controls), remembered on this phone or computer. With help,
     an (i) button shows the explanation in a tooltip under it; a tap anywhere
     else, or scrolling, closes it. One tooltip at a time. With lock, while it
     balances, the card's contents are greyed and blurred under that note and a
     Pause button: settings the robot only changes while paused. With view
     (another device is the owner), a View only tag and its controls greyed
     out (not those with class view, such as a group picker); lists still open
     their dialogs, which are read-only too. -->
<script module lang="ts">
  let closeOpen: (() => void) | null = null;
</script>

<script lang="ts">
  import type { Snippet } from "svelte";
  import { isOpen, setOpen } from "../fold.svelte";
  import { robot, setPaused } from "../robot.svelte";
  import Icon from "./Icon.svelte";

  let {
    title = "", sub = "", help = "", foldKey = "", open = true, class: cls = "", id, lock = "", view = false,
    head, children,
  }: {
    title?: string; sub?: string; help?: string; foldKey?: string; open?: boolean; class?: string; id?: string; lock?: string; view?: boolean;
    head?: Snippet; children: Snippet;
  } = $props();

  // The tooltip: where it goes (fixed, under the (i), inside the screen)
  let tipBtn: HTMLButtonElement | undefined = $state();
  let tipEl: HTMLDivElement | undefined = $state();
  let tip = $state<{ x: number; y: number; w: number; ax: number } | null>(null);
  function hideTip() { tip = null; if (closeOpen === hideTip) closeOpen = null; }
  function toggleTip() {
    if (tip) { hideTip(); return; }
    closeOpen?.();
    const r = tipBtn!.getBoundingClientRect(), w = Math.min(300, innerWidth - 24);
    const x = Math.max(12, Math.min(innerWidth - w - 12, r.left + r.width / 2 - w / 2));
    tip = { x, y: r.bottom + 10, w, ax: r.left + r.width / 2 - x };
    closeOpen = hideTip;
  }
  $effect(() => {
    if (!tip) return;
    const away = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!tipBtn?.contains(t) && !tipEl?.contains(t)) hideTip();
    };
    document.addEventListener("pointerdown", away, true);
    addEventListener("scroll", hideTip, true);
    addEventListener("resize", hideTip);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      removeEventListener("scroll", hideTip, true);
      removeEventListener("resize", hideTip);
    };
  });
  $effect(() => () => { if (closeOpen === hideTip) closeOpen = null; });
  const shown = $derived(foldKey ? isOpen(foldKey, open) : true);
  const locked = $derived(!!lock && !view && robot.telemetry?.state === "balancing");

  function headClick(e: MouseEvent) {
    if (!foldKey) return;
    if ((e.target as Element).closest("button:not(.foldbtn), select, input, a, label, .menu")) return;
    setOpen(foldKey, !shown);
  }
</script>

<section class="card {cls}" class:fold={!!foldKey} class:open={shown} class:locked class:vonly={view} {id}>
  {#if title || head || help}
    <!-- The heading button is the keyboard way to fold; the whole heading is the bigger target. -->
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions, a11y_no_static_element_interactions -->
    <header onclick={headClick}>
      {#if title}
        {#if foldKey}
          <button type="button" class="foldbtn" aria-expanded={shown}><h3>{title}</h3></button>
        {:else}
          <h3>{title}</h3>
        {/if}
      {/if}
      {#if view}<span class="votag" title="Only the owner can change this"><Icon name="eye" />View only</span>{/if}
      {#if sub}<span class="sub">{sub}</span>{/if}
      {#if help && shown}
        <button type="button" class="info" class:on={!!tip} title="What is this?" aria-label="Help: {title}" aria-expanded={!!tip}
                bind:this={tipBtn} onclick={toggleTip}>i</button>
      {/if}
      {@render head?.()}
    </header>
  {/if}
  {#if shown}
    {@render children()}
    {#if locked}
      <div class="lockcover"><div class="lbox">
        <span class="lic"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></svg></span>
        <b>{lock}</b>
        <button type="button" class="btn danger" onclick={() => setPaused(true)}><Icon name="pause" />Pause</button>
      </div></div>
    {/if}
  {/if}
</section>
{#if tip && help}
  <div class="tip" role="tooltip" bind:this={tipEl} style:left="{tip.x}px" style:top="{tip.y}px" style:width="{tip.w}px"
       style:--ax="{tip.ax}px">{help}</div>
{/if}

<style>
  .card { background: var(--surface); border: 1px solid var(--line); border-radius: var(--r); padding: 14px 16px; margin-bottom: 14px; min-width: 0; }
  header { display: flex; align-items: center; gap: 8px; margin: -2px 0 12px; min-height: 30px; flex-wrap: wrap; }
  h3 { margin: 0; font-size: 15px; font-weight: 700; }
  .sub { color: var(--muted); font-size: 13px; min-width: 0; }
  .foldbtn { border: 0; background: none; padding: 0; cursor: pointer; text-align: left; }
  .fold > header { cursor: pointer; margin-bottom: 0; flex-wrap: nowrap; }
  .fold > header .sub { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .fold > header::after {
    content: ""; width: 7px; height: 7px; border: solid var(--muted); border-width: 0 2px 2px 0; flex: none;
    transform: rotate(45deg); margin: -4px 4px 0 auto; transition: transform .15s;
  }
  .fold.open > header { margin-bottom: 12px; }
  .fold.open > header::after { transform: rotate(-135deg); margin-top: 4px; }
  /* Locked while it balances: the contents greyed and blurred under a note with a Pause button */
  .card.locked { position: relative; min-height: 280px; }  /* room for the note, however little is under it */
  .card.locked > :global(:not(header):not(.lockcover)) { filter: blur(2.5px) grayscale(.8); opacity: .35; pointer-events: none; user-select: none; }
  .card.locked > header > :global(:not(h3):not(.info):not(.foldbtn)) { opacity: .35; pointer-events: none; }
  .lockcover { position: absolute; inset: 50px 0 0; display: flex; align-items: center; justify-content: center; padding: 12px; z-index: 2; }
  .lbox { display: flex; flex-direction: column; align-items: center; gap: 12px; text-align: center; width: min(300px, 100%);
    background: color-mix(in srgb, var(--surface-2) 92%, transparent); border: 1px solid var(--line-2); border-radius: 18px;
    padding: 20px 22px 18px; box-shadow: 0 12px 36px var(--shadow); }
  .lic { width: 42px; height: 42px; border-radius: 50%; display: grid; place-items: center;
    background: var(--warn-bg); border: 1px solid var(--warn-line); color: var(--warn); }
  .lic svg { width: 20px; height: 20px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
  .lbox b { font-size: 15px; font-weight: 650; line-height: 1.35; text-wrap: balance; }
  .lbox .btn { min-width: 132px; justify-content: center; border-radius: 999px; }
  /* View only: read, not changed */
  .votag { display: inline-flex; align-items: center; gap: 5px; height: 24px; padding: 0 9px; border-radius: 99px; font-size: 12px; font-weight: 650;
    color: var(--accent); background: var(--accent-dim); border: 1px solid color-mix(in srgb, var(--accent) 40%, var(--line)); white-space: nowrap; }
  .votag :global(svg.i) { width: 14px; height: 14px; }
  .card.vonly :global(:is(input, select, textarea, .seg, .sl, .switch, .iconbtn, .btn:not(.info):not(.askt)):not(.view)) { opacity: .45; pointer-events: none; }
  .tip { position: fixed; z-index: 40; background: var(--surface-2); border: 1px solid var(--line-2); border-radius: var(--r-sm);
    padding: 10px 12px; font-size: 13px; line-height: 1.45; color: var(--text); box-shadow: 0 10px 30px var(--shadow); }
  .tip::before { content: ""; position: absolute; top: -6px; left: calc(var(--ax) - 6px); width: 10px; height: 10px; background: var(--surface-2);
    border-left: 1px solid var(--line-2); border-top: 1px solid var(--line-2); transform: rotate(45deg); }
  @media (orientation: portrait) and (max-width: 700px) {
    .card { padding: 12px 14px; margin-bottom: 10px; }
  }
  @media (orientation: landscape) and (max-height: 600px) {
    .card { margin-bottom: 10px; }
  }
</style>
