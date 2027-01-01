import { beforeEach, describe, expect, it } from 'vitest';
import type { Context } from '../src/context.ts';
import type { Happening, Incoming } from '../src/items.ts';
import { releaseOverview } from '../src/releases.ts';
import { Scheduler } from '../src/scheduler.ts';
import { resetThrottle, syncGitHub } from '../src/sources/github.ts';
import { PartialError } from '../src/sources/http.ts';
import { importMail, parseDate, parseForward } from '../src/sources/mail.ts';
import { importReview } from '../src/sources/play.ts';
import { excerpt, htmlToText, renderMarkdown } from '../src/text.ts';
import { context, mockFetch } from './helpers.ts';

let ctx: Context;
let events: Happening[];
const now = Date.now();
const iso = (ago: number) => new Date(Date.now() - ago * 60_000).toISOString();
const issue = (n: number, more: Partial<Incoming> = {}): Incoming => ({ source: 'issue', extId: String(n), projectId: null, number: n, title: `Issue ${n}`, body: '', author: 'ann', upstream: 'open', createdAt: now - 86_400_000, ...more });
const say = (id: number, ext: string, more: object = {}) => ctx.items.receiveMessage(id, { extId: ext, author: 'ann', body: 'hello', createdAt: Date.now(), ...more });
const get = (id: number) => ctx.items.byId(id)!;

beforeEach(() => {
  ctx = context();
  events = [];
  ctx.items.onHappening = (h) => events.push(h);
});

describe('undo', () => {
  it('leaves later changes alone', () => {
    const { id } = ctx.items.receive(issue(1));
    const { undo } = ctx.items.act([id], 'priority', 3);
    ctx.items.edit(id, { notes: 'typed afterwards' });
    ctx.items.undo(undo!);
    expect(get(id)).toMatchObject({ priority: 0, notes: 'typed afterwards' });
  });
  it('does not hide a reply that arrived in between', () => {
    const { id } = ctx.items.receive(issue(1));
    const { undo } = ctx.items.act([id], 'done');
    say(id, 'c1');
    ctx.items.undo(undo!);
    expect(get(id)).toMatchObject({ status: 'open', reply: 1 });
  });
  it('brings a deleted entry back even if new ones arrived', () => {
    const make = (title: string) => ctx.items.create({ source: 'todo', title, body: '', projectId: null, priority: 0, due: null, url: null, author: null });
    const a = make('first');
    const { undo } = ctx.items.act([a], 'delete');
    const b = make('second');
    expect(ctx.items.undo(undo!)).toBe(true);
    expect([get(a).title, get(b).title]).toEqual(['first', 'second']);
  });
});

describe('bundles', () => {
  const pair = (more: Partial<Incoming> = {}) => {
    const a = ctx.items.receive(issue(1)).id;
    const b = ctx.items.receive(issue(2)).id;
    ctx.items.act([a, b], 'bundle', a);
    if (more.upstream) ctx.items.receive(issue(2, { ...more, closedAt: now }));
    return [a, b] as const;
  };
  it('the reply mark goes away once the answered entry is answered', () => {
    const [a, b] = pair();
    ctx.items.act([a], 'done');
    say(b, 'q', { createdAt: now + 1000 });
    expect(ctx.items.list({ view: 'open' }).items.map((i) => [i.id, i.reply])).toEqual([[a, 1]]);
    expect(ctx.items.today('2026-01-01').replies).toHaveLength(1);
    say(b, 'r', { mine: true, createdAt: now + 2000 });
    expect(ctx.items.list({ view: 'open' }).items.map((i) => [i.id, i.reply])).toEqual([[a, 0]]);
  });
  it('what is closed on GitHub is not reopened with the rest', () => {
    const [a, b] = pair({ upstream: 'closed' });
    ctx.items.act([a], 'snooze', Date.now() + 1000);
    ctx.items.wakeSnoozed(Date.now() + 2000);
    expect([get(a).status, get(b).status]).toEqual(['open', 'done']);
  });
});

