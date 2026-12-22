<!-- Become the owner, or take control when the owner has gone: the owner
     password. The page sends only a proof made with this connection's nonce
     (lib/people.svelte.ts signIn); a wrong one shows here, not as a toast. -->
<script lang="ts">
  import { people, signIn, nobodyOwns, isOwner } from "../../lib/people.svelte";
  import { on, quiet } from "../../lib/robot.svelte";
  import Modal from "../../lib/ui/Modal.svelte";

  let pw = $state("");
  let remember = $state(true);
  let bad = $state("");
  let sent = $state(false);
  let input = $state<HTMLInputElement>();
  const title = nobodyOwns() ? "Become the owner" : "Take control";
  const close = () => (people.dialog = "");

  $effect(() => {
    input?.focus();
    quiet.prefix = "Wrong password|Too many tries";
    const off = on("notice", (n) => {
      const t = String(n.text ?? "");
      if (t.startsWith("Wrong password") || t.startsWith("Too many tries") || t.startsWith("The owner is here")) {
        bad = t.startsWith("Wrong") ? "Wrong password." : t + ".";
        sent = false;
        input?.select();
      }
    });
    return () => { off(); quiet.prefix = ""; };
  });
  // Signed in: the robot says this device is the owner now
  $effect(() => { if (isOwner()) close(); });

  function go() {
    if (!pw || sent) return;
    bad = "";
    sent = true;
    signIn(pw, remember);
    setTimeout(() => (sent = false), 3000);
  }
</script>

<Modal {title} onclose={close}>
  <h4 class="h">Owner password</h4>
  <div class="pwrow">
    <input class="pw" type="password" autocomplete="current-password" placeholder="Password" aria-label="Owner password" bind:this={input} bind:value={pw}
           onkeydown={(e) => { if (e.key === "Enter") go(); }} />
    <button type="button" class="btn primary" disabled={!pw || sent} onclick={go}>Sign in</button>
  </div>
  {#if bad}<div class="callout bad gap">{bad}</div>{/if}
  <label class="sw"><input type="checkbox" role="switch" class="switch" bind:checked={remember} />Remember this device</label>
  <p class="fine">Forgot it? It can be cleared over USB with the batteries out (console: <code>owner reset</code>).</p>
  {#snippet actions()}<button type="button" class="btn ghost" onclick={close}>Cancel</button>{/snippet}
</Modal>

<style>
  .h { margin: 4px 0 8px; }
  .pwrow { display: flex; gap: 10px; align-items: center; }
  .pw { flex: 1; min-width: 0; height: 40px; border-radius: var(--r-sm); border: 1px solid var(--line-2); background: var(--bg); padding: 0 10px; font-size: 15px; }
  .pw:focus { border-color: var(--accent); outline: none; }
  .gap { margin: 12px 0 0; }
  .sw { display: flex; align-items: center; gap: 10px; font-size: 14px; font-weight: 600; cursor: pointer; margin-top: 16px; }
</style>
