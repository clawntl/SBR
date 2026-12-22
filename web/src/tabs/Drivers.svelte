<!-- Drivers tab: the two motor driver boards around a drawing of the robot,
     their settings and set-up as lists; each row opens a dialog with a
     drawing of what it does (mockup 2026-12-17). Firmware: Updates tab.
     Another device the owner: view only, and the dialogs read-only. -->
<script lang="ts">
  import { robot } from "../lib/robot.svelte";
  import { copyText, battName, steady } from "../lib/format";
  import { toast } from "../lib/log.svelte";
  import * as dw from "../lib/drawings";
  import {
    drv, SIDES, targets, linkText, linkClass, warnings, motorText, loopText, cogText, errorText, details, report, pairNotes,
    formsFrom, setPower, setLoop, setMotor, setCog, saveBoards, restartBoards, revertBoards, refresh, abort,
    identifyMotor, alignSensor, storeAlignment, clearAlignment, measureCogging, clearCogging,
    testHold, testRelease, testBoth, swapSides, reverseDirection, heardNodes, changeNode, type Forms, type Target,
  } from "../lib/drivers.svelte";
  import type { Driver } from "../lib/types";
  import Card from "../lib/ui/Card.svelte";
  import Seg from "../lib/ui/Seg.svelte";
  import Icon from "../lib/ui/Icon.svelte";
  import Modal from "../lib/ui/Modal.svelte";
  import { dev } from "../lib/dev.svelte";
  import { canChange } from "../lib/people.svelte";

  const m = $derived(robot.drivers);
  const balancing = $derived(robot.telemetry?.state === "balancing");
  const view = $derived(!canChange());
  const off = $derived(!robot.connected || !m || !!drv.busy || balancing || view);
  const notes = $derived(m ? pairNotes(m).filter((n) => !n.startsWith("Not saved")) : []);
  const unsaved = $derived(!!m?.drv.some((d) => d.cfg !== null && d.cfg & 8));

  /** Each board's text for a row; both shown when they differ. */
  function both(fn: (d: Driver) => string): { text: string; diff: string } {
    if (!m) return { text: "-", diff: "" };
    const [a, b] = m.drv.map(fn);
    return a === b ? { text: a, diff: "" } : { text: a, diff: `left ${a}, right ${b}` };
  }
  const powerText = (d: Driver) => `${battName(d.batt, d.cells)} · motor limit ${d.lim === null ? "-" : +d.lim.toFixed(2) + " A"}`;
  const cogMode = (d: Driver) => d.cog === null ? "-" : ["Off", "On", "Slots only"][d.cog] ?? "?";
  const table = (d: Driver) => d.cog_[2] & 8 ? "measure again" : d.cog_[2] & 1 ? `bumps ${d.cog_[3] * 4} mA` : "none yet";
  const num = (v: number | null, whole: number, dp: number, sign = true) => (v === null ? "-" : steady(v, whole, dp, sign));

  // ---- Dialogs
  type Dlg = "" | "power" | "motor" | "loop" | "cogmode" | "identify" | "align" | "cog" | "test" | "wiring" | "details" | "boards";
  let dlg = $state<Dlg>("");
  let lifted = $state(false);
  let f = $state<Forms>({ battType: 2, cells: 3, lim: 1, p: 0, i: 0, tfMs: 0, cog: 0, pp: 0, r: 0, lMh: 0, kv: 0 });
  /** The forms start from the chosen board (the left one for both). */
  function load() {
    if (!m) return;
    const src = formsFrom(m.drv[targets()[0]]);
    for (const k of Object.keys(src) as (keyof Forms)[]) if (src[k] !== undefined) f[k] = src[k]!;
  }
  function open(d: Dlg) { lifted = false; load(); dlg = d; }
  const close = () => { testRelease(); dlg = ""; };
  function retarget(t: Target) { drv.target = t; load(); }
  const TARGETS: { value: Target; label: string }[] = [{ value: "both", label: "Both" }, { value: 0, label: "Left" }, { value: 1, label: "Right" }];

  let body = $state<HTMLElement>();
  async function set(fn: (f: Forms) => Promise<boolean>) {
    if (body && ![...body.querySelectorAll("input")].every((i) => i.value !== "" && i.checkValidity())) { toast("Check the numbers", false); return; }
    if (fn === setPower && f.battType <= 2 && f.cells < 2) { toast("Choose the number of cells", false); return; }
    if (await fn({ ...f })) dlg = "";
  }
  /** A procedure from its dialog: the dialog closes and the bar at the top shows it. */
  function run(fn: () => Promise<unknown>) { dlg = ""; fn(); }

  const BATTS = [{ value: 2, label: "Li-Ion" }, { value: 0, label: "LiPo" }, { value: 1, label: "LiHV" }, { value: 3, label: "DC supply" }];
  const CELLS = [2, 3, 4, 5].map((c) => ({ value: c, label: String(c) }));
  const COGS = [{ value: 0, label: "Off" }, { value: 1, label: "On" }, { value: 2, label: "Slots only" }];

  let amps = $state(0.1);
  let holding = $state(0);
  let nodeFrom = $state(1), nodeTo = $state(3);
  const heard = $derived(m ? heardNodes(m) : []);
  const strays = $derived(heard.filter((n) => n > 2));

  async function copyReport() {
    if (!m) return;
    const ok = await copyText(report(m));
    toast(ok ? "Copied" : "Copying isn't allowed here", ok);
  }
