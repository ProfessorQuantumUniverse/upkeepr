import { beforeEach, describe, expect, it } from 'vitest';
import type { Context } from '../src/context.ts';
import { currentWindow, markReleased, parseSchedule, setSchedule, slotFor, windows, zoned } from '../src/windows.ts';
import { context } from './helpers.ts';

const at = (s: string) => Date.parse(`${s}:00Z`);
// Release on Sunday 19:00, cutoff on Wednesday 23:59. 2026-03-08 is a Sunday.
const base = { day: 0, time: '19:00', cutoffDay: 3, cutoffTime: '23:59', every: 1, anchor: '2026-03-08', tz: 'UTC' };
let ctx: Context;
let p: number;
const plan = (patch = {}, since = '2026-03-02T12:00') => ctx.db.update('projects', p, { release_window: JSON.stringify(parseSchedule({ ...base, ...patch }, null, at(since))) });
const now = (t: string) => currentWindow(ctx, ctx.projects.all()[0]!, at(t))!;
const short = (t: number) => new Date(t).toISOString().slice(0, 16);
beforeEach(() => { ctx = context(); p = ctx.projects.create('App'); });

describe('dates', () => {
  it('follows the wall clock through the change to summer time', () => {
    expect(short(zoned('2026-03-28', '19:00', 'Europe/Berlin'))).toBe('2026-03-28T18:00');
    expect(short(zoned('2026-03-29', '19:00', 'Europe/Berlin'))).toBe('2026-03-29T17:00');
    expect(short(zoned('2026-10-25', '19:00', 'America/New_York'))).toBe('2026-10-25T23:00');
  });
  it('finds the release, its cutoff and the next one', () => {
    plan();
    const w = now('2026-03-03T10:00');
    expect([w.cutoff, w.release, w.next.release].map(short)).toEqual(['2026-03-04T23:59', '2026-03-08T19:00', '2026-03-15T19:00']);
    expect([now('2026-03-03T10:00').state, now('2026-03-05T10:00').state]).toEqual(['open', 'closed']);
  });
  it('knows longer rhythms, and cutoffs on the same weekday', () => {
    plan({ every: 2 });
    expect(short(now('2026-03-19T10:00').release)).toBe('2026-03-22T19:00');
    expect(short(now('2026-02-23T10:00').release)).toBe('2026-03-08T19:00');
    plan({ cutoffDay: 0, cutoffTime: '12:00' });
    expect(short(now('2026-03-03T10:00').cutoff)).toBe('2026-03-08T12:00');
    plan({ cutoffDay: 0, cutoffTime: '20:00' });
    expect(short(now('2026-03-03T10:00').cutoff)).toBe('2026-03-01T20:00');
  });
  it('stays on a late release until it is out, or until the next cutoff', () => {
    plan();
    expect(now('2026-03-09T10:00')).toMatchObject({ state: 'due', release: at('2026-03-08T19:00') });
    expect(short(now('2026-03-12T10:00').release)).toBe('2026-03-15T19:00');
    const undo = markReleased(ctx, p, at('2026-03-09T11:00'));
    expect(now('2026-03-09T12:00')).toMatchObject({ state: 'open', release: at('2026-03-15T19:00'), previous: { done: at('2026-03-09T11:00') } });
    ctx.items.undo(undo);
    expect(now('2026-03-09T12:00').state).toBe('due');
  });
  it('is not late for a date before it was switched on', () => {
    plan({}, '2026-03-09T10:00');
    expect(short(now('2026-03-09T11:00').release)).toBe('2026-03-15T19:00');
  });
  it('notices a release on GitHub, but not a hotfix or a pre-release', () => {
    plan();
    const add = (version: string, t: string, prerelease = 0) => ctx.db.insert('versions', { project_id: p, store: 'github', version, prerelease, published_at: at(t), first_seen: 1 });
    add('1.0.1', '2026-03-05T12:00');
    add('1.1-rc', '2026-03-08T18:00', 1);
    expect(short(now('2026-03-08T18:30').release)).toBe('2026-03-08T19:00');
    add('1.1', '2026-03-08T18:20');
    expect(short(now('2026-03-08T18:30').release)).toBe('2026-03-15T19:00');
    expect(short(now('2026-03-09T18:30').release)).toBe('2026-03-15T19:00');
  });
  it('rejects nonsense', () => {
    for (const bad of [{ day: 7 }, { time: '25:00' }, { every: 9 }, { tz: 'Mars' }, { anchor: '2026-03-09' }, { anchor: 'x' }]) expect(() => parseSchedule({ ...base, ...bad }, null)).toThrow();
  });
});

