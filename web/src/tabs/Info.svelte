<!-- Info tab: this robot, the status lights (controller board and motor
     drivers, lit as they are on the robot), how to use it. -->
<script lang="ts">
  import { robot } from "../lib/robot.svelte";
  import { toast } from "../lib/log.svelte";
  import { batterySource, batteryText, copyText, pageUrl } from "../lib/format";
  import Card from "../lib/ui/Card.svelte";
  import Icon from "../lib/ui/Icon.svelte";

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
  const HOW: [string, string][] = [
    ["Start balancing", "Wait for both motor drivers to show RUN (Tune), about 3 s after switching on; if they don't, press Start motors. Press Resume, then hold the robot upright and still: it takes over."],
    ["Stop", "Pause (top right), any face button on a gamepad, or BOOT on the controller board. Hold it first: it falls over."],
    ["After a fall", "The motors cut out past 25° forwards or back, or 30° sideways. Press Resume and stand it up."],
    ["Drive", "Let go and it stops and holds its place. It also stops if the page loses its connection. Top speed and turn rate: Tune, Driving."],
    ["Use a gamepad", "Press a button once to wake it: the touch controls hide, and it drives on every tab. Face buttons pause, Start resumes. Works in Chrome, Edge and Firefox, but not in the Wi-Fi sign-in window: open the address in your browser."],
    ["It turns by itself", "Lay it down still and press Zero IMU (Tune)."],
    ["It creeps or leans", "Adjust Balance angle (Tune, Balance), then Save."],
    ["Join another Wi-Fi network", "Settings, Wi-Fi: Join a network. Its own network stays on too, so 192.168.4.1 still works. On the other network it is at its name with .local (Settings shows it)."],
    ["Get back to its own Wi-Fi", "Hold BOOT on the controller board for 5 s while it's paused: the light flashes blue, it forgets the joined network, and its own network has its first name and password again."],
    ["The light is bright red", "The IMU isn't answering. If touching or pressing the IMU changes it, its connection is bad."],
  ];
</script>

<svelte:window onresize={measure} />

<div class="grid2 infotab">
  <div>
    <Card title="This robot">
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
      <div class="row gap">
        <span class="spacer"></span>
        <a class="btn ghost sm" href="/old">Old page</a>
      </div>
    </Card>
    <Card title="Status lights">
      <h4>Controller board <span>the light on the ESP32 board</span></h4>
      <div class="lights">
        {#each BOARD as [c, cls, text] (text)}<div><i class={cls} style:--c={c || null}></i>{text}</div>{/each}
      </div>
      <h4>Motor drivers <span>both lights on each MiniFOC</span></h4>
      <div class="lights">
        {#each DRIVERS as [c, cls, text] (text)}<div><i class={cls} style:--c={c}></i>{text}</div>{/each}
      </div>
      <p class="muted small note">Driver firmware before 1.10 has one plain light instead: it blinks fast unset, blips each second
        waiting, stays on running.</p>
    </Card>
  </div>
  <Card title="How to">
    {#each HOW as [q, a] (q)}
      <details class="how"><summary>{q}</summary><p>{a}</p></details>
    {/each}
  </Card>
</div>

<style>
  .infotab { max-width: 1300px; margin: 0 auto; }
  .withbtn { display: flex; align-items: center; justify-content: flex-end; gap: 6px; }
  .mini { width: 28px; height: 28px; }
  .mini :global(svg.i) { width: 15px; height: 15px; }
  .gap { margin-top: 14px; }
  .btn :global(svg.i) { width: 16px; height: 16px; }
  h4 { margin: 2px 0 8px; font-size: 13px; }
  h4 span { font-weight: 400; color: var(--muted); margin-left: 4px; }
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
  .how { border-top: 1px solid var(--line); padding: 10px 0; }
  .how:first-of-type { border-top: 0; padding-top: 0; }
  .how summary { cursor: pointer; font-weight: 600; }
  .how p { margin: 6px 0 0; color: var(--muted); font-size: 14px; line-height: 1.5; }
</style>