</script>

{#snippet applyTo()}
  <div class="r2"><span class="lab">Apply to</span><Seg label="Apply to" value={drv.target} onchange={retarget} options={TARGETS} /></div>
{/snippet}
{#snippet isLifted(text: string)}
  <label class="confirm"><input type="checkbox" bind:checked={lifted} /><span>{text}</span></label>
{/snippet}
{#snippet setFoot(fn: (f: Forms) => Promise<boolean>)}
  <button type="button" class="btn ghost" onclick={close}>Cancel</button>
  <button type="button" class="btn primary" disabled={off} onclick={() => set(fn)}>Set</button>
{/snippet}
{#snippet jobLine()}
  {#if drv.busy}
    <div class="dlgjob"><b>{drv.job.text || drv.busy}</b>
      <div class="bar-track"><div class="bar-fill" style:width="{drv.job.pct}%"></div></div></div>
  {/if}
{/snippet}

{#if drv.busy || m?.upd.busy}
  <div class="job">
    <div class="row">
      <b class="grow">{m?.upd.busy ? `${SIDES[m.upd.node - 1] ?? "Node " + m.upd.node} firmware: ${m.upd.text}` : drv.job.text || drv.busy}</b>
      {#if !m?.upd.busy && !view}<button type="button" class="btn danger sm" onclick={abort}>Stop</button>{/if}
    </div>
    <div class="bar-track"><div class="bar-fill" style:width="{m?.upd.busy ? m.upd.pct : drv.job.pct}%"></div></div>
  </div>
{/if}

{#if !m}
  <Card><p class="muted">Waiting for the boards' details from the robot...</p></Card>
{:else}
  <Card title="Motor drivers">
    {#snippet head()}{#if dev.on}<span class="spacer"></span><button type="button" class="btn sm" onclick={() => open("details")}>Details</button>{/if}{/snippet}
    <div class="ov">
      {#each m.drv as d, i (i)}
        <div class="brd" class:bad={linkClass(d) === "bad"} style:order={i * 2}>
          <div class="bh"><b>{SIDES[i]}</b><span class="muted small">node {d.node}</span>
            <span class="chip {linkClass(d)}"><span class="dot"></span>{linkText(d)}</span></div>
          <div class="nums">
            <div><div class="k">Supply</div><div class="v">{num(d.v, 2, 2, false)}<small>V</small></div></div>
            <div><div class="k">Motor</div><div class="v">{num(d.iq, 1, 2)}<small>A</small></div></div>
            <div><div class="k">Speed</div><div class="v">{num(d.w, 3, 1)}<small>rad/s</small></div></div>
          </div>
          <div class="ft">{d.proto ? `Firmware ${d.fw}` : "Firmware -"} · {d.errs ? errorText(d) : "no errors"}</div>
          {#each warnings(d) as w (w)}<div class="warnl">{w}</div>{/each}
        </div>
      {/each}
      <div class="robot" style:order="1">{@html dw.rear(m.drv.map(linkClass))}</div>
    </div>
    {#each notes as n (n)}<div class="callout info gapt">{n}</div>{/each}
  </Card>

  <div class="drv2">
    <Card title="Settings" class="flexcol" lock="Pause to change the drivers' settings." {view}>
      {#snippet head()}<span class="spacer"></span>
        <button type="button" class="iconbtn" title="More" aria-label="More" onclick={() => open("boards")}><Icon name="more" /></button>{/snippet}
      <div class="lst">
        {#each [
          { k: "power", t: "Power", s: both(powerText), ic: "batt", dev: false },
          { k: "motor", t: "Motor", s: both(motorText), ic: "motor", dev: true },
          { k: "loop", t: "Current loop", s: both(loopText), ic: "loop", dev: true },
          { k: "cogmode", t: "Anti-cogging", s: both(cogMode), ic: "cog", dev: false },
        ] as r (r.k)}
          {@const locked = r.dev && !dev.on}
          <button type="button" class="li" disabled={locked} onclick={() => open(r.k as Dlg)}>
            <span class="ic">
              {#if r.ic === "batt"}<svg viewBox="0 0 24 24"><rect x="2.5" y="7" width="17" height="10" rx="2" /><path d="M21.5 10.5v3M7 10v4M11 10v4M15 10v4" /></svg>
              {:else if r.ic === "motor"}<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="3" /><path d="M12 3.5v3M12 17.5v3M3.5 12h3M17.5 12h3" /></svg>
              {:else if r.ic === "loop"}<svg viewBox="0 0 24 24"><path d="M3 18h4V7h14" stroke-dasharray="2.5 2.5" /><path d="M3 18h4c2 0 2-10 5-10.5S16 7 21 7" /></svg>
              {:else}<svg viewBox="0 0 24 24"><path d="M2.5 9q2-4 4 0t4 0 4 0 4 0 4 0" /><path d="M2.5 16.5h19" /></svg>{/if}
            </span>
            <span class="tx"><div class="tt">{r.t}</div>
              <div class="ts">{#if r.s.diff}<span class="diff">{r.s.diff}</span>{:else}{r.s.text}{/if}</div></span>
            {#if locked}<span class="devtag">Developer mode</span>{:else}<span class="chev"></span>{/if}
          </button>
        {/each}
      </div>
      <div class="cardfoot savefoot" class:dirty={unsaved}>
        {#if unsaved}
          <span class="note">Not saved: lost when the boards restart</span>
          <button type="button" class="btn" disabled={off} onclick={revertBoards}>Revert</button>
          <button type="button" class="btn primary" disabled={off} onclick={saveBoards}>Save & restart</button>
        {:else}
          <span class="note"><span class="tick">✓</span>Saved on both boards</span>
        {/if}
      </div>
    </Card>

    <Card title="Set-up" class="flexcol" lock="Pause to run the set-up." {view}>
      <div class="lst">
        <button type="button" class="li" onclick={() => open("identify")}>{@html dw.thIdentify()}
          <span class="tx"><div class="tt">Identify motor</div></span><span class="chev"></span></button>
        <button type="button" class="li" onclick={() => open("align")}>{@html dw.thAlign()}
          <span class="tx"><div class="tt">Align sensor</div><div class="ts">After moving the motor, magnet or sensor</div></span><span class="chev"></span></button>
        <button type="button" class="li" onclick={() => open("cog")}>{@html dw.thCog()}
          <span class="tx"><div class="tt">Anti-cogging table</div><div class="ts">Left: {table(m.drv[0])} · Right: {table(m.drv[1])}</div></span><span class="chev"></span></button>
        <button type="button" class="li" onclick={() => open("test")}>{@html dw.thTest()}
          <span class="tx"><div class="tt">Motor test</div></span><span class="chev"></span></button>
        <button type="button" class="li" onclick={() => open("wiring")}>{@html dw.thWiring()}
          <span class="tx"><div class="tt">Wiring</div><div class="ts">Sides, directions and node numbers</div></span><span class="chev"></span></button>
      </div>
      {#if drv.result}<div class="cardfoot"><span class="grow result">{drv.result}</span>
        <button type="button" class="btn sm ghost" onclick={() => (drv.result = "")}>Clear</button></div>{/if}
    </Card>
  </div>

  {#if dlg === "power"}
    <Modal title="Power" {view} onclose={close}>
      <div bind:this={body}>
        {@html dw.batt(f.battType, f.cells)}
        <div class="r2"><span class="lab">Battery</span><Seg label="Battery" value={f.battType} onchange={(v) => (f.battType = v)} options={BATTS} /></div>
        {#if f.battType <= 2}<div class="r2"><span class="lab">Cells</span><Seg label="Cells" value={f.cells} onchange={(v) => (f.cells = v)} options={CELLS} /></div>{/if}
        <div class="r2"><label class="lab" for="lim">Motor limit</label>
          <div class="sl grow"><input id="lim" type="range" min="0.1" max="8" step="0.05" bind:value={f.lim} /><b>{(+f.lim).toFixed(2)} A</b></div></div>
        {@render applyTo()}
        <p class="fine">Motor limit: the board never drives its motor harder than this. Balancing uses the lower of this and Tune's current limit per wheel.</p>
        <p class="fine">On a bench supply, choose DC supply. A low battery stops the motors starting, never running.</p>
      </div>
      {#snippet actions()}{@render setFoot(setPower)}{/snippet}
    </Modal>
  {:else if dlg === "motor"}
    <Modal title="Motor" {view} onclose={close}>
      <div bind:this={body}>
        {@html dw.motor(f.pp, f.kv, f.r, f.lMh)}
        <div class="fields">
          <div class="field"><label for="pp">Pole pairs</label><input id="pp" type="number" inputmode="numeric" min="1" max="60" step="1" bind:value={f.pp} /></div>
          <div class="field"><label for="mr">R (Ω)</label><input id="mr" type="number" inputmode="decimal" min="0.01" max="100" step="any" bind:value={f.r} /></div>
          <div class="field"><label for="ml">L (mH)</label><input id="ml" type="number" inputmode="decimal" min="0" max="100" step="any" bind:value={f.lMh} /></div>
          <div class="field"><label for="kv">Kv (rpm/V)</label><input id="kv" type="number" inputmode="decimal" min="0" max="10000" step="any" bind:value={f.kv} /></div>
        </div>
        {@render applyTo()}
        <p class="fine">Changing the pole pairs clears the alignment and the anti-cogging table.</p>
      </div>
      {#snippet actions()}{@render setFoot(setMotor)}{/snippet}
    </Modal>
  {:else if dlg === "loop"}
    <Modal title="Current loop" {view} onclose={close}>
      <div bind:this={body}>
        {@html dw.loop(f.tfMs)}
        <div class="fields">
          <div class="field"><label for="cp">P</label><input id="cp" type="number" inputmode="decimal" min="0" max="50" step="any" bind:value={f.p} /></div>
          <div class="field"><label for="ci">I</label><input id="ci" type="number" inputmode="decimal" min="0" max="100000" step="any" bind:value={f.i} /></div>
          <div class="field"><label for="ct">Filter (ms)</label><input id="ct" type="number" inputmode="decimal" min="0" max="10" step="any" bind:value={f.tfMs} /></div>
        </div>
        {@render applyTo()}
        <p class="fine">Too much P makes the motors whine.</p>
      </div>
      {#snippet actions()}{@render setFoot(setLoop)}{/snippet}
    </Modal>
  {:else if dlg === "cogmode"}
    <Modal title="Anti-cogging" {view} onclose={close}>
      <div bind:this={body}>
        {@html dw.cog()}
        <div class="r2"><span class="lab">Mode</span><Seg label="Mode" value={f.cog} onchange={(v) => (f.cog = v)} options={COGS} /></div>
        {@render applyTo()}
        {#if m.drv.some((d) => !(d.cog_[2] & 1))}<p class="fine">Needs a table first (Set-up, Anti-cogging table).</p>{/if}
      </div>
      {#snippet actions()}{@render setFoot(setCog)}{/snippet}
    </Modal>
  {:else if dlg === "identify"}
    <Modal title="Identify motor" {view} onclose={close}>
      {@html dw.lifted()}
      <p class="lead">Measures each motor and sets the current loop to suit. Up to 1 A and 25 rad/s, about 20 s a board.{unsaved ? " Unsaved changes are lost." : ""}</p>
      {@render applyTo()}
      {@render isLifted("The robot is lifted and both wheels turn freely")}
      {#snippet actions()}
        <button type="button" class="btn ghost" onclick={close}>Cancel</button>
        <button type="button" class="btn primary" disabled={off || !lifted} onclick={() => run(() => identifyMotor(true))}>Start</button>
      {/snippet}
    </Modal>
  {:else if dlg === "align"}
    <Modal title="Align sensor" {view} onclose={close}>
      {@html dw.lifted()}
      <p class="lead">The wheel turns a little and the board restarts twice.</p>
      {@render applyTo()}
      {@render isLifted("The robot is lifted and both wheels turn freely")}
      <details class="more">
        <summary>Alignment by hand</summary>
        <div class="r2">
          <button type="button" class="btn sm" disabled={off || !dev.on} onclick={() => run(storeAlignment)}>Store this start's alignment</button>
          <button type="button" class="btn sm ghost" disabled={off || !dev.on} onclick={() => run(clearAlignment)}>Clear the stored one</button>
          {#if !dev.on}<span class="devtag">Developer mode</span>{/if}
        </div>
      </details>
      {#snippet actions()}
        <button type="button" class="btn ghost" onclick={close}>Cancel</button>
        <button type="button" class="btn primary" disabled={off || !lifted} onclick={() => run(() => alignSensor(true))}>Start</button>
      {/snippet}
    </Modal>
  {:else if dlg === "cog"}
    <Modal title="Anti-cogging table" {view} onclose={close}>
      {@html dw.cog()}
      <table class="det"><tbody>
        {#each m.drv as d, i (i)}<tr><th>{SIDES[i]}</th><td>{cogText(d)}</td></tr>{/each}
      </tbody></table>
      <p class="lead gapt">Turns each wheel slowly once each way, about a minute a board. Refine adds another pass.</p>
      {@render applyTo()}
      {@render isLifted("The robot is lifted and both wheels turn freely")}
      {#snippet actions()}
        <button type="button" class="btn ghost" disabled={off} onclick={() => run(clearCogging)}>Clear table</button>
        <span class="spacer"></span>
        <button type="button" class="btn" disabled={off || !lifted} onclick={() => run(() => measureCogging(true, true))}>Refine</button>
        <button type="button" class="btn primary" disabled={off || !lifted} onclick={() => run(() => measureCogging(false, true))}>Measure</button>
      {/snippet}
    </Modal>
  {:else if dlg === "test"}
    <Modal title="Motor test" done {view} onclose={close}>
      {@html dw.lifted()}
      {@render isLifted("The robot is propped upright with the wheels off the ground")}
      <div class="r2"><span class="lab">Wheel</span><Seg label="Wheel" value={drv.target} onchange={retarget} options={TARGETS} /></div>
      <div class="r2"><label class="lab" for="ta">Current</label>
        <div class="sl grow"><input id="ta" type="range" min="0.03" max="0.5" step="0.01" bind:value={amps} /><b>{(+amps).toFixed(2)} A</b></div></div>
      <div class="holds">
        {#each [[-1, "◀ Hold: back"], [1, "Hold: forwards ▶"]] as [sign, label] (sign)}
          <button type="button" class="btn hold" class:on={holding === +sign} disabled={!lifted || !robot.connected || balancing || !!drv.busy || view}
                  onpointerdown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); holding = +sign; testHold(+sign, amps); }}
                  onpointerup={() => { holding = 0; testRelease(); }} onpointercancel={() => { holding = 0; testRelease(); }}
                  onlostpointercapture={() => { holding = 0; testRelease(); }}
                  oncontextmenu={(e) => e.preventDefault()}>{label}</button>
        {/each}
      </div>
      {@render jobLine()}
      {#if drv.result && !drv.busy}<p class="fine">{drv.result}</p>{/if}
      {#snippet actions()}
        <button type="button" class="btn primary" disabled={off || !lifted} onclick={() => testBoth(amps, true)}>Check both</button>
      {/snippet}
    </Modal>
  {:else if dlg === "wiring"}
    <Modal title="Wiring" done {view} onclose={close}>
      {@html dw.top([m.drv[0].node, m.drv[1].node])}
      <p class="fine center">Seen from above. Green: forwards.</p>
      <div class="r2"><span class="lab">Sides</span>
        <button type="button" class="btn sm" disabled={off} onclick={swapSides}><Icon name="swap" />Swap left and right</button></div>
      <div class="r2"><span class="lab">Direction</span>
        <button type="button" class="btn sm" disabled={off} onclick={() => reverseDirection(0)}>Reverse left</button>
        <button type="button" class="btn sm" disabled={off} onclick={() => reverseDirection(1)}>Reverse right</button></div>
      <div class="r2"><span class="lab">Node</span>
        <label class="small" for="nf">board at</label>
        <select id="nf" class="sel" disabled={!dev.on} bind:value={nodeFrom}>{#each heard as n (n)}<option value={n}>{n}</option>{/each}</select>
        <label class="small" for="nt">becomes</label>
        <select id="nt" class="sel" disabled={!dev.on} bind:value={nodeTo}>{#each Array.from({ length: 15 }, (_, k) => k + 1) as n (n)}<option value={n}>{n}</option>{/each}</select>
        <button type="button" class="btn sm" disabled={off || !dev.on} onclick={() => changeNode(nodeFrom, nodeTo)}>Change</button>
        {#if !dev.on}<span class="devtag">Developer mode</span>{/if}</div>
      {@render jobLine()}
      {#if strays.length}<p class="fine">Also on the bus: node {strays.join(", ")}. The robot uses nodes 1 and 2.</p>{/if}
      <p class="fine">A reversed wheel drives the robot over: run Check both (Motor test) before balancing.</p>
    </Modal>
  {:else if dlg === "details"}
    <Modal title="Details" done wide onclose={close}>
      <table class="det">
        <thead><tr><th></th>{#each SIDES as s (s)}<th>{s}</th>{/each}</tr></thead>
        <tbody>
          {#each details(m.drv[0]).map(([k], r) => [k, details(m.drv[0])[r][1], details(m.drv[1])[r][1]]) as [k, a, b] (k)}
            <tr><th>{k}</th><td>{a}</td><td>{b}</td></tr>
          {/each}
        </tbody>
      </table>
      {#snippet actions()}{#if dev.on}<button type="button" class="btn" onclick={copyReport}><Icon name="copy" />Copy report</button>{/if}{/snippet}
    </Modal>
  {:else if dlg === "boards"}
    <Modal title="Boards" done {view} onclose={close}>
      <div class="lst">
        <div class="li"><span class="tx"><div class="tt">Read again</div></span>
          <button type="button" class="btn sm" disabled={off} onclick={() => { refresh(); toast("Reading"); }}><Icon name="refresh" />Read</button></div>
        <div class="li"><span class="tx"><div class="tt">Restart</div><div class="ts">Unsaved changes are lost.</div></span>
          <button type="button" class="btn sm" disabled={off} onclick={() => run(restartBoards)}>Restart</button></div>
        {#if dev.on}<div class="li"><span class="tx"><div class="tt">Copy report</div></span>
          <button type="button" class="btn sm" onclick={copyReport}><Icon name="copy" />Copy</button></div>{/if}
      </div>
    </Modal>
  {/if}
{/if}

<style>
  .job {
    position: sticky; top: calc(var(--bar) + 8px); z-index: 6; background: var(--surface); border: 1px solid var(--accent);
    border-radius: var(--r); padding: 12px 14px; margin-bottom: 14px; box-shadow: 0 8px 24px var(--shadow);
  }
  .job .bar-track { margin-top: 10px; }
  .grow { flex: 1; min-width: 0; }
  .gapt { margin: 12px 0 0; }
  .center { text-align: center; margin: 0 0 6px; }
  .ov { display: grid; grid-template-columns: minmax(0, 1fr) 220px minmax(0, 1fr); gap: 14px; align-items: center; }
  .robot { text-align: center; }
  .robot :global(svg) { width: 220px; height: 150px; margin: 0 auto; }
  .brd { background: var(--surface-2); border: 1px solid var(--line); border-radius: var(--r-sm); padding: 10px 12px; min-width: 0; }
  .brd.bad { border-color: var(--bad); }
  .bh { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .bh b { font-size: 15px; }
  .bh .chip { margin-left: auto; height: 26px; }
  .nums { display: grid; grid-template-columns: repeat(auto-fit, minmax(66px, 1fr)); gap: 6px 10px; margin: 8px 0 6px; }
  .nums .k { font-size: 10.5px; color: var(--muted); text-transform: uppercase; letter-spacing: .04em; font-weight: 600; }
  .nums .v { font-size: 17px; font-weight: 650; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .nums .v small { font-size: 12px; color: var(--muted); font-weight: 500; margin-left: 2px; }
  .ft { font-size: 12.5px; color: var(--muted); }
  .warnl { color: var(--bad); font-size: 12.5px; margin-top: 4px; }
  /* Settings and Set-up side by side end level */
  .drv2 { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 0 14px; align-items: stretch; }
  .savefoot .note { flex: 1 1 200px; display: flex; gap: 8px; align-items: center; }
  .savefoot.dirty .note { color: var(--warn-text); }
  .result { color: var(--text); }
  .more { margin-top: 12px; }
  .more summary { cursor: pointer; color: var(--muted); font-size: 13px; font-weight: 600; }
  .holds { display: flex; gap: 10px; margin-top: 12px; }
  .hold { flex: 1; height: 62px; font-size: 15px; touch-action: none; user-select: none; -webkit-user-select: none; }
  .hold.on { background: var(--accent); color: var(--on-accent); border-color: var(--accent); }
  @media (orientation: portrait) and (max-width: 700px) {
    .ov { grid-template-columns: 1fr 1fr; gap: 10px; }
    .robot { grid-column: 1 / -1; order: -1 !important; }
    .robot :global(svg) { width: 200px; height: 128px; }
    .bh .muted { display: none; }
    .nums { grid-template-columns: 1fr; gap: 2px; margin: 8px 0 4px; }
    .nums > div { display: flex; justify-content: space-between; align-items: baseline; gap: 6px; }
    .nums .v { font-size: 15px; }
    .drv2 { grid-template-columns: 1fr; }
    .job { top: calc(var(--bar) + 6px); }
  }
  @media (orientation: landscape) and (max-height: 600px) {
    .ov { grid-template-columns: minmax(0, 1fr) 170px minmax(0, 1fr); }
    .robot :global(svg) { width: 170px; height: 116px; }
    .job { top: calc(var(--bar) + 4px); }
  }
</style>
