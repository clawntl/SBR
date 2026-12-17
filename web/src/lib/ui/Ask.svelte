<script lang="ts">
  import { askState, answer } from "../ask.svelte";
</script>

{#if askState.open}
  <div class="modal" role="dialog" aria-modal="true">
    <div class="box">
      <p>{askState.text}</p>
      <div class="actions">
        <button type="button" onclick={() => answer(false)}>Cancel</button>
        <button type="button" class={askState.danger ? "danger" : "primary"} onclick={() => answer(true)}>{askState.ok}</button>
      </div>
    </div>
  </div>
{/if}

<style>
  .modal {
    position: fixed; inset: 0; background: rgba(0, 0, 0, 0.6); display: flex;
    align-items: center; justify-content: center; padding: 20px; z-index: 10;
  }
  .box { background: var(--panel); border: 1px solid var(--border); border-radius: 10px; padding: 16px; max-width: 420px; }
  p { white-space: pre-line; margin: 0 0 14px; line-height: 1.45; }
  .actions { justify-content: flex-end; }
</style>
