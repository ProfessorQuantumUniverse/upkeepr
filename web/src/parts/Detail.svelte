<script lang="ts">
  import { AlarmClock, ArrowLeft, Bot, Check, Ellipsis, ExternalLink, Hourglass, Layers, Mail, MailOpen, MessageSquareText, Package, RotateCcw, Trash2, Unlink } from '@lucide/svelte';
  import type { Detail } from '../lib/api.ts';
  import { gmailLink, replyLink } from '../lib/mail.ts';
  import { store, storeNames } from '../lib/store.svelte.ts';
  import Content from './Content.svelte';
  import Menu from './Menu.svelte';
  import Priority from './Priority.svelte';
  import ProjectName from './ProjectName.svelte';
  import SourceIcon from './SourceIcon.svelte';
  import Stars from './Stars.svelte';

  let { d }: { d: Detail } = $props();
  const t = $derived(store.t);
  const prios = $derived([t.prio0, t.prio1, t.prio2, t.prio3]);
  const own = $derived(d.source === 'todo' || d.source === 'manual');
  const act = (a: string, v?: unknown) => store.act([d.id], a, v);

  // svelte-ignore state_referenced_locally
  let notes = $state(d.notes);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const saveNotes = () => { clearTimeout(timer); timer = undefined; if (notes !== d.notes) void store.save(d.id, { notes }); };
  const typing = () => { clearTimeout(timer); timer = setTimeout(saveNotes, 900); };
  $effect(() => () => { if (timer) saveNotes(); });
  $effect(() => { const saved = d.notes; if (!timer) notes = saved; });

  let editing = $state(false);
  let form = $state({ title: '', body: '', due: '', url: '' });
  const edit = () => { form = { title: d.title, body: d.body, due: d.due ?? '', url: d.url ?? '' }; editing = true; };
  async function submit(e: Event) { e.preventDefault(); const undo = await store.save(d.id, $state.snapshot(form)); if (undo) { editing = false; store.toast(t.saved, { undo }); } }
  const facts = $derived([
    d.meta.appVersion && `${t.version} ${d.meta.appVersion}`, d.meta.android && `Android SDK ${d.meta.android}`, d.meta.device, d.meta.language,
    d.meta.files && t.files(d.meta.files), d.meta.users && t.crashUsers(d.meta.users), d.meta.reports && t.crashReports(d.meta.reports), d.meta.lastCode && t.crashCodes(d.meta.firstCode, d.meta.lastCode),
  ].filter(Boolean) as string[]);
  const reply = $derived(d.source === 'mail' ? replyLink(d, (name, at) => t.wrote(name, store.date(at, true))) : null);
  const gmail = $derived(reply && store.data?.gmail ? gmailLink(d, store.data.gmail) : null);
</script>

