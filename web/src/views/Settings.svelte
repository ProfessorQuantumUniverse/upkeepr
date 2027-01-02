<script lang="ts">
  import { ArrowLeft, Bell, Bookmark, Bot, ChartLine, ChevronRight, Copy, Database, ExternalLink, FolderGit2, GitBranch, LogOut, Mail, MessageSquareText, Package, Plus, RefreshCw, SlidersHorizontal, Smartphone, Trash2 } from '@lucide/svelte';
  import { api, get } from '../lib/api.ts';
  import { brand } from '../lib/i18n.ts';
  import { store } from '../lib/store.svelte.ts';
  import ModuleForm from '../parts/ModuleForm.svelte';
  import ProjectSettings from '../parts/ProjectSettings.svelte';
  import SecretField from '../parts/SecretField.svelte';

  const t = $derived(store.t);
  let s = $state<any>(null);
  let lines = $state({ myLogins: '', myAddresses: '', bots: '', extraRepos: '' });
  get('/settings').then((r) => { s = r; lines = { myLogins: r.general.myLogins.join('\n'), myAddresses: r.general.myAddresses.join('\n'), bots: r.general.bots.join('\n'), extraRepos: r.github.extraRepos.join('\n') }; templates = (store.data?.templates ?? []).map((x) => ({ ...x })); }, (e) => store.fail(e));
  let templates = $state<{ title: string; body: string }[]>([]);
  let newProject = $state('');
  let pw = $state({ old: '', next: '' });

  const mod = (m: string) => { const x = store.data?.modules[m]; return x?.error ? 'bad' : x?.on ? 'on' : 'off'; };
  const both = (a: string, b: string) => (mod(a) === 'bad' || mod(b) === 'bad' ? 'bad' : mod(a) === 'on' || mod(b) === 'on' ? 'on' : 'off');
  const groups = $derived([
    ['', [['general', SlidersHorizontal, t.general, ''], ['projects', FolderGit2, t.projects, ''], ['account', Database, t.account, '']]],
    [t.sources, [['github', GitBranch, 'GitHub', mod('github')], ['fdroid', Package, 'F-Droid', mod('fdroid')], ['play', Smartphone, 'Google Play', mod('play')], ['mail', Mail, t.mailTitle, both('cloudflare', 'imap')]]],
    [t.extras, [['ntfy', Bell, t.notifications, mod('ntfy')], ['templates', MessageSquareText, t.templates, ''], ['dashboards', ChartLine, t.dashboards, ''], ['mcp', Bot, t.mcpTitle, '']]],
  ] as [string, [string, typeof Bell, string, string][]][]);
  const sections = $derived(groups.flatMap(([, l]) => l));
  let mailKind = $state<'cloudflare' | 'imap' | ''>('');
  const mail = $derived(mailKind || (mod('imap') !== 'off' && mod('cloudflare') === 'off' ? 'imap' : 'cloudflare'));
  const wide = matchMedia('(min-width: 861px)').matches;
  const section = $derived(store.sub || (wide ? 'general' : ''));
  const title = $derived(sections.find(([k]) => k === section)?.[2] ?? t.settings);

  const split = (x: string) => x.split(/[\n,]/).map((l) => l.trim()).filter(Boolean);
  async function saveGeneral(e: Event) {
    e.preventDefault();
    try { s.general = await api('PUT', '/settings/general', { language: store.lang, timezone: s.general.timezone.trim(), myLogins: split(lines.myLogins), myAddresses: split(lines.myAddresses), bots: split(lines.bots) }); store.toast(t.saved); await store.loadState(); } catch (e) { store.fail(e); }
  }
  const setLang = async (l: 'en' | 'de') => { store.setLang(l); await api('PUT', '/settings/general', { language: l }).catch((e) => store.fail(e)); };
  const saveList = async (path: string, list: unknown) => { try { await api('PUT', path, { list }); store.toast(t.saved); await store.loadState(); } catch (e) { store.fail(e); } };
  const addProject = async (e: Event) => { e.preventDefault(); try { await api('POST', '/projects', { name: newProject }); newProject = ''; await store.loadState(); } catch (e) { store.fail(e); } };
  const password = async (e: Event) => { e.preventDefault(); try { await api('POST', '/password', $state.snapshot(pw)); pw = { old: '', next: '' }; store.toast(t.passwordChanged); } catch (e) { store.fail(e); } };
  let mcpToken = $state('');
  const mcpCommand = $derived(`claude mcp add --scope user --transport http ${brand.name.toLowerCase()} ${location.origin}/mcp --header "Authorization: Bearer ${mcpToken}"`);
  const newToken = async () => { try { mcpToken = (await api('POST', '/settings/mcp/token')).token; s.mcp = { ...s.mcp, enabled: true, hasToken: true }; } catch (e) { store.fail(e); } };
  const logout = async () => { await api('POST', '/logout').catch(() => {}); location.reload(); };

  const tokenUrl = $derived(`https://github.com/settings/personal-access-tokens/new?${new URLSearchParams({ name: brand.name, description: 'Read-only access for my dashboard', expires_in: '365', issues: 'read', pull_requests: 'read', contents: 'read', ...(s?.github.traffic ? { administration: 'read' } : {}), ...(s?.github.security ? { repository_advisories: 'read' } : {}) })}`);
  const publicUrl = `https://github.com/settings/personal-access-tokens/new?${new URLSearchParams({ name: brand.name, description: 'Read-only access to public repositories', expires_in: '365' })}`;
  const themes = $derived([['ink', 'Ink'], ['paper', 'Paper'], ['moss', 'Moss'], ['github-dark', 'GitHub Dark'], ['github-light', 'GitHub Light'], ['mocha', 'Catppuccin Mocha'], ['latte', 'Catppuccin Latte'], ['nord', 'Nord'], ['gruvbox', 'Gruvbox'], ['rose-pine', 'Rosé Pine'], ['system', t.themeSystem]]);
  const kinds = $derived([['issue', t.nIssue], ['pr', t.nPr], ['reply', t.nReply], ['mail', t.nMail], ['review', t.nReview], ['security', t.nSecurity], ['crash', t.nCrash], ['release', t.nRelease], ['error', t.nError]] as [string, string][]);
