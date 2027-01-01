import { build } from 'esbuild';

await build({
  entryPoints: ['server/src/main.ts'], outfile: 'dist/server.mjs', bundle: true, platform: 'node', format: 'esm', target: 'node22', minify: true, legalComments: 'none',
  // Some dependencies are CommonJS and expect require().
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
