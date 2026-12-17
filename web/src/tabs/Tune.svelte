<!-- Tune tab: live readouts, charts, recording, the IMU's zero and the
     settings. PC: settings on the right; phone: one column. -->
<script lang="ts">
  import { robot, send } from "../lib/robot.svelte";
  import { log, toast } from "../lib/log.svelte";
  import { ask } from "../lib/ask.svelte";
  import { storageGet, storageSet } from "../lib/storage";
  import { batteryClass, batterySource, batteryText, motorsGaveUp, signed } from "../lib/format";
  import Card from "../lib/ui/Card.svelte";
  import Seg from "../lib/ui/Seg.svelte";
  import Stat from "../lib/ui/Stat.svelte";
  import Icon from "../lib/ui/Icon.svelte";
  import ChartCard from "./tune/ChartCard.svelte";
  import SettingsCard from "./tune/SettingsCard.svelte";

  const t = $derived(robot.telemetry);
  const g = $derived(robot.gyro);
  const gaveUp = $derived(motorsGaveUp(t));
  const DRV_LINK: Record<string, string> = { RUN: "RUN", IDLE: "stopped", "START..": "starting", OFFLINE: "offline", FAULT: "FAULT" };
  const drvClass = (link: string, flags: number) =>
    link === "RUN" ? (flags & 8 ? "bad" : "ok") : link === "FAULT" || link === "OFFLINE" ? "bad" : "warn";

  // ---- Record
  const SECS = [5, 10, 20, 30, 60];
  let secs = $state(SECS.includes(Number(storageGet("sbr.recSecs"))) ? Number(storageGet("sbr.recSecs")) : 10);
  let trigger = $state<"balance" | "now">(storageGet("sbr.recTrigger") === "now" ? "now" : "balance");
  const cap = $derived(t?.cap);
  const capBusy = $derived(cap?.state === "armed" || cap?.state === "recording");
  const capSecs = (n: number) => (n / (cap?.hz || 960)).toFixed(1);
  let lastCap = "";
  $effect(() => {
    const s = cap?.state ?? "";
    if (lastCap === "recording" && s === "done") { toast("Recording finished"); log("Recording finished"); }
    lastCap = s;
  });
  function record() {
    if (capBusy) { send({ cmd: "captureCancel" }); log("Recording cancelled"); return; }
    send({ cmd: "capture", seconds: secs, trigger });
    log(`Recording ${secs} s (${trigger === "balance" ? "when it balances" : "now"})`);
  }

  // ---- IMU
  async function zeroImu() {
    if (await ask("Zero the IMU?", "Lay the robot down so it can't rock, with the motors paused, and don't touch it for 3 seconds. The gyro offsets are measured, used at once and saved. Refused if it moves.", "Zero IMU")) {
      send({ cmd: "gyroRezero" });
      log("Zero IMU");
    }
  }
  const dps = (v: number) => `${signed(v, 3)} °/s`;
</script>

