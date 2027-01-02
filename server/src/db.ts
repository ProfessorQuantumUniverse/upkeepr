import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';

/**
 * Every entry of `migrations` runs exactly once, in order. Never edit an
 * existing entry after a release, only append.
 */
const migrations = [
  `
  CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, hash TEXT NOT NULL, created_at INTEGER NOT NULL);
  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL
  );
  CREATE TABLE projects (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL, hidden INTEGER NOT NULL DEFAULT 0,
    aliases TEXT NOT NULL DEFAULT '[]', fdroid_id TEXT, play_id TEXT, release_repo INTEGER, created_at INTEGER NOT NULL
  );
  CREATE TABLE repos (
    id INTEGER PRIMARY KEY, gh_id INTEGER UNIQUE, full_name TEXT NOT NULL, project_id INTEGER NOT NULL REFERENCES projects(id),
    private INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0, fork INTEGER NOT NULL DEFAULT 0,
    gone INTEGER NOT NULL DEFAULT 0, cursor TEXT, full_scan_at INTEGER NOT NULL DEFAULT 0,
    stars_backfilled INTEGER NOT NULL DEFAULT 0, last_error TEXT
  );
  -- AUTOINCREMENT: an id is never used twice, so undoing a deletion always finds its place free.
  CREATE TABLE items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source TEXT NOT NULL CHECK (source IN ('issue','pr','mail','review','manual','todo','security','crash')),
    ext_id TEXT, project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
    repo_id INTEGER REFERENCES repos(id) ON DELETE SET NULL,
    number INTEGER, title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', html TEXT, url TEXT,
    author TEXT, mine INTEGER NOT NULL DEFAULT 0, bot INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','waiting','snoozed','done')),
    done_reason TEXT, done_at INTEGER, snooze_until INTEGER, snooze_release TEXT,
    priority INTEGER NOT NULL DEFAULT 0, due TEXT,
    unread INTEGER NOT NULL DEFAULT 1, reply INTEGER NOT NULL DEFAULT 0, returned INTEGER NOT NULL DEFAULT 0,
    upstream TEXT, notes TEXT NOT NULL DEFAULT '', parent_id INTEGER REFERENCES items(id) ON DELETE SET NULL,
    meta TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL, activity_at INTEGER NOT NULL,
    last_by TEXT, UNIQUE (source, ext_id)
  );
  CREATE INDEX items_list ON items(status, bot, parent_id);
  CREATE INDEX items_parent ON items(parent_id);
  CREATE TABLE messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT, item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    ext_id TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'comment', author TEXT, mine INTEGER NOT NULL DEFAULT 0,
    bot INTEGER NOT NULL DEFAULT 0, body TEXT NOT NULL DEFAULT '', html TEXT, url TEXT, created_at INTEGER NOT NULL,
    UNIQUE (item_id, ext_id)
  );
  CREATE TABLE attachments (
    id INTEGER PRIMARY KEY AUTOINCREMENT, item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
    message_id INTEGER REFERENCES messages(id) ON DELETE CASCADE,
    name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, data BLOB
  );
  CREATE INDEX attachments_item ON attachments(item_id);
  CREATE TABLE mail_ids (message_id TEXT PRIMARY KEY, item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE);
  CREATE TABLE templates (id INTEGER PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE versions (
    id INTEGER PRIMARY KEY, project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    repo_id INTEGER REFERENCES repos(id) ON DELETE CASCADE,
    store TEXT NOT NULL CHECK (store IN ('github','fdroid','play')), version TEXT NOT NULL, code INTEGER,
    prerelease INTEGER NOT NULL DEFAULT 0, url TEXT, published_at INTEGER, first_seen INTEGER NOT NULL,
    downloads INTEGER NOT NULL DEFAULT 0, listed INTEGER NOT NULL DEFAULT 1
  );
  CREATE UNIQUE INDEX versions_key ON versions(project_id, store, version, coalesce(repo_id, 0));
  CREATE TABLE metrics (
    repo_id INTEGER NOT NULL REFERENCES repos(id) ON DELETE CASCADE, metric TEXT NOT NULL, day TEXT NOT NULL,
    value INTEGER NOT NULL, PRIMARY KEY (repo_id, metric, day)
  ) WITHOUT ROWID;
  CREATE TABLE module_status (
    module TEXT PRIMARY KEY, last_run INTEGER, last_ok INTEGER, error TEXT, failures INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE outbox (
    id INTEGER PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, click TEXT,
    priority INTEGER NOT NULL DEFAULT 3, tries INTEGER NOT NULL DEFAULT 0, next_try INTEGER NOT NULL, created_at INTEGER NOT NULL
  );
  CREATE VIRTUAL TABLE search USING fts5(title, body, thread, tokenize = 'trigram remove_diacritics 1');
  `,
  `
  ALTER TABLE projects ADD COLUMN release_window TEXT;
  -- In which release: empty = by date, 'none' = not planned, otherwise the time of the release.
  ALTER TABLE items ADD COLUMN slot TEXT;
  `,
  `
  -- 1: stays without a priority or project on purpose, so it is not asked for again.
  ALTER TABLE items ADD COLUMN sorted INTEGER NOT NULL DEFAULT 0;
  `,
];

type Row = Record<string, any>;

export class Db {
  readonly raw: DatabaseSync;
  private cache = new Map<string, StatementSync>();
  private depth = 0;

  constructor(path: string) {
    this.raw = new DatabaseSync(path);
    this.raw.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA cache_size = -8000;');
    const version = (this.raw.prepare('PRAGMA user_version').get() as Row).user_version as number;
    if (version > migrations.length) throw new Error(`The database was written by a newer version (schema ${version}). Please update the app.`);
    for (let i = version; i < migrations.length; i++) {
      this.tx(() => {
        this.raw.exec(migrations[i]!);
        this.raw.exec(`PRAGMA user_version = ${i + 1}`);
      });
    }
  }

  private stmt(sql: string) {
    let s = this.cache.get(sql);
    if (!s) {
      s = this.raw.prepare(sql);
      if (this.cache.size > 300) this.cache.clear();
      this.cache.set(sql, s);
    }
    return s;
  }

  get<T = Row>(sql: string, ...args: SQLInputValue[]): T | undefined {
    return this.stmt(sql).get(...args) as T | undefined;
  }
  all<T = Row>(sql: string, ...args: SQLInputValue[]): T[] {
    return this.stmt(sql).all(...args) as T[];
  }
  run(sql: string, ...args: SQLInputValue[]) {
    const r = this.stmt(sql).run(...args);
    return { changes: Number(r.changes), id: Number(r.lastInsertRowid) };
  }

  insert(table: string, row: Record<string, SQLInputValue>) {
    const keys = Object.keys(row);
    return this.run(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`, ...Object.values(row)).id;
  }
  /** Column names come from our own code only, never from a request. */
  update(table: string, id: number, row: Record<string, SQLInputValue>) {
    const keys = Object.keys(row);
    if (!keys.length) return 0;
    return this.run(`UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, ...Object.values(row), id).changes;
  }

  tx<T>(fn: () => T): T {
    if (this.depth > 0) return fn();
    this.raw.exec('BEGIN IMMEDIATE');
    this.depth++;
    try {
      const r = fn();
      this.raw.exec('COMMIT');
      return r;
    } catch (e) {
      this.raw.exec('ROLLBACK');
      throw e;
    } finally {
      this.depth--;
    }
  }

  close() {
    this.cache.clear();
    this.raw.close();
  }
}
