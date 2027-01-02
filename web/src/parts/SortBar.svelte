<script lang="ts">
  import type { Item } from '../lib/api.ts';
  import { store } from '../lib/store.svelte.ts';
  import Priority from './Priority.svelte';
  let { item }: { item: Item } = $props();
  const t = $derived(store.t);
  const act = (action: string, value?: unknown) => store.act([item.id], action, value);
</script>

<div class="sortbar" role="group" aria-label="{t.sortView}: {item.title}">
  {#if !item.repo_id}<select class={{ missing: !item.project_id }} value={item.project_id ? String(item.project_id) : ''} onchange={(e) => act('project', e.currentTarget.value ? Number(e.currentTarget.value) : null)} aria-label={t.project}><option value="">{t.pickProject}</option>{#each store.projects as p (p.id)}<option value={String(p.id)}>{p.name}</option>{/each}</select>{/if}
  <span class="prios">{#each [[3, t.prio3], [2, t.prio2], [1, t.prio1]] as const as [n, label] (n)}<button class="btn" aria-pressed={item.priority === n} onclick={() => act('priority', n)} title="{t.priority}: {label} ({4 - n})"><Priority value={n} />{label}</button>{/each}</span>
  <button class="btn plain" onclick={() => act('sorted')} title="{t.sortKeepHint} (0)">{t.sortKeep}</button>
</div>

<style>
  .sortbar { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 2px 14px 11px 44px; border-bottom: 1px solid var(--line); }
  select { flex: 1 1 100%; min-height: 30px; padding-block: 3px; font-size: 13px; } .missing { color: var(--muted); }
  .prios { display: flex; gap: 4px; } .btn { min-height: 30px; padding: 0 9px; font-size: 12.5px; gap: 6px; } .plain { margin-left: auto; }
  @media (max-width: 860px) { .sortbar { padding-left: 14px; } .btn { min-height: 42px; } .prios { flex: 1; } .prios .btn { flex: 1; } }
</style>
