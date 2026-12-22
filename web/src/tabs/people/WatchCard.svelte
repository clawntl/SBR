<!-- Drive, for a device that isn't driving: who is, in place of the stick, and
     a way to ask (or, for the owner, to take driving back). -->
<script lang="ts">
  import { people, isOwner, askingFor, canTakeOver, nobodyOwns, nameOf, ask, cancelAsk, give, becomeOwner } from "../../lib/people.svelte";
  import Icon from "../../lib/ui/Icon.svelte";

  const p = $derived(people.msg!);
  const who = $derived(
    p.driver && !(p.driver === p.owner && p.gone >= 0) ? `${p.driver === p.me ? "You are" : nameOf(p.driver) + " is"} driving.`
    : !p.owner ? "Nobody is the owner yet." : "Nobody is driving.");
</script>

<div class="watchcard">
  <span class="lic"><Icon name="eye" /></span>
  <b>Watching</b>
  <p>{who}</p>
  {#if isOwner()}
    <button type="button" class="btn primary" onclick={() => give(p.me, "drive", true)}>Take back</button>
  {:else if canTakeOver()}
    <button type="button" class="btn primary" onclick={becomeOwner}>{nobodyOwns() ? "Become the owner" : "Take control"}</button>
  {:else if askingFor() === "drive"}
    <button type="button" class="btn ghost" onclick={cancelAsk}>Asked… Cancel</button>
  {:else}
    <button type="button" class="btn primary" disabled={p.gone >= 0} onclick={() => ask("drive")}>Ask to drive</button>
  {/if}
</div>

<style>
  .watchcard { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; text-align: center;
    width: min(100%, 440px); aspect-ratio: 1; border-radius: 50%; border: 1px dashed var(--line-2); padding: 30px; }
  .lic { width: 56px; height: 56px; border-radius: 50%; display: grid; place-items: center; background: var(--accent-dim); color: var(--accent);
    border: 1px solid color-mix(in srgb, var(--accent) 45%, var(--line)); }
  .lic :global(svg.i) { width: 28px; height: 28px; }
  b { font-size: 18px; font-weight: 650; }
  p { margin: 0; color: var(--muted); font-size: 14px; text-wrap: balance; }
  .btn { border-radius: 999px; margin-top: 4px; }
  @media (orientation: portrait) and (max-width: 700px) {
    .watchcard { width: 100%; aspect-ratio: auto; border-radius: var(--r); padding: 22px 16px; }
  }
  @media (orientation: landscape) and (max-height: 600px) {
    .watchcard { grid-area: r; width: min(250px, 30vw); aspect-ratio: auto; border-radius: var(--r); padding: 22px 14px; margin-right: 14px; }
  }
</style>
