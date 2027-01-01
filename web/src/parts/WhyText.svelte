<script lang="ts">
  import { CircleAlert, Clock } from '@lucide/svelte';
  import type { Why } from '../lib/api.ts';
  import { store } from '../lib/store.svelte.ts';
  let { why }: { why: Why } = $props();
  const t = $derived(store.t);
  const text = $derived({ failed: t.whyFailed, built: t.whyBuilt, waiting: t.whyWaiting, manual: t.whyManual, unseen: t.whyUnseen, rejected: t.whyRejected, approved: t.whyApproved, unsent: t.whyUnsent, queued: t.whyQueued, review: t.whyReview, draft: t.whyDraft, missing: t.whyMissing }[why.kind]);
  const urgent = $derived(['failed', 'manual', 'rejected', 'approved', 'unsent'].includes(why.kind));
  const Icon = $derived(urgent ? CircleAlert : Clock);
</script>

<span class="why muted"><Icon size={13} /><span>{why.version ? `${why.version}: ` : ''}{text}{#if why.url}{' '}<a href={why.url} target="_blank" rel="noreferrer">{t.whyLog}</a>{/if}</span></span>

<style>.why { display: flex; gap: 6px; font-size: 12.5px; margin-top: 2px; } .why :global(svg) { flex: none; margin-top: 3px; }</style>
