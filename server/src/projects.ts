import type { Db } from './db.ts';

/** Dots stay distinguishable on dark and light surfaces. The name always stands next to them. */
export const COLORS = ['#e5735f', '#5b9bd5', '#6fb07f', '#e0a84c', '#4fb3b0', '#d987a8', '#a98bd0', '#9aa84f', '#c98a5b', '#7f92a8'];

export interface Project { id: number; name: string; color: string; hidden: number; aliases: string; fdroid_id: string | null; play_id: string | null; release_repo: number | null; release_window: string | null }
export interface Repo {
  id: number; gh_id: number | null; full_name: string; project_id: number; private: number; archived: number; fork: number; gone: number;
  cursor: string | null; full_scan_at: number; stars_backfilled: number; last_error: string | null;
}

export class Projects {
  constructor(private db: Db) {}

  all() {
    return this.db.all<Project>('SELECT * FROM projects ORDER BY hidden, name COLLATE NOCASE');
  }
  repos() {
    return this.db.all<Repo>('SELECT * FROM repos ORDER BY full_name COLLATE NOCASE');
  }

  create(name: string, hidden = false) {
    const used = this.db.all<{ color: string }>('SELECT color FROM projects').map((c) => c.color);
    const color = COLORS.toSorted((a, b) => used.filter((u) => u === a).length - used.filter((u) => u === b).length)[0]!;
    return this.db.insert('projects', { name, color, hidden: +hidden, created_at: Date.now() });
  }

  /** Finds new repositories and follows renames. Forks and archived repos start hidden. */
  discover(found: { id: number; full_name: string; name: string; private: boolean; archived: boolean; fork: boolean }[]) {
    this.db.tx(() => {
      const ids = new Set<number>();
      for (const r of found) {
        ids.add(r.id);
        const flags = { full_name: r.full_name, private: +r.private, archived: +r.archived, fork: +r.fork, gone: 0 };
        const known = this.db.get<Repo>('SELECT * FROM repos WHERE gh_id = ?', r.id);
        if (known) this.db.update('repos', known.id, flags);
        else this.db.insert('repos', { gh_id: r.id, project_id: this.create(r.name, r.archived || r.fork), ...flags });
      }
      for (const r of this.repos()) if (r.gh_id && !ids.has(r.gh_id) && !r.gone) this.db.update('repos', r.id, { gone: 1 });
    });
  }

  /** Moves a repository into another project. The old project disappears when nothing is left in it. */
  assign(repoId: number, projectId: number) {
    this.db.tx(() => {
      const repo = this.db.get<Repo>('SELECT * FROM repos WHERE id = ?', repoId);
      if (!repo || repo.project_id === projectId) return;
      this.db.update('repos', repoId, { project_id: projectId });
      this.db.run('UPDATE items SET project_id = ? WHERE repo_id = ?', projectId, repoId);
      this.db.run('UPDATE OR REPLACE versions SET project_id = ? WHERE repo_id = ?', projectId, repoId);
      if (this.db.get('SELECT 1 FROM repos WHERE project_id = ?', repo.project_id)) return;
      const old = this.db.get<Project>('SELECT * FROM projects WHERE id = ?', repo.project_id)!;
      const target = this.db.get<Project>('SELECT * FROM projects WHERE id = ?', projectId)!;
      const aliases = [...new Set([...JSON.parse(target.aliases), old.name, ...JSON.parse(old.aliases)])];
      this.db.update('projects', projectId, { aliases: JSON.stringify(aliases), fdroid_id: target.fdroid_id ?? old.fdroid_id, play_id: target.play_id ?? old.play_id });
      this.db.run('UPDATE items SET project_id = ? WHERE project_id = ?', projectId, old.id);
      this.db.run('DELETE FROM projects WHERE id = ?', old.id);
    });
  }

  /** Looks for an app name. The subject counts more than the text, longer names more than shorter ones. */
  match(...texts: string[]): number | null {
    const names: { id: number; re: RegExp; len: number }[] = [];
    for (const p of this.all()) {
      if (p.hidden) continue;
      const repos = this.db.all<{ full_name: string }>('SELECT full_name FROM repos WHERE project_id = ?', p.id);
      for (const n of new Set([p.name, ...(JSON.parse(p.aliases) as string[]), p.fdroid_id, p.play_id, ...repos.map((r) => r.full_name)])) {
        if (!n || n.trim().length < 3) continue;
        const loose = n.trim().split(/[\s_-]+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\s_-]*');
        names.push({ id: p.id, len: n.length, re: new RegExp(`(?<![\\p{L}\\p{N}])${loose}(?![\\p{L}\\p{N}])`, 'iu') });
      }
    }
    names.sort((a, b) => b.len - a.len);
    for (const t of texts) for (const n of names) if (n.re.test(t)) return n.id;
    return null;
  }
}
