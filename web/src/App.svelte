<script lang="ts">
  import { robot } from "./lib/robot.svelte";

  const tabs = ["Tune", "Control", "Drivers", "Log", "Info"] as const;
  type Tab = (typeof tabs)[number];
  let tab = $state<Tab>("Control");

  const runState = $derived(robot.telemetry?.state ?? "");
</script>

<header class="top">
  <div class="titlebar">
    <h1>Self-balancing Robot<span class="name">{robot.info?.name ?? ""}</span></h1>
    <div class="status">
      <span class="dot" class:on={robot.connected}></span>
      <span>{robot.status}</span>
      {#if runState}<span class="state">{runState}</span>{/if}
    </div>
  </div>
  <div class="tabs" role="tablist">
    {#each tabs as t (t)}
      <button type="button" class="tab" role="tab" aria-selected={tab === t} onclick={() => (tab = t)}>{t}</button>
    {/each}
  </div>
</header>

<main>
  <section class="panel">
    <h2>{tab}</h2>
    <p>This is the new page, being built. The {tab} tab hasn't been moved over yet:
      use the <a href="/old">old page</a>.</p>
  </section>
</main>

<style>
  header.top { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 16px; padding: 12px 0; }
  h1 { font-size: 1.3rem; margin: 0; }
  h1 .name { font-size: 0.85rem; font-weight: 500; color: var(--muted); margin-left: 6px; }
  .status { display: flex; align-items: center; gap: 8px; color: var(--muted); font-size: 0.9rem; margin-top: 2px; }
  .dot { width: 10px; height: 10px; border-radius: 50%; background: var(--bad); }
  .dot.on { background: var(--ok); }
  .state { color: var(--text); }
  .tabs { display: flex; gap: 6px; overflow-x: auto; }
  .tab { white-space: nowrap; }
  .tab[aria-selected="true"] { border-color: var(--accent); color: var(--accent); }
  .panel { background: var(--panel); border: 1px solid var(--border); border-radius: 10px; padding: 14px 16px; }
  h2 { font-size: 1rem; margin: 0 0 8px; }
  p { margin: 0; color: var(--muted); line-height: 1.4; }
</style>
