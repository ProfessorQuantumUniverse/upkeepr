<script lang="ts">
  import type { ReleaseWindow } from '../lib/api.ts';
  import { store } from '../lib/store.svelte.ts';
  let { w }: { w: Omit<ReleaseWindow, 'lists' | 'none'> } = $props();
  const t = $derived(store.t);
  const state = $derived({ open: t.stateOpen, closed: t.stateClosed, due: t.stateDue }[w.state]);
</script>

<div class="head">
  <div class="dates">
    <div class={{ past: w.state !== 'open' }}><span class="muted">{t.cutoff}</span><b class="num">{store.when(w.cutoff)}</b>{#if w.state === 'open'}<span class="muted">{store.until(w.cutoff)}</span>{/if}</div>
    <div><span class="muted">{t.release}</span><b class="num">{store.when(w.release)}</b>{#if w.state !== 'due'}<span class="muted">{store.until(w.release)}</span>{/if}</div>
    <span class={['tag', { strong: w.state === 'due' }]}>{state}</span>
  </div>
  <div class="bar" role="progressbar" aria-label={t.doneOf(w.done, w.total)} aria-valuemin="0" aria-valuemax={w.total} aria-valuenow={w.done}><i style:width="{w.total ? (w.done / w.total) * 100 : 0}%"></i></div>
  <p class="muted num">{t.doneOf(w.done, w.total)}{#if w.later}{' · '}{t.afterCutoff}: {w.later}{/if}</p>
</div>

<style>
  .head { display: grid; gap: 10px; min-width: 0; } .dates { display: flex; flex-wrap: wrap; align-items: start; gap: 10px 32px; } .dates > div { display: grid; gap: 1px; font-size: 13px; } .dates b { font-size: 15px; font-weight: 600; } .past b { color: var(--muted); } .tag { margin-left: auto; }
  .bar { height: 6px; border-radius: 3px; background: var(--hover); overflow: hidden; } .bar i { display: block; height: 100%; border-radius: 3px; background: var(--ok); } p { margin: 0; font-size: 13px; }
  @media (max-width: 860px) { .dates { gap: 10px 22px; } .tag { margin-left: 0; } }
</style>
