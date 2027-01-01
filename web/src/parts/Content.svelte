<script lang="ts">
  import { Paperclip } from '@lucide/svelte';
  import type { Attachment } from '../lib/api.ts';
  import { store } from '../lib/store.svelte.ts';
  import MailFrame from './MailFrame.svelte';
  let { body, rendered, html, attachments }: { body: string; rendered: string | null; html: string | null; attachments: Attachment[] } = $props();
  const t = $derived(store.t);
  let images = $state(false);
  // svelte-ignore state_referenced_locally
  let formatted = $state(!body.trim() && !!html);
  const parked = $derived((rendered ?? (formatted ? html : '') ?? '').includes(' data-src='));
  const size = (n: number) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} kB`);
</script>

{#if html || (parked && !images)}
  <div class="bar">
    {#if html}<button class="btn plain" onclick={() => (formatted = !formatted)}>{formatted ? t.showText : t.showHtml}</button>{/if}
    {#if parked && !images}<span class="hint">{t.imagesBlocked}</span><button class="btn plain" onclick={() => (images = true)}>{t.loadImages}</button>{/if}
  </div>
{/if}
{#if rendered !== null}
  {#if rendered.trim()}<div class="prose">{@html images ? rendered.replaceAll(' data-src=', ' src=') : rendered}</div>{:else}<p class="faint">{t.noText}</p>{/if}
{:else if formatted && html}<MailFrame {html} {images} />
{:else}<div class="plain-text">{body || t.noText}</div>{/if}
{#if attachments.length}
  <ul>{#each attachments as a (a.id)}<li>
    {#if a.stored}<a href="/api/attachments/{a.id}" target="_blank" rel="noreferrer">{#if /^image\/(png|jpe?g|gif|webp)$/.test(a.mime)}<img src="/api/attachments/{a.id}" alt="" loading="lazy" />{:else}<Paperclip size={15} />{/if}<span class="cut">{a.name}</span><span class="faint">{size(a.size)}</span></a>
    {:else}<span class="muted">{a.name} ({size(a.size)}, {t.tooLarge})</span>{/if}
  </li>{/each}</ul>
{/if}

<style>
  .bar { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; margin: -4px 0 8px -12px; } .bar .hint:first-child { margin-left: 12px; } .bar .btn { min-height: 28px; text-decoration: underline; text-decoration-color: var(--edge); }
  ul { list-style: none; padding: 0; margin: 14px 0 0; display: flex; flex-wrap: wrap; gap: 8px; }
  li a { display: flex; align-items: center; gap: 8px; max-width: 260px; padding: 6px 10px; border: 1px solid var(--line); border-radius: 8px; text-decoration: none; } li a:hover { background: var(--hover); }
  img { width: 34px; height: 34px; object-fit: cover; border-radius: 5px; }
</style>
