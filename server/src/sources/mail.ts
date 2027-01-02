import PostalMime, { type Email } from 'postal-mime';
import { type Context, isBotLogin } from '../context.ts';
import { cleanMailHtml, htmlToText } from '../text.ts';

const MARKERS = [
  /^-{2,}[ \t]*(Forwarded message|Weitergeleitete Nachricht|Original Message|Ursprüngliche Nachricht|Originalnachricht|Forwarded Message)[ \t]*-{2,}[ \t]*$/im,
  /^(Begin forwarded message|Anfang der weitergeleiteten Nachricht|Anfang der weitergeleiteten E-Mail)[ \t]*:[ \t]*$/im,
  /^_{20,}[ \t]*$/m,
];
const FIELDS: Record<string, 'from' | 'date' | 'subject' | 'to'> = {
  from: 'from', von: 'from', date: 'date', datum: 'date', sent: 'date', gesendet: 'date', subject: 'subject', betreff: 'subject', to: 'to', an: 'to', cc: 'to', 'reply-to': 'to', 'antwort an': 'to', kopie: 'to',
};
const FWD_PREFIX = /^\s*((fwd?|wg|wtr)\s*:\s*)+/i;
const ANY_PREFIX = /^\s*((re|aw|antw|fwd?|wg|wtr)(\[\d+])?\s*:\s*)+/i;

export interface Forwarded { name: string; address: string; subject: string | null; date: number | null; text: string; comment: string }

const stripLine = (l: string) => l.replace(/^[\s>]*/, '').replace(/\*/g, '').replace(/\u200e|\u200f|\u00a0/g, ' ');

