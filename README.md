<p align="center"><img src="brand/logo.svg" width="72" alt=""></p>
<h1 align="center">Upkeepr</h1>
<p align="center">One inbox for everything you maintain.</p>

A self-hosted dashboard for people who look after open source projects. Issues, pull requests, app reviews, crashes, mails and to-dos land in one list that you work through and check off.

![Today: what needs attention, what is due, and all projects at a glance](docs/today.jpg)

- **It only reads.** Nothing is changed on GitHub or in the Play Store.
- **Finished items come back** when a person replies. Bots stay in their own tab.
- **Small.** One container, one SQLite file, about 35 MB of memory when new. For amd64 and arm64, so also for a Raspberry Pi.
- **No telemetry.** It only talks to the services you set up, and everything but GitHub is optional.

## Install

You need Docker with Compose.

1. Save [`compose.yaml`](compose.yaml) in an empty folder and start it there:

   ```sh
   docker compose up -d
   ```

2. Get the setup code. It makes sure that only you can create the account:

   ```sh
   docker compose logs upkeepr
   ```

3. Open <http://localhost:8080>, enter the code and choose a password. Then connect GitHub under **Settings**.

<p align="center"><img src="docs/setup.jpg" width="620" alt="First start: setup code, user name and password"></p>

This is the whole file:

```yaml
services:
  upkeepr:
    image: ghcr.io/professorquantumuniverse/upkeepr:latest # or "build: ." to build it yourself
    container_name: upkeepr
    restart: unless-stopped
    ports:
      - "8080:8080" # change the first number if 8080 is taken
    environment:
      TZ: Etc/UTC # for example Europe/Berlin
      LOGIN: "true" # "false" switches the login off, for private networks only
      PUBLIC_URL: "" # the address you open in the browser, used for links in notifications
      TRUST_PROXY: "false" # "true" behind a reverse proxy
    volumes:
      - upkeepr-data:/data
    # The container needs no extra rights and writes only to /data.
    read_only: true
    tmpfs: [/tmp]
    cap_drop: [ALL]
    security_opt: ["no-new-privileges:true"]

volumes:
  upkeepr-data:
```

**Just looking?** The demo uses made-up data and saves nothing:

```sh
docker run --rm -p 8080:8080 -e DEMO=true ghcr.io/professorquantumuniverse/upkeepr:latest
```

**Update:** `docker compose pull && docker compose up -d`

The [setup guide](docs/setup.md) explains the login, reverse proxies, backups, release windows and how to connect each source.

## What it does

| | |
|---|---|
| **Today** | What needs attention, what is due and what comes next. You choose the blocks |
| **Inbox** | New entries are sorted first. Priorities, snooze until a date or the next release, waiting for a reply, notes, reply templates, search, bundles |
| **Releases** | Versions on GitHub, F-Droid and Google Play, and why a store is behind |
| **Release windows** | Fixed release dates with a cutoff, and what goes into which release |
| **AI assistant** | Optional read access over MCP, for example for Claude Code. Local network only |
| **Statistics** | Stars, downloads, views and clones. Keeps what GitHub deletes after 14 days |

![The inbox with an open crash report](docs/inbox.jpg)

![Release window: what goes into this release and what into the next one](docs/release-window.jpg)

<p><img src="docs/releases.jpg" width="49%" alt="Releases in all stores"> <img src="docs/statistics.jpg" width="49%" alt="Statistics over 90 days"></p>
<p><img src="docs/phone-inbox.jpg" width="24%" alt="Inbox on a phone"> <img src="docs/phone-item.jpg" width="24%" alt="An issue on a phone"> <img src="docs/theme-mocha.jpg" width="49%" alt="Catppuccin Mocha, one of ten themes"></p>

In English and German, with ten themes, keyboard shortcuts (<kbd>?</kbd>) and swipe gestures. With HTTPS you can install it on your phone.

## Security

Tokens are stored encrypted, passwords are hashed with scrypt, and content from others is cleaned before it is shown. Upkeepr is made for one person. If it does not have to be reachable from the internet, put it behind a VPN.

## Development

You need Node.js 22.13 or newer.

```sh
npm ci
npm run demo         # build and start with demo data
npm run dev:server   # server on port 8080
npm run dev:web      # interface with live reload, in a second terminal
npm run check && npm test
```

Name, slogan and logo are in `brand/`. Run `npm run icons` after changing the logo.

## License

[AGPL-3.0](LICENSE). If you run a changed version for others, you have to offer them its source code.
