<!-- Choose a file, or drop one on it. -->
<script lang="ts">
  import Icon from "./Icon.svelte";

  let { label, hint = "", accept = "", onfile, compact = false, disabled = false }: {
    label: string; hint?: string; accept?: string; onfile: (f: File) => void; compact?: boolean; disabled?: boolean;
  } = $props();

  let over = $state(false);
  let input: HTMLInputElement | undefined = $state();

  function drop(e: DragEvent) {
    e.preventDefault();
    over = false;
    const f = e.dataTransfer?.files[0];
    if (f && !disabled) onfile(f);
  }
</script>

<label class="drop" class:over class:compact class:disabled
       ondragover={(e) => { e.preventDefault(); over = true; }} ondragleave={() => (over = false)} ondrop={drop}>
  <input bind:this={input} type="file" {accept} {disabled} hidden
         onchange={() => { const f = input?.files?.[0]; if (f) onfile(f); if (input) input.value = ""; }} />
  {#if !compact}<Icon name="updates" />{/if}
  <span><b>{label}</b>{#if hint}<span class="hint">{hint}</span>{/if}</span>
</label>

<style>
  .drop {
    display: flex; flex-direction: column; align-items: center; gap: 6px; border: 2px dashed var(--line-2);
    border-radius: var(--r); padding: 20px; text-align: center; color: var(--muted); cursor: pointer; margin-top: 14px;
  }
  .drop.compact { flex-direction: row; justify-content: center; padding: 13px; }
  .drop:hover, .drop.over { border-color: var(--accent); color: var(--text); }
  .drop.disabled { opacity: .45; pointer-events: none; }
  .drop :global(svg.i) { width: 30px; height: 30px; color: var(--accent); }
  b { color: var(--text); }
  .hint { display: block; font-size: 13px; }
  .compact .hint { display: inline; margin-left: 8px; }
</style>
