<script lang="ts">
  // The mail is already cleaned by the server. The sandbox (no scripts) is a second wall.
  let { html, images }: { html: string; images: boolean } = $props();
  let height = $state(120);
  const doc = $derived(`<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src ${images ? 'https: data:' : "'none'"}"><base target="_blank"><style>body{margin:0;padding:14px;font:14px/1.55 system-ui,sans-serif;color:#1a1d23;background:#fff;overflow-wrap:anywhere}img{max-width:100%;height:auto}img:not([src]){display:none}table{max-width:100%}pre{white-space:pre-wrap}blockquote{margin:0 0 0 8px;padding-left:10px;border-left:2px solid #ccc}</style>${images ? html.replaceAll(' data-src=', ' src=') : html}`);
  const fit = (e: Event) => { const b = (e.target as HTMLIFrameElement).contentDocument?.body; if (b) height = Math.min(4000, b.scrollHeight + 4); };
</script>

<iframe title="Mail" sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox" srcdoc={doc} onload={fit} style:height="{height}px"></iframe>

<style>iframe { width: 100%; border: 0; border-radius: 8px; background: #fff; display: block; }</style>
