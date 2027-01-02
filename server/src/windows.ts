import { type Context, dayOf } from './context.ts';
import { type ItemRow, UserError } from './items.ts';
import type { Project } from './projects.ts';

const DAY = 86_400_000;
const HOUR = 3_600_000;

/** Fixed release dates of one project. Weekdays count from Sunday = 0, `anchor` is the day of any one release. */
export interface Schedule { day: number; time: string; cutoffDay: number; cutoffTime: string; every: number; anchor: string; tz: string; since: number; prior?: Past }
/** The last release that really came out. What was finished before it is no longer listed. */
interface Past { cutoff: number; release: number; done: number }
export type Bucket = 'now' | 'later' | 'none';

const addDays = (date: string, n: number) => new Date(Date.parse(date) + n * DAY).toISOString().slice(0, 10);
const weekday = (date: string) => new Date(date).getUTCDay();

/** A wall clock time in a time zone as a timestamp, also around the change to summer time. */
export function zoned(date: string, time: string, tz: string) {
  const wall = Date.parse(`${date}T${time}:00Z`);
  const offset = (t: number) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(t).map((x) => [x.type, Number(x.value)]));
    return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!) - t;
  };
  return wall - offset(wall - offset(wall));
}

export function parseSchedule(b: any, old: Schedule | null, now = Date.now()): Schedule {
  const day = (v: unknown) => { if (!Number.isInteger(v) || (v as number) < 0 || (v as number) > 6) throw new UserError('Unknown weekday'); return v as number; };
  const time = (v: unknown) => { if (typeof v !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) throw new UserError('Unknown time'); return v; };
  if (!b || typeof b !== 'object') throw new UserError('Invalid request');
  const s = { day: day(b.day), time: time(b.time), cutoffDay: day(b.cutoffDay), cutoffTime: time(b.cutoffTime), every: Number(b.every), anchor: String(b.anchor), tz: String(b.tz) };
  if (![1, 2, 3, 4].includes(s.every)) throw new UserError('Invalid request');
  try { new Intl.DateTimeFormat('en', { timeZone: s.tz }); } catch { throw new UserError('Unknown time zone'); }
  if (!/^\d{4}-\d\d-\d\d$/.test(s.anchor) || Number.isNaN(Date.parse(s.anchor)) || weekday(s.anchor) !== s.day) throw new UserError('Unknown date');
  const same = old && (Object.keys(s) as (keyof typeof s)[]).every((k) => s[k] === old[k]);
  return { ...s, since: same ? old.since : now };
}

const date = (s: Schedule, n: number) => addDays(s.anchor, n * 7 * s.every);
const releaseAt = (s: Schedule, n: number) => zoned(date(s, n), s.time, s.tz);
/** The last such weekday and time before the release, so up to a week earlier. */
function cutoffAt(s: Schedule, n: number) {
  const back = (s.day - s.cutoffDay + 7) % 7 || (s.cutoffTime < s.time ? 0 : 7);
  return zoned(addDays(date(s, n), -back), s.cutoffTime, s.tz);
}

interface Mark { release: number; at: number }
const key = (project: number) => `window.done.${project}`;

export interface Window { cutoff: number; release: number; next: { cutoff: number; release: number }; previous: Past; state: 'open' | 'closed' | 'due' }

/** Which release is being worked on right now. */
export function currentWindow(ctx: Context, p: Project, now = Date.now()): Window | null {
  if (!p.release_window) return null;
  const s = JSON.parse(p.release_window) as Schedule;
  const mark = JSON.parse(ctx.settings.getKv(key(p.id)) ?? 'null') as Mark | null;
  const published = ctx.db.all<{ t: number }>("SELECT published_at t FROM versions WHERE project_id = ? AND store = 'github' AND prerelease = 0 AND published_at >= ? AND (? IS NULL OR repo_id = ?) ORDER BY t", p.id, s.since - 7 * DAY, p.release_repo, p.release_repo).map((v) => v.t);
  // A release counts a little before its time too. Anything earlier is probably a hotfix, or the one before it running late.
  const early = (n: number) => releaseAt(s, n) - 12 * HOUR;
  const doneAt = (n: number) => (mark?.release === releaseAt(s, n) ? mark.at : (published.find((t) => t >= Math.max(s.since, early(n)) && t < early(n + 1)) ?? null));

  let n = Math.floor((Date.parse(dayOf(now, s.tz)) - Date.parse(s.anchor)) / (7 * DAY * s.every));
  while (releaseAt(s, n) <= now) n++;
  if (doneAt(n) !== null) n++;
  // Running late is normal. The old release stays until it is out, at most until the next cutoff.
  else if (releaseAt(s, n - 1) > s.since && doneAt(n - 1) === null && now < cutoffAt(s, n)) n--;
  // Where releases can be noticed, one that never came out is skipped: what was finished for it is still unreleased.
  const noticed = !!mark || !!ctx.db.get("SELECT 1 FROM versions WHERE project_id = ? AND store = 'github' AND prerelease = 0 AND (? IS NULL OR repo_id = ?)", p.id, p.release_repo, p.release_repo);
  let k = n - 1;
  if (noticed) while (releaseAt(s, k) > s.since && doneAt(k) === null) k--;
  const previous = doneAt(k) === null && releaseAt(s, k) <= s.since && s.prior ? s.prior : { cutoff: cutoffAt(s, k), release: releaseAt(s, k), done: doneAt(k) ?? releaseAt(s, k) };
  const release = releaseAt(s, n);
  const cutoff = cutoffAt(s, n);
  return {
    cutoff, release, state: now >= release ? 'due' : now >= cutoff ? 'closed' : 'open', next: { cutoff: cutoffAt(s, n + 1), release: releaseAt(s, n + 1) }, previous,
  };
}

