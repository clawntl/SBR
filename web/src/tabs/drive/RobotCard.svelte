<!-- The robot now, on Drive: its pose, what it's doing and where it's going.
     2D shows it from the side, from behind and from above; 3D can be turned
     round. Ten readings a second come in: the drawing moves smoothly between
     them, and stops drawing while nothing moves. -->
<script lang="ts">
  import { untrack } from "svelte";
  import { robot } from "../../lib/robot.svelte";
  import { STATE_CLASS, steady, WHEEL_RADIUS_M } from "../../lib/format";
  import { createRobotView, type Pose, type ViewMode } from "../../lib/robotview";
  import { storageGet, storageSet } from "../../lib/storage";
  import Seg from "../../lib/ui/Seg.svelte";

  const KEY = "sbr.robotView", RAD = Math.PI / 180;
  const VIEWS: { value: ViewMode; label: string; title: string }[] = [
    { value: "2d", label: "2D", title: "From the side, from behind and from above" },
    { value: "3d", label: "3D", title: "Drag to look round, double tap to go back" },
  ];
  let mode = $state<ViewMode>(storageGet(KEY) === "3d" ? "3d" : "2d");
  function pick(m: ViewMode) { mode = m; storageSet(KEY, m); }

  const t = $derived(robot.telemetry);
  const now = $derived(!robot.connected ? "offline" : t?.state ?? "");
  const level = $derived(now === "offline" ? "bad" : STATE_CLASS[now] ?? "");
  /** The pose is from now: dimmed if not. */
  const live = $derived(!!t && now !== "offline" && now !== "imu-stall");

  // ---- What it's doing, in words. Each way starts and ends at its own speed, so the words don't flicker.
  const SAY: Record<string, string> = {
    tipped: "Fallen", paused: "Paused", waiting: "Hold upright to start", "motors-off": "Motors off",
    "imu-stall": "IMU not answering", offline: "Not connected",
  };
  let go = $state(0), turn = $state(0);  // −1, 0 or 1
  const wrap = (d: number) => ((d % 360) + 540) % 360 - 180;
  const way = (was: number, v: number, on: number, off: number) => (Math.abs(v) > (was === Math.sign(v) ? off : on) ? Math.sign(v) : 0);
  const lying = $derived.by(() => {
    if (!t) return "";
    const a = Math.abs(wrap(t.tilt));
    return Math.abs(t.pitch) > 55 ? "on its side" : a > 140 ? "upside down" : a > 45 ? (wrap(t.tilt) > 0 ? "on its front" : "on its back") : a > 23 ? "resting on its rings" : "";
  });
  const says = $derived.by(() => {
    if (now !== "balancing") {
      const how = now === "tipped" || now === "paused" || now === "motors-off" ? lying : "";
      return (SAY[now] ?? "…") + (how ? `, ${how}` : "");
    }
    const to = turn ? `turning ${turn > 0 ? "left" : "right"}` : "";
    if (go) return (go > 0 ? "Driving forwards" : "Driving back") + (to ? `, ${to}` : "");
    return to ? to[0].toUpperCase() + to.slice(1) : "Balancing";
  });
  const whole = (v: number) => (Math.abs(v) >= 99.95 ? 3 : 2);
  const angle = (v: number | undefined) => (v === undefined ? "-" : `${steady(v, whole(v), 1)}°`);

  // ---- The drawing
  let canvas: HTMLCanvasElement | undefined = $state();
  let failed = $state(false);
  let made = $state(0);  // the browser took the graphics away (phone asleep): start again on a new canvas
  $effect(() => {
    void made;
    const el = canvas;
    if (!el) return;
    return untrack(() => {
      const view = createRobotView(el);
      failed = !view;
      if (!view) return;
      const lost = () => { made++; };
      el.addEventListener("webglcontextlost", lost);
      const P: Pose = { tilt: 0, lean: 0, hdg: 0, wl: 0, wr: 0, x: 0, y: 0, run: 0, v: 0, yaw: 0, level: "" };
      let frame = 0, last = performance.now(), first = true, drawn = "";
      const tick = (at: number) => {
        frame = requestAnimationFrame(tick);
        const dt = Math.min(0.05, (at - last) / 1000), T = robot.telemetry;
        last = at;
        if (T && live) {
          const ease = (tau: number) => (first ? 1 : 1 - Math.exp(-dt / tau));
          P.tilt = wrap(P.tilt + wrap(T.tilt - P.tilt) * ease(0.07));
          P.lean += (T.pitch - P.lean) * ease(0.07);
          P.hdg = wrap(P.hdg + wrap(T.hdg - P.hdg) * ease(0.09));
          const active = T.state === "balancing", v = active ? T.wheel * WHEEL_RADIUS_M : 0;
          P.v += (v - P.v) * ease(0.2);
          P.yaw += ((active ? T.yaw : 0) - P.yaw) * ease(0.2);
          P.wl = (P.wl + T.wl * dt) % (2 * Math.PI);
          P.wr = (P.wr + T.wr * dt) % (2 * Math.PI);
          const ds = v * 1000 * dt;
          P.run += ds; P.x += ds * Math.cos(P.hdg * RAD); P.y += ds * Math.sin(P.hdg * RAD);
          first = false;
        } else P.v = P.yaw = 0;
        go = way(go, P.v, 0.06, 0.03);
        turn = way(turn, P.yaw, 10, 5);
        P.level = level;
        view.view.mode = mode;
        // The same picture again: nothing to do
        const d = document.documentElement.dataset, r = (n: number, k: number) => Math.round(n * k);
        const key = [r(P.tilt, 20), r(P.lean, 20), r(P.hdg, 10), r(P.wl, 100), r(P.wr, 100), r(P.run, 2), r(P.v, 100), r(P.yaw, 2), level, mode,
          r(view.view.az, 5), r(view.view.el, 5), el.clientWidth, el.clientHeight, devicePixelRatio, d.theme, d.accent].join();
        if (key !== drawn) { drawn = key; view.draw(P); }
      };
      frame = requestAnimationFrame(tick);
      return () => { cancelAnimationFrame(frame); el.removeEventListener("webglcontextlost", lost); view.free(); };
    });
  });
