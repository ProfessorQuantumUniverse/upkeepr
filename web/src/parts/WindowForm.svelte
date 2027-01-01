<script lang="ts">
  import type { Schedule } from '../lib/api.ts';
  import { store, zone } from '../lib/store.svelte.ts';
  let { value = $bindable() }: { value: Schedule | null } = $props();
  const t = $derived(store.t);
  const WEEK = 7 * 86_400_000;
  const DAYS = [1, 2, 3, 4, 5, 6, 0];
  /** The next dates with this weekday, as many as there are weeks between two releases. */
  const dates = (day: number, every: number) => {
    const now = new Date();
    const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    const first = today + ((day - new Date(today).getUTCDay() + 7) % 7) * 86_400_000;
    return Array.from({ length: every }, (_, n) => new Date(first + n * WEEK).toISOString().slice(0, 10));
  };
  const same = (a: string, b: string, every: number) => (Date.parse(a) - Date.parse(b)) % (every * WEEK) === 0;
  const options = $derived(value ? dates(value.day, value.every) : []);
  const anchor = $derived(value ? (options.find((d) => same(d, value!.anchor, value!.every)) ?? options[0]!) : '');
  const set = (patch: Partial<Schedule>) => {
    const next = { ...value!, ...patch };
    const all = dates(next.day, next.every);
    value = { ...next, tz: value!.tz || zone, anchor: patch.anchor ?? all.find((d) => same(d, next.anchor, next.every)) ?? all[0]! };
  };
  const toggle = (on: boolean) => (value = on ? { day: 0, time: '19:00', cutoffDay: 3, cutoffTime: '23:59', every: 1, anchor: dates(0, 1)[0]!, tz: zone } : null);
  const day = (d: string) => new Intl.DateTimeFormat(store.lang, { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(Date.parse(d));
</script>

<label class="check"><input type="checkbox" checked={!!value} onchange={(e) => toggle(e.currentTarget.checked)} /><span>{t.windowOn}<br /><small class="muted">{t.windowHint}</small></span></label>
{#if value}
  <div class="grid">
    <label class="field"><span>{t.windowCutoff}</span><select value={value.cutoffDay} onchange={(e) => set({ cutoffDay: Number(e.currentTarget.value) })}>{#each DAYS as d (d)}<option value={d}>{store.weekday(d)}</option>{/each}</select></label>
    <label class="field"><span>{t.windowTime}</span><input type="time" value={value.cutoffTime} onchange={(e) => e.currentTarget.value && set({ cutoffTime: e.currentTarget.value })} required /></label>
    <label class="field"><span>{t.windowRelease}</span><select value={value.day} onchange={(e) => set({ day: Number(e.currentTarget.value) })}>{#each DAYS as d (d)}<option value={d}>{store.weekday(d)}</option>{/each}</select></label>
    <label class="field"><span>{t.windowTime}</span><input type="time" value={value.time} onchange={(e) => e.currentTarget.value && set({ time: e.currentTarget.value })} required /></label>
    <label class="field"><span>{t.windowEvery}</span><select value={value.every} onchange={(e) => set({ every: Number(e.currentTarget.value) })}>{#each [1, 2, 3, 4] as n (n)}<option value={n}>{n === 1 ? t.everyWeek : t.everyWeeks(n)}</option>{/each}</select></label>
    {#if value.every > 1}<label class="field"><span>{t.windowNext}</span><select value={anchor} onchange={(e) => set({ anchor: e.currentTarget.value })}>{#each options as d (d)}<option value={d}>{day(d)}</option>{/each}</select></label>{/if}
  </div>
  <p class="hint">{t.windowCaption(`${store.weekday(value.cutoffDay)}, ${value.cutoffTime}`, `${store.weekday(value.day)}, ${value.time}`)}{#if value.tz !== zone} ({value.tz}){/if}</p>
{/if}

<style>.grid { display: grid; grid-template-columns: minmax(0, 1fr) 130px; gap: 12px; } .hint { margin: 0; }</style>
