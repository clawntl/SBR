<!-- A curve to edit: its graph to drag, Expo or points, and sliders that do the
     same. For the controller's inputs (CurveEditor.svelte) and the speed curve
     (SpeedCurveDialog.svelte). -->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { addPoint, DEADZONE_MAX, graphDot, graphPress, graphSvg, removePoint, setPoint, toPoints, type Curve } from "../curve";
  import Seg from "./Seg.svelte";

  let { curve, onchange, both = false, fixed = false, input, time, axis, children }: {
    curve: Curve; onchange: (c: Curve) => void;
    /** A stick axis goes both ways. */
    both?: boolean;
    /** From 0 to 100% without a deadzone: neither end moves. */
    fixed?: boolean;
    /** Where the input is now (a dot on the graph). */
    input?: number;
    /** The speed curve goes over time: how long, its range, and a change of it. */
    time?: { value: number; min: number; max: number; step: number; text: (s: number) => string; onchange: (s: number) => void };
    /** Under the graph: left, middle, right. */
    axis?: [string, string, string];
    children?: Snippet;
  } = $props();

  let picked = $state(1);  // the point the sliders move
  const points = $derived(curve.adv && curve.pts ? curve.pts : null);
  const point = $derived(points ? Math.min(picked, points.length - 1) : -1);
  const last = $derived(!!points && point === points.length - 1);  // always at the far end

  let svg: SVGSVGElement;
  const drawn = $derived(graphSvg(curve, both, point, fixed));
  $effect(() => {
    void drawn;  // drawn anew: put the dot back
    if (input !== undefined) graphDot(svg, curve, both, input);
  });

  let drag: ReturnType<typeof graphPress> = null;
  function down(e: PointerEvent) {
    drag = graphPress(svg, $state.snapshot(curve) as Curve, both, e, fixed);
    if (!drag) return;
    svg.setPointerCapture(e.pointerId);
    if (drag.sel >= 0) picked = drag.sel;
    onchange(drag.curve);
  }
  function move(e: PointerEvent) { if (drag) onchange(drag.move(e)); }
  const up = () => (drag = null);

  function add() {
    const a = addPoint(curve);
    if (!a) return;
    picked = a.i;
    onchange(a.curve);
  }
  interface Slider { label: string; min: number; max: number; step: number; value: number; text: string; off: boolean; to: (v: number) => void }
  const pct = (label: string, value: number, to: (v: number) => Curve, off = false, max = 100, text = `${value}%`): Slider =>
    ({ label, min: 0, max, step: 1, value, text, off, to: (v) => onchange(to(v)) });
  const sliders = $derived<Slider[]>([
    ...(time ? [{ label: "Time", min: time.min, max: time.max, step: time.step, value: time.value, text: time.text(time.value), off: false, to: time.onchange }] : []),
    ...(fixed ? [] : [pct("Deadzone", curve.dz, (v) => ({ ...curve, dz: v }), false, DEADZONE_MAX)]),
    ...(points ? [
      pct(time ? "Point time" : "Point input", points[point][0], (v) => setPoint(curve, point, v, points[point][1]), last, 100,
        time ? time.text(points[point][0] / 100 * time.value) : undefined),
      pct(time ? "Point speed" : "Point output", points[point][1], (v) => setPoint(curve, point, points[point][0], v), fixed && last),
    ] : [pct("Expo", curve.ex, (v) => ({ ...curve, ex: v }))]),
  ]);
  /** A point stops at its neighbours, and its slider with it. */
  function slide(i: number, e: HTMLInputElement) {
    sliders[i].to(Number(e.value));
    e.value = String(sliders[i].value);
  }
</script>

<div class="curve">
  <!-- The sliders do the same. -->
  <div class="graph">
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <svg viewBox="0 0 100 100" aria-hidden="true" bind:this={svg} onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up}>{@html drawn}</svg>
    {#if axis}<div class="axis">{#each axis as a, i (i)}<span>{a}</span>{/each}</div>{/if}
  </div>
  <div>
    <Seg class="schemes mode" label="Curve type" options={[{ value: false, label: "Expo" }, { value: true, label: "Points" }]} value={!!points}
         onchange={(v) => onchange(v ? toPoints($state.snapshot(curve) as Curve) : { ...curve, adv: false })} />
    <div class="sliders">
      {#each sliders as s, i (s.label)}
        <label class="cs"><span>{s.label}</span><b>{s.text}</b>
          <input type="range" min={s.min} max={s.max} step={s.step} value={s.value} disabled={s.off} oninput={(e) => slide(i, e.currentTarget)} /></label>
      {/each}
    </div>
    {#if points}
      <div class="pbtn">
        <button type="button" class="btn sm" disabled={!addPoint(curve)} onclick={add}>Add point</button>
        <button type="button" class="btn sm" disabled={last} onclick={() => onchange(removePoint(curve, point))}>Delete point</button>
      </div>
    {/if}
    {@render children?.()}
  </div>
</div>

<style>
  .curve { display: grid; grid-template-columns: minmax(0, 220px) minmax(0, 1fr); gap: 18px; align-items: center; }
  .graph { min-width: 0; }
  .axis { display: flex; justify-content: space-between; padding: 4px 4% 0; font-size: 12px; color: var(--muted); font-variant-numeric: tabular-nums; }
  svg { display: block; width: 100%; aspect-ratio: 1; background: var(--bg); border: 1px solid var(--line); border-radius: 10px; touch-action: none; cursor: pointer; user-select: none; }
  svg :global(.dz) { fill: color-mix(in srgb, var(--muted) 22%, transparent); }
  svg :global(.grid) { fill: none; stroke: var(--line); stroke-width: .5; }
  svg :global(.axes) { fill: none; stroke: var(--line-2); stroke-width: .9; }
  svg :global(.gl) { fill: none; stroke: var(--line-2); stroke-width: .7; stroke-dasharray: 3 3; }
  svg :global(.line) { fill: none; stroke: var(--accent); stroke-width: 1.8; stroke-linejoin: round; }
  svg :global(.hd) { fill: var(--bg); stroke: var(--accent); stroke-width: 1.6; }
  svg :global(.hd.mir) { opacity: .55; }
  svg :global(.hd.on) { fill: var(--accent); }
  svg :global(.now) { fill: var(--text); pointer-events: none; }
  .sliders { display: grid; gap: 6px; margin-top: 12px; }
  .cs { display: grid; grid-template-columns: 1fr auto; gap: 0 8px; font-size: 13px; color: var(--muted); }
  .cs b { color: var(--text); font-weight: 600; font-variant-numeric: tabular-nums; }
  .cs input { grid-column: 1 / -1; accent-color: var(--accent); width: 100%; height: 26px; margin: 0; }
  .cs input:disabled { opacity: .45; }
  .pbtn { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 10px; }
  .pbtn .btn { padding: 0 6px; }
  @media (max-width: 500px) { .curve { grid-template-columns: minmax(0, 1fr); gap: 14px; } .graph { width: min(100%, 270px); margin: 0 auto; } }
</style>
