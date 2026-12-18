<!-- A controller, drawn, with its buttons lit and its sticks moved as they are
     now. ontap: a button tapped in the drawing. -->
<script lang="ts">
  import type { PadState } from "./binds.svelte";
  import type { Look } from "./looks.svelte";
  import { padSvg } from "./draw";

  let { look, now, ontap }: { look: Look; now: PadState; ontap?: (button: number) => void } = $props();
  let box: HTMLDivElement;
  const svg = $derived(padSvg(look));

  $effect(() => {
    void svg;  // drawn anew: light it again
    const { b, on, a } = now;
    box.querySelectorAll<SVGGElement>("g[data-b]").forEach((g) => {
      const v = Math.min(1, b[Number(g.dataset.b)] ?? 0), fill = g.querySelector<SVGRectElement>(".tf");
      g.classList.toggle("on", !!on[Number(g.dataset.b)]);
      if (fill) {
        const y0 = Number(fill.dataset.y0), y1 = Number(fill.dataset.y1);
        fill.setAttribute("y", String(y1 - (y1 - y0) * v));
        fill.setAttribute("height", String((y1 - y0) * v));
      }
    });
    box.querySelectorAll<SVGGElement>(".nubg").forEach((g) => {
      const s = Number(g.dataset.s), reach = Number(g.dataset.reach), x = a[2 * s] ?? 0, y = a[2 * s + 1] ?? 0;
      g.style.transform = `translate(${x * reach}px, ${y * reach}px)`;
      box.querySelector(`.ring[data-s="${s}"]`)?.classList.toggle("on", Math.hypot(x, y) > 0.2 || !!on[10 + s]);
    });
  });

  function tap(e: PointerEvent) {
    const g = (e.target as Element).closest<SVGGElement>("g[data-b]");
    if (g) ontap?.(Number(g.dataset.b));
  }
</script>

<!-- The same choices can be made on the controller itself. -->
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="pv" class:pick={!!ontap} bind:this={box} onpointerdown={tap}>{@html svg}</div>

<style>
  .pv {
    --pad-top: color-mix(in srgb, var(--text) 8%, var(--surface-2)); --pad-bottom: var(--surface-2); --pad-shade: rgba(0, 0, 0, .28);
    --thin: color-mix(in srgb, var(--line-2) 55%, transparent);
    margin: 12px 0 10px; background: var(--bg); border: 1px solid var(--line); border-radius: 12px; padding: 10px 8px 6px;
  }
  :global(:root[data-theme="light"]) .pv { --pad-shade: rgba(20, 30, 50, .1); }
  .pv.pick { border-color: var(--accent); }
  .pv.pick :global(g[data-b]) { cursor: pointer; }
  .pv :global(svg) { display: block; width: 100%; height: auto; max-height: min(250px, 44dvh); margin: 0 auto; user-select: none; }
  .pv :global(.body) { stroke: var(--line-2); stroke-width: 1; }
  .pv :global(.pn) { fill: var(--pad-shade); stroke: var(--thin); stroke-width: .8; }
  .pv :global(.pn.part) { fill: var(--bg); stroke: var(--line-2); }
  .pv :global(.pn.light) { fill: color-mix(in srgb, var(--accent) 28%, transparent); stroke: color-mix(in srgb, var(--accent) 50%, transparent); }
  .pv :global(.pn.line) { fill: none; stroke-width: 1.2; }
  .pv :global(.pn.glow) { fill: none; stroke: color-mix(in srgb, var(--accent) 55%, transparent); stroke-width: 2.2; }
  .pv :global(.pn.print) { fill: color-mix(in srgb, var(--muted) 60%, transparent); stroke: none; }
  .pv :global(.dot) { fill: var(--thin); }
  .pv :global(.well) { fill: var(--pad-shade); stroke: var(--thin); stroke-width: 1; }
  .pv :global(.ring) { fill: none; stroke: var(--thin); }
  .pv :global(.ring.on) { stroke: color-mix(in srgb, var(--accent) 75%, transparent); }
  .pv :global(.nubg) { transition: transform .04s linear; }
  .pv :global(.k) { fill: var(--bg); stroke: var(--line-2); stroke-width: 1; transition: fill .06s; }
  .pv :global(.ic) { fill: none; stroke: var(--muted); stroke-width: 1.3; stroke-linecap: round; stroke-linejoin: round; pointer-events: none; }
  .pv :global(.icf) { fill: var(--muted); pointer-events: none; }
  .pv :global(.cap2) { fill: none; stroke: var(--thin); pointer-events: none; }
  .pv :global(text) { font: 650 12px system-ui, sans-serif; fill: var(--muted); text-anchor: middle; dominant-baseline: central; pointer-events: none; }
  .pv :global(.tf) { fill: var(--accent); opacity: .85; pointer-events: none; }
  .pv :global(g.on .k) { fill: var(--accent); stroke: var(--accent); }
  .pv :global(g.on .ic) { stroke: var(--bg); }
  .pv :global(g.on .icf), .pv :global(g.on text) { fill: var(--bg); }
  .pv :global(g.on .cap2) { stroke: color-mix(in srgb, var(--bg) 30%, transparent); }
</style>
