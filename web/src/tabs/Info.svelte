<!-- Info tab: this robot, how to use it (each a dialog with a drawing), and the
     status lights (controller board and motor drivers, lit as they are on the robot). -->
<script lang="ts">
  import { robot } from "../lib/robot.svelte";
  import { toast } from "../lib/log.svelte";
  import { batterySource, batteryText, copyText, pageUrl } from "../lib/format";
  import Card from "../lib/ui/Card.svelte";
  import Icon from "../lib/ui/Icon.svelte";
  import Modal from "../lib/ui/Modal.svelte";
  import { batt, howBoot, howCreep, howDrive, howFall, howJoin, howNoStart, howPad, howStart, howStop, howUpdate, rest, trace } from "../lib/drawings";

  const info = $derived(robot.info);
  const t = $derived(robot.telemetry);
  let showPass = $state(false);

  // The screen as the page sees it: the numbers the layouts are made for.
  let screenText = $state("");
  const measure = () => (screenText = `${innerWidth} × ${innerHeight} · ${+devicePixelRatio.toFixed(3)}×`);
  measure();

  async function copy(text: string, what: string) {
    const ok = await copyText(text);
    toast(ok ? `${what} copied` : `Couldn't copy: ${text}`, ok);
  }

  // [colour, how it's lit (a class below), meaning]. As StatusLed.cpp lights it.
  type Light = [string, string, string];
  const BOARD: Light[] = [
    ["", "wheel", "Motors not started (slow colour cycle)"],
    ["#30d060", "", "Paused: motors on at 0 A"],
    ["#f0d020", "", "Waiting to be held upright"],
    ["#ffffff", "", "Balancing"],
    ["#c02020", "", "Fell over, safety stop, or a driver fault"],
    ["#ff1a1a", "bright imu", "Bright flash: an IMU data fault (check its connection)"],
    ["#ff1a1a", "bright", "Bright, steady: the IMU hasn't answered since switching on"],
    ["#e040e0", "", "Motor test from the serial console"],
    ["#3050ff", "", "BOOT held over 1 s (keep holding for 5 s)"],
    ["#3050ff", "blink boot", "Flashing for 3 s: Wi-Fi back to its own network"],
  ];
  // As the drivers' rgb_status.cpp (BLDC-Driver, firmware 1.10): the first that applies wins.
  const DRIVERS: Light[] = [
    ["#ff2020", "", "Driver chip fault (DRV8316)"],
    ["#ff2020", "blink fast", "Battery empty (CRITICAL)"],
    ["#ffa000", "blink", "Battery low: the motors won't start"],
    ["#ff20ff", "blink", "Battery above full: check the cell count and type"],
    ["#ff20ff", "breathe fast", "Anti-cogging calibration running"],
    ["#20ff40", "", "Motors running, currents arriving"],
    ["#ffa000", "", "Motors running, no currents arriving (0 A)"],
    ["#20ff40", "breathe", "Motors not started: waiting for Start motors"],
    ["#ff2020", "double", "Motors failed to start (Start motors tries again)"],
    ["#2040ff", "blink unset", "No node ID set (Drivers tab)"],
  ];
  // How to: rows that open a dialog with a drawing and the steps. As the mockup.
  type Part = ["lead" | "fine", string] | ["ol" | "ul", string[]] | ["fixes"];
  type How = { k: string; ic: string; t: string; sub: string; fig?: () => string; parts: Part[] };
  const IC: Record<string, string> = {
    play: '<path d="M8 5l11 7-11 7z"/>',
    stop: '<path d="M9 5v14M15 5v14"/>',
    fall: '<path d="M3 20h18M8 17l9-11"/><circle cx="8" cy="17" r="2.6"/>',
    stick: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3.5"/>',
    pad: '<path d="M7 7h10a4 4 0 0 1 4 4l1 5a2.5 2.5 0 0 1-4.5 1.5L16 16H8l-1.5 1.5A2.5 2.5 0 0 1 2 16l1-5a4 4 0 0 1 4-4z"/><path d="M7 10v4M5 12h4M16 11h.01M18 13h.01"/>',
    wave: '<path d="M2 12c2-7 4 7 6 0s4 7 6 0 4 7 6 0"/>',
    creep: '<path d="M3 20h18M9 5v11M14 13h6M17 10l3 3-3 3"/>',
    turn: '<path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/>',
    warn: '<circle cx="12" cy="12" r="9"/><path d="M12 7v6M12 16.5v.5"/>',
    batt: '<rect x="3" y="7" width="16" height="10" rx="2"/><path d="M22 11v2M6 10v4M9 10v4M12 10v4"/>',
    wifi: '<path d="M2 9a15 15 0 0 1 20 0M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0M12 19.5v.5"/>',
    home: '<path d="M3 11l9-7 9 7M5 10v10h14V10M10 20v-5h4v5"/>',
    up: '<path d="M12 16V4M7 9l5-5 5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>',
  };
  // What each wobble looks like (tilt against time) and the gain that fixes it.
  const FIXES: [(t: number) => number, string, string][] = [
    [(t) => 3 * Math.sin(t * 60), "Fast shaking", "Lower Tilt gain."],
    [(t) => 1.2 * Math.sin(t * 160), "Buzzing", "Lower Tilt rate gain."],
    [(t) => (1 + 10 * t) * Math.sin(t * 16), "Rocks, the swings growing", "Raise Tilt rate gain."],
    [(t) => -14 * t * t, "Falls over slowly", "Raise Tilt gain."],
    [(t) => 10 * t, "Drifts off", "Raise Wheel speed gain."],
    [(t) => 8 * Math.sin(t * 7), "Slow rocking", "Lower Wheel speed gain."],
  ];
  const fixTraces = FIXES.map(([f]) => trace(f));
  // The robot's own battery if the drivers report one, else an example.
  const battFig = () => (t && t.battKnown && t.battType >= 0 && t.battType <= 2 && t.battCells >= 2 ? batt(t.battType, t.battCells) : batt(2, 3));
  const HOW: [string, How[]][] = [
    ["Driving", [
      { k: "start", ic: "play", t: "Start balancing", sub: "Resume, then hold it upright", fig: howStart, parts: [
        ["ol", ["Switch it on. After about 3 s, both drivers show RUN (Tune).", "Press Resume (top right).", "Hold it upright and still: it takes over."]],
        ["fine", "It takes over within 5° of upright (Start window, Tune, Limits). If the top right button says Start motors, press that first."]] },
      { k: "stop", ic: "stop", t: "Stop", sub: "Pause, a gamepad button or BOOT", fig: howStop, parts: [
        ["lead", "Press Pause (top right), any face button on a gamepad, or BOOT on the controller board."],
        ["fine", "Hold it first: it falls over when the motors stop."]] },
      { k: "fall", ic: "fall", t: "After a fall", sub: "Resume, then stand it up", fig: howFall, parts: [
        ["lead", "The motors stop when it tips past 25° forwards or back, or 30° sideways."],
        ["ol", ["Press Resume.", "Stand it up and hold it still: it takes over."]]] },
      { k: "drive", ic: "stick", t: "Drive", sub: "Let go and it stops where it is", fig: howDrive, parts: [
        ["ul", ["Push up to go forwards, down to go back, sideways to turn.", "Let go: it stops and holds its place.",
          "It stops by itself if the page loses its connection.", "Phone on its side: the pin on Drive keeps the controls on every tab."]],
        ["fine", "Top speed and turn rate: Tune, Driving."]] },
      { k: "pad", ic: "pad", t: "Use a gamepad", sub: "Press a button once to wake it", fig: howPad, parts: [
        ["ul", ["Press any button once to wake it: the touch controls hide.", "The left stick drives. Move+Turn: the right stick turns. Tank: one stick per wheel.",
          "A, B, X or Y pauses; Start resumes.", "It drives on every tab."]],
        ["fine", "Not in the Wi-Fi sign-in window: open the address in Chrome or Edge."]] },
    ]],
    ["Problems", [
      { k: "wobble", ic: "wave", t: "It wobbles or falls over", sub: "Which gain to change", parts: [
        ["lead", "Change one gain at a time, in small steps (Tune, Balance)."], ["fixes"], ["fine", "Save when it's right."]] },
      { k: "creep", ic: "creep", t: "It creeps or leans", sub: "Balance angle (Tune)", fig: howCreep, parts: [
        ["ul", ["Creeps forwards: lower Balance angle.", "Creeps backwards: raise it."]], ["fine", "Tune, Balance. Save when it stands still."]] },
      { k: "turn", ic: "turn", t: "It turns by itself", sub: "Zero the IMU (Tune)", fig: rest, parts: [
        ["ol", ["Pause it.", "Let it rest on its ring, leaning over.", "Tune, IMU: Zero..., then don't touch it for 3 s."]],
        ["fine", "Heading gain holds its heading with the gyro, so a gyro offset turns it slowly. Zeroing removes the offset."]] },
      { k: "nostart", ic: "warn", t: "The motors won't start", sub: "Battery, or Start motors", fig: howNoStart, parts: [
        ["ul", ["Driver lights blinking orange: the battery is low. Red: it's empty. Charge it.",
          "Blinking magenta: the battery type or cell count is wrong (Drivers, Power).", "If the top right button says Start motors, press it."]]] },
    ]],
    ["Set-up", [
      { k: "batt", ic: "batt", t: "Battery type", sub: "Drivers, Power", fig: battFig, parts: [
        ["ol", ["Drivers, Power: choose the type and the number of cells. On a bench supply, choose DC supply.", "Set, then Save & restart."]],
        ["fine", "A wrong type shows the wrong charge, and the low-battery stop comes at the wrong voltage."]] },
      { k: "join", ic: "wifi", t: "Join another Wi-Fi network", sub: "Settings, Wi-Fi", fig: () => howJoin(info?.name ?? "Its own"), parts: [
        ["ol", ["Settings, Wi-Fi: Join a network.", "Pick it and enter its password."]],
        ["fine", "Its own network stays on too, so 192.168.4.1 still works. On the other network it's at its name with .local: Settings shows it."]] },
      { k: "own", ic: "home", t: "Back to its own Wi-Fi", sub: "Hold BOOT for 5 s", fig: howBoot, parts: [
        ["ol", ["Pause it.", "Hold BOOT on the controller board for 5 s: the light flashes blue."]],
        ["lead", "It forgets the joined network, and its own network has its first name and password again."],
        ["fine", "It also comes back by itself after 30 s without the joined network."]] },
      { k: "upd", ic: "up", t: "Update the firmware", sub: "Updates", fig: howUpdate, parts: [
        ["ol", ["Updates, Robot firmware: choose firmware.bin.", "Motor driver firmware: choose the driver image, pause, then Update."]],
        ["fine", "Settings are kept. Keep the power on and this page open."]] },
    ]],
  ];
  let howKey = $state("");
  const howOpen = $derived(HOW.flatMap(([, rows]) => rows).find((h) => h.k === howKey));
