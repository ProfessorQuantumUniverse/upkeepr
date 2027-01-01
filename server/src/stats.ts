import type { Context } from './context.ts';

export const METRICS = ['stars', 'forks', 'downloads', 'views', 'clones'] as const;
const CUMULATIVE = new Set(['stars', 'forks', 'downloads']);

/**
 * Daily series per project. Totals (stars, forks, downloads) carry the last
 * known value forward, daily values (views, clones) stay empty when unknown.
 */
export function stats(ctx: Context, days: number) {
  const today = Date.parse(new Date().toISOString().slice(0, 10));
  const axis = Array.from({ length: days }, (_, i) => new Date(today - (days - 1 - i) * 86_400_000).toISOString().slice(0, 10));
  const index = new Map(axis.map((d, i) => [d, i]));
  const hidden = new Set(ctx.projects.all().filter((p) => p.hidden).map((p) => p.id));
  const repos = ctx.projects.repos().filter((r) => !hidden.has(r.project_id) && !r.gone);
  const projects: Record<number, Record<string, (number | null)[]>> = {};

  for (const r of repos) {
    const target = (projects[r.project_id] ??= {});
    for (const m of METRICS) {
      const rows = ctx.db.all<{ day: string; value: number }>('SELECT day, value FROM metrics WHERE repo_id = ? AND metric = ? AND day >= ? ORDER BY day', r.id, m, axis[0]!);
      const before = CUMULATIVE.has(m) ? ctx.db.get<{ value: number }>('SELECT value FROM metrics WHERE repo_id = ? AND metric = ? AND day < ? ORDER BY day DESC LIMIT 1', r.id, m, axis[0]!) : undefined;
      if (!rows.length && !before) continue;
      const own: (number | null)[] = Array(days).fill(null);
      for (const row of rows) own[index.get(row.day)!] = row.value;
      if (CUMULATIVE.has(m)) {
        let v: number | null = before?.value ?? null;
        for (let i = 0; i < days; i++) own[i] = v = own[i] ?? v;
      }
      const sum = (target[m] ??= Array(days).fill(null));
      for (let i = 0; i < days; i++) if (own[i] !== null) sum[i] = (sum[i] ?? 0) + own[i]!;
    }
  }
  return { days: axis, projects };
}
