<!-- Drivers tab: the two motor driver boards, their settings, measurements,
     motor test and wiring (what CAN Bench can do). Firmware: Updates tab. -->
<script lang="ts">
  import { robot } from "../lib/robot.svelte";
  import { copyText } from "../lib/format";
  import { toast } from "../lib/log.svelte";
  import { battName } from "../lib/format";
  import {
    drv, SIDES, targets, linkText, linkClass, warnings, motorText, loopText, cogText, errorText, details, report, pairNotes,
    formsFrom, setPower, setLoop, setMotor, setCog, saveBoards, restartBoards, revertBoards, refresh, abort,
    identifyMotor, alignSensor, storeAlignment, clearAlignment, measureCogging, clearCogging,
    testHold, testRelease, testBoth, swapSides, reverseDirection, heardNodes, changeNode, type Forms, type Target,
  } from "../lib/drivers.svelte";
  import Card from "../lib/ui/Card.svelte";
  import Seg from "../lib/ui/Seg.svelte";
  import Icon from "../lib/ui/Icon.svelte";

  const m = $derived(robot.drivers);
  const balancing = $derived(robot.telemetry?.state === "balancing");
  const off = $derived(!robot.connected || !m || !!drv.busy || balancing);
  const notes = $derived(m ? pairNotes(m) : []);
  /** The board the forms and summaries follow (the left one for both). */
  const shown = $derived(m?.drv[targets()[0]]);

  // The forms follow the chosen board (the left one for both) until edited.
  let f = $state<Forms>({ battType: 2, cells: 3, lim: 1, p: 0, i: 0, tfMs: 0, cog: 0, pp: 0, r: 0, lMh: 0, kv: 0 });
  const edited = $state({ power: false, loop: false, motor: false, cog: false });
  $effect(() => {
    if (!m) return;
    const src = formsFrom(m.drv[targets()[0]]);
    const take = (keys: (keyof Forms)[]) => { for (const k of keys) if (src[k] !== undefined) f[k] = src[k]!; };
    if (!edited.power) take(["battType", "cells", "lim"]);
    if (!edited.loop) take(["p", "i", "tfMs"]);
    if (!edited.motor) take(["pp", "r", "lMh", "kv"]);
    if (!edited.cog) take(["cog"]);
  });
  function retarget(t: Target) {
    drv.target = t;
    edited.power = edited.loop = edited.motor = edited.cog = false;
  }
  const valid = (form: HTMLElement | null) => {
    const ok = !form || [...form.querySelectorAll("input")].every((i) => i.value !== "" && i.checkValidity());
    if (!ok) toast("Check the numbers", false);
    return ok;
  };
  async function apply(which: keyof typeof edited, e: Event) {
    if (!valid((e.currentTarget as HTMLElement).closest(".fields"))) return;
    if (which === "power" && f.battType <= 2 && f.cells < 2) { toast("Choose the number of cells", false); return; }
    const ok = await (which === "power" ? setPower : which === "loop" ? setLoop : which === "motor" ? setMotor : setCog)({ ...f });
    if (ok) edited[which] = false;
  }

  async function copyReport() {
    if (!m) return;
    const ok = await copyText(report(m));
    toast(ok ? "Copied" : "Copying isn't allowed here", ok);
  }

  const TARGETS: { value: Target; label: string }[] = [{ value: "both", label: "Both" }, { value: 0, label: "Left" }, { value: 1, label: "Right" }];
  let amps = $state(0.1);
  let nodeFrom = $state(1), nodeTo = $state(3);
  const heard = $derived(m ? heardNodes(m) : []);
  const strays = $derived(heard.filter((n) => n > 2));
</script>

