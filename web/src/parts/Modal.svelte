<script lang="ts">
  import { X } from '@lucide/svelte';
  import type { Snippet } from 'svelte';
  import { store } from '../lib/store.svelte.ts';
  let { title, onclose, children }: { title: string; onclose: () => void; children: Snippet } = $props();
  let el: HTMLDialogElement;
  $effect(() => el.showModal());
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<dialog bind:this={el} {onclose} onclick={(e) => e.target === el && el.close()} aria-label={title}>
  <header><h2>{title}</h2><button class="btn plain icon" onclick={() => el.close()} aria-label={store.t.close}><X size={18} /></button></header>
  <div class="body">{@render children()}</div>
</dialog>

<style>
  header { display: flex; align-items: center; justify-content: space-between; padding: 12px 12px 4px 20px; }
  .body { padding: 8px 20px 20px; }
</style>
