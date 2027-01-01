<script lang="ts">
  import { ExternalLink, ShieldOff } from '@lucide/svelte';
  import { get } from '../lib/api.ts';
  import { store } from '../lib/store.svelte.ts';
  import Chart from '../parts/Chart.svelte';
  import Empty from '../parts/Empty.svelte';
  import ProjectName from '../parts/ProjectName.svelte';
  type Metric = 'stars' | 'forks' | 'downloads' | 'views' | 'clones';
  const METRICS: Metric[] = ['stars', 'forks', 'downloads', 'views', 'clones'];
  const daily = (m: Metric) => m === 'views' || m === 'clones';
  const t = $derived(store.t);
  let range = $state(90);
  const project = $derived(store.filters.project === 'none' ? '' : store.filters.project);
  let metric = $state<Metric>('stars');
  let data = $state<{ days: string[]; projects: Record<string, Partial<Record<Metric, (number | null)[]>>> } | null>(null);
  const day = $derived(new Date(store.now).toISOString().slice(0, 13));
  $effect(() => { void day; get(`/stats?days=${range}`).then((r) => (data = r), (e) => store.fail(e)); });

  const tab = $derived(/^d\d+$/.test(store.sub) ? Number(store.sub.slice(1)) : null);
  const board = $derived(tab === null ? null : store.data?.dashboards[tab]);
  let embed = $state<boolean | null>(null);
  $effect(() => {
    embed = null;
    if (tab === null || !board) return;
    // An https page may not show http content, every browser blocks that.
    if (location.protocol === 'https:' && board.url.startsWith('http:')) { embed = false; return; }
    get(`/dashboards/${tab}/check`).then((r) => (embed = r.embed), () => (embed = true));
  });

  const sum = (m: Metric, only = project) => {
    if (!data) return [];
    const list = Object.entries(data.projects).filter(([id, p]) => p[m] && (!only || id === only)).map(([, p]) => p[m]!);
    return data.days.map((_, i) => list.reduce<number | null>((s, v) => (v[i] === null ? s : (s ?? 0) + v[i]!), null));
  };
  const facts = (v: (number | null)[], m: Metric) => {
    const known = v.filter((x): x is number => x !== null);
    if (!known.length) return null;
    return daily(m) ? { main: known.reduce((a, b) => a + b, 0), delta: null } : { main: known.at(-1)!, delta: known.at(-1)! - known[0]! };
  };
  const series = $derived(Object.fromEntries(METRICS.map((m) => [m, sum(m)])) as Record<Metric, (number | null)[]>);
  const rows = $derived(store.projects.filter((p) => data?.projects[p.id]));
  const signed = (n: number) => (n > 0 ? `+${store.num(n)}` : n < 0 ? `−${store.num(-n)}` : '±0');
  const spark = (v: (number | null)[]) => {
    const k = v.map((x, i) => [i, x] as const).filter((x): x is readonly [number, number] => x[1] !== null);
    if (k.length < 2) return '';
    const lo = Math.min(...k.map((x) => x[1])); const hi = Math.max(...k.map((x) => x[1]), lo + 1);
    return k.map(([i, x], n) => `${n ? 'L' : 'M'}${((i / (v.length - 1)) * 96 + 2).toFixed(1)} ${(22 - ((x - lo) / (hi - lo)) * 20).toFixed(1)}`).join('');
  };
</script>

