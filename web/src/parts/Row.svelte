<script lang="ts">
  import { AlarmClock, Check, Layers, Package, StickyNote } from '@lucide/svelte';
  import type { Item } from '../lib/api.ts';
  import { store, storeNames } from '../lib/store.svelte.ts';
  import Priority from './Priority.svelte';
  import ProjectName from './ProjectName.svelte';
  import SourceIcon from './SourceIcon.svelte';
  import Stars from './Stars.svelte';

  let { item, active = false, selectable = true, answered = false, joined = false, onopen }: { item: Item; active?: boolean; selectable?: boolean; answered?: boolean; joined?: boolean; onopen: () => void } = $props();
  const t = $derived(store.t);
  const checked = $derived(store.selected.includes(item.id));
  let el: HTMLElement;
  $effect(() => { if (active) el.scrollIntoView({ block: 'nearest' }); });

  /* Swipe: right checks off, left snoozes */
  let dx = $state(0);
  let sliding = $state(false);
  let start: { x: number; y: number } | null = null;
  let moved = false;
  const LIMIT = 88;
  // Holding a row starts selecting, like in every mail app.
  let hold: ReturnType<typeof setTimeout> | undefined;
  function down(e: PointerEvent) { if (e.pointerType !== 'mouse') { start = { x: e.clientX, y: e.clientY }; moved = false; clearTimeout(hold); if (selectable) hold = setTimeout(() => { start = null; moved = true; toggle(); navigator.vibrate?.(15); }, 480); } }
  function move(e: PointerEvent) {
    if (!start) return;
    const x = e.clientX - start.x;
    if (Math.hypot(x, e.clientY - start.y) > 9) clearTimeout(hold);
    if (!sliding && Math.abs(x) > 12 && Math.abs(x) > Math.abs(e.clientY - start.y) * 1.4) { sliding = moved = true; el.setPointerCapture(e.pointerId); }
    if (sliding) dx = Math.sign(x) * Math.min(Math.abs(x), LIMIT + (Math.abs(x) - LIMIT) * (Math.abs(x) > LIMIT ? 0.25 : 1));
  }
  function up(e: PointerEvent) {
    clearTimeout(hold);
    if (sliding && e.type === 'pointerup') {
      if (dx >= LIMIT) void store.act([item.id], item.status === 'done' ? 'reopen' : 'done');
      else if (dx <= -LIMIT) store.modal = { kind: 'snooze', ids: [item.id] };
    }
    start = null; sliding = false; dx = 0;
  }
  const picking = $derived(selectable && (store.picking || store.selected.length > 0));
  const late = $derived(!!item.due && store.isOverdue(item.due) && item.status !== 'done');
  const toggle = () => (store.selected = checked ? store.selected.filter((x) => x !== item.id) : [...store.selected, item.id]);
  const click = (e: MouseEvent) => { if (moved) { moved = false; return; } if (selectable && (store.picking || e.ctrlKey || e.metaKey || (picking && (e as PointerEvent).pointerType === 'touch'))) toggle(); else onopen(); };
</script>

