import { mkdirSync, readdirSync, renameSync, statSync, unlinkSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { config, dataPath } from './config.ts';
import { type Context, dayOf } from './context.ts';
import { randomToken } from './crypto.ts';
import type { Settings } from './settings.ts';
import { syncGitHub } from './sources/github.ts';
import { syncFdroid } from './sources/fdroid.ts';
import { syncPlay } from './sources/play.ts';
import { syncCloudflare } from './sources/cloudflare.ts';
import { syncImap } from './sources/imap.ts';
import { PartialError } from './sources/http.ts';

export const SOURCES = ['github', 'fdroid', 'play', 'cloudflare', 'imap'] as const;
export type SourceName = (typeof SOURCES)[number];
const runners: Record<SourceName, (c: Context) => Promise<void>> = { github: syncGitHub, fdroid: syncFdroid, play: syncPlay, cloudflare: syncCloudflare, imap: syncImap };

/** Runs each source on its own schedule. A failing source never stops the others. */
export class Scheduler {
  private running = new Map<SourceName, Promise<void>>();
  private next = new Map<SourceName, number>();
  private timer?: NodeJS.Timeout;
  constructor(private ctx: Context) {}

  ready(name: SourceName) {
    const s = this.ctx.settings;
    switch (name) {
      case 'github': { const c = s.get('github'); return c.enabled && !!c.token; }
      case 'fdroid': return s.get('fdroid').enabled && this.ctx.projects.all().some((p) => p.fdroid_id && !p.hidden);
      case 'play': { const c = s.get('play'); return c.enabled && !!c.serviceAccount && this.ctx.projects.all().some((p) => p.play_id && !p.hidden); }
      case 'cloudflare': { const c = s.get('cloudflare'); return c.enabled && !!c.url && !!c.secret; }
      case 'imap': { const c = s.get('imap'); return c.enabled && !!c.host && !!c.user && !!c.password; }
    }
  }
  isRunning(name: SourceName) {
    return this.running.has(name);
  }

  start() {
    if (config.demo) return;
    const tick = () => void this.tick().catch((e) => console.error('[scheduler]', e));
    this.timer = setInterval(tick, 15_000);
    tick();
  }
  async stop() {
    clearInterval(this.timer);
    await Promise.race([Promise.allSettled(this.running.values()), new Promise((r) => setTimeout(r, 5000))]);
  }

  private async tick() {
    const now = Date.now();
    this.ctx.items.wakeSnoozed(now);
    this.housekeeping(now);
    for (const name of SOURCES) if (this.ready(name) && now >= (this.next.get(name) ?? 0)) void this.run(name);
    this.ctx.notifier.digestIfDue(now);
    await this.ctx.notifier.flush();
  }

  run(name: SourceName): Promise<void> {
    const active = this.running.get(name);
    if (active) return active;
    const job = this.execute(name).finally(() => this.running.delete(name));
    this.running.set(name, job);
    return job;
  }
  /** Used after settings changed and by the refresh button. */
  kick(names: readonly SourceName[] = SOURCES) {
    if (config.demo) return;
    for (const n of names) if (this.ready(n)) void this.run(n);
  }

  private async execute(name: SourceName) {
    const { db, settings, notifier, items } = this.ctx;
    const started = Date.now();
    const interval = (settings.get(name) as Settings['github']).interval * 60_000;
    const before = db.get<{ failures: number }>('SELECT failures FROM module_status WHERE module = ?', name)?.failures ?? 0;
    const save = (error: string | null, failures: number, ok = !error) =>
      db.run(
        `INSERT INTO module_status (module, last_run, last_ok, error, failures) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (module) DO UPDATE SET last_run = excluded.last_run, last_ok = coalesce(excluded.last_ok, last_ok), error = excluded.error, failures = excluded.failures`,
        name, started, ok ? Date.now() : null, error, failures);
    try {
      await runners[name](this.ctx);
      save(null, 0);
      this.next.set(name, started + interval);
    } catch (e: any) {
      const message = e?.message ?? String(e);
      console.error(`[${name}] ${message}`);
      const partial = e instanceof PartialError;
      save(message, before + 1, partial);
      this.next.set(name, partial ? started + interval : Math.max(e?.retryAt ?? 0, started + Math.min(6 * 3_600_000, interval * 2 ** Math.min(before, 6))));
      // One hiccup is normal, the third failure in a row is worth a message.
      if (before + 1 === 3) notifier.broken(name, message);
    }
    items.touch();
    await notifier.flush();
  }

  private lastDay = '';
  private housekeeping(now: number) {
    const day = dayOf(now);
    if (day === this.lastDay) return;
    this.lastDay = day;
    this.ctx.db.run('DELETE FROM sessions WHERE expires_at < ?', now);
    try {
      for (const f of readdirSync(config.dataDir)) if (/^download-[\w-]+\.sqlite$/.test(f) && Date.now() - statSync(dataPath(f)).mtimeMs > 3_600_000) unlinkSync(dataPath(f));
      backup(this.ctx, day);
    } catch (e) {
      console.error('[backup]', e);
    }
  }
}

/** A copy for downloading. It is written next to the data, because /tmp is usually memory. */
export function backupForDownload(ctx: Context) {
  const file = dataPath(`download-${randomToken(8)}.sqlite`);
  ctx.db.run('VACUUM INTO ?', file);
  return file;
}

/** A consistent copy of the database, one per day, the last seven are kept. */
function backup(ctx: Context, day: string) {
  const dir = dataPath('backups');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${day}.sqlite`);
  if (!existsSync(file)) {
    const tmp = `${file}.tmp`;
    if (existsSync(tmp)) unlinkSync(tmp);
    ctx.db.run('VACUUM INTO ?', tmp);
    renameSync(tmp, file);
  }
  for (const f of readdirSync(dir).filter((f) => /^\d{4}-\d\d-\d\d\.sqlite$/.test(f)).sort().slice(0, -7)) unlinkSync(join(dir, f));
}
