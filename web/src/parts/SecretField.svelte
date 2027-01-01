<script lang="ts">
  import { store } from '../lib/store.svelte.ts';
  let { label, value = $bindable(), saved, multiline = false, placeholder = '', oninput }: { label: string; value: string; saved: boolean; multiline?: boolean; placeholder?: string; oninput?: () => void } = $props();
</script>

<label class="field"><span>{label}</span>
  {#if multiline}<textarea class="mono" rows="4" bind:value {oninput} placeholder={saved ? '••••••••' : placeholder} autocomplete="off" spellcheck="false"></textarea>
  {:else}<input class="mono" type="password" bind:value {oninput} placeholder={saved ? '••••••••' : placeholder} autocomplete="new-password" spellcheck="false" />{/if}
  {#if saved}<small>{store.t.secretKept}</small>{/if}
</label>
