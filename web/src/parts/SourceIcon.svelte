<script lang="ts">
  import { Bug, CircleDot, GitPullRequest, Mail, MessagesSquare, ShieldAlert, SquareCheck, Star } from '@lucide/svelte';
  import type { Source } from '../lib/api.ts';
  import { store } from '../lib/store.svelte.ts';
  let { source, size = 16 }: { source: Source; size?: number } = $props();
  const icons = { issue: CircleDot, pr: GitPullRequest, mail: Mail, review: Star, manual: MessagesSquare, todo: SquareCheck, security: ShieldAlert, crash: Bug };
  const Icon = $derived(icons[source]);
</script>

<span title={store.t[source]}><Icon {size} strokeWidth={1.9} aria-hidden="true" /><span class="sr">{store.t[source]}</span></span>

<style>span { display: inline-flex; flex: none; color: var(--muted); }</style>
