import type { Db } from './db.ts';
import type { Items } from './items.ts';
import type { Projects } from './projects.ts';
import type { SettingsStore } from './settings.ts';
import type { Notifier } from './notify.ts';

export interface Context {
  db: Db; settings: SettingsStore; items: Items; projects: Projects; notifier: Notifier;
}

const KNOWN_BOTS = new Set(['renovate-bot', 'dependabot-preview', 'codecov-commenter', 'weblate', 'greenkeeperio-bot', 'snyk-bot', 'pyup-bot', 'imgbotapp', 'allcontributors', 'github-actions', 'sonarcloud', 'coderabbitai', 'copilot', 'web-flow']);

export function isBotLogin(ctx: Context, login: string | null | undefined, type?: string) {
  if (!login) return false;
  const l = login.toLowerCase();
  return type === 'Bot' || l.endsWith('[bot]') || KNOWN_BOTS.has(l) || ctx.settings.get('general').bots.some((b) => b.toLowerCase() === l);
}

export const dayOf = (t: number | Date, timeZone?: string) => {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: timeZone || undefined, year: 'numeric', month: '2-digit', day: '2-digit' }).format(t);
  } catch {
    return new Date(t).toISOString().slice(0, 10);
  }
};
