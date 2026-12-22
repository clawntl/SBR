<!-- The app bar's people chip: what this device is and how many are on the
     robot; a dot when someone asks the owner. Opens People. Shown only with
     other devices on it, or when this one isn't the owner. -->
<script lang="ts">
  import { people, isOwner, isDriver, isTuner } from "../../lib/people.svelte";
  import Icon from "../../lib/ui/Icon.svelte";

  const p = $derived(people.msg!);
  const r = $derived(
    isOwner() ? { c: "own", i: "crown", w: "Owner" }
    : isDriver() ? { c: "drv", i: "drive", w: "Driving" }
    : isTuner() ? { c: "tun", i: "tune", w: "Tuning" }
    : { c: p.gone >= 0 || !p.owner ? "gone" : "watch", i: "eye", w: "Watching" });
</script>

<button type="button" class="chip ppl {r.c}" title="People on it" aria-label="People on it: {p.list.length}. This device: {r.w}"
        onclick={() => (people.dialog = "people")}>
  <Icon name={r.i} /><span class="w">{r.w}</span><span class="n">{p.list.length}</span>
  {#if isOwner() && p.ask}<i class="ask"></i>{/if}
</button>

<style>
  .ppl { cursor: pointer; position: relative; color: var(--text); flex: none; }
  .ppl:hover { border-color: var(--line-2); }
  .ppl.own :global(svg) { color: var(--accent); }
  .ppl.drv { color: var(--ok); } .ppl.tun { color: var(--tune); } .ppl.watch { color: var(--accent); } .ppl.gone { color: var(--warn); }
  .n { color: var(--muted); font-weight: 600; }
  .ask { position: absolute; top: -3px; right: -3px; width: 11px; height: 11px; border-radius: 50%; background: var(--accent);
    border: 2px solid var(--bg); animation: askp 1.6s ease-in-out infinite; }
  @keyframes askp { 50% { box-shadow: 0 0 0 5px color-mix(in srgb, var(--accent) 25%, transparent); } }
  @media (prefers-reduced-motion: reduce) { .ask { animation: none; } }
  @media (orientation: portrait) and (max-width: 700px), (orientation: landscape) and (max-height: 600px) {
    .w { display: none; }
  }
</style>
