<!-- Control tab: status, Pause, and driving by touch or gamepad. Laid out for a
     phone upright, a phone or handheld on its side (thumbs at the two ends,
     no scrolling), and a desktop. -->
<script lang="ts">
  import { robot, send } from "../lib/robot.svelte";
  import { log } from "../lib/log.svelte";
  import Panel from "../lib/ui/Panel.svelte";
  import { STATE_TEXT, STATE_CLASS, batteryText, batterySource, batteryClass, sourceText, signed } from "../lib/format";
  import {
    drive, LAYOUTS, LAYOUT_HELP, type Layout, type TrackName,
    stickSet, stickRelease, trackSet, trackRelease, trackHeld, releaseAll,
    setLayout, setSide, setLock, refreshPads, choosePad,
  } from "../lib/drive.svelte";

  const t = $derived(robot.telemetry);
  const paused = $derived(t?.paused ?? true);
  const oneStick = $derived(drive.layout === "stick" || drive.layout === "classic");
  const readout = $derived(drive.x || drive.y ? `turn ${drive.x.toFixed(2)} · move ${drive.y.toFixed(2)}` : "");

  // Never leave the robot driving when the tab goes away.
  $effect(() => () => releaseAll());

  function togglePause() {
    send({ cmd: "pause", paused: !paused });
    log(paused ? "Resume" : "Pause");
  }

  // ---- Touch stick
  let pad: HTMLDivElement | undefined = $state();

  function stickPos(e: PointerEvent) {
    const r = pad!.getBoundingClientRect();
    let x = (e.clientX - (r.left + r.width / 2)) / (r.width / 2);
    let y = (e.clientY - (r.top + r.height / 2)) / (r.height / 2);
    const mag = Math.hypot(x, y);
    if (mag > 1) { x /= mag; y /= mag; }
    return { x, y: -y };  // up = forward = +1
  }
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
  const nubX = $derived(Math.max(-1, Math.min(1, drive.x)));
  const nubY = $derived(Math.max(-1, Math.min(1, drive.y)));

  // ---- Spring-back sliders
  function trackValue(e: PointerEvent, across: boolean) {
    const b = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return across ? (e.clientX - b.left - b.width / 2) / (b.width * 0.35)
                  : (b.top + b.height / 2 - e.clientY) / (b.height * 0.37);
  }
  function trackDown(e: PointerEvent, name: TrackName, across: boolean) {
    if (!robot.connected) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    trackSet(name, trackValue(e, across));
  }
  function trackMove(e: PointerEvent, name: TrackName, across: boolean) {
    if (trackHeld(name)) trackSet(name, trackValue(e, across));
  }
</script>

