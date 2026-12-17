<!-- A button that opens a short list of actions. -->
<script lang="ts" module>
  export interface MenuItem {
    label: string; onclick: () => void; danger?: boolean; checked?: boolean; disabled?: boolean; note?: string;
  }
</script>

<script lang="ts">
  import Icon from "./Icon.svelte";
  let { icon = "more", title, items }: { icon?: string; title: string; items: MenuItem[] } = $props();

  let open = $state(false);
  let el: HTMLDivElement | undefined = $state();

  function outside(e: PointerEvent) {
    if (open && el && !el.contains(e.target as Node)) open = false;
  }
  function pick(item: MenuItem) {
    open = false;
    item.onclick();
  }
</script>

<svelte:window onpointerdown={outside} onkeydown={(e) => { if (e.key === "Escape") open = false; }} />

<div class="menu" bind:this={el}>
  <button type="button" class="iconbtn" class:on={open} {title} aria-label={title} aria-haspopup="menu" aria-expanded={open}
          onclick={() => (open = !open)}><Icon name={icon} /></button>
  {#if open}
    <div class="list" role="menu">
      {#each items as item (item.label)}
        <button type="button" role="menuitem" class:danger={item.danger} disabled={item.disabled} onclick={() => pick(item)}>
          <span class="tick">{item.checked ? "✓" : ""}</span>
          <span>{item.label}{#if item.note}<small>{item.note}</small>{/if}</span>
        </button>
      {/each}
    </div>
  {/if}
</div>

<style>
  .menu { position: relative; }
  .list {
    position: absolute; right: 0; top: 40px; z-index: 20; min-width: 230px; max-width: min(320px, 90vw);
    background: var(--surface-2); border: 1px solid var(--line-2); border-radius: var(--r-sm); padding: 6px;
    box-shadow: 0 10px 30px var(--shadow);
  }
  .list button {
    display: flex; gap: 6px; width: 100%; text-align: left; border: 0; background: none; padding: 9px 10px 9px 4px;
    border-radius: 7px; cursor: pointer; font-size: 14px;
  }
  .list button:hover:not(:disabled) { background: var(--surface); }
  .list button:disabled { opacity: .45; cursor: default; }
  .list button.danger { color: var(--bad); }
  .tick { width: 16px; flex: none; color: var(--accent); text-align: center; }
  small { display: block; color: var(--muted); font-size: 12px; }
</style>
