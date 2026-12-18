<!-- A card. With foldKey it folds to its heading (a tap on the heading, away
     from its own controls), remembered on this phone or computer. With help,
     an (i) button shows the explanation in a tooltip under it; a tap anywhere
     else, or scrolling, closes it. One tooltip at a time. -->
<script module lang="ts">
  let closeOpen: (() => void) | null = null;
</script>

<script lang="ts">
  import type { Snippet } from "svelte";
  import { isOpen, setOpen } from "../fold.svelte";

  let {
    title = "", sub = "", help = "", foldKey = "", open = true, class: cls = "", id,
    head, children,
  }: {
    title?: string; sub?: string; help?: string; foldKey?: string; open?: boolean; class?: string; id?: string;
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

  function headClick(e: MouseEvent) {
    if (!foldKey) return;
    if ((e.target as Element).closest("button:not(.foldbtn), select, input, a, label, .menu")) return;
    setOpen(foldKey, !shown);
  }
</script>

<section class="card {cls}" class:fold={!!foldKey} class:open={shown} {id}>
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