{#snippet track(name: TrackName, across: boolean, label: string)}
  {@const v = drive.tracks[name]}
  <div class="track">
    <div class="track-bar" class:across role="slider" aria-label={label} aria-valuenow={v} aria-valuemin={-1} aria-valuemax={1}
         tabindex="-1"
         onpointerdown={(e) => trackDown(e, name, across)} onpointermove={(e) => trackMove(e, name, across)}
         onpointerup={() => trackRelease(name)} onpointercancel={() => trackRelease(name)}
         onlostpointercapture={() => trackRelease(name)}>
      <div class="track-nub" style:left={across ? `${50 + v * 35}%` : null} style:top={across ? null : `${50 - v * 37}%`}></div>
    </div>
    {label}
  </div>
{/snippet}

<div class="control" class:pad={drive.padActive} class:one-stick={oneStick} class:stick-left={drive.side === "left"}>
  <div class="control-row">
    <section class="panel" id="driveStatus">
      <h2>Status</h2>
      <div class="tiles">
        <div class="tile"><div class="k">State</div>
          <div class="v {t ? STATE_CLASS[t.state] ?? '' : ''}">{t ? STATE_TEXT[t.state] ?? t.state : "-"}</div></div>
        <div class="tile"><div class="k">{t?.battKnown ? batterySource(t) : "Battery"}</div>
          <div class="v {t ? batteryClass(t) : ''}">{t ? batteryText(t) : "-"}</div></div>
        <div class="tile"><div class="k">Tilt from set point</div><div class="v">{t ? signed(t.dev, 2) + "°" : "-"}</div></div>
        <div class="tile"><div class="k">Wheel speed</div><div class="v">{t ? t.wheel.toFixed(1) + " rad/s" : "-"}</div></div>
        <div class="tile wide"><div class="k">Driving from</div><div class="v">{t ? sourceText(t.src) : "-"}</div></div>
      </div>
      <div class="pause">
        <button type="button" class="big {paused ? 'primary' : 'danger'}" disabled={!robot.connected} onclick={togglePause}>
          {paused ? "Resume" : "Pause"}</button>
      </div>
    </section>

    <div id="driveSide">
      <section class="panel" id="drivePanel">
        <h2>Drive <span class="muted">{readout}</span></h2>
        <div class="gp-row" id="layoutRow">
          <label for="layoutSelect">Layout</label>
          <select id="layoutSelect" value={drive.layout} onchange={(e) => setLayout(e.currentTarget.value as Layout)}>
            {#each LAYOUTS as l (l.value)}<option value={l.value}>{l.label}</option>{/each}
          </select>
          <button type="button" id="sideBtn" title="Which end of the screen the stick is at"
                  onclick={() => setSide(drive.side === "left" ? "right" : "left")}>
            {drive.side === "left" ? "Move right \u2192" : "\u2190 Move left"}</button>
          <button type="button" id="lockBtn" title="Stops the page scrolling or zooming while you drive"
                  aria-pressed={drive.locked} aria-label={drive.locked ? "Scrolling is locked: unlock" : "Lock scrolling"}
                  onclick={() => setLock(!drive.locked, true)}>{drive.locked ? "\u{1F512}" : "\u{1F513}"}</button>
        </div>
        <div id="padCard">
          <div><b>{drive.padName}</b><div id="padReadout">{drive.padReadout}</div></div>
          <button type="button" onclick={() => choosePad(-1)}>Use touch</button>
        </div>
        <div class="joystick-wrap">
          {#if oneStick}
            <div class="joystick-pad" class:disabled={!robot.connected} bind:this={pad} role="slider" tabindex="-1"
                 aria-label="Joystick" aria-valuenow={drive.y} aria-valuetext={readout || "centred"}
                 onpointerdown={stickDown} onpointermove={stickMove} onpointerup={stickRelease}
                 onpointercancel={stickRelease} onlostpointercapture={stickRelease}>
              <div class="joystick-nub" style:left="calc(50% + {nubX * 50}%)" style:top="calc(50% + {-nubY * 50}%)"></div>
            </div>
          {:else if drive.layout === "split"}
            <div class="tracks">{@render track("move", false, "Move")}{@render track("turn", true, "Turn")}</div>
          {:else}
            <div class="tracks">{@render track("left", false, "Left wheel")}{@render track("right", false, "Right wheel")}</div>
          {/if}
        </div>
        <p class="muted" id="layoutHelp">{LAYOUT_HELP[drive.layout]} It stops when you let go, or if this page loses its connection.</p>
      </section>

      <Panel id="padPanel" title="Gamepad on this phone or computer" foldKey="tab-control/Gamepad on this phone or computer">
        <div class="gp-row">
          <select aria-label="Controller" value={drive.padIndex} onchange={(e) => choosePad(Number(e.currentTarget.value))}>
            <option value={-1}>Touch joystick only</option>
            {#each drive.pads as p (p.index)}<option value={p.index}>{p.index}: {p.id}</option>{/each}
          </select>
          <button type="button" class="small" onclick={refreshPads}>Rescan</button>
        </div>
        <p class="muted">{drive.padNote}</p>
        <p class="muted">A gamepad connected to this phone or computer (USB or Bluetooth) drives with the layout chosen above.
          <b>Any face button</b> (A, B, X, Y) pauses, <b>Start</b> resumes. Built-in controls (Retroid and other handhelds) count
          as a gamepad: press a button once to wake it. Needs Chrome or Edge: Firefox only allows gamepads on HTTPS pages. Pick
          <b>Touch joystick only</b> to get the touch controls back. The stick asks for a wheel speed and a turn rate
          (<b>Top speed</b> and <b>Turn rate</b> under Driving on the Tune tab); let go and the robot holds its position and
          heading, if the hold gains are set.</p>
      </Panel>
    </div>
  </div>
</div>

<style>
  .pause { margin-top: 12px; }
  .control button, .joystick-wrap { -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; }

  /* Joystick */
  .joystick-wrap { display: flex; justify-content: center; padding: 8px 0 4px; }
  .joystick-pad {
    position: relative; width: min(100%, 460px); aspect-ratio: 1; border-radius: 50%;
    background: #0e1013; border: 1px solid var(--border); touch-action: none; user-select: none;
    -webkit-user-select: none;
  }
  .joystick-pad::before, .joystick-pad::after { content: ""; position: absolute; background: var(--border); }
  .joystick-pad::before { left: 50%; top: 8%; bottom: 8%; width: 1px; }
  .joystick-pad::after { top: 50%; left: 8%; right: 8%; height: 1px; }
  .joystick-nub {
    position: absolute; left: 50%; top: 50%; width: 30%; height: 30%; border-radius: 50%;
    background: var(--accent); transform: translate(-50%, -50%); pointer-events: none; z-index: 1;
  }
  .joystick-pad.disabled .joystick-nub { background: var(--muted); }

  /* Sliders (two-stick and tank layouts) */
  .tracks { display: flex; justify-content: space-around; align-items: center; gap: 16px; width: 100%; padding: 4px 0; }
  .track { text-align: center; }
  .track-bar {
    position: relative; width: 96px; height: min(52vh, 320px); border-radius: 48px; margin-bottom: 6px;
    background: #0e1013; border: 1px solid var(--border); touch-action: none; user-select: none; -webkit-user-select: none;
  }
  .track-bar.across { width: min(44vw, 260px); height: 96px; }
  .track-bar::before { content: ""; position: absolute; background: var(--border); left: 12%; right: 12%; top: 50%; height: 1px; }
  .track-bar.across::before { left: 50%; right: auto; top: 12%; bottom: 12%; width: 1px; height: auto; }
  .track-nub {
    position: absolute; left: 50%; top: 50%; width: 80px; height: 80px; border-radius: 50%;
    background: var(--accent); transform: translate(-50%, -50%); pointer-events: none;
  }

  .control-row { display: grid; grid-template-columns: 1fr minmax(320px, 1.2fr); gap: 0 16px; align-items: start; }
  @media (max-width: 900px) { .control-row { grid-template-columns: 1fr; } }

  .gp-row { display: flex; gap: 10px; align-items: center; }
  .gp-row select { flex: 1; min-width: 0; }
  #padCard, #sideBtn { display: none; }
  .pad #padCard {
    display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 10px;
    background: #0e1013; border: 1px solid var(--border); border-radius: 8px; padding: 12px;
  }
  .pad .joystick-pad, .pad .tracks { display: none !important; }
  #padReadout { font-variant-numeric: tabular-nums; color: var(--muted); margin-top: 2px; }
  #lockBtn { flex: none; padding: 8px 10px; line-height: 1; }
  #lockBtn[aria-pressed="true"] { border-color: var(--accent); background: #16324d; }
  #layoutHelp { text-align: center; }

  /* Phone upright (Pixel 6: 412 px): the whole drive screen above the fold */
  @media (max-width: 520px) and (orientation: portrait) {
    #driveStatus h2, #drivePanel h2, #driveStatus .tile.wide { display: none; }
    #driveStatus .tile { padding: 5px 10px; }
    #driveStatus .tile .v { font-size: 1rem; margin-top: 0; }
    .joystick-pad { width: min(100%, 50dvh); }
    .track-bar { height: 42dvh; }
    .track-bar.across { width: 46vw; height: 96px; }
  }

  /* Held sideways (Pixel 6: 915 x 412 less the browser's bars; Retroid Pocket
     G2: 16:9): thumbs at the two ends, status between them, no scrolling.
     --h (app.css): what is left under the header. */
  @media (orientation: landscape) and (max-height: 600px) {
    #driveSide, #drivePanel, .joystick-wrap, .tracks { display: contents; }
    #drivePanel h2, #driveStatus h2, #driveStatus .tile.wide { display: none; }
    .control-row {
      grid-template-columns: auto minmax(0, 1fr) auto; gap: 0 16px; align-items: center;
      grid-template-areas: "left . right" "left status right" "left layout right" "left . right" "help help help" "pads pads pads";
      grid-template-rows: 1fr auto auto 1fr auto auto;
    }
    #driveStatus { grid-area: status; margin: 0 0 8px; padding: 10px; }
    #driveStatus .tiles { gap: 6px; }
    #driveStatus .tile { padding: 4px 10px; }
    #driveStatus .tile .v { font-size: 1rem; margin-top: 0; }
    #driveStatus :global(button.big) { padding: 12px; }
    #layoutRow { grid-area: layout; }
    #layoutHelp { grid-area: help; margin: 4px 0; }
    .control-row :global(#padPanel) { grid-area: pads; }
    .joystick-pad { grid-area: right; width: min(var(--h), 42vw, 310px); margin-right: 20px; }
    .stick-left .joystick-pad { grid-area: left; margin: 0 0 0 20px; }
    .one-stick:not(.pad) #sideBtn { display: block; flex: none; }
    #padCard { grid-area: card; }
    .pad .control-row {
      grid-template-columns: minmax(0, 1fr); max-width: 760px; margin: 0 auto; grid-template-rows: none;
      grid-template-areas: "status" "layout" "card" "help" "pads";
    }
    .track { display: flex; flex-direction: column; align-items: center; justify-content: center; height: var(--h); }
    .track:first-child { grid-area: left; margin-left: 22px; }  /* clear of Android's back swipe */
    .track:last-child { grid-area: right; margin-right: 22px; }
    .track-bar { height: calc(var(--h) - 26px); max-height: 420px; }
    .track-bar.across { width: min(30vw, 280px); height: 104px; }
  }
</style>