describe('hostile text', () => {
  const quick = (fn: () => unknown) => {
    const t = performance.now();
    fn();
    expect(performance.now() - t).toBeLessThan(400);
  };
  it.each([['<'], ['<!--'], ['![['], ['![]('], ['```'], [' '], ['<br'], ['<p '], ['\n'], ['--\n'], ['>'], ['> \n'], ['From: a\n>>>> '], ['_']])('stays fast for a flood of %j', (s) => {
    const text = s.repeat(Math.floor(200_000 / s.length));
    quick(() => excerpt(text));
    quick(() => htmlToText(text));
    quick(() => parseForward(text));
    quick(() => parseForward(`From: ann@example.com\n${text}`));
    quick(() => parseForward(`---------- Forwarded message ---------\nFrom: ann@example.com\n${text}`));
  });
  it('deep nesting falls back to plain text', () => {
    expect(renderMarkdown('>'.repeat(5000) + '<b>')).toMatch(/^<pre>&gt;/);
  });
  it('excerpts skip long issue templates', () => {
    expect(excerpt(`<!--${'x'.repeat(9000)}-->It <b>crashes</b>`)).toBe('It crashes');
  });
});

describe('GitHub', () => {
  const user = (login: string) => ({ login, type: 'User' });
  const pr = (n: number, more: object = {}) => ({ id: n, number: n, title: `PR ${n}`, body: '', user: user('ann'), state: 'open', html_url: '', labels: [], comments: 0, pull_request: {}, created_at: iso(900), updated_at: iso(900), closed_at: null, ...more });
  let gh: Record<string, any>;
  const B = '/repos/me/app';
  const review = (id: number, ago: number) => ({ id, user: user('bob'), state: 'CHANGES_REQUESTED', body: 'please change', submitted_at: iso(ago), html_url: '' });
  beforeEach(() => {
    resetThrottle();
    ctx.settings.set('github', { enabled: true, token: 'x' });
    gh = {
      '/user': user('me'), '/user/repos': [{ id: 1, name: 'app', full_name: 'me/app', private: false, archived: false, fork: false, stargazers_count: 0, forks_count: 0 }],
      [`${B}/issues`]: [pr(5), pr(6)], [`${B}/issues/comments`]: [], [`${B}/pulls/comments`]: [], [`${B}/releases`]: [], [`${B}/stargazers/history`]: [],
      ...Object.fromEntries([5, 6].flatMap((n) => [[`${B}/pulls/${n}`, { head: { sha: 'a' } }], [`${B}/pulls/${n}/reviews`, []], [`${B}/pulls/${n}/comments`, []]])),
    };
    mockFetch((u) => gh[u.pathname]);
  });
  const item = (n: number) => ctx.items.find('pr', String(n))!;

  it('keeps a review when a later request fails', async () => {
    await syncGitHub(ctx);
    ctx.items.act([item(5).id], 'waiting');
    gh[`${B}/issues`] = [pr(5, { updated_at: iso(0) }), pr(6, { updated_at: iso(0) })];
    gh[`${B}/pulls/5/reviews`] = [review(1, 0)];
    gh[`${B}/pulls/6/reviews`] = new Response('', { status: 502 });
    await expect(syncGitHub(ctx)).rejects.toThrow('502');
    gh[`${B}/pulls/6/reviews`] = [];
    await syncGitHub(ctx);
    expect(item(5)).toMatchObject({ status: 'open', reply: 1 });
    expect(events.map((e) => e.type)).toEqual(['reply']);
  });
  it('does not close an issue that only slipped through the list', async () => {
    await syncGitHub(ctx);
    ctx.db.run('UPDATE repos SET full_scan_at = 0');
    gh[`${B}/issues`] = [pr(5)];
    gh[`${B}/issues/6`] = pr(6);
    await syncGitHub(ctx);
    expect(item(6).status).toBe('open');
    ctx.db.run('UPDATE repos SET full_scan_at = 0');
    delete gh[`${B}/issues/6`];
    await syncGitHub(ctx);
    expect(item(6).status).toBe('done');
  });
  it('old inline comments are no news', async () => {
    gh[`${B}/pulls/5/comments`] = [{ id: 9, user: user('bob'), body: 'nit', created_at: iso(800), pull_request_url: 'x/5' }];
    await syncGitHub(ctx);
    expect(ctx.items.hasMessage(item(5).id, 'review-9')).toBe(true);
    ctx.items.act([item(5).id], 'done');
    gh[`${B}/pulls/comments`] = [{ id: 7, user: user('bob'), body: 'edited', created_at: iso(5000), pull_request_url: 'x/5' }];
    await syncGitHub(ctx);
    expect(item(5).status).toBe('done');
    expect(events).toHaveLength(0);
  });
  it('a lasting partial error does not slow the schedule down', async () => {
    ctx.settings.set('github', { traffic: true });
    gh[`${B}/traffic/views`] = new Response('', { status: 403 });
    await expect(syncGitHub(ctx)).rejects.toBeInstanceOf(PartialError);
    const s = new Scheduler(ctx);
    for (let n = 0; n < 4; n++) await s.run('github');
    expect((s as any).next.get('github') - Date.now()).toBeLessThanOrEqual(5 * 60_000);
    expect(ctx.db.get("SELECT last_ok, error FROM module_status WHERE module = 'github'")).toMatchObject({ last_ok: expect.any(Number), error: expect.stringContaining('Administration') });
    gh['/user'] = new Response('', { status: 500 });
    for (let n = 0; n < 2; n++) await s.run('github');
    expect((s as any).next.get('github') - Date.now()).toBeGreaterThan(20 * 60_000);
  });
});

