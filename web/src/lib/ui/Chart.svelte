<!-- A strip chart on a canvas (no chart library: the robot has no internet to
     fetch one from, and this is small). Redraws with each telemetry frame
     while shown; spans over a minute redraw once a second. With a cursor
     (0..1 across), it marks that moment and reads the values there; without
     one, the latest. -->
<script lang="ts" module>
  import type { Key } from "../history";
  /** colour: a CSS colour or a variable name ("--c1", follows the theme). */
  export interface Series {
    key: Key; label: string; short?: string; group?: string; unit?: string;
    whole?: number; digits?: number;  // before and after the point
    colour: string; on: boolean; scale?: number;
  }
</script>

<script lang="ts">
  import { onPush, range, latest, version, RAW_MS, type Point } from "../history";
  import { look, cssColour } from "../theme.svelte";

  let { series, spanMs, spanLabel, paused = false, symmetric = false, minRange = 0, unit = "", digits = 1, shadeRun = false,
        shadeRec = true, cursor = null, onread }: {
    series: Series[]; spanMs: number; spanLabel: string; paused?: boolean; symmetric?: boolean; minRange?: number;
    unit?: string; digits?: number; shadeRun?: boolean; shadeRec?: boolean; cursor?: number | null;
    /** The values at the cursor (or the latest), and how long before the end that is (ms, or null). */
    onread?: (values: Partial<Record<Key, number>>, agoMs: number | null) => void;
  } = $props();
  const col = (c: string) => (c.startsWith("--") ? cssColour(c) : c);

  let canvas: HTMLCanvasElement | undefined = $state();
  let pausedAt = 0;
  let queued = false, drawnVersion = -1;

  $effect(() => { if (paused) pausedAt = latest(); });

  function draw() {
    queued = false;
    drawnVersion = version();
    const c = canvas;
    if (!c) return;
    const ctx = c.getContext("2d")!;
    const w = c.clientWidth, h = c.clientHeight, dpr = window.devicePixelRatio || 1;
    if (!w || !h) return;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const endT = paused ? pausedAt : latest();
    const { points, bucketed } = range(spanMs, endT);
    const tStart = endT - spanMs;
    const x = (t: number) => ((t - tStart) / spanMs) * w;

    // Time grid
    ctx.strokeStyle = cssColour("--grid");
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let d = 1; d < 6; d++) { const gx = Math.round((d / 6) * w) + 0.5; ctx.moveTo(gx, 0); ctx.lineTo(gx, h); }
    ctx.stroke();
    if (points.length < 2) {
      onread?.({}, null);
      ctx.fillStyle = cssColour("--muted");
      ctx.font = "12px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("Waiting for data...", w / 2, h / 2);
      return;
    }
    const shown = series.filter((s) => s.on);
    const sc = (s: Series, v: number) => v * (s.scale ?? 1);

    let lo = Infinity, hi = -Infinity;
    for (const p of points) for (const s of shown) {
      const a = sc(s, p.min[s.key]), b = sc(s, p.max[s.key]);
      if (Number.isFinite(a)) lo = Math.min(lo, a, b);
      if (Number.isFinite(b)) hi = Math.max(hi, a, b);
    }
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) { lo = -1; hi = 1; }
    if (symmetric) { hi = Math.max(1, Math.abs(lo), Math.abs(hi)) * 1.1; lo = -hi; }
    else {
      const mid = (lo + hi) / 2, half = Math.max(((hi - lo) / 2) * 1.15, minRange / 2);
      lo = mid - half; hi = mid + half;
    }
    const y = (v: number) => 6 + ((hi - v) / (hi - lo)) * (h - 12);

    // Shaded: balancing (battery chart) and recorded (every chart)
    const shade = (flag: "run" | "rec", colour: string) => {
      ctx.fillStyle = colour;
      let from: number | null = null;
      points.forEach((p, i) => {
        if (p[flag] && from === null) from = p.t;
        if (from !== null && (!p[flag] || i === points.length - 1)) { ctx.fillRect(x(from), 0, x(p.t) - x(from), h); from = null; }
      });
    };
    if (shadeRun) shade("run", cssColour("--run-shade"));
    if (shadeRec) shade("rec", cssColour("--rec-shade"));

    if (symmetric) {
      ctx.strokeStyle = cssColour("--axis");
      ctx.beginPath(); ctx.moveTo(0, Math.round(y(0)) + 0.5); ctx.lineTo(w, Math.round(y(0)) + 0.5); ctx.stroke();
    }

    // Runs of points where the value exists
    const runs = (get: (p: Point) => number, fn: (seg: Point[]) => void) => {
      let seg: Point[] = [];
      for (const p of points) {
        if (Number.isFinite(get(p))) seg.push(p);
        else if (seg.length) { fn(seg); seg = []; }
      }
      if (seg.length) fn(seg);
    };
    for (const s of shown) {
      const c = col(s.colour);
      if (bucketed) {  // min-max band behind the mean
        ctx.fillStyle = c.startsWith("#") && c.length === 7 ? c + "40" : c;
        runs((p) => p.v[s.key], (seg) => {
          ctx.beginPath();
          seg.forEach((p, j) => { const px = x(p.t), py = y(sc(s, p.max[s.key])); if (j) ctx.lineTo(px, py); else ctx.moveTo(px, py); });
          for (let j = seg.length - 1; j >= 0; j--) ctx.lineTo(x(seg[j].t), y(sc(s, seg[j].min[s.key])));
          ctx.closePath();
          ctx.fill();
        });
      }
      ctx.strokeStyle = c;
      ctx.lineWidth = 1.6;
      ctx.lineJoin = "round";
      runs((p) => p.v[s.key], (seg) => {
        ctx.beginPath();
        seg.forEach((p, j) => { const px = x(p.t), py = y(sc(s, p.v[s.key])); if (j) ctx.lineTo(px, py); else ctx.moveTo(px, py); });
        ctx.stroke();
      });
    }

    // The cursor: a line and a dot on each line, and the values there.
    let at = points[points.length - 1];
    if (cursor !== null) {
      const want = tStart + cursor * spanMs;
      for (const p of points) if (Math.abs(p.t - want) < Math.abs(at.t - want)) at = p;
      ctx.strokeStyle = cssColour("--text");
      ctx.globalAlpha = 0.7;
      ctx.beginPath(); ctx.moveTo(Math.round(x(at.t)) + 0.5, 0); ctx.lineTo(Math.round(x(at.t)) + 0.5, h); ctx.stroke();
      ctx.globalAlpha = 1;
      for (const s of shown) {
        const v = at.v[s.key];
        if (!Number.isFinite(v)) continue;
        ctx.fillStyle = col(s.colour);
        ctx.strokeStyle = cssColour("--bg");
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(x(at.t), y(sc(s, v)), 4.5, 0, 2 * Math.PI); ctx.fill(); ctx.stroke();
      }
    }
    const values: Partial<Record<Key, number>> = {};
    for (const s of series) values[s.key] = at.v[s.key];
    onread?.(values, cursor === null ? null : at.t - endT);

    ctx.fillStyle = cssColour("--muted");
    ctx.font = "11px system-ui, sans-serif";
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText((symmetric ? "±" : "") + hi.toFixed(digits) + unit, 6, 4);
    ctx.textBaseline = "bottom";
    if (!symmetric) ctx.fillText(lo.toFixed(digits) + unit, 6, h - 4);
    ctx.textAlign = "right";
    if (cursor === null) ctx.fillText((paused ? "held · " : "") + "last " + spanLabel, w - 6, h - 4);
    else {  // the cursor's time, beside it
      const label = `${((at.t - endT) / 1000).toFixed(1)} s`;
      const cx = x(at.t), right = cx > w - 70;
      ctx.textAlign = right ? "right" : "left";
      ctx.textBaseline = "top";
      ctx.fillStyle = cssColour("--text");
      ctx.font = "bold 11px system-ui, sans-serif";
      ctx.fillText(label, right ? cx - 6 : cx + 6, 4);
    }
  }

  function request() {
    if (queued || paused) return;
    if (spanMs > RAW_MS && version() === drawnVersion) return;
    queued = true;
    requestAnimationFrame(draw);
  }

  // Redraw when the settings change (series on/off, span, pause) and on new data.
  $effect(() => {
    void [series.map((s) => s.on).join(), spanMs, paused, cursor, shadeRec, look.version];
    queued = false;
    drawnVersion = -1;
    requestAnimationFrame(draw);
  });
  $effect(() => onPush(request));
  $effect(() => {
    if (!canvas) return;
    const ro = new ResizeObserver(() => requestAnimationFrame(draw));
    ro.observe(canvas);
    return () => ro.disconnect();
  });
</script>

<canvas bind:this={canvas}></canvas>

<style>
  /* Fills its box (which must be position: relative) without sizing it: a
     canvas in the flow would push a box of flexible height taller each redraw. */
  canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
</style>
