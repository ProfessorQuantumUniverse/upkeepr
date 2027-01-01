<script lang="ts">
  import { store } from '../lib/store.svelte.ts';
  let { id }: { id: number | null } = $props();
  const p = $derived(store.project(id));
</script>

<span class="wrap"><span class={['dot', { none: !p }]} style:--c={p?.color}></span><span class="cut">{p?.name ?? store.t.unsorted}</span></span>

<style>.wrap { display: inline-flex; align-items: center; gap: 6px; min-width: 0; }</style>
