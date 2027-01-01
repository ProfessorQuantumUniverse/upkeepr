import { type Context, isBotLogin } from '../context.ts';
import type { Repo } from '../projects.ts';
import { isPrerelease } from '../text.ts';
import { lasting, PartialError, request, SourceError } from './http.ts';

const API = 'https://api.github.com';
const DAY = 86_400_000;

/**
 * Read-only by construction: this class can only send GET requests, and only
 * to the GitHub API. Keep it that way.
 */
export class GitHub {
  constructor(private token: string) {}

  async get<T = any>(path: string): Promise<{ data: T; next: string | null }> {
    const url = path.startsWith('/') ? API + path : path;
    if (new URL(url).origin !== API) throw new SourceError('Unexpected GitHub address');
    const res = await request(url, {
      method: 'GET',
      headers: { Authorization: `Bearer ${this.token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
    });
    if (!res.ok) {
      const limited = res.status === 429 || (res.status === 403 && (res.headers.get('x-ratelimit-remaining') === '0' || res.headers.has('retry-after')));
      await res.body?.cancel();
      if (limited) {
        const after = Number(res.headers.get('retry-after')) * 1000;
        throw new SourceError('GitHub rate limit reached, continuing later', 429, after ? Date.now() + after : Number(res.headers.get('x-ratelimit-reset')) * 1000 || Date.now() + 600_000);
      }
      const hint = res.status === 401 ? 'The GitHub token is invalid or has expired' : res.status === 403 ? 'The GitHub token lacks a permission' : res.status === 404 ? 'Not found, or the token has no access' : 'GitHub reported an error';
      throw new SourceError(`${hint} (${res.status}, ${new URL(url).pathname})`, res.status);
    }
    const next = /<([^>]+)>;\s*rel="next"/.exec(res.headers.get('link') ?? '')?.[1] ?? null;
    return { data: (await res.json()) as T, next };
  }

  async all<T = any>(path: string, maxPages = 50): Promise<T[]> {
    const out: T[] = [];
    let url: string | null = path;
    for (let n = 0; url && n < maxPages; n++) {
      const r: { data: T[]; next: string | null } = await this.get<T[]>(url);
      out.push(...r.data);
      url = r.next;
    }
    return out;
  }
}

const OPEN_PAGES = 100;
const ms = (s: string | null | undefined) => (s ? Date.parse(s) : 0);

export async function syncGitHub(ctx: Context) {
  const cfg = ctx.settings.get('github');
  const gh = new GitHub(cfg.token);
  const { data: user } = await gh.get<{ login: string }>('/user');
  const logins = new Set([user.login, ...ctx.settings.get('general').myLogins].map((l) => l.toLowerCase()));
  ctx.settings.putKv('github.login', user.login);

  const found = await gh.all(`/user/repos?per_page=100&affiliation=owner${cfg.organizations ? ',organization_member' : ''}`);
  const errors: string[] = [];
  for (const name of cfg.extraRepos) {
    if (!/^[\w.-]+\/[\w.-]+$/.test(name)) continue;
    try {
      found.push((await gh.get(`/repos/${name}`)).data);
    } catch (e: any) {
      if (e.status !== 404 && e.status !== 403) throw e;
      errors.push(`${name}: ${e.message}`);
      // Keep the repository as it is instead of treating it as removed.
      const known = ctx.projects.repos().find((r) => r.full_name.toLowerCase() === name.toLowerCase());
      if (known?.gh_id) found.push({ id: known.gh_id, full_name: known.full_name, name: known.full_name.split('/')[1], private: !!known.private, archived: !!known.archived, fork: !!known.fork });
    }
  }
  ctx.projects.discover(found);

  const hidden = new Set(ctx.projects.all().filter((p) => p.hidden).map((p) => p.id));
  let temporary = 0;
  let worked = 0;
  const meta = new Map(found.map((r: any) => [r.id, r]));
  for (const repo of ctx.projects.repos()) {
    if (repo.gone || hidden.has(repo.project_id) || !repo.gh_id) continue;
    try {
      await syncRepo(ctx, gh, repo, logins);
      await syncReleases(ctx, gh, repo, meta.get(repo.gh_id));
      if (cfg.security) await syncSecurity(ctx, gh, repo, logins, errors);
      await syncStats(ctx, gh, repo, meta.get(repo.gh_id), cfg.traffic, errors);
      worked++;
      if (repo.last_error) ctx.db.update('repos', repo.id, { last_error: null });
    } catch (e: any) {
      if (e.status === 429 || e.status === 401) throw e;
      ctx.db.update('repos', repo.id, { last_error: e.message });
      errors.push(`${repo.full_name}: ${e.message}`);
      if (!lasting(e)) temporary++;
    }
  }
  ctx.items.touch();
  if (errors.length) throw new (temporary && !worked ? SourceError : PartialError)(errors.slice(0, 3).join('\n') + (errors.length > 3 ? `\n+ ${errors.length - 3}` : ''));
}

async function syncRepo(ctx: Context, gh: GitHub, repo: Repo, me: Set<string>) {
  const base = `/repos/${repo.full_name}`;
  const first = !repo.cursor;
  const started = Date.now();
  const since = first ? '' : `&since=${encodeURIComponent(repo.cursor!)}`;
  const fullScan = first || started - repo.full_scan_at > DAY;
  const who = (u: any) => ({ author: u?.login ?? 'ghost', mine: me.has((u?.login ?? '').toLowerCase()), bot: isBotLogin(ctx, u?.login, u?.type) });

  const issues = first ? [] : await gh.all(`${base}/issues?state=all&per_page=100&sort=updated&direction=asc${since}`);
  const open = fullScan ? await gh.all(`${base}/issues?state=open&per_page=100`, OPEN_PAGES) : [];
  const seen = new Map<number, any>();
  for (const i of [...issues, ...open]) seen.set(i.id, i);

  const fresh = new Set<number>();
  const byNumber = new Map<number, number>();
  for (const i of [...seen.values()].sort((a, b) => a.number - b.number)) {
    const r = ctx.items.receive({
      source: i.pull_request ? 'pr' : 'issue', extId: String(i.id), projectId: repo.project_id, repoId: repo.id, number: i.number,
      title: i.title, body: i.body ?? '', url: i.html_url, ...who(i.user), upstream: i.state === 'closed' ? 'closed' : 'open',
      closedAt: i.closed_at ? ms(i.closed_at) : null, createdAt: ms(i.created_at),
      meta: { labels: (i.labels ?? []).map((l: any) => (typeof l === 'string' ? l : l.name)), draft: !!i.draft, merged: !!i.pull_request?.merged_at, dropped: i.state === 'closed' && ['not_planned', 'duplicate'].includes(i.state_reason) },
    }, first);
    byNumber.set(i.number, r.id);
    if (r.isNew) fresh.add(r.id);
  }

  const messages: { item: number; m: Parameters<typeof ctx.items.receiveMessage>[1]; quiet: boolean }[] = [];
  const states: { item: number; patch: object }[] = [];
  const cursor = first ? 0 : Date.parse(repo.cursor!);
  const comment = (c: any, item: number, kind: 'comment' | 'review', quiet: boolean) =>
    messages.push({ item, quiet, m: { extId: `${kind}-${c.id}`, kind, ...who(c.user), body: c.body ?? '', url: c.html_url, createdAt: ms(c.created_at ?? c.submitted_at) } });
  const itemFor = (url: string) => {
    const n = Number(/\/(\d+)$/.exec(url ?? '')?.[1]);
    return byNumber.get(n) ?? ctx.db.get<{ id: number }>('SELECT id FROM items WHERE repo_id = ? AND number = ?', repo.id, n)?.id;
  };

  if (!first) {
    for (const c of await gh.all(`${base}/issues/comments?per_page=100${since}`)) {
      const item = itemFor(c.issue_url);
      // Edited old comments are listed too, but they are not news.
      if (item) comment(c, item, 'comment', ms(c.created_at) < cursor);
    }
    for (const c of await gh.all(`${base}/pulls/comments?per_page=100${since}`)) {
      const item = itemFor(c.pull_request_url);
      if (item) comment(c, item, 'review', ms(c.created_at) < cursor);
    }
  } else {
    // The first import reads existing threads one by one, for the most recent 300 at most.
    const withThread = [...seen.values()].filter((i) => i.comments > 0).sort((a, b) => ms(b.updated_at) - ms(a.updated_at)).slice(0, 300);
    for (const i of withThread) for (const c of await gh.all(`${base}/issues/${i.number}/comments?per_page=100`)) comment(c, byNumber.get(i.number)!, 'comment', true);
  }

  for (const i of seen.values()) {
    if (!i.pull_request || i.state === 'closed' || who(i.user).bot) continue;
    const id = byNumber.get(i.number)!;
    const known = JSON.parse(ctx.items.byId(id)!.meta) as { head?: string; seenUpdate?: string };
    if (known.seenUpdate === i.updated_at) continue;
    for (const r of await gh.all(`${base}/pulls/${i.number}/reviews?per_page=100`)) {
      if (r.state === 'PENDING' || (!r.body && r.state === 'COMMENTED')) continue;
      messages.push({ item: id, quiet: first, m: { extId: `state-${r.id}`, kind: 'review', ...who(r.user), body: r.body || { APPROVED: '✓ Approved', CHANGES_REQUESTED: 'Changes requested', DISMISSED: 'Review dismissed' }[r.state as string] || r.state, url: r.html_url, createdAt: ms(r.submitted_at) } });
    }
    if (first) for (const c of await gh.all(`${base}/pulls/${i.number}/comments?per_page=100`)) comment(c, id, 'review', true);
    const { data: pr } = await gh.get(`${base}/pulls/${i.number}`);
    // New commits are an answer too, e.g. after changes were requested.
    if (known.head && known.head !== pr.head.sha) {
      const commits = await gh.all(`${base}/pulls/${i.number}/commits?per_page=100`, 3);
      const last = commits.at(-1);
      const by = last?.committer?.login && last.committer.login !== 'web-flow' ? last.committer : (last?.author ?? i.user);
      messages.push({ item: id, quiet: false, m: { extId: `head-${pr.head.sha}`, kind: 'commits', ...who(by), body: last?.commit?.message?.split('\n')[0] ?? '', url: `${i.html_url}/commits`, createdAt: Math.min(started, ms(i.updated_at)) } });
    }
    states.push({ item: id, patch: { head: pr.head.sha, seenUpdate: i.updated_at, additions: pr.additions, deletions: pr.deletions, files: pr.changed_files } });
  }

  messages.sort((a, b) => a.m.createdAt - b.m.createdAt);

  // The list can shift while it is read, so every missing entry is looked up before it counts as gone.
  const gone: number[] = [];
  if (fullScan && open.length < 100 * OPEN_PAGES) {
    for (const i of ctx.items.missing(repo.id, new Set(open.map((o: any) => String(o.id)))).slice(0, 200)) {
      const now = await gh.get(`${base}/issues/${i.number}`).then((r) => r.data, (e) => {
        if (e.status === 404 || e.status === 410) return null;
        throw e;
      });
      if (!now || String(now.id) !== i.ext_id || now.state === 'closed') gone.push(i.id);
    }
  }

  // All or nothing: what was noted as seen must really have been stored.
  ctx.items.batch(() => {
    for (const x of messages) ctx.items.receiveMessage(x.item, x.m, { quiet: x.quiet, announce: !fresh.has(x.item) });
    for (const s of states) ctx.db.update('items', s.item, { meta: JSON.stringify({ ...JSON.parse(ctx.items.byId(s.item)!.meta), ...s.patch }) });
    for (const id of gone) ctx.items.closeGone(id);
    // A little overlap is harmless because everything is stored by id.
    ctx.db.update('repos', repo.id, { cursor: new Date(started - 120_000).toISOString(), ...(fullScan ? { full_scan_at: started } : {}) });
  });
}

const hourly = new Map<number, number>();
export const resetThrottle = () => hourly.clear();

async function syncReleases(ctx: Context, gh: GitHub, repo: Repo, info: any) {
  if (Date.now() - (hourly.get(repo.id) ?? 0) < 3_600_000) return;
  const now = Date.now();
  const releases = (await gh.all(`/repos/${repo.full_name}/releases?per_page=100`, 10)).filter((r) => !r.draft);
  let downloads = 0;
  const known = new Set(ctx.db.all<{ version: string }>("SELECT version FROM versions WHERE repo_id = ? AND store = 'github'", repo.id).map((v) => v.version));
  ctx.db.tx(() => {
    for (const r of releases) {
      const n = (r.assets ?? []).reduce((s: number, a: any) => s + a.download_count, 0);
      downloads += n;
      ctx.db.run(
        `INSERT INTO versions (project_id, repo_id, store, version, prerelease, url, published_at, first_seen, downloads) VALUES (?, ?, 'github', ?, ?, ?, ?, ?, ?)
         ON CONFLICT (project_id, store, version, coalesce(repo_id, 0)) DO UPDATE SET prerelease = excluded.prerelease, downloads = excluded.downloads, published_at = excluded.published_at, url = excluded.url, listed = 1`,
        repo.project_id, repo.id, r.tag_name, +(r.prerelease || isPrerelease(r.tag_name)), r.html_url, ms(r.published_at), known.size ? now : ms(r.published_at), n);
    }
    const tags = new Set(releases.map((r) => r.tag_name));
    for (const v of ctx.db.all<{ id: number; version: string }>("SELECT id, version FROM versions WHERE repo_id = ? AND store = 'github'", repo.id)) if (!tags.has(v.version)) ctx.db.run('DELETE FROM versions WHERE id = ?', v.id);
  });
  const pre = (r: any) => r.prerelease || isPrerelease(r.tag_name);
  const byDate = releases.toSorted((a, b) => ms(b.published_at) - ms(a.published_at));
  const last = byDate.find((r) => !pre(r)) ?? byDate[0];
  const before = known.size > 0 || ctx.settings.getKv(`unreleased.${repo.id}`) !== undefined;
  if (last && before && !known.has(last.tag_name)) ctx.items.released(repo.project_id, 'github', last.tag_name, repo.id);
  await countUnreleased(ctx, gh, repo, last?.tag_name, info);
  if (releases.length) metric(ctx, repo.id, 'downloads', utcDay(now), downloads);
  hourly.set(repo.id, now);
}

/** How many commits the main branch has that are not part of the last release. */
async function countUnreleased(ctx: Context, gh: GitHub, repo: Repo, tag: string | undefined, info: any) {
  const key = `unreleased.${repo.id}`;
  const branch = info?.default_branch;
  if (!tag || !branch) return ctx.settings.putKv(key, 'null');
  const old = JSON.parse(ctx.settings.getKv(key) ?? 'null');
  const state = `${tag} ${branch} ${info.pushed_at}`;
  if (old?.state === state) return;
  const range = `${encodeURIComponent(tag)}...${encodeURIComponent(branch)}`;
  try {
    const { data } = await gh.get(`/repos/${repo.full_name}/compare/${range}?per_page=1`);
    ctx.settings.putKv(key, JSON.stringify({ state, tag, count: data.ahead_by, url: `https://github.com/${repo.full_name}/compare/${range}` }));
  } catch (e: any) {
    if (e.status === 429) throw e;
    ctx.settings.putKv(key, 'null'); // Only a small extra, e.g. the tag was deleted.
  }
}

/** Private reports that researchers send through GitHub, and drafts made from them. */
async function syncSecurity(ctx: Context, gh: GitHub, repo: Repo, me: Set<string>, errors: string[]) {
  const done = `security.${repo.id}`;
  const first = !ctx.settings.getKv(done);
  try {
    for (const a of await gh.all(`/repos/${repo.full_name}/security-advisories?sort=updated&direction=desc&per_page=100`, 3)) {
      const open = a.state === 'triage' || a.state === 'draft';
      const known = ctx.items.find('security', a.ghsa_id);
      if (!open && !known) continue;
      const by = a.author?.login ?? a.credits?.find((c: any) => c.type === 'reporter')?.login ?? null;
      const { id, isNew } = ctx.items.receive({
        source: 'security', extId: a.ghsa_id, projectId: repo.project_id, repoId: repo.id, title: a.summary, body: a.description ?? '', url: a.html_url, author: by, mine: me.has((by ?? '').toLowerCase()),
        upstream: open ? 'open' : 'closed', closedAt: open ? null : ms(a.closed_at ?? a.published_at ?? a.updated_at), createdAt: ms(a.created_at ?? a.updated_at), meta: { severity: a.severity ?? null, draft: a.state === 'draft' },
      }, first);
      if (isNew) ctx.db.update('items', id, { priority: ['critical', 'high'].includes(a.severity) ? 3 : 2 });
      const count = Number(a.comments) || 0;
      const seen = known ? (JSON.parse(known.meta).comments ?? 0) : 0;
      if (count <= seen) continue;
      const list = await gh.all(`/repos/${repo.full_name}/security-advisories/${a.ghsa_id}/comments?per_page=100`);
      const quiet = first || !known;
      for (const c of list) ctx.items.receiveMessage(id, { extId: `comment-${c.id}`, author: c.user?.login ?? 'ghost', mine: me.has((c.user?.login ?? '').toLowerCase()), body: c.body ?? '', url: c.html_url, createdAt: ms(c.created_at) }, { quiet });
      // Depending on the rights of the token, GitHub only tells that there is something new.
      if (!list.length) ctx.items.receiveMessage(id, { extId: `count-${count}`, kind: 'hidden', author: null, body: '', url: a.html_url, createdAt: ms(a.updated_at) }, { quiet });
      ctx.db.update('items', id, { meta: JSON.stringify({ ...JSON.parse(ctx.items.byId(id)!.meta), comments: count }) });
    }
    if (first) ctx.settings.putKv(done, '1');
  } catch (e: any) {
    if (e.status === 429) throw e;
    errors.push(e.status === 403 ? `${repo.full_name}: security reports need "Repository security advisories: read"` : `${repo.full_name}: ${e.message}`);
  }
}

const utcDay = (t: number) => new Date(t).toISOString().slice(0, 10);

export function metric(ctx: Context, repo: number, name: string, day: string, value: number) {
  ctx.db.run('INSERT INTO metrics (repo_id, metric, day, value) VALUES (?, ?, ?, ?) ON CONFLICT (repo_id, metric, day) DO UPDATE SET value = excluded.value', repo, name, day, value);
}

async function syncStats(ctx: Context, gh: GitHub, repo: Repo, info: any, traffic: boolean, errors: string[]) {
  const today = utcDay(Date.now());
  if (info?.stargazers_count !== undefined) {
    metric(ctx, repo.id, 'stars', today, info.stargazers_count);
    metric(ctx, repo.id, 'forks', today, info.forks_count);
    if (!repo.stars_backfilled) {
      const settled = await backfillStars(ctx, gh, repo, info.stargazers_count).then(() => true, (e) => {
        if (e.status === 429) throw e;
        return lasting(e); // Otherwise it is tried again next time.
      });
      if (settled) ctx.db.update('repos', repo.id, { stars_backfilled: 1 });
    }
  }
  if (!traffic) return;
  // GitHub keeps traffic for 14 days only, so every sync writes the days that are still available.
  const last = Number(ctx.settings.getKv(`traffic.${repo.id}`) ?? 0);
  if (Date.now() - last < 6 * 3_600_000) return;
  try {
    for (const kind of ['views', 'clones'] as const) {
      const { data } = await gh.get(`/repos/${repo.full_name}/traffic/${kind}`);
      ctx.db.tx(() => {
        for (const d of data[kind]) {
          metric(ctx, repo.id, kind, d.timestamp.slice(0, 10), d.count);
          metric(ctx, repo.id, `${kind}_unique`, d.timestamp.slice(0, 10), d.uniques);
        }
      });
    }
    ctx.settings.putKv(`traffic.${repo.id}`, String(Date.now()));
  } catch (e: any) {
    if (e.status === 429) throw e;
    errors.push(e.status === 403 ? `${repo.full_name}: views and clones need "Administration: read"` : `${repo.full_name}: ${e.message}`);
  }
}

/** Rebuilds the star curve backwards from today's total. Removed stars are not known, so early values are approximate. */
async function backfillStars(ctx: Context, gh: GitHub, repo: Repo, total: number) {
  const weeks = await gh.all<{ week: number; days: number[] }>(`/repos/${repo.full_name}/stargazers/history?per_page=30`, 12);
  let count = total;
  const now = Date.now();
  ctx.db.tx(() => {
    for (const w of weeks) {
      for (let d = 6; d >= 0; d--) {
        const t = (w.week + d * 86_400) * 1000;
        if (t > now) continue;
        ctx.db.run('INSERT OR IGNORE INTO metrics (repo_id, metric, day, value) VALUES (?, ?, ?, ?)', repo.id, 'stars', utcDay(t), Math.max(0, count));
        count -= w.days[d] ?? 0;
      }
      if (count <= 0) break;
    }
  });
}

/** Checks a token and says in plain words what it can do. */
export async function testGitHub(token: string, traffic: boolean) {
  const gh = new GitHub(token);
  const { data: user } = await gh.get('/user');
  const { data: repos } = await gh.get<any[]>('/user/repos?per_page=100&affiliation=owner&sort=pushed');
  const sample = repos.find((r) => !r.archived && !r.fork) ?? repos[0];
  const checks: { name: string; ok: boolean }[] = [];
  if (sample) {
    const tests: [string, string][] = [['Issues: read', 'issues?per_page=1'], ['Pull requests: read', 'pulls?per_page=1'], ['Contents: read', 'releases?per_page=1']];
    if (traffic) tests.push(['Administration: read', 'traffic/views']);
    for (const [name, path] of tests) checks.push({ name, ok: await gh.get(`/repos/${sample.full_name}/${path}`).then(() => true, () => false) });
  }
  return { login: user.login as string, repos: repos.length, checks };
}
