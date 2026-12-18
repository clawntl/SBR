<!-- Drive tab: driving by touch or gamepad, the robot's tilt, speed and turn,
     and a big Pause. Phone upright: one screen, no scrolling. On its side
     (phone, Retroid): thumbs at the two ends, everything else between them.
     A gamepad drives on every tab; here it shows what it is doing. -->
<script lang="ts">
  import { robot, send, setPaused } from "../lib/robot.svelte";
  import { log } from "../lib/log.svelte";
  import { storageGet, storageSet } from "../lib/storage";
  import { motorsGaveUp, signed, WHEEL_RADIUS_M } from "../lib/format";
  import {
    drive, type Layout, type TrackName,
    stickSet, stickRelease, trackSet, trackRelease, trackHeld, releaseAll,
    setLayout, setSide, setDock, stickAt, trackAt,
  } from "../lib/drive.svelte";
  import { choosePad, openPadDialog, refreshPads } from "../lib/pad/input.svelte";
  import { padSummary } from "../lib/pad/binds.svelte";
  import Card from "../lib/ui/Card.svelte";
  import Seg from "../lib/ui/Seg.svelte";
  import Stat from "../lib/ui/Stat.svelte";
  import Icon from "../lib/ui/Icon.svelte";
  import DriveSettings from "./drive/DriveSettings.svelte";

  const t = $derived(robot.telemetry);
  const oneStick = $derived(drive.layout === "stick");
  let settingsOpen = $state(false);
  const gaveUp = $derived(motorsGaveUp(t));

  // Never leave the robot driving when the tab goes away (a gamepad goes on).
  $effect(() => () => releaseAll());

  // Speed: m/s, and km/h or mph under it (tap to switch).
  let mph = $state(storageGet("sbr.speedUnit") === "mph");
  const speed = $derived(t ? t.wheel * WHEEL_RADIUS_M : NaN);
  function switchUnit() { mph = !mph; storageSet("sbr.speedUnit", mph ? "mph" : "kmh"); }

  function bigButton() {
    if (gaveUp) { send({ cmd: "motorRetry" }); log("Start motors"); }
    else setPaused(!(t?.paused ?? true));
  }

  const LAYOUT_OPTS: { value: Layout; label: string; title: string }[] = [
    { value: "stick", label: "Stick", title: "One stick: up/down moves, left/right turns. Gamepad: left stick." },
    { value: "split", label: "Move+Turn", title: "Two sliders: left moves, right turns. Gamepad: left stick moves, right stick turns." },
    { value: "tank", label: "Tank", title: "One slider per wheel. Gamepad: left and right stick up/down." },
  ];
  const segValue = $derived<Layout>(drive.layout);
  function pickLayout(v: Layout) { setLayout(v); }

  // ---- Touch stick
  let pad: HTMLDivElement | undefined = $state();
  const stickPos = (e: PointerEvent) => stickAt(pad!, e);
  function stickDown(e: PointerEvent) {
    if (!robot.connected) return;
    pad!.setPointerCapture(e.pointerId);
    const p = stickPos(e);
    stickSet(p.x, p.y);
  }
  function stickMove(e: PointerEvent) {
    if (!drive.stickHeld) return;
    const p = stickPos(e);
    stickSet(p.x, p.y);
  }
  const clamp1 = (v: number) => Math.max(-1, Math.min(1, v));

  // ---- Spring-back sliders
  const trackValue = (e: PointerEvent, across: boolean) => trackAt(e.currentTarget as HTMLElement, e, across);
  function trackDown(e: PointerEvent, name: TrackName, across: boolean) {
    if (!robot.connected) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    trackSet(name, trackValue(e, across));
  }
  function trackMove(e: PointerEvent, name: TrackName, across: boolean) {
    if (trackHeld(name)) trackSet(name, trackValue(e, across));
  }

  // What the gamepad's sticks are doing, for its card.
  const axes = $derived(
    oneStick ? [[drive.x, drive.y]]
    : drive.layout === "split" ? [[0, drive.tracks.move], [drive.tracks.turn, 0]]
    : [[0, drive.tracks.left], [0, drive.tracks.right]]);
</script>

