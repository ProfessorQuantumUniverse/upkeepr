<script lang="ts">
  import { ArrowLeft, ChevronRight, PackageOpen, Triangle, X } from '@lucide/svelte';
  import { get, type Lag, type ReleaseWindow, type Why } from '../lib/api.ts';
  import { store } from '../lib/store.svelte.ts';
  import Empty from '../parts/Empty.svelte';
  import ProjectName from '../parts/ProjectName.svelte';
  import WhyText from '../parts/WhyText.svelte';
  import WindowHead from '../parts/WindowHead.svelte';
  import WindowView from '../parts/WindowView.svelte';
  interface V { version: string; url: string | null; prerelease: boolean; published: number | null; seen: number | null; downloads: number }
  interface S { id: string; latest: V | null; lag: Lag | null; why: Why | null }
  interface R { project: number; github: V | null; prerelease: V | null; unreleased: { count: number; url: string } | null; fdroid: S | null; play: S | null; history: V[] }
  const t = $derived(store.t);
  let rows = $state<R[] | null>(null);
  $effect(() => { void store.data?.revision; get<R[]>('/releases').then((r) => (rows = r), (e) => store.fail(e)); });
  let plans = $state<ReleaseWindow[] | null>(null);
  $effect(() => { void store.data?.revision; get<ReleaseWindow[]>('/windows').then((r) => (plans = r), (e) => store.fail(e)); });
  const plan = $derived(store.sub ? plans?.find((w) => String(w.project) === store.sub) : undefined);
  const planned = $derived((plans ?? []).filter((w) => !only || w.project === only.id).toSorted((a, b) => a.release - b.release));
  const only = $derived(store.projects.find((p) => String(p.id) === store.filters.project));
  const shown = $derived((rows ?? []).filter((r) => (r.github || r.fdroid || r.play) && (!only || r.project === only.id)).sort((a, b) => lag(b) - lag(a) || (b.github?.published ?? 0) - (a.github?.published ?? 0)));
  const lag = (r: R) => Math.max(r.fdroid?.lag?.behind ?? 0, r.play?.lag?.behind ?? 0);
  const stores = $derived([shown.some((r) => r.fdroid) && 'fdroid', shown.some((r) => r.play) && 'play'].filter(Boolean) as ('fdroid' | 'play')[]);
  const names = { fdroid: 'F-Droid', play: 'Google Play' };
</script>

{#snippet version(v: V)}{#if v.url}<a class="mono ver" href={v.url} target="_blank" rel="noreferrer">{v.version}</a>{:else}<span class="mono ver">{v.version}</span>{/if}{/snippet}

<div class="page"><div class="inner">
{#if store.sub}
  <div class="title"><a class="btn plain icon" href="#/releases" aria-label={t.back}><ArrowLeft size={19} /></a><h1><ProjectName id={Number(store.sub)} /></h1><a class="btn plain edit" href="#/settings/projects">{t.settings}</a></div>
  {#if plan}<WindowView w={plan} />{:else if plans}<Empty icon={PackageOpen} title={t.notPlanned} text={t.windowHint} />{/if}
{:else}
  <div class="title"><h1>{t.releases}</h1>{#if only}<button class="chip" onclick={() => (store.filters.project = '')} aria-label="{t.remove}: {only.name}">{only.name}<X size={13} /></button>{/if}</div>
  {#each planned as w (w.project)}<a class="card plan" href="#/releases/{w.project}"><span class="who"><ProjectName id={w.project} /><ChevronRight size={17} /></span><WindowHead {w} /></a>{/each}
  {#if rows && !shown.length && !planned.length}<Empty icon={PackageOpen} title={t.noReleases} text={t.noReleasesText} />{/if}
  {#if shown.length}
    <div class="card" role="table" style:--n={stores.length + 2}>
      <div class="r headrow" role="row"><span role="columnheader">{t.project}</span><span role="columnheader">GitHub</span>{#each stores as s (s)}<span role="columnheader">{names[s]}</span>{/each}</div>
      {#each shown as r (r.project)}
        <div class="r" role="row">
          <div class="name" role="cell"><ProjectName id={r.project} /></div>
          <div role="cell" data-label="GitHub">
            {#if r.github}<div>{@render version(r.github)} {#if r.github.published}<span class="muted">{store.ago(r.github.published)}</span>{/if}{#if r.unreleased?.count}<a class="ahead num" href={r.unreleased.url} target="_blank" rel="noreferrer" title={t.unreleased(r.unreleased.count)} aria-label={t.unreleased(r.unreleased.count)}>+{store.num(r.unreleased.count)}</a>{/if}</div>
              {#if r.prerelease}<div class="muted small">{t.prerelease}: {@render version(r.prerelease)}</div>{/if}
            {:else}<span class="muted">{t.noRelease}</span>{/if}
          </div>
          {#each stores as s (s)}
            {const x = $derived(r[s])}
            <div role="cell" data-label={names[s]} class={{ hide: !x }}>
              {#if !x}<span class="faint">–</span>
              {:else if !x.latest}<span class="muted">{t.notChecked}</span>
              {:else}
                <div>{@render version(x.latest)} {#if x.lag?.behind === 0}<span class="tag ok">{t.current}</span>{/if}</div>
                {#if x.lag?.behind}<div class="late"><Triangle size={11} fill="currentColor" />{t.behind(x.lag.behind)}, {t.sinceDays(store.duration(x.lag.since!))}</div>{/if}
                {#if !x.lag && r.github}<div class="muted small">{t.cannotCompare}</div>{/if}
                {#if x.why}<WhyText why={x.why} />{/if}
              {/if}
            </div>
          {/each}
        </div>
      {/each}
    </div>
    {#if !stores.length}<p class="hint foot"><a href="#/settings/projects">{t.addStores}</a></p>{/if}
  {/if}
{/if}
</div></div>

<style>
  .title { display: flex; align-items: center; gap: 14px; margin-bottom: 20px; min-height: 34px; }
  .plan { display: grid; gap: 14px; padding: 16px 20px; margin-bottom: 20px; text-decoration: none; } .plan:hover { border-color: var(--control); } .who { display: flex; justify-content: space-between; font-weight: 600; } .edit { margin-left: auto; } .title h1 { min-width: 0; }
  .r { display: grid; grid-template-columns: 1.1fr repeat(calc(var(--n) - 1), minmax(0, 1.2fr)); gap: 16px; padding: 14px 20px; border-top: 1px solid var(--line); } .headrow { border: 0; color: var(--muted); font-size: 13px; padding-block: 10px; }
  .name { font-weight: 600; min-width: 0; } .ver { font-weight: 600; font-size: 13.5px; } .small { font-size: 12.5px; margin-top: 2px; } .ahead { margin-left: 7px; font-size: 12px; color: var(--muted); text-decoration: none; border-bottom: 1px dotted var(--control); } .ahead:hover { color: var(--text); }
  .late { display: flex; align-items: center; gap: 6px; color: var(--warn); font-weight: 550; margin-top: 2px; } .foot { margin-top: 14px; }
  @media (max-width: 860px) { .headrow { display: none; } .r { grid-template-columns: 1fr; gap: 8px; padding: 14px 16px; } .r:nth-child(2) { border: 0; } .r > [data-label] { display: grid; grid-template-columns: 96px 1fr; } .r > [data-label]::before { content: attr(data-label); color: var(--muted); } .r > [data-label] > :global(*) { grid-column: 2; } .hide { display: none !important; } }
</style>
