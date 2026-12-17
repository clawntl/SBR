<script lang="ts">
  import { toastState } from "../log.svelte";
</script>

<div class="toast" class:show={toastState.show} class:bad={!toastState.ok} role="status">{toastState.text}</div>

<style>
  .toast {
    position: fixed; left: 50%; bottom: 20px; transform: translateX(-50%);
    padding: 10px 18px; border-radius: 8px; font-weight: 600; opacity: 0;
    transition: opacity 0.25s; pointer-events: none; background: var(--ok); color: #04170b; z-index: 20;
  }
  .toast.show { opacity: 0.95; }
  .toast.bad { background: var(--bad); color: #200404; }
</style>
