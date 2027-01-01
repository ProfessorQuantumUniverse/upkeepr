import { beforeEach, describe, expect, it } from 'vitest';
import type { Context } from '../src/context.ts';
import type { Happening, Incoming } from '../src/items.ts';
import { context } from './helpers.ts';

let ctx: Context;
let events: Happening[];
const T = Date.now() - 86_400_000;
const issue = (n: number, more: Partial<Incoming> = {}): Incoming => ({ source: 'issue', extId: String(n), projectId: null, number: n, title: `Issue ${n}`, body: '', author: 'ann', upstream: 'open', createdAt: T, ...more });
const say = (id: number, ext: string, more: object = {}) => ctx.items.receiveMessage(id, { extId: ext, author: 'ann', body: 'hello', createdAt: Date.now(), ...more });
const status = (id: number) => ctx.items.byId(id)!.status;

beforeEach(() => {
  ctx = context();
  events = [];
  ctx.items.onHappening = (h) => events.push(h);
});

describe('coming back after checking off', () => {
  it('a human brings an entry back, bots and the maintainer do not', () => {
    const { id } = ctx.items.receive(issue(1));
    for (const action of ['done', 'waiting'] as const) {
      ctx.items.act([id], action);
      say(id, `${action}-bot`, { bot: true });
      say(id, `${action}-me`, { mine: true });
      expect(status(id)).toBe(action);
      say(id, `${action}-human`);
      expect(status(id)).toBe('open');
      expect(ctx.items.byId(id)!.reply).toBe(1);
    }
    expect(events.map((e) => e.type)).toEqual(['new', 'reply', 'reply']);
  });
  it('seeing the same comment twice changes nothing', () => {
    const { id } = ctx.items.receive(issue(1));
    say(id, 'c1');
    ctx.items.act([id], 'done');
    say(id, 'c1');
    expect(status(id)).toBe('done');
  });
  it('an answer by the maintainer clears the reply mark', () => {
    const { id } = ctx.items.receive(issue(1));
    ctx.items.act([id], 'done');
    say(id, 'a', { createdAt: Date.now() + 1000 });
    say(id, 'b', { mine: true, createdAt: Date.now() + 2000 });
    expect(ctx.items.byId(id)!.reply).toBe(0);
  });
});

describe('closed on GitHub', () => {
  it('counts as done, but later comments bring it back and keep it back', () => {
    const { id } = ctx.items.receive(issue(1));
    const closedAt = Date.now() - 5000;
    ctx.items.receive(issue(1, { upstream: 'closed', closedAt }));
    expect(ctx.items.byId(id)).toMatchObject({ status: 'done', done_reason: 'upstream' });
    say(id, 'before', { createdAt: closedAt - 1000 });
    expect(status(id)).toBe('done');
    say(id, 'after');
    expect(status(id)).toBe('open');
    ctx.items.receive(issue(1, { upstream: 'closed', closedAt }));
    expect(status(id)).toBe('open');
  });
  it('reopening brings it back', () => {
    const { id } = ctx.items.receive(issue(1));
    ctx.items.act([id], 'done');
    ctx.items.receive(issue(1, { upstream: 'closed', closedAt: Date.now() }));
    ctx.items.receive(issue(1));
    expect(status(id)).toBe('open');
  });
});

describe('bundles', () => {
  const three = () => [1, 2, 3].map((n) => ctx.items.receive(issue(n)).id);
  it('act as one entry', () => {
    const [a, b, c] = three() as [number, number, number];
    ctx.items.act([b, a], 'bundle', a);
    expect(ctx.items.list({ view: 'open' }).items.map((i) => i.id).sort()).toEqual([a, c]);
    ctx.items.act([a], 'done');
    expect(status(b)).toBe('done');
    say(b, 'x');
    expect([status(a), ctx.items.list({ view: 'open' }).items.find((i) => i.id === a)!.reply, status(b)]).toEqual(['open', 1, 'open']);
  });
  it('closing the lead on GitHub keeps the rest visible', () => {
    const [a, b, c] = three() as [number, number, number];
    ctx.items.act([a, b, c], 'bundle', a);
    ctx.items.act([a], 'priority', 3);
    ctx.items.receive(issue(1, { upstream: 'closed', closedAt: Date.now() }));
    const open = ctx.items.list({ view: 'open' }).items;
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ id: b, priority: 3, children: 2 });
  });
  it('can be undone', () => {
    const [a, b] = three() as [number, number];
    const { undo } = ctx.items.act([a, b], 'bundle', a);
    expect(ctx.items.undo(undo!)).toBe(true);
    expect(ctx.items.byId(b)!.parent_id).toBeNull();
    expect(ctx.items.undo(undo!)).toBe(false);
  });
});

it('undo restores every action', () => {
  const { id } = ctx.items.receive(issue(1));
  const before = ctx.items.byId(id);
  for (const [action, value] of [['done'], ['snooze', Date.now() + 1e6], ['waiting'], ['priority', 3], ['read']] as const) {
    const { undo } = ctx.items.act([id], action, value);
    expect(ctx.items.byId(id)).not.toEqual(before);
    ctx.items.undo(undo!);
    expect(ctx.items.byId(id)).toEqual(before);
  }
});

it('undo brings back deleted entries', () => {
  const id = ctx.items.create({ source: 'todo', title: 'Write docs', body: '', projectId: null, priority: 2, due: null, url: null, author: null });
  const { undo } = ctx.items.act([id], 'delete');
  expect(ctx.items.byId(id)).toBeUndefined();
  ctx.items.undo(undo!);
  expect(ctx.items.byId(id)!.title).toBe('Write docs');
  expect(ctx.items.list({ view: 'all', search: 'docs' }).total).toBe(1);
});

it('snoozed entries return on time', () => {
  const { id } = ctx.items.receive(issue(1));
  ctx.items.act([id], 'snooze', Date.now() + 1000);
  ctx.items.wakeSnoozed();
  expect(status(id)).toBe('snoozed');
  ctx.items.wakeSnoozed(Date.now() + 2000);
  expect(ctx.items.byId(id)).toMatchObject({ status: 'open', returned: 1 });
});

it('the first import is silent, bots stay separate and do not count', () => {
  ctx.items.receive(issue(1), true);
  ctx.items.receive(issue(2, { bot: true }));
  expect(events).toHaveLength(0);
  expect(ctx.items.counts()).toMatchObject({ open: 1, bots: 1 });
});

it('search finds parts of words, threads, notes and numbers', () => {
  const { id } = ctx.items.receive(issue(12, { title: 'Kameraabsturz', body: 'beim Öffnen' }));
  say(id, 'c', { body: 'stack overflow in "Renderer"' });
  ctx.items.edit(id, { notes: 'vermutlich Speicher' });
  for (const q of ['absturz', 'offnen', 'renderer', 'SPEICHER', '#12', '12', '"Rend', 'absturz speicher']) expect(ctx.items.list({ view: 'all', search: q }).total, q).toBe(1);
  for (const q of ['nothing', "'; DROP", '%', 'a*b']) expect(ctx.items.list({ view: 'all', search: q }).total, q).toBe(0);
});

it('muting a sender moves everything to bots and can be undone', () => {
  const { id } = ctx.items.receive(issue(1, { author: 'Scanner' }));
  let bots: string[] = [];
  const r = ctx.items.mute([id], () => bots, (b) => (bots = b));
  expect([bots, ctx.items.counts().open]).toEqual([['scanner'], 0]);
  ctx.items.undo(r.undo!);
  expect([bots, ctx.items.counts().open]).toEqual([[], 1]);
});
