import { beforeEach, expect, it } from 'vitest';
import { createApp, createContext } from '../src/app.ts';
import { config } from '../src/config.ts';
import { mockFetch } from './helpers.ts';

let ctx: ReturnType<typeof createContext>;
let made: ReturnType<typeof createApp>;
let cookie = '';
const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
  const res = await made.app.request(`/api${path}`, { method, headers: { 'X-Requested-With': 'app', 'Content-Type': 'application/json', Cookie: cookie, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const set = res.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0]!;
  return { status: res.status, body: (await res.json().catch(() => null)) as any, set };
};
const setup = () => call('POST', '/setup', { code: made.auth.setupCode, name: 'me', password: 'long enough password' });

beforeEach(() => {
  cookie = '';
  ctx = createContext(':memory:');
  made = createApp(ctx);
  mockFetch(() => undefined);
});

it('needs the setup code, once', async () => {
  expect((await call('GET', '/boot')).body).toMatchObject({ setup: true, user: null });
  expect((await call('POST', '/setup', { code: 'nope', name: 'x', password: 'long enough password' })).body.error).toBe('wrong-code');
  expect((await call('POST', '/setup', { code: made.auth.setupCode, name: 'x', password: 'short' })).body.error).toBe('weak-password');
  const r = await setup();
  expect(r.set).toMatch(/HttpOnly.*SameSite=Lax/);
  expect((await setup()).status).toBe(400);
});

it('protects everything behind the login', async () => {
  for (const p of ['/state', '/items', '/settings', '/export.json', '/backup.sqlite', '/today']) expect((await call('GET', p)).status, p).toBe(401);
  await setup();
  expect((await call('GET', '/state')).status).toBe(200);
  expect((await call('POST', '/items', { title: 'x' }, { 'X-Requested-With': '' })).status).toBe(403);
  await call('POST', '/logout');
  expect((await call('GET', '/state')).status).toBe(401);
});

it('slows down password guessing', async () => {
  await setup();
  const codes: number[] = [];
  for (let n = 0; n < 6; n++) codes.push((await call('POST', '/login', { name: 'me', password: 'wrong' })).status);
  expect(codes).toEqual([400, 400, 400, 400, 400, 429]);
});

it('never returns secrets', async () => {
  await setup();
  await call('PUT', '/settings/github', { enabled: false, token: 'ghp_topsecret' });
  await call('PUT', '/settings/github', { token: '', interval: 9 });
  expect(ctx.settings.get('github')).toMatchObject({ token: 'ghp_topsecret', interval: 9 });
  const s = await call('GET', '/settings');
  expect(s.body.github).toMatchObject({ hasSecret: true, token: '' });
  expect(JSON.stringify([s.body, (await call('GET', '/export.json')).body, ctx.db.all('SELECT * FROM kv')])).not.toContain('topsecret');
});

it('does not send a stored secret to a new address', async () => {
  await setup();
  await call('PUT', '/settings/ntfy', { url: 'https://a.example', topic: 't', auth: 'token', secret: 'abc' });
  const calls = mockFetch(() => ({}));
  expect((await call('POST', '/settings/ntfy/test', { url: 'https://b.example' })).status).toBe(400);
  expect(calls).toHaveLength(0);
  expect((await call('POST', '/settings/ntfy/test', {})).status).toBe(200);
});

it('handles to-dos from start to end', async () => {
  await setup();
  const { id } = (await call('POST', '/items', { title: 'Ship it', due: '2020-01-01', priority: 3 })).body;
  expect((await call('GET', '/today')).body.lists.due).toHaveLength(1);
  const { undo } = (await call('POST', '/actions', { ids: [id], action: 'done' })).body;
  expect((await call('GET', '/items?view=todos')).body.total).toBe(0);
  await call('POST', `/undo/${undo}`);
  expect((await call('GET', '/items?view=todos')).body.total).toBe(1);
  expect((await call('PATCH', `/items/${id}`, { due: 'soon' })).status).toBe(400);
  expect((await call('POST', '/items', { title: 'x', url: 'javascript:alert(1)' })).status).toBe(400);
});

it('serves only files of the web interface', async () => {
  for (const p of ['/%zz', '/..%2f..%2fpackage.json', '/%2e%2e/%2e%2e/secret.key', '/missing.js']) expect((await made.app.request(p)).status, p).toBe(404);
});

it('shows on Today only the chosen blocks, in the chosen order', async () => {
  await setup();
  expect((await call('GET', '/today')).body.blocks).toHaveLength(8);
  const r = await call('PUT', '/settings/today', { blocks: ['top', 'nonsense', 'due', 'top'] });
  expect(r.body.blocks).toEqual(['top', 'due']);
  expect((await call('GET', '/today')).body).toMatchObject({ blocks: ['top', 'due'], stores: [], projects: [], lists: { attention: [] } });
  await call('PUT', '/settings/today', { blocks: [] });
  expect((await call('GET', '/today')).body.blocks).toEqual([]);
});

it('snoozes until a release', async () => {
  await setup();
  const { id } = (await call('POST', '/items', { title: 'Tell them', source: 'manual' })).body;
  expect((await call('POST', '/actions', { ids: [id], action: 'snooze', value: 'fdroid' })).status).toBe(400);
  const project = (await call('POST', '/projects', { name: 'App' })).body.id;
  await call('POST', '/actions', { ids: [id], action: 'project', value: project });
  expect((await call('POST', '/actions', { ids: [id], action: 'snooze', value: 'nowhere' })).status).toBe(400);
  const { undo } = (await call('POST', '/actions', { ids: [id], action: 'snooze', value: 'fdroid' })).body;
  expect((await call('GET', `/items/${id}`)).body).toMatchObject({ status: 'snoozed', snooze_release: 'fdroid', snooze_until: null });
  await call('POST', `/undo/${undo}`);
  expect((await call('GET', `/items/${id}`)).body).toMatchObject({ status: 'open', snooze_release: null });
});

it('saves a release window and plans with it', async () => {
  await setup();
  const project = (await call('POST', '/projects', { name: 'App' })).body.id;
  const release_window = { day: 0, time: '19:00', cutoffDay: 3, cutoffTime: '23:59', every: 1, anchor: '2026-03-08', tz: 'Europe/Berlin' };
  expect((await call('PATCH', `/projects/${project}`, { release_window: { ...release_window, day: 9 } })).status).toBe(400);
  expect((await call('PATCH', `/projects/${project}`, { release_window })).status).toBe(200);
  expect((await call('GET', '/state')).body.projects[0].release_window).toMatchObject(release_window);
  const { id } = (await call('POST', '/items', { title: 'Changelog', project_id: project })).body;
  expect((await call('GET', `/items/${id}`)).body.plan.bucket).toBe('none');
  await call('POST', '/actions', { ids: [id], action: 'slot', value: 'now' });
  expect((await call('GET', `/items/${id}`)).body.plan.bucket).toBe('now');
  expect((await call('GET', '/windows')).body[0]).toMatchObject({ project, total: 1, done: 0 });
  expect((await call('GET', '/today')).body.projects).toMatchObject([{ window: { total: 1 } }]);
  await call('PATCH', `/projects/${project}`, { release_window: null });
  expect((await call('GET', '/windows')).body).toEqual([]);
});

it('works without a login, but only under private names', async () => {
  config.login = false;
  config.publicUrl = 'https://box.example.org';
  try {
    const boot = (host: string) => made.app.request('/api/boot', { headers: { Host: host } });
    expect(await (await boot('192.168.1.5:8080')).json()).toMatchObject({ setup: false, login: false, user: 'me' });
    for (const ok of ['localhost:8080', '[::1]:8080', 'nas', 'nas.local', 'box.fritz.box', 'box.example.org']) expect((await boot(ok)).status, ok).toBe(200);
    for (const bad of ['evil.example', 'box.example.org.evil.example', '1.2.3.4.evil.example', '']) expect((await boot(bad)).status, bad).toBe(403);
    const headers = { Host: 'localhost', 'Content-Type': 'application/json' };
    expect((await made.app.request('/api/state', { headers })).status).toBe(200);
    // Other websites still cannot send anything.
    expect((await made.app.request('/api/items', { method: 'POST', headers, body: '{"title":"x"}' })).status).toBe(403);
  } finally {
    config.login = true;
    config.publicUrl = '';
  }
});
