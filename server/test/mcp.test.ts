import { beforeEach, expect, it } from 'vitest';
import { createApp, createContext } from '../src/app.ts';
import { isLocal, newMcpToken } from '../src/mcp.ts';

let ctx: ReturnType<typeof createContext>;
let app: ReturnType<typeof createApp>['app'];
let token = '';
let p: number;
const post = (body: unknown, headers: Record<string, string> = {}, from = '192.168.1.5') =>
  app.request('/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...headers }, body: JSON.stringify(body) }, { incoming: { socket: { remoteAddress: from, remotePort: 1, remoteFamily: 'IPv4' } } });
const rpc = async (method: string, params?: unknown) => ((await (await post({ jsonrpc: '2.0', id: 1, method, params })).json()) as any).result;
const tool = async (name: string, args: object = {}) => {
  const r = await rpc('tools/call', { name, arguments: args });
  return r.isError ? r.content[0].text : JSON.parse(r.content[0].text);
};
const add = (source: 'issue' | 'security', number: number, title: string, more: object = {}) => ctx.items.receive({ source, extId: String(number), number, projectId: p, title, body: `text of ${title}`, author: 'ann', upstream: 'open', createdAt: Date.now() - 1000, ...more }).id;

beforeEach(() => {
  ctx = createContext(':memory:');
  app = createApp(ctx).app;
  p = ctx.projects.create('App');
  ctx.settings.set('mcp', { enabled: true });
  token = newMcpToken(ctx);
});
const plan = () => {
  const day = new Date(Date.now() + 3 * 86_400_000);
  ctx.db.update('projects', p, { release_window: JSON.stringify({ day: day.getUTCDay(), time: '12:00', cutoffDay: (day.getUTCDay() + 6) % 7, cutoffTime: '12:00', every: 1, anchor: day.toISOString().slice(0, 10), tz: 'UTC', since: Date.now() }) });
};

it('is closed unless it is switched on, local and the token is right', async () => {
  const ping = { jsonrpc: '2.0', id: 1, method: 'ping' };
  expect((await post(ping)).status).toBe(200);
  expect((await post(ping, { Authorization: 'Bearer nope' })).status).toBe(401);
  expect((await post(ping, { Authorization: '' })).status).toBe(401);
  expect((await post(ping, {}, '203.0.113.9')).status).toBe(403);
  expect((await post(ping, { 'X-Forwarded-For': '203.0.113.9, 192.168.1.2' })).status).toBe(403);
  expect((await post(ping, { 'CF-Connecting-IP': '203.0.113.9' })).status).toBe(403);
  expect((await post(ping, { Origin: 'https://evil.example' })).status).toBe(403);
  const old = token;
  token = newMcpToken(ctx);
  expect((await post(ping, { Authorization: `Bearer ${old}` })).status).toBe(401);
  ctx.settings.set('mcp', { enabled: false });
  expect((await post(ping)).status).toBe(404);
  expect(JSON.stringify(ctx.db.all('SELECT * FROM kv'))).not.toContain(token);
});

it('knows local addresses', () => {
  for (const ip of ['127.0.0.1', '::1', '::ffff:172.18.0.1', '10.1.2.3', '192.168.0.9', '100.100.1.1', 'fd00::1', 'fe80::1%eth0']) expect(isLocal(ip), ip).toBe(true);
  for (const ip of ['', '8.8.8.8', '172.32.0.1', '100.128.0.1', '2001:db8::1', '10.evil', '192.169.1.1']) expect(isLocal(ip), ip).toBe(false);
});

it('speaks the protocol and offers only tools that read', async () => {
  expect(await rpc('initialize', { protocolVersion: '2025-06-18' })).toMatchObject({ protocolVersion: '2025-06-18', capabilities: { tools: {} } });
  expect((await post({ jsonrpc: '2.0', method: 'notifications/initialized' })).status).toBe(202);
  const { tools } = await rpc('tools/list');
  expect(tools.every((t: any) => t.annotations.readOnlyHint && t.inputSchema.type === 'object')).toBe(true);
  expect(((await (await post({ jsonrpc: '2.0', id: 2, method: 'nope' })).json()) as any).error.code).toBe(-32601);
  expect((await app.request('/mcp', {}, { incoming: { socket: { remoteAddress: '127.0.0.1' } } })).status).toBe(401);
});

it('returns everything for the next release without changing anything', async () => {
  expect(await tool('get_release', { project: 'app' })).toMatch(/no fixed release dates/);
  plan();
  const a = add('issue', 1, 'one', { meta: { labels: ['bug'] } });
  add('issue', 2, 'two', { upstream: 'closed', closedAt: Date.now() });
  add('security', 3, 'secret hole');
  ctx.items.edit(a, { notes: 'mine' });
  const before = [ctx.items.revision, ctx.db.all('SELECT * FROM items')];
  const [r] = await tool('get_release', { project: 'app' });
  expect(r).toMatchObject({ project: 'App', open: [{ id: a, number: 1, text: 'text of one', notes: 'mine', labels: ['bug'] }], finished: [{ title: 'two' }], hiddenSecurityReports: 1 });
  expect((await tool('get_release', { which: 'following' }))[0].open).toEqual([]);
  expect(await tool('get_entry', { project: 'App', number: 1 })).toMatchObject({ id: a, text: 'text of one', plannedFor: r.release });
  expect((await tool('list_entries', { search: 'text' })).total).toBe(2);
  expect(await tool('list_projects')).toMatchObject([{ name: 'App', nextRelease: r.release }]);
  expect([ctx.items.revision, ctx.db.all('SELECT * FROM items')]).toEqual(before);
});

it('keeps private security reports back until they are allowed', async () => {
  plan();
  const id = add('security', 3, 'secret hole');
  for (const [name, args] of [['get_release', {}], ['list_entries', { view: 'all' }], ['list_entries', { search: 'secret' }], ['get_entry', { id }]] as const) expect(JSON.stringify(await tool(name, args)), name).not.toContain('secret hole');
  ctx.settings.set('mcp', { security: true });
  expect((await tool('get_entry', { id })).title).toBe('secret hole');
});

it('explains wrong questions', async () => {
  expect(await tool('list_entries', { project: 'nope' })).toMatch(/There are: App/);
  expect(await tool('list_entries', { priority: 'urgent' })).toMatch(/none, low, medium, high/);
  expect(await tool('get_entry', { id: 999 })).toMatch(/does not exist/);
  expect(await tool('get_entry')).toMatch(/Needs an id/);
});
