<!-- The deadzone and curve of each stick axis and trigger, live: pick one from
     the bars, then drag its graph or use the sliders. Expo, or points to place. -->
<script lang="ts">
  import { AXES, inputAt, setCurve, setup, type PadState } from "./binds.svelte";
  import { AXIS_NAMES } from "./looks.svelte";
  import CurveEdit from "../ui/CurveEdit.svelte";

  let { now, names }: { now: PadState; names: string[] } = $props();

  let part = $state(0);   // a stick axis (0 to 3) or a trigger (4, 5)
  const inputs = $derived(setup().curves.map((c, i) => {
    const one = i >= AXES, v = inputAt(i, now);
    return { label: one ? names[i + 2] ?? `B${i + 2}` : AXIS_NAMES[i], one, dz: c.dz, v, text: (one ? "" : v < 0 ? "−" : "+") + Math.abs(v).toFixed(2) };
  }));
</script>

<div class="inputs">
  {#each inputs as a, i (i)}
    <button type="button" class="ax" class:on={i === part} aria-pressed={i === part} onclick={() => (part = i)}>
      <span>{a.label}</span>
      <span class="bar" class:one={a.one}>
        <u style:left={a.one ? "0" : `${50 - a.dz / 2}%`} style:width="{a.dz}%"></u>
        <i class:in={Math.abs(a.v) * 100 <= a.dz} style:left={a.one ? "0" : `${Math.min(50, 50 + a.v * 50)}%`} style:width="{Math.abs(a.v) * (a.one ? 100 : 50)}%"></i>
      </span>
      <em>{a.text}</em>
    </button>
  {/each}
</div>
{#key part}
  <CurveEdit curve={setup().curves[part]} onchange={(c) => setCurve(part, c)} both={part < AXES} input={inputAt(part, now)} />
{/key}

<style>
  .inputs { display: grid; gap: 1px; margin: 8px 0 12px; }
  .ax { display: grid; grid-template-columns: 100px minmax(0, 1fr) 42px; gap: 10px; align-items: center; height: 28px; padding: 0 10px; font: inherit; font-size: 13px;
    color: var(--muted); white-space: nowrap; text-align: left; border: 1px solid transparent; border-radius: var(--r-sm); background: none; cursor: pointer; }
  .ax.on { background: var(--surface-2); border-color: var(--accent); color: var(--text); font-weight: 600; }
  .ax em { font-style: normal; text-align: right; font-variant-numeric: tabular-nums; }
  .bar { position: relative; height: 8px; border-radius: 4px; background: var(--surface-2); border: 1px solid var(--line); }
  .bar::after { content: ""; position: absolute; left: 50%; top: -3px; bottom: -3px; border-left: 1px solid var(--line-2); }
  .bar.one::after { left: 0; }
  .bar i { position: absolute; top: 0; bottom: 0; border-radius: 3px; background: var(--accent); }
  .bar i.in { background: var(--muted); }
  .bar u { position: absolute; top: -1px; bottom: -1px; background: color-mix(in srgb, var(--muted) 38%, transparent); }
</style>
