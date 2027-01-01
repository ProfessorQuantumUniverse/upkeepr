import { generateKeyPairSync } from 'node:crypto';
import { beforeEach, expect, it } from 'vitest';
import type { Context } from '../src/context.ts';
import { releaseOverview } from '../src/releases.ts';
import { syncCloudflare } from '../src/sources/cloudflare.ts';
import { syncFdroid } from '../src/sources/fdroid.ts';
import { syncPlay } from '../src/sources/play.ts';
import { context, mockFetch } from './helpers.ts';

let ctx: Context;
let id: number;
const outbox = () => ctx.db.all<{ title: string; body: string }>('SELECT title, body FROM outbox').map((m) => `${m.title}: ${m.body}`);
beforeEach(() => {
  ctx = context();
  id = ctx.projects.create('App');
  ctx.db.update('projects', id, { fdroid_id: 'org.example.app', play_id: 'org.example.app' });
  ctx.settings.set('ntfy', { enabled: true, topic: 't' });
});

it('trusts only what F-Droid lists and announces new versions', async () => {
  const day = 86_400_000;
  for (const [v, ago] of [['v1.2', 1], ['v1.1', 9], ['v1.0', 30]] as const) ctx.db.insert('versions', { project_id: id, store: 'github', version: v, published_at: Date.now() - ago * day, first_seen: 0 });
  let packages = [{ versionName: '1.0', versionCode: 10 }];
  mockFetch(() => ({ suggestedVersionCode: 12, packages }));
  await syncFdroid(ctx);
  expect(outbox()).toEqual([]);
  let f = releaseOverview(ctx)[0]!.fdroid!;
  expect(f).toMatchObject({ why: { kind: 'waiting' }, attention: true, lag: { behind: 2 }, latest: { version: '1.0' } });
  expect(Math.round((Date.now() - f.lag!.since!) / day)).toBe(9);
  packages = [{ versionName: '1.2', versionCode: 12 }, { versionName: '1.2', versionCode: 13 }, ...packages];
  await syncFdroid(ctx);
  await syncFdroid(ctx);
  expect(outbox()).toEqual(['App: 1.2 is now on F-Droid']);
  f = releaseOverview(ctx)[0]!.fdroid!;
  expect(f).toMatchObject({ why: null, attention: false, lag: { behind: 0 } });
});

it('reads Google Play without changing anything', async () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
  ctx.settings.set('play', { enabled: true, serviceAccount: JSON.stringify({ client_email: 'a@b.c', private_key: privateKey }) });
  const review = (rid: string, stars: number, at: number, extra: object[] = []) => ({ reviewId: rid, authorName: 'Ann', comments: [{ userComment: { text: 'Broken\tsince today', starRating: stars, lastModified: { seconds: String(at) } } }, ...extra] });
  let reviews: any[] = [review('old', 1, 1000), review('answered', 2, 1000, [{ developerComment: { text: 'Fixed', lastModified: { seconds: '2000' } } }])];
  const calls = mockFetch((u) => (u.host === 'oauth2.googleapis.com' ? { access_token: 't', expires_in: 3600 } : u.pathname.endsWith('/reviews') ? { reviews } : { releases: [{ releaseName: '12 (1.2)', releaseLifecycleState: 'RELEASE_LIFECYCLE_STATE_PUBLISHED', activeArtifacts: [{ versionCode: 12 }] }, { releaseName: '1.3', releaseLifecycleState: 'RELEASE_LIFECYCLE_STATE_IN_REVIEW' }] }));
  await syncPlay(ctx);
  expect(outbox()).toEqual([]);
  expect(ctx.items.find('review', 'answered')!.status).toBe('done');
  expect(releaseOverview(ctx)[0]!.play!.latest!.version).toBe('1.2');
  const old = ctx.items.find('review', 'old')!;
  ctx.items.act([old.id], 'done');
  const now = Math.floor(Date.now() / 1000);
  reviews = [review('old', 1, now), review('bad', 1, now), review('good', 5, now)];
  await syncPlay(ctx);
  expect(ctx.items.byId(old.id)).toMatchObject({ status: 'open', reply: 1 });
  expect(outbox()).toHaveLength(2);
  const writes = calls.filter((c) => c.method !== 'GET').map((c) => new URL(c.url).host);
  expect(new Set(writes)).toEqual(new Set(['oauth2.googleapis.com']));
});

it('removes mails from the worker only after storing them', async () => {
  ctx.settings.set('cloudflare', { enabled: true, url: 'https://w.example', secret: 's' });
  const calls = mockFetch((u, i) => (u.pathname === '/mails' ? { mails: [{ id: 'm1', to: 'x@y.z' }] } : i.method === 'DELETE' ? {} : new Response('From: a@b.cd\r\nSubject: App\r\n\r\nHi')));
  await syncCloudflare(ctx);
  expect(ctx.items.counts().projects[id]).toBe(1);
  expect(calls.map((c) => `${c.method} ${new URL(c.url).pathname}`)).toEqual(['GET /mails', 'GET /mails/m1', 'DELETE /mails/m1']);
  expect(calls[0]!.headers.Authorization).toBe('Bearer s');
});

it('combines many notifications into one and retries later', async () => {
  for (let n = 0; n < 9; n++) ctx.items.receive({ source: 'issue', extId: `${n}`, projectId: id, title: `I${n}`, body: '', author: 'a', createdAt: Date.now() });
  let status = 500;
  const calls = mockFetch(() => new Response('{}', { status }));
  await ctx.notifier.flush();
  expect(calls).toHaveLength(1);
  expect(outbox()).toHaveLength(9);
  status = 200;
  ctx.db.run('UPDATE outbox SET next_try = 0');
  await ctx.notifier.flush();
  expect(outbox()).toHaveLength(0);
  expect(JSON.parse(calls[1]!.body).title).toBe('9 new things');
});

it('sends the daily summary once', () => {
  ctx.settings.set('ntfy', { digestTime: '08:00' });
  ctx.settings.set('general', { timezone: 'UTC' });
  for (const t of ['07:59', '08:00', '09:00']) ctx.notifier.digestIfDue(Date.parse(`2026-03-01T${t}:00Z`));
  expect(outbox()).toHaveLength(1);
});

it('starts the daily summary on the next day when switched on late', () => {
  ctx.settings.set('general', { timezone: 'UTC' });
  ctx.notifier.digestIfDue(Date.parse('2026-03-01T15:00:00Z'));
  expect(outbox()).toHaveLength(0);
  ctx.notifier.digestIfDue(Date.parse('2026-03-02T09:00:00Z'));
  expect(outbox()).toHaveLength(1);
});
