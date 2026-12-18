<!-- Charts: balance, IMU or battery, one at a time, over a chosen span. The
     legend lists only the lines shown, with their values (at the cursor, or
     now); the Series button (header) picks them, in a dialog. A touch or click on the chart holds it and
     puts a cursor there (drag to move it); Live goes on. With a mouse, the
     cursor follows it. -->
<script lang="ts">
  import Card from "../../lib/ui/Card.svelte";
  import Seg from "../../lib/ui/Seg.svelte";
  import Icon from "../../lib/ui/Icon.svelte";
  import Modal from "../../lib/ui/Modal.svelte";
  import Chart, { type Series } from "../../lib/ui/Chart.svelte";
  import { storageGet, storageSet } from "../../lib/storage";
  import { steady } from "../../lib/format";
  import type { Key } from "../../lib/history";

  type Which = "chart" | "imuChart" | "battChart";  // the old page's names, so its choices carry over
  const SPANS: [number, string][] = [[10e3, "10 s"], [30e3, "30 s"], [60e3, "1 min"], [300e3, "5 min"], [900e3, "15 min"], [3600e3, "1 h"]];

  const saved = (which: Which, list: Series[]): Series[] => list.map((s) => {
    const v = storageGet(`series.${which}.${s.key}`);
    return v === null ? s : { ...s, on: v === "1" };
  });
  // Scale: how a line is drawn against the others (the legend shows the real value).
  const sets = $state<Record<Which, Series[]>>({
    chart: saved("chart", [
      { key: "dev", group: "Balance", label: "Tilt from set point", short: "Tilt", unit: "°", whole: 2, digits: 2, colour: "--c1", on: true },
      { key: "rate", group: "Balance", label: "Tilt rate", unit: "°/s", whole: 3, digits: 1, colour: "--c5", on: false, scale: 0.1 },
      { key: "lqr", group: "Balance", label: "Balance current", short: "Bal. current", unit: "A", digits: 3, colour: "--c2", on: true, scale: 10 },
      { key: "wheel", group: "Wheels", label: "Wheel speed", short: "Wheels", unit: "rad/s", whole: 3, digits: 2, colour: "--c3", on: false },
      { key: "vref", group: "Wheels", label: "Speed set point", short: "Speed SP", unit: "rad/s", whole: 3, digits: 2, colour: "--c6", on: false },
      { key: "perr", group: "Wheels", label: "Position error", short: "Pos. error", unit: "rad", whole: 2, digits: 3, colour: "--c8", on: false },
      { key: "yaw", group: "Turning", label: "Turn rate", unit: "°/s", whole: 3, digits: 0, colour: "--c4", on: false, scale: 0.1 },
      { key: "yref", group: "Turning", label: "Turn set point", short: "Turn SP", unit: "°/s", whole: 3, digits: 0, colour: "--c7", on: false, scale: 0.1 },
      { key: "hdg", group: "Turning", label: "Heading", unit: "°", whole: 3, digits: 1, colour: "--c6", on: false, scale: 0.1 },
      { key: "ycur", group: "Turning", label: "Turn current", short: "Turn I", unit: "A", digits: 3, colour: "--c5", on: false, scale: 10 },
      { key: "cl", group: "Motors", label: "Left current", short: "Left I", unit: "A", digits: 3, colour: "--c5", on: false, scale: 10 },
      { key: "cr", group: "Motors", label: "Right current", short: "Right I", unit: "A", digits: 3, colour: "--c7", on: false, scale: 10 },
      { key: "ml", group: "Motors", label: "Left measured", short: "Left meas.", unit: "A", digits: 3, colour: "--c8", on: false, scale: 10 },
      { key: "mr", group: "Motors", label: "Right measured", short: "Right meas.", unit: "A", digits: 3, colour: "--c4", on: false, scale: 10 },
    ]),
    imuChart: saved("imuChart", [
      { key: "gx", group: "Gyro", label: "Gyro X", unit: "°/s", whole: 3, digits: 2, colour: "--c5", on: true },
      { key: "gy", group: "Gyro", label: "Gyro Y", unit: "°/s", whole: 3, digits: 2, colour: "--c3", on: false },
      { key: "gz", group: "Gyro", label: "Gyro Z", unit: "°/s", whole: 3, digits: 2, colour: "--c1", on: false },
      { key: "ax", group: "Accelerometer", label: "Accel X", unit: "g", digits: 3, colour: "--c7", on: false, scale: 10 },
      { key: "ay", group: "Accelerometer", label: "Accel Y", unit: "g", digits: 3, colour: "--c8", on: false, scale: 10 },
      { key: "az", group: "Accelerometer", label: "Accel Z", unit: "g", digits: 3, colour: "--c6", on: false, scale: 10 },
      { key: "pitch", group: "Lean", label: "Side lean", unit: "°", whole: 2, digits: 1, colour: "--c2", on: false },
    ]),
    battChart: saved("battChart", [
      { key: "batt", group: "Supply", label: "Average (smoothed)", short: "Average", unit: "V", whole: 2, digits: 2, colour: "--c3", on: true },
      { key: "battL", group: "Supply", label: "Left driver", short: "Left", unit: "V", whole: 2, digits: 2, colour: "--c1", on: false },
      { key: "battR", group: "Supply", label: "Right driver", short: "Right", unit: "V", whole: 2, digits: 2, colour: "--c2", on: false },
    ]),
  });

  let which = $state<Which>((["chart", "imuChart", "battChart"] as Which[]).find((w) => w === storageGet("sbr.chart")) ?? "chart");
  const savedSpan = Number(storageGet("chartSpan"));
  let spanMs = $state(SPANS.some(([ms]) => ms === savedSpan) ? savedSpan : 30e3);
  let held = $state(false);            // the chart stands still
  let cursor = $state<number | null>(null);
  let shadeRec = $state(storageGet("sbr.chartShadeRec") !== "0");
  let picking = $state(false);
  const spanLabel = $derived(SPANS.find(([ms]) => ms === spanMs)?.[1] ?? "");
  const list = $derived(sets[which]);
  const shown = $derived(list.filter((s) => s.on));
  const groups = $derived([...new Set(list.map((s) => s.group ?? ""))]);

  let values = $state<Partial<Record<Key, number>>>({});
  function onread(v: Partial<Record<Key, number>>) { values = v; }
  const fmt = (s: Series) => {
    const v = values[s.key];
    if (v === undefined || !Number.isFinite(v)) return "-";
    return steady(v, s.whole ?? 1, s.digits ?? 1, which !== "battChart");
  };

  function setOn(s: Series, on: boolean) {
    s.on = on;
    storageSet(`series.${which}.${s.key}`, on ? "1" : "0");
  }
  function only(group: string) { for (const s of list) setOn(s, s.group === group); }
  function pickChart(v: Which) {
    which = v;
    storageSet("sbr.chart", v);
    cursor = null;
  }
  function live() { held = false; cursor = null; }
  function hold() { held = true; }

  // ---- Cursor
  let box: HTMLDivElement | undefined = $state();
  let dragging = false;
  const fracAt = (e: PointerEvent) => {
    const b = box!.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - b.left) / b.width));
  };
  function down(e: PointerEvent) {
    if ((e.target as Element).closest("button")) return;
    dragging = true;
    box!.setPointerCapture(e.pointerId);
    held = true;
    cursor = fracAt(e);
  }
  function move(e: PointerEvent) {
    if (dragging) cursor = fracAt(e);
    else if (!held && e.pointerType === "mouse") cursor = fracAt(e);
  }
  function up() { dragging = false; }
  function leave() { if (!held) cursor = null; }
