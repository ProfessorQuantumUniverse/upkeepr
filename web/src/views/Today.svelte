<script lang="ts">
  import { ArrowRight, Coffee, LayoutList, Plug, RefreshCw, SlidersHorizontal, Star, Triangle } from '@lucide/svelte';
  import type { Block, Item, ListName } from '../lib/api.ts';
  import { store, storeNames } from '../lib/store.svelte.ts';
  import Empty from '../parts/Empty.svelte';
  import PlanCard from '../parts/PlanCard.svelte';
  import ProjectName from '../parts/ProjectName.svelte';
  import Row from '../parts/Row.svelte';
  import WhyText from '../parts/WhyText.svelte';
  const t = $derived(store.t);
  const d = $derived(store.today);
  const c = $derived(store.data?.counts);
  const hour = $derived(new Date(store.now).getHours());
  const gh = $derived(store.data?.modules.github);
  const fresh = $derived(!gh?.on && !store.projects.length);
  const names = $derived({ attention: t.attentionSection, due: t.dueSection, replies: t.repliesSection, plan: t.planSection, top: t.topSection, projects: t.projectsSection, soon: t.soonSection, waiting: t.waitingSection });
  const SIDE: Block[] = ['projects', 'soon', 'waiting'];

  const list = (b: Block) => (b === 'projects' || b === 'plan' ? [] : (d?.lists[b as ListName] ?? []));
  const size = (b: Block) => {
    if (!d || !c) return 0;
    if (b === 'projects') return d.projects.length;
    if (b === 'plan') return d.plan.length;
    if (b === 'attention') return list(b).length + d.stores.length + store.broken.length;
    // "Most important" shows only the beginning of the inbox, so the number says how many there are.
    return b === 'top' ? Math.max(list(b).length, c.open - d.lists.replies.length - d.lists.attention.length) : list(b).length;
  };
  const blocks = $derived((d?.blocks ?? []).filter((b) => size(b)));
  const columns = $derived([blocks.filter((b) => !SIDE.includes(b)), blocks.filter((b) => SIDE.includes(b))].filter((x) => x.length));
  const quiet = $derived(!blocks.some((b) => ['attention', 'due', 'replies', 'top'].includes(b)));
  const open = (i: Item) => store.go(i.source === 'todo' ? 'todos' : 'inbox', i.id);
  const show = (project: number) => { store.filters.project = String(project); store.go('inbox'); };
</script>

