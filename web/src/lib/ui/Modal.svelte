<!-- A dialog over the page (import, slider limits). -->
<script lang="ts">
  import type { Snippet } from "svelte";

  let { title, onclose, children, actions, wide = false }: {
    title: string; onclose: () => void; children: Snippet; actions?: Snippet; wide?: boolean;
  } = $props();
</script>

<svelte:window onkeydown={(e) => { if (e.key === "Escape") onclose(); }} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="back" onclick={(e) => { if (e.target === e.currentTarget) onclose(); }}>
  <div class="box" class:wide role="dialog" aria-modal="true" aria-label={title}>
    <h2>{title}</h2>
    <div class="body">{@render children()}</div>
    {#if actions}<div class="actions">{@render actions()}</div>{/if}
  </div>
</div>

<style>
  .back {
    position: fixed; inset: 0; z-index: 30; background: rgba(0, 0, 0, .6); display: flex; align-items: center;
    justify-content: center; padding: 16px;
  }
  .box {
    background: var(--surface); border: 1px solid var(--line-2); border-radius: var(--r); width: 100%; max-width: 440px;
    max-height: calc(100dvh - 32px); display: flex; flex-direction: column; box-shadow: 0 20px 50px var(--shadow);
  }
  .box.wide { max-width: 680px; }
  h2 { font-size: 17px; margin: 0; padding: 16px 18px 8px; }
  .body { padding: 4px 18px 8px; overflow: auto; min-height: 0; }
  .actions { display: flex; gap: 10px; justify-content: flex-end; flex-wrap: wrap; padding: 12px 18px 16px; border-top: 1px solid var(--line); }
</style>