<div class={['slot', { joined, ready: Math.abs(dx) >= LIMIT }]}>
  {#if dx > 0}<span class="hint left"><Check size={20} />{item.status === 'done' ? t.reopen : t.markDone}</span>{:else if dx < 0}<span class="hint right">{t.snooze}<AlarmClock size={20} /></span>{/if}
  <div class={['row', { active, checked, selectable, unread: item.unread, sliding }]} bind:this={el} style:transform={dx ? `translateX(${dx}px)` : undefined}
    onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up} role="listitem">
    <span class="lead">
      {#if item.source === 'todo' && !picking}
        <input type="checkbox" checked={item.status === 'done'} onchange={() => store.act([item.id], item.status === 'done' ? 'reopen' : 'done')} aria-label="{t.markDone}: {item.title}" />
      {:else}
        <span class="icon"><SourceIcon source={item.source} /></span>
        {#if selectable}<input class="pick" type="checkbox" {checked} onchange={toggle} aria-label="{t.kSelect}: {item.title}" />{/if}
      {/if}
    </span>
    <button class="main" data-id={item.id} oncontextmenu={(e) => moved && e.preventDefault()} onclick={click} aria-current={active}>
      <span class="top"><span class="title cut">{item.title}</span>{#if item.unread}<span class="new" title={t.markUnread}></span>{/if}{#if item.due && item.status !== 'done'}<span class={['due', { late }]}>{late ? `${t.overdue}: ` : ''}{store.dueText(item.due)}</span>{:else if item.source !== 'todo' || item.status === 'done'}<time class="faint num">{store.ago(item.done_at ?? item.activity_at)}</time>{/if}</span>
      <span class="sub">
        {#if item.source !== 'todo' || item.project_id}<ProjectName id={item.project_id} />{/if}
        {#if item.meta.stars}<Stars n={item.meta.stars} />{/if}
        {#if item.meta.users}<span class="num">{t.crashUsers(item.meta.users)}</span>{/if}
        {#if item.number}<span class="num">#{item.number}</span>{/if}
        {#if item.author && !item.mine}<span class="cut who">{item.author}</span>{/if}
        <span class="end">
          {#if item.reply}{#if !answered}<span class="tag strong">{t.newReply}</span>{/if}{:else if item.returned}<span class="tag">{item.meta.released ? t.isOut(item.meta.released.version, storeNames[item.meta.released.store as 'github']) : t.returned}</span>{/if}
          {#if item.status === 'snoozed' && item.snooze_release}<span class="tag"><Package size={12} />{storeNames[item.snooze_release]}</span>{/if}
          {#if item.status === 'snoozed' && item.snooze_until}<span class="tag"><AlarmClock size={12} />{store.date(item.snooze_until)}</span>{/if}
          {#if item.children}<span class="tag" title={t.bundled(item.children)}><Layers size={12} />{item.children + 1}</span>{/if}
          {#if item.hasNotes}<StickyNote size={13} aria-label={t.notes} />{/if}
          <Priority value={item.priority} hideNone />
        </span>
      </span>
    </button>
    {#if !selectable}<span class="quick">
      {#if item.source !== 'todo'}<button class="btn icon" onclick={() => store.act([item.id], 'done')} title="{t.markDone} (E)" aria-label="{t.markDone}: {item.title}"><Check size={16} /></button>{/if}
      <button class="btn icon" onclick={() => (store.modal = { kind: 'snooze', ids: [item.id] })} title="{t.snooze} (S)" aria-label="{t.snooze}: {item.title}"><AlarmClock size={16} /></button>
    </span>{/if}
  </div>
</div>

<style>
  .slot { position: relative; overflow: hidden; border-bottom: 1px solid var(--line); }
  .slot.joined { border-bottom: 0; }
  .slot.ready { background: var(--raised); }
  .hint { position: absolute; inset: 0 20px; display: flex; align-items: center; gap: 8px; font-weight: 600; color: var(--muted); } .ready .hint { color: var(--text); } .right { justify-content: flex-end; }
  .row { position: relative; display: flex; background: var(--bg); touch-action: pan-y; transition: transform 0.18s; }
  .row.sliding { transition: none; }
  .row:hover { background: var(--hover); } .row.checked { background: var(--hover); } .row.active { background: var(--selected); box-shadow: inset 3px 0 var(--accent); }
  .quick { position: absolute; right: 12px; top: 0; bottom: 0; display: none; align-items: center; gap: 6px; padding-left: 28px; background: linear-gradient(90deg, transparent, var(--hover) 24px); }
  @media (hover: hover) { .row:hover .quick, .row:has(:focus-visible) .quick { display: flex; } }
  .lead { width: 44px; flex: none; display: grid; place-items: start center; padding-top: 11px; }
  .lead > * { grid-area: 1 / 1; } .icon { padding-top: 2px; }
  .pick { opacity: 0; } .row:hover .pick, .checked .pick, .pick:focus-visible, :global(.picking) .pick { opacity: 1; }
  .selectable:hover .icon, .checked .icon, :global(.picking) .icon, .lead:has(.pick:focus-visible) .icon { opacity: 0; }
  .main { flex: 1; min-width: 0; text-align: left; padding: 9px 16px 10px 0; display: grid; gap: 2px; }
  .main:focus-visible { outline: none; } .row:has(.main:focus-visible)::after { content: ''; position: absolute; inset: 2px; border: 2px solid var(--accent); border-radius: 8px; pointer-events: none; }
  .top, .sub, .end { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .title { flex: 1; } .unread .title { font-weight: 650; } .new { width: 7px; height: 7px; border-radius: 50%; background: var(--accent); flex: none; }
  time { font-size: 12px; flex: none; } .sub { font-size: 12.5px; color: var(--muted); height: 20px; }
  .end { margin-left: auto; gap: 6px; flex: none; } .who { flex: 0 1 auto; } .due { white-space: nowrap; font-size: 12.5px; color: var(--muted); flex: none; } .late { color: var(--danger); }
  @media (max-width: 860px) { .main { padding-block: 12px; } .lead { padding-top: 14px; } .title { font-size: 15px; } }
  @media (hover: none) { .row:hover { background: var(--bg); } .row.checked { background: var(--hover); } .row.active { background: var(--selected); } .row:not(.checked):hover .pick { opacity: 0; } .row:not(.checked):hover .icon { opacity: 1; } :global(.picking) .row .pick { opacity: 1 !important; } :global(.picking) .row .icon { opacity: 0 !important; } }
</style>
