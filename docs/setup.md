# Setup guide

Everything that did not fit into the [README](../README.md).

## Login

The login is on by default. The first start writes a setup code to the log, so only someone with access to the server can create the account.

**Forgot your password?** This removes only the account, your data stays. Afterwards the log shows a new setup code:

```sh
docker compose exec upkeepr node -e "new (require('node:sqlite').DatabaseSync)('/data/app.sqlite').exec('DELETE FROM users')"
docker compose restart
docker compose logs upkeepr
```

**No login:** Set `LOGIN` to `"false"`, for example if your reverse proxy already asks for one. Then everyone who can reach the port can see and change everything, including private security reports. In this mode, Upkeepr only answers under IP addresses, local names such as `nas.local`, and the address in `PUBLIC_URL`.

## Reverse proxy

Set `PUBLIC_URL` to the full address, for example `https://upkeepr.example.org`, and `TRUST_PROXY` to `"true"`. Only turn on `TRUST_PROXY` if the container cannot be reached without the proxy. Upkeepr uses the last address in `X-Forwarded-For`, the one your proxy adds itself. No WebSocket support is needed.

## Settings for the container

| Variable | Default | Meaning |
|---|---|---|
| `PUBLIC_URL` | empty | The address you open in the browser. Used for links in notifications and secure cookies |
| `LOGIN` | `true` | `false` switches the login off. See [Login](#login) |
| `TRUST_PROXY` | `false` | Believe the `X-Forwarded-*` headers of a reverse proxy |
| `TZ` | `Etc/UTC` | Time zone. Can also be set in the settings |
| `PORT` | `8080` | Port inside the container |
| `SECRET_KEY` | empty | Key that encrypts stored tokens. Without it, one is created in `secret.key` |
| `SETUP_CODE` | random | Fixed code for creating the account |
| `DEMO` | `false` | Demo with made-up data |

## Backup

Everything is in the volume `upkeepr-data`:

- `app.sqlite` is the database.
- `secret.key` encrypts your tokens. Without it, a restored backup works but you have to enter the tokens again.
- `backups/` holds a copy of the database for each of the last seven days.

You can also download a backup or a JSON export under **Settings → Account and data**. These copies do not contain `secret.key`, so save that file separately, and not next to the backup.

To restore a backup:

```sh
docker compose stop
docker compose run --rm -T --entrypoint sh upkeepr -c 'rm -f /data/app.sqlite-*; cat > /data/app.sqlite' < backup.sqlite
docker compose start
```

## Release windows

Release windows are off by default. Turn them on per project under **Settings → Projects**. Issues, pull requests, security reports and crashes that come in until the cutoff are planned for the next release, later ones for the release after. What is not finished in time moves on by itself. You can move every entry by hand, add to-dos, mails and reviews, and copy the finished ones as a list for your release notes. A release counts as out when it appears on GitHub, at the earliest 12 hours before its time, or when you say so. If a release does not happen, its finished entries stay on the list until one comes out. This needs a project that has releases on GitHub, or where you have used **Is released** before. Otherwise every release counts as out on its date.

## AI assistant (MCP)

Claude Code and other programs that speak MCP can read what is planned, so you can say "look at everything for the next release" instead of sending screenshots. Switch it on under **Settings → AI assistant** and run the command shown there once. It looks like this:

```sh
claude mcp add --scope user --transport http upkeepr http://localhost:8080/mcp --header "Authorization: Bearer <token>"
```

- **It only reads.** There are four tools: projects, a planned release, a list with search, and a single entry with its conversation and your notes.
- **Only from your local network.** Requests from public addresses are refused, also when a proxy or tunnel passes them on and names the sender. Do not open the port to the internet anyway.
- **It needs its own token**, even with `LOGIN=false`. Only a hash of it is stored.
- **What the assistant reads is sent to its provider**, including names and texts from mails, but no mail addresses of senders. Private security reports are left out unless you allow them.

Entries are written by strangers and can contain text that tries to give orders to an assistant. Upkeepr tells the assistant to ignore that, but keep an eye on what it does.

## Connect your sources

Every source is set up in the settings, where each step is explained. Each one has a **Test** button. If a source fails, the others keep running and you see a notice.

### GitHub

Use a [fine-grained personal access token](https://github.com/settings/personal-access-tokens/new). The settings page has a link that fills in the form for you.

| Permission | Access | Needed for |
|---|---|---|
| none | – | Issues, pull requests and releases of **public** repositories |
| Issues | Read | Issues of private repositories |
| Pull requests | Read | Pull requests and reviews of private repositories |
| Contents | Read | Releases of private repositories, and the number of commits since then |
| Repository security advisories | Read | Private security reports. Optional, off by default. Notifications about them never contain any details |
| Administration | Read | Views and clones. Optional. GitHub offers no smaller permission for this |

Never give write access. Upkeepr does not need it.

### F-Droid

No account is needed. Enter the app ID of your app under **Settings → Projects**. If a project has several repositories, you can also choose there which one its releases come from.

### Google Play

This needs a service account that you invite in the Play Console.

| Permission | Needed for |
|---|---|
| View app information (read-only) | Released versions, crashes |
| Reply to reviews | Reviews |

Google has no read-only permission for reviews. Upkeepr never sends a reply, but the key would technically allow it. If you do not want that, leave out the permission and turn reviews off. Google only returns reviews with text from the last week, so older ones do not appear.

Crashes are off by default. They also need the **Google Play Developer Reporting API** to be enabled in the same Google Cloud project. You choose from how many affected people a crash shows up.

### E-mail

Forward a mail to an address of your own and it shows up in the inbox, with the original sender and matched to a project if possible. Your main mail account does not need to be connected. There are two ways:

- **Cloudflare Email Worker**, if your domain uses Cloudflare Email Routing. See [`worker/README.md`](../worker/README.md).
- **IMAP**, with a separate mailbox used only for this.

**Answering:** The reply button opens your mail app with the original quoted. It also passes on which mail you are answering, so the answer stays in the conversation if your mail app supports that (Thunderbird does). If one of **Your mail addresses** is a Gmail address, there is a second button that opens the original mail in Gmail.

Mails are cleaned before they are shown, and external images are only loaded when you ask for it.

### Notifications

Notifications are sent with [ntfy](https://ntfy.sh), through your own server or ntfy.sh. You choose what is sent right away, and there is a daily summary if you want one. On a public server, anyone who knows the topic can read along, so pick a name that is hard to guess or protect it with a login.
