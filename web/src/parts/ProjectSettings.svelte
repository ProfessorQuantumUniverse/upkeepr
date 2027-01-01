<script lang="ts">
  import { ChevronDown, Eye, EyeOff, Trash2 } from '@lucide/svelte';
  import { api, type Project } from '../lib/api.ts';
  import WindowForm from './WindowForm.svelte';
  import { store } from '../lib/store.svelte.ts';
  let { p }: { p: Project } = $props();
  const t = $derived(store.t);
  let open = $state(false);
  const fill = () => ({ name: p.name, color: p.color, aliases: p.aliases.join(', '), fdroid_id: p.fdroid_id ?? '', play_id: p.play_id ?? '', release_repo: p.release_repo ? String(p.release_repo) : '', release_window: p.release_window });
  let f = $state(fill());
  const patch = async (b: object) => { try { await api('PATCH', `/projects/${p.id}`, b); await store.loadState(); return true; } catch (e) { store.fail(e); return false; } };
  const save = async (e: Event) => { e.preventDefault(); if (await patch({ ...$state.snapshot(f), aliases: f.aliases.split(','), release_repo: f.release_repo ? Number(f.release_repo) : null })) { open = false; store.toast(t.saved); } };
  const assign = async (repo: number, project: string) => { try { await api('POST', `/repos/${repo}/assign`, { project_id: Number(project) }); await store.loadState(); } catch (e) { store.fail(e); } };
  const remove = async () => { try { await api('DELETE', `/projects/${p.id}`); await store.loadState(); } catch (e) { store.fail(e); } };
  const flags = $derived(p.repos.flatMap((r) => [r.fork && t.fork, r.archived && t.archived, r.private && t.private, r.gone && t.gone]).filter(Boolean) as string[]);
</script>

<li class={{ dim: p.hidden }}>
  <div class="line">
    <button class="name" onclick={() => { f = fill(); open = !open; }} aria-expanded={open}><span class="dot" style:--c={p.color}></span><span class="cut"><b>{p.name}</b> <span class="muted">{p.repos.map((r) => r.name).join(', ')}</span></span>{#each new Set(flags) as x (x)}<span class="tag">{x}</span>{/each}<span class={["chev", { up: open }]}><ChevronDown size={16} /></span></button>
    <button class="btn plain icon" onclick={() => patch({ hidden: !p.hidden })} title={p.hidden ? t.show : t.hide} aria-label="{p.hidden ? t.show : t.hide}: {p.name}">{#if p.hidden}<EyeOff size={17} />{:else}<Eye size={17} />{/if}</button>
  </div>
  {#if open}
    <form onsubmit={save}>
      <div class="two"><label class="field"><span>{t.name}</span><input bind:value={f.name} required maxlength="100" /></label><label class="field color"><span>{t.color}</span><input type="color" bind:value={f.color} /></label></div>
      <div class="two"><label class="field"><span>{t.fdroidId}</span><input class="mono" bind:value={f.fdroid_id} placeholder="org.example.app" autocapitalize="off" spellcheck="false" /></label><label class="field"><span>{t.playId}</span><input class="mono" bind:value={f.play_id} placeholder="org.example.app" autocapitalize="off" spellcheck="false" /></label></div>
      <label class="field"><span>{t.aliases}</span><input bind:value={f.aliases} /><small>{t.aliasesHint}</small></label>
      {#if p.repos.length > 1}<label class="field"><span>{t.releaseRepo}</span><select bind:value={f.release_repo}><option value="">{t.releaseAuto}</option>{#each p.repos as r (r.id)}<option value={String(r.id)}>{r.name}</option>{/each}</select></label>{/if}
      {#each p.repos as r (r.id)}<label class="field"><span>{t.belongsTo} <span class="mono muted">{r.name}</span></span><select value={String(p.id)} onchange={(e) => assign(r.id, e.currentTarget.value)}><option value={String(p.id)}>{t.ownProject}</option>{#each (store.data?.projects ?? []).filter((x) => x.id !== p.id) as x (x.id)}<option value={String(x.id)}>{x.name}</option>{/each}</select></label>{/each}
      <WindowForm bind:value={f.release_window} />
      <div class="end"><button class="btn primary">{t.save}</button>{#if !p.repos.length}<button type="button" class="btn danger" onclick={remove}><Trash2 size={15} />{t.delete}</button>{/if}</div>
    </form>
  {/if}
</li>

<style>
  li { border-top: 1px solid var(--line); } li:first-child { border: 0; } .line { display: flex; align-items: center; padding-right: 8px; } .name { flex: 1; min-width: 0; display: flex; align-items: center; gap: 10px; padding: 11px 8px 11px 16px; text-align: left; } .dim b, .dim .dot { opacity: 0.55; } b { font-weight: 600; } .chev { margin-left: auto; color: var(--faint); display: flex; } .up { transform: rotate(180deg); }
  form { display: grid; gap: 14px; padding: 6px 16px 18px; } .two { display: flex; gap: 12px; } .two > .field { flex: 1; min-width: 0; } .two > .color { flex: none; } input[type='color'] { width: 48px; height: 36px; padding: 2px; border: 1px solid var(--line); border-radius: 8px; background: var(--bg); } .end { display: flex; gap: 8px; }
  @media (max-width: 860px) { .two:not(:first-child) { flex-direction: column; } }
</style>
