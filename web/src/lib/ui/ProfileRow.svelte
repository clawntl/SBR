<!-- Profiles in one row: pick, save, save under a new name, delete (Default
     can't be: there the last button puts it back as it was). A new name
     is typed here (prompt() doesn't work in the Wi-Fi sign-in window). -->
<script lang="ts">
  import { ask } from "../ask.svelte";
  import { DEFAULT_PROFILE, type Profiles } from "../profiles";
  import Icon from "./Icon.svelte";

  let { profiles, label }: { profiles: Profiles; label: string } = $props();

  let naming = $state(false);
  let newName = $state("");
  const nameOk = $derived(newName.trim() !== "" && newName.trim() !== DEFAULT_PROFILE);
  const own = $derived(profiles.name !== DEFAULT_PROFILE);
  function startSaveAs() {
    newName = own ? `${profiles.name} 2` : "My profile";
    naming = true;
  }
  function finishSaveAs() {
    if (profiles.save(newName)) naming = false;
  }
  async function remove() {
    if (await ask(`Delete the profile "${profiles.name}"?`, "Its settings are lost; Default is used.", "Delete", true)) profiles.remove(profiles.name);
  }
</script>

<div class="prof">
  {#if naming}
    <input class="inp" aria-label="Profile name" maxlength="30" bind:value={newName}
           onkeydown={(e) => { if (e.key === "Enter" && nameOk) finishSaveAs(); }} />
    <button type="button" class="btn sm primary" disabled={!nameOk} onclick={finishSaveAs}>Save</button>
    <button type="button" class="btn sm ghost" onclick={() => (naming = false)}>Cancel</button>
  {:else}
    <select class="sel" aria-label={label} value={profiles.name} onchange={(e) => profiles.pick(e.currentTarget.value)}>
      {#each profiles.names as n (n)}<option value={n}>{n}{n === profiles.name && profiles.changed ? " (edited)" : ""}</option>{/each}
    </select>
    <button type="button" class="btn sm" disabled={!profiles.changed || !own} onclick={() => profiles.save()}>Save</button>
    <button type="button" class="btn sm ghost" onclick={startSaveAs}>Save as…</button>
    {#if own}
      <button type="button" class="iconbtn" title="Delete this profile" aria-label="Delete this profile" onclick={remove}><Icon name="trash" /></button>
    {:else}
      <button type="button" class="iconbtn" title="Reset to the defaults" aria-label="Reset to the defaults" disabled={!profiles.changed}
              onclick={() => profiles.pick(DEFAULT_PROFILE)}><Icon name="undo" /></button>
    {/if}
  {/if}
</div>

<style>
  .prof { display: flex; gap: 6px; align-items: center; }
  .prof .sel, .prof .inp { flex: 1; min-width: 0; }
  .prof .btn { flex: none; }
  @media (max-width: 500px) { .prof .btn { padding: 0 10px; } }
</style>
