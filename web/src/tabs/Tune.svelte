<!-- Tune tab: live readouts, charts, recording, the IMU's zero and the
     settings. PC: settings on the right; phone: one column. -->
<script lang="ts">
  import { robot, send, setPaused, on, quiet } from "../lib/robot.svelte";
  import { log, toast } from "../lib/log.svelte";
  import { rec, record, SECS, setSecs, setTrigger } from "../lib/record.svelte";
  import { batteryClass, batterySource, batteryText, motorsGaveUp, steady } from "../lib/format";
  import Card from "../lib/ui/Card.svelte";
  import Seg from "../lib/ui/Seg.svelte";
  import Stat from "../lib/ui/Stat.svelte";
  import Icon from "../lib/ui/Icon.svelte";
  import Modal from "../lib/ui/Modal.svelte";
  import * as dw from "../lib/drawings";
  import ChartCard from "./tune/ChartCard.svelte";
  import SettingsCard from "./tune/SettingsCard.svelte";
  import { canChange, canTune, canPause } from "../lib/people.svelte";

  const t = $derived(robot.telemetry);
  const g = $derived(robot.gyro);
  const gaveUp = $derived(motorsGaveUp(t));
  const DRV_LINK: Record<string, string> = { RUN: "RUN", IDLE: "stopped", "START..": "starting", OFFLINE: "offline", FAULT: "FAULT" };
  const drvClass = (link: string, flags: number) =>
    link === "RUN" ? (flags & 8 ? "bad" : "ok") : link === "FAULT" || link === "OFFLINE" ? "bad" : "warn";

  // ---- Record
  const cap = $derived(t?.cap);
  const capBusy = $derived(cap?.state === "armed" || cap?.state === "recording");
  const capSecs = (n: number) => (n / (cap?.hz || 960)).toFixed(1);
  const recPct = $derived(cap?.state === "recording" ? (100 * cap.n) / Math.max(1, cap.max) : 0);
  let recDlg = $state(false);
  let lastCap = "";
  $effect(() => {
    const s = cap?.state ?? "";
    if (lastCap === "recording" && s === "done") { toast("Recording finished"); log("Recording finished"); }
    lastCap = s;
  });

  // ---- IMU: zeroed resting on its ring at 25° (spec §7.1), where it can't rock; lying on its back works too.
  // Live checks first (paused, resting, still: telemetry), a ring that fills over the 3 s, then the offsets
  // before and after, or why not (the robot's notice) with Try again (user, 2026-12-22).
  let zeroDlg = $state(false);
  let zero = $state<"" | "sent" | "busy" | "done" | "failed">("");
  let why = $state("");
  let before = $state<number[]>([]);
  let t0 = 0;
  let prog = $state(0);
  const paused = $derived(!!t && t.state !== "balancing");
  // Still: the gyro under 1 °/s for the last second (the robot refuses over 0.5 °/s of noise per axis)
  let rates: number[] = [];
  $effect(() => {
    if (!t) return;
    rates = [...rates.slice(-9), Math.hypot(t.gx, t.gy, t.gz)];
  });
  const rate = $derived(t ? Math.hypot(t.gx, t.gy, t.gz) : NaN);
  const still = $derived(t ? Math.max(...rates, rate) < 1 : false);
  const lean = $derived(t ? Math.abs(t.tilt) : NaN);
  const resting = $derived(lean >= 15);
  let timer: ReturnType<typeof setInterval> | undefined;
  let off: (() => void) | undefined;
  function openZero() { zero = ""; zeroDlg = true; quiet.prefix = "IMU "; }
  function closeZero() { zeroDlg = false; quiet.prefix = ""; clearInterval(timer); off?.(); }
  function zeroImu() {
    before = g ? [...g.off] : [];
    why = "";
    send({ cmd: "gyroRezero" });
    log("Zero IMU");
    zero = "sent";
    off?.();
    // The robot's answer: done (and saved), or why not
    off = on("notice", (m) => {
      const text = String(m.text);
      if (!text.startsWith("IMU") && zero === "sent") { zero = ""; return; }  // refused ("Pause first")
      if (!text.startsWith("IMU")) return;
      off?.();
      clearInterval(timer);
      if (m.ok) zero = "done";
      else { zero = "failed"; why = text.replace(/^IMU not zeroed: /, "").replace(/^./, (c) => c.toUpperCase()); }
    });
    setTimeout(() => { if (zero === "sent") zero = ""; }, 2000);
  }
  $effect(() => {
    if (g?.busy && zero === "sent") {
      zero = "busy";
      t0 = performance.now();
      prog = 0;
      clearInterval(timer);
      timer = setInterval(() => { prog = Math.min(1, (performance.now() - t0) / 3000); }, 50);
    }
  });
  const fmtOff = (x: number | undefined) => (x === undefined ? "-" : steady(x, 1, 3));
