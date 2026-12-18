<!-- A dialog over the page: sub-menus, import, slider limits. Sub-menus are
     dialogs, not pop-down menus (user, 2026-12-17). `full`: room for two columns. `done` puts a Done button
     in the header, as in the drive settings. Escape or a tap outside closes it. -->
<script lang="ts">
  import type { Snippet } from "svelte";

  let { title, sub = "", onclose, children, actions, wide = false, full = false, done = false }: {
    title: string; sub?: string; onclose: () => void; children: Snippet; actions?: Snippet; wide?: boolean; full?: boolean; done?: boolean;
  } = $props();
  let box: HTMLElement;
  // Escape closes the top dialog only (a question can open over a dialog).
  const top = () => [...document.querySelectorAll('[aria-modal="true"]')].pop() === box;
</script>

<svelte:window onkeydown={(e) => { if (e.key === "Escape" && top()) onclose(); }} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="back" onclick={(e) => { if (e.target === e.currentTarget) onclose(); }}>
  <div class="box" class:wide class:full bind:this={box} role="dialog" aria-modal="true" aria-label={title}>
    <header>
      <h2>{title}</h2>
      {#if sub}<span class="sub">{sub}</span>{/if}
      {#if done}<span class="spacer"></span><button type="button" class="btn primary sm" onclick={onclose}>Done</button>{/if}
    </header>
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
  .box.full { max-width: 940px; }
  header { display: flex; align-items: center; gap: 10px; padding: 14px 18px 10px; }
  h2 { font-size: 17px; margin: 0; }
  .sub { color: var(--muted); font-size: 13px; min-width: 0; }
  .body { padding: 6px 18px 8px; overflow: auto; min-height: 0; overscroll-behavior: contain; }
  /* Notes in a dialog at the normal size, not small print (user, 2026-12-18) */
  .body :global(.fine) { font-size: 14px; color: var(--text); margin: 10px 0 0; line-height: 1.45; text-wrap: balance; }
  .actions { display: flex; gap: 10px; justify-content: flex-end; flex-wrap: wrap; padding: 12px 18px 16px; border-top: 1px solid var(--line); }
</style>
