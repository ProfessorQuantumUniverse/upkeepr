import type { SQLInputValue } from 'node:sqlite';
import type { Db } from './db.ts';
import { randomToken } from './crypto.ts';
import { excerpt } from './text.ts';

export type Source = 'issue' | 'pr' | 'mail' | 'review' | 'manual' | 'todo' | 'security' | 'crash';
export type Status = 'open' | 'waiting' | 'snoozed' | 'done';

export interface ItemRow {
  id: number; source: Source; ext_id: string | null; project_id: number | null; repo_id: number | null; number: number | null;
  title: string; body: string; html: string | null; url: string | null; author: string | null; mine: number; bot: number;
  status: Status; done_reason: string | null; done_at: number | null; snooze_until: number | null; snooze_release: string | null; slot: string | null; sorted: number; priority: number; due: string | null;
  unread: number; reply: number; returned: number; upstream: string | null; notes: string; parent_id: number | null;
  meta: string; created_at: number; activity_at: number; last_by: string | null;
}

export interface Incoming {
  source: Source; extId: string; projectId: number | null; repoId?: number | null; number?: number | null; title: string; body: string;
  html?: string | null; url?: string | null; author: string | null; mine?: boolean; bot?: boolean; upstream?: 'open' | 'closed' | null;
  meta?: Record<string, unknown>; createdAt: number; closedAt?: number | null;
}

export interface IncomingMessage {
  extId: string; kind?: 'comment' | 'review' | 'commits' | 'mail' | 'edit' | 'hidden'; author: string | null; mine?: boolean; bot?: boolean;
  body: string; html?: string | null; url?: string | null; createdAt: number;
}

export interface Happening {
  type: 'new' | 'reply'; item: ItemRow; message?: IncomingMessage;
}

const UNDO_FIELDS = ['status', 'done_reason', 'done_at', 'snooze_until', 'snooze_release', 'slot', 'sorted', 'priority', 'unread', 'reply', 'returned', 'parent_id', 'project_id', 'bot', 'due', 'title', 'body', 'url', 'notes'] as const;
/** A bundle shows "new reply" as long as anything in it has one. */
const REPLY = '(i.reply = 1 OR EXISTS (SELECT 1 FROM items r WHERE r.parent_id = i.id AND r.reply = 1))';
const PRIO_ORDER = 'CASE i.priority WHEN 3 THEN 0 WHEN 2 THEN 1 WHEN 0 THEN 2 ELSE 3 END';
const VISIBLE = '(i.project_id IS NULL OR i.project_id NOT IN (SELECT id FROM projects WHERE hidden = 1))';

/** New entries without a project or a priority, until someone decides. */
const UNSORTED = "(i.bot = 0 AND i.source != 'todo' AND i.status = 'open' AND i.sorted = 0 AND (i.priority = 0 OR i.project_id IS NULL))";

export const ACTIONS = ['done', 'reopen', 'snooze', 'waiting', 'priority', 'project', 'bundle', 'unbundle', 'read', 'unread', 'delete', 'slot', 'sorted'] as const;
export type Action = (typeof ACTIONS)[number];

export class UserError extends Error {}

export class Items {
  /** Bumped on every change, so the browser can cheaply ask whether to refresh. */
  revision = Date.now();
  onHappening: (h: Happening) => void = () => {};
  private undos = new Map<string, () => void>();
  private stale: Set<number> | null = null;

  constructor(private db: Db) {}

  byId(id: number) {
    return this.db.get<ItemRow>('SELECT * FROM items WHERE id = ?', id);
  }
  find(source: Source, extId: string) {
    return this.db.get<ItemRow>('SELECT * FROM items WHERE source = ? AND ext_id = ?', source, extId);
  }
  touch() {
    this.revision++;
  }

  /** One transaction for many messages. The search index of each entry is rebuilt once at the end. */
  batch(fn: () => void) {
    this.db.tx(() => {
      const stale = (this.stale = new Set<number>());
      try {
        fn();
      } finally {
        this.stale = null;
      }
      for (const id of stale) this.reindex(id);
    });
  }

