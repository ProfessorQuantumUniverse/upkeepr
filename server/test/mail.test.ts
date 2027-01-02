import { beforeEach, describe, expect, it } from 'vitest';
import type { Context } from '../src/context.ts';
import { importMail, parseForward } from '../src/sources/mail.ts';
import { context } from './helpers.ts';

const samples: Record<string, string> = {
  gmail: 'Bitte ansehen\n\n---------- Forwarded message ---------\nFrom: Ann Smith <ann@example.com>\nDate: Mon, Jan 5, 2026 at 10:12 AM\nSubject: Crash in Foo\nTo: <me@example.org>\n\n\nIt crashes.\n\nFrom: here on nothing works',
  gmailDe: '---------- Weitergeleitete Nachricht ---------\nVon: Ann Smith <ann@example.com>\nDate: Mo., 5. Jan. 2026 um 10:12 Uhr\nSubject: Crash in Foo\nTo: <me@example.org>\n\nIt crashes.',
  outlookDe: 'FYI\n\n________________________________\nVon: Ann Smith <ann@example.com>\nGesendet: Montag, 5. Januar 2026 10:12\nAn: me@example.org <me@example.org>\nBetreff: Crash in Foo\n\nIt crashes.',
  outlook: '-----Original Message-----\nFrom: Ann Smith [mailto:ann@example.com]\nSent: Monday, January 5, 2026 10:12 AM\nTo: me@example.org\nSubject: Crash in Foo\n\nIt crashes.',
  thunderbird: '\n\n-------- Weitergeleitete Nachricht --------\nBetreff: \tCrash in Foo\nDatum: \tMon, 5 Jan 2026 10:12:00 +0100\nVon: \tAnn Smith <ann@example.com>\nAn: \tme@example.org\n\n\nIt crashes.',
  apple: 'Begin forwarded message:\n\n> From: Ann Smith <ann@example.com>\n> Subject: Crash in Foo\n> Date: 5 January 2026 at 10:12:00 CET\n> To: me@example.org\n> \n> It crashes.',
  bare: 'Von: Ann Smith <ann@example.com>\nGesendet: Montag, 5. Januar 2026 10:12\nAn: me@example.org\nBetreff: Crash in Foo\n\nIt crashes.',
  gmailHtml: '---------- Forwarded message ---------\n*From:* Ann Smith <ann@example.com>\n*Subject:* Crash in Foo\n\nIt crashes.',
};

describe('forwarded mails', () => {
  for (const [name, text] of Object.entries(samples)) {
    it(name, () => {
      const f = parseForward(text)!;
      expect(f).toMatchObject({ name: 'Ann Smith', address: 'ann@example.com', subject: 'Crash in Foo' });
      expect(f.text.startsWith('It crashes.')).toBe(true);
    });
  }
  it('leaves normal mails alone', () => expect(parseForward('Hi,\n\nfrom: my point of view this is fine.\n\nBye')).toBeNull());
});

let ctx: Context;
beforeEach(() => {
  ctx = context();
  ctx.settings.set('general', { myAddresses: ['me@example.org'] });
  ctx.projects.create('Foo');
  ctx.projects.create('Foo Camera');
});
const mail = (h: Record<string, string>, body = 'Hello') => Object.entries({ From: 'Ann <ann@example.com>', To: 'inbox@example.org', Subject: 'Hi', 'Message-ID': `<${Math.random()}@x>`, ...h }).map(([k, v]) => `${k}: ${v}`).join('\r\n') + `\r\n\r\n${body.replace(/\n/g, '\r\n')}`;
const all = () => ctx.items.list({ view: 'all', sort: 'oldest' }).items;
const nameOf = (id: number | null) => ctx.projects.all().find((p) => p.id === id)?.name ?? null;

it('a forwarded mail shows the original sender and finds its project', async () => {
  await importMail(ctx, mail({ From: 'Me <me@example.org>', Subject: 'Fwd: Crash in Foo' }, samples.gmail));
  expect(all()[0]).toMatchObject({ author: 'Ann Smith', title: 'Crash in Foo', meta: { address: 'ann@example.com', comment: 'Bitte ansehen', forwarded: true }, mine: 0 });
  expect(nameOf(all()[0]!.project_id)).toBe('Foo');
});

