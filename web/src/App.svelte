<script lang="ts">
  import { robot } from "./lib/robot.svelte";
  import { ask } from "./lib/ask.svelte";
  import { toast } from "./lib/log.svelte";
  import { copyText } from "./lib/format";
  import Toast from "./lib/ui/Toast.svelte";
  import Ask from "./lib/ui/Ask.svelte";
  import Control from "./tabs/Control.svelte";

  const TABS = [
    { id: "tune", label: "Tune" },
    { id: "control", label: "Control" },
    { id: "drivers", label: "Drivers" },
    { id: "log", label: "Log" },
    { id: "info", label: "Info" },
  ] as const;
  type TabId = (typeof TABS)[number]["id"];

  const isTab = (s: string): s is TabId => TABS.some((t) => t.id === s);
  const fromHash = (): TabId => { const h = location.hash.slice(1); return isTab(h) ? h : "tune"; };
  let tab = $state<TabId>(fromHash());

  $effect(() => {
    document.body.classList.toggle("driving", tab === "control");
    try { history.replaceState(null, "", "#" + tab); } catch { /* sign-in window */ }
  });

  // Full screen hides the browser's bars, which take a third of a phone on its side.
  const canFull = !!document.documentElement.requestFullscreen;
  function toggleFull() {
    (document.fullscreenElement ? document.exitFullscreen()
      : document.documentElement.requestFullscreen({ navigationUI: "hide" })).catch(() => {});
  }

  // Android's sign-in window (captive portal) opens every link inside itself,
  // has no gamepads and no full screen, so it has to be left by hand.
  const ua = navigator.userAgent;
  const onAndroid = /Android/.test(ua);
  const inSignIn = onAndroid ? /; wv\)/.test(ua) : /iPhone|iPad|Macintosh/.test(ua) && !/Safari/.test(ua);
  const pageUrl = `${location.protocol}//${location.host}${location.pathname}`;
  async function openBrowser(e: MouseEvent) {
    if (!onAndroid) return;
    e.preventDefault();
    const yes = await ask("To leave the sign-in window:\n\n1. Tap \u22ee at the top right of the window.\n" +
      "2. Tap \u201cUse this network as is\u201d.\n3. Open Chrome and go to " + location.host + location.pathname +
      "\n\nAdd it to the home screen from Chrome's menu to skip this next time. If Chrome can't find it, " +
      "switch mobile data off.", "Copy address");
    if (yes) {
      const ok = await copyText(pageUrl);
      toast(ok ? "Address copied - paste it into Chrome" : `Couldn't copy: type ${location.host}`, ok);
    }
  }
</script>

<svelte:window onhashchange={() => (tab = fromHash())} />

<header class="top">
  <div class="titlebar">
    <h1>Self-balancing Robot<span class="name">{robot.info?.name ?? ""}</span></h1>
    <div class="status">
      <span class="dot" class:connected={robot.connected}></span>
      <span>{robot.status}</span>
      {#if onAndroid || inSignIn}
        <a href={pageUrl} target="_blank" rel="noopener" onclick={openBrowser}
           title="The sign-in window has no gamepads or full screen: open the page in a normal browser">
          {onAndroid ? "Open in Chrome" : "Open in browser"} ↗</a>
      {/if}
    </div>
  </div>
  <div class="tabs" role="tablist">
    {#each TABS as t (t.id)}
      <button type="button" class="tab" class:active={tab === t.id} role="tab" aria-selected={tab === t.id}
              onclick={() => (tab = t.id)}>{t.label}</button>
    {/each}
    {#if canFull}
      <button type="button" class="small full" title="Full screen" onclick={toggleFull}>&#x26F6;</button>
    {/if}
  </div>
</header>

<main>
  {#if tab === "control"}
    <Control />
  {:else}
    <section class="panel">
      <h2>{TABS.find((t) => t.id === tab)?.label}</h2>
      <p class="muted">This tab hasn't been moved to the new page yet: use the
        <a href="/old#{tab}">old page</a>.</p>
    </section>
  {/if}
</main>

<Toast />
<Ask />

<style>
  h1 { font-size: 1.3rem; margin: 0; }
  h1 .name { font-size: 0.85rem; font-weight: 500; color: var(--muted); margin-left: 6px; }
  header.top {
    position: sticky; top: 0; z-index: 5; background: var(--bg);
    padding: 14px 0 0; margin-bottom: 16px; border-bottom: 1px solid var(--border);
  }
  .titlebar { display: flex; align-items: center; justify-content: space-between; gap: 8px 20px; flex-wrap: wrap; }
  .status { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 0.9rem; color: var(--muted); }
  .dot { width: 10px; height: 10px; border-radius: 50%; background: var(--bad); flex: none; }
  .dot.connected { background: var(--ok); }
  .tabs { display: flex; gap: 4px; margin-top: 10px; overflow-x: auto; }
  .tab {
    flex: none; background: none; border: none; border-bottom: 2px solid transparent; border-radius: 0;
    color: var(--muted); padding: 8px 14px; font-size: 0.92rem;
  }
  .tab:hover { color: var(--text); }
  .tab.active { color: var(--text); border-bottom-color: var(--accent); }
  .full { margin-left: auto; flex: none; align-self: center; font-size: 1.05rem; line-height: 1; padding: 6px 10px; }
  p { margin: 0; line-height: 1.45; }

  /* Phone upright (Pixel 6: 412 px) */
  @media (max-width: 520px) and (orientation: portrait) {
    header.top { padding-top: 8px; margin-bottom: 10px; }
    h1 { font-size: 1.05rem; }
    h1 .name { display: none; }
    .tabs { margin-top: 4px; }
    .tab { padding: 10px 12px; }
  }

  /* Held sideways: tabs and status on one line */
  @media (orientation: landscape) and (max-height: 600px) {
    header.top { display: flex; align-items: center; gap: 12px; padding: 4px 0 0; margin-bottom: 8px; }
    h1 { display: none; }
    .titlebar { flex: none; order: 2; }
    .tabs { margin: 0; flex: 1; min-width: 0; }
    .tab { padding: 9px 12px; }
  }
</style>
