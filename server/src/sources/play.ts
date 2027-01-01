import { createSign } from 'node:crypto';
import type { Context } from '../context.ts';
import { isPrerelease } from '../text.ts';
import { storeVersions, type Why } from '../releases.ts';
import { lasting, PartialError, request, SourceError } from './http.ts';

const API = 'https://androidpublisher.googleapis.com/androidpublisher/v3/applications/';
const VITALS = 'https://playdeveloperreporting.googleapis.com/v1beta1/apps/';
const SCOPE = { publisher: 'https://www.googleapis.com/auth/androidpublisher', vitals: 'https://www.googleapis.com/auth/playdeveloperreporting' };

/**
 * Reads from Google Play. There is no read-only OAuth scope, so the limit is
 * here: after signing in, this class sends nothing but GET requests to four
 * fixed endpoints. It never opens an "edit" and never replies to reviews.
 */
export class Play {
  private tokens = new Map<string, { value: string; expires: number }>();
  private account: { client_email: string; private_key: string };

  constructor(json: string) {
    try {
      this.account = JSON.parse(json);
    } catch {
      throw new SourceError('The service account key is not valid JSON');
    }
    if (!this.account.client_email || !this.account.private_key) throw new SourceError('This is not a service account key (client_email or private_key is missing)');
  }