it('prefers the longer app name and leaves the rest unsorted', async () => {
  for (const Subject of ['foo camera is great', 'Food is great']) await importMail(ctx, mail({ Subject }));
  expect(all().map((i) => nameOf(i.project_id)).sort()).toEqual(['Foo Camera', null].sort());
});

it('keeps conversations together and ignores duplicates', async () => {
  const first = mail({ 'Message-ID': '<a@x>', Subject: 'Help' });
  expect(await importMail(ctx, first)).toBe('new');
  expect(await importMail(ctx, first)).toBe('known');
  ctx.items.act([all()[0]!.id], 'waiting');
  expect(await importMail(ctx, mail({ From: 'me@example.org', 'In-Reply-To': '<a@x>', 'Message-ID': '<b@x>', Subject: 'Re: Help' }))).toBe('reply');
  expect(all()[0]!.status).toBe('waiting');
  expect(await importMail(ctx, mail({ 'In-Reply-To': '<b@x>', Subject: 'Re: Help' }))).toBe('reply');
  expect(all()).toHaveLength(1);
  expect(all()[0]).toMatchObject({ status: 'open', reply: 1 });
});

it('files newsletters and machines under bots', async () => {
  await importMail(ctx, mail({ 'List-Unsubscribe': '<mailto:x@y.z>' }));
  await importMail(ctx, mail({ From: 'noreply@shop.example' }));
  expect(ctx.items.counts()).toMatchObject({ open: 0, bots: 2 });
});

it('stores attachments and unpacks attached mails', async () => {
  const inner = mail({ From: 'Bob <bob@example.com>', Subject: 'Inner', 'Message-ID': '<inner@x>' }, 'from bob');
  const raw = `From: me@example.org\r\nSubject: Fwd: Inner\r\nMessage-ID: <outer@x>\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary=B\r\n\r\n--B\r\nContent-Type: text/plain\r\n\r\nsee below\r\n--B\r\nContent-Type: message/rfc822\r\nContent-Disposition: attachment; filename=m.eml\r\n\r\n${inner}\r\n--B\r\nContent-Type: image/png; name=a.png\r\nContent-Disposition: attachment; filename=a.png\r\nContent-Transfer-Encoding: base64\r\n\r\niVBORw0KGgo=\r\n--B--\r\n`;
  await importMail(ctx, raw);
  expect(all()[0]).toMatchObject({ author: 'Bob', title: 'Inner' });
  expect(ctx.db.all('SELECT name, mime, size FROM attachments')).toEqual([expect.objectContaining({ name: 'a.png', mime: 'image/png', size: 8 })]);
});

it('remembers which mail an answer belongs to', async () => {
  const ref = () => all()[0]!.meta.messageId;
  await importMail(ctx, mail({ 'Message-ID': '<a@x>', Subject: 'Help' }));
  expect(ref()).toBe('<a@x>');
  await importMail(ctx, mail({ 'Message-ID': '<b@x>', 'In-Reply-To': '<a@x>', Subject: 'Re: Help' }));
  expect(ref()).toBe('<b@x>');
  await importMail(ctx, mail({ From: 'me@example.org', 'Message-ID': '<c@x>', 'In-Reply-To': '<b@x>', Subject: 'Re: Help' }));
  expect(ref()).toBe('<b@x>');
});

it('takes the original from a forward, and finds the conversation again', async () => {
  const fwd = (h: Record<string, string>) => importMail(ctx, mail({ From: 'me@example.org', Subject: 'Fwd: Crash in Foo', ...h }, samples.gmail));
  await fwd({ 'In-Reply-To': '<orig@x>', References: '<older@x> <orig@x>' });
  expect(all()[0]!.meta.messageId).toBe('<orig@x>');
  expect(await fwd({ References: '<orig@x> <second@x>' })).toBe('reply');
  expect(all()).toHaveLength(1);
  await importMail(ctx, mail({ From: 'me@example.org', Subject: 'Fwd: Other' }, samples.gmail!.replace('Crash in Foo', 'Other')));
  expect(all().find((i) => i.title === 'Other')!.meta.messageId).toBeNull();
});
