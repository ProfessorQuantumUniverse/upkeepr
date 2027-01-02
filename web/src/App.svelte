<script lang="ts">
  import { ChartLine, House, Inbox as InboxIcon, Keyboard, ListTodo, LogOut, Package, Plus, RefreshCw, Settings as Cog, TriangleAlert, WifiOff, X } from '@lucide/svelte';
  import { api } from './lib/api.ts';
  import { brand } from './lib/i18n.ts';
  import { type Page, store } from './lib/store.svelte.ts';
  import Composer from './parts/Composer.svelte';
  import Customize from './parts/Customize.svelte';
  import Help from './parts/Help.svelte';
  import Snooze from './parts/Snooze.svelte';
  import Inbox from './views/Inbox.svelte';
  import Login from './views/Login.svelte';
  import Releases from './views/Releases.svelte';
  import Settings from './views/Settings.svelte';
  import Stats from './views/Stats.svelte';
  import Today from './views/Today.svelte';

  const t = $derived(store.t);
  const c = $derived(store.data?.counts);
  const nav = $derived([['today', House, t.today, 0], ['inbox', InboxIcon, t.inbox, c?.open], ['todos', ListTodo, t.todos, c?.todos], ['releases', Package, t.releases, 0], ['stats', ChartLine, t.stats, 0]] as [Page, typeof House, string, number | undefined][]);
  const inList = $derived(store.page === 'inbox' || store.page === 'todos');
  // Releases and statistics can show a single project too, everything else leads to the inbox.
  const scoped = $derived(inList || ((store.page === 'releases' || (store.page === 'stats' && !store.sub)) && store.filters.project !== 'none'));
  const counts = $derived((store.page === 'todos' ? c?.todoProjects : c?.projects) ?? {});
  const pick = (id: string) => { const next = store.filters.project === id ? '' : id; if (inList) store.setFilter({ project: next }); else if (scoped && id !== 'none') { store.filters.project = next; if (store.page === 'releases' && store.sub) store.go('releases'); } else { store.filters.project = id; store.go('inbox'); } };
  $effect(() => { document.documentElement.lang = store.lang; });
  $effect(() => { document.title = c?.open ? `(${c.open}) ${brand.name}` : brand.name; });
  let hideWarning = $state('');
  const warning = $derived(store.broken.map(([m, x]) => m + x.error).join());

  let g = 0;
  function key(e: KeyboardEvent) {
    if (!store.boot?.user || store.modal || e.ctrlKey || e.metaKey || e.altKey) return;
    const el = e.target as HTMLElement;
    if (e.key === 'Escape') {
      if (el.matches('input, textarea, select')) return el.blur();
      if (store.selected.length || store.picking) store.clearSelection(); else if (store.current !== null) store.show(null);
      return;
    }
    if (el.closest('input:not([type=checkbox]), textarea, select, [contenteditable]')) return;
    const k = e.key.toLowerCase();
    if (Date.now() - g < 1200) {
      g = 0;
      const page = ({ t: 'today', i: 'inbox', d: 'todos', r: 'releases', s: 'stats' } as Record<string, Page>)[k];
      if (page) { e.preventDefault(); return store.go(page); }
    }
    const done = () => e.preventDefault();
    if (k === 'g') return void (g = Date.now());
    if (k === '?') return done(), void (store.modal = { kind: 'help' });
    if (k === 'n') return done(), void (store.modal = { kind: 'new', source: 'todo' });
    if (k === 'z') return done(), void store.undo();
    if (k === '/') { done(); if (!inList) store.go('inbox'); return void setTimeout(() => document.getElementById('search')?.focus(), 30); }
    if (store.page === 'today') return today(k, done);
    if (!inList) return;
    const items = store.items;
    const at = items.findIndex((i) => i.id === store.current);
    if (k === 'j' || k === 'k') { done(); const next = items[at < 0 ? 0 : Math.max(0, Math.min(items.length - 1, at + (k === 'j' ? 1 : -1)))]; if (next) store.show(next.id); return; }
    const ids = store.selected.length ? [...store.selected] : store.current !== null ? [store.current] : [];
    if (!ids.length) return;
    const one = store.detail?.id === ids[0] ? store.detail : items.find((i) => i.id === ids[0]);
    if (k === 'e') return done(), void store.act(ids, one?.status === 'done' && ids.length === 1 ? 'reopen' : 'done');
    if (k === 's') return done(), void (store.modal = { kind: 'snooze', ids });
    if (k === 'w' && store.page !== 'todos') return done(), void store.act(ids, 'waiting');
    if (k === 'b' && ids.length > 1) return done(), void store.act(ids, 'bundle', ids[0]);
    if (k === 'o' && one?.url) return done(), void window.open(one.url, '_blank', 'noreferrer');
    if (k === 'x' && store.current !== null) return done(), void (store.selected = store.selected.includes(store.current) ? store.selected.filter((i) => i !== store.current) : [...store.selected, store.current]);
    const p = { 1: 3, 2: 2, 3: 1, 0: 0 }[k];
    if (p !== undefined) return done(), void (p === 0 && store.filters.view === 'sort' ? store.act(ids, 'sorted') : store.act(ids, 'priority', p));
  }
  /** On Today the keys work on the row that has the focus. */
  function today(k: string, done: () => void) {
    const rows = () => [...document.querySelectorAll<HTMLElement>('main [data-id]')];
    const all = rows();
    const at = all.indexOf(document.activeElement as HTMLElement);
    if (k === 'j' || k === 'k') { done(); all[at < 0 ? 0 : Math.max(0, Math.min(all.length - 1, at + (k === 'j' ? 1 : -1)))]?.focus(); return; }
    const id = Number(all[at]?.dataset.id);
    const item = Object.values(store.today?.lists ?? {}).flat().find((i) => i.id === id);
    if (!item) return;
    const then = (p: Promise<void>) => { done(); requestAnimationFrame(() => { const r = rows(); r[Math.min(at, r.length - 1)]?.focus(); }); void p; };
    if (k === 'e') then(store.act([id], 'done'));
    else if (k === 'w' && item.source !== 'todo') then(store.act([id], 'waiting'));
    else if (k === 's') { done(); store.modal = { kind: 'snooze', ids: [id] }; } else if (k === 'o' && item.url) { done(); window.open(item.url, '_blank', 'noreferrer'); } else {
      const p = { 1: 3, 2: 2, 3: 1, 0: 0 }[k];
      if (p !== undefined) { done(); void store.act([id], 'priority', p); }
    }
  }
  async function logout() { await api('POST', '/logout').catch(() => {}); location.reload(); }
