<script lang="ts">
  import { store } from '../lib/store.svelte.ts';
  let { value, hideNone = false }: { value: number; hideNone?: boolean } = $props();
  const label = $derived([store.t.prio0, store.t.prio1, store.t.prio2, store.t.prio3][value]);
</script>

{#if value || !hideNone}
  <svg width="14" height="14" viewBox="0 0 14 14" role="img" aria-label={label}>
    <title>{label}</title>
    {#each [1, 2, 3] as n (n)}
      <rect x={(n - 1) * 5} y={11 - n * 3} width="3.4" height={n * 3 + 2} rx="1" fill={value >= n ? 'var(--text)' : 'var(--edge)'} />
    {/each}
  </svg>
{/if}

<style>svg { flex: none; }</style>
