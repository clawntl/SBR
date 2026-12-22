<!-- Over every tab: the banner under the app bar (someone asks the owner, the
     owner has left, nobody is the owner), the "robot is full" screen, and the
     people dialogs. With one device none of it shows. -->
<script lang="ts">
  import { people, isOwner, nobodyOwns, ownerGoneMs, canTakeOver, person, answer, becomeOwner } from "../../lib/people.svelte";
  import Icon from "../../lib/ui/Icon.svelte";
  import PeopleDialog from "./PeopleDialog.svelte";
  import SignIn from "./SignIn.svelte";
  import SetPassword from "./SetPassword.svelte";

  const p = $derived(people.msg);
  const asker = $derived(p && isOwner() && p.ask ? person(p.ask) : undefined);
  const gone = $derived(p && !isOwner() && p.gone >= 0 ? person(p.owner) : undefined);
  const secs = $derived(Math.max(0, Math.round(ownerGoneMs() / 1000)));
</script>

{#if people.full}
  <div class="pfull" role="alert">
    <div class="lbox">
      <span class="lic"><Icon name="people" /></span>
      <h2>SBR is full</h2>
      <p>Eight devices are on it already, the most it can take. Try again when one leaves.</p>
      <button type="button" class="btn primary" onclick={() => location.reload()}>Try again</button>
    </div>
  </div>
{:else if p}
  {#if asker}
    <div class="pbanner" role="status">
      <span class="pdev"><Icon name={asker.kind} /></span>
      <div class="tx"><b>{asker.name}</b> asks to {p.askWhat === "tune" ? "tune" : "drive"}.</div>
      <div class="btns">
        <button type="button" class="btn ghost sm" onclick={() => answer(false)}>No</button>
        <button type="button" class="btn primary sm" onclick={() => answer(true)}>Allow</button>
      </div>
    </div>
  {:else if gone}
    <div class="pbanner warn" role="status">
      <span class="pdev"><Icon name={gone.kind} /></span>
      <div class="tx"><b>{gone.name}</b>, the owner, left {secs} s ago.</div>
      <div class="btns">
        <button type="button" class="btn primary sm" disabled={!canTakeOver()} title={canTakeOver() ? "" : "After 30 s"} onclick={becomeOwner}>Take control</button>
      </div>
    </div>
  {:else if nobodyOwns()}
    <div class="pbanner" role="status">
      <span class="pdev"><Icon name="crown" /></span>
      <div class="tx">Nobody is the owner yet.</div>
      <div class="btns"><button type="button" class="btn primary sm" onclick={becomeOwner}>Become the owner</button></div>
    </div>
  {/if}

  {#if people.dialog === "people"}<PeopleDialog />
  {:else if people.dialog === "signin"}<SignIn />
  {:else if people.dialog === "setpw"}<SetPassword />{/if}
{/if}

<style>
  /* Floats under the app bar on every tab; never moves the page */
  .pbanner {
    position: fixed; z-index: 9; top: calc(var(--bar) + 10px); left: 50%; transform: translateX(-50%); animation: pin .2s ease-out;
    width: min(560px, calc(100% - 20px)); display: flex; align-items: center; gap: 12px; padding: 10px 10px 10px 12px; border-radius: 16px;
    background: var(--surface-2); border: 1px solid var(--accent); box-shadow: 0 14px 40px var(--shadow);
  }
  @keyframes pin { from { opacity: 0; transform: translate(-50%, -8px); } }
  .pbanner.warn { border-color: var(--warn-line); }
  .tx { flex: 1; min-width: 0; font-size: 14px; line-height: 1.3; text-wrap: balance; }
  .tx b { font-weight: 650; }
  .btns { display: flex; gap: 8px; flex: none; }
  .pfull { position: fixed; inset: 0; z-index: 40; background: var(--bg); display: grid; place-items: center; padding: 24px; }
  .lbox { display: flex; flex-direction: column; align-items: center; gap: 14px; text-align: center; max-width: 360px; }
  .lic { width: 64px; height: 64px; border-radius: 50%; display: grid; place-items: center; background: var(--warn-bg); border: 1px solid var(--warn-line); color: var(--warn); }
  .lic :global(svg.i) { width: 30px; height: 30px; }
  h2 { margin: 0; font-size: 22px; }
  p { margin: 0; color: var(--muted); text-wrap: pretty; }
</style>
