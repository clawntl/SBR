<!-- The touch controls pinned on every tab. On its side (phone, handheld):
     the same size and place as on Drive, so a thumb finds them where it left
     them; the tab's cards go between them, in one column (app.css). Upright
     (phone): a strip along the bottom, above the tabs, the stick at the end it
     was swapped to; the cards scroll above it (--dockpad, app.css). The
     stick's own corners hold its swap and pin buttons; for the sliders the pin
     is in the top bar (App). Not on a PC: see the styles. -->
<script lang="ts">
  import { robot } from "../../lib/robot.svelte";
  import {
    drive, type TrackName, stickSet, stickRelease, trackSet, trackRelease, trackHeld, releaseAll,
    setSide, setDock, stickAt, trackAt,
  } from "../../lib/drive.svelte";
  import Icon from "../../lib/ui/Icon.svelte";

  const oneStick = $derived(drive.layout === "stick");
  const clamp1 = (v: number) => Math.max(-1, Math.min(1, v));

  // Never leave the robot driving when these go away (back on Drive, unpinned).
  $effect(() => () => releaseAll());

  let pad: HTMLDivElement | undefined = $state();
  function stickDown(e: PointerEvent) {
    if (!robot.connected) return;
    pad!.setPointerCapture(e.pointerId);
    const p = stickAt(pad!, e);
    stickSet(p.x, p.y);
  }
  function stickMove(e: PointerEvent) {
    if (!drive.stickHeld) return;
    const p = stickAt(pad!, e);
    stickSet(p.x, p.y);
  }
  function trackDown(e: PointerEvent, name: TrackName, across: boolean) {
    if (!robot.connected) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    trackSet(name, trackAt(e.currentTarget as HTMLElement, e, across));
  }
  function trackMove(e: PointerEvent, name: TrackName, across: boolean) {
    if (trackHeld(name)) trackSet(name, trackAt(e.currentTarget as HTMLElement, e, across));
  }
</script>

{#snippet track(name: TrackName, across: boolean, label: string)}
  {@const v = drive.tracks[name]}
  <div class="slider" class:across role="slider" aria-label={label} aria-valuenow={v} aria-valuemin={-1} aria-valuemax={1}
       tabindex="-1"
       onpointerdown={(e) => trackDown(e, name, across)} onpointermove={(e) => trackMove(e, name, across)}
       onpointerup={() => trackRelease(name)} onpointercancel={() => trackRelease(name)}
       onlostpointercapture={() => trackRelease(name)}>
    <div class="nub" style:left={across ? `${50 + v * 35}%` : null} style:top={across ? null : `${50 - v * 37}%`}></div>
  </div>
{/snippet}

<aside class="dock" aria-label="Driving controls">
  {#if oneStick}
    <div class="end" class:l={drive.side === "left"} class:r={drive.side !== "left"}>
      <div class="box">
        <div class="stick" class:off={!robot.connected} bind:this={pad} role="slider" tabindex="-1"
             aria-label="Joystick" aria-valuenow={drive.y}
             onpointerdown={stickDown} onpointermove={stickMove} onpointerup={stickRelease}
             onpointercancel={stickRelease} onlostpointercapture={stickRelease}>
          <div class="nub" style:left="{50 + clamp1(drive.x) * 50}%" style:top="{50 - clamp1(drive.y) * 50}%"></div>
        </div>
        <button type="button" class="iconbtn swap" title="Stick to the other end" aria-label="Stick to the other end"
                onclick={() => setSide(drive.side === "left" ? "right" : "left")}><Icon name="swap" /></button>
        <button type="button" class="iconbtn on pin" title="Put the controls away" aria-label="Put the controls away"
                onclick={() => setDock(false)}><Icon name="pin" /></button>
      </div>
    </div>
  {:else if drive.layout === "split"}
    <div class="end l sl">{@render track("move", false, "Move")}</div>
    <div class="end r sl">{@render track("turn", true, "Turn")}</div>
  {:else}
    <div class="end l sl">{@render track("left", false, "Left wheel")}</div>
    <div class="end r sl">{@render track("right", false, "Right wheel")}</div>
  {/if}
</aside>

<style>
  /* As Drive's (Drive.svelte): the same look and, through app.css's sizes, the same size */
  .dock { display: none; -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; }
  @media (orientation: landscape) and (max-height: 600px) {
    .dock { display: block; }
  }
  @media (orientation: portrait) and (max-width: 700px) {
    .dock {
      display: flex; align-items: center; position: fixed; left: 0; right: 0; z-index: 9;
      bottom: calc(var(--nav) + env(safe-area-inset-bottom)); padding: 12px var(--edr) 12px var(--edl);
      background: var(--glass); border-top: 1px solid var(--line); backdrop-filter: blur(8px);
    }
    .dock .end { position: static; }
    .dock .end.r { margin-left: auto; }
    .dock .box { margin: 0; width: var(--dockh); }
    .dock .stick { width: 100%; }
    .dock .sl.l, .dock .sl.r { padding: 0; }
    .dock .slider { height: var(--dockh); }
    .dock .slider.across { width: min(50vw, 240px); }
  }
  .end { position: fixed; top: var(--bar); bottom: 2px; z-index: 9; display: flex; flex-direction: column; align-items: center; justify-content: center; }
  .end.l { left: var(--edl); } .end.r { right: var(--edr); }
  .box { position: relative; margin: 0 14px; }
  .sl.l { padding-left: var(--slm); } .sl.r { padding-right: var(--slm); }
  .box .iconbtn { position: absolute; bottom: 0; }
  .swap { left: 0; } .pin { right: 0; }
  .stick {
    position: relative; width: var(--stickw); aspect-ratio: 1; border-radius: 50%; touch-action: none;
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
    position: relative; width: 92px; height: var(--slh); max-height: 400px; border-radius: 46px; background: var(--pad-2);
    border: 1px solid var(--line-2); touch-action: none;
  }
  .slider::before { content: ""; position: absolute; background: var(--line); left: 14%; right: 14%; top: 50%; height: 1px; }
  .slider.across { width: var(--turnw); height: 92px; }
  .slider.across::before { left: 50%; right: auto; top: 14%; bottom: 14%; width: 1px; height: auto; }
  .slider .nub { width: 74px; }
</style>
