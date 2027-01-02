import { type Context, dayOf } from './context.ts';
import { releaseOverview } from './releases.ts';
import { windows } from './windows.ts';

const DAY = 86_400_000;

/** Everything for the page "Today". Only the blocks that are switched on are filled. */
export function today(ctx: Context, zone?: string, now = Date.now()) {
  const blocks = ctx.settings.get('today').blocks;
  const on = (b: string) => blocks.includes(b);
  // Tomorrow until midnight, in the time zone of the browser.
  const tomorrow = dayOf(now + DAY, zone);
  let soon = now + DAY;
  while (dayOf(soon + 3_600_000, zone) === tomorrow) soon += 3_600_000;
  const lists = ctx.items.today(dayOf(now, zone), { day: dayOf(now + 7 * DAY, zone), soon }, on('attention'));
  const releases = on('attention') || on('projects') ? releaseOverview(ctx) : [];
  const stores = on('attention')
    ? releases.flatMap((r) => (['fdroid', 'play'] as const).filter((s) => r[s]?.attention).map((s) => ({ project: r.project, store: s, lag: r[s]!.lag, why: r[s]!.why })))
    : [];
  const planned = on('plan') || on('projects') ? windows(ctx, now) : [];
  const plan = on('plan')
    ? planned.toSorted((a, b) => a.release - b.release).map(({ lists, none, ...w }) => ({ ...w, items: lists.now.filter((i) => !i.finished).slice(0, 5) }))
    : [];
  return { blocks, lists, stores, plan, projects: on('projects') ? projectRows(ctx, releases, planned, now) : [] };
}

function projectRows(ctx: Context, releases: ReturnType<typeof releaseOverview>, plans: ReturnType<typeof windows>, now: number) {
  const open = ctx.items.counts().projects;
  const replies = new Map(ctx.db.all<{ p: number; n: number }>("SELECT project_id p, count(*) n FROM items WHERE reply = 1 AND status = 'open' GROUP BY 1").map((r) => [r.p, r.n]));
  const week = new Date(now - 7 * DAY).toISOString().slice(0, 10);
  const stars = new Map<number, { now: number; gained: number }>();
  for (const r of ctx.projects.repos()) {
    if (r.gone) continue;
    const at = (limit: string) => ctx.db.get<{ value: number }>("SELECT value FROM metrics WHERE repo_id = ? AND metric = 'stars' AND day <= ? ORDER BY day DESC LIMIT 1", r.id, limit)?.value;
    const total = at('9999');
    if (total === undefined) continue;
    const s = stars.get(r.project_id) ?? { now: 0, gained: 0 };
    stars.set(r.project_id, { now: s.now + total, gained: s.gained + total - (at(week) ?? total) });
  }
  const planned = new Map(plans.map((w) => [w.project, { release: w.release, state: w.state, done: w.done, total: w.total }]));
  return releases.map((r) => ({
    project: r.project, open: open[r.project] ?? 0, replies: replies.get(r.project) ?? 0, stars: stars.get(r.project) ?? null,
    version: r.github?.version ?? null, unreleased: r.unreleased?.count ?? 0, window: planned.get(r.project) ?? null, behind: (['fdroid', 'play'] as const).filter((s) => r[s]?.lag?.behind),
  }));
}
