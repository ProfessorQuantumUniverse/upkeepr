# Mail inbox worker

A small Cloudflare Worker for domains that use **Cloudflare Email Routing**. It accepts mails, keeps them in Workers KV and hands them to the dashboard when it asks. Your server needs no open port and your main mail account is not involved.

It fits into the free plan: up to 1,000 mails per day, 25 MB per mail. Mails are deleted as soon as the dashboard has stored them, or after 30 days.

## Set up

You need Node.js on any computer, only for these steps.

1. Deploy the worker. The storage is created on the way.

   ```sh
   cd worker
   npx wrangler deploy
   ```

2. Choose a long random secret and store it. You need the same one in the dashboard.

   ```sh
   openssl rand -hex 32
   npx wrangler secret put SECRET
   ```

3. In the Cloudflare dashboard, open your domain and go to **Email Routing → Routing rules**. Create an address such as `inbox@your-domain` with the action **Send to a Worker** and choose `mail-inbox`. Do the same for a support address if its mails should arrive without forwarding.

4. In the dashboard, go to **Settings → E-mail**, enter the worker address (`https://mail-inbox.<your-account>.workers.dev`) and the secret, and press **Test**.

5. Add your own addresses under **Settings → General**, so forwarded mails are recognised.

To keep a copy in your normal mailbox, set `FORWARD_TO` in `wrangler.jsonc`.

## Good to know

- Cloudflare can technically read mails that pass through Email Routing. If you do not want that, use a separate IMAP mailbox instead.
- Every request needs the secret. Without it the worker answers with 401, also when no secret has been set yet.