{#if drv.busy || m?.upd.busy}
  <div class="job">
    <div class="row">
      <b class="grow">{m?.upd.busy ? `${SIDES[m.upd.node - 1] ?? "Node " + m.upd.node} firmware: ${m.upd.text}` : drv.job.text || drv.busy}</b>
      {#if !m?.upd.busy}<button type="button" class="btn danger sm" onclick={abort}>Stop</button>{/if}
    </div>
    <div class="bar-track"><div class="bar-fill" style:width="{m?.upd.busy ? m.upd.pct : drv.job.pct}%"></div></div>
  </div>
{/if}

{#if !m}
  <Card><p class="muted">Waiting for the boards' details from the robot...</p></Card>
{:else}
  <div class="boards">
    {#each m.drv as d, i (i)}
      <Card title={SIDES[i]} sub="node {d.node}">
        {#snippet head()}<span class="chip {linkClass(d)} right"><span class="dot"></span>{linkText(d)}</span>{/snippet}
        {#each warnings(d) as w (w)}<div class="callout bad">{w}</div>{/each}
        <dl class="kv">
          <dt>Firmware</dt><dd>{d.proto ? `${d.fw} · protocol ${d.proto}` : "-"}</dd>
          <dt>Supply</dt><dd>{d.v === null ? "-" : `${d.v.toFixed(2)} V`}{d.a === null ? "" : ` · ${d.a.toFixed(2)} A`}</dd>
          <dt>Battery</dt><dd>{battName(d.batt, d.cells)}</dd>
          <dt>Motor</dt><dd>{motorText(d)}</dd>
          <dt>Errors</dt><dd>{errorText(d)}</dd>
        </dl>
        <details class="more">
          <summary>All details</summary>
          <dl class="kv">{#each details(d).slice(1) as [k, v] (k)}<dt>{k}</dt><dd>{v}</dd>{/each}</dl>
        </details>
      </Card>
    {/each}
  </div>
  {#each notes as n (n)}<div class="callout info">{n}</div>{/each}

  <div class="apply">
    <span class="muted">Apply to</span>
    <Seg label="Apply to" value={drv.target} onchange={retarget} options={TARGETS} />
    <span class="spacer"></span>
    {#if balancing}<span class="warn-t small">Pause the robot first</span>{/if}
  </div>

  <div class="grid2">
    <div>
      <Card title="Power" sub={shown ? `${battName(shown.batt, shown.cells)} · ${shown.lim ?? "-"} A` : ""} foldKey="drivers/power"
            help="On a bench supply choose DC supply. With a battery set, the boards warn when it is low and won't start the motors on a low one; they never stop a running motor for it. Current limit: the most each motor gets.">
        <div class="fields" oninput={() => (edited.power = true)}>
          <div class="field"><label for="bt">Battery</label>
            <select id="bt" bind:value={f.battType} onchange={() => (edited.power = true)}>
              <option value={2}>Li-Ion</option><option value={0}>LiPo</option><option value={1}>LiHV</option>
              <option value={3}>DC supply</option><option value={4}>Not set</option></select></div>
          <div class="field"><label for="bc">Cells</label>
            <select id="bc" bind:value={f.cells} disabled={f.battType > 2} onchange={() => (edited.power = true)}>
              <option value={0}>-</option>{#each [2, 3, 4, 5] as c (c)}<option value={c}>{c}</option>{/each}</select></div>
          <div class="field"><label for="lim">Current limit (A)</label>
            <input id="lim" type="number" inputmode="decimal" min="0.05" max="8" step="any" bind:value={f.lim} /></div>
          <button type="button" class="btn" disabled={off} onclick={(e) => apply("power", e)}>Set</button>
        </div>
      </Card>
      <Card title="Current loop" sub={shown ? loopText(shown) : ""} foldKey="drivers/loop" open={false}
            help="How fast the motor current follows the balance controller. Identify motor sets it to suit the motor. Too much P makes the motors whine.">
        <div class="fields" oninput={() => (edited.loop = true)}>
          <div class="field"><label for="cp">P</label><input id="cp" type="number" inputmode="decimal" min="0" max="50" step="any" bind:value={f.p} /></div>
          <div class="field"><label for="ci">I</label><input id="ci" type="number" inputmode="decimal" min="0" max="100000" step="any" bind:value={f.i} /></div>
          <div class="field"><label for="ct">Filter (ms)</label><input id="ct" type="number" inputmode="decimal" min="0" max="10" step="any" bind:value={f.tfMs} /></div>
          <button type="button" class="btn" disabled={off} onclick={(e) => apply("loop", e)}>Set</button>
        </div>
      </Card>
      <Card title="Motor" sub={shown ? motorText(shown) : ""} foldKey="drivers/motor" open={false}
            help="Normally measured with Identify motor. Changing the pole pairs clears the stored alignment and the anti-cogging table.">
        <div class="fields" oninput={() => (edited.motor = true)}>
          <div class="field"><label for="pp">Pole pairs</label><input id="pp" type="number" inputmode="numeric" min="1" max="60" step="1" bind:value={f.pp} /></div>
          <div class="field"><label for="mr">R (Ω)</label><input id="mr" type="number" inputmode="decimal" min="0.01" max="100" step="any" bind:value={f.r} /></div>
          <div class="field"><label for="ml">L (mH)</label><input id="ml" type="number" inputmode="decimal" min="0" max="100" step="any" bind:value={f.lMh} /></div>
          <div class="field"><label for="kv">Kv (rpm/V)</label><input id="kv" type="number" inputmode="decimal" min="0" max="10000" step="any" bind:value={f.kv} /></div>
          <button type="button" class="btn" disabled={off} onclick={(e) => apply("motor", e)}>Set</button>
        </div>
      </Card>
      <Card title="Anti-cogging" sub={shown ? cogText(shown) : ""} foldKey="drivers/cog" open={false}
            help="Cancels the bumps from the magnets pulling on the stator teeth. A board without a table needs Measure anti-cogging (Calibrate) first.">
        <div class="fields">
          <div class="field"><label for="cm">Mode</label>
            <select id="cm" bind:value={f.cog} onchange={() => (edited.cog = true)}>
              <option value={0}>Off</option><option value={1}>On</option><option value={2}>Slots only</option></select></div>
          <button type="button" class="btn" disabled={off} onclick={(e) => apply("cog", e)}>Set</button>
        </div>
      </Card>
      <Card>
        <p class="muted small top">Set works at once. Save & restart keeps it: the motors stop and the boards restart.</p>
        <div class="actionbar">
          <button type="button" class="btn ghost" onclick={copyReport}><Icon name="copy" />Copy report</button>
          <button type="button" class="btn ghost" disabled={off} onclick={() => { edited.power = edited.loop = edited.motor = edited.cog = false; refresh(); }}><Icon name="refresh" />Read again</button>
          <button type="button" class="btn" disabled={off} onclick={restartBoards}>Restart</button>
          <button type="button" class="btn" disabled={off} onclick={() => { edited.power = edited.loop = edited.motor = edited.cog = false; revertBoards(); }}>Revert</button>
          <button type="button" class="btn primary" disabled={off} onclick={saveBoards}>Save & restart</button>
        </div>
      </Card>
    </div>
    <div>
      <Card title="Calibrate" sub="the board turns the wheel" foldKey="drivers/calibrate">
        <div class="callout">⚠ Lift the robot so the wheels turn freely. Stop, Pause or BOOT ends it.</div>
        <div class="row">
          <button type="button" class="btn" disabled={off} onclick={identifyMotor} title="R, L, pole pairs, Kv and the current loop. 20 s, up to 1 A and 25 rad/s.">Identify motor</button>
          <button type="button" class="btn" disabled={off} onclick={alignSensor} title="After the motor, magnet or sensor was moved">Align sensor</button>
        </div>
        <div class="row gap">
          <button type="button" class="btn" disabled={off} onclick={() => measureCogging(false)} title="One slow turn each way, a minute per board">Measure anti-cogging</button>
          <button type="button" class="btn ghost" disabled={off} onclick={() => measureCogging(true)}>Refine</button>
          <button type="button" class="btn ghost" disabled={off} onclick={clearCogging}>Clear table</button>
        </div>
        <details class="more">
          <summary>Alignment by hand</summary>
          <div class="row gap">
            <button type="button" class="btn sm" disabled={off} onclick={storeAlignment}>Store this start's alignment</button>
            <button type="button" class="btn sm ghost" disabled={off} onclick={clearAlignment}>Clear the stored one</button>
          </div>
        </details>
        {#if drv.result}<p class="result">{drv.result}</p>{/if}
      </Card>
      <Card title="Motor test" sub="hold to turn, up to 0.5 A" foldKey="drivers/test" open={false}
            help="The robot's safety cut-outs apply, so nothing turns while it lies down. Check both runs each wheel forwards and back and checks its direction.">
        <div class="callout">⚠ Prop it upright with the wheels off the ground.</div>
        <div class="row">
          <div class="field amps"><label for="ta">Current (A)</label>
            <input id="ta" type="number" inputmode="decimal" min="0.03" max="0.5" step="any" bind:value={amps} /></div>
          {#each [[-1, "Hold: back"], [1, "Hold: forwards"]] as [sign, label] (sign)}
            <button type="button" class="btn hold" disabled={!robot.connected || balancing}
                    onpointerdown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); testHold(+sign, amps); }}
                    onpointerup={testRelease} onpointercancel={testRelease} onlostpointercapture={testRelease}
                    oncontextmenu={(e) => e.preventDefault()}>{label}</button>
          {/each}
          <button type="button" class="btn primary" disabled={off} onclick={() => testBoth(amps)}>Check both</button>
        </div>
      </Card>
      <Card title="Wiring" sub="side, direction, node" foldKey="drivers/wiring" open={false}
            help="For after rewiring. A wrong direction makes the robot drive itself over: run Check both before balancing. Reverse applies to the board chosen under Apply to.">
        <div class="row">
          <button type="button" class="btn" disabled={off} onclick={swapSides}><Icon name="swap" />Swap left and right</button>
          <button type="button" class="btn" disabled={off || drv.target === "both"} onclick={reverseDirection}
                  title={drv.target === "both" ? "Choose Left or Right under Apply to" : ""}>Reverse direction</button>
        </div>
        <div class="fields gap">
          <div class="field"><label for="nf">Board at node</label>
            <select id="nf" bind:value={nodeFrom}>{#each heard as n (n)}<option value={n}>{n}</option>{/each}</select></div>
          <div class="field"><label for="nt">becomes</label>
            <select id="nt" bind:value={nodeTo}>{#each Array.from({ length: 15 }, (_, k) => k + 1) as n (n)}<option value={n}>{n}</option>{/each}</select></div>
          <button type="button" class="btn" disabled={off} onclick={() => changeNode(nodeFrom, nodeTo)}>Change</button>
        </div>
        <p class="muted small">The robot drives node 1 (left) and node 2 (right).{strays.length ? ` Also on the bus: node ${strays.join(", ")}.` : ""}</p>
      </Card>
    </div>
  </div>
{/if}

<style>
  .job {
    position: sticky; top: calc(var(--bar) + 8px); z-index: 6; background: var(--surface); border: 1px solid var(--accent);
    border-radius: var(--r); padding: 12px 14px; margin-bottom: 14px; box-shadow: 0 8px 24px var(--shadow);
  }
  .job .bar-track { margin-top: 10px; }
  .grow { flex: 1; min-width: 0; }
  .boards { display: grid; grid-template-columns: 1fr 1fr; gap: 0 14px; }
  .right { margin-left: auto; }
  .more { margin-top: 10px; }
  .more summary { cursor: pointer; color: var(--muted); font-size: 13px; font-weight: 600; }
  .more .kv { margin-top: 8px; font-size: 13px; }
  .apply {
    position: sticky; top: calc(var(--bar) + 8px); z-index: 5; display: flex; align-items: center; gap: 10px; margin-bottom: 14px;
    background: var(--glass-2); border: 1px solid var(--line); border-radius: var(--r); padding: 8px 12px; backdrop-filter: blur(8px);
  }
  .gap { margin-top: 10px; }
  .top { margin: 0 0 10px; }
  .actionbar { display: flex; gap: 8px; flex-wrap: wrap; justify-content: flex-end; }
  .amps { width: 110px; }
  .hold { touch-action: none; user-select: none; -webkit-user-select: none; }
  .result { margin: 12px 0 0; font-size: 14px; }
  @media (orientation: portrait) and (max-width: 700px) {
    .boards { grid-template-columns: 1fr; }
    .apply { top: calc(var(--bar) + 6px); }
  }
  @media (orientation: landscape) and (max-height: 600px) {
    .job, .apply { top: calc(var(--bar) + 4px); }
  }
</style>