</script>

<Card class="a-chart flexcol">
  {#snippet head()}
    <Seg label="Chart" value={which} onchange={(v) => pickChart(v as Which)}
         options={[{ value: "chart", label: "Balance" }, { value: "imuChart", label: "IMU" }, { value: "battChart", label: "Battery" }]} />
    <span class="spacer"></span>
    <button type="button" class="iconbtn" class:on={picking} title="Series: {shown.length} of {list.length} shown" aria-label="Series"
            onclick={() => (picking = true)}><Icon name="layers" /></button>
    <select class="sel" aria-label="Time span" value={spanMs}
            onchange={(e) => { spanMs = Number(e.currentTarget.value); storageSet("chartSpan", String(spanMs)); }}>
      {#each SPANS as [ms, label] (ms)}<option value={ms}>{label}</option>{/each}
    </select>
    <button type="button" class="iconbtn" class:on={held} title={held ? "Live" : "Hold the chart still"}
            aria-label={held ? "Live" : "Hold the chart"} onclick={() => (held ? live() : hold())}><Icon name={held ? "play" : "pause"} /></button>
  {/snippet}
  <div class="chart" bind:this={box} role="img" aria-label="Chart"
       onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up} onpointerleave={leave}>
    {#key which}
      <Chart series={list} {spanMs} {spanLabel} paused={held} symmetric={which !== "battChart"}
             shadeRun={which === "battChart"} {shadeRec} minRange={which === "battChart" ? 0.2 : 0}
             unit={which === "battChart" ? " V" : ""} digits={which === "battChart" ? 2 : 1} {cursor} {onread} />
    {/key}
    {#if held}
      <button type="button" class="live" onclick={live}><Icon name="play" />Live</button>
    {/if}
  </div>
  <div class="legend">
    {#each shown as s (s.key)}
      <div class="s" title={s.label}><i style:background="var({s.colour})"></i><span class="n">{s.short ?? s.label}</span>
        <span class="v">{fmt(s)} {s.unit ?? ""}</span></div>
    {/each}
  </div>
  {#if picking}
    <Modal title="Series" sub={({ chart: "Balance", imuChart: "IMU", battChart: "Battery" } as const)[which] + " chart"} done onclose={() => (picking = false)}>
    <div class="picker">
      {#each groups as g (g)}
        <h4>{g}</h4>
        {#each list.filter((s) => (s.group ?? "") === g) as s (s.key)}
          <label><input type="checkbox" checked={s.on} onchange={(e) => setOn(s, e.currentTarget.checked)} />
            <i style:background="var({s.colour})"></i>{s.label}<small>{s.unit}</small></label>
        {/each}
      {/each}
      <h4>Marks</h4>
      <label><input type="checkbox" checked={shadeRec}
                    onchange={(e) => { shadeRec = e.currentTarget.checked; storageSet("sbr.chartShadeRec", shadeRec ? "1" : "0"); }} />
        <i class="mark rec"></i>Recording<small>shaded</small></label>
      {#if which === "battChart"}<div class="note"><i class="mark run"></i>Balancing<small>shaded</small></div>{/if}
      {#if groups.length > 1}
        <div class="foot"><button type="button" class="btn sm" onclick={() => only(groups[0])}>{groups[0]} only</button></div>
      {/if}
    </div>
    </Modal>
  {/if}
</Card>

<style>
  /* The chart grows into the height the card is given (Tune: level with the settings) */
  .chart { position: relative; flex: 1 1 auto; min-height: 220px; background: var(--bg); border-radius: var(--r-sm); border: 1px solid var(--line);
    overflow: hidden; touch-action: pan-y; cursor: crosshair; }
  .live { position: absolute; right: 8px; bottom: 8px; z-index: 2; display: inline-flex; align-items: center; gap: 5px; height: 30px;
    padding: 0 12px; border: 0; border-radius: 99px; background: var(--accent); color: var(--on-accent); font-weight: 700; font-size: 13px;
    cursor: pointer; box-shadow: 0 4px 14px var(--shadow); }
  .live :global(svg.i) { width: 14px; height: 14px; }
  .legend { margin-top: 8px; min-width: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: 2px 14px; align-items: center;
    font-size: 12.5px; min-height: 28px; }
  .legend .s { min-height: 26px; }
  .s { display: flex; align-items: center; gap: 7px; min-width: 0; }
  .s .n { color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .s .v { margin-left: auto; font-variant-numeric: tabular-nums; font-weight: 600; white-space: nowrap; }
  .legend i, .picker i { width: 12px; height: 3px; border-radius: 2px; display: inline-block; flex: none; }
  .picker { padding-bottom: 4px; }
  .picker h4 { margin: 8px 2px 4px; font-size: 11px; text-transform: uppercase; letter-spacing: .05em; color: var(--muted); }
  .picker h4:first-child { margin-top: 2px; }
  .picker label, .picker .note { display: flex; align-items: center; gap: 9px; padding: 6px 4px; border-radius: 7px; font-size: 14px; }
  .picker label { cursor: pointer; }
  .picker label:hover { background: var(--surface-2); }
  .picker small { color: var(--muted); margin-left: auto; }
  .picker input { accent-color: var(--accent); width: 18px; height: 18px; margin: 0; }
  .picker i.mark { height: 10px; }
  .mark.rec { background: var(--rec-shade); border: 1px solid var(--bad); }
  .mark.run { background: var(--run-shade); border: 1px solid var(--accent); }
  .foot { display: flex; gap: 8px; border-top: 1px solid var(--line); margin-top: 6px; padding-top: 8px; }
  @media (max-width: 1000px) { .chart { flex: none; height: 220px; min-height: 0; } }
  /* Phone upright: the chart's controls on one line */
  @media (orientation: portrait) and (max-width: 700px) {
    .chart { height: 200px; }
    :global(.a-chart > header) { gap: 6px; flex-wrap: nowrap; }
    :global(.a-chart > header .seg button) { padding: 6px 9px; }
    .sel { width: 68px; padding: 0 6px; }
  }
  @media (orientation: landscape) and (max-height: 600px) { .chart { flex: 1 1 auto; height: auto; min-height: 150px; } }
</style>
