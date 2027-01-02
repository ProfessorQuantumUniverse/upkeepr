<script lang="ts">
  import { ChevronRight } from '@lucide/svelte';
  import type { Today } from '../lib/api.ts';
  import { store } from '../lib/store.svelte.ts';
  import Priority from './Priority.svelte';
  import ProjectName from './ProjectName.svelte';
  import SourceIcon from './SourceIcon.svelte';
  import WindowHead from './WindowHead.svelte';
  let { w }: { w: Today['plan'][number] } = $props();
  const t = $derived(store.t);
  const rest = $derived(w.total - w.done - w.items.length);
</script>

<div class="card plan">
  <a class="head" href="#/releases/{w.project}"><span class="who"><ProjectName id={w.project} /><ChevronRight size={17} /></span><WindowHead {w} /></a>
  {#if w.items.length}<ul>{#each w.items as i (i.id)}<li><a href="#/{i.source === 'todo' ? 'todos' : 'inbox'}/{i.id}"><SourceIcon source={i.source} /><span class="cut">{i.title}</span>{#each (i.meta.labels ?? []).slice(0, 1) as l (l)}<span class="tag">{l}</span>{/each}<Priority value={i.priority} hideNone /></a></li>{/each}
    {#if rest > 0}<li><a class="muted" href="#/releases/{w.project}">{t.planRest(rest)}</a></li>{/if}</ul>{/if}
</div>

<style>
  .plan + :global(.plan) { margin-top: 12px; } .head { display: grid; gap: 12px; padding: 14px 16px; text-decoration: none; border-radius: 11px; } .head:hover { background: var(--hover); } .who { display: flex; justify-content: space-between; font-weight: 600; }
  ul { list-style: none; margin: 0; padding: 4px 0; border-top: 1px solid var(--line); } li a { display: flex; align-items: center; gap: 10px; min-width: 0; padding: 6px 16px; text-decoration: none; } li a:hover { background: var(--hover); } .cut { flex: 1; } .tag { flex: none; max-width: 130px; overflow: hidden; }
  @media (max-width: 860px) { li a { padding-block: 11px; } }
</style>