it('a changed developer answer settles a changed review', () => {
  const p = ctx.projects.create('App');
  const r = (user: number, dev: number) => ({ reviewId: 'r', authorName: 'Ann', comments: [{ userComment: { text: `v${user}`, starRating: 2, lastModified: { seconds: user } } }, { developerComment: { text: `a${dev}`, lastModified: { seconds: dev } } }] });
  const take = (x: object) => importReview(ctx, p, '', x, false, false);
  take(r(100, 200));
  ctx.items.act([ctx.items.find('review', 'r')!.id], 'done');
  take(r(300, 200));
  const id = ctx.items.find('review', 'r')!.id;
  expect(get(id).reply).toBe(1);
  take(r(300, 400));
  expect(get(id).reply).toBe(0);
});

it('changed bot lists also apply to what is already here', () => {
  const { id } = ctx.items.receive(issue(1, { author: 'Helper' }));
  ctx.items.reclassify('bot', ['helper'], [], () => false);
  expect(get(id).bot).toBe(1);
  ctx.items.reclassify('bot', [], ['helper'], () => false);
  expect(get(id).bot).toBe(0);
});

it('compares a store with the repository that belongs to it', () => {
  const p = ctx.projects.create('App');
  ctx.db.update('projects', p, { play_id: 'org.example.app' });
  ctx.settings.set('play', { enabled: true });
  const add = (gh: number, versions: string[]) => {
    const repo = ctx.db.insert('repos', { gh_id: gh, full_name: `me/${gh}`, project_id: p });
    versions.forEach((version, n) => ctx.db.insert('versions', { project_id: p, repo_id: repo, store: 'github', version, published_at: now - n * 1000, first_seen: 0 }));
    return repo;
  };
  const lib = add(1, ['v5.0.0', 'v1.0.0']);
  add(2, ['v1.4.0', 'v1.3.0', 'v1.0.0']);
  ctx.db.insert('versions', { project_id: p, store: 'play', version: '1.4.0', first_seen: 0 });
  const o = () => releaseOverview(ctx)[0]!;
  expect([o().github!.version, o().play!.lag!.behind]).toEqual(['v1.4.0', 0]);
  ctx.db.update('projects', p, { release_repo: lib });
  expect(o().github!.version).toBe('v5.0.0');
});

it('reads German dates and distrusts the future', async () => {
  const d = (s: string) => new Date(parseDate(s)!).toLocaleString('sv');
  expect(d('05.12.2025, 14:03')).toBe('2025-12-05 14:03:00');
  expect(d('Freitag, 5. Dezember 2025 um 14:03')).toBe('2025-12-05 14:03:00');
  expect(d('Am 5. März 2025 09:30:10')).toBe('2025-03-05 09:30:10');
  expect(new Date(parseDate('Fri, 05 Dec 2025 14:03:00 +0000')!).toISOString()).toBe('2025-12-05T14:03:00.000Z');
  expect(parseDate('nonsense')).toBeNull();
  await importMail(ctx, 'From: a@example.com\r\nSubject: Hi\r\nDate: Fri, 05 Jan 2035 10:00:00 +0000\r\nMessage-ID: <1@x>\r\n\r\nText');
  expect(ctx.items.list({ view: 'open' }).items[0]!.activity_at).toBeLessThanOrEqual(Date.now());
});

it('long threads are stored quickly and can be searched', () => {
  const { id } = ctx.items.receive(issue(1));
  const t = performance.now();
  ctx.items.batch(() => { for (let n = 0; n < 1000; n++) say(id, `m${n}`, { body: `word${n} ${'lorem ipsum '.repeat(80)}` }); });
  expect(performance.now() - t).toBeLessThan(1500);
  expect(ctx.items.list({ view: 'all', search: 'word990' }).total).toBe(1);
});
