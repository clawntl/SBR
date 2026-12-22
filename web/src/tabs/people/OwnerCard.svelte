<!-- Settings: the owner password and the devices the robot remembers as the
     owner (they become the owner again by themselves). Only the owner
     changes them; the robot sends the remembered ones to the owner only. -->
<script lang="ts">
  import { people, isOwner, forget } from "../../lib/people.svelte";
  import { ask } from "../../lib/ask.svelte";
  import Card from "../../lib/ui/Card.svelte";
  import Icon from "../../lib/ui/Icon.svelte";

  const HELP = "The owner changes everything; other devices watch, or drive when the owner lets them. A device becomes the owner "
    + "with the owner password; the first device after a fresh install sets it. Remembered devices become the owner again by themselves.";
  const p = $derived(people.msg!);
  const own = $derived(isOwner());

  async function forgetOne(i: number, name: string, me: boolean) {
    if (await ask(`Forget ${name}?`, me ? "This device then needs the password to become the owner again." : "It then needs the password to become the owner again.", "Forget", true)) forget(i);
  }
</script>

<Card title="Owner" help={HELP} class="flexcol" view={!own}>
  <div class="lst">
    <div class="li">
      <span class="ic"><Icon name="lock" /></span>
      <span class="tx"><div class="tt">Owner password</div><div class="ts">{p.pw ? "Asked when a device becomes the owner" : "Not set"}</div></span>
      <button type="button" class="btn sm" disabled={!own} onclick={() => (people.dialog = "setpw")}>{p.pw ? "Change…" : "Set…"}</button>
    </div>
  </div>
  {#if own && p.remembered?.length}
    <h4>Remembered devices</h4>
    <div class="lst">
      {#each p.remembered as r, i (i)}
        <div class="li">
          <span class="pdev"><Icon name="crown" /></span>
          <span class="tx"><div class="tt">{r.name}</div>{#if r.me}<div class="ts">This device</div>{/if}</span>
          <button type="button" class="btn sm ghost bad" onclick={() => forgetOne(i, r.name, r.me)}>Forget</button>
        </div>
      {/each}
    </div>
  {/if}
</Card>

<style>
  h4 { margin: 16px 0 8px; font-size: 13px; color: var(--muted); font-weight: 650; }
  .ic :global(svg.i) { width: 20px; height: 20px; }
  .bad { color: var(--bad); }
</style>
