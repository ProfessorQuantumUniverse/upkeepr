import type { Context } from '../context.ts';
import { isPrerelease } from '../text.ts';
import { lasting, PartialError, request, SourceError } from './http.ts';
import { storeVersions, type Why } from '../releases.ts';

interface Answer { suggestedVersionCode: number; packages: { versionName: string; versionCode: number }[] }

type Builds = { failedBuilds?: [string, number][]; successfulBuildIds?: [string, number][] };

/** F-Droid publishes what its build server does. Without an answer, the reason is just less precise. */
async function buildStatus() {
  const read = async <T>(name: string) => {
    try {
      const res = await request(`https://f-droid.org/repo/status/${name}.json`);
      if (res.ok) return (await res.json()) as T;
      await res.body?.cancel();
    } catch { /* not important enough to report */ }
    return null;
  };
  const [running, build, update] = await Promise.all([read<Builds>('running'), read<Builds>('build'), read<{ noUpdateCheck?: string[] }>('update')]);
  return { runs: [running, build], manual: new Set(update?.noUpdateCheck) };
}

export function whyBehind(app: string, data: Answer, s: Awaited<ReturnType<typeof buildStatus>>): Why | null {
  const listed = Math.max(0, ...data.packages.map((p) => p.versionCode));
  const codes = (k: keyof Builds) => s.runs.flatMap((r) => r?.[k] ?? []).filter(([id, code]) => id === app && code > listed).map(([, code]) => code);
  const built = codes('successfulBuildIds');
  const failed = codes('failedBuilds').filter((c) => !built.includes(c));
  if (built.includes(data.suggestedVersionCode)) return { kind: 'built' };
  if (failed.length) return { kind: 'failed', url: `https://monitor.f-droid.org/builds/log/${encodeURIComponent(app)}/${Math.max(...failed)}` };
  if (built.length) return { kind: 'built' };
  if (data.suggestedVersionCode > listed) return { kind: 'waiting' };
  return s.manual.has(app) ? { kind: 'manual' } : null;
}

export async function syncFdroid(ctx: Context) {
  const errors: string[] = [];
  let temporary = 0;
  let worked = 0;
  let status: ReturnType<typeof buildStatus> | undefined;
  for (const p of ctx.projects.all()) {
    if (!p.fdroid_id || p.hidden) continue;
    try {
      const res = await request(`https://f-droid.org/api/v1/packages/${encodeURIComponent(p.fdroid_id)}`);
      if (res.status === 404) throw new SourceError('not found on F-Droid, please check the app ID', 404);
      if (!res.ok) throw new SourceError(`F-Droid answered with ${res.status}`);
      const data = (await res.json()) as Answer;
      // Only what is listed under "packages" can be installed. suggestedVersionCode
      // may already point to a build that has not been published yet.
      const url = `https://f-droid.org/packages/${p.fdroid_id}/`;
      storeVersions(ctx, p, 'fdroid', data.packages.map((v) => ({ version: v.versionName, code: v.versionCode, prerelease: isPrerelease(v.versionName), url })));
      ctx.settings.putKv(`fdroid.why.${p.id}`, JSON.stringify(whyBehind(p.fdroid_id, data, await (status ??= buildStatus()))));
      worked++;
    } catch (e: any) {
      errors.push(`${p.name}: ${e.message}`);
      if (!lasting(e)) temporary++;
    }
  }
  if (errors.length) throw new (temporary && !worked ? SourceError : PartialError)(errors.join('\n'));
}
