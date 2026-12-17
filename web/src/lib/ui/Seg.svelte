<!-- Segmented control: one of a few choices. -->
<script lang="ts" generics="T">
  let { options, value, onchange, label = "", disabled = false, class: cls = "" }: {
    options: { value: T; label: string; title?: string }[];
    value: T; onchange: (v: T) => void; label?: string; disabled?: boolean; class?: string;
  } = $props();
</script>

<div class="seg {cls}" role="radiogroup" aria-label={label}>
  {#each options as o (o.value)}
    <button type="button" role="radio" aria-checked={o.value === value} class:on={o.value === value} title={o.title}
            {disabled} onclick={() => { if (o.value !== value) onchange(o.value); }}>{o.label}</button>
  {/each}
</div>
