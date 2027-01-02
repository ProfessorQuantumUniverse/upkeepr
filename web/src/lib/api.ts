export class ApiError extends Error {
  constructor(readonly code: string, readonly status: number) {
    super(code);
  }
}
export let onLoggedOut: () => void = () => {};
export const setLoggedOut = (f: () => void) => (onLoggedOut = f);

export async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { method, headers: { 'X-Requested-With': 'app', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError('offline', 0);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || data === null) {
    if (res.status === 401) onLoggedOut();
    throw new ApiError(data?.error ?? (res.status >= 502 ? 'offline' : 'server'), res.status);
  }
  return data as T;
}
export const get = <T = any>(path: string) => api<T>('GET', path);

export type Source = 'issue' | 'pr' | 'mail' | 'review' | 'manual' | 'todo' | 'security' | 'crash';
export interface Item {
  id: number; source: Source; project_id: number | null; repo_id: number | null; number: number | null; title: string; url: string | null; author: string | null;
  mine: number; bot: number; status: 'open' | 'waiting' | 'snoozed' | 'done'; done_reason: string | null; done_at: number | null; snooze_until: number | null; snooze_release: StoreName | null;
  sorted: number; priority: number; due: string | null; unread: number; reply: number; returned: number; upstream: string | null; parent_id: number | null;
  meta: Record<string, any>; created_at: number; activity_at: number; last_by: string | null; excerpt: string; hasNotes: boolean; children?: number;
}
export interface Schedule { day: number; time: string; cutoffDay: number; cutoffTime: string; every: number; anchor: string; tz: string }
export type Bucket = 'now' | 'later' | 'none';
export type WindowState = 'open' | 'closed' | 'due';
export interface ReleaseWindow {
  project: number; state: WindowState; cutoff: number; release: number; next: { cutoff: number; release: number }; done: number; total: number; later: number; none: number;
  lists: Record<Bucket, (Item & { finished: boolean })[]>;
}
export type StoreName = 'github' | 'fdroid' | 'play';
export interface Lag { behind: number; since: number | null }
export type WhyKind = 'failed' | 'built' | 'waiting' | 'manual' | 'unseen' | 'rejected' | 'approved' | 'unsent' | 'queued' | 'review' | 'draft' | 'missing';
export interface Why { kind: WhyKind; version?: string; url?: string }
export const BLOCKS = ['attention', 'due', 'replies', 'plan', 'top', 'projects', 'soon', 'waiting'] as const;
export type Block = (typeof BLOCKS)[number];
export type ListName = Exclude<Block, 'projects' | 'plan'>;
export interface Today {
  plan: (Omit<ReleaseWindow, 'lists' | 'none'> & { items: Item[] })[];
  blocks: Block[]; lists: Record<ListName, Item[]>; stores: { project: number; store: 'fdroid' | 'play'; lag: Lag | null; why: Why | null }[];
  projects: { project: number; open: number; replies: number; stars: { now: number; gained: number } | null; version: string | null; unreleased: number; window: { release: number; state: WindowState; done: number; total: number } | null; behind: ('fdroid' | 'play')[] }[];
}
export interface Attachment { id: number; name: string; mime: string; size: number; stored: number }
export interface Message { id: number; kind: string; author: string | null; mine: number; bot: number; body: string; rendered: string | null; html: string | null; url: string | null; created_at: number; attachments: Attachment[] }
export interface Detail extends Item {
  plan: { bucket: Bucket | null; release: number; next: number } | null; body: string; rendered: string | null; html: string | null; notes: string; messages: Message[]; attachments: Attachment[]; bundle: Item[]; parent: Item | null }
export interface Repo { id: number; name: string; private: boolean; archived: boolean; fork: boolean; gone: boolean; error: string | null }
export interface Project { id: number; name: string; color: string; hidden: boolean; aliases: string[]; fdroid_id: string | null; play_id: string | null; release_repo: number | null; release_window: Schedule | null; repos: Repo[] }
export interface ModuleState { on: boolean; running: boolean; lastOk: number | null; error: string | null }
export interface State {
  revision: number; counts: { open: number; sort: number; projects: Record<string, number>; bots: number; waiting: number; snoozed: number; todos: number; todoProjects: Record<string, number> };
  projects: Project[]; modules: Record<string, ModuleState>; githubLogin: string | null; templates: { id?: number; title: string; body: string }[]; dashboards: { title: string; url: string }[]; publicUrl: string; gmail: string | null;
}