  reindex(id: number) {
    if (this.stale) return void this.stale.add(id);
    const i = this.byId(id);
    this.db.run('DELETE FROM search WHERE rowid = ?', id);
    if (!i) return;
    const thread = this.db.all<{ author: string; body: string }>('SELECT author, body FROM messages WHERE item_id = ? ORDER BY id DESC', id);
    const extra = [i.author, i.number ? `#${i.number}` : '', i.notes, ...thread.map((m) => `${m.author ?? ''} ${m.body}`)].join('\n');
    this.db.run('INSERT INTO search (rowid, title, body, thread) VALUES (?, ?, ?, ?)', id, i.title, i.body, extra.slice(0, 200_000));
  }

  /* ---------- Data coming in from sources ---------- */

  /** `quiet` is used for the first import: nothing is announced. */
  receive(n: Incoming, quiet = false): { id: number; isNew: boolean } {
    return this.db.tx(() => {
      const old = this.find(n.source, n.extId);
      const meta = JSON.stringify({ ...(old ? JSON.parse(old.meta) : {}), ...n.meta, ...(n.closedAt !== undefined ? { closedAt: n.closedAt } : {}) });
      if (!old) {
        const closed = n.upstream === 'closed';
        const id = this.db.insert('items', {
          source: n.source, ext_id: n.extId, project_id: n.projectId, repo_id: n.repoId ?? null, number: n.number ?? null,
          title: n.title, body: n.body, html: n.html ?? null, url: n.url ?? null, author: n.author, mine: +!!n.mine, bot: +!!n.bot,
          status: closed ? 'done' : 'open', done_reason: closed ? 'upstream' : null, done_at: closed ? (n.closedAt ?? Date.now()) : null,
          unread: quiet || n.mine || closed ? 0 : 1, upstream: n.upstream ?? null, meta, created_at: n.createdAt, activity_at: n.createdAt,
          last_by: n.mine ? 'me' : 'them', sorted: +quiet,
        });
        this.reindex(id);
        this.touch();
        if (!quiet && !closed && !n.mine && !n.bot) this.onHappening({ type: 'new', item: this.byId(id)! });
        return { id, isNew: true };
      }
      const patch: Record<string, SQLInputValue> = {};
      const next: Record<string, SQLInputValue> = { title: n.title, body: n.body, html: n.html ?? null, url: n.url ?? null, author: n.author, meta, upstream: n.upstream ?? null, repo_id: n.repoId ?? null };
      for (const [k, v] of Object.entries(next)) if ((old as any)[k] !== v) patch[k] = v;
      if (Object.keys(patch).length) {
        this.db.update('items', old.id, patch);
        if ('title' in patch || 'body' in patch || 'author' in patch) this.reindex(old.id);
        this.touch();
      }
      if (n.upstream && old.upstream !== n.upstream) this.upstreamChanged(old, n.upstream, n.closedAt ?? null);
      return { id: old.id, isNew: false };
    });
  }

  private upstreamChanged(i: ItemRow, state: 'open' | 'closed', closedAt: number | null) {
    if (state === 'open') {
      if (i.status === 'done' && i.done_reason === 'upstream') this.db.update('items', i.id, { status: 'open', done_reason: null, done_at: null, returned: 1 });
      return;
    }
    // Waiting for a release outlasts closing: that is when people want to hear about the fix.
    if (i.status === 'snoozed' && i.snooze_release) return;
    this.db.update('items', i.id, {
      status: 'done', done_reason: 'upstream', done_at: i.status === 'done' ? i.done_at : (closedAt ?? Date.now()), reply: 0, returned: 0, unread: 0, snooze_until: null,
    });
    // The lead of a bundle was closed, but someone else in it may still need an answer.
    const rest = this.db.all<ItemRow>("SELECT * FROM items WHERE parent_id = ? AND status != 'done' ORDER BY created_at", i.id);
    const lead = rest[0];
    if (!lead) return;
    this.db.run('UPDATE items SET parent_id = ? WHERE parent_id = ? OR id = ?', lead.id, i.id, i.id);
    this.db.update('items', lead.id, { parent_id: null, priority: Math.max(lead.priority, i.priority), notes: lead.notes || i.notes });
    this.reindex(lead.id);
  }

