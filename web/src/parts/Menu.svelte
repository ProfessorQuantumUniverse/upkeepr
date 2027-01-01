<script lang="ts">
  import type { Snippet } from 'svelte';
  let { label, icon, children, up = false, left = false, on = false, text = false }: { label: string; icon: Snippet; children: Snippet<[() => void]>; up?: boolean; left?: boolean; on?: boolean; text?: boolean } = $props();
  let open = $state(false);
  let el: HTMLElement;
  const close = () => (open = false);
  const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && open) { e.stopPropagation(); close(); el.querySelector('button')?.focus(); } };
</script>

<svelte:window onpointerdown={(e) => open && !el.contains(e.target as Node) && close()} />
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="menu" bind:this={el} onkeydown={key}>
  <button class={['btn', { on: open || on, text }]} onclick={() => (open = !open)} aria-expanded={open} title={label} aria-label={label}>{@render icon()}</button>
  {#if open}<div class={['pop', { up, left }]}>{@render children(close)}</div>{/if}
</div>

<style>
  .menu { position: relative; }
  .pop { position: absolute; right: 0; top: calc(100% + 6px); z-index: 20; min-width: 230px; max-width: min(320px, 90vw); max-height: 60vh; overflow: auto; padding: 5px; background: var(--raised); border: 1px solid var(--edge); border-radius: 10px; box-shadow: 0 14px 40px rgb(0 0 0 / 0.35); }
  .pop.left { right: auto; left: 0; } .text { min-height: 30px; padding: 0 9px; font-size: 13px; }
  .pop.up { top: auto; bottom: calc(100% + 6px); }
  .pop :global(> button), .pop :global(> a) { display: flex; align-items: center; gap: 10px; width: 100%; padding: 8px 10px; border-radius: 6px; text-align: left; text-decoration: none; }
  .pop :global(> button:hover), .pop :global(> a:hover), .pop :global(> button:focus-visible) { background: var(--hover); }
  @media (max-width: 860px) { .pop :global(> button), .pop :global(> a) { padding-block: 12px; } }
</style>
