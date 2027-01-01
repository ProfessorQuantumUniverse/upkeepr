<script lang="ts">
  import { store } from '../lib/store.svelte.ts';
  let { days, values, label, height = 230, from0 = false }: { days: string[]; values: (number | null)[]; label: string; height?: number; from0?: boolean } = $props();
  let width = $state(600);
  let hover = $state<number | null>(null);
  const M = { l: 48, r: 14, t: 12, b: 24 };
  const known = $derived(values.filter((v): v is number => v !== null));
  const scale = $derived.by(() => {
    const max = Math.max(...known);
    const min = from0 ? 0 : Math.min(...known);
    const span = Math.max(max - min, from0 ? 1 : Math.max(4, max * 0.02));
    const raw = span / 4;
    const mag = 10 ** Math.floor(Math.log10(raw));
    const step = Math.max(1, [1, 2, 5, 10].map((m) => m * mag).find((s) => s >= raw)!);
    const lo = Math.max(0, Math.floor(min / step) * step);
    const hi = Math.max(lo + step, Math.ceil(max / step) * step);
    return { lo, hi, ticks: Array.from({ length: Math.round((hi - lo) / step) + 1 }, (_, i) => lo + i * step) };
  });
  const x = (i: number) => M.l + (i / Math.max(1, days.length - 1)) * (width - M.l - M.r);
  const y = (v: number) => M.t + (1 - (v - scale.lo) / (scale.hi - scale.lo)) * (height - M.t - M.b);
  const runs = $derived.by(() => {
    const out: [number, number][][] = [];
    let run: [number, number][] = [];
    values.forEach((v, i) => { if (v === null) { if (run.length) out.push(run); run = []; } else run.push([i, v]); });
    if (run.length) out.push(run);
    return out;
  });
  const line = (r: [number, number][]) => r.map(([i, v], n) => `${n ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join('');
  const short = $derived(new Intl.NumberFormat(store.lang, { notation: 'compact', maximumFractionDigits: 1 }));
  const day = (d: string, full = false) => new Intl.DateTimeFormat(store.lang, { timeZone: 'UTC', day: 'numeric', month: 'short', ...(full ? { weekday: 'short', year: 'numeric' } : {}) }).format(new Date(d));
  const marks = $derived.by(() => { const n = Math.max(2, Math.min(7, Math.floor(width / 110))); return Array.from({ length: n }, (_, k) => Math.round((k / (n - 1)) * (days.length - 1))); });
  const point = (clientX: number, el: Element) => { const r = el.getBoundingClientRect(); hover = Math.max(0, Math.min(days.length - 1, Math.round(((clientX - r.left - M.l) / (width - M.l - M.r)) * (days.length - 1)))); };
  const key = (e: KeyboardEvent) => { const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (d) { e.preventDefault(); hover = Math.max(0, Math.min(days.length - 1, (hover ?? days.length - 1) + d)); } };
</script>

<div class="chart" bind:clientWidth={width} style:height="{height}px">
  {#if known.length}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <svg {width} {height} role="img" aria-label="{label}: {store.num(known.at(-1)!)}" tabindex="0" onpointermove={(e) => point(e.clientX, e.currentTarget)} onpointerdown={(e) => point(e.clientX, e.currentTarget)} onpointerleave={() => (hover = null)} onblur={() => (hover = null)} onkeydown={key}>
      {#each scale.ticks as v (v)}<line x1={M.l} x2={width - M.r} y1={y(v)} y2={y(v)} class="grid" /><text x={M.l - 8} y={y(v) + 4} text-anchor="end">{short.format(v)}</text>{/each}
      {#each marks as i, n (n)}<text x={x(i)} y={height - 5} text-anchor={n === 0 ? 'start' : n === marks.length - 1 ? 'end' : 'middle'}>{day(days[i]!)}</text>{/each}
      {#each runs as r (r[0]![0])}
        <path class="area" d="{line(r)}L{x(r.at(-1)![0])} {height - M.b}L{x(r[0]![0])} {height - M.b}Z" />
        {#if r.length === 1}<circle cx={x(r[0]![0])} cy={y(r[0]![1])} r="3" class="dotmark" />{:else}<path class="line" d={line(r)} />{/if}
      {/each}
      {#if hover !== null}<line x1={x(hover)} x2={x(hover)} y1={M.t} y2={height - M.b} class="cross" />{#if values[hover] !== null}<circle cx={x(hover)} cy={y(values[hover]!)} r="4.500" class="dotmark ring" />{/if}{/if}
    </svg>
    {#if hover !== null}<div class="tip" style:left="{Math.max(70, Math.min(width - 70, x(hover)))}px"><b class="num">{values[hover] === null ? '–' : store.num(values[hover]!)}</b> {label}<br /><span class="muted">{day(days[hover]!, true)}</span></div>{/if}
  {:else}<p class="faint">{store.t.noData}</p>{/if}
</div>

<style>
  .chart { position: relative; display: grid; } svg { display: block; touch-action: pan-y; border-radius: 6px; } p { place-self: center; }
  text { font-size: 11.5px; fill: var(--faint); font-variant-numeric: tabular-nums; } .grid { stroke: var(--line); } .cross { stroke: var(--edge); }
  .line { fill: none; stroke: var(--accent); stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; } .area { fill: var(--accent); opacity: 0.07; } .dotmark { fill: var(--accent); } .ring { stroke: var(--surface); stroke-width: 2; }
  .tip { position: absolute; top: 4px; transform: translateX(-50%); pointer-events: none; background: var(--raised); border: 1px solid var(--edge); border-radius: 8px; padding: 6px 10px; font-size: 12.5px; white-space: nowrap; line-height: 1.4; }
</style>
