<script lang="ts">
  import type { Component, Snippet } from 'svelte';
  let { icon: Icon, title, text, children }: { icon: Component<any>; title: string; text: string; children?: Snippet } = $props();
</script>

<div class="empty"><Icon size={34} strokeWidth={1.3} /><h2>{title}</h2><p>{text}</p>{@render children?.()}</div>

<style>p { max-width: 340px; text-wrap: balance; } .empty :global(.btn) { margin-top: 12px; }</style>