</script>

{#snippet interval(m: any)}<label class="field short"><span>{t.interval}</span><input type="number" min="1" max="1440" bind:value={m.interval} required /></label>{/snippet}
{#snippet enabled(m: any)}<label class="check"><input type="checkbox" bind:checked={m.enabled} /><b>{t.enabled}</b></label>{/snippet}

<div class={['wrap', { inside: store.sub }]}>
  <nav aria-label={t.settings}><div class="top"><h1>{t.settings}</h1><button class={['btn plain sync', { spin: store.syncing }]} onclick={() => store.sync()} disabled={store.syncing || store.boot?.demo}><RefreshCw size={16} />{store.syncing ? t.syncing : t.sync}</button></div>
    {#each groups as [name, list] (name)}{#if name}<h2>{name}</h2>{/if}
      {#each list as [key, Icon, label, state] (key)}<a href="#/settings/{key}" aria-current={section === key ? 'page' : undefined}><Icon size={17} strokeWidth={1.9} /><span class="cut">{label}</span>{#if state === 'bad'}<span class="state bad" title={t.sourceError}>!</span>{:else if state}<span class={['state lamp', state]} title={state === 'on' ? t.working : t.off}><span class="sr">{state === 'on' ? t.working : t.off}</span></span>{/if}<span class="chev"><ChevronRight size={16} /></span></a>{/each}
    {/each}
    {#if store.boot?.login}<button class="btn plain out" onclick={logout}><LogOut size={16} />{t.logout}</button>{/if}
  </nav>
  <div class="pane">{#if s && section}<div class="col">
    <header><a class="btn plain icon backlink" href="#/settings" aria-label={t.back}><ArrowLeft size={19} /></a><h1>{title}</h1></header>

    {#if section === 'general'}
      <form onsubmit={saveGeneral}>
        <label class="field short"><span>{t.language}</span><select value={store.lang} onchange={(e) => setLang(e.currentTarget.value as 'en' | 'de')}><option value="en">English</option><option value="de">Deutsch</option></select></label>
        <label class="field"><span>{t.myAddresses}</span><textarea rows="2" bind:value={lines.myAddresses} autocapitalize="off"></textarea><small>{t.myAddressesHint}</small></label>
        <label class="field"><span>{t.myLogins}</span><textarea rows="2" bind:value={lines.myLogins} autocapitalize="off"></textarea><small>{t.myLoginsHint}</small></label>
        <label class="field"><span>{t.botList}</span><textarea rows="2" bind:value={lines.bots} autocapitalize="off"></textarea><small>{t.botListHint}</small></label>
        <label class="field short"><span>{t.timezone}</span><input bind:value={s.general.timezone} placeholder="Europe/Berlin" /><small>{t.timezoneHint}</small></label>
        <div><button class="btn primary">{t.save}</button></div>
      </form>
      <hr />
      <h2>{t.appearance}</h2>
      <div class="themes" role="radiogroup" aria-label={t.theme}>{#each themes as [id, name] (id)}<button role="radio" aria-checked={store.theme === id} onclick={() => store.setTheme(id!)}><span class="swatch" data-theme={id === 'system' ? 'ink' : id}><i></i><i></i><i></i></span>{name}</button>{/each}</div>
    {:else if section === 'projects'}
      <p class="muted">{t.projectsHint}</p>
      {#if store.data?.projects.length}<ul class="card plist">{#each store.data.projects as p (p.id)}<ProjectSettings {p} />{/each}</ul>{:else}<p>{t.noProjects}</p>{/if}
      <form class="inline" onsubmit={addProject}><input bind:value={newProject} placeholder={t.addProject} aria-label={t.addProject} maxlength="100" required /><button class="btn"><Plus size={16} />{t.add}</button></form>
    {:else if section === 'github'}
      <p class="muted">{t.ghIntro}</p>
      <details class="card guidebox" open={!s.github.hasSecret}><summary>{t.ghToken}</summary><div class="guide">
        <h2>{t.ghPublic}</h2><p class="muted">{t.ghPublicText}</p><a class="btn" href={publicUrl} target="_blank" rel="noreferrer">{t.ghCreate}<ExternalLink size={14} /></a>
        <h2>{t.ghPrivate}</h2><p class="muted">{t.ghPrivateText}</p>
        <dl><dt>Issues</dt><dd>{t.permIssues}</dd><dt>Pull requests</dt><dd>{t.permPulls}</dd><dt>Contents</dt><dd>{t.permContents}</dd>{#if s.github.traffic}<dt>Administration</dt><dd>{t.permAdmin}</dd>{/if}{#if s.github.security}<dt>Repository security advisories</dt><dd>{t.permSecurity}</dd>{/if}</dl>
        <a class="btn" href={tokenUrl} target="_blank" rel="noreferrer">{t.ghCreate}<ExternalLink size={14} /></a>
      </div></details>
      <ModuleForm module="github" bind:value={() => ({ ...s.github, extraRepos: split(lines.extraRepos) }), (v) => (s.github = v)}>
        {@render enabled(s.github)}
        <SecretField label={t.token} bind:value={s.github.token} saved={s.github.hasSecret} placeholder="github_pat_…" oninput={() => (s.github.enabled = true)} />
        <label class="check"><input type="checkbox" bind:checked={s.github.traffic} /><span>{t.traffic}<br /><small class="muted">{t.trafficLong}</small></span></label>
        <label class="check"><input type="checkbox" bind:checked={s.github.security} /><span>{t.securityOn}<br /><small class="muted">{t.securityLong}</small></span></label>
        <details class="more" oninvalidcapture={(e) => (e.currentTarget.open = true)}><summary>{t.advanced}</summary><div>
        <label class="check"><input type="checkbox" bind:checked={s.github.organizations} /><span>{t.organizations}</span></label>
        <label class="field"><span>{t.extraRepos}</span><textarea rows="2" class="mono" bind:value={lines.extraRepos} placeholder="owner/name" autocapitalize="off"></textarea><small>{t.extraReposHint}</small></label>
        {@render interval(s.github)}
        </div></details>
      </ModuleForm>
    {:else if section === 'fdroid'}
      <p class="muted">{t.fdroidIntro} <a href="#/settings/projects">{t.projects}</a></p>
      <ModuleForm module="fdroid" bind:value={s.fdroid} testable={false}>{@render enabled(s.fdroid)}<details class="more" oninvalidcapture={(e) => (e.currentTarget.open = true)}><summary>{t.advanced}</summary><div>{@render interval(s.fdroid)}</div></details></ModuleForm>
    {:else if section === 'play'}
      <p class="muted">{t.playIntro}</p>
      <details class="card guidebox" open={!s.play.hasSecret}><summary>{t.playHow}</summary><div class="guide"><ol>{#each t.playSteps as x (x)}<li>{x}</li>{/each}</ol><p class="warn">{t.playWarn}</p></div></details>
      <ModuleForm module="play" bind:value={s.play}>
        {@render enabled(s.play)}
        <SecretField label={t.serviceAccount} bind:value={s.play.serviceAccount} saved={s.play.hasSecret} multiline oninput={() => (s.play.enabled = true)} />
        <label class="check"><input type="checkbox" bind:checked={s.play.releases} /><span>{t.playReleases}</span></label>
        <label class="check"><input type="checkbox" bind:checked={s.play.reviews} /><span>{t.playReviews}<br /><small class="muted">{t.playLimit}</small></span></label>
        {#if s.play.reviews}<label class="check"><input type="checkbox" bind:checked={s.play.goodDone} /><span>{t.playGood}</span></label>{/if}
        <label class="check"><input type="checkbox" bind:checked={s.play.crashes} /><span>{t.playCrashes}<br /><small class="muted">{t.playCrashesLong}</small></span></label>
        {#if s.play.crashes}<label class="field short"><span>{t.playCrashUsers}</span><input type="number" min="1" bind:value={s.play.crashUsers} required /></label>{/if}
        <details class="more" oninvalidcapture={(e) => (e.currentTarget.open = true)}><summary>{t.advanced}</summary><div>{@render interval(s.play)}</div></details>
      </ModuleForm>
    {:else if section === 'mail'}
      <p class="muted">{t.mailIntro}</p>
      <div class="choice" role="group" aria-label={t.chooseMail}>{#each [['cloudflare', t.cloudflare], ['imap', t.imap]] as const as [k, label] (k)}<button class="btn" aria-pressed={mail === k} onclick={() => (mailKind = k)}><span class={['lamp', mod(k)]}></span>{label}</button>{/each}</div>
      {#if mail === 'cloudflare'}<p class="muted">{t.cfIntro}</p>
      <ModuleForm module="cloudflare" bind:value={s.cloudflare}>
        {@render enabled(s.cloudflare)}
        <label class="field"><span>{t.workerUrl}</span><input type="url" bind:value={s.cloudflare.url} placeholder="https://mail-inbox.example.workers.dev" /></label>
        <SecretField label={t.sharedSecret} bind:value={s.cloudflare.secret} saved={s.cloudflare.hasSecret} oninput={() => (s.cloudflare.enabled = true)} />
        <details class="more" oninvalidcapture={(e) => (e.currentTarget.open = true)}><summary>{t.advanced}</summary><div>{@render interval(s.cloudflare)}</div></details>
      </ModuleForm>
      {:else}<p class="muted">{t.imapIntro}</p>
      <ModuleForm module="imap" bind:value={s.imap}>
        {@render enabled(s.imap)}
        <label class="field"><span>{t.host}</span><input bind:value={s.imap.host} placeholder="imap.example.org" autocapitalize="off" /></label>
        <label class="field"><span>{t.user}</span><input bind:value={s.imap.user} autocomplete="off" autocapitalize="off" /></label>
        <SecretField label={t.password} bind:value={s.imap.password} saved={s.imap.hasSecret} oninput={() => (s.imap.enabled = true)} />
        <label class="field"><span>{t.after}</span><select bind:value={s.imap.after}><option value="seen">{t.afterSeen}</option><option value="delete">{t.afterDelete}</option></select></label>
        <details class="more" oninvalidcapture={(e) => (e.currentTarget.open = true)}><summary>{t.advanced}</summary><div>
          <div class="two"><label class="field"><span>{t.folder}</span><input bind:value={s.imap.folder} /></label><label class="field port"><span>{t.port}</span><input type="number" bind:value={s.imap.port} min="1" max="65535" /></label></div>
          <label class="check"><input type="checkbox" bind:checked={s.imap.secure} /><span>{t.tls}</span></label>
          {@render interval(s.imap)}
        </div></details>
      </ModuleForm>
      {/if}
    {:else if section === 'ntfy'}
      <p class="muted">{t.ntfyIntro}</p>
      <ModuleForm module="ntfy" bind:value={s.ntfy}>
        {@render enabled(s.ntfy)}
        <div class="two"><label class="field"><span>{t.server}</span><input type="url" bind:value={s.ntfy.url} required /></label><label class="field"><span>{t.topic}</span><input bind:value={s.ntfy.topic} autocapitalize="off" /></label></div>
        <label class="field short"><span>{t.auth}</span><select bind:value={s.ntfy.auth}><option value="none">{t.authNone}</option><option value="token">{t.authToken}</option><option value="basic">{t.authBasic}</option></select></label>
        {#if s.ntfy.auth === 'basic'}<label class="field"><span>{t.user}</span><input bind:value={s.ntfy.user} autocomplete="off" autocapitalize="off" /></label>{/if}
        {#if s.ntfy.auth !== 'none'}<SecretField label={s.ntfy.auth === 'token' ? t.accessToken : t.password} bind:value={s.ntfy.secret} saved={s.ntfy.hasSecret} />{/if}
        <fieldset><legend>{t.immediately}</legend>{#each kinds as [k, label] (k)}<label class="check"><input type="checkbox" bind:checked={s.ntfy.kinds[k]} /><span>{label}</span></label>{/each}</fieldset>
        {#if s.ntfy.kinds.review}<label class="field short"><span>{t.badStars}</span><select bind:value={s.ntfy.badStars}>{#each [1, 2, 3, 4, 5] as n (n)}<option value={n}>{n}</option>{/each}</select></label>{/if}
        <label class="check"><input type="checkbox" bind:checked={s.ntfy.digest} /><span>{t.daily}</span></label>
        {#if s.ntfy.digest}<label class="field short"><span>{t.time}</span><input type="time" bind:value={s.ntfy.digestTime} required /></label>{/if}
      </ModuleForm>
    {:else if section === 'templates'}
      <p class="muted">{t.templatesHint}</p>
      <form onsubmit={(e) => { e.preventDefault(); void saveList('/templates', $state.snapshot(templates)); }}>
        {#each templates as x, n (n)}<div class="card entry"><div class="two"><input bind:value={x.title} placeholder={t.title} aria-label={t.title} maxlength="200" /><button type="button" class="btn plain icon" onclick={() => (templates = templates.filter((_, i) => i !== n))} aria-label="{t.remove}: {x.title}"><Trash2 size={16} /></button></div><textarea rows="4" bind:value={x.body} placeholder={t.text} aria-label={t.text}></textarea></div>{/each}
        <div class="two"><button class="btn primary">{t.save}</button><button type="button" class="btn" onclick={() => (templates = [...templates, { title: '', body: '' }])}><Plus size={16} />{t.addTemplate}</button></div>
      </form>
    {:else if section === 'dashboards'}
      <p class="muted">{t.dashboardsHint}</p>
      <form onsubmit={(e) => { e.preventDefault(); void saveList('/settings/dashboards', $state.snapshot(s.dashboards.list)); }}>
        {#each s.dashboards.list as x, n (n)}<div class="card entry two"><label class="field"><span>{t.title}</span><input bind:value={x.title} maxlength="100" /></label><label class="field wide"><span>{t.address}</span><input type="url" bind:value={x.url} placeholder="https://" required /></label><button type="button" class="btn plain icon low" onclick={() => (s.dashboards.list = s.dashboards.list.filter((_: unknown, i: number) => i !== n))} aria-label="{t.remove}: {x.title}"><Trash2 size={16} /></button></div>{/each}
        <div class="two"><button class="btn primary">{t.save}</button><button type="button" class="btn" onclick={() => (s.dashboards.list = [...s.dashboards.list, { title: '', url: '' }])}><Plus size={16} />{t.addDashboard}</button></div>
      </form>
    {:else if section === 'mcp'}
      <p class="muted">{t.mcpIntro}</p>
      {#if s.mcp.hasToken}<ModuleForm module="mcp" bind:value={s.mcp} testable={false}>
        {@render enabled(s.mcp)}
        <label class="check"><input type="checkbox" bind:checked={s.mcp.security} /><span>{t.mcpSecurity}<br /><small class="muted">{t.mcpSecurityHint}</small></span></label>
      </ModuleForm><hr />{/if}
      <h2>{t.mcpConnect}</h2>
      {#if mcpToken}<p class="muted">{t.mcpCommand}</p><pre class="card command mono">{mcpCommand}</pre><div><button class="btn primary" onclick={() => store.copy(mcpCommand)}><Copy size={15} />{t.copy}</button></div><p class="muted">{t.mcpOther} <span class="mono">{location.origin}/mcp</span></p>
      {:else}<p class="muted">{s.mcp.hasToken ? t.mcpNewHint : t.mcpFirst}</p><div><button class={['btn', { primary: !s.mcp.hasToken }]} onclick={newToken}>{s.mcp.hasToken ? t.mcpNew : t.mcpOn}</button></div>{/if}
    {:else if section === 'account'}
      <h2>{t.data}</h2><p class="muted">{t.backupHint}</p>
      <div class="two wrapflex"><a class="btn" href="/api/backup.sqlite" download>{t.downloadBackup}</a><a class="btn" href="/api/export.json" download>{t.exportJson}</a></div>
      <hr />
      {#if !store.boot?.login}<h2>{t.login}</h2><p class="muted">{t.loginOff}</p>{:else}<h2>{t.changePassword}</h2>
      <form onsubmit={password}><input type="text" autocomplete="username" value={store.boot?.user ?? ''} hidden readonly /><label class="field"><span>{t.oldPassword}</span><input type="password" bind:value={pw.old} autocomplete="current-password" required /></label><label class="field"><span>{t.newPassword}</span><input type="password" bind:value={pw.next} autocomplete="new-password" minlength="10" required /><small>{t.passwordHint}</small></label><div><button class="btn">{t.changePassword}</button></div></form>{/if}
      <hr />
      <p class="muted about"><Bookmark size={15} />{brand.name}. {t.noTelemetry}{#if brand.repository}&nbsp;<a href={brand.repository} target="_blank" rel="noreferrer">GitHub</a>{/if}</p>
    {/if}
  </div>{/if}</div>
</div>

<style>
  .wrap { height: 100%; display: grid; grid-template-columns: 250px minmax(0, 1fr); } nav { padding: 26px 12px; border-right: 1px solid var(--line); overflow-y: auto; } nav h1 { padding: 0 10px; }
  nav a { display: flex; align-items: center; gap: 11px; padding: 8px 10px; border-radius: 7px; text-decoration: none; color: var(--muted); font-weight: 550; } nav a:hover { background: var(--hover); color: var(--text); } nav a[aria-current] { background: var(--selected); color: var(--text); } .state { margin-left: auto; font-size: 12px; font-weight: 500; color: var(--faint); } .state.on { color: var(--ok); } .state.bad { color: var(--danger); font-weight: 800; } .chev, .out { display: none; }
  .pane { overflow-y: auto; padding: 26px 32px 60px; } .col { max-width: 620px; display: grid; grid-template-columns: minmax(0, 1fr); gap: 16px; } header { display: flex; align-items: center; } .backlink { display: none; } form { display: grid; gap: 16px; } hr { border: 0; border-top: 1px solid var(--line); width: 100%; margin: 12px 0; }
  .short { max-width: 260px; } .two { display: flex; gap: 10px; } .two > .field, .two > input { flex: 1; min-width: 0; } .two > .wide { flex: 2; } .two > .port { flex: 0 0 100px; } .wrapflex { flex-wrap: wrap; } .low { align-self: end; } .inline { display: flex; gap: 8px; } .plist { list-style: none; margin: 0; padding: 0; } .entry { padding: 12px; } .entry:not(.two) { display: grid; gap: 10px; } .about { display: flex; gap: 8px; align-items: center; }
  .top { display: flex; justify-content: space-between; align-items: center; padding-bottom: 14px; } .sync { display: none; } .spin :global(svg) { animation: turn 1s linear infinite; } @keyframes turn { to { transform: rotate(1turn); } } nav h2 { font-size: 12.5px; font-weight: 550; color: var(--faint); padding: 18px 10px 5px; }
  .lamp { width: 8px; height: 8px; border-radius: 50%; border: 1.5px solid var(--faint); flex: none; } .lamp.on { background: var(--ok); border-color: var(--ok); } .lamp.bad { background: var(--danger); border-color: var(--danger); } .choice { display: flex; flex-wrap: wrap; gap: 8px; } .choice .btn:not([aria-pressed='true']) { background: none; color: var(--muted); }
  .command { margin: 0; padding: 12px 14px; white-space: pre-wrap; overflow-wrap: anywhere; }
  .guidebox summary { padding: 12px 18px; font-weight: 600; cursor: pointer; } .guidebox .guide { padding-top: 4px; }
  .guide { padding: 16px 18px; display: grid; gap: 8px; justify-items: start; } .guide h2:not(:first-child) { margin-top: 12px; } dl { display: grid; grid-template-columns: auto 1fr; gap: 4px 16px; margin: 0 0 6px; } dt { font-weight: 600; } dd { margin: 0; color: var(--muted); } ol { margin: 0; padding-left: 20px; display: grid; gap: 7px; } .warn { color: var(--warn); }
  fieldset { border: 0; padding: 0; margin: 0; display: grid; gap: 10px; } legend { font-weight: 550; padding: 0 0 10px; }
  .themes { display: grid; grid-template-columns: repeat(auto-fill, minmax(118px, 1fr)); gap: 8px; } .themes button { display: grid; gap: 7px; padding: 6px 6px 8px; border: 1px solid var(--line); border-radius: 10px; font-size: 12.5px; font-weight: 550; color: var(--muted); } .themes button:hover { border-color: var(--edge); } .themes button[aria-checked='true'] { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent); color: var(--text); }
  .swatch { height: 44px; border-radius: 6px; background: var(--bg); border: 1px solid var(--line); display: flex; flex-direction: column; justify-content: center; gap: 5px; padding: 0 10px; } .swatch i { height: 4px; border-radius: 2px; background: var(--text); width: 70%; } .swatch i:nth-child(2) { background: var(--muted); width: 50%; } .swatch i:nth-child(3) { background: var(--accent); width: 30%; }
  @media (max-width: 860px) { .wrap { grid-template-columns: minmax(0, 1fr); } .pane { display: none; padding: 14px 16px 40px; } .inside .pane { display: block; } .inside nav { display: none; } nav { border: 0; padding: 18px 8px; } nav a { padding: 13px 10px; } .chev { display: flex; color: var(--faint); } .state + .chev { margin-left: 0; } .chev { margin-left: auto; } .backlink { display: inline-flex; margin-left: -10px; } .out { display: flex; margin: 10px 0; } .sync { display: inline-flex; } .entry.two { flex-wrap: wrap; } .entry .wide { flex-basis: 100%; } .entry .low { align-self: start; } }
</style>