  private async auth(scope: string) {
    const known = this.tokens.get(scope);
    if (known && Date.now() < known.expires) return known.value;
    const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    const aud = 'https://oauth2.googleapis.com/token';
    const unsigned = `${enc({ alg: 'RS256', typ: 'JWT' })}.${enc({ iss: this.account.client_email, scope, aud, iat: now, exp: now + 3600 })}`;
    let signature: string;
    try {
      signature = createSign('RSA-SHA256').update(unsigned).sign(this.account.private_key, 'base64url');
    } catch {
      throw new SourceError('The private key of the service account cannot be read');
    }
    const res = await request(aud, { method: 'POST', body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${signature}` }) });
    if (!res.ok) throw new SourceError(`Google rejected the service account (${res.status})`, res.status);
    const t = (await res.json()) as { access_token: string; expires_in: number };
    this.tokens.set(scope, { value: t.access_token, expires: Date.now() + (t.expires_in - 120) * 1000 });
    return t.access_token;
  }

  private async get(app: string, path: string, vitals = false) {
    const res = await request(`${vitals ? VITALS : API}${encodeURIComponent(app)}/${path}`, { method: 'GET', headers: { Authorization: `Bearer ${await this.auth(vitals ? SCOPE.vitals : SCOPE.publisher)}` } });
    if (!res.ok) {
      await res.body?.cancel();
      const hint = res.status === 403 || res.status === 401 ? vitals ? 'the "Google Play Developer Reporting API" is not enabled, or the service account lacks the permission' : 'the service account lacks the permission for this app' : res.status === 404 ? 'app not found' : 'Google Play reported an error';
      throw new SourceError(`${hint} (${res.status})`, res.status);
    }
    return res.json() as Promise<any>;
  }

  async reviews(app: string) {
    const out: any[] = [];
    let token = '';
    for (let n = 0; n < 20; n++) {
      const r = await this.get(app, `reviews?maxResults=100${token ? `&token=${encodeURIComponent(token)}` : ''}`);
      out.push(...(r.reviews ?? []));
      token = r.tokenPagination?.nextPageToken ?? '';
      if (!token) break;
    }
    return out;
  }

  async releases(app: string) {
    return ((await this.get(app, 'tracks/production/releases')).releases ?? []) as PlayRelease[];
  }

  /** Crashes and ANRs of the last 28 days, the most widespread ones first. */
  async crashes(app: string) {
    const q = new URLSearchParams({ filter: 'errorIssueType = CRASH OR errorIssueType = ANR', orderBy: 'distinctUsers desc', pageSize: '50' });
    for (const [name, t] of [['startTime', Date.now() - 28 * 86_400_000], ['endTime', Date.now()]] as const) {
      const d = new Date(t);
      for (const [k, v] of [['year', d.getUTCFullYear()], ['month', d.getUTCMonth() + 1], ['day', d.getUTCDate()], ['hours', d.getUTCHours()]] as const) q.set(`interval.${name}.${k}`, String(v));
      q.set(`interval.${name}.timeZone.id`, 'UTC');
    }
    return { query: q, issues: ((await this.get(app, `errorIssues:search?${q}`, true)).errorIssues ?? []) as Crash[] };
  }
  async stackTrace(app: string, issue: string, like: URLSearchParams) {
    const q = new URLSearchParams([...like].filter(([k]) => k.startsWith('interval.')));
    q.set('filter', `errorIssueId = ${issue}`);
    q.set('pageSize', '1');
    return String((await this.get(app, `errorReports:search?${q}`, true)).errorReports?.[0]?.reportText ?? '');
  }
}

interface PlayRelease { releaseName: string; releaseLifecycleState: string; activeArtifacts?: { versionCode: number }[] }
export interface Crash { name: string; type: string; cause?: string; location?: string; errorReportCount?: string; distinctUsers?: string; lastErrorReportTime?: string; issueUri?: string; firstAppVersion?: { versionCode?: string }; lastAppVersion?: { versionCode?: string } }

// Play names releases "123 (1.2.3)" by default.
const versionOf = (r: PlayRelease) => /\(([^()]+)\)\s*$/.exec(r.releaseName)?.[1] ?? r.releaseName;
const codeOf = (r: PlayRelease) => Math.max(0, ...(r.activeArtifacts ?? []).map((a) => Number(a.versionCode)));

/** The state of the newest version that has not reached users yet. The most urgent one wins. */
export function playWhy(list: PlayRelease[]): Why | null {
  const live = Math.max(0, ...list.filter((r) => r.releaseLifecycleState.endsWith('_PUBLISHED') && !r.releaseLifecycleState.endsWith('NOT_PUBLISHED')).map(codeOf));
  const states: [string, Why['kind']][] = [['NOT_APPROVED', 'rejected'], ['APPROVED_NOT_PUBLISHED', 'approved'], ['NOT_SENT_FOR_REVIEW', 'unsent'], ['IN_REVIEW', 'review'], ['QUEUED', 'queued'], ['DRAFT', 'draft']];
  for (const [state, kind] of states) {
    const r = list.find((x) => x.releaseLifecycleState === `RELEASE_LIFECYCLE_STATE_${state}` && (!codeOf(x) || codeOf(x) > live));
    if (r) return { kind, version: versionOf(r) };
  }
  return null;
}

const seconds = (t: any) => Number(t?.seconds ?? 0) * 1000;

export async function syncPlay(ctx: Context, make = (json: string) => new Play(json)) {
  const cfg = ctx.settings.get('play');
  const play = make(cfg.serviceAccount);
  const errors: string[] = [];
  let temporary = 0;
  let worked = 0;
  const failed = (what: string, e: any) => {
    errors.push(`${what}: ${e.message}`);
    if (!lasting(e)) temporary++;
  };
  for (const p of ctx.projects.all()) {
    if (!p.play_id || p.hidden) continue;
    const url = `https://play.google.com/store/apps/details?id=${encodeURIComponent(p.play_id)}`;
    if (cfg.reviews) {
      try {
        const key = `play.imported.${p.id}.${p.play_id}`;
        const first = !ctx.settings.getKv(key);
        for (const r of await play.reviews(p.play_id)) importReview(ctx, p.id, url, r, first, cfg.goodDone);
        if (first) ctx.settings.putKv(key, '1');
        worked++;
      } catch (e: any) {
        failed(`${p.name}, reviews`, e);
      }
    }
    if (cfg.releases) {
      try {
        const all = await play.releases(p.play_id);
        ctx.settings.putKv(`play.why.${p.id}`, JSON.stringify(playWhy(all)));
        const live = all.filter((r) => r.releaseLifecycleState === 'RELEASE_LIFECYCLE_STATE_PUBLISHED');
        storeVersions(ctx, p, 'play', live.map((r) => {
          const version = versionOf(r);
          return { version, code: codeOf(r) || null, prerelease: isPrerelease(version), url };
        }));
        worked++;
      } catch (e: any) {
        failed(`${p.name}, releases`, e);
      }
    }
    if (cfg.crashes) {
      try {
        await importCrashes(ctx, play, p.id, p.play_id, cfg.crashUsers);
        worked++;
      } catch (e: any) {
        failed(`${p.name}, crashes`, e);
      }
    }
  }
  if (errors.length) throw new (temporary && !worked ? SourceError : PartialError)(errors.join('\n'));
}

async function importCrashes(ctx: Context, play: Play, projectId: number, app: string, minUsers: number) {
  const key = `play.crashes.${projectId}.${app}`;
  const first = !ctx.settings.getKv(key);
  const { query, issues } = await play.crashes(app);
  for (const c of issues) {
    const users = Number(c.distinctUsers ?? 0);
    const known = ctx.items.find('crash', c.name);
    if (!known && users < minUsers) continue;
    const old = known ? JSON.parse(known.meta) : null;
    const lastCode = Math.max(Number(c.lastAppVersion?.versionCode ?? 0), old?.lastCode ?? 0);
    const short = (s = '') => s.split(/[.$](?=[A-Z])/).at(-1)!.slice(0, 120);
    const anr = c.type === 'APPLICATION_NOT_RESPONDING';
    const body = known?.body || (await play.stackTrace(app, c.name.split('/').at(-1)!, query).catch((e) => {
      if (e.status === 429) throw e;
      return ''; // The crash itself matters more than its details.
    }));
    const at = Date.parse(c.lastErrorReportTime ?? '') || Date.now();
    const { id } = ctx.items.receive({
      source: 'crash', extId: c.name, projectId, title: [anr ? 'ANR' : short(c.cause), c.location && (anr ? c.location : short(c.location))].filter(Boolean).join(' · ') || 'Crash',
      body: body.slice(0, 100_000), url: c.issueUri ?? null, author: null, createdAt: known?.created_at ?? at,
      meta: { users, reports: Number(c.errorReportCount ?? 0), firstCode: Number(c.firstAppVersion?.versionCode ?? 0) || null, lastCode },
    }, first);
    // Checked off, but now it also happens in a newer version: it was not fixed.
    if (known?.status === 'done' && lastCode > (old.lastCode ?? 0)) ctx.items.comeBack(id);
  }
  if (first) ctx.settings.putKv(key, '1');
}

export function importReview(ctx: Context, projectId: number, url: string, r: any, first: boolean, goodDone: boolean) {
  const user = r.comments?.find((c: any) => c.userComment)?.userComment;
  const dev = r.comments?.find((c: any) => c.developerComment)?.developerComment;
  if (!user) return;
  const text = String(user.text ?? '').replace('\t', '\n').trim();
  const at = seconds(user.lastModified);
  const answered = !!dev && seconds(dev.lastModified) >= at;
  const known = ctx.items.find('review', r.reviewId);
  const edited = known && JSON.parse(known.meta).modified < at;
  const line = text.split('\n')[0]!;
  const { id, isNew } = ctx.items.receive({
    source: 'review', extId: r.reviewId, projectId, title: line.length > 110 ? line.slice(0, 109) + '…' : line || '—', body: text, url, author: r.authorName || null, createdAt: known?.created_at ?? at,
    meta: { stars: user.starRating, modified: at, appVersion: user.appVersionName, versionCode: user.appVersionCode, android: user.androidOsVersion, device: user.deviceMetadata?.productName, language: user.reviewerLanguage },
  }, first || answered);
  if (edited) ctx.items.receiveMessage(id, { extId: `edit-${at}`, kind: 'edit', author: r.authorName || null, body: text, createdAt: at }, { quiet: answered });
  if (dev) ctx.items.receiveMessage(id, { extId: 'developer', author: null, mine: true, body: dev.text, createdAt: seconds(dev.lastModified) }, { quiet: true });
  if (isNew && (answered || (goodDone && user.starRating >= 4))) ctx.db.update('items', id, { status: 'done', done_reason: 'auto', done_at: Date.now(), unread: 0 });
}
