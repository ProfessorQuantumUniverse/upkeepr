import { generateKeyPairSync } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Context } from '../src/context.ts';
import { releaseOverview, storeVersions } from '../src/releases.ts';
import { syncFdroid, whyBehind } from '../src/sources/fdroid.ts';
import { resetThrottle, syncGitHub } from '../src/sources/github.ts';
import { playWhy, syncPlay } from '../src/sources/play.ts';
import { today } from '../src/today.ts';
import { context, mockFetch } from './helpers.ts';

const DAY = 86_400_000;
const iso = (ago: number) => new Date(Date.now() - ago * 60_000).toISOString();
let ctx: Context;
const outbox = () => ctx.db.all<{ title: string; body: string }>('SELECT title, body FROM outbox').map((m) => `${m.title}: ${m.body}`);
beforeEach(() => {
  resetThrottle();
  ctx = context();
  ctx.settings.set('ntfy', { enabled: true, topic: 't' });
});

describe('GitHub', () => {
  let gh: Record<string, any>;
  let calls: ReturnType<typeof mockFetch>;
  const rel = (tag: string, ago: number, prerelease = false) => ({ tag_name: tag, prerelease, draft: false, html_url: 'x', published_at: iso(ago), assets: [] });
  const issue = (more: object = {}) => ({ id: 10, number: 1, title: 'Bug', body: '', user: { login: 'ann', type: 'User' }, state: 'open', html_url: 'x', labels: [], comments: 0, created_at: iso(900), updated_at: iso(900), closed_at: null, ...more });
  const advisory = (more: object = {}) => ({ ghsa_id: 'GHSA-1', summary: 'Secret hole', description: 'How to use it', html_url: 'x', state: 'triage', severity: 'high', author: { login: 'finder' }, created_at: iso(60), updated_at: iso(60), comments: 0, ...more });
  const sync = () => { resetThrottle(); return syncGitHub(ctx); };
  const report = () => ctx.items.find('security', 'GHSA-1')!;
  beforeEach(() => {
    ctx.settings.set('github', { enabled: true, token: 's', security: true });
    gh = {
      '/user': { login: 'me' }, '/user/repos': [{ id: 1, name: 'app', full_name: 'me/app', private: false, archived: false, fork: false, default_branch: 'main', pushed_at: '1' }],
      '/repos/me/app/issues': [issue()], '/repos/me/app/issues/comments': [], '/repos/me/app/pulls/comments': [], '/repos/me/app/releases': [rel('v1.0', 500)],
      '/repos/me/app/compare/v1.0...main': { ahead_by: 12 }, '/repos/me/app/security-advisories': [],
    };
    calls = mockFetch((u) => gh[decodeURIComponent(u.pathname)]);
  });

  it('counts unreleased commits, only when something was pushed', async () => {
    await sync();
    await sync();
    expect(releaseOverview(ctx)[0]!.unreleased).toMatchObject({ count: 12 });
    expect(calls.filter((c) => c.url.includes('/compare/'))).toHaveLength(1);
    gh['/repos/me/app/releases'].unshift(rel('v1.1', 0));
    await sync(); // The comparison with v1.1 fails, so no old number may stay.
    expect(releaseOverview(ctx)[0]!.unreleased).toBeNull();
  });

  it('keeps waiting for the release when the issue is closed, then returns', async () => {
    await sync();
    const id = ctx.items.find('issue', '10')!.id;
    ctx.items.act([id], 'snooze', 'github');
    gh['/repos/me/app/issues'] = [issue({ state: 'closed', closed_at: iso(0), updated_at: iso(0) })];
    await sync();
    expect(ctx.items.byId(id)).toMatchObject({ status: 'snoozed', upstream: 'closed' });
    gh['/repos/me/app/releases'].unshift(rel('v1.1-beta1', 0, true));
    await sync();
    expect(ctx.items.byId(id)!.status).toBe('snoozed');
    gh['/repos/me/app/releases'].unshift(rel('v1.1', 0));
    await sync();
    const back = ctx.items.byId(id)!;
    expect(back).toMatchObject({ status: 'open', returned: 1, snooze_release: null });
    expect(JSON.parse(back.meta).released).toEqual({ store: 'github', version: 'v1.1' });
    await sync();
    expect(ctx.items.byId(id)!.status).toBe('open');
  });

  it('also returns with the very first release', async () => {
    gh['/repos/me/app/releases'] = [];
    await sync();
    const id = ctx.items.find('issue', '10')!.id;
    ctx.items.act([id], 'snooze', 'github');
    gh['/repos/me/app/releases'] = [rel('v0.1', 0)];
    await sync();
    expect(ctx.items.byId(id)!.status).toBe('open');
  });

  it('imports private reports and never sends their content', async () => {
    gh['/repos/me/app/security-advisories'] = [advisory({ ghsa_id: 'GHSA-0', state: 'published' })];
    await sync();
    gh['/repos/me/app/security-advisories'] = [advisory()];
    await sync();
    expect(ctx.items.find('security', 'GHSA-0')).toBeUndefined();
    expect(report()).toMatchObject({ status: 'open', priority: 3, author: 'finder' });
    ctx.items.act([report().id], 'done');
    gh['/repos/me/app/security-advisories'] = [advisory({ comments: 1, updated_at: iso(0) })];
    gh['/repos/me/app/security-advisories/GHSA-1/comments'] = [];
    await sync();
    expect(report()).toMatchObject({ status: 'open', reply: 1 });
    await sync();
    ctx.notifier.digestIfDue(Date.parse('2026-03-01T15:00:00Z'));
    ctx.notifier.digestIfDue(Date.parse('2026-03-02T15:00:00Z'));
    expect(outbox()).toHaveLength(3);
    expect(outbox().join()).not.toMatch(/Secret|use it|finder/);
    gh['/repos/me/app/security-advisories'] = [advisory({ state: 'published', comments: 1, published_at: iso(0) })];
    await sync();
    expect(report()).toMatchObject({ status: 'done', done_reason: 'upstream' });
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
  });

  it('says which permission is missing and still imports the rest', async () => {
    gh['/repos/me/app/security-advisories'] = new Response('{}', { status: 403 });
    await expect(sync()).rejects.toThrow('Repository security advisories: read');
    expect(ctx.items.find('issue', '10')).toBeTruthy();
  });
});

