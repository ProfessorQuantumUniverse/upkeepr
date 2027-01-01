import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

const env = process.env;
const bool = (v: string | undefined) => /^(1|true|yes|on)$/i.test(v ?? '');

export const config = {
  port: Number(env.PORT || 8080),
  host: env.HOST || '0.0.0.0',
  dataDir: resolve(env.DATA_DIR || './data'),
  webDir: resolve(env.WEB_DIR || './dist/web'),
  /** External address, used for links in notifications and for Secure cookies. */
  publicUrl: (env.PUBLIC_URL || '').replace(/\/+$/, ''),
  /** Only then are X-Forwarded-* headers believed. */
  trustProxy: bool(env.TRUST_PROXY),
  demo: bool(env.DEMO),
  /** On unless it is clearly switched off, so a typo never opens the door. */
  login: !/^(0|false|no|off)$/i.test((env.LOGIN ?? '').trim()),
  secretKey: env.SECRET_KEY || '',
  setupCode: env.SETUP_CODE || '',
};

export function dataPath(...parts: string[]) {
  mkdirSync(config.dataDir, { recursive: true });
  return join(config.dataDir, ...parts);
}
