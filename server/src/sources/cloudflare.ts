import type { Context } from '../context.ts';
import { importMail } from './mail.ts';
import { PartialError, request, SourceError } from './http.ts';

interface Pending { id: string; to: string; size: number; received: number }

export async function call(cfg: { url: string; secret: string }, path: string, method = 'GET') {
  if (!/^https:\/\//i.test(cfg.url) && !/^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(cfg.url)) throw new SourceError('The worker address must start with https://');
  const res = await request(cfg.url.replace(/\/+$/, '') + path, { method, headers: { Authorization: `Bearer ${cfg.secret}` } }, 60_000);
  if (res.status === 401) throw new SourceError('The worker rejected the secret', 401);
  if (!res.ok && !(res.status === 404 && path !== '/mails')) throw new SourceError(`The mail worker answered with ${res.status}`, res.status);
  return res;
}

export async function syncCloudflare(ctx: Context) {
  const cfg = ctx.settings.get('cloudflare');
  const { mails } = (await (await call(cfg, '/mails')).json()) as { mails: Pending[] };
  const broken: string[] = [];
  for (const m of mails) {
    const res = await call(cfg, `/mails/${encodeURIComponent(m.id)}`);
    if (res.status === 404) continue;
    try {
      await importMail(ctx, await res.arrayBuffer(), { to: m.to, fallbackId: m.id });
    } catch (e: any) {
      // One unreadable mail must not block the ones behind it. It stays in the worker.
      broken.push(`${m.id}: ${e.message}`);
      continue;
    }
    // Only removed from the worker after it is safely stored here.
    await call(cfg, `/mails/${encodeURIComponent(m.id)}`, 'DELETE');
  }
  if (broken.length) throw new PartialError(`Could not read ${broken.length} mail(s): ${broken[0]}`);
}