describe('why a store is behind', () => {
  const data = (suggested: number) => ({ suggestedVersionCode: suggested, packages: [{ versionName: '1', versionCode: 10 }] });
  const state = (ok: number[], bad: number[], manual: string[] = []) => ({ runs: [null, { successfulBuildIds: ok.map((c) => ['a.b', c] as [string, number]), failedBuilds: [['x.y', 99], ...bad.map((c) => ['a.b', c])] as [string, number][] }], manual: new Set(manual) });
  it.each([
    ['nothing known', 10, [], [], [], null], ['waiting', 11, [], [], [], 'waiting'], ['built', 11, [11], [], [], 'built'], ['failed', 11, [], [11], [], 'failed'],
    ['old failure, new success', 12, [12], [11], [], 'built'], ['failure of a version that is already out', 10, [], [9, 10], [], null], ['not watched', 10, [], [], ['a.b'], 'manual'],
  ] as const)('F-Droid: %s', (_, suggested, ok, bad, manual, kind) => {
    expect(whyBehind('a.b', data(suggested), state([...ok], [...bad], [...manual]))?.kind ?? null).toBe(kind);
  });
  const r = (state: string, code: number, name = String(code)) => ({ releaseName: name, releaseLifecycleState: `RELEASE_LIFECYCLE_STATE_${state}`, activeArtifacts: [{ versionCode: code }] });
  it('Google Play: the most urgent newer state wins', () => {
    expect(playWhy([r('PUBLISHED', 5)])).toBeNull();
    expect(playWhy([r('PUBLISHED', 5), r('DRAFT', 4)])).toBeNull();
    expect(playWhy([r('PUBLISHED', 5), r('DRAFT', 7), r('IN_REVIEW', 6, '6 (1.6)')])).toEqual({ kind: 'review', version: '1.6' });
    expect(playWhy([r('APPROVED_NOT_PUBLISHED', 6), r('PUBLISHED', 5)])).toMatchObject({ kind: 'approved' });
    expect(playWhy([r('IN_REVIEW', 7), r('NOT_APPROVED', 6), r('PUBLISHED', 5)])).toMatchObject({ kind: 'rejected' });
  });
  it('does not fail when the build server gives no answer', async () => {
    const id = ctx.projects.create('App');
    ctx.db.update('projects', id, { fdroid_id: 'a.b' });
    mockFetch((u) => (u.pathname.startsWith('/repo/status') ? new Response('', { status: 500 }) : data(11)));
    await syncFdroid(ctx);
    expect(releaseOverview(ctx)[0]!.fdroid!.why).toEqual({ kind: 'waiting' });
  });
});