  /** Entries we believe are open, but which the full list of open issues did not contain. */
  missing(repoId: number, openExtIds: Set<string>) {
    return this.db.all<ItemRow>("SELECT * FROM items WHERE repo_id = ? AND source IN ('issue','pr') AND upstream = 'open'", repoId).filter((i) => !openExtIds.has(i.ext_id!));
  }
  /** For issues that were deleted or transferred. */
  closeGone(id: number) {
    this.db.tx(() => {
      const i = this.byId(id);
      if (!i || i.upstream !== 'open') return;
      this.db.update('items', id, { upstream: 'closed' });
      this.upstreamChanged(i, 'closed', Date.now());
      this.touch();
    });
  }

  hasMessage(itemId: number, extId: string) {
    return !!this.db.get('SELECT 1 FROM messages WHERE item_id = ? AND ext_id = ?', itemId, extId);
  }

  /** `announce: false` still surfaces the item but sends no notification. */
  receiveMessage(itemId: number, m: IncomingMessage, opts: { quiet?: boolean; announce?: boolean } = {}): number | null {
    return this.db.tx(() => {
      const item = this.byId(itemId);
      if (!item) return null;
      const known = this.db.get<{ id: number; body: string; created_at: number }>('SELECT id, body, created_at FROM messages WHERE item_id = ? AND ext_id = ?', itemId, m.extId);
      if (known) {
        // Google Play has only one developer answer, which changes its text and date.
        const newer = !!m.mine && m.createdAt > known.created_at;
        if (newer && m.createdAt >= item.activity_at) this.db.update('items', itemId, { activity_at: m.createdAt, last_by: 'me', reply: 0 });
        if (known.body !== m.body || newer) {
          this.db.update('messages', known.id, { body: m.body, html: m.html ?? null, ...(newer ? { created_at: m.createdAt } : {}) });
          this.reindex(itemId);
          this.touch();
        }
        return null;
      }
      const id = this.db.insert('messages', {
        item_id: itemId, ext_id: m.extId, kind: m.kind ?? 'comment', author: m.author, mine: +!!m.mine, bot: +!!m.bot, body: m.body,
        html: m.html ?? null, url: m.url ?? null, created_at: m.createdAt,
      });
      this.reindex(itemId);
      this.touch();
      if (m.bot) return id;

      const newest = m.createdAt >= item.activity_at;
      if (newest) this.db.update('items', itemId, { activity_at: m.createdAt, last_by: m.mine ? 'me' : 'them' });
      if (m.mine) {
        if (newest && item.reply) this.db.update('items', itemId, { reply: 0 });
        return id;
      }
      // Comments written before the issue was closed on GitHub are settled with it.
      const closedAt = item.upstream === 'closed' ? (JSON.parse(item.meta).closedAt as number | null) : null;
      if (opts.quiet || (closedAt && m.createdAt <= closedAt)) return id;

      const fresh = item.status === 'open' && item.unread && !item.mine;
      for (const t of new Set([itemId, item.parent_id ?? itemId])) {
        this.db.update('items', t, { status: 'open', done_reason: null, done_at: null, snooze_until: null, snooze_release: null, ...(fresh || t !== itemId ? {} : { reply: 1 }), activity_at: Math.max(this.byId(t)!.activity_at, m.createdAt) });
      }
      if (opts.announce !== false) this.onHappening({ type: 'reply', item: this.byId(itemId)!, message: m });
      return id;
    });
  }

