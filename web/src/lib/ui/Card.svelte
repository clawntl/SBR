<!-- A card. With foldKey it folds to its heading (a tap on the heading, away
     from its own controls), remembered on this phone or computer. With help,
     an (i) button shows the explanation. -->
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

  let showHelp = $state(false);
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
        <button type="button" class="info" class:on={showHelp} title="What is this?" aria-label="Help: {title}"
                onclick={() => (showHelp = !showHelp)}>i</button>
      {/if}
      {@render head?.()}
    </header>
  {/if}
  {#if shown}
    {#if help && showHelp}<p class="help">{help}</p>{/if}
    {@render children()}
  {/if}
</section>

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
  @media (orientation: portrait) and (max-width: 700px) {
    .card { padding: 12px 14px; margin-bottom: 10px; }
  }
  @media (orientation: landscape) and (max-height: 600px) {
    .card { margin-bottom: 10px; }
  }
</style>
