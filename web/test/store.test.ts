// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest';
import type { Item } from '../src/lib/api.ts';
import { store } from '../src/lib/store.svelte.ts';

const item = (id: number) => ({ id, source: 'issue', title: `I${id}`, status: 'open', meta: {}, priority: 0, reply: 0, returned: 0, unread: 1 }) as unknown as Item;
let sent: any[];

beforeEach(() => {
  sent = [];
  vi.stubGlobal('fetch', async (url: string, init: any) => {
    if (init.method === 'POST') sent.push([url, init.body && JSON.parse(init.body)]);
    if (url.endsWith('/actions')) return Response.json({ undo: 'u1', count: 1 });
    if (url.includes('/undo/')) return Response.json({ ok: true });
    if (url.includes('/items')) return Response.json({ total: 1, items: [item(2)] });
    return Response.json({ projects: [], modules: {}, counts: {} });
  });
  store.page = 'inbox';
  store.items = [item(1), item(2)];
  store.total = 2;
  store.toasts = [];
  store.filters.view = 'open';
});

it.each([['done'], ['waiting'], ['snooze', Date.now() + 1e6], ['priority', 3], ['project', null], ['read'], ['unread'], ['mute'], ['delete'], ['unbundle'], ['reopen'], ['bundle', 1], ['sorted']])('"%s" reaches the server and offers undo', async (action, value?: unknown) => {
  await store.act([1], action, value);
  expect(sent).toEqual([['/api/actions', { ids: [1], action, ...(value === undefined ? {} : { value }) }]]);
  expect(store.toasts.at(-1)).toMatchObject({ undo: 'u1' });
  expect(store.toasts.at(-1)!.text).toBeTruthy();
});

it('changes the list before the server answers', () => {
  void store.act([1], 'done');
  expect(store.items.map((i) => i.id)).toEqual([2]);
});

it('undo pressed right away waits for the action', async () => {
  void store.act([1], 'done');
  await store.undo();
  expect(sent.map(([u]) => u)).toEqual(['/api/actions', '/api/undo/u1']);
});

it('keeps an entry in "To sort" until project and priority are there', () => {
  store.filters.view = 'sort';
  store.items = [{ ...item(1), project_id: null, repo_id: null }, { ...item(2), project_id: 1, repo_id: null }];
  void store.act([1, 2], 'priority', 2);
  expect(store.items.map((i) => i.id)).toEqual([1]);
  void store.act([1], 'project', 1);
  expect(store.items).toEqual([]);
});