<article>
  <header>
    <button class="btn plain icon back" onclick={() => store.show(null)} aria-label={t.back}><ArrowLeft size={20} /></button>
    <div class="actions">
      {#if d.status === 'done'}
        <button class="btn primary" onclick={() => act('reopen')}><RotateCcw size={16} /><span>{t.reopen}</span></button>
      {:else}
        <button class="btn primary" onclick={() => act('done')} title="{t.markDone} (E)"><Check size={16} /><span>{t.markDone}</span></button>
        {#if d.status === 'snoozed' || d.status === 'waiting'}<button class="btn" onclick={() => act('reopen')}><RotateCcw size={16} /><span>{t.reopen}</span></button>{/if}
        <button class="btn" onclick={() => (store.modal = { kind: 'snooze', ids: [d.id] })} title="{t.snooze} (S)"><AlarmClock size={16} /><span>{t.snooze}</span></button>
        {#if d.source !== 'todo' && d.status !== 'waiting'}<button class="btn" onclick={() => act('waiting')} title="{t.waitingFor} (W)"><Hourglass size={16} /><span>{t.waiting}</span></button>{/if}
      {/if}
      <span class="gap"></span>
      {#if d.source !== 'todo'}<span class="wide">
        <Menu label={t.templates}>
          {#snippet icon()}<MessageSquareText size={16} />{/snippet}
          {#snippet children(close)}
            {#each store.data?.templates ?? [] as x (x.id)}<button onclick={() => { close(); void store.copy(x.body); }}><span class="cut">{x.title}</span></button>{:else}<p class="hint note">{t.noTemplates}</p>{/each}
            <a href="#/settings/templates" class="muted">{t.manageTemplates}</a>
          {/snippet}
        </Menu></span>
      {/if}
      <Menu label={t.moreActions}>
        {#snippet icon()}<Ellipsis size={18} />{/snippet}
        {#snippet children(close)}
          {#if d.reply || d.returned}<button onclick={() => { close(); void act('read'); }}><MailOpen size={16} />{t.markRead}</button>{:else}<button onclick={() => { close(); void act('unread'); }}><Mail size={16} />{t.markUnread}</button>{/if}
          {#if d.bundle.length}<button onclick={() => { close(); void act('unbundle'); }}><Unlink size={16} />{t.unbundleAll}</button>{/if}
          {#if d.parent}<button onclick={() => { close(); void act('unbundle'); }}><Unlink size={16} />{t.unbundle}</button>{/if}
          {#if !own && ['issue', 'pr', 'mail'].includes(d.source) && !d.bot && !d.mine}<button onclick={() => { close(); void act('mute'); }}><Bot size={16} />{t.muteSender}</button>{/if}
          {#if own || d.source === 'mail'}<button class="danger" onclick={() => { close(); void act('delete'); }}><Trash2 size={16} />{t.delete}</button>{/if}
          {#if d.source !== 'todo'}<div class="narrow"><p class="label">{t.templates}</p>{#each store.data?.templates ?? [] as x (x.id)}<button onclick={() => { close(); void store.copy(x.body); }}><MessageSquareText size={16} /><span class="cut">{x.title}</span></button>{:else}<a href="#/settings/templates"><MessageSquareText size={16} />{t.manageTemplates}</a>{/each}</div>{/if}
        {/snippet}
      </Menu>
      {#if d.url}<a class="btn" href={d.url} target="_blank" rel="noreferrer" title="{t.openOriginal} (O)" aria-label={t.openOriginal}><ExternalLink size={16} /></a>{/if}
    </div>
  </header>

  <div class="scroll">
    {#if d.parent}<a class="parent muted" href="#/{store.page}/{d.parent.id}"><Layers size={14} />{t.partOf}: <span class="cut">{d.parent.title}</span></a>{/if}
    {#if editing}
      <form onsubmit={submit}>
        <input bind:value={form.title} aria-label={t.title} maxlength="500" required />
        <textarea bind:value={form.body} rows="6" aria-label={t.description} placeholder={t.description}></textarea>
        <div class="two"><label class="field"><span>{t.due}</span><input type="date" bind:value={form.due} /></label><label class="field"><span>{t.link}</span><input type="url" bind:value={form.url} /></label></div>
        <div class="two"><button class="btn primary">{t.save}</button><button type="button" class="btn" onclick={() => (editing = false)}>{t.cancel}</button></div>
      </form>
    {:else}
      <h1>{d.title}</h1>
      <p class="meta muted">
        <SourceIcon source={d.source} />
        {#if d.number}<span class="num">#{d.number}</span>{/if}
        {#if d.meta.stars}<Stars n={d.meta.stars} />{/if}
        {#if d.author && d.source !== 'todo'}<span>{t.by} <b>{d.mine ? t.you : d.author}</b>{#if d.meta.address && d.meta.address !== d.author}&nbsp;<span class="faint">{d.meta.address}</span>{/if}</span>{/if}
        <time title={store.date(d.created_at, true)}>{store.date(d.created_at, true)}</time>
        {#if d.meta.forwarded}<span>· {t.forwardedBy}</span>{/if}
        {#if own}<button class="link" onclick={edit}>{t.edit}</button>{/if}
      </p>
      <div class="props">
        <Menu label={t.priority} left text>
          {#snippet icon()}<Priority value={d.priority} />{prios[d.priority]}{/snippet}
          {#snippet children(close)}{#each [3, 2, 1, 0] as n (n)}<button aria-pressed={d.priority === n} onclick={() => { close(); if (d.priority !== n) void act('priority', n); }}><Priority value={n} />{prios[n]}<kbd>{n ? 4 - n : 0}</kbd></button>{/each}{/snippet}
        </Menu>
        {#if d.repo_id}<ProjectName id={d.project_id} />
        {:else}
          <label class="proj"><span class={['dot', { none: !d.project_id }]} style:--c={store.project(d.project_id)?.color}></span><span class="sr">{t.project}</span>
            <select value={d.project_id ? String(d.project_id) : ''} onchange={(e) => act('project', e.currentTarget.value ? Number(e.currentTarget.value) : null)}><option value="">{t.unsorted}</option>{#each store.projects as p (p.id)}<option value={String(p.id)}>{p.name}</option>{/each}</select>
          </label>
        {/if}
        {#if d.plan && (d.plan.bucket || d.status !== 'done')}{const plan = $derived(d.plan)}
          <Menu label={t.release} left text>
            {#snippet icon()}<Package size={14} />{plan.bucket === 'now' ? store.date(plan.release) : plan.bucket === 'later' ? store.date(plan.next) : t.notPlanned}{/snippet}
            {#snippet children(close)}{#each [['now', `${t.release}: ${store.when(plan.release)}`], ['later', `${t.release}: ${store.when(plan.next)}`], ['none', t.notPlanned]] as [b, label] (b)}<button aria-pressed={plan.bucket === b} onclick={() => { close(); if (plan.bucket !== b) void act('slot', b); }}><span class="on">{#if plan.bucket === b}<Check size={15} />{/if}</span>{label}</button>{/each}<a href="#/releases/{d.project_id}" class="muted"><span class="on"></span>{t.planAll}</a>{/snippet}
          </Menu>{/if}
        {#if d.reply}<span class="tag strong">{t.newReply}</span>{/if}
        {#if d.returned && d.meta.released}<span class="tag strong">{t.isOut(d.meta.released.version, storeNames[d.meta.released.store as 'github'])}</span>{/if}
        {#if d.source === 'security'}<span class="tag danger">{t.confidential}</span>{#if t.severity[d.meta.severity]}<span class="tag">{t.severity[d.meta.severity]}</span>{/if}{/if}
        {#if d.status === 'snoozed' && d.snooze_release}<span class="tag"><Package size={12} />{t.nextRelease(storeNames[d.snooze_release])}</span>{/if}
        {#if d.upstream === 'closed'}<span class="tag">{d.meta.merged ? t.merged : t.closedUpstream}</span>{/if}
        {#if d.meta.draft}<span class="tag">{t.draft}</span>{/if}
        {#if d.due}<span class={['tag', { danger: store.isOverdue(d.due) && d.status !== 'done' }]}>{t.due}: {store.dueText(d.due)}</span>{/if}
        {#if d.status === 'snoozed' && d.snooze_until}<span class="tag"><AlarmClock size={12} />{store.date(d.snooze_until, true)}</span>{/if}
        {#if d.status === 'waiting'}<span class="tag"><Hourglass size={12} />{t.waitingFor}</span>{/if}
        {#if d.last_by === 'me' && !d.mine && d.status === 'open'}<span class="tag">{t.youLast}</span>{/if}
        {#each d.meta.labels ?? [] as l (l)}<span class="tag">{l}</span>{/each}
        {#each facts as f (f)}<span class="tag">{f}</span>{/each}
        {#if d.meta.additions !== undefined}<span class="tag num">+{d.meta.additions} −{d.meta.deletions}</span>{/if}
      
      </div>

      {#if d.meta.comment}<div class="comment"><b>{t.previousMail}</b><div class="plain-text">{d.meta.comment}</div></div>{/if}
      <section class="post"><Content body={d.body} rendered={d.rendered} html={d.html} attachments={d.attachments} /></section>
    {/if}

    {#if d.bundle.length}
      <section>
        <h2>{t.alsoReported}</h2>
        <ul class="bundle">{#each d.bundle as b (b.id)}<li>
          <a href="#/{store.page}/{b.id}"><SourceIcon source={b.source} /><span class="cut">{b.title}</span>{#if b.reply}<span class="tag strong">{t.newReply}</span>{/if}{#if b.status === 'done'}<Check size={14} aria-label={t.done} />{/if}<span class="faint cut who">{b.author ?? ''}</span></a>
          <button class="btn plain icon" onclick={() => store.act([b.id], 'unbundle')} title={t.unbundle} aria-label="{t.unbundle}: {b.title}"><Unlink size={15} /></button>
        </li>{/each}</ul>
      </section>
    {/if}

    {#each d.messages as m (m.id)}
      {#if m.kind === 'commits'}
        <p class="event muted"><b>{m.author}</b> {t.pushed}: {m.body} <time class="faint">{store.ago(m.created_at)}</time></p>
      {:else if m.kind === 'hidden'}
        <p class="event muted">{t.hiddenComment} {#if m.url}<a href={m.url} target="_blank" rel="noreferrer">{t.openOriginal}</a>{/if} <time class="faint">{store.ago(m.created_at)}</time></p>
      {:else}
        <section class={['post msg', { bot: m.bot }]}>
          <p class="who-line"><b>{m.mine ? (store.lang === 'de' ? 'Du' : 'You') : (m.author ?? '?')}</b>{#if m.bot}<Bot size={14} />{/if}{#if m.kind === 'edit'}<span class="muted">{t.editedReview}</span>{/if}<time class="faint" title={store.date(m.created_at, true)}>{store.ago(m.created_at)}</time>{#if m.url}<a class="faint" href={m.url} target="_blank" rel="noreferrer" aria-label={t.openOriginal}><ExternalLink size={13} /></a>{/if}</p>
          <Content body={m.body} rendered={m.rendered} html={m.html} attachments={m.attachments} />
        </section>
      {/if}
    {/each}

    {#if reply}<div class="reply">{#if gmail}<a class="btn" href={gmail} target="_blank" rel="noreferrer"><ExternalLink size={15} />{t.replyGmail}</a>{/if}<a class="btn" href={reply}><Mail size={16} />{t.replyMail}</a></div>{/if}

    <label class="notes field"><span>{t.notes} <small class="faint">{t.notesHint}</small></span><textarea rows="3" bind:value={notes} oninput={typing} onblur={saveNotes}></textarea></label>
  </div>
</article>

<style>
  .on { width: 15px; display: flex; flex: none; }
  article { height: 100%; display: flex; flex-direction: column; min-width: 0; }
  header { display: flex; align-items: center; gap: 8px; padding: 10px 20px; border-bottom: 1px solid var(--line); min-height: 55px; }
  .actions { flex: 1; display: flex; gap: 6px; align-items: center; } .gap { flex: 1; } .back { display: none; margin-left: -8px; }
  .scroll { flex: 1; overflow-y: auto; padding: 22px 28px 48px; display: grid; gap: 14px; align-content: start; grid-template-columns: minmax(0, 760px); }
  h1 { overflow-wrap: anywhere; text-wrap: pretty; }
  .meta { display: flex; flex-wrap: wrap; gap: 4px 10px; align-items: center; margin-top: -6px; } .meta b { color: var(--text); font-weight: 600; }
  .link { text-decoration: underline; text-underline-offset: 3px; }
  .props { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; padding-bottom: 16px; border-bottom: 1px solid var(--line); }
  .proj { display: flex; align-items: center; gap: 2px; } .proj select { border-color: transparent; background-color: transparent; min-height: 32px; padding-block: 4px; } .proj select:hover { border-color: var(--line); }
  .props kbd { margin-left: auto; } .narrow { display: none; }
  .post { min-width: 0; } .msg { border-top: 1px solid var(--line); padding-top: 14px; } .msg.bot { opacity: 0.75; }
  .who-line { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; } .who-line b { font-weight: 600; } time { font-size: 12.5px; } .event { font-size: 13px; padding-top: 12px; border-top: 1px solid var(--line); } .event b { font-weight: 600; color: var(--text); }
  .comment { background: var(--surface); border-radius: 8px; padding: 10px 14px; font-size: 13px; color: var(--muted); }
  .bundle { list-style: none; margin: 8px 0 0; padding: 4px; border: 1px solid var(--line); border-radius: 10px; } .bundle li { display: flex; } .bundle a { flex: 1; min-width: 0; display: flex; align-items: center; gap: 10px; padding: 7px 10px; border-radius: 7px; text-decoration: none; } .bundle a:hover { background: var(--hover); } .who { margin-left: auto; max-width: 35%; flex-shrink: 0; }
  .parent { display: flex; align-items: center; gap: 7px; min-width: 0; } .reply { display: flex; flex-wrap: wrap; gap: 8px; } .notes { border-top: 1px solid var(--line); padding-top: 16px; } .notes small { font-weight: 400; }
  form { display: grid; gap: 12px; } .two { display: flex; gap: 10px; } .two .field { flex: 1; min-width: 0; } .danger { color: var(--danger); } .note { padding: 8px 10px; }
  @media (max-width: 1180px) { .actions > .btn:not(.primary) > span { display: none; } }
  @media (max-width: 860px) {
    .back { display: inline-flex; } .wide { display: none; } .narrow { display: block; border-top: 1px solid var(--line); margin-top: 5px; padding-top: 5px; } .narrow .label { padding: 6px 10px; font-size: 12.5px; color: var(--muted); } .narrow > :is(button, a) { display: flex; align-items: center; gap: 10px; width: 100%; padding: 12px 10px; text-align: left; text-decoration: none; } .actions { gap: 5px; min-width: 0; } .actions .gap { display: none; } .actions > .primary { flex: 1 1 44px; min-width: 44px; overflow: hidden; } .actions > .btn:not(.primary) { padding: 0 12px; flex: none; } header { gap: 4px; order: 2; padding: 7px 12px calc(7px + env(safe-area-inset-bottom)); border: 0; border-top: 1px solid var(--line); background: var(--side); } .actions :global(.pop) { top: auto; bottom: calc(100% + 8px); } .scroll { padding: 18px 16px 28px; }
  }
</style>