const MONTHS = ['jan', 'feb', 'mär', 'apr', 'mai', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dez'];

/** Also reads German dates, with the day first. Dates in the future are not believed. */
export function parseDate(s: string): number | null {
  const m = /(\d{1,2})\.\s?(\d{1,2}|\p{L}{3,9})\.?\s?(\d{4}|\d{2})\b(?:\D{1,12}(\d{1,2}):(\d{2})(?::(\d{2}))?)?/u.exec(s);
  const month = m ? (/^\d/.test(m[2]!) ? Number(m[2]) - 1 : MONTHS.indexOf(m[2]!.toLowerCase().replace('mae', 'mär').slice(0, 3))) : -1;
  const t = m && month >= 0 && month < 12
    ? new Date(Number(m[3]!.length === 2 ? `20${m[3]}` : m[3]), month, Number(m[1]), Number(m[4] ?? 0), Number(m[5] ?? 0), Number(m[6] ?? 0)).getTime()
    : Date.parse(s.replace(/\bum\b|\bat\b/g, ''));
  return Number.isNaN(t) ? null : Math.min(t, Date.now());
}

/** Understands inline forwards from Gmail, Outlook, Thunderbird and Apple Mail in English and German. */
export function parseForward(text: string): Forwarded | null {
  const t = text.slice(0, MAX_TEXT).replace(/\r\n/g, '\n');
  let start = -1;
  let after = 0;
  for (const m of MARKERS) {
    const hit = m.exec(t);
    if (hit && (start < 0 || hit.index < start)) {
      start = hit.index;
      after = hit.index + hit[0].length;
    }
  }
  if (start < 0) {
    // Outlook on the web and some phones write the header block without any marker.
    const hit = /^[ \t>*]*(From|Von)[ \t]*:\*?[ \t].+\n(?:.*\n){0,3}?[ \t>*]*(Subject|Betreff|Sent|Gesendet|Date|Datum)[ \t]*:/im.exec(t);
    if (!hit) return null;
    start = after = hit.index;
  }
  const lines = t.slice(after).split('\n');
  const head: Partial<Record<'from' | 'date' | 'subject' | 'to', string>> = {};
  let n = 0;
  let last: 'from' | 'date' | 'subject' | 'to' | null = null;
  for (; n < lines.length; n++) {
    const line = stripLine(lines[n]!.slice(0, 1000));
    if (!line.trim()) {
      if (Object.keys(head).length && !(head.from === '' || head.subject === '')) break;
      continue;
    }
    const m = /^([A-Za-zäöüÄÖÜ -]{2,20}?)\s*:\s*(.*)$/.exec(line);
    const field = m && FIELDS[m[1]!.trim().toLowerCase()];
    if (field) {
      if (head[field] === undefined) head[field] = m![2]!.trim();
      last = field;
    } else if (last && n < 60) head[last] = `${head[last]} ${line.trim()}`.trim();
    else return null;
  }
  if (!head.from) return null;
  const address = /[^\s<>"'()[\]:;,]+@[^\s<>"'()[\]:;,]+\.[^\s<>"'()[\]:;,]+/.exec(head.from)?.[0]?.toLowerCase() ?? '';
  const name = head.from.replace(/<[^>]*>|\[mailto:[^\]]*]|\([^)]*@[^)]*\)/gi, '').replace(/["']/g, '').replace(address, '').trim();
  if (!address && !name) return null;
  const parsed = parseDate(head.date ?? '');
  const body = lines.slice(n).join('\n').trim();
  const quoted = body.split('\n').filter((l) => l.trim()).every((l) => /^\s*>/.test(l));
  return {
    name: name || address, address, subject: head.subject || null, date: parsed,
    text: quoted ? body.replace(/^[ \t]*> ?/gm, '').trim() : body, comment: t.slice(0, start).trim(),
  };
}

const MAX_TEXT = 200_000;
const baseSubject = (s: string) => s.replace(ANY_PREFIX, '').trim();
const MAX_ATTACHMENT = 10 * 1024 * 1024;

/** Turns one raw mail into an entry, or adds it to the conversation it belongs to. Safe to call twice. */
export async function importMail(ctx: Context, raw: Uint8Array | ArrayBuffer | string, opts: { to?: string; fallbackId?: string } = {}): Promise<'new' | 'reply' | 'known'> {
  let mail: Email = await PostalMime.parse(raw as any);
  const outer = mail;
  const general = ctx.settings.get('general');
  const mine = new Set(general.myAddresses.map((a) => a.toLowerCase()));
  const header = (m: Email, k: string) => m.headers.find((h) => h.key === k)?.value ?? '';
  const messageId = mail.messageId || opts.fallbackId || '';
  if (messageId && ctx.db.get('SELECT 1 FROM mail_ids WHERE message_id = ?', messageId)) return 'known';

  let name = mail.from?.name || mail.from?.address || '';
  let address = (mail.from?.address ?? '').toLowerCase();
  let subject = mail.subject?.trim().slice(0, 1000) || '';
  let text = mail.text?.trim() || (mail.html ? htmlToText(mail.html) : '');
  let html = mail.html || null;
  let date = parseDate(mail.date ?? '') ?? Date.now();
  let forwardedBy: string | null = null;
  let comment = '';
  const fromMe = mine.has(address);

  const attached = mail.attachments.find((a) => a.mimeType === 'message/rfc822');
  if (attached && (fromMe || FWD_PREFIX.test(subject) || !text)) {
    mail = await PostalMime.parse(attached.content as any);
    forwardedBy = address;
    comment = text;
    name = mail.from?.name || mail.from?.address || name;
    address = (mail.from?.address ?? '').toLowerCase();
    subject = mail.subject?.trim() || baseSubject(subject);
    text = mail.text?.trim() || (mail.html ? htmlToText(mail.html) : '');
    html = mail.html || null;
    date = parseDate(mail.date ?? '') ?? date;
  } else if (FWD_PREFIX.test(subject) || (fromMe && !mail.inReplyTo)) {
    const f = parseForward(text);
    if (f) {
      forwardedBy = address;
      ({ name, address, comment } = f);
      subject = f.subject || subject.replace(FWD_PREFIX, '');
      text = f.text;
      date = f.date ?? date;
      html = null; // The HTML still contains the wrapper of the forward.
    }
  }
  text = text.slice(0, MAX_TEXT);
  subject ||= text.split('\n')[0]!.slice(0, 100) || '(no subject)';
  const isMine = mine.has(address);
  const automated = /auto-(generated|replied|notified)/i.test(header(mail, 'auto-submitted')) || /bulk|junk|list/i.test(header(mail, 'precedence')) || !!header(mail, 'list-unsubscribe') || /^(no-?reply|do-?not-?reply|mailer-daemon|notifications?|postmaster)@/i.test(address);
  const bot = !isMine && (automated || isBotLogin(ctx, address));
  const safeHtml = html ? cleanMailHtml(html).slice(0, MAX_TEXT * 3) : null;

  // The mail an answer has to refer to, so that it stays in the conversation. Forwards name the original in their own header.
  const ids = (s: string | undefined) => s?.match(/<[^<>\s]+>/g) ?? [];
  const original = (mail === outer && forwardedBy ? (ids(header(outer, 'x-forwarded-message-id'))[0] ?? ids(outer.inReplyTo)[0] ?? ids(outer.references).at(-1)) : ids(mail.messageId)[0]) ?? null;

  return ctx.db.tx(() => {
    const refs: string[] = [outer.inReplyTo, outer.references, mail.inReplyTo, mail.references].filter(Boolean).join(' ').match(/<[^<>\s]+>/g) ?? [];
    if (mail !== outer && mail.messageId) refs.push(mail.messageId);
    let thread: number | undefined;
    for (const r of refs) thread ??= ctx.db.get<{ item_id: number }>('SELECT item_id FROM mail_ids WHERE message_id = ?', r)?.item_id;
    // Forwards lose the thread, so the same sender with the same subject counts as one conversation.
    if (!thread && address && /^\s*(re|aw|antw)/i.test(subject)) {
      thread = ctx.db.all<{ id: number; title: string }>("SELECT id, title FROM items WHERE source = 'mail' AND json_extract(meta, '$.address') = ? AND activity_at > ? ORDER BY activity_at DESC", address, Date.now() - 90 * 86_400_000)
        .find((i) => baseSubject(i.title).toLowerCase() === baseSubject(subject).toLowerCase())?.id;
    }

    let itemId: number;
    let messageRow: number | null = null;
    let result: 'new' | 'reply' = 'new';
    if (thread) {
      itemId = thread;
      result = 'reply';
      const old = ctx.items.byId(itemId)!;
      if (!isMine && !bot && date >= old.activity_at) ctx.db.update('items', itemId, { meta: JSON.stringify({ ...JSON.parse(old.meta), messageId: original }) });
      messageRow = ctx.items.receiveMessage(itemId, { extId: messageId || `mail-${date}-${address}`, kind: 'mail', author: name, mine: isMine, bot, body: text, html: safeHtml, createdAt: date });
    } else {
      const project = ctx.projects.match(subject, opts.to ?? '', comment.slice(0, 20_000), text.slice(0, 20_000));
      const r = ctx.items.receive({
        source: 'mail', extId: messageId || `mail-${date}-${address}-${subject}`, projectId: project, title: subject, body: text, html: safeHtml, author: name, mine: isMine && !forwardedBy, bot, createdAt: date,
        meta: { address, to: opts.to ?? outer.to?.[0]?.address ?? null, forwarded: !!forwardedBy, comment: comment || undefined, messageId: original },
      });
      if (!r.isNew) return 'known';
      itemId = r.id;
    }
    for (const id of new Set([messageId, mail.messageId, original])) if (id) ctx.db.run('INSERT OR IGNORE INTO mail_ids (message_id, item_id) VALUES (?, ?)', id, itemId);
    const files = [...mail.attachments, ...(mail !== outer ? outer.attachments.filter((a) => a !== attached) : [])];
    for (const a of files.slice(0, 20)) {
      const data = typeof a.content === 'string' ? new TextEncoder().encode(a.content) : new Uint8Array(a.content as ArrayBuffer);
      ctx.db.insert('attachments', { item_id: itemId, message_id: messageRow, name: (a.filename || 'attachment').slice(0, 200), mime: a.mimeType || 'application/octet-stream', size: data.byteLength, data: data.byteLength <= MAX_ATTACHMENT ? data : null });
    }
    return result;
  });
}