  wakeSnoozed(now = Date.now()) {
    const r = this.db.run("UPDATE items SET status = 'open', snooze_until = NULL, returned = 1 WHERE status = 'snoozed' AND snooze_until <= ?", now);
    if (r.changes) this.touch();
    return r.changes;
  }

  /** A new version came out. Entries that were waiting for it return. */
  released(projectId: number, store: string, version: string, repoId: number | null = null) {
    this.db.tx(() => {
      const waiting = this.db.all<ItemRow>("SELECT * FROM items WHERE status = 'snoozed' AND snooze_release = ? AND project_id = ?", store, projectId)
        // In a project with several repositories, an issue waits for its own one, if that has releases at all.
        .filter((i) => !repoId || !i.repo_id || i.repo_id === repoId || !this.db.get("SELECT 1 FROM versions WHERE store = 'github' AND repo_id = ?", i.repo_id));
      for (const i of waiting) this.db.update('items', i.id, { status: 'open', snooze_until: null, snooze_release: null, returned: 1, meta: JSON.stringify({ ...JSON.parse(i.meta), released: { store, version } }) });
      if (waiting.length) this.touch();
    });
  }

  /** It was checked off, but it happens again. */
  comeBack(id: number) {
    this.db.update('items', id, { status: 'open', done_reason: null, done_at: null, returned: 1, unread: 1, activity_at: Date.now() });
    this.touch();
  }

  /* ---------- What the maintainer does ---------- */

  remember(undo: () => void) {
    const id = randomToken(9);
    this.undos.set(id, undo);
    if (this.undos.size > 100) this.undos.delete(this.undos.keys().next().value!);
    return id;
  }

  undo(id: string) {
    const fn = this.undos.get(id);
    if (!fn) return false;
    this.db.tx(fn);
    this.undos.delete(id);
    this.touch();
    return true;
  }

  /**
   * Call it before a change, and the returned function right after. The result undoes
   * exactly that change and leaves alone whatever happened to the entry in the meantime.
   */
  private snapshot(ids: number[]) {
    const before = ids.map((id) => this.byId(id)).filter((r): r is ItemRow => !!r);
    return () => {
      const changes = before.map((b) => {
        const after = this.byId(b.id)!;
        return { id: b.id, fields: UNDO_FIELDS.filter((f) => b[f] !== after[f]).map((f) => ({ f, from: b[f], to: after[f] })) };
      });
      return () => {
        for (const { id, fields } of changes) {
          const now = this.byId(id);
          if (!now) continue;
          this.db.update('items', id, Object.fromEntries(fields.filter((x) => now[x.f] === x.to).map((x) => [x.f, x.from])));
          this.reindex(id);
        }
      };
    };
  }

  /** Items plus everything bundled below them. */
  private family(ids: number[]) {
    const all = new Set<number>();
    for (const id of ids) {
      if (!this.byId(id)) continue;
      all.add(id);
      for (const c of this.db.all<{ id: number }>('SELECT id FROM items WHERE parent_id = ?', id)) all.add(c.id);
    }
    return [...all];
  }

