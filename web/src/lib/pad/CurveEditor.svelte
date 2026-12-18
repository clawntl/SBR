<!-- The deadzone and curve of each stick (both ways in one picture) and each
     trigger, live: drag the picture's handles, or use the sliders. -->
<script lang="ts">
  import { curveDots, curveDrag, curveSvg, DEADZONE_MAX, shaped, type Curve } from "../curve";
  import { binds, curveProfiles, curvesOf, partOf, setCurves, type PadState } from "./binds.svelte";
  import ProfileRow from "../ui/ProfileRow.svelte";
  import Seg from "../ui/Seg.svelte";

  let { now, names }: { now: PadState; names: string[] } = $props();

  let part = $state(0);
  const parts = $derived(["Left stick", "Right stick", names[6], names[7]].map((label, value) => ({ value, label })));
  const curves = $derived(curvesOf(part).map((i) => binds.map.curves.value[i]));
  const raw = $derived(partOf(part, now));

  let svg: SVGSVGElement;
  const drawn = $derived(curveSvg(curves));
  $effect(() => {
    void drawn;  // drawn anew: put the dots back
    curveDots(svg, curves, raw);
  });

  let drag: ((e: PointerEvent) => Curve[]) | null = null;
  function down(e: PointerEvent) {
    svg.setPointerCapture(e.pointerId);
    drag = curveDrag(svg, $state.snapshot(curves), e);
  }
  function move(e: PointerEvent) { if (drag) setCurves(part, drag(e)); }
  const up = () => (drag = null);

  const SETTINGS = [["dz", "Deadzone", DEADZONE_MAX], ["ex", "Expo", 100]] as const;
  const ways = $derived(part < 2 ? [" ↔", " ↕"] : [""]);
  function set(way: number, key: keyof Curve, v: number) {
    setCurves(part, curves.map((c, i) => (i === way ? { ...c, [key]: v } : c)));
  }
  const num = (v: number) => (part < 2 ? (v < 0 ? "−" : "+") : "") + Math.abs(v).toFixed(2);
</script>

<ProfileRow profiles={curveProfiles} label="Curve profile" />
<Seg class="schemes parts" label="Stick or trigger" options={parts} value={part} onchange={(v) => (part = v)} />
<div class="curve">
  <div>
    <!-- The sliders do the same. -->
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <svg viewBox="0 0 100 100" aria-hidden="true" bind:this={svg} onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up}>{@html drawn}</svg>
    <div class="key"><span><i></i>In</span><b>{raw.map(num).join(" ")}</b></div>
    <div class="key"><span><i class="out"></i>Out</span><b>{raw.map((v, i) => num(shaped(v, curves[i]))).join(" ")}</b></div>
  </div>
  <div class="sliders">
    {#each SETTINGS as [key, label, max] (key)}
      {#each ways as way, i (way)}
        <label class="cs"><span>{label}{way}</span><b>{curves[i][key]}%</b>
          <input type="range" min="0" {max} value={curves[i][key]} oninput={(e) => set(i, key, Number(e.currentTarget.value))} /></label>
      {/each}
    {/each}
  </div>
</div>

<style>
  .curve { display: grid; grid-template-columns: minmax(0, 190px) minmax(0, 1fr); gap: 18px; align-items: center; margin-top: 10px; }
  svg { display: block; width: 100%; aspect-ratio: 1; background: var(--bg); border: 1px solid var(--line); border-radius: 10px; touch-action: none; cursor: grab; user-select: none; }
  svg:active { cursor: grabbing; }
  svg :global(.dz) { fill: color-mix(in srgb, var(--muted) 22%, transparent); }
  svg :global(.edge) { fill: none; stroke: var(--line-2); stroke-width: .8; }
  svg :global(.gl) { fill: none; stroke: color-mix(in srgb, var(--accent) 38%, transparent); stroke-width: .7; }
  svg :global(.half) { fill: none; stroke: color-mix(in srgb, var(--accent) 75%, transparent); stroke-width: 1.1; }
  svg :global(.line) { fill: none; stroke: var(--accent); stroke-width: 2; }
  svg :global(.hd) { fill: var(--bg); stroke: var(--accent); stroke-width: 1.8; }
  svg :global(.link) { fill: none; stroke: var(--text); stroke-width: .8; }
  svg :global(.now) { fill: var(--text); }
  svg :global(.sent) { fill: none; stroke: var(--text); stroke-width: 1.2; }
  .key { display: flex; justify-content: space-between; gap: 8px; font-size: 12.5px; color: var(--muted); margin-top: 5px; white-space: nowrap; }
  .key b { color: var(--text); font-weight: 600; font-variant-numeric: tabular-nums; }
  .key i { display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: var(--text); margin-right: 6px; }
  .key i.out { background: none; box-shadow: inset 0 0 0 1.5px var(--text); }
  .sliders { display: grid; gap: 8px; }
  .cs { display: grid; grid-template-columns: 1fr auto; gap: 0 8px; font-size: 13px; color: var(--muted); }
  .cs b { color: var(--text); font-weight: 600; font-variant-numeric: tabular-nums; }
  .cs input { grid-column: 1 / -1; accent-color: var(--accent); width: 100%; height: 26px; margin: 0; }
  @media (max-width: 500px) { .curve { grid-template-columns: minmax(0, 150px) minmax(0, 1fr); gap: 14px; } }
  @media (max-height: 600px) { .curve { grid-template-columns: minmax(0, 170px) minmax(0, 1fr); margin-top: 8px; } .sliders { gap: 4px; } }
</style>