</script>

<svelte:window onresize={measure} />

<div class="infog">
  <Card title="Info" class="a-info">
    <dl class="kv">
      <dt>Wi-Fi</dt><dd>{info?.name ?? "-"}</dd>
      <dt>Password</dt>
      <dd class="withbtn"><span class="num">{info ? (showPass ? info.apPassword : "••••••••") : "-"}</span>
        {#if info}
          <button type="button" class="iconbtn mini" class:on={showPass} title={showPass ? "Hide" : "Show"} aria-label="Show password"
                  onclick={() => (showPass = !showPass)}><Icon name="eye" /></button>
          <button type="button" class="iconbtn mini" title="Copy" aria-label="Copy password" onclick={() => copy(info.apPassword, "Password")}><Icon name="copy" /></button>
        {/if}</dd>
      <dt>Address</dt>
      <dd class="withbtn"><span>{location.host}</span>
        <button type="button" class="iconbtn mini" title="Copy" aria-label="Copy address" onclick={() => copy(pageUrl, "Address")}><Icon name="copy" /></button></dd>
      <dt>Firmware</dt><dd>{info ? `${info.fw} · ${info.build}` : "-"}</dd>
      <dt>Drivers</dt><dd>{robot.drivers ? robot.drivers.drv.map((d) => (d.proto ? d.fw : "-")).join(" · ") : "-"}</dd>
      <dt>Power</dt><dd>{t ? (t.battKnown ? `${batterySource(t)} · ${batteryText(t)}` : batterySource(t)) : "-"}</dd>
      <dt>This screen</dt><dd>{screenText}</dd>
    </dl>
  </Card>
  <Card title="How to" class="a-how">
    {#each HOW as [group, rows] (group)}
      <h4 class="howh">{group}</h4>
      <div class="lst">
        {#each rows as h (h.k)}
          <button type="button" class="li" onclick={() => (howKey = h.k)}>
            <span class="ic"><svg viewBox="0 0 24 24" aria-hidden="true">{@html IC[h.ic]}</svg></span>
            <div class="tx"><div class="tt">{h.t}</div><div class="ts">{h.sub}</div></div><span class="chev"></span>
          </button>
        {/each}
      </div>
    {/each}
  </Card>
  <Card title="Status lights" class="a-lights">
    <h4>Controller board</h4>
    <div class="lights">
      {#each BOARD as [c, cls, text] (text)}<div><i class={cls} style:--c={c || null}></i>{text}</div>{/each}
    </div>
    <h4>Motor drivers</h4>
    <div class="lights">
      {#each DRIVERS as [c, cls, text] (text)}<div><i class={cls} style:--c={c}></i>{text}</div>{/each}
    </div>
    <p class="muted small note">Driver firmware before 1.10 has one plain light instead: it blinks fast unset, blips each second
      waiting, stays on running.</p>
  </Card>
</div>

{#if howOpen}{@const h = howOpen}
  <Modal title={h.t} done onclose={() => (howKey = "")}>
    {#if h.fig}{@html h.fig()}{/if}
    {#each h.parts as part, i (i)}
      {#if part[0] === "lead"}<p class="lead">{part[1]}</p>
      {:else if part[0] === "fine"}<p class="fine">{part[1]}</p>
      {:else if part[0] === "ol"}<ol class="hsteps">{#each part[1] as li (li)}<li>{li}</li>{/each}</ol>
      {:else if part[0] === "ul"}<ul class="hsteps">{#each part[1] as li (li)}<li>{li}</li>{/each}</ul>
      {:else}<div class="fixes">
        {#each FIXES as [, s, x], j (s)}{@html fixTraces[j]}<div><b>{s}</b><span>{x}</span></div>{/each}
      </div>{/if}
    {/each}
  </Modal>
{/if}

<style>
  /* Info and Status lights on the left, How to on the right, ending level; one column on narrow screens. */
  .infog { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); grid-template-areas: "info how" "lights how";
    grid-template-rows: auto 1fr; gap: 0 14px; align-items: stretch; max-width: 1300px; margin: 0 auto; }
  .infog > :global(.a-info) { grid-area: info; } .infog > :global(.a-how) { grid-area: how; } .infog > :global(.a-lights) { grid-area: lights; }
  @media (max-width: 900px) { .infog { grid-template-columns: minmax(0, 1fr); grid-template-areas: "info" "how" "lights"; grid-template-rows: none; } }
  .howh { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .05em; color: var(--muted); margin: 16px 0 6px; }
  .howh:first-of-type { margin-top: 0; }
  .hsteps { margin: 4px 0; padding-left: 20px; font-size: 14px; line-height: 1.45; } .hsteps li { margin: 3px 0; }
  ul.hsteps { padding-left: 18px; }
  .fixes { display: grid; grid-template-columns: 84px minmax(0, 1fr); gap: 8px 12px; align-items: center; margin: 10px 0 4px; }
  .fixes :global(svg) { width: 84px; height: 26px; display: block; background: var(--bg); border: 1px solid var(--line); border-radius: 6px; }
  .fixes b { display: block; font-size: 13.5px; } .fixes span { font-size: 13px; color: var(--muted); }
  .withbtn { display: flex; align-items: center; justify-content: flex-end; gap: 6px; }
  .mini { width: 28px; height: 28px; }
  .mini :global(svg.i) { width: 15px; height: 15px; }
  .btn :global(svg.i) { width: 16px; height: 16px; }
  h4 { margin: 2px 0 8px; font-size: 13px; }
  .lights + h4 { margin-top: 16px; padding-top: 12px; border-top: 1px solid var(--line); }
  .note { margin: 12px 0 0; }
  .lights { display: grid; gap: 8px; font-size: 14px; }
  .lights div { display: flex; gap: 10px; align-items: center; }
  /* Lit like the robot's: an LED that is off still shows, faintly. */
  .lights i { --c: #888; width: 14px; height: 14px; border-radius: 50%; flex: none; background: var(--c);
    box-shadow: 0 0 6px 1px color-mix(in srgb, var(--c) 70%, transparent), inset 0 0 0 1px rgba(0, 0, 0, .2); }
  .lights i.wheel { background: currentColor; box-shadow: 0 0 6px 1px currentColor; animation: wheel 11s linear infinite; }
  .lights i.bright { width: 16px; height: 16px; margin: -1px; box-shadow: 0 0 12px 3px var(--c); }
  .lights i.imu { animation: imu 2s steps(1) infinite; }               /* 0.5 s on */
  .lights i.blink { animation: blink 1s steps(1) infinite; }           /* 1 Hz */
  .lights i.blink.fast { animation-duration: .5s; }                    /* 2 Hz */
  .lights i.blink.boot { animation-duration: .3s; }                    /* 150 ms on, 150 off */
  .lights i.blink.unset { animation-duration: .2s; }                   /* 5 Hz */
  .lights i.breathe { animation: breathe 2s linear infinite; }
  .lights i.breathe.fast { animation-duration: 1s; }
  .lights i.double { animation: double 1s steps(1) infinite; }         /* 100 on, 100 off, 100 on */
  @keyframes wheel { 0%, 100% { color: #ff2020; } 16.7% { color: #ffe020; } 33.3% { color: #20ff20; } 50% { color: #20ffff; } 66.7% { color: #2040ff; } 83.3% { color: #ff20ff; } }
  @keyframes imu { 0% { opacity: 1; } 25% { opacity: .12; box-shadow: none; } }
  @keyframes blink { 0% { opacity: 1; } 50% { opacity: .12; box-shadow: none; } }
  @keyframes breathe { 0%, 100% { opacity: .16; } 50% { opacity: 1; } }
  @keyframes double { 0%, 20% { opacity: 1; } 10%, 30% { opacity: .12; box-shadow: none; } }
  @media (prefers-reduced-motion: reduce) { .lights i { animation: none !important; } }
</style>
