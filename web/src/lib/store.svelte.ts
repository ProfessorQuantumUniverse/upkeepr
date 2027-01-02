import { api, ApiError, type Block, get, type Detail, type Item, type ListName, setLoggedOut, type State, type StoreName, type Today } from './api.ts';
import { type Lang, languages, translateError } from './i18n.ts';

export type Page = 'today' | 'inbox' | 'todos' | 'releases' | 'stats' | 'settings';
const PAGES: Page[] = ['today', 'inbox', 'todos', 'releases', 'stats', 'settings'];
export const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;

const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };

interface Toast { id: number; text: string; undo?: string; error?: boolean }
/** Still lacks a project or a priority, and nobody said that this is fine. */
export const unsorted = (i: Item) => !i.sorted && (!i.priority || !i.project_id);
export const storeNames: Record<StoreName, string> = { github: 'GitHub', fdroid: 'F-Droid', play: 'Google Play' };
type Modal = null | { kind: 'snooze'; ids: number[] } | { kind: 'new'; source: 'todo' | 'manual' } | { kind: 'help' } | { kind: 'customize' };

class Store {
  boot = $state<{ setup: boolean; demo: boolean; login: boolean; user: string | null } | null>(null);
  bootError = $state(false);
  wrongHost = $state(false);
  lang = $state<Lang>((read('lang') as Lang) || (navigator.language.startsWith('de') ? 'de' : 'en'));
  theme = $state(read('theme') || 'ink');
  page = $state<Page>('today');
  sub = $state('');
  data = $state<State | null>(null);
  offline = $state(false);

  filters = $state({ view: 'open', project: '', source: '', priority: '', sort: 'smart', q: '' });
  items = $state<Item[]>([]);
  total = $state(0);
  limit = $state(100);
  loading = $state(false);
  loaded = $state(false);
  selected = $state<number[]>([]);
  /** Selecting with a tap instead of a modifier key. */
  picking = $state(false);
  detail = $state<Detail | null>(null);
  today = $state<Today | null>(null);
  toasts = $state<Toast[]>([]);
  modal = $state<Modal>(null);
  now = $state(Date.now());

  t = $derived(languages[this.lang]);
  current = $derived((this.page === 'inbox' || this.page === 'todos') && /^\d+$/.test(this.sub) ? Number(this.sub) : null);
  projects = $derived((this.data?.projects ?? []).filter((p) => !p.hidden));
  project = (id: number | null) => this.data?.projects.find((p) => p.id === id) ?? null;
  syncing = $derived(Object.values(this.data?.modules ?? {}).some((m) => m.running));
  broken = $derived(Object.entries(this.data?.modules ?? {}).filter(([, m]) => m.error));

  private listRun = 0;
  private toastId = 0;

