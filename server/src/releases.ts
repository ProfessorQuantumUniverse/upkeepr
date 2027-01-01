import type { Context } from './context.ts';
import type { Project } from './projects.ts';
import { compareVersions } from './text.ts';

export type Store = 'github' | 'fdroid' | 'play';
interface VersionRow { id: number; project_id: number; repo_id: number | null; store: Store; version: string; code: number | null; prerelease: number; url: string | null; published_at: number | null; first_seen: number; downloads: number }

/** Saves what a store currently lists and announces versions that were not there before. */
export function storeVersions(ctx: Context, p: Project, store: 'fdroid' | 'play', list: { version: string; code: number | null; prerelease: boolean; url: string }[]) {
  const now = Date.now();
  ctx.db.tx(() => {
    const firstTime = !ctx.db.get('SELECT 1 FROM versions WHERE project_id = ? AND store = ?', p.id, store);
    const known = new Set(ctx.db.all<{ version: string }>('SELECT version FROM versions WHERE project_id = ? AND store = ?', p.id, store).map((v) => v.version));
    ctx.db.run('UPDATE versions SET listed = 0 WHERE project_id = ? AND store = ?', p.id, store);
    const fresh: typeof list = [];
    // One version name can have several builds, e.g. one per CPU type.
    for (const v of list.toSorted((a, b) => (a.code ?? 0) - (b.code ?? 0))) {
      if (!known.has(v.version)) {
        known.add(v.version);
        fresh.push(v);
      }
      ctx.db.run(
        `INSERT INTO versions (project_id, store, version, code, prerelease, url, first_seen) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (project_id, store, version, coalesce(repo_id, 0)) DO UPDATE SET code = excluded.code, listed = 1`,
        p.id, store, v.version, v.code, +v.prerelease, v.url, firstTime ? 0 : now);
    }
    if (firstTime) return;
    for (const v of fresh) ctx.notifier.release(p, store, v.version, v.url);
    const stable = fresh.findLast((v) => !v.prerelease) ?? (list.every((v) => v.prerelease) ? fresh.at(-1) : undefined);
    if (stable) ctx.items.released(p.id, store, stable.version);
  });
  ctx.items.touch();
}

/** Why a store does not offer the newest version yet. */
export interface Why { kind: 'failed' | 'built' | 'waiting' | 'manual' | 'unseen' | 'rejected' | 'approved' | 'unsent' | 'queued' | 'review' | 'draft' | 'missing'; version?: string; url?: string }
/** These need a hand, everything else only needs time. */
const URGENT = new Set<Why['kind']>(['failed', 'manual', 'rejected', 'approved', 'unsent']);

const latest = (rows: VersionRow[]) => {
  const stable = rows.filter((r) => !r.prerelease);
  return (stable.length ? stable : rows).toSorted((a, b) => (a.code && b.code ? b.code - a.code : compareVersions(b.version, a.version)))[0] ?? null;
};

/** How many GitHub releases are newer than what the store offers, and since when. */
export function lag(github: { version: string; published_at: number | null; prerelease: number }[], storeVersion: string) {
  if (!/\d/.test(storeVersion)) return null;
  // Some projects never publish anything but pre-releases. Then those count.
  const stable = github.filter((g) => !g.prerelease);
  const newer = (stable.length ? stable : github).filter((g) => /\d/.test(g.version) && compareVersions(g.version, storeVersion) > 0);
  if (!newer.length) return { behind: 0, since: null };
  return { behind: newer.length, since: Math.min(...newer.map((g) => g.published_at ?? Date.now())) };
}

/** A project can have several repositories, but the stores follow only one: the chosen one, or the one whose versions match. */
function releasesOf(p: Project, github: VersionRow[], stores: VersionRow[]) {
  const repos = [...new Set(github.map((g) => g.repo_id))];
  if (repos.length < 2) return github;
  const matches = (r: number | null) => github.filter((g) => g.repo_id === r && stores.some((s) => /\d/.test(s.version) && compareVersions(s.version, g.version) === 0)).length;
  const pick = repos.includes(p.release_repo) ? p.release_repo : repos.toSorted((a, b) => matches(b) - matches(a))[0];
  return github.filter((g) => g.repo_id === pick);
}

export function releaseOverview(ctx: Context) {
  const rows = ctx.db.all<VersionRow>('SELECT * FROM versions WHERE listed = 1');
  const slim = (v: VersionRow | null) => v && { version: v.version, url: v.url, prerelease: !!v.prerelease, published: v.published_at, seen: v.first_seen || null, downloads: v.downloads };
  return ctx.projects.all().filter((p) => !p.hidden).map((p) => {
    const mine = rows.filter((r) => r.project_id === p.id);
    const gh = releasesOf(p, mine.filter((r) => r.store === 'github'), mine.filter((r) => r.store !== 'github')).toSorted((a, b) => (b.published_at ?? 0) - (a.published_at ?? 0));
    const ghLatest = gh.find((r) => !r.prerelease) ?? gh[0] ?? null;
    const pre = gh[0]?.prerelease && gh[0] !== ghLatest ? gh[0] : null;
    const ownRepo = gh[0]?.repo_id;
    const ahead = ownRepo ? (JSON.parse(ctx.settings.getKv(`unreleased.${ownRepo}`) ?? 'null') as { tag: string; count: number; url: string } | null) : null;
    const store = (name: 'fdroid' | 'play', id: string | null) => {
      if (!id) return null;
      const l = latest(mine.filter((r) => r.store === name));
      const behind = l ? lag(gh, l.version) : null;
      let why = JSON.parse(ctx.settings.getKv(`${name}.why.${p.id}`) || 'null') as Why | null;
      if (!why && behind?.behind) why = { kind: name === 'fdroid' ? 'unseen' : 'missing' };
      // A draft, or an app that is updated by hand, only matters while something is missing.
      if (why && behind?.behind === 0 && ['manual', 'draft'].includes(why.kind)) why = null;
      // Stores always take a few days, so time alone is no reason to worry during the first week.
      const late = !!behind?.behind && Date.now() - behind.since! > 7 * 86_400_000;
      return { id, latest: slim(l), lag: behind, why, attention: late || (!!why && URGENT.has(why.kind)) };
    };
    return {
      project: p.id, github: slim(ghLatest), prerelease: slim(pre), unreleased: ahead && ahead.tag === ghLatest?.version ? { count: ahead.count, url: ahead.url } : null,
      fdroid: ctx.settings.get('fdroid').enabled ? store('fdroid', p.fdroid_id) : null,
      play: ctx.settings.get('play').enabled && ctx.settings.get('play').releases ? store('play', p.play_id) : null,
      history: gh.slice(0, 8).map(slim),
    };
  });
}
