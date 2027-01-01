<script lang="ts">
  let { n }: { n: number } = $props();
</script>

<span role="img" aria-label="{n}/5">{'★'.repeat(n)}<i>{'★'.repeat(5 - n)}</i></span>

<style>span { letter-spacing: 1px; font-size: 12px; white-space: nowrap; } i { font-style: normal; color: var(--edge); }</style>
