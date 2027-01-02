<script lang="ts">
  import { ArrowDown, ArrowUp } from '@lucide/svelte';
  import { type Block, BLOCKS } from '../lib/api.ts';
  import { store } from '../lib/store.svelte.ts';
  import Modal from './Modal.svelte';
  const t = $derived(store.t);
  const names = $derived({ attention: t.attentionSection, due: t.dueSection, replies: t.repliesSection, plan: t.planSection, top: t.topSection, projects: t.projectsSection, soon: t.soonSection, waiting: t.waitingSection });
  const on = $derived(store.today?.blocks ?? []);
  // What is switched off keeps its place while the window is open.
  let order = $state<Block[]>([...(store.today?.blocks ?? []), ...BLOCKS.filter((b) => !store.today?.blocks.includes(b))]);
  const save = (active: Block[]) => store.setBlocks(order.filter((b) => active.includes(b)));
  const toggle = (b: Block) => save(on.includes(b) ? on.filter((x) => x !== b) : [...on, b]);
  function move(b: Block, by: number) {
    const at = order.indexOf(b);
    const next = [...order];
    next.splice(at, 1);
    next.splice(at + by, 0, b);
    order = next;
    void save(on);
  }
</script>

<Modal title={t.customizeTitle} onclose={() => (store.modal = null)}>
  <ul>{#each order as b, n (b)}<li>
    <label class="check"><input type="checkbox" checked={on.includes(b)} onchange={() => toggle(b)} /><span>{names[b]}</span></label>
    <button class="btn plain icon" disabled={n === 0} onclick={() => move(b, -1)} aria-label="{t.moveUp}: {names[b]}" title={t.moveUp}><ArrowUp size={16} /></button>
    <button class="btn plain icon" disabled={n === order.length - 1} onclick={() => move(b, 1)} aria-label="{t.moveDown}: {names[b]}" title={t.moveDown}><ArrowDown size={16} /></button>
  </li>{/each}</ul>
  <p class="hint">{t.customizeHint}</p>
</Modal>

<style>
  ul { list-style: none; margin: 0; padding: 0; } li { display: flex; align-items: center; gap: 2px; border-bottom: 1px solid var(--line); padding: 3px 0; } .check { flex: 1; padding: 6px 0; cursor: pointer; } .hint { margin-top: 14px; }
</style>
