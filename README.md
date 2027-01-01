<p align="center"><img src="brand/logo.svg" width="72" alt=""></p>
<h1 align="center">Tendbox</h1>
<p align="center">One inbox for everything you maintain.</p>

Tendbox is a self-hosted dashboard for people who look after open source projects. It collects issues, pull requests, mails and app reviews in one list that you can work through and check off. It also shows which store still has an old version, and keeps the GitHub traffic numbers that GitHub deletes after 14 days.

![The inbox with an open crash report](docs/inbox.jpg)

- **It only reads.** Checking something off happens in Tendbox. Nothing is closed, commented on or labelled on GitHub, and nothing is changed in the Play Store.
- **It comes back when it matters.** A finished item reappears when a person replies. Bots stay in their own tab and never notify you.
- **Everything but GitHub is optional.** Modules you do not use stay out of the way.
- **It is small.** One container, one SQLite file, about 35 MB of memory in a fresh installation. It runs on amd64 and arm64, so also on a Raspberry Pi.
- **No telemetry.** Tendbox only talks to the services you set up.

## Try it

The demo uses made-up data and saves nothing.

```sh
docker build -t tendbox .
docker run --rm -p 8080:8080 -e DEMO=true tendbox
```

Open <http://localhost:8080>.

## Install

You need Docker with Compose. Clone this repository, then look at [`compose.yaml`](compose.yaml):

```yaml
services:
  tendbox:
    build: .
    container_name: tendbox
    restart: unless-stopped
    ports:
      - "8080:8080"
    environment:
      PUBLIC_URL: ""         # the address you open in the browser
      TRUST_PROXY: "false"   # "true" behind a reverse proxy
      TZ: Etc/UTC            # your time zone
    volumes:
      - tendbox-data:/data

volumes:
  tendbox-data:
```

The file in the repository also locks the container down (read-only, no extra privileges).

1. Start it:

   ```sh
   docker compose up -d
   ```

2. Read the setup code. It makes sure that only you can create the account:

   ```sh
   docker compose logs tendbox
   ```

3. Open <http://localhost:8080>, enter the code and choose a user name and password.
4. Go to **Settings → GitHub** and connect your account. Your repositories appear on their own.

The first import is silent, so you do not get a notification for every old issue.

### Update

```sh
git pull
docker compose up -d --build
```

### Behind a reverse proxy

Set `PUBLIC_URL` to the full address, for example `https://tendbox.example.org`, and `TRUST_PROXY` to `"true"`. Only turn on `TRUST_PROXY` if the container cannot be reached without the proxy. Tendbox uses the last address in `X-Forwarded-For`, the one your proxy adds itself. No WebSocket support is needed.

## What it does

| | |
|---|---|
| **Today** | What needs attention, what is due, where someone replied, your projects at a glance, and what comes next. You choose the blocks and their order |
| **Inbox** | Issues, pull requests, reviews, mails and your own notes from elsewhere. With priority, snooze (until a date, or until the next release is out), waiting for a reply, private notes, reply templates, search and multi-select. Several reports of the same problem can be bundled |
| **To-dos** | Your own tasks with a due date, with or without a project |
| **Releases** | The current version on GitHub, F-Droid and Google Play, how far a store is behind and why, for example a failed F-Droid build or a running review. A small number shows the commits since the last release |
| **Release windows** | For projects with fixed release dates, for example every Sunday at 19:00 with a cutoff on Wednesday |
| **Statistics** | Stars, forks, downloads, views and clones over time. Other dashboards can be embedded |

![Releases: one app is behind in two stores](docs/releases.jpg)

![Release window: what goes into this release and what into the next one](docs/release-window.jpg)

Release windows are off by default. Turn them on per project under **Settings → Projects**. Issues, pull requests, security reports and crashes that come in until the cutoff are planned for the next release, later ones for the release after. What is not finished in time moves on by itself. You can move every entry by hand, add to-dos, mails and reviews, and copy the finished ones as a list for your release notes. A release counts as out when it appears on GitHub, or when you say so.

![Statistics over 90 days](docs/statistics.jpg)

On a phone you can swipe to check off or snooze, hold an entry to select several, and add Tendbox to the home screen. This needs HTTPS.