</script>

<section class="rob" class:flat={mode === "2d"} aria-label="The robot now">
  <div class="top">
    <span class="says {level}"><i></i><b>{says}</b></span>
    <Seg label="View" options={VIEWS} value={mode} onchange={pick} />
  </div>
  {#key made}<canvas bind:this={canvas} class:old={!live} aria-hidden="true"></canvas>{/key}
  {#if failed}<p class="muted small none">This browser can't draw the robot.</p>{/if}
  <div class="angles">
    {#if mode === "2d"}<span>Tilt<b>{angle(t?.dev)}</b></span>{/if}
    <span>Lean<b>{angle(t?.pitch)}</b></span>
    <span>Heading<b>{t ? `${steady(wrap(t.hdg), 3, 0)}°` : "-"}</b></span>
  </div>
</section>

<style>
  .rob { position: relative; background: var(--surface); border: 1px solid var(--line); border-radius: var(--r); overflow: hidden; container-type: size;
    height: clamp(150px, 100dvh - 470px, 270px); min-height: 0; min-width: 0; display: flex; flex-direction: column; }
  canvas { position: absolute; inset: 0; width: 100%; height: 100%; touch-action: none; cursor: grab; transition: opacity .2s; }
  canvas:active { cursor: grabbing; }
  canvas.old { opacity: .4; }
  .flat canvas { top: 42px; height: calc(100% - 42px - 28px); cursor: default; touch-action: auto; }
  .top { position: relative; z-index: 1; display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; padding: 8px 8px 0 12px; pointer-events: none; }
  .top :global(.seg) { pointer-events: auto; flex: none; }
  .top :global(.seg button) { padding: 5px 11px; min-height: 0; }
  .says { display: flex; align-items: center; gap: 8px; min-height: 32px; font-size: 14px; line-height: 1.2; text-wrap: balance; color: var(--muted); }
  .says i { width: 8px; height: 8px; border-radius: 50%; background: currentColor; flex: none; }
  .says b { color: var(--text); font-weight: 650; }
  .says.ok { color: var(--ok); } .says.warn { color: var(--warn); } .says.bad { color: var(--bad); }
  .none { position: absolute; inset: 0; display: grid; place-items: center; margin: 0; padding: 42px 16px 28px; text-align: center; }
  .angles { position: absolute; z-index: 1; left: 12px; right: 12px; bottom: 7px; display: flex; justify-content: space-between; gap: 10px;
    font-size: 12.5px; font-weight: 600; color: var(--muted); pointer-events: none; }
  .angles b { color: var(--text); margin-left: 6px; font-weight: 650; font-variant-numeric: tabular-nums; }
  .flat .angles { left: 0; right: 0; gap: 0; }
  .flat .angles span { flex: 1; text-align: center; white-space: nowrap; }
  @media (max-width: 1000px) { .rob { height: clamp(150px, 100dvh - 965px, 270px); } }  /* under the stick (tablet) */
  /* Low and narrow (phone upright), 3D: the words at the left of the robot */
  @container (max-height: 229px) and (max-width: 460px) {
    .rob:not(.flat) .says { max-width: 136px; min-height: 0; padding-top: 4px; align-items: baseline; }
  }
</style>