<div class={['page', { full: board }]}><div class="inner">
  <header><h1>{t.stats}</h1>
    {#if store.data?.dashboards.length}<nav>{#each [{ title: t.overview, url: '' }, ...store.data.dashboards] as d, n (n)}<a class={['btn', { on: n === 0 ? tab === null : tab === n - 1 }]} href="#/stats{n ? `/d${n - 1}` : ''}">{d.title}</a>{/each}</nav>{/if}
  </header>
  {#if board}
    <div class="boardbar"><a class="btn plain" href={board.url} target="_blank" rel="noreferrer">{t.openTab}<ExternalLink size={15} /></a></div>
    {#if embed}<iframe src={board.url} title={board.title} sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads" referrerpolicy="no-referrer"></iframe>
    {:else if embed === false}<div class="card"><Empty icon={ShieldOff} title={t.embedBlocked} text={t.embedBlockedText}><a class="btn primary" href={board.url} target="_blank" rel="noreferrer">{t.openTab}<ExternalLink size={15} /></a></Empty></div>{/if}
  {:else}
    <div class="controls">
      <select value={project} onchange={(e) => (store.filters.project = e.currentTarget.value)} aria-label={t.project}><option value="">{t.allProjects}</option>{#each rows as p (p.id)}<option value={String(p.id)}>{p.name}</option>{/each}</select>
      <div class="ranges" role="group">{#each [30, 90, 365] as n (n)}<button aria-pressed={range === n} onclick={() => (range = n)}>{t.days(n)}</button>{/each}</div>
    </div>
    {#if data}
      <div class="card main">
        <div class="tiles" role="group" aria-label={t.stats}>
          {#each METRICS as m (m)}{const x = $derived(facts(series[m], m))}
            <button aria-pressed={metric === m} onclick={() => (metric = m)}><span class="muted">{t[m]}</span><b class="num">{x ? store.num(x.main) : '–'}</b><small class="faint num">{x ? (x.delta === null ? t.last(range) : signed(x.delta)) : ' '}</small></button>
          {/each}
        </div>
        <div class="plot"><Chart days={data.days} values={series[metric]} label={t[metric]} from0={daily(metric)} /></div>
      </div>
      {#if daily(metric) && !facts(series[metric], metric)}<p class="hint"><a href="#/settings/github">{t.trafficHint}</a></p>{/if}
      {#if rows.length}
        <div class="card tablewrap"><table>
          <thead><tr><th>{t.project}</th>{#each METRICS as m (m)}<th class={['n', { on: m === metric }]}>{t[m]}</th>{/each}<th class="n">{t[metric]}, {t.last(range)}</th></tr></thead>
          <tbody>{#each rows as p (p.id)}{const s = $derived(sum(metric, String(p.id)))}<tr>
            <td><button onclick={() => (store.filters.project = project === String(p.id) ? '' : String(p.id))}><ProjectName id={p.id} /></button></td>
            {#each METRICS as m (m)}{const x = $derived(facts(sum(m, String(p.id)), m))}<td class={['n num', { on: m === metric }]}>{x ? store.num(x.main) : '–'}</td>{/each}
            <td class="n"><svg width="100" height="24" aria-hidden="true"><path d={spark(s)} /></svg></td>
          </tr>{/each}</tbody>
        </table></div>
      {/if}
    {/if}
  {/if}
</div></div>

<style>
  header { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 20px; margin-bottom: 18px; } nav { display: flex; gap: 6px; flex-wrap: wrap; } nav .btn:not(.on) { color: var(--muted); background: none; }
  .controls { display: flex; gap: 10px; margin-bottom: 14px; flex-wrap: wrap; } .controls select { width: auto; min-width: 180px; }
  .ranges { display: flex; border: 1px solid var(--line); border-radius: 8px; padding: 2px; } .ranges button { padding: 4px 12px; border-radius: 6px; color: var(--muted); font-weight: 550; } .ranges button[aria-pressed='true'] { background: var(--selected); color: var(--text); }
  .tiles { display: grid; grid-template-columns: repeat(5, 1fr); border-bottom: 1px solid var(--line); } .tiles button { display: grid; text-align: left; padding: 14px 18px; gap: 1px; position: relative; } .tiles button:hover { background: var(--hover); } .tiles button:first-child { border-top-left-radius: 11px; }
  .tiles b { font-size: 22px; font-weight: 650; letter-spacing: -0.01em; } .tiles button[aria-pressed='true']::after { content: ''; position: absolute; inset: auto 18px -1px; height: 2px; background: var(--accent); } .plot { padding: 18px 14px 12px 6px; }
  .tablewrap { margin-top: 16px; overflow-x: auto; } table { width: 100%; border-collapse: collapse; } th { text-align: left; font-weight: 500; font-size: 13px; color: var(--muted); white-space: nowrap; } th, td { padding: 10px 16px; } tbody tr { border-top: 1px solid var(--line); } .n { text-align: right; } td.n { color: var(--muted); } .on { color: var(--text) !important; } td button { font-weight: 600; }
  svg { display: inline-block; vertical-align: middle; } path { fill: none; stroke: var(--muted); stroke-width: 1.5; }
  .hint { margin-top: 12px; } .full { display: flex; } .full .inner { flex: 1; max-width: none; display: flex; flex-direction: column; } iframe { flex: 1; min-height: 480px; width: 100%; border: 1px solid var(--line); border-radius: 12px; background: #fff; } .boardbar { display: flex; justify-content: flex-end; margin: -52px 0 14px; }
  @media (max-width: 860px) { .tiles { grid-template-columns: repeat(3, 1fr); } .tiles button { padding: 10px 14px; } .tiles button[aria-pressed='true'] { background: var(--selected); } .tiles button[aria-pressed='true']::after { display: none; } .tiles b { font-size: 18px; } .ranges button { padding-block: 8px; } .boardbar { margin: 0 0 8px; } .controls > * { flex: 1; } .ranges button { flex: 1; white-space: nowrap; } }
</style>
