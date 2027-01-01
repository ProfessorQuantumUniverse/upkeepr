import { createContext } from '../src/app.ts';
import { vi } from 'vitest';

export const context = () => createContext(':memory:');

/** Replaces fetch. Every request is recorded, unknown addresses fail. */
export function mockFetch(routes: (url: URL, init: RequestInit) => unknown) {
  const calls: { url: string; method: string; headers: Record<string, string>; body?: any }[] = [];
  vi.stubGlobal('fetch', async (u: string, init: RequestInit = {}) => {
    calls.push({ url: u, method: init.method ?? 'GET', headers: init.headers as any, body: init.body });
    const r = routes(new URL(u), init);
    if (r instanceof Response) return r;
    return r === undefined ? new Response('{}', { status: 404 }) : Response.json(r);
  });
  return calls;
}
