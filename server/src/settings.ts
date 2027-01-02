import type { Db } from './db.ts';
import { seal, unseal } from './crypto.ts';

export const NOTIFY_KINDS = ['issue', 'pr', 'reply', 'mail', 'review', 'security', 'crash', 'release', 'error'] as const;
export const BLOCKS = ['attention', 'due', 'replies', 'plan', 'top', 'projects', 'soon', 'waiting'] as const;
export type NotifyKind = (typeof NOTIFY_KINDS)[number];

const defaults = {
  general: {
    language: 'en' as 'en' | 'de',
    timezone: '',
    /** Extra GitHub logins that belong to the maintainer. */
    myLogins: [] as string[],
    myAddresses: [] as string[],
    /** Extra logins or mail addresses treated like bots. */
    bots: [] as string[],
  },
  github: { enabled: false, token: '', interval: 5, organizations: false, extraRepos: [] as string[], traffic: false, security: false },
  fdroid: { enabled: true, interval: 120 },
  play: { enabled: false, serviceAccount: '', interval: 60, reviews: true, releases: true, goodDone: false, crashes: false, crashUsers: 3 },
  cloudflare: { enabled: false, url: '', secret: '', interval: 3 },
  imap: { enabled: false, host: '', port: 993, secure: true, user: '', password: '', folder: 'INBOX', after: 'seen' as 'seen' | 'delete', interval: 3 },
  ntfy: {
    enabled: false,
    url: 'https://ntfy.sh',
    topic: '',
    auth: 'none' as 'none' | 'token' | 'basic',
    user: '',
    secret: '',
    kinds: { issue: true, pr: true, reply: true, mail: true, review: true, security: true, crash: true, release: true, error: true } as Record<NotifyKind, boolean>,
    badStars: 2,
    digest: true,
    digestTime: '08:00',
  },
  /** What the page "Today" shows, in this order. */
  today: { blocks: [...BLOCKS] as string[] },
  /** Read access for an AI assistant. Only a hash of the token is kept, in `mcp.token`. */
  mcp: { enabled: false, security: false },
  dashboards: { list: [] as { title: string; url: string }[] },
};

export type Settings = typeof defaults;
export type Module = keyof Settings;

const SECRETS: Partial<Record<Module, string>> = { github: 'token', play: 'serviceAccount', cloudflare: 'secret', imap: 'password', ntfy: 'secret' };
export const isModule = (m: string): m is Module => Object.hasOwn(defaults, m);

/** Accepts only known keys with the type of the default value. */
function merge(base: any, patch: any): any {
  const out = structuredClone(base);
  if (!patch || typeof patch !== 'object') return out;
  for (const k of Object.keys(base)) {
    const b = base[k];
    const p = patch[k];
    if (p === undefined) continue;
    if (Array.isArray(b)) {
      if (Array.isArray(p)) out[k] = p;
    } else if (b && typeof b === 'object') out[k] = merge(b, p);
    else if (typeof p === typeof b && !(typeof p === 'number' && !Number.isFinite(p))) out[k] = p;
  }
  return out;
}

export class SettingsStore {
  private cache = new Map<string, any>();
  constructor(private db: Db) {}

  get<M extends Module>(module: M): Settings[M] {
    let v = this.cache.get(module);
    if (!v) {
      const row = this.db.get<{ value: string }>('SELECT value FROM kv WHERE key = ?', `settings.${module}`);
      v = merge(defaults[module], row ? JSON.parse(row.value) : {});
      const s = SECRETS[module];
      if (s && v[s]) v[s] = unseal(v[s]) ?? '';
      this.cache.set(module, v);
    }
    return v;
  }

  /** An empty secret in the patch means "keep the stored one", null clears it. */
  set<M extends Module>(module: M, patch: Record<string, any>) {
    const current = this.get(module) as any;
    const s = SECRETS[module];
    const p = { ...patch };
    if (s) {
      if (p[s] === null) p[s] = '';
      else if (!p[s]) delete p[s];
      else if (typeof p[s] === 'string') p[s] = p[s].trim();
    }
    const next = merge(current, p);
    if ('interval' in next) next.interval = Math.min(1440, Math.max(1, Math.round(next.interval)));
    this.cache.delete(module);
    const stored = s && next[s] ? { ...next, [s]: seal(next[s]) } : next;
    this.putKv(`settings.${module}`, JSON.stringify(stored));
  }

  /** What the browser may see: secrets are replaced by a has-flag. */
  public() {
    const out: any = {};
    for (const m of Object.keys(defaults) as Module[]) {
      const v: any = { ...this.get(m) };
      const s = SECRETS[m];
      if (s) {
        v.hasSecret = !!v[s];
        v[s] = '';
      }
      if (m === 'mcp') v.hasToken = !!this.getKv('mcp.token');
      out[m] = v;
    }
    return out;
  }

  getKv(key: string) {
    return this.db.get<{ value: string }>('SELECT value FROM kv WHERE key = ?', key)?.value;
  }
  putKv(key: string, value: string) {
    this.db.run('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', key, value);
  }
}
