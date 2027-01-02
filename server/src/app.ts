import { existsSync, readFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { Hono } from 'hono';
import { compress } from 'hono/compress';
import { createApi } from './api.ts';
import { Auth } from './auth.ts';
import { config } from './config.ts';
import type { Context } from './context.ts';
import { Db } from './db.ts';
import { Items } from './items.ts';
import { createMcp } from './mcp.ts';
import { Notifier } from './notify.ts';
import { Projects } from './projects.ts';
import { Scheduler } from './scheduler.ts';
import { SettingsStore } from './settings.ts';

export function createContext(path: string): Context {
  const db = new Db(path);
  const settings = new SettingsStore(db);
  const items = new Items(db);
  const notifier = new Notifier(db, settings, () => items);
  items.onHappening = (h) => notifier.happened(h);
  return { db, settings, items, notifier, projects: new Projects(db) };
}

const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.txt': 'text/plain' };

const CSP = ["default-src 'self'", "img-src 'self' data: https:", "style-src 'self' 'unsafe-inline'", "script-src 'self'", "connect-src 'self'", "font-src 'self'", "frame-src 'self' https: http:", "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'"].join('; ');

export function createApp(ctx: Context) {
  const auth = new Auth(ctx.db);
  const scheduler = new Scheduler(ctx);
  const app = new Hono();
  app.use(async (c, next) => {
    await next();
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'no-referrer');
    c.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (!c.res.headers.has('Content-Security-Policy')) c.header('Content-Security-Policy', CSP);
  });
  app.use(compress());
  app.route('/api', createApi(ctx, auth, scheduler));
  app.route('/mcp', createMcp(ctx));
  app.get('/.well-known/*', (c) => c.text('Not found', 404));
  app.get('*', (c) => {
    let path: string;
    try {
      path = normalize(decodeURIComponent(c.req.path)).replace(/^([/\\]|\.\.)+/, '');
    } catch {
      return c.text('Not found', 404);
    }
    let file = join(config.webDir, path);
    if (!path || !file.startsWith(config.webDir) || !extname(file) || !existsSync(file)) {
      if (extname(path)) return c.text('Not found', 404);
      file = join(config.webDir, 'index.html');
      if (!existsSync(file)) return c.text('The web interface has not been built yet (npm run build).', 503);
    }
    return c.body(readFileSync(file), 200, { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream', 'Cache-Control': path.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' });
  });
  return { app, auth, scheduler };
}
