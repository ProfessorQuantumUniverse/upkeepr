import type { Db } from './db.ts';
import { config } from './config.ts';
import type { Happening, Items } from './items.ts';
import type { Project } from './projects.ts';
import type { NotifyKind, Settings, SettingsStore } from './settings.ts';
import { dayOf } from './context.ts';
import { excerpt } from './text.ts';
import { request, SourceError } from './sources/http.ts';
import brand from '../../brand/brand.json' with { type: 'json' };

const words = {
  en: {
    issue: 'New issue', pr: 'New pull request', mail: 'New mail', review: 'Review', security: 'Private security report', crash: 'New crash', secret: 'Details are only shown in the dashboard.', reply: 'New reply', commits: 'pushed new commits', edit: 'changed the review',
    release: (v: string, s: string) => `${v} is now on ${s}`, error: 'Source not working', many: (n: number) => `${n} new things`, more: (n: number) => `and ${n} more`,
    digest: 'Your day', open: 'open', replies: 'new replies', due: 'to-dos due', waiting: 'waiting for an answer', clear: 'Nothing waiting for you. Enjoy the day!', test: 'It works. Notifications will arrive here.',
  },
  de: {
    issue: 'Neues Issue', pr: 'Neuer Pull Request', mail: 'Neue Mail', review: 'Rezension', security: 'Private Sicherheitsmeldung', crash: 'Neuer Absturz', secret: 'Details stehen nur im Dashboard.', reply: 'Neue Antwort', commits: 'hat neue Commits gepusht', edit: 'hat die Rezension geändert',
    release: (v: string, s: string) => `${v} ist jetzt auf ${s}`, error: 'Quelle funktioniert nicht', many: (n: number) => `${n} Neuigkeiten`, more: (n: number) => `und ${n} weitere`,
    digest: 'Dein Tag', open: 'offen', replies: 'neue Antworten', due: 'fällige To-dos', waiting: 'warten auf Antwort', clear: 'Nichts wartet auf dich. Genieß den Tag!', test: 'Es klappt. Benachrichtigungen kommen hier an.',
  },
};

interface Message { title: string; body: string; click?: string | null; priority?: number }

export async function sendNtfy(cfg: Settings['ntfy'], m: Message) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (cfg.auth === 'token') headers.Authorization = `Bearer ${cfg.secret}`;
  if (cfg.auth === 'basic') headers.Authorization = `Basic ${Buffer.from(`${cfg.user}:${cfg.secret}`).toString('base64')}`;
  const res = await request(cfg.url.replace(/\/+$/, '') + '/', {
    method: 'POST', headers, body: JSON.stringify({ topic: cfg.topic, title: m.title, message: m.body, priority: m.priority ?? 3, ...(m.click ? { click: m.click } : {}) }),
  }, 15_000);
  await res.body?.cancel();
  if (!res.ok) throw new SourceError(res.status === 401 || res.status === 403 ? 'ntfy rejected the login for this topic' : `ntfy answered with ${res.status}`, res.status);
}

export class Notifier {
  private sending = false;
  constructor(private db: Db, private settings: SettingsStore, private items: () => Items) {}

  private get w() {
    return words[this.settings.get('general').language] ?? words.en;
  }
  get testMessage(): Message {
    return { title: brand.name, body: this.w.test };
  }

  private queue(kind: NotifyKind | 'digest', m: Message) {
    const cfg = this.settings.get('ntfy');
    if (!cfg.enabled || config.demo || (kind !== 'digest' && !cfg.kinds[kind])) return;
    const now = Date.now();
    this.db.insert('outbox', { kind, title: m.title, body: m.body, click: m.click ?? null, priority: m.priority ?? 3, next_try: now, created_at: now });
  }

  private project(id: number | null) {
    return (id && this.db.get<{ name: string }>('SELECT name FROM projects WHERE id = ?', id)?.name) || '';
  }

  happened({ type, item, message }: Happening) {
    if (item.project_id && this.db.get('SELECT 1 FROM projects WHERE id = ? AND hidden = 1', item.project_id)) return;
    const click = config.publicUrl ? `${config.publicUrl}/#/inbox/${item.id}` : item.url;
    const p = this.project(item.project_id);
    const meta = JSON.parse(item.meta);
    if (item.source === 'security') {
      // Confidential, and ntfy may be a public server.
      this.queue(type === 'reply' ? 'reply' : 'security', { title: [p, type === 'reply' ? this.w.reply : this.w.security].filter(Boolean).join(' · '), body: this.w.secret, click, priority: 4 });
      return;
    }
    if (type === 'reply' && message) {
      const what = message.kind === 'commits' ? `${message.author} ${this.w.commits}` : message.kind === 'edit' ? `${message.author ?? ''} ${this.w.edit}: ${excerpt(message.body)}` : `${message.author ?? ''}: ${excerpt(message.body)}`;
      this.queue('reply', { title: [p, this.w.reply].filter(Boolean).join(' · '), body: `${item.title}\n${what.trim()}`, click });
      return;
    }
    if (item.source === 'manual' || item.source === 'todo') return;
    if (item.source === 'review' && meta.stars > this.settings.get('ntfy').badStars) return;
    const label = item.source === 'review' ? `${'★'.repeat(meta.stars)}${'☆'.repeat(5 - meta.stars)}` : this.w[item.source];
    this.queue(item.source, { title: [p, label].filter(Boolean).join(' · '), body: item.source === 'review' ? excerpt(item.body, 400) : `${item.title}\n${item.author ?? ''}`.trim(), click });
  }

