import type { Db } from './db.ts';
import { hashPassword, randomToken, safeEqual, sha256, verifyPassword } from './crypto.ts';
import { config } from './config.ts';
import { UserError } from './items.ts';

const LIFETIME = 30 * 86_400_000;

export class Auth {
  /** Needed once to create the account, so nobody else can grab a fresh instance. */
  setupCode = config.setupCode || randomToken(6);
  private fails = new Map<string, { n: number; until: number }>();
  private hashing = 0;
  private decoy = hashPassword(randomToken());
  constructor(private db: Db) {}

  needsSetup() {
    return !config.demo && config.login && !this.db.get('SELECT 1 FROM users');
  }

  /**
   * Without a login, any website could point its own name at this server and read along
   * through the browser (DNS rebinding). So only names that belong to a private network work.
   */
  knownHost(host: string | undefined) {
    if (config.login || config.demo) return true;
    if (!URL.canParse(`http://${host}`)) return false;
    const name = new URL(`http://${host}`).hostname.replace(/\.$/, '');
    if (config.publicUrl && URL.canParse(config.publicUrl) && new URL(config.publicUrl).hostname === name) return true;
    return !name.includes('.') || /^[\d.]+$/.test(name) || /\.(local|localhost|lan|home|internal|home\.arpa|fritz\.box)$/.test(name);
  }

  private guard(ip: string) {
    const wait = Math.max(0, ...[ip, '*'].map((k) => (this.fails.get(k)?.until ?? 0) - Date.now()));
    if (wait > 0) throw new TooMany(Math.ceil(wait / 1000));
    if (this.hashing >= 3) throw new TooMany(2);
  }
  private failed(ip: string) {
    // Per address quickly, over all addresses only when it looks like a distributed attack.
    for (const [key, free] of [[ip, 5], ['*', 100]] as const) {
      const f = this.fails.get(key) ?? { n: 0, until: 0 };
      f.n = Date.now() - f.until > 3_600_000 && f.until ? 1 : f.n + 1;
      if (f.n >= free) f.until = Date.now() + Math.min(900_000, 5_000 * 2 ** Math.min(8, f.n - free));
      this.fails.set(key, f);
    }
    if (this.fails.size > 5000) this.fails.clear();
  }

  async setup(code: string, name: string, password: string, ip: string) {
    if (!this.needsSetup()) throw new UserError('Setup is already done');
    this.guard(ip);
    if (!safeEqual(code.trim(), this.setupCode)) {
      this.failed(ip);
      throw new UserError('wrong-code');
    }
    checkPassword(password);
    const hash = await hashPassword(password);
    if (!this.needsSetup()) throw new UserError('Setup is already done');
    return this.session(this.db.insert('users', { name: name.trim(), hash, created_at: Date.now() }));
  }

  async login(name: string, password: string, ip: string) {
    this.guard(ip);
    const u = this.db.get<{ id: number; hash: string }>('SELECT id, hash FROM users WHERE name = ? COLLATE NOCASE', name.trim());
    this.hashing++;
    try {
      // Unknown names take just as long as wrong passwords.
      const ok = await verifyPassword(password, u?.hash ?? (await this.decoy));
      if (!u || !ok) {
        this.failed(ip);
        throw new UserError('wrong-login');
      }
    } finally {
      this.hashing--;
    }
    this.fails.delete(ip);
    return this.session(u.id);
  }

  async changePassword(userId: number, old: string, next: string, ip: string) {
    this.guard(ip);
    const u = this.db.get<{ hash: string }>('SELECT hash FROM users WHERE id = ?', userId);
    if (!u || !(await verifyPassword(old, u.hash))) {
      this.failed(ip);
      throw new UserError('wrong-login');
    }
    checkPassword(next);
    this.db.run('UPDATE users SET hash = ? WHERE id = ?', await hashPassword(next), userId);
    this.db.run('DELETE FROM sessions WHERE user_id = ?', userId);
    return this.session(userId);
  }

  private session(userId: number) {
    const token = randomToken();
    const now = Date.now();
    this.db.insert('sessions', { token_hash: sha256(token), user_id: userId, created_at: now, expires_at: now + LIFETIME });
    return token;
  }
  check(token: string | undefined) {
    if (!token) return null;
    const now = Date.now();
    const s = this.db.get<{ user_id: number; expires_at: number; name: string }>('SELECT s.user_id, s.expires_at, u.name FROM sessions s JOIN users u ON u.id = s.user_id WHERE token_hash = ? AND expires_at > ?', sha256(token), now);
    if (!s) return null;
    const renew = s.expires_at - now < LIFETIME - 86_400_000;
    if (renew) this.db.run('UPDATE sessions SET expires_at = ? WHERE token_hash = ?', now + LIFETIME, sha256(token));
    return { id: s.user_id, name: s.name, renew };
  }
  logout(token: string | undefined) {
    if (token) this.db.run('DELETE FROM sessions WHERE token_hash = ?', sha256(token));
  }
}

export class TooMany extends Error {
  constructor(readonly seconds: number) {
    super('too-many');
  }
}

function checkPassword(p: string) {
  if (p.length < 10 || p.length > 200) throw new UserError('weak-password');
}
