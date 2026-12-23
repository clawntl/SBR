<!-- The page: app bar (connection, tabs, state, battery, people, Pause), the
     tab, and on a phone held upright a tab bar at the bottom. -->
<script lang="ts">
  import { robot, send, setPaused } from "./lib/robot.svelte";
  import { log } from "./lib/log.svelte";
  import { STATE_SHORT, STATE_CLASS, STATE_TEXT, batteryClass, batterySource, motorsGaveUp } from "./lib/format";
  import Icons from "./lib/ui/Icons.svelte";
  import Icon from "./lib/ui/Icon.svelte";
  import Toast from "./lib/ui/Toast.svelte";
  import Ask from "./lib/ui/Ask.svelte";
  import Drive from "./tabs/Drive.svelte";
  import Tune from "./tabs/Tune.svelte";
  import Drivers from "./tabs/Drivers.svelte";
  import Updates from "./tabs/Updates.svelte";
  import Log from "./tabs/Log.svelte";
  import Info from "./tabs/Info.svelte";
  import Settings from "./tabs/Settings.svelte";
  import Dock from "./tabs/drive/Dock.svelte";
  import { drive, setDock } from "./lib/drive.svelte";
  import { tests } from "./lib/tests.svelte";
  import { padDialog } from "./lib/pad/input.svelte";
  import PadDialog from "./lib/pad/PadDialog.svelte";
  import { shown as peopleShown, canPause, canDrive } from "./lib/people.svelte";
  import PeopleChip from "./tabs/people/PeopleChip.svelte";
  import PeopleLayer from "./tabs/people/PeopleLayer.svelte";

  const TABS = [
    { id: "drive", label: "Drive" }, { id: "tune", label: "Tune" }, { id: "drivers", label: "Drivers" },
    { id: "updates", label: "Updates" }, { id: "log", label: "Log" }, { id: "info", label: "Info" },
    { id: "settings", label: "Settings" },
  ] as const;
  type TabId = (typeof TABS)[number]["id"];

  const isTab = (s: string): s is TabId => TABS.some((t) => t.id === s);
  const fromHash = (): TabId => {
    const h = location.hash.slice(1);
    return h === "control" ? "drive" : isTab(h) ? h : "drive";  // #control: the old page's name
  };
  let tab = $state<TabId>(fromHash());

  // The touch controls pinned on the other tabs (on its side: see app.css). A
  // gamepad drives on every tab anyway. Away while a test drives: touching them stops it.
  const docked = $derived(drive.docked && tab !== "drive" && !drive.padActive && canDrive() && !tests.running);
  $effect(() => {
    const b = document.body.classList;
    b.toggle("docked", docked);
    for (const l of ["stick", "split", "tank"]) b.toggle("dock-" + l, docked && drive.layout === l);
    b.toggle("dockleft", drive.side === "left");
    b.toggle("testing", tests.running && tab === "log");
  });

  // No element has a tab's name as its id: the browser would scroll to it.
  $effect(() => {
    document.body.classList.toggle("on-drive", tab === "drive");
    try { history.replaceState(null, "", "#" + tab); } catch { /* sign-in window */ }
  });
  function go(id: TabId) {
    tab = id;
    window.scrollTo(0, 0);
  }

  const t = $derived(robot.telemetry);
  const gaveUp = $derived(motorsGaveUp(t));
  const st = $derived(!robot.connected ? "offline" : t?.state ?? "");
  const stateText = $derived(st === "offline" ? "Offline" : STATE_SHORT[st] ?? (st || "..."));
  const stateClass = $derived(st === "offline" ? "bad" : STATE_CLASS[st] ?? "");

  function pill() {
    if (gaveUp) { send({ cmd: "motorRetry" }); log("Start motors"); }
    else setPaused(!(t?.paused ?? true));
  }

  // Full screen hides the browser's bars, which take a third of a phone on its side.
  const canFull = !!document.documentElement.requestFullscreen;
  let full = $state(false);
  function toggleFull() {
    (document.fullscreenElement ? document.exitFullscreen()
      : document.documentElement.requestFullscreen({ navigationUI: "hide" })).catch(() => {});
  }
</script>

<svelte:window onhashchange={() => (tab = fromHash())} />
<svelte:document onfullscreenchange={() => (full = !!document.fullscreenElement)} />

