<!-- Updates tab: this robot's firmware (over Wi-Fi) and the motor drivers'
     (over CAN, through the robot). Laid out like the Drivers tab: boards as
     rows, checks with ticks, the buttons at the foot of each card. -->
<script lang="ts">
  import { robot } from "../lib/robot.svelte";
  import { toast } from "../lib/log.svelte";
  import { ota, STEPS, chooseFirmware, cancelFirmware, checks, install, compareVersions } from "../lib/ota.svelte";
  import { drv, fw, SIDES, readImage, imageProblem, updateFirmware, leaveBootloader, targets, type DriverImage, type Target } from "../lib/drivers.svelte";
  import Card from "../lib/ui/Card.svelte";
  import Seg from "../lib/ui/Seg.svelte";
  import Drop from "../lib/ui/Drop.svelte";
  import Icon from "../lib/ui/Icon.svelte";
  import { canChange } from "../lib/people.svelte";

  const info = $derived(robot.info);
  const mb = (b: number) => (b / 1048576).toFixed(2);

  // ---- Robot firmware
  const list = $derived(ota.phase === "file" ? checks() : []);
  const blocked = $derived(list.some((c) => c.hard && !c.ok));
  const cmp = $derived(ota.image && info?.fw ? compareVersions(ota.image.version, info.fw) : 1);
  const STEP_TEXT: Record<string, [string, string]> = {
    send: ["Sending", ""],
    restart: ["Restarting", "The robot starts the new firmware"],
    reconnect: ["Reconnecting", "Join the robot's Wi-Fi again if the phone left it"],
    check: ["Checking", "The robot reports its version"],
  };
  const stepIndex = $derived(STEPS.indexOf(ota.step));
  let clock = $state(Date.now());
  $effect(() => {
    if (ota.phase !== "run") return;
    const id = setInterval(() => (clock = Date.now()), 500);
    return () => clearInterval(id);
  });
  const sendText = $derived.by(() => {
    const img = ota.image;
    if (!img) return "";
    const pct = Math.round((100 * ota.sent) / img.size);
    if (ota.sent >= img.size) return "Sent";
    const left = ota.rate > 0 ? Math.ceil((img.size - ota.sent) / ota.rate) : 0;
    return `${pct}% · ${mb(ota.sent)} of ${mb(img.size)} MB` + (ota.rate > 0 ? ` · ${Math.round(ota.rate / 1024)} kB/s · ${left} s left` : "");
  });
  const waited = $derived(Math.max(0, Math.round((clock - ota.stepSince) / 1000)));

  // ---- Driver firmware
  let image = $state<DriverImage | null>(null);
  let imageBad = $state("");
  let fwTarget = $state<Target>("both");
  const TARGETS: { value: Target; label: string }[] = [{ value: "both", label: "Both" }, { value: 0, label: "Left" }, { value: 1, label: "Right" }];
  async function chooseImage(f: File) {
    const r = await readImage(f);
    image = typeof r === "string" ? null : r;
    imageBad = typeof r === "string" ? r : "";
    if (imageBad) toast(imageBad, false);
  }
  const boards = $derived(targets(fwTarget));
  // Not while an update runs: the board being updated is in its bootloader then.
  const problems = $derived(image && !drv.busy
    ? boards.map((i) => { const why = imageProblem(image!, i); return why && `${SIDES[i]} board: ${why}`; }).filter(Boolean) : []);
  const inBootloader = $derived(robot.drivers?.drv.map((d, i) => (d.inbl ? i : -1)).filter((i) => i >= 0) ?? []);
  const balancing = $derived(robot.telemetry?.state === "balancing");
  const own = $derived(canChange());
</script>

