<script lang="ts">
  import { askState, answer } from "../ask.svelte";
  import Modal from "./Modal.svelte";
</script>

{#if askState.open}
  <Modal title={askState.title} onclose={() => answer(false)}>
    <p>{askState.text}</p>
    {#snippet actions()}
      <button type="button" class="btn ghost" onclick={() => answer(false)}>Cancel</button>
      <button type="button" class="btn {askState.danger ? 'danger' : 'primary'}" onclick={() => answer(true)}>{askState.ok}</button>
    {/snippet}
  </Modal>
{/if}

<style>
  p { white-space: pre-line; margin: 0 0 6px; line-height: 1.5; }
</style>