  act(ids: number[], action: Action, value?: unknown): { undo: string | null; count: number } {
    return this.db.tx(() => {
      const family = this.family(ids);
      if (!family.length) return { undo: null, count: 0 };
      const now = Date.now();
      const taken = this.snapshot(family);
      let restore: (() => void) | null = null;
      // What GitHub has closed stays closed, unless it was selected itself.
      const live = family.filter((id) => ids.includes(id) || this.byId(id)!.upstream !== 'closed');
      const set = (patch: Record<string, SQLInputValue>, targets = family) => targets.forEach((id) => this.db.update('items', id, patch));
      const seen = { unread: 0, reply: 0, returned: 0 };

      switch (action) {
        case 'done':
          for (const id of family) if (this.byId(id)!.status !== 'done') this.db.update('items', id, { status: 'done', done_reason: 'manual', done_at: now, snooze_until: null, snooze_release: null, ...seen });
          break;
        case 'reopen':
          set({ status: 'open', done_reason: null, done_at: null, snooze_until: null, snooze_release: null }, live);
          break;
        case 'snooze': {
          if (typeof value === 'string') {
            if (!['github', 'fdroid', 'play'].includes(value)) throw new UserError('Unknown store');
            if (family.some((id) => !this.byId(id)!.project_id)) throw new UserError('Please choose a project first');
            set({ status: 'snoozed', snooze_until: null, snooze_release: value, done_reason: null, done_at: null, ...seen }, live);
            break;
          }
          const until = Number(value);
          if (!Number.isFinite(until) || until <= now) throw new UserError('Snooze needs a time in the future');
          set({ status: 'snoozed', snooze_until: until, snooze_release: null, done_reason: null, done_at: null, ...seen }, live);
          break;
        }
        case 'waiting':
          set({ status: 'waiting', snooze_until: null, snooze_release: null, done_reason: null, done_at: null, ...seen }, live);
          break;
        case 'priority': {
          const p = Number(value);
          if (![0, 1, 2, 3].includes(p)) throw new UserError('Unknown priority');
          set({ priority: p, unread: 0 });
          break;
        }
        case 'project': {
          const p = value === null ? null : Number(value);
          if (p !== null && !this.db.get('SELECT 1 FROM projects WHERE id = ?', p)) throw new UserError('Unknown project');
          // Issues and PRs belong to their repository.
          set({ project_id: p }, family.filter((id) => !this.byId(id)!.repo_id));
          break;
        }
        case 'bundle': {
          const leadId = ids.includes(Number(value)) ? Number(value) : ids[0]!;
          const lead = this.byId(leadId)!;
          if (family.length < 2) throw new UserError('Select at least two entries to bundle');
          if (family.some((id) => this.byId(id)!.source === 'todo')) throw new UserError('To-dos cannot be bundled');
          const rows = family.map((id) => this.byId(id)!);
          const previousLead = lead.parent_id;
          if (previousLead && !family.includes(previousLead)) throw new UserError('This entry already belongs to a bundle');
          for (const r of rows) {
            if (r.id === leadId) this.db.update('items', r.id, { parent_id: null, status: 'open', done_reason: null, done_at: null, snooze_until: null, snooze_release: null, priority: Math.max(...rows.map((x) => x.priority)) });
            else this.db.update('items', r.id, { parent_id: leadId, ...(r.upstream === 'closed' ? {} : { status: 'open', done_reason: null, done_at: null, snooze_until: null, snooze_release: null }) });
          }
          break;
        }
        case 'unbundle':
          for (const id of ids) {
            const i = this.byId(id);
            if (!i) continue;
            if (i.parent_id) this.db.update('items', id, { parent_id: null });
            else this.db.run('UPDATE items SET parent_id = NULL WHERE parent_id = ?', id);
          }
          break;
        case 'slot':
          if (value !== 'none' && !/^\d{10,}$/.test(String(value))) throw new UserError('Invalid request');
          set({ slot: String(value) });
          break;
        case 'sorted':
          set({ sorted: 1, unread: 0 });
          break;
        case 'read':
          set(seen);
          break;
        case 'unread':
          set({ unread: 1 }, ids);
          break;
        case 'delete': {
          const own = ids.filter((id) => ['manual', 'todo', 'mail'].includes(this.byId(id)?.source ?? ''));
          if (!own.length) throw new UserError('Entries from GitHub and Google Play cannot be deleted, only checked off');
          const tables = ['messages', 'attachments', 'mail_ids'] as const;
          const saved = own.map((id) => ({
            item: this.byId(id)!,
            children: this.db.all<{ id: number }>('SELECT id FROM items WHERE parent_id = ?', id).map((c) => c.id),
            rows: tables.map((t) => this.db.all(`SELECT * FROM ${t} WHERE item_id = ?`, id)),
          }));
          for (const id of own) {
            // Deleting the lead must not hide the others.
            this.db.run('UPDATE items SET parent_id = NULL WHERE parent_id = ?', id);
            this.db.run('DELETE FROM items WHERE id = ?', id);
            this.reindex(id);
          }
          restore = () => {
            for (const s of saved) this.db.insert('items', { ...(s.item as any), parent_id: null });
            for (const s of saved) {
              if (s.item.parent_id && this.byId(s.item.parent_id)) this.db.update('items', s.item.id, { parent_id: s.item.parent_id });
              s.children.forEach((c) => this.db.update('items', c, { parent_id: s.item.id }));
              s.rows.forEach((rows, n) => rows.forEach((r) => this.db.insert(tables[n]!, r as any)));
              this.reindex(s.item.id);
            }
          };
          break;
        }
      }
      this.touch();
      return { undo: this.remember(restore ?? taken()), count: ids.length };
    });
  }