describe('entries', () => {
  let n = 0;
  const add = (title: string, created: string, more: object = {}) => ctx.items.receive({ source: 'issue', extId: String(++n), projectId: p, title, body: '', author: 'a', upstream: 'open', createdAt: at(created), ...more }, true).id;
  const lists = (t: string) => { const w = windows(ctx, at(t))[0]!; return Object.fromEntries(Object.entries(w.lists).map(([k, l]) => [k, l.map((i) => i.title).toSorted()])); };
  beforeEach(() => plan());

  it('sorts by the cutoff and carries unfinished ones over', () => {
    add('before', '2026-03-04T23:00');
    add('after', '2026-03-05T00:10');
    add('old', '2025-01-01T00:00');
    add('bot', '2026-03-03T00:00', { bot: true });
    add('mail', '2026-03-03T00:00', { source: 'mail', upstream: null });
    expect(lists('2026-03-06T10:00')).toEqual({ now: ['before', 'old'], later: ['after'], none: [] });
    expect(lists('2026-03-12T10:00')).toEqual({ now: ['after', 'before', 'old'], later: [], none: [] });
  });
  it('counts what is finished, and only once', () => {
    const closed = (t: string) => ({ upstream: 'closed', closedAt: at(t) });
    add('fixed', '2026-03-03T00:00', closed('2026-03-06T00:00'));
    add('merged', '2026-03-03T00:00', { source: 'pr', ...closed('2026-03-06T00:00'), meta: { merged: true } });
    add('rejected', '2026-03-03T00:00', { source: 'pr', ...closed('2026-03-06T00:00'), meta: { merged: false } });
    add('not planned', '2026-03-03T00:00', { ...closed('2026-03-06T00:00'), meta: { dropped: true } });
    add('early bird', '2026-03-05T12:00', closed('2026-03-06T00:00'));
    add('last release', '2026-02-20T00:00', closed('2026-02-28T00:00'));
    expect(lists('2026-03-06T10:00')).toEqual({ now: ['fixed', 'merged'], later: ['early bird'], none: [] });
    expect(windows(ctx, at('2026-03-06T10:00'))[0]).toMatchObject({ done: 2, total: 2 });
    expect(lists('2026-03-12T10:00')).toEqual({ now: ['early bird'], later: [], none: [] });
  });
  it('keeps finished entries until a release really came out', () => {
    const publish = (version: string, t: string) => ctx.db.insert('versions', { project_id: p, store: 'github', version, prerelease: 0, published_at: at(t), first_seen: 1 });
    const closed = (t: string) => ({ upstream: 'closed', closedAt: at(t) });
    publish('1.0', '2026-02-01T00:00');
    add('fixed', '2026-03-03T00:00', closed('2026-03-06T00:00'));
    // The release on the 8th never happened.
    expect(lists('2026-03-12T10:00').now).toEqual(['fixed']);
    expect(lists('2026-03-19T10:00').now).toEqual(['fixed']);
    // It comes out late, after the next cutoff. The date after it stays.
    publish('1.1', '2026-03-12T12:00');
    add('later', '2026-03-10T00:00', closed('2026-03-13T00:00'));
    expect(lists('2026-03-13T10:00')).toEqual({ now: ['later'], later: [], none: [] });
    expect(short(now('2026-03-13T10:00').release)).toBe('2026-03-15T19:00');
  });
  it('keeps the place of moved entries when the dates change', () => {
    const t = at('2026-03-05T10:00');
    const a = add('a', '2026-03-05T05:00');
    const b = add('b', '2026-03-03T00:00');
    add('released', '2026-02-20T00:00', { upstream: 'closed', closedAt: at('2026-02-28T00:00') });
    const w = now('2026-03-05T10:00');
    ctx.items.act([a], 'slot', String(w.release));
    ctx.items.act([b], 'slot', String(w.next.release));
    const show = () => { const l = windows(ctx, t)[0]!.lists; return [l.now.map((i) => i.title), l.later.map((i) => i.title)]; };
    for (const patch of [{ time: '18:00' }, { day: 6, anchor: '2026-03-07' }, { day: 1, anchor: '2026-03-09', every: 2 }, { time: '20:00' }]) {
      setSchedule(ctx, p, { ...base, ...patch }, t);
      expect(show(), JSON.stringify(patch)).toEqual([['a'], ['b']]);
    }
  });
  it('can be moved by hand and back', () => {
    const t = Date.now();
    ctx.db.update('projects', p, { release_window: JSON.stringify({ ...base, since: t }) });
    const a = add('a', '2026-03-03T00:00');
    const todo = ctx.items.create({ source: 'todo', title: 'todo', body: '', projectId: p, priority: 0, due: null, url: null, author: null });
    const show = () => { const w = windows(ctx)[0]!; return [w.total, w.later, w.none]; };
    expect(show()).toEqual([1, 0, 0]);
    const { undo } = ctx.items.act([a], 'slot', slotFor(ctx, [a], 'later'));
    ctx.items.act([todo], 'slot', slotFor(ctx, [todo], 'now'));
    expect(show()).toEqual([1, 1, 0]);
    ctx.items.undo(undo!);
    ctx.items.act([todo], 'slot', slotFor(ctx, [todo], 'none'));
    expect(show()).toEqual([1, 0, 1]);
    expect(() => ctx.items.act([a], 'slot', 'x')).toThrow();
    ctx.db.update('projects', p, { release_window: null });
    expect(windows(ctx)).toEqual([]);
    expect(() => slotFor(ctx, [a], 'now')).toThrow();
  });
});