</script>

<svelte:window onkeydown={key} />

{#if store.bootError}
  <div class="empty center"><WifiOff size={34} strokeWidth={1.3} /><h2>{store.wrongHost ? t.wrongHostTitle : t.offline}</h2>{#if store.wrongHost}<p class="muted">{t.wrongHost}</p>{/if}<button class="btn" onclick={() => location.reload()}>{t.retry}</button></div>
{:else if store.boot && !store.boot.user}<Login />
{:else if store.boot}
  <div class={['shell', { reading: inList && store.current !== null }]}>
    <aside>
      <a class="brand" href="#/today"><img src="/logo.svg" alt="" width="26" height="26" />{brand.name}</a>
      <nav aria-label={brand.name}>
        {#each nav as [page, Icon, label, n] (page)}<a href="#/{page}" aria-current={store.page === page ? 'page' : undefined}><Icon size={17} strokeWidth={1.9} /><span>{label}</span>{#if n}<span class="count num">{n}</span>{/if}</a>{/each}
      </nav>
      {#if store.projects.length}
        <div class="projects">
          <h3>{t.projects}</h3>
          <button aria-pressed={scoped && !store.filters.project} onclick={() => pick('')}><span class="stack"></span><span class="cut">{t.allProjects}</span></button>
          {#each store.projects as p (p.id)}<button aria-pressed={scoped && store.filters.project === String(p.id)} onclick={() => pick(String(p.id))}><span class="dot" style:--c={p.color}></span><span class="cut">{p.name}</span>{#if counts[p.id]}<span class="count num">{counts[p.id]}</span>{/if}</button>{/each}
          {#if counts.none || store.filters.project === 'none'}<button aria-pressed={inList && store.filters.project === 'none'} onclick={() => pick('none')}><span class="dot none"></span><span class="cut">{t.unsorted}</span><span class="count num">{counts.none ?? ''}</span></button>{/if}
        </div>
      {/if}
      <div class="foot">
        <button class="btn plain icon" onclick={() => (store.modal = { kind: 'new', source: 'todo' })} title="{t.newTodo} (N)" aria-label={t.newTodo}><Plus size={18} /></button>
        <button class={['btn plain icon', { spin: store.syncing }]} onclick={() => store.sync()} disabled={store.syncing || store.boot.demo} title={store.syncing ? t.syncing : t.sync} aria-label={t.sync}><RefreshCw size={16} /></button>
        <button class="btn plain icon" onclick={() => (store.modal = { kind: 'help' })} title="{t.shortcuts} (?)" aria-label={t.shortcuts}><Keyboard size={17} /></button>
        <a class={['btn plain icon', { on: store.page === 'settings' }]} href="#/settings" title={t.settings} aria-label={t.settings}><Cog size={17} /></a>
        {#if store.boot.login}<button class="btn plain icon" onclick={logout} title={t.logout} aria-label={t.logout}><LogOut size={16} /></button>{/if}
      </div>
    </aside>
    <div class="content">
      {#if store.boot.demo}<p class="banner">{t.demoBanner}</p>{/if}
      {#if store.offline}<p class="banner warn" role="status"><WifiOff size={15} />{t.offline}</p>
      {:else if store.broken.length && hideWarning !== warning}<p class="banner warn" role="status"><TriangleAlert size={15} /><span class="cut">{t.sourceError}: {store.broken.map(([m]) => m).join(', ')}</span><a href="#/settings/{store.broken[0]![0] === 'cloudflare' || store.broken[0]![0] === 'imap' ? 'mail' : store.broken[0]![0]}">{t.details}</a><button onclick={() => (hideWarning = warning)} aria-label={t.close}><X size={15} /></button></p>{/if}
      <main>
        {#if store.page === 'today'}<Today />{:else if inList}{#key store.page}<Inbox />{/key}{:else if store.page === 'releases'}<Releases />{:else if store.page === 'stats'}<Stats />{:else}<Settings />{/if}
      </main>
    </div>
    <nav class="tabs" aria-label={brand.name}>
      {#each nav as [page, Icon, label, n] (page)}<a href="#/{page}" aria-current={store.page === page ? 'page' : undefined}><span class="ic"><Icon size={21} strokeWidth={1.8} />{#if n && page === 'inbox'}<i class="num">{n > 99 ? '99+' : n}</i>{/if}</span>{label}</a>{/each}
      <a href="#/settings" aria-current={store.page === 'settings' ? 'page' : undefined}><span class="ic"><Cog size={21} strokeWidth={1.8} /></span>{t.more}</a>
    </nav>
  </div>
{/if}

{#if store.modal?.kind === 'snooze'}<Snooze ids={store.modal.ids} />{:else if store.modal?.kind === 'new'}<Composer source={store.modal.source} />{:else if store.modal?.kind === 'help'}<Help />{:else if store.modal?.kind === 'customize'}<Customize />{/if}

<div class="toasts" aria-live="polite">{#each store.toasts as x (x.id)}<div class={['toast', { error: x.error }]}><span>{x.text}</span>{#if x.undo}<button onclick={() => store.undo(x.undo)}>{t.undo}</button>{/if}</div>{/each}</div>

<style>
  .center { height: 100%; align-content: center; }
  .shell { height: 100%; display: grid; grid-template-columns: 216px minmax(0, 1fr); }
  aside { background: var(--side); border-right: 1px solid var(--line); display: flex; flex-direction: column; min-height: 0; padding: 14px 10px 10px; }
  .brand { display: flex; align-items: center; gap: 10px; padding: 0 8px 16px; font-weight: 700; font-size: 16px; text-decoration: none; letter-spacing: -0.01em; } .brand img { border: 1px solid var(--line); border-radius: 7px; }
  aside nav { display: grid; gap: 1px; } aside nav a, .projects button { display: flex; align-items: center; gap: 10px; padding: 6px 9px; border-radius: 7px; text-decoration: none; color: var(--muted); font-weight: 550; text-align: left; width: 100%; }
  aside nav a:hover, .projects button:hover { background: var(--hover); color: var(--text); } aside nav a[aria-current], .projects button[aria-pressed='true'] { background: var(--selected); color: var(--text); } .count { margin-left: auto; color: var(--faint); font-size: 12.5px; }
  .projects { flex: 1; min-height: 0; overflow-y: auto; margin-top: 20px; } .projects h3 { font-size: 12.5px; font-weight: 550; color: var(--faint); padding: 0 9px 5px; } .projects .dot, .stack { margin: 0 4px; } .stack { width: 9px; height: 9px; border-radius: 3px; border: 1.5px solid var(--muted); flex: none; }
  .foot { display: flex; justify-content: space-between; margin-top: auto; padding-top: 8px; } .foot .btn:disabled { opacity: 0.5; } .spin :global(svg) { animation: spin 1s linear infinite; } @keyframes spin { to { transform: rotate(1turn); } }
  .content { display: flex; flex-direction: column; min-width: 0; min-height: 0; height: 100dvh; } main { flex: 1; min-height: 0; }
  .banner { display: flex; align-items: center; justify-content: center; gap: 8px; padding: 5px 14px; font-size: 13px; color: var(--muted); background: var(--surface); border-bottom: 1px solid var(--line); } .banner.warn { color: var(--warn); } .banner button { padding: 4px; }
  .tabs { display: none; }
  .toasts { position: fixed; inset: auto 0 22px; z-index: 50; display: grid; justify-items: center; gap: 8px; pointer-events: none; padding: 0 12px; }
  .toast { pointer-events: auto; display: flex; align-items: center; gap: 16px; background: var(--text); color: var(--bg); padding: 9px 16px; border-radius: 10px; font-weight: 550; box-shadow: 0 10px 34px rgb(0 0 0 / 0.35); animation: rise 0.16s ease-out; max-width: 560px; white-space: pre-line; } .toast button { font-weight: 700; text-decoration: underline; text-underline-offset: 3px; padding: 2px; } .toast.error { background: var(--danger); color: var(--bg); } @keyframes rise { from { transform: translateY(8px); opacity: 0; } }
  @media (max-width: 860px) {
    .shell { grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(0, 1fr) auto; } aside { display: none; } .content { height: auto; padding-top: env(safe-area-inset-top); }
    .tabs { display: grid; grid-template-columns: repeat(6, 1fr); background: var(--side); border-top: 1px solid var(--line); padding-bottom: env(safe-area-inset-bottom); } .tabs a { display: grid; justify-items: center; gap: 3px; padding: 8px 0 7px; font-size: 11px; font-weight: 550; text-decoration: none; color: var(--muted); overflow: hidden; } .tabs a[aria-current] { color: var(--text); } .tabs a[aria-current] :global(svg) { stroke-width: 2.3; }
    .reading .tabs { display: none; }
    .ic { position: relative; } .ic i { position: absolute; left: 15px; top: -5px; min-width: 16px; padding: 0 4px; border-radius: 9px; background: var(--accent); color: var(--on-accent); font: 650 10.5px/16px 'Hanken Grotesk Variable', sans-serif; text-align: center; }
    .toasts { bottom: calc(70px + env(safe-area-inset-bottom)); } .toast { width: 100%; justify-content: space-between; }
  }
</style>
