import { beforeEach, expect, it } from 'vitest';
import type { Context } from '../src/context.ts';
import type { Happening } from '../src/items.ts';
import { GitHub, resetThrottle, syncGitHub } from '../src/sources/github.ts';
import { context, mockFetch } from './helpers.ts';

const iso = (ago: number) => new Date(Date.now() - ago * 60_000).toISOString();
const user = (login: string, type = 'User') => ({ login, type });
let ctx: Context;
let events: Happening[];
let gh: Record<string, any>;
let calls: ReturnType<typeof mockFetch>;

const issue = (n: number, more: object = {}) => ({ id: n * 10, number: n, title: `Issue ${n}`, body: 'text', user: user('ann'), state: 'open', html_url: `https://github.com/me/app/issues/${n}`, labels: [{ name: 'bug' }], comments: 0, created_at: iso(900), updated_at: iso(900), closed_at: null, ...more });

beforeEach(() => {
  resetThrottle();
  ctx = context();
  events = [];
  ctx.items.onHappening = (h) => events.push(h);
  ctx.settings.set('github', { enabled: true, token: 'secret' });
  gh = {
    '/user': user('me'),
    '/user/repos': [{ id: 1, name: 'app', full_name: 'me/app', private: false, archived: false, fork: false, stargazers_count: 5, forks_count: 1 }, { id: 2, name: 'copy', full_name: 'me/copy', private: false, archived: false, fork: true }],
    '/repos/me/app/issues': [issue(1, { comments: 1 }), issue(2, { user: user('dependabot[bot]', 'Bot') })],
    '/repos/me/app/issues/1/comments': [{ id: 1, user: user('ann'), body: 'old comment', created_at: iso(800), issue_url: 'x/1' }],
    '/repos/me/app/issues/comments': [], '/repos/me/app/pulls/comments': [], '/repos/me/app/releases': [], '/repos/me/app/stargazers/history': [], '/repos/me/app/pulls/5/comments': [],
  };
  calls = mockFetch((u) => gh[u.pathname]);
});
const one = (n: number) => ctx.items.find('issue', String(n * 10)) ?? ctx.items.find('pr', String(n * 10))!;

it('imports silently, hides forks, separates bots', async () => {
  await syncGitHub(ctx);
  expect(events).toHaveLength(0);
  expect(ctx.items.counts()).toMatchObject({ open: 1, bots: 1 });
  expect(ctx.projects.all().map((p) => [p.name, p.hidden])).toEqual([['app', 0], ['copy', 1]]);
  expect(ctx.items.hasMessage(one(1).id, 'comment-1')).toBe(true);
  expect(one(1).reply).toBe(0);
});

it('notices new entries, replies and closing', async () => {
  await syncGitHub(ctx);
  ctx.items.act([one(1).id], 'done');
  gh['/repos/me/app/issues'] = [issue(1, { comments: 2, updated_at: iso(0) }), issue(3, { created_at: iso(1) })];
  gh['/repos/me/app/issues/comments'] = [{ id: 2, user: user('ann'), body: 'still broken', created_at: iso(0), issue_url: 'https://api.github.com/repos/me/app/issues/1' }, { id: 3, user: user('ann'), body: 'more', created_at: iso(0), issue_url: 'https://api.github.com/repos/me/app/issues/3' }];
  await syncGitHub(ctx);
  expect(events.map((e) => [e.type, e.item.number])).toEqual([['new', 3], ['reply', 1]]);
  expect(one(1)).toMatchObject({ status: 'open', reply: 1 });
  gh['/repos/me/app/issues'] = [issue(1, { state: 'closed', closed_at: iso(-1) })];
  await syncGitHub(ctx);
  expect(one(1)).toMatchObject({ status: 'done', done_reason: 'upstream' });
  expect(events).toHaveLength(2);
});

it('treats new commits as an answer', async () => {
  const pr = issue(5, { pull_request: {}, updated_at: iso(50) });
  gh['/repos/me/app/issues'] = [pr];
  gh['/repos/me/app/pulls/5/reviews'] = [];
  gh['/repos/me/app/pulls/5'] = { head: { sha: 'a' }, additions: 1, deletions: 2, changed_files: 1 };
  await syncGitHub(ctx);
  ctx.items.act([one(5).id], 'waiting');
  gh['/repos/me/app/issues'] = [{ ...pr, updated_at: iso(0) }];
  gh['/repos/me/app/pulls/5'].head.sha = 'b';
  gh['/repos/me/app/pulls/5/commits'] = [{ author: user('ann'), committer: user('web-flow'), commit: { message: 'Fix\n\nlong' } }];
  await syncGitHub(ctx);
  expect(one(5)).toMatchObject({ status: 'open', reply: 1, source: 'pr' });
  expect(events.at(-1)!.message).toMatchObject({ kind: 'commits', body: 'Fix' });
});

it('closes entries that vanished from GitHub', async () => {
  await syncGitHub(ctx);
  ctx.db.run('UPDATE repos SET full_scan_at = 0');
  gh['/repos/me/app/issues'] = [];
  await syncGitHub(ctx);
  expect(one(1).status).toBe('done');
});

it('only ever reads', async () => {
  await syncGitHub(ctx);
  expect(calls.length).toBeGreaterThan(5);
  expect(calls.every((c) => c.method === 'GET' && c.url.startsWith('https://api.github.com/'))).toBe(true);
  await expect(new GitHub('x').get('https://evil.example/')).rejects.toThrow();
});

it('one broken repository does not stop the others', async () => {
  gh['/user/repos'].push({ id: 3, name: 'zoo', full_name: 'me/zoo', private: false, archived: false, fork: false });
  gh['/repos/me/zoo/issues'] = [issue(8)];
  for (const k of ['releases', 'stargazers/history', 'issues/comments', 'pulls/comments']) gh[`/repos/me/zoo/${k}`] = [];
  delete gh['/repos/me/app/issues'];
  await expect(syncGitHub(ctx)).rejects.toThrow(/me\/app/);
  expect(one(8).status).toBe('open');
});

it('rebuilds the star history', async () => {
  const week = Math.floor(Date.now() / 1000 / 604800) * 604800 - 2 * 604800;
  gh['/repos/me/app/stargazers/history'] = [{ week, total: 3, days: [1, 0, 0, 0, 0, 0, 2] }];
  await syncGitHub(ctx);
  const rows = ctx.db.all<{ value: number }>("SELECT value FROM metrics WHERE metric = 'stars' ORDER BY day").map((r) => r.value);
  expect(rows).toEqual([3, 3, 3, 3, 3, 3, 5, 5]);
});