<div class="page"><div class={['inner', { two: columns.length > 1 }]}>
  <header>
    <div><h1>{hour < 11 ? t.morning : hour < 18 ? t.afternoon : t.evening}</h1><p class="muted">{new Intl.DateTimeFormat(store.lang, { weekday: 'long', day: 'numeric', month: 'long' }).format(store.now)}{#if c && !fresh}{' · '}{t.summary(c.open, c.waiting)}{/if}</p></div>
    {#if !fresh}<div class="tools"><button class="btn plain" onclick={() => (store.modal = { kind: 'customize' })} aria-label={t.customize}><SlidersHorizontal size={16} /><span>{t.customize}</span></button><a class="btn plain" href="#/inbox">{t.seeAll}<ArrowRight size={16} /></a></div>{/if}
  </header>
  {#if fresh && store.data}
    <div class="card"><Empty icon={Plug} title={t.welcome} text={t.welcomeText}><a class="btn primary" href="#/settings/github">{t.connectGithub}</a></Empty></div>
  {:else if d && !d.blocks.length}
    <Empty icon={LayoutList} title={t.blocksOff} text={t.blocksOffText}><button class="btn primary" onclick={() => (store.modal = { kind: 'customize' })}>{t.customize}</button></Empty>
  {:else if d && quiet && gh?.running && !gh.lastOk}<Empty icon={RefreshCw} title={t.firstImport} text="" />
  {:else if d && c && !c.open && quiet}<Empty icon={Coffee} title={t.todayClear} text={t.todayClearText} />{/if}
  {#if !fresh}<div class="columns">{#each columns as column, n (n)}<div class="column">
    {#each column as b (b)}
      <section style:order={blocks.indexOf(b)}><h2>{names[b]} {#if b !== 'projects' && b !== 'plan'}<span class="faint num">{size(b)}</span>{/if}</h2>
        {#if b === 'projects'}
          <div class="card">{#each d!.projects as p (p.project)}<button class="project" onclick={() => show(p.project)}>
            <span class="name"><ProjectName id={p.project} /></span>
            <span class="num open" title={t.open}>{p.open}</span>
            <span class="facts muted">
              {#if p.replies}<span class="reply">{t.newReplies(p.replies)}</span>{/if}
              {#if p.version}<span class="num">{p.version}{#if p.unreleased}<small title={t.unreleased(p.unreleased)}>+{store.num(p.unreleased)}</small>{/if}</span>{/if}
              {#if p.window}<span class={{ late: p.window.state === 'due' }}>{t.release} {p.window.state === 'due' ? t.stateDue.toLowerCase() : new Intl.DateTimeFormat(store.lang, { weekday: 'short', hour: '2-digit', minute: '2-digit' }).format(p.window.release)} <span class="num">{p.window.done}/{p.window.total}</span></span>{/if}
              {#each p.behind as s (s)}<span class="late"><Triangle size={9} fill="currentColor" aria-hidden="true" />{storeNames[s]}<span class="sr">{t.storeBehind(storeNames[s])}</span></span>{/each}
              {#if p.stars}<span class="stars num" title={t.starsWeek}><Star size={12} aria-hidden="true" />{store.num(p.stars.now)}{#if p.stars.gained}<b>{p.stars.gained > 0 ? '+' : '−'}{store.num(Math.abs(p.stars.gained))}</b>{/if}</span>{/if}
            </span>
          </button>{/each}</div>
        {:else if b === 'plan'}{#each d!.plan as w (w.project)}<PlanCard {w} />{/each}
        {:else}
          <div class="card list" role="list">
            {#if b === 'attention'}
              {#each store.broken as [name, m] (name)}<div class="note" role="listitem"><Triangle size={14} fill="currentColor" /><div><b>{t.sourceError}: {name}</b><p class="muted">{m.error}</p></div><a class="btn" href="#/settings/{name === 'imap' || name === 'cloudflare' ? 'mail' : name}">{t.settings}</a></div>{/each}
              {#each d!.stores as s (s.project + s.store)}<div class="note" role="listitem"><Triangle size={14} fill="currentColor" /><div><b class="line"><ProjectName id={s.project} /> {storeNames[s.store]}{#if s.lag?.behind}: {t.behind(s.lag.behind)}{/if}</b>{#if s.why}<WhyText why={s.why} />{/if}</div><a class="btn" href="#/releases">{t.releases}</a></div>{/each}
            {/if}
            {#each list(b) as item (item.id)}<Row {item} selectable={false} answered={b === 'replies'} onopen={() => open(item)} />{/each}
          </div>
        {/if}
      </section>
    {/each}
  </div>{/each}</div>{/if}
</div></div>

<style>
  header { display: flex; justify-content: space-between; align-items: center; gap: 16px; margin-bottom: 26px; } .tools { display: flex; } h1 { font-size: 24px; }
  section { margin-bottom: 26px; min-width: 0; } h2 { margin-bottom: 9px; } h2 span { font-weight: 500; margin-left: 4px; } .inner:not(.two) { max-width: 760px; } .list { overflow: hidden; --bg: var(--surface); } .list > :global(:last-child) { border-bottom: 0; }
  .two .columns { display: grid; grid-template-columns: minmax(0, 1.7fr) minmax(0, 1fr); gap: 0 28px; align-items: start; }
  .note { display: flex; gap: 14px; padding: 12px 16px 12px 15px; border-bottom: 1px solid var(--line); align-items: flex-start; } .note > :global(svg) { flex: none; color: var(--warn); margin-top: 4px; } .note > div { flex: 1; min-width: 0; overflow-wrap: anywhere; } .line { display: flex; flex-wrap: wrap; gap: 0 5px; font-weight: 600; } .note .btn { min-height: 32px; flex: none; }
  .project { display: grid; grid-template-columns: 1fr auto; gap: 3px 10px; width: 100%; text-align: left; padding: 10px 16px; } .project + .project { border-top: 1px solid var(--line); } .project:hover { background: var(--hover); } .project:first-child { border-radius: 11px 11px 0 0; } .project:last-child { border-radius: 0 0 11px 11px; }
  .name { font-weight: 600; min-width: 0; } .open { font-weight: 600; } .facts { grid-column: 1 / -1; display: flex; flex-wrap: wrap; gap: 2px 12px; font-size: 12.5px; } .facts span { white-space: nowrap; } .reply { color: var(--text); font-weight: 600; } .late { color: var(--warn); } .late, .stars { display: inline-flex; align-items: center; gap: 4px; } .stars { margin-left: auto; } .stars b { color: var(--ok); font-weight: 600; } small { font-size: inherit; color: var(--faint); margin-left: 5px; }
  @media (max-width: 1120px) { .two .columns { display: flex; flex-direction: column; align-items: stretch; } .column { display: contents; } .inner { max-width: 760px; } }
  @media (max-width: 860px) { .tools .btn { padding-inline: 10px; } .tools button span { display: none; } .tools a { display: none; } }
</style>