<div class="grid2 updates">
  <Card title="Robot firmware" class="flexcol" lock="Pause to update." view={!own}
        help="Choose .pio/build/s31zero/firmware.bin from the firmware build (not firmware.factory.bin). Settings are kept. If the new firmware doesn't run for 10 seconds, the robot goes back to this one by itself.">
    <div class="ver">
      <span class="big">{info?.fw ?? (ota.phase === "run" ? ota.from : "-")}</span>
      <span class="muted">{info ? `running · ${info.build}` : ota.phase === "run" ? "restarting" : "not connected"}</span>
    </div>

    {#if ota.phase === "idle"}
      <Drop label="Choose firmware.bin" hint="or drop it here" accept=".bin" onfile={chooseFirmware} disabled={!own} />
    {:else if ota.phase === "file"}
      {#if ota.image}
        <div class="arrow"><span class="from">{info?.fw ?? "?"}</span><span>→</span><span class="to">{ota.image.version}</span>
          {#if cmp === 0}<span class="chip warn">same version</span>{:else if cmp < 0}<span class="chip warn">older</span>{/if}</div>
        <div class="muted small">{ota.image.file.name} · {mb(ota.image.size)} MB{ota.image.built ? ` · built ${ota.image.built}` : ""}</div>
      {/if}
      <ul class="ticks">
        {#each list as c (c.text)}
          <li><span class={c.ok ? "y" : c.hard ? "n" : "w"}>{c.ok ? "✓" : c.hard ? "✕" : "!"}</span>{c.text}</li>
        {/each}
      </ul>
      <div class="row">
        <button type="button" class="btn primary" disabled={blocked || !robot.connected || !own} onclick={install}>
          <Icon name="updates" />{cmp === 0 ? "Reinstall" : "Install"} {ota.image?.version ?? ""}</button>
        <button type="button" class="btn ghost" onclick={cancelFirmware}>Cancel</button>
      </div>
    {:else if ota.phase === "run"}
      <ol class="steps">
        {#each STEPS as s, i (s)}
          <li class:now={i === stepIndex} class:done={i < stepIndex}>
            <span class="n">{#if i < stepIndex}<Icon name="check" />{:else}{i + 1}{/if}</span>
            <div>{STEP_TEXT[s][0]}
              <div class="sub">
                {#if s === "send"}{i === stepIndex || i < stepIndex ? sendText : ""}
                {:else if s === "reconnect" && i === stepIndex && waited > 8}{STEP_TEXT[s][1]} · {waited} s
                {:else}{STEP_TEXT[s][1]}{/if}
              </div>
              {#if s === "send" && i === stepIndex && ota.image}
                <div class="bar-track"><div class="bar-fill" style:width="{(100 * ota.sent) / ota.image.size}%"></div></div>
              {/if}
            </div>
          </li>
        {/each}
      </ol>
      <p class="muted small">Keep the power on and this page open.</p>
    {:else if ota.phase === "done"}
      <div class="done">
        <div class="tick"><Icon name="check" /></div>
        <div class="title">Updated to {info?.fw}</div>
        <div class="muted small">Took {ota.took} s. Settings kept.</div>
        <div class="row center">
          <button type="button" class="btn primary" onclick={() => location.reload()}><Icon name="refresh" />Load its new page</button>
          <button type="button" class="btn ghost" onclick={cancelFirmware}>Done</button>
        </div>
      </div>
    {:else}
      <div class="callout bad">{ota.error}</div>
      <div class="row"><button type="button" class="btn" onclick={cancelFirmware}>Start again</button></div>
    {/if}
  </Card>

  <Card title="Motor driver firmware" class="flexcol" lock="Pause to update." view={!own}
        help="The update image from the BLDC-Driver build, like minifoc_mk2-1.13.0.bin (not firmware.bin or the -full one). About 15 s per board. A board that stops halfway waits in its bootloader: update it again.">
    {#if robot.drivers}
      <div class="lst">
        {#each robot.drivers.drv as d, i (i)}
          {@const r = fw.rows[i]}
          <div class="li">
            <span class="ic"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M9 1.5v2.5M15 1.5v2.5M9 20v2.5M15 20v2.5M1.5 9h2.5M1.5 15h2.5M20 9h2.5M20 15h2.5" /></svg></span>
            <span class="tx"><div class="tt">{SIDES[i]} · node {d.node}</div>
              {#if d.name}<div class="ts">{d.name}{d.rev ? ` rev ${d.rev}` : ""}</div>{/if}
              {#if r.state}
                <div class="bar-track prog"><div class="bar-fill {r.state === 'ok' ? 'ok' : r.state === 'fail' ? 'bad' : ''}" style:width="{r.pct}%"></div></div>
                <div class="small {r.state === 'fail' ? 'bad-t' : r.state === 'ok' ? 'ok-t' : 'muted'}">{r.state === "wait" ? "Waiting" : r.text}{r.state === "ok" ? " ✓" : ""}</div>
              {/if}
            </span>
            <span class="chip {d.inbl ? 'warn' : ''}">{d.inbl ? "bootloader" : d.proto ? d.fw : "-"}</span>
          </div>
        {/each}
      </div>
    {:else}
      <p class="muted small">Waiting for the boards' details...</p>
    {/if}
    <div class="gap"></div>
    <Drop compact label={image ? `${image.file.name}` : "Choose a driver image"} hint={image ? `version ${image.version}` : "minifoc_mk2-x.y.z.bin"}
          accept=".bin" onfile={chooseImage} disabled={!!drv.busy || !own} />
    {#if problems.length}<div class="callout bad gap">{problems.join(". ")}.</div>{/if}
    <div class="cardfoot foot">
      <Seg label="Boards" value={fwTarget} onchange={(v) => (fwTarget = v)} disabled={!!drv.busy} options={TARGETS} />
      <span class="spacer"></span>
      <button type="button" class="btn primary" disabled={!image || !!problems.length || !!drv.busy || balancing || !robot.connected || !own}
              title={balancing ? "Pause first" : ""} onclick={() => image && updateFirmware(image, boards)}>
        {image ? `Update to ${image.version}` : "Update"}</button>
    </div>
    {#if inBootloader.length}
      <div class="row gap"><span class="muted small grow">{inBootloader.map((i) => SIDES[i]).join(" and ")} waiting in the bootloader.</span>
        <button type="button" class="btn sm ghost" onclick={() => leaveBootloader(inBootloader)}>Leave bootloader</button></div>
    {/if}
  </Card>
</div>

<style>
  .updates { max-width: 1300px; margin: 0 auto; }
  .ver { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; }
  .ver .big { font-size: 34px; font-weight: 750; letter-spacing: -.02em; }
  .arrow { display: flex; align-items: center; gap: 12px; font-size: 22px; font-weight: 700; margin: 14px 0 2px; flex-wrap: wrap; }
  .arrow .from { color: var(--muted); } .arrow .to { color: var(--accent); }
  .arrow .chip { font-size: 12px; }
  .ticks .n {
    width: 22px; height: 22px; border-radius: 50%; display: grid; place-items: center; font-size: 12px; font-weight: 800; flex: none;
    background: color-mix(in srgb, var(--bad) 18%, transparent); color: var(--bad);
  }
  .steps { list-style: none; margin: 16px 0 10px; padding: 0; display: grid; gap: 12px; }
  .steps li { display: grid; grid-template-columns: 30px 1fr; gap: 10px; align-items: center; color: var(--muted); }
  .steps .n {
    width: 30px; height: 30px; border-radius: 50%; border: 2px solid var(--line-2); display: grid; place-items: center;
    font-weight: 700; font-size: 13px;
  }
  .steps .n :global(svg.i) { width: 16px; height: 16px; stroke-width: 3; }
  .steps li.now { color: var(--text); }
  .steps li.now .n { border-color: var(--accent); color: var(--accent); animation: pulse 1.4s ease-in-out infinite; }
  .steps li.done .n { border-color: var(--ok); background: var(--ok); color: var(--on-ok); }
  .steps .sub { font-size: 13px; color: var(--muted); font-variant-numeric: tabular-nums; }
  .steps .bar-track { margin-top: 6px; }
  @keyframes pulse { 50% { box-shadow: 0 0 0 5px color-mix(in srgb, var(--accent) 18%, transparent); } }
  .done { text-align: center; padding: 18px 0 6px; }
  .tick { width: 64px; height: 64px; border-radius: 50%; background: var(--ok); color: var(--on-ok); display: grid; place-items: center; margin: 0 auto 10px; }
  .tick :global(svg.i) { width: 34px; height: 34px; stroke-width: 3; }
  .title { font-size: 20px; font-weight: 700; }
  .center { justify-content: center; margin-top: 14px; }
  .prog { margin: 6px 0 4px; }
  /* The buttons at the foot, level with the other card's */
  .foot { border-top: 0; font-size: 15px; color: var(--text); }
  .gap { margin-top: 12px; }
  .grow { flex: 1; }
</style>
