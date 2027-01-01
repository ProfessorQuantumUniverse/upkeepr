<script lang="ts">
  import Modal from './Modal.svelte';
  import { store } from '../lib/store.svelte.ts';
  const t = $derived(store.t);
  const keys = $derived([['J K', t.kMove], ['E', t.kDone], ['S', t.kSnooze], ['W', t.kWaiting], ['1 2 3 0', t.kPriority], ['O', t.kOpen], ['X', t.kSelect], ['B', t.kBundle], ['/', t.kSearch], ['N', t.kNew], ['Z', t.kUndo], ['G + T I D R S', t.kGo], ['?', t.kHelp], ['Esc', t.kEscape]]);
</script>

<Modal title={t.shortcuts} onclose={() => (store.modal = null)}>
  <dl>{#each keys as [k, label] (k)}<dt>{#each k!.split(' ') as x, n (n)}{#if x === '+'}<span class="faint">+</span>{:else}<kbd>{x}</kbd>{/if}{/each}</dt><dd>{label}</dd>{/each}</dl>
</Modal>

<style>
  dl { display: grid; grid-template-columns: auto 1fr; gap: 9px 20px; margin: 0; } dt { display: flex; gap: 4px; align-items: center; } dd { margin: 0; color: var(--muted); }
</style>
