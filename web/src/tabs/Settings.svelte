<!-- Settings tab: Wi-Fi (its own network, joining another; covered with a
     Pause button while it balances: the firmware refuses changes then), the
     theme and colour, and developer mode (Advanced). Rows that open a dialog,
     as on the Drivers tab. -->
<script lang="ts">
  import { robot, send } from "../lib/robot.svelte";
  import { log } from "../lib/log.svelte";
  import { ask } from "../lib/ask.svelte";
  import type { WifiNet } from "../lib/types";
  import Card from "../lib/ui/Card.svelte";
  import Modal from "../lib/ui/Modal.svelte";
  import Icon from "../lib/ui/Icon.svelte";
  import { look, THEMES, ACCENTS, setTheme, setAccent } from "../lib/theme.svelte";
  import { dev, setDev } from "../lib/dev.svelte";

  const w = $derived(robot.wifi);
  const t = $derived(robot.telemetry);
  // As the firmware: only refused while balancing (waiting to be stood up, it stops first).
  const balancing = $derived(t?.state === "balancing");
  const can = $derived(robot.connected && !!w && !balancing);
  // This page came over the robot's own network (not a joined one).
  const onOwn = location.hostname === "192.168.4.1";

  // Joining a network: a dialog with the scan
  let joining = $state(false);
  function openJoin() {
    joining = true;
    pick = null; other = false; pass = "";
    if (w && !w.scan.nets.length && !w.scan.busy) scan();
  }

  function scan() {
    send({ cmd: "wifiScan" });
    log("Wi-Fi: scan");
  }

  // Picking a network to join
  let pick = $state<string | null>(null);
  let other = $state(false);
  let otherSsid = $state("");
  let pass = $state("");
  let showPass = $state(false);
  const picked = $derived(w?.scan.nets.find((n) => n.ssid === pick) ?? null);
  const needPass = $derived(other || (picked?.secure ?? false));
  const joinSsid = $derived(other ? otherSsid : pick ?? "");
  const passOk = $derived(needPass ? (pass.length >= 8 && pass.length <= 63) || /^[0-9a-f]{64}$/i.test(pass) || (other && pass === "") : true);
  const joinOk = $derived(can && joinSsid.length > 0 && new TextEncoder().encode(joinSsid).length <= 32 && passOk);

  function choose(n: WifiNet) {
    if (w?.sta.state === "joined" && n.ssid === w.sta.ssid) return;
    pick = pick === n.ssid ? null : n.ssid;
    other = false;
    pass = "";
  }
  function chooseOther() {
    other = !other;
    pick = null;
    pass = "";
  }
  function join() {
    joining = false;
    send({ cmd: "wifiJoin", ssid: joinSsid, pass: needPass ? pass : "" });
    log(`Wi-Fi: join ${joinSsid}`);
    pick = null;
    other = false;
    otherSsid = "";
    pass = "";
  }

  async function forget() {
    if (!w) return;
    if (!(await ask(`Forget ${w.sta.ssid}?`, "The robot then has only its own network.", "Forget", true))) return;
    send({ cmd: "wifiForget" });
    log(`Wi-Fi: forget ${w.sta.ssid}`);
  }

  async function keepAp(on: boolean) {
    if (!w) return;
    if (!on) {
      const text = onOwn
        ? `This page is on it, so it will lose the robot: open http://${w.host}/ on ${w.sta.ssid} instead. `
        : "";
      const yes = await ask("Switch its own network off?",
        `${text}It comes back by itself after 30 s without ${w.sta.ssid}, or hold BOOT for 5 s while paused.`, "Switch off", true);
      if (!yes) return;
    }
    send({ cmd: "wifiKeepAp", on });
    log(`Wi-Fi: own network ${on ? "kept on" : "off while joined"}`);
  }

  // Its own network's name and password
  let editing = $state(false);
  let apName = $state("");
  let apPass = $state("");
  const apNameOk = $derived(/^[\x20-\x7e]{1,32}$/.test(apName) && apName.trim() === apName);
  const apPassOk = $derived(apPass === "" || /^[\x20-\x7e]{8,63}$/.test(apPass));
  function editAp() {
    apName = w?.ap.name ?? "";
    apPass = "";
    editing = true;
  }
  function saveAp() {
    send({ cmd: "wifiAp", name: apName, pass: apPass });
    log(`Wi-Fi: own network ${apName}`);
    editing = false;
  }

  const bars = (rssi: number) => (rssi > -55 ? 4 : rssi > -65 ? 3 : rssi > -75 ? 2 : 1);
  const signal = (rssi: number) => (rssi > -60 ? "good" : rssi > -70 ? "fair" : "weak");
  const HELP = "Joined to a network, the robot keeps its own network on too (unless you switch it off), so you can always "
    + "reach it at 192.168.4.1. If it can't find the network it joined for 30 s, its own network comes on by itself. "
    + "To get back to its own network from anywhere: hold BOOT for 5 s while it's paused (the light flashes blue). "
    + "It only sees 2.4 GHz networks.";
