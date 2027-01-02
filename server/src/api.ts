import { createReadStream, statSync, unlink } from 'node:fs';
import { Readable } from 'node:stream';
import { type Context as C, Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { getConnInfo } from '@hono/node-server/conninfo';
import { bodyLimit } from 'hono/body-limit';
import { Auth, TooMany } from './auth.ts';
import { config } from './config.ts';
import { type Context, dayOf, isBotLogin } from './context.ts';
import { ACTIONS, type Action, type ItemRow, UserError } from './items.ts';
import { sendNtfy } from './notify.ts';
import { releaseOverview } from './releases.ts';
import { backupForDownload, type Scheduler, SOURCES, type SourceName } from './scheduler.ts';
import { BLOCKS, isModule } from './settings.ts';
import { call } from './sources/cloudflare.ts';
import { newMcpToken } from './mcp.ts';
import { resetThrottle, testGitHub } from './sources/github.ts';
import { request, SourceError } from './sources/http.ts';
import { testImap } from './sources/imap.ts';
import { Play } from './sources/play.ts';
import { stats } from './stats.ts';
import { today } from './today.ts';
import { bucketOf, markReleased, setSchedule, slotFor, windowOf, windows } from './windows.ts';
import { escapeHtml, renderMarkdown } from './text.ts';

const COOKIE = 'session';
type Env = { Variables: { user: { id: number; name: string } } };

const str = (v: unknown, max: number, name = 'text') => {
  if (typeof v !== 'string') throw new UserError(`"${name}" must be text`);
  if (v.length > max) throw new UserError(`"${name}" is too long`);
  return v;
};
const optional = (v: unknown, max: number, name?: string) => (v === null || v === undefined || v === '' ? null : str(v, max, name).trim() || null);
const list = (v: unknown, name: string) => {
  if (!Array.isArray(v) || v.length > 200) throw new UserError(`"${name}" must be a list`);
  return [...new Set(v.map((x) => str(x, 200, name).trim()).filter(Boolean))];
};
const webUrl = (v: unknown) => {
  const u = optional(v, 2000, 'url');
  if (u && !(URL.canParse(u) && /^https?:$/.test(new URL(u).protocol))) throw new UserError('Please enter an address starting with http:// or https://');
  return u;
};
const due = (v: unknown) => {
  const d = optional(v, 10, 'due');
  if (d && (!/^\d{4}-\d\d-\d\d$/.test(d) || Number.isNaN(Date.parse(d)))) throw new UserError('Unknown date');
  return d;
};
const validZone = (timeZone: string) => {
  try {
    new Intl.DateTimeFormat('en', { timeZone });
    return true;
  } catch {
    return false;
  }
};
const json = async (c: C) => {
  const b = await c.req.json().catch(() => null);
  if (!b || typeof b !== 'object') throw new UserError('Invalid request');
  return b as Record<string, any>;
};

export function createApi(ctx: Context, auth: Auth, scheduler: Scheduler) {
  const { db, items, projects, settings } = ctx;
  const api = new Hono<Env>();
  const secure = (c: C) => config.publicUrl.startsWith('https:') || (config.trustProxy && c.req.header('x-forwarded-proto')?.split(',')[0]?.trim() === 'https');
  // Only the last address was added by the own proxy. Everything before it, and X-Real-IP, can be made up.
  const ip = (c: C) => (config.trustProxy && c.req.header('x-forwarded-for')?.split(',').at(-1)?.trim()) || (c.env ? getConnInfo(c).remote.address : '') || '?';
  const remember = (c: C, token: string) => setCookie(c, COOKIE, token, { httpOnly: true, sameSite: 'Lax', secure: secure(c), path: '/', maxAge: 30 * 86_400 });
  const project = (v: unknown) => {
    if (v === null || v === undefined || v === '') return null;
    if (!db.get('SELECT 1 FROM projects WHERE id = ?', Number(v))) throw new UserError('Unknown project');
    return Number(v);
  };

  api.onError((e, c) => {
    if (e instanceof TooMany) return c.json({ error: 'too-many', seconds: e.seconds }, 429);
    if (e instanceof UserError || e instanceof SourceError) return c.json({ error: e.message }, 400);
    console.error(e);
    return c.json({ error: 'server' }, 500);
  });
  api.notFound((c) => c.json({ error: 'not-found' }, 404));

  api.use(bodyLimit({ maxSize: 2 * 1024 * 1024 }));
  api.use(async (c, next) => {
    c.header('Cache-Control', 'no-store');
    if (!auth.knownHost(c.req.header('host'))) return c.json({ error: 'host' }, 403);
    // Other websites cannot set this header without a CORS permission, which is never given.
    if (c.req.method !== 'GET' && c.req.header('x-requested-with') !== 'app') return c.json({ error: 'csrf' }, 403);
    await next();
  });

  api.get('/boot', (c) => c.json({ setup: auth.needsSetup(), demo: config.demo, login: config.login && !config.demo, user: config.demo ? 'demo' : !config.login ? 'me' : (auth.check(getCookie(c, COOKIE))?.name ?? null), language: settings.get('general').language }));
  api.get('/health', (c) => c.json({ ok: !!db.get('SELECT 1') }));
  api.post('/setup', async (c) => {
    const b = await json(c);
    const name = str(b.name, 60, 'name').trim();
    if (!name) throw new UserError('Please choose a name');
    const token = await auth.setup(str(b.code, 200), name, str(b.password, 500), ip(c));
    if (b.language === 'de' || b.language === 'en') settings.set('general', { language: b.language });
    if (typeof b.timezone === 'string' && validZone(b.timezone)) settings.set('general', { timezone: b.timezone });
    remember(c, token);
    return c.json({ ok: true });
  });
  api.post('/login', async (c) => {
    const b = await json(c);
    remember(c, await auth.login(str(b.name, 200), str(b.password, 500), ip(c)));
    return c.json({ ok: true });
  });

  api.use(async (c, next) => {
    if (config.demo) {
      c.set('user', { id: 0, name: 'demo' });
      return next();
    }
    if (!config.login) {
      c.set('user', { id: 0, name: 'me' });
      return next();
    }
    const token = getCookie(c, COOKIE);
    const user = auth.check(token);
    if (!user) return c.json({ error: 'login' }, 401);
    if (user.renew) remember(c, token!);
    c.set('user', user);
    await next();
  });

  api.post('/logout', (c) => {
    auth.logout(getCookie(c, COOKIE));
    deleteCookie(c, COOKIE, { path: '/' });
    return c.json({ ok: true });
  });
  api.post('/password', async (c) => {
    if (config.demo || !config.login) throw new UserError('demo');
    const b = await json(c);
    remember(c, await auth.changePassword(c.get('user').id, str(b.old, 500), str(b.next, 500), ip(c)));
    return c.json({ ok: true });
  });

  /* ---------- Overview ---------- */

  const modules = () => {
    const rows = new Map(db.all<any>('SELECT * FROM module_status').map((r) => [r.module, r]));
    const out: Record<string, unknown> = {};
    for (const m of [...SOURCES, 'ntfy'] as const) {
      const on = config.demo ? m !== 'cloudflare' && m !== 'ntfy' : m === 'ntfy' ? settings.get('ntfy').enabled && !!settings.get('ntfy').topic : scheduler.ready(m);
      const r = rows.get(m);
      out[m] = { on, running: m !== 'ntfy' && scheduler.isRunning(m), lastOk: r?.last_ok ?? null, error: on ? (r?.error ?? null) : null };
    }
    return out;
  };
  const publicProjects = () => {
    const repos = projects.repos();
    return projects.all().map((p) => ({
      ...p, hidden: !!p.hidden, aliases: JSON.parse(p.aliases), release_window: p.release_window ? JSON.parse(p.release_window) : null,
      repos: repos.filter((r) => r.project_id === p.id).map((r) => ({ id: r.id, name: r.full_name, private: !!r.private, archived: !!r.archived, fork: !!r.fork, gone: !!r.gone, error: r.last_error })),
    }));
  };
  api.get('/revision', (c) => c.json({ revision: items.revision }));
  api.get('/state', (c) => c.json({
    revision: items.revision, counts: items.counts(), projects: publicProjects(), modules: modules(), githubLogin: settings.getKv('github.login') ?? null,
    templates: db.all('SELECT id, title, body FROM templates ORDER BY sort, id'), dashboards: settings.get('dashboards').list, publicUrl: config.publicUrl,
    gmail: settings.get('general').myAddresses.find((a) => /@(gmail|googlemail)\.com$/i.test(a)) ?? null,
  }));
  const zone = (c: C) => c.req.query('tz') || settings.get('general').timezone || undefined;
  api.get('/today', (c) => c.json(today(ctx, zone(c))));
  api.get('/releases', (c) => c.json(releaseOverview(ctx)));
  api.get('/windows', (c) => c.json(windows(ctx)));
  api.post('/windows/:project/released', (c) => c.json({ undo: markReleased(ctx, Number(c.req.param('project'))) }));
  api.get('/stats', (c) => c.json(stats(ctx, Math.min(1095, Math.max(7, Number(c.req.query('days')) || 90)))));
  api.post('/sync', (c) => {
    resetThrottle();
    scheduler.kick();
    return c.json({ modules: modules() });
  });

  /* ---------- Entries ---------- */

  api.get('/items', (c) => {
    const q = c.req.query();
    return c.json(items.list({ view: q.view ?? 'open', project: q.project, source: q.source, priority: q.priority, sort: q.sort, search: q.q?.slice(0, 200), limit: Number(q.limit) || 100 }));
  });
  const markdown = (i: { source: string }) => i.source === 'issue' || i.source === 'pr' || i.source === 'manual' || i.source === 'todo' || i.source === 'security';
  const detail = (id: number) => {
    const i = items.byId(id);
    if (!i) return null;
    const files = db.all<any>('SELECT id, message_id, name, mime, size, data IS NOT NULL stored FROM attachments WHERE item_id = ?', id);
    const thread = db.all<any>('SELECT id, kind, author, mine, bot, body, html, url, created_at FROM messages WHERE item_id = ? ORDER BY created_at, id', id);
    const md = markdown(i);
    const brief = items.brief(i);
    // Mails from before this was remembered. What was forwarded does not name its original there.
    if (i.source === 'mail' && brief.meta.messageId === undefined && !brief.meta.forwarded) {
      const last = db.get<{ ext_id: string }>("SELECT ext_id FROM messages WHERE item_id = ? AND kind = 'mail' AND mine = 0 ORDER BY created_at DESC LIMIT 1", id)?.ext_id ?? i.ext_id;
      if (last?.startsWith('<')) brief.meta.messageId = last;
    }
    return {
      ...brief, notes: i.notes, body: i.body, rendered: md ? renderMarkdown(i.body) : i.source === 'crash' && i.body ? `<pre>${escapeHtml(i.body)}</pre>` : null, html: i.html,
      attachments: files.filter((f) => !f.message_id),
      messages: thread.map((m) => ({ ...m, rendered: md ? renderMarkdown(m.body) : null, attachments: files.filter((f) => f.message_id === m.id) })),
    };
  };
  api.get('/items/:id', (c) => {
    const id = Number(c.req.param('id'));
    const d = detail(id);
    if (!d) return c.json({ error: 'not-found' }, 404);
    const bundle = db.all<ItemRow>('SELECT * FROM items WHERE parent_id = ? ORDER BY created_at', id).map((r) => items.brief(r));
    const parent = d.parent_id ? items.byId(d.parent_id) : null;
    const w = d.parent_id ? null : windowOf(ctx, d.project_id);
    const plan = w && { bucket: bucketOf(items.byId(id)!, w), release: w.release, next: w.next.release };
    return c.json({ ...d, plan, reply: +(!!d.reply || bundle.some((b) => b.reply)), bundle, parent: parent ? items.brief(parent) : null });
  });
  api.post('/items', async (c) => {
    const b = await json(c);
    const title = str(b.title, 500, 'title').trim();
    if (!title) throw new UserError('Please enter a title');
    const priority = [0, 1, 2, 3].includes(b.priority) ? b.priority : 0;
    const id = items.create({ source: b.source === 'manual' ? 'manual' : 'todo', title, body: optional(b.body, 50_000, 'body') ?? '', projectId: project(b.project_id), priority, due: due(b.due), url: webUrl(b.url), author: optional(b.author, 200, 'author') });
    return c.json({ id });
  });
  api.patch('/items/:id', async (c) => {
    const i = items.byId(Number(c.req.param('id')));
    if (!i) return c.json({ error: 'not-found' }, 404);
    const b = await json(c);
    const patch: Record<string, any> = {};
    if ('notes' in b) patch.notes = str(b.notes, 50_000, 'notes');
    if (i.source === 'manual' || i.source === 'todo') {
      if ('title' in b) {
        patch.title = str(b.title, 500, 'title').trim();
        if (!patch.title) throw new UserError('Please enter a title');
      }
      if ('body' in b) patch.body = str(b.body ?? '', 50_000, 'body');
      if ('due' in b) patch.due = due(b.due);
      if ('url' in b) patch.url = webUrl(b.url);
    }
    return c.json({ undo: Object.keys(patch).length ? items.edit(i.id, patch) : null });
  });
  api.post('/actions', async (c) => {
    const b = await json(c);
    const ids = Array.isArray(b.ids) ? b.ids.map(Number).filter(Number.isInteger).slice(0, 1000) : [];
    if (!ids.length) throw new UserError('Nothing selected');
    if (b.action === 'mute') return c.json(items.mute(ids, () => settings.get('general').bots, (bots) => settings.set('general', { bots })));
    if (!ACTIONS.includes(b.action)) throw new UserError('Unknown action');
    return c.json(items.act(ids, b.action as Action, b.action === 'slot' ? slotFor(ctx, ids, b.value) : b.value));
  });
  api.post('/undo/:id', (c) => c.json({ ok: items.undo(c.req.param('id')) }));
  api.get('/attachments/:id', (c) => {
    const a = db.get<{ name: string; mime: string; data: Uint8Array | null }>('SELECT name, mime, data FROM attachments WHERE id = ?', Number(c.req.param('id')));
    if (!a?.data) return c.json({ error: 'not-found' }, 404);
    // Only plain pictures are shown, everything else is a download. SVG can contain scripts.
    const picture = /^image\/(png|jpe?g|gif|webp)$/.test(a.mime);
    return c.body(a.data as Uint8Array<ArrayBuffer>, 200, {
      'Content-Type': picture ? a.mime : 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox",
      'Content-Disposition': `${picture ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(a.name)}`,
    });
  });

  /* ---------- Projects and templates ---------- */

  api.post('/projects', async (c) => {
    const name = str((await json(c)).name, 100, 'name').trim();
    if (!name) throw new UserError('Please enter a name');
    const id = projects.create(name);
    items.touch();
    return c.json({ id });
  });
  api.patch('/projects/:id', async (c) => {
    const id = Number(c.req.param('id'));
    const p = projects.all().find((x) => x.id === id);
    if (!p) return c.json({ error: 'not-found' }, 404);
    const b = await json(c);
    const patch: Record<string, any> = {};
    if ('name' in b && !(patch.name = str(b.name, 100, 'name').trim())) throw new UserError('Please enter a name');
    if ('color' in b) {
      if (!/^#[0-9a-f]{6}$/i.test(b.color)) throw new UserError('Unknown color');
      patch.color = b.color;
    }
    if ('aliases' in b) patch.aliases = JSON.stringify(list(b.aliases, 'aliases'));
    for (const key of ['fdroid_id', 'play_id'] as const) {
      if (!(key in b)) continue;
      patch[key] = optional(b[key], 200, 'App ID');
      if (patch[key] && !/^[a-z][\w]*(\.[\w]+)+$/i.test(patch[key])) throw new UserError('An app ID looks like org.example.app');
      if (patch[key] !== p[key]) db.run('DELETE FROM versions WHERE project_id = ? AND store = ?', id, key === 'play_id' ? 'play' : 'fdroid');
    }
    if ('release_repo' in b) {
      if (b.release_repo !== null && !db.get('SELECT 1 FROM repos WHERE id = ? AND project_id = ?', Number(b.release_repo), id)) throw new UserError('Unknown project');
      patch.release_repo = b.release_repo === null ? null : Number(b.release_repo);
    }
    if ('hidden' in b) {
      patch.hidden = +!!b.hidden;
      // Showing a project again imports it like new, without a wave of notifications.
      if (p.hidden && !b.hidden) db.run('UPDATE repos SET cursor = NULL WHERE project_id = ?', id);
    }
    db.tx(() => {
      db.update('projects', id, patch);
      if ('release_window' in b) setSchedule(ctx, id, b.release_window);
    });
    items.touch();
    if ('hidden' in b || 'fdroid_id' in b || 'play_id' in b) scheduler.kick('hidden' in b ? ['github', 'fdroid', 'play'] : ['fdroid', 'play']);
    return c.json({ ok: true });
  });
  api.delete('/projects/:id', (c) => {
    const id = Number(c.req.param('id'));
    if (db.get('SELECT 1 FROM repos WHERE project_id = ?', id)) throw new UserError('Projects with a repository can only be hidden');
    db.run('DELETE FROM projects WHERE id = ?', id);
    items.touch();
    return c.json({ ok: true });
  });
  api.post('/repos/:id/assign', async (c) => {
    const target = project((await json(c)).project_id);
    if (!target) throw new UserError('Unknown project');
    projects.assign(Number(c.req.param('id')), target);
    items.touch();
    return c.json({ ok: true });
  });
  api.put('/templates', async (c) => {
    const b = await json(c);
    if (!Array.isArray(b.list) || b.list.length > 100) throw new UserError('Invalid request');
    const rows = b.list.map((t: any) => ({ title: str(t.title, 200, 'title').trim(), body: str(t.body, 10_000, 'body') })).filter((t: any) => t.title || t.body);
    db.tx(() => {
      db.run('DELETE FROM templates');
      rows.forEach((t: any, n: number) => db.insert('templates', { title: t.title || t.body.slice(0, 40), body: t.body, sort: n }));
    });
    items.touch();
    return c.json({ ok: true });
  });

  /* ---------- Settings ---------- */

  api.get('/settings', (c) => c.json(settings.public()));
  api.put('/settings/:module', async (c) => {
    const m = c.req.param('module');
    if (!isModule(m)) return c.json({ error: 'not-found' }, 404);
    const b = await json(c);
    if (config.demo && m !== 'general' && m !== 'dashboards' && m !== 'today') throw new UserError('demo');
    for (const k of ['myLogins', 'myAddresses', 'bots', 'extraRepos']) if (k in b) b[k] = list(b[k], k);
    if (m === 'general' && b.timezone && !validZone(b.timezone)) throw new UserError('Unknown time zone');
    if (m === 'today') b.blocks = list(b.blocks, 'blocks').filter((x) => (BLOCKS as readonly string[]).includes(x));
    if (m === 'dashboards') {
      if (!Array.isArray(b.list) || b.list.length > 20) throw new UserError('Invalid request');
      b.list = b.list.map((d: any) => ({ title: str(d.title ?? '', 100, 'title').trim(), url: webUrl(d.url) })).filter((d: any) => d.url).map((d: any) => ({ ...d, title: d.title || new URL(d.url).host }));
    }
    if (m === 'ntfy' && b.url) webUrl(b.url);
    if (m === 'play' && b.serviceAccount) new Play(b.serviceAccount);
    const before = structuredClone(settings.get(m)) as any;
    settings.set(m, b);
    const after = settings.get(m) as any;
    if (m === 'general') {
      const diff = (k: string) => [after[k].filter((x: string) => !before[k].includes(x)), before[k].filter((x: string) => !after[k].includes(x))] as [string[], string[]];
      items.reclassify('bot', ...diff('bots'), (n) => isBotLogin(ctx, n));
      for (const k of ['myLogins', 'myAddresses']) items.reclassify('mine', ...diff(k), (n) => n.toLowerCase() === settings.getKv('github.login')?.toLowerCase());
    }
    // Switched on in the afternoon, the daily summary starts tomorrow.
    if (m === 'ntfy' && after.enabled && after.digest && !(before.enabled && before.digest)) settings.putKv('digest.last', '');
    items.touch();
    if ((SOURCES as readonly string[]).includes(m)) {
      db.run('DELETE FROM module_status WHERE module = ?', m);
      scheduler.kick([m as SourceName]);
    }
    return c.json(settings.public()[m]);
  });

  /** Shown only this once. An older token stops working. */
  api.post('/settings/mcp/token', (c) => {
    if (config.demo) throw new UserError('demo');
    settings.set('mcp', { enabled: true });
    return c.json({ token: newMcpToken(ctx) });
  });

  /** Tests the values in the form, before they are saved. */
  api.post('/settings/:module/test', async (c) => {
    if (config.demo) throw new UserError('demo');
    const m = c.req.param('module');
    const b = await json(c);
    const filled = (module: 'github' | 'play' | 'cloudflare' | 'imap' | 'ntfy', secret: string) => {
      const saved = settings.get(module) as any;
      const merged = { ...saved, ...b, [secret]: typeof b[secret] === 'string' && b[secret].trim() ? b[secret].trim() : saved[secret] };
      // A stored secret is only ever sent to the address it was saved for.
      const target = module === 'imap' ? 'host' : 'url';
      if (target in saved && merged[target] !== saved[target] && !b[secret] && saved[secret]) throw new UserError('Please enter the secret again, the address has changed');
      return merged;
    };
    switch (m) {
      case 'github': {
        const cfg = filled('github', 'token');
        if (!cfg.token) throw new UserError('Please enter a token');
        return c.json(await testGitHub(cfg.token, !!cfg.traffic));
      }
      case 'play': {
        const cfg = filled('play', 'serviceAccount');
        const app = projects.all().find((p) => p.play_id);
        const play = new Play(cfg.serviceAccount);
        if (!app) throw new UserError('Please add the Google Play ID to a project first');
        const checks = [];
        if (cfg.reviews) checks.push({ name: 'Reviews', ...(await play.reviews(app.play_id!).then(() => ({ ok: true }), (e) => ({ ok: false, error: e.message }))) });
        if (cfg.releases) checks.push({ name: 'Releases', ...(await play.releases(app.play_id!).then(() => ({ ok: true }), (e) => ({ ok: false, error: e.message }))) });
        if (cfg.crashes) checks.push({ name: 'Crashes', ...(await play.crashes(app.play_id!).then(() => ({ ok: true }), (e) => ({ ok: false, error: e.message }))) });
        return c.json({ checks });
      }
      case 'cloudflare': {
        const r = (await (await call(filled('cloudflare', 'secret'), '/mails')).json()) as { mails: unknown[] };
        return c.json({ messages: r.mails.length });
      }
      case 'imap': return c.json(await testImap(filled('imap', 'password')));
      case 'ntfy': {
        const cfg = filled('ntfy', 'secret');
        if (!cfg.topic) throw new UserError('Please enter a topic');
        await sendNtfy(cfg, ctx.notifier.testMessage);
        return c.json({ ok: true });
      }
    }
    return c.json({ error: 'not-found' }, 404);
  });

  /** Some websites forbid being embedded. The browser does not tell us, so the server looks. */
  api.get('/dashboards/:n/check', async (c) => {
    const d = settings.get('dashboards').list[Number(c.req.param('n'))];
    if (!d) return c.json({ error: 'not-found' }, 404);
    if (config.demo) return c.json({ embed: true });
    try {
      const res = await request(d.url, { headers: { Accept: 'text/html' } }, 8000);
      await res.body?.cancel();
      const ancestors = /frame-ancestors([^;]*)/i.exec(res.headers.get('content-security-policy') ?? '')?.[1]?.trim();
      const own = config.publicUrl ? new URL(config.publicUrl).host : (c.req.header('host') ?? '');
      const allowed = (a: string) => a.split(/\s+/).some((s) => {
        if (s === '*' || s === 'https:' || s === 'http:') return true;
        const host = s.replace(/^https?:\/\//, '').replace(/\/$/, '');
        return host === own || (host.startsWith('*.') && own.endsWith(host.slice(1)));
      });
      const blocked = ancestors !== undefined ? !allowed(ancestors) : /deny|sameorigin/i.test(res.headers.get('x-frame-options') ?? '') && new URL(res.url).host !== own;
      return c.json({ embed: !blocked });
    } catch {
      return c.json({ embed: true, unknown: true });
    }
  });

  /* ---------- Export ---------- */

  api.get('/export.json', (c) => {
    const data = {
      exportedAt: new Date().toISOString(), projects: publicProjects(),
      items: db.all<any>('SELECT * FROM items').map((i) => ({ ...i, meta: JSON.parse(i.meta) })), messages: db.all('SELECT * FROM messages'),
      templates: db.all('SELECT title, body FROM templates ORDER BY sort'), versions: db.all('SELECT * FROM versions'), metrics: db.all('SELECT * FROM metrics'),
    };
    c.header('Content-Disposition', `attachment; filename="export-${dayOf(Date.now())}.json"`);
    return c.json(data);
  });
  api.get('/backup.sqlite', (c) => {
    if (config.demo) throw new UserError('demo');
    const file = backupForDownload(ctx);
    const size = statSync(file).size;
    const stream = createReadStream(file).on('close', () => unlink(file, () => {}));
    return c.body(Readable.toWeb(stream) as ReadableStream, 200, { 'Content-Type': 'application/vnd.sqlite3', 'Content-Length': String(size), 'Content-Disposition': `attachment; filename="backup-${dayOf(Date.now())}.sqlite"` });
  });

  return api;
}
