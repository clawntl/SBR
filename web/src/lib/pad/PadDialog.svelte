<!-- Controller: what each button and stick does, each stick axis's deadzone,
     and the controller drawn live. Opened from Drive (the Controller card and
     the gamepad card) and from Drive settings. The list on the right comes from
     actions.ts; nothing here knows the actions one by one. -->
<script lang="ts">
  import { untrack } from "svelte";
  import { drive, type Layout } from "../drive.svelte";
  import { log } from "../log.svelte";
  import Modal from "../ui/Modal.svelte";
  import Seg from "../ui/Seg.svelte";
  import { ACTION, ACTIONS, type AxisBind } from "./actions";
  import {
    AXES, DEADZONE_MAX, axisValue, binds, bindButton, bindPair, bindStick, NO_STATE, readPad, resetBinds, saveBinds, setDeadzone,
    toggleInvert, unbindButton, type PadState, type Said,
  } from "./binds.svelte";
  import { graphicsChip, rememberHandheld } from "./handheld";
  import { activePad, closePadDialog, plainName } from "./input.svelte";
  import { AXIS_NAMES, drawings, loadDrawings, lookGroups } from "./looks.svelte";
  import { keepNames, shown } from "./shown.svelte";
  import PadView from "./PadView.svelte";

  const SCHEMES: { value: Layout; label: string }[] = [
    { value: "stick", label: "Stick" }, { value: "split", label: "Move+Turn" }, { value: "tank", label: "Tank" },
  ];
  let scheme = $state<Layout>(untrack(() => drive.layout));
  void loadDrawings();

  // ---- The controller, every frame
  let now = $state.raw<PadState>(NO_STATE);
  let connected = $state(false);
  let canRumble = $state(false);
  $effect(() => {
    let frame = 0;
    const tick = () => {
      const gp = activePad();
      connected = !!gp;
      canRumble = !!gp && (!!gp.vibrationActuator || buzzes());
      now = gp ? readPad(gp) : NO_STATE;
      now.b.forEach((v, i) => { if (v > 0.02 && v < 0.98) partWay.add(i); });
      if (listen) heard();
      frame = requestAnimationFrame(tick);
    };
    untrack(tick);
    return () => cancelAnimationFrame(frame);
  });
  /** A handheld's own controls: the browser gives them no rumble, but its own motor can buzz. */
  const buzzes = () => !!shown.own && "vibrate" in navigator;
  function rumble() {
    const motors = activePad()?.vibrationActuator;
    if (motors) void motors.playEffect("dual-rumble", { duration: 300, strongMagnitude: 0.8, weakMagnitude: 0.6 }).catch(() => {});
    else navigator.vibrate(300);
  }
  // What the browser says about it, in the log when the dialog closes: for a controller that isn't read right.
  const partWay = new Set<number>();  // buttons seen part way: analog
  $effect(() => () => {
    const gp = untrack(activePad);
    if (gp) log(`Controller: ${gp.id}, mapping "${gp.mapping}", ${gp.buttons.length} buttons (seen part way: ${[...partWay].join(", ") || "none"}), ` +
      `${gp.axes.length} axes, rumble ${gp.vibrationActuator ? "yes" : "no"}, graphics ${graphicsChip() || "unknown"}`);
  });

  // ---- Its drawing and names
  const { look, names } = $derived(shown);
  const groups = $derived(drawings.data ? lookGroups(drawings.data) : []);
  keepNames();
  const buttonName = (b: number) => names[b] ?? `B${b}`;
  const bindName = (d: AxisBind | null) =>
    !d ? "None" : "a" in d ? AXIS_NAMES[d.a] : `${buttonName(d.p)} / ${buttonName(d.n)}`;

  // ---- Changing a binding: wait for a button or a stick
  interface Listen { id: string; k: number; first: number | null; from: PadState }
  let listen = $state<Listen | null>(null);
  let said = $state<Said | null>(null);
  let saidTimer: ReturnType<typeof setTimeout> | undefined;
  function say(s: Said | null) {
    clearTimeout(saidTimer);
    said = s;
    if (s) saidTimer = setTimeout(() => (said = null), 4000);
  }
  $effect(() => () => clearTimeout(saidTimer));

  function listenFor(id: string, k: number) {
    say(null);
    listen = listen?.id === id && listen.k === k ? null : { id, k, first: null, from: { b: [...now.b], on: [...now.on], a: [...now.a] } };
  }
  function done(s: Said | null) { listen = null; say(s); }

  function gotButton(b: number) {
    if (!listen) return;
    const { id, k, first } = listen;
    if (ACTION[id].kind !== "axis") done(bindButton(id, k, b, buttonName(b)));
    else if (first === null) listen.first = b;
    else if (b !== first) done(bindPair(scheme, id, first, b, [buttonName(first), buttonName(b)]));
  }
  function gotStick(a: number) { if (listen) done(bindStick(scheme, listen.id, a, AXIS_NAMES[a])); }

  /** Something pressed or moved since it started listening? */
  function heard() {
    const { from, id, first } = listen!;
    if (ACTION[id].kind === "axis" && first === null) {
      const a = now.a.findIndex((v, i) => i < AXES && Math.abs(v - (from.a[i] ?? 0)) > 0.6);
      if (a >= 0) { gotStick(a); return; }
    }
    const b = now.on.findIndex((v, i) => v && !from.on[i]);
    from.on = now.on.map((v, i) => i === b || (v && !!from.on[i]));  // a held one counts again once let go
    if (b >= 0) gotButton(b);
  }
  /** A button tapped in the drawing; a tapped stick is its axis the way the action goes. */
  function tapped(b: number) {
    const a = listen && ACTION[listen.id];
    if (a && a.kind === "axis" && listen!.first === null && (b === 10 || b === 11)) gotStick((b - 10) * 2 + (a.dir === "v" ? 1 : 0));
    else gotButton(b);
  }
  const hint = $derived.by(() => {
    if (!listen) return "";
    const a = ACTION[listen.id];
    if (a.kind !== "axis") return "Press a button on the controller, or tap one in the drawing.";
    return listen.first === null ? `Move a stick, or press the button for ${a.ends[0]}.` : `Now press the button for ${a.ends[1]}.`;
  });

  // ---- The list
  const rows = $derived(ACTIONS.filter((a) => a.kind !== "axis" || scheme in a.def));
  const firstOf = (i: number) => i === 0 || rows[i].group !== rows[i - 1].group;
  const clamp1 = (v: number) => Math.max(-1, Math.min(1, v));
  const left = (v: number) => `${Math.min(50, 50 + clamp1(v) * 50)}%`;
  const width = (v: number) => `${Math.abs(clamp1(v)) * 50}%`;
  const num = (v: number) => (v < 0 ? "−" : "+") + Math.abs(v).toFixed(2);