const AUTO = new Set(['issue', 'pr', 'security', 'crash']);
export const isFinished = (i: ItemRow) => i.status === 'done' || i.upstream === 'closed';

/** Where an entry belongs. `null`: it has nothing to do with a coming release. */
export function bucketOf(i: ItemRow, w: Window): Bucket | null {
  const pin = i.slot && i.slot !== 'none' ? Number(i.slot) : null;
  const auto = AUTO.has(i.source) && !i.bot;
  if (i.slot === 'none' || (pin === null && !auto)) return isFinished(i) ? null : 'none';
  if (isFinished(i)) {
    const meta = JSON.parse(i.meta);
    // Closed without a change: nothing that could be released.
    if (i.upstream === 'closed' && (i.source === 'pr' ? !meta.merged : meta.dropped)) return null;
    const old = pin === null ? i.created_at <= w.previous.cutoff : pin <= w.previous.release;
    if (old && (meta.closedAt ?? i.done_at ?? 0) <= w.previous.done) return null;
  }
  return (pin === null ? i.created_at <= w.cutoff : pin <= w.release) ? 'now' : 'later';
}

export function windowOf(ctx: Context, projectId: number | null, now?: number) {
  const p = projectId === null ? undefined : ctx.projects.all().find((x) => x.id === projectId);
  return p ? currentWindow(ctx, p, now) : null;
}

const MAX = 300;
export function windows(ctx: Context, now = Date.now()) {
  return ctx.projects.all().filter((p) => !p.hidden).flatMap((p) => {
    const w = currentWindow(ctx, p, now);
    if (!w) return [];
    const lists: Record<Bucket, ItemRow[]> = { now: [], later: [], none: [] };
    // Everything that was finished long ago is left out by the database already.
    const rows = ctx.db.all<ItemRow>(`SELECT * FROM items WHERE project_id = ? AND parent_id IS NULL AND (slot IS NOT NULL OR (bot = 0 AND source IN ('issue','pr','security','crash')))
      AND (status != 'done' OR done_at > ? OR json_extract(meta, '$.closedAt') > ? OR created_at > ? OR slot IS NOT NULL) ORDER BY CASE priority WHEN 3 THEN 0 WHEN 2 THEN 1 WHEN 0 THEN 2 ELSE 3 END, created_at DESC`, p.id, w.previous.done, w.previous.done, w.previous.cutoff);
    for (const i of rows) { const b = bucketOf(i, w); if (b) lists[b].push(i); }
    const done = lists.now.filter(isFinished).length;
    const slim = (l: ItemRow[]) => l.toSorted((a, b) => +isFinished(a) - +isFinished(b)).slice(0, MAX).map((i) => ({ ...ctx.items.brief(i), finished: isFinished(i) }));
    return [{
      project: p.id, state: w.state, cutoff: w.cutoff, release: w.release, next: w.next, done, total: lists.now.length, later: lists.later.length, none: lists.none.length,
      lists: { now: slim(lists.now), later: slim(lists.later), none: slim(lists.none) },
    }];
  });
}

/** "now", "later" or "none" as it is stored with the entry. */
export function slotFor(ctx: Context, ids: number[], value: unknown) {
  const projects = new Set(ids.map((id) => ctx.items.byId(id)?.project_id ?? null));
  const w = projects.size === 1 ? windowOf(ctx, [...projects][0]!) : null;
  if (!w) throw new UserError('This project has no release window');
  if (value === 'none') return 'none';
  if (value !== 'now' && value !== 'later') throw new UserError('Invalid request');
  return String(value === 'now' ? w.release : w.next.release);
}

/** Saves new dates. Entries that were moved by hand keep their place, although every release now has another time. */
export function setSchedule(ctx: Context, projectId: number, value: unknown, now = Date.now()) {
  const project = () => ctx.projects.all().find((x) => x.id === projectId)!;
  const p = project();
  if (value === null) return void ctx.db.update('projects', projectId, { release_window: null });
  const old = p.release_window ? (JSON.parse(p.release_window) as Schedule) : null;
  const next = parseSchedule(value, old, now);
  if (old && next.since === old.since) return;
  const before = currentWindow(ctx, p, now);
  ctx.db.tx(() => {
    ctx.db.update('projects', projectId, { release_window: JSON.stringify(before ? { ...next, prior: before.previous } : next) });
    if (!before) return;
    const after = currentWindow(ctx, project(), now)!;
    for (const i of ctx.db.all<{ id: number; slot: string }>("SELECT id, slot FROM items WHERE project_id = ? AND slot IS NOT NULL AND slot != 'none'", projectId)) {
      const pin = Number(i.slot);
      if (pin > before.previous.release) ctx.db.update('items', i.id, { slot: String(pin <= before.release ? after.release : after.next.release) });
    }
  });
}

/** For projects without GitHub releases, or when it came out at another time. */
export function markReleased(ctx: Context, projectId: number, now = Date.now()) {
  const w = windowOf(ctx, projectId, now);
  if (!w) throw new UserError('This project has no release window');
  const before = ctx.settings.getKv(key(projectId)) ?? 'null';
  ctx.settings.putKv(key(projectId), JSON.stringify({ release: w.release, at: now } satisfies Mark));
  ctx.items.touch();
  return ctx.items.remember(() => ctx.settings.putKv(key(projectId), before));
}
