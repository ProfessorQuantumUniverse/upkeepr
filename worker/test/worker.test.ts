import { expect, it } from 'vitest';
// @ts-expect-error plain JavaScript
import worker from '../src/index.js';

const kv = () => {
  const m = new Map<string, { v: ArrayBuffer; metadata: object }>();
  return {
    put: async (k: string, v: ArrayBuffer, o: any) => void m.set(k, { v, metadata: o.metadata }), delete: async (k: string) => void m.delete(k),
    get: async (k: string) => m.get(k)?.v ?? null, list: async () => ({ keys: [...m].map(([name, x]) => ({ name, metadata: x.metadata })) }),
  };
};
const call = (env: object, path: string, method = 'GET', secret = 's') => worker.fetch(new Request(`https://w.example${path}`, { method, headers: { Authorization: `Bearer ${secret}` } }), env);

it('stores, lists, returns and deletes mails', async () => {
  const env = { SECRET: 's', MAILS: kv() };
  await worker.email({ raw: new Response('From: a@b.c\r\n\r\nhi').body, to: 'inbox@example.org' }, env);
  const { mails } = await (await call(env, '/mails')).json();
  expect(mails).toEqual([expect.objectContaining({ to: 'inbox@example.org', size: 17 })]);
  expect(await (await call(env, `/mails/${mails[0].id}`)).text()).toContain('hi');
  await call(env, `/mails/${mails[0].id}`, 'DELETE');
  expect((await call(env, `/mails/${mails[0].id}`)).status).toBe(404);
});

it('needs the secret, also when none is configured', async () => {
  expect((await call({ SECRET: 's', MAILS: kv() }, '/mails', 'GET', 'x')).status).toBe(401);
  expect((await call({ MAILS: kv() }, '/mails', 'GET', '')).status).toBe(401);
  expect((await call({ MAILS: kv() }, '/mails', 'GET', 'undefined')).status).toBe(401);
});