<Icons />

<header class="appbar">
  <div class="brand" title={robot.connected ? "Connected" : "Not connected: retrying"}>
    <span class="conn" class:on={robot.connected}></span><span class="name">{robot.info?.name ?? "SBR"}</span>
  </div>
  <nav class="tabs" aria-label="Tabs">
    {#each TABS as x (x.id)}
      <button type="button" class="tab" class:on={tab === x.id} aria-current={tab === x.id ? "page" : undefined}
              title={x.label} onclick={() => go(x.id)}><Icon name={x.id} /><span>{x.label}</span></button>
    {/each}
  </nav>
  <span class="spacer"></span>
  <span class="chip {stateClass}" title={STATE_TEXT[st] ?? ""}><span class="dot"></span>{stateText}</span>
  {#if t?.battKnown}
    <span class="chip batt {batteryClass(t)}" title={batterySource(t)}><Icon name={t.battType === 3 ? "plug" : "batt"} /><span class="bt">{#if t.battPct >= 0}<b>{t.battPct}%</b><span class="sep">·</span>{/if}<span class="volts">{t.batt.toFixed(1)} V</span></span></span>
  {/if}
  {#if peopleShown()}<PeopleChip />{/if}
  {#if drive.layout !== "stick" && !drive.padActive && canDrive() && (docked || tab === "drive")}
    <!-- The sliders' pin (the stick has its own, in its corner) -->
    <button type="button" class="iconbtn barpin" class:on={drive.docked} title="Keep the controls on every tab" aria-label="Keep the controls on every tab"
            aria-pressed={drive.docked} onclick={() => setDock(!drive.docked)}><Icon name="pin" /></button>
  {/if}
  {#if canFull}
    <button type="button" class="iconbtn fullbtn" class:on={full} title="Full screen" aria-label="Full screen" onclick={toggleFull}><Icon name="full" /></button>
  {/if}
  {#if canPause()}<button type="button" class="pill" class:resume={gaveUp || (t?.paused ?? true)} disabled={!robot.connected || !t} onclick={pill}
          title={gaveUp ? "Start motors" : t?.paused ?? true ? "Resume" : "Pause"}>
    <Icon name={gaveUp ? "power" : t?.paused ?? true ? "play" : "pause"} />
    <span>{gaveUp ? "Start motors" : t?.paused ?? true ? "Resume" : "Pause"}</span>
  </button>{/if}
</header>

<main>
  {#if tab === "drive"}<Drive />
  {:else if tab === "tune"}<Tune />
  {:else if tab === "drivers"}<Drivers />
  {:else if tab === "updates"}<Updates />
  {:else if tab === "log"}<Log />
  {:else if tab === "settings"}<Settings />
  {:else}<Info />{/if}
</main>

{#if docked}<Dock />{/if}

<nav class="bottomnav" aria-label="Tabs">
  {#each TABS as x (x.id)}
    <button type="button" class:on={tab === x.id} aria-current={tab === x.id ? "page" : undefined} onclick={() => go(x.id)}>
      <Icon name={x.id} />{x.label}</button>
  {/each}
</nav>

{#if padDialog.open}<PadDialog />{/if}
<PeopleLayer />
<Toast />
<Ask />

<style>
  .appbar {
    position: sticky; top: 0; z-index: 10; height: var(--bar); display: flex; align-items: center; gap: 10px;
    padding: 0 max(14px, env(safe-area-inset-right)) 0 max(14px, env(safe-area-inset-left));
    background: var(--glass); backdrop-filter: blur(8px); border-bottom: 1px solid var(--line);
  }
  .brand { display: flex; align-items: center; gap: 8px; font-weight: 700; white-space: nowrap; min-width: 0; }
  .name { overflow: hidden; text-overflow: ellipsis; }
  .batt b { font-weight: inherit; }
  .bt .sep { margin: 0 .35em; }
  .conn { width: 9px; height: 9px; border-radius: 50%; background: var(--bad); flex: none; }
  .conn.on { background: var(--ok); box-shadow: 0 0 0 3px var(--ok-ring); }
  .tabs { display: flex; gap: 2px; margin-left: 8px; }
  .tab {
    display: flex; align-items: center; gap: 7px; padding: 8px 12px; border: 0; border-radius: var(--r-sm);
    background: none; color: var(--muted); cursor: pointer; font-weight: 600; font-size: 14px;
  }
  .tab:hover { color: var(--text); background: var(--surface); }
  .tab.on { color: var(--text); background: var(--surface-2); }
  .tab.on :global(svg) { color: var(--accent); }
  .pill {
    height: 36px; padding: 0 16px; border-radius: 99px; border: 0; font-weight: 700; cursor: pointer; flex: none;
    background: var(--bad); color: var(--on-bad); display: inline-flex; align-items: center; gap: 6px; white-space: nowrap;
  }
  .pill.resume { background: var(--accent); color: var(--on-accent); }
  .pill:disabled { opacity: .45; cursor: default; }
  :global(body.on-drive) .pill { display: none; }  /* Drive has its own big one */
  .bottomnav { display: none; }
  .barpin { display: none; flex: none; }
  main {
    padding: 16px max(16px, env(safe-area-inset-right)) calc(24px + var(--nav)) max(16px, env(safe-area-inset-left));
    max-width: 2000px; margin: 0 auto;
  }

  /* On its side, a test has the whole screen (Log.svelte) */
  @media (orientation: landscape) and (max-height: 600px) {
    :global(body.testing) main { padding: 10px max(12px, env(safe-area-inset-right)) 10px max(12px, env(safe-area-inset-left)); }
  }

  /* Narrow PC window: icons only */
  @media (max-width: 1100px) and (min-width: 701px) {
    .tab span { display: none; }
    .tab.on span { display: inline; }
  }
  /* Phone upright: tabs at the bottom */
  @media (orientation: portrait) and (max-width: 700px) {
    .tabs { display: none; }
    .appbar { gap: 8px; }
    .pill { width: 44px; padding: 0; justify-content: center; }  /* icon only: room for the name */
    .pill span { display: none; }
    /* Battery: % over volts, so both fit */
    .batt { padding: 2px 9px; height: auto; min-height: 34px; flex: none; }
    .bt { display: flex; flex-direction: column; line-height: 1.1; }
    .bt .sep { display: none; }
    .bt b + .sep + .volts { font-size: 10.5px; color: var(--muted); font-weight: 600; }
    .bottomnav {
      display: grid; grid-template-columns: repeat(7, 1fr); position: fixed; left: 0; right: 0; bottom: 0; z-index: 10;
      height: calc(var(--nav) + env(safe-area-inset-bottom)); padding-bottom: env(safe-area-inset-bottom);
      background: var(--glass); border-top: 1px solid var(--line); backdrop-filter: blur(8px);
    }
    .bottomnav button {
      border: 0; background: none; color: var(--muted); display: flex; flex-direction: column; align-items: center;
      justify-content: center; gap: 3px; font-size: 11px; font-weight: 600; cursor: pointer; min-width: 0;
    }
    .bottomnav button.on { color: var(--text); }
    .bottomnav button.on :global(svg) { color: var(--accent); }
    .bottomnav :global(svg.i) { width: 22px; height: 22px; }
    main { padding: 10px 10px calc(16px + var(--nav) + var(--dockpad)); }
    .barpin { display: inline-grid; }  /* the sliders' pin, upright too */
  }
  /* On its side: one line, only the open tab named */
  @media (orientation: landscape) and (max-height: 600px) {
    .barpin { display: inline-grid; }
    .name { display: none; }
    .tab span { display: none; }
    .tab.on span { display: inline; }
    .tab { padding: 7px 10px; }
    main { padding: 8px max(12px, env(safe-area-inset-right)) 12px max(12px, env(safe-area-inset-left)); }
  }
  /* A Retroid at its largest display size: the bar in icons, battery % over volts */
  @media (orientation: landscape) and (max-height: 600px) and (max-width: 830px) {
    .appbar { gap: 7px; }
    .tabs { margin-left: 0; }
    .tab { padding: 7px; }
    .tab.on span, .pill span { display: none; }
    .pill { width: 44px; padding: 0; justify-content: center; }
    .batt { padding: 2px 9px; height: auto; min-height: 34px; flex: none; }
    .bt { display: flex; flex-direction: column; line-height: 1.1; }
    .bt .sep { display: none; }
    .bt b + .sep + .volts { font-size: 10.5px; color: var(--muted); font-weight: 600; }
  }
</style>
