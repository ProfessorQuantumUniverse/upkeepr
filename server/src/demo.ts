import { type Context, dayOf } from './context.ts';
import { zoned } from './windows.ts';
import type { Incoming, IncomingMessage } from './items.ts';

const H = 3_600_000;
const D = 24 * H;

/** Everything here is made up. Names, people and apps do not exist. */
export function seedDemo(ctx: Context) {
  const { db, items, projects, settings } = ctx;
  const now = Date.now();
  const day = (offset: number) => dayOf(now + offset * D);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

  const list = [
    { name: 'Pocketleaf', fdroid: 'org.example.pocketleaf', play: 'org.example.pocketleaf', stars: 1284, forks: 96, dl: 48210, views: 210 },
    { name: 'Tidewatch', fdroid: 'org.example.tidewatch', play: 'org.example.tidewatch', stars: 412, forks: 31, dl: 15840, views: 74 },
    { name: 'Kettle Timer', fdroid: 'org.example.kettle', play: null, stars: 167, forks: 12, dl: 6120, views: 28 },
    { name: 'grepgarden', fdroid: null, play: null, stars: 873, forks: 58, dl: 9930, views: 131 },
    { name: 'labelsmith', fdroid: null, play: null, stars: 59, forks: 4, dl: 740, views: 11 },
  ];
  projects.discover(list.map((p, n) => ({ id: n + 1, name: p.name, full_name: `demo-maintainer/${p.name.toLowerCase().replace(' ', '-')}`, private: false, archived: false, fork: false })));
  projects.discover([...list.map((p, n) => ({ id: n + 1, name: p.name, full_name: `demo-maintainer/${p.name.toLowerCase().replace(' ', '-')}`, private: false, archived: false, fork: false })), { id: 99, name: 'old-dotfiles', full_name: 'demo-maintainer/old-dotfiles', private: false, archived: true, fork: false }]);
  const P = Object.fromEntries(projects.all().map((p) => [p.name, p.id]));
  const R = Object.fromEntries(projects.repos().map((r) => [r.project_id, r]));
  for (const p of list) db.update('projects', P[p.name]!, { fdroid_id: p.fdroid, play_id: p.play });
  settings.set('github', { enabled: true, token: 'demo' });
  settings.set('play', { enabled: true });
  settings.set('general', { myAddresses: ['me@example.org'] });
  settings.set('dashboards', { list: [{ title: 'Example dashboard', url: 'https://example.org' }] });
  settings.putKv('github.login', 'demo-maintainer');
  for (const m of ['github', 'fdroid', 'play', 'imap']) db.insert('module_status', { module: m, last_run: now - 3 * 60_000, last_ok: now - 3 * 60_000, error: null, failures: 0 });

  /* Releases */
  const versions: [string, string, string, number, boolean?][] = [
    ['Pocketleaf', 'github', 'v3.4.1', 2], ['Pocketleaf', 'github', 'v3.4.0', 9], ['Pocketleaf', 'github', 'v3.3.2', 41], ['Pocketleaf', 'github', 'v3.3.0', 77],
    ['Pocketleaf', 'fdroid', '3.3.2', 33], ['Pocketleaf', 'play', '3.4.0', 8],
    ['Tidewatch', 'github', 'v1.9.0', 16], ['Tidewatch', 'github', 'v1.8.4', 62], ['Tidewatch', 'fdroid', '1.9.0', 11], ['Tidewatch', 'play', '1.9.0', 15],
    ['Kettle Timer', 'github', 'v2.1', 120], ['Kettle Timer', 'github', 'v2.2-beta1', 5, true], ['Kettle Timer', 'fdroid', '2.1', 112],
    ['grepgarden', 'github', '0.14.0', 21], ['grepgarden', 'github', '0.13.1', 88], ['labelsmith', 'github', 'v1.0.3', 203],
  ];
  versions.forEach(([name, store, version, ago, pre], n) => {
    const id = P[name]!;
    db.insert('versions', { project_id: id, repo_id: store === 'github' ? R[id]!.id : null, store, version, code: store === 'github' ? null : 100 - n, prerelease: +!!pre, published_at: store === 'github' ? now - ago * D : null, first_seen: now - ago * D, downloads: Math.round(rnd() * 3000), url: 'https://example.org/releases' });
  });
  settings.putKv(`fdroid.why.${P.Pocketleaf}`, JSON.stringify({ kind: 'failed', url: 'https://example.org/build-log' }));
  settings.putKv(`play.why.${P.Pocketleaf}`, JSON.stringify({ kind: 'review', version: '3.4.1' }));
  for (const [name, tag, count] of [['Pocketleaf', 'v3.4.1', 7], ['Tidewatch', 'v1.9.0', 23], ['grepgarden', '0.14.0', 12]] as const) settings.putKv(`unreleased.${R[P[name]!]!.id}`, JSON.stringify({ tag, count, url: 'https://example.org/compare' }));

  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const weekdayOf = (d: string) => new Date(d).getUTCDay();
  // The cutoff was last night, the release is in two days.
  const last = zoned(day(-1), '20:00', tz);
  db.update('projects', P.grepgarden!, { release_window: JSON.stringify({ day: weekdayOf(day(2)), time: '19:00', cutoffDay: weekdayOf(day(-1)), cutoffTime: '20:00', every: 1, anchor: day(2), tz, since: now - 30 * D }) });
  settings.putKv(`window.done.${P.grepgarden}`, JSON.stringify({ release: zoned(day(-5), '19:00', tz), at: now - 5 * D }));

  /* Statistics */
  db.tx(() => {
    for (const p of list) {
      const repo = R[P[p.name]!]!.id;
      let { stars, forks, dl } = p;
      for (let d = 0; d < 365; d++) {
        const dd = new Date(now - d * D).toISOString().slice(0, 10);
        const weekend = [0, 6].includes(new Date(now - d * D).getUTCDay()) ? 0.7 : 1;
        const buzz = p.name === 'grepgarden' && d > 46 && d < 51 ? 6 : 1;
        const views = Math.round(p.views * weekend * buzz * (0.7 + rnd() * 0.6));
        for (const [m, v] of [['stars', stars], ['forks', forks], ['downloads', dl]] as const) db.insert('metrics', { repo_id: repo, metric: m, day: dd, value: Math.max(0, Math.round(v)) });
        if (d > 0 && d < 200) {
          db.insert('metrics', { repo_id: repo, metric: 'views', day: dd, value: views });
          db.insert('metrics', { repo_id: repo, metric: 'clones', day: dd, value: Math.round(views * 0.16 * (0.5 + rnd())) });
        }
        stars -= (p.stars / 520) * rnd() * 2 * buzz;
        forks -= (p.forks / 600) * rnd() * 2;
        dl -= (p.dl / 450) * rnd() * 2;
      }
    }
  });

  /* Entries */
  let ext = 1000;
  const add = (project: string | null, e: Partial<Incoming> & Pick<Incoming, 'source' | 'title'>, ago: number, state: Record<string, any> = {}, thread: (Partial<IncomingMessage> & { ago: number })[] = []) => {
    const projectId = project ? P[project]! : null;
    const gh = e.source === 'issue' || e.source === 'pr';
    const { id } = items.receive({
      extId: String(ext++), projectId, repoId: gh ? R[projectId!]!.id : null, body: '', author: 'someone', createdAt: now - ago * H, upstream: gh ? 'open' : null,
      url: gh ? `https://github.com/demo-maintainer/${project!.toLowerCase().replace(' ', '-')}/${e.source === 'pr' ? 'pull' : 'issues'}/${e.number}` : null, ...e,
    }, true);
    for (const m of thread) items.receiveMessage(id, { extId: String(ext++), author: 'someone', body: '', createdAt: now - m.ago * H, ...m }, { quiet: true });
    db.update('items', id, { sorted: +!state.unread, ...state });
    return id;
  };
  const me = { author: 'demo-maintainer', mine: true };

  const crash = add('Pocketleaf', { source: 'issue', number: 318, title: 'Crash when opening a large EPUB after the 3.4.0 update', author: 'marlow-k', meta: { labels: ['bug'] },
    body: 'Since **3.4.0** the app closes immediately when I open a book larger than about 80 MB. Smaller books are fine.\n\n### Steps\n1. Import a large EPUB\n2. Tap on it\n3. App closes\n\n```\njava.lang.OutOfMemoryError: Failed to allocate a 94371840 byte allocation\n    at org.example.pocketleaf.reader.Chapter.load(Chapter.kt:112)\n```\n\n- App: 3.4.0 (F-Droid build)\n- Device: mid-range phone, Android 15' },
    52, { priority: 3, reply: 1 }, [{ ...me, ago: 30, body: 'Thanks for the trace! Could you try the debug build from the latest CI run and tell me whether it still happens?' }, { author: 'marlow-k', ago: 1.5, body: 'Tried it, the debug build **works**. Opening takes around 3 seconds but there is no crash any more.' }]);
  const crashReview = add('Pocketleaf', { source: 'review', title: 'Closes every time I open my textbook', author: 'Rieke T.', body: 'Was perfect until last week. Now it closes every time I open my textbook. Please fix!', url: 'https://play.google.com/store', meta: { stars: 1, appVersion: '3.4.0', android: 34, device: 'example_phone' } }, 27);
  const crashMail = add('Pocketleaf', { source: 'mail', title: 'Pocketleaf stürzt bei großen Büchern ab', author: 'Jonas Beispiel', body: 'Hallo,\n\nseit dem letzten Update stürzt Pocketleaf bei großen Büchern sofort ab. Kleine Bücher gehen noch.\n\nKann ich irgendetwas schicken, das hilft?\n\nViele Grüße\nJonas', meta: { address: 'jonas@example.net', forwarded: true, to: 'inbox@example.org' } }, 20);
  items.act([crash, crashReview, crashMail], 'bundle', crash);

  add('Tidewatch', { source: 'pr', number: 141, title: 'Add tide stations for the Baltic Sea', author: 'nordlicht-dev', body: 'Adds 38 stations from the open data set, plus a small script to update them.\n\nFixes #129', meta: { labels: ['enhancement'], additions: 412, deletions: 18, files: 7 } },
    70, { priority: 2, reply: 1 }, [{ ...me, ago: 48, kind: 'review', body: 'Looks great! Could you move the station list into `assets/` so it can be translated?' }, { author: 'nordlicht-dev', ago: 5, kind: 'commits', body: 'Move station list to assets' }]);
  add('grepgarden', { source: 'issue', number: 77, title: 'Support .ignore files in parent directories', author: 'quillfeather', body: 'It would be nice if `grepgarden` respected `.ignore` files in parent directories, like other tools do.', meta: { labels: ['feature request'] } }, 11, { unread: 1 });
  add('Pocketleaf', { source: 'issue', number: 316, title: 'Swipe between chapters feels too sensitive', author: 'ottilie-w', body: 'I often change the chapter by accident while scrolling. A setting for the sensitivity would help.', meta: { labels: [] } }, 96, { priority: 1 });
  add('Kettle Timer', { source: 'issue', number: 44, title: 'Alarm is silent when the phone is in do-not-disturb mode', author: 'samovar42', body: 'The timer ends but I hear nothing. I expected it to behave like the system alarm.', meta: { labels: ['bug'] } }, 33, { priority: 2, unread: 1 });
  add('Tidewatch', { source: 'review', title: 'Lovely app, widget would be great', author: 'Ben', body: 'Lovely app, no ads, simply works. A widget would be great!', url: 'https://play.google.com/store', meta: { stars: 5, appVersion: '1.9.0', android: 35 } }, 15, { unread: 1 });
  add('Tidewatch', { source: 'review', title: 'Times are one hour off', author: 'Coastal Walker', body: 'Times are one hour off since the clocks changed. Nearly missed the ferry.', url: 'https://play.google.com/store', meta: { stars: 2, appVersion: '1.8.4', android: 33 } }, 40, { priority: 3 });
  add(null, { source: 'mail', title: 'Question about your license', author: 'Priya Example', body: 'Hi,\n\nwe would like to mention your work in our newsletter and use one screenshot. Is that okay for you?\n\nBest wishes\nPriya', meta: { address: 'priya@example.com', to: 'support@example.org' } }, 8, { unread: 1 });
  add('grepgarden', { source: 'pr', number: 75, title: 'Speed up directory walking by 30 %', author: 'tarn-river', body: 'Uses a work-stealing queue instead of one thread per directory. Benchmarks are in the description of the commit.', meta: { labels: ['performance'], additions: 186, deletions: 92, files: 4, draft: false } }, 120, { priority: 2 });
  add('labelsmith', { source: 'issue', number: 9, title: 'Document how to use it in a CI job', author: 'fennel-b', body: 'I got it working but it took me a while. A short example in the README would help others.', meta: { labels: ['documentation'] } }, 400, { priority: 1 });
  add('Pocketleaf', { source: 'issue', number: 309, title: 'PDF: text selection jumps to the next column', author: 'inkwell', body: 'In two-column PDFs the selection jumps to the other column.', meta: { labels: ['bug', 'pdf'] } }, 300, { status: 'waiting' }, [{ ...me, ago: 200, body: 'Could you attach a PDF where this happens?' }]);
  add('Tidewatch', { source: 'issue', number: 133, title: 'Dark map style', author: 'moonharbor', body: 'The map is very bright at night.', meta: { labels: ['enhancement'] } }, 500, { status: 'snoozed', snooze_until: now + 6 * D });
  add('Tidewatch', { source: 'issue', number: 138, title: 'Wind speed is rounded wrongly', author: 'halyard', body: 'It shows 9 knots instead of 10. Thanks for the quick fix, when will it be released?', meta: { labels: ['bug'], merged: false } }, 90, { status: 'snoozed', snooze_release: 'fdroid', upstream: 'closed' });
  add('grepgarden', { source: 'security', title: 'Crafted file name can write outside of the output folder', author: 'sable-finch', body: '### Summary\nA file name that contains `../` is not checked when `--export` is used.\n\n### Impact\nFiles outside of the chosen folder can be overwritten.', url: 'https://example.org/advisory', upstream: 'open', meta: { severity: 'high' } }, 19, { priority: 3, unread: 1 });
  const before = (h: number) => Math.round((now - last) / H) + h;
  add('grepgarden', { source: 'pr', number: 74, title: 'Show line numbers with --count', author: 'quillfeather', upstream: 'closed', closedAt: now - 2 * D, meta: { labels: [], merged: true } }, before(90));
  add('grepgarden', { source: 'issue', number: 72, title: 'Wrong colors when output is piped', author: 'osprey-lane', upstream: 'closed', closedAt: now - 3 * D, meta: { labels: ['bug'] } }, before(130));
  add('grepgarden', { source: 'pr', number: 70, title: 'Rewrite the config parser', author: 'tarn-river', upstream: 'open', meta: { labels: [] } }, before(300), { slot: 'none', unread: 0 });
  add('Pocketleaf', { source: 'crash', title: 'IllegalStateException · LibraryScan.onResume', author: null, url: 'https://example.org/vitals', body: 'Exception java.lang.IllegalStateException: Scan already running\n  at org.example.pocketleaf.library.LibraryScan.onResume (LibraryScan.kt:58)\n  at android.app.Activity.performResume (Activity.java:8901)', meta: { users: 37, reports: 112, firstCode: 330, lastCode: 340 } }, 44, { priority: 2 });
  add('Kettle Timer', { source: 'issue', number: 41, title: 'Typo in the French translation', author: 'baguette-fan', body: '“Minuteur” is missing an r.', meta: { labels: ['l10n'] } }, 700, { status: 'done', done_reason: 'upstream', done_at: now - 2 * D, upstream: 'closed' });
  for (const [project, n, title] of [['Pocketleaf', 320, 'Bump kotlin from 2.3.10 to 2.3.20'], ['Pocketleaf', 319, 'Bump androidx.core from 1.18.0 to 1.19.0'], ['Tidewatch', 142, 'Update Gradle to v9.4'], ['grepgarden', 78, 'Bump regex from 1.12.1 to 1.12.3']] as const)
    add(project, { source: 'pr', number: n, title, author: n % 2 ? 'renovate[bot]' : 'dependabot[bot]', bot: true, body: 'This pull request updates a dependency.', meta: { labels: ['dependencies'] } }, n / 9);

  const create = (e: Partial<Parameters<typeof items.create>[0]> & { title: string }) => items.create({ source: 'todo', body: '', projectId: null, priority: 0, due: null, url: null, author: null, ...e });
  create({ source: 'manual', title: 'Forum: someone asks for a tablet layout', projectId: P.Pocketleaf!, author: 'page_turner', url: 'https://example.org/forum', body: 'Three people agreed. Maybe look at the two-pane layout again.' });
  create({ title: 'Release Pocketleaf 3.4.2 with the memory fix', projectId: P.Pocketleaf!, priority: 3, due: day(0) });
  create({ title: 'Renew the signing certificate reminder', priority: 1, due: day(-1) });
  create({ title: 'Write changelog for Tidewatch 1.10', projectId: P.Tidewatch!, due: day(4) });
  create({ title: 'Take new screenshots for the store page', projectId: P.Pocketleaf! });

  [
    ['Ask for version and logs', 'Hi, thanks for the report!\n\nCould you tell me:\n- the app version (Settings → About)\n- your device and Android version\n- a log of the crash, if possible\n\nThat helps me a lot to find the cause.'],
    ['Fixed in the next release', 'Thanks again! This is fixed and will be part of the next release. On F-Droid it usually takes a few days longer.'],
    ['Bitte um Version und Logs', 'Hallo, danke für die Meldung!\n\nKannst du mir bitte App-Version, Gerät und Android-Version nennen und, wenn möglich, ein Log mitschicken?'],
  ].forEach(([title, body], sort) => db.insert('templates', { title: title!, body: body!, sort }));
}
