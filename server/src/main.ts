import { serve } from '@hono/node-server';
import brand from '../../brand/brand.json' with { type: 'json' };
import { createApp, createContext } from './app.ts';
import { config, dataPath } from './config.ts';
import { seedDemo } from './demo.ts';

const ctx = createContext(config.demo ? ':memory:' : dataPath('app.sqlite'));
if (config.demo) seedDemo(ctx);
const { app, auth, scheduler } = createApp(ctx);

const server = serve({ fetch: app.fetch, port: config.port, hostname: config.host }, (i) => {
  console.log(`${brand.name} is running on port ${i.port}${config.demo ? ' (demo mode, nothing is saved)' : ''}`);
  if (!config.login && !config.demo) console.log('\n  The login is switched off (LOGIN=false). Everyone who can reach this port can see and change everything.\n');
  if (auth.needsSetup()) console.log(`\n  Open the web interface to create your account.\n  Setup code: ${auth.setupCode}\n`);
});
// Longer than the usual idle time of reverse proxies, so they never pick a connection that is just closing.
(server as import('node:http').Server).keepAliveTimeout = 75_000;
scheduler.start();

let stopping = false;
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, async () => {
    if (stopping) return;
    stopping = true;
    server.close();
    await scheduler.stop();
    ctx.db.close();
    process.exit(0);
  });
}
