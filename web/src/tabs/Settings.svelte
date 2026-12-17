<!-- Settings tab: Wi-Fi (its own network, joining another; changes only while
     paused: the firmware refuses them otherwise), and this screen's theme and colour. -->
<script lang="ts">
  import { robot, send } from "../lib/robot.svelte";
  import { log } from "../lib/log.svelte";
  import { ask } from "../lib/ask.svelte";
  import type { WifiNet } from "../lib/types";
  import Card from "../lib/ui/Card.svelte";
  import Seg from "../lib/ui/Seg.svelte";
  import Modal from "../lib/ui/Modal.svelte";
  import Icon from "../lib/ui/Icon.svelte";
  import { look, THEMES, ACCENTS, setTheme, setAccent } from "../lib/theme.svelte";

  const w = $derived(robot.wifi);
  const t = $derived(robot.telemetry);
  const running = $derived(t?.state === "balancing" || t?.state === "waiting");
  const can = $derived(robot.connected && !!w && !running);
  // This page came over the robot's own network (not a joined one).
  const onOwn = location.hostname === "192.168.4.1";

  type Mode = "ap" | "sta";
  const MODES: { value: Mode; label: string }[] = [{ value: "ap", label: "Own network only" }, { value: "sta", label: "Join a network" }];
  let wantJoin = $state(false);
  const mode = $derived<Mode>(w && (w.sta.state !== "off" || wantJoin) ? "sta" : "ap");

  async function pickMode(m: Mode) {
    if (m === "sta") {
      wantJoin = true;
      if (w && !w.scan.nets.length && !w.scan.busy) scan();
      return;
    }
    wantJoin = false;
    if (w && w.sta.state !== "off") await forget();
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
    + "It only sees 2.4 GHz networks. Changes only while paused.";
</script>

<div class="settings">
  <Card title="Wi-Fi" help={HELP}>
    {#if !w}
      <p class="muted">{robot.connected ? "This firmware has no Wi-Fi settings: update it (Updates)." : "Not connected."}</p>
    {:else}
      <div class="wstat">
        {#if w.sta.state !== "off"}
          <div>
            <span class="dot" class:ok={w.sta.state === "joined"} class:warn={w.sta.state !== "joined"}></span>
            {#if w.sta.state === "joined"}
              <b>Joined {w.sta.ssid}</b><span class="muted small"> · signal {signal(w.sta.rssi)} ({w.sta.rssi} dBm)</span>
            {:else if w.sta.state === "joining"}
              <b>Joining {w.sta.ssid}…</b>
            {:else}
              <b>Looking for {w.sta.ssid}…</b>
            {/if}
          </div>
          {#if w.sta.state === "joined"}
            <div class="muted small addr">On {w.sta.ssid}: <a href="http://{w.host}/">{w.host}</a> · <a href="http://{w.sta.ip}/">{w.sta.ip}</a></div>
          {/if}
        {/if}
        <div>
          <span class="dot" class:ok={w.ap.on}></span><b>Own network {w.ap.name}</b>
          <span class="muted small">· {w.ap.on ? `on · ${w.ap.clients} connected · 192.168.4.1` : "off while joined"}</span>
        </div>
      </div>
      {#if w.fail}<p class="callout bad">{w.fail}</p>{/if}
      {#if running}<p class="callout info">Pause first to change Wi-Fi.</p>{/if}

      <Seg class="modes" label="Wi-Fi" options={MODES} value={mode} disabled={!can} onchange={(v) => pickMode(v as Mode)} />

      {#if mode === "sta"}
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
        </div>
        {#if pick || other}
          <div class="fields joinf">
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
            <button type="button" class="btn primary" disabled={!joinOk} onclick={join}>Join</button>
          </div>
        {/if}
        <div class="row more">
          <button type="button" class="btn sm ghost" class:on={other} disabled={!can} onclick={chooseOther}>Other network…</button>
          <span class="spacer"></span>
          {#if w.sta.state !== "off" && w.sta.state !== "joining"}
            <button type="button" class="btn sm ghost danger-t" disabled={!can} onclick={forget}>Forget {w.sta.ssid}</button>
          {/if}
        </div>
        {#if w.sta.state !== "off"}
          <label class="check">
            <input type="checkbox" checked={w.keepAp} disabled={!can || (w.keepAp && w.sta.state !== "joined")}
                   onchange={(e) => { const box = e.currentTarget; const on = box.checked; box.checked = w.keepAp; keepAp(on); }} />
            Keep its own network on too <span class="muted small">(recommended)</span>
          </label>
        {/if}
      {/if}

      <div class="sep"></div>
      <div class="row">
        <b class="small">Own network</b><span class="spacer"></span>
        <span class="muted small">{w.ap.name} · ••••••••</span>
        <button type="button" class="btn sm" disabled={!can} onclick={editAp}>Change…</button>
      </div>
    {/if}
  </Card>

  <Card title="This screen" sub="kept on this device">
    <div class="small muted lab1">Theme</div>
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
    <p class="muted small note">OLED: true black, so an OLED phone screen uses less battery. Only this phone or computer changes.</p>
  </Card>
</div>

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
  .settings { max-width: 640px; margin: 0 auto; display: grid; gap: 0 14px; align-items: start; }
  @media (min-width: 1000px) { .settings { max-width: 1100px; grid-template-columns: 1.3fr 1fr; } }
  .lab1 { margin-bottom: 6px; } .lab2 { margin: 14px 0 6px; } .note { margin: 12px 0 0; }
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
  .wstat { display: grid; gap: 4px; font-size: 14px; }
  .dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: var(--muted); margin-right: 7px; vertical-align: 1px; }
  .dot.ok { background: var(--ok); } .dot.warn { background: var(--warn); }
  .addr a { color: var(--accent); }
  .settings :global(.modes) { display: flex; margin: 12px 0; }
  .settings :global(.modes button) { flex: 1; }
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
  .bars { display: inline-flex; align-items: flex-end; gap: 2px; height: 14px; flex: none; }
  .bars i { width: 3px; background: var(--line-2); border-radius: 1px; }
  .bars i:nth-child(1) { height: 4px; } .bars i:nth-child(2) { height: 7px; }
  .bars i:nth-child(3) { height: 10px; } .bars i:nth-child(4) { height: 14px; }
  .bars.b1 i:nth-child(-n+1), .bars.b2 i:nth-child(-n+2), .bars.b3 i:nth-child(-n+3), .bars.b4 i { background: var(--text); }
  .joinf { margin-top: 10px; }
  .passrow { display: flex; gap: 6px; }
  .passrow input { flex: 1; min-width: 0; }
  .more { margin-top: 10px; }
  .btn :global(svg.i) { width: 16px; height: 16px; }
  .danger-t { color: var(--bad); }
  .check { display: flex; align-items: center; gap: 8px; margin-top: 10px; font-size: 14px; }
  .check input { accent-color: var(--accent); width: 16px; height: 16px; }
  .sep { border-top: 1px solid var(--line); margin: 14px 0 12px; }
</style>
