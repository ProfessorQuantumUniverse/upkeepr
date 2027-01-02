<script lang="ts">
  import { AlarmClock, Bot, CheckCheck, Coffee, Ellipsis, Hourglass, Inbox, Layers, ListChecks, ListFilter, ListTodo, MailOpen, MousePointerClick, Plus, RotateCcw, Search, SearchX, Trash2, X, Check } from '@lucide/svelte';
  import Detail from '../parts/Detail.svelte';
  import Empty from '../parts/Empty.svelte';
  import Menu from '../parts/Menu.svelte';
  import Priority from '../parts/Priority.svelte';
  import Row from '../parts/Row.svelte';
  import SortBar from '../parts/SortBar.svelte';
  import { store } from '../lib/store.svelte.ts';
  import type { Source } from '../lib/api.ts';

  const t = $derived(store.t);
  const f = $derived(store.filters);
  const todos = $derived(store.page === 'todos');
  const c = $derived(store.data?.counts);
  const views = $derived(todos ? [['todos', t.open, c?.todos], ['todos-done', t.done, 0]] : [...(c?.sort || f.view === 'sort' ? [['sort', t.sortView, c?.sort]] : []), ['open', t.open, c?.open], ['waiting', t.waiting, c?.waiting], ['snoozed', t.snoozed, c?.snoozed], ['bots', t.bots, c?.bots], ['done', t.done, 0]] as [string, string, number | undefined][]);
  const sources: Source[] = ['issue', 'pr', 'mail', 'review', 'security', 'crash', 'manual'];
  let q = $state(store.filters.q);
  let wait: ReturnType<typeof setTimeout>;
  // Searching looks everywhere, leaving the search returns to the open list.
  const search = () => { clearTimeout(wait); wait = setTimeout(() => store.setFilter(q.trim() ? { q, view: 'all' } : { q: '', view: todos ? 'todos' : 'open' }), 160); };
  $effect(() => { if (!store.filters.q) q = ''; });
  const filtered = $derived(!!(f.project || f.source || f.priority || f.q));
  const sel = $derived(store.selected);
  const prios = $derived([t.prio0, t.prio1, t.prio2, t.prio3]);
  const sorts = $derived([['smart', todos ? t.sortDue : t.sortSmart], ['priority', t.sortPriority], ['newest', t.sortNewest], ['oldest', t.sortOldest]] as [string, string][]);
  const chips = $derived([
    f.project && { key: 'project', label: store.project(Number(f.project))?.name ?? t.unsorted, clear: { project: '' }, small: true },
    f.source && { key: 'source', label: t[f.source as Source], clear: { source: '' } },
    f.priority && { key: 'priority', label: prios[Number(f.priority)]!, clear: { priority: '' } },
    f.sort !== 'smart' && { key: 'sort', label: sorts.find(([k]) => k === f.sort)?.[1] ?? '', clear: { sort: 'smart' } },
  ].filter(Boolean) as { key: string; label: string; clear: object; small?: boolean }[]);
  const empty = $derived(({ open: [Coffee, t.emptyInbox, t.emptyInboxText], waiting: [Hourglass, t.emptyWaiting, t.emptyWaitingText], snoozed: [AlarmClock, t.emptySnoozed, t.emptySnoozedText], done: [CheckCheck, t.emptyDone, t.emptyDoneText], bots: [Bot, t.emptyBots, t.emptyBotsText], todos: [ListTodo, t.emptyTodos, t.emptyTodosText], 'todos-done': [CheckCheck, t.emptyDone, t.emptyDoneText] } as Record<string, [any, string, string]>)[f.view] ?? [SearchX, t.emptyFilter, t.emptyFilterText]);
  const more = () => { store.limit += 100; void store.loadList(); };
</script>