  /** Files everything from these senders under "Bots", now and in the future. */
  mute(ids: number[], getBots: () => string[], setBots: (b: string[]) => void) {
    return this.db.tx(() => {
      const authors = [...new Set(ids.map((id) => this.senderOf(this.byId(id))).filter((a): a is string => !!a))];
      if (!authors.length) throw new UserError('This entry has no sender');
      const before = getBots();
      const affected = this.db.all<ItemRow>('SELECT * FROM items WHERE bot = 0').filter((i) => authors.includes(this.senderOf(i) ?? '')).map((i) => i.id);
      const taken = this.snapshot(affected);
      setBots([...new Set([...before, ...authors])]);
      affected.forEach((id) => this.db.update('items', id, { bot: 1 }));
      const restore = taken();
      this.touch();
      return { undo: this.remember(() => { restore(); setBots(before); }), count: affected.length };
    });
  }

  /** Applies changed lists of bots and own accounts to what is already here. */
  reclassify(field: 'bot' | 'mine', added: string[], removed: string[], keep: (name: string) => boolean) {
    const names = new Map([...removed.map((n) => [n.toLowerCase(), +keep(n)] as const), ...added.map((n) => [n.toLowerCase(), 1] as const)]);
    if (!names.size) return;
    this.db.tx(() => {
      for (const i of this.db.all<ItemRow>("SELECT * FROM items WHERE source IN ('issue','pr','mail')")) {
        const v = names.get(this.senderOf(i) ?? '');
        if (v !== undefined && !(field === 'mine' && JSON.parse(i.meta).forwarded)) this.db.update('items', i.id, { [field]: v });
      }
      for (const [name, v] of names) this.db.run(`UPDATE messages SET ${field} = ? WHERE lower(author) = ?`, v, name);
      this.touch();
    });
  }

  private senderOf(i: ItemRow | undefined) {
    if (!i) return null;
    if (i.source === 'mail') return (JSON.parse(i.meta).address as string | undefined)?.toLowerCase() ?? null;
    return i.source === 'issue' || i.source === 'pr' ? (i.author?.toLowerCase() ?? null) : null;
  }

  create(n: { source: 'manual' | 'todo'; title: string; body: string; projectId: number | null; priority: number; due: string | null; url: string | null; author: string | null }) {
    return this.db.tx(() => {
      const now = Date.now();
      const id = this.db.insert('items', {
        source: n.source, title: n.title, body: n.body, project_id: n.projectId, priority: n.priority, due: n.due, url: n.url, author: n.author,
        mine: +(n.source === 'todo'), unread: 0, sorted: 1, created_at: now, activity_at: now,
      });
      this.reindex(id);
      this.touch();
      return id;
    });
  }

  edit(id: number, patch: Record<string, SQLInputValue>) {
    return this.db.tx(() => {
      const taken = this.snapshot([id]);
      this.db.update('items', id, patch);
      this.reindex(id);
      this.touch();
      return this.remember(taken());
    });
  }

  /* ---------- Reading ---------- */