<p><img src="docs/phone-inbox.jpg" width="260" alt="Inbox on a phone"> <img src="docs/phone-item.jpg" width="260" alt="An issue on a phone"></p>

On a computer everything works with the keyboard. Press <kbd>?</kbd> to see the shortcuts. The interface is available in English and German.

### Themes

Ink (default), Paper, Moss, GitHub Dark and Light, Catppuccin Mocha and Latte, Nord, Gruvbox and Rosé Pine.

<p><img src="docs/theme-mocha.jpg" width="49%" alt="Catppuccin Mocha"> <img src="docs/theme-paper.jpg" width="49%" alt="Paper"></p>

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

Never give write access. Tendbox does not need it.

### F-Droid

No account is needed. Enter the app ID of your app under **Settings → Projects**. If a project has several repositories, you can also choose there which one its releases come from.

### Google Play

This needs a service account that you invite in the Play Console.

| Permission | Needed for |
|---|---|
| View app information (read-only) | Released versions, crashes |
| Reply to reviews | Reviews |

Google has no read-only permission for reviews. Tendbox never sends a reply, but the key would technically allow it. If you do not want that, leave out the permission and turn reviews off. Google only returns reviews with text from the last week, so older ones do not appear.

Crashes are off by default. They also need the **Google Play Developer Reporting API** to be enabled in the same Google Cloud project. You choose from how many affected people a crash shows up.

### E-mail

Forward a mail to an address of your own and it shows up in the inbox, with the original sender and matched to a project if possible. Your main mail account does not need to be connected. There are two ways:

- **Cloudflare Email Worker**, if your domain uses Cloudflare Email Routing. See [`worker/README.md`](worker/README.md).
- **IMAP**, with a separate mailbox used only for this.

Mails are cleaned before they are shown, and external images are only loaded when you ask for it.

### Notifications

Notifications are sent with [ntfy](https://ntfy.sh), through your own server or ntfy.sh. You choose what is sent right away, and there is a daily summary if you want one. On a public server, anyone who knows the topic can read along, so pick a name that is hard to guess or protect it with a login.

## Settings for the container

| Variable | Default | Meaning |
|---|---|---|
| `PUBLIC_URL` | empty | The address you open in the browser. Used for links in notifications and secure cookies |
| `TRUST_PROXY` | `false` | Believe the `X-Forwarded-*` headers of a reverse proxy |
| `TZ` | `Etc/UTC` | Time zone. Can also be set in the settings |
| `PORT` | `8080` | Port inside the container |
| `SECRET_KEY` | empty | Key that encrypts stored tokens. Without it, one is created in `secret.key` |
| `SETUP_CODE` | random | Fixed code for creating the account |
| `DEMO` | `false` | Demo with made-up data |

## Backup

Everything is in the volume `tendbox-data`:

- `app.sqlite` is the database.
- `secret.key` encrypts your tokens. Without it, a restored backup works but you have to enter the tokens again.
- `backups/` holds a copy of the database for each of the last seven days.

You can also download a backup or a JSON export under **Settings → Account and data**. These copies do not contain `secret.key`, so save that file separately, and not next to the backup.

To restore a backup:

```sh
docker compose stop
docker compose run --rm -T --entrypoint sh tendbox -c 'rm -f /data/app.sqlite-*; cat > /data/app.sqlite' < backup.sqlite
docker compose start
```

## Security

- Tokens are stored encrypted and never shown again in the interface.
- Passwords are hashed with scrypt, and login attempts are limited.
- Content from issues, mails and reviews is treated as untrusted and cleaned.

Tendbox is made for one person. If it does not have to be reachable from the internet, put it behind a VPN.

## Development

You need Node.js 22.13 or newer.

```sh
npm ci
npm run demo         # build and start with demo data
npm run dev:server   # server on port 8080
npm run dev:web      # interface with live reload, in a second terminal
npm run check && npm test
```

The server is in `server/`, the interface in `web/` and the mail worker in `worker/`. Name, slogan and logo are in `brand/`. Run `npm run icons` after changing the logo.

## License

[AGPL-3.0](LICENSE). If you run a changed version for others, you have to offer them its source code.
