<!-- A live readout: name, value, unit, and an optional line under it. -->
<script lang="ts">
  import type { Snippet } from "svelte";

  let { k, v, unit = "", cls = "", title, onclick, below }: {
    k: string; v: string; unit?: string; cls?: string; title?: string; onclick?: () => void; below?: Snippet;
  } = $props();
</script>

{#if onclick}
  <button type="button" class="stat tap" {title} {onclick}>
    <div class="k">{k}</div><div class="v {cls}">{v}{#if unit}<small>{unit}</small>{/if}</div>{@render below?.()}
  </button>
{:else}
  <div class="stat" {title}>
    <div class="k">{k}</div><div class="v {cls}">{v}{#if unit}<small>{unit}</small>{/if}</div>{@render below?.()}
  </div>
{/if}

<style>
  .stat { background: var(--surface-2); border-radius: var(--r-sm); padding: 8px 12px; min-width: 0; text-align: left; border: 0; }
  .tap { cursor: pointer; display: block; width: 100%; }
  .tap:hover { box-shadow: inset 0 0 0 1px var(--line-2); }
  .k { color: var(--muted); font-size: 12px; font-weight: 600; text-transform: uppercase; letter-spacing: .04em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .v { font-size: 20px; font-weight: 650; font-variant-numeric: tabular-nums; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .v small { font-size: 13px; color: var(--muted); font-weight: 500; margin-left: 2px; }
  .v.ok { color: var(--ok); } .v.warn { color: var(--warn); } .v.bad { color: var(--bad); }
  .stat :global(.below) { color: var(--muted); font-size: 12px; font-variant-numeric: tabular-nums; white-space: nowrap; }
  @media (orientation: portrait) and (max-width: 700px) {
    .stat { padding: 6px 8px; } .v { font-size: 17px; } .k { font-size: 11px; }
  }
  @media (orientation: landscape) and (max-height: 600px) {
    .stat { padding: 6px 10px; } .v { font-size: 17px; }
  }
</style>