  list(q: { view: string; project?: string; source?: string; priority?: string; sort?: string; search?: string; limit?: number; security?: boolean }) {
    const where: string[] = [VISIBLE];
    const args: SQLInputValue[] = [];
    const searching = !!q.search?.trim();
    if (!searching) where.push('i.parent_id IS NULL');
    switch (q.view) {
      case 'sort': where.push(UNSORTED); break;
      case 'bots': where.push("i.bot = 1 AND i.status = 'open'"); break;
      case 'todos': where.push("i.source = 'todo' AND i.status != 'done'"); break;
      case 'todos-done': where.push("i.source = 'todo' AND i.status = 'done'"); break;
      case 'all': break;
      case 'waiting': case 'snoozed': case 'done': where.push(`i.bot = 0 AND i.source != 'todo' AND i.status = '${q.view}'`); break;
      default: where.push("i.bot = 0 AND i.source != 'todo' AND i.status = 'open'");
    }
    if (q.security === false) where.push("i.source != 'security'");
    if (q.project === 'none') where.push('i.project_id IS NULL');
    else if (q.project) { where.push('i.project_id = ?'); args.push(Number(q.project)); }
    if (q.source) { where.push('i.source = ?'); args.push(q.source); }
    if (q.priority) { where.push('i.priority = ?'); args.push(Number(q.priority)); }
    for (const term of (q.search ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 8)) {
      if ([...term].length >= 3) {
        where.push('i.id IN (SELECT rowid FROM search WHERE search MATCH ?)');
        args.push(`"${term.replaceAll('"', '""')}"`);
      } else {
        where.push("(i.title LIKE ? ESCAPE '\\' OR i.number = ?)");
        args.push(`%${term.replace(/[\\%_]/g, '\\$&')}%`, Number(term.replace('#', '')) || -1);
      }
    }
    const sorts: Record<string, string> = {
      smart: `${REPLY} DESC, ${PRIO_ORDER}, i.activity_at DESC`,
      priority: `${PRIO_ORDER}, i.activity_at DESC`,
      newest: 'i.activity_at DESC',
      oldest: 'i.created_at ASC',
      due: `i.due IS NULL, i.due, ${PRIO_ORDER}, i.created_at`,
      done: 'i.done_at DESC',
      snooze: 'i.snooze_until IS NULL, i.snooze_until ASC',
    };
    const auto = q.view.startsWith('todos') ? 'due' : q.view === 'snoozed' ? 'snooze' : q.view === 'sort' ? 'newest' : 'smart';
    const order = q.view.endsWith('done') ? sorts.done : Object.hasOwn(sorts, q.sort ?? '') && q.sort !== 'smart' ? sorts[q.sort!] : searching ? sorts.newest : sorts[auto];
    const limit = Math.min(1000, Math.max(1, q.limit || 100));
    const total = this.db.get<{ n: number }>(`SELECT count(*) n FROM items i WHERE ${where.join(' AND ')}`, ...args)!.n;
    const rows = this.db.all<ItemRow & { children: number }>(
      `SELECT i.*, ${REPLY} reply, (SELECT count(*) FROM items c WHERE c.parent_id = i.id) children FROM items i WHERE ${where.join(' AND ')} ORDER BY ${order}, i.id DESC LIMIT ?`, ...args, limit);
    return { total, items: rows.map((r) => this.brief(r)) };
  }

  brief(r: ItemRow & { children?: number }) {
    const { body, html, meta, notes, ext_id, ...rest } = r;
    return { ...rest, excerpt: excerpt(body), hasNotes: !!notes, meta: JSON.parse(meta) };
  }