</script>

<div class="settings">
  <div>
  <Card title="Wi-Fi" help={HELP} class="flexcol" lock="Pause to change Wi-Fi.">
    {#if !w}
      <p class="muted">{robot.connected ? "This firmware has no Wi-Fi settings: update it (Updates)." : "Not connected."}</p>
    {:else}
      <div class="lst">
        <div class="li">
          <span class="ic"><svg viewBox="0 0 24 24"><circle cx="12" cy="17" r="1.6" /><path d="M8.5 13.5a5 5 0 0 1 7 0M5.5 10.5a9.2 9.2 0 0 1 13 0" /><path d="M12 19v3" /></svg></span>
          <span class="tx"><div class="tt"><span class="dot" class:ok={w.ap.on}></span>Own network {w.ap.name}</div>
            <div class="ts">{w.ap.on ? `On · ${w.ap.clients} connected · 192.168.4.1` : "Off while joined"}</div></span>
          <button type="button" class="btn sm" disabled={!can} onclick={editAp}>Change…</button>
        </div>
        {#if w.sta.state !== "off"}
          <div class="li">
            <span class="ic"><svg viewBox="0 0 24 24"><circle cx="12" cy="18" r="1.6" /><path d="M8.5 14.5a5 5 0 0 1 7 0M5.5 11.5a9.2 9.2 0 0 1 13 0M2.5 8.5a13.5 13.5 0 0 1 19 0" /></svg></span>
            <span class="tx">
              <div class="tt"><span class="dot" class:ok={w.sta.state === "joined"} class:warn={w.sta.state !== "joined"}></span>
                {#if w.sta.state === "joined"}Joined {w.sta.ssid}{:else if w.sta.state === "joining"}Joining {w.sta.ssid}…{:else}Looking for {w.sta.ssid}…{/if}</div>
              {#if w.sta.state === "joined"}
                <div class="ts">Signal {signal(w.sta.rssi)} ({w.sta.rssi} dBm) · <a href="http://{w.host}/">{w.host}</a> · <a href="http://{w.sta.ip}/">{w.sta.ip}</a></div>
              {/if}
            </span>
            {#if w.sta.state !== "joining"}
              <button type="button" class="btn sm ghost danger-t" disabled={!can} onclick={forget}>Forget</button>
            {/if}
          </div>
          <label class="li check">
            <span class="ic"><svg viewBox="0 0 24 24"><path d="M12 3l7 3v5c0 5-3 8.5-7 10-4-1.5-7-5-7-10V6z" /><path d="M9 12l2 2 4-4" /></svg></span>
            <span class="tx"><div class="tt">Keep its own network on too</div><div class="ts">Recommended</div></span>
            <input id="keep-ap" type="checkbox" role="switch" class="switch" checked={w.keepAp} disabled={!can || (w.keepAp && w.sta.state !== "joined")}
                   onchange={(e) => { const box = e.currentTarget; const on = box.checked; box.checked = w.keepAp; keepAp(on); }} />
          </label>
        {:else}
          <button type="button" class="li" disabled={!can} onclick={openJoin}>
            <span class="ic"><svg viewBox="0 0 24 24"><circle cx="12" cy="18" r="1.6" /><path d="M8.5 14.5a5 5 0 0 1 7 0M5.5 11.5a9.2 9.2 0 0 1 13 0M2.5 8.5a13.5 13.5 0 0 1 19 0" /></svg></span>
            <span class="tx"><div class="tt">Join a network</div></span>
            <span class="chev"></span>
          </button>
        {/if}
      </div>
      {#if w.fail}<p class="callout bad">{w.fail}</p>{/if}
    {/if}
  </Card>
  </div>

  <div>
  <Card title="Theme" class="flexcol">
    <div class="themes" role="radiogroup" aria-label="Theme">
      {#each THEMES as th (th.value)}
        <button type="button" class="theme" data-th={th.value} class:on={look.theme === th.value} role="radio"
                aria-checked={look.theme === th.value} onclick={() => setTheme(th.value)}>
          <span class="pic"><b></b><b></b><b class="a"></b></span>
          <span class="tlab">{th.label}<span class="tick"><Icon name="check" /></span></span>
        </button>
      {/each}
    </div>
    <div class="small muted lab2">Colour</div>
    <div class="swatches" role="radiogroup" aria-label="Colour">
      {#each ACCENTS as a (a.value)}
        <button type="button" class="sw" class:on={look.accent === a.value} role="radio" aria-checked={look.accent === a.value}
                title={a.label} aria-label={a.label} style="--d:{a.dark};--l:{a.light}" onclick={() => setAccent(a.value)}><span></span></button>
      {/each}
    </div>
  </Card>
  <Card title="Advanced" class="flexcol">
    <div class="lst">
      <label class="li">
        <span class="ic"><svg viewBox="0 0 24 24"><path d="M8 7l-5 5 5 5M16 7l5 5-5 5M13.5 4l-3 16" /></svg></span>
        <span class="tx"><div class="tt">Developer mode</div><div class="ts">Motor and current loop settings, automated tests, slider limits</div></span>
        <input id="dev-mode" type="checkbox" role="switch" class="switch" checked={dev.on} onchange={(e) => setDev(e.currentTarget.checked)} />
      </label>
    </div>
  </Card>
  </div>
</div>

{#if joining && w}
  <Modal title="Join a network" sub="2.4 GHz only" onclose={() => (joining = false)}>
    <div class="row">
      <b class="small">Networks</b><span class="spacer"></span>
      <button type="button" class="btn sm" disabled={!can || w.scan.busy} onclick={scan}>
        <Icon name="refresh" />{w.scan.busy ? "Scanning…" : "Scan"}</button>
    </div>
    <div class="nets">
      {#each w.scan.nets as n (n.ssid)}
        {@const here = w.sta.ssid === n.ssid && w.sta.state === "joined"}
        <button type="button" class="net" class:on={here} class:pick={pick === n.ssid} disabled={!can}
                aria-pressed={pick === n.ssid} onclick={() => choose(n)}>
          <span class="bars b{bars(n.rssi)}" title="{n.rssi} dBm, channel {n.ch}"><i></i><i></i><i></i><i></i></span>
          <span class="ssid">{n.ssid}</span>
          {#if here}<span class="muted small">joined</span>{:else if !n.secure}<span class="muted small">open</span>{/if}
          {#if n.secure}<span class="lock"><Icon name="lock" /></span>{/if}
        </button>
      {:else}
        <p class="muted small">{w.scan.busy ? "Looking…" : "None found yet: Scan."}</p>
      {/each}
      <button type="button" class="net othern" class:pick={other} disabled={!can} onclick={chooseOther}>
        <span class="bars"><i></i><i></i><i></i><i></i></span><span class="ssid">Other network…</span></button>
    </div>
    {#if pick || other}
      <div class="joinf">
        {#if other}
          <div class="field"><label for="w-ssid">Network name</label>
            <input id="w-ssid" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="32" bind:value={otherSsid} /></div>
        {/if}
        {#if needPass}
          <div class="field"><label for="w-pass">Password{other ? " (none if open)" : ` for ${pick}`}</label>
            <div class="passrow">
              <input id="w-pass" type={showPass ? "text" : "password"} autocomplete="off" autocapitalize="off" spellcheck="false"
                     maxlength="64" bind:value={pass} />
              <button type="button" class="iconbtn" class:on={showPass} title={showPass ? "Hide" : "Show"} aria-label="Show password"
                      onclick={() => (showPass = !showPass)}><Icon name="eye" /></button>
            </div></div>
        {/if}
      </div>
    {/if}
    {#snippet actions()}
      <button type="button" class="btn ghost" onclick={() => (joining = false)}>Cancel</button>
      <button type="button" class="btn primary" disabled={!joinOk} onclick={join}>Join</button>
    {/snippet}
  </Modal>
{/if}

{#if editing && w}
  <Modal title="Its own network" onclose={() => (editing = false)}>
    <div class="field"><label for="ap-name">Name</label>
      <input id="ap-name" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="32" bind:value={apName} /></div>
    <div class="field" style="margin-top:10px"><label for="ap-pass">New password (empty: keep it)</label>
      <div class="passrow">
        <input id="ap-pass" type={showPass ? "text" : "password"} autocomplete="off" autocapitalize="off" spellcheck="false"
               maxlength="63" bind:value={apPass} />
        <button type="button" class="iconbtn" class:on={showPass} title={showPass ? "Hide" : "Show"} aria-label="Show password"
                onclick={() => (showPass = !showPass)}><Icon name="eye" /></button>
      </div></div>
    <p class="muted small">Name: up to 32 letters, digits or signs. Password: 8 to 63.
      {#if w.ap.clients > 0}Phones on it drop off and have to join it again{apPass ? " with the new password" : ""}.{/if}</p>
    {#snippet actions()}
      <button type="button" class="btn ghost" onclick={() => (editing = false)}>Cancel</button>
      <button type="button" class="btn primary" disabled={!can || !apNameOk || !apPassOk || (apName === w.ap.name && !apPass)}
              onclick={saveAp}>Save</button>
    {/snippet}
  </Modal>
{/if}

<style>
  /* Side by side whenever both fit (as .grid2), ending level */
  .settings {
    max-width: 1100px; margin: 0 auto; display: grid; gap: 0 14px; align-items: stretch;
    grid-template-columns: repeat(auto-fit, minmax(min(420px, 100%), 1fr));
  }
  .settings > div { display: flex; flex-direction: column; min-width: 0; }
  .settings > div > :global(.card:last-child) { flex: 1 1 auto; }
  .lab2 { margin: 14px 0 6px; }
  .themes { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
  .theme { border: 2px solid var(--line); border-radius: var(--r-sm); padding: 0; background: none; cursor: pointer; overflow: hidden;
    text-align: left; color: var(--text); display: block; }
  .theme.on { border-color: var(--accent); }
  .pic { height: 64px; padding: 8px; display: flex; flex-direction: column; gap: 5px; background: var(--t-bg); }
  .pic b { display: block; height: 10px; border-radius: 3px; background: var(--t-surface); border: 1px solid var(--t-line); }
  .pic b:nth-child(2) { width: 70%; }
  .pic b.a { width: 40%; background: var(--t-accent); border-color: var(--t-accent); }
  .tlab { display: flex; align-items: center; justify-content: space-between; padding: 7px 10px; font-weight: 600; font-size: 13px; background: var(--surface); }
  .tick { color: var(--accent); visibility: hidden; display: inline-flex; }
  .tick :global(svg.i) { width: 16px; height: 16px; }
  .theme.on .tick { visibility: visible; }
  .theme[data-th="dark"] { --t-bg: #0f1115; --t-surface: #171a20; --t-line: #2a2f38; --t-accent: #4fa3ff; }
  .theme[data-th="light"] { --t-bg: #eef1f5; --t-surface: #ffffff; --t-line: #dce1e8; --t-accent: #1f6fd1; }
  .theme[data-th="oled"] { --t-bg: #000; --t-surface: #0b0b0c; --t-line: #1e1f22; --t-accent: #4fa3ff; }
  .swatches { display: flex; gap: 10px; flex-wrap: wrap; }
  .sw { width: 38px; height: 38px; border-radius: 50%; border: 2px solid transparent; padding: 3px; background: none; cursor: pointer; }
  .sw span { display: block; width: 100%; height: 100%; border-radius: 50%; background: var(--d); }
  :global(:root[data-theme="light"]) .sw span { background: var(--l); }
  .sw.on { border-color: var(--text); }
  label.li { cursor: pointer; }
  .dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: var(--muted); margin-right: 7px; vertical-align: 1px; }
  .dot.ok { background: var(--ok); } .dot.warn { background: var(--warn); }
  .ts a { color: var(--accent); }
  /* On/off switch */
  .switch {
    appearance: none; -webkit-appearance: none; width: 44px; height: 26px; border-radius: 99px; background: var(--line-2); position: relative;
    cursor: pointer; flex: none; margin: 0; transition: background .15s;
  }
  .switch::after {
    content: ""; position: absolute; top: 3px; left: 3px; width: 20px; height: 20px; border-radius: 50%; background: #fff;
    transition: transform .15s; box-shadow: 0 1px 3px rgba(0, 0, 0, .3);
  }
  .switch:checked { background: var(--accent); }
  .switch:checked::after { transform: translateX(18px); }
  .switch:disabled { opacity: .45; cursor: default; }
  .callout { margin: 10px 0 0; }
  .nets { display: grid; gap: 4px; margin-top: 8px; }
  .net { display: flex; align-items: center; gap: 10px; min-height: 42px; padding: 0 12px; border: 1px solid var(--line); border-radius: var(--r-sm);
    background: var(--bg); color: var(--text); font-weight: 600; cursor: pointer; text-align: left; }
  .net:disabled { opacity: .55; cursor: default; }
  .net .ssid { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .net .muted { font-weight: 500; }
  .net .lock { margin-left: auto; color: var(--muted); display: inline-flex; }
  .net .lock :global(svg.i) { width: 15px; height: 15px; }
  .net.on { border-color: var(--ok); } .net.pick { border-color: var(--accent); }
  .othern { color: var(--muted); }
  .othern .bars { display: none; }
  .bars { display: inline-flex; align-items: flex-end; gap: 2px; height: 14px; flex: none; }
  .bars i { width: 3px; background: var(--line-2); border-radius: 1px; }
  .bars i:nth-child(1) { height: 4px; } .bars i:nth-child(2) { height: 7px; }
  .bars i:nth-child(3) { height: 10px; } .bars i:nth-child(4) { height: 14px; }
  .bars.b1 i:nth-child(-n+1), .bars.b2 i:nth-child(-n+2), .bars.b3 i:nth-child(-n+3), .bars.b4 i { background: var(--text); }
  .joinf { margin-top: 12px; display: grid; gap: 10px; }
  .passrow { display: flex; gap: 6px; }
  .passrow input { flex: 1; min-width: 0; }
  .btn :global(svg.i) { width: 16px; height: 16px; }
  .danger-t { color: var(--bad); }
</style>
