import brand from '../../../brand/brand.json' with { type: 'json' };

export class SourceError extends Error {
  constructor(message: string, readonly status = 0, readonly retryAt = 0) {
    super(message);
  }
}

/** Some parts failed, the rest worked. This is shown, but does not slow down the schedule. */
export class PartialError extends SourceError {}

/** A wrong app ID or a missing permission stays wrong, so waiting longer does not help. */
export const lasting = (e: { status?: number }) => !!e.status && e.status >= 400 && e.status < 500 && e.status !== 429;

export const USER_AGENT = `${brand.slug} (self-hosted)`;

export async function request(url: string, init: RequestInit = {}, timeout = 30_000): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(timeout), headers: { 'User-Agent': USER_AGENT, ...(init.headers as Record<string, string>) } });
  } catch (e: any) {
    const host = URL.canParse(url) ? new URL(url).host : url;
    const why = e?.name === 'TimeoutError' ? 'no answer in time' : (e?.cause?.code ?? e?.message ?? 'unknown error');
    throw new SourceError(`${host} is not reachable (${why})`);
  }
}