  async start() {
    setLoggedOut(() => { if (this.boot) this.boot = { ...this.boot, user: null }; this.data = null; });
    addEventListener('hashchange', () => this.route());
    this.route();
    try {
      const b = await get('/boot');
      if (!read('lang') && b.user && b.language) this.lang = b.language;
      this.boot = b;
      this.bootError = false;
      if (b.user) await this.enter();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'host') this.wrongHost = true;
      this.bootError = true;
    }
  }
  async enter() {
    await this.loadState();
    // Only now it is known whether there is something to sort.
    if (this.page === 'inbox') this.filters.view = this.startView();
    await this.refresh();
    if (this.poll) return;
    this.poll = setInterval(() => void this.check(), 20_000);
    document.addEventListener('visibilitychange', () => void this.check());
  }
  private poll?: ReturnType<typeof setInterval>;

  setLang(l: Lang) {
    this.lang = l;
    write('lang', l);
  }
  setTheme(t: string) {
    this.theme = t;
    write('theme', t);
    document.documentElement.dataset.theme = t === 'system' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'paper' : 'ink') : t;
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', getComputedStyle(document.documentElement).getPropertyValue('--bg').trim());
  }

  /* ---------- Navigation ---------- */

  private route() {
    const [, page, sub = ''] = location.hash.split('/');
    const next = PAGES.includes(page as Page) ? (page as Page) : 'today';
    const changed = next !== this.page;
    this.page = next;
    this.sub = decodeURIComponent(sub);
    if (changed) {
      this.clearSelection();
      if (next === 'inbox' || next === 'todos') {
        this.filters = { ...this.filters, view: next === 'todos' ? 'todos' : this.startView(), source: '', priority: '', q: '', sort: 'smart' };
        this.items = [];
        this.loaded = false;
        if (this.data) void this.loadList();
      }
      if (next === 'today' && this.data) void this.loadToday();
    }
    if (this.current === null) this.detail = null;
    else if (this.detail?.id !== this.current && this.data) void this.loadDetail(this.current);
  }
  /** New entries are sorted first. A link to one entry leads to the normal list. */
  private startView() {
    return this.data?.counts.sort && this.current === null ? 'sort' : 'open';
  }
  go(page: Page, sub: string | number = '') {
    location.hash = sub === '' ? `/${page}` : `/${page}/${sub}`;
  }
  clearSelection() {
    this.selected = [];
    this.picking = false;
  }
  /** Moving through the list should not fill up the browser history. */
  show(id: number | null) {
    const target = `#/${this.page}${id === null ? '' : `/${id}`}`;
    if (this.current !== null && id !== null) {
      history.replaceState(null, '', target);
      this.route();
    } else location.hash = target;
  }
  setFilter(patch: Partial<Store['filters']>) {
    this.filters = { ...this.filters, ...patch };
    this.limit = 100;
    this.clearSelection();
    void this.loadList();
  }

  /* ---------- Loading ---------- */

  async refresh() {
    await Promise.all([this.loadState(), this.page === 'today' ? this.loadToday() : null, this.page === 'inbox' || this.page === 'todos' ? this.loadList() : null, this.current !== null ? this.loadDetail(this.current, this.detail?.id === this.current) : null]);
  }
  private async check() {
    this.now = Date.now();
    if (document.hidden || !this.boot?.user) return;
    try {
      const { revision } = await get('/revision');
      this.offline = false;
      if (revision !== this.data?.revision) await this.refresh();
    } catch (e) {
      this.offline = e instanceof ApiError && e.code === 'offline';
    }
  }
  async loadState() {
    try {
      this.data = await get<State>('/state');
      this.offline = false;
    } catch (e: any) {
      this.offline = e.code === 'offline';
      if (e.code !== 'login') this.fail(e);
    }
  }
  async loadToday() {
    await get<Today>(`/today?tz=${encodeURIComponent(zone)}`).then((d) => (this.today = d), (e) => this.fail(e));
  }
  async loadList() {
    const run = ++this.listRun;
    this.loading = true;
    try {
      const f = this.filters;
      const q = new URLSearchParams(Object.entries({ ...f, limit: String(this.limit) }).filter(([, v]) => v) as [string, string][]);
      const r = await get<{ total: number; items: Item[] }>(`/items?${q}`);
      if (run !== this.listRun) return;
      this.items = r.items;
      this.total = r.total;
      this.loaded = true;
      // Everything is sorted: on to the normal list.
      if (f.view === 'sort' && !r.total && !f.project && !f.source && !f.priority) return this.setFilter({ view: 'open' });
      this.selected = this.selected.filter((id) => r.items.some((i) => i.id === id));
    } catch (e) {
      if (run === this.listRun) this.fail(e);
    } finally {
      if (run === this.listRun) this.loading = false;
    }
  }
  async loadDetail(id: number, quiet = false) {
    try {
      const d = await get<Detail>(`/items/${id}`);
      if (this.current !== id) return;
      this.detail = d;
      if (d.unread && !quiet) {
        this.patchLocal([id], { unread: 0 });
        // Keeps the "new reply" mark: it goes away when something is done about it.
        if (!d.reply && !d.returned) await api('POST', '/actions', { ids: [id], action: 'read' });
      }
    } catch (e: any) {
      if (this.current !== id) return;
      if (e.status === 404) this.show(null);
      if (!quiet || e.status !== 404) this.fail(e);
    }
  }

  /* ---------- Actions ---------- */

  private patchLocal(ids: number[], patch: Partial<Item>) {
    for (const i of this.items) if (ids.includes(i.id)) Object.assign(i, patch);
    if (this.today) for (const l of Object.values(this.today.lists)) for (const i of l) if (ids.includes(i.id)) Object.assign(i, patch);
    if (this.detail && ids.includes(this.detail.id)) Object.assign(this.detail, patch);
  }

  /** Changes the screen at once and talks to the server afterwards. */
  async act(ids: number[], action: string, value?: unknown) {
    if (!ids.length) return;
    const leaves = { done: 'done', snooze: 'snoozed', waiting: 'waiting', reopen: 'open' }[action];
    const v = this.filters.view;
    const gone = action === 'delete' || action === 'mute' || (leaves && v !== 'all' && !this.filters.q && !(v === 'todos' ? leaves !== 'done' : v === 'todos-done' ? leaves === 'done' : v === 'bots' ? leaves === 'open' : v === leaves));
    const settled = v === 'sort' && ['sorted', 'priority', 'project'].includes(action)
      ? this.items.filter((i) => ids.includes(i.id) && !unsorted({ ...i, ...(action === 'sorted' ? { sorted: 1 } : action === 'priority' ? { priority: Number(value) } : i.repo_id ? {} : { project_id: value as number | null }) })).map((i) => i.id)
      : [];
    if (gone || action === 'bundle' || settled.length) {
      const away = action === 'bundle' ? ids.filter((i) => i !== value) : gone ? ids : settled;
      if (this.current !== null && away.includes(this.current)) {
        const at = this.items.findIndex((i) => i.id === this.current);
        const next = this.items.slice(at + 1).find((i) => !away.includes(i.id)) ?? this.items.slice(0, Math.max(0, at)).findLast((i) => !away.includes(i.id));
        this.show(action === 'bundle' ? Number(value) : matchMedia('(max-width: 860px)').matches ? null : (next?.id ?? null));
      }
      this.total -= this.items.filter((i) => away.includes(i.id)).length;
      this.items = this.items.filter((i) => !away.includes(i.id));
    }
    if (leaves || action === 'delete' || action === 'mute' || action === 'read') {
      if (this.today && action !== 'reopen') {
        const keep = (l: Item[]) => l.filter((i) => !ids.includes(i.id));
        const names = action === 'read' ? ['replies'] : Object.keys(this.today.lists);
        this.today = { ...this.today, lists: Object.fromEntries(Object.entries(this.today.lists).map(([k, l]) => [k, names.includes(k) ? keep(l) : l])) as Record<ListName, Item[]> };
      }
    }
    if (leaves) this.patchLocal(ids, { status: leaves as Item['status'], unread: 0, ...(action === 'reopen' ? {} : { reply: 0, returned: 0 }) });
    if (action === 'priority') this.patchLocal(ids, { priority: Number(value) });
    if (action === 'sorted') this.patchLocal(ids, { sorted: 1, unread: 0 });
    if (action === 'project') this.patchLocal(ids.filter((id) => !this.items.find((i) => i.id === id)?.repo_id), { project_id: value as number | null });
    if (action === 'read') this.patchLocal(ids, { unread: 0, reply: 0, returned: 0 });
    if (action === 'unread') this.patchLocal(ids, { unread: 1 });
    this.clearSelection();

    const t = this.t;
    const say = () => ({
      done: t.didDone, reopen: t.didReopen, waiting: t.didWaiting, priority: t.didPriority, project: t.didProject, bundle: t.didBundle, unbundle: t.didUnbundle, read: t.didRead, unread: t.didUnread, delete: t.didDelete, mute: t.didMute, slot: t.didSlot, sorted: t.didSort,
    } as Record<string, string>)[action] ?? (typeof value === 'string' ? t.didRelease(storeNames[value as StoreName]) : t.didSnooze(new Intl.DateTimeFormat(this.lang, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(Number(value))));
    try {
      const call = api<{ undo: string | null; count: number }>('POST', '/actions', { ids, action, value });
      this.pending = call;
      const r = await call;
      this.toast(ids.length > 1 ? `${say()} (${ids.length})` : say(), { undo: r.undo ?? undefined });
      await this.refresh();
    } catch (e) {
      this.fail(e);
      await this.refresh();
    }
  }
  async setBlocks(blocks: Block[]) {
    if (this.today) this.today = { ...this.today, blocks };
    try {
      await api('PUT', '/settings/today', { blocks });
      await this.loadToday();
    } catch (e) {
      this.fail(e);
    }
  }
  private pending: Promise<unknown> = Promise.resolve();
  async undo(id?: string) {
    // Undo right after an action must not get lost while the action is still on its way.
    if (!id) await this.pending.catch(() => {});
    const last = id ?? this.toasts.findLast((x) => x.undo)?.undo;
    if (!last) return;
    this.toasts = this.toasts.filter((x) => x.undo !== last);
    try {
      const { ok } = await api('POST', `/undo/${last}`);
      this.toast(ok ? this.t.undone : this.t.undoGone, { error: !ok });
      await this.refresh();
    } catch (e) {
      this.fail(e);
    }
  }
  async save(id: number, patch: Record<string, unknown>) {
    try {
      const { undo } = await api('PATCH', `/items/${id}`, patch);
      await this.refresh();
      return undo as string | null;
    } catch (e) {
      this.fail(e);
      return null;
    }
  }
  async sync() {
    try {
      const { modules } = await api('POST', '/sync');
      if (this.data) this.data.modules = modules;
      for (let n = 0; n < 60 && this.syncing; n++) {
        await new Promise((r) => setTimeout(r, 1500));
        await this.loadState();
      }
      await this.refresh();
    } catch (e) {
      this.fail(e);
    }
  }

  toast(text: string, o: { undo?: string; error?: boolean } = {}) {
    const id = ++this.toastId;
    this.toasts = [...this.toasts.slice(-2), { id, text, ...o }];
    setTimeout(() => (this.toasts = this.toasts.filter((x) => x.id !== id)), o.undo ? 8000 : o.error ? 7000 : 3000);
  }
  error(e: unknown) {
    return translateError(this.lang, e instanceof ApiError ? e.code : String((e as Error)?.message ?? e));
  }
  fail(e: unknown) {
    if (e instanceof ApiError && e.code === 'login') return;
    this.toast(this.error(e), { error: true });
  }

  async copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Without HTTPS the browser offers only the old way.
      const el = Object.assign(document.createElement('textarea'), { value: text });
      el.style.cssText = 'position:fixed;opacity:0';
      (document.querySelector('dialog[open]') ?? document.body).append(el);
      el.select();
      document.execCommand('copy');
      el.remove();
    }
    this.toast(this.t.copied);
  }

  /* ---------- Dates ---------- */

  ago(t: number) {
    const s = Math.max(0, (this.now - t) / 1000);
    const unit = (n: number, en: string, one: string, many: string) => (this.lang === 'en' ? `${n}${en}` : `${n} ${n === 1 ? one : many}`);
    if (s < 3600) return unit(Math.max(1, Math.round(s / 60)), 'm', 'Min.', 'Min.');
    if (s < 86_400) return unit(Math.round(s / 3600), 'h', 'Std.', 'Std.');
    if (s < 86_400 * 60) return unit(Math.round(s / 86_400), 'd', 'Tag', 'Tage');
    return this.date(t);
  }
  date(t: number, time = false) {
    const sameYear = new Date(t).getFullYear() === new Date(this.now).getFullYear();
    return new Intl.DateTimeFormat(this.lang, { day: 'numeric', month: 'short', ...(sameYear && !time ? {} : { year: 'numeric' }), ...(time ? { hour: '2-digit', minute: '2-digit' } : {}) }).format(t);
  }
  /** "Sun, Jan 4, 7:00 PM" */
  when(t: number) {
    return new Intl.DateTimeFormat(this.lang, { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(t);
  }
  until(t: number) {
    return this.t.inDays(this.duration(2 * this.now - t));
  }
  weekday(day: number, style: 'long' | 'short' = 'long') {
    return new Intl.DateTimeFormat(this.lang, { weekday: style, timeZone: 'UTC' }).format(Date.UTC(2023, 0, 1 + day));
  }
  duration(t: number) {
    const d = Math.max(0, Math.round((this.now - t) / 86_400_000));
    if (d < 1) {
      const h = Math.max(1, Math.round((this.now - t) / 3_600_000));
      return new Intl.NumberFormat(this.lang, { style: 'unit', unit: 'hour', unitDisplay: 'long' }).format(h);
    }
    const text = new Intl.NumberFormat(this.lang, { style: 'unit', unit: 'day', unitDisplay: 'long' }).format(d);
    return this.lang === 'de' ? text.replace('Tage', 'Tagen') : text;
  }
  dueText(due: string) {
    const today = new Date(this.now);
    const day = (n: number) => { const d = new Date(today); d.setDate(d.getDate() + n); return iso(d); };
    if (due === day(0)) return this.t.dueToday;
    if (due === day(1)) return this.t.dueTomorrow;
    if (due === day(-1)) return this.t.dueYesterday;
    return this.date(new Date(`${due}T12:00`).getTime());
  }
  isOverdue(due: string) {
    return due < iso(new Date(this.now));
  }
  num(n: number) {
    return new Intl.NumberFormat(this.lang).format(n);
  }
}

export const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const store = new Store();
