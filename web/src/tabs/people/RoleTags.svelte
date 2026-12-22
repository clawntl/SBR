<!-- A device's roles as tags, stacked: Owner, Driving, Tuning, or Watching. -->
<script lang="ts">
  import { people } from "../../lib/people.svelte";
  import Icon from "../../lib/ui/Icon.svelte";

  let { n }: { n: number } = $props();
  const p = $derived(people.msg!);
  const gone = $derived(n === p.owner && p.gone >= 0);
</script>

<!-- An owner who has left has no role tags: its row says when it left. -->
{#if !gone}
  <div class="roles">
    {#if n === p.owner}<span class="role own"><Icon name="crown" />Owner</span>{/if}
    {#if n === p.driver}<span class="role drv"><Icon name="drive" />Driving</span>{/if}
    {#if n === p.tuner}<span class="role tun"><Icon name="tune" />Tuning</span>{/if}
    {#if n !== p.owner && n !== p.driver && n !== p.tuner}<span class="role"><Icon name="eye" />Watching</span>{/if}
  </div>
{/if}

<style>
  .roles { display: flex; flex-direction: column; align-items: flex-end; gap: 5px; flex: none; }
</style>