</script>

<div class="tune">
  <Card class="a-live">
    <div class="stats">
      <Stat k="Tilt" v={t ? steady(t.dev, 2, 2) : "-"} unit="°" title="From the set point" />
      <Stat k="Set point" v={t ? steady(t.sp, 2, 2) : "-"} unit="°" />
      <Stat k="Wheels" v={t ? steady(t.wheel, 3, 1) : "-"} unit="rad/s" />
      <Stat k="Loop" v={t ? steady(t.hz, 3, 0, false) : "-"} unit="Hz" />
    </div>
    <div class="row chips">
      {#if t}
        {#each t.drv as d, i (i)}
          <span class="chip {drvClass(d.link, d.flags)}" title={d.flags & 8 ? "Motor chip fault" : ""}><span class="dot"></span>{i ? "Right" : "Left"} {DRV_LINK[d.link] ?? d.link}</span>
        {/each}
        <span class="muted small num">{steady(t.ml, 1, 2)} A · {steady(t.mr, 1, 2)} A</span>
        <span class="spacer"></span>
        <span class="chip {batteryClass(t)}" title={batterySource(t)}><Icon name={t.battType === 3 ? "plug" : "batt"} />{batteryText(t)}</span>
      {/if}
      {#if gaveUp}
        <button type="button" class="btn sm primary" disabled={!robot.connected || !canPause()}
                onclick={() => { send({ cmd: "motorRetry" }); log("Start motors"); }}><Icon name="power" />Start motors</button>
      {/if}
    </div>
  </Card>

  <ChartCard />

  <Card class="a-rec flexcol" title="Record" view={!canTune()}
        help="Tilt, rates, heading, wheels, set points, currents and timing, for the CSV file. Downloading needs a normal browser, not the Wi-Fi sign-in window.">
    <div class="recmain">
      <button type="button" class="recbtn" class:busy={capBusy} disabled={!robot.connected || !canTune()} onclick={record}
              title={capBusy ? "Cancel the recording" : "Record"} aria-label={capBusy ? "Cancel the recording" : "Record"}>
        <svg viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="16.5" pathLength="100" style:stroke-dasharray="{recPct} 100" /></svg><i></i></button>
      <div class="rectext">
        <div class="st">
          {#if cap?.state === "armed"}Waiting for it to balance...
          {:else if cap?.state === "recording"}Recording {capSecs(cap.n)} of {capSecs(cap.max)} s
          {:else}Ready{/if}
        </div>
        <button type="button" class="pill" disabled={capBusy || !canTune()} onclick={() => (recDlg = true)} title="Length and start">
          <Icon name="gear" /><span>{rec.secs} s · {rec.trigger === "balance" ? "when it balances" : "now"}</span></button>
      </div>
    </div>
    <div class="cardfoot">
      <span>{cap?.state === "done" && cap.n ? `Last: ${capSecs(cap.n)} s · ${cap.n.toLocaleString("en")} rows` : "No recording yet"}</span>
      <span class="spacer"></span>
      <a class="btn sm view" class:disabled={cap?.state !== "done" || !cap.n} href="/capture.csv" download><Icon name="down" />CSV</a>
    </div>
  </Card>

  <Card class="a-imu flexcol" title="IMU" view={!canChange()}>
    {#snippet head()}
      <span class="spacer"></span>
      <button type="button" class="btn sm" disabled={!robot.connected || !canChange()} onclick={openZero}>Zero...</button>
    {/snippet}
    <div class="imu">
      {@html dw.axes()}
      <div class="offs">
        {#each [["X", "roll"], ["Y", "tilt"], ["Z", "turn"]] as [ax, nm], k (ax)}
          <div class="off"><span class="ax">{ax}</span><span class="nm">{nm}</span><b>{g ? steady(g.off[k], 1, 3) : "-"} <small>°/s</small></b></div>
        {/each}
      </div>
    </div>
    <div class="cardfoot">
      {#if g?.saved}<span class="tick">✓</span><span>Zeroed{g.noise ? ` · noise ${g.noise.toFixed(2)} °/s` : ""}</span>
      {:else if g}<span>Never zeroed</span>
      {:else}<span>No reading yet</span>{/if}
    </div>
  </Card>

  {#if recDlg}
    <Modal title="Recording" done onclose={() => (recDlg = false)}>
      <h4 class="dh">Length</h4>
      <Seg label="Length" value={rec.secs} onchange={setSecs}
           options={SECS.map((s) => ({ value: s, label: `${s} s` }))} />
      <h4 class="dh">Start</h4>
      <div class="opt2">
        <button type="button" class="optc" class:on={rec.trigger === "balance"} onclick={() => setTrigger("balance")}>
          {@html dw.recBal(rec.secs)}<b>When it balances</b><span>Catches the stand-up.</span></button>
        <button type="button" class="optc" class:on={rec.trigger === "now"} onclick={() => setTrigger("now")}>
          {@html dw.recNow(rec.secs)}<b>Now</b></button>
      </div>
    </Modal>
  {/if}

  {#if zeroDlg}
    <Modal title="Zero the IMU" onclose={closeZero} actions={zero === "busy" || zero === "sent" ? undefined : zeroActions}>
      <div class="zgrid">
        {@html dw.rest(zero === "busy" ? { prog, text: `${Math.max(0, 3 - prog * 3).toFixed(1)} s` }
          : zero === "done" ? { prog: 1, text: "Done" } : zero === "failed" ? { prog, text: "Failed", bad: true } : {})}
        <div class="zbody">
          {#if zero === "busy" || zero === "sent"}
            <p class="lead center zrun">Keep it still...</p>
          {:else if zero === "done"}
            <p class="lead center"><b class="ok-t">✓ Zeroed and saved</b></p>
            <table class="ztab">
              <thead><tr><th></th><th>Before</th><th>After</th></tr></thead>
              <tbody>
                {#each [["X", "roll"], ["Y", "tilt"], ["Z", "turn"]] as [ax, nm], k (ax)}
                  <tr><th><span class="ax">{ax}</span>{nm}</th><td>{fmtOff(before[k])}</td><td><b>{fmtOff(g?.off[k])}</b></td></tr>
                {/each}
              </tbody>
            </table>
            <p class="fine center">Gyro offsets in °/s.{g?.noise ? ` Noise ${g.noise.toFixed(2)} °/s.` : ""}</p>
          {:else if zero === "failed"}
            <div class="callout bad">Not zeroed: {why}</div>
          {:else}
            <div class="zcks">
              <div class="zck" class:ok={paused}><span class="zi">{paused ? "✓" : ""}</span><span class="zt">Motors paused</span>
                {#if !paused}<button type="button" class="btn danger sm" onclick={() => setPaused(true)}><Icon name="pause" />Pause</button>{/if}</div>
              <div class="zck" class:ok={resting}><span class="zi">{resting ? "✓" : ""}</span>
                <span class="zt">{!t ? "No reading yet" : resting ? `Resting on its ring at ${lean.toFixed(0)}°` : "Upright: let it rest on its ring"}</span></div>
              <div class="zck" class:ok={still}><span class="zi">{still ? "✓" : ""}</span>
                <span class="zt">{!t ? "-" : still ? `Still: ${rate.toFixed(1)} °/s` : `Moving: ${rate.toFixed(1)} °/s`}</span></div>
            </div>
            <p class="fine">Then don't touch it for 3 seconds.</p>
          {/if}
        </div>
      </div>
    </Modal>
  {/if}

  {#snippet zeroActions()}
    {#if zero === "done"}
      <button type="button" class="btn primary" onclick={closeZero}>Done</button>
    {:else if zero === "failed"}
      <button type="button" class="btn ghost" onclick={closeZero}>Cancel</button>
      <button type="button" class="btn primary" onclick={() => (zero = "")}>Try again</button>
    {:else if zero === ""}
      <button type="button" class="btn ghost" onclick={closeZero}>Cancel</button>
      <button type="button" class="btn primary" disabled={!robot.connected || !paused} onclick={zeroImu}>Zero IMU</button>
    {/if}
  {/snippet}

  <SettingsCard />
</div>

<style>
  /* PC: Record and IMU side by side under the chart, the settings on the
     right. align-items: stretch makes cards side by side end level; the
     chart's row (1fr) takes up any difference and the chart grows into it. */
  .tune {
    display: grid; grid-template-columns: minmax(0, .625fr) minmax(0, .625fr) minmax(360px, 1fr); gap: 0 14px; align-items: stretch;
    grid-template-areas: "live live set" "chart chart set" "rec imu set"; grid-template-rows: auto 1fr auto;
    max-width: 1700px; margin: 0 auto;
  }
  .tune :global(.a-live) { grid-area: live; } .tune :global(.a-chart) { grid-area: chart; }
  .tune :global(.a-rec) { grid-area: rec; } .tune :global(.a-imu) { grid-area: imu; } .tune :global(.a-set) { grid-area: set; }
  .stats { grid-template-columns: repeat(4, auto); }  /* the wheels' speed is the longest */
  .chips { margin-top: 10px; gap: 6px 8px; }

  /* Record: a round button with the recording's progress around it */
  .recmain { display: flex; align-items: center; gap: 14px; margin-bottom: 12px; }
  .recbtn {
    width: 64px; height: 64px; border-radius: 50%; border: 3px solid var(--line-2); background: var(--surface-2); display: grid;
    place-items: center; cursor: pointer; flex: none; position: relative; padding: 0;
  }
  .recbtn:hover:not(:disabled) { border-color: var(--muted); }
  .recbtn:disabled { opacity: .45; cursor: default; }
  .recbtn i { width: 26px; height: 26px; border-radius: 50%; background: var(--bad); transition: all .2s; }
  .recbtn.busy i { border-radius: 5px; width: 20px; height: 20px; }
  .recbtn svg { position: absolute; inset: -3px; width: calc(100% + 6px); height: calc(100% + 6px); transform: rotate(-90deg); }
  .recbtn svg circle { fill: none; stroke: var(--bad); stroke-width: 3; transition: stroke-dasharray .1s linear; }
  .rectext { flex: 1; min-width: 0; }
  .st { font-size: 16px; font-weight: 650; }
  .pill {
    display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 12px; border-radius: 99px; border: 1px solid var(--line-2);
    background: var(--surface-2); color: var(--text); font-size: 13px; font-weight: 600; cursor: pointer; margin-top: 6px; max-width: 100%;
  }
  .pill:hover:not(:disabled) { border-color: var(--accent); }
  .pill:disabled { opacity: .5; cursor: default; }
  .pill :global(svg.i) { width: 15px; height: 15px; }
  .pill span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .dh { margin: 14px 0 6px; font-size: 13px; color: var(--muted); }
  .dh:first-child { margin-top: 4px; }
  .opt2 { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  .optc {
    border: 1px solid var(--line); border-radius: 10px; background: var(--surface-2); padding: 8px; text-align: left; cursor: pointer;
    color: var(--text);
  }
  .optc.on { border-color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent); }
  .optc :global(svg) { width: 100%; height: auto; background: var(--bg); border-radius: 6px; margin-bottom: 6px; }
  .optc b { display: block; font-size: 14px; } .optc span { font-size: 12px; color: var(--muted); }

  /* IMU: the axes and the offsets in use */
  .imu { display: flex; gap: 12px; align-items: center; margin-bottom: 12px; }
  .imu :global(svg.dw) { width: 92px; height: 80px; flex: none; background: var(--bg); border: 1px solid var(--line); border-radius: 10px; }
  .offs { flex: 1; display: grid; gap: 5px; min-width: 0; max-width: 240px; }
  .off { display: grid; grid-template-columns: 16px 1fr auto; align-items: baseline; gap: 8px; font-size: 13.5px; }
  .off .ax { font-weight: 700; color: var(--accent); }
  .off .nm { color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .off b { font-variant-numeric: tabular-nums; font-weight: 650; white-space: nowrap; }
  .off b small { color: var(--muted); font-weight: 500; font-size: 11.5px; }
  .center { text-align: center; }
  /* Zero the IMU: live checks, the ring that fills over the 3 s, offsets before and after */
  .zgrid :global(.zarc) { stroke-width: 3.5; transition: stroke-dasharray .05s linear; }
  .zcks { display: grid; gap: 2px; margin: 2px 0 4px; }
  .zck { display: flex; align-items: center; gap: 10px; min-height: 40px; font-size: 14px; color: var(--muted); }
  .zck.ok { color: var(--text); }
  .zi { width: 22px; height: 22px; border-radius: 50%; display: grid; place-items: center; flex: none; font-size: 13px; font-weight: 700;
    border: 2px solid var(--warn); }
  .zck.ok .zi { border-color: var(--ok); background: var(--ok); color: var(--bg); }
  .zt { flex: 1; font-variant-numeric: tabular-nums; }
  .zrun { margin: 10px 0; }
  .ztab { width: 100%; max-width: 320px; margin: 6px auto 0; border-collapse: collapse; font-size: 14px; font-variant-numeric: tabular-nums; }
  .ztab th, .ztab td { padding: 6px 8px; border-top: 1px solid var(--line); text-align: right; }
  .ztab thead th { border-top: 0; color: var(--muted); font-size: 12px; font-weight: 600; }
  .ztab tbody th { text-align: left; font-weight: 500; color: var(--muted); }
  .ztab .ax { display: inline-block; width: 16px; color: var(--accent); font-weight: 700; }
  .callout.bad { border-color: var(--bad); color: var(--bad); background: color-mix(in srgb, var(--bad) 10%, transparent); margin: 6px 0 0; }
  /* A phone on its side, a Retroid: the drawing beside the checks, so nothing needs scrolling */
  @media (max-height: 600px) and (orientation: landscape) {
    :global(.box:has(.zgrid)) { max-width: 700px !important; }
    .zgrid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 18px; align-items: center; }
    .zgrid :global(.bigd) { margin: 0; }
  }

  @media (max-width: 1000px) {
    .tune { grid-template-columns: minmax(0, 1fr); grid-template-areas: "live" "chart" "set" "rec" "imu"; grid-template-rows: none; }
  }
  @media (orientation: portrait) and (max-width: 700px) {
    .stats { gap: 6px; }
  }
  /* On its side: as on a PC, the settings on the right; Record and IMU one
     above the other (side by side they are too narrow). With the controls
     pinned, one column (app.css). */
  @media (orientation: landscape) and (max-height: 600px) {
    .tune { grid-template-columns: minmax(0, 1fr) minmax(340px, 1fr); grid-template-areas: "live set" "chart set" "rec set" "imu set";
      grid-template-rows: auto 1fr auto auto; }
  }
  /* Room under the floating save bar */
  .tune { padding-bottom: 60px; }
</style>
