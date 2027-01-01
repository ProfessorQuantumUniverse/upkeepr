/**
 * Receives mails through Cloudflare Email Routing and keeps them until the
 * dashboard picks them up. Nothing is opened to the outside on your server.
 */
const encoder = new TextEncoder();
const json = (data, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });

async function allowed(request, secret) {
  if (!secret) return false;
  const given = (request.headers.get('Authorization') ?? '').replace(/^Bearer /, '');
  const [a, b] = await Promise.all([given, secret].map((s) => crypto.subtle.digest('SHA-256', encoder.encode(s))));
  const x = new Uint8Array(a);
  const y = new Uint8Array(b);
  return x.reduce((diff, v, i) => diff | (v ^ y[i]), 0) === 0;
}

export default {
  async email(message, env) {
    const raw = await new Response(message.raw).arrayBuffer();
    const id = `${Date.now()}-${crypto.randomUUID()}`;
    // Anything the dashboard does not fetch within 30 days is deleted.
    await env.MAILS.put(id, raw, { expirationTtl: 30 * 86_400, metadata: { to: message.to.slice(0, 300), size: raw.byteLength } });
    // Optional copy to your normal mailbox. It has to be a verified address.
    if (env.FORWARD_TO) await message.forward(env.FORWARD_TO);
  },

  async fetch(request, env) {
    if (!(await allowed(request, env.SECRET))) return json({ error: 'unauthorized' }, 401);
    const { pathname } = new URL(request.url);
    if (pathname === '/mails' && request.method === 'GET') {
      const { keys } = await env.MAILS.list({ limit: 200 });
      return json({ mails: keys.map((k) => ({ id: k.name, ...k.metadata, received: Number(k.name.split('-')[0]) })) });
    }
    const id = /^\/mails\/([\w-]+)$/.exec(pathname)?.[1];
    if (!id) return json({ error: 'not-found' }, 404);
    if (request.method === 'DELETE') {
      await env.MAILS.delete(id);
      return json({ ok: true });
    }
    if (request.method !== 'GET') return json({ error: 'method' }, 405);
    const raw = await env.MAILS.get(id, 'stream');
    return raw ? new Response(raw, { headers: { 'Content-Type': 'message/rfc822', 'Cache-Control': 'no-store' } }) : json({ error: 'not-found' }, 404);
  },
};
