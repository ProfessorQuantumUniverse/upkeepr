import { expect, it } from 'vitest';
import { gmailLink, replyLink } from '../src/lib/mail.ts';

const mail = (more: object = {}) => ({ title: 'Crash in Foo', author: 'Ann', body: 'It crashes.\n\nBye & thanks', created_at: 1, meta: { address: 'ann+x@example.com', messageId: '<a/b+c@x>' }, messages: [], ...more }) as any;
const intro = (name: string) => `${name} wrote:`;
const parse = (url: string) => Object.fromEntries(url.split('?')[1]!.split('&').map((x) => x.split('=').map(decodeURIComponent)));

it('answers the mail instead of starting a new conversation', () => {
  const url = replyLink(mail(), intro)!;
  expect(url.startsWith('mailto:ann%2Bx@example.com?')).toBe(true);
  expect(parse(url)).toEqual({ subject: 'Re: Crash in Foo', 'In-Reply-To': '<a/b+c@x>', body: '\r\n\r\nAnn wrote:\r\n> It crashes.\r\n>\r\n> Bye & thanks' });
  expect(parse(replyLink(mail({ title: 'AW: Crash', meta: { address: 'a@b.c', messageId: 'x&bcc=y' } }), intro)!)).toMatchObject({ subject: 'AW: Crash' });
  expect(replyLink(mail({ meta: {} }), intro)).toBeNull();
});
it('quotes the latest mail from them, and only as much as fits', () => {
  const m = (body: string, mine = 0) => ({ kind: 'mail', mine, bot: 0, author: 'Ann', body, created_at: 2 });
  expect(parse(replyLink(mail({ messages: [m('second'), m('my answer', 1)] }), intro)!).body).toContain('> second');
  const url = replyLink(mail({ body: 'Ä😀 wörter '.repeat(500) + '😀'.repeat(200) }), intro)!;
  expect(url.length).toBeLessThanOrEqual(1900);
  expect(parse(url).body).toMatch(/> …$/);
});
it('finds the mail in Gmail, also without its id', () => {
  const q = (d: any) => decodeURIComponent(gmailLink(d, 'me@gmail.com').split('#search/')[1]!);
  expect(q(mail())).toBe('rfc822msgid:a/b+c@x');
  expect(q(mail({ title: 'Re: Say "hi"', meta: { address: 'a@b.c' } }))).toBe('from:(a@b.c) subject:"Say  hi "');
});
