<script lang="ts">
  import { Check, CircleAlert, X } from '@lucide/svelte';
  import type { Snippet } from 'svelte';
  import { api } from '../lib/api.ts';
  import { translateError } from '../lib/i18n.ts';
  import { store } from '../lib/store.svelte.ts';
  let { module, value = $bindable(), testable = true, children }: { module: string; value: any; testable?: boolean; children: Snippet } = $props();
  const t = $derived(store.t);
  let busy = $state(false);
  let result = $state<{ ok: boolean; text: string; checks?: { name: string; ok: boolean; error?: string }[] } | null>(null);
  const status = $derived(store.data?.modules[module]);
  async function save(e: Event) {
    e.preventDefault(); busy = true; result = null;
    try { value = await api('PUT', `/settings/${module}`, $state.snapshot(value)); store.toast(t.saved); await store.loadState(); } catch (e) { store.fail(e); } finally { busy = false; }
  }
  async function test() {
    busy = true; result = { ok: true, text: t.testing };
    try {
      const r = await api('POST', `/settings/${module}/test`, $state.snapshot(value));
      const text = r.login ? `${t.signedInAs(r.login)}, ${t.tokenRepos(r.repos)}` : r.messages !== undefined ? `${t.checkOk}. ${t.mailsWaiting(r.unseen ?? r.messages)}` : module === 'ntfy' ? t.testSent : t.checkOk;
      const ok = !r.checks?.some((c: any) => !c.ok);
      result = { ok, text: ok || r.login ? text : '', checks: r.checks };
    } catch (e) { result = { ok: false, text: store.error(e) }; } finally { busy = false; }
  }
</script>

<form onsubmit={save}>
  {#if status?.error}<p class="problem" role="alert"><CircleAlert size={16} /><span>{translateError(store.lang, status.error)}<br /><small>{t.lastOk}: {status.lastOk ? store.date(status.lastOk, true) : t.never}</small></span></p>{/if}
  {@render children()}
  <div class="end"><button class="btn primary" disabled={busy}>{t.save}</button>{#if testable}<button type="button" class="btn" disabled={busy} onclick={test}>{t.test}</button>{/if}
    {#if status?.on && !status.error && status.lastOk}<span class="muted">{t.lastOk}: {store.ago(status.lastOk)}</span>{/if}</div>
  {#if result}<div class={['result', { bad: !result.ok }]} role="status">{#if result.text}<p>{result.text}</p>{/if}{#each result.checks ?? [] as c (c.name)}<p>{#if c.ok}<Check size={15} />{:else}<X size={15} />{/if}{c.name}{#if !c.ok}: {c.error ? translateError(store.lang, c.error) : t.checkMissing}{/if}</p>{/each}</div>{/if}
</form>

<style>
  form { display: grid; gap: 16px; } .end { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; } .end span { margin-left: 6px; font-size: 13px; }
  .problem { display: flex; gap: 10px; color: var(--danger); white-space: pre-line; overflow-wrap: anywhere; } .problem :global(svg) { flex: none; margin-top: 3px; } small { color: var(--muted); }
  .result { border: 1px solid var(--line); border-radius: 8px; padding: 10px 14px; display: grid; gap: 4px; } .result p { display: flex; gap: 8px; align-items: center; } .bad { border-color: var(--danger); }
</style>
