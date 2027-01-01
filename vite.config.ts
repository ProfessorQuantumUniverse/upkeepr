import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig, type Plugin } from 'vite';
import { readFileSync } from 'node:fs';

const brand = JSON.parse(readFileSync(new URL('./brand/brand.json', import.meta.url), 'utf8'));

/** Name, logo and colors come from brand/ only. This puts them where the browser expects them. */
function branding(): Plugin {
  const manifest = {
    name: brand.name, short_name: brand.name, description: brand.tagline.en, start_url: '/', scope: '/', display: 'standalone', background_color: brand.themeColor, theme_color: brand.themeColor,
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png' }, { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icon-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }, { src: '/logo.svg', sizes: 'any', type: 'image/svg+xml' },
    ],
  };
  const files: Record<string, () => string | Buffer> = {
    'logo.svg': () => readFileSync('brand/logo.svg'), 'manifest.webmanifest': () => JSON.stringify(manifest),
    ...Object.fromEntries(['icon-192.png', 'icon-512.png', 'icon-maskable.png', 'apple-touch-icon.png'].map((f) => [f, () => readFileSync(`brand/${f}`)])),
  };
  return {
    name: 'branding',
    transformIndexHtml: (html) => html.replaceAll('%NAME%', brand.name).replaceAll('%COLOR%', brand.themeColor),
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const f = files[(req.url ?? '').slice(1).split('?')[0]!];
        if (!f) return next();
        if (req.url!.includes('.svg')) res.setHeader('Content-Type', 'image/svg+xml');
        res.end(f());
      });
    },
    generateBundle() {
      for (const [fileName, source] of Object.entries(files)) this.emitFile({ type: 'asset', fileName, source: source() });
    },
  };
}

export default defineConfig({
  root: 'web',
  plugins: [svelte(), branding()],
  build: { outDir: '../dist/web', emptyOutDir: true, target: 'es2022', assetsInlineLimit: 0 },
  server: { port: 5173, proxy: { '/api': { target: 'http://localhost:8080' } } },
  test: { env: { SECRET_KEY: 'test' }, root: '.', include: ['server/test/**/*.test.ts', 'web/test/**/*.test.ts', 'worker/test/**/*.test.ts'], environment: 'node' },
} as any);