it('wakes entries for the right store only', () => {
  const id = ctx.projects.create('App');
  const p = () => ctx.projects.all()[0]!;
  const v = (version: string, code: number) => ({ version, code, prerelease: false, url: '' });
  for (const s of ['fdroid', 'play'] as const) storeVersions(ctx, p(), s, [v('1', 1)]);
  const make = (title: string) => ctx.items.create({ source: 'manual', title, body: '', projectId: id, priority: 0, due: null, url: null, author: null });
  const [a, b] = [make('a'), make('b')];
  ctx.items.act([a], 'snooze', 'fdroid');
  ctx.items.act([b], 'snooze', 'play');
  storeVersions(ctx, p(), 'fdroid', [v('1', 1), v('2', 2)]);
  expect([a, b].map((x) => ctx.items.byId(x)!.status)).toEqual(['open', 'snoozed']);
});

it('imports frequent crashes and reopens them when a newer version crashes too', async () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
  ctx.settings.set('play', { enabled: true, serviceAccount: JSON.stringify({ client_email: 'a@b.c', private_key: privateKey }), reviews: false, releases: false, crashes: true });
  ctx.db.update('projects', ctx.projects.create('App'), { play_id: 'a.b' });
  const crash = (id: string, users: number, code: number) => ({ name: `apps/a.b/${id}`, type: 'CRASH', cause: 'java.lang.IllegalStateException', location: 'org.example.Main.onCreate', distinctUsers: String(users), errorReportCount: '9', lastAppVersion: { versionCode: String(code) }, issueUri: 'https://play.google.com/console/x' });
  let errorIssues = [crash('1', 20, 5), crash('2', 1, 5)];
  const calls = mockFetch((u) => (u.host === 'oauth2.googleapis.com' ? { access_token: 't', expires_in: 3600 } : u.pathname.endsWith('errorIssues:search') ? { errorIssues } : { errorReports: [{ reportText: 'Exception <b>x</b>' }] }));
  await syncPlay(ctx);
  const one = () => ctx.items.find('crash', 'apps/a.b/1')!;
  expect(one()).toMatchObject({ title: 'IllegalStateException · Main.onCreate', body: 'Exception <b>x</b>', status: 'open' });
  expect(ctx.items.find('crash', 'apps/a.b/2')).toBeUndefined();
  ctx.items.act([one().id], 'done');
  await syncPlay(ctx);
  expect(one().status).toBe('done');
  errorIssues = [crash('1', 25, 6), crash('3', 8, 6)];
  await syncPlay(ctx);
  expect(one()).toMatchObject({ status: 'open', returned: 1 });
  expect(outbox()).toHaveLength(1);
  expect(new Set(calls.filter((c) => c.method !== 'GET').map((c) => new URL(c.url).host))).toEqual(new Set(['oauth2.googleapis.com']));
  expect(calls.filter((c) => c.url.includes('errorReports'))).toHaveLength(2);
});

it('fills the blocks of Today without showing anything twice', () => {
  const id = ctx.projects.create('App');
  const add = (source: 'issue' | 'review' | 'security', extId: string, patch: object = {}, meta = {}) => {
    const r = ctx.items.receive({ source, extId, projectId: id, title: extId, body: '', author: 'a', createdAt: Date.now() - 20 * DAY, meta }, true);
    ctx.db.update('items', r.id, patch as any);
  };
  add('review', 'bad', {}, { stars: 1 });
  add('review', 'good', {}, { stars: 5 });
  add('review', 'answered', { last_by: 'me' }, { stars: 1 });
  add('security', 'hole');
  add('issue', 'waiting', { status: 'waiting' });
  add('issue', 'fresh wait', { status: 'waiting', activity_at: Date.now() - DAY });
  add('issue', 'tomorrow', { status: 'snoozed', snooze_until: Date.parse('2026-05-02T09:00:00Z') });
  add('issue', 'later', { status: 'snoozed', snooze_until: Date.parse('2026-05-03T09:00:00Z') });
  for (const due of ['2026-05-01', '2026-05-08', '2026-05-09']) ctx.items.create({ source: 'todo', title: due, body: '', projectId: null, priority: 0, due, url: null, author: null });
  const names = () => Object.fromEntries(Object.entries(today(ctx, 'UTC', Date.parse('2026-05-01T12:00:00Z')).lists).map(([k, l]) => [k, l.map((i) => i.title)]));
  expect(names()).toMatchObject({ attention: ['hole', 'bad'], due: ['2026-05-01'], soon: ['tomorrow', '2026-05-08'], waiting: ['waiting'] });
  expect(names().top!.toSorted()).toEqual(['answered', 'good']);
  ctx.settings.set('today', { blocks: ['top'] });
  expect(names().top).toHaveLength(4);
});