<div class={['split', { reading: store.current !== null }]}>
  <section class="list" aria-label={todos ? t.todos : t.inbox}>
    <div class="head">
      <div class="bar">
        <label class="search"><Search size={16} /><input id="search" type="search" bind:value={q} oninput={search} placeholder={t.searchAll} aria-label={t.searchAll} />{#if q}<button onclick={() => { q = ''; search(); }} aria-label={t.clear}><X size={15} /></button>{/if}</label>
        <Menu label={t.filter} on={chips.some((c) => !c.small)}>
          {#snippet icon()}<ListFilter size={17} />{/snippet}
          {#snippet children()}<div class="filters">
            <label class="field only-small"><span>{t.project}</span><select value={f.project} onchange={(e) => store.setFilter({ project: e.currentTarget.value })}><option value="">{t.allProjects}</option>{#each store.projects as p (p.id)}<option value={String(p.id)}>{p.name}</option>{/each}<option value="none">{t.unsorted}</option></select></label>
            {#if !todos}<label class="field"><span>{t.source}</span><select value={f.source} onchange={(e) => store.setFilter({ source: e.currentTarget.value })}><option value="">{t.allSources}</option>{#each sources as s (s)}<option value={s}>{t[s]}</option>{/each}</select></label>{/if}
            <label class="field"><span>{t.priority}</span><select value={f.priority} onchange={(e) => store.setFilter({ priority: e.currentTarget.value })}><option value="">{t.allPriorities}</option>{#each [3, 2, 1, 0] as n (n)}<option value={String(n)}>{prios[n]}</option>{/each}</select></label>
            {#if !f.view.endsWith('done')}<label class="field"><span>{t.sort}</span><select value={f.sort} onchange={(e) => store.setFilter({ sort: e.currentTarget.value })}>{#each sorts as [k, label] (k)}<option value={k}>{label}</option>{/each}</select></label>{/if}
          </div>{/snippet}
        </Menu>
        <button class="btn icon" onclick={() => (store.modal = { kind: 'new', source: todos ? 'todo' : 'manual' })} title={todos ? t.newTodo : t.newManual} aria-label={todos ? t.newTodo : t.newManual}><Plus size={18} /></button>
      </div>
      <div class="second">
        {#if !f.q}<div class="views" role="group">{#each views as [v, label, n] (v)}<button aria-pressed={f.view === v} onclick={() => store.setFilter({ view: String(v), sort: 'smart' })}>{label}{#if n}<span class="num">{n}</span>{/if}</button>{/each}</div>{/if}
        {#if store.items.length}<button class="pickmode" aria-pressed={store.picking} onclick={() => (store.picking ? store.clearSelection() : (store.picking = true))} title="{t.select} (X)" aria-label={t.select}><ListChecks size={17} /></button>{/if}
      </div>
      {#if chips.length}<div class={['chips', { 'only-small': chips.every((c) => c.small) }]}>{#each chips as c (c.key)}<button class={['chip', { 'only-small': c.small }]} onclick={() => store.setFilter(c.clear)} aria-label="{t.remove}: {c.label}">{c.label}<X size={13} /></button>{/each}</div>{/if}
    </div>

    {#if f.view === 'sort' && store.items.length}<p class="explain muted">{t.sortIntro}</p>{/if}
    <div class={['rows', { picking: sel.length || store.picking }]} role="list">
      {#each store.items as item (item.id)}<Row {item} active={store.current === item.id} joined={f.view === 'sort'} onopen={() => store.show(item.id)} />{#if f.view === 'sort'}<SortBar {item} />{/if}{/each}
      {#if !store.items.length && store.loaded}
        {#if filtered}<Empty icon={SearchX} title={t.emptyFilter} text={t.emptyFilterText}><button class="btn" onclick={() => store.setFilter({ project: '', source: '', priority: '', q: '', view: f.view === 'all' ? (todos ? 'todos' : 'open') : f.view })}>{t.clear}</button></Empty>
        {:else}<Empty icon={empty[0]} title={empty[1]} text={empty[2]} />{/if}
      {/if}
      {#if store.items.length < store.total && store.items.length >= store.limit}<button class="btn more" onclick={more} disabled={store.loading}>{t.loadMore} ({store.total - store.items.length})</button>{/if}
    </div>

    {#if sel.length || store.picking}
      <div class="bulk" role="toolbar" aria-label={t.selected(sel.length)}>
        <span class="num">{t.selected(sel.length)}</span>
        {#if sel.length < store.items.length}<button class="btn plain all" onclick={() => (store.selected = store.items.map((i) => i.id))}>{t.selectAll}</button>{/if}
        <span class="gap"></span>
        {#if f.view.endsWith('done')}<button class="btn primary" disabled={!sel.length} onclick={() => store.act(sel, 'reopen')}><RotateCcw size={16} />{t.reopen}</button>
        {:else}<button class="btn icon primary" disabled={!sel.length} onclick={() => store.act(sel, 'done')} title={t.markDone} aria-label={t.markDone}><Check size={17} /></button>{/if}
        <button class="btn icon" disabled={!sel.length} onclick={() => (store.modal = { kind: 'snooze', ids: [...sel] })} title={t.snooze} aria-label={t.snooze}><AlarmClock size={17} /></button>
        {#if !todos && sel.length > 1}<button class="btn icon" onclick={() => store.act(sel, 'bundle', sel[0])} title={t.bundle} aria-label={t.bundle}><Layers size={17} /></button>{/if}
        <Menu label={t.moreActions} up>
          {#snippet icon()}<Ellipsis size={17} />{/snippet}
          {#snippet children(close)}
            {#each [3, 2, 1, 0] as n (n)}<button onclick={() => { close(); void store.act(sel, 'priority', n); }}><Priority value={n} />{prios[n]}</button>{/each}
            {#if f.view === 'sort'}<button onclick={() => { close(); void store.act(sel, 'sorted'); }}><Inbox size={15} />{t.sortKeep}</button>{/if}
            {#if !todos}<button onclick={() => { close(); void store.act(sel, 'waiting'); }}><Hourglass size={15} />{t.waitingFor}</button>{/if}
            <button onclick={() => { close(); void store.act(sel, 'read'); }}><MailOpen size={15} />{t.markRead}</button>
            {#if todos}<button onclick={() => { close(); void store.act(sel, 'delete'); }}><Trash2 size={15} />{t.delete}</button>{/if}
          {/snippet}
        </Menu>
        <button class="btn plain icon" onclick={() => store.clearSelection()} aria-label={t.close}><X size={17} /></button>
      </div>
    {/if}
  </section>

  <section class="detail" aria-label={t.details}>
    {#if store.detail && store.current === store.detail.id}{#key store.detail.id}<Detail d={store.detail} />{/key}
    {:else if store.current === null}<div class="none"><Empty icon={MousePointerClick} title={t.pickOne} text={t.pickHint} /></div>{/if}
  </section>
</div>

<style>
  .split { height: 100%; display: grid; grid-template-columns: minmax(340px, 420px) minmax(0, 1fr); }
  .list { position: relative; display: flex; flex-direction: column; min-height: 0; border-right: 1px solid var(--line); }
  .head { padding: 10px 14px; display: grid; grid-template-columns: minmax(0, 1fr); gap: 9px; border-bottom: 1px solid var(--line); } .bar { display: flex; gap: 8px; }
  .search { flex: 1; position: relative; display: flex; align-items: center; } .search > :global(svg) { position: absolute; left: 10px; color: var(--faint); } .search input { padding-left: 33px !important; padding-right: 32px !important; min-height: 34px; } .search button { position: absolute; right: 4px; padding: 8px; color: var(--muted); } input::-webkit-search-cancel-button { display: none; }
  .views { display: flex; gap: 2px; overflow-x: auto; scrollbar-width: none; margin: 0 -6px; } .views button { padding: 4px 8px; border-radius: 7px; color: var(--muted); font-weight: 550; white-space: nowrap; font-size: 13px; } .views button:hover { color: var(--text); } .views button[aria-pressed='true'] { background: var(--selected); color: var(--text); } .views span { margin-left: 5px; color: var(--faint); font-weight: 500; }
  .second { display: flex; align-items: center; min-height: 30px; gap: 8px; } .views { flex: 1; min-width: 0; } .pickmode { margin-left: auto; padding: 6px; border-radius: 7px; color: var(--muted); display: flex; } .pickmode:hover { color: var(--text); } .pickmode[aria-pressed='true'] { background: var(--selected); color: var(--text); }
  .filters { display: grid; gap: 12px; padding: 9px; } .chips { display: flex; flex-wrap: wrap; gap: 6px; } .only-small { display: none; }
  .explain { padding: 9px 16px; font-size: 13px; border-bottom: 1px solid var(--line); }
  .rows { flex: 1; overflow-y: auto; overflow-x: hidden; } .more { display: flex; margin: 16px auto; }
  .bulk { position: absolute; inset: auto 10px 10px; display: flex; align-items: center; gap: 6px; padding: 8px 8px 8px 14px; background: var(--raised); border: 1px solid var(--edge); border-radius: 12px; box-shadow: 0 10px 34px rgb(0 0 0 / 0.35); } .gap { flex: 1; } .all { padding: 0 6px; }
  .detail { min-width: 0; min-height: 0; } .none { height: 100%; display: grid; place-items: center; }
  @media (max-width: 860px) {
    .split { grid-template-columns: minmax(0, 1fr); } .list { border: 0; } .detail { display: none; } .reading .list { display: none; } .reading .detail { display: block; }
    .head { padding: 10px 12px; } .views button { padding: 9px 10px; } .search input { min-height: 42px; } .chips.only-small { display: flex; } .chip.only-small { display: inline-flex; } .field.only-small { display: grid; } .pickmode { padding: 10px; } .all { display: none; }
  }
</style>
