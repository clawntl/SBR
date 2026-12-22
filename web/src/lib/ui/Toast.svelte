<script lang="ts">
  import { toastState } from "../log.svelte";
</script>

<div class="toast" class:show={toastState.show} class:bad={!toastState.ok} role="status">{toastState.text}</div>

<style>
  .toast {
    position: fixed; left: 50%; bottom: calc(20px + var(--nav) + var(--dockpad) + env(safe-area-inset-bottom)); transform: translate(-50%, 8px); max-width: calc(100vw - 32px);
    padding: 10px 18px; border-radius: 99px; font-weight: 600; opacity: 0; text-align: center;
    transition: opacity .2s, transform .2s; pointer-events: none; background: var(--ok); color: var(--on-ok); z-index: 40;
    box-shadow: 0 8px 24px var(--shadow);
  }
  .toast.show { opacity: .97; transform: translate(-50%, 0); }
  .toast.bad { background: var(--bad); color: var(--on-bad); }
</style>
