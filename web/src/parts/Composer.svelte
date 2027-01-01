<script lang="ts">
  import Modal from './Modal.svelte';
  import { api } from '../lib/api.ts';
  import { store } from '../lib/store.svelte.ts';
  let { source: initial }: { source: 'todo' | 'manual' } = $props();
  // svelte-ignore state_referenced_locally
  let source = $state(initial);
  const preset = Number(store.filters.project);
  let f = $state({ title: '', body: '', project_id: preset ? String(preset) : '', priority: 0, due: '', url: '', author: '' });
  let busy = $state(false);
  const t = $derived(store.t);
  const close = () => (store.modal = null);
  async function submit(e: Event) {
    e.preventDefault();
    busy = true;
    try {
      const { id } = await api('POST', '/items', { ...f, source, project_id: f.project_id ? Number(f.project_id) : null });
      close();
      if (store.page === 'today') await store.refresh();
      else if (store.page === (source === 'todo' ? 'todos' : 'inbox')) { await store.refresh(); store.show(id); }
      else store.go(source === 'todo' ? 'todos' : 'inbox', id);
    } catch (e) { store.fail(e); } finally { busy = false; }
  }
</script>

{#snippet link()}<label class="field"><span>{t.link}</span><input type="url" bind:value={f.url} placeholder="https://" /></label>{/snippet}

<Modal title={source === 'todo' ? t.newTodo : t.newManual} onclose={close}>
  <form onsubmit={submit}>
    <div class="switch" role="group">
      <button type="button" class="btn" aria-pressed={source === 'todo'} onclick={() => (source = 'todo')}>{t.todo}</button>
      <button type="button" class="btn" aria-pressed={source === 'manual'} onclick={() => (source = 'manual')}>{t.manual}</button>
    </div>
    {#if source === 'manual'}<p class="hint">{t.newManualHint}</p>{/if}
    <!-- svelte-ignore a11y_autofocus -->
    <input bind:value={f.title} placeholder={source === 'todo' ? t.newTodoHint : t.title} aria-label={t.title} maxlength="500" required autofocus />
    <div class="grid">
      <label class="field"><span>{t.project}</span><select bind:value={f.project_id}><option value="">{t.unsorted}</option>{#each store.projects as p (p.id)}<option value={String(p.id)}>{p.name}</option>{/each}</select></label>
      {#if source === 'todo'}<label class="field"><span>{t.due}</span><input type="date" bind:value={f.due} /></label>{:else}{@render link()}{/if}
    </div>
    <details class="more"><summary>{t.moreFields}</summary><div>
      <textarea bind:value={f.body} rows="3" placeholder={t.description} aria-label={t.description}></textarea>
      <div class="grid">
        <label class="field"><span>{t.priority}</span><select bind:value={f.priority}>{#each [0, 1, 2, 3] as n (n)}<option value={n}>{[t.prio0, t.prio1, t.prio2, t.prio3][n]}</option>{/each}</select></label>
        {#if source === 'todo'}{@render link()}{:else}<label class="field"><span>{t.from}</span><input bind:value={f.author} maxlength="200" /></label>{/if}
      </div>
    </div></details>
    <button class="btn primary" disabled={busy}>{t.create}</button>
  </form>
</Modal>

<style>
  form { display: grid; gap: 12px; }
  .switch { display: flex; gap: 6px; } .switch .btn:not([aria-pressed='true']) { color: var(--muted); background: none; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; } .grid > * { min-width: 0; }
</style>
