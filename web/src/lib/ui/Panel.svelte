<!-- A card. With foldKey it folds away to its heading (a tap anywhere on the
     heading except its own controls), remembered on this phone or computer. -->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { isFolded, toggleFold } from "../fold.svelte";

  let { title, foldKey = "", id, class: cls = "", head, children }: {
    title: string; foldKey?: string; id?: string; class?: string; head?: Snippet; children: Snippet;
  } = $props();

  const folded = $derived(foldKey ? isFolded(foldKey) : false);

  function headClick(e: MouseEvent) {
    if (!foldKey) return;
    const own = (e.target as Element).closest("button, select, input, a, label");
    if (own && !own.classList.contains("fold")) return;
    toggleFold(foldKey);
  }
</script>

<section class="panel {cls}" class:foldable={!!foldKey} class:folded {id}>
  <!-- The fold button is the keyboard way; the rest of the heading is a bigger target. -->
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
  <h2 onclick={headClick}>
    {#if foldKey}
      <button type="button" class="fold" aria-expanded={!folded}>{title}</button>
    {:else}
      <span>{title}</span>
    {/if}
    {@render head?.()}
  </h2>
  {@render children()}
</section>
