import type { Detail } from './api.ts';

const WRAP = 76;
/** Windows cuts off longer links when it hands them to the mail app. */
const MAX_LINK = 1900;
type Mail = Pick<Detail, 'title' | 'author' | 'body' | 'created_at' | 'meta' | 'messages'>;

const last = (d: Mail) => d.messages.findLast((m) => m.kind === 'mail' && !m.mine && !m.bot) ?? d;
const messageId = (d: Mail) => (/^<[^<>\s]+>$/.test(d.meta.messageId ?? '') ? (d.meta.messageId as string) : null);
const wrap = (line: string) => line.replace(new RegExp(`(.{1,${WRAP}})(?:\\s+|$)|(\\S{${WRAP}})`, 'gu'), (x) => `${x.trimEnd()}\n`).trimEnd();
const quote = (text: string) => text.trim().split(/\r?\n/).flatMap((l) => wrap(l).split('\n')).map((l) => (l.startsWith('>') ? `>${l}` : `> ${l}`.trimEnd()));

/**
 * An answer, not a new conversation: it names the mail it belongs to and quotes it.
 * Mail apps that ignore `In-Reply-To` at least show the recipient what it is about.
 */
export function replyLink(d: Mail, intro: (name: string, at: number) => string): string | null {
  if (!d.meta.address) return null;
  const m = last(d);
  const id = messageId(d);
  const subject = /^\s*(re|aw|antw)\s*:/i.test(d.title) ? d.title : `Re: ${d.title}`;
  const e = (s: string) => encodeURIComponent(s.replace(/\p{Surrogate}/gu, '\ufffd'));
  const head = `mailto:${e(d.meta.address).replace('%40', '@')}?subject=${e(subject)}${id ? `&In-Reply-To=${e(id)}` : ''}`;
  const top = `&body=${e(`\r\n\r\n${intro(m.author || d.meta.address, m.created_at)}`)}`;
  if (head.length + top.length > MAX_LINK) return head;
  let body = top;
  const more = e('\r\n> …');
  for (const l of quote(m.body)) {
    const line = e(`\r\n${l}`);
    if (head.length + body.length + line.length + more.length > MAX_LINK) return head + body + more;
    body += line;
  }
  return head + body;
}

/** Opens the mail itself in Gmail, where "Reply" always stays in the conversation. */
export function gmailLink(d: Mail, account: string) {
  const id = messageId(d);
  const q = id ? `rfc822msgid:${id.slice(1, -1)}` : `from:(${d.meta.address}) subject:"${d.title.replace(/^\s*((re|aw|antw|fwd?|wg)\s*:\s*)+/i, '').replaceAll('"', ' ')}"`;
  return `https://mail.google.com/mail/?authuser=${encodeURIComponent(account)}#search/${encodeURIComponent(q)}`;
}
