import { beforeEach, expect, it } from 'vitest';
import type { Context } from '../src/context.ts';
import { today } from '../src/today.ts';
import { parseSchedule } from '../src/windows.ts';
import { context } from './helpers.ts';

let ctx: Context;
let p: number;
let n = 0;
beforeEach(() => { ctx = context(); p = ctx.projects.create('App'); });
const add = (title: string, more: object = {}, quiet = false) => ctx.items.receive({ source: 'mail', extId: String(++n), projectId: p, title, body: '', author: 'a', createdAt: Date.now() - 1000, ...more }, quiet).id;
const list = () => ctx.items.list({ view: 'sort' }).items.map((i) => i.title).toSorted();

it('asks for a project and a priority, or for a decision', () => {
  const a = add('a');
  const b = add('b', { projectId: null });
  const c = add('c', { projectId: null });
  add('first import', {}, true);
  add('bot', { bot: true });
  ctx.items.create({ source: 'manual', title: 'own', body: '', projectId: null, priority: 0, due: null, url: null, author: null });
  expect(list()).toEqual(['a', 'b', 'c']);
  ctx.items.act([a, b], 'priority', 2);
  expect(list()).toEqual(['b', 'c']);
  ctx.items.act([b], 'project', p);
  const { undo } = ctx.items.act([c], 'sorted');
  expect([list(), ctx.items.counts().sort, ctx.items.counts().open]).toEqual([[], 0, 5]);
  ctx.items.undo(undo!);
  expect(list()).toEqual(['c']);
  ctx.items.act([c], 'done');
  expect(list()).toEqual([]);
});

it('shows the next releases with what is still open', () => {
  const day = new Date(Date.now() + 3 * 86_400_000);
  const schedule = { day: day.getUTCDay(), time: '12:00', cutoffDay: (day.getUTCDay() + 6) % 7, cutoffTime: '12:00', every: 1, anchor: day.toISOString().slice(0, 10), tz: 'UTC' };
  expect(today(ctx).plan).toEqual([]);
  ctx.db.update('projects', p, { release_window: JSON.stringify(parseSchedule(schedule, null)) });
  for (let k = 0; k < 7; k++) add(`i${k}`, { source: 'issue', upstream: k ? 'open' : 'closed', ...(k ? {} : { closedAt: Date.now() }) });
  const [w] = today(ctx).plan;
  expect(w).toMatchObject({ project: p, done: 1, total: 7 });
  expect(w!.items).toHaveLength(5);
  ctx.settings.set('today', { blocks: ['top'] });
  expect(today(ctx).plan).toEqual([]);
});
