import { ImapFlow } from 'imapflow';
import type { Context } from '../context.ts';
import type { Settings } from '../settings.ts';
import { importMail } from './mail.ts';
import { PartialError, SourceError } from './http.ts';

async function connect(cfg: Settings['imap']) {
  const client = new ImapFlow({ host: cfg.host, port: cfg.port, secure: cfg.secure, auth: { user: cfg.user, pass: cfg.password }, logger: false, connectionTimeout: 20_000, greetingTimeout: 15_000, socketTimeout: 60_000, ...(cfg.secure ? {} : { doSTARTTLS: true }) });
  client.on('error', () => {});
  try {
    await client.connect();
  } catch (e: any) {
    throw new SourceError(e.authenticationFailed ? 'The mailbox rejected user name or password' : `Cannot connect to ${cfg.host}: ${e.message}`);
  }
  return client;
}

export async function testImap(cfg: Settings['imap']) {
  const client = await connect(cfg);
  try {
    const s = await client.status(cfg.folder, { messages: true, unseen: true });
    if (!s) throw new Error('missing');
    return { messages: s.messages ?? 0, unseen: s.unseen ?? 0 };
  } catch {
    throw new SourceError(`Folder "${cfg.folder}" was not found`);
  } finally {
    await client.logout().catch(() => {});
  }
}

/** Picks up unread mails from a dedicated mailbox and marks them as read, or removes them if configured. */
export async function syncImap(ctx: Context) {
  const cfg = ctx.settings.get('imap');
  const client = await connect(cfg);
  const broken: string[] = [];
  try {
    const lock = await client.getMailboxLock(cfg.folder);
    try {
      const found = await client.search({ seen: false }, { uid: true });
      for (const uid of (found || []).slice(0, 200)) {
        const m = await client.fetchOne(String(uid), { source: { maxLength: 40 * 1024 * 1024 }, envelope: true }, { uid: true });
        if (!m || !m.source) continue;
        try {
          await importMail(ctx, m.source, { to: m.envelope?.to?.[0]?.address, fallbackId: `imap-${cfg.user}-${client.mailbox && client.mailbox.uidValidity}-${uid}` });
        } catch (e: any) {
          broken.push(e.message);
          continue;
        }
        if (cfg.after === 'delete') await client.messageDelete(String(uid), { uid: true });
        else await client.messageFlagsAdd(String(uid), ['\\Seen'], { uid: true });
      }
    } finally {
      lock.release();
    }
  } catch (e: any) {
    throw e instanceof SourceError ? e : new SourceError(`Mailbox error: ${e.responseText ?? e.message}`);
  } finally {
    await client.logout().catch(() => client.close());
  }
  if (broken.length) throw new PartialError(`Could not read ${broken.length} mail(s): ${broken[0]}`);
}
