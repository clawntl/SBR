<!-- The deadzone and curve of each stick axis and trigger, live: pick one from
     the bars, then drag its graph or use the sliders. Expo, or points to place. -->
<script lang="ts">
  import { addPoint, DEADZONE_MAX, graphDot, graphPress, graphSvg, removePoint, setPoint, toPoints, type Curve } from "../curve";
  import { AXES, inputAt, setCurve, setup, type PadState } from "./binds.svelte";
  import { AXIS_NAMES } from "./looks.svelte";
  import Seg from "../ui/Seg.svelte";

  let { now, names }: { now: PadState; names: string[] } = $props();

  let part = $state(0);   // a stick axis (0 to 3) or a trigger (4, 5)
  let picked = $state(1);  // the point the sliders move
  const inputs = $derived(setup().curves.map((c, i) => {
    const one = i >= AXES, v = inputAt(i, now);
    return { label: one ? names[i + 2] ?? `B${i + 2}` : AXIS_NAMES[i], one, dz: c.dz, v, text: (one ? "" : v < 0 ? "−" : "+") + Math.abs(v).toFixed(2) };
  }));

  const curve = $derived(setup().curves[part]);
  const both = $derived(part < AXES);
  const points = $derived(curve.adv && curve.pts ? curve.pts : null);
  const point = $derived(points ? Math.min(picked, points.length - 1) : -1);
  const last = $derived(!!points && point === points.length - 1);  // always at full travel
  const set = (c: Curve) => setCurve(part, c);

  let svg: SVGSVGElement;
  const drawn = $derived(graphSvg(curve, both, point));
  $effect(() => {
    void drawn;  // drawn anew: put the dot back
    graphDot(svg, curve, both, inputAt(part, now));
  });

  let drag: ReturnType<typeof graphPress> = null;
  function down(e: PointerEvent) {
    drag = graphPress(svg, $state.snapshot(curve) as Curve, both, e);
    if (!drag) return;
    svg.setPointerCapture(e.pointerId);
    if (drag.sel >= 0) picked = drag.sel;
    set(drag.curve);
  }
  function move(e: PointerEvent) { if (drag) set(drag.move(e)); }
  const up = () => (drag = null);

  function add() {
    const a = addPoint(curve);
    if (!a) return;
    picked = a.i;
    set(a.curve);
  }
  const sliders = $derived([
    { label: "Deadzone", max: DEADZONE_MAX, value: curve.dz, off: false, to: (v: number): Curve => ({ ...curve, dz: v }) },
    ...(points ? [
      { label: "Point input", max: 100, value: points[point][0], off: last, to: (v: number) => setPoint(curve, point, v, points[point][1]) },
      { label: "Point output", max: 100, value: points[point][1], off: false, to: (v: number) => setPoint(curve, point, points[point][0], v) },
    ] : [{ label: "Expo", max: 100, value: curve.ex, off: false, to: (v: number): Curve => ({ ...curve, ex: v }) }]),
  ]);
  /** A point stops at its neighbours, and its slider with it. */
  function slide(i: number, e: HTMLInputElement) {
    set(sliders[i].to(Number(e.value)));
    e.value = String(sliders[i].value);
  }
</script>

<div class="inputs">
  {#each inputs as a, i (i)}
    <button type="button" class="ax" class:on={i === part} aria-pressed={i === part} onclick={() => { part = i; picked = 1; }}>
      <span>{a.label}</span>
      <span class="bar" class:one={a.one}>
        <u style:left={a.one ? "0" : `${50 - a.dz / 2}%`} style:width="{a.dz}%"></u>
        <i class:in={Math.abs(a.v) * 100 <= a.dz} style:left={a.one ? "0" : `${Math.min(50, 50 + a.v * 50)}%`} style:width="{Math.abs(a.v) * (a.one ? 100 : 50)}%"></i>
      </span>
      <em>{a.text}</em>
    </button>
  {/each}
</div>
<div class="curve">
  <!-- The sliders do the same. -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <svg viewBox="0 0 100 100" aria-hidden="true" bind:this={svg} onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up}>{@html drawn}</svg>
  <div>
    <Seg class="schemes mode" label="Curve type" options={[{ value: false, label: "Expo" }, { value: true, label: "Points" }]} value={!!points}
         onchange={(v) => set(v ? toPoints($state.snapshot(curve) as Curve) : { ...curve, adv: false })} />
    <div class="sliders">
      {#each sliders as s, i (s.label)}
        <label class="cs"><span>{s.label}</span><b>{s.value}%</b>
          <input type="range" min="0" max={s.max} value={s.value} disabled={s.off} oninput={(e) => slide(i, e.currentTarget)} /></label>
      {/each}
    </div>
    {#if points}
      <div class="pbtn">
        <button type="button" class="btn sm" disabled={!addPoint(curve)} onclick={add}>Add point</button>
        <button type="button" class="btn sm" disabled={last} onclick={() => set(removePoint(curve, point))}>Delete point</button>
      </div>
    {/if}
  </div>
</div>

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

  .curve { display: grid; grid-template-columns: minmax(0, 220px) minmax(0, 1fr); gap: 18px; align-items: center; }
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
  @media (max-width: 500px) { .curve { grid-template-columns: minmax(0, 1fr); gap: 14px; } svg { width: min(100%, 270px); margin: 0 auto; } }
</style>
