<script lang="ts">
  import { ArrowDownToLine, ArrowRightToLine, Check, CircleMinus, Copy, PackageCheck } from '@lucide/svelte';
  import { api, type Bucket, type ReleaseWindow } from '../lib/api.ts';
  import { store } from '../lib/store.svelte.ts';
  import Priority from './Priority.svelte';
  import SourceIcon from './SourceIcon.svelte';
  import WindowHead from './WindowHead.svelte';
  let { w }: { w: ReleaseWindow } = $props();
  const t = $derived(store.t);
  const finished = $derived(w.lists.now.filter((i) => i.finished && i.source !== 'security'));
  const secret = $derived(w.lists.now.some((i) => i.finished && i.source === 'security'));
  const copy = () => store.copy(finished.map((i) => `- ${i.title}${i.number ? ` (#${i.number})` : ''}`).join('\n'));
  async function released() {
    try {
      const { undo } = await api<{ undo: string }>('POST', `/windows/${w.project}/released`);
      store.toast(t.didReleaseNow, { undo });
      await store.refresh();
    } catch (e) { store.fail(e); }
  }
  const moves = (b: Bucket) => ([['now', t.toNow, ArrowDownToLine], ['later', t.toLater, ArrowRightToLine], ['none', t.toNone, CircleMinus]] as const).filter(([to]) => to !== b && (b !== 'none' || to === 'now'));
</script>

{#snippet rows(b: Bucket, count: number)}
  <ul class="card">{#each w.lists[b] as i (i.id)}<li class={{ finished: i.finished }}>
    <a href="#/{i.source === 'todo' ? 'todos' : 'inbox'}/{i.id}"><span class="ic">{#if i.finished}<Check size={16} aria-label={t.done} />{:else}<SourceIcon source={i.source} />{/if}</span>
      <span class="text"><span class="name">{i.title}</span><span class="sub muted">{#if i.number}<span class="num">#{i.number}</span>{/if}{#if i.author && !i.mine}<span class="cut">{i.author}</span>{/if}<span class="num">{store.ago(i.created_at)}</span>{#if i.finished && i.source === 'pr'}<span>{t.merged}</span>{:else if i.status === 'waiting'}<span>{t.waitingFor}</span>{:else if i.meta.draft}<span>{t.draft}</span>{/if}</span></span>
      <Priority value={i.priority} hideNone /></a>
    {#each moves(b) as [to, label, Icon] (to)}<button class="btn plain icon" onclick={() => store.act([i.id], 'slot', to)} title={label} aria-label="{label}: {i.title}"><Icon size={16} /></button>{/each}
  </li>{/each}{#if count > w.lists[b].length}<li class="more muted">{t.moreHidden(count - w.lists[b].length)}</li>{/if}</ul>
{/snippet}

<div class="card top"><WindowHead {w} />
  <div class="tools"><button class="btn" onclick={copy} disabled={!finished.length} title={secret ? t.noSecurity : undefined}><Copy size={15} />{t.copyChanges}</button>{#if w.state !== 'open'}<button class="btn" onclick={released} disabled={store.boot?.demo}><PackageCheck size={16} />{t.isReleased}</button>{/if}</div>
</div>
<section><h2>{t.inRelease} <span class="faint num">{w.total}</span></h2>{#if w.total}{@render rows('now', w.total)}{:else}<p class="muted">{t.emptyNow}</p>{/if}</section>
<section><h2>{t.afterCutoff} <span class="faint num">{w.later}</span> <small class="muted">{store.when(w.next.release)}</small></h2>{#if w.later}{@render rows('later', w.later)}{:else}<p class="muted">{t.emptyLater}</p>{/if}</section>
{#if w.none}<details class="more"><summary>{t.notPlanned} <span class="faint num">{w.none}</span></summary>{@render rows('none', w.none)}</details>{/if}

<style>
  .top { padding: 18px 20px; display: grid; gap: 16px; } .tools { display: flex; flex-wrap: wrap; gap: 8px; }
  section { margin-top: 26px; } h2 { margin-bottom: 9px; } h2 span { font-weight: 500; margin-left: 4px; } small { font-size: 13px; font-weight: 450; margin-left: 8px; } details { margin-top: 26px; } details ul { margin-top: 10px; }
  ul { list-style: none; margin: 0; padding: 0; } li { display: flex; align-items: center; padding-right: 8px; } li + li { border-top: 1px solid var(--line); } a { flex: 1; min-width: 0; display: flex; align-items: center; gap: 12px; padding: 9px 10px 10px 16px; text-decoration: none; } a:hover .name { text-decoration: underline; text-underline-offset: 3px; }
  .ic { align-self: start; padding-top: 2px; display: flex; color: var(--muted); } .finished .ic { color: var(--ok); } .text { flex: 1; min-width: 0; display: grid; } .name { overflow-wrap: anywhere; font-weight: 550; } .finished .name { color: var(--muted); font-weight: 450; } .sub { display: flex; gap: 9px; font-size: 12.5px; min-width: 0; } .more { padding: 10px 16px; } details.more { padding: 0; }
</style>
