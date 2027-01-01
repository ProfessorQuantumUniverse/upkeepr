<script lang="ts">
  import { api } from '../lib/api.ts';
  import { brand, tagline } from '../lib/i18n.ts';
  import { store, zone } from '../lib/store.svelte.ts';
  const t = $derived(store.t);
  const setup = $derived(!!store.boot?.setup);
  let f = $state({ code: '', name: '', password: '' });
  let error = $state('');
  let busy = $state(false);
  async function submit(e: Event) {
    e.preventDefault(); busy = true; error = '';
    try {
      await api('POST', setup ? '/setup' : '/login', { ...f, language: store.lang, timezone: zone });
      store.boot = { setup: false, demo: false, login: true, user: f.name };
      await store.enter();
    } catch (e) { error = store.error(e); } finally { busy = false; }
  }
</script>

<main>
  <form onsubmit={submit}>
    <div class="brand"><img src="/logo.svg" alt="" width="48" height="48" /><h1>{setup ? t.setupTitle : brand.name}</h1><p class="muted">{setup ? t.setupText : tagline(store.lang)}</p></div>
    {#if setup}<label class="field"><span>{t.setupCode}</span><input class="mono" bind:value={f.code} autocomplete="off" autocapitalize="off" spellcheck="false" required /><small>{t.setupCodeHint} <code class="mono">docker compose logs {brand.slug}</code></small></label>{/if}
    <label class="field"><span>{t.user}</span><input bind:value={f.name} autocomplete="username" autocapitalize="off" maxlength="60" required /></label>
    <label class="field"><span>{t.password}</span><input type="password" bind:value={f.password} autocomplete={setup ? 'new-password' : 'current-password'} minlength={setup ? 10 : undefined} required />{#if setup}<small>{t.passwordHint}</small>{/if}</label>
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    <button class="btn primary" disabled={busy}>{setup ? t.start : t.login}</button>
    <div class="lang"><button type="button" aria-pressed={store.lang === 'en'} onclick={() => store.setLang('en')}>English</button><button type="button" aria-pressed={store.lang === 'de'} onclick={() => store.setLang('de')}>Deutsch</button></div>
  </form>
</main>

<style>
  main { min-height: 100%; display: grid; place-items: center; padding: 24px; } form { width: min(360px, 100%); display: grid; gap: 16px; } .brand { display: grid; gap: 6px; margin-bottom: 8px; } .brand img { margin-bottom: 8px; } h1 { font-size: 24px; } .btn { min-height: 42px; } .error { color: var(--danger); }
  .lang { display: flex; gap: 14px; justify-content: center; } .lang button { color: var(--muted); padding: 6px; } .lang button[aria-pressed='true'] { color: var(--text); font-weight: 600; }
</style>