  release(p: Project, store: 'fdroid' | 'play', version: string, url: string) {
    this.queue('release', { title: p.name, body: this.w.release(version, store === 'fdroid' ? 'F-Droid' : 'Google Play'), click: url });
  }

  broken(module: string, error: string) {
    this.queue('error', { title: `${this.w.error}: ${module}`, body: error, click: config.publicUrl ? `${config.publicUrl}/#/settings` : null });
  }

  /** Once a day at the configured time. Catches up if the server was off, but only on the same day. */
  digestIfDue(now = Date.now()) {
    const cfg = this.settings.get('ntfy');
    if (!cfg.enabled || !cfg.digest) return;
    const tz = this.settings.get('general').timezone || process.env.TZ || undefined;
    const day = dayOf(now, tz);
    let time: string;
    try {
      time = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit' }).format(now);
    } catch {
      time = new Date(now).toISOString().slice(11, 16);
    }
    const last = this.settings.getKv('digest.last');
    if (time < cfg.digestTime || last === day) return;
    this.settings.putKv('digest.last', day);
    // Switched on later in the day: start tomorrow instead of sending the morning summary in the afternoon.
    if (!last && time > cfg.digestTime) return;
    const c = this.items().counts();
    const t = this.items().today(day);
    const parts = [[c.open, this.w.open], [t.replies.length, this.w.replies], [t.due.length, this.w.due], [c.waiting, this.w.waiting]].filter(([n]) => n).map(([n, l]) => `${n} ${l}`);
    const list = [...t.due, ...t.replies, ...t.top].slice(0, 5).map((i) => `• ${[this.project(i.project_id), i.source === 'security' ? this.w.security : i.title].filter(Boolean).join(': ')}`);
    this.queue('digest', { title: `${brand.name} · ${this.w.digest}`, body: parts.length ? [parts.join(', '), '', ...list].join('\n') : this.w.clear, click: config.publicUrl || null });
  }

  /** Sends what is queued. Many messages at once are combined into one. */
  async flush() {
    if (this.sending) return;
    this.sending = true;
    try {
      const cfg = this.settings.get('ntfy');
      const due = this.db.all<any>('SELECT * FROM outbox WHERE next_try <= ? ORDER BY id', Date.now());
      if (!due.length) return;
      if (!cfg.enabled) {
        this.db.run('DELETE FROM outbox');
        return;
      }
      const single = due.filter((m) => m.kind === 'digest' || m.kind === 'error');
      const rest = due.filter((m) => !single.includes(m));
      const batches: { ids: number[]; m: Message; tries: number }[] = single.map((m) => ({ ids: [m.id], m, tries: m.tries }));
      if (rest.length > 5) {
        const lines = rest.slice(0, 6).map((m) => `• ${m.title}: ${m.body.split('\n')[0]}`);
        if (rest.length > 6) lines.push(this.w.more(rest.length - 6));
        batches.push({ ids: rest.map((m) => m.id), m: { title: this.w.many(rest.length), body: lines.join('\n'), click: config.publicUrl || null }, tries: Math.max(...rest.map((m) => m.tries)) });
      } else for (const m of rest) batches.push({ ids: [m.id], m, tries: m.tries });
      for (const b of batches) {
        const marks = b.ids.map(() => '?').join(',');
        try {
          await sendNtfy(cfg, b.m);
          this.db.run(`DELETE FROM outbox WHERE id IN (${marks})`, ...b.ids);
          this.status(null);
        } catch (e: any) {
          this.status(e.message);
          // After about a day the message is no longer news.
          if (b.tries >= 12) this.db.run(`DELETE FROM outbox WHERE id IN (${marks})`, ...b.ids);
          else this.db.run(`UPDATE outbox SET tries = ?, next_try = ? WHERE id IN (${marks})`, b.tries + 1, Date.now() + Math.min(4 * 3_600_000, 60_000 * 2 ** b.tries), ...b.ids);
        }
      }
    } finally {
      this.sending = false;
    }
  }

  private status(error: string | null) {
    const now = Date.now();
    this.db.run(
      `INSERT INTO module_status (module, last_run, last_ok, error, failures) VALUES ('ntfy', ?, ?, ?, ?)
       ON CONFLICT (module) DO UPDATE SET last_run = excluded.last_run, last_ok = coalesce(excluded.last_ok, last_ok), error = excluded.error, failures = CASE WHEN excluded.error IS NULL THEN 0 ELSE failures + 1 END`,
      now, error ? null : now, error, error ? 1 : 0);
  }
}