<div class="tune">
  <Card class="a-live">
    <div class="stats">
      <Stat k="Tilt" v={t ? signed(t.dev, 2) : "-"} unit="°" title="From the set point" />
      <Stat k="Set point" v={t ? signed(t.sp, 2) : "-"} unit="°" />
      <Stat k="Wheels" v={t ? t.wheel.toFixed(1) : "-"} unit="rad/s" />
      <Stat k="Loop" v={t ? String(t.hz) : "-"} unit="Hz" />
    </div>
    <div class="row chips">
      {#if t}
        {#each t.drv as d, i (i)}
          <span class="chip {drvClass(d.link, d.flags)}" title={d.flags & 8 ? "Motor chip fault" : ""}><span class="dot"></span>{i ? "Right" : "Left"} {DRV_LINK[d.link] ?? d.link}</span>
        {/each}
        <span class="muted small num">{t.ml.toFixed(2)} A · {t.mr.toFixed(2)} A</span>
        <span class="spacer"></span>
        <span class="chip {batteryClass(t)}" title={batterySource(t)}><Icon name={t.battType === 3 ? "plug" : "batt"} />{batteryText(t)}</span>
      {/if}
      {#if gaveUp}
        <button type="button" class="btn sm primary" disabled={!robot.connected}
                onclick={() => { send({ cmd: "motorRetry" }); log("Start motors"); }}><Icon name="power" />Start motors</button>
      {/if}
    </div>
  </Card>

  <ChartCard />

  <Card class="a-rec" title="Record" sub="every cycle, 960 a second"
        help="Tilt, rates, heading, wheels, set points, currents and timing, for the CSV file. To catch a stand-up: lay it down, choose When it balances, press Record, then stand it up. Downloading needs a normal browser, not the Wi-Fi sign-in window.">
    <div class="row">
      <Seg label="Length" value={secs} disabled={capBusy} onchange={(v) => { secs = v; storageSet("sbr.recSecs", String(v)); }}
           options={SECS.map((s) => ({ value: s, label: `${s} s` }))} />
      <Seg label="Start" value={trigger} disabled={capBusy} onchange={(v) => { trigger = v as "balance" | "now"; storageSet("sbr.recTrigger", v); }}
           options={[{ value: "balance", label: "When it balances" }, { value: "now", label: "Now" }]} />
    </div>
    {#if cap?.state === "recording"}
      <div class="bar-track prog"><div class="bar-fill bad" style:width="{(100 * cap.n) / Math.max(1, cap.max)}%"></div></div>
    {/if}
    <div class="row recrow">
      <button type="button" class="btn {capBusy ? 'danger' : 'primary'}" disabled={!robot.connected} onclick={record}>
        <Icon name={capBusy ? "x" : "rec"} />{capBusy ? "Cancel" : "Record"}</button>
      <a class="btn" class:disabled={cap?.state !== "done" || !cap.n} href="/capture.csv" download><Icon name="down" />CSV</a>
      <span class="muted small">
        {#if cap?.state === "armed"}Waiting for it to balance...
        {:else if cap?.state === "recording"}Recording {capSecs(cap.n)} of {capSecs(cap.max)} s
        {:else if cap?.state === "done"}Last: {capSecs(cap.n)} s, {cap.n} rows
        {:else}No recording yet{/if}
      </span>
    </div>
  </Card>

  <Card class="a-imu" title="IMU" sub="gyro offsets in use">
    {#snippet head()}
      <span class="spacer"></span>
      <button type="button" class="btn sm" disabled={!robot.connected || !!g?.busy} onclick={zeroImu}>{g?.busy ? "Keep it still..." : "Zero IMU"}</button>
    {/snippet}
    {#if g}
      <dl class="kv">
        <dt>X</dt><dd>{dps(g.off[0])}</dd><dt>Y</dt><dd>{dps(g.off[1])}</dd><dt>Z</dt><dd>{dps(g.off[2])}</dd>
        <dt>Zeroed</dt><dd>{g.saved ? `yes${g.noise ? `, noise ${g.noise.toFixed(2)} °/s` : ""}` : "never: lay it still and press Zero IMU"}</dd>
      </dl>
    {:else}
      <p class="muted small">No reading yet.</p>
    {/if}
  </Card>

  <SettingsCard />
</div>

<style>
  .tune {
    display: grid; grid-template-columns: minmax(0, 1.25fr) minmax(360px, 1fr); gap: 0 14px; align-items: start;
    grid-template-areas: "live set" "chart set" "rec set" "imu set"; grid-template-rows: auto auto auto 1fr;
    max-width: 1700px; margin: 0 auto;
  }
  .tune :global(.a-live) { grid-area: live; } .tune :global(.a-chart) { grid-area: chart; }
  .tune :global(.a-rec) { grid-area: rec; } .tune :global(.a-imu) { grid-area: imu; } .tune :global(.a-set) { grid-area: set; }
  .stats { grid-template-columns: repeat(4, 1fr); }
  .chips { margin-top: 10px; gap: 6px 8px; }
  .prog { margin-top: 12px; }
  .recrow { margin-top: 12px; }
  @media (max-width: 1000px) {
    .tune { grid-template-columns: minmax(0, 1fr); grid-template-areas: "live" "chart" "set" "rec" "imu"; grid-template-rows: none; }
  }
  @media (orientation: portrait) and (max-width: 700px) {
    .stats { gap: 6px; }
  }
  /* On its side: the chart beside the live readouts */
  @media (orientation: landscape) and (max-height: 600px) {
    .tune { grid-template-columns: minmax(0, 1fr) minmax(0, 1.5fr); grid-template-areas: "live chart" "set set" "rec imu"; }
    .tune :global(.a-live) { align-self: stretch; }
    .stats { grid-template-columns: repeat(2, 1fr); }
  }
  /* Room under the floating save bar */
  .tune { padding-bottom: 60px; }
</style>