  counts() {
    const per = this.db.all<{ project_id: number | null; n: number }>(
      `SELECT i.project_id, count(*) n FROM items i WHERE ${VISIBLE} AND i.parent_id IS NULL AND i.bot = 0 AND i.source != 'todo' AND i.status = 'open' GROUP BY i.project_id`);
    const one = (w: string, ...a: SQLInputValue[]) => this.db.get<{ n: number }>(`SELECT count(*) n FROM items i WHERE ${VISIBLE} AND i.parent_id IS NULL AND ${w}`, ...a)!.n;
    return {
      open: per.reduce((s, p) => s + p.n, 0),
      projects: Object.fromEntries(per.map((p) => [p.project_id ?? 'none', p.n])),
      sort: one(UNSORTED),
      bots: one("i.bot = 1 AND i.status = 'open'"),
      waiting: one("i.bot = 0 AND i.source != 'todo' AND i.status = 'waiting'"),
      snoozed: one("i.bot = 0 AND i.source != 'todo' AND i.status = 'snoozed'"),
      todos: one("i.source = 'todo' AND i.status != 'done'"),
      todoProjects: Object.fromEntries(this.db.all<{ p: number | null; n: number }>(`SELECT i.project_id p, count(*) n FROM items i WHERE ${VISIBLE} AND i.source = 'todo' AND i.status != 'done' GROUP BY 1`).map((r) => [r.p ?? 'none', r.n])),
    };
  }

  /** Everything on "Today" that is made of entries. `soon` is the end of tomorrow. */
  today(day: string, until = { day, soon: 0 }, attention = false) {
    const q = (where: string, order: string, limit: number, ...a: SQLInputValue[]) =>
      this.db.all<ItemRow>(`SELECT i.*, ${REPLY} reply, (SELECT count(*) FROM items c WHERE c.parent_id = i.id) children FROM items i WHERE ${VISIBLE} AND i.parent_id IS NULL AND i.status = 'open' AND ${where} ORDER BY ${order} LIMIT ?`, ...a, limit);
    const due = q("i.source = 'todo' AND ((i.due IS NOT NULL AND i.due <= ?) OR i.returned = 1)", `i.due IS NULL, i.due, ${PRIO_ORDER}`, 50, day);
    const replies = q(`i.source != 'todo' AND ${REPLY}`, `${PRIO_ORDER}, i.activity_at DESC`, 20);
    // Bad reviews nobody has answered, and everything confidential.
    const urgent = "(i.source = 'security' OR (i.source = 'review' AND json_extract(i.meta, '$.stars') <= 2 AND i.last_by != 'me'))";
    const care = attention ? q(`i.bot = 0 AND NOT ${REPLY} AND ${urgent}`, `i.source = 'security' DESC, ${PRIO_ORDER}, i.activity_at DESC`, 6) : [];
    const cared = care.map((i) => i.id);
    // Things where the maintainer already had the last word sink to the bottom.
    const top = q(`i.source != 'todo' AND i.bot = 0 AND NOT ${REPLY} AND i.id NOT IN (${cared.join(',') || 0})`,
      `i.returned DESC, ${PRIO_ORDER}, (i.last_by = 'me' AND i.mine = 0), (i.source = 'review' AND json_extract(i.meta, '$.stars') <= 2) DESC, i.unread DESC, i.activity_at DESC`, 8);
    const rest = (where: string, order: string, limit: number, ...a: SQLInputValue[]) =>
      this.db.all<ItemRow>(`SELECT i.*, ${REPLY} reply, (SELECT count(*) FROM items c WHERE c.parent_id = i.id) children FROM items i WHERE ${VISIBLE} AND i.parent_id IS NULL AND ${where} ORDER BY ${order} LIMIT ?`, ...a, limit);
    const soon = [
      ...rest("i.status = 'snoozed' AND i.snooze_until <= ?", 'i.snooze_until', 10, until.soon),
      ...rest("i.source = 'todo' AND i.status = 'open' AND i.returned = 0 AND i.due > ? AND i.due <= ?", `i.due, ${PRIO_ORDER}`, 10, day, until.day),
    ];
    const waiting = rest("i.status = 'waiting' AND i.activity_at < ?", 'i.activity_at', 10, Date.now() - 14 * 86_400_000);
    const b = (r: ItemRow[]) => r.map((x) => this.brief(x));
    return { attention: b(care), due: b(due), replies: b(replies), top: b(top), soon: b(soon), waiting: b(waiting) };
  }
}