</script>

<!-- Escape stops waiting for a button first, then closes the dialog. -->
<svelte:window onkeydowncapture={(e) => { if (e.key === "Escape" && listen) { e.stopImmediatePropagation(); listen = null; } }} />

<Modal title="Controller" full done onclose={closePadDialog}>
  <div class="pgrid">
    <div>
      <div class="pname">
        <span class="chip {connected ? 'ok' : 'warn'}"><span class="dot"></span>{connected ? "Live" : "Not connected"}</span>
        <b title={binds.id}>{shown.name || plainName(binds.id)}</b>
      </div>
      {#if look}
        <PadView {look} {now} ontap={listen ? tapped : undefined} />
      {:else}
        <div class="wait muted small">
          {#if drawings.failed}The drawing didn't load.<button type="button" class="btn sm" onclick={loadDrawings}>Try again</button>
          {:else}Loading the drawing…{/if}
        </div>
      {/if}
      <div class="prow">
        <label class="muted small" for="pad-look">Drawing</label>
        <select class="sel" id="pad-look" disabled={!drawings.data} value={shown.picked}
                onchange={(e) => { binds.map.look = e.currentTarget.value; rememberHandheld(binds.map.look); saveBinds(); }}>
          <option value="auto">Automatic</option>
          {#each groups as g (g.maker)}
            <optgroup label={g.maker}>{#each g.looks as [k, name] (k)}<option value={k}>{name}</option>{/each}</optgroup>
          {/each}
          {#if drawings.data}<option value="generic">Other</option>{/if}
        </select>
        <button type="button" class="btn sm" disabled={!canRumble} onclick={rumble}>Rumble</button>
      </div>
      <div class="bvals">
        {#each now.b as v, i (i)}<span class:on={now.on[i]} style:--v={v} title={buttonName(i)}>{i}</span>{/each}
      </div>
      <h4>Deadzones</h4>
      <div class="dzs">
        {#each binds.map.dz as dz, i (i)}
          {@const v = now.a[i] ?? 0}
          <label class="dz"><span>{AXIS_NAMES[i]}</span>
            <span class="bar"><u style:left="{50 - dz / 2}%" style:width="{dz}%"></u><i class:in={Math.abs(v) * 100 <= dz}
              style:left={left(v)} style:width={width(v)}></i></span>
            <em>{num(v)}</em>
            <input type="range" min="0" max={DEADZONE_MAX} value={dz} aria-label="Deadzone, {AXIS_NAMES[i]}"
                   oninput={(e) => setDeadzone(i, Number(e.currentTarget.value))} />
            <b>{dz}%</b></label>
        {/each}
      </div>
    </div>

    <div class="acts">
      {#if listen}
        <p class="lhint"><span>{hint}</span><span class="spacer"></span>
          <button type="button" class="btn sm ghost" onclick={() => (listen = null)}>Cancel</button></p>
      {:else if said}
        <p class="lhint" class:warn={said.warn} role="status">{said.text}</p>
      {/if}
      {#each rows as a, i (a.id)}
        {#if firstOf(i)}
          <h4>{a.group}</h4>
          {#if a.kind === "axis"}
            <Seg class="schemes" label="Scheme" options={SCHEMES} value={scheme} onchange={(v) => { scheme = v; listen = null; }} />
          {/if}
        {/if}
        {#if a.kind === "axis"}
          {@const d = binds.map.axis[scheme][a.id]}
          {@const v = axisValue(scheme, a.id, now)}
          {@const on = listen?.id === a.id}
          <div class="act" class:first={firstOf(i)} class:hit={Math.abs(v) > 0.2}>
            <span class="an">{a.label}</span>
            <span class="binds">
              <button type="button" class="bind" class:none={!d} class:listen={on} onclick={() => listenFor(a.id, 0)}
                      title={d && "p" in d ? `${buttonName(d.p)} ${a.ends[0]}, ${buttonName(d.n)} ${a.ends[1]}` : undefined}>
                {!on ? bindName(d) : listen!.first === null ? "Move or press…" : `${buttonName(listen!.first)} / press…`}</button></span>
            <span class="lv"><i style:left={left(v)} style:width={width(v)}></i></span>
            <button type="button" class="btn sm inv" class:on={d?.inv} aria-pressed={!!d?.inv} disabled={!d}
                    onclick={() => toggleInvert(scheme, a.id)}>Invert</button>
          </div>
        {:else}
          {@const list = binds.map.press[a.id]}
          {@const adding = listen?.id === a.id && listen.k === -1}
          <div class="act" class:first={firstOf(i)} class:hit={list.some((d) => now.on[d.b])}>
            <span class="an">{a.label}</span>
            <span class="binds">
              {#each list as d, k (d.b)}
                {@const on = listen?.id === a.id && listen.k === k}
                <span class="bind" class:listen={on}>
                  <button type="button" onclick={() => listenFor(a.id, k)}>{on ? "Press…" : buttonName(d.b)}</button>
                  {#if !on && !(a.keepOne && list.length === 1)}
                    <button type="button" class="x" title="Remove" aria-label="Remove {buttonName(d.b)} from {a.label}"
                            onclick={() => { listen = null; unbindButton(a.id, k); }}>×</button>
                  {/if}
                </span>
              {/each}
              <button type="button" class="bind add" class:listen={adding} aria-label="Add a button for {a.label}"
                      onclick={() => listenFor(a.id, -1)}>{adding ? "Press…" : list.length ? "+" : "Add"}</button>
            </span>
          </div>
        {/if}
      {/each}
      <div class="pfoot">
        <p>The sticks don't drive while this is open. Pause still works, and always keeps one button.</p>
        <button type="button" class="btn sm" onclick={() => { resetBinds(); done({ text: "Back to the defaults.", warn: false }); }}>Reset</button>
      </div>
    </div>
  </div>
</Modal>

<style>
  .pgrid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 0 26px; padding-bottom: 10px; }
  h4 { margin: 14px 0 6px; font-size: 11px; text-transform: uppercase; letter-spacing: .05em; color: var(--muted); }
  .pname { display: flex; align-items: center; gap: 8px; margin: 4px 0 0; min-width: 0; }
  .pname .chip { flex: none; }
  .pname b { font-size: 14px; font-weight: 650; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .wait { margin: 12px 0 10px; min-height: 200px; display: flex; flex-direction: column; gap: 10px; align-items: center; justify-content: center;
    background: var(--bg); border: 1px solid var(--line); border-radius: 12px; }
  .prow { display: flex; align-items: center; gap: 8px; }
  .prow .sel { flex: 1 1 140px; min-width: 0; }
  .bvals { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 10px; }
  .bvals span { min-width: 28px; height: 24px; padding: 0 5px; display: grid; place-items: center; border-radius: 6px; font-size: 11.5px; font-weight: 650;
    border: 1px solid var(--line); color: var(--muted); background: color-mix(in srgb, var(--accent) calc(var(--v, 0) * 100%), var(--surface-2)); }
  .bvals span.on { color: var(--bg); border-color: var(--accent); }

  .dzs { display: grid; gap: 2px; }
  .dz { display: grid; grid-template-columns: 86px minmax(0, 1fr) 38px minmax(0, 1.1fr) 32px; gap: 8px; align-items: center;
    font-size: 12.5px; color: var(--muted); white-space: nowrap; }
  .dz em { font-style: normal; text-align: right; font-variant-numeric: tabular-nums; }
  .dz b { color: var(--text); font-weight: 600; text-align: right; font-variant-numeric: tabular-nums; }
  .dz input { accent-color: var(--accent); width: 100%; height: 28px; margin: 0; }
  .bar, .lv { position: relative; height: 8px; border-radius: 4px; background: var(--surface-2); border: 1px solid var(--line); }
  .bar::after, .lv::after { content: ""; position: absolute; left: 50%; top: -3px; bottom: -3px; border-left: 1px solid var(--line-2); }
  .bar i, .lv i { position: absolute; top: 0; bottom: 0; border-radius: 3px; background: var(--accent); }
  .bar i.in { background: var(--muted); }
  .bar u { position: absolute; top: -1px; bottom: -1px; background: color-mix(in srgb, var(--muted) 38%, transparent); }

  .acts h4:first-child { margin-top: 4px; }
  .acts :global(.schemes) { display: flex; margin-bottom: 4px; }
  .acts :global(.schemes button) { flex: 1; justify-content: center; }
  .act { display: flex; align-items: center; gap: 10px; padding: 7px 0; border-top: 1px solid var(--line); min-height: 46px; }
  .act.first { border-top: 0; }
  .an { flex: 0 0 104px; font-weight: 600; font-size: 14px; transition: color .08s; }
  .act.hit .an { color: var(--accent); }
  .binds { flex: 1; display: flex; flex-wrap: wrap; gap: 5px; min-width: 0; }
  .bind { height: 30px; min-width: 34px; border-radius: 99px; border: 1px solid var(--line-2); background: var(--surface-2); color: var(--text);
    font: inherit; font-size: 13px; font-weight: 600; display: inline-flex; align-items: center; justify-content: center; white-space: nowrap; }
  button.bind { padding: 0 11px; cursor: pointer; }
  .bind button { border: 0; background: none; color: inherit; font: inherit; height: 100%; padding: 0 11px; cursor: pointer; }
  .bind .x { color: var(--muted); font-size: 16px; line-height: 1; padding: 0 10px 0 5px; margin-left: -9px; }
  .bind .x:hover { color: var(--bad); }
  .bind.add { color: var(--muted); border-style: dashed; }
  .bind.none { color: var(--muted); font-weight: 500; }
  .bind.listen { border-color: var(--accent); border-style: solid; color: var(--accent); background: var(--accent-dim); animation: pulse 1s ease-in-out infinite; }
  @keyframes pulse { 50% { box-shadow: 0 0 0 4px var(--accent-dim); } }
  @media (prefers-reduced-motion: reduce) { .bind.listen { animation: none; } }
  .lv { flex: 0 0 46px; }
  .inv { height: 30px; padding: 0 10px; font-size: 12.5px; border-radius: 99px; }
  .inv.on { color: var(--accent); border-color: var(--accent); background: var(--accent-dim); }
  .lhint { position: sticky; top: 0; z-index: 2; min-height: 44px; display: flex; align-items: center; gap: 8px; margin: 0 0 4px; padding: 6px 12px;
    border-radius: var(--r-sm); background: var(--accent-dim); font-size: 13.5px; line-height: 1.35; text-wrap: balance; }
  .lhint.warn { background: color-mix(in srgb, var(--warn) 20%, var(--surface)); }
  .pfoot { display: flex; align-items: center; gap: 14px; margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--line); }
  .pfoot p { flex: 1; margin: 0; font-size: 14px; line-height: 1.45; text-wrap: balance; }
  @media (max-width: 720px) { .pgrid { grid-template-columns: minmax(0, 1fr); } .acts { margin-top: 16px; } }
  @media (max-width: 500px) { .act { gap: 8px; } .an { flex-basis: 84px; } .bind button { padding: 0 9px; } .bind .x { padding: 0 8px 0 4px; } }
  @media (max-height: 600px) { .act { min-height: 40px; padding: 5px 0; } }
</style>
