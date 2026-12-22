<!-- Segmented control: one of a few choices. mark: a dot after the label
     (unsaved changes in that group of settings). -->
<script lang="ts" generics="T">
  let { options, value, onchange, label = "", disabled = false, class: cls = "" }: {
    options: { value: T; label: string; title?: string; mark?: boolean }[];
    value: T; onchange: (v: T) => void; label?: string; disabled?: boolean; class?: string;
  } = $props();
</script>

<div class="seg {cls}" role="radiogroup" aria-label={label}>
  {#each options as o (o.value)}
    <button type="button" role="radio" aria-checked={o.value === value} class:on={o.value === value} class:mark={o.mark} title={o.title}
            {disabled} onclick={() => { if (o.value !== value) onchange(o.value); }}>{o.label}</button>
  {/each}
</div>

<style>
  .mark::after { content: ""; width: 7px; height: 7px; border-radius: 50%; background: var(--accent); flex: none; }
</style>
