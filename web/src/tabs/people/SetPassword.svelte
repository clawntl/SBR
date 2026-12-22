<!-- Set or change the owner password. With none set yet (a fresh install, or
     cleared over USB) the first device on the robot is the owner and must set
     one straight away: then this dialog has no Cancel and can't be closed. -->
<script lang="ts">
  import { people, setPassword, mustSetPassword, PW_MIN } from "../../lib/people.svelte";
  import Modal from "../../lib/ui/Modal.svelte";

  const first = mustSetPassword();
  let a = $state("");
  let b = $state("");
  let remember = $state(true);
  let input = $state<HTMLInputElement>();
  const ok = $derived(a.length >= PW_MIN && a === b);
  const hint = $derived(a.length < PW_MIN ? `At least ${PW_MIN} characters.` : b && a !== b ? "The two don't match." : ok ? "✓" : "Type it again.");
  const close = () => { if (!mustSetPassword()) people.dialog = ""; };

  $effect(() => { input?.focus(); });
  // Set: the robot says it has one now
  $effect(() => { if (first && people.msg?.pw) people.dialog = ""; });

  function set() {
    if (!ok) return;
    setPassword(a, remember);
    if (!first) people.dialog = "";
  }
</script>

<Modal title={first ? "Set an owner password" : "Change the owner password"} onclose={close}>
  {#if first}<p class="lead">You are the owner: the first device on it. Other devices will need this password to become the owner.</p>{/if}
  <label class="f">New password<input class="pw" type="password" autocomplete="new-password" bind:this={input} bind:value={a} /></label>
  <label class="f">Again<input class="pw" type="password" autocomplete="new-password" bind:value={b} onkeydown={(e) => { if (e.key === "Enter") set(); }} /></label>
  <p class="fine" class:good={ok}>{hint}</p>
  <label class="sw"><input type="checkbox" role="switch" class="switch" bind:checked={remember} />Remember this device</label>
  {#snippet actions()}
    {#if !first}<button type="button" class="btn ghost" onclick={close}>Cancel</button>{/if}
    <button type="button" class="btn primary" disabled={!ok} onclick={set}>Set password</button>
  {/snippet}
</Modal>

<style>
  .lead { margin-top: 0; }
  .f { display: block; font-size: 12px; color: var(--muted); font-weight: 600; margin-top: 12px; }
  .pw { display: block; width: 100%; height: 40px; margin-top: 6px; border-radius: var(--r-sm); border: 1px solid var(--line-2); background: var(--bg); padding: 0 10px; font-size: 15px; color: var(--text); }
  .pw:focus { border-color: var(--accent); outline: none; }
  .good { color: var(--ok); }
  .sw { display: flex; align-items: center; gap: 10px; font-size: 14px; font-weight: 600; cursor: pointer; margin-top: 14px; }
</style>