{#snippet track(name: TrackName, across: boolean, label: string, end: string)}
  {@const v = drive.tracks[name]}
  <div class="slider-wrap {end}">
    <div class="slider" class:across role="slider" aria-label={label} aria-valuenow={v} aria-valuemin={-1} aria-valuemax={1}
         tabindex="-1"
         onpointerdown={(e) => trackDown(e, name, across)} onpointermove={(e) => trackMove(e, name, across)}
         onpointerup={() => trackRelease(name)} onpointercancel={() => trackRelease(name)}
         onlostpointercapture={() => trackRelease(name)}>
      <div class="nub" style:left={across ? `${50 + v * 35}%` : null} style:top={across ? null : `${50 - v * 37}%`}></div>
    </div>
  </div>
{/snippet}

<div class="drive" class:pad={drive.padActive} class:left={drive.side === "left"} class:one={oneStick}>
  <div class="stage">
    {#if drive.padActive}
      <div class="padcard">
        <div class="row"><b class="padname">{drive.padName}</b><span class="spacer"></span>
          <span class="chip ok"><span class="dot"></span>Driving</span></div>
        <div class="axes">
          {#each axes as [ax, ay], i (i)}
            <div class="axis"><i style:left="{50 + clamp1(ax) * 38}%" style:top="{50 - clamp1(ay) * 38}%"></i></div>
          {/each}
          <div class="muted small num">{drive.padReadout}<br><br>{padSummary()}</div>
        </div>
        <div class="row"><button type="button" class="btn" onclick={() => choosePad(-1)}>Use touch instead</button>
          <button type="button" class="btn" onclick={openPadDialog}><Icon name="gamepad" />Buttons</button></div>
      </div>
    {:else if oneStick}
      <div class="stick" class:off={!robot.connected} bind:this={pad} role="slider" tabindex="-1"
           aria-label="Joystick" aria-valuenow={drive.y}
           onpointerdown={stickDown} onpointermove={stickMove} onpointerup={stickRelease}
           onpointercancel={stickRelease} onlostpointercapture={stickRelease}>
        <div class="nub" style:left="{50 + clamp1(drive.x) * 50}%" style:top="{50 - clamp1(drive.y) * 50}%"></div>
      </div>
    {:else if drive.layout === "split"}
      {@render track("move", false, "Move", "ls")}{@render track("turn", true, "Turn", "rs")}
    {:else}
      {@render track("left", false, "Left wheel", "ls")}{@render track("right", false, "Right wheel", "rs")}
    {/if}
  </div>

  <div class="side">
    <div class="stats">
      <Stat k="Tilt" v={t ? signed(t.dev, 1) : "-"} unit="°" />
      <Stat k="Speed" v={t ? speed.toFixed(2) : "-"} unit="m/s" onclick={switchUnit}
            title="Tap to show {mph ? 'km/h' : 'mph'}">
        {#snippet below()}<div class="below">{t ? (mph ? (speed * 2.23694).toFixed(1) + " mph" : (speed * 3.6).toFixed(1) + " km/h") : ""}</div>{/snippet}
      </Stat>
      <Stat k="Turn" v={t ? Math.round(t.yaw).toString() : "-"} unit="°/s" />
    </div>
    <div class="controls">
      <Seg label="Layout" options={LAYOUT_OPTS} value={segValue} onchange={pickLayout} />
      <span class="spacer"></span>
      <button type="button" class="iconbtn sidebtn" title="Stick to the other end" aria-label="Stick to the other end"
              onclick={() => setSide(drive.side === "left" ? "right" : "left")}><Icon name="swap" /></button>
      <button type="button" class="iconbtn pinbtn" class:on={drive.docked} title="Keep the controls on every tab"
              aria-label="Keep the controls on every tab" aria-pressed={drive.docked} onclick={() => setDock(!drive.docked)}><Icon name="pin" /></button>
      <button type="button" class="iconbtn" title="Drive settings" aria-label="Drive settings"
              onclick={() => (settingsOpen = true)}><Icon name="gear" /></button>
    </div>
    <div class="pausebig">
      <button type="button" class="btn big {gaveUp ? 'primary' : t?.paused ?? true ? 'primary' : 'danger'}"
              disabled={!robot.connected || !t} onclick={bigButton}>
        <Icon name={gaveUp ? "power" : t?.paused ?? true ? "play" : "pause"} />
        {gaveUp ? "Start motors" : t?.paused ?? true ? "Resume" : "Pause"}</button>
    </div>
    <Card class="gp" title="Controller"
          help="Drives with the layout chosen above, on every tab. Face buttons pause and Start resumes, unless you change them in Buttons. A handheld's own controls count: press a button once to wake them. Not in the Wi-Fi sign-in window: open the address in your browser.">
      <div class="row">
        <select class="sel grow" aria-label="Controller" value={drive.padIndex} onchange={(e) => choosePad(Number(e.currentTarget.value))}>
          <option value={-1}>Touch only</option>
          {#each drive.pads as p (p.index)}<option value={p.index}>{p.index}: {p.id}</option>{/each}
        </select>
        <button type="button" class="btn" onclick={refreshPads}>Rescan</button>
        <button type="button" class="iconbtn" title="Buttons and deadzones" aria-label="Buttons and deadzones" disabled={!drive.padActive}
                onclick={openPadDialog}><Icon name="gamepad" /></button>
      </div>
      <p class="muted small note">{drive.padNote}</p>
    </Card>
  </div>
</div>

{#if settingsOpen}<DriveSettings onclose={() => (settingsOpen = false)} />{/if}

<style>
  .drive { display: grid; grid-template-columns: minmax(0, 1fr) minmax(300px, 400px); gap: 20px; align-items: start; max-width: 1100px; margin: 0 auto; }
  .drive :global(button), .stage { -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; }
  .side { display: flex; flex-direction: column; gap: 12px; }
  .stats { grid-template-columns: repeat(3, 1fr); }
  .below { color: var(--muted); font-size: 12px; font-variant-numeric: tabular-nums; }
  .stage { display: flex; justify-content: center; gap: 28px; align-items: center; padding: 8px 0; min-width: 0; }
  .controls { display: flex; gap: 8px; align-items: center; }
  .sidebtn, .pinbtn { display: none; }
  .grow { flex: 1; }
  .note { margin: 8px 0 0; }

  .stick {
    position: relative; width: min(100%, 440px); aspect-ratio: 1; border-radius: 50%; touch-action: none;
    background: radial-gradient(circle, var(--pad-1) 0 55%, var(--pad-2) 56%); border: 1px solid var(--line-2);
  }
  .stick::before, .stick::after { content: ""; position: absolute; background: var(--line); }
  .stick::before { left: 50%; top: 10%; bottom: 10%; width: 1px; }
  .stick::after { top: 50%; left: 10%; right: 10%; height: 1px; }
  .nub {
    position: absolute; left: 50%; top: 50%; width: 30%; aspect-ratio: 1; border-radius: 50%; transform: translate(-50%, -50%);
    background: radial-gradient(circle at 35% 30%, var(--knob-hi), var(--accent)); box-shadow: 0 6px 20px var(--knob-glow);
    z-index: 1; pointer-events: none;
  }
  .stick.off .nub { background: var(--line-2); box-shadow: none; }
  .slider {
    position: relative; width: 92px; height: min(52vh, 340px); border-radius: 46px; background: var(--pad-2);
    border: 1px solid var(--line-2); touch-action: none;
  }
  .slider::before { content: ""; position: absolute; background: var(--line); left: 14%; right: 14%; top: 50%; height: 1px; }
  .slider.across { width: min(44vw, 280px); height: 92px; }
  .slider.across::before { left: 50%; right: auto; top: 14%; bottom: 14%; width: 1px; height: auto; }
  .slider .nub { width: 74px; }
  .slider-wrap { display: flex; flex-direction: column; align-items: center; gap: 6px; color: var(--muted); font-size: 13px; font-weight: 600; }

  .padcard { background: var(--surface-2); border-radius: var(--r); padding: 16px; width: min(100%, 440px); }
  .padname { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
  .axes { display: flex; gap: 16px; margin: 12px 0; align-items: center; }
  .axis { width: 72px; height: 72px; border-radius: 50%; background: var(--bg); border: 1px solid var(--line); position: relative; flex: none; }
  .axis i { position: absolute; width: 18px; height: 18px; border-radius: 50%; background: var(--accent); transform: translate(-50%, -50%); }

  /* Narrower: stick above, the rest under it */
  @media (max-width: 1000px) {
    .drive { grid-template-columns: 1fr; max-width: 640px; }
  }

  /* Phone upright: stats, stick, controls and Pause on one screen */
  @media (orientation: portrait) and (max-width: 700px) {
    .drive { display: flex; flex-direction: column; align-items: stretch; gap: 10px; height: calc(100dvh - var(--bar) - var(--nav) - 26px); }  /* main: 10 px above, 16 below */
    .side { display: contents; }
    .stats { order: 1; }
    .stage { order: 2; flex: 1; min-height: 0; padding: 0; }
    .stick { width: min(100%, 44dvh); }
    .slider { height: min(40dvh, 300px); }
    .slider.across { width: 44vw; }
    .controls { order: 3; }
    .pausebig { order: 4; }
    .drive :global(.gp) { display: none; }
  }

  /* On its side: thumbs at the two ends, everything else between them */
  @media (orientation: landscape) and (max-height: 600px) {
    .drive {
      grid-template-columns: auto minmax(0, 1fr) auto; grid-template-areas: "l mid r"; gap: 16px; max-width: none;
      height: calc(100dvh - var(--bar) - 18px); align-items: center;
    }
    .stage { display: contents; }
    .stick { grid-area: r; width: var(--stickw); margin-right: 14px; }
    .left .stick { grid-area: l; margin: 0 0 0 14px; }
    .ls { grid-area: l; margin-left: var(--slm); }  /* clear of Android's back swipe */
    .rs { grid-area: r; margin-right: var(--slm); }
    .slider { height: var(--slh); max-height: 400px; }
    .slider.across { width: var(--turnw); height: 92px; }
    .side { grid-area: mid; gap: 8px; }
    .drive :global(.gp) { display: none; }
    .one:not(.pad) .sidebtn, .drive:not(.pad) .pinbtn { display: inline-grid; }
    .pausebig .btn.big { height: 48px; }
    .drive.pad { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); grid-template-areas: "mid r"; }
    .padcard { grid-area: r; }
  }
</style>
