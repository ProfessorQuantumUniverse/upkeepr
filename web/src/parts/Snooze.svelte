<script lang="ts">
  import Modal from './Modal.svelte';
  import type { StoreName } from '../lib/api.ts';
  import { store, storeNames } from '../lib/store.svelte.ts';
  let { ids }: { ids: number[] } = $props();
  const at = (days: number, hour = 9) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(hour, 0, 0, 0); return d.getTime(); };
  const monday = ((8 - new Date().getDay()) % 7) || 7;
  const month = (() => { const d = new Date(); const day = d.getDate(); d.setMonth(d.getMonth() + 1); if (d.getDate() !== day) d.setDate(0); d.setHours(9, 0, 0, 0); return d.getTime(); })();
  const t = $derived(store.t);
  const options = $derived([[t.snoozeLater, Date.now() + 4 * 3_600_000], [t.snoozeTomorrow, at(1)], [t.snoozeMonday, at(monday)], [t.snoozeWeek, at(7)], [t.snoozeMonth, month]] as [string, number][]);
  let custom = $state('');
  const close = () => (store.modal = null);
  // Closing empties the props, so the ids are copied first.
  const pick = (time: number | StoreName) => { const list = [...ids]; close(); void store.act(list, 'snooze', time); };
  // Only stores that every chosen entry's project really uses.
  const stores = $derived.by(() => {
    const known = [...store.items, ...Object.values(store.today?.lists ?? {}).flat(), ...(store.detail ? [store.detail] : [])];
    const projects = ids.map((id) => store.project(known.find((i) => i.id === id)?.project_id ?? null));
    return (['github', 'fdroid', 'play'] as const).filter((s) => projects.length && projects.every((p) => p && (s === 'github' ? p.repos.length : p[`${s}_id`])));
  });
  const fmt = (n: number) => new Intl.DateTimeFormat(store.lang, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(n);
  const min = new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
</script>

<Modal title={t.snoozeTitle} onclose={close}>
  {#each options as [label, time], n (label)}
    <!-- svelte-ignore a11y_autofocus -->
    <button class="row" autofocus={n === 0} onclick={() => pick(time)}><span>{label}</span><span class="muted num">{fmt(time)}</span></button>
  {/each}
  {#if stores.length}<div class="release"><span>{t.snoozeRelease}</span><div>{#each stores as s (s)}<button class="btn" onclick={() => pick(s)}>{storeNames[s]}</button>{/each}</div></div>{/if}
  <form onsubmit={(e) => { e.preventDefault(); const x = new Date(custom).getTime(); if (x > Date.now()) pick(x); }}>
    <label><span class="sr">{t.snoozeCustom}</span><input type="datetime-local" bind:value={custom} {min} required /></label>
    <button class="btn">{t.snooze}</button>
  </form>
</Modal>

<style>
  .row { display: flex; justify-content: space-between; width: 100%; padding: 11px 12px; margin: 0 -12px; width: calc(100% + 24px); border-radius: 8px; text-align: left; }
  .row:hover, .row:focus-visible { background: var(--hover); }
  .release { border-top: 1px solid var(--line); margin-top: 6px; padding: 12px 0 4px; display: grid; gap: 9px; } .release div { display: flex; flex-wrap: wrap; gap: 8px; }
  form { display: flex; gap: 8px; margin-top: 10px; } label { flex: 1; }
</style>
